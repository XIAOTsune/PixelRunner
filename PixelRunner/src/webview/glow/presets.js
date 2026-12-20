(function initGlowPresetsModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});

  function clamp(value, min, max, fallback = min) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  }

  function normalizeStyle(style) {
    const key = String(style || "").trim().toLowerCase();
    if (key === "none") return "none";
    if (key === "whitesoft" || key === "soft") return "whiteSoft";
    if (key === "shine" || key === "dreamy") return "shine";
    if (key === "starburst" || key === "star" || key === "sparkle") return "starburst";
    if (key === "anamorphic" || key === "wide" || key === "streak" || key === "widescreen") return "anamorphic";
    return "darkSoft";
  }

  function hexToRgb01(hex, fallback = "#ffd27a") {
    const value = /^#[0-9a-fA-F]{6}$/.test(String(hex || "")) ? String(hex) : fallback;
    return [
      parseInt(value.slice(1, 3), 16) / 255,
      parseInt(value.slice(3, 5), 16) / 255,
      parseInt(value.slice(5, 7), 16) / 255
    ];
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function mixLists(a, b, t) {
    const out = [];
    const count = Math.max(a.length, b.length);
    for (let index = 0; index < count; index += 1) {
      out.push(lerp(Number(a[index]) || 0, Number(b[index]) || 0, t));
    }
    return out;
  }

  function normalizeWeights(weights, scale = 1) {
    const positive = weights.map((weight) => Math.max(0, Number(weight) || 0));
    const total = positive.reduce((sum, weight) => sum + weight, 0);
    if (total <= 0.0001) return positive;
    return positive.map((weight) => weight / total * scale);
  }

  const STYLE_PRESETS = {
    none: {
      thresholdBias: 0,
      whiteProtect: 1,
      skinProtect: 0,
      darkProtect: 1,
      edgeSuppression: 0,
      knee: 0.18,
      chromaBoost: 0,
      smallWeight: 0,
      mediumWeight: 0,
      largeWeight: 0,
      warmth: 0,
      scatter: 0
    },
    darkSoft: {
      thresholdBias: 0.04,
      whiteProtect: 0.94,
      skinProtect: 0,
      darkProtect: 0.62,
      edgeSuppression: 30,
      knee: 0.17,
      chromaBoost: 0.14,
      smallWeight: 0.52,
      mediumWeight: 0.84,
      largeWeight: 0.34,
      warmth: 0.008,
      scatter: 0.72
    },
    whiteSoft: {
      thresholdBias: -0.02,
      whiteProtect: 0.9,
      skinProtect: 0,
      darkProtect: 0.5,
      edgeSuppression: 15,
      knee: 0.26,
      chromaBoost: 0.2,
      smallWeight: 0.3,
      mediumWeight: 0.9,
      largeWeight: 0.62,
      warmth: 0.03,
      scatter: 1.08
    },
    shine: {
      thresholdBias: -0.03,
      whiteProtect: 0.8,
      skinProtect: 0,
      darkProtect: 0.44,
      edgeSuppression: 45,
      knee: 0.22,
      chromaBoost: 0.34,
      smallWeight: 0.34,
      mediumWeight: 0.86,
      largeWeight: 0.68,
      warmth: 0.05,
      scatter: 1.18
    },
    starburst: {
      thresholdBias: 0.04,
      whiteProtect: 0.96,
      skinProtect: 0,
      darkProtect: 0.72,
      edgeSuppression: 100,
      knee: 0.06,
      chromaBoost: 0.18,
      smallWeight: 0.16,
      mediumWeight: 0.055,
      largeWeight: 0.012,
      warmth: 0.018,
      scatter: 0.18
    },
    anamorphic: {
      thresholdBias: 0.035,
      whiteProtect: 0.94,
      skinProtect: 0,
      darkProtect: 0.7,
      edgeSuppression: 80,
      knee: 0.07,
      chromaBoost: 0.16,
      smallWeight: 0.12,
      mediumWeight: 0.05,
      largeWeight: 0.014,
      warmth: 0.012,
      scatter: 0.16
    }
  };

  function getDefaultEdgeSuppression(style) {
    const normalizedStyle = normalizeStyle(style);
    const preset = STYLE_PRESETS[normalizedStyle] || STYLE_PRESETS.shine;
    return clamp(preset.edgeSuppression, 0, 100, 45);
  }

  function normalizeGlowParams(config = {}) {
    const style = normalizeStyle(config.style);
    const preset = STYLE_PRESETS[style];
    const strength = style === "none" ? 0 : clamp(config.strength, 0, 100, 47);
    const radius = clamp(config.radius, 1, 500, 81);
    const threshold = clamp(config.threshold, 0, 100, 81);
    const defaultEdgeSuppression = getDefaultEdgeSuppression(style);
    const edgeSuppression = style === "none"
      ? 0
      : clamp(
          config.edgeSuppression === undefined || config.edgeSuppression === null || config.edgeSuppression === ""
            ? defaultEdgeSuppression
            : config.edgeSuppression,
          0,
          100,
          defaultEdgeSuppression
        );
    const edgeSuppressionRatio = edgeSuppression / 100;
    const saturation = clamp(config.saturation, -100, 100, 81);
    const brightnessBias = clamp(config.brightnessBias, -100, 100, 0);
    const colorShift = clamp(config.colorShift, -100, 100, 0);
    const colorEnabled = !!config.colorEnabled;
    const colorAmount = colorEnabled ? clamp(config.colorAmount, 0, 100, 0) : 0;
    const colorTint = hexToRgb01(config.colorHex);
    const chromatic = config.chromaticEnabled === false ? 0 : clamp(config.chromatic, 0, 100, 0);
    // Cross-Star uses the reference project's 1–100 semantic range. Keep
    // accepting the older 10–220 UI values by clamping into the same unit.
    const starLength = clamp(config.starLength, 1, 100, 52);
    const starCount = Math.round(clamp(config.starCount, 4, 12, 6));
    const starRotation = clamp(config.starRotation, -45, 45, 0);
    const starVisible = clamp(config.starVisible, 0, 100, 68);
    const starSoftGlow = clamp(config.starSoftGlow, 0, 100, 10);
    const starShape = ["crisp", "natural", "dreamy"].includes(String(config.starShape || "").toLowerCase())
      ? String(config.starShape).toLowerCase()
      : "natural";
    const streakLength = clamp(config.streakLength, 16, 300, 86);
    const streakVisible = clamp(config.streakVisible, 0, 100, 62);
    const strengthRatio = strength / 100;
    const radiusRatio = radius / 500;
    const legacyRadiusRatio = Math.min(1, radius / 250);
    const wideRadiusRatio = Math.max(0, (radius - 250) / 250);
    const thresholdRatio = threshold / 100;
    const exposureRatio = brightnessBias / 100;
    const opticalStyle = style === "starburst" || style === "anamorphic";
    const triggerThreshold = thresholdRatio;
    const triggerOpen = 1 - triggerThreshold;
    const opticalVisibility = style === "starburst" ? starVisible / 100 : (style === "anamorphic" ? streakVisible / 100 : 1);
    const opticalDensityOpen = Math.pow(opticalVisibility, style === "anamorphic" ? 0.78 : 0.84);
    const opticalDensitySelectivity = 1 - opticalDensityOpen;
    const opticalVisibilityShaped = Math.pow(opticalVisibility, style === "anamorphic" ? 1.08 : 1.12);
    const opticalCandidateCount = opticalStyle
      ? Math.round(
          style === "starburst"
            ? (8 + opticalVisibilityShaped * 180)
            : (10 + opticalVisibilityShaped * 220)
        )
      : 0;
    const opticalSuppressionRadius = opticalStyle
      ? clamp(
          style === "starburst"
            ? 46 - opticalVisibilityShaped * 32
            : 36 - opticalVisibilityShaped * 24,
          style === "starburst" ? 10 : 8,
          style === "starburst" ? 50 : 40,
          style === "starburst" ? 22 : 18
        )
      : 0;
    const triggerHigh = clamp(
      style === "starburst"
        ? 0.34 + triggerThreshold * 0.56 + preset.thresholdBias
        : (style === "anamorphic"
          ? 0.3 + triggerThreshold * 0.54 + preset.thresholdBias
          : 0),
      0.24,
      0.96,
      0.58
    );
    const triggerKnee = clamp(
      style === "starburst"
        ? 0.035 + triggerOpen * 0.085 + Math.max(0, exposureRatio) * 0.012
        : (style === "anamorphic"
          ? 0.04 + triggerOpen * 0.095 + Math.max(0, exposureRatio) * 0.014
          : 0),
      0.025,
      0.14,
      0.06
    );
    // Legacy bloom modes keep the existing inverse selectivity curve.
    const thresholdSelectivity = 1 - thresholdRatio;
    const thresholdFineSelectivity = Math.pow(thresholdSelectivity, 1.35);
    const thresholdPrecision = 1 - Math.pow(thresholdRatio, 1.78);
    const thresholdOpen = thresholdRatio;
    const thresholdKneeOpen = Math.pow(thresholdRatio, 1.22);
    const spreadRatio = Math.pow(radiusRatio, 0.92);
    const spreadAir = Math.pow(radiusRatio, 1.15);
    // Lens-scatter proxy: halo footprint follows area growth (~r^2 trend in normalized domain).
    const lensArea = Math.pow(radiusRatio, 2);
    // Strength should add optical energy without turning the extracted source into a white matte.
    const strengthDrive = Math.pow(strengthRatio, 1.22);
    // Radius should mostly move energy outward into halo instead of boosting local white.
    const radiusEnergyDamping = 1 / (1 + lensArea * 1.55);
    // Physical mapping: strength=0 should produce zero emitted glow energy.
    const strengthEnergyBoost = strengthDrive * 8.2;
    // Chromatic slider should become visible earlier (especially in 12~45 range).
    const chromaticRatio = Math.pow(chromatic / 100, 0.88);
    const diffusionT = Math.max(0, Math.min(1, spreadRatio));
    const nearMipWeights = [0.47, 0.35, 0.22, 0.105, 0.036, 0.012, 0.004];
    const midMipWeights = [0.36, 0.32, 0.24, 0.16, 0.082, 0.035, 0.014];
    // Keep a near-field core floor even at maximum diffusion; far mips add veil instead of replacing bloom.
    const farMipWeights = [0.2, 0.23, 0.24, 0.22, 0.16, 0.09, 0.045];
    const diffusionShape = diffusionT < 0.52
      ? mixLists(nearMipWeights, midMipWeights, diffusionT / 0.52)
      : mixLists(midMipWeights, farMipWeights, (diffusionT - 0.52) / 0.48);
    // Shift energy between existing blur levels, preserving the overall budget.
    // Black diffusion stays near highlights; white diffusion has a softer outer halo.
    const bloomMipShape = diffusionShape.map((weight, index) => {
      const distance = index / (diffusionShape.length - 1);
      if (style === "darkSoft") return weight * (1.48 - 1.28 * distance);
      if (style === "whiteSoft") return weight * (0.56 + 1.84 * distance);
      return weight;
    });
    const starMipWeights = [0.2, 0.07, 0.022, 0.006, 0.001, 0, 0];
    const anamorphicMipWeights = [0.17, 0.065, 0.026, 0.008, 0.0015, 0, 0];
    const mipShape = opticalStyle
      ? (style === "starburst" ? starMipWeights : anamorphicMipWeights)
      : bloomMipShape;
    const styleEnergy = style === "none" ? 0 : clamp(
      0.98 + preset.smallWeight * 0.16 + preset.mediumWeight * 0.14 + preset.largeWeight * 0.12,
      0,
      1.42,
      1.16
    );
    const diffusionEnergyCompensation = opticalStyle ? 0.22 : 1 + diffusionT * 0.12;
    const normalizedMipWeights = normalizeWeights(mipShape, styleEnergy * diffusionEnergyCompensation);
    const mipFloat = opticalStyle
      ? (style === "starburst" ? 2.4 + triggerOpen * 1.1 : 2.8 + triggerOpen * 1.2)
      : 3.6 + legacyRadiusRatio * 2.4 + wideRadiusRatio;
    const mipCount = opticalStyle
      ? Math.max(2, Math.min(4, Math.round(mipFloat)))
      : Math.max(2, Math.min(7, Math.round(mipFloat)));
    const baseMipCount = opticalStyle ? 2 : 3;
    const lastMipMix = mipCount > baseMipCount
      ? clamp(mipFloat - (mipCount - 0.5), 0, 1, 0)
      : 1;
    const sourceParams = opticalStyle
      ? {
          thresholdLow: clamp(triggerHigh - triggerKnee * (style === "starburst" ? 1.15 : 1.35), 0.18, 0.94, 0.42),
          thresholdHigh: triggerHigh,
          thresholdKnee: triggerKnee,
          localRadius: Math.max(2, Math.round(style === "starburst" ? 3 + triggerOpen * 4 : 4 + triggerOpen * 5)),
          sourceFeatherRadius: Math.max(1, Math.min(3, Math.round(style === "starburst" ? 1 + triggerOpen * 1.4 : 1 + triggerOpen * 1.7))),
          contrastLow: clamp(0.016 - exposureRatio * 0.006, 0.01, 0.03, 0.018),
          contrastHigh: clamp((style === "starburst" ? 0.05 : 0.044) + triggerThreshold * 0.09 - exposureRatio * 0.012, 0.032, 0.15, 0.062),
          specularLow: clamp((style === "starburst" ? 0.045 : 0.038) + triggerThreshold * 0.04, 0.03, 0.105, 0.052),
          specularHigh: clamp((style === "starburst" ? 0.18 : 0.16) + triggerThreshold * 0.2, 0.13, 0.44, 0.24),
          lowEnergyCutoff: clamp(
            (style === "starburst" ? 0.034 : 0.03) +
              triggerThreshold * 0.058 +
              opticalDensitySelectivity * (style === "starburst" ? 0.012 : 0.009),
            0.024,
            0.12,
            0.04
          ),
          chromaBoost: clamp(preset.chromaBoost + saturation / 100 * 0.12 + Math.max(0, exposureRatio) * 0.018, 0, 0.48, preset.chromaBoost),
          whiteProtect: preset.whiteProtect,
          skinProtect: preset.skinProtect,
          darkProtect: preset.darkProtect,
          edgeSuppression: edgeSuppressionRatio,
          triggerMode: style === "starburst" ? 1 : 2
        }
      : {
          // thresholdHigh is the soft-knee center; thresholdLow is only the lower support for specular/rim gates.
          thresholdLow: clamp(
            0.16 + thresholdPrecision * 0.8 + preset.thresholdBias * 0.35 - exposureRatio * 0.02 -
              (0.034 + thresholdOpen * 0.12) * (0.35 + thresholdRatio * 0.3),
            0.08,
            0.965,
            0.42
          ),
          thresholdHigh: clamp(0.16 + thresholdPrecision * 0.81 + preset.thresholdBias * 0.35 - exposureRatio * 0.024, 0.12, 0.985, 0.58),
          thresholdKnee: clamp(
            0.022 + thresholdKneeOpen * 0.12 + Math.max(0, exposureRatio) * 0.018,
            0.025,
            0.17,
            0.08
          ),
          localRadius: style === "darkSoft" ? 4 : (style === "whiteSoft" ? 8 : 6),
          sourceFeatherRadius: 1,
          contrastLow: clamp(0.024 - exposureRatio * 0.009, 0.013, 0.038, 0.024),
          contrastHigh: clamp(0.052 + thresholdFineSelectivity * 0.078 - exposureRatio * 0.018, 0.032, 0.15, 0.068),
          specularLow: clamp(0.06 + thresholdFineSelectivity * 0.05, 0.06, 0.12, 0.06),
          specularHigh: clamp(0.28 + thresholdFineSelectivity * 0.16, 0.28, 0.48, 0.28),
          lowEnergyCutoff: clamp(0.038 + thresholdFineSelectivity * 0.032, 0.038, 0.078, 0.038),
          chromaBoost: clamp(preset.chromaBoost + saturation / 100 * 0.24 + Math.max(0, exposureRatio) * 0.03, 0, 0.68, preset.chromaBoost),
          whiteProtect: preset.whiteProtect,
          skinProtect: preset.skinProtect,
          darkProtect: preset.darkProtect,
          edgeSuppression: edgeSuppressionRatio,
          triggerMode: 0
        };

    const normalized = {
      style,
      strength,
      radius,
      threshold,
      edgeSuppression,
      saturation,
      brightnessBias,
      colorShift,
      colorEnabled,
      colorAmount,
      colorTint,
      chromatic,
      source: sourceParams,
      blur: {
        mipCount,
        lastMipMix,
        mipWeights: normalizedMipWeights,
        scatterDesaturation: opticalStyle ? 0 : (style === "whiteSoft" ? 0.14 : 0.065),
        pyramidWeight: opticalStyle
          ? clamp(style === "starburst" ? 0.24 + strengthRatio * 0.1 : 0.22 + strengthRatio * 0.095, 0.14, 0.42, 0.24)
          : clamp(0.82 + diffusionT * 0.14 + preset.scatter * 0.045, 0.76, 1.08, 0.86),
        smallWeight: preset.smallWeight,
        mediumWeight: preset.mediumWeight,
        largeWeight: preset.largeWeight,
        passes: 1,
        optics: {
          mode: style === "starburst" ? "starburst" : (style === "anamorphic" ? "anamorphic" : "soft"),
          strength: style === "starburst"
            ? strengthRatio
            : (style === "anamorphic"
              ? clamp((0.3 + strengthRatio * 0.76 + triggerOpen * 0.075) * (0.95 + Math.pow(streakLength / 300, 0.72) * 0.22), 0, 1.32, 0.72)
              : 0),
          length: style === "starburst"
            ? starLength
            : (style === "anamorphic"
              ? clamp(streakLength * (0.96 + strengthRatio * 0.2), 14, 360, 86)
              : 0),
          sharpness: style === "starburst" ? 1.82 : (style === "anamorphic" ? 2.32 : 1),
          coreMix: style === "starburst" ? 0.32 : (style === "anamorphic" ? 0.26 : 1),
          verticalTightness: style === "anamorphic" ? 0.48 : 1,
          diagonalMix: style === "starburst" ? 0.58 : 0,
          // Retained for backwards-compatible reads. Cross-Star never uses it.
          starCount,
          rotation: style === "starburst" ? starRotation : 0,
          visibility: opticalVisibility,
          starRange: starVisible,
          starShape,
          starSoftGlow,
          candidateCount: opticalCandidateCount,
          suppressionRadius: opticalSuppressionRadius,
          candidateSoftness: style === "starburst"
            ? clamp(0.2 + opticalDensityOpen * 0.18 + triggerOpen * 0.04, 0.18, 0.44, 0.28)
            : clamp(0.18 + opticalDensityOpen * 0.16 + triggerOpen * 0.035, 0.16, 0.38, 0.24),
          candidateBlend: style === "starburst"
            ? clamp(0.18 + opticalDensityOpen * 0.12, 0.14, 0.34, 0.22)
            : clamp(0.16 + opticalDensityOpen * 0.1, 0.12, 0.3, 0.2),
          sourceGate: style === "starburst"
            ? clamp(0.012 + triggerThreshold * 0.08 + opticalDensitySelectivity * 0.038, 0.008, 0.18, 0.036)
            : (style === "anamorphic"
              ? clamp(0.01 + triggerThreshold * 0.07 + opticalDensitySelectivity * 0.03, 0.006, 0.16, 0.034)
              : 0),
          sourceGateSoftness: style === "starburst"
            ? clamp(0.15 - opticalDensityOpen * 0.07 + triggerOpen * 0.028, 0.045, 0.19, 0.1)
            : (style === "anamorphic"
              ? clamp(0.13 - opticalDensityOpen * 0.06 + triggerOpen * 0.024, 0.038, 0.17, 0.09)
              : 0.08),
          densityGate: style === "starburst"
            ? clamp(0.04 + triggerThreshold * 0.1 + opticalDensitySelectivity * 0.12, 0.02, 0.32, 0.12)
            : (style === "anamorphic"
              ? clamp(0.032 + triggerThreshold * 0.085 + opticalDensitySelectivity * 0.1, 0.016, 0.28, 0.1)
              : 0),
          softSourceMix: style === "starburst"
            ? clamp(0.052 + opticalDensityOpen * 0.025, 0.04, 0.09, 0.055)
            : (style === "anamorphic" ? clamp(0.044 + opticalDensityOpen * 0.02, 0.034, 0.074, 0.045) : 0),
          baseVeil: style === "starburst" ? 0.018 : (style === "anamorphic" ? 0.016 : 1),
          normalization: style === "starburst"
            ? clamp(0.58 + opticalDensitySelectivity * 0.12, 0.54, 0.78, 0.62)
            : (style === "anamorphic" ? clamp(0.56 + opticalDensitySelectivity * 0.1, 0.52, 0.72, 0.58) : 1),
          uiLength: style === "anamorphic" ? streakLength : starLength
        }
      },
      composite: {
        intensity: opticalStyle
          ? clamp(strengthDrive * (style === "starburst" ? 9.2 : 10.4) * (0.7 + triggerOpen * 0.16), 0, 28, 1)
          : clamp(strengthEnergyBoost * (1.08 + radiusEnergyDamping * 0.52) * (1 + diffusionT * 0.12), 0, 38, 1),
        warmth: opticalStyle ? preset.warmth : 0,
        saturation: opticalStyle ? clamp(1.08 + saturation / 100 * 0.34 + preset.chromaBoost * 0.18, 0.72, 1.62, 1) : clamp(0.99 + saturation / 100 * 0.56 + preset.chromaBoost * 0.42, 0.72, 1.9, 1),
        // The compositor uses a hue-preserving Reinhard shoulder; source
        // selection protection stays upstream and never darkens the final core.
        shoulder: opticalStyle ? clamp(0.13 + strengthRatio * 0.018, 0.1, 0.2, 0.14) : clamp(0.16 + strengthRatio * 0.028 + spreadAir * 0.012 + Math.max(0, exposureRatio) * 0.004, 0.12, 0.28, 0.18),
        colorShift: colorShift / 100,
        colorTint,
        colorAmount: colorAmount / 100,
        chromatic: chromaticRatio,
        energyFloor: opticalStyle ? 0.0018 + triggerThreshold * 0.003 : 0,
        energyFloorSoftness: opticalStyle ? 0.016 : 0.001
      },
      sourceTone: {
        // Exposure is mostly source-side activity shaping (not output intensity).
        exposure: clamp(exposureRatio * 0.18, -0.18, 0.18, 0),
        gamma: clamp(1 - exposureRatio * 0.16, 0.82, 1.18, 1)
      }
    };
    if (style === "starburst") {
      // Analysis is independent of source selection, geometry and final color.
      normalized.source = {
        thresholdLow: 0.5 + thresholdRatio * 0.3,
        thresholdHigh: 0.6 + thresholdRatio * 0.3,
        contrastLow: 0.02 - exposureRatio * 0.008,
        contrastHigh: 0.2 - exposureRatio * 0.04,
        localRadius: 0.012, // fraction of image long edge; minimum 3 pixels
        skinProtect: 0
      };
      normalized.starCount = starCount; // deprecated compatibility read only
      normalized.blur = { optics: {
        mode: "starburst", strength: strengthRatio, starShape, length: starLength, rotation: starRotation,
        starRange: starVisible, visibility: starVisible / 100, starSoftGlow
      } };
      normalized.composite.intensity = strengthRatio * 6;
      normalized.composite.shoulder = 0.14;
      normalized.composite.warmth = 0;
      normalized.composite.energyFloor = 0;
    }
    return normalized;
  }

  modules.glowPresets = {
    clamp,
    getDefaultEdgeSuppression,
    normalizeGlowParams
  };
})(window);
