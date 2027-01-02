import { html, trustedHtml } from "../../shared/html.js";
import { isLocalQueuedTask, isTaskRemoteCompleteStatus, isTaskTerminalStatus, sortRunningTasks } from "../task-scheduler.js";
import { getRunningHubChargeStatusLabel } from "../runninghub-charge.js";
import { normalizeRunningHubStep, parseRunningHubNumber } from "../../shared/runninghub-progress.js";
import { getRunningHubSafeError } from "../../shared/runninghub-error-hints.js";
import { pickLocaleText } from "../../shared/i18n.js";
import { isTaskCancellable, isTaskDeletable, isTaskPlacementRetryable, isTaskTargetDocumentUnavailable,
  hasResultReference, getTaskRemoteId, isLocalTaskId, isThirdPartyTaskRecord, isComfyTaskRecord,
  isNewApiMidjourneyImageTask, getValidTaskOutputs } from "./task-model.js";

export function createTaskCardsView({
  modules, getRunningTasks, getActiveRunningTasks, resolveTempPreviewSrc, syncPrimaryRunningTask,
  upsertRunningTask
}) {
  const RUNNINGHUB_TASK_DETAIL_URLS = {
    cn: "https://www.runninghub.cn/bill-task",
    global: "https://www.runninghub.ai/bill-task"
  };
  const GRS_CONSUMPTION_LOG_URL = "https://grsai.ai/zh/dashboard/consumption-log";
  let taskTickerHandle = 0;
  let progressReadPending = false;

  function compactTaskMessage(value, maxLength = 500) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, Math.max(80, Number(maxLength) || 500));
  }

  function isGenericTaskFailureMessage(message) {
    const text = compactTaskMessage(message, 160).toLowerCase().replace(/[。.!]+$/g, "");
    if (!text) return false;
    if (getTaskStatusErrorCode(text.toUpperCase())) return true;
    if (/返回任务状态异常|任务响应信息/.test(text)) return true;
    if (/^request failed(?: \(http \d+\))?$/.test(text)) return true;
    if (/^http \d+(?: request failed)?$/.test(text)) return true;
    return [
      "api task error",
      "api error",
      "task failed",
      "task failure",
      "request failed",
      "failed",
      "failure",
      "error",
      "unknown error",
      "任务失败",
      "任务执行失败",
      "执行失败",
      "请求失败",
      "未知错误"
    ].includes(text);
  }

  function isContentPolicyTaskMessage(message) {
    const text = compactTaskMessage(message, 800).toLowerCase();
    if (!text) return false;
    return /(content\s*(policy|safety|moderation|filter)|policy\s*(violation|violated|reject|rejected|refusal)|safety\s*(policy|system|filter|check)|moderation|review failed|audit failed|not pass(?:ed)? (?:the )?(?:review|audit)|sensitive|inappropriate|nsfw|porn|sexual|violence|violent|harmful|unsafe|prohibited|blocked|banned|abuse|violation|violates|审核|审查|内容安全|安全策略|内容政策|敏感|违规|违禁|不合规|风控|拒绝|拦截)/i.test(text);
  }

  function isBalanceTaskMessage(message) {
    return /(insufficient|not enough|lack of|balance|quota|credit|recharge|余额不足|欠费|额度不足|点数不足|充值)/i.test(String(message || ""));
  }

  function isAuthTaskMessage(message) {
    const text = String(message || "");
    if (getTaskStatusErrorCode(text)) return false;
    return /(api\s*key|apikey|unauthorized|forbidden|invalid token|access denied|permission|鉴权|认证|授权|无权限|密钥|令牌)/i.test(text);
  }

  function getTaskStatusErrorCode(message) {
    const text = String(message || "").toUpperCase();
    const match = text.match(/\b[A-Z0-9_]*TASK_STATUS_ERROR[A-Z0-9_]*\b/) || text.match(/\b[A-Z0-9_]*(?:STATUS|TASK)_ERROR[A-Z0-9_]*\b/);
    return match ? match[0] : "";
  }

  function getTaskMessageHttpStatus(message) {
    const match = String(message || "").match(/(?:\bHTTP\s*[:：]?\s*|^)([45]\d\d)\b/i);
    if (!match) return 0;
    const code = Number(match[1]);
    return Number.isFinite(code) ? code : 0;
  }

  function buildTaskRawSuffix(rawMessage, normalizedText = "") {
    const raw = compactTaskMessage(rawMessage, 260);
    if (!raw) return "";
    if (normalizedText && normalizedText.includes(raw)) return "";
    return `（云端返回：${raw}）`;
  }

  function isNormalizedTaskFailureMessage(message) {
    return /^(内容未通过审核|请求内容可能触发|云端拒绝了本次任务|(?:RunningHub|GRS|Gemini) (?:返回任务状态异常|账户余额|鉴权失败|拒绝了本次请求|请求过于频繁|云端服务暂时异常|任务等待超时|任务执行失败))/.test(
      String(message || "").trim()
    );
  }

  function normalizeTaskFailureMessage(message, task = null) {
    const taskProvider = String(task && task.provider || "").trim();
    if (taskProvider === "comfyui") {
      const rawComfy = compactTaskMessage(message, 500);
      if (!rawComfy) return "ComfyUI 任务执行失败，请检查工作流配置或查看 ComfyUI 终端日志。";
      if (/^任务已取消[。.]?$|comfyui 任务已被中断|task polling cancelled|cancelled|canceled/i.test(rawComfy)) {
        return rawComfy.includes("ComfyUI") ? rawComfy : "任务已取消。";
      }
      return rawComfy;
    }
    const providerLabel = taskProvider === "gemini" ? "Gemini" : isThirdPartyTaskRecord(task) ? "GRS" : "RunningHub";
    if (!isThirdPartyTaskRecord(task)) return getRunningHubSafeError(message, task?.errorCode, task?.httpStatus).message;
    const raw = compactTaskMessage(message, 500);
    const errorCode = task && task.errorCode != null ? task.errorCode : null;
    const errorHint = !isThirdPartyTaskRecord(task) && modules.runningHubErrors
      ? modules.runningHubErrors.getRunningHubErrorHint(errorCode)
      : "";
    if (errorHint) {
      const codeText = String(errorCode).trim();
      const platformMessage = compactTaskMessage(task.platformErrorMessage || task.errorMessage || raw, 260);
      return `${errorHint}${codeText ? `（错误码 ${codeText}）` : ""}${buildTaskRawSuffix(platformMessage, errorHint)}`;
    }
    const httpStatus = task?.httpStatus || getTaskMessageHttpStatus(raw);
    if (isNewApiMidjourneyImageTask(task)) {
      if (raw.startsWith("NewAPI Midjourney")) return raw;
      const unavailable = raw.match(/No available channel for model ([^\s]+) under group ([^\s]+) \(distributor\)/i);
      if (unavailable) {
        const hint = `NewAPI Midjourney 在分组「${unavailable[2]}」中找不到模型「${unavailable[1]}」的可用通道。请刷新模型列表，确认账号可用 midjourney，并核对渠道配置。`;
        return hint + buildTaskRawSuffix(raw, hint);
      }
      const hint = {
        400: "请检查提示词和生成参数",
        401: "请检查原账号的 API Key",
        403: "请检查余额、额度和模型权限",
        404: "请核对任务编号和提交任务时使用的账号",
        429: "请求频率受限，请稍后再试"
      }[httpStatus];
      return `NewAPI Midjourney ${hint ? hint + "。" : ""}${raw.replace(/^Gemini\s*/, "") || "未返回具体原因"}`;
    }
    const taskStatusErrorCode = getTaskStatusErrorCode(raw);
    if (taskStatusErrorCode) {
      return `${providerLabel} 返回任务状态异常，请点击“详情”进入任务页面，在“任务响应信息”中查看具体失败原因。（状态：${taskStatusErrorCode}）`;
    }
    if (isNormalizedTaskFailureMessage(raw)) return raw;
    if (!raw) return `${providerLabel} 任务执行失败，平台未返回具体原因。请检查提示词、输入图片和配置后重试。`;
    if (/^任务已取消[。.]?$/.test(raw) || /task polling cancelled|cancelled|canceled/i.test(raw)) return "任务已取消。";
    if (isContentPolicyTaskMessage(raw)) {
      const messageText = "内容未通过审核，请调整提示词或输入图片后重试。请求内容可能触发平台内容政策或安全策略。";
      return `${messageText}${buildTaskRawSuffix(raw, messageText)}`;
    }
    if (isBalanceTaskMessage(raw)) {
      const messageText = `${providerLabel} 账户余额或额度不足，请充值或检查额度后重试。`;
      return `${messageText}${buildTaskRawSuffix(raw, messageText)}`;
    }
    if (isAuthTaskMessage(raw) || httpStatus === 401) {
      const messageText = `${providerLabel} 鉴权失败，请检查 API Key、账号权限或登录状态后重试。`;
      return `${messageText}${buildTaskRawSuffix(raw, messageText)}`;
    }
    if (httpStatus === 403) {
      const messageText = `${providerLabel} 拒绝了本次请求，请检查账号权限、应用权限或内容安全策略。`;
      return `${messageText}${buildTaskRawSuffix(raw, messageText)}`;
    }
    if (httpStatus === 429) {
      const messageText = `${providerLabel} 请求过于频繁或额度受限，请稍后再试。`;
      return `${messageText}${buildTaskRawSuffix(raw, messageText)}`;
    }
    if (httpStatus >= 500) {
      const messageText = `${providerLabel} 云端服务暂时异常，请稍后重试。`;
      return `${messageText}${buildTaskRawSuffix(raw, messageText)}`;
    }
    if (/timeout|timed out|超时/i.test(raw)) {
      const messageText = `${providerLabel} 任务等待超时，插件未能在本地等待时间内确认最终结果。`;
      return `${messageText}${buildTaskRawSuffix(raw, messageText)}`;
    }
    if (isGenericTaskFailureMessage(raw)) {
      const messageText = `${providerLabel} 任务执行失败，平台未返回更具体原因。请检查提示词、输入图片和配置后重试。`;
      return `${messageText}${buildTaskRawSuffix(raw, messageText)}`;
    }
    if (/[\u4e00-\u9fff]/.test(raw)) return raw;
    return `${providerLabel} 任务执行失败：${raw}`;
  }

  function getTaskActionUrl(task) {
    if (!task || typeof task !== "object") return "";
    const explicitUrl = String(task.detailUrl || task.taskDetailUrl || task.recordUrl || "").trim();
    if (/^https?:\/\//i.test(explicitUrl)) return explicitUrl;
    if (String(task.provider || "").trim() === "comfyui") return "";
    if (String(task.provider || "").trim() === "gemini") return "";
    if (isThirdPartyTaskRecord(task)) return GRS_CONSUMPTION_LOG_URL;
    const region = modules.state.normalizeRunningHubRegion(task.region);
    return RUNNINGHUB_TASK_DETAIL_URLS[region] || RUNNINGHUB_TASK_DETAIL_URLS.cn;
  }

  function canOpenTaskAction(task) {
    const remoteTaskId = getTaskRemoteId(task);
    return Boolean(remoteTaskId && !isLocalTaskId(remoteTaskId) && getTaskActionUrl(task));
  }

  function getTaskActionLabel() {
    return "详情";
  }

  function getTaskActionTitle(task) {
    if (!task || typeof task !== "object") return "打开详情";
    if (String(task.provider || "").trim() === "gemini") return "Gemini 同步任务没有远端详情页";
    return isThirdPartyTaskRecord(task) ? "打开 GRS 消费记录" : "打开 RunningHub 任务详情";
  }

  function getTaskActionTargetName(task) {
    if (!task || typeof task !== "object") return "任务详情";
    if (String(task.provider || "").trim() === "gemini") return "Gemini 任务详情";
    return isThirdPartyTaskRecord(task) ? "GRS 消费记录" : "RunningHub 任务详情";
  }

  function formatTaskDuration(ms) {
    const totalSeconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours > 0) return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  function getTaskElapsedMs(task) {
    if (!task || typeof task !== "object") return 0;
    const startedAt = Number(task.submittedAt || task.createdAt || 0);
    const endedAt = isTaskTerminalStatus(task.status) ? Number(task.finishedAt || 0) : 0;
    if (!startedAt) return 0;
    return Math.max(0, (endedAt || Date.now()) - startedAt);
  }

  function getTaskStatusTone(status) {
    const normalized = String(status || "").trim().toLowerCase();
    if (["succeeded", "success", "done"].includes(normalized)) return "success";
    if (["failed", "error"].includes(normalized)) return "error";
    if (["cancelled", "canceled", "placement-failed", "query-paused"].includes(normalized)) return "warn";
    return "info";
  }

  function getTaskStatusLabel(status) {
    const normalized = String(status || "").trim().toLowerCase();
    if (!normalized) return pickLocaleText("运行中", "Running");
    if (normalized === "submitting") return pickLocaleText("提交中", "Submitting");
    if (normalized === "submitted") return pickLocaleText("已提交", "Submitted");
    if (normalized === "running") return pickLocaleText("运行中", "Running");
    if (normalized === "queued") return pickLocaleText("排队中", "Queued");
    if (normalized === "tracking") return pickLocaleText("追踪中", "Tracking");
    if (normalized === "query-paused") return pickLocaleText("已停止查询", "Paused");
    if (normalized === "remote-running") return pickLocaleText("云端运行中", "Cloud Running");
    if (normalized === "downloading") return pickLocaleText("下载中", "Downloading");
    if (normalized === "placing") return pickLocaleText("回贴中", "Placing");
    if (normalized === "placement-failed") return pickLocaleText("回贴失败", "Place Failed");
    if (normalized === "timeout") return pickLocaleText("等待超时", "Timed Out");
    if (normalized === "succeeded" || normalized === "success" || normalized === "done") return pickLocaleText("已完成", "Done");
    if (normalized === "failed" || normalized === "error") return pickLocaleText("失败", "Failed");
    if (normalized === "cancelled" || normalized === "canceled") return pickLocaleText("已取消", "Cancelled");
    return status;
  }

  function normalizeTaskStatusStage(status) {
    const normalized = String(status || "").trim().toLowerCase();
    if (!normalized) return "running";
    if (["success", "succeeded", "done"].includes(normalized)) return "success";
    if (["failed", "error"].includes(normalized)) return "error";
    if (normalized === "placement-failed") return "placement-failed";
    if (["cancelled", "canceled", "query-paused"].includes(normalized)) return "cancelled";
    if ([
      "submitting",
      "submitted",
      "queued",
      "tracking",
      "remote-running",
      "downloading",
      "placing",
      "timeout"
    ].includes(normalized)) {
      return normalized;
    }
    return "running";
  }

  function getTaskProgressForStage(stage) {
    const normalized = String(stage || "").trim().toLowerCase();
    if (normalized === "submitting") return 0.18;
    if (normalized === "submitted" || normalized === "queued") return 0.28;
    if (normalized === "running" || normalized === "remote-running") return 0.52;
    if (normalized === "tracking") return 0.62;
    if (normalized === "downloading") return 0.76;
    if (normalized === "placing") return 0.88;
    if (normalized === "success") return 1;
    if (normalized === "error" || normalized === "failed" || normalized === "cancelled" || normalized === "timeout" || normalized === "placement-failed") return 1;
    return 0.42;
  }

  function getTaskStatusDetail(task) {
    if (!task || typeof task !== "object") return "";
    const normalized = String(task.status || "").trim().toLowerCase();
    if (normalized === "failed" || normalized === "error") {
      return normalizeTaskFailureMessage(task.errorMessage || task.detail || "任务执行失败", task);
    }
    if (task.detail) return String(task.detail);
    if (normalized === "submitting") return "正在提交到 RunningHub...";
    if (normalized === "submitted") return "任务已创建，等待 RunningHub 执行。";
    if (normalized === "running") return "任务执行中，正在等待结果返回。";
    if (normalized === "queued") return "任务排队中，尚未开始执行。";
    if (normalized === "tracking") return "本地等待已超时，插件正在后台追踪云端状态。";
    if (normalized === "remote-running") return "云端仍在运行，本地已切换为后台追踪。";
    if (normalized === "downloading") return "任务已完成，正在下载结果图。";
    if (normalized === "placing") return "任务已完成，正在等待或执行 Photoshop 回贴。";
    if (normalized === "placement-failed") return String(task.detail || "任务已完成，自动贴回失败。可打开原图文件夹手动置入。");
    if (normalized === "timeout") return "本地等待超时，尚未确认云端最终状态。";
    if (normalized === "succeeded" || normalized === "success" || normalized === "done") return "任务已完成。";
    if (normalized === "failed" || normalized === "error") return normalizeTaskFailureMessage(task.errorMessage || "任务执行失败", task);
    if (normalized === "cancelled" || normalized === "canceled") return "任务已取消。";
    return "";
  }

  function normalizeTaskChargeValue(value) {
    if (value == null) return null;
    if (typeof value === "number") return Number.isFinite(value) ? Math.abs(Number(value.toFixed(3))) : null;
    const text = String(value).trim();
    if (!text) return null;
    const matched = text.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
    if (!matched) return null;
    const parsed = Number(matched[0]);
    return Number.isFinite(parsed) ? Math.abs(Number(parsed.toFixed(3))) : null;
  }

  function formatTaskChargeDisplay(task) {
    if (!task || typeof task !== "object") return "";
    const explicit = String(task.chargeDisplay || "").trim();
    // Third-party providers may use a provider-specific currency. Do not infer R/RH
    // from a bare numeric value unless the provider has supplied a formatted value.
    if (isThirdPartyTaskRecord(task)) return explicit;
    const balanceCharge = normalizeTaskChargeValue(task.balanceCharge != null ? task.balanceCharge : task.charge);
    const pointsCharge = normalizeTaskChargeValue(task.pointsCharge);
    if (pointsCharge !== null) {
      const formatted = String(pointsCharge.toFixed(3)).replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
      return pickLocaleText("-{value} 积分", "-{value} pts", { value: formatted });
    }
    if (explicit) return explicit;
    const coinsCharge = normalizeTaskChargeValue(task.coinsCharge);
    const parts = [];
    const isGlobalRunningHub = !isThirdPartyTaskRecord(task) &&
      modules.state.normalizeRunningHubRegion(task.region) === modules.state.RUNNINGHUB_REGIONS.GLOBAL;
    if (balanceCharge !== null) parts.push(isGlobalRunningHub ? `-$${balanceCharge.toFixed(3)}` : `-${balanceCharge.toFixed(3)}R`);
    if (coinsCharge !== null) parts.push(Number.isInteger(coinsCharge) ? `-${coinsCharge}RH` : `-${coinsCharge.toFixed(3)}RH`);
    return parts.join(" · ");
  }

  function getTaskDurationLabel(task) {
    const normalized = String(task && task.status || "").trim().toLowerCase();
    if (isTaskTerminalStatus(normalized)) return pickLocaleText("耗时", "Time");
    if (normalized === "submitting") return pickLocaleText("提交耗时", "Submitting");
    if (normalized === "queued") {
      return task && task.queueMode === "local"
        ? pickLocaleText("排队等待", "Queued")
        : pickLocaleText("云端排队", "Cloud Queue");
    }
    if (normalized === "submitted") return pickLocaleText("等待执行", "Pending");
    if (normalized === "tracking") return pickLocaleText("后台追踪", "Tracking");
    if (normalized === "remote-running") return pickLocaleText("云端运行", "Cloud Run");
    if (normalized === "timeout") return pickLocaleText("等待超时", "Timed Out");
    if (["downloading", "placing"].includes(normalized)) return pickLocaleText("处理耗时", "Processing");
    return pickLocaleText("已运行", "Running");
  }

  function getTaskCostLabel(task) {
    if (isComfyTaskRecord(task)) return "";
    if (!isThirdPartyTaskRecord(task)) {
      const chargeDisplay = formatTaskChargeDisplay(task);
      if (chargeDisplay) {
        return task.chargeState === "estimated"
          ? pickLocaleText("估算 {value}", "Est. {value}", { value: chargeDisplay })
          : chargeDisplay;
      }
      return task && task.chargePending === true ? getRunningHubChargeStatusLabel(task.chargeState) : "";
    }
    const chargeDisplay = formatTaskChargeDisplay(task);
    if (chargeDisplay) return pickLocaleText("扣费 {value}", "Cost {value}", { value: chargeDisplay });
    if (isTaskTerminalStatus(task && task.status)) return pickLocaleText("扣费 待确认", "Charge pending");
    return pickLocaleText("费用 待结算", "Cost pending");
  }

  function hasTaskChargeValue(task) {
    if (!task || typeof task !== "object") return false;
    if (String(task.chargeDisplay || "").trim()) return true;
    if (normalizeTaskChargeValue(task.balanceCharge != null ? task.balanceCharge : task.charge) !== null) return true;
    return normalizeTaskChargeValue(task.pointsCharge) !== null || normalizeTaskChargeValue(task.coinsCharge) !== null;
  }

  function inferTaskFailureCode(task) {
    if (!task || typeof task !== "object") return "";
    const explicit = String(task.failureCode || "").trim().toLowerCase();
    if (explicit) return explicit;
    const status = String(task.status || "").trim().toLowerCase();
    const text = `${task.failureLabel || ""} ${task.errorMessage || ""} ${task.detail || ""}`.toLowerCase();

    if (status === "timeout" || /timeout|超时/.test(text)) return "timeout";
    if (status === "cancelled" || status === "canceled" || /cancel|取消/.test(text)) return "cancelled";
    if (/task_status_error|status_error|任务状态异常|返回任务状态异常|任务响应信息/.test(text)) return "status_error";
    if (/欠费|余额不足|insufficient|not enough balance|lack of balance|recharge|quota/.test(text)) return "insufficient_balance";
    if (/违规|violation|forbidden|policy|safety|moderation|sensitive|blocked|ban|审核|内容安全|内容政策|敏感|拒绝/.test(text)) return "content_policy";
    if (status === "failed" || status === "error") return "failed";
    return "";
  }

  function getTaskFailureLabel(task) {
    if (!task || typeof task !== "object") return "";
    const explicit = String(task.failureLabel || "").trim();
    if (explicit) return explicit;
    const code = inferTaskFailureCode(task);
    if (code === "timeout") return "超时";
    if (code === "cancelled") return "已取消";
    if (code === "status_error") return "状态异常";
    if (code === "insufficient_balance") return "欠费";
    if (code === "content_policy" || code === "violation") return "内容审核";
    if (code === "failed") return "失败";
    return "";
  }

  function getTaskFallbackTitle(task, index = 0) {
    if (task && typeof task === "object") {
      const appName = String(task.appName || "").trim();
      if (appName) return appName;
      const normalized = String(task.status || "").trim().toLowerCase();
      if (normalized === "placing") return "回贴中";
      if (normalized === "downloading") return "下载中";
      if (normalized === "submitting") return "提交中";
      if (normalized === "submitted" || normalized === "queued") return "排队中";
      if (normalized === "tracking" || normalized === "remote-running") return "追踪中";
      if (normalized === "succeeded" || normalized === "success" || normalized === "done") return "已完成";
      if (normalized === "failed" || normalized === "error") return "失败";
      if (normalized === "cancelled" || normalized === "canceled") return "已取消";
    }
    return `运行中 ${Math.max(1, Number(index) + 1 || 1)}`;
  }

  function normalizeProgressChannel(channel) {
    return ["missing-url", "invalid-url", "unsupported", "connecting", "connected", "timeout", "error", "closed"].includes(channel)
      ? channel : "unavailable";
  }

  // Display-only progress cannot complete a task, change queue capacity or reorder cards.
  function applyTaskProgress(updates) {
    if (!updates.size) return;
    const changed = new Map();
    const tasks = getRunningTasks().map(task => {
      const update = updates.get(task.taskId);
      if (!update || isTaskTerminalStatus(task.status) || isTaskRemoteCompleteStatus(task.status)) return task;
      const status = update.status || task.status;
      const detail = update.detail ?? task.detail;
      const stepProgress = normalizeRunningHubStep(update.stepProgress?.value, update.stepProgress?.max);
      const progressChannel = normalizeProgressChannel(update.progressChannel);
      if (status === task.status && detail === task.detail && progressChannel === task.progressChannel &&
          stepProgress?.value === task.stepProgress?.value && stepProgress?.max === task.stepProgress?.max) return task;
      const next = { ...task, status, detail, stepProgress, progressChannel };
      changed.set(task.taskId, next);
      return next;
    });
    if (!changed.size) return;
    modules.state.state.runningTasks = tasks;
    syncPrimaryRunningTask();
    const list = modules.runtime.getById("runningTaskList");
    if (!list) return;
    if (!list.children || typeof list.insertBefore !== "function") {
      syncRunningTaskListDom(list, tasks);
      return;
    }
    Array.from(list.children).forEach((card, index) => {
      const task = changed.get(card.getAttribute("data-task-id"));
      if (task) patchRunningTaskCardElement(card, buildRunningTaskViewModel(task, index));
    });
  }

  async function refreshRunningHubProgress() {
    if (progressReadPending || !modules.runtime.isPluginRuntime()) return;
    const allActive = getActiveRunningTasks().filter(task => !isThirdPartyTaskRecord(task) && !isLocalQueuedTask(task) &&
      !isTaskRemoteCompleteStatus(task.status) && !["submitting", "timeout"].includes(task.status));
    const rhTasks = allActive.filter(task => !isComfyTaskRecord(task));
    const comfyTasks = allActive.filter(isComfyTaskRecord);
    if (!rhTasks.length && !comfyTasks.length) return;
    progressReadPending = true;
    try {
      if (rhTasks.length) {
        const updates = new Map();
        try {
          const snapshots = await modules.runtime.callHost("runninghub.readProgress", [rhTasks.map(task => ({
            taskId: String(task.remoteTaskId || task.taskId), region: task.region || "cn"
          }))], { timeoutMs: 3000 });
          for (const snapshot of Array.isArray(snapshots) ? snapshots : []) {
            const task = rhTasks.find(item => String(item.remoteTaskId || item.taskId) === snapshot.taskId &&
              (item.region || "cn") === snapshot.region);
            const current = getRunningTasks().find(item => item.taskId === task?.taskId);
            if (!current || isTaskTerminalStatus(current.status) || isTaskRemoteCompleteStatus(current.status)) continue;
            const phase = snapshot.phase === "queued" ? "queued" : snapshot.phase === "running" ? "remote-running" : current.status;
            updates.set(current.taskId, { status: phase,
              detail: phase === "queued" ? "云端排队中，等待平台安排执行。" : phase === "remote-running" ? "云端运行中，最终状态由平台查询确认。" : current.detail,
              stepProgress: phase === "remote-running" ? snapshot.step : null,
              progressChannel: snapshot.channel });
          }
        } catch (_) {
          // Optional display channel must never interrupt the independent REST poll.
          for (const task of rhTasks) {
            const current = getRunningTasks().find(item => item.taskId === task.taskId);
            if (current && !isTaskTerminalStatus(current.status) && !isTaskRemoteCompleteStatus(current.status)) {
              updates.set(task.taskId, { stepProgress: null, progressChannel: "unavailable" });
            }
          }
        }
        applyTaskProgress(updates);
      }

      if (comfyTasks.length) {
        const updates = new Map();
        try {
          const live = modules.state.state.comfyui?.liveTask;
          const requests = comfyTasks.map(task => {
            const taskId = String(task.remoteTaskId || task.taskId);
            return live?.taskId === taskId && live.previewDataUrl && live.previewUpdatedAt
              ? { taskId, knownPreviewUpdatedAt: live.previewUpdatedAt } : { taskId };
          });
          const comfySnapshots = await modules.runtime.callHost("comfyui.readProgress", [requests], { timeoutMs: 2500 });
          let liveSnapshot = null;
          for (const snapshot of Array.isArray(comfySnapshots) ? comfySnapshots : []) {
            const task = comfyTasks.find(item => String(item.remoteTaskId || item.taskId) === snapshot.taskId);
            const current = getRunningTasks().find(item => item.taskId === task?.taskId);
            if (!current || isTaskTerminalStatus(current.status) || isTaskRemoteCompleteStatus(current.status)) continue;
            const phase = snapshot.phase === "running" ? "remote-running" : snapshot.phase === "queued" ? "queued" : current.status;
            const nodeTitle = String(snapshot.currentNodeTitle || "").trim();
            const stepText = snapshot.step && snapshot.step.max > 0
              ? `${snapshot.step.value}/${snapshot.step.max}`
              : "";
            const nodeElapsedSec = snapshot.currentNodeElapsedMs > 0
              ? ` · ${(snapshot.currentNodeElapsedMs / 1000).toFixed(1)}s`
              : "";
            const comfyDetail = phase === "remote-running"
              ? nodeTitle
                ? `ComfyUI 执行中：${nodeTitle}${stepText ? ` (${stepText})` : ""}${nodeElapsedSec}`
                : `ComfyUI 执行中${stepText ? ` (${stepText})` : ""}...`
              : "ComfyUI 队列等待中...";
            updates.set(current.taskId, {
              status: phase,
              detail: comfyDetail,
              stepProgress: phase === "remote-running" ? snapshot.step : null,
              progressChannel: snapshot.channel
            });
            liveSnapshot = snapshot;
          }
          // Only the last active snapshot is visible in the single live preview panel.
          if (liveSnapshot) modules.comfyui?.updateLiveTaskSnapshot?.(liveSnapshot);
        } catch (_) {}
        applyTaskProgress(updates);
      }
    } finally { progressReadPending = false; }
  }

  function getRunningHubProgressModel(task) {
    if (isNewApiMidjourneyImageTask(task) && task.status === "remote-running" && task.stepProgress) {
      const percent = task.stepProgress.value;
      return { isIndeterminate: false, percent, label: "", accessibleLabel: `Midjourney ${percent}%` };
    }
    if (isThirdPartyTaskRecord(task) || isTaskTerminalStatus(task.status)) return null;
    const isComfy = isComfyTaskRecord(task);
    const running = ["running", "remote-running"].includes(task.status);
    const step = running ? normalizeRunningHubStep(task.stepProgress?.value, task.stepProgress?.max) : null;
    const percent = step ? Number((step.value / step.max * 100).toFixed(1)) : null;
    const nodePrefix = isComfy && task.currentNodeTitle ? `${task.currentNodeTitle} · ` : "";
    const label = step
      ? isComfy
        ? `${nodePrefix}采样进度 ${step.value}/${step.max} (${percent}%)`
        : `当前步骤进度 ${percent}%（非任务总进度）`
      : task.status === "queued" ? (isLocalQueuedTask(task) ? "本地排队中" : isComfy ? "ComfyUI 队列等待中" : "云端排队中")
      : task.status === "submitting" ? (isComfy ? "正在上传并提交工作流" : "正在提交任务")
      : task.status === "downloading" ? "生成完成 · 正在下载结果"
      : task.status === "placing" ? "生成完成 · 正在贴回 Photoshop"
      : running ? (isComfy && task.currentNodeTitle ? `正在执行：${task.currentNodeTitle}` : "")
      : isComfy ? "正在确认 ComfyUI 状态" : "正在确认云端状态";
    const accessibleLabel = label || (isComfy ? "ComfyUI 任务执行中" : "云端任务执行中");
    return {
      isIndeterminate: !step,
      percent,
      label,
      accessibleLabel
    };
  }

  function getRunningHubProgressMarkup(task) {
    const progress = getRunningHubProgressModel(task);
    if (!progress) return "";
    const labelMarkup = progress.label ? `<div class="running-task-progress-label">${modules.runtime.escapeHtml(progress.label)}</div>` : "";
    return `${labelMarkup}<div class="running-task-progress${progress.isIndeterminate ? " is-indeterminate" : ""}" role="progressbar" aria-label="${modules.runtime.escapeHtml(progress.accessibleLabel)}"${!progress.isIndeterminate ? ` aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.percent}"` : ""}><span${!progress.isIndeterminate ? ` style="width: ${progress.percent}%"` : ""}></span></div>`;
  }

  function getTaskPlatformDurationLabel(task) {
    if (isThirdPartyTaskRecord(task) || !(isTaskRemoteCompleteStatus(task.status) || ["succeeded", "success", "done", "placement-failed"].includes(task.status))) return "";
    const seconds = parseRunningHubNumber(task.taskCostTime);
    if (seconds === null) return "";
    return isComfyTaskRecord(task)
      ? `ComfyUI 耗时 ${formatTaskDuration(seconds * 1000)}`
      : `平台生成耗时 ${formatTaskDuration(seconds * 1000)}`;
  }

  function ensureTaskTickerState() {
    const hasActiveTask = getRunningTasks().some(task => !isTaskTerminalStatus(task.status));
    if (hasActiveTask && !taskTickerHandle) {
      taskTickerHandle = window.setInterval(() => {
        refreshTaskElapsedTimes();
        void refreshRunningHubProgress();
      }, 1000);
      return;
    }
    if (!hasActiveTask && taskTickerHandle) {
      window.clearInterval(taskTickerHandle);
      taskTickerHandle = 0;
    }
  }

  function getTaskPlatformErrorDetails(task) {
    if (!task || typeof task !== "object") return "";
    if (isComfyTaskRecord(task)) {
      const msg = String(task.platformErrorMessage || "").trim();
      return msg ? html`<details class="running-task-platform-error"><summary>ComfyUI 详情</summary><div>${msg}</div></details>` : "";
    }
    if (!isThirdPartyTaskRecord(task)) {
      if (task.errorCode == null && !task.platformErrorMessage && !task.platformErrorRaw) return "";
      const safe = getRunningHubSafeError(task.platformErrorMessage || task.errorMessage, task.errorCode, task.httpStatus);
      return html`<details class="running-task-platform-error"><summary>安全错误详情${safe.errorCode == null ? "" : ` · ${safe.errorCode}`}</summary><div>${safe.message}</div></details>`;
    }
    const errorCode = task.errorCode == null ? "" : String(task.errorCode).trim();
    const errorMessage = String(task.platformErrorMessage || "").trim();
    let rawResponse = "";
    if (task.platformErrorRaw != null) {
      try {
        rawResponse = typeof task.platformErrorRaw === "string"
          ? task.platformErrorRaw
          : JSON.stringify(task.platformErrorRaw, null, 2);
      } catch (_) {
        rawResponse = String(task.platformErrorRaw);
      }
      rawResponse = rawResponse.slice(0, 4000);
    }
    if (!errorCode && !errorMessage && !rawResponse) return "";
    const message = errorMessage ? html`<div>平台消息：${errorMessage}</div>` : "";
    const response = rawResponse ? html`<pre>${rawResponse}</pre>` : "";
    return html`<details class="running-task-platform-error"><summary>平台返回详情${errorCode ? ` · ${errorCode}` : ""}</summary>${trustedHtml(message)}${trustedHtml(response)}</details>`;
  }

  function isLargeInlineImageSrc(src) {
    return typeof src === "string" && src.startsWith("data:image/") && src.length > 160000;
  }

  function extractTaskPreviewItems(task) {
    if (!task || typeof task !== "object") return [];
    const results = [];
    const hostDownloadPending = task.status === "downloading" || task.status === "placing";
    const findGalleryItem = index => modules.resultGallery?.findItemByTaskId?.(task.remoteTaskId || task.taskId, index);
    const pickRawFallback = (entry) => {
      const localSrc = String(entry?.previewDataUrl || entry?.dataUrl || "").trim();
      if (localSrc) return localSrc;
      // Never let WebView <img> GET a remote outputUrl when the host already
      // downloaded a local filePath or is actively downloading/placing it.
      if (String(entry?.filePath || "").trim() || hostDownloadPending) return "";
      return String(entry?.outputUrl || "").trim();
    };
    const pickCardSrc = (explicitThumb, outputIndex, rawFallback) => {
      if (explicitThumb) return explicitThumb;
      const galleryItem = findGalleryItem(outputIndex);
      if (galleryItem?.thumbnailSrc) return galleryItem.thumbnailSrc;
      // Avoid stuffing multi-MB inline PNGs into 64x64 cards while the gallery
      // thumbnail queue is already downsampling the same image asynchronously.
      if (galleryItem && isLargeInlineImageSrc(rawFallback)) return "";
      return rawFallback;
    };
    const outputs = Array.isArray(task.outputs) ? task.outputs : [];
    // Gallery/placement indexes skip empty outputs. Dragging uses the raw task index.
    getValidTaskOutputs(task).forEach((out, outputIndex) => {
      const idx = outputs.indexOf(out);
      const rawFallback = pickRawFallback(out);
      const src = String(pickCardSrc(String(out.thumbnailSrc || "").trim(), outputIndex, rawFallback)).trim();
      if (src) {
        results.push({
          src,
          label: String(out.filename || `#${idx + 1}`),
          index: idx,
          outputIndex,
          placed: out.placed === true || (outputs.length <= 1 && task.galleryPlaced === true)
        });
      }
    });
    if (results.length === 0) {
      const rawDirect = pickRawFallback(task);
      const directSrc = String(pickCardSrc(String(task.thumbnailSrc || "").trim(), 0, rawDirect)).trim();
      if (directSrc) {
        results.push({ src: directSrc, label: String(task.appName || ""), index: 0, source: "task", placed: task.galleryPlaced === true });
      } else {
        const hit = findGalleryItem(0);
        if (hit && hit.thumbnailSrc) {
          results.push({ src: hit.thumbnailSrc, label: String(hit.label || ""), index: 0, source: "gallery", placed: Boolean(hit.returned) || task.galleryPlaced === true });
        }
      }
    }
    return results;
  }

  function hydrateTaskOutputPreviews(taskId, outputs = []) {
    const normalizedTaskId = String(taskId || "").trim();
    if (!normalizedTaskId || typeof resolveTempPreviewSrc !== "function") return;
    const list = Array.isArray(outputs) ? outputs : [];
    const missing = list
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item && String(item.filePath || "").trim() && !String(item.thumbnailSrc || item.previewDataUrl || item.dataUrl || "").trim());
    if (missing.length > 0) {
      void (async () => {
        for (const { item, index } of missing) {
          try {
            const previewSrc = await resolveTempPreviewSrc(String(item.filePath || "").trim(), String(item.mimeType || "image/png"));
            if (!previewSrc) continue;
            const current = getRunningTasks().find((t) => String(t.taskId || "") === normalizedTaskId || String(t.remoteTaskId || "") === normalizedTaskId);
            if (!current) return;
            const nextOutputs = Array.isArray(current.outputs) ? current.outputs.map((entry) => (entry && typeof entry === "object" ? { ...entry } : entry)) : [];
            if (nextOutputs[index]?.filePath !== item.filePath) continue;
            // A downsampled card must never become an EOF recovery/placement source.
            // The completion path may still be awaiting history before recording these outputs.
            item.thumbnailSrc = previewSrc;
            nextOutputs[index].thumbnailSrc = previewSrc;
            upsertRunningTask({
              taskId: String(current.taskId || normalizedTaskId),
              outputs: nextOutputs
            });
            if (modules.resultGallery && typeof modules.resultGallery.updateItemPreview === "function") {
              const outputIndex = getValidTaskOutputs({ outputs: nextOutputs }).indexOf(nextOutputs[index]);
              modules.resultGallery.updateItemPreview(String(current.remoteTaskId || current.taskId || normalizedTaskId), outputIndex, previewSrc, { thumbnail: true });
            }
          } catch (_) {}
        }
      })();
      return;
    }

    if (list.length > 0) return;
    const currentTask = getRunningTasks().find((t) => String(t.taskId || "") === normalizedTaskId || String(t.remoteTaskId || "") === normalizedTaskId);
    const singleFilePath = String(currentTask?.filePath || "").trim();
    if (!currentTask || !singleFilePath || String(currentTask.thumbnailSrc || currentTask.previewDataUrl || currentTask.dataUrl || "").trim()) return;
    void (async () => {
      try {
        const previewSrc = await resolveTempPreviewSrc(singleFilePath, String(currentTask.mimeType || "image/png"));
        if (!previewSrc) return;
        const latest = getRunningTasks().find((t) => String(t.taskId || "") === normalizedTaskId || String(t.remoteTaskId || "") === normalizedTaskId);
        if (!latest || String(latest.filePath || "").trim() !== singleFilePath) return;
        upsertRunningTask({
          taskId: String(latest.taskId || normalizedTaskId),
          thumbnailSrc: previewSrc
        });
        if (modules.resultGallery && typeof modules.resultGallery.updateItemPreview === "function") {
          modules.resultGallery.updateItemPreview(String(latest.remoteTaskId || latest.taskId || normalizedTaskId), 0, previewSrc, { thumbnail: true });
        }
      } catch (_) {}
    })();
  }

  function getTaskMetaText(task) {
    const taskId = String(task.remoteTaskId || task.taskId || "").trim();
    const shortTaskId = taskId ? `#${taskId.slice(-8)}` : pickLocaleText("等待分配任务 ID", "Assigning ID...");
    const duration = `${getTaskDurationLabel(task)} ${formatTaskDuration(getTaskElapsedMs(task))}`;
    return [shortTaskId, duration, getTaskCostLabel(task)].filter(Boolean).join(" · ");
  }

  function refreshTaskElapsedTimes() {
    const list = modules.runtime.getById("runningTaskList");
    if (!list) return;
    const tasks = new Map(getRunningTasks().map(task => [task.taskId, task]));
    for (const card of Array.from(list.children || [])) {
      const task = tasks.get(card.getAttribute("data-task-id"));
      if (!task || isTaskTerminalStatus(task.status)) continue;
      const meta = card.querySelector(".running-task-meta");
      const text = getTaskMetaText(task);
      if (meta && meta.textContent !== text) meta.textContent = text;
    }
  }

  function buildRunningTaskViewModel(task, index = 0) {
    const rawAppName = getTaskFallbackTitle(task, index);
    const appName = modules.runtime.escapeHtml(rawAppName);
    const taskKey = String(task.taskId || "").trim() || `task-${index}`;
    const statusLabel = getTaskStatusLabel(task.status || "running");
    const statusTone = getTaskStatusTone(task.status || "running");
    const statusStage = normalizeTaskStatusStage(task.status || "running");
    const isRunningHub = !isThirdPartyTaskRecord(task);
    const progressValue = isRunningHub ? "0" : isNewApiMidjourneyImageTask(task) && task.status === "remote-running" && task.stepProgress
      ? (task.stepProgress.value / 100).toFixed(2) : getTaskProgressForStage(statusStage).toFixed(2);
    const isActive = !isTaskTerminalStatus(task.status) && statusStage !== "timeout";
    const detail = getTaskStatusDetail(task);
    const platformErrorDetails = getTaskPlatformErrorDetails(task);
    const metaText = getTaskMetaText(task);
    const meta = modules.runtime.escapeHtml(metaText);
    const failureLabel = getTaskFailureLabel(task);
    const detailPrefix =
      failureLabel && ["failed", "error", "cancelled", "canceled", "timeout"].includes(String(task.status || "").trim().toLowerCase())
        ? `${pickLocaleText("失败原因：{reason}", "Reason: {reason}", { reason: failureLabel })}${detail ? " · " : ""}`
        : "";
    const canCancel = isTaskCancellable(task);
    const canDelete = isTaskDeletable(task);
    const canRetryPlacement = isTaskPlacementRetryable(task);
    const canReassignPlacement = isTaskTargetDocumentUnavailable(task);
    const isSucceeded = String(task.status || "").trim().toLowerCase() === "succeeded";
    const hasTaskOutputs = Array.isArray(task.outputs) && task.outputs.length > 0;
    const hasRecoverableResult = isSucceeded && (hasResultReference(task) || hasTaskOutputs);
    const isUnplacedSuccess = hasRecoverableResult && task.galleryPlaced !== true;
    const canOpenAction = canOpenTaskAction(task);
    const actionLabel = getTaskActionLabel();
    const actionTitle = getTaskActionTitle(task);
    const actionTaskId = modules.runtime.escapeHtml(String(task.taskId || "").trim());
    const placeHereLabel = modules.runtime.escapeHtml(pickLocaleText("贴到当前文档", "Place Here"));
    const placeHereTitle = modules.runtime.escapeHtml(pickLocaleText("明确将结果改贴到当前 Photoshop 文档", "Place result into active Photoshop document"));
    const retryLabel = modules.runtime.escapeHtml(pickLocaleText("重试", "Retry"));
    const retryTitle = modules.runtime.escapeHtml(pickLocaleText("重新将结果贴回 Photoshop", "Retry placing result into Photoshop"));
    const previewItems = extractTaskPreviewItems(task);
    const isMultiPreview = previewItems.length > 1;
    const taskPlaceLabel = modules.runtime.escapeHtml(
      isMultiPreview
        ? isUnplacedSuccess
          ? pickLocaleText("全部贴回", "Place All")
          : pickLocaleText("再贴全部", "Re-place All")
        : isUnplacedSuccess
          ? pickLocaleText("贴回", "Place")
          : pickLocaleText("再贴", "Re-place")
    );
    const taskPlaceTitle = modules.runtime.escapeHtml(
      isMultiPreview
        ? pickLocaleText("将此任务返回的全部结果依次贴回 Photoshop", "Place all returned outputs into Photoshop")
        : pickLocaleText("将此任务结果贴回原选区（支持对齐校色与细节迁移联动）", "Place this task result to Photoshop")
    );
    const taskCompareTitle = modules.runtime.escapeHtml(pickLocaleText("点击打开大图卷帘对比 / 宫格挑卡 / 设为输入图", "Open full-screen Before/After compare & actions"));
    const cancelLabel = modules.runtime.escapeHtml(isNewApiMidjourneyImageTask(task) && !isLocalQueuedTask(task)
      ? pickLocaleText("停止查询", "Stop polling") : pickLocaleText("取消", "Cancel"));
    const deleteLabel = modules.runtime.escapeHtml(pickLocaleText("删除", "Delete"));
    const livePreviewSrc = previewItems.length === 0 && isActive && isComfyTaskRecord(task)
      ? String(task.livePreviewDataUrl || "").trim()
      : "";
    const hasSidePreview = (!isMultiPreview && previewItems.length > 0) || Boolean(livePreviewSrc);
    const hasMultiPreview = isMultiPreview;
    const placedBadgeHtml = task.galleryPlaced === true
      ? `<span class="running-task-thumb-placed" title="${modules.runtime.escapeHtml(pickLocaleText("已贴回 Photoshop", "Placed in Photoshop"))}">✓</span>`
      : "";
    const sidePreviewHtml = !isMultiPreview && previewItems.length > 0
      ? `
        <div class="running-task-preview-side">
          <button class="running-task-thumb-btn" type="button" data-action="open-task-in-gallery" data-task-id="${actionTaskId}" data-output-index="${previewItems[0].outputIndex ?? 0}" title="${taskCompareTitle}">
            <img draggable="true" data-result-source="${previewItems[0].source || previewItems[0].index}" src="${modules.runtime.escapeHtml(previewItems[0].src)}" alt="${appName}" loading="lazy" decoding="async" />
            <span class="running-task-thumb-zoom" aria-hidden="true">⤢</span>
            ${placedBadgeHtml}
          </button>
        </div>
      `
      : livePreviewSrc
        ? `
          <div class="running-task-preview-side is-live-preview">
            <div class="running-task-thumb-btn is-live" title="${modules.runtime.escapeHtml(pickLocaleText("K 采样实时预览", "Live K-Sampler preview"))}">
              <img src="${modules.runtime.escapeHtml(livePreviewSrc)}" alt="Live Preview" decoding="async" />
              <span class="running-task-thumb-live-badge">LIVE</span>
            </div>
          </div>
        `
        : "";
    const singlePlaceLabel = modules.runtime.escapeHtml(pickLocaleText("贴", "Put"));
    const stripPreviewHtml = isMultiPreview
      ? `
        <div class="running-task-preview-strip" data-count="${previewItems.length}">
          <div class="running-task-strip-head">
            <span class="running-task-strip-badge">${modules.runtime.escapeHtml(pickLocaleText(`共 ${previewItems.length} 张结果`, `${previewItems.length} outputs`))}</span>
            <span class="running-task-strip-hint">${modules.runtime.escapeHtml(pickLocaleText("点图对比 · 点「贴」单张贴回", "Click to compare · Put single"))}</span>
          </div>
          <div class="running-task-strip-grid">
            ${previewItems
              .map((item, idx) => {
                const singlePlaceTitle = modules.runtime.escapeHtml(
                  pickLocaleText(`将第 ${idx + 1} 张结果单独贴回 Photoshop`, `Place output #${idx + 1} into Photoshop`)
                );
                const itemPlacedBadge = item.placed
                  ? `<span class="running-task-thumb-placed" title="${modules.runtime.escapeHtml(pickLocaleText("已贴回 Photoshop", "Placed in Photoshop"))}">✓</span>`
                  : "";
                return `
                  <div class="running-task-strip-item${item.placed ? " is-placed" : ""}">
                    <button class="running-task-strip-thumb" type="button" data-action="open-task-in-gallery" data-task-id="${actionTaskId}" data-output-index="${item.outputIndex}" title="${taskCompareTitle}">
                      <img draggable="true" data-result-source="${item.index}" src="${modules.runtime.escapeHtml(item.src)}" alt="${appName} #${idx + 1}" loading="lazy" decoding="async" />
                      <span class="running-task-strip-index">#${idx + 1}</span>
                      ${itemPlacedBadge}
                    </button>
                    <button class="running-task-strip-place-btn" type="button" data-action="place-task-output" data-task-id="${actionTaskId}" data-output-index="${item.outputIndex}" title="${singlePlaceTitle}">${singlePlaceLabel}</button>
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>
      `
      : "";
    const actionsHtml = `
                  ${task.status === "placement-failed" && !window.pixelRunnerDesktop ? `<button class="mini-btn running-task-inline-btn" type="button" data-action="recover-task-original" data-task-id="${actionTaskId}">${hasTaskOutputs && task.outputs.length > 1 ? "选择本地原图" : "打开原图文件夹"}</button>` : ""}
                  ${(task.placementErrorType === "result-download" || /下载失败|failed to download/i.test(task.detail || "")) && /^https?:\/\//i.test(task.outputUrl || (getValidTaskOutputs(task)[0] && getValidTaskOutputs(task)[0].outputUrl) || "") ? `<button class="mini-btn running-task-inline-btn" type="button" data-action="open-result-original" data-task-id="${actionTaskId}">打开原图</button>` : ""}
                  ${
                    canReassignPlacement
                      ? `<button class="mini-btn running-task-inline-btn running-task-reassign-btn" type="button" data-action="place-in-current-document" data-task-id="${actionTaskId}" title="${placeHereTitle}" aria-label="${placeHereTitle}">${placeHereLabel}</button>`
                      : canRetryPlacement
                      ? `<button class="mini-btn running-task-inline-btn running-task-retry-btn" type="button" data-action="retry-auto-placement" data-task-id="${actionTaskId}" title="${retryTitle}" aria-label="${retryTitle}">${retryLabel}</button>`
                      : `<span class="status-chip running-task-status-chip" data-status="${modules.runtime.escapeHtml(statusTone)}" data-stage="${modules.runtime.escapeHtml(statusStage)}">${modules.runtime.escapeHtml(statusLabel)}</span>`
                  }
                  ${
                    hasRecoverableResult && !canRetryPlacement && !canReassignPlacement
                      ? `<button class="mini-btn running-task-inline-btn ${isUnplacedSuccess ? "running-task-place-accent-btn" : ""}" type="button" data-action="place-task-result" data-task-id="${actionTaskId}" title="${taskPlaceTitle}">${taskPlaceLabel}</button>`
                      : ""
                  }
                  ${
                    canOpenAction
                      ? `<button class="mini-btn running-task-inline-btn running-task-detail-btn" type="button" data-action="open-task-action-url" data-task-id="${actionTaskId}" title="${modules.runtime.escapeHtml(actionTitle)}">${modules.runtime.escapeHtml(actionLabel)}</button>`
                      : ""
                  }
                  ${
                    task.status === "query-paused"
                      ? `<button class="mini-btn running-task-inline-btn" type="button" data-action="resume-momo-task" data-task-id="${actionTaskId}">${pickLocaleText("继续查询", "Resume")}</button>`
                      : ""
                  }
                  ${
                    canCancel
                      ? `<button class="mini-btn running-task-inline-btn" type="button" data-action="cancel-running-task" data-task-id="${actionTaskId}">${cancelLabel}</button>`
                      : canDelete
                        ? `<button class="mini-btn running-task-inline-btn" type="button" data-action="delete-running-task" data-task-id="${actionTaskId}">${deleteLabel}</button>`
                        : ""
                  }
                `;
    const detailHtml = html`${detailPrefix}${detail}${trustedHtml(platformErrorDetails)}`;
    const progress = getRunningHubProgressModel(task);
    const progressMarkup = getRunningHubProgressMarkup(task);
    return {
      taskKey,
      rawAppName,
      appName,
      isRunningHub,
      statusStage,
      isActive,
      progressValue,
      actionsHtml,
      metaText,
      meta,
      detailHtml,
      progress,
      progressMarkup,
      hasSidePreview,
      hasMultiPreview,
      sidePreviewHtml,
      stripPreviewHtml
    };
  }

  function renderRunningTaskCardHtml(model) {
    return `
          <div class="running-task-item${model.isRunningHub ? " is-runninghub" : ""}${model.hasSidePreview ? " has-side-preview" : ""}${model.hasMultiPreview ? " has-multi-preview" : ""}" data-task-id="${modules.runtime.escapeHtml(model.taskKey)}" data-stage="${modules.runtime.escapeHtml(model.statusStage)}" data-active="${model.isActive ? "true" : "false"}" style="--task-progress: ${model.progressValue}">
            <div class="running-task-main">
              <div class="running-task-topline">
                <div class="running-task-title">${model.appName}</div>
                <div class="running-task-topline-actions">${model.actionsHtml}</div>
              </div>
              <div class="running-task-meta">${model.meta}</div>
              <div class="running-task-detail">${model.detailHtml}</div>
              ${model.stripPreviewHtml}
              ${model.progressMarkup}
            </div>
            ${model.sidePreviewHtml}
          </div>
        `;
  }

  function patchRunningTaskCardElement(cardEl, model) {
    cardEl.classList.toggle("is-runninghub", model.isRunningHub);
    cardEl.classList.toggle("has-side-preview", Boolean(model.hasSidePreview));
    cardEl.classList.toggle("has-multi-preview", Boolean(model.hasMultiPreview));
    if (cardEl.getAttribute("data-stage") !== model.statusStage) {
      cardEl.setAttribute("data-stage", model.statusStage);
    }
    const nextActive = model.isActive ? "true" : "false";
    if (cardEl.getAttribute("data-active") !== nextActive) {
      cardEl.setAttribute("data-active", nextActive);
    }
    if (cardEl.style && cardEl.style.getPropertyValue("--task-progress") !== model.progressValue) {
      cardEl.style.setProperty("--task-progress", model.progressValue);
    }

    if (cardEl.__sidePreviewHtml !== model.sidePreviewHtml) {
      const existingSide = cardEl.querySelector(".running-task-preview-side");
      if (existingSide) existingSide.remove();
      if (model.sidePreviewHtml) {
        const tmp = document.createElement("div");
        tmp.innerHTML = model.sidePreviewHtml.trim();
        if (tmp.firstElementChild) {
          cardEl.appendChild(tmp.firstElementChild);
        }
      }
      cardEl.__sidePreviewHtml = model.sidePreviewHtml;
    }

    const titleEl = cardEl.querySelector(".running-task-title");
    if (titleEl && titleEl.textContent !== model.rawAppName) {
      titleEl.textContent = model.rawAppName;
    }

    const actionsEl = cardEl.querySelector(".running-task-topline-actions");
    if (actionsEl && cardEl.__actionsHtml !== model.actionsHtml) {
      actionsEl.innerHTML = model.actionsHtml;
      cardEl.__actionsHtml = model.actionsHtml;
    }

    const metaEl = cardEl.querySelector(".running-task-meta");
    if (metaEl && metaEl.textContent !== model.metaText) {
      metaEl.textContent = model.metaText;
    }

    const detailEl = cardEl.querySelector(".running-task-detail");
    if (detailEl && cardEl.__detailHtml !== model.detailHtml) {
      detailEl.innerHTML = model.detailHtml;
      cardEl.__detailHtml = model.detailHtml;
    }

    const mainEl = cardEl.querySelector(".running-task-main");
    if (!mainEl) return;

    if (cardEl.__stripPreviewHtml !== model.stripPreviewHtml) {
      const existingStrip = mainEl.querySelector(".running-task-preview-strip");
      if (existingStrip) existingStrip.remove();
      if (model.stripPreviewHtml) {
        const tmp = document.createElement("div");
        tmp.innerHTML = model.stripPreviewHtml.trim();
        const progAnchor = mainEl.querySelector(".running-task-progress-label, .running-task-progress");
        if (tmp.firstElementChild) {
          mainEl.insertBefore(tmp.firstElementChild, progAnchor || null);
        }
      }
      cardEl.__stripPreviewHtml = model.stripPreviewHtml;
    }
    let labelEl = mainEl.querySelector(".running-task-progress-label");
    let progressEl = mainEl.querySelector(".running-task-progress");

    if (!model.progress) {
      if (labelEl) labelEl.remove();
      if (progressEl) progressEl.remove();
      return;
    }

    if (model.progress.label) {
      if (!labelEl) {
        labelEl = document.createElement("div");
        labelEl.className = "running-task-progress-label";
        mainEl.insertBefore(labelEl, progressEl || null);
      }
      if (labelEl.textContent !== model.progress.label) {
        labelEl.textContent = model.progress.label;
      }
    } else if (labelEl) {
      labelEl.remove();
    }

    if (!progressEl) {
      progressEl = document.createElement("div");
      progressEl.className = "running-task-progress";
      progressEl.setAttribute("role", "progressbar");
      progressEl.appendChild(document.createElement("span"));
      mainEl.appendChild(progressEl);
    }

    progressEl.classList.toggle("is-indeterminate", model.progress.isIndeterminate);
    if (progressEl.getAttribute("aria-label") !== model.progress.accessibleLabel) {
      progressEl.setAttribute("aria-label", model.progress.accessibleLabel);
    }
    let barSpan = progressEl.querySelector("span");
    if (!barSpan) {
      barSpan = document.createElement("span");
      progressEl.appendChild(barSpan);
    }
    if (model.progress.isIndeterminate) {
      progressEl.removeAttribute("aria-valuemin");
      progressEl.removeAttribute("aria-valuemax");
      progressEl.removeAttribute("aria-valuenow");
      if (barSpan.style.width) barSpan.style.width = "";
    } else {
      progressEl.setAttribute("aria-valuemin", "0");
      progressEl.setAttribute("aria-valuemax", "100");
      progressEl.setAttribute("aria-valuenow", String(model.progress.percent));
      const nextWidth = `${model.progress.percent}%`;
      if (barSpan.style.width !== nextWidth) barSpan.style.width = nextWidth;
    }
  }

  function syncRunningTaskListDom(container, tasks) {
    if (!container) return;
    container.hidden = false;
    const hasRunningTask = Array.isArray(tasks) && tasks.length > 0;
    const emptyMarkup = '<div class="running-task-empty">运行后的任务会显示在这里。</div>';

    const supportsIncrementalDom =
      typeof container.querySelectorAll === "function" &&
      typeof container.insertBefore === "function" &&
      typeof document !== "undefined" &&
      typeof document.createElement === "function";

    if (!supportsIncrementalDom) {
      const taskMarkup = hasRunningTask ? renderRunningTaskList(tasks) : emptyMarkup;
      if (container.__taskMarkup !== taskMarkup) {
        container.innerHTML = taskMarkup;
        container.__taskMarkup = taskMarkup;
      }
      return;
    }

    if (!hasRunningTask) {
      if (container.__taskMarkup !== emptyMarkup) {
        container.innerHTML = emptyMarkup;
        container.__taskMarkup = emptyMarkup;
      }
      return;
    }

    const models = sortRunningTasks(tasks).map((task, index) => buildRunningTaskViewModel(task, index));
    const existingById = new Map();
    Array.from(container.children || []).forEach((child) => {
      const key = child && typeof child.getAttribute === "function" ? child.getAttribute("data-task-id") : "";
      if (key && !existingById.has(key)) {
        existingById.set(key, child);
      } else if (child && typeof child.remove === "function") {
        child.remove();
      }
    });

    const activeKeys = new Set(models.map((model) => model.taskKey));
    for (const [key, node] of existingById.entries()) {
      if (!activeKeys.has(key)) {
        if (typeof node.remove === "function") node.remove();
        existingById.delete(key);
      }
    }

    models.forEach((model, index) => {
      let cardEl = existingById.get(model.taskKey);
      if (cardEl) {
        patchRunningTaskCardElement(cardEl, model);
      } else {
        const template = document.createElement("div");
        template.innerHTML = renderRunningTaskCardHtml(model).trim();
        cardEl = template.firstElementChild;
        if (cardEl) {
          cardEl.__actionsHtml = model.actionsHtml;
          cardEl.__detailHtml = model.detailHtml;
          cardEl.__sidePreviewHtml = model.sidePreviewHtml;
          cardEl.__stripPreviewHtml = model.stripPreviewHtml;
        }
      }
      if (!cardEl) return;
      const currentAtIndex = container.children ? container.children[index] : null;
      if (currentAtIndex !== cardEl) {
        container.insertBefore(cardEl, currentAtIndex || null);
      }
    });

    container.__taskMarkup = "";
  }

  function renderRunningTaskList(tasks) {
    if (!Array.isArray(tasks) || tasks.length === 0) return "";
    return sortRunningTasks(tasks)
      .map((task, index) => renderRunningTaskCardHtml(buildRunningTaskViewModel(task, index)))
      .join("");
  }

  return {
    getTaskMessageHttpStatus, normalizeTaskFailureMessage, getTaskActionUrl, getTaskActionTargetName,
    normalizeTaskChargeValue, getTaskDurationLabel, getTaskCostLabel, hasTaskChargeValue,
    getTaskFailureLabel, normalizeProgressChannel, refreshRunningHubProgress,
    getRunningHubProgressMarkup, getTaskPlatformDurationLabel, ensureTaskTickerState,
    getTaskPlatformErrorDetails, extractTaskPreviewItems, hydrateTaskOutputPreviews,
    syncRunningTaskListDom, renderRunningTaskList
  };
}
