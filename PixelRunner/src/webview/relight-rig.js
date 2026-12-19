import {createModelQueue} from "./relight-preview.js";
import modelWorker from "./relight.worker.js";
import {applyScene} from "./relight-scene.js";
// Scene coordinates: x points right, y down and z toward the camera in front view.
const rad = Math.PI / 180;
const clamp = (value, a, b) => Math.max(a, Math.min(b, value));

export function lampVector(light, surface) {
  return [(2 * light.x - 1) * surface.sx, (2 * light.y - 1) * surface.sy, light.height / 100];
}
export function coordinates(light, surface) {
  const [x,y,z] = lampVector(light, surface);
  return {azimuth: Math.atan2(x,z)/rad, elevation: Math.atan2(-y,Math.hypot(x,z))/rad, distance: Math.hypot(x,y,z)};
}
export function setCoordinates(light, surface, azimuth, elevation, distance) {
  const a = azimuth * rad, e = elevation * rad;
  light.x = (Math.sin(a)*Math.cos(e)*distance / surface.sx + 1)/2;
  light.y = (1-Math.sin(e)*distance / surface.sy)/2;
  light.height = Math.cos(a)*Math.cos(e)*distance*100;
}

function previewLights(lights,surface) {
  return lights.map(light=>{
    const v=lampVector(light,surface), len=Math.max(.001,Math.hypot(...v));
    const rgb=light.color.match(/[a-f\d]{2}/gi).map(c=>(parseInt(c,16)/255)**2);
    return {light,dir:v.map(n=>n/len),rgb,len};
  });
}
const homeYaw=-.18, homePitch=.11;
// A short-lived queue keeps the four presets off the first interactive frame.
// Each completed thumbnail survives reopening; unfinished ones resume on open.
export function drawPresetThumbnails(entries) {
  let timer;
  const queue=createModelQueue(modelWorker,(_,size,pixels)=>{
    const {canvas}=entries[0];
    canvas.width=canvas.height=size;
    canvas.getContext("2d").putImageData(new ImageData(pixels,size,size),0,0);
    entries.shift();
    if(entries.length)timer=setTimeout(next,0);
    else queue.dispose();
  });
  function next(){
    const {lights,ambient}=entries[0];
    queue.request("head",{yaw:homeYaw,pitch:homePitch,size:144,
      lamps:previewLights(lights,{sx:1,sy:1}),env:Array(3).fill(ambient/100)});
  }
  timer=setTimeout(next,0);
  return ()=>{clearTimeout(timer);queue.dispose();};
}

export function createRig(canvas, {canRender,getLights,getSurface,getModel,getSelected,getAmbient,getScene,onSelect,onMove}) {
  const ctx=canvas.getContext("2d");
  const overlay=document.createElement("canvas");
  const paint=overlay.getContext("2d");
  let requested="", displayed="";
  const queue=createModelQueue(modelWorker,(id,size,pixels)=>{
    if(canvas.hidden)return;
    if(id!==getModel()){requested="";return;}
    if(overlay.width!==size || overlay.height!==size)overlay.width=overlay.height=size;
    paint.putImageData(new ImageData(pixels,size,size),0,0);
    displayed=id;
    requestDraw();
  });
  let yaw=homeYaw, pitch=homePitch, zoom=1, hit=[], drag;
  function project([x,y,z]) {
    const dx=x*Math.cos(yaw)-z*Math.sin(yaw), dz=x*Math.sin(yaw)+z*Math.cos(yaw);
    return [dx,y*Math.cos(pitch)+dz*Math.sin(pitch),dz*Math.cos(pitch)-y*Math.sin(pitch)];
  }
  function draw() {
    const surface=getSurface();
    if (!surface || canvas.hidden || !canRender()) return;
    const rect=canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio=Math.min(2,window.devicePixelRatio || 1);
    const rw=Math.round(rect.width*ratio),rh=Math.round(rect.height*ratio);
    if(canvas.width!==rw||canvas.height!==rh){canvas.width=rw;canvas.height=rh;}
    ctx.setTransform(ratio,0,0,ratio,0,0);
    const w=rect.width,h=rect.height,cx=w/2,cy=h/2,scale=Math.min(w*.43,h*.43)*zoom;
    const screen=v=>{const p=project(v);return [cx+p[0]*scale,cy+p[1]*scale,p[2]];};
    // Cover the rounded backing store, even at fractional CSS widths.
    ctx.fillStyle="#13191e";ctx.fillRect(0,0,rw/ratio,rh/ratio);
    const lamps=previewLights(getLights(),surface);
    function line(points,color,width=1) {
      ctx.beginPath(); points.forEach((v,i)=>{const [x,y]=screen(v);if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);});
      ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
    }
    const active=getSelected(), pos=active && coordinates(active,surface), angle=(pos?.azimuth || 0)*rad;
    const radius=d=>.73+.27*Math.sqrt(d);
    const r=radius(pos?.distance || 1);
    for(const plane of ["xz","vertical"]) {
      const points=[];
      for(let i=0;i<=96;i++) {const a=i*Math.PI/48,c=r*Math.cos(a),s=r*Math.sin(a);points.push(plane==="xz"?[c,0,s]:[Math.sin(angle)*c,s,Math.cos(angle)*c]);}
      line(points,plane==="xz"?"#8197aa70":"#8bd2c254",1);
    }
    const nodes=lamps.map(({light,dir,len})=>{const v=dir.map(n=>n*radius(len));return {light,dir:v,p:screen(v),radiusPx:scale*radius(len)};});
    function lamp({light,p,dir}) {
      const selected=light===getSelected();
      line([[0,0,0],dir],light.color+"66");
      ctx.beginPath();ctx.arc(p[0],p[1],selected?12:10,0,2*Math.PI);
      ctx.fillStyle=light.enabled===false?"#56606b":light.color;ctx.fill();
      ctx.strokeStyle=selected?"white":"#17202a";ctx.lineWidth=selected?2.5:1;ctx.stroke();
      ctx.font="bold 12px sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
      ctx.fillStyle=light.enabled!==false && parseInt(light.color.slice(1,3),16)+parseInt(light.color.slice(3,5),16)>220?"#151920":"#fff";
      ctx.fillText(String(light.id),p[0],p[1]);
    }
    const scene=getScene();
    const env=scene.ambientColor.match(/[a-f\d]{2}/gi).map(v=>(parseInt(v,16)/255)**2*(scene.environment?getAmbient()/100:0));
    const extent=2.55*scale;
    const size=Math.max(48,Math.min(drag?264:416,Math.ceil(extent*ratio)));
    const id=getModel();
    // Marker selection, scene effects and the completion repaint don't change
    // model pixels. Snapshot the mutable UI lights before queuing a pose.
    const params={yaw,pitch,size,env,lamps:lamps.map(l=>({...l,light:{...l.light}}))};
    const key=JSON.stringify([id,params]);
    if(key!==requested){requested=key;queue.request(id,params);}
    if(displayed===id)ctx.drawImage(overlay,cx-extent/2,cy-extent/2,extent,extent);
    if(scene.fog||scene.cloud||scene.weather||scene.dispersion||scene.dim||scene.cinema||scene.render!=="none"){
      const pixels=ctx.getImageData(0,0,rw,rh);
      applyScene(pixels,new Uint8ClampedArray(pixels.data.length),rw,rh,scene);ctx.putImageData(pixels,0,0);
    }
    // Keep back lights selectable even when the model would occlude their markers.
    nodes.sort((a,b)=>Number(a.light===active)-Number(b.light===active) || a.p[2]-b.p[2]);
    nodes.forEach(lamp);
    hit=nodes.reverse();
  }
  let pending=0;
  function requestDraw(){
    if(!pending)pending=requestAnimationFrame(()=>{pending=0;draw();});
  }
  canvas.onpointerdown=e=>{
    if(drag || e.button!==0)return;
    const box=canvas.getBoundingClientRect(), x=e.clientX-box.left,y=e.clientY-box.top;
    const picked=hit.find(n=>Math.hypot(n.p[0]-x,n.p[1]-y)<16);
    if(picked)onSelect(picked.light);
    drag={id:e.pointerId,light:picked?.light,x:e.clientX,y:e.clientY};
    if(picked) {
      drag.radius=picked.radiusPx;
      drag.zSign=picked.p[2]<0?-1:1;
      drag.u=(picked.p[0]-box.width/2)/drag.radius;
      drag.v=(picked.p[1]-box.height/2)/drag.radius;
      drag.distance=coordinates(picked.light,getSurface()).distance;
    }
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    if(!drag || drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;
    if(drag.light) {
      // Unproject the pointer onto the picked hemisphere, preserving the lamp distance.
      const surface=getSurface();
      drag.u+=dx/drag.radius;drag.v+=dy/drag.radius;
      const d=Math.max(1,Math.hypot(drag.u,drag.v));
      const x=drag.u/d,y=drag.v/d;
      const nx=x*drag.distance,ny=y*drag.distance;
      const zz=drag.zSign*Math.sqrt(Math.max(0,1-x*x-y*y))*drag.distance;
      const wy=ny*Math.cos(pitch)-zz*Math.sin(pitch),wz=ny*Math.sin(pitch)+zz*Math.cos(pitch);
      drag.light.x=((nx*Math.cos(yaw)+wz*Math.sin(yaw))/surface.sx+1)/2;
      drag.light.y=(wy/surface.sy+1)/2;
      drag.light.height=(-nx*Math.sin(yaw)+wz*Math.cos(yaw))*100;
      onMove();
    } else {yaw-=dx*.012;pitch=clamp(pitch+dy*.012,.03,1.48);requestDraw();}
  };
  canvas.onlostpointercapture=()=>{drag=null;requestDraw();};
  canvas.onwheel=e=>{e.preventDefault();zoom=clamp(zoom*Math.exp(-e.deltaY*.001) ,.55,1.9);requestDraw();};
  new ResizeObserver(requestDraw).observe(canvas);
  function dispose(){
    cancelAnimationFrame(pending);pending=0;
    queue.dispose();
    requested=displayed="";
    overlay.width=overlay.height=1;
    hit=[];drag=null;
  }
  return {draw,requestDraw,dispose,reset(){yaw=homeYaw;pitch=homePitch;zoom=1;draw();}};
}
