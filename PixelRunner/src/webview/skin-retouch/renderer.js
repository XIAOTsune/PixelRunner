// Local skin retouch using selection-constrained, adaptive frequency separation.
import { rasterizeFaceProtection } from "./face-protection.js";
import { sampleInpaintingPatch } from "./inpainting.js";

export const SKIN_RETOUCH_PRESETS = Object.freeze([
  {
    id: "natural",
    label: "自然人像",
    labelEn: "Natural Portrait",
    description: "柔和整理局部光影，保留自然毛孔与五官锐度。",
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
    description: "压低粗颗粒和局部色斑，保留皮肤的细腻质感与面部结构。",
    descriptionEn: "Commercial frequency-separation polish with balanced smoothness and texture.",
    params: {
      strength: 88,
      smoothness: 65,
      blemishRemove: 70,
      textureKeep: 90,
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
    description: "淡化局部色斑和粗颗粒，保留更多细微肌理与毛孔。",
    descriptionEn: "Softens blotches and coarse grain while retaining more fine pores.",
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
  smoothness: 65,
  blemishRemove: 70,
  textureKeep: 90,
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
  if (r <= 0) {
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

function getEdgeRadii(scale) {
  return {
    prefilter: Math.max(1, Math.round(1.5 * scale)),
    fine: Math.max(2, Math.round(3 * scale)),
    structure: Math.max(4, Math.round(6 * scale)),
    collar: Math.max(2, Math.round(3 * scale)),
    shoulder: Math.max(2, Math.round(4.5 * scale))
  };
}

function maxFilterFloat(source, width, height, radius, scratch) {
  const result = new Float32Array(source.length);
  const queue = new Int32Array(Math.max(width, height));
  const filterLine = (input, output, offset, length, stride) => {
    let head = 0;
    let end = 0;
    for (let i = 0; i < length + radius; i += 1) {
      while (end > head && queue[head] < i - 2 * radius) head += 1;
      if (i < length) {
        const value = input[offset + i * stride];
        while (end > head && input[offset + queue[end - 1] * stride] <= value) end -= 1;
        queue[end++] = i;
      }
      if (i >= radius) output[offset + (i - radius) * stride] = input[offset + queue[head] * stride];
    }
  };
  for (let y = 0; y < height; y += 1) filterLine(source, scratch, y * width, width, 1);
  for (let x = 0; x < width; x += 1) filterLine(scratch, result, x, height, width);
  return result;
}

// Fine luminance and wider luminance/chroma tensors detect coherent contours
// even when individual gradients along a fold or lip edge are weak.
export function computeFeatureEdgeGate(luma, rCh, gCh, bCh, width, height, scaleFactor = 1, pixelScale = 1) {
  const total = width * height;
  if (width < 3 || height < 3) return new Float32Array(total);

  const scratch = new Float32Array(total);
  const scale = Math.sqrt(scaleFactor) * pixelScale;
  const radii = getEdgeRadii(scale);

  // Fine 1px structure tensor catches thin 1-3px forehead hair strands, lower eyelashes, eye catchlights
  const fxx = new Float32Array(total);
  const fyy = new Float32Array(total);
  const fxy = new Float32Array(total);

  // Structural scale (slightly pre-smoothed) catches softer nostrils, eyelids, jawlines, nails & lips
  const lumaStruct = boxFilterFloat(luma, width, height, radii.prefilter, scratch);
  const chromaRG = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    chromaRG[i] = rCh[i] - gCh[i];
  }
  const chromaStruct = boxFilterFloat(chromaRG, width, height, radii.prefilter, scratch);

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
  const jFxx = boxFilterFloat(fxx, width, height, radii.fine, scratch);
  const jFyy = boxFilterFloat(fyy, width, height, radii.fine, scratch);
  const jFxy = boxFilterFloat(fxy, width, height, radii.fine, scratch);

  // Integrate structural tensor over wider window (round pimples become isotropic l1 ~= l2 -> C ~= 0!)
  const jSxx = boxFilterFloat(sxx, width, height, radii.structure, scratch);
  const jSyy = boxFilterFloat(syy, width, height, radii.structure, scratch);
  const jSxy = boxFilterFloat(sxy, width, height, radii.structure, scratch);

  const gate = new Float32Array(total);
  const epsT = 1e-6;
  for (let i = 0; i < total; i += 1) {
    // Fine structure tensor eigenvalues -> linear hair strands, eyelashes, eyelid folds
    const fTrace = jFxx[i] + jFyy[i];
    const fDiff = jFxx[i] - jFyy[i];
    const fDisc = Math.sqrt(fDiff * fDiff + 4 * jFxy[i] * jFxy[i]);
    const fL1 = Math.max(0, 0.5 * (fTrace + fDisc));
    const fCoh = fDisc / (fTrace + epsT);
    const fineLinear = Math.sqrt(fL1) * smoothstep(0.44, 0.86, fCoh);

    // Structural tensor eigenvalues -> nostrils, lip contours, jawlines, nails, eye borders
    const sTrace = jSxx[i] + jSyy[i];
    const sDiff = jSxx[i] - jSyy[i];
    const sDisc = Math.sqrt(sDiff * sDiff + 4 * jSxy[i] * jSxy[i]);
    const sL1 = Math.max(0, 0.5 * (sTrace + sDisc));
    const sCoh = sDisc / (sTrace + epsT);
    const structLinear = Math.sqrt(sL1) * smoothstep(0.46, 0.84, sCoh) * Math.max(0.8, scale);

    // Also keep very high-contrast crisp local borders (e.g. bright eye catchlight next to dark pupil)
    const rawFineMag = Math.sqrt(fxx[i] + fyy[i]);
    gate[i] = Math.max(
      smoothstep(0.030, 0.075, fineLinear),
      smoothstep(0.009, 0.026, structLinear),
      smoothstep(0.18, 0.29, rawFineMag)
    );
  }

  return gate;
}

/**
 * Compute continuous skin mask in [0, 1] using rotated YCbCr skin ellipse,
 * optional +/- user color samples, shadow protection, optional paint overlay, and feathering.
 */
export function computeSkinMask(rgba, width, height, params, paintMask = null, scaleFactor = 1, pixelScale = 1) {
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

  // A broad red region can be lip pigment even where a gloss highlight
  // itself matches the skin color range.
  const lipRadius = Math.max(2, Math.round(Math.max(8, 14 * Math.sqrt(scaleFactor)) * pixelScale));
  const lipAllowance = new Float32Array(total).fill(1);
  {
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
        lipAllowance[i] = 1 - lipGuard * 0.96;
        rawMask[i] *= lipAllowance[i];
      }
    }
  }

  const featherRadius = Math.round(params.maskFeather * Math.sqrt(scaleFactor) * pixelScale);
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
  // Mask feathering may borrow skin coverage next to the mouth. Keep the
  // pigment and lip-gloss exclusion as an upper bound on that coverage.
  for (let i = 0; i < total; i += 1) feathered[i] = Math.min(feathered[i], lipAllowance[i]);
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

export function createSkinRetouchCache() {
  return { source: null, geometry: "", features: null, analysisKey: "", analysis: null };
}

function getRadii(params, referenceLongEdge, pixelScale) {
  const scale = clamp(referenceLongEdge / 1600, 0.35, 4, 1);
  const root = Math.sqrt(scale);
  const fine = Math.max(1, Math.round(0.95 * root * pixelScale));
  const grain = Math.max(fine + 1, Math.round(4.25 * root * pixelScale));
  const spotSupport = Math.max(2, Math.round(5 * root * pixelScale));
  const spot = Math.max(grain + spotSupport, Math.round(params.radius * 0.64 * Math.pow(scale, 0.8) * pixelScale));
  return {
    scale,
    fine,
    grain,
    spot,
    tone: Math.max(spot + 2, Math.round(params.radius * Math.pow(scale, 0.88) * pixelScale)),
    texture: Math.max(2, Math.round(5 * root * pixelScale)),
    healing: Math.max(2, Math.round(spot * 0.76)),
    selection: Math.round(params.maskFeather * root * pixelScale * 0.65)
  };
}

export function getSkinRetouchHalo(rawParams, referenceLongEdge, pixelScale = 1) {
  const params = normalizeSkinRetouchParams(rawParams);
  const radii = getRadii(params, referenceLongEdge, pixelScale);
  // Skin classification and contour protection feed every weighted blur.
  const root = Math.sqrt(radii.scale) * pixelScale;
  const skinSupport = Math.max(2, Math.round(Math.max(8, 14 * Math.sqrt(radii.scale)) * pixelScale))
    + 2 * Math.min(18, Math.max(2, Math.round(params.maskFeather * root)));
  const edge = getEdgeRadii(root);
  const edgeSupport = Math.max(edge.fine, edge.prefilter + edge.structure) + 1 + edge.collar + edge.shoulder;
  const filterSupport = Math.max(radii.tone, radii.grain + radii.texture, radii.grain + radii.healing);
  return Math.max(radii.selection, Math.max(skinSupport, edgeSupport) + filterSupport);
}

function analyzeFeatures(source, radii, pixelScale, faceRegions, offsetX, offsetY) {
  const { width, height, data } = source;
  const total = width * height;
  const rgb = [new Float32Array(total), new Float32Array(total), new Float32Array(total)];
  const luma = new Float32Array(total);
  const [r, g, b] = rgb;
  for (let i = 0; i < total; i += 1) {
    const offset = i * 4;
    r[i] = data[offset] / 255;
    g[i] = data[offset + 1] / 255;
    b[i] = data[offset + 2] / 255;
    luma[i] = 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i];
  }
  const edges = computeFeatureEdgeGate(luma, r, g, b, width, height, radii.scale, pixelScale);
  const edgeRadii = getEdgeRadii(Math.sqrt(radii.scale) * pixelScale);
  const scratch = new Float32Array(total);
  // Expand confident contours before feathering to cover gaps along lashes
  // and curved lines. Keep the original edge response for color sampling.
  const collar = maxFilterFloat(edges, width, height, edgeRadii.collar, scratch);
  for (let i = 0; i < total; i += 1) collar[i] = smoothstep(0.64, 1, collar[i]);
  const edgeGate = boxFilterFloat(collar, width, height, edgeRadii.shoulder, scratch);
  for (let i = 0; i < total; i += 1) edgeGate[i] = Math.max(edges[i], edgeGate[i]);
  const faceProtection = rasterizeFaceProtection(faceRegions, width, height, offsetX, offsetY);
  return { rgb, luma, edges, edgeGate, faceProtection };
}

function sampleNeuralMap({ data, size }, x, y, channels, channel = 0) {
  const sx = clamp(x * size - 0.5, 0, size - 1);
  const sy = clamp(y * size - 0.5, 0, size - 1);
  const left = Math.floor(sx);
  const top = Math.floor(sy);
  const right = Math.min(size - 1, left + 1);
  const bottom = Math.min(size - 1, top + 1);
  const fx = sx - left;
  const fy = sy - top;
  const a = data[(top * size + left) * channels + channel];
  const b = data[(top * size + right) * channels + channel];
  const c = data[(bottom * size + left) * channels + channel];
  const d = data[(bottom * size + right) * channels + channel];
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

function findLocalBlemishes(width, height, radius, fine, grain, spot, weight) {
  const [fineR, fineG, fineB] = fine;
  const [grainR, grainG, grainB] = grain;
  const [spotR, spotG, spotB] = spot;
  const lightConfidence = new Uint8Array(width * height);
  const redConfidence = new Uint8Array(width * height);
  const diagonal = Math.max(1, Math.round(radius * Math.SQRT1_2));
  const directions = [radius, radius * width, diagonal * (width + 1), diagonal * (width - 1)];

  // Both sides of an isolated mark should agree on the direction of the correction.
  // Directional changes along a facial contour generally have support on only one side.
  for (let y = radius; y < height - radius; y += 1) {
    for (let x = radius; x < width - radius; x += 1) {
      const i = y * width + x;
      if (weight[i] < 0.15) continue;
      const fineY = 0.299 * fineR[i] + 0.587 * fineG[i] + 0.114 * fineB[i];
      const spotY = 0.299 * spotR[i] + 0.587 * spotG[i] + 0.114 * spotB[i];
      const fineRed = fineR[i] - fineG[i];
      const lumaCandidate = smoothstep(0.008, 0.045, spotY - fineY);
      const redCandidate = smoothstep(0.006, 0.035, fineRed - (spotR[i] - spotG[i]));
      if (!lumaCandidate && !redCandidate) continue;

      let lumaSupport = 0;
      let redSupport = 0;
      for (const step of directions) {
        const a = i - step;
        const b = i + step;
        const reliable = smoothstep(0.16, 0.6, Math.min(weight[a], weight[b]));
        if (!reliable) continue;
        const lumaA = 0.299 * grainR[a] + 0.587 * grainG[a] + 0.114 * grainB[a];
        const lumaB = 0.299 * grainR[b] + 0.587 * grainG[b] + 0.114 * grainB[b];
        lumaSupport += reliable * smoothstep(0.004, 0.026, Math.min(lumaA, lumaB) - fineY);
        redSupport += reliable * smoothstep(0.003, 0.020, fineRed - Math.max(grainR[a] - grainG[a], grainR[b] - grainG[b]));
      }
      lightConfidence[i] = Math.round(255 * lumaCandidate * smoothstep(1.55, 3.05, lumaSupport));
      redConfidence[i] = Math.round(255 * redCandidate * smoothstep(1.55, 3.05, redSupport));
    }
  }
  return { lightConfidence, redConfidence };
}

function analyzeSkin(source, params, features, radii, pixelScale, paintMask) {
  const { width, height, data } = source;
  const { rgb, luma, edges, faceProtection } = features;
  const total = width * height;
  const skinMask = computeSkinMask(data, width, height, params, paintMask, radii.scale, pixelScale);
  const weight = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const faceAllow = faceProtection ? 1 - faceProtection[i] : 1;
    weight[i] = skinMask[i] * (1 - edges[i]) * faceAllow * (data[i * 4 + 3] / 255);
  }

  const scratch = new Float32Array(total);
  const weighted = new Float32Array(total);
  const scales = [radii.fine, radii.grain, radii.spot, radii.tone];
  const means = scales.map((radius) => boxFilterFloat(weight, width, height, radius, scratch));
  const bands = scales.map(() => []);
  // Normalized convolution excludes hair, lips and background from neighborhood colors.
  for (const channel of rgb) {
    for (let i = 0; i < total; i += 1) weighted[i] = weight[i] * channel[i];
    for (let level = 0; level < scales.length; level += 1) {
      const band = boxFilterFloat(weighted, width, height, scales[level], scratch);
      const mean = means[level];
      // Give the center sample more weight at the finest scale so the
      // high band carries less of the 3–5 pixel surface grain.
      const blurMix = level === 0 ? 0.88 : 1;
      for (let i = 0; i < total; i += 1) {
        // Fade out the estimate when the kernel barely contains usable skin.
        const w = mean[i];
        band[i] = channel[i] + (band[i] - w * channel[i]) * blurMix / Math.max(0.1, w);
      }
      bands[level].push(band);
    }
  }

  const [fine, grain, spot, tone] = bands;
  const [fineR, fineG, fineB] = fine;
  const [grainR, grainG, grainB] = grain;
  const [spotR, spotG, spotB] = spot;
  const blemish = new Float32Array(total);
  const grainSignal = new Float32Array(total);
  const grainEnergy = new Float32Array(total);
  const fineDetail = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const fineY = 0.299 * fineR[i] + 0.587 * fineG[i] + 0.114 * fineB[i];
    const grainY = 0.299 * grainR[i] + 0.587 * grainG[i] + 0.114 * grainB[i];
    const spotY = 0.299 * spotR[i] + 0.587 * spotG[i] + 0.114 * spotB[i];
    const grainRed = grainR[i] - grainG[i];
    const grainBlue = grainB[i] - grainY;
    const grainDelta = Math.max(
      Math.abs(fineY - grainY),
      Math.abs(fineR[i] - fineG[i] - grainRed),
      Math.abs(fineB[i] - fineY - grainBlue)
    );
    grainSignal[i] = grainDelta;
    grainEnergy[i] = Math.min(0.035, grainDelta) * weight[i];
    const spotRed = spotR[i] - spotG[i];
    const spotBlue = spotB[i] - spotY;
    const midDelta = Math.max(
      Math.abs(grainY - spotY),
      Math.abs(grainRed - spotRed) * 1.08,
      Math.abs(grainBlue - spotBlue) * 0.8,
      Math.abs(fineY - spotY) * 0.85,
      Math.abs(fineR[i] - fineG[i] - spotRed),
      Math.abs(fineB[i] - fineY - spotBlue) * 0.72
    );
    blemish[i] = smoothstep(0.007, 0.052, midDelta);
    fineDetail[i] = Math.min(0.021, Math.abs(luma[i] - fineY)) * weight[i];
  }
  const textureWeight = boxFilterFloat(weight, width, height, radii.texture, scratch);
  const textureLevel = boxFilterFloat(fineDetail, width, height, radii.texture, scratch);
  const grainLevel = boxFilterFloat(grainEnergy, width, height, radii.texture, scratch);
  for (let i = 0; i < total; i += 1) {
    const neighborhood = Math.max(0.1, textureWeight[i]);
    textureLevel[i] /= neighborhood;
    // A field of small bumps stays detectable even between its stronger peaks.
    grainSignal[i] = Math.max(
      smoothstep(0.002, 0.019, grainSignal[i]),
      smoothstep(0.0025, 0.011, grainLevel[i] / neighborhood)
    );
  }
  const localBlemishes = findLocalBlemishes(width, height, radii.healing, fine, grain, spot, weight);
  return { skinMask, fine, grain, spot, tone, blemish, grainSignal, textureLevel, spotCoverage: means[2], toneCoverage: means[3], ...localBlemishes };
}

export function renderSkinRetouch(source, rawParams = {}, options = {}) {
  const { width, height, data: srcData } = source;
  const total = width * height;
  const params = normalizeSkinRetouchParams(rawParams);
  const paintMask = options.paintMask?.length === total ? options.paintMask : null;
  const selectionMask = options.selectionMask;
  if (selectionMask && selectionMask.length !== total) throw new Error("Invalid skin retouch selection dimensions");
  const cache = options.cache;
  const referenceLongEdge = Number(options.referenceLongEdge) || Math.max(width, height);
  const pixelScale = clamp(options.pixelScale, 0.001, 1, 1);
  const radii = getRadii(params, referenceLongEdge, pixelScale);
  const { faceRegions, neural, offsetX = 0, offsetY = 0 } = options;
  const geometry = cache && JSON.stringify([width, height, referenceLongEdge, pixelScale, faceRegions, offsetX, offsetY]);
  if (cache && (cache.source !== srcData || cache.geometry !== geometry)) {
    Object.assign(cache, createSkinRetouchCache(), { source: srcData, geometry });
  }
  const features = cache?.features || analyzeFeatures(source, radii, pixelScale, faceRegions, offsetX, offsetY);
  if (cache) cache.features = features;
  const analysisKey = cache && JSON.stringify([
    params.skinTolerance, params.skinHueShift, params.shadowProtect, params.maskFeather,
    params.radius, options.paintVersion, params.includeSamples, params.excludeSamples
  ]);
  const analysis = cache?.analysisKey === analysisKey && cache?.analysis
    ? cache.analysis
    : analyzeSkin(source, params, features, radii, pixelScale, paintMask);
  if (cache) {
    cache.analysisKey = analysisKey;
    cache.analysis = analysis;
  }

  const { rgb, luma, edgeGate, faceProtection } = features;
  const { skinMask, fine, grain, spot, tone, blemish, grainSignal, textureLevel, spotCoverage, toneCoverage,
    lightConfidence, redConfidence } = analysis;
  const [origR, origG, origB] = rgb;
  const [fineR, fineG, fineB] = fine;
  const [grainR, grainG, grainB] = grain;
  const [spotR, spotG, spotB] = spot;
  const [toneR, toneG, toneB] = tone;
  const effect = options.wantEffect === false ? null : new Uint8ClampedArray(total * 4);
  const unmasked = options.wantUnmasked || options.includeLayers ? new Uint8ClampedArray(total * 4) : null;
  const low = options.wantLowHigh || options.includeLayers ? new Uint8ClampedArray(total * 4) : null;
  const high = low ? new Uint8ClampedArray(total * 4) : null;
  const effectiveMask = new Float32Array(total);
  const selectionFeather = selectionMask && radii.selection > 0
    ? boxFilterFloat(selectionMask, width, height, radii.selection)
    : selectionMask;

  const strength = params.strength / 100;
  const smoothness = params.smoothness / 100;
  const healing = params.blemishRemove / 100;
  const texture = params.textureKeep / 100;
  const toneEvenness = params.toneEvenness / 100;
  const edgeProtection = Math.min(1, params.edgeProtect / 76);
  const sourceChannels = [origR, origG, origB];
  const fineChannels = [fineR, fineG, fineB];
  const spotChannels = [spotR, spotG, spotB];
  const toneChannels = [toneR, toneG, toneB];
  const repairs = strength > 0 && healing > 0 ? neural?.repairs : null;
  const repairSample = new Float32Array(4);
  let rowRepairs = [];

  for (let i = 0; i < total; i += 1) {
    const offset = i * 4;
    const alpha = srcData[offset + 3];
    // Inward feather only. The original Photoshop coverage is a hard upper bound.
    const selection = selectionMask ? Math.min(selectionMask[i], selectionFeather[i]) : 1;
    const contourAllow = 1 - edgeProtection * smoothstep(0.08, 0.85, edgeGate[i]);
    const edgeAllow = faceProtection ? Math.min(contourAllow, 1 - faceProtection[i]) : contourAllow;
    const originalMask = alpha === 255 ? selection * skinMask[i] * edgeAllow : 0;
    const x = i % width + offsetX + 0.5;
    const y = Math.floor(i / width) + offsetY + 0.5;
    if (repairs?.length && i % width === 0) {
      rowRepairs = repairs.filter((patch) => y >= patch.top && y < patch.top + patch.height);
    }
    repairSample[3] = 0;
    if (alpha === 255 && selection > 0) {
      for (const patch of rowRepairs) sampleInpaintingPatch(patch, x, y, repairSample);
    }
    const repairPaint = paintMask && repairSample[3] ? 1 + Math.min(0, paintMask[i]) : 1;
    const repairCoverage = healing * (2 - healing) * repairSample[3] / 255 * repairPaint;
    const repairMask = repairCoverage > 0
      ? selection * (1 - (faceProtection?.[i] || 0)) * smoothstep(0.07, 0.18, luma[i])
      : 0;
    const repairWeight = repairMask * repairCoverage;
    const mask = repairWeight > 0 ? originalMask * (1 - repairCoverage) + repairWeight : originalMask;
    const repairMix = mask > 0 ? repairWeight / mask : 0;
    effectiveMask[i] = mask;
    const maskValue = effect ? Math.round(mask * 255) / 255 : 0;
    const layerBlend = selection > 0 && (edgeAllow > 0 || repairWeight > 0) ? strength : 0;
    if (effect) effect[offset + 3] = alpha;
    if (unmasked) unmasked[offset + 3] = alpha;
    if (low) low[offset + 3] = high[offset + 3] = alpha;

    const fineY = 0.299 * fineR[i] + 0.587 * fineG[i] + 0.114 * fineB[i];
    const spotY = 0.299 * spotR[i] + 0.587 * spotG[i] + 0.114 * spotB[i];
    const toneY = 0.299 * toneR[i] + 0.587 * toneG[i] + 0.114 * toneB[i];
    const dY = toneY - spotY;
    const broadChroma = Math.max(
      Math.abs(toneR[i] - spotR[i] - dY),
      Math.abs(toneB[i] - spotB[i] - dY)
    );
    const broadSupport = smoothstep(0.30, 0.72, toneCoverage[i]);
    const broadMix = broadSupport * smoothness * 0.76 * smoothstep(0.006, 0.044, Math.abs(dY));
    const chromaMix = broadSupport * toneEvenness * 0.85 * smoothstep(0.005, 0.032, broadChroma);
    const grainMix = Math.min(1, (healing * 1.34 + smoothness * 0.25) * grainSignal[i]);
    const spotSupport = smoothstep(0.24, 0.68, spotCoverage[i]);
    let neuralX = 0;
    let neuralY = 0;
    let neuralWeight = 0;
    if (neural && mask > 0) {
      neuralX = (x - neural.left) / neural.width;
      neuralY = (y - neural.top) / neural.height;
      neuralWeight = smoothstep(0, 0.07, Math.min(neuralX, neuralY, 1 - neuralX, 1 - neuralY));
    }
    const detectedMark = neuralWeight > 0 && healing > 0
      ? neuralWeight * smoothstep(0.35, 0.50, sampleNeuralMap(neural.blemishes, neuralX, neuralY, 1))
      : 0;
    const markMix = healing * detectedMark;
    const spotMix = spotSupport * Math.min(1, Math.max((healing * 0.46 + smoothness * 0.48) * blemish[i], markMix));
    const toneChromaMix = Math.max(chromaMix, broadMix);
    const healingSupport = healing * spotSupport;
    const localLight = lightConfidence[i] / 255;
    const localRed = redConfidence[i] / 255;
    let lumaCorrection = 0;
    if (localLight > 0 && healingSupport > 0) {
      const grainY = 0.299 * grainR[i] + 0.587 * grainG[i] + 0.114 * grainB[i];
      const baseY = fineY + (grainY - fineY) * grainMix + (spotY - grainY) * spotMix + dY * broadMix;
      lumaCorrection = clamp(spotY - baseY, 0, 0.18) * Math.min(1, healingSupport * localLight * 1.60);
    }
    let redCorrection = 0;
    if (localRed > 0 && healingSupport > 0) {
      const fineRed = fineR[i] - fineG[i];
      const grainRed = grainR[i] - grainG[i];
      const spotRed = spotR[i] - spotG[i];
      const toneRed = toneR[i] - toneG[i];
      const baseRed = fineRed + (grainRed - fineRed) * grainMix + (spotRed - grainRed) * spotMix
        + (toneRed - spotRed) * toneChromaMix;
      redCorrection = clamp(baseRed - spotRed, 0, 0.12) * Math.min(1, healingSupport * localRed * 1.75);
    }

    // Use the local pore energy for the knee, with a bounded tail for isolated spikes.
    const detail = luma[i] - fineY;
    const cap = Math.max(0.0105, Math.min(0.022, 0.004 + textureLevel[i] * 1.12)
      * (1 - 0.26 * healing * grainSignal[i]));
    const magnitude = Math.abs(detail);
    const excess = Math.max(0, magnitude - cap);
    const limited = magnitude <= cap ? detail
      : Math.sign(detail) * (cap + excess / (1 + excess * (24 + healing * 100)));
    const poreDetail = detail + (limited - detail) * Math.max(healing, smoothness) * grainSignal[i];
    const detailMix = texture * (1 - healing * Math.max(0.58 * Math.max(localLight, localRed), 0.06 * grainSignal[i], 0.85 * detectedMark));

    for (let c = 0; c < 3; c += 1) {
      const orig = sourceChannels[c][i];
      const fineColor = fineChannels[c][i];
      const grainColor = grain[c][i];
      const spotColor = spotChannels[c][i];
      const toneDelta = toneChannels[c][i] - spotColor;
      let base = fineColor + (grainColor - fineColor) * grainMix + (spotColor - grainColor) * spotMix
        + dY * broadMix + (toneDelta - dY) * toneChromaMix + lumaCorrection
        + (c === 0 ? -0.701 : 0.299) * redCorrection;
      if (neuralWeight > 0 && smoothness > 0) {
        const blend = sampleNeuralMap(neural.blend, neuralX, neuralY, 3, c);
        // ABPN remaps the base layer; the source's high-frequency detail is added below.
        base += (2 * blend - 1) * fineColor * (1 - fineColor) * neuralWeight * smoothness;
      }
      const chromaDetail = clamp(orig - fineColor - detail, -cap, cap) * 0.24;
      const conventional = clamp(base + (poreDetail + chromaDetail) * detailMix, 0, 1);
      const repaired = repairSample[c];
      // Put the prediction in the low layer and fade the source detail by the
      // same amount. Linear Light then reconstructs the same replacement.
      const retouched = conventional + (repaired - conventional) * repairMix;
      const u = orig + (retouched - orig) * layerBlend;
      // Match the selected preview and editable layer mask. Empty mask pixels carry original RGB.
      const layerValue = Math.round(u * 255);
      if (effect) effect[offset + c] = Math.round(srcData[offset + c] + (layerValue - srcData[offset + c]) * maskValue);
      if (unmasked) unmasked[offset + c] = layerValue;
      if (low) {
        const lowBase = base + (repaired - base) * repairMix;
        const l = clamp(orig + (lowBase - orig) * layerBlend, 0, 1);
        low[offset + c] = Math.round((selection > 0 ? l : orig) * 255);
        high[offset + c] = selection > 0 ? Math.round((0.5 + (u - l) * 0.5) * 255) : 128;
      }
    }
  }

  const image = (data) => data ? { width, height, data } : null;
  return {
    width,
    height,
    params,
    effect: image(effect),
    retouchedUnmasked: image(unmasked),
    lowLayer: image(low),
    highLayer: image(high),
    skinMask,
    edgeGate,
    effectiveMask
  };
}

/**
 * Render bounded tiles on the main thread or through the caller's worker pool.
 * Discard each tile's halo so tile boundaries have the same support as a single pass.
 */
export async function renderSkinRetouchTiledAsync(source, rawParams = {}, options = {}) {
  const { width, height, data } = source;
  const total = width * height;
  const params = normalizeSkinRetouchParams(rawParams);
  const paintMask = options.paintMask?.length === total ? options.paintMask : null;
  const selectionMask = options.selectionMask;
  if (selectionMask && selectionMask.length !== total) throw new Error("Invalid skin retouch selection dimensions");
  const layered = (options.outputMode || params.outputMode) === "layered";
  const tileSize = Math.round(clamp(options.tileSize, 64, 2048, 768));
  const longEdge = Math.max(width, height);
  const referenceLongEdge = Number(options.referenceLongEdge) || longEdge;
  const halo = getSkinRetouchHalo(params, referenceLongEdge);
  const tileOptions = {
    referenceLongEdge, faceRegions: options.faceRegions, neural: options.neural,
    wantEffect: false, wantUnmasked: !layered, wantLowHigh: layered
  };
  const maskMaxDim = Math.round(clamp(options.maskMaxDim, 64, 4096, 1800));
  const maskScale = Math.min(1, maskMaxDim / longEdge);
  const maskW = Math.max(1, Math.round(width * maskScale));
  const maskH = Math.max(1, Math.round(height * maskScale));
  const maskBytes = options.nativeMask ? new Uint8Array(total) : null;
  const maskAccum = maskBytes ? null : new Float32Array(maskW * maskH);
  const maskCount = maskBytes ? null : new Uint32Array(maskW * maskH);
  const primary = new Uint8ClampedArray(total * 4);
  const high = layered ? new Uint8ClampedArray(total * 4) : null;
  const tilesX = Math.ceil(width / tileSize);
  const totalTiles = tilesX * Math.ceil(height / tileSize);
  const maxTilePixels = Math.min(width, tileSize + 2 * halo) * Math.min(height, tileSize + 2 * halo);
  const tileWorkingBytes = maxTilePixels * 144;
  const concurrency = options.renderTile
    ? Math.min(totalTiles, Math.max(1, Math.floor(256 * 1024 * 1024 / tileWorkingBytes)), Math.round(clamp(options.concurrency, 1, 4, 1)))
    : 1;
  let next = 0;
  let finished = 0;
  let failure;

  async function renderTiles(workerIndex) {
    while (next < totalTiles && !failure) {
      const index = next++;
      const x0 = (index % tilesX) * tileSize;
      const y0 = Math.floor(index / tilesX) * tileSize;
      const x1 = Math.min(width, x0 + tileSize);
      const y1 = Math.min(height, y0 + tileSize);
      let hasSelection = !selectionMask;
      for (let y = y0; y < y1 && !hasSelection; y += 1) {
        hasSelection = selectionMask.subarray(y * width + x0, y * width + x1).some((value) => value > 0);
      }

      if (hasSelection) {
        const padX = Math.max(0, x0 - halo);
        const padY = Math.max(0, y0 - halo);
        const padW = Math.min(width, x1 + halo) - padX;
        const padH = Math.min(height, y1 + halo) - padY;
        const tile = { width: padW, height: padH, data: new Uint8ClampedArray(padW * padH * 4) };
        const tilePaint = paintMask ? new Float32Array(padW * padH) : null;
        const tileSelection = selectionMask ? new Float32Array(padW * padH) : null;
        for (let y = 0; y < padH; y += 1) {
          const start = (padY + y) * width + padX;
          tile.data.set(data.subarray(start * 4, (start + padW) * 4), y * padW * 4);
          if (tilePaint) tilePaint.set(paintMask.subarray(start, start + padW), y * padW);
          if (tileSelection) tileSelection.set(selectionMask.subarray(start, start + padW), y * padW);
        }
        const neural = tileOptions.neural;
        const tileNeural = neural?.repairs?.length ? {
          ...neural,
          repairs: neural.repairs.filter(({ left, top, width, height }) =>
            left < padX + padW && left + width > padX && top < padY + padH && top + height > padY)
        } : neural;
        const renderOptions = {
          ...tileOptions, neural: tileNeural, paintMask: tilePaint, selectionMask: tileSelection, offsetX: padX, offsetY: padY
        };
        let result;
        try {
          result = options.renderTile
            ? await options.renderTile(workerIndex, tile, params, renderOptions)
            : renderSkinRetouch(tile, params, renderOptions);
        } catch (error) {
          failure = error;
          throw error;
        }
        const tilePrimary = layered ? result.lowLayer.data : result.retouchedUnmasked.data;
        for (let y = y0; y < y1; y += 1) {
          const start = (y - padY) * padW + x0 - padX;
          const dst = y * width + x0;
          const end = start + (x1 - x0);
          primary.set(tilePrimary.subarray(start * 4, end * 4), dst * 4);
          if (high) high.set(result.highLayer.data.subarray(start * 4, end * 4), dst * 4);
          if (maskBytes) {
            for (let i = start; i < end; i += 1) {
              maskBytes[dst + i - start] = Math.round(result.effectiveMask[i] * 255);
            }
          } else {
            const maskRow = Math.floor(y * maskH / height) * maskW;
            for (let x = x0; x < x1; x += 1) {
              const bin = maskRow + Math.floor(x * maskW / width);
              maskAccum[bin] += result.effectiveMask[start + x - x0];
            }
          }
        }
      } else {
        // A tile entirely outside the selection needs no frequency analysis.
        for (let y = y0; y < y1; y += 1) {
          const start = (y * width + x0) * 4;
          const end = (y * width + x1) * 4;
          primary.set(data.subarray(start, end), start);
          if (high) {
            for (let i = start; i < end; i += 4) {
              high[i] = high[i + 1] = high[i + 2] = 128;
              high[i + 3] = data[i + 3];
            }
          }
        }
      }
      finished += 1;
      options.onProgress?.({ completedTiles: finished, totalTiles, percent: Math.round(finished * 100 / totalTiles) });
      if (next < totalTiles && !options.renderTile) await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const tasks = await Promise.allSettled(Array.from({ length: concurrency }, (_, index) => renderTiles(index)));
  const rejected = tasks.find((task) => task.status === "rejected");
  if (rejected) throw rejected.reason;

  let placementMask = null;
  if (maskAccum) {
    // Include unselected/skipped pixels when averaging down to the legacy compact mask.
    for (let y = 0; y < height; y += 1) {
      const row = Math.floor(y * maskH / height) * maskW;
      for (let x = 0; x < width; x += 1) maskCount[row + Math.floor(x * maskW / width)] += 1;
    }
    for (let i = 0; i < maskAccum.length; i += 1) maskAccum[i] /= maskCount[i];
    placementMask = buildPlacementMaskImageData(maskAccum, maskW, maskH);
  }
  return {
    width,
    height,
    params,
    retouchedUnmasked: layered ? null : { width, height, data: primary },
    lowLayer: layered ? { width, height, data: primary } : null,
    highLayer: layered ? { width, height, data: high } : null,
    maskBytes,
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
  const mask = overlayMode === "edgeProtect" ? renderResult.edgeGate : renderResult.effectiveMask;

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
