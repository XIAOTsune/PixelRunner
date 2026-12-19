import { checkedBatchPlay } from "./commands.js";
import { ensureSelectionExists } from "./document.js";
import { assertBatchPlaySucceeded } from "./commands.js";
import { pickLocaleText, t } from "../../shared/i18n.js";
import { buildToolCommandResponse, clampNumber, duplicateActiveLayer, applyGaussianBlur, applyMedianBlur,
  applySurfaceBlur, applyHighPass, getDocumentCompositeChannelName, isBatchPlayErrorResult,
  makeEmptyPixelLayer, setActiveLayerClippingMask, setLayerClippingMaskById, toLayerArray,
  findDocumentLayerById, requireDocumentLayerById, moveLayerRelative, createLayerGroupFromLayerIds,
  getDocumentBitDepth, setActiveLayerStyle, renameActiveLayer, selectLayerById, deleteLayerById,
  clearSelection, selectChannel, getActiveLayerId } from "./tool-common.js";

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

export async function applyFrequencySeparationImage(action, app, document, constants, lowLayerId, highLayerId, lowLayerDisplayName, bitDepth) {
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

export async function ensureLayerVisible(action, layer) {
  if (!layer || layer.visible !== false) return;
  try {
    layer.visible = true;
    return;
  } catch (_) {}
  try {
    await checkedBatchPlay(action, [{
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

export async function orderFrequencySeparationLayers(document, constants, layerIds) {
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

export async function setActiveLayerLocked(action, locked, targetLayer = null) {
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
    await checkedBatchPlay(action, [{
      _obj: nextVisible ? "show" : "hide",
      null: [{ _ref: "layer", _id: Number(layer.id) }],
      _options: { dialogOptions: "dontDisplay" }
    }], {});
  } catch (_) {}
}

async function setActiveLayerLabelColor(action, colorName = OBSERVER_LAYER_LABEL_COLOR) {
  try {
    await checkedBatchPlay(action, [{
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

export async function resetDefaultColors(action, { whiteForeground = false } = {}) {
  try {
    await checkedBatchPlay(action, [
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

export async function addBlackHideAllMask(action) {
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

export async function runRetouchTool(actionName, payload, app, document, action, constants) {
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
    default:
      throw new Error(`Unsupported tool action: ${actionName}`);
  }
}
