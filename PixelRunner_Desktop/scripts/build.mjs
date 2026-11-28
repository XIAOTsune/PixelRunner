import {build} from "esbuild";
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {adaptSettingsSource} from "./adapt-settings.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const shared=path.resolve(root,"../PixelRunner"),output=path.join(root,"out/plugin");
const {version}=JSON.parse(await fs.readFile(path.join(root,"package.json"),"utf8"));
await fs.mkdir(path.join(output,"dist"),{recursive:true});
const hostAdapter={name:"hybrid-host-dispatch",setup(builder){builder.onLoad({filter:/[\\/]host[\\/]main\.js$/},async(args)=>{
  if(path.resolve(args.path)!==path.join(shared,"src/host/main.js"))return;
  const source=await fs.readFile(args.path,"utf8");
  const cutoff=source.indexOf("function mountWebView() {");
  if(cutoff<0)throw new Error("共享宿主入口已变化，请检查 hybrid 适配");
  let adapted=source.slice(0,cutoff).replace("async function handleBridgeRequest(","export async function handleBridgeRequest(");
  if(!adapted.includes("export async function handleBridgeRequest("))throw new Error("共享宿主分发接口已变化");
  adapted=adapted.replaceAll('runtime: "uxp-host"','runtime: "uxp-hybrid"').replace('transport: "host-only"','transport: "native-winhttp"')
    .replace('String(message.method).startsWith("runninghub.") ? response.error : error','String(message.method).startsWith("runninghub.") ? JSON.stringify(response.error) : error');
  return {contents:adapted,loader:"js",resolveDir:path.dirname(args.path)};
});}};
const settingsAdapter={name:"hybrid-api-key-validation",setup(builder){builder.onLoad({filter:/[\\/]webview[\\/]settings\.js$/},async(args)=>{
  if(path.resolve(args.path)!==path.join(shared,"src/webview/settings.js"))return;
  return {contents:adaptSettingsSource(await fs.readFile(args.path,"utf8"),path.join(root,"src/shared/runninghub-key.js")),loader:"js",resolveDir:path.dirname(args.path)};
});}};
const options={bundle:true,charset:"utf8",sourcemap:true,logLevel:"info",nodePaths:[path.join(root,"node_modules")],target:"chrome114",format:"iife",platform:"browser"};
await build({...options,entryPoints:[path.join(root,"src/host/main.js")],outfile:path.join(output,"dist/host.bundle.js"),external:["uxp","photoshop","pixelrunner-window.uxpaddon"],plugins:[hostAdapter]});
for(const [entry,name]of [["webview-core-entry.js","core.bundle.js"],["webview-entry.js","app.bundle.js"]])await build({...options,entryPoints:[path.join(shared,"src",entry)],outfile:path.join(output,"dist",name),plugins:[settingsAdapter]});
await build({...options,entryPoints:[path.join(root,"src/renderer/native-bridge.js")],outfile:path.join(output,"dist/native-bridge.js")});
for(const name of ["manifest.json","index.html"])await fs.copyFile(path.join(root,"plugin",name),path.join(output,name));
for(const name of ["assets","icons","video","pages"])await fs.cp(path.join(shared,name),path.join(output,name),{recursive:true});
for(const name of ["app.css","LICENSE"])await fs.copyFile(path.join(shared,name),path.join(output,name));
await fs.copyFile(path.join(root,"src/renderer/native.css"),path.join(output,"native.css"));
let sound=await fs.readFile(path.join(shared,"sound-player.html"),"utf8");
const inline=sound.match(/<script>([\s\S]*?)<\/script>/);if(!inline)throw new Error("提示音页面结构已变化");
await fs.writeFile(path.join(output,"sound-player.js"),inline[1]);
await fs.writeFile(path.join(output,"sound-player.html"),sound.replace(inline[0],'<script src="sound-player.js"></script>'));
let html=await fs.readFile(path.join(shared,"app.html"),"utf8");
const header=`<header class="native-header"><div class="native-brand"><img src="icons/icon.png" alt=""/><span>像素起子<small>Windows 工作台 · ${version}</small></span></div><div class="native-actions"><span class="native-connected">已连接 Photoshop</span><button id="nativePin" class="mini-btn" type="button" aria-pressed="true">取消置顶</button></div></header>`;
html=html.replace('<link rel="stylesheet" href="app.css" />','<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob: https: http:; connect-src \'self\' data: blob:; media-src \'self\' data: blob:; frame-src \'self\'; object-src \'none\'; base-uri \'none\'"/><link rel="stylesheet" href="app.css"/><link rel="stylesheet" href="native.css"/>')
  .replace(/<input id="settingsApiKeyInput"[^>]*\/>/,'<input id="settingsApiKeyInput" class="field-input" type="password" autocomplete="off" spellcheck="false" autocapitalize="none" aria-describedby="runningHubApiKeyHint" placeholder="粘贴 RunningHub 密钥字符串" /><span id="runningHubApiKeyHint" class="field-hint settings-field-hint">点击「获取 API Key」，复制密钥字符串后粘贴到这里；请勿填写网址。</span>')
  .replace('<div class="app-shell">',`<div class="app-shell">${header}`)
  .replace('<script src="dist/core.bundle.js"></script>','<script src="dist/native-bridge.js"></script><script src="dist/core.bundle.js"></script>')
  .replace(/<span class="version-text">v[^<]+<\/span>/,`<span class="version-text">Hybrid ${version}</span>`)
  .replace(/\[系统\] 像素起子 [\d.]+ 已启动/,`[系统] 像素起子原生工作台 ${version} 已启动`);
await fs.writeFile(path.join(output,"app.html"),html);
console.log(`Hybrid workspace UI built: ${output}`);
