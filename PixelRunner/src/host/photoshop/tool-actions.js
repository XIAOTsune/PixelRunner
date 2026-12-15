import { activateDocument, ensureSelectionExists, getDocumentInfo, getSelectionBounds, selectBoundsForMask } from "./document.js";
import { applyColorGlaze } from "./color-glaze.js";
import { copyDetailTiles, detailRegion } from "./detail-region.js";
import { readFaceAssetChunk, blendMatchActiveLayer, hydrateBlendMatchPreviewPlan, previewBlendMatchActiveLayer, previewBlendMatchSamplesActiveLayer } from "./blend-match.js";
import {
  assertBatchPlaySucceeded,
  runDialogCommandWithFallback,
  runMenuCommandByKey,
  runSingleCommandWithDialog
} from "./commands.js";
import { pickLocaleText, t } from "../../shared/i18n.js";

const GLOW_PREVIEW_LAYER_NAME = "PixelRunner Glow Preview";
const GLOW_PREVIEW_MAX_EDGE = 1800;
const GLOW_STYLE_PRESETS = {
  natural: {
    detailOpacityWeight: 1,
    coreOpacityWeight: 1,
    haloOpacityWeight: 1,
    coreRadiusWeight: 1,
    haloRadiusWeight: 1,
    glowRadiusWeight: 1,
    glowOpacityWeight: 1,
    highlightFuzzinessWeight: 1,
    highlightLowerLimitBias: -8,
    sourceSaturationBias: 14,
    finalSaturationWeight: 1.1,
    finalVibranceWeight: 1.08,
    isolationGammaBias: 0,
    glowGammaBias: 0,
    finalGammaBias: 0
  },
  soft: {
    detailOpacityWeight: 0.84,
    coreOpacityWeight: 0.88,
    haloOpacityWeight: 0.92,
    coreRadiusWeight: 0.94,
    haloRadiusWeight: 1.08,
    glowRadiusWeight: 1.16,
    glowOpacityWeight: 0.88,
    highlightFuzzinessWeight: 1.2,
    highlightLowerLimitBias: -18,
    sourceSaturationBias: 8,
    finalSaturationWeight: 1.02,
    finalVibranceWeight: 0.96,
    isolationGammaBias: 0.04,
    glowGammaBias: 0.08,
    finalGammaBias: 0.05
  },
  dreamy: {
    detailOpacityWeight: 0.72,
    coreOpacityWeight: 0.94,
    haloOpacityWeight: 1.08,
    coreRadiusWeight: 0.98,
    haloRadiusWeight: 1.16,
    glowRadiusWeight: 1.3,
    glowOpacityWeight: 1.12,
    highlightFuzzinessWeight: 1.28,
    highlightLowerLimitBias: -24,
    sourceSaturationBias: 18,
    finalSaturationWeight: 1.2,
    finalVibranceWeight: 1.24,
    isolationGammaBias: 0.05,
    glowGammaBias: 0.12,
    finalGammaBias: 0.08
  },
  starburst: {
    detailOpacityWeight: 1.12,
    coreOpacityWeight: 1.08,
    haloOpacityWeight: 0.84,
    coreRadiusWeight: 0.8,
    haloRadiusWeight: 0.88,
    glowRadiusWeight: 0.86,
    glowOpacityWeight: 0.96,
    highlightFuzzinessWeight: 0.88,
    highlightLowerLimitBias: -10,
    sourceSaturationBias: 12,
    finalSaturationWeight: 1.02,
    finalVibranceWeight: 0.98,
    isolationGammaBias: 0.02,
    glowGammaBias: 0.03,
    finalGammaBias: 0.02
  },
  anamorphic: {
    detailOpacityWeight: 0.9,
    coreOpacityWeight: 0.92,
    haloOpacityWeight: 0.82,
    coreRadiusWeight: 0.82,
    haloRadiusWeight: 0.92,
    glowRadiusWeight: 1.44,
    glowOpacityWeight: 0.9,
    highlightFuzzinessWeight: 0.94,
    highlightLowerLimitBias: -8,
    sourceSaturationBias: 8,
    finalSaturationWeight: 0.96,
    finalVibranceWeight: 0.9,
    isolationGammaBias: 0.01,
    glowGammaBias: 0.02,
    finalGammaBias: 0.02
  }
};
const glowPreviewSession = {
  documentId: 0,
  previewLayerId: 0,
  sourceLayerId: 0
};

function buildToolCommandResponse(actionName, app, message, extra = {}) {
  return {
    ok: true,
    action: actionName,
    document: getDocumentInfo(app.activeDocument),
    message,
    ...extra
  };
}

function clampNumber(value, min, max, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function roundToTenth(value, min = 0.1) {
  return Math.max(min, Number(Number(value).toFixed(1)));
}

function normalizeGlowStyle(style) {
  const key = String(style || "").trim().toLowerCase();
  if (key === "none" || key === "darksoft") return "natural";
  if (key === "whitesoft") return "soft";
  if (key === "shine") return "dreamy";
  if (key === "starburst" || key === "star" || key === "sparkle") return "starburst";
  if (key === "anamorphic" || key === "wide" || key === "streak" || key === "widescreen") return "anamorphic";
  if (key && Object.prototype.hasOwnProperty.call(GLOW_STYLE_PRESETS, key)) return key;
  return "natural";
}

function getStyleFade(style) {
  switch (normalizeGlowStyle(style)) {
    case "soft":
      return 20;
    case "dreamy":
      return 28;
    case "starburst":
      return 14;
    case "anamorphic":
      return 18;
    default:
      return 12;
  }
}

function getGlowConfig(payload = {}) {
  const style = normalizeGlowStyle(payload.style);
  const stylePreset = GLOW_STYLE_PRESETS[style];
  const opticalStyle = style === "starburst" || style === "anamorphic";
  const strength = clampNumber(payload.strength, 0, 100, 47);
  const radius = opticalStyle
    ? clampNumber(style === "starburst" ? payload.starLength : payload.streakLength, 12, 240, style === "starburst" ? 58 : 86)
    : clampNumber(payload.radius, 1, 240, 81);
  const threshold = clampNumber(payload.threshold, 0, 100, 81);
  const thresholdGate = opticalStyle ? threshold : 100 - threshold;
  const fade = getStyleFade(style);
  const saturation = clampNumber(payload.saturation, -100, 100, 81);
  const brightnessBias = clampNumber(payload.brightnessBias, -50, 50, 0);
  const colorEnabled = !!payload.colorEnabled;
  const colorAmount = colorEnabled ? clampNumber(payload.colorAmount, 0, 100, 0) : 0;
  const colorHex = /^#[0-9a-fA-F]{6}$/.test(String(payload.colorHex || "")) ? String(payload.colorHex) : "#ffd27a";
  const chromaticEnabled = payload.chromaticEnabled !== false;
  const chromatic = chromaticEnabled ? clampNumber(payload.chromatic, 0, 100, 0) : 0;
  const strengthRatio = strength / 100;
  const fadeRatio = 1 - fade / 140;
  const brightnessLift = brightnessBias / 50;
  const positiveBias = Math.max(0, brightnessLift);
  const negativeBias = Math.max(0, -brightnessLift);
  const highlightSpreadFactor = 1 + positiveBias * 0.12 - negativeBias * 0.08;
  const glowExpansionFactor = 1 + positiveBias * 0.16 - negativeBias * 0.1;
  const glowOpacityFactor = opticalStyle ? (style === "starburst" ? 0.12 : 0.1) : 1 + positiveBias * 0.12 - negativeBias * 0.08;
  const bloomOpacityBase = Math.round(18 + strength * 0.38);
  const detailOpacity = clampNumber(Math.round((18 + strength * 0.22 - fade * 0.1 + brightnessBias * 0.1) * stylePreset.detailOpacityWeight), 10, 48, 24);
  const coreOpacity = clampNumber(Math.round((26 + strength * 0.48 - fade * 0.06 + brightnessBias * 0.18) * stylePreset.coreOpacityWeight), 16, 84, 34);
  const haloOpacity = clampNumber(Math.round((Math.max(20, coreOpacity - 8) + brightnessBias * 0.12) * stylePreset.haloOpacityWeight), 14, 84, 24);
  const coreRadius = Math.max(0.8, roundToTenth(radius * 0.16 * stylePreset.coreRadiusWeight * (1 + positiveBias * 0.08 - negativeBias * 0.04), 0.8));
  const haloRadius = Math.max(coreRadius + 0.6, roundToTenth(radius * 0.34 * stylePreset.haloRadiusWeight * (1 + positiveBias * 0.12 - negativeBias * 0.05), coreRadius + 0.6));
  const midRadius = Math.max(haloRadius + 0.8, roundToTenth(radius * 0.72 * Math.max(1, stylePreset.glowRadiusWeight * 0.94) * glowExpansionFactor, haloRadius + 0.8));
  const bloomRadius = Math.max(midRadius + 1.2, roundToTenth(radius * 1.36 * stylePreset.glowRadiusWeight * glowExpansionFactor, midRadius + 1.2));
  const highlightFuzziness = opticalStyle
    ? clampNumber(Math.round((style === "starburst" ? 8 : 10) + (100 - threshold) * 0.08), 6, 20, 10)
    : clampNumber(Math.round((18 + radius * 0.28 + fade * 0.22) * stylePreset.highlightFuzzinessWeight * highlightSpreadFactor + brightnessBias * 0.1), 12, 72, 24);
  const channelOutputClamp = clampNumber(Math.round(8 + thresholdGate * 0.18 + fade * 0.08 - brightnessBias * 0.2), 0, 86, 20);
  const sourceInputBlack = opticalStyle
    ? clampNumber(Math.round((style === "starburst" ? 112 : 104) + thresholdGate * (style === "starburst" ? 1.24 : 1.18)), 72, 238, style === "starburst" ? 150 : 140)
    : clampNumber(Math.round(42 + thresholdGate * 1.24 - brightnessBias * 0.56 + fade * 0.18 + stylePreset.highlightLowerLimitBias * 0.34), 18, 188, 78);
  const sourceInputWhite = clampNumber(Math.round(248 - Math.max(0, brightnessBias) * 0.2), 220, 255, 248);
  const sourceGamma = Number((opticalStyle
    ? clampNumber(0.72 + threshold / 100 * 0.34, 0.68, 1.18, 0.86)
    : clampNumber(0.68 + thresholdGate / 100 * 0.72 + fade / 180 - brightnessLift * 0.08, 0.48, 1.75, 0.92)).toFixed(2));
  const coreInputBlack = clampNumber(Math.round(sourceInputBlack + 16 + thresholdGate * 0.28), sourceInputBlack + 8, 226, sourceInputBlack + 20);
  const coreGammaBoost = Number(clampNumber(sourceGamma * 0.82, 0.42, 1.28, 0.76).toFixed(2));
  const sourceSaturation = clampNumber(Math.round(8 + saturation * 0.38 + stylePreset.sourceSaturationBias), -40, 72, 16);
  const finalSaturation = clampNumber(Math.round(10 + saturation * 0.78 * stylePreset.finalSaturationWeight), -60, 100, 10);
  const finalVibrance = clampNumber(Math.round(8 + saturation * 0.6 * stylePreset.finalVibranceWeight), -40, 100, 8);
  const highlightLowerLimit = clampNumber(Math.round(188 + thresholdGate * 0.34 + stylePreset.highlightLowerLimitBias - brightnessBias * 0.52), 150, 244, 202);
  const glowRadiiBase = [0.22, 0.48, 0.82, 1.18, 1.62].map((factor, index) => {
    const minRadius = [0.8, 1.4, 2.1, 2.8, 3.8][index];
    return Math.max(minRadius, roundToTenth(radius * factor * stylePreset.glowRadiusWeight * glowExpansionFactor, minRadius));
  });
  const glowOpacitiesBase = [
    Math.min(78, Math.max(20, bloomOpacityBase)),
    Math.min(68, Math.max(16, Math.round(bloomOpacityBase * (0.86 * fadeRatio)))),
    Math.min(56, Math.max(12, Math.round(bloomOpacityBase * (0.68 * fadeRatio)))),
    Math.min(44, Math.max(9, Math.round(bloomOpacityBase * (0.5 * fadeRatio)))),
    Math.min(34, Math.max(6, Math.round(bloomOpacityBase * (0.34 * fadeRatio))))
  ].map((opacity, index) => clampNumber(Math.round(opacity * stylePreset.glowOpacityWeight * glowOpacityFactor), index === 0 ? 18 : 6, 84, opacity));
  const mipCount = opticalStyle ? 1 : clampNumber(Math.round(3 + Math.min(1, radius / 120) * 3 + Math.max(0, (radius - 120) / 120)), 3, 7, 5);
  const mipScales = (opticalStyle
    ? [50]
    : [50, 25, 12.5, 6.25, 3.125, 1.5625, 0.78125]).slice(0, mipCount);
  const mipOpacityBase = [
    Math.round(bloomOpacityBase * 0.76),
    Math.round(bloomOpacityBase * 0.92),
    Math.round(bloomOpacityBase * (0.78 + radius / 120 * 0.24)),
    Math.round(bloomOpacityBase * (0.54 + radius / 120 * 0.2)),
    Math.round(bloomOpacityBase * (0.36 + radius / 120 * 0.16)),
    Math.round(bloomOpacityBase * (0.22 + radius / 120 * 0.12))
  ];
  const mipOpacities = mipOpacityBase
    .slice(0, mipCount)
    .map((opacity, index) => clampNumber(
      Math.round(opacity * stylePreset.glowOpacityWeight * glowOpacityFactor),
      opticalStyle ? 3 : (index === 0 ? 12 : 5),
      opticalStyle ? 12 : 86,
      opacity
    ));
  return {
    style,
    strength,
    radius,
    threshold,
    fade,
    saturation,
    colorEnabled,
    colorAmount,
    colorHex,
    chromaticEnabled,
    chromatic,
    brightnessBias,
    sourceSaturation,
    finalSaturation,
    finalVibrance,
    detailOpacity,
    coreOpacity,
    haloOpacity,
    coreRadius,
    haloRadius,
    midRadius,
    bloomRadius,
    glowRadii: glowRadiiBase,
    glowOpacities: glowOpacitiesBase,
    mipScales,
    mipOpacities,
    mipBlurRadius: 2,
    sourceOpacity: clampNumber(Math.round(20 + strength * 0.28 + brightnessBias * 0.12), 14, 52, 24),
    isolationExposure: Number((-(0.04 + threshold / 100 * 0.42 + strengthRatio * 0.06) + brightnessLift * 0.05).toFixed(2)),
    isolationGamma: Number((1.01 + fade / 100 * 0.22 + stylePreset.isolationGammaBias - brightnessLift * 0.05).toFixed(2)),
    coreExposure: Number((-(0.01 + threshold / 100 * 0.12) + brightnessLift * 0.03).toFixed(2)),
    coreGamma: Number((0.94 + fade / 100 * 0.08 - brightnessLift * 0.03).toFixed(2)),
    glowExposure: Number((-(0.07 + fade / 100 * 0.12) + brightnessLift * 0.04).toFixed(2)),
    glowGamma: Number((1.08 + fade / 100 * 0.18 + stylePreset.glowGammaBias - brightnessLift * 0.04).toFixed(2)),
    finalGamma: Number((1.01 + fade / 100 * 0.15 + stylePreset.finalGammaBias - brightnessLift * 0.04).toFixed(2)),
    highlightFuzziness,
    highlightLowerLimit,
    channelOutputClamp,
    sourceInputBlack,
    sourceInputWhite,
    sourceGamma,
    coreInputBlack,
    coreGammaBoost,
    layerName: String(payload.layerName || `Glow ${Math.round(strength)}%`)
  };
}

async function duplicateActiveLayer(action, layerName) {
  const result = await action.batchPlay([{
    _obj: "duplicate",
    _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
    name: layerName
  }], {});
  return Array.isArray(result) ? result[0] : null;
}

async function applyGaussianBlur(action, radius) {
  const result = await action.batchPlay([{
    _obj: "gaussianBlur",
    radius: { _unit: "pixelsUnit", _value: radius },
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  assertBatchPlaySucceeded(result, "Gaussian Blur");
  return result;
}

async function applyMedianBlur(action, radius) {
  const result = await action.batchPlay([{
    _obj: "median",
    radius: { _unit: "pixelsUnit", _value: Math.max(1, Math.round(radius)) },
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  assertBatchPlaySucceeded(result, "Median");
  return result;
}

async function applySurfaceBlur(action, radius, threshold = 15) {
  const safeRadius = Math.max(1, Math.min(100, Math.round(radius)));
  const safeThreshold = Math.max(2, Math.min(255, Math.round(threshold)));
  const result = await action.batchPlay([{
    _obj: "surfaceBlur",
    radius: { _unit: "pixelsUnit", _value: safeRadius },
    threshold: safeThreshold,
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  assertBatchPlaySucceeded(result, "Surface Blur");
  return result;
}

async function applyHighPass(action, radius) {
  const result = await action.batchPlay([{
    _obj: "highPass",
    radius: { _unit: "pixelsUnit", _value: radius },
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  assertBatchPlaySucceeded(result, "High Pass");
  return result;
}

function getDocumentCompositeChannelName(doc) {
  const raw = doc && doc.mode;
  const text = String(raw && (raw._value ?? raw.value ?? raw) || "").toLowerCase();
  if (text.includes("cmyk")) return "CMYK";
  if (text.includes("gray") || text.includes("grey")) return "black";
  if (text.includes("lab")) return "lab";
  return "RGB";
}

function isBatchPlayErrorResult(result) {
  const first = Array.isArray(result) ? result[0] : null;
  return Boolean(first && first._obj === "error" && Number(first.result) !== 0);
}

async function applyImageCalculation(action, sourceLayerName, calculation, scale, offset, invert = false, compositeChannel = "RGB") {
  const safeName = String(sourceLayerName || "").trim();
  if (!safeName) throw new Error("Apply Image 需要有效的低频图层名称。");
  const channelRef = { _ref: "channel", _enum: "channel", _value: compositeChannel };
  const layerRef = { _ref: "layer", _name: safeName };
  const baseCalc = {
    _obj: "calculation",
    calculation: { _enum: "calculationType", _value: calculation },
    scale,
    offset,
    preserveTransparency: true,
    ...(invert ? { invert: true } : {})
  };
  const candidates = [
    {
      _obj: "applyImageEvent",
      with: {
        ...baseCalc,
        to: { _ref: [channelRef, layerRef] }
      },
      _options: { dialogOptions: "dontDisplay" }
    },
    {
      _obj: "applyImageEvent",
      with: {
        ...baseCalc,
        to: [channelRef, layerRef]
      },
      _options: { dialogOptions: "dontDisplay" }
    }
  ];
  let lastError = null;
  for (const descriptor of candidates) {
    try {
      const result = await action.batchPlay([descriptor], {});
      assertBatchPlaySucceeded(result, "Apply Image");
      return result;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("Apply Image 执行失败。");
}

async function applyImageSubtract(action, sourceLayerName, scale = 2, offset = 128, compositeChannel = "RGB") {
  await applyImageCalculation(action, sourceLayerName, "subtract", scale, offset, false, compositeChannel);
}

async function applyImageAddInverted(action, sourceLayerName, scale = 2, offset = 0, compositeChannel = "RGB") {
  await applyImageCalculation(action, sourceLayerName, "add", scale, offset, true, compositeChannel);
}

async function applyFrequencySeparationByLayerBlend(action, app, document, constants, lowLayerId, highLayerId) {
  await selectLayerById(action, lowLayerId);
  await duplicateActiveLayer(action, `__PR_FS_INV_${lowLayerId}__`);
  const tempInvLowId = getActiveLayerId(app);
  if (!(tempInvLowId > 0)) {
    throw new Error("高低频高频层回退合成失败：无法复制低频层。");
  }
  try {
    const tempInvLayer = requireDocumentLayerById(document, tempInvLowId, "高频反相临时层");
    const highLayer = requireDocumentLayerById(document, highLayerId, "高频层");
    await moveLayerRelative(tempInvLayer, highLayer, constants, "PLACEBEFORE");
    await selectLayerById(action, tempInvLowId);
    const invertResult = await action.batchPlay([{
      _obj: "invert",
      _options: { dialogOptions: "dontDisplay" }
    }], {});
    assertBatchPlaySucceeded(invertResult, "Invert");
    await setActiveLayerClippingMask(action, true, tempInvLayer);
    await setActiveLayerStyle(action, 50, "normal");
    const mergeResult = await action.batchPlay([{
      _obj: "mergeLayersNew",
      _options: { dialogOptions: "dontDisplay" }
    }], {});
    assertBatchPlaySucceeded(mergeResult, "Merge Frequency Layer");
    const mergedLayerId = getActiveLayerId(app);
    return mergedLayerId > 0 ? mergedLayerId : highLayerId;
  } catch (error) {
    await deleteLayerById(action, tempInvLowId);
    throw error;
  }
}

async function applyFrequencySeparationImage(action, app, document, constants, lowLayerId, highLayerId, lowLayerDisplayName, bitDepth) {
  const compositeChannel = getDocumentCompositeChannelName(document);
  const uniqueLowName = `__PR_FS_LOW_${lowLayerId}__`;
  const useApplyImage = !(Number(bitDepth) > 16);

  if (useApplyImage) {
    await selectLayerById(action, lowLayerId);
    await renameActiveLayer(action, uniqueLowName);
    try {
      await selectLayerById(action, highLayerId);
      try {
        await selectChannel(action, compositeChannel);
      } catch (_) {}
      if (Number(bitDepth) > 8) {
        await applyImageAddInverted(action, uniqueLowName, 2, 0, compositeChannel);
        return { method: "addInverted16", highLayerId };
      }
      await applyImageSubtract(action, uniqueLowName, 2, 128, compositeChannel);
      return { method: "subtract8", highLayerId };
    } catch (_) {
      // Fall through to exact mathematical pure-layer separation below.
    } finally {
      try {
        await selectLayerById(action, lowLayerId);
        await renameActiveLayer(action, lowLayerDisplayName);
      } catch (_) {}
    }
  }

  const nextHighLayerId = await applyFrequencySeparationByLayerBlend(
    action,
    app,
    document,
    constants,
    lowLayerId,
    highLayerId
  );
  return { method: "layerBlendFallback", highLayerId: nextHighLayerId };
}

function getNormalizedLayerKind(layer) {
  const raw = layer && layer.kind;
  return String(raw && (raw._value ?? raw.value ?? raw) || "").trim().toLowerCase();
}

function isAdjustmentLayerKind(kind) {
  return [
    "brightnesscontrast",
    "levels",
    "curves",
    "exposure",
    "vibrance",
    "huesaturation",
    "colorbalance",
    "blackandwhite",
    "photofilter",
    "channelmixer",
    "colorlookup",
    "invert",
    "posterize",
    "threshold",
    "gradientmap",
    "selectivecolor"
  ].includes(String(kind || "").toLowerCase());
}

function isRasterizableLayerKind(kind) {
  return [
    "smartobject",
    "text",
    "solidcolor",
    "gradientfill",
    "patternfill",
    "vector",
    "shape",
    "threed"
  ].includes(String(kind || "").toLowerCase());
}

async function ensureLayerVisible(action, layer) {
  if (!layer || layer.visible !== false) return;
  try {
    layer.visible = true;
    return;
  } catch (_) {}
  try {
    await action.batchPlay([{
      _obj: "show",
      null: [{ _ref: "layer", _id: Number(layer.id) }],
      _options: { dialogOptions: "dontDisplay" }
    }], {});
  } catch (_) {}
}

async function createFrequencySeparationBasePixelLayer(app, document, action, constants, sourceLayerId, layerName) {
  const sourceLayer = findDocumentLayerById(document, sourceLayerId);
  const sourceKind = getNormalizedLayerKind(sourceLayer);

  if (isAdjustmentLayerKind(sourceKind)) {
    const saveOptions = constants.SaveOptions || {};
    const tempDoc = await document.duplicate("PixelRunner FreqSep Stamp Temp", true);
    try {
      const tempLayer = tempDoc && tempDoc.activeLayers && tempDoc.activeLayers[0];
      if (!tempLayer) throw new Error(pickLocaleText("无法从当前调整图层生成像素副本。", "Unable to create pixel copy from adjustment layer."));
      const imported = await tempLayer.duplicate(document);
      app.activeDocument = document;
      const importedId = Number((imported && imported.id) || getActiveLayerId(app) || 0);
      if (!(importedId > 0)) throw new Error(pickLocaleText("低频处理层创建失败。", "Failed to create low-frequency layer."));
      await selectLayerById(action, importedId);
      await renameActiveLayer(action, layerName);
      const importedLayer = findDocumentLayerById(document, importedId);
      await setActiveLayerLocked(action, false, importedLayer);
      await ensureLayerVisible(action, importedLayer);
      return importedId;
    } finally {
      try {
        await tempDoc.close(saveOptions.DONOTSAVECHANGES);
      } catch (_) {}
      try {
        app.activeDocument = document;
      } catch (_) {}
    }
  }

  await selectLayerById(action, sourceLayerId);
  await duplicateActiveLayer(action, layerName);
  let targetLayerId = getActiveLayerId(app);
  if (!(targetLayerId > 0)) {
    throw new Error(pickLocaleText("低频处理层创建失败。", "Failed to create low-frequency layer."));
  }
  let targetLayer = findDocumentLayerById(document, targetLayerId);
  await setActiveLayerLocked(action, false, targetLayer);
  await ensureLayerVisible(action, targetLayer);

  const duplicatedKind = getNormalizedLayerKind(targetLayer) || sourceKind;
  if (duplicatedKind === "group" || duplicatedKind === "layersection") {
    const merged = await action.batchPlay([{
      _obj: "mergeLayersNew",
      _options: { dialogOptions: "dontDisplay" }
    }], {});
    assertBatchPlaySucceeded(merged, "Merge Group For Frequency Separation");
    targetLayerId = getActiveLayerId(app) || targetLayerId;
    targetLayer = findDocumentLayerById(document, targetLayerId);
    await renameActiveLayer(action, layerName);
    await setActiveLayerLocked(action, false, targetLayer);
    await ensureLayerVisible(action, targetLayer);
  } else if (isRasterizableLayerKind(duplicatedKind)) {
    const rasterized = await action.batchPlay([{
      _obj: "rasterizeLayer",
      _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
      _options: { dialogOptions: "dontDisplay" }
    }], {});
    assertBatchPlaySucceeded(rasterized, "Rasterize Layer For Frequency Separation");
    targetLayerId = getActiveLayerId(app) || targetLayerId;
    targetLayer = findDocumentLayerById(document, targetLayerId);
    await setActiveLayerLocked(action, false, targetLayer);
    await ensureLayerVisible(action, targetLayer);
  }

  try {
    await selectChannel(action, getDocumentCompositeChannelName(document));
  } catch (_) {}

  return targetLayerId;
}

async function makeAdjustmentLayer(action, layerName, type) {
  await action.batchPlay([{
    _obj: "make",
    _target: [{ _ref: "adjustmentLayer" }],
    using: {
      _obj: "adjustmentLayer",
      name: layerName,
      type: { _obj: type }
    }
  }], {});
}

async function makeEmptyPixelLayer(action, layerName) {
  await action.batchPlay([{
    _obj: "make",
    _target: [{ _ref: "layer" }],
    using: {
      _obj: "layer",
      name: layerName
    }
  }], {});
}

async function fillActiveLayerWithGray(action, gray = 128) {
  const value = Math.min(255, Math.max(0, Math.round(Number(gray) || 128)));
  await action.batchPlay([{
    _obj: "fill",
    using: {
      _obj: "RGBColor",
      red: value,
      green: value,
      blue: value
    },
    opacity: { _unit: "percentUnit", _value: 100 },
    mode: { _enum: "blendMode", _value: "normal" }
  }], {});
}

async function setActiveLayerClippingMask(action, enabled = true, targetLayer = null) {
  const shouldClip = Boolean(enabled);
  if (targetLayer) {
    const alreadyClipped = Boolean(targetLayer.isClippingMask || targetLayer.grouped);
    if (alreadyClipped === shouldClip) return;
  }
  const result = await action.batchPlay([{
    _obj: shouldClip ? "groupEvent" : "ungroup",
    _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  if (isBatchPlayErrorResult(result) && targetLayer) {
    try {
      targetLayer.isClippingMask = shouldClip;
    } catch (_) {}
  }
}

async function setLayerClippingMaskById(action, layerId, enabled = true, document = null) {
  const numericLayerId = Number(layerId);
  if (!(numericLayerId > 0)) return;
  await selectLayerById(action, numericLayerId);
  const targetLayer = document ? findDocumentLayerById(document, numericLayerId) : null;
  await setActiveLayerClippingMask(action, enabled, targetLayer);
}

function toLayerArray(layers) {
  if (!layers) return [];
  if (Array.isArray(layers)) return layers;
  if (typeof layers.forEach === "function") {
    const result = [];
    layers.forEach((layer) => {
      if (layer) result.push(layer);
    });
    return result;
  }
  if (typeof layers.length === "number") {
    const result = [];
    for (let index = 0; index < layers.length; index += 1) {
      if (layers[index]) result.push(layers[index]);
    }
    return result;
  }
  try {
    return Array.from(layers).filter(Boolean);
  } catch (_) {
    return [];
  }
}

function hasAnyVisibleLayerInList(layers) {
  for (const layer of toLayerArray(layers)) {
    if (!layer || layer.visible === false) continue;
    const children = toLayerArray(layer.layers);
    if (children.length > 0) {
      if (hasAnyVisibleLayerInList(children)) return true;
      continue;
    }
    return true;
  }
  return false;
}

export function analyzeDetailTransferStack(layers, targetLayerId) {
  const numericTargetId = Number(targetLayerId || 0);
  if (!(numericTargetId > 0)) {
    return { found: false, targetLayer: null, visibleLayersAbove: [], hasVisibleBelow: false };
  }

  function walk(layerList) {
    const list = toLayerArray(layerList);
    for (let index = 0; index < list.length; index += 1) {
      const layer = list[index];
      if (!layer) continue;
      if (Number(layer.id) === numericTargetId) {
        const visibleLayersAbove = list.slice(0, index).filter((item) => item && item.visible !== false);
        const hasVisibleBelow = hasAnyVisibleLayerInList(list.slice(index + 1));
        return {
          found: true,
          targetLayer: layer,
          visibleLayersAbove,
          hasVisibleBelow
        };
      }
      if (layer.layers) {
        const nested = walk(layer.layers);
        if (nested.found) {
          const parentAbove = list.slice(0, index).filter((item) => item && item.visible !== false);
          const parentHasBelow = hasAnyVisibleLayerInList(list.slice(index + 1));
          return {
            found: true,
            targetLayer: nested.targetLayer,
            visibleLayersAbove: [...parentAbove, ...nested.visibleLayersAbove],
            hasVisibleBelow: nested.hasVisibleBelow || parentHasBelow
          };
        }
      }
    }
    return { found: false, targetLayer: null, visibleLayersAbove: [], hasVisibleBelow: false };
  }

  return walk(layers);
}

function hasUserMaskOnLayerObject(layer) {
  if (!layer || typeof layer !== "object") return false;
  if (layer.hasUserMask === true) return true;
  return false;
}

export async function detectLayerHasUserMask(action, layer, layerId) {
  if (hasUserMaskOnLayerObject(layer)) return true;
  if (!action || typeof action.batchPlay !== "function" || !(Number(layerId) > 0)) return false;
  try {
    const desc = await action.batchPlay([
      {
        _obj: "get",
        _target: [
          { _property: "hasUserMask" },
          { _ref: "layer", _id: Number(layerId) }
        ],
        _options: { dialogOptions: "dontDisplay" }
      }
    ], {});
    const first = Array.isArray(desc) ? desc[0] : null;
    return Boolean(first && first.hasUserMask === true);
  } catch (_) {
    return false;
  }
}

export async function copyUserMaskBetweenLayers(action, sourceLayerId, targetLayerId, document = null) {
  const srcId = Number(sourceLayerId);
  const dstId = Number(targetLayerId);
  if (!action || typeof action.batchPlay !== "function" || !(srcId > 0) || !(dstId > 0)) return false;
  const compositeChannel = document ? getDocumentCompositeChannelName(document) : "RGB";
  let selectionLoaded = false;
  try {
    // Avoid `_obj: "duplicate"` on a mask channel with `to: { _ref: "layer" }`,
    // which can trigger a native Photoshop crash when Blend Match + Detail Transfer run together.
    await selectLayerById(action, srcId);
    const loadRes = await action.batchPlay([
      {
        _obj: "set",
        _target: [{ _ref: "channel", _property: "selection" }],
        to: { _ref: "channel", _enum: "channel", _value: "mask" },
        _options: { dialogOptions: "dontDisplay" }
      }
    ], {});
    assertBatchPlaySucceeded(loadRes, "Load Source Mask Selection");
    selectionLoaded = true;

    await selectLayerById(action, dstId);
    const makeRes = await action.batchPlay([
      {
        _obj: "make",
        new: { _class: "channel" },
        at: { _ref: "channel", _enum: "channel", _value: "mask" },
        using: { _enum: "userMaskEnabled", _value: "revealSelection" },
        _options: { dialogOptions: "dontDisplay" }
      }
    ], {});
    assertBatchPlaySucceeded(makeRes, "Apply Copied Mask");
    return true;
  } catch (_) {
    return false;
  } finally {
    if (selectionLoaded) {
      try {
        await clearSelection(action);
      } catch (_) {}
    }
    try {
      await selectLayerById(action, dstId);
    } catch (_) {}
    try {
      await selectChannel(action, compositeChannel);
    } catch (_) {}
  }
}

function findLayerByIdInLayers(layers, layerId) {
  const targetId = Number(layerId);
  if (!(targetId > 0)) return null;
  for (const layer of toLayerArray(layers)) {
    if (Number(layer && layer.id) === targetId) return layer;
    const childLayer = findLayerByIdInLayers(layer && layer.layers, targetId);
    if (childLayer) return childLayer;
  }
  return null;
}

function findDocumentLayerById(document, layerId) {
  return findLayerByIdInLayers(document && document.layers, layerId);
}

function requireDocumentLayerById(document, layerId, label) {
  const layer = findDocumentLayerById(document, layerId);
  if (!layer) throw new Error(`${label || "图层"}不可用，无法继续创建高低频图层组。`);
  return layer;
}

function getElementPlacement(constants, key, fallback) {
  return (constants && constants.ElementPlacement && constants.ElementPlacement[key]) || fallback;
}

async function moveLayerRelative(layer, targetLayer, constants, placementKey) {
  if (!layer || typeof layer.move !== "function" || !targetLayer) {
    throw new Error("图层移动失败：Photoshop 未返回可移动的图层对象。");
  }
  const fallbackMap = {
    PLACEAFTER: "placeAfter",
    PLACEATBEGINNING: "placeAtBeginning",
    PLACEATEND: "placeAtEnd",
    PLACEBEFORE: "placeBefore",
    PLACEINSIDE: "placeInside"
  };
  await layer.move(targetLayer, getElementPlacement(constants, placementKey, fallbackMap[placementKey]));
}

async function createLayerGroupFromLayerIds(document, layerIds, groupName) {
  if (!document || typeof document.createLayerGroup !== "function") {
    throw new Error("当前 Photoshop 版本不支持通过 UXP 创建图层组。");
  }
  const layers = layerIds
    .map((layerId) => requireDocumentLayerById(document, layerId, "高低频图层"))
    .filter(Boolean);
  if (layers.length === 0) throw new Error("没有可加入高低频组的图层。");
  const groupLayer = await document.createLayerGroup({
    name: groupName,
    fromLayers: layers
  });
  if (!groupLayer || Number(groupLayer.id) <= 0 || !groupLayer.layers) {
    throw new Error("高低频磨皮图层组创建失败。");
  }
  return groupLayer;
}

async function orderFrequencySeparationLayers(document, constants, layerIds) {
  const lowLayer = requireDocumentLayerById(document, layerIds.lowLayerId, "低频处理层");
  const highLayer = requireDocumentLayerById(document, layerIds.highLayerId, "高频层");
  const colorMixLayer = layerIds.colorMixLayerId > 0
    ? requireDocumentLayerById(document, layerIds.colorMixLayerId, "颜色混合层")
    : null;
  const colorOverlayLayer = layerIds.colorOverlayLayerId > 0
    ? requireDocumentLayerById(document, layerIds.colorOverlayLayerId, "颜色覆盖层")
    : null;

  if (typeof lowLayer.sendToBack === "function") await lowLayer.sendToBack();

  let anchorLayer = lowLayer;
  for (const layer of [colorMixLayer, colorOverlayLayer, highLayer].filter(Boolean)) {
    await moveLayerRelative(layer, anchorLayer, constants, "PLACEBEFORE");
    anchorLayer = layer;
  }
}

async function setActiveLayerLocked(action, locked, targetLayer = null) {
  const enableLock = Boolean(locked);
  const result = await action.batchPlay([{
    _obj: "applyLocking",
    _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
    layerLocking: {
      _obj: "layerLocking",
      ...(enableLock ? { protectAll: true } : { protectNone: true })
    },
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  if (isBatchPlayErrorResult(result) && targetLayer) {
    try {
      targetLayer.allLocked = enableLock;
    } catch (_) {}
  }
}

async function lockActiveLayer(action, targetLayer = null) {
  await setActiveLayerLocked(action, true, targetLayer);
}

function getDocumentPixelSize(doc) {
  const width = Math.max(1, Number(doc && doc.width && (doc.width._value ?? doc.width.value ?? doc.width)) || 1);
  const height = Math.max(1, Number(doc && doc.height && (doc.height._value ?? doc.height.value ?? doc.height)) || 1);
  return { width, height };
}

function getDocumentResolutionValue(doc) {
  const raw = doc && doc.resolution;
  const parsed = Number(raw && (raw._value ?? raw.value ?? raw));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 72;
}

async function createTransparentTempDocument(app, action, name, size, resolution) {
  const width = Math.max(1, Math.floor(Number(size && size.width) || 1));
  const height = Math.max(1, Math.floor(Number(size && size.height) || 1));
  const safeResolution = Math.max(1, Number(resolution) || 72);

  if (app && app.documents && typeof app.documents.add === "function") {
    try {
      const doc = await app.documents.add({
        width,
        height,
        resolution: safeResolution,
        name,
        mode: "RGBColorMode",
        fill: "transparent"
      });
      if (doc) return doc;
    } catch (_) {}
  }

  await action.batchPlay([{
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
    }
  }], {});

  const doc = app && app.activeDocument ? app.activeDocument : null;
  if (!doc) throw new Error("无法创建辉光临时文档。");
  return doc;
}

async function duplicateDocument(app, action, docRef, name, mergeLayers = false) {
  if (docRef && typeof docRef.duplicate === "function") {
    const duplicated = await docRef.duplicate(name, mergeLayers);
    if (duplicated) return duplicated;
  }

  await ensureActiveDocumentRef(app, action, docRef, `Duplicate document ${name}`);
  await action.batchPlay([{
    _obj: "duplicate",
    _target: [{ _ref: "document", _id: Number(docRef && docRef.id) }],
    name,
    merged: Boolean(mergeLayers)
  }], {});

  const duplicated = app && app.activeDocument ? app.activeDocument : null;
  if (!duplicated) throw new Error(`无法创建辉光 mip 临时文档：${name}`);
  return duplicated;
}

async function resizeDocumentToLongEdge(action, docRef, maxEdge) {
  const limitedEdge = Math.max(256, Math.min(4096, Math.floor(Number(maxEdge) || 0)));
  if (!limitedEdge) return { scale: 1, width: getDocumentPixelSize(docRef).width, height: getDocumentPixelSize(docRef).height };

  const current = getDocumentPixelSize(docRef);
  const currentLongEdge = Math.max(current.width, current.height);
  if (currentLongEdge <= limitedEdge) {
    return { scale: 1, width: current.width, height: current.height };
  }

  const scale = limitedEdge / currentLongEdge;
  const targetWidth = Math.max(1, Math.round(current.width * scale));
  const targetHeight = Math.max(1, Math.round(current.height * scale));

  if (typeof docRef.resizeImage === "function") {
    await docRef.resizeImage(targetWidth, targetHeight);
  } else {
    await action.batchPlay([{
      _obj: "imageSize",
      _target: [{ _ref: "document", _id: Number(docRef.id) }],
      width: { _unit: "pixelsUnit", _value: targetWidth },
      height: { _unit: "pixelsUnit", _value: targetHeight },
      constrainProportions: true,
      interfaceIconFrameDimmed: { _enum: "interpolationType", _value: "automaticInterpolation" }
    }], {});
  }

  return { scale, width: targetWidth, height: targetHeight };
}

async function resizeDocumentToSize(action, docRef, width, height) {
  const targetWidth = Math.max(1, Math.round(Number(width) || 1));
  const targetHeight = Math.max(1, Math.round(Number(height) || 1));

  if (typeof docRef.resizeImage === "function") {
    await docRef.resizeImage(targetWidth, targetHeight);
  } else {
    await action.batchPlay([{
      _obj: "imageSize",
      _target: [{ _ref: "document", _id: Number(docRef.id) }],
      width: { _unit: "pixelsUnit", _value: targetWidth },
      height: { _unit: "pixelsUnit", _value: targetHeight },
      constrainProportions: false,
      interfaceIconFrameDimmed: { _enum: "interpolationType", _value: "automaticInterpolation" }
    }], {});
  }

  return { width: targetWidth, height: targetHeight };
}

function getDocumentBitDepth(doc) {
  const raw = doc && doc.bitsPerChannel;
  const numeric = Number(raw && (raw._value ?? raw.value ?? raw));
  if (Number.isFinite(numeric) && numeric > 0) return numeric;
  const text = String(raw && (raw._value ?? raw.value ?? raw) || "").toLowerCase();
  if (text.includes("thirty") || text.includes("32")) return 32;
  if (text.includes("sixteen") || text.includes("16")) return 16;
  if (text.includes("eight") || text.includes("8")) return 8;
  return 0;
}

async function normalizeWorkingDocumentBitDepth(action, docRef) {
  const bitDepth = getDocumentBitDepth(docRef);
  if (!bitDepth || bitDepth <= 16) return bitDepth || 0;
  await action.batchPlay([{
    _obj: "convertMode",
    depth: 16,
    merge: false
  }], {});
  return 16;
}

async function applyExposureIsolation(action, exposure, gammaCorrection) {
  await action.batchPlay([{
    _obj: "exposure",
    presetKind: {
      _enum: "presetKindType",
      _value: "presetKindCustom"
    },
    exposure,
    offset: 0,
    gammaCorrection
  }], {});
}

async function applyHueSaturation(action, saturation) {
  await action.batchPlay([{
    _obj: "hueSaturation",
    presetKind: {
      _enum: "presetKindType",
      _value: "presetKindCustom"
    },
    colorize: false,
    adjustment: [{
      _obj: "hueSatAdjustmentV2",
      hue: 0,
      saturation,
      lightness: 0
    }]
  }], {});
}

async function applyVibrance(action, vibrance, saturation) {
  await action.batchPlay([{
    _obj: "vibrance",
    vibrance,
    saturation
  }], {});
}

async function applyLevelsOutput(action, outputMax) {
  await action.batchPlay([{
    _obj: "levels",
    presetKind: {
      _enum: "presetKindType",
      _value: "presetKindCustom"
    },
    adjustment: [{
      _obj: "levelsAdjustment",
      channel: {
        _ref: "channel",
        _enum: "ordinal",
        _value: "targetEnum"
      },
      output: [0, outputMax]
    }]
  }], {});
}

async function applyCompositeLevels(action, inputBlack, inputWhite, gamma = 1, outputBlack = 0, outputWhite = 255) {
  await action.batchPlay([{
    _obj: "levels",
    presetKind: {
      _enum: "presetKindType",
      _value: "presetKindCustom"
    },
    adjustment: [{
      _obj: "levelsAdjustment",
      channel: {
        _ref: "channel",
        _enum: "channel",
        _value: "composite"
      },
      input: [inputBlack, inputWhite],
      gamma,
      output: [outputBlack, outputWhite]
    }]
  }], {});
}

async function applyBlackAndWhite(action) {
  await action.batchPlay([{
    _obj: "blackAndWhite",
    presetKind: {
      _enum: "presetKindType",
      _value: "presetKindDefault"
    },
    red: 40,
    yellow: 60,
    grain: 40,
    cyan: 60,
    blue: 20,
    magenta: 80,
    useTint: false
  }], {});
}

async function setActiveLayerStyle(action, opacity, blendModeValue) {
  await action.batchPlay([{
    _obj: "set",
    _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
    to: {
      _obj: "layer",
      opacity: { _unit: "percentUnit", _value: opacity },
      mode: { _enum: "blendMode", _value: blendModeValue }
    }
  }], {});
}

async function renameActiveLayer(action, layerName) {
  await action.batchPlay([{
    _obj: "set",
    _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
    to: {
      _obj: "layer",
      name: layerName
    }
  }], {});
}

async function mergeActiveLayerDown(action) {
  await action.batchPlay([{
    _obj: "mergeLayersNew"
  }], {});
}

async function selectRelativeLayer(action, ordinal) {
  await action.batchPlay([{
    _obj: "select",
    _target: [{ _ref: "layer", _enum: "ordinal", _value: ordinal }],
    makeVisible: false
  }], {});
}

async function selectLayerByName(action, layerName) {
  await action.batchPlay([{
    _obj: "select",
    _target: [{ _ref: "layer", _name: layerName }],
    makeVisible: false
  }], {});
}

async function selectLayerById(action, layerId) {
  await action.batchPlay([{
    _obj: "select",
    _target: [{ _ref: "layer", _id: layerId }],
    makeVisible: false
  }], {});
}

async function activateDocumentByRef(app, action, docRef) {
  const documentId = Number(docRef && docRef.id);
  if (documentId > 0) {
    try {
      return await activateDocument(app, action, documentId);
    } catch (_) {}
  }
  if (docRef) {
    try {
      app.activeDocument = docRef;
    } catch (_) {}
  }
  return app && app.activeDocument ? app.activeDocument : null;
}

function getDocumentRefId(docRef) {
  const documentId = Number(docRef && docRef.id);
  return Number.isFinite(documentId) && documentId > 0 ? documentId : 0;
}

function getActiveDocumentId(app) {
  return getDocumentRefId(app && app.activeDocument);
}

function getDocumentRefName(docRef) {
  return String((docRef && (docRef.title || docRef.name)) || "Untitled");
}

async function ensureActiveDocumentRef(app, action, docRef, label) {
  const expectedId = getDocumentRefId(docRef);
  if (!(expectedId > 0)) {
    throw new Error(`${label}: target document is unavailable.`);
  }

  await activateDocumentByRef(app, action, docRef);
  const activeId = getActiveDocumentId(app);
  if (activeId !== expectedId) {
    throw new Error(`${label}: Photoshop active document drifted from "${getDocumentRefName(docRef)}" (#${expectedId}) to #${activeId || "none"}.`);
  }

  return app && app.activeDocument ? app.activeDocument : null;
}

async function runOnDocument(app, action, docRef, label, operation) {
  const expectedId = getDocumentRefId(docRef);
  await ensureActiveDocumentRef(app, action, docRef, label);
  const result = await operation();
  const activeId = getActiveDocumentId(app);
  if (activeId !== expectedId) {
    throw new Error(`${label}: Photoshop active document changed unexpectedly after the operation.`);
  }
  return result;
}

async function deleteActiveLayer(action) {
  await action.batchPlay([{
    _obj: "delete",
    _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }]
  }], {});
}

async function deleteLayerByName(action, layerName) {
  try {
    await selectLayerByName(action, layerName);
    await deleteActiveLayer(action);
  } catch (_) {}
}

async function deleteLayerById(action, layerId) {
  try {
    await action.batchPlay([{
      _obj: "delete",
      _target: [{ _ref: "layer", _id: layerId }]
    }], {});
  } catch (_) {}
}

function parseLayerBounds(bounds) {
  if (!bounds || typeof bounds !== "object") return null;
  const left = Number(bounds.left && (bounds.left._value ?? bounds.left.value ?? bounds.left));
  const top = Number(bounds.top && (bounds.top._value ?? bounds.top.value ?? bounds.top));
  const right = Number(bounds.right && (bounds.right._value ?? bounds.right.value ?? bounds.right));
  const bottom = Number(bounds.bottom && (bounds.bottom._value ?? bounds.bottom.value ?? bounds.bottom));
  if (![left, top, right, bottom].every(Number.isFinite)) return null;
  return { left, top, right, bottom };
}

function getBoundsCenter(bounds) {
  return {
    x: (Number(bounds.left) + Number(bounds.right)) / 2,
    y: (Number(bounds.top) + Number(bounds.bottom)) / 2
  };
}

async function transformLayerScale(action, layerId, scaleXPercent, scaleYPercent) {
  await action.batchPlay([{
    _obj: "transform",
    _target: [{ _ref: "layer", _id: layerId }],
    freeTransformCenterState: { _enum: "quadCenterState", _value: "QCSAverage" },
    width: { _unit: "percentUnit", _value: scaleXPercent },
    height: { _unit: "percentUnit", _value: scaleYPercent },
    linked: false
  }], {});
}

async function transformLayerOffset(action, layerId, dx, dy) {
  await action.batchPlay([{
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

async function clearSelection(action) {
  await action.batchPlay([{
    _obj: "set",
    _target: [{ _ref: "channel", _property: "selection" }],
    to: { _enum: "ordinal", _value: "none" }
  }], {});
}

async function selectChannel(action, channel) {
  await action.batchPlay([{
    _obj: "select",
    _target: [{ _ref: "channel", _enum: "channel", _value: channel }]
  }], {});
}

async function selectHighlights(action, config) {
  await action.batchPlay([{
    _obj: "colorRange",
    colors: {
      _enum: "colors",
      _value: "highlights"
    },
    highlightsFuzziness: config.highlightFuzziness,
    highlightsLowerLimit: config.highlightLowerLimit,
    invert: false,
    colorModel: 0
  }], {});
}

async function copySelectionToLayer(action) {
  await action.batchPlay([{
    _obj: "copyToLayer"
  }], {});
}

async function applyMaskFromSelection(action) {
  await action.batchPlay([{
    _obj: "make",
    new: { _class: "channel" },
    at: { _ref: "channel", _enum: "channel", _value: "mask" },
    using: { _enum: "userMaskEnabled", _value: "revealSelection" }
  }], {});
}

async function mergeVisibleLayers(action) {
  await action.batchPlay([{
    _obj: "mergeVisible"
  }], {});
}

function getActiveLayerId(app) {
  const activeLayer = app && app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
  const layerId = Number(activeLayer && activeLayer.id);
  return Number.isFinite(layerId) && layerId > 0 ? layerId : 0;
}

function getActiveLayerName(app) {
  const activeLayer = app && app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
  return String((activeLayer && activeLayer.name) || "").trim();
}

function isGeneratedGlowLayerName(layerName) {
  const name = String(layerName || "").trim().toLowerCase();
  return name === "pixelrunner glow preview" || /^glow(\s|$)/.test(name);
}

async function selectGlowSourceLayer(app, action) {
  let guard = 0;
  while (isGeneratedGlowLayerName(getActiveLayerName(app)) && guard < 30) {
    try {
      await selectRelativeLayer(action, "backwardEnum");
    } catch (_) {
      break;
    }
    guard += 1;
  }
  if (isGeneratedGlowLayerName(getActiveLayerName(app))) {
    throw new Error("当前选中的是辉光结果层，未找到可用的源图层。请先选中原图层再应用辉光。");
  }
  return getActiveLayerId(app);
}

function resetGlowPreviewSessionState() {
  glowPreviewSession.documentId = 0;
  glowPreviewSession.previewLayerId = 0;
  glowPreviewSession.sourceLayerId = 0;
}

async function clearGlowPreviewLayer(app, action, fallbackDocument = null) {
  const targetDocumentId = Number(glowPreviewSession.documentId) || Number(fallbackDocument && fallbackDocument.id) || 0;
  const originalDocument = app && app.activeDocument ? app.activeDocument : null;

  try {
    if (targetDocumentId > 0) {
      await activateDocument(app, action, targetDocumentId);
    } else if (fallbackDocument) {
      app.activeDocument = fallbackDocument;
    }

    if (glowPreviewSession.previewLayerId > 0) {
      try {
        await selectLayerById(action, glowPreviewSession.previewLayerId);
        if (getActiveLayerName(app) === GLOW_PREVIEW_LAYER_NAME) {
          await deleteLayerById(action, glowPreviewSession.previewLayerId);
        }
      } catch (_) {
        await deleteLayerByName(action, GLOW_PREVIEW_LAYER_NAME);
      }
    } else {
      await deleteLayerByName(action, GLOW_PREVIEW_LAYER_NAME);
    }
  } finally {
    if (originalDocument) {
      try {
        app.activeDocument = originalDocument;
      } catch (_) {}
    }
  }

  glowPreviewSession.previewLayerId = 0;
}

function createScaledGlowConfig(config, scale) {
  const safeScale = Math.max(0.05, Math.min(1, Number(scale) || 1));
  if (safeScale >= 0.999) return config;
  return {
    ...config,
    coreRadius: Math.max(0.5, roundToTenth(config.coreRadius * safeScale, 0.5)),
    haloRadius: Math.max(0.8, roundToTenth(config.haloRadius * safeScale, 0.8)),
    midRadius: Math.max(0.8, roundToTenth(config.midRadius * safeScale, 0.8)),
    bloomRadius: Math.max(1.2, roundToTenth(config.bloomRadius * safeScale, 1.2)),
    glowRadii: (Array.isArray(config.glowRadii) ? config.glowRadii : []).map((radius) => Math.max(0.5, roundToTenth(radius * safeScale, 0.5))),
    mipBlurRadius: Math.max(0.8, roundToTenth((config.mipBlurRadius || 2) * safeScale, 0.8))
  };
}

function pickGlowPreviewSamples(values, sampleCount) {
  const list = Array.isArray(values) ? values.filter((value) => Number.isFinite(Number(value))) : [];
  if (!list.length) return [];

  const safeCount = Math.max(1, Math.min(list.length, Math.floor(Number(sampleCount) || 0)));
  if (safeCount >= list.length) return list.slice();

  const indexes = new Set();
  for (let index = 0; index < safeCount; index += 1) {
    const ratio = safeCount === 1 ? 0 : index / (safeCount - 1);
    indexes.add(Math.round(ratio * (list.length - 1)));
  }

  return Array.from(indexes)
    .sort((left, right) => left - right)
    .map((index) => list[index]);
}

function getGlowPreviewProfile(config) {
  const radius = Number(config && config.radius) || 0;
  const strength = Number(config && config.strength) || 0;
  const threshold = Number(config && config.threshold) || 0;
  const brightnessBias = Number(config && config.brightnessBias) || 0;
  const style = normalizeGlowStyle(config && config.style);

  let maxEdge = GLOW_PREVIEW_MAX_EDGE;
  let sampleCount = 3;
  let radiusCaps = [18, 40, 70];
  let opacityBoost = 1.04;
  let channelOutputClampOffset = -4;
  let finalSaturationMin = -70;
  let finalSaturationMax = 88;
  let finalVibranceMin = -40;
  let finalVibranceMax = 76;

  if (radius >= 70) {
    maxEdge = 1160;
    radiusCaps = [16, 34, 58];
    finalSaturationMax = 84;
    finalVibranceMax = 70;
  }

  if (radius >= 92 || strength >= 76) {
    maxEdge = 1080;
    sampleCount = 2;
    radiusCaps = [15, 28];
    opacityBoost = 1.08;
    channelOutputClampOffset = -6;
    finalSaturationMax = 80;
    finalVibranceMax = 64;
  }

  if (style === "dreamy") {
    maxEdge -= 80;
    opacityBoost += 0.02;
    channelOutputClampOffset -= 1;
    finalSaturationMax -= 4;
    finalVibranceMax -= 4;
  } else if (style === "soft") {
    maxEdge -= 20;
    finalSaturationMax -= 2;
  }

  if (threshold >= 88) {
    opacityBoost += 0.02;
    finalSaturationMin = -64;
  }

  if (brightnessBias >= 28) {
    maxEdge -= 40;
    opacityBoost += 0.03;
    channelOutputClampOffset -= 3;
    finalSaturationMax -= 2;
    finalVibranceMax -= 2;
  } else if (brightnessBias <= -24) {
    opacityBoost -= 0.02;
    finalSaturationMax += 2;
    finalVibranceMax += 2;
  }

  return {
    maxEdge: Math.max(1280, Math.min(GLOW_PREVIEW_MAX_EDGE, maxEdge)),
    sampleCount,
    radiusCaps,
    opacityBoost,
    channelOutputClampOffset,
    finalSaturationMin,
    finalSaturationMax,
    finalVibranceMin,
    finalVibranceMax
  };
}

function createPreviewGlowConfig(config, previewProfile = getGlowPreviewProfile(config)) {
  const sampledRadii = pickGlowPreviewSamples(config.glowRadii, previewProfile.sampleCount);
  const sampledOpacities = pickGlowPreviewSamples(config.glowOpacities, previewProfile.sampleCount);

  return {
    ...config,
    detailOpacity: clampNumber(config.detailOpacity + 2, 10, 48, config.detailOpacity),
    coreOpacity: clampNumber(config.coreOpacity + 2, 16, 84, config.coreOpacity),
    haloOpacity: clampNumber(config.haloOpacity + 1, 14, 84, config.haloOpacity),
    coreRadius: clampNumber(config.coreRadius, 0.5, 18, config.coreRadius),
    haloRadius: clampNumber(config.haloRadius, 0.8, 36, config.haloRadius),
    glowRadii: (sampledRadii.length ? sampledRadii : config.glowRadii).map((radius, index) => {
      const maxRadius = previewProfile.radiusCaps[index] || previewProfile.radiusCaps[previewProfile.radiusCaps.length - 1] || 72;
      return clampNumber(radius, 0.5, maxRadius, radius);
    }),
    glowOpacities: sampledOpacities.map((opacity, index, list) => {
      const boost = index === list.length - 1 ? previewProfile.opacityBoost + 0.04 : previewProfile.opacityBoost;
      return clampNumber(Math.round(opacity * boost), 8, 84, opacity);
    }),
    mipScales: (Array.isArray(config.mipScales) ? config.mipScales : [50, 25, 12.5]).slice(0, Math.max(2, previewProfile.sampleCount + 1)),
    mipOpacities: (Array.isArray(config.mipOpacities) ? config.mipOpacities : sampledOpacities).slice(0, Math.max(2, previewProfile.sampleCount + 1)).map((opacity, index, list) => {
      const boost = index === list.length - 1 ? previewProfile.opacityBoost + 0.04 : previewProfile.opacityBoost;
      return clampNumber(Math.round(opacity * boost), 8, 84, opacity);
    }),
    mipBlurRadius: clampNumber(config.mipBlurRadius || 2, 0.8, 2.4, 2),
    channelOutputClamp: clampNumber(
      config.channelOutputClamp + previewProfile.channelOutputClampOffset,
      0,
      120,
      config.channelOutputClamp
    ),
    finalSaturation: clampNumber(
      config.finalSaturation,
      previewProfile.finalSaturationMin,
      previewProfile.finalSaturationMax,
      config.finalSaturation
    ),
    finalVibrance: clampNumber(
      config.finalVibrance,
      previewProfile.finalVibranceMin,
      previewProfile.finalVibranceMax,
      config.finalVibrance
    )
  };
}

function getGlowPreviewMaxEdge(config) {
  return getGlowPreviewProfile(config).maxEdge;
}

async function fitImportedLayerToDocument(app, action, layerId, targetWidth, targetHeight) {
  if (!(layerId > 0) || !(targetWidth > 0) || !(targetHeight > 0)) return;
  const activeLayer = app && app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
  const bounds = parseLayerBounds(activeLayer && activeLayer.bounds);
  if (!bounds) return;

  const currentWidth = Math.max(1, Number(bounds.right) - Number(bounds.left));
  const currentHeight = Math.max(1, Number(bounds.bottom) - Number(bounds.top));
  const scaleX = targetWidth / currentWidth;
  const scaleY = targetHeight / currentHeight;

  if (Math.abs(scaleX - 1) > 0.001 || Math.abs(scaleY - 1) > 0.001) {
    await transformLayerScale(action, layerId, scaleX * 100, scaleY * 100);
  }

  const nextLayer = app && app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
  const nextBounds = parseLayerBounds(nextLayer && nextLayer.bounds);
  if (!nextBounds) return;

  const currentCenter = getBoundsCenter(nextBounds);
  const targetCenter = { x: targetWidth / 2, y: targetHeight / 2 };
  const dx = targetCenter.x - currentCenter.x;
  const dy = targetCenter.y - currentCenter.y;
  if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
    await transformLayerOffset(action, layerId, dx, dy);
  }
}

async function buildGlowMipLayerFromDocument(app, action, sourceDoc, targetDoc, config, mipIndex, scalePercent, opacity, saveOptions) {
  const sourceSize = getDocumentPixelSize(sourceDoc);
  const safeScale = Math.max(1, Math.min(50, Number(scalePercent) || 50)) / 100;
  const mipWidth = Math.max(1, Math.round(sourceSize.width * safeScale));
  const mipHeight = Math.max(1, Math.round(sourceSize.height * safeScale));
  const mipDoc = await duplicateDocument(app, action, sourceDoc, `${config.layerName} Mip ${mipIndex + 1} Temp`, true);

  try {
    await ensureActiveDocumentRef(app, action, mipDoc, `Prepare glow mip ${mipIndex + 1}`);
    await resizeDocumentToSize(action, mipDoc, mipWidth, mipHeight);
    await applyGaussianBlur(action, config.mipBlurRadius || 2);
    await resizeDocumentToSize(action, mipDoc, sourceSize.width, sourceSize.height);
    await applyExposureIsolation(action, -0.02, 1.04);

    const mipLayer = mipDoc && mipDoc.activeLayers && mipDoc.activeLayers[0];
    if (!mipLayer) throw new Error(`Glow mip ${mipIndex + 1} layer was not created.`);

    const importedLayer = await mipLayer.duplicate(targetDoc);
    await ensureActiveDocumentRef(app, action, targetDoc, `Import glow mip ${mipIndex + 1}`);
    const importedLayerId = Number((importedLayer && importedLayer.id) || getActiveLayerId(app) || 0);
    if (importedLayerId > 0) {
      await selectLayerById(action, importedLayerId);
    }
    await renameActiveLayer(action, `${config.layerName} Mip ${mipIndex + 1}`);
    await setActiveLayerStyle(action, opacity, "screen");
    return importedLayerId;
  } finally {
    try {
      await mipDoc.close(saveOptions.DONOTSAVECHANGES);
    } catch (_) {}
    try {
      await activateDocumentByRef(app, action, targetDoc);
    } catch (_) {}
  }
}

async function createGlowLayerFromDocument(config, app, document, action, saveOptions = {}, options = {}) {
  const originalDocument = document;
  const sourceName = `${config.layerName} Source`;
  const detailName = `${config.layerName} Detail`;
  const previewMaxEdge = Math.max(0, Math.floor(Number(options.previewMaxEdge) || 0));
  const sourceSize = getDocumentPixelSize(document);
  const sourceResolution = getDocumentResolutionValue(document);
  const sourceLayerId = Number(options.sourceLayerId) || 0;
  let tempDoc = null;
  let mipSourceDoc = null;
  let importedLayer = null;

  try {
    const originalOp = (label, operation) => runOnDocument(app, action, originalDocument, label, operation);
    let sourceLayer = null;

    await originalOp("Prepare glow source layer", async () => {
    if (sourceLayerId > 0) {
      await selectLayerById(action, sourceLayerId);
    }
    sourceLayer = app && app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
    if (!sourceLayer || isGeneratedGlowLayerName(sourceLayer.name)) {
      throw new Error("Glow source layer is unavailable. Select a non-Glow source layer before applying glow.");
    }
    });
    tempDoc = await createTransparentTempDocument(
      app,
      action,
      `${config.layerName} Temp`,
      sourceSize,
      sourceResolution
    );
    const tempOp = (label, operation) => runOnDocument(app, action, tempDoc, label, operation);
    await ensureActiveDocumentRef(app, action, originalDocument, "Copy glow source layer to temp document");
    const duplicatedSourceLayer = await (async () => {
      if (sourceLayerId > 0) {
        await selectLayerById(action, sourceLayerId);
      }
      sourceLayer = app && app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
      if (!sourceLayer || isGeneratedGlowLayerName(sourceLayer.name)) {
        throw new Error("Glow source layer is unavailable. Select a non-Glow source layer before applying glow.");
      }
      return sourceLayer.duplicate(tempDoc);
    })();
    const duplicatedSourceLayerId = Number(duplicatedSourceLayer && duplicatedSourceLayer.id) || 0;
    await tempOp("Select duplicated glow source layer", async () => {
      if (duplicatedSourceLayerId > 0) {
        await selectLayerById(action, duplicatedSourceLayerId);
      }
      const activeTempLayer = app && app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
      if (!activeTempLayer || isGeneratedGlowLayerName(activeTempLayer.name)) {
        throw new Error("Glow source layer was not copied into the temporary document.");
      }
    });

    await tempOp("Normalize glow temp document bit depth", () => normalizeWorkingDocumentBitDepth(action, tempDoc));
    const resizeInfo = previewMaxEdge > 0
      ? await tempOp("Resize glow temp document", () => resizeDocumentToLongEdge(action, tempDoc, previewMaxEdge))
      : { scale: 1, width: sourceSize.width, height: sourceSize.height };
    let workingConfig = createScaledGlowConfig(config, Number(resizeInfo.scale) || 1);
    if (previewMaxEdge > 0) {
      workingConfig = createPreviewGlowConfig(workingConfig, getGlowPreviewProfile(config));
    }
    await tempOp("Build glow source mask", async () => {
      await renameActiveLayer(action, sourceName);
      await applyCompositeLevels(
        action,
        workingConfig.sourceInputBlack,
        workingConfig.sourceInputWhite,
        workingConfig.sourceGamma,
        0,
        255
      );
    });

    if (workingConfig.sourceSaturation !== 0) {
      await tempOp("Adjust glow source saturation", () => applyHueSaturation(action, workingConfig.sourceSaturation));
    }
    if (Math.abs(workingConfig.isolationExposure) > 0.01 || Math.abs(workingConfig.isolationGamma - 1) > 0.01) {
      await tempOp("Adjust glow source exposure", () => applyExposureIsolation(action, workingConfig.isolationExposure, workingConfig.isolationGamma));
    }
    await tempOp("Prepare glow detail layer", async () => {
      await renameActiveLayer(action, detailName);
      await setActiveLayerStyle(action, workingConfig.detailOpacity, "screen");
    });

    mipSourceDoc = await duplicateDocument(app, action, tempDoc, `${config.layerName} Mip Source`, true);
    await ensureActiveDocumentRef(app, action, mipSourceDoc, "Prepare glow mip source");

    const mipScales = Array.isArray(workingConfig.mipScales) && workingConfig.mipScales.length
      ? workingConfig.mipScales
      : [50, 25, 12.5, 6.25, 3.125];
    const mipOpacities = Array.isArray(workingConfig.mipOpacities) && workingConfig.mipOpacities.length
      ? workingConfig.mipOpacities
      : workingConfig.glowOpacities;

    for (let index = 0; index < mipScales.length; index += 1) {
      await tempOp(`Build Unity bloom mip ${index + 1}`, async () => {
        const scalePercent = clampNumber(mipScales[index], 1, 50, 50);
        const opacity = clampNumber(mipOpacities[index], 5, 86, 24);
        await buildGlowMipLayerFromDocument(
          app,
          action,
          mipSourceDoc,
          tempDoc,
          workingConfig,
          index,
          scalePercent,
          opacity,
          saveOptions
        );
      });
    }

    await tempOp("Merge glow temp layers", async () => {
    await mergeVisibleLayers(action);
    await renameActiveLayer(action, config.layerName);
    });

    await tempOp("Finalize glow temp layer tone", async () => {
    await applyExposureIsolation(action, 0, workingConfig.finalGamma);
    const outputMax = Math.max(96, 255 - workingConfig.channelOutputClamp);
    await selectChannel(action, "red");
    await applyLevelsOutput(action, outputMax);
    await selectChannel(action, "grain");
    await applyLevelsOutput(action, outputMax);
    await selectChannel(action, "blue");
    await applyLevelsOutput(action, outputMax);
    await selectChannel(action, "RGB");
    });
    if (workingConfig.finalVibrance !== 0 || workingConfig.finalSaturation !== 0) {
      await tempOp("Finalize glow temp layer color", () => applyVibrance(action, workingConfig.finalVibrance, workingConfig.finalSaturation));
    }
    await tempOp("Finalize glow temp layer style", () => setActiveLayerStyle(action, 100, "screen"));

    const tempResultLayer = tempDoc && tempDoc.activeLayers && tempDoc.activeLayers[0];
    if (!tempResultLayer) {
      throw new Error("Glow result layer was not created.");
    }

    await ensureActiveDocumentRef(app, action, tempDoc, "Copy glow result layer back");
    importedLayer = await tempResultLayer.duplicate(originalDocument);
    await ensureActiveDocumentRef(app, action, originalDocument, "Select imported glow result layer");
    const importedLayerId = Number((importedLayer && importedLayer.id) || getActiveLayerId(app) || 0);
    await originalOp("Finalize imported glow result layer", async () => {
      if (importedLayerId > 0) {
        await selectLayerById(action, importedLayerId);
      }
      await renameActiveLayer(action, config.layerName);
      await setActiveLayerStyle(action, 100, "screen");
      if (previewMaxEdge > 0) {
        await fitImportedLayerToDocument(app, action, importedLayerId, sourceSize.width, sourceSize.height);
      }
    });
  } finally {
    try {
      await activateDocumentByRef(app, action, originalDocument);
    } catch (_) {}
    if (mipSourceDoc) {
      try {
        await mipSourceDoc.close(saveOptions.DONOTSAVECHANGES);
      } catch (_) {}
    }
    if (tempDoc) {
      try {
        await tempDoc.close(saveOptions.DONOTSAVECHANGES);
      } catch (_) {}
    }
  }

  return importedLayer;
}

async function runDialogToolAction(actionName, payload, core, action, app) {
  if (actionName === "gaussianBlur") {
    const radius = clampNumber(payload.radius, 0.1, 250, 5);
    await runDialogCommandWithFallback(core, action, {
      label: "Gaussian Blur",
      menuKey: "gaussianBlur",
      descriptor: { _obj: "gaussianBlur", radius: { _unit: "pixelsUnit", _value: radius } },
      commandName: "Gaussian Blur"
    });
    return buildToolCommandResponse(actionName, app, "Opened Gaussian Blur dialog.");
  }

  if (actionName === "sharpen") {
    await runDialogCommandWithFallback(core, action, {
      label: "Smart Sharpen",
      menuKey: "smartSharpen",
      descriptor: { _obj: "smartSharpen" },
      commandName: "Smart Sharpen"
    });
    return buildToolCommandResponse(actionName, app, "Opened Smart Sharpen dialog.");
  }

  if (actionName === "highPass") {
    const radius = clampNumber(payload.radius, 0.1, 250, 2);
    await runDialogCommandWithFallback(core, action, {
      label: "High Pass",
      menuKey: "highPass",
      descriptor: { _obj: "highPass", radius: { _unit: "pixelsUnit", _value: radius } },
      commandName: "High Pass"
    });
    return buildToolCommandResponse(actionName, app, "Opened High Pass dialog.");
  }

  return null;
}

async function runSelectionBasedToolAction(actionName, core, action, app, document) {
  if (actionName === "contentAwareFill") {
    if (!ensureSelectionExists(document)) {
      throw new Error("Please create a selection before running Content-Aware Fill.");
    }

    try {
      await runMenuCommandByKey(core, "contentAwareFill", "Content-Aware Fill");
    } catch (error) {
      const message = error && error.message ? String(error.message) : String(error || "");
      throw new Error(`Content-Aware Fill failed: ${message}`);
    }

    return buildToolCommandResponse(actionName, app, "Opened Content-Aware Fill.");
  }

  if (actionName !== "selectAndMask") return null;

  let menuError = null;
  try {
    await runMenuCommandByKey(core, "selectAndMask", "Select and Mask");
    return buildToolCommandResponse(actionName, app, "Opened Select and Mask.");
  } catch (error) {
    menuError = error;
  }

  const menuMessage = menuError && menuError.message ? String(menuError.message) : String(menuError || "");
  if (menuMessage.toLowerCase().includes("disabled")) {
    throw new Error(`Select and Mask failed: ${menuMessage}`);
  }

  let actionError = null;
  try {
    await core.executeAsModal(async () => {
      await runSingleCommandWithDialog(action, { _obj: "selectAndMask" }, "Select and Mask");
    }, { commandName: "Select and Mask", interactive: true });
    return buildToolCommandResponse(actionName, app, "Opened Select and Mask.");
  } catch (primaryActionError) {
    actionError = primaryActionError;
  }

  try {
    await core.executeAsModal(async () => {
      await runSingleCommandWithDialog(action, { _obj: "refineSelectionEdge" }, "Select and Mask");
    }, { commandName: "Select and Mask", interactive: true });
    return buildToolCommandResponse(actionName, app, "Opened Select and Mask.");
  } catch (fallbackError) {
    const actionMessage = actionError && actionError.message ? String(actionError.message) : String(actionError || "");
    const fallbackMessage = fallbackError && fallbackError.message ? String(fallbackError.message) : String(fallbackError || "");
    throw new Error(`Select and Mask failed. Menu: ${menuMessage}; Action(selectAndMask): ${actionMessage}; Action(refineSelectionEdge): ${fallbackMessage}`);
  }
}

const SATURATION_OBSERVER_COLOR_RANGES = [
  ["reds", -100],
  ["yellows", -100],
  ["greens", -100],
  ["cyans", -100],
  ["blues", -100],
  ["magentas", -100],
  ["whites", 100],
  ["neutrals", 100],
  ["blacks", 100]
];

function buildSelectiveColorSaturationPayload() {
  const colorCorrection = SATURATION_OBSERVER_COLOR_RANGES.map(([color, black]) => ({
    // Photoshop's Selective Color ActionDescriptor (SlcC) stores each range
    // under the `colorCorrection` list (ClrC), keyed by plural `colors` (Clrs),
    // with CMYK slider values encoded as `percentUnit` (#Prc).
    _obj: "colorCorrection",
    colors: { _enum: "colors", _value: color },
    cyan: { _unit: "percentUnit", _value: 0 },
    magenta: { _unit: "percentUnit", _value: 0 },
    yellow: { _unit: "percentUnit", _value: 0 },
    black: { _unit: "percentUnit", _value: black }
  }));
  return {
    _obj: "selectiveColor",
    presetKind: { _enum: "presetKindType", _value: "presetKindCustom" },
    method: { _enum: "correctionMethod", _value: "absolute" },
    colorCorrection
  };
}

function readDescriptorUnitNumber(value) {
  if (value && typeof value === "object") {
    const nested = value._value ?? value.value;
    return Number.isFinite(Number(nested)) ? Number(nested) : NaN;
  }
  return Number.isFinite(Number(value)) ? Number(value) : NaN;
}

function verifySelectiveColorSaturationDescriptor(layerDescriptor) {
  const expectedCount = SATURATION_OBSERVER_COLOR_RANGES.length;
  const adjustments = layerDescriptor && Array.isArray(layerDescriptor.adjustment)
    ? layerDescriptor.adjustment
    : null;
  if (!adjustments || adjustments.length === 0) {
    return { hasReadback: false, verified: false, method: "", matchedCount: 0, expectedCount };
  }
  const selective = adjustments[0] || {};
  const method = String((selective.method && (selective.method._value ?? selective.method.value)) || selective.method || "");
  const list = Array.isArray(selective.colorCorrection) ? selective.colorCorrection : [];
  const byColor = new Map();
  for (const item of list) {
    const colorKey = String((item && item.colors && (item.colors._value ?? item.colors.value)) || "");
    if (!colorKey) continue;
    byColor.set(colorKey, readDescriptorUnitNumber(item.black));
  }
  let matchedCount = 0;
  for (const [color, expectedBlack] of SATURATION_OBSERVER_COLOR_RANGES) {
    const actualBlack = byColor.get(color);
    if (Number.isFinite(actualBlack) && Math.round(actualBlack) === expectedBlack) {
      matchedCount += 1;
    }
  }
  return {
    hasReadback: true,
    verified: method === "absolute" && matchedCount === expectedCount,
    method,
    matchedCount,
    expectedCount
  };
}

async function readSelectiveColorSaturation(action, layerId) {
  try {
    const result = await action.batchPlay([{
      _obj: "get",
      _target: [{ _ref: "layer", _id: layerId }],
      _options: { dialogOptions: "dontDisplay" }
    }], {});
    if (!isBatchPlayErrorResult(result)) return result?.[0] ?? null;
  } catch (_) {}
  return null;
}

const OBSERVER_LAYER_LABEL_COLOR = "violet";

const OBSERVER_LAYER_NAME_GROUPS = Object.freeze({
  blemishTone: [
    "瑕疵/明暗观察层",
    "黑白观察层",
    "Blemish & Tone Check",
    "B&W Check",
    "B&W Check Group"
  ],
  saturation: [
    "饱和度观察层",
    "Saturation Check",
    "Saturation Observer Layer"
  ],
  colorCast: [
    "偏色观察层",
    "色相/偏色观察层",
    "Color Cast Check"
  ],
  clipping: [
    "溢出观察层",
    "高光/暗部溢出观察层",
    "Clipping Check"
  ]
});

const ALL_OBSERVER_LAYER_NAMES = new Set(
  Object.values(OBSERVER_LAYER_NAME_GROUPS)
    .flat()
    .map((name) => name.trim().toLowerCase())
);

export function isObservationLayerName(layerName) {
  const normalized = String(layerName || "").trim().toLowerCase();
  return Boolean(normalized && ALL_OBSERVER_LAYER_NAMES.has(normalized));
}

export function findVisibleTopObservationLayers(document) {
  const topLayers = toLayerArray(document && document.layers);
  return topLayers.filter((layer) => layer && layer.visible !== false && isObservationLayerName(layer.name));
}

export async function setLayerVisible(action, layer, visible) {
  if (!layer) return;
  const nextVisible = Boolean(visible);
  try {
    layer.visible = nextVisible;
    return;
  } catch (_) {}
  try {
    await action.batchPlay([{
      _obj: nextVisible ? "show" : "hide",
      null: [{ _ref: "layer", _id: Number(layer.id) }],
      _options: { dialogOptions: "dontDisplay" }
    }], {});
  } catch (_) {}
}

async function setActiveLayerLabelColor(action, colorName = OBSERVER_LAYER_LABEL_COLOR) {
  try {
    await action.batchPlay([{
      _obj: "set",
      _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
      to: {
        _obj: "layer",
        color: { _enum: "color", _value: colorName }
      },
      _options: { dialogOptions: "dontDisplay" }
    }], {});
  } catch (_) {}
}

async function resetDefaultColors(action, { whiteForeground = false } = {}) {
  try {
    await action.batchPlay([
      {
        _obj: "reset",
        _target: [{ _ref: "color", _property: "colors" }],
        _options: { dialogOptions: "dontDisplay" }
      },
      ...(whiteForeground
        ? [{
          _obj: "exchange",
          _target: [{ _ref: "color", _property: "colors" }],
          _options: { dialogOptions: "dontDisplay" }
        }]
        : [])
    ], {});
  } catch (_) {}
}

async function invertAdjustmentLayerMaskToBlack(action) {
  try {
    const selectResult = await action.batchPlay([{
      _obj: "select",
      _target: [{ _ref: "channel", _enum: "channel", _value: "mask" }],
      _options: { dialogOptions: "dontDisplay" }
    }], {});
    if (!isBatchPlayErrorResult(selectResult)) {
      const invertResult = await action.batchPlay([{
        _obj: "invert",
        _options: { dialogOptions: "dontDisplay" }
      }], {});
      if (!isBatchPlayErrorResult(invertResult)) return true;
    }
  } catch (_) {}
  return addBlackHideAllMask(action);
}

async function addBlackHideAllMask(action) {
  try {
    const result = await action.batchPlay([{
      _obj: "make",
      new: { _class: "channel" },
      at: { _ref: "channel", _enum: "channel", _value: "mask" },
      using: { _enum: "userMaskEnabled", _value: "hideAll" },
      _options: { dialogOptions: "dontDisplay" }
    }], {});
    return !isBatchPlayErrorResult(result);
  } catch (_) {
    return false;
  }
}

async function applyCurvesPoints(action, layerId, points) {
  const curvesPayload = {
    _obj: "curves",
    presetKind: { _enum: "presetKindType", _value: "presetKindCustom" },
    adjustment: [{
      _obj: "curvesAdjustment",
      channel: { _ref: "channel", _enum: "channel", _value: "composite" },
      curve: points.map(([horizontal, vertical]) => ({
        _obj: "curvePoint",
        horizontal,
        vertical
      }))
    }]
  };
  await selectLayerById(action, layerId);
  let result = await action.batchPlay([{
    _obj: "set",
    _target: [{ _ref: "adjustmentLayer", _enum: "ordinal", _value: "targetEnum" }],
    to: curvesPayload,
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  if (isBatchPlayErrorResult(result)) {
    result = await action.batchPlay([{
      _obj: "set",
      _target: [{ _ref: "adjustmentLayer", _id: layerId }],
      to: curvesPayload,
      _options: { dialogOptions: "dontDisplay" }
    }], {});
  }
  return result;
}

async function toggleExistingTopObserverLayer(action, document, constants, matchNames) {
  const nameSet = new Set(matchNames.filter(Boolean).map((name) => String(name).trim().toLowerCase()));
  const existing = toLayerArray(document && document.layers).find(
    (layer) => layer && nameSet.has(String(layer.name || "").trim().toLowerCase())
  );
  if (!existing) return null;
  const nextVisible = existing.visible === false;
  await setLayerVisible(action, existing, nextVisible);
  if (nextVisible) {
    await moveLayerToDocumentTop(document, existing, constants);
  }
  return {
    toggled: true,
    visible: nextVisible,
    layerId: Number(existing.id) || 0,
    layerName: String(existing.name || "")
  };
}

async function moveLayerToDocumentTop(document, layer, constants) {
  if (!document || !layer) return;
  const topLayers = toLayerArray(document.layers);
  const topLayer = topLayers[0] || null;
  if (!topLayer || Number(topLayer.id) === Number(layer.id)) return;
  try {
    await moveLayerRelative(layer, topLayer, constants, "PLACEBEFORE");
  } catch (_) {}
}

async function runModalToolAction(actionName, payload, app, document, action, constants, imaging, execution) {
  switch (actionName) {
    case "observerLayer": {
      const groupName = String(payload.layerName || t("host.layers.observerGroup", undefined, pickLocaleText("瑕疵/明暗观察层", "Blemish & Tone Check")));
      const bwName = t("host.layers.observerBw", undefined, pickLocaleText("瑕疵观察-黑白", "Blemish Check - B&W"));
      const curvesName = t("host.layers.observerCurves", undefined, pickLocaleText("明暗反差曲线", "Contrast Check Curves"));

      const toggled = await toggleExistingTopObserverLayer(
        action,
        document,
        constants,
        [groupName, ...OBSERVER_LAYER_NAME_GROUPS.blemishTone]
      );
      if (toggled) {
        return buildToolCommandResponse(
          actionName,
          app,
          toggled.visible
            ? pickLocaleText("已显示瑕疵/明暗观察层。", "Shown Blemish & Tone check layer.")
            : pickLocaleText("已隐藏瑕疵/明暗观察层。", "Hidden Blemish & Tone check layer."),
          { ...toggled, groupId: toggled.layerId }
        );
      }

      const bitDepth = getDocumentBitDepth(document);
      if (bitDepth > 16) {
        throw new Error(pickLocaleText(
          "当前文档为 32 位模式，Photoshop 不支持黑白/曲线观察调整层，请先转换为 8 位或 16 位。",
          "Black & White / Curves check layers are unavailable in 32-bit documents. Convert to 8-bit or 16-bit first."
        ));
      }

      if (ensureSelectionExists(document)) {
        try {
          await clearSelection(action);
        } catch (_) {}
      }

      // 1. Black & White with darkened Red channel (-40) to expose skin blemishes,
      // redness, uneven tone, and AI seam artifacts clearly alongside luminance.
      const makeBwResult = await action.batchPlay([{
        _obj: "make",
        _target: [{ _ref: "adjustmentLayer" }],
        using: {
          _obj: "adjustmentLayer",
          name: bwName,
          type: { _obj: "blackAndWhite" }
        },
        _options: { dialogOptions: "dontDisplay" }
      }], {});
      assertBatchPlaySucceeded(makeBwResult, "Create Blemish B&W Check Layer");
      const bwLayer = app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
      const bwLayerId = Number(bwLayer && bwLayer.id) || 0;
      if (!bwLayerId) {
        throw new Error(pickLocaleText("黑白观察层创建失败。", "Failed to create B&W check layer."));
      }
      await setActiveLayerClippingMask(action, false, bwLayer);

      const bwPayload = {
        _obj: "blackAndWhite",
        presetKind: { _enum: "presetKindType", _value: "presetKindCustom" },
        red: -40,
        yellow: 50,
        grain: 40,
        cyan: 60,
        blue: 20,
        magenta: 80,
        useTint: false
      };
      await selectLayerById(action, bwLayerId);
      let bwSetResult = await action.batchPlay([{
        _obj: "set",
        _target: [{ _ref: "adjustmentLayer", _enum: "ordinal", _value: "targetEnum" }],
        to: bwPayload,
        _options: { dialogOptions: "dontDisplay" }
      }], {});
      if (isBatchPlayErrorResult(bwSetResult)) {
        bwSetResult = await action.batchPlay([{
          _obj: "set",
          _target: [{ _ref: "adjustmentLayer", _id: bwLayerId }],
          to: bwPayload,
          _options: { dialogOptions: "dontDisplay" }
        }], {});
      }

      // 2. Contrast boost S-curve above B&W so subtle shadow/highlight patches and blemishes stand out.
      const makeCurvesResult = await action.batchPlay([{
        _obj: "make",
        _target: [{ _ref: "adjustmentLayer" }],
        using: {
          _obj: "adjustmentLayer",
          name: curvesName,
          type: { _obj: "curves" }
        },
        _options: { dialogOptions: "dontDisplay" }
      }], {});
      assertBatchPlaySucceeded(makeCurvesResult, "Create Contrast Check Curves Layer");
      const curvesLayer = app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
      const curvesLayerId = Number(curvesLayer && curvesLayer.id) || 0;
      if (!curvesLayerId) {
        throw new Error(pickLocaleText("明暗反差曲线层创建失败。", "Failed to create contrast curves layer."));
      }
      await setActiveLayerClippingMask(action, false, curvesLayer);
      const curvesSetResult = await applyCurvesPoints(action, curvesLayerId, [
        [0, 0],
        [64, 44],
        [128, 128],
        [192, 212],
        [255, 255]
      ]);

      const groupLayer = await createLayerGroupFromLayerIds(
        app.activeDocument,
        [bwLayerId, curvesLayerId],
        groupName
      );
      const groupId = Number(groupLayer && groupLayer.id) || 0;
      if (groupId > 0 && groupLayer.layers) {
        const bottomLayer = findDocumentLayerById(app.activeDocument, bwLayerId);
        const topLayer = findDocumentLayerById(app.activeDocument, curvesLayerId);
        if (bottomLayer && topLayer) {
          await moveLayerRelative(topLayer, bottomLayer, constants, "PLACEBEFORE");
        }
        await setLayerClippingMaskById(action, bwLayerId, false, app.activeDocument);
        await setLayerClippingMaskById(action, curvesLayerId, false, app.activeDocument);
        await setLayerClippingMaskById(action, groupId, false, app.activeDocument);
        await moveLayerToDocumentTop(app.activeDocument, groupLayer, constants);
        await selectLayerById(action, groupId);
        await setActiveLayerLabelColor(action, OBSERVER_LAYER_LABEL_COLOR);
      }

      return buildToolCommandResponse(
        actionName,
        app,
        pickLocaleText("已创建瑕疵/明暗观察层组（压暗红通道 + 反差曲线）。", "Created Blemish & Tone check layer group."),
        {
          result: [makeBwResult, bwSetResult, makeCurvesResult, curvesSetResult],
          toggled: false,
          visible: true,
          groupId,
          layerId: groupId,
          layerName: groupName,
          layers: { blackAndWhite: bwName, curves: curvesName }
        }
      );
    }
    case "saturationObserverLayer": {
      const groupName = String(payload.layerName || t("host.layers.saturationGroup", undefined, pickLocaleText("饱和度观察层", "Saturation Check")));
      const selectiveName = t("host.layers.saturationSelective", undefined, pickLocaleText("饱和度观察-可选颜色", "Saturation Check - Selective Color"));
      const curvesName = t("host.layers.saturationCurves", undefined, pickLocaleText("饱和度观察-曲线", "Saturation Check - Curves"));

      const toggled = await toggleExistingTopObserverLayer(
        action,
        document,
        constants,
        [groupName, ...OBSERVER_LAYER_NAME_GROUPS.saturation]
      );
      if (toggled) {
        return buildToolCommandResponse(
          actionName,
          app,
          toggled.visible
            ? pickLocaleText("已显示饱和度观察层。", "Shown Saturation check layer.")
            : pickLocaleText("已隐藏饱和度观察层。", "Hidden Saturation check layer."),
          { ...toggled, groupId: toggled.layerId }
        );
      }

      const compositeChannel = getDocumentCompositeChannelName(document);
      if (compositeChannel === "black") {
        throw new Error(pickLocaleText(
          "当前文档为灰度模式，无法创建饱和度观察层。",
          "Saturation check layer requires a color document (not Grayscale)."
        ));
      }
      const bitDepth = getDocumentBitDepth(document);
      if (bitDepth > 16) {
        throw new Error(pickLocaleText(
          "当前文档为 32 位模式，Photoshop 不支持可选颜色调整图层，请先转换为 8 位或 16 位。",
          "Selective Color adjustment layers are unavailable in 32-bit documents. Convert to 8-bit or 16-bit first."
        ));
      }

      // Clear any active selection so the first adjustment layer does not
      // absorb it into a partial layer mask while the Curves layer stays unmasked.
      if (ensureSelectionExists(document)) {
        try {
          await clearSelection(action);
        } catch (_) {}
      }

      const selectivePayload = buildSelectiveColorSaturationPayload();
      const makeSelectiveResult = await action.batchPlay([{
        _obj: "make",
        _target: [{ _ref: "adjustmentLayer" }],
        using: {
          _obj: "adjustmentLayer",
          name: selectiveName,
          type: selectivePayload
        },
        _options: { dialogOptions: "dontDisplay" }
      }], {});
      assertBatchPlaySucceeded(makeSelectiveResult, "Create Selective Color Adjustment Layer");
      const selectiveLayer = app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
      const selectiveLayerId = Number(selectiveLayer && selectiveLayer.id) || 0;
      if (!selectiveLayerId) {
        throw new Error(pickLocaleText("可选颜色观察层创建失败。", "Failed to create Selective Color check layer."));
      }
      await setActiveLayerClippingMask(action, false, selectiveLayer);

      let selectiveVerification = await readSelectiveColorSaturation(action, selectiveLayerId);
      let verificationCheck = verifySelectiveColorSaturationDescriptor(selectiveVerification);
      let selectiveApplied = verificationCheck.verified || !verificationCheck.hasReadback;
      let selectiveSetResult = [];
      // Retry against the adjustment layer ID if the host created a default
      // layer despite the settings supplied to make.
      if (!selectiveApplied) {
        try {
          selectiveSetResult = await action.batchPlay([{
            _obj: "set",
            _target: [{ _ref: "adjustmentLayer", _id: selectiveLayerId }],
            to: selectivePayload,
            _options: { dialogOptions: "dontDisplay" }
          }], {});
          if (!isBatchPlayErrorResult(selectiveSetResult)) {
            selectiveVerification = await readSelectiveColorSaturation(action, selectiveLayerId);
            verificationCheck = verifySelectiveColorSaturationDescriptor(selectiveVerification);
            selectiveApplied = verificationCheck.verified || !verificationCheck.hasReadback;
          }
        } catch (_) {}
      }

      const makeCurvesResult = await action.batchPlay([{
        _obj: "make",
        _target: [{ _ref: "adjustmentLayer" }],
        using: {
          _obj: "adjustmentLayer",
          name: curvesName,
          type: { _obj: "curves" }
        },
        _options: { dialogOptions: "dontDisplay" }
      }], {});
      assertBatchPlaySucceeded(makeCurvesResult, "Create Curves Adjustment Layer");
      const curvesLayer = app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
      const curvesLayerId = Number(curvesLayer && curvesLayer.id) || 0;
      if (!curvesLayerId) {
        throw new Error(pickLocaleText("曲线观察层创建失败。", "Failed to create Curves check layer."));
      }
      await setActiveLayerClippingMask(action, false, curvesLayer);

      const groupLayer = await createLayerGroupFromLayerIds(
        app.activeDocument,
        [selectiveLayerId, curvesLayerId],
        groupName
      );
      const groupId = Number(groupLayer && groupLayer.id) || 0;
      if (groupId > 0 && groupLayer.layers) {
        const bottomLayer = findDocumentLayerById(app.activeDocument, selectiveLayerId);
        const topLayer = findDocumentLayerById(app.activeDocument, curvesLayerId);
        if (bottomLayer && topLayer) {
          await moveLayerRelative(topLayer, bottomLayer, constants, "PLACEBEFORE");
        }
        await setLayerClippingMaskById(action, selectiveLayerId, false, app.activeDocument);
        await setLayerClippingMaskById(action, curvesLayerId, false, app.activeDocument);
        await setLayerClippingMaskById(action, groupId, false, app.activeDocument);
        await moveLayerToDocumentTop(app.activeDocument, groupLayer, constants);
        await selectLayerById(action, groupId);
        await setActiveLayerLabelColor(action, OBSERVER_LAYER_LABEL_COLOR);
      }

      const message = selectiveApplied
        ? pickLocaleText("已创建饱和度观察层组。", "Created saturation check layer group.")
        : pickLocaleText(
          "已创建饱和度观察层组，但可选颜色参数未能自动写入，请在属性面板检查可选颜色设置。",
          "Created saturation check group, but Selective Color values could not be auto-applied; please check the Properties panel."
        );

      return buildToolCommandResponse(actionName, app, message, {
        result: [makeSelectiveResult, selectiveSetResult, makeCurvesResult],
        selectiveVerification,
        selectiveApplied,
        selectiveVerified: verificationCheck.verified,
        selectiveMatchedCount: verificationCheck.matchedCount,
        selectiveMethod: verificationCheck.method || (selectiveApplied ? "absolute" : ""),
        toggled: false,
        visible: true,
        groupId,
        layerId: groupId,
        layerName: groupName,
        layers: { curves: curvesName, selectiveColor: selectiveName }
      });
    }
    case "colorCastObserverLayer": {
      const layerName = String(payload.layerName || t("host.layers.colorCastObserver", undefined, pickLocaleText("偏色观察层", "Color Cast Check")));
      const toggled = await toggleExistingTopObserverLayer(
        action,
        document,
        constants,
        [layerName, ...OBSERVER_LAYER_NAME_GROUPS.colorCast]
      );
      if (toggled) {
        return buildToolCommandResponse(
          actionName,
          app,
          toggled.visible
            ? pickLocaleText("已显示偏色观察层。", "Shown Color Cast check layer.")
            : pickLocaleText("已隐藏偏色观察层。", "Hidden Color Cast check layer."),
          toggled
        );
      }

      const compositeChannel = getDocumentCompositeChannelName(document);
      if (compositeChannel === "black") {
        throw new Error(pickLocaleText(
          "当前文档为灰度模式，无法创建偏色观察层。",
          "Color cast check layer requires a color document (not Grayscale)."
        ));
      }
      const bitDepth = getDocumentBitDepth(document);
      if (bitDepth > 16) {
        throw new Error(pickLocaleText(
          "当前文档为 32 位模式，不支持色相/饱和度调整图层，请先转换为 8 位或 16 位。",
          "Hue/Saturation adjustment layers are unavailable in 32-bit documents. Convert to 8-bit or 16-bit first."
        ));
      }

      if (ensureSelectionExists(document)) {
        try {
          await clearSelection(action);
        } catch (_) {}
      }

      const makeResult = await action.batchPlay([{
        _obj: "make",
        _target: [{ _ref: "adjustmentLayer" }],
        using: {
          _obj: "adjustmentLayer",
          name: layerName,
          type: { _obj: "hueSaturation" }
        },
        _options: { dialogOptions: "dontDisplay" }
      }], {});
      assertBatchPlaySucceeded(makeResult, "Create Color Cast Check Layer");
      const layer = app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
      const layerId = Number(layer && layer.id) || 0;
      if (!layerId) {
        throw new Error(pickLocaleText("偏色观察层创建失败。", "Failed to create Color Cast check layer."));
      }

      const boostSaturation = clampNumber(payload.saturation, 20, 100, 75);
      const hueSatPayload = {
        _obj: "hueSaturation",
        presetKind: { _enum: "presetKindType", _value: "presetKindCustom" },
        colorize: false,
        adjustment: [{
          _obj: "hueSatAdjustmentV2",
          hue: 0,
          saturation: boostSaturation,
          lightness: 0
        }]
      };
      await selectLayerById(action, layerId);
      let setResult = await action.batchPlay([{
        _obj: "set",
        _target: [{ _ref: "adjustmentLayer", _enum: "ordinal", _value: "targetEnum" }],
        to: hueSatPayload,
        _options: { dialogOptions: "dontDisplay" }
      }], {});
      if (isBatchPlayErrorResult(setResult)) {
        setResult = await action.batchPlay([{
          _obj: "set",
          _target: [{ _ref: "adjustmentLayer", _id: layerId }],
          to: hueSatPayload,
          _options: { dialogOptions: "dontDisplay" }
        }], {});
      }

      await setLayerClippingMaskById(action, layerId, false, app.activeDocument);
      await moveLayerToDocumentTop(app.activeDocument, findDocumentLayerById(app.activeDocument, layerId), constants);
      await selectLayerById(action, layerId);
      await setActiveLayerLabelColor(action, OBSERVER_LAYER_LABEL_COLOR);

      return buildToolCommandResponse(
        actionName,
        app,
        pickLocaleText("已创建偏色观察层（饱和度 +{value}，放大隐性色偏）。", "Created Color Cast check layer (Saturation +{value}).", { value: boostSaturation }),
        {
          result: [makeResult, setResult],
          toggled: false,
          visible: true,
          layerId,
          layerName,
          saturation: boostSaturation
        }
      );
    }
    case "clippingObserverLayer": {
      const layerName = String(payload.layerName || t("host.layers.clippingObserver", undefined, pickLocaleText("溢出观察层", "Clipping Check")));
      const toggled = await toggleExistingTopObserverLayer(
        action,
        document,
        constants,
        [layerName, ...OBSERVER_LAYER_NAME_GROUPS.clipping]
      );
      if (toggled) {
        return buildToolCommandResponse(
          actionName,
          app,
          toggled.visible
            ? pickLocaleText("已显示溢出观察层。", "Shown Clipping check layer.")
            : pickLocaleText("已隐藏溢出观察层。", "Hidden Clipping check layer."),
          toggled
        );
      }

      const bitDepth = getDocumentBitDepth(document);
      if (bitDepth > 16) {
        throw new Error(pickLocaleText(
          "当前文档为 32 位模式，不支持阈值调整图层，请先转换为 8 位或 16 位。",
          "Threshold adjustment layers are unavailable in 32-bit documents. Convert to 8-bit or 16-bit first."
        ));
      }

      if (ensureSelectionExists(document)) {
        try {
          await clearSelection(action);
        } catch (_) {}
      }

      const level = clampNumber(payload.level, 1, 255, 250);
      const makeResult = await action.batchPlay([{
        _obj: "make",
        _target: [{ _ref: "adjustmentLayer" }],
        using: {
          _obj: "adjustmentLayer",
          name: layerName,
          type: { _obj: "thresholdClassEvent", level }
        },
        _options: { dialogOptions: "dontDisplay" }
      }], {});
      assertBatchPlaySucceeded(makeResult, "Create Clipping Check Layer");
      const layer = app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
      const layerId = Number(layer && layer.id) || 0;
      if (!layerId) {
        throw new Error(pickLocaleText("溢出观察层创建失败。", "Failed to create Clipping check layer."));
      }

      await selectLayerById(action, layerId);
      let setResult = await action.batchPlay([{
        _obj: "set",
        _target: [{ _ref: "adjustmentLayer", _enum: "ordinal", _value: "targetEnum" }],
        to: { _obj: "thresholdClassEvent", level },
        _options: { dialogOptions: "dontDisplay" }
      }], {});
      if (isBatchPlayErrorResult(setResult)) {
        setResult = await action.batchPlay([{
          _obj: "set",
          _target: [{ _ref: "adjustmentLayer", _id: layerId }],
          to: { _obj: "thresholdClassEvent", level },
          _options: { dialogOptions: "dontDisplay" }
        }], {});
      }

      await setLayerClippingMaskById(action, layerId, false, app.activeDocument);
      await moveLayerToDocumentTop(app.activeDocument, findDocumentLayerById(app.activeDocument, layerId), constants);
      await selectLayerById(action, layerId);
      await setActiveLayerLabelColor(action, OBSERVER_LAYER_LABEL_COLOR);

      return buildToolCommandResponse(
        actionName,
        app,
        pickLocaleText("已创建溢出观察层（阈值 {level}，右拖查死白、左拖查死黑）。", "Created Clipping check layer (Threshold {level}).", { level }),
        {
          result: [makeResult, setResult],
          toggled: false,
          visible: true,
          layerId,
          layerName,
          level
        }
      );
    }
    case "neutralGrayLayer": {
      const neutralLayerName = t("host.layers.neutralGray", undefined, pickLocaleText("中性灰", "Neutral Gray"));
      const layer = await document.createLayer({
        name: neutralLayerName,
        blendMode: constants.BlendMode ? constants.BlendMode.SOFTLIGHT : undefined,
        fillNeutral: true,
        opacity: 100
      });
      await resetDefaultColors(action, { whiteForeground: false });
      return buildToolCommandResponse(actionName, app, pickLocaleText("已创建中性灰图层并重置黑白前景/背景色。", "Created neutral gray layer and reset B&W brush colors."), {
        layerId: Number(layer && layer.id) || 0,
        layerName: String((layer && layer.name) || neutralLayerName)
      });
    }
    case "dodgeBurnCurves": {
      const bitDepth = getDocumentBitDepth(document);
      if (bitDepth > 16) {
        throw new Error(pickLocaleText(
          "当前文档为 32 位模式，不支持曲线调整图层，请先转换为 8 位或 16 位。",
          "Curves adjustment layers are unavailable in 32-bit documents. Convert to 8-bit or 16-bit first."
        ));
      }

      const groupName = String(payload.layerName || t("host.layers.dodgeBurnGroup", undefined, pickLocaleText("双曲线 D&B", "Dodge & Burn Curves")));
      const dodgeName = t("host.layers.dodgeCurves", undefined, pickLocaleText("提亮（Dodge）", "Dodge (Lighten)"));
      const burnName = t("host.layers.burnCurves", undefined, pickLocaleText("压暗（Burn）", "Burn (Darken)"));
      const anchorLayerId = getActiveLayerId(app);

      if (ensureSelectionExists(document)) {
        try {
          await clearSelection(action);
        } catch (_) {}
      }

      // 1. Burn (Darken) Curves — Luminosity blend mode + inverted black mask
      const makeBurnResult = await action.batchPlay([{
        _obj: "make",
        _target: [{ _ref: "adjustmentLayer" }],
        using: { _obj: "adjustmentLayer", name: burnName, type: { _obj: "curves" } },
        _options: { dialogOptions: "dontDisplay" }
      }], {});
      assertBatchPlaySucceeded(makeBurnResult, "Create Burn Curves Layer");
      const burnLayer = app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
      const burnLayerId = Number(burnLayer && burnLayer.id) || 0;
      if (!burnLayerId) throw new Error(pickLocaleText("压暗曲线层创建失败。", "Failed to create Burn curves layer."));
      await applyCurvesPoints(action, burnLayerId, [[0, 0], [144, 108], [255, 255]]);
      await setActiveLayerStyle(action, 100, "luminosity");
      await invertAdjustmentLayerMaskToBlack(action);

      // 2. Dodge (Lighten) Curves — Luminosity blend mode + inverted black mask
      const makeDodgeResult = await action.batchPlay([{
        _obj: "make",
        _target: [{ _ref: "adjustmentLayer" }],
        using: { _obj: "adjustmentLayer", name: dodgeName, type: { _obj: "curves" } },
        _options: { dialogOptions: "dontDisplay" }
      }], {});
      assertBatchPlaySucceeded(makeDodgeResult, "Create Dodge Curves Layer");
      const dodgeLayer = app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
      const dodgeLayerId = Number(dodgeLayer && dodgeLayer.id) || 0;
      if (!dodgeLayerId) throw new Error(pickLocaleText("提亮曲线层创建失败。", "Failed to create Dodge curves layer."));
      await applyCurvesPoints(action, dodgeLayerId, [[0, 0], [112, 148], [255, 255]]);
      await setActiveLayerStyle(action, 100, "luminosity");
      await invertAdjustmentLayerMaskToBlack(action);

      const groupLayer = await createLayerGroupFromLayerIds(
        app.activeDocument,
        [burnLayerId, dodgeLayerId],
        groupName
      );
      const groupId = Number(groupLayer && groupLayer.id) || 0;
      if (groupId > 0) {
        if (anchorLayerId > 0) {
          const anchorLayer = findDocumentLayerById(app.activeDocument, anchorLayerId);
          if (anchorLayer && Number(anchorLayer.id) !== groupId) {
            try {
              await moveLayerRelative(groupLayer, anchorLayer, constants, "PLACEBEFORE");
            } catch (_) {}
          }
        }
        const bottomLayer = findDocumentLayerById(app.activeDocument, burnLayerId);
        const topLayer = findDocumentLayerById(app.activeDocument, dodgeLayerId);
        if (bottomLayer && topLayer) {
          await moveLayerRelative(topLayer, bottomLayer, constants, "PLACEBEFORE");
        }
        await selectLayerById(action, dodgeLayerId);
      }

      // Set White as foreground color so user can immediately paint on the black masks.
      await resetDefaultColors(action, { whiteForeground: true });

      return buildToolCommandResponse(
        actionName,
        app,
        pickLocaleText("已创建双曲线 D&B（明度模式 + 黑色蒙版），已就绪白色画笔前景色。", "Created Dodge & Burn Curves group (Luminosity + black masks, white brush ready)."),
        {
          groupId,
          dodgeLayerId,
          burnLayerId,
          layerName: groupName,
          layers: { dodge: dodgeName, burn: burnName }
        }
      );
    }
    case "localHighPassSharpen": {
      const sharpenName = String(payload.layerName || t("host.layers.localSharpen", undefined, pickLocaleText("局部锐化（高反差）", "Local Sharpen (High Pass)")));
      const radius = clampNumber(payload.radius, 0.5, 20, 2);
      const saveOptions = constants.SaveOptions || {};

      if (ensureSelectionExists(document)) {
        try {
          await clearSelection(action);
        } catch (_) {}
      }

      // Temporarily hide top-level observation layers so stamped sharpening only captures real image pixels.
      const hiddenObservers = findVisibleTopObservationLayers(document);
      for (const observer of hiddenObservers) {
        await setLayerVisible(action, observer, false);
      }

      let tempDoc = null;
      let sharpenedLayerId = 0;
      let isSmartObject = false;
      try {
        tempDoc = await document.duplicate("PixelRunner Sharpen Stamp Temp", true);
        const tempLayer = tempDoc && tempDoc.activeLayers && tempDoc.activeLayers[0];
        if (!tempLayer) {
          throw new Error(pickLocaleText("局部锐化盖印临时图层不可用。", "Unable to create stamped layer for local sharpening."));
        }
        const importedLayer = await tempLayer.duplicate(document);
        app.activeDocument = document;
        sharpenedLayerId = Number((importedLayer && importedLayer.id) || getActiveLayerId(app) || 0);
        if (!(sharpenedLayerId > 0)) {
          throw new Error(pickLocaleText("局部锐化图层创建失败。", "Failed to create local sharpen layer."));
        }
        await selectLayerById(action, sharpenedLayerId);
        await renameActiveLayer(action, sharpenName);
        await setActiveLayerClippingMask(action, false, findDocumentLayerById(document, sharpenedLayerId));

        // Convert to Smart Object so High Pass radius remains non-destructively editable.
        try {
          const smartRes = await action.batchPlay([{
            _obj: "newPlacedLayer",
            _options: { dialogOptions: "dontDisplay" }
          }], {});
          if (!isBatchPlayErrorResult(smartRes)) {
            isSmartObject = true;
            const smartId = getActiveLayerId(app);
            if (smartId > 0) sharpenedLayerId = smartId;
          }
        } catch (_) {}

        await applyHighPass(action, radius);
        await setActiveLayerStyle(action, 100, "softLight");
        await addBlackHideAllMask(action);
        await resetDefaultColors(action, { whiteForeground: true });
      } finally {
        if (tempDoc) {
          try {
            await tempDoc.close(saveOptions.DONOTSAVECHANGES);
          } catch (_) {}
        }
        try {
          app.activeDocument = document;
        } catch (_) {}
        for (const observer of hiddenObservers) {
          await setLayerVisible(action, observer, true);
        }
        if (sharpenedLayerId > 0) {
          try {
            await selectLayerById(action, sharpenedLayerId);
          } catch (_) {}
        }
      }

      return buildToolCommandResponse(
        actionName,
        app,
        pickLocaleText(
          "已创建局部锐化层（高反差 {radius}px · 柔光 · 黑蒙版），用白色画笔擦出需要锐化的区域。",
          "Created Local Sharpen layer (High Pass {radius}px · Soft Light · Black Mask). Paint with white brush to reveal sharpness.",
          { radius }
        ),
        {
          layerId: sharpenedLayerId,
          layerName: sharpenName,
          radius,
          smartObject: isSmartObject
        }
      );
    }
    case "stampVisible": {
      const stampLayerName = String(payload.layerName || t("host.layers.stamp", undefined, pickLocaleText("盖印图层", "Stamp Visible")));
      const saveOptions = constants.SaveOptions || {};
      const tempDoc = await document.duplicate("PixelRunner Stamp Temp", true);
      try {
        const tempLayer = tempDoc && tempDoc.activeLayers && tempDoc.activeLayers[0];
        if (!tempLayer) throw new Error(pickLocaleText("盖印临时图层不可用", "Stamp visible temp layer is unavailable"));

        const duplicatedLayer = await tempLayer.duplicate(document);
        if (duplicatedLayer) {
          try {
            duplicatedLayer.name = stampLayerName;
          } catch (_) {}
        }

        app.activeDocument = document;
        return buildToolCommandResponse(actionName, app, pickLocaleText("已创建盖印图层。", "Created stamp visible layer."), {
          layerName: String((duplicatedLayer && duplicatedLayer.name) || stampLayerName)
        });
      } finally {
        try {
          await tempDoc.close(saveOptions.DONOTSAVECHANGES);
        } catch (_) {}
        try {
          app.activeDocument = document;
        } catch (_) {}
      }
    }
    case "frequencySeparation": {
      const blurRadius = clampNumber(payload.blurRadius ?? payload.radius, 1, 50, 10);
      const rawBlurMethod = String(payload.blurMethod || "gaussian").trim().toLowerCase();
      const blurMethod = ["gaussian", "median", "surface"].includes(rawBlurMethod) ? rawBlurMethod : "gaussian";
      const surfaceThreshold = clampNumber(payload.surfaceThreshold, 2, 255, Math.min(40, Math.max(12, Math.round(blurRadius * 2.2))));
      const createColorAdjust = payload.createColorAdjust !== false;
      const sourceLayerId = getActiveLayerId(app);
      if (!(sourceLayerId > 0)) throw new Error("请先选择一个可复制的图层。");
      const createdLayerIds = [];
      let colorMixLayerId = null;
      let colorOverlayLayerId = null;
      const bitDepth = getDocumentBitDepth(document);

      // ── 目标图层顺序（从上到下）──
      //   高频层（线性光，Apply Image 标准高频）
      //   颜色覆盖层（正常，剪贴到低频处理层）
      //   颜色混合层（颜色，剪贴到低频处理层）
      //   低频处理层（高斯模糊，锁定）
      //
      // 都在"高低频磨皮"图层组内

      const freqLowName = t("host.layers.freqSepLow", undefined, pickLocaleText("低频处理层", "Low Frequency (Color/Tone)"));
      const freqHighName = t("host.layers.freqSepHigh", undefined, pickLocaleText("高频层", "High Frequency (Texture)"));
      const freqColorBlendName = t("host.layers.freqSepColorBlend", undefined, pickLocaleText("颜色混合层", "Color Blend Helper"));
      const freqColorOverlayName = t("host.layers.freqSepColorOverlay", undefined, pickLocaleText("颜色覆盖层", "Color Overlay Helper"));
      const freqGroupName = t("host.layers.freqSepGroup", undefined, pickLocaleText("高低频分离", "Frequency Separation"));

      // 清理活动选区，避免高斯模糊与应用图像只作用于局部选区
      if (ensureSelectionExists(document)) {
        try {
          await clearSelection(action);
        } catch (_) {}
      }

      // 第1步：生成可编辑的像素低频源图层（自动兼容智能对象、图层组、调整层、锁定层）
      const lowLayerId = await createFrequencySeparationBasePixelLayer(
        app,
        document,
        action,
        constants,
        sourceLayerId,
        freqLowName
      );

      // 第2步：在模糊前直接复制这份干净的像素图层作为高频层，确保两层像素与边界完全一致
      await selectLayerById(action, lowLayerId);
      await duplicateActiveLayer(action, freqHighName);
      let highLayerId = getActiveLayerId(app);
      if (!(highLayerId > 0)) throw new Error(pickLocaleText("高频层创建失败。", "Failed to create high-frequency layer."));
      const highLayerObj = findDocumentLayerById(document, highLayerId);
      await setActiveLayerLocked(action, false, highLayerObj);
      await ensureLayerVisible(action, highLayerObj);

      // 第3步：低频处理层 → 按所选模糊方式模糊（高斯模糊 / 中间值 / 表面模糊）
      await selectLayerById(action, lowLayerId);
      try {
        await selectChannel(action, getDocumentCompositeChannelName(document));
      } catch (_) {}
      if (blurMethod === "median") {
        await applyMedianBlur(action, blurRadius);
      } else if (blurMethod === "surface") {
        await applySurfaceBlur(action, blurRadius, surfaceThreshold);
      } else {
        await applyGaussianBlur(action, blurRadius);
      }

      // 第4步：高频层 → 标准可还原高频分离（8-bit 减去 scale=2 offset=128；16-bit 反相加 scale=2 offset=0；
      // 失败或 32-bit 时自动回退到数学完全等价的反相 50% 正常合并）+ 线性光 100%，与原图严格等价。
      const separated = await applyFrequencySeparationImage(
        action,
        app,
        document,
        constants,
        lowLayerId,
        highLayerId,
        freqLowName,
        bitDepth
      );
      highLayerId = separated.highLayerId;
      const frequencyMethod = separated.method;
      await selectLayerById(action, highLayerId);
      await setActiveLayerStyle(action, 100, "linearLight");

      // 第5步：颜色辅助层
      if (createColorAdjust) {
        // 选中低频处理层 → 新建图层在其上方
        await selectLayerById(action, lowLayerId);
        await makeEmptyPixelLayer(action, freqColorBlendName);
        colorMixLayerId = getActiveLayerId(app);
        if (colorMixLayerId > 0) {
          await setActiveLayerStyle(action, 100, "color");
          try {
            await setActiveLayerClippingMask(action, true, findDocumentLayerById(document, colorMixLayerId));
          } catch (_) {}
          createdLayerIds.push(colorMixLayerId);
        }

        // 再新建一个，在颜色混合层上方
        await makeEmptyPixelLayer(action, freqColorOverlayName);
        colorOverlayLayerId = getActiveLayerId(app);
        if (colorOverlayLayerId > 0) {
          await setActiveLayerStyle(action, 100, "normal");
          try {
            await setActiveLayerClippingMask(action, true, findDocumentLayerById(document, colorOverlayLayerId));
          } catch (_) {}
          createdLayerIds.push(colorOverlayLayerId);
        }
      }

      // 第6步：创建真正的图层组，只包含高低频相关图层。
      const groupLayerIds = [
        lowLayerId,
        createColorAdjust ? colorMixLayerId : null,
        createColorAdjust ? colorOverlayLayerId : null,
        highLayerId
      ].filter((id) => Number(id) > 0);

      const groupLayer = await createLayerGroupFromLayerIds(document, groupLayerIds, freqGroupName);
      const groupId = Number(groupLayer && groupLayer.id) || 0;
      if (groupId > 0) createdLayerIds.push(groupId);

      // 第7步：原图层不入组，保持在组下方作为原始备份。
      const sourceLayer = requireDocumentLayerById(document, sourceLayerId, pickLocaleText("原图层", "Source Layer"));
      await moveLayerRelative(groupLayer, sourceLayer, constants, "PLACEBEFORE");

      // 第8步：组内最终顺序（从下到上）：
      // 低频处理层 → 颜色混合层 → 颜色覆盖层 → 高频层
      await orderFrequencySeparationLayers(document, constants, {
        lowLayerId,
        colorMixLayerId: createColorAdjust ? colorMixLayerId : null,
        colorOverlayLayerId: createColorAdjust ? colorOverlayLayerId : null,
        highLayerId
      });
      // 建组和 DOM 重排可能打散剪贴状态，最终统一恢复一次。
      if (createColorAdjust) {
        await setLayerClippingMaskById(action, colorMixLayerId, true, document);
        await setLayerClippingMaskById(action, colorOverlayLayerId, true, document);
      }
      await selectLayerById(action, lowLayerId);
      await lockActiveLayer(action, findDocumentLayerById(document, lowLayerId));
      // Select the high-frequency texture layer by default so user can start retouching immediately.
      if (highLayerId > 0) {
        await selectLayerById(action, highLayerId);
      } else if (groupId > 0) {
        await selectLayerById(action, groupId);
      }

      const blurMethodLabel = blurMethod === "median"
        ? pickLocaleText("中间值", "Median")
        : blurMethod === "surface"
          ? pickLocaleText("表面模糊", "Surface Blur")
          : pickLocaleText("高斯模糊", "Gaussian Blur");

      return buildToolCommandResponse(
        actionName,
        app,
        pickLocaleText(
          "已创建高低频分离（{method}，半径 {radius}px），已选中高频层。",
          "Created Frequency Separation ({method}, radius {radius}px). High-frequency layer selected.",
          { method: blurMethodLabel, radius: blurRadius }
        ),
        {
        blurRadius,
        blurMethod,
        surfaceThreshold: blurMethod === "surface" ? surfaceThreshold : undefined,
        sourceLayerId,
        lowLayerId,
        highLayerId,
        frequencyMethod,
        bitDepth,
        createColorAdjust: Boolean(createColorAdjust),
        groupId,
        createdLayerIds
      });
    }
    case "detailTransfer": {
      const blurRadius = clampNumber(payload.blurRadius ?? payload.radius, 1, 30, 5);
      const detailStrength = clampNumber(payload.detailStrength ?? payload.strength, 10, 100, 100);
      const outputMode = String(payload.outputMode || "merged").trim().toLowerCase() === "grouped" ? "grouped" : "merged";
      const requestedLayerId = Number(payload.layerId || payload.targetLayerId) || 0;
      if (requestedLayerId > 0) {
        if (!findDocumentLayerById(document, requestedLayerId)) throw Error("本次细节迁移的返图图层已不可用。");
        await selectLayerById(action, requestedLayerId);
      }
      const sourceLayerId = getActiveLayerId(app);
      if (requestedLayerId && requestedLayerId !== sourceLayerId) throw Error("未能选中本次任务的返图图层。");
      if (!(sourceLayerId > 0)) {
        throw new Error(pickLocaleText("请先选中需要迁移细节的 AI 图层。", "Please select the AI layer first."));
      }

      const compositeChannel = getDocumentCompositeChannelName(document);
      try {
        await selectChannel(action, compositeChannel);
      } catch (_) {}

      const stack = analyzeDetailTransferStack(document.layers, sourceLayerId);
      if (!stack.found || !stack.targetLayer) {
        throw new Error(pickLocaleText("未能定位当前选中图层，请重新选择 AI 图层后重试。", "Unable to locate the selected layer."));
      }
      if (!stack.hasVisibleBelow) {
        throw new Error(pickLocaleText(
          "当前选中图层下方没有可见的原始图层，无法提取原图高频细节。",
          "No visible original layer below the selected layer to extract high-frequency detail."
        ));
      }

      const saveOptions = constants.SaveOptions || {};
      const bitDepth = getDocumentBitDepth(document);
      const targetLayer = stack.targetLayer;
      const canTileCopy = Boolean(imaging && typeof imaging.getPixels === "function" && typeof imaging.putPixels === "function");
      const manualSelection = payload.layerId ? null : getSelectionBounds(document);
      const region = canTileCopy ? detailRegion(document, targetLayer, payload.targetBounds || manualSelection, blurRadius) : null;
      const wasTargetVisible = targetLayer.visible !== false;
      const hiddenAboveLayers = stack.visibleLayersAbove;

      const detailResultName = t("host.layers.detailTransferResult", undefined, pickLocaleText("细节迁移", "Detail Transfer"));
      const detailGroupName = t("host.layers.detailTransferGroup", undefined, pickLocaleText("细节迁移组", "Detail Transfer Group"));
      const detailLowName = t("host.layers.detailTransferLow", undefined, pickLocaleText("AI 低频（光影/色彩）", "AI Low Frequency"));
      const detailHighName = t("host.layers.detailTransferHigh", undefined, pickLocaleText("原图高频（纹理/细节）", "Original High Frequency"));

      if (ensureSelectionExists(document)) {
        try {
          await clearSelection(action);
        } catch (_) {}
      }

      let aiLowLayerId = 0;
      let origHighLayerId = 0;
      let origLowTempId = 0;
      let tempDocAi = null;
      let tempDocOrig = null;

      try {
        // 1. Capture AI-visible composite (target AI layer + layers below) while hiding layers above.
        //    Compositing over layers below ensures partial/masked local AI patches have zero transparent-edge blur halos.
        for (const layer of hiddenAboveLayers) {
          await setLayerVisible(action, layer, false);
        }
        if (!wasTargetVisible) {
          await setLayerVisible(action, targetLayer, true);
        }

        if (canTileCopy) {
          // Hide each destination while sampling so that a previous tile cannot
          // feed back into the next composite. Keep pixels at document precision.
          const aiLow = await document.createLayer({ name: detailLowName });
          aiLowLayerId = Number(aiLow.id);
          await setLayerVisible(action, aiLow, false);
          await copyDetailTiles(imaging, document.id, aiLow.id, region.work, execution);
          await setLayerVisible(action, targetLayer, false);
          const origHigh = await document.createLayer({ name: detailHighName });
          origHighLayerId = Number(origHigh.id);
          await setLayerVisible(action, origHigh, false);
          await copyDetailTiles(imaging, document.id, origHigh.id, region.work, execution);
        } else {
          tempDocAi = await document.duplicate("PixelRunner DetailTransfer AI Temp", true);
          const aiTempLayer = tempDocAi && tempDocAi.activeLayers && tempDocAi.activeLayers[0];
          if (!aiTempLayer) {
            throw new Error(pickLocaleText("无法捕获当前 AI 图层画面。", "Unable to capture the active AI layer."));
          }
          const importedAiLayer = await aiTempLayer.duplicate(document);
          try { await tempDocAi.close(saveOptions.DONOTSAVECHANGES); } catch (_) {}
          tempDocAi = null;
          await activateDocumentByRef(app, action, document);
          aiLowLayerId = Number((importedAiLayer && importedAiLayer.id) || getActiveLayerId(app) || 0);
          if (!(aiLowLayerId > 0)) {
            throw new Error(pickLocaleText("AI 低频层创建失败。", "Failed to create AI low-frequency layer."));
          }
          await selectLayerById(action, aiLowLayerId);
          await renameActiveLayer(action, detailLowName);
          const aiLowLayerObj = findDocumentLayerById(document, aiLowLayerId);
          await setActiveLayerLocked(action, false, aiLowLayerObj);
          await setActiveLayerClippingMask(action, false, aiLowLayerObj);
          await setLayerVisible(action, aiLowLayerObj, false);

          await setLayerVisible(action, targetLayer, false);
          tempDocOrig = await document.duplicate("PixelRunner DetailTransfer Orig Temp", true);
          const origTempLayer = tempDocOrig && tempDocOrig.activeLayers && tempDocOrig.activeLayers[0];
          if (!origTempLayer) {
            throw new Error(pickLocaleText("无法捕获下方原始图层画面。", "Unable to capture the underlying original layers."));
          }
          const importedOrigLayer = await origTempLayer.duplicate(document);
          try { await tempDocOrig.close(saveOptions.DONOTSAVECHANGES); } catch (_) {}
          tempDocOrig = null;
          await activateDocumentByRef(app, action, document);
          origHighLayerId = Number((importedOrigLayer && importedOrigLayer.id) || getActiveLayerId(app) || 0);
          if (!(origHighLayerId > 0)) {
            throw new Error(pickLocaleText("原图高频层创建失败。", "Failed to create original high-frequency layer."));
          }
          await selectLayerById(action, origHighLayerId);
          await renameActiveLayer(action, detailHighName);
          const origHighLayerObj = findDocumentLayerById(document, origHighLayerId);
          await setActiveLayerLocked(action, false, origHighLayerObj);
          await setActiveLayerClippingMask(action, false, origHighLayerObj);
        }
      } finally {
        if (tempDocAi) {
          try { await tempDocAi.close(saveOptions.DONOTSAVECHANGES); } catch (_) {}
        }
        if (tempDocOrig) {
          try { await tempDocOrig.close(saveOptions.DONOTSAVECHANGES); } catch (_) {}
        }
        if (!canTileCopy) {
          try { await activateDocumentByRef(app, action, document); } catch (_) {}
        }
        try { await setLayerVisible(action, targetLayer, wasTargetVisible); } catch (_) {}
        for (const layer of hiddenAboveLayers) {
          try { await setLayerVisible(action, layer, true); } catch (_) {}
        }
      }

      let resultLayerId = 0;
      let groupId = 0;
      let frequencyMethod = "";
      let maskInherited = false;
      try {
        const aiLowLayer = requireDocumentLayerById(document, aiLowLayerId, detailLowName);
        const origHighLayer = requireDocumentLayerById(document, origHighLayerId, detailHighName);
        await ensureLayerVisible(action, aiLowLayer);
        await ensureLayerVisible(action, origHighLayer);

        // 3. Extract exact high-frequency texture from original layers using Gaussian Blur(blurRadius) + Apply Image.
        await selectLayerById(action, origHighLayerId);
        const origTempLowName = `__PR_DT_ORIG_LOW_${origHighLayerId}__`;
        await duplicateActiveLayer(action, origTempLowName);
        origLowTempId = getActiveLayerId(app);
        if (!(origLowTempId > 0)) {
          throw new Error(pickLocaleText("原图低频临时层创建失败。", "Failed to create temporary original low-frequency layer."));
        }
        await selectLayerById(action, origLowTempId);
        try {
          await selectChannel(action, getDocumentCompositeChannelName(document));
        } catch (_) {}
        await applyGaussianBlur(action, blurRadius);

        const separated = await applyFrequencySeparationImage(
          action,
          app,
          document,
          constants,
          origLowTempId,
          origHighLayerId,
          origTempLowName,
          bitDepth
        );
        origHighLayerId = separated.highLayerId;
        frequencyMethod = separated.method;
        await deleteLayerById(action, origLowTempId);
        origLowTempId = 0;

        // 4. Extract matching low-frequency color/structure from the AI layer using the exact same radius.
        await selectLayerById(action, aiLowLayerId);
        try {
          await selectChannel(action, getDocumentCompositeChannelName(document));
        } catch (_) {}
        await applyGaussianBlur(action, blurRadius);

        // Keep the blur's surrounding pixels for the filter only. Trim both
        // generated layers before merging or inheriting the original mask.
        if (region && (manualSelection || Object.keys(region.bounds).some((k) => region.work[k] !== region.bounds[k]))) {
          await selectBoundsForMask(document, action, region.bounds);
          if (manualSelection && payload.detailSelectionChannel) {
            await document.selection.load(document.channels.getByName(payload.detailSelectionChannel), constants.SelectionType.INTERSECT);
          }
          await document.selection.inverse();
          if (ensureSelectionExists(document)) {
            for (const id of [aiLowLayerId, origHighLayerId]) {
              await selectLayerById(action, id);
              assertBatchPlaySucceeded(await action.batchPlay([{ _obj: "delete" }], {}), "裁去滤镜边缘");
            }
          }
          await clearSelection(action);
        }

        // 5. Place AI low-freq directly above target AI layer, and Original high-freq directly above AI low-freq.
        const currentTargetLayer = requireDocumentLayerById(document, sourceLayerId, pickLocaleText("AI 图层", "AI Layer"));
        const currentAiLow = requireDocumentLayerById(document, aiLowLayerId, detailLowName);
        const currentOrigHigh = requireDocumentLayerById(document, origHighLayerId, detailHighName);
        await moveLayerRelative(currentAiLow, currentTargetLayer, constants, "PLACEBEFORE");
        await moveLayerRelative(currentOrigHigh, currentAiLow, constants, "PLACEBEFORE");

        await selectLayerById(action, origHighLayerId);
        await setActiveLayerStyle(action, detailStrength, "linearLight");

        const targetHadUserMask = await detectLayerHasUserMask(action, currentTargetLayer, sourceLayerId);

        if (outputMode === "grouped") {
          const groupLayer = await createLayerGroupFromLayerIds(document, [aiLowLayerId, origHighLayerId], detailGroupName);
          groupId = Number(groupLayer && groupLayer.id) || 0;
          await moveLayerRelative(groupLayer, currentTargetLayer, constants, "PLACEBEFORE");
          await orderFrequencySeparationLayers(document, constants, {
            lowLayerId: aiLowLayerId,
            highLayerId: origHighLayerId
          });
          if (targetHadUserMask && groupId > 0) {
            maskInherited = await copyUserMaskBetweenLayers(action, sourceLayerId, groupId, document);
          }
          await selectLayerById(action, origHighLayerId);
          try {
            await selectChannel(action, compositeChannel);
          } catch (_) {}
          resultLayerId = groupId || origHighLayerId;
        } else {
          // Merge Original High-Frequency (Linear Light @ detailStrength%) down into AI Low-Frequency -> one crisp layer.
          await selectLayerById(action, origHighLayerId);
          try {
            await selectChannel(action, compositeChannel);
          } catch (_) {}
          await setActiveLayerClippingMask(action, true, currentOrigHigh);
          const mergeResult = await action.batchPlay([{
            _obj: "mergeLayersNew",
            _options: { dialogOptions: "dontDisplay" }
          }], {});
          assertBatchPlaySucceeded(mergeResult, "Merge Detail Transfer");
          resultLayerId = getActiveLayerId(app) || aiLowLayerId;
          await selectLayerById(action, resultLayerId);
          await renameActiveLayer(action, detailResultName);
          await setActiveLayerClippingMask(action, false, findDocumentLayerById(document, resultLayerId));
          if (targetHadUserMask && resultLayerId > 0) {
            maskInherited = await copyUserMaskBetweenLayers(action, sourceLayerId, resultLayerId, document);
          }
          await selectLayerById(action, resultLayerId);
          try {
            await selectChannel(action, compositeChannel);
          } catch (_) {}
        }
      } catch (error) {
        if (origLowTempId > 0) {
          try { await deleteLayerById(action, origLowTempId); } catch (_) {}
        }
        throw error;
      }

      const modeLabel = outputMode === "grouped"
        ? pickLocaleText("分层组", "Layered Group")
        : pickLocaleText("合成新图层", "Merged Layer");

      return buildToolCommandResponse(
        actionName,
        app,
        pickLocaleText(
          "已完成细节迁移（半径 {radius}px · 强度 {strength}% · {mode}），已将原图高频细节与 AI 低频合成。",
          "Detail Transfer complete (radius {radius}px · strength {strength}% · {mode}).",
          { radius: blurRadius, strength: detailStrength, mode: modeLabel }
        ),
        {
          blurRadius,
          detailStrength,
          outputMode,
          sourceLayerId,
          resultLayerId,
          groupId,
          lowLayerId: aiLowLayerId,
          highLayerId: origHighLayerId,
          frequencyMethod,
          bitDepth,
          maskInherited
        }
      );
    }
    case "glow":
    case "glowPreviewStart":
    case "glowPreviewUpdate":
    case "glowPreviewCommit":
    case "glowPreviewCancel": {
      const config = getGlowConfig(payload);
      const originalDocument = document;
      let importedLayer = null;
      let sourceLayerId = 0;

      if (actionName === "glowPreviewCancel") {
        await clearGlowPreviewLayer(app, action, originalDocument);
        resetGlowPreviewSessionState();
        return buildToolCommandResponse(actionName, app, "已清理辉光预览层。");
      }

      if (actionName === "glowPreviewStart") {
        if (Number(glowPreviewSession.documentId) && Number(glowPreviewSession.documentId) !== Number(originalDocument.id)) {
          await clearGlowPreviewLayer(app, action, originalDocument);
          resetGlowPreviewSessionState();
        }
        glowPreviewSession.documentId = Number(originalDocument.id) || 0;
        glowPreviewSession.sourceLayerId = isGeneratedGlowLayerName(getActiveLayerName(app))
          ? await selectGlowSourceLayer(app, action)
          : getActiveLayerId(app);
      }

      if (actionName === "glowPreviewUpdate" || actionName === "glowPreviewStart") {
        if (Number(glowPreviewSession.documentId) && Number(glowPreviewSession.documentId) !== Number(originalDocument.id)) {
          glowPreviewSession.documentId = Number(originalDocument.id) || 0;
        }
        await clearGlowPreviewLayer(app, action, originalDocument);
        importedLayer = await createGlowLayerFromDocument(
          { ...config, layerName: GLOW_PREVIEW_LAYER_NAME },
          app,
          originalDocument,
          action,
          constants.SaveOptions || {},
          {
            previewMaxEdge: getGlowPreviewMaxEdge(config),
            sourceLayerId: glowPreviewSession.sourceLayerId
          }
        );
        glowPreviewSession.documentId = Number(originalDocument.id) || 0;
        glowPreviewSession.previewLayerId = Number((importedLayer && importedLayer.id) || getActiveLayerId(app) || 0);
        return buildToolCommandResponse(actionName, app, `已更新辉光预览：强度 ${config.strength}% / 半径 ${config.radius} / 阈值 ${config.threshold}%。`, {
          layerName: GLOW_PREVIEW_LAYER_NAME,
          layerId: glowPreviewSession.previewLayerId,
          brightnessBias: config.brightnessBias
        });
      }

      if (actionName === "glowPreviewCommit") {
        if (Number(glowPreviewSession.documentId) === Number(originalDocument.id)) {
          const sourceLayerId = Number(glowPreviewSession.sourceLayerId) || 0;
          await clearGlowPreviewLayer(app, action, originalDocument);
          if (sourceLayerId > 0) {
            try {
              await selectLayerById(action, sourceLayerId);
            } catch (_) {}
          }
          resetGlowPreviewSessionState();
          importedLayer = await createGlowLayerFromDocument(
            config,
            app,
            originalDocument,
            action,
            constants.SaveOptions || {},
            {
              previewMaxEdge: 0,
              sourceLayerId
            }
          );
          const committedLayerId = Number((importedLayer && importedLayer.id) || getActiveLayerId(app) || 0);
          return buildToolCommandResponse(actionName, app, `已按全分辨率生成 ${config.layerName}。`, {
            layerName: config.layerName,
            style: config.style,
            strength: config.strength,
            radius: config.radius,
            threshold: config.threshold,
            saturation: config.saturation,
            brightnessBias: config.brightnessBias,
            layerId: committedLayerId
          });
        }
        sourceLayerId = await selectGlowSourceLayer(app, action);
        await clearGlowPreviewLayer(app, action, originalDocument);
        resetGlowPreviewSessionState();
      }

      if (actionName === "glow") {
        sourceLayerId = await selectGlowSourceLayer(app, action);
        await clearGlowPreviewLayer(app, action, originalDocument);
        resetGlowPreviewSessionState();
      }

      importedLayer = await createGlowLayerFromDocument(
        config,
        app,
        originalDocument,
        action,
        constants.SaveOptions || {},
        {
          previewMaxEdge: 0,
          sourceLayerId
        }
      );

      const activeLayer = app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
      const resultLayerName = String((importedLayer && importedLayer.name) || (activeLayer && activeLayer.name) || config.layerName);
      const resultLayerId = Number((importedLayer && importedLayer.id) || (activeLayer && activeLayer.id) || 0) || 0;
      if (actionName === "glow" && sourceLayerId > 0) {
        try {
          await selectLayerById(action, sourceLayerId);
        } catch (_) {}
      }
      return buildToolCommandResponse(actionName, app, `Created rebuilt glow layer from isolated highlight source: strength ${config.strength}%, radius ${config.radius}, threshold ${config.threshold}%.`, {
        layerName: resultLayerName,
        style: config.style,
        strength: config.strength,
        radius: config.radius,
        threshold: config.threshold,
        saturation: config.saturation,
        brightnessBias: config.brightnessBias,
        coreRadius: config.coreRadius,
        bloomRadius: config.bloomRadius,
        coreOpacity: config.glowOpacities[0],
        bloomOpacity: config.glowOpacities[config.glowOpacities.length - 1],
        layerId: resultLayerId,
        sourceLayerId
      });
    }
    default:
      throw new Error(`Unsupported tool action: ${actionName}`);
  }
}

export async function runToolActionByName(payload, context, onProgress) {
  const { photoshop, app, document } = context;
  const core = photoshop.core;
  const action = photoshop.action;
  const constants = photoshop.constants || {};
  const actionName = String(payload.action || "").trim();

  if (!actionName) throw new Error("Tool action is missing");

  if (actionName === "blendMatchFaceAsset") return readFaceAssetChunk(payload);

  if (actionName === "colorGlaze") {
    return applyColorGlaze(payload, context, {
      onProgress,
      findVisibleTopObservationLayers, isObservationLayerName, moveLayerRelative, addBlackHideAllMask, resetDefaultColors
    });
  }

  if (actionName === "blendMatch") {
    return blendMatchActiveLayer(payload, context);
  }

  if (actionName === "blendMatchPreview") {
    return previewBlendMatchActiveLayer(payload, context);
  }

  if (actionName === "blendMatchPreviewSamples") {
    return previewBlendMatchSamplesActiveLayer(payload, context);
  }

  if (actionName === "blendMatchPreviewPlan") {
    return hydrateBlendMatchPreviewPlan(payload, context);
  }

  const dialogResult = await runDialogToolAction(actionName, payload, core, action, app);
  if (dialogResult) return dialogResult;

  const selectionResult = await runSelectionBasedToolAction(actionName, core, action, app, document);
  if (selectionResult) return selectionResult;

  if (actionName === "detailTransfer") {
    return core.executeAsModal(async (execution) => {
      const id = Number(payload.documentId || document.id);
      const target = Number(app.activeDocument?.id) === id ? app.activeDocument : await activateDocument(app, action, id);
      const hostControl = execution && execution.hostControl && typeof execution.hostControl.suspendHistory === "function"
        ? execution.hostControl
        : null;
      const history = hostControl
        ? await hostControl.suspendHistory({ documentID: target.id, name: "像素起子 · 细节迁移" })
        : null;
      let commit = false;
      try {
        let channelName = "";
        if (ensureSelectionExists(target) && target.selection && typeof target.selection.save === "function") {
          channelName = "PixelRunner Selection " + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
          await target.selection.save(channelName);
          await selectChannel(action, getDocumentCompositeChannelName(target));
        }
        const result = await runModalToolAction(actionName, { ...payload, detailSelectionChannel: channelName }, app, target, action, constants, photoshop.imaging, execution);
        if (channelName && target.channels && typeof target.channels.getByName === "function") {
          const channel = target.channels.getByName(channelName);
          await target.selection.load(channel);
          await channel.remove();
        }
        commit = true;
        return result;
      } finally {
        if (hostControl && history) {
          await hostControl.resumeHistory(history, commit);
        }
      }
    }, { commandName: "像素起子 · 细节迁移" });
  }
  return core.executeAsModal(async () => {
    return runModalToolAction(actionName, payload, app, document, action, constants);
  }, {
    commandName: `PixelRunner Tool: ${actionName}`
  });
}
