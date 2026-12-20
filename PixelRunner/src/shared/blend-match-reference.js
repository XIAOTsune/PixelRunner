function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number(value) || 0));
}

function buildGradient(sample) {
  const { width, height, data } = sample;
  const total = width * height;
  const lumaPlane = new Float32Array(total);
  for (let pixel = 0, index = 0; pixel < total; pixel += 1, index += 4) {
    const a = data[index + 3] / 255;
    lumaPlane[pixel] = a <= 0.02
      ? 0
      : 0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2];
  }
  const gx = new Float32Array(total);
  const gy = new Float32Array(total);
  const magnitude = new Float32Array(total);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      const tl = lumaPlane[i - width - 1];
      const tc = lumaPlane[i - width];
      const tr = lumaPlane[i - width + 1];
      const ml = lumaPlane[i - 1];
      const mr = lumaPlane[i + 1];
      const bl = lumaPlane[i + width - 1];
      const bc = lumaPlane[i + width];
      const br = lumaPlane[i + width + 1];
      const dx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const dy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      gx[i] = dx;
      gy[i] = dy;
      magnitude[i] = Math.sqrt(dx * dx + dy * dy);
    }
  }
  return { gx, gy, magnitude };
}

function estimateStructuralTone(source, reference, sourceGradient, referenceGradient) {
  let sourceSum = 0;
  let referenceSum = 0;
  let srcR = 0, srcG = 0, srcB = 0;
  let refR = 0, refG = 0, refB = 0;
  let weight = 0;
  const sData = source.data;
  const rData = reference.data;
  const sMag = sourceGradient.magnitude;
  const rMag = referenceGradient.magnitude;
  const total = source.width * source.height;
  const inv255 = 1 / 255;
  for (let pixel = 0, index = 0; pixel < total; pixel += 1, index += 4) {
    const sourceAlpha = sData[index + 3] * inv255;
    const referenceAlpha = rData[index + 3] * inv255;
    const sourceEdge = sMag[pixel];
    const referenceEdge = rMag[pixel];
    const maxEdge = sourceEdge > referenceEdge ? sourceEdge : referenceEdge;
    const minEdge = sourceEdge < referenceEdge ? sourceEdge : referenceEdge;
    const edgeAgreement = minEdge / (maxEdge > 1 ? maxEdge : 1);
    const currentWeight = sourceAlpha * referenceAlpha * (0.04 + edgeAgreement * 0.96);
    const sr = sData[index], sg = sData[index + 1], sb = sData[index + 2];
    const rr = rData[index], rg = rData[index + 1], rb = rData[index + 2];
    sourceSum += (0.2126 * sr + 0.7152 * sg + 0.0722 * sb) * currentWeight;
    referenceSum += (0.2126 * rr + 0.7152 * rg + 0.0722 * rb) * currentWeight;
    srcR += sr * currentWeight;
    srcG += sg * currentWeight;
    srcB += sb * currentWeight;
    refR += rr * currentWeight;
    refG += rg * currentWeight;
    refB += rb * currentWeight;
    weight += currentWeight;
  }
  const safeWeight = weight > 1 ? weight : 1;
  const sourceMean = sourceSum / safeWeight;
  const referenceMean = referenceSum / safeWeight;
  const gain = clamp(referenceMean / Math.max(1, sourceMean), 0.72, 1.34);
  const offsets = [
    clamp(refR / safeWeight - (srcR / safeWeight) * gain, -36, 36),
    clamp(refG / safeWeight - (srcG / safeWeight) * gain, -36, 36),
    clamp(refB / safeWeight - (srcB / safeWeight) * gain, -36, 36)
  ];
  return { gain, offsets, weight };
}

function softenMask(mask, width, height) {
  const out = new Float32Array(mask.length);
  const inv9 = 1 / 9;
  for (let y = 0; y < height; y += 1) {
    const yPrev = y > 0 ? (y - 1) * width : 0;
    const yCurr = y * width;
    const yNext = y + 1 < height ? (y + 1) * width : (height - 1) * width;
    for (let x = 0; x < width; x += 1) {
      const xPrev = x > 0 ? x - 1 : 0;
      const xNext = x + 1 < width ? x + 1 : width - 1;
      const sum =
        mask[yPrev + xPrev] + mask[yPrev + x] + mask[yPrev + xNext] +
        mask[yCurr + xPrev] + mask[yCurr + x] + mask[yCurr + xNext] +
        mask[yNext + xPrev] + mask[yNext + x] + mask[yNext + xNext];
      const avg = sum * inv9;
      out[yCurr + x] = avg < 0 ? 0 : (avg > 1 ? 1 : avg);
    }
  }
  return out;
}

export function computeSharedContentReference(source, reference) {
  if (!source || !reference || source.width !== reference.width || source.height !== reference.height) {
    throw new Error("reference-size-mismatch");
  }
  const { width, height } = source;
  const total = width * height;
  const sourceGradient = buildGradient(source);
  const referenceGradient = buildGradient(reference);
  const tone = estimateStructuralTone(source, reference, sourceGradient, referenceGradient);
  const gain = tone.gain;
  const offR = tone.offsets[0], offG = tone.offsets[1], offB = tone.offsets[2];
  const sData = source.data;
  const rData = reference.data;
  const sMag = sourceGradient.magnitude;
  const rMag = referenceGradient.magnitude;
  const sGx = sourceGradient.gx, sGy = sourceGradient.gy;
  const rGx = referenceGradient.gx, rGy = referenceGradient.gy;
  const changed = new Float32Array(total);
  const residualCue = new Float32Array(total);
  const shared = new Float32Array(total);
  const inv255 = 1 / 255;
  let alphaMismatchCount = 0;
  let structuralMismatchCount = 0;
  for (let pixel = 0, index = 0; pixel < total; pixel += 1, index += 4) {
    const sourceAlpha = sData[index + 3] * inv255;
    const referenceAlpha = rData[index + 3] * inv255;
    const alphaMismatch = Math.abs(sourceAlpha - referenceAlpha) > 0.12;
    const sourceEdge = sMag[pixel];
    const referenceEdge = rMag[pixel];
    const edge = sourceEdge > referenceEdge ? sourceEdge : referenceEdge;
    const minEdge = sourceEdge < referenceEdge ? sourceEdge : referenceEdge;
    const edgeAgreement = minEdge / (edge > 1 ? edge : 1);
    const edgeProd = sourceEdge * referenceEdge;
    const direction = (sGx[pixel] * rGx[pixel] + sGy[pixel] * rGy[pixel]) / (edgeProd > 1 ? edgeProd : 1);
    let nsR = sData[index] * gain + offR;
    let nsG = sData[index + 1] * gain + offG;
    let nsB = sData[index + 2] * gain + offB;
    nsR = nsR < 0 ? 0 : (nsR > 255 ? 255 : nsR);
    nsG = nsG < 0 ? 0 : (nsG > 255 ? 255 : nsG);
    nsB = nsB < 0 ? 0 : (nsB > 255 ? 255 : nsB);
    const rr = rData[index], rg = rData[index + 1], rb = rData[index + 2];
    const sourceValue = 0.2126 * nsR + 0.7152 * nsG + 0.0722 * nsB;
    const refValue = 0.2126 * rr + 0.7152 * rg + 0.0722 * rb;
    const residual = Math.abs(sourceValue - refValue);
    const dRG = (nsR - nsG) - (rr - rg);
    const dBG = (nsB - nsG) - (rb - rg);
    const chromaResidual = Math.sqrt(dRG * dRG + dBG * dBG);
    const structuralMismatch = edge > 12 && (edgeAgreement < 0.38 || direction < 0.12);
    const rawLumaCue = (residual - 12) / 34;
    const lumaCue = rawLumaCue < 0 ? 0 : (rawLumaCue > 1 ? 1 : rawLumaCue);
    const rawColorCue = (chromaResidual - 16) / 52;
    const colorCue = (rawColorCue < 0 ? 0 : (rawColorCue > 1 ? 1 : rawColorCue)) * 0.86;
    const cue = lumaCue > colorCue ? lumaCue : colorCue;
    residualCue[pixel] = cue;
    changed[pixel] = structuralMismatch || alphaMismatch ? cue : 0;
    if (alphaMismatch) alphaMismatchCount += 1;
    if (structuralMismatch) structuralMismatchCount += 1;
  }
  // Multi-scale geodesic growth fills smooth interiors of inserted/replaced
  // objects, but it can only travel through a persistent normalized residual.
  const next = new Float32Array(total);
  for (const step of [1, 2, 4, 8, 16, 32, 64]) {
    next.set(changed);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const pixel = row + x;
        const cue = residualCue[pixel];
        if (cue < 0.22 || changed[pixel] >= 0.92) continue;
        let support = 0;
        let samples = 0;
        for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
          const sampleY = y + offsetY * step;
          if (sampleY < 0 || sampleY >= height) continue;
          const sRow = sampleY * width;
          for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
            if (!offsetX && !offsetY) continue;
            const sampleX = x + offsetX * step;
            if (sampleX < 0 || sampleX >= width) continue;
            support += changed[sRow + sampleX];
            samples += 1;
          }
        }
        const neighbourhood = support / (samples > 1 ? samples : 1);
        if (neighbourhood > 0.035) {
          const scaled = neighbourhood * 3.2;
          const grown = cue * (scaled > 1 ? 1 : scaled);
          if (grown > changed[pixel]) next[pixel] = grown;
        }
      }
    }
    changed.set(next);
  }
  for (let y = 0; y < height; y += 1) {
    const yPrev = y > 0 ? (y - 1) * width : 0;
    const yCurr = y * width;
    const yNext = y + 1 < height ? (y + 1) * width : (height - 1) * width;
    for (let x = 0; x < width; x += 1) {
      const xPrev = x > 0 ? x - 1 : 0;
      const xNext = x + 1 < width ? x + 1 : width - 1;
      const neighbourhoodChanges =
        (changed[yPrev + xPrev] > 0.5 ? 1 : 0) + (changed[yPrev + x] > 0.5 ? 1 : 0) + (changed[yPrev + xNext] > 0.5 ? 1 : 0) +
        (changed[yCurr + xPrev] > 0.5 ? 1 : 0) + (changed[yCurr + x] > 0.5 ? 1 : 0) + (changed[yCurr + xNext] > 0.5 ? 1 : 0) +
        (changed[yNext + xPrev] > 0.5 ? 1 : 0) + (changed[yNext + x] > 0.5 ? 1 : 0) + (changed[yNext + xNext] > 0.5 ? 1 : 0);
      const pixel = yCurr + x;
      const index = pixel * 4;
      const persistentChange = neighbourhoodChanges >= 2 ? Math.min(1, changed[pixel] * 1.5) : 0;
      shared[pixel] = (sData[index + 3] * inv255) * (rData[index + 3] * inv255) * (1 - persistentChange);
    }
  }
  const softMask = softenMask(softenMask(shared, width, height), width, height);
  let effectiveWeight = 0;
  for (let i = 0; i < softMask.length; i += 1) effectiveWeight += softMask[i];
  const sharedRatio = effectiveWeight / Math.max(1, softMask.length);
  return {
    width,
    height,
    mask: softMask,
    tone,
    sharedRatio,
    excludedRatio: 1 - sharedRatio,
    effectiveWeight,
    exclusionReasons: [
      alphaMismatchCount > 0 ? "alpha-mismatch" : "",
      structuralMismatchCount > 0 ? "structural-mismatch" : ""
    ].filter(Boolean)
  };
}

export function estimateTranslationReference(source, reference, maxOffset = 8) {
  const sourceGradient = buildGradient(source);
  const referenceGradient = buildGradient(reference);
  const limit = Math.max(0, Math.floor(maxOffset));
  let best = { dx: 0, dy: 0, score: -1, sampleCount: 0 };
  let secondScore = -1;
  for (let dy = -limit; dy <= limit; dy += 1) {
    for (let dx = -limit; dx <= limit; dx += 1) {
      let sum = 0;
      let count = 0;
      for (let y = 1; y < source.height - 1; y += 1) {
        const sourceY = y + dy;
        if (sourceY < 1 || sourceY >= source.height - 1) continue;
        for (let x = 1; x < source.width - 1; x += 1) {
          const sourceX = x + dx;
          if (sourceX < 1 || sourceX >= source.width - 1) continue;
          const sourceIndex = sourceY * source.width + sourceX;
          const referenceIndex = y * reference.width + x;
          const sourceValue = sourceGradient.magnitude[sourceIndex];
          const referenceValue = referenceGradient.magnitude[referenceIndex];
          if (sourceValue < 8 && referenceValue < 8) continue;
          sum += Math.min(sourceValue, referenceValue) / Math.max(1, Math.max(sourceValue, referenceValue));
          count += 1;
        }
      }
      const score = count ? sum / count : -1;
      if (score > best.score) {
        secondScore = best.score;
        best = { dx, dy, score, sampleCount: count };
      } else if (score > secondScore) {
        secondScore = score;
      }
    }
  }
  return { ...best, secondScore, scoreGap: best.score - secondScore, confidence: clamp((best.score - Math.max(0, secondScore)) * 5 + best.score - 0.3, 0, 1) };
}
