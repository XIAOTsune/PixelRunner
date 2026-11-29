import fs from "node:fs/promises";
import {createHash} from "node:crypto";
import path from "node:path";
import {fileURLToPath} from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const destination=path.join(root,".tools/json");await fs.mkdir(destination,{recursive:true});
for(const [source,name]of [["single_include/nlohmann/json.hpp","json.hpp"],["LICENSE.MIT","LICENSE.MIT"]]){
  const file=path.join(destination,name);
  try{await fs.access(file);continue;}catch{}
  const response=await fetch(`https://raw.githubusercontent.com/nlohmann/json/v3.12.0/${source}`,{signal:AbortSignal.timeout(90000)});
  if(!response.ok)throw new Error(`Unable to download nlohmann/json ${name}: HTTP ${response.status}`);
  const bytes=Buffer.from(await response.arrayBuffer());if(name==="json.hpp"&&!bytes.includes(Buffer.from("NLOHMANN_JSON_VERSION_MAJOR")))throw new Error("Invalid JSON header download");
  await fs.writeFile(file,bytes);console.log(`${name}: SHA-256 ${createHash("sha256").update(bytes).digest("hex")}`);
}
console.log("Native JSON headers ready. Native compilation requires macOS and Xcode Command Line Tools.");
