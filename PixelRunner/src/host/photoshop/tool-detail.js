import { createDetailCompensation } from "./detail-compensation.js";
import { normalizeDetailTransferOutputMode } from "../../shared/detail-mode.js";
import { ensureSelectionExists, getSelectionBounds, selectBoundsForMask } from "./document.js";
import { copyDetailTiles, detailRegion } from "./detail-region.js";
import { assertBatchPlaySucceeded } from "./commands.js";
import { pickLocaleText, t } from "../../shared/i18n.js";
import { buildToolCommandResponse, clampNumber, duplicateActiveLayer, applyGaussianBlur,
  getDocumentCompositeChannelName, setActiveLayerClippingMask, toLayerArray, findDocumentLayerById,
  requireDocumentLayerById, moveLayerRelative, createLayerGroupFromLayerIds, getDocumentBitDepth,
  setActiveLayerStyle, renameActiveLayer, selectLayerById, activateDocumentByRef, deleteLayerById,
  clearSelection, selectChannel, getActiveLayerId } from "./tool-common.js";
import { applyFrequencySeparationImage, ensureLayerVisible, orderFrequencySeparationLayers,
  setActiveLayerLocked, setLayerVisible } from "./tool-retouch.js";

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

export async function runDetailTool(actionName, payload, app, document, action, constants, imaging, execution) {
  switch (actionName) {
    case "detailTransfer": {
      const blurRadius = clampNumber(payload.blurRadius ?? payload.radius, 1, 30, 5);
      const detailStrength = clampNumber(payload.detailStrength ?? payload.strength, 10, 100, 100);
      const outputMode = normalizeDetailTransferOutputMode(payload.outputMode);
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
      if (outputMode === "compensation") {
        const resultLayerId = await createDetailCompensation({
          document, action, constants, imaging, execution, stack, bounds: region?.bounds,
          radius: blurRadius, strength: detailStrength, selectionChannel: payload.detailSelectionChannel,
          useSelection: Boolean(manualSelection)
        });
        const message = resultLayerId
          ? pickLocaleText("已创建细节补偿层，原 AI 图层保持不变。", "Created a clipped detail layer. The AI layer is unchanged.")
          : pickLocaleText("未检测到需要补偿的纹理，已保留原图层。", "No missing texture detected. The original layer is unchanged.");
        return buildToolCommandResponse(actionName, app, message, {
          outputMode, blurRadius, detailStrength, sourceLayerId, resultLayerId, bitDepth,
          skipped: !resultLayerId, frequencyMethod: "multiband-residual"
        });
      }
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
    default:
      throw new Error(`Unsupported tool action: ${actionName}`);
  }
}
