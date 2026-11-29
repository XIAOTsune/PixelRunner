import fs from "node:fs/promises";
import {fileURLToPath} from "node:url";

const project=new URL("../",import.meta.url);
const original=JSON.parse(await fs.readFile(new URL("../PixelRunner/manifest.json",project),"utf8"));
export const version=original.version;
if(!/^\d+\.\d+\.\d+$/.test(version))throw new Error("原版插件版本号必须为三段数字");
export const displayVersion=`${version}d`;

// Adobe manifests and npm require a numeric/semver version. The desktop suffix
// appears in the workspace, logs, network user agent and distribution filename.
export async function syncVersionMetadata(){
  for(const name of ["package.json","plugin/manifest.json","package-lock.json"]){
    const url=new URL(name,project),data=JSON.parse(await fs.readFile(url,"utf8"));
    if(data.version===version&&(!data.packages||data.packages[""].version===version))continue;
    data.version=version;if(data.packages)data.packages[""].version=version;
    await fs.writeFile(fileURLToPath(url),JSON.stringify(data,null,2)+"\n");
  }
}
