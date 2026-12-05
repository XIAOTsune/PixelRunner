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

(function initSkinRetouchModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const PREVIEW_CAPTURE_MAX_DIMENSION = 1280;
  const LOUPE_CROP_SIZE = 1024;
  const APPLY_TILE_SIZE = 1024;
  const APPLY_MASK_MAX_DIM = 1800;
  const APPLY_JPEG_QUALITY = 0.96;
  const PREVIEW_MAX_SCALE = 16;
  const PREVIEW_DEBOUNCE_MS = 45;
  const FAST_SLIDER_DEBOUNCE_MS = 16;

  const state = {
    bound: false,
    open: false,
    spaceComparePreviousMode: null,
    captured: null,
    sourceImage: null,
    sourceImageData: null,
    previewCache: createSkinRetouchCache(),
    loupe: {
      active: false,
      loading: false,
      cropBounds: null,
      sourceImageData: null,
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

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("无法读取 Photoshop 预览图像"));
      image.src = dataUrl;
    });
  }

  function imageToImageData(image) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, image.naturalWidth || image.width || 1);
    canvas.height = Math.max(1, image.naturalHeight || image.height || 1);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("当前环境不支持 Canvas 预览");
    try {
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return context.getImageData(0, 0, canvas.width, canvas.height);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  function rgbaLikeToDataUrl(rgbaLike, mimeType = "image/png", quality = APPLY_JPEG_QUALITY) {
    const canvas = document.createElement("canvas");
    canvas.width = rgbaLike.width;
    canvas.height = rgbaLike.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前环境不支持 Canvas 输出");
    const pixelData = rgbaLike.data instanceof Uint8ClampedArray
      ? rgbaLike.data
      : new Uint8ClampedArray(rgbaLike.data);
    const imgData = new ImageData(pixelData, rgbaLike.width, rgbaLike.height);
    try {
      context.putImageData(imgData, 0, 0);
      return mimeType === "image/jpeg"
        ? canvas.toDataURL("image/jpeg", quality)
        : canvas.toDataURL("image/png");
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  function resamplePaintMask(paintMask, srcW, srcH, dstW, dstH) {
    if (!paintMask || !state.hasPaint) return null;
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

  function getOriginalDimensions() {
    const fallbackW = Number(state.sourceImageData && state.sourceImageData.width) || 1;
    const fallbackH = Number(state.sourceImageData && state.sourceImageData.height) || 1;
    const docInfo = state.captured && state.captured.document && typeof state.captured.document === "object"
      ? state.captured.document
      : {};
    return {
      width: Math.max(1, Number(docInfo.width) || Number(state.captured && state.captured.originalWidth) || fallbackW),
      height: Math.max(1, Number(docInfo.height) || Number(state.captured && state.captured.originalHeight) || fallbackH)
    };
  }

  function getActiveSourceImageData() {
    return state.loupe.active && state.loupe.sourceImageData
      ? state.loupe.sourceImageData
      : state.sourceImageData;
  }

  function getActiveLastRender() {
    return state.loupe.active ? state.loupe.lastRender : state.lastRender;
  }

  function extractPaintMaskForBounds(paintMask, srcW, srcH, cropBounds, origW, origH, dstW, dstH) {
    if (!paintMask || !state.hasPaint || !cropBounds) return null;
    const out = new Float32Array(dstW * dstH);
    const cropW = Math.max(1, cropBounds.right - cropBounds.left);
    const cropH = Math.max(1, cropBounds.bottom - cropBounds.top);
    const maxSrcX = Math.max(0, srcW - 1);
    const maxSrcY = Math.max(0, srcH - 1);
    for (let y = 0; y < dstH; y += 1) {
      const ny = (cropBounds.top + ((y + 0.5) / dstH) * cropH) / Math.max(1, origH);
      const sy = clamp(ny * maxSrcY, 0, maxSrcY, 0);
      const y0 = Math.floor(sy);
      const y1 = Math.min(maxSrcY, y0 + 1);
      const wy = sy - y0;
      const row0 = y0 * srcW;
      const row1 = y1 * srcW;
      const dstRow = y * dstW;
      for (let x = 0; x < dstW; x += 1) {
        const nx = (cropBounds.left + ((x + 0.5) / dstW) * cropW) / Math.max(1, origW);
        const sx = clamp(nx * maxSrcX, 0, maxSrcX, 0);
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
    state.loupe.lastRender = null;
    state.loupe.cache = createSkinRetouchCache();
  }

  function syncLoupeButton() {
    const btn = getById("btnSkinRetouchLoupe");
    if (!btn) return;
    const orig = getOriginalDimensions();
    const alreadyNative = Math.max(orig.width, orig.height) <= PREVIEW_CAPTURE_MAX_DIMENSION + 2;
    const t = modules.i18n && typeof modules.i18n.t === "function" ? modules.i18n.t : null;
    const label100 = (t && t("tools.skinRetouch.loupe100")) || "1:1 细节";
    const labelFull = (t && t("tools.skinRetouch.loupeFull")) || "返回全图";
    btn.disabled = !state.sourceImageData || state.loupe.loading || alreadyNative;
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

  function getFullBounds(captured, width, height) {
    const docInfo = captured && captured.document && typeof captured.document === "object"
      ? captured.document
      : {};
    return {
      left: 0,
      top: 0,
      right: Math.max(1, Number(docInfo.width) || Number(captured && captured.originalWidth) || Number(width) || 1),
      bottom: Math.max(1, Number(docInfo.height) || Number(captured && captured.originalHeight) || Number(height) || 1)
    };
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
      const orig = getOriginalDimensions();
      const bounds = state.loupe.cropBounds;
      const cropW = Math.max(1, bounds.right - bounds.left);
      const cropH = Math.max(1, bounds.bottom - bounds.top);
      targetNx = clamp((bounds.left + nx * cropW) / orig.width, 0, 1, 0.5);
      targetNy = clamp((bounds.top + ny * cropH) / orig.height, 0, 1, 0.5);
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

  function renderPreviewNow() {
    const activeSource = getActiveSourceImageData();
    if (!activeSource) return;
    if (state.previewBusy) {
      state.pendingPreview = true;
      return;
    }
    state.previewBusy = true;
    const jobId = ++state.renderJob;
    const params = readParams();
    state.params = params;
    const startedAt = performance.now();
    const isLoupe = Boolean(state.loupe.active && state.loupe.sourceImageData && state.loupe.cropBounds);
    const orig = getOriginalDimensions();

    try {
      const activePaintMask = state.hasPaint && state.paintMask
        ? isLoupe
          ? extractPaintMaskForBounds(
              state.paintMask,
              state.sourceImageData.width,
              state.sourceImageData.height,
              state.loupe.cropBounds,
              orig.width,
              orig.height,
              activeSource.width,
              activeSource.height
            )
          : state.paintMask
        : null;
      const result = renderSkinRetouch(activeSource, params, {
        paintMask: activePaintMask,
        paintVersion: state.paintVersion,
        cache: isLoupe ? state.loupe.cache : state.previewCache,
        referenceLongEdge: isLoupe ? Math.max(orig.width, orig.height) : undefined,
        originX: isLoupe && state.loupe.cropBounds ? state.loupe.cropBounds.left : 0,
        originY: isLoupe && state.loupe.cropBounds ? state.loupe.cropBounds.top : 0,
        includeLayers: false
      });
      if (jobId === state.renderJob) {
        if (isLoupe) state.loupe.lastRender = result;
        else state.lastRender = result;
        drawPreviewCanvas();
        const elapsed = Math.round(performance.now() - startedAt);
        setBadge(isLoupe ? "1:1 真实细节" : "预览就绪", "success");
        if (isLoupe) {
          const b = state.loupe.cropBounds;
          setMeta(`1:1 细节 ${result.width}×${result.height}（坐标 ${b.left},${b.top} · 原图 ${orig.width}×${orig.height}）· 耗时 ${elapsed}ms · 空格对比 / L 返回全图`);
        } else {
          setMeta(`预览 ${result.width}×${result.height}（原图 ${orig.width}×${orig.height}）· 耗时 ${elapsed}ms · 双击放大 / 空格对比 / L 1:1细节`);
        }
        const applyBtn = getById("btnSkinRetouchApply");
        if (applyBtn) applyBtn.disabled = false;
      }
    } catch (error) {
      setBadge("预览失败", "error");
      setStatus(`智能磨皮预览计算失败：${error.message}`, "error");
    } finally {
      state.previewBusy = false;
      if (state.pendingPreview) {
        state.pendingPreview = false;
        schedulePreview(16);
      }
    }
  }

  async function toggleDetailLoupe() {
    if (!state.captured || !state.sourceImageData || state.loupe.loading) return;
    if (state.loupe.active) {
      state.loupe.active = false;
      resetPreviewTransform();
      syncLoupeButton();
      renderPreviewNow();
      setStatus("已返回全图快速预览。可放大定位目标区域后再次点击「1:1 细节」查看原图像素。", "info");
      return;
    }

    if (!modules.runtime.isPluginRuntime()) {
      setStatus("浏览器预览模式下无法抓取 Photoshop 原图局部。", "warn");
      return;
    }
    if (modules.license && !modules.license.requireFeature("skinRetouch")) return;

    const orig = getOriginalDimensions();
    if (Math.max(orig.width, orig.height) <= PREVIEW_CAPTURE_MAX_DIMENSION + 2) {
      setStatus("当前图像本身已处于 1:1 原始分辨率预览。", "info");
      return;
    }

    // Center the 1:1 native crop around whatever point is currently at the center of the preview viewport
    let centerNx = 0.5;
    let centerNy = 0.5;
    const viewport = getById("skinRetouchPreviewViewport");
    if (viewport) {
      const rect = viewport.getBoundingClientRect();
      const pt = getCanvasNormalizedPoint({
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2
      });
      if (pt) {
        centerNx = pt.nx;
        centerNy = pt.ny;
      }
    }

    const cropW = Math.min(orig.width, LOUPE_CROP_SIZE);
    const cropH = Math.min(orig.height, LOUPE_CROP_SIZE);
    const left = Math.max(0, Math.min(orig.width - cropW, Math.round(centerNx * orig.width - cropW / 2)));
    const top = Math.max(0, Math.min(orig.height - cropH, Math.round(centerNy * orig.height - cropH / 2)));
    const cropBounds = { left, top, right: left + cropW, bottom: top + cropH };

    state.loupe.loading = true;
    syncLoupeButton();
    setBadge("抓取 1:1", "pending");
    setStatus(`正在抓取当前视角中心的 1:1 真实像素局部（${cropW}×${cropH}）...`, "info");
    try {
      const loupeCaptured = await modules.runtime.callHost("photoshop.captureLicensedSkinRetouchPreview", [{
        cropBounds,
        maxDimension: Math.max(LOUPE_CROP_SIZE, 1200),
        quality: 95,
        ignoreSelection: true,
        captureFullDocument: true,
        expectedDocumentId: Number(state.captured && state.captured.documentId) || 0
      }], { timeoutMs: 60000 });
      if (!loupeCaptured || !String(loupeCaptured.dataUrl || "").trim()) {
        throw new Error("Photoshop 未返回 1:1 细节局部图像");
      }
      const loupeImg = await loadImage(loupeCaptured.dataUrl);
      const loupeData = imageToImageData(loupeImg);
      state.loupe.cropBounds = cropBounds;
      state.loupe.sourceImageData = loupeData;
      state.loupe.lastRender = null;
      state.loupe.cache = createSkinRetouchCache();
      state.loupe.active = true;
      resetPreviewTransform();
      renderPreviewNow();
      setStatus("已进入 1:1 真实像素细节视图（滑杆半径与最终全分辨率输出完全一致）。再点一次可返回全图。", "success");
    } catch (error) {
      setBadge("抓取失败", "error");
      setStatus(`抓取 1:1 细节失败：${error.message}`, "error");
    } finally {
      state.loupe.loading = false;
      syncLoupeButton();
    }
  }

  function schedulePreview(delay = PREVIEW_DEBOUNCE_MS) {
    if (state.previewTimer) {
      clearTimeout(state.previewTimer);
      state.previewTimer = 0;
    }
    state.previewTimer = setTimeout(() => {
      state.previewTimer = 0;
      renderPreviewNow();
    }, delay);
  }

  async function recapture() {
    if (!modules.runtime.isPluginRuntime()) {
      setStatus("浏览器预览模式下可查看界面，不会捕获或写回 Photoshop。", "warn");
      return;
    }
    if (modules.license && !modules.license.requireFeature("skinRetouch")) return;
    const inlinePreview = getById("skinRetouchInlinePreview");
    const applyBtn = getById("btnSkinRetouchApply");
    if (applyBtn) applyBtn.disabled = true;
    setBadge("正在捕获", "pending");
    setStatus("正在从 Photoshop 捕获当前画面（自动忽略顶层观察层）...", "info");
    try {
      const captured = await modules.runtime.callHost("photoshop.captureLicensedSkinRetouchPreview", [{
        maxDimension: PREVIEW_CAPTURE_MAX_DIMENSION,
        quality: 92,
        ignoreSelection: true,
        captureFullDocument: true
      }], { timeoutMs: 60000 });
      if (!captured || !String(captured.dataUrl || "").trim()) {
        throw new Error("Photoshop 未返回预览图像");
      }
      const image = await loadImage(captured.dataUrl);
      const imageData = imageToImageData(image);
      state.captured = captured;
      state.sourceImage = image;
      state.sourceImageData = imageData;
      state.previewCache = createSkinRetouchCache();
      clearLoupeState();
      state.paintMask = null;
      state.paintVersion += 1;
      state.hasPaint = false;
      state.lastRender = null;
      if (inlinePreview) inlinePreview.hidden = false;
      resetPreviewTransform();
      syncControls();
      renderPreviewNow();
      setStatus("已捕获当前画布。可先放大到面部后点「1:1 细节」看真实毛孔，或切「肤色范围」微调蒙版。", "success");
    } catch (error) {
      setBadge("捕获失败", "error");
      setStatus(`捕获当前图像失败：${error.message}`, "error");
    }
  }

  async function captureFullResolution() {
    const captured = await modules.runtime.callHost("photoshop.captureLicensedSkinRetouchSource", [{
      fullResolution: true,
      quality: 96,
      ignoreSelection: true,
      captureFullDocument: true,
      expectedDocumentId: Number(state.captured && state.captured.documentId) || 0
    }], { timeoutMs: 180000 });
    if (!captured || !String(captured.dataUrl || "").trim()) {
      throw new Error("Photoshop 未返回原始尺寸图像");
    }
    const expected = getFullBounds(state.captured);
    const actual = getFullBounds(captured);
    if (expected.right !== actual.right || expected.bottom !== actual.bottom) {
      throw new Error("Photoshop 文档尺寸已变化，请重新捕获后再应用");
    }
    return captured;
  }

  async function apply() {
    if (!state.captured || !state.sourceImageData) {
      setStatus("请先捕获图像并生成预览。", "warn");
      return;
    }
    if (!modules.runtime.isPluginRuntime()) {
      setStatus("浏览器预览模式下不会写回 Photoshop。", "warn");
      return;
    }
    if (modules.license && !modules.license.requireFeature("skinRetouch")) return;
    const applyBtn = getById("btnSkinRetouchApply");
    if (applyBtn) applyBtn.disabled = true;
    setBadge("正在应用", "pending");
    setStatus("正在读取原始尺寸图像并执行全分辨率三频保边磨皮...", "info");
    try {
      let fullCapture = await captureFullResolution();
      const targetDocId = fullCapture.documentId;
      const bounds = getFullBounds(fullCapture, fullCapture.width, fullCapture.height);
      let fullImage = await loadImage(fullCapture.dataUrl);
      // Release large base64 strings immediately after decode to keep WebView2 heap low
      fullCapture = null;
      let fullSource = imageToImageData(fullImage);
      fullImage = null;

      const fullW = fullSource.width;
      const fullH = fullSource.height;
      const params = readParams();
      let fullPaintMask = resamplePaintMask(
        state.paintMask,
        state.sourceImageData.width,
        state.sourceImageData.height,
        fullW,
        fullH
      );

      setBadge("渲染 0%", "pending");
      setStatus("正在按原始分辨率分块渲染磨皮：0%...", "info");
      const fullResult = await renderSkinRetouchTiledAsync(fullSource, params, {
        paintMask: fullPaintMask,
        outputMode: params.outputMode,
        tileSize: APPLY_TILE_SIZE,
        maskMaxDim: APPLY_MASK_MAX_DIM,
        onProgress: ({ percent }) => {
          setBadge(`渲染 ${percent}%`, "pending");
          setStatus(`正在按原始分辨率分块渲染磨皮：${percent}%...`, "info");
        }
      });
      fullSource = null;
      fullPaintMask = null;

      const preset = getSkinRetouchPresets().find((item) => item.id === params.preset) || { label: "自定义" };
      setBadge("正在回贴", "pending");
      setStatus("正在回贴到 Photoshop 并生成可编辑肤色图层蒙版...", "info");
      const placementMaskDataUrl = rgbaLikeToDataUrl(fullResult.placementMask, "image/png");
      fullResult.placementMask = null;

      let response = null;
      if (params.outputMode === "layered") {
        const lowDataUrl = rgbaLikeToDataUrl(fullResult.lowLayer, "image/jpeg", APPLY_JPEG_QUALITY);
        fullResult.lowLayer = null;
        const highDataUrl = rgbaLikeToDataUrl(fullResult.highLayer, "image/jpeg", APPLY_JPEG_QUALITY);
        fullResult.highLayer = null;
        response = await modules.runtime.callHost("photoshop.placeLicensedSkinRetouchGroup", [{
          lowDataUrl,
          highDataUrl,
          placementMaskDataUrl,
          targetDocumentId: targetDocId,
          sourceDocumentId: targetDocId,
          targetBounds: bounds,
          groupName: `像素起子 智能磨皮 - ${preset.label}`,
          lowLayerName: "智能磨皮 - 低频平滑",
          highLayerName: "智能磨皮 - 高频质感"
        }], { timeoutMs: 180000 });
      } else {
        const dataUrl = rgbaLikeToDataUrl(fullResult.retouchedUnmasked, "image/jpeg", APPLY_JPEG_QUALITY);
        fullResult.retouchedUnmasked = null;
        response = await modules.runtime.callHost("photoshop.placeLicensedSkinRetouchResult", [{
          dataUrl,
          placementMaskDataUrl,
          targetDocumentId: targetDocId,
          sourceDocumentId: targetDocId,
          targetBounds: bounds,
          fitMode: "stretch",
          preserveCanvasBounds: true,
          anchorTransparentCanvas: false,
          preferTransformBounds: false,
          applyMask: true,
          opacity: 100,
          blendMode: "normal",
          layerName: `像素起子 智能磨皮 - ${preset.label}`
        }], { timeoutMs: 180000 });
      }

      const modeText = params.outputMode === "layered" ? "高低频分层组 + 统一肤色蒙版" : "无损结果层 + 肤色蒙版";
      setBadge("已应用", "success");
      setStatus(response && response.message ? response.message : `已输出智能磨皮（${modeText}）。`, "success");
      setMeta(`已按 ${fullW}×${fullH} 全分辨率生成 ${modeText}。`);
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(`智能磨皮已应用：${preset.label}（${modeText} · ${fullW}×${fullH}）。`, "success");
      }
    } catch (error) {
      setBadge("应用失败", "error");
      setStatus(`智能磨皮应用失败：${error.message}`, "error");
    } finally {
      if (applyBtn) applyBtn.disabled = false;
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
    state.open = false;
    state.isDraggingSplit = false;
    state.previewCache = createSkinRetouchCache();
    clearLoupeState();
    updateBrushCursor(null, null);
    if (state.spaceComparePreviousMode) {
      setPreviewMode(state.spaceComparePreviousMode);
      state.spaceComparePreviousMode = null;
    }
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
    const recaptureBtn = getById("btnSkinRetouchRecapture");
    if (recaptureBtn) recaptureBtn.addEventListener("click", () => void recapture());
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
