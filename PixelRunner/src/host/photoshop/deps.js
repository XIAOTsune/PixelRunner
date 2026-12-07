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

function getExpectedContentLength(response) {
  try {
    const encoding = String(response && response.headers && response.headers.get("content-encoding") || "")
      .trim()
      .toLowerCase();
    if (encoding && encoding !== "identity") return 0;
    const raw = String(response && response.headers && response.headers.get("content-length") || "").trim();
    if (!raw || !/^\d+$/.test(raw)) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch (_) {
    return 0;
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

async function fetchBinaryAttempt(sourceUrl, timeoutMs) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  let timedOut = false;
  const timer = controller
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
    : 0;

  try {
    let response;
    try {
      response = await fetch(sourceUrl, { signal: controller?.signal, cache: "no-store" });
    } catch (error) {
      const hint = getNativeCloudErrorHint(error?.message);
      throw new Error(hint || "Failed to download result (network connection or access denied)");
    }
    if (!response.ok) {
      throw new Error(`Failed to download result (HTTP ${response.status})`);
    }
    const buffer = await response.arrayBuffer();
    const expectedLength = getExpectedContentLength(response);
    if (expectedLength > 0 && buffer.byteLength < expectedLength) {
      throw new Error(
        `Failed to download result (truncated download: expected ${expectedLength} bytes, received ${buffer.byteLength} bytes)`
      );
    }
    const mimeType = getResponseMimeType(response);
    const responseUrl = readHttpResultUrl(response.url) || sourceUrl;
    const detectedType = detectImageFileType(buffer, { mimeType, responseUrl, sourceUrl });
    if (detectedType) {
      const check = validateImageCompleteness(buffer, detectedType);
      if (!check.valid) {
        throw new Error(`Failed to download result (truncated image: ${check.reason})`);
      }
    }
    return {
      buffer,
      mimeType,
      responseUrl
    };
  } catch (error) {
    if (timedOut) {
      throw new Error(`Failed to download result (timeout after ${Math.round(timeoutMs / 1000)}s)`);
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchBinaryWithMetadata(url, options = {}) {
  const sourceUrl = readHttpResultUrl(url);
  if (!sourceUrl) throw new Error("Failed to download result (invalid HTTP(S) URL)");
  const timeoutMs = Math.max(5000, Number(options.timeoutMs) || 120000);
  const maxAttempts = Math.min(4, Math.max(1, Number(options.maxAttempts) || 3));
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fetchBinaryAttempt(sourceUrl, timeoutMs);
    } catch (error) {
      lastError = error;
      const msg = String(error && error.message || "").toLowerCase();
      const isTruncatedOrTransient =
        msg.includes("truncated") ||
        msg.includes("end-of-file") ||
        msg.includes("文件尾") ||
        msg.includes("截断") ||
        msg.includes("network connection") ||
        msg.includes("http 5") ||
        msg.includes("http 429") ||
        msg.includes("http 408");
      if (!isTruncatedOrTransient || attempt >= maxAttempts) {
        throw error;
      }
      console.warn(`[PixelRunner/Download] attempt ${attempt}/${maxAttempts} failed (${error.message}), retrying...`);
      await waitMs(attempt === 1 ? 600 : 1500);
    }
  }
  throw lastError || new Error("Failed to download result");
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
