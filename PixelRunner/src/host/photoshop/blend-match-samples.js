import { activateDocument, normalizeBitsPerChannel, STANDARD_PIXEL_COLOR_PROFILE, STANDARD_PIXEL_COLOR_SPACE } from "./document.js";
import { ensureDeps } from "./deps.js";
import { arrayBufferToBase64, decodeBinaryBase64, toUint8Bytes } from "../../shared/binary-base64.js";
import { getPixelDataInfo, getSrgbSamplePixels, normalizeFloatComponentToByte } from "./pixel-capture.js";
import { getNowMs, getActiveLayer, getLayerId, getSamplingTargetSize } from "./blend-match-common.js";
import { buildStatsFromRgba } from "./blend-match-color.js";
import { setLayerVisible, selectLayerById } from "./blend-match-layers.js";

function buildDataUrl(mimeType, base64) {
  return base64 ? `data:${mimeType};base64,${base64}` : "";
}

// Binary URL reads are unavailable on some plugin:/ WebViews. Only serve the
// two bundled detector files and release each buffer after the last chunk.
const FACE_ASSET_CACHE_TTL_MS = 60000;

const faceAssetBuffers = new Map();

async function resolveFaceAssetStorage(storageOverride) {
  if (storageOverride && storageOverride.localFileSystem) return storageOverride;
  if (typeof require === "function") {
    try {
      const uxp = require("uxp");
      if (uxp && uxp.storage && uxp.storage.localFileSystem) return uxp.storage;
    } catch (_) {}
  }
  const { storage } = await ensureDeps();
  return storage;
}

async function getPluginFaceAssetEntry(folder, name) {
  if (!folder || typeof folder.getEntry !== "function") {
    throw new Error("plugin-folder-unavailable");
  }
  try {
    const assetsFolder = await folder.getEntry("assets");
    if (assetsFolder && typeof assetsFolder.getEntry === "function") {
      const landmarkerFolder = await assetsFolder.getEntry("face-landmarker");
      if (landmarkerFolder && typeof landmarkerFolder.getEntry === "function") {
        const fileEntry = await landmarkerFolder.getEntry(name);
        if (fileEntry) return fileEntry;
      }
    }
  } catch (_) {
    // Fall back to direct relative lookup below for hosts/mocks supporting slash paths.
  }
  return folder.getEntry("assets/face-landmarker/" + name);
}

function scheduleFaceAssetEviction(name, record) {
  if (record.timer) clearTimeout(record.timer);
  const timer = setTimeout(() => {
    if (faceAssetBuffers.get(name) === record) faceAssetBuffers.delete(name);
  }, FACE_ASSET_CACHE_TTL_MS);
  if (timer && typeof timer.unref === "function") timer.unref();
  record.timer = timer;
}

export async function readFaceAssetChunk({ name, offset } = {}, options = {}) {
  if (!["vision_wasm_internal.wasm", "face_landmarker.task"].includes(name) ||
      !Number.isSafeInteger(offset) || offset < 0) throw new Error("invalid-face-asset");
  const useSharedCache = !options || !options.storage;
  let record = useSharedCache ? faceAssetBuffers.get(name) : null;
  if (!record) {
    const loadPromise = (async () => {
      const storage = await resolveFaceAssetStorage(options && options.storage);
      const folder = await storage.localFileSystem.getPluginFolder();
      const file = await getPluginFaceAssetEntry(folder, name);
      const raw = await file.read({ format: storage.formats && storage.formats.binary });
      const bytes = toUint8Bytes(raw);
      if (!bytes || bytes.byteLength === 0) throw new Error("face-asset-empty");
      return bytes;
    })();
    record = { promise: loadPromise, timer: null };
    if (useSharedCache) {
      faceAssetBuffers.set(name, record);
      scheduleFaceAssetEviction(name, record);
      loadPromise.catch(() => {
        if (faceAssetBuffers.get(name) === record) {
          if (record.timer) clearTimeout(record.timer);
          faceAssetBuffers.delete(name);
        }
      });
    }
  } else if (useSharedCache) {
    scheduleFaceAssetEviction(name, record);
  }
  const bytes = await record.promise;
  const size = bytes.byteLength;
  if (offset >= size) throw new Error("invalid-face-offset");
  const end = Math.min(size, offset + 1024 * 1024);
  if (useSharedCache && end === size && faceAssetBuffers.get(name) === record) {
    if (record.timer) clearTimeout(record.timer);
    faceAssetBuffers.delete(name);
  }
  return { base64: arrayBufferToBase64(bytes.subarray(offset, end)), size };
}

function concatUint8Arrays(parts) {
  const totalLength = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(totalLength);
  let offset = 0;
  parts.forEach((part) => {
    out.set(part, offset);
    offset += part.length;
  });
  return out;
}

async function deflateBytes(bytes) {
  if (!bytes || !bytes.length) return null;
  if (typeof CompressionStream === "function") {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
      const buffer = await new Response(stream).arrayBuffer();
      return new Uint8Array(buffer);
    } catch (_) {}
  }
  return buildStoredZlibStream(bytes);
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    a = (a + bytes[index]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function buildStoredZlibStream(bytes) {
  if (!bytes || !bytes.length) return null;
  const blockSize = 0xffff;
  const blockCount = Math.ceil(bytes.length / blockSize);
  const out = new Uint8Array(2 + blockCount * 5 + bytes.length + 4);
  let offset = 0;
  out[offset++] = 0x78;
  out[offset++] = 0x01;
  for (let block = 0; block < blockCount; block += 1) {
    const start = block * blockSize;
    const chunk = bytes.subarray(start, Math.min(bytes.length, start + blockSize));
    const finalBlock = block === blockCount - 1;
    const len = chunk.length;
    const nlen = (~len) & 0xffff;
    out[offset++] = finalBlock ? 0x01 : 0x00;
    out[offset++] = len & 0xff;
    out[offset++] = (len >>> 8) & 0xff;
    out[offset++] = nlen & 0xff;
    out[offset++] = (nlen >>> 8) & 0xff;
    out.set(chunk, offset);
    offset += len;
  }
  const checksum = adler32(bytes);
  out[offset++] = (checksum >>> 24) & 0xff;
  out[offset++] = (checksum >>> 16) & 0xff;
  out[offset++] = (checksum >>> 8) & 0xff;
  out[offset++] = checksum & 0xff;
  return out;
}

const PNG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    c = PNG_CRC_TABLE[(c ^ bytes[index]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function asciiBytes(value) {
  return Uint8Array.from(String(value).split("").map((char) => char.charCodeAt(0)));
}

function uint32Bytes(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0);
  return out;
}

function buildPngChunk(type, data = new Uint8Array()) {
  const typeBytes = asciiBytes(type);
  return concatUint8Arrays([uint32Bytes(data.length), typeBytes, data, uint32Bytes(crc32(concatUint8Arrays([typeBytes, data])))]);
}

export async function encodeRgbaPng(width, height, rgba) {
  const safeWidth = Math.max(1, Math.floor(Number(width) || 1));
  const safeHeight = Math.max(1, Math.floor(Number(height) || 1));
  if (!rgba || rgba.length < safeWidth * safeHeight * 4) return null;
  const bytesPerLine = safeWidth * 4;
  const scanlines = new Uint8Array((bytesPerLine + 1) * safeHeight);
  for (let y = 0; y < safeHeight; y += 1) {
    const rowOffset = y * (bytesPerLine + 1);
    scanlines[rowOffset] = 0;
    scanlines.set(rgba.subarray(y * bytesPerLine, (y + 1) * bytesPerLine), rowOffset + 1);
  }
  const compressed = await deflateBytes(scanlines);
  if (!compressed) return null;
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, safeWidth >>> 0);
  view.setUint32(4, safeHeight >>> 0);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return concatUint8Arrays([
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    buildPngChunk("IHDR", ihdr),
    buildPngChunk("sRGB", Uint8Array.from([0])),
    buildPngChunk("IDAT", compressed),
    buildPngChunk("IEND")
  ]).buffer;
}

export function isFullDocumentBounds(bounds, docInfo, tolerance = 1) {
  if (!bounds || !docInfo) return false;
  const width = Math.max(1, Number(docInfo.width) || 1);
  const height = Math.max(1, Number(docInfo.height) || 1);
  return (
    Math.abs(Number(bounds.left) || 0) <= tolerance &&
    Math.abs(Number(bounds.top) || 0) <= tolerance &&
    Math.abs((Number(bounds.right) || 0) - width) <= tolerance &&
    Math.abs((Number(bounds.bottom) || 0) - height) <= tolerance
  );
}

async function closeDocumentWithoutSaving(action, docRef) {
  if (!docRef) return;
  if (typeof docRef.closeWithoutSaving === "function") {
    await docRef.closeWithoutSaving();
    return;
  }
  await action.batchPlay([{
    _obj: "close",
    _target: [{ _ref: "document", _id: Number(docRef.id) }],
    saving: { _enum: "yesNo", _value: "no" },
    _options: { dialogOptions: "dontDisplay" }
  }], {});
}

async function duplicateDocumentForIsolation(app, action, docRef, name) {
  if (!docRef) throw new Error("原 Photoshop 文档不可用，无法创建隔离采样临时文档。");
  if (typeof docRef.duplicate === "function") {
    const duplicated = await docRef.duplicate(name, false);
    if (duplicated) return duplicated;
  }
  await activateDocument(app, action, Number(docRef.id));
  await action.batchPlay([{
    _obj: "duplicate",
    _target: [{ _ref: "document", _id: Number(docRef.id) }],
    name,
    merged: false,
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  const duplicated = app && app.activeDocument ? app.activeDocument : null;
  if (!duplicated) throw new Error("Photoshop 未返回隔离采样临时文档。");
  return duplicated;
}

function listChildLayers(layerOrDocument) {
  const layers = layerOrDocument && layerOrDocument.layers;
  if (!layers) return [];
  if (Array.isArray(layers)) return layers;
  if (typeof layers.length === "number") return Array.from(layers);
  if (typeof layers.forEach === "function") {
    const out = [];
    layers.forEach((item) => out.push(item));
    return out;
  }
  return [];
}

function branchContainsLayerId(layer, targetLayerId) {
  if (!layer) return false;
  if (Number(layer.id) === Number(targetLayerId)) return true;
  return listChildLayers(layer).some((child) => branchContainsLayerId(child, targetLayerId));
}

async function setOnlyLayerVisibleInDocument(action, docRef, targetLayerId) {
  const targetId = Number(targetLayerId) || 0;
  if (!(targetId > 0)) throw new Error("隔离采样缺少临时 source 图层 ID。");
  const visit = async (layer) => {
    const layerId = Number(layer && layer.id) || 0;
    if (!(layerId > 0)) return;
    const containsTarget = branchContainsLayerId(layer, targetId);
    await setLayerVisible(action, layerId, containsTarget);
    const children = listChildLayers(layer);
    for (const child of children) {
      if (containsTarget) {
        await visit(child);
      } else {
        const childId = Number(child && child.id) || 0;
        if (childId > 0) await setLayerVisible(action, childId, false);
      }
    }
  };
  const roots = listChildLayers(docRef);
  if (!roots.length) throw new Error("隔离采样临时文档没有可枚举图层。");
  for (const layer of roots) {
    await visit(layer);
  }
}

function extractEncodedBase64(encoded) {
  const value = typeof encoded === "string" ? encoded : String((encoded && (encoded.base64 || encoded.data)) || "");
  const commaIndex = value.indexOf(",");
  return commaIndex >= 0 ? value.slice(commaIndex + 1) : value;
}

function getSamplePixels(imaging, doc, bounds, targetSize, layerId) {
  let preferNative = false;
  try { preferNative = normalizeBitsPerChannel(doc.bitsPerChannel) === "SIXTEEN"; } catch (_) {}
  return getSrgbSamplePixels(imaging, {
    documentID: Number(doc.id),
    ...(layerId > 0 ? { layerID: layerId } : {}),
    sourceBounds: bounds,
    targetSize,
    applyAlpha: false
  }, preferNative);
}

async function getImageDataBytes(imageData) {
  if (!imageData) return null;
  if (typeof imageData.getData === "function") {
    try {
      const data = await imageData.getData({ chunky: true, fullRange: false });
      if (data) return data;
    } catch (_) {}
    try {
      const data = await imageData.getData({ chunky: true });
      if (data) return data;
    } catch (_) {}
    try {
      const data = await imageData.getData();
      if (data) return data;
    } catch (_) {}
  }
  if (imageData.data) return imageData.data;
  return null;
}

function getImageDataLength(data) {
  if (!data) return 0;
  if (typeof data.length === "number") return data.length;
  if (typeof data.byteLength === "number") return data.byteLength;
  return 0;
}

function getImageDataComponentSize(imageData, data) {
  const candidates = [
    imageData && imageData.componentSize,
    imageData && imageData.bitsPerComponent,
    imageData && imageData.bitsPerChannel,
    imageData && imageData.depth
  ];
  for (const value of candidates) {
    const parsed = Number(value && (value._value ?? value.value ?? value));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  if (data instanceof Uint16Array || data instanceof Int16Array) return 16;
  if (data instanceof Float32Array || data instanceof Float64Array) return 32;
  if (data instanceof Uint8Array || data instanceof Uint8ClampedArray || data instanceof Int8Array) return 8;
  return 8;
}

function getImageDataComponents(imageData, data, pixelCount) {
  const declared = Number(imageData && imageData.components);
  if (Number.isFinite(declared) && declared > 0) return Math.max(1, Math.floor(declared));
  const length = getImageDataLength(data);
  if (!length || !pixelCount) return 4;
  const componentSize = getImageDataComponentSize(imageData, data);
  if (data instanceof ArrayBuffer) {
    return Math.max(1, Math.floor(length / Math.max(1, Math.ceil(componentSize / 8)) / Math.max(1, pixelCount)));
  }
  return Math.max(1, Math.floor(length / Math.max(1, pixelCount)));
}

function getImageDataValueReader(imageData, data) {
  if (!data) return () => 0;
  const componentSize = getImageDataComponentSize(imageData, data);
  // Photoshop's native 16-bit scale is 0..32768, including the alpha channel.
  const maxValue = componentSize === 16 ? 32768 : 255;
  let source = data;
  if (data instanceof ArrayBuffer) {
    source = componentSize > 8 ? new Uint16Array(data) : new Uint8Array(data);
  }
  if (source instanceof Float32Array || source instanceof Float64Array) {
    return (index) => normalizeFloatComponentToByte(source[index]);
  }
  if (componentSize > 8 || source instanceof Uint16Array || source instanceof Int16Array) {
    return (index) => {
      const value = Number(source[index]) || 0;
      return Math.max(0, Math.min(255, Math.round(value * 255 / maxValue)));
    };
  }
  return (index) => Math.max(0, Math.min(255, Number(source[index]) || 0));
}

function normalizeImageDataToRgba(imageData, data, width, height) {
  const safeWidth = Math.max(1, Number(width) || Number(imageData && imageData.width) || 1);
  const safeHeight = Math.max(1, Number(height) || Number(imageData && imageData.height) || 1);
  const pixelCount = safeWidth * safeHeight;
  const components = getImageDataComponents(imageData, data, pixelCount);
  const bytesPerValue = data instanceof ArrayBuffer ? Math.ceil(getImageDataComponentSize(imageData, data) / 8) : 1;
  if (!data || getImageDataLength(data) < pixelCount * components * bytesPerValue) {
    throw new Error("Photoshop 未返回完整的像素数据。");
  }
  const colorSpace = String((imageData && imageData.colorSpace) || "").trim().toUpperCase();
  if (colorSpace && colorSpace !== "RGB" && colorSpace !== "GRAYSCALE") {
    throw new Error(`Photoshop 返回了 ${colorSpace} 像素；无法将其安全解释为 RGB。`);
  }
  const pixelFormat = String((imageData && imageData.pixelFormat) || (components === 4 ? "RGBA" : components === 3 ? "RGB" : components === 2 ? "GrayscaleAlpha" : "Grayscale"));
  if (/^LAB/.test(pixelFormat.toUpperCase())) {
    throw new Error("Photoshop 返回了 Lab 通道数据；无法将其安全解释为 RGB。请确认 Imaging API 已执行 RGB 转换。");
  }
  const out = new Uint8Array(pixelCount * 4);
  const readValue = getImageDataValueReader(imageData, data);

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const sourceIndex = pixel * components;
    const targetIndex = pixel * 4;
    if (pixelFormat === "RGBA" || components >= 4) {
      out[targetIndex] = readValue(sourceIndex);
      out[targetIndex + 1] = readValue(sourceIndex + 1);
      out[targetIndex + 2] = readValue(sourceIndex + 2);
      out[targetIndex + 3] = readValue(sourceIndex + 3);
    } else if (pixelFormat === "RGB" || components === 3) {
      out[targetIndex] = readValue(sourceIndex);
      out[targetIndex + 1] = readValue(sourceIndex + 1);
      out[targetIndex + 2] = readValue(sourceIndex + 2);
      out[targetIndex + 3] = 255;
    } else if (pixelFormat === "GrayscaleAlpha" || components === 2) {
      const gray = readValue(sourceIndex);
      out[targetIndex] = gray;
      out[targetIndex + 1] = gray;
      out[targetIndex + 2] = gray;
      out[targetIndex + 3] = readValue(sourceIndex + 1);
    } else {
      const gray = readValue(sourceIndex);
      out[targetIndex] = gray;
      out[targetIndex + 1] = gray;
      out[targetIndex + 2] = gray;
      out[targetIndex + 3] = 255;
    }
  }
  return out;
}

// Both rectangles are in document pixels. Pixels outside the region supplied
// by Photoshop are transparent, even when the returned raster has fewer rows.
export function mapSampleRgba(data, width, height, region, bounds, size) {
  if (width === size.width && height === size.height && ["left", "top", "right", "bottom"].every((k) => region[k] === bounds[k])) return data;
  const out = new Uint8Array(size.width * size.height * 4);
  const sampleAxis = (start, end, count, low, high, length) => Int32Array.from({ length: count }, (_, i) =>
    Math.floor(((start + (i + 0.5) * (end - start) / count - low) * length) / (high - low)));
  const xs = sampleAxis(bounds.left, bounds.right, size.width, region.left, region.right, width);
  const ys = sampleAxis(bounds.top, bounds.bottom, size.height, region.top, region.bottom, height);
  for (let y = 0; y < ys.length; y++) {
    if (ys[y] < 0 || ys[y] >= height) continue;
    for (let x = 0; x < xs.length; x++) {
      if (xs[x] < 0 || xs[x] >= width) continue;
      const from = 4 * (ys[y] * width + xs[x]), to = 4 * (y * size.width + x);
      out[to] = data[from];
      out[to + 1] = data[from + 1];
      out[to + 2] = data[from + 2];
      out[to + 3] = data[from + 3];
    }
  }
  return out;
}

export function readSampleRegion(pixels, data, bounds, targetSize) {
  const image = pixels.imageData, width = image.width || targetSize.width, height = image.height || targetSize.height;
  const region = pixels.sourceBounds, scale = 2 ** (pixels.level || 0);
  const returned = region
    ? {
        left: region.left * scale,
        top: region.top * scale,
        right: (region.right ?? region.left + region.width) * scale,
        bottom: (region.bottom ?? region.top + region.height) * scale
      }
    : bounds;
  return mapSampleRgba(normalizeImageDataToRgba(image, data, width, height), width, height, returned, bounds, targetSize);
}

export function referenceFromCapture(reference, bounds, source) {
  const { width, height } = reference;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 320 || height > 320) {
    throw Error("本次任务的校色参考图尺寸无效。");
  }
  const bytes = decodeBinaryBase64(reference.rgba);
  if (bytes.length !== width * height * 4) throw Error("本次任务的校色参考图不完整。");
  const data = mapSampleRgba(bytes, width, height, reference.bounds, bounds, source);
  return { ...source, data, stats: buildStatsFromRgba(data), captureMethod: "submitted-photoshop-capture" };
}

export async function captureCompositeSample(imaging, doc, bounds, maxEdge = 512, encode = false, allowEmptyStats = false, layerId = 0) {
  const targetSize = getSamplingTargetSize(bounds, maxEdge);
  let pixels = null;
  try {
    pixels = await getSamplePixels(imaging, doc, bounds, targetSize, layerId);
    const data = await getImageDataBytes(pixels && pixels.imageData);
    const copy = readSampleRegion(pixels, data, bounds, targetSize);
    let base64 = "";
    let mimeType = "image/jpeg";
    if (encode && getPixelDataInfo(pixels.imageData).componentSize === 8 && pixels.imageData.width === targetSize.width && pixels.imageData.height === targetSize.height && typeof imaging.encodeImageData === "function") {
      try {
        const encoded = await imaging.encodeImageData({
          imageData: pixels.imageData,
          base64: true,
          format: "jpeg",
          quality: 78
        });
        base64 = extractEncodedBase64(encoded);
      } catch (_) {
        base64 = "";
      }
    }
    let stats = null;
    try {
      stats = buildStatsFromRgba(copy);
    } catch (error) {
      if (!allowEmptyStats) throw error;
      stats = {
        count: 0,
        meanR: 0,
        meanG: 0,
        meanB: 0,
        weightedMeanR: 0,
        weightedMeanG: 0,
        weightedMeanB: 0,
        weightedMeanLuma: 0,
        weightedMeanSat: 0,
        meanLuma: 0,
        stdLuma: 0,
        meanSat: 0,
        detailEnergy: 0,
        statsError: error.message || "empty-stats"
      };
    }
    if (encode && !base64) {
      const pngBuffer = await encodeRgbaPng(targetSize.width, targetSize.height, copy);
      base64 = arrayBufferToBase64(pngBuffer);
      mimeType = "image/png";
    }
    return {
      width: targetSize.width,
      height: targetSize.height,
      scaleX: (Math.max(1, Number(bounds.right) - Number(bounds.left))) / Math.max(1, targetSize.width),
      scaleY: (Math.max(1, Number(bounds.bottom) - Number(bounds.top))) / Math.max(1, targetSize.height),
      data: copy,
      sourceComponents: Number(pixels && pixels.imageData && pixels.imageData.components) || Math.floor(data.length / Math.max(1, targetSize.width * targetSize.height)) || 0,
      sourcePixelFormat: String((pixels && pixels.imageData && pixels.imageData.pixelFormat) || ""),
      sourceColorSpace: String((pixels && pixels.imageData && pixels.imageData.colorSpace) || STANDARD_PIXEL_COLOR_SPACE),
      sourceColorProfile: String((pixels && pixels.imageData && pixels.imageData.colorProfile) || STANDARD_PIXEL_COLOR_PROFILE),
      stats,
      base64,
      mimeType,
      dataUrl: buildDataUrl(mimeType, base64)
    };
  } finally {
    try {
      pixels && pixels.imageData && typeof pixels.imageData.dispose === "function" && pixels.imageData.dispose();
    } catch (_) {}
  }
}

export async function captureCompositeRawSample(imaging, doc, bounds, maxEdge = 512, layerId = 0) {
  const targetSize = getSamplingTargetSize(bounds, maxEdge);
  let pixels = null;
  try {
    pixels = await getSamplePixels(imaging, doc, bounds, targetSize, layerId);
    const data = await getImageDataBytes(pixels && pixels.imageData);
    const copy = readSampleRegion(pixels, data, bounds, targetSize);
    return {
      width: targetSize.width,
      height: targetSize.height,
      scaleX: (Math.max(1, Number(bounds.right) - Number(bounds.left))) / Math.max(1, targetSize.width),
      scaleY: (Math.max(1, Number(bounds.bottom) - Number(bounds.top))) / Math.max(1, targetSize.height),
      data: copy,
      sourceComponents: Number(pixels && pixels.imageData && pixels.imageData.components) || Math.floor(data.length / Math.max(1, targetSize.width * targetSize.height)) || 0,
      sourcePixelFormat: String((pixels && pixels.imageData && pixels.imageData.pixelFormat) || ""),
      sourceColorSpace: String((pixels && pixels.imageData && pixels.imageData.colorSpace) || STANDARD_PIXEL_COLOR_SPACE),
      sourceColorProfile: String((pixels && pixels.imageData && pixels.imageData.colorProfile) || STANDARD_PIXEL_COLOR_PROFILE),
      stats: null,
      base64: "",
      mimeType: "",
      dataUrl: ""
    };
  } finally {
    try {
      pixels && pixels.imageData && typeof pixels.imageData.dispose === "function" && pixels.imageData.dispose();
    } catch (_) {}
  }
}

export async function captureIsolatedSourceSampleV2(imaging, app, action, originalDocument, sourceLayerId, bounds, maxEdge = 1536) {
  const originalDocumentId = Number(originalDocument && originalDocument.id) || 0;
  let tempDoc = null;
  try {
    await activateDocument(app, action, originalDocumentId);
    await selectLayerById(action, sourceLayerId);
    tempDoc = await duplicateDocumentForIsolation(app, action, originalDocument, "PixelRunner Pixel Align Source Isolation");
    await activateDocument(app, action, Number(tempDoc.id));
    const tempSourceLayer = getActiveLayer(app);
    const tempSourceLayerId = getLayerId(tempSourceLayer);
    if (!(tempSourceLayerId > 0)) {
      throw new Error("隔离文档未保留活动 source 图层。");
    }
    await setOnlyLayerVisibleInDocument(action, tempDoc, tempSourceLayerId);
    await selectLayerById(action, tempSourceLayerId);
    const sample = await captureCompositeSample(imaging, tempDoc, bounds, maxEdge, false, true);
    sample.captureMethod = "document-duplicate-hide-others";
    sample.tempLayerId = tempSourceLayerId;
    return sample;
  } finally {
    try {
      await activateDocument(app, action, originalDocumentId);
    } catch (_) {}
    if (tempDoc) {
      try {
        await closeDocumentWithoutSaving(action, tempDoc);
      } catch (_) {}
      try {
        await activateDocument(app, action, originalDocumentId);
      } catch (_) {}
    }
  }
}

export function serializeSampleForWebview(sample) {
  if (!sample || !sample.data) return null;
  const data = sample.data instanceof Uint8Array
    ? sample.data
    : new Uint8Array(sample.data);
  const encodedAt = getNowMs();
  return {
    width: sample.width,
    height: sample.height,
    scaleX: sample.scaleX,
    scaleY: sample.scaleY,
    sourceComponents: sample.sourceComponents,
    sourcePixelFormat: sample.sourcePixelFormat,
    sourceColorSpace: sample.sourceColorSpace || STANDARD_PIXEL_COLOR_SPACE,
    sourceColorProfile: sample.sourceColorProfile || STANDARD_PIXEL_COLOR_PROFILE,
    stats: sample.stats,
    base64: arrayBufferToBase64(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)),
    encodingMs: Number((getNowMs() - encodedAt).toFixed(1)),
    byteLength: data.byteLength
  };
}
