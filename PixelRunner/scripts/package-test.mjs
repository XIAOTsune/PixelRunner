import { spawn } from "node:child_process";
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { createReleaseManifest, resolveReleaseFlavor } from "./release-flavor.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const releaseRoot = path.join(rootDir, "release");
export const RELEASE_PRODUCT_NAME = "像素起子";
export const HARDENED_RELEASE_SUFFIX = "-加固版";
const RELEASE_PACKAGE_VERSION_ALIASES = Object.freeze({});
const ADOBE_DOMAIN_FILTER_SCRIPT = "Adobe域名拦截.ps1";

async function readManifestVersion() {
  const manifestPath = path.join(rootDir, "manifest.json");
  const manifestText = await readFile(manifestPath, "utf8");
  const manifest = JSON.parse(manifestText);
  return String(manifest.version || "0.0.0");
}

function getBuildChannel() {
  return process.argv.includes("--release") ? "release" : "test";
}

function isHardenedRelease() {
  return process.argv.includes("--hardened");
}

export function getReleasePackageNames(version, { hardened = false, networkPanel = false } = {}) {
  if (hardened && networkPanel) throw new Error("Hybrid 验证包不能覆盖加固正式包。");
  const packageVersion = RELEASE_PACKAGE_VERSION_ALIASES[String(version)] || String(version);
  const packageDirName = `${RELEASE_PRODUCT_NAME}V${packageVersion}${networkPanel ? "-Hybrid-Network" : hardened ? HARDENED_RELEASE_SUFFIX : ""}`;
  return { packageDirName, packageZipName: `${packageDirName}.zip` };
}

function getIncludedEntries(version, channel, hardened, networkPanel) {
  const entries = [
    "manifest.json",
    "LICENSE",
    ADOBE_DOMAIN_FILTER_SCRIPT,
    "index.html",
    "app.html",
    "sound-player.html",
    "style.css",
    "app.css",
    "icons",
    "assets",
    "pages",
    "video"
  ];

  if (channel !== "release") {
    entries.push("dist");
  }

  return {
    ...getReleasePackageNames(version, { hardened, networkPanel }),
    entries
  };
}

const ZIP_UTF8_FLAG = 0x0800;
const ZIP_DEFLATE_METHOD = 8;
const ZIP32_MAX_VALUE = 0xffffffff;
const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value >>> 0;
});

function calculateCrc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosDateTime(value) {
  const date = value instanceof Date && Number.isFinite(value.getTime()) ? value : new Date(1980, 0, 1);
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  return {
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  };
}

async function collectZipFiles(directory, rootDirectory = directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectZipFiles(entryPath, rootDirectory));
      continue;
    }
    if (!entry.isFile()) continue;
    const fileStats = await stat(entryPath);
    files.push({
      name: path.relative(rootDirectory, entryPath).split(path.sep).join("/"),
      bytes: await readFile(entryPath),
      modifiedAt: fileStats.mtime,
      executable: entry.name.endsWith(".uxpaddon") || entry.name === "PixelRunnerNetworkHelper"
    });
  }
  return files.sort((left, right) => left.name.localeCompare(right.name, "en"));
}

function createZipArchive(files) {
  if (files.length > 0xffff) throw new Error("发布包文件数量超过 ZIP32 上限");
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const compressed = deflateRawSync(file.bytes, { level: 9 });
    const crc32 = calculateCrc32(file.bytes);
    const { date, time } = getDosDateTime(file.modifiedAt);
    if (name.length > 0xffff || file.bytes.length > ZIP32_MAX_VALUE || compressed.length > ZIP32_MAX_VALUE || offset > ZIP32_MAX_VALUE) {
      throw new Error(`发布包文件超出 ZIP32 限制：${file.name}`);
    }

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(ZIP_UTF8_FLAG, 6);
    localHeader.writeUInt16LE(ZIP_DEFLATE_METHOD, 8);
    localHeader.writeUInt16LE(time, 10);
    localHeader.writeUInt16LE(date, 12);
    localHeader.writeUInt32LE(crc32, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(file.bytes.length, 22);
    localHeader.writeUInt16LE(name.length, 26);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(file.executable ? 0x0314 : 20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(ZIP_UTF8_FLAG, 8);
    centralHeader.writeUInt16LE(ZIP_DEFLATE_METHOD, 10);
    centralHeader.writeUInt16LE(time, 12);
    centralHeader.writeUInt16LE(date, 14);
    centralHeader.writeUInt32LE(crc32, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(file.bytes.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    if (file.executable) centralHeader.writeUInt32LE(0o100755 * 65536, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, name, compressed);
    centralParts.push(centralHeader, name);
    offset += localHeader.length + name.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  if (offset > ZIP32_MAX_VALUE || centralDirectory.length > ZIP32_MAX_VALUE) {
    throw new Error("发布包超出 ZIP32 总大小限制");
  }
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(files.length, 8);
  endRecord.writeUInt16LE(files.length, 10);
  endRecord.writeUInt32LE(centralDirectory.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, endRecord]);
}

async function createReleaseArchive(packageDir, archivePath, buildFlavor) {
  const temporaryArchivePath = `${archivePath}.tmp`;
  await rm(temporaryArchivePath, { force: true });
  const archiveFiles = await collectZipFiles(packageDir);
  assertReleaseArchiveSafety(archiveFiles, buildFlavor);
  await writeFile(temporaryArchivePath, createZipArchive(archiveFiles));
  await rm(archivePath, { force: true });
  await rename(temporaryArchivePath, archivePath);
}

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd || rootDir,
      stdio: "inherit",
      windowsHide: true
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`${command} ${args.join(" ")} failed with exit code ${code}`));
    });
  });
}

export function getReleaseBuildArgs(packageDir, { hardened = false, flavor = "standard" } = {}) {
  const args = [
    path.join(rootDir, "scripts", "build.mjs"),
    "--release",
    "--flavor", flavor,
    "--outdir",
    path.join(packageDir, "dist")
  ];
  if (hardened) args.push("--obfuscate");
  return args;
}

async function buildReleaseDist(packageDir, options) {
  await runCommand(process.execPath, getReleaseBuildArgs(packageDir, options));
}

async function hardenReleasePackage(packageDir) {
  const indexPath = path.join(packageDir, "index.html");
  const indexText = await readFile(indexPath, "utf8");
  await writeFile(indexPath, indexText.replace(/\s+uxpAllowInspector="true"/g, ""), "utf8");
}

const FORBIDDEN_ARCHIVE_PATH_SEGMENTS = new Set([
  ".git",
  "node_modules",
  "scripts",
  "src",
  "tests"
]);
const FORBIDDEN_ARCHIVE_FILE_NAMES = [
  /\.map$/i,
  /\.(?:pem|key|pfx|p12)$/i,
  /^\.env(?:\.|$)/i,
  /^license-issuer(?:[.-]|$)/i,
  /激活码生成器/i
];
const TEXT_ARCHIVE_EXTENSIONS = new Set([".css", ".html", ".js", ".json", ".md", ".ps1", ".py", ".txt", ".vbs"]);
const SENSITIVE_ARCHIVE_CONTENT = [
  /-----BEGIN(?: [A-Z]+)* PRIVATE KEY-----/i,
  /PIXELRUNNER_LICENSE_PRIVATE_KEY_PEM/,
  /--allow-embedded-private-key/,
  /sourceMappingURL\s*=/i
];
const REQUIRED_RELEASE_FILES = [
  "manifest.json",
  ADOBE_DOMAIN_FILTER_SCRIPT,
  "index.html",
  "app.html",
  "dist/app.bundle.js",
  "dist/core.bundle.js",
  "dist/host.bundle.js"
];

export function assertReleaseArchiveSafety(files, { networkPanel = false } = {}) {
  const archiveNames = new Set(files.map((file) => file.name));
  for (const requiredName of REQUIRED_RELEASE_FILES) {
    if (!archiveNames.has(requiredName)) throw new Error(`发布 ZIP 缺少运行时文件：${requiredName}`);
  }

  const manifestFile = files.find((file) => file.name === "manifest.json");
  const manifest = JSON.parse(manifestFile.bytes.toString("utf8"));
  if (networkPanel) {
    if (manifest.manifestVersion !== 6 || manifest.requiredPermissions?.enableAddon !== true ||
        manifest.requiredPermissions?.network?.domains !== "all" || !manifest.addon?.name) {
      throw new Error("Hybrid 验证包必须声明 addon 并保留 Photoshop 网络回退权限。");
    }
    const addons = files.filter((file) => /^(?:win\/x64|mac\/(?:arm64|x64))\//.test(file.name) &&
      path.posix.basename(file.name) === manifest.addon.name);
    if (addons.length === 0) throw new Error("Hybrid 验证包缺少原生联网插件。");
    for (const addon of addons) {
      const helperName = addon.name.startsWith("win/") ? "PixelRunnerNetworkHelper.exe" : "PixelRunnerNetworkHelper";
      const helperPath = path.posix.join(path.posix.dirname(addon.name), helperName);
      if (!archiveNames.has(helperPath)) throw new Error(`Hybrid 验证包缺少原生联网助手：${helperPath}`);
    }
  } else {
    createReleaseManifest(manifest);
    for (const file of files) {
      if (/\.uxpaddon$/i.test(file.name) || /(?:^|[\\/])PixelRunnerNetworkHelper(?:\.exe)?$/i.test(file.name)) {
        throw new Error(`通用 UXP 正式包不能包含原生联网组件：${file.name}`);
      }
    }
    const hostBundle = files.find((file) => file.name === "dist/host.bundle.js").bytes.toString("utf8");
    if (/pixelrunner-network\.uxpaddon|PixelRunnerNetworkHelper/.test(hostBundle)) {
      throw new Error("通用 UXP 正式包不能使用 Hybrid 网络入口。");
    }
  }

  for (const file of files) {
    const normalizedName = String(file.name || "").replace(/\\/g, "/");
    const segments = normalizedName.split("/");
    const baseName = segments.at(-1) || "";
    if (segments.some((segment) => FORBIDDEN_ARCHIVE_PATH_SEGMENTS.has(segment.toLowerCase()))) {
      throw new Error(`发布 ZIP 包含禁止的开发目录：${normalizedName}`);
    }
    if (FORBIDDEN_ARCHIVE_FILE_NAMES.some((pattern) => pattern.test(baseName))) {
      throw new Error(`发布 ZIP 包含禁止的敏感文件：${normalizedName}`);
    }
    if (!TEXT_ARCHIVE_EXTENSIONS.has(path.extname(baseName).toLowerCase())) continue;
    const text = file.bytes.toString("utf8");
    const matchedPattern = SENSITIVE_ARCHIVE_CONTENT.find((pattern) => pattern.test(text));
    if (matchedPattern) {
      throw new Error(`发布 ZIP 包含敏感内容 ${matchedPattern}: ${normalizedName}`);
    }
  }
}

function readArgValue(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  return process.argv[index + 1] || null;
}

async function copyPrebuiltNativeDir(nativeDir, packageDir) {
  const resolved = path.resolve(nativeDir);
  let copiedAny = false;
  for (const subDir of ["win", "mac", "third-party"]) {
    const src = path.join(resolved, subDir);
    try {
      const info = await stat(src);
      if (!info.isDirectory()) continue;
      await cp(src, path.join(packageDir, subDir), { recursive: true });
      if (subDir === "win" || subDir === "mac") copiedAny = true;
    } catch (error) {
      if (error && error.code !== "ENOENT") throw error;
    }
  }
  if (!copiedAny) {
    throw new Error(`未在 --native-dir (${resolved}) 中找到 win/ 或 mac/ 原生联网组件目录。`);
  }
}

async function main() {
  const version = await readManifestVersion();
  const channel = getBuildChannel();
  const hardened = isHardenedRelease();
  const buildFlavor = resolveReleaseFlavor(process.argv.slice(2));
  const { networkPanel, flavor } = buildFlavor;
  const nativeDir = readArgValue("--native-dir");
  if (networkPanel && channel !== "release") throw new Error("Hybrid 验证包需要 --release。");
  if (process.argv.includes("--native-dir") && (!nativeDir || nativeDir.startsWith("--"))) throw new Error("--native-dir 缺少目录。");
  if (hardened && channel !== "release") throw new Error("--hardened 仅能与 --release 一起使用");
  const sourceManifest = JSON.parse(await readFile(path.join(rootDir, "manifest.json"), "utf8"));
  const releaseManifest = createReleaseManifest(sourceManifest, buildFlavor);
  const { packageDirName, packageZipName, entries } = getIncludedEntries(version, channel, hardened, networkPanel);
  const packageDir = path.join(releaseRoot, packageDirName);
  const packageZip = path.join(releaseRoot, packageZipName);
  const packageDocs = [
    "README.md",
    "README.txt",
    "README-RELEASE-PACKAGE.txt",
    "README-TEST-PACKAGE.txt"
  ];

  await mkdir(releaseRoot, { recursive: true });
  await rm(packageDir, { recursive: true, force: true });
  await mkdir(packageDir, { recursive: true });

  for (const entry of entries) {
    const sourcePath = path.join(rootDir, entry);
    const targetPath = path.join(packageDir, entry);
    await cp(sourcePath, targetPath, { recursive: true });
  }

  if (channel === "release") {
    if (networkPanel) {
      const { buildPanelNative } = await import("./build-network-panel.mjs");
      if (nativeDir) {
        await copyPrebuiltNativeDir(nativeDir, packageDir);
      } else {
        await buildPanelNative(packageDir);
      }
    }
    const manifestPath = path.join(packageDir, "manifest.json");
    await writeFile(manifestPath, JSON.stringify(releaseManifest, null, 2) + "\n");
    await buildReleaseDist(packageDir, { hardened, flavor });
    await hardenReleasePackage(packageDir);
  }

  for (const docName of packageDocs) {
    await rm(path.join(packageDir, docName), { force: true });
    await rm(path.join(packageDir, "assets", "space-fx", docName), { force: true });
  }
  if (channel === "release") {
    await createReleaseArchive(packageDir, packageZip, buildFlavor);
    const releaseLabel = `${RELEASE_PRODUCT_NAME}${networkPanel ? " Hybrid validation" : hardened ? " hardened" : ""} release`;
    console.log(`${releaseLabel} package created at: ${packageDir}`);
    console.log(`${releaseLabel} archive created at: ${packageZip}`);
    return;
  }
  console.log(`${RELEASE_PRODUCT_NAME} ${channel} package created at: ${packageDir}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
