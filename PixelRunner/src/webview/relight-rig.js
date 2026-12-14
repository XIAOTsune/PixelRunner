import {createModelPreview} from "./relight-model-preview.js";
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

export function createRig(canvas, {getLights,getSurface,getModel,getSelected,getAmbient,getScene,onSelect,onMove}) {
  const ctx=canvas.getContext("2d");
  const renderModel=createModelPreview();
  const overlay=document.createElement("canvas");
  const paint=overlay.getContext("2d");
  let frame;
  let yaw=-.32, pitch=.21, zoom=1, hit=[], tools=[], drag;
  function project([x,y,z]) {
    const dx=x*Math.cos(yaw)-z*Math.sin(yaw), dz=x*Math.sin(yaw)+z*Math.cos(yaw);
    return [dx,y*Math.cos(pitch)+dz*Math.sin(pitch),dz*Math.cos(pitch)-y*Math.sin(pitch)];
  }
  function draw() {
    const surface=getSurface();
    if (!surface || canvas.hidden) return;
    const rect=canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio=Math.min(2,window.devicePixelRatio || 1);
    const rw=Math.round(rect.width*ratio),rh=Math.round(rect.height*ratio);
    if(canvas.width!==rw||canvas.height!==rh){canvas.width=rw;canvas.height=rh;}
    ctx.setTransform(ratio,0,0,ratio,0,0);
    const w=rect.width,h=rect.height,cx=w/2,cy=h/2,scale=Math.min(w*.43,h*.43)*zoom;
    const screen=v=>{const p=project(v);return [cx+p[0]*scale,cy+p[1]*scale,p[2]];};
    ctx.fillStyle="#151b24";ctx.fillRect(0,0,w,h);
    const lamps=getLights().map(light=>{
      const v=lampVector(light,surface),len=Math.max(.001,Math.hypot(...v));
      const rgb=light.color.match(/[a-f\d]{2}/gi).map(c=>(parseInt(c,16)/255)**2);
      return {light,dir:v.map(n=>n/len),rgb,len};
    });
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
      line(points,plane==="xz"?"#758fb9":"#79b7b9",1.5);
    }
    const nodes=lamps.map(({light,dir,len})=>{const v=dir.map(n=>n*radius(len));return {light,dir:v,p:screen(v)};});
    function lamp({light,p,dir}) {
      const selected=light===getSelected();
      line([[0,0,0],dir],light.color+"66");
      ctx.beginPath();ctx.arc(p[0],p[1],selected?9:7,0,2*Math.PI);
      ctx.fillStyle=light.enabled===false?"#56606b":light.color;ctx.fill();
      ctx.strokeStyle=selected?"white":"#17202a";ctx.lineWidth=selected?2.5:1;ctx.stroke();
      ctx.font="bold 10px sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
      ctx.fillStyle=parseInt(light.color.slice(1,3),16)+parseInt(light.color.slice(3,5),16)>220?"#151920":"#fff";
      ctx.fillText(String(light.id),p[0],p[1]);
    }
    nodes.filter(n=>n.p[2]<0).forEach(lamp);
    const scene=getScene();
    const env=scene.ambientColor.match(/[a-f\d]{2}/gi).map(v=>(parseInt(v,16)/255)**2*(scene.environment?getAmbient()/100:0));
    const extent=2.55*scale;
    const size=Math.max(48,Math.min(drag?264:416,Math.ceil(extent*ratio)));
    if(overlay.width!==size || overlay.height!==size){overlay.width=overlay.height=size;frame=paint.createImageData(size,size);}
    renderModel(getModel(),yaw,pitch,size,lamps,env,frame.data);
    paint.putImageData(frame,0,0);
    ctx.drawImage(overlay,cx-extent/2,cy-extent/2,extent,extent);
    if(scene.fog||scene.cloud||scene.weather||scene.dispersion||scene.dim||scene.cinema||scene.render!=="none"){
      const pixels=ctx.getImageData(0,0,rw,rh);
      applyScene(pixels,new Uint8ClampedArray(pixels.data.length),rw,rh,scene);ctx.putImageData(pixels,0,0);
    }
    nodes.filter(n=>n.p[2]>=0).forEach(lamp);
    hit=nodes.sort((a,b)=>b.p[2]-a.p[2]);
    tools=[];
    if(active){
      const ringPoint=screen([r*Math.sin(angle),0,r*Math.cos(angle)]);
      const vertical=screen([-r*Math.sin(angle)*.68,-r*.733,-r*Math.cos(angle)*.68]);
      tools=[{kind:"azimuth",p:ringPoint,label:"H",color:"#76aaff"},{kind:"elevation",p:vertical,label:"V",color:"#82e0d7"},{kind:"distance",p:[w-19,h*.53],label:"↔",color:"#d4dfed"}];
      for(const t of tools){ctx.fillStyle=t.color;ctx.beginPath();ctx.arc(t.p[0],t.p[1],8,0,2*Math.PI);ctx.fill();ctx.fillStyle="#13202c";ctx.font="bold 11px sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(t.label,t.p[0],t.p[1]);}
    }
    ctx.fillStyle="#b1c2d0";ctx.font="11px sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
    for (const [word,axis] of [["前",[0,.13,1.07]],["后",[0,.13,-1.07]],["左",[-1.07,.13,0]],["右",[1.07,.13,0]]]){
      const [x,y]=screen(axis);ctx.fillText(word,x,y);
    }
  }
  let pending=0;
  function requestDraw(){
    if(!pending)pending=requestAnimationFrame(()=>{pending=0;draw();});
  }
  canvas.onpointerdown=e=>{
    if(drag || e.button!==0)return;
    const box=canvas.getBoundingClientRect(), x=e.clientX-box.left,y=e.clientY-box.top;
    const picked=hit.find(n=>Math.hypot(n.p[0]-x,n.p[1]-y)<16);
    const handle=tools.find(n=>Math.hypot(n.p[0]-x,n.p[1]-y)<9);
    if(picked && !handle)onSelect(picked.light);
    drag={id:e.pointerId,tool:handle?.kind,light:handle?getSelected():picked?.light,x:e.clientX,y:e.clientY};
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    if(!drag || drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;
    if(drag.tool){
      const surface=getSurface(),v=coordinates(drag.light,surface);
      if(drag.tool==="azimuth")v.azimuth+=dx*.85;
      if(drag.tool==="elevation")v.elevation=clamp(v.elevation-dy*.75,-90,90);
      if(drag.tool==="distance")v.distance=clamp(v.distance+dx*.012,.5/7,25/7);
      setCoordinates(drag.light,surface,v.azimuth,v.elevation,v.distance);onMove();
    } else if(drag.light) {
      // Rotate about the camera's horizontal and vertical axes. This also works on the rear hemisphere.
      const surface=getSurface(),v=lampVector(drag.light,surface),angX=-dy*.013,angY=dx*.013;
      const [x,y,z]=project(v);
      const nx=x*Math.cos(angY)+z*Math.sin(angY),nz=-x*Math.sin(angY)+z*Math.cos(angY);
      const ny=y*Math.cos(angX)-nz*Math.sin(angX),zz=y*Math.sin(angX)+nz*Math.cos(angX);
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
  return {draw,reset(){yaw=-.32;pitch=.21;zoom=1;draw();}};
}
