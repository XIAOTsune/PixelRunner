import test from "node:test";
import assert from "node:assert/strict";
import {createNativeWebSocket} from "../src/host/native-websocket.js";

test("native progress sockets route events to the correct task and ignore late events",()=>{
  const opened=[],closed=[],events=[];
  const transport=createNativeWebSocket({openSocket(text){opened.push(JSON.parse(text));},closeSocket(id){closed.push(id);}});
  const first=new transport.WebSocket("wss://progress.example.test/first");
  const second=new transport.WebSocket("wss://progress.example.test/second");
  first.onopen=()=>events.push("open");first.onmessage=({data})=>events.push(JSON.parse(data));first.onclose=()=>events.push("close");
  second.onmessage=()=>assert.fail("Progress delivered to the wrong task");
  assert.equal(first.readyState,transport.WebSocket.CONNECTING);
  transport.receive({id:opened[0].id,event:"open"});
  assert.equal(first.readyState,transport.WebSocket.OPEN);
  transport.receive({id:opened[0].id,event:"message",data:JSON.stringify({step:"正在生成 🎨",progress:42})});
  transport.receive({id:opened[0].id,event:"close"});
  transport.receive({id:opened[0].id,event:"message",data:"late event"});
  assert.equal(first.readyState,transport.WebSocket.CLOSED);
  assert.deepEqual(events,["open",{step:"正在生成 🎨",progress:42},"close"]);
  transport.dispose();assert.deepEqual(closed,[opened[1].id]);assert.equal(second.readyState,transport.WebSocket.CLOSED);
});

test("native socket errors and explicit cancellation release task state",()=>{
  const opened=[],closed=[];
  const transport=createNativeWebSocket({openSocket(text){opened.push(JSON.parse(text));},closeSocket(id){closed.push(id);}});
  const socket=new transport.WebSocket("wss://progress.example.test/");let errors=0;
  socket.onerror=()=>errors++;
  transport.receive({id:opened[0].id,event:"error"});assert.equal(errors,1);
  socket.close();socket.close();transport.dispose();
  assert.deepEqual(closed,[opened[0].id]);assert.equal(socket.readyState,transport.WebSocket.CLOSED);
  assert.throws(()=>new (createNativeWebSocket({openSocket(){throw new Error("Native addon unavailable");}}).WebSocket)("wss://progress.example.test/"),/unavailable/);
});

test("native socket decodes binary preview frames into ArrayBuffer without relying on Buffer or atob",()=>{
  const opened=[],received=[];
  const transport=createNativeWebSocket({openSocket(text){opened.push(JSON.parse(text));},closeSocket(){}});
  const socket=new transport.WebSocket("ws://127.0.0.1:8188/ws?clientId=comfy-test");
  socket.onmessage=({data})=>received.push(data);
  const sample=Uint8Array.from([0,0,0,1,0,0,0,2,0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0xff,0xfe,0x80]);
  const encoded=Buffer.from(sample).toString("base64");
  const savedBuffer=globalThis.Buffer;
  const savedAtob=globalThis.atob;
  try{
    globalThis.Buffer=undefined;
    globalThis.atob=()=>{throw new Error("atob must not be used for binary frames");};
    transport.receive({id:opened[0].id,event:"open"});
    transport.receive({id:opened[0].id,event:"message",binary:true,data:encoded});
  }finally{
    globalThis.Buffer=savedBuffer;
    globalThis.atob=savedAtob;
  }
  assert.equal(received.length,1);
  assert.ok(received[0] instanceof ArrayBuffer,"binary WS frame delivered as ArrayBuffer");
  assert.deepEqual(new Uint8Array(received[0]),sample);
  transport.dispose();
});
