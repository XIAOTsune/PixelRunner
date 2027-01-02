import "../../../PixelRunner/src/host/photoshop.js";
import {createDocumentMonitor} from "../../../PixelRunner/src/host/photoshop/document-monitor.js";
import {handleBridgeRequest,configureDesktop} from "../../../PixelRunner/src/host/main.js";
import {installNativeNetwork} from "./native-fetch.js";
import {createNativeWebSocket} from "./native-websocket.js";
import {validateRunningHubApiKey} from "../shared/runninghub-key.js";
import {initializeDesktopStorage,getDesktopStorage} from "./persistent-storage.js";

const {entrypoints,storage}=require("uxp");
let addon=null,network=null,sockets=null,timer=null,draining=false,disposed=false,lastNativeError="",dataNotice="";
let documentMonitor;
function stopDocumentMonitor(){
  const cleanup=documentMonitor?.dispose();
  documentMonitor=null;
  return cleanup;
}
const responseTarget={postMessage(message){if(disposed)return;addon.postWindowMessage(JSON.stringify(message));}};
function status(message){const element=document.getElementById("nativeStatus");if(element)element.textContent=message;}
function dispatchRequest(message){
  if(message.method.startsWith("runninghub.")&&message.args?.[0]?.apiKey!=null){
    try{validateRunningHubApiKey(message.args[0].apiKey);}
    catch(error){responseTarget.postMessage({id:message.id,result:null,error:{message:error.message,errorCode:null}});return;}
  }
  return handleBridgeRequest(message,responseTarget);
}

async function ensureAddon() {
  if(addon)return addon;
  const imported=await require("pixelrunner-window.uxpaddon");
  const native=imported?.showWindow?imported:imported?.default;
  if(!native||!["showWindow","postWindowMessage","takeWindowMessages","getWindowStatus","startHttp","startHelperHttp","cancelHttp","openSocket","closeSocket","readUserData","writeUserData","readPhotoshopData"].every((name)=>typeof native[name]==="function"))throw new Error("原生窗口组件不完整，请重新安装像素起子桌面版");
  dataNotice=initializeDesktopStorage(native,{legacy:globalThis.localStorage,photoshopMajor:Number(String(require("photoshop").app.version).split(".")[0])||0}).migrationWarning;
  configureDesktop(getDesktopStorage,"native-winhttp");
  addon=native;
  if(typeof addon.openFolder==="function"){
    globalThis.__pixelrunnerOpenLocalPath=(targetPath)=>addon.openFolder(String(targetPath||""));
  }
  if(typeof addon.launchUpdateInstaller==="function"){
    globalThis.__pixelrunnerLaunchUpdateInstaller=(zipPath,expectedSha256)=>addon.launchUpdateInstaller(
      expectedSha256?JSON.stringify({zipPath:String(zipPath||""),expectedSha256:String(expectedSha256||"")}):String(zipPath||"")
    );
  }
  network=installNativeNetwork(addon,{preferHelper:true});
  sockets=createNativeWebSocket(addon);globalThis.WebSocket=sockets.WebSocket;
  timer=setInterval(()=>void drain(),40);
  return addon;
}
async function drain(){
  if(disposed||draining||!addon)return;draining=true;
  try{
    const messages=JSON.parse(addon.takeWindowMessages());
    for(const text of messages){
      const message=JSON.parse(text);
      if(message.type==="pixelrunner.native.http")network.receive(message);
      else if(message.type==="pixelrunner.native.socket")sockets.receive(message);
      else if(message.type==="pixelrunner.webview.failed"){
        void stopDocumentMonitor();
        status(`初始化失败：${message.message}`);
      }
      else if(message.type==="pixelrunner.webview.ready"){
        documentMonitor??=createDocumentMonitor(require("photoshop"),responseTarget);
        documentMonitor.setVisible(false);
        status("工作台已打开");
        if(dataNotice)responseTarget.postMessage({type:"pixelrunner.native.notice",message:dataNotice});
      }
      else if(typeof message.method==="string"&&message.id){
        if(message.method==="native.ping")responseTarget.postMessage({id:message.id,result:{runtime:"uxp-hybrid",network:"winhttp",networkMode:"helper",window:"webview2"},error:null});
        else void dispatchRequest(message);
      }
    }
    const state=JSON.parse(addon.getWindowStatus());
    if(state.open===false||state.error){
      void stopDocumentMonitor();
    }else documentMonitor?.setVisible(Boolean(state.visible&&state.ready));
    if(state.error){
      status(`窗口启动失败：${state.error}`);
      if(state.error!==lastNativeError){
        lastNativeError=state.error;
        void require("photoshop").app.showAlert(`像素起子工作台遇到问题：\n${state.error}\n\n如果窗口无法显示，请安装包内链接提供的 Microsoft Edge WebView2 Runtime（x64），然后重新打开 Photoshop。`).catch(()=>{});
      }
    }else lastNativeError="";
  }catch(error){status(`原生组件通信失败：${error.message}`);console.error("[PixelRunner Hybrid]",error.message);}
  finally{draining=false;}
}
async function openWorkspace(){
  try{const native=await ensureAddon();const folder=await storage.localFileSystem.getPluginFolder();native.showWindow(folder.nativePath);status("正在打开 Windows 工作台…");}
  catch(error){status(error.message);try{await require("photoshop").app.showAlert(`像素起子桌面版无法打开：\n${error.message}\n\n请查看安装包中的使用说明。如提示资料读取失败，请保留原资料文件并联系支持。`);}catch(_){}throw error;}
}
entrypoints.setup({
  plugin:{
    create(){status("像素起子桌面版已加载，可从插件菜单打开工作台。");},
    destroy(){
      disposed=true;
      clearInterval(timer);
      timer=null;
      delete globalThis.__pixelrunnerOpenLocalPath;
      delete globalThis.__pixelrunnerLaunchUpdateInstaller;
      sockets?.dispose();
      network?.dispose();
      try{addon?.closeWindow();}catch(_){}
      // Trigger listener cleanup without returning a Photoshop host IPC Promise
      // that could stall UXP runtime teardown when Photoshop exits.
      void stopDocumentMonitor();
    }
  },
  commands:{openWorkspace}
});
