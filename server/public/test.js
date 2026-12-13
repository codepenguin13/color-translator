const btn = document.getElementById('go');
const out = document.getElementById('out');

const rand = () => Math.floor(Math.random() * 256);
const toHex = (r, g, b) =>
  '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();

/* Synthetic "object under light" photo (160x110 JPEG) so the server stores a
   photo and the projector builds its texture patch exactly like a device
   capture. Grey shading + speckle: the photo contributes light/dark detail. */
function syntheticPhoto(base) {
  const c = document.createElement('canvas');
  c.width = 160; c.height = 110;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#6f6f6f';
  ctx.fillRect(0, 0, 160, 110);
  const g = ctx.createRadialGradient(80, 48, 8, 80, 55, 62);
  g.addColorStop(0, base || '#b9b9b9');
  g.addColorStop(0.55, '#8f8f8f');
  g.addColorStop(1, '#4a4a4a');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(80, 52, 34, 0, Math.PI * 2);
  ctx.fill();
  for (let i = 0; i < 900; i++) {
    const v = 40 + Math.floor(Math.random() * 160);
    ctx.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',0.5)';
    ctx.fillRect(Math.random() * 160, Math.random() * 110, 1.5, 1.5);
  }
  return c.toDataURL('image/jpeg', 0.73).replace(/^data:image\/jpeg;base64,/, '');
}

async function sendCapture(hex) {
  out.innerHTML =
    '<div class="sw" style="background:' + hex + '"></div>' +
    '<div class="hex">' + hex + '</div><div>sending…</div>';
  try {
    const res = await fetch('/api/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hex, source: 'test', photo_b64: syntheticPhoto(hex) })
    });
    const rec = await res.json();
    if (rec.error) {
      out.innerHTML += '<div class="err">' + rec.error + '</div>';
      return;
    }
    out.innerHTML =
      '<div class="sw" style="background:' + rec.hex + '"></div>' +
      '<div class="hex">' + rec.hex + '</div>' +
      '<div>Werner: ' + rec.werner.group + ' — ' + rec.werner.name + '</div>' +
      '<div>Korean: ' + rec.korean.name + ' (' + rec.korean.hanja + ')</div>' +
      '<div>Chinese: ' + (rec.chinese.name ? rec.chinese.name + ' (' + rec.chinese.pinyin + ')' : '—') + '</div>' +
      '<div>#' + rec.seq + ' from ' + rec.source + (rec.photoUrl ? ' · photo saved' : '') + '</div>';
  } catch (e) {
    out.innerHTML = '<div class="err">Server unreachable — is `node server.js` running on the Mac, and are you on the same Wi-Fi/hotspot?</div>';
  }
}

btn.addEventListener('click', () => sendCapture(toHex(rand(), rand(), rand())));
document.querySelectorAll('.pick').forEach(b =>
  b.addEventListener('click', () => sendCapture(b.dataset.hex)));
