import { isLocalQueuedTask, isTaskTerminalStatus } from "../task-scheduler.js";
import { getMidjourneyProtocol } from "../../shared/gemini-config.js";

export function isTaskCancellable(task) {
  if (!task || typeof task !== "object") return false;
  if (isTaskTerminalStatus(task.status)) return false;
  if (isLocalQueuedTask(task)) return true;
  if (["placing", "downloading"].includes(String(task.status || "").trim().toLowerCase())) return false;
  const status = String(task.status || "").trim().toLowerCase();
  if (status === "submitting") {
    if (isNewApiMidjourneyImageTask(task)) return false;
    return String(task.provider || "").trim() === "gemini" && Boolean(String(task.taskId || "").trim());
  }
  return Boolean(String(task.remoteTaskId || task.taskId || "").trim());
}

export function isTaskDeletable(task) {
  return Boolean(task && typeof task === "object" && isTaskTerminalStatus(task.status));
}

export function isTaskPlacementRetryable(task) {
  return Boolean(
    task &&
    typeof task === "object" &&
    String(task.status || "").trim().toLowerCase() === "placement-failed" &&
    task.placementRetryable !== false &&
    !isTaskTargetDocumentUnavailable(task) &&
    (hasResultReference(task) || getValidTaskOutputs(task).length > 0)
  );
}

export function isTaskTargetDocumentUnavailable(task) {
  return Boolean(
    task &&
    typeof task === "object" &&
    String(task.status || "").trim().toLowerCase() === "placement-failed" &&
    (
      String(task.placementErrorType || "").trim() === "target-document" ||
      isAutoPlacementTargetDocumentError(task.detail || task.errorMessage || "")
    ) &&
    (hasResultReference(task) || getValidTaskOutputs(task).length > 0)
  );
}

export function getLocalResultPreview(value) {
  const src = String(value?.previewDataUrl || value?.src || "").trim();
  return /^(?:blob:|data:image\/[^;,]+;base64,)/i.test(src) ? src : "";
}

export function hasResultReference(value) {
  return Boolean(
    value &&
    (String(value.outputUrl || value.url || "").trim() || String(value.dataUrl || "").trim() ||
      String(value.filePath || "").trim() || getLocalResultPreview(value))
  );
}

export function getTaskRemoteId(task) {
  if (!task || typeof task !== "object") return "";
  return String(task.remoteTaskId || task.taskId || "").trim();
}

export function isLocalTaskId(taskId) {
  return /^local-/i.test(String(taskId || "").trim());
}

export function isThirdPartyTaskRecord(task) {
  return Boolean(task && (["grs", "gemini"].includes(String(task.provider || "").trim()) || String(task.appName || "").trim() === "第三方 API"));
}

export function isComfyTaskRecord(task) {
  return Boolean(task && String(task.provider || "").trim() === "comfyui");
}

export function isThirdPartyRunPayload(payload) {
  return Boolean(payload && ["grs", "gemini"].includes(String(payload.provider || "").trim()));
}

export function isNewApiMidjourneyImageTask(task) {
  return task?.provider === "gemini" && getMidjourneyProtocol(
    task.model || task.inputs?.model || task.config?.selectedModel,
    task.channelId || task.config?.channelId, task.apiUrl || task.config?.apiUrl,
    task.config?.apiFormat || task.apiFormat
  ) === "newapi-openai-images";
}

export function isComfyRunPayload(payload) {
  return Boolean(payload && String(payload.provider || "").trim() === "comfyui");
}

export function getTaskProviderLabel(payload) {
  if (isComfyRunPayload(payload)) return "ComfyUI";
  if (isNewApiMidjourneyImageTask(payload)) return "NewAPI Midjourney";
  if (String(payload && payload.provider || "").trim() === "gemini") {
    return String(payload && payload.providerLabel || "Gemini").trim() || "Gemini";
  }
  return isThirdPartyRunPayload(payload) ? "GRS" : "RunningHub";
}

export function getThirdPartyHostMethod(payload, action) {
  const provider = String(payload && payload.provider || "").trim() === "gemini" ? "gemini" : "grs";
  return `thirdParty.${provider}.${action}`;
}

export function buildTaskStatusRequest(taskId, payload) {
  const remoteTaskId = String(taskId || "").trim();
  if (isComfyRunPayload(payload)) {
    return {
      method: "comfyui.fetchTaskStatus",
      args: [{
        url: payload.url || "",
        taskId: remoteTaskId,
        includeTempOutputs: payload.includeTempOutputs === true
      }]
    };
  }
  if (isThirdPartyRunPayload(payload)) {
    const sourceInputs = payload && payload.inputs && typeof payload.inputs === "object" ? payload.inputs : {};
    const sourceConfig = payload && payload.config && typeof payload.config === "object" ? payload.config : {};
    const taskModel = String(
      payload && (payload.model || payload.selectedModel) ||
      sourceInputs.model || sourceConfig.selectedModel || ""
    ).trim();
    if (isNewApiMidjourneyImageTask(payload)) {
      return {
        method: getThirdPartyHostMethod(payload, "fetchTaskStatus"),
        args: [{ taskId: remoteTaskId, timeoutMs: 30000, config: {
          apiKey: sourceConfig.apiKey || payload.apiKey, apiUrl: sourceConfig.apiUrl || payload.apiUrl,
          channelId: sourceConfig.channelId || payload.channelId, selectedModel: taskModel,
          apiFormat: sourceConfig.apiFormat || payload.apiFormat
        } }]
      };
    }
    const statusPayload = {
      ...payload,
      taskId: remoteTaskId,
      config: {
        ...sourceConfig,
        apiUrl: sourceConfig.apiUrl || payload.apiUrl || "",
        apiKey: sourceConfig.apiKey || payload.apiKey || "",
        channelId: sourceConfig.channelId || payload.channelId || "",
        selectedModel: sourceConfig.selectedModel || taskModel
      }
    };
    if (taskModel) {
      statusPayload.model = taskModel;
      statusPayload.inputs = { ...sourceInputs, model: sourceInputs.model || taskModel };
    }
    return {
      method: getThirdPartyHostMethod(payload, "fetchTaskStatus"),
      args: [{ ...statusPayload, timeoutMs: 30000 }]
    };
  }
  return {
    method: "runninghub.fetchTaskStatus",
    args: [{ apiKey: payload.apiKey, taskId: remoteTaskId, region: payload.region, timeoutMs: 30000 }]
  };
}

export function getValidTaskOutputs(task) {
  if (!task || !Array.isArray(task.outputs)) return [];
  return task.outputs.filter(hasResultReference);
}

export function getAutoPlacementErrorMessage(error) {
  return String((error && error.message) || error || "").trim();
}

export function isAutoPlacementTargetDocumentError(error) {
  const message = getAutoPlacementErrorMessage(error).toLowerCase();
  return Boolean(
    message && (
      message.includes("target document is unavailable") ||
      message.includes("failed to activate target document") ||
      message.includes("目标文档不可用") ||
      message.includes("目标文档不存在")
    )
  );
}
