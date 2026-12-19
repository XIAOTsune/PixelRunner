import fs from "node:fs/promises";
import {createHash} from "node:crypto";
import path from "node:path";
import {fileURLToPath} from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const destination=path.join(root,".tools/json");await fs.mkdir(destination,{recursive:true});
for (const [source, name, expected] of [
  ["single_include/nlohmann/json.hpp", "json.hpp", "aaf127c04cb31c406e5b04a63f1ae89369fccde6d8fa7cdda1ed4f32dfc5de63"],
  ["LICENSE.MIT", "LICENSE.MIT", "46a65cffd1ea955132d95a8dd921640714a8d6b537d2e4e482d31145ae95b603"]
]) {
  const file = path.join(destination, name);
  let bytes = await fs.readFile(file).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  const cached = bytes !== null;
  if (!cached) {
    const response = await fetch(`https://raw.githubusercontent.com/nlohmann/json/v3.12.0/${source}`, { signal: AbortSignal.timeout(90000) });
    if (!response.ok) throw new Error(`Unable to download ${name}: HTTP ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (createHash("sha256").update(bytes).digest("hex") !== expected) throw new Error(`${name}: SHA-256 mismatch`);
  if (!cached) await fs.writeFile(file, bytes, { flag: "wx" });
}
console.log("Native JSON headers ready. Native compilation requires macOS and Xcode Command Line Tools.");
