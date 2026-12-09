import {
  buildUpdateCheckSources,
  computeSha256Hex,
  getBuildFlavorMeta,
  isNewerVersion,
  isSafeUpdateHttpsUrl,
  normalizeBuildFlavor,
  normalizeSemver,
  parseGitHubReleaseResponse,
  parseUpdateManifest
} from "../shared/updater-config.js";

function parseJsonSafe(text) {
  try {
    return text ? JSON.parse(text) : null;
  } catch (_) {
    return null;
  }
}

function getUxpStorage() {
  if (typeof require !== "function") return null;
  try {
    const uxp = require("uxp");
    return uxp && uxp.storage ? uxp.storage : null;
  } catch (_) {
    return null;
  }
}

function sanitizeZipFileName(name, fallback = "PixelRunner-Update.zip") {
  const cleaned = String(name || "")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ");
  if (!cleaned) return fallback;
  return /\.zip$/i.test(cleaned) ? cleaned : `${cleaned}.zip`;
}

function getParentFolderPath(filePath) {
  const raw = String(filePath || "").trim();
  if (!raw) return "";
  const lastSlash = Math.max(raw.lastIndexOf("/"), raw.lastIndexOf("\\"));
  if (lastSlash <= 0) return "";
  return raw.slice(0, lastSlash);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const effectiveTimeoutMs = Math.max(2000, Number(timeoutMs) || 8000);
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timedOut = false;
  const timer = controller
    ? setTimeout(() => {
        timedOut = true;
        try {
          controller.abort();
        } catch (_) {}
      }, effectiveTimeoutMs)
    : null;
  try {
    return await fetch(url, {
      ...options,
      timeoutMs: effectiveTimeoutMs,
      signal: controller ? controller.signal : undefined
    });
  } catch (error) {
    if (timedOut) {
      throw new Error(`请求超时（${Math.round(effectiveTimeoutMs / 1000)}s）`);
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function checkForAppUpdate(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const currentVersion = normalizeSemver(payload.currentVersion || "0.0.0") || "0.0.0";
  const flavor = normalizeBuildFlavor(payload.flavor);
  const flavorMeta = getBuildFlavorMeta(flavor);
  const perSourceTimeoutMs = Math.max(3000, Math.min(20000, Number(payload.timeoutMs) || 8000));
  const sources = buildUpdateCheckSources(payload.customManifestUrl);
  const errors = [];

  for (const source of sources) {
    try {
      const requestUrl = source.kind === "manifest"
        ? `${source.url}${source.url.includes("?") ? "&" : "?"}t=${Date.now()}`
        : source.url;
      const headers = source.kind === "github-api"
        ? { Accept: "application/vnd.github+json" }
        : { Accept: "application/json" };
      const response = await fetchWithTimeout(requestUrl, { method: "GET", headers }, perSourceTimeoutMs);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const rawText = await response.text().catch(() => "");
      const json = parseJsonSafe(rawText);
      const manifest = source.kind === "github-api"
        ? parseGitHubReleaseResponse(json)
        : parseUpdateManifest(json);
      if (!manifest || !manifest.version) {
        throw new Error("更新清单格式无效");
      }
      const matchedPackage = manifest.packages[flavor] || null;
      return {
        ok: true,
        checkedAt: Date.now(),
        source: source.id,
        sourceLabel: source.label,
        currentVersion,
        flavor,
        flavorLabelZh: flavorMeta.labelZh,
        flavorLabelEn: flavorMeta.labelEn,
        latestVersion: manifest.version,
        tag: manifest.tag,
        hasUpdate: isNewerVersion(manifest.version, currentVersion),
        publishedAt: manifest.publishedAt,
        releaseUrl: manifest.releaseUrl,
        notes: manifest.notes,
        notesEn: manifest.notesEn,
        matchedPackage,
        packages: manifest.packages
      };
    } catch (error) {
      errors.push(`${source.label}: ${String(error && error.message || error || "unknown")}`);
    }
  }

  throw new Error(`无法连接 GitHub 检查更新（请检查网络或代理设置）。详情：${errors.slice(0, 2).join("；")}`);
}

export async function downloadAppUpdatePackage(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const url = String(payload.url || "").trim();
  if (!isSafeUpdateHttpsUrl(url)) {
    throw new Error("更新包下载地址无效，仅支持 HTTPS 链接");
  }
  const expectedSha256 = String(payload.expectedSha256 || "").trim().toLowerCase();
  if (expectedSha256 && !/^[0-9a-f]{64}$/.test(expectedSha256)) {
    throw new Error("更新包 SHA-256 校验值格式无效");
  }
  const suggestedName = sanitizeZipFileName(payload.fileName || url.split("/").pop() || "PixelRunner-Update.zip");
  const timeoutMs = Math.max(15000, Math.min(600000, Number(payload.timeoutMs) || 180000));

  const storage = payload.storageOverride || getUxpStorage();
  const localFileSystem = storage && storage.localFileSystem;
  const nativeLauncher = typeof payload.installerLauncherOverride === "function"
    ? payload.installerLauncherOverride
    : (typeof globalThis.__pixelrunnerLaunchUpdateInstaller === "function"
        ? globalThis.__pixelrunnerLaunchUpdateInstaller
        : null);
  const wantAutoInstall = Boolean(payload.autoInstall) && Boolean(nativeLauncher);

  let targetFile = null;
  if (!wantAutoInstall) {
    if (!localFileSystem || typeof localFileSystem.getFileForSaving !== "function") {
      throw new Error("当前运行环境不支持本地保存文件，请点击「前往下载页」使用浏览器下载");
    }
    targetFile = await localFileSystem.getFileForSaving(suggestedName, { types: ["zip"] });
    if (!targetFile) {
      return { ok: false, cancelled: true, filePath: "", folderPath: "" };
    }
  } else if (!localFileSystem) {
    throw new Error("当前运行环境不支持本地保存文件，请点击「前往下载页」使用浏览器下载");
  }

  const response = await fetchWithTimeout(url, { method: "GET", headers: { Accept: "application/octet-stream,*/*" } }, timeoutMs);
  if (!response.ok) {
    throw new Error(`下载更新包失败（HTTP ${response.status}）`);
  }
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    throw new Error("下载的文件不是有效的 ZIP 安装包（可能被网络代理拦截），建议改用浏览器打开下载页手动下载");
  }

  const actualSha256 = await computeSha256Hex(bytes);
  if (expectedSha256 && actualSha256 !== expectedSha256) {
    throw new Error(`安装包完整性校验失败（SHA-256 不匹配），已阻止写入损坏文件。期望：${expectedSha256.slice(0, 12)}… 实际：${actualSha256.slice(0, 12)}…`);
  }

  if (wantAutoInstall && !targetFile) {
    if (typeof localFileSystem.getTemporaryFolder === "function") {
      const tempFolder = await localFileSystem.getTemporaryFolder();
      if (tempFolder && typeof tempFolder.createFile === "function") {
        targetFile = await tempFolder.createFile(suggestedName, { overwrite: true });
      }
    }
    if (!targetFile && typeof localFileSystem.getFileForSaving === "function") {
      targetFile = await localFileSystem.getFileForSaving(suggestedName, { types: ["zip"] });
      if (!targetFile) {
        return { ok: false, cancelled: true, filePath: "", folderPath: "" };
      }
    }
    if (!targetFile) {
      throw new Error("无法创建临时安装包文件，请点击「前往下载页」手动下载");
    }
  }

  await targetFile.write(buffer, { format: storage.formats ? storage.formats.binary : undefined });
  const filePath = String(targetFile.nativePath || "");
  let autoInstallLaunched = false;
  let autoInstallCancelled = false;
  if (wantAutoInstall && filePath) {
    const launched = await nativeLauncher(filePath);
    autoInstallLaunched = launched === true;
    autoInstallCancelled = !autoInstallLaunched;
  }
  return {
    ok: true,
    cancelled: false,
    autoInstallLaunched,
    autoInstallCancelled,
    filePath,
    folderPath: getParentFolderPath(filePath),
    fileName: suggestedName,
    byteLength: bytes.length,
    sha256: actualSha256,
    verified: Boolean(expectedSha256)
  };
}
