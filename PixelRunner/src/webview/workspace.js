import { createSubmissionQueue, isLocalQueuedTask, isTaskRemoteCompleteStatus, isTaskTerminalStatus, retainTaskHistory, sortRunningTasks } from "./task-scheduler.js";
import { encodeLocalImageAsJpeg } from "./local-image.js";
import { samplePlacementReference } from "./placement-reference.js";
import { CAPTURE_PREVIEW_MAX_DIMENSION, CAPTURE_RESOLUTION_LIMITS } from "../shared/capture-resolution.js";
import { formatImageAssetMeta } from "./image-asset-meta.js";
import { getRunningHubChargeStatusLabel, recheckRunningHubTaskCharge } from "./runninghub-charge.js";
import { normalizeRunningHubStep, parseRunningHubNumber } from "../shared/runninghub-progress.js";
import { getNativeCloudErrorHint, getRunningHubSafeError, normalizeRunningHubErrorCode } from "../shared/runninghub-error-hints.js";
import { isEnglish, pickLocaleText, t } from "../shared/i18n.js";
import { getThirdPartyGenerationTimeoutMs, GRS_UPLOAD_REQUEST_TIMEOUT_MS } from "../shared/third-party-timeout.js";
import { stageBlobForPlacement, cachePanelResult } from "./placement-transfer.js";
import { saveLocalOriginal } from "./recover-original.js";
import { grayInstruction } from "./relight-scene.js";
import { cleanLogText } from "./workspace-log.js";
import {
  getMidjourneyProtocol, getMomoMidjourneyReferenceLinks, getMomoReferenceUrls,
  isMomoChannel, MOMO_MJ_REFERENCES, normalizeMomoEndpoint
} from "../shared/gemini-config.js";

(function initWorkspaceModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const RUN_BUTTON_COOLDOWN_MS = 600;
  const COMPLETED_TASK_LIMIT = 24;
  const TASK_TRACKING_INTERVAL_MS = 15000;
  const TASK_TRACKING_MAX_TEMP_FAILURES = 6;
  const AUTO_PLACEMENT_MAX_TEMP_FAILURES = 8;
  const AUTO_PLACEMENT_BLOCKED_MAX_WAIT_MS = 120000;
  const AUTO_PLACEMENT_RETRY_DELAYS_MS = Object.freeze([2000, 4000, 7000, 10000]);
  const RESULT_DOWNLOAD_MAX_TEMP_FAILURES = 4;
  const RESULT_DOWNLOAD_RETRY_DELAYS_MS = Object.freeze([5000, 15000, 30000]);
  const RUNNINGHUB_TASK_DETAIL_URLS = {
    cn: "https://www.runninghub.cn/bill-task",
    global: "https://www.runninghub.ai/bill-task"
  };
  const GRS_CONSUMPTION_LOG_URL = "https://grsai.ai/zh/dashboard/consumption-log";
  const MODAL_CLOSE_ANIMATION_MS = 180;
  let runButtonCooldownUntil = 0;
  let taskTickerHandle = 0;
  let progressReadPending = false;
  let accountRefreshTimer = 0;
  const thirdPartyAccountRefreshPromises = new Map();
  let autoPlacementRetryTimer = 0;
  let autoPlacementRetryDueAt = 0;
  let autoPlacementProcessing = false;
  let resultDownloadRetryTimer = 0;
  let resultDownloadRetryDueAt = 0;
  let resultDownloadProcessing = false;
  let captureInProgress = false;
  let captureInFlightCount = 0;
  const taskTrackingTimers = new Map();
  const pendingMomoTasks = new Map();
  let pendingMomoWrite = Promise.resolve();
  const pendingAutoPlacements = new Map();
  const pendingResultDownloads = new Map();
  const submissions = createSubmissionQueue();
  let preparingSubmission = false;
  let runSubmissionFlushScheduled = false;
  let quickMorePopoverOpen = false;

  function getImageCaptureResolution() {
    return modules.state.state.settings?.captureResolution || "native";
  }

  function getCaptureResolutionTitle(resolution) {
    const label = resolution === "native" ? pickLocaleText("原生", "Native") : resolution.toUpperCase();
    return `${pickLocaleText("捕获分辨率", "Capture resolution")} · ${label}`;
  }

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

  function isImageInput(input) {
    const type = String((input && input.type) || "").trim().toLowerCase();
    return type === "image" || type === "file";
  }

  function getNumericInputKind(input, rawValue = undefined) {
    if (!input || typeof input !== "object") return "";
    const typeMarker = String((input.type || input.fieldType) || "").trim().toLowerCase();
    if (!typeMarker) return "";
    if (/(^|[^a-z])(int|integer)([^a-z]|$)/.test(typeMarker)) return "int";
    if (/(^|[^a-z])(float|double|decimal)([^a-z]|$)/.test(typeMarker)) return "float";
    if (typeMarker !== "number") return "";

    const precision = Number(input.precision ?? input.decimals);
    if (Number.isFinite(precision)) return precision > 0 ? "float" : "int";

    const explicitStep = Number(input.step);
    if (Number.isFinite(explicitStep) && explicitStep > 0) {
      return Number.isInteger(explicitStep) ? "int" : "float";
    }

    const numericCandidates = [rawValue, input.default, input.min, input.max];
    if (numericCandidates.some((candidate) => {
      const num = Number(candidate);
      return Number.isFinite(num) && !Number.isInteger(num);
    })) {
      return "float";
    }

    return "int";
  }

  function isNumericInput(input, rawValue = undefined) {
    return Boolean(getNumericInputKind(input, rawValue));
  }

  function isFloatNumericInput(input, rawValue = undefined) {
    const kind = getNumericInputKind(input, rawValue);
    return kind === "float";
  }

  function isIntegerNumericInput(input, rawValue = undefined) {
    const kind = getNumericInputKind(input, rawValue);
    return kind === "int";
  }

  function isNumericInputInterimValue(value) {
    const text = String(value ?? "").trim();
    return text === "" || /^[+-]$/.test(text) || /^[+-]?\.$/.test(text) || /^[+-]?\d+\.$/.test(text);
  }

  function normalizeNumericValue(input, rawValue) {
    const kind = getNumericInputKind(input, rawValue);
    if (!kind) return rawValue;
    if (typeof rawValue === "number") {
      if (!Number.isFinite(rawValue)) return "";
      return kind === "int" ? Math.round(rawValue) : rawValue;
    }

    const text = String(rawValue ?? "").trim();
    if (!text) return "";
    if (isNumericInputInterimValue(text)) return text;
    const numericValue = Number(text);
    if (!Number.isFinite(numericValue)) return text;
    return kind === "int" ? Math.round(numericValue) : numericValue;
  }

  function formatNumericInputValue(input, rawValue) {
    const normalizedValue = normalizeNumericValue(input, rawValue);
    if (normalizedValue === "" || isNumericInputInterimValue(normalizedValue)) {
      return String(normalizedValue ?? "");
    }
    if (typeof normalizedValue === "number") {
      return isFloatNumericInput(input, rawValue) ? String(normalizedValue) : String(normalizedValue);
    }
    const parsed = Number(normalizedValue);
    if (!Number.isFinite(parsed)) return String(normalizedValue ?? "");
    return isFloatNumericInput(input, rawValue) ? String(parsed) : String(Math.round(parsed));
  }

  function getNumericInputStep(input, rawValue = undefined) {
    const explicitStep = Number(input && input.step);
    if (Number.isFinite(explicitStep) && explicitStep > 0) return explicitStep;
    return isFloatNumericInput(input, rawValue) ? 0.1 : 1;
  }

  function getNormalizedFieldValue(input, rawValue) {
    if (isImageInput(input)) return rawValue;
    if (isNumericInput(input)) return normalizeNumericValue(input, rawValue);
    if (input && (input.type === "boolean" || input.type === "switch" || input.type === "checkbox")) {
      return Boolean(rawValue);
    }
    return rawValue;
  }

  function isPromptField(input) {
    return modules.state.isPromptLikeInput(input) && !isImageInput(input);
  }

  function isPrimaryPromptField(input) {
    if (modules.state.isThirdPartyApp(modules.state.state.currentApp)) {
      return String((input && input.key) || "") === "prompt";
    }
    if (!isPromptField(input) || !modules.aiOptimize || typeof modules.aiOptimize.getPrimaryPromptInput !== "function") {
      return false;
    }
    const primaryPrompt = modules.aiOptimize.getPrimaryPromptInput(modules.state.state.currentApp);
    return Boolean(primaryPrompt && String(primaryPrompt.key || "") === String((input && input.key) || ""));
  }

  function hasImageAsset(asset) {
    return Boolean(
      asset &&
        typeof asset === "object" &&
        (
          ((asset.dataUrl || "").trim() ||
            (asset.base64 || "").trim() ||
            (asset.url || "").trim() ||
            (asset.uploadDataUrl || "").trim() ||
            (asset.uploadBase64 || "").trim())
        )
    );
  }

  function hasImageFieldValue(value) {
    if (hasImageAsset(value)) return true;
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return true;
    if (typeof value === "string") {
      const text = value.trim();
      return Boolean(text && (/^https?:\/\//i.test(text) || /^data:[^;,]+;base64,/i.test(text)));
    }
    if (value && typeof value === "object") {
      return Boolean(
        (typeof value.dataUrl === "string" && value.dataUrl.trim()) ||
        (typeof value.base64 === "string" && value.base64.trim()) ||
        (typeof value.url === "string" && value.url.trim())
      );
    }
    return false;
  }

  function findImageInputs(app) {
    return (Array.isArray(app && app.inputs) ? app.inputs : []).filter(isImageInput);
  }

  function getResultDefaultLayerName(result) {
    const state = modules.state.state;
    const appName = String((result && result.appName) || (state.lastResult && state.lastResult.appName) || (state.currentApp && state.currentApp.name) || "Result").trim();
    return `像素起子 - ${appName}`;
  }

  function formatSelectionLabel(selectionBounds) {
    if (!selectionBounds) return "整张文档";
    const width = Math.max(0, Number(selectionBounds.right) - Number(selectionBounds.left));
    const height = Math.max(0, Number(selectionBounds.bottom) - Number(selectionBounds.top));
    return `${Math.round(width)}x${Math.round(height)}`;
  }

  function formatDocumentLabel(docInfo) {
    if (!docInfo || !docInfo.hasActiveDocument) return "无活动文档";
    const title = String(docInfo.title || "Untitled");
    const documentId = Number(docInfo.documentId) || 0;
    const sizeText =
      Number.isFinite(Number(docInfo.width)) && Number.isFinite(Number(docInfo.height))
        ? ` ${Math.round(Number(docInfo.width))}x${Math.round(Number(docInfo.height))}`
        : "";
    return `${title} (#${documentId})${sizeText}`;
  }

  function cloneSelectionBounds(bounds) {
    if (!bounds || typeof bounds !== "object") return null;
    const left = Number(bounds.left);
    const top = Number(bounds.top);
    const right = Number(bounds.right);
    const bottom = Number(bounds.bottom);
    if (![left, top, right, bottom].every(Number.isFinite)) return null;
    if (right <= left || bottom <= top) return null;
    return { left, top, right, bottom };
  }

  function cloneDocumentInfo(docInfo) {
    if (!docInfo || typeof docInfo !== "object") return null;
    return {
      ...docInfo,
      selectionBounds: cloneSelectionBounds(docInfo.selectionBounds)
    };
  }

  function getDocumentCanvasBounds(docInfo) {
    if (!docInfo || typeof docInfo !== "object") return null;
    const width = Number(docInfo.width);
    const height = Number(docInfo.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
    return {
      left: 0,
      top: 0,
      right: width,
      bottom: height
    };
  }

  function getImageCaptureSettings() {
    const captureResolution = getImageCaptureResolution();
    const maxDimension = CAPTURE_RESOLUTION_LIMITS[captureResolution];
    return {
      maxDimension,
      previewMaxDimension: CAPTURE_PREVIEW_MAX_DIMENSION,
      forceMaxDimension: maxDimension > 0,
      quality: modules.state.state.imageCapture.quality,
      captureResolution
    };
  }

  function cloneSelectionMask(mask) {
    if (!mask || typeof mask !== "object") return null;
    const placementMaskDataUrl = String(mask.placementMaskDataUrl || "").trim();
    if (!placementMaskDataUrl) return null;
    return {
      selectionBounds: cloneSelectionBounds(mask.selectionBounds),
      contextBounds: cloneSelectionBounds(mask.contextBounds),
      selectionPadding: Number(mask.selectionPadding) || 0,
      maskExpansion: Number(mask.maskExpansion) || 0,
      feather: Number(mask.feather) || 0,
      maskShape: String(mask.maskShape || "unknown"),
      placementMaskDataUrl,
      maskedPreviewDataUrl: String(mask.maskedPreviewDataUrl || "")
    };
  }

  function cloneCaptureAsset(asset) {
    if (!hasImageAsset(asset)) return null;
    const selectionMask = cloneSelectionMask(asset.selectionMask);
    return {
      assetId: String(asset.assetId || ""),
      capturedAt: Number(asset.capturedAt) || 0,
      capturedFromSelection: Boolean(asset.capturedFromSelection),
      kind: String(asset.kind || "captured-document-image"),
      source: String(asset.source || "photoshop-document"),
      documentId: Number(asset.documentId) || null,
      document: cloneDocumentInfo(asset.document),
      selectionBounds: cloneSelectionBounds(asset.selectionBounds),
      ...(selectionMask ? { selectionMask } : {}),
      width: Number(asset.width) || null,
      height: Number(asset.height) || null,
      originalWidth: Number(asset.originalWidth) || null,
      originalHeight: Number(asset.originalHeight) || null,
      quality: Number(asset.quality) || null,
      maxDimension: Number(asset.maxDimension) || null,
      mimeType: String(asset.mimeType || "image/jpeg"),
      dataUrl: String(asset.dataUrl || ""),
      base64: String(asset.base64 || ""),
      url: String(asset.url || ""),
      uploadMimeType: String(asset.uploadMimeType || asset.mimeType || "image/jpeg"),
      uploadDataUrl: String(asset.uploadDataUrl || ""),
      uploadBase64: String(asset.uploadBase64 || ""),
      uploadBytes: Number(asset.uploadBytes) || null,
      uploadWidth: Number(asset.uploadWidth) || null,
      uploadHeight: Number(asset.uploadHeight) || null,
      uploadQuality: Number(asset.uploadQuality) || null,
      uploadQualityMax: Number(asset.uploadQualityMax) || null,
      uploadTargetBytes: Number(asset.uploadTargetBytes) || null,
      uploadHardLimitBytes: Number(asset.uploadHardLimitBytes) || null,
      compressionAttempts: Array.isArray(asset.compressionAttempts)
        ? asset.compressionAttempts.map((attempt) => ({
            quality: Number(attempt && attempt.quality) || null,
            bytes: Number(attempt && attempt.bytes) || null,
            width: Number(attempt && attempt.width) || null,
            height: Number(attempt && attempt.height) || null
          }))
        : []
    };
  }

  function getImageAssetPreviewSrc(asset) {
    if (!asset || typeof asset !== "object") return "";
    const maskedPreviewDataUrl = String(asset.selectionMask && asset.selectionMask.maskedPreviewDataUrl || "").trim();
    if (maskedPreviewDataUrl) return maskedPreviewDataUrl;
    const dataUrl = String(asset.dataUrl || "").trim();
    if (dataUrl) return dataUrl;
    const base64 = String(asset.base64 || "").trim();
    if (base64) {
      const mimeType = String(asset.mimeType || "image/jpeg").trim() || "image/jpeg";
      return `data:${mimeType};base64,${base64}`;
    }
    const uploadDataUrl = String(asset.uploadDataUrl || "").trim();
    if (uploadDataUrl) return uploadDataUrl;
    const uploadBase64 = String(asset.uploadBase64 || "").trim();
    if (uploadBase64) {
      const uploadMimeType = String(asset.uploadMimeType || asset.mimeType || "image/jpeg").trim() || "image/jpeg";
      return `data:${uploadMimeType};base64,${uploadBase64}`;
    }
    return String(asset.url || "").trim();
  }

  function buildImageInputPayloadValue(asset) {
    if (!asset || typeof asset !== "object") return asset;
    const uploadDataUrl = String(asset.uploadDataUrl || "").trim();
    const uploadBase64 = String(asset.uploadBase64 || "").trim();
    const uploadMimeType = String(asset.uploadMimeType || asset.mimeType || "image/jpeg").trim() || "image/jpeg";
    const previewDataUrl = String(asset.dataUrl || "").trim();
    const previewBase64 = String(asset.base64 || "").trim();
    const payloadValue = {
      dataUrl: uploadDataUrl || previewDataUrl,
      base64: uploadBase64 || previewBase64,
      url: String(asset.url || "").trim(),
      mimeType: uploadMimeType,
      width: Number(asset.uploadWidth) || Number(asset.originalWidth) || Number(asset.width) || null,
      height: Number(asset.uploadHeight) || Number(asset.originalHeight) || Number(asset.height) || null,
      bytes: Number(asset.uploadBytes) || null,
      quality: Number(asset.uploadQuality) || null
    };
    return payloadValue;
  }

  function getImageInputMarker(input) {
    return `${(input && input.key) || ""} ${(input && input.label) || ""} ${(input && input.name) || ""} ${(input && input.fieldName) || ""}`
      .toLowerCase();
  }

  function getImageInputRole(input) {
    return String((input && input.role) || "").trim().toLowerCase();
  }

  function getImageInputEmptyBehavior(input) {
    return String((input && (input.emptyBehavior || input.emptyBehaviour || input.emptyPolicy || input.onEmpty)) || "")
      .trim()
      .toLowerCase();
  }

  function isMainImageInput(input) {
    return getImageInputRole(input) === "primary" || /(主图|主输入|原图|底图|主体图|main|primary|source|base)/i.test(getImageInputMarker(input));
  }

  function isControlImageInput(input) {
    return /(遮罩|蒙版|控制图|姿态|深度|法线|线稿|边缘|mask|control|pose|depth|normal|canny|edge|lineart|scribble|sketch|seg|segmentation|openpose)/i.test(getImageInputMarker(input));
  }

  function normalizePayloadInputs(app, formValues) {
    const inputs = Array.isArray(app && app.inputs) ? app.inputs : [];
    const source = formValues && typeof formValues === "object" ? formValues : {};
    const out = { ...source };
    inputs.forEach((input) => {
      const key = String((input && input.key) || "").trim();
      if (!key || !(key in out)) return;
      if (!isImageInput(input)) return;
      out[key] = buildImageInputPayloadValue(out[key]);
    });
    inputs.forEach((input) => {
      if (!isNumericInput(input)) return;
      const key = String((input && input.key) || "").trim();
      if (!key || !(key in out)) return;
      out[key] = normalizeNumericValue(input, out[key]);
    });
    return out;
  }

  function createCaptureAssetId() {
    return `capture-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function getCaptureAssets() {
    return Array.isArray(modules.state.state.imageCapture.assets)
      ? modules.state.state.imageCapture.assets.filter(hasImageAsset)
      : [];
  }

  function pushCapturedAsset(asset) {
    const state = modules.state.state;
    const nextAsset = cloneCaptureAsset({
      ...asset,
      assetId: asset && asset.assetId ? asset.assetId : createCaptureAssetId(),
      capturedAt: Number(asset && asset.capturedAt) > 0 ? Number(asset.capturedAt) : Date.now()
    });
    if (!nextAsset) return null;
    state.imageCapture.assets = [
      nextAsset,
      ...getCaptureAssets().filter((item) => String(item.assetId || "") !== String(nextAsset.assetId || ""))
    ].slice(0, 12);
    state.imageCapture.selectedAssetId = String(nextAsset.assetId || "");
    state.imageCapture.asset = nextAsset;
    return nextAsset;
  }

  function clearImageInputValue(key) {
    const values = modules.state.state.formValues;
    values[key] = null;
    renderWorkspace();
  }

  function logImageCaptureTrace(message, data = null) {
    const detail = data && typeof data === "object" ? ` ${JSON.stringify(data)}` : "";
    modules.ui.logToWorkspace(`[图像捕获] ${message}${detail}`, "info");
  }

  async function captureAndAssignToInput(key) {
    logImageCaptureTrace("开始写入字段", { key });
    const asset = await captureCurrentDocumentImage();
    modules.state.state.formValues[key] = cloneCaptureAsset(asset);
    logImageCaptureTrace("字段写入完成", {
      key,
      width: asset && asset.width ? asset.width : null,
      height: asset && asset.height ? asset.height : null,
      capturedFromSelection: Boolean(asset && asset.capturedFromSelection)
    });
    renderWorkspace();
    return asset;
  }

  function readImageFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取本地图片失败，请重新选择图片。"));
      reader.readAsDataURL(file);
    });
  }

  function loadImageElement(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("无法解析所选图片，请选择常见图片格式。"));
      image.src = source;
    });
  }

  async function buildLocalImageAsset(file) {
    const sourceDataUrl = String(file && file.dataUrl || "") || await readImageFileAsDataUrl(file);
    const image = await loadImageElement(sourceDataUrl);
    const settings = getImageCaptureSettings();
    const encoded = encodeLocalImageAsJpeg(image, settings);
    const mimeType = "image/jpeg";
    return {
      assetId: modules.runtime.createId("local-image"),
      capturedAt: Date.now(),
      capturedFromSelection: false,
      kind: "local-image-file",
      source: "local-file",
      width: encoded.width,
      height: encoded.height,
      originalWidth: encoded.originalWidth,
      originalHeight: encoded.originalHeight,
      quality: encoded.quality,
      maxDimension: settings.maxDimension,
      mimeType,
      dataUrl: encoded.dataUrl,
      base64: encoded.base64,
      uploadMimeType: mimeType,
      uploadDataUrl: encoded.dataUrl,
      uploadBase64: encoded.base64,
      uploadBytes: encoded.bytes,
      uploadWidth: encoded.width,
      uploadHeight: encoded.height,
      uploadQuality: encoded.quality,
      uploadQualityMax: encoded.qualityMax,
      uploadTargetBytes: encoded.targetBytes,
      uploadHardLimitBytes: encoded.hardLimitBytes,
      compressionAttempts: encoded.attempts
    };
  }

  async function applyLocalImageFile(key, file) {
    if (!key || !file) return;
    try {
      const asset = await buildLocalImageAsset(file);
      modules.state.state.formValues[key] = cloneCaptureAsset(asset);
      renderWorkspace();
      modules.ui.logToWorkspace(`已从本地载入图像：${file.name || key} (${asset.originalWidth}x${asset.originalHeight})`, "success");
    } catch (error) {
      modules.ui.logToWorkspace(`本地图片读取失败：${error.message}`, "error");
    }
  }

  async function handleLocalImageFile(input) {
    await applyLocalImageFile(
      input && input.getAttribute("data-local-image-key"),
      input && input.files && input.files[0]
    );
  }

  function renderImageInputArea() {
    const runtime = modules.runtime;
    const state = modules.state.state;
    const imageInputContainer = runtime.getById("imageInputContainer");
    if (!imageInputContainer) return;

    const imageInputs = findImageInputs(state.currentApp);
    imageInputContainer.hidden = true;
    if (state.workspaceMode === "quick" || state.workspaceMode === "comfyui" || !state.currentApp) {
      imageInputContainer.innerHTML = "";
      return;
    }

    if (imageInputs.length === 0) {
      imageInputContainer.innerHTML = "";
      imageInputContainer.hidden = true;
      return;
    }

    imageInputContainer.innerHTML = "";
  }

  function renderImageField(input) {
    const runtime = modules.runtime;
    const state = modules.state.state;
    const key = String(input.key || "").trim();
    const label = runtime.escapeHtml(input.label || input.name || key);
    const asset = state.formValues[key];
    const hasAssignedAsset = hasImageAsset(asset);
    const previewSrc = getImageAssetPreviewSrc(asset);
    const captureLabel = hasAssignedAsset
      ? pickLocaleText("重新捕获", "Recapture")
      : pickLocaleText("捕获图像", "Capture");
    const hasSelectionMask = Boolean(asset && asset.selectionMask && asset.selectionMask.placementMaskDataUrl);
    const captureSource = hasAssignedAsset
      ? (asset.source === "local-file"
          ? pickLocaleText("来源：本地文件", "Source: Local file")
          : hasSelectionMask
            ? pickLocaleText("来源：Photoshop 不规则选区", "Source: Irregular selection")
            : asset.capturedFromSelection
              ? pickLocaleText("来源：Photoshop 当前选区", "Source: Active selection")
              : pickLocaleText("来源：Photoshop 当前文档", "Source: Active document"))
      : pickLocaleText("点击捕获 Photoshop 图像", "Click to capture from Photoshop");
    const captureMeta = hasAssignedAsset
      ? formatImageAssetMeta(asset)
      : "";
    const requiredMark = input.required ? '<span class="field-required">*</span>' : "";
    const clearLabel = pickLocaleText("清空", "Clear");
    const clickCaptureLabel = pickLocaleText("点击捕获", "Capture");
    const localLabel = pickLocaleText("本地", "Local");
    const captureResolution = getImageCaptureResolution();
    const resolutionLabel = pickLocaleText("捕获分辨率", "Capture resolution");
    const settingsTitle = runtime.escapeHtml(getCaptureResolutionTitle(captureResolution));

    return `
      <div class="field dynamic-field image-field">
        <div class="image-binding-card image-capture-field-card" data-action="capture-field-image" data-form-key="${runtime.escapeHtml(key)}" tabindex="0" role="group" aria-label="${label}">
          <div class="image-capture-stage ${hasAssignedAsset ? "image-capture-stage-filled" : "image-capture-stage-empty"}" data-image-drop-zone="true" data-form-key="${runtime.escapeHtml(key)}">
            <div class="image-capture-stage-corners">
              <span class="image-capture-corner-label">${label}${requiredMark}</span>
              <div class="image-capture-corner-actions">
                <button class="mini-btn image-capture-settings-btn" type="button" data-action="toggle-capture-resolution" title="${settingsTitle}" aria-label="${settingsTitle}" aria-expanded="false">
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 7h8m5 0h5M3 17h3m5 0h10"></path><circle cx="13.5" cy="7" r="2.5"></circle><circle cx="8.5" cy="17" r="2.5"></circle></svg>
                  <span class="image-capture-resolution-badge">${captureResolution === "native" ? "" : runtime.escapeHtml(captureResolution.toUpperCase())}</span>
                </button>
                <button class="mini-btn image-capture-clear-btn" type="button" data-action="clear-captured-image" data-form-key="${runtime.escapeHtml(key)}" ${hasAssignedAsset ? "" : "disabled"}>${clearLabel}</button>
              </div>
            </div>
            <div class="image-capture-settings-popover" hidden>
              <div class="image-capture-settings-panel" role="group" aria-label="${resolutionLabel}">
                <div class="image-capture-settings-head">
                  <strong>${resolutionLabel}</strong>
                  <button class="image-capture-settings-close" type="button" data-action="close-capture-resolution" aria-label="${pickLocaleText("关闭", "Close")}">×</button>
                </div>
                <div class="image-capture-resolution-choices">
                  ${Object.entries(CAPTURE_RESOLUTION_LIMITS).map(([value, limit]) => `
                    <button class="image-capture-resolution-choice" type="button" data-resolution="${value}" aria-pressed="${captureResolution === value}">
                      <strong>${limit ? value.toUpperCase() : pickLocaleText("原生", "Native")}</strong>
                      <span>${limit ? `≤ ${limit} px` : pickLocaleText("原始尺寸", "Original")}</span>
                    </button>
                  `).join("")}
                </div>
                <div class="image-capture-settings-hint">${pickLocaleText("长边上限 · 下次捕获或导入生效", "Max edge for new captures and imports")}</div>
              </div>
            </div>
            ${
              hasAssignedAsset && previewSrc
                ? `<div class="image-capture-preview"><img src="${runtime.escapeHtml(previewSrc)}" alt="${label}" /></div>`
                : `
                  <div class="image-capture-stage-empty-inner">
                    <div class="image-capture-stage-icon">↑</div>
                    <div class="image-capture-stage-text">${clickCaptureLabel}</div>
                  </div>
                `
            }
            <div class="inline-actions image-capture-stage-actions">
              <button class="mini-btn image-capture-primary-btn" type="button" data-action="capture-field-image" data-form-key="${runtime.escapeHtml(key)}">${captureLabel}</button>
            </div>
            <button class="mini-btn image-capture-local-btn" type="button" data-action="select-local-image" data-form-key="${runtime.escapeHtml(key)}">${localLabel}</button>
            <input class="local-image-file-input" type="file" accept="image/*" data-local-image-key="${runtime.escapeHtml(key)}" hidden />
          </div>
          <div class="image-capture-stage-note">${runtime.escapeHtml(captureSource)}${captureMeta ? ` · ${runtime.escapeHtml(captureMeta)}` : ""}</div>
        </div>
        ${input.warning ? `<span class="dynamic-field-hint mj-v9-warning" role="status">${runtime.escapeHtml(input.warning)}</span>` : ""}
        ${input.hint ? `<span class="dynamic-field-hint">${runtime.escapeHtml(input.hint)}</span>` : ""}
      </div>
    `;
  }

  function formatPromptLengthHint(value) {
    const text = String(value || "");
    const length = modules.templates.getTextLength(text);
    const tail = modules.templates.getTailPreview(text, 24);
    const hintText = pickLocaleText(
      "长度 {length} 字符 | 末尾预览 {tail}",
      "{length} chars | End: {tail}",
      { length, tail }
    );
    return {
      text: hintText,
      warning: length >= modules.templates.PROMPT_WARN_CHARS
    };
  }

  function renderPromptHint(value, options = {}) {
    const info = formatPromptLengthHint(value);
    return `<div class="prompt-length-hint ${info.warning ? "is-warning" : ""}" ${options.hidden ? "hidden" : ""}>${modules.runtime.escapeHtml(info.text)}</div>`;
  }

  function renderFieldHint(input) {
    const hint = String(input && (input.hint || input.description || "") || "").trim();
    return hint ? `<span class="field-hint dynamic-field-hint">${modules.runtime.escapeHtml(hint)}</span>` : "";
  }

  function renderAppMeta(app) {
    const runtime = modules.runtime;
    if (!app) {
      return `<div class="workspace-app-placeholder">${runtime.escapeHtml(pickLocaleText("请先点击右侧切换应用", "Click Switch to choose an app"))}</div>`;
    }
    if (modules.state.isThirdPartyApp(app)) {
      const descriptor = modules.state.getThirdPartyProviderDescriptor();
      const selectedModel = modules.state.state.formValues?.model || descriptor.config.selectedModel || pickLocaleText("未选择模型", "No model");
      const tpTitle = pickLocaleText("第三方 API", "Third-Party API");
      const tpSettingsLabel = pickLocaleText("打开第三方设置", "Open Third-Party Settings");
      return `<div class="workspace-app-summary workspace-third-party-summary"><div class="workspace-third-party-copy"><div class="workspace-app-name">${runtime.escapeHtml(tpTitle)}</div><span class="workspace-quick-count">${runtime.escapeHtml(descriptor.shortLabel)} · ${runtime.escapeHtml(String(selectedModel))}</span></div><button class="mini-btn workspace-third-party-settings-btn" type="button" data-action="open-third-party-settings" title="${runtime.escapeHtml(tpSettingsLabel)}" aria-label="${runtime.escapeHtml(tpSettingsLabel)}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"></path><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.86 2.86-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21H9.55v-.1A1.7 1.7 0 0 0 8.4 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.86-2.86.06-.06A1.7 1.7 0 0 0 4 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H2V9.55h.3A1.7 1.7 0 0 0 4 8.4a1.7 1.7 0 0 0-.34-1.88l-.06-.06L6.46 3.6l.06.06A1.7 1.7 0 0 0 8.4 4a1.7 1.7 0 0 0 1-.6A1.7 1.7 0 0 0 9.8 2.3V2h4.05v.3A1.7 1.7 0 0 0 15 4a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.86 2.86-.06.06A1.7 1.7 0 0 0 19.4 8.4a1.7 1.7 0 0 0 .6 1 1.7 1.7 0 0 0 1.1.4h.3v4.05h-.3A1.7 1.7 0 0 0 19.4 15Z"></path></svg></button></div>`;
    }
    return `<div class="workspace-app-summary"><div class="workspace-app-name">${runtime.escapeHtml(modules.state.getAppDisplayName(app))}</div></div>`;
  }

  function getThirdPartyAccountKey(value = {}) {
    const provider = String(value.provider || "").trim() || "grs";
    const channelId = String(value.channelId || "").trim();
    const apiUrl = String(value.apiUrl || value.config && value.config.apiUrl || "").trim().replace(/\/+$/, "");
    return `${provider}:${channelId || apiUrl}`;
  }

  function getCurrentThirdPartyAccountPayload() {
    const descriptor = modules.state.getThirdPartyProviderDescriptor();
    return {
      provider: descriptor.id,
      providerLabel: descriptor.label,
      channelId: descriptor.channelId,
      apiUrl: descriptor.apiUrl,
      apiKey: String(descriptor.config && descriptor.config.apiKey || "").trim(),
      config: {
        ...(descriptor.config || {}),
        apiUrl: descriptor.apiUrl,
        channelId: descriptor.channelId
      }
    };
  }

  function getThirdPartyAccountSummary(payload = getCurrentThirdPartyAccountPayload()) {
    const summaries = modules.state.state.thirdPartyAccountSummaries || {};
    return summaries[getThirdPartyAccountKey(payload)] || null;
  }

  function setThirdPartyAccountSummary(payload, summary) {
    const state = modules.state.state;
    state.thirdPartyAccountSummaries = {
      ...(state.thirdPartyAccountSummaries || {}),
      [getThirdPartyAccountKey(payload)]: summary
    };
    return summary;
  }

  function renderWorkspaceAccountSummary() {
    const state = modules.state.state;
    const summaryEl = modules.runtime.getById("accountSummary");
    const balanceLabel = modules.runtime.getById("accountBalanceLabel");
    const balanceValue = modules.runtime.getById("accountBalanceValue");
    const secondaryLabel = modules.runtime.getById("accountPointsLabel");
    const secondaryValue = modules.runtime.getById("accountPointsValue");
    if (!summaryEl || !balanceLabel || !balanceValue || !secondaryLabel || !secondaryValue) return;

    modules.settings?.renderAccountRechargeActions?.();
    const showThirdParty = state.workspaceMode === "app" && modules.state.isThirdPartyApp(state.currentApp);
    if (!showThirdParty) {
      const account = state.accountSummary || {};
      const isGlobal = modules.state.normalizeRunningHubRegion(account.region || state.settings.runningHubRegion) === modules.state.RUNNINGHUB_REGIONS.GLOBAL;
      balanceLabel.textContent = "余额";
      secondaryLabel.textContent = "积分";
      const hasBalance = account.balance != null && Number.isFinite(Number(account.balance));
      balanceValue.textContent = hasBalance ? `${isGlobal ? "$" : ""}${Number(account.balance)}` : "--";
      secondaryValue.textContent = account.points != null && Number.isFinite(Number(account.points)) ? String(Number(account.points)) : "--";
      summaryEl.classList.toggle("is-empty", !hasBalance && account.points == null);
      summaryEl.classList.toggle("is-stale", account.stale === true);
      summaryEl.classList.toggle("is-error", !account.stale && Boolean(account.lastError));
      summaryEl.title = account.stale === true && account.updatedAt
        ? `显示上次成功查询的 RunningHub 余额与积分，更新时间 ${new Date(account.updatedAt).toLocaleTimeString()}。当前刷新失败：${account.lastError || "请检查网络后重试"}`
        : account.lastError
          ? `RunningHub 余额与积分查询失败：${account.lastError}`
          : "RunningHub 账户余额与积分";
      return;
    }

    summaryEl.classList.remove("is-stale");
    summaryEl.classList.remove("is-error");
    const payload = getCurrentThirdPartyAccountPayload();
    const descriptor = modules.state.getThirdPartyProviderDescriptor();
    const account = getThirdPartyAccountSummary(payload);
    balanceLabel.textContent = "余额";
    secondaryLabel.textContent = account && (account.unsupported || account.error)
      ? "状态"
      : String(account && account.secondaryLabel || "已用");
    balanceValue.textContent = account && account.loading ? "读取中" : account && account.ok ? String(account.balanceDisplay || "--") : "--";
    secondaryValue.textContent = account && account.loading
      ? "--"
      : account && account.ok
        ? String(account.secondaryDisplay || account.usedDisplay || "--")
        : account && account.unsupported
          ? "未提供"
          : account && account.error
            ? "失败"
            : "--";
    summaryEl.classList.toggle("is-empty", !(account && account.ok));
    summaryEl.title = account && account.error
      ? `${descriptor.label}：${account.error}`
      : account && account.updatedAt
        ? `${descriptor.label} · 余额更新时间 ${new Date(account.updatedAt).toLocaleTimeString()}`
        : `${descriptor.label} 额度`;
  }

  async function refreshThirdPartyAccountSummary(payload = getCurrentThirdPartyAccountPayload(), options = {}) {
    if (!payload || !modules.runtime.isPluginRuntime()) return null;
    const key = getThirdPartyAccountKey(payload);
    const current = getThirdPartyAccountSummary(payload);
    if (!options.force && current && current.ok && Date.now() - Number(current.updatedAt || 0) < 30000) {
      renderWorkspaceAccountSummary();
      return current;
    }
    if (!options.force && thirdPartyAccountRefreshPromises.has(key)) return thirdPartyAccountRefreshPromises.get(key);

    const provider = String(payload.provider || "").trim();

    setThirdPartyAccountSummary(payload, { ...(current || {}), ok: false, loading: true, error: "" });
    renderWorkspaceAccountSummary();
    const request = modules.runtime
      .callHost(`thirdParty.${provider}.fetchAccountStatus`, [payload], { timeoutMs: 18000 })
      .then((account) => setThirdPartyAccountSummary(payload, { ...account, loading: false, error: "" }))
      .catch((error) => {
        const failed = setThirdPartyAccountSummary(payload, {
          ok: false,
          loading: false,
          error: String(error && error.message || error || "余额读取失败"),
          updatedAt: Date.now()
        });
        if (!options.quiet) modules.ui.logToWorkspace(`${payload.providerLabel || "第三方 API"}余额读取失败：${failed.error}`, "warn");
        return failed;
      })
      .finally(() => {
        if (thirdPartyAccountRefreshPromises.get(key) === request) thirdPartyAccountRefreshPromises.delete(key);
        renderWorkspaceAccountSummary();
      });
    thirdPartyAccountRefreshPromises.set(key, request);
    return request;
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

  function isTaskCancellable(task) {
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

  function isTaskDeletable(task) {
    return Boolean(task && typeof task === "object" && isTaskTerminalStatus(task.status));
  }

  function isTaskPlacementRetryable(task) {
    return Boolean(
      task &&
      typeof task === "object" &&
      String(task.status || "").trim().toLowerCase() === "placement-failed" &&
      task.placementRetryable !== false &&
      !isTaskTargetDocumentUnavailable(task) &&
      (hasResultReference(task) || getValidTaskOutputs(task).length > 0)
    );
  }

  function isTaskTargetDocumentUnavailable(task) {
    return Boolean(
      task &&
      typeof task === "object" &&
      String(task.status || "").trim().toLowerCase() === "placement-failed" &&
      (
        String(task.placementErrorType || "").trim() === "target-document" ||
        isAutoPlacementTargetDocumentError(task.detail || task.errorMessage || "")
      ) &&
      hasResultReference(task)
    );
  }

  function getLocalResultPreview(value) {
    const src = String(value?.previewDataUrl || value?.src || "").trim();
    return /^(?:blob:|data:image\/[^;,]+;base64,)/i.test(src) ? src : "";
  }

  function hasResultReference(value) {
    return Boolean(
      value &&
      (String(value.outputUrl || value.url || "").trim() || String(value.dataUrl || "").trim() ||
        String(value.filePath || "").trim() || getLocalResultPreview(value))
    );
  }

  function getTaskRemoteId(task) {
    if (!task || typeof task !== "object") return "";
    return String(task.remoteTaskId || task.taskId || "").trim();
  }

  function isLocalTaskId(taskId) {
    return /^local-/i.test(String(taskId || "").trim());
  }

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

  function isTaskStatusErrorCode(message) {
    const text = String(message || "").trim();
    if (!text) return false;
    return /^[A-Z0-9_]*TASK_STATUS_ERROR[A-Z0-9_]*$/.test(text) || /^[A-Z0-9_]*(?:STATUS|TASK)_ERROR[A-Z0-9_]*$/.test(text);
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

  function getTaskActionLabel(task) {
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

  function isThirdPartyTaskRecord(task) {
    return Boolean(task && (["grs", "gemini"].includes(String(task.provider || "").trim()) || String(task.appName || "").trim() === "第三方 API"));
  }

  function isComfyTaskRecord(task) {
    return Boolean(task && String(task.provider || "").trim() === "comfyui");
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
    return Date.now() < runButtonCooldownUntil;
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

  function getTaskActivityStartedAt(task) {
    return Number(task && (task.submittedAt || task.createdAt || 0)) || 0;
  }

  function getTaskActivityFinishedAt(task, fallbackEnd = Date.now()) {
    if (!task || typeof task !== "object") return 0;
    const explicitEnd = Number(task.finishedAt || 0);
    if (explicitEnd > 0) return explicitEnd;
    if (isTaskTerminalStatus(task.status)) return Number(task.updatedAt || fallbackEnd) || fallbackEnd;
    return fallbackEnd;
  }

  function doTaskActivityWindowsOverlap(leftTask, rightTask, fallbackEnd = Date.now()) {
    const leftStart = getTaskActivityStartedAt(leftTask);
    const rightStart = getTaskActivityStartedAt(rightTask);
    if (!leftStart || !rightStart) return false;
    const leftEnd = getTaskActivityFinishedAt(leftTask, fallbackEnd);
    const rightEnd = getTaskActivityFinishedAt(rightTask, fallbackEnd);
    return leftStart <= rightEnd && rightStart <= leftEnd;
  }

  function getThirdPartyAccountSnapshot(payload) {
    const account = getThirdPartyAccountSummary(payload) || {};
    return {
      provider: String(payload && payload.provider || "").trim(),
      channelId: String(payload && payload.channelId || "").trim(),
      apiUrl: String(payload && payload.apiUrl || payload && payload.config && payload.config.apiUrl || "").trim(),
      balance: account.balance != null && Number.isFinite(Number(account.balance)) ? Number(account.balance) : null,
      used: account.used != null && Number.isFinite(Number(account.used)) ? Number(account.used) : null,
      currency: String(account.currency || "").trim(),
      unit: String(account.unit || "").trim(),
      updatedAt: Number(account.updatedAt) || 0
    };
  }

  function formatThirdPartyChargeValue(value, account) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return "";
    const currency = String(account && account.currency || "").toUpperCase();
    const unit = String(account && account.unit || "").trim();
    const digits = Math.abs(amount) >= 1 ? 2 : 4;
    const normalized = amount.toFixed(digits).replace(/\.?0+$/, "");
    if (currency === "USD") return `-$${normalized}`;
    if (currency === "CNY") return `-¥${normalized}`;
    if (currency === "TOKENS") return `-${Math.round(amount)} Tokens`;
    if (currency === "CREDITS") return `-${normalized} 积分`;
    return `-${unit ? `${unit} ` : ""}${normalized}`;
  }

  function hasOverlappingThirdPartyTask(task) {
    if (!task || !isThirdPartyTaskRecord(task)) return false;
    const taskId = String(task.taskId || "").trim();
    const provider = String(task.provider || "").trim();
    const apiUrl = String(task.apiUrl || "").trim().replace(/\/+$/, "");
    const now = Date.now();
    return getRunningTasks().some((item) => {
      if (!item || !isThirdPartyTaskRecord(item) || String(item.taskId || "").trim() === taskId) return false;
      if (String(item.provider || "").trim() !== provider) return false;
      if (String(item.apiUrl || "").trim().replace(/\/+$/, "") !== apiUrl) return false;
      return doTaskActivityWindowsOverlap(task, item, now);
    });
  }

  async function refreshThirdPartyAccountAndPatchTaskCharge(taskId, payload) {
    const normalizedTaskId = String(taskId || "").trim();
    if (!normalizedTaskId || !payload || !isThirdPartyRunPayload(payload)) return null;
    const task = getRunningTasks().find((item) => String(item.taskId || "") === normalizedTaskId) || null;
    const account = await refreshThirdPartyAccountSummary(payload, { quiet: true, force: true });
    if (!task || hasTaskChargeValue(task) || hasOverlappingThirdPartyTask(task) || !account || !account.ok) return null;
    const before = task.accountSnapshot && typeof task.accountSnapshot === "object" ? task.accountSnapshot : null;
    const beforeBalance = Number(before && before.balance);
    const afterBalance = Number(account.balance);
    if (!Number.isFinite(beforeBalance) || !Number.isFinite(afterBalance) || beforeBalance <= afterBalance) return null;
    const balanceCharge = Number((beforeBalance - afterBalance).toFixed(4));
    const chargeDisplay = formatThirdPartyChargeValue(balanceCharge, account);
    if (!chargeDisplay) return null;
    const patch = { charge: balanceCharge, balanceCharge, coinsCharge: null, chargeDisplay };
    upsertRunningTask({ taskId: normalizedTaskId, ...patch });
    return patch;
  }

  async function refreshPendingRunningHubTaskCharge(task, options = {}) {
    const { taskId, remoteTaskId, apiKey, region } = task;
    if (!remoteTaskId || !apiKey || !modules.runtime.isPluginRuntime()) return;
    const findPendingTask = () => getRunningTasks().find((item) =>
      item.taskId === taskId && item.remoteTaskId === remoteTaskId && item.apiKey === apiKey && item.region === region &&
      (item.chargePending === true || item.chargeState === "estimated")
    );
    const charge = await recheckRunningHubTaskCharge(modules.runtime, { apiKey, taskId: remoteTaskId, region }, findPendingTask, options);
    const current = findPendingTask();
    if (!charge || !current) return;
    if (current.chargeState === "estimated" && charge.chargeState === "unavailable") return;
    upsertRunningTask({
      ...current,
      charge: charge.balanceCharge,
      balanceCharge: charge.balanceCharge,
      coinsCharge: charge.coinsCharge,
      pointsCharge: charge.pointsCharge,
      chargePending: !charge.chargeDisplay,
      chargeState: charge.chargeState,
      chargeDisplay: charge.chargeDisplay
    });
    if (charge.chargeDisplay) scheduleAccountSummaryRefresh();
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

  function isPermanentTrackingErrorMessage(message) {
    const text = String(message || "").trim().toLowerCase();
    if (!text) return false;
    return (
      text.includes("api key") ||
      text.includes("apikey") ||
      text.includes("unauthorized") ||
      text.includes("forbidden") ||
      text.includes("access denied") ||
      text.includes("invalid token") ||
      text.includes("token is invalid") ||
      text.includes("taskid is missing") ||
      text.includes("task id is missing") ||
      text.includes("task not found") ||
      text.includes("not found") ||
      text.includes("does not exist") ||
      text.includes("unknown task") ||
      text.includes("unknown bridge method")
    );
  }

  function isTransientTaskErrorMessage(message) {
    if (getNativeCloudErrorHint(message)) return true;
    const text = String(message || "").trim().toLowerCase();
    if (!text) return false;
    if (isPermanentTrackingErrorMessage(text)) return false;
    return (
      text.includes("abort") ||
      text.includes("aborted") ||
      text.includes("timeout") ||
      text.includes("timed out") ||
      text.includes("超时") ||
      /\bhttp (?:408|429|5\d\d)\b/i.test(text) ||
      text.includes("network") ||
      text.includes("fetch failed") ||
      text.includes("failed to fetch") ||
      text.includes("load failed") ||
      text.includes("request failed (http 408)") ||
      text.includes("request failed (http 409)") ||
      text.includes("request failed (http 425)") ||
      text.includes("request failed (http 429)") ||
      /request failed \(http 5\d\d\)/.test(text) ||
      text.includes("econnreset") ||
      text.includes("enotfound") ||
      text.includes("etimedout") ||
      text.includes("socket") ||
      text.includes("temporarily unavailable")
    );
  }

  function shouldStopTrackingFromStatusResult(statusResult) {
    if (!statusResult || typeof statusResult !== "object") return false;
    if (hasResultReference(statusResult)) return false;
    if (statusResult.stillRunning || statusResult.failed) return false;
    return statusResult.ok === false;
  }

  function isThirdPartyRunPayload(payload) {
    return Boolean(payload && ["grs", "gemini"].includes(String(payload.provider || "").trim()));
  }

  function isNewApiMidjourneyImageTask(task) {
    return task?.provider === "gemini" && getMidjourneyProtocol(
      task.model || task.inputs?.model || task.config?.selectedModel,
      task.channelId || task.config?.channelId, task.apiUrl || task.config?.apiUrl,
      task.config?.apiFormat || task.apiFormat
    ) === "newapi-openai-images";
  }

  function isComfyRunPayload(payload) {
    return Boolean(payload && String(payload.provider || "").trim() === "comfyui");
  }

  function getTaskProviderLabel(payload) {
    if (isComfyRunPayload(payload)) return "ComfyUI";
    if (isNewApiMidjourneyImageTask(payload)) return "NewAPI Midjourney";
    if (String(payload && payload.provider || "").trim() === "gemini") {
      return String(payload && payload.providerLabel || "Gemini").trim() || "Gemini";
    }
    return isThirdPartyRunPayload(payload) ? "GRS" : "RunningHub";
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

  function getThirdPartyHostMethod(payload, action) {
    const provider = String(payload && payload.provider || "").trim() === "gemini" ? "gemini" : "grs";
    return `thirdParty.${provider}.${action}`;
  }

  function buildTaskStatusRequest(taskId, payload) {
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

  function scheduleAccountSummaryRefresh(delayMs = 1200) {
    if (!modules.runtime.isPluginRuntime()) return;
    if (!modules.settings || typeof modules.settings.refreshAccountSummary !== "function") return;
    if (accountRefreshTimer) window.clearTimeout(accountRefreshTimer);
    accountRefreshTimer = window.setTimeout(() => {
      accountRefreshTimer = 0;
      void modules.settings.refreshAccountSummary({ quiet: true, force: true });
    }, Math.max(0, Number(delayMs) || 0));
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
      return msg ? `<details class="running-task-platform-error"><summary>ComfyUI 详情</summary><div>${modules.runtime.escapeHtml(msg)}</div></details>` : "";
    }
    if (!isThirdPartyTaskRecord(task)) {
      if (task.errorCode == null && !task.platformErrorMessage && !task.platformErrorRaw) return "";
      const safe = getRunningHubSafeError(task.platformErrorMessage || task.errorMessage, task.errorCode, task.httpStatus);
      return `<details class="running-task-platform-error"><summary>安全错误详情${safe.errorCode == null ? "" : ` · ${modules.runtime.escapeHtml(safe.errorCode)}`}</summary><div>${modules.runtime.escapeHtml(safe.message)}</div></details>`;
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
    return `<details class="running-task-platform-error"><summary>平台返回详情${errorCode ? ` · ${modules.runtime.escapeHtml(errorCode)}` : ""}</summary>${errorMessage ? `<div>平台消息：${modules.runtime.escapeHtml(errorMessage)}</div>` : ""}${rawResponse ? `<pre>${modules.runtime.escapeHtml(rawResponse)}</pre>` : ""}</details>`;
  }

  function extractTaskPreviewItems(task) {
    if (!task || typeof task !== "object") return [];
    const results = [];
    const outputs = Array.isArray(task.outputs) ? task.outputs : [];
    outputs.forEach((out, idx) => {
      if (!out || typeof out !== "object") return;
      const src = String(out.previewDataUrl || out.dataUrl || out.outputUrl || "").trim();
      if (src) {
        results.push({
          src,
          label: String(out.filename || `#${idx + 1}`),
          index: idx,
          placed: out.placed === true || (outputs.length <= 1 && task.galleryPlaced === true)
        });
      }
    });
    if (results.length === 0) {
      const directSrc = String(task.previewDataUrl || task.dataUrl || task.outputUrl || "").trim();
      if (directSrc) {
        results.push({ src: directSrc, label: String(task.appName || ""), index: 0, placed: task.galleryPlaced === true });
      } else if (modules.resultGallery && typeof modules.resultGallery.findItemByTaskId === "function") {
        const hit = modules.resultGallery.findItemByTaskId(task.remoteTaskId || task.taskId);
        if (hit && hit.src) {
          results.push({ src: hit.src, label: String(hit.label || ""), index: 0, placed: Boolean(hit.returned) || task.galleryPlaced === true });
        }
      }
    }
    return results;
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

  function hydrateTaskOutputPreviews(taskId, outputs = []) {
    const normalizedTaskId = String(taskId || "").trim();
    if (!normalizedTaskId || !Array.isArray(outputs) || outputs.length === 0) return;
    const missing = outputs
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item && String(item.filePath || "").trim() && !String(item.previewDataUrl || item.dataUrl || item.outputUrl || "").trim());
    if (missing.length === 0) return;

    void (async () => {
      for (const { item, index } of missing) {
        try {
          const previewSrc = await resolveTempPreviewSrc(String(item.filePath || "").trim(), String(item.mimeType || "image/png"));
          if (!previewSrc) continue;
          const current = getRunningTasks().find((t) => String(t.taskId || "") === normalizedTaskId || String(t.remoteTaskId || "") === normalizedTaskId);
          if (!current) return;
          const nextOutputs = Array.isArray(current.outputs) ? current.outputs.map((entry) => (entry && typeof entry === "object" ? { ...entry } : entry)) : [];
          if (nextOutputs[index] && typeof nextOutputs[index] === "object") {
            nextOutputs[index].previewDataUrl = previewSrc;
          }
          upsertRunningTask({
            taskId: String(current.taskId || normalizedTaskId),
            previewDataUrl: index === 0 ? previewSrc : current.previewDataUrl,
            outputs: nextOutputs
          });
          if (modules.resultGallery && typeof modules.resultGallery.updateItemPreview === "function") {
            modules.resultGallery.updateItemPreview(String(current.remoteTaskId || current.taskId || normalizedTaskId), index, previewSrc);
          }
        } catch (_) {}
      }
    })();
  }

  function syncAllTasksToGallery() {
    if (!modules.resultGallery) return [];
    const tasks = sortRunningTasks(getRunningTasks());
    const synced = [];
    for (let i = tasks.length - 1; i >= 0; i -= 1) {
      const task = tasks[i];
      if (!task || extractTaskPreviewItems(task).length === 0) continue;
      const item = restoreTaskIntoGallery(task);
      if (item) synced.push(item);
    }
    return synced;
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
    const detail = modules.runtime.escapeHtml(getTaskStatusDetail(task));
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
    const actionLabel = getTaskActionLabel(task);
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
          <button class="running-task-thumb-btn" type="button" data-action="open-task-in-gallery" data-task-id="${actionTaskId}" data-output-index="0" title="${taskCompareTitle}">
            <img src="${modules.runtime.escapeHtml(previewItems[0].src)}" alt="${appName}" loading="lazy" />
            <span class="running-task-thumb-zoom" aria-hidden="true">⤢</span>
            ${placedBadgeHtml}
          </button>
        </div>
      `
      : livePreviewSrc
        ? `
          <div class="running-task-preview-side is-live-preview">
            <div class="running-task-thumb-btn is-live" title="${modules.runtime.escapeHtml(pickLocaleText("K 采样实时预览", "Live K-Sampler preview"))}">
              <img src="${modules.runtime.escapeHtml(livePreviewSrc)}" alt="Live Preview" />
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
                    <button class="running-task-strip-thumb" type="button" data-action="open-task-in-gallery" data-task-id="${actionTaskId}" data-output-index="${idx}" title="${taskCompareTitle}">
                      <img src="${modules.runtime.escapeHtml(item.src)}" alt="${appName} #${idx + 1}" loading="lazy" />
                      <span class="running-task-strip-index">#${idx + 1}</span>
                      ${itemPlacedBadge}
                    </button>
                    <button class="running-task-strip-place-btn" type="button" data-action="place-task-output" data-task-id="${actionTaskId}" data-output-index="${idx}" title="${singlePlaceTitle}">${singlePlaceLabel}</button>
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
    const detailHtml = `${modules.runtime.escapeHtml(detailPrefix)}${detail}${platformErrorDetails}`;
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

  function collectPrimaryInputPreviewSrc(payload) {
    if (typeof (payload && payload._originalPreviewSrc) === "string") return payload._originalPreviewSrc;
    const state = modules.state && modules.state.state;
    const formValues = (payload && payload.inputs) || (state && state.formValues) || {};
    const app = (payload && payload.app) || (state && state.currentApp);
    if (app && Array.isArray(app.inputs)) {
      const firstImageInput = app.inputs.find((inp) => inp && (inp.type === "image" || inp.type === "file"));
      if (firstImageInput) {
        const asset = formValues[firstImageInput.key];
        const preview = getImageAssetPreviewSrc(asset);
        if (preview) return preview;
      }
    }
    const payloadInputs = (payload && payload.inputs) || {};
    for (const val of Object.values(payloadInputs)) {
      if (val && typeof val === "object") {
        const src = getImageAssetPreviewSrc(val);
        if (src) return src;
      }
      if (typeof val === "string" && val.startsWith("data:image/")) return val;
    }
    if (payload && payload.boundImages && typeof payload.boundImages === "object") {
      for (const val of Object.values(payload.boundImages)) {
        if (!val || typeof val !== "object") continue;
        if (String(val.filename || "").toLowerCase() === "pixelrunner_empty_slot.png") continue;
        const src = getImageAssetPreviewSrc(val);
        if (src) return src;
      }
    }
    if (payload && payload.fallbackImage && typeof payload.fallbackImage === "object") {
      const src = getImageAssetPreviewSrc(payload.fallbackImage);
      if (src) return src;
    }
    return "";
  }

  function extractPromptSummaryFromPayload(payload) {
    const inputs = (payload && payload.inputs) || {};
    if (typeof inputs.prompt === "string" && inputs.prompt.trim()) return inputs.prompt.trim();
    for (const [k, v] of Object.entries(inputs)) {
      if (typeof v === "string" && v.trim() && /prompt|text|desc|提示/i.test(k)) {
        return v.trim();
      }
    }
    return "";
  }

  function recordResultToGallery(result, payload, { returned = false } = {}) {
    if (!modules.resultGallery || typeof modules.resultGallery.addTaskResults !== "function") return [];
    const engine = isComfyRunPayload(payload)
      ? "comfyui"
      : isThirdPartyRunPayload(payload)
        ? "thirdParty"
        : "runninghub";
    const appName = String((result && result.appName) || (payload && payload.appName) || "AI 任务");
    const promptSummary = extractPromptSummaryFromPayload(payload);
    const originalPreviewSrc = String((payload && payload._originalPreviewSrc) || collectPrimaryInputPreviewSrc(payload) || "");
    const batchGroupId = String((payload && payload._batchGroupId) || "");
    const batchIndex = Number(payload && payload._batchIndex) || 0;
    const batchTotal = Number(payload && payload._batchTotal) || 1;
    const multiOutputs = Array.isArray(result && result.outputs)
      ? result.outputs.filter((item) => item && (String(item.filePath || "").trim() || String(item.previewDataUrl || "").trim() || String(item.dataUrl || "").trim() || String(item.outputUrl || "").trim()))
      : [];

    if (multiOutputs.length > 0) {
      return modules.resultGallery.addTaskResults(
        multiOutputs.map((item, idx) => ({
          taskId: String((result && result.taskId) || ""),
          outputIndex: idx,
          batchGroupId: batchGroupId || (multiOutputs.length > 1 ? String((result && result.taskId) || "") : ""),
          batchIndex: batchTotal > 1 ? batchIndex : idx + 1,
          batchTotal: batchTotal > 1 ? batchTotal : multiOutputs.length,
          engine,
          appName,
          promptSummary,
          label: item.filename || (multiOutputs.length > 1 ? `#${idx + 1}` : ""),
          outputUrl: String(item.outputUrl || "").trim(),
          dataUrl: String(item.dataUrl || "").trim(),
          previewDataUrl: String(item.previewDataUrl || "").trim(),
          filePath: String(item.filePath || "").trim(),
          resultImage: item.resultImage || null,
          originalPreviewSrc,
          sourceDocument: result.sourceDocument || null,
          returned: returned || item.placed === true
        }))
      );
    }

    return modules.resultGallery.addTaskResults([
      {
        taskId: String((result && result.taskId) || ""),
        outputIndex: 0,
        batchGroupId,
        batchIndex,
        batchTotal,
        engine,
        appName,
        promptSummary,
        outputUrl: String((result && result.outputUrl) || "").trim(),
        dataUrl: String((result && result.dataUrl) || "").trim(),
        previewDataUrl: String((result && result.previewDataUrl) || "").trim(),
        filePath: String((result && result.filePath) || "").trim(),
        resultImage: (result && result.resultImage) || null,
        originalPreviewSrc,
        sourceDocument: (result && result.sourceDocument) || null,
        returned
      }
    ]);
  }

  async function placeGalleryItem(item, { targetMode = "source" } = {}) {
    if (!item || typeof item !== "object") return { placed: false };
    const matchedTask = item.taskId
      ? getRunningTasks().find((t) => String(t.taskId || "") === String(item.taskId) || String(t.remoteTaskId || "") === String(item.taskId))
      : null;
    const taskIdToSync = matchedTask ? String(matchedTask.taskId || "") : "";

    if (!modules.runtime.isPluginRuntime()) {
      const settings = modules.state.state.settings || {};
      const blendOn = Boolean(modules.blendMatch && modules.blendMatch.getSettings && modules.blendMatch.getSettings().autoEnabled);
      const detailOn = settings.autoDetailTransferEnabled === true;
      const chain = [
        targetMode === "active" ? "贴到当前文档" : "贴回原选区",
        blendOn ? "对齐校色" : "",
        detailOn ? `细节迁移(${settings.autoDetailTransferRadius || 5}px)` : ""
      ].filter(Boolean).join(" → ");
      modules.ui.logToWorkspace(`[演示] 已执行画廊回贴链路：${chain}（${item.appName}${item.label ? ` · ${item.label}` : ""}）`, "success");
      if (taskIdToSync) {
        upsertRunningTask({
          taskId: taskIdToSync,
          status: "succeeded",
          galleryPlaced: true,
          detail: `[演示] 已从画廊执行：${chain}。`,
          placementRetryable: false,
          placementErrorType: ""
        });
      }
      return { placed: true, demo: true };
    }

    const sourceDoc = targetMode === "active"
      ? await captureSourceDocumentInfo()
      : item.sourceDocument || null;

    if (taskIdToSync) {
      upsertRunningTask({
        taskId: taskIdToSync,
        status: "placing",
        detail: targetMode === "active" ? "正在从画廊贴到当前文档..." : "正在从画廊贴回原选区...",
        placementRetryable: false,
        placementErrorType: ""
      });
    }

    try {
      const response = await autoPlaceResult({
        appName: item.appName || "返图画廊",
        sourceDocument: sourceDoc,
        outputUrl: item.outputUrl || "",
        dataUrl: item.dataUrl || "",
        filePath: item.filePath || "",
        previewDataUrl: getLocalResultPreview(item),
        outputIndex: item.outputIndex,
        resultImage: item.resultImage || null,
        taskId: item.taskId || "",
        layerNameSuffix: Number(item.batchTotal) > 1 && Number.isFinite(Number(item.outputIndex)) ? `#${Number(item.outputIndex) + 1}` : "",
        allowDuplicatePlacement: true
      }, { skipTaskStatusUpdate: true });

      if (response && response.queued) {
        if (taskIdToSync) {
          upsertRunningTask({
            taskId: taskIdToSync,
            status: response.phase === "download" ? "downloading" : "placing",
            detail: response.message || "返图暂未成功，稍后会自动继续。",
            placementErrorType: response.phase === "download" ? "result-download" : "photoshop-busy"
          });
        }
        return response;
      }

      if (taskIdToSync) {
        const fusionSuffix = response && response.blendMatch && response.blendMatch.ok ? "，对齐与校色完成" : "";
        const detailSuffix = response && response.detailTransfer && response.detailTransfer.ok !== false ? "，细节迁移完成" : "";
        const currentOutputs = Array.isArray(matchedTask && matchedTask.outputs)
          ? matchedTask.outputs.map((entry) => (entry && typeof entry === "object" ? { ...entry } : entry))
          : [];
        const outputIdx = Number.isFinite(Number(item.outputIndex)) ? Number(item.outputIndex) : 0;
        if (currentOutputs[outputIdx] && typeof currentOutputs[outputIdx] === "object") {
          currentOutputs[outputIdx].placed = true;
        }
        upsertRunningTask({
          taskId: taskIdToSync,
          status: "succeeded",
          galleryPlaced: true,
          outputs: currentOutputs.length > 0 ? currentOutputs : undefined,
          detail: response && response.documentId
            ? `已从画廊贴回 Photoshop 文档 #${response.documentId}${fusionSuffix}${detailSuffix}。`
            : `已从画廊贴回 Photoshop${fusionSuffix}${detailSuffix}。`,
          placementRetryable: false,
          placementErrorType: "",
          placementRetryAt: 0,
          placementRetryCount: 0
        });
      }
      return response;
    } catch (error) {
      if (taskIdToSync) {
        markAutoPlacementFailed(taskIdToSync, error, { appName: item.appName || (matchedTask && matchedTask.appName) || "", log: false });
      }
      throw error;
    }
  }

  function restoreTaskIntoGallery(task) {
    if (!task || !modules.resultGallery) return null;
    const taskId = String(task.remoteTaskId || task.taskId || "").trim();
    const existing = typeof modules.resultGallery.findItemByTaskId === "function"
      ? modules.resultGallery.findItemByTaskId(taskId) || modules.resultGallery.findItemByTaskId(task.taskId)
      : null;
    if (existing) return existing;

    const engine = isComfyTaskRecord(task)
      ? "comfyui"
      : isThirdPartyTaskRecord(task)
        ? "thirdParty"
        : "runninghub";
    const outputs = Array.isArray(task.outputs)
      ? task.outputs.filter((item) => item && (String(item.filePath || "").trim() || String(item.previewDataUrl || "").trim() || String(item.dataUrl || "").trim() || String(item.outputUrl || "").trim()))
      : [];

    const added = outputs.length > 0
      ? modules.resultGallery.addTaskResults(
          outputs.map((out, idx) => ({
            taskId: taskId || String(task.taskId || ""),
            outputIndex: idx,
            batchGroupId: outputs.length > 1 ? taskId : "",
            batchIndex: idx + 1,
            batchTotal: outputs.length,
            engine,
            appName: String(task.appName || "AI 任务"),
            promptSummary: String(task.promptSummary || ""),
            label: out.filename || (outputs.length > 1 ? `#${idx + 1}` : ""),
            outputUrl: String(out.outputUrl || "").trim(),
            dataUrl: String(out.dataUrl || "").trim(),
            previewDataUrl: String(out.previewDataUrl || "").trim(),
            filePath: String(out.filePath || "").trim(),
            resultImage: out.resultImage || null,
            originalPreviewSrc: String(task.originalPreviewSrc || ""),
            sourceDocument: task.sourceDocument || null,
            returned: out.placed === true || task.galleryPlaced === true
          }))
        )
      : modules.resultGallery.addTaskResults([
          {
            taskId: taskId || String(task.taskId || ""),
            outputIndex: 0,
            engine,
            appName: String(task.appName || "AI 任务"),
            promptSummary: String(task.promptSummary || ""),
            outputUrl: String(task.outputUrl || "").trim(),
            dataUrl: String(task.dataUrl || "").trim(),
            previewDataUrl: String(task.previewDataUrl || "").trim(),
            filePath: String(task.filePath || "").trim(),
            resultImage: task.resultImage || null,
            originalPreviewSrc: String(task.originalPreviewSrc || ""),
            sourceDocument: task.sourceDocument || null,
            returned: task.galleryPlaced === true
          }
        ]);
    return Array.isArray(added) && added.length > 0 ? added[0] : null;
  }

  function getValidTaskOutputs(task) {
    if (!task || !Array.isArray(task.outputs)) return [];
    return task.outputs.filter(hasResultReference);
  }

  async function placeSucceededTaskOutputById(taskId, outputIndex = 0) {
    const normalizedTaskId = String(taskId || "").trim();
    const task = getRunningTasks().find((item) => String(item.taskId || "") === normalizedTaskId);
    if (!task) throw new Error("未找到对应任务记录");
    const validOutputs = getValidTaskOutputs(task);
    const idx = Math.max(0, Math.min(Math.max(0, validOutputs.length - 1), Number(outputIndex) || 0));
    const chosen = validOutputs[idx];
    if (!chosen) return placeSucceededTaskById(normalizedTaskId);

    restoreTaskIntoGallery(task);
    const galleryItem = modules.resultGallery && typeof modules.resultGallery.findItemByTaskId === "function"
      ? modules.resultGallery.findItemByTaskId(task.remoteTaskId || task.taskId, idx) ||
        modules.resultGallery.findItemByTaskId(task.taskId, idx)
      : null;
    const targetItem = galleryItem || {
      taskId: String(task.remoteTaskId || task.taskId || ""),
      outputIndex: idx,
      batchTotal: validOutputs.length,
      appName: String(task.appName || ""),
      label: String(chosen.filename || `#${idx + 1}`),
      outputUrl: String(chosen.outputUrl || ""),
      dataUrl: String(chosen.dataUrl || ""),
      filePath: String(chosen.filePath || ""),
      previewDataUrl: getLocalResultPreview(chosen),
      resultImage: chosen.resultImage || null,
      sourceDocument: task.sourceDocument || null
    };
    const res = await placeGalleryItem(targetItem, { targetMode: "source" });
    if (res && res.placed !== false && galleryItem && modules.resultGallery && typeof modules.resultGallery.markItemReturned === "function") {
      modules.resultGallery.markItemReturned(galleryItem.id, true);
    }
    return res;
  }

  async function placeSucceededTaskById(taskId) {
    const normalizedTaskId = String(taskId || "").trim();
    const task = getRunningTasks().find((item) => String(item.taskId || "") === normalizedTaskId);
    if (!task) throw new Error("未找到对应任务记录");
    const validOutputs = getValidTaskOutputs(task);
    if (validOutputs.length > 1) {
      const remoteTaskId = String(task.remoteTaskId || task.taskId || "").trim();
      upsertRunningTask({
        taskId: normalizedTaskId,
        status: "placing",
        detail: `正在将全部 ${validOutputs.length} 张结果贴回 Photoshop...`,
        placementRetryable: false,
        placementErrorType: ""
      });
      try {
        const res = await autoPlaceTaskOutputs({
          appName: String(task.appName || ""),
          sourceDocument: task.sourceDocument || null,
          outputUrl: String(task.outputUrl || ""),
          dataUrl: String(task.dataUrl || ""),
          filePath: String(task.filePath || ""),
          outputs: validOutputs,
          resultImage: task.resultImage || null,
          taskId: remoteTaskId
        }, {
          provider: task.provider || "",
          appName: task.appName || "",
          inputs: { model: task.model || "" }
        }, { allowDuplicatePlacement: true });
        if (res && res.queued) {
          upsertRunningTask({
            taskId: normalizedTaskId,
            status: res.phase === "download" ? "downloading" : "placing",
            detail: res.message || "返图暂未成功，稍后会自动继续。",
            placementErrorType: res.phase === "download" ? "result-download" : "photoshop-busy"
          });
          return res;
        }
        const placedIndices = new Set(Array.isArray(res && res.placedIndices) ? res.placedIndices : []);
        const nextOutputs = (Array.isArray(task.outputs) ? task.outputs : []).map((entry, idx) =>
          entry && typeof entry === "object"
            ? { ...entry, placed: entry.placed === true || placedIndices.has(idx) || Boolean(res && res.placed) }
            : entry
        );
        if (modules.resultGallery && typeof modules.resultGallery.markTaskReturned === "function") {
          modules.resultGallery.markTaskReturned(remoteTaskId, true);
        }
        upsertRunningTask({
          taskId: normalizedTaskId,
          status: "succeeded",
          galleryPlaced: true,
          outputs: nextOutputs,
          detail: `已将全部 ${Number(res && res.placedCount) || validOutputs.length} 张结果贴回 Photoshop。`,
          placementRetryable: false,
          placementErrorType: "",
          placementRetryAt: 0,
          placementRetryCount: 0
        });
        return res;
      } catch (error) {
        markAutoPlacementFailed(normalizedTaskId, error, { appName: String(task.appName || ""), log: false });
        throw error;
      }
    }

    const restored = restoreTaskIntoGallery(task);
    if (restored) {
      const res = await placeGalleryItem(restored, { targetMode: "source" });
      if (res && res.placed !== false && modules.resultGallery && typeof modules.resultGallery.markItemReturned === "function") {
        modules.resultGallery.markItemReturned(restored.id, true);
      }
      return res;
    }
    return placeGalleryItem({
      taskId: String(task.remoteTaskId || task.taskId || ""),
      outputIndex: 0,
      appName: String(task.appName || ""),
      outputUrl: String(task.outputUrl || ""),
      dataUrl: String(task.dataUrl || ""),
      filePath: String(task.filePath || ""),
      previewDataUrl: getLocalResultPreview(task),
      resultImage: task.resultImage || null,
      sourceDocument: task.sourceDocument || null
    }, { targetMode: "source" });
  }

  function applyGalleryItemAsInput(item) {
    if (!item || !item.src) return false;
    const state = modules.state.state;
    const src = String(item.dataUrl || item.src || "").trim();
    if (!src) return false;

    if (state.workspaceMode === "comfyui") {
      modules.ui.logToWorkspace(pickLocaleText("已选定返图，请切换到支持图生图的应用槽位或直接拖入 ComfyUI 图像节点。", "Selected image for relay."), "info");
      return true;
    }

    const app = state.currentApp;
    if (!app || !Array.isArray(app.inputs)) {
      modules.ui.logToWorkspace(pickLocaleText("当前未选择应用，无法将返图设为输入图。", "Select an app first to use this image as input."), "warn");
      return false;
    }

    const imageInput = app.inputs.find((inp) => inp && (inp.type === "image" || inp.type === "file"));
    if (!imageInput) {
      modules.ui.logToWorkspace(pickLocaleText("当前应用没有图片输入槽位。", "Current app has no image input slot."), "warn");
      return false;
    }

    const existing = state.formValues && state.formValues[imageInput.key];
    const nextAsset = {
      source: "gallery-relay",
      name: `${item.appName || "gallery"}-relay.png`,
      mimeType: "image/png",
      dataUrl: src,
      previewDataUrl: src,
      sourceDocument: item.sourceDocument || (existing && existing.sourceDocument) || null,
      selectionBounds: (item.sourceDocument && item.sourceDocument.selectionBounds) || (existing && existing.selectionBounds) || null,
      selectionMask: (existing && existing.selectionMask) || null
    };
    state.formValues[imageInput.key] = nextAsset;
    renderWorkspace();
    modules.ui.logToWorkspace(
      pickLocaleText(`已将画廊返图设为「${imageInput.label || imageInput.key}」，可直接继续下一轮迭代！`, `Set gallery image as "${imageInput.label || imageInput.key}" for next iteration!`),
      "success"
    );
    return true;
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
    const cooldownSeconds = Math.max(1, Math.ceil((runButtonCooldownUntil - Date.now()) / 1000));
    const quickMode = state.workspaceMode === "quick";
    const comfyMode = state.workspaceMode === "comfyui";
    const comfyState = state.comfyui || {};
    const hasComfyWorkflow = Boolean(comfyState.currentWorkflow);

    if (runButton) {
      runButton.hidden = false;
      runButton.disabled = preparingSubmission || quickMode || (comfyMode ? !hasComfyWorkflow : !hasCurrentApp) || captureInProgress || (concurrencyReached && !localQueueEnabled) || cooldownActive;
      if (quickMode) {
        runButton.textContent = t("workspace.run.clickQuickEntry", undefined, pickLocaleText("点击快捷入口运行", "Pick a Quick Action to run"));
      } else if (preparingSubmission && !captureInProgress) {
        runButton.textContent = pickLocaleText("正在准备任务…", "Preparing task…");
      } else if (comfyMode) {
        if (!hasComfyWorkflow) {
          runButton.textContent = pickLocaleText("请先选择 ComfyUI 工作流", "Select a ComfyUI Workflow");
        } else if (captureInProgress) {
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
      } else if (captureInProgress) {
        runButton.textContent = t("workspace.run.capturing", undefined, pickLocaleText("正在捕获图像...", "Capturing image..."));
      } else if (concurrencyReached && localQueueEnabled) {
        runButton.textContent = t("workspace.run.joinQueue", { count: queuedCount }, pickLocaleText("加入队列 {count} 等待", "Queue ({count} waiting)", { count: queuedCount }));
      } else if (concurrencyReached) {
        runButton.textContent = t("workspace.run.concurrencyFull", { active: activeCount, max: maxConcurrentTasks }, pickLocaleText("并发已满 {active}/{max}", "Busy {active}/{max}", { active: activeCount, max: maxConcurrentTasks }));
      } else if (cooldownActive) {
        runButton.textContent = t("workspace.run.cooldown", { seconds: cooldownSeconds }, pickLocaleText("请稍候 {seconds}s", "Wait {seconds}s", { seconds: cooldownSeconds }));
      } else if (activeCount > 0) {
        runButton.textContent = t("workspace.run.runNew", { active: activeCount, max: maxConcurrentTasks }, pickLocaleText("运行新任务 {active}/{max}", "Run New ({active}/{max})", { active: activeCount, max: maxConcurrentTasks }));
      } else {
        const displayName = modules.state.getAppDisplayName(state.currentApp);
        const batchCount = getCurrentBatchDrawCount();
        const baseLabel = t("workspace.run.runNamed", { name: displayName }, pickLocaleText("运行 {name}", "Run {name}", { name: displayName }));
        runButton.textContent = batchCount > 1 ? `${baseLabel} ×${batchCount}` : baseLabel;
      }
    }

    renderRunQuickBar();

    if (runPlusButton) {
      const isThirdPartyApp = modules.state.isThirdPartyApp(state.currentApp);
      const plusModeEnabled = state.settings && state.settings.plusModeEnabled === true;
      runPlusButton.hidden = !plusModeEnabled || comfyMode;
      runPlusButton.disabled = preparingSubmission || quickMode || comfyMode || !hasCurrentApp || captureInProgress || isThirdPartyApp || (concurrencyReached && !localQueueEnabled) || cooldownActive;
      runPlusButton.title = isThirdPartyApp ? "Plus 模式仅适用于 RunningHub 应用" : "使用 Plus 模式运行（48G 显存）";
      runPlusButton.setAttribute(
        "aria-label",
        isThirdPartyApp ? "Plus 模式仅适用于 RunningHub 应用" : "使用 Plus 模式运行，48G 显存"
      );
    }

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
      } else if (captureInProgress) {
        taskStatusSummary.textContent = "后台任务：正在从 Photoshop 捕获图像，完成后即可运行。";
      } else if (concurrencyReached && localQueueEnabled) {
        taskStatusSummary.textContent = `后台任务：进行中 ${activeCount}/${maxConcurrentTasks} 个，本地排队 ${queuedCount} 个；新任务会先排队，空出位置后自动提交。`;
      } else if (concurrencyReached) {
        taskStatusSummary.textContent = `后台任务：进行中 ${activeCount}/${maxConcurrentTasks} 个，已达到并发上限，请等待任务完成或在卡片中取消。`;
      } else if (cooldownActive) {
        taskStatusSummary.textContent = `后台任务：已进入提交冷却，${cooldownSeconds}s 后可继续发送新任务。`;
      } else if (activeCount > 0) {
        taskStatusSummary.textContent = `后台任务：进行中 ${activeCount}/${maxConcurrentTasks} 个${queuedCount ? `，本地排队 ${queuedCount} 个` : ""}，可继续发送新任务，也可在卡片中逐个取消。`;
      } else if (hasRunningTask) {
        taskStatusSummary.textContent = `后台任务：当前无进行中任务，已保留最近 ${runningTasks.length} 条任务卡片。`;
      } else {
        taskStatusSummary.textContent = `后台任务：无，已就绪，可直接运行 ${modules.state.getAppDisplayName(state.currentApp)}。`;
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
      button.disabled = preparingSubmission || isSubmitting || (concurrencyReached && !localQueueEnabled) || cooldownActive;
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
  function renderField(input) {
    const runtime = modules.runtime;
    const state = modules.state.state;
    const key = String(input.key || "").trim();
    const label = runtime.escapeHtml(input.label || input.name || key);
    const requiredMark = input.required ? '<span class="field-required">*</span>' : "";
    const value = state.formValues[key];
    const escapedKey = runtime.escapeHtml(key);
    const placeholder = input.placeholder ? ` placeholder="${runtime.escapeHtml(input.placeholder)}"` : "";

    if (input.hidden || input.type === "hidden") {
      return `<input type="hidden" data-form-key="${escapedKey}" value="${runtime.escapeHtml(String(value ?? input.default ?? ""))}" />`;
    }

    if (isImageInput(input)) return renderImageField(input);

    if (input.type === "textarea" || input.type === "multiline" || isPromptField(input)) {
      const currentValue = String(value ?? "");
      const showAiOptimizeButton = isPrimaryPromptField(input);
      const isThirdPartyApp = modules.state.isThirdPartyApp(state.currentApp);
      const effectEngine = isThirdPartyApp ? "thirdParty" : "runninghub";
      const supportsVisualEffects =
        isPromptField(input) &&
        modules.thirdPartyEffects &&
        typeof modules.thirdPartyEffects.renderInlinePromptDeck === "function";
      const effectDeck = supportsVisualEffects
        ? modules.thirdPartyEffects.renderInlinePromptDeck(key, {
            engine: effectEngine,
            showQuickBarWhenEmpty: false
          })
        : { html: "", hideTextarea: false };
      const syncedValue = supportsVisualEffects ? String(state.formValues[key] ?? currentValue) : currentValue;
      const fieldId = `dynamic-field-${key.replace(/[^a-zA-Z0-9_-]/g, "-") || "input"}`;
      const aiOptimizeAvailability =
        showAiOptimizeButton && modules.aiOptimize && typeof modules.aiOptimize.getAvailability === "function"
          ? modules.aiOptimize.getAvailability(key)
          : { available: false, reason: "" };
      return `
        <div class="field dynamic-field ${isPromptField(input) ? "prompt-field" : ""} ${supportsVisualEffects ? "is-third-party-prompt" : ""}">
          <span class="field-label">
            <label for="${runtime.escapeHtml(fieldId)}">${label}${requiredMark}</label>
            ${
              isPromptField(input)
                ? `
                  <span class="prompt-action-group">
                    ${modules.promptHistory && typeof modules.promptHistory.renderTrigger === "function" ? modules.promptHistory.renderTrigger(key) : ""}
                    ${supportsVisualEffects ? modules.thirdPartyEffects.renderPromptToolbarButton(key, { engine: effectEngine }) : ""}
                    <button class="mini-btn template-trigger-btn" type="button" data-action="open-template-picker" data-form-key="${escapedKey}">${runtime.escapeHtml(pickLocaleText("预设", "Presets"))}</button>
                    ${
                      showAiOptimizeButton
                        ? `<button class="mini-btn ai-optimize-trigger-btn" type="button" data-action="open-ai-optimize" data-form-key="${escapedKey}" ${aiOptimizeAvailability.available ? "" : "disabled"} title="${runtime.escapeHtml(aiOptimizeAvailability.available ? pickLocaleText("基于当前图片和主 prompt 生成优化建议", "Optimize prompt using current image and prompt") : aiOptimizeAvailability.reason || pickLocaleText("当前不可用", "Unavailable"))}">${runtime.escapeHtml(pickLocaleText("AI优化", "AI Polish"))}</button>`
                        : ""
                    }
                  </span>
                `
                : ""
            }
          </span>
          ${isPromptField(input) && modules.promptHistory ? modules.promptHistory.renderPanel(key) : ""}
          ${effectDeck.html}
          <textarea id="${runtime.escapeHtml(fieldId)}" class="field-input field-textarea" rows="4" data-form-key="${escapedKey}"${placeholder} ${effectDeck.hideTextarea ? "hidden" : ""}>${runtime.escapeHtml(syncedValue)}</textarea>
          ${isPromptField(input) ? renderPromptHint(syncedValue, { hidden: effectDeck.hideTextarea }) : ""}
          ${renderFieldHint(input)}
        </div>
      `;
    }

    if (input.type === "number" || input.type === "int" || input.type === "float") {
      const numberKind = getNumericInputKind(input, value) || "int";
      const step = getNumericInputStep(input, value);
      const formattedValue = formatNumericInputValue(input, value);
      return `<label class="field dynamic-field"><span class="field-label">${label}${requiredMark}</span><input class="field-input" type="number" data-form-key="${escapedKey}"${placeholder} data-number-kind="${runtime.escapeHtml(numberKind)}" step="${runtime.escapeHtml(String(step))}" value="${runtime.escapeHtml(formattedValue)}" /></label>`;
    }

    if (input.type === "boolean" || input.type === "switch" || input.type === "checkbox") {
      return `<label class="field toggle-field"><span class="field-label">${label}${requiredMark}</span><span class="checkbox-line"><input type="checkbox" data-form-key="${escapedKey}" ${value ? "checked" : ""} /><span>${runtime.escapeHtml(pickLocaleText("启用", "Enable"))}</span></span>${renderFieldHint(input)}</label>`;
    }

    if (input.type === "select" || input.type === "enum") {
      const options = Array.isArray(input.options) ? input.options : [];
      const customKey = String(input.customKey || `${key}Custom`);
      const customValue = String(state.formValues[customKey] || "");
      const currentValue = String(value ?? "");
      const optionValues = options.map((option) => String((typeof option === "object" ? option.value : option) ?? ""));
      const isCustomSelected = Boolean(input.allowCustom && currentValue && !optionValues.includes(currentValue));
      const selectedValue = isCustomSelected ? "__custom__" : currentValue;
      const emptyOption = state.currentApp?.newApiMidjourney ? "" : `<option value="">${runtime.escapeHtml(pickLocaleText("请选择", "Select..."))}</option>`;
      return `<label class="field dynamic-field"><span class="field-label">${label}${requiredMark}</span><select class="field-input" data-form-key="${escapedKey}">${emptyOption}${options
        .map((option) => {
          const optValue = typeof option === "object" ? option.value : option;
          const optLabel = typeof option === "object" ? option.label : option;
          return `<option value="${runtime.escapeHtml(String(optValue ?? ""))}" ${selectedValue === String(optValue ?? "") ? "selected" : ""}>${runtime.escapeHtml(String(optLabel ?? optValue ?? ""))}</option>`;
        })
        .join("")}</select>${
        input.allowCustom
          ? `<input class="field-input third-party-custom-input ${selectedValue === "__custom__" ? "" : "is-hidden"}" type="${state.currentApp?.newApiMidjourney ? "number" : "text"}" aria-label="${label}" data-form-key="${runtime.escapeHtml(customKey)}" value="${runtime.escapeHtml(isCustomSelected ? currentValue : customValue)}" placeholder="${runtime.escapeHtml(input.customPlaceholder || pickLocaleText("输入自定义值", "Enter custom value"))}" />`
          : ""
      }${renderFieldHint(input)}</label>`;
    }

    return `<label class="field dynamic-field"><span class="field-label">${label}${requiredMark}</span><input class="field-input" type="text" data-form-key="${escapedKey}"${placeholder} value="${runtime.escapeHtml(String(value ?? ""))}" /></label>`;
  }

  function getMomoVersionOptions(values) {
    const flag = String(values.prompt || "").match(/(?:^|\s)--(v|version|niji)(?:\s+|=)([\d.]+)/i);
    const version = flag ? (flag[1].toLowerCase() === "niji" ? "niji_" : "") + flag[2] : values.model_version || "9";
    return {
      version, fromPrompt: Boolean(flag),
      hd: ["9", "8.2"].includes(version),
      detail: version === "7",
      effects: ["9", "8.2", "7"].includes(version),
      depth: version === "9"
    };
  }

  function syncNewApiMidjourneyVersionFields(container, values) {
    const form = container.querySelector?.(".mj-form");
    if (!form) return;
    const options = getMomoVersionOptions(values);
    const versionWarning = form.querySelector("[data-mj-v9-warning]");
    if (versionWarning) versionWarning.hidden = options.version !== "9";
    for (const [key, visible] of Object.entries({
      quality: options.hd, qualityValue: options.detail, weird: options.effects, tile: options.effects
    })) {
      form.querySelector(`[data-form-key="${key}"]`).closest(".field").hidden = !visible;
    }
    const role = form.querySelector("[data-mj-role]");
    // Let the user clear a depth link after changing versions.
    const disableDepth = !options.depth && !String(values.depthReferenceUrl || "").trim();
    if (disableDepth && role.value === "depthReferenceUrl") {
      role.value = "imageUrls";
      role.dispatchEvent(new Event("change", { bubbles: true }));
    }
    role.querySelector('option[value="depthReferenceUrl"]').disabled = disableDepth;
    form.querySelector('[data-form-key="imageWeightCustom"]').placeholder = options.version === "niji_8" ? "0–2" : "0–3";
  }

  function syncNewApiMidjourneyReferenceFields(container, values) {
    const selector = container.querySelector?.("[data-mj-role]");
    if (!selector) return;
    let total = 0;
    let invalid = false;
    MOMO_MJ_REFERENCES.forEach((ref, index) => {
      const linksKey = ref.key === "imageUrls" ? "imageUrlLinks"
        : ref.key === "styleUrls" ? "styleUrlLinks"
          : ref.key === "characterUrls" ? "characterUrlLinks" : ref.key;
      const field = container.querySelector(`[data-form-key="${linksKey}"]`);
      const hint = container.querySelector(`#mj-error-${ref.key}`);
      const label = pickLocaleText(ref.zh, ref.en);
      try {
        const urls = getMomoReferenceUrls(ref, values[linksKey]);
        total += urls.length;
        const captured = hasImageAsset(values[ref.key]) ? 1 : 0;
        total += captured;
        selector.options[index].textContent = label + (urls.length + captured ? ` · ${urls.length + captured}` : "");
        field.removeAttribute("aria-invalid");
        field.removeAttribute("aria-describedby");
        hint.hidden = true;
      } catch (error) {
        invalid = true;
        selector.options[index].textContent = label + " !";
        field.setAttribute("aria-invalid", "true");
        field.setAttribute("aria-describedby", hint.id);
        hint.textContent = pickLocaleText(error.message, ref.key === "depthReferenceUrl"
          ? "Paste a single public HTTP(S) image URL." : "Paste one public HTTP(S) image URL per line.");
        hint.hidden = false;
      }
    });
    const count = container.querySelector("[data-mj-count]");
    count.textContent = invalid ? pickLocaleText(" · 请检查链接", " · Check URLs")
      : total ? pickLocaleText(` · ${total} 张`, ` · ${total} ${total === 1 ? "image" : "images"}`)
      : pickLocaleText("（可选）", " (optional)");
  }

  function renderNewApiMidjourneyFields(app) {
    const t = pickLocaleText;
    const values = modules.state.state.formValues;
    const fields = Object.fromEntries(app.inputs.map(input => [input.key, input]));
    const render = key => renderField(fields[key]);
    const grid = group => `<div class="mj-grid">${app.inputs.filter(input => input.group === group).map(renderField).join("")}</div>`;
    const previous = modules.runtime.getById("dynamicInputContainer")?.querySelector?.(".mj-form");
    const open = selector => previous?.querySelector(selector)?.open ? "open" : "";
    const filled = MOMO_MJ_REFERENCES.find(({ key }) => hasImageAsset(values[key]) || String(values[key] || "").trim());
    const active = previous?.querySelector("[data-mj-role]")?.value || filled?.key || "imageUrls";
    const roles = MOMO_MJ_REFERENCES.map(ref =>
      `<option value="${ref.key}" ${active === ref.key ? "selected" : ""}>${t(ref.zh, ref.en)}</option>`
    ).join("");
    const slots = MOMO_MJ_REFERENCES.map(({ key }) => `
      <div class="mj-slot" data-mj-slot="${key}" ${active === key ? "" : "hidden"}>
        ${render(key)}
        ${key === "depthReferenceUrl" ? "" : render(key === "imageUrls" ? "imageUrlLinks"
          : key === "styleUrls" ? "styleUrlLinks" : "characterUrlLinks")}
        <span class="dynamic-field-hint mj-url-error" id="mj-error-${key}" role="alert" hidden></span>
        ${key === "imageUrls" ? render("imageWeight") : ""}
      </div>`).join("");
    return `<div class="mj-form">
      ${render("prompt")}
      <span class="dynamic-field-hint mj-v9-warning" data-mj-v9-warning role="status" hidden>${t("V9 的 Base64 参考图可能需要中转站适配，暂时无法保证可用。", "V9 Base64 references may require relay support and might not work yet.")}</span>
      ${grid("mj-basic")}
      <span class="dynamic-field-hint">${t("每次生成 4 张，按所选速度计费。", "Four images per request, billed at the selected speed.")}</span>
      <details class="mj-parameters mj-refs" ${open(".mj-refs")}>
        <summary>${t("参考图", "References")}<span data-mj-count></span></summary>
        <label class="field"><span class="field-label">${t("参考用途", "Use image for")}</span>
          <select class="field-input" data-mj-role>${roles}</select>
        </label>
        ${slots}
        <div class="mj-reference-help">
          <span class="dynamic-field-hint" role="status">${t("捕获图像会以 Base64 随请求发送。", "Captured images are sent as Base64 with the request.")}</span>
        </div>
      </details>
      <details class="mj-parameters mj-more" ${open(".mj-more")}>
        <summary>${t("高级参数", "Advanced settings")}</summary>
        ${grid("mj-advanced")}
        <span class="dynamic-field-hint">${t("提示词末尾手写的同名参数优先。", "Parameters typed at the end of the prompt take priority.")}</span>
      </details>
    </div>`;
  }

  function renderAppFields(app) {
    if (!modules.state.isThirdPartyApp(app)) return app.inputs.map(renderField).join("");
    if (app.newApiMidjourney) return renderNewApiMidjourneyFields(app);
    const visibleInputs = app.inputs.filter(input => !input.hidden && input.type !== "hidden");
    const grouped = visibleInputs.filter(input => input.group);
    const fields = visibleInputs.filter(input => !input.group).map(renderField);
    for (const [group, title] of [
      ["mj-references", pickLocaleText("参考图", "Reference images")],
      ["mj-advanced", pickLocaleText("高级参数", "Advanced parameters")]
    ]) {
      const inputs = grouped.filter(input => input.group === group);
      if (!inputs.length) continue;
      fields.push(`<details class="mj-parameters"><summary>${title}</summary>
        <div class="dynamic-form">${inputs.map(renderField).join("")}</div></details>`);
    }
    return fields.join("");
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

  function cloneWorkspaceFormValue(value) {
    if (value == null) return value;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
    if (hasImageAsset(value)) return cloneCaptureAsset(value);
    if (Array.isArray(value)) return value.map(cloneWorkspaceFormValue);
    if (value && typeof value === "object") {
      const out = {};
      Object.keys(value).forEach((key) => {
        out[key] = cloneWorkspaceFormValue(value[key]);
      });
      return out;
    }
    return value;
  }

  function captureWorkspaceFormSnapshot() {
    const state = modules.state.state;
    collectFormValuesFromDom();
    return {
      appId: String((state.currentApp && state.currentApp.id) || ""),
      formValues: cloneWorkspaceFormValue(state.formValues || {})
    };
  }

  function restoreWorkspaceFormSnapshot(snapshot) {
    const state = modules.state.state;
    const currentAppId = String((state.currentApp && state.currentApp.id) || "");
    if (!snapshot || typeof snapshot !== "object" || !snapshot.formValues || currentAppId !== String(snapshot.appId || "")) {
      return false;
    }
    state.formValues = {
      ...modules.state.buildDefaultFormValues(state.currentApp),
      ...cloneWorkspaceFormValue(snapshot.formValues)
    };
    renderWorkspace();
    return true;
  }

  function collectFormValuesFromDom() {
    const state = modules.state.state;
    const container = modules.runtime.getById("dynamicInputContainer");
    if (!container) return;
    container.querySelectorAll("[data-form-key]").forEach((element) => {
      const key = element.getAttribute("data-form-key");
      if (!key) return;
      if (element.matches('input[type="checkbox"]')) {
        state.formValues[key] = Boolean(element.checked);
        return;
      }
      const inputMeta = (state.currentApp?.inputs || []).find((item) => String(item.key || "") === key);
      if (inputMeta && isImageInput(inputMeta)) return;
      if (element.matches("input, textarea, select")) {
        const nextValue = inputMeta ? getNormalizedFieldValue(inputMeta, element.value) : element.value;
        if (inputMeta && inputMeta.allowCustom && String(nextValue) === "__custom__") {
          const customKey = String(inputMeta.customKey || `${key}Custom`);
          const customInput = container.querySelector(`[data-form-key="${customKey}"]`);
          state.formValues[customKey] = customInput ? customInput.value : state.formValues[customKey];
          state.formValues[key] = String(state.formValues[customKey] || "").trim();
        } else {
          state.formValues[key] = nextValue;
        }
        if (inputMeta && isNumericInput(inputMeta) && element.matches('input[type="number"]') && !isNumericInputInterimValue(nextValue)) {
          element.value = formatNumericInputValue(inputMeta, nextValue);
        }
      }
    });
  }

  function updateThirdPartyDynamicOptions(modelValue = "") {
    const state = modules.state.state;
    if (!modules.state.isThirdPartyApp(state.currentApp)) return false;
    const model = String(modelValue || state.formValues.model || "").trim();
    const rawMode = String(state.formValues.mode || "relax").trim().toLowerCase();
    const selectedMode = ["fast", "relax", "turbo"].includes(rawMode) ? rawMode : "relax";
    const capabilities = modules.state.getThirdPartyModelCapabilities(model);
    const currentApp = modules.state.getThirdPartyApp({ model });
    const currentKeys = (state.currentApp.inputs || []).map((input) => String(input.key || "")).join(",");
    const nextKeys = (currentApp.inputs || []).map((input) => String(input.key || "")).join(",");
    if (currentKeys !== nextKeys) {
      state.formValues = {
        ...modules.state.getThirdPartyFormValues(currentApp),
        model,
        mode: selectedMode,
        ...(capabilities.midjourneyProtocol === "maiguang-mj" ? { hd: capabilities.defaultHd || "false" } : {})
      };
      state.currentApp = currentApp;
    } else {
      state.currentApp = currentApp;
    }
    const inputs = Array.isArray(state.currentApp.inputs) ? state.currentApp.inputs : [];
    if (capabilities.midjourneyProtocol === "newapi-openai-images" || capabilities.maiguangV9 || capabilities.supportsLayering) {
      for (const input of inputs) {
        if (input.default == null) continue;
        const current = state.formValues[input.key];
        const custom = input.allowCustom && String(current ?? "").trim() && Number.isFinite(Number(current));
        if (current == null || (input.type === "select" && !custom && !input.options.some(option => String(option.value ?? option) === String(current)))) {
          state.formValues[input.key] = input.default;
        }
      }
    }
    const ratioInput = inputs.find((input) => String(input.key || "") === "aspectRatio");
    const resolutionInput = inputs.find((input) => String(input.key || "") === "resolution");
    const backgroundInput = inputs.find((input) => String(input.key || "") === "background");
    if (ratioInput && !state.currentApp.newApiMidjourney) {
      ratioInput.options = capabilities.allowCustomAspectRatio
        ? [...capabilities.aspectRatios, { value: "__custom__", label: "自定义比例" }]
        : capabilities.aspectRatios;
      ratioInput.allowCustom = capabilities.allowCustomAspectRatio;
      ratioInput.customKey = "aspectRatioCustom";
      ratioInput.customPlaceholder = "例如 5:4、7:5 或 1328x768";
    }
    if (resolutionInput) {
      resolutionInput.options = capabilities.resolutions;
    }
    if (capabilities.midjourneyProtocol === "maiguang-mj") {
      state.formValues.hd = capabilities.defaultHd || "false";
    }

    const currentRatio = String(state.formValues.aspectRatio || "").trim();
    if (!currentRatio || (!capabilities.aspectRatios.includes(currentRatio) && !capabilities.allowCustomAspectRatio)) {
      state.formValues.aspectRatio = capabilities.defaultAspectRatio;
    } else if (capabilities.allowCustomAspectRatio && !capabilities.aspectRatios.includes(currentRatio)) {
      state.formValues.aspectRatioCustom = currentRatio;
    }

    const currentResolution = String(state.formValues.resolution || "").trim();
    if (resolutionInput && (!currentResolution || !capabilities.resolutions.includes(currentResolution))) {
      state.formValues.resolution = capabilities.defaultResolution;
    }

    if (backgroundInput) {
      const allowedBackgrounds = Array.isArray(capabilities.backgrounds) && capabilities.backgrounds.length
        ? capabilities.backgrounds
        : ["auto", "opaque", "transparent"];
      const currentBackground = String(state.formValues.background || "").trim().toLowerCase();
      state.formValues.background = allowedBackgrounds.includes(currentBackground)
        ? currentBackground
        : (capabilities.defaultBackground || "auto");
    }
    return true;
  }

  async function persistThirdPartyLastSelection() {
    const state = modules.state.state;
    if (!modules.state.isThirdPartyApp(state.currentApp)) return;
    collectFormValuesFromDom();
    const snapshot = {
      provider: String(state.thirdPartySettings && state.thirdPartySettings.provider || "grs"),
      channelId: String(state.thirdPartySettings && state.thirdPartySettings.gemini && state.thirdPartySettings.gemini.channelId || ""),
      model: String(state.formValues.model || "").trim(),
      mode: String(state.formValues.mode || "").trim(),
      aspectRatio: String(state.formValues.aspectRatio || state.formValues.aspectRatioCustom || "").trim(),
      aspectRatioCustom: String(state.formValues.aspectRatioCustom || "").trim(),
      resolution: String(state.formValues.resolution || "").trim(),
      background: String(state.formValues.background || "").trim(),
      layer: state.formValues.layer === true,
      layer_max_count: String(state.formValues.layer_max_count || "").trim(),
      ...Object.fromEntries([
        "speed", "quality", "style", "model_version", "response_format",
        "stylize", "chaos", "weird", "imageWeight", "qualityValue", "seed", "tile"
      ].filter((key) => state.formValues[key] !== undefined).map((key) => [key, state.formValues[key]]))
    };
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.THIRD_PARTY_LAST_SELECTION, JSON.stringify(snapshot));
    const normalizedCurrent = modules.state.normalizeThirdPartySettings(state.thirdPartySettings);
    const descriptor = modules.state.getThirdPartyProviderDescriptor(normalizedCurrent);
    const activeConfig = descriptor.config;
    if (activeConfig) {
      activeConfig.selectedModel = snapshot.model || activeConfig.selectedModel;
      activeConfig.aspectRatio = snapshot.aspectRatio || activeConfig.aspectRatio;
      activeConfig.resolution = snapshot.resolution || activeConfig.resolution;
      if (descriptor.id === "gemini") {
        normalizedCurrent.gemini.channels[normalizedCurrent.gemini.channelId] = { ...activeConfig };
      } else {
        normalizedCurrent.grs = { ...normalizedCurrent.grs, ...activeConfig };
      }
      const thirdPartySettings = modules.state.normalizeThirdPartySettings(normalizedCurrent);
      state.thirdPartySettings = thirdPartySettings;
      await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.THIRD_PARTY_SETTINGS, JSON.stringify(thirdPartySettings));
      await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.THIRD_PARTY_GRS_API_KEY, thirdPartySettings.grs.apiKey || "");
      await modules.runtime.storageSetItem(
        modules.state.STORAGE_KEYS.THIRD_PARTY_GEMINI_API_KEYS,
        JSON.stringify(Object.fromEntries(
          Object.entries(thirdPartySettings.gemini.channels || {}).map(([channelId, config]) => [channelId, String(config && config.apiKey || "")])
        ))
      );
    }
  }

  function normalizeRunningHubInstanceType(value) {
    const normalized = String(value || "").trim().toLowerCase();
    return normalized === "plus" ? "plus" : "";
  }

  function buildRunPayload(options = {}) {
    const state = modules.state.state;
    collectFormValuesFromDom();
    if (modules.state.isThirdPartyApp(state.currentApp)) {
      return buildThirdPartyRunPayload();
    }
    const currentAppId = modules.state.resolveAppId(state.currentApp);
    const instanceType = normalizeRunningHubInstanceType(options.instanceType);
    const payload = {
      appId: currentAppId,
      appName: state.currentApp ? state.currentApp.name : "",
      app: state.currentApp
        ? {
            id: state.currentApp.id,
            appId: currentAppId,
            name: state.currentApp.name,
            inputs: Array.isArray(state.currentApp.inputs) ? state.currentApp.inputs : []
          }
        : null,
      apiKey: state.settings.apiKey || "",
      region: state.settings.runningHubRegion,
      inputs: normalizePayloadInputs(state.currentApp, state.formValues),
      settings: {
        pollInterval: state.settings.pollInterval,
        timeout: state.settings.timeout,
        maxConcurrentTasks: state.settings.maxConcurrentTasks,
        ratioOffsetCorrectionEnabled: state.settings.ratioOffsetCorrectionEnabled === true,
        antiModerationUnlocked: state.settings.antiModerationUnlocked === true,
        antiModerationEnabled: state.settings.antiModerationUnlocked === true && state.settings.antiModerationEnabled === true,
        antiModerationColorMode: state.settings.antiModerationColorMode,
        antiModerationFlipVertical: state.settings.antiModerationFlipVertical === true,
        runningHubRegion: state.settings.runningHubRegion
      }
    };
    if (instanceType) payload.instanceType = instanceType;
    state.lastRunPayload = payload;
    return payload;
  }

  function prepareNewApiMidjourneyInputs(inputs) {
    const prompt = String(inputs.prompt || "");
    const options = getMomoVersionOptions(inputs);
    if (options.fromPrompt) delete inputs.model_version;
    if (/(?:^|\s)--(?:ar|aspect)\b/i.test(prompt)) delete inputs.aspectRatio;
    if (/(?:^|\s)--(?:raw|style)\b/i.test(prompt)) delete inputs.style;
    if (!options.hd || /(?:^|\s)--hd\b/i.test(prompt)) delete inputs.quality;
    const references = getMomoMidjourneyReferenceLinks(inputs);
    if (!references.imageUrls.length && !hasImageAsset(inputs.imageUrls)) delete inputs.imageWeight;
    if (!options.depth && references.depthReferenceUrl.length) {
      throw new Error("深度参考需要 V9，请切换版本或移除深度参考。");
    }
    if (!options.detail) delete inputs.qualityValue;
    if (!options.effects) {
      delete inputs.tile;
      delete inputs.weird;
    }
    if (Number(inputs.weird) === 0) delete inputs.weird;
    if (inputs.negativePrompt) inputs.negativePrompt = String(inputs.negativePrompt).replace(/[，、]/g, ", ");
    const maxWeight = options.version === "niji_8" ? 2 : 3;
    if (Number(inputs.imageWeight) < 0 || Number(inputs.imageWeight) > maxWeight) {
      throw new Error(`构图参考强度必须在 0 至 ${maxWeight} 之间。`);
    }
    if (Number(inputs.weird) < 0 || Number(inputs.weird) > 3000) throw new Error("奇异度必须在 0 至 3000 之间。");
    if (Number(inputs.seed) < 0 || Number(inputs.seed) > 4294967295) throw new Error("随机种子必须在 0 至 4294967295 之间。");
  }

  function buildThirdPartyRunPayload(options = {}) {
    const state = modules.state.state;
    const normalized = modules.state.normalizeThirdPartySettings(state.thirdPartySettings);
    if (!options.descriptorOverride) {
      state.thirdPartySettings = normalized;
    }
    const descriptor = options.descriptorOverride || modules.state.getThirdPartyProviderDescriptor(normalized);
    const config = (descriptor && descriptor.config) || {};
    const isGemini = descriptor.id === "gemini";
    const region = isGemini ? "" : modules.state.normalizeGrsRegion(config.region, config.apiUrl);
    const apiUrl = isGemini ? (descriptor.apiUrl || config.apiUrl || "") : modules.state.getGrsApiUrl(region);
    const app = options.app || state.currentApp || modules.state.getThirdPartyApp({ descriptor });
    const inputValues = options.inputs && typeof options.inputs === "object" ? options.inputs : state.formValues;
    const normalizedInputs = normalizePayloadInputs(app, inputValues);
    const selectedModel = String(
      (normalizedInputs && normalizedInputs.model) ||
      (inputValues && inputValues.model) ||
      config.selectedModel ||
      ""
    ).trim();
    const isNewApiMidjourney = isGemini && getMidjourneyProtocol(selectedModel, descriptor.channelId, apiUrl, config.apiFormat) === "newapi-openai-images";
    if (isNewApiMidjourney) {
      if (!config.imageModels?.some(model => /^midjourney$/i.test(model))) {
        throw new Error("请先在第三方支持刷新模型列表，确认当前 NewAPI 账号可用 midjourney。");
      }
      if (app.newApiMidjourney) prepareNewApiMidjourneyInputs(normalizedInputs);
    }
    if (isNewApiMidjourney || app.maiguangV9) {
      const allowed = new Set(app.inputs.map(input => input.key));
      for (const key of Object.keys(normalizedInputs)) {
        if (!allowed.has(key)) delete normalizedInputs[key];
      }
    }
    const payload = {
      provider: descriptor.id,
      providerLabel: descriptor.label,
      channelId: descriptor.channelId,
      adapter: isGemini ? "gemini-generate-content" : config.adapter || "grs-image-generate",
      region,
      apiUrl,
      appId: options.appId || modules.state.THIRD_PARTY_APP_ID,
      appName: options.appName || "第三方 API",
      app,
      apiKey: config.apiKey || "",
      inputs: normalizedInputs,
      settings: {
        pollInterval: state.settings.pollInterval,
        timeout: state.settings.timeout,
        maxConcurrentTasks: state.settings.maxConcurrentTasks,
        // MJ references guide a new composition, not a pixel-aligned edit of a primary image.
        ratioOffsetCorrectionEnabled: !app.newApiMidjourney && !app.maiguangV9 && state.settings.ratioOffsetCorrectionEnabled === true,
        antiModerationUnlocked: state.settings.antiModerationUnlocked === true,
        antiModerationEnabled: state.settings.antiModerationUnlocked === true && state.settings.antiModerationEnabled === true,
        antiModerationColorMode: state.settings.antiModerationColorMode,
        antiModerationFlipVertical: state.settings.antiModerationFlipVertical === true
      },
      config: {
        region,
        apiUrl,
        apiKey: config.apiKey || "",
        apiFormat: config.apiFormat || (descriptor.channelId === "google" ? "gemini" : "auto"),
        chatModel: config.chatModel || "",
        selectedModel,
        channelId: descriptor.channelId,
        adapter: isGemini ? "gemini-generate-content" : config.adapter || "grs-image-generate"
      }
    };
    if (options.kind) payload.kind = String(options.kind);
    if (options.generativeFill && typeof options.generativeFill === "object") {
      payload.generativeFill = options.generativeFill;
    }
    state.lastRunPayload = payload;
    return payload;
  }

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
      detail: String(patch.detail || "").trim(),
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
      failureCode: String(patch.failureCode || "").trim(),
      failureLabel: String(patch.failureLabel || "").trim(),
      placementRetryable: hasOwn("placementRetryable") ? patch.placementRetryable !== false : undefined,
      placementErrorType: hasOwn("placementErrorType") ? String(patch.placementErrorType || "").trim() : undefined,
      placementRetryAt: hasOwn("placementRetryAt") ? Math.max(0, Number(patch.placementRetryAt) || 0) : undefined,
      placementRetryCount: hasOwn("placementRetryCount") ? Math.max(0, Number(patch.placementRetryCount) || 0) : undefined,
      cachedResult: hasOwn("cachedResult") ? patch.cachedResult === true : undefined,
      outputUrl: hasOwn("outputUrl") ? String(patch.outputUrl || "").trim() : undefined,
      dataUrl: hasOwn("dataUrl") ? String(patch.dataUrl || "").trim() : undefined,
      previewDataUrl: hasOwn("previewDataUrl") ? String(patch.previewDataUrl || "").trim() : undefined,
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

  function savePendingMomoTasks() {
    // Serialize writes so concurrent completions can't restore an older snapshot.
    const snapshot = JSON.stringify([...pendingMomoTasks.values()]);
    pendingMomoWrite = pendingMomoWrite
      .then(() => modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.MOMO_PENDING_TASKS, snapshot, { requireHost: true }))
      .catch(() => modules.ui.logToWorkspace("未能保存 NewAPI Midjourney 查询记录。关闭插件前请保留任务编号。", "warn"));
  }

  function registerMomoTask(taskId, payload) {
    pendingMomoTasks.set(taskId, {
      taskId, channelId: payload.channelId, model: "midjourney",
      apiUrl: payload.apiUrl, apiFormat: payload.config?.apiFormat || "auto", submittedAt: Date.now()
    });
    savePendingMomoTasks();
  }

  function forgetMomoTask(taskId) {
    if (pendingMomoTasks.delete(taskId)) savePendingMomoTasks();
  }

  async function restorePendingMomoTasks() {
    if (!modules.runtime.isPluginRuntime()) return;
    try {
      const raw = await modules.runtime.storageGetItem(modules.state.STORAGE_KEYS.MOMO_PENDING_TASKS, { requireHost: true });
      const records = modules.runtime.readJsonText(raw, []);
      if (!Array.isArray(records)) return;
      for (const item of records) {
        const { taskId, channelId, apiUrl, apiFormat = "auto", model, submittedAt } = item || {};
        if (typeof taskId !== "string" || !taskId.trim() || pendingMomoTasks.has(taskId) ||
            model !== "midjourney" || !["aji", "momo", "maiguang", "custom"].includes(channelId)) continue;
        if (channelId === "momo" && normalizeMomoEndpoint(apiUrl) !== apiUrl) continue;
        const descriptor = modules.state.getThirdPartyProviderDescriptor(modules.state.state.thirdPartySettings, {
          provider: "gemini", channelId
        });
        if (!descriptor || descriptor.apiUrl !== apiUrl || (descriptor.config.apiFormat || "auto") !== apiFormat) continue;
        const record = { taskId, channelId, apiUrl, apiFormat, model, submittedAt: Number(submittedAt) || Date.now() };
        pendingMomoTasks.set(taskId, record);
        upsertRunningTask({
          ...record, remoteTaskId: taskId, createdAt: record.submittedAt, provider: "gemini",
          status: "query-paused", appName: "NewAPI Midjourney",
          detail: "上次查询未完成。请使用原账号继续查询，结果将保存到画廊。"
        });
      }
    } catch (_) {
      modules.ui.logToWorkspace("读取 NewAPI Midjourney 未完成任务失败，请在渠道任务日志核对记录。", "warn");
    }
  }

  function pauseMomoTask(taskId, message = "已停止本地查询，云端任务不会因此取消或退款。") {
    if (!pendingMomoTasks.has(taskId)) return;
    stopTaskStatusTracking(taskId);
    upsertRunningTask({ taskId, status: "query-paused", detail: message, finishedAt: Date.now() });
    logTask(taskId, "tracking", message, "warn");
  }

  function resumeMomoTask(taskId) {
    const record = pendingMomoTasks.get(taskId);
    const task = getRunningTasks().find(item => item.taskId === taskId);
    if (!record || task?.status !== "query-paused" || taskTrackingTimers.has(taskId)) return;
    const { channelId, apiUrl, model } = record;
    const descriptor = modules.state.getThirdPartyProviderDescriptor(modules.state.state.thirdPartySettings, {
      provider: "gemini", channelId
    });
    // Only use a preset endpoint or the configured custom address, never a new address from storage.
    if (channelId === "custom" && descriptor.apiUrl !== apiUrl) {
      pauseMomoTask(taskId, "请先恢复提交任务时的自定义服务地址，再继续查询。");
      return;
    }
    const apiKey = task.apiKey || descriptor.config.apiKey;
    if (!apiKey) {
      pauseMomoTask(taskId, "请先配置提交任务时使用的 NewAPI Key。");
      return;
    }
    const payload = {
      provider: "gemini", providerLabel: descriptor.label, appName: task.appName,
      channelId, apiUrl, apiKey, inputs: { model }, recoveredMomoTask: true,
      config: { channelId, apiUrl, apiKey, apiFormat: descriptor.config.apiFormat || "auto", selectedModel: model }
    };
    upsertRunningTask({ taskId, status: "tracking", finishedAt: 0, detail: "正在查询原任务，结果将保存到画廊。" });
    startTaskStatusTracking(taskId, payload, null);
  }

  function stopTaskStatusTracking(taskId = "") {
    const normalizedTaskId = String(taskId || "").trim();
    if (!normalizedTaskId) return;
    const tracker = taskTrackingTimers.get(normalizedTaskId);
    if (tracker) {
      window.clearTimeout(tracker.timer);
      taskTrackingTimers.delete(normalizedTaskId);
    }
  }

  async function finalizeTrackedTaskSuccess(taskId, payload, sourceDocument, statusResult, willAutoPlace) {
    const remoteTaskId = String(taskId || "").trim();
    const initialOutputUrl = String((statusResult && statusResult.outputUrl) || "").trim();
    const initialDataUrl = String((statusResult && statusResult.dataUrl) || "").trim();
    const initialFilePath = String((statusResult && statusResult.filePath) || "").trim();
    const initialOutputs = Array.isArray(statusResult && statusResult.outputs) ? statusResult.outputs : [];
    if (!remoteTaskId || (!initialOutputUrl && !initialDataUrl && !initialFilePath && initialOutputs.length === 0)) return;
    const restoredStatusResult = await restoreAntiModerationResult(statusResult, payload, sourceDocument, remoteTaskId);
    const outputUrl = String((restoredStatusResult && restoredStatusResult.outputUrl) || "").trim();
    const dataUrl = String((restoredStatusResult && restoredStatusResult.dataUrl) || "").trim();
    const previewDataUrl = String((restoredStatusResult && restoredStatusResult.previewDataUrl) || "").trim();
    const filePath = String((restoredStatusResult && restoredStatusResult.filePath) || "").trim();
    const trackedOutputs = Array.isArray(restoredStatusResult && restoredStatusResult.outputs) ? restoredStatusResult.outputs : [];
    const resultImage = restoredStatusResult && restoredStatusResult.resultImage && typeof restoredStatusResult.resultImage === "object"
      ? restoredStatusResult.resultImage
      : null;
    const completedAt = Date.now();

    stopTaskStatusTracking(remoteTaskId);
    upsertRunningTask({
      taskId: remoteTaskId,
      remoteTaskId,
      appName: payload.appName,
      status: "placing",
      detail: "后台追踪确认任务已完成，结果已返回。",
      taskCostTime: statusResult && statusResult.taskCostTime,
      charge: statusResult && statusResult.charge,
      balanceCharge: statusResult && statusResult.balanceCharge,
      coinsCharge: statusResult && statusResult.coinsCharge,
      pointsCharge: statusResult && statusResult.pointsCharge,
      chargePending: statusResult && statusResult.chargePending,
      chargeDisplay: statusResult && statusResult.chargeDisplay,
      outputUrl,
      dataUrl,
      previewDataUrl,
      filePath,
      outputs: trackedOutputs,
      resultImage,
      sourceDocument,
      finishedAt: completedAt
    });
    hydrateTaskOutputPreviews(remoteTaskId, trackedOutputs);
    if (isThirdPartyRunPayload(payload)) {
      await refreshThirdPartyAccountAndPatchTaskCharge(remoteTaskId, payload);
    } else {
      scheduleAccountSummaryRefresh();
    }
    setLastResult({
      appName: payload.appName,
      sourceDocument,
      outputUrl,
      dataUrl,
      filePath,
      resultImage,
      taskId: remoteTaskId
    });
    logTask(remoteTaskId, "tracking", `后台追踪发现任务已完成，已取得${filePath ? "宿主临时文件" : dataUrl ? "内联图片" : "结果地址"}。`, "success");
    if (!payload.recoveredMomoTask && modules.promptHistory && typeof modules.promptHistory.recordSuccessfulRun === "function") {
      await modules.promptHistory.recordSuccessfulRun(payload);
    }

    const autoReturnEnabled = !payload.recoveredMomoTask && willAutoPlace;
    recordResultToGallery({
      appName: payload.appName,
      sourceDocument,
      outputUrl,
      dataUrl,
      previewDataUrl,
      filePath,
      outputs: trackedOutputs,
      resultImage,
      taskId: remoteTaskId
    }, payload, { returned: false });

    if (!autoReturnEnabled) {
      upsertRunningTask({
        taskId: remoteTaskId,
        remoteTaskId,
        appName: payload.appName,
        status: "succeeded",
        galleryPlaced: false,
        outputs: trackedOutputs,
        originalPreviewSrc: String((payload && payload._originalPreviewSrc) || collectPrimaryInputPreviewSrc(payload) || ""),
        promptSummary: extractPromptSummaryFromPayload(payload),
        detail: `后台追踪确认完成（共 ${trackedOutputs.length || 1} 张），点击缩略图可大图对比，或直接点「${trackedOutputs.length > 1 ? "全部贴回" : "贴回"}」。`
      });
      return;
    }

      try {
        const placementResponse = await autoPlaceTaskOutputs({
          appName: payload.appName,
          sourceDocument,
          outputUrl,
          dataUrl,
          filePath,
          outputs: trackedOutputs,
          resultImage,
          taskId: remoteTaskId
        }, payload);
        if (placementResponse && placementResponse.queued) {
          upsertRunningTask({
            taskId: remoteTaskId,
            remoteTaskId,
            appName: payload.appName,
            status: placementResponse.phase === "download" ? "downloading" : "placing",
            detail: placementResponse.message || "返图暂未成功，稍后会自动继续。",
            placementErrorType: placementResponse.phase === "download" ? "result-download" : "photoshop-busy"
          });
          return;
        }
        if (modules.resultGallery && typeof modules.resultGallery.markTaskReturned === "function") {
          modules.resultGallery.markTaskReturned(remoteTaskId, true);
        }
        const placedIndices = new Set(Array.isArray(placementResponse && placementResponse.placedIndices) ? placementResponse.placedIndices : []);
        const nextOutputs = trackedOutputs.map((entry, idx) =>
          entry && typeof entry === "object"
            ? { ...entry, placed: entry.placed === true || placedIndices.has(idx) || Boolean(placementResponse && placementResponse.placed) }
            : entry
        );
        upsertRunningTask({
          taskId: remoteTaskId,
          remoteTaskId,
          appName: payload.appName,
          status: "succeeded",
          galleryPlaced: true,
          outputs: nextOutputs,
          originalPreviewSrc: String((payload && payload._originalPreviewSrc) || collectPrimaryInputPreviewSrc(payload) || ""),
          promptSummary: extractPromptSummaryFromPayload(payload),
          detail:
            Number(placementResponse && placementResponse.placedCount) > 1
              ? `后台追踪确认完成，并已自动贴回 ${placementResponse.placedCount} 张结果到 Photoshop。`
              : placementResponse && placementResponse.documentId
                ? `后台追踪确认完成，并已自动贴回 Photoshop 文档 #${placementResponse.documentId}。`
                : placementResponse && placementResponse.placed
                  ? "后台追踪确认完成，并已自动贴回 Photoshop。"
                  : modules.runtime.isPluginRuntime()
                    ? "后台追踪确认完成，但 Photoshop 未返回有效的贴回确认。"
                    : "后台追踪确认完成，浏览器预览模式不会自动贴回 Photoshop。"
      });
    } catch (placementError) {
      markAutoPlacementFailed(remoteTaskId, placementError, {
        appName: payload.appName,
        background: true
      });
    }
  }

  function startTaskStatusTracking(taskId, payload, sourceDocument, willAutoPlace = false) {
    const remoteTaskId = String(taskId || "").trim();
    if (!remoteTaskId || taskTrackingTimers.has(remoteTaskId) || !modules.runtime.isPluginRuntime()) return;
    const providerLabel = getTaskProviderLabel(payload);
    const momo = isNewApiMidjourneyImageTask(payload);
    const tracker = { timer: null, attempts: 0, failures: 0 };
    const isCurrent = () => taskTrackingTimers.get(remoteTaskId) === tracker;
    const trackOnce = async () => {
      if (!isCurrent()) return;
      let delay = momo ? 3000 : TASK_TRACKING_INTERVAL_MS;
      tracker.attempts += 1;
      try {
        const statusRequest = buildTaskStatusRequest(remoteTaskId, payload);
        const statusResult = await modules.runtime.callHost(statusRequest.method, statusRequest.args, {
          timeoutMs: momo ? 160000 : payload.provider === "gemini" ? 65000 : 35000
        });
        if (!isCurrent()) return;
        const remoteStatus = String((statusResult && statusResult.status) || "").trim().toUpperCase();

        if (statusResult && !statusResult.failed && hasResultReference(statusResult)) {
          try {
            await finalizeTrackedTaskSuccess(remoteTaskId, payload, sourceDocument, statusResult, willAutoPlace);
            if (momo) forgetMomoTask(remoteTaskId);
          } catch (error) {
            if (!momo) throw error;
            pauseMomoTask(remoteTaskId, "NewAPI 已完成生成，但未能保存结果。请继续查询原任务。");
          }
          return;
        }

        if (shouldStopTrackingFromStatusResult(statusResult)) {
          if (momo) {
            pauseMomoTask(remoteTaskId, "暂未查到有效状态，请稍后继续查询原任务。");
            return;
          }
          stopTaskStatusTracking(remoteTaskId);
          const finishedAt = Date.now();
          const rawFailMessage = String(
            (statusResult && statusResult.message) || `后台追踪已停止：${providerLabel} 未返回可继续追踪的有效状态。`
          ).trim();
          const failMessage = normalizeTaskFailureMessage(rawFailMessage, {
            provider: payload.provider || "",
            channelId: payload.channelId || "",
            model: payload.inputs && payload.inputs.model || payload.config && payload.config.selectedModel || "",
            appName: payload.appName,
            errorCode: statusResult && statusResult.errorCode,
            httpStatus: statusResult?.httpStatus,
            platformErrorMessage: statusResult && statusResult.errorMessage
          });
          upsertRunningTask({
            taskId: remoteTaskId,
            remoteTaskId,
            appName: payload.appName,
            status: "failed",
            detail: `后台追踪已停止：${failMessage}`,
            errorMessage: failMessage,
            errorCode: statusResult && statusResult.errorCode,
            httpStatus: statusResult?.httpStatus,
            platformErrorMessage: statusResult && statusResult.errorMessage,
            platformErrorRaw: statusResult && statusResult.raw,
            failureLabel: getTaskFailureLabel({
              status: "failed",
              errorMessage: failMessage,
              detail: failMessage
            }),
            sourceDocument,
            finishedAt
          });
          logTask(remoteTaskId, "tracking", failMessage, "error", statusResult, "stopped");
          return;
        }

        if (statusResult && statusResult.failed) {
          stopTaskStatusTracking(remoteTaskId);
          if (momo) forgetMomoTask(remoteTaskId);
          const finishedAt = Date.now();
          const rawFailMessage = String(
            (statusResult && statusResult.message) || `${providerLabel} 返回失败状态 ${remoteStatus || "FAILED"}`
          ).trim();
          const failMessage = normalizeTaskFailureMessage(rawFailMessage, {
            provider: payload.provider || "",
            channelId: payload.channelId || "",
            model: payload.inputs && payload.inputs.model || payload.config && payload.config.selectedModel || "",
            appName: payload.appName,
            errorCode: statusResult.errorCode,
            httpStatus: statusResult.httpStatus,
            platformErrorMessage: statusResult.errorMessage
          });
          upsertRunningTask({
            taskId: remoteTaskId,
            remoteTaskId,
            appName: payload.appName,
            status: "failed",
            detail: `后台追踪确认云端任务失败：${failMessage}`,
            errorMessage: failMessage,
            errorCode: statusResult.errorCode,
            httpStatus: statusResult.httpStatus,
            platformErrorMessage: statusResult.errorMessage,
            platformErrorRaw: statusResult.raw,
            charge: statusResult && statusResult.charge,
            balanceCharge: statusResult && statusResult.balanceCharge,
            coinsCharge: statusResult && statusResult.coinsCharge,
            pointsCharge: statusResult && statusResult.pointsCharge,
            chargePending: statusResult && statusResult.chargePending,
            chargeDisplay: statusResult && statusResult.chargeDisplay,
            failureLabel: getTaskFailureLabel({
              status: "failed",
              errorMessage: failMessage,
              detail: failMessage
            }),
            sourceDocument,
            finishedAt
          });
          logTask(remoteTaskId, "tracking", failMessage, "error", statusResult);
          if (isThirdPartyRunPayload(payload)) {
            await refreshThirdPartyAccountAndPatchTaskCharge(remoteTaskId, payload);
          } else {
            scheduleAccountSummaryRefresh();
          }
          return;
        }

        tracker.failures = 0;

        if (momo) {
          const stepProgress = normalizeRunningHubStep(String(statusResult?.progress ?? "").replace(/%$/, ""), 100);
          const queued = ["PENDING", "QUEUE", "QUEUED"].includes(remoteStatus);
          upsertRunningTask({
            taskId: remoteTaskId, status: queued ? "queued" : "remote-running",
            stepProgress, detail: `NewAPI Midjourney ${queued ? "排队中" : "生成中"}${stepProgress ? ` · ${stepProgress.value}%` : ""}`
          });
          return;
        }

        const nextStatus =
          statusResult && statusResult.stillRunning
            ? (remoteStatus === "QUEUED" || remoteStatus === "QUEUE" ? "queued" : "remote-running")
            : "tracking";
        const nextDetail =
          statusResult && statusResult.stillRunning
            ? `${providerLabel} 状态：${remoteStatus || "RUNNING"}，插件继续后台追踪中。`
            : `暂未获取到终态结果${statusResult && statusResult.message ? `：${statusResult.message}` : "，插件继续后台追踪中。"}`;
        upsertRunningTask({
          taskId: remoteTaskId,
          remoteTaskId,
          appName: payload.appName,
          status: nextStatus,
          detail: nextDetail,
          sourceDocument
        });
      } catch (error) {
        if (!isCurrent()) return;
        const message = String(error && error.message ? error.message : error || "后台追踪失败").trim();
        const nextFailureCount = ++tracker.failures;

        if (momo) {
          const httpStatus = error?.httpStatus || getTaskMessageHttpStatus(message);
          const detail = normalizeTaskFailureMessage(message, { ...payload, httpStatus });
          if ([400, 401, 403, 404].includes(httpStatus) || isPermanentTrackingErrorMessage(message) ||
              nextFailureCount >= TASK_TRACKING_MAX_TEMP_FAILURES) {
            pauseMomoTask(remoteTaskId, `${detail}。已保留原任务，可稍后继续查询。`);
            return;
          }
          delay = Math.min(60000, 3000 * 2 ** nextFailureCount);
          upsertRunningTask({
            taskId: remoteTaskId, status: "tracking",
            detail: `${detail}。${delay / 1000} 秒后重查原任务。`
          });
          return;
        }

        if (isPermanentTrackingErrorMessage(message) || nextFailureCount >= TASK_TRACKING_MAX_TEMP_FAILURES) {
          stopTaskStatusTracking(remoteTaskId);
          const rawFinalMessage = isPermanentTrackingErrorMessage(message)
            ? message
            : `${message}（已连续失败 ${nextFailureCount} 次，停止自动重试）`;
          const finalMessage = normalizeTaskFailureMessage(rawFinalMessage, {
            provider: payload.provider || "",
            channelId: payload.channelId || "",
            model: payload.inputs && payload.inputs.model || payload.config && payload.config.selectedModel || "",
            appName: payload.appName,
            errorCode: error?.errorCode, httpStatus: error?.httpStatus
          });
          upsertRunningTask({
            taskId: remoteTaskId,
            remoteTaskId,
            appName: payload.appName,
            status: "failed",
            detail: `后台追踪已停止：${finalMessage}`,
            errorMessage: finalMessage,
            httpStatus: error?.httpStatus,
            errorCode: error?.errorCode,
            failureLabel: getTaskFailureLabel({
              status: "failed",
              errorMessage: finalMessage,
              detail: finalMessage
            }),
            sourceDocument,
            finishedAt: Date.now()
          });
          logTask(remoteTaskId, "tracking", finalMessage, "error", error, "stopped");
          return;
        }

        upsertRunningTask({
          taskId: remoteTaskId,
          remoteTaskId,
          appName: payload.appName,
          status: "tracking",
          detail: `后台追踪暂时失败：${message}，稍后会继续重试（${nextFailureCount}/${TASK_TRACKING_MAX_TEMP_FAILURES}）。`,
          sourceDocument
        });
      } finally {
        if (isCurrent()) {
          if (momo && tracker.attempts >= 200) {
            pauseMomoTask(remoteTaskId, "已查询 200 次，保留原任务编号，稍后可继续查询。");
          } else {
            tracker.timer = window.setTimeout(trackOnce, delay);
          }
        }
      }
    };

    taskTrackingTimers.set(remoteTaskId, tracker);
    void trackOnce();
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

  function resolveSourceDocumentFromImageInputs(app, formValues, fallbackDocument = null) {
    const imageInputs = findImageInputs(app);
    const values = formValues && typeof formValues === "object" ? formValues : {};

    const resolveFromInput = (input) => {
      const key = String((input && input.key) || "").trim();
      if (!key) return null;
      const asset = values[key];
      if (!hasImageAsset(asset)) return null;
      const assetDocument = cloneDocumentInfo(asset.document);
      let sourceDocument = null;
      if (assetDocument && assetDocument.hasActiveDocument && Number(assetDocument.documentId) > 0) {
        sourceDocument = assetDocument;
      } else {
        const documentId = Number(asset.documentId) || 0;
        if (documentId <= 0) return null;
        sourceDocument = {
          ok: true,
          hasActiveDocument: true,
          documentId,
          title: assetDocument && assetDocument.title ? assetDocument.title : "Captured Document",
          width: assetDocument && Number.isFinite(Number(assetDocument.width)) ? Number(assetDocument.width) : null,
          height: assetDocument && Number.isFinite(Number(assetDocument.height)) ? Number(assetDocument.height) : null,
          selectionBounds:
            cloneSelectionBounds(asset.selectionBounds) ||
            cloneSelectionBounds(assetDocument && assetDocument.selectionBounds)
        };
      }
      const generativeFill = modules.selectionMask && typeof modules.selectionMask.toGenerativeFillMeta === "function"
        ? modules.selectionMask.toGenerativeFillMeta(asset)
        : null;
      if (generativeFill) {
        return {
          ...sourceDocument,
          selectionBounds: sourceDocument.selectionBounds || generativeFill.selectionBounds,
          contextBounds: generativeFill.contextBounds,
          generativeFill
        };
      }
      return sourceDocument;
    };

    let firstRegularDocument = null;
    for (const input of imageInputs) {
      const sourceDocument = resolveFromInput(input);
      if (!sourceDocument) continue;
      if (sourceDocument.generativeFill) return sourceDocument;
      if (!firstRegularDocument) firstRegularDocument = sourceDocument;
    }

    return firstRegularDocument || cloneDocumentInfo(fallbackDocument);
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
    captureInProgress = true;
    updateRunButtonState();
  }

  function resumeAutoPlacementRetry() {
    captureInFlightCount = Math.max(0, captureInFlightCount - 1);
    captureInProgress = captureInFlightCount > 0;
    updateRunButtonState();
    if (!captureInProgress && pendingAutoPlacements.size > 0) {
      schedulePendingAutoPlacementRetry(2000);
    }
    if (!captureInProgress && pendingResultDownloads.size > 0) {
      schedulePendingResultDownloadRetry(2000);
    }
  }

  async function saveMomoReferenceFile(button) {
    if (captureInProgress || button.disabled) return;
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

  function isMissingRequiredValue(input, value) {
    if (typeof value === "boolean") return false;
    if (isImageInput(input)) return !hasImageFieldValue(value);
    if (hasImageAsset(value)) return false;
    if (value && typeof value === "object") return true;
    return String(value ?? "").trim() === "";
  }

  function isRequiredInput(input) {
    if (input && input.required) return true;
    return isImageInput(input) && getImageInputEmptyBehavior(input) === "require";
  }

  function validateRunPayload() {
    const state = modules.state.state;
    const app = state.currentApp;
    if (!app) throw new Error("请先选择一个应用");
    if (modules.state.isThirdPartyApp(app)) {
      const descriptor = modules.state.getThirdPartyProviderDescriptor();
      if (!String(descriptor.config.apiKey || "").trim()) {
        throw new Error(`请先在第三方支持中配置 ${descriptor.label} API Key`);
      }
    }
    collectFormValuesFromDom();
    const effectiveValues = state.formValues && typeof state.formValues === "object" ? state.formValues : {};
    const missing = (Array.isArray(app.inputs) ? app.inputs : [])
      .filter(isRequiredInput)
      .filter((input) => isMissingRequiredValue(input, effectiveValues[input.key]));
    if (missing.length > 0) throw new Error(`请先填写必填项：${missing.map((item) => item.label || item.key).join("、")}`);
  }

  function validateAppValues(app, values) {
    const effectiveValues = values && typeof values === "object" ? values : {};
    const missing = (Array.isArray(app && app.inputs) ? app.inputs : [])
      .filter(isRequiredInput)
      .filter((input) => isMissingRequiredValue(input, effectiveValues[input.key]));
    if (missing.length > 0) throw new Error(`请先填写必填项：${missing.map((item) => item.label || item.key).join("、")}`);
    return effectiveValues;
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
    if (multiOutputs.length > 1) {
      let lastResponse = null;
      let placedCount = 0;
      const placedIndices = [];
      const failures = [];
      const baseTaskId = String((result && result.taskId) || "").trim();
      for (let index = 0; index < multiOutputs.length; index += 1) {
        const item = multiOutputs[index];
        if (!hasResultReference(item)) {
          failures.push(`第${index + 1}张缺少原图`);
          continue;
        }
        let response;
        try {
          response = await autoPlaceResult({
            ...result,
            outputUrl: String(item.outputUrl || "").trim(),
            dataUrl: String(item.dataUrl || "").trim(),
            filePath: String(item.filePath || "").trim(),
            previewDataUrl: getLocalResultPreview(item),
            outputIndex: index,
            resultImage: item.resultImage || null,
            placementJobKey: baseTaskId ? `task:${baseTaskId}::output-${index + 1}` : "",
            allowDuplicatePlacement,
            layerNameSuffix: `#${index + 1}`
          });
        } catch (error) {
          if (isAutoPlacementBlockedError(error) || isAutoPlacementTargetDocumentError(error)) throw error;
          failures.push(`第${index + 1}张：${getAutoPlacementErrorMessage(error)}`);
          continue;
        }
        if (response && response.queued) return response;
        if (response && response.placed) {
          placedCount += 1;
          placedIndices.push(index);
          const current = findAutoPlacementTask(result);
          if (current && current.outputs && current.outputs[index]) {
            upsertRunningTask({
              taskId: current.taskId,
              outputs: current.outputs.map((out, i) => (i === index ? { ...out, placed: true } : out))
            });
            const galleryItem = modules.resultGallery && typeof modules.resultGallery.findItemByTaskId === "function"
              ? modules.resultGallery.findItemByTaskId(baseTaskId, index)
              : null;
            if (galleryItem) modules.resultGallery.markItemReturned(galleryItem.id, true);
          }
        }
        lastResponse = response;
      }
      if (failures.length) {
        throw new Error(`已贴回 ${placedCount}/${multiOutputs.length} 张。${failures.join("；")}`);
      }
      if (placedCount > 1) {
        const sourceName = resolveMultiOutputSourceName(payload);
        modules.ui.logToWorkspace(`${sourceName} 返回了 ${multiOutputs.length} 张结果图，已全部贴回 Photoshop（共 ${placedCount} 个图层）。`, "success");
      }
      return lastResponse ? { ...lastResponse, placedCount, placedIndices } : lastResponse;
    }

    const shouldSplitGrid = !isNewApiMidjourneyImageTask(payload) && String(payload?.inputs?.splitGrid || "").trim().toLowerCase() === "split";
    if (shouldSplitGrid && String(result && result.dataUrl || "").trim()) {
      const slices = await splitMidjourneyFourGridDataUrl(result.dataUrl);
      if (slices.length === 4) {
        let lastResponse = null;
        let placedCount = 0;
        const baseTaskId = String((result && result.taskId) || "").trim();
        for (let idx = 0; idx < slices.length; idx += 1) {
          const slice = slices[idx];
          const response = await autoPlaceResult({
            ...result,
            outputUrl: "",
            filePath: "",
            dataUrl: slice.dataUrl,
            resultImage: null,
            placementJobKey: baseTaskId ? `task:${baseTaskId}::slice-${idx + 1}` : "",
            allowDuplicatePlacement,
            layerNameSuffix: slice.layerNameSuffix
          });
          if (response && response.queued) return response;
          if (response && response.placed) placedCount += 1;
          lastResponse = response;
        }
        if (placedCount > 0) {
          modules.ui.logToWorkspace(`已将 Midjourney 四宫格自动拆分为 ${placedCount} 个独立图层并贴回 Photoshop。`, "success");
        }
        return lastResponse ? { ...lastResponse, placedCount } : lastResponse;
      }
    }

    return autoPlaceResult(allowDuplicatePlacement ? { ...result, allowDuplicatePlacement: true } : result);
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
    const effectiveBlendMatch = isIrregularPlacement
      ? { ...blendMatchSettings, featherRadius: 0 }
      : { ...blendMatchSettings };
    return {
      method: "photoshop.placeResultWithBlendMatch",
      payload: {
        ...payload,
        blendMatch: { ...effectiveBlendMatch, referenceSample: (binding && binding.reference) || null }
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

  function getAutoPlacementErrorMessage(error) {
    return String((error && error.message) || error || "").trim();
  }

  function isAutoPlacementTargetDocumentError(error) {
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
    return upsertRunningTask({
      taskId: normalizedTaskId,
      remoteTaskId: String((currentTask && (currentTask.remoteTaskId || currentTask.taskId)) || normalizedTaskId),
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
      timeoutMs: task.provider === "gemini" ? 65000 : 35000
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
    const task = findAutoPlacementTask(result);
    if (task) {
      storeOutputReference(task, Number(result.outputIndex) || 0, {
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
    if (pendingResultDownloads.size === 0 || captureInProgress) return;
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

  async function flushPendingResultDownloads() {
    if (resultDownloadProcessing || pendingResultDownloads.size === 0 || !modules.runtime.isPluginRuntime() || captureInProgress) return;
    resultDownloadProcessing = true;
    try {
      for (const [taskId, queued] of Array.from(pendingResultDownloads.entries())) {
        if (captureInProgress) break;
        if (Number(queued.nextRetryAt || 0) > Date.now()) continue;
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
          const prepared = await cacheAutoPlacementResult(refreshed);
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
          if (response && response.queued) {
            upsertRunningTask({
              taskId,
              remoteTaskId: taskId,
              status: response.phase === "download" ? "downloading" : "placing",
              detail: response.message || "返图暂未成功，稍后会自动继续。",
              placementErrorType: response.phase === "download" ? "result-download" : "photoshop-busy"
            });
            continue;
          }
          upsertRunningTask({
            taskId,
            remoteTaskId: taskId,
            status: "succeeded",
            detail: response && response.documentId
              ? `任务已完成，并已自动贴回 Photoshop 文档 #${response.documentId}${getAutoPlacementFusionSuffix(prepared, response.blendMatch)}。`
              : "任务已完成，并已自动贴回 Photoshop。",
            placementRetryable: false,
            placementErrorType: "",
            placementRetryAt: 0,
            placementRetryCount: 0,
            cachedResult: false,
            filePath: prepared.cachedResult ? "" : prepared.filePath,
            resultImage: prepared.cachedResult ? null : prepared.resultImage,
            finishedAt: Date.now()
          });
        } catch (error) {
          if (downloadCompleted) {
            markAutoPlacementFailed(taskId, error, {
              retryable: false,
              errorType: getAutoPlacementErrorType(error, "placement")
            });
            continue;
          }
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
    if (pendingAutoPlacements.size === 0 || captureInProgress) return;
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
    if (autoPlacementProcessing || pendingAutoPlacements.size === 0 || !modules.runtime.isPluginRuntime() || captureInProgress) return;
    autoPlacementProcessing = true;
    try {
      for (const [taskId, queued] of Array.from(pendingAutoPlacements.entries())) {
        if (captureInProgress) break;
        if (Number(queued.nextRetryAt || 0) > Date.now()) continue;
        try {
          const response = await callAutoPlacementHost(queued);
          if (!response || response.placed !== true) {
            throw new Error("Photoshop 未返回有效的贴回确认");
          }
          const keepGrayLayer = Boolean(queued && queued.sourceDocument && queued.sourceDocument.relightGrayLayer === true);
          const fusionResponse = !keepGrayLayer && modules.blendMatch && typeof modules.blendMatch.applyAutoPlacementFusion === "function"
            ? await modules.blendMatch.applyAutoPlacementFusion(response, queued)
            : null;
          pendingAutoPlacements.delete(taskId);
          markLastResultPlaced(queued);
          if (response && response.document) modules.state.state.currentDocumentInfo = response.document;
          upsertRunningTask({
            taskId,
            remoteTaskId: taskId,
            status: "succeeded",
            detail:
              response && response.documentId
                ? `任务已完成，并已在 Photoshop 空闲后自动贴回文档 #${response.documentId}${getAutoPlacementFusionSuffix(queued, fusionResponse)}。`
                : "任务已完成，并已在 Photoshop 空闲后自动贴回。",
            placementRetryable: false,
            placementErrorType: "",
            placementRetryAt: 0,
            placementRetryCount: 0,
            cachedResult: false,
            filePath: queued.cachedResult ? "" : queued.filePath,
            resultImage: queued.cachedResult ? null : queued.resultImage,
            finishedAt: Date.now()
          });
          logTask(taskId, "place", `返图已恢复执行并贴回 Photoshop：${taskId}`, "success");
        } catch (error) {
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
            const message = error && error.message ? error.message : String(error || "自动贴回 Photoshop 暂不可用");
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
      if (isAutoPlacementBlockedError(error)) {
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
      const outputMode = modules.state.state.settings.autoDetailTransferOutputMode === "grouped" ? "grouped" : "merged";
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

  async function autoPlaceLastResult() {
    return autoPlaceResult(modules.state.state.lastResult);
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
    upsertRunningTask({
      taskId: normalizedTaskId,
      remoteTaskId: result.taskId,
      appName: result.appName,
      sourceDocument: result.sourceDocument,
      status: startsWithCachedResult ? "placing" : "downloading",
      detail: startsWithCachedResult ? "正在使用已缓存的结果贴回 Photoshop。" : "正在刷新云端结果地址并重新下载。",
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
    upsertRunningTask({
      taskId: normalizedTaskId,
      sourceDocument: reassignedSourceDocument,
      placementDocumentId: Number(currentDocument.documentId),
      detail: `已明确改用当前 Photoshop 文档 #${currentDocument.documentId}，正在准备回贴。`,
      placementErrorType: "",
      placementRetryAt: 0,
      placementRetryCount: 0
    });
    modules.ui.logToWorkspace(`返图目标已改为当前 Photoshop 文档 #${currentDocument.documentId}。`, "info");
    return retryTaskAutoPlacement(normalizedTaskId, {
      allowTargetReassignment: true,
      sourceDocument: reassignedSourceDocument
    });
  }

  function markRunCooldown() {
    runButtonCooldownUntil = Date.now() + RUN_BUTTON_COOLDOWN_MS;
    updateRunButtonState();
    window.setTimeout(() => {
      updateRunButtonState();
    }, RUN_BUTTON_COOLDOWN_MS + 80);
  }

  function getRunnableTaskLimit() {
    return Math.max(1, isLocalQueueEnabled() ? 1 : getMaxConcurrentTasks());
  }

  function scheduleRunSubmissionFlush() {
    if (runSubmissionFlushScheduled) return;
    runSubmissionFlushScheduled = true;
    window.setTimeout(() => {
      runSubmissionFlushScheduled = false;
      flushQueuedTasks();
    }, 0);
  }

  function enqueueRunTaskFlow(payload, sourceDocument) {
    if (
      sourceDocument &&
      payload &&
      payload.app &&
      Array.isArray(payload.app.inputs) &&
      payload.app.inputs.some((field) => isPromptField(field) && String((payload.inputs && payload.inputs[field.key]) || "").includes(`${grayInstruction}。`))
    ) {
      sourceDocument = { ...sourceDocument, relightGrayLayer: true };
    }
    const localTaskId = createLocalTaskId();
    const providerLabel = getTaskProviderLabel(payload);
    upsertRunningTask({
      taskId: localTaskId,
      logContext: {
        runId: localTaskId,
        provider: providerLabel,
        region: providerLabel === "RunningHub" ? payload.region : "",
        appName: payload.appName,
        appId: payload.appId,
        model: isThirdPartyRunPayload(payload) ? payload.inputs?.model || payload.config?.selectedModel : "",
        batch: payload._batchTotal > 1 ? `${payload._batchIndex}/${payload._batchTotal}` : ""
      },
      remoteTaskId: "",
      provider: payload.provider || "",
      channelId: payload.channelId || "",
      kind: payload.kind || "",
      region: payload.region,
      apiUrl: payload.apiUrl || (payload.config && payload.config.apiUrl) || "",
      apiKey: payload.apiKey,
      queueMode: "local",
      appName: payload.appName,
      status: "queued",
      detail: `本地排队中，等待前面的 ${providerLabel} 任务完成后自动上传。`,
      sourceDocument,
      createdAt: Date.now(),
      submittedAt: 0
    });
    // Later batch-mode switches must not change where an already queued result goes.
    const willAutoPlace = modules.state.state.settings?.autoReturnToPhotoshop !== false &&
      !(isComfyRunPayload(payload) && payload.autoReturnToPhotoshop === false);
    submissions.enqueue(localTaskId, { payload, sourceDocument, willAutoPlace });
    logTask(localTaskId, "queue", `任务已加入本地队列：${payload.appName || payload.appId || "未命名任务"}`, "info");
    scheduleRunSubmissionFlush();
    return localTaskId;
  }

  function flushQueuedTasks() {
    const queued = submissions.takeAvailable(getRunnableTaskLimit(), getActiveRunningTasks(), getLocalQueuedTasks());
    queued.forEach(({ localTaskId, payload, sourceDocument, willAutoPlace }) => {
      void startRunTaskFlow(payload, sourceDocument, { localTaskId, willAutoPlace })
        .catch((error) => {
          logTask(localTaskId, "queue", `本地队列任务执行异常：${error.message || error}`, "error", error);
        })
        .finally(() => {
          submissions.remove(localTaskId);
          scheduleRunSubmissionFlush();
        });
    });
    updateRunButtonState();
  }

  async function startRunTaskFlow(payload, sourceDocument, { localTaskId, willAutoPlace }) {
    const isThirdPartyTask = isThirdPartyRunPayload(payload);
    const isComfyTask = isComfyRunPayload(payload);
    const statusLabel = getTaskProviderLabel(payload);
    const tempTaskId = localTaskId;
    let activeTaskId = tempTaskId;
    let activeRemoteTaskId = "";
    let stage = "prepare";
    const submissionAccountSnapshot = isThirdPartyTask ? getThirdPartyAccountSnapshot(payload) : null;
    upsertRunningTask({
      taskId: tempTaskId,
      remoteTaskId: "",
      provider: payload.provider || "",
      channelId: payload.channelId || "",
      model: payload && payload.inputs && payload.inputs.model || payload && payload.config && payload.config.selectedModel || "",
      region: payload.region,
      apiUrl: payload.url || payload.apiUrl || (payload.config && payload.config.apiUrl) || "",
      apiKey: payload.apiKey,
      queueMode: "",
      appName: payload.appName,
      status: "submitting",
      detail: isComfyTask
        ? "正在上传图片并提交到 ComfyUI..."
        : isThirdPartyTask
          ? `正在提交到 ${statusLabel}...`
          : payload.instanceType === "plus"
            ? "正在提交到 RunningHub Plus 模式..."
            : "正在提交到 RunningHub...",
      accountSnapshot: submissionAccountSnapshot,
      sourceDocument,
      createdAt: Date.now(),
      submittedAt: Date.now()
    });

    if (submissionAccountSnapshot && submissionAccountSnapshot.balance == null) {
      void refreshThirdPartyAccountSummary(payload, { quiet: true, force: true });
    }

    try {
      if (!payload._originalPreviewSrc) {
        const origPreview = collectPrimaryInputPreviewSrc(payload);
        if (origPreview) payload = { ...payload, _originalPreviewSrc: origPreview };
      }
      if (payload && payload.settings && payload.settings.antiModerationEnabled === true) {
        if (!modules.antiModeration || typeof modules.antiModeration.prepareRunPayload !== "function") {
          throw new Error("防误审模块未加载，请重启插件后重试");
        }
        const preparedAntiMod = await modules.antiModeration.prepareRunPayload(payload, sourceDocument, {
          resolveRemoteImageSrc: async (url, mimeType) => {
            const resolved = await resolveHostImageSrcForAntiModeration({ outputUrl: url, mimeType });
            return resolved.src || url;
          }
        });
        if (preparedAntiMod.applied) {
          payload = preparedAntiMod.payload;
          sourceDocument = preparedAntiMod.sourceDocument;
          const meta = preparedAntiMod.metadata;
          const modeLabel = modules.antiModeration.getColorModeLabel(meta.colorMode, isEnglish());
          const flipText = meta.flipVertical ? " + 上下翻转" : "";
          logTask(
            tempTaskId,
            "prepare",
            `防误审已应用（${modeLabel}${flipText}）：已处理 ${meta.transformedInputKeys.length} 项图像输入，返图后将自动反向还原。`,
            "info"
          );
          upsertRunningTask({
            taskId: tempTaskId,
            sourceDocument,
            detail: `防误审预处理完成，正在提交到 ${statusLabel}...`
          });
        } else if (preparedAntiMod.reason === "no-image-inputs") {
          logTask(tempTaskId, "prepare", "已开启防误审，但当前任务没有可处理的图像输入，将按原参数运行。", "warn");
        }
      }
      if (!isComfyTask && payload && payload.settings && payload.settings.ratioOffsetCorrectionEnabled === true) {
        if (!modules.ratioOffsetCorrection || typeof modules.ratioOffsetCorrection.prepareRunPayload !== "function") {
          throw new Error("比例偏移修正模块未加载，请重启插件后重试");
        }
        const prepared = await modules.ratioOffsetCorrection.prepareRunPayload(payload, sourceDocument);
        if (prepared.applied) {
          payload = prepared.payload;
          sourceDocument = prepared.sourceDocument;
          const correction = prepared.metadata;
          const retainedPercent = Math.max(0, Math.min(100, Math.round(Number(correction.retainedAreaRatio || 0) * 100)));
          const forcedRatio = correction.forcedAspectRatioValue
            ? `，比例字段已强制为 ${correction.forcedAspectRatioValue}`
            : "，未识别到可写入的 1:1 比例字段，将由工作流根据方形主图决定输出比例";
          logTask(tempTaskId, "prepare",
            `比例偏移修正已应用：${correction.originalWidth}x${correction.originalHeight} -> ${correction.squareSize}x${correction.squareSize}，裁回后保留约 ${retainedPercent}% 有效面积${forcedRatio}。`,
            correction.forcedAspectRatioValue ? "info" : "warn"
          );
          upsertRunningTask({
            taskId: tempTaskId,
            sourceDocument,
            detail: `比例偏移修正完成，正在提交到 ${statusLabel}...`
          });
        } else if (prepared.reason === "missing-primary-image") {
          logTask(tempTaskId, "prepare", "已开启比例偏移修正，但当前任务没有可处理的主图，任务将按原参数运行。", "warn");
        }
      }
      stage = "submit";
      const source = isComfyTask ? "" : `${statusLabel}${payload.instanceType === "plus" ? " Plus" : ""} · `;
      logTask(tempTaskId, stage,
        `${source}${payload.appName || payload.appId} · ${Object.keys(payload.inputs || {}).length} 项输入`,
        "info"
      );

      const submitMethod = isComfyTask
        ? "comfyui.submitTask"
        : isThirdPartyTask
          ? getThirdPartyHostMethod(payload, "submitTask")
          : "runninghub.submitTask";
      const pollMethod = isComfyTask
        ? "comfyui.pollTask"
        : isThirdPartyTask
          ? getThirdPartyHostMethod(payload, "pollTask")
          : "runninghub.pollTask";
      const submitPayload = isThirdPartyTask ? { ...payload, requestId: tempTaskId } : payload;
      const taskTimeoutMs = isThirdPartyTask
        ? getThirdPartyGenerationTimeoutMs(payload)
        : Number(payload.settings.timeout || 180) * 1000;
      const grsUploadBudgetMs = payload.provider === "grs"
        ? [payload.inputs?.mainImage, payload.inputs?.referenceImage].filter((image) =>
            image && !String(image.url || "").trim() && (image.dataUrl || image.base64)
          ).length * 2 * GRS_UPLOAD_REQUEST_TIMEOUT_MS
        : 0;
      const submitResult = await modules.runtime.callHost(submitMethod, [submitPayload], {
        timeoutMs: Math.max(10000, taskTimeoutMs + grsUploadBudgetMs + 5000)
      });

      if (isComfyTask && submitResult && modules.comfyui) {
        if (submitResult.seedUpdates) modules.comfyui.applySeedUpdates(submitResult.seedUpdates);
        if (typeof modules.comfyui.onTaskSubmitted === "function") {
          modules.comfyui.onTaskSubmitted(submitResult, payload);
        }
      }

      const remoteTaskId = String(submitResult.taskId || "").trim();
      activeTaskId = remoteTaskId || tempTaskId;
      activeRemoteTaskId = remoteTaskId;
      stage = "run";
      replaceRunningTaskId(tempTaskId, {
        taskId: remoteTaskId,
        remoteTaskId,
        queueMode: "",
        appName: payload.appName,
        status: isThirdPartyTask ? "running" : submitResult.status === "running" ? "remote-running" : "queued",
        detail: `任务已提交，正在等待 ${statusLabel} 返回结果。`,
        sourceDocument,
        submittedAt: Date.now()
      });
      logTask(activeTaskId, "submit",
        isComfyTask && submitResult.uploadReusedCount > 0
          ? `任务已提交：${remoteTaskId}（复用已上传图片 ${submitResult.uploadReusedCount} 张）`
          : `任务已提交：${remoteTaskId}`,
        "success"
      );
      submissions.remove(tempTaskId);
      scheduleRunSubmissionFlush();

      if (isNewApiMidjourneyImageTask(payload)) {
        registerMomoTask(remoteTaskId, payload);
        startTaskStatusTracking(remoteTaskId, payload, sourceDocument, willAutoPlace);
        return;
      }

      const pollArgs = isComfyTask
        ? [{
            url: payload.url,
            taskId: remoteTaskId,
            outputNodeId: String(submitResult.outputNodeId || payload.outputNodeId || ""),
            includeTempOutputs: payload.includeTempOutputs === true,
            timeout: Number(payload.settings && payload.settings.timeout) || 600
          }]
        : [isThirdPartyTask ? { ...payload, taskId: remoteTaskId } : { apiKey: payload.apiKey, taskId: remoteTaskId, region: payload.region, settings: payload.settings }];

      let pollResult = await modules.runtime.callHost(
        pollMethod,
        pollArgs,
        { timeoutMs: taskTimeoutMs + (payload.provider === "gemini" ? 65000 : 15000) }
      );

      if (pollResult && pollResult.failed) {
        const finishedAt = Date.now();
        const failedMessage = normalizeTaskFailureMessage(String(pollResult.message || "任务执行失败").trim(), {
          provider: payload.provider || "",
          channelId: payload.channelId || "",
          model: payload.inputs && payload.inputs.model || payload.config && payload.config.selectedModel || "",
          appName: payload.appName,
          errorCode: pollResult.errorCode,
          httpStatus: pollResult.httpStatus,
          platformErrorMessage: pollResult.errorMessage
        });
        const failureLabel = getTaskFailureLabel({
          status: pollResult.status || "failed",
          errorMessage: failedMessage,
          detail: failedMessage
        });
        upsertRunningTask({
          taskId: remoteTaskId,
          remoteTaskId,
          appName: payload.appName,
          status: "failed",
          detail: failedMessage,
          errorMessage: failedMessage,
          errorCode: pollResult.errorCode,
          httpStatus: pollResult.httpStatus,
          platformErrorMessage: pollResult.errorMessage,
          platformErrorRaw: pollResult.result,
          charge: pollResult.charge,
          balanceCharge: pollResult.balanceCharge,
          coinsCharge: pollResult.coinsCharge,
          pointsCharge: pollResult.pointsCharge,
          chargePending: pollResult.chargePending,
          chargeDisplay: pollResult.chargeDisplay,
          failureLabel,
          sourceDocument,
          finishedAt
        });
        logTask(remoteTaskId, "run", failedMessage, "error", pollResult);
        if (isThirdPartyTask) {
          await refreshThirdPartyAccountAndPatchTaskCharge(remoteTaskId, payload);
        } else if (!isComfyTask) {
          scheduleAccountSummaryRefresh();
        } else if (modules.comfyui && typeof modules.comfyui.onTaskEnded === "function") {
          modules.comfyui.onTaskEnded({
            taskId: remoteTaskId,
            status: "failed",
            message: failedMessage,
            nodeTimings: pollResult.nodeTimings
          });
        }
        return;
      }

      if (pollResult && pollResult.timedOut) {
        const timeoutDetail = pollResult.stillRunning
          ? `本地等待超时，但 ${statusLabel} 状态仍为 ${pollResult.status || "RUNNING"}，已切换为后台追踪。`
          : `本地等待超时，当前状态：${pollResult.status || "未知"}。已切换为后台追踪继续确认。`;
        upsertRunningTask({
          taskId: remoteTaskId,
          remoteTaskId,
          appName: payload.appName,
          status: pollResult.stillRunning ? "remote-running" : "tracking",
          detail: timeoutDetail,
          sourceDocument
        });
        logTask(remoteTaskId, "tracking", timeoutDetail, "warn", pollResult, "tracking");
        startTaskStatusTracking(remoteTaskId, payload, sourceDocument, willAutoPlace);
        return;
      }

      pollResult = await restoreAntiModerationResult(pollResult, payload, sourceDocument, remoteTaskId);
      const completedAt = Date.now();
      const taskOutputs = Array.isArray(pollResult && pollResult.outputs) ? pollResult.outputs : [];
      const taskOrigPreview = String((payload && payload._originalPreviewSrc) || collectPrimaryInputPreviewSrc(payload) || "");
      const taskPromptSummary = extractPromptSummaryFromPayload(payload);
      upsertRunningTask({
        taskId: remoteTaskId,
        remoteTaskId,
        appName: payload.appName,
        status: willAutoPlace ? "placing" : "succeeded",
        galleryPlaced: false,
        detail: willAutoPlace
          ? "任务已完成，结果已返回，准备贴回 Photoshop。"
          : `生成完成（共 ${taskOutputs.length || 1} 张），点击缩略图可对比挑图，或直接点「贴回」。`,
        taskCostTime: pollResult && pollResult.taskCostTime,
        charge: pollResult && pollResult.charge,
        balanceCharge: pollResult && pollResult.balanceCharge,
        coinsCharge: pollResult && pollResult.coinsCharge,
        pointsCharge: pollResult && pollResult.pointsCharge,
        chargePending: pollResult && pollResult.chargePending,
        chargeDisplay: pollResult && pollResult.chargeDisplay,
        outputUrl: String(pollResult.outputUrl || "").trim(),
        dataUrl: String(pollResult.dataUrl || "").trim(),
        previewDataUrl: String(pollResult.previewDataUrl || "").trim(),
        filePath: String(pollResult.filePath || "").trim(),
        outputs: taskOutputs,
        livePreviewDataUrl: "",
        nodeTimings: Array.isArray(pollResult && pollResult.nodeTimings) ? pollResult.nodeTimings : undefined,
        originalPreviewSrc: taskOrigPreview,
        promptSummary: taskPromptSummary,
        resultImage: pollResult.resultImage && typeof pollResult.resultImage === "object" ? pollResult.resultImage : null,
        sourceDocument,
        finishedAt: completedAt
      });
      hydrateTaskOutputPreviews(remoteTaskId, taskOutputs);
      if (isThirdPartyTask) {
        await refreshThirdPartyAccountAndPatchTaskCharge(remoteTaskId, payload);
      } else if (!isComfyTask) {
        scheduleAccountSummaryRefresh();
      }
      setLastResult({
        appName: payload.appName,
        sourceDocument,
        outputUrl: pollResult.outputUrl,
        dataUrl: pollResult.dataUrl,
        filePath: pollResult.filePath,
        resultImage: pollResult.resultImage,
        taskId: remoteTaskId
      });
      if (isComfyTask && modules.comfyui && typeof modules.comfyui.recordTaskResults === "function") {
        modules.comfyui.recordTaskResults(remoteTaskId, taskOutputs, sourceDocument, {
          returned: false,
          taskCostTime: pollResult && pollResult.taskCostTime,
          nodeTimings: pollResult && pollResult.nodeTimings
        });
      }
      if (isComfyTask && modules.comfyui && typeof modules.comfyui.onTaskEnded === "function") {
        modules.comfyui.onTaskEnded({
          taskId: remoteTaskId,
          status: "succeeded",
          taskCostTime: pollResult && pollResult.taskCostTime,
          nodeTimings: pollResult && pollResult.nodeTimings
        });
      }
      recordResultToGallery({
        appName: payload.appName,
        sourceDocument,
        outputUrl: pollResult.outputUrl,
        dataUrl: pollResult.dataUrl,
        previewDataUrl: pollResult.previewDataUrl,
        filePath: pollResult.filePath,
        outputs: taskOutputs,
        resultImage: pollResult.resultImage,
        taskId: remoteTaskId
      }, payload, { returned: false });
      logTask(remoteTaskId, "run", `任务已完成，已取得${pollResult.filePath ? "宿主临时文件" : pollResult.dataUrl ? "内联图片" : "结果地址"}。`, "success");
      if (modules.promptHistory && typeof modules.promptHistory.recordSuccessfulRun === "function") {
        if (isComfyTask && payload && Array.isArray(payload._promptHistoryInputs) && payload._promptHistoryInputs.length > 0) {
          await modules.promptHistory.recordSuccessfulRun({
            appId: payload.appId,
            appName: payload.appName,
            app: { inputs: payload._promptHistoryInputs },
            inputs: payload._promptHistoryValues || {}
          });
        } else if (!isComfyTask) {
          await modules.promptHistory.recordSuccessfulRun(payload);
        }
      }
      if (!willAutoPlace) {
        upsertRunningTask({
          taskId: remoteTaskId,
          remoteTaskId,
          appName: payload.appName,
          status: "succeeded",
          galleryPlaced: false,
          detail: `生成完成（共 ${taskOutputs.length || 1} 张），点击缩略图可对比挑图，或直接点「贴回」。`,
          placementRetryable: false,
          placementErrorType: "",
          placementRetryAt: 0,
          placementRetryCount: 0
        });
        return;
      }
      let placementResponse = null;
      try {
        placementResponse = await autoPlaceTaskOutputs({
          appName: payload.appName,
          sourceDocument,
          outputUrl: pollResult.outputUrl,
          dataUrl: pollResult.dataUrl,
          filePath: pollResult.filePath,
          outputs: Array.isArray(pollResult && pollResult.outputs) ? pollResult.outputs : [],
          resultImage: pollResult.resultImage,
          taskId: remoteTaskId
        }, payload);
        if (placementResponse && placementResponse.queued) {
          upsertRunningTask({
            taskId: remoteTaskId,
            remoteTaskId,
            appName: payload.appName,
            status: placementResponse.phase === "download" ? "downloading" : "placing",
            detail: placementResponse.message || "返图暂未成功，稍后会自动继续。",
            placementErrorType: placementResponse.phase === "download" ? "result-download" : "photoshop-busy"
          });
          return;
        }
      } catch (placementError) {
        markAutoPlacementFailed(remoteTaskId, placementError, { appName: payload.appName });
        return;
      }
      if (isComfyTask && modules.comfyui && typeof modules.comfyui.markTaskResultsReturned === "function") {
        modules.comfyui.markTaskResultsReturned(remoteTaskId);
      }
      if (modules.resultGallery && typeof modules.resultGallery.markTaskReturned === "function") {
        modules.resultGallery.markTaskReturned(remoteTaskId, true);
      }
      const placedIndices = new Set(Array.isArray(placementResponse && placementResponse.placedIndices) ? placementResponse.placedIndices : []);
      const placedOutputs = taskOutputs.map((entry, idx) =>
        entry && typeof entry === "object"
          ? { ...entry, placed: entry.placed === true || placedIndices.has(idx) || Boolean(placementResponse && placementResponse.placed) }
          : entry
      );
      upsertRunningTask({
        taskId: remoteTaskId,
        remoteTaskId,
        appName: payload.appName,
        status: "succeeded",
        galleryPlaced: Boolean(placementResponse && placementResponse.placed),
        outputs: placedOutputs.length > 0 ? placedOutputs : undefined,
        detail:
          Number(placementResponse && placementResponse.placedCount) > 1
            ? `任务已完成，并已自动贴回 ${placementResponse.placedCount} 张结果到 Photoshop${placementResponse.documentId ? ` 文档 #${placementResponse.documentId}` : ""}。`
            : placementResponse && placementResponse.documentId
              ? `任务已完成，并已自动贴回 Photoshop 文档 #${placementResponse.documentId}${placementResponse.blendMatch && placementResponse.blendMatch.ok ? "，对齐与校色完成" : ""}${placementResponse.detailTransfer && placementResponse.detailTransfer.ok !== false ? "，细节迁移完成" : ""}。`
              : placementResponse && placementResponse.placed
                ? "任务已完成，并已自动贴回 Photoshop。"
                : modules.runtime.isPluginRuntime()
                  ? "任务已完成，但 Photoshop 未返回有效的贴回确认。"
                  : "任务已完成，浏览器预览模式不会自动贴回 Photoshop。",
        placementRetryable: false,
        placementErrorType: "",
        placementRetryAt: 0,
        placementRetryCount: 0
      });
    } catch (error) {
      const message = error && error.message ? error.message : String(error || "任务执行失败");
      const rawMessage = String(message).trim();
      const normalizedMessage = normalizeTaskFailureMessage(rawMessage, {
        provider: payload.provider || "",
        channelId: payload.channelId || "",
        model: payload.inputs && payload.inputs.model || payload.config && payload.config.selectedModel || "",
        appName: payload.appName,
        errorCode: error && error.errorCode,
        httpStatus: error?.httpStatus,
        platformErrorMessage: error && error.errorMessage
      });
      const cancelled = /cancel|中断|取消/i.test(rawMessage);
      if (activeRemoteTaskId && !cancelled && !isComfyTask && isTransientTaskErrorMessage(rawMessage)) {
        const retryDetail = `网络波动或状态查询暂不可用：${normalizedMessage}。已保留 taskId，并切换为后台追踪继续确认 ${statusLabel} 结果。`;
        upsertRunningTask({
          taskId: activeTaskId,
          remoteTaskId: activeRemoteTaskId,
          appName: payload.appName,
          status: "tracking",
          detail: retryDetail,
          errorMessage: "",
          sourceDocument
        });
        logTask(activeTaskId, "tracking", retryDetail, "warn", error, "tracking");
        startTaskStatusTracking(activeRemoteTaskId, payload, sourceDocument, willAutoPlace);
        return;
      }
      const failureLabel = getTaskFailureLabel({
        status: cancelled ? "cancelled" : "failed",
        errorMessage: normalizedMessage,
        detail: normalizedMessage
      });
      if (cancelled && activeRemoteTaskId) {
        stopTaskStatusTracking(activeRemoteTaskId);
        pendingAutoPlacements.delete(activeRemoteTaskId);
      }
      upsertRunningTask({
        taskId: activeTaskId,
        remoteTaskId: activeRemoteTaskId,
        appName: payload.appName,
        status: cancelled ? "cancelled" : "failed",
        detail: cancelled ? "任务已取消。" : normalizedMessage,
        errorMessage: cancelled ? "" : normalizedMessage,
        errorCode: cancelled ? null : error?.errorCode,
        httpStatus: cancelled ? 0 : error?.httpStatus,
        platformErrorMessage: cancelled ? "" : error?.errorMessage,
        platformErrorRaw: cancelled ? null : error?.raw,
        livePreviewDataUrl: "",
        failureLabel,
        sourceDocument,
        finishedAt: Date.now()
      });
      if (isComfyTask && modules.comfyui && typeof modules.comfyui.onTaskEnded === "function") {
        modules.comfyui.onTaskEnded({
          taskId: activeRemoteTaskId || activeTaskId,
          status: cancelled ? "cancelled" : "failed",
          message: cancelled ? "已中止" : normalizedMessage
        });
      }
      if (isThirdPartyTask) {
        void refreshThirdPartyAccountSummary(payload, { quiet: true, force: true });
      } else if (!isComfyTask) {
        scheduleAccountSummaryRefresh();
      }
      logTask(activeTaskId, cancelled ? "cancel" : stage,
        stage === "prepare" ? rawMessage : normalizedMessage, cancelled ? "warn" : "error", error);
    }
  }

  async function captureSubmissionDestination(payload, app, values, fallback = null) {
    const thirdParty = isThirdPartyRunPayload(payload);
    const main = values && values.mainImage;
    const captured = resolveSourceDocumentFromImageInputs(app, thirdParty ? { mainImage: main } : values);
    const target = captured || fallback || captureSourceDocumentInfo();
    const ratio = String((payload && payload.inputs && payload.inputs.aspectRatio) || "");
    const blendMatch = thirdParty && modules.blendMatch && typeof modules.blendMatch.getSettings === "function"
      ? { ...modules.blendMatch.getSettings() }
      : null;
    const bounds = (captured && captured.generativeFill && captured.generativeFill.contextBounds) || (captured && captured.selectionBounds) || getDocumentCanvasBounds(captured);
    const preview = captured && blendMatch && blendMatch.autoEnabled ? getImageAssetPreviewSrc(main) : "";
    const [doc, reference] = await Promise.all([target, samplePlacementReference(preview, bounds).catch(() => null)]);
    return thirdParty && doc && doc.hasActiveDocument
      ? { ...doc, thirdPartyPlacement: { ratio, blendMatch, reference } }
      : doc;
  }

  // Cover the entire asynchronous capture, including the period before cooldown starts.
  async function prepareSubmission(prepare) {
    if (preparingSubmission) return;
    preparingSubmission = true;
    try {
      updateRunButtonState();
      return await prepare();
    } finally {
      preparingSubmission = false;
      updateRunButtonState();
    }
  }

  function runCurrentWorkspaceTask(options = {}) {
    return prepareSubmission(() => prepareWorkspaceTask(options));
  }

  async function prepareWorkspaceTask(options) {
    if (captureInProgress) throw new Error("正在捕获图像，请等待图像完成后再运行。");
    if (modules.state.state.workspaceMode === "comfyui") {
      if (!modules.comfyui || typeof modules.comfyui.buildComfyRunPayload !== "function") {
        throw new Error("ComfyUI 桥接模块未加载");
      }
      if (!canAcceptQueuedSubmission()) {
        throw new Error(`已达到最大并发数 ${getMaxConcurrentTasks()}，请等待部分任务完成后再继续发送。`);
      }
      if (isRunCooldownActive()) {
        throw new Error("请不要短时间连续点击运行按钮，稍后再试。");
      }
      clearLastResult();
      const batchCount = getCurrentBatchDrawCount();
      const { payload, sourceDocument } = await modules.comfyui.buildComfyRunPayload();
      markRunCooldown();
      const batchGroupId = batchCount > 1 ? modules.runtime.createId("batch") : "";
      for (let i = 0; i < batchCount; i += 1) {
        const taskPayload = {
          ...payload,
          editedValues: { ...(payload.editedValues || {}) },
          _batchGroupId: batchGroupId,
          _batchIndex: i + 1,
          _batchTotal: batchCount
        };
        // For multi-batch runs, automatically randomize/vary seeds on subsequent batch entries when seed is fixed
        if (i > 0 && modules.comfyui && typeof modules.comfyui.varyBatchSeeds === "function") {
          modules.comfyui.varyBatchSeeds(taskPayload.editedValues, i);
        }
        enqueueRunTaskFlow(taskPayload, sourceDocument);
      }
      return;
    }
    validateRunPayload();
    clearLastResult();
    const payload = buildRunPayload(options);
    if (payload.instanceType === "plus" && modules.state.state.settings.plusModeEnabled !== true) {
      throw new Error("请先在设置页高级设置中开启 Plus 模式。");
    }
    const batchCount = getCurrentBatchDrawCount();
    const originalPreviewSrc = collectPrimaryInputPreviewSrc(payload);
    if (!modules.runtime.isPluginRuntime()) {
      modules.ui.logToWorkspace(
        `浏览器预览模式已生成任务负载（×${batchCount}）：provider=${payload.provider || "runninghub"} appId=${payload.appId} inputCount=${Object.keys(payload.inputs || {}).length}`,
        "info"
      );
      if (modules.resultGallery && typeof modules.resultGallery.generateDemoBatch === "function") {
        const engine = isThirdPartyRunPayload(payload) ? "thirdParty" : "runninghub";
        const demoAppName = payload.appName || modules.state.getAppDisplayName(modules.state.state.currentApp);
        const demoItems = await modules.resultGallery.generateDemoBatch({
          count: batchCount,
          appName: demoAppName,
          engine,
          promptSummary: extractPromptSummaryFromPayload(payload),
          originalPreviewSrc
        });
        const autoReturnDemo = modules.state?.state?.settings?.autoReturnToPhotoshop !== false;
        demoItems.forEach((item, idx) => {
          upsertRunningTask({
            taskId: item.taskId,
            remoteTaskId: item.taskId,
            provider: isThirdPartyRunPayload(payload) ? payload.provider || "grs" : "runninghub",
            appName: demoAppName,
            status: "succeeded",
            galleryPlaced: autoReturnDemo,
            dataUrl: item.dataUrl,
            originalPreviewSrc: item.originalPreviewSrc,
            promptSummary: item.promptSummary,
            detail: autoReturnDemo
              ? `[演示] ${item.label || `候选 #${idx + 1}`} 已模拟贴回，点击左侧缩略图可卷帘对比。`
              : `[演示] ${item.label || `候选 #${idx + 1}`} 已生成待挑选，点击缩略图对比或点「贴回」。`,
            createdAt: Date.now() - 8000 - idx * 500,
            finishedAt: Date.now()
          });
          if (autoReturnDemo && modules.resultGallery && typeof modules.resultGallery.markItemReturned === "function") {
            modules.resultGallery.markItemReturned(item.id, true);
          }
        });
        if (demoItems.length > 0) {
          modules.ui.logToWorkspace(
            `[V3.1 演示] 已生成 ${demoItems.length} 条融合任务卡片，点击卡片缩略图或顶部「${demoItems.length >= 2 ? "宫格挑卡" : "大图对比"}」体验卷帘对比、同步缩放与图生图接力。`,
            "success"
          );
        }
      }
      return;
    }
    if (!payload.apiKey) {
      if (isThirdPartyRunPayload(payload)) throw new Error(`请先在第三方支持中配置 ${getTaskProviderLabel(payload)} API Key`);
      throw new Error("请先在设置页保存 RunningHub API Key");
    }
    if (!payload.appId) throw new Error("当前应用缺少有效的 appId，请到设置页重新保存该应用后再运行");
    if (!canAcceptQueuedSubmission()) {
      throw new Error(`已达到最大并发数 ${getMaxConcurrentTasks()}，请等待部分任务完成后再继续发送。`);
    }
    if (isRunCooldownActive()) {
      throw new Error("请不要短时间连续点击运行按钮，稍后再试。");
    }

    markRunCooldown();
    const [sourceDocument] = await Promise.all([
      captureSubmissionDestination(payload, modules.state.state.currentApp, modules.state.state.formValues),
      persistThirdPartyLastSelection()
    ]);
    const batchGroupId = batchCount > 1 ? modules.runtime.createId("batch") : "";
    for (let i = 0; i < batchCount; i += 1) {
      const taskPayload = {
        ...payload,
        _originalPreviewSrc: originalPreviewSrc,
        _batchGroupId: batchGroupId,
        _batchIndex: i + 1,
        _batchTotal: batchCount
      };
      enqueueRunTaskFlow(taskPayload, sourceDocument);
    }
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
          button.querySelector(".image-capture-resolution-badge").textContent = resolution === "native" ? "" : resolution.toUpperCase();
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
      runButton.addEventListener("click", async () => {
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
