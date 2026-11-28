import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const {version}=JSON.parse(await fs.readFile(path.join(root,"package.json"),"utf8"));
const destination=path.join(root,"out",`PixelRunner-Hybrid-${version}-Windows`);
await fs.mkdir(destination,{recursive:true});
await fs.cp(path.join(root,"out/plugin"),path.join(destination,"plugin"),{recursive:true,filter:(filename)=>!/[.](pdb|lib|map)$/i.test(filename)});
for(const [source,target]of [["install.ps1","install.ps1"],["install.cmd","双击安装.cmd"],["uninstall.cmd","卸载桌面版.cmd"]]){
  const text=await fs.readFile(path.join(root,"installer",source),"utf8");
  await fs.writeFile(path.join(destination,target),(source.endsWith(".ps1")?"\uFEFF":"")+text,"utf8");
}
const checksums={};
async function walk(directory){for(const entry of await fs.readdir(directory,{withFileTypes:true})){const filename=path.join(directory,entry.name);if(entry.isDirectory())await walk(filename);else checksums[path.relative(path.join(destination,"plugin"),filename)]=createHash("sha256").update(await fs.readFile(filename)).digest("hex");}}
await walk(path.join(destination,"plugin"));
await fs.writeFile(path.join(destination,"checksums.json"),JSON.stringify(checksums,null,2));
await fs.copyFile(path.join(root,"README.md"),path.join(destination,"使用说明.md"));
await fs.writeFile(path.join(destination,"WebView2运行时下载.url"),'[InternetShortcut]\r\nURL=https://developer.microsoft.com/microsoft-edge/webview2/#download-section\r\n');
console.log(`Hybrid installer package: ${destination}`);
