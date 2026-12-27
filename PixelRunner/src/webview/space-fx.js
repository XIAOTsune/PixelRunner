import { stageBlobForPlacement } from "./placement-transfer.js";
import { createRenderWorker } from "./render-worker.js";
import { clamp, lerp, renderWarp, sampleBilinear, sampleFieldBilinear } from "./space-warp.js";

let warpWorker;
export function setSpaceWarpWorker(script) {
  warpWorker = createRenderWorker(script);
}

async function drawWarp(source, canvas, params, { field, effect }) {
  const options = { field: { data: field.data, width: field.width, height: field.height }, effect, detail: params.detail };
  const pixels = await warpWorker?.run(source.imageData, options, null, false)
    ?? await renderWarp(source.imageData, options, () => new Promise(resolve => setTimeout(resolve, 0)));
  canvas.width = source.width;
  canvas.height = source.height;
  canvas.getContext("2d").putImageData(new ImageData(pixels, source.width, source.height), 0, 0);
}

(function initSpaceFxModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const PREVIEW_MAX_DIMENSION = 1000;
  const PREVIEW_CAPTURE_MAX_DIMENSION = 2200;
  const PREVIEW_DEBOUNCE_MS = 90;
  const DISPLACEMENT_FIELD_MAX_DIMENSION = 420;
  const SPACE_FX_ASSET_BASE = "assets/space-fx/generated/";

  const PRESETS = {
    heat: {
      label: "热浪",
      intensity: 48,
      range: 62,
      feather: 54,
      angle: 90,
      detail: 58,
      glow: 12,
      glowColor: 28,
      glowColorEnabled: true,
      glowColorHex: "#ffd27a",
      brush: 42
    },
    airflow: {
      label: "气流",
      intensity: 34,
      range: 78,
      feather: 76,
      angle: 0,
      detail: 48,
      glow: 38,
      glowColor: 64,
      glowColorEnabled: true,
      glowColorHex: "#9fdcff",
      brush: 78
    },
    slash: {
      label: "刀光",
      intensity: 56,
      range: 72,
      feather: 38,
      angle: -24,
      detail: 54,
      glow: 56,
      glowColor: 64,
      glowColorEnabled: true,
      glowColorHex: "#7ddfff",
      core: 92,
      halo: 64,
      brush: 34
    }
  };

  const state = {
    captured: null,
    sourceImage: null,
    preset: "heat",
    savedParams: {},
    params: { effect: "heat", ...PRESETS.heat },
    previewTimer: 0,
    previewBusy: false,
    pendingPreview: false,
    lastRender: null,
    centerX: 0.5,
    centerY: 0.5,
    pathPoints: [],
    pathVersion: 0,
    pathCache: null,
    drawMode: false,
    isDrawing: false,
    activePointerId: null,
    hasContent: false,
    open: false,
    compareOriginal: false,
    smokeAsset: {
      status: "idle",
      promise: null,
      image: null,
      meta: null
    },
    view: {
      scale: 1,
      x: 0,
      y: 0
    }
  };

  function getById(id) {
    return modules.runtime.getById(id);
  }

  function smoothstep(edge0, edge1, value) {
    const x = clamp((value - edge0) / Math.max(0.00001, edge1 - edge0), 0, 1, 0);
    return x * x * (3 - 2 * x);
  }

  function hexToRgb(hex, fallback = [255, 210, 135]) {
    const value = String(hex || "").trim();
    const match = value.match(/^#?([0-9a-f]{6})$/i);
    if (!match) return fallback.slice();
    const intValue = parseInt(match[1], 16);
    return [
      (intValue >> 16) & 255,
      (intValue >> 8) & 255,
      intValue & 255
    ];
  }

  function getGlowColor(params, fallback) {
    const amount = params && params.glowColorEnabled !== false
      ? clamp(params.glowColor, 0, 100, 0) / 100
      : 0;
    const picked = hexToRgb(params && params.glowColorHex, fallback);
    return [
      lerp(fallback[0], picked[0], amount),
      lerp(fallback[1], picked[1], amount),
      lerp(fallback[2], picked[2], amount)
    ];
  }

  function displacementStrength(intensity, base, slope) {
    // Ramp the old minimum down to zero without changing the presets above 10%.
    return base * Math.min(1, intensity / 0.1) + intensity * slope;
  }

  function getAirflowVeil(progress, signedNorm, texture, detail) {
    const longWave = Math.sin(progress * (8 + detail * 10) + texture * 1.15);
    const strandWave = Math.sin(progress * (18 + detail * 18) + signedNorm * (2.1 + detail * 2.6) + texture * 1.35);
    const softStrand = Math.pow(Math.max(0, 0.5 + strandWave * 0.5), 2.7);
    return {
      drift: longWave * 0.58 + strandWave * 0.22 + texture * 0.2,
      strand: softStrand
    };
  }

  function hash2(x, y) {
    const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return value - Math.floor(value);
  }

  function valueNoise(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = hash2(xi, yi);
    const b = hash2(xi + 1, yi);
    const c = hash2(xi, yi + 1);
    const d = hash2(xi + 1, yi + 1);
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  }

  function fbm(x, y) {
    let sum = 0;
    let amp = 0.52;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < 4; i += 1) {
      sum += valueNoise(x * freq, y * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2.08;
    }
    return norm > 0 ? sum / norm : 0;
  }

  function setStatus(message, type = "info") {
    modules.runtime.setSummaryStatus(getById("spaceFxHint"), message, type);
  }

  function setMeta(message) {
    const meta = getById("spaceFxPreviewMeta");
    if (meta) meta.textContent = String(message || "");
  }

  function getPresetLabel(effect) {
    return (PRESETS[effect] && PRESETS[effect].label) || PRESETS.heat.label;
  }

  function setLocalizedText(node, key, fallback) {
    if (!node) return;
    node.dataset.i18n = key;
    node.textContent = modules.i18n?.t(key, undefined, fallback) || fallback;
  }

  function updateBadges() {
    const effect = state.params.effect;
    for (const id of ["spaceFxPresetBadge", "spaceFxTypeBadge"]) {
      setLocalizedText(getById(id), `tools.spaceFx.presets.${effect}`, getPresetLabel(effect));
    }
    setLocalizedText(getById("spaceFxStateBadge"), state.captured ? "tools.glow.livePreview" : "tools.preview.waitingCapture",
      state.captured ? "实时预览" : "等待捕获");
    const intensityBadge = getById("spaceFxIntensityBadge");
    const glowBadge = getById("spaceFxGlowBadge");
    if (intensityBadge) intensityBadge.textContent = `强度 ${state.params.intensity}%`;
    if (glowBadge) glowBadge.textContent = `光效 ${state.params.glow}%`;
  }

  const sliders = ["intensity", "range", "feather", "angle", "detail", "brush", "glow", "glowColor", "core", "halo"]
    .map(key => ({ key, prefix: `spaceFx${key[0].toUpperCase()}${key.slice(1)}` }));
  const sharedLabels = {
    range: ["range", "影响范围"], feather: ["feather", "边缘柔和"], brush: ["brush", "画笔粗细"], glow: ["glow", "光效强度"]
  };
  const effectLabels = {
    heat: { intensity: ["heatForce", "热浪折射"], detail: ["heatDetail", "波纹密度"] },
    airflow: {
      intensity: ["airForce", "气流推力"], detail: ["airDetail", "涡流细节"],
      feather: ["airFeather", "消散"], brush: ["airBrush", "气流宽度"]
    },
    slash: {
      intensity: ["slashForce", "切割折射"], range: ["slashLength", "刀光长度"], feather: ["slashTaper", "两端收尖"],
      detail: ["slashDetail", "锋利度"], brush: ["slashBrush", "刀身宽度"], glow: ["slashGlow", "光效总强度"]
    }
  };

  function syncControls() {
    const effect = state.params.effect;
    const presetDefaults = PRESETS[effect];
    const slash = effect === "slash";
    const path = hasActivePath();
    if (slash) {
      setLocalizedText(getById("spaceFxHeroNote"), "tools.spaceFx.slashNote", "点击定位刀光，或手绘一笔决定长度与方向。外晕和亮芯会分别写入滤色图层。");
    } else {
      setLocalizedText(getById("spaceFxHeroNote"), "tools.spaceFx.heroNote", "点击定位中心，或手绘路径控制走向。");
    }
    document.querySelectorAll("[data-space-fx-slash]").forEach(node => { node.hidden = !slash; });
    sliders.forEach(({ key, prefix }) => {
      const input = getById(`${prefix}Input`);
      if (!input || presetDefaults[key] == null) return;
      const field = input.closest("label");
      const label = effectLabels[effect][key] || sharedLabels[key];
      if (label) setLocalizedText(field.querySelector(".field-label"), `tools.spaceFx.${label[0]}`, label[1]);
      const pathControlled = path && (key === "angle" || (slash && key === "range"));
      field.classList.toggle("is-path-controlled", pathControlled);
      input.disabled = pathControlled;
      input.value = String(state.params[key]);
      input.dataset.default = String(presetDefaults[key]);
      const value = getById(`${prefix}Value`);
      if (value) value.textContent = key === "angle" ? `${state.params[key]}°` : String(state.params[key]);
    });
    document.querySelectorAll("[data-space-fx-preset]").forEach((button) => {
      button.classList.toggle("is-selected", button.getAttribute("data-space-fx-preset") === state.params.effect);
    });
    const pointButton = getById("btnSpaceFxPointMode");
    const drawButton = getById("btnSpaceFxDraw");
    const clearButton = getById("btnSpaceFxClearPath");
    const brushGroup = getById("spaceFxBrushGroup");
    if (pointButton) {
      pointButton.classList.toggle("is-active", !state.drawMode);
      pointButton.setAttribute("aria-pressed", !state.drawMode ? "true" : "false");
    }
    if (drawButton) {
      drawButton.classList.toggle("is-active", state.drawMode);
      drawButton.setAttribute("aria-pressed", state.drawMode ? "true" : "false");
    }
    const brushInput = getById("spaceFxBrushInput");
    const brushEnabled = state.drawMode || effect !== "heat";
    if (clearButton) clearButton.disabled = !path;
    if (brushInput) brushInput.disabled = !brushEnabled;
    if (brushGroup) brushGroup.hidden = !brushEnabled;
    const colorEnabledInput = getById("spaceFxGlowColorEnabledInput");
    const colorPickerInput = getById("spaceFxGlowColorPickerInput");
    const colorAmountInput = getById("spaceFxGlowColorInput");
    if (colorEnabledInput) colorEnabledInput.checked = state.params.glowColorEnabled !== false;
    if (colorPickerInput) colorPickerInput.value = String(state.params.glowColorHex || "#7ddfff");
    if (colorAmountInput) colorAmountInput.disabled = state.params.glowColorEnabled === false;
    if (modules.ui && typeof modules.ui.syncAllSliderFills === "function") {
      modules.ui.syncAllSliderFills(getById("spaceFxModal") || document);
    }
    updateBadges();
    updateControlOverlay();
  }

  function readControls() {
    for (const { key, prefix } of sliders) {
      const input = getById(`${prefix}Input`);
      if (!input || input.disabled || state.params[key] == null) continue;
      state.params[key] = clamp(input.value, Number(input.min), Number(input.max), state.params[key]);
    }
    state.params.glowColorEnabled = getById("spaceFxGlowColorEnabledInput")?.checked ?? state.params.glowColorEnabled;
    state.params.glowColorHex = getById("spaceFxGlowColorPickerInput")?.value || state.params.glowColorHex;
    syncControls();
  }

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("空间特效读取图像失败"));
      image.src = dataUrl;
    });
  }

  function loadSmokeAsset() {
    if (state.smokeAsset.status === "ready") return Promise.resolve(state.smokeAsset);
    if (state.smokeAsset.status === "missing") return Promise.resolve(null);
    if (state.smokeAsset.promise) return state.smokeAsset.promise;
    state.smokeAsset.status = "loading";
    state.smokeAsset.promise = Promise.all([
      fetch(`${SPACE_FX_ASSET_BASE}smoke-atlas.json`, { cache: "force-cache" }).then((response) => {
        if (!response.ok) throw new Error(`烟雾素材索引不可用：${response.status}`);
        return response.json();
      }),
      new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("烟雾素材图集不可用"));
        image.src = `${SPACE_FX_ASSET_BASE}smoke-atlas.png`;
      })
    ]).then(([meta, image]) => {
      state.smokeAsset.meta = meta;
      state.smokeAsset.image = image;
      state.smokeAsset.status = "ready";
      return state.smokeAsset;
    }).catch((error) => {
      state.smokeAsset.status = "missing";
      state.smokeAsset.promise = null;
      console.warn("[PixelRunner] Space FX smoke asset unavailable:", error);
      return null;
    });
    return state.smokeAsset.promise;
  }

  function getScaledSize(width, height, maxDimension) {
    const sourceWidth = Math.max(1, Number(width) || 1);
    const sourceHeight = Math.max(1, Number(height) || 1);
    const maxEdge = Math.max(sourceWidth, sourceHeight);
    if (!(maxDimension > 0) || maxEdge <= maxDimension) return { width: sourceWidth, height: sourceHeight };
    const scale = maxDimension / maxEdge;
    return {
      width: Math.max(1, Math.round(sourceWidth * scale)),
      height: Math.max(1, Math.round(sourceHeight * scale))
    };
  }

  function drawImageToImageData(image, maxDimension) {
    const size = getScaledSize(image.naturalWidth || image.width, image.naturalHeight || image.height, maxDimension);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, size.width, size.height);
    return {
      imageData: ctx.getImageData(0, 0, size.width, size.height),
      width: size.width,
      height: size.height
    };
  }

  function sampleScalarFieldBilinear(field, width, height, x, y, stride = 1, channel = 0) {
    const sx = clamp(x, 0, width - 1, 0);
    const sy = clamp(y, 0, height - 1, 0);
    const x0 = Math.floor(sx);
    const y0 = Math.floor(sy);
    const x1 = Math.min(width - 1, x0 + 1);
    const y1 = Math.min(height - 1, y0 + 1);
    const tx = sx - x0;
    const ty = sy - y0;
    const a = lerp(field[(y0 * width + x0) * stride + channel], field[(y0 * width + x1) * stride + channel], tx);
    const b = lerp(field[(y1 * width + x0) * stride + channel], field[(y1 * width + x1) * stride + channel], tx);
    return lerp(a, b, ty);
  }

  function getLocalBasis(params) {
    const angle = Number(params.angle || 0) * Math.PI / 180;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    return {
      dirX,
      dirY,
      normalX: -dirY,
      normalY: dirX
    };
  }

  function markPathChanged() {
    state.pathVersion += 1;
    state.pathCache = null;
  }

  function catmullPoint(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return {
      x: 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      y: 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)
    };
  }

  function buildPathCenterline(width, height) {
    const source = state.pathPoints || [];
    if (source.length < 2) return [];
    const maxSide = Math.max(width, height);
    const maxStepPx = Math.max(3, maxSide * 0.0045);
    const line = [];
    for (let i = 0; i < source.length - 1; i += 1) {
      const p0 = source[Math.max(0, i - 1)];
      const p1 = source[i];
      const p2 = source[i + 1];
      const p3 = source[Math.min(source.length - 1, i + 2)];
      const dx = (p2.x - p1.x) * width;
      const dy = (p2.y - p1.y) * height;
      const steps = Math.max(3, Math.ceil(Math.sqrt(dx * dx + dy * dy) / maxStepPx));
      for (let step = 0; step < steps; step += 1) {
        if (i > 0 && step === 0) continue;
        const point = catmullPoint(p0, p1, p2, p3, step / steps);
        line.push({
          x: clamp(point.x, 0, 1, p1.x) * width,
          y: clamp(point.y, 0, 1, p1.y) * height
        });
      }
    }
    const last = source[source.length - 1];
    line.push({ x: last.x * width, y: last.y * height });
    return line;
  }

  function hasActivePath() {
    return state.drawMode && state.pathPoints.length >= 2;
  }

  function getPathSegments(width, height) {
    if (!hasActivePath()) return null;
    const cache = state.pathCache;
    if (cache && cache.width === width && cache.height === height && cache.version === state.pathVersion) {
      return cache;
    }
    const centerline = buildPathCenterline(width, height);
    const segments = [];
    let totalLength = 0;
    for (let i = 0; i < centerline.length - 1; i += 1) {
      const a = centerline[i];
      const b = centerline[i + 1];
      const ax = a.x;
      const ay = a.y;
      const bx = b.x;
      const by = b.y;
      const vx = bx - ax;
      const vy = by - ay;
      const lengthSq = vx * vx + vy * vy;
      if (lengthSq < 1) continue;
      const length = Math.sqrt(lengthSq);
      segments.push({
        ax,
        ay,
        bx,
        by,
        vx,
        vy,
        lengthSq,
        length,
        startLength: totalLength,
        index: i
      });
      totalLength += length;
    }
    state.pathCache = {
      width,
      height,
      version: state.pathVersion,
      segments,
      totalLength: Math.max(1, totalLength)
    };
    return state.pathCache;
  }

  function getPathInfo(x, y, width, height) {
    const path = getPathSegments(width, height);
    if (!path || !path.segments.length) return null;
    let best = null;
    for (let i = 0; i < path.segments.length; i += 1) {
      const segment = path.segments[i];
      const t = clamp(((x - segment.ax) * segment.vx + (y - segment.ay) * segment.vy) / segment.lengthSq, 0, 1, 0);
      const px = segment.ax + segment.vx * t;
      const py = segment.ay + segment.vy * t;
      const dx = x - px;
      const dy = y - py;
      const distSq = dx * dx + dy * dy;
      if (!best || distSq < best.distSq) {
        const prev = path.segments[Math.max(0, i - 1)] || segment;
        const next = path.segments[Math.min(path.segments.length - 1, i + 1)] || segment;
        const blendPrev = 1 - smoothstep(0.12, 0.52, t);
        const blendNext = smoothstep(0.48, 0.88, t);
        let dirX = segment.vx / segment.length;
        let dirY = segment.vy / segment.length;
        dirX += (prev.vx / prev.length - dirX) * blendPrev * 0.48;
        dirY += (prev.vy / prev.length - dirY) * blendPrev * 0.48;
        dirX += (next.vx / next.length - dirX) * blendNext * 0.48;
        dirY += (next.vy / next.length - dirY) * blendNext * 0.48;
        const dirLength = Math.sqrt(dirX * dirX + dirY * dirY) || 1;
        dirX /= dirLength;
        dirY /= dirLength;
        const normalX = -dirY;
        const normalY = dirX;
        const signed = dx * normalX + dy * normalY;
        best = {
          distSq,
          distance: Math.sqrt(distSq),
          signed,
          t,
          progress: clamp((segment.startLength + segment.length * t) / path.totalLength, 0, 1, 0),
          segmentIndex: segment.index,
          dirX,
          dirY,
          normalX,
          normalY
        };
      }
    }
    return best;
  }

  function getPathFieldInfo(x, y, fieldWidth, fieldHeight, sourceWidth, sourceHeight) {
    const sourceX = x / Math.max(1, fieldWidth - 1) * sourceWidth;
    const sourceY = y / Math.max(1, fieldHeight - 1) * sourceHeight;
    return getPathInfo(sourceX, sourceY, sourceWidth, sourceHeight);
  }

  function getAirflowAnchorInfo(x, y, fieldWidth, fieldHeight, sourceWidth, sourceHeight, params) {
    const pathInfo = getPathFieldInfo(x, y, fieldWidth, fieldHeight, sourceWidth, sourceHeight);
    if (pathInfo) return pathInfo;
    const basis = getLocalBasis(params);
    const sourceX = x / Math.max(1, fieldWidth - 1) * sourceWidth;
    const sourceY = y / Math.max(1, fieldHeight - 1) * sourceHeight;
    const cx = state.centerX * sourceWidth;
    const cy = state.centerY * sourceHeight;
    const rx = sourceX - cx;
    const ry = sourceY - cy;
    const along = rx * basis.dirX + ry * basis.dirY;
    const across = rx * basis.normalX + ry * basis.normalY;
    const maxSide = Math.max(sourceWidth, sourceHeight);
    const range = clamp(params.range, 10, 100, 62) / 100;
    const length = maxSide * (0.26 + range * 0.66);
    const progress = clamp((along / Math.max(1, length) + 1) * 0.5, 0, 1, 0.5);
    return {
      distance: Math.abs(across),
      signed: across,
      progress,
      dirX: basis.dirX,
      dirY: basis.dirY,
      normalX: basis.normalX,
      normalY: basis.normalY,
      along
    };
  }

  function buildAirflowDisplacementField(width, height, params, smokeAsset = null) {
    const maxSide = Math.max(width, height);
    const fieldScale = Math.min(1, DISPLACEMENT_FIELD_MAX_DIMENSION / Math.max(1, maxSide));
    const fieldWidth = Math.max(24, Math.round(width * fieldScale));
    const fieldHeight = Math.max(24, Math.round(height * fieldScale));
    const field = new Float32Array(fieldWidth * fieldHeight * 4);
    const intensity = clamp(params.intensity, 0, 100, 48) / 100;
    const range = clamp(params.range, 10, 100, 78) / 100;
    const feather = clamp(params.feather, 0, 100, 76) / 100;
    const detail = clamp(params.detail, 0, 100, 48) / 100;
    const glow = clamp(params.glow, 0, 100, 38) / 100;
    const brushScale = clamp(params.brush, 8, 120, 78) / 78;
    const coreWidth = maxSide * (0.045 + range * 0.18) * (0.72 + brushScale * 0.55);
    const outerWidth = coreWidth * (2.35 + feather * 3.75);
    const strengthPx = Math.min(maxSide * displacementStrength(intensity, 0.0022, 0.024), coreWidth * 0.34);
    const scale = 0.0024 + detail * 0.0065;
    const textureMap = smokeAsset && smokeAsset.image && smokeAsset.meta
      ? buildSmokeTextureField(fieldWidth, fieldHeight, width, height, params, smokeAsset)
      : null;
    const textureSample = [0, 0, 0, 0];

    for (let y = 0; y < fieldHeight; y += 1) {
      for (let x = 0; x < fieldWidth; x += 1) {
        const info = getAirflowAnchorInfo(x, y, fieldWidth, fieldHeight, width, height, params);
        const index = (y * fieldWidth + x) * 4;
        if (!info) continue;
        const mask = 1 - smoothstep(coreWidth * 0.18, outerWidth, info.distance);
        if (mask <= 0) continue;
        const signedNorm = info.signed / Math.max(1, coreWidth);
        const textureA = (fbm(x * scale + info.progress * 4.1, y * scale * 0.72 + 7.4) - 0.5) * 2;
        const textureB = (fbm(x * scale * 0.48 - 5.2, y * scale * 1.28 + info.progress * 3.6) - 0.5) * 2;
        let assetAlpha = 0;
        let assetGradX = 0;
        let assetGradY = 0;
        if (textureMap) {
          sampleFieldBilinear(textureMap.data, textureMap.width, textureMap.height, x, y, textureSample);
          assetAlpha = clamp(textureSample[0], 0, 1, 0);
          assetGradX = clamp(textureSample[1], -1, 1, 0);
          assetGradY = clamp(textureSample[2], -1, 1, 0);
        }
        const assetTexture = (assetAlpha - 0.35) * 1.7 + assetGradX * 0.45 + assetGradY * 0.22;
        const textureMix = textureMap ? textureA * 0.35 + textureB * 0.2 + assetTexture * 0.72 : textureA * 0.72 + textureB * 0.28;
        const veil = getAirflowVeil(info.progress, signedNorm, textureMix, detail);
        // Fade distortion, lit strands and smoke together, including the freehand tail.
        const longTaper = info.along == null
          ? smoothstep(0, 0.06, info.progress) * (1 - smoothstep(0.9 - feather * 0.26, 1, info.progress))
          : 1 - smoothstep(0.76, 1.08, Math.abs(info.along) / Math.max(1, maxSide * (0.28 + range * 0.68)));
        const envelope = Math.pow(mask, 1.85) * longTaper;
        const curl = Math.sin(info.progress * (5.8 + detail * 4.2) + textureB * 1.4 + assetAlpha * 2.1) * 0.32;
        const assetWeight = textureMap ? smoothstep(0.04, 0.62, assetAlpha) : 0;
        const localEnvelope = envelope * (textureMap ? (0.42 + assetWeight * 0.88) : 1);
        const normalPush = (veil.drift * 0.82 + textureB * 0.14 + assetGradY * 0.58 * assetWeight) * strengthPx * localEnvelope;
        const tangentialFlow = (0.05 + veil.strand * 0.12 + curl * 0.12 + assetGradX * 0.32 * assetWeight) * strengthPx * localEnvelope;
        const mist = (1 - smoothstep(0.32, 1.72, Math.abs(signedNorm))) * localEnvelope;
        const strand = Math.max(veil.strand * 0.55, assetAlpha * 0.95) * (1 - smoothstep(0.18, 1.18, Math.abs(signedNorm))) * localEnvelope;
        field[index] = info.normalX * normalPush - info.dirX * tangentialFlow;
        field[index + 1] = info.normalY * normalPush - info.dirY * tangentialFlow;
        field[index + 2] = (strand * 0.72 + mist * 0.14 + assetWeight * envelope * 0.22) * glow;
        field[index + 3] = clamp(localEnvelope + assetWeight * envelope * 0.32, 0, 1, 0);
      }
    }

    blurDisplacementField(field, fieldWidth, fieldHeight, detail);
    return { data: field, width: fieldWidth, height: fieldHeight, smokeTexture: textureMap };
  }

  function buildStandardDisplacementField(width, height, params) {
    const maxSide = Math.max(width, height);
    const fieldScale = Math.min(1, DISPLACEMENT_FIELD_MAX_DIMENSION / Math.max(1, maxSide));
    const fieldWidth = Math.max(24, Math.round(width * fieldScale));
    const fieldHeight = Math.max(24, Math.round(height * fieldScale));
    const field = new Float32Array(fieldWidth * fieldHeight * 4);
    const line = new Float32Array(fieldWidth * fieldHeight);
    // Evaluate noise and stroke geometry in preview pixels. Only offsets scale with output size.
    const pixelScale = Math.max(1, maxSide / PREVIEW_MAX_DIMENSION);
    const refWidth = width / pixelScale;
    const refHeight = height / pixelScale;
    const xScale = (refWidth - 1) / Math.max(1, fieldWidth - 1);
    const yScale = (refHeight - 1) / Math.max(1, fieldHeight - 1);
    for (let y = 0; y < fieldHeight; y += 1) {
      for (let x = 0; x < fieldWidth; x += 1) {
        const displacement = getDisplacement(x * xScale, y * yScale, refWidth, refHeight, params);
        const pixelIndex = y * fieldWidth + x;
        const index = pixelIndex * 4;
        field[index] = displacement.dx * pixelScale;
        field[index + 1] = displacement.dy * pixelScale;
        field[index + 2] = displacement.light;
        field[index + 3] = displacement.mask;
        line[pixelIndex] = displacement.line;
      }
    }
    return { data: field, line, width: fieldWidth, height: fieldHeight };
  }

  function prepareSpaceFxRenderContext(width, height, params, smokeAsset = null) {
    const effect = String(params.effect || "heat");
    return {
      effect,
      width,
      height,
      field: effect === "airflow"
        ? buildAirflowDisplacementField(width, height, params, smokeAsset)
        : buildStandardDisplacementField(width, height, params)
    };
  }

  function blurDisplacementField(field, width, height, detail) {
    const temp = new Float32Array(field.length);
    const passes = detail > 0.62 ? 1 : 2;
    for (let pass = 0; pass < passes; pass += 1) {
      temp.set(field);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const index = (y * width + x) * 4;
          const x0 = Math.max(0, x - 1);
          const x1 = Math.min(width - 1, x + 1);
          const y0 = Math.max(0, y - 1);
          const y1 = Math.min(height - 1, y + 1);
          for (let c = 0; c < 4; c += 1) {
            field[index + c] = (
              temp[index + c] * 4 +
              temp[(y * width + x0) * 4 + c] * 2 +
              temp[(y * width + x1) * 4 + c] * 2 +
              temp[(y0 * width + x) * 4 + c] * 2 +
              temp[(y1 * width + x) * 4 + c] * 2 +
              temp[(y0 * width + x0) * 4 + c] +
              temp[(y0 * width + x1) * 4 + c] +
              temp[(y1 * width + x0) * 4 + c] +
              temp[(y1 * width + x1) * 4 + c]
            ) / 16;
          }
        }
      }
    }
  }

  function buildSmokeTextureField(fieldWidth, fieldHeight, sourceWidth, sourceHeight, params, smokeAsset) {
    const frames = smokeAsset.meta && Array.isArray(smokeAsset.meta.frames) ? smokeAsset.meta.frames : [];
    if (!frames.length) return null;
    const canvas = document.createElement("canvas");
    canvas.width = fieldWidth;
    canvas.height = fieldHeight;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const anchors = getSmokeAnchors(sourceWidth, sourceHeight, params);
    const sx = fieldWidth / Math.max(1, sourceWidth);
    const sy = fieldHeight / Math.max(1, sourceHeight);
    const range = clamp(params.range, 10, 100, 78) / 100;
    const intensity = clamp(params.intensity, 0, 100, 48) / 100;
    ctx.clearRect(0, 0, fieldWidth, fieldHeight);
    ctx.globalCompositeOperation = "lighter";
    anchors.forEach((anchor, index) => {
      const frame = pickSmokeFrame(frames, index * 7 + Math.round(anchor.progress * 19), index % 3 !== 0);
      if (!frame) return;
      const sourceW = Math.max(1, Number(frame.w) || 1);
      const sourceH = Math.max(1, Number(frame.h) || 1);
      const aspect = sourceW / sourceH;
      const targetLong = Math.max(sourceWidth, sourceHeight) * (0.08 + range * 0.16) * anchor.scale;
      const targetW = (aspect >= 1 ? targetLong : targetLong * aspect) * sx;
      const targetH = (aspect >= 1 ? targetLong / aspect : targetLong) * sy;
      ctx.save();
      ctx.translate(anchor.x * sx, anchor.y * sy);
      ctx.rotate(anchor.angle + (hash2(index * 2.1, 7.3) - 0.5) * 0.85);
      ctx.globalAlpha = clamp(anchor.alpha * (0.78 + intensity * 0.72), 0, 0.78, 0);
      ctx.drawImage(smokeAsset.image, frame.x, frame.y, sourceW, sourceH, -targetW / 2, -targetH / 2, targetW, targetH);
      ctx.restore();
    });

    const pixels = ctx.getImageData(0, 0, fieldWidth, fieldHeight).data;
    const data = new Float32Array(fieldWidth * fieldHeight * 4);
    const alphaAt = (x, y) => {
      const xx = Math.max(0, Math.min(fieldWidth - 1, x));
      const yy = Math.max(0, Math.min(fieldHeight - 1, y));
      const index = (yy * fieldWidth + xx) * 4;
      const luma = (pixels[index] + pixels[index + 1] + pixels[index + 2]) / (3 * 255);
      return Math.max(pixels[index + 3] / 255, luma);
    };
    for (let y = 0; y < fieldHeight; y += 1) {
      for (let x = 0; x < fieldWidth; x += 1) {
        const index = (y * fieldWidth + x) * 4;
        const alpha = Math.pow(alphaAt(x, y), 0.72);
        const gx = (alphaAt(x + 1, y) - alphaAt(x - 1, y)) * 2.8;
        const gy = (alphaAt(x, y + 1) - alphaAt(x, y - 1)) * 2.8;
        data[index] = alpha;
        data[index + 1] = gx;
        data[index + 2] = gy;
        data[index + 3] = Math.sqrt(gx * gx + gy * gy);
      }
    }
    return { data, width: fieldWidth, height: fieldHeight };
  }

  function slashHalfLength(maxSide, range) {
    return maxSide * (0.07 + 0.43 * range);
  }

  function slashRadius(maxSide, brush) {
    return maxSide * (0.005 + clamp(brush, 8, 120, PRESETS.slash.brush) * 0.00055);
  }

  function getSlashDisplacement(basis, signed, progress, maxSide, params) {
    if (progress <= 0 || progress >= 1) return { dx: 0, dy: 0, mask: 0, light: 0, line: 0 };
    const feather = clamp(params.feather, 0, 100, PRESETS.slash.feather) / 100;
    const taper = Math.pow(4 * progress * (1 - progress), 0.2 + 1.6 * feather);
    const radius = slashRadius(maxSide, params.brush);
    const distance = Math.abs(signed);
    const d = distance / Math.max(1, radius * (0.25 + 0.75 * taper));
    if (d >= 2.4) return { dx: 0, dy: 0, mask: 0, light: 0, line: 0 };
    const mask = (1 - smoothstep(0.1, 1.7, d)) * taper;
    const strength = clamp(params.intensity, 0, 100, PRESETS.slash.intensity) / 100;
    const push = Math.sign(signed) * strength * Math.min(radius * 0.85, maxSide * 0.026) * mask;
    // Store a broad ridge; sharpen it only after interpolation at the target resolution.
    const lineRadius = Math.max(3, 0.007 * maxSide, radius * 0.62 * taper);
    return {
      dx: basis.normalX * push,
      dy: basis.normalY * push,
      mask,
      light: (0.6 * Math.exp(-1.5 * d * d) + 0.4 * Math.exp(-12 * d * d)) * taper,
      line: 1 - smoothstep(0.08, 1, distance / lineRadius)
    };
  }

  function getPathDisplacement(x, y, width, height, params) {
    const info = getPathInfo(x, y, width, height);
    if (!info) return null;
    const maxSide = Math.max(width, height);
    if (params.effect === "slash") {
      return getSlashDisplacement(info, info.signed < 0 ? -info.distance : info.distance, info.progress, maxSide, params);
    }
    const intensity = clamp(params.intensity, 0, 100, 34) / 100;
    const range = clamp(params.range, 10, 100, 62) / 100;
    const feather = clamp(params.feather, 0, 100, 48) / 100;
    const detail = clamp(params.detail, 0, 100, 58) / 100;
    const glow = clamp(params.glow, 0, 100, 12) / 100;
    const brushScale = clamp(params.brush, 8, 120, 42) / 42;
    const widthPx = maxSide * (0.04 + range * 0.15) * (0.55 + brushScale * 0.45);
    const outerPx = widthPx * (1.65 + feather * 2.2);
    const mask = 1 - smoothstep(widthPx, outerPx, info.distance);
    if (mask <= 0) return { dx: 0, dy: 0, mask: 0, light: 0, line: 0 };
    const cap = widthPx * 0.28;
    const strengthPx = Math.min(maxSide * displacementStrength(intensity, 0.004, 0.04), Math.max(1, cap));
    const signedNorm = info.signed / Math.max(1, widthPx);
    const progress = Number(info.progress) || 0;
    const phase = progress * (6.5 + detail * 10);
    const textureScale = 0.004 + detail * 0.009;
    const texture = (fbm(x * textureScale + phase * 0.24, y * textureScale * 0.74 + phase * 0.18) - 0.5) * 2;
    const absSigned = Math.abs(signedNorm);
    const ember = Math.pow(Math.max(0, 0.5 + Math.sin(progress * (28 + detail * 26) + texture * 2.8) * 0.5), 2.5);
    const pulse = 0.72 + 0.28 * Math.sin(progress * (8 + detail * 8) + texture * 1.6);
    const halo = (1 - smoothstep(0.42, 1.72, absSigned)) * mask;

    const heat = Math.sin(progress * (10 + detail * 16) + texture * 2.6);
    const push = (heat * 0.68 + texture * 0.46) * strengthPx * mask;
    return {
      dx: info.normalX * push,
      dy: info.normalY * push * 0.28 - info.dirY * Math.abs(texture) * strengthPx * mask * 0.08,
      mask,
      light: (Math.max(0, heat) * mask * 0.38 + halo * ember * 0.16) * pulse * glow,
      line: Math.abs(heat) * mask
    };
  }

  function ellipticalMask(along, across, length, width, feather) {
    const l = Math.abs(along) / Math.max(1, length);
    const a = Math.abs(across) / Math.max(1, width);
    const d = Math.sqrt(l * l + a * a);
    const softness = 0.12 + feather * 0.34;
    return 1 - smoothstep(1 - softness, 1, d);
  }

  function getDisplacement(x, y, width, height, params) {
    const pathDisplacement = getPathDisplacement(x, y, width, height, params);
    if (pathDisplacement) return pathDisplacement;

    const basis = getLocalBasis(params);
    const maxSide = Math.max(width, height);
    const cx = state.centerX * width;
    const cy = state.centerY * height;
    const rx = x - cx;
    const ry = y - cy;
    const along = rx * basis.dirX + ry * basis.dirY;
    const across = rx * basis.normalX + ry * basis.normalY;
    const range = clamp(params.range, 10, 100, 62) / 100;
    if (params.effect === "slash") {
      const length = slashHalfLength(maxSide, range);
      const t = along / length;
      return getSlashDisplacement(basis, across - length * 0.09 * t * t, (1 + t) / 2, maxSide, params);
    }
    const intensity = clamp(params.intensity, 0, 100, 34) / 100;
    const feather = clamp(params.feather, 0, 100, 48) / 100;
    const detail = clamp(params.detail, 0, 100, 58) / 100;
    const glow = clamp(params.glow, 0, 100, 12) / 100;
    const strengthPx = maxSide * displacementStrength(intensity, 0.004, 0.038);
    const length = maxSide * (0.22 + range * 0.54);
    const heatWidth = maxSide * (0.12 + range * 0.28);
    const mask = ellipticalMask(along, across, length, heatWidth, feather);
    const verticalScale = 0.006 + detail * 0.024;
    const shimmer = Math.sin(along * (0.035 + detail * 0.04) + fbm(x * verticalScale, y * verticalScale * 0.45) * 6);
    const roll = (fbm(x * verticalScale * 0.72 + 8.5, y * verticalScale * 1.6) - 0.5) * 2;
    const lift = 1 - smoothstep(0.82, 1, Math.abs(along) / Math.max(1, length));
    const push = (shimmer * 0.7 + roll * 0.62) * strengthPx * mask * lift;
    return {
      dx: basis.normalX * push,
      dy: basis.normalY * push * 0.18 - basis.dirY * Math.abs(roll) * strengthPx * mask * 0.08,
      mask,
      light: Math.max(0, shimmer) * mask * glow * 0.45,
      line: Math.abs(shimmer) * mask
    };
  }

  function screenChannel(base, color, alpha) {
    return base + (255 - base) * (color / 255) * alpha;
  }

  function createSlashLight(params) {
    const haloColor = getGlowColor(params, [255, 255, 255]);
    const amount = key => clamp(params[key], 0, 100, PRESETS.slash[key]) / 100;
    return {
      haloColor,
      coreColor: haloColor.map(channel => lerp(channel, 255, 0.89)),
      halo: amount("glow") * amount("halo") * 1.3,
      core: amount("glow") * amount("core") * 1.75,
      sharpness: 3 + amount("detail") * 9
    };
  }

  function slashCoreAlpha(style, line, mask) {
    return line > 0 ? Math.min(1, Math.pow(line, style.sharpness) * mask * style.core) : 0;
  }

  function slashHaloAlpha(style, light) {
    return Math.min(1, light * style.halo);
  }

  function renderSlashRows({ field, width, height }, style, mode, top, rows) {
    const imageData = new ImageData(width, rows);
    const dst = imageData.data;
    const core = mode === "core";
    const color = core ? style.coreColor : style.haloColor;
    const xScale = (field.width - 1) / Math.max(1, width - 1);
    const yScale = (field.height - 1) / Math.max(1, height - 1);
    let maxAlpha = 0;
    for (let y = 0; y < rows; y++) {
      const fy = (top + y) * yScale;
      for (let x = 0; x < width; x++) {
        const fx = x * xScale;
        const value = sampleScalarFieldBilinear(field.data, field.width, field.height, fx, fy, 4, core ? 3 : 2);
        if (value <= 0) continue;
        const alpha = core
          ? slashCoreAlpha(style, sampleScalarFieldBilinear(field.line, field.width, field.height, fx, fy), value)
          : slashHaloAlpha(style, value);
        const index = (y * width + x) * 4;
        dst[index + 3] = alpha * 255;
        if (!dst[index + 3]) continue;
        dst[index] = color[0];
        dst[index + 1] = color[1];
        dst[index + 2] = color[2];
        maxAlpha = Math.max(maxAlpha, alpha);
      }
    }
    return { imageData, maxAlpha };
  }

  async function renderSlashLayerToCanvas(renderContext, canvas, params, mode) {
    const style = createSlashLight(params);
    if (!style[mode]) return { maxAlpha: 0 };
    const { width, height } = renderContext;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    const rows = Math.max(1, Math.floor(262144 / width));
    let maxAlpha = 0;
    for (let y = 0; y < height; y += rows) {
      if (y) await new Promise(resolve => setTimeout(resolve, 0));
      const strip = renderSlashRows(renderContext, style, mode, y, Math.min(rows, height - y));
      if (strip.maxAlpha) ctx.putImageData(strip.imageData, 0, y);
      maxAlpha = Math.max(maxAlpha, strip.maxAlpha);
    }
    return { maxAlpha };
  }

  function renderAirflowImageData(sourceImageData, width, height, params, startedAt, smokeAsset = null, options = {}) {
    const outputMode = String(options.outputMode || "composite");
    const includeMap = options.includeMap !== false && outputMode === "composite";
    const src = sourceImageData.data;
    const out = new ImageData(width, height);
    const map = includeMap ? new ImageData(width, height) : null;
    const dst = out.data;
    const mapData = map && map.data;
    const sample = [0, 0, 0, 0];
    const fieldSample = [0, 0, 0, 0];
    const smokeSample = [0, 0, 0, 0];
    const renderContext = options.renderContext && options.renderContext.effect === "airflow"
      ? options.renderContext
      : prepareSpaceFxRenderContext(width, height, params, smokeAsset);
    const field = renderContext.field;
    const fallbackColor = [159, 220, 255];
    const glowColor = getGlowColor(params, fallbackColor);
    const detail = clamp(params.detail, 0, 100, 48) / 100;
    const intensity = clamp(params.intensity, 0, 100, 48) / 100;
    const sampleSharpness = 0.24 + detail * 0.28;
    const fieldXScale = (field.width - 1) / Math.max(1, width - 1);
    const fieldYScale = (field.height - 1) / Math.max(1, height - 1);

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4;
        sampleFieldBilinear(field.data, field.width, field.height, x * fieldXScale, y * fieldYScale, fieldSample);
        const dx = fieldSample[0];
        const dy = fieldSample[1];
        const light = clamp(fieldSample[2], 0, 1.3, 0);
        const mask = clamp(fieldSample[3], 0, 1, 0);
        sampleBilinear(src, width, height, x + dx, y + dy, sample, sampleSharpness);
        const baseMix = clamp(mask * (0.74 + Math.min(1, Math.abs(dx) + Math.abs(dy)) * 0.035), 0, 0.98, 0);
        let r = src[index] * (1 - baseMix) + sample[0] * baseMix;
        let g = src[index + 1] * (1 - baseMix) + sample[1] * baseMix;
        let b = src[index + 2] * (1 - baseMix) + sample[2] * baseMix;
        let smokeAlpha = 0;
        if (outputMode !== "warp" && field.smokeTexture) {
          sampleFieldBilinear(field.smokeTexture.data, field.smokeTexture.width, field.smokeTexture.height, x * fieldXScale, y * fieldYScale, smokeSample);
          smokeAlpha = clamp(smokeSample[0] * mask * intensity * (0.12 + intensity * 0.2), 0, 0.34, 0);
        }
        const smokeLift = 0.72 + clamp(smokeSample[3], 0, 1, 0) * 0.18;
        const smokeR = 142 * smokeLift;
        const smokeG = 172 * smokeLift;
        const smokeB = 190 * smokeLift;
        const sparkle = light * light * 0.2;
        const glowAlpha = clamp(light * 0.72 + sparkle + Math.pow(mask, 1.7) * 0.018 * clamp(params.glow, 0, 100, 0) / 100, 0, 0.86, 0);
        const whiteMix = clamp(sparkle * 2.4, 0, 0.72, 0);
        const lightR = lerp(glowColor[0], 255, whiteMix);
        const lightG = lerp(glowColor[1], 255, whiteMix);
        const lightB = lerp(glowColor[2], 255, whiteMix);

        if (outputMode === "smoke") {
          r = smokeR;
          g = smokeG;
          b = smokeB;
        } else if (outputMode === "glow") {
          r = lightR;
          g = lightG;
          b = lightB;
        } else if (outputMode === "composite") {
          r = lerp(r, smokeR, smokeAlpha);
          g = lerp(g, smokeG, smokeAlpha);
          b = lerp(b, smokeB, smokeAlpha);
          r = screenChannel(r, lightR, glowAlpha);
          g = screenChannel(g, lightG, glowAlpha);
          b = screenChannel(b, lightB, glowAlpha);
        }
        dst[index] = clamp(r, 0, 255, 0);
        dst[index + 1] = clamp(g, 0, 255, 0);
        dst[index + 2] = clamp(b, 0, 255, 0);
        dst[index + 3] = outputMode === "smoke"
          ? clamp(smokeAlpha * 255, 0, 255, 0)
          : outputMode === "glow"
            ? clamp(glowAlpha * 255, 0, 255, 0)
            : src[index + 3];

        if (mapData) {
          mapData[index] = clamp(128 + dx * 1.6, 0, 255, 128);
          mapData[index + 1] = clamp(28 + mask * 210 + light * 24, 0, 255, 0);
          mapData[index + 2] = clamp(128 + dy * 1.6, 0, 255, 128);
          mapData[index + 3] = 255;
        }
      }
    }

    return {
      imageData: out,
      mapImageData: map,
      elapsedMs: Math.round(performance.now() - startedAt)
    };
  }

  function getSmokeAnchors(width, height, params) {
    const maxSide = Math.max(width, height);
    const range = clamp(params.range, 10, 100, 78) / 100;
    const brush = clamp(params.brush, 8, 120, 78) / 78;
    const basis = getLocalBasis(params);
    const anchors = [];
    const path = getPathSegments(width, height);
    if (path && path.segments.length) {
      const count = clamp(Math.round(path.totalLength / Math.max(90, maxSide * 0.12)), 4, 14, 6);
      for (let i = 0; i < count; i += 1) {
        const progress = count <= 1 ? 0.5 : i / (count - 1);
        const target = progress * path.totalLength;
        let segment = path.segments[path.segments.length - 1];
        for (let s = 0; s < path.segments.length; s += 1) {
          const item = path.segments[s];
          if (target >= item.startLength && target <= item.startLength + item.length) {
            segment = item;
            break;
          }
        }
        const localT = clamp((target - segment.startLength) / Math.max(1, segment.length), 0, 1, 0);
        const dirX = segment.vx / segment.length;
        const dirY = segment.vy / segment.length;
        const normalX = -dirY;
        const normalY = dirX;
        const jitter = (hash2(i * 17.7, count * 3.1) - 0.5) * maxSide * (0.025 + range * 0.045);
        anchors.push({
          x: segment.ax + segment.vx * localT + normalX * jitter,
          y: segment.ay + segment.vy * localT + normalY * jitter,
          angle: Math.atan2(dirY, dirX),
          progress,
          scale: (0.72 + range * 0.8) * (0.76 + brush * 0.38) * (0.82 + hash2(i * 8.1, 2.4) * 0.46),
          alpha: 0.22 + hash2(i * 5.2, 8.8) * 0.22
        });
      }
      return anchors;
    }

    const cx = state.centerX * width;
    const cy = state.centerY * height;
    const length = maxSide * (0.18 + range * 0.46);
    const count = 7;
    for (let i = 0; i < count; i += 1) {
      const progress = count <= 1 ? 0.5 : i / (count - 1);
      const along = (progress - 0.5) * length * 2;
      const across = (hash2(i * 9.3, 4.2) - 0.5) * maxSide * (0.08 + range * 0.12);
      anchors.push({
        x: cx + basis.dirX * along + basis.normalX * across,
        y: cy + basis.dirY * along + basis.normalY * across,
        angle: Math.atan2(basis.dirY, basis.dirX),
        progress,
        scale: (0.82 + range * 0.72) * (0.82 + hash2(i * 3.7, 9.2) * 0.42),
        alpha: 0.18 + hash2(i * 4.9, 2.6) * 0.18
      });
    }
    return anchors;
  }

  function pickSmokeFrame(frames, index, preferStreak) {
    const filtered = frames.filter((frame) => preferStreak ? frame.type === "streak" : frame.type !== "column");
    const pool = filtered.length ? filtered : frames;
    if (!pool.length) return null;
    return pool[index % pool.length];
  }

  function renderSpaceFxImageData(sourceImageData, width, height, params, smokeAsset = null, options = {}) {
    const startedAt = performance.now();
    const effect = String(params.effect || "heat");
    const renderContext = options.renderContext
      && options.renderContext.effect === effect
      && options.renderContext.width === width
      && options.renderContext.height === height
      ? options.renderContext
      : prepareSpaceFxRenderContext(width, height, params, smokeAsset);
    if (effect === "airflow") {
      return renderAirflowImageData(sourceImageData, width, height, params, startedAt, smokeAsset, {
        ...options,
        renderContext
      });
    }
    const outputMode = String(options.outputMode || "composite");
    if (effect === "slash" && (outputMode === "core" || outputMode === "halo")) {
      const { imageData } = renderSlashRows(renderContext, createSlashLight(params), outputMode, 0, height);
      return { imageData, mapImageData: null, elapsedMs: Math.round(performance.now() - startedAt) };
    }
    const includeMap = options.includeMap !== false && outputMode === "composite";
    const src = sourceImageData.data;
    const out = new ImageData(width, height);
    const map = includeMap ? new ImageData(width, height) : null;
    const dst = out.data;
    const mapData = map && map.data;
    const sample = [0, 0, 0, 0];
    const fieldSample = [0, 0, 0, 0];
    const field = renderContext.field;
    const slash = effect === "slash" ? createSlashLight(params) : null;
    const glowColor = slash ? slash.haloColor : getGlowColor(params, [255, 210, 135]);
    const detail = clamp(params.detail, 0, 100, 58) / 100;
    const sampleSharpness = 0.2 + detail * 0.3;
    const fieldXScale = (field.width - 1) / Math.max(1, width - 1);
    const fieldYScale = (field.height - 1) / Math.max(1, height - 1);

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4;
        const fieldX = x * fieldXScale;
        const fieldY = y * fieldYScale;
        sampleFieldBilinear(field.data, field.width, field.height, fieldX, fieldY, fieldSample);
        const dx = fieldSample[0];
        const dy = fieldSample[1];
        const light = clamp(fieldSample[2], 0, 1.5, 0);
        const mask = clamp(fieldSample[3], 0, 1, 0);
        sampleBilinear(src, width, height, x + dx, y + dy, sample, sampleSharpness);
        const baseMix = mask;
        let r = src[index] * (1 - baseMix) + sample[0] * baseMix;
        let g = src[index + 1] * (1 - baseMix) + sample[1] * baseMix;
        let b = src[index + 2] * (1 - baseMix) + sample[2] * baseMix;
        let glowAlpha = 0;
        let lightR = glowColor[0];
        let lightG = glowColor[1];
        let lightB = glowColor[2];

        const line = mapData || (slash && outputMode !== "warp" && mask > 0)
          ? sampleScalarFieldBilinear(field.line, field.width, field.height, fieldX, fieldY) : 0;
        if (outputMode !== "warp" && slash) {
          const halo = slashHaloAlpha(slash, light);
          const core = slashCoreAlpha(slash, line, mask);
          // A single equivalent transparent screen layer for preview and combined glow export.
          glowAlpha = halo + core - halo * core;
          if (glowAlpha > 0) {
            lightR = screenChannel(lightR * halo, slash.coreColor[0], core) / glowAlpha;
            lightG = screenChannel(lightG * halo, slash.coreColor[1], core) / glowAlpha;
            lightB = screenChannel(lightB * halo, slash.coreColor[2], core) / glowAlpha;
          }
        } else if (outputMode !== "warp") {
          glowAlpha = clamp(light * 0.42, 0, 0.66, 0);
        }

        if (outputMode === "glow") {
          r = lightR;
          g = lightG;
          b = lightB;
        } else if (outputMode === "smoke") {
          r = 0;
          g = 0;
          b = 0;
        } else if (outputMode === "composite") {
          r = screenChannel(r, lightR, glowAlpha);
          g = screenChannel(g, lightG, glowAlpha);
          b = screenChannel(b, lightB, glowAlpha);
        }

        dst[index] = clamp(r, 0, 255, 0);
        dst[index + 1] = clamp(g, 0, 255, 0);
        dst[index + 2] = clamp(b, 0, 255, 0);
        dst[index + 3] = outputMode === "glow"
          ? clamp(glowAlpha * 255, 0, 255, 0)
          : outputMode === "smoke"
            ? 0
            : src[index + 3];

        if (mapData) {
          const mapValue = clamp(128 + dx * 1.15 + dy * 0.55, 0, 255, 128);
          const maskValue = clamp(28 + mask * 190 + line * 35, 0, 255, 0);
          mapData[index] = mapValue;
          mapData[index + 1] = maskValue;
          mapData[index + 2] = clamp(128 - dx * 0.6 + dy * 0.95, 0, 255, 128);
          mapData[index + 3] = 255;
        }
      }
    }

    return {
      imageData: out,
      mapImageData: map,
      elapsedMs: Math.round(performance.now() - startedAt)
    };
  }

  function imageDataToCanvas(imageData) {
    const canvas = document.createElement("canvas");
    canvas.width = imageData.width;
    canvas.height = imageData.height;
    const ctx = canvas.getContext("2d");
    ctx.putImageData(imageData, 0, 0);
    return canvas;
  }

  function renderPreparedSourceToCanvas(source, canvas, params, smokeAsset, options = {}) {
    const result = renderSpaceFxImageData(source.imageData, source.width, source.height, params, smokeAsset, options);
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext("2d");
    ctx.putImageData(result.imageData, 0, 0);
    return {
      width: source.width,
      height: source.height,
      elapsedMs: result.elapsedMs,
      mapImageData: result.mapImageData
    };
  }

  function renderFieldLayerToCanvas(renderContext, canvas, params, outputMode) {
    const startedAt = performance.now();
    const field = renderContext.field;
    const effect = renderContext.effect;
    const layer = new ImageData(field.width, field.height);
    const dst = layer.data;
    const fallbackColor = effect === "airflow" ? [159, 220, 255] : [255, 210, 135];
    const glowColor = getGlowColor(params, fallbackColor);
    const intensity = clamp(params.intensity, 0, 100, 48) / 100;
    let maxAlpha = 0;
    for (let pixelIndex = 0; pixelIndex < field.width * field.height; pixelIndex += 1) {
      const index = pixelIndex * 4;
      const light = clamp(field.data[index + 2], 0, 1.5, 0);
      const mask = clamp(field.data[index + 3], 0, 1, 0);
      let r = 0;
      let g = 0;
      let b = 0;
      let alpha = 0;
      if (outputMode === "smoke" && effect === "airflow" && field.smokeTexture) {
        const smokeStrength = clamp(field.smokeTexture.data[index], 0, 1, 0);
        const smokeEdge = clamp(field.smokeTexture.data[index + 3], 0, 1, 0);
        alpha = clamp(smokeStrength * mask * intensity * (0.12 + intensity * 0.2), 0, 0.34, 0);
        const lift = 0.72 + smokeEdge * 0.18;
        r = 142 * lift;
        g = 172 * lift;
        b = 190 * lift;
      } else if (outputMode === "glow") {
        if (effect === "airflow") {
          const sparkle = light * light * 0.2;
          alpha = clamp(light * 0.72 + sparkle + Math.pow(mask, 1.7) * 0.018 * clamp(params.glow, 0, 100, 0) / 100, 0, 0.86, 0);
          const whiteMix = clamp(sparkle * 2.4, 0, 0.72, 0);
          r = lerp(glowColor[0], 255, whiteMix);
          g = lerp(glowColor[1], 255, whiteMix);
          b = lerp(glowColor[2], 255, whiteMix);
        } else {
          alpha = clamp(light * 0.42, 0, 0.66, 0);
          r = glowColor[0];
          g = glowColor[1];
          b = glowColor[2];
        }
      }
      dst[index] = clamp(r, 0, 255, 0);
      dst[index + 1] = clamp(g, 0, 255, 0);
      dst[index + 2] = clamp(b, 0, 255, 0);
      dst[index + 3] = clamp(alpha * 255, 0, 255, 0);
      if (alpha > maxAlpha) maxAlpha = alpha;
    }

    const fieldCanvas = document.createElement("canvas");
    fieldCanvas.width = field.width;
    fieldCanvas.height = field.height;
    fieldCanvas.getContext("2d").putImageData(layer, 0, 0);
    canvas.width = renderContext.width;
    canvas.height = renderContext.height;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(fieldCanvas, 0, 0, field.width, field.height, 0, 0, canvas.width, canvas.height);
    return {
      width: canvas.width,
      height: canvas.height,
      elapsedMs: Math.round(performance.now() - startedAt),
      maxAlpha
    };
  }

  async function renderToCanvas(image, canvas, maxDimension, params, options = {}) {
    const source = drawImageToImageData(image, maxDimension);
    const smokeAsset = String(params.effect || "heat") === "airflow" ? await loadSmokeAsset() : null;
    return renderPreparedSourceToCanvas(source, canvas, params, smokeAsset, options);
  }

  function getFullDocumentBounds(captured, fallbackWidth = 1, fallbackHeight = 1) {
    const doc = captured && captured.document;
    const width = Math.max(1, Number(doc && doc.width) || Number(captured && captured.originalWidth) || fallbackWidth);
    const height = Math.max(1, Number(doc && doc.height) || Number(captured && captured.originalHeight) || fallbackHeight);
    return { left: 0, top: 0, right: width, bottom: height };
  }

  function getContentMetrics() {
    const viewport = getById("spaceFxPreviewViewport");
    const canvas = getById("spaceFxResultCanvas");
    const rect = viewport && viewport.getBoundingClientRect ? viewport.getBoundingClientRect() : { width: 0, height: 0, left: 0, top: 0 };
    const contentWidth = Number(canvas && canvas.width) || Number(state.sourceImage && state.sourceImage.naturalWidth) || rect.width || 1;
    const contentHeight = Number(canvas && canvas.height) || Number(state.sourceImage && state.sourceImage.naturalHeight) || rect.height || 1;
    const scale = Math.max(0.35, Math.min(8, Number(state.view.scale) || 1));
    const fitScale = Math.min(rect.width / contentWidth || 1, rect.height / contentHeight || 1);
    const renderedWidth = contentWidth * fitScale * scale;
    const renderedHeight = contentHeight * fitScale * scale;
    const left = rect.width / 2 - renderedWidth / 2 + state.view.x;
    const top = rect.height / 2 - renderedHeight / 2 + state.view.y;
    return { rect, contentWidth, contentHeight, renderedWidth, renderedHeight, left, top, scale };
  }

  function clampPreviewView() {
    const viewport = getById("spaceFxPreviewViewport");
    if (!viewport) return;
    const metrics = getContentMetrics();
    state.view.scale = metrics.scale;
    const maxX = Math.max(0, (metrics.renderedWidth - metrics.rect.width) / 2);
    const maxY = Math.max(0, (metrics.renderedHeight - metrics.rect.height) / 2);
    state.view.x = clamp(state.view.x, -maxX, maxX, 0);
    state.view.y = clamp(state.view.y, -maxY, maxY, 0);
  }

  function setCompareOriginal(active) {
    const next = Boolean(active) && state.hasContent;
    if (state.compareOriginal === next) return;
    state.compareOriginal = next;
    const viewport = getById("spaceFxPreviewViewport");
    const compareButton = getById("btnSpaceFxCompare");
    if (viewport) viewport.classList.toggle("is-comparing-original", next);
    if (compareButton) {
      compareButton.classList.toggle("is-active", next);
      compareButton.setAttribute("aria-pressed", next ? "true" : "false");
    }
  }

  function applyPreviewTransform() {
    clampPreviewView();
    const zoomLabel = getById("spaceFxZoomLabel");
    if (zoomLabel) zoomLabel.textContent = `${Math.round((Number(state.view.scale) || 1) * 100)}%`;
    const transform = `translate(${state.view.x}px, ${state.view.y}px) scale(${state.view.scale})`;
    [getById("spaceFxSourceImage"), getById("spaceFxResultCanvas")].filter(Boolean).forEach((element) => {
      element.style.transform = transform;
    });
    updateControlOverlay();
  }

  function resetPreviewTransform() {
    state.view.scale = 1;
    state.view.x = 0;
    state.view.y = 0;
    applyPreviewTransform();
  }

  function zoomPreview(nextScale, anchorX, anchorY) {
    const viewport = getById("spaceFxPreviewViewport");
    if (!viewport) return;
    const previousScale = Math.max(0.35, Number(state.view.scale) || 1);
    const scale = Math.max(0.35, Math.min(8, Number(nextScale) || 1));
    const rect = viewport.getBoundingClientRect();
    const localX = Number(anchorX) - rect.left - rect.width / 2;
    const localY = Number(anchorY) - rect.top - rect.height / 2;
    if (Math.abs(scale - previousScale) >= 0.001) {
      state.view.x = (state.view.x - localX) * (scale / previousScale) + localX;
      state.view.y = (state.view.y - localY) * (scale / previousScale) + localY;
    }
    state.view.scale = scale;
    if (scale <= 1.001) {
      state.view.x = 0;
      state.view.y = 0;
    }
    applyPreviewTransform();
  }

  function updateControlOverlay() {
    const overlay = getById("spaceFxControlOverlay");
    if (!overlay) return;
    const metrics = getContentMetrics();
    const cx = metrics.left + state.centerX * metrics.renderedWidth;
    const cy = metrics.top + state.centerY * metrics.renderedHeight;
    const angle = Number(state.params.angle || 0);
    const range = clamp(state.params.range, 10, 100, 62) / 100;
    const effect = String(state.params.effect || "heat");
    const line = overlay.querySelector(".space-fx-control-line");
    const center = overlay.querySelector(".space-fx-control-center");
    const rangeEl = overlay.querySelector(".space-fx-control-range");
    const drawOverlay = getById("spaceFxDrawOverlay");
    const drawPath = getById("spaceFxDrawPath");
    // Straight guides would obscure the blade and misrepresent its curved silhouette.
    const hideGuides = hasActivePath() || state.isDrawing || effect === "slash";
    for (const guide of [center, line, rangeEl]) {
      if (guide) guide.hidden = hideGuides;
    }
    if (center) {
      center.style.left = `${cx}px`;
      center.style.top = `${cy}px`;
    }
    if (line) {
      const length = Math.max(80, Math.min(metrics.renderedWidth, metrics.renderedHeight) * (0.22 + range * 0.38));
      line.style.left = `${cx}px`;
      line.style.top = `${cy}px`;
      line.style.width = `${length}px`;
      line.style.transform = `rotate(${angle}deg)`;
    }
    if (rangeEl && !hideGuides) {
      const base = Math.min(metrics.renderedWidth, metrics.renderedHeight);
      const width = base * (0.24 + range * 0.56);
      const height = base * (effect === "airflow" ? 0.16 + range * 0.26 : 0.28 + range * 0.42);
      rangeEl.style.left = `${cx}px`;
      rangeEl.style.top = `${cy}px`;
      rangeEl.style.width = `${width}px`;
      rangeEl.style.height = `${height}px`;
      rangeEl.style.marginLeft = `${-width / 2}px`;
      rangeEl.style.marginTop = `${-height / 2}px`;
      rangeEl.style.transform = `rotate(${angle}deg)`;
    }
    if (drawOverlay && drawPath) {
      drawOverlay.setAttribute("viewBox", `0 0 ${Math.max(1, metrics.renderedWidth)} ${Math.max(1, metrics.renderedHeight)}`);
      drawOverlay.style.left = `${metrics.left}px`;
      drawOverlay.style.top = `${metrics.top}px`;
      drawOverlay.style.width = `${metrics.renderedWidth}px`;
      drawOverlay.style.height = `${metrics.renderedHeight}px`;
      const stroke = Math.max(3, Math.min(22, (clamp(state.params.brush, 8, 120, 42) / 42) * 7));
      drawPath.style.setProperty("--space-fx-draw-stroke", `${stroke.toFixed(1)}px`);
      if (state.isDrawing && hasActivePath()) {
        const d = buildSmoothSvgPath(state.pathPoints, metrics.renderedWidth, metrics.renderedHeight);
        drawPath.setAttribute("d", d);
      } else {
        drawPath.setAttribute("d", "");
      }
    }
  }

  function setCenterFromPointer(event) {
    const metrics = getContentMetrics();
    const localX = event.clientX - metrics.rect.left - metrics.left;
    const localY = event.clientY - metrics.rect.top - metrics.top;
    state.centerX = clamp(localX / Math.max(1, metrics.renderedWidth), 0, 1, state.centerX);
    state.centerY = clamp(localY / Math.max(1, metrics.renderedHeight), 0, 1, state.centerY);
    updateControlOverlay();
    schedulePreviewUpdate();
  }

  function getNormalizedPointFromPointer(event) {
    const metrics = getContentMetrics();
    const localX = event.clientX - metrics.rect.left - metrics.left;
    const localY = event.clientY - metrics.rect.top - metrics.top;
    return {
      x: clamp(localX / Math.max(1, metrics.renderedWidth), 0, 1, 0.5),
      y: clamp(localY / Math.max(1, metrics.renderedHeight), 0, 1, 0.5)
    };
  }

  function addPathPoint(point, force = false) {
    const last = state.pathPoints[state.pathPoints.length - 1];
    if (!force && last) {
      const dx = point.x - last.x;
      const dy = point.y - last.y;
      if (Math.sqrt(dx * dx + dy * dy) < 0.006) return;
    }
    state.pathPoints.push(point);
    if (state.pathPoints.length > 180) {
      state.pathPoints = state.pathPoints.filter((_, index) => index % 2 === 0);
    }
    markPathChanged();
    syncControls();
  }

  function buildSmoothSvgPath(points, renderedWidth, renderedHeight) {
    if (!points || points.length < 2) return "";
    const first = points[0];
    let d = `M ${(first.x * renderedWidth).toFixed(1)} ${(first.y * renderedHeight).toFixed(1)}`;
    for (let i = 1; i < points.length - 1; i += 1) {
      const current = points[i];
      const next = points[i + 1];
      const midX = ((current.x + next.x) * 0.5 * renderedWidth).toFixed(1);
      const midY = ((current.y + next.y) * 0.5 * renderedHeight).toFixed(1);
      d += ` Q ${(current.x * renderedWidth).toFixed(1)} ${(current.y * renderedHeight).toFixed(1)} ${midX} ${midY}`;
    }
    const last = points[points.length - 1];
    d += ` L ${(last.x * renderedWidth).toFixed(1)} ${(last.y * renderedHeight).toFixed(1)}`;
    return d;
  }

  function smoothDrawnPath(points) {
    if (!points || points.length < 4) return points || [];
    const simplified = [];
    points.forEach((point) => {
      const last = simplified[simplified.length - 1];
      if (!last) {
        simplified.push(point);
        return;
      }
      const dx = point.x - last.x;
      const dy = point.y - last.y;
      if (Math.sqrt(dx * dx + dy * dy) >= 0.004) simplified.push(point);
    });
    if (simplified.length < 4) return simplified;
    let result = simplified;
    for (let pass = 0; pass < 2; pass += 1) {
      const next = [result[0]];
      for (let i = 0; i < result.length - 1; i += 1) {
        const a = result[i];
        const b = result[i + 1];
        next.push({
          x: a.x * 0.75 + b.x * 0.25,
          y: a.y * 0.75 + b.y * 0.25
        });
        next.push({
          x: a.x * 0.25 + b.x * 0.75,
          y: a.y * 0.25 + b.y * 0.75
        });
      }
      next.push(result[result.length - 1]);
      result = next;
    }
    if (result.length <= 220) return result;
    const step = Math.ceil(result.length / 220);
    return result.filter((_, index) => index === 0 || index === result.length - 1 || index % step === 0);
  }

  function startDrawPath(event) {
    state.isDrawing = true;
    state.activePointerId = event.pointerId;
    state.pathPoints = [];
    addPathPoint(getNormalizedPointFromPointer(event), true);
  }

  function continueDrawPath(event) {
    if (!state.isDrawing || state.activePointerId !== event.pointerId) return;
    addPathPoint(getNormalizedPointFromPointer(event));
  }

  function finishDrawPath(event) {
    if (!state.isDrawing || (event && state.activePointerId !== event.pointerId)) return;
    state.isDrawing = false;
    state.activePointerId = null;
    state.pathPoints = smoothDrawnPath(state.pathPoints);
    markPathChanged();
    syncControls();
    schedulePreviewUpdate();
  }

  function schedulePreviewUpdate() {
    if (!state.sourceImage) return;
    if (state.previewTimer) clearTimeout(state.previewTimer);
    state.previewTimer = setTimeout(() => {
      state.previewTimer = 0;
      void updatePreview();
    }, PREVIEW_DEBOUNCE_MS);
  }

  async function updatePreview() {
    if (!state.sourceImage) return;
    if (state.previewBusy) {
      state.pendingPreview = true;
      return;
    }
    const canvas = getById("spaceFxResultCanvas");
    if (!canvas) return;
    const applyButton = getById("btnSpaceFxApply");
    const mapButton = getById("btnSpaceFxMap");
    if (applyButton) applyButton.disabled = true;
    if (mapButton) mapButton.disabled = true;
    state.previewBusy = true;
    state.pendingPreview = false;
    setMeta("正在生成空间特效预览...");
    try {
      const result = await renderToCanvas(state.sourceImage, canvas, PREVIEW_MAX_DIMENSION, state.params);
      state.lastRender = result;
      state.hasContent = true;
      if (getById("spaceFxInlinePreview")) getById("spaceFxInlinePreview").hidden = false;
      canvas.classList.add("is-active");
      const position = hasActivePath() ? "手绘路径" : `中心 ${Math.round(state.centerX * 100)}%/${Math.round(state.centerY * 100)}%`;
      setMeta(`预览 ${result.width}x${result.height} · 本地位移纹理 · ${result.elapsedMs}ms · ${position}`);
      if (applyButton) applyButton.disabled = false;
      if (mapButton) mapButton.disabled = false;
      applyPreviewTransform();
      updateBadges();
    } catch (error) {
      setStatus(`空间特效预览失败：${error.message}`, "error");
      setMeta("预览失败，请降低强度或重新捕获图像。");
    } finally {
      state.previewBusy = false;
      if (state.pendingPreview) schedulePreviewUpdate();
    }
  }

  async function captureSource() {
    if (modules.license && !modules.license.requireFeature("spaceFx")) {
      throw new Error("空间特效需要授权");
    }
    if (!modules.runtime.isPluginRuntime()) {
      throw new Error("浏览器预览模式下不可捕获 Photoshop 图像");
    }
    const captured = await modules.runtime.callHost("photoshop.captureLicensedSpaceFxPreview", [{
      maxDimension: PREVIEW_CAPTURE_MAX_DIMENSION,
      ignoreSelection: true,
      quality: 92,
      uploadTargetBytes: 18_000_000,
      uploadHardLimitBytes: 24_000_000
    }], { timeoutMs: 60000 });
    if (!captured || !String(captured.dataUrl || "").trim()) {
      throw new Error("Photoshop 未返回可用图像");
    }
    return captured;
  }

  async function recaptureAndPreview() {
    const openButton = getById("btnOpenSpaceFxPanel");
    const recaptureButton = getById("btnSpaceFxRecapture");
    const applyButton = getById("btnSpaceFxApply");
    const mapButton = getById("btnSpaceFxMap");
    [openButton, recaptureButton, applyButton, mapButton].filter(Boolean).forEach((button) => {
      button.disabled = true;
    });
    setStatus("正在捕获当前 Photoshop 图像...", "info");
    setMeta("正在捕获当前图像...");
    try {
      const captured = await captureSource();
      const image = await loadImage(captured.dataUrl);
      state.captured = captured;
      state.sourceImage = image;
      state.hasContent = false;
      const sourceImage = getById("spaceFxSourceImage");
      if (sourceImage) sourceImage.src = captured.dataUrl;
      if (getById("spaceFxInlinePreview")) getById("spaceFxInlinePreview").hidden = false;
      resetPreviewTransform();
      const ready = "已捕获当前文档。按住空格对比原图，应用时按原尺寸生成独立图层。";
      setStatus(modules.i18n?.t("tools.spaceFx.captured", undefined, ready) || ready, "success");
      await updatePreview();
    } catch (error) {
      setStatus(`空间特效捕获失败：${error.message}`, "error");
      setMeta("捕获失败，请确认 Photoshop 中存在打开的文档。");
    } finally {
      if (openButton) openButton.disabled = false;
      if (recaptureButton) recaptureButton.disabled = false;
      updateBadges();
    }
  }

  async function captureFullResolutionSource() {
    if (!state.captured) throw new Error("缺少预览捕获信息");
    const captured = await modules.runtime.callHost("photoshop.captureLicensedSpaceFxSource", [{
      expectedDocumentId: state.captured.documentId,
      ignoreSelection: true
    }], { timeoutMs: 180000 });
    if (!captured || !String(captured.dataUrl || "").trim()) {
      throw new Error("Photoshop 未返回全分辨率图像");
    }
    const expectedBounds = getFullDocumentBounds(state.captured);
    const actualBounds = getFullDocumentBounds(captured);
    if (actualBounds.right !== expectedBounds.right || actualBounds.bottom !== expectedBounds.bottom) {
      throw new Error("Photoshop 文档尺寸已发生变化，请重新捕获后再应用");
    }
    return captured;
  }

  async function openSpaceFxModal() {
    if (modules.license && !modules.license.requireFeature("spaceFx")) return;
    state.open = true;
    setCompareOriginal(false);
    modules.workspace.setModalOpen("spaceFxModal", true);
    syncControls();
    window.requestAnimationFrame(applyPreviewTransform);
    if (!modules.runtime.isPluginRuntime()) {
      setStatus("浏览器预览模式下可查看界面，但不会捕获或写回 Photoshop。", "warn");
      return;
    }
    await recaptureAndPreview();
  }

  function closeSpaceFxModal() {
    state.open = false;
    setCompareOriginal(false);
    modules.workspace.setModalOpen("spaceFxModal", false);
  }

  function resetCurrentPreset() {
    const presetName = PRESETS[state.preset] ? state.preset : "heat";
    state.params = { effect: presetName, ...PRESETS[presetName] };
    state.centerX = 0.5;
    state.centerY = 0.5;
    state.pathPoints = [];
    state.drawMode = false;
    markPathChanged();
    syncControls();
    schedulePreviewUpdate();
    setStatus(`已重置「${getPresetLabel(presetName)}」参数与位置为默认值。`, "info");
  }

  async function placeCanvas(canvas, layerName, opacity = 100, blendMode = "normal", captured = state.captured) {
    if (modules.license && !modules.license.requireFeature("spaceFx")) {
      throw new Error("空间特效需要授权");
    }
    if (!captured) throw new Error("缺少捕获图像信息");
    const bounds = getFullDocumentBounds(captured, state.lastRender && state.lastRender.width, state.lastRender && state.lastRender.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("空间特效 PNG 编码失败");
    const staged = await stageBlobForPlacement(modules.runtime.callHost, blob);
    try {
      return await modules.runtime.callHost("photoshop.placeLicensedSpaceFxResult", [{
        ...staged,
        targetDocumentId: captured.documentId,
        sourceDocumentId: captured.documentId,
        targetBounds: bounds,
        fitMode: "stretch",
        preserveCanvasBounds: true,
        anchorTransparentCanvas: true,
        applyMask: false,
        opacity,
        blendMode,
        layerName
      }], { timeoutMs: 120000 });
    } finally {
      if (staged.transferId) await modules.runtime.callHost("bridge.releaseTransfer", [{ transferId: staged.transferId }]).catch(() => {});
    }
  }

  async function applySpaceFx() {
    if (modules.license && !modules.license.requireFeature("spaceFx")) return;
    const applyButton = getById("btnSpaceFxApply");
    if (!state.captured || !state.sourceImage) {
      setStatus("请先捕获图像并生成预览。", "warn");
      return;
    }
    if (!modules.runtime.isPluginRuntime()) {
      setStatus("浏览器预览模式下不可写回 Photoshop。", "warn");
      return;
    }
    const params = { ...state.params };
    const lightOnly = params.effect === "slash" && params.intensity === 0;
    if (lightOnly && (!params.glow || (!params.core && !params.halo))) {
      const warning = "没有可应用的刀光。请开启切割折射、亮芯或外晕，并检查光效总强度。";
      setStatus(modules.i18n?.t("tools.spaceFx.emptySlash", undefined, warning) || warning, "warn");
      return;
    }
    if (applyButton) applyButton.disabled = true;
    setStatus("正在捕获全分辨率图像...", "info");
    setMeta("正在读取 Photoshop 原始尺寸图像...");
    try {
      const fullCapture = await captureFullResolutionSource();
      const fullImage = await loadImage(fullCapture.dataUrl);
      const source = lightOnly
        ? { width: fullImage.naturalWidth, height: fullImage.naturalHeight }
        : drawImageToImageData(fullImage, 0);
      fullCapture.dataUrl = "";
      fullCapture.base64 = "";
      fullImage.src = "";
      const smokeAsset = String(params.effect || "heat") === "airflow" ? await loadSmokeAsset() : null;
      const renderContext = prepareSpaceFxRenderContext(source.width, source.height, params, smokeAsset);
      const outputCanvas = document.createElement("canvas");
      const label = getPresetLabel(params.effect);

      const layers = [];
      let topLayerName;
      const placeLayer = async (name, blendMode, maxAlpha = 1) => {
        if (maxAlpha > 0.001) {
          const placed = await placeCanvas(outputCanvas, `像素起子 空间特效 - ${label} - ${name}`, 100, blendMode, fullCapture);
          layers.push(name);
          topLayerName = placed?.layerName;
        }
        outputCanvas.width = 1;
        outputCanvas.height = 1;
      };
      if (!lightOnly) {
        setStatus("正在生成全分辨率变形层...", "info");
        await drawWarp(source, outputCanvas, params, renderContext);
        source.imageData = null;
        await placeLayer("变形", "normal");
      }
      if (params.effect === "airflow" && smokeAsset) {
        setStatus("正在生成独立烟雾层...", "info");
        const smoke = renderFieldLayerToCanvas(renderContext, outputCanvas, params, "smoke");
        await placeLayer("烟雾", "normal", smoke.maxAlpha);
      }
      if (params.effect === "slash") {
        for (const [mode, name] of [["halo", "外晕"], ["core", "亮芯"]]) {
          setStatus(`正在生成刀光${name}层...`, "info");
          const layer = await renderSlashLayerToCanvas(renderContext, outputCanvas, params, mode);
          await placeLayer(name, "screen", layer.maxAlpha);
        }
      } else {
        setStatus("正在生成独立光效层...", "info");
        const glow = renderFieldLayerToCanvas(renderContext, outputCanvas, params, "glow");
        await placeLayer("光效", "screen", glow.maxAlpha);
      }
      const layerCount = layers.length;
      if (!layerCount) {
        setStatus("没有可见的光效，请调整刀光位置或强度。", "warn");
        setMeta("未生成图层。");
        return;
      }
      setStatus(topLayerName ? `已生成 ${layerCount} 个独立空间特效图层，当前层：${topLayerName}` : `已生成 ${layerCount} 个独立空间特效图层。`, "success");
      setMeta(`已按原始尺寸应用 ${source.width}x${source.height} · ${layers.join(" / ")}`);
      modules.ui.logToWorkspace(`空间特效已按全分辨率应用：${label}，输出 ${layerCount} 个独立图层。`, "success");
    } catch (error) {
      setStatus(`应用空间特效失败：${error.message}`, "error");
      modules.ui.logToWorkspace(`空间特效应用失败：${error.message}`, "error");
    } finally {
      if (applyButton) applyButton.disabled = false;
    }
  }

  async function applyDisplacementMap() {
    if (modules.license && !modules.license.requireFeature("spaceFx")) return;
    const mapButton = getById("btnSpaceFxMap");
    if (!state.captured || !state.sourceImage) {
      setStatus("请先捕获图像并生成预览。", "warn");
      return;
    }
    if (!modules.runtime.isPluginRuntime()) {
      setStatus("浏览器预览模式下不可写回 Photoshop。", "warn");
      return;
    }
    if (mapButton) mapButton.disabled = true;
    setStatus("正在生成置换图层...", "info");
    try {
      let mapImageData = state.lastRender?.mapImageData;
      if (!mapImageData) {
        const outputCanvas = document.createElement("canvas");
        const result = await renderToCanvas(state.sourceImage, outputCanvas, PREVIEW_CAPTURE_MAX_DIMENSION, state.params);
        mapImageData = result.mapImageData;
      }
      const label = getPresetLabel(state.params.effect);
      const placed = await placeCanvas(imageDataToCanvas(mapImageData), `像素起子 置换图 - ${label}`, 100, "normal");
      setStatus(placed && placed.layerName ? `已生成置换图层：${placed.layerName}` : "已生成置换图层。", "success");
      modules.ui.logToWorkspace(`空间特效置换图已生成：${label}。`, "success");
    } catch (error) {
      setStatus(`生成置换图失败：${error.message}`, "error");
      modules.ui.logToWorkspace(`生成置换图失败：${error.message}`, "error");
    } finally {
      if (mapButton) mapButton.disabled = false;
    }
  }

  function applyPreset(name) {
    if (!PRESETS[name] || state.preset === name) return;
    state.savedParams[state.preset] = state.params;
    state.preset = name;
    state.params = state.savedParams[name] || { effect: name, ...PRESETS[name] };
    syncControls();
    schedulePreviewUpdate();
  }

  function bindPreviewInteractions() {
    const viewport = getById("spaceFxPreviewViewport");
    if (!viewport) return;
    let pan = null;
    const pastDragThreshold = event => Math.hypot(event.clientX - pan.startX, event.clientY - pan.startY) > 3;
    viewport.addEventListener("wheel", (event) => {
      event.preventDefault();
      const factor = event.deltaY > 0 ? 1 / 1.18 : 1.18;
      zoomPreview(state.view.scale * factor, event.clientX, event.clientY);
    }, { passive: false });

    viewport.addEventListener("pointerdown", (event) => {
      if (pan || state.isDrawing) return;
      if (event.button != null && event.button !== 0) return;
      if (event.target && event.target.closest(".space-fx-preview-tools, .studio-compare-hud")) return;
      event.preventDefault();
      if (state.drawMode) {
        viewport.classList.add("is-drawing");
        startDrawPath(event);
        return;
      }
      if ((Number(state.view.scale) || 1) > 1.001) {
        pan = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
          x: state.view.x, y: state.view.y, dragged: false };
        return;
      }
      setCenterFromPointer(event);
    });

    const movePan = (event) => {
      if (state.isDrawing) {
        event.preventDefault();
        continueDrawPath(event);
        return;
      }
      if (!pan || event.pointerId !== pan.pointerId) return;
      event.preventDefault();
      if (!pan.dragged) {
        if (!pastDragThreshold(event)) return;
        pan.dragged = true;
        viewport.classList.add("is-panning");
      }
      state.view.x = pan.x + event.clientX - pan.startX;
      state.view.y = pan.y + event.clientY - pan.startY;
      applyPreviewTransform();
    };

    const endPan = (event) => {
      if (state.isDrawing) {
        event.preventDefault();
        finishDrawPath(event);
        viewport.classList.remove("is-drawing");
        return;
      }
      if (!pan || event.pointerId !== pan.pointerId) return;
      event.preventDefault();
      if (event.type === "pointerup" && !pan.dragged && !pastDragThreshold(event)) setCenterFromPointer(event);
      pan = null;
      viewport.classList.remove("is-panning");
    };

    window.addEventListener("pointermove", movePan, { passive: false });
    window.addEventListener("pointerup", endPan, { passive: false });
    window.addEventListener("pointercancel", endPan, { passive: false });
    window.addEventListener("blur", () => {
      state.isDrawing = false;
      state.activePointerId = null;
      pan = null;
      viewport.classList.remove("is-panning");
      viewport.classList.remove("is-drawing");
    });
    viewport.addEventListener("dblclick", resetPreviewTransform);
  }

  function bindSpaceFxActions() {
    const closeButton = getById("spaceFxModalClose");
    const recaptureButton = getById("btnSpaceFxRecapture");
    const resetButton = getById("btnSpaceFxReset");
    const applyButton = getById("btnSpaceFxApply");
    const mapButton = getById("btnSpaceFxMap");
    const pointButton = getById("btnSpaceFxPointMode");
    const drawButton = getById("btnSpaceFxDraw");
    const clearPathButton = getById("btnSpaceFxClearPath");
    const compareButton = getById("btnSpaceFxCompare");
    if (closeButton) closeButton.addEventListener("click", closeSpaceFxModal);
    if (recaptureButton) {
      recaptureButton.addEventListener("click", () => {
        void recaptureAndPreview();
      });
    }
    if (resetButton) {
      resetButton.addEventListener("click", resetCurrentPreset);
    }
    if (applyButton) {
      applyButton.addEventListener("click", () => {
        void applySpaceFx();
      });
    }
    if (mapButton) {
      mapButton.addEventListener("click", () => {
        void applyDisplacementMap();
      });
    }
    if (pointButton) {
      pointButton.addEventListener("click", () => {
        state.drawMode = false;
        syncControls();
        schedulePreviewUpdate();
        setStatus("定点定位模式：点击预览图放置中心点，滚轮缩放后可拖动查看局部。", "info");
      });
    }
    if (drawButton) {
      drawButton.addEventListener("click", () => {
        state.drawMode = true;
        syncControls();
        schedulePreviewUpdate();
        setStatus("手绘路径模式：在预览图上按住拖一笔生成特效轨迹。", "info");
      });
    }
    if (modules.ui && typeof modules.ui.bindHoldCompareButton === "function") {
      modules.ui.bindHoldCompareButton(compareButton, setCompareOriginal);
    }
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("keydown", (event) => {
        if (!state.open) return;
        if (modules.ui && typeof modules.ui.isEditableTarget === "function" && modules.ui.isEditableTarget(event.target)) return;
        if (event.key === "Escape") {
          event.preventDefault();
          closeSpaceFxModal();
          return;
        }
        if (event.code === "Space" && !event.repeat) {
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
        if (event.code === "Space" && state.compareOriginal) setCompareOriginal(false);
      });
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("blur", () => {
        if (state.compareOriginal) setCompareOriginal(false);
      });
    }
    if (clearPathButton) {
      clearPathButton.addEventListener("click", () => {
        state.pathPoints = [];
        markPathChanged();
        state.isDrawing = false;
        state.activePointerId = null;
        syncControls();
        schedulePreviewUpdate();
        setStatus("已清除手绘路径，恢复模板默认形状。", "info");
      });
    }
    document.addEventListener("click", (event) => {
      if (event.target && event.target.closest("#spaceFxBackdrop")) closeSpaceFxModal();
    });
    document.querySelectorAll("[data-space-fx-preset]").forEach((button) => {
      button.addEventListener("click", () => applyPreset(button.getAttribute("data-space-fx-preset")));
    });
    sliders.forEach(({ prefix }) => {
      const input = getById(`${prefix}Input`);
      if (!input) return;
      input.addEventListener("input", () => {
        readControls();
        schedulePreviewUpdate();
      });
    });
    ["spaceFxGlowColorEnabledInput", "spaceFxGlowColorPickerInput"].forEach((id) => {
      const input = getById(id);
      if (!input) return;
      input.addEventListener("input", () => {
        readControls();
        schedulePreviewUpdate();
      });
      input.addEventListener("change", () => {
        readControls();
        schedulePreviewUpdate();
      });
    });
    document.querySelectorAll("[data-space-fx-zoom]").forEach((button) => {
      button.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
      });
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        const action = String(button.getAttribute("data-space-fx-zoom") || "");
        if (action === "reset") {
          resetPreviewTransform();
          return;
        }
        const viewport = getById("spaceFxPreviewViewport");
        if (!viewport) return;
        const rect = viewport.getBoundingClientRect();
        const factor = action === "in" ? 1.25 : 1 / 1.25;
        zoomPreview(state.view.scale * factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
      });
    });
    bindPreviewInteractions();
    syncControls();
    const viewport = getById("spaceFxPreviewViewport");
    if (typeof ResizeObserver === "function" && viewport) {
      new ResizeObserver(() => {
        if (state.open) applyPreviewTransform();
      }).observe(viewport);
    } else {
      window.addEventListener("resize", applyPreviewTransform);
    }
  }

  modules.spaceFx = {
    bindSpaceFxActions,
    openModal: openSpaceFxModal,
    renderSpaceFxImageData,
    prepareSpaceFxRenderContext
  };
})(window);
