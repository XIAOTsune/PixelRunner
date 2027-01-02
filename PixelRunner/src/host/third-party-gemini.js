import { arrayBufferToBase64, base64ToArrayBuffer as decodeBuffer, normalizeBase64Text, parseUploadDataUrl } from "../shared/binary-base64.js";
import { parseJsonSafe } from "../shared/http-utils.js";
import {
  buildGeminiGenerateRequest,
  buildGeminiModelsRequest,
  buildMomoMidjourneyImageRequest,
  buildMomoMidjourneyImagineRequest,
  buildMomoMidjourneyTaskRequest,
  buildNewApiMidjourneyImageGenerationRequest,
  buildNewApiMidjourneyImageStatusRequest,
  buildMaiguangLayeredBanana3Request,
  buildNewApiChatRequest,
  buildNewApiModelsRequest,
  buildNewApiPricingRequest,
  buildOpenAiImageGenerateRequest,
  classifyNewApiModels,
  extractGeminiErrorText,
  getNewApiEndpoint,
  getMaiguangV9Options,
  getMidjourneyProtocol,
  getMidjourneyReferenceData,
  getMomoMidjourneyReferenceLinks,
  getMomoReferenceUrls,
  MOMO_MJ_REFERENCES,
  MOMO_SERVICE_ENDPOINTS,
  getOpenAiImageQuality,
  getOpenAiImageSize,
  getOpenAiImageSizeTier,
  isMaiguangChannel,
  isMaiguangLayeredBanana3Model,
  isBanana3Model,
  isMaiguangMidjourneyModel,
  isMaiguangV9Model,
  isMidjourneyProxyModel,
  isOfficialGoogleGeminiChannel,
  isOfficialOpenAiChannel,
  isOpenAiImageProtocolModel,
  isPureGeminiProtocol,
  normalizeCustomApiFormat,
  normalizeGeminiBackground,
  normalizeGeminiFailure,
  normalizeGeminiModelId,
  isMomoMidjourneyModel,
  isMomoNonCallableModel,
  isMomoChannel,
  normalizeMomoModelId,
  parseGeminiImageResponse,
  parseGeminiModelsResponse,
  parseGeminiTextResponse,
  parseNewApiChatResponse,
  parseNewApiModelsResponse,
  parseNewApiPricingResponse,
  parseOpenAiImageResponse
} from "../shared/gemini-config.js";
import { getThirdPartyGenerationTimeoutMs } from "../shared/third-party-timeout.js";
import { detectImageFileType, ensureDeps, fetchBinaryWithMetadata, validateImageCompleteness, writeBinaryFileVerified } from "./photoshop/deps.js";
import {
  BRIDGE_MULTI_ITEM_INLINE_PREVIEW_MAX_CHARS,
  BRIDGE_TRANSFER_INLINE_LIMIT_CHARS,
  applyBatchInlinePreviewBudget,
  stageDownloadTransfer
} from "./bridge-transfer.js";

const geminiTaskControllers = new Map();
const geminiTaskResults = new Map();
const momoPolls = new Map();
const newApiMidjourneyImagePolls = new Map();
const GEMINI_RESULT_TTL_MS = 30 * 60 * 1000;
const MAX_DATA_URL_FALLBACK_LENGTH = 48 * 1024 * 1024;
const MAX_INLINE_PREVIEW_DATA_URL_LENGTH = BRIDGE_TRANSFER_INLINE_LIMIT_CHARS;

function parseInlineImage(value) {
  const parsed = parseUploadDataUrl(value, "image/png");
  return parsed ? { mimeType: parsed.mimeType, data: parsed.base64 } : null;
}

function base64ToArrayBuffer(base64) {
  const normalized = normalizeBase64Text(base64);
  if (!normalized) throw new Error("Gemini 图片 Base64 数据无效");
  return decodeBuffer(normalized);
}

function extractImageDimensionsFromBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at offsets 16..23
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    const width = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    const height = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  // JPEG: FF D8 ... SOF marker (C0..C3, C5..C7, C9..CB, CD..CF)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.length) break;
      const marker = bytes[offset];
      offset += 1;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
      if (offset + 2 > bytes.length) break;
      const segmentLength = (bytes[offset] << 8) | bytes[offset + 1];
      if (segmentLength < 2) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 7 < bytes.length) {
        const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
        const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset += segmentLength;
    }
    return null;
  }
  // WebP: RIFF....WEBP (VP8X / VP8L / VP8 )
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === "VP8X" && bytes.length >= 30) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      const width = 1 + (b0 | ((b1 & 0x3f) << 8));
      const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === "VP8 " && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
      const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
  }
  return null;
}

function extractImageDimensionsFromBase64(base64) {
  try {
    const normalized = normalizeBase64Text(base64);
    if (!normalized) return null;
    // Reading the first 64 KB of base64 (~48 KB binary) is enough for PNG/WebP and almost all JPEG SOF headers.
    const prefixLen = Math.min(normalized.length, 65536);
    const alignedLen = prefixLen - (prefixLen % 4);
    const slice = alignedLen >= 4 ? normalized.slice(0, alignedLen) : normalized;
    const binary = atob(slice);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return extractImageDimensionsFromBytes(bytes);
  } catch (_) {
    return null;
  }
}

function attachImageDimensions(inline, source = null) {
  if (!inline || !inline.data) return inline;
  const metaWidth = Number(source && (source.width || source.uploadWidth || source.originalWidth));
  const metaHeight = Number(source && (source.height || source.uploadHeight || source.originalHeight));
  if (Number.isFinite(metaWidth) && Number.isFinite(metaHeight) && metaWidth > 0 && metaHeight > 0) {
    return { ...inline, width: metaWidth, height: metaHeight };
  }
  const detected = extractImageDimensionsFromBase64(inline.data);
  return detected ? { ...inline, width: detected.width, height: detected.height } : inline;
}

async function imageValueToInlineData(value) {
  if (!value) return null;
  if (typeof value === "string") {
    const dataUrl = parseInlineImage(value);
    if (dataUrl) return attachImageDimensions(dataUrl);
    if (/^https?:\/\//i.test(value.trim())) return attachImageDimensions(await fetchImageAsInlineData(value.trim()));
    return null;
  }
  if (typeof value !== "object") return null;
  const dataUrl = parseInlineImage(value.dataUrl || value.uploadDataUrl);
  if (dataUrl) return attachImageDimensions(dataUrl, value);
  const data = normalizeBase64Text(value.base64 || value.uploadBase64);
  if (data) return attachImageDimensions({ mimeType: String(value.mimeType || value.uploadMimeType || "image/png"), data }, value);
  const url = String(value.url || "").trim();
  return /^https?:\/\//i.test(url) ? attachImageDimensions(await fetchImageAsInlineData(url), value) : null;
}

function readMidjourneyReference(value, label, maxMiB) {
  if (!value) return null;
  const source = typeof value === "string" ? value : getMidjourneyReferenceData(value) || value.url;
  const text = String(source || "").trim();
  if (!text) throw new Error(`${label}缺少图片数据，请重新捕获或导入`);
  if (/^https?:\/\/[^\s/]+(?:\/\S*)?$/i.test(text)) return { url: text };
  const data = normalizeBase64Text(text.replace(/^data:[^,]*;base64,/i, ""));
  const byteLength = data.length / 4 * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  if (byteLength > maxMiB * 1024 * 1024) throw new Error(`${label}超过 ${maxMiB} MiB`);
  let buffer;
  try {
    buffer = base64ToArrayBuffer(data);
  } catch (_) {
    throw new Error(`${label}的 Base64 数据无效`);
  }
  const type = detectImageFileType(buffer);
  if (!type || !["png", "jpg", "webp"].includes(type.extension)) {
    throw new Error(`${label}仅支持 PNG、JPEG 或 WebP`);
  }
  const dimensions = extractImageDimensionsFromBytes(new Uint8Array(buffer));
  if (!dimensions || !validateImageCompleteness(buffer, type).valid) throw new Error(`${label}数据不完整或已损坏`);
  return { buffer, mimeType: type.mimeType, ...dimensions };
}

function readMaiguangV9Reference(value, index) {
  const label = `麦光 V9 参考图 ${index + 1}`;
  const image = readMidjourneyReference(value, label, 30);
  if (!image?.buffer) return image;
  const { width, height } = image;
  if (width > 16384 || height > 16384 || width * height > 33554432) {
    throw new Error(`${label}尺寸超限，宽高各不能超过 16384 像素，总像素不能超过 33554432`);
  }
  return image;
}

async function prepareMaiguangV9Request(params, inputs, options) {
  // Some UXP hosts cannot abort an in-flight fetch. Still stop before any subsequent request.
  const checkCancelled = () => {
    if (options.controller?.signal.aborted || geminiTaskResults.get(options.taskId)?.status === "CANCELLED") {
      const error = new Error("任务已取消");
      error.code = "cancelled";
      throw error;
    }
  };
  const config = {
    ...params, speed: inputs.speed, style: inputs.style, hd: inputs.hd,
    mainImageRole: inputs.mainImageRole, responseFormat: inputs.response_format
  };
  getMaiguangV9Options(config); // Validate all choices and images before sharing any bytes.
  const references = [inputs.mainImage, inputs.referenceImage2 || inputs.referenceImage,
    inputs.referenceImage3, inputs.referenceImage4].map(readMaiguangV9Reference);
  const uploadUrl = getNewApiEndpoint(params.apiUrl, "/v1/images/references/v9");
  const referenceImages = [];
  // Keep empty slots so a missing main image cannot change the role of the next image.
  for (const [index, image] of references.entries()) {
    if (!image?.buffer) {
      referenceImages.push(image?.url || "");
      continue;
    }
    if (uploadUrl !== "https://maiguang.top/v1/images/references/v9") {
      throw new Error("麦光 V9 临时传图仅支持 https://maiguang.top，请检查站点地址");
    }
    checkCancelled();
    const { json } = await fetchGeminiJson({
      url: uploadUrl,
      options: {
        method: "POST", redirect: "error",
        headers: { Authorization: `Bearer ${params.apiKey}`, "Content-Type": image.mimeType },
        body: image.buffer
      }
    }, options);
    checkCancelled();
    if (typeof json.path !== "string" || !/^\/pg-media\/[\da-fA-F]{32}\.(?:png|jpg|webp)$/.test(json.path)) {
      throw new Error(`麦光 V9 参考图 ${index + 1} 上传未返回有效的临时图片路径`);
    }
    referenceImages.push(`https://maiguang.top${json.path}`);
  }
  return buildOpenAiImageGenerateRequest({ ...config, referenceImages });
}

async function fetchImageAsInlineData(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`读取 Gemini 参考图失败（HTTP ${response.status}）`);
  const buffer = await response.arrayBuffer();
  const mimeType = String(response.headers && response.headers.get("content-type") || "image/png").split(";")[0].trim() || "image/png";
  return { mimeType, data: arrayBufferToBase64(buffer) };
}

function getTimeoutMs(payload, fallbackMs = 180000) {
  const explicit = Number(payload && payload.timeoutMs);
  if (Number.isFinite(explicit) && explicit > 0) return Math.max(100, explicit);
  const seconds = Number(payload && payload.settings && payload.settings.timeout || payload && payload.timeout);
  return Math.max(10000, (Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : fallbackMs));
}

async function fetchGeminiJson(request, options = {}) {
  const controller = options.controller || (typeof AbortController !== "undefined" ? new AbortController() : null);
  const effectiveTimeoutMs = Math.max(100, Number(options.timeoutMs) || 180000);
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
    const response = await fetch(request.url, {
      ...request.options,
      timeoutMs: effectiveTimeoutMs,
      signal: controller ? controller.signal : undefined
    });
    const rawText = await response.text();
    const json = parseJsonSafe(rawText);
    const headers = request.options && request.options.headers || {};
    const apiKey = String(headers.Authorization || headers["x-goog-api-key"] || "").replace(/^Bearer\s+/i, "");
    if (!response.ok) {
      const failure = normalizeGeminiFailure({ status: response.status, json, rawText, apiKey });
      const error = new Error(failure.message);
      error.code = failure.code;
      error.status = failure.status;
      error.httpStatus = failure.status;
      throw error;
    }
    if (!json || typeof json !== "object") throw new Error("Gemini 返回了无法解析的 JSON 数据");
    const taskFailed = options.allowTaskFailure && MJ_FAILED_STATUSES.has(String(json.status || "").trim().toUpperCase());
    if (json.error && !taskFailed) {
      const failure = normalizeGeminiFailure({ status: Number(json.error.code) || 0, json, rawText, apiKey });
      const error = new Error(failure.message);
      error.code = failure.code;
      error.httpStatus = failure.status;
      throw error;
    }
    return {
      json,
      rawText,
      requestId: String(
        (response.headers && (response.headers.get("x-oneapi-request-id") || response.headers.get("x-request-id"))) || ""
      ).trim()
    };
  } catch (error) {
    const cancelled = Boolean(controller && controller.signal.aborted && !timedOut);
    if (!timedOut && !cancelled && typeof error?.code === "string") throw error;
    const failure = normalizeGeminiFailure({ error, timedOut, cancelled });
    const normalized = new Error(failure.message);
    normalized.code = failure.code;
    throw normalized;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function cleanupExpiredResults() {
  const now = Date.now();
  for (const [taskId, result] of geminiTaskResults.entries()) {
    if (now - Number(result.createdAt || 0) > GEMINI_RESULT_TTL_MS) geminiTaskResults.delete(taskId);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

function getImageFileExtension(mimeType) {
  const normalized = String(mimeType || "").toLowerCase();
  if (normalized.includes("jpeg") || normalized.includes("jpg")) return "jpg";
  if (normalized.includes("webp")) return "webp";
  return "png";
}

async function writeGeminiImageToTemporaryFile(image, taskId) {
  const { storage } = await ensureDeps();
  if (!storage || !storage.localFileSystem) throw new Error("UXP 临时文件系统不可用");
  const tempFolder = await storage.localFileSystem.getTemporaryFolder();
  const buffer = base64ToArrayBuffer(image.data);
  const fileType = detectImageFileType(buffer);
  if (!fileType || !["png", "jpg", "webp"].includes(fileType.extension)) {
    throw new Error("第三方返回的内容无法识别为 PNG、JPEG 或 WebP");
  }
  const completeness = validateImageCompleteness(buffer, fileType);
  if (!completeness.valid) throw new Error(`第三方图片数据不完整：${completeness.reason}`);
  const safeTaskId = String(taskId || Date.now()).replace(/[^a-z0-9_-]+/gi, "-").slice(-64);
  const file = await writeBinaryFileVerified(tempFolder, `pixelrunner-gemini-${safeTaskId}.${fileType.extension}`, buffer, storage.formats);
  return { filePath: String(file.nativePath || ""), mimeType: fileType.mimeType, byteLength: buffer.byteLength };
}

async function createGeminiDelivery(image, taskId, options = {}) {
  const maxPreviewChars = Number.isFinite(Number(options.maxInlinePreviewChars))
    ? Math.max(0, Number(options.maxInlinePreviewChars))
    : MAX_INLINE_PREVIEW_DATA_URL_LENGTH;
  const inlinePreviewDataUrl = image && typeof image.dataUrl === "string" && image.dataUrl.length <= maxPreviewChars
    ? image.dataUrl
    : "";
  try {
    const stored = await writeGeminiImageToTemporaryFile(image, taskId);
    if (stored.filePath) {
      return {
        ...stored,
        dataUrl: "",
        previewDataUrl: inlinePreviewDataUrl,
        delivery: "temp-file"
      };
    }
  } catch (_) {}
  if (image.dataUrl.length > MAX_DATA_URL_FALLBACK_LENGTH) {
    throw new Error("Gemini 已返回大图，但宿主临时文件写入失败；为避免消息通道超限，已停止传递结果");
  }
  return {
    filePath: "",
    dataUrl: image.dataUrl,
    previewDataUrl: image.dataUrl,
    mimeType: image.mimeType,
    byteLength: Math.floor(image.data.length * 0.75),
    delivery: "data-url"
  };
}

export async function readThirdPartyGeminiTempPreview(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const requestedPath = String(payload.filePath || "").trim();
  if (!requestedPath) throw new Error("缺少临时图片路径");
  const { storage } = await ensureDeps();
  if (!storage || !storage.localFileSystem) throw new Error("UXP 临时文件系统不可用");
  const tempFolder = await storage.localFileSystem.getTemporaryFolder();
  const baseName = requestedPath.split(/[\\/]/).pop() || "";
  if (!/^pixelrunner-(?:gemini|result)-[a-z0-9_-]+\.(?:png|jpe?g|webp)$/i.test(baseName)) {
    throw new Error("不支持读取非 PixelRunner 临时图片文件");
  }
  const entry = await tempFolder.getEntry(baseName);
  if (entry && entry.nativePath) {
    const normalizePath = (value) => String(value).replace(/\\/g, "/").toLowerCase();
    if (normalizePath(entry.nativePath) !== normalizePath(requestedPath)) {
      throw new Error("临时图片路径不匹配");
    }
  }
  const buffer = await entry.read({ format: storage.formats.binary });
  const ext = baseName.split(".").pop().toLowerCase();
  const mimeType = String(payload.mimeType || ((ext === "jpg" || ext === "jpeg") ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png")).trim() || "image/png";
  const base64 = arrayBufferToBase64(buffer);
  const dataUrl = `data:${mimeType};base64,${base64}`;
  if (dataUrl.length <= BRIDGE_TRANSFER_INLINE_LIMIT_CHARS) {
    return { ok: true, mimeType, dataUrl, transfer: null };
  }
  return {
    ok: true,
    mimeType,
    dataUrl: "",
    transfer: stageDownloadTransfer({ base64, mimeType })
  };
}

function getConfig(payload) {
  return payload && payload.config && typeof payload.config === "object" ? payload.config : {};
}

async function fetchGeminiBinary(request, options = {}) {
  try {
    return await fetchBinaryWithMetadata(request.url, {
      headers: request.options?.headers,
      signal: options.controller?.signal,
      timeoutMs: options.timeoutMs,
      requireImage: true
    });
  } catch (error) {
    const failure = normalizeGeminiFailure({ error, status: error.status, cancelled: options.controller?.signal.aborted });
    const normalized = new Error(failure.message);
    normalized.code = failure.code;
    normalized.status = failure.status;
    throw normalized;
  }
}

const MJ_RUNNING_STATUSES = new Set(["NOT_START", "SUBMITTED", "IN_PROGRESS", "RUNNING", "QUEUED", "PENDING", "MODAL", "PROCESSING"]);
const MJ_SUCCESS_STATUSES = new Set(["SUCCESS", "SUCCEEDED", "COMPLETED", "COMPLETE", "DONE", "FINISHED"]);
const MJ_FAILED_STATUSES = new Set(["FAILURE", "FAILED", "ERROR", "CANCELLED", "CANCELED", "REJECTED", "TIMEOUT", "TIMED_OUT"]);

function getMidjourneyModel(payload) {
  const inputs = payload && payload.inputs && typeof payload.inputs === "object" ? payload.inputs : {};
  const config = getConfig(payload);
  const channelId = String(config.channelId || payload && payload.channelId || "").trim().toLowerCase();
  const apiUrl = String(config.apiUrl || payload && payload.apiUrl || "").trim();
  const apiFormat = normalizeCustomApiFormat(config.apiFormat || payload && payload.apiFormat);
  if (isPureGeminiProtocol(channelId, apiUrl, apiFormat)) return "";
  const model = normalizeGeminiModelId(inputs.model || config.selectedModel);
  return isMidjourneyProxyModel(model, channelId, apiUrl) ? model : "";
}

function getMidjourneyTaskId(value) {
  if (!value || typeof value !== "object") return "";
  const data = value.data && typeof value.data === "object" ? value.data : {};
  return String(value.result || value.taskId || value.task_id || value.id || data.result || data.taskId || data.task_id || data.id || "").trim();
}

function getMidjourneyImageUrls(value) {
  if (!value || typeof value !== "object") return [];
  const data = value.data && typeof value.data === "object" ? value.data : {};
  const properties = value.properties && typeof value.properties === "object" ? value.properties : {};
  const propertyImages = Array.isArray(properties.images) ? properties.images : [];
  const dataProperties = data.properties && typeof data.properties === "object" ? data.properties : {};
  const dataImages = Array.isArray(dataProperties.images) ? dataProperties.images : [];
  const topImageUrls = Array.isArray(value.imageUrls) ? value.imageUrls : [];
  const dataImageUrls = Array.isArray(data.imageUrls) ? data.imageUrls : [];
  const candidates = [
    ...propertyImages,
    ...dataImages,
    ...topImageUrls,
    ...dataImageUrls,
    value.imageUrl,
    value.image_url,
    value.url,
    value.outputUrl,
    value.output_url,
    data.imageUrl,
    data.image_url,
    data.url,
    data.outputUrl,
    data.output_url,
    data.image,
    data.image_url_proxy,
    dataProperties.imageUrl,
    dataProperties.image_url
  ];
  const seen = new Set();
  const urls = [];
  candidates.forEach((item) => {
    const resolved = (!item || typeof item !== "object")
      ? String(item || "").trim()
      : String(item.url || item.imageUrl || item.image_url || item.outputUrl || item.output_url || "").trim();
    if (!/^https?:\/\//i.test(resolved) || seen.has(resolved)) return;
    seen.add(resolved);
    urls.push(resolved);
  });
  return urls;
}

function normalizeMidjourneyStatus(value, taskId) {
  const data = value && value.data && typeof value.data === "object" ? value.data : {};
  const status = String(value && (value.status || value.state || value.data && (value.data.status || value.data.state)) || "").trim().toUpperCase();
  const outputUrls = getMidjourneyImageUrls(value);
  const outputUrl = outputUrls[0] || "";
  const progress = String(value && (value.progress || data.progress) || "").trim();
  const explicitCompletedFlag = Boolean(value && (value.isCompleted === true || value.completed === true || data.isCompleted === true || data.completed === true));
  const isExplicitRunning = MJ_RUNNING_STATUSES.has(status);
  const failed = MJ_FAILED_STATUSES.has(status);
  // Midjourney proxies often populate a blurry preview imageUrl while status is still IN_PROGRESS.
  // Never mark a task completed while its status explicitly indicates it is still running.
  const completed = !isExplicitRunning && !failed && (explicitCompletedFlag || MJ_SUCCESS_STATUSES.has(status) || (!status && Boolean(outputUrl)));
  const stillRunning = !completed && !failed;
  const message = String(value && (value.failReason || value.error || value.message || value.description || value.data && (value.data.failReason || value.data.message)) || "").trim();
  return {
    ok: Boolean(completed && outputUrl && !failed),
    taskId,
    status: status || (completed ? "SUCCESS" : failed ? "FAILED" : "IN_PROGRESS"),
    progress,
    outputUrl: completed ? outputUrl : "",
    outputUrls: completed ? outputUrls : [],
    failed: failed || (completed && !outputUrl),
    stillRunning,
    message: message || (completed && !outputUrl ? "Midjourney 任务已完成，但未返回图片地址" : ""),
    raw: value || null
  };
}

function isMidjourneyTaskPayload(payload) {
  return Boolean(getMidjourneyModel(payload));
}

function isNewApiMidjourneyImagePayload(payload) {
  const config = getConfig(payload);
  const channelId = String(config.channelId || payload && payload.channelId || "").trim().toLowerCase();
  const apiUrl = String(config.apiUrl || payload && payload.apiUrl || "").trim();
  const inputs = payload && payload.inputs && typeof payload.inputs === "object" ? payload.inputs : {};
  const apiFormat = normalizeCustomApiFormat(config.apiFormat || payload && payload.apiFormat);
  const model = normalizeMomoModelId(inputs.model || config.selectedModel);
  return isMomoMidjourneyModel(model) &&
    getMidjourneyProtocol(model, channelId, apiUrl, apiFormat) === "newapi-openai-images";
}

async function prepareMomoMidjourneyRequest(params, remainingMs) {
  // Validate the complete form and all files before sending any reference to Momo.
  const request = buildNewApiMidjourneyImageGenerationRequest(params);
  const uploads = [];
  for (const ref of MOMO_MJ_REFERENCES) {
    const data = getMidjourneyReferenceData(params[ref.imageKey]);
    if (!data) continue;
    const label = `墨墨 ${ref.zh}参考图`;
    const image = readMidjourneyReference(data, label, 20);
    if (!image?.buffer) throw new Error(`${label}缺少图片数据，请重新捕获或导入`);
    uploads.push({ ref, image, label });
  }
  if (!uploads.length) return request;
  const url = getNewApiEndpoint(params.apiUrl, "/v1/uploads");
  if (!MOMO_SERVICE_ENDPOINTS.some(site => url === `${site.url}/v1/uploads`)) {
    throw new Error("墨墨参考图仅支持上传到 Momo 官方线路，请检查站点地址");
  }
  const links = getMomoMidjourneyReferenceLinks(params);
  const resolved = { ...params };
  for (const { ref, image, label } of uploads) {
    const form = new FormData();
    const file = new Blob([image.buffer], { type: image.mimeType });
    form.append("file", file, `reference.${getImageFileExtension(image.mimeType)}`);
    try {
      const { json } = await fetchGeminiJson({
        url, options: {
          method: "POST", redirect: "error",
          headers: { Authorization: `Bearer ${params.apiKey}` }, body: form
        }
      }, { timeoutMs: remainingMs() });
      const signedUrl = typeof json.url === "string" ? json.url.trim() : "";
      if (!signedUrl) throw new Error("未返回签名图片链接");
      // Validate without re-encoding any part of the signature or saving it to the form.
      getMomoReferenceUrls(ref, [signedUrl]);
      delete resolved[ref.imageKey];
      resolved[ref.linksKey] = [signedUrl, ...links[ref.key]];
    } catch (error) {
      error.message = `${label}上传失败，未提交生图：${error.message}`;
      throw error;
    }
  }
  return buildNewApiMidjourneyImageGenerationRequest(resolved);
}

async function prepareCustomMidjourneyRequest(inputs, apiUrl, apiKey) {
  const referenceBase64 = async value => {
    if (typeof value === "string" && /^https?:\/\//i.test(value.trim())) return "";
    if (value && typeof value === "object" && !(
      value.dataUrl || value.uploadDataUrl || value.base64 || value.uploadBase64
    )) return "";
    const image = await imageValueToInlineData(value);
    return image && image.data ? `data:${image.mimeType || "image/png"};base64,${image.data}` : "";
  };
  return buildNewApiMidjourneyImageGenerationRequest({
    ...inputs,
    imagePromptBase64: await referenceBase64(inputs.imageUrls),
    styleReferenceBase64: await referenceBase64(inputs.styleUrls),
    characterReferenceBase64: await referenceBase64(inputs.characterUrls),
    apiUrl, apiKey
  });
}

async function submitNewApiMidjourneyImageTask(payload, config, inputs, apiKey) {
  const apiUrl = config.apiUrl || payload.apiUrl;
  const channelId = config.channelId || payload.channelId;
  // Uploads and submission share the bridge deadline. Never start a paid request after timeout.
  const deadline = Date.now() + getThirdPartyGenerationTimeoutMs(payload);
  const remainingMs = () => {
    const ms = deadline - Date.now();
    if (ms <= 0) throw new Error("任务提交超时，未提交生图");
    return ms;
  };
  const request = isMomoChannel(channelId, apiUrl)
    ? await prepareMomoMidjourneyRequest({ ...inputs, channelId, apiUrl, apiKey }, remainingMs)
    : await prepareCustomMidjourneyRequest(inputs, apiUrl, apiKey);
  const timeoutMs = Math.min(60000, remainingMs());
  let response;
  try {
    response = await fetchGeminiJson(request, { timeoutMs });
  } catch (error) {
    if (!error.status || error.status >= 500) {
      error.message += "。未收到 task_id，请先核对 NewAPI 任务日志和扣费，避免重复提交。";
    }
    throw error;
  }
  const { json, requestId } = response;
  const taskId = typeof json.task_id === "string" ? json.task_id.trim() : "";
  const status = String(json.status || "").trim().toUpperCase();
  if (!taskId) {
    const detail = extractGeminiErrorText(json, json.errorMessage || json.message, apiKey);
    throw new Error(`NewAPI Midjourney 提交未返回 task_id，请先核对任务日志和扣费，避免重复提交。${detail}${requestId ? `（请求编号 ${requestId}）` : ""}`);
  }
  return {
    ok: true,
    taskId,
    status: status || "PENDING",
    progress: String(json && json.progress || "0%"),
    stillRunning: true,
    immediate: false,
    model: "midjourney",
    providerRequestId: requestId
  };
}

// The workbench owns the polling timer. Both bridge methods perform a single
// status request so a paused or restored task never triggers another generation.
async function fetchNewApiMidjourneyImageTaskStatus(payload, taskId) {
  const config = getConfig(payload);
  const apiKey = String(config.apiKey || payload.apiKey || "").trim();
  if (!apiKey) throw new Error("请先在第三方支持中配置当前 NewAPI Key");
  const request = buildNewApiMidjourneyImageStatusRequest({
    apiUrl: config.apiUrl || payload.apiUrl, apiKey, taskId
  });
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  if (controller) newApiMidjourneyImagePolls.set(taskId, controller);
  try {
    const { json, requestId } = await fetchGeminiJson(request, {
      timeoutMs: Math.min(30000, getTimeoutMs(payload, 30000)),
      controller,
      allowTaskFailure: true
    });
    const status = String(json.status || "").trim().toUpperCase();
    const progress = String(json.progress ?? "0%").trim();
    const result = { taskId, status, progress, providerRequestId: requestId };
    if (MJ_FAILED_STATUSES.has(status)) {
      const message = extractGeminiErrorText(json, json.errorMessage || json.message, apiKey) || "NewAPI Midjourney 生成失败";
      return {
        ...result, ok: false, failed: true, stillRunning: false,
        message: requestId ? `${message}（请求编号 ${requestId}）` : message
      };
    }
    if (!status || json.errorMessage) {
      throw new Error(extractGeminiErrorText(json, json.errorMessage || json.message, apiKey) || "NewAPI 查询结果缺少任务状态");
    }
    if (!MJ_SUCCESS_STATUSES.has(status)) {
      return { ...result, ok: true, failed: false, stillRunning: true };
    }

    const parsed = parseOpenAiImageResponse(json.results ? { results: json.results } : json, { preserveOrder: true });
    if (!parsed.images.length) throw new Error("NewAPI 已返回 SUCCESS，但没有可识别的图片。请继续查询原任务");
    const delivery = await deliverOpenAiImageResult(parsed, taskId, {
      timeoutMs: getTimeoutMs(payload, 30000), controller, requireDownload: true
    });
    return { ...result, ...delivery, status: "SUCCESS", ok: true, failed: false, stillRunning: false };
  } finally {
    if (newApiMidjourneyImagePolls.get(taskId) === controller) newApiMidjourneyImagePolls.delete(taskId);
  }
}

async function submitMomoMidjourneyTask(payload, config, inputs, apiKey) {
  const channelId = String(config.channelId || payload.channelId || "momo").trim().toLowerCase() || "momo";
  const base64Array = [];
  for (const value of [inputs.mainImage, inputs.referenceImage]) {
    const image = await imageValueToInlineData(value);
    if (image && image.data) {
      base64Array.push(`data:${image.mimeType || "image/png"};base64,${image.data}`);
    }
  }
  const request = buildMomoMidjourneyImagineRequest({
    apiUrl: config.apiUrl,
    apiKey,
    channelId,
    prompt: inputs.prompt,
    mode: inputs.mode,
    botType: inputs.botType,
    aspectRatio: inputs.aspectRatio,
    base64Array,
    state: inputs.state || payload.requestId
  });
  const { json } = await fetchGeminiJson(request, { timeoutMs: getThirdPartyGenerationTimeoutMs(payload) });
  const taskId = getMidjourneyTaskId(json);
  const businessCode = json && json.code !== undefined && json.code !== null && json.code !== "" ? Number(json.code) : null;
  if (businessCode !== null && Number.isFinite(businessCode) && ![0, 1, 21, 22, 200].includes(businessCode) && !taskId) {
    const detail = String(json.description || json.message || json.msg || "").trim();
    throw new Error(`Midjourney 提交被拒绝（code ${businessCode}）${detail ? `：${detail}` : ""}`);
  }
  if (!taskId) {
    const detail = String(json && (json.description || json.message || json.msg) || "").trim();
    throw new Error(detail ? `Midjourney 未返回可识别的任务 ID：${detail}` : "Midjourney 未返回可识别的任务 ID");
  }
  const model = normalizeGeminiModelId(inputs.model || config.selectedModel) || "midjourney";
  return { ok: true, taskId, status: "RUNNING", stillRunning: true, immediate: false, model };
}

function isSafeExternalHttpsUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (url.protocol !== "https:") return false;
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!hostname || hostname === "localhost" || hostname.endsWith(".local") || hostname.endsWith(".localhost")) return false;
    if (hostname === "::1" || /^127\./.test(hostname) || /^10\./.test(hostname) || /^192\.168\./.test(hostname) || /^169\.254\./.test(hostname)) {
      return false;
    }
    const match172 = hostname.match(/^172\.(\d+)\./);
    if (match172 && Number(match172[1]) >= 16 && Number(match172[1]) <= 31) return false;
    return true;
  } catch (_) {
    return false;
  }
}

function getMomoMidjourneyImageFailure(error) {
  const status = Number(error && error.status) || 0;
  const code = String(error && error.code || "").trim();
  if (status === 401 || status === 403 || code === "auth") {
    return `Midjourney 取图鉴权失败${status ? `（HTTP ${status}）` : ""}。任务已完成，请检查 API Key 的 /mj/image 权限，或联系中转站处理`;
  }
  if (code === "timeout") return "Midjourney 取图超时，请检查网络或代理后重试";
  const detail = String(error && error.message || error || "未知错误")
    .replace(/^Gemini\s*/i, "")
    .trim();
  return `Midjourney 取图失败${status ? `（HTTP ${status}）` : ""}${detail ? `：${detail}` : ""}`;
}

async function createMomoMidjourneyDelivery(buffer, mimeType, taskId, suffix = "", options = {}) {
  const data = arrayBufferToBase64(buffer);
  const image = { mimeType, data, dataUrl: `data:${mimeType};base64,${data}` };
  const delivery = await createGeminiDelivery(image, `momo-mj-${taskId}${suffix}`, options);
  const keepInlineDataUrl = options.keepInlineDataUrl === true && image.dataUrl.length <= MAX_DATA_URL_FALLBACK_LENGTH;
  return {
    dataUrl: delivery.dataUrl || (keepInlineDataUrl ? image.dataUrl : ""),
    previewDataUrl: delivery.previewDataUrl || "",
    filePath: delivery.filePath,
    mimeType: delivery.mimeType,
    byteLength: delivery.byteLength,
    delivery: delivery.delivery
  };
}

async function fetchMomoMidjourneyImage(payload, taskId, fallbackUrl = "", allFallbackUrls = [], controller) {
  const config = getConfig(payload);
  const inputs = payload && payload.inputs && typeof payload.inputs === "object" ? payload.inputs : {};
  const keepInlineDataUrl = String(inputs.splitGrid || "").trim().toLowerCase() === "split";
  const apiKey = String(config.apiKey || payload.apiKey || "").trim();
  const channelId = String(config.channelId || payload.channelId || "momo").trim().toLowerCase() || "momo";
  const request = buildMomoMidjourneyImageRequest({ apiUrl: getApiBaseUrl(payload), apiKey, channelId, taskId });
  const timeoutMs = getTimeoutMs(payload, 30000);
  const deadline = Date.now() + timeoutMs;
  const safeUrls = (Array.isArray(allFallbackUrls) ? allFallbackUrls : [])
    .map((item) => String(item || "").trim())
    .filter((item) => item && item !== request.url && isSafeExternalHttpsUrl(item));

  // If the proxy returned multiple distinct final image URLs (e.g. 4 separate images), fetch them all concurrently without leaking auth.
  if (safeUrls.length > 1) {
    const settled = await Promise.allSettled(
      safeUrls.map(async (url, index) => {
        try {
          if (Date.now() >= deadline) throw new Error("Midjourney 取图超时");
          const image = await fetchGeminiBinary({
            url,
            options: { method: "GET", headers: { Accept: "image/*" } }
          }, { controller, timeoutMs: Math.max(100, deadline - Date.now()) });
          const delivered = await createMomoMidjourneyDelivery(image.buffer, image.mimeType, taskId, `-${index + 1}`, {
            maxInlinePreviewChars: BRIDGE_MULTI_ITEM_INLINE_PREVIEW_MAX_CHARS
          });
          return { index: index + 1, ...delivered, outputUrl: url };
        } catch (error) {
          if (controller?.signal.aborted) throw error;
          return { index: index + 1, dataUrl: "", previewDataUrl: "", filePath: "", mimeType: "", byteLength: 0, delivery: "url", outputUrl: url };
        }
      })
    );
    const outputs = [];
    let abortError = null;
    for (const item of settled) {
      if (item.status === "fulfilled") {
        outputs.push(item.value);
      } else if (!abortError) {
        abortError = item.reason;
      }
    }
    if (abortError) {
      await cleanupGeminiTempFiles({ outputs });
      throw abortError;
    }
    applyBatchInlinePreviewBudget(outputs);
    const primary = outputs[0];
    return {
      dataUrl: primary.dataUrl,
      previewDataUrl: primary.previewDataUrl || "",
      filePath: primary.filePath,
      mimeType: primary.mimeType,
      byteLength: primary.byteLength,
      delivery: primary.delivery,
      outputUrl: primary.outputUrl,
      outputUrls: safeUrls,
      outputs
    };
  }

  const directUrl = String(fallbackUrl || safeUrls[0] || "").trim();
  const canFetchDirectly = directUrl && directUrl !== request.url && isSafeExternalHttpsUrl(directUrl);
  let proxyError = null;
  try {
    const image = await fetchGeminiBinary(request, { controller, timeoutMs: canFetchDirectly ? timeoutMs / 2 : timeoutMs });
    return await createMomoMidjourneyDelivery(image.buffer, image.mimeType, taskId, "", { keepInlineDataUrl });
  } catch (error) {
    if (controller?.signal.aborted) throw error;
    proxyError = error;
  }

  if (canFetchDirectly && Date.now() < deadline) {
    try {
      const image = await fetchGeminiBinary({
        url: directUrl,
        options: { method: "GET", headers: { Accept: "image/*" } }
      }, { controller, timeoutMs: deadline - Date.now() });
      return await createMomoMidjourneyDelivery(image.buffer, image.mimeType, taskId, "", { keepInlineDataUrl });
    } catch (directError) {
      const proxyMessage = getMomoMidjourneyImageFailure(proxyError);
      const directMessage = getMomoMidjourneyImageFailure(directError);
      throw new Error(`${proxyMessage}；CDN 回退同样失败：${directMessage}`);
    }
  }

  throw new Error(getMomoMidjourneyImageFailure(proxyError));
}

async function fetchMomoMidjourneyTaskStatus(payload, taskId, controller) {
  const config = getConfig(payload);
  const apiKey = String(config.apiKey || payload.apiKey || "").trim();
  const channelId = String(config.channelId || payload.channelId || "momo").trim().toLowerCase() || "momo";
  if (!apiKey) throw new Error("请先配置当前第三方渠道的 API Key");
  const request = buildMomoMidjourneyTaskRequest({ apiUrl: getApiBaseUrl(payload), apiKey, channelId, taskId });
  const { json } = await fetchGeminiJson(request, { controller, timeoutMs: getTimeoutMs(payload, 30000) });
  const result = normalizeMidjourneyStatus(json, taskId);
  const explicitFailure = MJ_FAILED_STATUSES.has(result.status);
  // Prefer the relay's authenticated grid proxy. If that endpoint is unavailable,
  // fall back to the public HTTPS image URL(s) returned by the completed task without leaking API keys.
  if (result.stillRunning || explicitFailure) return result;
  try {
    const delivered = await fetchMomoMidjourneyImage(payload, taskId, result.outputUrl, result.outputUrls, controller);
    return {
      ...result,
      ok: true,
      failed: false,
      stillRunning: false,
      ...delivered,
      outputUrl: delivered.outputUrl || result.outputUrl,
      outputUrls: delivered.outputUrls || result.outputUrls
    };
  } catch (error) {
    if (controller?.signal.aborted) throw error;
    if (result.outputUrl) return { ...result, ok: true, failed: false, stillRunning: false };
    return {
      ...result,
      ok: false,
      failed: true,
      stillRunning: false,
      message: `Midjourney 已完成，但获取图片失败：${String(error && error.message || error || "未知错误")}`
    };
  }
}

async function pollMomoMidjourneyTask(payload, once = false) {
  const taskId = String(payload.taskId || "").trim();
  const poll = { cancelled: false, controller: null, wake: null };
  const group = momoPolls.get(taskId) || new Set();
  group.add(poll);
  momoPolls.set(taskId, group);
  try {
    const result = await runMomoPoll(payload, poll, once);
    if (!poll.cancelled) return result;
  } catch (error) {
    if (!poll.cancelled) throw error;
  } finally {
    group.delete(poll);
    if (!group.size) momoPolls.delete(taskId);
  }
  return { ok: false, taskId, status: "CANCELLED", stillRunning: false, remoteCancelled: false, message: "已停止本地轮询，远端任务可能仍在运行" };
}

function isTransientPollError(error) {
  if (!error) return false;
  if (error.code === "cancelled" || error.name === "AbortError") return false;
  const status = Number(error.status) || 0;
  if (status === 408 || status === 429 || (status >= 500 && status <= 599)) return true;
  if (status >= 400 && status < 500) return false;
  const code = String(error.code || "").toLowerCase();
  if (code === "timeout" || code === "network") return true;
  const msg = String(error.message || error || "");
  return /超时|timeout|timed out|network|fetch|socket|econn|reset|temporarily|502|503|504|429/i.test(msg);
}

function isGeminiTaskCancelled(taskId, controller) {
  if (controller && controller.signal && controller.signal.aborted) return true;
  const current = geminiTaskResults.get(taskId);
  return Boolean(current && String(current.status || "").toUpperCase() === "CANCELLED");
}

async function cleanupGeminiTempFiles(delivery) {
  if (!delivery || typeof delivery !== "object") return;
  const paths = new Set();
  if (delivery.filePath) paths.add(String(delivery.filePath));
  for (const output of Array.isArray(delivery.outputs) ? delivery.outputs : []) {
    if (output && output.filePath) paths.add(String(output.filePath));
  }
  if (!paths.size) return;
  try {
    const { storage } = await ensureDeps();
    const tempFolder = storage && storage.localFileSystem && typeof storage.localFileSystem.getTemporaryFolder === "function"
      ? await storage.localFileSystem.getTemporaryFolder()
      : null;
    if (!tempFolder || typeof tempFolder.getEntry !== "function") return;
    for (const filePath of paths) {
      const baseName = filePath.split(/[\\/]/).pop() || "";
      if (!/^pixelrunner-gemini-[a-z0-9_-]+\.(?:png|jpe?g|webp)$/i.test(baseName)) continue;
      try {
        const entry = await tempFolder.getEntry(baseName);
        await entry?.delete?.();
      } catch (_) {}
    }
  } catch (_) {}
}

async function runMomoPoll(payload, poll, once) {
  const taskId = String(payload.taskId || "").trim();
  const timeoutMs = getThirdPartyGenerationTimeoutMs(payload);
  const pollIntervalMs = Math.max(250, Number(payload.settings && payload.settings.pollInterval || 3) * 1000);
  const startedAt = Date.now();
  const maxTransientErrors = 5;
  let consecutiveTransientErrors = 0;
  let lastResult = null;
  while (Date.now() - startedAt < timeoutMs) {
    poll.controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    try {
      lastResult = await fetchMomoMidjourneyTaskStatus({ ...payload, timeoutMs: Math.min(30000, Number(payload.timeoutMs) || 30000) }, taskId, poll.controller);
      consecutiveTransientErrors = 0;
      if (once || poll.cancelled || !lastResult.stillRunning) return lastResult;
    } catch (error) {
      if (once || poll.cancelled || !isTransientPollError(error)) throw error;
      consecutiveTransientErrors += 1;
      if (consecutiveTransientErrors > maxTransientErrors) throw error;
    }
    await new Promise(resolve => {
      const timer = setTimeout(resolve, pollIntervalMs);
      poll.wake = () => { clearTimeout(timer); resolve(); };
    });
    if (poll.cancelled) break;
  }
  return {
    ok: false,
    taskId,
    status: lastResult && lastResult.status || "IN_PROGRESS",
    timedOut: true,
    stillRunning: true,
    failed: false,
    outputUrl: "",
    message: "Midjourney 任务仍在运行"
  };
}

function getApiBaseUrl(payload) {
  const config = getConfig(payload);
  return String(config.apiUrl || payload && payload.apiUrl || "").trim().replace(/\/+$/, "");
}

function normalizeNewApiCurrencyConfig(value) {
  const data = value && value.data && typeof value.data === "object" ? value.data : value && typeof value === "object" ? value : {};
  const type = ["USD", "CNY", "TOKENS", "CUSTOM"].includes(String(data.quota_display_type || "").toUpperCase())
    ? String(data.quota_display_type).toUpperCase()
    : "USD";
  return {
    type,
    quotaPerUnit: Math.max(1, Number(data.quota_per_unit) || 500000),
    usdExchangeRate: Math.max(0.000001, Number(data.usd_exchange_rate) || 1),
    customExchangeRate: Math.max(0.000001, Number(data.custom_currency_exchange_rate) || 1),
    customSymbol: String(data.custom_currency_symbol || "¤").trim() || "¤"
  };
}

function convertNewApiQuota(rawQuota, currencyConfig) {
  const raw = Number(rawQuota);
  if (!Number.isFinite(raw)) return null;
  if (currencyConfig.type === "TOKENS") return raw;
  const usd = raw / currencyConfig.quotaPerUnit;
  if (currencyConfig.type === "CNY") return usd * currencyConfig.usdExchangeRate;
  if (currencyConfig.type === "CUSTOM") return usd * currencyConfig.customExchangeRate;
  return usd;
}

function getNewApiCurrencyMeta(currencyConfig) {
  if (currencyConfig.type === "CNY") return { currency: "CNY", symbol: "¥", unit: "CNY" };
  if (currencyConfig.type === "TOKENS") return { currency: "TOKENS", symbol: "", unit: "Tokens" };
  if (currencyConfig.type === "CUSTOM") return { currency: "CUSTOM", symbol: currencyConfig.customSymbol, unit: currencyConfig.customSymbol };
  return { currency: "USD", symbol: "$", unit: "USD" };
}

function formatNewApiAmount(value, currencyConfig, options = {}) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "--";
  const meta = getNewApiCurrencyMeta(currencyConfig);
  if (currencyConfig.type === "TOKENS") return `${Math.round(amount).toLocaleString("en-US")} ${meta.unit}`;
  const digits = Math.abs(amount) >= 1 ? 2 : 4;
  const normalized = amount.toFixed(digits).replace(/\.?0+$/, "");
  const prefix = options.negative && amount > 0 ? "-" : "";
  return currencyConfig.type === "CUSTOM" ? `${prefix}${meta.symbol} ${normalized}` : `${prefix}${meta.symbol}${normalized}`;
}

async function fetchNewApiJson(apiUrl, path, apiKey = "", timeoutMs = 15000) {
  const headers = { Accept: "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const { json } = await fetchGeminiJson({
    url: `${String(apiUrl || "").replace(/\/+$/, "")}${path}`,
    options: { method: "GET", headers }
  }, { timeoutMs });
  return json;
}

async function getNewApiCurrencyConfig(apiUrl, timeoutMs = 15000) {
  const status = await fetchNewApiJson(apiUrl, "/api/status", "", timeoutMs);
  return normalizeNewApiCurrencyConfig(status);
}

export async function fetchThirdPartyGeminiAccountStatus(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const config = getConfig(payload);
  const apiUrl = getApiBaseUrl(payload);
  const apiKey = String(config.apiKey || payload.apiKey || "").trim();
  const channelId = String(config.channelId || payload.channelId || "").trim();
  const apiFormat = normalizeCustomApiFormat(config.apiFormat || payload.apiFormat);
  if (!apiUrl) throw new Error("当前第三方渠道缺少 API 地址");
  if (!apiKey) throw new Error("请先配置当前第三方渠道的 API Key");
  if (isOfficialOpenAiChannel(channelId, apiUrl)) {
    throw new Error("OpenAI 官方 API Key 不提供余额查询接口，请点击「充值」前往 OpenAI 控制台查看账单。");
  }
  if (isPureGeminiProtocol(channelId, apiUrl, apiFormat)) {
    throw new Error(
      isOfficialGoogleGeminiChannel(channelId, apiUrl)
        ? "Gemini 官方 API Key 不提供余额查询接口，请点击「充值」前往 Google AI Studio 查看用量与账单。"
        : "纯 Gemini 原生格式接口不提供余额查询。"
    );
  }

  const timeoutMs = getTimeoutMs(payload, 15000);
  const [currencyConfig, usage] = await Promise.all([
    getNewApiCurrencyConfig(apiUrl, timeoutMs),
    fetchNewApiJson(apiUrl, "/api/usage/token/", apiKey, timeoutMs)
  ]);
  const usageData = usage && usage.data && typeof usage.data === "object" ? usage.data : null;
  if (!usageData || usage.code === false || usage.success === false) {
    throw new Error(String(usage && usage.message || "渠道未返回可用的额度信息"));
  }

  const unlimited = usageData.unlimited_quota === true;
  const balance = convertNewApiQuota(usageData.total_available, currencyConfig);
  const used = convertNewApiQuota(usageData.total_used, currencyConfig);
  const total = convertNewApiQuota(usageData.total_granted, currencyConfig);
  const currencyMeta = getNewApiCurrencyMeta(currencyConfig);
  return {
    ok: true,
    provider: "gemini",
    channelId: String(config.channelId || payload.channelId || "").trim(),
    apiUrl,
    balance: unlimited ? null : balance,
    used,
    total,
    unlimited,
    currency: currencyMeta.currency,
    unit: currencyMeta.unit,
    balanceDisplay: unlimited ? "不限" : formatNewApiAmount(balance, currencyConfig),
    usedDisplay: formatNewApiAmount(used, currencyConfig),
    totalDisplay: unlimited ? "不限" : formatNewApiAmount(total, currencyConfig),
    updatedAt: Date.now(),
    source: "newapi-token-usage"
  };
}

function getLogQuota(log) {
  if (!log || typeof log !== "object") return null;
  let other = log.other;
  if (typeof other === "string") other = parseJsonSafe(other);
  const value = other && other.fee_quota != null ? other.fee_quota : log.quota;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export async function fetchThirdPartyGeminiTaskCharge(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const config = getConfig(payload);
  const apiUrl = getApiBaseUrl(payload);
  const apiKey = String(config.apiKey || payload.apiKey || "").trim();
  const requestId = String(payload.providerRequestId || payload.requestId || "").trim();
  if (!apiUrl || !apiKey || !requestId) return { ok: false, chargePending: true };

  const timeoutMs = getTimeoutMs(payload, 15000);
  const [currencyConfig, response] = await Promise.all([
    getNewApiCurrencyConfig(apiUrl, timeoutMs),
    fetchNewApiJson(apiUrl, "/api/log/token", apiKey, timeoutMs)
  ]);
  const logs = Array.isArray(response && response.data) ? response.data : [];
  const matched = logs.find((item) => String(item && item.request_id || "").trim() === requestId);
  const rawCharge = getLogQuota(matched);
  if (rawCharge === null) return { ok: false, chargePending: true, providerRequestId: requestId };
  const charge = convertNewApiQuota(rawCharge, currencyConfig);
  return {
    ok: true,
    charge,
    balanceCharge: charge,
    coinsCharge: null,
    chargeDisplay: formatNewApiAmount(charge, currencyConfig, { negative: true }),
    providerRequestId: requestId,
    source: "newapi-consumption-log"
  };
}

async function decorateGeminiResultWithCharge(result, payload) {
  if (!result || result.chargeDisplay || !result.providerRequestId) return result;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const charge = await fetchThirdPartyGeminiTaskCharge([{
        ...payload,
        providerRequestId: result.providerRequestId,
        timeoutMs: Math.min(4000, Number(payload.timeoutMs) || 4000)
      }]);
      if (charge && charge.ok) return { ...result, ...charge };
    } catch (_) {}
    if (attempt < 2) await sleep(350 * (attempt + 1));
  }
  return result;
}

function buildOpenAiImageEditFormRequest({ apiUrl, apiKey, channelId = "", model, prompt, images = [], aspectRatio = "", resolution = "" }) {
  const normalizedModel = normalizeGeminiModelId(model);
  const isOfficial = isOfficialOpenAiChannel(channelId, apiUrl);
  const isMaiguang = isMaiguangChannel(channelId, apiUrl);
  const normalizedAspectRatio = String(aspectRatio || "").trim();
  const formData = new FormData();
  formData.append("model", normalizedModel);
  formData.append("prompt", String(prompt || "").trim());
  formData.append("n", "1");
  const mappedSize = getOpenAiImageSize(normalizedAspectRatio, normalizedModel, { channelId, apiUrl, resolution });
  if (mappedSize) formData.append("size", mappedSize);
  if (!isOfficial) {
    const sizeTier = getOpenAiImageSizeTier(resolution, { channelId, apiUrl });
    if (sizeTier) formData.append("size_tier", sizeTier);
    if (normalizedAspectRatio && normalizedAspectRatio !== "auto") {
      formData.append("aspect_ratio", normalizedAspectRatio);
    }
    if (isMaiguang) {
      formData.append("response_format", "url");
    }
  }
  const mappedQuality = getOpenAiImageQuality(resolution, normalizedModel, { channelId, apiUrl });
  if (mappedQuality) formData.append("quality", mappedQuality);
  const useArrayImageField = images.length > 1;
  const imageFieldName = useArrayImageField ? "image[]" : "image";
  images.forEach((image, index) => {
    const mimeType = String(image && image.mimeType || "image/png").trim() || "image/png";
    const extension = getImageFileExtension(mimeType);
    const blob = new Blob([base64ToArrayBuffer(image.data)], { type: mimeType });
    const fileName = index === 0
      ? `source.${extension}`
      : images.length === 2
        ? `reference.${extension}`
        : `reference-${index}.${extension}`;
    formData.append(imageFieldName, blob, fileName);
  });
  return {
    url: getNewApiEndpoint(apiUrl, "/v1/images/edits"),
    options: {
      method: "POST",
      headers: {
        Authorization: `Bearer ${String(apiKey || "").trim()}`,
        Accept: "application/json"
      },
      body: formData
    }
  };
}

async function deliverSingleOpenAiImage(item, taskId, suffix = "", options = {}) {
  if (!item || typeof item !== "object") return null;
  const deliveryOptions = Number.isFinite(Number(options.maxInlinePreviewChars))
    ? { maxInlinePreviewChars: Number(options.maxInlinePreviewChars) }
    : {};
  if (item.data) {
    const delivery = await createGeminiDelivery(item, `${taskId}${suffix}`, deliveryOptions);
    return {
      ...delivery,
      outputUrl: item.url || ""
    };
  }
  const externalUrl = String(item.url || "").trim();
  if (!externalUrl) return null;
  try {
    // External image URLs may point to third-party object storage / CDN;
    // never attach the relay's Authorization header when fetching them.
    const downloaded = await fetchGeminiBinary(
      { url: externalUrl, options: { method: "GET", headers: { Accept: "image/*" } } },
      { controller: options.controller, timeoutMs: options.timeoutMs }
    );
    const base64 = arrayBufferToBase64(downloaded.buffer);
    const delivery = await createGeminiDelivery(
      { mimeType: downloaded.mimeType, data: base64, dataUrl: `data:${downloaded.mimeType};base64,${base64}` },
      `${taskId}${suffix}`,
      deliveryOptions
    );
    return {
      ...delivery,
      outputUrl: externalUrl
    };
  } catch (error) {
    if (options.requireDownload || options.controller?.signal?.aborted) throw error;
    return {
      filePath: "",
      dataUrl: "",
      mimeType: "",
      byteLength: 0,
      delivery: "url",
      outputUrl: externalUrl
    };
  }
}

async function deliverOpenAiImageResult(parsed, taskId, options = {}) {
  const rows = Array.isArray(parsed && parsed.images) && parsed.images.length
    ? parsed.images
    : parsed && parsed.image
      ? [parsed.image]
      : [];
  if (!rows.length) throw new Error("图片模型未返回图片结果");
  const outputUrls = rows.map((item) => String(item && item.url || "").trim()).filter(Boolean);
  const batchController = options.requireDownload && rows.length > 1 && typeof AbortController === "function"
    ? new AbortController()
    : null;
  const parentSignal = options.controller?.signal || null;
  const forwardAbort = () => batchController?.abort();
  if (batchController && parentSignal) {
    if (parentSignal.aborted) batchController.abort();
    else parentSignal.addEventListener("abort", forwardAbort, { once: true });
  }
  const itemOptions = {
    ...(batchController ? { ...options, controller: batchController } : options),
    maxInlinePreviewChars: rows.length > 1
      ? BRIDGE_MULTI_ITEM_INLINE_PREVIEW_MAX_CHARS
      : BRIDGE_TRANSFER_INLINE_LIMIT_CHARS
  };
  let firstError = null;
  let settled;
  try {
    settled = await Promise.allSettled(
      rows.map(async (row, index) => {
        const suffix = rows.length > 1 ? `-${index + 1}` : "";
        try {
          const delivered = await deliverSingleOpenAiImage(row, taskId, suffix, itemOptions);
          return delivered ? { index: index + 1, ...delivered } : null;
        } catch (error) {
          if (!firstError) firstError = error;
          if (batchController && !batchController.signal.aborted) batchController.abort();
          throw error;
        }
      })
    );
  } finally {
    if (batchController && parentSignal) parentSignal.removeEventListener("abort", forwardAbort);
  }
  const outputs = [];
  for (const result of settled) {
    if (result.status === "fulfilled") {
      if (result.value) outputs.push(result.value);
    } else if (!firstError) {
      firstError = result.reason;
    }
  }
  if (firstError) {
    await cleanupGeminiTempFiles({ outputs });
    throw firstError;
  }
  if (!outputs.length) throw new Error("图片模型未返回可用的图片数据或地址");
  applyBatchInlinePreviewBudget(outputs);
  const primary = outputs[0];
  return {
    ...primary,
    outputUrl: primary.outputUrl || "",
    outputUrls,
    outputs
  };
}

export async function submitThirdPartyGeminiTask(args = []) {
  cleanupExpiredResults();
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const config = getConfig(payload);
  const inputs = payload.inputs && typeof payload.inputs === "object" ? payload.inputs : {};
  const apiUrl = String(config.apiUrl || payload.apiUrl || "").trim();
  const apiKey = String(config.apiKey || payload.apiKey || "").trim();
  const channelId = String(config.channelId || payload.channelId || "").trim().toLowerCase();
  const apiFormat = normalizeCustomApiFormat(config.apiFormat || payload.apiFormat);
  const rawModel = normalizeGeminiModelId(inputs.model || config.selectedModel);
  const model = isMomoChannel(channelId, apiUrl) ? normalizeMomoModelId(rawModel) : rawModel;
  const prompt = String(inputs.prompt || "").trim();
  if (!apiUrl) throw new Error("请先在第三方支持中配置 NewAPI 服务地址");
  if (!apiKey) throw new Error("请先在第三方支持中配置当前 NewAPI 渠道的 API Key");
  if (!model) throw new Error("请先选择 Gemini 生图模型");
  const newApiMidjourneyImageApi = isMomoMidjourneyModel(model) &&
    getMidjourneyProtocol(model, channelId, apiUrl, apiFormat) === "newapi-openai-images";
  if (!prompt) throw new Error("请先填写提示词");
  if (isMomoChannel(channelId, apiUrl) && isMomoNonCallableModel(rawModel)) {
    throw new Error("请刷新 Momo 模型列表并选择 midjourney，再通过速度选项设置 Relax 或 Fast。");
  }
  if (newApiMidjourneyImageApi) {
    return submitNewApiMidjourneyImageTask(payload, { ...config, apiUrl }, inputs, apiKey);
  }

  let forceOpenAiFallback = false;
  if (isMidjourneyTaskPayload(payload)) {
    try {
      return await submitMomoMidjourneyTask(payload, { ...config, apiUrl }, inputs, apiKey);
    } catch (error) {
      const status = Number(error && error.status) || 0;
      if (!isMomoChannel(channelId, apiUrl) && (status === 404 || status === 405)) {
        forceOpenAiFallback = true;
      } else {
        throw error;
      }
    }
  }

  const taskId = `gemini-job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const createdAt = Date.now();
  if (controller) geminiTaskControllers.set(taskId, controller);
  geminiTaskResults.set(taskId, { ok: true, taskId, status: "RUNNING", stillRunning: true, model, createdAt });

  void (async () => {
    try {
      const isMaiguangMj = isMaiguangMidjourneyModel(model, channelId, apiUrl);
      const isMaiguangV9 = isMaiguangV9Model(model, channelId, apiUrl) && !isPureGeminiProtocol(channelId, apiUrl, apiFormat);
      const isMaiguangTlMj = isMaiguangMj && /^TL-Mjdjourney-凯多$/i.test(model);
      const isKzBanana3 = isMaiguangLayeredBanana3Model(model, channelId, apiUrl);
      const images = [];
      const imageValues = isMaiguangV9 ? [] : isMaiguangTlMj
        ? [inputs.mainImage, inputs.referenceImage2, inputs.referenceImage3, inputs.referenceImage4]
        : [inputs.mainImage, inputs.referenceImage];
      for (const value of imageValues) {
        const image = await imageValueToInlineData(value);
        if (image) images.push(image);
      }
      const requestedResolution = String(inputs.resolution || "").trim().toUpperCase();
      const timeoutMs = getThirdPartyGenerationTimeoutMs(payload);
      const useOpenAiImage = forceOpenAiFallback || isOpenAiImageProtocolModel(model, channelId, apiUrl, apiFormat);

      if (useOpenAiImage) {
        const params = {
          apiUrl, apiKey, channelId, model, prompt,
          aspectRatio: inputs.aspectRatio, resolution: inputs.resolution
        };
        let request;
        if (isKzBanana3) {
          request = buildMaiguangLayeredBanana3Request({
            ...params,
            requestId: payload.requestId || taskId,
            images: images.map(image => `data:${image.mimeType || "image/png"};base64,${image.data}`),
            background: inputs.background,
            layer: inputs.layer,
            layerMaxCount: inputs.layer_max_count,
            responseFormat: inputs.response_format,
            thinkingLevel: inputs.thinking_level
          });
        } else if (isMaiguangV9) {
          request = await prepareMaiguangV9Request(params, inputs, { taskId, controller, timeoutMs });
          if (geminiTaskResults.get(taskId)?.status === "CANCELLED") return;
        } else if (isMaiguangMj) {
          request = buildOpenAiImageGenerateRequest({
            ...params,
            quality: inputs.quality, hd: inputs.hd,
            referenceImages: images.map(image => `data:${image.mimeType || "image/png"};base64,${image.data}`),
            referenceImage: images[0] ? `data:${images[0].mimeType};base64,${images[0].data}` : ""
          });
        } else if (images.length && !forceOpenAiFallback) {
          request = buildOpenAiImageEditFormRequest({ ...params, images });
        } else {
          request = buildOpenAiImageGenerateRequest(params);
        }
        const { json, requestId } = await fetchGeminiJson(request, { controller, timeoutMs });
        if (isGeminiTaskCancelled(taskId, controller)) return;
        const parsed = parseOpenAiImageResponse(json, { preserveOrder: isKzBanana3 });
        if (!parsed.images.length) throw new Error("图片模型未返回图片结果");
        const delivery = await deliverOpenAiImageResult(parsed, taskId, { controller, timeoutMs });
        if (isGeminiTaskCancelled(taskId, controller)) {
          await cleanupGeminiTempFiles(delivery);
          return;
        }
        geminiTaskResults.set(taskId, {
          ok: true,
          taskId,
          status: "SUCCEEDED",
          stillRunning: false,
          outputUrl: delivery.outputUrl || "",
          outputUrls: delivery.outputUrls || [],
          outputs: delivery.outputs || [],
          dataUrl: delivery.dataUrl,
          previewDataUrl: delivery.previewDataUrl || "",
          filePath: delivery.filePath,
          mimeType: delivery.mimeType,
          byteLength: delivery.byteLength,
          delivery: delivery.delivery,
          providerRequestId: requestId,
          model,
          createdAt,
          finishedAt: Date.now()
        });
        return;
      }

      const isBanana3 = isBanana3Model(model);
      const requestedBackground = isBanana3 ? normalizeGeminiBackground(inputs.background) : "";
      const hasExplicitBackground = Boolean(requestedBackground && requestedBackground !== "auto");
      const baseGenerateConfig = {
        apiUrl,
        apiKey,
        channelId,
        apiFormat,
        model,
        prompt,
        images,
        sourceImage: images[0] || null,
        aspectRatio: inputs.aspectRatio,
        speed: inputs.speed,
        quality: inputs.quality,
        style: inputs.style,
        modelVersion: inputs.model_version,
        imageUrls: inputs.imageUrls,
        styleUrls: inputs.styleUrls,
        characterUrls: inputs.characterUrls,
        stylize: inputs.stylize,
        chaos: inputs.chaos,
        weird: inputs.weird,
        imageWeight: inputs.imageWeight,
        qualityValue: inputs.qualityValue,
        seed: inputs.seed,
        negativePrompt: inputs.negativePrompt,
        tile: inputs.tile,
        depthReferenceUrl: inputs.depthReferenceUrl,
        resolution: inputs.resolution,
        background: inputs.background,
        responseModalities: ["TEXT", "IMAGE"]
      };
      let responseEnvelope;
      try {
        responseEnvelope = await fetchGeminiJson(buildGeminiGenerateRequest(baseGenerateConfig), { controller, timeoutMs });
      } catch (firstError) {
        const status = Number(firstError && firstError.status) || 0;
        const msg = String(firstError && firstError.message || "");
        const isBackgroundReject = status === 400 && /background/i.test(msg);
        if (hasExplicitBackground && isBackgroundReject) {
          try {
            responseEnvelope = await fetchGeminiJson(
              buildGeminiGenerateRequest({ ...baseGenerateConfig, backgroundCase: "lower" }),
              { controller, timeoutMs }
            );
          } catch (retryError) {
            const retryStatus = Number(retryError && retryError.status) || 0;
            const retryMsg = String(retryError && retryError.message || "");
            if (retryStatus === 400 && /background/i.test(retryMsg)) {
              const wrapped = new Error(
                `当前渠道的模型（${model}）暂不支持 background="${requestedBackground}" 参数（${retryMsg}）。请将「背景」切回「自动 (auto · 默认)」，或切换至支持透明背景的渠道（如 Gemini 官方）。`
              );
              wrapped.code = retryError.code || "request";
              wrapped.status = retryStatus;
              throw wrapped;
            }
            throw retryError;
          }
        } else if (isBanana3 && status === 400 && requestedResolution === "8K") {
          const primaryImage = images[0] || null;
          const pixelArea = primaryImage ? (Number(primaryImage.width) || 0) * (Number(primaryImage.height) || 0) : 0;
          const min8kPixels = 2048 * 2048 * 0.9;
          const hint = primaryImage && pixelArea > 0 && pixelArea < min8kPixels
            ? "（提示：8K 超分/图生图通常要求输入图达到 2K 级像素量 ≥ 2048×2048 的 90%，且部分第三方中转暂最高仅支持 4K；建议先放大至 2K、提高捕获尺寸或改选 4K 重试）"
            : "（提示：部分第三方中转的 Banana 3 暂最高仅支持 4K，建议改选 4K 后重试）";
          const wrapped = new Error(`${msg} ${hint}`);
          wrapped.code = firstError.code || "request";
          wrapped.status = status;
          throw wrapped;
        } else {
          throw firstError;
        }
      }
      const { json, requestId } = responseEnvelope;
      if (isGeminiTaskCancelled(taskId, controller)) return;
      const parsed = parseGeminiImageResponse(json);
      if (!parsed.image) {
        const failure = normalizeGeminiFailure({ json });
        if (failure.code === "safety") throw new Error(failure.message);
        const returnedText = parseGeminiTextResponse(json);
        throw new Error(`Gemini 未返回图片${returnedText ? `：${returnedText.slice(0, 240)}` : ""}`);
      }
      const delivery = await deliverOpenAiImageResult(parsed, taskId, { controller, timeoutMs });
      if (isGeminiTaskCancelled(taskId, controller)) {
        await cleanupGeminiTempFiles(delivery);
        return;
      }
      geminiTaskResults.set(taskId, {
        ok: true,
        taskId,
        status: "SUCCEEDED",
        stillRunning: false,
        outputUrl: delivery.outputUrl || "",
        outputUrls: delivery.outputUrls || [],
        outputs: delivery.outputs || [],
        dataUrl: delivery.dataUrl,
        previewDataUrl: delivery.previewDataUrl || "",
        filePath: delivery.filePath,
        mimeType: delivery.mimeType,
        byteLength: delivery.byteLength,
        delivery: delivery.delivery,
        providerRequestId: requestId,
        model,
        createdAt,
        finishedAt: Date.now()
      });
    } catch (error) {
      const cancelled = error?.code === "cancelled" || (error?.code !== "timeout" && isGeminiTaskCancelled(taskId, controller));
      geminiTaskResults.set(taskId, {
        ok: false,
        taskId,
        status: cancelled ? "CANCELLED" : "FAILED",
        failed: true,
        stillRunning: false,
        message: cancelled ? "Gemini 任务已取消" : String(error && error.message || error || "Gemini 任务执行失败"),
        model,
        createdAt,
        finishedAt: Date.now()
      });
    } finally {
      geminiTaskControllers.delete(taskId);
    }
  })();

  return { ok: true, taskId, status: "RUNNING", stillRunning: true, immediate: false };
}

function getGeminiTaskResult(taskId) {
  cleanupExpiredResults();
  const result = geminiTaskResults.get(taskId);
  return result ? { ...result } : null;
}

export async function pollThirdPartyGeminiTask(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const taskId = String(payload.taskId || "").trim();
  if (!taskId) throw new Error("Gemini taskId is missing");
  if (isNewApiMidjourneyImagePayload(payload)) return fetchNewApiMidjourneyImageTaskStatus(payload, taskId);
  if (isMidjourneyTaskPayload(payload) && !taskId.startsWith("gemini-job-")) return pollMomoMidjourneyTask(payload);
  const timeoutMs = getThirdPartyGenerationTimeoutMs(payload);
  const pollIntervalMs = Math.max(250, Number(payload.settings && payload.settings.pollInterval || 2) * 1000);
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const result = getGeminiTaskResult(taskId);
    if (!result) return { ok: false, taskId, status: "NOT_FOUND", failed: true, stillRunning: false, message: "Gemini 本地任务已过期或不存在" };
    if (!result.stillRunning && String(result.status || "").toUpperCase() !== "RUNNING") {
      return decorateGeminiResultWithCharge(result, payload);
    }
    await sleep(pollIntervalMs);
  }
  return { ok: false, taskId, status: "RUNNING", timedOut: true, stillRunning: true, message: "Gemini 任务仍在运行" };
}

export async function fetchThirdPartyGeminiTaskStatus(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const taskId = String(payload.taskId || "").trim();
  if (!taskId) throw new Error("Gemini taskId is missing");
  if (isNewApiMidjourneyImagePayload(payload)) return fetchNewApiMidjourneyImageTaskStatus(payload, taskId);
  if (isMidjourneyTaskPayload(payload) && !taskId.startsWith("gemini-job-")) return pollMomoMidjourneyTask(payload, true);
  const result = getGeminiTaskResult(taskId);
  if (!result) return { ok: false, taskId, status: "NOT_FOUND", failed: true, stillRunning: false, message: "Gemini 本地任务已过期或不存在" };
  if (payload.recoverFilePath && result.status === "SUCCEEDED") {
    // Only use the original inline image kept by the host for this result.
    const image = result.outputs?.find((output) => output.filePath === payload.recoverFilePath);
    const outputUrl = image?.outputUrl || "";
    const dataUrl = image?.previewDataUrl || "";
    return { ok: Boolean(outputUrl || dataUrl), taskId, status: result.status, outputUrl, dataUrl };
  }
  return result.stillRunning ? result : decorateGeminiResultWithCharge(result, payload);
}

export async function cancelThirdPartyGeminiTask(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const taskId = String(payload.taskId || payload.requestId || "").trim();
  if (!taskId) throw new Error("Gemini taskId is missing");
  if (isNewApiMidjourneyImagePayload(payload)) {
    const controller = newApiMidjourneyImagePolls.get(taskId);
    if (controller) controller.abort();
    return { ok: true, taskId, localRequestCancelled: Boolean(controller), removedImmediateResult: false, remoteCancelled: false };
  }
  if (isMidjourneyTaskPayload(payload) && !taskId.startsWith("gemini-job-")) {
    const group = momoPolls.get(taskId);
    for (const poll of group || []) {
      poll.cancelled = true;
      poll.controller?.abort();
      poll.wake?.();
    }
    return { ok: true, taskId, localRequestCancelled: Boolean(group?.size), removedImmediateResult: false, remoteCancelled: false };
  }
  const controller = geminiTaskControllers.get(taskId);
  if (controller) {
    try {
      controller.abort();
    } catch (_) {}
    geminiTaskControllers.delete(taskId);
  }
  const current = getGeminiTaskResult(taskId);
  geminiTaskResults.set(taskId, {
    ...(current || {}),
    ok: false,
    taskId,
    status: "CANCELLED",
    failed: true,
    stillRunning: false,
    message: "Gemini 任务已取消",
    createdAt: Number(current && current.createdAt) || Date.now(),
    finishedAt: Date.now()
  });
  return { ok: true, taskId, localRequestCancelled: Boolean(controller), removedImmediateResult: false, remoteCancelled: false };
}

export async function checkThirdPartyGeminiEndpoint(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const apiUrl = String(payload.apiUrl || "").trim().replace(/\/+$/, "");
  const apiKey = String(payload.apiKey || "").trim();
  const channelId = String(payload.channelId || "").trim().toLowerCase();
  const apiFormat = normalizeCustomApiFormat(payload.apiFormat);
  if (!apiUrl) throw new Error("缺少要检测的 API 地址");
  const timeoutMs = Math.max(5000, Number(payload.timeoutMs) || 15000);
  if (isOfficialOpenAiChannel(channelId, apiUrl)) {
    try {
      await fetchGeminiJson(buildNewApiModelsRequest({ apiUrl, apiKey }), { timeoutMs });
      return { ok: true, apiUrl, message: "OpenAI 官方接口可访问" };
    } catch (error) {
      return { ok: false, apiUrl, message: String(error.message || "服务地址不可达") };
    }
  }
  if (isPureGeminiProtocol(channelId, apiUrl, apiFormat)) {
    try {
      await fetchGeminiJson(buildGeminiModelsRequest({ apiUrl, apiKey, channelId, apiFormat }), { timeoutMs });
      return {
        ok: true,
        apiUrl,
        message: isOfficialGoogleGeminiChannel(channelId, apiUrl) ? "Gemini 官方接口可访问" : "Gemini 原生接口可访问"
      };
    } catch (error) {
      return { ok: false, apiUrl, message: String(error.message || "服务地址不可达") };
    }
  }
  try {
    await fetchNewApiJson(apiUrl, "/api/status", "", timeoutMs);
    return { ok: true, apiUrl, message: "服务地址可访问" };
  } catch (statusError) {
    if (apiKey) {
      try {
        await fetchGeminiJson(buildNewApiModelsRequest({ apiUrl, apiKey }), { timeoutMs });
        return { ok: true, apiUrl, message: "OpenAI 兼容服务地址可访问" };
      } catch (_) {}
    }
    return { ok: false, apiUrl, message: String(statusError.message || "服务地址不可达") };
  }
}

export async function listThirdPartyGeminiModels(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const config = getConfig(payload);
  const apiUrl = String(config.apiUrl || payload.apiUrl || "").trim();
  const apiKey = String(config.apiKey || payload.apiKey || "").trim();
  const channelId = String(config.channelId || payload.channelId || "").trim().toLowerCase();
  const apiFormat = normalizeCustomApiFormat(config.apiFormat || payload.apiFormat);
  if (!apiUrl) throw new Error("请先填写有效的 NewAPI 服务根地址");
  if (!apiKey) throw new Error("请先在第三方支持中配置当前渠道的 API Key");
  const timeoutMs = getTimeoutMs(payload, 30000);
  const officialOpenAi = isOfficialOpenAiChannel(channelId, apiUrl);
  const pureGemini = isPureGeminiProtocol(channelId, apiUrl, apiFormat);
  if (pureGemini) {
    const baseRequest = buildGeminiModelsRequest({ apiUrl, apiKey, channelId, apiFormat });
    const rawModels = [];
    let nextPageToken = "";
    for (let page = 0; page < 3; page += 1) {
      const pageUrl = nextPageToken
        ? `${baseRequest.url}${baseRequest.url.includes("?") ? "&" : "?"}pageToken=${encodeURIComponent(nextPageToken)}`
        : baseRequest.url;
      const { json } = await fetchGeminiJson({ url: pageUrl, options: baseRequest.options }, { timeoutMs });
      rawModels.push(...parseGeminiModelsResponse(json));
      nextPageToken = String(json && json.nextPageToken || "").trim();
      if (!nextPageToken) break;
    }
    const geminiModels = rawModels.filter((item) => {
      const methods = item.supportedGenerationMethods;
      return !methods.length || methods.some((method) => String(method || "").toLowerCase() === "generatecontent");
    });
    const classified = classifyNewApiModels({ openAiModels: [], geminiModels, pricingModels: [] });
    if (!classified.models.length) {
      throw new Error(
        isOfficialGoogleGeminiChannel(channelId, apiUrl)
          ? "Gemini 官方接口未返回可用模型"
          : "当前 Gemini 原生接口未返回可用模型"
      );
    }
    return {
      ok: true,
      ...classified,
      source: "gemini",
      endpoints: { openai: false, gemini: true, pricing: false }
    };
  }
  const requests = officialOpenAi
    ? [{ id: "openai", request: buildNewApiModelsRequest({ apiUrl, apiKey }) }]
    : [
        { id: "openai", request: buildNewApiModelsRequest({ apiUrl, apiKey }) },
        { id: "gemini", request: buildGeminiModelsRequest({ apiUrl, apiKey, channelId, apiFormat }) },
        { id: "pricing", request: buildNewApiPricingRequest({ apiUrl }) }
      ];
  const responses = await Promise.all(requests.map(async ({ id, request }) => {
    try {
      const response = await fetchGeminiJson(request, { timeoutMs });
      return { id, ok: true, json: response.json };
    } catch (error) {
      return { id, ok: false, error };
    }
  }));
  const byId = Object.fromEntries(responses.map((response) => [response.id, response]));
  if (!byId.openai?.ok && !byId.gemini?.ok) throw (byId.openai?.error || byId.gemini?.error);

  const openAiModels = byId.openai?.ok ? parseNewApiModelsResponse(byId.openai.json) : [];
  const geminiModels = (byId.gemini?.ok ? parseGeminiModelsResponse(byId.gemini.json) : []).filter((item) => {
    const methods = item.supportedGenerationMethods;
    return !methods.length || methods.some((method) => {
      const normalizedMethod = String(method || "").toLowerCase();
      return ["generatecontent", "predict", "generateimages", "imagegeneration"].includes(normalizedMethod);
    });
  });
  const pricingModels = byId.pricing?.ok ? parseNewApiPricingResponse(byId.pricing.json) : [];
  const classified = classifyNewApiModels({ openAiModels, geminiModels, pricingModels });
  if (isMomoChannel(channelId, apiUrl)) {
    for (const key of ["models", "imageModels", "chatModels", "details"]) {
      classified[key] = classified[key].filter(item => !isMomoNonCallableModel(item.id || item));
    }
  }
  if (!classified.models.length) throw new Error(officialOpenAi ? "OpenAI 官方接口未返回可用模型" : "当前 NewAPI 渠道未返回可用模型");
  return {
    ok: true,
    ...classified,
    source: officialOpenAi ? "openai" : "newapi",
    endpoints: {
      openai: Boolean(byId.openai?.ok),
      gemini: Boolean(byId.gemini?.ok),
      pricing: Boolean(byId.pricing?.ok)
    }
  };
}

export async function runThirdPartyGeminiPromptOptimize(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const config = getConfig(payload);
  const apiUrl = String(config.apiUrl || payload.apiUrl || "").trim();
  const apiKey = String(config.apiKey || payload.apiKey || "").trim();
  const channelId = String(config.channelId || payload.channelId || "").trim().toLowerCase();
  const apiFormat = normalizeCustomApiFormat(config.apiFormat || payload.apiFormat);
  const model = normalizeGeminiModelId(config.chatModel || config.selectedModel);
  const prompt = String(payload.prompt || "").trim();
  if (!apiUrl) throw new Error("请先在第三方支持中配置服务地址");
  if (!apiKey) throw new Error("请先在第三方支持中配置当前渠道的 API Key");
  if (!model) throw new Error("请先选择 AI 优化文本模型");
  if (!prompt) throw new Error("请先填写要优化的提示词");
  const systemInstruction = payload.purpose === "lightingChat"
    ? "你是摄影布光助手。依据灯光参数和会话回答最新问题。若用户要求改写布光方案，请输出可直接用于图生图的完整提示词。"
    : "你是专业图像生成提示词优化助手。请保留用户意图，补充画面主体、构图、质感、光影、镜头与风格细节。只输出优化后的提示词，不解释。";
  if (isPureGeminiProtocol(channelId, apiUrl, apiFormat)) {
    const request = buildGeminiGenerateRequest({
      apiUrl,
      apiKey,
      channelId,
      apiFormat,
      model,
      prompt,
      systemInstruction,
      responseModalities: ["TEXT"]
    });
    const { json } = await fetchGeminiJson(request, { timeoutMs: getTimeoutMs(payload) });
    const text = parseGeminiTextResponse(json);
    if (!text) {
      throw new Error("当前 Gemini 原生文字模型未返回可用提示词");
    }
    return { ok: true, text, model };
  }
  const request = buildNewApiChatRequest({
    apiUrl,
    apiKey,
    model,
    prompt,
    systemInstruction
  });
  const { json } = await fetchGeminiJson(request, { timeoutMs: getTimeoutMs(payload) });
  const text = parseNewApiChatResponse(json);
  if (!text) {
    throw new Error("当前渠道的 NewAPI 文字模型未返回可用提示词");
  }
  return { ok: true, text, model };
}
