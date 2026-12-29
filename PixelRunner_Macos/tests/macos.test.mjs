import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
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
