import {validateRunningHubApiKey} from "../shared/runninghub-key.js";

const keys=["rh_api_key","rh_settings","rh_ai_apps_v2","rh_ai_apps","rh_ai_apps_v1","ai_apps","runninghub_ai_apps","rh_prompt_templates",...[
  "runninghub.apiProfiles.v1","promptTemplateCategories.v1","promptHistory.v1","promptBundles.v1","activePromptBundle.v1","current_app_id","appFormValues.v1","workspaceMode","quickEntries.v1","workspace.initialized.v1","workspace.backup.v1","builtinBundle.v1","sound_enabled","sound_volume","sound_muted","theme.v1","blendMatch.settings.v1","thirdParty.settings.v1","thirdParty.grs.apiKey","thirdParty.gemini.apiKeys.v1","thirdParty.lastSelection.v1"
].map((key)=>`pixelrunner.${key}`)];
const migrationKeys=[...keys,"pixelrunner.license.installationId.v1","pixelrunner.license.activation.v1"];
const originalMarker="pixelrunner.desktop.importedOriginal.v1";
let active=null;
const has=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
function commit(addon,entries,onlyMissing=false){if(addon.writeUserData(JSON.stringify({entries,onlyMissing}))!==true)throw new Error("桌面版资料未确认保存，请重试");}
function snapshot(addon){
  const data=JSON.parse(addon.readUserData());
  if(!data.entries||typeof data.entries!=="object"||Array.isArray(data.entries)||Object.values(data.entries).some((value)=>typeof value!=="string"))throw new Error("桌面版资料文件格式异常，已停止写入以保留原资料");
  return data.entries;
}
function parse(value){try{return JSON.parse(value);}catch{return null;}}
function mergeValue(current,incoming){
  if(current==null||current==="")return incoming;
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
function usableKey(value){try{return !!validateRunningHubApiKey(value);}catch{return false;}}
export function mergeOriginalEntries(current,original){
  const result={...current};
  for(const key of keys){
    if(original[key]==null)continue;
    if(key==="rh_api_key"){
      if(!usableKey(current[key])&&usableKey(original[key]))result[key]=original[key];continue;
    }
    if(key==="pixelrunner.runninghub.apiProfiles.v1"){
      const local=parse(current[key]),source=parse(original[key]);
      if(!Array.isArray(source?.profiles))continue;
      const profiles=Array.isArray(local?.profiles)?[...local.profiles]:[],ids=new Set(profiles.map((profile)=>profile.id));let sourceActive="";
      for(const profile of source.profiles){
        const same=profiles.find((item)=>item.apiKey===profile.apiKey&&item.region===profile.region);
        if(same){if(profile.id===source.activeApiProfileId)sourceActive=same.id;continue;}
        let id=profile.id,counter=0;while(!id||ids.has(id))id=`ps-${profile.id||"api"}-${++counter}`;
        ids.add(id);profiles.push({...profile,id});if(profile.id===source.activeApiProfileId)sourceActive=id;
      }
      const preferredRegion=parse(result.rh_settings)?.runningHubRegion;
      const activeApiProfileId=profiles.find((profile)=>profile.apiKey===result.rh_api_key&&profile.region===preferredRegion)?.id||profiles.find((profile)=>profile.apiKey===result.rh_api_key)?.id||local?.activeApiProfileId||sourceActive;
      result[key]=JSON.stringify({...source,...local,version:2,profiles,activeApiProfileId});continue;
    }
    const incoming=parse(original[key]),existing=parse(current[key]);
    result[key]=incoming!==null&&typeof incoming==="object"?JSON.stringify(mergeValue(existing,incoming)):(current[key]??original[key]);
  }
  // Keep the selected profile consistent with the effective key after a merge.
  const profiles=parse(result["pixelrunner.runninghub.apiProfiles.v1"]),settings=parse(result.rh_settings);
  if(settings&&profiles?.activeApiProfileId){settings.activeApiProfileId=profiles.activeApiProfileId;const activeProfile=profiles.profiles.find((profile)=>profile.id===profiles.activeApiProfileId);if(activeProfile?.region)settings.runningHubRegion=activeProfile.region;result.rh_settings=JSON.stringify(settings);}
  return result;
}
export function createDesktopStorage(addon,{legacy,photoshopMajor=0}={}){
  let entries=snapshot(addon),migrationWarning="";const imported={};const candidates=new Set(migrationKeys);
  if(legacy){
    if(typeof legacy.key==="function")for(let index=0;index<Number(legacy.length||0);index++){const key=legacy.key(index);if(key)candidates.add(key);}
    for(const key of candidates){const value=legacy.getItem(key);if(value!=null&&!has(entries,key))imported[key]=String(value);}
  }
  if(Object.keys(imported).length){commit(addon,imported,true);entries=snapshot(addon);}
  if(!entries[originalMarker]&&typeof addon.readPhotoshopData==="function"){
    let original;
    try{original=JSON.parse(addon.readPhotoshopData(JSON.stringify({majorVersion:photoshopMajor})));}
    catch{migrationWarning="原版插件资料暂未导入，桌面版已有资料仍可使用。请保存原版设置并重新启动 Photoshop 后重试。";}
    if(original?.found){
      const merged=mergeOriginalEntries(entries,original.entries);
      merged[originalMarker]=JSON.stringify({version:1,source:original.source,importedAt:new Date().toISOString()});
      commit(addon,merged);entries=snapshot(addon);
    }
  }
  function mirror(key,value){try{legacy?.setItem(key,value);}catch{/* Independent data is already committed. */}}
  for(const [key,value]of Object.entries(entries))if(keys.includes(key))mirror(key,value);
  return {
    migrationWarning,
    getItem(key){return has(entries,String(key))?entries[String(key)]:null;},
    setItem(key,value){key=String(key);value=String(value);commit(addon,{[key]:value});entries[key]=value;mirror(key,value);}
  };
}
export function initializeDesktopStorage(addon,options){active=createDesktopStorage(addon,options);return active;}
export function getDesktopStorage(){if(!active)throw new Error("桌面版资料尚未加载，请重新打开工作台");return active;}
