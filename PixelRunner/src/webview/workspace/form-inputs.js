import { encodeLocalImageAsJpeg, readImageFileAsDataUrl } from "../local-image.js";
import { CAPTURE_PREVIEW_MAX_DIMENSION, CAPTURE_RESOLUTION_LIMITS } from "../../shared/capture-resolution.js";
import { formatImageAssetMeta } from "../image-asset-meta.js";
import { pickLocaleText } from "../../shared/i18n.js";
import { getMomoVersionOptions, getMomoReferenceUrls, MOMO_MJ_REFERENCES } from "../../shared/gemini-config.js";

export function createFormInputs({
  modules, renderWorkspace, captureCurrentDocumentImage
}) {
  function getImageCaptureResolution() {
    return modules.state.state.settings?.captureResolution || "native";
  }

  function getCaptureResolutionTitle(resolution) {
    const label = resolution === "native" ? pickLocaleText("原生", "Native") : resolution.toUpperCase();
    return `${pickLocaleText("捕获分辨率", "Capture resolution")} · ${label}`;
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

  function getImageInputEmptyBehavior(input) {
    return String((input && (input.emptyBehavior || input.emptyBehaviour || input.emptyPolicy || input.onEmpty)) || "")
      .trim()
      .toLowerCase();
  }

  function normalizePayloadInputs(app, formValues) {
    const inputs = Array.isArray(app && app.inputs) ? app.inputs : [];
    const source = formValues && typeof formValues === "object" ? formValues : {};
    const out = { ...source };
    inputs.forEach((input) => {
      const key = String((input && input.key) || "").trim();
      if (!key || !(key in out)) return;
      if (!isImageInput(input)) return;
      const asset = out[key];
      const value = buildImageInputPayloadValue(asset);
      if (app.momoMidjourney && hasImageAsset(asset)) {
        // Send only the upload copy across the bridge, never a preview in preference to raw upload bytes.
        if (asset.uploadBase64 && !asset.uploadDataUrl) value.dataUrl = "";
        if (value.dataUrl) value.base64 = "";
      }
      out[key] = value;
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

  function fieldLabel(input) {
    const label = String(input.label || input.name || input.key || "").trim();
    if (/^image$/i.test(label) && isImageInput(input) && findImageInputs(modules.state.state.currentApp)[0] === input) {
      return pickLocaleText("主图", "Main image");
    }
    if (/^(text|prompt)$/i.test(label) && isPrimaryPromptField(input)) return pickLocaleText("提示词", "Prompt");
    return label;
  }

  function renderImageField(input) {
    const runtime = modules.runtime;
    const state = modules.state.state;
    const key = String(input.key || "").trim();
    const label = runtime.escapeHtml(fieldLabel(input));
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
      : "";
    const captureMeta = hasAssignedAsset
      ? formatImageAssetMeta(asset)
      : "";
    const requiredMark = isRequiredInput(input) ? '<span class="field-required">*</span>' : "";
    const clearLabel = pickLocaleText("清空", "Clear");
    const emptyHint = pickLocaleText("从 Photoshop 捕获，或拖入图片", "Capture from Photoshop or drop an image");
    const localLabel = pickLocaleText("本地", "Local");
    const captureResolution = getImageCaptureResolution();
    const resolutionLabel = pickLocaleText("捕获分辨率", "Capture resolution");
    const settingsTitle = runtime.escapeHtml(getCaptureResolutionTitle(captureResolution));

    return `
      <div class="field dynamic-field image-field">
        <div class="image-binding-card image-capture-field-card" data-action="capture-field-image" data-form-key="${runtime.escapeHtml(key)}" tabindex="0" role="group" aria-label="${label}" data-reference-slot="${runtime.escapeHtml(key)}" data-filled="${hasImageFieldValue(asset)}" title="${pickLocaleText("Ctrl / Cmd + V 粘贴图片，或拖入任务/画廊缩略图", "Ctrl / Cmd + V to paste, or drag a task or gallery thumbnail here")}">
          <div class="image-capture-stage ${hasAssignedAsset ? "image-capture-stage-filled" : "image-capture-stage-empty"}" data-image-drop-zone="true" data-form-key="${runtime.escapeHtml(key)}">
            <div class="image-capture-stage-corners">
              <span class="image-capture-corner-label">${label}${requiredMark}</span>
              <div class="image-capture-corner-actions">
                <button class="mini-btn image-capture-settings-btn" type="button" data-action="toggle-capture-resolution" title="${settingsTitle}" aria-label="${settingsTitle}" aria-expanded="false">
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 7h8m5 0h5M3 17h3m5 0h10"></path><circle cx="13.5" cy="7" r="2.5"></circle><circle cx="8.5" cy="17" r="2.5"></circle></svg>
                  <span class="image-capture-resolution-badge">${captureResolution === "native" ? pickLocaleText("原生", "Native") : runtime.escapeHtml(captureResolution.toUpperCase())}</span>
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
                ? `<div class="image-capture-preview"><img src="${runtime.escapeHtml(previewSrc)}" alt="${label}" decoding="async" /></div>`
                : `
                  <div class="image-capture-stage-empty-inner">
                    <svg class="capture-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M12 8v8m-4-4h8"/></svg>
                    <div class="image-capture-stage-text">${emptyHint}</div>
                  </div>
                `
            }
            <div class="inline-actions image-capture-stage-actions">
              <button class="mini-btn image-capture-primary-btn" type="button" data-action="capture-field-image" data-form-key="${runtime.escapeHtml(key)}">${captureLabel}</button>
            </div>
            <button class="mini-btn image-capture-local-btn" type="button" data-action="select-local-image" data-form-key="${runtime.escapeHtml(key)}">${localLabel}</button>
            <input class="local-image-file-input" type="file" accept="image/*" data-local-image-key="${runtime.escapeHtml(key)}" hidden />
          </div>
          ${hasAssignedAsset ? `<div class="image-capture-stage-note">${runtime.escapeHtml(captureSource)}${captureMeta ? ` · ${runtime.escapeHtml(captureMeta)}` : ""}</div>` : ""}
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

  function renderField(input) {
    const runtime = modules.runtime;
    const state = modules.state.state;
    const key = String(input.key || "").trim();
    const label = runtime.escapeHtml(fieldLabel(input));
    const requiredMark = isRequiredInput(input) ? '<span class="field-required">*</span>' : "";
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
    // Let the user clear a depth reference after changing versions.
    const disableDepth = !options.depth && !hasImageAsset(values.depthImage) && !String(values.depthReferenceUrl || "").trim();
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
      const linksKey = ref.linksKey;
      const field = container.querySelector(`[data-form-key="${linksKey}"]`);
      const hint = container.querySelector(`#mj-error-${ref.key}`);
      const label = pickLocaleText(ref.zh, ref.en);
      try {
        const urls = getMomoReferenceUrls(ref, values[linksKey]);
        total += urls.length;
        const captured = hasImageAsset(values[ref.imageKey]) ? 1 : 0;
        if (ref.key === "depthReferenceUrl" && captured && urls.length) throw new Error("深度参考图和链接只能选一个。");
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
          ? "Use one depth image or one public HTTP(S) image URL." : "Paste one public HTTP(S) image URL per line.");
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
    const filled = MOMO_MJ_REFERENCES.find(({ key, imageKey, linksKey }) =>
      hasImageAsset(values[imageKey]) || String(values[linksKey] || values[key] || "").trim());
    const active = previous?.querySelector("[data-mj-role]")?.value || filled?.key || "imageUrls";
    const roles = MOMO_MJ_REFERENCES.map(ref =>
      `<option value="${ref.key}" ${active === ref.key ? "selected" : ""}>${t(ref.zh, ref.en)}</option>`
    ).join("");
    const slots = MOMO_MJ_REFERENCES.map(({ key, imageKey, linksKey }) => `
      <div class="mj-slot" data-mj-slot="${key}" ${active === key ? "" : "hidden"}>
        ${fields[imageKey] ? render(imageKey) : ""}
        ${render(linksKey)}
        <span class="dynamic-field-hint mj-url-error" id="mj-error-${key}" role="alert" hidden></span>
        ${key === "imageUrls" ? render("imageWeight") : ""}
      </div>`).join("");
    return `<div class="mj-form">
      ${render("prompt")}
      ${app.momoMidjourney ? "" : `<span class="dynamic-field-hint mj-v9-warning" data-mj-v9-warning role="status" hidden>${t("V9 的 Base64 参考图可能需要中转站适配，暂时无法保证可用。", "V9 Base64 references may require relay support and might not work yet.")}</span>`}
      ${grid("mj-basic")}
      <span class="dynamic-field-hint">${t("每次生成 4 张，按所选速度计费。", "Four images per request, billed at the selected speed.")}</span>
      <details class="mj-parameters mj-refs" ${open(".mj-refs")}>
        <summary>${t("参考图", "References")}<span data-mj-count></span></summary>
        <label class="field"><span class="field-label">${t("参考用途", "Use image for")}</span>
          <select class="field-input" data-mj-role>${roles}</select>
        </label>
        ${slots}
        <div class="mj-reference-help">
          <span class="dynamic-field-hint" role="status">${app.momoMidjourney
            ? t("开始生成时，捕获或导入的参考图会上传到墨墨图床。支持 JPEG、PNG、WebP，每张不超过 20 MiB。持有签名链接的人可在 24 小时内查看图片。",
              "Captured or imported references upload to Momo when you start. JPEG, PNG or WebP, up to 20 MiB each. Anyone with the signed link can view the image for 24 hours.")
            : t("捕获图像会以 Base64 随请求发送。", "Captured images are sent as Base64 with the request.")}</span>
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
    const fields = visibleInputs.filter(input => !input.group).map(input => {
      const field = renderField(input);
      if (!isImageInput(input) || !/^referenceImage\d*$/.test(input.key) || isRequiredInput(input) || input.warning || hasImageFieldValue(modules.state.state.formValues[input.key])) return field;
      return `<details class="optional-reference"><summary>${pickLocaleText("添加", "Add")} ${modules.runtime.escapeHtml(fieldLabel(input))} · ${pickLocaleText("可选", "Optional")}</summary>${field}</details>`;
    });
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
    if (missing.length) {
      const names = missing.map(fieldLabel).join(pickLocaleText("、", ", "));
      const error = new Error(pickLocaleText(`请先填写必填项：${names}`, `Required fields: ${names}`));
      error.missingFieldKey = missing[0].key;
      throw error;
    }
  }

  function validateAppValues(app, values) {
    const effectiveValues = values && typeof values === "object" ? values : {};
    const missing = (Array.isArray(app && app.inputs) ? app.inputs : [])
      .filter(isRequiredInput)
      .filter((input) => isMissingRequiredValue(input, effectiveValues[input.key]));
    if (missing.length > 0) throw new Error(`请先填写必填项：${missing.map((item) => item.label || item.key).join("、")}`);
    return effectiveValues;
  }

  return {
    getImageCaptureResolution, getCaptureResolutionTitle, isImageInput, isNumericInput,
    formatNumericInputValue, getNormalizedFieldValue, isPromptField, isPrimaryPromptField,
    hasImageAsset, findImageInputs, getResultDefaultLayerName, formatSelectionLabel,
    cloneSelectionBounds, getDocumentCanvasBounds, getImageCaptureSettings, cloneCaptureAsset,
    getImageAssetPreviewSrc, buildImageInputPayloadValue, normalizePayloadInputs,
    pushCapturedAsset, clearImageInputValue, logImageCaptureTrace, captureAndAssignToInput,
    buildLocalImageAsset, applyLocalImageFile, handleLocalImageFile, renderImageInputArea,
    formatPromptLengthHint, syncNewApiMidjourneyVersionFields,
    syncNewApiMidjourneyReferenceFields, renderAppFields, captureWorkspaceFormSnapshot,
    restoreWorkspaceFormSnapshot, collectFormValuesFromDom, resolveSourceDocumentFromImageInputs,
    fieldLabel, isRequiredInput, isMissingRequiredValue, validateRunPayload, validateAppValues
  };
}
