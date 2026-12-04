import {
  SKIN_RETOUCH_DEFAULTS,
  buildPlacementMaskImageData,
  getSkinRetouchPresets,
  normalizeSkinRetouchParams,
  renderSkinRetouch,
  renderSkinRetouchOverlay,
  sampleAverageRgbAtNormalized
} from "./skin-retouch/renderer.js";

(function initSkinRetouchModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const PREVIEW_CAPTURE_MAX_DIMENSION = 1800;
  const PREVIEW_MAX_SCALE = 16;
  const PREVIEW_DEBOUNCE_MS = 75;

  const state = {
    bound: false,
    open: false,
    spaceComparePreviousMode: null,
    captured: null,
    sourceImage: null,
    sourceImageData: null,
    params: normalizeSkinRetouchParams(SKIN_RETOUCH_DEFAULTS),
    previewTimer: 0,
    previewBusy: false,
    pendingPreview: false,
    renderJob: 0,
    lastRender: null,
    mode: "effect", // "effect" | "original" | "split" | "skinMask" | "edgeProtect"
    tool: "pan", // "pan" | "sampleAdd" | "sampleSub" | "brushAdd" | "brushSub"
    brushSize: 36,
    paintMask: null, // Float32Array in [-1, 1] at preview resolution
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
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  }

  function rgbaLikeToDataUrl(rgbaLike) {
    const canvas = document.createElement("canvas");
    canvas.width = rgbaLike.width;
    canvas.height = rgbaLike.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前环境不支持 Canvas 输出");
    const imgData = new ImageData(new Uint8ClampedArray(rgbaLike.data), rgbaLike.width, rgbaLike.height);
    context.putImageData(imgData, 0, 0);
    return canvas.toDataURL("image/png");
  }

  function resamplePaintMask(paintMask, srcW, srcH, dstW, dstH) {
    if (!paintMask || !state.hasPaint) return null;
    if (srcW === dstW && srcH === dstH) return new Float32Array(paintMask);
    // Encode [-1, 1] into RGBA canvas (0..255 centered at 128) for fast hardware bilinear scaling
    const srcCanvas = document.createElement("canvas");
    srcCanvas.width = srcW;
    srcCanvas.height = srcH;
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

    const dstCanvas = document.createElement("canvas");
    dstCanvas.width = dstW;
    dstCanvas.height = dstH;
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
    return normalizeSkinRetouchParams({
      preset: state.params.preset,
      strength: val("skinRetouchStrengthInput", state.params.strength),
      smoothness: val("skinRetouchSmoothnessInput", state.params.smoothness),
      blemishRemove: val("skinRetouchBlemishInput", state.params.blemishRemove),
      textureKeep: val("skinRetouchTextureInput", state.params.textureKeep),
      edgeProtect: val("skinRetouchEdgeProtectInput", state.params.edgeProtect),
      toneEvenness: val("skinRetouchToneEvenInput", state.params.toneEvenness),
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

  function getCanvasNormalizedPoint(event) {
    const canvas = getById("skinRetouchResultCanvas");
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = (event.clientX - rect.left) / rect.width;
    const ny = (event.clientY - rect.top) / rect.height;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
    return { nx, ny };
  }

  function paintAtNormalized(nx, ny, polarity) {
    if (!state.sourceImageData) return;
    const w = state.sourceImageData.width;
    const h = state.sourceImageData.height;
    if (!state.paintMask || state.paintMask.length !== w * h) {
      state.paintMask = new Float32Array(w * h);
    }
    const cx = nx * w;
    const cy = ny * h;
    const radiusPx = Math.max(4, (state.brushSize / 100) * Math.max(w, h) * 0.12);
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
  }

  function drawPreviewCanvas() {
    const canvas = getById("skinRetouchResultCanvas");
    if (!canvas || !state.sourceImageData) return;
    const width = state.sourceImageData.width;
    const height = state.sourceImageData.height;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (state.mode === "original" || !state.lastRender) {
      ctx.putImageData(state.sourceImageData, 0, 0);
      return;
    }

    if (state.mode === "skinMask" || state.mode === "edgeProtect") {
      const overlay = renderSkinRetouchOverlay(state.sourceImageData, state.lastRender, state.mode);
      ctx.putImageData(new ImageData(overlay.data, width, height), 0, 0);
      return;
    }

    if (state.mode === "split") {
      const midX = Math.floor(width / 2);
      const merged = new Uint8ClampedArray(state.lastRender.effect.data);
      const orig = state.sourceImageData.data;
      for (let y = 0; y < height; y += 1) {
        const row = y * width * 4;
        merged.set(orig.subarray(row, row + midX * 4), row);
        // 2px subtle split divider line
        const divIdx = row + midX * 4;
        merged[divIdx] = 255;
        merged[divIdx + 1] = 255;
        merged[divIdx + 2] = 255;
        merged[divIdx + 3] = 220;
      }
      ctx.putImageData(new ImageData(merged, width, height), 0, 0);
      return;
    }

    ctx.putImageData(new ImageData(state.lastRender.effect.data, width, height), 0, 0);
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
    if (!state.sourceImageData) return;
    if (state.previewBusy) {
      state.pendingPreview = true;
      return;
    }
    state.previewBusy = true;
    const jobId = ++state.renderJob;
    const params = readParams();
    state.params = params;
    const startedAt = performance.now();

    try {
      const result = renderSkinRetouch(state.sourceImageData, params, {
        paintMask: state.hasPaint ? state.paintMask : null,
        includeLayers: false
      });
      if (jobId === state.renderJob) {
        state.lastRender = result;
        drawPreviewCanvas();
        const elapsed = Math.round(performance.now() - startedAt);
        const origW = Number(state.captured && state.captured.originalWidth) || result.width;
        const origH = Number(state.captured && state.captured.originalHeight) || result.height;
        setBadge("预览就绪", "success");
        setMeta(`预览 ${result.width}×${result.height}（原图 ${origW}×${origH}）· 耗时 ${elapsed}ms · 滚轮缩放 / 空格对比原图`);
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
      state.paintMask = null;
      state.hasPaint = false;
      state.lastRender = null;
      if (inlinePreview) inlinePreview.hidden = false;
      resetPreviewTransform();
      syncControls();
      renderPreviewNow();
      setStatus("已捕获当前画布。可切换「肤色范围」检查磨皮区域，再用吸管微调肤色与杂色。", "success");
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
      const fullCapture = await captureFullResolution();
      const fullImage = await loadImage(fullCapture.dataUrl);
      const fullSource = imageToImageData(fullImage);
      const params = readParams();
      const fullPaintMask = resamplePaintMask(
        state.paintMask,
        state.sourceImageData.width,
        state.sourceImageData.height,
        fullSource.width,
        fullSource.height
      );

      setStatus("正在按原始分辨率渲染磨皮与肤色蒙版...", "info");
      const fullResult = renderSkinRetouch(fullSource, params, {
        paintMask: fullPaintMask,
        includeLayers: true
      });
      const bounds = getFullBounds(fullCapture, fullResult.width, fullResult.height);
      const maskImageData = buildPlacementMaskImageData(fullResult.effectiveMask, fullResult.width, fullResult.height);
      const placementMaskDataUrl = rgbaLikeToDataUrl(maskImageData);
      const preset = getSkinRetouchPresets().find((item) => item.id === params.preset) || { label: "自定义" };

      setStatus("正在回贴到 Photoshop 并生成可编辑肤色图层蒙版...", "info");
      let response = null;
      if (params.outputMode === "layered") {
        const lowDataUrl = rgbaLikeToDataUrl(fullResult.lowLayer);
        const highDataUrl = rgbaLikeToDataUrl(fullResult.highLayer);
        response = await modules.runtime.callHost("photoshop.placeLicensedSkinRetouchGroup", [{
          lowDataUrl,
          highDataUrl,
          placementMaskDataUrl,
          targetDocumentId: fullCapture.documentId,
          sourceDocumentId: fullCapture.documentId,
          targetBounds: bounds,
          groupName: `像素起子 智能磨皮 - ${preset.label}`,
          lowLayerName: "智能磨皮 - 低频平滑",
          highLayerName: "智能磨皮 - 高频质感"
        }], { timeoutMs: 180000 });
      } else {
        const dataUrl = rgbaLikeToDataUrl(fullResult.retouchedUnmasked);
        response = await modules.runtime.callHost("photoshop.placeLicensedSkinRetouchResult", [{
          dataUrl,
          placementMaskDataUrl,
          targetDocumentId: fullCapture.documentId,
          sourceDocumentId: fullCapture.documentId,
          targetBounds: bounds,
          fitMode: "stretch",
          preserveCanvasBounds: true,
          anchorTransparentCanvas: true,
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
      setMeta(`已按 ${fullResult.width}×${fullResult.height} 全分辨率生成 ${modeText}。`);
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(`智能磨皮已应用：${preset.label}（${modeText} · ${fullResult.width}×${fullResult.height}）。`, "success");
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
    state.hasPaint = false;
    state.tool = "pan";
    syncControls();
    schedulePreview(24);
    setStatus("已重置所有智能磨皮参数与肤色采样。", "info");
  }

  function clearSamplesAndPaint() {
    state.params = normalizeSkinRetouchParams({
      ...state.params,
      includeSamples: [],
      excludeSamples: []
    });
    state.paintMask = null;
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

    const sliderIds = [
      "skinRetouchStrengthInput",
      "skinRetouchSmoothnessInput",
      "skinRetouchBlemishInput",
      "skinRetouchTextureInput",
      "skinRetouchEdgeProtectInput",
      "skinRetouchToneEvenInput",
      "skinRetouchRadiusInput",
      "skinRetouchToleranceInput",
      "skinRetouchHueShiftInput",
      "skinRetouchShadowProtectInput",
      "skinRetouchFeatherInput"
    ];
    sliderIds.forEach((id) => {
      const input = getById(id);
      if (!input) return;
      input.addEventListener("input", () => {
        state.params = readParams();
        syncControls();
        schedulePreview();
      });
    });

    const brushSizeInput = getById("skinRetouchBrushSizeInput");
    if (brushSizeInput) {
      brushSizeInput.addEventListener("input", () => {
        state.brushSize = clamp(brushSizeInput.value, 8, 100, 36);
        syncControls();
      });
    }

    // Viewport pan / zoom / eyedropper / brush interaction
    const viewport = getById("skinRetouchPreviewViewport");
    if (viewport) {
      viewport.addEventListener("wheel", (event) => {
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.18 : 1 / 1.18;
        zoomPreviewBy(factor, event.clientX, event.clientY);
      }, { passive: false });

      viewport.addEventListener("pointerdown", (event) => {
        if (event.target && event.target.closest(".studio-hud-pill")) return;
        if (event.button !== 0) return;

        if (state.tool === "sampleAdd" || state.tool === "sampleSub") {
          const pt = getCanvasNormalizedPoint(event);
          if (!pt || !state.sourceImageData) return;
          const sampled = sampleAverageRgbAtNormalized(state.sourceImageData, pt.nx, pt.ny, 2);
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
        if (event.code === "Space" && !event.repeat && state.lastRender) {
          event.preventDefault();
          if (!state.spaceComparePreviousMode) {
            state.spaceComparePreviousMode = state.mode;
            setPreviewMode("original");
          }
          return;
        }
        if (event.key === "0" && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          resetPreviewTransform();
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
