import test from "node:test";
import assert from "node:assert/strict";
import {createNativeFetch,TransportBlob,TransportFormData} from "../src/host/native-fetch.js";

test("native transport preserves Unicode, binary response and auth headers",async()=>{
  let payload;
  const network=createNativeFetch({startHttp(text){payload=JSON.parse(text);queueMicrotask(()=>network.receive({id:payload.id,result:{status:200,headers:[["content-type","application/json"]],bodyBase64:Buffer.from(JSON.stringify({text:"像素起子🎨"})).toString("base64")}}));},cancelHttp(){}});
  const response=await network.fetch("https://api.example.test/generate",{method:"POST",headers:{Authorization:"Bearer example"},body:JSON.stringify({prompt:"中文测试🎨"})});
  assert.equal(payload.headers.find(([name])=>name==="authorization")[1],"Bearer example");
  assert.deepEqual(JSON.parse(Buffer.from(payload.bodyBase64,"base64").toString()),{prompt:"中文测试🎨"});
  assert.deepEqual(await response.json(),{text:"像素起子🎨"});assert.equal(response.ok,true);
  assert.equal(new TextDecoder().decode(await response.arrayBuffer()),JSON.stringify({text:"像素起子🎨"}));
});
test("multipart uploads preserve image bytes and include a valid boundary",async()=>{
  let payload;
  const network=createNativeFetch({startHttp(text){payload=JSON.parse(text);queueMicrotask(()=>network.receive({id:payload.id,result:{status:201,headers:[],bodyBase64:""}}));},cancelHttp(){}});
  const form=new TransportFormData();form.append("token","上传参数");form.append("file",new TransportBlob([new Uint8Array([0,1,128,255])],{type:"image/png"}),"图像.png");
  await network.fetch("https://upload.example.test/",{method:"POST",body:form});
  const type=payload.headers.find(([name])=>name==="content-type")[1];const boundary=type.split("boundary=")[1];
  const bytes=Buffer.from(payload.bodyBase64,"base64");assert.ok(bytes.includes(Buffer.from([0,1,128,255])));assert.ok(bytes.includes(Buffer.from("上传参数")));assert.ok(bytes.includes(Buffer.from('filename="图像.png"')));assert.ok(bytes.toString().endsWith(`--${boundary}--\r\n`));
});
test("redirects discard authentication on a different origin and preserve it on same origin",async()=>{
  const requests=[];
  const network=createNativeFetch({startHttp(text){const p=JSON.parse(text);requests.push(p);queueMicrotask(()=>network.receive({id:p.id,result:requests.length<3?{status:302,headers:[["location",requests.length===1?"/next":"https://cdn.example.test/result"]],bodyBase64:""}:{status:200,headers:[],bodyBase64:""}}));},cancelHttp(){}});
  const response=await network.fetch("https://api.example.test/start",{headers:{authorization:"Bearer test","x-api-key":"secret"}});
  assert.ok(requests[1].headers.some(([name])=>name==="authorization"));assert.equal(requests[2].headers.some(([name])=>name==="authorization"||name==="x-api-key"),false);assert.equal(response.redirected,true);
});

test("result downloads follow a new CDN origin without changing the signed query",async()=>{
  const requests=[];
  const target="https://next-cdn.example.net/content?id=4&signature=a%2fb%2Bc+%252f";
  const network=createNativeFetch({
    startHttp(text){
      const payload=JSON.parse(text);
      requests.push(payload);
      const result=requests.length===1
        ? {status:307,headers:[["location",target]],bodyBase64:""}
        : {status:200,headers:[["content-type","application/octet-stream"]],bodyBase64:"iVBORw0KGgo="};
      queueMicrotask(()=>network.receive({id:payload.id,result}));
    },
    cancelHttp(){}
  });
  const response=await network.fetch("https://new-cdn.example.org/final?sig=original");
  assert.equal(requests[1].url,target);
  assert.deepEqual(requests[1].headers,[]);
  assert.equal(response.url,target);
  assert.equal(response.redirected,true);
  assert.equal(Buffer.from(await response.arrayBuffer()).toString("base64"),"iVBORw0KGgo=");
});
test("abort cancels native request and plugin disposal rejects pending work",async()=>{
  let payload,cancelled;
  const network=createNativeFetch({startHttp(text){payload=JSON.parse(text);},cancelHttp(id){cancelled=id;}});
  const controller=new AbortController();const pending=network.fetch("https://api.example.test/",{signal:controller.signal});controller.abort();await assert.rejects(pending,/cancelled/);assert.equal(cancelled,payload.id);
  const disposed=network.fetch("https://api.example.test/");network.dispose();await assert.rejects(disposed,/插件已关闭/);
});

test("only a confirmed pre-send failure switches to the helper and caches the successful origin",async()=>{
  const direct=[], helper=[];
  let notifications=0;
  const network=createNativeFetch({
    startHttp(text){
      const request=JSON.parse(text);direct.push(request);
      const reply=new URL(request.url).hostname==="blocked.example.test"
        ? {error:{message:"Send HTTP request failed (Windows 12029)",retryViaHelper:true}}
        : {result:{status:403,headers:[],bodyBase64:""}};
      queueMicrotask(()=>network.receive({id:request.id,...reply}));
    },
    startHelperHttp(text){
      const request=JSON.parse(text);helper.push(request);
      queueMicrotask(()=>network.receive({id:request.id,result:{status:200,headers:[],bodyBase64:""}}));
    },
    cancelHttp(){}
  },{onHelperUsed(){notifications++;}});
  const options={method:"POST",headers:{authorization:"Bearer test"},body:'{"prompt":"测试"}'};
  await network.fetch("https://blocked.example.test/submit",options);
  await network.fetch("https://blocked.example.test/status",options);
  const forbidden=await network.fetch("https://another.example.test/submit",options);
  assert.equal(forbidden.status,403);
  assert.equal(direct.length,2);
  assert.equal(helper.length,2);
  assert.equal(notifications,2);
  assert.equal(helper[0].bodyBase64,direct[0].bodyBase64);
  assert.deepEqual(helper[0].headers,direct[0].headers);
  assert.notEqual(helper[0].id,direct[0].id);
});

test("uncertain POST delivery and cancellation never replay the request through the helper",async()=>{
  const controller=new AbortController();
  const network=createNativeFetch({
    startHttp(text){
      const {id,url}=JSON.parse(text);
      queueMicrotask(()=>{
        if(url.endsWith("/cancel"))controller.abort();
        network.receive({id,error:{message:"Connection ended",responseUnknown:true}});
      });
    },
    startHelperHttp(){assert.fail("The POST may have been sent");},
    cancelHttp(){}
  });
  await assert.rejects(network.fetch("https://api.example.test/submit",{method:"POST"}),/请求可能已送达/);
  await assert.rejects(network.fetch("https://api.example.test/cancel",{method:"POST",signal:controller.signal}),/cancelled/);
});
test("preferHelper routes every request directly through the network helper without touching Photoshop direct HTTP",async()=>{
  const helperCalls=[];
  const network=createNativeFetch({
    startHttp(){assert.fail("Photoshop in-process HTTP must never be called when preferHelper is enabled");},
    startHelperHttp(text){
      const request=JSON.parse(text);helperCalls.push(request);
      queueMicrotask(()=>network.receive({id:request.id,result:{status:200,headers:[["content-type","application/json"]],bodyBase64:Buffer.from('{"ok":true}').toString("base64")}}));
    },
    cancelHttp(){}
  },{preferHelper:true});
  const first=await network.fetch("https://api.example.test/first",{method:"POST",body:"{}"});
  const second=await network.fetch("https://other.example.test/second");
  assert.deepEqual(await first.json(),{ok:true});
  assert.equal(second.status,200);
  assert.equal(helperCalls.length,2);
  assert.equal(helperCalls[0].connectTimeoutMs,undefined);
});

test("preferHelper with fallbackToDirect falls back to direct HTTP only when helper is unavailable",async()=>{
  const directCalls=[];
  const network=createNativeFetch({
    startHttp(text){
      const request=JSON.parse(text);directCalls.push(request);
      queueMicrotask(()=>network.receive({id:request.id,result:{status:200,headers:[["content-type","application/json"]],bodyBase64:Buffer.from('{"fallback":"direct"}').toString("base64")}}));
    },
    startHelperHttp(text){
      const request=JSON.parse(text);
      queueMicrotask(()=>network.receive({id:request.id,error:{message:"Helper failed to launch",helperUnavailable:true}}));
    },
    cancelHttp(){}
  },{preferHelper:true,fallbackToDirect:true});
  const response=await network.fetch("https://api.example.test/fallback",{method:"POST",body:"{}"});
  assert.deepEqual(await response.json(),{fallback:"direct"});
  assert.equal(directCalls.length,1);
});

test("host dispatcher does not mount a UXP webview, and manifest enables native addon",async()=>{
  const fs=await import("node:fs/promises");
  const manifest=JSON.parse(await fs.readFile(new URL("../plugin/manifest.json",import.meta.url),"utf8"));
  assert.equal(manifest.manifestVersion,6);assert.equal(manifest.requiredPermissions.enableAddon,true);assert.equal(manifest.requiredPermissions.webview,undefined);assert.equal(manifest.requiredPermissions.network,undefined);assert.equal(manifest.host.data.loadEvent,"startup");
  assert.equal(manifest.entrypoints.every((entry)=>entry.type==="command"),true);
  const html=await fs.readFile(new URL("../plugin/index.html",import.meta.url),"utf8");assert.equal(/<webview/i.test(html),false);
});
