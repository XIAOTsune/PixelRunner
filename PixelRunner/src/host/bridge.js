import { packCapture } from "../shared/capture-transfer.js";
import { getRunningHubSafeError } from "../shared/runninghub-error-hints.js";
import { pickLocaleText } from "../shared/i18n.js";

const RUNNINGHUB_DISCOVERY_METHODS = new Set([
  "runninghub.listCreatorApps",
  "runninghub.searchAiApps",
  "runninghub.inspectWebapp"
]);

const RUNNINGHUB_PARSE_METHODS = new Set([
  "runninghub.parseApp",
  "runninghub.fetchAppPreview"
]);

function getSafeDiscoveryMessage(code) {
  switch (String(code || "").toUpperCase()) {
    case "BLOCKED":
      return pickLocaleText("RunningHub 触发了访问验证，请改为浏览器打开查看。", "RunningHub triggered verification. Open it in your browser instead.");
    case "AUTH_REQUIRED":
      return pickLocaleText("该列表接口当前需要网页登录态或暂不可访问，请改为浏览器打开查看。", "This list endpoint requires web login or is currently unavailable. Open it in your browser.");
    case "CONFIG":
      return pickLocaleText("尚未配置当前区域的创作者主页 ID。", "Creator profile ID is not configured for this region.");
    case "INVALID":
      return pickLocaleText("缺少有效的 RunningHub 应用 ID。", "Missing a valid RunningHub App ID.");
    default:
      return pickLocaleText("连接 RunningHub 获取应用列表失败，请检查网络后重试。", "Failed to load apps from RunningHub. Check your network and try again.");
  }
}

export function getById(id) {
  return document.getElementById(id);
}

export function registerListener(target, type, listener) {
  if (!target || typeof target.addEventListener !== "function") {
    return () => {};
  }

  target.addEventListener(type, listener);
  return () => {
    try {
      target.removeEventListener(type, listener);
    } catch (_) {
      // Ignore listener cleanup failures in the thin host shell.
    }
  };
}

export function setHostStatus(message, level = "info") {
  const statusEl = getById("hostStatus");
  if (!statusEl) return;

  statusEl.textContent = String(message || "");
  statusEl.classList.remove("is-info", "is-success", "is-warning");
  statusEl.classList.add(`is-${level}`);
}

/**
 * @param {import("../shared/contracts.js").BridgeRequest} message
 * @param {unknown} result
 * @returns {import("../shared/contracts.js").BridgeResponse}
 */
export function createBridgeResponse(message, result, error) {
  const method = String(message?.method || "");
  if (error && method.startsWith("runninghub.")) {
    const httpStatus = Number(error.httpStatus || error.status);
    if (RUNNINGHUB_DISCOVERY_METHODS.has(method)) {
      const code = String(error.code || "NETWORK");
      const safeMessage = getSafeDiscoveryMessage(code);
      error = { message: safeMessage, errorCode: code, errorMessage: safeMessage, httpStatus };
    } else if (RUNNINGHUB_PARSE_METHODS.has(method)) {
      const rawMsg = String(error.message || "");
      const hasSpecificCode = error.errorCode != null || (Number.isInteger(httpStatus) && httpStatus >= 400);
      const isLocalValidation = /请先输入有效的应用 ID|请先在设置页保存 RunningHub API Key/.test(rawMsg);
      if (isLocalValidation) {
        error = { message: rawMsg, errorCode: error.errorCode ?? null, errorMessage: rawMsg, httpStatus };
      } else if (hasSpecificCode) {
        const safe = getRunningHubSafeError(rawMsg, error.errorCode, httpStatus);
        error = { message: safe.message, errorCode: safe.errorCode, errorMessage: safe.message, httpStatus };
      } else {
        const safeMessage = pickLocaleText(
          "无法解析该应用的输入参数，请检查应用 ID、服务区域和 API Key 后重试。",
          "Could not parse this app's inputs. Check the App ID, region, and API Key, then retry."
        );
        error = { message: safeMessage, errorCode: error.code || "PARSE_APP_FAILED", errorMessage: safeMessage, httpStatus };
      }
    } else {
      const safe = getRunningHubSafeError(error.message, error.errorCode, httpStatus);
      error = { message: safe.message, errorCode: safe.errorCode, errorMessage: safe.message, httpStatus };
    }
  }
  return {
    id: message && message.id,
    result: error ? null : packCapture(message, result),
    error: error
      ? {
          message: String(error && error.message ? error.message : error || "Unknown bridge error"),
          errorCode: error && error.errorCode != null ? error.errorCode : null,
          ...(Number.isInteger(error.httpStatus) && error.httpStatus >= 400 && error.httpStatus < 600
            ? { httpStatus: error.httpStatus } : {}),
          errorMessage: error && error.errorMessage != null ? String(error.errorMessage) : "",
          raw: error && error.raw != null ? error.raw : null
        }
      : null
  };
}
