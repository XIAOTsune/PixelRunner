import {
  SKIN_RETOUCH_DEFAULTS,
  createSkinRetouchCache,
  getSkinRetouchPresets,
  normalizeSkinRetouchParams,
  renderSkinRetouch,
  renderSkinRetouchOverlay,
  renderSkinRetouchTiledAsync,
  sampleAverageRgbAtNormalized
} from "./skin-retouch/renderer.js";
import { createSkinRetouchWorkers } from "./skin-retouch/workers.js";
import { detectSkinRetouchFaces } from "./skin-retouch/face-landmarks.js";
import { getSelectedRetouchFace, projectFaceProtectionRegions } from "./skin-retouch/face-protection.js";
import { analyzeNeuralSkinRetouch, getNeuralCrop, projectNeuralSkinRetouch } from "./skin-retouch/neural-retouch.js";

(function initSkinRetouchModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const PREVIEW_CAPTURE_MAX_DIMENSION = 1100;
  const SELECTION_PADDING = 144;
  // Keep raw, lossless pixel messages well below the native bridge's message limit.
  const TRANSFER_PIXEL_LIMIT = 8_000_000;
  const LOUPE_CROP_SIZE = 1024;
  const workers = createSkinRetouchWorkers();
  const PREVIEW_MAX_SCALE = 16;
  const PREVIEW_DEBOUNCE_MS = 45;
  const FAST_SLIDER_DEBOUNCE_MS = 16;

  const state = {
    bound: false,
    open: false,
    spaceComparePreviousMode: null,
    captured: null,
    selectionMask: null,
    faceRegions: [],
    faceLongEdge: null,
    neuralCrop: null,
    neuralMaps: null,
    neuralJob: null,
    neuralWatch: 0,
    neuralEnabled: false,
    capturing: false,
    captureJob: 0,
    applying: false,
    sourceImageData: null,
    previewCache: createSkinRetouchCache(),
    loupe: {
      active: false,
      loading: false,
      cropBounds: null,
      sourceImageData: null,
      selectionMask: null,
      lastRender: null,
      cache: createSkinRetouchCache()
    },
    params: normalizeSkinRetouchParams(SKIN_RETOUCH_DEFAULTS),
    previewTimer: 0,
    previewBusy: false,
    pendingPreview: false,
    renderJob: 0,
    lastRender: null,
    mode: "effect", // "effect" | "original" | "split" | "skinMask" | "edgeProtect"
    splitRatio: 0.5,
    isDraggingSplit: false,
    tool: "pan", // "pan" | "sampleAdd" | "sampleSub" | "brushAdd" | "brushSub"
    brushSize: 36,
    lastPointerClientX: null,
    lastPointerClientY: null,
    paintMask: null, // Float32Array in [-1, 1] at preview resolution
    paintVersion: 0,
    hasPaint: false,
    view: {
      scale: 1,
      x: 0,
      y: 0,
      isDragging: false,
      startX: 0,
      startY: 0,
      startPanX: 0,
      startPanY: 0
    }
  };

  function getById(id) {
    return modules.runtime.getById(id);
  }

  function clamp(value, min, max, fallback = min) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
  }

  function decodeBytes(base64) {
    if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(base64);
    const binary = global.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function encodeBytes(bytes) {
    const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (typeof view.toBase64 === "function") return view.toBase64();
    let binary = "";
    for (let i = 0; i < view.length; i += 0x8000) {
      binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
    }
    return global.btoa(binary);
  }

  function decodeCapture(capture) {
    const { width, height, components } = capture;
    const pixels = decodeBytes(capture.pixelBase64);
    const coverage = decodeBytes(capture.selectionBase64);
    capture.pixelBase64 = "";
    capture.selectionBase64 = "";
    const total = width * height;
    if (![3, 4].includes(components) || pixels.length !== total * components || coverage.length !== total) {
      throw new Error("Photoshop 返回的选区图像与蒙版尺寸不一致");
    }
    const rgba = components === 4 ? new Uint8ClampedArray(pixels.buffer) : new Uint8ClampedArray(total * 4);
    const selectionMask = new Float32Array(total);
    for (let i = 0; i < total; i += 1) {
      selectionMask[i] = coverage[i] / 255;
      if (components === 3) {
        rgba[i * 4] = pixels[i * 3];
        rgba[i * 4 + 1] = pixels[i * 3 + 1];
        rgba[i * 4 + 2] = pixels[i * 3 + 2];
        rgba[i * 4 + 3] = 255;
      }
    }
    return { source: new ImageData(rgba, width, height), selectionMask };
  }

  function resamplePaintMask(paintMask, srcW, srcH, dstW, dstH) {
    if (!paintMask) return null;
    if (srcW === dstW && srcH === dstH) return new Float32Array(paintMask);
    // Encode [-1, 1] into RGBA canvas (0..255 centered at 128) for fast hardware bilinear scaling
    const srcCanvas = document.createElement("canvas");
    srcCanvas.width = srcW;
    srcCanvas.height = srcH;
    const dstCanvas = document.createElement("canvas");
    dstCanvas.width = dstW;
    dstCanvas.height = dstH;
    try {
      const srcCtx = srcCanvas.getContext("2d");
      const enc = new Uint8ClampedArray(srcW * srcH * 4);
      for (let i = 0; i < paintMask.length; i += 1) {
        const v = Math.max(0, Math.min(255, Math.round(128 + paintMask[i] * 127)));
        const idx = i * 4;
        enc[idx] = v;
        enc[idx + 1] = v;
        enc[idx + 2] = v;
        enc[idx + 3] = 255;
      }
      srcCtx.putImageData(new ImageData(enc, srcW, srcH), 0, 0);

      const dstCtx = dstCanvas.getContext("2d", { willReadFrequently: true });
      dstCtx.imageSmoothingEnabled = true;
      dstCtx.drawImage(srcCanvas, 0, 0, dstW, dstH);
      const dstPixels = dstCtx.getImageData(0, 0, dstW, dstH).data;
      const out = new Float32Array(dstW * dstH);
      for (let i = 0; i < out.length; i += 1) {
        const delta = (dstPixels[i * 4] - 128) / 127;
        out[i] = Math.abs(delta) < 0.012 ? 0 : Math.max(-1, Math.min(1, delta));
      }
      return out;
    } finally {
      srcCanvas.width = 0;
      srcCanvas.height = 0;
      dstCanvas.width = 0;
      dstCanvas.height = 0;
    }
  }

  function getCaptureSize(bounds = state.captured.captureBounds) {
    return { width: bounds.right - bounds.left, height: bounds.bottom - bounds.top };
  }

  function getProjectedFaceRegions(width, height, bounds = state.captured.captureBounds) {
    if (!state.faceRegions.length) return [];
    return projectFaceProtectionRegions(state.faceRegions, {
      width: state.sourceImageData.width,
      height: state.sourceImageData.height,
      bounds: state.captured.captureBounds
    }, { width, height, bounds });
  }

  function getRetouchReferenceEdge() {
    // Preserve the existing radius calibration for a portrait where the face fills about two thirds of the image.
    if (state.faceLongEdge) return state.faceLongEdge / 0.65;
    const { width, height } = state.captured.document;
    return Math.max(width, height);
  }

  function getProjectedNeuralMaps(width, height, bounds = state.captured.captureBounds) {
    return state.neuralEnabled ? projectNeuralSkinRetouch(state.neuralMaps, {
      width: state.sourceImageData.width,
      height: state.sourceImageData.height,
      bounds: state.captured.captureBounds
    }, { width, height, bounds }) : null;
  }

  function getActiveSourceImageData() {
    return state.loupe.active && state.loupe.sourceImageData
      ? state.loupe.sourceImageData
      : state.sourceImageData;
  }

  function getActiveLastRender() {
    return state.loupe.active ? state.loupe.lastRender : state.lastRender;
  }

  function extractPaintMaskForBounds(paintMask, srcW, srcH, cropBounds, dstW, dstH) {
    if (!paintMask || !state.hasPaint || !cropBounds) return null;
    const out = new Float32Array(dstW * dstH);
    const cropW = Math.max(1, cropBounds.right - cropBounds.left);
    const cropH = Math.max(1, cropBounds.bottom - cropBounds.top);
    const region = state.captured.captureBounds;
    const size = getCaptureSize(region);
    const maxSrcX = Math.max(0, srcW - 1);
    const maxSrcY = Math.max(0, srcH - 1);
    for (let y = 0; y < dstH; y += 1) {
      const ny = (cropBounds.top - region.top + ((y + 0.5) / dstH) * cropH) / size.height;
      const sy = clamp(ny * srcH - 0.5, 0, maxSrcY, 0);
      const y0 = Math.floor(sy);
      const y1 = Math.min(maxSrcY, y0 + 1);
      const wy = sy - y0;
      const row0 = y0 * srcW;
      const row1 = y1 * srcW;
      const dstRow = y * dstW;
      for (let x = 0; x < dstW; x += 1) {
        const nx = (cropBounds.left - region.left + ((x + 0.5) / dstW) * cropW) / size.width;
        const sx = clamp(nx * srcW - 0.5, 0, maxSrcX, 0);
        const x0 = Math.floor(sx);
        const x1 = Math.min(maxSrcX, x0 + 1);
        const wx = sx - x0;
        const v0 = paintMask[row0 + x0] * (1 - wx) + paintMask[row0 + x1] * wx;
        const v1 = paintMask[row1 + x0] * (1 - wx) + paintMask[row1 + x1] * wx;
        out[dstRow + x] = v0 * (1 - wy) + v1 * wy;
      }
    }
    return out;
  }

  function clearLoupeState() {
    state.loupe.active = false;
    state.loupe.loading = false;
    state.loupe.cropBounds = null;
    state.loupe.sourceImageData = null;
    state.loupe.selectionMask = null;
    state.loupe.lastRender = null;
    state.loupe.cache = createSkinRetouchCache();
  }

  function syncLoupeButton() {
    const btn = getById("btnSkinRetouchLoupe");
    if (!btn) return;
    const source = state.sourceImageData;
    const alreadyNative = source && source.width === getCaptureSize().width && source.height === getCaptureSize().height;
    const t = modules.i18n && typeof modules.i18n.t === "function" ? modules.i18n.t : null;
    const label100 = (t && t("tools.skinRetouch.loupe100")) || "1:1 细节";
    const labelFull = (t && t("tools.skinRetouch.loupeFull")) || "返回选区";
    btn.disabled = !source || state.loupe.loading || state.capturing || state.applying || Boolean(state.neuralJob) || alreadyNative;
    btn.classList.toggle("active", state.loupe.active);
    btn.setAttribute("aria-pressed", state.loupe.active ? "true" : "false");
    btn.textContent = state.loupe.loading ? "抓取中..." : (state.loupe.active ? labelFull : label100);
  }

  function setStatus(message, type = "info") {
    modules.runtime.setSummaryStatus(getById("skinRetouchHint"), message, type);
  }

  function setMeta(message) {
    const node = getById("skinRetouchPreviewMeta");
    if (node) node.textContent = String(message || "");
  }

  function setBadge(message, type = "info") {
    const node = getById("skinRetouchPreviewState");
    if (!node) return;
    node.textContent = String(message || "");
    node.dataset.status = type;
  }

  function t(key, fallback) {
    return modules.i18n?.t?.(`tools.skinRetouch.${key}`, undefined, fallback) || fallback;
  }

  function syncOperationButtons() {
    const busy = state.capturing || state.applying || state.loupe.loading || Boolean(state.neuralJob);
    const recaptureBtn = getById("btnSkinRetouchRecapture");
    const applyBtn = getById("btnSkinRetouchApply");
    const neuralBtn = getById("btnSkinRetouchAi");
    const hasPreview = Boolean(getActiveLastRender());
    if (recaptureBtn) recaptureBtn.disabled = state.capturing || state.applying || state.loupe.loading;
    if (applyBtn) applyBtn.disabled = busy || !hasPreview;
    if (neuralBtn) {
      neuralBtn.disabled = busy || !state.captured || !hasPreview;
      neuralBtn.classList.toggle("active", state.neuralEnabled);
      neuralBtn.setAttribute("aria-pressed", String(state.neuralEnabled));
    }
    for (const id of ["btnSkinRetouchCancel", "skinRetouchModalClose"]) {
      const btn = getById(id);
      if (btn) btn.disabled = state.applying;
    }
    syncLoupeButton();
  }

  function readParams() {
    const val = (id, fallback) => (getById(id) ? getById(id).value : fallback);
    const smoothness = clamp(val("skinRetouchSmoothnessInput", state.params.smoothness), 0, 100, state.params.smoothness);
    const smoothnessChanged = Math.round(smoothness) !== Math.round(state.params.smoothness);
    const blemishRemove = getById("skinRetouchBlemishInput")
      ? val("skinRetouchBlemishInput", state.params.blemishRemove)
      : smoothnessChanged
        ? Math.round(clamp(smoothness * 0.95, 0, 100, state.params.blemishRemove))
        : state.params.blemishRemove;
    const toneEvenness = getById("skinRetouchToneEvenInput")
      ? val("skinRetouchToneEvenInput", state.params.toneEvenness)
      : smoothnessChanged
        ? Math.round(clamp(smoothness * 0.72, 0, 100, state.params.toneEvenness))
        : state.params.toneEvenness;
    return normalizeSkinRetouchParams({
      preset: state.params.preset,
      strength: val("skinRetouchStrengthInput", state.params.strength),
      smoothness,
      blemishRemove,
      textureKeep: val("skinRetouchTextureInput", state.params.textureKeep),
      edgeProtect: val("skinRetouchEdgeProtectInput", state.params.edgeProtect),
      toneEvenness,
      radius: val("skinRetouchRadiusInput", state.params.radius),
      skinTolerance: val("skinRetouchToleranceInput", state.params.skinTolerance),
      skinHueShift: val("skinRetouchHueShiftInput", state.params.skinHueShift),
      shadowProtect: val("skinRetouchShadowProtectInput", state.params.shadowProtect),
      maskFeather: val("skinRetouchFeatherInput", state.params.maskFeather),
      outputMode: state.params.outputMode,
      includeSamples: state.params.includeSamples,
      excludeSamples: state.params.excludeSamples
    });
  }

  function setControlValue(id, value) {
    const node = getById(id);
    if (node) node.value = String(value);
  }

  function renderSampleChips() {
    const container = getById("skinRetouchSampleList");
    if (!container) return;
    const inc = state.params.includeSamples || [];
    const exc = state.params.excludeSamples || [];
    const clearBtn = getById("btnSkinRetouchClearMask");
    if (clearBtn) clearBtn.disabled = inc.length === 0 && exc.length === 0 && !state.hasPaint;

    if (inc.length === 0 && exc.length === 0 && !state.hasPaint) {
      container.innerHTML = `<span class="subtle-note skin-retouch-empty-samples">默认自动识别肤色；可切吸管点击画面加选或排除颜色。</span>`;
      return;
    }

    const chips = [];
    inc.forEach((sample, index) => {
      chips.push(
        `<button class="skin-sample-chip is-include" type="button" data-skin-remove-sample="include:${index}" title="点击移除该加选肤色">` +
        `<span class="skin-sample-swatch" style="background:rgb(${sample.r},${sample.g},${sample.b})"></span>+ 肤色</button>`
      );
    });
    exc.forEach((sample, index) => {
      chips.push(
        `<button class="skin-sample-chip is-exclude" type="button" data-skin-remove-sample="exclude:${index}" title="点击移除该排除色">` +
        `<span class="skin-sample-swatch" style="background:rgb(${sample.r},${sample.g},${sample.b})"></span>− 排除</button>`
      );
    });
    if (state.hasPaint) {
      chips.push(`<span class="skin-sample-chip is-paint">已手绘蒙版修补</span>`);
    }
    container.innerHTML = chips.join("");
  }

  function syncControls() {
    const p = state.params;
    setControlValue("skinRetouchStrengthInput", p.strength);
    setControlValue("skinRetouchSmoothnessInput", p.smoothness);
    setControlValue("skinRetouchBlemishInput", p.blemishRemove);
    setControlValue("skinRetouchTextureInput", p.textureKeep);
    setControlValue("skinRetouchEdgeProtectInput", p.edgeProtect);
    setControlValue("skinRetouchToneEvenInput", p.toneEvenness);
    setControlValue("skinRetouchRadiusInput", p.radius);
    setControlValue("skinRetouchToleranceInput", p.skinTolerance);
    setControlValue("skinRetouchHueShiftInput", p.skinHueShift);
    setControlValue("skinRetouchShadowProtectInput", p.shadowProtect);
    setControlValue("skinRetouchFeatherInput", p.maskFeather);
    setControlValue("skinRetouchBrushSizeInput", state.brushSize);

    [
      ["skinRetouchStrengthValue", `${Math.round(p.strength)}%`],
      ["skinRetouchSmoothnessValue", `${Math.round(p.smoothness)}%`],
      ["skinRetouchBlemishValue", `${Math.round(p.blemishRemove)}%`],
      ["skinRetouchTextureValue", `${Math.round(p.textureKeep)}%`],
      ["skinRetouchEdgeProtectValue", `${Math.round(p.edgeProtect)}%`],
      ["skinRetouchToneEvenValue", `${Math.round(p.toneEvenness)}%`],
      ["skinRetouchRadiusValue", `${Math.round(p.radius)}px`],
      ["skinRetouchToleranceValue", `${Math.round(p.skinTolerance)}%`],
      ["skinRetouchHueShiftValue", `${p.skinHueShift > 0 ? "+" : ""}${Math.round(p.skinHueShift)}°`],
      ["skinRetouchShadowProtectValue", `${Math.round(p.shadowProtect)}%`],
      ["skinRetouchFeatherValue", `${Math.round(p.maskFeather)}px`],
      ["skinRetouchBrushSizeValue", `${Math.round(state.brushSize)}px`]
    ].forEach(([id, text]) => {
      const node = getById(id);
      if (node) node.textContent = text;
    });

    const preset = getSkinRetouchPresets().find((item) => item.id === p.preset) || getSkinRetouchPresets()[1];
    const cardBadge = getById("skinRetouchPresetBadge");
    if (cardBadge) cardBadge.textContent = preset.label;
    const modalBadge = getById("skinRetouchPresetBadgeModal");
    if (modalBadge) modalBadge.textContent = preset.label;

    document.querySelectorAll("[data-skin-retouch-preset]").forEach((btn) => {
      const active = btn.getAttribute("data-skin-retouch-preset") === p.preset;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    document.querySelectorAll("[data-skin-retouch-output]").forEach((btn) => {
      const active = btn.getAttribute("data-skin-retouch-output") === p.outputMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    document.querySelectorAll("[data-skin-retouch-tool]").forEach((btn) => {
      const active = btn.getAttribute("data-skin-retouch-tool") === state.tool;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    const brushRow = getById("skinRetouchBrushSizeRow");
    if (brushRow) brushRow.hidden = !(state.tool === "brushAdd" || state.tool === "brushSub");

    const viewport = getById("skinRetouchPreviewViewport");
    if (viewport) {
      viewport.dataset.tool = state.tool;
    }

    renderSampleChips();
    syncLoupeButton();
    if (modules.ui && typeof modules.ui.syncAllSliderFills === "function") {
      modules.ui.syncAllSliderFills(getById("skinRetouchModal"));
    }
  }

  function applyPreviewTransform() {
    const canvas = getById("skinRetouchResultCanvas");
    const zoomLabel = getById("skinRetouchZoomLabel");
    if (canvas) {
      canvas.style.transform = `translate3d(${state.view.x}px, ${state.view.y}px, 0) scale(${state.view.scale})`;
    }
    if (zoomLabel) {
      zoomLabel.textContent = `${Math.round(state.view.scale * 100)}%`;
    }
    syncSplitHandlePosition();
    updateBrushCursor();
  }

  function resetPreviewTransform() {
    state.view.scale = 1;
    state.view.x = 0;
    state.view.y = 0;
    applyPreviewTransform();
  }

  function zoomPreviewBy(factor, clientX = null, clientY = null) {
    const viewport = getById("skinRetouchPreviewViewport");
    const nextScale = clamp(state.view.scale * factor, 1, PREVIEW_MAX_SCALE, 1);
    if (viewport && clientX !== null && clientY !== null) {
      const rect = viewport.getBoundingClientRect();
      const cx = clientX - rect.left - rect.width / 2;
      const cy = clientY - rect.top - rect.height / 2;
      const ratio = nextScale / state.view.scale;
      state.view.x = cx - (cx - state.view.x) * ratio;
      state.view.y = cy - (cy - state.view.y) * ratio;
    }
    state.view.scale = nextScale;
    if (nextScale <= 1.01) {
      state.view.x = 0;
      state.view.y = 0;
    }
    applyPreviewTransform();
  }

  function getCanvasContentBox() {
    const canvas = getById("skinRetouchResultCanvas");
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const contentW = Math.max(1, Number(canvas.width) || 1);
    const contentH = Math.max(1, Number(canvas.height) || 1);
    const boxAspect = rect.width / rect.height;
    const contentAspect = contentW / contentH;
    let drawW = rect.width;
    let drawH = rect.height;
    let offsetX = 0;
    let offsetY = 0;
    if (contentAspect > boxAspect) {
      drawH = rect.width / contentAspect;
      offsetY = (rect.height - drawH) * 0.5;
    } else if (contentAspect < boxAspect) {
      drawW = rect.height * contentAspect;
      offsetX = (rect.width - drawW) * 0.5;
    }
    return {
      left: rect.left + offsetX,
      top: rect.top + offsetY,
      width: drawW,
      height: drawH,
      contentW,
      contentH
    };
  }

  function getCanvasNormalizedPoint(event) {
    const box = getCanvasContentBox();
    if (!box) return null;
    const nx = (event.clientX - box.left) / box.width;
    const ny = (event.clientY - box.top) / box.height;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
    return { nx, ny };
  }

  function syncSplitHandlePosition() {
    const handle = getById("skinRetouchSplitHandle");
    const viewport = getById("skinRetouchPreviewViewport");
    if (!handle || !viewport) return;
    const show = state.mode === "split" && Boolean(getActiveLastRender());
    handle.hidden = !show;
    if (!show) return;
    const box = getCanvasContentBox();
    const vpRect = viewport.getBoundingClientRect();
    if (!box || vpRect.width <= 0) return;
    const screenX = box.left + box.width * state.splitRatio;
    const clampedX = clamp(screenX - vpRect.left, 8, Math.max(8, vpRect.width - 8), vpRect.width / 2);
    handle.style.left = `${clampedX}px`;
  }

  function updateBrushCursor(clientX = state.lastPointerClientX, clientY = state.lastPointerClientY) {
    const ring = getById("skinRetouchBrushCursor");
    const viewport = getById("skinRetouchPreviewViewport");
    if (!ring || !viewport) return;
    const isBrush = state.tool === "brushAdd" || state.tool === "brushSub";
    if (!isBrush || clientX === null || clientY === null || !state.sourceImageData) {
      ring.hidden = true;
      return;
    }
    const vpRect = viewport.getBoundingClientRect();
    const box = getCanvasContentBox();
    if (!box || clientX < vpRect.left || clientX > vpRect.right || clientY < vpRect.top || clientY > vpRect.bottom) {
      ring.hidden = true;
      return;
    }
    const activeW = box.contentW;
    const activeH = box.contentH;
    const pxToScreen = box.width / Math.max(1, activeW);
    const radiusPx = Math.max(3, (state.brushSize / 100) * Math.max(activeW, activeH) * 0.12);
    const diameterScreen = Math.max(10, Math.round(radiusPx * 2 * pxToScreen));
    ring.hidden = false;
    ring.classList.toggle("is-erase", state.tool === "brushSub");
    ring.style.width = `${diameterScreen}px`;
    ring.style.height = `${diameterScreen}px`;
    ring.style.left = `${clientX - vpRect.left}px`;
    ring.style.top = `${clientY - vpRect.top}px`;
  }

  function paintAtNormalized(nx, ny, polarity) {
    if (!state.sourceImageData) return;
    let targetNx = nx;
    let targetNy = ny;
    let radiusScale = 1;
    if (state.loupe.active && state.loupe.cropBounds) {
      const region = state.captured.captureBounds;
      const orig = getCaptureSize(region);
      const bounds = state.loupe.cropBounds;
      const cropW = Math.max(1, bounds.right - bounds.left);
      const cropH = Math.max(1, bounds.bottom - bounds.top);
      targetNx = clamp((bounds.left - region.left + nx * cropW) / orig.width, 0, 1, 0.5);
      targetNy = clamp((bounds.top - region.top + ny * cropH) / orig.height, 0, 1, 0.5);
      radiusScale = clamp(Math.max(cropW, cropH) / Math.max(orig.width, orig.height), 0.15, 1, 0.4);
    }
    const w = state.sourceImageData.width;
    const h = state.sourceImageData.height;
    if (!state.paintMask || state.paintMask.length !== w * h) {
      state.paintMask = new Float32Array(w * h);
    }
    const cx = targetNx * w;
    const cy = targetNy * h;
    const radiusPx = Math.max(3, (state.brushSize / 100) * Math.max(w, h) * 0.12 * radiusScale);
    const r2 = radiusPx * radiusPx;
    const x0 = Math.max(0, Math.floor(cx - radiusPx));
    const x1 = Math.min(w - 1, Math.ceil(cx + radiusPx));
    const y0 = Math.max(0, Math.floor(cy - radiusPx));
    const y1 = Math.min(h - 1, Math.ceil(cy + radiusPx));

    for (let y = y0; y <= y1; y += 1) {
      const dy = y - cy;
      const row = y * w;
      for (let x = x0; x <= x1; x += 1) {
        const dx = x - cx;
        const distSq = dx * dx + dy * dy;
        if (distSq >= r2) continue;
        const falloff = 1 - Math.sqrt(distSq) / radiusPx;
        const strength = falloff * falloff * 0.85;
        const cur = state.paintMask[row + x];
        const target = polarity > 0 ? 1 : -1;
        state.paintMask[row + x] = cur + (target - cur) * strength;
      }
    }
    state.hasPaint = true;
    state.paintVersion += 1;
  }

  function drawPreviewCanvas() {
    const canvas = getById("skinRetouchResultCanvas");
    const activeSource = getActiveSourceImageData();
    const activeRender = getActiveLastRender();
    if (!canvas || !activeSource) {
      syncSplitHandlePosition();
      return;
    }
    const width = activeSource.width;
    const height = activeSource.height;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    canvas.classList.add("is-active");
    canvas.classList.remove("is-hidden-preview");
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (state.mode === "original" || !activeRender) {
      ctx.putImageData(activeSource, 0, 0);
      syncSplitHandlePosition();
      return;
    }

    if (state.mode === "skinMask" || state.mode === "edgeProtect") {
      const overlay = renderSkinRetouchOverlay(activeSource, activeRender, state.mode);
      ctx.putImageData(new ImageData(overlay.data, width, height), 0, 0);
      syncSplitHandlePosition();
      return;
    }

    if (state.mode === "split") {
      const midX = Math.max(1, Math.min(width - 1, Math.round(width * state.splitRatio)));
      const merged = new Uint8ClampedArray(activeRender.effect.data);
      const orig = activeSource.data;
      for (let y = 0; y < height; y += 1) {
        const row = y * width * 4;
        merged.set(orig.subarray(row, row + midX * 4), row);
      }
      ctx.putImageData(new ImageData(merged, width, height), 0, 0);
      syncSplitHandlePosition();
      return;
    }

    ctx.putImageData(new ImageData(activeRender.effect.data, width, height), 0, 0);
    syncSplitHandlePosition();
  }

  function setPreviewMode(nextMode) {
    const allowed = ["effect", "original", "split", "skinMask", "edgeProtect"];
    state.mode = allowed.includes(nextMode) ? nextMode : "effect";
    document.querySelectorAll("[data-skin-retouch-preview-mode]").forEach((btn) => {
      const active = btn.getAttribute("data-skin-retouch-preview-mode") === state.mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
    drawPreviewCanvas();
  }

  async function renderPreviewNow() {
    const activeSource = getActiveSourceImageData();
    if (!state.open || !activeSource || state.applying || state.capturing) return;
    if (state.previewBusy) {
      state.pendingPreview = true;
      return;
    }
    state.previewBusy = true;
    const jobId = ++state.renderJob;
    const params = readParams();
    state.params = params;
    const startedAt = performance.now();
    const isLoupe = state.loupe.active;
    const region = getCaptureSize();
    const options = {
      selectionMask: isLoupe ? state.loupe.selectionMask : state.selectionMask,
      faceRegions: getProjectedFaceRegions(activeSource.width, activeSource.height,
        isLoupe ? state.loupe.cropBounds : state.captured.captureBounds),
      paintMask: state.hasPaint && isLoupe
        ? extractPaintMaskForBounds(state.paintMask, state.sourceImageData.width, state.sourceImageData.height,
            state.loupe.cropBounds, activeSource.width, activeSource.height)
        : state.paintMask,
      paintVersion: state.paintVersion,
      referenceLongEdge: getRetouchReferenceEdge(),
      neural: getProjectedNeuralMaps(activeSource.width, activeSource.height,
        isLoupe ? state.loupe.cropBounds : state.captured.captureBounds),
      pixelScale: isLoupe ? 1 : Math.max(activeSource.width / region.width, activeSource.height / region.height)
    };

    try {
      let result;
      let usesWorker = workers.available;
      if (usesWorker) {
        try {
          result = await workers.preview(activeSource, params, options);
        } catch (error) {
          if (jobId !== state.renderJob) return;
          usesWorker = false;
          workers.disable();
          console.warn("[PixelRunner] Skin retouch worker unavailable", error);
        }
      }
      if (!result) {
        result = renderSkinRetouch(activeSource, params, {
          ...options, cache: isLoupe ? state.loupe.cache : state.previewCache
        });
      }
      if (jobId !== state.renderJob || !state.open || activeSource !== getActiveSourceImageData()) return;
      if (isLoupe) state.loupe.lastRender = result;
      else state.lastRender = result;
      drawPreviewCanvas();
      const elapsed = Math.round(performance.now() - startedAt);
      const backend = state.neuralEnabled ? "WebGL2 AI" : usesWorker ? "Worker" : "CPU";
      setBadge(isLoupe ? "1:1 细节" : "预览就绪", "success");
      setMeta(`${isLoupe ? "1:1 局部" : "选区预览"} ${result.width}×${result.height} · ${backend} · ${elapsed}ms`);
    } catch (error) {
      if (jobId === state.renderJob) {
        setBadge("预览失败", "error");
        setStatus(`智能磨皮预览计算失败：${error.message}`, "error");
      }
    } finally {
      state.previewBusy = false;
      syncOperationButtons();
      if (state.pendingPreview) {
        state.pendingPreview = false;
        schedulePreview(16);
      }
    }
  }

  async function toggleDetailLoupe() {
    if (!state.captured || state.loupe.loading || state.capturing || state.applying || state.neuralJob) return;
    if (state.loupe.active) {
      state.renderJob += 1;
      state.loupe.active = false;
      resetPreviewTransform();
      syncOperationButtons();
      void renderPreviewNow();
      return;
    }

    const region = state.captured.captureBounds;
    const size = getCaptureSize(region);
    if (state.sourceImageData.width === size.width && state.sourceImageData.height === size.height) return;

    const viewport = getById("skinRetouchPreviewViewport");
    const rect = viewport?.getBoundingClientRect();
    const center = rect && getCanvasNormalizedPoint({
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2
    });
    const width = Math.min(size.width, LOUPE_CROP_SIZE);
    const height = Math.min(size.height, LOUPE_CROP_SIZE);
    const left = clamp(Math.round(region.left + (center?.nx ?? 0.5) * size.width - width / 2), region.left, region.right - width);
    const top = clamp(Math.round(region.top + (center?.ny ?? 0.5) * size.height - height / 2), region.top, region.bottom - height);
    const cropBounds = { left, top, right: left + width, bottom: top + height };
    const previous = state.captured;

    state.loupe.loading = true;
    state.renderJob += 1;
    syncOperationButtons();
    setBadge("读取 1:1", "pending");
    try {
      const capture = await modules.runtime.callHost("photoshop.captureLicensedSkinRetouchSource", [{
        cropBounds, expectedDocumentId: previous.documentId, expectedSelectionBounds: previous.selectionBounds
      }], { timeoutMs: 60000 });
      if (!state.open || previous !== state.captured) return;
      const { source, selectionMask } = decodeCapture(capture);
      Object.assign(state.loupe, {
        active: true, cropBounds, sourceImageData: source, selectionMask, lastRender: null,
        cache: createSkinRetouchCache()
      });
      resetPreviewTransform();
      drawPreviewCanvas();
      void renderPreviewNow();
    } catch (error) {
      if (!state.open || previous !== state.captured) return;
      setBadge("读取失败", "error");
      setStatus(`读取 1:1 局部失败：${error.message}`, "error");
    } finally {
      state.loupe.loading = false;
      syncOperationButtons();
    }
  }

  function schedulePreview(delay = PREVIEW_DEBOUNCE_MS) {
    clearTimeout(state.previewTimer);
    state.previewTimer = setTimeout(() => {
      state.previewTimer = 0;
      void renderPreviewNow();
    }, delay);
  }

  function stopNeuralRetouch() {
    state.neuralJob?.abort();
    state.neuralJob = null;
    clearTimeout(state.neuralWatch);
  }

  async function isPhotoshopCaptureCurrent(capture) {
    const current = await modules.runtime.callHost("photoshop.getActiveDocumentInfo", [], { timeoutMs: 5000 });
    return Number(current.documentId) === Number(capture.documentId)
      && current.width === capture.document.width && current.height === capture.document.height
      && ["left", "top", "right", "bottom"].every((key) => current.selectionBounds?.[key] === capture.selectionBounds[key]);
  }

  async function isPhotoshopSelectionCurrent(capture, selection) {
    if (!await isPhotoshopCaptureCurrent(capture)) return false;
    const latest = await modules.runtime.callHost("photoshop.captureLicensedSkinRetouchPreview", [{
      maxDimension: PREVIEW_CAPTURE_MAX_DIMENSION, maxPixels: 720000, cropBounds: capture.captureBounds,
      expectedDocumentId: capture.documentId, expectedSelectionBounds: capture.selectionBounds, selectionOnly: true
    }], { timeoutMs: 15000 });
    const mask = decodeBytes(latest?.selectionBase64 || "");
    return latest?.ok && latest.documentId === capture.documentId && mask.length === selection.length
      && !mask.some((value, i) => Math.abs(value - selection[i] * 255) > 0.5);
  }

  function invalidateNeuralCapture(capture) {
    if (!state.open || state.captured !== capture) return;
    stopNeuralRetouch();
    state.renderJob += 1;
    workers.close(-1);
    state.captured = state.sourceImageData = state.selectionMask = state.lastRender = null;
    state.neuralMaps = state.neuralCrop = null;
    state.neuralEnabled = false;
    state.previewCache = createSkinRetouchCache();
    clearLoupeState();
    const preview = getById("skinRetouchInlinePreview");
    if (preview) preview.hidden = true;
    const message = t("aiCaptureChanged", "Photoshop 文档或选区已变化，请重新读取选区。");
    setBadge(message, "warn");
    setStatus(message, "warn");
    syncOperationButtons();
  }

  function watchNeuralCapture(capture) {
    clearTimeout(state.neuralWatch);
    const poll = async () => {
      if (state.captured !== capture || (!state.neuralJob && !state.neuralMaps)) return;
      if (!state.capturing && !state.applying && !state.loupe.loading) {
        const current = await isPhotoshopCaptureCurrent(capture).catch(() => null);
        if (state.captured !== capture) return;
        if (current === false) {
          invalidateNeuralCapture(capture);
          return;
        }
      }
      state.neuralWatch = setTimeout(poll, 1200);
    };
    state.neuralWatch = setTimeout(poll, 1200);
  }

  function getPartialRepairMessage(maps) {
    if (!maps || maps.repairs.length === maps.repairCount) return "";
    return t("aiRepairPartial", "已修补 {done}/{count} 处。其余候选沿用常规去瑕。")
      .replace("{done}", maps.repairs.length).replace("{count}", maps.repairCount);
  }

  async function readNativeRepairCrop(capture, source, patch) {
    const frame = capture.captureBounds;
    const sx = (frame.right - frame.left) / source.width;
    const sy = (frame.bottom - frame.top) / source.height;
    const left = frame.left + patch.left * sx;
    const top = frame.top + patch.top * sy;
    const width = patch.edge * sx;
    const height = patch.edge * sy;
    const cropBounds = {
      left: Math.max(frame.left, Math.floor(left) - 1),
      top: Math.max(frame.top, Math.floor(top) - 1),
      right: Math.min(frame.right, Math.ceil(left + width) + 1),
      bottom: Math.min(frame.bottom, Math.ceil(top + height) + 1)
    };
    let native;
    try {
      native = await modules.runtime.callHost("photoshop.captureLicensedSkinRetouchSource", [{
        expectedDocumentId: capture.documentId, expectedSelectionBounds: capture.selectionBounds, cropBounds
      }], { timeoutMs: 15000 });
    } catch (error) {
      if (await isPhotoshopCaptureCurrent(capture).catch(() => null) === false) error.staleCapture = true;
      throw error;
    }
    if (!native?.ok || native.document?.width !== capture.document.width || native.document?.height !== capture.document.height) {
      throw Object.assign(new Error("Photoshop document or selection changed"), { staleCapture: true });
    }
    if (!Object.keys(cropBounds).every((key) => native.captureBounds?.[key] === cropBounds[key])) {
      throw new Error("Photoshop returned an unexpected inpainting crop");
    }
    return { source: decodeCapture(native).source, crop: { left: left - cropBounds.left, top: top - cropBounds.top, width, height } };
  }

  async function toggleNeuralRetouch() {
    if (!state.open || !state.captured || state.neuralJob || state.capturing || state.applying || state.loupe.loading) return;
    if (state.neuralMaps) {
      state.neuralEnabled = !state.neuralEnabled;
    } else {
      if (!state.neuralCrop) {
        setStatus(t("aiNeedsFace", "AI 精修需要识别到一张完整的脸。请用矩形选框圈住整张脸，再读取选区。"), "warn");
        return;
      }
      const capture = state.captured;
      const source = state.sourceImageData;
      const selection = state.selectionMask;
      const controller = new AbortController();
      const isCurrent = () => state.open && state.captured === capture && !controller.signal.aborted;
      state.neuralJob = controller;
      watchNeuralCapture(capture);
      syncOperationButtons();
      setBadge(t("aiAnalyzing", "AI 正在分析脸部"), "pending");
      setStatus(t("aiAnalyzing", "AI 正在分析脸部"));
      try {
        const maps = await analyzeNeuralSkinRetouch(source, state.neuralCrop, isCurrent, {
          signal: controller.signal, selectionMask: selection, faceRegions: state.faceRegions,
          readRepairSource: (patch) => readNativeRepairCrop(capture, source, patch)
        });
        if (!maps || !isCurrent()) return;
        if (!await isPhotoshopSelectionCurrent(capture, selection)) {
          invalidateNeuralCapture(capture);
          return;
        }
        if (!isCurrent()) return;
        state.neuralMaps = maps;
        state.neuralEnabled = true;
      } catch (error) {
        if (!isCurrent()) return;
        if (error.staleCapture) {
          invalidateNeuralCapture(capture);
          return;
        }
        console.warn("[PixelRunner] Skin retouch AI unavailable", error);
        setBadge(t("aiFallback", "常规磨皮"));
        setStatus(t("aiUnavailable", "此环境无法运行 AI 精修，当前预览使用常规磨皮。"), "warn");
        return;
      } finally {
        if (state.neuralJob === controller) {
          state.neuralJob = null;
          syncOperationButtons();
        }
      }
    }
    state.renderJob += 1;
    state.lastRender = null;
    state.loupe.lastRender = null;
    const done = state.neuralMaps?.repairs.length ?? 0;
    const partial = getPartialRepairMessage(state.neuralMaps);
    if (!state.neuralEnabled) setStatus(t("aiFallback", "常规磨皮"));
    else if (partial) setStatus(partial, "warn");
    else if (done) {
      setStatus(t("aiRepairReady", "已生成 {done} 处局部修补。用「祛痘去斑」调整修补量。").replace("{done}", done));
    } else {
      setStatus(t("aiRepairNone", "AI 匀肤已启用。当前选区没有符合条件的局部修补候选。"));
    }
    syncOperationButtons();
    schedulePreview(0);
  }

  async function recapture() {
    if (!modules.runtime.isPluginRuntime() || state.capturing || state.applying || state.loupe.loading) return;
    if (modules.license && !modules.license.requireFeature("skinRetouch")) return;
    const captureJob = ++state.captureJob;
    const isCurrent = () => state.open && state.captureJob === captureJob;
    state.capturing = true;
    stopNeuralRetouch();
    state.renderJob += 1;
    workers.close(-1);
    state.captured = state.sourceImageData = state.selectionMask = state.lastRender = null;
    state.faceRegions = [];
    state.faceLongEdge = null;
    state.neuralCrop = state.neuralMaps = null;
    state.neuralEnabled = false;
    state.previewCache = createSkinRetouchCache();
    state.paintMask = null;
    state.paintVersion += 1;
    state.hasPaint = false;
    clearLoupeState();
    const inlinePreview = getById("skinRetouchInlinePreview");
    if (inlinePreview) inlinePreview.hidden = true;
    syncControls();
    syncOperationButtons();
    setBadge(t("readingSelection", "正在读取选区"), "pending");
    setStatus(t("readingSelection", "正在读取选区"), "info");
    try {
      const captured = await modules.runtime.callHost("photoshop.captureLicensedSkinRetouchPreview", [{
        maxDimension: PREVIEW_CAPTURE_MAX_DIMENSION, maxPixels: 720000, selectionPadding: SELECTION_PADDING
      }], { timeoutMs: 60000 });
      if (!isCurrent()) return;
      if (captured?.needsSelection) {
        setBadge(t("waitingSelection", "等待选区"), "warn");
        setStatus(t("hint", "在 Photoshop 框住整张脸，或用套索圈出要修的局部，然后点击「读取选区」。"), "warn");
        return;
      }
      const { source, selectionMask } = decodeCapture(captured);
      state.captured = captured;
      state.sourceImageData = source;
      state.selectionMask = selectionMask;
      if (inlinePreview) inlinePreview.hidden = false;
      resetPreviewTransform();
      drawPreviewCanvas();
      const faces = await detectSkinRetouchFaces(source);
      if (!isCurrent() || state.captured !== captured) return;
      state.faceRegions = faces.flatMap(({ regions }) => regions);
      const face = getSelectedRetouchFace(faces, selectionMask, source.width, source.height);
      if (face) {
        const region = getCaptureSize();
        const previewScale = Math.max(source.width / region.width, source.height / region.height);
        state.faceLongEdge = Math.max(face.box.width, face.box.height) / previewScale;
        if (Math.min(face.box.width, face.box.height) / previewScale >= 100) {
          state.neuralCrop = getNeuralCrop(source, face.box);
        }
      }
      setStatus(t("selectionReady", "已读取选区。可检查磨皮范围，或对整张脸启用 AI 精修。"), "success");
      schedulePreview(0);
    } catch (error) {
      if (!isCurrent()) return;
      setBadge("读取失败", "error");
      setStatus(`读取 Photoshop 选区失败：${error.message}`, "error");
    } finally {
      if (state.captureJob === captureJob) {
        state.capturing = false;
        syncOperationButtons();
      }
    }
  }

  async function captureSelectionAtNativeSize(preview) {
    const bounds = preview.captureBounds;
    const { width, height } = getCaptureSize(bounds);
    const rowsPerCapture = Math.min(height, Math.max(1, Math.floor(TRANSFER_PIXEL_LIMIT / width)));
    const source = rowsPerCapture < height ? new ImageData(width, height) : null;
    const selectionMask = source ? new Float32Array(width * height) : null;
    for (let y = 0; y < height; y += rowsPerCapture) {
      const rows = Math.min(rowsPerCapture, height - y);
      const capture = await modules.runtime.callHost("photoshop.captureLicensedSkinRetouchSource", [{
        expectedDocumentId: preview.documentId,
        expectedSelectionBounds: preview.selectionBounds,
        cropBounds: { ...bounds, top: bounds.top + y, bottom: bounds.top + y + rows }
      }], { timeoutMs: 180000 });
      if (capture.document.width !== preview.document.width || capture.document.height !== preview.document.height) {
        throw new Error("Photoshop 文档尺寸已变化，请重新读取选区");
      }
      const strip = decodeCapture(capture);
      if (strip.source.width !== width || strip.source.height !== rows) {
        throw new Error("Photoshop 返回的原始选区尺寸不完整");
      }
      if (!source) return strip;
      source.data.set(strip.source.data, y * width * 4);
      selectionMask.set(strip.selectionMask, y * width);
    }
    return { source, selectionMask };
  }

  async function placeSelectionPixels(result, preview, params) {
    const { width, height } = result;
    const layered = params.outputMode === "layered";
    const primary = (layered ? result.lowLayer : result.retouchedUnmasked).data;
    const high = result.highLayer?.data;
    const preset = getSkinRetouchPresets().find((item) => item.id === params.preset);
    const target = {
      targetDocumentId: preview.documentId,
      targetBounds: preview.captureBounds,
      layerName: `像素起子 智能磨皮 - ${preset?.label || "自定义"}`
    };
    const method = layered ? "photoshop.placeLicensedSkinRetouchGroup" : "photoshop.placeLicensedSkinRetouchResult";
    const timeout = { timeoutMs: 180000 };
    const encodeStrip = (start, end) => ({
      pixelBase64: encodeBytes(primary.subarray(start * 4, end * 4)),
      highPixelBase64: high ? encodeBytes(high.subarray(start * 4, end * 4)) : "",
      maskBase64: encodeBytes(result.maskBytes.subarray(start, end))
    });
    if (width * height <= TRANSFER_PIXEL_LIMIT) {
      return modules.runtime.callHost(method, [{ ...target, ...encodeStrip(0, width * height) }], timeout);
    }
    const stage = "photoshop.stageLicensedSkinRetouchPixels";
    const transferId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const rows = Math.max(1, Math.floor(TRANSFER_PIXEL_LIMIT / width));
    try {
      for (let top = 0; top < height; top += rows) {
        await modules.runtime.callHost(stage, [{
          transferId, width, height, layered, top,
          ...encodeStrip(top * width, Math.min(top + rows, height) * width)
        }], timeout);
      }
      return await modules.runtime.callHost(method, [{ ...target, transferId }], timeout);
    } catch (error) {
      await modules.runtime.callHost(stage, [{ transferId, cancel: true }], { timeoutMs: 5000 }).catch(() => {});
      throw error;
    }
  }

  async function apply() {
    if (state.applying || state.capturing || state.loupe.loading || state.neuralJob || !getActiveLastRender()) return;
    if (!modules.runtime.isPluginRuntime()) return;
    if (modules.license && !modules.license.requireFeature("skinRetouch")) return;
    const params = readParams();
    const preview = state.captured;
    const paintMask = state.hasPaint ? state.paintMask.slice() : null;
    const previewW = state.sourceImageData.width;
    const previewH = state.sourceImageData.height;
    state.applying = true;
    state.renderJob += 1;
    workers.close(-1);
    syncOperationButtons();
    setBadge("正在读取", "pending");
    setStatus("正在读取选区的原始像素…", "info");
    try {
      if (state.neuralEnabled && !await isPhotoshopSelectionCurrent(preview, state.selectionMask)) {
        invalidateNeuralCapture(preview);
        return;
      }
      const { source, selectionMask } = await captureSelectionAtNativeSize(preview);
      const { width, height } = source;
      const renderOptions = {
        selectionMask,
        faceRegions: getProjectedFaceRegions(width, height),
        neural: getProjectedNeuralMaps(width, height),
        paintMask: resamplePaintMask(paintMask, previewW, previewH, width, height),
        referenceLongEdge: getRetouchReferenceEdge(),
        nativeMask: true,
        onProgress: ({ percent }) => {
          setBadge(`渲染 ${percent}%`, "pending");
          setStatus(`正在处理选区原始像素 · ${percent}%`, "info");
        }
      };
      let result;
      if (workers.available) {
        try {
          result = await renderSkinRetouchTiledAsync(source, params, {
            ...renderOptions,
            concurrency: Math.max(1, (global.navigator?.hardwareConcurrency || 2) - 1),
            renderTile: workers.tile
          });
        } catch (error) {
          workers.disable();
          console.warn("[PixelRunner] Skin retouch workers failed; retrying on CPU", error);
        }
      }
      if (!result) result = await renderSkinRetouchTiledAsync(source, params, renderOptions);
      workers.dispose();
      if (!result.maskBytes.some((value) => value > 0)) {
        throw new Error(t("noSkin", "选区内没有检测到可磨皮的肤色。可用肤色吸管或画笔补选。"));
      }

      const layered = params.outputMode === "layered";
      setBadge("正在回贴", "pending");
      setStatus("正在创建 Photoshop 图层与选区蒙版…", "info");
      const response = await placeSelectionPixels(result, preview, params);
      if (!response?.placed) throw new Error("Photoshop 未确认磨皮图层已生成");
      const selected = getCaptureSize(preview.selectionBounds);
      setBadge("已应用", "success");
      const placementStatus = layered ? "已生成高低频图层组与蒙版。" : "已生成磨皮图层与蒙版。";
      const partial = state.neuralEnabled ? getPartialRepairMessage(state.neuralMaps) : "";
      setStatus(partial ? `${placementStatus} ${partial}` : placementStatus, partial ? "warn" : "success");
      setMeta(`已按 ${selected.width}×${selected.height} 选区原始分辨率输出。`);
      modules.ui?.logToWorkspace?.(`智能磨皮已应用 · ${selected.width}×${selected.height} 选区。`, "success");
    } catch (error) {
      setBadge("应用失败", "error");
      setStatus(`智能磨皮应用失败：${error.message}`, "error");
    } finally {
      workers.dispose();
      state.applying = false;
      syncOperationButtons();
    }
  }

  function applyPreset(presetId) {
    const preset = getSkinRetouchPresets().find((item) => item.id === presetId) || getSkinRetouchPresets()[1];
    state.params = normalizeSkinRetouchParams({
      ...state.params,
      ...preset.params,
      preset: preset.id
    });
    syncControls();
    schedulePreview(24);
  }

  function resetAll() {
    state.params = normalizeSkinRetouchParams({
      ...SKIN_RETOUCH_DEFAULTS,
      outputMode: state.params.outputMode
    });
    state.paintMask = null;
    state.paintVersion += 1;
    state.hasPaint = false;
    state.tool = "pan";
    updateBrushCursor(null, null);
    syncControls();
    schedulePreview(16);
    setStatus("已重置所有智能磨皮参数与肤色采样。", "info");
  }

  function clearSamplesAndPaint() {
    state.params = normalizeSkinRetouchParams({
      ...state.params,
      includeSamples: [],
      excludeSamples: []
    });
    state.paintMask = null;
    state.paintVersion += 1;
    state.hasPaint = false;
    syncControls();
    schedulePreview(16);
    setStatus("已清除手动采样色与画笔修补，恢复默认肤色范围。", "info");
  }

  async function openModal() {
    if (modules.license && !modules.license.requireFeature("skinRetouch")) return;
    state.open = true;
    modules.workspace.setModalOpen("skinRetouchModal", true);
    syncControls();
    if (!modules.runtime.isPluginRuntime()) {
      setStatus("浏览器预览模式下可查看界面，不会捕获或写回 Photoshop。", "warn");
      return;
    }
    await recapture();
  }

  function closeModal() {
    if (state.applying) return;
    state.open = false;
    state.captureJob += 1;
    state.capturing = false;
    stopNeuralRetouch();
    state.renderJob += 1;
    clearTimeout(state.previewTimer);
    workers.dispose();
    state.isDraggingSplit = false;
    state.previewCache = createSkinRetouchCache();
    clearLoupeState();
    updateBrushCursor(null, null);
    if (state.spaceComparePreviousMode) {
      setPreviewMode(state.spaceComparePreviousMode);
      state.spaceComparePreviousMode = null;
    }
    state.captured = state.sourceImageData = state.selectionMask = state.lastRender = null;
    state.faceRegions = [];
    state.faceLongEdge = null;
    state.neuralCrop = state.neuralMaps = null;
    state.neuralEnabled = false;
    state.paintMask = null;
    state.hasPaint = false;
    modules.workspace.setModalOpen("skinRetouchModal", false);
  }

  function bindActions() {
    if (state.bound) return;
    state.bound = true;

    const openBtn = getById("btnOpenSkinRetouchPanel");
    if (openBtn) openBtn.addEventListener("click", () => void openModal());
    ["skinRetouchModalClose", "skinRetouchBackdrop", "btnSkinRetouchCancel"].forEach((id) => {
      const node = getById(id);
      if (node) node.addEventListener("click", closeModal);
    });
    const closeIfOpen = () => {
      if (state.open) closeModal();
    };
    getById("nativeClose")?.addEventListener("click", closeIfOpen);
    global.addEventListener("pagehide", closeIfOpen);
    const recaptureBtn = getById("btnSkinRetouchRecapture");
    if (recaptureBtn) recaptureBtn.addEventListener("click", () => void recapture());
    const neuralBtn = getById("btnSkinRetouchAi");
    if (neuralBtn) neuralBtn.addEventListener("click", () => void toggleNeuralRetouch());
    const resetBtn = getById("btnSkinRetouchReset");
    if (resetBtn) resetBtn.addEventListener("click", resetAll);
    const clearMaskBtn = getById("btnSkinRetouchClearMask");
    if (clearMaskBtn) clearMaskBtn.addEventListener("click", clearSamplesAndPaint);
    const loupeBtn = getById("btnSkinRetouchLoupe");
    if (loupeBtn) {
      loupeBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
      loupeBtn.addEventListener("click", () => void toggleDetailLoupe());
    }
    const applyBtn = getById("btnSkinRetouchApply");
    if (applyBtn) applyBtn.addEventListener("click", () => void apply());

    document.querySelectorAll("[data-skin-retouch-preset]").forEach((btn) => {
      btn.addEventListener("click", () => applyPreset(btn.getAttribute("data-skin-retouch-preset")));
    });
    document.querySelectorAll("[data-skin-retouch-preview-mode]").forEach((btn) => {
      btn.addEventListener("click", () => setPreviewMode(btn.getAttribute("data-skin-retouch-preview-mode")));
    });
    document.querySelectorAll("[data-skin-retouch-output]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.params.outputMode = btn.getAttribute("data-skin-retouch-output") === "layered" ? "layered" : "single";
        syncControls();
      });
    });
    document.querySelectorAll("[data-skin-retouch-tool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextTool = String(btn.getAttribute("data-skin-retouch-tool") || "pan");
        state.tool = ["pan", "sampleAdd", "sampleSub", "brushAdd", "brushSub"].includes(nextTool) ? nextTool : "pan";
        // Automatically switch to skinMask overlay when entering sampling/brushing from pure original
        if (state.tool !== "pan" && state.mode === "original") {
          setPreviewMode("skinMask");
        }
        syncControls();
      });
    });
    document.querySelectorAll("[data-skin-retouch-zoom]").forEach((btn) => {
      btn.addEventListener("pointerdown", (e) => e.stopPropagation());
      btn.addEventListener("click", () => {
        const op = btn.getAttribute("data-skin-retouch-zoom");
        if (op === "in") zoomPreviewBy(1.35);
        else if (op === "out") zoomPreviewBy(1 / 1.35);
        else resetPreviewTransform();
      });
    });

    const sampleList = getById("skinRetouchSampleList");
    if (sampleList) {
      sampleList.addEventListener("click", (event) => {
        const btn = event.target && event.target.closest("[data-skin-remove-sample]");
        if (!btn) return;
        const [kind, idxStr] = String(btn.getAttribute("data-skin-remove-sample") || "").split(":");
        const idx = Number(idxStr);
        if (!Number.isInteger(idx) || idx < 0) return;
        if (kind === "include") state.params.includeSamples.splice(idx, 1);
        else if (kind === "exclude") state.params.excludeSamples.splice(idx, 1);
        syncControls();
        schedulePreview(16);
      });
    }

    const fastSliderIds = [
      "skinRetouchStrengthInput",
      "skinRetouchBlemishInput",
      "skinRetouchTextureInput"
    ];
    const standardSliderIds = [
      "skinRetouchSmoothnessInput",
      "skinRetouchToleranceInput"
    ];
    fastSliderIds.forEach((id) => {
      const input = getById(id);
      if (!input) return;
      input.addEventListener("input", () => {
        state.params = readParams();
        syncControls();
        schedulePreview(FAST_SLIDER_DEBOUNCE_MS);
      });
    });
    standardSliderIds.forEach((id) => {
      const input = getById(id);
      if (!input) return;
      input.addEventListener("input", () => {
        state.params = readParams();
        syncControls();
        schedulePreview(PREVIEW_DEBOUNCE_MS);
      });
    });

    const brushSizeInput = getById("skinRetouchBrushSizeInput");
    if (brushSizeInput) {
      brushSizeInput.addEventListener("input", () => {
        state.brushSize = clamp(brushSizeInput.value, 8, 100, 36);
        syncControls();
        updateBrushCursor();
      });
    }

    // Draggable split-screen comparison curtain
    const splitHandle = getById("skinRetouchSplitHandle");
    if (splitHandle) {
      splitHandle.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        state.isDraggingSplit = true;
        splitHandle.classList.add("is-dragging");
        try { splitHandle.setPointerCapture(event.pointerId); } catch (_) {}
      });
      splitHandle.addEventListener("pointermove", (event) => {
        if (!state.isDraggingSplit) return;
        const box = getCanvasContentBox();
        if (!box || box.width <= 0) return;
        state.splitRatio = clamp((event.clientX - box.left) / box.width, 0.04, 0.96, 0.5);
        drawPreviewCanvas();
      });
      const endSplitDrag = () => {
        if (!state.isDraggingSplit) return;
        state.isDraggingSplit = false;
        splitHandle.classList.remove("is-dragging");
      };
      splitHandle.addEventListener("pointerup", endSplitDrag);
      splitHandle.addEventListener("pointercancel", endSplitDrag);
    }

    // Viewport pan / zoom / double-click / eyedropper / brush interaction
    const viewport = getById("skinRetouchPreviewViewport");
    if (viewport) {
      viewport.addEventListener("wheel", (event) => {
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.18 : 1 / 1.18;
        zoomPreviewBy(factor, event.clientX, event.clientY);
      }, { passive: false });

      viewport.addEventListener("dblclick", (event) => {
        if (event.target && (event.target.closest(".studio-hud-pill") || event.target.closest(".skin-retouch-split-handle"))) return;
        if (state.tool !== "pan") return;
        if (state.view.scale > 1.05) {
          resetPreviewTransform();
        } else {
          zoomPreviewBy(2.5, event.clientX, event.clientY);
        }
      });

      viewport.addEventListener("pointerdown", (event) => {
        if (event.target && (event.target.closest(".studio-hud-pill") || event.target.closest(".skin-retouch-split-handle"))) return;
        if (event.button !== 0) return;

        if (state.tool === "sampleAdd" || state.tool === "sampleSub") {
          const pt = getCanvasNormalizedPoint(event);
          const activeSource = getActiveSourceImageData();
          if (!pt || !activeSource) return;
          const sampled = sampleAverageRgbAtNormalized(activeSource, pt.nx, pt.ny, 2);
          if (state.tool === "sampleAdd") {
            state.params.includeSamples = [...state.params.includeSamples, sampled].slice(-12);
            setStatus(`已加选肤色采样 RGB(${sampled.r}, ${sampled.g}, ${sampled.b})。`, "info");
          } else {
            state.params.excludeSamples = [...state.params.excludeSamples, sampled].slice(-12);
            setStatus(`已排除杂色采样 RGB(${sampled.r}, ${sampled.g}, ${sampled.b})。`, "info");
          }
          state.params = normalizeSkinRetouchParams(state.params);
          syncControls();
          schedulePreview(12);
          return;
        }

        if (state.tool === "brushAdd" || state.tool === "brushSub") {
          state.view.isDragging = true;
          const pt = getCanvasNormalizedPoint(event);
          if (pt) {
            paintAtNormalized(pt.nx, pt.ny, state.tool === "brushAdd" ? 1 : -1);
            syncControls();
            schedulePreview(24);
          }
          try { viewport.setPointerCapture(event.pointerId); } catch (_) {}
          return;
        }

        if (state.view.scale <= 1.01) return;
        state.view.isDragging = true;
        state.view.startX = event.clientX;
        state.view.startY = event.clientY;
        state.view.startPanX = state.view.x;
        state.view.startPanY = state.view.y;
        try { viewport.setPointerCapture(event.pointerId); } catch (_) {}
      });

      viewport.addEventListener("pointermove", (event) => {
        state.lastPointerClientX = event.clientX;
        state.lastPointerClientY = event.clientY;
        updateBrushCursor(event.clientX, event.clientY);
        if (!state.view.isDragging) return;
        if (state.tool === "brushAdd" || state.tool === "brushSub") {
          const pt = getCanvasNormalizedPoint(event);
          if (pt) {
            paintAtNormalized(pt.nx, pt.ny, state.tool === "brushAdd" ? 1 : -1);
            schedulePreview(30);
          }
          return;
        }
        state.view.x = state.view.startPanX + (event.clientX - state.view.startX);
        state.view.y = state.view.startPanY + (event.clientY - state.view.startY);
        applyPreviewTransform();
      });

      viewport.addEventListener("pointerleave", () => {
        state.lastPointerClientX = null;
        state.lastPointerClientY = null;
        updateBrushCursor(null, null);
      });

      const endDrag = () => {
        state.view.isDragging = false;
      };
      viewport.addEventListener("pointerup", endDrag);
      viewport.addEventListener("pointercancel", endDrag);
    }

    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("keydown", (event) => {
        if (!state.open) return;
        if (modules.ui && typeof modules.ui.isEditableTarget === "function" && modules.ui.isEditableTarget(event.target)) return;
        if (event.key === "Escape") {
          event.preventDefault();
          closeModal();
          return;
        }
        if (event.code === "Space" && !event.repeat && getActiveLastRender()) {
          event.preventDefault();
          if (!state.spaceComparePreviousMode) {
            state.spaceComparePreviousMode = state.mode;
            setPreviewMode("original");
          }
          return;
        }
        if (!event.ctrlKey && !event.metaKey && !event.altKey) {
          if (event.key === "0") {
            event.preventDefault();
            resetPreviewTransform();
            return;
          }
          if (event.key === "l" || event.key === "L") {
            event.preventDefault();
            void toggleDetailLoupe();
            return;
          }
          if (event.key === "[" && (state.tool === "brushAdd" || state.tool === "brushSub")) {
            event.preventDefault();
            state.brushSize = clamp(state.brushSize - 6, 8, 100, 36);
            syncControls();
            updateBrushCursor();
            return;
          }
          if (event.key === "]" && (state.tool === "brushAdd" || state.tool === "brushSub")) {
            event.preventDefault();
            state.brushSize = clamp(state.brushSize + 6, 8, 100, 36);
            syncControls();
            updateBrushCursor();
            return;
          }
          const modeByKey = { "1": "effect", "2": "split", "3": "skinMask", "4": "edgeProtect", "5": "original" };
          if (modeByKey[event.key]) {
            event.preventDefault();
            setPreviewMode(modeByKey[event.key]);
          }
        }
      });
      document.addEventListener("keyup", (event) => {
        if (event.code === "Space" && state.spaceComparePreviousMode) {
          const prev = state.spaceComparePreviousMode;
          state.spaceComparePreviousMode = null;
          setPreviewMode(prev);
        }
      });
    }

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("blur", () => {
        if (state.spaceComparePreviousMode) {
          const prev = state.spaceComparePreviousMode;
          state.spaceComparePreviousMode = null;
          setPreviewMode(prev);
        }
      });
    }

    syncControls();
  }

  modules.skinRetouch = {
    bindActions,
    openModal,
    closeModal,
    recapture,
    apply
  };
})(window);
