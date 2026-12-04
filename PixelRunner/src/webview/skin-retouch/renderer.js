// Local Smart Skin Retouch engine:
// 1. YCbCr chromatic skin-range mask with +/- eyedropper samples, shadow protection,
//    optional user paint strokes, and fast box feathering.
// 2. High-frequency edge energy gate (Sobel gradient + local variance) to lock eyes,
//    lashes, brows, lips, nostrils, and hair strands crisp.
// 3. Three-band frequency separation using O(1) integral-image Guided Filter
//    (He et al., halo-free edge-preserving smoothing that mimics Mixer Brush on low/mid tones)
//    + targeted mid-frequency blemish/redness anomaly suppression
//    + controllable chrominance tone evenness
//    + fine micro-texture (1-3px pore detail) recovery.

export const SKIN_RETOUCH_PRESETS = Object.freeze([
  {
    id: "natural",
    label: "自然人像",
    labelEn: "Natural Portrait",
    description: "柔和匀净局部光影，完整保留真实毛孔与五官锐度。",
    descriptionEn: "Gentle tone smoothing while preserving natural pores and crisp features.",
    params: {
      strength: 75,
      smoothness: 55,
      blemishRemove: 48,
      textureKeep: 82,
      edgeProtect: 76,
      toneEvenness: 36,
      radius: 14,
      skinTolerance: 52,
      skinHueShift: 0,
      shadowProtect: 42,
      maskFeather: 6
    }
  },
  {
    id: "commercial",
    label: "商业精修",
    labelEn: "Commercial Beauty",
    description: "类似商业高低频 + 混合器画笔手感，去斑匀光同时锁住质感与边界。",
    descriptionEn: "Commercial frequency-separation polish with balanced smoothness and texture.",
    params: {
      strength: 88,
      smoothness: 74,
      blemishRemove: 70,
      textureKeep: 78,
      edgeProtect: 82,
      toneEvenness: 52,
      radius: 18,
      skinTolerance: 55,
      skinHueShift: 0,
      shadowProtect: 40,
      maskFeather: 8
    }
  },
  {
    id: "texture",
    label: "质感保留",
    labelEn: "Texture First",
    description: "重点匀平大块暗沉与红斑，几乎 100% 保留细微肌理与毛孔。",
    descriptionEn: "Evens out blotches and redness while keeping nearly full pore texture.",
    params: {
      strength: 72,
      smoothness: 46,
      blemishRemove: 62,
      textureKeep: 96,
      edgeProtect: 86,
      toneEvenness: 44,
      radius: 16,
      skinTolerance: 50,
      skinHueShift: 0,
      shadowProtect: 46,
      maskFeather: 6
    }
  },
  {
    id: "deep",
    label: "强力匀肤",
    labelEn: "Deep Smooth",
    description: "大幅平滑光影断层与明显瑕疵，适合皮肤粗糙或强顶光人像。",
    descriptionEn: "Stronger low-frequency smoothing and blemish suppression for harsh lighting.",
    params: {
      strength: 95,
      smoothness: 88,
      blemishRemove: 84,
      textureKeep: 64,
      edgeProtect: 78,
      toneEvenness: 62,
      radius: 22,
      skinTolerance: 58,
      skinHueShift: 0,
      shadowProtect: 35,
      maskFeather: 9
    }
  }
]);

export const SKIN_RETOUCH_DEFAULTS = Object.freeze({
  preset: "commercial",
  strength: 88,
  smoothness: 74,
  blemishRemove: 70,
  textureKeep: 78,
  edgeProtect: 82,
  toneEvenness: 52,
  radius: 18,
  skinTolerance: 55,
  skinHueShift: 0,
  shadowProtect: 40,
  maskFeather: 8,
  outputMode: "single", // "single" | "layered"
  includeSamples: [],
  excludeSamples: []
});

function clamp(value, min, max, fallback = min) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function smoothstep(edge0, edge1, x) {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function getSkinRetouchPresets() {
  return SKIN_RETOUCH_PRESETS.map((preset) => ({
    ...preset,
    params: { ...preset.params }
  }));
}

export function rgbToYCbCr(r, g, b) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return { y, cb, cr };
}

export function normalizeSampleList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const r = clamp(item.r, 0, 255, NaN);
    const g = clamp(item.g, 0, 255, NaN);
    const b = clamp(item.b, 0, 255, NaN);
    if (![r, g, b].every(Number.isFinite)) continue;
    const ycc = rgbToYCbCr(r, g, b);
    out.push({
      r: Math.round(r),
      g: Math.round(g),
      b: Math.round(b),
      y: ycc.y,
      cb: ycc.cb,
      cr: ycc.cr,
      x: Number.isFinite(Number(item.x)) ? Number(item.x) : 0,
      yNorm: Number.isFinite(Number(item.yNorm)) ? Number(item.yNorm) : 0
    });
  }
  return out.slice(-16);
}

export function normalizeSkinRetouchParams(raw = {}) {
  const input = raw && typeof raw === "object" ? raw : {};
  const presetId = SKIN_RETOUCH_PRESETS.some((p) => p.id === input.preset) ? input.preset : SKIN_RETOUCH_DEFAULTS.preset;
  const outputMode = input.outputMode === "layered" ? "layered" : "single";
  return {
    preset: presetId,
    strength: clamp(input.strength, 0, 100, SKIN_RETOUCH_DEFAULTS.strength),
    smoothness: clamp(input.smoothness, 0, 100, SKIN_RETOUCH_DEFAULTS.smoothness),
    blemishRemove: clamp(input.blemishRemove, 0, 100, SKIN_RETOUCH_DEFAULTS.blemishRemove),
    textureKeep: clamp(input.textureKeep, 0, 130, SKIN_RETOUCH_DEFAULTS.textureKeep),
    edgeProtect: clamp(input.edgeProtect, 0, 100, SKIN_RETOUCH_DEFAULTS.edgeProtect),
    toneEvenness: clamp(input.toneEvenness, 0, 100, SKIN_RETOUCH_DEFAULTS.toneEvenness),
    radius: clamp(input.radius, 4, 48, SKIN_RETOUCH_DEFAULTS.radius),
    skinTolerance: clamp(input.skinTolerance, 10, 100, SKIN_RETOUCH_DEFAULTS.skinTolerance),
    skinHueShift: clamp(input.skinHueShift, -40, 40, SKIN_RETOUCH_DEFAULTS.skinHueShift),
    shadowProtect: clamp(input.shadowProtect, 0, 100, SKIN_RETOUCH_DEFAULTS.shadowProtect),
    maskFeather: clamp(input.maskFeather, 0, 24, SKIN_RETOUCH_DEFAULTS.maskFeather),
    outputMode,
    includeSamples: normalizeSampleList(input.includeSamples),
    excludeSamples: normalizeSampleList(input.excludeSamples)
  };
}

/**
 * O(1)-per-pixel separable box filter on Float32Array (radius r => window 2r+1).
 */
export function boxFilterFloat(src, width, height, radius, scratch = null, dst = null) {
  const r = Math.max(0, Math.round(radius));
  const total = width * height;
  const out = dst && dst.length === total ? dst : new Float32Array(total);
  if (r <= 0 || width <= 1 || height <= 1) {
    out.set(src);
    return out;
  }
  const tmp = scratch && scratch.length === total ? scratch : new Float32Array(total);
  const invW = 1 / (2 * r + 1);

  // Horizontal pass
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const first = src[row];
    const last = src[row + width - 1];
    let sum = first * (r + 1);
    for (let k = 1; k <= r; k += 1) {
      sum += src[row + Math.min(width - 1, k)];
    }
    tmp[row] = sum * invW;
    for (let x = 1; x < width; x += 1) {
      const addIdx = x + r < width ? x + r : width - 1;
      const subIdx = x - r - 1 >= 0 ? x - r - 1 : 0;
      sum += src[row + addIdx] - src[row + subIdx];
      tmp[row + x] = sum * invW;
    }
  }

  // Vertical pass
  const lastRow = (height - 1) * width;
  for (let x = 0; x < width; x += 1) {
    const first = tmp[x];
    let sum = first * (r + 1);
    for (let k = 1; k <= r; k += 1) {
      sum += tmp[Math.min(height - 1, k) * width + x];
    }
    out[x] = sum * invW;
    for (let y = 1; y < height; y += 1) {
      const addRow = y + r < height ? (y + r) * width : lastRow;
      const subRow = y - r - 1 >= 0 ? (y - r - 1) * width : 0;
      sum += tmp[addRow + x] - tmp[subRow + x];
      out[y * width + x] = sum * invW;
    }
  }

  return out;
}

/**
 * Fast Grayscale-Guided Filter (He et al., TPAMI 2013):
 * Smooths each channel in `channels` guided by `guide` in O(N) time with zero gradient-reversal halos.
 * `guide` and `channels` values are normalized in [0, 1].
 */
function guidedFilterChannels(guide, channels, width, height, radius, eps) {
  const total = width * height;
  const r = Math.max(1, Math.round(radius));
  const scratch = new Float32Array(total);
  const meanI = boxFilterFloat(guide, width, height, r, scratch);

  const ii = new Float32Array(total);
  for (let i = 0; i < total; i += 1) ii[i] = guide[i] * guide[i];
  const meanII = boxFilterFloat(ii, width, height, r, scratch);

  const invVar = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const varI = Math.max(0, meanII[i] - meanI[i] * meanI[i]);
    invVar[i] = 1 / (varI + eps);
  }

  const results = [];
  const ip = new Float32Array(total);
  const aBuf = new Float32Array(total);
  const bBuf = new Float32Array(total);
  const meanP = new Float32Array(total);
  const meanIP = new Float32Array(total);
  const meanA = new Float32Array(total);
  const meanB = new Float32Array(total);

  for (const p of channels) {
    boxFilterFloat(p, width, height, r, scratch, meanP);
    for (let i = 0; i < total; i += 1) ip[i] = guide[i] * p[i];
    boxFilterFloat(ip, width, height, r, scratch, meanIP);

    for (let i = 0; i < total; i += 1) {
      const covIP = meanIP[i] - meanI[i] * meanP[i];
      const a = covIP * invVar[i];
      aBuf[i] = a;
      bBuf[i] = meanP[i] - a * meanI[i];
    }

    boxFilterFloat(aBuf, width, height, r, scratch, meanA);
    boxFilterFloat(bBuf, width, height, r, scratch, meanB);

    const out = new Float32Array(total);
    for (let i = 0; i < total; i += 1) {
      const val = meanA[i] * guide[i] + meanB[i];
      out[i] = val < 0 ? 0 : val > 1 ? 1 : val;
    }
    results.push(out);
  }

  return results;
}

/**
 * Compute High-Frequency Edge Energy Gate in [0, 1]:
 * High values mark dense fine features (eyes, lashes, brows, nostrils, lips, hair strands)
 * so smoothing automatically backs off there.
 */
export function computeFeatureEdgeGate(luma, width, height, scaleFactor = 1) {
  const total = width * height;
  const energy = new Float32Array(total);
  if (width < 3 || height < 3) return energy;

  // 1. Sobel gradient magnitude on luminance
  for (let y = 1; y < height - 1; y += 1) {
    const r0 = (y - 1) * width;
    const r1 = y * width;
    const r2 = (y + 1) * width;
    for (let x = 1; x < width - 1; x += 1) {
      const tl = luma[r0 + x - 1];
      const tc = luma[r0 + x];
      const tr = luma[r0 + x + 1];
      const ml = luma[r1 + x - 1];
      const mr = luma[r1 + x + 1];
      const bl = luma[r2 + x - 1];
      const bc = luma[r2 + x];
      const br = luma[r2 + x + 1];
      const gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.hypot(gx, gy) * 0.25;
      energy[r1 + x] = mag;
    }
  }

  // 2. Local high-frequency density via small neighborhood mean of gradient energy
  // Dense regions (eyelashes, eyebrows, hair, eye edges) accumulate high sustained energy,
  // whereas isolated skin pores remain low.
  const densityRadius = Math.max(2, Math.round(3 * scaleFactor));
  const scratch = new Float32Array(total);
  const density = boxFilterFloat(energy, width, height, densityRadius, scratch);

  const gate = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    // Combine instantaneous crisp edge + neighborhood dense-edge energy.
    // Thresholds target strong facial features (eyes, lashes, brows, nostrils, hairlines)
    // without locking moderate skin blemishes or shading blotches.
    const combined = Math.max(energy[i] * 1.05, density[i] * 1.95);
    gate[i] = smoothstep(0.095, 0.27, combined);
  }

  // Soften gate slightly to avoid abrupt seams right beside eye/lip borders
  const softRadius = Math.max(1, Math.round(1.5 * scaleFactor));
  return boxFilterFloat(gate, width, height, softRadius, scratch);
}

/**
 * Compute continuous skin mask in [0, 1] using rotated YCbCr skin ellipse,
 * optional +/- user color samples, shadow protection, optional paint overlay, and feathering.
 */
export function computeSkinMask(rgba, width, height, params, paintMask = null, scaleFactor = 1) {
  const total = width * height;
  const rawMask = new Float32Array(total);

  // Chromatic ellipse center in (Cb, Cr) shifted gently by skinHueShift
  const hueShiftRad = (params.skinHueShift * Math.PI) / 180;
  const cosShift = Math.cos(hueShiftRad);
  const sinShift = Math.sin(hueShiftRad);

  // Classic multi-tone skin locus in YCbCr (Cb ~ 106, Cr ~ 151)
  const baseCb = 106;
  const baseCr = 151;
  // Tolerance maps 10..100 -> tight (0.52x) to broad (1.65x)
  const tolScale = 0.42 + (params.skinTolerance / 100) * 1.25;
  const rx = 20.5 * tolScale;
  const ry = 17.5 * tolScale;
  const invRx2 = 1 / (rx * rx);
  const invRy2 = 1 / (ry * ry);

  // Rotate ellipse slightly (~-22 deg) to align with real human skin chroma axis
  const ellAngle = -0.38;
  const cosE = Math.cos(ellAngle);
  const sinE = Math.sin(ellAngle);

  // Shadow protection threshold in Y (0..255): 0 -> almost none (10..30), 100 -> strong (62..112)
  const shadowLow = 8 + (params.shadowProtect / 100) * 52;
  const shadowHigh = shadowLow + 34;

  const includeSamples = params.includeSamples || [];
  const excludeSamples = params.excludeSamples || [];
  const sampleChromaRadius = 11 + (params.skinTolerance / 100) * 14;
  const invSampleChroma2 = 1 / (sampleChromaRadius * sampleChromaRadius);
  // Keep negative exclusion tighter and more luminance-aware so excluding a warm wood prop
  // or darker lip color carves out that target cleanly without eating normal cheek skin.
  const excludeChromaRadius = 7.5 + (params.skinTolerance / 100) * 5.5;
  const invExcludeChroma2 = 1 / (excludeChromaRadius * excludeChromaRadius);

  for (let i = 0; i < total; i += 1) {
    const idx = i * 4;
    const a = rgba[idx + 3];
    if (a < 8) {
      rawMask[i] = 0;
      continue;
    }
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];

    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cbRaw = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const crRaw = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

    // Apply hue rotation around neutral (128, 128)
    const dCb0 = cbRaw - 128;
    const dCr0 = crRaw - 128;
    const cb = 128 + dCb0 * cosShift - dCr0 * sinShift;
    const cr = 128 + dCb0 * sinShift + dCr0 * cosShift;

    // Distance in rotated skin chroma ellipse
    const dx = cb - baseCb;
    const dy = cr - baseCr;
    const ex = dx * cosE - dy * sinE;
    const ey = dx * sinE + dy * cosE;
    const distSq = ex * ex * invRx2 + ey * ey * invRy2;

    // Soft falloff inside/outside ellipse
    let skinScore = 1 - smoothstep(0.68, 1.48, distSq);

    // Require minimum warmth/chroma unless user explicitly sampled neutral-ish skin
    const chroma = Math.hypot(dCb0, dCr0);
    const minChromaWeight = smoothstep(3.5, 11.5, chroma);
    skinScore *= minChromaWeight;

    // Protect deep darks (pupils, eyelashes, black hair) and blown pure specular white
    const lumaWeight = smoothstep(shadowLow, shadowHigh, y) * (1 - smoothstep(245, 255, y) * 0.55);
    skinScore *= lumaWeight;

    // Positive user eyedropper samples expand the selected skin range cleanly
    for (let s = 0; s < includeSamples.length; s += 1) {
      const sample = includeSamples[s];
      const scb = cbRaw - sample.cb;
      const scr = crRaw - sample.cr;
      const sy = (y - sample.y) * 0.28;
      const sDistSq = (scb * scb + scr * scr + sy * sy) * invSampleChroma2;
      const sScore = 1 - smoothstep(0.45, 1.35, sDistSq);
      if (sScore > skinScore) skinScore = sScore;
    }

    // Negative user eyedropper samples carve out unwanted backgrounds/clothes/hair/lips
    for (let s = 0; s < excludeSamples.length; s += 1) {
      const sample = excludeSamples[s];
      const scb = cbRaw - sample.cb;
      const scr = crRaw - sample.cr;
      const sy = (y - sample.y) * 0.55;
      const eDistSq = (scb * scb + scr * scr + sy * sy) * invExcludeChroma2;
      const suppress = 1 - smoothstep(0.32, 1.15, eDistSq);
      skinScore *= (1 - suppress);
    }

    // Optional manual brush refinement mask: Float32Array in [-1, 1]
    // +1 forces include, -1 forces exclude, 0 keeps automatic skin score.
    if (paintMask && paintMask.length === total) {
      const delta = paintMask[i];
      if (delta > 0) {
        skinScore = skinScore + (1 - skinScore) * Math.min(1, delta);
      } else if (delta < 0) {
        skinScore = skinScore * (1 - Math.min(1, -delta));
      }
    }

    rawMask[i] = skinScore < 0 ? 0 : skinScore > 1 ? 1 : skinScore;
  }

  const featherRadius = Math.round(params.maskFeather * scaleFactor);
  if (featherRadius <= 0) return rawMask;
  const scratch = new Float32Array(total);
  const feathered = boxFilterFloat(rawMask, width, height, featherRadius, scratch);

  // Prevent mask feathering from bleeding across sharp dark features (eyelashes, pupils, hair).
  if (params.shadowProtect > 0) {
    const hardShadowLow = shadowLow * 0.85;
    const hardShadowHigh = shadowLow + 18;
    for (let i = 0; i < total; i += 1) {
      const idx = i * 4;
      const y = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      const darkGuard = smoothstep(hardShadowLow, hardShadowHigh, y);
      // Allow explicit positive paint overrides to supersede dark guard
      if (paintMask && paintMask.length === total && paintMask[i] > 0.25) continue;
      feathered[i] *= darkGuard;
    }
  }
  return feathered;
}

/**
 * Sample average RGB around a normalized coordinate (nx, ny in [0, 1]) in an ImageData.
 */
export function sampleAverageRgbAtNormalized(sourceImageData, nx, ny, halfWindow = 2) {
  const width = sourceImageData.width;
  const height = sourceImageData.height;
  const data = sourceImageData.data;
  const cx = Math.max(0, Math.min(width - 1, Math.round(nx * (width - 1))));
  const cy = Math.max(0, Math.min(height - 1, Math.round(ny * (height - 1))));
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  for (let dy = -halfWindow; dy <= halfWindow; dy += 1) {
    const py = cy + dy;
    if (py < 0 || py >= height) continue;
    for (let dx = -halfWindow; dx <= halfWindow; dx += 1) {
      const px = cx + dx;
      if (px < 0 || px >= width) continue;
      const idx = (py * width + px) * 4;
      rSum += data[idx];
      gSum += data[idx + 1];
      bSum += data[idx + 2];
      count += 1;
    }
  }
  if (!count) return { r: 180, g: 140, b: 120, x: nx, yNorm: ny };
  return {
    r: Math.round(rSum / count),
    g: Math.round(gSum / count),
    b: Math.round(bSum / count),
    x: nx,
    yNorm: ny
  };
}

/**
 * Core three-band edge-preserving skin retouch render on an ImageData-like object
 * `{ width, height, data: Uint8ClampedArray }`.
 *
 * Returns:
 * - `effect`: full composited result (masked to skin & protected features)
 * - `retouchedUnmasked`: full retouched RGB (ideal for single-layer + real PS Layer Mask output!)
 * - `lowLayer`: smoothed low-frequency RGB (for layered PS output)
 * - `highLayer`: 128-centered Linear Light high-frequency texture RGB (for layered PS output)
 * - `skinMask`: Float32Array [0, 1] skin range mask
 * - `edgeGate`: Float32Array [0, 1] feature/edge protection map
 * - `effectiveMask`: Float32Array [0, 1] final blend mask (skinMask * (1 - edgeProtect * edgeGate))
 */
export function renderSkinRetouch(source, rawParams = {}, options = {}) {
  const width = Math.max(1, Number(source && source.width) || 1);
  const height = Math.max(1, Number(source && source.height) || 1);
  const srcData = source.data;
  const total = width * height;
  const params = normalizeSkinRetouchParams(rawParams);
  const paintMask = options.paintMask || null;
  const includeLayers = options.includeLayers === true;

  // Scale spatial radii proportionally relative to a 1600px reference long edge so
  // preview and full-resolution Photoshop output match visually at any megapixel count!
  const longEdge = Math.max(width, height);
  const scaleFactor = clamp(longEdge / 1600, 0.35, 4.0, 1);

  // Extract normalized [0, 1] RGB & luma
  const rCh = new Float32Array(total);
  const gCh = new Float32Array(total);
  const bCh = new Float32Array(total);
  const luma = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const idx = i * 4;
    const r = srcData[idx] / 255;
    const g = srcData[idx + 1] / 255;
    const b = srcData[idx + 2] / 255;
    rCh[i] = r;
    gCh[i] = g;
    bCh[i] = b;
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  // 1. Skin color mask + High-frequency feature protection gate
  const skinMask = computeSkinMask(srcData, width, height, params, paintMask, scaleFactor);
  const edgeGate = computeFeatureEdgeGate(luma, width, height, scaleFactor);

  const edgeProtectWeight = (params.edgeProtect / 100) * 0.96;
  const strengthFactor = params.strength / 100;
  const smoothnessFactor = params.smoothness / 100;
  const blemishFactor = params.blemishRemove / 100;
  const textureFactor = params.textureKeep / 100;
  const toneEvenFactor = (params.toneEvenness / 100) * 0.78;

  // 2. Band 1 — Fine micro-texture separation (1-3px pores & crisp micro detail)
  // Guided filter with small radius & tight epsilon cleanly lifts pore-scale texture
  // without ringing around eyelashes or lips.
  const fineRadius = Math.max(1, Math.round(clamp(params.radius * 0.16, 1.5, 4.5, 2.5) * scaleFactor));
  const fineEps = 0.0045;
  const [fineR, fineG, fineB] = guidedFilterChannels(luma, [rCh, gCh, bCh], width, height, fineRadius, fineEps);

  // 3. Band 2 — Mid-frequency edge-preserving Mixer-Brush smoothing
  // Larger radius smooths blotches and uneven local shading (var ~ 0.005..0.018);
  // strong facial boundaries (eyes, lashes, brows, hairlines: var ~ 0.10..0.22) remain crisp.
  const midRadius = Math.max(4, Math.round(params.radius * scaleFactor));
  const edgeTightness = 1 - (params.edgeProtect / 100) * 0.52; // 0.48 (strict) .. 1.0 (loose)
  const midEps = (0.018 + smoothnessFactor * 0.046 + blemishFactor * 0.022) * edgeTightness;
  const [smoothR, smoothG, smoothB] = guidedFilterChannels(
    luma,
    [fineR, fineG, fineB],
    width,
    height,
    midRadius,
    midEps
  );

  // 4. Reconstruct retouched pixels per-pixel:
  //    - Mid-frequency residual D = fine - smooth contains blotches, acne marks, uneven light.
  //    - High-frequency residual H = orig - fine contains fine pores & realistic skin grain.
  const effectData = new Uint8ClampedArray(total * 4);
  const unmaskedData = includeLayers ? new Uint8ClampedArray(total * 4) : null;
  const lowData = includeLayers ? new Uint8ClampedArray(total * 4) : null;
  const highData = includeLayers ? new Uint8ClampedArray(total * 4) : null;
  const effectiveMask = new Float32Array(total);

  // How much mid-frequency uneven shading is retained globally by smoothness slider
  const baseMidKeep = 1 - smoothnessFactor * 0.82;

  for (let i = 0; i < total; i += 1) {
    const idx = i * 4;
    const origR = rCh[i];
    const origG = gCh[i];
    const origB = bCh[i];
    const alpha = srcData[idx + 3];

    const fR = fineR[i];
    const fG = fineG[i];
    const fB = fineB[i];

    const sR = smoothR[i];
    const sG = smoothG[i];
    const sB = smoothB[i];

    // Mid-frequency residual (blotches, shadows, redness spots)
    const dR = fR - sR;
    const dG = fG - sG;
    const dB = fB - sB;
    const dY = 0.299 * dR + 0.587 * dG + 0.114 * dB;
    const dRedness = (dR - dG);

    // Targeted blemish anomaly detector:
    // Activates specifically on localized dark dips (dY < 0) and reddish acne/spot spikes (dR - dG > 0),
    // leaving positive cheekbone highlights and normal gentle gradients untouched.
    const darkSpot = dY < -0.008 ? smoothstep(0.008, 0.095, -dY) : 0;
    const redSpot = dRedness > 0.008 ? smoothstep(0.008, 0.085, dRedness) : 0;
    const blemishAnomaly = Math.min(1, Math.max(darkSpot, redSpot * 0.95));

    // Combine general low-frequency smoothness + targeted blemish suppression
    const midKeep = Math.max(0, baseMidKeep * (1 - blemishFactor * 0.92 * blemishAnomaly));
    let baseR = sR + dR * midKeep;
    let baseG = sG + dG * midKeep;
    let baseB = sB + dB * midKeep;

    // Optional chrominance-only tone evenness (evens reddish/greenish skin patches without flattening luma)
    if (toneEvenFactor > 0.001) {
      const baseY = 0.299 * baseR + 0.587 * baseG + 0.114 * baseB;
      const smoothY = 0.299 * sR + 0.587 * sG + 0.114 * sB;
      const targetR = baseY + (sR - smoothY);
      const targetG = baseY + (sG - smoothY);
      const targetB = baseY + (sB - smoothY);
      baseR += (targetR - baseR) * toneEvenFactor;
      baseG += (targetG - baseG) * toneEvenFactor;
      baseB += (targetB - baseB) * toneEvenFactor;
    }

    // Fine micro-texture (1-3px pores) — attenuate slightly on detected blemishes so spots don't leave crust
    const hR = origR - fR;
    const hG = origG - fG;
    const hB = origB - fB;
    const localTextureKeep = textureFactor * (1 - blemishFactor * 0.42 * blemishAnomaly);

    const retR = Math.max(0, Math.min(1, baseR + hR * localTextureKeep));
    const retG = Math.max(0, Math.min(1, baseG + hG * localTextureKeep));
    const retB = Math.max(0, Math.min(1, baseB + hB * localTextureKeep));

    // Effective blend weight = skinMask * featureEdgeProtection * overall strength
    const edgeAllow = 1 - edgeProtectWeight * edgeGate[i];
    const maskW = Math.max(0, Math.min(1, skinMask[i] * edgeAllow));
    effectiveMask[i] = maskW;
    const blendW = maskW * strengthFactor;

    const outR = origR + (retR - origR) * blendW;
    const outG = origG + (retG - origG) * blendW;
    const outB = origB + (retB - origB) * blendW;

    effectData[idx] = Math.round(outR * 255);
    effectData[idx + 1] = Math.round(outG * 255);
    effectData[idx + 2] = Math.round(outB * 255);
    effectData[idx + 3] = alpha;

    if (includeLayers) {
      // Unmasked retouched RGB (weighted only by strengthFactor & edgeAllow, while skinMask goes into PS Layer Mask!)
      const layerW = edgeAllow * strengthFactor;
      const uR = origR + (retR - origR) * layerW;
      const uG = origG + (retG - origG) * layerW;
      const uB = origB + (retB - origB) * layerW;
      unmaskedData[idx] = Math.round(uR * 255);
      unmaskedData[idx + 1] = Math.round(uG * 255);
      unmaskedData[idx + 2] = Math.round(uB * 255);
      unmaskedData[idx + 3] = alpha;

      // Low-frequency smoothed layer (for layered Frequency Separation output)
      const lR = Math.max(0, Math.min(1, origR + (baseR - origR) * layerW));
      const lG = Math.max(0, Math.min(1, origG + (baseG - origG) * layerW));
      const lB = Math.max(0, Math.min(1, origB + (baseB - origB) * layerW));
      lowData[idx] = Math.round(lR * 255);
      lowData[idx + 1] = Math.round(lG * 255);
      lowData[idx + 2] = Math.round(lB * 255);
      lowData[idx + 3] = alpha;

      // High-frequency Linear Light layer: 0.5 + (retouched - low) / 2
      // In Photoshop Linear Light: result = low + 2 * high - 1 === uR/uG/uB!
      const hfR = Math.max(0, Math.min(1, 0.5 + (uR - lR) * 0.5));
      const hfG = Math.max(0, Math.min(1, 0.5 + (uG - lG) * 0.5));
      const hfB = Math.max(0, Math.min(1, 0.5 + (uB - lB) * 0.5));
      highData[idx] = Math.round(hfR * 255);
      highData[idx + 1] = Math.round(hfG * 255);
      highData[idx + 2] = Math.round(hfB * 255);
      highData[idx + 3] = alpha;
    }
  }

  return {
    width,
    height,
    params,
    effect: { width, height, data: effectData },
    retouchedUnmasked: unmaskedData ? { width, height, data: unmaskedData } : null,
    lowLayer: lowData ? { width, height, data: lowData } : null,
    highLayer: highData ? { width, height, data: highData } : null,
    skinMask,
    edgeGate,
    effectiveMask
  };
}

/**
 * Render visualization overlays for the preview canvas:
 * - "skinMask": translucent ruby/rose overlay showing selected skin range
 * - "edgeProtect": cyan highlight showing protected high-frequency features (eyes/brows/hair)
 */
export function renderSkinRetouchOverlay(source, renderResult, overlayMode = "skinMask") {
  const width = source.width;
  const height = source.height;
  const srcData = source.data;
  const total = width * height;
  const out = new Uint8ClampedArray(total * 4);
  const mask = overlayMode === "edgeProtect" ? renderResult.edgeGate : renderResult.skinMask;

  for (let i = 0; i < total; i += 1) {
    const idx = i * 4;
    const r = srcData[idx];
    const g = srcData[idx + 1];
    const b = srcData[idx + 2];
    const m = mask[i];

    if (overlayMode === "edgeProtect") {
      // Cyan glow on protected feature borders
      const tint = m * 0.72;
      out[idx] = Math.round(r * (1 - tint) + 28 * tint);
      out[idx + 1] = Math.round(g * (1 - tint) + 228 * tint);
      out[idx + 2] = Math.round(b * (1 - tint) + 255 * tint);
    } else {
      // Soft rose/ruby mask overlay on selected skin area
      const tint = m * 0.56;
      out[idx] = Math.round(r * (1 - tint) + 255 * tint);
      out[idx + 1] = Math.round(g * (1 - tint) + 64 * tint);
      out[idx + 2] = Math.round(b * (1 - tint) + 128 * tint);
    }
    out[idx + 3] = srcData[idx + 3];
  }

  return { width, height, data: out };
}

/**
 * Build an alpha-channel RGBA buffer from a Float32Array [0, 1] mask for Photoshop Layer Mask placement.
 * Anchors the 4 corner pixels with alpha >= 1 so Photoshop preserves exact full-canvas bounds on placeEvent.
 */
export function buildPlacementMaskImageData(mask, width, height) {
  const total = width * height;
  const data = new Uint8ClampedArray(total * 4);
  for (let i = 0; i < total; i += 1) {
    const idx = i * 4;
    const a = Math.max(0, Math.min(255, Math.round((mask[i] || 0) * 255)));
    data[idx] = 255;
    data[idx + 1] = 255;
    data[idx + 2] = 255;
    data[idx + 3] = a;
  }
  // Anchor 4 corners with alpha >= 1 so Photoshop placeEvent does not trim transparent margins.
  if (width >= 2 && height >= 2) {
    const corners = [0, width - 1, (height - 1) * width, height * width - 1];
    for (const c of corners) {
      const idx = c * 4 + 3;
      if (data[idx] === 0) data[idx] = 1;
    }
  }
  return { width, height, data };
}
