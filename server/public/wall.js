/* Color Translator wall — 1920x1080, growing grid of squares.
   Tunable constants for the final look:
   S_MAX/S_MIN: square size range (px), DECAY: how fast squares shrink
   HOLD_MS: full-visibility time of the name overlay, FADE_MS: fade duration */
const W = 1920, H = 1080;
const S_MAX = 60, S_MIN = 10, DECAY = 300;
const HOLD_MS = 10000, FADE_MS = 2000;

let buf;          // offscreen buffer holding all permanent squares
let cursor;       // reading-order layout cursor
let lastSeq = 0;  // highest seq drawn
let toast = null; // transient name overlay {rec, t0}

function sizeFor(seq) {
  return Math.max(S_MIN, S_MAX * Math.exp(-(seq - 1) / DECAY));
}

function resetLayout() {
  buf.clear();
  cursor = { x: 0, y: 0, rowH: 0 };
  lastSeq = 0;
}

function placeNext(seq) {
  const s = sizeFor(seq);
  if (cursor.x + s > W) { cursor.x = 0; cursor.y += cursor.rowH; cursor.rowH = 0; }
  const r = { x: cursor.x, y: cursor.y, s };
  cursor.x += s;
  cursor.rowH = Math.max(cursor.rowH, s);
  return r;
}

function drawRecord(rec) {
  const r = placeNext(rec.seq);
  buf.noStroke();
  buf.fill(rec.hex);
  buf.rect(r.x, r.y, r.s, r.s);
  lastSeq = rec.seq;
}

function handleRecord(rec, fromLive) {
  if (!rec || typeof rec.seq !== 'number') return;
  if (rec.seq <= lastSeq) return;
  if (rec.seq > lastSeq + 1) { reconcile(); return; }
  drawRecord(rec);
  if (fromLive) toast = { rec, t0: millis() };
}

function reconcile() {
  fetch('/api/records')
    .then(r => r.json())
    .then(list => {
      resetLayout();
      for (const rec of list) drawRecord(rec);
    })
    .catch(() => {});
}

function setup() {
  const c = createCanvas(W, H);
  c.style('width', '100vw');
  c.style('height', 'auto');
  c.style('display', 'block');
  buf = createGraphics(W, H);
  textAlign(CENTER, CENTER);
  frameRate(30);
  resetLayout();
  reconcile();
  const es = new EventSource('/api/events');
  es.onmessage = e => {
    try { handleRecord(JSON.parse(e.data), true); } catch (_) {}
  };
  es.onerror = () => { /* EventSource auto-reconnects; reconcile on reopen */ };
  es.onopen = () => reconcile();
}

function draw() {
  background(17);
  image(buf, 0, 0);
  if (!toast) return;
  const el = millis() - toast.t0;
  if (el > HOLD_MS + FADE_MS) { toast = null; return; }
  const a = el <= HOLD_MS ? 255 : 255 * (1 - (el - HOLD_MS) / FADE_MS);
  drawToast(toast.rec, a);
}

function drawToast(rec, a) {
  const cx = W / 2, cy = H / 2;
  noStroke();
  fill(0, 190 * (a / 255));
  rect(0, cy - 200, W, 400);

  const chip = color(rec.hex);
  chip.setAlpha(a);
  fill(chip);
  stroke(255, a);
  strokeWeight(2);
  rect(cx - 24, cy - 160, 48, 48, 6);
  noStroke();

  fill(200, a);
  textSize(18);
  text(rec.werner.group, cx, cy - 88);

  fill(255, a);
  textSize(52);
  text(rec.werner.name, cx, cy - 46);

  textSize(76);
  text(rec.korean.name + (rec.korean.hanja ? '  ' + rec.korean.hanja : ''), cx, cy + 40);

  fill(230, a);
  textSize(44);
  text(rec.chinese.name ? rec.chinese.name + ' · ' + rec.chinese.pinyin : '—', cx, cy + 112);

  textFont('monospace');
  fill(200, a);
  textSize(26);
  text(rec.hex, cx, cy + 164);
  textFont('sans-serif');
}
