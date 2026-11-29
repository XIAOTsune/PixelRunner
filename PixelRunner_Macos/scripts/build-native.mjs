import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawn} from "node:child_process";
import {displayVersion,syncVersionMetadata} from "./version.mjs";
export const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
export const sources=["native/addon.cpp","native/window.mm","native/network.mm","native/user-data.mm","native/legacy-storage.cpp"];
export function run(program,args,{capture=false,env={}}={}){
  return new Promise((resolve,reject)=>{let stdout="",stderr="";const child=spawn(program,args,{cwd:root,env:{...process.env,...env},windowsHide:true,stdio:capture?["ignore","pipe","pipe"]:"inherit"});
    if(capture){child.stdout.setEncoding("utf8");child.stderr.setEncoding("utf8");child.stdout.on("data",value=>stdout+=value);child.stderr.on("data",value=>stderr+=value);}
    child.on("error",reject);child.on("exit",code=>code===0?resolve(stdout.trim()):reject(new Error(stderr||`${program} exit ${code}`)));
  });
}
export function requireMac(){if(process.platform!=="darwin")throw new Error("macOS 原生组件必须在 Mac 上使用 Apple SDK 编译。当前可运行 npm run build:ui 和 npm test；请将源码包移到 Mac 构建。");}
export async function compile(files,output,{arch,defines=[],dynamic=false}={}){
  requireMac();const sdk=await run("/usr/bin/xcrun",["--sdk","macosx","--show-sdk-path"],{capture:true});
  await fs.access(path.join(root,".tools/json/json.hpp")).catch(()=>{throw new Error("缺少 JSON 头文件，请先运行 npm run setup:native");});
  await fs.mkdir(path.dirname(output),{recursive:true});
  await run("/usr/bin/xcrun",["--sdk","macosx","clang++","-std=c++17","-fobjc-arc","-fblocks","-mmacosx-version-min=12.0","-isysroot",sdk,"-arch",arch||process.arch.replace("x64","x86_64"),"-O2","-fvisibility=hidden",`-DPIXELRUNNER_VERSION="${displayVersion}"`,...defines.map(value=>`-D${value}`),"-I",path.join(root,".tools/json"),"-I",path.join(root,"native"),...files,...(dynamic?["-dynamiclib","-Wl,-install_name,@rpath/pixelrunner-window.uxpaddon"]:[]),"-framework","Cocoa","-framework","WebKit","-framework","Security","-framework","Foundation","-o",output]);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  requireMac();await syncVersionMetadata();
  const identity=process.env.PIXELRUNNER_SIGN_IDENTITY||"-";
  for(const [directory,arch]of [["arm64","arm64"],["x64","x86_64"]]){
    const output=path.join(root,"out/plugin/mac",directory,"pixelrunner-window.uxpaddon");
    await compile(sources,output,{arch,dynamic:true});
    await run("/usr/bin/codesign",["--force","--sign",identity,...(identity==="-"?[]:["--timestamp","--options","runtime"]),output]);
    await run("/usr/bin/codesign",["--verify","--strict",output]);
    const architectures=await run("/usr/bin/lipo",["-archs",output],{capture:true});if(!architectures.split(/\s+/).includes(arch))throw new Error(`原生架构不匹配：${arch}`);
  }
  await fs.mkdir(path.join(root,"out/plugin/third-party"),{recursive:true});
  await fs.copyFile(path.join(root,".tools/json/LICENSE.MIT"),path.join(root,"out/plugin/third-party/nlohmann-json-LICENSE.txt"));
  console.log(`macOS arm64 + x64 addon built: ${displayVersion}. ${identity==="-"?"Ad hoc signed development build; Apple notarization is still required for public distribution.":"Developer ID signed; notarize the final distribution before publication."}`);
}
