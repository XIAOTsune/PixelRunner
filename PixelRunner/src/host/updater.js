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

const UPDATE_RANGE_CHUNK_BYTES = 512 * 1024;

function readResponseHeader(response, name) {
  try {
    if (!response || !response.headers) return "";
    if (typeof response.headers.get === "function") {
      return String(response.headers.get(name) || "").trim();
    }
    const lower = String(name || "").toLowerCase();
    for (const [k, v] of Object.entries(response.headers)) {
      if (String(k).toLowerCase() === lower) return String(v || "").trim();
    }
  } catch (_) {}
  return "";
}

function parseContentRangeHeader(value) {
  const match = String(value || "").trim().match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = match[3] === "*" ? 0 : Number(match[3]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  if (total && (!Number.isFinite(total) || total <= end)) return null;
  return { start, end, total };
}

function parseContentLengthHeader(value) {
  const parsed = Number(String(value || "").trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function concatChunks(chunks, totalLength) {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function readResponseBytesWithProgress(response, expectedSize, emitDownloadProgress) {
  const headerTotal = parseContentLengthHeader(readResponseHeader(response, "content-length"));
  const totalBytes = headerTotal || (Number.isFinite(Number(expectedSize)) && Number(expectedSize) > 0 ? Number(expectedSize) : 0);

  if (response && response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let loadedBytes = 0;
    let lastEmitAt = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || !value.byteLength) continue;
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        chunks.push(chunk);
        loadedBytes += chunk.byteLength;
        const now = Date.now();
        if (now - lastEmitAt >= 80 || (totalBytes > 0 && loadedBytes >= totalBytes)) {
          lastEmitAt = now;
          emitDownloadProgress(loadedBytes, totalBytes);
        }
      }
    } finally {
      try {
        reader.releaseLock?.();
      } catch (_) {}
    }
    const bytes = concatChunks(chunks, loadedBytes);
    emitDownloadProgress(bytes.byteLength, totalBytes || bytes.byteLength, true);
    return bytes;
  }

  emitDownloadProgress(0, totalBytes, false, true);
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  emitDownloadProgress(bytes.byteLength, totalBytes || bytes.byteLength, true);
  return bytes;
}

async function downloadUpdateBytesWithProgress({ url, expectedSize = 0, timeoutMs, emitDownloadProgress }) {
  const deadline = Date.now() + timeoutMs;
  const remainingTimeout = () => {
    const left = deadline - Date.now();
    if (left <= 1000) throw new Error(`请求超时（${Math.round(timeoutMs / 1000)}s）`);
    return left;
  };

  // Probe with a first Range chunk so even buffered native transports (WinHTTP / NSURLSession)
  // report real chunk-by-chunk byte progress on GitHub Releases / CDN downloads.
  const firstEnd = UPDATE_RANGE_CHUNK_BYTES - 1;
  let firstResponse = null;
  let rangeRejected = false;
  try {
    firstResponse = await fetchWithTimeout(
      url,
      {
        method: "GET",
        headers: {
          Accept: "application/octet-stream,*/*",
          Range: `bytes=0-${firstEnd}`
        }
      },
      remainingTimeout()
    );
    if ([400, 403, 416, 501].includes(Number(firstResponse && firstResponse.status))) {
      rangeRejected = true;
    }
  } catch (_) {
    rangeRejected = true;
  }

  if (rangeRejected || !firstResponse) {
    const fallbackResponse = await fetchWithTimeout(
      url,
      { method: "GET", headers: { Accept: "application/octet-stream,*/*" } },
      remainingTimeout()
    );
    if (!fallbackResponse.ok) {
      throw new Error(`下载更新包失败（HTTP ${fallbackResponse.status}）`);
    }
    return readResponseBytesWithProgress(fallbackResponse, expectedSize, emitDownloadProgress);
  }

  if (!firstResponse.ok) {
    throw new Error(`下载更新包失败（HTTP ${firstResponse.status}）`);
  }

  const contentRange = firstResponse.status === 206
    ? parseContentRangeHeader(readResponseHeader(firstResponse, "content-range"))
    : null;

  if (!contentRange || contentRange.start !== 0 || !contentRange.total) {
    return readResponseBytesWithProgress(firstResponse, expectedSize, emitDownloadProgress);
  }

  const totalBytes = contentRange.total;
  const firstChunk = new Uint8Array(await firstResponse.arrayBuffer());
  const expectedFirstLen = contentRange.end - contentRange.start + 1;
  if (firstChunk.byteLength !== expectedFirstLen) {
    // Unexpected partial length: fall back to a clean full GET.
    const fullResponse = await fetchWithTimeout(
      url,
      { method: "GET", headers: { Accept: "application/octet-stream,*/*" } },
      remainingTimeout()
    );
    if (!fullResponse.ok) {
      throw new Error(`下载更新包失败（HTTP ${fullResponse.status}）`);
    }
    return readResponseBytesWithProgress(fullResponse, expectedSize, emitDownloadProgress);
  }

  if (firstChunk.byteLength >= totalBytes) {
    emitDownloadProgress(firstChunk.byteLength, totalBytes, true);
    return firstChunk;
  }

  const out = new Uint8Array(totalBytes);
  out.set(firstChunk, 0);
  let loadedBytes = firstChunk.byteLength;
  emitDownloadProgress(loadedBytes, totalBytes);

  let activeUrl = (firstResponse.url && isSafeUpdateHttpsUrl(firstResponse.url)) ? firstResponse.url : url;
  while (loadedBytes < totalBytes) {
    const chunkEnd = Math.min(totalBytes - 1, loadedBytes + UPDATE_RANGE_CHUNK_BYTES - 1);
    const expectedChunkLen = chunkEnd - loadedBytes + 1;
    let chunkResponse;
    try {
      chunkResponse = await fetchWithTimeout(
        activeUrl,
        {
          method: "GET",
          headers: {
            Accept: "application/octet-stream,*/*",
            Range: `bytes=${loadedBytes}-${chunkEnd}`
          }
        },
        remainingTimeout()
      );
      if (!chunkResponse.ok && activeUrl !== url) {
        activeUrl = url;
        chunkResponse = await fetchWithTimeout(
          url,
          {
            method: "GET",
            headers: {
              Accept: "application/octet-stream,*/*",
              Range: `bytes=${loadedBytes}-${chunkEnd}`
            }
          },
          remainingTimeout()
        );
      }
    } catch (error) {
      if (activeUrl !== url) {
        activeUrl = url;
        chunkResponse = await fetchWithTimeout(
          url,
          {
            method: "GET",
            headers: {
              Accept: "application/octet-stream,*/*",
              Range: `bytes=${loadedBytes}-${chunkEnd}`
            }
          },
          remainingTimeout()
        );
      } else {
        throw error;
      }
    }

    if (!chunkResponse.ok) {
      throw new Error(`下载更新包失败（HTTP ${chunkResponse.status}）`);
    }

    const partRange = chunkResponse.status === 206
      ? parseContentRangeHeader(readResponseHeader(chunkResponse, "content-range"))
      : null;

    if (chunkResponse.status === 200 && !partRange) {
      return readResponseBytesWithProgress(chunkResponse, totalBytes, emitDownloadProgress);
    }
    if (!partRange || partRange.start !== loadedBytes || partRange.end !== chunkEnd || (partRange.total && partRange.total !== totalBytes)) {
      const fullResponse = await fetchWithTimeout(
        url,
        { method: "GET", headers: { Accept: "application/octet-stream,*/*" } },
        remainingTimeout()
      );
      if (!fullResponse.ok) {
        throw new Error(`下载更新包失败（HTTP ${fullResponse.status}）`);
      }
      return readResponseBytesWithProgress(fullResponse, totalBytes, emitDownloadProgress);
    }

    const partBytes = new Uint8Array(await chunkResponse.arrayBuffer());
    if (partBytes.byteLength !== expectedChunkLen) {
      throw new Error(`下载分片长度异常（预期 ${expectedChunkLen} 字节，实际 ${partBytes.byteLength} 字节）`);
    }
    out.set(partBytes, loadedBytes);
    loadedBytes += partBytes.byteLength;
    emitDownloadProgress(loadedBytes, totalBytes, loadedBytes >= totalBytes);
  }

  return out;
}

export async function downloadAppUpdatePackage(args = [], options = {}) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const onProgress = typeof options.onProgress === "function"
    ? options.onProgress
    : (typeof payload.onProgress === "function" ? payload.onProgress : null);
  const emitProgress = (progress) => {
    if (!onProgress) return;
    try {
      onProgress({
        timestamp: Date.now(),
        ...progress
      });
    } catch (_) {}
  };

  const url = String(payload.url || "").trim();
  if (!isSafeUpdateHttpsUrl(url)) {
    throw new Error("更新包下载地址无效，仅支持 HTTPS 链接");
  }
  const expectedSha256 = String(payload.expectedSha256 || "").trim().toLowerCase();
  if (expectedSha256 && !/^[0-9a-f]{64}$/.test(expectedSha256)) {
    throw new Error("更新包 SHA-256 校验值格式无效");
  }
  const expectedSize = Number.isFinite(Number(payload.expectedSize)) && Number(payload.expectedSize) > 0
    ? Number(payload.expectedSize)
    : 0;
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
    emitProgress({ phase: "preparing", percent: 2, loadedBytes: 0, totalBytes: expectedSize, indeterminate: true });
    targetFile = await localFileSystem.getFileForSaving(suggestedName, { types: ["zip"] });
    if (!targetFile) {
      emitProgress({ phase: "cancelled", percent: 0, loadedBytes: 0, totalBytes: expectedSize, indeterminate: false });
      return { ok: false, cancelled: true, filePath: "", folderPath: "" };
    }
  } else if (!localFileSystem) {
    throw new Error("当前运行环境不支持本地保存文件，请点击「前往下载页」使用浏览器下载");
  }

  const downloadStartedAt = Date.now();
  emitProgress({ phase: "connecting", percent: 4, loadedBytes: 0, totalBytes: expectedSize, indeterminate: true });
  const emitDownloadProgress = (loadedBytes, totalBytes, done = false, indeterminate = false) => {
    const safeLoaded = Math.max(0, Number(loadedBytes) || 0);
    const safeTotal = Math.max(0, Number(totalBytes) || 0);
    const elapsedSec = Math.max(0.05, (Date.now() - downloadStartedAt) / 1000);
    const speedBytesPerSec = safeLoaded > 0 ? Math.round(safeLoaded / elapsedSec) : 0;
    const ratio = safeTotal > 0 ? Math.min(1, safeLoaded / safeTotal) : (done ? 1 : 0);
    const percent = indeterminate && !done && safeTotal === 0
      ? 10
      : Math.min(88, Math.max(5, Math.round(5 + ratio * 83)));
    emitProgress({
      phase: "downloading",
      percent,
      loadedBytes: safeLoaded,
      totalBytes: safeTotal,
      speedBytesPerSec,
      indeterminate: Boolean(indeterminate && !done)
    });
  };

  const bytes = await downloadUpdateBytesWithProgress({
    url,
    expectedSize,
    timeoutMs,
    emitDownloadProgress
  });
  const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer
    : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

  emitProgress({ phase: "verifying", percent: 91, loadedBytes: bytes.length, totalBytes: bytes.length, indeterminate: false });
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    throw new Error("下载的文件不是有效的 ZIP 安装包（可能被网络代理拦截），建议改用浏览器打开下载页手动下载");
  }

  const actualSha256 = await computeSha256Hex(bytes);
  if (expectedSha256 && actualSha256 !== expectedSha256) {
    throw new Error(`安装包完整性校验失败（SHA-256 不匹配），已阻止写入损坏文件。期望：${expectedSha256.slice(0, 12)}… 实际：${actualSha256.slice(0, 12)}…`);
  }

  emitProgress({ phase: "writing", percent: 95, loadedBytes: bytes.length, totalBytes: bytes.length, indeterminate: false });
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
        emitProgress({ phase: "cancelled", percent: 0, loadedBytes: 0, totalBytes: bytes.length, indeterminate: false });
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
    emitProgress({ phase: "launching", percent: 98, loadedBytes: bytes.length, totalBytes: bytes.length, indeterminate: false });
    const launched = await nativeLauncher(filePath);
    autoInstallLaunched = launched === true;
    autoInstallCancelled = !autoInstallLaunched;
  }
  emitProgress({ phase: "done", percent: 100, loadedBytes: bytes.length, totalBytes: bytes.length, indeterminate: false });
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
