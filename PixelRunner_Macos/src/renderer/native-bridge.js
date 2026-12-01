const trusted=window.location.protocol==="pixelrunner:"&&window.location.hostname==="local";
const handlers=new Set();
const native=trusted&&window.webkit?.messageHandlers?.pixelrunner?{
  postMessage(message){window.webkit.messageHandlers.pixelrunner.postMessage(message);},
  addEventListener(type,handler){if(type==="message")handlers.add(handler);}
}:null;
if(!native)throw new Error("请从 Photoshop 的「像素起子桌面版」菜单打开工作台");
Object.defineProperty(window,"PixelRunnerNativeReceive",{value(payload){for(const handler of handlers)handler({data:payload});},writable:false,configurable:false});
let windowState={topmost:true,maximized:false};
function tNative(key,fallback){
  const i18n=window.PixelRunnerModules?.i18n;
  return i18n&&typeof i18n.t==="function"?i18n.t(key,undefined,fallback):fallback;
}
function renderWindowState(){
  const pin=document.getElementById("nativePin");if(pin){pin.setAttribute("aria-pressed",String(windowState.topmost));const label=windowState.topmost?tNative("common.native.unpin","取消置顶"):tNative("common.native.pin","窗口置顶");pin.title=pin.ariaLabel=label;}
  const maximize=document.getElementById("nativeMaximize");if(maximize){const label=windowState.maximized?tNative("common.native.restore","还原窗口"):tNative("common.native.maximize","最大化");maximize.title=maximize.ariaLabel=label;maximize.setAttribute("aria-pressed",String(windowState.maximized));}
  document.body?.classList.toggle("native-maximized",windowState.maximized);
}
window.addEventListener?.("pixelrunner:locale-change",()=>renderWindowState());
native.addEventListener("message",(event)=>{
  const message=typeof event.data==="string"?JSON.parse(event.data):event.data;
  if(message.type==="pixelrunner.window.state"){windowState=message;renderWindowState();return;}
  if(message.type==="pixelrunner.native.notice"){window.PixelRunnerModules?.ui?.logToWorkspace(message.message,"warn");return;}
  window.dispatchEvent(new MessageEvent("message",{data:message}));
});
// Compatibility adapter for the shared workspace. No UXP WebView is created.
window.uxpHost=Object.freeze({postMessage(message){native.postMessage(JSON.stringify(message));}});
native.postMessage(JSON.stringify({type:"pixelrunner.native.ready"}));
document.addEventListener("DOMContentLoaded",()=>{
  renderWindowState();
  document.getElementById("nativePin")?.addEventListener("click",()=>native.postMessage(JSON.stringify({type:"pixelrunner.window.pin",enabled:!windowState.topmost})));
  for(const [id,action]of [["nativeMinimize","minimize"],["nativeMaximize","maximize"],["nativeClose","close"]])document.getElementById(id)?.addEventListener("click",()=>native.postMessage(JSON.stringify({type:`pixelrunner.window.${action}`})));
  document.querySelector(".native-header")?.addEventListener("pointerdown",(event)=>{
    if(event.button!==0||event.target.closest("button"))return;
    event.preventDefault();native.postMessage(JSON.stringify({type:event.detail===2?"pixelrunner.window.maximize":"pixelrunner.window.drag"}));
  });
  document.querySelectorAll(".native-resize").forEach((grip)=>grip.addEventListener("pointerdown",(event)=>{if(event.button!==0)return;event.preventDefault();native.postMessage(JSON.stringify({type:"pixelrunner.window.resize",edge:grip.dataset.edge}));}));
},{once:true});
