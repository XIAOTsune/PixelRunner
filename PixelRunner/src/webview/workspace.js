import { createSubmissionQueue, isLocalQueuedTask, isTaskRemoteCompleteStatus, isTaskTerminalStatus } from "./task-scheduler.js";
import { normalizeRunningHubErrorCode } from "../shared/runninghub-error-hints.js";
import { isEnglish, pickLocaleText, t } from "../shared/i18n.js";
import { saveLocalOriginal } from "./recover-original.js";
import { isMomoChannel, MOMO_MJ_REFERENCES } from "../shared/gemini-config.js";
import { isLocalTaskId, isNewApiMidjourneyImageTask, getTaskProviderLabel, getValidTaskOutputs,
  isAutoPlacementTargetDocumentError } from "./workspace/task-model.js";
import { createFormInputs } from "./workspace/form-inputs.js";
import { createTaskCardsView } from "./workspace/task-cards-view.js";
import { createAccount } from "./workspace/account.js";
import { createResultDelivery } from "./workspace/result-delivery.js";
import { createGallery } from "./workspace/gallery.js";
import { createTaskRunner } from "./workspace/task-runner.js";
import { createTaskHistory } from "./workspace/task-history.js";
import { createTaskSubmission } from "./workspace/task-submission.js";

(function initWorkspaceModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const RUN_BUTTON_COOLDOWN_MS = 600;
  const MODAL_CLOSE_ANIMATION_MS = 180;
  const submissions = createSubmissionQueue();
  let quickMorePopoverOpen = false;
  const runState = { runButtonCooldownUntil: 0, captureInProgress: false, preparingSubmission: false };

  // History depends on the runner and delivery queues. Resolve it only when a task changes.
  function upsertRunningTask(...args) {
    return history.upsertRunningTask(...args);
  }

  const {
    getImageCaptureResolution, getCaptureResolutionTitle, isImageInput, isNumericInput,
    formatNumericInputValue, getNormalizedFieldValue, isPromptField, isPrimaryPromptField,
    hasImageAsset, findImageInputs, getResultDefaultLayerName, formatSelectionLabel,
    cloneSelectionBounds, getDocumentCanvasBounds, getImageCaptureSettings, cloneCaptureAsset,
    getImageAssetPreviewSrc, buildImageInputPayloadValue, normalizePayloadInputs,
    pushCapturedAsset, clearImageInputValue, logImageCaptureTrace, captureAndAssignToInput,
    buildLocalImageAsset, applyLocalImageFile, handleLocalImageFile, renderImageInputArea,
    formatPromptLengthHint, getMomoVersionOptions, syncNewApiMidjourneyVersionFields,
    syncNewApiMidjourneyReferenceFields, renderAppFields, captureWorkspaceFormSnapshot,
    restoreWorkspaceFormSnapshot, collectFormValuesFromDom, resolveSourceDocumentFromImageInputs,
    fieldLabel, isRequiredInput, isMissingRequiredValue, validateRunPayload, validateAppValues
  } = createFormInputs({
    modules, renderWorkspace, captureCurrentDocumentImage
  });

  const {
    getTaskMessageHttpStatus, normalizeTaskFailureMessage, getTaskActionUrl, getTaskActionTargetName,
    normalizeTaskChargeValue, getTaskDurationLabel, getTaskCostLabel, hasTaskChargeValue,
    getTaskFailureLabel, normalizeProgressChannel, refreshRunningHubProgress,
    getRunningHubProgressMarkup, getTaskPlatformDurationLabel, ensureTaskTickerState,
    getTaskPlatformErrorDetails, extractTaskPreviewItems, hydrateTaskOutputPreviews,
    syncRunningTaskListDom, renderRunningTaskList
  } = createTaskCardsView({
    modules, getRunningTasks, getActiveRunningTasks, resolveTempPreviewSrc,
    syncPrimaryRunningTask: (...args) => syncPrimaryRunningTask(...args),
    upsertRunningTask
  });

  const {
    getCurrentThirdPartyAccountPayload, renderWorkspaceAccountSummary,
    refreshThirdPartyAccountSummary, getThirdPartyAccountSnapshot,
    refreshThirdPartyAccountAndPatchTaskCharge, refreshPendingRunningHubTaskCharge,
    scheduleAccountSummaryRefresh
  } = createAccount({
    modules, getRunningTasks, hasTaskChargeValue,
    upsertRunningTask
  });

  const {
    pendingAutoPlacements, pendingResultDownloads, pauseAutoPlacementRetry, resumeAutoPlacementRetry,
    buildAutoPlacementPayload, autoPlaceTaskOutputs, buildAutoPlacementHostRequest,
    getAutoPlacementFusionSuffix, isAutoPlacementBlockedError, getAutoPlacementRetryDelayMs,
    getResultDownloadRetryDelayMs, isResultDownloadInvalidError, isResultDownloadPermanentError,
    isResultDownloadRetryableError, getAutoPlacementErrorType,
    shouldStopAutoPlacementBlockedRetry, isAutoPlacementRetryableError, logPlacementFailure,
    markAutoPlacementFailed, refreshAutoPlacementResultReference, autoPlaceResult,
    retryTaskAutoPlacement, placeTaskResultInCurrentDocument
  } = createResultDelivery({
    global, modules, runState, getRunningTasks, logTask, decodeTransferChunkToUint8Array,
    updateRunButtonState, markLastResultPlaced, showLocalOriginal, setLastResult,
    refreshPhotoshopDocumentStatus, getResultDefaultLayerName, formatSelectionLabel,
    getDocumentCanvasBounds, upsertRunningTask
  });

  const {
    syncAllTasksToGallery, collectPrimaryInputPreviewSrc, extractPromptSummaryFromPayload,
    recordResultToGallery, placeGalleryItem, restoreTaskIntoGallery,
    placeSucceededTaskOutputById, placeSucceededTaskById, applyGalleryItemAsInput
  } = createGallery({
    modules, getRunningTasks, renderWorkspace, captureSourceDocumentInfo, getImageAssetPreviewSrc,
    extractTaskPreviewItems, upsertRunningTask,
    autoPlaceTaskOutputs, markAutoPlacementFailed, autoPlaceResult
  });

  const {
    isTransientTaskErrorMessage, registerMomoTask, forgetMomoTask, restorePendingMomoTasks,
    pauseMomoTask, resumeMomoTask, stopTaskStatusTracking, startTaskStatusTracking
  } = createTaskRunner({
    modules, getRunningTasks, logTask, restoreAntiModerationResult, setLastResult,
    getTaskMessageHttpStatus, normalizeTaskFailureMessage, getTaskFailureLabel,
    hydrateTaskOutputPreviews, refreshThirdPartyAccountAndPatchTaskCharge,
    scheduleAccountSummaryRefresh, collectPrimaryInputPreviewSrc,
    extractPromptSummaryFromPayload, recordResultToGallery,
    upsertRunningTask, autoPlaceTaskOutputs,
    markAutoPlacementFailed
  });

  const history = createTaskHistory({
    modules, submissions, getRunningTasks, updateRunButtonState, pendingAutoPlacements,
    pendingResultDownloads, normalizeTaskChargeValue, normalizeProgressChannel,
    refreshPendingRunningHubTaskCharge, forgetMomoTask, stopTaskStatusTracking,
    scheduleRunSubmissionFlush: (...args) => scheduleRunSubmissionFlush(...args)
  });

  const { syncPrimaryRunningTask, createLocalTaskId, replaceRunningTaskId, deleteRunningTask, clearCompletedRunningTasks } = history;

  const {
    updateThirdPartyDynamicOptions, buildRunPayload, buildThirdPartyRunPayload, markRunCooldown,
    getRunnableTaskLimit, scheduleRunSubmissionFlush, enqueueRunTaskFlow, flushQueuedTasks,
    captureSubmissionDestination, prepareSubmission, runCurrentWorkspaceTask
  } = createTaskSubmission({
    modules, RUN_BUTTON_COOLDOWN_MS, runState, submissions, getActiveRunningTasks,
    getLocalQueuedTasks, isLocalQueueEnabled, getMaxConcurrentTasks, canAcceptQueuedSubmission,
    isRunCooldownActive, logTask, resolveHostImageSrcForAntiModeration,
    restoreAntiModerationResult, getCurrentBatchDrawCount, updateRunButtonState, clearLastResult,
    setLastResult, captureSourceDocumentInfo, pendingAutoPlacements, autoPlaceTaskOutputs,
    markAutoPlacementFailed, isPromptField, hasImageAsset, getDocumentCanvasBounds,
    getImageAssetPreviewSrc, normalizePayloadInputs, getMomoVersionOptions,
    collectFormValuesFromDom, resolveSourceDocumentFromImageInputs, validateRunPayload,
    refreshThirdPartyAccountSummary, getThirdPartyAccountSnapshot,
    refreshThirdPartyAccountAndPatchTaskCharge, scheduleAccountSummaryRefresh,
    normalizeTaskFailureMessage, getTaskFailureLabel, hydrateTaskOutputPreviews,
    isTransientTaskErrorMessage, registerMomoTask, stopTaskStatusTracking,
    startTaskStatusTracking, collectPrimaryInputPreviewSrc, extractPromptSummaryFromPayload,
    recordResultToGallery, createLocalTaskId, upsertRunningTask, replaceRunningTaskId
  });

  function hasVisibleModal() {
    return Boolean(document.querySelector(".overlay-modal.is-open, .overlay-modal.is-closing"));
  }

  function setModalOpen(modalId, open) {
    const modal = modules.runtime.getById(modalId);
    if (!modal) return;
    const shouldOpen = Boolean(open);
    if (modal._pixelRunnerCloseTimer) {
      window.clearTimeout(modal._pixelRunnerCloseTimer);
      modal._pixelRunnerCloseTimer = 0;
    }
    if (shouldOpen) {
      modal.classList.remove("is-closing");
      modal.classList.add("is-open");
      document.body.classList.add("modal-open");
      return;
    }
    if (!modal.classList.contains("is-open")) {
      modal.classList.remove("is-closing");
      document.body.classList.toggle("modal-open", hasVisibleModal());
      return;
    }
    modal.classList.remove("is-open");
    modal.classList.add("is-closing");
    document.body.classList.toggle("modal-open", hasVisibleModal());
    modal._pixelRunnerCloseTimer = window.setTimeout(() => {
      modal.classList.remove("is-closing");
      modal._pixelRunnerCloseTimer = 0;
      document.body.classList.toggle("modal-open", hasVisibleModal());
    }, MODAL_CLOSE_ANIMATION_MS);
  }

  function renderAppMeta(app) {
    const runtime = modules.runtime;
    const switchLabel = pickLocaleText("切换应用", "Switch app");
    if (!app) {
      return `<button type="button" class="app-switch">${pickLocaleText("选择应用", "Choose an app")}</button>`;
    }
    if (modules.state.isThirdPartyApp(app)) {
      const descriptor = modules.state.getThirdPartyProviderDescriptor();
      const selectedModel = modules.state.state.formValues?.model || descriptor.config.selectedModel || pickLocaleText("未选择模型", "No model");
      const tpTitle = pickLocaleText("第三方 API", "Third-Party API");
      const tpSettingsLabel = pickLocaleText("打开第三方设置", "Open Third-Party Settings");
      return `<div class="workspace-app-summary workspace-third-party-summary"><button type="button" class="app-switch workspace-third-party-copy" title="${switchLabel}" aria-haspopup="dialog"><span class="workspace-app-name">${runtime.escapeHtml(tpTitle)}</span><span class="workspace-quick-count">${runtime.escapeHtml(descriptor.shortLabel)} · ${runtime.escapeHtml(String(selectedModel))}</span></button><button class="mini-btn workspace-third-party-settings-btn" type="button" data-action="open-third-party-settings" title="${runtime.escapeHtml(tpSettingsLabel)}" aria-label="${runtime.escapeHtml(tpSettingsLabel)}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"></path><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.86 2.86-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21H9.55v-.1A1.7 1.7 0 0 0 8.4 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.86-2.86.06-.06A1.7 1.7 0 0 0 4 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H2V9.55h.3A1.7 1.7 0 0 0 4 8.4a1.7 1.7 0 0 0-.34-1.88l-.06-.06L6.46 3.6l.06.06A1.7 1.7 0 0 0 8.4 4a1.7 1.7 0 0 0 1-.6A1.7 1.7 0 0 0 9.8 2.3V2h4.05v.3A1.7 1.7 0 0 0 15 4a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.86 2.86-.06.06A1.7 1.7 0 0 0 19.4 8.4a1.7 1.7 0 0 0 .6 1 1.7 1.7 0 0 0 1.1.4h.3v4.05h-.3A1.7 1.7 0 0 0 19.4 15Z"></path></svg></button></div>`;
    }
    return `<button type="button" class="app-switch" title="${switchLabel}" aria-haspopup="dialog"><span class="workspace-app-name">${runtime.escapeHtml(modules.state.getAppDisplayName(app))}</span></button>`;
  }

  function renderQuickModeMeta() {
    const count = Array.isArray(modules.state.state.quickEntries) ? modules.state.state.quickEntries.length : 0;
    const concurrencyLabel = formatConcurrencyLabel();
    return `<div class="workspace-app-summary workspace-quick-summary"><div class="workspace-app-name">快捷入口</div><span class="workspace-quick-count">已保存 ${modules.runtime.escapeHtml(String(count))} 个 · 并行 ${modules.runtime.escapeHtml(concurrencyLabel)}</span></div>`;
  }

  function getRunningTasks() {
    return Array.isArray(modules.state.state.runningTasks)
      ? modules.state.state.runningTasks.filter((item) => item && item.taskId)
      : [];
  }

  function getActiveRunningTasks() {
    return getRunningTasks().filter((task) =>
      !isTaskTerminalStatus(task.status) &&
      !isTaskRemoteCompleteStatus(task.status) &&
      !isLocalQueuedTask(task)
    );
  }

  function getLocalQueuedTasks() {
    return getRunningTasks().filter(isLocalQueuedTask);
  }

  function isLocalQueueEnabled() {
    return modules.state.state.settings && modules.state.state.settings.localQueueEnabled === true;
  }

  function getMaxConcurrentTasks() {
    return Math.max(1, Number(modules.state.state.settings.maxConcurrentTasks) || modules.state.DEFAULT_SETTINGS.maxConcurrentTasks || 3);
  }

  function canAcceptQueuedSubmission() {
    return isLocalQueueEnabled() || getActiveRunningTasks().length < getMaxConcurrentTasks();
  }

  function formatConcurrencyLabel(activeCount = getActiveRunningTasks().length, maxConcurrentTasks = getRunnableTaskLimit()) {
    return `${Math.max(0, Number(activeCount) || 0)}/${Math.max(1, Number(maxConcurrentTasks) || 1)}`;
  }

  function isRunCooldownActive() {
    return Date.now() < runState.runButtonCooldownUntil;
  }

  // Use the submitted app and channel even if the user has since switched workspaces.
  function logTask(taskId, stage, message, level, error = null, hint = "") {
    const task = getRunningTasks().find(item => item.taskId === taskId);
    const local = isLocalTaskId(taskId);
    const context = task?.logContext || {
      provider: task ? getTaskProviderLabel(task) : "",
      appName: task?.appName,
      model: task?.model,
      runId: local ? taskId : ""
    };
    modules.ui.logToWorkspace(message, level, {
      ...context, stage, hint,
      taskId: local ? "" : taskId,
      errorCode: context.provider === "RunningHub" ? normalizeRunningHubErrorCode(error?.errorCode) : error?.errorCode,
      httpStatus: error?.httpStatus || getTaskMessageHttpStatus(error?.message)
    });
  }

  function logPreflightError(error) {
    if (error.missingFieldKey) {
      const container = modules.runtime.getById("dynamicInputContainer");
      const controls = container?.querySelectorAll("[data-form-key]:is(input,textarea,select,.image-capture-field-card)");
      const field = Array.from(controls || []).find(node => node.dataset.formKey === error.missingFieldKey);
      if (field) {
        const section = field.closest("details");
        if (section) section.open = true;
        field.scrollIntoView({ block: "center" });
        field.focus({ preventScroll: true });
      }
    }
    const state = modules.state.state;
    const comfy = state.workspaceMode === "comfyui";
    const thirdParty = !comfy && modules.state.isThirdPartyApp(state.currentApp);
    modules.ui.logToWorkspace(error.message, "warn", {
      stage: "prepare",
      provider: comfy ? "ComfyUI" : thirdParty ? modules.state.getThirdPartyProviderDescriptor().label : "RunningHub",
      appName: comfy ? state.comfyui?.currentWorkflowName : state.currentApp?.name,
      model: thirdParty ? state.formValues.model : ""
    });
  }

  function decodeTransferChunkToUint8Array(base64Chunk) {
    const cleaned = String(base64Chunk || "").replace(/\s+/g, "");
    if (!cleaned || typeof atob !== "function") return new Uint8Array(0);
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  async function resolveTempPreviewSrc(filePath, mimeType = "image/png") {
    if (!filePath || !modules.runtime || typeof modules.runtime.callHost !== "function" || !modules.runtime.isPluginRuntime()) {
      return "";
    }
    const response = await modules.runtime.callHost("thirdParty.gemini.readTempPreview", [{ filePath, mimeType }], { timeoutMs: 30000 });
    if (!response || !response.ok) return "";
    if (String(response.dataUrl || "").trim()) return String(response.dataUrl).trim();
    const transfer = response.transfer;
    if (!transfer || !transfer.id || !transfer.totalChunks) return "";
    const byteParts = [];
    let completed = false;
    try {
      for (let index = 0; index < transfer.totalChunks; index += 1) {
        const part = await modules.runtime.callHost("bridge.readTransferChunk", [{ transferId: transfer.id, index }], { timeoutMs: 60000 });
        byteParts.push(decodeTransferChunkToUint8Array(part && part.chunk));
      }
      completed = true;
    } finally {
      if (!completed) {
        void modules.runtime.callHost("bridge.releaseTransfer", [{ transferId: transfer.id }], { timeoutMs: 10000 }).catch(() => {});
      }
    }
    if (typeof Blob !== "undefined" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      const blob = new Blob(byteParts, { type: String(response.mimeType || mimeType || "image/png") });
      return URL.createObjectURL(blob);
    }
    return "";
  }

  async function resolveHostImageSrcForAntiModeration(item = {}) {
    const entry = item && typeof item === "object" ? item : {};
    const directDataUrl = String(entry.dataUrl || "").trim();
    if (/^data:image\//i.test(directDataUrl)) return { src: directDataUrl, revoke: null };
    const resultImg = entry.resultImage && typeof entry.resultImage === "object" ? entry.resultImage : null;
    if (resultImg && String(resultImg.base64 || "").trim()) {
      const mime = String(resultImg.mimeType || entry.mimeType || "image/png").trim() || "image/png";
      return { src: `data:${mime};base64,${String(resultImg.base64).trim()}`, revoke: null };
    }
    const previewUrl = String(entry.previewDataUrl || "").trim();
    if (/^(?:data:image\/|blob:)/i.test(previewUrl)) return { src: previewUrl, revoke: null };

    const filePath = String(entry.filePath || "").trim();
    const outputUrl = String(entry.outputUrl || entry.url || "").trim();
    const mimeType = String(entry.mimeType || "image/png").trim() || "image/png";

    if (modules.runtime && typeof modules.runtime.callHost === "function" && modules.runtime.isPluginRuntime() && (filePath || outputUrl)) {
      const response = await modules.runtime.callHost("bridge.fetchImageData", [{ filePath, url: outputUrl, mimeType, timeoutMs: 120000 }], {
        timeoutMs: 130000
      });
      if (response && response.ok) {
        if (String(response.dataUrl || "").trim()) {
          return { src: String(response.dataUrl).trim(), revoke: null };
        }
        const transfer = response.transfer;
        if (transfer && transfer.id && transfer.totalChunks) {
          const byteParts = [];
          let completed = false;
          try {
            for (let index = 0; index < transfer.totalChunks; index += 1) {
              const part = await modules.runtime.callHost("bridge.readTransferChunk", [{ transferId: transfer.id, index }], { timeoutMs: 60000 });
              byteParts.push(decodeTransferChunkToUint8Array(part && part.chunk));
            }
            completed = true;
          } finally {
            if (!completed) {
              void modules.runtime.callHost("bridge.releaseTransfer", [{ transferId: transfer.id }], { timeoutMs: 10000 }).catch(() => {});
            }
          }
          if (typeof Blob !== "undefined" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
            const blob = new Blob(byteParts, { type: String(response.mimeType || mimeType || "image/png") });
            const objectUrl = URL.createObjectURL(blob);
            return {
              src: objectUrl,
              revoke: () => {
                try { URL.revokeObjectURL(objectUrl); } catch (_) {}
              }
            };
          }
        }
      }
    }

    if (outputUrl) return { src: outputUrl, revoke: null };
    return { src: "", revoke: null };
  }

  async function restoreAntiModerationResult(rawResult, payload, sourceDocument, taskId = "") {
    const metadata =
      (sourceDocument && sourceDocument.antiModeration && sourceDocument.antiModeration.enabled === true && sourceDocument.antiModeration) ||
      (payload && payload.antiModeration && payload.antiModeration.enabled === true && payload.antiModeration) ||
      null;
    if (!metadata || !rawResult || typeof rawResult !== "object") return rawResult;
    if (!modules.antiModeration || typeof modules.antiModeration.restoreImageSrc !== "function") return rawResult;

    const remoteTaskId = String(taskId || "").trim();
    if (remoteTaskId) {
      upsertRunningTask({
        taskId: remoteTaskId,
        remoteTaskId,
        detail: pickLocaleText("结果已返回，正在执行防误审反向还原...", "Restoring Safe Guard image...")
      });
    }

    const restoreOne = async (entry) => {
      const resolved = await resolveHostImageSrcForAntiModeration(entry);
      if (!resolved.src) return null;
      try {
        const restored = await modules.antiModeration.restoreImageSrc(resolved.src, metadata);
        if (!restored || !restored.dataUrl) return null;
        return restored;
      } finally {
        if (typeof resolved.revoke === "function") resolved.revoke();
      }
    };

    const nextResult = { ...rawResult };
    const rawOutputs = Array.isArray(rawResult.outputs) ? rawResult.outputs : [];
    const restoredOutputs = [];
    let restoredCount = 0;

    for (let i = 0; i < rawOutputs.length; i += 1) {
      const item = rawOutputs[i];
      if (!item || typeof item !== "object") {
        restoredOutputs.push(item);
        continue;
      }
      try {
        const restored = await restoreOne(item);
        if (restored && restored.dataUrl) {
          restoredCount += 1;
          restoredOutputs.push({
            ...item,
            outputUrl: "",
            filePath: "",
            resultImage: null,
            dataUrl: restored.dataUrl,
            previewDataUrl: restored.dataUrl,
            mimeType: restored.mimeType || "image/png",
            width: restored.width || item.width,
            height: restored.height || item.height,
            antiModerationRestored: true
          });
        } else {
          restoredOutputs.push(item);
        }
      } catch (error) {
        if (remoteTaskId) {
          logTask(remoteTaskId, "restore", `防误审还原第 ${i + 1} 张结果失败：${error.message || error}`, "warn");
        }
        restoredOutputs.push(item);
      }
    }

    if (rawOutputs.length > 0) {
      nextResult.outputs = restoredOutputs;
    }

    const firstRestored = restoredOutputs.find((entry) => entry && entry.antiModerationRestored && entry.dataUrl);
    const topMatchesFirst = Boolean(
      firstRestored &&
      rawOutputs[0] &&
      (
        (rawResult.outputUrl && rawResult.outputUrl === rawOutputs[0].outputUrl) ||
        (rawResult.filePath && rawResult.filePath === rawOutputs[0].filePath) ||
        (rawResult.dataUrl && rawResult.dataUrl === rawOutputs[0].dataUrl) ||
        (!rawResult.outputUrl && !rawResult.filePath && !rawResult.dataUrl)
      )
    );

    if (topMatchesFirst) {
      nextResult.outputUrl = "";
      nextResult.filePath = "";
      nextResult.resultImage = null;
      nextResult.dataUrl = firstRestored.dataUrl;
      nextResult.previewDataUrl = firstRestored.dataUrl;
    } else if (rawResult.outputUrl || rawResult.dataUrl || rawResult.filePath || rawResult.resultImage) {
      try {
        const restoredTop = await restoreOne(rawResult);
        if (restoredTop && restoredTop.dataUrl) {
          restoredCount = Math.max(1, restoredCount);
          nextResult.outputUrl = "";
          nextResult.filePath = "";
          nextResult.resultImage = null;
          nextResult.dataUrl = restoredTop.dataUrl;
          nextResult.previewDataUrl = restoredTop.dataUrl;
        }
      } catch (error) {
        if (remoteTaskId) {
          logTask(remoteTaskId, "restore", `防误审还原主结果失败：${error.message || error}`, "warn");
        }
      }
    }

    if (remoteTaskId && restoredCount > 0) {
      const modeLabel = modules.antiModeration.getColorModeLabel(metadata.colorMode, isEnglish());
      const flipSuffix = metadata.flipVertical ? pickLocaleText(" + 上下翻转", " + Vertical Flip") : "";
      logTask(
        remoteTaskId,
        "restore",
        pickLocaleText(
          `防误审还原完成（${modeLabel}${flipSuffix}）：已反向还原 ${restoredCount} 张结果图。`,
          `Safe Guard restored ${restoredCount} image(s) (${modeLabel}${flipSuffix}).`
        ),
        "success"
      );
    }

    return nextResult;
  }

  let versionClickCount = 0;

  let versionClickLastAt = 0;

  let floatingHintToastTimer = null;

  function showFloatingHintToast(message) {
    const text = String(message || "").trim();
    if (!text || typeof document === "undefined" || !document.body) return;
    let el = document.getElementById("pixelrunnerFloatingHintToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "pixelrunnerFloatingHintToast";
      el.className = "floating-hint-toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.classList.add("is-visible");
    if (floatingHintToastTimer) clearTimeout(floatingHintToastTimer);
    floatingHintToastTimer = setTimeout(() => {
      el.classList.remove("is-visible");
    }, 1800);
  }

  async function handleVersionEasterEggClick() {
    const now = Date.now();
    if (now - versionClickLastAt > 1500) {
      versionClickCount = 0;
    }
    versionClickLastAt = now;
    versionClickCount += 1;
    const targetClicks = 7;
    const remaining = targetClicks - versionClickCount;
    const unlocked = modules.state?.state?.settings?.antiModerationUnlocked === true;

    if (remaining > 0 && remaining <= 3) {
      showFloatingHintToast(
        unlocked
          ? pickLocaleText(`再点击 ${remaining} 次隐藏「防误审」功能`, `Click ${remaining} more time(s) to hide Safe Guard`)
          : pickLocaleText(`再点击 ${remaining} 次解锁隐藏功能`, `Click ${remaining} more time(s) to unlock hidden feature`)
      );
      return;
    }

    if (versionClickCount < targetClicks) return;
    versionClickCount = 0;
    versionClickLastAt = 0;

    const nextUnlocked = !unlocked;
    const patch = nextUnlocked
      ? { antiModerationUnlocked: true }
      : { antiModerationUnlocked: false, antiModerationEnabled: false };
    if (modules.settings && typeof modules.settings.patchQuickSettings === "function") {
      await modules.settings.patchQuickSettings(patch, {
        logMessage: nextUnlocked
          ? pickLocaleText("已解锁隐藏功能「防误审」，已在运行按钮上方显示。", "Unlocked hidden feature: Safe Guard.")
          : pickLocaleText("已重新隐藏「防误审」功能并关闭开关。", "Hidden Safe Guard feature.")
      });
    }
    showFloatingHintToast(
      nextUnlocked
        ? pickLocaleText("已解锁「防误审」，请查看运行按钮上方", "Safe Guard unlocked above the Run button")
        : pickLocaleText("已重新隐藏「防误审」", "Safe Guard hidden")
    );
  }

  function getBatchDrawRestrictionHint() {
    const state = modules.state.state;
    if (state.workspaceMode === "comfyui" || !state.currentApp || !modules.state.isThirdPartyApp(state.currentApp)) return "";
    const values = state.formValues || {};
    const caps = modules.state.getThirdPartyModelCapabilities(values.model);
    if (caps.midjourneyProtocol === "newapi-openai-images") {
      return pickLocaleText("Midjourney 一次请求生成 4 张图，按次计费。", "Midjourney returns four images per request.");
    }
    return "";
  }

  function getCurrentBatchDrawCount() {
    if (getBatchDrawRestrictionHint()) return 1;
    const raw = Number(modules.state?.state?.settings?.batchDrawCount);
    return Number.isFinite(raw) ? Math.min(4, Math.max(1, Math.floor(raw))) : 1;
  }

  function renderRunQuickBar() {
    const runtime = modules.runtime;
    const bar = runtime && runtime.getById("workspaceQuickBar");
    if (!bar) return;
    const state = modules.state.state;
    const settings = state.settings || {};
    const quickMode = state.workspaceMode === "quick";
    if (quickMode) {
      bar.hidden = true;
      if (bar.__quickMarkup) bar.innerHTML = "";
      bar.__quickMarkup = "";
      const pop = runtime.getById("workspaceQuickMorePopover");
      if (pop) pop.hidden = true;
      return;
    }
    bar.hidden = false;

    const irregularOn = settings.irregularSelectionEnabled === true;
    const featherPx = Number(settings.generativeFillFeather ?? 36);
    const autoReturnOn = settings.autoReturnToPhotoshop !== false;
    const blendUnlocked = !modules.license || typeof modules.license.isFeatureUnlocked !== "function" || modules.license.isFeatureUnlocked("blendMatch");
    const blendOn = Boolean(
      blendUnlocked &&
      modules.blendMatch &&
      typeof modules.blendMatch.getSettings === "function" &&
      modules.blendMatch.getSettings().autoEnabled
    );
    const detailOn = settings.autoDetailTransferEnabled === true;
    const detailRadius = Number(settings.autoDetailTransferRadius) || 5;
    const antiModUnlocked = settings.antiModerationUnlocked === true;
    const antiModOn = antiModUnlocked && settings.antiModerationEnabled === true;
    const antiModColorMode = modules.antiModeration
      ? modules.antiModeration.normalizeColorMode(settings.antiModerationColorMode)
      : (settings.antiModerationColorMode || "rb-swap");
    const antiModFlipV = settings.antiModerationFlipVertical === true;
    const antiModBadge = modules.antiModeration
      ? modules.antiModeration.getColorModeShortBadge(antiModColorMode, antiModFlipV, isEnglish())
      : (antiModFlipV ? "R↔B·倒" : "R↔B");
    const batchCount = getCurrentBatchDrawCount();
    const batchRestrictionHint = getBatchDrawRestrictionHint();
    const currentModelCapabilities = modules.state.getThirdPartyModelCapabilities(state.formValues?.model);
    const layeredBatchHint = state.formValues?.layer === true && currentModelCapabilities.supportsLayering && batchCount > 1
      ? pickLocaleText(
          `本次将提交 ${batchCount} 个分层任务，每个任务最多返回 ${state.formValues.layer_max_count || 4} 层。`,
          `Submits ${batchCount} layered requests, with up to ${state.formValues.layer_max_count || 4} layers per request.`
        )
      : "";
    const moreActive = Boolean(
      quickMorePopoverOpen ||
      settings.ratioOffsetCorrectionEnabled ||
      settings.localQueueEnabled ||
      (antiModUnlocked && antiModFlipV)
    );

    const markup = `
      <button
        class="run-quick-pill ${irregularOn ? "is-active" : ""}"
        type="button"
        data-action="quick-toggle-irregular"
        aria-pressed="${irregularOn ? "true" : "false"}"
        title="${runtime.escapeHtml(pickLocaleText("不规则选区模式：按套索/魔棒轮廓羽化回贴（与设置页双向同步）", "Irregular Selection mode (synced with Settings)"))}"
      >
        <span class="run-quick-dot" aria-hidden="true"></span>
        <span>${runtime.escapeHtml(pickLocaleText("不规则选区", "Irregular"))}</span>
        ${irregularOn ? `<span class="run-quick-badge">${featherPx}px</span>` : ""}
      </button>
      <button
        class="run-quick-pill ${autoReturnOn ? "is-active" : "is-pick-mode"}"
        type="button"
        data-action="quick-toggle-auto-return"
        aria-pressed="${autoReturnOn ? "true" : "false"}"
        title="${runtime.escapeHtml(autoReturnOn ? pickLocaleText("自动回贴已开启：生成完成自动贴回 PS 并收入画廊；点击切为「仅进画廊」抽卡模式", "Auto Place ON: places automatically & saves to gallery. Click for Gallery-Only pick mode.") : pickLocaleText("仅进画廊（抽卡模式）：返图暂不贴回画布，在画廊挑好后再贴回", "Gallery-Only Pick Mode: review results before placing"))}"
      >
        <span class="run-quick-dot" aria-hidden="true"></span>
        <span>${runtime.escapeHtml(autoReturnOn ? pickLocaleText("自动回贴", "Auto Place") : pickLocaleText("仅进画廊", "Gallery Only"))}</span>
      </button>
      <button
        class="run-quick-pill ${blendOn ? "is-active" : ""} ${blendUnlocked ? "" : "is-locked"}"
        type="button"
        data-action="quick-toggle-blend-match"
        aria-pressed="${blendOn ? "true" : "false"}"
        title="${runtime.escapeHtml(blendUnlocked ? pickLocaleText("返图后自动执行像素对齐与校色（与工具箱双向同步）", "Auto Align & Color Match after return (synced with Toolbox)") : pickLocaleText("对齐与校色需要授权，点击查看授权信息", "Align & Color Match requires license"))}"
      >
        <span class="run-quick-dot" aria-hidden="true"></span>
        <span>${runtime.escapeHtml(pickLocaleText("对齐校色", "Blend Match"))}${blendUnlocked ? "" : " 🔒"}</span>
      </button>
      <button
        class="run-quick-pill ${detailOn ? "is-active" : ""}"
        type="button"
        data-action="quick-toggle-detail-transfer"
        aria-pressed="${detailOn ? "true" : "false"}"
        title="${runtime.escapeHtml(pickLocaleText("返图后自动执行细节迁移，保留下方原图高频纹理（若同开对齐校色则自动顺次执行）", "Auto Detail Transfer after placement (runs after Blend Match)"))}"
      >
        <span class="run-quick-dot" aria-hidden="true"></span>
        <span>${runtime.escapeHtml(pickLocaleText("细节迁移", "Detail Keep"))}</span>
        ${detailOn ? `<span class="run-quick-badge">${detailRadius}px</span>` : ""}
      </button>
      ${
        antiModUnlocked
          ? `<button
              class="run-quick-pill ${antiModOn ? "is-active" : ""}"
              type="button"
              data-action="quick-toggle-anti-moderation"
              aria-pressed="${antiModOn ? "true" : "false"}"
              title="${runtime.escapeHtml(pickLocaleText("防误审：上传前对普通输入图执行可逆颜色反向（可在 ··· 中切换算法或叠加上下翻转），返图后自动反向还原", "Safe Guard: reversible color inversion before upload and auto-restore on return (configure in ···)"))}"
            >
              <span class="run-quick-dot" aria-hidden="true"></span>
              <span>${runtime.escapeHtml(pickLocaleText("防误审", "Safe Guard"))}</span>
              ${antiModOn ? `<span class="run-quick-badge">${runtime.escapeHtml(antiModBadge)}</span>` : ""}
            </button>`
          : ""
      }
      <button
        class="run-quick-pill run-quick-batch-pill ${batchCount > 1 ? "is-active" : ""}"
        type="button"
        data-action="quick-cycle-batch"
        ${batchRestrictionHint ? 'disabled aria-disabled="true"' : ""}
        title="${runtime.escapeHtml(batchRestrictionHint || layeredBatchHint || pickLocaleText("点击切换抽卡张数（×1 / ×2 / ×3 / ×4），配合「仅进画廊」可宫格挑卡", "Click to cycle batch draw count (×1 to ×4)"))}"
      >
        <span>×${batchCount}</span>
      </button>
      <button
        class="run-quick-pill run-quick-more-pill ${moreActive ? "is-active" : ""}"
        type="button"
        data-action="quick-toggle-more"
        aria-expanded="${quickMorePopoverOpen ? "true" : "false"}"
        title="${runtime.escapeHtml(pickLocaleText("更多运行参数（羽化、细节半径、比例修正、本地排队）", "More run options"))}"
      >···</button>
      ${
        irregularOn && !blendOn
          ? `<div class="workspace-seam-hint" role="note">
              <span>${runtime.escapeHtml(
                blendUnlocked
                  ? pickLocaleText("不规则选区改光影/色调未开「对齐校色」，边缘易出接缝。", "Irregular selection without Blend Match may show lighting seams.")
                  : pickLocaleText("不规则选区改光影易出接缝，建议在 ··· 调大羽化（96–180px）或整图运行。", "Irregular lighting edits may show seams; try wider feather (96–180px) in ···.")
              )}</span>
              ${
                blendUnlocked
                  ? `<button class="mini-btn workspace-seam-hint-btn" type="button" data-action="quick-toggle-blend-match">${runtime.escapeHtml(pickLocaleText("开启对齐校色", "Enable Blend"))}</button>`
                  : ""
              }
            </div>`
          : ""
      }
    `;

    if (bar.__quickMarkup !== markup) {
      bar.innerHTML = markup;
      bar.__quickMarkup = markup;
    }
    renderQuickMorePopover();
  }

  function renderQuickMorePopover() {
    const runtime = modules.runtime;
    const pop = runtime && runtime.getById("workspaceQuickMorePopover");
    if (!pop) return;
    if (!quickMorePopoverOpen) {
      pop.hidden = true;
      return;
    }
    const settings = modules.state.state.settings || {};
    const featherPx = Number(settings.generativeFillFeather ?? 36);
    const detailRadius = Number(settings.autoDetailTransferRadius) || 5;
    const detailMode = settings.autoDetailTransferOutputMode === "grouped" ? "grouped" : "merged";
    const ratioOn = settings.ratioOffsetCorrectionEnabled === true;
    const queueOn = settings.localQueueEnabled === true;
    const antiModUnlocked = settings.antiModerationUnlocked === true;
    const antiModColorMode = modules.antiModeration
      ? modules.antiModeration.normalizeColorMode(settings.antiModerationColorMode)
      : "rb-swap";
    const antiModFlipV = settings.antiModerationFlipVertical === true;

    pop.hidden = false;
    const layoutKey = [isEnglish(), detailMode, ratioOn, queueOn, antiModUnlocked, antiModColorMode, antiModFlipV].join("|");
    if (pop.__quickLayout === layoutKey) {
      if (pop.__feather === featherPx && pop.__radius === detailRadius) return;
      // Keep the native range elements alive for keyboard focus and pointer capture.
      pop.querySelectorAll?.("[data-quick-setting]").forEach(input => {
        const val = input.getAttribute("data-quick-setting") === "generativeFillFeather" ? featherPx : detailRadius;
        input.value = String(val);
        input.parentElement.querySelector(".quick-pop-val").textContent = `${val}px`;
      });
      pop.querySelectorAll?.("[data-feather-px]").forEach(button => {
        const active = Number(button.getAttribute("data-feather-px")) === featherPx;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      });
      pop.__feather = featherPx;
      pop.__radius = detailRadius;
      return;
    }
    pop.__quickLayout = layoutKey;
    pop.__feather = featherPx;
    pop.__radius = detailRadius;
    pop.innerHTML = `
      <div class="workspace-quick-popover-head">
        <strong>${runtime.escapeHtml(pickLocaleText("运行快捷参数", "Quick Run Options"))}</strong>
        <button class="mini-btn" type="button" data-action="quick-close-more">×</button>
      </div>
      <div class="workspace-quick-popover-body">
        <label class="quick-pop-row">
          <span class="quick-pop-label">${runtime.escapeHtml(pickLocaleText("不规则羽化", "Irregular Feather"))}</span>
          <span class="quick-pop-control">
            <input type="range" min="0" max="256" step="4" value="${featherPx}" data-quick-setting="generativeFillFeather" />
            <strong class="quick-pop-val">${featherPx}px</strong>
          </span>
        </label>
        <div class="quick-pop-row">
          <span class="quick-pop-label">${runtime.escapeHtml(pickLocaleText("羽化常用档", "Feather Presets"))}</span>
          <div class="inline-actions">
            <button class="mini-btn quick-pop-choice-btn ${featherPx === 36 ? "is-active" : ""}" aria-pressed="${featherPx === 36 ? "true" : "false"}" type="button" data-action="quick-set-feather" data-feather-px="36">36px</button>
            <button class="mini-btn quick-pop-choice-btn ${featherPx === 96 ? "is-active" : ""}" aria-pressed="${featherPx === 96 ? "true" : "false"}" type="button" data-action="quick-set-feather" data-feather-px="96">${runtime.escapeHtml(pickLocaleText("96px 柔边", "96px Soft"))}</button>
            <button class="mini-btn quick-pop-choice-btn ${featherPx === 180 ? "is-active" : ""}" aria-pressed="${featherPx === 180 ? "true" : "false"}" type="button" data-action="quick-set-feather" data-feather-px="180">${runtime.escapeHtml(pickLocaleText("180px 大图", "180px 4K"))}</button>
          </div>
        </div>
        <label class="quick-pop-row">
          <span class="quick-pop-label">${runtime.escapeHtml(pickLocaleText("细节迁移半径", "Detail Radius"))}</span>
          <span class="quick-pop-control">
            <input type="range" min="1" max="20" step="1" value="${detailRadius}" data-quick-setting="autoDetailTransferRadius" />
            <strong class="quick-pop-val">${detailRadius}px</strong>
          </span>
        </label>
        <div class="quick-pop-row">
          <span class="quick-pop-label">${runtime.escapeHtml(pickLocaleText("细节输出方式", "Detail Output"))}</span>
          <div class="inline-actions">
            <button class="mini-btn quick-pop-choice-btn ${detailMode === "grouped" ? "is-active" : ""}" aria-pressed="${detailMode === "grouped" ? "true" : "false"}" type="button" data-action="quick-set-detail-mode" data-detail-mode="grouped">${runtime.escapeHtml(pickLocaleText("分层组", "Grouped"))}</button>
            <button class="mini-btn quick-pop-choice-btn ${detailMode === "merged" ? "is-active" : ""}" aria-pressed="${detailMode === "merged" ? "true" : "false"}" type="button" data-action="quick-set-detail-mode" data-detail-mode="merged">${runtime.escapeHtml(pickLocaleText("合成新层", "Merged"))}</button>
          </div>
        </div>
        <label class="quick-pop-check">
          <input type="checkbox" data-quick-toggle="ratioOffsetCorrectionEnabled" ${ratioOn ? "checked" : ""} />
          <span>${runtime.escapeHtml(pickLocaleText("比例偏移修正（强制 1:1 跑图并裁回）", "Ratio Offset Fix (1:1 pad & crop)"))}</span>
        </label>
        <label class="quick-pop-check">
          <input type="checkbox" data-quick-toggle="localQueueEnabled" ${queueOn ? "checked" : ""} />
          <span>${runtime.escapeHtml(pickLocaleText("本地排队（逐个自动上传，避免并发冲突）", "Local Queue (upload one by one)"))}</span>
        </label>
        ${
          antiModUnlocked
            ? `<div class="quick-pop-divider"></div>
               <div class="quick-pop-row">
                 <span class="quick-pop-label">${runtime.escapeHtml(pickLocaleText("防误审色彩", "Safe Guard Color"))}</span>
                 <div class="inline-actions">
                   <button class="mini-btn quick-pop-choice-btn ${antiModColorMode === "rb-swap" ? "is-active" : ""}" aria-pressed="${antiModColorMode === "rb-swap" ? "true" : "false"}" type="button" data-action="quick-set-anti-mod-color" data-anti-mod-color="rb-swap">${runtime.escapeHtml(pickLocaleText("R↔B 互换", "R↔B"))}</button>
                   <button class="mini-btn quick-pop-choice-btn ${antiModColorMode === "orange-cyan-swap" ? "is-active" : ""}" aria-pressed="${antiModColorMode === "orange-cyan-swap" ? "true" : "false"}" type="button" data-action="quick-set-anti-mod-color" data-anti-mod-color="orange-cyan-swap">${runtime.escapeHtml(pickLocaleText("橙青互换", "O↔C"))}</button>
                   <button class="mini-btn quick-pop-choice-btn ${antiModColorMode === "hue-180" ? "is-active" : ""}" aria-pressed="${antiModColorMode === "hue-180" ? "true" : "false"}" type="button" data-action="quick-set-anti-mod-color" data-anti-mod-color="hue-180">${runtime.escapeHtml(pickLocaleText("色相 180°", "Hue 180°"))}</button>
                 </div>
               </div>
               <label class="quick-pop-check">
                 <input type="checkbox" data-quick-toggle="antiModerationFlipVertical" ${antiModFlipV ? "checked" : ""} />
                 <span>${runtime.escapeHtml(pickLocaleText("防误审同时上下翻转（默认关闭）", "Also flip vertically in Safe Guard"))}</span>
               </label>
               <div class="quick-pop-row">
                 <span class="quick-pop-label">${runtime.escapeHtml(pickLocaleText("隐藏入口", "Hidden Feature"))}</span>
                 <button class="mini-btn" type="button" data-action="quick-hide-anti-moderation">${runtime.escapeHtml(pickLocaleText("重新隐藏防误审", "Hide Safe Guard"))}</button>
               </div>`
            : ""
        }
      </div>
    `;
  }

  function missingProviderKey() {
    const state = modules.state.state;
    if (!state.currentApp || ["quick", "comfyui"].includes(state.workspaceMode)) return "";
    if (modules.state.isThirdPartyApp(state.currentApp)) {
      const provider = modules.state.getThirdPartyProviderDescriptor();
      return String(provider.config.apiKey || "").trim() ? "" : provider.shortLabel || provider.label;
    }
    return modules.runtime.isPluginRuntime() && !String(state.settings.apiKey || "").trim() ? "RunningHub" : "";
  }

  let showingInputSummary = false;
  function refreshInputSummary() {
    const state = modules.state.state;
    const taskStatusSummary = modules.runtime.getById("taskStatusSummary");
    if (!taskStatusSummary || !state.currentApp || ["quick", "comfyui"].includes(state.workspaceMode) || runState.captureInProgress || isRunCooldownActive()) return;
    const missing = (state.currentApp.inputs || []).find(input => isRequiredInput(input) && isMissingRequiredValue(input, state.formValues[input.key]));
    taskStatusSummary.textContent = missing
      ? pickLocaleText(`请先填写必填项 · ${fieldLabel(missing)}`, `Required · ${fieldLabel(missing)}`)
      : pickLocaleText("输入已就绪", "Inputs ready");
  }

  function updateRunButtonState() {
    const state = modules.state.state;
    const runButton = modules.runtime.getById("btnRun");
    const runPlusButton = modules.runtime.getById("btnRunPlus");
    const taskStatusSummary = modules.runtime.getById("taskStatusSummary");
    const runningTaskList = modules.runtime.getById("runningTaskList");
    const hasCurrentApp = !!state.currentApp;
    const runningTasks = getRunningTasks();
    const activeRunningTasks = getActiveRunningTasks();
    const queuedTasks = getLocalQueuedTasks();
    const hasRunningTask = runningTasks.length > 0;
    const activeCount = activeRunningTasks.length;
    const queuedCount = queuedTasks.length;
    const maxConcurrentTasks = getRunnableTaskLimit();
    const concurrencyReached = activeCount >= maxConcurrentTasks;
    const localQueueEnabled = isLocalQueueEnabled();
    const cooldownActive = isRunCooldownActive();
    const cooldownSeconds = Math.max(1, Math.ceil((runState.runButtonCooldownUntil - Date.now()) / 1000));
    const quickMode = state.workspaceMode === "quick";
    const comfyMode = state.workspaceMode === "comfyui";
    const comfyState = state.comfyui || {};
    const hasComfyWorkflow = Boolean(comfyState.currentWorkflow);
    const missingKey = missingProviderKey();
    const tasksButton = modules.runtime.getById("btnShowTasks");
    if (tasksButton) {
      tasksButton.hidden = !hasRunningTask;
      tasksButton.textContent = pickLocaleText("任务", "Tasks") + (activeCount + queuedCount ? ` ${activeCount + queuedCount}` : "");
    }

    if (runButton) {
      runButton.hidden = false;
      runButton.title = "";
      runButton.disabled = runState.preparingSubmission || quickMode || (comfyMode ? !hasComfyWorkflow : !hasCurrentApp) || runState.captureInProgress || (concurrencyReached && !localQueueEnabled) || cooldownActive;
      if (quickMode) {
        runButton.textContent = t("workspace.run.clickQuickEntry", undefined, pickLocaleText("点击快捷入口运行", "Pick a Quick Action to run"));
      } else if (runState.preparingSubmission && !runState.captureInProgress) {
        runButton.textContent = pickLocaleText("正在准备任务…", "Preparing task…");
      } else if (comfyMode) {
        if (!hasComfyWorkflow) {
          runButton.textContent = pickLocaleText("请先选择 ComfyUI 工作流", "Select a ComfyUI Workflow");
        } else if (runState.captureInProgress) {
          runButton.textContent = t("workspace.run.capturing", undefined, pickLocaleText("正在捕获图像...", "Capturing image..."));
        } else if (concurrencyReached && localQueueEnabled) {
          runButton.textContent = t("workspace.run.joinQueue", { count: queuedCount }, pickLocaleText("加入队列 {count} 等待", "Queue ({count} waiting)", { count: queuedCount }));
        } else if (concurrencyReached) {
          runButton.textContent = t("workspace.run.concurrencyFull", { active: activeCount, max: maxConcurrentTasks }, pickLocaleText("并发已满 {active}/{max}", "Busy {active}/{max}", { active: activeCount, max: maxConcurrentTasks }));
        } else if (cooldownActive) {
          runButton.textContent = t("workspace.run.cooldown", { seconds: cooldownSeconds }, pickLocaleText("请稍候 {seconds}s", "Wait {seconds}s", { seconds: cooldownSeconds }));
        } else {
          const wfName = String(comfyState.currentWorkflowName || "ComfyUI").trim();
          runButton.textContent = t("workspace.run.runNamed", { name: wfName }, pickLocaleText("运行 {name}", "Run {name}", { name: wfName }));
        }
      } else if (!hasCurrentApp) {
        runButton.textContent = t("workspace.run.start", undefined, pickLocaleText("开始运行", "Run"));
      } else if (runState.captureInProgress) {
        runButton.textContent = t("workspace.run.capturing", undefined, pickLocaleText("正在捕获图像...", "Capturing image..."));
      } else if (concurrencyReached && localQueueEnabled) {
        runButton.textContent = t("workspace.run.joinQueue", { count: queuedCount }, pickLocaleText("加入队列 {count} 等待", "Queue ({count} waiting)", { count: queuedCount }));
      } else if (concurrencyReached) {
        runButton.textContent = t("workspace.run.concurrencyFull", { active: activeCount, max: maxConcurrentTasks }, pickLocaleText("并发已满 {active}/{max}", "Busy {active}/{max}", { active: activeCount, max: maxConcurrentTasks }));
      } else if (cooldownActive) {
        runButton.textContent = t("workspace.run.cooldown", { seconds: cooldownSeconds }, pickLocaleText("请稍候 {seconds}s", "Wait {seconds}s", { seconds: cooldownSeconds }));
      } else if (missingKey) {
        runButton.textContent = pickLocaleText(`配置 ${missingKey} 密钥`, `Set ${missingKey} key`);
      } else if (activeCount > 0) {
        runButton.textContent = t("workspace.run.runNew", { active: activeCount, max: maxConcurrentTasks }, pickLocaleText("运行新任务 {active}/{max}", "Run New ({active}/{max})", { active: activeCount, max: maxConcurrentTasks }));
      } else {
        const displayName = modules.state.getAppDisplayName(state.currentApp);
        const batchCount = getCurrentBatchDrawCount();
        runButton.title = displayName;
        const baseLabel = t("workspace.run.start", undefined, pickLocaleText("开始运行", "Run"));
        runButton.textContent = batchCount > 1 ? `${baseLabel} ×${batchCount}` : baseLabel;
      }
    }

    renderRunQuickBar();

    if (runPlusButton) {
      const isThirdPartyApp = modules.state.isThirdPartyApp(state.currentApp);
      const plusModeEnabled = state.settings && state.settings.plusModeEnabled === true;
      runPlusButton.hidden = !plusModeEnabled || comfyMode;
      runPlusButton.disabled = Boolean(missingKey) || runState.preparingSubmission || quickMode || comfyMode || !hasCurrentApp || runState.captureInProgress || isThirdPartyApp || (concurrencyReached && !localQueueEnabled) || cooldownActive;
      runPlusButton.title = isThirdPartyApp ? "Plus 模式仅适用于 RunningHub 应用" : "使用 Plus 模式运行（48G 显存）";
      runPlusButton.setAttribute(
        "aria-label",
        isThirdPartyApp ? "Plus 模式仅适用于 RunningHub 应用" : "使用 Plus 模式运行，48G 显存"
      );
    }

    showingInputSummary = false;
    if (taskStatusSummary) {
      if (quickMode) {
        taskStatusSummary.textContent =
          activeCount > 0
            ? `后台任务：进行中 ${activeCount}/${maxConcurrentTasks} 个${queuedCount ? `，本地排队 ${queuedCount} 个` : ""}。`
            : "后台任务：选择一个快捷入口即可直接运行。";
      } else if (comfyMode) {
        taskStatusSummary.textContent =
          activeCount > 0
            ? `ComfyUI 任务：进行中 ${activeCount}/${maxConcurrentTasks} 个${queuedCount ? `，本地排队 ${queuedCount} 个` : ""}。`
            : hasComfyWorkflow
              ? `ComfyUI 已就绪：${String(comfyState.currentWorkflowName || "工作流")}。`
              : "ComfyUI：请先连接服务器并选择或导入工作流。";
      } else if (!hasCurrentApp) {
        taskStatusSummary.textContent = "后台任务：无，请先选择应用。";
      } else if (runState.captureInProgress) {
        taskStatusSummary.textContent = "后台任务：正在从 Photoshop 捕获图像，完成后即可运行。";
      } else if (concurrencyReached && localQueueEnabled) {
        taskStatusSummary.textContent = `后台任务：进行中 ${activeCount}/${maxConcurrentTasks} 个，本地排队 ${queuedCount} 个；新任务会先排队，空出位置后自动提交。`;
      } else if (concurrencyReached) {
        taskStatusSummary.textContent = `后台任务：进行中 ${activeCount}/${maxConcurrentTasks} 个，已达到并发上限，请等待任务完成或在卡片中取消。`;
      } else if (cooldownActive) {
        taskStatusSummary.textContent = `后台任务：已进入提交冷却，${cooldownSeconds}s 后可继续发送新任务。`;
      } else if (activeCount > 0) {
        taskStatusSummary.textContent = `后台任务：进行中 ${activeCount}/${maxConcurrentTasks} 个${queuedCount ? `，本地排队 ${queuedCount} 个` : ""}，可继续发送新任务，也可在卡片中逐个取消。`;
      } else if (missingKey) {
        taskStatusSummary.textContent = pickLocaleText(`尚未配置 ${missingKey} API Key，点击上方按钮前往设置。`, `Add your ${missingKey} API key using the button above.`);
      } else if (hasRunningTask) {
        taskStatusSummary.textContent = `后台任务：当前无进行中任务，已保留最近 ${runningTasks.length} 条任务卡片。`;
      } else {
        showingInputSummary = true;
        refreshInputSummary();
      }
    }

    if (quickMode) {
      const appPickerMeta = modules.runtime.getById("appPickerMeta");
      if (appPickerMeta) appPickerMeta.innerHTML = renderQuickModeMeta();
    }

    if (runningTaskList) {
      syncRunningTaskListDom(runningTaskList, runningTasks);
    }

    document.querySelectorAll(".quick-entry-run-btn").forEach((button) => {
      const isSubmitting = button.dataset.submitting === "true";
      const concurrencyLabel = formatConcurrencyLabel(activeCount, maxConcurrentTasks);
      button.disabled = runState.preparingSubmission || isSubmitting || (concurrencyReached && !localQueueEnabled) || cooldownActive;
      if (isSubmitting) {
        button.textContent = `提交中 ${concurrencyLabel}`;
      } else if (concurrencyReached && localQueueEnabled) {
        button.textContent = `排队 ${queuedCount}`;
      } else if (concurrencyReached) {
        button.textContent = `并发已满 ${concurrencyLabel}`;
      } else if (cooldownActive) {
        button.textContent = `稍候 ${cooldownSeconds}s`;
      } else if (activeCount > 0) {
        button.textContent = `运行 ${concurrencyLabel}`;
      } else {
        button.textContent = "运行";
      }
    });

    if (modules.sound && typeof modules.sound.handleQueueState === "function") {
      modules.sound.handleQueueState(activeCount);
    }

    ensureTaskTickerState();
  }

  function getQuickEntryDisplayTitle(entry, index, entries) {
    const title = String((entry && entry.title) || "未命名快捷入口").trim() || "未命名快捷入口";
    const sameBefore = entries
      .slice(0, index)
      .filter((item) => String((item && item.title) || "").trim() === title).length;
    return sameBefore > 0 ? `${title} (${sameBefore + 1})` : title;
  }

  function getQuickEntrySubtitle(entry) {
    if (entry && entry.provider === "thirdParty") {
      const tp = entry.thirdParty && typeof entry.thirdParty === "object" ? entry.thirdParty : {};
      const providerLabel = tp.provider === "gemini" ? "Gemini" : "GRS";
      const channelName = String(tp.channelLabel || tp.channelId || (tp.provider === "grs" ? "GRS" : "")).trim();
      const modelName = String(tp.model || "").trim();
      if (isMomoChannel(tp.channelId) && modelName === "midjourney") {
        const selection = entry.imageBindings?.length
          ? pickLocaleText("旧版选区绑定 · 请更新参考图", "Legacy selection binding · update the reference")
          : pickLocaleText("无需选区", "No selection required");
        return `${selection} · ${channelName} · Midjourney`;
      }
      return ["第三方", providerLabel, channelName, modelName, "需要选区"].filter(Boolean).join(" · ");
    }
    return String((entry && entry.appRef && entry.appRef.appName) || "未命名应用") + " · 需要选区";
  }

  function renderQuickEntriesPanel() {
    const runtime = modules.runtime;
    const entries = Array.isArray(modules.state.state.quickEntries) ? modules.state.state.quickEntries : [];
    if (entries.length === 0) {
      return `
        <div class="quick-entry-panel">
          <div class="empty-panel">
            <h4>还没有快捷入口</h4>
            <p>切回普通应用或第三方 API，填好参数后点击“快捷”，即可把当前应用和非图片参数保存成一个入口。</p>
          </div>
        </div>
      `;
    }

    return `
      <div class="quick-entry-panel">
        <div class="quick-entry-list">
          ${entries
            .map((entry, index) => {
              const id = runtime.escapeHtml(String(entry.id || ""));
              const title = runtime.escapeHtml(getQuickEntryDisplayTitle(entry, index, entries));
              const subtitle = runtime.escapeHtml(getQuickEntrySubtitle(entry));
              const runCount = Number(entry.meta && entry.meta.runCount) || 0;
              return `
                <article class="quick-entry-card" data-quick-entry-id="${id}">
                  <div class="quick-entry-main">
                    <strong>${title}</strong>
                    <span>${subtitle}${runCount > 0 ? ` · 已运行 ${runtime.escapeHtml(String(runCount))} 次` : ""}</span>
                  </div>
                  <div class="inline-actions quick-entry-actions">
                    <button class="mini-btn quick-entry-run-btn" type="button" data-action="run-quick-entry" data-quick-entry-id="${id}">运行</button>
                    <button class="mini-btn" type="button" data-action="rename-quick-entry" data-quick-entry-id="${id}">改名</button>
                    <button class="mini-btn" type="button" data-action="delete-quick-entry" data-quick-entry-id="${id}">删</button>
                  </div>
                </article>
              `;
            })
            .join("")}
        </div>
      </div>
    `;
  }

  function renderWorkspace() {
    const runtime = modules.runtime;
    const state = modules.state.state;
    updateThirdPartyDynamicOptions(state.formValues && state.formValues.model);
    const appPickerMeta = runtime.getById("appPickerMeta");
    const dynamicInputContainer = runtime.getById("dynamicInputContainer");
    const workspaceInputArea = runtime.getById("workspaceInputArea");
    const createQuickEntryButton = runtime.getById("btnCreateQuickEntry");
    const quickMode = state.workspaceMode === "quick";
    const comfyMode = state.workspaceMode === "comfyui";

    if (appPickerMeta) {
      appPickerMeta.innerHTML = quickMode
        ? renderQuickModeMeta()
        : comfyMode && modules.comfyui
          ? modules.comfyui.renderMeta()
          : renderAppMeta(state.currentApp);
    }
    renderWorkspaceAccountSummary();
    if (!quickMode && !comfyMode && modules.state.isThirdPartyApp(state.currentApp)) {
      void refreshThirdPartyAccountSummary(getCurrentThirdPartyAccountPayload(), { quiet: true });
    }

    document.body.classList.toggle("workspace-mode-quick", quickMode);
    document.body.classList.toggle("workspace-mode-comfyui", comfyMode);
    if (workspaceInputArea) {
      workspaceInputArea.classList.toggle("workspace-quick-card", quickMode);
      workspaceInputArea.classList.toggle("workspace-comfy-card", comfyMode);
    }
    if (createQuickEntryButton) {
      createQuickEntryButton.hidden = quickMode || comfyMode;
      createQuickEntryButton.disabled = !state.currentApp;
    }

    renderImageInputArea();

    if (dynamicInputContainer) {
      if (quickMode) {
        dynamicInputContainer.innerHTML = renderQuickEntriesPanel();
      } else if (comfyMode && modules.comfyui) {
        dynamicInputContainer.innerHTML = modules.comfyui.renderPanel();
      } else if (!state.currentApp) {
        dynamicInputContainer.innerHTML =
          '<div class="empty-panel"><h4>动态表单区</h4><p>请先选择一个已保存应用，后续这里会根据输入结构动态渲染表单。</p></div>';
      } else if (!Array.isArray(state.currentApp.inputs) || state.currentApp.inputs.length === 0) {
        dynamicInputContainer.innerHTML = `<div class="empty-panel"><h4>${runtime.escapeHtml(modules.state.getAppDisplayName(state.currentApp))}</h4><p>当前应用还没有输入结构。你可以先去设置页编辑应用，手动补齐输入 JSON。</p></div>`;
      } else {
        dynamicInputContainer.innerHTML = `<div class="dynamic-form">${renderAppFields(state.currentApp)}</div>`;
        if (state.currentApp.newApiMidjourney) {
          syncNewApiMidjourneyVersionFields(dynamicInputContainer, state.formValues);
          syncNewApiMidjourneyReferenceFields(dynamicInputContainer, state.formValues);
        }
      }
    }

    updateRunButtonState();
    renderRunQuickBar();
    if (modules.resultGallery && typeof modules.resultGallery.renderStrip === "function") {
      modules.resultGallery.renderStrip();
    }
    if (modules.settings && typeof modules.settings.refreshThemeSkin === "function") {
      modules.settings.refreshThemeSkin();
    }
  }

  function clearLastResult() {
    modules.state.state.lastResult = { appName: "", sourceDocument: null, outputUrl: "", dataUrl: "", filePath: "", resultImage: null, cachedResult: false, taskId: "", placedAt: 0 };
    updateRunButtonState();
  }

  function markLastResultPlaced(result) {
    const last = modules.state.state.lastResult;
    if (!last || !result || !result.taskId || last.taskId !== result.taskId) return;
    if (last.filePath && result.filePath && last.filePath !== result.filePath) return;
    if (last.outputUrl && result.outputUrl && last.outputUrl !== result.outputUrl) return;
    last.placedAt = Date.now();
    if (result.cachedResult && last.filePath === result.filePath) {
      last.filePath = "";
      last.cachedResult = false;
    }
  }

  async function showLocalOriginal(item, openFolder = true) {
    const source = item;
    let saved;
    try {
      saved = await saveLocalOriginal(modules.runtime, source, openFolder);
    } catch (error) {
      if (!openFolder || !source.outputUrl || !/下载|download|fetch|HTTP|过期|截断/i.test(error.message)) throw error;
      const refreshed = await refreshAutoPlacementResultReference(source);
      if (refreshed === source || (!refreshed.dataUrl && !refreshed.filePath && refreshed.outputUrl === source.outputUrl)) throw error;
      saved = await saveLocalOriginal(modules.runtime, refreshed, true);
    }
    if (openFolder) modules.ui.logToWorkspace(`本地原图：${saved.filePath}`, "success");
    return saved;
  }

  function setLastResult(payload) {
    const data = payload && typeof payload === "object" ? payload : {};
    modules.state.state.lastResult = {
      appName: String(data.appName || "").trim(),
      sourceDocument: data.sourceDocument && typeof data.sourceDocument === "object" ? data.sourceDocument : null,
      outputUrl: String(data.outputUrl || "").trim(),
      dataUrl: String(data.dataUrl || "").trim(),
      filePath: String(data.filePath || "").trim(),
      resultImage: data.resultImage && typeof data.resultImage === "object" ? { ...data.resultImage } : null,
      cachedResult: data.cachedResult === true,
      taskId: String(data.taskId || "").trim(),
      placedAt: Number(data.placedAt) > 0 ? Number(data.placedAt) : 0
    };
    updateRunButtonState();
  }

  async function refreshPhotoshopDocumentStatus(options = {}) {
    const state = modules.state.state;
    if (!modules.runtime.isPluginRuntime()) return null;
    try {
      const info = await modules.runtime.callHost("photoshop.getActiveDocumentInfo", []);
      state.currentDocumentInfo = info && typeof info === "object" ? info : null;
      if (!options.quiet && info && info.ok) modules.ui.logToWorkspace(`Photoshop 当前文档：${info.title} (#${info.documentId})`, "info");
      return state.currentDocumentInfo;
    } catch (_) {
      state.currentDocumentInfo = null;
      return null;
    }
  }

  async function captureSourceDocumentInfo() {
    if (!modules.runtime.isPluginRuntime()) return null;
    return refreshPhotoshopDocumentStatus({ quiet: true });
  }

  async function captureCurrentDocumentImage(overrideOptions = null) {
    if (!modules.runtime.isPluginRuntime()) throw new Error("浏览器预览模式下无法捕获 Photoshop 图像");
    const extra = overrideOptions && typeof overrideOptions === "object" ? overrideOptions : {};
    const settings = { ...getImageCaptureSettings(), ...extra };
    const ignoreSelection = settings.ignoreSelection === true || settings.captureFullDocument === true;
    const irregularEnabled = Boolean(
      !ignoreSelection &&
      modules.state.state.settings &&
      modules.state.state.settings.irregularSelectionEnabled === true &&
      modules.selectionMask &&
      typeof modules.selectionMask.captureIrregularAsset === "function"
    );
    logImageCaptureTrace("准备调用宿主捕获", { ...settings, irregularEnabled });
    let captured = null;
    if (irregularEnabled) {
      const docInfo = await refreshPhotoshopDocumentStatus({ quiet: true });
      const selectionBounds = cloneSelectionBounds(docInfo && docInfo.selectionBounds);
      if (docInfo && docInfo.hasActiveDocument && selectionBounds) {
        captured = await modules.selectionMask.captureIrregularAsset({
          ...settings,
          expectedDocumentId: Number(docInfo.documentId) || 0,
          expectedSelectionBounds: selectionBounds
        });
      }
    }
    if (!captured) {
      captured = await modules.runtime.callHost("photoshop.captureDocumentPreview", [settings], { timeoutMs: 60000 });
    }
    logImageCaptureTrace("宿主已返回捕获结果", {
      ok: Boolean(captured && captured.ok),
      width: captured && captured.width,
      height: captured && captured.height,
      hasBase64: Boolean(captured && String(captured.base64 || "").trim()),
      hasDataUrl: Boolean(captured && String(captured.dataUrl || "").trim()),
      hasSelectionMask: Boolean(captured && captured.selectionMask && captured.selectionMask.placementMaskDataUrl),
      uploadBytes: captured && captured.uploadBytes,
      uploadWidth: captured && captured.uploadWidth,
      uploadHeight: captured && captured.uploadHeight,
      uploadQuality: captured && captured.uploadQuality
    });
    const asset = pushCapturedAsset(captured);
    if (!asset) {
      throw new Error("宿主已返回结果，但未生成可用预览资源");
    }
    modules.ui.logToWorkspace(
      `已捕获 Photoshop ${asset.selectionMask && asset.selectionMask.placementMaskDataUrl ? "不规则选区" : "文档"}图像：预览 ${asset.width}x${asset.height}，上传 ${asset.uploadWidth || "-"}x${asset.uploadHeight || "-"} · ${(asset.uploadBytes || 0) / (1024 * 1024) > 0 ? `${((asset.uploadBytes || 0) / (1024 * 1024)).toFixed(2)}MB` : "-"}`,
      "success"
    );
    renderWorkspace();
    return asset;
  }

  async function saveMomoReferenceFile(button) {
    if (runState.captureInProgress || button.disabled) return;
    button.disabled = true;
    pauseAutoPlacementRetry();
    try {
      // Export only. Keep the selected pixels out of form values, capture history and API calls.
      const captured = await modules.runtime.callHost("photoshop.captureDocumentPreview", [getImageCaptureSettings()], { timeoutMs: 60000 });
      const image = buildImageInputPayloadValue(captured);
      const saved = await modules.runtime.callHost("file.saveImage", [{
        filename: `midjourney-${Date.now()}`,
        ...(image.dataUrl ? { dataUrl: image.dataUrl } : { base64: image.base64, mimeType: image.mimeType })
      }], { timeoutMs: 600000 });
      if (saved?.outcome === "saved") {
        const message = pickLocaleText("已保存到本机。请上传到墨墨素材库，再粘贴公开链接。", "Saved locally. Upload the file to Momo’s media library, then paste the public URL.");
        button.parentElement.querySelector('[role="status"]').textContent = message;
        modules.ui.logToWorkspace(message, "success");
      }
    } catch (error) {
      modules.ui.logToWorkspace(pickLocaleText("参考图另存失败", "Could not save the reference") + " · " + error.message, "error");
    } finally {
      button.disabled = false;
      resumeAutoPlacementRetry();
    }
  }

  async function handleCaptureFieldClick(actionTarget) {
    const key = actionTarget && actionTarget.getAttribute("data-form-key");
    if (!key) return;

    const triggerButton =
      actionTarget.matches("button")
        ? actionTarget
        : actionTarget.querySelector('.image-capture-primary-btn[data-action="capture-field-image"][data-form-key]');

    const card = actionTarget.closest(".image-capture-field-card");
    if ((triggerButton && triggerButton.disabled) || (card && card.dataset.captureBusy === "true")) return;

    if (triggerButton) triggerButton.disabled = true;
    if (card) card.dataset.captureBusy = "true";

    pauseAutoPlacementRetry();
    try {
      logImageCaptureTrace("收到点击事件", {
        key,
        trigger: actionTarget.matches("button") ? "button" : "card"
      });
      const asset = await captureAndAssignToInput(key);
      const captureModeLabel = asset && asset.selectionMask && asset.selectionMask.placementMaskDataUrl
        ? "不规则选区"
        : asset.capturedFromSelection
          ? "选区"
          : "文档";
      modules.ui.logToWorkspace(
        `已捕获并写入字段：${key} (${captureModeLabel})`,
        "success"
      );
    } catch (error) {
      modules.ui.logToWorkspace(`图像捕获失败：${error.message}`, "error", { stage: "capture", provider: "Photoshop" });
    } finally {
      resumeAutoPlacementRetry();
      if (card) delete card.dataset.captureBusy;
      if (triggerButton) triggerButton.disabled = false;
    }
  }

  function findQuickEntryApp(entry) {
    const appRef = entry && entry.appRef ? entry.appRef : {};
    const savedAppId = String(appRef.savedAppId || "").trim();
    const runningHubAppId = String(appRef.appId || "").trim();
    return (
      modules.state.state.apps.find((app) => savedAppId && String(app.id || "") === savedAppId) ||
      modules.state.state.apps.find((app) => runningHubAppId && String(modules.state.resolveAppId(app)) === runningHubAppId) ||
      null
    );
  }

  function getQuickEntryImageInput(entry, app) {
    const imageInputs = findImageInputs(app);
    if (imageInputs.length === 0) return null;
    const bindings = Array.isArray(entry && entry.imageBindings) ? entry.imageBindings : [];
    if (app.newApiMidjourney) return null;
    for (const binding of bindings) {
      const key = String((binding && binding.inputKey) || "").trim();
      const matched = imageInputs.find((input) => String(input.key || "") === key);
      if (matched) return matched;
    }
    return imageInputs.find((input) => input.required) || imageInputs[0] || null;
  }

  function buildQuickRunPayload(entry, app, values) {
    const currentAppId = modules.state.resolveAppId(app) || String(entry.appRef && entry.appRef.appId || "").trim();
    const payload = {
      appId: currentAppId,
      appName: String((entry && entry.title) || modules.state.getAppDisplayName(app)),
      app: {
        id: app.id,
        appId: currentAppId,
        name: app.name,
        inputs: Array.isArray(app.inputs) ? app.inputs : []
      },
      apiKey: modules.state.state.settings.apiKey || "",
      region: modules.state.state.settings.runningHubRegion,
      inputs: normalizePayloadInputs(app, values),
      settings: {
        pollInterval: modules.state.state.settings.pollInterval,
        timeout: modules.state.state.settings.timeout,
        maxConcurrentTasks: modules.state.state.settings.maxConcurrentTasks,
        ratioOffsetCorrectionEnabled: modules.state.state.settings.ratioOffsetCorrectionEnabled === true,
        antiModerationUnlocked: modules.state.state.settings.antiModerationUnlocked === true,
        antiModerationEnabled: modules.state.state.settings.antiModerationUnlocked === true && modules.state.state.settings.antiModerationEnabled === true,
        antiModerationColorMode: modules.state.state.settings.antiModerationColorMode,
        antiModerationFlipVertical: modules.state.state.settings.antiModerationFlipVertical === true,
        runningHubRegion: modules.state.state.settings.runningHubRegion
      }
    };
    modules.state.state.lastRunPayload = payload;
    return payload;
  }

  async function ensureSelectionForQuickEntry(entry) {
    const docInfo = await refreshPhotoshopDocumentStatus({ quiet: true });
    if (!docInfo || !docInfo.hasActiveDocument) {
      throw new Error("请先打开 Photoshop 文档，再运行快捷入口。");
    }
    if (!cloneSelectionBounds(docInfo.selectionBounds)) {
      const title = String((entry && entry.title) || "该快捷入口").trim() || "该快捷入口";
      throw new Error(`未检测到 Photoshop 选区。\n请先框选要处理的区域，再运行“${title}”。`);
    }
    return docInfo;
  }

  async function runQuickEntry(entryId) {
    return prepareSubmission(() => prepareQuickEntry(entryId));
  }

  async function prepareQuickEntry(entryId) {
    const entry = modules.state.state.quickEntries.find((item) => String(item.id || "") === String(entryId || ""));
    if (!entry) throw new Error("未找到快捷入口");
    if (!modules.runtime.isPluginRuntime()) throw new Error("浏览器预览模式下无法运行快捷入口");

    if (entry.provider === "thirdParty") {
      if (!canAcceptQueuedSubmission()) {
        throw new Error(`已达到最大并发数 ${getMaxConcurrentTasks()}，请等待部分任务完成后再继续发送。`);
      }
      if (isRunCooldownActive()) throw new Error("请不要短时间连续点击运行按钮，稍后再试。");

      const tp = entry.thirdParty && typeof entry.thirdParty === "object" ? entry.thirdParty : {};
      const descriptor = modules.state.getThirdPartyProviderDescriptor(
        modules.state.state.thirdPartySettings,
        { provider: tp.provider, channelId: tp.channelId }
      );
      const channelDisplay = String(
        tp.channelLabel || (descriptor && descriptor.label) || tp.channelId || (tp.provider === "gemini" ? "Gemini" : "GRS")
      ).trim();
      if (!descriptor || descriptor.exists === false || !String(descriptor.config && descriptor.config.apiKey || "").trim()) {
        throw new Error(`快捷入口锁定的 ${channelDisplay} 未配置 API Key，请在第三方支持中配置`);
      }
      if (descriptor.id === "gemini" && !String(descriptor.apiUrl || "").trim()) {
        throw new Error(`快捷入口锁定的 ${channelDisplay} 未配置服务地址，请在第三方支持中配置`);
      }

      const app = modules.state.getThirdPartyApp({ model: tp.model, descriptor });
      if (app.newApiMidjourney && entry.imageBindings?.length) {
        throw new Error("此快捷入口保存了旧版 Midjourney 选区参考图，无法自动恢复。请在 MJ 表单重新捕获图片，或更新为公开图片链接后再创建快捷入口。");
      }
      const imageInput = getQuickEntryImageInput(entry, app);
      const docInfo = app.newApiMidjourney ? await captureSourceDocumentInfo() : await ensureSelectionForQuickEntry(entry);

      markRunCooldown();
      clearLastResult();
      const asset = imageInput ? await captureCurrentDocumentImage() : null;
      const lockedOverrides = { model: tp.model };
      if (tp.mode) lockedOverrides.mode = tp.mode;
      if (tp.speed) lockedOverrides.speed = tp.speed;
      if (tp.aspectRatio) lockedOverrides.aspectRatio = tp.aspectRatio;
      if (tp.aspectRatioCustom) lockedOverrides.aspectRatioCustom = tp.aspectRatioCustom;
      if (tp.resolution) lockedOverrides.resolution = tp.resolution;
      if (tp.background) lockedOverrides.background = tp.background;
      if (typeof tp.layer === "boolean") lockedOverrides.layer = tp.layer;
      if (tp.layer_max_count) lockedOverrides.layer_max_count = tp.layer_max_count;
      if (tp.quality) lockedOverrides.quality = tp.quality;
      if (tp.style) lockedOverrides.style = tp.style;
      if (tp.model_version) lockedOverrides.model_version = tp.model_version;
      if (tp.response_format) lockedOverrides.response_format = tp.response_format;

      const values = {
        ...modules.state.buildDefaultFormValues(app),
        ...(entry.inputValues && typeof entry.inputValues === "object" ? entry.inputValues : {}),
        ...lockedOverrides,
        ...(imageInput && asset ? { [String(imageInput.key || "")]: cloneCaptureAsset(asset) } : {})
      };
      if (app.newApiMidjourney) {
        for (const [key, linksKey] of [
          ["imageUrls", "imageUrlLinks"], ["styleUrls", "styleUrlLinks"], ["characterUrls", "characterUrlLinks"]
        ]) {
          const legacyUrl = entry.inputValues && entry.inputValues[key];
          if (typeof legacyUrl === "string" && /^https?:\/\//i.test(legacyUrl.trim())) {
            values[linksKey] = values[linksKey] || legacyUrl;
          }
        }
      }
      const effectiveValues = validateAppValues(app, values);
      const payload = buildThirdPartyRunPayload({
        app,
        inputs: effectiveValues,
        descriptorOverride: descriptor,
        appName: entry.title
      });
      const sourceDocument = await captureSubmissionDestination(payload, app, effectiveValues, (asset && asset.document) || docInfo || null);
      await modules.quickEntries.markQuickEntryRan(entry.id);
      enqueueRunTaskFlow(payload, sourceDocument);
      return { payload, sourceDocument };
    }

    const app = findQuickEntryApp(entry);
    if (!app) throw new Error(`快捷入口引用的应用不存在：${entry.appRef && entry.appRef.appName ? entry.appRef.appName : entry.title}`);
    if (modules.state.normalizeRunningHubRegion(app.region) !== modules.state.normalizeRunningHubRegion(modules.state.state.settings.runningHubRegion)) {
      throw new Error("该快捷入口属于另一个 RunningHub 区域，请先在设置页切换服务区域");
    }
    if (!modules.state.state.settings.apiKey) throw new Error("请先在设置页保存 RunningHub API Key");
    if (!modules.state.resolveAppId(app)) throw new Error("快捷入口引用的应用缺少有效的 appId，请重新保存应用后再创建快捷入口");
    if (!canAcceptQueuedSubmission()) {
      throw new Error(`已达到最大并发数 ${getMaxConcurrentTasks()}，请等待部分任务完成后再继续发送。`);
    }
    if (isRunCooldownActive()) throw new Error("请不要短时间连续点击运行按钮，稍后再试。");

    const imageInput = getQuickEntryImageInput(entry, app);
    if (!imageInput) throw new Error("快捷入口引用的应用没有可绑定的图片字段");
    await ensureSelectionForQuickEntry(entry);

    markRunCooldown();
    clearLastResult();
    const asset = await captureCurrentDocumentImage();
    const values = {
      ...modules.state.buildDefaultFormValues(app),
      ...(entry.inputValues && typeof entry.inputValues === "object" ? entry.inputValues : {}),
      [String(imageInput.key || "")]: cloneCaptureAsset(asset)
    };
    const effectiveValues = validateAppValues(app, values);
    const payload = buildQuickRunPayload(entry, app, effectiveValues);
    const sourceDocument = resolveSourceDocumentFromImageInputs(app, effectiveValues, asset.document || null);
    await modules.quickEntries.markQuickEntryRan(entry.id);
    enqueueRunTaskFlow(payload, sourceDocument);
    return { payload, sourceDocument };
  }

  function bindWorkspaceActions() {
    const runButton = modules.runtime.getById("btnRun");
    const runPlusButton = modules.runtime.getById("btnRunPlus");
    const appPickerMeta = modules.runtime.getById("appPickerMeta");
    const dynamicInputContainer = modules.runtime.getById("dynamicInputContainer");
    const createQuickEntryButton = modules.runtime.getById("btnCreateQuickEntry");
    const quickEntryNameTitle = modules.runtime.getById("quickEntryNameTitle");
    const quickEntryNameInput = modules.runtime.getById("quickEntryNameInput");
    const quickEntryNameClose = modules.runtime.getById("quickEntryNameModalClose");
    const quickEntryNameCancel = modules.runtime.getById("btnCancelQuickEntryName");
    const quickEntryNameSave = modules.runtime.getById("btnSaveQuickEntryName");
    const quickEntryNameHint = modules.runtime.getById("quickEntryNameHint");
    const quickEntryDeleteClose = modules.runtime.getById("quickEntryDeleteModalClose");
    const quickEntryDeleteCancel = modules.runtime.getById("btnCancelQuickEntryDelete");
    const quickEntryDeleteConfirm = modules.runtime.getById("btnConfirmQuickEntryDelete");
    const quickEntryDeleteHint = modules.runtime.getById("quickEntryDeleteHint");
    const quickEntryNoticeTitle = modules.runtime.getById("quickEntryNoticeTitle");
    const quickEntryNoticeHint = modules.runtime.getById("quickEntryNoticeHint");
    const quickEntryNoticeClose = modules.runtime.getById("quickEntryNoticeModalClose");
    const quickEntryNoticeConfirm = modules.runtime.getById("btnConfirmQuickEntryNotice");
    const quickEntryDialogState = {
      nameMode: "create",
      targetEntryId: "",
      deleteEntryId: ""
    };

    function getQuickEntryNoticeTitle(message) {
      if (/未检测到 Photoshop 选区/.test(message)) return "运行前需要选区";
      if (/请先打开 Photoshop 文档/.test(message)) return "需要打开文档";
      return "快捷入口无法运行";
    }

    function openQuickEntryNoticeModal(message) {
      const notice = String(message || "快捷入口无法运行，请检查当前 Photoshop 状态后重试。").trim();
      if (quickEntryNoticeTitle) quickEntryNoticeTitle.textContent = getQuickEntryNoticeTitle(notice);
      if (quickEntryNoticeHint) modules.runtime.setSummaryStatus(quickEntryNoticeHint, notice, "warn");
      setModalOpen("quickEntryNoticeModal", true);
      window.setTimeout(() => quickEntryNoticeConfirm && quickEntryNoticeConfirm.focus(), 0);
    }

    function closeQuickEntryNoticeModal() {
      setModalOpen("quickEntryNoticeModal", false);
    }

    function openThirdPartySettings() {
      modules.ui.setActiveView("tabSettings");
      const details = modules.runtime.getById("thirdPartySettingsDetails");
      if (details) details.open = true;
      window.setTimeout(() => {
        const control = modules.runtime.getById("thirdPartyProviderControl");
        if (control && typeof control.scrollIntoView === "function") control.scrollIntoView({ block: "center" });
        const activeButton = control && control.querySelector(".region-segmented-btn.is-active");
        if (activeButton && typeof activeButton.focus === "function") activeButton.focus();
      }, 0);
    }

    document.addEventListener("click", async (event) => {
      const quickPop = modules.runtime.getById("workspaceQuickMorePopover");
      const quickBar = modules.runtime.getById("workspaceQuickBar");
      if (
        quickMorePopoverOpen &&
        quickPop &&
        !quickPop.contains(event.target) &&
        !(quickBar && quickBar.contains(event.target))
      ) {
        quickMorePopoverOpen = false;
        renderRunQuickBar();
      }

      const target = event.target && event.target.closest ? event.target.closest("[data-action]") : null;
      if (!target) {
        const versionTarget = event.target && event.target.closest
          ? event.target.closest(".version-text, #updateCurrentVersionText")
          : null;
        if (versionTarget) {
          void handleVersionEasterEggClick();
        }
        return;
      }
      const action = target.getAttribute("data-action");

      if (action === "quick-toggle-irregular") {
        event.preventDefault();
        const nextVal = !(modules.state.state.settings.irregularSelectionEnabled === true);
        if (modules.settings && typeof modules.settings.patchQuickSettings === "function") {
          await modules.settings.patchQuickSettings(
            { irregularSelectionEnabled: nextVal },
            {
              logMessage: nextVal
                ? pickLocaleText("已开启「不规则选区模式」：将按选区轮廓扩展羽化回贴。", "Irregular Selection enabled.")
                : pickLocaleText("已关闭「不规则选区模式」，恢复常规矩形选区。", "Irregular Selection disabled.")
            }
          );
        }
        return;
      }

      if (action === "quick-toggle-auto-return") {
        event.preventDefault();
        const nextVal = !(modules.state.state.settings.autoReturnToPhotoshop !== false);
        if (modules.settings && typeof modules.settings.patchQuickSettings === "function") {
          await modules.settings.patchQuickSettings(
            { autoReturnToPhotoshop: nextVal },
            {
              logMessage: nextVal
                ? pickLocaleText("已切回「自动回贴」：返图完成自动贴回 PS 并同步收入画廊。", "Switched to Auto Place mode.")
                : pickLocaleText("已切为「仅进画廊（抽卡模式）」：返图暂不贴回画布，可在画廊对比挑选。", "Switched to Gallery-Only pick mode.")
            }
          );
        }
        if (modules.resultGallery && typeof modules.resultGallery.renderStrip === "function") {
          modules.resultGallery.renderStrip();
        }
        return;
      }

      if (action === "quick-toggle-blend-match") {
        event.preventDefault();
        if (modules.blendMatch && typeof modules.blendMatch.setAutoEnabled === "function") {
          const cur = Boolean(modules.blendMatch.getSettings && modules.blendMatch.getSettings().autoEnabled);
          const ok = modules.blendMatch.setAutoEnabled(!cur);
          if (ok) {
            modules.ui.logToWorkspace(
              !cur
                ? pickLocaleText("已开启「返图后自动对齐与校色」。", "Auto Blend Match enabled.")
                : pickLocaleText("已关闭「返图后自动对齐与校色」。", "Auto Blend Match disabled."),
              "info"
            );
          }
        }
        return;
      }

      if (action === "quick-toggle-detail-transfer") {
        event.preventDefault();
        const nextVal = !(modules.state.state.settings.autoDetailTransferEnabled === true);
        if (modules.settings && typeof modules.settings.patchQuickSettings === "function") {
          await modules.settings.patchQuickSettings(
            { autoDetailTransferEnabled: nextVal },
            {
              logMessage: nextVal
                ? pickLocaleText(`已开启「返图后自动细节迁移」（半径 ${modules.state.state.settings.autoDetailTransferRadius || 5}px）。`, "Auto Detail Transfer enabled.")
                : pickLocaleText("已关闭「返图后自动细节迁移」。", "Auto Detail Transfer disabled.")
            }
          );
        }
        return;
      }

      if (action === "quick-cycle-batch") {
        event.preventDefault();
        if (getBatchDrawRestrictionHint()) return;
        const cur = getCurrentBatchDrawCount();
        const next = cur >= 4 ? 1 : cur + 1;
        const autoSwitchToGallery = next > 1 && modules.state.state.settings.autoReturnToPhotoshop !== false;
        const patch = autoSwitchToGallery
          ? { batchDrawCount: next, autoReturnToPhotoshop: false }
          : { batchDrawCount: next };
        if (modules.settings && typeof modules.settings.patchQuickSettings === "function") {
          await modules.settings.patchQuickSettings(
            patch,
            {
              logMessage: autoSwitchToGallery
                ? pickLocaleText(`已设置单次抽卡 ×${next} 张，并自动切换为「仅进画廊」方便宫格挑卡（避免多张直接叠盖图层）。`, `Batch draw set to ×${next} and switched to Gallery-Only mode.`)
                : next > 1
                  ? pickLocaleText(`已设置单次抽卡 ×${next} 张。`, `Batch draw count set to ×${next}.`)
                  : pickLocaleText("已恢复单次生成 ×1 张。", "Batch draw count reset to ×1.")
            }
          );
        }
        if (modules.resultGallery && typeof modules.resultGallery.renderStrip === "function") {
          modules.resultGallery.renderStrip();
        }
        return;
      }

      if (action === "quick-set-feather") {
        event.preventDefault();
        const nextPx = Math.min(256, Math.max(0, Number(target.getAttribute("data-feather-px") ?? 36)));
        if (modules.settings && typeof modules.settings.patchQuickSettings === "function") {
          await modules.settings.patchQuickSettings(
            { generativeFillFeather: nextPx },
            {
              logMessage: pickLocaleText(`已将不规则选区羽化设为 ${nextPx}px。`, `Irregular selection feather set to ${nextPx}px.`)
            }
          );
        }
        return;
      }

      if (action === "quick-toggle-more") {
        event.preventDefault();
        quickMorePopoverOpen = !quickMorePopoverOpen;
        renderRunQuickBar();
        return;
      }

      if (action === "quick-close-more") {
        event.preventDefault();
        quickMorePopoverOpen = false;
        renderRunQuickBar();
        return;
      }

      if (action === "quick-set-detail-mode") {
        event.preventDefault();
        const mode = target.getAttribute("data-detail-mode") === "merged" ? "merged" : "grouped";
        if (modules.settings && typeof modules.settings.patchQuickSettings === "function") {
          await modules.settings.patchQuickSettings({ autoDetailTransferOutputMode: mode }, { quiet: true });
        }
        return;
      }

      if (action === "quick-toggle-anti-moderation") {
        event.preventDefault();
        const settings = modules.state.state.settings || {};
        if (settings.antiModerationUnlocked !== true) return;
        const nextVal = !(settings.antiModerationEnabled === true);
        const colorMode = modules.antiModeration
          ? modules.antiModeration.normalizeColorMode(settings.antiModerationColorMode)
          : (settings.antiModerationColorMode || "rb-swap");
        const modeLabel = modules.antiModeration
          ? modules.antiModeration.getColorModeLabel(colorMode, isEnglish())
          : "R↔B 互换";
        const flipSuffix = settings.antiModerationFlipVertical === true
          ? pickLocaleText(" + 上下翻转", " + Vertical Flip")
          : "";
        if (modules.settings && typeof modules.settings.patchQuickSettings === "function") {
          await modules.settings.patchQuickSettings(
            { antiModerationEnabled: nextVal },
            {
              logMessage: nextVal
                ? pickLocaleText(`已开启「防误审」（${modeLabel}${flipSuffix}）：上传前自动反向，返图后自动还原。`, `Safe Guard enabled (${modeLabel}${flipSuffix}).`)
                : pickLocaleText("已关闭「防误审」。", "Safe Guard disabled.")
            }
          );
        }
        return;
      }

      if (action === "quick-set-anti-mod-color") {
        event.preventDefault();
        const nextMode = modules.antiModeration
          ? modules.antiModeration.normalizeColorMode(target.getAttribute("data-anti-mod-color"))
          : String(target.getAttribute("data-anti-mod-color") || "rb-swap");
        if (modules.settings && typeof modules.settings.patchQuickSettings === "function") {
          await modules.settings.patchQuickSettings({ antiModerationColorMode: nextMode }, { quiet: true });
        }
        return;
      }

      if (action === "quick-hide-anti-moderation") {
        event.preventDefault();
        quickMorePopoverOpen = false;
        if (modules.settings && typeof modules.settings.patchQuickSettings === "function") {
          await modules.settings.patchQuickSettings(
            { antiModerationUnlocked: false, antiModerationEnabled: false },
            {
              logMessage: pickLocaleText("已重新隐藏「防误审」功能并关闭开关。", "Safe Guard hidden.")
            }
          );
        }
        showFloatingHintToast(pickLocaleText("已重新隐藏「防误审」", "Safe Guard hidden"));
        return;
      }
    });

    document.addEventListener("input", (event) => {
      const el = event.target;
      if (!el || !el.getAttribute) return;
      const settingKey = el.getAttribute("data-quick-setting");
      if (!settingKey) return;
      const val = Number(el.value);
      if (!Number.isFinite(val)) return;
      const valEl = el.parentElement && el.parentElement.querySelector(".quick-pop-val");
      if (valEl) valEl.textContent = `${val}px`;
    });

    document.addEventListener("change", async (event) => {
      const el = event.target;
      if (!el || !el.getAttribute) return;
      const settingKey = el.getAttribute("data-quick-setting");
      if (settingKey === "generativeFillFeather" || settingKey === "autoDetailTransferRadius") {
        const val = Number(el.value);
        if (!Number.isFinite(val) || !modules.settings?.patchQuickSettings) return;
        try {
          const saved = modules.settings.patchQuickSettings({ [settingKey]: val }, { quiet: true, rerender: false });
          if (settingKey === "generativeFillFeather") {
            const field = modules.runtime.getById("settingsGenerativeFillFeatherInput");
            if (field) field.value = String(val);
          }
          renderRunQuickBar();
          await saved;
        } catch (error) {
          modules.ui.logToWorkspace(`快捷参数保存失败：${error.message}`, "warn");
        }
        return;
      }
      const toggleKey = el.getAttribute("data-quick-toggle");
      if (!toggleKey) return;
      if (modules.settings && typeof modules.settings.patchQuickSettings === "function") {
        void modules.settings.patchQuickSettings({ [toggleKey]: Boolean(el.checked) }, { quiet: true });
        if (toggleKey === "localQueueEnabled") scheduleRunSubmissionFlush();
      }
    });

    if (appPickerMeta) {
      appPickerMeta.addEventListener("click", (event) => {
        if (event.target.closest(".app-switch")) {
          modules.runtime.getById("btnOpenAppPicker").click();
          return;
        }
        const target = event.target && event.target.closest('[data-action="open-third-party-settings"]');
        if (!target || !appPickerMeta.contains(target)) return;
        event.preventDefault();
        openThirdPartySettings();
      });
    }

    function openQuickEntryNameModal() {
      collectFormValuesFromDom();
      if (!modules.state.state.currentApp) {
        modules.ui.logToWorkspace("请先选择一个应用，再保存快捷入口。", "warn");
        return;
      }
      quickEntryDialogState.nameMode = "create";
      quickEntryDialogState.targetEntryId = "";
      if (quickEntryNameTitle) quickEntryNameTitle.textContent = "添加到快捷入口";
      if (quickEntryNameInput) {
        if (modules.state.isThirdPartyApp(modules.state.state.currentApp)) {
          const descriptor = modules.state.getThirdPartyProviderDescriptor();
          const model = String(modules.state.state.formValues?.model || descriptor.config?.selectedModel || "").trim();
          quickEntryNameInput.value = model ? `${descriptor.label} · ${model}` : descriptor.label;
        } else {
          quickEntryNameInput.value = modules.state.getAppDisplayName(modules.state.state.currentApp);
        }
      }
      if (quickEntryNameSave) quickEntryNameSave.textContent = "保存";
      if (quickEntryNameHint) {
        const state = modules.state.state;
        const hint = state.currentApp?.newApiMidjourney
          ? "保存描述、参数和图片链接。捕获的图片不会写入快捷入口，请先使用公开图片链接。"
          : "将保存当前应用和全部非图片参数。运行时会要求先框选 Photoshop 区域。";
        modules.runtime.setSummaryStatus(quickEntryNameHint, hint, "info");
      }
      setModalOpen("quickEntryNameModal", true);
      window.setTimeout(() => quickEntryNameInput && quickEntryNameInput.focus(), 0);
    }

    function closeQuickEntryNameModal() {
      setModalOpen("quickEntryNameModal", false);
    }

    function openQuickEntryRenameModal(entry) {
      if (!entry) return;
      quickEntryDialogState.nameMode = "rename";
      quickEntryDialogState.targetEntryId = String(entry.id || "");
      if (quickEntryNameTitle) quickEntryNameTitle.textContent = "重命名快捷入口";
      if (quickEntryNameInput) quickEntryNameInput.value = String(entry.title || "");
      if (quickEntryNameSave) quickEntryNameSave.textContent = "保存";
      if (quickEntryNameHint) {
        modules.runtime.setSummaryStatus(quickEntryNameHint, "只修改快捷入口名称，不改变保存的应用和参数。", "info");
      }
      setModalOpen("quickEntryNameModal", true);
      window.setTimeout(() => {
        if (!quickEntryNameInput) return;
        quickEntryNameInput.focus();
        quickEntryNameInput.select();
      }, 0);
    }

    function openQuickEntryDeleteModal(entry) {
      if (!entry) return;
      quickEntryDialogState.deleteEntryId = String(entry.id || "");
      if (quickEntryDeleteHint) {
        modules.runtime.setSummaryStatus(quickEntryDeleteHint, `确定删除快捷入口“${entry.title || "未命名快捷入口"}”吗？这个操作不会删除应用卡片或提示词。`, "warn");
      }
      setModalOpen("quickEntryDeleteModal", true);
    }

    function closeQuickEntryDeleteModal() {
      quickEntryDialogState.deleteEntryId = "";
      setModalOpen("quickEntryDeleteModal", false);
    }

    async function saveQuickEntryFromModal() {
      if (!quickEntryNameInput) return;
      try {
        if (quickEntryDialogState.nameMode === "rename") {
          const entry = await modules.quickEntries.renameQuickEntry(quickEntryDialogState.targetEntryId, quickEntryNameInput.value);
          modules.runtime.setSummaryStatus(quickEntryNameHint, `快捷入口已重命名：${entry.title}`, "success");
          modules.ui.logToWorkspace(`快捷入口已重命名：${entry.title}`, "success");
        } else {
          const entry = await modules.quickEntries.createFromCurrentApp(quickEntryNameInput.value);
          modules.runtime.setSummaryStatus(quickEntryNameHint, `快捷入口已保存：${entry.title}`, "success");
          modules.ui.logToWorkspace(`快捷入口已保存：${entry.title}`, "success");
        }
        closeQuickEntryNameModal();
      } catch (error) {
        modules.runtime.setSummaryStatus(quickEntryNameHint, `${quickEntryDialogState.nameMode === "rename" ? "重命名" : "保存"}失败：${error.message}`, "error");
        modules.ui.logToWorkspace(`快捷入口保存失败：${error.message}`, "error");
      }
    }

    if (dynamicInputContainer) {
      let activeImageDropZone = null;
      dynamicInputContainer.addEventListener("dragover", (event) => {
        const zone = event.target && event.target.closest("[data-image-drop-zone='true']");
        if (!zone || !event.dataTransfer || !Array.from(event.dataTransfer.types || []).includes("Files")) return;
        event.preventDefault();
        if (activeImageDropZone && activeImageDropZone !== zone) activeImageDropZone.classList.remove("is-drag-over");
        activeImageDropZone = zone;
        zone.classList.add("is-drag-over");
        event.dataTransfer.dropEffect = "copy";
      });

      dynamicInputContainer.addEventListener("dragleave", (event) => {
        const zone = event.target && event.target.closest("[data-image-drop-zone='true']");
        if (!zone || (event.relatedTarget && zone.contains(event.relatedTarget))) return;
        zone.classList.remove("is-drag-over");
        if (activeImageDropZone === zone) activeImageDropZone = null;
      });

      dynamicInputContainer.addEventListener("drop", (event) => {
        const zone = event.target && event.target.closest("[data-image-drop-zone='true']");
        const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        if (!zone || !file) return;
        event.preventDefault();
        event.stopPropagation();
        activeImageDropZone = null;
        zone.classList.remove("is-drag-over");
        const type = String(file.type || "").toLowerCase();
        const extension = String(file.name || "").split(".").pop().toLowerCase();
        const imageExtensions = new Set(["jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff"]);
        if (!type.startsWith("image/") && !imageExtensions.has(extension)) {
          modules.ui.logToWorkspace("请拖入图片文件（JPG、PNG、WebP、GIF、BMP 或 TIFF）。", "warn");
          return;
        }
        void applyLocalImageFile(zone.getAttribute("data-form-key"), file);
      });

      dynamicInputContainer.addEventListener("input", (event) => {
        const element = event.target;
        if (!element || !element.matches("[data-form-key]")) return;
        const key = element.getAttribute("data-form-key");
        if (!key) return;
        if (modules.state.state.currentApp?.newApiMidjourney) {
          if (element.matches(".third-party-custom-input")) {
            modules.state.state.formValues[key.slice(0, -"Custom".length)] = element.value;
          }
        }
        if (element.matches('input[type="checkbox"]')) {
          modules.state.state.formValues[key] = Boolean(element.checked);
          if (key === "layer") updateRunButtonState();
          if (modules.aiOptimize && typeof modules.aiOptimize.handleWorkspacePromptChange === "function") {
            modules.aiOptimize.handleWorkspacePromptChange(key, modules.state.state.formValues[key]);
          }
          return;
        }
        const inputMeta = (modules.state.state.currentApp?.inputs || []).find((item) => String(item.key || "") === key);
        if (!inputMeta) {
          modules.state.state.formValues[key] = element.value;
          return;
        }
        if (isImageInput(inputMeta)) return;
        const nextValue = getNormalizedFieldValue(inputMeta, element.value);
        if (inputMeta.allowCustom && String(nextValue) === "__custom__") {
          const customKey = String(inputMeta.customKey || `${key}Custom`);
          modules.state.state.formValues[key] = String(modules.state.state.formValues[customKey] || "").trim();
        } else {
          modules.state.state.formValues[key] = nextValue;
        }
        if (modules.state.state.currentApp?.newApiMidjourney && ["model_version", "prompt", "depthReferenceUrl"].includes(key)) {
          syncNewApiMidjourneyVersionFields(dynamicInputContainer, modules.state.state.formValues);
        }
        if (modules.state.state.currentApp?.newApiMidjourney && MOMO_MJ_REFERENCES.some(ref => ref.key === key)) {
          syncNewApiMidjourneyReferenceFields(dynamicInputContainer, modules.state.state.formValues);
        }
        if (modules.aiOptimize && typeof modules.aiOptimize.handleWorkspacePromptChange === "function") {
          modules.aiOptimize.handleWorkspacePromptChange(key, nextValue);
        }
        if (
          key === "prompt" &&
          modules.state.isThirdPartyApp(modules.state.state.currentApp) &&
          modules.thirdPartyEffects &&
          typeof modules.thirdPartyEffects.markRawPromptEdited === "function"
        ) {
          modules.thirdPartyEffects.markRawPromptEdited(nextValue);
        }
      });

      dynamicInputContainer.addEventListener("change", (event) => {
        const element = event.target;
        if (element?.matches("[data-mj-role]")) {
          dynamicInputContainer.querySelectorAll("[data-mj-slot]").forEach(slot => {
            slot.hidden = slot.dataset.mjSlot !== element.value;
          });
          return;
        }
        if (element && element.matches("[data-local-image-key]")) {
          void handleLocalImageFile(element);
          return;
        }
        if (!element || !element.matches("[data-form-key]")) return;
        const key = element.getAttribute("data-form-key");
        if (!key) return;
        if (element.matches('input[type="checkbox"]')) {
          modules.state.state.formValues[key] = Boolean(element.checked);
          if (key === "layer") updateRunButtonState();
          if (modules.aiOptimize && typeof modules.aiOptimize.handleWorkspacePromptChange === "function") {
            modules.aiOptimize.handleWorkspacePromptChange(key, modules.state.state.formValues[key]);
          }
          return;
        }
        const inputMeta = (modules.state.state.currentApp?.inputs || []).find((item) => String(item.key || "") === key);
        if (!inputMeta) {
          modules.state.state.formValues[key] = element.value;
          return;
        }
        if (isImageInput(inputMeta)) return;
        const nextValue = getNormalizedFieldValue(inputMeta, element.value);
        if (inputMeta.allowCustom && String(nextValue) === "__custom__") {
          const customKey = String(inputMeta.customKey || `${key}Custom`);
          modules.state.state.formValues[key] = String(modules.state.state.formValues[customKey] || "").trim();
        } else {
          modules.state.state.formValues[key] = nextValue;
        }
        if (modules.aiOptimize && typeof modules.aiOptimize.handleWorkspacePromptChange === "function") {
          modules.aiOptimize.handleWorkspacePromptChange(key, nextValue);
        }
        if (
          key === "prompt" &&
          modules.state.isThirdPartyApp(modules.state.state.currentApp) &&
          modules.thirdPartyEffects &&
          typeof modules.thirdPartyEffects.markRawPromptEdited === "function"
        ) {
          modules.thirdPartyEffects.markRawPromptEdited(nextValue);
        }
        if (isNumericInput(inputMeta) && element.matches('input[type="number"]')) {
          element.value = formatNumericInputValue(inputMeta, nextValue);
        }
        if (modules.state.isThirdPartyApp(modules.state.state.currentApp) && key === "model") {
          collectFormValuesFromDom();
          updateThirdPartyDynamicOptions(nextValue);
          renderWorkspace();
        } else if (inputMeta.allowCustom && modules.state.state.currentApp?.newApiMidjourney) {
          const custom = element.parentElement.querySelector(".third-party-custom-input");
          const show = element.value === "__custom__";
          custom.classList.toggle("is-hidden", !show);
          if (show) custom.focus();
        } else if (inputMeta.allowCustom) {
          renderWorkspace();
        }
      });

      dynamicInputContainer.addEventListener("input", () => {
        if (showingInputSummary) refreshInputSummary();
      });

      function closeCaptureSettings(restoreFocus = false) {
        const popover = dynamicInputContainer.querySelector(".image-capture-settings-popover:not([hidden])");
        if (!popover) return false;
        popover.hidden = true;
        const toggle = popover.closest(".image-capture-stage").querySelector(".image-capture-settings-btn");
        toggle.setAttribute("aria-expanded", "false");
        if (restoreFocus) toggle.focus({ preventScroll: true });
        return true;
      }

      function refreshCaptureSettings() {
        const resolution = getImageCaptureResolution();
        const title = getCaptureResolutionTitle(resolution);
        dynamicInputContainer.querySelectorAll(".image-capture-settings-btn").forEach(button => {
          button.title = title;
          button.setAttribute("aria-label", title);
          button.querySelector(".image-capture-resolution-badge").textContent = resolution === "native" ? pickLocaleText("原生", "Native") : resolution.toUpperCase();
        });
        dynamicInputContainer.querySelectorAll(".image-capture-resolution-choice").forEach(choice => {
          choice.setAttribute("aria-pressed", String(choice.dataset.resolution === resolution));
        });
      }

      document.addEventListener("click", (event) => {
        if (!event.target.closest(".image-capture-settings-popover, .image-capture-settings-btn")) closeCaptureSettings();
      }, true);

      dynamicInputContainer.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !closeCaptureSettings(true)) return;
        event.preventDefault();
        event.stopPropagation();
      });

      dynamicInputContainer.addEventListener("click", async (event) => {
        const saveReference = event.target.closest('[data-action="mj-capture-to-file"]');
        if (saveReference) {
          await saveMomoReferenceFile(saveReference);
          return;
        }
        // Handle the settings surface before the enclosing card's capture action.
        const toggle = event.target.closest(".image-capture-settings-btn");
        const popover = event.target.closest(".image-capture-settings-popover");
        if (toggle || popover) {
          event.preventDefault();
          event.stopPropagation();
          if (toggle) {
            const panel = toggle.closest(".image-capture-stage").querySelector(".image-capture-settings-popover");
            const opening = panel.hidden;
            closeCaptureSettings();
            if (opening) {
              panel.hidden = false;
              toggle.setAttribute("aria-expanded", "true");
              panel.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
            }
            return;
          }
          if (event.target === popover || event.target.closest(".image-capture-settings-close")) {
            closeCaptureSettings(true);
            return;
          }
          const choice = event.target.closest("[data-resolution]");
          if (!choice) return;
          const captureResolution = choice.dataset.resolution;
          closeCaptureSettings(true);
          if (captureResolution === getImageCaptureResolution()) return;
          try {
            const saved = modules.settings.patchQuickSettings({ captureResolution }, { quiet: true, rerender: false });
            refreshCaptureSettings();
            await saved;
          } catch (error) {
            modules.ui.logToWorkspace(pickLocaleText("捕获分辨率保存失败", "Could not save capture resolution") + " · " + error.message, "error");
          }
          return;
        }
        const actionTarget = event.target && event.target.closest("[data-action][data-form-key]");
        if (!actionTarget) return;
        const action = actionTarget.getAttribute("data-action");
        const key = actionTarget.getAttribute("data-form-key");
        if (!action || !key) return;

        if (action === "open-template-picker") {
          modules.templates.openTemplatePicker({ mode: "multiple", maxSelection: 5, targetKey: key });
          return;
        }

        if (action === "toggle-prompt-history") {
          event.preventDefault();
          modules.promptHistory.togglePanel(actionTarget);
          return;
        }

        if (action === "apply-prompt-history") {
          event.preventDefault();
          const historyId = actionTarget.getAttribute("data-history-id");
          if (modules.promptHistory && modules.promptHistory.applyHistoryItem(historyId, key)) {
            renderWorkspace();
            modules.ui.logToWorkspace("已填入最近使用的提示词。", "info");
          }
          return;
        }

        if (action === "open-ai-optimize") {
          event.preventDefault();
          modules.aiOptimize.openModal(key);
          return;
        }

        if (action === "clear-captured-image") {
          event.preventDefault();
          event.stopPropagation();
          clearImageInputValue(key);
          modules.ui.logToWorkspace(`已清除字段图像：${key}`, "info");
          return;
        }

        if (action === "capture-field-image") {
          event.preventDefault();
          handleCaptureFieldClick(actionTarget);
          return;
        }

        if (action === "select-local-image") {
          event.preventDefault();
          event.stopPropagation();
          if (modules.runtime.isPluginRuntime()) {
            void modules.runtime.openImageFile()
              .then((result) => {
                if (result && result.outcome === "loaded") {
                  return applyLocalImageFile(key, { name: result.name, dataUrl: result.dataUrl });
                }
                return null;
              })
              .catch((error) => modules.ui.logToWorkspace(`无法打开本地图片：${error.message}`, "error"));
            return;
          }
          const fileInput = Array.from(dynamicInputContainer.querySelectorAll("[data-local-image-key]"))
            .find((item) => item.getAttribute("data-local-image-key") === key);
          if (fileInput) {
            fileInput.value = "";
            fileInput.click();
          }
        }
      });

      dynamicInputContainer.addEventListener("click", async (event) => {
        const actionTarget = event.target && event.target.closest("[data-action][data-quick-entry-id]");
        if (!actionTarget) return;
        const action = actionTarget.getAttribute("data-action");
        const entryId = actionTarget.getAttribute("data-quick-entry-id");
        if (!action || !entryId) return;

        if (action === "run-quick-entry") {
          actionTarget.dataset.submitting = "true";
          updateRunButtonState();
          try {
            await runQuickEntry(entryId);
          } catch (error) {
            const message = error && error.message ? error.message : String(error || "快捷入口运行失败");
            openQuickEntryNoticeModal(message);
            modules.ui.logToWorkspace(`快捷入口运行失败：${message.replace(/\s+/g, " ")}`, "warn", {
              stage: "prepare", appName: modules.state.state.quickEntries.find(item => item.id === entryId)?.title
            });
            updateRunButtonState();
          } finally {
            delete actionTarget.dataset.submitting;
            updateRunButtonState();
          }
          return;
        }

        if (action === "rename-quick-entry") {
          const entry = modules.state.state.quickEntries.find((item) => String(item.id || "") === String(entryId));
          openQuickEntryRenameModal(entry);
          return;
        }

        if (action === "delete-quick-entry") {
          const entry = modules.state.state.quickEntries.find((item) => String(item.id || "") === String(entryId));
          openQuickEntryDeleteModal(entry);
        }
      });
    }

    if (createQuickEntryButton) createQuickEntryButton.addEventListener("click", openQuickEntryNameModal);
    if (quickEntryNameClose) quickEntryNameClose.addEventListener("click", closeQuickEntryNameModal);
    if (quickEntryNameCancel) quickEntryNameCancel.addEventListener("click", closeQuickEntryNameModal);
    if (quickEntryNameSave) quickEntryNameSave.addEventListener("click", saveQuickEntryFromModal);
    if (quickEntryNameInput) {
      quickEntryNameInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          void saveQuickEntryFromModal();
        }
      });
    }
    if (quickEntryDeleteClose) quickEntryDeleteClose.addEventListener("click", closeQuickEntryDeleteModal);
    if (quickEntryDeleteCancel) quickEntryDeleteCancel.addEventListener("click", closeQuickEntryDeleteModal);
    if (quickEntryDeleteConfirm) {
      quickEntryDeleteConfirm.addEventListener("click", async () => {
        const entryId = quickEntryDialogState.deleteEntryId;
        const entry = modules.state.state.quickEntries.find((item) => String(item.id || "") === String(entryId));
        try {
          await modules.quickEntries.deleteQuickEntry(entryId);
          modules.ui.logToWorkspace(`快捷入口已删除：${entry ? entry.title : entryId}`, "warn");
          closeQuickEntryDeleteModal();
        } catch (error) {
          modules.runtime.setSummaryStatus(quickEntryDeleteHint, `删除失败：${error.message}`, "error");
        }
      });
    }
    if (quickEntryNoticeClose) quickEntryNoticeClose.addEventListener("click", closeQuickEntryNoticeModal);
    if (quickEntryNoticeConfirm) quickEntryNoticeConfirm.addEventListener("click", closeQuickEntryNoticeModal);

    if (runButton) {
      modules.runtime.getById("btnShowTasks")?.addEventListener("click", () => {
        modules.runtime.getById("runningTaskList").scrollIntoView({ block: "start" });
      });
      runButton.addEventListener("click", async () => {
        if (missingProviderKey()) {
          if (modules.state.isThirdPartyApp(modules.state.state.currentApp)) return openThirdPartySettings();
          modules.ui.setActiveView("tabSettings");
          modules.runtime.getById("settingsApiKeyInput").focus();
          return;
        }
        try {
          await runCurrentWorkspaceTask();
        } catch (error) {
          logPreflightError(error);
          updateRunButtonState();
        }
      });
    }

    if (runPlusButton) {
      runPlusButton.addEventListener("click", async () => {
        try {
          await runCurrentWorkspaceTask({ instanceType: "plus" });
        } catch (error) {
          logPreflightError(error);
          updateRunButtonState();
        }
      });
    }

    document.addEventListener("click", async (event) => {
      if (event.target && event.target.closest("#quickEntryNameBackdrop")) {
        closeQuickEntryNameModal();
        return;
      }

      if (event.target && event.target.closest("#quickEntryDeleteBackdrop")) {
        closeQuickEntryDeleteModal();
        return;
      }

      if (event.target && event.target.closest("#quickEntryNoticeBackdrop")) {
        closeQuickEntryNoticeModal();
        return;
      }

      const target = event.target && event.target.closest('[data-action][data-task-id]');
      if (!target) return;

      const action = target.getAttribute("data-action");
      if (action === "place-task-result") {
        const taskId = String(target.getAttribute("data-task-id") || "").trim();
        if (!taskId) return;
        target.disabled = true;
        try {
          await placeSucceededTaskById(taskId);
        } catch (error) {
          logPlacementFailure(taskId, error, "从任务卡片贴回失败");
        } finally {
          target.disabled = false;
        }
        return;
      }

      if (action === "place-task-output") {
        const taskId = String(target.getAttribute("data-task-id") || "").trim();
        const outputIndex = Math.max(0, Number(target.getAttribute("data-output-index")) || 0);
        if (!taskId) return;
        target.disabled = true;
        try {
          await placeSucceededTaskOutputById(taskId, outputIndex);
        } catch (error) {
          logPlacementFailure(taskId, error, `单独贴回第 ${outputIndex + 1} 张结果失败`);
        } finally {
          target.disabled = false;
        }
        return;
      }

      if (action === "open-task-in-gallery") {
        const taskId = String(target.getAttribute("data-task-id") || "").trim();
        const outputIndex = Math.max(0, Number(target.getAttribute("data-output-index")) || 0);
        const task = getRunningTasks().find((item) => String(item.taskId || "") === taskId);
        if (!task || !modules.resultGallery) return;
        syncAllTasksToGallery();
        const item =
          (typeof modules.resultGallery.findItemByTaskId === "function"
            ? modules.resultGallery.findItemByTaskId(task.remoteTaskId || task.taskId, outputIndex) ||
              modules.resultGallery.findItemByTaskId(task.taskId, outputIndex)
            : null) || restoreTaskIntoGallery(task);
        if (item) {
          modules.resultGallery.openModal(item.id);
        }
        return;
      }

      if (action === "open-result-original") {
        const task = getRunningTasks().find((t) => String(t.taskId) === String(target.getAttribute("data-task-id")));
        if (!task) return;
        try {
          let url = (getValidTaskOutputs(task)[0] && getValidTaskOutputs(task)[0].outputUrl) || task.outputUrl;
          try {
            const fresh = await refreshAutoPlacementResultReference({ taskId: task.taskId, outputUrl: url });
            url = fresh.outputUrl || url;
          } catch (_) {}
          const parsed = new URL(url);
          if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) {
            throw new Error("此任务没有有效原图地址。");
          }
          const opened = await modules.runtime.callHost("shell.openExternal", [parsed.href, "在浏览器打开已生成的原图"]);
          if (opened && opened.ok === false) throw new Error("系统浏览器未能打开原图。");
        } catch (error) {
          modules.ui.logToWorkspace(error.message, "error");
        }
        return;
      }

      if (action === "recover-task-original") {
        const task = getRunningTasks().find((t) => String(t.taskId) === String(target.getAttribute("data-task-id")));
        if (!task) return;
        target.disabled = true;
        try {
          const items = Array.isArray(task.outputs) ? task.outputs : [];
          if (items.length > 1) {
            const item = restoreTaskIntoGallery(task);
            if (!item) throw new Error("没有找到这批任务的原图。");
            modules.resultGallery.openModal(item.id);
          } else {
            await showLocalOriginal({ ...task, ...(items[0] || {}), taskId: task.remoteTaskId || task.taskId, outputIndex: 0 });
          }
        } catch (error) {
          modules.ui.logToWorkspace(`查看本地原图失败：${error.message}`, "error");
        } finally {
          target.disabled = false;
        }
        return;
      }

      if (action === "retry-auto-placement") {
        const taskId = String(target.getAttribute("data-task-id") || "").trim();
        if (!taskId) return;
        target.disabled = true;
        try {
          await retryTaskAutoPlacement(taskId);
        } catch (error) {
          logPlacementFailure(taskId, error, "返图重试失败");
        } finally {
          target.disabled = false;
        }
        return;
      }

      if (action === "place-in-current-document") {
        const taskId = String(target.getAttribute("data-task-id") || "").trim();
        if (!taskId) return;
        target.disabled = true;
        try {
          await placeTaskResultInCurrentDocument(taskId);
        } catch (error) {
          logPlacementFailure(taskId, error, "重新指定回贴文档失败");
        } finally {
          target.disabled = false;
        }
        return;
      }

      if (action === "resume-momo-task") {
        resumeMomoTask(target.getAttribute("data-task-id"));
        return;
      }

      if (action === "cancel-running-task") {
        const taskId = String(target.getAttribute("data-task-id") || "").trim();
        if (!taskId) return;
        const currentTask = getRunningTasks().find((item) => String(item.taskId || "") === taskId);
        const remoteTaskId = String((currentTask && (currentTask.remoteTaskId || currentTask.taskId)) || taskId).trim();
        if (!remoteTaskId) return;
        if (isLocalQueuedTask(currentTask)) {
          target.disabled = true;
          submissions.remove(taskId);
          upsertRunningTask({
            taskId,
            remoteTaskId: "",
            appName: currentTask && currentTask.appName ? currentTask.appName : "",
            status: "cancelled",
            detail: "本地排队任务已取消，尚未上传到云端。",
            failureLabel: "已取消",
            finishedAt: Date.now()
          });
          logTask(taskId, "cancel", `本地排队任务已取消：${currentTask && currentTask.appName ? currentTask.appName : taskId}`, "warn");
          flushQueuedTasks();
          target.disabled = false;
          return;
        }
        if (isNewApiMidjourneyImageTask(currentTask)) {
          pauseMomoTask(remoteTaskId);
          void modules.runtime.callHost("thirdParty.gemini.cancelTask", [{
            taskId: remoteTaskId,
            config: { channelId: currentTask.channelId, apiUrl: currentTask.apiUrl, selectedModel: currentTask.model }
          }], { timeoutMs: 20000 }).catch(() => {});
          return;
        }
        const taskProvider = String(currentTask && currentTask.provider || "").trim();
        const isComfyTask = taskProvider === "comfyui";
        const isThirdPartyTask = ["grs", "gemini"].includes(taskProvider) || currentTask && String(currentTask.appName || "") === "第三方 API";
        const effectiveThirdPartyProvider = taskProvider === "gemini" ? "gemini" : "grs";
        const activeThirdPartyConfig = modules.state.getThirdPartyProviderDescriptor().config;
        const cancelMethod = isComfyTask
          ? "comfyui.cancelTask"
          : isThirdPartyTask
            ? `thirdParty.${effectiveThirdPartyProvider}.cancelTask`
            : "runninghub.cancelTask";
        const cancelPayload = isComfyTask
          ? {
              url: String((currentTask && currentTask.apiUrl) || (modules.state.state.comfyui && modules.state.state.comfyui.url) || ""),
              taskId: remoteTaskId
            }
          : isThirdPartyTask
          ? {
              provider: effectiveThirdPartyProvider,
              channelId: String(currentTask && currentTask.channelId || ""),
              apiKey: String((currentTask && currentTask.apiKey) || activeThirdPartyConfig.apiKey || ""),
              apiUrl: String((currentTask && currentTask.apiUrl) || activeThirdPartyConfig.apiUrl || ""),
              region: (currentTask && currentTask.region) || activeThirdPartyConfig.region,
              taskId: remoteTaskId,
              config: {
                ...activeThirdPartyConfig,
                apiKey: String((currentTask && currentTask.apiKey) || activeThirdPartyConfig.apiKey || ""),
                apiUrl: String((currentTask && currentTask.apiUrl) || activeThirdPartyConfig.apiUrl || ""),
                channelId: String(currentTask && currentTask.channelId || ""),
                selectedModel: currentTask?.model || activeThirdPartyConfig.selectedModel
              }
            }
          : {
              apiKey: String((currentTask && currentTask.apiKey) || modules.state.state.settings.apiKey || ""),
              taskId: remoteTaskId,
              region: (currentTask && currentTask.region) || modules.state.state.settings.runningHubRegion
            };
        target.disabled = true;
        try {
          stopTaskStatusTracking(remoteTaskId);
          pendingAutoPlacements.delete(remoteTaskId);
          await modules.runtime.callHost(cancelMethod, [cancelPayload], { timeoutMs: 20000 });
          upsertRunningTask({
            taskId,
            remoteTaskId,
            appName: currentTask && currentTask.appName ? currentTask.appName : "",
            status: "cancelled",
            detail: "任务已取消。",
            failureLabel: "已取消",
            finishedAt: Date.now()
          });
          if (isThirdPartyTask) {
            void refreshThirdPartyAccountSummary(cancelPayload, { quiet: true, force: true });
          } else if (!isComfyTask) {
            scheduleAccountSummaryRefresh();
          }
          logTask(taskId, "cancel", `任务已取消：${remoteTaskId}`, "warn");
        } catch (error) {
          logTask(taskId, "cancel", `取消任务失败：${error.message}`, "error", error);
        } finally {
          target.disabled = false;
        }
        return;
      }

      if (action === "delete-running-task") {
        const taskId = String(target.getAttribute("data-task-id") || "").trim();
        if (!taskId) return;
        deleteRunningTask(taskId);
        modules.ui.logToWorkspace(`已删除任务卡片：${taskId}`, "info");
        return;
      }

      if (action === "open-task-action-url") {
        const taskId = String(target.getAttribute("data-task-id") || "").trim();
        const currentTask = getRunningTasks().find((item) => String(item.taskId || "") === taskId);
        const targetUrl = getTaskActionUrl(currentTask);
        const targetName = getTaskActionTargetName(currentTask);
        if (!targetUrl) {
          modules.ui.logToWorkspace("当前任务没有可打开的准确详情页。", "warn");
          return;
        }
        target.disabled = true;
        try {
          if (!modules.runtime.isPluginRuntime()) {
            global.open(targetUrl, "_blank", "noopener");
          } else {
            const result = await modules.runtime.callHost(
              "shell.openExternal",
              [targetUrl, `将使用系统默认浏览器打开${targetName}。`],
              { timeoutMs: 15000 }
            );
            if (!result || !result.ok) throw new Error("系统未确认打开成功");
          }
          modules.ui.logToWorkspace(`已打开${targetName}${taskId ? `：${taskId}` : ""}`, "info");
        } catch (error) {
          logTask(taskId, "details", `打开${targetName}失败：${error.message || error}`, "error", error);
        } finally {
          target.disabled = false;
        }
      }
    });
  }

  modules.workspace = {
    restorePendingMomoTasks,
    resumeMomoTask,
    pauseMomoTask,
    setModalOpen,
    updateRunButtonState,
    renderRunQuickBar,
    deleteRunningTask,
    placeGalleryItem,
    placeSucceededTaskById,
    restoreTaskIntoGallery,
    applyGalleryItemAsInput,
    showLocalOriginal,
    formatPromptLengthHint,
    flushQueuedTasks,
    updateThirdPartyDynamicOptions,
    renderWorkspace,
    renderQuickEntriesPanel,
    cloneCaptureAsset,
    getImageAssetPreviewSrc,
    buildLocalImageAsset,
    isImageInput,
    isPromptField,
    isPrimaryPromptField,
    buildImageInputPayloadValue,
    resolveSourceDocumentFromImageInputs,
    captureSubmissionDestination,
    captureCurrentDocumentImage,
    buildAutoPlacementPayload,
    buildAutoPlacementHostRequest,
    getAutoPlacementFusionSuffix,
    runQuickEntry,
    clearCompletedRunningTasks,
    buildRunPayload,
    buildThirdPartyRunPayload,
    enqueueRunTaskFlow,
    collectFormValuesFromDom,
    captureWorkspaceFormSnapshot,
    restoreWorkspaceFormSnapshot,
    bindWorkspaceActions,
    refreshPhotoshopDocumentStatus,
    pauseAutoPlacementRetry,
    resumeAutoPlacementRetry,
    getTaskDurationLabel,
    getTaskCostLabel,
    normalizeTaskFailureMessage,
    getTaskPlatformErrorDetails,
    getRunningHubProgressMarkup,
    getTaskPlatformDurationLabel,
    refreshRunningHubProgress,
    upsertRunningTask,
    renderRunningTaskList,
    isAutoPlacementBlockedError,
    isAutoPlacementRetryableError,
    isAutoPlacementTargetDocumentError,
    isResultDownloadInvalidError,
    isResultDownloadPermanentError,
    isResultDownloadRetryableError,
    getAutoPlacementErrorType,
    getAutoPlacementRetryDelayMs,
    getResultDownloadRetryDelayMs,
    shouldStopAutoPlacementBlockedRetry,
    isTaskRemoteCompleteStatus,
    renderWorkspaceAccountSummary,
    refreshThirdPartyAccountSummary
  };
})(window);
