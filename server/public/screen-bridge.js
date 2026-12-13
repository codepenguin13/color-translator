/* screen-bridge — connects the teammate's projector page to the capture server.
   Loaded only when index.html is served by server.js at /screen (the script tag
   is injected by the server; the teammate's files on disk are untouched).

   Runtime-only behaviour:
    - opens /api/events (SSE) and calls window.MappingBridge.addColour(hex, patch)
      for every capture — patch canvas maps the photo's contrast-stretched
      luminance onto dark/light shades of the captured hex (+20% of the
      photo's own colour mixed back), so the next entering 3D animal wears
      the captured hue but keeps the photo's texture
    - stamps a per-capture note (hex + zh/ko names + Werner witness) consumed
      by the life fork, so each creature's floating label matches its own capture
    - fades the capture's Korean + Chinese traditional names into the Mapping
      panel wash (Maru for Korean, Zhuque for Chinese) for ~5 s
    - feeds the Korean traditional colour ring (screen-kr.js): every capture
      lights its matched Korean colour segment permanently
    - ?view=map|hex|life|all boots the projector into that tab
     Old records are not backfilled into the life panel; a fresh page starts
     with an empty life panel. Everything else keeps working. */
(() => {
'use strict';
const bridge = window.MappingBridge;
if (!bridge || typeof bridge.addColour !== 'function') {
  console.warn('screen-bridge: window.MappingBridge missing — is this the served /screen page?');
  return;
}

const VIEWS = ['map', 'hex', 'life', 'all'];
let lastSeq = 0;

const requested = new URLSearchParams(location.search).get('view');
if (requested && VIEWS.includes(requested)) {
  const tab = document.querySelector('#tabs button[data-view="' + requested + '"]');
  if (tab) tab.click();
}

/* A live server capture interrupts the auto-demo, mirroring how the page's own
   camera captures stop it (see video.onclick in page.js). */
function stopDemo() {
  const demo = document.querySelector('#demo');
  if (demo && demo.getAttribute('aria-pressed') === 'true') demo.click();
}

function hexToHsl(hex) {
  let h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let hh = 0;
  if (d !== 0) {
    if (mx === r) hh = ((g - b) / d) % 6;
    else if (mx === g) hh = (b - r) / d + 2;
    else hh = (r - g) / d + 4;
    hh *= 60;
    if (hh < 0) hh += 360;
  }
  return [hh, s * 100, l * 100];
}
function hslToRgb(h, s, l) {
  s /= 100; l /= 100;
  const k = n => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

/* Fetch the capture JPEG and turn it into a canvas ≤768px — same shape and
   scaling as the page's camera path. The creature must read as the captured
   colour, so the photo is reduced to a contrast-stretched luminance map and
   mapped onto shades of the dominant hex (dark shade = shadows, light tint =
   highlights), then ~20% of the photo's own colour is mixed back. */
function loadPatch(url, hex) {
  const fill = /^#[0-9a-fA-F]{6}$/.test(hex || '') ? hex : null;
  return fetch(url).then(r => {
    if (!r.ok) throw new Error('photo HTTP ' + r.status);
    return r.blob();
  }).then(blob => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 768 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(image.src);
      if (!fill) { resolve(canvas); return; }
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = img.data;
      const total = canvas.width * canvas.height;
      const hist = new Uint32Array(256);
      for (let i = 0; i < d.length; i += 4) {
        hist[Math.round(d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722)]++;
      }
      const percentile = q => {
        let acc = 0, v = 0;
        while (v < 255 && acc < total * q) acc += hist[v++];
        return v;
      };
      const lo = percentile(0.06), hi = Math.max(lo + 1, percentile(0.94));
      const range = hi - lo;
      const [hh, ss, ll] = hexToHsl(fill);
      const shadow = hslToRgb(hh, Math.min(100, ss * 0.92 + 8), Math.max(5, ll * 0.30));
      const highlight = hslToRgb(hh, Math.max(10, ss * 0.55), Math.min(96, ll + (100 - ll) * 0.80));
      for (let i = 0; i < d.length; i += 4) {
        const luma = d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722;
        let t = (luma - lo) / range;
        t = Math.min(1, Math.max(0, (t - 0.5) * 1.18 + 0.5));   // extra contrast
        const shadeR = shadow[0] + (highlight[0] - shadow[0]) * t;
        const shadeG = shadow[1] + (highlight[1] - shadow[1]) * t;
        const shadeB = shadow[2] + (highlight[2] - shadow[2]) * t;
        d[i] = shadeR * 0.8 + d[i] * 0.2;
        d[i + 1] = shadeG * 0.8 + d[i + 1] * 0.2;
        d[i + 2] = shadeB * 0.8 + d[i + 2] * 0.2;
      }
      ctx.putImageData(img, 0, 0);
      resolve(canvas);
    };
    image.onerror = () => { URL.revokeObjectURL(image.src); reject(new Error('photo decode failed')); };
    image.src = URL.createObjectURL(blob);
  }));
}

/* Wash-name overlay — the capture's Korean and Chinese traditional colour
   names bloom large in the Mapping panel, hold ~5 s, then fade out. The
   teammate's DOM is never modified. Maru for Korean, Zhuque for Chinese. */
const washStyle = document.createElement('style');
washStyle.textContent = [
  '#screen-wash-names{position:absolute;z-index:5;pointer-events:none;text-align:center;',
  'opacity:0;transform:translate(-50%,-50%) translateY(10px);transition:opacity .6s ease,transform .6s ease}',
  '#screen-wash-names.show{opacity:1;transform:translate(-50%,-50%) translateY(0)}',
  '#screen-wash-names .ko-name{font-family:Maru,Georgia,serif;color:#241f20;letter-spacing:-.02em;',
  'line-height:1.05;text-shadow:0 0 10px #fffefb,0 0 22px #fffefb,0 0 40px #fffefb}',
  '#screen-wash-names .zh-name{font-family:Zhuque,serif;color:#34302c;opacity:.88;',
  'text-shadow:0 0 8px #fffefb,0 0 18px #fffefb;margin-top:.35em}',
  '#screen-wash-names .pinyin{font-family:Slabo,Georgia,serif;font-style:italic;font-size:.32em;',
  'opacity:.62;margin-top:.55em;letter-spacing:.08em}'
].join('\n');
document.head.append(washStyle);
const washNames = document.createElement('div');
washNames.id = 'screen-wash-names';
washNames.style.display = 'none';
document.querySelector('#screen').append(washNames);
const washNamesOf = () => {
  const stage = document.querySelector('#stage');
  if (!stage) return null;
  return { w: stage.offsetWidth, h: stage.offsetHeight, left: stage.offsetLeft, top: stage.offsetTop };
};
function showWashNames(rec) {
  const geo = washNamesOf();
  if (!geo || !rec) return;
  const koLine = (rec.korean && rec.korean.name) || '';
  const zhLine = (rec.chinese && rec.chinese.name) || '';
  if (!koLine && !zhLine) return;
  const size = Math.max(26, Math.min(88, Math.round(geo.w * 0.072)));
  washNames.innerHTML =
    (koLine ? '<div class="ko-name" style="font-size:' + size + 'px">' + koLine + '</div>' : '') +
    (zhLine ? '<div class="zh-name" style="font-size:' + Math.round(size * 0.52) + 'px">' + zhLine + '</div>' : '') +
    (rec.chinese && rec.chinese.pinyin ? '<div class="pinyin" style="font-size:' + Math.round(size * 0.34) + 'px">' + rec.chinese.pinyin + '</div>' : '');
  washNames.classList.remove('show');
  washNames.style.display = 'block';
  washNames.style.left = Math.round(geo.left + geo.w / 2) + 'px';
  washNames.style.top = Math.round(geo.top + geo.h * 0.42) + 'px';
  void washNames.offsetWidth; /* restart the transition */
  washNames.classList.add('show');
  clearTimeout(showWashNames.timer);
  showWashNames.timer = setTimeout(() => {
    washNames.classList.remove('show');
    clearTimeout(showWashNames.hideTimer);
    showWashNames.hideTimer = setTimeout(() => { washNames.style.display = 'none'; }, 700);
  }, 5000);
}

async function apply(rec) {
  if (!rec || typeof rec.seq !== 'number' || rec.seq <= lastSeq) return;
  lastSeq = rec.seq;
  stopDemo();
  const picker = document.querySelector('#colour');
  if (picker && /^#[0-9a-fA-F]{6}$/.test(rec.hex || '')) picker.value = rec.hex;
  let patch = null;
  if (rec.photoUrl) {
    try { patch = await loadPatch(rec.photoUrl, rec.hex); }
    catch (error) { console.warn('screen-bridge:', error.message); }
  }
  showWashNames(rec);
  try {
    if (window.__screenKr && typeof window.__screenKr.capture === 'function') window.__screenKr.capture(rec);
  } catch (error) { console.warn('screen-bridge: ring', error); }
  /* stamp the note right before the page builds its sample — the fork reads it
     synchronously inside scan(), so the creature's label matches ITS capture */
  window.__captureNote = (rec && rec.hex) ? {
    hex: rec.hex,
    zh: (rec.chinese && rec.chinese.name) || (rec.werner && rec.werner.name) || '',
    ko: (rec.korean && rec.korean.name) || '',
    werner: (rec.werner && rec.werner.name) || '',
    witness: rec.werner && rec.werner.witness ? rec.werner.witness.text : '',
    witnessCategory: rec.werner && rec.werner.witness ? rec.werner.witness.category : '',
    t: Date.now()
  } : null;
  bridge.addColour(rec.hex, patch);
}

const es = new EventSource('/api/events');
es.onmessage = e => { try { apply(JSON.parse(e.data)); } catch (_) {} };
es.onerror = () => {}; /* EventSource reconnects on its own */
es.onopen = () => {
  /* old records are NOT backfilled into the life panel — a fresh page starts empty */
};
})();
