/* screen-kr — Korean traditional colour ring on the Mapping panel.
   Injected by the server beside /screen-bridge.js, after the teammate's
   scripts. All 90 Korean traditional colours are drawn as segments in hue
   order; a capture's matched Korean colour lights its segment with a small
   permanent mark, so the ring fills with what the community has captured.
   The most recent match is briefly highlighted with its name.
   /screen-kr-data.js holds the generated hue-sorted 90-colour table. */
(() => {
'use strict';
const DATA = window.__KOREAN_COLOURS;
if (!Array.isArray(DATA) || DATA.length === 0) return;

const N = DATA.length;
const STEP = 360 / N;
const byName = new Map(DATA.map((c, i) => [c.name, i]));
const captured = new Set();
let lastIndex = -1;
let ringSize = 160;

const screen = document.querySelector('#screen');
const stage = document.querySelector('#stage');
if (!screen || !stage) return;

const canvas = document.createElement('canvas');
canvas.id = 'screen-kr-ring';
canvas.setAttribute('aria-hidden', 'true');
screen.append(canvas);

const label = document.createElement('div');
label.id = 'screen-kr-label';
label.setAttribute('aria-hidden', 'true');
screen.append(label);

const style = document.createElement('style');
style.textContent = [
  '#screen-kr-ring{position:absolute;pointer-events:none;z-index:4;display:none}',
  '#screen-kr-label{position:absolute;pointer-events:none;z-index:5;font-family:Maru,Georgia,serif;',
  'color:#34332f;text-align:center;white-space:nowrap;line-height:1.25;opacity:0;',
  'transform:translate(-50%,6px);transition:opacity .45s ease,transform .45s ease;display:none}',
  '#screen-kr-label.show{opacity:1;transform:translate(-50%,0)}',
  '#screen-kr-label .sl-name{font-size:20px;letter-spacing:.02em;text-shadow:0 0 6px #fffefb,0 0 10px #fffefb}',
  '#screen-kr-label .sl-hanja{font-size:12px;opacity:.78;display:block;text-shadow:0 0 6px #fffefb,0 0 10px #fffefb}',
  '#screen-kr-label .sl-match{font-size:10px;letter-spacing:.28em;opacity:.62;display:block;margin-bottom:2px}'
].join('\n');
document.head.append(style);

function hexWithAlpha(hex, a) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
}
function visibleNow() {
  const v = screen.dataset.view;
  return v === 'map' || v === 'all';
}
function place() {
  const show = visibleNow();
  canvas.style.display = show ? 'block' : 'none';
  if (!show) { label.style.display = 'none'; return; }
  const w = stage.offsetWidth, h = stage.offsetHeight;
  ringSize = Math.max(118, Math.min(238, Math.round(Math.min(w, h) * 0.34)));
  canvas.width = canvas.height = Math.round(ringSize * (window.devicePixelRatio || 1));
  canvas.style.width = canvas.style.height = ringSize + 'px';
  canvas.style.left = Math.round(stage.offsetLeft + w / 2 - ringSize / 2) + 'px';
  canvas.style.top = Math.round(stage.offsetTop + h - ringSize - 8) + 'px';
  label.style.display = 'block';
  label.style.left = Math.round(stage.offsetLeft + w / 2) + 'px';
  label.style.top = Math.round(stage.offsetTop + h - ringSize - 8) + 'px';
  draw();
}
function draw() {
  const dpr = window.devicePixelRatio || 1;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const D = ringSize, c = D / 2;
  ctx.clearRect(0, 0, D, D);
  const R = c - 4;
  const t = Math.max(9, D * 0.13);
  const rmid = R - t / 2;
  const gap = 0.028;
  /* quiet paper plate behind the ring */
  ctx.beginPath();
  ctx.arc(c, c, R + 3, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,254,251,0.72)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(c, c, R - t - 2, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(36,31,32,0.10)';
  ctx.lineWidth = 1;
  ctx.stroke();
  for (let i = 0; i < N; i++) {
    const a0 = (i * STEP - 90) * Math.PI / 180;
    const a1 = ((i + 1) * STEP - 90) * Math.PI / 180;
    const isCap = captured.has(i);
    ctx.beginPath();
    ctx.arc(c, c, rmid, a0 + gap, a1 - gap);
    ctx.lineWidth = t;
    ctx.strokeStyle = isCap ? hexWithAlpha(DATA[i].hex, 0.92) : 'rgba(36,31,32,0.13)';
    ctx.stroke();
    if (isCap) {
      const mid = (a0 + a1) / 2;
      ctx.beginPath();
      ctx.arc(c + Math.cos(mid) * rmid, c + Math.sin(mid) * rmid, t * 0.16, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,254,251,0.92)';
      ctx.fill();
    }
    if (i === lastIndex) {
      const mid = (a0 + a1) / 2;
      ctx.beginPath();
      ctx.arc(c + Math.cos(mid) * (R + 2), c + Math.sin(mid) * (R + 2), 3.4, 0, Math.PI * 2);
      ctx.fillStyle = DATA[i].hex;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(c, c, R - t - 6, 0, Math.PI * 2);
      ctx.strokeStyle = hexWithAlpha(DATA[i].hex, 0.5);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}
let labelTimer = 0;
function showName(idx) {
  const item = DATA[idx];
  label.innerHTML =
    '<span class="sl-match">MATCH</span>' +
    '<span class="sl-name">' + item.name + '</span>' +
    (item.hanja ? '<span class="sl-hanja">' + item.hanja + '</span>' : '');
  label.style.transform = 'translate(-50%,6px)';
  label.classList.add('show');
  clearTimeout(labelTimer);
  labelTimer = setTimeout(() => label.classList.remove('show'), 4600);
}
function markMatch(name, announce) {
  const idx = byName.get(name);
  if (idx === undefined) return;
  captured.add(idx);
  lastIndex = idx;
  draw();
  if (announce) showName(idx);
}
function backfill() {
  fetch('/api/records').then(r => r.json()).then(list => {
    if (!Array.isArray(list)) return;
    for (const rec of list) {
      if (rec && rec.korean && rec.korean.name) {
        const idx = byName.get(rec.korean.name);
        if (idx !== undefined) captured.add(idx);
      }
    }
    draw();
    /* briefly introduce the newest recorded match on load */
    const newest = list.length ? list[list.length - 1] : null;
    if (newest && newest.korean && newest.korean.name) {
      const idx = byName.get(newest.korean.name);
      if (idx !== undefined) { lastIndex = idx; draw(); showName(idx); }
    }
  }).catch(() => {});
}
window.__screenKr = {
  capture(rec) {
    if (!rec || !rec.korean || !rec.korean.name) return;
    markMatch(rec.korean.name, true);
  },
  relayout: place,
  _count() { return captured.size; },
  _last() { return lastIndex >= 0 ? DATA[lastIndex].name : null; }
};
const obs = new MutationObserver(place);
obs.observe(screen, { attributes: true, attributeFilter: ['data-view'] });
window.addEventListener('resize', place);
place();
backfill();
})();
