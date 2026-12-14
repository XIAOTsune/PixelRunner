import packed from "./relight-meshes.json" with {type:"json"};
import {textureAt} from "./relight-scene.js";

export const modelNames={head:"扫描头像",body:"人形素体",sphere:"球体",cube:"正方体",cylinder:"圆柱体"};
const cameraSpan=2.55;
const floorY=.69;
function decode(text,Type) {
  const bytes=Uint8Array.from(atob(text),ch=>ch.charCodeAt(0));
  return new Type(bytes.buffer);
}
export function readMesh(id) {
  const [position,normal,index]=packed[id] || packed.head;
  return {position:Float32Array.from(decode(position,Int16Array),v=>v/16000),
    normal:Float32Array.from(decode(normal,Int8Array),v=>v/127),index:decode(index,Uint16Array)};
}
function unit(x,y,z) {
  const length=Math.hypot(x,y,z) || 1;
  return [x/length,y/length,z/length];
}
function cross(a,b) {
  return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
}
function rasterize(mesh,axes,size,withSurface) {
  const depth=new Float32Array(size*size).fill(-Infinity);
  const normal=withSurface?new Float32Array(size*size*3):null;
  const material=withSurface?new Uint8Array(size*size):null;
  const transformed=new Float32Array(mesh.position.length);
  const [right,down,front]=axes, scale=size/cameraSpan;
  if(withSurface && Math.abs(front[1])>.001) {
    for(let y=0;y<size;y++) for(let x=0;x<size;x++){
      const u=(x+.5-size/2)/scale,v=(y+.5-size/2)/scale;
      const z=(floorY-u*right[1]-v*down[1])/front[1];
      const px=u*right[0]+v*down[0]+z*front[0],pz=u*right[2]+v*down[2]+z*front[2];
      if(px*px+pz*pz>.80*.80) continue;
      const p=y*size+x;
      depth[p]=z;normal[p*3+1]=-1;material[p]=1;
    }
  }
  for(let i=0;i<mesh.position.length;i+=3) {
    const x=mesh.position[i],y=mesh.position[i+1],z=mesh.position[i+2];
    transformed[i]=size/2+scale*(x*right[0]+y*right[1]+z*right[2]);
    transformed[i+1]=size/2+scale*(x*down[0]+y*down[1]+z*down[2]);
    transformed[i+2]=x*front[0]+y*front[1]+z*front[2];
  }
  const t=transformed, indices=mesh.index, n=mesh.normal;
  for(let i=0;i<indices.length;i+=3) {
    const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
    const ax=t[a],ay=t[a+1],bx=t[b],by=t[b+1],cx=t[c],cy=t[c+1];
    const den=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
    if(Math.abs(den)<1e-7) continue;
    const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx)-.5)),x1=Math.min(size-1,Math.floor(Math.max(ax,bx,cx)-.5));
    const y0=Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5)),y1=Math.min(size-1,Math.floor(Math.max(ay,by,cy)-.5));
    for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++){
      const dx=x+.5-cx,dy=y+.5-cy;
      const u=((by-cy)*dx+(cx-bx)*dy)/den,v=((cy-ay)*dx+(ax-cx)*dy)/den,w=1-u-v;
      if(u<-.00001 || v<-.00001 || w<-.00001) continue;
      const z=u*t[a+2]+v*t[b+2]+w*t[c+2],p=y*size+x;
      if(z<=depth[p])continue;
      depth[p]=z;
      if(!withSurface)continue;
      material[p]=2;
      for(let k=0;k<3;k++)normal[p*3+k]=u*n[a+k]+v*n[b+k]+w*n[c+k];
    }
  }
  return {depth,normal,material,size,axes};
}
export function cameraAxes(yaw,pitch) {
  const c=Math.cos(yaw),s=Math.sin(yaw),h=Math.cos(pitch),v=Math.sin(pitch);
  return [[c,0,-s],[s*v,h,c*v],[s*h,-v,c*h]];
}
function shadowFactor(shadow,x,y,z,soft,dot) {
  if(!shadow)return 1;
  const [u,v,d]=shadow.axes, size=shadow.size,scale=size/cameraSpan;
  const px=(x*u[0]+y*u[1]+z*u[2])*scale+size/2-.5;
  const py=(x*v[0]+y*v[1]+z*v[2])*scale+size/2-.5;
  const radius=.35+soft*.018;
  const slope=Math.sqrt(Math.max(0,1-dot*dot))/Math.max(.06,dot);
  const depth=x*d[0]+y*d[1]+z*d[2]+.009+Math.min(.26,(radius+1)*cameraSpan/size*slope);
  let lit=.24;
  for(let i=0;i<4;i++){
    const sx=Math.round(px+(i&1?radius:-radius)),sy=Math.round(py+(i&2?radius:-radius));
    if(sx<0||sy<0||sx>=size||sy>=size||depth>=shadow.depth[sy*size+sx])lit+=.19;
  }
  return lit;
}
// Keep geometry and the camera buffer across light edits. Nothing renders between input events.
export function createModelPreview() {
  let currentId="",mesh,viewKey="",surface,shadowKey="",shadow;
  return function render(id,yaw,pitch,size,lamps,environment,out) {
    if(id!==currentId){mesh=readMesh(id);currentId=id;viewKey="";shadowKey="";shadow=null;}
    const key=[size,yaw,pitch].join("/");
    if(key!==viewKey){surface=rasterize(mesh,cameraAxes(yaw,pitch),size,true);viewKey=key;}
    const active=lamps.filter(({light})=>light.enabled!==false && light.power>0);
    const keyLight=active.reduce((best,l)=>!best||l.light.power>best.light.power?l:best,null);
    if(keyLight) {
      const dir=keyLight.dir,key=dir.join("/");
      if(key!==shadowKey) {
        const u=unit(...cross(Math.abs(dir[1])>.94?[0,0,1]:[0,1,0],dir));
        shadow=rasterize(mesh,[u,cross(dir,u),dir],128,false);shadowKey=key;
      }
    }
    const [right,down,front]=surface.axes, scale=cameraSpan/size;
    for(let p=0;p<size*size;p++){
      const dst=p*4,m=surface.material[p];
      if(!m){out[dst+3]=0;continue;}
      const a=p*3,u=(p%size+.5-size/2)*scale,v=(Math.floor(p/size)+.5-size/2)*scale,w=surface.depth[p];
      const x=u*right[0]+v*down[0]+w*front[0],y=u*right[1]+v*down[1]+w*front[1],z=u*right[2]+v*down[2]+w*front[2];
      const n=surface.normal, inv=1/(Math.hypot(n[a],n[a+1],n[a+2])||1);
      const nx=n[a]*inv,ny=n[a+1]*inv,nz=n[a+2]*inv;
      const ambient=.48-.20*ny;
      let r=.012+environment[0]*ambient,g=.012+environment[1]*ambient,b=.012+environment[2]*ambient;
      for(const lamp of active){
        const {light,dir,rgb,len}=lamp;
        let lx=dir[0],ly=dir[1],lz=dir[2],attenuation=.94;
        if(light.type!=="directional"){
          lx=lx*len-x;ly=ly*len-y;lz=lz*len-z;
          const d=Math.max(.015,Math.hypot(lx,ly,lz));lx/=d;ly/=d;lz/=d;
          attenuation=1.5/(.6+d*d);
          if(light.type==="spot"){
            const edge=Math.cos((light.cone||55)*Math.PI/360);
            attenuation*=Math.min(1,Math.max(0,(lx*dir[0]+ly*dir[1]+lz*dir[2]-edge)/Math.max(.015,(1-edge)*.45)));
          }
        }
        const dot=nx*lx+ny*ly+nz*lz,wrap=light.soft*.0019;
        const diffuse=Math.max(0,(dot+wrap)/(1+wrap));
        if(!diffuse)continue;
        const hx=front[0]+lx,hy=front[1]+ly,hz=front[2]+lz;
        const spec=Math.max(0,(nx*hx+ny*hy+nz*hz)/Math.max(.001,Math.hypot(hx,hy,hz)));
        let flux=(diffuse+.26*Math.pow(spec,44-light.soft*.28))*attenuation*light.power/100;
        if(lamp===keyLight)flux*=shadowFactor(shadow,x,y,z,light.soft,dot);
        if(light.texture && light.texture!=="none")flux*=textureAt(light.texture,x*2,y+z*2,light.soft);
        r+=flux*rgb[0];g+=flux*rgb[1];b+=flux*rgb[2];
      }
      const albedo=m===2?231:129;
      out[dst]=albedo*Math.sqrt(r/(1+.32*r));out[dst+1]=albedo*Math.sqrt(g/(1+.32*g));
      out[dst+2]=albedo*Math.sqrt(b/(1+.32*b));out[dst+3]=255;
    }
  };
}

