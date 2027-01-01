import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import vm from "node:vm";
import {build} from "esbuild";
import {version,displayVersion} from "../scripts/version.mjs";
import {createNativeFetch} from "../src/host/native-fetch.js";
import {requireMac} from "../scripts/build-native.mjs";

test("macOS native fetch preserves API credentials and Unicode across its native envelope",async()=>{
  let sent;const transport=createNativeFetch({startHttp(text){sent=JSON.parse(text);queueMicrotask(()=>transport.receive({id:sent.id,result:{status:200,headers:[["content-type","application/json"]],bodyBase64:Buffer.from('{"message":"Mac 原生 🎨"}').toString("base64")}}));},cancelHttp(){}});
  const response=await transport.fetch("https://api.example.test/",{method:"POST",headers:{Authorization:"Bearer native-test"},body:JSON.stringify({prompt:"macOS 测试"})});
  assert.deepEqual(JSON.parse(Buffer.from(sent.bodyBase64,"base64")),{prompt:"macOS 测试"});assert.ok(sent.headers.some(([name,value])=>name==="authorization"&&value==="Bearer native-test"));assert.equal((await response.json()).message,"Mac 原生 🎨");
});
test("macOS manifest enables native addon without UXP network or embedded webview permissions",async()=>{
  const manifest=JSON.parse(await fs.readFile(new URL("../plugin/manifest.json",import.meta.url),"utf8"));
  assert.equal(manifest.id,"com.tsune.pixelrunner.desktop.hybrid.macos");assert.equal(manifest.version,version);assert.equal(displayVersion,`${version}d`);
  assert.equal(manifest.requiredPermissions.enableAddon,true);assert.equal(manifest.requiredPermissions.network,undefined);assert.equal(manifest.requiredPermissions.webview,undefined);
  assert.equal(manifest.host.data.loadEvent,"startup");
});
test("WKWebView bridge routes messages and native window state only from the local scheme",async()=>{
  const code=await fs.readFile(new URL("../src/renderer/native-bridge.js",import.meta.url),"utf8");
  const requests=[],events=[],listeners={};const pin={attributes:{},setAttribute(name,value){this.attributes[name]=value;}};
  const document={getElementById(id){return id==="nativePin"?pin:null;},body:{classList:{toggle(){}}},addEventListener(name,handler){listeners[name]=handler;},querySelector(){return null;},querySelectorAll(){return [];}};
  const window={location:{protocol:"pixelrunner:",hostname:"local"},webkit:{messageHandlers:{pixelrunner:{postMessage(value){requests.push(JSON.parse(value));}}}},dispatchEvent(event){events.push(event.data);}};
  vm.runInNewContext(code,{window,document,MessageEvent:class{constructor(type,options){this.type=type;this.data=options.data;}}});
  window.uxpHost.postMessage({id:"bridge-test",method:"host.ping"});assert.equal(requests.at(-1).method,"host.ping");
  window.PixelRunnerNativeReceive(JSON.stringify({id:"bridge-test",result:{ok:true}}));assert.equal(events[0].result.ok,true);
  window.PixelRunnerNativeReceive(JSON.stringify({type:"pixelrunner.window.state",topmost:false,maximized:false}));assert.equal(pin.attributes["aria-pressed"],"false");
  assert.throws(()=>vm.runInNewContext(code,{window:{...window,location:{protocol:"https:",hostname:"untrusted.test"}},document}),/请从 Photoshop/);
});
test("native build explicitly requires Apple SDK instead of emitting a placeholder binary",()=>{
  if(process.platform!=="darwin")assert.throws(()=>requireMac(),/必须在 Mac/);
});
test("macOS workspace build CSP permits WebAssembly for offline face alignment without enabling JS eval",async()=>{
  const page=await fs.readFile(new URL("../../PixelRunner/app.html",import.meta.url),"utf8");
  assert.equal(page.match(/Content-Security-Policy/g)?.length, 1);
  assert.match(page,/script-src 'self' 'wasm-unsafe-eval'/);
  assert.doesNotMatch(page,/script-src[^;]*'unsafe-eval'/);
});
test("macOS native window uses dynamiclib-safe _NSGetEnviron, bounded resize tracking, and isolated posix_spawn",async()=>{
  const windowMm=await fs.readFile(new URL("../native/window.mm",import.meta.url),"utf8");
  assert.doesNotMatch(windowMm,/extern\s+char\s*\*\*\s*environ/);
  assert.match(windowMm,/#include\s+<crt_externs\.h>/);
  assert.match(windowMm,/\*_NSGetEnviron\(\)/);
  assert.match(windowMm,/pressedMouseButtons/);
  assert.doesNotMatch(windowMm,/NSDate\.distantFuture/);
  assert.match(windowMm,/posix_spawn_file_actions_init/);
  assert.match(windowMm,/POSIX_SPAWN_CLOEXEC_DEFAULT/);
});
test("macOS native addon never uses dispatch_sync and guards async main-queue teardown",async()=>{
  const nativeDir=fileURLToPath(new URL("../native/",import.meta.url));
  const files=(await fs.readdir(nativeDir)).filter(name=>/\.(?:mm|cpp|h)$/.test(name));
  for(const name of files){
    const source=await fs.readFile(path.join(nativeDir,name),"utf8");
    assert.doesNotMatch(source,/\bdispatch_sync(?:_f)?\s*\(/,`${name} must not call dispatch_sync (deadlocks Photoshop quit)`);
  }
  const windowMm=await fs.readFile(path.join(nativeDir,"window.mm"),"utf8");
  assert.match(windowMm,/dispatch_async\s*\(\s*dispatch_get_main_queue\s*\(\s*\)/);
  assert.match(windowMm,/runtimeGeneration/);
  assert.match(windowMm,/outputMutex/);
  assert.match(windowMm,/NSApplicationWillTerminateNotification/);
});
test("macOS host plugin.destroy returns synchronously even if Photoshop removeNotificationListener never settles",async()=>{
  const {outputFiles:[host]}=await build({
    entryPoints:[fileURLToPath(new URL("../src/host/main.js",import.meta.url))],
    bundle:true,write:false,format:"iife",
    external:["photoshop","uxp","pixelrunner-window.uxpaddon"]
  });
  let entries,tick,closeCalls=0,removeCalls=0;
  const messages=[];
  const addon={
    showWindow(){},
    closeWindow(){closeCalls++;return true;},
    postWindowMessage(){return true;},
    takeWindowMessages(){return JSON.stringify(messages.splice(0).map(item=>JSON.stringify(item)));},
    getWindowStatus(){return JSON.stringify({open:true,ready:true,visible:true,error:""});},
    startHttp(){},startHelperHttp(){},cancelHttp(){},
    openSocket(){},closeSocket(){},
    readUserData(){return '{"entries":{}}';},
    writeUserData(){return true;},
    readPhotoshopData(){return '{"found":false}';}
  };
  const photoshop={
    app:{version:"26.0.0",activeDocument:{id:1,title:"Doc",width:100,height:100}},
    action:{
      addNotificationListener(){return Promise.resolve();},
      removeNotificationListener(){removeCalls++;return new Promise(()=>{});}
    }
  };
  const context={
    console,URL,atob,btoa,setTimeout,clearTimeout,
    document:{getElementById(){return null;},addEventListener(){}},
    setInterval(callback){tick=callback;return 1;},
    clearInterval(){},
    require(name){
      if(name==="uxp")return {
        entrypoints:{setup(value){entries=value;}},
        storage:{localFileSystem:{async getPluginFolder(){return {nativePath:"test-plugin"};}}}
      };
      if(name==="photoshop")return photoshop;
      if(name==="pixelrunner-window.uxpaddon")return addon;
      throw new Error(`Unexpected module: ${name}`);
    }
  };
  context.window=context;
  vm.runInNewContext(host.text,context);
  await entries.commands.openWorkspace();
  messages.push({type:"pixelrunner.webview.ready"});
  tick();
  await new Promise(resolve=>setImmediate(resolve));
  const result=entries.plugin.destroy();
  assert.equal(result,undefined,"macOS plugin.destroy must return synchronously without awaiting host IPC");
  assert.equal(closeCalls,1);
  assert.equal(removeCalls,1);
});
