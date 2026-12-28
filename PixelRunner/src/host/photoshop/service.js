import { readGalleryImage } from "../gallery-cache.js";
import { checkedBatchPlay, withHistory } from "./commands.js";
import { renderTrace } from "../../shared/render-trace.js";
import { oilHistoryId, checkOilSource } from "./oil-source.js";
import { arrayBufferToBase64 } from "../../shared/binary-base64.js";
import {
  base64ToArrayBuffer,
  detectImageFileType,
  ensureDeps,
  fetchBinaryWithMetadata,
  parseDataUrl,
  validateImageCompleteness,
  deleteFileQuietly,
  writeBinaryFileVerified
} from "./deps.js";
import {
  activateDocument,
  buildDataUrl,
  ensureActiveDocument,
  findOpenDocumentById,
  getDocumentInfo,
  selectBoundsForMask,
  normalizeBounds
} from "./document.js";
import {
  findVisibleTopObservationLayers,
  runToolActionByName,
  setLayerVisible
} from "./tool-actions.js";
import { assertColorGlazeFormat } from "./color-glaze.js";
import { encodeRgbaPng, readFaceAssetChunk, readSampleRegion } from "./blend-match.js";
import { capturePixelsFromTemporaryRgbCopy, getPixelDataInfo, getSrgb8Pixels, selectConsistentPngColorChunks } from "./pixel-capture.js";
import { recoveryFolder, archivedOriginal, storeOriginal } from "../recovery-original.js";
import { normalizeCaptureMaxDimension } from "../../shared/capture-resolution.js";

const DEFAULT_UPLOAD_TARGET_BYTES = 9_000_000;
const DEFAULT_UPLOAD_HARD_LIMIT_BYTES = 10_000_000;
const DEFAULT_UPLOAD_QUALITY_STEPS = [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
let captureDocumentPreviewInFlight = null;

function getUrlHost(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  try {
    return new URL(text).host;
  } catch (_) {
    const match = text.match(/^https?:\/\/([^/?#]+)/i);
    return match ? match[1] : "";
  }
}
function getBoundsSize(bounds) {
  return {
    width: Math.max(1, Number(bounds.right) - Number(bounds.left)),
    height: Math.max(1, Number(bounds.bottom) - Number(bounds.top))
  };
}
function getBoundsCenter(bounds) {
  return {
    x: (Number(bounds.left) + Number(bounds.right)) / 2,
    y: (Number(bounds.top) + Number(bounds.bottom)) / 2
  };
}
function getAspectRatio(width, height) {
  const w = Number(width);
  const h = Number(height);
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? w / h : 0;
}
function isFullDocumentBounds(bounds, docInfo) {
  if (!bounds || !docInfo) return false;
  const width = Math.max(1, Number(docInfo.width) || 1);
  const height = Math.max(1, Number(docInfo.height) || 1);
  return (
    Math.abs(Number(bounds.left) - 0) < 0.01 &&
    Math.abs(Number(bounds.top) - 0) < 0.01 &&
    Math.abs(Number(bounds.right) - width) < 0.01 &&
    Math.abs(Number(bounds.bottom) - height) < 0.01
  );
}

function dimensionsNearlyMatch(widthA, heightA, widthB, heightB, tolerance = 2) {
  return Math.abs(Number(widthA) - Number(widthB)) <= tolerance && Math.abs(Number(heightA) - Number(heightB)) <= tolerance;
}

async function inflatePngData(idatParts) {
  if (!idatParts.length || typeof DecompressionStream !== "function") return null;
  const stream = new Blob(idatParts).stream().pipeThrough(new DecompressionStream("deflate"));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

async function deflatePngData(bytes) {
  if (!bytes || !bytes.length || typeof CompressionStream !== "function") return null;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

function paethPredictor(left, up, upLeft) {
  const p = left + up - upLeft;
  const pa = Math.abs(p - left);
  const pb = Math.abs(p - up);
  const pc = Math.abs(p - upLeft);
  if (pa <= pb && pa <= pc) return left;
  if (pb <= pc) return up;
  return upLeft;
}

// The inflater owns this buffer. Keep the row prefixes so it can also be
// compressed directly after anchoring, without a second pixel plane.
function unfilterPngScanlines(bytes, height, bytesPerPixel, stride) {
  if (!bytes || bytes.length !== stride * height) return false;
  for (let row = 0; row < bytes.length; row += stride) {
    const filter = bytes[row];
    if (!filter) continue;
    if (filter > 4) return false;
    bytes[row] = 0;
    for (let i = row + 1; i < row + stride; i += 1) {
      const hasLeft = i > row + bytesPerPixel;
      const left = hasLeft ? bytes[i - bytesPerPixel] : 0;
      const up = row ? bytes[i - stride] : 0;
      if (filter === 1) bytes[i] += left;
      else if (filter === 2) bytes[i] += up;
      else if (filter === 3) bytes[i] += (left + up) >>> 1;
      else bytes[i] += paethPredictor(left, up, row && hasLeft ? bytes[i - stride - bytesPerPixel] : 0);
    }
  }
  return true;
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

function buildPngRgbaBuffer(width, height, compressedScanlines, colorChunks) {
  const ihdr = new Uint8Array(13);
  const header = new DataView(ihdr.buffer);
  header.setUint32(0, width);
  header.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const chunks = [
    { type: "IHDR", data: ihdr },
    ...selectConsistentPngColorChunks(colorChunks),
    { type: "IDAT", data: compressedScanlines },
    { type: "IEND", data: new Uint8Array() }
  ];
  // Write each chunk and compute its CRC in the final file buffer.
  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + 12 + chunk.data.length, 8));
  const view = new DataView(bytes.buffer);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let offset = 8;
  for (const { type, data } of chunks) {
    view.setUint32(offset, data.length);
    for (let i = 0; i < 4; i++) bytes[offset + 4 + i] = type.charCodeAt(i);
    bytes.set(data, offset + 8);
    const end = offset + 8 + data.length;
    view.setUint32(end, crc32(bytes.subarray(offset + 4, end)));
    offset = end + 4;
  }
  return bytes.buffer;
}

const PNG_COLOR_METADATA_CHUNKS = new Set(["cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "cICP", "mDCv", "cLLi"]);

async function buildBoundsAnchoredPng({ width, height, colorType, _meta }) {
  const { scanlines, colorChunks } = _meta;
  if (colorType !== 6 || !scanlines) return null;
  const stride = width * 4 + 1;
  for (const row of [0, (height - 1) * stride]) {
    for (const offset of [row + 1, row + stride - 4]) {
      if (scanlines[offset + 3] === 0) scanlines.set([0, 0, 0, 1], offset);
    }
  }
  const compressed = await deflatePngData(scanlines);
  return compressed ? buildPngRgbaBuffer(width, height, compressed, colorChunks) : null;
}

function getPngAlphaAt(rawPixels, offset, info) {
  if (info.colorType === 6) return rawPixels[offset + 3];
  if (info.colorType === 4) return rawPixels[offset + 1];
  if (info.colorType === 3) {
    const index = rawPixels[offset];
    return info.transparencyTable && index < info.transparencyTable.length ? info.transparencyTable[index] : 255;
  }
  if (info.colorType === 0 && info.transparentGray !== null) {
    return rawPixels[offset] === info.transparentGray ? 0 : 255;
  }
  if (info.colorType === 2 && info.transparentRgb) {
    return rawPixels[offset] === info.transparentRgb.r &&
      rawPixels[offset + 1] === info.transparentRgb.g &&
      rawPixels[offset + 2] === info.transparentRgb.b
      ? 0
      : 255;
  }
  return 255;
}

async function readPngAlphaBounds(pngInfo, idatParts) {
  const { width, height, colorType, _meta } = pngInfo;
  if (pngInfo.interlaceMethod !== 0 || pngInfo.bitDepth !== 8 || !idatParts.length) return null;
  const bytesPerPixel = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 })[colorType];
  if (!bytesPerPixel) return null;
  const scanlines = await inflatePngData(idatParts);
  const stride = width * bytesPerPixel + 1;
  if (!unfilterPngScanlines(scanlines, height, bytesPerPixel, stride)) return null;
  if (colorType === 6) _meta.scanlines = scanlines;
  let left = width;
  let top = height;
  let right = 0;
  let bottom = 0;
  // Only the outer two visible pixels of a row can affect the bounds.
  for (let y = 0; y < height; y += 1) {
    const start = y * stride + 1;
    let first = 0;
    while (first < width && !getPngAlphaAt(scanlines, start + first * bytesPerPixel, _meta)) first++;
    if (first === width) continue;
    let last = width - 1;
    while (last > first && !getPngAlphaAt(scanlines, start + last * bytesPerPixel, _meta)) last--;
    left = Math.min(left, first);
    right = Math.max(right, last + 1);
    top = Math.min(top, y);
    bottom = y + 1;
  }

  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

async function parsePngInfo(buffer, scanAlphaBounds = true) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 33) return null;
  const bytes = new Uint8Array(buffer);
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!signature.every((value, index) => bytes[index] === value)) return null;

  const view = new DataView(buffer);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const bitDepth = bytes[24];
  const colorType = bytes[25];
  const interlaceMethod = bytes[28];
  let hasTransparency = colorType === 4 || colorType === 6;
  const idatParts = [];
  const colorChunks = [];
  let transparencyTable = null;
  let transparentGray = null;
  let transparentRgb = null;
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const typeOffset = offset + 4;
    const dataOffset = offset + 8;
    const type = String.fromCharCode(bytes[typeOffset], bytes[typeOffset + 1], bytes[typeOffset + 2], bytes[typeOffset + 3]);
    if (type === "IDAT") {
      if (scanAlphaBounds) idatParts.push(bytes.subarray(dataOffset, dataOffset + length));
    } else if (PNG_COLOR_METADATA_CHUNKS.has(type)) {
      colorChunks.push({ type, data: bytes.subarray(dataOffset, dataOffset + length) });
    } else if (type === "tRNS") {
      hasTransparency = true;
      if (colorType === 3) {
        transparencyTable = bytes.slice(dataOffset, dataOffset + length);
      } else if (colorType === 0 && length >= 2) {
        transparentGray = bytes[dataOffset + 1];
      } else if (colorType === 2 && length >= 6) {
        transparentRgb = {
          r: bytes[dataOffset + 1],
          g: bytes[dataOffset + 3],
          b: bytes[dataOffset + 5]
        };
      }
    }
    offset += 12 + length;
    if (type === "IEND" || offset > bytes.length) break;
  }

  const pngInfo = {
    isPng: true,
    width: Math.max(1, Number(width) || 1),
    height: Math.max(1, Number(height) || 1),
    bitDepth,
    colorType,
    interlaceMethod,
    hasTransparency,
    alphaBounds: null,
    boundsAnchored: false,
    _meta: {
      colorType,
      scanlines: null,
      colorChunks,
      transparencyTable,
      transparentGray,
      transparentRgb
    }
  };

  if (hasTransparency && scanAlphaBounds) {
    try {
      pngInfo.alphaBounds = await readPngAlphaBounds(pngInfo, idatParts);
    } catch (_) {
      pngInfo.alphaBounds = null;
    }
  }

  return pngInfo;
}

function sanitizePngInfo(pngInfo) {
  if (!pngInfo) return null;
  const safeInfo = { ...pngInfo };
  delete safeInfo._meta;
  return safeInfo;
}

export function mergeCachedPngInfo(parsedPngInfo, cachedResultImage) {
  if (!parsedPngInfo) return null;
  const cached = cachedResultImage && typeof cachedResultImage === "object" ? cachedResultImage : null;
  if (!cached) return parsedPngInfo;

  const width = Math.max(1, Number(parsedPngInfo.width) || 1);
  const height = Math.max(1, Number(parsedPngInfo.height) || 1);
  if (!dimensionsNearlyMatch(width, height, Number(cached.width), Number(cached.height), 0)) {
    return parsedPngInfo;
  }

  const cachedAlphaBounds = normalizeBounds(cached.alphaBounds);
  const alphaBounds = cachedAlphaBounds &&
    cachedAlphaBounds.left >= 0 &&
    cachedAlphaBounds.top >= 0 &&
    cachedAlphaBounds.right <= width &&
    cachedAlphaBounds.bottom <= height
    ? {
        ...cachedAlphaBounds,
        width: cachedAlphaBounds.right - cachedAlphaBounds.left,
        height: cachedAlphaBounds.bottom - cachedAlphaBounds.top
      }
    : parsedPngInfo.alphaBounds;

  return {
    ...parsedPngInfo,
    hasTransparency: parsedPngInfo.hasTransparency || cached.hasTransparency === true,
    alphaBounds,
    boundsAnchored: parsedPngInfo.boundsAnchored === true || cached.boundsAnchored === true
  };
}

// Keep temporary scanlines scoped to preparation, never to a Photoshop modal or cached result.
export async function preparePngPlacement(buffer, options = {}) {
  const preserveCanvasBounds = options.preserveCanvasBounds === true;
  const anchorTransparentCanvas = options.anchorTransparentCanvas === true;
  // Canvas-based placement uses the full extent, including transparent margins.
  // It needs the PNG header but never uses per-pixel alpha bounds.
  const parsedPngInfo = buffer ? await parsePngInfo(buffer, !preserveCanvasBounds || anchorTransparentCanvas) : null;
  const pngInfo = mergeCachedPngInfo(parsedPngInfo, options.resultImage);
  const pngAlphaBounds = pngInfo && pngInfo.alphaBounds ? pngInfo.alphaBounds : null;
  const pngAlphaUsesPartialCanvas = Boolean(
    pngInfo &&
    pngAlphaBounds &&
    !dimensionsNearlyMatch(
      Number(pngAlphaBounds.width),
      Number(pngAlphaBounds.height),
      Number(pngInfo.width),
      Number(pngInfo.height)
    )
  );
  let placementBuffer = buffer;
  if (!options.cacheOnly && pngInfo && pngInfo.hasTransparency && pngAlphaUsesPartialCanvas && (!preserveCanvasBounds || anchorTransparentCanvas)) {
    try {
      const anchoredBuffer = await buildBoundsAnchoredPng(pngInfo);
      if (anchoredBuffer instanceof ArrayBuffer && anchoredBuffer.byteLength > 0) {
        placementBuffer = anchoredBuffer;
        pngInfo.boundsAnchored = true;
      }
    } catch (_) {
      pngInfo.boundsAnchored = false;
    }
  }
  return { pngInfo: sanitizePngInfo(pngInfo), pngAlphaUsesPartialCanvas, placementBuffer };
}

function extractEncodedBase64(encoded) {
  if (!encoded) return "";
  if (typeof encoded === "string") return encoded.trim();
  if (encoded instanceof ArrayBuffer) return arrayBufferToBase64(encoded);
  if (ArrayBuffer.isView(encoded)) {
    const view = encoded;
    return arrayBufferToBase64(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
  }
  if (typeof encoded === "object") {
    const direct = [
      encoded.base64,
      encoded.data,
      encoded.value,
      encoded.string,
      encoded.output
    ].find((item) => typeof item === "string" && item.trim());
    if (direct) return direct.trim();

    const nestedBuffer = [encoded.arrayBuffer, encoded.buffer, encoded.dataBuffer].find(
      (item) => item instanceof ArrayBuffer || ArrayBuffer.isView(item)
    );
    if (nestedBuffer instanceof ArrayBuffer) return arrayBufferToBase64(nestedBuffer);
    if (nestedBuffer && ArrayBuffer.isView(nestedBuffer)) {
      return arrayBufferToBase64(
        nestedBuffer.buffer.slice(nestedBuffer.byteOffset, nestedBuffer.byteOffset + nestedBuffer.byteLength)
      );
    }
  }
  return "";
}

function parseLayerBounds(bounds) {
  return normalizeBounds(bounds);
}

function toPixelNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value && typeof value === "object") {
    const nested = value._value ?? value.value;
    const parsed = Number(nested);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseTransformPoint(point) {
  if (Array.isArray(point) && point.length >= 2) {
    const x = toPixelNumber(point[0]);
    const y = toPixelNumber(point[1]);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }
  if (point && typeof point === "object") {
    const x = toPixelNumber(point.x ?? point.horizontal ?? point.left);
    const y = toPixelNumber(point.y ?? point.vertical ?? point.top);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }
  return null;
}

function parseTransformBounds(transform) {
  if (!transform) return null;
  let points = [];
  if (Array.isArray(transform)) {
    if (transform.length >= 8 && transform.every((item) => toPixelNumber(item) !== null)) {
      points = [
        { x: toPixelNumber(transform[0]), y: toPixelNumber(transform[1]) },
        { x: toPixelNumber(transform[2]), y: toPixelNumber(transform[3]) },
        { x: toPixelNumber(transform[4]), y: toPixelNumber(transform[5]) },
        { x: toPixelNumber(transform[6]), y: toPixelNumber(transform[7]) }
      ];
    } else {
      points = transform.map(parseTransformPoint).filter(Boolean);
    }
  } else if (typeof transform === "object") {
    points = [
      transform.topLeft,
      transform.topRight,
      transform.bottomRight,
      transform.bottomLeft,
      transform.quadTopLeft,
      transform.quadTopRight,
      transform.quadBottomRight,
      transform.quadBottomLeft
    ].map(parseTransformPoint).filter(Boolean);
  }
  if (points.length < 2) return null;
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const right = Math.max(...xs);
  const bottom = Math.max(...ys);
  return right > left && bottom > top ? { left, top, right, bottom } : null;
}

async function getActivePlacedLayerTransformBounds(action) {
  if (!action || typeof action.batchPlay !== "function") return null;
  try {
    const result = await checkedBatchPlay(action, [{
      _obj: "get",
      _target: [
        { _property: "smartObjectMore" },
        { _ref: "layer", _enum: "ordinal", _value: "targetEnum" }
      ],
      _options: { dialogOptions: "dontDisplay" }
    }], {});
    const smartObjectMore = result && result[0] && result[0].smartObjectMore;
    return parseTransformBounds(smartObjectMore && (smartObjectMore.transform || smartObjectMore.nonAffineTransform));
  } catch (_) {
    return null;
  }
}
function clampBoundsToDocument(bounds, docInfo) {
  const width = Math.max(1, Number(docInfo && docInfo.width) || 1);
  const height = Math.max(1, Number(docInfo && docInfo.height) || 1);
  if (!bounds) {
    return {
      left: 0,
      top: 0,
      right: width,
      bottom: height
    };
  }

  const left = Math.max(0, Math.min(width - 1, Math.floor(Number(bounds.left) || 0)));
  const top = Math.max(0, Math.min(height - 1, Math.floor(Number(bounds.top) || 0)));
  const right = Math.max(left + 1, Math.min(width, Math.ceil(Number(bounds.right) || width)));
  const bottom = Math.max(top + 1, Math.min(height, Math.ceil(Number(bounds.bottom) || height)));
  return { left, top, right, bottom };
}

function expandBoundsWithinDocument(bounds, padding, docInfo) {
  const source = clampBoundsToDocument(bounds, docInfo);
  const amount = Math.max(0, Math.min(4096, Math.floor(Number(padding) || 0)));
  if (!amount) return source;
  return clampBoundsToDocument({
    left: source.left - amount,
    top: source.top - amount,
    right: source.right + amount,
    bottom: source.bottom + amount
  }, docInfo);
}

function getPreviewTargetSize(sourceWidth, sourceHeight, maxDimension, maxPixels = 0) {
  const width = Math.max(1, Number(sourceWidth) || 1);
  const height = Math.max(1, Number(sourceHeight) || 1);
  const limitedPixels = Math.max(0, Math.floor(Number(maxPixels) || 0));
  const dimensionRatio = maxDimension > 0 ? Math.min(1, maxDimension / Math.max(width, height)) : 1;
  const pixelRatio = limitedPixels > 0
    ? Math.min(1, Math.sqrt(limitedPixels / Math.max(1, width * height)))
    : 1;
  const ratio = Math.min(dimensionRatio, pixelRatio);
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio))
  };
}

async function getPixelsWithFallback(imaging, options) {
  return getSrgb8Pixels(imaging, options, (requested) => capturePixelsFromTemporaryRgbCopy(imaging, requested));
}
async function getSelectionPixels(imaging, options) {
  if (!imaging || typeof imaging.getSelection !== "function") {
    throw new Error("当前 Photoshop 版本不支持读取不规则选区蒙版");
  }
  return imaging.getSelection(options);
}

async function selectCompositeChannel(action) {
  try {
    await checkedBatchPlay(action, [{
      _obj: "select",
      _target: [{ _ref: "channel", _enum: "channel", _value: "RGB" }],
      makeVisible: false,
      _options: { dialogOptions: "dontDisplay" }
    }], {});
  } catch (_) {}
}

async function deleteChannelByName(action, channelName) {
  try {
    await checkedBatchPlay(action, [{
      _obj: "delete",
      _target: [{ _ref: "channel", _name: channelName }],
      _options: { dialogOptions: "dontDisplay" }
    }], {});
    return true;
  } catch (_) {
    return false;
  }
}

export function documentHasChannelNamed(docRef, channelName) {
  const name = String(channelName || "").trim();
  if (!docRef || !name) return false;
  let channels;
  try {
    channels = docRef.channels;
  } catch (_) {
    return null;
  }
  if (!channels) return null;
  try {
    let list = null;
    if (Array.isArray(channels)) {
      list = channels;
    } else if (typeof channels[Symbol.iterator] === "function") {
      list = Array.from(channels);
    } else if (Number.isFinite(Number(channels.length))) {
      list = Array.from({ length: Number(channels.length) }, (_, index) => channels[index]).filter(Boolean);
    }
    if (!list) return null;
    return list.some((channel) => String(channel && channel.name || "").trim() === name);
  } catch (_) {
    return null;
  }
}

const cleanedSelectionSnapshotKeys = new Set();

function getSelectionSnapshotKey(documentId, channelName) {
  return `${Number(documentId) || 0}:${String(channelName || "").trim()}`;
}

function rememberCleanedSelectionSnapshot(documentId, channelName) {
  if (cleanedSelectionSnapshotKeys.size >= 256) cleanedSelectionSnapshotKeys.clear();
  cleanedSelectionSnapshotKeys.add(getSelectionSnapshotKey(documentId, channelName));
}

async function createSelectionSnapshotChannel(action, documentId) {
  const channelName = `PixelRunner GF Snapshot ${Number(documentId) || 0} ${Date.now()} ${Math.random().toString(36).slice(2, 7)}`;
  await checkedBatchPlay(action, [{
    _obj: "duplicate",
    _target: [{ _ref: "channel", _property: "selection" }],
    name: channelName,
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  await selectCompositeChannel(action);
  return channelName;
}

async function captureSelectionMaskDataUrl(imaging, doc, sourceBounds, targetSize) {
  let pixels = null;
  try {
    pixels = await getSelectionPixels(imaging, {
      documentID: Number(doc.id),
      sourceBounds,
      targetSize,
      componentSize: 8
    });
    if (!pixels || !pixels.imageData) throw new Error("Photoshop 未返回当前选区像素数据");
    const encoded = await imaging.encodeImageData({
      imageData: pixels.imageData,
      base64: true,
      format: "png"
    });
    const base64 = extractEncodedBase64(encoded);
    if (base64) return buildDataUrl("image/png", base64);
    throw new Error("Photoshop 返回了空的选区蒙版");
  } finally {
    try {
      pixels && pixels.imageData && typeof pixels.imageData.dispose === "function" && pixels.imageData.dispose();
    } catch (_) {}
  }
}

async function createTemporarySelectionMaskLayer(action) {
  const layerName = `PixelRunner GF Mask ${Date.now()} ${Math.random().toString(36).slice(2, 7)}`;
  const result = await checkedBatchPlay(action, [{
    _obj: "make",
    _target: [{ _ref: "contentLayer" }],
    using: {
      _obj: "contentLayer",
      name: layerName,
      type: {
        _obj: "solidColorLayer",
        color: {
          _obj: "RGBColor",
          red: 255,
          grain: 255,
          blue: 255
        }
      }
    },
    _options: { dialogOptions: "dontDisplay" }
  }], {});

  let layerId = Number(result && result[0] && result[0].layerID) || 0;
  let descriptor = layerId > 0 ? await getLayerDescriptorById(action, layerId) : null;
  if (String(descriptor && descriptor.name || "") !== layerName) {
    const descriptorResult = await checkedBatchPlay(action, [{
      _obj: "get",
      _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
      _options: { dialogOptions: "dontDisplay" }
    }], {});
    descriptor = descriptorResult && descriptorResult[0] ? descriptorResult[0] : null;
    layerId = Number(descriptor && descriptor.layerID) || 0;
  }
  if (!(layerId > 0) || String(descriptor && descriptor.name || "") !== layerName) {
    throw new Error("Photoshop 返回的临时蒙版图层身份不一致，已停止捕获");
  }
  await selectLayerById(action, layerId);
  return {
    layerId,
    layerName,
    hasUserMask: Boolean(descriptor && (descriptor.hasUserMask === true || descriptor.userMaskEnabled === true))
  };
}

async function getLayerDescriptorById(action, layerId) {
  const result = await checkedBatchPlay(action, [{
    _obj: "get",
    _target: [{ _ref: "layer", _id: Number(layerId) }],
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  return result && result[0] ? result[0] : null;
}

async function createTransparentMaskDocument(app, action, name, targetSize, resolution) {
  const width = Math.max(1, Math.round(Number(targetSize && targetSize.width) || 1));
  const height = Math.max(1, Math.round(Number(targetSize && targetSize.height) || 1));
  const resolutionValue = Number(resolution && (resolution._value ?? resolution.value ?? resolution));
  const safeResolution = Math.max(1, Number.isFinite(resolutionValue) ? resolutionValue : 72);
  if (app && app.documents && typeof app.documents.add === "function") {
    try {
      const created = await app.documents.add({
        width,
        height,
        resolution: safeResolution,
        name,
        mode: "RGBColorMode",
        fill: "transparent"
      });
      if (created) return created;
    } catch (error) {
      console.warn("[PixelRunner/Photoshop] DOM temporary mask document creation failed; using BatchPlay", error);
    }
  }

  await checkedBatchPlay(action, [{
    _obj: "make",
    new: { _class: "document" },
    using: {
      _obj: "document",
      name,
      mode: { _class: "RGBColorMode" },
      width: { _unit: "pixelsUnit", _value: width },
      height: { _unit: "pixelsUnit", _value: height },
      resolution: { _unit: "densityUnit", _value: safeResolution },
      pixelScaleFactor: 1,
      fill: { _enum: "fill", _value: "transparent" }
    },
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  const created = app && app.activeDocument ? app.activeDocument : null;
  if (!created) throw new Error("Photoshop 未能创建临时蒙版文档");
  return created;
}

async function exportDocumentAsPng(storage, action, docRef, filePrefix = "pixelrunner-selection-mask") {
  const tempFolder = await storage.localFileSystem.getTemporaryFolder();
  const tempFile = await tempFolder.createFile(`${filePrefix}-${Date.now()}.png`, { overwrite: true });
  try {
    const sessionToken = await storage.localFileSystem.createSessionToken(tempFile);
    await checkedBatchPlay(action, [{
      _obj: "save",
      as: {
        _obj: "PNGFormat",
        method: { _enum: "PNGMethod", _value: "quick" }
      },
      in: { _path: sessionToken, _kind: "local" },
      documentID: Number(docRef && docRef.id),
      copy: true,
      lowerCase: true,
      saveStage: { _enum: "saveStageType", _value: "saveStageOS" },
      _options: { dialogOptions: "dontDisplay" }
    }], {});
    const rawBuffer = await tempFile.read({ format: storage.formats.binary });
    const arrayBuffer = rawBuffer instanceof ArrayBuffer
      ? rawBuffer
      : ArrayBuffer.isView(rawBuffer)
        ? rawBuffer.buffer.slice(rawBuffer.byteOffset, rawBuffer.byteOffset + rawBuffer.byteLength)
        : new Uint8Array(rawBuffer || []).buffer;
    if (!arrayBuffer.byteLength) throw new Error("Photoshop 导出了空的选区蒙版 PNG");
    return arrayBuffer;
  } finally {
    await deleteFileQuietly(tempFile);
  }
}

async function positionMaskLayerInTargetDocument(action, layerId, selectionBounds, sourceBounds, targetSize) {
  const sourceWidth = Math.max(1, Number(sourceBounds.right) - Number(sourceBounds.left));
  const sourceHeight = Math.max(1, Number(sourceBounds.bottom) - Number(sourceBounds.top));
  const targetWidth = Math.max(1, Number(targetSize && targetSize.width) || 1);
  const targetHeight = Math.max(1, Number(targetSize && targetSize.height) || 1);
  const scaleX = targetWidth / sourceWidth;
  const scaleY = targetHeight / sourceHeight;

  if (Math.abs(scaleX - 1) > 0.0001 || Math.abs(scaleY - 1) > 0.0001) {
    await transformLayerScale(action, layerId, scaleX * 100, scaleY * 100);
  }

  const descriptor = await getLayerDescriptorById(action, layerId);
  const transformedBounds = normalizeBounds(descriptor && descriptor.bounds);
  const targetSelectionBounds = {
    left: (Number(selectionBounds.left) - Number(sourceBounds.left)) * scaleX,
    top: (Number(selectionBounds.top) - Number(sourceBounds.top)) * scaleY,
    right: (Number(selectionBounds.right) - Number(sourceBounds.left)) * scaleX,
    bottom: (Number(selectionBounds.bottom) - Number(sourceBounds.top)) * scaleY
  };
  const currentCenter = transformedBounds
    ? getBoundsCenter(transformedBounds)
    : getBoundsCenter(selectionBounds);
  if (!transformedBounds) {
    console.warn("[PixelRunner/Photoshop] temporary mask is outside the target canvas; positioning from selection center");
  }
  const targetCenter = getBoundsCenter(targetSelectionBounds);
  const dx = targetCenter.x - currentCenter.x;
  const dy = targetCenter.y - currentCenter.y;
  if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
    await transformLayerOffset(action, layerId, dx, dy);
  }
}

async function captureGenerativeFillAssets(deps, doc, selectionBounds, sourceBounds, targetSize, quality, options = {}) {
  const { photoshop, storage } = deps;
  const app = photoshop.app;
  const imaging = photoshop.imaging;
  const action = photoshop.action;
  if (!imaging || typeof imaging.getPixels !== "function" || typeof imaging.encodeImageData !== "function") {
    throw new Error("Photoshop imaging API is unavailable");
  }
  const documentId = Number(doc && doc.id) || 0;
  const originalLayer = doc && doc.activeLayers && doc.activeLayers[0];
  const originalLayerId = Number(originalLayer && originalLayer.id) || 0;
  let maskLayerId = 0;
  let maskLayerName = "";
  let maskDocument = null;
  let preservedSelectionChannel = "";
  let selectionMaskDataUrl = "";
  const selectionMaskBounds = normalizeBounds(sourceBounds);
  const selectionMaskWidth = Math.max(1, Number(targetSize && targetSize.width) || 1);
  const selectionMaskHeight = Math.max(1, Number(targetSize && targetSize.height) || 1);
  console.log("[PixelRunner/Photoshop] generativeFillCapture:mask-export-start", {
    documentId,
    selectionBounds,
    sourceBounds,
    targetSize
  });
  try {
    await activateDocument(app, action, documentId);
    try {
      preservedSelectionChannel = await createSelectionSnapshotChannel(action, documentId);
    } catch (_) {
      preservedSelectionChannel = "";
    }
    const temporaryLayer = await createTemporarySelectionMaskLayer(action);
    maskLayerId = temporaryLayer.layerId;
    maskLayerName = temporaryLayer.layerName;
    console.log("[PixelRunner/Photoshop] generativeFillCapture:mask-layer-created", JSON.stringify({
      maskLayerId,
      maskLayerName,
      hasUserMask: temporaryLayer.hasUserMask
    }));
    if (!temporaryLayer.hasUserMask) {
      console.log("[PixelRunner/Photoshop] generativeFillCapture:mask-apply-start");
      await applyLayerMaskFromSelection(action);
      console.log("[PixelRunner/Photoshop] generativeFillCapture:mask-apply-complete");
    } else {
      console.log("[PixelRunner/Photoshop] generativeFillCapture:mask-already-attached");
    }
    const sourceMaskLayer = doc && doc.activeLayers && doc.activeLayers[0];
    if (!sourceMaskLayer || Number(sourceMaskLayer.id) !== maskLayerId || typeof sourceMaskLayer.duplicate !== "function") {
      throw new Error("Photoshop 未能访问临时选区蒙版图层");
    }

    console.log("[PixelRunner/Photoshop] generativeFillCapture:mask-position-start", JSON.stringify({ maskLayerId }));
    await positionMaskLayerInTargetDocument(action, maskLayerId, selectionBounds, sourceBounds, targetSize);
    console.log("[PixelRunner/Photoshop] generativeFillCapture:mask-position-complete");

    console.log("[PixelRunner/Photoshop] generativeFillCapture:mask-document-start");
    maskDocument = await createTransparentMaskDocument(
      app,
      action,
      `PixelRunner GF Export ${Date.now()}`,
      targetSize,
      doc && doc.resolution
    );
    console.log("[PixelRunner/Photoshop] generativeFillCapture:mask-document-created", JSON.stringify({
      documentId: Number(maskDocument && maskDocument.id) || 0,
      width: selectionMaskWidth,
      height: selectionMaskHeight
    }));

    await activateDocument(app, action, documentId);
    await selectLayerById(action, maskLayerId);
    const duplicatedLayer = await sourceMaskLayer.duplicate(maskDocument);
    await activateDocument(app, action, Number(maskDocument.id));
    const duplicatedLayerId = Number(duplicatedLayer && duplicatedLayer.id)
      || Number(maskDocument.activeLayers && maskDocument.activeLayers[0] && maskDocument.activeLayers[0].id)
      || 0;
    if (!(duplicatedLayerId > 0)) throw new Error("Photoshop 未能复制临时选区蒙版图层");
    await selectLayerById(action, duplicatedLayerId);

    console.log("[PixelRunner/Photoshop] generativeFillCapture:mask-export-file-start");
    let maskBuffer = null;
    try {
      maskBuffer = await exportDocumentAsPng(storage, action, maskDocument);
    } catch (exportError) {
      console.warn("[PixelRunner/Photoshop] generativeFillCapture PNG save failed; falling back to imaging pixels", exportError);
      let maskPixels = null;
      try {
        const maskDocBounds = { left: 0, top: 0, right: selectionMaskWidth, bottom: selectionMaskHeight };
        const maskTargetSize = { width: selectionMaskWidth, height: selectionMaskHeight };
        maskPixels = await getPixelsWithFallback(imaging, {
          documentID: Number(maskDocument.id),
          sourceBounds: maskDocBounds,
          targetSize: maskTargetSize,
          componentSize: 8,
          applyAlpha: false
        });
        if (!maskPixels || !maskPixels.imageData) throw exportError;
        const maskBytes = await maskPixels.imageData.getData({ chunky: true });
        const rgba = readSampleRegion(maskPixels, maskBytes, maskDocBounds, maskTargetSize);
        maskBuffer = await encodeRgbaPng(selectionMaskWidth, selectionMaskHeight, rgba);
      } finally {
        try {
          maskPixels && maskPixels.imageData && typeof maskPixels.imageData.dispose === "function" && maskPixels.imageData.dispose();
        } catch (_) {}
      }
    }
    selectionMaskDataUrl = buildDataUrl("image/png", arrayBufferToBase64(maskBuffer));
    console.log("[PixelRunner/Photoshop] generativeFillCapture:mask-export-file-complete", JSON.stringify({
      bytes: maskBuffer.byteLength,
      width: selectionMaskWidth,
      height: selectionMaskHeight,
      sourceBounds: selectionMaskBounds
    }));
  } finally {
    if (maskDocument) {
      try {
        await closeDocumentWithoutSaving(action, maskDocument);
      } catch (error) {
        console.warn("[PixelRunner/Photoshop] failed to close temporary selection mask document", error);
      }
      maskDocument = null;
    }
    try {
      await activateDocument(app, action, documentId);
    } catch (_) {}
    if (maskLayerId > 0) {
      try {
        const descriptor = await getLayerDescriptorById(action, maskLayerId);
        if (String(descriptor && descriptor.name || "") === maskLayerName) {
          await deleteLayerById(action, maskLayerId);
        } else {
          console.warn("[PixelRunner/Photoshop] skipped temporary layer cleanup because identity changed", JSON.stringify({
            maskLayerId,
            expectedName: maskLayerName,
            actualName: String(descriptor && descriptor.name || "")
          }));
        }
      } catch (error) {
        console.warn("[PixelRunner/Photoshop] failed to delete temporary selection mask layer", error);
      }
    }
    if (originalLayerId > 0) {
      try {
        await selectLayerById(action, originalLayerId);
      } catch (_) {}
    }
    if (preservedSelectionChannel) {
      try {
        await loadSelectionFromChannel(action, preservedSelectionChannel);
      } catch (_) {}
      try {
        await deleteChannelByName(action, preservedSelectionChannel);
      } catch (_) {}
      await selectCompositeChannel(action);
    }
  }
  console.log("[PixelRunner/Photoshop] generativeFillCapture:mask-export-complete");

  let contextPixels = null;
  console.log("[PixelRunner/Photoshop] generativeFillCapture:context-start", {
    documentId,
    sourceBounds,
    targetSize
  });
  try {
    contextPixels = await getPixelsWithFallback(imaging, {
      documentID: Number(documentId),
      sourceBounds,
      targetSize,
      componentSize: 8,
      applyAlpha: true
    });
    if (!contextPixels || !contextPixels.imageData) {
      throw new Error("Photoshop 未返回上下文像素数据");
    }
    const encodedContext = await imaging.encodeImageData({
      imageData: contextPixels.imageData,
      base64: true
    });
    const contextBase64 = extractEncodedBase64(encodedContext);
    if (!contextBase64) throw new Error("Photoshop 返回了空的上下文图像");

    const bytes = estimateBase64Bytes(contextBase64);
    const hardLimitBytes = Math.max(
      DEFAULT_UPLOAD_TARGET_BYTES,
      Math.floor(Number(options.hardLimitBytes) || DEFAULT_UPLOAD_HARD_LIMIT_BYTES)
    );
    if (bytes > hardLimitBytes) {
      const hint = options.maxDimension === 0 ? "请将捕获分辨率改为 2K 或 4K，或缩小选区后重试" : "请缩小选区后重试";
      throw new Error(`上下文图像超过上传限制（${bytes} > ${hardLimitBytes} bytes），${hint}`);
    }
    console.log("[PixelRunner/Photoshop] generativeFillCapture:context-complete", JSON.stringify({
      bytes,
      width: Number(contextPixels.imageData.width) || 0,
      height: Number(contextPixels.imageData.height) || 0,
      sourceBounds: contextPixels.sourceBounds || null
    }));
    return {
      selectionMaskDataUrl,
      selectionMaskBounds,
      selectionMaskWidth,
      selectionMaskHeight,
      uploadAsset: {
        mimeType: "image/jpeg",
        base64: contextBase64,
        dataUrl: buildDataUrl("image/jpeg", contextBase64),
        bytes,
        width: Math.max(1, Number(targetSize && targetSize.width) || 1),
        height: Math.max(1, Number(targetSize && targetSize.height) || 1),
        quality: null,
        targetBytes: DEFAULT_UPLOAD_TARGET_BYTES,
        hardLimitBytes,
        attempts: [{
          quality: null,
          bytes,
          width: Math.max(1, Number(targetSize && targetSize.width) || 1),
          height: Math.max(1, Number(targetSize && targetSize.height) || 1)
        }],
        ...(() => {
          const info = getPixelDataInfo(contextPixels.imageData);
          return { pixelColorSpace: info.colorSpace, pixelColorProfile: info.colorProfile, pixelComponentSize: info.componentSize };
        })()
      }
    };
  } finally {
    try {
      contextPixels && contextPixels.imageData && typeof contextPixels.imageData.dispose === "function" && contextPixels.imageData.dispose();
    } catch (_) {}
    contextPixels = null;
  }
}

async function closeDocumentWithoutSaving(action, docRef) {
  if (!docRef) return;
  if (typeof docRef.closeWithoutSaving === "function") {
    await docRef.closeWithoutSaving();
    return;
  }
  await checkedBatchPlay(action, [{
    _obj: "close",
    _target: [{ _ref: "document", _id: Number(docRef.id) }],
    saving: { _enum: "yesNo", _value: "no" }
  }], {});
}

function jpegDescriptor(quality) {
  return {
    _obj: "JPEG",
    extendedQuality: Math.max(1, Math.min(12, Math.floor(Number(quality) || 8))),
    matteColor: { _enum: "matteColor", _value: "none" },
    embedColorProfile: true
  };
}

async function getTemporaryFileByNativePath(fs, nativePath, missingMessage) {
  const sourcePath = String(nativePath || "").trim();
  const filename = sourcePath.split(/[\\/]/).pop() || "";
  if (!sourcePath || !filename) throw new Error(missingMessage);
  const tempFolder = await fs.getTemporaryFolder();
  const file = await tempFolder.getEntry(filename);
  const expectedPath = sourcePath.replace(/\\/g, "/").toLowerCase();
  const actualPath = String(file && file.nativePath || "").replace(/\\/g, "/").toLowerCase();
  if (!file || actualPath !== expectedPath) throw new Error(missingMessage);
  return file;
}

async function resizeDocumentToLongEdge(action, docRef, maxEdge) {
  const { width, height } = getDocumentPixelSize(docRef);
  if (!maxEdge || Math.max(width, height) <= maxEdge) return;
  const { width: targetWidth, height: targetHeight } = getPreviewTargetSize(width, height, maxEdge);

  if (typeof docRef.resizeImage === "function") {
    await docRef.resizeImage(targetWidth, targetHeight);
    return;
  }

  await checkedBatchPlay(action, [{
    _obj: "imageSize",
    _target: [{ _ref: "document", _id: Number(docRef.id) }],
    width: { _unit: "pixelsUnit", _value: targetWidth },
    height: { _unit: "pixelsUnit", _value: targetHeight },
    constrainProportions: true,
    interfaceIconFrameDimmed: { _enum: "interpolationType", _value: "automaticInterpolation" }
  }], {});
}

function getDocumentPixelSize(docRef) {
  return {
    width: Math.max(1, Number(docRef && docRef.width && (docRef.width._value ?? docRef.width.value ?? docRef.width)) || 1),
    height: Math.max(1, Number(docRef && docRef.height && (docRef.height._value ?? docRef.height.value ?? docRef.height)) || 1)
  };
}

async function exportDocumentAsJpeg(storage, action, docRef, quality, filePrefix = "pixelrunner-capture") {
  const tempFolder = await storage.localFileSystem.getTemporaryFolder();
  const tempFile = await tempFolder.createFile(`${filePrefix}-${Date.now()}-${quality}.jpg`, { overwrite: true });
  try {
    const sessionToken = await storage.localFileSystem.createSessionToken(tempFile);
    await checkedBatchPlay(action, [{
      _obj: "save",
      as: jpegDescriptor(quality),
      in: { _path: sessionToken, _kind: "local" },
      documentID: Number(docRef.id),
      copy: true,
      lowerCase: true,
      saveStage: { _enum: "saveStageType", _value: "saveStageOS" }
    }], {});

    const rawBuffer = await tempFile.read({ format: storage.formats.binary });
    const arrayBuffer = rawBuffer instanceof ArrayBuffer
      ? rawBuffer
      : ArrayBuffer.isView(rawBuffer)
        ? rawBuffer.buffer.slice(rawBuffer.byteOffset, rawBuffer.byteOffset + rawBuffer.byteLength)
        : new Uint8Array(rawBuffer || []).buffer;
    return {
      arrayBuffer,
      bytes: Math.max(0, Number(arrayBuffer && arrayBuffer.byteLength) || 0),
      mimeType: "image/jpeg"
    };
  } finally {
    await deleteFileQuietly(tempFile);
  }
}

async function exportCompressedJpegCandidate(storage, action, docRef, qualitySteps, targetBytes, hardLimitBytes) {
  let acceptedResult = null;
  let lastAttempt = null;
  const attempts = [];

  for (const quality of qualitySteps) {
    const exported = await exportDocumentAsJpeg(storage, action, docRef, quality, "pixelrunner-upload");
    const dimensions = getDocumentPixelSize(docRef);
    const attempt = {
      quality: Math.max(1, Math.min(12, Math.floor(Number(quality) || 8))),
      bytes: exported.bytes,
      width: dimensions.width,
      height: dimensions.height
    };
    attempts.push(attempt);
    lastAttempt = { ...exported, quality: attempt.quality, width: attempt.width, height: attempt.height };
    if (exported.bytes <= targetBytes) {
      acceptedResult = {
        ...exported,
        quality: attempt.quality,
        width: attempt.width,
        height: attempt.height
      };
      break;
    }
  }

  if (!acceptedResult && lastAttempt && lastAttempt.bytes <= hardLimitBytes) {
    acceptedResult = lastAttempt;
  }

  return { acceptedResult, attempts };
}

async function buildCompressedUploadAsset(doc, docInfo, selectionBounds, compressionOptions = {}, modalDeps = null) {
  const deps = modalDeps && typeof modalDeps === "object" ? modalDeps : await ensureDeps();
  const action = deps.photoshop.action;
  const storage = deps.storage;
  const cropBounds = clampBoundsToDocument(selectionBounds, docInfo);
  const maxDimension = normalizeCaptureMaxDimension(compressionOptions.maxDimension);
  const targetBytes = Math.max(1, Math.floor(Number(compressionOptions.targetBytes) || DEFAULT_UPLOAD_TARGET_BYTES));
  const hardLimitBytes = Math.max(targetBytes, Math.floor(Number(compressionOptions.hardLimitBytes) || DEFAULT_UPLOAD_HARD_LIMIT_BYTES));
  const qualitySteps = Array.isArray(compressionOptions.qualitySteps) && compressionOptions.qualitySteps.length
    ? compressionOptions.qualitySteps
    : DEFAULT_UPLOAD_QUALITY_STEPS;

  let uploadResult = null;
  let attempts = [];

  let tempDoc = null;
  try {
    tempDoc = await doc.duplicate("pixelrunner_upload_capture");
    try {
      await tempDoc.flatten();
    } catch (_) {}
    const isSelectionCapture =
      selectionBounds &&
      (cropBounds.left > 0 ||
        cropBounds.top > 0 ||
        cropBounds.right < Math.max(1, Number(docInfo.width) || 1) ||
        cropBounds.bottom < Math.max(1, Number(docInfo.height) || 1));

    if (isSelectionCapture && typeof tempDoc.crop === "function") {
      await tempDoc.crop(cropBounds);
    }

    const forceMaxDimension = compressionOptions.forceMaxDimension === true && maxDimension > 0;
    if (forceMaxDimension) {
      await resizeDocumentToLongEdge(action, tempDoc, maxDimension);
    }

    const originalCandidate = await exportCompressedJpegCandidate(
      storage,
      action,
      tempDoc,
      qualitySteps,
      targetBytes,
      hardLimitBytes
    );
    attempts = originalCandidate.attempts;
    uploadResult = originalCandidate.acceptedResult;

    if (!uploadResult && !forceMaxDimension && maxDimension > 0) {
      await resizeDocumentToLongEdge(action, tempDoc, maxDimension);
      const resizedCandidate = await exportCompressedJpegCandidate(
        storage,
        action,
        tempDoc,
        qualitySteps,
        targetBytes,
        hardLimitBytes
      );
      attempts = attempts.concat(resizedCandidate.attempts);
      uploadResult = resizedCandidate.acceptedResult;
    }

    if (uploadResult) {
      uploadResult = {
        ...uploadResult,
        attempts,
        targetBytes,
        hardLimitBytes
      };
    }

    if (!uploadResult) {
      const error = new Error(maxDimension === 0
        ? "原生图片压缩后仍超过上传限制，请将捕获分辨率改为 2K 或 4K 后重新捕获。"
        : "图片压缩后仍超过上传限制，请缩小选区或降低捕获分辨率后重试。");
      error.attempts = attempts;
      error.targetBytes = targetBytes;
      error.hardLimitBytes = hardLimitBytes;
      throw error;
    }
  } finally {
    await closeDocumentWithoutSaving(action, tempDoc);
  }

  if (!uploadResult || !(uploadResult.arrayBuffer instanceof ArrayBuffer)) {
    throw new Error("Failed to build upload asset");
  }

  const base64 = arrayBufferToBase64(uploadResult.arrayBuffer);
  const asset = {
    mimeType: uploadResult.mimeType,
    base64,
    dataUrl: buildDataUrl(uploadResult.mimeType, base64),
    bytes: uploadResult.bytes,
    width: uploadResult.width,
    height: uploadResult.height,
    quality: uploadResult.quality,
    qualityMax: 12,
    targetBytes: uploadResult.targetBytes,
    hardLimitBytes: uploadResult.hardLimitBytes,
    attempts: uploadResult.attempts || []
  };
  console.log("[PixelRunner/Photoshop] buildCompressedUploadAsset:success", {
    bytes: asset.bytes,
    width: asset.width,
    height: asset.height,
    quality: asset.quality,
    targetBytes: asset.targetBytes,
    hardLimitBytes: asset.hardLimitBytes,
    hasBase64: Boolean(asset.base64)
  });
  return asset;
}

function estimateBase64Bytes(base64) {
  const text = String(base64 || "");
  if (!text) return 0;
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(text.length * 3 / 4) - padding);
}

async function buildImagingUploadAsset(imaging, documentId, sourceBounds, targetSize, compressionOptions = {}) {
  const targetBytes = Math.max(1, Math.floor(Number(compressionOptions.targetBytes) || DEFAULT_UPLOAD_TARGET_BYTES));
  const hardLimitBytes = Math.max(targetBytes, Math.floor(Number(compressionOptions.hardLimitBytes) || DEFAULT_UPLOAD_HARD_LIMIT_BYTES));
  let pixels = null;
  try {
    const pixelOptions = {
      documentID: Number(documentId),
      sourceBounds,
      targetSize,
      applyAlpha: true
    };
    if (compressionOptions.omitComponentSize !== true) pixelOptions.componentSize = 8;
    pixels = await getPixelsWithFallback(imaging, pixelOptions);
    if (!pixels || !pixels.imageData) throw new Error("Photoshop 未返回上下文像素数据");

    // encodeImageData is a preview encoder. Its documented options do not
    // include quality; never claim that a Photoshop JPEG save level was used.
    const encoded = await imaging.encodeImageData({ imageData: pixels.imageData, base64: true });
    const base64 = extractEncodedBase64(encoded);
    if (!base64) throw new Error("Photoshop 返回了空的上下文图像");
    const accepted = {
      base64,
      quality: null,
      bytes: estimateBase64Bytes(base64),
      width: Math.max(1, Number(pixels.imageData.width) || 1),
      height: Math.max(1, Number(pixels.imageData.height) || 1)
    };
    const attempts = [{ quality: null, bytes: accepted.bytes, width: accepted.width, height: accepted.height }];
    if (accepted.bytes > hardLimitBytes) {
      const error = new Error("上下文图像压缩后仍超过上传限制");
      error.attempts = attempts;
      error.targetBytes = targetBytes;
      error.hardLimitBytes = hardLimitBytes;
      throw error;
    }

    return {
      mimeType: "image/jpeg",
      base64: accepted.base64,
      dataUrl: buildDataUrl("image/jpeg", accepted.base64),
      bytes: accepted.bytes,
      width: accepted.width,
      height: accepted.height,
      quality: accepted.quality,
      targetBytes,
      hardLimitBytes,
      attempts,
      ...(() => {
        const info = getPixelDataInfo(pixels.imageData);
        return { pixelColorSpace: info.colorSpace, pixelColorProfile: info.colorProfile, pixelComponentSize: info.componentSize };
      })()
    };
  } finally {
    try {
      pixels && pixels.imageData && typeof pixels.imageData.dispose === "function" && pixels.imageData.dispose();
    } catch (_) {}
  }
}

async function transformLayerScale(action, layerId, scaleXPercent, scaleYPercent) {
  await checkedBatchPlay(action, [{
    _obj: "transform",
    _target: [{ _ref: "layer", _id: layerId }],
    freeTransformCenterState: { _enum: "quadCenterState", _value: "QCSAverage" },
    width: { _unit: "percentUnit", _value: scaleXPercent },
    height: { _unit: "percentUnit", _value: scaleYPercent },
    linked: false
  }], {});
}

async function transformLayerOffset(action, layerId, dx, dy) {
  await checkedBatchPlay(action, [{
    _obj: "transform",
    _target: [{ _ref: "layer", _id: layerId }],
    freeTransformCenterState: { _enum: "quadCenterState", _value: "QCSAverage" },
    offset: {
      _obj: "offset",
      horizontal: { _unit: "pixelsUnit", _value: dx },
      vertical: { _unit: "pixelsUnit", _value: dy }
    }
  }], {});
}

async function applyLayerMaskFromSelection(action) {
  await checkedBatchPlay(action, [{
    _obj: "make",
    new: { _class: "channel" },
    at: { _ref: "channel", _enum: "channel", _value: "mask" },
    using: { _enum: "userMaskEnabled", _value: "revealSelection" }
  }], {});
}

async function selectLayerById(action, layerId) {
  const id = Number(layerId);
  if (!(id > 0)) throw new Error("Placed layer is unavailable");
  await checkedBatchPlay(action, [{
    _obj: "select",
    _target: [{ _ref: "layer", _id: id }],
    makeVisible: false,
    _options: { dialogOptions: "dontDisplay" }
  }], {});
}

async function deleteLayerById(action, layerId) {
  const id = Number(layerId);
  if (!(id > 0)) return;
  await checkedBatchPlay(action, [{
    _obj: "delete",
    _target: [{ _ref: "layer", _id: id }],
    _options: { dialogOptions: "dontDisplay" }
  }], {});
}

async function loadSelectionFromActiveLayerTransparency(action) {
  await checkedBatchPlay(action, [{
    _obj: "set",
    _target: [{ _ref: "channel", _property: "selection" }],
    to: { _ref: "channel", _enum: "channel", _value: "transparencyEnum" },
    _options: { dialogOptions: "dontDisplay" }
  }], {});
}

async function loadSelectionFromChannel(action, channelName) {
  const name = String(channelName || "").trim();
  if (!name) throw new Error("Selection snapshot channel is missing");
  await checkedBatchPlay(action, [{
    _obj: "set",
    _target: [{ _ref: "channel", _property: "selection" }],
    to: { _ref: "channel", _name: name },
    _options: { dialogOptions: "dontDisplay" }
  }], {});
}

async function refineActiveSelection(doc, action, expansion, feather) {
  const expansionRadius = Math.max(0, Math.min(128, Number(expansion) || 0));
  const featherRadius = Math.max(0, Math.min(128, Number(feather) || 0));
  if (expansionRadius > 0) {
    if (doc && doc.selection && typeof doc.selection.expand === "function") {
      await doc.selection.expand(expansionRadius);
    } else {
      await checkedBatchPlay(action, [{
        _obj: "expand",
        by: { _unit: "pixelsUnit", _value: expansionRadius },
        _options: { dialogOptions: "dontDisplay" }
      }], {});
    }
  }
  if (featherRadius > 0) {
    if (doc && doc.selection && typeof doc.selection.feather === "function") {
      await doc.selection.feather(featherRadius);
    } else {
      await checkedBatchPlay(action, [{
        _obj: "feather",
        radius: { _unit: "pixelsUnit", _value: featherRadius },
        _options: { dialogOptions: "dontDisplay" }
      }], {});
    }
  }
}

export function buildPlaceSessionDescriptor(sessionToken) {
  return {
    _obj: "placeEvent",
    null: { _path: sessionToken, _kind: "local" },
    freeTransformCenterState: { _enum: "quadCenterState", _value: "QCSAverage" },
    offset: {
      _obj: "offset",
      horizontal: { _unit: "pixelsUnit", _value: 0 },
      vertical: { _unit: "pixelsUnit", _value: 0 }
    },
    _options: { dialogOptions: "dontDisplay" }
  };
}

export async function placeSessionToken(action, sessionToken, app) {
  const doc = app.activeDocument;
  const previous = Array.from(doc.activeLayers || [], layer => Number(layer.id));
  await checkedBatchPlay(action, [buildPlaceSessionDescriptor(sessionToken)], {});
  const active = app.activeDocument;
  const id = Number(active?.activeLayers?.[0]?.id);
  if (active?.id !== doc.id || active.activeLayers?.length !== 1 ||
      !Number.isSafeInteger(id) || id <= 0 || previous.includes(id)) {
    throw new Error("Photoshop 未创建新的置入图层，已停止回贴。");
  }
  return id;
}

async function setActiveLayerStyle(action, options = {}) {
  const opacity = Number(options.opacity);
  const blendMode = String(options.blendMode || "").trim();
  const descriptor = {
    _obj: "set",
    _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
    to: { _obj: "layer" }
  };

  if (Number.isFinite(opacity)) {
    descriptor.to.opacity = { _unit: "percentUnit", _value: Math.min(100, Math.max(0, opacity)) };
  }
  if (blendMode) {
    descriptor.to.mode = { _enum: "blendMode", _value: blendMode };
  }
  if (!descriptor.to.opacity && !descriptor.to.mode) return;
  await checkedBatchPlay(action, [descriptor], {});
}

async function alignPlacedLayerToBounds(doc, action, targetBounds, options = {}) {
  const layer = doc && doc.activeLayers && doc.activeLayers[0];
  const transformBounds = options.preferTransformBounds ? await getActivePlacedLayerTransformBounds(action) : null;
  const bounds = transformBounds || parseLayerBounds(layer && layer.bounds);
  if (!layer || !bounds || !targetBounds) return;

  const currentSize = getBoundsSize(bounds);
  const targetSize = getBoundsSize(targetBounds);
  const imageSize = options.imageSize || null;
  const alphaBounds = imageSize && imageSize.alphaBounds ? imageSize.alphaBounds : null;
  const canUseTransparentCanvas =
    options.mode === "transparent-png-canvas" &&
    imageSize &&
    Number(imageSize.width) > 0 &&
    Number(imageSize.height) > 0 &&
    alphaBounds &&
    Number(alphaBounds.width) > 0 &&
    Number(alphaBounds.height) > 0;
  const currentAspect = getAspectRatio(currentSize.width, currentSize.height);
  const canvasAspect = getAspectRatio(imageSize && imageSize.width, imageSize && imageSize.height);
  const alphaAspect = getAspectRatio(alphaBounds && alphaBounds.width, alphaBounds && alphaBounds.height);
  const currentLooksLikeFullCanvas =
    canUseTransparentCanvas &&
    canvasAspect > 0 &&
    Math.abs(currentAspect - canvasAspect) <= Math.abs(currentAspect - alphaAspect);
  const useTransparentCanvas = canUseTransparentCanvas && !currentLooksLikeFullCanvas;

  if (useTransparentCanvas) {
    const canvasScale = Math.min(targetSize.width / Number(imageSize.width), targetSize.height / Number(imageSize.height));
    if (Number.isFinite(canvasScale) && canvasScale > 0) {
      const desiredVisibleWidth = Number(alphaBounds.width) * canvasScale;
      const desiredVisibleHeight = Number(alphaBounds.height) * canvasScale;
      const scaleX = desiredVisibleWidth / currentSize.width;
      const scaleY = desiredVisibleHeight / currentSize.height;
      const scale = Math.min(scaleX, scaleY);
      if (Number.isFinite(scale) && scale > 0 && Math.abs(scale - 1) > 0.001) {
        await transformLayerScale(action, layer.id, scale * 100, scale * 100);
      }

      const nextLayer = doc && doc.activeLayers && doc.activeLayers[0];
      const nextTransformBounds = options.preferTransformBounds === true ? await getActivePlacedLayerTransformBounds(action) : null;
      const nextBounds = nextTransformBounds || parseLayerBounds(nextLayer && nextLayer.bounds);
      if (!nextLayer || !nextBounds) return;

      const fittedCanvasWidth = Number(imageSize.width) * canvasScale;
      const fittedCanvasHeight = Number(imageSize.height) * canvasScale;
      const canvasLeft = Number(targetBounds.left) + (targetSize.width - fittedCanvasWidth) / 2;
      const canvasTop = Number(targetBounds.top) + (targetSize.height - fittedCanvasHeight) / 2;
      const desiredVisibleCenter = {
        x: canvasLeft + (Number(alphaBounds.left) + Number(alphaBounds.width) / 2) * canvasScale,
        y: canvasTop + (Number(alphaBounds.top) + Number(alphaBounds.height) / 2) * canvasScale
      };
      const currentCenter = getBoundsCenter(nextBounds);
      const dx = desiredVisibleCenter.x - currentCenter.x;
      const dy = desiredVisibleCenter.y - currentCenter.y;
      if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
        await transformLayerOffset(action, nextLayer.id, dx, dy);
      }

      if (options.applyMask) {
        await selectBoundsForMask(doc, action, options.maskBounds || targetBounds);
        await applyLayerMaskFromSelection(action);
      }
    }
    return;
  }

  const desiredSize =
    options.mode === "original" && options.imageSize && Number(options.imageSize.width) > 0 && Number(options.imageSize.height) > 0
      ? {
          width: Math.min(targetSize.width, Number(options.imageSize.width)),
          height: Math.min(targetSize.height, Number(options.imageSize.height))
        }
      : targetSize;
  const scaleX = desiredSize.width / currentSize.width;
  const scaleY = desiredSize.height / currentSize.height;
  const useStretch = String(options.mode || "").trim().toLowerCase() === "stretch";
  const uniformScale = options.mode === "cover"
    ? Math.max(scaleX, scaleY)
    : Math.min(scaleX, scaleY);

  if (useStretch) {
    if (
      Number.isFinite(scaleX) &&
      Number.isFinite(scaleY) &&
      scaleX > 0 &&
      scaleY > 0 &&
      (Math.abs(scaleX - 1) > 0.0001 || Math.abs(scaleY - 1) > 0.0001)
    ) {
      await transformLayerScale(action, layer.id, scaleX * 100, scaleY * 100);
    }
  } else if (Number.isFinite(uniformScale) && uniformScale > 0 && Math.abs(uniformScale - 1) > 0.001) {
    await transformLayerScale(action, layer.id, uniformScale * 100, uniformScale * 100);
  }

  const nextLayer = doc && doc.activeLayers && doc.activeLayers[0];
  const nextTransformBounds = options.preferTransformBounds === true ? await getActivePlacedLayerTransformBounds(action) : null;
  const nextBounds = nextTransformBounds || parseLayerBounds(nextLayer && nextLayer.bounds);
  if (!nextLayer || !nextBounds) return;

  const currentCenter = getBoundsCenter(nextBounds);
  const targetCenter =
    options.mode === "original"
      ? {
          x: Number(targetBounds.left) + getBoundsSize(nextBounds).width / 2,
          y: Number(targetBounds.top) + getBoundsSize(nextBounds).height / 2
        }
      : getBoundsCenter(targetBounds);
  const dx = targetCenter.x - currentCenter.x;
  const dy = targetCenter.y - currentCenter.y;
  if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
    await transformLayerOffset(action, nextLayer.id, dx, dy);
  }

  if (options.applyMask) {
    await selectBoundsForMask(doc, action, options.maskBounds || targetBounds);
    await applyLayerMaskFromSelection(action);
  }
}

export async function getActiveDocumentInfo() {
  const { photoshop } = await ensureDeps();
  return getDocumentInfo(photoshop.app && photoshop.app.activeDocument);
}

export async function deleteSelectionSnapshot(options = {}) {
  const channelName = String(options.selectionSnapshotChannelName || options.channelName || "").trim();
  const documentId = Number(options.targetDocumentId || options.documentId || 0);
  if (!channelName || !(documentId > 0)) return { ok: true, deleted: false };
  const cleanupKey = getSelectionSnapshotKey(documentId, channelName);
  if (cleanedSelectionSnapshotKeys.has(cleanupKey)) {
    return { ok: true, deleted: false, documentId, channelName };
  }
  const { photoshop } = await ensureDeps();
  const app = photoshop.app;
  const action = photoshop.action;
  const core = photoshop.core;
  let deleted = false;
  await core.executeAsModal(async () => {
    const targetDocument = await activateDocument(app, action, documentId);
    const channelExists = documentHasChannelNamed(targetDocument || app.activeDocument, channelName);
    if (channelExists !== false) deleted = await deleteChannelByName(action, channelName);
    if (deleted || channelExists === false) rememberCleanedSelectionSnapshot(documentId, channelName);
    await selectCompositeChannel(action);
  }, { commandName: "Cleanup Generative Fill Selection" });
  return { ok: true, deleted, documentId, channelName };
}

async function captureDocumentPreviewInternal(options = {}) {
  const trace = renderTrace(options.oilSource && options.diagnostics);
  console.log("[PixelRunner/Photoshop] captureDocumentPreview:start", options);
  const deps = await ensureDeps();
  const { photoshop } = deps;
  const app = photoshop.app;
  const imaging = photoshop.imaging;
  const core = photoshop.core;
  const action = photoshop.action;
  const doc = app && app.activeDocument;
  if (!doc) throw new Error("No active Photoshop document");

  if (!imaging || typeof imaging.getPixels !== "function" || typeof imaging.encodeImageData !== "function") {
    throw new Error("Photoshop imaging API is unavailable");
  }

  const docInfo = getDocumentInfo(doc, photoshop.constants);
  const expectedDocumentId = Number(options.expectedDocumentId) || 0;
  if (expectedDocumentId > 0 && Number(docInfo.documentId) !== expectedDocumentId) {
    throw new Error("Photoshop 当前文档已发生变化，请重新获取选区");
  }
  const expectedSelectionBounds = normalizeBounds(options.expectedSelectionBounds);
  if (expectedSelectionBounds && !boundsNearlyEqual(docInfo.selectionBounds, expectedSelectionBounds)) {
    throw new Error("Photoshop 当前选区已发生变化，请重新获取选区");
  }
  const maxDimension = normalizeCaptureMaxDimension(options.maxDimension);
  const previewMaxDimension = normalizeCaptureMaxDimension(options.previewMaxDimension, maxDimension);
  const quality = Math.max(20, Math.min(100, Math.floor(Number(options.quality) || 82)));
  const ignoreSelection = options.ignoreSelection === true || options.captureFullDocument === true;
  const rawSelectionBounds = ignoreSelection ? null : normalizeBounds(docInfo.selectionBounds);
  const selectionBounds = rawSelectionBounds ? clampBoundsToDocument(rawSelectionBounds, docInfo) : null;
  const selectionPadding = selectionBounds ? Math.max(0, Math.min(4096, Math.floor(Number(options.selectionPadding) || 0))) : 0;
  const contextBounds = selectionBounds
    ? expandBoundsWithinDocument(selectionBounds, selectionPadding, docInfo)
    : clampBoundsToDocument(null, docInfo);
  const captureBounds = contextBounds;
  const sourceWidth = Math.max(1, Number(captureBounds.right) - Number(captureBounds.left));
  const sourceHeight = Math.max(1, Number(captureBounds.bottom) - Number(captureBounds.top));
  const targetSize = options.fullResolution === true
    ? { width: sourceWidth, height: sourceHeight }
    : getPreviewTargetSize(sourceWidth, sourceHeight, previewMaxDimension, options.maxPixels);
  const uploadTargetSize = options.fullResolution === true
    ? { width: sourceWidth, height: sourceHeight }
    : getPreviewTargetSize(sourceWidth, sourceHeight, maxDimension, options.maxPixels);
  return core.executeAsModal(async () => {
    let capturedOil;
    if (options.colorGlazePreview === true) await assertColorGlazeFormat(docInfo, action);
    const hiddenObservers = options.includeObserverLayers === true
      ? []
      : findVisibleTopObservationLayers(doc);
    for (const observer of hiddenObservers) {
      await setLayerVisible(action, observer, false);
    }
    try {
    if (options.generativeFillCapture === true || options.readOnlySelectionCapture === true) {
      if (!selectionBounds || options.captureSelectionMask !== true) {
        throw new Error("创成式填充需要有效的 Photoshop 选区");
      }
      const capturedAssets = await captureGenerativeFillAssets(
        deps,
        doc,
        selectionBounds,
        captureBounds,
        uploadTargetSize,
        quality,
        options
      );
        const uploadAsset = capturedAssets.uploadAsset;
        const result = {
          ok: true,
          kind: "captured-document-image",
          source: "photoshop-document",
          document: docInfo,
          pixelColorSpace: uploadAsset.pixelColorSpace,
          pixelColorProfile: uploadAsset.pixelColorProfile,
          pixelComponentSize: uploadAsset.pixelComponentSize,
          documentId: docInfo.documentId,
          selectionBounds,
          contextBounds,
          selectionPadding,
          selectionMaskDataUrl: capturedAssets.selectionMaskDataUrl,
          selectionMaskBounds: capturedAssets.selectionMaskBounds,
          selectionMaskWidth: capturedAssets.selectionMaskWidth,
          selectionMaskHeight: capturedAssets.selectionMaskHeight,
          selectionMaskShape: "selection-layer-alpha",
          selectionMaskError: "",
          selectionSnapshotChannelName: "",
          capturedFromSelection: true,
          width: uploadAsset.width,
          height: uploadAsset.height,
          originalWidth: sourceWidth,
          originalHeight: sourceHeight,
          mimeType: uploadAsset.mimeType,
          quality: uploadAsset.quality,
          maxDimension,
          base64: uploadAsset.base64,
          dataUrl: uploadAsset.dataUrl,
          uploadMimeType: uploadAsset.mimeType,
          uploadBase64: uploadAsset.base64,
          uploadDataUrl: uploadAsset.dataUrl,
          uploadBytes: uploadAsset.bytes,
          uploadWidth: uploadAsset.width,
          uploadHeight: uploadAsset.height,
          uploadQuality: uploadAsset.quality,
          uploadTargetBytes: uploadAsset.targetBytes,
          uploadHardLimitBytes: uploadAsset.hardLimitBytes,
          compressionAttempts: uploadAsset.attempts
        };
        console.log("[PixelRunner/Photoshop] generativeFillCapture:success", {
          documentId: result.documentId,
          width: result.width,
          height: result.height,
          uploadBytes: result.uploadBytes
        });
        return result;
    }

    let selectionSnapshotChannelName = "";
    try {
      if (selectionBounds && options.preserveSelectionChannel === true && action) {
        await activateDocument(app, action, Number(doc.id));
        selectionSnapshotChannelName = await createSelectionSnapshotChannel(action, Number(doc.id));
      }
      const skipUploadAsset = options.skipUploadAsset === true;
      const uploadAsset = skipUploadAsset
        ? {
            mimeType: "",
            base64: "",
            dataUrl: "",
            bytes: 0,
            width: uploadTargetSize.width,
            height: uploadTargetSize.height,
            quality: 0,
            targetBytes: 0,
            hardLimitBytes: 0,
            attempts: []
          }
        : options.useImagingUpload === true
          ? await buildImagingUploadAsset(imaging, doc.id, captureBounds, uploadTargetSize, options)
          : await buildCompressedUploadAsset(doc, docInfo, captureBounds, options, deps);
      let selectionMaskDataUrl = "";
      let selectionMaskShape = "none";
      let selectionMaskError = "";
      if (selectionBounds && options.captureSelectionMask === true && action) {
        try {
          if (selectionSnapshotChannelName) {
            await activateDocument(app, action, Number(doc.id));
            await loadSelectionFromChannel(action, selectionSnapshotChannelName);
          }
          selectionMaskDataUrl = await captureSelectionMaskDataUrl(
            imaging,
            doc,
            captureBounds,
            {
              width: Math.max(1, Number(uploadAsset.width) || targetSize.width),
              height: Math.max(1, Number(uploadAsset.height) || targetSize.height)
            }
          );
          if (selectionMaskDataUrl) selectionMaskShape = "selection-channel";
        } catch (error) {
          console.warn("[PixelRunner/Photoshop] selection mask capture unavailable", error);
          selectionMaskShape = "unavailable";
          selectionMaskError = String(error && error.message ? error.message : error || "Photoshop 未返回选区蒙版").trim();
          if (selectionSnapshotChannelName) {
            await deleteChannelByName(action, selectionSnapshotChannelName);
            selectionSnapshotChannelName = "";
          }
        }
      }

      let pixels = null;
      try {
        let base64 = "";
        let previewWidth = targetSize.width;
        let previewHeight = targetSize.height;
        let previewQuality = null;
        const captureFormat = String(options.captureFormat || "jpeg").toLowerCase() === "png" ? "png" : "jpeg";
        if (options.useImagingUpload === true && !skipUploadAsset) {
          base64 = String(uploadAsset.base64 || "");
          previewWidth = Math.max(1, Number(uploadAsset.width) || targetSize.width);
          previewHeight = Math.max(1, Number(uploadAsset.height) || targetSize.height);
          previewQuality = uploadAsset.quality;
        } else {
          const preserveAlpha = options.preservePreviewAlpha === true && captureFormat === "png";
          trace?.mark("prepare");
          pixels = await getPixelsWithFallback(imaging, {
            documentID: Number(doc.id),
            sourceBounds: captureBounds,
            targetSize,
            componentSize: 8,
            applyAlpha: !preserveAlpha
          });
          trace?.mark("getPixels");
          const actualWidth = Math.max(1, Number(pixels && pixels.imageData && pixels.imageData.width) || 0);
          const actualHeight = Math.max(1, Number(pixels && pixels.imageData && pixels.imageData.height) || 0);
          if (options.fullResolution === true && (actualWidth !== targetSize.width || actualHeight !== targetSize.height)) {
            throw new Error(`Photoshop 返回的原始像素不完整：${actualWidth}×${actualHeight}，期望 ${targetSize.width}×${targetSize.height}`);
          }

          if (preserveAlpha) {
            // Preserve both transparency and the position of a cropped composite on the canvas.
            const bytes = await pixels.imageData.getData({ chunky: true });
            const rgba = readSampleRegion(pixels, bytes, captureBounds, targetSize);
            base64 = arrayBufferToBase64(await encodeRgbaPng(previewWidth, previewHeight, rgba));
          } else {
            const encodeOptions = { imageData: pixels.imageData, base64: true };
            if (captureFormat === "png") encodeOptions.format = "png";
            const encoded = await imaging.encodeImageData(encodeOptions);
            base64 = extractEncodedBase64(encoded);
            previewWidth = actualWidth;
            previewHeight = actualHeight;
          }
          trace?.mark("encode");
          if (captureFormat === "png") previewQuality = 0;
        }
        if (!base64) throw new Error("Photoshop returned an empty capture payload");
        const omitDuplicatePayload = options.omitDuplicatePayload === true;
        const rawBase64Only = options.rawBase64Only === true;
        const resolvedMimeType = captureFormat === "png" ? "image/png" : "image/jpeg";
        const result = {
        ok: true,
        kind: "captured-document-image",
        source: "photoshop-document",
        document: docInfo,
        pixelColorSpace: options.useImagingUpload === true && !skipUploadAsset
          ? uploadAsset.pixelColorSpace
          : getPixelDataInfo(pixels.imageData).colorSpace,
        pixelColorProfile: options.useImagingUpload === true && !skipUploadAsset
          ? uploadAsset.pixelColorProfile
          : getPixelDataInfo(pixels.imageData).colorProfile,
        pixelComponentSize: options.useImagingUpload === true && !skipUploadAsset
          ? uploadAsset.pixelComponentSize
          : getPixelDataInfo(pixels.imageData).componentSize,
        documentId: docInfo.documentId,
        selectionBounds,
        contextBounds,
        selectionPadding,
        selectionMaskDataUrl,
        selectionMaskShape,
        selectionMaskError,
        selectionSnapshotChannelName,
        capturedFromSelection: Boolean(selectionBounds),
        width: previewWidth,
        height: previewHeight,
        originalWidth: sourceWidth,
        originalHeight: sourceHeight,
        mimeType: resolvedMimeType,
        quality: previewQuality,
        maxDimension,
        base64: rawBase64Only ? base64 : (omitDuplicatePayload ? "" : base64),
        dataUrl: rawBase64Only ? "" : buildDataUrl(resolvedMimeType, base64),
        uploadMimeType: uploadAsset.mimeType,
        uploadBase64: omitDuplicatePayload ? "" : uploadAsset.base64,
        uploadDataUrl: omitDuplicatePayload ? "" : uploadAsset.dataUrl,
        uploadBytes: uploadAsset.bytes,
        uploadWidth: uploadAsset.width,
        uploadHeight: uploadAsset.height,
        uploadQuality: uploadAsset.quality,
        uploadQualityMax: uploadAsset.qualityMax,
        uploadTargetBytes: uploadAsset.targetBytes,
        uploadHardLimitBytes: uploadAsset.hardLimitBytes,
        compressionAttempts: uploadAsset.attempts
        };
        if (options.oilSource) capturedOil = result;
        console.log("[PixelRunner/Photoshop] captureDocumentPreview:success", {
        documentId: result.documentId,
        width: result.width,
        height: result.height,
        capturedFromSelection: result.capturedFromSelection,
        hasBase64: Boolean(result.base64),
        uploadBytes: result.uploadBytes,
        uploadWidth: result.uploadWidth,
        uploadHeight: result.uploadHeight,
        uploadQuality: result.uploadQuality
        });
        return result;
      } finally {
        try {
          pixels && pixels.imageData && typeof pixels.imageData.dispose === "function" && pixels.imageData.dispose();
        } catch (_) {}
      }
    } catch (error) {
      if (selectionSnapshotChannelName) await deleteChannelByName(action, selectionSnapshotChannelName);
      throw error;
    }
    } finally {
      for (const observer of hiddenObservers) {
        await setLayerVisible(action, observer, true);
      }
      if (capturedOil) {
        capturedOil.historyId = oilHistoryId(doc);
        trace?.mark("restore");
        if (trace) capturedOil.timings = trace.values;
      }
    }
  }, { commandName: "PixelRunner Capture Preview" });
}

function boundsNearlyEqual(left, right, tolerance = 1) {
  const leftBounds = normalizeBounds(left);
  const rightBounds = normalizeBounds(right);
  if (!leftBounds || !rightBounds) return false;
  return ["left", "top", "right", "bottom"].every((key) => Math.abs(leftBounds[key] - rightBounds[key]) <= tolerance);
}

export async function captureDocumentPreview(options = {}) {
  if (captureDocumentPreviewInFlight) {
    throw new Error("Photoshop 正在捕获上一份图像，请稍候再试");
  }
  const operation = captureDocumentPreviewInternal(options);
  captureDocumentPreviewInFlight = operation;
  try {
    return await operation;
  } finally {
    if (captureDocumentPreviewInFlight === operation) captureDocumentPreviewInFlight = null;
  }
}

export { readFaceAssetChunk };

export async function runToolAction(payload = {}, onProgress) {
  if (String(payload && payload.action || "").trim() === "blendMatchFaceAsset") {
    return readFaceAssetChunk(payload);
  }
  const context = await ensureActiveDocument();
  return runToolActionByName(payload, context, onProgress);
}

function isUnexpectedEofError(error) {
  const msg = String(error && error.message || error || "").toLowerCase();
  return (
    msg.includes("end-of-file") ||
    msg.includes("end of file") ||
    msg.includes("意外遇到文件尾") ||
    msg.includes("文件尾") ||
    msg.includes("truncated") ||
    msg.includes("截断")
  );
}

export async function placeImageFromUrl(payload, runtime = {}) {
  const trace = renderTrace(payload?.oilSource && payload.diagnostics);
  const options = payload && typeof payload === "object" ? payload : {};
  const url = String(options.url || "").trim();
  const dataUrl = String(options.dataUrl || "").trim();
  const base64 = String(options.base64 || "").trim();
  const filePath = String(options.filePath || "").trim();
  const binaryBuffer = options.binaryBuffer;
  const hasBinaryBuffer = Boolean(
    binaryBuffer &&
    ((binaryBuffer instanceof ArrayBuffer && binaryBuffer.byteLength > 0) ||
      (ArrayBuffer.isView(binaryBuffer) && binaryBuffer.byteLength > 0))
  );
  const { photoshop, storage } = await ensureDeps();
  const archive = options.recoverOriginal === true && options.cacheOnly === true
    ? await recoveryFolder(storage, options.taskId, options.outputIndex)
    : null;
  if (archive) {
    const existing = await archivedOriginal(archive);
    if (existing) return { ok: true, filePath: existing.nativePath, folderPath: archive.nativePath };
  }
  if (!url && !dataUrl && !base64 && !filePath && !hasBinaryBuffer) throw new Error("没有找到这张结果的原图或下载地址。");
  const app = photoshop.app;
  const core = photoshop.core;
  const action = photoshop.action;

  if (!app) throw new Error("Photoshop application is unavailable");
  const targetDocumentId = Number(options.targetDocumentId || options.sourceDocumentId);
  if (!options.cacheOnly && targetDocumentId > 0 && !findOpenDocumentById(app, targetDocumentId)) {
    throw new Error(`Target document is unavailable: #${targetDocumentId}`);
  }
  if (!options.cacheOnly && !app.activeDocument) throw new Error("No active Photoshop document");

  let buffer = null;
  let sourceMimeType = "";
  let responseUrl = url;
  let localSourceFile = null;
  let localResultFileType = null;
  let localExtensionMismatch = false;
  if (hasBinaryBuffer) {
    buffer = binaryBuffer instanceof ArrayBuffer
      ? binaryBuffer
      : binaryBuffer.buffer.slice(binaryBuffer.byteOffset, binaryBuffer.byteOffset + binaryBuffer.byteLength);
    sourceMimeType = String(options.mimeType || "image/png").trim() || "image/png";
  } else if (dataUrl) {
    const parsed = parseDataUrl(dataUrl);
    if (!parsed || !parsed.base64) throw new Error("Result dataUrl is not a valid base64 image");
    buffer = base64ToArrayBuffer(parsed.base64);
    sourceMimeType = parsed.mimeType;
  } else if (base64) {
    buffer = base64ToArrayBuffer(base64);
  } else if (filePath.startsWith("gallery-cache:")) {
    const cached = await readGalleryImage(storage, filePath);
    buffer = cached.buffer;
    sourceMimeType = cached.mimeType;
  } else if (filePath) {
    let localInvalidReason = "";
    try {
      localSourceFile = await getTemporaryFileByNativePath(
        storage.localFileSystem,
        filePath,
        "未找到宿主临时结果文件"
      );
      const filename = filePath.split(/[\\/]/).pop() || "";
      const extension = String((filename.match(/\.([a-z0-9]+)$/i) || [])[1] || "").toLowerCase();
      const localTypes = {
        png: { extension: "png", mimeType: "image/png" },
        jpg: { extension: "jpg", mimeType: "image/jpeg" },
        jpeg: { extension: "jpg", mimeType: "image/jpeg" },
        webp: { extension: "webp", mimeType: "image/webp" }
      };
      if (!localTypes[extension]) throw new Error("宿主临时结果文件必须是 PNG、JPEG 或 WebP 图片");
      localResultFileType = { ...localTypes[extension], detectedBy: "local-temporary-file" };
      sourceMimeType = localResultFileType.mimeType;
      responseUrl = filePath;
      if (typeof localSourceFile.read === "function") {
        const rawBuffer = await localSourceFile.read({ format: storage.formats.binary });
        buffer = rawBuffer instanceof ArrayBuffer
          ? rawBuffer
          : ArrayBuffer.isView(rawBuffer)
            ? rawBuffer.buffer.slice(rawBuffer.byteOffset, rawBuffer.byteOffset + rawBuffer.byteLength)
            : new Uint8Array(rawBuffer || []).buffer;
        if (!buffer.byteLength) {
          localInvalidReason = "宿主临时结果文件为空";
        } else {
          const detectedType = detectImageFileType(buffer);
          if (detectedType) {
            localExtensionMismatch = detectedType.extension !== localResultFileType.extension;
            localResultFileType = detectedType;
            sourceMimeType = detectedType.mimeType;
          }
          const check = validateImageCompleteness(buffer, localResultFileType);
          if (!check.valid) {
            localInvalidReason = check.reason;
          }
        }
      }
    } catch (localErr) {
      localInvalidReason = String(localErr && localErr.message || "本地缓存文件不可用");
    }
    if (localInvalidReason) {
      if (url) {
        console.warn(`[PixelRunner/Photoshop] cached file invalid (${localInvalidReason}), re-downloading from URL...`);
        await deleteFileQuietly(localSourceFile);
        localSourceFile = null;
        localResultFileType = null;
        localExtensionMismatch = false;
        buffer = null;
        const downloaded = await fetchBinaryWithMetadata(url, {
          timeoutMs: Math.max(30000, Number(options.downloadTimeoutMs) || 120000)
        });
        buffer = downloaded.buffer;
        sourceMimeType = downloaded.mimeType;
        responseUrl = downloaded.responseUrl || url;
      } else {
        throw new Error(`临时结果文件已损坏或截断：${localInvalidReason}`);
      }
    }
  } else {
    const downloaded = await fetchBinaryWithMetadata(url, {
      timeoutMs: Math.max(30000, Number(options.downloadTimeoutMs) || 120000)
    });
    buffer = downloaded.buffer;
    sourceMimeType = downloaded.mimeType;
    responseUrl = downloaded.responseUrl || url;
  }
  const resultFileType = localResultFileType || detectImageFileType(buffer, {
    mimeType: sourceMimeType,
    responseUrl,
    sourceUrl: url
  });
  if (!resultFileType) {
    throw new Error(
      `RunningHub 返回内容不是可识别的图片（MIME: ${sourceMimeType || "未知"}，大小: ${buffer && buffer.byteLength || 0} 字节）`
    );
  }
  if (buffer) {
    const integrity = validateImageCompleteness(buffer, resultFileType);
    if (!integrity.valid) {
      throw new Error(`图片数据不完整（${integrity.reason}）`);
    }
  }
  if (archive) {
    const originalType = detectImageFileType(buffer);
    if (!originalType) throw Error("返图原始数据缺少图片文件头。");
    const original = await storeOriginal(archive, buffer, originalType.extension, storage.formats);
    return { ok: true, filePath: original.nativePath, folderPath: archive.nativePath };
  }
  const preserveCanvasBounds = options.preserveCanvasBounds === true;
  const { pngInfo, pngAlphaUsesPartialCanvas, placementBuffer } = await preparePngPlacement(buffer, options);
  const fs = storage.localFileSystem;
  const formats = storage.formats;
  const tempFolder = await fs.getTemporaryFolder();
  const placementFileKey = String(options.taskId || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(-64) || `placement-${Date.now()}`;
  const placementNonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const tempFileName = `pixelrunner-result-${placementFileKey}-${placementNonce}.${resultFileType.extension}`;
  let placementByteLength = Number(placementBuffer && placementBuffer.byteLength) || 0;
  if (localSourceFile && typeof localSourceFile.getMetadata === "function") {
    try {
      const metadata = await localSourceFile.getMetadata();
      placementByteLength = Math.max(0, Number(metadata && metadata.size) || placementByteLength);
    } catch (_) {}
  }
  console.log("[PixelRunner/Photoshop] result image ready for placement", {
    sourceHost: getUrlHost(url),
    responseHost: getUrlHost(responseUrl),
    mimeType: sourceMimeType || resultFileType.mimeType,
    byteLength: placementByteLength,
    fileName: tempFileName,
    detectedBy: resultFileType.detectedBy
  });
  let tempFile = localSourceFile;
  if (!tempFile || localExtensionMismatch || (placementBuffer && placementBuffer !== buffer)) {
    tempFile = await writeBinaryFileVerified(tempFolder, tempFileName, placementBuffer, formats);
  }
  const placementFileIsCopy = tempFile !== localSourceFile;
  const shouldDeleteTempFile = placementFileIsCopy || options.cleanupLocalSource === true;
  if (options.cacheOnly === true) {
    const cachedFilePath = String(tempFile && tempFile.nativePath || "").trim();
    if (!cachedFilePath) {
      if (placementFileIsCopy) await deleteFileQuietly(tempFile);
      throw new Error("Photoshop 未返回结果缓存文件路径");
    }
    return {
      ok: true,
      cached: true,
      filePath: cachedFilePath,
      resultFormat: resultFileType.extension,
      byteLength: placementByteLength,
      mimeType: sourceMimeType || resultFileType.mimeType,
      resultImage: sanitizePngInfo(pngInfo)
    };
  }
  let sessionToken = "";
  try {
    sessionToken = await fs.createSessionToken(tempFile);
  } catch (error) {
    if (shouldDeleteTempFile) await deleteFileQuietly(tempFile);
    throw error;
  }
  const placementMaskDataUrl = String(options.placementMaskDataUrl || "").trim();
  const requirePlacementMask = options.requirePlacementMask === true;
  const selectionSnapshotChannelName = String(options.selectionSnapshotChannelName || "").trim();
  const selectionMaskExpansion = Math.max(0, Math.min(128, Number(options.selectionMaskExpansion) || 0));
  const selectionMaskFeather = Math.max(0, Math.min(256, Number(options.selectionMaskFeather) || 0));
  const restoreActiveLayerId = Math.max(0, Number(options.restoreActiveLayerId) || 0);
  let placementMaskSessionToken = "";
  let placementMaskInfo = null;
  let placementMaskFile = null;
  if (placementMaskDataUrl) {
    try {
      const parsedMask = parseDataUrl(placementMaskDataUrl);
      if (!parsedMask || !parsedMask.base64) throw new Error("Placement mask is not a valid base64 image");
      const maskBuffer = base64ToArrayBuffer(parsedMask.base64);
      // A stretched mask uses its canvas extent, never per-pixel alpha bounds.
      placementMaskInfo = sanitizePngInfo(await parsePngInfo(maskBuffer, false));
      placementMaskFile = await writeBinaryFileVerified(tempFolder, `pixelrunner-result-mask-${placementFileKey}-${placementNonce}.png`, maskBuffer, formats);
      placementMaskSessionToken = await fs.createSessionToken(placementMaskFile);
    } catch (error) {
      await Promise.all([
        shouldDeleteTempFile ? deleteFileQuietly(tempFile) : Promise.resolve(),
        deleteFileQuietly(placementMaskFile)
      ]);
      throw error;
    }
  }
  if (requirePlacementMask && !selectionSnapshotChannelName && !placementMaskSessionToken) {
    await Promise.all([
      shouldDeleteTempFile ? deleteFileQuietly(tempFile) : Promise.resolve(),
      deleteFileQuietly(placementMaskFile)
    ]);
    throw new Error("创成式填充缺少不规则选区蒙版，已停止回贴以避免生成矩形蒙版");
  }
  const targetBounds = normalizeBounds(options.targetBounds);
  const maskFallbackBounds = normalizeBounds(options.maskFallbackBounds);
  const normalizedMode = String(options.fitMode || "contain").trim().toLowerCase();
  let placementMode =
    normalizedMode === "cover"
      ? "cover"
      : normalizedMode === "stretch"
        ? "stretch"
        : normalizedMode === "original" || normalizedMode === "pixel-perfect"
          ? "original"
          : "contain";
  let appliedMaskMode = "none";
  let placedLayerId = 0;
  let placedLayerName = null;

  trace?.mark("receiveAndPrepare");
  const commitPlacement = async () => {
    trace?.mark("queue");
    let snapshotDeleted = false;
    await core.executeAsModal(async execution => {
      const activeTargetDocument = await activateDocument(app, action, targetDocumentId);
      const documentId = activeTargetDocument.id;
      // Layer IDs are document-local, including when recovering from a failed mask.
      function assertPlacementDocument() {
        if (app.activeDocument?.id !== documentId) throw new Error("置入文档已切换，已停止回贴。");
      }
      function assertPlacementLayer(id) {
        assertPlacementDocument();
        const layers = app.activeDocument.activeLayers;
        if (layers?.length !== 1 || Number(layers[0].id) !== id) {
          throw new Error("置入图层已切换，已停止回贴。");
        }
        return layers[0];
      }
      return withHistory(execution, activeTargetDocument.id, "Place PixelRunner Result", async () => {
        const targetDocInfo = getDocumentInfo(activeTargetDocument || app.activeDocument);
        checkOilSource(options.oilSource, targetDocumentId, activeTargetDocument || app.activeDocument, targetDocInfo);
        const documentBounds = targetDocInfo && targetDocInfo.hasActiveDocument
          ? {
              left: 0,
              top: 0,
              right: Math.max(1, Number(targetDocInfo.width) || 1),
              bottom: Math.max(1, Number(targetDocInfo.height) || 1)
            }
          : null;
        let effectiveTargetBounds = targetBounds;
        const isTransparentPngResult = Boolean(pngInfo && pngInfo.hasTransparency);
        if (isTransparentPngResult && pngInfo && documentBounds && targetBounds) {
          const targetSize = getBoundsSize(targetBounds);
          const docSize = getBoundsSize(documentBounds);
          if (dimensionsNearlyMatch(pngInfo.width, pngInfo.height, docSize.width, docSize.height)) {
            effectiveTargetBounds = documentBounds;
          } else if (dimensionsNearlyMatch(pngInfo.width, pngInfo.height, targetSize.width, targetSize.height)) {
            effectiveTargetBounds = targetBounds;
          }
        }
        const isFullBoundsTarget = isFullDocumentBounds(effectiveTargetBounds, targetDocInfo);
        const applyMask = options.applyMask !== false && (!isFullBoundsTarget || Boolean(selectionSnapshotChannelName || placementMaskSessionToken));
        if (preserveCanvasBounds) {
          placementMode = normalizedMode === "stretch"
            ? "stretch"
            : normalizedMode === "cover"
              ? "cover"
              : normalizedMode === "original" || normalizedMode === "pixel-perfect"
                ? "original"
                : "contain";
        } else if (isFullBoundsTarget && normalizedMode === "stretch") {
          // A full-document result must fill the document canvas even when the
          // returned PNG has transparent margins or was rewritten with anchor
          // pixels. Treating it as an "original" sized transparent result leaves
          // small results at the placement origin instead of aligning the canvas.
          placementMode = "stretch";
        } else if (isTransparentPngResult && pngInfo && pngInfo.boundsAnchored && pngAlphaUsesPartialCanvas) {
          placementMode = "original";
        } else if (isTransparentPngResult && pngInfo && pngInfo.alphaBounds) {
          placementMode = "transparent-png-canvas";
        }
        let resultLayerId;
        try {
          resultLayerId = await placeSessionToken(action, sessionToken, app);
        } catch (error) {
          const message = String(error && error.message ? error.message : error || "未知错误");
          throw new Error(
            `Photoshop 无法打开结果图（${resultFileType.extension.toUpperCase()}，${placementByteLength} 字节）：${message}`
          );
        }

        if (effectiveTargetBounds) {
          await alignPlacedLayerToBounds(activeTargetDocument || app.activeDocument, action, effectiveTargetBounds, {
            mode: placementMode,
            imageSize: pngInfo,
            applyMask: applyMask && !selectionSnapshotChannelName && !placementMaskSessionToken,
            preferTransformBounds: options.preferTransformBounds === false ? false : isTransparentPngResult
          });
          if (applyMask && !selectionSnapshotChannelName && !placementMaskSessionToken) appliedMaskMode = "bounds";
        }

        assertPlacementLayer(resultLayerId);
        if (applyMask && selectionSnapshotChannelName && resultLayerId > 0) {
          try {
            await loadSelectionFromChannel(action, selectionSnapshotChannelName);
            await refineActiveSelection(activeTargetDocument || app.activeDocument, action, selectionMaskExpansion, selectionMaskFeather);
            assertPlacementDocument();
            await selectLayerById(action, resultLayerId);
            assertPlacementLayer(resultLayerId);
            await applyLayerMaskFromSelection(action);
            // Feathering is only for the result mask. Reload the original channel so
            // the caller keeps the exact selection state it had before upscaling.
            await loadSelectionFromChannel(action, selectionSnapshotChannelName);
            assertPlacementDocument();
            snapshotDeleted = await deleteChannelByName(action, selectionSnapshotChannelName);
            appliedMaskMode = "native-selection-snapshot";
          } catch (error) {
            assertPlacementDocument();
            try {
              await loadSelectionFromChannel(action, selectionSnapshotChannelName);
            } catch (_) {}
            assertPlacementDocument();
            try {
              await deleteChannelByName(action, selectionSnapshotChannelName);
            } catch (_) {}
            assertPlacementDocument();
            try {
              await deleteLayerById(action, resultLayerId);
            } catch (_) {}
            throw new Error(`原生选区快照回贴失败：${error && error.message ? error.message : String(error)}`);
          }
        } else if (applyMask && placementMaskSessionToken && resultLayerId > 0 && effectiveTargetBounds) {
          let maskLayerId = 0;
          try {
            maskLayerId = await placeSessionToken(action, placementMaskSessionToken, app);
            await alignPlacedLayerToBounds(activeTargetDocument || app.activeDocument, action, effectiveTargetBounds, {
              mode: "stretch",
              imageSize: placementMaskInfo,
              applyMask: false,
              preferTransformBounds: true
            });
            assertPlacementLayer(maskLayerId);
            await loadSelectionFromActiveLayerTransparency(action);
            assertPlacementLayer(maskLayerId);
            await deleteLayerById(action, maskLayerId);
            maskLayerId = 0;
            assertPlacementDocument();
            await selectLayerById(action, resultLayerId);
            assertPlacementLayer(resultLayerId);
            await applyLayerMaskFromSelection(action);
            appliedMaskMode = "selection-snapshot";
          } catch (error) {
            assertPlacementDocument();
            if (maskLayerId > 0) {
              await deleteLayerById(action, maskLayerId);
            }
            assertPlacementDocument();
            await selectLayerById(action, resultLayerId);
            assertPlacementLayer(resultLayerId);
            if (requirePlacementMask) {
              try {
                await deleteLayerById(action, resultLayerId);
              } catch (_) {}
              throw new Error(`不规则选区蒙版回贴失败：${error && error.message ? error.message : String(error)}`);
            } else if (maskFallbackBounds) {
              await selectBoundsForMask(activeTargetDocument || app.activeDocument, action, maskFallbackBounds);
              assertPlacementLayer(resultLayerId);
              await applyLayerMaskFromSelection(action);
              appliedMaskMode = "bounds-fallback";
            } else {
              throw error;
            }
          }
        }
        assertPlacementLayer(resultLayerId);
        await setActiveLayerStyle(action, {
          opacity: options.opacity,
          blendMode: options.blendMode
        });
        const activeResultLayer = assertPlacementLayer(resultLayerId);
        placedLayerId = resultLayerId;
        const requestedLayerName = String(options.layerName || "").trim();
        if (requestedLayerName && activeResultLayer) {
          try {
            activeResultLayer.name = requestedLayerName;
          } catch (_) {}
          if (String(activeResultLayer.name || "").trim() !== requestedLayerName) {
            try {
              await checkedBatchPlay(action, [{
                _obj: "set",
                _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
                to: { _obj: "layer", name: requestedLayerName }
              }], {});
            } catch (_) {}
          }
          placedLayerName = String(activeResultLayer.name || requestedLayerName).trim() || requestedLayerName;
        }
        if (restoreActiveLayerId > 0 && restoreActiveLayerId !== placedLayerId) {
          try {
            await selectLayerById(action, restoreActiveLayerId);
          } catch (_) {
            // A user may have removed the source layer while a remote result was in flight.
          }
        }
      });
    }, { commandName: "Place PixelRunner Result" });
    // A history rollback restores the original channel; record only committed deletions.
    if (snapshotDeleted) rememberCleanedSelectionSnapshot(targetDocumentId, selectionSnapshotChannelName);

    const layerName = placedLayerName;
    const activeLayer = app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
    const layerId = placedLayerId || Number(activeLayer && activeLayer.id) || 0;
    const latestInfo = getDocumentInfo(app.activeDocument);
    return {
      ok: true,
      placed: true,
      documentId: Number(latestInfo.documentId) || 0,
      layerId,
      layerName: layerName || null,
      document: latestInfo,
      targetBounds,
      placementMode,
      appliedMaskMode,
      resultFormat: resultFileType.extension,
      resultImage: sanitizePngInfo(pngInfo)
    };
  };

  const enqueuePhotoshopOperation = runtime && typeof runtime.enqueuePhotoshopOperation === "function"
    ? runtime.enqueuePhotoshopOperation
    : null;
  let placementCompleted = false;
  try {
    const response = await (enqueuePhotoshopOperation
      ? enqueuePhotoshopOperation(commitPlacement, { stage: "placing" })
      : commitPlacement());
    placementCompleted = true;
    trace?.mark("place");
    if (trace) response.timings = trace.values;
    return response;
  } catch (error) {
    if (isUnexpectedEofError(error) && url && options._eofRetried !== true) {
      console.warn(`[PixelRunner/Photoshop] Place hit unexpected EOF (${error.message}), re-downloading cleanly once...`);
      await Promise.all([
        deleteFileQuietly(tempFile),
        deleteFileQuietly(placementMaskFile)
      ]);
      tempFile = null;
      placementMaskFile = null;
      return placeImageFromUrl(
        {
          ...options,
          filePath: "",
          dataUrl: "",
          base64: "",
          _eofRetried: true
        },
        runtime
      );
    }
    throw error;
  } finally {
    await Promise.all([
      shouldDeleteTempFile && (placementFileIsCopy || placementCompleted) ? deleteFileQuietly(tempFile) : Promise.resolve(),
      placementFileIsCopy && placementCompleted && options.cleanupLocalSource === true ? deleteFileQuietly(localSourceFile) : Promise.resolve(),
      deleteFileQuietly(placementMaskFile)
    ]);
  }
}
