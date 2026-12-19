#!/usr/bin/env node
import { syncAppVersion } from "./sync-app-version.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = String(process.argv[2] || "")
  .trim()
  .replace(/^v/i, "");

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error("Release version must use the three-part format X.Y.Z.");
}

const versionFiles = [
  "PixelRunner/manifest.json",
  "PixelRunner/package.json",
  "PixelRunner/package-lock.json",
  "PixelRunner_Desktop/package.json",
  "PixelRunner_Desktop/package-lock.json",
  "PixelRunner_Desktop/plugin/manifest.json",
  "PixelRunner_Macos/package.json",
  "PixelRunner_Macos/package-lock.json",
  "PixelRunner_Macos/plugin/manifest.json",
];

for (const relativePath of versionFiles) {
  const filePath = path.join(root, relativePath);
  if (!fs.existsSync(filePath)) continue;

  const source = fs.readFileSync(filePath, "utf8");
  const data = JSON.parse(source);
  if (Object.hasOwn(data, "version")) data.version = version;
  if (data.packages && data.packages[""]) data.packages[""].version = version;

  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const output =
    JSON.stringify(data, null, 2).replace(/\n/g, newline) + newline;
  if (output !== source) fs.writeFileSync(filePath, output, "utf8");
}

syncAppVersion(path.join(root, "PixelRunner"), version);
console.log(`Release version synchronized to ${version}.`);

const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
if (!readme.split(/\r?\n/).includes(`## 下载像素起子 ${version}`)) {
  console.warn(`发布 v${version} 后，请按 update-manifest.json 更新 README.md 的下载版本和链接。`);
}
