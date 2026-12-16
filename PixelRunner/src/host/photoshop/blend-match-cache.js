import { STANDARD_PIXEL_COLOR_PROFILE, STANDARD_PIXEL_COLOR_SPACE } from "./document.js";
import { BLEND_MATCH_PLAN_VERSION, getNowMs, buildBlendMatchSampleHash, cloneJsonValue } from "./blend-match-common.js";

const BLEND_MATCH_PREVIEW_CACHE_TTL_MS = 120000;

const BLEND_MATCH_PREVIEW_CACHE_LIMIT = 3;

const blendMatchPreviewCache = new Map();

export function getBlendMatchAnalysisConfigKey(config) {
  const source = config && typeof config === "object" ? config : {};
  return [
    source.mode,
    Math.round(Number(source.totalStrength) || 0),
    Math.round(Number(source.luminanceStrength) || 0),
    Math.round(Number(source.colorStrength) || 0),
    Math.round(Number(source.saturationStrength) || 0),
    Math.round(Number(source.contrastStrength) || 0),
    source.faceAlignmentEnabled !== false ? 1 : 0,
    getGeometryKey(source)
  ].join("|");
}

export function getGeometryKey(source) {
  return [
    source.alignmentEnabled !== false ? 1 : 0,
    Math.round(Number(source.alignmentMaxOffset) || 0),
    source.alignmentScaleEnabled !== false ? 1 : 0,
    Number(source.alignmentMaxScale || 0).toFixed(2),
    Number(source.alignmentMaxRotation || 0).toFixed(2),
    Number(source.alignmentMaxStretch || 0).toFixed(2),
    source.localAlignmentEnabled !== false ? 1 : 0,
    Number(source.localMeshStrength || 0).toFixed(3),
    Number(source.localMeshMaxOffset || 0).toFixed(2),
    Math.round(Number(source.previewMaxEdge) || 0)
  ].join("|");
}

function buildBoundsCacheKey(bounds) {
  return [
    Math.round(Number(bounds && bounds.left) || 0),
    Math.round(Number(bounds && bounds.top) || 0),
    Math.round(Number(bounds && bounds.right) || 0),
    Math.round(Number(bounds && bounds.bottom) || 0)
  ].join(",");
}

export function buildBlendMatchPreviewCacheKey(documentId, layerId, bounds, config, docInfo = null) {
  return [
    Number(documentId) || 0,
    Number(layerId) || 0,
    buildBoundsCacheKey(bounds),
    config.previewMaxEdge,
    String(docInfo && docInfo.mode || ""),
    String(docInfo && docInfo.bitsPerChannel || ""),
    String(docInfo && docInfo.colorProfileType || ""),
    String(docInfo && docInfo.colorProfileName || ""),
    STANDARD_PIXEL_COLOR_SPACE,
    STANDARD_PIXEL_COLOR_PROFILE
  ].join("::");
}

export function cloneAlignmentResult(alignment) {
  return alignment && typeof alignment === "object" ? JSON.parse(JSON.stringify(alignment)) : alignment;
}

export function cloneSampleForPreviewCache(sample, includeEncoded = false) {
  if (!sample || !sample.data) return null;
  return {
    width: sample.width,
    height: sample.height,
    scaleX: sample.scaleX,
    scaleY: sample.scaleY,
    data: sample.data instanceof Uint8Array ? new Uint8Array(sample.data) : sample.data,
    sourceComponents: sample.sourceComponents,
    sourcePixelFormat: sample.sourcePixelFormat,
    sourceColorSpace: sample.sourceColorSpace || STANDARD_PIXEL_COLOR_SPACE,
    sourceColorProfile: sample.sourceColorProfile || STANDARD_PIXEL_COLOR_PROFILE,
    stats: sample.stats,
    base64: includeEncoded ? sample.base64 : "",
    mimeType: includeEncoded ? sample.mimeType : "",
    dataUrl: includeEncoded ? sample.dataUrl : ""
  };
}

function pruneBlendMatchPreviewCache(now = getNowMs()) {
  for (const [key, entry] of blendMatchPreviewCache.entries()) {
    if (!entry || now - Number(entry.createdAt || 0) > BLEND_MATCH_PREVIEW_CACHE_TTL_MS) {
      blendMatchPreviewCache.delete(key);
    }
  }
  while (blendMatchPreviewCache.size > BLEND_MATCH_PREVIEW_CACHE_LIMIT) {
    const oldestKey = blendMatchPreviewCache.keys().next().value;
    if (!oldestKey) break;
    blendMatchPreviewCache.delete(oldestKey);
  }
}

export function storeBlendMatchPreviewCache(key, entry) {
  if (!key || !entry) return;
  pruneBlendMatchPreviewCache();
  blendMatchPreviewCache.set(key, {
    ...entry,
    createdAt: getNowMs()
  });
  pruneBlendMatchPreviewCache();
}

export function getBlendMatchPreviewCache(key) {
  if (!key) return null;
  pruneBlendMatchPreviewCache();
  const entry = blendMatchPreviewCache.get(key);
  if (!entry) return null;
  entry.lastUsedAt = getNowMs();
  return {
    key,
    ...entry,
    sourceSample: cloneSampleForPreviewCache(entry.sourceSample),
    referenceSample: cloneSampleForPreviewCache(entry.referenceSample),
    alignment: cloneAlignmentResult(entry.alignment),
    plan: cloneJsonValue(entry.plan),
    planId: entry.planId || (entry.plan && entry.plan.planId) || ""
  };
}

function findBlendMatchPreviewCacheByPlanId(planId) {
  const requestedPlanId = String(planId || "");
  if (!requestedPlanId) return null;
  pruneBlendMatchPreviewCache();
  for (const [key, entry] of blendMatchPreviewCache.entries()) {
    if (!entry) continue;
    const entryPlanId = String(entry.planId || (entry.plan && entry.plan.planId) || "");
    if (entryPlanId !== requestedPlanId) continue;
    entry.lastUsedAt = getNowMs();
    return {
      key,
      ...entry,
      sourceSample: cloneSampleForPreviewCache(entry.sourceSample),
      referenceSample: cloneSampleForPreviewCache(entry.referenceSample),
      alignment: cloneAlignmentResult(entry.alignment),
      plan: cloneJsonValue(entry.plan),
      planId: entryPlanId
    };
  }
  return null;
}

export function validateBlendMatchPlanForRequest(plan, request) {
  if (!plan || typeof plan !== "object") return { ok: false, reason: "missing-plan" };
  if (Number(plan.version) !== BLEND_MATCH_PLAN_VERSION) return { ok: false, reason: "version-mismatch" };
  const documentId = Number(request && request.documentId) || 0;
  const layerId = Number(request && request.layerId) || 0;
  if (Number(plan.documentId) !== documentId) return { ok: false, reason: "document-mismatch" };
  if (Number(plan.layerId) !== layerId) return { ok: false, reason: "layer-mismatch" };
  if (buildBoundsCacheKey(plan.bounds) !== buildBoundsCacheKey(request && request.bounds)) {
    return { ok: false, reason: "bounds-mismatch" };
  }
  const expectedConfigHash = getBlendMatchAnalysisConfigKey(request && request.config);
  if (String(plan.configHash || "") !== expectedConfigHash) {
    return { ok: false, reason: "config-mismatch" };
  }
  const expectedPreviewCacheKey = String(request && request.previewCacheKey || "");
  if (expectedPreviewCacheKey && String(plan.previewCacheKey || "") !== expectedPreviewCacheKey) {
    return { ok: false, reason: "preview-cache-key-mismatch" };
  }
  const requestedSampleHash = String(request && request.sampleHash || "");
  if (requestedSampleHash && String(plan.sampleHash || "") !== requestedSampleHash) {
    return { ok: false, reason: "sample-mismatch" };
  }
  const sourceSample = request && request.sourceSample;
  const referenceSample = request && request.referenceSample;
  if (sourceSample && referenceSample) {
    const expectedSampleHash = buildBlendMatchSampleHash(sourceSample, referenceSample);
    if (String(plan.sampleHash || "") !== expectedSampleHash) {
      return { ok: false, reason: "sample-mismatch" };
    }
  }
  if (!plan.alignment || !["cpu", "webgl2"].includes(String(plan.alignment.backend || ""))) {
    return { ok: false, reason: "unsupported-plan-backend" };
  }
  if (plan.alignment.backend === "webgl2" && plan.alignment.trusted !== true) {
    return { ok: false, reason: "untrusted-gpu-plan" };
  }
  return { ok: true, reason: "valid" };
}

export function resolveBlendMatchCachedPlan({ planId, previewCacheKey, expectedPreviewCacheKey, sampleHash, documentId, layerId, bounds, config }) {
  const requestedPlanId = String(planId || "");
  const requestedPreviewCacheKey = String(previewCacheKey || "");
  let entry = requestedPlanId ? findBlendMatchPreviewCacheByPlanId(requestedPlanId) : null;
  let lookup = requestedPlanId ? "planId" : "";
  if (!entry && requestedPreviewCacheKey) {
    entry = getBlendMatchPreviewCache(requestedPreviewCacheKey);
    lookup = "previewCacheKey";
  }
  if (!entry) {
    return {
      entry: null,
      plan: null,
      validation: { ok: false, reason: requestedPlanId || requestedPreviewCacheKey ? "cache-miss" : "not-requested" },
      lookup
    };
  }
  if (expectedPreviewCacheKey && entry.key && String(entry.key) !== String(expectedPreviewCacheKey)) {
    return {
      entry,
      plan: entry.plan,
      validation: { ok: false, reason: "preview-cache-key-mismatch" },
      lookup
    };
  }
  if (sampleHash && sampleHash !== buildBlendMatchSampleHash(entry.sourceSample, entry.referenceSample)) {
    return { entry: null, plan: null, validation: { ok: false, reason: "sample-mismatch" }, lookup };
  }
  if (!entry.plan) {
    return {
      entry,
      plan: null,
      validation: { ok: false, reason: entry.sourceSample && entry.referenceSample ? "plan-missing-sample-cache-hit" : "plan-missing" },
      lookup
    };
  }
  const validation = validateBlendMatchPlanForRequest(entry.plan, {
    documentId,
    layerId,
    bounds,
    config,
    previewCacheKey: expectedPreviewCacheKey,
    sampleHash,
    sourceSample: entry.sourceSample,
    referenceSample: entry.referenceSample
  });
  return {
    entry,
    plan: entry.plan,
    validation,
    lookup
  };
}
