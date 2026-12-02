(function initSelectionMaskModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const DEFAULT_CONTEXT_EXPANSION = 128;
  const DEFAULT_MASK_EXPANSION = 4;
  const DEFAULT_FEATHER = 36;
  const FEATHER_BLUR_PASSES = 3;
  const FEATHER_CONTEXT_SAFETY_PIXELS = 2;
  const FEATHER_ALPHA_CURVE = Uint8ClampedArray.from({ length: 256 }, (_, value) => {
    const normalized = value / 255;
    const flattened = 0.5 + Math.asin(normalized * 2 - 1) / Math.PI;
    return Math.round(flattened * 255);
  });

  function numberOrDefault(value, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function cloneBounds(bounds) {
    if (!bounds || typeof bounds !== "object") return null;
    const values = ["left", "top", "right", "bottom"].map((key) => Number(bounds[key]));
    if (!values.every(Number.isFinite) || values[2] <= values[0] || values[3] <= values[1]) return null;
    return { left: values[0], top: values[1], right: values[2], bottom: values[3] };
  }

  function isIrregularSelectionEnabled() {
    return Boolean(
      modules.state &&
      modules.state.state &&
      modules.state.state.settings &&
      modules.state.state.settings.irregularSelectionEnabled === true
    );
  }

  function getConfiguredFeather() {
    return Math.max(0, Math.min(128, Math.floor(numberOrDefault(
      modules.state && modules.state.state && modules.state.state.settings && modules.state.state.settings.generativeFillFeather,
      DEFAULT_FEATHER
    ))));
  }

  function getConfiguredContextExpansion() {
    return Math.max(0, Math.min(2048, Math.floor(numberOrDefault(
      modules.state && modules.state.state && modules.state.state.settings && modules.state.state.settings.generativeFillContextExpansion,
      DEFAULT_CONTEXT_EXPANSION
    ))));
  }

  function getConfiguredMaskExpansion() {
    return Math.max(0, Math.min(128, Math.floor(numberOrDefault(
      modules.state && modules.state.state && modules.state.state.settings && modules.state.state.settings.generativeFillMaskExpansion,
      DEFAULT_MASK_EXPANSION
    ))));
  }

  function getCaptureContextPadding(contextExpansion, maskExpansion, feather) {
    const requestedPadding = Math.max(0, Number(contextExpansion) || 0);
    const safeFeather = Math.max(0, Number(feather) || 0);
    const maskSafetyPadding = Math.max(0, Number(maskExpansion) || 0) +
      (safeFeather > 0 ? Math.ceil(safeFeather) + FEATHER_CONTEXT_SAFETY_PIXELS : 0);
    return Math.max(requestedPadding, maskSafetyPadding);
  }

  function parseDataUrl(dataUrl) {
    const match = String(dataUrl || "").match(/^data:([^;,]+)?;base64,(.+)$/i);
    return match
      ? { mimeType: String(match[1] || "image/png"), base64: String(match[2] || "") }
      : { mimeType: "image/png", base64: "" };
  }

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("选区蒙版无法读取"));
      image.src = dataUrl;
    });
  }

  function dilateAlphaMask(source, width, height, radius) {
    const safeRadius = Math.max(0, Math.min(Math.max(width, height), Math.round(Number(radius) || 0)));
    if (!safeRadius) return source;

    const horizontal = new Uint8ClampedArray(source.length);
    const output = new Uint8ClampedArray(source.length);
    const deque = new Int32Array(Math.max(width, height));

    for (let y = 0; y < height; y += 1) {
      const rowOffset = y * width;
      let head = 0;
      let tail = 0;
      let addIndex = 0;
      for (let x = 0; x < width; x += 1) {
        const addUntil = Math.min(width - 1, x + safeRadius);
        while (addIndex <= addUntil) {
          const value = source[rowOffset + addIndex];
          while (tail > head && source[rowOffset + deque[tail - 1]] <= value) tail -= 1;
          deque[tail] = addIndex;
          tail += 1;
          addIndex += 1;
        }
        const keepFrom = x - safeRadius;
        while (tail > head && deque[head] < keepFrom) head += 1;
        horizontal[rowOffset + x] = source[rowOffset + deque[head]];
      }
    }

    for (let x = 0; x < width; x += 1) {
      let head = 0;
      let tail = 0;
      let addIndex = 0;
      for (let y = 0; y < height; y += 1) {
        const addUntil = Math.min(height - 1, y + safeRadius);
        while (addIndex <= addUntil) {
          const value = horizontal[addIndex * width + x];
          while (tail > head && horizontal[deque[tail - 1] * width + x] <= value) tail -= 1;
          deque[tail] = addIndex;
          tail += 1;
          addIndex += 1;
        }
        const keepFrom = y - safeRadius;
        while (tail > head && deque[head] < keepFrom) head += 1;
        output[y * width + x] = horizontal[deque[head] * width + x];
      }
    }

    return output;
  }

  function boxBlurAlphaMask(source, width, height, radius) {
    const safeRadius = Math.max(0, Math.min(Math.max(width, height), Math.round(Number(radius) || 0)));
    if (!safeRadius) return new Uint8ClampedArray(source);

    const horizontal = new Uint8ClampedArray(source.length);
    const output = new Uint8ClampedArray(source.length);
    const windowSize = safeRadius * 2 + 1;

    for (let y = 0; y < height; y += 1) {
      const rowOffset = y * width;
      let sum = 0;
      for (let x = 0; x <= safeRadius && x < width; x += 1) sum += source[rowOffset + x];
      for (let x = 0; x < width; x += 1) {
        horizontal[rowOffset + x] = Math.round(sum / windowSize);
        const removeIndex = x - safeRadius;
        const addIndex = x + safeRadius + 1;
        if (removeIndex >= 0) sum -= source[rowOffset + removeIndex];
        if (addIndex < width) sum += source[rowOffset + addIndex];
      }
    }

    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let y = 0; y <= safeRadius && y < height; y += 1) sum += horizontal[y * width + x];
      for (let y = 0; y < height; y += 1) {
        output[y * width + x] = Math.round(sum / windowSize);
        const removeIndex = y - safeRadius;
        const addIndex = y + safeRadius + 1;
        if (removeIndex >= 0) sum -= horizontal[removeIndex * width + x];
        if (addIndex < height) sum += horizontal[addIndex * width + x];
      }
    }

    return output;
  }

  function buildFeatheredAlpha(source, width, height, radius) {
    const safeRadius = Math.max(0, Number(radius) || 0);
    if (!safeRadius) return new Uint8ClampedArray(source);
    const passRadius = Math.max(1, Math.ceil(safeRadius / FEATHER_BLUR_PASSES));
    let blurred = new Uint8ClampedArray(source);
    for (let pass = 0; pass < FEATHER_BLUR_PASSES; pass += 1) {
      blurred = boxBlurAlphaMask(blurred, width, height, passRadius);
    }
    return blurred;
  }

  function buildOutwardFeatherAlpha(source, width, height, radius) {
    const safeRadius = Math.max(0, Number(radius) || 0);
    if (!safeRadius) return new Uint8ClampedArray(source);

    // Center the blur outside the protected edge, then flatten its S-curve into a broader transition.
    const preExpansion = Math.max(1, Math.ceil(safeRadius / 2));
    const expanded = dilateAlphaMask(source, width, height, preExpansion);
    const blurred = buildFeatheredAlpha(expanded, width, height, preExpansion);
    const output = new Uint8ClampedArray(source.length);
    for (let index = 0; index < output.length; index += 1) {
      output[index] = Math.max(source[index], FEATHER_ALPHA_CURVE[blurred[index]]);
    }
    return output;
  }

  async function buildMaskVariants(selection) {
    const rawMask = selection && selection.maskAsset && selection.maskAsset.dataUrl ? selection.maskAsset : null;
    if (!rawMask || !rawMask.dataUrl) {
      throw new Error("Photoshop 未返回不规则选区蒙版，已停止捕获以避免使用矩形选区");
    }

    const width = Math.max(1, Number((selection.asset && selection.asset.uploadWidth) || rawMask.width || 1));
    const height = Math.max(1, Number((selection.asset && selection.asset.uploadHeight) || rawMask.height || 1));
    const image = await loadImage(rawMask.dataUrl);
    const sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = width;
    sourceCanvas.height = height;
    const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
    if (!sourceContext) return { placementMask: rawMask, shape: rawMask.shape || "unknown" };
    const maskSourceBounds = cloneBounds(rawMask.sourceBounds);
    const contextBounds = cloneBounds(selection.contextBounds);
    if (maskSourceBounds && contextBounds) {
      const contextWidth = Math.max(1, contextBounds.right - contextBounds.left);
      const contextHeight = Math.max(1, contextBounds.bottom - contextBounds.top);
      const scaleX = width / contextWidth;
      const scaleY = height / contextHeight;
      sourceContext.drawImage(
        image,
        (maskSourceBounds.left - contextBounds.left) * scaleX,
        (maskSourceBounds.top - contextBounds.top) * scaleY,
        Math.max(1, (maskSourceBounds.right - maskSourceBounds.left) * scaleX),
        Math.max(1, (maskSourceBounds.bottom - maskSourceBounds.top) * scaleY)
      );
    } else {
      sourceContext.drawImage(image, 0, 0, width, height);
    }
    const sourceData = sourceContext.getImageData(0, 0, width, height);

    const alphaMask = new Uint8ClampedArray(width * height);
    for (let index = 0; index < sourceData.data.length; index += 4) {
      const luminance = Math.max(sourceData.data[index], sourceData.data[index + 1], sourceData.data[index + 2]);
      alphaMask[index / 4] = Math.min(luminance, sourceData.data[index + 3]);
    }

    const scale = contextBounds
      ? Math.min(
          width / Math.max(1, contextBounds.right - contextBounds.left),
          height / Math.max(1, contextBounds.bottom - contextBounds.top)
        )
      : 1;
    const expansion = Math.max(0, numberOrDefault(selection && selection.maskExpansion, getConfiguredMaskExpansion())) * scale;
    const feather = Math.max(0, numberOrDefault(selection && selection.feather, getConfiguredFeather())) * scale;
    const expandedAlpha = dilateAlphaMask(alphaMask, width, height, expansion);
    const featheredAlpha = buildOutwardFeatherAlpha(expandedAlpha, width, height, feather);

    const placementCanvas = document.createElement("canvas");
    placementCanvas.width = width;
    placementCanvas.height = height;
    const placementContext = placementCanvas.getContext("2d");
    const placementData = placementContext.createImageData(width, height);
    for (let index = 0; index < featheredAlpha.length; index += 1) {
      const dataIndex = index * 4;
      const alpha = featheredAlpha[index];
      placementData.data[dataIndex] = 255;
      placementData.data[dataIndex + 1] = 255;
      placementData.data[dataIndex + 2] = 255;
      placementData.data[dataIndex + 3] = alpha;
    }
    placementContext.putImageData(placementData, 0, 0);
    const placementDataUrl = placementCanvas.toDataURL("image/png");
    const placementParsed = parseDataUrl(placementDataUrl);
    return {
      shape: rawMask.shape || "unknown",
      placementMask: { dataUrl: placementDataUrl, ...placementParsed, width, height, shape: rawMask.shape || "unknown" }
    };
  }

  async function buildMaskedPreview(asset, placementMask) {
    const baseSrc = String((asset && (asset.dataUrl || asset.uploadDataUrl)) || "").trim();
    const maskSrc = String((placementMask && placementMask.dataUrl) || "").trim();
    if (!baseSrc || !maskSrc || typeof document === "undefined") return "";

    const [baseImage, maskImage] = await Promise.all([loadImage(baseSrc), loadImage(maskSrc)]);
    const width = Math.max(
      1,
      Number((asset && (asset.width || asset.uploadWidth)) || baseImage.naturalWidth || baseImage.width || 1)
    );
    const height = Math.max(
      1,
      Number((asset && (asset.height || asset.uploadHeight)) || baseImage.naturalHeight || baseImage.height || 1)
    );

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return "";
    context.drawImage(baseImage, 0, 0, width, height);

    const overlay = document.createElement("canvas");
    overlay.width = width;
    overlay.height = height;
    const overlayContext = overlay.getContext("2d");
    if (overlayContext) {
      overlayContext.fillStyle = "rgba(0, 0, 0, 0.65)";
      overlayContext.fillRect(0, 0, width, height);
      overlayContext.globalCompositeOperation = "destination-out";
      overlayContext.drawImage(maskImage, 0, 0, width, height);
      context.drawImage(overlay, 0, 0, width, height);
    }

    return canvas.toDataURL("image/jpeg", 0.85);
  }

  async function deleteSelectionSnapshot(documentId, channelName) {
    const normalizedChannel = String(channelName || "").trim();
    const numericDocumentId = Number(documentId) || 0;
    if (!normalizedChannel || !(numericDocumentId > 0)) return false;
    if (!modules.runtime || !modules.runtime.isPluginRuntime || !modules.runtime.isPluginRuntime()) return false;
    try {
      await modules.runtime.callHost(
        "photoshop.deleteSelectionSnapshot",
        [{ documentId: numericDocumentId, selectionSnapshotChannelName: normalizedChannel }],
        { timeoutMs: 15000 }
      );
      return true;
    } catch (_) {
      return false;
    }
  }

  async function captureIrregularAsset(baseSettings = {}) {
    if (!modules.runtime || !modules.runtime.isPluginRuntime || !modules.runtime.isPluginRuntime()) {
      throw new Error("浏览器预览模式下无法捕获 Photoshop 选区");
    }

    let expectedDocumentId = Number(baseSettings && baseSettings.expectedDocumentId) || 0;
    let expectedSelectionBounds = cloneBounds(baseSettings && baseSettings.expectedSelectionBounds);
    if (!(expectedDocumentId > 0) || !expectedSelectionBounds) {
      const docInfo = modules.workspace && typeof modules.workspace.refreshPhotoshopDocumentStatus === "function"
        ? await modules.workspace.refreshPhotoshopDocumentStatus({ quiet: true })
        : null;
      expectedDocumentId = Number(docInfo && docInfo.documentId) || expectedDocumentId;
      expectedSelectionBounds = cloneBounds(docInfo && docInfo.selectionBounds) || expectedSelectionBounds;
      if (!docInfo || !docInfo.hasActiveDocument) throw new Error("请先打开 Photoshop 文档");
      if (!expectedSelectionBounds) throw new Error("请先在 Photoshop 中建立选区");
    }

    const contextExpansion = getConfiguredContextExpansion();
    const maskExpansion = getConfiguredMaskExpansion();
    const feather = getConfiguredFeather();
    const selectionPadding = getCaptureContextPadding(contextExpansion, maskExpansion, feather);

    const captured = await modules.runtime.callHost(
      "photoshop.captureDocumentPreview",
      [{
        ...baseSettings,
        selectionPadding,
        captureSelectionMask: true,
        generativeFillCapture: true,
        expectedDocumentId,
        expectedSelectionBounds
      }],
      { timeoutMs: 120000 }
    );

    const snapshotDocumentId = Number((captured && captured.documentId) || expectedDocumentId) || 0;
    const snapshotChannelName = String((captured && captured.selectionSnapshotChannelName) || "").trim();
    let snapshotCleaned = false;
    const cleanupSnapshot = async () => {
      if (snapshotCleaned) return;
      snapshotCleaned = true;
      await deleteSelectionSnapshot(snapshotDocumentId, snapshotChannelName);
    };

    try {
      if (!captured || !captured.uploadDataUrl) {
        throw new Error("Photoshop 未返回可上传的上下文图像");
      }
      if (!captured.selectionMaskDataUrl) {
        const maskError = String(captured.selectionMaskError || "").trim();
        throw new Error(
          maskError
            ? `Photoshop 未能读取不规则选区蒙版：${maskError}`
            : "Photoshop 未能读取不规则选区蒙版，请重新建立选区后再试"
        );
      }

      const selectionBounds = cloneBounds(captured.selectionBounds) || expectedSelectionBounds;
      const contextBounds = cloneBounds(captured.contextBounds) || selectionBounds;
      const selection = {
        documentId: snapshotDocumentId,
        selectionBounds,
        contextBounds,
        selectionPadding,
        maskExpansion,
        feather,
        asset: captured,
        maskAsset: {
          dataUrl: captured.selectionMaskDataUrl,
          ...parseDataUrl(captured.selectionMaskDataUrl),
          width: Number(captured.selectionMaskWidth) || Number(captured.uploadWidth) || null,
          height: Number(captured.selectionMaskHeight) || Number(captured.uploadHeight) || null,
          sourceBounds: cloneBounds(captured.selectionMaskBounds),
          shape: String(captured.selectionMaskShape || "selection-channel")
        }
      };

      const maskVariants = await buildMaskVariants(selection);
      await cleanupSnapshot();

      const maskedPreviewDataUrl = await buildMaskedPreview(captured, maskVariants.placementMask);
      return {
        ...captured,
        selectionSnapshotChannelName: "",
        selectionMask: {
          selectionBounds,
          contextBounds,
          selectionPadding,
          maskExpansion,
          feather,
          maskShape: maskVariants.shape,
          placementMaskDataUrl: maskVariants.placementMask ? maskVariants.placementMask.dataUrl : "",
          maskedPreviewDataUrl
        }
      };
    } catch (error) {
      await cleanupSnapshot();
      throw error;
    }
  }

  function toGenerativeFillMeta(asset) {
    const mask = asset && asset.selectionMask && typeof asset.selectionMask === "object"
      ? asset.selectionMask
      : null;
    if (!mask) return null;
    const placementMaskDataUrl = String(mask.placementMaskDataUrl || "").trim();
    if (!placementMaskDataUrl) return null;

    const selectionBounds = cloneBounds(mask.selectionBounds) || cloneBounds(asset && asset.selectionBounds);
    const contextBounds = cloneBounds(mask.contextBounds) || selectionBounds;
    return {
      selectionBounds,
      contextBounds,
      selectionPadding: Math.max(0, numberOrDefault(mask.selectionPadding, 0)),
      maskExpansion: Math.max(0, numberOrDefault(mask.maskExpansion, 0)),
      feather: Math.max(0, numberOrDefault(mask.feather, 0)),
      maskShape: String(mask.maskShape || "unknown"),
      placementMaskDataUrl,
      useCurrentSelectionMask: true
    };
  }

  modules.selectionMask = {
    DEFAULT_CONTEXT_EXPANSION,
    DEFAULT_MASK_EXPANSION,
    DEFAULT_FEATHER,
    isIrregularSelectionEnabled,
    getConfiguredFeather,
    getConfiguredContextExpansion,
    getConfiguredMaskExpansion,
    getCaptureContextPadding,
    dilateAlphaMask,
    boxBlurAlphaMask,
    buildFeatheredAlpha,
    buildOutwardFeatherAlpha,
    buildMaskVariants,
    buildMaskedPreview,
    captureIrregularAsset,
    toGenerativeFillMeta
  };
})(window);
