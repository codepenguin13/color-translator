(() => {
  const panel = document.querySelector('#life-panel');
  const hint = panel.querySelector('.life-status');
  const assetRoot = new URL('./mapping-models/', location.href);
  const api = window.Mapping3D;
  const loader = new api.Loader();
  let renderer, scene, camera, plants, latest;
  let animalIndex = 0;
  let plantIndex = 0;
  let request = 0;
  let textureCount=0;
  let waitingScan=null;
  let scanLoading=false;


  function start() {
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
    renderer.setAnimationLoop(draw);
  }

  function resize() {
    if (!renderer || !panel.clientWidth || !panel.clientHeight) return;
    const w = panel.clientWidth, h = panel.clientHeight;
    renderer.setSize(w,h,false);
    camera.aspect = w/h;
    camera.position.set(0, .28, 2.7+Math.max(0,.8-camera.aspect)*1.1);
    camera.lookAt(0,-.12,-1.15);
    camera.updateProjectionMatrix();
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
      image.onerror=()=>reject(new Error('无法读取贴图 '+name));
      image.src=new URL('../'+encodeURIComponent('贴图材质')+'/'+encodeURIComponent(name),assetRoot).href;
    }).catch(error=>{photoCache.delete(name);throw error;}));
    return photoCache.get(name);
  }

  async function surface(sample) {
    if(sample?.patch) return {image:sample.patch,label:'摄像头画面'};
    const first=(textureCount++*5)%photoNames.length;
    for(let i=0;i<photoNames.length;i++) {
      const name=photoNames[(first+i)%photoNames.length];
      try {return {image:await makePhoto(name),label:name};}
      catch(error){console.warn(error.message);}
    }
    throw Error('贴图材质文件夹没有可用图片');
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

  const offlineFiles = {"animal-01.glb":["animal-01.glb.js"],"animal-02.glb":["animal-02.glb.js"],"animal-03.glb":["animal-03.glb.js"],"animal-04.glb":["animal-04.glb.js"],"animal-05.glb":["animal-05.glb.js"],"animal-06.glb":["animal-06.glb.js"],"animal-07.glb":["animal-07.glb.js"],"animal-08.glb":["animal-08.glb.js"],"animal-09.glb":["animal-09.glb.js"],"animal-10.glb":["animal-10.glb.js"],"animal-11.glb":["animal-11.glb.js"],"animal-12.glb":["animal-12.glb.js"],"animal-13.glb":["animal-13.glb.js"],"animal-14.glb":["animal-14.glb.js"],"animal-15.glb":["animal-15.glb.js"],"animal-16.glb":["animal-16.glb.js"],"animal-17.glb":["animal-17.glb.js"],"animal-18.glb":["animal-18.glb.js"],"animal-19.glb":["animal-19.glb.js"],"animal-20.glb":["animal-20.glb.js"],"animal-21.glb":["animal-21.glb.js"],"animal-22.glb":["animal-22.glb.part0.js","animal-22.glb.part1.js","animal-22.glb.part2.js"],"animal-23.glb":["animal-23.glb.js"],"animal-24.glb":["animal-24.glb.js"],"animal-25.glb":["animal-25.glb.js"],"animal-26.glb":["animal-26.glb.js"],"animal-27.glb":["animal-27.glb.js"],"animal-28.glb":["animal-28.glb.part0.js","animal-28.glb.part1.js"],"animal-29.glb":["animal-29.glb.js"],"animal-30.glb":["animal-30.glb.js"],"animal-31.glb":["animal-31.glb.js"],"animal-32.glb":["animal-32.glb.js"],"animal-33.glb":["animal-33.glb.js"],"animal-34.glb":["animal-34.glb.js"],"animal-35.glb":["animal-35.glb.js"],"animal-36.glb":["animal-36.glb.js"],"animal-37.glb":["animal-37.glb.js"],"animal-38.glb":["animal-38.glb.js"],"animal-39.glb":["animal-39.glb.js"],"animal-40.glb":["animal-40.glb.js"],"animal-41.glb":["animal-41.glb.js"],"animal-42.glb":["animal-42.glb.js"],"animal-43.glb":["animal-43.glb.js"],"animal-44.glb":["animal-44.glb.js"],"animal-45.glb":["animal-45.glb.js"],"animal-46.glb":["animal-46.glb.js"],"animal-47.glb":["animal-47.glb.js"],"animal-48.glb":["animal-48.glb.js"],"animal-49.glb":["animal-49.glb.js"],"plants.glb":["plants.glb.js"]};
  function readOfflineBlock(name) {
    return new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src=new URL(name,assetRoot).href;
      script.onload=()=>{
        const encoded=window.mappingOfflinePayload;
        delete window.mappingOfflinePayload;
        script.remove();
        if(!encoded){reject(new Error('离线模型资源为空'));return;}
        try {
          resolve(Uint8Array.fromBase64 ? Uint8Array.fromBase64(encoded) : Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)));
        } catch(error){reject(error);}
      };
      script.onerror=()=>{script.remove();reject(new Error('请完整解压 ZIP 后打开网页'));};
      document.head.append(script);
    });
  }

  async function readModel(url) {
    const names=offlineFiles[url];
    if(!names) throw new Error('找不到模型资源');
    const blocks=[];
    for(const name of names) blocks.push(await readOfflineBlock(name));
    const combined=new Uint8Array(blocks.reduce((sum,block)=>sum+block.byteLength,0));
    let offset=0;
    for(const block of blocks){combined.set(block,offset);offset+=block.byteLength;}
    return loader.parseAsync(combined.buffer,'');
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
  const lanes = [
    {z:1.05,y:-1.16,size:2.68,speed:.34,dir:1,seed:.20},
    {z:-.35,y:-.87,size:2.24,speed:.38,dir:-1,seed:.62},
    {z:-1.38,y:-.63,size:1.76,speed:.31,dir:1,seed:.48},
    {z:-2.18,y:-.40,size:1.48,speed:.29,dir:-1,seed:.30}
  ];
  let planting=false;
  let frameAt=0;
  let elapsedVisible=0;
  let filling=false;
  let paused=false;
  const names=panel.querySelector('.parade-names');

  function routeFor(slot,edge,first) {
    const sign=slot%2===0?1:-1;
    const reach=edge+2;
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

  function moveAnimal(actor,elapsed,dt) {
    const pose=along(actor.route,elapsed);
    actor.anchor.position.set(pose.x,-.80-.23*pose.z,pose.z);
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

  function draw(now) {
    const dt=frameAt?Math.max(0,Math.min(.05,(now-frameAt)/1000)):0;
    frameAt=now;
    if(panel.hidden||paused) return;
    elapsedVisible+=dt;
    for(const actor of [...troupe]) {
      const elapsed=elapsedVisible-actor.starts;
      actor.anchor.visible=elapsed>=0;
      if(elapsed<0) continue;
      if(actor.animal) {
        moveAnimal(actor,elapsed,dt);
        if(elapsed>=actor.route.duration) {
          remove(actor);
          if(actor.slot===lanes.length) cueScan();
          else fillTroupe();
        }
      } else {
        const enter=Math.min(1,elapsed/3.5);
        const exit=actor.leaves===undefined?0:Math.min(1,(elapsedVisible-actor.leaves)/2.8);
        actor.anchor.position.y=actor.lane.y-(1-enter)*1.7-exit*2.2;
        if(exit>=1){remove(actor);continue;}
        actor.anchor.rotation.y=.17+Math.sin(elapsed*.65)*.10;
        actor.anchor.rotation.z=Math.sin(elapsed*.93)*.025;
      }
    }
    renderer.render(scene,camera);
  }

  function renderNames() {
    names.replaceChildren();
    for(const actor of troupe) {
      const item=document.createElement('span');
      item.lang='zh-CN';
      item.dataset.texture=actor.paint.label;
      item.textContent=actor.item.name;
      const ko=document.createElement('span');
      ko.lang='ko';
      ko.textContent=actor.item.ko;
      item.append(ko);
      names.append(item);
    }
  }

  function remove(actor) {
    const i=troupe.indexOf(actor);
    if(i!==-1) troupe.splice(i,1);
    scene.remove(actor.anchor);
    actor.mixer?.stopAllAction();
    actor.paint.clones.forEach(material=>material.dispose());
    actor.paint.scanTexture?.dispose();
    if(actor.animal) releaseModel(actor.model,actor.sourceMaterials);
    renderNames();
  }

  async function mount(item,slot,first,ticket,sample=null) {
    const animal=slot<=lanes.length;
    const asset=await (animal?loadModel(item.url):getPlants());
    const model=animal?asset.scene:asset.scene.getObjectByName(item.key)?.clone(true);
    if(!model) throw Error('找不到 '+item.name);
    const sourceMaterials=sourceMaterialsOf(model);
    if(ticket!==request) {
      if(animal) releaseModel(model,sourceMaterials);
      return;
    }
    const bounds=new api.Box().setFromObject(model);
    if(bounds.isEmpty()) throw Error('模型没有网格 '+item.name);
    const centre=bounds.getCenter(new api.Vector());
    const size=bounds.getSize(new api.Vector());
    const lane=lanes[slot]||{z:-.55,y:-.87,size:2.15};
    const ratio=lane.size/Math.max(size.x,size.y,size.z,1e-6);
    const anchor=new api.Group(), pivot=new api.Group();
    pivot.scale.setScalar(ratio);
    pivot.position.set(-centre.x*ratio,-bounds.min.y*ratio,-centre.z*ratio);
    pivot.add(model);
    anchor.add(pivot);
    anchor.position.set(animal?0:-Math.min(2.15,camera.aspect*1.15),lane.y,lane.z);
    const input=await surface(sample);
    if(ticket!==request) {
      if(animal) releaseModel(model,sourceMaterials);
      return;
    }
    const paint=applySurface(model,input);
    const clip=animal&&asset.animations.find(a=>/walk|trot|crawl|swim|fly/i.test(a.name)&&a.duration>0&&a.tracks.length) ||
      (animal&&asset.animations.find(a=>a.duration>0&&a.tracks.length));
    const mixer=clip?new api.Mixer(model):null;
    if(mixer){mixer.clipAction(clip).play();mixer.update(clip.duration*(slot*.173%1));}
    const edge=Math.max(.85,Math.tan(camera.fov*Math.PI/360)*(camera.position.z-lane.z)*camera.aspect);
    const route=animal?routeFor(slot,edge,first):null;
    let neck=null;
    if(animal) model.traverse(bone=>{
      if(!neck&&bone.isBone&&/(head|neck)/i.test(bone.name)&&!/(fur|_end|jaw|inf)/i.test(bone.name)) neck=bone;
    });
    if(route){
      const pose=along(route,0);
      anchor.position.set(pose.x,-.80-.23*pose.z,pose.z);
      anchor.rotation.y=pose.heading;
    }
    const actor={anchor,item,animal,model,sourceMaterials,paint,mixer,slot,lane,route,neck,starts:elapsedVisible+(first?slot*.65:0)};
    anchor.visible=slot===0||!first;
    scene.add(anchor);
    troupe.push(actor);
    renderNames();
  }

  async function fillTroupe() {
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
        hint.textContent=troupe.length?'':'正在载入动物场景…';
        try {await mount(item,slot,animalIndex<=lanes.length,ticket);}
        catch(error){console.error(error);hint.textContent=item.name+'暂时无法载入。';}
      }
      if(troupe.length&&!waitingScan&&!scanLoading) hint.textContent='贴图材质 · 照片';
    } catch(error) {
      console.error(error);
      hint.textContent='无法启动三维场景，请检查浏览器的 WebGL 支持。';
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
    if(!waitingScan||scanLoading||panel.hidden||paused||troupe.some(actor=>actor.slot===lanes.length)) return;
    const sample=waitingScan;
    waitingScan=null;
    scanLoading=true;
    const ticket=request;
    try{
      start();
      const catalogue=window.mappingCatalogue.animals;
      const item=catalogue[animalIndex++%catalogue.length];
      hint.textContent='摄像头贴图 · 下一只入场';
      await mount(item,lanes.length,false,ticket,sample);
      if(ticket===request) hint.textContent='摄像头画面已贴到新入场的模型';
    } catch(error){console.error(error);if(ticket===request)hint.textContent=error.message;}
    finally{scanLoading=false;if(waitingScan&&!troupe.some(actor=>actor.slot===lanes.length)) cueScan();}
  }

  window.lifePanel={
    scan(sample){
      latest=sample;paused=false;
      if(sample.patch) waitingScan=sample;
      if(panel.hidden) return;
      fillTroupe();
      cueScan();
      if(sample.id%3===0) showPlant(sample.patch?sample:null);
    },
    enter(){
      resize();fillTroupe();cueScan();
      if(latest?.id%3===0&&!troupe.some(actor=>!actor.animal)) showPlant(latest.patch?latest:null);
    },
    clear(){
      latest=null;waitingScan=null;paused=true;request++;
      troupe.slice().forEach(remove);hint.textContent='';
    }
  };
})();
