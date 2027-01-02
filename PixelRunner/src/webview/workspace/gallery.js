import { pickLocaleText } from "../../shared/i18n.js";
import { getLocalResultPreview, isThirdPartyTaskRecord, isComfyTaskRecord, isThirdPartyRunPayload,
  isComfyRunPayload, getValidTaskOutputs } from "./task-model.js";

export function createGallery({
  modules, getRunningTasks, captureSourceDocumentInfo, getImageAssetPreviewSrc,
  upsertRunningTask, autoPlaceTaskOutputs, markAutoPlacementFailed,
  autoPlaceResult
}) {
  function collectPrimaryInputPreviewSrc(payload) {
    if (typeof (payload && payload._originalPreviewSrc) === "string") return payload._originalPreviewSrc;
    const state = modules.state && modules.state.state;
    const formValues = (payload && payload.inputs) || (state && state.formValues) || {};
    const app = (payload && payload.app) || (state && state.currentApp);
    if (app && Array.isArray(app.inputs)) {
      const firstImageInput = app.inputs.find((inp) => inp && (inp.type === "image" || inp.type === "file"));
      if (firstImageInput) {
        const asset = formValues[firstImageInput.key];
        const preview = getImageAssetPreviewSrc(asset);
        if (preview) return preview;
      }
    }
    const payloadInputs = (payload && payload.inputs) || {};
    for (const val of Object.values(payloadInputs)) {
      if (val && typeof val === "object") {
        const src = getImageAssetPreviewSrc(val);
        if (src) return src;
      }
      if (typeof val === "string" && val.startsWith("data:image/")) return val;
    }
    if (payload && payload.boundImages && typeof payload.boundImages === "object") {
      for (const val of Object.values(payload.boundImages)) {
        if (!val || typeof val !== "object") continue;
        if (String(val.filename || "").toLowerCase() === "pixelrunner_empty_slot.png") continue;
        const src = getImageAssetPreviewSrc(val);
        if (src) return src;
      }
    }
    if (payload && payload.fallbackImage && typeof payload.fallbackImage === "object") {
      const src = getImageAssetPreviewSrc(payload.fallbackImage);
      if (src) return src;
    }
    return "";
  }

  function extractPromptSummaryFromPayload(payload) {
    const inputs = (payload && payload.inputs) || {};
    if (typeof inputs.prompt === "string" && inputs.prompt.trim()) return inputs.prompt.trim();
    for (const [k, v] of Object.entries(inputs)) {
      if (typeof v === "string" && v.trim() && /prompt|text|desc|提示/i.test(k)) {
        return v.trim();
      }
    }
    return "";
  }

  function recordResultToGallery(result, payload, { returned = false, deferRemoteThumbnail = false } = {}) {
    if (!modules.resultGallery || typeof modules.resultGallery.addTaskResults !== "function") return [];
    const engine = isComfyRunPayload(payload)
      ? "comfyui"
      : isThirdPartyRunPayload(payload)
        ? "thirdParty"
        : "runninghub";
    const appName = String((result && result.appName) || (payload && payload.appName) || "AI 任务");
    const promptSummary = extractPromptSummaryFromPayload(payload);
    const originalPreviewSrc = String((payload && payload._originalPreviewSrc) || collectPrimaryInputPreviewSrc(payload) || "");
    const batchGroupId = String((payload && payload._batchGroupId) || "");
    const batchIndex = Number(payload && payload._batchIndex) || 0;
    const batchTotal = Number(payload && payload._batchTotal) || 1;
    const galleryOptions = deferRemoteThumbnail ? { deferRemoteThumbnail: true } : {};
    const multiOutputs = Array.isArray(result && result.outputs)
      ? result.outputs.filter((item) => item && (String(item.filePath || "").trim() || String(item.previewDataUrl || "").trim() || String(item.dataUrl || "").trim() || String(item.outputUrl || "").trim()))
      : [];

    if (multiOutputs.length > 0) {
      return modules.resultGallery.addTaskResults(
        multiOutputs.map((item, idx) => ({
          taskId: String((result && result.taskId) || ""),
          outputIndex: idx,
          batchGroupId: batchGroupId || (multiOutputs.length > 1 ? String((result && result.taskId) || "") : ""),
          batchIndex: batchTotal > 1 ? batchIndex : idx + 1,
          batchTotal: batchTotal > 1 ? batchTotal : multiOutputs.length,
          engine,
          appName,
          promptSummary,
          label: item.filename || (multiOutputs.length > 1 ? `#${idx + 1}` : ""),
          outputUrl: String(item.outputUrl || "").trim(),
          dataUrl: String(item.dataUrl || "").trim(),
          mimeType: item.mimeType,
          thumbnailSrc: item.thumbnailSrc || "",
          previewDataUrl: String(item.previewDataUrl || "").trim(),
          filePath: String(item.filePath || "").trim(),
          resultImage: item.resultImage || null,
          originalPreviewSrc,
          sourceDocument: result.sourceDocument || null,
          returned: returned || item.placed === true
        })),
        galleryOptions
      );
    }

    const matchedTask = result?.taskId
      ? getRunningTasks().find((t) => String(t.taskId || "") === String(result.taskId) || String(t.remoteTaskId || "") === String(result.taskId))
      : null;
    return modules.resultGallery.addTaskResults([
      {
        taskId: String((result && result.taskId) || ""),
        outputIndex: 0,
        batchGroupId,
        batchIndex,
        batchTotal,
        engine,
        appName,
        promptSummary,
        outputUrl: String((result && result.outputUrl) || "").trim(),
        dataUrl: String((result && result.dataUrl) || "").trim(),
        mimeType: result?.mimeType,
        thumbnailSrc: result?.thumbnailSrc || matchedTask?.thumbnailSrc || "",
        previewDataUrl: String((result && result.previewDataUrl) || "").trim(),
        filePath: String((result && result.filePath) || "").trim(),
        resultImage: (result && result.resultImage) || null,
        originalPreviewSrc,
        sourceDocument: (result && result.sourceDocument) || null,
        returned
      }
    ], galleryOptions);
  }

  async function placeGalleryItem(item, { targetMode = "source" } = {}) {
    if (!item || typeof item !== "object") return { placed: false };
    if (item.restored) targetMode = "active";
    const matchedTask = item.taskId
      ? getRunningTasks().find((t) => String(t.taskId || "") === String(item.taskId) || String(t.remoteTaskId || "") === String(item.taskId))
      : null;
    const taskIdToSync = matchedTask ? String(matchedTask.taskId || "") : "";

    if (!modules.runtime.isPluginRuntime()) {
      const settings = modules.state.state.settings || {};
      const blendOn = Boolean(modules.blendMatch && modules.blendMatch.getSettings && modules.blendMatch.getSettings().autoEnabled);
      const detailOn = settings.autoDetailTransferEnabled === true;
      const chain = [
        targetMode === "active" ? "贴到当前文档" : "贴回原选区",
        blendOn ? "对齐校色" : "",
        detailOn ? `细节迁移(${settings.autoDetailTransferRadius || 5}px)` : ""
      ].filter(Boolean).join(" → ");
      modules.ui.logToWorkspace(`[演示] 已执行画廊回贴链路：${chain}（${item.appName}${item.label ? ` · ${item.label}` : ""}）`, "success");
      if (taskIdToSync) {
        upsertRunningTask({
          taskId: taskIdToSync,
          status: "succeeded",
          galleryPlaced: true,
          detail: `[演示] 已从画廊执行：${chain}。`,
          placementRetryable: false,
          placementErrorType: ""
        });
      }
      return { placed: true, demo: true };
    }

    const sourceDoc = targetMode === "active"
      ? await captureSourceDocumentInfo()
      : item.sourceDocument || null;
    if (targetMode === "active" && !sourceDoc?.hasActiveDocument) {
      throw new Error(pickLocaleText("请先打开要贴入的 Photoshop 文档。", "Open a Photoshop document before placing this result."));
    }

    if (taskIdToSync) {
      upsertRunningTask({
        taskId: taskIdToSync,
        status: "placing",
        detail: targetMode === "active" ? "正在从画廊贴到当前文档..." : "正在从画廊贴回原选区...",
        placementRetryable: false,
        placementErrorType: ""
      });
    }

    try {
      const response = await autoPlaceResult({
        appName: item.appName || "返图画廊",
        sourceDocument: sourceDoc,
        outputUrl: item.outputUrl || "",
        dataUrl: item.dataUrl || "",
        filePath: item.filePath || "",
        previewDataUrl: getLocalResultPreview(item),
        outputIndex: item.outputIndex,
        resultImage: item.resultImage || null,
        taskId: item.taskId || "",
        layerNameSuffix: Number(item.batchTotal) > 1 && Number.isFinite(Number(item.outputIndex)) ? `#${Number(item.outputIndex) + 1}` : "",
        allowDuplicatePlacement: true
      }, { skipTaskStatusUpdate: true });

      if (response && response.queued) {
        if (taskIdToSync) {
          upsertRunningTask({
            taskId: taskIdToSync,
            status: response.phase === "download" ? "downloading" : "placing",
            detail: response.message || "返图暂未成功，稍后会自动继续。",
            placementErrorType: response.phase === "download" ? "result-download" : "photoshop-busy"
          });
        }
        return response;
      }

      if (taskIdToSync) {
        const fusionSuffix = response && response.blendMatch && response.blendMatch.ok ? "，对齐与校色完成" : "";
        const detailSuffix = response && response.detailTransfer && response.detailTransfer.ok !== false ? "，细节迁移完成" : "";
        const currentOutputs = Array.isArray(matchedTask && matchedTask.outputs)
          ? matchedTask.outputs.map((entry) => (entry && typeof entry === "object" ? { ...entry } : entry))
          : [];
        const outputIdx = Number.isFinite(Number(item.outputIndex)) ? Number(item.outputIndex) : 0;
        if (currentOutputs[outputIdx] && typeof currentOutputs[outputIdx] === "object") {
          currentOutputs[outputIdx].placed = true;
        }
        upsertRunningTask({
          taskId: taskIdToSync,
          status: "succeeded",
          galleryPlaced: true,
          outputs: currentOutputs.length > 0 ? currentOutputs : undefined,
          detail: response && response.documentId
            ? `已从画廊贴回 Photoshop 文档 #${response.documentId}${fusionSuffix}${detailSuffix}。`
            : `已从画廊贴回 Photoshop${fusionSuffix}${detailSuffix}。`,
          placementRetryable: false,
          placementErrorType: "",
          placementRetryAt: 0,
          placementRetryCount: 0
        });
      }
      return response;
    } catch (error) {
      if (taskIdToSync) {
        markAutoPlacementFailed(taskIdToSync, error, { appName: item.appName || (matchedTask && matchedTask.appName) || "", log: false });
      }
      throw error;
    }
  }

  function restoreTaskIntoGallery(task) {
    if (!task || !modules.resultGallery) return null;
    const taskId = String(task.remoteTaskId || task.taskId || "").trim();
    const existing = typeof modules.resultGallery.findItemByTaskId === "function"
      ? modules.resultGallery.findItemByTaskId(taskId) || modules.resultGallery.findItemByTaskId(task.taskId)
      : null;
    if (existing) return existing;

    const engine = isComfyTaskRecord(task)
      ? "comfyui"
      : isThirdPartyTaskRecord(task)
        ? "thirdParty"
        : "runninghub";
    const outputs = Array.isArray(task.outputs)
      ? task.outputs.filter((item) => item && (String(item.filePath || "").trim() || String(item.previewDataUrl || "").trim() || String(item.dataUrl || "").trim() || String(item.outputUrl || "").trim()))
      : [];

    const added = outputs.length > 0
      ? modules.resultGallery.addTaskResults(
          outputs.map((out, idx) => ({
            taskId: taskId || String(task.taskId || ""),
            outputIndex: idx,
            batchGroupId: outputs.length > 1 ? taskId : "",
            batchIndex: idx + 1,
            batchTotal: outputs.length,
            engine,
            appName: String(task.appName || "AI 任务"),
            promptSummary: String(task.promptSummary || ""),
            label: out.filename || (outputs.length > 1 ? `#${idx + 1}` : ""),
            outputUrl: String(out.outputUrl || "").trim(),
            dataUrl: String(out.dataUrl || "").trim(),
            mimeType: out.mimeType,
            thumbnailSrc: out.thumbnailSrc || "",
            previewDataUrl: String(out.previewDataUrl || "").trim(),
            filePath: String(out.filePath || "").trim(),
            resultImage: out.resultImage || null,
            originalPreviewSrc: String(task.originalPreviewSrc || ""),
            sourceDocument: task.sourceDocument || null,
            returned: out.placed === true || task.galleryPlaced === true
          }))
        )
      : modules.resultGallery.addTaskResults([
          {
            taskId: taskId || String(task.taskId || ""),
            outputIndex: 0,
            engine,
            appName: String(task.appName || "AI 任务"),
            promptSummary: String(task.promptSummary || ""),
            outputUrl: String(task.outputUrl || "").trim(),
            dataUrl: String(task.dataUrl || "").trim(),
            mimeType: task.mimeType,
            thumbnailSrc: task.thumbnailSrc || "",
            previewDataUrl: String(task.previewDataUrl || "").trim(),
            filePath: String(task.filePath || "").trim(),
            resultImage: task.resultImage || null,
            originalPreviewSrc: String(task.originalPreviewSrc || ""),
            sourceDocument: task.sourceDocument || null,
            returned: task.galleryPlaced === true
          }
        ]);
    return Array.isArray(added) && added.length > 0 ? added[0] : null;
  }

  async function placeSucceededTaskOutputById(taskId, outputIndex = 0) {
    const normalizedTaskId = String(taskId || "").trim();
    const task = getRunningTasks().find((item) => String(item.taskId || "") === normalizedTaskId);
    if (!task) throw new Error("未找到对应任务记录");
    const validOutputs = getValidTaskOutputs(task);
    const idx = Math.max(0, Math.min(Math.max(0, validOutputs.length - 1), Number(outputIndex) || 0));
    const chosen = validOutputs[idx];
    if (!chosen) return placeSucceededTaskById(normalizedTaskId);

    restoreTaskIntoGallery(task);
    const galleryItem = modules.resultGallery && typeof modules.resultGallery.findItemByTaskId === "function"
      ? modules.resultGallery.findItemByTaskId(task.remoteTaskId || task.taskId, idx) ||
        modules.resultGallery.findItemByTaskId(task.taskId, idx)
      : null;
    const targetItem = galleryItem || {
      taskId: String(task.remoteTaskId || task.taskId || ""),
      outputIndex: idx,
      batchTotal: validOutputs.length,
      appName: String(task.appName || ""),
      label: String(chosen.filename || `#${idx + 1}`),
      outputUrl: String(chosen.outputUrl || ""),
      dataUrl: String(chosen.dataUrl || ""),
      filePath: String(chosen.filePath || ""),
      previewDataUrl: getLocalResultPreview(chosen),
      resultImage: chosen.resultImage || null,
      sourceDocument: task.sourceDocument || null
    };
    const res = await placeGalleryItem(targetItem, { targetMode: "source" });
    if (res && res.placed !== false && galleryItem && modules.resultGallery && typeof modules.resultGallery.markItemReturned === "function") {
      modules.resultGallery.markItemReturned(galleryItem.id, true);
    }
    return res;
  }

  async function placeSucceededTaskById(taskId) {
    const normalizedTaskId = String(taskId || "").trim();
    const task = getRunningTasks().find((item) => String(item.taskId || "") === normalizedTaskId);
    if (!task) throw new Error("未找到对应任务记录");
    const validOutputs = getValidTaskOutputs(task);
    if (validOutputs.length > 1) {
      const remoteTaskId = String(task.remoteTaskId || task.taskId || "").trim();
      upsertRunningTask({
        taskId: normalizedTaskId,
        status: "placing",
        detail: `正在将全部 ${validOutputs.length} 张结果贴回 Photoshop...`,
        placementRetryable: false,
        placementErrorType: ""
      });
      try {
        const res = await autoPlaceTaskOutputs({
          appName: String(task.appName || ""),
          sourceDocument: task.sourceDocument || null,
          outputUrl: String(task.outputUrl || ""),
          dataUrl: String(task.dataUrl || ""),
          filePath: String(task.filePath || ""),
          outputs: validOutputs,
          resultImage: task.resultImage || null,
          taskId: remoteTaskId
        }, {
          provider: task.provider || "",
          appName: task.appName || "",
          inputs: { model: task.model || "" }
        }, { allowDuplicatePlacement: true });
        if (res && res.queued) {
          upsertRunningTask({
            taskId: normalizedTaskId,
            status: res.phase === "download" ? "downloading" : "placing",
            detail: res.message || "返图暂未成功，稍后会自动继续。",
            placementErrorType: res.phase === "download" ? "result-download" : "photoshop-busy"
          });
          return res;
        }
        const placedIndices = new Set(Array.isArray(res && res.placedIndices) ? res.placedIndices : []);
        const nextOutputs = (Array.isArray(task.outputs) ? task.outputs : []).map((entry, idx) =>
          entry && typeof entry === "object"
            ? { ...entry, placed: entry.placed === true || placedIndices.has(idx) || Boolean(res && res.placed) }
            : entry
        );
        if (modules.resultGallery && typeof modules.resultGallery.markTaskReturned === "function") {
          modules.resultGallery.markTaskReturned(remoteTaskId, true);
        }
        upsertRunningTask({
          taskId: normalizedTaskId,
          status: "succeeded",
          galleryPlaced: true,
          outputs: nextOutputs,
          detail: `已将全部 ${Number(res && res.placedCount) || validOutputs.length} 张结果贴回 Photoshop。`,
          placementRetryable: false,
          placementErrorType: "",
          placementRetryAt: 0,
          placementRetryCount: 0
        });
        return res;
      } catch (error) {
        markAutoPlacementFailed(normalizedTaskId, error, { appName: String(task.appName || ""), log: false });
        throw error;
      }
    }

    const restored = restoreTaskIntoGallery(task);
    if (restored) {
      const res = await placeGalleryItem(restored, { targetMode: "source" });
      if (res && res.placed !== false && modules.resultGallery && typeof modules.resultGallery.markItemReturned === "function") {
        modules.resultGallery.markItemReturned(restored.id, true);
      }
      return res;
    }
    return placeGalleryItem({
      taskId: String(task.remoteTaskId || task.taskId || ""),
      outputIndex: 0,
      appName: String(task.appName || ""),
      outputUrl: String(task.outputUrl || ""),
      dataUrl: String(task.dataUrl || ""),
      filePath: String(task.filePath || ""),
      previewDataUrl: getLocalResultPreview(task),
      resultImage: task.resultImage || null,
      sourceDocument: task.sourceDocument || null
    }, { targetMode: "source" });
  }

  return {
    collectPrimaryInputPreviewSrc, extractPromptSummaryFromPayload,
    recordResultToGallery, placeGalleryItem, restoreTaskIntoGallery,
    placeSucceededTaskOutputById, placeSucceededTaskById
  };
}
