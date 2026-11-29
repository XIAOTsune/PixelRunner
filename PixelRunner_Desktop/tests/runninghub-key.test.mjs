import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {fileURLToPath} from "node:url";
import vm from "node:vm";
import {build} from "esbuild";
import {validateRunningHubApiKey} from "../src/shared/runninghub-key.js";
import {adaptSettingsSource} from "../scripts/adapt-settings.mjs";

test("RunningHub Key validation distinguishes URLs from keys without exposing the value",()=>{
  for(const value of ["https://example.test/private-token", " HTTP://example.test/ ","www.example.test/key"]){
    assert.throws(()=>validateRunningHubApiKey(value),(error)=>/当前填入的是网址/.test(error.message)&&!error.message.includes("private-token"));
  }
  assert.throws(()=>validateRunningHubApiKey("Bearer test-key"),/去掉前面的 Bearer/);
  assert.throws(()=>validateRunningHubApiKey("test\u200b-key"),/不可见字符/);
  assert.equal(validateRunningHubApiKey(" example-test-key "),"example-test-key");
  assert.equal(validateRunningHubApiKey(""),"");
});

test("saving a URL in the shared settings form leaves the previous saved key intact",async()=>{
  const settingsFile=new URL("../../PixelRunner/src/webview/settings.js",import.meta.url);
  const validator=fileURLToPath(new URL("../src/shared/runninghub-key.js",import.meta.url));
  const original=await fs.readFile(settingsFile,"utf8");
  const adapted=adaptSettingsSource(original,validator).replace("modules.settings = {","modules.settings = { saveSettingsSnapshot,");
  const result=await build({stdin:{contents:adapted,resolveDir:fileURLToPath(new URL("../../PixelRunner/src/webview/",import.meta.url)),loader:"js"},bundle:true,write:false,format:"iife"});
  const storage=new Map([["rh_api_key","previous-valid-test-key"]]);
  const modules={runtime:{storageSetItem(key,value){storage.set(key,value);}},state:{normalizeSettings(){assert.fail("Invalid key reached settings mutation");}}};
  vm.runInNewContext(result.outputFiles[0].text,{window:{PixelRunnerModules:modules}});
  await assert.rejects(modules.settings.saveSettingsSnapshot({apiKey:"https://example.test/copied-link"}),/当前填入的是网址/);
  assert.equal(storage.get("rh_api_key"),"previous-valid-test-key");
  assert.equal(storage.size,1);
});

test("an existing URL saved as the Key returns an actionable host error before any network request",async()=>{
  const entry=fileURLToPath(new URL("../src/host/main.js",import.meta.url));
  const shared=fileURLToPath(new URL("../../PixelRunner/src/host/",import.meta.url));
  const result=await build({entryPoints:[entry],bundle:true,write:false,format:"iife",platform:"browser",external:["uxp","photoshop","pixelrunner-window.uxpaddon"],plugins:[{name:"test-photoshop-host",setup(builder){
    builder.onLoad({filter:/[\\/]host[\\/](main|photoshop)\.js$/},(args)=>{
      if(args.path===shared+"photoshop.js")return {contents:"",loader:"js"};
      if(args.path===shared+"main.js")return {contents:"export function handleBridgeRequest(){globalThis.delegated++;}",loader:"js"};
    });
  }}]});
  let entries,tick;const replies=[],requests=[JSON.stringify({id:"saved-key-check",method:"runninghub.fetchAccountStatus",args:[{apiKey:"https://example.test/copied-link",region:"cn"}]})];
  const addon={showWindow(){},postWindowMessage(text){replies.push(JSON.parse(text));},takeWindowMessages(){return JSON.stringify(requests.splice(0));},getWindowStatus(){return JSON.stringify({error:""});},startHttp(){assert.fail("Invalid saved key reached the network");},startHelperHttp(){assert.fail("Invalid saved key reached the network helper");},cancelHttp(){},openSocket(){},closeSocket(){},closeWindow(){},readUserData(){return '{"entries":{}}';},writeUserData(){return true;},readPhotoshopData(){return '{"found":false}';}};
  const context={delegated:0,document:{getElementById(){return null;}},console,setInterval(fn){tick=fn;return 1;},clearInterval(){},setTimeout,clearTimeout,require(name){
    if(name==="uxp")return {entrypoints:{setup(value){entries=value;}},storage:{localFileSystem:{async getPluginFolder(){return {nativePath:"C:\\test-plugin"};}}}};
    if(name==="pixelrunner-window.uxpaddon")return addon;
    if(name==="photoshop")return {app:{version:"26.0.0"}};
    throw new Error(`Unexpected module: ${name}`);
  }};
  context.window=context;vm.runInNewContext(result.outputFiles[0].text,context);
  try{
    await entries.commands.openWorkspace();tick();
    assert.equal(context.delegated,0);assert.equal(replies.length,1);
    assert.equal(replies[0].id,"saved-key-check");assert.match(replies[0].error.message,/当前填入的是网址/);
    assert.equal(JSON.stringify(replies).includes("copied-link"),false);
  }finally{entries.plugin.destroy();}
});
