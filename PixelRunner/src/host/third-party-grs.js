import { base64ToArrayBuffer as decodeBuffer, normalizeBase64Text, parseUploadDataUrl } from "../shared/binary-base64.js";
import { parseJsonSafe } from "../shared/http-utils.js";
import {
  GRS_CHAT_MODEL_IDS,
  GRS_IMAGE_MODEL_IDS,
  GRS_REGIONS,
  getGrsApiUrl as getSharedGrsApiUrl,
  getGrsImageModelCapabilities,
  isGrsGptImageModel as isSharedGrsGptImageModel,
  isGrsNanoBananaModel as isSharedGrsNanoBananaModel,
  normalizeGrsModelId as normalizeSharedGrsModelId
} from "../shared/grs-config.js";
import { getThirdPartyGenerationTimeoutMs, GRS_UPLOAD_REQUEST_TIMEOUT_MS } from "../shared/third-party-timeout.js";

const grsTaskControllers = new Map();
const grsImmediateResults = new Map();
const grsTaskMeta = new Map();

const DEFAULT_GRS_HOST = getSharedGrsApiUrl(GRS_REGIONS.CN);
const DEFAULT_GRS_IMAGE_MODELS = [...GRS_IMAGE_MODEL_IDS];
const DEFAULT_GRS_CHAT_MODELS = [...GRS_CHAT_MODEL_IDS];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

function parseSseJsonLines(text) {
  const rows = [];
  String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .forEach((line) => {
      const marker = line.replace(/^data:\s*/i, "").trim();
      if (!marker || marker === "[DONE]") return;
      const parsed = parseJsonSafe(marker);
      if (parsed) rows.push(parsed);
    });
  return rows;
}

function normalizeGrsOutboundModel(value) {
  return normalizeSharedGrsModelId(value);
}

function isGrsGptImageModel(value) {
  return isSharedGrsGptImageModel(value);
}

function isGrsNanoBananaModel(value) {
  return isSharedGrsNanoBananaModel(value);
}

function getGrsHost(apiUrl) {
  try {
    const url = new URL(String(apiUrl || "").trim() || DEFAULT_GRS_HOST);
    return `${url.protocol}//${url.host}`;
  } catch (_) {
    return DEFAULT_GRS_HOST;
  }
}

function resolveGrsApiUrl(payload = {}) {
  const source = payload && typeof payload === "object" ? payload : {};
  const config = source.config && typeof source.config === "object" ? source.config : {};
  const legacyApiUrl = String(source.apiUrl || config.apiUrl || "").trim();
  return getSharedGrsApiUrl(source.region || config.region, legacyApiUrl);
}

function getEndpoint(apiUrl, path) {
  const raw = String(apiUrl || "").trim();
  if (path === "/v1/api/generate" && /\/v1\/api\/generate\/?$/i.test(raw)) return raw;
  if (path === "/v1/draw/nano-banana" && /\/v1\/draw\/nano-banana\/?$/i.test(raw)) return raw;
  if (path === "/v1/draw/completions" && /\/v1\/draw\/completions\/?$/i.test(raw)) return raw;
  if (path === "/v1/draw/result" && /\/v1\/draw\/result\/?$/i.test(raw)) return raw;
  if (path === "/v1/images/generations" && /\/v1\/images\/generations\/?$/i.test(raw)) return raw;
  if (path === "/v1/chat/completions" && /\/v1\/chat\/completions\/?$/i.test(raw)) return raw;
  return `${getGrsHost(raw)}${path}`;
}

function authHeaders(apiKey) {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json"
  };
}

function findFiniteCreditValue(value) {
  if (value == null) return null;
  if (typeof value === "number" || typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }
  if (typeof value !== "object") return null;
  for (const key of ["credits", "credit", "balance", "remainCredits", "remainingCredits", "remain", "amount", "value"]) {
    const parsed = Number(value[key]);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function formatGrsCredits(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "--";
  return amount.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: Number.isInteger(amount) ? 0 : 4
  });
}

function base64ToArrayBuffer(base64) {
  const normalized = normalizeBase64Text(base64);
  if (!normalized) throw new Error("图片 base64 数据无效");
  return decodeBuffer(normalized);
}

function imageValueToBlob(imageValue) {
  if (!imageValue || typeof imageValue !== "object") throw new Error("图片输入为空");
  const dataUrl = String(imageValue.dataUrl || "").trim();
  const base64 = String(imageValue.base64 || "").trim();
  const mimeType = String(imageValue.mimeType || "image/png").trim() || "image/png";
  if (dataUrl) {
    const parsed = parseUploadDataUrl(dataUrl);
    if (!parsed) throw new Error("图片 data URL 无效");
    return new Blob([base64ToArrayBuffer(parsed.base64)], { type: parsed.mimeType || mimeType });
  }
  if (base64) {
    return new Blob([base64ToArrayBuffer(base64)], { type: mimeType });
  }
  throw new Error("图片输入缺少可上传的数据");
}

async function uploadImageToGrs(apiUrl, apiKey, imageValue) {
  if (imageValue && typeof imageValue === "object" && String(imageValue.url || "").trim()) {
    return String(imageValue.url || "").trim();
  }

  const host = getGrsHost(apiUrl);
  const { json: tokenJson } = await fetchJson(`${host}/client/resource/newUploadTokenZH`, {
    method: "POST",
    headers: authHeaders(apiKey),
    body: JSON.stringify({ sux: "png" })
  }, GRS_UPLOAD_REQUEST_TIMEOUT_MS);

  const data = tokenJson && tokenJson.data ? tokenJson.data : {};
  const token = data.token;
  const key = data.key;
  const uploadUrl = data.url;
  const domain = data.domain;
  if (!token || !key || !uploadUrl || !domain) throw new Error("GRS 上传 Token 数据不完整");

  const formData = new FormData();
  formData.append("token", token);
  formData.append("key", key);
  formData.append("file", imageValueToBlob(imageValue), "pixelrunner.png");

  await fetchJson(uploadUrl, { method: "POST", body: formData }, GRS_UPLOAD_REQUEST_TIMEOUT_MS);
  return `${domain}/${key}`;
}

function extractApiError(json, rawText) {
  const obj = json && typeof json === "object" ? json : {};
  const err = obj.error || obj.errors || obj.message || obj.msg || obj.detail;
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err && typeof err === "object") return String(err.message || err.msg || JSON.stringify(err)).slice(0, 500);
  return String(rawText || "").slice(0, 500);
}

function compactFailureText(value, maxLength = 500) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, Math.max(80, Number(maxLength) || 500));
}

function isGenericFailureMessage(message) {
  const text = compactFailureText(message, 160).toLowerCase().replace(/[。.!]+$/g, "");
  if (!text) return false;
  if (getTaskStatusErrorCode(text.toUpperCase())) return true;
  if (/返回任务状态异常|任务响应信息/.test(text)) return true;
  if (/^http \d+(?: request failed)?$/.test(text)) return true;
  if (/^request failed(?: \(http \d+\))?$/.test(text)) return true;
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

function isContentPolicyFailureMessage(message) {
  const text = compactFailureText(message, 800).toLowerCase();
  if (!text) return false;
  return /(content\s*(policy|safety|moderation|filter)|policy\s*(violation|violated|reject|rejected|refusal)|safety\s*(policy|system|filter|check)|moderation|review failed|audit failed|not pass(?:ed)? (?:the )?(?:review|audit)|sensitive|inappropriate|nsfw|porn|sexual|violence|violent|harmful|unsafe|prohibited|blocked|banned|abuse|violation|violates|审核|审查|内容安全|安全策略|内容政策|敏感|违规|违禁|不合规|风控|拒绝|拦截)/i.test(text);
}

function isBalanceFailureMessage(message) {
  return /(insufficient|not enough|lack of|balance|quota|credit|recharge|余额不足|欠费|额度不足|点数不足|充值)/i.test(String(message || ""));
}

function isAuthFailureMessage(message) {
  const text = String(message || "");
  if (getTaskStatusErrorCode(text)) return false;
  return /(api\s*key|apikey|unauthorized|forbidden|invalid token|access denied|permission|鉴权|认证|授权|无权限|密钥|令牌)/i.test(text);
}

function getTaskStatusErrorCode(message) {
  const text = String(message || "").toUpperCase();
  const match = text.match(/\b[A-Z0-9_]*TASK_STATUS_ERROR[A-Z0-9_]*\b/) || text.match(/\b[A-Z0-9_]*(?:STATUS|TASK)_ERROR[A-Z0-9_]*\b/);
  return match ? match[0] : "";
}

function getHttpStatusFromFailureMessage(message) {
  const match = String(message || "").match(/\b(?:http\s*)?([1-5]\d\d)\b/i);
  if (!match) return 0;
  const code = Number(match[1]);
  return Number.isFinite(code) ? code : 0;
}

function buildFailureRawSuffix(rawMessage, normalizedText = "") {
  const raw = compactFailureText(rawMessage, 260);
  if (!raw) return "";
  if (normalizedText && normalizedText.includes(raw)) return "";
  return `（云端返回：${raw}）`;
}

function isNormalizedCloudFailureMessage(message) {
  return /^(内容未通过审核|请求内容可能触发|云端拒绝了本次任务|GRS (?:返回任务状态异常|账户余额|鉴权失败|拒绝了本次请求|请求过于频繁|云端服务暂时异常|任务等待超时|任务执行失败))/.test(
    String(message || "").trim()
  );
}

function normalizeCloudFailureMessage(message, options = {}) {
  const provider = String(options.provider || "GRS").trim() || "GRS";
  const raw = compactFailureText(message || options.fallback || "", 500);
  const status = String(options.status || "").trim();
  const httpStatus = Number(options.httpStatus) || getHttpStatusFromFailureMessage(raw);
  const source = raw || (status ? `任务状态：${status}` : "");

  const taskStatusErrorCode = getTaskStatusErrorCode(source);
  if (taskStatusErrorCode) {
    return `${provider} 返回任务状态异常，请点击“详情”进入任务页面，在“任务响应信息”中查看具体失败原因。（状态：${taskStatusErrorCode}）`;
  }
  if (isNormalizedCloudFailureMessage(raw)) return raw;
  if (!source) return `${provider} 任务执行失败，平台未返回具体原因。请稍后重试，或检查提示词、输入图片和模型配置。`;
  if (/任务轮询已取消|任务已取消/.test(source) || /task polling cancelled|cancelled|canceled/i.test(source)) return "任务已取消。";
  if (isContentPolicyFailureMessage(source)) {
    const messageText = "内容未通过审核，请调整提示词或输入图片后重试。请求内容可能触发平台内容政策或安全策略。";
    return `${messageText}${buildFailureRawSuffix(source, messageText)}`;
  }
  if (isBalanceFailureMessage(source)) {
    const messageText = `${provider} 账户余额或额度不足，请充值或检查额度后重试。`;
    return `${messageText}${buildFailureRawSuffix(source, messageText)}`;
  }
  if (isAuthFailureMessage(source) || httpStatus === 401) {
    const messageText = `${provider} 鉴权失败，请检查 API Key、账号权限或登录状态后重试。`;
    return `${messageText}${buildFailureRawSuffix(source, messageText)}`;
  }
  if (httpStatus === 403) {
    const messageText = `${provider} 拒绝了本次请求，请检查账号权限、模型权限或内容安全策略。`;
    return `${messageText}${buildFailureRawSuffix(source, messageText)}`;
  }
  if (httpStatus === 429) {
    const messageText = `${provider} 请求过于频繁或额度受限，请稍后再试。`;
    return `${messageText}${buildFailureRawSuffix(source, messageText)}`;
  }
  if (httpStatus >= 500) {
    const messageText = `${provider} 云端服务暂时异常，请稍后重试。`;
    return `${messageText}${buildFailureRawSuffix(source, messageText)}`;
  }
  if (/timeout|timed out|超时/i.test(source)) {
    const messageText = `${provider} 任务等待超时，插件未能在本地等待时间内确认最终结果。`;
    return `${messageText}${buildFailureRawSuffix(source, messageText)}`;
  }
  if (isGenericFailureMessage(source)) {
    const messageText = `${provider} 任务执行失败，平台未返回更具体原因。请检查提示词、输入图片和模型配置后重试。`;
    return `${messageText}${buildFailureRawSuffix(source, messageText)}`;
  }
  if (/[\u4e00-\u9fff]/.test(source)) return source;
  return `${provider} 任务执行失败：${source}`;
}

function normalizeStatusValue(value) {
  if (value == null) return "";
  if (typeof value === "number") {
    if (value < 0) return "-1";
    if (value === 0) return "0";
    if (value === 1) return "1";
    if (value === 2) return "2";
  }
  const text = String(value).trim();
  if (!text) return "";
  return text.toUpperCase().replace(/[\s-]+/g, "_");
}

function findStatusValue(value, depth = 0, seen = new Set()) {
  if (!value || depth > 7 || typeof value !== "object") return "";
  if (seen.has(value)) return "";
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      const status = findStatusValue(item, depth + 1, seen);
      if (status) return status;
    }
    return "";
  }

  const statusKeys = [
    "status",
    "state",
    "taskStatus",
    "task_status",
    "runStatus",
    "run_status",
    "jobStatus",
    "job_status",
    "nodeStatus",
    "node_status"
  ];
  for (const key of statusKeys) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    const normalized = normalizeStatusValue(value[key]);
    if (normalized) return normalized;
  }

  for (const key of ["data", "result", "results", "output", "outputs", "task", "job", "items", "list"]) {
    const status = findStatusValue(value[key], depth + 1, seen);
    if (status) return status;
  }

  return "";
}

function extractMessageText(value, depth = 0, seen = new Set()) {
  if (value == null || depth > 7) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value !== "object") return "";
  if (seen.has(value)) return "";
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      const text = extractMessageText(item, depth + 1, seen);
      if (text) return text;
    }
    return "";
  }

  for (const key of ["message", "msg", "error", "errors", "detail", "reason", "failureReason", "failure_reason", "errMsg", "errorMessage"]) {
    const item = value[key];
    if (typeof item === "string" && item.trim() && !isGenericSuccessMessage(item)) return item.trim();
    if (item && typeof item === "object") {
      const text = extractMessageText(item, depth + 1, seen);
      if (text) return text;
    }
  }

  for (const key of ["data", "result", "results", "output", "outputs", "task", "job", "items", "list"]) {
    const text = extractMessageText(value[key], depth + 1, seen);
    if (text) return text;
  }

  return "";
}

function collectFailureMessageTexts(value, depth = 0, seen = new Set(), output = []) {
  if (value == null || depth > 7) return output;
  if (typeof value === "string") {
    const text = compactFailureText(value);
    if (text && !isGenericSuccessMessage(text)) output.push(text);
    return output;
  }
  if (typeof value !== "object") return output;
  if (seen.has(value)) return output;
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) collectFailureMessageTexts(item, depth + 1, seen, output);
    return output;
  }

  for (const key of [
    "failureReason",
    "failure_reason",
    "failReason",
    "fail_reason",
    "reason",
    "detail",
    "errorMessage",
    "errMsg",
    "message",
    "msg",
    "error",
    "errors",
    "cause",
    "description",
    "response",
    "taskResponse",
    "task_response",
    "responseInfo",
    "response_info",
    "taskResponseInfo",
    "task_response_info",
    "callbackResponse",
    "callback_response",
    "apiResponse",
    "api_response",
    "outputResponse",
    "output_response"
  ]) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      collectFailureMessageTexts(value[key], depth + 1, seen, output);
    }
  }

  for (const key of ["data", "result", "results", "output", "outputs", "task", "job", "items", "list"]) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      collectFailureMessageTexts(value[key], depth + 1, seen, output);
    }
  }

  return output;
}

function extractBestFailureMessageText(value) {
  const messages = collectFailureMessageTexts(value)
    .map((item) => compactFailureText(item))
    .filter(Boolean);
  return messages.find((item) => !isGenericFailureMessage(item)) || messages[0] || "";
}

function getApiCode(value) {
  if (!value || typeof value !== "object") return null;
  const raw = value.code ?? value.statusCode ?? value.errorCode ?? value.errCode;
  if (raw === undefined || raw === null || raw === "") return null;
  const code = Number(raw);
  return Number.isFinite(code) ? code : null;
}

function isFailureMessage(message) {
  const text = String(message || "").trim().toLowerCase();
  if (!text) return false;
  if (/processing|pending|running|queue|wait|not finished|not completed|not ready|运行中|排队|处理中|等待中|未完成/i.test(text)) return false;
  return /(fail|failed|failure|error|exception|cancelled|canceled|rejected|insufficient|forbidden|unauthorized|policy|safety|moderation|sensitive|blocked|violation|余额不足|欠费|失败|错误|异常|取消|违规|拒绝|审核|内容安全|安全策略|内容政策|敏感)/i.test(text);
}

function isGenericSuccessMessage(message) {
  const text = String(message || "").trim().toLowerCase();
  return ["success", "succeed", "succeeded", "ok", "done", "complete", "completed", "请求成功", "成功"].includes(text);
}

function getFailureMessage(value, rawText = "") {
  const obj = value && typeof value === "object" ? value : {};
  const status = extractTaskStatus(obj);
  const message = extractBestFailureMessageText(obj) || extractMessageText(obj);
  const code = getApiCode(obj);
  const data = obj.data && typeof obj.data === "object" ? obj.data : null;
  const dataCode = getApiCode(data);
  const failedByCode = [code, dataCode].some((item) => item !== null && item !== 0 && item !== 200);
  if (isFailedStatus(status) || isFailureMessage(message) || (failedByCode && isFailureMessage(message || rawText))) {
    return normalizeCloudFailureMessage(message || rawText || (status ? `GRS 任务失败：${status}` : "GRS 任务失败"), {
      provider: "GRS",
      status
    });
  }
  const text = String(rawText || "");
  if (/insufficient|forbidden|unauthorized|policy|safety|moderation|sensitive|blocked|violation|余额不足|欠费|审核|内容安全|内容政策|敏感|违规/i.test(text)) {
    return normalizeCloudFailureMessage(text, { provider: "GRS", status });
  }
  return "";
}

function findImageUrls(value, depth = 0, trustedUrlField = false, results = [], seenUrls = new Set(), seenObjects = new Set()) {
  if (value == null || depth > 7) return results;
  if (typeof value === "string") {
    const text = value.trim();
    const matched =
      (trustedUrlField && /^https?:\/\/.+/i.test(text)) ||
      /^https?:\/\/.+\.(png|jpe?g|webp|gif)(?:[?#].*)?$/i.test(text) ||
      /^https?:\/\/.+\/file\//i.test(text) ||
      (/^https?:\/\/.+/i.test(text) && /(image|img|media|output|result|cdn|file)/i.test(text));
    if (matched) {
      if (!seenUrls.has(text)) {
        seenUrls.add(text);
        results.push(text);
      }
      return results;
    }
    const parsed = parseJsonSafe(text);
    if (parsed) findImageUrls(parsed, depth + 1, trustedUrlField, results, seenUrls, seenObjects);
    return results;
  }
  if (typeof value !== "object" || seenObjects.has(value)) return results;
  seenObjects.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      findImageUrls(item, depth + 1, trustedUrlField, results, seenUrls, seenObjects);
    }
    return results;
  }

  for (const key of [
    "url",
    "image",
    "imageUrl",
    "image_url",
    "output",
    "fileUrl",
    "file_url",
    "downloadUrl",
    "download_url",
    "mediaUrl",
    "media_url",
    "resultUrl",
    "result_url",
    "response",
    "taskResult"
  ]) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      findImageUrls(value[key], depth + 1, true, results, seenUrls, seenObjects);
    }
  }
  for (const key of ["results", "data", "result", "outputs", "output", "images", "files", "items", "media", "urls"]) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      findImageUrls(value[key], depth + 1, false, results, seenUrls, seenObjects);
    }
  }
  for (const key of Object.keys(value)) {
    findImageUrls(value[key], depth + 1, false, results, seenUrls, seenObjects);
  }
  return results;
}

function collectGrsOutputUrls(json, rawText = "", sseRows = []) {
  const seen = new Set();
  const urls = [];
  const addList = (list) => {
    for (const url of list) {
      if (url && !seen.has(url)) {
        seen.add(url);
        urls.push(url);
      }
    }
  };
  addList(findImageUrls(json || rawText));
  if (urls.length === 0 && Array.isArray(sseRows) && sseRows.length > 0) {
    sseRows.forEach((row) => addList(findImageUrls(row)));
  }
  return urls;
}

function buildGrsOutputs(outputUrls = []) {
  return outputUrls.map((url, idx) => ({
    index: idx + 1,
    outputUrl: url,
    dataUrl: "",
    filePath: ""
  }));
}

function extractGrsTaskId(value) {
  if (!value || typeof value !== "object") return "";
  const data = value.data;
  if (typeof data === "string" && data.trim() && !/^https?:\/\//i.test(data.trim())) {
    const parsedData = parseJsonSafe(data);
    if (parsedData) return extractGrsTaskId(parsedData);
    return data.trim();
  }
  const dataObj = data && typeof data === "object" ? data : null;
  const resultObj = value.result && typeof value.result === "object" ? value.result : null;
  const outputObj = value.output && typeof value.output === "object" ? value.output : null;
  const id = value.id || value.taskId || value.task_id || value.requestId || value.request_id || value.jobId || value.job_id ||
    (dataObj && (dataObj.id || dataObj.taskId || dataObj.task_id || dataObj.requestId || dataObj.request_id || dataObj.jobId || dataObj.job_id)) ||
    (resultObj && (resultObj.id || resultObj.taskId || resultObj.task_id || resultObj.requestId || resultObj.request_id || resultObj.jobId || resultObj.job_id)) ||
    (outputObj && (outputObj.id || outputObj.taskId || outputObj.task_id || outputObj.requestId || outputObj.request_id || outputObj.jobId || outputObj.job_id));
  return String(id || "").trim();
}

function extractTaskStatus(value) {
  return findStatusValue(value);
}

function isPendingStatus(status) {
  return ["0", "PENDING", "RUNNING", "PROCESSING", "QUEUED", "QUEUE", "WAITING", "IN_PROGRESS", "CREATED", "SUBMITTED"].includes(String(status || "").toUpperCase());
}

function isSucceededStatus(status) {
  return ["1", "SUCCESS", "SUCCEEDED", "SUCCEED", "COMPLETED", "COMPLETE", "DONE", "FINISHED"].includes(String(status || "").toUpperCase());
}

function isFailedStatus(status) {
  return ["-1", "2", "FAIL", "FAILED", "FAILURE", "ERROR", "EXCEPTION", "CANCELLED", "CANCELED", "REJECTED", "TIMEOUT", "TIMED_OUT"].includes(String(status || "").toUpperCase());
}

async function fetchJson(url, options = {}, timeoutMs = 30000, controller = null) {
  const effectiveTimeoutMs = Math.max(100, Number(timeoutMs) || 30000);
  const localController = typeof AbortController !== "undefined" ? new AbortController() : null;
  const abort = () => localController?.abort();
  if (controller?.signal.aborted) throw new Error("GRS request cancelled");
  controller?.signal.addEventListener("abort", abort, { once: true });
  let timedOut = false;
  const timer = localController
    ? setTimeout(() => {
        timedOut = true;
        abort();
      }, effectiveTimeoutMs)
    : null;
  try {
    const response = await fetch(url, {
      ...options,
      timeoutMs: effectiveTimeoutMs,
      signal: localController ? localController.signal : options.signal
    });
    const rawText = await response.text();
    const json = parseJsonSafe(rawText);
    if (!response.ok) throw new Error(`HTTP ${response.status} ${extractApiError(json, rawText)}`.trim());
    return { json, rawText };
  } catch (error) {
    if (controller?.signal.aborted) throw new Error("GRS request cancelled");
    if (timedOut) throw new Error("GRS HTTP request timed out");
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    controller?.signal.removeEventListener("abort", abort);
  }
}

function resolveAspectRatio(model, value) {
  const text = String(value || "").trim();
  const capabilities = getGrsImageModelCapabilities(model);
  if (capabilities.aspectRatios.includes(text)) return text;
  if (text && capabilities.allowCustomAspectRatio) return text;
  return capabilities.defaultAspectRatio;
}

export async function fetchThirdPartyGrsAccountStatus(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const config = payload.config && typeof payload.config === "object" ? payload.config : {};
  const apiKey = String(payload.apiKey || config.apiKey || "").trim();
  const apiUrl = resolveGrsApiUrl(payload);
  if (!apiKey) throw new Error("请先在第三方支持中配置 GRS API Key");

  const host = getGrsHost(apiUrl);
  const timeoutMs = Math.max(5000, Number(payload.timeoutMs) || 15000);
  const attempts = [
    {
      url: `${host}/client/openapi/getAPIKeyCredits`,
      options: {
        method: "POST",
        headers: { ...authHeaders(apiKey), Accept: "application/json" },
        body: JSON.stringify({ apiKey })
      }
    },
    {
      // Legacy GRS credits endpoint requires the apikey query parameter; Bearer header alone returns "apikey not found".
      url: `${host}/client/common/getCredits?apikey=${encodeURIComponent(apiKey)}`,
      options: {
        method: "GET",
        headers: { ...authHeaders(apiKey), Accept: "application/json" }
      }
    }
  ];

  let lastError = null;
  for (const attempt of attempts) {
    try {
      const { json, rawText } = await fetchJson(attempt.url, attempt.options, timeoutMs);
      const credits = findFiniteCreditValue(json && json.data != null ? json.data : json);
      if (credits !== null) {
        return {
          ok: true,
          provider: "grs",
          apiUrl,
          balance: credits,
          used: null,
          currency: "CREDITS",
          unit: "积分",
          balanceDisplay: formatGrsCredits(credits),
          secondaryLabel: "单位",
          secondaryDisplay: "积分",
          updatedAt: Date.now(),
          source: "grs-api-key-credits"
        };
      }
      lastError = new Error(extractApiError(json, rawText) || "GRS 未返回可识别的积分余额");
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error("GRS 未返回可识别的积分余额");
}

function resolveResolution(model, value) {
  const text = String(value || "").trim().toUpperCase();
  const capabilities = getGrsImageModelCapabilities(model);
  const matched = capabilities.resolutions.find((resolution) => resolution.toUpperCase() === text);
  return matched || capabilities.defaultResolution;
}

export function buildThirdPartyGrsImageRequest(payload, imageUrls = []) {
  const inputs = payload.inputs && typeof payload.inputs === "object" ? payload.inputs : {};
  const model = normalizeGrsOutboundModel(inputs.model || "gpt-image-2");
  const prompt = String(inputs.prompt || "").trim();
  const aspectRatio = resolveAspectRatio(model, inputs.aspectRatio);
  const resolution = resolveResolution(model, inputs.resolution);
  const adapter = String(payload.adapter || inputs.adapter || "grs-image-generate").trim();

  if (adapter === "grs-image-openai") {
    return {
      endpointPath: "/v1/images/generations",
      body: {
        model,
        prompt,
        image: imageUrls,
        size: aspectRatio || "1024x1024",
        response_format: "url"
      }
    };
  }

  if (isGrsNanoBananaModel(model)) {
    const capabilities = getGrsImageModelCapabilities(model);
    const body = {
      model,
      prompt,
      urls: imageUrls,
      aspectRatio,
      webHook: "-1",
      shutProgress: true
    };
    if (capabilities.supportsImageSize) {
      body.imageSize = /^(\d+k)$/i.test(resolution) ? resolution.toUpperCase() : capabilities.defaultResolution;
    }
    if (capabilities.supportsBackground) {
      const bg = String(inputs.background || "").trim().toLowerCase();
      if (bg === "opaque" || bg === "transparent") {
        body.background = bg;
      }
    }
    return {
      endpointPath: "/v1/draw/nano-banana",
      resultEndpointPath: "/v1/draw/result",
      resultMethod: "POST",
      body
    };
  }

  if (isGrsGptImageModel(model)) {
    const capabilities = getGrsImageModelCapabilities(model);
    const body = {
      model,
      prompt,
      urls: imageUrls,
      aspectRatio,
      webHook: "-1",
      shutProgress: true
    };
    if (capabilities.supportsImageSize) {
      body.imageSize = /^(\d+k)$/i.test(resolution) ? resolution.toUpperCase() : capabilities.defaultResolution;
    }
    return {
      endpointPath: "/v1/draw/completions",
      resultEndpointPath: "/v1/draw/result",
      resultMethod: "POST",
      body
    };
  }

  const body = {
    model,
    prompt,
    images: imageUrls,
    aspectRatio,
    replyType: "json"
  };
  if (isGrsNanoBananaModel(model)) body.imageSize = /^(\d+k)$/i.test(resolution) ? resolution.toUpperCase() : "1K";
  return { endpointPath: "/v1/api/generate", resultEndpointPath: "/v1/api/result", resultMethod: "GET", body };
}

function normalizeSubmitResult(json, rawText, apiUrl) {
  const failureMessage = getFailureMessage(json, rawText);
  if (failureMessage) throw new Error(failureMessage);

  const sseRows = parseSseJsonLines(rawText);
  const outputUrls = collectGrsOutputUrls(json, rawText, sseRows);
  const outputUrl = outputUrls[0] || "";
  const outputs = buildGrsOutputs(outputUrls);
  const taskId = extractGrsTaskId(json) || sseRows.map(extractGrsTaskId).find(Boolean) || "";
  const status = extractTaskStatus(json);
  if (outputUrl) {
    const localTaskId = taskId || `grs-immediate-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (grsImmediateResults.size >= 32) grsImmediateResults.delete(grsImmediateResults.keys().next().value);
    const generation = Symbol();
    const entry = {
      generation, taskId: localTaskId,
      status: "SUCCEEDED",
      outputUrl,
      outputUrls,
      outputs,
      raw: json || rawText,
      apiUrl
    };
    grsImmediateResults.set(localTaskId, entry);
    setTimeout(() => {
      if (grsImmediateResults.get(localTaskId)?.generation === generation) grsImmediateResults.delete(localTaskId);
    }, 15 * 60000)?.unref?.();
    return { ok: true, taskId: localTaskId, outputUrl, outputUrls, outputs, immediate: true, result: json };
  }
  if (taskId) return { ok: true, taskId, status: status || "RUNNING", result: json };
  const responsePreview = summarizeGrsPayload(json || sseRows[0] || rawText);
  throw new Error(`GRS 未返回可识别的任务 ID 或图片地址${responsePreview ? `：${responsePreview}` : ""}`);
}

export async function submitThirdPartyGrsTask(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const config = payload.config && typeof payload.config === "object" ? payload.config : {};
  const inputs = payload.inputs && typeof payload.inputs === "object" ? payload.inputs : {};
  const apiUrl = resolveGrsApiUrl(payload);
  const apiKey = String(config.apiKey || "").trim();
  const timeoutMs = getThirdPartyGenerationTimeoutMs(payload);

  if (!apiKey) throw new Error("请先在第三方支持中配置 GRS API Key");
  if (!String(inputs.prompt || "").trim()) throw new Error("请先填写提示词");
  if (!String(inputs.model || "").trim()) throw new Error("请先选择 GRS 生图模型");

  const imageValues = [inputs.mainImage, inputs.referenceImage].filter((item) => {
    if (!item || typeof item !== "object") return false;
    return Boolean(String(item.url || item.dataUrl || item.base64 || "").trim());
  });
  const imageUrls = [];
  for (const imageValue of imageValues) {
    imageUrls.push(await uploadImageToGrs(apiUrl, apiKey, imageValue));
  }

  const request = buildThirdPartyGrsImageRequest(payload, imageUrls);
  const endpoint = getEndpoint(apiUrl, request.endpointPath);
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const { json, rawText } = await fetchJson(
    endpoint,
    {
      method: "POST",
      headers: authHeaders(apiKey),
      body: JSON.stringify(request.body)
    },
    timeoutMs,
    controller
  );
  const result = normalizeSubmitResult(json, rawText, apiUrl);
  if (result.taskId && !result.immediate) {
    if (controller) grsTaskControllers.set(result.taskId, controller);
    grsTaskMeta.set(result.taskId, {
      apiUrl,
      resultEndpointPath: request.resultEndpointPath || "/v1/api/result",
      resultMethod: request.resultMethod || "GET"
    });
  }
  return result;
}

function buildPollResponse(taskId, json, rawText = "") {
  const failureMessage = getFailureMessage(json, rawText);
  const sseRows = parseSseJsonLines(rawText);
  const outputUrls = collectGrsOutputUrls(json, rawText, sseRows);
  const outputUrl = outputUrls[0] || "";
  const outputs = buildGrsOutputs(outputUrls);
  const status = extractTaskStatus(json) || sseRows.map(extractTaskStatus).find(Boolean) || "";
  const succeeded = isSucceededStatus(status);
  return {
    ok: Boolean(outputUrl && !failureMessage),
    taskId,
    status,
    outputUrl,
    outputUrls,
    outputs,
    failed: Boolean(failureMessage || isFailedStatus(status) || (succeeded && !outputUrl)),
    stillRunning: isPendingStatus(status) || (!outputUrl && !failureMessage && !succeeded),
    message: failureMessage || (succeeded && !outputUrl ? `GRS 任务已成功，但插件未识别到结果图字段：${summarizeGrsPayload(json || sseRows[0] || rawText)}` : ""),
    raw: json || null
  };
}

function summarizeGrsPayload(value) {
  if (value == null) return "";
  if (typeof value === "string") return value.trim().replace(/\s+/g, " ").slice(0, 300);
  if (typeof value !== "object") return String(value).slice(0, 300);
  const keys = Object.keys(value).slice(0, 12).join(",");
  const data = value.data && typeof value.data === "object" ? ` dataKeys=${Object.keys(value.data).slice(0, 12).join(",")}` : "";
  const output = value.output && typeof value.output === "object" ? ` outputKeys=${Object.keys(value.output).slice(0, 12).join(",")}` : "";
  return `keys=${keys}${data}${output}`.slice(0, 300);
}

function inferGrsTaskMeta(payload = {}) {
  const model = String(
    payload.model ||
    (payload.inputs && payload.inputs.model) ||
    (payload.config && payload.config.selectedModel) ||
    ""
  ).trim();
  if (model && (isGrsNanoBananaModel(model) || isGrsGptImageModel(model))) {
    return {
      resultEndpointPath: "/v1/draw/result",
      resultMethod: "POST"
    };
  }
  return {
    resultEndpointPath: "/v1/api/result",
    resultMethod: "GET"
  };
}

function resolveGrsTaskMeta(taskId, payload = {}) {
  const cached = grsTaskMeta.get(taskId);
  if (cached && cached.resultEndpointPath) return cached;
  return inferGrsTaskMeta(payload);
}

function isTransientGrsPollError(error) {
  if (!error) return false;
  if (error.name === "AbortError" || /cancelled/i.test(String(error.message || ""))) return false;
  const status = Number(error.status) || 0;
  if (status === 408 || status === 429 || (status >= 500 && status <= 599)) return true;
  if (status >= 400 && status < 500) return false;
  const msg = String(error.message || error || "");
  if (/HTTP\s+(408|429|5\d\d)\b/i.test(msg)) return true;
  if (/HTTP\s+4\d\d\b/i.test(msg)) return false;
  return /超时|timeout|timed out|network|fetch|socket|econn|reset|temporarily/i.test(msg);
}

async function fetchGrsTaskResult(apiUrl, apiKey, taskId, meta = {}, controller = null, timeoutMs = 30000) {
  const resultEndpointPath = String(meta.resultEndpointPath || "/v1/api/result");
  const resultMethod = String(meta.resultMethod || "GET").toUpperCase();
  if (resultMethod === "POST") {
    return fetchJson(
      getEndpoint(apiUrl, resultEndpointPath),
      {
        method: "POST",
        headers: authHeaders(apiKey),
        body: JSON.stringify({ id: taskId })
      },
      timeoutMs,
      controller
    );
  }
  return fetchJson(
    `${getGrsHost(apiUrl)}${resultEndpointPath}?id=${encodeURIComponent(taskId)}`,
    { method: "GET", headers: authHeaders(apiKey) },
    timeoutMs,
    controller
  );
}

export async function pollThirdPartyGrsTask(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const apiKey = String(payload.apiKey || (payload.config && payload.config.apiKey) || "").trim();
  const apiUrl = resolveGrsApiUrl(payload);
  const taskId = String(payload.taskId || "").trim();
  const settings = payload.settings && typeof payload.settings === "object" ? payload.settings : {};
  if (!apiKey) throw new Error("请先在第三方支持中配置 GRS API Key");
  if (!taskId) throw new Error("GRS taskId is missing");

  const immediate = grsImmediateResults.get(taskId);
  if (immediate) {
    return {
      ok: true,
      taskId,
      status: "SUCCEEDED",
      outputUrl: immediate.outputUrl,
      outputUrls: immediate.outputUrls || (immediate.outputUrl ? [immediate.outputUrl] : []),
      outputs: immediate.outputs || (immediate.outputUrl ? buildGrsOutputs([immediate.outputUrl]) : []),
      result: immediate.raw
    };
  }

  const pollIntervalMs = Math.max(1, Number(settings.pollInterval) || 2) * 1000;
  const timeoutMs = getThirdPartyGenerationTimeoutMs(payload);
  const startedAt = Date.now();
  const controller = grsTaskControllers.get(taskId) || (typeof AbortController !== "undefined" ? new AbortController() : null);
  if (controller) grsTaskControllers.set(taskId, controller);
  const taskMeta = resolveGrsTaskMeta(taskId, payload);
  const maxTransientErrors = 5;
  let consecutiveTransientErrors = 0;
  let lastResult = null;

  try {
    while (Date.now() - startedAt < timeoutMs) {
      if (controller && controller.signal.aborted) throw new Error("GRS task polling cancelled");
      const requestTimeoutMs = Math.min(30000, timeoutMs - (Date.now() - startedAt));
      try {
        const { json, rawText } = await fetchGrsTaskResult(apiUrl, apiKey, taskId, taskMeta, controller, Math.max(100, requestTimeoutMs));
        consecutiveTransientErrors = 0;
        lastResult = buildPollResponse(taskId, json, rawText);
        if (lastResult.outputUrl) return { ...lastResult, ok: true, result: json };
        if (lastResult.failed) return { ...lastResult, ok: false, result: json };
      } catch (error) {
        if ((controller && controller.signal.aborted) || !isTransientGrsPollError(error)) throw error;
        consecutiveTransientErrors += 1;
        if (consecutiveTransientErrors > maxTransientErrors) throw error;
      }
      await sleep(pollIntervalMs);
    }
    return {
      ok: false,
      taskId,
      timedOut: true,
      status: lastResult && lastResult.status ? lastResult.status : "TIMEOUT",
      stillRunning: !lastResult || lastResult.stillRunning,
      failed: Boolean(lastResult && lastResult.failed),
      outputUrl: "",
      message: lastResult && lastResult.message ? lastResult.message : "GRS 任务等待超时",
      result: lastResult && lastResult.raw ? lastResult.raw : null
    };
  } finally {
    grsTaskControllers.delete(taskId);
    if (lastResult && (lastResult.outputUrl || lastResult.failed)) grsTaskMeta.delete(taskId);
  }
}

export async function fetchThirdPartyGrsTaskStatus(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const apiKey = String(payload.apiKey || (payload.config && payload.config.apiKey) || "").trim();
  const apiUrl = resolveGrsApiUrl(payload);
  const taskId = String(payload.taskId || "").trim();
  if (!apiKey) throw new Error("请先在第三方支持中配置 GRS API Key");
  if (!taskId) throw new Error("GRS taskId is missing");

  const immediate = grsImmediateResults.get(taskId);
  if (immediate) {
    return {
      ok: true,
      taskId,
      status: "SUCCEEDED",
      outputUrl: immediate.outputUrl,
      outputUrls: immediate.outputUrls || (immediate.outputUrl ? [immediate.outputUrl] : []),
      outputs: immediate.outputs || (immediate.outputUrl ? buildGrsOutputs([immediate.outputUrl]) : []),
      raw: immediate.raw
    };
  }

  const { json, rawText } = await fetchGrsTaskResult(
    apiUrl,
    apiKey,
    taskId,
    resolveGrsTaskMeta(taskId, payload),
    null,
    Math.max(5000, Number(payload.timeoutMs) || 30000)
  );
  return buildPollResponse(taskId, json, rawText);
}

export async function cancelThirdPartyGrsTask(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const taskId = String(payload.taskId || "").trim();
  if (!taskId) throw new Error("GRS taskId is missing");
  const controller = grsTaskControllers.get(taskId);
  if (controller && typeof controller.abort === "function") {
    try {
      controller.abort();
    } catch (_) {}
  }
  grsTaskControllers.delete(taskId);
  grsTaskMeta.delete(taskId);
  return { ok: true, taskId };
}

const GRS_MODEL_LIST_PATHS = Object.freeze([
  "/client/serverGrsai/getModelListV2",
  "/client/serverGrsai/getModelList"
]);

function getGrsModelListRows(json) {
  const candidates = [
    json && json.data && Array.isArray(json.data.list) ? json.data.list : null,
    json && json.data && Array.isArray(json.data.models) ? json.data.models : null,
    json && json.data && Array.isArray(json.data.records) ? json.data.records : null,
    json && Array.isArray(json.list) ? json.list : null,
    json && Array.isArray(json.models) ? json.models : null,
    json && Array.isArray(json.data) ? json.data : null
  ];
  return candidates.find((value) => Array.isArray(value)) || [];
}

const GRS_IMAGE_MODEL_HINT_PATTERN = /(?:image|banana|midjourney|flux|seedream|imagen|dall-?e|ideogram|recraft|kolors|qwen-image|z-image|gpt-image|生图|绘图|画图)/i;
const GRS_CHAT_MODEL_HINT_PATTERN = /(?:gpt-|gemini-|claude-|deepseek|qwen|llama|mistral|grok|o1|o3|o4|chat|text)/i;

function normalizeGrsModelListItem(value) {
  if (!value || typeof value !== "object") return null;
  if (value.closeModel === true || value.close_model === true) return null;
  const id = normalizeGrsOutboundModel(value.name || value.model || value.id);
  if (!id) return null;
  const type = String(value.type || "").trim().toLowerCase();
  const hasCostType = value.costType !== undefined && value.costType !== null && value.costType !== ""
    || value.cost_type !== undefined && value.cost_type !== null && value.cost_type !== "";
  const costType = hasCostType ? Number(value.costType ?? value.cost_type) : Number.NaN;
  const description = String(value.desc || value.description || "").trim();
  const marker = `${id} ${description}`.toLowerCase();
  const isImageType = ["image", "img", "draw", "image-generation", "picture"].includes(type);
  const isTextType = ["text", "chat", "llm", "completion"].includes(type);
  const isVideoType = ["video", "vid"].includes(type);
  const isVideo = isVideoType || (!isImageType && !isTextType && /(?:video|veo|sora|kling|seedance|minimax|hailuo)/i.test(marker));
  const isImageHint = GRS_IMAGE_MODEL_HINT_PATTERN.test(id);
  const isTextHint = !isImageHint && GRS_CHAT_MODEL_HINT_PATTERN.test(id);
  const kind = isImageType
    ? "image"
    : isTextType
      ? "chat"
      : isVideo
        ? "video"
        : costType === 1
          ? "chat"
          : isImageHint
            ? "image"
            : costType === 0
              ? "image"
              : isTextHint
                ? "chat"
                : "";
  return {
    id,
    kind,
    displayName: String(value.name || value.model || value.id || id).trim(),
    description,
    maintenance: String(value.maintenance || "").trim(),
    raw: value
  };
}

function classifyGrsModelList(rows) {
  const details = [];
  const seen = new Set();
  rows.forEach((item) => {
    const normalized = normalizeGrsModelListItem(item);
    if (!normalized || !normalized.kind || seen.has(normalized.id)) return;
    seen.add(normalized.id);
    details.push(normalized);
  });
  const imageModels = details.filter((item) => item.kind === "image").map((item) => item.id);
  const chatModels = details.filter((item) => item.kind === "chat").map((item) => item.id);
  return {
    models: [...imageModels, ...chatModels],
    imageModels,
    chatModels,
    details
  };
}

export async function listThirdPartyGrsModels(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const kind = String(payload.kind || "image").trim().toLowerCase();
  const fallbackImageModels = [...DEFAULT_GRS_IMAGE_MODELS];
  const fallbackChatModels = [...DEFAULT_GRS_CHAT_MODELS];
  const selectModels = (imageModels, chatModels) => kind === "chat"
    ? [...chatModels]
    : kind === "all" || kind === "both"
      ? [...imageModels, ...chatModels]
      : [...imageModels];
  const config = payload.config && typeof payload.config === "object" ? payload.config : {};
  const apiKey = String(payload.apiKey || config.apiKey || "").trim();
  if (!apiKey) {
    return {
      ok: true,
      models: selectModels(fallbackImageModels, fallbackChatModels),
      imageModels: fallbackImageModels,
      chatModels: fallbackChatModels,
      source: "builtin"
    };
  }

  const apiUrl = resolveGrsApiUrl(payload);
  const timeoutMs = Math.max(5000, Number(payload.timeoutMs) || 30000);
  let lastError = null;
  for (const path of GRS_MODEL_LIST_PATHS) {
    try {
      const endpoint = `${getGrsHost(apiUrl)}${path}`;
      const { json, rawText } = await fetchJson(
        endpoint,
        {
          method: "POST",
          headers: { ...authHeaders(apiKey), Accept: "application/json" },
          body: "{}"
        },
        timeoutMs
      );
      const rows = getGrsModelListRows(json);
      const classified = classifyGrsModelList(rows);
      const selectedModels = selectModels(classified.imageModels, classified.chatModels);
      if (!selectedModels.length) {
        throw new Error(extractApiError(json, rawText) || "GRS 模型列表为空");
      }
      return {
        ok: true,
        ...classified,
        models: selectedModels,
        source: "grs-api",
        endpoint
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("GRS 未返回可用模型列表");
}

function extractChatText(json, rawText = "") {
  if (!json || typeof json !== "object") return String(rawText || "").trim();
  const choices = Array.isArray(json.choices) ? json.choices : [];
  for (const choice of choices) {
    const message = choice && choice.message;
    const content = message && message.content;
    if (typeof content === "string" && content.trim()) return content.trim();
    if (Array.isArray(content)) {
      const text = content.map((item) => item && (item.text || item.content || item.value)).filter(Boolean).join("\n").trim();
      if (text) return text;
    }
  }
  return String(json.text || json.output_text || (json.data && json.data.text) || "").trim();
}

export async function runThirdPartyGrsPromptOptimize(args = []) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const config = payload.config && typeof payload.config === "object" ? payload.config : {};
  const apiUrl = resolveGrsApiUrl(payload);
  const apiKey = String(config.apiKey || "").trim();
  const model = normalizeGrsOutboundModel(config.chatModel || DEFAULT_GRS_CHAT_MODELS[0]);
  const prompt = String(payload.prompt || "").trim();
  if (!apiKey) throw new Error("请先在第三方支持中配置 GRS API Key");
  if (!prompt) throw new Error("请先填写要优化的提示词");

  const systemPrompt = payload.purpose === "lightingChat"
    ? "你是摄影布光助手。依据灯光参数和会话回答最新问题。若用户要求改写布光方案，请输出可直接用于图生图的完整提示词。"
    : "你是专业图像生成提示词优化助手。请保留用户意图，补充画面主体、构图、质感、光影、镜头与风格细节。只输出优化后的提示词，不解释。";
  const { json, rawText } = await fetchJson(
    getEndpoint(apiUrl, "/v1/chat/completions"),
    {
      method: "POST",
      headers: authHeaders(apiKey),
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: prompt }
        ]
      })
    },
    Math.max(30000, Number(payload.timeout || 180) * 1000)
  );
  const text = extractChatText(json, rawText);
  if (!text) throw new Error("GRS 文本模型未返回可用提示词");
  return { ok: true, text, model, raw: json };
}
