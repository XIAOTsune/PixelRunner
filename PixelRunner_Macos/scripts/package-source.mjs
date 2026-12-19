import fs from "node:fs/promises";
import path from "node:path";
import {createWriteStream} from "node:fs";
import {fileURLToPath} from "node:url";
import yazl from "yazl";
import {displayVersion,syncVersionMetadata} from "./version.mjs";
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),workspace=path.dirname(project);
const basename=`PixelRunner-macOS-${displayVersion}-Source`,archive=path.join(project,"out",`${basename}.zip`),temporary=archive+`.new-${process.pid}`;
await syncVersionMetadata();
await fs.mkdir(path.dirname(archive),{recursive:true});
const zip=new yazl.ZipFile();
async function collect(directory,prefix){
  for(const entry of await fs.readdir(directory,{withFileTypes:true})){
    if(["node_modules",".git",".build",".tools",".DS_Store","out","dist","release"].includes(entry.name)||/\.(?:log|local|zip|pdb|exe|pem|key|ccx)$/i.test(entry.name))continue;
    if(entry.isSymbolicLink())throw new Error("源码包不包含符号链接");
    const file=path.join(directory,entry.name),name=`${prefix}/${entry.name}`;
    if(entry.isDirectory())await collect(file,name);
    else zip.addFile(file,`${basename}/${name}`,{mode:/\.(?:command|sh)$/.test(name)?0o100755:0o100644});
  }
}
await collect(project,"PixelRunner_Macos");
for(const directory of ["src","native","assets","icons","pages","video"])await collect(path.join(workspace,"PixelRunner",directory),`PixelRunner/${directory}`);
for(const file of ["manifest.json","package.json","package-lock.json","LICENSE","index.html","app.html","style.css","sound-player.html","scripts/build.mjs","scripts/render-workers.mjs","scripts/styles.mjs","scripts/release-flavor.mjs","scripts/release-obfuscation.mjs","scripts/build-desktop.mjs","scripts/build-network-panel.mjs","scripts/package-test.mjs"])zip.addFile(path.join(workspace,"PixelRunner",file),`${basename}/PixelRunner/${file}`,{mode:0o100644});
await collect(path.join(workspace,"PixelRunner_Desktop/src"),"PixelRunner_Desktop/src");
for(const file of ["legacy-fixture.mjs"])zip.addFile(path.join(workspace,"PixelRunner_Desktop/scripts",file),`${basename}/PixelRunner_Desktop/scripts/${file}`,{mode:0o100644});
for(const file of ["native-websocket.test.mjs","persistent-storage.test.mjs"])zip.addFile(path.join(workspace,"PixelRunner_Desktop/tests",file),`${basename}/PixelRunner_Desktop/tests/${file}`,{mode:0o100644});
zip.addFile(path.join(workspace,"LICENSE"),`${basename}/LICENSE`,{mode:0o100644});
zip.addBuffer(Buffer.from(`PixelRunner macOS ${displayVersion} 源码交接包\n\n这不是可安装版本，没有 macOS 原生二进制。\n请在 Mac 安装 Node.js 24 LTS、Xcode Command Line Tools，然后保持三个项目目录的位置，进入 PixelRunner_Macos 依次运行：\nnpm ci\nnpm run setup:native\nnpm run build\nnpm test\nnpm run test:native\nnpm run test:installer\nnpm run package:mac\n\n在同一工作区进入 PixelRunner，执行 npm ci 和 npm run package:network-panel，可生成 Photoshop 原版停靠面板的独立 Hybrid 联网验证包。\n\n最终用户接收已在 Mac 上签名、公证并验收的安装包。详见 PixelRunner_Macos/README.md。\n`),`${basename}/源码包说明－不是安装包.txt`,{mode:0o100644});
await new Promise((resolve,reject)=>{const stream=createWriteStream(temporary);zip.outputStream.pipe(stream);stream.on("error",reject);zip.outputStream.on("error",reject);stream.on("close",resolve);zip.end();});
await fs.rename(temporary,archive);console.log(`macOS source handoff (not installable): ${archive}`);
