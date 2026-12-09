import { readHttpResultUrl } from "../../shared/result-url.js";
import { getNativeCloudErrorHint } from "../../shared/runninghub-error-hints.js";

export async function ensureDeps() {
  if (typeof require !== "function") {
    throw new Error("Photoshop host dependencies are unavailable");
  }

  const photoshop = require("photoshop");
  const uxp = require("uxp");
  if (!photoshop || !uxp || !uxp.storage) {
    throw new Error("Photoshop or UXP storage module is unavailable");
  }

  return {
    photoshop,
    storage: uxp.storage
  };
}

export async function deleteFileQuietly(file) {
  try {
    await file?.delete?.();
  } catch (_) {}
}

export async function writeBinaryFileVerified(tempFolder, fileName, buffer, formats) {
  const expectedLength = buffer?.byteLength || 0;
  if (!expectedLength) throw new Error("图片数据为空，无法写入临时文件");
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const attemptName = attempt === 1 ? fileName : fileName.replace(/(\.[^.]+)$/, `-r${attempt}$1`);
    let file;
    try {
      file = await tempFolder.createFile(attemptName, { overwrite: true });
      await file.write(buffer, { format: formats.binary });
      if (typeof file.getMetadata === "function") {
        const metadata = await file.getMetadata();
        const diskSize = metadata?.size == null ? NaN : Number(metadata.size);
        if (Number.isFinite(diskSize) && diskSize !== expectedLength) {
          throw new Error(`临时图片写入不完整（预期 ${expectedLength} 字节，实际 ${diskSize} 字节）`);
        }
      }
      return file;
    } catch (error) {
      lastError = error;
      await deleteFileQuietly(file);
    }
  }
  throw lastError;
}

function getResponseMimeType(response) {
  try {
    return String(response && response.headers && response.headers.get("content-type") || "")
      .split(";", 1)[0]
      .trim()
      .toLowerCase();
  } catch (_) {
    return "";
  }
}

function getDownloadHeader(response, name) {
  try {
    return String(response?.headers?.get(name) || "").trim();
  } catch (_) {
    return "";
  }
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function validateImageCompleteness(buffer, fileTypeOrExt) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 8) {
    return { valid: false, reason: "图片数据为空或过短" };
  }
  const bytes = new Uint8Array(buffer);
  const ext = String(
    typeof fileTypeOrExt === "string"
      ? fileTypeOrExt
      : fileTypeOrExt && fileTypeOrExt.extension
        ? fileTypeOrExt.extension
        : detectMagicImageType(bytes)
  ).trim().toLowerCase();

  if (ext === "png") {
    if (bytes.length < 33 || !bytesEqual(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      return { valid: false, reason: "PNG 文件头不完整" };
    }
    const view = new DataView(buffer);
    let offset = 8;
    let foundIend = false;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset);
      const nextOffset = offset + 12 + length;
      if (nextOffset > bytes.length) {
        return { valid: false, reason: `PNG 数据块被截断（需要 ${nextOffset} 字节，实际 ${bytes.length} 字节）` };
      }
      const type = asciiAt(bytes, offset + 4, 4);
      offset = nextOffset;
      if (type === "IEND") {
        foundIend = true;
        break;
      }
    }
    if (!foundIend) {
      return { valid: false, reason: "PNG 文件缺少 IEND 结束标记（下载可能被截断，意外遇到文件尾）" };
    }
    return { valid: true, reason: "" };
  }

  if (ext === "jpg" || ext === "jpeg") {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      return { valid: false, reason: "JPEG 文件头不完整" };
    }
    // Scan backward past optional trailing padding bytes for EOI marker (0xFF 0xD9)
    const scanStart = Math.max(2, bytes.length - 64);
    let foundEoi = false;
    for (let i = bytes.length - 2; i >= scanStart; i -= 1) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
        foundEoi = true;
        break;
      }
    }
    if (!foundEoi) {
      return { valid: false, reason: "JPEG 文件缺少 FFD9 结束标记（下载可能被截断，意外遇到文件尾）" };
    }
    return { valid: true, reason: "" };
  }

  if (ext === "webp") {
    if (bytes.length < 16 || asciiAt(bytes, 0, 4) !== "RIFF" || asciiAt(bytes, 8, 4) !== "WEBP") {
      return { valid: false, reason: "WebP 文件头不完整" };
    }
    const view = new DataView(buffer);
    const declaredSize = view.getUint32(4, true) + 8;
    if (bytes.length < declaredSize) {
      return { valid: false, reason: `WebP 文件被截断（声明 ${declaredSize} 字节，实际 ${bytes.length} 字节）` };
    }
    return { valid: true, reason: "" };
  }

  if (ext === "gif") {
    if (bytes.length < 14 || !["GIF87a", "GIF89a"].includes(asciiAt(bytes, 0, 6))) {
      return { valid: false, reason: "GIF 文件头不完整" };
    }
    if (bytes[bytes.length - 1] !== 0x3b) {
      return { valid: false, reason: "GIF 文件缺少结束标记（下载可能被截断）" };
    }
    return { valid: true, reason: "" };
  }

  if (ext === "bmp") {
    if (bytes.length < 26 || asciiAt(bytes, 0, 2) !== "BM") {
      return { valid: false, reason: "BMP 文件头不完整" };
    }
    const view = new DataView(buffer);
    const declaredSize = view.getUint32(2, true);
    if (declaredSize > 26 && bytes.length < declaredSize) {
      return { valid: false, reason: `BMP 文件被截断（声明 ${declaredSize} 字节，实际 ${bytes.length} 字节）` };
    }
    return { valid: true, reason: "" };
  }

  return { valid: true, reason: "" };
}

const RESULT_DOWNLOAD_RANGE_BYTES = 8 * 1024 * 1024;

function readContentLength(response) {
  const value = getDownloadHeader(response, "content-length");
  const length = /^\d+$/.test(value) ? Number(value) : 0;
  return Number.isSafeInteger(length) ? length : 0;
}

function readContentRange(response) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(getDownloadHeader(response, "content-range"));
  if (!match) return null;
  const [start, end, total] = match.slice(1).map(Number);
  if (![start, end, total].every(Number.isSafeInteger) || start > end || end >= total) return null;
  return { start, end, total };
}

function appendDownloadBytes(partial, bytes, end) {
  if (partial.received + bytes.byteLength > end) {
    const error = new Error("Failed to download result (invalid response length)");
    error.retryWithoutRange = true;
    throw error;
  }
  partial.chunks.push(bytes);
  partial.received += bytes.byteLength;
}

async function readDownloadBody(response, partial, expectedEnd) {
  if (partial && typeof response.body?.getReader === "function") {
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        appendDownloadBytes(partial, value, expectedEnd);
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    const buffer = await response.arrayBuffer();
    if (!partial) return buffer;
    appendDownloadBytes(partial, new Uint8Array(buffer), expectedEnd);
  }

  if (partial.received < expectedEnd) throw new Error("Failed to download result (truncated response body)");
  if (partial.received < partial.total) return null;
  if (partial.chunks.length === 1) {
    const bytes = partial.chunks[0];
    if (bytes.byteLength === bytes.buffer.byteLength) return bytes.buffer;
  }
  const bytes = new Uint8Array(partial.total);
  let offset = 0;
  for (const chunk of partial.chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

async function fetchBinaryAttempt(sourceUrl, timeoutMs, options, download) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const abort = () => controller?.abort();
  if (options.signal?.aborted) throw new Error("Request cancelled");
  options.signal?.addEventListener("abort", abort, { once: true });
  let timedOut = false;
  const timer = controller ? setTimeout(() => {
    timedOut = true;
    abort();
  }, timeoutMs) : 0;

  try {
    const previous = download.partial;
    const start = previous?.received || 0;
    const end = previous ? Math.min(previous.total - 1, start + RESULT_DOWNLOAD_RANGE_BYTES - 1) : RESULT_DOWNLOAD_RANGE_BYTES - 1;
    let headers = options.headers;
    if (download.useRanges) {
      headers = { ...headers, Range: "bytes=" + start + "-" + end };
      if (previous) headers["If-Range"] = previous.etag;
    }

    let response;
    try {
      response = await fetch(sourceUrl, {
        ...(headers && { headers }),
        signal: controller?.signal || options.signal,
        cache: "no-store",
        timeoutMs
      });
    } catch (error) {
      const hint = getNativeCloudErrorHint(error?.message);
      throw new Error(hint || "Failed to download result (network connection or access denied)");
    }
    if (!response.ok) {
      const error = new Error("Failed to download result (HTTP " + response.status + ")");
      error.status = response.status;
      error.retryWithoutRange = download.useRanges && [400, 405, 416, 501].includes(response.status);
      throw error;
    }

    const responseUrl = readHttpResultUrl(response.url) || sourceUrl;
    const contentEncoding = getDownloadHeader(response, "content-encoding").toLowerCase();
    const identity = !contentEncoding || contentEncoding === "identity";
    const etag = getDownloadHeader(response, "etag");
    const strongEtag = /^"[^"]*"$/.test(etag);
    const mimeType = getResponseMimeType(response) || (response.status === 206 ? previous?.mimeType : "") || "";
    const range = response.status === 206 ? readContentRange(response) : null;
    if (response.status === 206 && (!download.useRanges || !identity || !range ||
      range.start !== start || range.end > end ||
      (previous && (range.total !== previous.total || etag !== previous.etag || responseUrl !== previous.responseUrl)) ||
      (!strongEtag && range.end < range.total - 1))) {
      const error = new Error("Failed to download result (invalid partial response)");
      error.retryWithoutRange = download.useRanges;
      throw error;
    }

    const total = range?.total || (identity ? readContentLength(response) : 0);
    const expectedEnd = range ? range.end + 1 : total;
    // A full response supersedes any stored prefix, including when If-Range falls back to 200.
    const partial = (range && previous) || (strongEtag && total > 0 && {
      etag, total, responseUrl, mimeType, received: 0, chunks: []
    }) || null;
    download.partial = partial;
    const buffer = await readDownloadBody(response, partial, expectedEnd);
    if (!buffer) return null;
    download.partial = null;
    if (expectedEnd > 0 && (buffer.byteLength < expectedEnd || (range && buffer.byteLength !== total))) {
      throw new Error("Failed to download result (truncated response body)");
    }
    const detectedType = detectImageFileType(buffer, { mimeType, responseUrl, sourceUrl });
    if (detectedType) {
      const check = validateImageCompleteness(buffer, detectedType);
      if (!check.valid) throw new Error("Failed to download result (truncated image: " + check.reason + ")");
    } else if (options.requireImage) {
      throw new Error("Failed to download result (response is not a recognizable image)");
    }
    return { buffer, mimeType: detectedType?.mimeType || mimeType, responseUrl };
  } catch (error) {
    if (options.signal?.aborted) throw new Error("Request cancelled");
    if (timedOut) throw new Error("Failed to download result (timeout after " + Math.round(timeoutMs / 1000) + "s)");
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
    abort();
  }
}

export async function fetchBinaryWithMetadata(url, options = {}) {
  const sourceUrl = readHttpResultUrl(url);
  if (!sourceUrl) throw new Error("Failed to download result (invalid HTTP(S) URL)");
  const timeoutMs = Math.max(100, Number(options.timeoutMs) || 120000);
  const deadline = Date.now() + timeoutMs;
  const maxAttempts = Math.min(4, Math.max(1, Number(options.maxAttempts) || 3));
  const download = { partial: null, useRanges: false };
  let rangesRejected = false;
  let failures = 0;
  let lastError;

  while (Date.now() < deadline) {
    try {
      const result = await fetchBinaryAttempt(sourceUrl, deadline - Date.now(), options, download);
      if (result) return result;
      failures = 0;
    } catch (error) {
      lastError = error;
      if (options.signal?.aborted) throw error;
      if (error.retryWithoutRange && download.useRanges) {
        download.partial = null;
        download.useRanges = false;
        rangesRejected = true;
        continue;
      }
      const message = String(error?.message || "");
      const retryable = /truncated|invalid (?:partial response|response length)|end.of.file|文件尾|截断|timeout|timed out|network|fetch failed|terminated|http (?:408|429|5\d\d)/i
        .test(message) || Boolean(getNativeCloudErrorHint(message)) || (error instanceof TypeError && !error.status);
      failures += 1;
      const delay = failures === 1 ? 600 : 1500;
      if (!retryable || failures >= maxAttempts || Date.now() + delay >= deadline) throw error;
      if (rangesRejected || !download.partial?.received) download.partial = null;
      download.useRanges = !rangesRejected;
      console.warn("[PixelRunner/Download] attempt " + failures + "/" + maxAttempts + " failed (" + message + "), retrying...");
      await waitMs(delay);
    }
  }
  throw lastError || new Error("Failed to download result (timeout)");
}

export async function fetchBinary(url) {
  const result = await fetchBinaryWithMetadata(url);
  return result.buffer;
}

const IMAGE_FILE_TYPES = {
  png: { extension: "png", mimeType: "image/png" },
  jpg: { extension: "jpg", mimeType: "image/jpeg" },
  webp: { extension: "webp", mimeType: "image/webp" },
  gif: { extension: "gif", mimeType: "image/gif" },
  bmp: { extension: "bmp", mimeType: "image/bmp" },
  tif: { extension: "tif", mimeType: "image/tiff" },
  avif: { extension: "avif", mimeType: "image/avif" },
  heic: { extension: "heic", mimeType: "image/heic" }
};

function bytesEqual(bytes, offset, values) {
  return values.every((value, index) => bytes[offset + index] === value);
}

function asciiAt(bytes, offset, length) {
  if (offset < 0 || offset + length > bytes.length) return "";
  let text = "";
  for (let index = offset; index < offset + length; index += 1) {
    text += String.fromCharCode(bytes[index]);
  }
  return text;
}

function detectMagicImageType(bytes) {
  if (bytesEqual(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (bytesEqual(bytes, 0, [0xff, 0xd8, 0xff])) return "jpg";
  if (asciiAt(bytes, 0, 4) === "RIFF" && asciiAt(bytes, 8, 4) === "WEBP") return "webp";
  if (["GIF87a", "GIF89a"].includes(asciiAt(bytes, 0, 6))) return "gif";
  if (asciiAt(bytes, 0, 2) === "BM") return "bmp";
  if (
    bytesEqual(bytes, 0, [0x49, 0x49, 0x2a, 0x00]) ||
    bytesEqual(bytes, 0, [0x4d, 0x4d, 0x00, 0x2a])
  ) return "tif";
  if (asciiAt(bytes, 4, 4) === "ftyp") {
    const brand = asciiAt(bytes, 8, 4).toLowerCase();
    if (["avif", "avis"].includes(brand)) return "avif";
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) return "heic";
  }
  return "";
}

function looksLikeErrorText(bytes) {
  const sample = asciiAt(bytes, 0, Math.min(bytes.length, 256))
    .replace(/^\u00ef\u00bb\u00bf/, "")
    .trimStart()
    .toLowerCase();
  return /^(?:<|\{|\[)/.test(sample);
}

function getImageTypeFromMimeType(value) {
  const mimeType = String(value || "").split(";", 1)[0].trim().toLowerCase();
  if (["image/jpeg", "image/jpg", "image/pjpeg"].includes(mimeType)) return "jpg";
  if (["image/tiff", "image/tif"].includes(mimeType)) return "tif";
  return Object.keys(IMAGE_FILE_TYPES).find((key) => IMAGE_FILE_TYPES[key].mimeType === mimeType) || "";
}

function getImageTypeFromUrl(value) {
  const match = String(value || "").match(/\.([a-z0-9]+)(?:[?#]|$)/i);
  if (!match) return "";
  const extension = match[1].toLowerCase();
  if (["jpg", "jpeg", "jpe", "jfif"].includes(extension)) return "jpg";
  if (["tif", "tiff"].includes(extension)) return "tif";
  return Object.prototype.hasOwnProperty.call(IMAGE_FILE_TYPES, extension) ? extension : "";
}

export function detectImageFileType(buffer, hints = {}) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 4) return null;
  const bytes = new Uint8Array(buffer);
  const magicType = detectMagicImageType(bytes);
  if (magicType) return { ...IMAGE_FILE_TYPES[magicType], detectedBy: "signature" };
  if (looksLikeErrorText(bytes)) return null;

  const mimeType = String(hints.mimeType || "").trim().toLowerCase();
  if (mimeType && !mimeType.startsWith("image/") && mimeType !== "application/octet-stream") return null;
  const hintedType =
    getImageTypeFromMimeType(mimeType) ||
    getImageTypeFromUrl(hints.responseUrl) ||
    getImageTypeFromUrl(hints.sourceUrl);
  return hintedType ? { ...IMAGE_FILE_TYPES[hintedType], detectedBy: "metadata" } : null;
}

function normalizeBase64Text(base64) {
  return String(base64 || "").trim().replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
}

export function parseDataUrl(dataUrl) {
  const match = String(dataUrl || "").trim().match(/^data:([^;,]+)?;base64,(.+)$/i);
  if (!match) return null;
  return {
    mimeType: String(match[1] || "application/octet-stream"),
    base64: String(match[2] || "")
  };
}

export function base64ToArrayBuffer(base64) {
  const normalized = normalizeBase64Text(base64);
  if (!normalized) throw new Error("Base64 payload is empty");
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}
