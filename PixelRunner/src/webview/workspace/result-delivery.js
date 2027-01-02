import { normalizeDetailTransferOutputMode } from "../../shared/detail-mode.js";
import { getNativeCloudErrorHint } from "../../shared/runninghub-error-hints.js";
import { stageBlobForPlacement, cachePanelResult } from "../placement-transfer.js";
import { isTaskPlacementRetryable, isTaskTargetDocumentUnavailable, getLocalResultPreview,
  hasResultReference, isLocalTaskId, isThirdPartyRunPayload, isNewApiMidjourneyImageTask,
  isComfyRunPayload, buildTaskStatusRequest, getValidTaskOutputs, getAutoPlacementErrorMessage,
  isAutoPlacementTargetDocumentError } from "./task-model.js";

export function createResultDelivery({
  global, modules, runState, getRunningTasks, logTask, decodeTransferChunkToUint8Array,
  updateRunButtonState, markLastResultPlaced, showLocalOriginal, setLastResult,
  refreshPhotoshopDocumentStatus, getResultDefaultLayerName, formatSelectionLabel,
  getDocumentCanvasBounds, upsertRunningTask, resolveTempPreviewSrc
}) {
  const AUTO_PLACEMENT_MAX_TEMP_FAILURES = 8;
  const AUTO_PLACEMENT_BLOCKED_MAX_WAIT_MS = 120000;
  const AUTO_PLACEMENT_RETRY_DELAYS_MS = Object.freeze([2000, 4000, 7000, 10000]);
  const RESULT_DOWNLOAD_MAX_TEMP_FAILURES = 4;
  const RESULT_DOWNLOAD_RETRY_DELAYS_MS = Object.freeze([5000, 15000, 30000]);
  let autoPlacementRetryTimer = 0;
  let autoPlacementRetryDueAt = 0;
  let autoPlacementProcessing = false;
  let resultDownloadRetryTimer = 0;
  let resultDownloadRetryDueAt = 0;
  let resultDownloadProcessing = false;
  let captureInFlightCount = 0;
  const pendingAutoPlacements = new Map();
  const pendingResultDownloads = new Map();

  function pauseAutoPlacementRetry() {
    if (autoPlacementRetryTimer) {
      window.clearTimeout(autoPlacementRetryTimer);
      autoPlacementRetryTimer = 0;
    }
    if (resultDownloadRetryTimer) {
      window.clearTimeout(resultDownloadRetryTimer);
      resultDownloadRetryTimer = 0;
    }
    captureInFlightCount += 1;
    runState.captureInProgress = true;
    updateRunButtonState();
  }

  function resumeAutoPlacementRetry() {
    captureInFlightCount = Math.max(0, captureInFlightCount - 1);
    runState.captureInProgress = captureInFlightCount > 0;
    updateRunButtonState();
    if (!runState.captureInProgress && pendingAutoPlacements.size > 0) {
      schedulePendingAutoPlacementRetry(2000);
    }
    if (!runState.captureInProgress && pendingResultDownloads.size > 0) {
      schedulePendingResultDownloadRetry(2000);
    }
  }

  function buildAutoPlacementPayload(result) {
    const sourceDocument = result && result.sourceDocument && typeof result.sourceDocument === "object" ? result.sourceDocument : null;
    const selectionBounds = sourceDocument && sourceDocument.selectionBounds ? sourceDocument.selectionBounds : null;
    const generativeFill = sourceDocument && sourceDocument.generativeFill && typeof sourceDocument.generativeFill === "object"
      ? sourceDocument.generativeFill
      : null;
    const ratioOffsetCorrection = sourceDocument && sourceDocument.ratioOffsetCorrection && sourceDocument.ratioOffsetCorrection.enabled === true
      ? sourceDocument.ratioOffsetCorrection
      : null;
    const documentBounds = getDocumentCanvasBounds(sourceDocument);
    const targetBounds = (generativeFill && generativeFill.contextBounds) || selectionBounds || documentBounds || null;
    const useFullDocumentBounds = !selectionBounds && !!documentBounds;
    return {
      url: result && result.outputUrl ? result.outputUrl : "",
      dataUrl: result && result.dataUrl ? result.dataUrl : "",
      filePath: result && result.filePath ? result.filePath : "",
      resultImage: result && result.resultImage && typeof result.resultImage === "object" ? result.resultImage : null,
      taskId: result && result.taskId ? result.taskId : "",
      placementJobKey: result && result.placementJobKey ? String(result.placementJobKey).trim() : "",
      allowDuplicatePlacement: result && result.allowDuplicatePlacement === true,
      downloadTimeoutMs: 120000,
      cleanupLocalSource: Boolean(result && result.cachedResult === true),
      targetDocumentId: sourceDocument && sourceDocument.hasActiveDocument ? sourceDocument.documentId : null,
      targetBounds,
      applyMask: Boolean(selectionBounds),
      fitMode: ratioOffsetCorrection ? "cover" : sourceDocument && sourceDocument.thirdPartyPlacement ? "contain" : generativeFill || useFullDocumentBounds ? "stretch" : "contain",
      preserveCanvasBounds: Boolean(generativeFill || (sourceDocument && sourceDocument.thirdPartyPlacement)),
      preferTransformBounds: sourceDocument && sourceDocument.thirdPartyPlacement ? true : undefined,
      placementMaskDataUrl: generativeFill ? String(generativeFill.placementMaskDataUrl || "") : "",
      selectionSnapshotChannelName: generativeFill ? String(generativeFill.selectionSnapshotChannelName || "") : "",
      selectionMaskExpansion: generativeFill ? Number(generativeFill.maskExpansion) || 0 : 0,
      selectionMaskFeather: generativeFill ? Number(generativeFill.feather) || 0 : 0,
      requirePlacementMask: Boolean(generativeFill),
      maskFallbackBounds: generativeFill ? null : selectionBounds,
      layerName: `${getResultDefaultLayerName(result)}${result && result.layerNameSuffix ? ` ${String(result.layerNameSuffix).trim()}` : ""}`
    };
  }

  async function splitMidjourneyFourGridDataUrl(dataUrl) {
    const src = String(dataUrl || "").trim();
    if (!src || typeof Image === "undefined" || typeof document === "undefined" || typeof document.createElement !== "function") {
      return [];
    }
    return new Promise((resolve) => {
      const image = new Image();
      image.onload = () => {
        try {
          const width = Number(image.naturalWidth || image.width || 0);
          const height = Number(image.naturalHeight || image.height || 0);
          const halfW = Math.floor(width / 2);
          const halfH = Math.floor(height / 2);
          if (halfW < 16 || halfH < 16) {
            resolve([]);
            return;
          }
          const quadrants = [
            { sx: 0, sy: 0, label: "#1 左上" },
            { sx: halfW, sy: 0, label: "#2 右上" },
            { sx: 0, sy: halfH, label: "#3 左下" },
            { sx: halfW, sy: halfH, label: "#4 右下" }
          ];
          const results = [];
          for (const quad of quadrants) {
            const canvas = document.createElement("canvas");
            canvas.width = halfW;
            canvas.height = halfH;
            const ctx = canvas.getContext && canvas.getContext("2d");
            if (!ctx || typeof canvas.toDataURL !== "function") {
              resolve([]);
              return;
            }
            ctx.drawImage(image, quad.sx, quad.sy, halfW, halfH, 0, 0, halfW, halfH);
            const sliceDataUrl = canvas.toDataURL("image/png");
            if (!sliceDataUrl || !sliceDataUrl.startsWith("data:image/")) {
              resolve([]);
              return;
            }
            results.push({ dataUrl: sliceDataUrl, layerNameSuffix: quad.label });
          }
          resolve(results);
        } catch (_) {
          resolve([]);
        }
      };
      image.onerror = () => resolve([]);
      image.src = src;
    });
  }

  function resolveMultiOutputSourceName(payload) {
    if (isComfyRunPayload(payload)) return "ComfyUI";
    const model = String((payload && payload.inputs && payload.inputs.model) || (payload && payload.model) || "").trim();
    if (/midjourney|\bmj[_-]/i.test(model)) return "Midjourney";
    if (isThirdPartyRunPayload(payload)) return model || String((payload && payload.appName) || "AI 模型");
    return String((payload && payload.appName) || "RunningHub");
  }

  async function autoPlaceTaskOutputs(result, payload, options = {}) {
    const multiOutputs = Array.isArray(result && result.outputs) ? result.outputs : [];
    const allowDuplicatePlacement = options.allowDuplicatePlacement === true || (result && result.allowDuplicatePlacement === true);
    const splitGrid = multiOutputs.length <= 1 && !isNewApiMidjourneyImageTask(payload) &&
      String(payload?.inputs?.splitGrid || "").trim().toLowerCase() === "split" && Boolean(result?.dataUrl);
    const slices = splitGrid ? await splitMidjourneyFourGridDataUrl(result.dataUrl) : [];
    if (multiOutputs.length <= 1 && slices.length !== 4) {
      return autoPlaceResult(allowDuplicatePlacement ? { ...result, allowDuplicatePlacement: true } : result);
    }

    // One in-flight image per task. Both retry queues carry this cursor, not the generation payload.
    return runPlacementBatch({
      result, items: slices.length ? slices : multiOutputs, split: slices.length > 0,
      sourceName: resolveMultiOutputSourceName(payload), allowDuplicatePlacement,
      index: 0, placedIndices: [], failures: []
    });
  }

  async function runPlacementBatch(batch, resumedResponse = null) {
    const { result, items, split, placedIndices, failures, allowDuplicatePlacement } = batch;
    const taskId = String(result.taskId || "").trim();
    let lastResponse = null;
    for (; batch.index < items.length; batch.index += 1) {
      const index = batch.index;
      const item = items[index];
      if (!allowDuplicatePlacement && item?.placed) {
        placedIndices.push(index);
        continue;
      }
      if (!hasResultReference(item)) {
        failures.push(`第${index + 1}张缺少原图`);
        continue;
      }
      let response;
      try {
        // The queued image has already been placed by the retry worker. Never send it twice.
        response = resumedResponse || await autoPlaceResult({
          ...result,
          outputUrl: String(item.outputUrl || item.url || "").trim(),
          dataUrl: String(item.dataUrl || "").trim(),
          filePath: String(item.filePath || "").trim(),
          previewDataUrl: getLocalResultPreview(item),
          cachedResult: item.cachedResult === true,
          outputIndex: index,
          resultImage: item.resultImage || null,
          placementJobKey: taskId ? `task:${taskId}::${split ? "slice" : "output"}-${index + 1}` : "",
          allowDuplicatePlacement,
          layerNameSuffix: split ? item.layerNameSuffix : `#${index + 1}`,
          placementBatch: batch
        });
        resumedResponse = null;
      } catch (error) {
        if (isAutoPlacementBlockedError(error) || isAutoPlacementTargetDocumentError(error)) throw error;
        failures.push(`第${index + 1}张：${getAutoPlacementErrorMessage(error)}`);
        continue;
      }
      if (response?.queued) return { ...response, message: `已贴回 ${placedIndices.length}/${items.length} 张。${response.message}` };
      if (response?.placed) {
        placedIndices.push(index);
        if (!split) {
          const current = findAutoPlacementTask(result);
          if (current?.outputs?.[index]) {
            upsertRunningTask({
              taskId: current.taskId,
              outputs: current.outputs.map((out, i) => (i === index ? { ...out, placed: true } : out))
            });
          }
          const galleryItem = modules.resultGallery?.findItemByTaskId?.(taskId, index);
          if (galleryItem) modules.resultGallery.markItemReturned?.(galleryItem.id, true);
        }
      }
      lastResponse = response;
    }
    const placedCount = placedIndices.length;
    if (failures.length) throw new Error(`已贴回 ${placedCount}/${items.length} 张。${failures.join("；")}`);
    if (placedCount === items.length) {
      const message = split
        ? `已将 Midjourney 四宫格自动拆分为 ${placedCount} 个独立图层并贴回 Photoshop。`
        : `${batch.sourceName} 返回了 ${items.length} 张结果图，已全部贴回 Photoshop（共 ${placedCount} 个图层）。`;
      modules.ui.logToWorkspace(message, "success");
    }
    return lastResponse ? { ...lastResponse, placedCount, placedIndices } : lastResponse;
  }

  function buildAutoPlacementHostRequest(result) {
    const payload = buildAutoPlacementPayload(result);
    if (result && result.sourceDocument && result.sourceDocument.relightGrayLayer) {
      return {
        method: "photoshop.placeResultFromUrl",
        payload: {
          ...payload,
          blendMode: "linearLight",
          opacity: 100,
          layerName: "AI 3D 打光 · 光影"
        },
        timeoutMs: 180000
      };
    }
    const isIrregularPlacement = Boolean(
      result &&
      result.sourceDocument &&
      result.sourceDocument.generativeFill &&
      typeof result.sourceDocument.generativeFill === "object"
    );
    // Irregular selection keeps its own feathered mask and must not be bound to auto Blend Match.
    if (isIrregularPlacement) {
      return {
        method: "photoshop.placeResultFromUrl",
        payload,
        timeoutMs: 180000
      };
    }
    const blendMatchUnlocked = !modules.license ||
      typeof modules.license.isFeatureUnlocked !== "function" ||
      modules.license.isFeatureUnlocked("blendMatch");
    const binding = result && result.sourceDocument && result.sourceDocument.thirdPartyPlacement;
    const blendMatchSettings = blendMatchUnlocked
      ? (binding && binding.blendMatch
        ? binding.blendMatch
        : (modules.blendMatch && typeof modules.blendMatch.getSettings === "function" ? modules.blendMatch.getSettings() : null))
      : null;
    // Face landmarks run inside the WebView between placement and fusion.
    if (!blendMatchSettings || !blendMatchSettings.autoEnabled ||
        (blendMatchSettings.alignmentEnabled && blendMatchSettings.faceAlignmentEnabled === true)) {
      return {
        method: "photoshop.placeResultFromUrl",
        payload,
        timeoutMs: 180000
      };
    }
    return {
      method: "photoshop.placeResultWithBlendMatch",
      payload: {
        ...payload,
        blendMatch: { ...blendMatchSettings, referenceSample: (binding && binding.reference) || null }
      },
      timeoutMs: 300000
    };
  }

  async function callAutoPlacementHost(result) {
    const request = buildAutoPlacementHostRequest(result);
    const preview = getLocalResultPreview(result);
    if (!request.payload.filePath && !request.payload.dataUrl && !request.payload.url && preview) {
      const localResponse = await fetch(preview).catch(() => null);
      if (!localResponse?.ok) throw new Error("已加载的结果图无法读取");
      const blob = await localResponse.blob();
      const mimeType = blob.type || "image/png";
      const staged = await stageBlobForPlacement(modules.runtime.callHost, blob, mimeType);
      request.payload.dataUrl = staged.dataUrl;
      request.payload.transferId = staged.transferId;
      request.payload.mimeType = mimeType;
    } else if (!request.payload.filePath && !request.payload.transferId && request.payload.dataUrl && request.payload.dataUrl.length > 2 * 1024 * 1024 && typeof Blob !== "undefined") {
      const match = String(request.payload.dataUrl).match(/^data:([^;,]+)?;base64,(.+)$/i);
      if (match && match[2]) {
        const mimeType = String(match[1] || "image/png").trim() || "image/png";
        const bytes = decodeTransferChunkToUint8Array(match[2]);
        const blob = new Blob([bytes], { type: mimeType });
        const staged = await stageBlobForPlacement(modules.runtime.callHost, blob, mimeType);
        request.payload.dataUrl = staged.dataUrl;
        request.payload.transferId = staged.transferId;
        request.payload.mimeType = mimeType;
      }
    }
    try {
      return await modules.runtime.callHost(request.method, [request.payload], { timeoutMs: request.timeoutMs });
    } catch (error) {
      if (request.payload.transferId) {
        void modules.runtime.callHost("bridge.releaseTransfer", [{ transferId: request.payload.transferId }], { timeoutMs: 10000 }).catch(() => {});
      }
      throw error;
    }
  }

  function getPlacementRecoveryPreview(result, task) {
    const outputIndex = Number(result.outputIndex) || 0;
    const output = getValidTaskOutputs(task)[outputIndex];
    const galleryItem = modules.resultGallery?.findItemByTaskId?.(result.taskId, outputIndex);
    const matchesResult = (candidate) => Boolean(
      (result.filePath && candidate?.filePath === result.filePath) ||
      (result.outputUrl && candidate?.outputUrl === result.outputUrl)
    );
    return getLocalResultPreview(result) ||
      (matchesResult(output) ? getLocalResultPreview(output) : "") ||
      (matchesResult(galleryItem) ? getLocalResultPreview(galleryItem) : "") ||
      (outputIndex === 0 && matchesResult(task) ? getLocalResultPreview(task) : "");
  }

  function getAutoPlacementFusionSuffix(result, fusionResponse) {
    if (!fusionResponse || fusionResponse.ok !== true || fusionResponse.skipped) return "";
    return "，对齐与校色完成";
  }

  function isAutoPlacementBlockedError(error) {
    const message = String((error && error.message) || error || "").toLowerCase();
    if (!message) return false;
    return (
      message.includes("executeasmodal") ||
      message.includes("host is in a modal state") ||
      message.includes("modal state") ||
      message.includes("modal dialog") ||
      message.includes("photoshop is busy") ||
      message.includes("another modal") ||
      /photoshop.{0,80}(?:busy|modal)/i.test(message) ||
      /(?:正忙|忙碌|模态)/.test(message)
    );
  }

  function getAutoPlacementRetryDelayMs(attempts = 0) {
    const index = Math.max(0, Math.min(AUTO_PLACEMENT_RETRY_DELAYS_MS.length - 1, Number(attempts || 0)));
    return AUTO_PLACEMENT_RETRY_DELAYS_MS[index];
  }

  function getResultDownloadRetryDelayMs(attempts = 0) {
    const index = Math.max(0, Math.min(RESULT_DOWNLOAD_RETRY_DELAYS_MS.length - 1, Math.max(1, Number(attempts) || 1) - 1));
    return RESULT_DOWNLOAD_RETRY_DELAYS_MS[index];
  }

  function isResultDownloadInvalidError(error) {
    const message = getAutoPlacementErrorMessage(error).toLowerCase();
    if (!message) return false;
    return (
      message.includes("不是可识别的图片") ||
      message.includes("not a valid base64 image") ||
      message.includes("result image is missing") ||
      /failed to download result\s*\(http\s+(?:400|401|403|404|405|410|422)\)/.test(message)
    );
  }

  function isResultDownloadPermanentError(error) {
    const message = getAutoPlacementErrorMessage(error).toLowerCase();
    if (!message) return false;
    return (
      message.includes("不是可识别的图片") ||
      message.includes("not a valid base64 image") ||
      message.includes("result image is missing") ||
      /failed to download result\s*\(http\s+(?:400|401|405|422)\)/.test(message)
    );
  }

  function isResultDownloadRetryableError(error) {
    if (isResultDownloadPermanentError(error) || isAutoPlacementTargetDocumentError(error)) return false;
    const message = getAutoPlacementErrorMessage(error).toLowerCase();
    if (getNativeCloudErrorHint(message)) return true;
    if (!message) return false;
    return (
      message.includes("failed to download result") ||
      message.includes("重新查询任务后仍未取得可用结果地址") ||
      message.includes("timeout") ||
      message.includes("timed out") ||
      message.includes("超时") ||
      message.includes("network") ||
      message.includes("fetch failed") ||
      message.includes("failed to fetch") ||
      message.includes("load failed") ||
      /failed to download result\s*\(http\s+(?:403|404|408|409|410|425|429|5\d\d)\)/.test(message) ||
      message.includes("宿主通信超时") ||
      message.includes("宿主通信请求失败") ||
      message.includes("econnreset") ||
      message.includes("enotfound") ||
      message.includes("etimedout") ||
      message.includes("socket") ||
      message.includes("temporarily unavailable") ||
      message.includes("end-of-file") ||
      message.includes("end of file") ||
      message.includes("意外遇到文件尾") ||
      message.includes("文件尾") ||
      message.includes("truncated") ||
      message.includes("截断") ||
      message.includes("图片数据不完整") ||
      message.includes("写入不完整")
    );
  }

  function getAutoPlacementErrorType(error, fallback = "placement") {
    if (isAutoPlacementTargetDocumentError(error)) return "target-document";
    if (isAutoPlacementBlockedError(error)) return "photoshop-busy";
    if (isResultDownloadInvalidError(error) || isResultDownloadRetryableError(error)) return "result-download";
    return String(fallback || "placement");
  }

  function shouldStopAutoPlacementBlockedRetry(blockedAttempts = 0, blockedSince = 0, now = Date.now()) {
    const attempts = Math.max(0, Number(blockedAttempts) || 0);
    const startedAt = Math.max(0, Number(blockedSince) || 0);
    return attempts >= AUTO_PLACEMENT_MAX_TEMP_FAILURES || (startedAt > 0 && now - startedAt >= AUTO_PLACEMENT_BLOCKED_MAX_WAIT_MS);
  }

  function isAutoPlacementRetryableError(error) {
    return isAutoPlacementBlockedError(error) || isResultDownloadRetryableError(error);
  }

  function logPlacementFailure(taskId, error, prefix, errorType = getAutoPlacementErrorType(error)) {
    const download = errorType === "result-download";
    const hint = errorType === "target-document" ? "target" : errorType === "photoshop-busy" ? "busy" : download ? "download" : "place";
    logTask(taskId, download ? "download" : "place", `${prefix}：${getAutoPlacementErrorMessage(error)}`, "warn", error, hint);
  }

  function markAutoPlacementFailed(taskId, error, options = {}) {
    const normalizedTaskId = String(taskId || "").trim();
    if (!normalizedTaskId) return null;
    pendingAutoPlacements.delete(normalizedTaskId);
    pendingResultDownloads.delete(normalizedTaskId);
    const currentTask = getRunningTasks().find((task) => String(task.taskId || "") === normalizedTaskId);
    if (currentTask && !window.pixelRunnerDesktop && modules.runtime.isPluginRuntime()) {
      const outputs = Array.isArray(currentTask.outputs) && currentTask.outputs.length ? currentTask.outputs : [currentTask];
      void (async () => {
        for (const [index, item] of outputs.entries()) {
          if (!item || item.placed || !(item.filePath || item.dataUrl)) continue;
          try {
            await showLocalOriginal({
              taskId: currentTask.remoteTaskId || normalizedTaskId,
              outputIndex: index,
              filePath: item.filePath,
              dataUrl: item.dataUrl
            }, false);
          } catch (archiveError) {
            modules.ui.logToWorkspace(`暂未保存第 ${index + 1} 张原图：${archiveError.message}`, "warn");
          }
        }
      })();
    }
    const message = (getAutoPlacementErrorMessage(error) || "自动贴回 Photoshop 失败")
      .trim()
      .replace(/[。.!]+$/g, "");
    const errorType = String(options.errorType || getAutoPlacementErrorType(error)).trim() || "placement";
    const retryable = Object.prototype.hasOwnProperty.call(options, "retryable")
      ? options.retryable !== false
      : errorType === "photoshop-busy" || (errorType === "result-download" && isResultDownloadRetryableError(error));
    const prefix = options.background ? "后台追踪确认任务已完成，但自动贴回失败" : "任务已完成，但自动贴回失败";
    if (options.log !== false) {
      logPlacementFailure(normalizedTaskId, error, errorType === "result-download" ? "生成已完成，但下载失败" : prefix, errorType);
    }
    const retryHint = errorType === "target-document"
      ? "源文档已关闭，无法安全回贴；请打开原文档，或明确选择“贴到当前文档”"
      : retryable
        ? "请点击“重试”重新获取结果并贴回"
        : errorType === "result-download"
          ? "结果地址已失效或返回内容不是图片，请到任务详情确认结果"
          : "可打开原图文件夹，将此张结果手动置入 Photoshop";
    const remoteTaskId = String((currentTask && (currentTask.remoteTaskId || currentTask.taskId)) || normalizedTaskId);
    modules.resultGallery?.resumeDeferredThumbnails?.(remoteTaskId, { allowRemote: errorType !== "result-download" });
    return upsertRunningTask({
      taskId: normalizedTaskId,
      remoteTaskId,
      appName: String((currentTask && currentTask.appName) || options.appName || ""),
      status: "placement-failed",
      detail: `${prefix}：${message}。${retryHint}。`,
      placementRetryable: retryable,
      placementErrorType: errorType,
      placementRetryAt: 0,
      placementRetryCount: Math.max(0, Number(options.retryCount) || 0),
      finishedAt: Date.now()
    });
  }

  function findAutoPlacementTask(result) {
    const taskId = String(result && result.taskId || "").trim();
    if (!taskId) return null;
    return getRunningTasks().find((task) =>
      String(task.taskId || "").trim() === taskId || String(task.remoteTaskId || "").trim() === taskId
    ) || null;
  }

  async function refreshAutoPlacementResultReference(result) {
    const task = findAutoPlacementTask(result);
    const remoteTaskId = String(task && (task.remoteTaskId || task.taskId) || result && result.taskId || "").trim();
    if (!task || !remoteTaskId || isLocalTaskId(remoteTaskId)) return result;

    const statusRequest = buildTaskStatusRequest(remoteTaskId, task);
    const statusResult = await modules.runtime.callHost(statusRequest.method, statusRequest.args, {
      timeoutMs: task.provider === "gemini" || !task.provider || task.provider === "runninghub" ? 65000 : 35000
    });
    if (statusResult && statusResult.failed) {
      throw new Error(String(statusResult.message || "云端任务未返回可用结果"));
    }
    const index = Number(result.outputIndex) || 0;
    const fresh = Array.isArray(statusResult && statusResult.outputs) && statusResult.outputs.length
      ? statusResult.outputs[index]
      : index === 0 ? statusResult : null;
    if (!fresh || !hasResultReference(fresh)) {
      throw new Error("重新查询任务后仍未取得可用结果地址");
    }

    const refreshed = {
      ...result,
      outputUrl: String(fresh.outputUrl || fresh.url || "").trim(),
      dataUrl: String(fresh.dataUrl || "").trim(),
      filePath: String(fresh.filePath || "").trim(),
      resultImage: fresh.resultImage && typeof fresh.resultImage === "object" ? fresh.resultImage : null,
      cachedResult: false
    };
    storeOutputReference(task, index, {
      outputUrl: refreshed.outputUrl,
      dataUrl: refreshed.dataUrl,
      filePath: refreshed.filePath,
      resultImage: refreshed.resultImage,
      cachedResult: false
    });
    return refreshed;
  }

  function storeOutputReference(task, index, changes) {
    const current = findAutoPlacementTask(task) || task;
    const patch = { taskId: current.taskId, ...(index === 0 ? changes : {}) };
    if (current.outputs && current.outputs[index]) {
      patch.outputs = current.outputs.map((out, i) => (i === index ? { ...out, ...changes } : out));
    }
    upsertRunningTask(patch);
  }

  async function cacheAutoPlacementResult(result) {
    if (String(result && result.filePath || "").trim() || String(result && result.dataUrl || "").trim()) return result;
    const outputUrl = String(result && result.outputUrl || "").trim();
    if (!outputUrl) throw new Error("Result image is missing");

    const payload = buildAutoPlacementPayload(result);
    const downloadingTask = findAutoPlacementTask(result);
    if (downloadingTask) upsertRunningTask({ taskId: downloadingTask.taskId, status: "downloading", detail: "生成完成，正在下载结果图。" });
    const response = await cachePanelResult(
      modules.runtime.callHost,
      {
        url: outputUrl,
        taskId: String(result.taskId || "").trim(),
        targetDocumentId: payload.targetDocumentId,
        downloadTimeoutMs: payload.downloadTimeoutMs,
        preserveCanvasBounds: payload.preserveCanvasBounds,
        anchorTransparentCanvas: payload.anchorTransparentCanvas
      },
      Math.max(135000, Number(payload.downloadTimeoutMs) + 15000),
      global.uxpHost && typeof global.fetch === "function" ? global.fetch.bind(global) : null,
      "photoshop.cacheResultFromUrl"
    );
    const filePath = String(response && response.filePath || "").trim();
    if (!response || response.cached !== true || !filePath) {
      throw new Error("宿主未返回有效的结果缓存文件");
    }

    const resultImage = response.resultImage && typeof response.resultImage === "object" ? response.resultImage : null;
    const prepared = { ...result, filePath, dataUrl: "", resultImage, cachedResult: true };
    const outputIndex = Number(result.outputIndex) || 0;
    const task = findAutoPlacementTask(result);
    if (task) {
      storeOutputReference(task, outputIndex, {
        outputUrl,
        dataUrl: "",
        filePath,
        resultImage,
        cachedResult: true,
        placementErrorType: "",
        placementRetryAt: 0,
        placementRetryCount: 0
      });
    }
    if (typeof resolveTempPreviewSrc === "function") {
      const galleryItem = modules.resultGallery?.findItemByTaskId?.(prepared.taskId, outputIndex);
      const taskOutput = task?.outputs?.[outputIndex];
      const existingThumb = String(
        taskOutput?.thumbnailSrc ||
        (outputIndex === 0 ? task?.thumbnailSrc : "") ||
        galleryItem?.thumbnailSrc ||
        ""
      ).trim();
      if (!existingThumb) {
        try {
          const thumbSrc = await resolveTempPreviewSrc(filePath, String(response.mimeType || "image/png"));
          if (thumbSrc) {
            if (task) storeOutputReference(task, outputIndex, { thumbnailSrc: thumbSrc });
            modules.resultGallery?.updateItemPreview?.(prepared.taskId, outputIndex, thumbSrc, { thumbnail: true });
          }
        } catch (_) {}
      }
    }
    setLastResult({
      appName: prepared.appName,
      sourceDocument: prepared.sourceDocument,
      outputUrl,
      dataUrl: "",
      filePath,
      resultImage,
      cachedResult: true,
      taskId: prepared.taskId
    });
    return prepared;
  }

  function schedulePendingResultDownloadRetry(delayMs = 5000) {
    if (pendingResultDownloads.size === 0 || runState.captureInProgress) return;
    const normalizedDelay = Math.max(1000, Number(delayMs) || 5000);
    const dueAt = Date.now() + normalizedDelay;
    if (resultDownloadRetryTimer && resultDownloadRetryDueAt <= dueAt) return;
    if (resultDownloadRetryTimer) window.clearTimeout(resultDownloadRetryTimer);
    resultDownloadRetryDueAt = dueAt;
    resultDownloadRetryTimer = window.setTimeout(() => {
      resultDownloadRetryTimer = 0;
      resultDownloadRetryDueAt = 0;
      void flushPendingResultDownloads();
    }, normalizedDelay);
  }

  function queueResultDownload(result, error, options = {}) {
    if (!hasResultReference(result)) return null;
    const taskId = String(result.taskId || "").trim() || `download-${Date.now()}`;
    const existing = pendingResultDownloads.get(taskId) || {};
    const attempts = Math.max(1, Number(options.attempts) || Number(existing.attempts || 0) + 1);
    const delayMs = getResultDownloadRetryDelayMs(attempts);
    const nextRetryAt = Date.now() + delayMs;
    const message = getAutoPlacementErrorMessage(error) || "结果下载失败";
    const queued = {
      ...existing,
      ...result,
      taskId,
      attempts,
      nextRetryAt,
      lastError: message
    };
    pendingResultDownloads.set(taskId, queued);
    upsertRunningTask({
      taskId,
      remoteTaskId: taskId,
      status: "downloading",
      detail: `结果下载失败：${message}。将在 ${Math.ceil(delayMs / 1000)} 秒后刷新结果地址并重试（${attempts}/${RESULT_DOWNLOAD_MAX_TEMP_FAILURES}）。`,
      placementErrorType: "result-download",
      placementRetryAt: nextRetryAt,
      placementRetryCount: attempts
    });
    schedulePendingResultDownloadRetry(delayMs);
    return queued;
  }

  async function finishQueuedPlacement(prepared, response) {
    const { taskId, placementBatch } = prepared;
    if (placementBatch && response?.placed) {
      response = await runPlacementBatch(placementBatch, response);
    }
    if (response?.queued) {
      upsertRunningTask({
        taskId,
        status: response.phase === "download" ? "downloading" : "placing",
        detail: response.message,
        placementErrorType: response.phase === "download" ? "result-download" : "photoshop-busy"
      });
      return;
    }
    if (!response?.placed) throw new Error("Photoshop 未返回有效的贴回确认");
    const task = findAutoPlacementTask(prepared);
    const patch = {
      taskId,
      status: "succeeded",
      detail: placementBatch
        ? `任务已完成，并已自动贴回 ${response.placedCount} 张结果到 Photoshop。`
        : `任务已完成，并已自动贴回 Photoshop${response.documentId ? ` 文档 #${response.documentId}` : ""}${getAutoPlacementFusionSuffix(prepared, response.blendMatch)}。`,
      placementRetryable: false,
      placementErrorType: "",
      placementRetryAt: 0,
      placementRetryCount: 0,
      finishedAt: Date.now()
    };
    if (placementBatch || task?.outputs?.length <= 1) {
      patch.galleryPlaced = true;
      if (task?.outputs?.length === 1) patch.outputs = [{ ...task.outputs[0], placed: true }];
      modules.resultGallery?.markTaskReturned?.(taskId, true);
      if (task?.provider === "comfyui") modules.comfyui?.markTaskResultsReturned?.(taskId);
    }
    modules.resultGallery?.resumeDeferredThumbnails?.(taskId);
    upsertRunningTask(patch);
  }

  async function flushPendingResultDownloads() {
    if (resultDownloadProcessing || pendingResultDownloads.size === 0 || !modules.runtime.isPluginRuntime() || runState.captureInProgress) return;
    resultDownloadProcessing = true;
    try {
      for (const [taskId, queued] of Array.from(pendingResultDownloads.entries())) {
        if (runState.captureInProgress) break;
        if (pendingResultDownloads.get(taskId) !== queued || Number(queued.nextRetryAt || 0) > Date.now()) continue;
        let downloadCompleted = false;
        try {
          upsertRunningTask({
            taskId,
            remoteTaskId: taskId,
            status: "downloading",
            detail: `正在重新查询云端任务并获取最新结果地址（${queued.attempts}/${RESULT_DOWNLOAD_MAX_TEMP_FAILURES}）。`,
            placementErrorType: "result-download",
            placementRetryAt: 0,
            placementRetryCount: queued.attempts
          });
          const refreshed = await refreshAutoPlacementResultReference(queued);
          if (pendingResultDownloads.get(taskId) !== queued) continue;
          const prepared = await cacheAutoPlacementResult(refreshed);
          if (pendingResultDownloads.get(taskId) !== queued) continue;
          downloadCompleted = true;
          pendingResultDownloads.delete(taskId);
          upsertRunningTask({
            taskId,
            remoteTaskId: taskId,
            status: "placing",
            detail: "结果已下载并缓存，正在等待 Photoshop 回贴。",
            placementErrorType: "",
            placementRetryAt: 0,
            placementRetryCount: 0
          });
          const response = await autoPlaceResult(prepared);
          await finishQueuedPlacement(prepared, response);
        } catch (error) {
          if (downloadCompleted) {
            markAutoPlacementFailed(taskId, error, {
              retryable: false,
              errorType: getAutoPlacementErrorType(error, "placement")
            });
            continue;
          }
          if (pendingResultDownloads.get(taskId) !== queued) continue;
          if (isAutoPlacementTargetDocumentError(error)) {
            markAutoPlacementFailed(taskId, error, { retryable: false, errorType: "target-document" });
            continue;
          }
          const attempts = Number(queued.attempts || 0) + 1;
          if (isResultDownloadRetryableError(error) && attempts < RESULT_DOWNLOAD_MAX_TEMP_FAILURES) {
            queueResultDownload(queued, error, { attempts });
            continue;
          }
          markAutoPlacementFailed(taskId, error, {
            retryable: isResultDownloadRetryableError(error),
            errorType: "result-download",
            retryCount: attempts
          });
        }
      }
    } finally {
      resultDownloadProcessing = false;
      if (pendingResultDownloads.size > 0) {
        const now = Date.now();
        const nextDelay = Math.min(
          ...Array.from(pendingResultDownloads.values()).map((queued) =>
            Math.max(0, Number(queued && queued.nextRetryAt || 0) - now)
          )
        );
        schedulePendingResultDownloadRetry(Number.isFinite(nextDelay) ? nextDelay : 5000);
      }
    }
  }

  function schedulePendingAutoPlacementRetry(delayMs = 4000) {
    if (pendingAutoPlacements.size === 0 || runState.captureInProgress) return;
    const normalizedDelay = Math.max(1000, Number(delayMs) || 4000);
    const dueAt = Date.now() + normalizedDelay;
    if (autoPlacementRetryTimer && autoPlacementRetryDueAt <= dueAt) return;
    if (autoPlacementRetryTimer) window.clearTimeout(autoPlacementRetryTimer);
    autoPlacementRetryDueAt = dueAt;
    autoPlacementRetryTimer = window.setTimeout(() => {
      autoPlacementRetryTimer = 0;
      autoPlacementRetryDueAt = 0;
      void flushPendingAutoPlacements();
    }, normalizedDelay);
  }

  function queueAutoPlacement(result) {
    if (!hasResultReference(result)) return null;
    const taskId = String(result.taskId || "").trim() || `placement-${Date.now()}`;
    const existing = pendingAutoPlacements.get(taskId) || {};
    const queuedAt = Date.now();
    const nextRetryAt = Number(existing.nextRetryAt) > queuedAt
      ? Number(existing.nextRetryAt)
      : queuedAt + getAutoPlacementRetryDelayMs(0);
    pendingAutoPlacements.set(taskId, {
      ...result,
      taskId,
      queuedAt,
      attempts: Number(existing.attempts || 0),
      blockedAttempts: Number(existing.blockedAttempts || 0),
      blockedSince: Number(existing.blockedSince || 0),
      nextRetryAt
    });
    schedulePendingAutoPlacementRetry(Math.max(0, nextRetryAt - Date.now()));
    return pendingAutoPlacements.get(taskId);
  }

  async function flushPendingAutoPlacements() {
    if (autoPlacementProcessing || pendingAutoPlacements.size === 0 || !modules.runtime.isPluginRuntime() || runState.captureInProgress) return;
    autoPlacementProcessing = true;
    try {
      for (const [taskId, queued] of Array.from(pendingAutoPlacements.entries())) {
        if (runState.captureInProgress) break;
        if (pendingAutoPlacements.get(taskId) !== queued || Number(queued.nextRetryAt || 0) > Date.now()) continue;
        let response;
        try {
          response = await autoPlaceResult(queued, { retryingPlacement: true });
        } catch (error) {
          if (pendingAutoPlacements.get(taskId) !== queued) continue;
          if (isAutoPlacementBlockedError(error)) {
            const blockedAttempts = Number(queued.blockedAttempts || 0) + 1;
            const blockedSince = Number(queued.blockedSince || 0) || Date.now();
            const blockedExpired = shouldStopAutoPlacementBlockedRetry(blockedAttempts, blockedSince);
            if (blockedExpired) {
              const message = error && error.message ? error.message : String(error || "自动贴回 Photoshop 失败");
              markAutoPlacementFailed(taskId, message, {
                retryable: true,
                errorType: "photoshop-busy",
                retryCount: blockedAttempts
              });
              continue;
            }
            const delayMs = getAutoPlacementRetryDelayMs(blockedAttempts);
            pendingAutoPlacements.set(taskId, {
              ...queued,
              blockedAttempts,
              blockedSince,
              nextRetryAt: Date.now() + delayMs
            });
            upsertRunningTask({
              taskId,
              remoteTaskId: taskId,
              status: "placing",
              detail: "任务已完成，Photoshop 当前暂不可用，返图将在 " +
                Math.ceil(delayMs / 1000) +
                " 秒后重试（" + blockedAttempts + "/" + AUTO_PLACEMENT_MAX_TEMP_FAILURES + "）。",
              placementErrorType: "photoshop-busy",
              placementRetryAt: Date.now() + delayMs,
              placementRetryCount: blockedAttempts
            });
            continue;
          }
          const message = error && error.message ? error.message : String(error || "自动贴回 Photoshop 失败");
          markAutoPlacementFailed(taskId, message, { retryable: false });
          continue;
        }
        if (pendingAutoPlacements.get(taskId) !== queued) continue;
        pendingAutoPlacements.delete(taskId);
        try {
          await finishQueuedPlacement(queued, response);
        } catch (error) {
          markAutoPlacementFailed(taskId, error);
        }
      }
    } finally {
      autoPlacementProcessing = false;
      if (pendingAutoPlacements.size > 0) {
        const now = Date.now();
        const nextDelay = Math.min(
          ...Array.from(pendingAutoPlacements.values()).map((queued) =>
            Math.max(0, Number(queued && queued.nextRetryAt || 0) - now)
          )
        );
        schedulePendingAutoPlacementRetry(Number.isFinite(nextDelay) ? nextDelay : 4000);
      }
    }
  }

  async function autoPlaceResult(result, options = {}) {
    const skipTaskStatusUpdate = Boolean(options && options.skipTaskStatusUpdate === true);
    if (!hasResultReference(result)) throw new Error("当前没有可自动贴回 Photoshop 的结果");
    if (!modules.runtime.isPluginRuntime()) {
      modules.ui.logToWorkspace("浏览器预览模式不会自动贴回结果。", "info");
      return null;
    }
    await refreshPhotoshopDocumentStatus({ quiet: true });
    let preparedResult = result;
    try {
      if (result && result.refreshResultReference === true && !String(result.filePath || "").trim() && !String(result.dataUrl || "").trim()) {
        preparedResult = await refreshAutoPlacementResultReference(result);
      }
      if (!String(preparedResult.filePath || "").trim() && !String(preparedResult.dataUrl || "").trim() &&
          (preparedResult.outputUrl || !getLocalResultPreview(preparedResult))) {
        const task = !skipTaskStatusUpdate ? findAutoPlacementTask(preparedResult) : null;
        if (task) {
          upsertRunningTask({
            taskId: String(task.taskId || preparedResult.taskId || ""),
            status: "downloading",
            detail: "云端任务已完成，正在下载并缓存结果图。",
            placementErrorType: "",
            placementRetryAt: 0,
            placementRetryCount: 0
          });
        }
        preparedResult = await cacheAutoPlacementResult(preparedResult);
      }
    } catch (error) {
      if (isAutoPlacementTargetDocumentError(error)) throw error;
      if (isResultDownloadInvalidError(error)) {
        try {
          const refreshed = await refreshAutoPlacementResultReference(preparedResult);
          const previousReference = String(preparedResult.outputUrl || preparedResult.dataUrl || preparedResult.filePath || "").trim();
          const refreshedReference = String(refreshed.outputUrl || refreshed.dataUrl || refreshed.filePath || "").trim();
          if (!refreshedReference || refreshedReference === previousReference) throw error;
          preparedResult = await cacheAutoPlacementResult(refreshed);
        } catch (refreshError) {
          if (isResultDownloadRetryableError(refreshError)) {
            const queued = queueResultDownload(preparedResult, refreshError);
            return {
              ok: false,
              queued: true,
              phase: "download",
              message: queued
                ? `结果地址刷新失败：${queued.lastError}。将在 ${Math.ceil(Math.max(0, queued.nextRetryAt - Date.now()) / 1000)} 秒后自动重试（${queued.attempts}/${RESULT_DOWNLOAD_MAX_TEMP_FAILURES}）。`
                : `结果地址刷新失败：${getAutoPlacementErrorMessage(refreshError)}`
            };
          }
          throw refreshError;
        }
      } else if (isResultDownloadRetryableError(error)) {
        const queued = queueResultDownload(preparedResult, error);
        return {
          ok: false,
          queued: true,
          phase: "download",
          message: queued
            ? `结果下载失败：${queued.lastError}。将在 ${Math.ceil(Math.max(0, queued.nextRetryAt - Date.now()) / 1000)} 秒后刷新结果地址并重试（${queued.attempts}/${RESULT_DOWNLOAD_MAX_TEMP_FAILURES}）。`
            : `结果下载失败：${getAutoPlacementErrorMessage(error)}`
        };
      } else {
        throw error;
      }
    }

    const placingTask = !skipTaskStatusUpdate ? findAutoPlacementTask(preparedResult) : null;
    if (placingTask) upsertRunningTask({ taskId: placingTask.taskId, status: "placing", detail: "结果已下载，正在贴回 Photoshop。" });
    let response = null;
    try {
      response = await callAutoPlacementHost(preparedResult);
    } catch (error) {
      const errMsg = getAutoPlacementErrorMessage(error).toLowerCase();
      const isTruncatedEof =
        errMsg.includes("end-of-file") ||
        errMsg.includes("end of file") ||
        errMsg.includes("意外遇到文件尾") ||
        errMsg.includes("文件尾") ||
        errMsg.includes("truncated") ||
        errMsg.includes("截断") ||
        errMsg.includes("图片数据不完整");
      const canRecoverResult = isTruncatedEof || isResultDownloadInvalidError(error);
      if (canRecoverResult && !options._eofRecovered) {
        const task = placingTask || findAutoPlacementTask(preparedResult);
        const previewDataUrl = getPlacementRecoveryPreview(preparedResult, task);
        const retryOptions = { ...options, _eofRecovered: true };
        const recoveryBase = {
          ...preparedResult,
          filePath: "",
          dataUrl: "",
          resultImage: null,
          cachedResult: false,
          refreshResultReference: false
        };
        if (previewDataUrl) {
          logTask(preparedResult.taskId, "place", "临时文件读取失败，正在使用已加载的结果图贴回。", "warn");
          try {
            return await autoPlaceResult({
              ...recoveryBase,
              outputUrl: "",
              previewDataUrl
            }, retryOptions);
          } catch (previewError) {
            const previewMessage = getAutoPlacementErrorMessage(previewError);
            const imageUnavailable = isResultDownloadInvalidError(previewError) ||
              /已加载的结果图无法读取|返图图像数据为空|图片数据不完整/.test(previewMessage);
            if (!preparedResult.outputUrl || !imageUnavailable) throw previewError;
          }
        }
        let fresh = null;
        if (!preparedResult.outputUrl && preparedResult.filePath && task?.provider === "gemini") {
          const statusRequest = buildTaskStatusRequest(preparedResult.taskId, task);
          fresh = await modules.runtime.callHost(statusRequest.method, [{
            ...statusRequest.args[0],
            recoverFilePath: preparedResult.filePath
          }], { timeoutMs: 65000 }).catch(() => null);
        }
        if (preparedResult.outputUrl || (fresh?.ok && hasResultReference(fresh))) {
          logTask(preparedResult.taskId, "download", "回贴图片读取失败，正在重新获取结果图。", "warn");
          return autoPlaceResult({
            ...recoveryBase,
            previewDataUrl: fresh?.dataUrl || "",
            filePath: fresh?.filePath || "",
            outputUrl: fresh?.outputUrl || preparedResult.outputUrl
          }, retryOptions);
        }
      }
      if (!options.retryingPlacement && isAutoPlacementBlockedError(error)) {
        const queued = queueAutoPlacement(preparedResult);
        const retryMessage = error && error.message ? error.message : String(error || "自动贴回 Photoshop 暂不可用");
        return {
          ok: false,
          queued: true,
          phase: "placement",
          blocked: isAutoPlacementBlockedError(error),
          message: queued
            ? `Photoshop 当前暂不可用，返图将在 ${Math.ceil(Math.max(0, queued.nextRetryAt - Date.now()) / 1000)} 秒后自动重试。`
            : `Photoshop 当前暂不可用：${retryMessage}`
        };
      }
      throw error;
    }
    if (!response || response.placed !== true) {
      throw new Error("Photoshop 未返回有效的贴回确认");
    }
    markLastResultPlaced(preparedResult);
    if (preparedResult.cachedResult === true) {
      const task = findAutoPlacementTask(preparedResult);
      if (task) {
        storeOutputReference(task, Number(preparedResult.outputIndex) || 0, {
          filePath: "",
          resultImage: null,
          cachedResult: false,
          placementErrorType: "",
          placementRetryAt: 0,
          placementRetryCount: 0
        });
      }
    }
    if (response && response.document) modules.state.state.currentDocumentInfo = response.document;
    const keepGrayLayer = Boolean(preparedResult && preparedResult.sourceDocument && preparedResult.sourceDocument.relightGrayLayer === true);
    const fusionResponse = !keepGrayLayer && modules.blendMatch && typeof modules.blendMatch.applyAutoPlacementFusion === "function"
      ? await modules.blendMatch.applyAutoPlacementFusion(response, preparedResult)
      : null;
    if (fusionResponse && fusionResponse.document) modules.state.state.currentDocumentInfo = fusionResponse.document;

    let detailTransferResponse = null;
    const autoDetailEnabled = modules.state?.state?.settings?.autoDetailTransferEnabled === true;
    if (!keepGrayLayer && autoDetailEnabled && modules.runtime.isPluginRuntime()) {
      const blurRadius = Math.min(30, Math.max(1, Number(modules.state.state.settings.autoDetailTransferRadius) || 5));
      const outputMode = normalizeDetailTransferOutputMode(modules.state.state.settings.autoDetailTransferOutputMode);
      const detailTargetLayerId =
        fusionResponse && fusionResponse.ok && Number(fusionResponse.layerId) > 0
          ? Number(fusionResponse.layerId)
          : Number(response.layerId) || 0;
      try {
        detailTransferResponse = await modules.runtime.callHost(
          "photoshop.runToolAction",
          [{
            action: "detailTransfer",
            documentId: Number(response.documentId || (preparedResult.sourceDocument && preparedResult.sourceDocument.documentId)) || undefined,
            targetBounds: (preparedResult.sourceDocument && preparedResult.sourceDocument.selectionBounds) || null,
            blurRadius,
            detailStrength: 100,
            outputMode,
            ...(detailTargetLayerId > 0 ? { layerId: detailTargetLayerId } : {})
          }],
          { timeoutMs: 60000 }
        );
      } catch (detailError) {
        logTask(preparedResult.taskId, "place", `自动细节迁移未完成（已保留返图）：${detailError && detailError.message ? detailError.message : detailError}`, "warn");
      }
    }

    const sourceDocument = preparedResult.sourceDocument;
    const placementSummary = sourceDocument && sourceDocument.selectionBounds
      ? `已按原选区 ${formatSelectionLabel(sourceDocument.selectionBounds)} 自动贴回`
      : "已自动贴回源文档";
    const fallbackLayerName = buildAutoPlacementPayload(preparedResult).layerName;
    const detailSuffix = detailTransferResponse && detailTransferResponse.ok !== false ? "，细节迁移完成" : "";
    logTask(preparedResult.taskId, "place",
      `${placementSummary}，文档 #${response.documentId}，图层：${response.layerName || fallbackLayerName}${getAutoPlacementFusionSuffix(preparedResult, fusionResponse)}${detailSuffix}`,
      "success"
    );
    return {
      ...response,
      blendMatch: fusionResponse || null,
      detailTransfer: detailTransferResponse || null
    };
  }

  async function retryTaskAutoPlacement(taskId, options = {}) {
    const normalizedTaskId = String(taskId || "").trim();
    const task = getRunningTasks().find((item) => String(item.taskId || "") === normalizedTaskId);
    const allowTargetReassignment = options.allowTargetReassignment === true && isTaskTargetDocumentUnavailable(task);
    if (!isTaskPlacementRetryable(task) && !allowTargetReassignment) throw new Error("当前任务没有可重试的返图结果");

    const validOutputs = getValidTaskOutputs(task);
    const onlyOutput = validOutputs.length === 1 ? validOutputs[0] : null;
    const result = {
      appName: String(task.appName || ""),
      sourceDocument: options.sourceDocument && typeof options.sourceDocument === "object"
        ? options.sourceDocument
        : task.sourceDocument && typeof task.sourceDocument === "object" ? task.sourceDocument : null,
      outputUrl: String(onlyOutput?.outputUrl || task.outputUrl || "").trim(),
      dataUrl: String(onlyOutput?.dataUrl || task.dataUrl || "").trim(),
      filePath: String(onlyOutput?.filePath || task.filePath || "").trim(),
      previewDataUrl: getLocalResultPreview(onlyOutput) || getLocalResultPreview(task),
      outputs: validOutputs,
      resultImage: task.resultImage && typeof task.resultImage === "object" ? task.resultImage : null,
      taskId: String(task.remoteTaskId || task.taskId || "").trim(),
      cachedResult: task.cachedResult === true,
      refreshResultReference: Boolean(onlyOutput?.outputUrl || task.outputUrl) && task.cachedResult !== true &&
        !String(onlyOutput?.filePath || task.filePath || "").trim() &&
        !String(onlyOutput?.dataUrl || task.dataUrl || "").trim()
    };
    pendingAutoPlacements.delete(normalizedTaskId);
    pendingAutoPlacements.delete(result.taskId);
    pendingResultDownloads.delete(normalizedTaskId);
    pendingResultDownloads.delete(result.taskId);
    const startsWithCachedResult = Boolean(result.filePath || result.dataUrl || result.previewDataUrl);
    const placementDocumentId = Number(options.placementDocumentId || result.sourceDocument?.documentId) || 0;
    upsertRunningTask({
      taskId: normalizedTaskId,
      remoteTaskId: result.taskId,
      appName: result.appName,
      sourceDocument: result.sourceDocument,
      ...(placementDocumentId > 0 ? { placementDocumentId } : {}),
      status: startsWithCachedResult ? "placing" : "downloading",
      detail: options.reassignmentNotice
        ? String(options.reassignmentNotice)
        : (startsWithCachedResult ? "正在使用已缓存的结果贴回 Photoshop。" : "正在刷新云端结果地址并重新下载。"),
      placementRetryable: false,
      placementErrorType: "",
      placementRetryAt: 0,
      placementRetryCount: 0
    });

    try {
      const response = result.outputs.length > 1
        ? await autoPlaceTaskOutputs(result, { provider: task.provider || "", appName: task.appName || "", inputs: { model: task.model || "" } })
        : await autoPlaceResult(result);
      if (response && response.queued) {
        upsertRunningTask({
          taskId: normalizedTaskId,
          remoteTaskId: result.taskId,
          appName: result.appName,
          status: response.phase === "download" ? "downloading" : "placing",
          detail: response.message || "返图暂未成功，稍后会自动继续重试。",
          placementErrorType: response.phase === "download" ? "result-download" : "photoshop-busy"
        });
        logTask(normalizedTaskId, response.phase === "download" ? "download" : "place", `返图重试已进入等待队列：${result.taskId}`, "warn");
        return response;
      }

      modules.resultGallery?.markTaskReturned?.(result.taskId, true);
      modules.resultGallery?.resumeDeferredThumbnails?.(result.taskId);
      const placedIndices = new Set(response?.placedIndices || []);
      const latestTask = findAutoPlacementTask(result) || task;
      const nextOutputs = (Array.isArray(latestTask.outputs) ? latestTask.outputs : []).map((output, outputIndex) => {
        const index = validOutputs.indexOf(task.outputs?.[outputIndex]);
        const placed = index >= 0 && (validOutputs.length === 1 || placedIndices.has(index));
        return placed ? { ...output, placed: true } : output;
      });
      upsertRunningTask({
        taskId: normalizedTaskId,
        remoteTaskId: result.taskId,
        appName: result.appName,
        status: "succeeded",
        galleryPlaced: true,
        outputs: nextOutputs,
        detail: response && response.documentId
          ? `任务已完成，并已重新贴回 Photoshop 文档 #${response.documentId}${getAutoPlacementFusionSuffix(result, response.blendMatch)}。`
          : "任务已完成，并已重新贴回 Photoshop。",
        placementRetryable: false,
        placementErrorType: "",
        placementRetryAt: 0,
        placementRetryCount: 0,
        finishedAt: Date.now()
      });
      logTask(normalizedTaskId, "place", `返图重试成功：${result.taskId}`, "success");
      return response;
    } catch (error) {
      markAutoPlacementFailed(normalizedTaskId, error, { appName: result.appName, log: false });
      throw error;
    }
  }

  async function placeTaskResultInCurrentDocument(taskId) {
    const normalizedTaskId = String(taskId || "").trim();
    const task = getRunningTasks().find((item) => String(item.taskId || "") === normalizedTaskId);
    if (!isTaskTargetDocumentUnavailable(task)) throw new Error("当前任务不需要重新指定目标文档");

    const currentDocument = await refreshPhotoshopDocumentStatus({ quiet: true });
    if (!currentDocument || !currentDocument.hasActiveDocument || Number(currentDocument.documentId) <= 0) {
      throw new Error("请先在 Photoshop 中选择要接收结果的文档");
    }
    const sourceDocument = task.sourceDocument && typeof task.sourceDocument === "object" ? task.sourceDocument : {};
    const sourceWidth = Math.round(Number(sourceDocument.width) || 0);
    const sourceHeight = Math.round(Number(sourceDocument.height) || 0);
    const currentWidth = Math.round(Number(currentDocument.width) || 0);
    const currentHeight = Math.round(Number(currentDocument.height) || 0);
    if (sourceWidth > 0 && sourceHeight > 0 && currentWidth > 0 && currentHeight > 0 &&
        (sourceWidth !== currentWidth || sourceHeight !== currentHeight)) {
      const mismatchError = new Error(
        `当前文档尺寸 ${currentWidth}x${currentHeight} 与源文档 ${sourceWidth}x${sourceHeight} 不一致，无法安全沿用原回贴位置`
      );
      markAutoPlacementFailed(normalizedTaskId, mismatchError, {
        log: false,
        retryable: false,
        errorType: "target-document"
      });
      throw mismatchError;
    }

    const generativeFill = sourceDocument.generativeFill && typeof sourceDocument.generativeFill === "object"
      ? { ...sourceDocument.generativeFill, selectionSnapshotChannelName: "" }
      : sourceDocument.generativeFill;
    const reassignedSourceDocument = {
      ...sourceDocument,
      ok: true,
      hasActiveDocument: true,
      documentId: Number(currentDocument.documentId),
      title: String(currentDocument.title || sourceDocument.title || "当前文档"),
      width: currentWidth || sourceWidth || null,
      height: currentHeight || sourceHeight || null,
      generativeFill
    };
    modules.ui.logToWorkspace(`返图目标已改为当前 Photoshop 文档 #${currentDocument.documentId}。`, "info");
    return retryTaskAutoPlacement(normalizedTaskId, {
      allowTargetReassignment: true,
      sourceDocument: reassignedSourceDocument,
      placementDocumentId: Number(currentDocument.documentId),
      reassignmentNotice: `已明确改用当前 Photoshop 文档 #${currentDocument.documentId}，正在准备回贴。`
    });
  }

  return {
    pendingAutoPlacements, pendingResultDownloads, pauseAutoPlacementRetry, resumeAutoPlacementRetry,
    buildAutoPlacementPayload, autoPlaceTaskOutputs, buildAutoPlacementHostRequest,
    getAutoPlacementFusionSuffix, isAutoPlacementBlockedError, getAutoPlacementRetryDelayMs,
    getResultDownloadRetryDelayMs, isResultDownloadInvalidError, isResultDownloadPermanentError,
    isResultDownloadRetryableError, getAutoPlacementErrorType,
    shouldStopAutoPlacementBlockedRetry, isAutoPlacementRetryableError, logPlacementFailure,
    markAutoPlacementFailed, refreshAutoPlacementResultReference, autoPlaceResult,
    retryTaskAutoPlacement, placeTaskResultInCurrentDocument
  };
}
