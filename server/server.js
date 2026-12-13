/* Color Translator server — zero-dependency Node.js.
   - POST /api/capture  {hex, source, photo_b64?} → Werner/Korean/Chinese match
     (+ random animal/vegetable witness + matched model), append records.csv,
     save captures/<seq>.jpg, push to SSE clients
   - GET  /api/events       SSE stream for live updates
   - GET  /api/records      full history (backfill)
   - GET  /api/captures/:seq | /latest    capture photos (JPEG)
   - GET  /api/thumbs/:file                pre-rendered 240x240 model thumbnails
   - GET  /api/text/ko|zh/:n.jpg           pre-rendered colour-name strips
   - /public   /test (test page), /wall (LED wall, retired), /show (fallback projector page)
   - /         → redirects to /screen/?view=all
   - /screen   → teammate's final version (soton-2), entry mapping-preview.html,
                 screen-bridge.js script tag injected at serve time
   - /show + "For a Lifetime of Lives" kept on disk as fallbacks
*/
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const WERNER_CSV = path.join(ROOT, "Werner's Nomenclature of Colours - Colors.csv");
const RECORDS_CSV = path.join(ROOT, 'records.csv');
const RECORDS_HEADER =
  'seq,timestamp_iso,hex,werner_group,werner_name,korean_name,korean_hanja,chinese_name,chinese_pinyin,source';
const CAPTURES_DIR = path.join(ROOT, 'captures');
const SCREEN_DIR = path.join(ROOT, 'soton-2');
const SCREEN_ENTRY = 'mapping-preview.html';
const KRING_TAG = '<script src="/screen-kr-data.js"></script><script src="/screen-kr.js"></script>';
const BRIDGE_TAG = KRING_TAG + '<script src="/screen-bridge.js"></script>';

/* ---------- tiny quote-aware CSV (handles "a,b" and "" escapes) ---------- */
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
const csvEscape = v => {
  v = String(v == null ? '' : v);
  return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
};

/* ---------- colour maths (hex ⇄ rgb ⇄ CIE Lab) ---------- */
function hexToRgb(hex) {
  let h = String(hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(h)) h = h.split('').map(c => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
const rgbToHex = (r, g, b) =>
  '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();

function rgbToLab(r, g, b) {
  const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const Y =  R * 0.2126 + G * 0.7152 + B * 0.0722;
  const Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const distSq = (a, b) => (a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2;
function nearest(list, lab) {
  let best = null, bestD = Infinity;
  for (const item of list) {
    const d = distSq(lab, item.lab);
    if (d < bestD) { bestD = d; best = item; }
  }
  return best;
}

/* ---------- load colour data ---------- */
const KOREAN = require('./korean-data.js').flatMap(fam =>
  fam.c.map(c => {
    const rgb = hexToRgb(c.h);
    return { name: c.n, hanja: c.han, hex: rgbToHex(...rgb), lab: rgbToLab(...rgb) };
  })
);
const CHINESE = require('./chinese-data.js').map(c => {
  const rgb = hexToRgb(c.hex);
  return { name: c.name, pinyin: c.pinyin, hex: rgbToHex(...rgb), lab: rgbToLab(...rgb) };
});
const WERNER = parseCsv(fs.readFileSync(WERNER_CSV, 'utf8'))
  .slice(1)
  .filter(cols => cols.length >= 7)
  .map(cols => {
    const rgb = hexToRgb(cols[6]);
    if (!rgb) return null;
    /* witnesses: animal and vegetable columns only (mineral removed by spec) */
    const witnesses = [['ANIMAL', cols[7]], ['VEGETABLE', cols[8]]]
      .map(([category, text]) => ({category, text: String(text || '').trim()}))
      .filter(w => w.text);
    return {
      group: cols[0].trim(), name: cols[2].trim(),
      hex: rgbToHex(...rgb), lab: rgbToLab(...rgb), witnesses
    };
  })
  .filter(Boolean);

/* ---------- pre-rendered device assets (thumbs + text strips) ---------- */
const THUMBS_DIR = path.join(ROOT, 'thumbs');
const TEXT_DIR = path.join(ROOT, 'text');
let THUMB_MANIFEST = {animals: [], plants: []};
let TEXT_MANIFEST = {korean: {}, chinese: {}};
try { THUMB_MANIFEST = JSON.parse(fs.readFileSync(path.join(THUMBS_DIR, 'manifest.json'), 'utf8')); }
catch (_) { console.warn('thumbs/manifest.json missing — run tools/generate-device-assets.js (device shows no thumbnails)'); }
try { TEXT_MANIFEST = JSON.parse(fs.readFileSync(path.join(TEXT_DIR, 'manifest.json'), 'utf8')); }
catch (_) { console.warn('text/manifest.json missing — run tools/generate-device-assets.js (device shows no colour names)'); }

/* ---------- records.csv ---------- */
function nextSeqFromDisk() {
  if (!fs.existsSync(RECORDS_CSV)) return 1;
  let max = 0;
  for (const r of parseCsv(fs.readFileSync(RECORDS_CSV, 'utf8'))) {
    const n = parseInt(r[0], 10);
    if (!isNaN(n) && n > max) max = n;
  }
  return max + 1;
}
let nextSeq = nextSeqFromDisk();

function readRecords() {
  if (!fs.existsSync(RECORDS_CSV)) return [];
  return parseCsv(fs.readFileSync(RECORDS_CSV, 'utf8'))
    .filter(r => /^\d+$/.test(r[0] || ''))
    .map(r => ({
      seq: +r[0], timestamp: r[1], hex: r[2],
      werner: { group: r[3], name: r[4] },
      korean: { name: r[5], hanja: r[6] },
      chinese: { name: r[7], pinyin: r[8] },
      source: r[9]
    }));
}

/* ---------- capture pipeline ---------- */
function randomWitness(list) {
  if (!list || !list.length) return null;
  return list[Math.floor(Math.random() * list.length)];
}

/* The model whose thumbnail the device shows must be the exact model the
   projector mounts with the captured photo, so both sides key off rec.model. */
function pickModel(category) {
  const pool = category === 'ANIMAL' ? THUMB_MANIFEST.animals
    : category === 'VEGETABLE' ? THUMB_MANIFEST.plants : null;
  if (!pool || !pool.length) return null;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  return {kind: category === 'ANIMAL' ? 'animal' : 'plant', id: pick.model, name: pick.name, ko: pick.ko};
}

function saveCapturePhoto(seq, photoB64) {
  const raw = String(photoB64 || '').replace(/^data:image\/\w+;base64,/, '').replace(/\s+/g, '');
  if (!raw) return false;
  let jpg;
  try { jpg = Buffer.from(raw, 'base64'); } catch (_) { return false; }
  if (!jpg || jpg.length < 64) return false;
  try {
    fs.mkdirSync(CAPTURES_DIR, { recursive: true });
    fs.writeFileSync(path.join(CAPTURES_DIR, seq + '.jpg'), jpg);
    fs.writeFileSync(path.join(CAPTURES_DIR, 'latest.jpg'), jpg);
    return true;
  } catch (err) {
    console.error('capture photo save failed:', err.message);
    return false;
  }
}

function addCapture(hexIn, source, photoB64) {
  const rgb = hexToRgb(hexIn);
  if (!rgb) return { error: 'invalid hex: ' + hexIn };
  const hex = rgbToHex(...rgb);
  const lab = rgbToLab(...rgb);
  const w = nearest(WERNER, lab) || { group: '', name: '', hex: '', witnesses: [] };
  const k = nearest(KOREAN, lab) || { name: '', hanja: '' };
  const zh = nearest(CHINESE, lab) || { name: '', pinyin: '' };
  const seq = nextSeq++;
  const rec = {
    seq,
    timestamp: new Date().toISOString(),
    hex,
    werner: {
      group: w.group,
      name: w.name,
      hex: w.hex || '',
      witness: randomWitness(w.witnesses)
    },
    korean: { name: k.name, hanja: k.hanja },
    chinese: { name: zh.name, pinyin: zh.pinyin },
    source: String(source || 'unknown').slice(0, 40)
  };
  if (saveCapturePhoto(seq, photoB64)) rec.photoUrl = '/api/captures/' + seq;
  const model = pickModel(rec.werner.witness ? rec.werner.witness.category : null);
  rec.model = model;
  rec.thumbnailUrl = model
    ? (model.kind === 'animal'
        ? '/api/thumbs/' + model.id.replace(/\.glb$/, '.jpg')
        : '/api/thumbs/' + model.id + '.jpg')
    : null;
  rec.koreanStripUrl = TEXT_MANIFEST.korean[rec.korean.name] || null;
  rec.chineseStripUrl = TEXT_MANIFEST.chinese[rec.chinese.name] || null;
  const line = [rec.seq, rec.timestamp, rec.hex, rec.werner.group, rec.werner.name,
    rec.korean.name, rec.korean.hanja, rec.chinese.name, rec.chinese.pinyin, rec.source]
    .map(csvEscape).join(',') + '\n';
  if (!fs.existsSync(RECORDS_CSV)) fs.writeFileSync(RECORDS_CSV, RECORDS_HEADER + '\n');
  fs.appendFileSync(RECORDS_CSV, line);
  broadcast(rec);
  return rec;
}

/* ---------- SSE live push ---------- */
const sseClients = new Set();
function broadcast(rec) {
  const msg = 'data: ' + JSON.stringify(rec) + '\n\n';
  for (const res of sseClients) {
    try { res.write(msg); } catch (_) { sseClients.delete(res); }
  }
}

/* ---------- HTTP ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv',
  '.ttf': 'font/ttf'
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(body);
}

/* Serves the teammate's projector page (soton-2, mapping-preview.html) with the
   bridge script tag injected at serve time — the files on disk stay as the
   teammate shipped them (plus the one-line MappingBridge export in page.js). */
function serveScreenIndex(req, res) {
  fs.readFile(path.join(SCREEN_DIR, SCREEN_ENTRY), (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return; }
    /* forked life panel (captures-only parade, small plants) — replaces the
       teammate's life.js in the served HTML only */
    const LIFE_RE = /<script src="\.\/mapping-models\/life\.js[^"]*"><\/script>/;
    const forked = html => html.replace(LIFE_RE, '<script src="/screen-life.js"></script>');
    const replaced = LIFE_RE.test(data.toString('utf8'));
    if (!replaced) console.warn('screen: life.js script tag not found in ' + SCREEN_ENTRY + ' — serving the teammate\'s life.js unforked');
    const html = forked(data.toString('utf8'))
      .replace('<head>', '<head><base href="/screen/">')
      .replace('</body>', BRIDGE_TAG + '</body>');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
  });
}

function serveStatic(req, res, urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath.split('?')[0]); } catch (_) { p = '/'; }
  if (p === '/') { res.writeHead(302, { Location: '/screen/?view=all' }); res.end(); return; }
  if (p === '/wall') p = '/wall.html';
  if (p === '/test') p = '/test.html';
  if (p === '/show' || p === '/show/') p = '/show.html';
  /* soton-2's life.js resolves ./mapping-models/ against location.href, which
     only works when the page URL ends in / — redirect /screen -> /screen/ */
  if (p === '/screen') {
    const q = urlPath.split('?')[1];
    res.writeHead(302, { Location: '/screen/' + (q ? '?' + q : '') });
    res.end();
    return;
  }
  if (p === '/screen/') { serveScreenIndex(req, res); return; }
  let base = PUBLIC_DIR, rel = p;
  if (p.startsWith('/screen/')) { base = SCREEN_DIR; rel = p.slice('/screen'.length); }
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base + path.sep)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return; }
    const isScreen = base === SCREEN_DIR;
    const isHtml = path.extname(file).toLowerCase() === '.html';
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': isScreen && !isHtml ? 'public, max-age=3600' : 'no-store'
    });
    res.end(data);
  });
}

function readBody(req, cb) {
  let size = 0;
  const chunks = [];
  req.on('data', c => {
    size += c.length;
    if (size > 4e6) req.destroy();
    else chunks.push(c);
  });
  req.on('end', () => cb(Buffer.concat(chunks).toString('utf8')));
}

const server = http.createServer((req, res) => {
  const url = req.url || '/';

  if (url.startsWith('/api/')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    if (req.method === 'POST' && url === '/api/capture') {
      readBody(req, body => {
        let parsed = {};
        try { parsed = JSON.parse(body || '{}'); } catch (_) {}
        const rec = addCapture(parsed.hex, parsed.source, parsed.photo_b64);
        if (rec.error) sendJson(res, 400, rec);
        else sendJson(res, 200, rec);
      });
      return;
    }

    if (req.method === 'GET' && url === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        'Connection': 'keep-alive'
      });
      res.write('retry: 3000\n\n');
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (req.method === 'GET' && url.startsWith('/api/captures/')) {
      const name = decodeURIComponent(url.split('?')[0].slice('/api/captures/'.length));
      let file = null, cache = 'no-store';
      if (name === 'latest') file = path.join(CAPTURES_DIR, 'latest.jpg');
      else if (/^\d+$/.test(name)) {
        file = path.join(CAPTURES_DIR, name + '.jpg');
        cache = 'public, max-age=86400, immutable';
      }
      if (!file) { sendJson(res, 404, { error: 'no such capture photo' }); return; }
      fs.readFile(file, (err, data) => {
        if (err) { sendJson(res, 404, { error: 'no such capture photo' }); return; }
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': data.length,
          'Cache-Control': cache
        });
        res.end(data);
      });
      return;
    }

    /* pre-rendered device assets: model thumbnails and colour-name text strips */
    if (req.method === 'GET' && url.startsWith('/api/thumbs/')) {
      const name = decodeURIComponent(url.split('?')[0].slice('/api/thumbs/'.length));
      if (!/^[A-Za-z0-9._-]+$/.test(name)) { sendJson(res, 400, {error: 'bad name'}); return; }
      const file = path.join(THUMBS_DIR, name);
      fs.readFile(file, (err, data) => {
        if (err) { sendJson(res, 404, {error: 'no such thumbnail'}); return; }
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': data.length,
          'Cache-Control': 'public, max-age=86400, immutable'
        });
        res.end(data);
      });
      return;
    }

    if (req.method === 'GET' && url.startsWith('/api/text/')) {
      const m = url.split('?')[0].match(/^\/api\/text\/(ko|zh)\/(\d+)\.jpg$/);
      if (!m) { sendJson(res, 404, {error: 'no such text strip'}); return; }
      const file = path.join(TEXT_DIR, m[1], m[2] + '.jpg');
      fs.readFile(file, (err, data) => {
        if (err) { sendJson(res, 404, {error: 'no such text strip'}); return; }
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': data.length,
          'Cache-Control': 'public, max-age=86400, immutable'
        });
        res.end(data);
      });
      return;
    }

    if (req.method === 'GET' && url === '/api/records') {
      sendJson(res, 200, readRecords());
      return;
    }

    sendJson(res, 404, { error: 'unknown api route' });
    return;
  }

  if (req.method === 'GET' || req.method === 'HEAD') serveStatic(req, res, url);
  else { res.writeHead(405); res.end(); }
});

setInterval(() => {
  for (const res of sseClients) {
    try { res.write(': hb\n\n'); } catch (_) { sseClients.delete(res); }
  }
}, 25000).unref();

server.listen(PORT, () => {
  const host = os.hostname().replace(/\.local\.?$/i, '');
  const ip = (() => {
    for (const list of Object.values(os.networkInterfaces()))
      for (const i of list)
        if ((i.family === 'IPv4' || i.family === 4) && !i.internal) return i.address;
    return '?';
  })();
  console.log('Color Translator server');
  console.log(`  Local:      http://localhost:${PORT}`);
  console.log(`  Projector:  http://${host}.local:${PORT}/screen/?view=all  <- soton-2 (/ redirects here)`);
  console.log(`  Fallback:   http://${host}.local:${PORT}/show   <- old projector page`);
  console.log(`  Test page:  http://${host}.local:${PORT}/test`);
  console.log(`  Hotspot:    http://${host}.local:${PORT}   <- use this on phone / device (mDNS, survives IP changes)`);
  console.log(`  IP fallback: http://${ip}:${PORT}`);
  console.log(`  Loaded: ${WERNER.length} Werner, ${KOREAN.length} Korean, ${CHINESE.length} Chinese colours`);
  console.log(`  Werner witnesses: ${WERNER.filter(w => w.witnesses.length).length} colours with animal/vegetable witness`);
  console.log(`  Device assets: ${THUMB_MANIFEST.animals.length} animal + ${THUMB_MANIFEST.plants.length} plant thumbnails, ${Object.keys(TEXT_MANIFEST.korean).length} KO + ${Object.keys(TEXT_MANIFEST.chinese).length} ZH strips`);
  console.log(`  records.csv: ${nextSeq === 1 ? 'new' : 'resuming at seq ' + nextSeq}`);
});
