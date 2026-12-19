import { withHistory } from "./commands.js";
import { applyGlobalAndLocalWarp } from "../../shared/blend-match-warp.js";
import { activateDocument, getDocumentInfo } from "./document.js";
import { ensureDeps } from "./deps.js";
import { pickLocaleText, t } from "../../shared/i18n.js";
import { getNowMs, formatMs, createTimingRecorder, parseLayerBounds, getActiveLayer, getLayerName, getLayerId,
  isUnsupportedBitsPerChannel, buildUnsupportedBitsError, getBlendMatchConfig, clampBoundsToDocument,
  buildBlendMatchSampleHash, cloneJsonValue, copyRgba, getAlphaStats, formatFixed, formatRatioPercent } from "./blend-match-common.js";
import { getBlendMatchAnalysisConfigKey, getGeometryKey, buildBlendMatchPreviewCacheKey, cloneAlignmentResult,
  cloneSampleForPreviewCache, storeBlendMatchPreviewCache, getBlendMatchPreviewCache,
  validateBlendMatchPlanForRequest, resolveBlendMatchCachedPlan } from "./blend-match-cache.js";
import { encodeRgbaPng, isFullDocumentBounds, referenceFromCapture, captureCompositeSample,
  captureCompositeRawSample, captureIsolatedSourceSampleV2, serializeSampleForWebview } from "./blend-match-samples.js";
import { summarizeColorPlan, getPlanColorPlan, reusableGeometry, buildCpuBlendMatchPlanFromSamples,
  getPlanAlignment, getPlanCorrections, ensurePlanColorStats, resolveBlendMatchColorPlan,
  buildTrustedGpuBlendMatchPlanFromSamples } from "./blend-match-plan.js";
import { buildStatsFromRgbaSafe, buildCorrections, applyInternalColorCorrectionsToRgba,
  buildInternalColorProfile } from "./blend-match-color.js";
import { setLayerVisible, selectLayerById, duplicateActiveLayer, placeAlignedPngResult,
  selectCompositeChannelBestEffort, applyFeatherBestEffort } from "./blend-match-layers.js";
export { getBlendMatchConfig } from "./blend-match-common.js";
export { readFaceAssetChunk, encodeRgbaPng, mapSampleRgba, readSampleRegion } from "./blend-match-samples.js";
export { buildConservativeCpuFallbackAlignment, buildCpuBlendMatchPlanFromSamples,
  buildTrustedGpuBlendMatchPlanFromSamples } from "./blend-match-plan.js";

export { applyGlobalAndLocalWarp };

async function createInternalBlendMatchResult({
  app,
  action,
  imaging,
  document,
  storage,
  sourceLayerId,
  sourceBounds,
  resultLayerName,
  alignment,
  alignmentSample,
  config,
  corrections,
  colorPlan: plannedColorPlan = null,
  colorProfile: plannedColorProfile = null,
  referenceSample,
  fullDocumentTarget,
  logs,
  timing
}) {
  const outputLongEdge = Math.max(
    Math.max(1, Math.ceil(Number(sourceBounds.right) - Number(sourceBounds.left))),
    Math.max(1, Math.ceil(Number(sourceBounds.bottom) - Number(sourceBounds.top)))
  );
  const sourceSample = await captureIsolatedSourceSampleV2(imaging, app, action, document, sourceLayerId, sourceBounds, outputLongEdge);
  if (timing) timing.mark("隔离输出采样", { width: sourceSample.width, height: sourceSample.height });
  logs.push(`[对齐与校色] 内部处理：预览 ${alignmentSample.width}x${alignmentSample.height}，输出 ${sourceSample.width}x${sourceSample.height}，source ${sourceSample.sourceComponents || 0}${sourceSample.sourcePixelFormat ? `/${sourceSample.sourcePixelFormat}` : ""}->RGBA。`);
  const alpha = getAlphaStats(sourceSample.data);
  const forceOpaque = fullDocumentTarget && alpha.opaqueRatio > 0.995 && alpha.transparentRatio < 0.001;
  let effectiveCorrections = corrections;
  let colorProfile = plannedColorProfile;
  if (plannedColorPlan && typeof plannedColorPlan === "object") {
    if (plannedColorPlan.corrections) effectiveCorrections = cloneJsonValue(plannedColorPlan.corrections);
    if (plannedColorPlan.profile) colorProfile = cloneJsonValue(plannedColorPlan.profile);
  }
  const hasPlannedColorPlan = Boolean(plannedColorPlan && typeof plannedColorPlan === "object");
  const plannedLegacyFallback = hasPlannedColorPlan && plannedColorPlan.method === "legacy-corrections";
  if (!colorProfile && hasPlannedColorPlan && plannedColorPlan.method === "internal-color-profile") {
    logs.push("[对齐与校色] ColorPlan 标记为 internal profile 但缺少 profile，执行前重建颜色画像。");
  }
  if (!colorProfile && !plannedLegacyFallback) {
    colorProfile = buildInternalColorProfile(alignmentSample, referenceSample, config, alignment);
  }
  const colorPlanReused = Boolean(hasPlannedColorPlan && (plannedLegacyFallback || plannedColorPlan.profile && colorProfile));
  if (timing) {
    timing.mark(colorPlanReused ? "执行复用 ColorPlan" : "执行颜色画像", colorProfile ? { weight: Math.round(colorProfile.subjectWeight || 0) } : { method: plannedLegacyFallback ? "legacy-corrections" : "profile-missing" });
  }
  const warped = applyGlobalAndLocalWarp(sourceSample, alignment, alignmentSample || sourceSample) || {
    width: sourceSample.width,
    height: sourceSample.height,
    data: copyRgba(sourceSample.data),
    globalApplied: false,
    localApplied: false,
    validTiles: 0,
    totalTiles: 0,
    maxDistance: 0
  };
  if (timing) timing.mark(warped.globalApplied || warped.localApplied || alignment?.faces?.length ? "原尺寸变形" : "跳过变形");
  const corrected = applyInternalColorCorrectionsToRgba(warped, config, effectiveCorrections, { forceOpaque, colorProfile });
  if (timing) timing.mark("原尺寸校色");
  const pngBuffer = await encodeRgbaPng(corrected.width, corrected.height, corrected.data);
  if (!pngBuffer) throw new Error("内部融合 PNG 编码失败。");
  if (timing) timing.mark("PNG 编码", { bytes: pngBuffer.byteLength || 0 });
  await activateDocument(app, action, Number(document.id));
  const placed = await placeAlignedPngResult(app, action, storage, pngBuffer, sourceBounds, resultLayerName);
  if (timing) timing.mark("置入结果层");
  logs.push(`[对齐与校色] 内部融合：对齐 ${warped.globalApplied ? "全局" : "无全局"}/${warped.localApplied ? `局部 ${warped.validTiles || 0}/${warped.totalTiles || 0}` : "无局部"}，颜色 ${corrected.color.method}${colorProfile ? `，主体权重 ${Math.round(colorProfile.subjectWeight || 0)}` : ""}，亮度 ${corrected.color.brightness >= 0 ? "+" : ""}${corrected.color.brightness}，对比 ${corrected.color.contrast >= 0 ? "+" : ""}${corrected.color.contrast}%，饱和 ${corrected.color.saturation >= 0 ? "+" : ""}${corrected.color.saturation}%。`);
  return {
    layer: placed.layer,
    layerId: placed.layerId,
    width: corrected.width,
    height: corrected.height,
    color: corrected.color,
    colorPlan: summarizeColorPlan(plannedColorPlan) || null,
    alignment: {
      globalApplied: Boolean(warped.globalApplied),
      localApplied: Boolean(warped.localApplied),
      validTiles: Number(warped.validTiles) || 0,
      totalTiles: Number(warped.totalTiles) || 0,
      maxDistance: Number(warped.maxDistance) || 0,
      localStrength: Number(warped.localStrength) || 0
    },
    forceOpaque
  };
}

export async function blendMatchActiveLayer(payload = {}, context) {
  const { photoshop, app } = context;
  const core = photoshop.core;
  const action = photoshop.action;
  const imaging = photoshop.imaging;
  if (!imaging || typeof imaging.getPixels !== "function") {
    throw new Error("Photoshop imaging API 不可用，无法分析对齐与校色。");
  }

  const colorCorrectionOnly = payload.colorCorrectionOnly === true;
  const operationLabel = colorCorrectionOnly
    ? t("host.layers.blendMatchOpColorOnly", undefined, pickLocaleText("创成式填充校色", "Color Match"))
    : t("host.layers.blendMatchOpAlignColor", undefined, pickLocaleText("对齐与校色", "Align & Match"));
  const config = getBlendMatchConfig(payload);

  return core.executeAsModal(async execution => {
    const document = payload.documentId
      ? await activateDocument(app, action, Number(payload.documentId))
      : context.document;
    return withHistory(execution, document.id, `像素起子 ${operationLabel}`, async () => {
      const logs = [];
      const timing = createTimingRecorder();
      const docInfo = getDocumentInfo(document);
      if (isUnsupportedBitsPerChannel(docInfo)) {
        throw buildUnsupportedBitsError(docInfo);
      }
      if (payload.expectedDocumentId && Number(payload.expectedDocumentId) !== Number(document.id)) {
        throw new Error(pickLocaleText("当前文档已切换，请刷新预览。", "Document changed. Refresh the preview."));
      }
      const requestedLayerId = Number(payload.layerId || payload.targetLayerId) || 0;
      if (requestedLayerId > 0) {
        await selectLayerById(action, requestedLayerId);
      }
      const sourceLayer = getActiveLayer(app);
      const sourceLayerId = getLayerId(sourceLayer);
      if (requestedLayerId && sourceLayerId !== requestedLayerId) throw Error("本次返图图层已不可用。");
      if (!(sourceLayerId > 0)) throw new Error("请先选中一张 AI 返图图层。");
      if (payload.expectedLayerId && Number(payload.expectedLayerId) !== sourceLayerId) {
        throw new Error(pickLocaleText("当前图层已切换，请刷新预览。", "Layer changed. Refresh the preview."));
      }

      const sourceLayerName = getLayerName(sourceLayer);
      const sourceBounds = clampBoundsToDocument(parseLayerBounds(sourceLayer && sourceLayer.bounds), docInfo);
      const previewCacheKey = buildBlendMatchPreviewCacheKey(document.id, sourceLayerId, sourceBounds, config, docInfo);
      const fullDocumentTarget = isFullDocumentBounds(sourceBounds, docInfo);
      const resultLayerName = t(
        "host.layers.blendMatchResult",
        { op: operationLabel, source: sourceLayerName },
        pickLocaleText("像素起子 {op} - {source}", "PixelRunner {op} - {source}", { op: operationLabel, source: sourceLayerName })
      ).slice(0, 240);
      logs.push(`[${operationLabel}] 开始分析图层：${sourceLayerName}。`);
      logs.push(`[${operationLabel}] 区域 ${sourceBounds.left},${sourceBounds.top} - ${sourceBounds.right},${sourceBounds.bottom}；${colorCorrectionOnly ? "仅执行明度与色彩校正，不执行像素对齐。" : "内部颜色匹配与像素级精确对齐。"}`);

      let sourceWasVisible = true;
      try {
        sourceWasVisible = sourceLayer.visible !== false;
      } catch (_) {}

      let sourceSample = null;
      let referenceSample = null;
      let restoredVisibility = false;
      let activePlan = null;
      let cachedPlanUsed = false;
      let previewSampleCacheUsed = false;
      let cachedPlanValidation = { ok: false, reason: "not-requested" };
      const requestedPreviewCacheKey = String(payload.previewCacheKey || "");
      const requestedPlanId = String(payload.planId || payload.blendMatchPlanId || "");
      const resolvedPlan = resolveBlendMatchCachedPlan({
        planId: requestedPlanId,
        previewCacheKey: requestedPreviewCacheKey,
        expectedPreviewCacheKey: previewCacheKey,
        sampleHash: String(payload.sampleHash || ""),
        documentId: document.id,
        layerId: sourceLayerId,
        bounds: sourceBounds,
        config
      });
      const previewCache = resolvedPlan.validation.ok ? resolvedPlan.entry : null;
      const staleIdentityOrSample = new Set([
        "document-mismatch",
        "layer-mismatch",
        "bounds-mismatch",
        "preview-cache-key-mismatch",
        "sample-mismatch"
      ]).has(resolvedPlan.validation.reason);
      const previewSampleCache = !previewCache && !staleIdentityOrSample && resolvedPlan.entry && resolvedPlan.entry.sourceSample && resolvedPlan.entry.referenceSample
        ? resolvedPlan.entry
        : null;

      if (previewCache && previewCache.sourceSample && previewCache.referenceSample) {
        sourceSample = previewCache.sourceSample;
        referenceSample = previewCache.referenceSample;
        activePlan = resolvedPlan.plan;
        cachedPlanUsed = true;
        cachedPlanValidation = resolvedPlan.validation;
        timing.mark("复用 BlendMatchPlan", {
          planId: activePlan && activePlan.planId || "",
          width: sourceSample.width,
          height: sourceSample.height
        });
        logs.push(`[对齐与校色] Apply 复用 BlendMatchPlan：planId ${activePlan.planId}，source/reference ${sourceSample.width}x${sourceSample.height}。`);
      } else if (previewSampleCache) {
        sourceSample = previewSampleCache.sourceSample;
        referenceSample = previewSampleCache.referenceSample;
        previewSampleCacheUsed = true;
        cachedPlanValidation = resolvedPlan.validation;
        timing.mark("复用预览 raw sample", {
          reason: cachedPlanValidation.reason || "",
          width: sourceSample.width,
          height: sourceSample.height
        });
        logs.push(`[对齐与校色] Apply 未复用完整 plan：${cachedPlanValidation.reason}；已复用预览 raw sample cache，直接补建 CPU BlendMatchPlan，未重新 Photoshop 采样。`);
      } else {
        cachedPlanValidation = resolvedPlan.validation;
        if (requestedPlanId || requestedPreviewCacheKey) {
          logs.push(`[对齐与校色] Apply 未复用预览 plan：${cachedPlanValidation.reason}；将重新采样并用 CPU 重新分析。`);
        } else {
          logs.push("[对齐与校色] Apply 未收到预览 plan；将采样并用 CPU 分析。");
        }
        try {
          const saved = payload.referenceSample;
          const edge = saved ? Math.min(768, Math.max(saved.width, saved.height)) : 768;
          sourceSample = await captureCompositeSample(imaging, document, sourceBounds, edge, false, false, sourceLayerId);
          timing.mark("source 采样", { width: sourceSample.width, height: sourceSample.height });
          await selectLayerById(action, sourceLayerId);

          if (saved) referenceSample = referenceFromCapture(saved, sourceBounds, sourceSample);
          else {
            await setLayerVisible(action, sourceLayerId, false);
            referenceSample = await captureCompositeSample(imaging, document, sourceBounds, edge, false);
          }
          timing.mark("reference 采样", { width: referenceSample.width, height: referenceSample.height });

          await setLayerVisible(action, sourceLayerId, sourceWasVisible);
          timing.mark("恢复图层");
          restoredVisibility = true;
          logs.push(`[对齐与校色] 采样完成：source/reference ${sourceSample.width}x${sourceSample.height}。`);
        } finally {
          if (!restoredVisibility) {
            try {
              await setLayerVisible(action, sourceLayerId, sourceWasVisible);
              logs.push("[对齐与校色] 异常回滚：已恢复返图图层可见性。");
            } catch (_) {}
          }
        }
      }

      const sourceStats = sourceSample.stats;
      const referenceStats = referenceSample.stats;
      if (!activePlan) {
        activePlan = buildCpuBlendMatchPlanFromSamples({
          existingAlignment: reusableGeometry(previewSampleCache?.plan, config, payload.sampleHash),
          faceAnalysis: payload.sampleHash === buildBlendMatchSampleHash(sourceSample, referenceSample) ? payload.faceAnalysis : null,
          logs,
          documentId: document.id,
          layerId: sourceLayerId,
          layerName: sourceLayerName,
          bounds: sourceBounds,
          config,
          previewCacheKey,
          sourceSample,
          referenceSample,
          alignmentConfig: config,
          timing
        });
        storeBlendMatchPreviewCache(previewCacheKey, {
          sourceSample: cloneSampleForPreviewCache(sourceSample),
          referenceSample: cloneSampleForPreviewCache(referenceSample),
          alignment: getPlanAlignment(activePlan),
          plan: activePlan,
          planId: activePlan.planId
        });
        logs.push(`[对齐与校色] Apply 已重建 CPU BlendMatchPlan：planId ${activePlan.planId}。`);
      }
      const alignment = getPlanAlignment(activePlan) || { applied: false, dx: 0, dy: 0, confidence: 0, reason: "missing-plan-alignment" };
      ensurePlanColorStats(activePlan, sourceSample, referenceSample);
      const colorPlanResolution = resolveBlendMatchColorPlan({
        plan: activePlan,
        config,
        sourceSample,
        referenceSample,
        alignment,
        logs,
        timing
      });
      const colorPlan = colorPlanResolution.colorPlan;
      const corrections = colorPlanResolution.corrections || getPlanCorrections(activePlan) || buildCorrections(sourceStats, referenceStats, config);
      const colorProfile = colorPlanResolution.colorProfile;
      timing.mark(cachedPlanUsed ? "使用缓存 plan 对齐/颜色" : "使用新建 plan 对齐/颜色", {
        applied: Boolean(alignment.applied),
        confidence: Number((Number(alignment.confidence) || 0).toFixed(3)),
        reason: alignment.reason || "",
        localApplied: Boolean(alignment.localDeformation),
        localRejected: Boolean(alignment.local && alignment.local.rejected),
        localReason: alignment.local && alignment.local.reason || "",
        cachedPlan: cachedPlanUsed,
        planId: activePlan && activePlan.planId || "",
        colorPlan: colorPlanResolution.reused ? "reused" : colorPlanResolution.rebuilt ? "rebuilt" : "fallback",
        colorReason: colorPlanResolution.validation && colorPlanResolution.validation.reason || ""
      });
      logs.push(`[对齐与校色] Apply plan 状态：cachedPlan=${cachedPlanUsed ? "true" : "false"}，sampleCache=${previewSampleCacheUsed ? "true" : "false"}，reason=${cachedPlanValidation.reason || "new-analysis"}，planId=${activePlan.planId}。`);
      if (alignment.backend === "webgl2") {
        const shared = alignment.sharedMask || {};
        logs.push(`[对齐与校色] Apply 复用可信 WebGL2 plan：planId=${activePlan.planId}，shared=${formatRatioPercent(shared.sharedRatio)}，excluded=${formatRatioPercent(shared.excludedRatio)}；未执行 CPU shadow search。`);
      } else {
        logs.push("[对齐与校色] Apply 使用 CPU fallback BlendMatchPlan；WebGL2 plan 不可用或未达可信门槛。");
      }
      logs.push(`[对齐与校色] Apply ColorPlan 状态：${colorPlanResolution.reused ? "reused" : colorPlanResolution.rebuilt ? "rebuilt" : "fallback"}，reason=${colorPlanResolution.validation.reason}，method=${colorPlan && colorPlan.method || "legacy-corrections"}。`);
      if (config.alignmentEnabled) {
        if (alignment.applied) {
          logs.push(`[对齐与校色] 像素级精确对齐：dx ${alignment.dx}px，dy ${alignment.dy}px，scale ${Number(alignment.scaleXPercent || 100).toFixed(2)}%/${Number(alignment.scaleYPercent || 100).toFixed(2)}%，置信 ${alignment.confidence.toFixed(2)}。`);
        } else {
          logs.push(`[对齐与校色] 像素级精确对齐已跳过：${alignment.reason}。`);
        }
        if (alignment.modelChoice && alignment.modelChoice.rejectedAffine) {
          logs.push(`[对齐与校色] 对齐模型：纯平移优先，已拒绝弱仿射缩放/旋转；平移分 ${formatFixed(alignment.modelChoice.translationScore, 4)}，仿射分 ${formatFixed(alignment.modelChoice.affineScore, 4)}，增益 ${formatFixed(alignment.modelChoice.affineGain, 4)}，要求 ${formatFixed(alignment.modelChoice.minAffineGain, 4)}。`);
        }
        if (alignment.search && Number(alignment.search.coarseStep) > 1) {
          logs.push(`[对齐与校色] 大偏移搜索：采样半径 ${alignment.search.sampleOffset}px，粗搜步长 ${alignment.search.coarseStep}px，已精修到 1px。`);
        }
        if (alignment.localDeformation) {
          const validation = alignment.local && alignment.local.validation;
          const validationText = validation
            ? `，验证提升 ${formatFixed(validation.scoreGain, 4)}（全局 ${formatFixed(validation.globalScore, 4)} -> 局部 ${formatFixed(validation.localScore, 4)}）`
            : "";
          logs.push(`[对齐与校色] 局部对齐：${alignment.local.validTiles}/${alignment.local.totalTiles}，最大 ${alignment.local.maxDistance.toFixed(2)}px${validationText}。`);
        } else if (alignment.local && alignment.local.rejected) {
          const validation = alignment.local.validation || {};
          logs.push(`[对齐与校色] 局部对齐验证回退：${validation.reason || alignment.local.reason}，提升 ${formatFixed(validation.scoreGain, 4)}，要求 ${formatFixed(validation.minGain, 4)}；保留全局对齐。`);
        }
      }

      await selectLayerById(action, sourceLayerId);
      let resultLayer = null;
      let resultLayerId = 0;
      let pixelResult = null;

      try {
        const { storage } = await ensureDeps();
        timing.mark("加载依赖");
        pixelResult = await createInternalBlendMatchResult({
          app,
          action,
          imaging,
          document,
          storage,
          sourceLayerId,
          sourceBounds,
          resultLayerName,
          alignment,
          alignmentSample: sourceSample,
          config,
          corrections,
          colorPlan,
          colorProfile,
          referenceSample,
          fullDocumentTarget,
          logs,
          timing
        });
        resultLayer = pixelResult.layer;
        resultLayerId = pixelResult.layerId;
      } catch (error) {
        logs.push(`[对齐与校色] 插件内部融合未完成：${error.message || "未知错误"}。已回退为复制返图图层，不执行 Photoshop 颜色调整。`);
        await activateDocument(app, action, Number(document.id));
        await selectLayerById(action, sourceLayerId);
        await duplicateActiveLayer(action, resultLayerName);
        timing.mark("fallback 复制图层");
        resultLayer = getActiveLayer(app);
        resultLayerId = getLayerId(resultLayer);
        pixelResult = {
          width: 0,
          height: 0,
          color: null,
          alignment: null,
          forceOpaque: false,
          fallbackCopy: true
        };
      }
      if (!(resultLayerId > 0)) throw new Error("对齐与校色结果层创建失败。");
      logs.push(`[${operationLabel}] 结果层：${resultLayerName}。`);

      if (config.createBackupLayer) {
        try {
          await setLayerVisible(action, sourceLayerId, false);
          timing.mark("隐藏备份层");
          logs.push("[对齐与校色] 原返图图层已隐藏保留为备份。");
        } catch (error) {
          logs.push(`[对齐与校色] 原图层备份隐藏失败：${error.message || "未知错误"}。`);
        }
        await selectLayerById(action, resultLayerId);
      }

      let featherApplied = false;
      if (fullDocumentTarget && pixelResult && pixelResult.forceOpaque) {
        logs.push("[对齐与校色] 整画布不透明，跳过羽化蒙版。");
        timing.mark("跳过羽化蒙版");
      } else {
        featherApplied = await applyFeatherBestEffort(action, config.featherRadius, logs, docInfo);
        timing.mark("羽化蒙版", { applied: featherApplied });
      }
      await selectLayerById(action, resultLayerId);
      await selectCompositeChannelBestEffort(action, docInfo);
      timing.mark("选择结果层");
      timing.logTo(logs);

      return {
        ok: true,
        action: "blendMatch",
        document: getDocumentInfo(app.activeDocument),
        message: `${operationLabel}完成：${sourceLayerName} -> ${resultLayerName}`,
        logs,
        layerId: resultLayerId,
        sourceLayerId,
        layerName: resultLayerName,
        bounds: sourceBounds,
        config,
        stats: {
          source: sourceStats,
          reference: referenceStats
        },
        corrections,
        alignment,
        planId: activePlan ? activePlan.planId : "",
        previewCacheKey,
        cachedPlan: cachedPlanUsed,
        previewSampleCacheUsed,
        planValidation: cachedPlanValidation,
        pixelPipeline: {
          used: true,
          version: "internal-unified",
          width: pixelResult ? pixelResult.width : 0,
          height: pixelResult ? pixelResult.height : 0,
          color: pixelResult ? pixelResult.color : null,
          colorPlan: pixelResult ? pixelResult.colorPlan : null,
          alignment: pixelResult ? pixelResult.alignment : null,
          timings: timing.entries()
        },
        featherApplied
      };
    });
  }, {
    commandName: `像素起子 ${operationLabel}`
  });
}

export async function previewBlendMatchActiveLayer(payload = {}, context) {
  const { photoshop, app, document } = context;
  const core = photoshop.core;
  const action = photoshop.action;
  const imaging = photoshop.imaging;
  if (!imaging || typeof imaging.getPixels !== "function" || typeof imaging.encodeImageData !== "function") {
    throw new Error("Photoshop imaging API 不可用，无法生成对齐与校色预览。");
  }
  const config = getBlendMatchConfig(payload);

  return core.executeAsModal(async () => {
    const logs = [];
    const timing = createTimingRecorder();
    const docInfo = getDocumentInfo(document);
    if (isUnsupportedBitsPerChannel(docInfo)) {
      throw buildUnsupportedBitsError(docInfo);
    }
    if (payload.expectedDocumentId && Number(payload.expectedDocumentId) !== Number(document.id)) {
      throw new Error(pickLocaleText("当前文档已切换，请刷新预览。", "Document changed. Refresh the preview."));
    }
    const requestedLayerId = Number(payload.layerId || payload.targetLayerId) || 0;
    if (requestedLayerId > 0) {
      await selectLayerById(action, requestedLayerId);
    }
    const sourceLayer = getActiveLayer(app);
    const sourceLayerId = getLayerId(sourceLayer);
    if (!(sourceLayerId > 0)) throw new Error("请先选中一张 AI 返图图层。");
    if (payload.expectedLayerId && Number(payload.expectedLayerId) !== sourceLayerId) {
      throw new Error(pickLocaleText("当前图层已切换，请刷新预览。", "Layer changed. Refresh the preview."));
    }
    const sourceLayerName = getLayerName(sourceLayer);
    const sourceBounds = clampBoundsToDocument(parseLayerBounds(sourceLayer && sourceLayer.bounds), docInfo);
    const previewMaxEdge = config.previewMaxEdge;
    const previewCacheKey = buildBlendMatchPreviewCacheKey(document.id, sourceLayerId, sourceBounds, config, docInfo);
    let sourceWasVisible = true;
    try {
      sourceWasVisible = sourceLayer.visible !== false;
    } catch (_) {}

    let sourceSample = null;
    let referenceSample = null;
    let restoredVisibility = false;
    try {
      sourceSample = await captureCompositeSample(imaging, document, sourceBounds, previewMaxEdge, true, false, sourceLayerId);
      timing.mark("source 预览采样", { width: sourceSample.width, height: sourceSample.height });
      await setLayerVisible(action, sourceLayerId, false);
      referenceSample = await captureCompositeSample(imaging, document, sourceBounds, previewMaxEdge, true);
      timing.mark("reference 预览采样", { width: referenceSample.width, height: referenceSample.height });
      await setLayerVisible(action, sourceLayerId, sourceWasVisible);
      timing.mark("恢复图层");
      restoredVisibility = true;
    } finally {
      if (!restoredVisibility) {
        try {
          await setLayerVisible(action, sourceLayerId, sourceWasVisible);
        } catch (_) {}
      }
    }

    const plan = buildCpuBlendMatchPlanFromSamples({
      documentId: document.id,
      layerId: sourceLayerId,
      layerName: sourceLayerName,
      bounds: sourceBounds,
      config,
      previewCacheKey,
      sourceSample,
      referenceSample,
      alignmentConfig: config,
      timing
    });
    const corrections = getPlanCorrections(plan);
    const alignment = getPlanAlignment(plan);
    const colorPlan = getPlanColorPlan(plan);
    const colorSummary = summarizeColorPlan(colorPlan);
    storeBlendMatchPreviewCache(previewCacheKey, {
      sourceSample: cloneSampleForPreviewCache(sourceSample),
      referenceSample: cloneSampleForPreviewCache(referenceSample),
      alignment: cloneAlignmentResult(alignment),
      plan,
      planId: plan.planId
    });
    logs.push(`[对齐与校色] 预览已刷新：${sourceLayerName}，${sourceSample.width}x${sourceSample.height}，CPU plan ${plan.planId}。`);
    timing.logTo(logs, "[对齐与校色] 预览耗时");

    return {
      ok: true,
      action: "blendMatchPreview",
      document: getDocumentInfo(app.activeDocument),
      layerId: sourceLayerId,
      layerName: sourceLayerName,
      bounds: sourceBounds,
      width: sourceSample.width,
      height: sourceSample.height,
      sourceDataUrl: sourceSample.dataUrl,
      referenceDataUrl: referenceSample.dataUrl,
      corrections,
      alignment,
      colorPlan,
      colorSummary,
      planId: plan.planId,
      previewCacheKey,
      config,
      logs
    };
  }, {
    commandName: "像素起子 对齐与校色预览"
  });
}

export async function previewBlendMatchSamplesActiveLayer(payload = {}, context) {
  const { photoshop, app, document } = context;
  const core = photoshop.core;
  const action = photoshop.action;
  const imaging = photoshop.imaging;
  if (!imaging || typeof imaging.getPixels !== "function") {
    throw new Error("Photoshop imaging API 不可用，无法生成对齐与校色预览采样。");
  }
  const config = getBlendMatchConfig(payload);
  const actionTiming = createTimingRecorder();
  const logs = [];
  const deferCpuPlan = payload.previewDeferCpuPlan === true || payload.deferCpuPlan === true;

  const modalResult = await core.executeAsModal(async () => {
    const logs = [];
    const modalTiming = createTimingRecorder();
    const docInfo = getDocumentInfo(document);
    if (isUnsupportedBitsPerChannel(docInfo)) {
      throw buildUnsupportedBitsError(docInfo);
    }
    if (payload.expectedDocumentId && Number(payload.expectedDocumentId) !== Number(document.id)) {
      throw new Error(pickLocaleText("当前文档已切换，请刷新预览。", "Document changed. Refresh the preview."));
    }
    const requestedLayerId = Number(payload.layerId || payload.targetLayerId) || 0;
    if (requestedLayerId > 0) {
      await selectLayerById(action, requestedLayerId);
    }
    const sourceLayer = getActiveLayer(app);
    const sourceLayerId = getLayerId(sourceLayer);
    if (!(sourceLayerId > 0)) throw new Error("请先选中一张 AI 返图图层。");
    if (payload.expectedLayerId && Number(payload.expectedLayerId) !== sourceLayerId) {
      throw new Error(pickLocaleText("当前图层已切换，请刷新预览。", "Layer changed. Refresh the preview."));
    }
    const sourceLayerName = getLayerName(sourceLayer);
    const sourceBounds = clampBoundsToDocument(parseLayerBounds(sourceLayer && sourceLayer.bounds), docInfo);
    const previewMaxEdge = config.previewMaxEdge;
    let sourceWasVisible = true;
    try {
      sourceWasVisible = sourceLayer.visible !== false;
    } catch (_) {}

    let sourceSample = null;
    let referenceSample = null;
    let restoredVisibility = false;
    try {
      sourceSample = await captureCompositeRawSample(imaging, document, sourceBounds, previewMaxEdge, sourceLayerId);
      modalTiming.mark("source raw capture", { width: sourceSample.width, height: sourceSample.height });
      await setLayerVisible(action, sourceLayerId, false);
      referenceSample = await captureCompositeRawSample(imaging, document, sourceBounds, previewMaxEdge);
      modalTiming.mark("reference raw capture", { width: referenceSample.width, height: referenceSample.height });
      await setLayerVisible(action, sourceLayerId, sourceWasVisible);
      modalTiming.mark("restore visibility");
      restoredVisibility = true;
    } finally {
      if (!restoredVisibility) {
        try {
          await setLayerVisible(action, sourceLayerId, sourceWasVisible);
          logs.push("[对齐与校色] 预览采样异常回滚：已恢复返图图层可见性。");
        } catch (_) {}
      }
    }

    logs.push(`[对齐与校色] 预览采样 modal：仅执行 Photoshop raw 采样与图层可见性恢复；未执行 JPEG/PNG 编码、raw base64 序列化、颜色修正或 CPU 对齐。`);
    modalTiming.logTo(logs, "[对齐与校色] 预览采样 modal 耗时");

    return {
      ok: true,
      action: "blendMatchPreviewSamples",
      document: getDocumentInfo(app.activeDocument),
      layerId: sourceLayerId,
      layerName: sourceLayerName,
      bounds: sourceBounds,
      width: sourceSample.width,
      height: sourceSample.height,
      sourceSample,
      referenceSample,
      config,
      logs,
      modalMs: modalTiming.totalMs()
    };
  }, {
    commandName: "像素起子 对齐与校色预览采样"
  });

  actionTiming.mark("executeAsModal", {
    modalMs: Number((Number(modalResult && modalResult.modalMs) || 0).toFixed(1)),
    width: modalResult && modalResult.width,
    height: modalResult && modalResult.height
  });
  if (Array.isArray(modalResult && modalResult.logs)) {
    logs.push(...modalResult.logs);
  }

  const sourceSample = modalResult.sourceSample;
  const referenceSample = modalResult.referenceSample;
  const modalDocumentId = Number(modalResult.document && (modalResult.document.documentId || modalResult.document.id)) || Number(document && document.id) || 0;
  const previewCacheKey = buildBlendMatchPreviewCacheKey(modalDocumentId, modalResult.layerId, modalResult.bounds, config, modalResult.document);
  const statsStartedAt = getNowMs();
  sourceSample.stats = buildStatsFromRgbaSafe(sourceSample.data);
  referenceSample.stats = buildStatsFromRgbaSafe(referenceSample.data);
  const sampleHash = buildBlendMatchSampleHash(sourceSample, referenceSample);
  const configHash = getBlendMatchAnalysisConfigKey(config);
  actionTiming.mark("modal 外颜色统计", {
    ms: Number((getNowMs() - statsStartedAt).toFixed(1)),
    sourceCount: sourceSample.stats.count,
    referenceCount: referenceSample.stats.count
  });

  if (deferCpuPlan) {
    const corrections = buildCorrections(sourceSample.stats, referenceSample.stats, config);
    storeBlendMatchPreviewCache(previewCacheKey, {
      sourceSample: cloneSampleForPreviewCache(sourceSample),
      referenceSample: cloneSampleForPreviewCache(referenceSample),
      alignment: null,
      corrections: cloneJsonValue(corrections),
      plan: null,
      planId: "",
      pendingPlan: true,
      sampleConfig: config
    });

    const sourceRaw = serializeSampleForWebview(sourceSample);
    const referenceRaw = serializeSampleForWebview(referenceSample);
    actionTiming.mark("modal 外 raw 序列化", {
      sourceBytes: sourceRaw ? sourceRaw.byteLength : 0,
      referenceBytes: referenceRaw ? referenceRaw.byteLength : 0,
      sourceEncodeMs: sourceRaw ? sourceRaw.encodingMs : 0,
      referenceEncodeMs: referenceRaw ? referenceRaw.encodingMs : 0,
      cpuPlanDeferred: true
    });

    logs.push(`[对齐与校色] 预览采样快速返回：${modalResult.layerName}，${sourceSample.width}x${sourceSample.height}；CPU BlendMatchPlan 已延后生成，先显示 raw preview。`);
    logs.push(`[对齐与校色] 预览采样传输：source ${sourceRaw ? sourceRaw.byteLength : 0} bytes / reference ${referenceRaw ? referenceRaw.byteLength : 0} bytes；raw base64 在 modal 外生成。`);
    logs.push(`[对齐与校色] raw base64 encode：source ${formatMs(sourceRaw ? sourceRaw.encodingMs : 0)} / reference ${formatMs(referenceRaw ? referenceRaw.encodingMs : 0)}；modal raw capture ${formatMs(modalResult.modalMs)}。`);
    logs.push("[对齐与校色] 快速预览：本次 host call 跳过 CPU 对齐/ColorPlan；WebView 优先提交 GPU plan，失败时 Host 会复用 raw sample 执行完整 CPU 对齐回退。");
    actionTiming.logTo(logs, "[对齐与校色] 快速预览采样 host action 耗时");

    return {
      ok: true,
      action: "blendMatchPreviewSamples",
      document: modalResult.document,
      layerId: modalResult.layerId,
      layerName: modalResult.layerName,
      bounds: modalResult.bounds,
      width: sourceSample.width,
      height: sourceSample.height,
      sourceDataUrl: "",
      referenceDataUrl: "",
      sourceSample: sourceRaw,
      referenceSample: referenceRaw,
      corrections,
      alignment: {
        backend: "cpu-pending",
        applied: false,
        dx: 0,
        dy: 0,
        scalePercent: 100,
        scaleXPercent: 100,
        scaleYPercent: 100,
        rotation: 0,
        confidence: 0,
        score: 0,
        reason: "cpu-plan-deferred",
        validation: {
          ok: false,
          reason: "pending-host-cpu-plan"
        }
      },
      cpuAlignment: null,
      colorPlan: null,
      colorSummary: null,
      planId: "",
      previewCacheKey,
      sampleHash,
      configHash,
      planPending: true,
      fastPreview: true,
      config,
      logs
    };
  }

  const plan = buildCpuBlendMatchPlanFromSamples({
    documentId: modalDocumentId,
    layerId: modalResult.layerId,
    layerName: modalResult.layerName,
    bounds: modalResult.bounds,
    config,
    previewCacheKey,
    sourceSample,
    referenceSample,
    alignmentConfig: config,
    timing: actionTiming,
    fastFallback: false
  });
  const cpuAlignment = getPlanAlignment(plan);
  const corrections = getPlanCorrections(plan);
  const colorPlan = getPlanColorPlan(plan);
  const colorSummary = summarizeColorPlan(colorPlan);
  storeBlendMatchPreviewCache(previewCacheKey, {
    sourceSample: cloneSampleForPreviewCache(sourceSample),
    referenceSample: cloneSampleForPreviewCache(referenceSample),
    alignment: cloneAlignmentResult(cpuAlignment),
    plan,
    planId: plan.planId
  });

  const sourceRaw = serializeSampleForWebview(sourceSample);
  const referenceRaw = serializeSampleForWebview(referenceSample);
  actionTiming.mark("modal 外 raw 序列化", {
    sourceBytes: sourceRaw ? sourceRaw.byteLength : 0,
    referenceBytes: referenceRaw ? referenceRaw.byteLength : 0,
    sourceEncodeMs: sourceRaw ? sourceRaw.encodingMs : 0,
    referenceEncodeMs: referenceRaw ? referenceRaw.encodingMs : 0
  });

  logs.push(`[对齐与校色] 预览采样已刷新：${modalResult.layerName}，${sourceSample.width}x${sourceSample.height}，已生成 CPU BlendMatchPlan ${plan.planId}。`);
  logs.push(`[对齐与校色] 预览采样传输：source ${sourceRaw ? sourceRaw.byteLength : 0} bytes / reference ${referenceRaw ? referenceRaw.byteLength : 0} bytes；raw base64 在 modal 外生成，未生成 host preview JPEG/PNG。`);
  logs.push(`[对齐与校色] raw base64 encode：source ${formatMs(sourceRaw ? sourceRaw.encodingMs : 0)} / reference ${formatMs(referenceRaw ? referenceRaw.encodingMs : 0)}；modal raw capture ${formatMs(modalResult.modalMs)}。`);
  logs.push("[对齐与校色] WebGL2 plan 为生产首选；此无 GPU 路径使用完整 CPU 对齐与共享内容掩膜。");
  actionTiming.logTo(logs, "[对齐与校色] 预览采样 host action 耗时");

  return {
    ok: true,
    action: "blendMatchPreviewSamples",
    document: modalResult.document,
    layerId: modalResult.layerId,
    layerName: modalResult.layerName,
    bounds: modalResult.bounds,
    width: sourceSample.width,
    height: sourceSample.height,
    sourceDataUrl: "",
    referenceDataUrl: "",
    sourceSample: sourceRaw,
    referenceSample: referenceRaw,
    corrections,
    alignment: cpuAlignment,
    cpuAlignment,
    colorPlan,
    colorSummary,
    planId: plan.planId,
    previewCacheKey,
    sampleHash,
    configHash,
    config,
    logs
  };
}

export async function hydrateBlendMatchPreviewPlan(payload = {}, context) {
  const { photoshop, app, document } = context;
  const core = photoshop.core;
  const action = photoshop.action;
  const config = getBlendMatchConfig(payload);
  const actionTiming = createTimingRecorder();
  const logs = [];
  const payloadGpuSeed = payload && payload.gpuAlignmentSeed && typeof payload.gpuAlignmentSeed === "object"
    ? cloneJsonValue(payload.gpuAlignmentSeed)
    : null;
  const payloadSeedTrust = String(payload && payload.seedTrust || payload && payload.gpuAlignmentSeed && payload.gpuAlignmentSeed.seedTrust || "");
  const payloadSeedCandidates = Array.isArray(payload && payload.alignmentSeedCandidates)
    ? cloneJsonValue(payload.alignmentSeedCandidates.slice(0, 12))
    : [];
  const payloadGpuPlan = payload && payload.gpuPlan && typeof payload.gpuPlan === "object"
    ? cloneJsonValue(payload.gpuPlan)
    : null;

  const modalResult = await core.executeAsModal(async () => {
    const docInfo = getDocumentInfo(document);
    if (isUnsupportedBitsPerChannel(docInfo)) {
      throw buildUnsupportedBitsError(docInfo);
    }
    if (payload.expectedDocumentId && Number(payload.expectedDocumentId) !== Number(document.id)) {
      throw new Error(pickLocaleText("当前文档已切换，请刷新预览。", "Document changed. Refresh the preview."));
    }
    const requestedLayerId = Number(payload.layerId || payload.targetLayerId) || 0;
    if (requestedLayerId > 0) {
      await selectLayerById(action, requestedLayerId);
    }
    const sourceLayer = getActiveLayer(app);
    const sourceLayerId = getLayerId(sourceLayer);
    if (!(sourceLayerId > 0)) throw new Error("请先选中一张 AI 返图图层。");
    if (payload.expectedLayerId && Number(payload.expectedLayerId) !== sourceLayerId) {
      throw new Error(pickLocaleText("当前图层已切换，请刷新预览。", "Layer changed. Refresh the preview."));
    }
    const sourceLayerName = getLayerName(sourceLayer);
    const sourceBounds = clampBoundsToDocument(parseLayerBounds(sourceLayer && sourceLayer.bounds), docInfo);
     const previewCacheKey = buildBlendMatchPreviewCacheKey(document.id, sourceLayerId, sourceBounds, config, docInfo);
    return {
      document: getDocumentInfo(app.activeDocument),
      documentId: Number(document.id) || 0,
      layerId: sourceLayerId,
      layerName: sourceLayerName,
      bounds: sourceBounds,
      previewCacheKey
    };
  }, {
    commandName: "像素起子 对齐与校色预览分析"
  });

  actionTiming.mark("校验当前图层", {
    previewCacheKey: modalResult.previewCacheKey
  });

  const requestedPreviewCacheKey = String(payload.previewCacheKey || "");
  if (requestedPreviewCacheKey && requestedPreviewCacheKey !== modalResult.previewCacheKey) {
    throw new Error("preview-cache-key-mismatch");
  }
  const seedPreviewCacheKey = String(payloadGpuSeed && payloadGpuSeed.previewCacheKey || "");
  const gpuSeedPreviewMatch = Boolean(payloadGpuSeed && seedPreviewCacheKey && seedPreviewCacheKey === modalResult.previewCacheKey);
  const effectiveGpuSeed = payloadGpuSeed && payloadSeedTrust === "hint-only" && gpuSeedPreviewMatch
    ? payloadGpuSeed
    : null;
  if (payloadGpuSeed) {
    logs.push(`[对齐与校色] CPU hydrate gpuSeed=true，previewCacheKeyMatch=${gpuSeedPreviewMatch ? "true" : "false"}，seedTrust=${payloadSeedTrust || "none"}，seedCandidates=${payloadSeedCandidates.length}。`);
  }
  if (payloadGpuSeed && !effectiveGpuSeed) {
    logs.push(`[对齐与校色] GPU seed 未进入 CPU fast path：${payloadSeedTrust !== "hint-only" ? "seed-trust-not-hint-only" : !gpuSeedPreviewMatch ? "preview-cache-key-mismatch" : "seed-unusable"}；将完整 CPU fallback。`);
  }

  const cache = getBlendMatchPreviewCache(modalResult.previewCacheKey);
  if (!cache || !cache.sourceSample || !cache.referenceSample) {
    throw new Error("preview-sample-cache-miss");
  }

  const sampleHash = buildBlendMatchSampleHash(cache.sourceSample, cache.referenceSample);
  if (payload.sampleHash && payload.sampleHash !== sampleHash) throw new Error("preview-sample-mismatch");
  const faceAnalysis = payload.sampleHash === sampleHash ? payload.faceAnalysis : null;
  let plan = cache.plan || null;
  let freshGpuFallbackAlignment = null;
  let validation = plan
    ? validateBlendMatchPlanForRequest(plan, {
        documentId: modalResult.documentId,
        layerId: modalResult.layerId,
        bounds: modalResult.bounds,
        config,
        previewCacheKey: modalResult.previewCacheKey,
        sourceSample: cache.sourceSample,
        referenceSample: cache.referenceSample
      })
    : { ok: false, reason: "missing-plan" };

  const reusable = validation.reason === "config-mismatch" ? reusableGeometry(plan, config, sampleHash) : null;
  if (!validation.ok && !reusable && payloadGpuPlan) {
    // Color settings may change while the WebView computes the first GPU
    // result. Its geometry is still valid for the same samples and search.
    const submittedHash = String(payloadGpuPlan.configHash || "");
    const geometryMatches = cache.sampleConfig &&
      submittedHash === getBlendMatchAnalysisConfigKey(cache.sampleConfig) &&
      getGeometryKey(config) === getGeometryKey(cache.sampleConfig);
    const gpuFresh =
      String(payloadGpuPlan.previewCacheKey || "") === modalResult.previewCacheKey &&
      String(payloadGpuPlan.sampleHash || "") === sampleHash &&
      (submittedHash === getBlendMatchAnalysisConfigKey(config) || geometryMatches);
    if (!gpuFresh) {
      logs.push("[对齐与校色] GPU plan 拒绝：previewCacheKey/sampleHash/configHash 不新鲜；将使用 CPU fallback。");
    } else {
      freshGpuFallbackAlignment = cloneJsonValue(payloadGpuPlan.alignment || payloadGpuPlan);
      const gpuBuild = buildTrustedGpuBlendMatchPlanFromSamples({
        faceAnalysis,
        documentId: modalResult.documentId,
        layerId: modalResult.layerId,
        layerName: modalResult.layerName,
        bounds: modalResult.bounds,
        config,
        previewCacheKey: modalResult.previewCacheKey,
        sourceSample: cache.sourceSample,
        referenceSample: cache.referenceSample,
        gpuPlan: payloadGpuPlan,
        timing: actionTiming,
        logs
      });
      if (gpuBuild.plan) {
        plan = gpuBuild.plan;
        validation = { ok: true, reason: "trusted-webgl2-plan" };
        storeBlendMatchPreviewCache(modalResult.previewCacheKey, {
          sourceSample: cloneSampleForPreviewCache(cache.sourceSample),
          referenceSample: cloneSampleForPreviewCache(cache.referenceSample),
          alignment: getPlanAlignment(plan),
          plan,
          planId: plan.planId
        });
        logs.push(`[对齐与校色] GPU BlendMatchPlan 已缓存：planId ${plan.planId}，Host 已完成计划校验与颜色分析。`);
      } else {
        logs.push(`[对齐与校色] GPU plan 未达可信门槛：${gpuBuild.reason || "unknown"}；将使用 CPU fallback。`);
      }
    }
  }

  if (!validation.ok) {
    const sourceSample = cache.sourceSample;
    const referenceSample = cache.referenceSample;
    if (!sourceSample.stats) sourceSample.stats = buildStatsFromRgbaSafe(sourceSample.data);
    if (!referenceSample.stats) referenceSample.stats = buildStatsFromRgbaSafe(referenceSample.data);
    plan = buildCpuBlendMatchPlanFromSamples({
      faceAnalysis,
      existingAlignment: reusable,
      documentId: modalResult.documentId,
      layerId: modalResult.layerId,
      layerName: modalResult.layerName,
      bounds: modalResult.bounds,
      config,
      previewCacheKey: modalResult.previewCacheKey,
      sourceSample,
      referenceSample,
      alignmentConfig: config,
      timing: actionTiming,
      logs,
      gpuAlignmentSeed: effectiveGpuSeed,
      alignmentSeedCandidates: payloadSeedCandidates,
      seedTrust: effectiveGpuSeed ? "hint-only" : "",
      fastFallback: false,
      fallbackAlignmentSeed: freshGpuFallbackAlignment
    });
    validation = { ok: true, reason: "rebuilt-from-preview-samples" };
    storeBlendMatchPreviewCache(modalResult.previewCacheKey, {
      sourceSample: cloneSampleForPreviewCache(sourceSample),
      referenceSample: cloneSampleForPreviewCache(referenceSample),
      alignment: getPlanAlignment(plan),
      plan,
      planId: plan.planId
    });
    logs.push(`[对齐与校色] 完整 CPU BlendMatchPlan 已完成：planId ${plan.planId}，source/reference ${sourceSample.width}x${sourceSample.height}。`);
    logs.push("[对齐与校色] CPU plan hydrate：命中 preview raw sample cache，未重新 Photoshop getPixels，未重新切换图层可见性。");
  } else {
    logs.push(`[对齐与校色] CPU BlendMatchPlan 后台补齐命中缓存：planId ${plan.planId}。`);
  }

  const alignment = getPlanAlignment(plan);
  const corrections = getPlanCorrections(plan);
  const colorPlan = getPlanColorPlan(plan);
  const colorSummary = summarizeColorPlan(colorPlan);
  actionTiming.logTo(logs, "[对齐与校色] CPU plan 后台补齐耗时");
  logs.push(`[对齐与校色] CPU plan ready total：${formatMs(actionTiming.totalMs())}，validation=${validation.reason || "valid"}。`);

  return {
    ok: true,
    action: "blendMatchPreviewPlan",
    document: modalResult.document,
    layerId: modalResult.layerId,
    layerName: modalResult.layerName,
    bounds: modalResult.bounds,
    corrections,
    alignment,
    cpuAlignment: alignment && alignment.backend === "cpu" ? alignment : null,
    colorPlan,
    colorSummary,
    planId: plan.planId,
    sampleHash,
    configHash: plan.configHash,
    previewCacheKey: modalResult.previewCacheKey,
    planPending: false,
    planHydrated: true,
    planValidation: validation,
    config,
    logs
  };
}
