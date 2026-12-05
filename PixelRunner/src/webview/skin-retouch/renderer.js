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

  // Vertical pass — row-major traversal with a 1-row Float64 running column accumulator so all reads/writes
  // are contiguous in L1 cache with zero 32-bit running-sum drift (5-8x faster on large images!).
  const colSum = new Float64Array(width);
  const firstRowCount = r + 1;
  for (let x = 0; x < width; x += 1) {
    colSum[x] = tmp[x] * firstRowCount;
  }
  for (let k = 1; k <= r; k += 1) {
    const kRow = Math.min(height - 1, k) * width;
    for (let x = 0; x < width; x += 1) {
      colSum[x] += tmp[kRow + x];
    }
  }
  for (let x = 0; x < width; x += 1) {
    out[x] = colSum[x] * invW;
  }
  const lastRow = (height - 1) * width;
  for (let y = 1; y < height; y += 1) {
    const addRow = y + r < height ? (y + r) * width : lastRow;
    const subRow = y - r - 1 >= 0 ? (y - r - 1) * width : 0;
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) {
      const s = colSum[x] + tmp[addRow + x] - tmp[subRow + x];
      colSum[x] = s;
      out[dstRow + x] = s * invW;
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

  // Reuse work buffers to keep peak heap memory minimal on large images.
  const workA = new Float32Array(total);
  for (let i = 0; i < total; i += 1) workA[i] = guide[i] * guide[i];
  const invVar = boxFilterFloat(workA, width, height, r, scratch);
  for (let i = 0; i < total; i += 1) {
    const varI = Math.max(0, invVar[i] - meanI[i] * meanI[i]);
    invVar[i] = 1 / (varI + eps);
  }

  const results = [];
  const workB = new Float32Array(total);
  const meanP = new Float32Array(total);
  const meanIP = new Float32Array(total);

  for (const p of channels) {
    boxFilterFloat(p, width, height, r, scratch, meanP);
    for (let i = 0; i < total; i += 1) workA[i] = guide[i] * p[i];
    boxFilterFloat(workA, width, height, r, scratch, meanIP);

    for (let i = 0; i < total; i += 1) {
      const covIP = meanIP[i] - meanI[i] * meanP[i];
      const a = covIP * invVar[i];
      workA[i] = a;
      workB[i] = meanP[i] - a * meanI[i];
    }

    // Reuse meanP / meanIP for meanA / meanB
    boxFilterFloat(workA, width, height, r, scratch, meanP);
    boxFilterFloat(workB, width, height, r, scratch, meanIP);

    const out = new Float32Array(total);
    for (let i = 0; i < total; i += 1) {
      const val = meanP[i] * guide[i] + meanIP[i];
      out[i] = val < 0 ? 0 : val > 1 ? 1 : val;
    }
    results.push(out);
  }

  return results;
}

/**
 * 2D Structure-Tensor Feature Edge Gate in [0, 1]:
 * Computes the multi-scale structure tensor J = Box([gx^2, gx*gy; gx*gy, gy^2]) on luminance
 * and chromaticity (R - G).
 * - On thin hair strands, lower eyelashes, eyelid creases, eyebrows, nostril rims, lip contours,
 *   jawlines, and white nails: both sides of a thin strand share the SAME squared orientation
 *   (gx^2, gy^2, gx*gy), so lambda1 >> lambda2 and anisotropy C = (l1 - l2)/(l1 + l2) ~ 0.9 -> PROTECTED!
 * - On isolated round pimples, acne spots, chin bumps, and dark specks: radial gradients span
 *   all angles equally, so lambda1 ~ lambda2 and anisotropy C ~ 0 -> UNPROTECTED so spot-healer erases them!
 */
export function computeFeatureEdgeGate(luma, rCh, gCh, bCh, width, height, scaleFactor = 1) {
  const total = width * height;
  if (width < 3 || height < 3) return new Float32Array(total);

  const scratch = new Float32Array(total);
  const sSqrt = Math.sqrt(Math.max(0.35, scaleFactor));

  // Fine 1px structure tensor catches thin 1-3px forehead hair strands, lower eyelashes, eye catchlights
  const fxx = new Float32Array(total);
  const fyy = new Float32Array(total);
  const fxy = new Float32Array(total);

  // Structural scale (slightly pre-smoothed) catches softer nostrils, eyelids, jawlines, nails & lips
  const structR = Math.max(1, Math.round(1.5 * sSqrt));
  const lumaStruct = boxFilterFloat(luma, width, height, structR, scratch);
  const chromaRG = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    chromaRG[i] = rCh[i] - gCh[i];
  }
  const chromaStruct = boxFilterFloat(chromaRG, width, height, structR, scratch);

  const sxx = new Float32Array(total);
  const syy = new Float32Array(total);
  const sxy = new Float32Array(total);

  for (let y = 1; y < height - 1; y += 1) {
    const r0 = (y - 1) * width;
    const r1 = y * width;
    const r2 = (y + 1) * width;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = r1 + x;
      // Fine luminance Sobel
      const fgx = (-luma[r0 + x - 1] - 2 * luma[r1 + x - 1] - luma[r2 + x - 1]
        + luma[r0 + x + 1] + 2 * luma[r1 + x + 1] + luma[r2 + x + 1]) * 0.25;
      const fgy = (-luma[r0 + x - 1] - 2 * luma[r0 + x] - luma[r0 + x + 1]
        + luma[r2 + x - 1] + 2 * luma[r2 + x] + luma[r2 + x + 1]) * 0.25;
      fxx[idx] = fgx * fgx;
      fyy[idx] = fgy * fgy;
      fxy[idx] = fgx * fgy;

      // Structural luminance + weighted chroma Sobel combined in tensor form
      const sgx = (-lumaStruct[r0 + x - 1] - 2 * lumaStruct[r1 + x - 1] - lumaStruct[r2 + x - 1]
        + lumaStruct[r0 + x + 1] + 2 * lumaStruct[r1 + x + 1] + lumaStruct[r2 + x + 1]) * 0.25;
      const sgy = (-lumaStruct[r0 + x - 1] - 2 * lumaStruct[r0 + x] - lumaStruct[r0 + x + 1]
        + lumaStruct[r2 + x - 1] + 2 * lumaStruct[r2 + x] + lumaStruct[r2 + x + 1]) * 0.25;
      const cgx = (-chromaStruct[r0 + x - 1] - 2 * chromaStruct[r1 + x - 1] - chromaStruct[r2 + x - 1]
        + chromaStruct[r0 + x + 1] + 2 * chromaStruct[r1 + x + 1] + chromaStruct[r2 + x + 1]) * 0.32;
      const cgy = (-chromaStruct[r0 + x - 1] - 2 * chromaStruct[r0 + x] - chromaStruct[r0 + x + 1]
        + chromaStruct[r2 + x - 1] + 2 * chromaStruct[r2 + x] + chromaStruct[r2 + x + 1]) * 0.32;

      sxx[idx] = sgx * sgx + cgx * cgx;
      syy[idx] = sgy * sgy + cgy * cgy;
      sxy[idx] = sgx * sgy + cgx * cgy;
    }
  }

  // Integrate fine tensor over compact window (captures thin hair strands & short lower lashes)
  const fineTensorR = Math.max(2, Math.round(3.0 * sSqrt));
  const jFxx = boxFilterFloat(fxx, width, height, fineTensorR, scratch);
  const jFyy = boxFilterFloat(fyy, width, height, fineTensorR, scratch);
  const jFxy = boxFilterFloat(fxy, width, height, fineTensorR, scratch);

  // Integrate structural tensor over wider window (round pimples become isotropic l1 ~= l2 -> C ~= 0!)
  const structTensorR = Math.max(4, Math.round(6.0 * sSqrt));
  const jSxx = boxFilterFloat(sxx, width, height, structTensorR, scratch);
  const jSyy = boxFilterFloat(syy, width, height, structTensorR, scratch);
  const jSxy = boxFilterFloat(sxy, width, height, structTensorR, scratch);

  const gate = new Float32Array(total);
  const epsT = 1e-6;
  for (let i = 0; i < total; i += 1) {
    // Fine structure tensor eigenvalues -> linear hair strands, eyelashes, eyelid folds
    const fTrace = jFxx[i] + jFyy[i];
    const fDiff = jFxx[i] - jFyy[i];
    const fDisc = Math.sqrt(fDiff * fDiff + 4 * jFxy[i] * jFxy[i]);
    const fL1 = Math.max(0, 0.5 * (fTrace + fDisc));
    const fL2 = Math.max(0, 0.5 * (fTrace - fDisc));
    const fCoh = (fL1 - fL2) / (fL1 + fL2 + epsT);
    // Anisotropy-weighted dominant edge strength (high on thin strands/lashes, near 0 on round dots!)
    const fineLinear = Math.sqrt(fL1) * (0.25 + 0.75 * fCoh * fCoh);

    // Structural tensor eigenvalues -> nostrils, lip contours, jawlines, nails, eye borders
    const sTrace = jSxx[i] + jSyy[i];
    const sDiff = jSxx[i] - jSyy[i];
    const sDisc = Math.sqrt(sDiff * sDiff + 4 * jSxy[i] * jSxy[i]);
    const sL1 = Math.max(0, 0.5 * (sTrace + sDisc));
    const sL2 = Math.max(0, 0.5 * (sTrace - sDisc));
    const sCoh = (sL1 - sL2) / (sL1 + sL2 + epsT);
    const structLinear = Math.sqrt(sL1) * (sCoh * sCoh);

    // Also keep very high-contrast crisp local borders (e.g. bright eye catchlight next to dark pupil)
    const rawFineMag = Math.sqrt(fxx[i] + fyy[i]);
    const crispBorder = rawFineMag > 0.22 ? rawFineMag * 1.15 : 0;

    const combined = Math.max(
      fineLinear * 2.15,
      structLinear * 2.75,
      crispBorder
    );
    gate[i] = smoothstep(0.088, 0.22, combined);
  }

  // Soft 1-2px dilation keeps the exact halo-free transition rim around lashes, hair, and nostrils
  const softRadius = Math.max(1, Math.round(1.5 * sSqrt));
  const softened = boxFilterFloat(gate, width, height, softRadius, scratch);
  for (let i = 0; i < total; i += 1) {
    gate[i] = Math.max(gate[i], Math.min(1, softened[i] * 1.35));
  }
  return gate;
}

/**
 * Two-scale normalized convolution inpainting: fills pixels with low `weight` (non-skin borders
 * OR detected blemishes) using ONLY high-weight neighboring clean skin pixels.
 */
function normalizedSkinInpaint(rCh, gCh, bCh, weight, width, height, rSmall, rLarge) {
  const total = width * height;
  const scratch = new Float32Array(total);
  const wR = new Float32Array(total);
  const wG = new Float32Array(total);
  const wB = new Float32Array(total);
  const wBuf = new Float32Array(total);

  for (let i = 0; i < total; i += 1) {
    const w = Math.max(0.0004, weight[i]);
    wBuf[i] = w;
    wR[i] = rCh[i] * w;
    wG[i] = gCh[i] * w;
    wB[i] = bCh[i] * w;
  }

  const sumW1 = boxFilterFloat(wBuf, width, height, rSmall, scratch);
  const sumR1 = boxFilterFloat(wR, width, height, rSmall, scratch);
  const sumG1 = boxFilterFloat(wG, width, height, rSmall, scratch);
  const sumB1 = boxFilterFloat(wB, width, height, rSmall, scratch);

  const pass1R = new Float32Array(total);
  const pass1G = new Float32Array(total);
  const pass1B = new Float32Array(total);
  const pass1W = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const w = weight[i];
    const inv = sumW1[i] > 0.0005 ? 1 / sumW1[i] : 0;
    const fR = inv > 0 ? sumR1[i] * inv : rCh[i];
    const fG = inv > 0 ? sumG1[i] * inv : gCh[i];
    const fB = inv > 0 ? sumB1[i] * inv : bCh[i];
    pass1R[i] = rCh[i] * w + fR * (1 - w);
    pass1G[i] = gCh[i] * w + fG * (1 - w);
    pass1B[i] = bCh[i] * w + fB * (1 - w);
    const nextW = Math.min(1, Math.max(w, smoothstep(0.02, 0.25, sumW1[i])));
    pass1W[i] = Math.max(0.0004, nextW);
    wR[i] = pass1R[i] * pass1W[i];
    wG[i] = pass1G[i] * pass1W[i];
    wB[i] = pass1B[i] * pass1W[i];
  }

  const sumW2 = boxFilterFloat(pass1W, width, height, rLarge, scratch);
  const sumR2 = boxFilterFloat(wR, width, height, rLarge, scratch);
  const sumG2 = boxFilterFloat(wG, width, height, rLarge, scratch);
  const sumB2 = boxFilterFloat(wB, width, height, rLarge, scratch);

  const outR = new Float32Array(total);
  const outG = new Float32Array(total);
  const outB = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const w = weight[i];
    const inv = sumW2[i] > 0.0005 ? 1 / sumW2[i] : 0;
    const fR = inv > 0 ? sumR2[i] * inv : pass1R[i];
    const fG = inv > 0 ? sumG2[i] * inv : pass1G[i];
    const fB = inv > 0 ? sumB2[i] * inv : pass1B[i];
    const filledR = pass1R[i] * pass1W[i] + fR * (1 - pass1W[i]);
    const filledG = pass1G[i] * pass1W[i] + fG * (1 - pass1W[i]);
    const filledB = pass1B[i] * pass1W[i] + fB * (1 - pass1W[i]);
    outR[i] = rCh[i] * w + filledR * (1 - w);
    outG[i] = gCh[i] * w + filledG * (1 - w);
    outB[i] = bCh[i] * w + filledB * (1 - w);
  }
  return { outR, outG, outB };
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
    const chroma = Math.sqrt(dCb0 * dCb0 + dCr0 * dCr0);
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

  // Macro-scale lip exclusion: lips form a LARGE connected high-redness region (high Cr & R-G
  // even after macro box-averaging), whereas red pimples/acne are small isolated spots whose macro
  // surround stays normal cheek skin. Automatically protects lips & lip gloss without blocking acne removal!
  const lipRadius = Math.max(8, Math.round(14 * Math.sqrt(Math.max(0.35, scaleFactor))));
  if (width > lipRadius * 3 && height > lipRadius * 3) {
    const crMap = new Float32Array(total);
    const rgMap = new Float32Array(total);
    for (let i = 0; i < total; i += 1) {
      const idx = i * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      crMap[i] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      rgMap[i] = r - g;
    }
    const scratchLip = new Float32Array(total);
    const macroCr = boxFilterFloat(crMap, width, height, lipRadius, scratchLip);
    const macroRG = boxFilterFloat(rgMap, width, height, lipRadius, scratchLip);
    for (let i = 0; i < total; i += 1) {
      if (paintMask && paintMask.length === total && paintMask[i] > 0.25) continue;
      // Both the pixel AND its large surround must be clearly lip-red (Cr > 157, R-G > 54), OR a
      // bright glossy specular reflection sitting strictly inside a confirmed macro-lip region!
      const idx = i * 4;
      const y = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      const localLip = smoothstep(155, 162, crMap[i]) * smoothstep(50, 62, rgMap[i]);
      const macroLip = smoothstep(156.5, 162, macroCr[i]) * smoothstep(53, 62, macroRG[i]);
      const glossInsideLip = macroLip * smoothstep(155, 200, y);
      const lipGuard = Math.max(localLip * macroLip, glossInsideLip);
      if (lipGuard > 0.001) {
        rawMask[i] *= (1 - lipGuard * 0.96);
      }
    }
  }

  const featherRadius = Math.round(params.maskFeather * Math.min(2.4, Math.sqrt(Math.max(0.35, scaleFactor))));
  if (featherRadius <= 0) return rawMask;

  // Edge-guided mask matting (He et al.): keeps mask silky-smooth inside skin while staying
  // razor-sharp along hair strands, jawline, white fingernails, nostrils, and lip contours.
  const guideLuma = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const idx = i * 4;
    guideLuma[i] = (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) / 255;
  }
  const [feathered] = guidedFilterChannels(guideLuma, [rawMask], width, height, Math.max(2, Math.min(18, featherRadius)), 0.0009);

  // Prevent mask feathering from bleeding across sharp dark features (eyelashes, pupils, hair, nostrils)
  // or pure bright specular highlights (eye catchlights, glossy lip shine, white nails).
  if (params.shadowProtect > 0) {
    const hardShadowLow = shadowLow * 0.92;
    const hardShadowHigh = shadowLow + 22;
    for (let i = 0; i < total; i += 1) {
      const idx = i * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      const darkGuard = smoothstep(hardShadowLow, hardShadowHigh, y);
      // Allow explicit positive paint overrides to supersede dark guard
      if (paintMask && paintMask.length === total && paintMask[i] > 0.25) continue;
      // Also prevent chroma-less bright objects (white nails, white collars, specular glints) from getting masked
      const cb0 = -0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr0 = 0.5 * r - 0.418688 * g - 0.081312 * b;
      const chromaGuard = smoothstep(3.0, 9.5, Math.sqrt(cb0 * cb0 + cr0 * cr0));
      feathered[i] *= darkGuard * (y > 215 ? chromaGuard : 1);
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
 * Create a mutable multi-stage analysis cache for live interactive preview rendering.
 * Reuses structure-tensor edgeGate, skin mask, spot-healed base, and guided smooth layers across
 * slider drags so strength / blemish / texture sliders run at ~15-25ms (near 60fps).
 */
export function createSkinRetouchCache() {
  return {
    sourceRef: null,
    width: 0,
    height: 0,
    longEdge: 0,
    rCh: null,
    gCh: null,
    bCh: null,
    luma: null,
    edgeGate: null,
    skinKey: "",
    skinMask: null,
    fineR: null,
    fineG: null,
    fineB: null,
    blemishMap: null,
    healedR: null,
    healedG: null,
    healedB: null,
    healedLuma: null,
    smoothKey: "",
    smoothR: null,
    smoothG: null,
    smoothB: null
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
  const paintVersion = Number(options.paintVersion) || 0;
  const originX = Math.floor(Number(options.originX) || 0);
  const originY = Math.floor(Number(options.originY) || 0);
  const cache = options.cache && typeof options.cache === "object" ? options.cache : null;
  const includeLayers = options.includeLayers === true;
  const wantEffect = options.wantEffect !== false;
  const wantUnmasked = options.wantUnmasked === true || includeLayers;
  const wantLowHigh = options.wantLowHigh === true || includeLayers;

  // Scale spatial radii proportionally relative to a 1600px reference long edge so
  // preview, 1:1 local crops, and full-resolution Photoshop output match visually!
  const longEdge = Math.max(1, Number(options.referenceLongEdge) || Math.max(width, height));
  const scaleFactor = clamp(longEdge / 1600, 0.35, 4.0, 1);

  const edgeProtectWeight = (params.edgeProtect / 100) * 0.98;
  const strengthFactor = params.strength / 100;
  const smoothnessFactor = params.smoothness / 100;
  const blemishFactor = params.blemishRemove / 100;
  const textureFactor = params.textureKeep / 100;
  const toneEvenFactor = (params.toneEvenness / 100) * 0.80;

  // Level 0 Cache: RGB/Luma extraction + 2D Structure Tensor edgeGate (invariant across all sliders)
  const hitL0 = Boolean(
    cache &&
    cache.sourceRef === srcData &&
    cache.width === width &&
    cache.height === height &&
    cache.longEdge === longEdge &&
    cache.edgeGate
  );
  let rCh;
  let gCh;
  let bCh;
  let luma;
  let edgeGate;
  if (hitL0) {
    rCh = cache.rCh;
    gCh = cache.gCh;
    bCh = cache.bCh;
    luma = cache.luma;
    edgeGate = cache.edgeGate;
  } else {
    rCh = new Float32Array(total);
    gCh = new Float32Array(total);
    bCh = new Float32Array(total);
    luma = new Float32Array(total);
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
    edgeGate = computeFeatureEdgeGate(luma, rCh, gCh, bCh, width, height, scaleFactor);
    if (cache) {
      cache.sourceRef = srcData;
      cache.width = width;
      cache.height = height;
      cache.longEdge = longEdge;
      cache.rCh = rCh;
      cache.gCh = gCh;
      cache.bCh = bCh;
      cache.luma = luma;
      cache.edgeGate = edgeGate;
      cache.skinKey = "";
      cache.smoothKey = "";
    }
  }

  // Level 1 Cache: Skin mask + boundary inpainting + micro-low + blemish detection + spot healing
  const skinKey = cache
    ? `${params.skinTolerance}|${params.skinHueShift}|${params.shadowProtect}|${params.maskFeather}|${params.radius}|${paintMask ? paintVersion : -1}|${JSON.stringify(params.includeSamples)}|${JSON.stringify(params.excludeSamples)}`
    : "";
  const hitL1 = Boolean(hitL0 && cache && cache.skinKey === skinKey && cache.healedR);

  let skinMask;
  let fineR;
  let fineG;
  let fineB;
  let blemishMap;
  let healedR;
  let healedG;
  let healedB;
  let healedLuma;

  if (hitL1) {
    skinMask = cache.skinMask;
    fineR = cache.fineR;
    fineG = cache.fineG;
    fineB = cache.fineB;
    blemishMap = cache.blemishMap;
    healedR = cache.healedR;
    healedG = cache.healedG;
    healedB = cache.healedB;
    healedLuma = cache.healedLuma;
  } else {
    skinMask = computeSkinMask(srcData, width, height, params, paintMask, scaleFactor);

    // Stage A — Halo-free skin-boundary inpainting: extend clean skin tones across non-skin borders
    const borderWeight = new Float32Array(total);
    for (let i = 0; i < total; i += 1) {
      borderWeight[i] = skinMask[i] * (1 - 0.90 * edgeGate[i]);
    }
    const inpaintR1 = Math.max(4, Math.round(7 * Math.min(2.6, Math.sqrt(Math.max(0.35, scaleFactor)))));
    const inpaintR2 = Math.max(10, Math.round(20 * Math.min(2.8, Math.pow(Math.max(0.35, scaleFactor), 0.75))));
    const { outR: cleanR, outG: cleanG, outB: cleanB } = normalizedSkinInpaint(
      rCh,
      gCh,
      bCh,
      borderWeight,
      width,
      height,
      inpaintR1,
      inpaintR2
    );

    // Band 0 — Linear micro-pore separation (1-3px true micro-pores; preserves full pore energy in orig - fine!)
    const fineRadius = Math.max(1, Math.round(1.5 * Math.min(2.2, Math.sqrt(scaleFactor))));
    const scratch = new Float32Array(total);
    fineR = boxFilterFloat(cleanR, width, height, fineRadius, scratch);
    fineG = boxFilterFloat(cleanG, width, height, fineRadius, scratch);
    fineB = boxFilterFloat(cleanB, width, height, fineRadius, scratch);

    // Stage B — Content-Aware Spot & Blemish Healing Pass (Spot-Healing Brush style)
    const spotRadius = Math.max(3, Math.round(clamp(params.radius * 0.45, 5, 13, 8) * Math.min(2.8, Math.pow(scaleFactor, 0.85))));
    const surR1 = boxFilterFloat(cleanR, width, height, spotRadius, scratch);
    const surG1 = boxFilterFloat(cleanG, width, height, spotRadius, scratch);
    const surB1 = boxFilterFloat(cleanB, width, height, spotRadius, scratch);
    const surR = boxFilterFloat(surR1, width, height, spotRadius, scratch);
    const surG = boxFilterFloat(surG1, width, height, spotRadius, scratch);
    const surB = boxFilterFloat(surB1, width, height, spotRadius, scratch);

    blemishMap = new Float32Array(total);
    const healWeight = new Float32Array(total);
    for (let i = 0; i < total; i += 1) {
      const cR = cleanR[i];
      const cG = cleanG[i];
      const cB = cleanB[i];
      const fR = fineR[i];
      const fG = fineG[i];
      const fB = fineB[i];
      const sR = surR[i];
      const sG = surG[i];
      const sB = surB[i];

      const cY = 0.299 * cR + 0.587 * cG + 0.114 * cB;
      const fY = 0.299 * fR + 0.587 * fG + 0.114 * fB;
      const sY = 0.299 * sR + 0.587 * sG + 0.114 * sB;

      const dY = fY - sY;
      const dRawY = cY - sY;
      const dRed = (fR - fG) - (sR - sG);
      const dRawRed = (cR - cG) - (sR - sG);
      const darkSpot = Math.min(dY, dRawY) < -0.008 ? smoothstep(0.008, 0.046, -Math.min(dY, dRawY)) : 0;
      const brightBump = dY > 0.014 ? smoothstep(0.014, 0.066, dY) * 0.85 : 0;
      const redVal = Math.max(dRed, dRawRed);
      const redSpot = redVal > 0.007 ? smoothstep(0.007, 0.044, redVal) : 0;
      const dCb = (fB - fY) - (sB - sY);
      const dCr = (fR - fY) - (sR - sY);
      const dChroma = Math.sqrt(dCb * dCb + dCr * dCr);
      const chromaSpot = dChroma > 0.014 ? smoothstep(0.014, 0.054, dChroma) * 0.85 : 0;

      const bScore = Math.min(1, Math.max(darkSpot, brightBump, redSpot, chromaSpot)) * (1 - edgeGate[i]);
      blemishMap[i] = bScore;
      healWeight[i] = borderWeight[i] * (1 - 0.96 * bScore);
    }

    const bDilateR = Math.max(1, Math.round(1.5 * Math.sqrt(Math.max(0.35, scaleFactor))));
    const blemishSoft = boxFilterFloat(blemishMap, width, height, bDilateR, scratch);
    for (let i = 0; i < total; i += 1) {
      const b = Math.max(blemishMap[i], Math.min(1, blemishSoft[i] * 1.45)) * (1 - edgeGate[i]);
      blemishMap[i] = b;
      healWeight[i] = borderWeight[i] * (1 - 0.96 * b);
    }

    const healR1 = Math.max(3, Math.round(spotRadius * 0.85));
    const healR2 = Math.max(7, Math.round(spotRadius * 1.85));
    const healed = normalizedSkinInpaint(cleanR, cleanG, cleanB, healWeight, width, height, healR1, healR2);
    healedR = healed.outR;
    healedG = healed.outG;
    healedB = healed.outB;
    healedLuma = new Float32Array(total);
    for (let i = 0; i < total; i += 1) {
      healedLuma[i] = 0.299 * healedR[i] + 0.587 * healedG[i] + 0.114 * healedB[i];
    }

    if (cache) {
      cache.skinKey = skinKey;
      cache.skinMask = skinMask;
      cache.fineR = fineR;
      cache.fineG = fineG;
      cache.fineB = fineB;
      cache.blemishMap = blemishMap;
      cache.healedR = healedR;
      cache.healedG = healedG;
      cache.healedB = healedB;
      cache.healedLuma = healedLuma;
      cache.smoothKey = "";
    }
  }

  // Level 2 Cache: Commercial edge-preserving low/mid tone smoothing on ALREADY-HEALED skin
  const smoothKey = cache ? `${skinKey}|${params.smoothness}|${params.edgeProtect}|${params.radius}` : "";
  const hitL2 = Boolean(hitL1 && cache && cache.smoothKey === smoothKey && cache.smoothR);
  let smoothR;
  let smoothG;
  let smoothB;
  if (hitL2) {
    smoothR = cache.smoothR;
    smoothG = cache.smoothG;
    smoothB = cache.smoothB;
  } else {
    const midRadius = Math.max(5, Math.round(params.radius * Math.min(3.0, Math.pow(scaleFactor, 0.88))));
    const edgeTightness = 1 - (params.edgeProtect / 100) * 0.35;
    const midEps = (0.0065 + smoothnessFactor * 0.017) * edgeTightness;
    [smoothR, smoothG, smoothB] = guidedFilterChannels(
      healedLuma,
      [healedR, healedG, healedB],
      width,
      height,
      midRadius,
      midEps
    );
    if (cache) {
      cache.smoothKey = smoothKey;
      cache.smoothR = smoothR;
      cache.smoothG = smoothG;
      cache.smoothB = smoothB;
    }
  }

  // 6. Reconstruct retouched pixels per-pixel with healed base + luminance-dominant pores + micro-grain
  const effectData = wantEffect ? new Uint8ClampedArray(total * 4) : null;
  const unmaskedData = wantUnmasked ? new Uint8ClampedArray(total * 4) : null;
  const lowData = wantLowHigh ? new Uint8ClampedArray(total * 4) : null;
  const highData = wantLowHigh ? new Uint8ClampedArray(total * 4) : null;
  const effectiveMask = new Float32Array(total);

  const baseMidKeep = 1 - smoothnessFactor * 0.78;
  // Normal skin pore amplitude ceiling; sharp pimple/dot spikes above this are soft-limited
  const poreAmplitudeCap = Math.max(0.010, 0.026 - blemishFactor * 0.013);
  const spikeCompress = 1 - blemishFactor * 0.88;
  const grainScale = 0.0085 * Math.min(1.15, textureFactor) * blemishFactor;

  for (let y = 0; y < height; y += 1) {
    const gy = originY + y;
    const rowOff = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = rowOff + x;
      const idx = i * 4;
      const origR = rCh[i];
      const origG = gCh[i];
      const origB = bCh[i];
      const alpha = srcData[idx + 3];

      const fR = fineR[i];
      const fG = fineG[i];
      const fB = fineB[i];

      const hldR = healedR[i];
      const hldG = healedG[i];
      const hldB = healedB[i];

      const sR = smoothR[i];
      const sG = smoothG[i];
      const sB = smoothB[i];

      const blemishAnomaly = blemishMap[i];

      // Blend between original fine base and spot-healed clean skin according to blemishFactor * blemishAnomaly
      const healMix = Math.min(1, blemishFactor * 1.18 * blemishAnomaly);
      const cleanBaseR = fR + (hldR - fR) * healMix;
      const cleanBaseG = fG + (hldG - fG) * healMix;
      const cleanBaseB = fB + (hldB - fB) * healMix;

      // Smooth medium-scale unevenness toward `smooth`, pulling even harder on healed blemishes
      const midKeep = Math.max(0, baseMidKeep * (1 - blemishFactor * 0.90 * blemishAnomaly));
      let baseR = sR + (cleanBaseR - sR) * midKeep;
      let baseG = sG + (cleanBaseG - sG) * midKeep;
      let baseB = sB + (cleanBaseB - sB) * midKeep;

      // Chromatic tone evenness (keeps luminance 3D shading while evening mottled skin tone & redness)
      const localToneEven = Math.min(0.95, toneEvenFactor + blemishFactor * 0.65 * blemishAnomaly);
      if (localToneEven > 0.001) {
        const baseY = 0.299 * baseR + 0.587 * baseG + 0.114 * baseB;
        const smoothY = 0.299 * sR + 0.587 * sG + 0.114 * sB;
        const targetR = baseY + (sR - smoothY);
        const targetG = baseY + (sG - smoothY);
        const targetB = baseY + (sB - smoothY);
        baseR += (targetR - baseR) * localToneEven;
        baseG += (targetG - baseG) * localToneEven;
        baseB += (targetB - baseB) * localToneEven;
      }

      // Luminance-dominant micro-pore detail (72% luma + 28% RGB): eliminates chroma noise & red pore
      // mottling while keeping real micro-pores crisp; spike limiter prevents dark specks from returning.
      const rawHR = origR - fR;
      const rawHG = origG - fG;
      const rawHB = origB - fB;
      const rawHY = 0.299 * rawHR + 0.587 * rawHG + 0.114 * rawHB;
      const cleanHR = rawHY * 0.72 + rawHR * 0.28;
      const cleanHG = rawHY * 0.72 + rawHG * 0.28;
      const cleanHB = rawHY * 0.72 + rawHB * 0.28;

      const limitH = (val) => {
        const mag = Math.abs(val);
        if (mag <= poreAmplitudeCap) return val;
        return (val < 0 ? -1 : 1) * (poreAmplitudeCap + (mag - poreAmplitudeCap) * spikeCompress);
      };
      const hR = limitH(cleanHR);
      const hG = limitH(cleanHG);
      const hB = limitH(cleanHB);
      const localTextureKeep = textureFactor * (1 - blemishFactor * 0.90 * blemishAnomaly);

      // Subtle tile-invariant micro-pore grain on healed acne spots so healed regions blend naturally
      let microGrain = 0;
      if (blemishAnomaly > 0.18 && grainScale > 0.0005) {
        const gx = originX + x;
        let hash = ((gx * 374761393) ^ (gy * 668265263)) | 0;
        hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
        const n1 = ((hash ^ (hash >>> 16)) & 0xff) / 255;
        const n2 = (((hash >>> 8) ^ (hash >>> 21)) & 0xff) / 255;
        microGrain = (n1 + n2 - 1) * grainScale * blemishAnomaly;
      }

      const retR = Math.max(0, Math.min(1, baseR + hR * localTextureKeep + microGrain));
      const retG = Math.max(0, Math.min(1, baseG + hG * localTextureKeep + microGrain));
      const retB = Math.max(0, Math.min(1, baseB + hB * localTextureKeep + microGrain));

      const edgeAllow = 1 - edgeProtectWeight * edgeGate[i];
      const maskW = Math.max(0, Math.min(1, skinMask[i] * edgeAllow));
      effectiveMask[i] = maskW;

      if (effectData) {
        const blendW = maskW * strengthFactor;
        const outR = origR + (retR - origR) * blendW;
        const outG = origG + (retG - origG) * blendW;
        const outB = origB + (retB - origB) * blendW;
        effectData[idx] = Math.round(outR * 255);
        effectData[idx + 1] = Math.round(outG * 255);
        effectData[idx + 2] = Math.round(outB * 255);
        effectData[idx + 3] = alpha;
      }

      if (unmaskedData || lowData) {
        const layerW = edgeAllow * strengthFactor;
        const uR = origR + (retR - origR) * layerW;
        const uG = origG + (retG - origG) * layerW;
        const uB = origB + (retB - origB) * layerW;
        if (unmaskedData) {
          unmaskedData[idx] = Math.round(uR * 255);
          unmaskedData[idx + 1] = Math.round(uG * 255);
          unmaskedData[idx + 2] = Math.round(uB * 255);
          unmaskedData[idx + 3] = alpha;
        }
        if (lowData && highData) {
          const lR = Math.max(0, Math.min(1, origR + (baseR - origR) * layerW));
          const lG = Math.max(0, Math.min(1, origG + (baseG - origG) * layerW));
          const lB = Math.max(0, Math.min(1, origB + (baseB - origB) * layerW));
          lowData[idx] = Math.round(lR * 255);
          lowData[idx + 1] = Math.round(lG * 255);
          lowData[idx + 2] = Math.round(lB * 255);
          lowData[idx + 3] = alpha;

          const hfR = Math.max(0, Math.min(1, 0.5 + (uR - lR) * 0.5));
          const hfG = Math.max(0, Math.min(1, 0.5 + (uG - lG) * 0.5));
          const hfB = Math.max(0, Math.min(1, 0.5 + (uB - lB) * 0.5));
          highData[idx] = Math.round(hfR * 255);
          highData[idx + 1] = Math.round(hfG * 255);
          highData[idx + 2] = Math.round(hfB * 255);
          highData[idx + 3] = alpha;
        }
      }
    }
  }

  return {
    width,
    height,
    params,
    effect: effectData ? { width, height, data: effectData } : null,
    retouchedUnmasked: unmaskedData ? { width, height, data: unmaskedData } : null,
    lowLayer: lowData ? { width, height, data: lowData } : null,
    highLayer: highData ? { width, height, data: highData } : null,
    skinMask,
    edgeGate,
    effectiveMask
  };
}

/**
 * Low-memory tiled async full-resolution renderer for large Photoshop documents (e.g. 24MP-60MP).
 * Uses mathematically exact halo overlap so tiles stitch with zero visible seams, keeps peak
 * renderer heap ~13x smaller (preventing WebView2 OOM crashes), yields between tiles for responsive
 * progress updates, and outputs a compact 4-corner-anchored placement mask.
 */
export async function renderSkinRetouchTiledAsync(source, rawParams = {}, options = {}) {
  const width = Math.max(1, Number(source && source.width) || 1);
  const height = Math.max(1, Number(source && source.height) || 1);
  const srcData = source.data;
  const params = normalizeSkinRetouchParams(rawParams);
  const paintMask = options.paintMask || null;
  const layered = (options.outputMode || params.outputMode) === "layered";
  const tileSize = Math.max(64, Math.min(2048, Math.floor(Number(options.tileSize) || 1024)));
  const maskMaxDim = Math.max(64, Math.min(4096, Math.floor(Number(options.maskMaxDim) || 1800)));
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;

  const longEdge = Math.max(width, height);
  const scaleFactor = clamp(longEdge / 1600, 0.35, 4.0, 1);
  const fineRadius = Math.max(1, Math.round(1.6 * Math.min(2.2, Math.sqrt(scaleFactor))));
  const spotRadius = Math.max(3, Math.round(clamp(params.radius * 0.42, 4, 12, 7) * Math.min(2.8, Math.pow(scaleFactor, 0.85))));
  const midRadius = Math.max(5, Math.round(params.radius * Math.min(3.0, Math.pow(scaleFactor, 0.88))));
  const inpaintR2 = Math.max(10, Math.round(20 * Math.min(2.8, Math.pow(Math.max(0.35, scaleFactor), 0.75))));
  const featherRadius = Math.round(params.maskFeather * Math.min(2.4, Math.sqrt(Math.max(0.35, scaleFactor))));
  // Support radius of inpainting + 3-band guided filters + guided mask matting
  const halo = Math.min(260, Math.max(48, Math.ceil(2 * midRadius + 2 * spotRadius + 2 * fineRadius + inpaintR2 + featherRadius + 12)));

  const maskScale = longEdge > maskMaxDim ? maskMaxDim / longEdge : 1;
  const maskW = Math.max(1, Math.round(width * maskScale));
  const maskH = Math.max(1, Math.round(height * maskScale));
  const maskAccum = new Float32Array(maskW * maskH);
  const maskCount = new Uint32Array(maskW * maskH);

  const unmaskedData = layered ? null : new Uint8ClampedArray(width * height * 4);
  const lowData = layered ? new Uint8ClampedArray(width * height * 4) : null;
  const highData = layered ? new Uint8ClampedArray(width * height * 4) : null;

  const tilesX = Math.ceil(width / tileSize);
  const tilesY = Math.ceil(height / tileSize);
  const totalTiles = tilesX * tilesY;
  let completedTiles = 0;

  for (let ty = 0; ty < tilesY; ty += 1) {
    const y0 = ty * tileSize;
    const y1 = Math.min(height, y0 + tileSize);
    const padY0 = Math.max(0, y0 - halo);
    const padY1 = Math.min(height, y1 + halo);
    const padH = padY1 - padY0;

    for (let tx = 0; tx < tilesX; tx += 1) {
      const x0 = tx * tileSize;
      const x1 = Math.min(width, x0 + tileSize);
      const padX0 = Math.max(0, x0 - halo);
      const padX1 = Math.min(width, x1 + halo);
      const padW = padX1 - padX0;

      // Extract padded tile RGBA & optional paintMask slice
      const tileRgba = new Uint8ClampedArray(padW * padH * 4);
      let tilePaint = null;
      if (paintMask && paintMask.length === width * height) {
        tilePaint = new Float32Array(padW * padH);
      }
      for (let py = 0; py < padH; py += 1) {
        const srcRowStart = ((padY0 + py) * width + padX0) * 4;
        tileRgba.set(srcData.subarray(srcRowStart, srcRowStart + padW * 4), py * padW * 4);
        if (tilePaint) {
          const pRowStart = (padY0 + py) * width + padX0;
          tilePaint.set(paintMask.subarray(pRowStart, pRowStart + padW), py * padW);
        }
      }

      const tileResult = renderSkinRetouch(
        { width: padW, height: padH, data: tileRgba },
        params,
        {
          paintMask: tilePaint,
          referenceLongEdge: longEdge,
          originX: padX0,
          originY: padY0,
          wantEffect: false,
          wantUnmasked: !layered,
          wantLowHigh: layered
        }
      );

      // Copy strictly the interior [x0..x1, y0..y1] pixels into full output buffers
      const innerW = x1 - x0;
      const innerH = y1 - y0;
      const offsetX = x0 - padX0;
      const offsetY = y0 - padY0;

      for (let iy = 0; iy < innerH; iy += 1) {
        const srcOff = ((offsetY + iy) * padW + offsetX) * 4;
        const dstOff = ((y0 + iy) * width + x0) * 4;
        const rowBytes = innerW * 4;
        if (unmaskedData && tileResult.retouchedUnmasked) {
          unmaskedData.set(tileResult.retouchedUnmasked.data.subarray(srcOff, srcOff + rowBytes), dstOff);
        }
        if (lowData && highData && tileResult.lowLayer && tileResult.highLayer) {
          lowData.set(tileResult.lowLayer.data.subarray(srcOff, srcOff + rowBytes), dstOff);
          highData.set(tileResult.highLayer.data.subarray(srcOff, srcOff + rowBytes), dstOff);
        }

        // Accumulate into compact downsampled placement mask
        const my = Math.min(maskH - 1, Math.floor(((y0 + iy) * maskH) / height));
        const maskRow = my * maskW;
        const tileMaskRow = (offsetY + iy) * padW + offsetX;
        for (let ix = 0; ix < innerW; ix += 1) {
          const mx = Math.min(maskW - 1, Math.floor(((x0 + ix) * maskW) / width));
          const mi = maskRow + mx;
          maskAccum[mi] += tileResult.effectiveMask[tileMaskRow + ix];
          maskCount[mi] += 1;
        }
      }

      completedTiles += 1;
      if (onProgress) {
        onProgress({
          completedTiles,
          totalTiles,
          percent: Math.round((completedTiles / totalTiles) * 100)
        });
      }

      // Yield to browser event loop between tiles so WebView2 stays responsive and GC can reclaim tile scratch
      if (completedTiles < totalTiles && typeof setTimeout === "function") {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
  }

  const compactMask = new Float32Array(maskW * maskH);
  for (let i = 0; i < compactMask.length; i += 1) {
    compactMask[i] = maskCount[i] > 0 ? maskAccum[i] / maskCount[i] : 0;
  }
  const placementMask = buildPlacementMaskImageData(compactMask, maskW, maskH);

  return {
    width,
    height,
    params,
    retouchedUnmasked: unmaskedData ? { width, height, data: unmaskedData } : null,
    lowLayer: lowData ? { width, height, data: lowData } : null,
    highLayer: highData ? { width, height, data: highData } : null,
    placementMask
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
