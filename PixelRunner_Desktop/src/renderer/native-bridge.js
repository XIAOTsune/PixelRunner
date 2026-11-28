const native=window.location.origin==="https://pixelrunner.local"?window.chrome?.webview:null;
if(!native)throw new Error("请从 Photoshop 的「像素起子桌面版」菜单打开工作台");
native.addEventListener("message",(event)=>{
  const message=typeof event.data==="string"?JSON.parse(event.data):event.data;
  window.dispatchEvent(new MessageEvent("message",{data:message}));
});
// Compatibility adapter for the shared workspace. No UXP WebView is created.
window.uxpHost=Object.freeze({postMessage(message){native.postMessage(JSON.stringify(message));}});
native.postMessage(JSON.stringify({type:"pixelrunner.native.ready"}));
document.addEventListener("DOMContentLoaded",()=>{
  const button=document.getElementById("nativePin");
  button?.addEventListener("click",()=>{
    const enabled=button.getAttribute("aria-pressed")!=="true";
    native.postMessage(JSON.stringify({type:"pixelrunner.window.pin",enabled}));
    button.setAttribute("aria-pressed",String(enabled));button.textContent=enabled?"取消置顶":"窗口置顶";
  });
},{once:true});
