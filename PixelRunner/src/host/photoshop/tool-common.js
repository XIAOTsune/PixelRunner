import { activateDocument, getDocumentInfo } from "./document.js";
import { assertBatchPlaySucceeded } from "./commands.js";

export function buildToolCommandResponse(actionName, app, message, extra = {}) {
  return {
    ok: true,
    action: actionName,
    document: getDocumentInfo(app.activeDocument),
    message,
    ...extra
  };
}

export function clampNumber(value, min, max, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function roundToTenth(value, min = 0.1) {
  return Math.max(min, Number(Number(value).toFixed(1)));
}

export async function duplicateActiveLayer(action, layerName) {
  const result = await action.batchPlay([{
    _obj: "duplicate",
    _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
    name: layerName
  }], {});
  return Array.isArray(result) ? result[0] : null;
}

export async function applyGaussianBlur(action, radius) {
  const result = await action.batchPlay([{
    _obj: "gaussianBlur",
    radius: { _unit: "pixelsUnit", _value: radius },
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  assertBatchPlaySucceeded(result, "Gaussian Blur");
  return result;
}

export async function applyMedianBlur(action, radius) {
  const result = await action.batchPlay([{
    _obj: "median",
    radius: { _unit: "pixelsUnit", _value: Math.max(1, Math.round(radius)) },
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  assertBatchPlaySucceeded(result, "Median");
  return result;
}

export async function applySurfaceBlur(action, radius, threshold = 15) {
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

export async function applyHighPass(action, radius) {
  const result = await action.batchPlay([{
    _obj: "highPass",
    radius: { _unit: "pixelsUnit", _value: radius },
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  assertBatchPlaySucceeded(result, "High Pass");
  return result;
}

export function getDocumentCompositeChannelName(doc) {
  const raw = doc && doc.mode;
  const text = String(raw && (raw._value ?? raw.value ?? raw) || "").toLowerCase();
  if (text.includes("cmyk")) return "CMYK";
  if (text.includes("gray") || text.includes("grey")) return "black";
  if (text.includes("lab")) return "lab";
  return "RGB";
}

export function isBatchPlayErrorResult(result) {
  const first = Array.isArray(result) ? result[0] : null;
  return Boolean(first && first._obj === "error" && Number(first.result) !== 0);
}

export async function makeEmptyPixelLayer(action, layerName) {
  await action.batchPlay([{
    _obj: "make",
    _target: [{ _ref: "layer" }],
    using: {
      _obj: "layer",
      name: layerName
    }
  }], {});
}

export async function setActiveLayerClippingMask(action, enabled = true, targetLayer = null) {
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

export async function setLayerClippingMaskById(action, layerId, enabled = true, document = null) {
  const numericLayerId = Number(layerId);
  if (!(numericLayerId > 0)) return;
  await selectLayerById(action, numericLayerId);
  const targetLayer = document ? findDocumentLayerById(document, numericLayerId) : null;
  await setActiveLayerClippingMask(action, enabled, targetLayer);
}

export function toLayerArray(layers) {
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

export function findDocumentLayerById(document, layerId) {
  return findLayerByIdInLayers(document && document.layers, layerId);
}

export function requireDocumentLayerById(document, layerId, label) {
  const layer = findDocumentLayerById(document, layerId);
  if (!layer) throw new Error(`${label || "图层"}不可用，无法继续创建高低频图层组。`);
  return layer;
}

function getElementPlacement(constants, key, fallback) {
  return (constants && constants.ElementPlacement && constants.ElementPlacement[key]) || fallback;
}

export async function moveLayerRelative(layer, targetLayer, constants, placementKey) {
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

export async function createLayerGroupFromLayerIds(document, layerIds, groupName) {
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

export function getDocumentPixelSize(doc) {
  const width = Math.max(1, Number(doc && doc.width && (doc.width._value ?? doc.width.value ?? doc.width)) || 1);
  const height = Math.max(1, Number(doc && doc.height && (doc.height._value ?? doc.height.value ?? doc.height)) || 1);
  return { width, height };
}

export function getDocumentResolutionValue(doc) {
  const raw = doc && doc.resolution;
  const parsed = Number(raw && (raw._value ?? raw.value ?? raw));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 72;
}

export async function createTransparentTempDocument(app, action, name, size, resolution) {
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

export async function duplicateDocument(app, action, docRef, name, mergeLayers = false) {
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

export async function resizeDocumentToLongEdge(action, docRef, maxEdge) {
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

export async function resizeDocumentToSize(action, docRef, width, height) {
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

export function getDocumentBitDepth(doc) {
  const raw = doc && doc.bitsPerChannel;
  const numeric = Number(raw && (raw._value ?? raw.value ?? raw));
  if (Number.isFinite(numeric) && numeric > 0) return numeric;
  const text = String(raw && (raw._value ?? raw.value ?? raw) || "").toLowerCase();
  if (text.includes("thirty") || text.includes("32")) return 32;
  if (text.includes("sixteen") || text.includes("16")) return 16;
  if (text.includes("eight") || text.includes("8")) return 8;
  return 0;
}

export async function normalizeWorkingDocumentBitDepth(action, docRef) {
  const bitDepth = getDocumentBitDepth(docRef);
  if (!bitDepth || bitDepth <= 16) return bitDepth || 0;
  await action.batchPlay([{
    _obj: "convertMode",
    depth: 16,
    merge: false
  }], {});
  return 16;
}

export async function applyExposureIsolation(action, exposure, gammaCorrection) {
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

export async function applyHueSaturation(action, saturation) {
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

export async function applyVibrance(action, vibrance, saturation) {
  await action.batchPlay([{
    _obj: "vibrance",
    vibrance,
    saturation
  }], {});
}

export async function applyLevelsOutput(action, outputMax) {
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

export async function applyCompositeLevels(action, inputBlack, inputWhite, gamma = 1, outputBlack = 0, outputWhite = 255) {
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

export async function setActiveLayerStyle(action, opacity, blendModeValue) {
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

export async function renameActiveLayer(action, layerName) {
  await action.batchPlay([{
    _obj: "set",
    _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
    to: {
      _obj: "layer",
      name: layerName
    }
  }], {});
}

export async function selectRelativeLayer(action, ordinal) {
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

export async function selectLayerById(action, layerId) {
  await action.batchPlay([{
    _obj: "select",
    _target: [{ _ref: "layer", _id: layerId }],
    makeVisible: false
  }], {});
}

export async function activateDocumentByRef(app, action, docRef) {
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

export async function ensureActiveDocumentRef(app, action, docRef, label) {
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

export async function runOnDocument(app, action, docRef, label, operation) {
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

export async function deleteLayerByName(action, layerName) {
  try {
    await selectLayerByName(action, layerName);
    await deleteActiveLayer(action);
  } catch (_) {}
}

export async function deleteLayerById(action, layerId) {
  try {
    await action.batchPlay([{
      _obj: "delete",
      _target: [{ _ref: "layer", _id: layerId }]
    }], {});
  } catch (_) {}
}

export function parseLayerBounds(bounds) {
  if (!bounds || typeof bounds !== "object") return null;
  const left = Number(bounds.left && (bounds.left._value ?? bounds.left.value ?? bounds.left));
  const top = Number(bounds.top && (bounds.top._value ?? bounds.top.value ?? bounds.top));
  const right = Number(bounds.right && (bounds.right._value ?? bounds.right.value ?? bounds.right));
  const bottom = Number(bounds.bottom && (bounds.bottom._value ?? bounds.bottom.value ?? bounds.bottom));
  if (![left, top, right, bottom].every(Number.isFinite)) return null;
  return { left, top, right, bottom };
}

export function getBoundsCenter(bounds) {
  return {
    x: (Number(bounds.left) + Number(bounds.right)) / 2,
    y: (Number(bounds.top) + Number(bounds.bottom)) / 2
  };
}

export async function transformLayerScale(action, layerId, scaleXPercent, scaleYPercent) {
  await action.batchPlay([{
    _obj: "transform",
    _target: [{ _ref: "layer", _id: layerId }],
    freeTransformCenterState: { _enum: "quadCenterState", _value: "QCSAverage" },
    width: { _unit: "percentUnit", _value: scaleXPercent },
    height: { _unit: "percentUnit", _value: scaleYPercent },
    linked: false
  }], {});
}

export async function transformLayerOffset(action, layerId, dx, dy) {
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

export async function clearSelection(action) {
  await action.batchPlay([{
    _obj: "set",
    _target: [{ _ref: "channel", _property: "selection" }],
    to: { _enum: "ordinal", _value: "none" }
  }], {});
}

export async function selectChannel(action, channel) {
  await action.batchPlay([{
    _obj: "select",
    _target: [{ _ref: "channel", _enum: "channel", _value: channel }]
  }], {});
}

export async function mergeVisibleLayers(action) {
  await action.batchPlay([{
    _obj: "mergeVisible"
  }], {});
}

export function getActiveLayerId(app) {
  const activeLayer = app && app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
  const layerId = Number(activeLayer && activeLayer.id);
  return Number.isFinite(layerId) && layerId > 0 ? layerId : 0;
}

export function getActiveLayerName(app) {
  const activeLayer = app && app.activeDocument && app.activeDocument.activeLayers && app.activeDocument.activeLayers[0];
  return String((activeLayer && activeLayer.name) || "").trim();
}
