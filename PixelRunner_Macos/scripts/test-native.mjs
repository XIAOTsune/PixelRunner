import fs from "node:fs/promises";
import path from "node:path";
import http from "node:http";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {compile,root,requireMac} from "./build-native.mjs";
import {createLegacyFixture} from "../../PixelRunner_Desktop/scripts/legacy-fixture.mjs";
requireMac();
const binary=path.join(root,".build/native-harness");
await compile(["native/harness.mm","native/window.mm","native/network.mm","native/user-data.mm","native/legacy-storage.cpp"],binary,{defines:["PIXELRUNNER_NATIVE_TEST"]});
function run(args,input){return new Promise((resolve,reject)=>{const child=spawn(binary,args,{cwd:root,stdio:["pipe","pipe","pipe"]});let out="",err="";child.stdout.setEncoding("utf8");child.stderr.setEncoding("utf8");child.stdout.on("data",chunk=>out+=chunk);child.stderr.on("data",chunk=>err+=chunk);const timer=setTimeout(()=>{child.kill();reject(new Error("Native test timed out"));},30000);child.on("error",reject);child.on("exit",code=>{clearTimeout(timer);code===0?resolve(out.trim()):reject(new Error(err||`Native exit ${code}`));});child.stdin.end(input?input+"\n":"");});}
console.log(await run(["codec"]));
const testData=await fs.mkdtemp(path.join(root,".build/user-data-test-"));assert.equal(JSON.parse(await run(["data-read",testData])).exists,false);
const entries={rh_api_key:"native-private-test-key",rh_ai_apps_v2:'[{"id":"测试应用 🎨"}]'};
await run(["data-write",testData],JSON.stringify({entries}));assert.deepEqual(JSON.parse(await run(["data-read",testData])).entries,entries);
assert.equal((await fs.readFile(path.join(testData,"data.v1.dat"))).includes(Buffer.from(entries.rh_api_key)),false);
await run(["data-write",testData],JSON.stringify({entries:{rh_prompt_templates:"[]"}}));
await fs.writeFile(path.join(testData,"data.v1.dat"),"corrupt-test");assert.equal(JSON.parse(await run(["data-read",testData])).recovered,true);
console.log("Keychain encryption, restart and backup recovery passed (isolated test Keychain item retained)");
const legacyRoot=await fs.mkdtemp(path.join(root,".build/legacy-test-")),fixture=await createLegacyFixture(legacyRoot);
const original=JSON.parse(await run(["legacy-read",legacyRoot]));assert.deepEqual(original.entries,fixture.expected);console.log("Original PS data parser passed");
const server=http.createServer((request,response)=>{const chunks=[];request.on("data",chunk=>chunks.push(chunk));request.on("end",()=>{assert.equal(request.headers.authorization,"Bearer native-test");assert.deepEqual([...Buffer.concat(chunks)],[0,1,128,255]);response.setHeader("Content-Type","application/json");response.end(JSON.stringify({text:"macOS 原生联网 🎨"}));});});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
try{
  const output=JSON.parse(await run(["http"],JSON.stringify({id:"http-test",url:`http://127.0.0.1:${server.address().port}/`,method:"POST",headers:[["Authorization","Bearer native-test"]],bodyBase64:Buffer.from([0,1,128,255]).toString("base64"),timeoutMs:10000})));
  assert.equal(output.error,undefined);assert.equal(output.result.status,200);assert.equal(JSON.parse(Buffer.from(output.result.bodyBase64,"base64")).text,"macOS 原生联网 🎨");console.log("NSURLSession binary POST and Unicode response passed");
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
const ws=http.createServer(),sockets=new Set();
ws.on("upgrade",(request,socket)=>{sockets.add(socket);socket.on("error",()=>{});const accept=createHash("sha1").update(request.headers["sec-websocket-key"]+"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");socket.write(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);const text=Buffer.from('步骤 🎨');socket.write(Buffer.concat([Buffer.from([129,text.length]),text]));socket.write(Buffer.from([136,2,3,232]));});
await new Promise(resolve=>ws.listen(0,"127.0.0.1",resolve));
try{const events=(await run(["websocket",`ws://127.0.0.1:${ws.address().port}/`])).split(/\n/).map(line=>JSON.parse(line));assert.deepEqual(events.map(event=>event.event),["open","message","close"]);assert.equal(events[1].data,"步骤 🎨");console.log("NSURLSession WebSocket progress passed");}finally{for(const socket of sockets)socket.destroy();await new Promise(resolve=>ws.close(resolve));}
const windowFixture=path.join(root,".build/window-fixture");await fs.mkdir(windowFixture,{recursive:true});await fs.writeFile(path.join(windowFixture,"manifest.json"),"{}");
await fs.writeFile(path.join(windowFixture,"app.html"),'<!doctype html><meta charset="utf-8"><script>window.PixelRunnerNativeReceive=payload=>{const message=JSON.parse(payload);if(message.id==="window-ping")webkit.messageHandlers.pixelrunner.postMessage(JSON.stringify({type:"pixelrunner.test.ready",method:"test.ready"}));};webkit.messageHandlers.pixelrunner.postMessage(JSON.stringify({type:"pixelrunner.native.ready"}));webkit.messageHandlers.pixelrunner.postMessage(JSON.stringify({id:"window-ping",method:"test.ping"}));</script>');
console.log(await run(["window",windowFixture]));console.log(await run(["workspace",path.join(root,"out/plugin")]));
