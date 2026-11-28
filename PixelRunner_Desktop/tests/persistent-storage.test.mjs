import test from "node:test";
import assert from "node:assert/strict";
import {createDesktopStorage,mergeOriginalEntries} from "../src/host/persistent-storage.js";
function fixture(initial={},source={found:false}){
  let entries={...initial},readOriginal=0;
  return {get entries(){return entries;},get readOriginal(){return readOriginal;},addon:{readUserData(){return JSON.stringify({entries});},writeUserData(text){const update=JSON.parse(text);for(const [key,value]of Object.entries(update.entries))if(!update.onlyMissing||!(key in entries))entries[key]=value;return true;},readPhotoshopData(){readOriginal++;return JSON.stringify(source);}}};
}
function legacyStorage(entries){return {length:Object.keys(entries).length,key(index){return Object.keys(entries)[index];},getItem(key){return entries[key]??null;},setItem(key,value){entries[key]=value;}};}
test("desktop data survives a new plugin instance with no UXP local storage",()=>{
  const data=fixture(),old={rh_api_key:"native-test-api",rh_ai_apps_v2:'[{"id":"saved-app"}]',"pixelrunner.license.installationId.v1":"test-installation"};
  const first=createDesktopStorage(data.addon,{legacy:legacyStorage(old)});
  first.setItem("rh_prompt_templates",'[{"id":"saved-prompt"}]');
  const reinstalled=createDesktopStorage(data.addon);
  assert.equal(reinstalled.getItem("rh_api_key"),"native-test-api");
  assert.equal(reinstalled.getItem("rh_ai_apps_v2"),old.rh_ai_apps_v2);
  assert.equal(reinstalled.getItem("rh_prompt_templates"),'[{"id":"saved-prompt"}]');
  assert.equal(reinstalled.getItem("pixelrunner.license.installationId.v1"),"test-installation");
});
test("original PS data imports once and merges apps, prompts and API profiles",()=>{
  const original={rh_api_key:"original-test-key",rh_ai_apps_v2:JSON.stringify([{id:"same",name:"original"},{id:"ps-app",name:"原版应用"}]),rh_prompt_templates:'[{"id":"ps-prompt"}]',"pixelrunner.runninghub.apiProfiles.v1":JSON.stringify({activeApiProfileId:"collision",profiles:[{id:"collision",region:"global",apiKey:"original-test-key"}]}),"pixelrunner.license.activation.v1":"do-not-copy"};
  const current={rh_api_key:"desktop-test-key",rh_ai_apps_v2:'[{"id":"same","name":"desktop edit"}]',"pixelrunner.runninghub.apiProfiles.v1":JSON.stringify({activeApiProfileId:"collision",profiles:[{id:"collision",region:"cn",apiKey:"desktop-test-key"}]})};
  const data=fixture(current,{found:true,source:"Photoshop 26",entries:original});
  const first=createDesktopStorage(data.addon);
  assert.deepEqual(JSON.parse(first.getItem("rh_ai_apps_v2")),[{id:"same",name:"desktop edit"},{id:"ps-app",name:"原版应用"}]);
  assert.equal(first.getItem("rh_api_key"),"desktop-test-key");
  assert.equal(first.getItem("pixelrunner.license.activation.v1"),null);
  const profiles=JSON.parse(first.getItem("pixelrunner.runninghub.apiProfiles.v1"));assert.equal(profiles.profiles.length,2);assert.equal(new Set(profiles.profiles.map(p=>p.id)).size,2);assert.equal(profiles.activeApiProfileId,"collision");
  first.setItem("rh_prompt_templates","[]");
  const second=createDesktopStorage(data.addon);
  assert.equal(second.getItem("rh_prompt_templates"),"[]");assert.equal(data.readOriginal,1);
  assert.deepEqual(original.rh_api_key,"original-test-key");
});
test("an invalid desktop Key can be replaced by an imported valid Key and matching region",()=>{
  const merged=mergeOriginalEntries({rh_api_key:"https://example.test/wrong-field",rh_settings:'{"runningHubRegion":"cn"}'},{rh_api_key:"original-test-key",rh_settings:'{"runningHubRegion":"global"}',"pixelrunner.runninghub.apiProfiles.v1":JSON.stringify({activeApiProfileId:"ps",profiles:[{id:"ps",apiKey:"original-test-key",region:"global"}]})});
  assert.equal(merged.rh_api_key,"original-test-key");assert.equal(JSON.parse(merged.rh_settings).runningHubRegion,"global");
});
test("failed durable writes do not replace cached values or silently fall back to browser storage",()=>{
  const data=fixture({rh_api_key:"saved-test-key"}),store=createDesktopStorage(data.addon);
  data.addon.writeUserData=()=>{throw new Error("disk unavailable");};
  assert.throws(()=>store.setItem("rh_api_key","new-test-key"),/disk unavailable/);assert.equal(store.getItem("rh_api_key"),"saved-test-key");
});
test("an unavailable original plugin does not block existing desktop data and is retried next launch",()=>{
  const data=fixture({rh_api_key:"saved-test-key"});data.addon.readPhotoshopData=()=>{throw new Error("original database changing");};
  const store=createDesktopStorage(data.addon);assert.equal(store.getItem("rh_api_key"),"saved-test-key");assert.match(store.migrationWarning,/暂未导入/);
  assert.equal(store.getItem("pixelrunner.desktop.importedOriginal.v1"),null);
});
