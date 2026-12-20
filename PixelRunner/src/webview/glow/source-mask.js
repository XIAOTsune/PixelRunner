(function initGlowSourceMaskModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function smoothstep(edge0, edge1, value) {
    const t = clamp((value - edge0) / Math.max(0.0001, edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function softThresholdMask(value, threshold, knee) {
    const safeKnee = Math.max(0.0001, knee);
    const soft = clamp(value - threshold + safeKnee, 0, safeKnee * 2);
    const curved = (soft * soft) / (safeKnee * 4);
    return clamp(Math.max(curved, value - threshold) / Math.max(value, 0.0001), 0, 1);
  }

  function srgbToLinear(value) {
    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  }

  function createLayer(width, height) {
    return {
      width,
      height,
      r: new Float32Array(width * height),
      g: new Float32Array(width * height),
      b: new Float32Array(width * height)
    };
  }

  function blurFloatHorizontal(src, width, height, radius) {
    const out = new Float32Array(src.length);
    const size = radius * 2 + 1;
    const rightEdgeOffset = width - 1;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let sum = 0;
      for (let offset = -radius; offset <= radius; offset += 1) {
        const x = offset < 0 ? 0 : (offset < width ? offset : rightEdgeOffset);
        sum += src[row + x];
      }
      for (let x = 0; x < width; x += 1) {
        out[row + x] = sum / size;
        const removeX = x > radius ? x - radius : 0;
        const addCandidate = x + radius + 1;
        const addX = addCandidate < width ? addCandidate : rightEdgeOffset;
        sum += src[row + addX] - src[row + removeX];
      }
    }
    return out;
  }

  function blurFloat(src, width, height, radius) {
    const r = Math.max(1, Math.floor(radius));
    const horizontal = blurFloatHorizontal(src, width, height, r);
    const out = new Float32Array(src.length);
    const size = r * 2 + 1;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let offset = -r; offset <= r; offset += 1) {
        const y = offset < 0 ? 0 : (offset < height ? offset : height - 1);
        sum += horizontal[y * width + x];
      }
      for (let y = 0; y < height; y += 1) {
        out[y * width + x] = sum / size;
        const removeY = y > r ? y - r : 0;
        const addCandidate = y + r + 1;
        const addY = addCandidate < height ? addCandidate : height - 1;
        sum += horizontal[addY * width + x] - horizontal[removeY * width + x];
      }
    }
    return out;
  }

  function isSkinHueFast(r, g, b, max, min) {
    const delta = max - min;
    if (delta <= 0.0001 || max !== r) return false;
    const hue = ((g - b) / delta) * 60;
    return hue >= 5 && hue <= 52;
  }

  function createMaskImageData(mask, width, height, tint = null) {
    const out = new ImageData(width, height);
    const tr = tint ? tint[0] : 255;
    const tg = tint ? tint[1] : 255;
    const tb = tint ? tint[2] : 255;
    for (let pixel = 0, index = 0; pixel < mask.length; pixel += 1, index += 4) {
      const value = clamp(mask[pixel], 0, 1);
      out.data[index] = Math.round(tr * value);
      out.data[index + 1] = Math.round(tg * value);
      out.data[index + 2] = Math.round(tb * value);
      out.data[index + 3] = 255;
    }
    return out;
  }

  // Estimate scene white from the brightest 0.2% of visible samples. Both
  // backends use this same estimate. A fixed floor keeps shadows below the knee.
  const linear = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));
  function resolveSourceParams(imageData, source) {
    const { width, height, data } = imageData;
    const baseRadius = Math.max(1, Math.min(24, Math.floor(Number(source.localRadius) || 4)));
    const scaledRadius = source.triggerMode
      ? baseRadius
      : Math.round(clamp(Math.max(width, height) * (baseRadius / 500), baseRadius, 18));
    const parsedEdgeSuppression = Number(source.edgeSuppression);
    const edgeSuppression = Number.isFinite(parsedEdgeSuppression)
      ? clamp(parsedEdgeSuppression, 0, 1)
      : 1;
    if (source.triggerMode) {
      return {
        ...source,
        localRadius: scaledRadius,
        edgeSuppression
      };
    }
    const step = Math.max(1, Math.ceil(Math.sqrt(width * height / 65536)));
    const bins = new Uint32Array(256);
    let count = 0;
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const i = (y * width + x) * 4;
        if (!data[i + 3]) continue;
        const r = linear[data[i]], g = linear[data[i + 1]], b = linear[data[i + 2]];
        const peak = Math.max(r, g, b);
        const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
        bins[Math.round(Math.max(lum * 0.45 + peak * 0.55, peak * 0.86) * data[i + 3])] += 1;
        count += 1;
      }
    }
    let white = 255;
    let remaining = Math.max(1, Math.ceil(count * 0.002));
    while (white > 0 && (remaining -= bins[white]) > 0) white -= 1;
    const scale = clamp(white / 255 * 1.05, 0.36, 1);
    return {
      ...source,
      localRadius: scaledRadius,
      edgeSuppression,
      thresholdLow: source.thresholdLow * scale * 0.88,
      thresholdHigh: source.thresholdHigh * scale,
      contrastLow: source.contrastLow * scale,
      contrastHigh: source.contrastHigh * scale,
      specularLow: source.specularLow * scale,
      specularHigh: source.specularHigh * scale
    };
  }

  function buildSourceMask(imageData, params, options = {}) {
    if (params.style === "starburst") return modules.glowCrossStar.analyze(imageData, params.source, options);
    const { width, height, data } = imageData;
    const total = width * height;
    const luma = new Float32Array(total);
    const maxChannelMap = new Float32Array(total);
    const signal = new Float32Array(total);
    const saturationMap = new Float32Array(total);

    for (let index = 0, pixel = 0; pixel < total; pixel += 1, index += 4) {
      const alpha = data[index + 3] / 255;
      const r = linear[data[index]] * alpha;
      const g = linear[data[index + 1]] * alpha;
      const b = linear[data[index + 2]] * alpha;
      const maxChannel = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const minChannel = r < g ? (r < b ? r : b) : (g < b ? g : b);
      luma[pixel] = r * 0.2126 + g * 0.7152 + b * 0.0722;
      maxChannelMap[pixel] = maxChannel;
      signal[pixel] = 0.6 * maxChannel + 0.4 * luma[pixel];
      saturationMap[pixel] = maxChannel <= 0 ? 0 : (maxChannel - minChannel) / maxChannel;
    }

    const sourceParams = resolveSourceParams(imageData, params.source);
    const radius = sourceParams.localRadius;
    const edgeSuppression = sourceParams.edgeSuppression;
    const whiteSuppression = edgeSuppression * edgeSuppression;
    const localMean = blurFloat(luma, width, height, radius);
    const localPeakMean = blurFloat(maxChannelMap, width, height, radius);
    const localContrast = new Float32Array(total);
    const lumaMask = new Float32Array(total);
    const contrastMask = new Float32Array(total);
    const whiteFlatMask = new Float32Array(total);
    const skinLikeMask = new Float32Array(total);
    const darkProtect = new Float32Array(total);
    const protectMask = new Float32Array(total);
    const sourceMask = new Float32Array(total);
    const sourceLayer = createLayer(width, height);
    const inv255 = 1 / 255;
    const thresholdLow = sourceParams.thresholdLow;
    const thresholdHigh = sourceParams.thresholdHigh;
    const thresholdKnee = sourceParams.thresholdKnee;
    const whiteProtect = sourceParams.whiteProtect;
    const skinProtect = sourceParams.skinProtect;
    const chromaBoostAmount = sourceParams.chromaBoost;
    const triggerMode = Number(sourceParams.triggerMode) || 0;

    for (let index = 0, pixel = 0; pixel < total; pixel += 1, index += 4) {
      const sr = data[index] * inv255;
      const sg = data[index + 1] * inv255;
      const sb = data[index + 2] * inv255;
      const alpha = data[index + 3] * inv255;
      const r = linear[data[index]] * alpha;
      const g = linear[data[index + 1]] * alpha;
      const b = linear[data[index + 2]] * alpha;
      const lum = luma[pixel];
      const sat = saturationMap[pixel];
      const maxChannel = maxChannelMap[pixel];
      const contrast = Math.max(0, lum - localMean[pixel]);
      // Compare like with like. Chroma alone is not evidence of a light source.
      const specular = Math.max(0, maxChannel - localPeakMean[pixel]);
      const brightness = Math.max(lum * 0.45 + maxChannel * 0.55, maxChannel * 0.86);

      const thresholdGate = softThresholdMask(brightness, thresholdHigh, thresholdKnee);
      const secondaryThresholdGate = smoothstep(thresholdLow, thresholdHigh + thresholdKnee * 0.5, brightness);
      const brightPass = thresholdGate;
      const contrastScore = smoothstep(sourceParams.contrastLow, sourceParams.contrastHigh, contrast);
      const specularScore = smoothstep(sourceParams.specularLow, sourceParams.specularHigh, specular);
      const brightExponent = triggerMode ? (triggerMode === 1 ? 1.58 : 1.42) : 1.16;
      const strictBrightEnergy = Math.pow(clamp(brightPass, 0, 1), brightExponent);
      const opticalHeadroom = Math.max(0.08, 1 - thresholdHigh + thresholdKnee * 0.25);
      const opticalBrightEnergy = Math.pow(clamp(brightPass / opticalHeadroom, 0, 1), brightExponent);
      const brightEnergy = opticalBrightEnergy + (strictBrightEnergy - opticalBrightEnergy) * edgeSuppression;
      const localBoostScale = 0.25 + 0.75 * edgeSuppression;
      const specularPass =
        Math.pow(specularScore, 1.16) *
        secondaryThresholdGate *
        smoothstep(0.055, 0.22, specular);
      const rimPass = contrastScore * thresholdGate * smoothstep(0.82, 0.98, brightness);
      const highLightness = smoothstep(0.7, 0.95, lum);
      const veryHighLightness = smoothstep(0.84, 0.985, lum);
      const clothContrast = 1 - smoothstep(0.028, 0.16, contrast);
      const lowSat = 1 - smoothstep(0.12, 0.36, sat);
      const whiteFlat = highLightness * clothContrast * lowSat * (0.9 + veryHighLightness * 0.58);
      const srgbMax = sr > sg ? (sr > sb ? sr : sb) : (sg > sb ? sg : sb);
      const srgbMin = sr < sg ? (sr < sb ? sr : sb) : (sg < sb ? sg : sb);
      const skinHue = isSkinHueFast(sr, sg, sb, srgbMax, srgbMin) ? 1 : 0;
      const skinColor =
        skinHue *
        smoothstep(0.16, 0.36, sat) *
        (1 - smoothstep(0.78, 0.96, sat)) *
        smoothstep(0.38, 0.74, lum) *
        (1 - smoothstep(0.9, 1.0, lum));
      const dark = 1 - smoothstep(0.18, 0.42, brightness);
      const midtoneReject = 1 - smoothstep(0.48, 0.72, brightness);
      const protectionBase = clamp(
        whiteFlat * whiteProtect * whiteSuppression +
          skinColor * skinProtect * 0.9 +
          dark * sourceParams.darkProtect +
          midtoneReject * 0.62,
        0,
        1
      );
      const nearClip = smoothstep(0.975, 1.0, maxChannel);
      const clippingDetail = clamp(
        smoothstep(0.12, 0.34, specular) * 0.72 +
          contrastScore * thresholdGate * 0.18 +
          sat * 0.1,
        0,
        1
      );
      const nearClipException = nearClip * clippingDetail * thresholdGate;
      const protection = clamp(protectionBase * (1 - nearClipException * 0.42), 0, 1);
      const lowEnergyCutoff = Number(sourceParams.lowEnergyCutoff) || 0.046;
      const colorReflection = smoothstep(0.1, 0.48, sat) * smoothstep(0.52, 0.92, brightness);
      const coloredEmitter =
        smoothstep(0.38, 0.82, sat) *
        smoothstep(Math.max(0.42, thresholdLow * 0.62), Math.max(0.55, thresholdHigh * 0.92), maxChannel) *
        smoothstep(sourceParams.specularLow * 0.65, sourceParams.specularHigh * 0.8, specular);
      const prominence = Math.max(specularScore, contrastScore * 0.8);
      const opticalPointSignal = clamp(
        specularScore * (triggerMode === 1 ? 0.78 : 0.62) +
          contrastScore * (triggerMode === 1 ? 0.32 : 0.24) +
          nearClip * 0.58 +
          colorReflection * 0.18,
        0,
        1
      );
      const opticalPointGate = triggerMode
        ? smoothstep(triggerMode === 1 ? 0.2 : 0.14, triggerMode === 1 ? 0.72 : 0.58, opticalPointSignal)
        : 1;
      const rawOpticalAreaGuard = triggerMode
        ? (triggerMode === 1 ? 0.16 + opticalPointGate * 0.84 : 0.28 + opticalPointGate * 0.72)
        : 1;
      const opticalAreaGuard = triggerMode
        ? 1 - edgeSuppression + edgeSuppression * rawOpticalAreaGuard
        : 1;
      let emissionEnergy = triggerMode
        ? (
            brightEnergy * (triggerMode === 1 ? 0.98 : 1.1) * (1 + colorReflection * 0.12) * opticalAreaGuard +
            specularPass * (triggerMode === 1 ? 0.82 : 0.64) * localBoostScale +
            coloredEmitter * (triggerMode === 1 ? 0.42 : 0.5) +
            rimPass * (triggerMode === 1 ? 0.018 : 0.05) * localBoostScale
          )
        : brightEnergy * (0.82 + colorReflection * 0.12) + specularPass * 0.45 * localBoostScale +
          coloredEmitter * 0.38 + rimPass * 0.028 * localBoostScale +
          contrastScore * secondaryThresholdGate * 0.24 * localBoostScale;
      // A silhouette has a dark neighbour on only one side. A small light
      // or a bright line rises above both neighbours along at least one axis.
      // edgeSuppression blends smoothly between full optical bloom (0) and
      // strict point/ridge-only extraction (1).
      if (emissionEnergy > 0 && edgeSuppression > 0) {
        let focusGate = 0;
        if (prominence > 0) {
          const x = pixel % width;
          const row = pixel - x;
          const left = Math.max(0, x - radius), right = Math.min(width - 1, x + radius);
          const top = Math.max(0, row - radius * width), bottom = Math.min(total - width, row + radius * width);
          const surround = Math.min(
            Math.max(signal[row + left], signal[row + right]),
            Math.max(signal[top + x], signal[bottom + x]),
            Math.max(signal[top + left], signal[bottom + right]),
            Math.max(signal[top + right], signal[bottom + left])
          );
          const ridge = smoothstep(sourceParams.contrastLow, sourceParams.contrastHigh * 1.4, signal[pixel] - surround);
          focusGate = prominence * (0.035 + 0.965 * ridge);
        }
        emissionEnergy *= 1 - edgeSuppression + edgeSuppression * focusGate;
      }
      const neutralClothReject = whiteFlat * (1 - specularScore * 0.42) * (1 - nearClipException * 0.35) * (1 - colorReflection * 0.32);
      emissionEnergy *= 1 - protection * (triggerMode ? (triggerMode === 1 ? 0.93 : 0.9) : 0.86);
      emissionEnergy *= Math.max(0, 1 - neutralClothReject * whiteSuppression * (triggerMode ? 0.94 : 0.82));
      emissionEnergy *= smoothstep(lowEnergyCutoff * 0.62, lowEnergyCutoff * 2.6, emissionEnergy);
      emissionEnergy = triggerMode
        ? clamp(Math.pow(emissionEnergy, triggerMode === 1 ? 1.12 : 1.08) * (triggerMode === 1 ? 1.08 : 1.14), 0, 1)
        : clamp(Math.pow(emissionEnergy, 1.04) * 1.18, 0, 1);
      const neutralHighlight = brightPass * (1 - sat) * smoothstep(0.82, 1.0, maxChannel);
      const warmColorHint = smoothstep(0.018, 0.16, Math.max(Math.abs(r - g), Math.abs(g - b)));
      const chromaKeep = clamp(
        0.34 + sat * 1.05 + warmColorHint * 0.24 + colorReflection * 0.22 + chromaBoostAmount * 0.3 - neutralHighlight * 0.06,
        0.18,
        0.98
      );
      const whiteEnergy = brightness;
      const emissionR = whiteEnergy * (1 - chromaKeep) + r * chromaKeep;
      const emissionG = whiteEnergy * (1 - chromaKeep) + g * chromaKeep;
      const emissionB = whiteEnergy * (1 - chromaKeep) + b * chromaKeep;

      localContrast[pixel] = contrast;
      lumaMask[pixel] = brightPass;
      contrastMask[pixel] = Math.max(contrastScore, specularScore * 0.72);
      whiteFlatMask[pixel] = whiteFlat;
      skinLikeMask[pixel] = skinColor;
      darkProtect[pixel] = dark;
      protectMask[pixel] = protection;
      sourceMask[pixel] = emissionEnergy;
      sourceLayer.r[pixel] = emissionR * emissionEnergy;
      sourceLayer.g[pixel] = emissionG * emissionEnergy;
      sourceLayer.b[pixel] = emissionB * emissionEnergy;
    }

    const sourceFeatherRadius = Math.max(1, Math.floor(Number(sourceParams.sourceFeatherRadius) || 1));
    const featheredSourceMask = blurFloat(sourceMask, width, height, sourceFeatherRadius);

    return {
      width,
      height,
      sourceLayer,
      masks: {
        luma,
        localContrast,
        lumaMask,
        contrastMask,
        whiteFlatMask,
        skinLikeMask,
        darkProtect,
        protectMask,
        sourceMask: featheredSourceMask
      },
      debugImages: options.includeDebug === false
        ? null
        : {
            luma: createMaskImageData(lumaMask, width, height),
            contrast: createMaskImageData(contrastMask, width, height),
            whiteFlat: createMaskImageData(whiteFlatMask, width, height),
            skinLike: createMaskImageData(skinLikeMask, width, height, [255, 188, 126]),
            darkProtect: createMaskImageData(darkProtect, width, height, [120, 172, 255]),
            sourceMask: createMaskImageData(featheredSourceMask, width, height, [255, 244, 190]),
            protectMask: createMaskImageData(protectMask, width, height, [142, 207, 255])
          }
    };
  }

  modules.glowSourceMask = {
    buildSourceMask,
    resolveSourceParams,
    createMaskImageData
  };
})(window);
