import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {spawn} from "node:child_process";
import {version,displayVersion} from "./version.mjs";
import {networkHelperName,requireMac} from "./build-native.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
export function inspectMachO(bytes,{executable=false}={}){
  const slices=[];
  function thin(offset,length){
    if(offset<0||length<32||offset+length>bytes.length)throw new Error("原生组件 Mach-O 文件截断");
    const magic=bytes.readUInt32LE(offset),little=magic===0xfeedfacf;
    if(!little&&magic!==0xcffaedfe)throw new Error("原生组件必须是 64 位 Mach-O，不能使用 Windows DLL 或占位文件");
    const u32=(at)=>little?bytes.readUInt32LE(at):bytes.readUInt32BE(at);
    const cpu=u32(offset+4),fileType=u32(offset+12),count=u32(offset+16),commandSize=u32(offset+20);
    const fileTypes=executable?[2]:[6,8];
    if(!fileTypes.includes(fileType)||commandSize>length-32||count>commandSize/8)throw new Error(executable?"联网助手必须是有效 Mach-O 可执行文件":"原生组件必须是有效 Mach-O 动态库或 bundle");
    let signed=false,at=offset+32;
    for(let index=0;index<count;index++){
      if(at+8>offset+32+commandSize)throw new Error("原生组件加载命令不完整");
      const command=u32(at),size=u32(at+4);if(size<8||at+size>offset+32+commandSize)throw new Error("原生组件加载命令无效");
      if(command===0x1d){if(size<16)throw new Error("原生组件签名命令不完整");const dataOffset=u32(at+8),dataSize=u32(at+12);if(dataSize&&dataOffset+dataSize<=length)signed=true;}
      at+=size;
    }
    if(!signed)throw new Error("原生组件缺少代码签名，请在 Mac 上构建并签名后再打包");
    slices.push(cpu===0x0100000c?"arm64":cpu===0x01000007?"x64":`cpu-${cpu}`);
  }
  if(bytes.length<4)throw new Error("原生组件为空或不完整");
  const magic=bytes.readUInt32BE(0);
  if(magic===0xcafebabe||magic===0xcafebabf){
    const count=bytes.readUInt32BE(4),stride=magic===0xcafebabf?32:20;
    if(count<1||count>16||8+count*stride>bytes.length)throw new Error("Universal Mach-O 架构表无效");
    for(let index=0;index<count;index++){const at=8+index*stride;const offset=magic===0xcafebabf?Number(bytes.readBigUInt64BE(at+8)):bytes.readUInt32BE(at+8);const length=magic===0xcafebabf?Number(bytes.readBigUInt64BE(at+16)):bytes.readUInt32BE(at+12);thin(offset,length);}
  }else thin(0,bytes.length);
  return slices;
}
async function execute(command,args){await new Promise((resolve,reject)=>{const child=spawn(command,args,{cwd:root,stdio:"inherit",windowsHide:true});child.on("error",reject);child.on("exit",(code)=>code===0?resolve():reject(new Error(`${command} exited ${code}`)));});}
export async function packageMacos(){
  requireMac();
  const source=path.join(root,"out/plugin"),manifest=JSON.parse(await fs.readFile(path.join(source,"manifest.json"),"utf8").catch(()=>{throw new Error("缺少构建后的 macOS 插件。请先在 Mac 上运行 npm run build；当前源码不能直接当作安装包分发。");}));
  if(manifest.id!=="com.tsune.pixelrunner.desktop.hybrid.macos"||manifest.version!==version)throw new Error("macOS 插件 manifest 与当前版本不一致，请先构建");
  for(const architecture of ["arm64","x64"]){
    for(const name of ["pixelrunner-window.uxpaddon",networkHelperName]){
      const native=path.join(source,"mac",architecture,name);
      const bytes=await fs.readFile(native).catch(()=>{throw new Error(`缺少 ${architecture}/${name}。请在 Mac 上运行 npm run build:native。`);});
      if(!inspectMachO(bytes,{executable:name===networkHelperName}).includes(architecture))throw new Error(`原生组件架构与 ${architecture} 目录不匹配`);
      await execute("/usr/bin/codesign",["--verify","--strict",native]);
    }
  }
  const destination=path.join(root,"out",`PixelRunner-Desktop-${displayVersion}-macOS`),files=path.join(destination,"files");
  // Validate all native components before creating anything advertised as installable.
  await fs.mkdir(files,{recursive:true});
  const payload=path.join(files,"plugin");
  await fs.rm(payload,{recursive:true,force:true});
  const payloadFiles=[];
  async function collect(directory,prefix=""){
    for(const entry of await fs.readdir(directory,{withFileTypes:true})){
      const name=prefix+entry.name,filename=path.join(directory,entry.name);
      if(/[.](pdb|lib|map|dSYM)$/i.test(filename))continue;
      if(entry.isSymbolicLink())throw new Error("安装包不允许包含符号链接");
      if(entry.isDirectory())await collect(filename,name+"/");else payloadFiles.push({name,filename});
    }
  }
  await collect(source);
  for(const file of payloadFiles){const target=path.join(payload,file.name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.copyFile(file.filename,target);}
  const modes=new Map();
  for(const [sourceName,target]of [["install.command","mac_点我安装.command"],["uninstall.command","mac_卸载（保留资料）.command"]]){
    await fs.writeFile(path.join(destination,target),(await fs.readFile(path.join(root,"installer",sourceName),"utf8")).replace(/\r\n/g,"\n"));modes.set(target,0o100755);
  }
  for(const name of ["install.sh","operations.sh"]){await fs.writeFile(path.join(files,name),(await fs.readFile(path.join(root,"installer",name),"utf8")).replace(/\r\n/g,"\n"));modes.set(`files/${name}`,0o100755);}
  const checksums=[];
  async function walk(directory,prefix=""){
    for(const entry of (await fs.readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      const name=prefix+entry.name,filename=path.join(directory,entry.name);
      if(entry.isSymbolicLink())throw new Error("安装包不允许包含符号链接");
      if(entry.isDirectory())await walk(filename,name+"/");else{
        if(/[\r\n\\]/.test(name))throw new Error("安装包文件名无效");
        checksums.push(`${createHash("sha256").update(await fs.readFile(filename)).digest("hex")}  ${name}`);
        if(name.endsWith(".uxpaddon")||path.basename(name)===networkHelperName)modes.set(`files/plugin/${name}`,0o100755);
      }
    }
  }
  await walk(path.join(files,"plugin"));await fs.writeFile(path.join(files,"checksums.sha256"),checksums.join("\n")+"\n");
  const instructions=`像素起子 macOS 桌面版 ${displayVersion}

1. 完整解压此 ZIP，不要单独移动安装文件。
2. 保存图片并退出所有 Photoshop（Command+Q）。
3. 双击 mac_点我安装.command，选择要安装的 Photoshop。系统弹出授权窗口时输入 Mac 管理员密码；Mac 不需要 Windows 的“右键以管理员身份运行”。
4. 重新打开 Photoshop → 增效工具 / 插件 → 像素起子 macOS 桌面版 → 打开像素起子工作台。

首次打开若被系统拦截，请确认下载来源可信，右键 mac_点我安装.command → 打开。仍被拦截时，前往“系统设置 → 隐私与安全性”，允许本次打开。无需关闭 Gatekeeper，也不要修改 Photoshop 本体。
如果提示“没有执行权限”，在终端输入 /bin/bash 并留一个空格，将 mac_点我安装.command 拖进终端，再按回车。
如果原生插件本身被安全策略拦截，请保留系统提示并联系提供者；安装器不会全局关闭系统安全检查。

资料与升级：
首次启动自动复制原版像素起子 PS 插件资料，已有桌面版修改优先。之后两边独立保存，不实时同步。
资料保存在当前用户 ~/Library/Application Support/PixelRunnerDesktop，与插件程序分开，密钥由 macOS 钥匙串保护。
升级直接运行新版安装脚本；卸载只移除程序，保留应用、提示词、API 配置、钥匙串与生成图片。重新安装后继续使用。
卸载：关闭 PS，双击 mac_卸载（保留资料）.command。

要求：macOS 12 或以上、Photoshop 26.0 或以上，支持 Apple Silicon 和 Intel。窗口与联网使用 macOS 原生 WebKit / URLSession，无需 WebView2。
如果限制了 Photoshop 出站，按需在防火墙中允许插件目录下对应架构的 PixelRunnerNetworkHelper 访问所用 API、上传和下载服务。
`;
  await fs.writeFile(path.join(destination,"先看这里－安装说明.txt"),instructions);
  const {default:yazl}=await import("yazl");const zip=new yazl.ZipFile(),archive=destination+".zip",temporary=archive+`.new-${process.pid}`;
  const {createWriteStream}=await import("node:fs");
  async function zipFiles(directory,prefix=""){
    for(const entry of await fs.readdir(directory,{withFileTypes:true})){const name=prefix+entry.name,filename=path.join(directory,entry.name);if(entry.isDirectory())await zipFiles(filename,name+"/");else zip.addFile(filename,`${path.basename(destination)}/${name}`,{mode:modes.get(name)||0o100644});}
  }
  await zipFiles(destination);
  await new Promise((resolve,reject)=>{const output=createWriteStream(temporary);zip.outputStream.pipe(output);zip.outputStream.on("error",reject);output.on("error",reject);output.on("close",resolve);zip.end();});
  await fs.rename(temporary,archive);
  for(const [name,mode]of modes)await fs.chmod(path.join(destination,name),mode&0o777).catch(()=>{});
  console.log(`macOS distribution ZIP: ${archive}`);return archive;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await packageMacos();
