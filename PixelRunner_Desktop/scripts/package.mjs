import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {spawn} from "node:child_process";
import {displayVersion} from "./version.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const destination=path.join(root,"out",`PixelRunner-Desktop-${displayVersion}-Windows`),files=path.join(destination,"files");
await fs.mkdir(files,{recursive:true});
const payload=path.join(files,"plugin");
await fs.rm(payload,{recursive:true,force:true});
await fs.cp(path.join(root,"out/plugin"),payload,{recursive:true,filter:(filename)=>!/[.](pdb|lib|map)$/i.test(filename)});
for(const name of ["install.ps1","operations.ps1"])await fs.writeFile(path.join(files,name),"\uFEFF"+await fs.readFile(path.join(root,"installer",name),"utf8"),"utf8");
for(const [source,target]of [["install.cmd","安装像素起子（右键以管理员身份运行）.cmd"],["uninstall.cmd","卸载像素起子（保留资料）.cmd"]])await fs.copyFile(path.join(root,"installer",source),path.join(destination,target));
const checksums={};
async function walk(directory){for(const entry of await fs.readdir(directory,{withFileTypes:true})){const filename=path.join(directory,entry.name);if(entry.isDirectory())await walk(filename);else checksums[path.relative(path.join(files,"plugin"),filename)]=createHash("sha256").update(await fs.readFile(filename)).digest("hex");}}
await walk(path.join(files,"plugin"));
await fs.writeFile(path.join(files,"checksums.json"),JSON.stringify(checksums,null,2));
const instructions=`像素起子 Windows 桌面版 ${displayVersion}

安装只需三步：
1. 完整解压 ZIP。不要在压缩包里直接运行，也不要单独移动安装脚本。
2. 保存图片并关闭所有 Photoshop。
3. 右键「安装像素起子（右键以管理员身份运行）.cmd」，选择「以管理员身份运行」，在系统提示中选择「是」，再选择要安装的 Photoshop。

安装完成后：
重新打开 Photoshop → 增效工具 / 插件 → 像素起子桌面版 → 打开像素起子工作台。
顶部可拖动，边缘可缩放，窗口默认置顶；图钉按钮可取消置顶。「×」隐藏工作台，插件菜单可再次打开。

升级和资料：
升级时同样运行安装脚本即可。程序文件会更新，已保存的应用、提示词、API 档案和设置会保留。
首次打开自动复制原版像素起子 PS 插件的资料，合并应用和 API 档案，不覆盖桌面版已有修改；之后两边独立保存，不实时同步。
桌面版资料位于 %APPDATA%\\PixelRunnerDesktop，使用当前 Windows 用户加密，并保留上一份备份。
卸载仅移除程序，资料和生成图片保留。在同一 Windows 用户和电脑上重新安装即可继续使用。
资料属于私人配置，不要把资料目录打包发给其他用户。分发只需发送此 ZIP。

卸载：
保存图片并关闭 Photoshop，右键「卸载像素起子（保留资料）.cmd」，选择「以管理员身份运行」。

环境要求：
Windows 10/11 x64、Photoshop 26.0 或以上、Microsoft Edge WebView2 Runtime。
如果提示缺少 WebView2，请打开 files 文件夹中的「WebView2运行时下载.url」，安装微软 Evergreen Standalone Installer（x64），再重新打开 Photoshop。
桌面版所有云端请求与实时进度连接默认直接通过安装目录中的独立联网助手 win/x64/PixelRunnerNetworkHelper.exe 发出，不经过 Photoshop 进程，即使防火墙禁止 Photoshop 出站也可正常联网。如本机有严格出站防火墙，仅需放行 PixelRunnerNetworkHelper.exe。上传、任务查询和下载可能使用不同域名。安装程序不会修改防火墙规则。
`;
await fs.writeFile(path.join(destination,"先看这里－安装说明.txt"),"\uFEFF"+instructions.replace(/\n/g,"\r\n"));
await fs.writeFile(path.join(files,"WebView2运行时下载.url"),'[InternetShortcut]\r\nURL=https://developer.microsoft.com/microsoft-edge/webview2/#download-section\r\n');
const archive=destination+".zip";
await fs.unlink(archive).catch((error)=>{if(error.code!=="ENOENT")throw error;});
const script='$ErrorActionPreference="Stop"; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:PIXELRUNNER_PACKAGE_DIRECTORY,$env:PIXELRUNNER_ARCHIVE_PATH,[System.IO.Compression.CompressionLevel]::Optimal,$true,[Text.Encoding]::UTF8)';
await new Promise((resolve,reject)=>{
  const child=spawn("powershell.exe",["-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(script,"utf16le").toString("base64")],{cwd:root,env:{...process.env,PIXELRUNNER_PACKAGE_DIRECTORY:destination,PIXELRUNNER_ARCHIVE_PATH:archive},windowsHide:true,stdio:"inherit"});
  child.on("error",reject);child.on("exit",(code)=>code===0?resolve():reject(new Error(`ZIP 打包失败：${code}`)));
});
console.log(`Windows distribution ZIP: ${archive}`);
