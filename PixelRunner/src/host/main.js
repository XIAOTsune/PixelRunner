/* global PIXELRUNNER_DISPLAY_VERSION, PIXELRUNNER_BUILD_FLAVOR */
import { createDocumentMonitor } from "./photoshop/document-monitor.js";
import { createSettingsStorage } from "./settings-storage.js";
import { createUxpDataMirror } from "./uxp-data-mirror.js";
import { acceptGlazeReply, glazeChannel } from "./glaze-channel.js";
import { createBridgeResponse, getById, registerListener, setHostStatus } from "./bridge.js";
import { getLocale as getHostLocale, setLocale as setHostLocale } from "./i18n.js";
import { readRunningHubProgress } from "./runninghub-progress.js";
import {
  cancelRunningHubTask,
  fetchRunningHubTaskCharge,
  fetchRunningHubTaskStatus,
  fetchRunningHubAccountStatus,
  pollRunningHubTask,
  readRunningHubAiOptimizeResult,
  runAiOptimizeTask,
  submitRunningHubTask
} from "./runninghub.js";
import {
  cancelThirdPartyGrsTask,
  fetchThirdPartyGrsAccountStatus,
  fetchThirdPartyGrsTaskStatus,
  listThirdPartyGrsModels,
  pollThirdPartyGrsTask,
  runThirdPartyGrsPromptOptimize,
  submitThirdPartyGrsTask
} from "./third-party-grs.js";
import {
  cancelThirdPartyGeminiTask,
  checkThirdPartyGeminiEndpoint,
  fetchThirdPartyGeminiAccountStatus,
  fetchThirdPartyGeminiTaskStatus,
  listThirdPartyGeminiModels,
  pollThirdPartyGeminiTask,
  readThirdPartyGeminiTempPreview,
  runThirdPartyGeminiPromptOptimize,
  submitThirdPartyGeminiTask
} from "./third-party-gemini.js";
import {
  cancelComfyUiTask,
  clearComfyUiQueue,
  connectComfyUi,
  deleteComfyUiPreset,
  fetchComfyUiPresets,
  fetchComfyUiSystemStats,
  fetchComfyUiTaskStatus,
  freeComfyUiMemory,
  importComfyUiWorkflowFile,
  listComfyUiWorkflows,
  loadComfyUiWorkflow,
  pollComfyUiTask,
  readComfyUiEvents,
  readComfyUiProgress,
  restartComfyUiServer,
  saveComfyUiImage,
  saveComfyUiPreset,
  submitComfyUiTask
} from "./comfyui.js";
import { fetchRunningHubAppPreview, parseRunningHubApp } from "./runninghub-parser.js";
import {
  inspectRunningHubWebapp,
  listRunningHubCreatorApps,
  searchRunningHubAiApps
} from "./runninghub-discovery.js";
import {
  chooseImageTileExportFolder,
  listCustomSounds,
  openCustomSoundsFolder,
  openImageFile,
  openTextFile,
  readCustomSound,
  releaseImageTileExportFolder,
  saveTextFile,
  writeImageTile
} from "./files.js";
import {
  openExternalUrl,
  openLocalPath,
  resolveTutorialPath
} from "./shell.js";
import { version as installedVersion } from "../../manifest.json";
import { createUpdater } from "./updater.js";
import {
  cacheResultForPhotoshop,
  recoverPhotoshopOriginal,
  capturePhotoshopDocumentPreview,
  capturePhotoshopPostFxPreview,
  capturePhotoshopPostFxSource,
  deletePhotoshopSelectionSnapshot,
  getPhotoshopDocumentInfo,
  placeResultAndBlendIntoPhotoshop,
  placeResultIntoPhotoshop,
  readPhotoshopFaceAssetChunk,
  runPhotoshopToolAction
} from "./photoshop-bridge.js";
import { createHostLicenseEnforcer } from "./license-enforcement.js";
import { createHostLicenseStorage } from "./license-storage.js";
import {
  BRIDGE_TRANSFER_INLINE_LIMIT_CHARS,
  appendUploadTransferChunk,
  consumeUploadTransfer,
  createUploadTransfer,
  readDownloadTransferChunk,
  releaseBridgeTransfer,
  stageDownloadTransfer
} from "./bridge-transfer.js";
import { readGalleryImage, updateGalleryCache } from "./gallery-cache.js";
import { scheduleStaleTempFileCleanup } from "./temp-cleanup.js";
import { detectImageFileType, ensureDeps, fetchBinaryWithMetadata } from "./photoshop/deps.js";

function encodeArrayBufferToBase64(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || 0);
  if (typeof Buffer !== "undefined" && typeof Buffer.from === "function") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function fetchImageDataForWebView(request = {}) {
  const payload = request && typeof request === "object" ? request : {};
  const filePath = String(payload.filePath || "").trim();
  const requestedMime = String(payload.mimeType || "image/png").trim() || "image/png";
  if (filePath.startsWith("gallery-cache:")) {
    const { buffer, mimeType } = await readGalleryImage((await ensureDeps()).storage, filePath);
    return deliverImage(buffer, mimeType);
  }
  if (filePath) {
    try {
      return await readThirdPartyGeminiTempPreview([{ filePath, mimeType: requestedMime }]);
    } catch (localError) {
      // Only fall back to remote URL when the local cached temp file is gone/unreadable and a URL exists.
      // Many providers destroy one-time image URLs after download, so local cache always takes priority.
      const fallbackUrl = String(payload.url || "").trim();
      if (!fallbackUrl) throw localError;
    }
  }
  const url = String(payload.url || "").trim();
  if (!url) {
    throw new Error("缺少可读取的图片地址或本地路径");
  }
  const timeoutMs = Math.max(10000, Number(payload.timeoutMs) || 120000);
  const fetched = await fetchBinaryWithMetadata(url, { timeoutMs, requireImage: true });
  const detected = detectImageFileType(fetched && fetched.buffer);
  const mimeType = String((detected && detected.mimeType) || (fetched && fetched.contentType) || requestedMime || "image/png")
    .split(";")[0]
    .trim() || "image/png";
  return deliverImage(fetched && fetched.buffer, mimeType);
}

function deliverImage(buffer, mimeType) {
  const base64 = encodeArrayBufferToBase64(buffer);
  const dataUrl = `data:${mimeType};base64,${base64}`;
  if (dataUrl.length <= BRIDGE_TRANSFER_INLINE_LIMIT_CHARS) {
    return { ok: true, mimeType, dataUrl, transfer: null };
  }
  return {
    ok: true,
    mimeType,
    dataUrl: "",
    transfer: stageDownloadTransfer({ base64, mimeType })
  };
}

function finalizeCapturedImageTransfer(captured, allowChunkedTransfer = false) {
  if (!captured || typeof captured !== "object") return captured;
  const rawBase64 = String(captured.base64 || "");
  const mimeType = String(captured.mimeType || "image/png");
  if (allowChunkedTransfer && rawBase64.length > BRIDGE_TRANSFER_INLINE_LIMIT_CHARS) {
    const transfer = stageDownloadTransfer({ base64: rawBase64, mimeType });
    return {
      ...captured,
      base64: "",
      dataUrl: "",
      uploadBase64: "",
      uploadDataUrl: "",
      transfer
    };
  }
  const inlineDataUrl = captured.dataUrl || (rawBase64 ? `data:${mimeType};base64,${rawBase64}` : "");
  return {
    ...captured,
    base64: "",
    dataUrl: inlineDataUrl,
    uploadBase64: "",
    uploadDataUrl: ""
  };
}

function hydratePlacementTransferArgs(args = []) {
  const first = args && args[0] && typeof args[0] === "object" ? args[0] : null;
  const transferId = String(first && first.transferId || "").trim();
  if (!transferId) return args;
  const consumed = consumeUploadTransfer(transferId);
  return [
    {
      ...first,
      transferId: "",
      dataUrl: "",
      base64: "",
      binaryBuffer: consumed.buffer,
      mimeType: consumed.mimeType || first.mimeType || "image/png"
    },
    ...args.slice(1)
  ];
}

// Result downloads run outside this queue; only Photoshop-critical stages are serialized here.
const PHOTOSHOP_BRIDGE_PRIORITY = Object.freeze({
  CAPTURE: 100,
  DOCUMENT_INFO: 80,
  STANDARD: 60,
  PLACEMENT: 30,
  BLEND_MATCH: 20
});
const PLACEMENT_JOB_CACHE_MS = 5 * 60 * 1000;
const photoshopBridgeQueue = [];
const photoshopPlacementJobs = new Map();
let photoshopBridgeActive = false;
let photoshopBridgeDrainScheduled = false;
let photoshopBridgeQueueDepth = 0;
let photoshopBridgeSequence = 0;

function getPhotoshopBridgeLabel(message) {
  const method = String(message && message.method || "photoshop.unknown");
  const payload = message && message.args && message.args[0] && typeof message.args[0] === "object"
    ? message.args[0]
    : {};
  if (method === "photoshop.runToolAction") {
    const action = String(payload.action || "unknown").trim();
    return `${method}:${action}`;
  }
  if (method === "photoshop.placeResultWithBlendMatch") {
    return `${method}:placeResult+blendMatch`;
  }
  return method;
}

function schedulePhotoshopBridgeDrain() {
  if (photoshopBridgeActive || photoshopBridgeDrainScheduled || photoshopBridgeQueue.length === 0) return;
  photoshopBridgeDrainScheduled = true;
  setTimeout(() => {
    photoshopBridgeDrainScheduled = false;
    void drainPhotoshopBridgeQueue();
  }, 0);
}

async function drainPhotoshopBridgeQueue() {
  if (photoshopBridgeActive || photoshopBridgeQueue.length === 0) return;
  photoshopBridgeQueue.sort((left, right) => right.priority - left.priority || left.sequence - right.sequence);
  const entry = photoshopBridgeQueue.shift();
  photoshopBridgeActive = true;
  const waitedMs = Date.now() - entry.queuedAt;
  const startedAt = Date.now();
  console.log(
    `[PixelRunner/Host] Photoshop bridge start #${entry.sequence} ${entry.label} id=${entry.requestId} waitedMs=${waitedMs} queueDepth=${photoshopBridgeQueueDepth} priority=${entry.priority}`
  );
  try {
    const result = await entry.operation();
    console.log(
      `[PixelRunner/Host] Photoshop bridge success #${entry.sequence} ${entry.label} id=${entry.requestId} waitedMs=${waitedMs} durationMs=${Date.now() - startedAt}`
    );
    entry.resolve(result);
  } catch (error) {
    console.error(
      `[PixelRunner/Host] Photoshop bridge failure #${entry.sequence} ${entry.label} id=${entry.requestId} waitedMs=${waitedMs} durationMs=${Date.now() - startedAt} error=${String(error && error.message ? error.message : error || "Unknown error")}`
    );
    entry.reject(error);
  } finally {
    photoshopBridgeQueueDepth = Math.max(0, photoshopBridgeQueueDepth - 1);
    photoshopBridgeActive = false;
    schedulePhotoshopBridgeDrain();
  }
}

function enqueuePhotoshopBridgeOperation(message, operation, options = {}) {
  const queuedAt = Date.now();
  const sequence = ++photoshopBridgeSequence;
  const requestId = String(message && message.id || "");
  const label = String(options.label || getPhotoshopBridgeLabel(message));
  const priority = Number.isFinite(Number(options.priority))
    ? Number(options.priority)
    : PHOTOSHOP_BRIDGE_PRIORITY.STANDARD;
  photoshopBridgeQueueDepth += 1;
  return new Promise((resolve, reject) => {
    photoshopBridgeQueue.push({
      queuedAt,
      sequence,
      requestId,
      label,
      priority,
      operation,
      resolve,
      reject
    });
    schedulePhotoshopBridgeDrain();
  });
}

function getPhotoshopPlacementJobKey(message) {
  const payload = message && message.args && message.args[0] && typeof message.args[0] === "object"
    ? message.args[0]
    : {};
  if (payload.allowDuplicatePlacement === true) return "";
  const explicitKey = String(payload.placementJobKey || "").trim();
  if (explicitKey) return explicitKey;
  const taskId = String(payload.taskId || "").trim();
  return taskId ? `task:${taskId}` : "";
}

function cleanupPhotoshopPlacementJobs() {
  const expiredBefore = Date.now() - PLACEMENT_JOB_CACHE_MS;
  for (const [key, job] of photoshopPlacementJobs.entries()) {
    if (job.completedAt > 0 && job.completedAt < expiredBefore) photoshopPlacementJobs.delete(key);
  }
}

function runDeduplicatedPhotoshopPlacement(message, operation) {
  // A WebView timeout does not cancel host work, so retries must reuse the same placement job.
  cleanupPhotoshopPlacementJobs();
  const key = getPhotoshopPlacementJobKey(message);
  if (!key) return operation();
  const existing = photoshopPlacementJobs.get(key);
  if (existing) {
    console.log(`[PixelRunner/Host] reuse Photoshop placement job ${key} completed=${existing.completedAt > 0}`);
    return existing.promise;
  }

  const job = { promise: null, completedAt: 0 };
  job.promise = Promise.resolve()
    .then(operation)
    .then(
      (result) => {
        job.completedAt = Date.now();
        return result;
      },
      (error) => {
        if (photoshopPlacementJobs.get(key) === job) photoshopPlacementJobs.delete(key);
        throw error;
      }
    );
  photoshopPlacementJobs.set(key, job);
  return job.promise;
}

function createPhotoshopPlacementRuntime(message) {
  const baseLabel = getPhotoshopBridgeLabel(message);
  return {
    enqueuePhotoshopOperation(operation, context = {}) {
      const stage = String(context.stage || "placing");
      const isBlendMatch = stage === "blendMatch";
      return enqueuePhotoshopBridgeOperation(message, operation, {
        label: `${baseLabel}:${stage}`,
        priority: isBlendMatch ? PHOTOSHOP_BRIDGE_PRIORITY.BLEND_MATCH : PHOTOSHOP_BRIDGE_PRIORITY.PLACEMENT
      });
    }
  };
}

function getPhotoshopVersionInfo() {
  try {
    if (typeof require !== "function") return null;
    const photoshop = require("photoshop");
    const version = String(photoshop && photoshop.app && photoshop.app.version ? photoshop.app.version : "");
    const match = version.match(/(\d+)(?:\.(\d+))?/);
    if (!match) return { raw: version, major: 0, minor: 0 };
    return {
      raw: version,
      major: Number(match[1]) || 0,
      minor: Number(match[2]) || 0
    };
  } catch (_) {
    return null;
  }
}

let desktop = null;
export function configureDesktop(getStorage, transport) {
  desktop = { getStorage, transport };
  void scheduleStaleTempFileCleanup();
}

const getLocalStorage = () => desktop ? desktop.getStorage() : globalThis.localStorage;
const hostLicenseStorage = createHostLicenseStorage(getLocalStorage);
const uxpDataMirror = createUxpDataMirror(() => {
  if (desktop) return null;
  try {
    return require("uxp").storage || null;
  } catch {
    return null;
  }
});
const settingsStorage = createSettingsStorage(getLocalStorage, () => {
  if (desktop) return null;
  try {
    return require("uxp").storage?.secureStorage || null;
  } catch {
    return null;
  }
}, { mirror: uxpDataMirror });

function readHostStorage(key) {
  return hostLicenseStorage.getItem(key);
}

function writeHostStorage(key, value) {
  return hostLicenseStorage.setItem(key, value);
}

const hostLicenseEnforcer = createHostLicenseEnforcer({
  storage: {
    getItem: readHostStorage,
    setItem: writeHostStorage
  }
});

function postBridgeResponse(target, response) {
  if (!target) return;
  if (target === window) {
    window.dispatchEvent(new MessageEvent("message", { data: response }));
    return;
  }
  if (typeof target.postMessage === "function") {
    target.postMessage(response);
  }
}

const updater = createUpdater(
  typeof PIXELRUNNER_DISPLAY_VERSION === "string" ? PIXELRUNNER_DISPLAY_VERSION : installedVersion,
  typeof PIXELRUNNER_BUILD_FLAVOR === "string" ? PIXELRUNNER_BUILD_FLAVOR : "uxp-standard"
);

export async function handleBridgeRequest(message, responseTarget) {
  if (!message || typeof message !== "object" || !message.method) return;
  if (!responseTarget) return;
  void scheduleStaleTempFileCleanup();

  const requestStartedAt = Date.now();
  try {
    // Check again in the Host before any protected capture, analysis, export,
    // model startup, or Photoshop write. WebView button state is not trusted.
    hostLicenseEnforcer.assertBridgeRequest(message);
    if (message.method !== "bridge.glazeReply") console.log("[PixelRunner/Host] bridge request", message.method, message.id || "");
    let result = null;

    switch (message.method) {
      case "host.ping":
        result = {
          runtime: desktop ? "uxp-hybrid" : "uxp-host",
          userAgent: typeof navigator !== "undefined" ? navigator.userAgent : ""
        };
        break;
      case "i18n.setLocale":
        result = { locale: setHostLocale(message.args && message.args[0]) };
        break;
      case "i18n.getLocale":
        result = { locale: getHostLocale() };
        break;
      case "storage.getItem":
        result = await settingsStorage.get(message.args?.[0]);
        break;
      case "storage.getItems":
        result = await settingsStorage.getMany(message.args?.[0]);
        break;
      case "storage.setItem":
        result = await settingsStorage.set(message.args?.[0], message.args?.[1]);
        break;
      case "file.saveText":
        result = await saveTextFile(message.args);
        break;
      case "file.openText":
        result = await openTextFile(message.args);
        break;
      case "file.openImage":
        result = await openImageFile();
        break;
      case "file.chooseImageTileExportFolder":
        result = await chooseImageTileExportFolder(message.args);
        break;
      case "file.writeImageTile":
        result = await writeImageTile(message.args);
        break;
      case "file.releaseImageTileExportFolder":
        result = releaseImageTileExportFolder(message.args && message.args[0]);
        break;
      case "file.listCustomSounds":
        result = await listCustomSounds();
        break;
      case "file.readCustomSound":
        result = await readCustomSound(message.args);
        break;
      case "file.openCustomSoundsFolder":
        result = await openCustomSoundsFolder();
        break;
      case "runninghub.submitTask":
        result = await submitRunningHubTask(message.args);
        break;
      case "runninghub.readProgress":
        result = readRunningHubProgress(message.args);
        break;
      case "runninghub.progressCapabilities":
        result = { runtime: desktop ? "uxp-hybrid" : "uxp-host", webSocketSupported: typeof globalThis.WebSocket === "function", transport: desktop?.transport || "host-only", finalStateAuthority: "REST" };
        break;
      case "runninghub.pollTask":
        result = await pollRunningHubTask(message.args);
        break;
      case "runninghub.fetchTaskStatus":
        result = await fetchRunningHubTaskStatus(message.args);
        break;
      case "runninghub.fetchTaskCharge":
        result = await fetchRunningHubTaskCharge(message.args);
        break;
      case "runninghub.cancelTask":
        result = await cancelRunningHubTask(message.args);
        break;
      case "runninghub.fetchAccountStatus":
        result = await fetchRunningHubAccountStatus(message.args);
        break;
      case "runninghub.runAiOptimize":
        result = await runAiOptimizeTask(message.args);
        break;
      case "runninghub.readAiOptimizeResult":
        result = await readRunningHubAiOptimizeResult(message.args);
        break;
      case "runninghub.parseApp":
        result = await parseRunningHubApp(message.args);
        break;
      case "runninghub.fetchAppPreview":
        result = await fetchRunningHubAppPreview(message.args);
        break;
      case "runninghub.listCreatorApps":
        result = await listRunningHubCreatorApps(message.args);
        break;
      case "runninghub.searchAiApps":
        result = await searchRunningHubAiApps(message.args);
        break;
      case "runninghub.inspectWebapp":
        result = await inspectRunningHubWebapp(message.args);
        break;
      case "thirdParty.grs.submitTask":
        result = await submitThirdPartyGrsTask(message.args);
        break;
      case "thirdParty.grs.pollTask":
        result = await pollThirdPartyGrsTask(message.args);
        break;
      case "thirdParty.grs.fetchTaskStatus":
        result = await fetchThirdPartyGrsTaskStatus(message.args);
        break;
      case "thirdParty.grs.fetchAccountStatus":
        result = await fetchThirdPartyGrsAccountStatus(message.args);
        break;
      case "thirdParty.grs.cancelTask":
        result = await cancelThirdPartyGrsTask(message.args);
        break;
      case "thirdParty.grs.listModels":
        result = await listThirdPartyGrsModels(message.args);
        break;
      case "thirdParty.grs.optimizePrompt":
        result = await runThirdPartyGrsPromptOptimize(message.args);
        break;
      case "thirdParty.gemini.submitTask":
        result = await submitThirdPartyGeminiTask(message.args);
        break;
      case "thirdParty.gemini.pollTask":
        result = await pollThirdPartyGeminiTask(message.args);
        break;
      case "thirdParty.gemini.fetchTaskStatus":
        result = await fetchThirdPartyGeminiTaskStatus(message.args);
        break;
      case "thirdParty.gemini.fetchAccountStatus":
        result = await fetchThirdPartyGeminiAccountStatus(message.args);
        break;
      case "thirdParty.gemini.cancelTask":
        result = await cancelThirdPartyGeminiTask(message.args);
        break;
      case "thirdParty.gemini.listModels":
        result = await listThirdPartyGeminiModels(message.args);
        break;
      case "thirdParty.gemini.optimizePrompt":
        result = await runThirdPartyGeminiPromptOptimize(message.args);
        break;
      case "thirdParty.gemini.checkEndpoint":
        result = await checkThirdPartyGeminiEndpoint(message.args);
        break;
      case "thirdParty.gemini.readTempPreview":
        result = await readThirdPartyGeminiTempPreview(message.args);
        break;
      case "comfyui.connect":
        result = await connectComfyUi(message.args);
        break;
      case "comfyui.fetchStats":
        result = await fetchComfyUiSystemStats(message.args);
        break;
      case "comfyui.listWorkflows":
        result = await listComfyUiWorkflows(message.args);
        break;
      case "comfyui.loadWorkflow":
        result = await loadComfyUiWorkflow(message.args);
        break;
      case "comfyui.submitTask":
        result = await submitComfyUiTask(message.args);
        break;
      case "comfyui.readProgress":
        result = readComfyUiProgress(message.args);
        break;
      case "comfyui.readEvents":
        result = readComfyUiEvents(message.args);
        break;
      case "comfyui.pollTask":
        result = await pollComfyUiTask(message.args);
        break;
      case "comfyui.fetchTaskStatus":
        result = await fetchComfyUiTaskStatus(message.args);
        break;
      case "comfyui.cancelTask":
        result = await cancelComfyUiTask(message.args);
        break;
      case "comfyui.freeMemory":
        result = await freeComfyUiMemory(message.args);
        break;
      case "comfyui.clearQueue":
        result = await clearComfyUiQueue(message.args);
        break;
      case "comfyui.restartServer":
        result = await restartComfyUiServer(message.args);
        break;
      case "comfyui.getPresets":
        result = await fetchComfyUiPresets(message.args);
        break;
      case "comfyui.savePreset":
        result = await saveComfyUiPreset(message.args);
        break;
      case "comfyui.deletePreset":
        result = await deleteComfyUiPreset(message.args);
        break;
      case "comfyui.importWorkflowFile":
        result = await importComfyUiWorkflowFile();
        break;
      case "file.saveImage":
      case "comfyui.saveImage":
        result = await saveComfyUiImage(message.args);
        break;
      case "photoshop.getActiveDocumentInfo":
        result = await enqueuePhotoshopBridgeOperation(message, () => getPhotoshopDocumentInfo(), {
          priority: PHOTOSHOP_BRIDGE_PRIORITY.DOCUMENT_INFO
        });
        break;
      case "photoshop.captureDocumentPreview":
        result = await enqueuePhotoshopBridgeOperation(message, () => capturePhotoshopDocumentPreview([{
          ...(message.args && message.args[0] && typeof message.args[0] === "object" ? message.args[0] : {}),
          fullResolution: false,
          skipUploadAsset: false,
          useImagingUpload: false
        }]), {
          priority: PHOTOSHOP_BRIDGE_PRIORITY.CAPTURE
        });
        break;
      case "photoshop.captureColorGlazePreview": {
        const captured = await enqueuePhotoshopBridgeOperation(message, () => capturePhotoshopDocumentPreview([{
          colorGlazePreview: true, maxDimension: 1280, ignoreSelection: true, skipUploadAsset: true, preservePreviewAlpha: true,
          captureFormat: "png", omitDuplicatePayload: true, rawBase64Only: true
        }]), { priority: PHOTOSHOP_BRIDGE_PRIORITY.CAPTURE });
        result = finalizeCapturedImageTransfer(captured, true);
        break;
      }
      case "photoshop.captureImageSplitSource":
        result = await enqueuePhotoshopBridgeOperation(message, () => capturePhotoshopDocumentPreview([{
          ...(message.args && message.args[0] && typeof message.args[0] === "object" ? message.args[0] : {}),
          fullResolution: true,
          skipUploadAsset: true,
          useImagingUpload: false,
          captureFormat: "png",
          ignoreSelection: true
        }]), {
          priority: PHOTOSHOP_BRIDGE_PRIORITY.CAPTURE
        });
        break;
      case "photoshop.captureLicensedGlowPreview":
      case "photoshop.captureLicensedSpaceFxPreview":
        result = await enqueuePhotoshopBridgeOperation(message, () => capturePhotoshopDocumentPreview([{
          ...(message.args && message.args[0] && typeof message.args[0] === "object" ? message.args[0] : {}),
          fullResolution: false,
          skipUploadAsset: false,
          useImagingUpload: true
        }]), {
          priority: PHOTOSHOP_BRIDGE_PRIORITY.CAPTURE
        });
        break;
      case "bridge.readTransferChunk":
        result = readDownloadTransferChunk(message.args && message.args[0]);
        break;
      case "bridge.createUploadTransfer":
        result = createUploadTransfer(message.args && message.args[0]);
        break;
      case "bridge.appendUploadTransferChunk":
        result = appendUploadTransferChunk(message.args && message.args[0]);
        break;
      case "bridge.releaseTransfer":
        result = releaseBridgeTransfer(message.args && message.args[0]);
        break;
      case "gallery.restore":
        result = await updateGalleryCache({ restore: true });
        break;
      case "gallery.update":
        result = await updateGalleryCache(message.args?.[0] || {});
        break;
      case "bridge.fetchImageData":
        result = await fetchImageDataForWebView(message.args && message.args[0]);
        break;
      case "photoshop.captureLicensedOilPaintingPreview":
      case "photoshop.captureLicensedPostFxPreview": {
        const req = message.args && message.args[0] && typeof message.args[0] === "object" ? message.args[0] : {};
        const allowChunkedTransfer = req.allowChunkedTransfer === true;
        const captured = await enqueuePhotoshopBridgeOperation(message, () => capturePhotoshopPostFxPreview([{
          ...req,
          fullResolution: false,
          skipUploadAsset: message.method === "photoshop.captureLicensedOilPaintingPreview",
          useImagingUpload: true,
          omitDuplicatePayload: true,
          rawBase64Only: allowChunkedTransfer
        }]), {
          priority: PHOTOSHOP_BRIDGE_PRIORITY.CAPTURE
        });
        result = finalizeCapturedImageTransfer(captured, allowChunkedTransfer);
        break;
      }
      case "photoshop.captureLicensedOilPaintingSource":
      case "photoshop.captureLicensedPostFxSource": {
        const req = message.args && message.args[0] && typeof message.args[0] === "object" ? message.args[0] : {};
        const allowChunkedTransfer = req.allowChunkedTransfer === true;
        const captured = await enqueuePhotoshopBridgeOperation(message, () => capturePhotoshopPostFxSource([{
          oilSource: message.method === "photoshop.captureLicensedOilPaintingSource",
          diagnostics: req.diagnostics === true,
          expectedDocumentId: Number(req.expectedDocumentId) || 0,
          fullResolution: true,
          skipUploadAsset: true,
          captureFormat: "png",
          ignoreSelection: true,
          omitDuplicatePayload: true,
          rawBase64Only: allowChunkedTransfer
        }]), {
          priority: PHOTOSHOP_BRIDGE_PRIORITY.CAPTURE
        });
        result = finalizeCapturedImageTransfer(captured, allowChunkedTransfer);
        break;
      }
      case "photoshop.captureLicensedSpaceFxSource":
        result = await enqueuePhotoshopBridgeOperation(message, () => capturePhotoshopDocumentPreview([{
          expectedDocumentId: Number(message.args && message.args[0] && message.args[0].expectedDocumentId) || 0,
          fullResolution: true,
          skipUploadAsset: true,
          captureFormat: "png",
          ignoreSelection: true
        }]), {
          priority: PHOTOSHOP_BRIDGE_PRIORITY.CAPTURE
        });
        break;
      case "photoshop.deleteSelectionSnapshot":
        result = await enqueuePhotoshopBridgeOperation(message, () => deletePhotoshopSelectionSnapshot(message.args), {
          priority: PHOTOSHOP_BRIDGE_PRIORITY.STANDARD
        });
        break;
      case "bridge.glazeReply":
        acceptGlazeReply(responseTarget, message.args?.[0]);
        break;
      case "photoshop.runToolAction": {
        const actionPayload = message.args && message.args[0] && typeof message.args[0] === "object"
          ? message.args[0]
          : null;
        if (actionPayload && String(actionPayload.action || "").trim() === "blendMatchFaceAsset") {
          result = await readPhotoshopFaceAssetChunk(message.args);
          break;
        }
        const onProgress = value => {
          try {
            postBridgeResponse(responseTarget, { type: "pixelrunner.tool.progress", requestId: message.id, value });
          } catch {
            // Closing the panel during a write must not roll back Photoshop history.
          }
        };
        if (actionPayload?.action === "colorGlaze" && [2, 3, 4].includes(actionPayload.workers)) {
          onProgress.channel = glazeChannel(responseTarget, message.id, onProgress, actionPayload.workers);
        }
        result = await enqueuePhotoshopBridgeOperation(message, () => runPhotoshopToolAction(message.args, onProgress), {
          priority: PHOTOSHOP_BRIDGE_PRIORITY.STANDARD
        });
        break;
      }
      case "photoshop.cacheResultFromUrl":
        result = await cacheResultForPhotoshop(hydratePlacementTransferArgs(message.args));
        break;
      case "photoshop.recoverOriginal":
        result = await recoverPhotoshopOriginal(hydratePlacementTransferArgs(message.args));
        break;
      case "photoshop.placeResultFromUrl":
      case "photoshop.placeLicensedGlowResult":
      case "photoshop.placeLicensedSpaceFxResult":
      case "photoshop.placeLicensedOilPaintingResult":
      case "photoshop.placeLicensedPostFxResult":
        result = await runDeduplicatedPhotoshopPlacement(
          message,
          () => placeResultIntoPhotoshop(hydratePlacementTransferArgs(message.args), createPhotoshopPlacementRuntime(message))
        );
        break;
      case "photoshop.placeResultWithBlendMatch":
        result = await runDeduplicatedPhotoshopPlacement(
          message,
          () => placeResultAndBlendIntoPhotoshop(hydratePlacementTransferArgs(message.args), createPhotoshopPlacementRuntime(message))
        );
        break;
      case "shell.openExternal":
        result = await openExternalUrl(message.args);
        break;
      case "shell.openPath":
        result = await openLocalPath(message.args);
        break;
      case "shell.resolveTutorialPath":
        result = await resolveTutorialPath();
        break;
      case "updater.check":
        result = await updater.check(message.args);
        break;
      case "updater.getHistory":
        result = await updater.getHistory(message.args);
        break;
      case "updater.downloadPackage":
        result = await updater.download(message.args, {
          onProgress: (progress) => {
            postBridgeResponse(responseTarget, {
              type: "pixelrunner.updater.progress",
              requestId: message.id || "",
              ...progress
            });
          }
        });
        break;
      default:
        throw new Error(`Unknown bridge method: ${message.method}`);
    }

    if (message.method !== "bridge.glazeReply") console.log(
      `[PixelRunner/Host] bridge success ${message.method} ${message.id || ""} durationMs=${Date.now() - requestStartedAt} hasResult=${result !== null && result !== undefined}`
    );
    postBridgeResponse(responseTarget, createBridgeResponse(message, result, null));
  } catch (error) {
    const response = createBridgeResponse(message, null, error);
    console.error(
      `[PixelRunner/Host] bridge error ${message.method} ${message.id || ""} durationMs=${Date.now() - requestStartedAt}`,
      String(message.method).startsWith("runninghub.") ? response.error : error
    );
    postBridgeResponse(responseTarget, response);
  }
}

let startPanelNetwork;

export function registerPanelNetwork(initialize) {
  startPanelNetwork = initialize;
}

function mountWebView(onViewChange) {
  const photoshopVersion = getPhotoshopVersionInfo();
  console.log("[PixelRunner/Host] Photoshop version", photoshopVersion ? photoshopVersion.raw : "unknown");

  const nextWebview = getById("pixelrunnerWebview");
  if (!nextWebview) {
    setHostStatus("WebView element not found in host shell.", "warning");
    return;
  }

  let webviewReady = false;
  let networkNotice = "";
  const reportNetwork = (message) => {
    networkNotice = message;
    if (webviewReady) {
      nextWebview.postMessage({ type: "pixelrunner.native.notice", message });
      networkNotice = "";
    }
  };
  const networkReady = startPanelNetwork?.(reportNetwork).catch(() => {
    reportNetwork("像素起子内置联网加速组件未就绪，已自动回退为 Photoshop 原生直连。");
  });

  const onMessage = (event) => {
    const origin = String(event?.origin || "");
    if (event?.source && event.source !== nextWebview) return;
    // Keep remote WebView content away from the host's network and document bridge.
    if (origin && origin !== "null" && !/^(?:plugin|file|uxp):/i.test(origin)) return;
    const payload = event && event.data;
    if (!payload || typeof payload !== "object") return;

    if (payload.type === "pixelrunner.webview.failed") {
      webviewReady = false;
      onViewChange(null);
      setHostStatus(`工作台初始化失败：${payload.message || "请重新加载插件"}`, "error");
      return;
    }
    if (payload.type === "pixelrunner.webview.ready") {
      webviewReady = true;
      onViewChange(nextWebview);
      setHostStatus("像素起子 WebView 已就绪", "success");
      document.body.classList.add("webview-ready");
      if (networkNotice) reportNetwork(networkNotice);
      return;
    }

    if (payload.type === "pixelrunner.webview.log") {
      if (payload.level === "error") {
        console.error("[PixelRunner/WebView]", payload.message || payload);
      } else {
        console.log("[PixelRunner/WebView]", payload.message || payload);
      }
      return;
    }

    if (typeof payload.method === "string" && "id" in payload) {
      const needsNetwork = /^(?:runninghub\.|thirdParty\.(?!gemini\.readTempPreview)|updater\.|photoshop\..*FromUrl$|comfyui\.(?:connect|fetch|list|load|submit|poll|cancel|free|clear|restart|saveImage))/.test(payload.method) ||
        (payload.method === "bridge.fetchImageData" && !payload.args?.[0]?.filePath);
      if (networkReady && needsNetwork) void networkReady.then(() => handleBridgeRequest(payload, nextWebview));
      else void handleBridgeRequest(payload, nextWebview);
    }
  };

  const unbindWindow = registerListener(window, "message", onMessage);
  const unbindView = registerListener(nextWebview, "message", onMessage);

  setHostStatus("像素起子 WebView 已挂载，等待就绪信号...", "info");
  return () => { unbindWindow(); unbindView(); };
}

export function setupPanel(disposeNetwork) {
  const looksLikeBrowserPreview =
    typeof window !== "undefined" &&
    typeof location !== "undefined" &&
    String(location.protocol || "").toLowerCase() === "file:";

  const onDomReady = (callback) => {
    if (document.readyState === "interactive" || document.readyState === "complete") {
      callback();
      return;
    }
    document.addEventListener("DOMContentLoaded", callback, { once: true });
  };

  if (looksLikeBrowserPreview) {
    onDomReady(() => {
      setHostStatus("This is the UXP host shell. Open app.html in a browser for UI preview.", "warning");
    });
    return;
  }

  let visible = true, view, monitor, unmount;
  function syncVisibility() {
    if (!view) return;
    monitor ??= createDocumentMonitor(require("photoshop"), view);
    monitor.setVisible(visible && !document.hidden);
  }
  function destroyMonitor() {
    visible = false;
    const cleanup = monitor?.dispose();
    monitor = null;
    return cleanup;
  }
  const unbindVisibility = registerListener(document, "visibilitychange", syncVisibility);
  if (typeof require === "function") {
    try {
      require("uxp").entrypoints?.setup({
        panels: {
          mainPanel: {
            show() { visible = true; syncVisibility(); },
            hide() { visible = false; monitor?.setVisible(false); },
            destroy: destroyMonitor
          }
        },
        plugin: {
          destroy() {
            unbindVisibility();
            unmount?.();
            disposeNetwork?.();
            view = null;
            return destroyMonitor();
          }
        }
      });
    } catch (error) {
      console.warn("[PixelRunner/Host] entrypoints.setup skipped:", error?.message || error);
    }
  }
  onDomReady(() => {
    setHostStatus("正在挂载像素起子 WebView...", "info");
    void settingsStorage.hydrateMirror();
    void scheduleStaleTempFileCleanup();
    unmount = mountWebView(target => {
      view = target;
      monitor?.setVisible(false); // A reloaded WebView needs a fresh initial snapshot.
      syncVisibility();
    });
  });
}
