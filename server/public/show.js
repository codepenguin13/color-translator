/* /show — projector page: the teammate's 3D animal & plant scene in the centre
   (reusing their runtime.js, catalogue.js, GLB payload scheme, fonts and photo
   shader — none of their files are modified), plus a right-hand log of every
   capture. The model the server picked for the device thumbnail is the exact
   model that enters wearing the captured photo. */
(() => {
'use strict';
const api = window.Mapping3D;
const statusLine = document.querySelector('#status');
const namesBox = document.querySelector('#names');
const entriesBox = document.querySelector('#entries');

const MODEL_ROOT = '/screen/mapping-models/';
const PHOTO_ROOT = '/screen/' + encodeURIComponent('贴图材质') + '/';

/* ---------- 3D scene (same look as the teammate's life.js) ---------- */
const renderer = new api.Renderer({alpha: true, antialias: true});
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setClearColor(0xffffff, 0);
const canvas = renderer.domElement;
canvas.id = 'stage';
canvas.setAttribute('role', 'img');
document.querySelector('#stage').replaceWith(canvas);
const wrap = document.querySelector('#stage-wrap');
const camera = new api.Camera(31, 1, .05, 80);
const scene = new api.Scene();
scene.add(new api.HemisphereLight(0xfffaf3, 0xdbcfde, 2.1));
const sun = new api.DirectionalLight(0xffffff, 2.6);
sun.position.set(-3, 5, 6);
scene.add(sun);

function resize() {
  const w = wrap.clientWidth, h = wrap.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.position.set(0, .28, 2.7 + Math.max(0, .8 - camera.aspect) * 1.1);
  camera.lookAt(0, -.12, -1.15);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(wrap);
resize();

/* model loading via the teammate's offline payload scripts */
let offlineFiles = null;
function loadOfflineMap() {
  if (offlineFiles) return Promise.resolve(offlineFiles);
  return fetch(MODEL_ROOT + 'life.js').then(r => r.text()).then(text => {
    const m = text.match(/const offlineFiles = (\{.*?\});/s);
    if (!m) throw new Error('offlineFiles not found');
    offlineFiles = JSON.parse(m[1]);
    return offlineFiles;
  });
}
function readOfflineBlock(name) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = MODEL_ROOT + name;
    script.onload = () => {
      const encoded = window.mappingOfflinePayload;
      delete window.mappingOfflinePayload;
      script.remove();
      if (!encoded) { reject(new Error('empty payload ' + name)); return; }
      resolve(Uint8Array.fromBase64 ? Uint8Array.fromBase64(encoded) : Uint8Array.from(atob(encoded), c => c.charCodeAt(0)));
    };
    script.onerror = () => { script.remove(); reject(new Error('missing ' + name)); };
    document.head.append(script);
  });
}
const loader = new api.Loader();
let assetQueue = Promise.resolve();
function loadModel(url) {
  const job = assetQueue.then(async () => {
    const map = await loadOfflineMap();
    const names = map[url];
    if (!names) throw new Error('no offline entry ' + url);
    const blocks = [];
    for (const name of names) blocks.push(await readOfflineBlock(name));
    const combined = new Uint8Array(blocks.reduce((s, b) => s + b.byteLength, 0));
    let off = 0;
    for (const b of blocks) { combined.set(b, off); off += b.byteLength; }
    return loader.parseAsync(combined.buffer, '');
  });
  assetQueue = job.catch(() => {});
  return job;
}

/* the teammate's texture-material photos (fallback surfaces) */
const photoNames = ["4B710060-BAD0-499C-AD15-C6B055D47F5F.jpg", "IMG_2802.jpeg", "IMG_3045.JPG", "IMG_3045.jpeg", "IMG_3195.JPG", "IMG_3203.JPG", "IMG_3304.JPG", "IMG_3305.JPG", "IMG_3318.jpeg", "IMG_3546.JPG", "IMG_3622.JPG", "IMG_3651.JPG", "IMG_3701.JPG", "IMG_3724.JPG", "IMG_3746.PNG", "IMG_3760.JPG", "IMG_3770.JPG"];
const photoCache = new Map();
function makePhoto(url) {
  if (!photoCache.has(url)) photoCache.set(url, new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas2 = document.createElement('canvas');
      const scale = Math.min(1, 768 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas2.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas2.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas2.getContext('2d').drawImage(image, 0, 0, canvas2.width, canvas2.height);
      resolve(canvas2);
    };
    image.onerror = () => reject(new Error('cannot read ' + url));
    image.src = url;
  }).catch(e => { photoCache.delete(url); throw e; }));
  return photoCache.get(url);
}

/* the teammate's scan-surface shader: photo onto every mesh of a model */
function applySurface(object, input) {
  const texture = new api.Texture(input.image);
  texture.colorSpace = 'srgb';
  texture.needsUpdate = true;
  const clones = new Set();
  object.traverse(mesh => {
    if (!mesh.isMesh) return;
    const uv = Boolean(mesh.geometry.attributes.uv);
    if (!uv) mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox;
    const material = original => {
      const copy = original.clone();
      clones.add(copy);
      copy.onBeforeCompile = shader => {
        shader.uniforms.scannedSurface = {value: texture};
        let vertex = 'varying vec2 scanUV;\n';
        if (!uv) {
          const extent = bounds.getSize(new api.Vector());
          shader.uniforms.scanMin = {value: new api.Vector(bounds.min.x, bounds.min.y, bounds.min.z)};
          shader.uniforms.scanSpan = {value: new api.Vector(Math.max(.001, extent.x), Math.max(.001, extent.y), Math.max(.001, extent.z))};
          vertex += 'uniform vec3 scanMin;\nuniform vec3 scanSpan;\n';
        }
        shader.vertexShader = vertex + shader.vertexShader.replace('#include <uv_vertex>',
          '#include <uv_vertex>\nscanUV=' + (uv ? 'uv' : 'vec2((position.x+position.z-scanMin.x-scanMin.z)/(scanSpan.x+scanSpan.z),(position.y-scanMin.y)/scanSpan.y)') + ';');
        shader.fragmentShader = 'uniform sampler2D scannedSurface;\nvarying vec2 scanUV;\n' + shader.fragmentShader
          .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb=texture2D(scannedSurface,clamp(scanUV,0.0,1.0)).rgb;')
          .replace('#include <opaque_fragment>', 'outgoingLight=diffuseColor.rgb;\n#include <opaque_fragment>');
      };
      copy.customProgramCacheKey = () => uv ? 'show-photo-uv' : 'show-photo-projected';
      return copy;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(material) : material(mesh.material);
  });
  return {clones, scanTexture: texture};
}
function sourceMaterialsOf(model) {
  const set = new Set();
  model.traverse(mesh => {
    if (mesh.isMesh) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) set.add(m);
  });
  return set;
}
function releaseModel(model, materials) {
  const geometries = new Set(), textures = new Set();
  model.traverse(mesh => { if (mesh.isMesh) geometries.add(mesh.geometry); });
  geometries.forEach(g => g.dispose());
  materials.forEach(m => {
    for (const v of Object.values(m)) if (v && v.isTexture) textures.add(v);
    m.dispose();
  });
  textures.forEach(t => t.dispose());
}

/* ambient lanes: walking animals crossing the stage (teammate's lane table) */
const lanes = [
  {z: 1.05, size: 2.68, speed: .34},
  {z: -.35, size: 2.24, speed: .38},
  {z: -1.38, size: 1.76, speed: .31},
  {z: -2.18, size: 1.48, speed: .29}
];
const walkers = [];
let walkerIndex = 0;
let featured = null;
let plantsGltf = null;
const laneY = z => -.80 - .23 * z;

function normalise(model, targetSize) {
  const bounds = new api.Box().setFromObject(model);
  if (bounds.isEmpty()) throw new Error('model has no bounds');
  const centre = bounds.getCenter(new api.Vector());
  const size = bounds.getSize(new api.Vector());
  const ratio = targetSize / Math.max(size.x, size.y, size.z, 1e-6);
  const pivot = new api.Group();
  pivot.scale.setScalar(ratio);
  pivot.position.set(-centre.x * ratio, -bounds.min.y * ratio, -centre.z * ratio);
  pivot.add(model);
  return pivot;
}
function clipFor(asset) {
  return (asset.animations || []).find(a => /walk|trot|crawl|swim|fly/i.test(a.name) && a.duration > 0 && a.tracks.length) ||
    (asset.animations || []).find(a => a.duration > 0 && a.tracks.length);
}

async function spawnWalker(slot) {
  const catalogue = window.mappingCatalogue.animals;
  const item = catalogue[walkerIndex++ % catalogue.length];
  try {
    const asset = await loadModel(item.url);
    const model = asset.scene;
    const materials = sourceMaterialsOf(model);
    const pivot = normalise(model, lanes[slot].size);
    const anchor = new api.Group();
    anchor.add(pivot);
    const photo = photoNames[(walkerIndex * 7 + slot * 3) % photoNames.length];
    let paint = null;
    try { paint = applySurface(model, {image: await makePhoto(PHOTO_ROOT + encodeURIComponent(photo))}); }
    catch (_) {}
    const clip = clipFor(asset);
    const mixer = clip ? new api.Mixer(model) : null;
    if (mixer) mixer.clipAction(clip).play();
    const actor = {slot, anchor, model, materials, paint, mixer, lane: lanes[slot], x: -7 - slot * 1.9, kind: 'walker'};
    anchor.position.set(actor.x, laneY(actor.lane.z), actor.lane.z);
    scene.add(anchor);
    walkers.push(actor);
  } catch (error) { console.warn('walker failed', item.url, error.message); }
}
function fillWalkers() {
  for (let slot = 0; slot < lanes.length; slot++) {
    if (walkers.some(w => (w.slot === slot) || (w.pending && w.pendingSlot === slot))) continue;
    const dead = walkers.find(w => w.pending && w.pendingSlot === slot);
    if (dead) walkers.splice(walkers.indexOf(dead), 1);
    walkers.push({pending: true, pendingSlot: slot});
    spawnWalker(slot).finally(() => {
      const marker = walkers.find(w => w.pending && w.pendingSlot === slot);
      if (marker) walkers.splice(walkers.indexOf(marker), 1);
    });
  }
}
/* featured entrants are coloured by the captured dominant hex — flat colour,
   shading from the scene lights (per the spec: only the colour flows through) */
function applyCaptureColour(object, hex) {
  const clones = new Set();
  const value = parseInt(String(hex || '#888888').slice(1), 16);
  object.traverse(mesh => {
    if (!mesh.isMesh) return;
    const wrap = original => {
      const copy = original.clone();
      clones.add(copy);
      copy.map = null;
      if (copy.color && copy.color.setHex) copy.color.setHex(value);
      if ('metalness' in copy) copy.metalness = 0;
      if ('roughness' in copy) copy.roughness = 0.9;
      return copy;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(wrap) : wrap(mesh.material);
  });
  return clones;
}
function retire(actor) {
  const i = walkers.indexOf(actor);
  if (i !== -1) walkers.splice(i, 1);
  scene.remove(actor.anchor);
  if (actor.paint) {
    actor.paint.clones.forEach(m => m.dispose());
    if (actor.paint.scanTexture) actor.paint.scanTexture.dispose();
  }
  releaseModel(actor.model, actor.materials);
}

/* featured entrant: the exact model the server chose, wearing the capture */
async function mountFeatured(rec) {
  if (!rec.model || !rec.model.id) return;
  statusLine.textContent = '下一只入场 · ' + (rec.model.name || rec.model.id);
  let item, model, materials, mixer = null, paint;
  try {
    if (rec.model.kind === 'animal') {
      item = window.mappingCatalogue.animals.find(a => a.url === rec.model.id) || {name: rec.model.name, ko: rec.model.ko};
      const asset = await loadModel(rec.model.id);
      model = asset.scene;
      const clip = clipFor(asset);
      mixer = clip ? new api.Mixer(model) : null;
      if (mixer) mixer.clipAction(clip).play();
    } else {
      item = rec.model;
      if (!plantsGltf) plantsGltf = await loadModel('plants.glb');
      model = (plantsGltf.scene.getObjectByName(rec.model.id) || {}).clone(true);
      if (!model) throw new Error('plant not found ' + rec.model.id);
    }
    materials = sourceMaterialsOf(model);
    paint = {clones: applyCaptureColour(model, rec.hex), scanTexture: null};
    const pivot = normalise(model, 2.5);
    const anchor = new api.Group();
    anchor.add(pivot);
    const actor = {anchor, model, materials, paint, mixer, t: 0, item, kind: 'featured'};
    scene.add(anchor);
    if (featured) {
      const old = featured;
      featured = null;
      retire(old);
    }
    featured = actor;
    renderNames();
    statusLine.textContent = '已入场 · ' + item.name;
  } catch (error) {
    console.warn('featured mount failed', error.message);
    statusLine.textContent = '入场失败 · ' + (rec.model.name || rec.model.id);
  }
}
function renderNames() {
  namesBox.replaceChildren();
  if (featured && featured.item) {
    const zh = document.createElement('span');
    zh.textContent = featured.item.name;
    const ko = document.createElement('span');
    ko.className = 'ko';
    ko.textContent = featured.item.ko || '';
    zh.append(ko);
    namesBox.append(zh);
  }
}

/* animation loop */
let frameAt = 0;
let lastTopUp = 0;
function draw(now) {
  requestAnimationFrame(draw);
  const dt = frameAt ? Math.min(.05, (now - frameAt) / 1000) : 0;
  frameAt = now;
  if (now - lastTopUp > 2000) { lastTopUp = now; fillWalkers(); }
  for (const actor of walkers.slice()) {
    if (actor.pending) continue;
    actor.x += actor.lane.speed * dt;
    if (actor.x > 7) {
      const slot = actor.slot;
      retire(actor);
      fillWalkers();
      continue;
    }
    actor.anchor.position.set(actor.x, laneY(actor.lane.z), actor.lane.z);
    if (actor.mixer) actor.mixer.update(dt * (.6 + actor.slot % 4 * .04));
  }
  if (featured) {
    const f = featured;
    f.t += dt;
    /* in: 2.2s to centre, hold 3.2s (with a look-around), out: 2.2s */
    const inPhase = Math.min(1, f.t / 2.2);
    const outPhase = Math.max(0, (f.t - 5.4) / 2.2);
    const ease = inPhase * inPhase * (3 - 2 * inPhase);
    const x = -4.6 + 4.6 * ease + 4.6 * outPhase;
    const z = .55 + (-.25 - .55) * ease;
    f.anchor.position.set(x, laneY(z), z);
    f.anchor.rotation.y = f.t > 2.2 && f.t < 5.4 ? Math.sin(f.t * 1.4) * .3 : (f.t < 2.2 ? Math.PI * .9 : Math.PI * .1);
    if (f.mixer) f.mixer.update(dt);
    if (f.t > 7.8) {
      const old = featured;
      featured = null;
      retire(old);
      renderNames();
      statusLine.textContent = '';
    }
  }
  renderer.render(scene, camera);
}
requestAnimationFrame(draw);

/* ---------- sidebar log ---------- */
function fmtTime(iso) {
  try { return new Date(iso).toLocaleTimeString([], {hour12: false}); } catch (_) { return ''; }
}
function addEntry(rec, prepend = true) {
  if (!rec || typeof rec.hex !== 'string') return;
  const empty = entriesBox.querySelector('.empty');
  if (empty) empty.remove();
  const li = document.createElement('li');
  const top = document.createElement('div');
  top.className = 'entry-top';
  const sw = document.createElement('span');
  sw.className = 'swatch';
  sw.style.background = rec.hex;
  const wn = document.createElement('span');
  wn.className = 'werner';
  wn.textContent = (rec.werner && rec.werner.name) || '';
  const tm = document.createElement('span');
  tm.className = 'time';
  tm.textContent = fmtTime(rec.timestamp);
  top.append(sw, wn, tm);
  const names = document.createElement('div');
  names.className = 'entry-names';
  if (rec.korean && rec.korean.name) {
    const ko = document.createElement('span');
    ko.className = 'ko';
    ko.textContent = rec.korean.name + (rec.korean.hanja ? ' ' + rec.korean.hanja : '');
    names.append(ko);
  }
  if (rec.chinese && rec.chinese.name) {
    const zh = document.createElement('span');
    zh.className = 'zh';
    zh.textContent = rec.chinese.name;
    names.append(zh);
    const py = document.createElement('span');
    py.className = 'pinyin';
    py.textContent = rec.chinese.pinyin || '';
    names.append(py);
  }
  const hex = document.createElement('div');
  hex.className = 'hex';
  hex.textContent = rec.hex.toUpperCase();
  li.append(top, names, hex);
  prepend ? entriesBox.prepend(li) : entriesBox.append(li);
}

/* ---------- live feed ---------- */
const es = new EventSource('/api/events');
es.onmessage = e => {
  try {
    const rec = JSON.parse(e.data);
    addEntry(rec);
    mountFeatured(rec);
  } catch (_) {}
};
es.onerror = () => {};
fetch('/api/records').then(r => r.json()).then(list => {
  if (!Array.isArray(list)) return;
  for (const rec of list.slice().reverse()) addEntry(rec);
}).catch(() => {});

/* boot the ambient scene */
fillWalkers();
})();
