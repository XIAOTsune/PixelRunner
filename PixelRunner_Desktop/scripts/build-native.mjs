import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawn} from "node:child_process";
import {displayVersion,syncVersionMetadata} from "./version.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
export const compiler=process.env.PIXELRUNNER_ZIG||path.join(root,"node_modules/@zigc/win32-x64/bin/zig.exe");
export const include=path.join(root,".tools/webview2/build/native/include");
export const json=path.join(root,".tools/json");
export const flags=["-target","x86_64-windows-gnu","-std=c++17","-fms-extensions","-DUNICODE","-D_UNICODE",`-DPIXELRUNNER_VERSION=L"${displayVersion}"`,"-U_WIN32_WINNT","-D_WIN32_WINNT=0x0A00","-DWINVER=0x0A00","-Wno-pragma-pack","-I",path.join(root,"native/compat"),"-I",include,"-I",json];
export const libraries=["-luser32","-lshell32","-lole32","-luuid","-lwinhttp","-ladvapi32","-lcrypt32"];
export async function compile(args){
  await fs.access(compiler).catch(()=>{throw new Error("编译器未就绪，请运行 npm install 或设置 PIXELRUNNER_ZIG");});
  await fs.access(path.join(include,"WebView2.h")).catch(()=>{throw new Error("WebView2 SDK 未就绪，请运行 npm run setup:native");});
  await fs.mkdir(path.join(root,".build/zig-cache"),{recursive:true});
  await fs.mkdir(path.join(root,".build/zig-local"),{recursive:true});
  const env={...process.env,ZIG_LIB_DIR:process.env.ZIG_LIB_DIR||path.join(root,"node_modules/@zigc/lib"),ZIG_GLOBAL_CACHE_DIR:path.join(root,".build/zig-cache"),ZIG_LOCAL_CACHE_DIR:path.join(root,".build/zig-local")};
  const status=await new Promise((resolve,reject)=>{const child=spawn(compiler,["c++",...flags,...args,...libraries],{cwd:root,env,stdio:"inherit",windowsHide:true});child.on("error",reject);child.on("exit",resolve);});
  if(status!==0)throw new Error(`原生编译失败：${status}`);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  await syncVersionMetadata();
  const output=path.join(root,"out/plugin/win/x64");await fs.mkdir(output,{recursive:true});
  await compile(["native/addon.cpp","native/window.cpp","native/network.cpp","native/network-http.cpp","native/websocket.cpp","native/user-data.cpp","native/legacy-storage.cpp","-shared","-O2","-o",path.join(output,"pixelrunner-window.uxpaddon")]);
  await compile(["native/network-helper.cpp","native/network-http.cpp","native/websocket-core.cpp","-O2","-o",path.join(output,"PixelRunnerNetworkHelper.exe")]);
  await fs.copyFile(path.join(root,".tools/webview2/build/native/x64/WebView2Loader.dll"),path.join(output,"WebView2Loader.dll"));
  const notices=path.join(root,"out/plugin/third-party");await fs.mkdir(notices,{recursive:true});
  for(const [source,target]of [[".tools/webview2/LICENSE.txt","WebView2-LICENSE.txt"],[".tools/json/LICENSE.MIT","nlohmann-json-LICENSE.txt"]])await fs.copyFile(path.join(root,source),path.join(notices,target));
  console.log(`Native UXP addon built: ${output}`);
}
