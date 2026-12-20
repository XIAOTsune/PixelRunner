import { applyGlobalAndLocalWarp, buildDenseMeshGrid, interpolateMeshOffset } from "../../shared/blend-match-warp.js";
import { DEFAULT_BLEND_MATCH_CONFIG, getNowMs, readFiniteNumber, readOptionalNumber,
  resizeSampleForFastAlignment, roundMetric } from "./blend-match-common.js";

export function buildLuma(data, width, height) {
  const luma = new Float32Array(width * height);
  for (let index = 0, pixel = 0; pixel < luma.length; index += 4, pixel += 1) {
    const alpha = Number(data[index + 3]) / 255;
    luma[pixel] = alpha <= 0.02
      ? 0
      : (0.2126 * Number(data[index]) + 0.7152 * Number(data[index + 1]) + 0.0722 * Number(data[index + 2])) * alpha;
  }
  return luma;
}

export function buildSobelMagnitude(luma, width, height) {
  const out = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      const gx =
        -luma[i - width - 1] + luma[i - width + 1] -
        2 * luma[i - 1] + 2 * luma[i + 1] -
        luma[i + width - 1] + luma[i + width + 1];
      const gy =
        -luma[i - width - 1] - 2 * luma[i - width] - luma[i - width + 1] +
        luma[i + width - 1] + 2 * luma[i + width] + luma[i + width + 1];
      out[i] = Math.sqrt(gx * gx + gy * gy);
    }
  }
  return out;
}

export function buildSobelField(luma, width, height) {
  const length = width * height;
  const gxOut = new Float32Array(length);
  const gyOut = new Float32Array(length);
  const mag = new Float32Array(length);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      const gx =
        -luma[i - width - 1] + luma[i - width + 1] -
        2 * luma[i - 1] + 2 * luma[i + 1] -
        luma[i + width - 1] + luma[i + width + 1];
      const gy =
        -luma[i - width - 1] - 2 * luma[i - width] - luma[i - width + 1] +
        luma[i + width - 1] + 2 * luma[i + width] + luma[i + width + 1];
      gxOut[i] = gx;
      gyOut[i] = gy;
      mag[i] = Math.sqrt(gx * gx + gy * gy);
    }
  }
  return { gx: gxOut, gy: gyOut, mag };
}

function sampleFloatBilinear(buffer, width, height, x, y) {
  const sx = Math.max(0, Math.min(width - 1, x));
  const sy = Math.max(0, Math.min(height - 1, y));
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = sx - x0;
  const ty = sy - y0;
  const i00 = y0 * width + x0;
  const i10 = y0 * width + x1;
  const i01 = y1 * width + x0;
  const i11 = y1 * width + x1;
  const top = buffer[i00] * (1 - tx) + buffer[i10] * tx;
  const bottom = buffer[i01] * (1 - tx) + buffer[i11] * tx;
  return top * (1 - ty) + bottom * ty;
}

function scoreTransform(source, reference, width, height, dx, dy, scale, stride, region = null) {
  return scoreAffineTransform(source, reference, width, height, {
    dx,
    dy,
    scaleX: scale,
    scaleY: scale,
    rotation: 0
  }, stride, region);
}

function scoreAffineTransform(source, reference, width, height, transform, stride, region = null) {
  let sumA = 0;
  let sumB = 0;
  let sumAA = 0;
  let sumBB = 0;
  let sumAB = 0;
  let count = 0;
  const step = Math.max(1, Number(stride) || 1);
  const scaleX = Math.max(0.92, Math.min(1.08, Number(transform && transform.scaleX) || 1));
  const scaleY = Math.max(0.92, Math.min(1.08, Number(transform && transform.scaleY) || 1));
  const rotationDeg = Number(transform && transform.rotation) || 0;
  const dx = Number(transform && transform.dx) || 0;
  const dy = Number(transform && transform.dy) || 0;
  const startX = Math.max(1, region ? region.left : 1);
  const endX = Math.min(width - 1, region ? region.right : width - 1);
  const startY = Math.max(1, region ? region.top : 1);
  const endY = Math.min(height - 1, region ? region.bottom : height - 1);
  const maxW = width - 1;
  const maxH = height - 1;

  // Pure integer translation fast path (exact same sampled grid as affine path).
  if (rotationDeg === 0 && scaleX === 1 && scaleY === 1 && Number.isInteger(dx) && Number.isInteger(dy)) {
    const minY = Math.max(startY, 1 - dy);
    const maxY = Math.min(endY, maxH - dy);
    const minX = Math.max(startX, 1 - dx);
    const maxX = Math.min(endX, maxW - dx);
    const firstY = minY <= startY ? startY : startY + Math.ceil((minY - startY) / step) * step;
    const firstX = minX <= startX ? startX : startX + Math.ceil((minX - startX) / step) * step;
    for (let y = firstY; y < maxY; y += step) {
      const refRow = y * width;
      const srcRow = (y + dy) * width + dx;
      for (let x = firstX; x < maxX; x += step) {
        const a = source[srcRow + x];
        const b = reference[refRow + x];
        if (a < 8 && b < 8) continue;
        sumA += a;
        sumB += b;
        sumAA += a * a;
        sumBB += b * b;
        sumAB += a * b;
        count += 1;
      }
    }
  } else {
    const cx = width * 0.5;
    const cy = height * 0.5;
    const rotation = (rotationDeg * Math.PI) / 180;
    const cos = Math.cos(-rotation);
    const sin = Math.sin(-rotation);
    const invScaleX = 1 / scaleX;
    const invScaleY = 1 / scaleY;
    const ax = cos * invScaleX;
    const bx = -sin * invScaleX;
    const ay = sin * invScaleY;
    const by = cos * invScaleY;
    const stepX = ax * step;
    const stepY = ay * step;
    const baseLocalX = startX - cx;
    const rowBaseX = cx + baseLocalX * ax + dx;
    const rowBaseY = cy + baseLocalX * ay + dy;
    for (let y = startY; y < endY; y += step) {
      const refRow = y * width;
      const localY = y - cy;
      let sourceX = rowBaseX + localY * bx;
      let sourceY = rowBaseY + localY * by;
      for (let x = startX; x < endX; x += step) {
        if (sourceX >= 1 && sourceX < maxW && sourceY >= 1 && sourceY < maxH) {
          const ix = (sourceX + 0.5) | 0;
          const iy = (sourceY + 0.5) | 0;
          const a = source[iy * width + ix];
          const b = reference[refRow + x];
          if (a >= 8 || b >= 8) {
            sumA += a;
            sumB += b;
            sumAA += a * a;
            sumBB += b * b;
            sumAB += a * b;
            count += 1;
          }
        }
        sourceX += stepX;
        sourceY += stepY;
      }
    }
  }
  if (count < 64) return -1;
  const numerator = sumAB - (sumA * sumB) / count;
  const denomA = sumAA - (sumA * sumA) / count;
  const denomB = sumBB - (sumB * sumB) / count;
  const denom = Math.sqrt(Math.max(0.0001, denomA * denomB));
  return numerator / denom;
}

function scoreGradientFieldOffset(sourceField, referenceField, width, height, dx, dy, stride, region = null) {
  let sumA = 0;
  let sumB = 0;
  let sumAA = 0;
  let sumBB = 0;
  let sumAB = 0;
  let directionSum = 0;
  let overlapSum = 0;
  let weightSum = 0;
  let count = 0;
  const startX = Math.max(1, region ? region.left : 1);
  const endX = Math.min(width - 1, region ? region.right : width - 1);
  const startY = Math.max(1, region ? region.top : 1);
  const endY = Math.min(height - 1, region ? region.bottom : height - 1);
  const step = Math.max(1, Number(stride) || 1);
  for (let y = startY; y < endY; y += step) {
    const sourceY = y + dy;
    if (sourceY < 1 || sourceY >= height - 1) continue;
    const refRow = y * width;
    for (let x = startX; x < endX; x += step) {
      const sourceX = x + dx;
      if (sourceX < 1 || sourceX >= width - 1) continue;
      const refIndex = refRow + x;
      const sourceIndex = sourceY * width + sourceX;
      const a = sourceField.mag[sourceIndex];
      const b = referenceField.mag[refIndex];
      if (a < 6 && b < 6) continue;
      const edgeWeight = Math.min(2.4, Math.max(a, b) / 18) * (0.35 + Math.min(a, b) / Math.max(1, Math.max(a, b)) * 0.65);
      sumA += a * edgeWeight;
      sumB += b * edgeWeight;
      sumAA += a * a * edgeWeight;
      sumBB += b * b * edgeWeight;
      sumAB += a * b * edgeWeight;
      const sourceMag = Math.max(0.001, a);
      const refMag = Math.max(0.001, b);
      const sourceGx = sourceField.gx[sourceIndex];
      const sourceGy = sourceField.gy[sourceIndex];
      const cos = (
        sourceGx * referenceField.gx[refIndex] +
        sourceGy * referenceField.gy[refIndex]
      ) / Math.max(0.001, sourceMag * refMag);
      directionSum += Math.max(-1, Math.min(1, cos)) * edgeWeight;
      overlapSum += (Math.min(a, b) / Math.max(1, Math.max(a, b))) * edgeWeight;
      weightSum += edgeWeight;
      count += 1;
    }
  }
  if (count < 36 || weightSum <= 0) {
    return { score: -1, ncc: -1, direction: 0, overlap: 0, count };
  }
  const numerator = sumAB - (sumA * sumB) / weightSum;
  const denomA = sumAA - (sumA * sumA) / weightSum;
  const denomB = sumBB - (sumB * sumB) / weightSum;
  const denom = Math.sqrt(Math.max(0.0001, denomA * denomB));
  const ncc = numerator / denom;
  const direction = directionSum / weightSum;
  const overlap = overlapSum / weightSum;
  return {
    score: ncc * 0.62 + direction * 0.28 + overlap * 0.1,
    ncc,
    direction,
    overlap,
    count
  };
}

function scoreGradientFieldWarp(sourceField, referenceField, width, height, transform, local, stride, movingTiles = null) {
  let sumA = 0;
  let sumB = 0;
  let sumAA = 0;
  let sumBB = 0;
  let sumAB = 0;
  let directionSum = 0;
  let overlapSum = 0;
  let weightSum = 0;
  let count = 0;
  const cx = width / 2;
  const cy = height / 2;
  const scaleX = Math.max(0.92, Math.min(1.08, Number(transform && transform.scaleX) || 1));
  const scaleY = Math.max(0.92, Math.min(1.08, Number(transform && transform.scaleY) || 1));
  const rotation = ((Number(transform && transform.rotation) || 0) * Math.PI) / 180;
  const cos = Math.cos(-rotation);
  const sin = Math.sin(-rotation);
  const dx = Number(transform && transform.dx) || 0;
  const dy = Number(transform && transform.dy) || 0;
  const mesh = local && local.applied ? buildDenseMeshGrid(local, width, height) : null;
  const localStrength = mesh ? Math.max(0, Math.min(1, Number(local.strength) || DEFAULT_BLEND_MATCH_CONFIG.localMeshStrength)) : 0;
  const startX = 1, endX = width - 1, startY = 1, endY = height - 1;
  const step = Math.max(1, Number(stride) || 1);
  for (let y = startY; y < endY; y += step) {
    const refRow = y * width;
    for (let x = startX; x < endX; x += step) {
      if (movingTiles && !movingTiles.cells[Math.floor(y * movingTiles.rows / height) * movingTiles.cols + Math.floor(x * movingTiles.cols / width)]) continue;
      const localX = x - cx;
      const localY = y - cy;
      let sourceX = cx + ((localX * cos - localY * sin) / scaleX) + dx;
      let sourceY = cy + ((localX * sin + localY * cos) / scaleY) + dy;
      if (mesh) {
        const flow = interpolateMeshOffset(mesh, x, y);
        sourceX += flow.dx * localStrength;
        sourceY += flow.dy * localStrength;
      }
      if (sourceX < 1 || sourceX >= width - 1 || sourceY < 1 || sourceY >= height - 1) continue;
      const refIndex = refRow + x;
      const a = sampleFloatBilinear(sourceField.mag, width, height, sourceX, sourceY);
      const b = referenceField.mag[refIndex];
      if (a < 6 && b < 6) continue;
      const edgeWeight = Math.min(2.4, Math.max(a, b) / 18) * (0.35 + Math.min(a, b) / Math.max(1, Math.max(a, b)) * 0.65);
      sumA += a * edgeWeight;
      sumB += b * edgeWeight;
      sumAA += a * a * edgeWeight;
      sumBB += b * b * edgeWeight;
      sumAB += a * b * edgeWeight;
      const refMag = Math.max(0.001, b);
      const sourceGx = sampleFloatBilinear(sourceField.gx, width, height, sourceX, sourceY);
      const sourceGy = sampleFloatBilinear(sourceField.gy, width, height, sourceX, sourceY);
      // Interpolating oriented vectors shortens them where adjacent directions
      // differ. Normalize the interpolated vector itself for angular agreement.
      const cosAngle = (
        sourceGx * referenceField.gx[refIndex] +
        sourceGy * referenceField.gy[refIndex]
      ) / Math.max(0.001, Math.hypot(sourceGx, sourceGy) * refMag);
      directionSum += Math.max(-1, Math.min(1, cosAngle)) * edgeWeight;
      overlapSum += (Math.min(a, b) / Math.max(1, Math.max(a, b))) * edgeWeight;
      weightSum += edgeWeight;
      count += 1;
    }
  }
  if (count < 64 || weightSum <= 0) {
    return { score: -1, ncc: -1, direction: 0, overlap: 0, count };
  }
  const numerator = sumAB - (sumA * sumB) / weightSum;
  const denomA = sumAA - (sumA * sumA) / weightSum;
  const denomB = sumBB - (sumB * sumB) / weightSum;
  const denom = Math.sqrt(Math.max(0.0001, denomA * denomB));
  const ncc = numerator / denom;
  const direction = directionSum / weightSum;
  const overlap = overlapSum / weightSum;
  return {
    score: ncc * 0.62 + direction * 0.28 + overlap * 0.1,
    ncc,
    direction,
    overlap,
    count
  };
}

function buildScaleCandidates(maxScalePercent, enabled) {
  if (!enabled || !(maxScalePercent > 0)) return [1];
  const maxScale = Math.max(0, Math.min(4, Number(maxScalePercent) || 0));
  const out = [1];
  const unit = maxScale <= 1.25 ? 0.25 : 0.5;
  for (let step = unit; step <= maxScale + 0.001; step += unit) {
    out.push(1 - step / 100, 1 + step / 100);
  }
  if (Math.abs(maxScale % unit) > 0.001) {
    out.push(1 - maxScale / 100, 1 + maxScale / 100);
  }
  return out.sort((a, b) => Math.abs(a - 1) - Math.abs(b - 1));
}

function buildSymmetricCandidates(maxValue, enabled, unit = 1) {
  if (!enabled || !(maxValue > 0)) return [0];
  const max = Math.max(0, Number(maxValue) || 0);
  const step = Math.max(0.05, Number(unit) || 1);
  const raw = [0];
  for (let value = step; value <= max + 0.001; value += step) {
    raw.push(-value, value);
  }
  if (Math.abs(max % step) > 0.001) raw.push(-max, max);
  return Array.from(new Set(raw)).sort((a, b) => Math.abs(a) - Math.abs(b));
}

function buildOffsetCandidates(maxOffset, step = 1, center = 0, radius = null) {
  const max = Math.max(0, Number(maxOffset) || 0);
  const stride = Math.max(1, Math.round(Number(step) || 1));
  const origin = Math.max(-max, Math.min(max, Math.round(Number(center) || 0)));
  const searchRadius = radius === null || radius === undefined
    ? max
    : Math.max(0, Math.min(max, Number(radius) || 0));
  const start = Math.max(-max, Math.round(origin - searchRadius));
  const end = Math.min(max, Math.round(origin + searchRadius));
  const values = [];
  for (let value = start; value <= end; value += stride) {
    values.push(Math.round(value));
  }
  values.push(start, origin, end);
  if (radius === null || radius === undefined) {
    values.push(-max, 0, max);
  }
  return Array.from(new Set(values)).sort((a, b) => {
    const da = Math.abs(a - origin);
    const db = Math.abs(b - origin);
    return da === db ? Math.abs(a) - Math.abs(b) : da - db;
  });
}

function refineTranslationAlignment(sourceGrad, refGrad, width, height, base, baseSecondScore, sampleOffset, stride) {
  const offsetWindow = Math.max(1, Math.min(2, Math.round(sampleOffset / 5)));
  const refineStride = Math.max(1, stride);
  const baseDx = Number(base && base.dx) || 0;
  const baseDy = Number(base && base.dy) || 0;
  let best = {
    dx: baseDx,
    dy: baseDy,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    score: Number(base && base.score) || -1
  };
  let second = Number(baseSecondScore) || -1;
  for (let dy = baseDy - offsetWindow; dy <= baseDy + offsetWindow; dy += 1) {
    for (let dx = baseDx - offsetWindow; dx <= baseDx + offsetWindow; dx += 1) {
      const score = scoreAffineTransform(sourceGrad, refGrad, width, height, { dx, dy, scaleX: 1, scaleY: 1, rotation: 0 }, refineStride);
      if (score > best.score) {
        second = best.score;
        best = { dx, dy, scaleX: 1, scaleY: 1, rotation: 0, score };
      } else if (score > second) {
        second = score;
      }
    }
  }
  return {
    ...best,
    secondScore: second
  };
}

function refineAffineAlignment(sourceGrad, refGrad, width, height, base, baseSecondScore, config, sampleOffset, stride) {
  const maxRotation = Math.max(0, Number(config.alignmentMaxRotation) || 0);
  const rotationCandidates = buildSymmetricCandidates(maxRotation, true, 0.25);
  const maxStretch = config.alignmentScaleEnabled ? Math.max(0, Number(config.alignmentMaxStretch) || 0) : 0;
  const stretchStep = maxStretch <= 1.5 ? 0.25 : 0.5;
  const stretchValues = buildSymmetricCandidates(maxStretch, maxStretch > 0, stretchStep);
  const offsetWindow = Math.max(1, Math.min(2, Math.round(sampleOffset / 5)));
  const refineStride = Math.max(1, stride);
  const baseScale = Math.max(0.92, Math.min(1.08, Number(base && base.scale) || 1));
  const minDx = (Number(base && base.dx) || 0) - offsetWindow;
  const maxDx = (Number(base && base.dx) || 0) + offsetWindow;
  const minDy = (Number(base && base.dy) || 0) - offsetWindow;
  const maxDy = (Number(base && base.dy) || 0) + offsetWindow;
  const minScale = Math.max(0.92, baseScale * (1 - maxStretch / 100));
  const maxScale = Math.min(1.08, baseScale * (1 + maxStretch / 100));
  const clampScale = (value) => Math.max(minScale, Math.min(maxScale, value));
  const clampRot = (value) => Math.max(-maxRotation, Math.min(maxRotation, value));

  let best = {
    dx: Number(base && base.dx) || 0,
    dy: Number(base && base.dy) || 0,
    scaleX: baseScale,
    scaleY: baseScale,
    rotation: 0,
    score: Number(base && base.score) || -1
  };
  let second = Number(baseSecondScore) || -1;
  const visited = new Set();

  const evaluate = (dx, dy, scaleX, scaleY, rotation) => {
    const safeDx = Math.max(minDx, Math.min(maxDx, Math.round(dx)));
    const safeDy = Math.max(minDy, Math.min(maxDy, Math.round(dy)));
    const safeScaleX = clampScale(scaleX);
    const safeScaleY = clampScale(scaleY);
    const safeRot = clampRot(rotation);
    const key = `${safeDx}|${safeDy}|${Math.round(safeScaleX * 100000)}|${Math.round(safeScaleY * 100000)}|${Math.round(safeRot * 1000)}`;
    if (visited.has(key)) return;
    visited.add(key);
    const score = scoreAffineTransform(
      sourceGrad,
      refGrad,
      width,
      height,
      { dx: safeDx, dy: safeDy, scaleX: safeScaleX, scaleY: safeScaleY, rotation: safeRot },
      refineStride
    );
    if (score > best.score) {
      second = best.score;
      best = { dx: safeDx, dy: safeDy, scaleX: safeScaleX, scaleY: safeScaleY, rotation: safeRot, score };
    } else if (score > second) {
      second = score;
    }
  };

  // Seed exact starting point at refineStride.
  evaluate(best.dx, best.dy, best.scaleX, best.scaleY, 0);

  // Pass 1: Decoupled coordinate sweeps around global optimum (~70 evals instead of 15,375).
  if (rotationCandidates.length > 1) {
    const anchor = { ...best };
    for (const rotation of rotationCandidates) {
      evaluate(anchor.dx, anchor.dy, anchor.scaleX, anchor.scaleY, rotation);
    }
  }

  if (stretchValues.length > 1) {
    const anchor = { ...best };
    for (const v of stretchValues) {
      const s = baseScale * (1 + v / 100);
      evaluate(anchor.dx, anchor.dy, s, anchor.scaleY, anchor.rotation);
    }
    const afterX = { ...best };
    for (const v of stretchValues) {
      const s = baseScale * (1 + v / 100);
      evaluate(afterX.dx, afterX.dy, afterX.scaleX, s, afterX.rotation);
    }
    // Check isotropic and anti-symmetric diagonal directions in (scaleX, scaleY).
    for (const v of stretchValues) {
      if (Math.abs(v) < 0.0001) continue;
      const sp = baseScale * (1 + v / 100);
      const sm = baseScale * (1 - v / 100);
      evaluate(anchor.dx, anchor.dy, sp, sp, anchor.rotation);
      evaluate(anchor.dx, anchor.dy, sp, sm, anchor.rotation);
    }
  }

  // Re-center translation with the updated rotation/stretch.
  {
    const anchor = { ...best };
    for (let dy = minDy; dy <= maxDy; dy += 1) {
      for (let dx = minDx; dx <= maxDx; dx += 1) {
        evaluate(dx, dy, anchor.scaleX, anchor.scaleY, anchor.rotation);
      }
    }
  }

  // Pass 2: Coupled fine polish around the converged basin (~45 evals).
  if (rotationCandidates.length > 1) {
    const anchor = { ...best };
    for (const dRot of [-0.5, -0.25, 0.25, 0.5]) {
      evaluate(anchor.dx, anchor.dy, anchor.scaleX, anchor.scaleY, anchor.rotation + dRot);
    }
  }
  if (stretchValues.length > 1) {
    const anchor = { ...best };
    const fineStep = 0.0025;
    for (const sy of [-fineStep, 0, fineStep]) {
      for (const sx of [-fineStep, 0, fineStep]) {
        evaluate(anchor.dx, anchor.dy, anchor.scaleX + sx, anchor.scaleY + sy, anchor.rotation);
      }
    }
    if (stretchStep > 0.25) {
      const anchor2 = { ...best };
      for (const sy of [-0.005, 0, 0.005]) {
        for (const sx of [-0.005, 0, 0.005]) {
          evaluate(anchor2.dx, anchor2.dy, anchor2.scaleX + sx, anchor2.scaleY + sy, anchor2.rotation);
        }
      }
    }
  }
  if (rotationCandidates.length > 1 && stretchValues.length > 1) {
    const anchor = { ...best };
    for (const dRot of [-0.25, 0.25]) {
      for (const delta of [-0.0025, 0, 0.0025]) {
        evaluate(anchor.dx, anchor.dy, anchor.scaleX + delta, anchor.scaleY + delta, anchor.rotation + dRot);
        if (delta !== 0) {
          evaluate(anchor.dx, anchor.dy, anchor.scaleX + delta, anchor.scaleY - delta, anchor.rotation + dRot);
        }
      }
    }
  }
  {
    const anchor = { ...best };
    for (let dy = anchor.dy - 1; dy <= anchor.dy + 1; dy += 1) {
      for (let dx = anchor.dx - 1; dx <= anchor.dx + 1; dx += 1) {
        evaluate(dx, dy, anchor.scaleX, anchor.scaleY, anchor.rotation);
      }
    }
  }

  return {
    ...best,
    secondScore: second
  };
}

function selectConservativeAlignmentModel(translationBest, affineBest) {
  const safeTranslation = translationBest && Number.isFinite(Number(translationBest.score))
    ? translationBest
    : { dx: 0, dy: 0, scaleX: 1, scaleY: 1, rotation: 0, score: -1, secondScore: -1 };
  const safeAffine = affineBest && Number.isFinite(Number(affineBest.score))
    ? affineBest
    : safeTranslation;
  const scaleDelta = Math.max(Math.abs((Number(safeAffine.scaleX) || 1) - 1), Math.abs((Number(safeAffine.scaleY) || 1) - 1));
  const stretchDelta = Math.abs((Number(safeAffine.scaleX) || 1) - (Number(safeAffine.scaleY) || 1));
  const rotationDelta = Math.abs(Number(safeAffine.rotation) || 0);
  const affineComplexity = scaleDelta * 100 + stretchDelta * 80 + rotationDelta * 0.55;
  const affineGain = Number(safeAffine.score) - Number(safeTranslation.score);
  const translationIsUsable = Number(safeTranslation.score) >= 0.18;
  const minAffineGain = translationIsUsable
    ? 0.012 + Math.min(0.028, affineComplexity * 0.006)
    : 0.006;
  const affineHasMeaningfulTransform =
    scaleDelta >= 0.0012 ||
    stretchDelta >= 0.001 ||
    rotationDelta >= 0.035;
  const preferTranslation =
    translationIsUsable &&
    affineHasMeaningfulTransform &&
    affineGain < minAffineGain;
  return {
    best: preferTranslation ? safeTranslation : safeAffine,
    rejectedAffine: preferTranslation,
    reason: preferTranslation ? "translation-preferred-over-weak-affine" : "affine-accepted",
    translationScore: Number(safeTranslation.score) || -1,
    affineScore: Number(safeAffine.score) || -1,
    affineGain,
    minAffineGain,
    scaleDelta,
    stretchDelta,
    rotationDelta,
    affineComplexity
  };
}

function getLargeOffsetStep(sampleOffset) {
  const max = Math.max(1, Number(sampleOffset) || 1);
  if (max > 96) return 8;
  if (max > 48) return 6;
  if (max > 28) return 4;
  if (max > 16) return 2;
  return 1;
}

function pickRepresentativeScales(scaleCandidates) {
  if (!Array.isArray(scaleCandidates) || scaleCandidates.length <= 3) {
    return Array.isArray(scaleCandidates) && scaleCandidates.length ? scaleCandidates : [1];
  }
  const sorted = scaleCandidates.slice().sort((a, b) => a - b);
  const minScale = sorted[0];
  const maxScale = sorted[sorted.length - 1];
  const midLow = 1 - (1 - minScale) * 0.55;
  const midHigh = 1 + (maxScale - 1) * 0.55;
  const nearest = (target) => sorted.reduce((best, cur) => (Math.abs(cur - target) < Math.abs(best - target) ? cur : best), 1);
  return Array.from(new Set([1, nearest(midLow), nearest(midHigh)])).sort((a, b) => Math.abs(a - 1) - Math.abs(b - 1));
}

function pickNeighborScales(scaleCandidates, centerScale, includeUnit = true) {
  if (!Array.isArray(scaleCandidates) || scaleCandidates.length <= 1) return [1];
  const sorted = scaleCandidates.slice().sort((a, b) => a - b);
  let nearestIdx = 0;
  let nearestDiff = Infinity;
  for (let i = 0; i < sorted.length; i += 1) {
    const diff = Math.abs(sorted[i] - centerScale);
    if (diff < nearestDiff) {
      nearestDiff = diff;
      nearestIdx = i;
    }
  }
  const picked = [sorted[nearestIdx]];
  if (nearestIdx > 0) picked.push(sorted[nearestIdx - 1]);
  if (nearestIdx + 1 < sorted.length) picked.push(sorted[nearestIdx + 1]);
  if (includeUnit && !picked.some((s) => Math.abs(s - 1) < 1e-6)) picked.push(1);
  return picked;
}

function searchGlobalAlignment(sourceGrad, refGrad, width, height, sampleOffset, scaleCandidates, stride) {
  const coarseStep = getLargeOffsetStep(sampleOffset);
  const coarseStride = Math.max(1, Math.floor((Number(stride) || 1) * (coarseStep >= 6 ? 1.65 : coarseStep >= 4 ? 1.35 : 1)));
  let best = { dx: 0, dy: 0, scale: 1, score: -1 };
  let second = -1;
  let translationBase = { dx: 0, dy: 0, scale: 1, score: -1 };
  let translationSecond = -1;
  const visited = new Set();
  const update = (dx, dy, scale, score) => {
    if (Math.abs(scale - 1) < 0.000001) {
      if (score > translationBase.score) {
        translationSecond = translationBase.score;
        translationBase = { dx, dy, scale: 1, score };
      } else if (score > translationSecond) {
        translationSecond = score;
      }
    }
    if (score > best.score) {
      second = best.score;
      best = { dx, dy, scale, score };
    } else if (score > second) {
      second = score;
    }
  };
  const runGrid = (maxOffset, step, centerDx, centerDy, activeStride, scales, radius = null) => {
    const dxValues = buildOffsetCandidates(maxOffset, step, centerDx, radius);
    const dyValues = buildOffsetCandidates(maxOffset, step, centerDy, radius);
    scales.forEach((scale) => {
      const scaleKey = Math.round(scale * 100000);
      dyValues.forEach((dy) => {
        dxValues.forEach((dx) => {
          const key = `${dx}|${dy}|${scaleKey}|${activeStride}`;
          if (visited.has(key)) return;
          visited.add(key);
          const score = scoreTransform(sourceGrad, refGrad, width, height, dx, dy, scale, activeStride);
          update(dx, dy, scale, score);
        });
      });
    });
  };
  const coarseScales = coarseStep > 1 ? pickRepresentativeScales(scaleCandidates) : scaleCandidates;
  runGrid(sampleOffset, coarseStep, 0, 0, coarseStride, coarseScales);
  if (scaleCandidates.length > coarseScales.length) {
    // Sweep all scale candidates at the top translation before refining.
    runGrid(sampleOffset, 1, best.dx, best.dy, Math.max(1, stride), scaleCandidates, 0);
  }
  if (coarseStep > 1) {
    const refineRadius = Math.min(sampleOffset, Math.max(3, coarseStep * 2));
    const midScales = pickNeighborScales(scaleCandidates, best.scale, true);
    runGrid(sampleOffset, Math.max(1, Math.floor(coarseStep / 2)), best.dx, best.dy, Math.max(1, stride), midScales, refineRadius);
    if (scaleCandidates.length > midScales.length) {
      runGrid(sampleOffset, 1, best.dx, best.dy, Math.max(1, stride), scaleCandidates, 0);
    }
    const fineScales = pickNeighborScales(scaleCandidates, best.scale, true);
    runGrid(sampleOffset, 1, best.dx, best.dy, Math.max(1, stride), fineScales, Math.min(sampleOffset, 2));
  }
  return {
    best,
    second,
    translationBase,
    translationSecond,
    coarseStep,
    coarseStride
  };
}

function searchGlobalAlignmentWithCpuPyramid(sourceSample, referenceSample, sourceGrad, refGrad, width, height, sampleOffset, scaleCandidates, stride) {
  const startedAt = getNowMs();
  const maxEdge = Math.max(width, height);
  const runFullSearch = (reason, details = {}) => {
    const search = searchGlobalAlignment(sourceGrad, refGrad, width, height, sampleOffset, scaleCandidates, stride);
    search.cpuPyramid = {
      used: maxEdge > 192 && sampleOffset > 16,
      accepted: false,
      fallbackFullGlobal: true,
      reason,
      totalMs: Number((getNowMs() - startedAt).toFixed(1)),
      ...details
    };
    return search;
  };

  // Small samples are already cheap; the pyramid is only useful for larger previews.
  if (maxEdge <= 192 || sampleOffset <= 16) {
    return runFullSearch("sample-small");
  }

  const sourceProxy = resizeSampleForFastAlignment(sourceSample, 144);
  const referenceProxy = resizeSampleForFastAlignment(referenceSample, 144);
  if (sourceProxy.width !== referenceProxy.width || sourceProxy.height !== referenceProxy.height) {
    return runFullSearch("proxy-size-mismatch");
  }
  const factorX = Math.max(1, Number(sourceProxy.factorX) || 1);
  const factorY = Math.max(1, Number(sourceProxy.factorY) || 1);
  const proxyOffset = Math.max(1, Math.min(
    Math.floor(Math.min(sourceProxy.width, sourceProxy.height) * 0.45),
    Math.round(sampleOffset / Math.max(factorX, factorY))
  ));
  const proxyStartedAt = getNowMs();
  const proxySourceField = buildSobelField(buildLuma(sourceProxy.data, sourceProxy.width, sourceProxy.height), sourceProxy.width, sourceProxy.height);
  const proxyReferenceField = buildSobelField(buildLuma(referenceProxy.data, referenceProxy.width, referenceProxy.height), referenceProxy.width, referenceProxy.height);
  const proxyScales = pickRepresentativeScales(scaleCandidates);
  const proxySearch = searchGlobalAlignment(
    proxySourceField.mag,
    proxyReferenceField.mag,
    sourceProxy.width,
    sourceProxy.height,
    proxyOffset,
    proxyScales,
    Math.max(1, Math.round((Number(stride) || 1) / Math.max(factorX, factorY)))
  );
  const proxyMs = Number((getNowMs() - proxyStartedAt).toFixed(1));
  const proxyBest = proxySearch.best;
  const proxyGap = Number(proxyBest && proxyBest.score) - Math.max(0, Number(proxySearch.second) || -1);
  if (!proxyBest || !Number.isFinite(proxyBest.score) || proxyBest.score < 0.24 || proxyGap < 0.006) {
    return runFullSearch("proxy-low-confidence", {
      proxySize: { width: sourceProxy.width, height: sourceProxy.height },
      proxyOffset,
      proxyScore: Number.isFinite(Number(proxyBest && proxyBest.score)) ? Number(proxyBest.score.toFixed(4)) : -1,
      proxyGap: Number.isFinite(proxyGap) ? Number(proxyGap.toFixed(4)) : -1,
      proxyMs
    });
  }

  const seed = {
    dx: Math.max(-sampleOffset, Math.min(sampleOffset, Math.round(proxyBest.dx * factorX))),
    dy: Math.max(-sampleOffset, Math.min(sampleOffset, Math.round(proxyBest.dy * factorY))),
    scale: Number(proxyBest.scale) || 1
  };
  seed.cpuScore = scoreTransform(sourceGrad, refGrad, width, height, seed.dx, seed.dy, seed.scale, Math.max(1, stride));
  const seedRadius = Math.min(sampleOffset, Math.max(
    getLargeOffsetStep(sampleOffset) * 2,
    Math.ceil(Math.max(factorX, factorY) * 3)
  ));
  const refineStartedAt = getNowMs();
  const refined = searchGlobalAlignmentAroundSeed(sourceGrad, refGrad, width, height, sampleOffset, scaleCandidates, stride, seed, seedRadius);
  const refinedGap = Number(refined.best && refined.best.score) - Math.max(0, Number(refined.second) || -1);
  const refinedStrong = refined.best &&
    Number.isFinite(refined.best.score) &&
    refined.best.score >= Math.max(0.24, Number(seed.cpuScore) - 0.025) &&
    (refinedGap >= 0.006 || refined.best.score >= 0.46);
  if (!refinedStrong) {
    return runFullSearch("pyramid-refine-rejected", {
      proxySize: { width: sourceProxy.width, height: sourceProxy.height },
      proxyOffset,
      proxyScore: Number(proxyBest.score.toFixed(4)),
      proxyGap: Number(proxyGap.toFixed(4)),
      seed: { dx: seed.dx, dy: seed.dy },
      seedScore: Number.isFinite(seed.cpuScore) ? Number(seed.cpuScore.toFixed(4)) : -1,
      seedRadius,
      proxyMs,
      refineMs: Number((getNowMs() - refineStartedAt).toFixed(1))
    });
  }

  refined.cpuPyramid = {
    used: true,
    accepted: true,
    fallbackFullGlobal: false,
    reason: "pyramid-seed-refined",
    proxySize: { width: sourceProxy.width, height: sourceProxy.height },
    proxyOffset,
    proxyScore: Number(proxyBest.score.toFixed(4)),
    proxyGap: Number(proxyGap.toFixed(4)),
    seed: { dx: seed.dx, dy: seed.dy },
    seedScore: Number(seed.cpuScore.toFixed(4)),
    seedRadius,
    proxyMs,
    refineMs: Number((getNowMs() - refineStartedAt).toFixed(1)),
    totalMs: Number((getNowMs() - startedAt).toFixed(1))
  };
  return refined;
}

function normalizeGpuAlignmentSeedCandidate(candidate, fallbackStage = "gpu-seed") {
  if (!candidate || typeof candidate !== "object") return null;
  const dx = readFiniteNumber(candidate.sampleDx ?? candidate.rawSampleDx ?? candidate.dx);
  const dy = readFiniteNumber(candidate.sampleDy ?? candidate.rawSampleDy ?? candidate.dy);
  const scale = readFiniteNumber(candidate.scale ?? candidate.sampleScale ?? candidate.rawSampleScaleX ?? candidate.sampleScaleX, 1);
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(scale)) return null;
  return {
    dx,
    dy,
    scale: Math.max(0.92, Math.min(1.08, scale)),
    score: readOptionalNumber(candidate.score),
    secondScore: readOptionalNumber(candidate.secondScore),
    scoreGap: readOptionalNumber(candidate.scoreGap),
    sampleCount: Math.max(0, Math.round(readFiniteNumber(candidate.sampleCount))),
    directionAgreement: readOptionalNumber(candidate.directionAgreement),
    edgeOverlap: readOptionalNumber(candidate.edgeOverlap),
    stage: String(candidate.stage || fallbackStage || "gpu-seed")
  };
}

function normalizeGpuGlobalValidationSummary(summary) {
  if (!summary || typeof summary !== "object") return null;
  const best = summary.best && typeof summary.best === "object"
    ? normalizeGpuAlignmentSeedCandidate(summary.best, "gpu-validation-best")
    : null;
  const topK = Array.isArray(summary.topK || summary.topCandidates)
    ? (summary.topK || summary.topCandidates).slice(0, 8).map((candidate) => normalizeGpuAlignmentSeedCandidate(candidate, "gpu-validation-top-k")).filter(Boolean)
    : [];
  const score = readOptionalNumber(summary.score ?? (best && best.score));
  const secondScore = readOptionalNumber(summary.secondScore ?? (best && best.secondScore));
  const rawScoreGap = readOptionalNumber(summary.scoreGap ?? (best && best.scoreGap));
  const scoreGap = rawScoreGap !== null
    ? rawScoreGap
    : score !== null ? score - Math.max(0, secondScore !== null ? secondScore : -1) : null;
  const sampleCount = Math.max(0, Math.round(readFiniteNumber(summary.sampleCount ?? (best && best.sampleCount))));
  const directionAgreement = readOptionalNumber(summary.directionAgreement ?? (best && best.directionAgreement));
  const edgeOverlap = readOptionalNumber(summary.edgeOverlap ?? (best && best.edgeOverlap));
  return {
    schemaVersion: Number(summary.schemaVersion) || 1,
    backend: String(summary.backend || "gpu-webgl2-global-v1"),
    compact: summary.compact !== false,
    score,
    secondScore,
    scoreGap,
    sampleCount,
    directionAgreement,
    edgeOverlap,
    scoreCalls: Math.max(0, Math.round(readFiniteNumber(summary.scoreCalls))),
    scoreReadback: String(summary.scoreReadback || "candidate-summary"),
    best,
    topK
  };
}

function evaluateGpuGlobalValidationEvidence(seedInfo, sampleOffset, width, height) {
  const summary = seedInfo && seedInfo.validationSummary ? seedInfo.validationSummary : null;
  if (!summary) {
    return { ok: false, reason: "gpu-validation-summary-missing", summary: null };
  }
  const minSamples = Math.max(96, Math.round((Math.max(32, Math.min(width, height)) / Math.max(1, Math.round(Math.max(width, height) / 180))) * 0.35));
  const score = Number(summary.score);
  const scoreGap = Number(summary.scoreGap);
  const sampleCount = Number(summary.sampleCount) || 0;
  const directionAgreement = summary.directionAgreement === null ? null : Number(summary.directionAgreement);
  const edgeOverlap = summary.edgeOverlap === null ? null : Number(summary.edgeOverlap);
  const topK = Array.isArray(summary.topK) ? summary.topK : [];
  const best = summary.best || topK[0] || null;
  const reasons = [];
  if (!best) reasons.push("gpu-validation-best-missing");
  if (!Number.isFinite(score) || score < 0.26) reasons.push("gpu-validation-score-weak");
  if (!Number.isFinite(scoreGap) || (scoreGap < 0.014 && !(Number.isFinite(score) && score >= 0.46))) reasons.push("gpu-validation-gap-weak");
  if (sampleCount < minSamples) reasons.push("gpu-validation-sample-count-low");
  if (directionAgreement !== null && Number.isFinite(directionAgreement) && directionAgreement < -0.08) reasons.push("gpu-validation-direction-disagree");
  if (edgeOverlap !== null && Number.isFinite(edgeOverlap) && edgeOverlap < 0.12 && !(Number.isFinite(score) && score >= 0.48)) reasons.push("gpu-validation-edge-overlap-low");
  if (best && (Math.abs(best.dx) > sampleOffset || Math.abs(best.dy) > sampleOffset || Math.abs((Number(best.scale) || 1) - 1) > 0.085)) {
    reasons.push("gpu-validation-transform-out-of-range");
  }
  return {
    ok: reasons.length === 0,
    reason: reasons[0] || "gpu-validation-strong",
    summary: {
      score: Number.isFinite(score) ? Number(score.toFixed(4)) : -1,
      secondScore: Number.isFinite(Number(summary.secondScore)) ? Number(Number(summary.secondScore).toFixed(4)) : -1,
      scoreGap: Number.isFinite(scoreGap) ? Number(scoreGap.toFixed(4)) : -1,
      sampleCount,
      minSamples,
      directionAgreement: directionAgreement !== null && Number.isFinite(directionAgreement) ? Number(directionAgreement.toFixed(4)) : null,
      edgeOverlap: edgeOverlap !== null && Number.isFinite(edgeOverlap) ? Number(edgeOverlap.toFixed(4)) : null,
      topK: topK.length,
      scoreReadback: summary.scoreReadback
    }
  };
}

function buildGpuCpuParityLog({ gpuSummary, cpuSpot, accepted, fallbackFullCpu, rejectReason }) {
  const gpuScore = Number(gpuSummary && gpuSummary.score);
  const gpuGap = Number(gpuSummary && gpuSummary.scoreGap);
  const cpuScore = Number(cpuSpot && cpuSpot.refinedScore);
  const cpuGap = Number(cpuSpot && cpuSpot.refinedGap);
  const dxDelta = Math.abs((Number(cpuSpot && cpuSpot.dx) || 0) - (Number(gpuSummary && gpuSummary.best && gpuSummary.best.dx) || 0));
  const dyDelta = Math.abs((Number(cpuSpot && cpuSpot.dy) || 0) - (Number(gpuSummary && gpuSummary.best && gpuSummary.best.dy) || 0));
  const scaleDelta = Math.abs((Number(cpuSpot && cpuSpot.scale) || 1) - (Number(gpuSummary && gpuSummary.best && gpuSummary.best.scale) || 1));
  const scoreDelta = Number.isFinite(gpuScore) && Number.isFinite(cpuScore) ? Math.abs(cpuScore - gpuScore) : null;
  const scoreGapDelta = Number.isFinite(gpuGap) && Number.isFinite(cpuGap) ? Math.abs(cpuGap - gpuGap) : null;
  const acceptParity = Boolean(accepted && !fallbackFullCpu);
  const verdict = acceptParity
    ? ((scoreDelta === null || scoreDelta <= 0.08) && dxDelta <= 2 && dyDelta <= 2 && scaleDelta <= 0.004 ? "parity-ok" : "parity-warn")
    : "parity-fallback";
  return {
    scoreDelta,
    scoreGapDelta,
    dxDelta,
    dyDelta,
    scaleDelta,
    acceptParity,
    verdict,
    rejectReason: rejectReason || ""
  };
}

function normalizeGpuAlignmentSeed(seed, sampleOffset, width = 0, height = 0) {
  if (!seed || typeof seed !== "object") {
    return {
      accepted: false,
      reason: "missing-gpu-seed",
      candidates: []
    };
  }
  if (String(seed.seedTrust || "") !== "hint-only") {
    return {
      accepted: false,
      reason: "seed-trust-not-hint-only",
      candidates: []
    };
  }
  const seedWidth = Number(seed.width) || 0;
  const seedHeight = Number(seed.height) || 0;
  if ((seedWidth > 0 && Number(width) > 0 && seedWidth !== Number(width)) || (seedHeight > 0 && Number(height) > 0 && seedHeight !== Number(height))) {
    return {
      accepted: false,
      reason: "seed-sample-size-mismatch",
      candidates: []
    };
  }
  if (seed.finalApplyEligible === true || seed.trusted === true) {
    return {
      accepted: false,
      reason: "seed-claims-final-eligibility",
      candidates: []
    };
  }
  const validation = seed.validation && typeof seed.validation === "object" ? seed.validation : null;
  const rejectReasons = Array.isArray(validation && validation.rejectReasons) ? validation.rejectReasons : [];
  const hardRejectReasons = rejectReasons.filter((reason) => reason !== "cpu-baseline-missing");
  if (validation && validation.verdict === "rejected" && hardRejectReasons.length) {
    return {
      accepted: false,
      reason: `seed-shadow-rejected:${hardRejectReasons[0]}`,
      candidates: []
    };
  }
  const search = seed.search && typeof seed.search === "object" ? seed.search : {};
  const validationSummary = normalizeGpuGlobalValidationSummary(search.globalValidation || seed.globalValidation || seed.validationSummary);
  const candidates = [];
  const addCandidate = (candidate, stage) => {
    const normalized = normalizeGpuAlignmentSeedCandidate(candidate, stage);
    if (!normalized) return;
    if (Math.abs(normalized.dx) > sampleOffset || Math.abs(normalized.dy) > sampleOffset) return;
    if (Math.abs(normalized.scale - 1) > 0.085) return;
    const key = `${Math.round(normalized.dx * 1000)}:${Math.round(normalized.dy * 1000)}:${Math.round(normalized.scale * 1000000)}`;
    if (candidates.some((item) => item.key === key)) return;
    candidates.push({ ...normalized, key });
  };
  addCandidate(search.refinedCandidate, "gpu-refined");
  if (seed.candidate) addCandidate(seed.candidate, "gpu-candidate");
  if (Array.isArray(search.topCandidates)) {
    search.topCandidates.slice(0, 8).forEach((candidate) => addCandidate(candidate, candidate && candidate.stage || "gpu-top-k"));
  }
  if (!candidates.length) {
    return {
      accepted: false,
      reason: "no-valid-gpu-seed-candidates",
      candidates: []
    };
  }
  return {
    accepted: true,
    reason: "seed-candidates-ready",
    candidates: candidates.map(({ key: _key, ...candidate }) => candidate),
    validationSummary,
    metadata: {
      backend: String(seed.candidate && seed.candidate.backend || "gpu-webgl2-v1"),
      previewCacheKey: String(seed.previewCacheKey || ""),
      validationVerdict: String(seed.validation && seed.validation.verdict || ""),
      gpuScoreCalls: Number(search.scoreCalls) || 0,
      gpuReadyTotalMs: readOptionalNumber(seed.createdTotalMs)
    }
  };
}

function searchGlobalAlignmentWithSeed(sourceGrad, refGrad, width, height, sampleOffset, scaleCandidates, stride, gpuAlignmentSeed, fallbackSearch = null) {
  const seedInfo = normalizeGpuAlignmentSeed(gpuAlignmentSeed, sampleOffset, width, height);
  const fullCpu = () => {
    const startedAt = getNowMs();
    const search = typeof fallbackSearch === "function"
      ? fallbackSearch()
      : searchGlobalAlignment(sourceGrad, refGrad, width, height, sampleOffset, scaleCandidates, stride);
    return {
      search,
      seedDiagnostics: {
        used: false,
        accepted: false,
        fallbackFullCpu: true,
        rejectReason: seedInfo.reason || "seed-not-usable",
        seedCandidates: seedInfo.candidates.length,
        fullCpuSearchMs: Number((getNowMs() - startedAt).toFixed(1))
      }
    };
  };
  if (!seedInfo.accepted) return fullCpu();
  const evidence = evaluateGpuGlobalValidationEvidence(seedInfo, sampleOffset, width, height);
  if (!evidence.ok) {
    const fallback = fullCpu();
    fallback.seedDiagnostics = {
      ...fallback.seedDiagnostics,
      used: true,
      accepted: false,
      rejectReason: evidence.reason,
      seedCandidates: seedInfo.candidates.length,
      gpuValidation: evidence.summary,
      parity: buildGpuCpuParityLog({
        gpuSummary: seedInfo.validationSummary,
        cpuSpot: null,
        accepted: false,
        fallbackFullCpu: true,
        rejectReason: evidence.reason
      })
    };
    return fallback;
  }

  const startedAt = getNowMs();
  const validationStride = Math.max(1, stride);
  const validated = [];
  seedInfo.candidates.forEach((candidate) => {
    const roundedDx = Math.max(-sampleOffset, Math.min(sampleOffset, Math.round(candidate.dx)));
    const roundedDy = Math.max(-sampleOffset, Math.min(sampleOffset, Math.round(candidate.dy)));
    const scale = scaleCandidates.reduce((best, current) => (
      Math.abs(current - candidate.scale) < Math.abs(best - candidate.scale) ? current : best
    ), scaleCandidates[0] || 1);
    const score = scoreTransform(sourceGrad, refGrad, width, height, roundedDx, roundedDy, scale, validationStride);
    validated.push({
      ...candidate,
      dx: roundedDx,
      dy: roundedDy,
      scale,
      cpuScore: score
    });
  });
  validated.sort((a, b) => Number(b.cpuScore) - Number(a.cpuScore));
  const bestSeed = validated[0] || null;
  const secondSeed = validated[1] || null;
  const seedScore = bestSeed ? Number(bestSeed.cpuScore) : NaN;
  const seedSecondScore = secondSeed ? Number(secondSeed.cpuScore) : NaN;
  const seedScoreGap = Number.isFinite(seedScore) ? seedScore - Math.max(0, Number.isFinite(seedSecondScore) ? seedSecondScore : -1) : -1;
  const seedStrongEnough =
    bestSeed &&
    Number.isFinite(seedScore) &&
    seedScore >= 0.24 &&
    (seedScoreGap >= 0.012 || seedScore >= 0.42);
  const buildCpuSpot = (refinedSearch = null) => ({
    dx: Number(bestSeed && bestSeed.dx) || 0,
    dy: Number(bestSeed && bestSeed.dy) || 0,
    scale: Number(bestSeed && bestSeed.scale) || 1,
    score: Number.isFinite(seedScore) ? Number(seedScore.toFixed(4)) : -1,
    scoreGap: Number.isFinite(seedScoreGap) ? Number(seedScoreGap.toFixed(4)) : -1,
    refinedScore: refinedSearch && refinedSearch.best
      ? Number((Number(refinedSearch.best.score) || -1).toFixed(4))
      : Number.isFinite(seedScore) ? Number(seedScore.toFixed(4)) : -1,
    refinedGap: refinedSearch && refinedSearch.best
      ? Number((Number(refinedSearch.best.score) - Math.max(0, Number(refinedSearch.second) || -1)).toFixed(4))
      : Number.isFinite(seedScoreGap) ? Number(seedScoreGap.toFixed(4)) : -1
  });
  if (!seedStrongEnough) {
    const cpuSpot = buildCpuSpot(null);
    const fallback = fullCpu();
    const rejectReason = bestSeed ? "seed-cpu-validation-low-score" : "seed-cpu-validation-empty";
    fallback.seedDiagnostics = {
      ...fallback.seedDiagnostics,
      used: true,
      accepted: false,
      rejectReason,
      bestSeedScore: Number.isFinite(seedScore) ? Number(seedScore.toFixed(4)) : -1,
      bestSeedGap: Number.isFinite(seedScoreGap) ? Number(seedScoreGap.toFixed(4)) : -1,
      seedValidationMs: Number((getNowMs() - startedAt).toFixed(1)),
      seedCandidates: validated.length,
      gpuValidation: evidence.summary,
      cpuSpotCheck: cpuSpot,
      parity: buildGpuCpuParityLog({
        gpuSummary: seedInfo.validationSummary,
        cpuSpot,
        accepted: false,
        fallbackFullCpu: true,
        rejectReason
      })
    };
    return fallback;
  }

  const refineRadius = Math.min(sampleOffset, Math.max(3, getLargeOffsetStep(sampleOffset) * 2));
  const refined = searchGlobalAlignmentAroundSeed(sourceGrad, refGrad, width, height, sampleOffset, scaleCandidates, stride, bestSeed, refineRadius);
  const candidateGap = Number(refined.best && refined.best.score) - Math.max(0, Number(refined.second) || -1);
  const cpuSpot = buildCpuSpot(refined);
  const refinedAccepted =
    refined.best &&
    Number(refined.best.score) >= Math.max(0.22, seedScore - 0.018) &&
    (candidateGap >= 0.01 || Number(refined.best.score) >= 0.42);
  if (!refinedAccepted) {
    const fallback = fullCpu();
    const rejectReason = "seed-refine-validation-failed";
    fallback.seedDiagnostics = {
      ...fallback.seedDiagnostics,
      used: true,
      accepted: false,
      rejectReason,
      bestSeedScore: Number(seedScore.toFixed(4)),
      seedRefinedScore: Number(refined.best && Number(refined.best.score).toFixed(4)) || -1,
      seedRefinedGap: Number.isFinite(candidateGap) ? Number(candidateGap.toFixed(4)) : -1,
      seedValidationMs: Number((getNowMs() - startedAt).toFixed(1)),
      seedCandidates: validated.length,
      gpuValidation: evidence.summary,
      cpuSpotCheck: cpuSpot,
      parity: buildGpuCpuParityLog({
        gpuSummary: seedInfo.validationSummary,
        cpuSpot,
        accepted: false,
        fallbackFullCpu: true,
        rejectReason
      })
    };
    return fallback;
  }

  const parity = buildGpuCpuParityLog({
    gpuSummary: seedInfo.validationSummary,
    cpuSpot,
    accepted: true,
    fallbackFullCpu: false,
    rejectReason: ""
  });
  return {
    search: refined,
    seedDiagnostics: {
      used: true,
      accepted: true,
      fallbackFullCpu: false,
      rejectReason: "",
      seedCandidates: validated.length,
      bestSeed: {
        dx: bestSeed.dx,
        dy: bestSeed.dy,
        scale: Number(bestSeed.scale.toFixed(6)),
        gpuScore: readOptionalNumber(bestSeed.score),
        cpuScore: Number(seedScore.toFixed(4)),
        stage: bestSeed.stage
      },
      refinedScore: Number((Number(refined.best && refined.best.score) || 0).toFixed(4)),
      refinedGap: Number.isFinite(candidateGap) ? Number(candidateGap.toFixed(4)) : -1,
      seedValidationMs: Number((getNowMs() - startedAt).toFixed(1)),
      gpuValidation: evidence.summary,
      cpuSpotCheck: cpuSpot,
      parity,
      metadata: seedInfo.metadata || null
    }
  };
}

function searchGlobalAlignmentAroundSeed(sourceGrad, refGrad, width, height, sampleOffset, scaleCandidates, stride, seed, radius) {
  const coarseStep = getLargeOffsetStep(sampleOffset);
  const coarseStride = Math.max(1, Math.floor((Number(stride) || 1) * (coarseStep >= 6 ? 1.65 : coarseStep >= 4 ? 1.35 : 1)));
  const searchRadius = Math.max(1, Math.min(sampleOffset, Math.round(Number(radius) || 3)));
  const seedScale = Number(seed && seed.scale) || 1;
  let best = { dx: Math.round(Number(seed && seed.dx) || 0), dy: Math.round(Number(seed && seed.dy) || 0), scale: seedScale, score: Number(seed && seed.cpuScore) || -1 };
  let second = -1;
  let translationBase = { dx: 0, dy: 0, scale: 1, score: -1 };
  let translationSecond = -1;
  const visited = new Set();
  const update = (dx, dy, scale, score) => {
    if (Math.abs(scale - 1) < 0.000001) {
      if (score > translationBase.score) {
        translationSecond = translationBase.score;
        translationBase = { dx, dy, scale: 1, score };
      } else if (score > translationSecond) {
        translationSecond = score;
      }
    }
    if (score > best.score) {
      second = best.score;
      best = { dx, dy, scale, score };
    } else if (score > second) {
      second = score;
    }
  };
  const runGrid = (step, activeStride, activeRadius, scales) => {
    const dxValues = buildOffsetCandidates(sampleOffset, step, best.dx, activeRadius);
    const dyValues = buildOffsetCandidates(sampleOffset, step, best.dy, activeRadius);
    scales.forEach((scale) => {
      const scaleKey = Math.round(scale * 100000);
      dyValues.forEach((dy) => {
        dxValues.forEach((dx) => {
          const key = `${dx}|${dy}|${scaleKey}|${activeStride}`;
          if (visited.has(key)) return;
          visited.add(key);
          const score = scoreTransform(sourceGrad, refGrad, width, height, dx, dy, scale, activeStride);
          update(dx, dy, scale, score);
        });
      });
    });
  };
  // Stage 1: Locate translation around seed using seedScale (and unit scale if different).
  const initialScales = Math.abs(seedScale - 1) < 1e-6 ? [1] : [seedScale, 1];
  runGrid(Math.max(1, Math.floor(coarseStep / 2)), Math.max(1, stride), searchRadius, initialScales);
  // Stage 2: Sweep all scale candidates at the converged translation (and immediate +/-1 neighbors).
  if (scaleCandidates.length > 1) {
    runGrid(1, Math.max(1, stride), 0, scaleCandidates);
  }
  // Stage 3: Fine 1px polish across the top neighboring scales (plus scale=1 for conservative model choice).
  const fineScales = pickNeighborScales(scaleCandidates, best.scale, true);
  runGrid(1, Math.max(1, stride), Math.min(sampleOffset, 2), fineScales);
  if (translationBase.score < 0) {
    const translationScore = scoreTransform(sourceGrad, refGrad, width, height, best.dx, best.dy, 1, Math.max(1, stride));
    translationBase = { dx: best.dx, dy: best.dy, scale: 1, score: translationScore };
  }
  return {
    best,
    second,
    translationBase,
    translationSecond,
    coarseStep,
    coarseStride,
    gpuSeedFastPath: true,
    seedRadius: searchRadius
  };
}

function buildLocalMeshProfile(width, height, config) {
  // Tile centers are control points. Keep roughly square support even on panoramic selections.
  const spacing = Math.max(24, Math.min(48, Math.min(width, height) / 7));
  return {
    cols: Math.max(2, Math.min(22, Math.round(width / spacing))),
    rows: Math.max(2, Math.min(22, Math.round(height / spacing))),
    overlap: 0.08,
    strength: Math.max(0, Math.min(1, Number(config.localMeshStrength ?? DEFAULT_BLEND_MATCH_CONFIG.localMeshStrength))),
    maxOffset: Math.max(2, Math.min(12, Number(config && config.localMeshMaxOffset) || DEFAULT_BLEND_MATCH_CONFIG.localMeshMaxOffset))
  };
}

function sampleGradientEnergy(grad, width, height, region, stride) {
  const left = Math.max(1, Math.floor(region.left));
  const right = Math.min(width - 1, Math.ceil(region.right));
  const top = Math.max(1, Math.floor(region.top));
  const bottom = Math.min(height - 1, Math.ceil(region.bottom));
  const step = Math.max(1, Number(stride) || 1);
  let sum = 0;
  let count = 0;
  for (let y = top; y < bottom; y += step) {
    for (let x = left; x < right; x += step) {
      sum += Number(grad[y * width + x]) || 0;
      count += 1;
    }
  }
  return count ? sum / count : 0;
}

function smoothTileOffsets(tiles, rows, cols) {
  const grid = new Array(rows * cols);
  for (const tile of tiles) grid[tile.row * cols + tile.col] = tile;
  return tiles.map(tile => {
    const neighbours = [];
    for (let row = Math.max(0, tile.row - 1); row <= Math.min(rows - 1, tile.row + 1); row++) {
      for (let col = Math.max(0, tile.col - 1); col <= Math.min(cols - 1, tile.col + 1); col++) {
        const neighbour = grid[row * cols + col];
        if (neighbour && neighbour !== tile) neighbours.push(neighbour);
      }
    }
    if (neighbours.length < 3) return tile;
    const median = key => neighbours.map(n => n[key]).sort((a, b) => a - b)[Math.floor(neighbours.length / 2)];
    const mx = median("dx"), my = median("dy");
    const distance = Math.hypot(tile.dx - mx, tile.dy - my);
    const scatter = neighbours.reduce((sum, n) => sum + Math.hypot(n.dx - mx, n.dy - my), 0) / neighbours.length;
    // Suppress isolated votes, while retaining coherent, spatially varying motion.
    if (distance <= Math.max(1.5, scatter * 2.6)) return tile;
    return { ...tile, dx: mx, dy: my };
  });
}

function buildLocalMeshSummary(tiles, rows, cols, strength, maxOffset) {
  if (!tiles.length) {
    return {
      enabled: true,
      applied: false,
      rows,
      cols,
      strength,
      maxOffset,
      validTiles: 0,
      totalTiles: rows * cols,
      spread: 0,
      meanDx: 0,
      meanDy: 0,
      maxDistance: 0,
      reason: "no-reliable-tiles",
      tiles: []
    };
  }
  const meanDx = tiles.reduce((sum, tile) => sum + tile.dx, 0) / tiles.length;
  const meanDy = tiles.reduce((sum, tile) => sum + tile.dy, 0) / tiles.length;
  const spread = tiles.reduce((sum, tile) => sum + Math.hypot(tile.dx - meanDx, tile.dy - meanDy), 0) / tiles.length;
  const maxDistance = tiles.reduce((max, tile) => Math.max(max, Math.hypot(tile.dx, tile.dy)), 0);
  const meanDistance = tiles.reduce((sum, tile) => sum + Math.hypot(tile.dx, tile.dy), 0) / tiles.length;
  const meanAbsDx = tiles.reduce((sum, tile) => sum + Math.abs(tile.dx), 0) / tiles.length;
  const meanAbsDy = tiles.reduce((sum, tile) => sum + Math.abs(tile.dy), 0) / tiles.length;
  const meanDirectionAgreement = tiles.reduce((sum, tile) => sum + (Number(tile.directionAgreement) || 0), 0) / tiles.length;
  const coverage = tiles.length / Math.max(1, rows * cols);
  const enoughCoverage = tiles.length >= Math.max(4, Math.ceil(rows * cols * 0.08));
  const enoughMotion = maxDistance >= 0.55 || meanDistance >= 0.35 || meanAbsDx >= 0.32 || meanAbsDy >= 0.32;
  const enoughLocalShape = spread >= 0.28 || maxDistance >= 0.8 || meanDistance >= 0.42;
  const applied = enoughCoverage && enoughMotion && enoughLocalShape;
  return {
    enabled: true,
    applied,
    rows,
    cols,
    strength,
    maxOffset,
    validTiles: tiles.length,
    totalTiles: rows * cols,
    coverage,
    spread,
    meanDx,
    meanDy,
    meanDistance,
    meanAbsDx,
    meanAbsDy,
    meanDirectionAgreement,
    maxDistance,
    reason: applied ? "local-gradient-mesh" : !enoughCoverage ? "low-coverage" : !enoughMotion ? "low-local-motion" : "low-local-spread",
    tiles: tiles.map((tile) => ({
      row: tile.row,
      col: tile.col,
      dx: Number(tile.dx.toFixed(2)),
      dy: Number(tile.dy.toFixed(2)),
      score: Number(tile.score.toFixed(3)),
      directionAgreement: Number((Number(tile.directionAgreement) || 0).toFixed(3)),
      scoreGap: Number(tile.scoreGap.toFixed(3)),
      textureEnergy: Number(tile.textureEnergy.toFixed(2))
    }))
  };
}

function rejectLocalMesh(local, validation, reason = "local-validation-rejected") {
  return {
    ...local,
    applied: false,
    rejected: true,
    reason,
    validation
  };
}

function validateLocalMeshImprovement(sourceField, refField, width, height, affineBest, local, stride, context = {}) {
  if (!local || !local.applied) return local;
  const validationStrideScale = context.previewFastAlignment ? 1.75 : 1.35;
  const validationStride = Math.max(1, Math.floor((Number(stride) || 1) * validationStrideScale));
  const globalScore = scoreGradientFieldWarp(sourceField, refField, width, height, affineBest, null, validationStride);
  const localScore = scoreGradientFieldWarp(sourceField, refField, width, height, affineBest, local, validationStride);
  const scoreGain = localScore.score - globalScore.score;
  const nccGain = localScore.ncc - globalScore.ncc;
  const directionGain = localScore.direction - globalScore.direction;
  const complexity = Math.max(0, (Number(local.spread) || 0) * 0.55 + (Number(local.maxDistance) || 0) * 0.18);
  const maxDistance = Number(local.maxDistance) || 0;
  const confidence = Number(context.confidence) || 0;
  const globalScoreGap = Number(context.globalScoreGap) || 0;
  const alreadyAligned = Boolean(context.alreadyAligned);
  const lowConfidence = confidence < 0.28 || globalScoreGap < 0.012;
  const minGain = alreadyAligned
    ? 0.028
    : lowConfidence
      ? 0.024
      : maxDistance > 3.2 || complexity > 0.95
        ? 0.018
        : 0.012;
  const minNccGain = lowConfidence || maxDistance > 3.2 ? 0.006 : -0.002;
  const directionFloor = lowConfidence ? -0.012 : -0.03;
  const complexityPenalty = scoreGain < minGain * 1.45 && (maxDistance > 4.5 || complexity > 1.25);
  const validation = {
    globalScore: roundMetric(globalScore.score),
    localScore: roundMetric(localScore.score),
    scoreGain: roundMetric(scoreGain),
    globalNcc: roundMetric(globalScore.ncc),
    localNcc: roundMetric(localScore.ncc),
    nccGain: roundMetric(nccGain),
    directionGain: roundMetric(directionGain),
    minGain: roundMetric(minGain),
    minNccGain: roundMetric(minNccGain),
    complexity: roundMetric(complexity),
    maxDistance: roundMetric(maxDistance, 2),
    lowConfidence,
    alreadyAligned,
    globalCount: globalScore.count,
    localCount: localScore.count,
    accepted: false
  };
  const enoughSamples = localScore.count >= 64 && globalScore.count >= 64;
  let accepted =
    enoughSamples &&
    scoreGain >= minGain &&
    nccGain >= minNccGain &&
    directionGain >= directionFloor &&
    !complexityPenalty;
  // A small repaired contour can have substantial local gain but almost no
  // influence on the whole-image average. Require several supported cells and
  // verify that the rest of the frame has not paid for that improvement.
  if (!accepted && enoughSamples && scoreGain >= 0 && nccGain >= -0.002 && directionGain >= -0.012) {
    const moving = local.tiles.filter(tile => tile.scoreGap > 0.022 && Math.hypot(tile.dx, tile.dy) >= 0.75);
    if (moving.length >= 3 && moving.length <= local.totalTiles * 0.5) {
      const cells = new Uint8Array(local.totalTiles);
      for (const tile of moving) cells[tile.row * local.cols + tile.col] = 1;
      const support = { rows: local.rows, cols: local.cols, cells };
      const before = scoreGradientFieldWarp(sourceField, refField, width, height, affineBest, null, validationStride, support);
      const after = scoreGradientFieldWarp(sourceField, refField, width, height, affineBest, local, validationStride, support);
      validation.movingScoreGain = roundMetric(after.score - before.score);
      accepted = Math.min(before.count, after.count) >= 96 && after.score - before.score >= 0.055 &&
        after.ncc - before.ncc >= 0.025 && after.direction >= before.direction - 0.012;
    }
  }
  validation.accepted = accepted;
  validation.reason = accepted
    ? "local-validation-accepted"
    : !enoughSamples
      ? "insufficient-validation-samples"
      : scoreGain < minGain
        ? "insufficient-score-gain"
        : nccGain < minNccGain
          ? "ncc-regression"
          : directionGain < directionFloor
            ? "direction-regression"
            : "complexity-penalty";
  if (!accepted) return rejectLocalMesh(local, validation);
  return {
    ...local,
    validation
  };
}

function estimateTileOffsets(sourceField, refField, width, height, baseDx, baseDy, config, maxSearch) {
  const profile = buildLocalMeshProfile(width, height, config);
  const { rows, cols } = profile;
  const radius = Math.max(1, Math.min(Math.round(profile.maxOffset), maxSearch));
  const side = 2 * radius + 1;
  const tiles = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const region = {
        left: Math.max(1, Math.floor((col - profile.overlap) * width / cols)),
        right: Math.min(width - 1, Math.ceil((col + 1 + profile.overlap) * width / cols)),
        top: Math.max(1, Math.floor((row - profile.overlap) * height / rows)),
        bottom: Math.min(height - 1, Math.ceil((row + 1 + profile.overlap) * height / rows))
      };
      const stride = Math.max(1, Math.floor(Math.min(region.right - region.left, region.bottom - region.top) / 14));
      const energy = sampleGradientEnergy(refField.mag, width, height, region, stride);
      if (energy < 5) continue;
      const evaluate = (dx, dy) => scoreGradientFieldOffset(sourceField, refField, width, height, baseDx + dx, baseDy + dy, stride, region);
      const zero = evaluate(0, 0);
      let best = zero, dx = 0, dy = 0, gap = 0;
      if (zero.score < 0.985) {
        const scores = new Float64Array(side * side);
        const index = (x, y) => (y + radius) * side + x + radius;
        for (let y = -radius; y <= radius; y++) for (let x = -radius; x <= radius; x++) {
          const candidate = x || y ? evaluate(x, y) : zero;
          scores[index(x, y)] = candidate.score;
          if (candidate.score > best.score) {
            best = candidate;
            dx = x;
            dy = y;
          }
        }
        if (best.score < 0.32 || best.direction < 0.28) continue;
        let competitor = -1;
        for (let y = -radius; y <= radius; y++) for (let x = -radius; x <= radius; x++) {
          if (Math.abs(x - dx) > 1 || Math.abs(y - dy) > 1) competitor = Math.max(competitor, scores[index(x, y)]);
        }
        gap = best.score - competitor;
        if (gap < 0.022) continue;
        // Fit the peak between samples. Neighbouring subpixel positions belong to the same peak.
        const peakOffset = (left, right) => {
          const curvature = 2 * best.score - left - right;
          return curvature > 0.002 ? Math.max(-0.5, Math.min(0.5, (right - left) / (2 * curvature))) : 0;
        };
        const i = index(dx, dy);
        if (Math.abs(dx) < radius) dx += peakOffset(scores[i - 1], scores[i + 1]);
        if (Math.abs(dy) < radius) dy += peakOffset(scores[i - side], scores[i + side]);
      }
      tiles.push({ row, col, dx, dy, score: best.score, scoreGap: gap, directionAgreement: best.direction, textureEnergy: energy });
    }
  }
  return buildLocalMeshSummary(smoothTileOffsets(tiles, rows, cols), rows, cols, profile.strength, profile.maxOffset);
}

export function fitResidualMesh(source, sourceField, refField, transform, config, context) {
  const { width, height } = source;
  if (!config.localAlignmentEnabled || config.localMeshStrength === 0 || Math.min(width, height) < 32) {
    return { enabled: false, applied: false, tiles: [], reason: "disabled" };
  }
  const { dx = 0, dy = 0, scaleX = 1, scaleY = 1, rotation = 0 } = transform;
  let matchingField = sourceField;
  let baseDx = dx, baseDy = dy;
  const affine = scaleX !== 1 || scaleY !== 1 || rotation !== 0 || !Number.isInteger(dx) || !Number.isInteger(dy);
  if (affine) {
    const aligned = applyGlobalAndLocalWarp(source, {
      applied: true, sampleDx: dx, sampleDy: dy, sampleScaleX: scaleX, sampleScaleY: scaleY, sampleRotation: rotation
    }, source);
    matchingField = buildSobelField(buildLuma(aligned.data, width, height), width, height);
    baseDx = 0;
    baseDy = 0;
  }
  const maxScale = Math.max(Number(source.scaleX) || 1, Number(source.scaleY) || 1);
  const maxSearch = Math.round((Number(config.alignmentMaxOffset) || DEFAULT_BLEND_MATCH_CONFIG.alignmentMaxOffset) / maxScale);
  const local = estimateTileOffsets(matchingField, refField, width, height, baseDx, baseDy, config, maxSearch);
  if (!local.applied) return local;
  if (affine) {
    const angle = -rotation * Math.PI / 180;
    for (const tile of local.tiles) {
      const x = tile.dx, y = tile.dy;
      tile.dx = (Math.cos(angle) * x - Math.sin(angle) * y) / scaleX;
      tile.dy = (Math.sin(angle) * x + Math.cos(angle) * y) / scaleY;
    }
  }
  // Compare a full-strength field and a damped field using the actual output warp.
  const stride = Math.max(1, Math.floor(Math.max(width, height) / 210));
  const full = { ...local, strength: Math.min(1, local.strength / DEFAULT_BLEND_MATCH_CONFIG.localMeshStrength) };
  const validated = validateLocalMeshImprovement(sourceField, refField, width, height, transform, full, stride, context);
  if (validated.applied || full.strength === local.strength) return validated;
  return validateLocalMeshImprovement(sourceField, refField, width, height, transform, local, stride, context);
}

export function estimateGradientAlignment(sourceSample, referenceSample, configOrMaxOffset) {
  if (!sourceSample || !referenceSample || sourceSample.width !== referenceSample.width || sourceSample.height !== referenceSample.height) {
    return { applied: false, dx: 0, dy: 0, confidence: 0, reason: "preview-size-mismatch" };
  }
  const config = typeof configOrMaxOffset === "object"
    ? configOrMaxOffset
    : { alignmentMaxOffset: configOrMaxOffset, alignmentScaleEnabled: false, alignmentMaxScale: 0, alignmentMaxRotation: 0, alignmentMaxStretch: 0, localAlignmentEnabled: false };
  const width = sourceSample.width;
  const height = sourceSample.height;
  if (width < 32 || height < 32) return { applied: false, dx: 0, dy: 0, confidence: 0, reason: "too-small" };
  const alignmentStartedAt = getNowMs();
  const sampleOffset = Math.max(1, Math.min(Math.floor(Math.min(width, height) * 0.45), Math.round(Number(config.alignmentMaxOffset) / Math.max(sourceSample.scaleX, sourceSample.scaleY))));
  const sobelStartedAt = getNowMs();
  const sourceField = buildSobelField(buildLuma(sourceSample.data, width, height), width, height);
  const refField = buildSobelField(buildLuma(referenceSample.data, width, height), width, height);
  const sobelMs = Number((getNowMs() - sobelStartedAt).toFixed(1));
  const sourceGrad = sourceField.mag;
  const refGrad = refField.mag;
  const stride = Math.max(1, Math.floor(Math.max(width, height) / 180));
  const scaleCandidates = buildScaleCandidates(config.alignmentMaxScale, config.alignmentScaleEnabled);
  const globalSearchStartedAt = getNowMs();
  const runCpuPyramidSearch = () => searchGlobalAlignmentWithCpuPyramid(
    sourceSample,
    referenceSample,
    sourceGrad,
    refGrad,
    width,
    height,
    sampleOffset,
    scaleCandidates,
    stride
  );
  const seedSearch = config.seedTrust === "hint-only" && config.gpuAlignmentSeed
    ? searchGlobalAlignmentWithSeed(sourceGrad, refGrad, width, height, sampleOffset, scaleCandidates, stride, config.gpuAlignmentSeed, runCpuPyramidSearch)
    : {
        search: runCpuPyramidSearch(),
        seedDiagnostics: {
          used: false,
          accepted: false,
          fallbackFullCpu: false,
          rejectReason: config.gpuAlignmentSeed ? "seed-trust-missing" : "no-gpu-seed",
          seedCandidates: 0
        }
      };
  const globalSearchMs = Number((getNowMs() - globalSearchStartedAt).toFixed(1));
  const globalSearch = seedSearch.search;
  const gpuSeedDiagnostics = seedSearch.seedDiagnostics || null;
  const cpuPyramidDiagnostics = globalSearch && globalSearch.cpuPyramid || null;
  const best = globalSearch.best;
  const second = globalSearch.second;
  const translationBase = globalSearch.translationBase;
  const translationSecond = globalSearch.translationSecond;
  const translationSeed = {
    dx: translationBase.dx,
    dy: translationBase.dy,
    scale: 1,
    score: translationBase.score
  };
  const refineStartedAt = getNowMs();
  const translationBest = refineTranslationAlignment(sourceGrad, refGrad, width, height, translationSeed, translationSecond, sampleOffset, stride);
  // NCC is bounded by one. A perfect translation cannot gain from affine refinement.
  const affineCandidate = translationBest.score >= 1 - 1e-7
    ? translationBest
    : refineAffineAlignment(sourceGrad, refGrad, width, height, best, second, config, sampleOffset, stride);
  const refineMs = Number((getNowMs() - refineStartedAt).toFixed(1));
  const modelChoice = selectConservativeAlignmentModel(translationBest, affineCandidate);
  const affineBest = modelChoice.best;
  const comparisonScore = modelChoice.rejectedAffine
    ? Math.max(0, translationBest.secondScore)
    : Math.max(0, affineBest.secondScore, second, translationBest.score);
  const confidence = Math.max(0, Math.min(1, (affineBest.score - comparisonScore) * 3 + Math.max(0, affineBest.score - 0.22)));
  const affineDocDx = -affineBest.dx * sourceSample.scaleX;
  const affineDocDy = -affineBest.dy * sourceSample.scaleY;
  const affineScaleXPercent = Number((affineBest.scaleX * 100).toFixed(3));
  const affineScaleYPercent = Number((affineBest.scaleY * 100).toFixed(3));
  const affineRotation = Number((Number(affineBest.rotation) || 0).toFixed(3));
  const affineSignificant =
    Math.abs(affineDocDx) >= 0.35 ||
    Math.abs(affineDocDy) >= 0.35 ||
    Math.abs(affineScaleXPercent - 100) >= 0.08 ||
    Math.abs(affineScaleYPercent - 100) >= 0.08 ||
    Math.abs(affineRotation) >= 0.03;
  const localStartedAt = getNowMs();
  const useGlobal = confidence >= 0.18 && affineSignificant;
  // Validate against the same global transform that Apply will actually use.
  const local = fitResidualMesh(sourceSample, sourceField, refField, useGlobal ? affineBest : {}, config, {
    confidence, globalScoreGap: affineBest.score - comparisonScore, alreadyAligned: !useGlobal
  });
  const localMeshMs = Number((getNowMs() - localStartedAt).toFixed(1));
  const alignmentTimings = () => ({
    sobelMs,
    globalSearchMs,
    pyramidMs: Number(cpuPyramidDiagnostics && cpuPyramidDiagnostics.totalMs) || 0,
    refineMs,
    localMeshMs,
    totalMs: Number((getNowMs() - alignmentStartedAt).toFixed(1))
  });
  const localDeformation = Boolean(local.applied);
  const effectiveBest = affineBest;
  const docDx = -effectiveBest.dx * sourceSample.scaleX;
  const docDy = -effectiveBest.dy * sourceSample.scaleY;
  const scaleXPercent = Number((effectiveBest.scaleX * 100).toFixed(3));
  const scaleYPercent = Number((effectiveBest.scaleY * 100).toFixed(3));
  const scalePercent = Number((((effectiveBest.scaleX + effectiveBest.scaleY) / 2) * 100).toFixed(3));
  const rotation = Number((Number(effectiveBest.rotation) || 0).toFixed(3));
  const significant =
    Math.abs(docDx) >= 0.35 ||
    Math.abs(docDy) >= 0.35 ||
    Math.abs(scaleXPercent - 100) >= 0.08 ||
    Math.abs(scaleYPercent - 100) >= 0.08 ||
    Math.abs(rotation) >= 0.03;
  if (confidence < 0.18 || !significant) {
    return {
      applied: false,
      dx: 0,
      dy: 0,
      scalePercent: 100,
      scaleXPercent: 100,
      scaleYPercent: 100,
      rotation: 0,
      confidence,
      score: affineBest.score,
      sampleDx: effectiveBest.dx,
      sampleDy: effectiveBest.dy,
      sampleScale: (effectiveBest.scaleX + effectiveBest.scaleY) / 2,
      sampleScaleX: effectiveBest.scaleX,
      sampleScaleY: effectiveBest.scaleY,
      sampleRotation: effectiveBest.rotation,
      rawSampleDx: affineBest.dx,
      rawSampleDy: affineBest.dy,
      rawSampleScaleX: affineBest.scaleX,
      rawSampleScaleY: affineBest.scaleY,
      rawSampleRotation: affineBest.rotation,
      modelChoice,
      search: {
        fullCpuSearch: true,
        sampleOffset,
        coarseStep: globalSearch.coarseStep,
        coarseStride: globalSearch.coarseStride,
        timings: alignmentTimings(),
        gpuSeed: gpuSeedDiagnostics,
        cpuPyramid: cpuPyramidDiagnostics
      },
      local,
      localDeformation,
      reason: localDeformation ? "local-gradient-mesh" : significant ? "low-confidence" : "already-aligned"
    };
  }
  return {
    applied: true,
    dx: Number(docDx.toFixed(2)),
    dy: Number(docDy.toFixed(2)),
    scalePercent,
    scaleXPercent,
    scaleYPercent,
    rotation,
    confidence,
    score: affineBest.score,
    sampleDx: effectiveBest.dx,
    sampleDy: effectiveBest.dy,
    sampleScale: (effectiveBest.scaleX + effectiveBest.scaleY) / 2,
    sampleScaleX: effectiveBest.scaleX,
    sampleScaleY: effectiveBest.scaleY,
    sampleRotation: effectiveBest.rotation,
    rawSampleDx: affineBest.dx,
    rawSampleDy: affineBest.dy,
    rawSampleScaleX: affineBest.scaleX,
    rawSampleScaleY: affineBest.scaleY,
    rawSampleRotation: affineBest.rotation,
    modelChoice,
    search: {
      fullCpuSearch: true,
      sampleOffset,
      coarseStep: globalSearch.coarseStep,
      coarseStride: globalSearch.coarseStride,
      timings: alignmentTimings(),
      gpuSeed: gpuSeedDiagnostics,
      cpuPyramid: cpuPyramidDiagnostics
    },
    local,
    localDeformation,
    reason: Math.abs(rotation) >= 0.03 || Math.abs(scaleXPercent - scaleYPercent) >= 0.08 ? "gradient-ncc-affine" : scalePercent === 100 ? "gradient-ncc" : "gradient-ncc-scale"
  };
}
