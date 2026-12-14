export const fixtures = {
  daylight: ["自然光","日光","Daylight","#fff9ef","directional",100,24,95],
  softDay: ["自然光","柔日光","Soft Daylight","#fff4df","directional",78,90,110],
  moon: ["自然光","月光","Moonlight","#cadaff","directional",45,47,100],
  reflector: ["专业设备","标准罩","Standard Reflector","#fff6ec","point",100,25,65],
  deep: ["专业设备","深抛","Deep Parabolic","#fff4e6","spot",115,39,54],
  snoot: ["专业设备","束光筒","Snoot","#fffbf5","spot",100,12,22],
  softbox: ["专业设备","方形柔光箱","Softbox","#fff9f2","point",90,95,100],
  fresnel: ["专业设备","菲涅尔聚光灯","Fresnel Spot","#ffefda","spot",115,29,42],
  beauty: ["专业设备","雷达罩","Beauty Dish","#fff2e2","point",95,57,68],
  tungsten: ["室内灯","暖白钨丝灯","Tungsten","#ffc58f","point",78,38,90],
  fluorescent: ["室内灯","冷白荧光灯","Fluorescent","#e4fff4","point",75,82,110],
  candle: ["氛围灯","烛光","Candlelight","#ffad5c","point",42,47,70],
  fire: ["氛围灯","火光","Firelight","#ff893c","point",86,65,110],
  godray: ["氛围灯","丁达尔光","Godray","#fff0c0","spot",112,45,32],
  neon: ["氛围灯","霓虹灯","Neon","#e277ff","point",95,60,95]
};
export const textures={none:"无纹理",leaves:"树叶",water:"水波",blinds:"百叶窗",grid:"窗格",arch:"拱窗"};
export const sceneDefaults={environment:true,ambientColor:"#ffffff",fog:false,fogAmount:32,cloud:false,cloudAmount:38,
  weather:false,particle:"rain",weatherAmount:40,dispersion:false,dispersionAmount:45,dim:false,cinema:false,nondestructive:false,render:"none"};
export const weatherNames={rain:"雨",snow:"雪",sand:"沙尘"};
export const renderNames={none:"无",photo:"写实摄影",film:"胶片",mono:"黑白"};
export const grayInstruction="输出中性灰光影层";
export function kelvinColor(value) {
  const t=Math.max(1000,Math.min(40000,value))/100;
  const r=t<=66?255:329.698727446*(t-60)**-.1332047592;
  const g=t<=66?99.4708025861*Math.log(t)-161.1195681661:288.1221695283*(t-60)**-.0755148492;
  const b=t>=66?255:t<=19?0:138.5177312231*Math.log(t-10)-305.0447927307;
  return "#"+[r,g,b].map(v=>Math.min(255,Math.max(0,Math.round(v))).toString(16).padStart(2,"0")).join("");
}
export function scenePrompt(scene) {
  const lines=[];
  if(scene.environment)lines.push("环境光颜色 "+scene.ambientColor+"。");
  else lines.push("关闭环境补光。");
  if(scene.fog)lines.push("场景雾效 "+scene.fogAmount+"%，光线在雾中散射。");
  if(scene.cloud)lines.push("场景云层覆盖 "+scene.cloudAmount+"%，产生柔和、成片的云影。");
  if(scene.weather)lines.push("场景加入"+weatherNames[scene.particle]+"，密度 "+scene.weatherAmount+"%。");
  if(scene.dispersion)lines.push("光的色散强度 "+scene.dispersionAmount+"%，受光边缘有轻微光谱分离。");
  if(scene.dim)lines.push("压暗基础曝光，保留受光部位。");
  if(scene.cinema)lines.push("电影模式，增强明暗分离，暗部偏冷，高光保留暖色。");
  if(scene.render!=="none")lines.push("采用"+renderNames[scene.render]+"渲染。");
  if(scene.nondestructive)lines.push(grayInstruction+"。返回与原图构图、轮廓和尺寸对齐的独立光影通道，以 RGB(128,128,128) 为无变化区域；仅编码新增明暗与色光的差值，供 Photoshop 线性光混合。");
  return lines.join("\n");
}
function smooth(t){t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);}
export function textureAt(name,x,y,soft) {
  const a=.34, u=x*Math.cos(a)-y*Math.sin(a), v=x*Math.sin(a)+y*Math.cos(a);
  let signal;
  switch(name){
    case "leaves":signal=Math.sin(13*u+4*Math.sin(8*v))+Math.cos(18*v+3*Math.cos(9*u))*.72;break;
    case "water":signal=Math.sin(29*v+3*Math.sin(9*u+v)+Math.sin(14*u));break;
    case "blinds":signal=Math.sin(v*29);break;
    case "grid":signal=Math.min(Math.abs(Math.sin(u*9)),Math.abs(Math.sin(v*9)))*4-1;break;
    case "arch":signal=Math.min(.62-Math.abs(u),v+.16+Math.sqrt(Math.max(0,.62*.62-u*u)),Math.abs(u)-.032,Math.abs(v-.05)-.036)*12;break;
    default:return 1;
  }
  return .20+.80*smooth(.5+signal/(.09+soft/100));
}
function hash(x,y){
  let h=Math.imul(x+2753,374761393)+Math.imul(y+313,668265263);
  h=Math.imul(h^(h>>>13),1274126177);return ((h^(h>>>16))>>>0)/4294967296;
}
function noise(x,y){
  const ix=Math.floor(x),iy=Math.floor(y),fx=smooth(x-ix),fy=smooth(y-iy);
  return (hash(ix,iy)*(1-fx)+hash(ix+1,iy)*fx)*(1-fy)+(hash(ix,iy+1)*(1-fx)+hash(ix+1,iy+1)*fx)*fy;
}
// Alter the lighting pass only; the original pixels are retained for both comparison and layer encoding.
export function applyScene(frame,base,w,h,s) {
  if(!s || !(s.fog||s.cloud||s.weather||s.dispersion||s.dim||s.cinema||s.render!=="none"))return;
  const data=frame.data, original=s.dispersion?data.slice():null;
  const shift=Math.max(1,Math.round(Math.max(w,h)*.012*s.dispersionAmount/100));
  const density=s.weatherAmount/100;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=(y*w+x)*4, u=(x+.5)/w,v=(y+.5)/h;
    const cloud=s.cloud?noise(u*7,v*7)*.65+noise(u*16,v*16)*.35:0;
    const gain=(s.dim ? .66 : 1)*(1-cloud*s.cloudAmount/130);
    const fog=s.fog?s.fogAmount/135*(.32+.68*(1-v))*(.6+.4*noise(u*4+3,v*6)):0;
    const weather=s.weather?s.particle:"";
    let dust=0;
    if(weather && density){
      const cols=weather==="sand"?160:weather==="snow"?44:80;
      const rows=weather==="rain"?23:cols*h/w;
      const xx=(u+(weather==="rain" ? .13*v : 0))*cols, yy=v*rows;
      const cx=Math.floor(xx),cy=Math.floor(yy);
      if(hash(cx,cy)<density*.75) {
        const lx=xx-cx-hash(cx+7,cy)*.8-.1,ly=yy-cy-.5;
        dust=weather==="rain"?smooth(1-Math.abs(lx)*13)*smooth(1-Math.abs(ly)*3.8):smooth(1-Math.hypot(lx,ly)*(weather==="sand"?4:5));
      }
    }
    for(let c=0;c<3;c++){
      let lit=data[p+c];
      if(original && c!==1){
        const at=(y*w+Math.max(0,Math.min(w-1,x+(c===0?shift:-shift))))*4+c;
        lit=base[p+c]+original[at]-base[at];
      }
      let val=lit*gain*(1-fog)+[194,207,220][c]*fog;
      if(s.cinema||s.render==="film")val=(val-110)*1.12+110+(c===0?1:c===2?-1:0)*(val-95)*.055;
      if(s.render==="photo")val=255*Math.pow(Math.max(0,val)/255,.95);
      if(dust){const tint=weather==="sand"?[202,167,103][c]:weather==="snow"?244:205;val=val*(1-.65*dust)+tint*.65*dust;}
      data[p+c]=val;
    }
    if(s.render==="mono"){const g=.2126*data[p]+.7152*data[p+1]+.0722*data[p+2];data[p]=data[p+1]=data[p+2]=g;}
  }
}
