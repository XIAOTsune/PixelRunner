import {validateRunningHubApiKey} from "../shared/runninghub-key.js";
import {
  ACTIVATION_STORAGE_KEY,
  INSTALLATION_ID_STORAGE_KEY,
  deriveDeviceCode,
  isValidInstallationId,
  verifyActivationCode
} from "../../../PixelRunner/src/shared/license-core.js";
import {LICENSE_PUBLIC_KEYS} from "../../../PixelRunner/src/shared/license-public-keys.js";

const keys=["rh_api_key","rh_settings","rh_ai_apps_v2","rh_ai_apps","rh_ai_apps_v1","ai_apps","runninghub_ai_apps","rh_prompt_templates",...[
  "runninghub.apiProfiles.v1","promptTemplateCategories.v1","promptHistory.v1","promptBundles.v1","activePromptBundle.v1","current_app_id","appFormValues.v1","workspaceMode","quickEntries.v1","workspace.initialized.v1","workspace.backup.v1","builtinBundle.v1","sound_enabled","sound_volume","sound_muted","sound_preset.v1","theme.v1","locale.v1","blendMatch.settings.v1","thirdParty.settings.v1","thirdParty.grs.apiKey","thirdParty.gemini.apiKeys.v1","thirdParty.lastSelection.v1","thirdParty.effectFavorites.v1","thirdParty.effectMemory.v1","panel.v1","guide.v2","comfyui.config.v1","comfyui.workflowPrefs.v1","comfyui.localWorkflows.v1","comfyui.presets.v1","comfyui.refFavorites.v1","runninghub.inviteStatus.v1","updater.state.v1"
].map((key)=>`pixelrunner.${key}`)];
const credentialKeys=[
  "rh_api_key",
  "rh_settings",
  "pixelrunner.runninghub.apiProfiles.v1",
  "pixelrunner.thirdParty.settings.v1",
  "pixelrunner.thirdParty.grs.apiKey",
  "pixelrunner.thirdParty.gemini.apiKeys.v1",
  "pixelrunner.comfyui.config.v1"
];
const migrationKeys=[...keys,INSTALLATION_ID_STORAGE_KEY,ACTIVATION_STORAGE_KEY];
const originalMarker="pixelrunner.desktop.importedOriginal.v1";
const ORIGINAL_IMPORT_VERSION=2;
let active=null;
const has=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
function commit(addon,entries,onlyMissing=false){if(addon.writeUserData(JSON.stringify({entries,onlyMissing}))!==true)throw new Error("桌面版资料未确认保存，请重试");}
function snapshot(addon){
  const data=JSON.parse(addon.readUserData());
  if(!data.entries||typeof data.entries!=="object"||Array.isArray(data.entries)||Object.values(data.entries).some((value)=>typeof value!=="string"))throw new Error("桌面版资料文件格式异常，已停止写入以保留原资料");
  return data.entries;
}
function parse(value){try{return JSON.parse(value);}catch{return null;}}
function isBlank(value){return value==null||(typeof value==="string"&&value.trim()==="");}
function mergeValue(current,incoming){
  if(isBlank(current))return incoming;
  if(Array.isArray(current)&&Array.isArray(incoming)){
    const identity=(item)=>item&&typeof item==="object"?`${item.id??item.appId??item.name??JSON.stringify(item)}:${item.region??item.runningHubRegion??""}`:JSON.stringify(item);
    const result=[...current],seen=new Set(current.map(identity));
    for(const item of incoming)if(!seen.has(identity(item))){seen.add(identity(item));result.push(item);}return result;
  }
  if(current&&incoming&&typeof current==="object"&&typeof incoming==="object"&&!Array.isArray(current)&&!Array.isArray(incoming)){
    const result={...incoming,...current};for(const key of Object.keys(incoming))result[key]=mergeValue(current[key],incoming[key]);return result;
  }
  return current;
}
function normalizeAppsRegion(value){
  const marker=String(value||"").trim().toLowerCase();
  return ["global","international","intl","overseas","ai"].includes(marker)?"global":"cn";
}
function extractAppsByRegion(payload){
  const buckets={cn:[],global:[]};
  if(Array.isArray(payload)){
    for(const item of payload){
      if(!item||typeof item!=="object")continue;
      const region=normalizeAppsRegion(item.region);
      buckets[region].push({...item,region});
    }
    return buckets;
  }
  if(payload&&typeof payload==="object"){
    if(payload.appsByRegion&&typeof payload.appsByRegion==="object"){
      for(const region of ["cn","global"]){
        const list=Array.isArray(payload.appsByRegion[region])?payload.appsByRegion[region]:[];
        for(const item of list){
          if(!item||typeof item!=="object")continue;
          buckets[region].push({...item,region});
        }
      }
      return buckets;
    }
    if(Array.isArray(payload.apps)){
      for(const item of payload.apps){
        if(!item||typeof item!=="object")continue;
        const region=normalizeAppsRegion(item.region);
        buckets[region].push({...item,region});
      }
      return buckets;
    }
  }
  return buckets;
}
function mergeAppsEntry(currentVal,incomingVal){
  if(isBlank(currentVal))return incomingVal;
  if(isBlank(incomingVal))return currentVal;
  if(Array.isArray(currentVal)&&Array.isArray(incomingVal))return mergeValue(currentVal,incomingVal);
  const currentBuckets=extractAppsByRegion(currentVal);
  const incomingBuckets=extractAppsByRegion(incomingVal);
  return {
    version:3,
    appsByRegion:{
      cn:mergeValue(currentBuckets.cn,incomingBuckets.cn),
      global:mergeValue(currentBuckets.global,incomingBuckets.global)
    }
  };
}
function usableKey(value){try{return !!validateRunningHubApiKey(value);}catch{return false;}}
function verifyStoredLicense(entries,keyring=LICENSE_PUBLIC_KEYS){
  const installationId=String(entries?.[INSTALLATION_ID_STORAGE_KEY]||"").trim();
  const activationCode=String(entries?.[ACTIVATION_STORAGE_KEY]||"").trim();
  if(!isValidInstallationId(installationId)||!activationCode)return {active:false,installationId,activationCode};
  try{
    const verification=verifyActivationCode(activationCode,{deviceCode:deriveDeviceCode(installationId),keyring});
    return {active:Boolean(verification&&verification.active),installationId,activationCode:verification?.license?.activationCode||activationCode};
  }catch{
    return {active:false,installationId,activationCode};
  }
}
function mergeLicenseEntries(result,current,original,keyring=LICENSE_PUBLIC_KEYS){
  const currentState=verifyStoredLicense(current,keyring);
  if(currentState.active)return;
  const originalState=verifyStoredLicense(original,keyring);
  if(originalState.active){
    result[INSTALLATION_ID_STORAGE_KEY]=originalState.installationId;
    result[ACTIVATION_STORAGE_KEY]=originalState.activationCode;
    return;
  }
  const currentInstall=String(current?.[INSTALLATION_ID_STORAGE_KEY]||"").trim();
  const originalInstall=String(original?.[INSTALLATION_ID_STORAGE_KEY]||"").trim();
  if(!isValidInstallationId(currentInstall)&&isValidInstallationId(originalInstall)){
    result[INSTALLATION_ID_STORAGE_KEY]=originalInstall;
  }
}
function mergeKeyList(current,original,targetKeys,{keyring=LICENSE_PUBLIC_KEYS}={}){
  const result={...current};
  for(const key of targetKeys){
    if(original[key]==null)continue;
    if(key==="rh_api_key"){
      if(!usableKey(current[key])&&usableKey(original[key]))result[key]=original[key];continue;
    }
    if(key==="pixelrunner.runninghub.apiProfiles.v1"){
      const local=parse(current[key]),source=parse(original[key]);
      if(!Array.isArray(source?.profiles))continue;
      const profiles=Array.isArray(local?.profiles)?local.profiles.filter((profile)=>profile&&typeof profile==="object"&&!isBlank(profile.apiKey)):[];
      const ids=new Set(profiles.map((profile)=>profile.id));let sourceActive="";
      for(const profile of source.profiles){
        if(!profile||typeof profile!=="object"||!usableKey(profile.apiKey))continue;
        const same=profiles.find((item)=>item.apiKey===profile.apiKey&&item.region===profile.region);
        if(same){if(profile.id===source.activeApiProfileId)sourceActive=same.id;continue;}
        let id=profile.id,counter=0;while(!id||ids.has(id))id=`ps-${profile.id||"api"}-${++counter}`;
        ids.add(id);profiles.push({...profile,id});if(profile.id===source.activeApiProfileId)sourceActive=id;
      }
      if(!profiles.length)continue;
      const preferredRegion=parse(result.rh_settings)?.runningHubRegion;
      const localActiveValid=profiles.some((profile)=>profile.id===local?.activeApiProfileId)?local.activeApiProfileId:"";
      const activeApiProfileId=profiles.find((profile)=>profile.apiKey===result.rh_api_key&&profile.region===preferredRegion)?.id
        ||profiles.find((profile)=>profile.apiKey===result.rh_api_key)?.id
        ||localActiveValid
        ||sourceActive
        ||profiles[0]?.id
        ||"";
      result[key]=JSON.stringify({...source,...local,version:2,profiles,activeApiProfileId});continue;
    }
    if(key==="rh_ai_apps_v2"){
      const incoming=parse(original[key]),existing=parse(current[key]);
      if(incoming!==null&&typeof incoming==="object"){
        result[key]=JSON.stringify(mergeAppsEntry(existing,incoming));
      }else{
        result[key]=!isBlank(current[key])?current[key]:original[key];
      }
      continue;
    }
    if(key==="pixelrunner.promptTemplateCategories.v1"){
      const existingList=Array.isArray(parse(current[key]))?parse(current[key]):[];
      const incomingList=Array.isArray(parse(original[key]))?parse(original[key]):[];
      if(incomingList.length){
        const byId=new Map();
        const mergedList=[];
        for(const item of existingList){
          if(!item||typeof item!=="object"||!item.id)continue;
          byId.set(String(item.id),mergedList.length);
          mergedList.push({...item});
        }
        for(const item of incomingList){
          if(!item||typeof item!=="object"||!item.id)continue;
          const id=String(item.id);
          const incomingName=String(item.name||"").trim();
          if(!byId.has(id)){
            byId.set(id,mergedList.length);
            mergedList.push({...item});
          }else if(incomingName&&incomingName!=="导入分类"){
            const idx=byId.get(id);
            const curName=String(mergedList[idx]?.name||"").trim();
            if(!curName||curName==="导入分类")mergedList[idx]={...mergedList[idx],name:incomingName};
          }
        }
        result[key]=JSON.stringify(mergedList);continue;
      }
    }
    const incoming=parse(original[key]),existing=parse(current[key]);
    if(incoming!==null&&typeof incoming==="object"){
      result[key]=JSON.stringify(mergeValue(existing,incoming));
    }else{
      result[key]=!isBlank(current[key])?current[key]:original[key];
    }
  }
  // Keep rh_api_key and selected profile consistent with the effective key after a merge.
  const profiles=parse(result["pixelrunner.runninghub.apiProfiles.v1"]);
  if(profiles&&Array.isArray(profiles.profiles)&&profiles.profiles.length){
    const activeProfile=profiles.profiles.find((profile)=>profile.id===profiles.activeApiProfileId)||profiles.profiles.find((profile)=>usableKey(profile.apiKey))||null;
    if(activeProfile){
      if(!usableKey(result.rh_api_key)&&usableKey(activeProfile.apiKey))result.rh_api_key=activeProfile.apiKey;
      const settings=parse(result.rh_settings);
      if(settings&&typeof settings==="object"&&!Array.isArray(settings)){
        settings.activeApiProfileId=activeProfile.id;
        if(activeProfile.region)settings.runningHubRegion=activeProfile.region;
        result.rh_settings=JSON.stringify(settings);
      }
    }
  }
  mergeLicenseEntries(result,current,original,keyring);
  return result;
}
export function mergeOriginalEntries(current,original,options){
  return mergeKeyList(current,original,keys,options);
}
export function mergeOriginalCredentials(current,original,options){
  return mergeKeyList(current,original,credentialKeys,options);
}
export function createDesktopStorage(addon,{legacy,photoshopMajor=0,keyring=LICENSE_PUBLIC_KEYS}={}){
  let entries=snapshot(addon),migrationWarning="";const imported={};const candidates=new Set(migrationKeys);
  if(legacy){
    if(typeof legacy.key==="function")for(let index=0;index<Number(legacy.length||0);index++){const key=legacy.key(index);if(key)candidates.add(key);}
    for(const key of candidates){const value=legacy.getItem(key);if(value!=null&&!has(entries,key))imported[key]=String(value);}
  }
  if(Object.keys(imported).length){commit(addon,imported,true);entries=snapshot(addon);}
  const marker=parse(entries[originalMarker]);
  const markerVersion=Number(marker?.version||0);
  const needsCredentialBackfill=markerVersion>=ORIGINAL_IMPORT_VERSION
    &&(!verifyStoredLicense(entries,keyring).active||!usableKey(entries.rh_api_key));
  if((markerVersion<ORIGINAL_IMPORT_VERSION||needsCredentialBackfill)&&typeof addon.readPhotoshopData==="function"){
    let original;
    try{original=JSON.parse(addon.readPhotoshopData(JSON.stringify({majorVersion:photoshopMajor})));}
    catch{
      if(markerVersion<ORIGINAL_IMPORT_VERSION){
        migrationWarning="原版插件资料暂未导入，桌面版已有资料仍可使用。请保存原版设置并重新启动 Photoshop 后重试。";
      }
    }
    if(original?.found){
      const merged=markerVersion>=1
        ?mergeOriginalCredentials(entries,original.entries,{keyring})
        :mergeOriginalEntries(entries,original.entries,{keyring});
      const changed=Object.keys(merged).some((k)=>merged[k]!==entries[k]);
      if(markerVersion<ORIGINAL_IMPORT_VERSION||changed){
        merged[originalMarker]=JSON.stringify({version:ORIGINAL_IMPORT_VERSION,source:original.source,importedAt:new Date().toISOString()});
        commit(addon,merged);entries=snapshot(addon);
      }
    }
  }
  // Only remove old copies after the encrypted store has acknowledged migration.
  function forgetLegacy(key){
    try{legacy?.removeItem?.(key);}catch{migrationWarning="旧版缓存清理失败，请检查本地存储权限。";}
  }
  for(const key of migrationKeys)if(has(entries,key))forgetLegacy(key);
  return {
    migrationWarning,
    getItem(key){return has(entries,String(key))?entries[String(key)]:null;},
    setItem(key,value){key=String(key);value=String(value);commit(addon,{[key]:value});entries[key]=value;forgetLegacy(key);}
  };
}
export function initializeDesktopStorage(addon,options){active=createDesktopStorage(addon,options);return active;}
export function getDesktopStorage(){if(!active)throw new Error("桌面版资料尚未加载，请重新打开工作台");return active;}
