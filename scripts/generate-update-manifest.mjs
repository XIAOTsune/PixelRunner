#!/usr/bin/env node
/**
 * Generate PixelRunner update-manifest.json from packaged ZIP archives.
 *
 * Usage:
 *   node ./scripts/generate-update-manifest.mjs --version 3.1.1 --tag v3.1.1 --assets-dir ./release-assets --out ./update-manifest.json
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  UPDATER_REPO_SLUG,
  matchAssetFlavorByName,
  normalizeSemver
} from "../PixelRunner/src/shared/updater-config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const opts = {
    version: "",
    tag: "",
    repo: UPDATER_REPO_SLUG,
    assetsDir: "",
    out: path.join(ROOT_DIR, "update-manifest.json"),
    notes: "",
    notesEn: "",
    notesFile: ""
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--version") opts.version = String(argv[++i] || "").trim();
    else if (arg === "--tag") opts.tag = String(argv[++i] || "").trim();
    else if (arg === "--repo") opts.repo = String(argv[++i] || "").trim();
    else if (arg === "--assets-dir") opts.assetsDir = String(argv[++i] || "").trim();
    else if (arg === "--out") opts.out = String(argv[++i] || "").trim();
    else if (arg === "--notes") opts.notes = String(argv[++i] || "");
    else if (arg === "--notes-en") opts.notesEn = String(argv[++i] || "");
    else if (arg === "--notes-file") opts.notesFile = String(argv[++i] || "").trim();
  }
  return opts;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function collectZipFiles(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectZipFiles(full));
    } else if (entry.isFile() && /\.zip$/i.test(entry.name)) {
      results.push(full);
    }
  }
  return results.sort((a, b) => a.localeCompare(b, "en"));
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifestJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "PixelRunner", "manifest.json"), "utf8"));
  const version = normalizeSemver(opts.version || opts.tag || manifestJson.version);
  if (!version) throw new Error(`Invalid version: ${opts.version || opts.tag || manifestJson.version}`);
  const tag = opts.tag || `v${version}`;
  const repo = opts.repo || UPDATER_REPO_SLUG;
  if (!/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(repo) || /\/\.{1,2}$/.test(repo)) throw new Error("Expected --repo owner/repository");
  if (tag !== `v${version}`) throw new Error("Expected a matching version tag");

  let notes = String(opts.notes || "").trim();
  if (!notes && opts.notesFile && fs.existsSync(opts.notesFile)) {
    notes = fs.readFileSync(opts.notesFile, "utf8").trim();
  }

  const packages = {};
  const expected = new Set([
    `PixelRunner-UXP-${version}.zip`, `PixelRunner-Desktop-${version}d-Windows.zip`, `PixelRunner-Desktop-${version}d-macOS.zip`
  ]);
  const files = collectZipFiles(opts.assetsDir ? path.resolve(opts.assetsDir) : "");
  for (const filePath of files) {
    const name = path.basename(filePath);
    const flavor = matchAssetFlavorByName(name);
    if (!flavor || !expected.has(name)) continue;
    if (packages[flavor]) throw new Error(`Duplicate archive for ${flavor}`);
    const stats = fs.statSync(filePath);
    if (!stats.size || stats.size > 256 * 1024 * 1024) throw new Error(`Invalid package size for ${name}`);
    packages[flavor] = {
      name,
      url: `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`,
      size: stats.size,
      sha256: sha256File(filePath)
    };
  }

  if (Object.keys(packages).length !== 3) throw new Error("Expected one release archive per platform");
  const output = {
    schemaVersion: 1,
    version,
    tag,
    publishedAt: new Date().toISOString(),
    releaseUrl: `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`,
    notes,
    notesEn: String(opts.notesEn || "").trim(),
    packages
  };

  const outPath = path.resolve(opts.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");
  console.log(`Generated update manifest: ${outPath} (version=${version}, packages=${Object.keys(packages).join(",") || "none"})`);
}

main();
