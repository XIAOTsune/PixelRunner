import { applyBlendMatchColorToRgb } from "../shared/blend-match-color.js";

import { pickLocaleText, t } from "../shared/i18n.js";
import { analyzeFaces } from "./blend-match/face-landmarker.js";
import { applyGlobalAndLocalWarp } from "../shared/blend-match-warp.js";

(function initBlendMatchModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});

  const DEFAULT_SETTINGS = {
    autoEnabled: false,
    mode: "balanced",
    totalStrength: 100,
    toneStrength: 78,
    colorMatchStrength: 76,
    luminanceStrength: 82,
    colorStrength: 76,
    saturationStrength: 62,
    contrastStrength: 58,
    featherRadius: 72,
    createBackupLayer: true,
    pixelPipelineEnabled: true,
    alignmentEnabled: true,
    faceAlignmentEnabled: true,
    alignmentMaxOffset: 120,
    alignmentScaleEnabled: true,
    alignmentFlex: 56,
    alignmentMaxScale: 2.24,
    alignmentMaxRotation: 1.56,
    alignmentMaxStretch: 2.24,
    localAlignmentEnabled: true,
    previewMaxEdge: 512
  };
  const LEGACY_DEFAULT_SETTINGS = {
    mode: "balanced",
    totalStrength: 70,
    luminanceStrength: 75,
    colorStrength: 65,
    saturationStrength: 50,
    contrastStrength: 45,
    featherRadius: 12,
    alignmentMaxOffset: 8,
    alignmentMaxScale: 2,
    alignmentMaxRotation: 1.5,
    alignmentMaxStretch: 2
  };
  const GPU_ALIGNMENT_SEED_GRACE_MS = 120;
  const GPU_ALIGNMENT_SEED_TTL_MS = 30000;

  const MODE_PRESETS = {
    natural: { toneStrength: 68, colorMatchStrength: 62, alignmentMaxOffset: 120, alignmentFlex: 56 },
    // Color modes must not silently reduce the baseline correction range.
    balanced: { toneStrength: 78, colorMatchStrength: 76, alignmentMaxOffset: 120, alignmentFlex: 56 },
    strong: { toneStrength: 90, colorMatchStrength: 86, alignmentMaxOffset: 120, alignmentFlex: 56 }
  };
  const MODE_LABELS = {
    natural: "自然",
    balanced: "均衡",
    strong: "强效"
  };

  const localState = {
    settings: { ...DEFAULT_SETTINGS },
    open: false,
    compareSavedSplit: null,
    busy: false,
    previewBusy: false,
    preview: null,
    previewRenderer: null,
    alignmentEngine: null,
    alignmentGpuUnavailableReason: "",
    alignmentValidationDone: false,
    previewPlanBusy: false,
    planRevision: 0,
    replanTimer: 0,
    captureRevision: 0,
    previewGpuDiagnosticBusy: false,
    latestGpuAlignmentSeed: null,
    gpuAlignmentSeedWaiters: [],
    previewRenderMode: "cpu",
    previewAssets: null,
    previewCache: null,
    previewAssetSeq: 0,
    previewRenderTimer: 0,
    previewRenderQueued: false,
    previewView: {
      scale: 1,
      x: 0,
      y: 0,
      split: 0.5,
      isPanning: false,
      startX: 0,
      startY: 0,
      startPanX: 0,
      startPanY: 0
    }
  };

  function clampNumber(value, min, max, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
  }

  function normalizeSettings(settings) {
    const source = settings && typeof settings === "object" ? settings : {};
    const requestedMode = String(source.mode || "");
    const mode = Object.prototype.hasOwnProperty.call(MODE_LABELS, requestedMode)
      ? requestedMode
      : DEFAULT_SETTINGS.mode;
    const preset = MODE_PRESETS[mode];
    const toneStrength = clampNumber(source.toneStrength, 0, 100, preset.toneStrength);
    const colorMatchStrength = clampNumber(source.colorMatchStrength, 0, 100, preset.colorMatchStrength);
    const alignmentFlex = clampNumber(source.alignmentFlex, 0, 100, preset.alignmentFlex);
    // Upgrade the old 72/96 px presets once, so changing color modes on an
    // existing installation cannot silently change the search distance.
    const priorOffset = Number(source.alignmentMaxOffset);
    const alignmentMaxOffset = [72, 96].includes(priorOffset)
      ? DEFAULT_SETTINGS.alignmentMaxOffset
      : clampNumber(source.alignmentMaxOffset, 1, 320, preset.alignmentMaxOffset);
    const detailed = deriveDetailedSettings({
      toneStrength,
      colorMatchStrength,
      alignmentFlex,
      alignmentEnabled: source.alignmentEnabled !== false
    });
    return {
      autoEnabled: Boolean(source.autoEnabled),
      mode,
      totalStrength: clampNumber(source.totalStrength, 0, 100, DEFAULT_SETTINGS.totalStrength),
      toneStrength,
      colorMatchStrength,
      luminanceStrength: detailed.luminanceStrength,
      colorStrength: detailed.colorStrength,
      saturationStrength: detailed.saturationStrength,
      contrastStrength: detailed.contrastStrength,
      featherRadius: clampNumber(source.featherRadius, 0, 128, DEFAULT_SETTINGS.featherRadius),
      createBackupLayer: source.createBackupLayer !== false,
      pixelPipelineEnabled: true,
      alignmentEnabled: source.alignmentEnabled !== false,
      faceAlignmentEnabled: source.faceAlignmentEnabled !== false,
      alignmentMaxOffset,
      alignmentScaleEnabled: detailed.alignmentScaleEnabled,
      alignmentFlex,
      alignmentMaxScale: detailed.alignmentMaxScale,
      alignmentMaxRotation: detailed.alignmentMaxRotation,
      alignmentMaxStretch: detailed.alignmentMaxStretch,
      localAlignmentEnabled: detailed.localAlignmentEnabled,
      previewMaxEdge: clampNumber(source.previewMaxEdge, 256, 768, DEFAULT_SETTINGS.previewMaxEdge)
    };
  }

  function deriveDetailedSettings(settings) {
    const tone = clampNumber(settings && settings.toneStrength, 0, 100, DEFAULT_SETTINGS.toneStrength);
    const color = clampNumber(settings && settings.colorMatchStrength, 0, 100, DEFAULT_SETTINGS.colorMatchStrength);
    const flex = clampNumber(settings && settings.alignmentFlex, 0, 100, DEFAULT_SETTINGS.alignmentFlex);
    const alignmentEnabled = !settings || settings.alignmentEnabled !== false;
    return {
      luminanceStrength: tone <= 0 ? 0 : clampNumber(tone + 4, 0, 100, DEFAULT_SETTINGS.luminanceStrength),
      contrastStrength: tone <= 0 ? 0 : clampNumber(tone * 0.74, 0, 100, DEFAULT_SETTINGS.contrastStrength),
      colorStrength: color <= 0 ? 0 : color,
      saturationStrength: color <= 0 ? 0 : clampNumber(color * 0.82, -100, 100, DEFAULT_SETTINGS.saturationStrength),
      alignmentScaleEnabled: alignmentEnabled && flex > 0,
      localAlignmentEnabled: alignmentEnabled,
      alignmentMaxScale: Math.max(0, Math.min(4, Number((flex * 0.04).toFixed(2)))),
      alignmentMaxRotation: Math.max(0, Math.min(3, Number((flex * 0.0278).toFixed(2)))),
      alignmentMaxStretch: Math.max(0, Math.min(4, Number((flex * 0.04).toFixed(2))))
    };
  }

  function getStorageKey() {
    return (modules.state && modules.state.STORAGE_KEYS && modules.state.STORAGE_KEYS.BLEND_MATCH_SETTINGS) || "pixelrunner.blendMatch.settings.v1";
  }

  async function loadSettings() {
    try {
      const raw = await modules.runtime.storageGetItem(getStorageKey());
      const parsed = modules.runtime.readJsonText(raw, DEFAULT_SETTINGS);
      const shouldUpgradeDefaults = parsed && typeof parsed === "object" && Object.keys(LEGACY_DEFAULT_SETTINGS).every((key) => {
        return String(parsed[key]) === String(LEGACY_DEFAULT_SETTINGS[key]);
      });
      localState.settings = shouldUpgradeDefaults
        ? normalizeSettings({ ...DEFAULT_SETTINGS, autoEnabled: Boolean(parsed.autoEnabled) })
        : normalizeSettings(parsed);
      if (shouldUpgradeDefaults) void persistSettings();
    } catch (_) {
      localState.settings = { ...DEFAULT_SETTINGS };
    }
    renderSettings();
  }

  async function persistSettings() {
    try {
      await modules.runtime.storageSetItem(getStorageKey(), JSON.stringify(localState.settings));
    } catch (_) {}
  }

  function getById(id) {
    return modules.runtime && modules.runtime.getById ? modules.runtime.getById(id) : document.getElementById(id);
  }

  function setText(id, value) {
    const node = getById(id);
    if (node) node.textContent = String(value);
  }

  function setValue(id, value) {
    const input = getById(id);
    if (input) input.value = String(value);
  }

  function setChecked(id, checked) {
    const input = getById(id);
    if (input) input.checked = Boolean(checked);
  }

  function renderSettings() {
    const settings = localState.settings;
    const modeLabel = t("tools.blendMatch.mode" + settings.mode[0].toUpperCase() + settings.mode.slice(1), undefined, MODE_LABELS[settings.mode]);
    setText("blendMatchModeBadge", modeLabel);
    const alignmentLabel = !settings.alignmentEnabled ? pickLocaleText("对齐关", "Alignment off")
      : settings.faceAlignmentEnabled ? pickLocaleText("像素 + 人脸", "Pixels + faces") : pickLocaleText("像素对齐", "Pixels");
    setText("blendMatchQuickHint", `${alignmentLabel} / ${pickLocaleText("校色", "Color")} ${settings.totalStrength}% / ${pickLocaleText("羽化", "Feather")} ${settings.featherRadius}px`);
    setText("blendMatchTotalValue", settings.totalStrength);
    setText("blendMatchToneValue", settings.toneStrength);
    setText("blendMatchColorMatchValue", settings.colorMatchStrength);
    setText("blendMatchFeatherValue", settings.featherRadius);
    setText("blendMatchAlignValue", settings.alignmentMaxOffset);
    setText("blendMatchAlignmentFlexValue", settings.alignmentFlex);
    setValue("blendMatchModeInput", settings.mode);
    setValue("blendMatchTotalInput", settings.totalStrength);
    setValue("blendMatchToneInput", settings.toneStrength);
    setValue("blendMatchColorMatchInput", settings.colorMatchStrength);
    setValue("blendMatchFeatherInput", settings.featherRadius);
    setValue("blendMatchAlignInput", settings.alignmentMaxOffset);
    setValue("blendMatchAlignmentFlexInput", settings.alignmentFlex);
    setChecked("blendMatchBackupToggle", settings.createBackupLayer);
    setChecked("blendMatchAlignmentToggle", settings.alignmentEnabled);
    setChecked("blendMatchFaceToggle", settings.faceAlignmentEnabled);
    const faceToggle = getById("blendMatchFaceToggle");
    if (faceToggle) faceToggle.disabled = !settings.alignmentEnabled;
    renderFaceStatus();
    setChecked("blendMatchAutoToggle", settings.autoEnabled);
    setChecked("blendMatchModalAutoToggle", settings.autoEnabled);
    document.querySelectorAll("[data-blend-match-mode]").forEach((button) => {
      const active = button.getAttribute("data-blend-match-mode") === settings.mode;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    if (modules.ui && typeof modules.ui.syncAllSliderFills === "function") {
      modules.ui.syncAllSliderFills(getById("blendMatchModal") || document);
    }
    updatePreviewControls();
  }

  function readSettingsFromInputs(event) {
    const modeInput = getById("blendMatchModeInput");
    const totalInput = getById("blendMatchTotalInput");
    const toneInput = getById("blendMatchToneInput");
    const colorMatchInput = getById("blendMatchColorMatchInput");
    const featherInput = getById("blendMatchFeatherInput");
    const alignInput = getById("blendMatchAlignInput");
    const alignmentFlexInput = getById("blendMatchAlignmentFlexInput");
    const backupToggle = getById("blendMatchBackupToggle");
    const alignmentToggle = getById("blendMatchAlignmentToggle");
    const faceToggle = getById("blendMatchFaceToggle");
    const autoToggle = getById("blendMatchAutoToggle");
    const modalAutoToggle = getById("blendMatchModalAutoToggle");
    const targetId = event && event.target ? String(event.target.id || "") : "";
    const nextAutoEnabled = targetId === "blendMatchModalAutoToggle" && modalAutoToggle
      ? modalAutoToggle.checked
      : autoToggle
        ? autoToggle.checked
        : localState.settings.autoEnabled;
    const previous = localState.settings;
    const mode = modeInput?.value || previous.mode;
    const preset = MODE_PRESETS[mode] || MODE_PRESETS.balanced;
    localState.settings = normalizeSettings({
      ...previous,
      mode,
      totalStrength: totalInput ? totalInput.value : localState.settings.totalStrength,
      toneStrength: toneInput ? toneInput.value : mode !== previous.mode ? preset.toneStrength : previous.toneStrength,
      colorMatchStrength: colorMatchInput ? colorMatchInput.value : mode !== previous.mode ? preset.colorMatchStrength : previous.colorMatchStrength,
      featherRadius: featherInput ? featherInput.value : localState.settings.featherRadius,
      alignmentMaxOffset: alignInput ? alignInput.value : localState.settings.alignmentMaxOffset,
      alignmentFlex: alignmentFlexInput ? alignmentFlexInput.value : localState.settings.alignmentFlex,
      createBackupLayer: backupToggle ? backupToggle.checked : true,
      pixelPipelineEnabled: true,
      alignmentEnabled: alignmentToggle ? alignmentToggle.checked : true,
      faceAlignmentEnabled: faceToggle ? faceToggle.checked : previous.faceAlignmentEnabled,
      autoEnabled: nextAutoEnabled
    });
    if (JSON.stringify(previous) === JSON.stringify(localState.settings)) return;
    if (["alignmentEnabled", "faceAlignmentEnabled", "totalStrength", "mode"].some(key => previous[key] !== localState.settings[key])) {
      queuePreviewPlan();
    }
    renderSettings();
    void persistSettings();
    if (modules.workspace && typeof modules.workspace.renderRunQuickBar === "function") {
      modules.workspace.renderRunQuickBar();
    }
    schedulePreviewRender();
  }

  function setAutoEnabled(enabled) {
    if (enabled && modules.license && typeof modules.license.requireFeature === "function") {
      if (!modules.license.requireFeature("blendMatch")) {
        return false;
      }
    }
    localState.settings = normalizeSettings({
      ...localState.settings,
      autoEnabled: Boolean(enabled)
    });
    renderSettings();
    void persistSettings();
    if (modules.workspace && typeof modules.workspace.renderRunQuickBar === "function") {
      modules.workspace.renderRunQuickBar();
    }
    return true;
  }

  function openPanel() {
    if (modules.license && !modules.license.requireFeature("blendMatch")) return;
    localState.open = true;
    localState.compareSavedSplit = null;
    if (modules.workspace && typeof modules.workspace.setModalOpen === "function") {
      modules.workspace.setModalOpen("blendMatchModal", true);
    } else {
      const modal = getById("blendMatchModal");
      if (modal) modal.classList.add("is-open");
    }
    setText("blendMatchPanelStatus", t("tools.blendMatch.currentLayer"));
    renderSettings();
    setPreviewLoadingState(t("tools.blendMatch.overlayTitle"), t("tools.blendMatch.overlayDetail"));
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace("[对齐与校色] 已开始准备预览采样：打开面板后立即刷新当前图层。", "info");
    }
    void refreshPreview();
  }

  function closePanel() {
    localState.open = false;
    localState.captureRevision++;
    localState.planRevision++;
    clearTimeout(localState.replanTimer);
    localState.previewBusy = localState.previewPlanBusy = false;
    localState.preview = localState.previewCache = localState.previewAssets = null;
    setCompareOriginal(false);
    if (modules.workspace && typeof modules.workspace.setModalOpen === "function") {
      modules.workspace.setModalOpen("blendMatchModal", false);
    } else {
      const modal = getById("blendMatchModal");
      if (modal) modal.classList.remove("is-open");
    }
    disposeAlignmentEngine();
  }

  function resetSettings() {
    localState.settings = { ...DEFAULT_SETTINGS, autoEnabled: localState.settings.autoEnabled };
    localState.previewCache = null;
    queuePreviewPlan();
    renderSettings();
    void persistSettings();
    schedulePreviewRender({ immediate: true });
    if (modules.ui && modules.ui.logToWorkspace) {
      modules.ui.logToWorkspace("对齐与校色已重置为自动默认值。", "info");
    }
  }

  function usesFaces(settings) {
    return settings.alignmentEnabled && settings.faceAlignmentEnabled;
  }

  function renderFaceStatus() {
    const { settings, preview } = localState;
    const status = preview?.planPending ? null : preview?.alignment?.faceStatus;
    const label = !settings.alignmentEnabled ? pickLocaleText("需开启像素对齐", "Requires pixel alignment")
      : !settings.faceAlignmentEnabled ? pickLocaleText("已关闭", "Off")
      : preview?.faceCache?.failed ? pickLocaleText("模型不可用，使用像素对齐", "Model unavailable · pixels only")
      : preview?.planHydrationError ? pickLocaleText("请刷新预览", "Refresh preview")
      : status === "aligned" ? pickLocaleText("已对齐", "Aligned")
      : status === "protected" ? pickLocaleText("仅保护脸部", "Protected")
      : status === "unchanged" ? pickLocaleText("沿用像素对齐", "Pixels only")
      : status === "none" ? pickLocaleText("未检测到人脸", "No face found")
      : localState.previewBusy || preview?.planPending ? pickLocaleText("分析中…", "Analyzing…")
      : pickLocaleText("自动检测", "Auto detect");
    setText("blendMatchFaceStatus", label);
  }

  async function detectPair(source, reference) {
    try {
      const result = await analyzeFaces(source, reference, modules.runtime.callHost);
      modules.ui?.logToWorkspace?.(`[对齐与校色] 本地人脸检测：加载 ${result.loadMs} ms，检测 ${result.detectMs} ms；原图 ${result.reference.length}，返图 ${result.source.length}。`, "info");
      return result;
    } catch (error) {
      modules.ui?.logToWorkspace?.(`[对齐与校色] 人脸检测失败，沿用像素对齐。${error.message}`, "warn");
      return null;
    }
  }

  // Keep only the current sample pair. Spread copies made by GPU diagnostics
  // and color changes share this cache, including an in-flight first load.
  const FACE_RETRY_COOLDOWN_MS = 1500;
  function faceResult(preview) {
    if (!preview?.sourceImageData || !preview?.referenceImageData) return null;
    const cache = preview.faceCache;
    if (!cache.promise && cache.failed && Date.now() - (cache.failedAt || 0) < FACE_RETRY_COOLDOWN_MS) {
      return Promise.resolve(null);
    }
    if (!cache.promise) {
      cache.promise = detectPair(preview.sourceImageData, preview.referenceImageData).then(result => {
        cache.failed = !result;
        if (!result) {
          cache.failedAt = Date.now();
          cache.promise = null;
        } else {
          cache.failedAt = 0;
        }
        if (localState.preview?.faceCache === cache) renderFaceStatus();
        return result;
      });
    }
    return cache.promise;
  }

  async function prepareFacePayload(payload, preview = null) {
    if (!usesFaces(payload)) return;
    if (preview?.sampleHash && preview.sourceImageData && Date.now() - preview.sampledAt < 110000) {
      payload.faceAnalysis = await faceResult(preview);
      return;
    }
    try {
      const samples = await modules.runtime.callHost("photoshop.runToolAction", [{
        ...payload, action: "blendMatchPreviewSamples", previewDeferCpuPlan: true
      }], { timeoutMs: 45000 });
      const source = decodePreviewSample(samples?.sourceSample);
      const reference = decodePreviewSample(samples?.referenceSample);
      if (!source || !reference || !samples.sampleHash) throw new Error("face-sample-unavailable");
      payload.expectedDocumentId = samples.document?.documentId || payload.expectedDocumentId;
      payload.expectedLayerId = samples.layerId;
      payload.previewCacheKey = samples.previewCacheKey;
      payload.sampleHash = samples.sampleHash;
      delete payload.planId;
      payload.faceAnalysis = await detectPair(source, reference);
    } catch (error) {
      modules.ui?.logToWorkspace?.(`[对齐与校色] 未取得人脸采样，沿用像素对齐。${error.message}`, "warn");
    }
  }

  function queuePreviewPlan() {
    const preview = localState.preview;
    if (!localState.open || !preview?.sampleHash || localState.busy) return;
    clearTimeout(localState.replanTimer);
    localState.planRevision++;
    preview.planPending = true;
    preview.planHydrationError = "";
    localState.replanTimer = setTimeout(() => {
      if (!localState.open || localState.busy || preview.faceCache !== localState.preview?.faceCache) return;
      if (Date.now() - preview.sampledAt > 110000) void refreshPreview();
      else void hydratePreviewPlanFromHost(localState.preview, getPreviewNowMs());
    }, 180);
  }

  function buildPayload(options = {}) {
    const detailed = deriveDetailedSettings(localState.settings);
    const payload = {
      action: "blendMatch",
      ...localState.settings,
      ...detailed
    };
    if (options && options.includePreviewCache && localState.preview && localState.preview.previewCacheKey) {
      payload.previewCacheKey = localState.preview.previewCacheKey;
      payload.expectedDocumentId = localState.preview.document?.documentId;
      payload.expectedLayerId = localState.preview.layerId;
    }
    if (options && options.includePreviewCache && localState.preview && localState.preview.planId) {
      payload.planId = localState.preview.planId;
    }
    if (options && options.includePreviewCache && localState.preview && localState.preview.sampleHash) {
      payload.sampleHash = localState.preview.sampleHash;
    }
    if (options && options.includePreviewCache && localState.preview && localState.preview.configHash) {
      payload.configHash = localState.preview.configHash;
    }
    return payload;
  }

  function setPreviewOverlay(mode, title, detail, options = {}) {
    const overlay = getById("blendMatchPreviewOverlay");
    const titleNode = getById("blendMatchPreviewOverlayTitle");
    const detailNode = getById("blendMatchPreviewOverlayDetail");
    const normalizedMode = ["blocking", "compact", "gpu", "error"].includes(String(mode || ""))
      ? String(mode)
      : "idle";
    if (overlay) {
      overlay.setAttribute("data-mode", normalizedMode);
      overlay.setAttribute("aria-hidden", normalizedMode === "idle" ? "true" : "false");
      if (options && options.status) {
        overlay.setAttribute("data-status", String(options.status));
      } else {
        overlay.removeAttribute("data-status");
      }
    }
    if (titleNode) titleNode.textContent = String(title || "");
    if (detailNode) detailNode.textContent = String(detail || "");
  }

  function clearPreviewOverlay() {
    setPreviewOverlay("idle", "", "");
  }

  function updatePreviewBackgroundOverlay() {
    if (localState.preview && localState.preview.planHydrationError) {
      setPreviewOverlay(
        "compact",
        "预览可继续使用",
        "融合时会复用采样并完成保守校验",
        { status: "warn" }
      );
      return;
    }
    const waitingForPlan = Boolean(localState.previewPlanBusy || (localState.preview && localState.preview.planPending));
    if (waitingForPlan && localState.preview) {
      const seed = getLatestGpuAlignmentSeed(localState.preview.previewCacheKey);
      setPreviewOverlay(
        "compact",
        seed ? "正在完成校验" : "CPU 高精度加速",
        seed ? "复用 GPU 全局结果并生成共享内容掩膜" : "缩略图定位后进行精细对齐",
        { status: "pending" }
      );
      return;
    }
    if (localState.previewGpuDiagnosticBusy && localState.preview) {
      setPreviewOverlay(
        "gpu",
        "GPU 分析中",
        "正在计算对齐与共享区域",
        { status: "info" }
      );
      return;
    }
    if (localState.preview) clearPreviewOverlay();
  }

  function setPreviewFrameMode(mode, message) {
    const frame = getById("blendMatchPreviewFrame");
    const empty = getById("blendMatchPreviewEmpty");
    const normalizedMode = mode === "loading" || mode === "error" || mode === "empty" ? mode : "ready";
    if (frame) {
      frame.classList.toggle("is-loading", normalizedMode === "loading");
      frame.classList.toggle("is-error", normalizedMode === "error");
      frame.classList.toggle("is-empty", normalizedMode === "empty");
      frame.setAttribute("aria-busy", normalizedMode === "loading" ? "true" : "false");
    }
    if (empty && message != null) {
      empty.textContent = String(message);
    }
  }

  function setPreviewState(message, options = {}) {
    const state = getById("blendMatchPreviewState");
    if (state) {
      state.textContent = String(message || "");
      const mode = options && options.mode;
      state.classList.toggle("is-loading", mode === "loading");
      state.classList.toggle("is-error", mode === "error");
      state.classList.toggle("is-ready", mode === "ready");
    }
    if (options && Object.prototype.hasOwnProperty.call(options, "mode")) {
      setPreviewFrameMode(options.mode, options.placeholder);
    }
  }

  function setPreviewLoadingState(message, detail) {
    setPreviewState(message, {
      mode: "loading",
      placeholder: detail || message
    });
    setPreviewOverlay("blocking", message, detail || message, { status: "loading" });
    if (detail) setText("blendMatchPreviewMeta", detail);
    updatePreviewControls();
  }

  function setPreviewErrorState(message, detail) {
    const safeMessage = message || "预览失败";
    setPreviewState(safeMessage, {
      mode: "error",
      placeholder: detail || safeMessage
    });
    setPreviewOverlay("error", safeMessage, detail || safeMessage, { status: "error" });
    setText("blendMatchPreviewMeta", detail || safeMessage);
    updatePreviewControls();
  }

  function setPreviewReadyState(message = pickLocaleText("实时预览", "Live preview")) {
    setPreviewState(message, { mode: "ready" });
    updatePreviewBackgroundOverlay();
    updatePreviewControls();
  }

  function updatePreviewControls() {
    const refreshButton = getById("btnBlendMatchRefreshPreview");
    if (refreshButton) {
      refreshButton.disabled = Boolean(localState.previewBusy || localState.busy);
      refreshButton.textContent = localState.previewBusy ? pickLocaleText("准备中", "Preparing") : pickLocaleText("刷新预览", "Refresh");
      refreshButton.setAttribute("aria-busy", localState.previewBusy ? "true" : "false");
    }

    const applyButton = getById("btnBlendMatchApply");
    if (applyButton) {
      const canApplyFromPreviewCache = Boolean(
        localState.preview &&
        localState.preview.previewCacheKey &&
        localState.preview.sampleHash &&
        localState.preview.configHash
      );
      const waitingForPreview = Boolean(localState.previewBusy && !canApplyFromPreviewCache);
      const waitingForPlan = Boolean(localState.previewPlanBusy || (localState.preview && localState.preview.planPending));
      const canApplyDirectly = canApplyFromPreviewCache && (localState.previewBusy || waitingForPlan);
      applyButton.disabled = Boolean(localState.busy || waitingForPreview);
      applyButton.textContent = localState.busy ? pickLocaleText("融合中", "Blending…")
        : canApplyDirectly ? pickLocaleText("直接融合", "Blend now")
        : waitingForPreview ? pickLocaleText("预览准备中", "Preparing preview…")
        : waitingForPlan ? pickLocaleText("分析中", "Analyzing…")
        : t("tools.blendMatch.apply");
      applyButton.setAttribute("aria-busy", localState.busy ? "true" : "false");
    }
  }

  function waitForPreviewPaint() {
    return new Promise((resolve) => {
      const finish = () => {
        if (typeof window !== "undefined" && typeof window.setTimeout === "function") {
          window.setTimeout(resolve, 0);
        } else {
          resolve();
        }
      };
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(finish);
      } else {
        finish();
      }
    });
  }

  function getPreviewNowMs() {
    return typeof performance !== "undefined" && performance && typeof performance.now === "function"
      ? performance.now()
      : Date.now();
  }

  function formatPreviewMs(value) {
    const parsed = Number(value);
    return `${Math.max(0, Math.round(Number.isFinite(parsed) ? parsed : 0))}ms`;
  }

  function is16BitErrorMessage(message) {
    const text = String(message || "");
    return text.includes("仅支持 8 位文档") || text.includes("16 位");
  }

  function ensurePreviewRenderer() {
    if (localState.previewRenderer) return localState.previewRenderer;
    if (!modules.blendMatchWebglPreview || typeof modules.blendMatchWebglPreview.createRenderer !== "function") return null;
    try {
      localState.previewRenderer = modules.blendMatchWebglPreview.createRenderer();
      localState.previewRenderMode = "webgl2";
      return localState.previewRenderer;
    } catch (error) {
      localState.previewRenderer = null;
      localState.previewRenderMode = "cpu";
      console.warn("[PixelRunner] BlendMatch WebGL preview unavailable, using CPU fallback:", error);
      return null;
    }
  }

  function disposePreviewRenderer() {
    if (localState.previewRenderer && typeof localState.previewRenderer.dispose === "function") {
      try {
        localState.previewRenderer.dispose();
      } catch (_) {}
    }
    localState.previewRenderer = null;
    localState.previewRenderMode = "cpu";
  }

  function ensureAlignmentEngine() {
    if (localState.alignmentEngine) return localState.alignmentEngine;
    if (!modules.blendMatchWebglAlignment || typeof modules.blendMatchWebglAlignment.createWebglAlignmentEngine !== "function") {
      localState.alignmentGpuUnavailableReason = "webgl-alignment-module-missing";
      return null;
    }
    try {
      if (typeof modules.blendMatchWebglAlignment.detectSupport === "function") {
        const support = modules.blendMatchWebglAlignment.detectSupport();
        if (!support || !support.supported) {
          localState.alignmentGpuUnavailableReason = support && support.reason ? support.reason : "webgl2-unavailable";
          return null;
        }
      }
      localState.alignmentEngine = modules.blendMatchWebglAlignment.createWebglAlignmentEngine();
      localState.alignmentGpuUnavailableReason = "";
      return localState.alignmentEngine;
    } catch (error) {
      localState.alignmentEngine = null;
      localState.alignmentGpuUnavailableReason = error && error.message ? error.message : "webgl-alignment-create-failed";
      console.warn("[PixelRunner] BlendMatch WebGL alignment unavailable:", error);
      return null;
    }
  }

  function disposeAlignmentEngine() {
    if (localState.alignmentEngine && typeof localState.alignmentEngine.dispose === "function") {
      try {
        localState.alignmentEngine.dispose();
      } catch (_) {}
    }
    localState.alignmentEngine = null;
  }

  function resolveGpuAlignmentSeedWaiters(seed) {
    const waiters = Array.isArray(localState.gpuAlignmentSeedWaiters)
      ? localState.gpuAlignmentSeedWaiters
      : [];
    const remaining = [];
    waiters.forEach((waiter) => {
      try {
        if (typeof waiter === "function") {
          waiter(seed || null);
          return;
        }
        if (!waiter || typeof waiter.resolve !== "function") return;
        if (!seed || !waiter.previewCacheKey || String(seed.previewCacheKey || "") === String(waiter.previewCacheKey || "")) {
          waiter.resolve(seed || null);
        } else {
          remaining.push(waiter);
        }
      } catch (_) {}
    });
    localState.gpuAlignmentSeedWaiters = remaining;
  }

  function clearStaleGpuAlignmentSeed() {
    const seed = localState.latestGpuAlignmentSeed;
    if (!seed) return;
    const age = getPreviewNowMs() - Number(seed.createdAt || 0);
    if (age > GPU_ALIGNMENT_SEED_TTL_MS) {
      localState.latestGpuAlignmentSeed = null;
    }
  }

  function isGpuAlignmentSeedPreviewMatch(seed, previewCacheKey) {
    if (!seed || !previewCacheKey) return false;
    return String(seed.previewCacheKey || "") === String(previewCacheKey || "");
  }

  function getLatestGpuAlignmentSeed(previewCacheKey) {
    clearStaleGpuAlignmentSeed();
    const seed = localState.latestGpuAlignmentSeed;
    return isGpuAlignmentSeedPreviewMatch(seed, previewCacheKey) ? seed : null;
  }

  function waitForGpuAlignmentSeed(previewCacheKey, graceMs) {
    const startedAt = getPreviewNowMs();
    const immediateSeed = getLatestGpuAlignmentSeed(previewCacheKey);
    if (immediateSeed || !(Number(graceMs) > 0)) {
      return Promise.resolve({
        seed: immediateSeed || null,
        waitedMs: getPreviewNowMs() - startedAt,
        match: Boolean(immediateSeed),
        timedOut: !immediateSeed && !(Number(graceMs) > 0)
      });
    }
    return new Promise((resolve) => {
      let done = false;
      let timeoutId = 0;
      const finish = (seed, timedOut = false) => {
        if (done) return;
        done = true;
        if (timeoutId) window.clearTimeout(timeoutId);
        localState.gpuAlignmentSeedWaiters = (localState.gpuAlignmentSeedWaiters || []).filter((waiter) => waiter.resolve !== finish);
        const matchedSeed = isGpuAlignmentSeedPreviewMatch(seed, previewCacheKey) ? seed : null;
        resolve({
          seed: matchedSeed,
          waitedMs: getPreviewNowMs() - startedAt,
          match: Boolean(matchedSeed),
          timedOut: Boolean(timedOut && !matchedSeed)
        });
      };
      localState.gpuAlignmentSeedWaiters.push({ previewCacheKey: String(previewCacheKey || ""), resolve: finish });
      timeoutId = window.setTimeout(() => finish(null, true), Math.max(1, Math.round(Number(graceMs) || 1)));
    });
  }

  function decodeBase64Bytes(base64) {
    const text = String(base64 || "");
    if (!text) return null;
    const binary = window.atob(text);
    const out = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      out[index] = binary.charCodeAt(index);
    }
    return out;
  }

  function decodePreviewSample(rawSample) {
    if (!rawSample || typeof rawSample !== "object") return null;
    if (rawSample.data instanceof Uint8Array || rawSample.data instanceof Uint8ClampedArray) {
      return {
        width: Math.max(1, Number(rawSample.width) || 1),
        height: Math.max(1, Number(rawSample.height) || 1),
        scaleX: Number(rawSample.scaleX) || 1,
        scaleY: Number(rawSample.scaleY) || 1,
        data: rawSample.data,
        byteLength: rawSample.data.byteLength,
        stats: rawSample.stats || null,
        decodeMs: 0,
        transferMode: "typed-array"
      };
    }
    const startedAt = getPreviewNowMs();
    const data = decodeBase64Bytes(rawSample.base64);
    return data
      ? {
          width: Math.max(1, Number(rawSample.width) || 1),
          height: Math.max(1, Number(rawSample.height) || 1),
          scaleX: Number(rawSample.scaleX) || 1,
          scaleY: Number(rawSample.scaleY) || 1,
          data,
          byteLength: data.byteLength,
          stats: rawSample.stats || null,
          decodeMs: getPreviewNowMs() - startedAt,
          transferMode: "base64"
        }
      : null;
  }

  function createImageDataFromSample(sample) {
    if (!sample || !sample.data) return null;
    const width = Math.max(1, Math.floor(Number(sample.width) || 1));
    const height = Math.max(1, Math.floor(Number(sample.height) || 1));
    const expectedLength = width * height * 4;
    const data = sample.data instanceof Uint8ClampedArray
      ? sample.data
      : new Uint8ClampedArray(sample.data.buffer, sample.data.byteOffset || 0, Math.min(sample.data.byteLength || sample.data.length || 0, expectedLength));
    if (data.length < expectedLength) return null;
    const clamped = data.length === expectedLength ? data : data.slice(0, expectedLength);
    try {
      return new ImageData(clamped, width, height);
    } catch (_) {
      const canvas = createCanvas(width, height);
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      const imageData = ctx.createImageData(width, height);
      imageData.data.set(clamped);
      return imageData;
    }
  }

  function buildCanvasFromSample(sample, role, assetKey) {
    const imageData = createImageDataFromSample(sample);
    if (!imageData) return null;
    const canvas = imageDataToCanvas(imageData);
    canvas.pixelrunnerTextureKey = `${role}:${assetKey}`;
    return { imageData, canvas };
  }

  const GPU_ALIGNMENT_SHADOW_THRESHOLDS = {
    target: {
      dxDelta: 2,
      dyDelta: 2,
      scaleDelta: 0.15,
      rotationDelta: 0.15
    },
    reject: {
      dxDelta: 10,
      dyDelta: 10,
      scaleDelta: 1.25,
      rotationDelta: 1.25
    }
  };

  function clonePlainValue(value) {
    if (value == null || typeof value !== "object") return value;
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_) {
      return Array.isArray(value) ? value.slice() : { ...value };
    }
  }

  function readFiniteNumber(value, fallback = 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function readOptionalNumber(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function getAlignmentScaleXPercent(alignment) {
    if (!alignment || typeof alignment !== "object") return 100;
    return readFiniteNumber(
      alignment.scaleXPercent ?? alignment.scalePercent ?? (alignment.scaleX ? alignment.scaleX * 100 : undefined),
      100
    );
  }

  function getAlignmentScaleYPercent(alignment) {
    if (!alignment || typeof alignment !== "object") return 100;
    return readFiniteNumber(
      alignment.scaleYPercent ?? alignment.scalePercent ?? (alignment.scaleY ? alignment.scaleY * 100 : undefined),
      100
    );
  }

  function getAlignmentDiff(gpuAlignment, cpuAlignment) {
    if (!gpuAlignment || !cpuAlignment) return null;
    const dxDelta = Math.abs(readFiniteNumber(gpuAlignment.dx) - readFiniteNumber(cpuAlignment.dx));
    const dyDelta = Math.abs(readFiniteNumber(gpuAlignment.dy) - readFiniteNumber(cpuAlignment.dy));
    const scaleDelta = Math.max(
      Math.abs(getAlignmentScaleXPercent(gpuAlignment) - getAlignmentScaleXPercent(cpuAlignment)),
      Math.abs(getAlignmentScaleYPercent(gpuAlignment) - getAlignmentScaleYPercent(cpuAlignment))
    );
    const rotationDelta = Math.abs(readFiniteNumber(gpuAlignment.rotation) - readFiniteNumber(cpuAlignment.rotation));
    const confidenceDelta = Math.abs(readFiniteNumber(gpuAlignment.confidence) - readFiniteNumber(cpuAlignment.confidence));
    return {
      dxDelta,
      dyDelta,
      scaleDelta,
      rotationDelta,
      confidenceDelta,
      dx: dxDelta,
      dy: dyDelta,
      scale: scaleDelta,
      rotation: rotationDelta,
      confidence: confidenceDelta
    };
  }

  function formatAlignmentComparison(gpuAlignment, cpuAlignment) {
    const diff = getAlignmentDiff(gpuAlignment, cpuAlignment);
    if (!diff) return "无可比结果";
    return `dxDelta ${diff.dxDelta.toFixed(2)}px / dyDelta ${diff.dyDelta.toFixed(2)}px / scaleDelta ${diff.scaleDelta.toFixed(3)}% / rotationDelta ${diff.rotationDelta.toFixed(3)}° / confidenceDelta ${diff.confidenceDelta.toFixed(3)}`;
  }

  function buildGpuAlignmentWarnings(gpuAlignment) {
    const warnings = [];
    if (!gpuAlignment || typeof gpuAlignment !== "object") return ["gpu-candidate-missing"];
    const search = gpuAlignment.search || {};
    const remaining = Array.isArray(search.remainingCpuStages) ? search.remainingCpuStages : [];
    if (remaining.includes("affine-refine")) warnings.push("missing-affine-refinement");
    if (remaining.includes("local-mesh")) warnings.push("missing-local-mesh");
    if (!gpuAlignment.modelChoice) warnings.push("missing-conservative-model-selection");
    if (!gpuAlignment.local || gpuAlignment.local.applied !== true) warnings.push("missing-local-mesh-validation");
    if (Math.abs(readFiniteNumber(gpuAlignment.rotation)) <= 0.0001) warnings.push("missing-rotation-refinement");
    if (Math.abs(getAlignmentScaleXPercent(gpuAlignment) - getAlignmentScaleYPercent(gpuAlignment)) <= 0.0001) warnings.push("missing-non-uniform-scale");
    return Array.from(new Set(warnings));
  }

  function normalizeGpuAlignmentCandidate(gpuAlignment, options = {}) {
    if (!gpuAlignment || typeof gpuAlignment !== "object") return null;
    const score = readOptionalNumber(gpuAlignment.score);
    const confidence = readOptionalNumber(gpuAlignment.confidence);
    const search = clonePlainValue(gpuAlignment.search) || {};
    const local = clonePlainValue(gpuAlignment.local) || {
      enabled: false,
      applied: false,
      validTiles: 0,
      totalTiles: 0,
      reason: "gpu-local-missing"
    };
    const backend = String(gpuAlignment.backend || gpuAlignment.gpuBackend || "gpu-webgl2-v1");
    return {
      schemaVersion: 2,
      backend,
      sourceBackend: backend,
      analyzer: "webview-shadow-candidate",
      diagnosticOnly: true,
      trusted: false,
      finalApplyEligible: false,
      applied: Boolean(gpuAlignment.applied),
      dx: readFiniteNumber(gpuAlignment.dx),
      dy: readFiniteNumber(gpuAlignment.dy),
      scalePercent: readFiniteNumber(gpuAlignment.scalePercent, getAlignmentScaleXPercent(gpuAlignment)),
      scaleXPercent: getAlignmentScaleXPercent(gpuAlignment),
      scaleYPercent: getAlignmentScaleYPercent(gpuAlignment),
      rotation: readFiniteNumber(gpuAlignment.rotation),
      confidence,
      score,
      sampleDx: readFiniteNumber(gpuAlignment.sampleDx ?? gpuAlignment.rawSampleDx),
      sampleDy: readFiniteNumber(gpuAlignment.sampleDy ?? gpuAlignment.rawSampleDy),
      sampleScale: readFiniteNumber(gpuAlignment.sampleScale ?? gpuAlignment.rawSampleScaleX, 1),
      sampleScaleX: readFiniteNumber(gpuAlignment.sampleScaleX ?? gpuAlignment.rawSampleScaleX, 1),
      sampleScaleY: readFiniteNumber(gpuAlignment.sampleScaleY ?? gpuAlignment.rawSampleScaleY, 1),
      sampleRotation: readFiniteNumber(gpuAlignment.sampleRotation ?? gpuAlignment.rawSampleRotation),
      rawSampleDx: readFiniteNumber(gpuAlignment.rawSampleDx ?? gpuAlignment.sampleDx),
      rawSampleDy: readFiniteNumber(gpuAlignment.rawSampleDy ?? gpuAlignment.sampleDy),
      rawSampleScaleX: readFiniteNumber(gpuAlignment.rawSampleScaleX ?? gpuAlignment.sampleScaleX, 1),
      rawSampleScaleY: readFiniteNumber(gpuAlignment.rawSampleScaleY ?? gpuAlignment.sampleScaleY, 1),
      rawSampleRotation: readFiniteNumber(gpuAlignment.rawSampleRotation ?? gpuAlignment.sampleRotation),
      modelChoice: clonePlainValue(gpuAlignment.modelChoice) || {
        selected: "global-translation-uniform-scale",
        rejectedAffine: true,
        reason: "gpu-webgl2-legacy-diagnostic"
      },
      search: {
        ...search,
        shadowValidationMode: String(options.validationMode || ""),
        schema: "alignment-candidate-v2"
      },
      validation: {
        verdict: "pending",
        reason: "pending-shadow-validation",
        diagnosticOnly: true,
        finalApplyEligible: false
      },
      local,
      localDeformation: Boolean(gpuAlignment.localDeformation),
      reason: String(gpuAlignment.reason || ""),
      warnings: buildGpuAlignmentWarnings(gpuAlignment),
      gpu: true,
      timings: clonePlainValue(gpuAlignment.timings) || null,
      support: clonePlainValue(gpuAlignment.support) || null
    };
  }

  function trimGpuSeedCandidates(candidates, limit = 8) {
    if (!Array.isArray(candidates)) return [];
    return candidates.slice(0, Math.max(1, Math.min(12, Number(limit) || 8))).map((candidate) => ({
      dx: readFiniteNumber(candidate && candidate.dx),
      dy: readFiniteNumber(candidate && candidate.dy),
      scale: readFiniteNumber(candidate && candidate.scale, 1),
      score: readOptionalNumber(candidate && candidate.score),
      secondScore: readOptionalNumber(candidate && candidate.secondScore),
      scoreGap: readOptionalNumber(candidate && candidate.scoreGap),
      sampleCount: Math.max(0, Math.round(readFiniteNumber(candidate && candidate.sampleCount))),
      directionAgreement: readOptionalNumber(candidate && candidate.directionAgreement),
      edgeOverlap: readOptionalNumber(candidate && candidate.edgeOverlap),
      stage: String(candidate && candidate.stage || "")
    }));
  }

  function normalizeGpuValidationSummary(summary) {
    if (!summary || typeof summary !== "object") return null;
    return {
      schemaVersion: Number(summary.schemaVersion) || 1,
      backend: String(summary.backend || "gpu-webgl2-global-v1"),
      compact: summary.compact !== false,
      score: readOptionalNumber(summary.score),
      secondScore: readOptionalNumber(summary.secondScore),
      scoreGap: readOptionalNumber(summary.scoreGap),
      sampleCount: Math.max(0, Math.round(readFiniteNumber(summary.sampleCount))),
      directionAgreement: readOptionalNumber(summary.directionAgreement),
      edgeOverlap: readOptionalNumber(summary.edgeOverlap),
      scoreCalls: Math.max(0, Math.round(readFiniteNumber(summary.scoreCalls))),
      scoreReadback: String(summary.scoreReadback || "candidate-summary"),
      best: summary.best && typeof summary.best === "object" ? {
        dx: readFiniteNumber(summary.best.dx),
        dy: readFiniteNumber(summary.best.dy),
        scale: readFiniteNumber(summary.best.scale, 1),
        score: readOptionalNumber(summary.best.score),
        secondScore: readOptionalNumber(summary.best.secondScore),
        scoreGap: readOptionalNumber(summary.best.scoreGap),
        sampleCount: Math.max(0, Math.round(readFiniteNumber(summary.best.sampleCount))),
        directionAgreement: readOptionalNumber(summary.best.directionAgreement),
        edgeOverlap: readOptionalNumber(summary.best.edgeOverlap)
      } : null,
      topK: trimGpuSeedCandidates(summary.topK || summary.topCandidates || [], 8)
    };
  }

  function buildGpuAlignmentSeed(candidate, sampleResult, validation, timingInfo = {}) {
    if (!candidate || !sampleResult || !sampleResult.previewCacheKey) return null;
    const search = candidate.search || {};
    const refined = search.refinedCandidate || null;
    const topCandidates = trimGpuSeedCandidates(search.topCandidates || []);
    if (refined && !topCandidates.some((item) => (
      Math.abs(readFiniteNumber(item.dx) - readFiniteNumber(refined.dx)) < 0.001 &&
      Math.abs(readFiniteNumber(item.dy) - readFiniteNumber(refined.dy)) < 0.001 &&
      Math.abs(readFiniteNumber(item.scale, 1) - readFiniteNumber(refined.scale, 1)) < 0.000001
    ))) {
      topCandidates.unshift({
        dx: readFiniteNumber(refined.dx),
        dy: readFiniteNumber(refined.dy),
        scale: readFiniteNumber(refined.scale, 1),
        score: readOptionalNumber(refined.score),
        stage: "refinedCandidate"
      });
    }
    return {
      schemaVersion: 1,
      seedTrust: "hint-only",
      diagnosticOnly: true,
      finalApplyEligible: false,
      previewCacheKey: String(sampleResult.previewCacheKey || ""),
      planId: String(sampleResult.planId || ""),
      layerId: Number(sampleResult.layerId) || 0,
      width: Number(sampleResult.width) || Number(sampleResult.sourceSample && sampleResult.sourceSample.width) || 0,
      height: Number(sampleResult.height) || Number(sampleResult.sourceSample && sampleResult.sourceSample.height) || 0,
      createdAt: getPreviewNowMs(),
      createdTotalMs: Number((Number(timingInfo.totalFromPreviewStartMs) || 0).toFixed(1)),
      candidate: {
        backend: String(candidate.backend || "gpu-webgl2-v1"),
        applied: Boolean(candidate.applied),
        dx: readFiniteNumber(candidate.dx),
        dy: readFiniteNumber(candidate.dy),
        scaleXPercent: getAlignmentScaleXPercent(candidate),
        scaleYPercent: getAlignmentScaleYPercent(candidate),
        rotation: readFiniteNumber(candidate.rotation),
        confidence: readOptionalNumber(candidate.confidence),
        score: readOptionalNumber(candidate.score),
        sampleDx: readFiniteNumber(candidate.sampleDx ?? candidate.rawSampleDx),
        sampleDy: readFiniteNumber(candidate.sampleDy ?? candidate.rawSampleDy),
        sampleScaleX: readFiniteNumber(candidate.sampleScaleX ?? candidate.rawSampleScaleX, 1),
        sampleScaleY: readFiniteNumber(candidate.sampleScaleY ?? candidate.rawSampleScaleY, 1),
        sampleRotation: readFiniteNumber(candidate.sampleRotation ?? candidate.rawSampleRotation)
      },
      search: {
        sampleOffset: Number(search.sampleOffset) || 0,
        stride: Number(search.stride) || 0,
        scoreCalls: Number(search.scoreCalls) || 0,
        coarseStep: Number(search.coarseStep) || 0,
        coarseStride: Number(search.coarseStride) || 0,
        globalValidation: normalizeGpuValidationSummary(search.globalValidation || search.validationSummary),
        refinedCandidate: refined ? {
          dx: readFiniteNumber(refined.dx),
          dy: readFiniteNumber(refined.dy),
          scale: readFiniteNumber(refined.scale, 1),
          score: readOptionalNumber(refined.score),
          secondScore: readOptionalNumber(refined.secondScore),
          scoreGap: readOptionalNumber(refined.scoreGap),
          sampleCount: Math.max(0, Math.round(readFiniteNumber(refined.sampleCount))),
          directionAgreement: readOptionalNumber(refined.directionAgreement),
          edgeOverlap: readOptionalNumber(refined.edgeOverlap)
        } : null,
        topCandidates,
        stages: Array.isArray(search.stages)
          ? search.stages.slice(0, 8).map((stage) => ({
              name: String(stage && stage.name || stage || ""),
              step: Number(stage && stage.step) || 0,
              radius: Number(stage && stage.radius) || 0,
              candidates: Number(stage && stage.candidates) || 0
            }))
          : []
      },
      timings: clonePlainValue(candidate.timings) || null,
      validation: clonePlainValue(validation || candidate.validation) || null
    };
  }

  function saveLatestGpuAlignmentSeed(candidate, sampleResult, validation, timingInfo = {}) {
    const seed = buildGpuAlignmentSeed(candidate, sampleResult, validation, timingInfo);
    if (!seed) return null;
    localState.latestGpuAlignmentSeed = seed;
    resolveGpuAlignmentSeedWaiters(seed);
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      const topCount = seed.search && Array.isArray(seed.search.topCandidates) ? seed.search.topCandidates.length : 0;
      modules.ui.logToWorkspace(`[对齐与校色] GPU seed ready total：${formatPreviewMs(seed.createdTotalMs)}，previewCacheKey=${seed.previewCacheKey || "无"}，topCandidates=${topCount}，trust=hint-only。`, "info");
    }
    updatePreviewBackgroundOverlay();
    return seed;
  }

  function validateGpuAlignmentCandidate(candidate, cpuAlignment, options = {}) {
    const hasCpuBaseline = Boolean(cpuAlignment && String(cpuAlignment.backend || "") !== "cpu-pending");
    const diff = hasCpuBaseline ? getAlignmentDiff(candidate, cpuAlignment) : null;
    const rejectReasons = [];
    const warnings = [];
    const score = readOptionalNumber(candidate && candidate.score);
    const confidence = readOptionalNumber(candidate && candidate.confidence);
    const thresholds = clonePlainValue(GPU_ALIGNMENT_SHADOW_THRESHOLDS);
    if (score === null || score <= -0.95) rejectReasons.push("gpu-missing-score");
    if (confidence === null || confidence < 0 || confidence > 1) rejectReasons.push("gpu-invalid-confidence");
    if (!hasCpuBaseline) rejectReasons.push("cpu-baseline-missing");
    if (diff) {
      if (diff.dxDelta > thresholds.reject.dxDelta) rejectReasons.push("dx-delta-too-large");
      else if (diff.dxDelta > thresholds.target.dxDelta) warnings.push("dx-delta-above-reference-target");
      if (diff.dyDelta > thresholds.reject.dyDelta) rejectReasons.push("dy-delta-too-large");
      else if (diff.dyDelta > thresholds.target.dyDelta) warnings.push("dy-delta-above-reference-target");
      if (diff.scaleDelta > thresholds.reject.scaleDelta) rejectReasons.push("scale-delta-too-large");
      else if (diff.scaleDelta > thresholds.target.scaleDelta) warnings.push("scale-delta-above-reference-target");
      if (diff.rotationDelta > thresholds.reject.rotationDelta) rejectReasons.push("rotation-delta-too-large");
      else if (diff.rotationDelta > thresholds.target.rotationDelta) warnings.push("rotation-delta-above-reference-target");
    }
    const verdict = rejectReasons.length ? "rejected" : warnings.length ? "suspicious" : "acceptable";
    return {
      schemaVersion: 1,
      mode: String(options.validationMode || ""),
      verdict,
      acceptable: verdict === "acceptable",
      diff,
      reasons: rejectReasons.slice(),
      rejectReasons: rejectReasons.slice(),
      warnings,
      thresholds,
      diagnosticOnly: true,
      finalApplyEligible: false,
      cpuBackend: String(cpuAlignment && cpuAlignment.backend || "cpu")
    };
  }

  function attachGpuShadowValidation(candidate, validation) {
    if (!candidate || typeof candidate !== "object") return candidate;
    candidate.validation = {
      ...candidate.validation,
      ...(validation || {})
    };
    return candidate;
  }

  function formatShadowValidation(validation) {
    if (!validation) return "verdict=unknown";
    const diff = validation.diff || {};
    const reasons = Array.isArray(validation.rejectReasons) && validation.rejectReasons.length
      ? validation.rejectReasons.join(",")
      : Array.isArray(validation.warnings) && validation.warnings.length
        ? validation.warnings.join(",")
        : "none";
    return `verdict=${validation.verdict || "unknown"} / dxDelta=${Number(diff.dxDelta || 0).toFixed(2)}px / dyDelta=${Number(diff.dyDelta || 0).toFixed(2)}px / scaleDelta=${Number(diff.scaleDelta || 0).toFixed(3)}% / rotationDelta=${Number(diff.rotationDelta || 0).toFixed(3)}° / confidenceDelta=${Number(diff.confidenceDelta || 0).toFixed(3)} / reason=${reasons}`;
  }

  function getGpuAlignmentValidationMode() {
    try {
      return String(window.localStorage && window.localStorage.getItem("pixelrunner.blendMatch.gpuAlignmentValidation") || "once").trim();
    } catch (_) {
      return "once";
    }
  }

  function shouldRequestCpuAlignmentBaseline() {
    const mode = getGpuAlignmentValidationMode();
    if (mode === "always" || mode === "true" || mode === "1") return true;
    if (mode === "off" || mode === "false" || mode === "0") return false;
    return !localState.alignmentValidationDone;
  }

  function isAlignmentDiffAcceptable(diff) {
    if (!diff) return true;
    return (
      readFiniteNumber(diff.dxDelta ?? diff.dx) <= GPU_ALIGNMENT_SHADOW_THRESHOLDS.reject.dxDelta &&
      readFiniteNumber(diff.dyDelta ?? diff.dy) <= GPU_ALIGNMENT_SHADOW_THRESHOLDS.reject.dyDelta &&
      readFiniteNumber(diff.scaleDelta ?? diff.scale) <= GPU_ALIGNMENT_SHADOW_THRESHOLDS.reject.scaleDelta &&
      readFiniteNumber(diff.rotationDelta ?? diff.rotation) <= GPU_ALIGNMENT_SHADOW_THRESHOLDS.reject.rotationDelta
    );
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("预览图像加载失败"));
      image.src = src;
    });
  }

  function clampByte(value) {
    return Math.max(0, Math.min(255, Math.round(value)));
  }

  function applyPreviewCorrection(r, g, b, preview) {
    const colorPlan = getPreviewColorPlan(preview);
    return applyBlendMatchColorToRgb(r, g, b, {
      config: preview && preview.config || localState.settings,
      corrections: colorPlan && colorPlan.corrections || preview && preview.corrections || {},
      profile: colorPlan && colorPlan.previewRenderable === true ? colorPlan.profile || null : null
    });
  }

  function createCanvas(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(width));
    canvas.height = Math.max(1, Math.floor(height));
    return canvas;
  }

  function imageDataToCanvas(imageData) {
    const canvas = createCanvas(imageData.width, imageData.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return canvas;
    ctx.putImageData(imageData, 0, 0);
    return canvas;
  }

  function clamp01(value) {
    return Math.max(0, Math.min(1, Number(value) || 0));
  }

  function getPreviewSplit() {
    const splitInput = getById("blendMatchPreviewSplitInput");
    return Math.max(0.02, Math.min(0.98, Number(splitInput && splitInput.value) / 100 || localState.previewView.split || 0.5));
  }

  function getPreviewCorrectionKey(corrections) {
    const balance = corrections && corrections.colorBalance ? corrections.colorBalance : {};
    return [
      Number(corrections && corrections.brightness) || 0,
      Number(corrections && corrections.contrast) || 0,
      Number(corrections && corrections.saturation) || 0,
      Number(balance.cyanRed) || 0,
      Number(balance.magentaGreen) || 0,
      Number(balance.yellowBlue) || 0
    ].join("|");
  }

  function getPreviewColorPlan(preview) {
    if (!preview || typeof preview !== "object") return null;
    if (preview.colorPlan && typeof preview.colorPlan === "object") return preview.colorPlan;
    return null;
  }

  function getPreviewColorSummary(preview) {
    if (!preview || typeof preview !== "object") return null;
    if (preview.colorSummary && typeof preview.colorSummary === "object") return preview.colorSummary;
    const colorPlan = getPreviewColorPlan(preview);
    if (!colorPlan) return null;
    return {
      version: Number(colorPlan.version) || 0,
      backend: String(colorPlan.backend || ""),
      method: String(colorPlan.method || ""),
      executable: colorPlan.executable !== false,
      previewRenderable: colorPlan.previewRenderable === true,
      previewFallback: String(colorPlan.previewFallback || ""),
      profile: colorPlan.summary || null,
      corrections: colorPlan.corrections || null
    };
  }

  function isPreviewUsingSimplifiedColorFallback(preview) {
    const summary = getPreviewColorSummary(preview);
    return !summary || summary.previewRenderable !== true || String(summary.previewFallback || "") === "simplified-corrections";
  }

  function buildCorrectionsFromStats(sourceStats, referenceStats, config) {
    const safeConfig = config || {};
    const total = (Number(safeConfig.totalStrength) || 0) / 100;
    const luminanceAmount = total * ((Number(safeConfig.luminanceStrength) || 0) / 100);
    const contrastAmount = total * ((Number(safeConfig.contrastStrength) || 0) / 100);
    const colorAmount = total * ((Number(safeConfig.colorStrength) || 0) / 100);
    const saturationAmount = total * ((Number(safeConfig.saturationStrength) || 0) / 100);
    const sourceLuma = Number(sourceStats && sourceStats.weightedMeanLuma) || Number(sourceStats && sourceStats.meanLuma) || 0;
    const referenceLuma = Number(referenceStats && referenceStats.weightedMeanLuma) || Number(referenceStats && referenceStats.meanLuma) || 0;
    const sourceSat = Number(sourceStats && sourceStats.weightedMeanSat) || Number(sourceStats && sourceStats.meanSat) || 0;
    const referenceSat = Number(referenceStats && referenceStats.weightedMeanSat) || Number(referenceStats && referenceStats.meanSat) || 0;
    const lumaDelta = referenceLuma - sourceLuma;
    const sourceStd = Number(sourceStats && sourceStats.stdLuma) || 0;
    const referenceStd = Number(referenceStats && referenceStats.stdLuma) || 0;
    const sourceDetail = Number(sourceStats && sourceStats.detailEnergy) || 0;
    const referenceDetail = Number(referenceStats && referenceStats.detailEnergy) || 0;
    const stdRatio = sourceStd > 1 ? referenceStd / sourceStd : 1;
    const detailRatio = sourceDetail > 0.5 ? referenceDetail / sourceDetail : 1;
    const rgbDelta = {
      r: (Number(referenceStats && referenceStats.meanR) || 0) - (Number(sourceStats && sourceStats.meanR) || 0),
      g: (Number(referenceStats && referenceStats.meanG) || 0) - (Number(sourceStats && sourceStats.meanG) || 0),
      b: (Number(referenceStats && referenceStats.meanB) || 0) - (Number(sourceStats && sourceStats.meanB) || 0)
    };
    const weightedRgbDelta = {
      r: (Number(referenceStats && referenceStats.weightedMeanR) || Number(referenceStats && referenceStats.meanR) || 0) - (Number(sourceStats && sourceStats.weightedMeanR) || Number(sourceStats && sourceStats.meanR) || 0),
      g: (Number(referenceStats && referenceStats.weightedMeanG) || Number(referenceStats && referenceStats.meanG) || 0) - (Number(sourceStats && sourceStats.weightedMeanG) || Number(sourceStats && sourceStats.meanG) || 0),
      b: (Number(referenceStats && referenceStats.weightedMeanB) || Number(referenceStats && referenceStats.meanB) || 0) - (Number(sourceStats && sourceStats.weightedMeanB) || Number(sourceStats && sourceStats.meanB) || 0)
    };
    const avgDelta = (weightedRgbDelta.r + weightedRgbDelta.g + weightedRgbDelta.b) / 3;
    const colorBias = {
      r: weightedRgbDelta.r - avgDelta,
      g: weightedRgbDelta.g - avgDelta,
      b: weightedRgbDelta.b - avgDelta
    };
    const directColorBias = {
      r: weightedRgbDelta.r - lumaDelta * 0.36,
      g: weightedRgbDelta.g - lumaDelta * 0.36,
      b: weightedRgbDelta.b - lumaDelta * 0.36
    };
    const finalColorBias = {
      r: colorBias.r * 0.68 + directColorBias.r * 0.32,
      g: colorBias.g * 0.68 + directColorBias.g * 0.32,
      b: colorBias.b * 0.68 + directColorBias.b * 0.32
    };
    return {
      brightness: clampNumber(Math.round(lumaDelta * 0.78 * luminanceAmount), -45, 45, 0),
      contrast: clampNumber(Math.round((((stdRatio - 1) * 0.72) + ((detailRatio - 1) * 0.28)) * 86 * contrastAmount), -35, 35, 0),
      saturation: clampNumber(Math.round((referenceSat - sourceSat) * 170 * saturationAmount), -35, 35, 0),
      colorBalance: {
        cyanRed: clampNumber(Math.round(finalColorBias.r * 0.72 * colorAmount), -32, 32, 0),
        magentaGreen: clampNumber(Math.round(finalColorBias.g * 0.72 * colorAmount), -32, 32, 0),
        yellowBlue: clampNumber(Math.round(finalColorBias.b * 0.72 * colorAmount), -32, 32, 0)
      },
      raw: {
        lumaDelta,
        stdRatio,
        detailRatio,
        saturationDelta: referenceSat - sourceSat,
        rgbDelta,
        weightedRgbDelta,
        colorBias: finalColorBias
      }
    };
  }

  function buildSampleStatsKey(stats) {
    if (!stats || typeof stats !== "object") return "";
    return [
      stats.count,
      stats.meanR,
      stats.meanG,
      stats.meanB,
      stats.meanLuma,
      stats.weightedMeanR,
      stats.weightedMeanG,
      stats.weightedMeanB,
      stats.weightedMeanLuma,
      stats.stdLuma,
      stats.detailEnergy
    ].map((value) => Number(Number(value) || 0).toFixed(2)).join(",");
  }

  function buildSampleDataFingerprint(sample) {
    if (!sample || typeof sample !== "object") return "missing";
    const data = sample.data || sample.rgba || null;
    const byteLength = Number(sample.byteLength || (data && (data.byteLength || data.length)) || 0) || 0;
    if (!data || byteLength <= 0) return `${byteLength}:no-data:${buildSampleStatsKey(sample.stats)}`;
    const bytes = data instanceof Uint8Array
      ? data
      : data.buffer instanceof ArrayBuffer
        ? new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength || data.length || byteLength)
        : Array.isArray(data)
          ? new Uint8Array(data)
          : null;
    if (!bytes || !bytes.length) return `${byteLength}:unreadable:${buildSampleStatsKey(sample.stats)}`;
    let hash = 2166136261;
    const probeCount = Math.min(96, bytes.length);
    const stride = Math.max(1, Math.floor(bytes.length / probeCount));
    for (let index = 0; index < bytes.length; index += stride) {
      hash ^= bytes[index];
      hash = Math.imul(hash, 16777619);
    }
    const tailStart = Math.max(0, bytes.length - 16);
    for (let index = tailStart; index < bytes.length; index += 1) {
      hash ^= bytes[index];
      hash = Math.imul(hash, 16777619);
    }
    return [
      byteLength,
      (hash >>> 0).toString(36),
      buildSampleStatsKey(sample.stats)
    ].join(":");
  }

  function buildPreviewRawKey(preview) {
    return String(preview && preview.rawAssetKey || [
      preview && preview.previewCacheKey ? preview.previewCacheKey : "",
      preview && preview.planId ? preview.planId : "",
      preview && preview.sourceSample ? preview.sourceSample.byteLength : 0,
      preview && preview.referenceSample ? preview.referenceSample.byteLength : 0,
      preview && preview.width ? preview.width : 0,
      preview && preview.height ? preview.height : 0,
      preview && preview.sourceSample ? buildSampleDataFingerprint(preview.sourceSample) : "",
      preview && preview.referenceSample ? buildSampleDataFingerprint(preview.referenceSample) : "",
      preview && preview.sourceDataUrl ? preview.sourceDataUrl.length : 0,
      preview && preview.referenceDataUrl ? preview.referenceDataUrl.length : 0
    ].join("|"));
  }

  function buildPreviewAssetsKey(preview) {
    return [
      preview && preview.width ? preview.width : 0,
      preview && preview.height ? preview.height : 0,
      buildPreviewRawKey(preview)
    ].join("|");
  }

  function buildPreviewAssetKey(preview, settings) {
    const colorSummary = getPreviewColorSummary(preview);
    const sharedMask = getPreviewSharedMask(preview);
    return [
      buildPreviewRawKey(preview),
      preview && preview.width ? preview.width : 0,
      preview && preview.height ? preview.height : 0,
      getPreviewCorrectionKey(preview && preview.corrections),
      colorSummary ? [
        Number(colorSummary.version) || 0,
        colorSummary.method || "",
        colorSummary.previewRenderable === true ? "plan" : colorSummary.previewFallback || "fallback",
        JSON.stringify(colorSummary.profile || {})
      ].join(":") : "",
      sharedMask && sharedMask.maskHash ? String(sharedMask.maskHash) : "",
      preview && preview.planId ? String(preview.planId) : "",
      preview && preview.alignment && preview.alignment.search && preview.alignment.search.source
        ? String(preview.alignment.search.source)
        : "",
      Number(settings && settings.featherRadius) || 0
    ].join("|");
  }

  function getPreviewSharedMask(preview) {
    const alignment = preview && preview.alignment && typeof preview.alignment === "object"
      ? preview.alignment
      : null;
    const sharedMask = alignment && alignment.sharedMask && typeof alignment.sharedMask === "object"
      ? alignment.sharedMask
      : preview && preview.sharedMask && typeof preview.sharedMask === "object"
        ? preview.sharedMask
        : null;
    return sharedMask;
  }

  function buildPreviewAssets(preview) {
    if (!preview) return null;
    const width = Math.max(1, preview.width);
    const height = Math.max(1, preview.height);
    let source = preview.sourceImageData || null;
    let reference = preview.referenceImageData || null;
    let sourceCanvas = preview.sourceCanvas || null;
    let referenceCanvas = preview.referenceCanvas || null;
    if (!source || !reference) {
      if (!preview.sourceImage || !preview.referenceImage) return null;
      sourceCanvas = createCanvas(width, height);
      referenceCanvas = createCanvas(width, height);
      const sourceCtx = sourceCanvas.getContext("2d", { willReadFrequently: true });
      const referenceCtx = referenceCanvas.getContext("2d", { willReadFrequently: true });
      if (!sourceCtx || !referenceCtx) return null;
      sourceCtx.drawImage(preview.sourceImage, 0, 0, width, height);
      referenceCtx.drawImage(preview.referenceImage, 0, 0, width, height);
      source = sourceCtx.getImageData(0, 0, width, height);
      reference = referenceCtx.getImageData(0, 0, width, height);
    }
    if (!sourceCanvas) sourceCanvas = imageDataToCanvas(source);
    if (!referenceCanvas) referenceCanvas = imageDataToCanvas(reference);
    const key = buildPreviewAssetsKey(preview);
    return {
      key,
      width,
      height,
      sourceImageData: source,
      referenceImageData: reference,
      sourceCanvas,
      referenceCanvas
    };
  }

  function buildCpuPreviewCache(preview, settings) {
    const assets = localState.previewAssets && localState.previewAssets.key === buildPreviewAssetsKey(preview)
      ? localState.previewAssets
      : null;
    const nextAssets = assets || buildPreviewAssets(preview);
    if (!nextAssets) return null;
    const featherScale = Math.max(1, Math.max(preview.boundsWidth || nextAssets.width, preview.boundsHeight || nextAssets.height) / Math.max(nextAssets.width, nextAssets.height));
    const fullFrame = preview.document && preview.boundsWidth >= preview.document.width &&
      preview.boundsHeight >= preview.document.height;
    const radius = fullFrame ? 0 : Math.max(0, Number(settings.featherRadius) || 0) / featherScale;
    // Shared-content weights belong to color estimation, never to compositing.
    const aligned = applyGlobalAndLocalWarp(nextAssets.sourceImageData, preview.alignment, nextAssets.sourceImageData)
      || nextAssets.sourceImageData;
    const sourceDisplay = createCanvas(nextAssets.width, nextAssets.height);
    const afterDisplay = createCanvas(nextAssets.width, nextAssets.height);
    const sourceCtx = sourceDisplay.getContext("2d");
    const afterCtx = afterDisplay.getContext("2d");
    if (!sourceCtx || !afterCtx) return null;
    sourceCtx.putImageData(nextAssets.sourceImageData, 0, 0);
    const afterImage = sourceCtx.createImageData(nextAssets.width, nextAssets.height);
    for (let i = 0, p = 0; i < nextAssets.sourceImageData.data.length; i += 4, p += 1) {
      const corrected = applyPreviewCorrection(
        aligned.data[i],
        aligned.data[i + 1],
        aligned.data[i + 2],
        preview
      );
      // Preview samples are composited. Approximate Photoshop's inward
      // transparency feather at the layer bounds, leaving the face visible.
      const x = p % nextAssets.width, y = Math.floor(p / nextAssets.width);
      const edge = Math.min(x, y, nextAssets.width - x - 1, nextAssets.height - y - 1);
      const blend = radius ? clamp01((edge + 0.5) / (2 * radius)) : 1;
      const alpha = blend * blend * (3 - 2 * blend);
      afterImage.data[i] = clampByte(nextAssets.referenceImageData.data[i] * (1 - alpha) + corrected[0] * alpha);
      afterImage.data[i + 1] = clampByte(nextAssets.referenceImageData.data[i + 1] * (1 - alpha) + corrected[1] * alpha);
      afterImage.data[i + 2] = clampByte(nextAssets.referenceImageData.data[i + 2] * (1 - alpha) + corrected[2] * alpha);
      afterImage.data[i + 3] = 255;
    }
    afterCtx.putImageData(afterImage, 0, 0);
    return {
      key: buildPreviewAssetKey(preview, settings),
      width: nextAssets.width,
      height: nextAssets.height,
      sourceCanvas: sourceDisplay,
      afterCanvas: afterDisplay,
      sourceImageData: nextAssets.sourceImageData,
      referenceImageData: nextAssets.referenceImageData,
      afterImageData: afterImage,
      split: getPreviewSplit()
    };
  }

  function renderCpuPreviewCache(cache, split) {
    if (!cache || !cache.sourceImageData || !cache.referenceImageData) return false;
    const canvas = getById("blendMatchPreviewCanvas");
    const frame = canvas && canvas.closest(".blend-match-preview-frame");
    if (!canvas || !frame) return false;
    const width = Math.max(1, cache.width);
    const height = Math.max(1, cache.height);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    const display = ctx.createImageData(width, height);
    const source = cache.sourceImageData.data;
    const after = cache.afterImageData && cache.afterImageData.data;
    if (!after) return false;
    const splitX = Math.round(width * clamp01(split));
    for (let i = 0, p = 0; i < source.length; i += 4, p += 1) {
      const x = p % width;
      const useAfter = x >= splitX;
      display.data[i] = useAfter ? after[i] : source[i];
      display.data[i + 1] = useAfter ? after[i + 1] : source[i + 1];
      display.data[i + 2] = useAfter ? after[i + 2] : source[i + 2];
      display.data[i + 3] = 255;
    }
    ctx.putImageData(display, 0, 0);
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = Math.max(1, Math.round(width / 420));
    ctx.beginPath();
    ctx.moveTo(splitX + 0.5, 0);
    ctx.lineTo(splitX + 0.5, height);
    ctx.stroke();
    ctx.restore();
    frame.classList.add("has-preview");
    const splitInput = getById("blendMatchPreviewSplitInput");
    if (splitInput) splitInput.classList.add("is-active");
    return true;
  }

  function renderGpuPreview(split) {
    const renderer = ensurePreviewRenderer();
    const preview = localState.preview;
    if (!renderer || !preview) return false;
    // The preview renderer has no mask texture input. Use the CPU compositor whenever
    // a trusted shared mask exists so preview and Apply consume the same plan data.
    const previewColorPlan = getPreviewColorPlan(preview);
    if (preview.alignment?.faces?.length || preview.alignment?.applied || preview.alignment?.local?.applied || getPreviewSharedMask(preview) || previewColorPlan && previewColorPlan.method === "internal-color-profile") return false;
    const sourceImage = preview.sourceTextureInput || preview.sourceCanvas || preview.sourceImage;
    const referenceImage = preview.referenceTextureInput || preview.referenceCanvas || preview.referenceImage;
    if (!sourceImage || !referenceImage) return false;
    const width = Math.max(1, Number(preview.width) || Number(sourceImage.width) || 1);
    const height = Math.max(1, Number(preview.height) || Number(sourceImage.height) || 1);
    const colorPlan = getPreviewColorPlan(preview);
    const colorSummary = getPreviewColorSummary(preview);
    try {
      renderer.configure({
        width,
        height,
        sourceImage,
        referenceImage,
        brightness: preview.corrections ? preview.corrections.brightness : 0,
        contrast: preview.corrections ? preview.corrections.contrast : 0,
        saturation: preview.corrections ? preview.corrections.saturation : 0,
        colorBalance: preview.corrections && preview.corrections.colorBalance
          ? [
              Number(preview.corrections.colorBalance.cyanRed) || 0,
              Number(preview.corrections.colorBalance.magentaGreen) || 0,
              Number(preview.corrections.colorBalance.yellowBlue) || 0
            ]
          : [0, 0, 0],
        featherMix: 1,
        featherRadius: localState.settings.featherRadius,
        colorPlan,
        colorSummary,
        colorFallbackMode: isPreviewUsingSimplifiedColorFallback(preview) ? "simplified-corrections" : "plan",
        split
      });
      renderer.render();
      const canvas = getById("blendMatchPreviewCanvas");
      const frame = canvas && canvas.closest(".blend-match-preview-frame");
      if (!canvas || !frame) return false;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      renderer.presentTo(canvas);
      frame.classList.add("has-preview");
      const splitInput = getById("blendMatchPreviewSplitInput");
      if (splitInput) splitInput.classList.add("is-active");
      return true;
    } catch (error) {
      console.warn("[PixelRunner] BlendMatch WebGL preview failed, falling back to CPU:", error);
      disposePreviewRenderer();
      return false;
    }
  }

  function setCompareOriginal(active) {
    const frame = getById("blendMatchPreviewFrame");
    const compareButton = getById("btnBlendMatchCompare");
    const wantOriginal = Boolean(active) && Boolean(localState.previewAssets);
    if (wantOriginal) {
      if (localState.compareSavedSplit == null) {
        localState.compareSavedSplit = localState.previewView.split;
      }
      localState.previewView.split = 1;
      if (frame) frame.classList.add("is-comparing-original");
      if (compareButton) {
        compareButton.classList.add("is-active");
        compareButton.setAttribute("aria-pressed", "true");
      }
      schedulePreviewRender({ immediate: true });
      return;
    }
    if (localState.compareSavedSplit != null) {
      localState.previewView.split = localState.compareSavedSplit;
      localState.compareSavedSplit = null;
      schedulePreviewRender({ immediate: true });
    }
    if (frame) frame.classList.remove("is-comparing-original");
    if (compareButton) {
      compareButton.classList.remove("is-active");
      compareButton.setAttribute("aria-pressed", "false");
    }
  }

  function applyPreviewTransform() {
    const canvas = getById("blendMatchPreviewCanvas");
    if (!canvas) return;
    clampPreviewView();
    const view = localState.previewView;
    const zoomLabel = getById("blendMatchZoomLabel");
    if (zoomLabel) zoomLabel.textContent = `${Math.round((Number(view.scale) || 1) * 100)}%`;
    canvas.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  }

  function clampPreviewView() {
    const canvas = getById("blendMatchPreviewCanvas");
    const frame = getById("blendMatchPreviewFrame") || (canvas && canvas.closest(".blend-match-preview-frame"));
    if (!canvas || !frame) return;
    const view = localState.previewView;
    const scale = Math.max(0.35, Math.min(8, Number(view.scale) || 1));
    view.scale = scale;
    const frameRect = frame.getBoundingClientRect
      ? frame.getBoundingClientRect()
      : { width: 0, height: 0 };
    const viewportWidth = Number(frameRect.width) || 0;
    const viewportHeight = Number(frameRect.height) || 0;
    const contentWidth = Number(canvas.width) || viewportWidth || 1;
    const contentHeight = Number(canvas.height) || viewportHeight || 1;
    const fitScale = Math.min(viewportWidth / contentWidth || 1, viewportHeight / contentHeight || 1);
    const renderedWidth = contentWidth * fitScale * scale;
    const renderedHeight = contentHeight * fitScale * scale;
    const maxX = Math.max(0, (renderedWidth - viewportWidth) / 2);
    const maxY = Math.max(0, (renderedHeight - viewportHeight) / 2);
    view.x = Math.max(-maxX, Math.min(maxX, Number(view.x) || 0));
    view.y = Math.max(-maxY, Math.min(maxY, Number(view.y) || 0));
  }

  function getPreviewPanBounds() {
    const canvas = getById("blendMatchPreviewCanvas");
    const frame = getById("blendMatchPreviewFrame") || (canvas && canvas.closest(".blend-match-preview-frame"));
    if (!canvas || !frame || !frame.getBoundingClientRect) return { maxX: 0, maxY: 0 };
    const view = localState.previewView;
    const rect = frame.getBoundingClientRect();
    const viewportWidth = Number(rect.width) || 0;
    const viewportHeight = Number(rect.height) || 0;
    const contentWidth = Number(canvas.width) || viewportWidth || 1;
    const contentHeight = Number(canvas.height) || viewportHeight || 1;
    const fitScale = Math.min(viewportWidth / contentWidth || 1, viewportHeight / contentHeight || 1);
    const scale = Math.max(0.35, Math.min(8, Number(view.scale) || 1));
    return {
      maxX: Math.max(0, (contentWidth * fitScale * scale - viewportWidth) / 2),
      maxY: Math.max(0, (contentHeight * fitScale * scale - viewportHeight) / 2)
    };
  }

  function canPanPreview() {
    const bounds = getPreviewPanBounds();
    return bounds.maxX > 0.5 || bounds.maxY > 0.5;
  }

  function resetPreviewTransform() {
    localState.previewView.scale = 1;
    localState.previewView.x = 0;
    localState.previewView.y = 0;
    applyPreviewTransform();
  }

  function zoomPreview(nextScale, anchorX, anchorY) {
    const frame = getById("blendMatchPreviewFrame");
    if (!frame) return;
    const view = localState.previewView;
    const previousScale = Math.max(0.35, Number(view.scale) || 1);
    const scale = Math.max(0.35, Math.min(8, Number(nextScale) || 1));
    const rect = frame.getBoundingClientRect();
    const localX = Number(anchorX) - rect.left - rect.width / 2;
    const localY = Number(anchorY) - rect.top - rect.height / 2;
    if (Math.abs(scale - previousScale) >= 0.001) {
      view.x = (view.x - localX) * (scale / previousScale) + localX;
      view.y = (view.y - localY) * (scale / previousScale) + localY;
    }
    view.scale = scale;
    if (scale <= 1.001) {
      view.x = 0;
      view.y = 0;
    }
    applyPreviewTransform();
  }

  function drawPreviewCanvas() {
    const preview = localState.preview;
    if (!preview || !(preview.sourceImage || preview.sourceCanvas || preview.sourceImageData) || !(preview.referenceImage || preview.referenceCanvas || preview.referenceImageData)) return false;
    const split = getPreviewSplit();
    localState.previewView.split = split;
    const cacheKey = buildPreviewAssetKey(preview, localState.settings);
    const assetKey = buildPreviewAssetsKey(preview);

    if (renderGpuPreview(split)) {
      localState.previewRenderMode = "webgl2";
      applyPreviewTransform();
      return true;
    }

    if (!localState.previewAssets || localState.previewAssets.key !== assetKey) {
      localState.previewAssets = buildPreviewAssets(preview);
    }
    if (!localState.previewAssets) return false;

    if (!localState.previewCache || localState.previewCache.key !== cacheKey) {
      localState.previewCache = buildCpuPreviewCache(preview, localState.settings);
    }
    if (!localState.previewCache) return false;

    const rendered = renderCpuPreviewCache(localState.previewCache, split);
    if (!rendered) {
      setPreviewErrorState("预览失败", "预览画布渲染失败，请刷新重试");
      return false;
    }
    localState.previewRenderMode = "cpu";
    applyPreviewTransform();
    return true;
  }

  function schedulePreviewRender(options = {}) {
    if (!localState.preview) return;
    const immediate = options && options.immediate === true;
    if (localState.previewRenderTimer) {
      window.clearTimeout(localState.previewRenderTimer);
      window.cancelAnimationFrame(localState.previewRenderTimer);
      localState.previewRenderTimer = 0;
    }
    if (immediate) {
      localState.previewRenderTimer = window.requestAnimationFrame(() => {
        localState.previewRenderTimer = 0;
        drawPreviewCanvas();
      });
      return;
    }
    localState.previewRenderTimer = window.setTimeout(() => {
      localState.previewRenderTimer = 0;
      drawPreviewCanvas();
    }, 96);
  }

  function logPreviewLines(lines, level = "info") {
    if (!modules.ui || typeof modules.ui.logToWorkspace !== "function") return;
    (Array.isArray(lines) ? lines : []).forEach((line) => modules.ui.logToWorkspace(line, level));
  }

  function logGpuAlignmentCandidate(candidate, validation, context = "") {
    if (!modules.ui || typeof modules.ui.logToWorkspace !== "function" || !candidate) return;
    const label = context ? `${context}：` : "";
    const validationText = validation || candidate.validation
      ? formatShadowValidation(validation || candidate.validation)
      : "verdict=pending";
    modules.ui.logToWorkspace(
      `[对齐与校色] ${label}GPU alignment candidate backend=${candidate.backend || "unknown"}，generated=true，diagnosticOnly=true，${validationText}。`,
      validation && validation.verdict === "rejected" ? "warn" : "info"
    );
    modules.ui.logToWorkspace("[对齐与校色] 本轮 Apply 仍使用 host CPU BlendMatchPlan；GPU candidate 不会写入最终执行 alignment。", "info");
  }

  function mergePreviewPlanHydration(planResult) {
    if (!planResult || !localState.preview) return false;
    if (planResult.previewCacheKey && localState.preview.previewCacheKey && planResult.previewCacheKey !== localState.preview.previewCacheKey) {
      return false;
    }
    const previous = localState.preview;
    localState.previewCache = null;
    localState.preview = {
      ...previous,
      config: planResult.config || previous.config,
      configHash: planResult.configHash || previous.configHash,
      planHydrationError: "",
      corrections: planResult.corrections || previous.corrections,
      alignment: planResult.alignment || previous.alignment,
      cpuAlignment: planResult && planResult.alignment && planResult.alignment.backend === "cpu"
        ? (planResult.cpuAlignment || planResult.alignment)
        : previous.cpuAlignment || null,
      colorPlan: planResult.colorPlan || previous.colorPlan || null,
      colorSummary: planResult.colorSummary || previous.colorSummary || null,
      planId: planResult.planId || previous.planId || "",
      previewCacheKey: planResult.previewCacheKey || previous.previewCacheKey || "",
      planPending: false,
      planHydrationDeferred: false,
      planHydrated: true,
      planValidation: planResult.planValidation || previous.planValidation || null
    };
    if (localState.preview.cpuAlignment || localState.preview.alignment && localState.preview.alignment.backend === "webgl2") {
      localState.alignmentValidationDone = true;
    }
    if (localState.preview.gpuAlignmentCandidate) {
      const validation = validateGpuAlignmentCandidate(
        localState.preview.gpuAlignmentCandidate,
        localState.preview.cpuAlignment || localState.preview.alignment,
        {
          validationMode: localState.preview.gpuAlignmentCandidate.search && localState.preview.gpuAlignmentCandidate.search.shadowValidationMode || "post-cpu-plan"
        }
      );
      attachGpuShadowValidation(localState.preview.gpuAlignmentCandidate, validation);
      localState.preview.gpuAlignmentShadowValidation = validation;
      logGpuAlignmentCandidate(localState.preview.gpuAlignmentCandidate, validation, "CPU plan ready shadow validation");
    }
    renderFaceStatus();
    setText("blendMatchPreviewMeta", buildAlignmentMeta(localState.preview.alignment));
    schedulePreviewRender({ immediate: true });
    updatePreviewControls();
    return true;
  }

  function deferCpuPreviewPlanUntilApply(sampleResult) {
    if (!sampleResult || !localState.preview || localState.preview.previewCacheKey !== sampleResult.previewCacheKey) return;
    localState.preview = {
      ...localState.preview,
      planPending: false,
      planHydrationDeferred: true
    };
    setPreviewReadyState(pickLocaleText("快速预览", "Quick preview"));
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace("[对齐与校色] CPU 最终 plan 改为在点击融合时构建；将复用当前 raw sample，不重新 Photoshop 采样。", "info");
    }
  }

  async function hydratePreviewPlanFromHost(sampleResult, startedAt, gpuPlan = null) {
    if (!sampleResult || !sampleResult.previewCacheKey || !modules.runtime.isPluginRuntime()) return;
    const revision = ++localState.planRevision;
    const preview = localState.preview;
    if (!preview) return;
    localState.previewPlanBusy = true;
    updatePreviewBackgroundOverlay();
    updatePreviewControls();
    try {
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(gpuPlan
          ? "[对齐与校色] WebGL2 可信 plan 提交：复用刚才的 raw sample，不重新采样 Photoshop 像素，也不启动 CPU shadow search。"
          : "[对齐与校色] GPU 不可用或结果不可信，开始使用预览 raw sample 构建 CPU fallback plan。", "info");
      }
      const seedWait = gpuPlan || preview.planId || !localState.alignmentEngine || !localState.settings.alignmentEnabled ? { waitedMs: 0, timedOut: false, seed: null } : await waitForGpuAlignmentSeed(sampleResult.previewCacheKey, GPU_ALIGNMENT_SEED_GRACE_MS);
      const gpuSeed = seedWait && seedWait.seed ? seedWait.seed : null;
      const latestSeed = localState.latestGpuAlignmentSeed;
      const seedKeyMatch = Boolean(gpuSeed) || Boolean(latestSeed && String(latestSeed.previewCacheKey || "") === String(sampleResult.previewCacheKey || ""));
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(
          `[对齐与校色] GPU seed hydrate grace：window=${formatPreviewMs(GPU_ALIGNMENT_SEED_GRACE_MS)}，waited=${formatPreviewMs(seedWait && seedWait.waitedMs)}，attached=${gpuSeed ? "true" : "false"}，previewCacheKeyMatch=${seedKeyMatch ? "true" : "false"}，timedOut=${seedWait && seedWait.timedOut ? "true" : "false"}。`,
          gpuSeed ? "info" : "warn"
        );
      }
      if (gpuSeed && localState.preview && localState.preview.previewCacheKey === sampleResult.previewCacheKey) {
        localState.preview = {
          ...localState.preview,
          gpuAlignmentSeedAttached: true,
          gpuAlignmentSeedStatus: "attached"
        };
        updatePreviewBackgroundOverlay();
      }
      if (revision !== localState.planRevision) return;
      const faceAnalysis = usesFaces(localState.settings) ? await faceResult(preview) : null;
      if (revision !== localState.planRevision || localState.busy) return;
      const hydratePayload = {
        faceAnalysis,
        ...buildPayload({ includePreviewCache: true }),
        previewCacheKey: sampleResult.previewCacheKey,
        action: "blendMatchPreviewPlan",
        seedTrust: gpuPlan ? "final-webgl2-plan" : "hint-only"
      };
      if (gpuPlan) hydratePayload.gpuPlan = gpuPlan;
      if (gpuSeed) {
        hydratePayload.gpuAlignmentSeed = gpuSeed;
        hydratePayload.alignmentSeedCandidates = gpuSeed.search && Array.isArray(gpuSeed.search.topCandidates)
          ? gpuSeed.search.topCandidates
          : [];
      }
      const request = modules.runtime.callHost("photoshop.runToolAction", [hydratePayload], { timeoutMs: 45000 });
      preview.faceCache.hostPlan = request;
      const planResult = await request;
      if (revision !== localState.planRevision) return;
      logPreviewLines(planResult && planResult.logs, "info");
      const merged = mergePreviewPlanHydration(planResult);
      if (merged) setPreviewReadyState();
      if (merged && modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(`[对齐与校色] ${gpuPlan ? "WebGL2" : "CPU fallback"} plan 已准备：planId=${planResult && planResult.planId || "无"}，从打开面板到 plan ready ${formatPreviewMs(getPreviewNowMs() - startedAt)}；Apply 将复用 cached plan。`, "info");
      }
    } catch (error) {
      if (revision !== localState.planRevision) return;
      const message = error && error.message ? error.message : "BlendMatchPlan 后台准备失败";
      if (localState.preview) {
        localState.preview.planPending = false;
        localState.preview.planHydrationError = message;
      }
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(`[对齐与校色] ${gpuPlan ? "WebGL2 plan" : "CPU fallback plan"} 准备失败：${message}。Apply 会在缓存失效时回退 CPU 分析。`, "warn");
      }
    } finally {
      if (revision === localState.planRevision) {
        localState.previewPlanBusy = false;
        renderFaceStatus();
        updatePreviewBackgroundOverlay();
        updatePreviewControls();
      }
    }
  }

  async function runPreviewGpuDiagnostic({ engine, sourceSample, referenceSample, sampleResult, validationMode, startedAt, decodeMs = 0, correctionsMs = 0 }) {
    if (!engine || !sourceSample || !referenceSample || !sampleResult) return null;
    localState.previewGpuDiagnosticBusy = true;
    updatePreviewBackgroundOverlay();
    try {
      await waitForPreviewPaint();
      const gpuStartedAt = getPreviewNowMs();
      const gpuAlignment = engine.estimateGradientAlignmentGpu(sourceSample, referenceSample, {
        ...(sampleResult.config || localState.settings),
        previewFastAlignment: true
      });
      const gpuDoneAt = getPreviewNowMs();
      if (!isGpuAlignmentUsable(gpuAlignment)) {
        if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
          modules.ui.logToWorkspace(`[对齐与校色] GPU candidate 未生成：${gpuAlignment && gpuAlignment.reason || "gpu-unusable"}；快速预览和 CPU plan 不受影响。`, "warn");
        }
        return null;
      }
      const gpuPlan = buildGpuFinalPlanPayload(gpuAlignment, sampleResult);
      if (!gpuPlan) {
        if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
          modules.ui.logToWorkspace("[对齐与校色] WebGL2 plan 未生成共享内容掩膜；将回退 CPU。", "warn");
        }
        return null;
      }
      const currentPreview = localState.preview;
      const samePreview = currentPreview && currentPreview.previewCacheKey === sampleResult.previewCacheKey;
      if (samePreview) {
        localState.preview = {
          ...currentPreview,
          gpuPreviewAlignment: gpuAlignment,
          gpuAlignmentCandidate: null,
          gpuAlignmentShadowValidation: null
        };
      }
      if (samePreview && localState.preview && localState.preview.previewCacheKey === sampleResult.previewCacheKey) {
        localState.preview = {
          ...localState.preview,
          gpuAlignmentSeed: null,
          gpuAlignmentSeedStatus: "final-plan-ready"
        };
      }
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        const timings = gpuAlignment.timings || {};
        const search = gpuAlignment.search || {};
        const globalValidation = search.globalValidation || null;
        const stages = Array.isArray(search.stages)
          ? search.stages.map((stage) => stage.name || stage).join(" -> ")
          : Array.isArray(search.gpuStages) ? search.gpuStages.join(" -> ") : "sobel-magnitude -> global-translation-scale-search";
        modules.ui.logToWorkspace(`[对齐与校色] WebGL2 可信对齐已完成：backend=webgl2，stages=${stages}。`, "info");
        if (globalValidation) {
          modules.ui.logToWorkspace(`[对齐与校色] GPU validation ready total：${formatPreviewMs(gpuDoneAt - startedAt)}，score=${Number(globalValidation.score || 0).toFixed(4)}，scoreGap=${Number(globalValidation.scoreGap || 0).toFixed(4)}，sampleCount=${globalValidation.sampleCount || 0}，topK=${Array.isArray(globalValidation.topK) ? globalValidation.topK.length : 0}，readback=${globalValidation.scoreReadback || "compact-summary"}。`, "info");
        }
        modules.ui.logToWorkspace(`[对齐与校色] WebGL2 耗时：raw 解码 ${formatPreviewMs(decodeMs)} / 临时准备 ${formatPreviewMs(correctionsMs)} / GPU upload ${formatPreviewMs(timings.upload || 0)} / Sobel ${formatPreviewMs(timings.sobel || 0)} / 全局搜索 ${formatPreviewMs(timings.globalSearch || 0)} / affine refine ${formatPreviewMs(timings.affineRefine || 0)} / mask ${formatPreviewMs(timings.mask || 0)} / 局部残差与 ColorPlan 由 Host 计算 / 总计 ${formatPreviewMs(gpuDoneAt - gpuStartedAt)}。`, "info");
      }
      return { alignment: gpuAlignment, gpuPlan };
    } catch (error) {
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(`[对齐与校色] WebGL2 分析失败：${error && error.message ? error.message : "unknown"}；将回退 CPU。`, "warn");
      }
      return null;
    } finally {
      localState.previewGpuDiagnosticBusy = false;
      updatePreviewBackgroundOverlay();
    }
  }

  function buildAlignmentMeta(alignment) {
    if (alignment?.reason === "disabled") return pickLocaleText("像素对齐已关闭 · 拖动底部滑杆对比校色", "Alignment off · Use the bottom slider to compare colors");
    return t("tools.blendMatch.previewMeta");
  }

  async function installPreviewResult(result) {
    const rawStartedAt = getPreviewNowMs();
    const rawAssetKey = buildPreviewRawKey(result) || `preview:${++localState.previewAssetSeq}`;
    let sourceImage = null;
    let referenceImage = null;
    let sourceImageData = null;
    let referenceImageData = null;
    let sourceCanvas = null;
    let referenceCanvas = null;
    let sourceTextureInput = null;
    let referenceTextureInput = null;
    let rawCanvasMs = 0;
    if (result && result.sourceSample && result.referenceSample) {
      const sourceAsset = buildCanvasFromSample(result.sourceSample, "source", rawAssetKey);
      const referenceAsset = buildCanvasFromSample(result.referenceSample, "reference", rawAssetKey);
      if (!sourceAsset || !referenceAsset) {
        throw new Error("raw 预览 canvas 构建失败");
      }
      sourceImageData = sourceAsset.imageData;
      referenceImageData = referenceAsset.imageData;
      sourceCanvas = sourceAsset.canvas;
      referenceCanvas = referenceAsset.canvas;
      sourceTextureInput = sourceCanvas;
      referenceTextureInput = referenceCanvas;
      rawCanvasMs = getPreviewNowMs() - rawStartedAt;
    } else {
      const loaded = await Promise.all([
        loadImage(result.sourceDataUrl),
        loadImage(result.referenceDataUrl)
      ]);
      sourceImage = loaded[0];
      referenceImage = loaded[1];
    }
    localState.preview = {
      ...result,
      faceCache: {},
      sampledAt: Date.now(),
      rawAssetKey,
      sourceImage,
      referenceImage,
      sourceImageData,
      referenceImageData,
      sourceCanvas,
      referenceCanvas,
      sourceTextureInput,
      referenceTextureInput,
      sourceSample: null,
      referenceSample: null,
      rawCanvasMs,
      boundsWidth: result.bounds ? Math.max(1, Number(result.bounds.right) - Number(result.bounds.left)) : result.width,
      boundsHeight: result.bounds ? Math.max(1, Number(result.bounds.bottom) - Number(result.bounds.top)) : result.height
    };
    const colorSummary = getPreviewColorSummary(localState.preview);
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      if (localState.preview.gpuAlignmentCandidate) {
        const candidate = localState.preview.gpuAlignmentCandidate;
        const validation = localState.preview.gpuAlignmentShadowValidation || candidate.validation || null;
        modules.ui.logToWorkspace(
          `[对齐与校色] 预览 GPU candidate 已挂载为 diagnostic：backend=${candidate.backend || "unknown"}，validation=${validation && validation.verdict || "pending"}，finalApplyEligible=false。`,
          validation && validation.verdict === "rejected" ? "warn" : "info"
        );
      } else {
        modules.ui.logToWorkspace("[对齐与校色] 预览 GPU candidate：未生成或已回退 CPU-only preview。", "info");
      }
      if (colorSummary) {
        modules.ui.logToWorkspace(`[对齐与校色] 预览 ColorPlan：method=${colorSummary.method || "unknown"}，profile=${colorSummary.profile ? "yes" : "no"}，renderer=${colorSummary.previewRenderable ? "plan" : colorSummary.previewFallback || "simplified-corrections"}。`, "info");
      } else {
        modules.ui.logToWorkspace("[对齐与校色] 预览 ColorPlan：host 未返回颜色计划，使用 simplified color fallback。", "warn");
      }
      if (isPreviewUsingSimplifiedColorFallback(localState.preview)) {
        modules.ui.logToWorkspace("[对齐与校色] 预览颜色仍处于 simplified color fallback；最终 Apply 会优先消费 host ColorPlan。", "info");
      }
    }
    setPreviewLoadingState("正在生成融合预览", "正在绘制融合前后对比");
    setText("blendMatchPreviewMeta", buildAlignmentMeta(result.alignment));
    const drawStartedAt = getPreviewNowMs();
    const rendered = drawPreviewCanvas();
    const drawDoneAt = getPreviewNowMs();
    if (rendered) {
      setPreviewReadyState(result?.planPending ? pickLocaleText("快速预览", "Quick preview") : undefined);
    } else {
      setPreviewErrorState("预览失败", "预览画布渲染失败，请刷新重试");
    }
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      if (result && result.planPending) {
        modules.ui.logToWorkspace(`[对齐与校色] 快速 preview 已准备：raw sample 已缓存，previewCacheKey=${result.previewCacheKey || "无"}；可直接融合，最终 plan 会复用该采样。`, "info");
      } else {
        modules.ui.logToWorkspace(`[对齐与校色] preview planId 准备完成：${result && result.planId || "无"}，previewCacheKey=${result && result.previewCacheKey || "无"}。`, "info");
      }
    }
    updatePreviewControls();
    return {
      rawCanvasMs,
      rawCanvas: Boolean(sourceCanvas && referenceCanvas),
      prepareMs: drawStartedAt - rawStartedAt,
      renderMs: drawDoneAt - drawStartedAt,
      installMs: drawDoneAt - rawStartedAt
    };
  }

  function isGpuAlignmentUsable(alignment) {
    if (!alignment || alignment.gpu !== true) return false;
    if (!Number.isFinite(Number(alignment.score))) return false;
    if (!Number.isFinite(Number(alignment.confidence))) return false;
    if (!alignment.search || !(Number(alignment.search.scoreCalls) > 0)) return false;
    if (Number(alignment.score) <= -0.95) return false;
    return true;
  }

  function buildGpuFinalPlanPayload(alignment, sampleResult) {
    if (!alignment || !sampleResult) return null;
    const sharedMask = alignment.sharedMask && typeof alignment.sharedMask === "object" ? alignment.sharedMask : null;
    if (!sharedMask || !sharedMask.base64) return null;
    return {
      schemaVersion: 2,
      backend: "webgl2",
      previewCacheKey: String(sampleResult.previewCacheKey || ""),
      sampleHash: String(sampleResult.sampleHash || ""),
      configHash: String(sampleResult.configHash || ""),
      alignment: {
        ...clonePlainValue(alignment),
        backend: "webgl2",
        trusted: false
      },
      sharedMask: clonePlainValue(sharedMask),
      metadata: {
        backend: "webgl2",
        timings: clonePlainValue(alignment.timings || {}),
        topK: clonePlainValue(alignment.search && (alignment.search.topK || alignment.search.topCandidates) || []),
        localGrid: clonePlainValue(alignment.local || {}),
        score: Number(alignment.score) || -1,
        secondScore: Number(alignment.secondScore) || -1,
        scoreGap: Number(alignment.scoreGap) || 0,
        sampleCount: Number(alignment.sampleCount) || 0,
        gradientDirectionAgreement: Number(alignment.gradientDirectionAgreement) || 0,
        edgeOverlap: Number(alignment.edgeOverlap) || 0,
        localGridImprovement: Number(alignment.localGridImprovement) || 0
      }
    };
  }

  async function refreshPreviewWithCpu(startedAt, fallbackReason = "", gpuAlignment = null) {
    if (fallbackReason && modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(`[对齐与校色] GPU 预览路径回退 CPU：${fallbackReason}。`, "warn");
    }
    setPreviewLoadingState("正在采样图层", "正在采样图层并生成 CPU 融合预览");
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace("[对齐与校色] preview host call 开始：blendMatchPreview。", "info");
    }
    await waitForPreviewPaint();
    const result = await modules.runtime.callHost("photoshop.runToolAction", [{
      ...buildPayload(),
      action: "blendMatchPreview"
    }], { timeoutMs: 45000 });
    const hostDoneAt = getPreviewNowMs();
    setPreviewLoadingState("正在解码预览", "正在载入预览图像");
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(`[对齐与校色] preview host call 结束：blendMatchPreview，耗时 ${formatPreviewMs(hostDoneAt - startedAt)}。`, "info");
    }
    logPreviewLines(result && result.logs, "info");
    if (gpuAlignment && result && result.alignment) {
      const candidate = normalizeGpuAlignmentCandidate(gpuAlignment, {
        validationMode: "cpu-fallback-preview"
      });
      const validation = validateGpuAlignmentCandidate(candidate, result.alignment, {
        validationMode: "cpu-fallback-preview"
      });
      attachGpuShadowValidation(candidate, validation);
      result.gpuAlignmentCandidate = candidate;
      result.gpuAlignmentShadowValidation = validation;
      logGpuAlignmentCandidate(candidate, validation, "CPU fallback preview shadow validation");
    }
    const installSummary = await installPreviewResult(result);
    const drawDoneAt = getPreviewNowMs();
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(`[对齐与校色] 预览前端耗时：host ${formatPreviewMs(hostDoneAt - startedAt)} / 图片加载+canvas ${formatPreviewMs(installSummary ? installSummary.prepareMs : drawDoneAt - hostDoneAt)} / canvas render ${formatPreviewMs(installSummary ? installSummary.renderMs : 0)} / 总计 ${formatPreviewMs(drawDoneAt - startedAt)}。`, "info");
    }
  }

  async function useSampleCpuBaselinePreview(sampleResult, startedAt, fallbackReason, gpuAlignment = null) {
    if (!sampleResult || !sampleResult.cpuAlignment) return false;
    if (fallbackReason && modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(`[对齐与校色] GPU 预览路径使用 CPU 基准结果：${fallbackReason}。`, "warn");
    }
    setPreviewLoadingState("正在生成融合预览", "正在使用 CPU 基准 plan 绘制融合预览");
    const baselineResult = {
      ...sampleResult,
      alignment: sampleResult.cpuAlignment,
      cpuAlignment: null
    };
    if (gpuAlignment) {
      const candidate = normalizeGpuAlignmentCandidate(gpuAlignment, {
        validationMode: "sample-cpu-baseline"
      });
      const validation = validateGpuAlignmentCandidate(candidate, sampleResult.cpuAlignment, {
        validationMode: "sample-cpu-baseline"
      });
      attachGpuShadowValidation(candidate, validation);
      baselineResult.gpuAlignmentCandidate = candidate;
      baselineResult.gpuAlignmentShadowValidation = validation;
      logGpuAlignmentCandidate(candidate, validation, "sample CPU baseline shadow validation");
    }
    const installStartedAt = getPreviewNowMs();
    const installSummary = await installPreviewResult(baselineResult);
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(`[对齐与校色] 预览前端耗时：host采样+CPU基准 ${formatPreviewMs(installStartedAt - startedAt)} / raw->canvas ${formatPreviewMs(installSummary ? installSummary.rawCanvasMs : 0)} / canvas render ${formatPreviewMs(installSummary ? installSummary.renderMs : 0)} / 未二次调用 CPU 预览。`, "info");
    }
    return true;
  }

  async function refreshPreview() {
    if (modules.license && !modules.license.requireFeature("blendMatch")) return;
    if (localState.previewBusy || !modules.runtime.isPluginRuntime()) return;
    const capture = ++localState.captureRevision;
    clearTimeout(localState.replanTimer);
    localState.planRevision++;
    localState.preview = localState.previewAssets = localState.previewCache = null;
    localState.previewPlanBusy = false;
    localState.previewBusy = true;
    renderFaceStatus();
    localState.latestGpuAlignmentSeed = null;
    resolveGpuAlignmentSeedWaiters(null);
    setPreviewLoadingState(t("tools.blendMatch.overlayTitle"), t("tools.blendMatch.overlayDetail"));
    const startedAt = getPreviewNowMs();
    try {
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace("[对齐与校色] 预览准备已开始：等待 UI 绘制采样状态后调用 Photoshop。", "info");
      }
      await waitForPreviewPaint();
      const shouldRunGpuDiagnostic = Boolean(localState.settings.alignmentEnabled);
      const requestCpuBaseline = false;
      const validationMode = getGpuAlignmentValidationMode();
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(`[对齐与校色] 快速预览路径：host 先返回 raw sample；WebGL2 负责最终可信 plan，只有 GPU 不可用或不可信时才构建 CPU fallback。`, "info");
        modules.ui.logToWorkspace("[对齐与校色] preview host call 开始：blendMatchPreviewSamples。", "info");
      }
      setPreviewLoadingState("正在采样图层", "正在从 Photoshop 采样 source/reference raw 图层");
      if (capture !== localState.captureRevision) return;
      const sampleResult = await modules.runtime.callHost("photoshop.runToolAction", [{
        ...buildPayload(),
        gpuAlignmentValidation: requestCpuBaseline,
        previewDeferCpuPlan: true,
        action: "blendMatchPreviewSamples"
      }], { timeoutMs: 45000 });
      if (capture !== localState.captureRevision) return;
      const hostDoneAt = getPreviewNowMs();
      setPreviewLoadingState("正在解码采样", "正在解码 raw 采样数据");
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(`[对齐与校色] preview host call 结束：blendMatchPreviewSamples，耗时 ${formatPreviewMs(hostDoneAt - startedAt)}。`, "info");
      }
      logPreviewLines(sampleResult && sampleResult.logs, "info");
      if (sampleResult && sampleResult.cpuAlignment) localState.alignmentValidationDone = true;
      const decodeStartedAt = getPreviewNowMs();
      const sourceSample = decodePreviewSample(sampleResult && sampleResult.sourceSample);
      const referenceSample = decodePreviewSample(sampleResult && sampleResult.referenceSample);
      const decodeDoneAt = getPreviewNowMs();
      if (!sourceSample || !referenceSample) {
        await refreshPreviewWithCpu(startedAt, "raw 采样解码失败");
        return;
      }
      const transferredBytes = Number(sourceSample.byteLength || 0) + Number(referenceSample.byteLength || 0);
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(`[对齐与校色] bridge transfer + decode：raw payload ${transferredBytes} bytes，mode=${sourceSample.transferMode || "base64"}，source decode ${formatPreviewMs(sourceSample.decodeMs)} / reference decode ${formatPreviewMs(referenceSample.decodeMs)} / 前端 decode 总计 ${formatPreviewMs(decodeDoneAt - decodeStartedAt)}。`, "info");
      }
      sampleResult.sourceSample = sourceSample;
      sampleResult.referenceSample = referenceSample;
      setPreviewLoadingState("正在分析颜色", "正在准备融合颜色参数");
      const correctionsStartedAt = getPreviewNowMs();
      if (!sampleResult.corrections) {
        sampleResult.corrections = buildCorrectionsFromStats(sourceSample.stats, referenceSample.stats, sampleResult.config || localState.settings);
      }
      const correctionsDoneAt = getPreviewNowMs();
      setPreviewLoadingState("正在生成融合预览", "正在生成融合前后对比");
      const installSummary = await installPreviewResult(sampleResult);
      const drawDoneAt = getPreviewNowMs();
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(`[对齐与校色] 快速预览已显示：planPending=${sampleResult.planPending ? "true" : "false"}，正在准备可信对齐 plan。`, "info");
        modules.ui.logToWorkspace(`[对齐与校色] quick preview render：corrections ${formatPreviewMs(correctionsDoneAt - correctionsStartedAt)} / raw->canvas ${formatPreviewMs(installSummary ? installSummary.rawCanvasMs : 0)} / canvas render ${formatPreviewMs(installSummary ? installSummary.renderMs : drawDoneAt - correctionsDoneAt)} / render install ${formatPreviewMs(installSummary ? installSummary.installMs : drawDoneAt - correctionsDoneAt)}。`, "info");
        modules.ui.logToWorkspace(`[对齐与校色] first preview visible total：host raw capture+encode+bridge ${formatPreviewMs(hostDoneAt - startedAt)} / front decode ${formatPreviewMs(decodeDoneAt - decodeStartedAt)} / quick render ${formatPreviewMs(drawDoneAt - correctionsStartedAt)} / total ${formatPreviewMs(drawDoneAt - startedAt)}。`, "info");
      }
      if (capture !== localState.captureRevision) return;
      if (usesFaces(localState.settings)) void faceResult(localState.preview);
      let gpuResult = null;
      if (shouldRunGpuDiagnostic) {
        const engine = ensureAlignmentEngine();
        if (engine) {
          if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
            modules.ui.logToWorkspace("[对齐与校色] WebGL2 对齐已在首屏预览显示后启动，将作为最终计划提交。", "info");
          }
          gpuResult = await runPreviewGpuDiagnostic({
            engine,
            sourceSample,
            referenceSample,
            sampleResult,
            validationMode,
            startedAt,
            decodeMs: decodeDoneAt - decodeStartedAt,
            correctionsMs: correctionsDoneAt - correctionsStartedAt
          });
        } else if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
          modules.ui.logToWorkspace(`[对齐与校色] WebGL2 未启动：${localState.alignmentGpuUnavailableReason || "WebGL2 对齐不可用"}；将构建 CPU fallback plan。`, "warn");
        }
      }
      if (capture !== localState.captureRevision) return;
      if (localState.busy) {
        deferCpuPreviewPlanUntilApply(sampleResult);
        if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
          modules.ui.logToWorkspace("[对齐与校色] 已启动直接融合，跳过后续预览 plan 补齐以避免重复分析。", "info");
        }
      } else {
        await hydratePreviewPlanFromHost(sampleResult, startedAt, gpuResult?.gpuPlan);
      }
    } catch (error) {
      if (capture !== localState.captureRevision) return;
      const message = error && error.message ? error.message : "预览刷新失败";
      try {
        await refreshPreviewWithCpu(startedAt, `GPU 预览路径失败：${message}`);
      } catch (fallbackError) {
        const fallbackMessage = fallbackError && fallbackError.message ? fallbackError.message : message;
        setPreviewErrorState(is16BitErrorMessage(fallbackMessage) ? "不支持 16 位" : "预览失败", fallbackMessage);
        if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
          modules.ui.logToWorkspace(`[对齐与校色] 预览失败：${fallbackMessage}。前端等待 ${formatPreviewMs(getPreviewNowMs() - startedAt)}。`, "warn");
        }
      }
    } finally {
      if (capture === localState.captureRevision) {
        localState.previewBusy = false;
        updatePreviewControls();
      }
    }
  }

  async function runBlendMatch() {
    if (modules.license && !modules.license.requireFeature("blendMatch")) return;
    if (localState.busy) return;
    if (!modules.runtime.isPluginRuntime()) {
      modules.ui.logToWorkspace("浏览器预览模式下不会执行对齐与校色。", "info");
      return;
    }

    localState.busy = true;
    renderSettings();
    const applyButton = getById("btnBlendMatchApply");
    if (applyButton) applyButton.disabled = true;
    modules.ui.logToWorkspace("[对齐与校色] 准备使用当前活动图层作为 AI 返图图层。", "info");
    if (localState.preview && localState.preview.planHydrationDeferred) {
      modules.ui.logToWorkspace("[对齐与校色] 直接融合：复用预览 raw sample 构建最终可信 plan，不等待后台预览分析。", "info");
    }

    try {
      clearTimeout(localState.replanTimer);
      // If the host already started a full CPU search, let it populate the
      // sample cache before Apply. GPU diagnostics and model loading may race.
      const preview = localState.preview;
      const payload = buildPayload({ includePreviewCache: true });
      await preview?.faceCache?.hostPlan?.catch(() => null);
      await prepareFacePayload(payload, preview);
      const result = await modules.runtime.callHost("photoshop.runToolAction", [payload], { timeoutMs: 90000 });
      const logs = Array.isArray(result && result.logs) ? result.logs : [];
      logs.forEach((line) => modules.ui.logToWorkspace(line, "info"));
      if (result && result.skipped) {
        modules.ui.logToWorkspace(result.message || "对齐与校色已跳过，未生成结果层。", "warn");
        setText("blendMatchPanelStatus", result.message || "对齐与校色已跳过");
      } else {
        modules.ui.logToWorkspace(result && result.message ? result.message : "对齐与校色完成。", "success");
        setText("blendMatchPanelStatus", result && result.layerName ? `结果图层：${result.layerName}` : "对齐与校色已完成");
        closePanel();
      }
    } catch (error) {
      const message = error && error.message ? error.message : "执行失败";
      modules.ui.logToWorkspace(`[对齐与校色] 执行失败：${message}`, "error");
      setText("blendMatchPanelStatus", is16BitErrorMessage(message) ? "当前文档为 16 位，请切换到 8 位后再使用" : `执行失败：${message}`);
    } finally {
      localState.busy = false;
      if (applyButton) applyButton.disabled = false;
      renderSettings();
    }
  }

  async function applyAutoPlacementFusion(placementResponse, resultContext = {}) {
    if (modules.license && !modules.license.isFeatureUnlocked("blendMatch")) return null;
    const isIrregularPlacement = Boolean(
      resultContext &&
      resultContext.sourceDocument &&
      resultContext.sourceDocument.generativeFill &&
      typeof resultContext.sourceDocument.generativeFill === "object"
    );
    const hasBundledFusion = Boolean(
      placementResponse && Object.prototype.hasOwnProperty.call(placementResponse, "blendMatchFusion")
    );
    const settings = (resultContext && resultContext.sourceDocument && resultContext.sourceDocument.thirdPartyPlacement && resultContext.sourceDocument.thirdPartyPlacement.blendMatch) || localState.settings;
    if ((!settings.autoEnabled && !hasBundledFusion) || !placementResponse || !placementResponse.layerId || !modules.runtime.isPluginRuntime()) {
      return null;
    }
    const taskId = String((resultContext && resultContext.taskId) || "").trim();
    const operationLabel = "对齐与校色";
    modules.ui.logToWorkspace(`[${operationLabel}] 自动贴回后开始处理${taskId ? `：${taskId}` : ""}。`, "info");
    if (hasBundledFusion) {
      const fusion = placementResponse.blendMatchFusion;
      const logs = Array.isArray(fusion && fusion.logs) ? fusion.logs : [];
      logs.forEach((line) => modules.ui.logToWorkspace(line, "info"));
      const bundledError = String(fusion && fusion.error || "").trim();
      const bundledMessage = fusion && fusion.skipped
        ? (fusion.message || `[${operationLabel}] 已跳过处理。`)
        : (fusion && fusion.message ? fusion.message : "[对齐与校色] 自动融合完成。");
      modules.ui.logToWorkspace(
        bundledError
          ? `[${operationLabel}] 处理失败，已保留原返图：${bundledError}`
          : bundledMessage,
        bundledError || (fusion && fusion.skipped) ? "warn" : "success"
      );
      return fusion;
    }
    const payload = {
      action: "blendMatch",
      ...settings,
      ...(isIrregularPlacement ? { featherRadius: 0 } : {}),
      documentId: Number(placementResponse.documentId || (placementResponse.document && placementResponse.document.documentId) || (resultContext && resultContext.sourceDocument && resultContext.sourceDocument.documentId)) || undefined,
      referenceSample: (resultContext && resultContext.sourceDocument && resultContext.sourceDocument.thirdPartyPlacement && resultContext.sourceDocument.thirdPartyPlacement.reference) || undefined,
      layerId: Number(placementResponse.layerId) || 0,
      expectedDocumentId: placementResponse.documentId || placementResponse.document?.documentId || resultContext.sourceDocument?.documentId
    };
    try {
      await prepareFacePayload(payload);
      const fusion = await modules.runtime.callHost("photoshop.runToolAction", [payload], { timeoutMs: 90000 });
      const logs = Array.isArray(fusion && fusion.logs) ? fusion.logs : [];
      logs.forEach((line) => modules.ui.logToWorkspace(line, "info"));
      modules.ui.logToWorkspace(
        fusion && fusion.message ? fusion.message : "[对齐与校色] 自动融合完成。",
        fusion && fusion.skipped ? "warn" : "success"
      );
      return fusion;
    } catch (error) {
      modules.ui.logToWorkspace(`[对齐与校色] 自动融合失败，已保留原返图：${error.message}`, "warn");
      return { ok: false, error: error.message || String(error || "自动融合失败") };
    }
  }

  function bindBlendMatchActions() {
    void loadSettings();

    const openButton = getById("btnOpenBlendMatchPanel");
    if (openButton) openButton.addEventListener("click", openPanel);

    ["blendMatchModalClose", "btnBlendMatchCancel"].forEach((id) => {
      const button = getById(id);
      if (button) button.addEventListener("click", closePanel);
    });

    const resetButton = getById("btnBlendMatchReset");
    if (resetButton) resetButton.addEventListener("click", resetSettings);

    const applyButton = getById("btnBlendMatchApply");
    if (applyButton) applyButton.addEventListener("click", () => void runBlendMatch());
    const previewButton = getById("btnBlendMatchRefreshPreview");
    if (previewButton) previewButton.addEventListener("click", () => void refreshPreview());

    const backdrop = getById("blendMatchBackdrop");
    if (backdrop) backdrop.addEventListener("click", closePanel);

    [
      "blendMatchModeInput",
      "blendMatchTotalInput",
      "blendMatchToneInput",
      "blendMatchColorMatchInput",
      "blendMatchFeatherInput",
      "blendMatchAlignInput",
      "blendMatchAlignmentFlexInput",
      "blendMatchBackupToggle",
      "blendMatchAlignmentToggle",
      "blendMatchFaceToggle",
      "blendMatchAutoToggle",
      "blendMatchModalAutoToggle"
    ].forEach((id) => {
      const input = getById(id);
      if (!input) return;
      input.addEventListener("input", readSettingsFromInputs);
      input.addEventListener("change", readSettingsFromInputs);
    });

    document.querySelectorAll("[data-blend-match-mode]").forEach((button) => {
      button.addEventListener("click", () => {
        const nextMode = String(button.getAttribute("data-blend-match-mode") || DEFAULT_SETTINGS.mode);
        setValue("blendMatchModeInput", nextMode);
        readSettingsFromInputs();
      });
    });

    const compareButton = getById("btnBlendMatchCompare");
    if (modules.ui && typeof modules.ui.bindHoldCompareButton === "function") {
      modules.ui.bindHoldCompareButton(compareButton, setCompareOriginal);
    }

    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("keydown", (event) => {
        if (!localState.open) return;
        if (modules.ui && typeof modules.ui.isEditableTarget === "function" && modules.ui.isEditableTarget(event.target)) return;
        if (event.key === "Escape") {
          event.preventDefault();
          closePanel();
          return;
        }
        if (event.code === "Space" && !event.repeat && localState.previewAssets) {
          event.preventDefault();
          setCompareOriginal(true);
          return;
        }
        if (event.key === "0" && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          resetPreviewTransform();
        }
      });
      document.addEventListener("keyup", (event) => {
        if (event.code === "Space" && localState.compareSavedSplit != null) {
          setCompareOriginal(false);
        }
      });
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("blur", () => {
        if (localState.compareSavedSplit != null) setCompareOriginal(false);
      });
    }

    const splitInput = getById("blendMatchPreviewSplitInput");
    if (splitInput) {
      splitInput.addEventListener("input", () => {
        localState.previewView.split = Math.max(0.02, Math.min(0.98, Number(splitInput.value) / 100 || 0.5));
        schedulePreviewRender({ immediate: true });
      });
      splitInput.addEventListener("pointerdown", (event) => event.stopPropagation());
    }

    const previewFrame = getById("blendMatchPreviewFrame");
    if (previewFrame) {
      previewFrame.addEventListener("wheel", (event) => {
        event.preventDefault();
        const direction = event.deltaY > 0 ? -1 : 1;
        const factor = direction > 0 ? 1.18 : 1 / 1.18;
        zoomPreview(localState.previewView.scale * factor, event.clientX, event.clientY);
      }, { passive: false });

      previewFrame.addEventListener("pointerdown", (event) => {
        if (event.button != null && event.button !== 0) return;
        if (event.target && typeof event.target.closest === "function" && event.target.closest(".blend-match-preview-tools, .blend-match-preview-split")) return;
        if (!canPanPreview()) return;
        event.preventDefault();
        if (typeof previewFrame.setPointerCapture === "function" && event.pointerId != null) {
          try {
            previewFrame.setPointerCapture(event.pointerId);
          } catch (_) {}
        }
        localState.previewView.isPanning = true;
        localState.previewView.pointerId = event.pointerId;
        localState.previewView.startX = event.clientX;
        localState.previewView.startY = event.clientY;
        localState.previewView.startPanX = localState.previewView.x;
        localState.previewView.startPanY = localState.previewView.y;
        previewFrame.classList.add("is-panning");
      });

      const movePan = (event) => {
        if (!localState.previewView.isPanning) return;
        if (localState.previewView.pointerId != null && event.pointerId != null && event.pointerId !== localState.previewView.pointerId) return;
        event.preventDefault();
        localState.previewView.x = localState.previewView.startPanX + event.clientX - localState.previewView.startX;
        localState.previewView.y = localState.previewView.startPanY + event.clientY - localState.previewView.startY;
        applyPreviewTransform();
      };

      const endPan = (event) => {
        if (!localState.previewView.isPanning) return;
        if (localState.previewView.pointerId != null && event.pointerId != null && event.pointerId !== localState.previewView.pointerId) return;
        event.preventDefault();
        if (typeof previewFrame.releasePointerCapture === "function" && event.pointerId != null) {
          try {
            previewFrame.releasePointerCapture(event.pointerId);
          } catch (_) {}
        }
        localState.previewView.isPanning = false;
        localState.previewView.pointerId = null;
        previewFrame.classList.remove("is-panning");
        applyPreviewTransform();
      };
      previewFrame.addEventListener("pointermove", movePan, { passive: false });
      previewFrame.addEventListener("pointerup", endPan, { passive: false });
      previewFrame.addEventListener("pointercancel", endPan, { passive: false });
      window.addEventListener("pointermove", movePan, { passive: false });
      window.addEventListener("pointerup", endPan, { passive: false });
      window.addEventListener("pointercancel", endPan, { passive: false });
      window.addEventListener("blur", () => {
        localState.previewView.isPanning = false;
        localState.previewView.pointerId = null;
        previewFrame.classList.remove("is-panning");
      });
      previewFrame.addEventListener("dblclick", (event) => {
        if (event.target && typeof event.target.closest === "function" && event.target.closest(".blend-match-preview-tools, .blend-match-preview-split")) return;
        resetPreviewTransform();
      });
    }

    document.querySelectorAll("[data-blend-match-zoom]").forEach((button) => {
      button.addEventListener("pointerdown", (event) => event.stopPropagation());
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        const action = String(button.getAttribute("data-blend-match-zoom") || "");
        if (action === "reset") {
          resetPreviewTransform();
          return;
        }
        const frame = getById("blendMatchPreviewFrame");
        if (!frame) return;
        const rect = frame.getBoundingClientRect();
        const factor = action === "in" ? 1.25 : 1 / 1.25;
        zoomPreview(localState.previewView.scale * factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
      });
    });
  }

  modules.blendMatch = {
    DEFAULT_SETTINGS,
    bindBlendMatchActions,
    applyAutoPlacementFusion,
    setAutoEnabled,
    getSettings: () => ({ ...localState.settings })
  };
})(window);
