import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {createDesktopStorage,mergeOriginalEntries} from "../src/host/persistent-storage.js";
import {
  ACTIVATION_STORAGE_KEY,
  INSTALLATION_ID_STORAGE_KEY,
  LICENSE_PRODUCT_ID,
  canonicalizeLicensePayload,
  createActivationCode,
  createLicensePayload,
  deriveDeviceCode,
  deriveDeviceCodeHash,
  generateInstallationId
} from "../../PixelRunner/src/shared/license-core.js";

const {privateKey,publicKey}=generateKeyPairSync("ed25519");
const testKeyring=Object.freeze({"test-desktop-2026":publicKey.export({format:"jwk"}).x});
function issueTestLicense(installationId,licenseId="PR-DESKTOP-TEST-1"){
  const deviceCode=deriveDeviceCode(installationId);
  const payload=createLicensePayload({
    productId:LICENSE_PRODUCT_ID,
    licenseId,
    deviceCodeHash:deriveDeviceCodeHash(deviceCode),
    features:["blendMatch","glow","postFx","spaceFx"],
    issuedAt:"2026-12-01T00:00:00.000Z",
    keyId:"test-desktop-2026"
  });
  const signature=sign(null,Buffer.from(canonicalizeLicensePayload(payload),"utf8"),privateKey);
  return createActivationCode(payload,signature);
}

function fixture(initial={},source={found:false}){
  let entries={...initial},readOriginal=0;
  return {get entries(){return entries;},get readOriginal(){return readOriginal;},addon:{readUserData(){return JSON.stringify({entries});},writeUserData(text){const update=JSON.parse(text);for(const [key,value]of Object.entries(update.entries))if(!update.onlyMissing||!(key in entries))entries[key]=value;return true;},readPhotoshopData(){readOriginal++;return JSON.stringify(source);}}};
}
function legacyStorage(entries){return {length:Object.keys(entries).length,key(index){return Object.keys(entries)[index];},getItem(key){return entries[key]??null;},setItem(key,value){entries[key]=value;},removeItem(key){delete entries[key];}};}

test("desktop data survives a new plugin instance with no UXP local storage",()=>{
  const data=fixture(),old={rh_api_key:"native-test-api",rh_ai_apps_v2:'[{"id":"saved-app"}]',[INSTALLATION_ID_STORAGE_KEY]:"test-installation"};
  const first=createDesktopStorage(data.addon,{legacy:legacyStorage(old),keyring:testKeyring});
  first.setItem("rh_prompt_templates",'[{"id":"saved-prompt"}]');
  const reinstalled=createDesktopStorage(data.addon,{keyring:testKeyring});
  assert.equal(reinstalled.getItem("rh_api_key"),"native-test-api");
  assert.equal(reinstalled.getItem("rh_ai_apps_v2"),'[{"id":"saved-app"}]');
  assert.deepEqual(old,{});
  assert.equal(reinstalled.getItem("rh_prompt_templates"),'[{"id":"saved-prompt"}]');
  assert.equal(reinstalled.getItem(INSTALLATION_ID_STORAGE_KEY),"test-installation");
});

test("original PS data imports once, merges apps/prompts/API profiles, and inherits valid device license",()=>{
  const psInstallId=generateInstallationId();
  const psActivation=issueTestLicense(psInstallId,"PR-PS-ORIG-1");
  const desktopUnactivatedId=generateInstallationId();
  const original={
    rh_api_key:"original-test-key",
    rh_ai_apps_v2:JSON.stringify([{id:"same",name:"original"},{id:"ps-app",name:"原版应用"}]),
    rh_prompt_templates:'[{"id":"ps-prompt"}]',
    "pixelrunner.runninghub.apiProfiles.v1":JSON.stringify({activeApiProfileId:"collision",profiles:[{id:"collision",region:"global",apiKey:"original-test-key"}]}),
    "pixelrunner.thirdParty.grs.apiKey":"grs-ps-key",
    "pixelrunner.thirdParty.gemini.apiKeys.v1":JSON.stringify({momo:"momo-ps-key"}),
    [INSTALLATION_ID_STORAGE_KEY]:psInstallId,
    [ACTIVATION_STORAGE_KEY]:psActivation
  };
  const current={
    rh_api_key:"desktop-test-key",
    rh_ai_apps_v2:'[{"id":"same","name":"desktop edit"}]',
    "pixelrunner.runninghub.apiProfiles.v1":JSON.stringify({activeApiProfileId:"collision",profiles:[{id:"collision",region:"cn",apiKey:"desktop-test-key"}]}),
    "pixelrunner.thirdParty.grs.apiKey":"",
    "pixelrunner.thirdParty.gemini.apiKeys.v1":JSON.stringify({momo:""}),
    [INSTALLATION_ID_STORAGE_KEY]:desktopUnactivatedId
  };
  const data=fixture(current,{found:true,source:"Photoshop 26",entries:original});
  const first=createDesktopStorage(data.addon,{keyring:testKeyring});
  assert.deepEqual(JSON.parse(first.getItem("rh_ai_apps_v2")),[{id:"same",name:"desktop edit"},{id:"ps-app",name:"原版应用"}]);
  assert.equal(first.getItem("rh_api_key"),"desktop-test-key");
  assert.equal(first.getItem("pixelrunner.thirdParty.grs.apiKey"),"grs-ps-key");
  assert.equal(JSON.parse(first.getItem("pixelrunner.thirdParty.gemini.apiKeys.v1")).momo,"momo-ps-key");
  assert.equal(first.getItem(INSTALLATION_ID_STORAGE_KEY),psInstallId);
  assert.equal(first.getItem(ACTIVATION_STORAGE_KEY),psActivation);
  const profiles=JSON.parse(first.getItem("pixelrunner.runninghub.apiProfiles.v1"));assert.equal(profiles.profiles.length,2);assert.equal(new Set(profiles.profiles.map(p=>p.id)).size,2);assert.equal(profiles.activeApiProfileId,"collision");
  first.setItem("rh_prompt_templates","[]");
  const second=createDesktopStorage(data.addon,{keyring:testKeyring});
  assert.equal(second.getItem("rh_prompt_templates"),"[]");assert.equal(data.readOriginal,1);
  assert.deepEqual(original.rh_api_key,"original-test-key");
});

test("invalid original license is rejected and an already-active desktop license is preserved",()=>{
  const psInstallId=generateInstallationId();
  const desktopInstallId=generateInstallationId();
  const desktopActivation=issueTestLicense(desktopInstallId,"PR-DESKTOP-ACTIVE");
  const psActivation=issueTestLicense(psInstallId,"PR-PS-ACTIVE");

  const rejected=mergeOriginalEntries({},{[INSTALLATION_ID_STORAGE_KEY]:psInstallId,[ACTIVATION_STORAGE_KEY]:"not-a-valid-code"},{keyring:testKeyring});
  assert.equal(rejected[ACTIVATION_STORAGE_KEY],undefined);
  assert.equal(rejected[INSTALLATION_ID_STORAGE_KEY],psInstallId);

  const preserved=mergeOriginalEntries(
    {[INSTALLATION_ID_STORAGE_KEY]:desktopInstallId,[ACTIVATION_STORAGE_KEY]:desktopActivation},
    {[INSTALLATION_ID_STORAGE_KEY]:psInstallId,[ACTIVATION_STORAGE_KEY]:psActivation},
    {keyring:testKeyring}
  );
  assert.equal(preserved[INSTALLATION_ID_STORAGE_KEY],desktopInstallId);
  assert.equal(preserved[ACTIVATION_STORAGE_KEY],desktopActivation);
});

test("upgrading from v1 import marker backfills PS license and missing API keys without resurrecting deleted prompts",()=>{
  const psInstallId=generateInstallationId();
  const psActivation=issueTestLicense(psInstallId,"PR-PS-UPGRADE");
  const current={
    "pixelrunner.desktop.importedOriginal.v1":JSON.stringify({version:1,source:"Photoshop 26",importedAt:"2026-11-29T00:00:00.000Z"}),
    rh_prompt_templates:"[]",
    rh_api_key:"",
    "pixelrunner.thirdParty.grs.apiKey":"",
    [INSTALLATION_ID_STORAGE_KEY]:generateInstallationId()
  };
  const original={
    rh_api_key:"ps-backfill-key",
    rh_prompt_templates:'[{"id":"deleted-in-desktop"}]',
    "pixelrunner.runninghub.apiProfiles.v1":JSON.stringify({activeApiProfileId:"ps1",profiles:[{id:"ps1",region:"cn",apiKey:"ps-backfill-key"}]}),
    "pixelrunner.thirdParty.grs.apiKey":"grs-backfill-key",
    [INSTALLATION_ID_STORAGE_KEY]:psInstallId,
    [ACTIVATION_STORAGE_KEY]:psActivation
  };
  const data=fixture(current,{found:true,source:"Photoshop 26",entries:original});
  const upgraded=createDesktopStorage(data.addon,{keyring:testKeyring});
  assert.equal(upgraded.getItem("rh_api_key"),"ps-backfill-key");
  assert.equal(upgraded.getItem("pixelrunner.thirdParty.grs.apiKey"),"grs-backfill-key");
  assert.equal(upgraded.getItem(INSTALLATION_ID_STORAGE_KEY),psInstallId);
  assert.equal(upgraded.getItem(ACTIVATION_STORAGE_KEY),psActivation);
  assert.equal(upgraded.getItem("rh_prompt_templates"),"[]");
  assert.equal(JSON.parse(upgraded.getItem("pixelrunner.desktop.importedOriginal.v1")).version,2);
  const nextLaunch=createDesktopStorage(data.addon,{keyring:testKeyring});
  assert.equal(data.readOriginal,1);
  assert.equal(nextLaunch.getItem(ACTIVATION_STORAGE_KEY),psActivation);
});

test("an invalid desktop Key can be replaced by an imported valid Key and matching region",()=>{
  const merged=mergeOriginalEntries({rh_api_key:"https://example.test/wrong-field",rh_settings:'{"runningHubRegion":"cn"}'},{rh_api_key:"original-test-key",rh_settings:'{"runningHubRegion":"global"}',"pixelrunner.runninghub.apiProfiles.v1":JSON.stringify({activeApiProfileId:"ps",profiles:[{id:"ps",apiKey:"original-test-key",region:"global"}]})},{keyring:testKeyring});
  assert.equal(merged.rh_api_key,"original-test-key");assert.equal(JSON.parse(merged.rh_settings).runningHubRegion,"global");
});

test("failed durable writes do not replace cached values or silently fall back to browser storage",()=>{
  const data=fixture({rh_api_key:"saved-test-key"}),store=createDesktopStorage(data.addon,{keyring:testKeyring});
  data.addon.writeUserData=()=>{throw new Error("disk unavailable");};
  assert.throws(()=>store.setItem("rh_api_key","new-test-key"),/disk unavailable/);assert.equal(store.getItem("rh_api_key"),"saved-test-key");
});

test("an unavailable original plugin does not block existing desktop data and is retried next launch",()=>{
  const data=fixture({rh_api_key:"saved-test-key"});data.addon.readPhotoshopData=()=>{throw new Error("original database changing");};
  const store=createDesktopStorage(data.addon,{keyring:testKeyring});assert.equal(store.getItem("rh_api_key"),"saved-test-key");assert.match(store.migrationWarning,/暂未导入/);
  assert.equal(store.getItem("pixelrunner.desktop.importedOriginal.v1"),null);
});

test("failed native writes preserve the only legacy copy and never mirror later saves",()=>{
  const data=fixture(),old={rh_api_key:"old", "pixelrunner.comfyui.config.v1":"secret"};
  const legacy=legacyStorage(old), save=data.addon.writeUserData;
  data.addon.writeUserData=()=>false;
  assert.throws(()=>createDesktopStorage(data.addon,{legacy}));
  assert.equal(old.rh_api_key,"old");
  assert.equal(old["pixelrunner.comfyui.config.v1"],"secret");
  data.addon.writeUserData=save;
  const store=createDesktopStorage(data.addon,{legacy});
  assert.deepEqual(old,{});
  store.setItem("rh_api_key","updated");
  assert.equal(data.entries.rh_api_key,"updated");
  assert.deepEqual(old,{});
  data.addon.writeUserData=()=>false;
  assert.throws(()=>store.setItem("rh_api_key","failed"));
  assert.equal(store.getItem("rh_api_key"),"updated");
});
