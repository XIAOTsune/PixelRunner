import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {spawn} from "node:child_process";
import {inspectMachO} from "./package.mjs";
import {version} from "./version.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
let bash=process.env.PIXELRUNNER_BASH||(process.platform==="win32"?"bash.exe":"/bin/bash");
if(process.platform==="win32"&&!process.env.PIXELRUNNER_BASH){
  for(const candidate of ["D:/VSCODE/Git/bin/bash.exe","C:/Program Files/Git/bin/bash.exe"]){try{await fs.access(candidate);bash=candidate;break;}catch{}}
}
assert.throws(()=>inspectMachO(Buffer.from("MZ-not-a-macos-component")),/Mach-O/);
const nativeFixture=Buffer.alloc(52);nativeFixture.writeUInt32LE(0xfeedfacf,0);nativeFixture.writeUInt32LE(0x0100000c,4);nativeFixture.writeUInt32LE(6,12);nativeFixture.writeUInt32LE(1,16);nativeFixture.writeUInt32LE(16,20);nativeFixture.writeUInt32LE(0x1d,32);nativeFixture.writeUInt32LE(16,36);nativeFixture.writeUInt32LE(48,40);nativeFixture.writeUInt32LE(4,44);
assert.deepEqual(inspectMachO(nativeFixture),["arm64"]);
nativeFixture.writeUInt32LE(2,12);
assert.deepEqual(inspectMachO(nativeFixture,{executable:true}),["arm64"]);
assert.throws(()=>inspectMachO(nativeFixture),/动态库/);
nativeFixture.writeUInt32LE(6,12);
nativeFixture.writeUInt32LE(0,16);nativeFixture.writeUInt32LE(0,20);assert.throws(()=>inspectMachO(nativeFixture),/签名/);
async function run(args){await new Promise((resolve,reject)=>{const child=spawn(bash,args,{cwd:root,windowsHide:true,stdio:"inherit"});child.on("error",reject);child.on("exit",code=>code===0?resolve():reject(new Error(`Installer check exited ${code}`)));});}
for(const filename of ["install.sh","operations.sh","install.command","uninstall.command"]){
  const source=await fs.readFile(path.join(root,"installer",filename),"utf8");
  assert.ok(source.startsWith("#!/bin/bash\n"),`${filename}: must be executable UTF-8 without BOM and LF line endings`);
  await run(["-n",path.join("installer",filename)]);
}
const operations=await fs.readFile(path.join(root,"installer/operations.sh"),"utf8"),entry=await fs.readFile(path.join(root,"installer/install.sh"),"utf8");
assert.equal(/(?:spctl\s+--master-disable|xattr\s+-[a-z]*r|killall|pkill)/.test(entry+operations),false);
assert.equal(entry.includes('"$APP_PATH"+['),false);assert.equal(entry.includes('$APP_PATH/Contents/Plug-ins'),false);
assert.ok(entry.includes("with administrator privileges"));assert.ok(operations.includes("assert_child \"$1\" \"$2\" && assert_component"));
console.log("Installer shell syntax, explicit administrator elevation and deletion scope passed.");
if(process.platform!=="darwin"){
  console.log("Installer lifecycle checks require macOS plutil and ditto; not executed on this host.");
}else{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"pixelrunner-installer-test-"));
  const files=path.join(temp,"Downloads","像素起子 Mac's 安装包","files"),payload=path.join(files,"plugin");
  const plugins=path.join(temp,"Photoshop/Plug-ins"),data=path.join(temp,"Application Support/PixelRunnerDesktop/data.v1.dat");
  const content={"manifest.json":JSON.stringify({id:"com.tsune.pixelrunner.desktop.hybrid.macos",version}),"app.html":"first-version","dist/host.bundle.js":"test-host","mac/arm64/pixelrunner-window.uxpaddon":"test-arm64","mac/x64/pixelrunner-window.uxpaddon":"test-x64","mac/arm64/PixelRunnerNetworkHelper":"helper-arm64","mac/x64/PixelRunnerNetworkHelper":"helper-x64"};
  for(const [name,text]of Object.entries(content)){const file=path.join(payload,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,text,{mode:name.endsWith("PixelRunnerNetworkHelper")?0o755:0o644});}
  await fs.mkdir(path.dirname(data),{recursive:true});await fs.writeFile(data,"private-fixture-data");await fs.mkdir(path.join(plugins,"AnotherPlugin"),{recursive:true});await fs.writeFile(path.join(plugins,"AnotherPlugin/keep.txt"),"keep");
  for(const name of ["install.sh","operations.sh"])await fs.copyFile(path.join(root,"installer",name),path.join(files,name));
  for(const name of [".DS_Store","dist/.DS_Store"])await fs.writeFile(path.join(payload,name),"Finder");
  const checksums=path.join(files,"checksums.sha256");
  await fs.writeFile(checksums,Object.entries(content).map(([name,text])=>`${createHash("sha256").update(text).digest("hex")}  ${name}`).join("\n")+"\n");
  const quote=(value)=>"'"+value.replaceAll("'","'\\''")+"'";
  const script=path.join(temp,"check.sh"),installed=path.join(plugins,"PixelRunner_Macos/app.html");
  await fs.writeFile(script,`#!/bin/bash
set -euo pipefail
. ${quote(path.join(root,"installer/operations.sh"))}
files=${quote(files)}
marker=${quote(path.join(temp,"admin-stage.txt"))}
app="/Applications/Adobe Photoshop CC's 测试/Adobe Photoshop.app"
authorize_installer() {
  local copy
  copy="$(dirname "$1")"
  [[ "$copy" = /private/tmp/pixelrunner-stage.* ]] && [ "$PWD" = "$copy" ] || return 1
  [ "$(stat -f %Lp "$copy")" = 700 ] && [ "$2" = "$app" ] || return 1
  cmp "$1" "$files/install.sh" && cmp "$copy/operations.sh" "$files/operations.sh" || return 1
  printf '%s' "$copy" > "$marker"
  if [ "$3" = 1 ]; then [ ! -e "$copy/plugin" ] && [ ! -e "$copy/checksums.sha256" ]; return; fi
  verify_payload "$copy/plugin" "$copy/checksums.sha256" || return 1
  return "$authorization_status"
}
authorization_status=0
run_staged_installer "$files" "$app" 0
test ! -e "$(cat "$marker")"
authorization_status=17
if run_staged_installer "$files" "$app" 0; then exit 1; else test "$?" = 17; fi
test ! -e "$(cat "$marker")"
run_staged_installer "$files" "$app" 1
test ! -e "$(cat "$marker")"
install_payload ${quote(payload)} ${quote(checksums)} ${quote(plugins)}
test "$(cat ${quote(installed)})" = first-version
test -z "$(find ${quote(path.dirname(installed))} -name .DS_Store -print)"
touch "$files/plugin/dist/.DS_Store.extra"
if install_payload ${quote(payload)} ${quote(checksums)} ${quote(plugins)}; then echo 'Unlisted file was accepted'; exit 1; fi
rm "$files/plugin/dist/.DS_Store.extra"
install_payload ${quote(payload)} ${quote(checksums)} ${quote(plugins)}
printf corrupt > ${quote(path.join(payload,"app.html"))}
if install_payload ${quote(payload)} ${quote(checksums)} ${quote(plugins)}; then echo 'Corrupt update was accepted'; exit 1; fi
test "$(cat ${quote(installed)})" = first-version
uninstall_payload ${quote(plugins)}
test ! -e ${quote(path.join(plugins,"PixelRunner_Macos"))}
test "$(cat ${quote(data)})" = private-fixture-data
test "$(cat ${quote(path.join(plugins,"AnotherPlugin/keep.txt"))})" = keep
printf first-version > ${quote(path.join(payload,"app.html"))}
install_payload ${quote(payload)} ${quote(checksums)} ${quote(plugins)}
test "$(cat ${quote(data)})" = private-fixture-data
`);
  await run([script]);
  console.log("Installer staging, cleanup after authorization failure, Finder metadata, install, upgrade, integrity, uninstall and reinstall passed.");
  await fs.rm(temp,{recursive:true,force:true});
}
