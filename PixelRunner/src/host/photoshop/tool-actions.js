import { withHistory } from "./commands.js";
import { activateDocument, ensureSelectionExists } from "./document.js";
import { applyColorGlaze } from "./color-glaze.js";
import { readFaceAssetChunk, blendMatchActiveLayer, hydrateBlendMatchPreviewPlan, previewBlendMatchActiveLayer,
  previewBlendMatchSamplesActiveLayer } from "./blend-match.js";
import { getDocumentCompositeChannelName, moveLayerRelative, selectChannel } from "./tool-common.js";
import { runDialogToolAction, runSelectionBasedToolAction } from "./tool-filters.js";
import { isObservationLayerName, findVisibleTopObservationLayers, resetDefaultColors, addBlackHideAllMask,
  runRetouchTool } from "./tool-retouch.js";
import { runDetailTool } from "./tool-detail.js";
import { runGlowTool } from "./tool-glow.js";
export { isObservationLayerName, findVisibleTopObservationLayers, setLayerVisible } from "./tool-retouch.js";
export { analyzeDetailTransferStack, detectLayerHasUserMask, copyUserMaskBetweenLayers } from "./tool-detail.js";

async function runModalToolAction(actionName, payload, app, document, action, constants, imaging, execution) {
  switch (actionName) {
    case "observerLayer":
    case "saturationObserverLayer":
    case "colorCastObserverLayer":
    case "clippingObserverLayer":
    case "neutralGrayLayer":
    case "dodgeBurnCurves":
    case "localHighPassSharpen":
    case "stampVisible":
    case "frequencySeparation":
      return runRetouchTool(actionName, payload, app, document, action, constants);
    case "detailTransfer":
      return runDetailTool(actionName, payload, app, document, action, constants, imaging, execution);
    case "glow":
    case "glowPreviewStart":
    case "glowPreviewUpdate":
    case "glowPreviewCommit":
    case "glowPreviewCancel":
      return runGlowTool(actionName, payload, app, document, action, constants);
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
  const commandName = `PixelRunner Tool: ${actionName}`;
  return core.executeAsModal(execution => withHistory(execution, document.id, commandName,
    () => runModalToolAction(actionName, payload, app, document, action, constants)
  ), { commandName });
}
