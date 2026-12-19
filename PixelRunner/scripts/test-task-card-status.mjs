import assert from "node:assert/strict";
import { getLocalResultPreview, hasResultReference } from "../src/webview/workspace/task-model.js";

import { readFile } from "node:fs/promises";
import { mergeCachedPngInfo } from "../src/host/photoshop/service.js";
import { extractOutputItems, extractReadyOutputItems, extractReadyOutputUrl } from "../src/host/runninghub.js";
import { appendUploadTransferChunk, consumeUploadTransfer, createUploadTransfer } from "../src/host/bridge-transfer.js";

const thumbnailOnly = { thumbnailSrc: "data:image/webp;base64,AAAA" };
assert.equal(getLocalResultPreview(thumbnailOnly), "", "never recover a damaged original from a card thumbnail");
assert.equal(hasResultReference(thumbnailOnly), false);

globalThis.window = {
  PixelRunnerModules: {
    state: {
      RUNNINGHUB_REGIONS: { GLOBAL: "global", CN: "cn" },
      normalizeRunningHubRegion: (value) => String(value || "cn")
    },
    runtime: { escapeHtml: (value) => String(value) },
    runningHubErrors: await import("../src/shared/runninghub-error-hints.js")
  }
};
await import("../src/webview/workspace.js");

const workspace = globalThis.window.PixelRunnerModules.workspace;
const workspaceSource = await readFile(new URL("../src/webview/workspace.js", import.meta.url), "utf8");
const photoshopServiceSource = await readFile(new URL("../src/host/photoshop/service.js", import.meta.url), "utf8");
const hostMainSource = await readFile(new URL("../src/host/main.js", import.meta.url), "utf8");
assert.match(workspaceSource, /const RUN_BUTTON_COOLDOWN_MS = 600;/);
assert.match(workspaceSource, /runButton\.disabled = .*captureInProgress/);
assert.match(workspaceSource, /runPlusButton\.disabled = .*captureInProgress/);
const resultDeliverySource = await readFile(new URL("../src/webview/workspace/result-delivery.js", import.meta.url), "utf8");
const taskCardsViewSource = await readFile(new URL("../src/webview/workspace/task-cards-view.js", import.meta.url), "utf8");
const taskModelSource = await readFile(new URL("../src/webview/workspace/task-model.js", import.meta.url), "utf8");
const taskRunnerSource = await readFile(new URL("../src/webview/workspace/task-runner.js", import.meta.url), "utf8");
const taskSubmissionSource = await readFile(new URL("../src/webview/workspace/task-submission.js", import.meta.url), "utf8");
assert.match(taskSubmissionSource, /if \(runState\.captureInProgress\) throw new Error\("正在捕获图像/);
assert.equal(workspace.getTaskDurationLabel({ status: "submitting" }), "提交耗时");
assert.equal(workspace.getTaskDurationLabel({ status: "queued", queueMode: "local" }), "排队等待");
assert.equal(workspace.getTaskDurationLabel({ status: "running" }), "已运行");
assert.equal(workspace.getTaskDurationLabel({ status: "tracking" }), "后台追踪");
assert.equal(workspace.getTaskDurationLabel({ status: "succeeded" }), "耗时");

assert.equal(workspace.getTaskCostLabel({ provider: "grs", status: "running" }), "费用 待结算");
assert.equal(workspace.getTaskCostLabel({ provider: "grs", status: "succeeded" }), "扣费 待确认");
assert.equal(
  workspace.getTaskCostLabel({ provider: "grs", status: "succeeded", chargeDisplay: "-$0.20" }),
  "扣费 -$0.20"
);
assert.equal(
  workspace.getTaskCostLabel({ provider: "runninghub", status: "succeeded", balanceCharge: 0.2 }),
  "-0.200R"
);
assert.equal(
  workspace.getTaskCostLabel({ provider: "runninghub", status: "succeeded", pointsCharge: 1.28, chargeDisplay: "-8RH" }),
  "-1.28 积分"
);
assert.equal(workspace.getTaskCostLabel({ provider: "runninghub", status: "succeeded", coinsCharge: 8 }), "-8RH");
const runningHubTaskMarkup = workspace.renderRunningTaskList([{
  taskId: "runninghub-points-task",
  provider: "runninghub",
  status: "succeeded",
  pointsCharge: 1.28,
  taskCostTime: 83,
  submittedAt: Date.now() - 12000,
  finishedAt: Date.now()
}]);
assert.match(runningHubTaskMarkup, /-1\.28 积分/);
assert.doesNotMatch(runningHubTaskMarkup, /扣费 待确认/);
assert.match(runningHubTaskMarkup, /耗时 00:12/);
assert.doesNotMatch(runningHubTaskMarkup, /平台生成耗时/);
assert.equal(workspace.getTaskCostLabel({ provider: "runninghub", status: "succeeded", chargePending: true }), "扣费 待确认");
assert.match(workspace.renderRunningTaskList([{
  taskId: "runninghub-pending-charge-task",
  provider: "runninghub",
  status: "succeeded",
  chargePending: true,
  submittedAt: Date.now() - 12000,
  finishedAt: Date.now()
}]), /扣费 待确认/);

const { state: stateModule, runtime } = window.PixelRunnerModules;
stateModule.state = {
  settings: { apiKey: "current-key", runningHubRegion: "global", maxConcurrentTasks: 3 },
  runningTasks: []
};
globalThis.document = { querySelectorAll: () => [] };
runtime.getById = () => null;
runtime.isPluginRuntime = () => true;
const timers = new Map();
let lastTimerId = 0;
window.setTimeout = (callback, delay) => {
  timers.set(++lastTimerId, { callback, delay });
  return lastTimerId;
};
const chargeRequests = [];
runtime.callHost = (method, [payload]) => new Promise((resolve) => {
  assert.equal(method, "runninghub.fetchTaskCharge");
  chargeRequests.push({ payload, resolve });
});
function advanceChargeTimer(delay) {
  for (const [id, timer] of timers) {
    if (timer.delay !== delay) continue;
    timers.delete(id);
    timer.callback();
  }
  return new Promise((resolve) => setImmediate(resolve));
}
function getTaskCard(taskId) {
  return stateModule.state.runningTasks.find((task) => task.taskId === taskId);
}

workspace.upsertRunningTask({ taskId: "late-a", apiKey: "original-key", region: "cn", status: "succeeded", detail: "已返图", chargePending: true });
workspace.upsertRunningTask({ taskId: "late-b", apiKey: "original-key", region: "cn", status: "succeeded", chargePending: true });
await advanceChargeTimer(2000);
assert.deepEqual(chargeRequests.map(({ payload }) => [payload.taskId, payload.apiKey, payload.region]), [
  ["late-a", "original-key", "cn"], ["late-b", "original-key", "cn"]
]);
chargeRequests[1].resolve({ chargeState: "confirmed", taskId: "late-b", pointsCharge: 0, chargeDisplay: "-0 积分" });
chargeRequests[0].resolve({ taskId: "late-a", chargeState: "unreported" });
await new Promise((resolve) => setImmediate(resolve));
assert.equal(workspace.getTaskCostLabel(getTaskCard("late-b")), "-0 积分");
assert.equal(workspace.getTaskCostLabel(getTaskCard("late-a")), "扣费 待确认");

await advanceChargeTimer(5000);
assert.deepEqual(chargeRequests.map(({ payload }) => payload.taskId), ["late-a", "late-b", "late-a"]);
chargeRequests[2].resolve({ chargeState: "estimated", taskId: "late-a", pointsCharge: 1.28, chargeDisplay: "-1.28 积分" });
await new Promise((resolve) => setImmediate(resolve));
assert.equal(workspace.getTaskCostLabel(getTaskCard("late-a")), "估算 -1.28 积分");
const estimatedCardMarkup = workspace.renderRunningTaskList([getTaskCard("late-a")]);
assert.doesNotMatch(estimatedCardMarkup, /查扣费|recheck-runninghub-charge/);
assert.equal(workspace.getTaskCostLabel({ chargePending: true, chargeState: "unreported" }), "平台未返回扣费");
assert.equal(workspace.getTaskCostLabel({ chargePending: true, chargeState: "unavailable" }), "扣费查询失败");
assert.equal(getTaskCard("late-a").detail, "已返图");
assert.equal(getTaskCard("late-a").status, "succeeded");
assert.equal(getTaskCard("late-a").chargePending, false);

assert.match(
  workspace.normalizeTaskFailureMessage("TASK_CREATE_FAILED_BY_NOT_ENOUGH_WALLET", {
    errorCode: 416,
    platformErrorMessage: "wallet balance is insufficient"
  }),
  /余额或积分不足.*错误码 416/
);
const platformErrorDetails = workspace.getTaskPlatformErrorDetails({
  errorCode: "APIKEY_UNAUTHORIZED",
  platformErrorMessage: "key does not match region",
  platformErrorRaw: { code: 802, errorMessage: "key does not match region" }
});
assert.match(platformErrorDetails, /APIKEY_UNAUTHORIZED/);
assert.match(platformErrorDetails, /API Key 无效或权限不匹配/);
assert.doesNotMatch(platformErrorDetails, /key does not match region/);

assert.equal(workspace.isAutoPlacementBlockedError(new Error("host is in a modal state")), true);
assert.equal(workspace.isAutoPlacementBlockedError(new Error("Photoshop is busy")), true);
assert.equal(workspace.isAutoPlacementBlockedError(new Error("command is currently unavailable")), false);
assert.equal(workspace.isAutoPlacementBlockedError(new Error("对象当前无法执行此命令")), false);
assert.equal(workspace.isAutoPlacementBlockedError(new Error("liquify result image could not be opened")), false);
assert.equal(workspace.isAutoPlacementRetryableError(new Error("command is currently unavailable")), false);
assert.deepEqual(
  [0, 1, 2, 3, 4, 20].map((attempt) => workspace.getAutoPlacementRetryDelayMs(attempt)),
  [2000, 4000, 7000, 10000, 10000, 10000]
);
assert.match(resultDeliverySource, /AUTO_PLACEMENT_BLOCKED_MAX_WAIT_MS = 120000/);
assert.equal(workspace.shouldStopAutoPlacementBlockedRetry(7, 0, 0), false);
assert.equal(workspace.shouldStopAutoPlacementBlockedRetry(8, 0, 0), true);
assert.equal(workspace.shouldStopAutoPlacementBlockedRetry(1, 1000, 121000), true);
assert.match(resultDeliverySource, /shouldStopAutoPlacementBlockedRetry\(blockedAttempts, blockedSince\)/);
assert.equal(workspace.isTaskRemoteCompleteStatus("placing"), true);
assert.equal(workspace.isTaskRemoteCompleteStatus("downloading"), true);
assert.equal(workspace.isTaskRemoteCompleteStatus("running"), false);
assert.match(workspaceSource, /!isTaskRemoteCompleteStatus\(task\.status\)/);

assert.equal(workspace.isAutoPlacementTargetDocumentError(new Error("Target document is unavailable: #1006")), true);
assert.equal(workspace.getAutoPlacementErrorType(new Error("Target document is unavailable: #1006")), "target-document");
assert.equal(workspace.getAutoPlacementErrorType(new Error("Photoshop is busy")), "photoshop-busy");
assert.equal(workspace.getAutoPlacementErrorType(new Error("Failed to download result (HTTP 503)")), "result-download");
assert.equal(workspace.isResultDownloadInvalidError(new Error("Failed to download result (HTTP 404)")), true);
assert.equal(workspace.isResultDownloadPermanentError(new Error("Failed to download result (HTTP 404)")), false);
assert.equal(workspace.isResultDownloadPermanentError(new Error("RunningHub 返回内容不是可识别的图片")), true);
assert.equal(workspace.isResultDownloadRetryableError(new Error("Failed to download result (HTTP 403)")), true);
assert.equal(workspace.isResultDownloadRetryableError(new Error("Failed to download result (HTTP 404)")), true);
assert.equal(workspace.isResultDownloadRetryableError(new Error("Failed to download result (HTTP 410)")), true);
assert.equal(workspace.isResultDownloadRetryableError(new Error("Failed to download result (HTTP 401)")), false);
assert.equal(workspace.isResultDownloadRetryableError(new Error("Failed to download result (HTTP 422)")), false);
assert.equal(workspace.isResultDownloadRetryableError(new Error("Failed to download result (HTTP 503)")), true);
assert.equal(workspace.isResultDownloadRetryableError(new Error("宿主通信超时：runninghub.fetchTaskStatus")), true);
assert.equal(workspace.isResultDownloadRetryableError(new Error("重新查询任务后仍未取得可用结果地址")), true);
assert.deepEqual(
  [0, 1, 2, 3, 4, 20].map((attempt) => workspace.getResultDownloadRetryDelayMs(attempt)),
  [5000, 5000, 15000, 30000, 30000, 30000]
);
assert.match(resultDeliverySource, /photoshop\.cacheResultFromUrl/);
assert.match(resultDeliverySource, /refreshAutoPlacementResultReference\(queued\)/);
assert.match(taskRunnerSource, /!statusResult\.failed && hasResultReference\(statusResult\)/);
assert.match(taskModelSource, /selectedModel: sourceConfig\.selectedModel \|\| taskModel/);
assert.match(taskSubmissionSource, /model: payload && payload\.inputs && payload\.inputs\.model/);
assert.match(taskCardsViewSource, /data-action="place-in-current-document"/);
assert.match(resultDeliverySource, /errorType: "target-document"/);
assert.ok(
  photoshopServiceSource.indexOf("Target document is unavailable") < photoshopServiceSource.indexOf("const downloaded = await fetchBinaryWithMetadata(url"),
  "target document availability must be checked before result download"
);
assert.match(photoshopServiceSource, /options\.cacheOnly === true/);
assert.match(photoshopServiceSource, /localSourceFile\.read\(\{ format: storage\.formats\.binary \}\)/);
assert.match(photoshopServiceSource, /resultImage: sanitizePngInfo\(pngInfo\)/);
assert.match(photoshopServiceSource, /placementFileIsCopy \|\| placementCompleted/);
assert.match(hostMainSource, /case "photoshop\.cacheResultFromUrl"/);
assert.match(resultDeliverySource, /const resultImage = response\.resultImage/);
assert.match(resultDeliverySource, /resultImage: result && result\.resultImage/);
assert.match(photoshopServiceSource, /placementBuffer && placementBuffer !== buffer/);

const parsedAnchoredPng = {
  width: 512,
  height: 512,
  hasTransparency: true,
  alphaBounds: { left: 0, top: 0, right: 512, bottom: 512, width: 512, height: 512 },
  boundsAnchored: false,
  _meta: { retained: true }
};
const restoredPng = mergeCachedPngInfo(parsedAnchoredPng, {
  width: 512,
  height: 512,
  hasTransparency: true,
  alphaBounds: { left: 96, top: 64, right: 420, bottom: 470, width: 324, height: 406 },
  boundsAnchored: true
});
assert.deepEqual(restoredPng.alphaBounds, {
  left: 96,
  top: 64,
  right: 420,
  bottom: 470,
  width: 324,
  height: 406
});
assert.equal(restoredPng.boundsAnchored, true);
assert.deepEqual(restoredPng._meta, { retained: true });
assert.equal(
  mergeCachedPngInfo(parsedAnchoredPng, {
    width: 1024,
    height: 1024,
    alphaBounds: { left: 1, top: 1, right: 10, bottom: 10 }
  }).alphaBounds.width,
  512,
  "metadata from a different cached image must not affect placement"
);

// RunningHub multi-output extraction & ComfyUI intermediate image filtering
{
  const rhComfyMixed = {
    taskId: "rh-multi-1",
    status: "SUCCESS",
    results: [
      { url: "https://rh-images.example.com/job/ComfyUI_temp_abc_00001_.png", outputType: "png", nodeId: "12" },
      { url: "https://rh-images.example.com/job/mask_preview.png", type: "temp", nodeType: "PreviewImage", nodeId: "15" },
      { url: "https://rh-images.example.com/job/compare.png", nodeTitle: "Image Comparer", nodeId: "18" },
      { url: "https://rh-images.example.com/job/notes.txt", outputType: "txt", nodeId: "20" },
      { url: "https://rh-images.example.com/job/ComfyUI_00001_.png", downloadUrl: "https://rh-images.example.com/job/ComfyUI_00001_.png?dl=1", outputType: "png", nodeId: "9" },
      { url: "https://rh-images.example.com/job/ComfyUI_00002_.png", outputType: "png", nodeId: "9" },
      { url: "https://rh-images.example.com/job/ComfyUI_00003_.png", outputType: "png", nodeId: "10" }
    ]
  };
  const readyItems = extractReadyOutputItems(rhComfyMixed);
  assert.deepEqual(readyItems.map((item) => item.outputUrl), [
    "https://rh-images.example.com/job/ComfyUI_00001_.png?dl=1",
    "https://rh-images.example.com/job/ComfyUI_00002_.png",
    "https://rh-images.example.com/job/ComfyUI_00003_.png"
  ]);
  assert.equal(extractReadyOutputUrl(rhComfyMixed), "https://rh-images.example.com/job/ComfyUI_00001_.png?dl=1");

  // Pending task returns no ready outputs
  assert.deepEqual(extractReadyOutputItems({ ...rhComfyMixed, status: "RUNNING" }), []);

  // Fallback when a legacy workflow only has PreviewImage outputs (no SaveImage)
  const previewOnly = {
    status: "SUCCESS",
    results: [
      { url: "https://rh-images.example.com/job/ComfyUI_temp_1.png", type: "temp" },
      { url: "https://rh-images.example.com/job/ComfyUI_temp_2.png", type: "temp" }
    ]
  };
  assert.deepEqual(extractOutputItems(previewOnly).map((i) => i.outputUrl), [
    "https://rh-images.example.com/job/ComfyUI_temp_2.png"
  ]);
}

// Multi-image task card UI rendering & host placement job key support
{
  const multiTaskMarkup = workspace.renderRunningTaskList([{
    taskId: "banana3-multi-task",
    provider: "gemini",
    appName: "第三方 API",
    status: "succeeded",
    outputs: [
      { index: 1, dataUrl: "data:image/png;base64,MQ==", placed: true },
      { index: 2, dataUrl: "data:image/png;base64,Mg==", placed: false },
      { index: 3, dataUrl: "data:image/png;base64,Mw==", placed: false }
    ],
    submittedAt: Date.now() - 4000,
    finishedAt: Date.now()
  }]);
  assert.match(multiTaskMarkup, /has-multi-preview/);
  assert.match(multiTaskMarkup, /running-task-preview-strip/);
  assert.match(multiTaskMarkup, /共 3 张结果/);
  assert.match(multiTaskMarkup, /全部贴回/);
  assert.match(multiTaskMarkup, /data-action="place-task-output" data-task-id="banana3-multi-task" data-output-index="0"/);
  assert.match(multiTaskMarkup, /data-action="place-task-output" data-task-id="banana3-multi-task" data-output-index="2"/);
  assert.match(multiTaskMarkup, /data-action="open-task-in-gallery" data-task-id="banana3-multi-task" data-output-index="1"/);

  // Single-image task keeps compact side-preview card
  const singleTaskMarkup = workspace.renderRunningTaskList([{
    taskId: "single-task",
    provider: "runninghub",
    appName: "测试应用",
    status: "succeeded",
    outputUrl: "https://rh-images.example.com/single.png",
    submittedAt: Date.now() - 2000,
    finishedAt: Date.now()
  }]);
  assert.match(singleTaskMarkup, /has-side-preview/);
  assert.doesNotMatch(singleTaskMarkup, /has-multi-preview/);

  // Host placement deduplication respects placementJobKey and allowDuplicatePlacement
  assert.match(hostMainSource, /payload\.allowDuplicatePlacement === true/);
  assert.match(hostMainSource, /payload\.placementJobKey/);
  assert.match(hostMainSource, /case "thirdParty\.gemini\.readTempPreview"/);
}

{
  const modules = window.PixelRunnerModules;
  const imageBytes = new Uint8Array(2 * 1024 * 1024);
  imageBytes.set([0xff, 0xd8, 0xff, 0xe0]);
  imageBytes.set([0xff, 0xd9], imageBytes.length - 2);
  const previewDataUrl = URL.createObjectURL(new Blob([imageBytes], { type: "image/jpeg" }));
  const taskId = "gemini-job-preview-recovery";
  const filePath = "C:/Temp/pixelrunner-gemini-preview-recovery.png";
  const parentTask = {
    taskId,
    provider: "gemini",
    status: "placement-failed",
    placementRetryable: true,
    placementErrorType: "result-download",
    appName: "第三方 API",
    filePath,
    outputs: [{ filePath, previewDataUrl }],
    sourceDocument: { hasActiveDocument: true, documentId: 7, width: 20, height: 30 }
  };
  const calls = [];
  const clickHandlers = [];
  globalThis.document = {
    addEventListener(type, handler) { if (type === "click") clickHandlers.push(handler); },
    querySelectorAll() { return []; }
  };
  window.setTimeout = () => 1;
  window.setInterval = () => 1;
  window.clearInterval = () => {};
  modules.state.state = { runningTasks: [parentTask], settings: { maxConcurrentTasks: 3 }, lastResult: {} };
  const messages = [];
  modules.ui = { logToWorkspace(message) { messages.push(message); } };
  modules.runtime.getById = () => null;
  modules.runtime.isPluginRuntime = () => true;
  modules.runtime.callHost = async (method, [payload] = []) => {
    calls.push(method);
    if (method === "photoshop.getActiveDocumentInfo") return { ok: true, hasActiveDocument: true, documentId: 7 };
    if (method === "bridge.createUploadTransfer") return createUploadTransfer(payload);
    if (method === "bridge.appendUploadTransferChunk") return appendUploadTransferChunk(payload);
    assert.equal(method, "photoshop.placeResultFromUrl");
    assert.equal(payload.targetDocumentId, 7);
    if (payload.filePath) {
      assert.equal(payload.filePath, filePath);
      throw new Error("临时结果文件已损坏或截断：PNG 文件头不完整");
    }
    assert.ok(payload.transferId);
    assert.equal(payload.url, "");
    const transferred = consumeUploadTransfer(payload.transferId);
    assert.equal(transferred.mimeType, "image/jpeg");
    assert.deepEqual(new Uint8Array(transferred.buffer), imageBytes);
    return { placed: true, documentId: 7 };
  };
  try {
    workspace.bindWorkspaceActions();
    const button = {
      closest(selector) { return selector === "[data-action][data-task-id]" ? this : null; },
      getAttribute(key) { return key === "data-task-id" ? taskId : "retry-auto-placement"; }
    };
    for (const onClick of clickHandlers) await onClick({ target: button });
    assert.equal(modules.state.state.runningTasks[0].status, "succeeded", JSON.stringify({ calls, messages }));
    assert.equal(modules.state.state.runningTasks[0].outputs[0].placed, true);
    assert.equal(calls.filter((method) => method === "bridge.appendUploadTransferChunk").length, 2);
    assert.equal(calls.filter((method) => method === "photoshop.placeResultFromUrl").length, 2);
  } finally {
    URL.revokeObjectURL(previewDataUrl);
  }
}

console.log("task card status, costs and cached preview recovery tests passed");
