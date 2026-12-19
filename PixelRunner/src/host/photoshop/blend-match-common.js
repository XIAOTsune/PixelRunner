import { sampleRgbaBilinear } from "../../shared/blend-match-warp.js";
import { normalizeBounds } from "./document.js";

export const DEFAULT_BLEND_MATCH_CONFIG = {
  mode: "balanced",
  totalStrength: 100,
  luminanceStrength: 82,
  colorStrength: 76,
  saturationStrength: 62,
  contrastStrength: 58,
  featherRadius: 72,
  createBackupLayer: true,
  pixelPipelineEnabled: true,
  alignmentEnabled: true,
  faceAlignmentEnabled: true,
  alignmentMaxOffset: 120,
  alignmentScaleEnabled: true,
  alignmentMaxScale: 2.5,
  alignmentMaxRotation: 1.75,
  alignmentMaxStretch: 2.5,
  localAlignmentEnabled: true,
  localMeshStrength: 0.58,
  localMeshMaxOffset: 6,
  localMeshMaxEdge: 1536,
  previewMaxEdge: 512
};

export const BLEND_MATCH_PLAN_VERSION = 3;

export const BLEND_MATCH_COLOR_PLAN_VERSION = 2;

export function clampNumber(value, min, max, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function getNowMs() {
  return typeof performance !== "undefined" && performance && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export function formatMs(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? `${Math.round(parsed)}ms` : "0ms";
}

export function createTimingRecorder() {
  const startedAt = getNowMs();
  let lastMark = startedAt;
  const entries = [];
  return {
    mark(label, details = null) {
      const now = getNowMs();
      const entry = {
        label: String(label || ""),
        ms: Number((now - lastMark).toFixed(1)),
        totalMs: Number((now - startedAt).toFixed(1))
      };
      if (details && typeof details === "object") entry.details = details;
      entries.push(entry);
      lastMark = now;
      return entry;
    },
    totalMs() {
      return Number((getNowMs() - startedAt).toFixed(1));
    },
    entries() {
      return entries.slice();
    },
    logTo(logs, prefix = "[对齐与校色] 耗时") {
      if (!Array.isArray(logs) || !entries.length) return;
      const segments = entries.map((entry) => `${entry.label} ${formatMs(entry.ms)}`);
      logs.push(`${prefix}：${segments.join(" / ")} / 总计 ${formatMs(this.totalMs())}。`);
    }
  };
}

export function parseLayerBounds(bounds) {
  return normalizeBounds(bounds);
}

export function getActiveLayer(app) {
  return app && app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
}

export function getLayerName(layer) {
  return String((layer && layer.name) || "AI 返图").trim() || "AI 返图";
}

export function getLayerId(layer) {
  return Number(layer && layer.id) || 0;
}

export function isUnsupportedBitsPerChannel(docInfo) {
  const bits = String(docInfo && (docInfo.bitsPerChannel || docInfo.bitsPerChannelLabel) || "").trim().toUpperCase();
  return bits === "ONE" || bits === "1 位" || bits === "1";
}

export function buildUnsupportedBitsError(docInfo) {
  const bitsLabel = String(docInfo && docInfo.bitsPerChannelLabel) || "当前位深";
  return new Error(`对齐与校色无法处理 ${bitsLabel} 文档；请在 Photoshop 中转换为 8、16 或 32 位后重试。`);
}

export function getBlendMatchConfig(payload = {}) {
  const mode = String(payload.mode || DEFAULT_BLEND_MATCH_CONFIG.mode).trim() || DEFAULT_BLEND_MATCH_CONFIG.mode;
  const modeBoost = mode === "strong" ? 1.16 : mode === "natural" ? 0.82 : 1;
  const edgeOnly = mode === "edgeOnly";
  const colorOnly = mode === "colorOnly";
  const requestedAlignmentMaxOffset = clampNumber(payload.alignmentMaxOffset, 1, 320, DEFAULT_BLEND_MATCH_CONFIG.alignmentMaxOffset);
  // Old WebView settings persisted 96px for balanced. Keep its color character,
  // while preserving the baseline 120px structural-search envelope.
  const alignmentMaxOffset = mode === "balanced"
    ? Math.max(DEFAULT_BLEND_MATCH_CONFIG.alignmentMaxOffset, requestedAlignmentMaxOffset)
    : requestedAlignmentMaxOffset;
  const config = {
    mode,
    totalStrength: clampNumber(payload.totalStrength, 0, 100, DEFAULT_BLEND_MATCH_CONFIG.totalStrength),
    luminanceStrength: edgeOnly || colorOnly ? 0 : clampNumber(payload.luminanceStrength, 0, 100, DEFAULT_BLEND_MATCH_CONFIG.luminanceStrength) * modeBoost,
    colorStrength: edgeOnly ? 0 : clampNumber(payload.colorStrength, 0, 100, DEFAULT_BLEND_MATCH_CONFIG.colorStrength) * modeBoost,
    saturationStrength: edgeOnly ? 0 : clampNumber(payload.saturationStrength, -100, 100, DEFAULT_BLEND_MATCH_CONFIG.saturationStrength) * modeBoost,
    contrastStrength: edgeOnly || colorOnly ? 0 : clampNumber(payload.contrastStrength, 0, 100, DEFAULT_BLEND_MATCH_CONFIG.contrastStrength) * modeBoost,
    featherRadius: clampNumber(payload.featherRadius, 0, 128, DEFAULT_BLEND_MATCH_CONFIG.featherRadius),
    createBackupLayer: payload.createBackupLayer !== false,
    pixelPipelineEnabled: payload.pixelPipelineEnabled !== false && payload.pixelCorrectionEnabled !== false,
    alignmentEnabled: payload.alignmentEnabled !== false,
    faceAlignmentEnabled: payload.alignmentEnabled !== false && payload.faceAlignmentEnabled !== false,
    alignmentMaxOffset,
    alignmentScaleEnabled: payload.alignmentScaleEnabled !== false,
    alignmentMaxScale: clampNumber(payload.alignmentMaxScale, 0, 4, DEFAULT_BLEND_MATCH_CONFIG.alignmentMaxScale),
    alignmentMaxRotation: clampNumber(payload.alignmentMaxRotation, 0, 3, DEFAULT_BLEND_MATCH_CONFIG.alignmentMaxRotation),
    alignmentMaxStretch: clampNumber(payload.alignmentMaxStretch, 0, 4, DEFAULT_BLEND_MATCH_CONFIG.alignmentMaxStretch),
    localAlignmentEnabled: payload.localAlignmentEnabled !== false,
    localMeshStrength: clampNumber(payload.localMeshStrength, 0, 1, DEFAULT_BLEND_MATCH_CONFIG.localMeshStrength),
    localMeshMaxOffset: clampNumber(payload.localMeshMaxOffset, 1, 12, DEFAULT_BLEND_MATCH_CONFIG.localMeshMaxOffset),
    localMeshMaxEdge: clampNumber(payload.localMeshMaxEdge, 512, 2048, DEFAULT_BLEND_MATCH_CONFIG.localMeshMaxEdge),
    previewMaxEdge: clampNumber(payload.previewMaxEdge, 256, 768, DEFAULT_BLEND_MATCH_CONFIG.previewMaxEdge)
  };

  return config;
}

export function clampBoundsToDocument(bounds, docInfo) {
  const width = Math.max(1, Number(docInfo && docInfo.width) || 1);
  const height = Math.max(1, Number(docInfo && docInfo.height) || 1);
  const source = bounds || { left: 0, top: 0, right: width, bottom: height };
  const left = Math.max(0, Math.min(width - 1, Math.floor(Number(source.left) || 0)));
  const top = Math.max(0, Math.min(height - 1, Math.floor(Number(source.top) || 0)));
  const right = Math.max(left + 1, Math.min(width, Math.ceil(Number(source.right) || width)));
  const bottom = Math.max(top + 1, Math.min(height, Math.ceil(Number(source.bottom) || height)));
  return { left, top, right, bottom };
}

export function getSamplingTargetSize(bounds, maxEdge = 768) {
  const width = Math.max(1, Number(bounds.right) - Number(bounds.left));
  const height = Math.max(1, Number(bounds.bottom) - Number(bounds.top));
  const longEdge = Math.max(width, height);
  if (longEdge <= maxEdge) return { width, height };
  const scale = maxEdge / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  };
}

function normalizeSampleHashPart(sample) {
  // Identical aggregate statistics can describe different arrangements of faces.
  // Include the ordered RGBA bytes before accepting landmarks from a preview.
  const data = sample?.data;
  let hash = 2166136261;
  for (let i = 0, n = data?.length || 0; i < n; i++) {
    hash = Math.imul(hash ^ data[i], 16777619);
  }
  return [
    Math.max(1, Math.round(Number(sample && sample.width) || 1)),
    Math.max(1, Math.round(Number(sample && sample.height) || 1)),
    Number(sample && sample.scaleX || 1).toFixed(6),
    Number(sample && sample.scaleY || 1).toFixed(6),
    Math.round(Number(sample && sample.stats && sample.stats.count) || 0),
    Number(sample && sample.stats && sample.stats.weightedMeanLuma || sample && sample.stats && sample.stats.meanLuma || 0).toFixed(3),
    Number(sample && sample.stats && sample.stats.weightedMeanSat || sample && sample.stats && sample.stats.meanSat || 0).toFixed(5),
    Number(sample && sample.stats && sample.stats.detailEnergy || 0).toFixed(5),
    (hash >>> 0).toString(16)
  ].join(":");
}

export function buildBlendMatchSampleHash(sourceSample, referenceSample) {
  return `${normalizeSampleHashPart(sourceSample)}::${normalizeSampleHashPart(referenceSample)}`;
}

export function cloneJsonValue(value) {
  return value && typeof value === "object" ? JSON.parse(JSON.stringify(value)) : value;
}

export function readFiniteNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function readOptionalNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function resizeSampleForFastAlignment(sample, maxEdge = 144) {
  const sourceWidth = Math.max(1, Number(sample && sample.width) || 1);
  const sourceHeight = Math.max(1, Number(sample && sample.height) || 1);
  const ratio = Math.min(1, Math.max(32 / Math.max(sourceWidth, sourceHeight), maxEdge / Math.max(sourceWidth, sourceHeight)));
  if (ratio >= 0.999) return { ...sample, factorX: 1, factorY: 1 };
  const width = Math.max(32, Math.round(sourceWidth * ratio));
  const height = Math.max(32, Math.round(sourceHeight * ratio));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceY = ((y + 0.5) * sourceHeight / height) - 0.5;
    for (let x = 0; x < width; x += 1) {
      const sourceX = ((x + 0.5) * sourceWidth / width) - 0.5;
      sampleRgbaBilinear(sample.data, sourceWidth, sourceHeight, sourceX, sourceY, data, (y * width + x) * 4);
    }
  }
  return { width, height, data, factorX: sourceWidth / width, factorY: sourceHeight / height };
}

export function lerp(a, b, t) {
  return a * (1 - t) + b * t;
}

export function copyRgba(data) {
  const out = new Uint8Array(data.length);
  out.set(data);
  return out;
}

export function getAlphaStats(data) {
  const length = Math.floor((data && data.length ? data.length : 0) / 4);
  if (!length) return { count: 0, opaqueRatio: 0, transparentRatio: 1, minAlpha: 0, maxAlpha: 0 };
  let opaque = 0;
  let transparent = 0;
  let minAlpha = 255;
  let maxAlpha = 0;
  for (let index = 3; index < data.length; index += 4) {
    const alpha = Number(data[index]) || 0;
    if (alpha >= 250) opaque += 1;
    if (alpha <= 4) transparent += 1;
    minAlpha = Math.min(minAlpha, alpha);
    maxAlpha = Math.max(maxAlpha, alpha);
  }
  return {
    count: length,
    opaqueRatio: opaque / length,
    transparentRatio: transparent / length,
    minAlpha,
    maxAlpha
  };
}

export function roundMetric(value, digits = 4) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(digits)) : 0;
}

export function formatFixed(value, digits = 2) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed.toFixed(digits) : (0).toFixed(digits);
}

export function formatRatioPercent(value) {
  return `${Math.round(Math.max(0, Math.min(1, Number(value) || 0)) * 100)}%`;
}
