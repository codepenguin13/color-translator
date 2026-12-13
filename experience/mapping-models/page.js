(() => {
'use strict';
const svgNS = 'http://www.w3.org/2000/svg';
const stage = document.querySelector('#stage');
const picker = document.querySelector('#colour');
const status = document.querySelector('#status');

// Coordinates follow the three reference silhouettes in a 540 × 640 drawing space.
const patterns = [
 {outline:'M232 32L273 53 308 48 340 70 373 48 397 67 441 52 480 81 457 115 472 141 454 160 481 175 502 161 532 188 516 209 532 224 508 250 525 275 499 303 476 290 453 318 423 305 395 324 365 313 337 329 301 304 279 311 266 340 239 327 213 344 184 322 162 329 141 302 112 313 88 280 100 263 74 239 92 218 74 201 111 179 59 126 106 77 174 154 210 169 232 135 267 156 255 180 290 183 298 211 330 222 363 245 392 254 424 244 440 221 422 204 387 200 351 195 320 185 291 176 282 147 260 158 246 134 265 118 244 97 278 84Z M139 284L170 251 196 269 225 247 261 258 300 265 327 283 304 293 267 279 236 297 215 289 180 310 151 310Z M302 331L352 312 384 338 423 333 442 354 457 347 477 365 466 384 488 411 470 428 492 450 473 474 497 487 476 507 494 521 474 537 507 550 488 562 459 550 427 570 402 593 384 570 419 540 434 518 426 494 439 472 429 452 452 431 434 412 414 395 420 374 395 360 371 369 344 349 310 358Z',
 paths:['M322 100C295 46 352 36 375 71C397 105 359 125 346 91C333 46 403 52 430 102C470 185 353 154 321 131C281 101 275 157 321 180C381 210 448 172 465 222C497 316 378 282 333 252C271 211 205 170 155 215C94 266 150 337 212 315C252 300 192 276 169 297C145 322 208 348 281 326C341 309 395 306 435 367C489 453 465 518 418 563','M291 138C321 81 362 66 398 92C443 127 403 173 355 165C318 161 298 147 291 138M133 257C148 202 207 199 256 213C307 227 330 269 302 281C263 296 236 245 272 243C328 236 373 306 430 284C477 266 495 250 501 216M237 340C318 331 364 315 420 355C460 384 456 414 434 424C407 438 393 400 415 389C454 373 486 443 470 497C462 523 449 539 423 550']},
 {outline:'M7 150L47 128 67 101 88 93 100 62 127 54 149 61 171 97 211 98 233 136 267 158 251 222 232 226 224 258 239 281 268 269 278 284 259 306 267 331 245 355 221 367 207 363 178 387 162 425 171 464 207 495 239 508 261 500 288 568 263 578 221 581 186 571 157 546 126 564 103 603 49 595 73 537 55 516 71 472 54 452 74 418 82 378 109 351 120 325 101 300 111 276 86 290 38 288 13 259 17 231 5 227 10 204Z M47 155L71 146 74 134 98 134 106 148 122 151 122 165 150 184 176 225 158 238 138 225 126 245 111 238 99 252 77 245 80 225 62 206 65 185Z M292 127L311 104 398 143 422 118 453 114 471 126 460 159 471 176 528 244 513 264 530 331 518 349 539 376 519 394 524 454 500 443 501 405 476 380 460 401 434 398 420 365 404 384 395 414 370 417 356 390 340 383 323 350 365 299 345 278 330 294 280 306 262 267 280 239 307 219 299 210 313 200 363 222 369 201Z M445 234L451 278 473 250Z',
 paths:['M11 156C69 88 140 99 176 148C222 206 208 277 160 319C120 354 114 402 125 451C136 498 180 529 254 538','M36 151C89 92 187 109 207 196C230 277 203 325 153 365C89 421 112 501 180 532C205 544 225 550 260 552M260 257C326 250 372 246 414 262C457 277 501 310 529 360M442 149C402 173 376 221 394 291C415 377 407 419 377 413C350 408 360 373 388 375C428 377 458 411 478 430','M18 153C41 226 102 272 181 276C257 281 299 257 350 261C424 264 477 290 523 339M471 137C421 140 396 166 395 223C394 268 409 332 382 405']},
 {outline:'M86 31L112 17 164 22 162 55 185 67 208 63 236 42 268 34 300 48 324 42 351 54 380 62 401 84 399 106 374 124 346 123 322 112 298 127 272 119 244 133 215 119 190 120 169 107 144 111 124 91 99 90 81 67Z M386 116L414 108 437 122 454 148 453 170 435 197 403 220 373 227 351 226 322 244 288 236 263 245 239 230 207 227 184 208 158 219 128 224 102 246 95 274 109 305 146 325 178 326 211 310 235 314 259 293 292 292 320 307 342 285 370 282 396 289 420 305 454 306 476 329 481 352 500 370 505 398 492 425 480 436 488 458 479 480 482 503 462 523 437 520 423 504 423 473 437 457 434 437 416 420 406 385 380 377 365 356 339 350 314 339 291 357 265 359 245 378 216 380 190 393 162 388 133 393 105 381 81 391 53 386 35 369 35 342 44 323 28 302 33 274 28 252 40 231 47 208 78 189 105 178 134 162 161 155 189 166 206 150 233 152 251 167 276 175 294 171 321 185 347 182 369 194 395 180 410 163 398 146Z',
 paths:['M128 38C106 82 193 92 237 88C291 85 351 78 399 128C437 171 405 214 356 214C303 215 270 189 205 184C151 180 93 214 78 267C62 329 133 355 199 346C263 337 310 306 370 320C440 337 481 394 458 462','M129 45C96 67 167 88 174 77C188 58 199 69 185 92C169 118 227 111 212 80C201 50 245 50 242 77C239 108 257 112 260 88C263 58 294 64 294 84C292 100 313 114 337 113M394 128C376 148 392 179 413 174C447 165 417 144 407 171C397 206 359 220 349 199C339 170 324 188 327 206C332 243 307 229 270 219C227 209 207 198 182 188C153 177 141 216 120 223C90 235 90 212 105 214C135 208 138 237 115 247C92 258 73 242 75 264','M73 265C60 280 88 320 115 331C163 358 176 350 181 331C189 311 208 316 201 333C185 373 259 361 251 328C245 298 280 305 275 332C269 373 318 364 313 337C307 311 346 322 369 322C415 322 450 372 427 379C402 386 396 352 423 348C463 345 481 388 450 400C427 409 426 380 448 382C490 386 485 434 450 438C426 442 436 417 457 425C479 434 468 469 455 479','M126 53C155 110 226 115 295 99C353 91 419 126 426 153C428 198 342 248 264 223C203 200 147 190 102 228C62 264 65 307 91 334C148 392 236 374 296 348C350 323 409 322 448 382C471 414 464 452 447 477']}
];
const mapContext = stage.getContext('2d');
const active = new Set();
let sequence = 0;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const artworkWidth = 780;
const artworkHeight = 880;
const artworkMargin = 120;
const designScale = .76;

function layer() {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(artworkWidth * designScale);
  canvas.height = Math.ceil(artworkHeight * designScale);
  return canvas;
}

function artContext(canvas) {
  const ctx = canvas.getContext('2d');
  ctx.setTransform(designScale,0,0,designScale,artworkMargin*designScale,artworkMargin*designScale);
  return ctx;
}

function designPaths(design) {
  if (!design.tracks) design.tracks = design.paths.map((source,index) => {
    // Sample each disconnected contour independently so the pen never draws a bridge.
    return [...source.matchAll(/[Mm][^Mm]+/g)].map(([d],part) => {
      const path = document.createElementNS(svgNS,'path');
      path.setAttribute('d',d);
      const length=path.getTotalLength();
      const count=Math.max(1,Math.ceil(length/3.5));
      const points=Array.from({length:count+1},(_,i)=>path.getPointAtLength(i/count*length));
      return {points,length,index,part,dashed:index%2===1};
    });
  }).flat();
  return design.tracks;
}

const paper=(()=>{
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=96;
  const ctx=canvas.getContext('2d');
  const pixels=ctx.createImageData(96,96);
  let seed=4891;
  for(let i=0;i<pixels.data.length;i+=4){
    seed=(1664525*seed+1013904223)>>>0;
    const x=(i/4)%96,y=Math.floor(i/4/96);
    const threads=Math.sin(x*Math.PI*.84+y*Math.PI*.38);
    const fine=(seed>>>24)/255;
    const tone=threads+fine-.5>0?255:35;
    pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=tone;
    pixels.data[i+3]=Math.round(7+fine*21+Math.abs(threads)*9);
  }
  ctx.putImageData(pixels,0,0);
  return canvas;
})();

function buildWash(design,hex,dispersed=false) {
  const canvas=layer();
  const ctx=artContext(canvas);
  const path=new Path2D(design.outline);
  const fill=ctx.createRadialGradient(232,268,0,232,268,450);
  for(const [position,alpha] of [[0,'d6'],[.44,'a0'],[.79,'46'],[1,'18']]) fill.addColorStop(position,hex+alpha);
  // These two soft masks are rasterized just once per captured colour.
  ctx.globalAlpha=dispersed?.62:.52;
  ctx.filter=dispersed?'blur(50px)':'blur(31px)';
  ctx.fillStyle=hex;
  ctx.fill(path,'evenodd');
  ctx.globalAlpha=dispersed?.35:1;
  ctx.filter=dispersed?'blur(29px)':'blur(8px)';
  ctx.fillStyle=fill;
  ctx.fill(path,'evenodd');
  ctx.setTransform(1,0,0,1,0,0);
  ctx.filter='none';
  ctx.globalAlpha=1;
  ctx.globalCompositeOperation='source-atop';
  ctx.fillStyle=ctx.createPattern(paper,'repeat');
  ctx.fillRect(0,0,canvas.width,canvas.height);
  return canvas;
}

const wetBrush=(()=>{
  const brush=document.createElement('canvas');
  brush.width=brush.height=96;
  const ctx=brush.getContext('2d');
  const gradient=ctx.createRadialGradient(48,48,0,48,48,48);
  gradient.addColorStop(0,'rgba(0,0,0,.82)');
  gradient.addColorStop(.42,'rgba(0,0,0,.54)');
  gradient.addColorStop(1,'transparent');
  ctx.fillStyle=gradient;
  ctx.fillRect(0,0,96,96);
  return brush;
})();

function discard(drop) {active.delete(drop);}

function addColour(hex = picker.value, patch = null, demoMode = false) {
  const id=++sequence;
  const design=patterns[(id-1)%patterns.length];
  if(active.size>=6) discard(active.values().next().value);
  active.add({design, hex, born:performance.now(), x:.33+(id*.618%1)*.34, y:.44+(id*.382%1)*.16});
  status.textContent=hex.toUpperCase();
  const sample={hex,patch,id,demoMode};
  addHex(sample);
  window.lifePanel.scan(sample);
}

function prepareDrop(drop) {
  drop.wash=buildWash(drop.design,drop.hex);
  drop.revealed=layer();
  drop.wet=layer();
  drop.pencil=layer();
  drop.tracks=designPaths(drop.design).map(track=>({...track,drawn:0}));
}

function graphite(ctx,track,end) {
  const points=track.points;
  const spacing=track.length/(points.length-1);
  ctx.lineCap='round';
  for(let i=track.drawn+1;i<=end;i++) {
    const d=i*spacing;
    if(track.dashed && (d%24>11 && (d%24<16 || d%24>19))) continue;
    const p=points[i-1], q=points[i];
    const grain=.5+.5*Math.sin(i*15.7+track.index*3);
    ctx.strokeStyle='rgba(49,45,40,'+(.27+grain*.40)+')';
    ctx.lineWidth=.68+grain*.88;
    ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.stroke();
    if(grain>.55) {
      ctx.fillStyle='rgba(61,54,49,.35)';
      ctx.fillRect(q.x+.8*Math.sin(i*4),q.y+1.1*Math.cos(i*7),.75,.64);
    }
  }
  track.drawn=end;
}

function updateDrop(drop,t) {
  if(!drop.wash) prepareDrop(drop);
  const lastEnd=3.6+(drop.design.paths.length-1)*.45;
  const completion=reduceMotion?1:Math.max(0,Math.min(1,(t-lastEnd)/4));
  if(drop.complete) return;
  const pencil=artContext(drop.pencil);
  const wet=artContext(drop.wet);
  wet.clearRect(-artworkMargin,-artworkMargin,artworkWidth,artworkHeight);
  for(const track of drop.tracks) {
    const age=Math.max(0,t-track.index*.45);
    const progress=reduceMotion?1:Math.min(1,age/3.6);
    if(progress<=0) continue;
    const end=Math.floor((track.points.length-1)*progress);
    graphite(pencil,track,end);
    const spread=Math.min(1,age/5.8);
    const diameter=56+112*spread*spread;
    for(let i=0;i<=end;i+=4) {
      const p=track.points[i];
      wet.drawImage(wetBrush,p.x-diameter/2,p.y-diameter/2,diameter,diameter);
    }
  }
  const mix=drop.revealed.getContext('2d');
  mix.clearRect(0,0,drop.revealed.width,drop.revealed.height);
  if(completion<1) {
    mix.drawImage(drop.wet,0,0);
    mix.fillStyle='rgba(0,0,0,'+(completion*completion*(3-2*completion))+')';
    mix.fillRect(0,0,drop.revealed.width,drop.revealed.height);
    mix.globalCompositeOperation='source-in';
  }
  mix.drawImage(drop.wash,0,0);
  mix.globalCompositeOperation='source-over';
  drop.complete=completion===1;
}

let mapTick=0, mapWidth=0, mapHeight=0;
function frame(now) {
  requestAnimationFrame(frame);
  if(stage.classList.contains('offscreen') || now-mapTick<31) return;
  mapTick=now;
  const w=stage.clientWidth,h=stage.clientHeight;
  if(!w||!h) return;
  if(w!==mapWidth||h!==mapHeight) {
    mapWidth=w;mapHeight=h;
    const density=Math.min(1.35,devicePixelRatio);
    stage.width=Math.round(w*density);
    stage.height=Math.round(h*density);
    mapContext.setTransform(stage.width/w,0,0,stage.height/h,0,0);
  }
  mapContext.clearRect(0,0,w,h);
  for(const drop of active) {
    const t=Math.max(0,(now-drop.born)/1000);
    if(t>=18){discard(drop);continue;}
    updateDrop(drop,t);
    const scale=Math.min(w/760,h/720,1)*(1+(reduceMotion?0:t*.013));
    drop.rect=[w*drop.x-(270+artworkMargin)*scale,h*drop.y-(320+artworkMargin)*scale,artworkWidth*scale,artworkHeight*scale];
    drop.opacity=Math.min(1,t/1.7,(18-t)/8);
    const tail=Math.max(0,Math.min(1,(t-10)/8));
    drop.dispersion=tail*tail*(3-2*tail);
    if(tail>0 && !drop.haze) drop.haze=buildWash(drop.design,drop.hex,true);
    mapContext.globalAlpha=drop.opacity;
    mapContext.drawImage(drop.pencil,...drop.rect);
  }
  // Transparent color layers blend without darkening repeated overlaps into black.
  for(const drop of active) {
    const spread=drop.dispersion;
    mapContext.globalAlpha=drop.opacity*(1-spread);
    mapContext.drawImage(drop.revealed,...drop.rect);
    if(spread>0) {
      const [x,y,w,h]=drop.rect;
      const extra=reduceMotion?0:spread*.17;
      mapContext.globalAlpha=drop.opacity*spread;
      mapContext.drawImage(drop.haze,x-w*extra/2,y-h*extra/2,w*(1+extra),h*(1+extra));
    }
  }
  mapContext.globalCompositeOperation='source-over';
  mapContext.globalAlpha=1;
}
requestAnimationFrame(frame);
document.querySelector('#add').onclick = () => addColour();
let timer;
const demo = document.querySelector('#demo');
const palette = ['#b03b84','#4974b8','#efd24a','#e0643d','#449c86','#4d9ec2','#805da6'];
demo.onclick = () => {
  if(timer) {clearInterval(timer);timer=null;}
  else {
    const next = () => addColour(palette[sequence % palette.length],null,true);
    next();timer=setInterval(next,3600);
  }
  demo.setAttribute('aria-pressed',Boolean(timer));
  demo.textContent = timer ? '暂停演示' : '自动演示';
};
document.querySelector('#clear').onclick = () => {
  for(const drop of active) discard(drop);
  status.textContent='';
  clearHex();
  window.lifePanel.clear();
};
const video = document.querySelector('#camera');
const scan = document.querySelector('#scan');
scan.onclick = async () => {
  if(video.srcObject) {
    video.srcObject.getTracks().forEach(track=>track.stop());video.srcObject=null;
    video.hidden=true;scan.textContent='开启摄像头';status.textContent='';return;
  }
  scan.disabled=true;
  try {
    video.srcObject=await navigator.mediaDevices.getUserMedia({video:true,audio:false});
    video.hidden=false;scan.textContent='关闭摄像头';status.textContent='点击摄像头画面取色';
  } catch {status.textContent='摄像头不可用，可手动取色。';}
  finally {scan.disabled=false;}
};
video.onclick = event => {
  if(video.readyState<2) return;
  const b=video.getBoundingClientRect();
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
  const ctx=canvas.getContext('2d');
  const x=Math.min(video.videoWidth-8,Math.max(0,(event.clientX-b.left)*video.videoWidth/b.width-4));
  const y=Math.min(video.videoHeight-8,Math.max(0,(event.clientY-b.top)*video.videoHeight/b.height-4));
  ctx.drawImage(video,x,y,8,8,0,0,1,1);
  const rgb=Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3);
  picker.value='#'+rgb.map(v=>v.toString(16).padStart(2,'0')).join('');
  const patch=document.createElement('canvas');
  const ratio=Math.min(1,512/Math.max(video.videoWidth,video.videoHeight));
  patch.width=Math.max(1,Math.round(video.videoWidth*ratio));
  patch.height=Math.max(1,Math.round(video.videoHeight*ratio));
  patch.getContext('2d').drawImage(video,0,0,patch.width,patch.height);
  if(timer) {
    clearInterval(timer);timer=null;
    demo.setAttribute('aria-pressed','false');
    demo.textContent='自动演示';
  }
  addColour(picker.value,patch);
};
const presentation = document.querySelector('#screen');
const hexPanel = document.querySelector('#hex-panel');
const lifePanel = document.querySelector('#life-panel');
const hexGrid = document.querySelector('#hex-grid');
const tabs = [...document.querySelectorAll('#tabs button')];

function setView(view) {
  presentation.dataset.view=view;
  stage.classList.toggle('offscreen', view!=='map'&&view!=='all');
  stage.setAttribute('aria-hidden',view!=='map'&&view!=='all');
  hexPanel.hidden=view!=='hex'&&view!=='all';
  lifePanel.hidden=view!=='life'&&view!=='all';
  for(const tab of tabs) tab.setAttribute('aria-selected',tab.dataset.view===view);
  layoutHex();
  if(!lifePanel.hidden) window.lifePanel.enter();
}

tabs.forEach((tab,index)=>{
  tab.onclick=()=>setView(tab.dataset.view);
  tab.onkeydown=event=>{
    const direction=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;
    if(direction){
      event.preventDefault();
      const target=tabs[(index+direction+tabs.length)%tabs.length];
      target.focus();
      setView(target.dataset.view);
    }
  };
});

const tetrominoes=[
  [[0,0],[1,0],[2,0],[3,0]], [[0,0],[1,0],[0,1],[1,1]],
  [[0,0],[1,0],[2,0],[1,1]], [[0,0],[0,1],[0,2],[1,2]],
  [[1,0],[1,1],[1,2],[0,2]], [[1,0],[2,0],[0,1],[1,1]],
  [[0,0],[1,0],[1,1],[2,1]]
];
let board=null;
let falling=null;
let boardEpoch=0;
let pieceIndex=0;
const hexEntries=[];

function addHex(sample) {
  hexEntries.push(sample);
  if(hexEntries.length>32) hexEntries.shift();
  layoutHex();
}
function newBoard(w,h) {
  boardEpoch++;
  if(falling) {
    hexEntries.unshift(falling.sample);
    falling=null;
  }
  const cell=Math.max(27,Math.min(82,Math.floor(w/11)));
  const cols=Math.max(4,Math.min(12,Math.floor(w/cell)));
  const rows=Math.max(5,Math.floor((h-24)/cell));
  hexGrid.replaceChildren();
  return {w,h,cell,cols,rows,x:Math.floor((w-cols*cell)/2),y:h-12-rows*cell,grid:Array.from({length:rows},()=>Array(cols).fill(null))};
}
function positionHex(el,x,y) {
  el.style.left=board.x+x*board.cell+'px';
  el.style.top=board.y+y*board.cell+'px';
}
function layoutHex() {
  const w=hexPanel.clientWidth,h=hexPanel.clientHeight;
  if(!w||!h) return;
  if(!board||w!==board.w||h!==board.h) board=newBoard(w,h);
  dropHex();
}
function restingRow(shape,col) {
  let y=-4;
  const fits=row=>shape.every(([x,dy])=>row+dy<board.rows&&(row+dy<0||!board.grid[row+dy][col+x]));
  while(fits(y+1)) y++;
  return y;
}
function chooseColumn(shape,sample) {
  const width=1+Math.max(...shape.map(([x])=>x));
  const target=(sample.id*.618%1)*(board.cols-width);
  let choice={col:0,row:-4,score:-Infinity};
  for(let col=0;col<=board.cols-width;col++) {
    const row=restingRow(shape,col);
    const support=shape.filter(([x,y])=>!shape.some(([sx,sy])=>sx===x&&sy===y+1) &&
      (row+y+1===board.rows || board.grid[row+y+1]?.[col+x])).length;
    const score=row*1.1+support*.4-Math.abs(col-target)*.42;
    if(score>choice.score) choice={col,row,score};
  }
  return choice;
}
function dropHex() {
  if(!board||hexPanel.hidden||falling||!hexEntries.length) return;
  const sample=hexEntries.shift();
  const shape=tetrominoes[pieceIndex++%tetrominoes.length];
  let landing=chooseColumn(shape,sample);
  if(landing.row<0){
    hexGrid.replaceChildren();
    board.grid.forEach(row=>row.fill(null));
    landing=chooseColumn(shape,sample);
  }
  const {col,row}=landing;
  const piece=document.createElement('div');
  piece.className='hex-piece';
  positionHex(piece,col,row);
  hexGrid.append(piece);
  const tiles=shape.map(([x,y],i)=>{
    const el=document.createElement('div');
    el.className='hex-cell';
    el.style.setProperty('--ink',sample.hex);
    el.style.setProperty('--size',board.cell+'px');
    const halo=84+(sample.id*11+i*13)%32;
    el.style.setProperty('--halo',halo+'%');
    el.style.setProperty('--dx',((sample.id+i*3)%5-2)*3+'%');
    el.style.setProperty('--dy',((sample.id*3+i)%5-2)*2+'%');
    el.style.left=x*board.cell+'px';
    el.style.top=y*board.cell+'px';
    if(i===1) {
      const label=document.createElement('span');
      label.textContent=sample.hex.toUpperCase();
      label.className='hex-value';
      el.append(label);
    }
    piece.append(el);
    return {el,x:col+x,y:row+y};
  });
  const epoch=boardEpoch;
  falling={sample};
  const distance=board.y+row*board.cell+4*board.cell;
  const animation=piece.animate([{transform:'translateY('+(-distance)+'px)'},{transform:'translateY(0)'}],
    {duration:reduceMotion?0:Math.min(2300,1050+distance*1.45),easing:'cubic-bezier(.34,.17,.82,.77)'});
  animation.onfinish=()=>{
    if(epoch!==boardEpoch) return;
    for(const tile of tiles) {
      hexGrid.append(tile.el);
      board.grid[tile.y][tile.x]=tile.el;
      positionHex(tile.el,tile.x,tile.y);
    }
    piece.remove();
    const retained=board.grid.filter(line=>{
      if(!line.every(Boolean)) return true;
      for(const tile of line){
        const blink=tile.animate([{opacity:1},{opacity:.16},{opacity:0}],{duration:330,fill:'both'});
        blink.onfinish=()=>tile.remove();
      }
      return false;
    });
    while(retained.length<board.rows) retained.unshift(Array(board.cols).fill(null));
    board.grid=retained;
    retained.forEach((line,y)=>line.forEach((el,x)=>{if(el) positionHex(el,x,y);}));
    falling=null;
    dropHex();
  };
}
function clearHex() {
  boardEpoch++;
  falling=null;board=null;hexEntries.length=0;pieceIndex=0;
  hexGrid.replaceChildren();
}
new ResizeObserver(layoutHex).observe(presentation);
setView('map');
addColour();
window.MappingBridge = { addColour };
})();
