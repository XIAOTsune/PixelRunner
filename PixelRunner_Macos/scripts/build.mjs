import {build} from "esbuild";
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {adaptSettingsSource} from "./adapt-settings.mjs";
import {displayVersion,syncVersionMetadata} from "./version.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const shared=path.resolve(root,"../PixelRunner"),output=path.join(root,"out/plugin");
await syncVersionMetadata();
await fs.mkdir(path.join(output,"dist"),{recursive:true});
await fs.rm(path.join(output,"assets"),{recursive:true,force:true});
for(const name of ["skin-retouch.worker.js","skin-retouch.worker.js.map"])await fs.rm(path.join(output,"dist",name),{force:true});
const hostAdapter={name:"hybrid-host-dispatch",setup(builder){builder.onLoad({filter:/[\\/]host[\\/]main\.js$/},async(args)=>{
  if(path.resolve(args.path)!==path.join(shared,"src/host/main.js"))return;
  const source=(await fs.readFile(args.path,"utf8")).replace(/\r\n/g,"\n");
  const cutoff=source.indexOf("function mountWebView() {");
  if(cutoff<0)throw new Error("共享宿主入口已变化，请检查 hybrid 适配");
  let adapted=source.slice(0,cutoff).replace("async function handleBridgeRequest(","export async function handleBridgeRequest(");
  if(!adapted.includes("export async function handleBridgeRequest("))throw new Error("共享宿主分发接口已变化");
  adapted=adapted.replaceAll('runtime: "uxp-host"','runtime: "uxp-hybrid"').replace('transport: "host-only"','transport: "native-nsurlsession"')
    .replace('String(message.method).startsWith("runninghub.") ? response.error : error','String(message.method).startsWith("runninghub.") ? JSON.stringify(response.error) : error');
  const storageAnchor='if (typeof localStorage === "undefined") return null;\n  return localStorage;';
  if(!adapted.includes(storageAnchor))throw new Error("共享宿主存储入口已变化，请检查桌面版资料适配");
  adapted=`import {getDesktopStorage} from ${JSON.stringify(path.join(root,"src/host/persistent-storage.js"))};\n`+adapted.replace(storageAnchor,'return getDesktopStorage();');
  return {contents:adapted,loader:"js",resolveDir:path.dirname(args.path)};
});}};
const settingsAdapter={name:"hybrid-api-key-validation",setup(builder){builder.onLoad({filter:/[\\/]webview[\\/]settings\.js$/},async(args)=>{
  if(path.resolve(args.path)!==path.join(shared,"src/webview/settings.js"))return;
  return {contents:adaptSettingsSource(await fs.readFile(args.path,"utf8"),path.join(root,"src/shared/runninghub-key.js")),loader:"js",resolveDir:path.dirname(args.path)};
});builder.onLoad({filter:/[\\/]webview[\\/]runtime\.js$/},async(args)=>{
  if(path.resolve(args.path)!==path.join(shared,"src/webview/runtime.js"))return;
  return {contents:(await fs.readFile(args.path,"utf8")).replaceAll('if (requireHost) throw error;','throw error;'),loader:"js",resolveDir:path.dirname(args.path)};
});}};
const options={bundle:true,charset:"utf8",sourcemap:true,logLevel:"info",nodePaths:[path.join(root,"node_modules")],target:"safari15",format:"iife",platform:"browser"};
await build({...options,entryPoints:[path.join(root,"src/host/main.js")],outfile:path.join(output,"dist/host.bundle.js"),external:["uxp","photoshop","pixelrunner-window.uxpaddon"],plugins:[hostAdapter]});
for(const [entry,name]of [["webview-core-entry.js","core.bundle.js"],["webview-entry.js","app.bundle.js"]])await build({...options,entryPoints:[path.join(shared,"src",entry)],outfile:path.join(output,"dist",name),define:{PIXELRUNNER_DISPLAY_VERSION:JSON.stringify(displayVersion),PIXELRUNNER_BUILD_FLAVOR:JSON.stringify("desktop-macos")},plugins:[settingsAdapter]});
await build({...options,entryPoints:[path.join(root,"src/renderer/native-bridge.js")],outfile:path.join(output,"dist/native-bridge.js")});
for(const name of ["manifest.json","index.html"])await fs.copyFile(path.join(root,"plugin",name),path.join(output,name));
for(const name of ["assets","icons","video","pages"])await fs.cp(path.join(shared,name),path.join(output,name),{recursive:true});
await fs.copyFile(path.join(shared,"LICENSE"),path.join(output,"LICENSE"));
await build({absWorkingDir:shared,entryPoints:["src/styles/index.css"],outfile:path.join(output,"app.css"),bundle:true,charset:"utf8"});
await fs.copyFile(path.join(root,"src/renderer/native.css"),path.join(output,"native.css"));
let sound=await fs.readFile(path.join(shared,"sound-player.html"),"utf8");
const inline=sound.match(/<script>([\s\S]*?)<\/script>/);if(!inline)throw new Error("提示音页面结构已变化");
await fs.writeFile(path.join(output,"sound-player.js"),inline[1]);
await fs.writeFile(path.join(output,"sound-player.html"),sound.replace(inline[0],'<script src="sound-player.js"></script>'));
let html=await fs.readFile(path.join(shared,"app.html"),"utf8");
const icon=(paths)=>`<svg viewBox="0 0 16 16" aria-hidden="true">${paths}</svg>`;
const header=`<header class="native-header"><div class="native-brand"><img src="icons/icon.png" alt=""/><span data-i18n="common.brandName">像素起子</span><span class="native-connected" title="已连接 Photoshop" role="img" aria-label="已连接 Photoshop" data-i18n-title="common.native.connectedPs" data-i18n-aria-label="common.native.connectedPs"></span></div><div class="native-actions"><button id="nativePin" class="native-control" type="button" aria-pressed="true" title="取消置顶" aria-label="取消置顶" data-i18n-title="common.native.unpin" data-i18n-aria-label="common.native.unpin">${icon('<path d="M6 2h4l-1 4 3 3H4l3-3-1-4ZM8 9v5"/>')}</button><button id="nativeMinimize" class="native-control" type="button" title="最小化" aria-label="最小化" data-i18n-title="common.native.minimize" data-i18n-aria-label="common.native.minimize">${icon('<path d="M3 11h10"/>')}</button><button id="nativeMaximize" class="native-control" type="button" title="最大化" aria-label="最大化" data-i18n-title="common.native.maximize" data-i18n-aria-label="common.native.maximize">${icon('<rect x="3" y="3" width="10" height="10"/>')}</button><button id="nativeClose" class="native-control native-close" type="button" title="隐藏窗口" aria-label="隐藏窗口" data-i18n-title="common.native.hideWindow" data-i18n-aria-label="common.native.hideWindow">${icon('<path d="m4 4 8 8M12 4l-8 8"/>')}</button></div></header>`;
html=html.replace('<link rel="stylesheet" href="dist/app.css" />','<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\' \'wasm-unsafe-eval\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob: https: http:; connect-src \'self\' data: blob:; media-src \'self\' data: blob:; frame-src \'self\'; object-src \'none\'; base-uri \'none\'"/><link rel="stylesheet" href="app.css"/><link rel="stylesheet" href="native.css"/>')
  .replace(/<input id="settingsApiKeyInput"[^>]*\/>/,'<input id="settingsApiKeyInput" class="field-input" type="password" autocomplete="off" spellcheck="false" autocapitalize="none" aria-describedby="runningHubApiKeyHint" placeholder="粘贴 RunningHub 密钥字符串" data-i18n-placeholder="settings.api.desktopApiKeyPlaceholder" /><span id="runningHubApiKeyHint" class="field-hint settings-field-hint" data-i18n="settings.api.desktopApiKeyHint">点击「获取 API Key」，复制密钥字符串后粘贴到这里；请勿填写网址。</span>')
  .replace('<div class="app-shell">',`<div class="app-shell">${header}`)
  .replace('</body>',`${["n","s","e","w","ne","nw","se","sw"].map((edge)=>`<div class="native-resize" data-edge="${edge}" aria-hidden="true"></div>`).join("")}</body>`)
  .replace('<script src="dist/core.bundle.js"></script>','<script src="dist/native-bridge.js"></script><script src="dist/core.bundle.js"></script>')
  .replace(/<span class="version-text">v[^<]+<\/span>/g,`<span class="version-text">v${displayVersion}</span>`)
  .replace(/\[系统\] 像素起子 [\d.]+ 已启动/,`[系统] 像素起子 macOS 工作台 ${displayVersion} 已启动`);
if(!html.includes('href="app.css"') || !html.includes('href="native.css"'))throw new Error("共享样式入口已变化，请检查桌面版适配");
await fs.writeFile(path.join(output,"app.html"),html);
console.log(`Hybrid workspace UI built: ${output}`);
