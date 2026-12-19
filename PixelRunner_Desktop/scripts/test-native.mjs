import fs from "node:fs/promises";
import path from "node:path";
import {spawn} from "node:child_process";
import http from "node:http";
import net from "node:net";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {compile} from "./build-native.mjs";
import {createNativeFetch} from "../src/host/native-fetch.js";
import {fetchRunningHubAccountStatus} from "../../PixelRunner/src/host/runninghub.js";
import assert from "node:assert/strict";
import {createLegacyFixture} from "./legacy-fixture.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const output=path.join(root,".build");await fs.mkdir(output,{recursive:true});
const executable=path.join(output,"native-harness.exe");
await compile(["native/harness.cpp","native/window.cpp","native/network.cpp","native/network-http.cpp","native/websocket.cpp","native/user-data.cpp","native/legacy-storage.cpp","-DPIXELRUNNER_NATIVE_TEST","-O1","-o",executable]);
await fs.copyFile(path.join(root,"out/plugin/win/x64/PixelRunnerNetworkHelper.exe"),path.join(output,"PixelRunnerNetworkHelper.exe"));
async function run(args,program=executable,input){
  return new Promise((resolve,reject)=>{let stdout="",stderr="";const child=spawn(program,args,{cwd:root,windowsHide:true});const timer=setTimeout(()=>{child.kill();reject(new Error("Native test timeout"));},30000);child.stdout.setEncoding("utf8");child.stderr.setEncoding("utf8");child.stdout.on("data",(chunk)=>{stdout+=chunk;});child.stderr.on("data",(chunk)=>{stderr+=chunk;});child.on("error",reject);child.on("exit",(code)=>{clearTimeout(timer);if(code!==0)reject(new Error(stderr||stdout||`Native test exit ${code}`));else resolve(stdout);});child.stdin.end(input?input+"\n":"");});
}
const abiExecutable=path.join(output,"abi-harness.exe");
await compile(["native/abi-harness.cpp","-O1","-o",abiExecutable]);
console.log((await run([path.join(root,"out/plugin/win/x64/pixelrunner-window.uxpaddon")],abiExecutable)).trim());
console.log((await run(["codec"])).trim());
const dataRoot=await fs.mkdtemp(path.join(output,"user-data-test-"));
try {
  assert.equal(JSON.parse(await run(["data-read",dataRoot])).exists,false);
  const savedData={rh_api_key:"private-native-test-key",rh_ai_apps_v2:'[{"id":"自定义应用"}]'};
  await run(["data-write",dataRoot],executable,JSON.stringify({entries:savedData}));
  assert.deepEqual(JSON.parse(await run(["data-read",dataRoot])).entries,savedData);
  assert.equal((await fs.readFile(path.join(dataRoot,"data.v1.dat"))).includes(Buffer.from(savedData.rh_api_key)),false);
  await run(["data-write",dataRoot],executable,JSON.stringify({entries:{rh_prompt_templates:'[{"id":"new-prompt"}]'}}));
  await assert.rejects(run(["data-write",dataRoot],executable,JSON.stringify({entries:{rh_api_key:12}})));
  assert.equal(JSON.parse(await run(["data-read",dataRoot])).entries.rh_api_key,savedData.rh_api_key);
  await fs.writeFile(path.join(dataRoot,"data.v1.dat"),"incomplete write");
  assert.equal(JSON.parse(await run(["data-read",dataRoot])).recovered,true);
  assert.deepEqual(JSON.parse(await run(["data-read",dataRoot])).entries,savedData);
  await run(["data-write",dataRoot],executable,JSON.stringify({entries:{rh_prompt_templates:"[]"}}));
  assert.equal(JSON.parse(await run(["data-read",dataRoot])).recovered,false);
  console.log("encrypted user data, process restart, failed write and backup recovery passed");
} finally {
  await fs.rm(dataRoot, {recursive:true, force:true});
}
const legacyRoot=await fs.mkdtemp(path.join(output,"legacy-test-"));
try {
  const legacyFixture=await createLegacyFixture(legacyRoot);
  const imported=JSON.parse(await run(["legacy-read",legacyRoot]));
  assert.deepEqual(Object.keys(imported.entries).sort(),Object.keys(legacyFixture.expected).sort());
  for(const [key,value]of Object.entries(legacyFixture.expected))assert.equal(createHash("sha256").update(imported.entries[key]).digest("hex"),createHash("sha256").update(value).digest("hex"),`Imported data mismatch: ${key}`);
  const originalBytes=await fs.readFile(path.join(legacyFixture.directory,"000001.ldb"));originalBytes[3]^=1;await fs.writeFile(path.join(legacyFixture.directory,"000001.ldb"),originalBytes);
  await assert.rejects(run(["legacy-read",legacyRoot]));
  console.log("original PS data import: Snappy table, fragmented log, deletion, manifest and checksum passed");
} finally {
  await fs.rm(legacyRoot, {recursive:true, force:true});
}
const server=http.createServer((request,response)=>{const chunks=[];request.on("data",(chunk)=>chunks.push(chunk));request.on("end",()=>{const bytes=Buffer.concat(chunks);if(request.method!=="POST"||request.headers.authorization!=="Bearer native-test"||!bytes.equals(Buffer.from([0,1,128,255]))){response.writeHead(400);response.end("invalid");return;}response.setHeader("Content-Type","application/json");response.end(JSON.stringify({text:"原生网络验证 🎨"}));});});
await new Promise((resolve)=>server.listen(0,"127.0.0.1",resolve));
try{
  const url=`http://127.0.0.1:${server.address().port}/`;
  const raw=await run(["http",url]);const response=JSON.parse(raw.trim());if(response.error)throw new Error(response.error.message);if(response.result.status!==200||JSON.parse(Buffer.from(response.result.bodyBase64,"base64").toString()).text!=="原生网络验证 🎨")throw new Error("Native HTTP response mismatch");console.log("native WinHTTP passed");
  if(process.argv[2])console.log((await run([path.resolve(process.argv[2]),url],abiExecutable)).trim());
}finally{server.closeAllConnections();await new Promise((resolve)=>server.close(resolve));}
const accountKey="native-account-test-key",accountRequests=[];
const accountServer=http.createServer((request,response)=>{const chunks=[];request.on("data",(chunk)=>chunks.push(chunk));request.on("end",()=>{
  const body=JSON.parse(Buffer.concat(chunks).toString());accountRequests.push({url:request.url,authorization:request.headers.authorization,body});
  response.setHeader("Content-Type","application/json");
  response.end(JSON.stringify(body.apikey===accountKey?{code:0,data:{remainMoney:"12.50",remainPoint:40,currentTaskCounts:0}}:{code:806,msg:"APIKEY_USER_NOT_FOUND",data:null}));
});});
await new Promise((resolve)=>accountServer.listen(0,"127.0.0.1",resolve));
const savedFetch=globalThis.fetch;
const accountTransport=createNativeFetch({startHttp(text){const input=JSON.parse(text);input.url=`http://127.0.0.1:${accountServer.address().port}/uc/openapi/accountStatus`;void run(["http-json",input.url],executable,JSON.stringify(input)).then((raw)=>accountTransport.receive(JSON.parse(raw)),(error)=>accountTransport.receive({id:input.id,error:{message:error.message}}));},cancelHttp(){}});
globalThis.fetch=accountTransport.fetch;
try{
  const account=await fetchRunningHubAccountStatus([{apiKey:accountKey,region:"cn"}]);
  if(!account.ok||account.balance!=="12.50"||account.points!==40)throw new Error("RunningHub balance bridge mismatch");
  if(accountRequests[0].authorization!==`Bearer ${accountKey}`||accountRequests[0].body.apikey!==accountKey)throw new Error("RunningHub credentials changed in native transport");
  let rejected=false;try{await fetchRunningHubAccountStatus([{apiKey:"unknown-test-key",region:"cn"}]);}catch(error){if(error.errorCode!==806)throw error;rejected=true;}
  if(!rejected)throw new Error("RunningHub account rejection was lost");
  console.log("RunningHub balance, native JSON POST, authorization and account rejection passed");
}finally{globalThis.fetch=savedFetch;accountTransport.dispose();accountServer.closeAllConnections();await new Promise((resolve)=>accountServer.close(resolve));}
const refused=net.createServer();
await new Promise(resolve=>refused.listen(0,"127.0.0.1",resolve));
const refusedUrl=`http://127.0.0.1:${refused.address().port}`;
await new Promise(resolve=>refused.close(resolve));
const media=Buffer.alloc(160*1024,0x8a);
const cloudCalls=[];
let markCancelled;
const cancelledByHelper=new Promise(resolve=>{markCancelled=resolve;});
const fallbackServer=http.createServer((request,response)=>{
  const chunks=[];
  request.on("data",chunk=>chunks.push(chunk));
  request.on("end",()=>{
    const body=Buffer.concat(chunks);
    cloudCalls.push({path:request.url,method:request.method,auth:request.headers.authorization,body});
    if(request.url==="/broken"){
      response.writeHead(200,{"Content-Length":5000});response.write("partial");
      return;
    }
    if(request.url==="/cancel"){
      response.on("close",markCancelled);
      return;
    }
    response.setHeader("Content-Type","application/json");
    response.end(JSON.stringify(request.url==="/upload"?{file:"asset"}:request.url==="/submit"?{taskId:"123"}:{status:"SUCCESS"}));
  });
});
await new Promise(resolve=>fallbackServer.listen(0,"127.0.0.1",resolve));
const cloudUrl=`http://127.0.0.1:${fallbackServer.address().port}`;
const downloadServer=http.createServer((request,response)=>{
  cloudCalls.push({path:request.url,method:request.method});
  response.end(media);
});
await new Promise(resolve=>downloadServer.listen(0,"127.0.0.1",resolve));
const downloadUrl=`http://127.0.0.1:${downloadServer.address().port}/asset.png`;
const attempted=[];
function runNativeRequest(mode,text,rewrite){
  const input=JSON.parse(text);
  attempted.push([mode,new URL(input.url).pathname]);
  if(rewrite)input.url=rewrite;
  void run([mode,input.url],executable,JSON.stringify(input)).then(
    raw=>fallbackTransport.receive(JSON.parse(raw)),
    error=>fallbackTransport.receive({id:input.id,error:{message:error.message}})
  );
}
const fallbackTransport=createNativeFetch({
  startHttp(text){
    runNativeRequest("http-json",text,JSON.parse(text).url.endsWith("/broken")?"":refusedUrl);
  },
  startHelperHttp(text){runNativeRequest("http-helper-json",text);},cancelHttp(){}
},{defaultTimeoutMs:8000});
try {
  const upload=await fallbackTransport.fetch(cloudUrl+"/upload",{method:"POST",body:media});
  assert.deepEqual(await upload.json(),{file:"asset"});
  const submission=await fallbackTransport.fetch(cloudUrl+"/submit",{method:"POST",headers:{Authorization:"Bearer native-job"},body:'{"file":"asset"}'});
  assert.deepEqual(await submission.json(),{taskId:"123"});
  const status=await fallbackTransport.fetch(cloudUrl+"/status",{method:"POST",body:'{"taskId":"123"}'});
  assert.deepEqual(await status.json(),{status:"SUCCESS"});
  const result=await fallbackTransport.fetch(downloadUrl);
  assert.deepEqual(Buffer.from(await result.arrayBuffer()),media);
  assert.deepEqual(cloudCalls.map(call=>call.path),["/upload","/submit","/status","/asset.png"]);
  assert.deepEqual(cloudCalls[0].body,media);
  assert.equal(cloudCalls[1].auth,"Bearer native-job");
  assert.deepEqual(attempted,[
    ["http-json","/upload"],["http-helper-json","/upload"],["http-helper-json","/submit"],
    ["http-helper-json","/status"],["http-json","/asset.png"],["http-helper-json","/asset.png"]
  ]);

  const broken=JSON.parse(await run(["http-json",cloudUrl+"/broken"],executable,JSON.stringify({
    id:"test-broken",url:cloudUrl+"/broken",method:"POST",timeoutMs:1000
  })));
  assert.equal(broken.error.responseUnknown,true);
  assert.equal(broken.error.retryViaHelper,false);
  assert.equal(cloudCalls.filter(call=>call.path==="/broken").length,1);
  const cancelled=JSON.parse(await run(["http-helper-cancel",cloudUrl+"/cancel"],executable,JSON.stringify({
    id:"test-helper-cancel",url:cloudUrl+"/cancel",method:"GET",timeoutMs:10000
  })));
  assert.ok(cancelled.error);
  let cancelTimer;
  try {
    await Promise.race([cancelledByHelper,new Promise((_,reject)=>{cancelTimer=setTimeout(()=>reject(new Error("Helper kept the HTTP connection open")),3000);})]);
  } finally { clearTimeout(cancelTimer); }
  console.log("Independent WinHTTP helper: pre-send fallback, upload, submit, status, download, ambiguous delivery and cancellation passed");
}finally{
  fallbackTransport.dispose();
  for(const server of [fallbackServer,downloadServer]){
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
}
const progress=JSON.stringify({message:"原生步骤进度 🎨",progress:42});
const binaryPreview=Buffer.from([0,0,0,1,0,0,0,2,0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3,4]);
const websocketServer=http.createServer((_request,response)=>{response.writeHead(400);response.end();});
const connected=new Set();
function frame(opcode,bytes,final=true){return Buffer.concat([Buffer.from([(final?128:0)|opcode,bytes.length]),bytes]);}
websocketServer.on("upgrade",(request,socket)=>{
  connected.add(socket);socket.on("close",()=>connected.delete(socket));socket.on("error",()=>{});
  if(request.url==="/reject"){socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");return;}
  const accept=createHash("sha1").update(request.headers["sec-websocket-key"]+"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  if(request.url==="/binary"){
    // Split a ComfyUI binary preview frame across fragments to exercise native binary reassembly.
    socket.write(frame(2,binaryPreview.subarray(0,10),false));
    socket.write(frame(0,binaryPreview.subarray(10)));
    socket.write(frame(8,Buffer.from([3,232])));
    return;
  }
  const bytes=Buffer.from(progress),split=14;
  // Split a UTF-8 character across frames to exercise native reassembly.
  socket.write(frame(1,bytes.subarray(0,split),false));socket.write(frame(0,bytes.subarray(split)));
  if(request.url==="/progress")socket.write(frame(8,Buffer.from([3,232])));
});
await new Promise((resolve)=>websocketServer.listen(0,"127.0.0.1",resolve));
try{
  for(const [mode,endpoint]of [["websocket","progress"],["websocket","binary"],["websocket-cancel","cancel"],["websocket-stop","stop"],["websocket","reject"]]){
    const raw=await run([mode,`ws://127.0.0.1:${websocketServer.address().port}/${endpoint}`]);
    const events=raw.trim().split(/\r?\n/).map((line)=>JSON.parse(line));
    const expected=endpoint==="reject"?["error","close"]:["open","message","close"];
    if(JSON.stringify(events.map((event)=>event.event))!==JSON.stringify(expected))throw new Error(`WebSocket ${endpoint} event mismatch: ${raw}`);
    if(endpoint==="binary"){
      if(events[1].binary!==true)throw new Error(`Native WebSocket binary flag missing: ${raw}`);
      if(!Buffer.from(events[1].data,"base64").equals(binaryPreview))throw new Error("Native WebSocket binary frame payload mismatch");
    } else if(endpoint!=="reject"&&events[1].data!==progress)throw new Error("Native WebSocket Unicode message mismatch");
  }
  console.log("native WebSocket text + binary receive, reject, cancel and shutdown passed");
}finally{for(const socket of connected)socket.destroy();await new Promise((resolve)=>websocketServer.close(resolve));}
const packagedHtml=await fs.readFile(path.join(root,"out/plugin/app.html"),"utf8");
const cspMatch=packagedHtml.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/);
assert.ok(cspMatch&&cspMatch[0].includes("script-src 'self' 'wasm-unsafe-eval'")&&!cspMatch[0].includes("'unsafe-eval'"),"Desktop CSP must allow WebAssembly without enabling JS eval");
const fixture=path.join(output,"window-fixture");await fs.mkdir(path.join(fixture,"win/x64"),{recursive:true});
await fs.writeFile(path.join(fixture,"manifest.json"),"{}");
await fs.copyFile(path.join(root,".tools/webview2/build/native/x64/WebView2Loader.dll"),path.join(fixture,"win/x64/WebView2Loader.dll"));
await fs.mkdir(path.join(fixture,"dist"),{recursive:true});await fs.copyFile(path.join(root,"out/plugin/dist/native-bridge.js"),path.join(fixture,"dist/native-bridge.js"));
await fs.writeFile(path.join(fixture,"dist/smoke.js"),`const host=window.chrome.webview;let state,pong=false;
host.addEventListener("message",event=>{const message=JSON.parse(event.data);if(message.type==="pixelrunner.window.state")state=message;if(message.result?.runtime==="native-test")pong=true;});
const waitFor=(check,label)=>new Promise((resolve,reject)=>{const deadline=Date.now()+5000;const timer=setInterval(()=>{if(check()){clearInterval(timer);resolve();}else if(Date.now()>deadline){clearInterval(timer);reject(new Error("Window control state mismatch: "+label+" "+JSON.stringify(state)+" pong="+pong+" pin="+document.getElementById("nativePin").getAttribute("aria-pressed")));}},20);});
document.addEventListener("DOMContentLoaded",async()=>{try{
await WebAssembly.instantiate(new Uint8Array([0,97,115,109,1,0,0,0]));
let evalBlocked=false;try{eval("1+1");}catch(_){evalBlocked=true;}if(!evalBlocked)throw new Error("CSP unexpectedly allowed JS eval");
host.postMessage(JSON.stringify({type:"pixelrunner.window.state.request"}));host.postMessage(JSON.stringify({id:"smoke-window",method:"test.ping"}));await waitFor(()=>pong&&state?.topmost,"initial");
document.getElementById("nativePin").click();await waitFor(()=>state.topmost===false&&document.getElementById("nativePin").getAttribute("aria-pressed")==="false","unpin");
document.getElementById("nativeMaximize").click();await waitFor(()=>state.maximized===true,"maximize");
document.getElementById("nativeMaximize").click();await waitFor(()=>state.maximized===false,"restore");
document.getElementById("nativePin").click();await waitFor(()=>state.topmost===true,"pin");
host.postMessage(JSON.stringify({type:"pixelrunner.test.ready",method:"test.ready"}));
}catch(error){host.postMessage(JSON.stringify({id:"control-error",method:"test.error",args:[error.message]}));}});`);
await fs.writeFile(path.join(fixture,"app.html"),`<!DOCTYPE html><meta charset="utf-8">${cspMatch[0]}<title>PixelRunner native smoke</title><header class="native-header"><button id="nativePin" aria-pressed="true">pin</button><button id="nativeMaximize">maximize</button><button id="nativeMinimize">minimize</button><button id="nativeClose">close</button></header><script src="dist/native-bridge.js"></script><script src="dist/smoke.js"></script>`);
console.log((await run(["window",fixture])).trim());
console.log((await run(["workspace",path.join(root,"out/plugin")])).trim());
