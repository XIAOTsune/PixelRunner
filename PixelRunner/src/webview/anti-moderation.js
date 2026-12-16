(function initAntiModerationModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});

  const COLOR_MODES = Object.freeze(["rb-swap", "orange-cyan-swap", "hue-180"]);
  const DEFAULT_COLOR_MODE = "rb-swap";

  function normalizeColorMode(value) {
    const mode = String(value || "").trim().toLowerCase();
    return COLOR_MODES.includes(mode) ? mode : DEFAULT_COLOR_MODE;
  }

  function normalizeConfig(settings) {
    const source = settings && typeof settings === "object" ? settings : {};
    return {
      enabled: source.antiModerationEnabled === true,
      colorMode: normalizeColorMode(source.antiModerationColorMode),
      flipVertical: source.antiModerationFlipVertical === true
    };
  }

  function getColorModeLabel(mode, english = false) {
    const normalized = normalizeColorMode(mode);
    if (normalized === "orange-cyan-swap") return english ? "Orange↔Cyan" : "橙青互换";
    if (normalized === "hue-180") return english ? "Hue 180°" : "色相 180°";
    return english ? "R↔B Swap" : "R↔B 互换";
  }

  function getColorModeShortBadge(mode, flipVertical = false, english = false) {
    const normalized = normalizeColorMode(mode);
    const base = normalized === "orange-cyan-swap"
      ? (english ? "O↔C" : "橙青")
      : normalized === "hue-180"
        ? "180°"
        : "R↔B";
    return flipVertical ? `${base}·${english ? "Flip" : "倒"}` : base;
  }

  function getInputMarker(input) {
    return String(`${input && input.key || ""} ${input && input.label || ""} ${input && input.name || ""} ${input && input.fieldName || ""}`)
      .trim()
      .toLowerCase();
  }

  function isImageInput(input) {
    const type = String(input && (input.type || input.fieldType) || "").trim().toLowerCase();
    return type === "image" || type === "file";
  }

  function isControlOrMaskInput(input) {
    return /(mask|蒙版|遮罩|填充区域|inpaint|control|控制图|姿态|深度|法线|线稿|边缘|pose|depth|normal|canny|edge|lineart|scribble|sketch|seg|segmentation|openpose)/i.test(getInputMarker(input));
  }

  function isEmptyComfyPlaceholder(value) {
    if (!value || typeof value !== "object") return false;
    const filename = String(value.filename || value.name || "").trim().toLowerCase();
    return filename === "pixelrunner_empty_slot.png";
  }

  function hasSingleImageValue(value) {
    if (typeof value === "string") {
      const text = value.trim();
      return /^data:image\//i.test(text) || /^blob:/i.test(text);
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    if (isEmptyComfyPlaceholder(value)) return false;
    return Boolean(String(value.dataUrl || value.uploadDataUrl || value.base64 || value.uploadBase64 || value.url || "").trim());
  }

  function hasImageValue(value) {
    if (Array.isArray(value)) return value.some(hasSingleImageValue);
    return hasSingleImageValue(value);
  }

  function parseDataUrl(dataUrl) {
    const match = String(dataUrl || "").trim().match(/^data:([^;,]+)?;base64,(.+)$/i);
    return match ? { mimeType: String(match[1] || "image/png"), base64: String(match[2] || "") } : null;
  }

  function estimateBase64Bytes(base64) {
    const text = String(base64 || "").replace(/\s+/g, "");
    if (!text) return null;
    const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
    return Math.max(0, Math.floor(text.length * 0.75) - padding);
  }

  function getImageSource(value) {
    if (typeof value === "string") {
      const src = value.trim();
      return { src, mimeType: parseDataUrl(src)?.mimeType || "image/png" };
    }
    const source = value && typeof value === "object" ? value : {};
    const dataUrl = String(source.dataUrl || source.uploadDataUrl || "").trim();
    if (dataUrl) {
      return {
        src: dataUrl,
        mimeType: parseDataUrl(dataUrl)?.mimeType || String(source.mimeType || source.uploadMimeType || "image/png")
      };
    }
    const base64 = String(source.base64 || source.uploadBase64 || "").trim();
    const mimeType = String(source.mimeType || source.uploadMimeType || "image/png").trim() || "image/png";
    if (base64) return { src: `data:${mimeType};base64,${base64}`, mimeType };
    const url = String(source.url || "").trim();
    return { src: url, mimeType };
  }

  function isOrangeOrCyanHue(r, g, b) {
    const max = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
    const min = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
    const delta = max - min;
    if (delta === 0) return false;
    // Exact integer hue*delta in [0, 360*delta) avoids floating-point boundary drift so swap is a bit-exact involution.
    let hueDelta;
    if (max === r) {
      hueDelta = 60 * (g - b);
      if (hueDelta < 0) hueDelta += 360 * delta;
    } else if (max === g) {
      hueDelta = 60 * (b - r) + 120 * delta;
    } else {
      hueDelta = 60 * (r - g) + 240 * delta;
    }
    const half = 180 * delta;
    const folded = hueDelta >= half ? hueDelta - half : hueDelta;
    return folded <= 65 * delta || folded >= 165 * delta;
  }

  /**
   * Applies a strictly self-inverse (involution) color transformation in-place on an RGBA buffer.
   * Calling transformRgbaPixels twice with the same colorMode recovers the exact original RGB values.
   */
  function transformRgbaPixels(data, colorMode = DEFAULT_COLOR_MODE) {
    if (!data || !data.length) return data;
    const mode = normalizeColorMode(colorMode);
    if (mode === "rb-swap") {
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        data[i] = data[i + 2];
        data[i + 2] = r;
      }
      return data;
    }
    if (mode === "hue-180") {
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const max = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
        const min = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
        const sum = max + min;
        data[i] = sum - r;
        data[i + 1] = sum - g;
        data[i + 2] = sum - b;
      }
      return data;
    }
    // orange-cyan-swap: exact 180-deg HSL hue rotation restricted to the symmetric orange <-> cyan sectors.
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (!isOrangeOrCyanHue(r, g, b)) continue;
      const max = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
      const min = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
      const sum = max + min;
      data[i] = sum - r;
      data[i + 1] = sum - g;
      data[i + 2] = sum - b;
    }
    return data;
  }

  /**
   * Flips an RGBA pixel buffer vertically in-place (exact involution).
   */
  function flipRgbaVertical(data, width, height) {
    if (!data || !data.length || width <= 0 || height <= 1) return data;
    const rowBytes = width * 4;
    const half = Math.floor(height / 2);
    for (let y = 0; y < half; y += 1) {
      const topOffset = y * rowBytes;
      const bottomOffset = (height - 1 - y) * rowBytes;
      for (let x = 0; x < rowBytes; x += 1) {
        const tmp = data[topOffset + x];
        data[topOffset + x] = data[bottomOffset + x];
        data[bottomOffset + x] = tmp;
      }
    }
    return data;
  }

  function loadImage(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("防误审无法读取图像数据，请重试"));
      image.src = source;
    });
  }

  async function transformImageSrc(src, options = {}) {
    const sourceUrl = String(src || "").trim();
    if (!sourceUrl) throw new Error("防误审缺少可处理的图像数据");
    const applyColor = options.applyColor !== false;
    const flipVertical = options.flipVertical === true;
    const colorMode = normalizeColorMode(options.colorMode);
    if (!applyColor && !flipVertical) {
      return { dataUrl: sourceUrl, mimeType: String(options.outputMimeType || "image/png"), width: 0, height: 0, changed: false };
    }

    const image = await loadImage(sourceUrl);
    const width = Math.max(1, Math.round(Number(image.naturalWidth || image.width) || 0));
    const height = Math.max(1, Math.round(Number(image.naturalHeight || image.height) || 0));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("防误审无法创建图像画布");

    if (flipVertical && typeof context.save === "function" && typeof context.translate === "function" && typeof context.scale === "function") {
      context.save();
      context.translate(0, height);
      context.scale(1, -1);
      context.drawImage(image, 0, 0, width, height);
      context.restore();
    } else {
      context.drawImage(image, 0, 0, width, height);
    }

    if (applyColor || (flipVertical && typeof context.scale !== "function")) {
      let imageData;
      try {
        imageData = context.getImageData(0, 0, width, height);
      } catch (_) {
        throw new Error("防误审无法读取画布像素（可能受跨域限制）");
      }
      if (flipVertical && typeof context.scale !== "function") {
        flipRgbaVertical(imageData.data, width, height);
      }
      if (applyColor) {
        transformRgbaPixels(imageData.data, colorMode);
      }
      context.putImageData(imageData, 0, 0);
    }

    const preferredMime = String(options.outputMimeType || "image/png").toLowerCase();
    const mimeType = (preferredMime.includes("jpeg") || preferredMime.includes("jpg")) && options.preserveJpeg === true
      ? "image/jpeg"
      : "image/png";
    let dataUrl = "";
    try {
      dataUrl = mimeType === "image/jpeg" ? canvas.toDataURL("image/jpeg", 0.95) : canvas.toDataURL("image/png");
    } catch (_) {
      throw new Error("防误审导出处理后图像失败");
    }
    const parsed = parseDataUrl(dataUrl);
    if (!parsed || !parsed.base64) throw new Error("防误审生成的图像数据无效");
    return {
      dataUrl,
      base64: parsed.base64,
      mimeType: parsed.mimeType,
      width,
      height,
      bytes: estimateBase64Bytes(parsed.base64),
      changed: true
    };
  }

  async function transformImageAssetValue(value, options = {}) {
    if (Array.isArray(value)) {
      let changedAny = false;
      const nextList = [];
      for (const item of value) {
        if (!hasSingleImageValue(item)) {
          nextList.push(item);
          continue;
        }
        const transformed = await transformImageAssetValue(item, options);
        if (transformed.changed) changedAny = true;
        nextList.push(transformed.value);
      }
      return { value: nextList, changed: changedAny };
    }

    if (!hasSingleImageValue(value)) return { value, changed: false };
    const source = getImageSource(value);
    if (!source.src) return { value, changed: false };
    const isRemoteHttp = /^https?:\/\//i.test(source.src);
    let resolvedSrc = source.src;
    if (isRemoteHttp && typeof options.resolveRemoteImageSrc === "function") {
      resolvedSrc = await options.resolveRemoteImageSrc(source.src, source.mimeType);
    }
    const transformed = await transformImageSrc(resolvedSrc, {
      applyColor: options.applyColor !== false,
      flipVertical: options.flipVertical === true,
      colorMode: options.colorMode,
      outputMimeType: source.mimeType,
      preserveJpeg: options.applyColor !== false && options.isMask !== true
    });
    if (!transformed.changed) return { value, changed: false };
    if (typeof value === "string") {
      return { value: transformed.dataUrl, changed: true };
    }
    const nextValue = {
      ...value,
      dataUrl: transformed.dataUrl,
      base64: transformed.base64,
      mimeType: transformed.mimeType,
      url: "",
      width: transformed.width || value.width,
      height: transformed.height || value.height,
      bytes: transformed.bytes
    };
    if ("uploadDataUrl" in value) nextValue.uploadDataUrl = transformed.dataUrl;
    if ("uploadBase64" in value) nextValue.uploadBase64 = transformed.base64;
    if ("uploadMimeType" in value) nextValue.uploadMimeType = transformed.mimeType;
    return { value: nextValue, changed: true };
  }

  function collectStandardImageInputs(payload) {
    const inputs = payload && payload.inputs && typeof payload.inputs === "object" ? payload.inputs : {};
    const schemaInputs = Array.isArray(payload && payload.app && payload.app.inputs)
      ? payload.app.inputs.filter(isImageInput)
      : [];
    const byKey = new Map();
    schemaInputs.forEach((input) => {
      const key = String(input && input.key || "").trim();
      if (key && !byKey.has(key)) byKey.set(key, input);
    });
    Object.keys(inputs).forEach((key) => {
      if (!byKey.has(key) && hasImageValue(inputs[key])) {
        byKey.set(key, { key, label: key, name: key, type: "image" });
      }
    });
    return Array.from(byKey.values());
  }

  async function prepareRunPayload(payload, sourceDocument, options = {}) {
    const config = normalizeConfig(options.settings || (payload && payload.settings));
    const enabled = options.enabled === true || config.enabled === true;
    if (!enabled) return { payload, sourceDocument, applied: false, reason: "disabled" };

    const transformAsset = typeof options.transformAsset === "function"
      ? options.transformAsset
      : transformImageAssetValue;
    const isComfyTask = String(payload && payload.provider || "").trim().toLowerCase() === "comfyui";
    const transformedInputKeys = [];
    let nextPayload = { ...payload };

    if (isComfyTask) {
      const maskKeySet = new Set(
        (Array.isArray(payload.imageTargets) ? payload.imageTargets : [])
          .filter((target) => target && target.isMask)
          .map((target) => `${target.nodeId}.${target.widgetName}`)
      );
      const nextBoundImages = payload.boundImages && typeof payload.boundImages === "object"
        ? { ...payload.boundImages }
        : {};
      for (const key of Object.keys(nextBoundImages)) {
        const asset = nextBoundImages[key];
        if (!hasSingleImageValue(asset)) continue;
        const isMask = maskKeySet.has(key) || isControlOrMaskInput({ key });
        const applyColor = !isMask;
        const flipVertical = config.flipVertical;
        if (!applyColor && !flipVertical) continue;
        const result = await transformAsset(asset, {
          applyColor,
          flipVertical,
          colorMode: config.colorMode,
          isMask,
          key,
          resolveRemoteImageSrc: options.resolveRemoteImageSrc
        });
        if (result && result.changed) {
          nextBoundImages[key] = result.value;
          transformedInputKeys.push(key);
        }
      }
      nextPayload.boundImages = nextBoundImages;

      if (hasSingleImageValue(payload.fallbackImage)) {
        const result = await transformAsset(payload.fallbackImage, {
          applyColor: true,
          flipVertical: config.flipVertical,
          colorMode: config.colorMode,
          isMask: false,
          key: "fallbackImage",
          resolveRemoteImageSrc: options.resolveRemoteImageSrc
        });
        if (result && result.changed) {
          nextPayload.fallbackImage = result.value;
          transformedInputKeys.push("fallbackImage");
        }
      }

      if (config.flipVertical && hasSingleImageValue(payload.fallbackMask)) {
        const result = await transformAsset(payload.fallbackMask, {
          applyColor: false,
          flipVertical: true,
          colorMode: config.colorMode,
          isMask: true,
          key: "fallbackMask",
          resolveRemoteImageSrc: options.resolveRemoteImageSrc
        });
        if (result && result.changed) {
          nextPayload.fallbackMask = result.value;
          transformedInputKeys.push("fallbackMask");
        }
      }
    } else {
      const nextInputs = { ...(payload && payload.inputs || {}) };
      const imageInputs = collectStandardImageInputs(payload);
      for (const input of imageInputs) {
        const key = String(input && input.key || "").trim();
        if (!key || !hasImageValue(nextInputs[key])) continue;
        const isMaskOrControl = isControlOrMaskInput(input);
        const applyColor = !isMaskOrControl;
        const flipVertical = config.flipVertical;
        if (!applyColor && !flipVertical) continue;
        const result = await transformAsset(nextInputs[key], {
          applyColor,
          flipVertical,
          colorMode: config.colorMode,
          isMask: isMaskOrControl,
          input,
          key,
          resolveRemoteImageSrc: options.resolveRemoteImageSrc
        });
        if (result && result.changed) {
          nextInputs[key] = result.value;
          transformedInputKeys.push(key);
        }
      }
      nextPayload.inputs = nextInputs;
    }

    if (transformedInputKeys.length === 0) {
      return { payload, sourceDocument, applied: false, reason: "no-image-inputs" };
    }

    const metadata = {
      enabled: true,
      colorMode: config.colorMode,
      flipVertical: config.flipVertical,
      transformedInputKeys
    };
    nextPayload = { ...nextPayload, antiModeration: metadata };
    const nextSourceDocument = sourceDocument && typeof sourceDocument === "object"
      ? { ...sourceDocument, antiModeration: metadata }
      : { antiModeration: metadata };

    return {
      payload: nextPayload,
      sourceDocument: nextSourceDocument,
      metadata,
      applied: true,
      reason: "applied"
    };
  }

  async function restoreImageSrc(src, metadata = {}) {
    if (!metadata || metadata.enabled !== true) {
      return { dataUrl: String(src || "").trim(), changed: false };
    }
    return transformImageSrc(src, {
      applyColor: true,
      flipVertical: metadata.flipVertical === true,
      colorMode: normalizeColorMode(metadata.colorMode),
      outputMimeType: "image/png",
      preserveJpeg: false
    });
  }

  modules.antiModeration = {
    COLOR_MODES,
    DEFAULT_COLOR_MODE,
    normalizeColorMode,
    normalizeConfig,
    getColorModeLabel,
    getColorModeShortBadge,
    isControlOrMaskInput,
    isOrangeOrCyanHue,
    transformRgbaPixels,
    flipRgbaVertical,
    transformImageSrc,
    transformImageAssetValue,
    prepareRunPayload,
    restoreImageSrc
  };
})(window);
