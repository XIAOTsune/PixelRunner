import { isEnglish, pickLocaleText, t } from "./i18n.js";

const RUNNINGHUB_ERROR_KEYS = Object.freeze({
  "301": ["errors.runninghub.paramsInvalid", "请求参数缺失或格式不正确，请检查必填项和参数格式。", "Missing or invalid request parameters. Please check required fields and formatting."],
  PARAMS_INVALID: ["errors.runninghub.paramsInvalid", "请求参数缺失或格式不正确，请检查必填项和参数格式。", "Missing or invalid request parameters. Please check required fields and formatting."],
  "380": ["errors.runninghub.appNotFound", "工作流或 AI 应用不存在，请检查应用 ID 或重新解析应用。", "Workflow or AI App not found. Check the App ID or re-parse the app."],
  "901": ["errors.runninghub.appNotFound", "工作流或 AI 应用不存在，请检查应用 ID 或重新解析应用。", "Workflow or AI App not found. Check the App ID or re-parse the app."],
  WORKFLOW_NOT_EXISTS: ["errors.runninghub.appNotFound", "工作流或 AI 应用不存在，请检查应用 ID 或重新解析应用。", "Workflow or AI App not found. Check the App ID or re-parse the app."],
  WEBAPP_NOT_EXISTS: ["errors.runninghub.appNotFound", "工作流或 AI 应用不存在，请检查应用 ID 或重新解析应用。", "Workflow or AI App not found. Check the App ID or re-parse the app."],
  "415": ["errors.runninghub.queueFull", "云端资源或并发队列已满，请等待后再运行；不要连续重复提交。", "Cloud queue or concurrency is full. Please wait before submitting again."],
  "421": ["errors.runninghub.queueFull", "云端资源或并发队列已满，请等待后再运行；不要连续重复提交。", "Cloud queue or concurrency is full. Please wait before submitting again."],
  TASK_INSTANCE_MAXED: ["errors.runninghub.queueFull", "云端资源或并发队列已满，请等待后再运行；不要连续重复提交。", "Cloud queue or concurrency is full. Please wait before submitting again."],
  TASK_QUEUE_MAXED: ["errors.runninghub.queueFull", "云端资源或并发队列已满，请等待后再运行；不要连续重复提交。", "Cloud queue or concurrency is full. Please wait before submitting again."],
  "416": ["errors.runninghub.walletEmpty", "RunningHub 账户可用余额或积分不足，请到对应区域控制台核对。", "Insufficient RunningHub balance or credits. Check your regional console."],
  TASK_CREATE_FAILED_BY_NOT_ENOUGH_WALLET: ["errors.runninghub.walletEmpty", "RunningHub 账户可用余额或积分不足，请到对应区域控制台核对。", "Insufficient RunningHub balance or credits. Check your regional console."],
  "433": ["errors.runninghub.invalidNode", "工作流输入或节点参数不匹配，请重新解析应用，并检查节点 ID 和输入字段。", "Workflow inputs or node parameters do not match. Re-parse the app and verify fields."],
  "803": ["errors.runninghub.invalidNode", "工作流输入或节点参数不匹配，请重新解析应用，并检查节点 ID 和输入字段。", "Workflow inputs or node parameters do not match. Re-parse the app and verify fields."],
  VALIDATE_PROMPT_FAILED: ["errors.runninghub.invalidNode", "工作流输入或节点参数不匹配，请重新解析应用，并检查节点 ID 和输入字段。", "Workflow inputs or node parameters do not match. Re-parse the app and verify fields."],
  APIKEY_INVALID_NODE_INFO: ["errors.runninghub.invalidNode", "工作流输入或节点参数不匹配，请重新解析应用，并检查节点 ID 和输入字段。", "Workflow inputs or node parameters do not match. Re-parse the app and verify fields."],
  "435": ["errors.runninghub.noPlusPermission", "当前账号没有所选 Plus/Ultra 实例权限，请改用默认模式或检查权益。", "Your account lacks access to Plus/Ultra instances. Use default mode or check your plan."],
  TASK_USER_EXCLAPI_INSTANCE_NOT_FOUND: ["errors.runninghub.noPlusPermission", "当前账号没有所选 Plus/Ultra 实例权限，请改用默认模式或检查权益。", "Your account lacks access to Plus/Ultra instances. Use default mode or check your plan."],
  "436": ["errors.runninghub.exclusiveExpired", "专属资源会员或服务可能已过期，请检查 RunningHub 权益。", "Exclusive resource plan may have expired. Please check your RunningHub subscription."],
  TASK_USER_EXCLAPI_REQUIRED: ["errors.runninghub.exclusiveExpired", "专属资源会员或服务可能已过期，请检查 RunningHub 权益。", "Exclusive resource plan may have expired. Please check your RunningHub subscription."],
  "801": ["errors.runninghub.unsupportedFree", "当前账号或 API Key 类型不支持 API 调用，请核对账号等级和 Key 类型。", "Current account or API Key tier does not support API calls."],
  APIKEY_UNSUPPORTED_FREE_USER: ["errors.runninghub.unsupportedFree", "当前账号或 API Key 类型不支持 API 调用，请核对账号等级和 Key 类型。", "Current account or API Key tier does not support API calls."],
  "802": ["errors.runninghub.invalidApiKey", "API Key 无效或权限不匹配，请检查区域和 Key 类型。", "Invalid API Key or mismatched permissions. Check your region and key type."],
  "811": ["errors.runninghub.invalidApiKey", "API Key 无效或权限不匹配，请检查区域和 Key 类型。", "Invalid API Key or mismatched permissions. Check your region and key type."],
  "332": ["errors.runninghub.userNotFound", "RunningHub API Key 对应的账号不存在，请检查 Key 和服务区域。", "No RunningHub account found for this API Key. Verify your key and service region."],
  USER_DOES_NOT_EXIST: ["errors.runninghub.userNotFound", "RunningHub API Key 对应的账号不存在，请检查 Key 和服务区域。", "No RunningHub account found for this API Key. Verify your key and service region."],
  "806": ["errors.runninghub.userNotFound", "RunningHub API Key 对应的账号不存在，请检查 Key 和服务区域。", "No RunningHub account found for this API Key. Verify your key and service region."],
  APIKEY_USER_NOT_FOUND: ["errors.runninghub.userNotFound", "RunningHub API Key 对应的账号不存在，请检查 Key 和服务区域。", "No RunningHub account found for this API Key. Verify your key and service region."],
  APIKEY_UNAUTHORIZED: ["errors.runninghub.invalidApiKey", "API Key 无效或权限不匹配，请检查区域和 Key 类型。", "Invalid API Key or mismatched permissions. Check your region and key type."],
  CORPAPIKEY_INVALID: ["errors.runninghub.invalidApiKey", "API Key 无效或权限不匹配，请检查区域和 Key 类型。", "Invalid API Key or mismatched permissions. Check your region and key type."],
  "804": ["errors.runninghub.taskRunning", "任务仍在运行，请继续跟踪现有任务，不要重新提交。", "Task is still running. Keep tracking the existing task instead of resubmitting."],
  APIKEY_TASK_IS_RUNNING: ["errors.runninghub.taskRunning", "任务仍在运行，请继续跟踪现有任务，不要重新提交。", "Task is still running. Keep tracking the existing task instead of resubmitting."],
  "813": ["errors.runninghub.taskQueued", "任务仍在排队，请继续跟踪现有任务，不要重新提交。", "Task is still queued. Keep tracking the existing task instead of resubmitting."],
  APIKEY_TASK_IS_QUEUED: ["errors.runninghub.taskQueued", "任务仍在排队，请继续跟踪现有任务，不要重新提交。", "Task is still queued. Keep tracking the existing task instead of resubmitting."],
  "805": ["errors.runninghub.taskStatusError", "RunningHub 未能确认任务的最终状态。请保留任务 ID，在平台任务详情中检查失败节点、内容审核提示或渠道状态。", "RunningHub could not confirm the final task status. Keep the Task ID and inspect details on the platform."],
  "807": ["errors.runninghub.taskNotFoundShort", "云端任务记录不存在，请保留任务 ID 并查看平台原始详情。", "Cloud task record not found. Keep the Task ID and inspect platform details."],
  APIKEY_TASK_STATUS_ERROR: ["errors.runninghub.taskStatusError", "RunningHub 未能确认任务的最终状态。请保留任务 ID，在平台任务详情中检查失败节点、内容审核提示或渠道状态。", "RunningHub could not confirm the final task status. Keep the Task ID and inspect details on the platform."],
  APIKEY_TASK_NOT_FOUND: ["errors.runninghub.taskNotFound", "RunningHub 未找到该任务记录，请保留任务 ID 并确认登录区域和任务所属账号。", "Task not found on RunningHub. Keep the Task ID and verify the region and account."],
  "808": ["errors.runninghub.uploadFailed", "图片上传失败，请检查网络后重试。", "Image upload failed. Check your network and try again."],
  "809": ["errors.runninghub.fileTooLarge", "图片文件超过平台限制，请压缩图片后重试。", "Image exceeds platform size limits. Compress the image and try again."],
  APIKEY_UPLOAD_FAILED: ["errors.runninghub.uploadFailed", "图片上传失败，请检查网络后重试。", "Image upload failed. Check your network and try again."],
  APIKEY_FILE_SIZE_EXCEEDED: ["errors.runninghub.fileTooLarge", "图片文件超过平台限制，请压缩图片后重试。", "Image exceeds platform size limits. Compress the image and try again."],
  "810": ["errors.runninghub.workflowNotSaved", "请先在 RunningHub 保存应用或工作流，并按平台要求手动运行一次。", "Save the workflow/app on RunningHub and run it once manually first."],
  WORKFLOW_NOT_SAVED_OR_NOT_RUNNING: ["errors.runninghub.workflowNotSaved", "请先在 RunningHub 保存应用或工作流，并按平台要求手动运行一次。", "Save the workflow/app on RunningHub and run it once manually first."],
  "812": ["errors.runninghub.corpInsufficientFunds", "企业账户余额不足，请联系团队管理员充值或分配额度。", "Insufficient organization balance. Contact your team admin to top up."],
  CORPAPIKEY_INSUFFICIENT_FUNDS: ["errors.runninghub.corpInsufficientFunds", "企业账户余额不足，请联系团队管理员充值或分配额度。", "Insufficient organization balance. Contact your team admin to top up."]
});

function resolveHintEntry(entry) {
  if (!entry) return "";
  const [key, zh, en] = entry;
  return t(key, undefined, isEnglish() ? en : zh);
}

export function getRunningHubErrorHint(errorCode) {
  const code = String(errorCode == null ? "" : errorCode).trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(RUNNINGHUB_ERROR_KEYS, code)
    ? resolveHintEntry(RUNNINGHUB_ERROR_KEYS[code])
    : "";
}

export function isRunningHubPendingErrorCode(errorCode) {
  return ["804", "813", "APIKEY_TASK_IS_RUNNING", "APIKEY_TASK_IS_QUEUED"].includes(
    String(errorCode == null ? "" : errorCode).trim().toUpperCase()
  );
}

export function normalizeRunningHubErrorCode(value) {
  const text = String(value ?? "").trim().toUpperCase();
  if (/^\d{1,6}$/.test(text)) return Number(text);
  return Object.prototype.hasOwnProperty.call(RUNNINGHUB_ERROR_KEYS, text) ? text : null;
}

// Diagnose raw messages in memory; never echo any part of platform text.
export const NATIVE_CLOUD_ERROR_MESSAGES = Object.freeze({
  helperUnavailable: "像素起子联网助手无法启动，请检查安装文件和系统是否允许它运行。",
  helperConnect: "像素起子联网助手也无法连接服务，请检查服务地址、系统代理和网络放行规则。",
  responseUnknown: "请求可能已送达，暂未确认结果。若为生成请求，请先在云端核对任务记录再重试。",
  responseInterrupted: "网络响应中断，尚未收到完整结果。"
});

const NATIVE_CLOUD_ERROR_EN = Object.freeze({
  helperUnavailable: "PixelRunner Network Helper could not start. Check installation files and system permissions.",
  helperConnect: "PixelRunner Network Helper could not reach the server. Check URL, proxy, and firewall settings.",
  responseUnknown: "Request may have reached the server, but the response was not confirmed. Check cloud history before retrying.",
  responseInterrupted: "Network response was interrupted before completion."
});

export function getNativeCloudErrorHint(message) {
  const text = typeof message === "string" ? message : "";
  for (const key of Object.keys(NATIVE_CLOUD_ERROR_MESSAGES)) {
    const zh = NATIVE_CLOUD_ERROR_MESSAGES[key];
    const en = NATIVE_CLOUD_ERROR_EN[key];
    if (text.includes(zh) || text.includes(en)) {
      return t(`errors.nativeCloud.${key}`, undefined, isEnglish() ? en : zh);
    }
  }
  return "";
}

export function getRunningHubSafeError(message, errorCode = null, httpStatus = 0) {
  const code = normalizeRunningHubErrorCode(errorCode);
  const raw = typeof message === "string" ? message : "";
  const networkHint = getNativeCloudErrorHint(raw);
  if (networkHint) return { errorCode: code, message: networkHint };
  let diagnostic = "";
  if (/content.?policy|safety|moderation|sensitive|nsfw|审核|内容安全|敏感|违规|不合规|违禁/i.test(raw)) {
    diagnostic = t(
      "errors.runninghub.contentPolicy",
      undefined,
      pickLocaleText(
        "任务未通过 RunningHub 内容审核或安全检测，请调整提示词或输入图片后重试。",
        "Task was rejected by RunningHub safety moderation. Adjust your prompt or input image."
      )
    );
  } else if (/missing (?:required )?nodes?|(?:missing|required) node|node (?:not found|missing|invalid|error|failed|does not exist)|node_errors|节点.{0,10}(?:缺失|不存在|错误|异常|失败)|(?:缺失|找不到|不存在).{0,10}节点|节点报错|缺少节点/i.test(raw)) {
    diagnostic = t(
      "errors.runninghub.missingNode",
      undefined,
      pickLocaleText(
        "工作流包含缺失或异常节点，请在 RunningHub 打开工作流，修复报错节点后重新运行。",
        "Workflow has missing or broken nodes. Fix the workflow on RunningHub and try again."
      )
    );
  } else if (/channel.{0,16}(?:not found|missing|invalid|unavailable|disabled|error|failed|does not exist)|(?:not found|invalid|unavailable|disabled).{0,16}channel|渠道.{0,8}(?:错误|异常|不存在|不可用|未配置)|通道.{0,8}(?:错误|异常|不存在|不可用|未配置)|频道.{0,8}(?:错误|异常|不存在|不可用|未配置)/i.test(raw)) {
    diagnostic = t(
      "errors.runninghub.channelUnavailable",
      undefined,
      pickLocaleText(
        "RunningHub 当前渠道或模型服务不可用或配置错误，请检查应用所用渠道后重试。",
        "Current RunningHub model channel is unavailable or misconfigured."
      )
    );
  }
  if (!diagnostic) diagnostic = getRunningHubErrorHint(code);
  if (!diagnostic) {
    if (/insufficient|not enough|balance|quota|余额不足|欠费|额度不足/i.test(raw)) {
      diagnostic = t(
        "errors.runninghub.insufficientBalance",
        undefined,
        pickLocaleText(
          "RunningHub 账户余额或额度不足，请充值或检查额度后重试。",
          "Insufficient RunningHub balance or quota. Please top up and try again."
        )
      );
    } else if (httpStatus === 401 || /api.?key|unauthorized|forbidden|invalid token|鉴权|认证/i.test(raw)) {
      diagnostic = t(
        "errors.runninghub.authFailed",
        undefined,
        pickLocaleText(
          "RunningHub 鉴权失败，请检查 API Key、账号权限和区域设置。",
          "RunningHub authentication failed. Check API Key, permissions, and region."
        )
      );
    } else if (httpStatus === 403) {
      diagnostic = t(
        "errors.runninghub.forbidden",
        undefined,
        pickLocaleText(
          "RunningHub 拒绝了本次请求，请检查账号或应用权限。",
          "Request denied by RunningHub. Check your account or app permissions."
        )
      );
    } else if (httpStatus === 429) {
      diagnostic = t(
        "errors.runninghub.rateLimited",
        undefined,
        pickLocaleText(
          "RunningHub 请求过于频繁，请稍后再试。",
          "Too many requests to RunningHub. Please try again shortly."
        )
      );
    } else if (httpStatus >= 500) {
      diagnostic = t(
        "errors.runninghub.serverError",
        undefined,
        pickLocaleText(
          "RunningHub 云端服务暂时异常，请稍后重试。",
          "RunningHub service is temporarily unavailable. Please try again later."
        )
      );
    } else if (/timeout|timed out|超时/i.test(raw)) {
      diagnostic = t(
        "errors.runninghub.timeout",
        undefined,
        pickLocaleText(
          "RunningHub 任务等待超时，尚未确认最终结果，请继续追踪现有任务。",
          "RunningHub polling timed out before completion. Continue tracking the existing task."
        )
      );
    } else if (/^任务已取消[。.]?$|^Task polling cancelled$|^Task cancelled\.?$|^cancelled$|^canceled$/i.test(raw)) {
      diagnostic = t(
        "errors.runninghub.cancelled",
        undefined,
        pickLocaleText("任务已取消。", "Task cancelled.")
      );
    } else if (/工作流返回的 ZIP 压缩包已加密/i.test(raw)) {
      diagnostic = t(
        "errors.runninghub.zipEncrypted",
        undefined,
        pickLocaleText(
          "工作流返回的 ZIP 压缩包已加密，插件无法自动解压，请到平台任务详情下载后手动解压。",
          "The workflow returned an encrypted ZIP archive. Download and extract it manually from the platform."
        )
      );
    } else if (/工作流返回的 ZIP 使用了暂不支持的压缩格式/i.test(raw)) {
      diagnostic = t(
        "errors.runninghub.zipUnsupported",
        undefined,
        pickLocaleText(
          "工作流返回的 ZIP 使用了暂不支持的压缩格式，请到平台任务详情下载后手动解压。",
          "The workflow returned a ZIP archive with an unsupported compression method. Extract it manually from the platform."
        )
      );
    } else if (/工作流返回的 ZIP 压缩包中未包含可识别的图片/i.test(raw)) {
      diagnostic = t(
        "errors.runninghub.zipNoImages",
        undefined,
        pickLocaleText(
          "工作流返回的 ZIP 压缩包中未包含可识别的图片（仅支持 PNG / JPG / WebP）。",
          "No supported images (PNG / JPG / WebP) were found inside the workflow's ZIP archive."
        )
      );
    } else if (/工作流返回的 ZIP 压缩包体积超过安全限制/i.test(raw)) {
      diagnostic = t(
        "errors.runninghub.zipTooLarge",
        undefined,
        pickLocaleText(
          "工作流返回的 ZIP 压缩包体积超过安全限制，请到平台任务详情手动下载解压。",
          "The workflow's ZIP archive exceeds the safety size limit. Download and extract it manually from the platform."
        )
      );
    } else if (/工作流返回的 ZIP 压缩包已损坏/i.test(raw)) {
      diagnostic = t(
        "errors.runninghub.zipCorrupt",
        undefined,
        pickLocaleText(
          "工作流返回的 ZIP 压缩包已损坏或格式异常，请重试或到平台下载原文件。",
          "The workflow's ZIP archive is corrupted or invalid. Retry or download it from the platform."
        )
      );
    } else if (/工作流返回的 ZIP 压缩包下载失败/i.test(raw)) {
      diagnostic = t(
        "errors.runninghub.zipDownloadFailed",
        undefined,
        pickLocaleText(
          "工作流返回的 ZIP 压缩包下载失败，请检查网络后重试或到平台下载原文件。",
          "Failed to download the workflow's ZIP archive. Check your network and retry, or download it from the platform."
        )
      );
    } else {
      diagnostic = t(
        "errors.runninghub.genericFailed",
        undefined,
        pickLocaleText(
          "RunningHub 任务执行失败，平台详情已隐藏以保护隐私。请保留任务 ID，到平台任务页面查看原因。",
          "RunningHub task failed (platform details hidden for privacy). Keep the Task ID to inspect on the platform."
        )
      );
    }
  }
  const suffix =
    code == null
      ? ""
      : t(
          "errors.runninghub.codeSuffix",
          { code },
          pickLocaleText("（错误码 {code}）", " (Code {code})", { code })
        );
  return { errorCode: code, message: `${diagnostic}${suffix}` };
}
