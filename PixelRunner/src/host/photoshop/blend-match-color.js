import { boxMean } from "../../shared/box-mean.js";
import { applyGlobalAndLocalWarp } from "../../shared/blend-match-warp.js";
import { applyBlendMatchColorToRgba, summarizeBlendMatchToneCurve } from "../../shared/blend-match-color.js";
import { clampNumber, lerp } from "./blend-match-common.js";
import { buildSobelMagnitude } from "./blend-match-alignment.js";

export function buildStatsFromRgba(data) {
  const sums = { r: 0, g: 0, b: 0, luma: 0, sat: 0, detail: 0, count: 0 };
  const weighted = { r: 0, g: 0, b: 0, luma: 0, sat: 0, weight: 0 };
  const lumas = [];
  const length = Math.floor(data.length / 4) * 4;
  const step = Math.max(4, Math.floor(length / (4 * 180000)) * 4);
  let previousLuma = -1;
  for (let index = 0; index < length; index += step) {
    const alpha = Number(data[index + 3]);
    if (alpha <= 4) continue;
    const r = Number(data[index]);
    const g = Number(data[index + 1]);
    const b = Number(data[index + 2]);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const sat = max <= 0 ? 0 : (max - min) / max;
    sums.r += r;
    sums.g += g;
    sums.b += b;
    sums.luma += luma;
    sums.sat += sat;
    const localDetail = previousLuma >= 0 ? Math.abs(luma - previousLuma) : 0;
    if (previousLuma >= 0) sums.detail += localDetail;
    const midtoneWeight = 1 - Math.min(1, Math.abs(luma - 128) / 150);
    const chromaWeight = Math.min(1.8, sat * 2.4);
    const detailWeight = Math.min(1.2, localDetail / 24);
    const pixelWeight = 0.28 + midtoneWeight * 0.42 + chromaWeight * 0.58 + detailWeight * 0.28;
    weighted.r += r * pixelWeight;
    weighted.g += g * pixelWeight;
    weighted.b += b * pixelWeight;
    weighted.luma += luma * pixelWeight;
    weighted.sat += sat * pixelWeight;
    weighted.weight += pixelWeight;
    previousLuma = luma;
    sums.count += 1;
    lumas.push(luma);
  }

  if (!sums.count) throw new Error("当前区域没有可用于对齐与校色的有效像素。");

  const meanLuma = sums.luma / sums.count;
  let variance = 0;
  for (let index = 0; index < lumas.length; index += 1) {
    const diff = lumas[index] - meanLuma;
    variance += diff * diff;
  }
  variance /= Math.max(1, lumas.length);

  return {
    count: sums.count,
    meanR: sums.r / sums.count,
    meanG: sums.g / sums.count,
    meanB: sums.b / sums.count,
    weightedMeanR: weighted.weight > 0 ? weighted.r / weighted.weight : sums.r / sums.count,
    weightedMeanG: weighted.weight > 0 ? weighted.g / weighted.weight : sums.g / sums.count,
    weightedMeanB: weighted.weight > 0 ? weighted.b / weighted.weight : sums.b / sums.count,
    weightedMeanLuma: weighted.weight > 0 ? weighted.luma / weighted.weight : meanLuma,
    weightedMeanSat: weighted.weight > 0 ? weighted.sat / weighted.weight : sums.sat / sums.count,
    meanLuma,
    stdLuma: Math.sqrt(variance),
    meanSat: sums.sat / sums.count,
    detailEnergy: sums.detail / Math.max(1, sums.count - 1)
  };
}

export function buildStatsFromRgbaSafe(data) {
  try {
    return buildStatsFromRgba(data);
  } catch (error) {
    return {
      count: 0,
      meanR: 0,
      meanG: 0,
      meanB: 0,
      weightedMeanR: 0,
      weightedMeanG: 0,
      weightedMeanB: 0,
      weightedMeanLuma: 0,
      weightedMeanSat: 0,
      meanLuma: 0,
      stdLuma: 0,
      meanSat: 0,
      detailEnergy: 0,
      statsError: error && error.message ? error.message : "empty-stats"
    };
  }
}

export function buildCorrections(sourceStats, referenceStats, config) {
  const total = config.totalStrength / 100;
  const luminanceAmount = total * (config.luminanceStrength / 100);
  const contrastAmount = total * (config.contrastStrength / 100);
  const colorAmount = total * (config.colorStrength / 100);
  const saturationAmount = total * (config.saturationStrength / 100);
  const sourceLuma = Number(sourceStats.weightedMeanLuma) || sourceStats.meanLuma;
  const referenceLuma = Number(referenceStats.weightedMeanLuma) || referenceStats.meanLuma;
  const sourceSat = Number(sourceStats.weightedMeanSat) || sourceStats.meanSat;
  const referenceSat = Number(referenceStats.weightedMeanSat) || referenceStats.meanSat;
  const lumaDelta = referenceLuma - sourceLuma;
  const stdRatio = sourceStats.stdLuma > 1 ? referenceStats.stdLuma / sourceStats.stdLuma : 1;
  const detailRatio = sourceStats.detailEnergy > 0.5 ? referenceStats.detailEnergy / sourceStats.detailEnergy : 1;
  const rgbDelta = {
    r: referenceStats.meanR - sourceStats.meanR,
    g: referenceStats.meanG - sourceStats.meanG,
    b: referenceStats.meanB - sourceStats.meanB
  };
  const weightedRgbDelta = {
    r: (Number(referenceStats.weightedMeanR) || referenceStats.meanR) - (Number(sourceStats.weightedMeanR) || sourceStats.meanR),
    g: (Number(referenceStats.weightedMeanG) || referenceStats.meanG) - (Number(sourceStats.weightedMeanG) || sourceStats.meanG),
    b: (Number(referenceStats.weightedMeanB) || referenceStats.meanB) - (Number(sourceStats.weightedMeanB) || sourceStats.meanB)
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

function buildYuvChannels(data, width, height) {
  const length = width * height;
  const y = new Float32Array(length);
  const u = new Float32Array(length);
  const v = new Float32Array(length);
  const alpha = new Float32Array(length);
  const saturation = new Float32Array(length);
  for (let pixel = 0, index = 0; pixel < length; pixel += 1, index += 4) {
    const r = Number(data[index]) || 0;
    const g = Number(data[index + 1]) || 0;
    const b = Number(data[index + 2]) || 0;
    const a = Math.max(0, Math.min(1, (Number(data[index + 3]) || 0) / 255));
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    y[pixel] = luma;
    u[pixel] = b - luma;
    v[pixel] = r - luma;
    alpha[pixel] = a;
    saturation[pixel] = max <= 0 ? 0 : (max - min) / max;
  }
  return { y, u, v, alpha, saturation };
}

export function encodeSharedMask(mask) {
  const bytes = new Uint8Array(mask.length);
  let binary = "";
  let effectiveWeight = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    const value = Math.max(0, Math.min(1, Number(mask[index]) || 0));
    bytes[index] = Math.round(value * 255);
    effectiveWeight += value;
  }
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return { base64: btoa(binary), effectiveWeight };
}

// Fit mask = a * Y + b locally, then average the fits. Keep the guide in
// 8-bit luma units; epsilon corresponds to a six-level contrast variation.
export function buildColorGate(guide, mask, width, height) {
  if (!mask || mask.every(v => v === 1)) return null;
  const radius = Math.max(1, Math.round(Math.max(width, height) / 128));
  const mean = plane => boxMean(plane, width, height, radius);
  const y = mean(guide), w = mean(mask);
  const a = mean(guide.map(v => v * v));
  const b = mean(guide.map((v, i) => v * mask[i]));
  for (let i = 0; i < mask.length; i++) {
    a[i] = (b[i] - y[i] * w[i]) / (Math.max(0, a[i] - y[i] * y[i]) + 36);
    b[i] = w[i] - a[i] * y[i];
  }
  const slope = mean(a), bias = mean(b);
  for (let i = 0; i < mask.length; i++) {
    // Do not let smoothing reintroduce correction inside excluded objects.
    bias[i] = Math.min(2 * mask[i], slope[i] * guide[i] + bias[i]);
  }
  return { width, height, base64: encodeSharedMask(bias).base64 };
}

function decodeSharedInlierMask(sharedMask, width, height) {
  if (!sharedMask || typeof sharedMask !== "object") return null;
  if (Math.max(1, Number(sharedMask.width) || 1) !== width || Math.max(1, Number(sharedMask.height) || 1) !== height) return null;
  const encoded = String(sharedMask.base64 || "");
  if (!encoded) return null;
  try {
    const binary = atob(encoded);
    if (binary.length < width * height) return null;
    const mask = new Float32Array(width * height);
    for (let index = 0; index < mask.length; index += 1) mask[index] = binary.charCodeAt(index) / 255;
    return mask;
  } catch (_) {
    return null;
  }
}

function buildSubjectAwareColorWeights(sourceChannels, referenceChannels, width, height, sharedMask = null) {
  const length = width * height;
  const weights = new Float32Array(length);
  const sourceGrad = buildSobelMagnitude(sourceChannels.y, width, height);
  const refGrad = buildSobelMagnitude(referenceChannels.y, width, height);
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const maxDistance = Math.max(1, Math.hypot(centerX, centerY));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const alpha = Math.max(0, Math.min(1, sourceChannels.alpha[i]));
      if (alpha <= 0.04) {
        weights[i] = 0;
        continue;
      }
      const sourceY = sourceChannels.y[i];
      const refY = referenceChannels.y[i];
      const referenceAlpha = Math.max(0, Math.min(1, referenceChannels.alpha[i]));
      if (referenceAlpha <= 0.04) {
        weights[i] = 0;
        continue;
      }
      const sourceEdge = sourceGrad[i];
      const refEdge = refGrad[i];
      const edge = Math.max(sourceEdge, refEdge);
      const edgeAgreement = Math.min(sourceEdge, refEdge) / Math.max(1, edge);
      const midtone = 1 - Math.min(1, Math.abs(sourceY - 132) / 132);
      const saturation = Math.max(sourceChannels.saturation[i], referenceChannels.saturation[i]);
      const distance = Math.hypot(x - centerX, y - centerY) / maxDistance;
      const centerBias = 1 - Math.min(1, distance * 0.82);
      const edgeCue = Math.min(1, edge / 42) * (0.45 + edgeAgreement * 0.55);
      const colorCue = Math.min(1, saturation * 2.4);
      const highlightPenalty = smoothstep(222, 252, Math.max(sourceY, refY)) * 0.68;
      const shadowPenalty = (1 - smoothstep(12, 38, Math.min(sourceY, refY))) * 0.62;
      const flatBackgroundPenalty = edge < 6 ? 0.58 : 0;
      const sharedInlierWeight = sharedMask ? Math.max(0, Math.min(1, Number(sharedMask[i]) || 0)) : 1;
      const exposureMismatch = Math.abs(sourceY - refY);
      // A large one-pixel exposure jump is usually a boundary, clipping artifact,
      // or newly generated content. It should not determine the full-frame grade.
      const exposureGuard = 1 - 0.48 * smoothstep(72, 168, exposureMismatch);
      const sharedAlpha = Math.min(alpha, referenceAlpha);
      let existingSubjectWeight = (
        0.08 +
        edgeCue * 0.36 +
        colorCue * 0.18 +
        midtone * 0.24 +
        centerBias * 0.16
      );
      existingSubjectWeight *= 1 - Math.min(0.82, highlightPenalty + shadowPenalty + flatBackgroundPenalty);
      // New/deleted content never gets color-inference weight. The only inputs are
      // the existing subject heuristic, alpha, and the shared-structure inlier mask.
      weights[i] = Math.max(0, existingSubjectWeight * sharedInlierWeight * sharedAlpha * exposureGuard);
    }
  }
  return weights;
}

function smoothstep(edge0, edge1, value) {
  const t = Math.max(0, Math.min(1, (Number(value) - edge0) / Math.max(0.0001, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function weightedStatsWhere(values, weights, predicate) {
  let sum = 0;
  let sumSq = 0;
  let weight = 0;
  for (let i = 0; i < values.length; i += 1) {
    if (predicate && !predicate(i)) continue;
    const w = weights ? Number(weights[i]) || 0 : 1;
    if (w <= 0) continue;
    const value = Number(values[i]) || 0;
    sum += value * w;
    sumSq += value * value * w;
    weight += w;
  }
  if (weight <= 0) return { mean: 0, std: 1, weight: 0 };
  const mean = sum / weight;
  return {
    mean,
    std: Math.sqrt(Math.max(0.0001, sumSq / weight - mean * mean)),
    weight
  };
}

function weightedPercentiles(values, weights, percentiles, predicate, min = 0, max = 255, bins = 256) {
  const safeMin = Number.isFinite(Number(min)) ? Number(min) : 0;
  const safeMax = Number.isFinite(Number(max)) && Number(max) > safeMin ? Number(max) : safeMin + 1;
  const binCount = Math.max(16, Math.floor(Number(bins) || 256));
  const histogram = new Float64Array(binCount);
  let totalWeight = 0;
  const scale = (binCount - 1) / (safeMax - safeMin);
  for (let i = 0; i < values.length; i += 1) {
    if (predicate && !predicate(i)) continue;
    const weight = weights ? Number(weights[i]) || 0 : 1;
    if (weight <= 0) continue;
    const value = Math.max(safeMin, Math.min(safeMax, Number(values[i]) || 0));
    const bin = Math.max(0, Math.min(binCount - 1, Math.round((value - safeMin) * scale)));
    histogram[bin] += weight;
    totalWeight += weight;
  }
  if (totalWeight <= 0) return null;
  const targets = Array.isArray(percentiles) && percentiles.length ? percentiles : [0.5];
  const out = {};
  const sorted = targets
    .map((value) => Math.max(0, Math.min(1, Number(value) || 0)))
    .sort((a, b) => a - b);
  let targetIndex = 0;
  let accumulated = 0;
  for (let bin = 0; bin < binCount && targetIndex < sorted.length; bin += 1) {
    accumulated += histogram[bin];
    while (targetIndex < sorted.length && accumulated >= totalWeight * sorted[targetIndex]) {
      out[sorted[targetIndex]] = safeMin + (bin / Math.max(1, binCount - 1)) * (safeMax - safeMin);
      targetIndex += 1;
    }
  }
  while (targetIndex < sorted.length) {
    out[sorted[targetIndex]] = safeMax;
    targetIndex += 1;
  }
  return {
    values: out,
    weight: totalWeight
  };
}

function weightedRobustMappedStats(length, weights, predicate, getValue, min, max, bins, minClipRadius) {
  const values = new Float32Array(Math.max(0, Number(length) || 0));
  for (let i = 0; i < values.length; i += 1) {
    if (predicate && !predicate(i)) continue;
    values[i] = Number(getValue(i)) || 0;
  }
  const quantiles = weightedPercentiles(values, weights, [0.2, 0.5, 0.8], predicate, min, max, bins);
  if (!quantiles) return { center: 0, mean: 0, median: 0, spread: 0, weight: 0 };
  const low = Number(quantiles.values[0.2]) || 0;
  const median = Number(quantiles.values[0.5]) || 0;
  const high = Number(quantiles.values[0.8]) || 0;
  const spread = Math.max(0, (high - low) / 1.6);
  const clipRadius = Math.max(Number(minClipRadius) || 0, spread * 2.25);
  let clippedSum = 0;
  let rawSum = 0;
  let totalWeight = 0;
  for (let i = 0; i < values.length; i += 1) {
    if (predicate && !predicate(i)) continue;
    const weight = weights ? Number(weights[i]) || 0 : 1;
    if (weight <= 0) continue;
    const value = values[i];
    clippedSum += Math.max(median - clipRadius, Math.min(median + clipRadius, value)) * weight;
    rawSum += value * weight;
    totalWeight += weight;
  }
  return {
    center: totalWeight > 0 ? clippedSum / totalWeight : median,
    mean: totalWeight > 0 ? rawSum / totalWeight : median,
    median,
    spread,
    weight: totalWeight
  };
}

function weightedRobustPairedDelta(referenceValues, sourceValues, weights, predicate, options = {}) {
  const length = Math.min(referenceValues.length, sourceValues.length);
  const optionMin = Number(options.min);
  const optionMax = Number(options.max);
  return weightedRobustMappedStats(
    length,
    weights,
    predicate,
    (index) => (Number(referenceValues[index]) || 0) - (Number(sourceValues[index]) || 0),
    Number.isFinite(optionMin) ? optionMin : -255,
    Number.isFinite(optionMax) ? optionMax : 255,
    Number(options.bins) || 511,
    Number(options.minClipRadius) || 3
  );
}

function weightedChromaStats(uValues, vValues, weights, predicate) {
  let sum = 0;
  let sumSq = 0;
  let weight = 0;
  for (let i = 0; i < uValues.length; i += 1) {
    if (predicate && !predicate(i)) continue;
    const w = weights ? Number(weights[i]) || 0 : 1;
    if (w <= 0) continue;
    const u = Number(uValues[i]) || 0;
    const v = Number(vValues[i]) || 0;
    const value = Math.hypot(u, v);
    sum += value * w;
    sumSq += value * value * w;
    weight += w;
  }
  if (weight <= 0) return { mean: 0, std: 1, weight: 0 };
  const mean = sum / weight;
  return {
    mean,
    std: Math.sqrt(Math.max(0.0001, sumSq / weight - mean * mean)),
    weight
  };
}

function getColorProfileLimits(config, mismatchSeverity) {
  const mode = String(config && config.mode || "balanced");
  const strong = mode === "strong";
  const natural = mode === "natural";
  const severity = Math.max(0, Math.min(1, Number(mismatchSeverity) || 0));
  const protectedLimits = strong
    ? { toneCap: 52, shadowCap: 26, colorCap: 44, chromaMin: 0.82, chromaMax: 1.22, saturationMin: 0.86, saturationMax: 1.16 }
    : natural
      ? { toneCap: 30, shadowCap: 14, colorCap: 28, chromaMin: 0.9, chromaMax: 1.1, saturationMin: 0.94, saturationMax: 1.08 }
      : { toneCap: 42, shadowCap: 20, colorCap: 36, chromaMin: 0.86, chromaMax: 1.16, saturationMin: 0.9, saturationMax: 1.12 };
  const enhancedLimits = strong
    ? { toneCap: 76, shadowCap: 38, colorCap: 64, chromaMin: 0.68, chromaMax: 1.46, saturationMin: 0.78, saturationMax: 1.3 }
    : natural
      ? { toneCap: 44, shadowCap: 22, colorCap: 40, chromaMin: 0.82, chromaMax: 1.2, saturationMin: 0.88, saturationMax: 1.16 }
      : { toneCap: 62, shadowCap: 30, colorCap: 54, chromaMin: 0.76, chromaMax: 1.34, saturationMin: 0.82, saturationMax: 1.24 };
  const limits = {};
  for (const key of Object.keys(protectedLimits)) {
    limits[key] = lerp(protectedLimits[key], enhancedLimits[key], severity);
  }
  return limits;
}

function buildToneCurveProfile(sourceChannels, referenceChannels, weights, predicate, toneStrength, limits, mismatchSeverity) {
  const sourceTone = weightedPercentiles(sourceChannels.y, weights, [0.1, 0.5, 0.9], predicate, 0, 255, 256);
  if (!sourceTone || sourceTone.weight <= 12) return null;
  const source = [
    Number(sourceTone.values[0.1]) || 0,
    Number(sourceTone.values[0.5]) || 0,
    Number(sourceTone.values[0.9]) || 0
  ];
  const allDelta = weightedRobustPairedDelta(referenceChannels.y, sourceChannels.y, weights, predicate);
  const shadowCeiling = lerp(source[0], source[1], 0.62);
  const highlightFloor = lerp(source[1], source[2], 0.38);
  const midFloor = lerp(source[0], source[1], 0.18);
  const midCeiling = lerp(source[1], source[2], 0.82);
  const shadowDeltaStats = weightedRobustPairedDelta(referenceChannels.y, sourceChannels.y, weights, (index) => (!predicate || predicate(index)) && sourceChannels.y[index] <= shadowCeiling);
  const midDeltaStats = weightedRobustPairedDelta(referenceChannels.y, sourceChannels.y, weights, (index) => (!predicate || predicate(index)) && sourceChannels.y[index] >= midFloor && sourceChannels.y[index] <= midCeiling);
  const highlightDeltaStats = weightedRobustPairedDelta(referenceChannels.y, sourceChannels.y, weights, (index) => (!predicate || predicate(index)) && sourceChannels.y[index] >= highlightFloor);
  const rawDeltas = [shadowDeltaStats, midDeltaStats, highlightDeltaStats].map((item) => item.weight > 12 ? item.center : allDelta.center);
  const reference = source.map((value, index) => Math.max(0, Math.min(255, value + rawDeltas[index])));
  const cap = Math.max(1, Number(limits && limits.toneCap) || 42);
  const shadowCap = Math.max(1, Number(limits && limits.shadowCap) || 20);
  const severity = Math.max(0, Math.min(1, Number(mismatchSeverity) || 0));
  const curveStrength = Math.max(0, Math.min(lerp(0.7, 0.88, severity), Number(toneStrength) || 0));
  const delta10 = Math.max(-shadowCap, Math.min(shadowCap, rawDeltas[0] * curveStrength));
  const delta50 = Math.max(-cap, Math.min(cap, rawDeltas[1] * curveStrength));
  const delta90 = Math.max(-shadowCap, Math.min(shadowCap, rawDeltas[2] * curveStrength));
  const meanAbsDelta = (Math.abs(delta10) + Math.abs(delta50) + Math.abs(delta90)) / 3;
  if (meanAbsDelta < 0.35) return null;
  return {
    source,
    reference,
    deltas: [delta10, delta50, delta90],
    shadowDelta: delta10,
    midDelta: delta50,
    highlightDelta: delta90,
    mix: lerp(0.58, 0.82, severity),
    weight: sourceTone.weight
  };
}

export function summarizeToneCurveStrength(curve) {
  if (!curve || !Array.isArray(curve.deltas) || !curve.deltas.length) return 0;
  const total = curve.deltas.reduce((sum, value) => sum + Math.abs(Number(value) || 0), 0);
  return total / curve.deltas.length;
}

export function applyInternalColorCorrectionsToRgba(sourceSample, config, corrections, options = {}) {
  if (!sourceSample || !sourceSample.data) throw new Error("内部融合缺少 source 像素。");
  const width = Math.max(1, Number(sourceSample.width) || 1);
  const height = Math.max(1, Number(sourceSample.height) || 1);
  const profile = options.colorProfile || null;
  const total = Math.max(0, Math.min(1, Number(config && config.totalStrength) / 100 || 0));
  const brightness = (Number(corrections && corrections.brightness) || 0) * (0.72 + total * 0.28);
  const contrast = Number(corrections && corrections.contrast) || 0;
  const saturation = Number(corrections && corrections.saturation) || 0;
  const balance = corrections && corrections.colorBalance ? corrections.colorBalance : {};
  const colorScale = 0.85 + total * 0.15;
  const rendered = applyBlendMatchColorToRgba(sourceSample, {
    config,
    corrections,
    profile,
    forceOpaque: options.forceOpaque === true
  });
  return {
    width,
    height,
    scaleX: sourceSample.scaleX,
    scaleY: sourceSample.scaleY,
    data: rendered.data,
    color: {
      method: profile ? (profile.significantMismatch ? "enhanced-tone-chroma-profile" : "protected-tone-chroma-profile") : "legacy-correction-profile",
      brightness: profile ? Number(profile.midDelta.toFixed(2)) : Number(brightness.toFixed(2)),
      contrast: profile ? Number(summarizeBlendMatchToneCurve(profile.toneCurve).toFixed(2)) : Number(contrast.toFixed(2)),
      saturation: profile ? Number(((profile.saturationFactor - 1) * 100).toFixed(2)) : Number(saturation.toFixed(2)),
      colorBalance: profile
        ? {
            cyanRed: Number((profile.vDelta + (Number(profile.neutralVDelta) || 0)).toFixed(2)),
            magentaGreen: 0,
            yellowBlue: Number((profile.uDelta + (Number(profile.neutralUDelta) || 0)).toFixed(2))
          }
        : {
            cyanRed: Number(((Number(balance.cyanRed) || 0) * colorScale).toFixed(2)),
            magentaGreen: Number(((Number(balance.magentaGreen) || 0) * colorScale).toFixed(2)),
            yellowBlue: Number(((Number(balance.yellowBlue) || 0) * colorScale).toFixed(2))
          }
    }
  };
}

// Estimate only the departure from the common cast. Separate exposure bands
// must have enough shared, unclipped pixels to support a split-tone correction.
function estimateTonalChroma(source, reference, weights, valid, globalU, globalV, strength, cap) {
  if (strength <= 0) return null;
  const bins = 257;
  const bands = Array.from({ length: 2 }, () => ({
    u: new Float64Array(bins), v: new Float64Array(bins), weight: 0
  }));
  const bin = value => Math.max(0, Math.min(256, Math.round(value) + 128));
  let total = 0;
  for (let i = 0; i < weights.length; i++) {
    if (weights[i] <= 0 || !valid(i)) continue;
    total += weights[i];
    const y = source.y[i];
    if (y > 100 && y < 166) continue;
    const band = bands[y <= 100 ? 0 : 1];
    band.u[bin(reference.u[i] - source.u[i])] += weights[i];
    band.v[bin(reference.v[i] - source.v[i])] += weights[i];
    band.weight += weights[i];
  }
  const minWeight = Math.max(18, total * 0.035);
  if (bands.some(b => b.weight < minWeight)) return null;
  function medianAndSpread(hist, weight) {
    let sum = 0, low = null, median = null;
    for (let i = 0; i < bins; i++) {
      sum += hist[i];
      if (low === null && sum >= weight * 0.25) low = i;
      if (median === null && sum >= weight * 0.5) median = i;
      if (sum >= weight * 0.75) return { center: median - 128, spread: i - low };
    }
  }
  const estimates = bands.map(b => [medianAndSpread(b.u, b.weight), medianAndSpread(b.v, b.weight)]);
  const bandDelta = (channel, global) => {
    const [dark, light] = estimates.map(pair => pair[channel]);
    const separation = Math.abs(dark.center - light.center);
    const certainty = smoothstep(2, 9, separation) * separation / Math.max(1, separation + dark.spread + light.spread);
    return [dark, light].map(estimate => Math.max(-cap, Math.min(cap, (estimate.center - global) * strength * certainty)));
  };
  const [shadowU, highlightU] = bandDelta(0, globalU);
  const [shadowV, highlightV] = bandDelta(1, globalV);
  return Math.max(Math.abs(shadowU), Math.abs(shadowV), Math.abs(highlightU), Math.abs(highlightV)) >= 0.5
    ? { shadowU, shadowV, highlightU, highlightV } : null;
}

export function buildInternalColorProfile(sourceSample, referenceSample, config, alignment) {
  if (!sourceSample || !referenceSample || !sourceSample.data || !referenceSample.data || sourceSample.width !== referenceSample.width || sourceSample.height !== referenceSample.height) {
    return null;
  }
  const alignedSource = applyGlobalAndLocalWarp(sourceSample, alignment, sourceSample) || sourceSample;
  const width = Math.max(1, Number(sourceSample.width) || 1);
  const height = Math.max(1, Number(sourceSample.height) || 1);
  const sourceChannels = buildYuvChannels(alignedSource.data, width, height);
  const referenceChannels = buildYuvChannels(referenceSample.data, width, height);
  const sharedMask = decodeSharedInlierMask(alignment && alignment.sharedMask, width, height);
  if (alignment?.colorInferenceLimited || (alignment?.sharedMask && !sharedMask)) return null;
  const weights = buildSubjectAwareColorWeights(sourceChannels, referenceChannels, width, height, sharedMask);
  const total = Math.max(0, Math.min(1, Number(config && config.totalStrength) / 100 || 0));
  const luminanceAmount = total * Math.max(0, Math.min(1.15, Number(config && config.luminanceStrength) / 100 || 0));
  const colorAmount = total * Math.max(0, Math.min(1.2, Number(config && config.colorStrength) / 100 || 0));
  const saturationAmount = total * Math.max(-1, Math.min(1.05, Number(config && config.saturationStrength) / 100 || 0));
  const validAny = (i) => sourceChannels.alpha[i] > 0.08 && sourceChannels.y[i] >= 8 && sourceChannels.y[i] <= 248 && referenceChannels.y[i] >= 6 && referenceChannels.y[i] <= 250;
  const validMidStrict = (i) => sourceChannels.alpha[i] > 0.08 && sourceChannels.y[i] >= 42 && sourceChannels.y[i] <= 218 && referenceChannels.y[i] >= 32 && referenceChannels.y[i] <= 232;
  const strictY = weightedStatsWhere(sourceChannels.y, weights, validMidStrict);
  const validMid = strictY.weight > 24 ? validMidStrict : validAny;
  const validShadow = (i) => sourceChannels.alpha[i] > 0.08 && sourceChannels.y[i] < 112 && sourceChannels.y[i] >= 12;
  const validHighlight = (i) => sourceChannels.alpha[i] > 0.08 && sourceChannels.y[i] > 146 && sourceChannels.y[i] <= 248;
  const validNeutral = (i) => {
    if (!validMid(i)) return false;
    const sourceNeutral = sourceChannels.saturation[i] <= 0.34 && Math.hypot(sourceChannels.u[i], sourceChannels.v[i]) <= 42;
    const referenceNeutral = referenceChannels.saturation[i] <= 0.38 && Math.hypot(referenceChannels.u[i], referenceChannels.v[i]) <= 48;
    return sourceNeutral || referenceNeutral;
  };
  const sourceY = weightedStatsWhere(sourceChannels.y, weights, validMid);
  const referenceY = weightedStatsWhere(referenceChannels.y, weights, validMid);
  if (Math.min(sourceY.weight, referenceY.weight) <= 12) return null;
  const sourceShadowY = weightedStatsWhere(sourceChannels.y, weights, validShadow);
  const referenceShadowY = weightedStatsWhere(referenceChannels.y, weights, validShadow);
  const sourceHighlightY = weightedStatsWhere(sourceChannels.y, weights, validHighlight);
  const referenceHighlightY = weightedStatsWhere(referenceChannels.y, weights, validHighlight);
  const sourceU = weightedStatsWhere(sourceChannels.u, weights, validMid);
  const referenceU = weightedStatsWhere(referenceChannels.u, weights, validMid);
  const sourceV = weightedStatsWhere(sourceChannels.v, weights, validMid);
  const referenceV = weightedStatsWhere(referenceChannels.v, weights, validMid);
  const sourceNeutralU = weightedStatsWhere(sourceChannels.u, weights, validNeutral);
  const referenceNeutralU = weightedStatsWhere(referenceChannels.u, weights, validNeutral);
  const sourceNeutralV = weightedStatsWhere(sourceChannels.v, weights, validNeutral);
  const referenceNeutralV = weightedStatsWhere(referenceChannels.v, weights, validNeutral);
  const sourceSat = weightedStatsWhere(sourceChannels.saturation, weights, validMid);
  const referenceSat = weightedStatsWhere(referenceChannels.saturation, weights, validMid);
  const sourceChroma = weightedChromaStats(sourceChannels.u, sourceChannels.v, weights, validMid);
  const referenceChroma = weightedChromaStats(referenceChannels.u, referenceChannels.v, weights, validMid);
  const lumaDeltaStats = weightedRobustPairedDelta(referenceChannels.y, sourceChannels.y, weights, validMid);
  const shadowDeltaStats = weightedRobustPairedDelta(referenceChannels.y, sourceChannels.y, weights, validShadow);
  const highlightDeltaStats = weightedRobustPairedDelta(referenceChannels.y, sourceChannels.y, weights, validHighlight);
  const uDeltaStats = weightedRobustPairedDelta(referenceChannels.u, sourceChannels.u, weights, validMid);
  const vDeltaStats = weightedRobustPairedDelta(referenceChannels.v, sourceChannels.v, weights, validMid);
  const neutralUDeltaStats = weightedRobustPairedDelta(referenceChannels.u, sourceChannels.u, weights, validNeutral);
  const neutralVDeltaStats = weightedRobustPairedDelta(referenceChannels.v, sourceChannels.v, weights, validNeutral);
  const saturationDeltaStats = weightedRobustPairedDelta(referenceChannels.saturation, sourceChannels.saturation, weights, validMid, {
    min: -1,
    max: 1,
    bins: 401,
    minClipRadius: 0.025
  });
  const chromaRatioStats = weightedRobustMappedStats(
    sourceChannels.u.length,
    weights,
    (index) => validMid(index) && Math.hypot(sourceChannels.u[index], sourceChannels.v[index]) > 4 && Math.hypot(referenceChannels.u[index], referenceChannels.v[index]) > 4,
    (index) => Math.log(
      Math.hypot(referenceChannels.u[index], referenceChannels.v[index]) /
      Math.max(4, Math.hypot(sourceChannels.u[index], sourceChannels.v[index]))
    ),
    -1.2,
    1.2,
    481,
    0.04
  );
  const lumaDeltaRaw = lumaDeltaStats.center;
  const uRawDelta = uDeltaStats.center;
  const vRawDelta = vDeltaStats.center;
  const chromaDeltaRaw = Math.hypot(uRawDelta, vRawDelta);
  const saturationDeltaRaw = saturationDeltaStats.center;
  const chromaRatioRaw = chromaRatioStats.weight > 12
    ? Math.exp(chromaRatioStats.center)
    : sourceChroma.mean > 1 ? referenceChroma.mean / sourceChroma.mean : 1;
  const mismatchSeverity = Math.max(
    smoothstep(9, 30, Math.abs(lumaDeltaRaw)),
    smoothstep(7, 28, chromaDeltaRaw),
    smoothstep(0.045, 0.18, Math.abs(saturationDeltaRaw)),
    smoothstep(0.06, 0.3, Math.abs(Math.log(Math.max(0.01, chromaRatioRaw))))
  );
  const significantMismatch = mismatchSeverity >= 0.5;
  const reportedSharedRatio = alignment && alignment.sharedMask
    ? Math.max(0, Math.min(1, Number(alignment.sharedMask.sharedRatio) || 0))
    : 1;
  // A small shared patch can still provide a hint, but it must not drive a
  // full-frame correction when the AI result replaced most of the image.
  const sharedEvidenceScale = reportedSharedRatio < 0.32
    ? lerp(0.52, 1, smoothstep(0.12, 0.32, reportedSharedRatio))
    : 1;
  const evidenceReliability = (
    lerp(0.56, 1, smoothstep(0.14, 0.5, reportedSharedRatio)) *
    lerp(0.72, 1, smoothstep(18, 96, sourceY.weight))
  ) * sharedEvidenceScale;
  const limits = getColorProfileLimits(config, mismatchSeverity);
  const toneStrength = Math.min(lerp(0.72, 0.88, mismatchSeverity), luminanceAmount * lerp(0.82, 0.98, mismatchSeverity)) * evidenceReliability;
  const colorStrength = Math.min(lerp(0.82, 0.92, mismatchSeverity), colorAmount * lerp(0.86, 1.02, mismatchSeverity)) * evidenceReliability;
  const saturationStrength = saturationAmount * lerp(1, 1.24, mismatchSeverity) * evidenceReliability;
  const midDelta = Math.max(-limits.toneCap, Math.min(limits.toneCap, lumaDeltaRaw * toneStrength));
  const shadowRawDelta = shadowDeltaStats.weight > 16 ? shadowDeltaStats.center : lumaDeltaRaw;
  const highlightRawDelta = highlightDeltaStats.weight > 16 ? highlightDeltaStats.center : lumaDeltaRaw;
  const shadowDelta = Math.max(-limits.shadowCap, Math.min(limits.shadowCap, (shadowRawDelta * 0.52 + lumaDeltaRaw * 0.24) * toneStrength));
  const highlightDelta = Math.max(-limits.shadowCap, Math.min(limits.shadowCap, (highlightRawDelta * 0.48 + lumaDeltaRaw * 0.2) * toneStrength));
  const neutralWeight = Math.min(sourceNeutralU.weight, referenceNeutralU.weight);
  const neutralMix = neutralWeight > 18 ? lerp(0.38, 0.54, mismatchSeverity) : 0;
  const neutralRawU = neutralWeight > 18 ? neutralUDeltaStats.center : 0;
  const neutralRawV = neutralWeight > 18 ? neutralVDeltaStats.center : 0;
  const uDelta = Math.max(-limits.colorCap, Math.min(limits.colorCap, (uRawDelta * (1 - neutralMix * 0.45) + neutralRawU * neutralMix * 0.45) * colorStrength));
  const vDelta = Math.max(-limits.colorCap, Math.min(limits.colorCap, (vRawDelta * (1 - neutralMix * 0.45) + neutralRawV * neutralMix * 0.45) * colorStrength));
  const neutralUDelta = Math.max(-limits.colorCap * 0.5, Math.min(limits.colorCap * 0.5, neutralRawU * neutralMix * colorStrength));
  const neutralVDelta = Math.max(-limits.colorCap * 0.5, Math.min(limits.colorCap * 0.5, neutralRawV * neutralMix * colorStrength));
  const saturationFactor = Math.max(limits.saturationMin, Math.min(limits.saturationMax, 1 + saturationDeltaRaw * 1.28 * saturationStrength));
  const rawChromaScale = chromaRatioRaw;
  const chromaScale = Math.max(limits.chromaMin, Math.min(limits.chromaMax, 1 + (rawChromaScale - 1) * colorStrength));
  const toneCurve = buildToneCurveProfile(sourceChannels, referenceChannels, weights, validAny, toneStrength, limits, mismatchSeverity);
  return {
    midDelta,
    shadowDelta,
    highlightDelta,
    uDelta,
    vDelta,
    neutralUDelta,
    neutralVDelta,
    chromaScale,
    saturationFactor,
    toneCurve,
    tonalChroma: estimateTonalChroma(sourceChannels, referenceChannels, weights, validAny, uRawDelta, vRawDelta, colorStrength, limits.colorCap * 0.75),
    significantMismatch,
    mismatchSeverity,
    evidenceReliability,
    subjectWeight: sourceY.weight,
    gate: buildColorGate(sourceChannels.y, sharedMask, width, height),
    sharedMask: alignment && alignment.sharedMask ? {
      sharedRatio: Number(alignment.sharedMask.sharedRatio) || 0,
      excludedRatio: Number(alignment.sharedMask.excludedRatio) || 0,
      effectiveWeight: Number(alignment.sharedMask.effectiveWeight) || 0,
      exclusionReasons: Array.isArray(alignment.sharedMask.exclusionReasons)
        ? alignment.sharedMask.exclusionReasons.slice(0, 8)
        : []
    } : null,
    weight: sourceY.weight,
    raw: {
      significantMismatch,
      mismatchSeverity,
      evidenceReliability,
      lumaDeltaRaw,
      chromaDeltaRaw,
      saturationDeltaRaw,
      chromaRatioRaw,
      lumaDeltaStats,
      shadowDeltaStats,
      highlightDeltaStats,
      uDeltaStats,
      vDeltaStats,
      neutralUDeltaStats,
      neutralVDeltaStats,
      saturationDeltaStats,
      chromaRatioStats,
      sourceY,
      referenceY,
      sourceShadowY,
      referenceShadowY,
      sourceHighlightY,
      referenceHighlightY,
      sourceU,
      referenceU,
      sourceV,
      referenceV,
      sourceNeutralU,
      referenceNeutralU,
      sourceNeutralV,
      referenceNeutralV,
      sourceSat,
      referenceSat,
      sourceChroma,
      referenceChroma
    }
  };
}
