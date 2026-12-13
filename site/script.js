/* Color Translator — interactions: index view, scroll-spy, justified grid */

/* ---------- photo mosaic: full-width rows, varied heights ---------- */
function layoutMosaic(grid) {
  var gap = 3;
  var base = parseFloat(grid.dataset.target || '300');
  var cap = base * 1.5;
  var W = grid.clientWidth;
  if (!W) return;
  var items = Array.prototype.slice.call(grid.children);
  var ars = items.map(function (el) { return parseFloat(el.dataset.ar || '1'); });
  var n = items.length;
  // greedy row assignment at nominal height, then rebalance so the last row never underfills
  var rows = [], cur = [], curAr = 0;
  for (var i = 0; i < n; i++) {
    cur.push(i); curAr += ars[i];
    var h = (W - gap * (cur.length - 1)) / curAr;
    if (h <= base) { rows.push(cur); cur = []; curAr = 0; }
  }
  if (cur.length) rows.push(cur);
  function rowHeight(idxs) {
    var s = 0;
    for (var k = 0; k < idxs.length; k++) s += ars[idxs[k]];
    return (W - gap * (idxs.length - 1)) / s;
  }
  while (rows.length > 1) {
    var last = rows[rows.length - 1];
    if (rowHeight(last) <= cap) break;
    var prev = rows[rows.length - 2];
    if (prev.length === 1 && rows.length === 2) break; // avoid degenerate merge
    if (prev.length > 1) {
      var moved = prev.pop();
      last.unshift(moved);
      if (rowHeight(prev) > cap) { // prev grew too tall — undo and accept the tall last row
        last.shift();
        prev.push(moved);
        break;
      }
    } else {
      // merge the single-item previous row into the last row
      rows[rows.length - 2] = prev.concat(last);
      rows.pop();
    }
  }
  rows.forEach(function (idxs) {
    var h = rowHeight(idxs);
    idxs.forEach(function (i) {
      items[i].style.height = h + 'px';
      items[i].style.width = (h * ars[i]) + 'px';
    });
  });
}

function layoutAllMosaics() {
  document.querySelectorAll('.mosaic').forEach(layoutMosaic);
}
var resizeTimer;
window.addEventListener('resize', function () {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(layoutAllMosaics, 120);
});
if (document.fonts && document.fonts.ready) document.fonts.ready.then(layoutAllMosaics);
layoutAllMosaics();
window.addEventListener('load', layoutAllMosaics);

/* ---------- lightbox ---------- */
var lb = document.getElementById('lightbox');
if (lb) {
  var lbImg = lb.querySelector('img');
  var lbCap = lb.querySelector('.lb-cap');
  var triggers = Array.prototype.slice.call(document.querySelectorAll('.mosaic .m-item'));
  var cur = 0, lastFocus = null;
  function render() {
    var t = triggers[cur];
    var img = t.querySelector('img');
    lbImg.src = img.getAttribute('src');
    lbImg.alt = img.getAttribute('alt') || '';
    lbCap.textContent = t.getAttribute('data-caption') || '';
  }
  function open(i, fromEl) {
    if (lb.classList.contains('open')) { cur = (i + triggers.length) % triggers.length; render(); return; }
    cur = (i + triggers.length) % triggers.length;
    lastFocus = fromEl || null;
    render();
    lb.classList.add('open');
    lb.setAttribute('aria-hidden', 'false');
    document.body.classList.add('lb-open');
    lb.querySelector('.lb-close').focus();
  }
  function close() {
    lb.classList.remove('open');
    lb.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('lb-open');
    if (lastFocus) lastFocus.focus();
  }
  triggers.forEach(function (t, i) {
    t.addEventListener('click', function () { open(i, t); });
  });
  lb.querySelector('.lb-close').addEventListener('click', close);
  lb.querySelector('.lb-prev').addEventListener('click', function () { open(cur - 1); });
  lb.querySelector('.lb-next').addEventListener('click', function () { open(cur + 1); });
  lb.addEventListener('click', function (e) { if (e.target === lb) close(); });
  document.addEventListener('keydown', function (e) {
    if (!lb.classList.contains('open')) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowLeft') open(cur - 1);
    else if (e.key === 'ArrowRight') open(cur + 1);
  });
}

/* ---------- remote: scroll spy ---------- */
var remoteLinks = Array.prototype.slice.call(document.querySelectorAll('.remote a[data-target]'));
var sections = remoteLinks.map(function (a) { return document.getElementById(a.dataset.target); });
function setActive(id) {
  remoteLinks.forEach(function (a) { a.classList.toggle('active', a.dataset.target === id); });
}
if ('IntersectionObserver' in window) {
  var spy = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) { if (entry.isIntersecting) setActive(entry.target.id); });
  }, { rootMargin: '-40% 0px -55% 0px', threshold: 0 });
  sections.forEach(function (s) { if (s) spy.observe(s); });
}

/* ---------- index view ---------- */
var body = document.body;
var toggleBtn = document.getElementById('indexToggle');
var indexView = document.getElementById('indexView');
var gridModeBtn = document.getElementById('gridMode');
var listModeBtn = document.getElementById('listMode');
var gridWrap = document.getElementById('indexGrid');
var listWrap = document.getElementById('indexList');
var SECTIONS = window.CT_SECTIONS || [];

function buildIndex() {
  if (!gridWrap || !listWrap || !SECTIONS.length) return;
  gridWrap.innerHTML = SECTIONS.map(function (s) {
    return '<button class="card" data-target="' + s.id + '" aria-label="Go to ' + s.name + '">' +
      '<span class="ph thumb" role="img" aria-label="Placeholder thumbnail for ' + s.name + '">' + s.name + '</span>' +
      '<span class="cap"><span>' + s.name + ', 2026</span><span>' + s.num + '</span></span>' +
      '</button>';
  }).join('');
  listWrap.innerHTML = SECTIONS.map(function (s) {
    return '<button class="list-row" data-target="' + s.id + '">' +
      '<span class="idx">' + s.num + '</span>' +
      '<span class="nm">' + s.name + '</span>' +
      '<span class="yr">2026</span>' +
      '<span>&rarr;</span>' +
      '</button>';
  }).join('');
}

function setIndexOpen(open) {
  body.classList.toggle('index-open', open);
  if (indexView) indexView.setAttribute('aria-hidden', String(!open));
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(open));
  var label = toggleBtn && toggleBtn.querySelector('.idx-label');
  if (label) label.textContent = open ? 'Close' : 'Index';
}

function goToSection(id) {
  var el = document.getElementById(id);
  if (!el) return;
  setIndexOpen(false);
  setActive(id);
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

buildIndex();

if (toggleBtn) toggleBtn.addEventListener('click', function () {
  setIndexOpen(!body.classList.contains('index-open'));
});
if (indexView) {
  indexView.addEventListener('click', function (e) {
    var t = e.target.closest('[data-target]');
    if (t) goToSection(t.getAttribute('data-target'));
  });
}
if (gridModeBtn && listModeBtn) {
  gridModeBtn.addEventListener('click', function () {
    indexView.dataset.mode = 'grid';
    gridModeBtn.setAttribute('aria-pressed', 'true');
    listModeBtn.setAttribute('aria-pressed', 'false');
  });
  listModeBtn.addEventListener('click', function () {
    indexView.dataset.mode = 'list';
    listModeBtn.setAttribute('aria-pressed', 'true');
    gridModeBtn.setAttribute('aria-pressed', 'false');
  });
}
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') { setIndexOpen(false); setRemoteOpen(false); }
});

/* ---------- remote: mobile toggle ---------- */
var remoteNav = document.getElementById('remoteNav');
var remoteFab = document.getElementById('remoteFab');
function setRemoteOpen(open) {
  if (!remoteNav || !remoteFab) return;
  remoteNav.classList.toggle('open', open);
  remoteFab.setAttribute('aria-expanded', String(open));
}
if (remoteFab && remoteNav) {
  remoteFab.addEventListener('click', function (e) {
    e.stopPropagation();
    setRemoteOpen(!remoteNav.classList.contains('open'));
  });
  remoteNav.addEventListener('click', function (e) {
    if (e.target.closest('a')) setRemoteOpen(false);
  });
  document.addEventListener('click', function (e) {
    if (!remoteNav.contains(e.target) && !remoteFab.contains(e.target)) setRemoteOpen(false);
  });
}

/* ---------- section panel toggles (icon buttons) ---------- */
document.querySelectorAll('.btn-row').forEach(function (row) {
  var buttons = Array.prototype.slice.call(row.querySelectorAll('.icon-btn'));
  function activate(btn) {
    buttons.forEach(function (b) {
      var on = b === btn;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-expanded', String(on));
      var panel = document.getElementById(b.getAttribute('aria-controls'));
      if (panel) panel.classList.toggle('is-open', on);
    });
  }
  buttons.forEach(function (btn, i) {
    btn.addEventListener('click', function () { activate(btn); });
    btn.addEventListener('keydown', function (e) {
      var next = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % buttons.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + buttons.length) % buttons.length;
      if (next !== null) { e.preventDefault(); buttons[next].focus(); activate(buttons[next]); }
    });
  });
});

/* ---------- device markers ---------- */
var markers = document.querySelectorAll('.marker');
markers.forEach(function (m) {
  m.addEventListener('click', function (e) {
    e.stopPropagation();
    var willOpen = !m.classList.contains('active');
    markers.forEach(function (o) { o.classList.remove('active'); });
    if (willOpen) m.classList.add('active');
  });
});
document.addEventListener('click', function () {
  markers.forEach(function (o) { o.classList.remove('active'); });
});
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') markers.forEach(function (o) { o.classList.remove('active'); });
});
