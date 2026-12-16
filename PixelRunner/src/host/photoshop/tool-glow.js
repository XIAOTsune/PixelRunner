import { activateDocument } from "./document.js";
import { buildToolCommandResponse, clampNumber, roundToTenth, applyGaussianBlur, getDocumentPixelSize,
  getDocumentResolutionValue, createTransparentTempDocument, duplicateDocument,
  resizeDocumentToLongEdge, resizeDocumentToSize, normalizeWorkingDocumentBitDepth,
  applyExposureIsolation, applyHueSaturation, applyVibrance, applyLevelsOutput, applyCompositeLevels,
  setActiveLayerStyle, renameActiveLayer, selectRelativeLayer, selectLayerById, activateDocumentByRef,
  ensureActiveDocumentRef, runOnDocument, deleteLayerByName, deleteLayerById, parseLayerBounds,
  getBoundsCenter, transformLayerScale, transformLayerOffset, selectChannel, mergeVisibleLayers,
  getActiveLayerId, getActiveLayerName } from "./tool-common.js";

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

export async function runGlowTool(actionName, payload, app, document, action, constants) {
  switch (actionName) {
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
