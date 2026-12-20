import { applyGlobalAndLocalWarp } from "../../shared/blend-match-warp.js";
import { buildFaceAlignment } from "../../shared/blend-match-face.js";
import { computeSharedContentReference, estimateTranslationReference } from "../../shared/blend-match-reference.js";
import { DEFAULT_BLEND_MATCH_CONFIG, BLEND_MATCH_PLAN_VERSION, BLEND_MATCH_COLOR_PLAN_VERSION, getNowMs,
  formatMs, buildBlendMatchSampleHash, cloneJsonValue, resizeSampleForFastAlignment, formatFixed,
  formatRatioPercent } from "./blend-match-common.js";
import { getBlendMatchAnalysisConfigKey, getGeometryKey, cloneAlignmentResult } from "./blend-match-cache.js";
import { encodeSharedMask, buildCorrections, summarizeToneCurveStrength, buildInternalColorProfile } from "./blend-match-color.js";
import { buildLuma, buildSobelField, fitResidualMesh, estimateGradientAlignment } from "./blend-match-alignment.js";

function createBlendMatchPlanId(documentId, layerId, previewCacheKey, sampleHash) {
  const seed = [
    Number(documentId) || 0,
    Number(layerId) || 0,
    String(previewCacheKey || ""),
    String(sampleHash || ""),
    Date.now().toString(36),
    Math.floor(Math.random() * 0xffffff).toString(36)
  ].join(":");
  return `bmp-${seed.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
}

function stableJsonValue(value) {
  if (Array.isArray(value)) return value.map((item) => stableJsonValue(item));
  if (value && typeof value === "object") {
    return Object.keys(value)
      .sort()
      .reduce((out, key) => {
        const current = value[key];
        if (typeof current !== "undefined" && typeof current !== "function") {
          out[key] = stableJsonValue(current);
        }
        return out;
      }, {});
  }
  if (typeof value === "number") return Number.isFinite(value) ? Number(value.toFixed(6)) : 0;
  return value;
}

function buildStableJsonHash(value) {
  return JSON.stringify(stableJsonValue(value));
}

function buildBlendMatchAlignmentHash(alignment) {
  const local = alignment && alignment.local ? alignment.local : null;
  const sharedMask = alignment && alignment.sharedMask ? alignment.sharedMask : null;
  return buildStableJsonHash({
    backend: alignment && alignment.backend || "cpu",
    applied: Boolean(alignment && alignment.applied),
    dx: Number(alignment && alignment.dx) || 0,
    dy: Number(alignment && alignment.dy) || 0,
    sampleDx: Number(alignment && alignment.sampleDx) || 0,
    sampleDy: Number(alignment && alignment.sampleDy) || 0,
    sampleScaleX: Number(alignment && alignment.sampleScaleX) || 1,
    sampleScaleY: Number(alignment && alignment.sampleScaleY) || 1,
    sampleRotation: Number(alignment && alignment.sampleRotation) || 0,
    localApplied: Boolean(alignment && alignment.localDeformation),
    localValidTiles: Number(local && local.validTiles) || 0,
    localTotalTiles: Number(local && local.totalTiles) || 0,
    localMaxDistance: Number(local && local.maxDistance) || 0,
    localStrength: Number(local && local.strength) || 0,
    localRows: Number(local && local.rows) || 0,
    localCols: Number(local && local.cols) || 0,
    localTiles: Array.isArray(local && local.tiles)
      ? local.tiles.map((tile) => ({
          row: Number(tile && tile.row) || 0,
          col: Number(tile && tile.col) || 0,
          dx: Number(tile && tile.dx) || 0,
          dy: Number(tile && tile.dy) || 0
        }))
      : [],
    faces: alignment?.faces || [],
    sharedMaskHash: String(sharedMask && sharedMask.maskHash || ""),
    sharedRatio: Number(sharedMask && sharedMask.sharedRatio) || 0,
    excludedRatio: Number(sharedMask && sharedMask.excludedRatio) || 0,
    colorInferenceLimited: Boolean(alignment?.colorInferenceLimited)
  });
}

function hashSharedMaskBase64(value) {
  const text = String(value || "");
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16)}`;
}

function normalizeGpuSharedMask(sharedMask, width, height) {
  if (!sharedMask || typeof sharedMask !== "object") return null;
  const safeWidth = Math.max(1, Math.floor(Number(sharedMask.width) || 0));
  const safeHeight = Math.max(1, Math.floor(Number(sharedMask.height) || 0));
  const base64 = String(sharedMask.base64 || "");
  if (safeWidth !== width || safeHeight !== height || !base64) return null;
  let byteLength = 0;
  try {
    byteLength = atob(base64).length;
  } catch (_) {
    return null;
  }
  if (byteLength !== width * height) return null;
  const maskHash = hashSharedMaskBase64(base64);
  if (sharedMask.maskHash && String(sharedMask.maskHash) !== maskHash) return null;
  const sharedRatio = Math.max(0, Math.min(1, Number(sharedMask.sharedRatio) || 0));
  const excludedRatio = Math.max(0, Math.min(1, Number(sharedMask.excludedRatio) || 0));
  return {
    width,
    height,
    base64,
    maskHash,
    sharedRatio,
    excludedRatio,
    effectiveWeight: Math.max(0, Number(sharedMask.effectiveWeight) || 0),
    exclusionReasons: Array.isArray(sharedMask.exclusionReasons)
      ? sharedMask.exclusionReasons.map((reason) => String(reason)).slice(0, 8)
      : []
  };
}

function buildCpuSharedContentMask(sourceSample, referenceSample, alignment, prewarpedSource = null) {
  const alignedSource = prewarpedSource || applyGlobalAndLocalWarp(sourceSample, alignment, sourceSample) || sourceSample;
  const result = computeSharedContentReference(alignedSource, referenceSample);
  const encoded = encodeSharedMask(result.mask);
  return {
    width: result.width,
    height: result.height,
    base64: encoded.base64,
    maskHash: hashSharedMaskBase64(encoded.base64),
    sharedRatio: Number(result.sharedRatio.toFixed(6)),
    excludedRatio: Number(result.excludedRatio.toFixed(6)),
    effectiveWeight: Number(encoded.effectiveWeight.toFixed(3)),
    exclusionReasons: Array.isArray(result.exclusionReasons) ? result.exclusionReasons.slice(0, 8) : []
  };
}

function buildCpuAlignmentFromGpuGlobalSeed(seed, sourceSample) {
  if (!seed || typeof seed !== "object") return null;
  const score = Number(seed.score);
  const secondScore = Number(seed.secondScore);
  const scoreGap = Number(seed.scoreGap);
  const confidence = Math.max(0, Math.min(1, Number(seed.confidence) || 0));
  const sampleCount = Math.max(0, Math.floor(Number(seed.sampleCount) || 0));
  if (!Number.isFinite(score) || !Number.isFinite(secondScore) || !Number.isFinite(scoreGap)) return null;
  if (confidence < 0.12 || score < 0.16 || scoreGap < 0.002 || sampleCount < 32) return null;
  const sampleDx = Number(seed.sampleDx) || 0;
  const sampleDy = Number(seed.sampleDy) || 0;
  const sampleScaleX = Math.max(0.94, Math.min(1.06, Number(seed.sampleScaleX || seed.sampleScale) || 1));
  const sampleScaleY = Math.max(0.94, Math.min(1.06, Number(seed.sampleScaleY || seed.sampleScale) || 1));
  const sampleRotation = Math.max(-2, Math.min(2, Number(seed.sampleRotation) || 0));
  const docDx = -sampleDx * (Number(sourceSample.scaleX) || 1);
  const docDy = -sampleDy * (Number(sourceSample.scaleY) || 1);
  const applied = Math.abs(docDx) >= 0.35 || Math.abs(docDy) >= 0.35 || Math.abs(sampleScaleX - 1) >= 0.001 || Math.abs(sampleScaleY - 1) >= 0.001 || Math.abs(sampleRotation) >= 0.03;
  return {
    applied,
    dx: applied ? Number(docDx.toFixed(2)) : 0,
    dy: applied ? Number(docDy.toFixed(2)) : 0,
    scalePercent: applied ? Number((((sampleScaleX + sampleScaleY) * 50).toFixed(3))) : 100,
    scaleXPercent: applied ? Number((sampleScaleX * 100).toFixed(3)) : 100,
    scaleYPercent: applied ? Number((sampleScaleY * 100).toFixed(3)) : 100,
    rotation: applied ? Number(sampleRotation.toFixed(3)) : 0,
    sampleDx,
    sampleDy,
    sampleScale: (sampleScaleX + sampleScaleY) / 2,
    sampleScaleX,
    sampleScaleY,
    sampleRotation,
    confidence,
    score,
    secondScore,
    scoreGap,
    sampleCount,
    backend: "cpu",
    trusted: true,
    reason: applied ? "gpu-global-seed-fast-fallback" : "gpu-seed-already-aligned",
    local: { enabled: false, applied: false, tiles: [], validTiles: 0, totalTiles: 0, reason: "fast-fallback-global-only" },
    localDeformation: false,
    search: { fastFallback: true, source: "gpu-global-seed", fullCpuSearch: false }
  };
}

export function buildConservativeCpuFallbackAlignment(sourceSample, referenceSample, config = {}, gpuGlobalSeed = null) {
  const startedAt = getNowMs();
  const seeded = buildCpuAlignmentFromGpuGlobalSeed(gpuGlobalSeed, sourceSample);
  if (seeded) {
    seeded.search.timings = { totalMs: Number((getNowMs() - startedAt).toFixed(1)) };
    return seeded;
  }
  const sourceProxy = resizeSampleForFastAlignment(sourceSample);
  const referenceProxy = resizeSampleForFastAlignment(referenceSample);
  const sampleOffset = Math.max(1, Math.min(
    Math.floor(Math.min(sourceSample.width, sourceSample.height) * 0.45),
    Math.round((Number(config.alignmentMaxOffset) || DEFAULT_BLEND_MATCH_CONFIG.alignmentMaxOffset) / Math.max(Number(sourceSample.scaleX) || 1, Number(sourceSample.scaleY) || 1))
  ));
  const proxyOffset = Math.max(1, Math.min(10, Math.round(sampleOffset / Math.max(sourceProxy.factorX, sourceProxy.factorY))));
  const measured = estimateTranslationReference(sourceProxy, referenceProxy, proxyOffset);
  const sampleDx = measured.dx * sourceProxy.factorX;
  const sampleDy = measured.dy * sourceProxy.factorY;
  const docDx = -sampleDx * (Number(sourceSample.scaleX) || 1);
  const docDy = -sampleDy * (Number(sourceSample.scaleY) || 1);
  const confident = measured.sampleCount >= 48 && measured.score >= 0.24 && measured.scoreGap >= 0.004 && measured.confidence >= 0.08;
  const significant = Math.abs(docDx) >= 0.35 || Math.abs(docDy) >= 0.35;
  return {
    applied: confident && significant,
    dx: confident && significant ? Number(docDx.toFixed(2)) : 0,
    dy: confident && significant ? Number(docDy.toFixed(2)) : 0,
    scalePercent: 100,
    scaleXPercent: 100,
    scaleYPercent: 100,
    rotation: 0,
    sampleDx,
    sampleDy,
    sampleScale: 1,
    sampleScaleX: 1,
    sampleScaleY: 1,
    sampleRotation: 0,
    confidence: Number(measured.confidence) || 0,
    score: Number(measured.score) || -1,
    secondScore: Number(measured.secondScore) || -1,
    scoreGap: Number(measured.scoreGap) || 0,
    sampleCount: Number(measured.sampleCount) || 0,
    backend: "cpu",
    trusted: true,
    reason: confident ? (significant ? "cpu-fast-translation" : "cpu-fast-already-aligned") : "cpu-fast-low-confidence-no-alignment",
    local: { enabled: false, applied: false, tiles: [], validTiles: 0, totalTiles: 0, reason: "fast-fallback-global-only" },
    localDeformation: false,
    search: {
      fastFallback: true,
      source: "cpu-translation-proxy",
      fullCpuSearch: false,
      proxySize: { width: sourceProxy.width, height: sourceProxy.height },
      proxyOffset,
      timings: { totalMs: Number((getNowMs() - startedAt).toFixed(1)) }
    }
  };
}

function hasColorEvidence(mask) {
  return mask && mask.sharedRatio >= 0.12 && mask.excludedRatio <= 0.86;
}

function normalizeTrustedGpuAlignment(gpuPlan, sourceSample) {
  const source = gpuPlan && typeof gpuPlan === "object" ? gpuPlan : null;
  const alignment = source && source.alignment && typeof source.alignment === "object" ? source.alignment : source;
  if (!alignment || String(alignment.backend || "") !== "webgl2") return { ok: false, reason: "gpu-backend-mismatch" };
  const width = Math.max(1, Number(sourceSample && sourceSample.width) || 1);
  const height = Math.max(1, Number(sourceSample && sourceSample.height) || 1);
  const confidence = Math.max(0, Math.min(1, Number(alignment.confidence) || 0));
  const score = Number(alignment.score);
  const secondScore = Number(alignment.secondScore);
  const scoreGap = Number(alignment.scoreGap);
  const sampleCount = Math.max(0, Math.floor(Number(alignment.sampleCount) || 0));
  const sharedMask = normalizeGpuSharedMask(source.sharedMask || alignment.sharedMask, width, height);
  if (!Number.isFinite(score) || !Number.isFinite(secondScore) || !Number.isFinite(scoreGap)) return { ok: false, reason: "gpu-score-invalid" };
  if (confidence < 0.18) return { ok: false, reason: "gpu-low-confidence" };
  if (scoreGap < 0.004) return { ok: false, reason: "gpu-score-gap-too-small" };
  if (sampleCount < 64) return { ok: false, reason: "gpu-insufficient-samples" };
  if (!hasColorEvidence(sharedMask)) return { ok: false, reason: "gpu-shared-region-insufficient" };
  const safeAlignment = {
    ...cloneAlignmentResult(alignment),
    backend: "webgl2",
    trusted: true,
    confidence,
    score,
    secondScore,
    scoreGap,
    sampleCount,
    sharedMask,
    gpuMetadata: cloneJsonValue(source.metadata || alignment.gpuMetadata || {}),
    local: { enabled: false, applied: false, validTiles: 0, totalTiles: 0, tiles: [] },
    localDeformation: false
  };
  return { ok: true, alignment: safeAlignment, sharedMask };
}

function summarizeColorProfile(profile) {
  if (!profile) return null;
  return {
    method: profile.significantMismatch ? "enhanced-tone-chroma-profile" : "protected-tone-chroma-profile",
    significantMismatch: Boolean(profile.significantMismatch),
    mismatchSeverity: Number((Number(profile.mismatchSeverity) || 0).toFixed(4)),
    evidenceReliability: Number((Number(profile.evidenceReliability) || 0).toFixed(4)),
    subjectWeight: Math.round(Number(profile.subjectWeight || profile.weight) || 0),
    midDelta: Number((Number(profile.midDelta) || 0).toFixed(3)),
    shadowDelta: Number((Number(profile.shadowDelta) || 0).toFixed(3)),
    highlightDelta: Number((Number(profile.highlightDelta) || 0).toFixed(3)),
    uDelta: Number((Number(profile.uDelta) || 0).toFixed(3)),
    vDelta: Number((Number(profile.vDelta) || 0).toFixed(3)),
    neutralUDelta: Number((Number(profile.neutralUDelta) || 0).toFixed(3)),
    neutralVDelta: Number((Number(profile.neutralVDelta) || 0).toFixed(3)),
    chromaScale: Number((Number(profile.chromaScale) || 1).toFixed(4)),
    saturationFactor: Number((Number(profile.saturationFactor) || 1).toFixed(4)),
    toneCurveStrength: Number(summarizeToneCurveStrength(profile.toneCurve).toFixed(3))
  };
}

function buildColorPlanValidation({ configHash, sampleHash, alignmentHash, colorProfile, corrections }) {
  const hasCorrections = Boolean(corrections);
  const hasProfile = Boolean(colorProfile);
  return {
    ok: hasProfile || hasCorrections,
    reason: hasProfile ? "valid" : hasCorrections ? "valid-legacy-corrections" : "missing-color-data",
    configHash: String(configHash || ""),
    sampleHash: String(sampleHash || ""),
    alignmentHash: String(alignmentHash || "")
  };
}

function buildBlendMatchColorPlan({ corrections, colorProfile, configHash, sampleHash, alignmentHash }) {
  const method = colorProfile ? "internal-color-profile" : "legacy-corrections";
  const summary = summarizeColorProfile(colorProfile);
  return {
    version: BLEND_MATCH_COLOR_PLAN_VERSION,
    backend: "cpu",
    method,
    executable: true,
    previewRenderable: true,
    previewFallback: "",
    corrections: cloneJsonValue(corrections),
    profile: cloneJsonValue(colorProfile),
    summary,
    hashes: {
      configHash: String(configHash || ""),
      sampleHash: String(sampleHash || ""),
      alignmentHash: String(alignmentHash || "")
    },
    validation: buildColorPlanValidation({ configHash, sampleHash, alignmentHash, colorProfile, corrections })
  };
}

export function summarizeColorPlan(colorPlan) {
  if (!colorPlan || typeof colorPlan !== "object") return null;
  return {
    version: Number(colorPlan.version) || 0,
    backend: String(colorPlan.backend || ""),
    method: String(colorPlan.method || ""),
    executable: colorPlan.executable !== false,
    previewRenderable: colorPlan.previewRenderable === true,
    previewFallback: String(colorPlan.previewFallback || ""),
    profile: cloneJsonValue(colorPlan.summary || summarizeColorProfile(colorPlan.profile)),
    corrections: cloneJsonValue(colorPlan.corrections)
  };
}

function validateBlendMatchColorPlan(colorPlan, request) {
  if (!colorPlan || typeof colorPlan !== "object") return { ok: false, reason: "missing-color-plan" };
  if (Number(colorPlan.version) !== BLEND_MATCH_COLOR_PLAN_VERSION) return { ok: false, reason: "color-version-mismatch" };
  if (String(colorPlan.backend || "") !== "cpu") return { ok: false, reason: "color-backend-mismatch" };
  if (colorPlan.executable === false) return { ok: false, reason: "color-not-executable" };
  const hashes = colorPlan.hashes || {};
  const expectedConfigHash = String(request && request.configHash || "");
  const expectedSampleHash = String(request && request.sampleHash || "");
  const expectedAlignmentHash = String(request && request.alignmentHash || "");
  if (String(hashes.configHash || "") !== expectedConfigHash) return { ok: false, reason: "color-config-mismatch" };
  if (String(hashes.sampleHash || "") !== expectedSampleHash) return { ok: false, reason: "color-sample-mismatch" };
  if (String(hashes.alignmentHash || "") !== expectedAlignmentHash) return { ok: false, reason: "color-alignment-mismatch" };
  if (colorPlan.method === "internal-color-profile" && !colorPlan.profile) return { ok: false, reason: "color-profile-missing" };
  if (!colorPlan.corrections) return { ok: false, reason: "color-corrections-missing" };
  return { ok: true, reason: "valid" };
}

export function getPlanColorPlan(plan) {
  return plan && plan.color ? cloneJsonValue(plan.color) : null;
}

function buildBlendMatchPlan({
  documentId,
  layerId,
  layerName,
  bounds,
  config,
  previewCacheKey,
  sourceSample,
  referenceSample,
  alignment,
  corrections,
  colorProfile = null,
  timings = null,
  warnings = []
}) {
  const sampleHash = buildBlendMatchSampleHash(sourceSample, referenceSample);
  const configHash = getBlendMatchAnalysisConfigKey(config);
  const alignmentHash = buildBlendMatchAlignmentHash(alignment);
  const colorPlan = buildBlendMatchColorPlan({
    corrections,
    colorProfile,
    configHash,
    sampleHash,
    alignmentHash
  });
  colorPlan.stats = {
    source: cloneJsonValue(sourceSample && sourceSample.stats),
    reference: cloneJsonValue(referenceSample && referenceSample.stats)
  };
  const planId = createBlendMatchPlanId(documentId, layerId, previewCacheKey, sampleHash);
  return {
    planId,
    version: BLEND_MATCH_PLAN_VERSION,
    documentId: Number(documentId) || 0,
    layerId: Number(layerId) || 0,
    layerName: String(layerName || ""),
    bounds: bounds ? { ...bounds } : null,
    config: cloneJsonValue(config),
    configHash,
    previewCacheKey: String(previewCacheKey || ""),
    sampleHash,
    sampleSize: {
      width: Math.max(1, Number(sourceSample && sourceSample.width) || 1),
      height: Math.max(1, Number(sourceSample && sourceSample.height) || 1),
      scaleX: Number(sourceSample && sourceSample.scaleX) || 1,
      scaleY: Number(sourceSample && sourceSample.scaleY) || 1
    },
    alignment: {
      ...(cloneAlignmentResult(alignment) || { applied: false, dx: 0, dy: 0, confidence: 0, reason: "missing" }),
      backend: String(alignment && alignment.backend || "cpu"),
      trusted: alignment && alignment.backend === "webgl2" ? alignment.trusted === true : true
    },
    sharedMask: cloneJsonValue(alignment && alignment.sharedMask || null),
    gpuMetadata: alignment && alignment.backend === "webgl2"
      ? cloneJsonValue(alignment.gpuMetadata || null)
      : null,
    color: colorPlan,
    preview: {
      sourceTextureKey: "",
      referenceTextureKey: "",
      renderMode: "existing-preview-pipeline"
    },
    timings: timings ? cloneJsonValue(timings) : null,
    warnings: Array.isArray(warnings) ? warnings.slice() : []
  };
}

// A face toggle can reuse global alignment and the original (unmodified)
// mesh. Feather, backup and auto-placement do not affect the analysis.
export function reusableGeometry(plan, config, sampleHash) {
  return plan?.config && plan.sampleHash === sampleHash &&
    getGeometryKey(plan.config) === getGeometryKey(config) ? plan.alignment : null;
}

function attachFaceAlignment(alignment, { config, faceAnalysis, sourceSample, logs }) {
  if (alignment.faces?.length) alignment.sharedMask = null;
  delete alignment.faces;
  delete alignment.faceStatus;
  if (!config.alignmentEnabled || config.faceAlignmentEnabled === false || !faceAnalysis) return;
  alignment.faces = buildFaceAlignment(faceAnalysis, alignment, sourceSample.width, sourceSample.height);
  const matched = alignment.faces.filter(f => !f.protect).length;
  alignment.faceStatus = matched ? "aligned" : alignment.faces.length ? "protected"
    : faceAnalysis.reference?.length ? "unchanged" : "none";
  if (alignment.faces.length) alignment.sharedMask = null;
  if (logs) logs.push(`[对齐与校色] 人脸对齐 ${matched}，仅保护 ${alignment.faces.length - matched}。`);
}

export function buildCpuBlendMatchPlanFromSamples(options) {
  const {
    config,
    sourceSample,
    referenceSample,
    alignmentConfig = config,
    existingAlignment = null,
    timing = null,
    logs = null,
    gpuAlignmentSeed = null,
    alignmentSeedCandidates = null,
    seedTrust = "",
    fastFallback = false,
    fallbackAlignmentSeed = null
  } = options || {};
  let corrections = buildCorrections(sourceSample.stats, referenceSample.stats, config);
  if (timing) timing.mark("plan 颜色统计");
  const effectiveAlignmentConfig = alignmentConfig && typeof alignmentConfig === "object"
    ? { ...alignmentConfig }
    : alignmentConfig;
  if (effectiveAlignmentConfig && typeof effectiveAlignmentConfig === "object" && seedTrust === "hint-only" && gpuAlignmentSeed) {
    effectiveAlignmentConfig.gpuAlignmentSeed = gpuAlignmentSeed;
    effectiveAlignmentConfig.alignmentSeedCandidates = Array.isArray(alignmentSeedCandidates) ? alignmentSeedCandidates.slice(0, 12) : [];
    effectiveAlignmentConfig.seedTrust = "hint-only";
  }
  let alignment = existingAlignment && config.alignmentEnabled
    ? cloneAlignmentResult(existingAlignment)
    : config.alignmentEnabled
    ? fastFallback
      ? buildConservativeCpuFallbackAlignment(sourceSample, referenceSample, effectiveAlignmentConfig || config, fallbackAlignmentSeed || gpuAlignmentSeed)
      : estimateGradientAlignment(sourceSample, referenceSample, effectiveAlignmentConfig || config)
    : { applied: false, dx: 0, dy: 0, confidence: 0, reason: "disabled" };
  if (!existingAlignment || !config.alignmentEnabled || config.faceAlignmentEnabled === false || !existingAlignment.faceStatus) {
    attachFaceAlignment(alignment, options);
  }
  let prewarpedSource = null;
  if (!alignment.sharedMask) {
    const maskStartedAt = getNowMs();
    prewarpedSource = applyGlobalAndLocalWarp(sourceSample, alignment, sourceSample) || sourceSample;
    alignment = {
      ...alignment,
      backend: alignment.backend || "cpu",
      trusted: true,
      sharedMask: buildCpuSharedContentMask(sourceSample, referenceSample, alignment, prewarpedSource)
    };
    if (timing) {
      timing.mark("plan CPU 共享掩膜", {
        ms: Number((getNowMs() - maskStartedAt).toFixed(1)),
        sharedRatio: Number(alignment.sharedMask.sharedRatio.toFixed(3)),
        excludedRatio: Number(alignment.sharedMask.excludedRatio.toFixed(3))
      });
    }
    if (Array.isArray(logs)) {
      logs.push(`[对齐与校色] CPU shared mask：shared=${formatRatioPercent(alignment.sharedMask.sharedRatio)}，excluded=${formatRatioPercent(alignment.sharedMask.excludedRatio)}，仅共享区域参与 ColorPlan。`);
    }
  }
  const sharedRatio = Number(alignment.sharedMask && alignment.sharedMask.sharedRatio) || 0;
  const excludedRatio = Number(alignment.sharedMask && alignment.sharedMask.excludedRatio) || 0;
  const colorInferenceAllowed = hasColorEvidence(alignment.sharedMask);
  if (colorInferenceAllowed) delete alignment.colorInferenceLimited;
  if (!colorInferenceAllowed) {
    corrections = buildCorrections(sourceSample.stats, sourceSample.stats, config);
    alignment.colorInferenceLimited = true;
    alignment.sharedMask.exclusionReasons = Array.from(new Set([
      ...(alignment.sharedMask.exclusionReasons || []),
      "color-inference-stopped"
    ])).slice(0, 8);
    if (Array.isArray(logs)) {
      logs.push(`[对齐与校色] 共享区域不足：shared=${formatRatioPercent(sharedRatio)}，excluded=${formatRatioPercent(excludedRatio)}；停止颜色推断并使用零校正。`);
    }
  }
  const gpuSeedDiagnostics = alignment && alignment.search && alignment.search.gpuSeed ? alignment.search.gpuSeed : null;
  if (timing) {
    timing.mark("plan CPU 对齐", {
      applied: Boolean(alignment && alignment.applied),
      confidence: Number((Number(alignment && alignment.confidence) || 0).toFixed(3)),
      reason: alignment && alignment.reason || "",
      localApplied: Boolean(alignment && alignment.localDeformation),
      localRejected: Boolean(alignment && alignment.local && alignment.local.rejected),
      gpuSeed: Boolean(gpuAlignmentSeed),
      seedAccepted: Boolean(gpuSeedDiagnostics && gpuSeedDiagnostics.accepted),
      fallbackFullCpu: Boolean(gpuSeedDiagnostics && gpuSeedDiagnostics.fallbackFullCpu)
    });
  }
  if (Array.isArray(logs) && seedTrust === "hint-only") {
    logs.push(`[对齐与校色] CPU hydrate gpuSeed=${gpuAlignmentSeed ? "true" : "false"}，seedCandidates=${gpuSeedDiagnostics && Number(gpuSeedDiagnostics.seedCandidates) || 0}，seedAccepted=${gpuSeedDiagnostics && gpuSeedDiagnostics.accepted ? "true" : "false"}，fallbackFullCpu=${gpuSeedDiagnostics && gpuSeedDiagnostics.fallbackFullCpu ? "true" : "false"}，seedRejectReason=${gpuSeedDiagnostics && gpuSeedDiagnostics.rejectReason || "none"}。`);
    if (gpuSeedDiagnostics) {
      const seedMs = Number(gpuSeedDiagnostics.seedValidationMs) || 0;
      const fullMs = Number(gpuSeedDiagnostics.fullCpuSearchMs) || 0;
      const bestSeed = gpuSeedDiagnostics.bestSeed || null;
      logs.push(`[对齐与校色] CPU hydrate seed search：accepted=${gpuSeedDiagnostics.accepted ? "true" : "false"}，seedValidationMs=${formatMs(seedMs)}，fullCpuSearchMs=${formatMs(fullMs)}，bestSeed=${bestSeed ? `${bestSeed.dx},${bestSeed.dy},${formatFixed(bestSeed.scale, 4)}` : "none"}，refinedScore=${formatFixed(gpuSeedDiagnostics.refinedScore, 4)}。`);
      if (gpuSeedDiagnostics.gpuValidation) {
        const evidence = gpuSeedDiagnostics.gpuValidation;
        logs.push(`[对齐与校色] GPU validation evidence：score=${formatFixed(evidence.score, 4)}，secondScore=${formatFixed(evidence.secondScore, 4)}，scoreGap=${formatFixed(evidence.scoreGap, 4)}，sampleCount=${evidence.sampleCount || 0}/${evidence.minSamples || 0}，directionAgreement=${evidence.directionAgreement === null ? "n/a" : formatFixed(evidence.directionAgreement, 4)}，edgeOverlap=${evidence.edgeOverlap === null ? "n/a" : formatFixed(evidence.edgeOverlap, 4)}，topK=${evidence.topK || 0}。`);
      }
      if (gpuSeedDiagnostics.cpuSpotCheck) {
        const spot = gpuSeedDiagnostics.cpuSpotCheck;
        logs.push(`[对齐与校色] CPU spot-check：score=${formatFixed(spot.score, 4)}，scoreGap=${formatFixed(spot.scoreGap, 4)}，refinedScore=${formatFixed(spot.refinedScore, 4)}，refinedGap=${formatFixed(spot.refinedGap, 4)}，dx=${spot.dx || 0}，dy=${spot.dy || 0}，scale=${formatFixed(spot.scale || 1, 4)}。`);
      }
      if (gpuSeedDiagnostics.parity) {
        const parity = gpuSeedDiagnostics.parity;
        logs.push(`[对齐与校色] GPU/CPU parity：scoreDelta=${parity.scoreDelta === null ? "n/a" : formatFixed(parity.scoreDelta, 4)}，scoreGapDelta=${parity.scoreGapDelta === null ? "n/a" : formatFixed(parity.scoreGapDelta, 4)}，dxDelta=${formatFixed(parity.dxDelta, 2)}，dyDelta=${formatFixed(parity.dyDelta, 2)}，scaleDelta=${formatFixed(parity.scaleDelta, 4)}，acceptParity=${parity.acceptParity ? "true" : "false"}，verdict=${parity.verdict || "parity-fallback"}。`);
      }
    }
  }
  const alignmentTimings = alignment && alignment.search && alignment.search.timings ? alignment.search.timings : null;
  const colorPlanStartedAt = getNowMs();
  const colorProfile = colorInferenceAllowed
    ? buildInternalColorProfile(sourceSample, referenceSample, config, alignment, prewarpedSource)
    : null;
  // No usable paired pixels (e.g. clipped highlights): never fall back to
  // global statistics that include the excluded replacement.
  if (colorInferenceAllowed && !colorProfile) corrections = buildCorrections(sourceSample.stats, sourceSample.stats, config);
  const colorPlanMs = Number((getNowMs() - colorPlanStartedAt).toFixed(1));
  if (timing) {
    timing.mark("plan 颜色画像", colorProfile ? { weight: Math.round(colorProfile.subjectWeight || 0) } : null);
  }
  if (Array.isArray(logs) && colorProfile) {
    logs.push(`[对齐与校色] ColorPlan 稳健配对统计：mismatch=${formatFixed(colorProfile.mismatchSeverity, 4)}，evidence=${formatFixed(colorProfile.evidenceReliability, 4)}，weight=${Math.round(colorProfile.subjectWeight || 0)}，shared=${formatRatioPercent(colorProfile.sharedMask && colorProfile.sharedMask.sharedRatio)}。`);
  }
  if (Array.isArray(logs) && alignmentTimings) {
    const hydrateAnalysisTotal = Number(alignmentTimings.totalMs || 0) + colorPlanMs;
    logs.push(`[对齐与校色] CPU alignment 分段：sobel=${formatMs(alignmentTimings.sobelMs)}，global=${formatMs(alignmentTimings.globalSearchMs)}，pyramid=${formatMs(alignmentTimings.pyramidMs)}，refine=${formatMs(alignmentTimings.refineMs)}，localMesh=${formatMs(alignmentTimings.localMeshMs)}，ColorPlan=${formatMs(colorPlanMs)}，total=${formatMs(hydrateAnalysisTotal)}。`);
  }
  const cpuPyramid = alignment && alignment.search && alignment.search.cpuPyramid;
  if (Array.isArray(logs) && cpuPyramid && cpuPyramid.used) {
    logs.push(`[对齐与校色] CPU 金字塔定位：${cpuPyramid.accepted ? "已接受缩略图定位并原尺寸精修" : "缩略图定位不可靠，已执行完整全范围搜索"}，proxy=${cpuPyramid.proxySize ? `${cpuPyramid.proxySize.width}x${cpuPyramid.proxySize.height}` : "n/a"}，reason=${cpuPyramid.reason || "unknown"}。`);
  }
  if (Array.isArray(logs) && fastFallback) {
    const fastTimings = alignment && alignment.search && alignment.search.timings || {};
    logs.push(`[对齐与校色] CPU 保守快速回退：${alignment.reason || "unknown"}，translation=${formatMs(fastTimings.totalMs)}，fullCpuSearch=false。`);
  }
  return buildBlendMatchPlan({
    ...options,
    alignment,
    corrections,
    colorProfile,
    timings: timing && typeof timing.entries === "function" ? timing.entries() : null
  });
}

export function getPlanAlignment(plan) {
  return plan && plan.alignment ? cloneAlignmentResult(plan.alignment) : null;
}

export function getPlanCorrections(plan) {
  return plan && plan.color && plan.color.corrections ? cloneJsonValue(plan.color.corrections) : null;
}

export function ensurePlanColorStats(plan, sourceSample, referenceSample) {
  if (!plan || !plan.color) return;
  plan.color.stats = {
    source: cloneJsonValue(sourceSample && sourceSample.stats),
    reference: cloneJsonValue(referenceSample && referenceSample.stats)
  };
}

function rebuildBlendMatchColorPlanForSamples({ plan, config, sourceSample, referenceSample, alignment, reason = "rebuild" }) {
  const allowed = !alignment?.colorInferenceLimited && hasColorEvidence(alignment?.sharedMask);
  const colorProfile = allowed ? buildInternalColorProfile(sourceSample, referenceSample, config, alignment) : null;
  const corrections = buildCorrections(sourceSample.stats, colorProfile ? referenceSample.stats : sourceSample.stats, config);
  const sampleHash = buildBlendMatchSampleHash(sourceSample, referenceSample);
  const configHash = getBlendMatchAnalysisConfigKey(config);
  const alignmentHash = buildBlendMatchAlignmentHash(alignment);
  const colorPlan = buildBlendMatchColorPlan({
    corrections,
    colorProfile,
    configHash,
    sampleHash,
    alignmentHash
  });
  colorPlan.rebuilt = true;
  colorPlan.rebuildReason = String(reason || "rebuild");
  colorPlan.stats = {
    source: cloneJsonValue(sourceSample && sourceSample.stats),
    reference: cloneJsonValue(referenceSample && referenceSample.stats)
  };
  if (plan && typeof plan === "object") {
    plan.color = cloneJsonValue(colorPlan);
    plan.sampleHash = sampleHash;
    plan.configHash = configHash;
  }
  return colorPlan;
}

export function resolveBlendMatchColorPlan({ plan, config, sourceSample, referenceSample, alignment, logs, timing, allowRebuild = true }) {
  const existingColorPlan = getPlanColorPlan(plan);
  const expected = {
    configHash: getBlendMatchAnalysisConfigKey(config),
    sampleHash: buildBlendMatchSampleHash(sourceSample, referenceSample),
    alignmentHash: buildBlendMatchAlignmentHash(alignment)
  };
  const validation = validateBlendMatchColorPlan(existingColorPlan, expected);
  if (validation.ok) {
    if (timing) {
      timing.mark("复用 ColorPlan", {
        method: existingColorPlan.method || "",
        previewFallback: existingColorPlan.previewFallback || "",
        weight: Math.round(Number(existingColorPlan.profile && existingColorPlan.profile.subjectWeight) || 0)
      });
    }
    if (Array.isArray(logs)) {
      logs.push(`[对齐与校色] ColorPlan 复用：method=${existingColorPlan.method || "unknown"}，profile=${existingColorPlan.profile ? "yes" : "no"}，preview=${existingColorPlan.previewRenderable ? "plan" : existingColorPlan.previewFallback || "fallback"}。`);
    }
    return {
      colorPlan: existingColorPlan,
      validation,
      reused: true,
      rebuilt: false,
      corrections: cloneJsonValue(existingColorPlan.corrections),
      colorProfile: cloneJsonValue(existingColorPlan.profile)
    };
  }
  if (Array.isArray(logs)) {
    logs.push(`[对齐与校色] ColorPlan 未复用：${validation.reason}；${allowRebuild ? "将重建颜色画像" : "使用 legacy corrections fallback"}。`);
  }
  if (!allowRebuild) {
    const corrections = !alignment?.colorInferenceLimited && hasColorEvidence(alignment?.sharedMask) && getPlanCorrections(plan)
      || buildCorrections(sourceSample.stats, sourceSample.stats, config);
    return {
      colorPlan: null,
      validation,
      reused: false,
      rebuilt: false,
      corrections,
      colorProfile: null
    };
  }
  const rebuilt = rebuildBlendMatchColorPlanForSamples({
    plan,
    config,
    sourceSample,
    referenceSample,
    alignment,
    reason: validation.reason
  });
  if (timing) {
    timing.mark("重建 ColorPlan", {
      reason: validation.reason,
      method: rebuilt.method,
      weight: Math.round(Number(rebuilt.profile && rebuilt.profile.subjectWeight) || 0)
    });
  }
  if (Array.isArray(logs)) {
    logs.push(`[对齐与校色] ColorPlan 已重建：reason=${validation.reason}，method=${rebuilt.method}，profile=${rebuilt.profile ? "yes" : "no"}。`);
  }
  return {
    colorPlan: rebuilt,
    validation,
    reused: false,
    rebuilt: true,
    corrections: cloneJsonValue(rebuilt.corrections),
    colorProfile: cloneJsonValue(rebuilt.profile)
  };
}

export function buildTrustedGpuBlendMatchPlanFromSamples(options) {
  const {
    config,
    sourceSample,
    referenceSample,
    gpuPlan,
    timing = null,
    logs = null
  } = options || {};
  if (config.alignmentEnabled === false) return { plan: null, reason: "alignment-disabled" };
  const normalized = normalizeTrustedGpuAlignment(gpuPlan, sourceSample);
  if (!normalized.ok) return { plan: null, reason: normalized.reason };
  const corrections = buildCorrections(sourceSample.stats, referenceSample.stats, config);
  if (timing) timing.mark("GPU plan 颜色统计");
  const colorStartedAt = getNowMs();
  const alignment = normalized.alignment;
  if (config.localAlignmentEnabled && config.alignmentEnabled !== false) {
    const { width, height } = sourceSample;
    const transform = alignment.applied ? {
      dx: alignment.sampleDx, dy: alignment.sampleDy,
      scaleX: alignment.sampleScaleX, scaleY: alignment.sampleScaleY, rotation: alignment.sampleRotation
    } : {};
    alignment.local = fitResidualMesh(sourceSample,
      buildSobelField(buildLuma(sourceSample.data, width, height), width, height),
      buildSobelField(buildLuma(referenceSample.data, width, height), width, height),
      transform, config, { confidence: alignment.confidence, globalScoreGap: alignment.scoreGap, alreadyAligned: !alignment.applied }
    );
    alignment.localDeformation = Boolean(alignment.local.applied);
    if (alignment.localDeformation && !alignment.applied) alignment.reason = "local-gradient-mesh";
    if (timing) timing.mark("局部残差网格", { applied: alignment.localDeformation, validTiles: alignment.local.validTiles || 0 });
  }
  attachFaceAlignment(alignment, options);
  let prewarpedSource = null;
  if (alignment.localDeformation || alignment.faces?.length) {
    prewarpedSource = applyGlobalAndLocalWarp(sourceSample, alignment, sourceSample) || sourceSample;
    alignment.sharedMask = buildCpuSharedContentMask(sourceSample, referenceSample, alignment, prewarpedSource);
    if (!hasColorEvidence(alignment.sharedMask)) {
      return { plan: null, reason: "gpu-local-warp-insufficient-shared-samples" };
    }
  }
  const colorProfile = buildInternalColorProfile(sourceSample, referenceSample, config, alignment, prewarpedSource);
  if (timing) {
    timing.mark("GPU plan ColorPlan", {
      ms: Number((getNowMs() - colorStartedAt).toFixed(1)),
      sharedRatio: Number(alignment.sharedMask.sharedRatio.toFixed(3))
    });
  }
  if (!colorProfile) return { plan: null, reason: "gpu-color-plan-insufficient-shared-samples" };
  const plan = buildBlendMatchPlan({
    ...options,
    alignment,
    corrections,
    colorProfile,
    warnings: Array.isArray(options && options.warnings) ? options.warnings : []
  });
  if (Array.isArray(logs)) {
    logs.push(`[对齐与校色] GPU plan 已可信接收：shared=${formatRatioPercent(alignment.sharedMask.sharedRatio)}，excluded=${formatRatioPercent(alignment.sharedMask.excludedRatio)}，scoreGap=${formatFixed(alignment.scoreGap, 4)}，不执行 CPU shadow search。`);
  }
  return { plan, reason: "gpu-plan-trusted" };
}
