/* screen-life — fork of soton-2/mapping-models/life.js with three changes:
   1. ambient parade (stock catalogue animals with stock textures) is OFF by
      default; every captured animal mounts into the front lanes instead, so
      the last few captured creatures accumulate and keep walking.
      Restore the teammate's ambient behaviour with ?ambient=1.
   2. captured plants mount smaller and sit further back in the scene.
   3. exposes _actors() for diagnostics. Everything else is the teammate's code. */
(() => {
  const ambientOn = (() => {
    try { return new URLSearchParams(location.search).get('ambient') === '1'; }
    catch { return false; }
  })();
  const panel = document.querySelector('#life-panel');
  const hint = panel.querySelector('.life-status');
  const assetRoot = new URL('/screen/mapping-models/', location.href);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const api = window.Mapping3D;
  const loader = new api.Loader();
  let renderer, scene, camera, plants, latest;
  let animalIndex = 0;
  let plantIndex = 0;
  let request = 0;
  let textureCount=0;
  const scanQueue=[];
  let scanLoading=false;


  let startCount = 0;
  function start() {
    startCount++;
    if (renderer) return;
    renderer = new api.Renderer({ alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
    renderer.setClearColor(0xffffff, 0);
    panel.querySelector('.life-model').append(renderer.domElement);
    camera = new api.Camera(31, 1, .05, 80);
    scene = new api.Scene();
    scene.add(new api.HemisphereLight(0xfffaf3, 0xdbcfde, 2.1));
    const light = new api.DirectionalLight(0xffffff, 2.6);
    light.position.set(-3, 5, 6);
    scene.add(light);
    new ResizeObserver(resize).observe(panel);
    resize();
    /* Drive draw() with our own rAF loop instead of the renderer's —
       in some environments (headless/swiftshader) setAnimationLoop never
       fires its callback, freezing elapsedVisible at 0 and every animation */
    const loop = () => { draw(performance.now()); window.requestAnimationFrame(loop); };
    window.requestAnimationFrame(loop);
  }

  function resize() {
    if (!renderer || !panel.clientWidth || !panel.clientHeight) return;
    const w = panel.clientWidth, h = panel.clientHeight;
    renderer.setSize(w,h,false);
    camera.aspect = w/h;
    camera.position.set(0, .28, 2.7+Math.max(0,.8-camera.aspect)*1.1);
    camera.lookAt(0,-.12,-1.15);
    camera.updateProjectionMatrix();
    const sdist = Math.max(0.6, camera.position.z - FRONT_Z);
    const svisH = 2 * Math.tan(camera.fov * Math.PI / 360) * sdist;
    const svisW = svisH * Math.max(0.05, w / h);
    frontTarget = Math.min(0.47 * svisH, 0.72 * svisW);
  }

  const photoNames = ["4B710060-BAD0-499C-AD15-C6B055D47F5F.jpg", "IMG_2802.jpeg", "IMG_3045.JPG", "IMG_3045.jpeg", "IMG_3195.JPG", "IMG_3203.JPG", "IMG_3304.JPG", "IMG_3305.JPG", "IMG_3318.jpeg", "IMG_3546.JPG", "IMG_3622.JPG", "IMG_3651.JPG", "IMG_3701.JPG", "IMG_3724.JPG", "IMG_3746.PNG", "IMG_3760.JPG", "IMG_3770.JPG"];
  const photoCache = new Map();
  function makePhoto(name) {
    if(!photoCache.has(name)) photoCache.set(name,new Promise((resolve,reject)=>{
      const image=new Image();
      image.onload=()=>{
        const canvas=document.createElement('canvas');
        const scale=Math.min(1,768/Math.max(image.naturalWidth,image.naturalHeight));
        canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
        canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
        canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
        resolve(canvas);
      };
      image.onerror=()=>reject(new Error('Unable to load texture '+name));
      image.src=new URL('../'+encodeURIComponent('贴图材质')+'/'+encodeURIComponent(name),assetRoot).href;
    }).catch(error=>{photoCache.delete(name);throw error;}));
    return photoCache.get(name);
  }

  async function surface(sample) {
    if(sample?.patch) return {image:sample.patch,label:'Camera image'};
    const first=(textureCount++*5)%photoNames.length;
    for(let i=0;i<photoNames.length;i++) {
      const name=photoNames[(first+i)%photoNames.length];
      try {return {image:await makePhoto(name),label:name};}
      catch(error){console.warn(error.message);}
    }
    throw Error('No usable images found in the texture folder');
  }

  function applySurface(object,input) {
    const texture=new api.Texture(input.image);
    texture.colorSpace='srgb';
    texture.needsUpdate=true;
    const clones=new Set();
    object.traverse(mesh=>{
      if(!mesh.isMesh) return;
      const uv=Boolean(mesh.geometry.attributes.uv);
      if(!uv) mesh.geometry.computeBoundingBox();
      const bounds=mesh.geometry.boundingBox;
      const material=original=>{
        const copy=original.clone();
        clones.add(copy);
        copy.onBeforeCompile=shader=>{
          shader.uniforms.scannedSurface={value:texture};
          let vertex='varying vec2 scanUV;\n';
          if(!uv) {
            const extent=bounds.getSize(new api.Vector());
            shader.uniforms.scanMin={value:new api.Vector(bounds.min.x,bounds.min.y,bounds.min.z)};
            shader.uniforms.scanSpan={value:new api.Vector(Math.max(.001,extent.x),Math.max(.001,extent.y),Math.max(.001,extent.z))};
            vertex+='uniform vec3 scanMin;\nuniform vec3 scanSpan;\n';
          }
          shader.vertexShader=vertex+shader.vertexShader.replace('#include <uv_vertex>',
            '#include <uv_vertex>\nscanUV='+ (uv?'uv':'vec2((position.x+position.z-scanMin.x-scanMin.z)/(scanSpan.x+scanSpan.z),(position.y-scanMin.y)/scanSpan.y)') +';');
          shader.fragmentShader='uniform sampler2D scannedSurface;\nvarying vec2 scanUV;\n'+shader.fragmentShader
            .replace('#include <map_fragment>','#include <map_fragment>\ndiffuseColor.rgb=texture2D(scannedSurface,clamp(scanUV,0.0,1.0)).rgb;')
            .replace('#include <opaque_fragment>','outgoingLight=diffuseColor.rgb;\n#include <opaque_fragment>');
        };
        copy.customProgramCacheKey=()=>uv?'mapping-photo-uv':'mapping-photo-projected';
        return copy;
      };
      mesh.material=Array.isArray(mesh.material)?mesh.material.map(material):material(mesh.material);
    });
    return {clones,scanTexture:texture,label:input.label};
  }

  function releaseModel(model,materials) {
    const geometries = new Set();
    const textures = new Set();
    model.traverse(mesh=>{ if(mesh.isMesh) geometries.add(mesh.geometry); });
    geometries.forEach(g=>g.dispose());
    materials.forEach(m=>{
      for(const value of Object.values(m)) if(value?.isTexture) textures.add(value);
      m.dispose();
    });
    textures.forEach(texture=>texture.dispose());
  }

  let assetQueue=Promise.resolve();
  function loadModel(url) {
    const job=assetQueue.then(()=>readModel(url));
    assetQueue=job.catch(()=>{});
    return job;
  }

  async function readModel(url) {
    // Script payloads also load in VS Code previews opened from file URLs.
    const payload = await new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src=new URL(url+'.js',assetRoot).href;
      script.onload=()=>{
        const encoded=window.mappingModelPayload;
        delete window.mappingModelPayload;
        script.remove();
        if(encoded) resolve(encoded); else reject(new Error('Model file is empty'));
      };
      script.onerror=()=>{script.remove();reject(new Error('Unable to load local model'))};
      document.head.append(script);
    });
    const bytes=Uint8Array.fromBase64 ? Uint8Array.fromBase64(payload) : Uint8Array.from(atob(payload),c=>c.charCodeAt(0));
    return loader.parseAsync(bytes.buffer,'');
  }

  function getPlants() {
    if (!plants) plants = loadModel('plants.glb').catch(error=>{plants=null;throw error;});
    return plants;
  }

  function sourceMaterialsOf(model) {
    const materials=new Set();
    model.traverse(mesh=>{
      if(mesh.isMesh) for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material]) materials.add(m);
    });
    return materials;
  }

  const troupe = [];
  /* one flat ground plane; every creature stands on it, feet inside the frame */
  const GROUND_Y = -0.30;
  /* captured creatures accumulate, wandering slowly inside the panel; depth
     order = capture order (newest in front at full size). */
  const FRONT_Z = 0.15;
  const DEPTH_STEP = 0.40;
  const DEPTH_SHRINK = 0.82;
  const DEPTH_BAND = 0.26;
  const MIN_Z = -2.7;
  const MAX_ANIMALS = 8;
  let frontTarget = 0.6;
  const lanes = [
    {z: 0.15, speed:.30, dir:1, seed:.20},
    {z:-0.55, speed:.33, dir:-1, seed:.62},
    {z:-1.15, speed:.29, dir:1, seed:.48},
    {z:-1.75, speed:.27, dir:-1, seed:.30}
  ];
  let planting=false;
  let frameAt=0;
  let elapsedVisible=0;
  let filling=false;
  let paused=false;
  /* the bottom strip of traditional colour names is gone — captures now carry
     their witness + Werner name as a floating label beside the creature */
  const names=panel.querySelector('.parade-names');
  if (names) { names.replaceChildren(); names.style.display = 'none'; }

  /* floating label near a captured creature: Werner witness + Werner colour
     name, fading out after ~6 s; the creature keeps wandering */
  const labelStyle = document.createElement('style');
  labelStyle.textContent = [
    '.screen-life-label{position:absolute;z-index:3;pointer-events:none;text-align:center;',
    'font-family:Georgia,serif;background:rgba(255,254,251,.9);border:1px solid #cbc7bd;',
    'border-radius:3px;padding:5px 10px 6px;max-width:210px;opacity:0;',
    'transform:translate(-50%,-100%) translateY(6px);transition:opacity .5s,transform .5s}',
    '.screen-life-label.in{opacity:1;transform:translate(-50%,-100%) translateY(0)}',
    '.screen-life-label.out{opacity:0}',
    '.screen-life-label .w-category{display:block;font-size:8px;letter-spacing:.3em;opacity:.58;margin-bottom:2px}',
    '.screen-life-label .w-text{display:block;font-family:Maru,Georgia,serif;font-size:13px;line-height:1.35;color:#241f20}',
    '.screen-life-label .w-name{display:block;font-family:Slabo,Georgia,serif;font-size:10px;color:#625f55;margin-top:2px;letter-spacing:.05em}'
  ].join('\n');
  document.head.append(labelStyle);
  const traditionalColours=[
    {zh:'豆沙',ko:'팥색',hex:'#481E1C'},
    {zh:'枸枢红',ko:'구추홍색',hex:'#ED3333'},
    {zh:'夜灰',ko:'야회색',hex:'#847C74'},
    {zh:'瓦灰',ko:'기와회색',hex:'#867E76'},
    {zh:'明灰',ko:'밝은회색',hex:'#8A988E'},
    {zh:'虾壳青',ko:'새우껍질청색',hex:'#869D9D'},
    {zh:'冰山蓝',ko:'빙산청색',hex:'#A4ACA7'},
    {zh:'凤信紫',ko:'봉신자색',hex:'#C8ADC4'},
    {zh:'艾绿',ko:'쑥빛',hex:'#CAD3C3'},
    {zh:'芝兰紫',ko:'지란자색',hex:'#E9CCD3'}
  ];

  function routeFor(slot,edge,first) {
    const sign=slot%2===0?1:-1;
    const reach=edge+0.3;   /* enter/exit just off the panel edge, not far outside */
    const routes=[
      {origin:[-reach,1.0],bend:[-.25,.77],middle:[.18,.82],turn:[.86,1.29],exit:[reach,1.11],hold:2.3},
      {origin:[reach,-.67],bend:[1.04,-1.08],middle:[.52,-.86],turn:[-.14,.66],exit:[-reach,1.30],hold:0},
      {origin:[.42,-4.45],bend:[.87,-2.80],middle:[.34,-1.28],turn:[-.27,-.62],exit:[-reach,.35],hold:2.7},
      {origin:[-reach,-.30],bend:[-.76,-1.8],middle:[.15,-1.65],turn:[.78,-.76],exit:[reach,-.93],hold:0},
      {origin:[reach,1.24],bend:[.78,1.18],middle:[.23,.74],turn:[.25,-.53],exit:[reach,-1.17],hold:2.6}
    ];
    const r=routes[slot%routes.length];
    const mirror=slot>=routes.length?-1:1;
    const point=([x,z])=>[x*mirror,z];
    const origin=first ? [(slot===2?.45:(-.48+slot*.26)*sign),r.origin[1]+(slot===2?1.7:0)] : r.origin;
    const segments=[];
    let start=0;
    for(const [from,control,to,hold] of [[origin,r.bend,r.middle,r.hold],[r.middle,r.turn,r.exit,0]]) {
      const [a,b,c]=[from,control,to].map(point);
      const duration=Math.max(4,(Math.hypot(b[0]-a[0],b[1]-a[1])+Math.hypot(c[0]-b[0],c[1]-b[1]))/(.41+slot%4*.043));
      const segment={a,b,c,time:start,duration,hold};
      segments.push(segment);
      start+=duration+hold;
    }
    return {segments,duration:start};
  }

  function along(route,time) {
    const segment=route.segments.find(s=>time<s.time+s.duration+s.hold)||route.segments.at(-1);
    const clock=time-segment.time;
    const u=Math.max(0,Math.min(1,clock/segment.duration));
    const stopped=clock>segment.duration&&segment.hold>0;
    const startsAfterHold=segment!==route.segments[0]&&route.segments[0].hold>0;
    const ease=segment.hold>0?u*u*(3-2*u):startsAfterHold?u*u*(2-u):u;
    const v=1-ease;
    const blend=axis=>v*v*segment.a[axis]+2*v*ease*segment.b[axis]+ease*ease*segment.c[axis];
    const tangent=axis=>v*(segment.b[axis]-segment.a[axis])+ease*(segment.c[axis]-segment.b[axis]);
    return {x:blend(0),z:blend(1),heading:Math.atan2(tangent(0),tangent(1)),stopped,holdTime:Math.max(0,clock-segment.duration)};
  }

  function boundaryHalfWidth(z) {
    const aspect = panel.clientWidth && panel.clientHeight ? panel.clientWidth / panel.clientHeight : 1;
    const d = Math.max(0.6, camera.position.z - z);
    return 2 * Math.tan(camera.fov * Math.PI / 360) * d * aspect / 2;
  }

  function startLeaving(actor) {
    actor.leaving = true;
    actor.leaveDir = actor.anchor.position.x >= 0 ? 1 : -1;
    actor.frozenDepth = actor.depth;
  }

  /* captures-only: each captured creature wanders slowly inside the panel.
     depth order = capture order; depth 0 = newest (front), older recede. */
  /* floating witness + Werner colour name label — tracks the creature, ~6 s */
  const labelV = new api.Vector(0, 0, 0);
  function updateLabel(actor) {
    const el = actor.labelEl;
    if (!el) return;
    const age = elapsedVisible - actor.labelBorn;
    if (age > 5.3) el.classList.add('out');
    if (age > 6.2) { el.remove(); actor.labelEl = null; return; }
    labelV.set(actor.anchor.position.x, actor.anchor.position.y + actor.labelLift * 1.04 + 0.06, actor.anchor.position.z);
    labelV.project(camera);
    /* keep the label inside the panel: clamp horizontally and pull down if the
       creature's head projects above the panel top */
    const half = 104;
    const rawX = (labelV.x * 0.5 + 0.5) * panel.clientWidth;
    const rawY = (-labelV.y * 0.5 + 0.5) * panel.clientHeight;
    el.style.left = Math.min(Math.max(rawX, half * 0.4), panel.clientWidth - half * 0.4).toFixed(1) + 'px';
    el.style.top = Math.min(Math.max(rawY, 4), panel.clientHeight - 8).toFixed(1) + 'px';
  }

  function updateWandering(actor, elapsed, dt) {
    const captured = troupe.filter(a => a.animal && a.wander);
    const idx = captured.indexOf(actor);
    const targetDepth = actor.leaving ? actor.frozenDepth : (captured.length - 1 - idx);
    actor.depth += (targetDepth - actor.depth) * Math.min(1, dt * 1.3);
    const depthZ = FRONT_Z - Math.min(actor.depth, 20) * DEPTH_STEP;
    actor.zHome = Math.max(MIN_Z, depthZ);

    const aspect = panel.clientWidth && panel.clientHeight ? panel.clientWidth / panel.clientHeight : 1;
    const ratio = (frontTarget * Math.pow(DEPTH_SHRINK, actor.depth)) / actor.fit.maxDim;
    const pivot = actor.anchor.children[0];
    if (pivot) {
      pivot.scale.setScalar(ratio);
      pivot.position.set(-actor.fit.cx * ratio, -actor.fit.minY * ratio, -actor.fit.cz * ratio);
    }
    actor.worldHalf = actor.fit.span * ratio;
    const bound = Math.max(0.05, boundaryHalfWidth(actor.zHome) - actor.worldHalf - 0.04);

    if (actor.leaving) {
      actor.wanderTarget = { x: actor.leaveDir * (bound + 1.6), z: actor.zHome };
    } else if (!actor.wanderTarget) {
      actor.wanderTarget = {
        x: (Math.random() * 2 - 1) * bound,
        z: Math.max(MIN_Z, Math.min(FRONT_Z + 0.25, actor.zHome + (Math.random() * 2 - 1) * DEPTH_BAND))
      };
      actor.wanderTimer = 5 + Math.random() * 7;
    }
    actor.wanderTimer -= dt;
    actor.pause -= dt;

    const dx = actor.wanderTarget.x - actor.anchor.position.x;
    const dz = actor.wanderTarget.z - actor.anchor.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.10 && !actor.leaving) {
      actor.pause = 1.6 + Math.random() * 2.8;
      actor.wanderTarget = null;
    }

    const want = actor.pause > 0 || !actor.wanderTarget
      ? 0
      : (actor.leaving ? actor.speed * 1.6 : actor.speed);
    actor.curSpeed += (want - actor.curSpeed) * Math.min(1, dt * 2.3);
    actor.move += ((want > 0 ? 1 : 0) - actor.move) * Math.min(1, dt * 2.1);
    const heading = Math.atan2(dx, dz);

    if (dist > 0.02) {
      let diff = heading - actor.anchor.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      actor.anchor.rotation.y += diff * Math.min(1, dt * 3.4);
    }

    let vx = Math.sin(heading) * actor.curSpeed;
    let vz = Math.cos(heading) * actor.curSpeed;
    /* gentle separation so creatures do not pile into each other */
    for (const o of troupe) {
      if (o === actor || !o.wander) continue;
      const ox = o.anchor.position.x - actor.anchor.position.x;
      const oz = o.anchor.position.z - actor.anchor.position.z;
      const od = Math.hypot(ox, oz);
      const minD = (actor.worldHalf ?? 0.2) + (o.worldHalf ?? 0.2) + 0.07;
      if (od > 1e-4 && od < minD) {
        const push = (minD - od) / minD;
        vx -= (ox / od) * push * 0.5;
        vz -= (oz / od) * push * 0.5;
      }
    }
    let nx = actor.anchor.position.x + vx * dt;
    let nz = actor.anchor.position.z + vz * dt;
    const lim = actor.leaving ? bound + 1.6 : bound;
    nx = Math.max(-lim, Math.min(lim, nx));
    const zLo = Math.max(MIN_Z, actor.zHome - DEPTH_BAND), zHi = actor.zHome + DEPTH_BAND;
    nz = Math.max(zLo, Math.min(zHi, nz));
    if (actor.leaving && Math.abs(nx) >= bound + 1.25) { remove(actor); return; }

    /* bobbing sway for clip-less models (others come from the walk clip) */
    const bob = actor.bobAmp ? Math.sin(elapsed * 2.0 + actor.phase) * actor.bobAmp * actor.move : 0;
    const sway = actor.bobAmp ? Math.cos(elapsed * 1.35 + actor.phase) * 0.026 * actor.move : 0;
    actor.anchor.position.set(nx, GROUND_Y + bob, nz);
    actor.anchor.rotation.z = sway;

    /* keep the AnimationMixer updated every frame; walk speed tracks movement
       speed so the feet do not skate. Idle clip fades in when paused. */
    const m = Math.max(0, Math.min(1, actor.move));
    if (actor.walkAction) {
      actor.walkAction.timeScale = actor.clipIsIdle ? 1 : Math.max(0, Math.min(1.8, actor.curSpeed / actor.speedRef));
      if (actor.idleAction) {
        actor.walkAction.setEffectiveWeight(m);
        actor.idleAction.setEffectiveWeight(1 - m);
      }
    }
    actor.mixer?.update(dt);
  }

  function moveAnimal(actor,elapsed,dt) {
    const pose=along(actor.route,elapsed);
    actor.anchor.position.set(pose.x,GROUND_Y,pose.z);
    actor.anchor.rotation.y+=Math.atan2(Math.sin(pose.heading-actor.anchor.rotation.y),Math.cos(pose.heading-actor.anchor.rotation.y))*Math.min(1,dt*3.3);
    if(actor.lookBase && actor.neck) {
      actor.neck.rotation.copy(actor.lookBase);
      actor.lookBase=null;
    }
    if(pose.stopped) {
      if(actor.neck) {
        actor.lookBase=actor.neck.rotation.clone();
        actor.neck.rotation.y+=Math.sin(pose.holdTime*2.2)*.28;
        actor.neck.rotation.x+=Math.sin(pose.holdTime*1.8)*.12;
      } else actor.anchor.rotation.y+=Math.sin(pose.holdTime*2.75)*.08;
    } else actor.mixer?.update(dt*(.63+actor.slot%4*.038));
  }

  let drawCount = 0;
  function draw(now) {
    drawCount++;
    const dt=frameAt?Math.max(0,Math.min(.05,(now-frameAt)/1000)):0;
    frameAt=now;
    if(panel.hidden||paused) return;
    elapsedVisible+=dt;
    for(const actor of [...troupe]) {
      const elapsed=elapsedVisible-actor.starts;
      actor.anchor.visible=elapsed>=0;
      if(elapsed<0) continue;
      if (actor.labelEl) updateLabel(actor);
      if(actor.animal) {
        if (actor.wander) { updateWandering(actor, elapsed, dt); continue; }
        moveAnimal(actor,elapsed,dt);
        if(elapsed>=actor.route.duration) {
          remove(actor);
          if(actor.slot===lanes.length || !ambientOn) cueScan();
          else fillTroupe();
        }
      } else {
        const enter=Math.min(1,elapsed/3.5);
        const exit=actor.leaves===undefined?0:Math.max(0,Math.min(1,(elapsedVisible-actor.leaves)/2.8));
        actor.anchor.position.y=actor.lane.y-(1-enter)*1.7-exit*2.2;
        if(exit>=1){remove(actor);continue;}
        actor.anchor.rotation.y=.17+Math.sin(elapsed*.65)*.10;
        actor.anchor.rotation.z=Math.sin(elapsed*.93)*.025;
      }
    }
    renderer.render(scene,camera);
  }

  function remove(actor) {
    const i=troupe.indexOf(actor);
    if(i!==-1) troupe.splice(i,1);
    actor.labelEl?.remove();
    scene.remove(actor.anchor);
    actor.mixer?.stopAllAction();
    actor.paint.clones.forEach(material=>material.dispose());
    actor.paint.scanTexture?.dispose();
    if(actor.animal) releaseModel(actor.model,actor.sourceMaterials);
  }

  async function mount(item,slot,first,ticket,sample=null) {
    const animal=slot<=lanes.length;
    const asset=await (animal?loadModel(item.url):getPlants());
    const model=animal?asset.scene:asset.scene.getObjectByName(item.key)?.clone(true);
    if(!model) throw Error('Model not found: '+item.url);
    const sourceMaterials=sourceMaterialsOf(model);
    if(ticket!==request) {
      if(animal) releaseModel(model,sourceMaterials);
      return;
    }
    const bounds=new api.Box().setFromObject(model);
    if(bounds.isEmpty()) throw Error('Model has no mesh: '+item.url);
    const centre=bounds.getCenter(new api.Vector());
    const size=bounds.getSize(new api.Vector());
    /* fit the whole creature inside the panel: ~47% of panel height, but no
       wider than 72% of panel width; computed from fov + camera distance +
       the panel's actual size (narrow All-Three panels included) */
    const lane=lanes[slot]||{z:-1.95,y:GROUND_Y};
    const dist=Math.max(0.6,camera.position.z-lane.z);
    const visH=2*Math.tan(camera.fov*Math.PI/360)*dist;
    const visW=visH*Math.max(0.05,(panel?.clientWidth||300)/(panel?.clientHeight||300));
    const target=Math.min(0.47*visH,0.72*visW);
    const fit={maxDim:Math.max(size.x,size.y,size.z,1e-6),cx:centre.x,cy:centre.y,cz:centre.z,minY:bounds.min.y,span:Math.max(size.x,size.z,1e-3)/2};
    const ratio=target/fit.maxDim;
    const anchor=new api.Group(), pivot=new api.Group();
    pivot.scale.setScalar(ratio);
    pivot.position.set(-centre.x*ratio,-bounds.min.y*ratio,-centre.z*ratio);
    pivot.add(model);
    anchor.add(pivot);
    anchor.position.set(animal?0:-Math.min(1.35,camera.aspect*0.85),lane.y,lane.z);
    const input=await surface(sample);
    if(ticket!==request) {
      if(animal) releaseModel(model,sourceMaterials);
      return;
    }
    const paint=applySurface(model,input);
    const persistent = animal && !ambientOn;
    const clip=(animal&&asset.animations.find(a=>/walk|trot|crawl|swim|fly/i.test(a.name)&&a.duration>0&&a.tracks.length)) ||
      (animal&&asset.animations.find(a=>a.duration>0&&a.tracks.length));
    const idleClip=(animal&&asset.animations.find(a=>/idle|stand|wait|breath|graze/i.test(a.name)&&a.duration>0&&a.tracks.length)) || null;
    const mixer=clip?new api.Mixer(model):null;
    let walkAction=null, idleAction=null;
    if(mixer){
      walkAction=mixer.clipAction(clip);
      walkAction.play();
      if(idleClip && idleClip!==clip){
        idleAction=mixer.clipAction(idleClip);
        idleAction.setEffectiveWeight(0);
        idleAction.play();
      }
    }
    const edge=Math.max(.85,Math.tan(camera.fov*Math.PI/360)*(camera.position.z-lane.z)*camera.aspect);
    const route=!persistent&&animal?routeFor(slot,edge,first):null;
    let neck=null;
    if(animal) model.traverse(bone=>{
      if(!neck&&bone.isBone&&/(head|neck)/i.test(bone.name)&&!/(fur|_end|jaw|inf)/i.test(bone.name)) neck=bone;
    });
    if(route){
      const pose=along(route,0);
      anchor.position.set(pose.x,GROUND_Y,pose.z);
      anchor.rotation.y=pose.heading;
    } else if (persistent) {
      const aspect = panel.clientWidth && panel.clientHeight ? panel.clientWidth / panel.clientHeight : 1;
      const sd = Math.max(0.6, camera.position.z - FRONT_Z);
      const spawnBound = Math.max(0.05, (2 * Math.tan(camera.fov * Math.PI / 360) * sd * aspect) / 2 + 0.3);
      const side = Math.random() < 0.5 ? -1 : 1;
      anchor.position.set(side * spawnBound, GROUND_Y, FRONT_Z);
      anchor.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    }
    const traditionalColour=sample?.note
      ? {zh: sample.note.zh, ko: sample.note.ko, hex: sample.note.hex}
      : traditionalColours[Math.floor(Math.random()*traditionalColours.length)];
    const clipIsIdle = !!clip && /idle|stand|wait|breath|graze/i.test(clip.name);
    const actor={anchor,item,animal,model,sourceMaterials,paint,mixer,slot,lane,route,neck,traditionalColour,starts:elapsedVisible,fit,
      wander: persistent, depth: 0, zHome: FRONT_Z, worldHalf: (fit.span ?? 0.3) * ratio,
      speed: 0.19 + Math.random() * 0.10, speedRef: 0.45, curSpeed: 0, move: 0,
      pause: 1.0 + Math.random() * 1.8, wanderTarget: null, wanderTimer: 0,
      bobAmp: mixer ? 0 : 0.03, phase: Math.random() * Math.PI * 2,
      leaving: false, leaveDir: 1, frozenDepth: null,
      walkAction, idleAction, clipName: clip ? clip.name : null, idleName: idleClip ? idleClip.name : null, clipIsIdle
    };
    if(!animal) actor.leaves = elapsedVisible + 18;   /* plants leave after their time, animals via routes */
    if (sample?.note && (sample.note.witness || sample.note.werner)) {
      const note = sample.note;
      const el = document.createElement('div');
      el.className = 'screen-life-label';
      el.innerHTML =
        (note.witnessCategory ? '<span class="w-category">' + esc(note.witnessCategory) + '</span>' : '') +
        (note.witness ? '<span class="w-text">' + esc(note.witness) + '</span>' : '') +
        (note.werner ? '<span class="w-name">' + esc(note.werner) + '</span>' : '');
      panel.querySelector('.life-model').append(el);
      actor.labelEl = el;
      actor.labelBorn = elapsedVisible;
      actor.labelUntil = elapsedVisible + 6.2;
      actor.labelLift = size.y * ratio;
      requestAnimationFrame(() => el.classList.add('in'));
    }
    anchor.visible = !persistent ? (slot === 0 || !first) : true;
    scene.add(anchor);
    troupe.push(actor);
    if (persistent) {
      const animals = troupe.filter(a => a.animal && a.wander);
      if (animals.length > MAX_ANIMALS) {
        const oldest = animals[0];
        if (oldest && !oldest.leaving) startLeaving(oldest);
      }
    }
  }

  /* first free lane among the walking lanes (0..3); null when all occupied */
  function freeLane() {
    for (let i = 0; i < lanes.length; i++) if (!troupe.some(actor => actor.slot === i)) return i;
    return null;
  }

  async function fillTroupe() {
    if(!ambientOn) return;   // captures-only parade by default
    if(filling||panel.hidden||paused) return;
    filling=true;
    const ticket=request;
    try {
      start();
      for(let slot=0;slot<lanes.length;slot++) {
        if(ticket!==request||panel.hidden) return;
        if(troupe.some(actor=>actor.slot===slot)) continue;
        const catalogue=window.mappingCatalogue.animals;
        const item=catalogue[animalIndex++%catalogue.length];
        hint.textContent=troupe.length?'':'Loading animal scene…';
        try {await mount(item,slot,animalIndex<=lanes.length,ticket);}
        catch(error){console.error(error);hint.textContent='This model could not be loaded.';}
      }
      if(troupe.length&&!scanQueue.length&&!scanLoading) hint.textContent='Photo textures';
    } catch(error) {
      console.error(error);
      hint.textContent='Unable to start the 3D scene. Check browser WebGL support.';
    } finally {filling=false;if(ticket!==request&&!paused&&!panel.hidden) fillTroupe();}
  }

  async function showPlant(sample=null) {
    if(planting||!renderer||panel.hidden||paused) return;
    planting=true;
    const ticket=request;
    try {
      const catalogue=window.mappingCatalogue.plants;
      const item=catalogue[plantIndex++%catalogue.length];
      // Wait until the animal loader releases the shared script-payload channel.
      if(filling) await new Promise(resolve=>{
        const poll=setInterval(()=>{if(!filling||ticket!==request){clearInterval(poll);resolve();}},100);
      });
      if(ticket!==request) return;
      const older=troupe.find(actor=>!actor.animal&&actor.leaves===undefined);
      await mount(item,lanes.length+1,false,ticket,sample);
      if(older&&ticket===request) older.leaves=elapsedVisible;
    } catch(error){console.error(error);}
    finally {planting=false;}
  }

  async function cueScan() {
    if(scanLoading||panel.hidden||paused) return;
    if(!scanQueue.length) return;
    /* with the ambient parade off, a capture mounts into the first free
       walking lane (0..3); when all four are busy the capture stays queued */
    const slot = ambientOn ? freeLane() : lanes.length;
    if (slot === null) return;
    if (ambientOn && troupe.some(actor => actor.slot === slot)) return;
    const sample=scanQueue.shift();
    scanLoading=true;
    const ticket=request;
    try{
      start();
      const catalogue=window.mappingCatalogue.animals;
      const item=catalogue[animalIndex++%catalogue.length];
      hint.textContent='Camera texture · next model entering';
      await mount(item,slot,false,ticket,sample);
      if(ticket===request) hint.textContent='Camera image applied to the new model';
    } catch(error){console.error(error);if(ticket===request)hint.textContent=error.message;}
    finally{scanLoading=false;if(scanQueue.length) cueScan();}
  }

  window.lifePanel={
    _clock(){ return {startCount, drawCount, elapsedVisible, frameAt, paused, hidden: panel.hidden, width: panel.clientWidth}; },
    _actors(){ return troupe.map(a => ({animal: a.animal, slot: a.slot, wander: !!a.wander, leaving: !!a.leaving, depth: +(a.depth ?? 0).toFixed(2), x: +a.anchor.position.x.toFixed(2), y: +a.anchor.position.y.toFixed(2), z: +a.anchor.position.z.toFixed(2), scale: +(a.anchor.children[0]?.scale.x ?? 1).toFixed(3), label: a.traditionalColour.zh, labelHex: a.traditionalColour.hex, clip: a.clipName ?? null, idleClip: a.idleName ?? null, moving: +(a.move ?? 0).toFixed(2)})); },
    scan(sample){
      /* the bridge stamps __captureNote right before calling addColour, so a
         capture's name matches its creature; the page's own boot addColour
         (no patch, no note) is ignored entirely */
      const note = window.__captureNote;
      sample.note = (note && Date.now() - note.t < 5000) ? note : null;
      window.__captureNote = null;
      latest=sample;paused=false;
      if(!sample.patch) return;                 // ignore patchless scans (page boot)
      scanQueue.push(sample);
      if(scanQueue.length>6) scanQueue.shift(); // keep the newest few, drop stale
      if(panel.hidden) return;
      fillTroupe();
      cueScan();
      if(sample.id%3===0) showPlant(sample);
    },
    enter(){
      resize();fillTroupe();cueScan();
      if(latest?.id%3===0&&latest?.patch&&!troupe.some(actor=>!actor.animal)) showPlant(latest);
    },
    clear(){
      latest=null;scanQueue.length=0;paused=true;request++;
      troupe.slice().forEach(remove);hint.textContent='';
    }
  };
})();
