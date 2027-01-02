import { samplePlacementReference } from "../placement-reference.js";
import { isEnglish } from "../../shared/i18n.js";
import { getThirdPartyGenerationTimeoutMs, GRS_UPLOAD_REQUEST_TIMEOUT_MS } from "../../shared/third-party-timeout.js";
import { grayInstruction } from "../relight-scene.js";
import { getMidjourneyProtocol, getMomoMidjourneyReferenceLinks, getMomoVersionOptions } from "../../shared/gemini-config.js";
import { isThirdPartyRunPayload, isNewApiMidjourneyImageTask, isComfyRunPayload, getTaskProviderLabel,
  getThirdPartyHostMethod } from "./task-model.js";

export function createTaskSubmission({
  modules, RUN_BUTTON_COOLDOWN_MS, runState, submissions, getActiveRunningTasks,
  getLocalQueuedTasks, isLocalQueueEnabled, getMaxConcurrentTasks, canAcceptQueuedSubmission,
  isRunCooldownActive, logTask, resolveHostImageSrcForAntiModeration,
  restoreAntiModerationResult, getCurrentBatchDrawCount, updateRunButtonState, clearLastResult,
  setLastResult, captureSourceDocumentInfo, pendingAutoPlacements, autoPlaceTaskOutputs,
  markAutoPlacementFailed, isPromptField, hasImageAsset, getDocumentCanvasBounds,
  getImageAssetPreviewSrc, normalizePayloadInputs,
  collectFormValuesFromDom, resolveSourceDocumentFromImageInputs, validateRunPayload,
  refreshThirdPartyAccountSummary, getThirdPartyAccountSnapshot,
  scheduleThirdPartyTaskChargeRefresh, scheduleAccountSummaryRefresh,
  normalizeTaskFailureMessage, getTaskFailureLabel, hydrateTaskOutputPreviews,
  isTransientTaskErrorMessage, registerMomoTask, stopTaskStatusTracking, startTaskStatusTracking,
  collectPrimaryInputPreviewSrc, extractPromptSummaryFromPayload, recordResultToGallery,
  createLocalTaskId, upsertRunningTask, replaceRunningTaskId
}) {
  let runSubmissionFlushScheduled = false;

  function updateThirdPartyDynamicOptions(modelValue = "") {
    const state = modules.state.state;
    if (!modules.state.isThirdPartyApp(state.currentApp)) return false;
    const model = String(modelValue || state.formValues.model || "").trim();
    const rawMode = String(state.formValues.mode || "relax").trim().toLowerCase();
    const selectedMode = ["fast", "relax", "turbo"].includes(rawMode) ? rawMode : "relax";
    const capabilities = modules.state.getThirdPartyModelCapabilities(model);
    const currentApp = modules.state.getThirdPartyApp({ model });
    const currentKeys = (state.currentApp.inputs || []).map((input) => String(input.key || "")).join(",");
    const nextKeys = (currentApp.inputs || []).map((input) => String(input.key || "")).join(",");
    if (currentKeys !== nextKeys) {
      state.formValues = {
        ...modules.state.getThirdPartyFormValues(currentApp),
        model,
        mode: selectedMode,
        ...(capabilities.midjourneyProtocol === "maiguang-mj" ? { hd: capabilities.defaultHd || "false" } : {})
      };
      state.currentApp = currentApp;
    } else {
      state.currentApp = currentApp;
    }
    const inputs = Array.isArray(state.currentApp.inputs) ? state.currentApp.inputs : [];
    if (capabilities.midjourneyProtocol === "newapi-openai-images" || capabilities.maiguangV9 || capabilities.supportsLayering) {
      for (const input of inputs) {
        if (input.default == null) continue;
        const current = state.formValues[input.key];
        const custom = input.allowCustom && String(current ?? "").trim() && Number.isFinite(Number(current));
        if (current == null || (input.type === "select" && !custom && !input.options.some(option => String(option.value ?? option) === String(current)))) {
          state.formValues[input.key] = input.default;
        }
      }
    }
    const ratioInput = inputs.find((input) => String(input.key || "") === "aspectRatio");
    const resolutionInput = inputs.find((input) => String(input.key || "") === "resolution");
    const backgroundInput = inputs.find((input) => String(input.key || "") === "background");
    if (ratioInput && !state.currentApp.newApiMidjourney) {
      ratioInput.options = capabilities.allowCustomAspectRatio
        ? [...capabilities.aspectRatios, { value: "__custom__", label: "自定义比例" }]
        : capabilities.aspectRatios;
      ratioInput.allowCustom = capabilities.allowCustomAspectRatio;
      ratioInput.customKey = "aspectRatioCustom";
      ratioInput.customPlaceholder = "例如 5:4、7:5 或 1328x768";
    }
    if (resolutionInput) {
      resolutionInput.options = capabilities.resolutions;
    }
    if (capabilities.midjourneyProtocol === "maiguang-mj") {
      if (state.formValues.hd == null || state.formValues.hd === "") state.formValues.hd = capabilities.defaultHd ?? "false";
    }

    const currentRatio = String(state.formValues.aspectRatio || "").trim();
    if (!currentRatio || (!capabilities.aspectRatios.includes(currentRatio) && !capabilities.allowCustomAspectRatio)) {
      state.formValues.aspectRatio = capabilities.defaultAspectRatio;
    } else if (capabilities.allowCustomAspectRatio && !capabilities.aspectRatios.includes(currentRatio)) {
      state.formValues.aspectRatioCustom = currentRatio;
    }

    const currentResolution = String(state.formValues.resolution || "").trim();
    if (resolutionInput && (!currentResolution || !capabilities.resolutions.includes(currentResolution))) {
      state.formValues.resolution = capabilities.defaultResolution;
    }

    if (backgroundInput) {
      const allowedBackgrounds = Array.isArray(capabilities.backgrounds) && capabilities.backgrounds.length
        ? capabilities.backgrounds
        : ["auto", "opaque", "transparent"];
      const currentBackground = String(state.formValues.background || "").trim().toLowerCase();
      state.formValues.background = allowedBackgrounds.includes(currentBackground)
        ? currentBackground
        : (capabilities.defaultBackground || "auto");
    }
    return true;
  }

  async function persistThirdPartyLastSelection() {
    const state = modules.state.state;
    if (!modules.state.isThirdPartyApp(state.currentApp)) return;
    collectFormValuesFromDom();
    const snapshot = {
      provider: String(state.thirdPartySettings && state.thirdPartySettings.provider || "grs"),
      channelId: String(state.thirdPartySettings && state.thirdPartySettings.gemini && state.thirdPartySettings.gemini.channelId || ""),
      model: String(state.formValues.model || "").trim(),
      mode: String(state.formValues.mode || "").trim(),
      aspectRatio: String(state.formValues.aspectRatio || state.formValues.aspectRatioCustom || "").trim(),
      aspectRatioCustom: String(state.formValues.aspectRatioCustom || "").trim(),
      resolution: String(state.formValues.resolution || "").trim(),
      background: String(state.formValues.background || "").trim(),
      layer: state.formValues.layer === true,
      layer_max_count: String(state.formValues.layer_max_count || "").trim(),
      ...Object.fromEntries([
        "speed", "quality", "style", "model_version", "response_format",
        "stylize", "chaos", "weird", "imageWeight", "qualityValue", "seed", "tile"
      ].filter((key) => state.formValues[key] !== undefined).map((key) => [key, state.formValues[key]]))
    };
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.THIRD_PARTY_LAST_SELECTION, JSON.stringify(snapshot));
    const normalizedCurrent = modules.state.normalizeThirdPartySettings(state.thirdPartySettings);
    const descriptor = modules.state.getThirdPartyProviderDescriptor(normalizedCurrent);
    const activeConfig = descriptor.config;
    if (activeConfig) {
      activeConfig.selectedModel = snapshot.model || activeConfig.selectedModel;
      activeConfig.aspectRatio = snapshot.aspectRatio || activeConfig.aspectRatio;
      activeConfig.resolution = snapshot.resolution || activeConfig.resolution;
      if (descriptor.id === "gemini") {
        normalizedCurrent.gemini.channels[normalizedCurrent.gemini.channelId] = { ...activeConfig };
      } else {
        normalizedCurrent.grs = { ...normalizedCurrent.grs, ...activeConfig };
      }
      const thirdPartySettings = modules.state.normalizeThirdPartySettings(normalizedCurrent);
      state.thirdPartySettings = thirdPartySettings;
      await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.THIRD_PARTY_SETTINGS, JSON.stringify(thirdPartySettings));
      await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.THIRD_PARTY_GRS_API_KEY, thirdPartySettings.grs.apiKey || "");
      await modules.runtime.storageSetItem(
        modules.state.STORAGE_KEYS.THIRD_PARTY_GEMINI_API_KEYS,
        JSON.stringify(Object.fromEntries(
          Object.entries(thirdPartySettings.gemini.channels || {}).map(([channelId, config]) => [channelId, String(config && config.apiKey || "")])
        ))
      );
    }
  }

  function normalizeRunningHubInstanceType(value) {
    const normalized = String(value || "").trim().toLowerCase();
    return normalized === "plus" ? "plus" : "";
  }

  function buildRunPayload(options = {}) {
    const state = modules.state.state;
    collectFormValuesFromDom();
    if (modules.state.isThirdPartyApp(state.currentApp)) {
      return buildThirdPartyRunPayload();
    }
    const currentAppId = modules.state.resolveAppId(state.currentApp);
    const instanceType = normalizeRunningHubInstanceType(options.instanceType);
    const payload = {
      appId: currentAppId,
      appName: state.currentApp ? state.currentApp.name : "",
      app: state.currentApp
        ? {
            id: state.currentApp.id,
            appId: currentAppId,
            name: state.currentApp.name,
            inputs: Array.isArray(state.currentApp.inputs) ? state.currentApp.inputs : []
          }
        : null,
      apiKey: state.settings.apiKey || "",
      region: state.settings.runningHubRegion,
      inputs: normalizePayloadInputs(state.currentApp, state.formValues),
      settings: {
        pollInterval: state.settings.pollInterval,
        timeout: state.settings.timeout,
        maxConcurrentTasks: state.settings.maxConcurrentTasks,
        ratioOffsetCorrectionEnabled: state.settings.ratioOffsetCorrectionEnabled === true,
        antiModerationUnlocked: state.settings.antiModerationUnlocked === true,
        antiModerationEnabled: state.settings.antiModerationUnlocked === true && state.settings.antiModerationEnabled === true,
        antiModerationColorMode: state.settings.antiModerationColorMode,
        antiModerationFlipVertical: state.settings.antiModerationFlipVertical === true,
        runningHubRegion: state.settings.runningHubRegion
      }
    };
    if (instanceType) payload.instanceType = instanceType;
    state.lastRunPayload = payload;
    return payload;
  }

  function prepareNewApiMidjourneyInputs(inputs) {
    const prompt = String(inputs.prompt || "");
    const options = getMomoVersionOptions(inputs);
    if (options.fromPrompt) delete inputs.model_version;
    if (/(?:^|\s)--(?:ar|aspect)\b/i.test(prompt)) delete inputs.aspectRatio;
    if (/(?:^|\s)--(?:raw|style)\b/i.test(prompt)) delete inputs.style;
    if (!options.hd || /(?:^|\s)--hd\b/i.test(prompt)) delete inputs.quality;
    const references = getMomoMidjourneyReferenceLinks(inputs);
    if (!references.imageUrls.length && !hasImageAsset(inputs.imageUrls)) delete inputs.imageWeight;
    if (!options.depth && references.depthReferenceUrl.length) {
      throw new Error("深度参考需要 V9，请切换版本或移除深度参考。");
    }
    if (!options.detail) delete inputs.qualityValue;
    if (!options.effects) {
      delete inputs.tile;
      delete inputs.weird;
    }
    if (Number(inputs.weird) === 0) delete inputs.weird;
    if (inputs.negativePrompt) inputs.negativePrompt = String(inputs.negativePrompt).replace(/[，、]/g, ", ");
    const maxWeight = options.version === "niji_8" ? 2 : 3;
    if (Number(inputs.imageWeight) < 0 || Number(inputs.imageWeight) > maxWeight) {
      throw new Error(`构图参考强度必须在 0 至 ${maxWeight} 之间。`);
    }
    if (Number(inputs.weird) < 0 || Number(inputs.weird) > 3000) throw new Error("奇异度必须在 0 至 3000 之间。");
    if (Number(inputs.seed) < 0 || Number(inputs.seed) > 4294967295) throw new Error("随机种子必须在 0 至 4294967295 之间。");
  }

  function buildThirdPartyRunPayload(options = {}) {
    const state = modules.state.state;
    const normalized = modules.state.normalizeThirdPartySettings(state.thirdPartySettings);
    if (!options.descriptorOverride) {
      state.thirdPartySettings = normalized;
    }
    const descriptor = options.descriptorOverride || modules.state.getThirdPartyProviderDescriptor(normalized);
    const config = (descriptor && descriptor.config) || {};
    const isGemini = descriptor.id === "gemini";
    const region = isGemini ? "" : modules.state.normalizeGrsRegion(config.region, config.apiUrl);
    const apiUrl = isGemini ? (descriptor.apiUrl || config.apiUrl || "") : modules.state.getGrsApiUrl(region);
    const app = options.app || state.currentApp || modules.state.getThirdPartyApp({ descriptor });
    const inputValues = options.inputs && typeof options.inputs === "object" ? options.inputs : state.formValues;
    const normalizedInputs = normalizePayloadInputs(app, inputValues);
    const selectedModel = String(
      (normalizedInputs && normalizedInputs.model) ||
      (inputValues && inputValues.model) ||
      config.selectedModel ||
      ""
    ).trim();
    const isNewApiMidjourney = isGemini && getMidjourneyProtocol(selectedModel, descriptor.channelId, apiUrl, config.apiFormat) === "newapi-openai-images";
    if (isNewApiMidjourney) {
      if (!config.imageModels?.some(model => /^midjourney$/i.test(model))) {
        throw new Error("请先在第三方支持刷新模型列表，确认当前 NewAPI 账号可用 midjourney。");
      }
      if (app.newApiMidjourney) prepareNewApiMidjourneyInputs(normalizedInputs);
    }
    if (isNewApiMidjourney || app.maiguangV9) {
      const allowed = new Set(app.inputs.map(input => input.key));
      for (const key of Object.keys(normalizedInputs)) {
        if (!allowed.has(key)) delete normalizedInputs[key];
      }
    }
    const payload = {
      provider: descriptor.id,
      providerLabel: descriptor.label,
      channelId: descriptor.channelId,
      adapter: isGemini ? "gemini-generate-content" : config.adapter || "grs-image-generate",
      region,
      apiUrl,
      appId: options.appId || modules.state.THIRD_PARTY_APP_ID,
      appName: options.appName || "第三方 API",
      app,
      apiKey: config.apiKey || "",
      inputs: normalizedInputs,
      settings: {
        pollInterval: state.settings.pollInterval,
        timeout: state.settings.timeout,
        maxConcurrentTasks: state.settings.maxConcurrentTasks,
        // MJ references guide a new composition, not a pixel-aligned edit of a primary image.
        ratioOffsetCorrectionEnabled: !app.newApiMidjourney && !app.maiguangV9 && state.settings.ratioOffsetCorrectionEnabled === true,
        antiModerationUnlocked: state.settings.antiModerationUnlocked === true,
        antiModerationEnabled: state.settings.antiModerationUnlocked === true && state.settings.antiModerationEnabled === true,
        antiModerationColorMode: state.settings.antiModerationColorMode,
        antiModerationFlipVertical: state.settings.antiModerationFlipVertical === true
      },
      config: {
        region,
        apiUrl,
        apiKey: config.apiKey || "",
        apiFormat: config.apiFormat || (descriptor.channelId === "google" ? "gemini" : "auto"),
        chatModel: config.chatModel || "",
        selectedModel,
        channelId: descriptor.channelId,
        adapter: isGemini ? "gemini-generate-content" : config.adapter || "grs-image-generate"
      }
    };
    if (options.kind) payload.kind = String(options.kind);
    if (options.generativeFill && typeof options.generativeFill === "object") {
      payload.generativeFill = options.generativeFill;
    }
    state.lastRunPayload = payload;
    return payload;
  }

  function markRunCooldown() {
    runState.runButtonCooldownUntil = Date.now() + RUN_BUTTON_COOLDOWN_MS;
    updateRunButtonState();
    window.setTimeout(() => {
      updateRunButtonState();
    }, RUN_BUTTON_COOLDOWN_MS + 80);
  }

  function getRunnableTaskLimit() {
    return Math.max(1, isLocalQueueEnabled() ? 1 : getMaxConcurrentTasks());
  }

  function scheduleRunSubmissionFlush() {
    if (runSubmissionFlushScheduled) return;
    runSubmissionFlushScheduled = true;
    window.setTimeout(() => {
      runSubmissionFlushScheduled = false;
      flushQueuedTasks();
    }, 0);
  }

  function enqueueRunTaskFlow(payload, sourceDocument) {
    if (
      sourceDocument &&
      payload &&
      payload.app &&
      Array.isArray(payload.app.inputs) &&
      payload.app.inputs.some((field) => isPromptField(field) && String((payload.inputs && payload.inputs[field.key]) || "").includes(`${grayInstruction}。`))
    ) {
      sourceDocument = { ...sourceDocument, relightGrayLayer: true };
    }
    const localTaskId = createLocalTaskId();
    const providerLabel = getTaskProviderLabel(payload);
    upsertRunningTask({
      taskId: localTaskId,
      logContext: {
        runId: localTaskId,
        provider: providerLabel,
        region: providerLabel === "RunningHub" ? payload.region : "",
        appName: payload.appName,
        appId: payload.appId,
        model: isThirdPartyRunPayload(payload) ? payload.inputs?.model || payload.config?.selectedModel : "",
        batch: payload._batchTotal > 1 ? `${payload._batchIndex}/${payload._batchTotal}` : ""
      },
      remoteTaskId: "",
      provider: payload.provider || "",
      channelId: payload.channelId || "",
      kind: payload.kind || "",
      region: payload.region,
      apiUrl: payload.apiUrl || (payload.config && payload.config.apiUrl) || "",
      apiKey: payload.apiKey,
      queueMode: "local",
      appName: payload.appName,
      status: "queued",
      detail: `本地排队中，等待前面的 ${providerLabel} 任务完成后自动上传。`,
      sourceDocument,
      createdAt: Date.now(),
      submittedAt: 0
    });
    // Later batch-mode switches must not change where an already queued result goes.
    const willAutoPlace = modules.state.state.settings?.autoReturnToPhotoshop !== false &&
      !(isComfyRunPayload(payload) && payload.autoReturnToPhotoshop === false);
    submissions.enqueue(localTaskId, { payload, sourceDocument, willAutoPlace });
    logTask(localTaskId, "queue", `任务已加入本地队列：${payload.appName || payload.appId || "未命名任务"}`, "info");
    scheduleRunSubmissionFlush();
    return localTaskId;
  }

  function flushQueuedTasks() {
    const queued = submissions.takeAvailable(getRunnableTaskLimit(), getActiveRunningTasks(), getLocalQueuedTasks());
    queued.forEach(({ localTaskId, payload, sourceDocument, willAutoPlace }) => {
      void startRunTaskFlow(payload, sourceDocument, { localTaskId, willAutoPlace })
        .catch((error) => {
          logTask(localTaskId, "queue", `本地队列任务执行异常：${error.message || error}`, "error", error);
        })
        .finally(() => {
          submissions.remove(localTaskId);
          scheduleRunSubmissionFlush();
        });
    });
    updateRunButtonState();
  }

  async function startRunTaskFlow(payload, sourceDocument, { localTaskId, willAutoPlace }) {
    const isThirdPartyTask = isThirdPartyRunPayload(payload);
    const isComfyTask = isComfyRunPayload(payload);
    const statusLabel = getTaskProviderLabel(payload);
    const tempTaskId = localTaskId;
    let activeTaskId = tempTaskId;
    let activeRemoteTaskId = "";
    let stage = "prepare";
    const submissionAccountSnapshot = isThirdPartyTask ? getThirdPartyAccountSnapshot(payload) : null;
    upsertRunningTask({
      taskId: tempTaskId,
      remoteTaskId: "",
      provider: payload.provider || "",
      channelId: payload.channelId || "",
      model: payload && payload.inputs && payload.inputs.model || payload && payload.config && payload.config.selectedModel || "",
      region: payload.region,
      apiUrl: payload.url || payload.apiUrl || (payload.config && payload.config.apiUrl) || "",
      apiKey: payload.apiKey,
      queueMode: "",
      appName: payload.appName,
      status: "submitting",
      detail: isComfyTask
        ? "正在上传图片并提交到 ComfyUI..."
        : isThirdPartyTask
          ? `正在提交到 ${statusLabel}...`
          : payload.instanceType === "plus"
            ? "正在提交到 RunningHub Plus 模式..."
            : "正在提交到 RunningHub...",
      accountSnapshot: submissionAccountSnapshot,
      sourceDocument,
      createdAt: Date.now(),
      submittedAt: Date.now()
    });

    if (submissionAccountSnapshot && submissionAccountSnapshot.balance == null) {
      void refreshThirdPartyAccountSummary(payload, { quiet: true, force: true });
    }

    try {
      if (!payload._originalPreviewSrc) {
        const origPreview = collectPrimaryInputPreviewSrc(payload);
        if (origPreview) payload = { ...payload, _originalPreviewSrc: origPreview };
      }
      if (payload && payload.settings && payload.settings.antiModerationEnabled === true) {
        if (!modules.antiModeration || typeof modules.antiModeration.prepareRunPayload !== "function") {
          throw new Error("防误审模块未加载，请重启插件后重试");
        }
        const preparedAntiMod = await modules.antiModeration.prepareRunPayload(payload, sourceDocument, {
          resolveRemoteImageSrc: async (url, mimeType) => {
            const resolved = await resolveHostImageSrcForAntiModeration({ outputUrl: url, mimeType });
            return resolved.src || url;
          }
        });
        if (preparedAntiMod.applied) {
          payload = preparedAntiMod.payload;
          sourceDocument = preparedAntiMod.sourceDocument;
          const meta = preparedAntiMod.metadata;
          const modeLabel = modules.antiModeration.getColorModeLabel(meta.colorMode, isEnglish());
          const flipText = meta.flipVertical ? " + 上下翻转" : "";
          logTask(
            tempTaskId,
            "prepare",
            `防误审已应用（${modeLabel}${flipText}）：已处理 ${meta.transformedInputKeys.length} 项图像输入，返图后将自动反向还原。`,
            "info"
          );
          upsertRunningTask({
            taskId: tempTaskId,
            sourceDocument,
            detail: `防误审预处理完成，正在提交到 ${statusLabel}...`
          });
        } else if (preparedAntiMod.reason === "no-image-inputs") {
          logTask(tempTaskId, "prepare", "已开启防误审，但当前任务没有可处理的图像输入，将按原参数运行。", "warn");
        }
      }
      if (!isComfyTask && payload && payload.settings && payload.settings.ratioOffsetCorrectionEnabled === true) {
        if (!modules.ratioOffsetCorrection || typeof modules.ratioOffsetCorrection.prepareRunPayload !== "function") {
          throw new Error("比例偏移修正模块未加载，请重启插件后重试");
        }
        const prepared = await modules.ratioOffsetCorrection.prepareRunPayload(payload, sourceDocument);
        if (prepared.applied) {
          payload = prepared.payload;
          sourceDocument = prepared.sourceDocument;
          const correction = prepared.metadata;
          const retainedPercent = Math.max(0, Math.min(100, Math.round(Number(correction.retainedAreaRatio || 0) * 100)));
          const forcedRatio = correction.forcedAspectRatioValue
            ? `，比例字段已强制为 ${correction.forcedAspectRatioValue}`
            : "，未识别到可写入的 1:1 比例字段，将由工作流根据方形主图决定输出比例";
          logTask(tempTaskId, "prepare",
            `比例偏移修正已应用：${correction.originalWidth}x${correction.originalHeight} -> ${correction.squareSize}x${correction.squareSize}，裁回后保留约 ${retainedPercent}% 有效面积${forcedRatio}。`,
            correction.forcedAspectRatioValue ? "info" : "warn"
          );
          upsertRunningTask({
            taskId: tempTaskId,
            sourceDocument,
            detail: `比例偏移修正完成，正在提交到 ${statusLabel}...`
          });
        } else if (prepared.reason === "missing-primary-image") {
          logTask(tempTaskId, "prepare", "已开启比例偏移修正，但当前任务没有可处理的主图，任务将按原参数运行。", "warn");
        }
      }
      stage = "submit";
      const source = isComfyTask ? "" : `${statusLabel}${payload.instanceType === "plus" ? " Plus" : ""} · `;
      logTask(tempTaskId, stage,
        `${source}${payload.appName || payload.appId} · ${Object.keys(payload.inputs || {}).length} 项输入`,
        "info"
      );

      const submitMethod = isComfyTask
        ? "comfyui.submitTask"
        : isThirdPartyTask
          ? getThirdPartyHostMethod(payload, "submitTask")
          : "runninghub.submitTask";
      const pollMethod = isComfyTask
        ? "comfyui.pollTask"
        : isThirdPartyTask
          ? getThirdPartyHostMethod(payload, "pollTask")
          : "runninghub.pollTask";
      const submitPayload = isThirdPartyTask ? { ...payload, requestId: tempTaskId } : payload;
      const taskTimeoutMs = isThirdPartyTask
        ? getThirdPartyGenerationTimeoutMs(payload)
        : Number(payload.settings.timeout || 180) * 1000;
      const grsUploadBudgetMs = payload.provider === "grs"
        ? [payload.inputs?.mainImage, payload.inputs?.referenceImage].filter((image) =>
            image && !String(image.url || "").trim() && (image.dataUrl || image.base64)
          ).length * 2 * GRS_UPLOAD_REQUEST_TIMEOUT_MS
        : 0;
      const submitResult = await modules.runtime.callHost(submitMethod, [submitPayload], {
        timeoutMs: Math.max(10000, taskTimeoutMs + grsUploadBudgetMs + 5000)
      });

      if (isComfyTask && submitResult && modules.comfyui) {
        if (submitResult.seedUpdates) modules.comfyui.applySeedUpdates(submitResult.seedUpdates);
        if (typeof modules.comfyui.onTaskSubmitted === "function") {
          modules.comfyui.onTaskSubmitted(submitResult, payload);
        }
      }

      const remoteTaskId = String(submitResult.taskId || "").trim();
      activeTaskId = remoteTaskId || tempTaskId;
      activeRemoteTaskId = remoteTaskId;
      stage = "run";
      replaceRunningTaskId(tempTaskId, {
        taskId: remoteTaskId,
        remoteTaskId,
        queueMode: "",
        appName: payload.appName,
        status: isThirdPartyTask ? "running" : submitResult.status === "running" ? "remote-running" : "queued",
        detail: `任务已提交，正在等待 ${statusLabel} 返回结果。`,
        sourceDocument,
        submittedAt: Date.now()
      });
      logTask(activeTaskId, "submit",
        isComfyTask && submitResult.uploadReusedCount > 0
          ? `任务已提交：${remoteTaskId}（复用已上传图片 ${submitResult.uploadReusedCount} 张）`
          : `任务已提交：${remoteTaskId}`,
        "success"
      );
      submissions.remove(tempTaskId);
      scheduleRunSubmissionFlush();

      if (isNewApiMidjourneyImageTask(payload)) {
        registerMomoTask(remoteTaskId, payload);
        startTaskStatusTracking(remoteTaskId, payload, sourceDocument, willAutoPlace);
        return;
      }

      const pollArgs = isComfyTask
        ? [{
            url: payload.url,
            taskId: remoteTaskId,
            outputNodeId: String(submitResult.outputNodeId || payload.outputNodeId || ""),
            includeTempOutputs: payload.includeTempOutputs === true,
            timeout: Number(payload.settings && payload.settings.timeout) || 600
          }]
        : [isThirdPartyTask ? { ...payload, taskId: remoteTaskId } : { apiKey: payload.apiKey, taskId: remoteTaskId, region: payload.region, settings: payload.settings }];

      let pollResult = await modules.runtime.callHost(
        pollMethod,
        pollArgs,
        { timeoutMs: taskTimeoutMs + 65000 }
      );

      if (pollResult && pollResult.failed) {
        const finishedAt = Date.now();
        const failedMessage = normalizeTaskFailureMessage(String(pollResult.message || "任务执行失败").trim(), {
          provider: payload.provider || "",
          channelId: payload.channelId || "",
          model: payload.inputs && payload.inputs.model || payload.config && payload.config.selectedModel || "",
          appName: payload.appName,
          errorCode: pollResult.errorCode,
          httpStatus: pollResult.httpStatus,
          platformErrorMessage: pollResult.errorMessage
        });
        const failureLabel = getTaskFailureLabel({
          status: pollResult.status || "failed",
          errorMessage: failedMessage,
          detail: failedMessage
        });
        upsertRunningTask({
          taskId: remoteTaskId,
          remoteTaskId,
          appName: payload.appName,
          status: "failed",
          detail: failedMessage,
          errorMessage: failedMessage,
          errorCode: pollResult.errorCode,
          httpStatus: pollResult.httpStatus,
          platformErrorMessage: pollResult.errorMessage,
          platformErrorRaw: pollResult.result,
          charge: pollResult.charge,
          balanceCharge: pollResult.balanceCharge,
          coinsCharge: pollResult.coinsCharge,
          pointsCharge: pollResult.pointsCharge,
          chargePending: pollResult.chargePending,
          chargeDisplay: pollResult.chargeDisplay,
          failureLabel,
          sourceDocument,
          finishedAt
        });
        logTask(remoteTaskId, "run", failedMessage, "error", pollResult);
        if (isThirdPartyTask) {
          scheduleThirdPartyTaskChargeRefresh(remoteTaskId, payload);
        } else if (!isComfyTask) {
          scheduleAccountSummaryRefresh();
        } else if (modules.comfyui && typeof modules.comfyui.onTaskEnded === "function") {
          modules.comfyui.onTaskEnded({
            taskId: remoteTaskId,
            status: "failed",
            message: failedMessage,
            nodeTimings: pollResult.nodeTimings
          });
        }
        return;
      }

      if (pollResult && pollResult.timedOut) {
        const timeoutDetail = pollResult.stillRunning
          ? `本地等待超时，但 ${statusLabel} 状态仍为 ${pollResult.status || "RUNNING"}，已切换为后台追踪。`
          : `本地等待超时，当前状态：${pollResult.status || "未知"}。已切换为后台追踪继续确认。`;
        upsertRunningTask({
          taskId: remoteTaskId,
          remoteTaskId,
          appName: payload.appName,
          status: pollResult.stillRunning ? "remote-running" : "tracking",
          detail: timeoutDetail,
          sourceDocument
        });
        logTask(remoteTaskId, "tracking", timeoutDetail, "warn", pollResult, "tracking");
        startTaskStatusTracking(remoteTaskId, payload, sourceDocument, willAutoPlace);
        return;
      }

      pollResult = await restoreAntiModerationResult(pollResult, payload, sourceDocument, remoteTaskId);
      const completedAt = Date.now();
      const taskOutputs = Array.isArray(pollResult && pollResult.outputs) ? pollResult.outputs : [];
      const taskOrigPreview = String((payload && payload._originalPreviewSrc) || collectPrimaryInputPreviewSrc(payload) || "");
      const taskPromptSummary = extractPromptSummaryFromPayload(payload);
      upsertRunningTask({
        taskId: remoteTaskId,
        remoteTaskId,
        appName: payload.appName,
        status: willAutoPlace ? "placing" : "succeeded",
        galleryPlaced: false,
        detail: willAutoPlace
          ? "任务已完成，结果已返回，准备贴回 Photoshop。"
          : `生成完成（共 ${taskOutputs.length || 1} 张），点击缩略图可对比挑图，或直接点「贴回」。`,
        taskCostTime: pollResult && pollResult.taskCostTime,
        charge: pollResult && pollResult.charge,
        balanceCharge: pollResult && pollResult.balanceCharge,
        coinsCharge: pollResult && pollResult.coinsCharge,
        pointsCharge: pollResult && pollResult.pointsCharge,
        chargePending: pollResult && pollResult.chargePending,
        chargeDisplay: pollResult && pollResult.chargeDisplay,
        outputUrl: String(pollResult.outputUrl || "").trim(),
        dataUrl: String(pollResult.dataUrl || "").trim(),
        previewDataUrl: String(pollResult.previewDataUrl || "").trim(),
        filePath: String(pollResult.filePath || "").trim(),
        outputs: taskOutputs,
        livePreviewDataUrl: "",
        nodeTimings: Array.isArray(pollResult && pollResult.nodeTimings) ? pollResult.nodeTimings : undefined,
        originalPreviewSrc: taskOrigPreview,
        promptSummary: taskPromptSummary,
        resultImage: pollResult.resultImage && typeof pollResult.resultImage === "object" ? pollResult.resultImage : null,
        sourceDocument,
        finishedAt: completedAt
      });
      hydrateTaskOutputPreviews(remoteTaskId, taskOutputs);
      if (isThirdPartyTask) {
        scheduleThirdPartyTaskChargeRefresh(remoteTaskId, payload);
      } else if (!isComfyTask) {
        scheduleAccountSummaryRefresh();
      }
      setLastResult({
        appName: payload.appName,
        sourceDocument,
        outputUrl: pollResult.outputUrl,
        dataUrl: pollResult.dataUrl,
        filePath: pollResult.filePath,
        resultImage: pollResult.resultImage,
        taskId: remoteTaskId
      });
      if (isComfyTask && modules.comfyui && typeof modules.comfyui.recordTaskResults === "function") {
        modules.comfyui.recordTaskResults(remoteTaskId, taskOutputs, sourceDocument, {
          returned: false,
          taskCostTime: pollResult && pollResult.taskCostTime,
          nodeTimings: pollResult && pollResult.nodeTimings
        });
      }
      if (isComfyTask && modules.comfyui && typeof modules.comfyui.onTaskEnded === "function") {
        modules.comfyui.onTaskEnded({
          taskId: remoteTaskId,
          status: "succeeded",
          taskCostTime: pollResult && pollResult.taskCostTime,
          nodeTimings: pollResult && pollResult.nodeTimings
        });
      }
      recordResultToGallery({
        appName: payload.appName,
        sourceDocument,
        outputUrl: pollResult.outputUrl,
        dataUrl: pollResult.dataUrl,
        previewDataUrl: pollResult.previewDataUrl,
        filePath: pollResult.filePath,
        outputs: taskOutputs,
        resultImage: pollResult.resultImage,
        taskId: remoteTaskId
      }, payload, { returned: false, deferRemoteThumbnail: willAutoPlace });
      logTask(remoteTaskId, "run", `任务已完成，已取得${pollResult.filePath ? "宿主临时文件" : pollResult.dataUrl ? "内联图片" : "结果地址"}。`, "success");
      if (modules.promptHistory && typeof modules.promptHistory.recordSuccessfulRun === "function") {
        if (isComfyTask && payload && Array.isArray(payload._promptHistoryInputs) && payload._promptHistoryInputs.length > 0) {
          await modules.promptHistory.recordSuccessfulRun({
            appId: payload.appId,
            appName: payload.appName,
            app: { inputs: payload._promptHistoryInputs },
            inputs: payload._promptHistoryValues || {}
          });
        } else if (!isComfyTask) {
          await modules.promptHistory.recordSuccessfulRun(payload);
        }
      }
      if (!willAutoPlace) {
        upsertRunningTask({
          taskId: remoteTaskId,
          remoteTaskId,
          appName: payload.appName,
          status: "succeeded",
          galleryPlaced: false,
          detail: `生成完成（共 ${taskOutputs.length || 1} 张），点击缩略图可对比挑图，或直接点「贴回」。`,
          placementRetryable: false,
          placementErrorType: "",
          placementRetryAt: 0,
          placementRetryCount: 0
        });
        return;
      }
      let placementResponse = null;
      try {
        placementResponse = await autoPlaceTaskOutputs({
          appName: payload.appName,
          sourceDocument,
          outputUrl: pollResult.outputUrl,
          dataUrl: pollResult.dataUrl,
          filePath: pollResult.filePath,
          outputs: Array.isArray(pollResult && pollResult.outputs) ? pollResult.outputs : [],
          resultImage: pollResult.resultImage,
          taskId: remoteTaskId
        }, payload);
        if (placementResponse && placementResponse.queued) {
          upsertRunningTask({
            taskId: remoteTaskId,
            remoteTaskId,
            appName: payload.appName,
            status: placementResponse.phase === "download" ? "downloading" : "placing",
            detail: placementResponse.message || "返图暂未成功，稍后会自动继续。",
            placementErrorType: placementResponse.phase === "download" ? "result-download" : "photoshop-busy"
          });
          return;
        }
      } catch (placementError) {
        markAutoPlacementFailed(remoteTaskId, placementError, { appName: payload.appName });
        return;
      }
      if (isComfyTask && modules.comfyui && typeof modules.comfyui.markTaskResultsReturned === "function") {
        modules.comfyui.markTaskResultsReturned(remoteTaskId);
      }
      if (modules.resultGallery && typeof modules.resultGallery.markTaskReturned === "function") {
        modules.resultGallery.markTaskReturned(remoteTaskId, true);
      }
      modules.resultGallery?.resumeDeferredThumbnails?.(remoteTaskId);
      const placedIndices = new Set(Array.isArray(placementResponse && placementResponse.placedIndices) ? placementResponse.placedIndices : []);
      const latestTask = Array.isArray(modules.state?.state?.runningTasks)
        ? modules.state.state.runningTasks.find((t) => String(t.taskId || "") === remoteTaskId || String(t.remoteTaskId || "") === remoteTaskId)
        : null;
      const latestOutputs = Array.isArray(latestTask?.outputs) && latestTask.outputs.length === taskOutputs.length
        ? latestTask.outputs
        : taskOutputs;
      const placedOutputs = latestOutputs.map((entry, idx) =>
        entry && typeof entry === "object"
          ? { ...entry, placed: entry.placed === true || placedIndices.has(idx) || Boolean(placementResponse && placementResponse.placed) }
          : entry
      );
      upsertRunningTask({
        taskId: remoteTaskId,
        remoteTaskId,
        appName: payload.appName,
        status: "succeeded",
        galleryPlaced: Boolean(placementResponse && placementResponse.placed),
        outputs: placedOutputs.length > 0 ? placedOutputs : undefined,
        detail:
          Number(placementResponse && placementResponse.placedCount) > 1
            ? `任务已完成，并已自动贴回 ${placementResponse.placedCount} 张结果到 Photoshop${placementResponse.documentId ? ` 文档 #${placementResponse.documentId}` : ""}。`
            : placementResponse && placementResponse.documentId
              ? `任务已完成，并已自动贴回 Photoshop 文档 #${placementResponse.documentId}${placementResponse.blendMatch && placementResponse.blendMatch.ok ? "，对齐与校色完成" : ""}${placementResponse.detailTransfer && placementResponse.detailTransfer.ok !== false ? "，细节迁移完成" : ""}。`
              : placementResponse && placementResponse.placed
                ? "任务已完成，并已自动贴回 Photoshop。"
                : modules.runtime.isPluginRuntime()
                  ? "任务已完成，但 Photoshop 未返回有效的贴回确认。"
                  : "任务已完成，浏览器预览模式不会自动贴回 Photoshop。",
        placementRetryable: false,
        placementErrorType: "",
        placementRetryAt: 0,
        placementRetryCount: 0
      });
    } catch (error) {
      const message = error && error.message ? error.message : String(error || "任务执行失败");
      const rawMessage = String(message).trim();
      const normalizedMessage = normalizeTaskFailureMessage(rawMessage, {
        provider: payload.provider || "",
        channelId: payload.channelId || "",
        model: payload.inputs && payload.inputs.model || payload.config && payload.config.selectedModel || "",
        appName: payload.appName,
        errorCode: error && error.errorCode,
        httpStatus: error?.httpStatus,
        platformErrorMessage: error && error.errorMessage
      });
      const cancelled = /cancel|中断|取消/i.test(rawMessage);
      if (activeRemoteTaskId && !cancelled && !isComfyTask && isTransientTaskErrorMessage(rawMessage)) {
        const retryDetail = `网络波动或状态查询暂不可用：${normalizedMessage}。已保留 taskId，并切换为后台追踪继续确认 ${statusLabel} 结果。`;
        upsertRunningTask({
          taskId: activeTaskId,
          remoteTaskId: activeRemoteTaskId,
          appName: payload.appName,
          status: "tracking",
          detail: retryDetail,
          errorMessage: "",
          sourceDocument
        });
        logTask(activeTaskId, "tracking", retryDetail, "warn", error, "tracking");
        startTaskStatusTracking(activeRemoteTaskId, payload, sourceDocument, willAutoPlace);
        return;
      }
      const failureLabel = getTaskFailureLabel({
        status: cancelled ? "cancelled" : "failed",
        errorMessage: normalizedMessage,
        detail: normalizedMessage
      });
      if (cancelled && activeRemoteTaskId) {
        stopTaskStatusTracking(activeRemoteTaskId);
        pendingAutoPlacements.delete(activeRemoteTaskId);
      }
      upsertRunningTask({
        taskId: activeTaskId,
        remoteTaskId: activeRemoteTaskId,
        appName: payload.appName,
        status: cancelled ? "cancelled" : "failed",
        detail: cancelled ? "任务已取消。" : normalizedMessage,
        errorMessage: cancelled ? "" : normalizedMessage,
        errorCode: cancelled ? null : error?.errorCode,
        httpStatus: cancelled ? 0 : error?.httpStatus,
        platformErrorMessage: cancelled ? "" : error?.errorMessage,
        platformErrorRaw: cancelled ? null : error?.raw,
        livePreviewDataUrl: "",
        failureLabel,
        sourceDocument,
        finishedAt: Date.now()
      });
      if (isComfyTask && modules.comfyui && typeof modules.comfyui.onTaskEnded === "function") {
        modules.comfyui.onTaskEnded({
          taskId: activeRemoteTaskId || activeTaskId,
          status: cancelled ? "cancelled" : "failed",
          message: cancelled ? "已中止" : normalizedMessage
        });
      }
      if (isThirdPartyTask) {
        void refreshThirdPartyAccountSummary(payload, { quiet: true, force: true });
      } else if (!isComfyTask) {
        scheduleAccountSummaryRefresh();
      }
      logTask(activeTaskId, cancelled ? "cancel" : stage,
        stage === "prepare" ? rawMessage : normalizedMessage, cancelled ? "warn" : "error", error);
    }
  }

  async function captureSubmissionDestination(payload, app, values, fallback = null) {
    const thirdParty = isThirdPartyRunPayload(payload);
    const main = values && values.mainImage;
    const captured = resolveSourceDocumentFromImageInputs(app, thirdParty ? { mainImage: main } : values);
    const target = captured || fallback || captureSourceDocumentInfo();
    const ratio = String((payload && payload.inputs && payload.inputs.aspectRatio) || "");
    const isIrregular = Boolean(captured && captured.generativeFill);
    const blendMatch = thirdParty && !isIrregular && modules.blendMatch && typeof modules.blendMatch.getSettings === "function"
      ? { ...modules.blendMatch.getSettings() }
      : null;
    const bounds = (captured && captured.generativeFill && captured.generativeFill.contextBounds) || (captured && captured.selectionBounds) || getDocumentCanvasBounds(captured);
    const preview = !isIrregular && captured && blendMatch && blendMatch.autoEnabled ? getImageAssetPreviewSrc(main) : "";
    const [doc, reference] = await Promise.all([target, samplePlacementReference(preview, bounds).catch(() => null)]);
    return thirdParty && doc && doc.hasActiveDocument
      ? { ...doc, thirdPartyPlacement: { ratio, blendMatch, reference } }
      : doc;
  }

  // Cover the entire asynchronous capture, including the period before cooldown starts.
  async function prepareSubmission(prepare) {
    if (runState.preparingSubmission) return;
    runState.preparingSubmission = true;
    try {
      updateRunButtonState();
      return await prepare();
    } finally {
      runState.preparingSubmission = false;
      updateRunButtonState();
    }
  }

  function runCurrentWorkspaceTask(options = {}) {
    return prepareSubmission(() => prepareWorkspaceTask(options));
  }

  async function prepareWorkspaceTask(options) {
    if (runState.captureInProgress) throw new Error("正在捕获图像，请等待图像完成后再运行。");
    if (modules.state.state.workspaceMode === "comfyui") {
      if (!modules.comfyui || typeof modules.comfyui.buildComfyRunPayload !== "function") {
        throw new Error("ComfyUI 桥接模块未加载");
      }
      if (!canAcceptQueuedSubmission()) {
        throw new Error(`已达到最大并发数 ${getMaxConcurrentTasks()}，请等待部分任务完成后再继续发送。`);
      }
      if (isRunCooldownActive()) {
        throw new Error("请不要短时间连续点击运行按钮，稍后再试。");
      }
      clearLastResult();
      const batchCount = getCurrentBatchDrawCount();
      const { payload, sourceDocument } = await modules.comfyui.buildComfyRunPayload();
      markRunCooldown();
      const batchGroupId = batchCount > 1 ? modules.runtime.createId("batch") : "";
      for (let i = 0; i < batchCount; i += 1) {
        const taskPayload = {
          ...payload,
          editedValues: { ...(payload.editedValues || {}) },
          _batchGroupId: batchGroupId,
          _batchIndex: i + 1,
          _batchTotal: batchCount
        };
        // For multi-batch runs, automatically randomize/vary seeds on subsequent batch entries when seed is fixed
        if (i > 0 && modules.comfyui && typeof modules.comfyui.varyBatchSeeds === "function") {
          modules.comfyui.varyBatchSeeds(taskPayload.editedValues, i);
        }
        enqueueRunTaskFlow(taskPayload, sourceDocument);
      }
      return;
    }
    validateRunPayload();
    clearLastResult();
    const payload = buildRunPayload(options);
    if (payload.instanceType === "plus" && modules.state.state.settings.plusModeEnabled !== true) {
      throw new Error("请先在设置页高级设置中开启 Plus 模式。");
    }
    const batchCount = getCurrentBatchDrawCount();
    const originalPreviewSrc = collectPrimaryInputPreviewSrc(payload);
    if (!modules.runtime.isPluginRuntime()) {
      modules.ui.logToWorkspace(
        `浏览器预览模式已生成任务负载（×${batchCount}）：provider=${payload.provider || "runninghub"} appId=${payload.appId} inputCount=${Object.keys(payload.inputs || {}).length}`,
        "info"
      );
      if (modules.resultGallery && typeof modules.resultGallery.generateDemoBatch === "function") {
        const engine = isThirdPartyRunPayload(payload) ? "thirdParty" : "runninghub";
        const demoAppName = payload.appName || modules.state.getAppDisplayName(modules.state.state.currentApp);
        const demoItems = await modules.resultGallery.generateDemoBatch({
          count: batchCount,
          appName: demoAppName,
          engine,
          promptSummary: extractPromptSummaryFromPayload(payload),
          originalPreviewSrc
        });
        const autoReturnDemo = modules.state?.state?.settings?.autoReturnToPhotoshop !== false;
        demoItems.forEach((item, idx) => {
          upsertRunningTask({
            taskId: item.taskId,
            remoteTaskId: item.taskId,
            provider: isThirdPartyRunPayload(payload) ? payload.provider || "grs" : "runninghub",
            appName: demoAppName,
            status: "succeeded",
            galleryPlaced: autoReturnDemo,
            dataUrl: item.dataUrl,
            originalPreviewSrc: item.originalPreviewSrc,
            promptSummary: item.promptSummary,
            detail: autoReturnDemo
              ? `[演示] ${item.label || `候选 #${idx + 1}`} 已模拟贴回，点击左侧缩略图可卷帘对比。`
              : `[演示] ${item.label || `候选 #${idx + 1}`} 已生成待挑选，点击缩略图对比或点「贴回」。`,
            createdAt: Date.now() - 8000 - idx * 500,
            finishedAt: Date.now()
          });
          if (autoReturnDemo && modules.resultGallery && typeof modules.resultGallery.markItemReturned === "function") {
            modules.resultGallery.markItemReturned(item.id, true);
          }
        });
        if (demoItems.length > 0) {
          modules.ui.logToWorkspace(
            `[V3.1 演示] 已生成 ${demoItems.length} 条融合任务卡片，点击卡片缩略图或顶部「${demoItems.length >= 2 ? "宫格挑卡" : "大图对比"}」体验卷帘对比、同步缩放与图生图接力。`,
            "success"
          );
        }
      }
      return;
    }
    if (!payload.apiKey) {
      if (isThirdPartyRunPayload(payload)) throw new Error(`请先在第三方支持中配置 ${getTaskProviderLabel(payload)} API Key`);
      throw new Error("请先在设置页保存 RunningHub API Key");
    }
    if (!payload.appId) throw new Error("当前应用缺少有效的 appId，请到设置页重新保存该应用后再运行");
    if (!canAcceptQueuedSubmission()) {
      throw new Error(`已达到最大并发数 ${getMaxConcurrentTasks()}，请等待部分任务完成后再继续发送。`);
    }
    if (isRunCooldownActive()) {
      throw new Error("请不要短时间连续点击运行按钮，稍后再试。");
    }

    markRunCooldown();
    const [sourceDocument] = await Promise.all([
      captureSubmissionDestination(payload, modules.state.state.currentApp, modules.state.state.formValues),
      persistThirdPartyLastSelection()
    ]);
    const batchGroupId = batchCount > 1 ? modules.runtime.createId("batch") : "";
    for (let i = 0; i < batchCount; i += 1) {
      const taskPayload = {
        ...payload,
        _originalPreviewSrc: originalPreviewSrc,
        _batchGroupId: batchGroupId,
        _batchIndex: i + 1,
        _batchTotal: batchCount
      };
      enqueueRunTaskFlow(taskPayload, sourceDocument);
    }
  }

  return {
    updateThirdPartyDynamicOptions, buildRunPayload, buildThirdPartyRunPayload, markRunCooldown,
    getRunnableTaskLimit, scheduleRunSubmissionFlush, enqueueRunTaskFlow, flushQueuedTasks,
    captureSubmissionDestination, prepareSubmission, runCurrentWorkspaceTask
  };
}
