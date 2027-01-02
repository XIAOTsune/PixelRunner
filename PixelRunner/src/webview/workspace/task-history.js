import { isTaskRemoteCompleteStatus, isTaskTerminalStatus, retainTaskHistory } from "../task-scheduler.js";
import { normalizeRunningHubStep, parseRunningHubNumber } from "../../shared/runninghub-progress.js";
import { getRunningHubSafeError, normalizeRunningHubErrorCode } from "../../shared/runninghub-error-hints.js";
import { cleanLogText } from "../workspace-log.js";
import { isTaskPlacementRetryable, isThirdPartyTaskRecord, isComfyTaskRecord } from "./task-model.js";

export function createTaskHistory({
  modules, submissions, getRunningTasks, updateRunButtonState, pendingAutoPlacements,
  pendingResultDownloads, normalizeTaskChargeValue, normalizeProgressChannel,
  refreshPendingRunningHubTaskCharge, forgetMomoTask, stopTaskStatusTracking,
  scheduleRunSubmissionFlush
}) {
  const COMPLETED_TASK_LIMIT = 24;

  function syncPrimaryRunningTask() {
    const tasks = Array.isArray(modules.state.state.runningTasks) ? modules.state.state.runningTasks : [];
    const firstTask = tasks[0] || null;
    modules.state.state.runningTask = firstTask
      ? { taskId: String(firstTask.taskId || ""), appName: String(firstTask.appName || ""), status: String(firstTask.status || "running") }
      : { taskId: "", appName: "", status: "idle" };
  }

  function createLocalTaskId() {
    return `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function scheduleTaskSelectionSnapshotCleanup(task) {
    const generativeFill = task && task.sourceDocument && task.sourceDocument.generativeFill;
    const channelName = String(generativeFill && generativeFill.selectionSnapshotChannelName || "").trim();
    if (!modules.runtime.isPluginRuntime() || !channelName) return;
    void modules.runtime.callHost(
      "photoshop.deleteSelectionSnapshot",
      [{
        documentId: Number(task.sourceDocument.documentId) || 0,
        selectionSnapshotChannelName: channelName
      }],
      { timeoutMs: 15000 }
    ).catch(() => {});
  }

  function upsertRunningTask(taskOrTaskId, appName = "", status = "running") {
    const state = modules.state.state;
    const patch =
      taskOrTaskId && typeof taskOrTaskId === "object"
        ? { ...taskOrTaskId }
        : {
            taskId: String(taskOrTaskId || "").trim(),
            appName: String(appName || "").trim(),
            status: String(status || "running").trim() || "running"
          };
    const normalizedTaskId = String(patch.taskId || "").trim();
    if (!normalizedTaskId) return null;
    const hasOwn = (key) => Object.prototype.hasOwnProperty.call(patch, key);

    const existing = getRunningTasks().find(item => item.taskId === normalizedTaskId);
    const taskSource = { ...existing, ...patch, provider: patch.provider || existing?.provider || "" };
    const isRunningHub = !isComfyTaskRecord(taskSource) && !isThirdPartyTaskRecord(taskSource);
    if (isComfyTaskRecord(taskSource)) {
      if (patch.platformErrorMessage) patch.platformErrorMessage = cleanLogText(patch.platformErrorMessage);
      if (patch.errorMessage) patch.errorMessage = cleanLogText(patch.errorMessage);
      if (["failed", "error"].includes(patch.status)) patch.detail = cleanLogText(patch.detail);
      patch.platformErrorRaw = null;
    } else if (isRunningHub) {
      const safe = getRunningHubSafeError(patch.platformErrorMessage || patch.errorMessage || patch.detail, patch.errorCode, patch.httpStatus);
      if (patch.platformErrorMessage) patch.platformErrorMessage = safe.message;
      if (patch.errorMessage) patch.errorMessage = safe.message;
      if (["failed", "error"].includes(patch.status)) patch.detail = safe.message;
      if (hasOwn("errorCode")) patch.errorCode = normalizeRunningHubErrorCode(patch.errorCode);
      patch.platformErrorRaw = null;
    }
    const now = Date.now();
    const nextTask = {
      taskId: normalizedTaskId,
      logContext: existing?.logContext || patch.logContext,
      httpStatus: patch.httpStatus || existing?.httpStatus || 0,
      remoteTaskId: String(patch.remoteTaskId || patch.taskId || "").trim(),
      provider: String(patch.provider || "").trim(),
      channelId: String(patch.channelId || "").trim(),
      model: hasOwn("model") ? String(patch.model || "").trim() : undefined,
      kind: String(patch.kind || "").trim(),
      region: hasOwn("region") ? modules.state.normalizeRunningHubRegion(patch.region) : "",
      apiUrl: hasOwn("apiUrl") ? String(patch.apiUrl || "").trim() : "",
      apiKey: hasOwn("apiKey") ? String(patch.apiKey || "").trim() : "",
      queueMode: String(patch.queueMode || "").trim(),
      appName: String(patch.appName || "").trim(),
      status: hasOwn("status") ? String(patch.status || "running").trim() || "running" : undefined,
      detail: hasOwn("detail") ? String(patch.detail || "").trim() : existing?.detail || "",
      errorMessage: String(patch.errorMessage || "").trim(),
      platformErrorMessage: hasOwn("platformErrorMessage") ? String(patch.platformErrorMessage || "").trim() : undefined,
      errorCode: hasOwn("errorCode") ? (patch.errorCode == null || patch.errorCode === "" ? null : patch.errorCode) : undefined,
      platformErrorRaw: hasOwn("platformErrorRaw") ? (patch.platformErrorRaw == null ? null : patch.platformErrorRaw) : undefined,
      stepProgress: hasOwn("stepProgress") ? normalizeRunningHubStep(patch.stepProgress?.value, patch.stepProgress?.max) : undefined,
      progressChannel: hasOwn("progressChannel") ? normalizeProgressChannel(patch.progressChannel) : undefined,
      taskCostTime: hasOwn("taskCostTime") ? parseRunningHubNumber(patch.taskCostTime) : undefined,
      charge: hasOwn("charge") ? normalizeTaskChargeValue(patch.charge) : undefined,
      balanceCharge: hasOwn("balanceCharge") ? normalizeTaskChargeValue(patch.balanceCharge) : undefined,
      coinsCharge: hasOwn("coinsCharge") ? normalizeTaskChargeValue(patch.coinsCharge) : undefined,
      pointsCharge: hasOwn("pointsCharge") ? normalizeTaskChargeValue(patch.pointsCharge) : undefined,
      chargePending: hasOwn("chargePending") ? patch.chargePending === true : undefined,
      chargeState: hasOwn("chargeState") ? String(patch.chargeState || "") : undefined,
      chargeDisplay: hasOwn("chargeDisplay") ? String(patch.chargeDisplay || "").trim() : undefined,
      accountSnapshot: hasOwn("accountSnapshot")
        ? (patch.accountSnapshot && typeof patch.accountSnapshot === "object" ? { ...patch.accountSnapshot } : null)
        : undefined,
      failureCode: hasOwn("failureCode") ? String(patch.failureCode || "").trim() : existing?.failureCode || "",
      failureLabel: hasOwn("failureLabel") ? String(patch.failureLabel || "").trim() : existing?.failureLabel || "",
      placementRetryable: hasOwn("placementRetryable") ? patch.placementRetryable !== false : undefined,
      placementErrorType: hasOwn("placementErrorType") ? String(patch.placementErrorType || "").trim() : undefined,
      placementRetryAt: hasOwn("placementRetryAt") ? Math.max(0, Number(patch.placementRetryAt) || 0) : undefined,
      placementRetryCount: hasOwn("placementRetryCount") ? Math.max(0, Number(patch.placementRetryCount) || 0) : undefined,
      cachedResult: hasOwn("cachedResult") ? patch.cachedResult === true : undefined,
      outputUrl: hasOwn("outputUrl") ? String(patch.outputUrl || "").trim() : undefined,
      dataUrl: hasOwn("dataUrl") ? String(patch.dataUrl || "").trim() : undefined,
      previewDataUrl: hasOwn("previewDataUrl") ? String(patch.previewDataUrl || "").trim() : undefined,
      thumbnailSrc: hasOwn("thumbnailSrc") ? String(patch.thumbnailSrc || "").trim() : undefined,
      filePath: hasOwn("filePath") ? String(patch.filePath || "").trim() : undefined,
      outputs: hasOwn("outputs") ? (Array.isArray(patch.outputs) ? patch.outputs.slice() : []) : undefined,
      originalPreviewSrc: hasOwn("originalPreviewSrc") ? String(patch.originalPreviewSrc || "").trim() : undefined,
      promptSummary: hasOwn("promptSummary") ? String(patch.promptSummary || "").trim().slice(0, 180) : undefined,
      galleryPlaced: hasOwn("galleryPlaced") ? patch.galleryPlaced === true : undefined,
      resultImage: hasOwn("resultImage")
        ? (patch.resultImage && typeof patch.resultImage === "object" ? { ...patch.resultImage } : null)
        : undefined,
      detailUrl: hasOwn("detailUrl") ? String(patch.detailUrl || "").trim() : undefined,
      sourceDocument: patch.sourceDocument && typeof patch.sourceDocument === "object" ? patch.sourceDocument : null,
      createdAt: Number(patch.createdAt) > 0 ? Number(patch.createdAt) : now,
      submittedAt: Number(patch.submittedAt) > 0 ? Number(patch.submittedAt) : now,
      finishedAt: Number(patch.finishedAt) > 0 ? Number(patch.finishedAt) : isTaskTerminalStatus(patch.status) ? now : 0,
      updatedAt: Number(patch.updatedAt) > 0 ? Number(patch.updatedAt) : now,
      placementDocumentId: Number(patch.placementDocumentId) > 0 ? Number(patch.placementDocumentId) : 0
    };

    const list = Array.isArray(state.runningTasks) ? state.runningTasks.slice() : [];
    const index = list.findIndex((item) => String(item.taskId || "") === normalizedTaskId);
    if (index >= 0) {
      const current = list[index];
      list[index] = {
        ...current,
        ...nextTask,
        provider: nextTask.provider || current.provider || "",
        channelId: nextTask.channelId || current.channelId || "",
        model: nextTask.model || current.model || "",
        kind: nextTask.kind || current.kind || "",
        region: nextTask.region || current.region || "cn",
        apiUrl: nextTask.apiUrl || current.apiUrl || "",
        apiKey: nextTask.apiKey || current.apiKey || "",
        queueMode: nextTask.queueMode || current.queueMode || "",
        appName: nextTask.appName || current.appName || "",
        sourceDocument: nextTask.sourceDocument || current.sourceDocument || null,
        status: nextTask.status || current.status || "running",
        placementRetryable:
          nextTask.placementRetryable !== undefined ? nextTask.placementRetryable : current.placementRetryable !== false,
        placementErrorType:
          nextTask.placementErrorType !== undefined ? nextTask.placementErrorType : String(current.placementErrorType || ""),
        placementRetryAt:
          nextTask.placementRetryAt !== undefined ? nextTask.placementRetryAt : Math.max(0, Number(current.placementRetryAt) || 0),
        placementRetryCount:
          nextTask.placementRetryCount !== undefined ? nextTask.placementRetryCount : Math.max(0, Number(current.placementRetryCount) || 0),
        cachedResult:
          nextTask.cachedResult !== undefined ? nextTask.cachedResult : current.cachedResult === true,
        stepProgress: nextTask.stepProgress !== undefined ? nextTask.stepProgress : current.stepProgress,
        progressChannel: nextTask.progressChannel !== undefined ? nextTask.progressChannel : current.progressChannel,
        taskCostTime: nextTask.taskCostTime !== undefined ? nextTask.taskCostTime : current.taskCostTime,
        charge: nextTask.charge !== undefined ? nextTask.charge : current.charge,
        balanceCharge: nextTask.balanceCharge !== undefined ? nextTask.balanceCharge : current.balanceCharge,
        coinsCharge: nextTask.coinsCharge !== undefined ? nextTask.coinsCharge : current.coinsCharge,
        pointsCharge: nextTask.pointsCharge !== undefined ? nextTask.pointsCharge : current.pointsCharge,
        chargePending: nextTask.chargePending !== undefined ? nextTask.chargePending : current.chargePending === true,
        chargeState: nextTask.chargeState !== undefined ? nextTask.chargeState : current.chargeState,
        chargeDisplay: nextTask.chargeDisplay !== undefined ? nextTask.chargeDisplay : current.chargeDisplay,
        errorCode: nextTask.errorCode !== undefined ? nextTask.errorCode : current.errorCode,
        errorMessage: nextTask.errorMessage || current.errorMessage || "",
        platformErrorMessage: nextTask.platformErrorMessage || current.platformErrorMessage || "",
        platformErrorRaw: nextTask.platformErrorRaw !== undefined ? nextTask.platformErrorRaw : current.platformErrorRaw,
        accountSnapshot: nextTask.accountSnapshot !== undefined ? nextTask.accountSnapshot : current.accountSnapshot,
        outputUrl: nextTask.outputUrl !== undefined ? nextTask.outputUrl : current.outputUrl || "",
        dataUrl: nextTask.dataUrl !== undefined ? nextTask.dataUrl : current.dataUrl || "",
        previewDataUrl: nextTask.previewDataUrl !== undefined ? nextTask.previewDataUrl : current.previewDataUrl || "",
        thumbnailSrc: nextTask.thumbnailSrc !== undefined ? nextTask.thumbnailSrc : current.thumbnailSrc || "",
        filePath: nextTask.filePath !== undefined ? nextTask.filePath : current.filePath || "",
        outputs: nextTask.outputs !== undefined ? nextTask.outputs : (Array.isArray(current.outputs) ? current.outputs : []),
        originalPreviewSrc: nextTask.originalPreviewSrc !== undefined ? nextTask.originalPreviewSrc : current.originalPreviewSrc || "",
        promptSummary: nextTask.promptSummary !== undefined ? nextTask.promptSummary : current.promptSummary || "",
        galleryPlaced: nextTask.galleryPlaced !== undefined ? nextTask.galleryPlaced : current.galleryPlaced === true,
        resultImage: nextTask.resultImage !== undefined ? nextTask.resultImage : current.resultImage || null,
        detailUrl: nextTask.detailUrl !== undefined ? nextTask.detailUrl : current.detailUrl || "",
        createdAt: Number(current.createdAt) > 0 ? Number(current.createdAt) : nextTask.createdAt,
        submittedAt: Number(current.submittedAt) > 0 ? Number(current.submittedAt) : nextTask.submittedAt,
        finishedAt: patch.finishedAt === 0 ? 0 : Number(nextTask.finishedAt) || Number(current.finishedAt) || 0,
        placementDocumentId:
          Number(nextTask.placementDocumentId) > 0 ? Number(nextTask.placementDocumentId) : Number(current.placementDocumentId) || 0
      };
    } else {
      list.unshift({
        ...nextTask,
        queueMode: nextTask.queueMode || "",
        status: nextTask.status || "running"
      });
    }

    state.runningTasks = retainTaskHistory(list, COMPLETED_TASK_LIMIT, isTaskPlacementRetryable);
    const storedTask = state.runningTasks.find((item) => String(item.taskId || "") === normalizedTaskId) || null;
    const cleanupStatus = String(storedTask && storedTask.status || "").trim().toLowerCase();
    if (storedTask && ["failed", "error", "cancelled", "canceled", "timeout"].includes(cleanupStatus)) {
      scheduleTaskSelectionSnapshotCleanup(storedTask);
    }
    syncPrimaryRunningTask();
    updateRunButtonState();
    if (nextTask.status && (isTaskTerminalStatus(nextTask.status) || isTaskRemoteCompleteStatus(nextTask.status))) {
      scheduleRunSubmissionFlush();
    }
    if (isRunningHub && nextTask.chargePending === true && patch.chargeState === undefined && existing?.chargePending !== true && storedTask) {
      void refreshPendingRunningHubTaskCharge(storedTask);
    }
    return storedTask;
  }

  function replaceRunningTaskId(currentTaskId, nextTaskPatch = {}) {
    const state = modules.state.state;
    const normalizedCurrentTaskId = String(currentTaskId || "").trim();
    const normalizedNextTaskId = String(nextTaskPatch.taskId || "").trim();
    if (!normalizedCurrentTaskId || !normalizedNextTaskId) return null;

    const list = Array.isArray(state.runningTasks) ? state.runningTasks.slice() : [];
    const index = list.findIndex((item) => String(item.taskId || "") === normalizedCurrentTaskId);
    if (index < 0) return upsertRunningTask(nextTaskPatch);

    const current = list[index];
    list[index] = {
      ...current,
      ...nextTaskPatch,
      taskId: normalizedNextTaskId,
      remoteTaskId: String(nextTaskPatch.remoteTaskId || normalizedNextTaskId).trim(),
      queueMode: String(nextTaskPatch.queueMode || "").trim(),
      finishedAt: Number(nextTaskPatch.finishedAt) > 0 ? Number(nextTaskPatch.finishedAt) : Number(current.finishedAt) || 0,
      updatedAt: Date.now()
    };
    state.runningTasks = retainTaskHistory(list, COMPLETED_TASK_LIMIT, isTaskPlacementRetryable);
    syncPrimaryRunningTask();
    updateRunButtonState();
    return state.runningTasks.find((item) => String(item.taskId || "") === normalizedNextTaskId) || null;
  }

  function deleteRunningTask(taskId = "") {
    const state = modules.state.state;
    const normalizedTaskId = String(taskId || "").trim();
    if (!normalizedTaskId) return;
    const task = (Array.isArray(state.runningTasks) ? state.runningTasks : []).find(
      (item) => String(item && item.taskId || "") === normalizedTaskId
    ) || null;
    const remoteTaskId = String(task && (task.remoteTaskId || task.taskId) || normalizedTaskId).trim();
    forgetMomoTask(remoteTaskId);
    stopTaskStatusTracking(normalizedTaskId);
    if (remoteTaskId && remoteTaskId !== normalizedTaskId) stopTaskStatusTracking(remoteTaskId);
    submissions.remove(normalizedTaskId);
    pendingAutoPlacements.delete(normalizedTaskId);
    if (remoteTaskId) pendingAutoPlacements.delete(remoteTaskId);
    pendingResultDownloads.delete(normalizedTaskId);
    if (remoteTaskId) pendingResultDownloads.delete(remoteTaskId);
    if (task) scheduleTaskSelectionSnapshotCleanup(task);
    state.runningTasks = (Array.isArray(state.runningTasks) ? state.runningTasks : []).filter(
      (item) => String(item.taskId || "") !== normalizedTaskId
    );
    if (modules.resultGallery && typeof modules.resultGallery.removeItemsByTaskId === "function") {
      modules.resultGallery.removeItemsByTaskId(normalizedTaskId);
      if (remoteTaskId && remoteTaskId !== normalizedTaskId) {
        modules.resultGallery.removeItemsByTaskId(remoteTaskId);
      }
    }
    syncPrimaryRunningTask();
    updateRunButtonState();
    scheduleRunSubmissionFlush();
  }

  function clearCompletedRunningTasks() {
    const state = modules.state.state;
    const tasks = Array.isArray(state.runningTasks) ? state.runningTasks : [];
    let removedCount = 0;
    const keptTasks = [];

    tasks.forEach((task) => {
      if (task && task.status !== "query-paused" && isTaskTerminalStatus(task.status) && !isTaskPlacementRetryable(task)) {
        const taskId = String(task.taskId || "").trim();
        const remoteTaskId = String(task.remoteTaskId || taskId).trim();
        if (taskId) {
          stopTaskStatusTracking(taskId);
          submissions.remove(taskId);
          if (modules.resultGallery && typeof modules.resultGallery.removeItemsByTaskId === "function") {
            modules.resultGallery.removeItemsByTaskId(taskId);
          }
        }
        if (remoteTaskId && remoteTaskId !== taskId) {
          stopTaskStatusTracking(remoteTaskId);
          if (modules.resultGallery && typeof modules.resultGallery.removeItemsByTaskId === "function") {
            modules.resultGallery.removeItemsByTaskId(remoteTaskId);
          }
        }
        if (remoteTaskId) pendingAutoPlacements.delete(remoteTaskId);
        if (taskId) pendingResultDownloads.delete(taskId);
        if (remoteTaskId) pendingResultDownloads.delete(remoteTaskId);
        removedCount += 1;
        return;
      }
      if (task) keptTasks.push(task);
    });

    if (removedCount === 0) return 0;
    state.runningTasks = keptTasks;
    syncPrimaryRunningTask();
    updateRunButtonState();
    scheduleRunSubmissionFlush();
    return removedCount;
  }

  return {
    syncPrimaryRunningTask, createLocalTaskId, upsertRunningTask, replaceRunningTaskId,
    deleteRunningTask, clearCompletedRunningTasks
  };
}
