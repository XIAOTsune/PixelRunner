import {
  GRS_CHAT_MODEL_IDS,
  GRS_IMAGE_MODEL_IDS,
  GRS_REGIONS,
  getGrsApiUrl,
  getGrsImageModelCapabilities,
  getGrsImageModelLabel,
  getGrsRegionConfig,
  isGrsGptImageModel as isSharedGrsGptImageModel,
  isGrsNanoBananaModel as isSharedGrsNanoBananaModel,
  normalizeGrsModelId as normalizeSharedGrsModelId,
  normalizeGrsRegion
} from "../shared/grs-config.js";
import {
  CUSTOM_API_FORMATS,
  DEFAULT_GEMINI_SETTINGS,
  GEMINI_ASPECT_RATIOS,
  GEMINI_BACKGROUND_OPTIONS,
  GEMINI_BANANA3_RESOLUTIONS,
  GEMINI_CHANNEL_PRESETS,
  GEMINI_CHAT_MODEL_IDS,
  GEMINI_IMAGE_MODEL_IDS,
  GEMINI_RESOLUTIONS,
  MOMO_SERVICE_ENDPOINTS,
  MOMO_DEFAULT_API_URL,
  getGeminiChannelModelDefaults,
  getGeminiChannelPreset,
  getGeminiImageModelCapabilities,
  getMidjourneyProtocol,
  isBanana3Model,
  isMaiguangLayeredBanana3Model,
  isMidjourneyModel,
  isMomoChannel,
  isOfficialGoogleGeminiChannel,
  isPureGeminiProtocol,
  normalizeCustomApiFormat,
  normalizeGeminiBackground,
  normalizeGeminiChannelId,
  normalizeGeminiSettings,
  normalizeMomoEndpoint,
  normalizeMomoModelId
} from "../shared/gemini-config.js";
import { pickLocaleText } from "../shared/i18n.js";
import { CAPTURE_RESOLUTION_LIMITS } from "../shared/capture-resolution.js";

(function initStateModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});

  const STORAGE_KEYS = {
    API_KEY: "rh_api_key",
    API_PROFILES: "pixelrunner.runninghub.apiProfiles.v1",
    SETTINGS: "rh_settings",
    APPS: "rh_ai_apps_v2",
    PROMPT_TEMPLATES: "rh_prompt_templates",
    PROMPT_TEMPLATE_CATEGORIES: "pixelrunner.promptTemplateCategories.v1",
    PROMPT_HISTORY: "pixelrunner.promptHistory.v1",
    PROMPT_BUNDLES: "pixelrunner.promptBundles.v1",
    ACTIVE_PROMPT_BUNDLE: "pixelrunner.activePromptBundle.v1",
    LEGACY_APPS: ["rh_ai_apps", "rh_ai_apps_v1", "ai_apps", "runninghub_ai_apps"],
    CURRENT_APP_ID: "pixelrunner.current_app_id",
    APP_FORM_VALUES: "pixelrunner.appFormValues.v1",
    WORKSPACE_MODE: "pixelrunner.workspaceMode",
    QUICK_ENTRIES: "pixelrunner.quickEntries.v1",
    WORKSPACE_INIT: "pixelrunner.workspace.initialized.v1",
    WORKSPACE_BACKUP: "pixelrunner.workspace.backup.v1",
    BUILTIN_BUNDLE_MARKER: "pixelrunner.builtinBundle.v1",
    SOUND_ENABLED: "pixelrunner.sound_enabled",
    SOUND_VOLUME: "pixelrunner.sound_volume",
    SOUND_MUTED: "pixelrunner.sound_muted",
    SOUND_PRESET: "pixelrunner.sound_preset.v1",
    THEME: "pixelrunner.theme.v1",
    LOCALE: "pixelrunner.locale.v1",
    BLEND_MATCH_SETTINGS: "pixelrunner.blendMatch.settings.v1",
    THIRD_PARTY_SETTINGS: "pixelrunner.thirdParty.settings.v1",
    THIRD_PARTY_GRS_API_KEY: "pixelrunner.thirdParty.grs.apiKey",
    THIRD_PARTY_GEMINI_API_KEYS: "pixelrunner.thirdParty.gemini.apiKeys.v1",
    THIRD_PARTY_LAST_SELECTION: "pixelrunner.thirdParty.lastSelection.v1",
    MOMO_PENDING_TASKS: "pixelrunner.thirdParty.momo.pendingTasks.v1",
    THIRD_PARTY_EFFECT_FAVORITES: "pixelrunner.thirdParty.effectFavorites.v1",
    THIRD_PARTY_EFFECT_MEMORY: "pixelrunner.thirdParty.effectMemory.v1",
    DISCOVERY_LIST_CACHE: "pixelrunner.runninghub.discoveryListCache.v1",
    DISCOVERY_IO_CACHE: "pixelrunner.runninghub.discoveryIoCache.v1",
    COMFYUI_CONFIG: "pixelrunner.comfyui.config.v1",
    COMFYUI_WORKFLOW_PREFS: "pixelrunner.comfyui.workflowPrefs.v1",
    COMFYUI_LOCAL_WORKFLOWS: "pixelrunner.comfyui.localWorkflows.v1",
    COMFYUI_PRESETS: "pixelrunner.comfyui.presets.v1",
    COMFYUI_REF_FAVORITES: "pixelrunner.comfyui.refFavorites.v1",
    RUNNINGHUB_INVITE_STATUS: "pixelrunner.runninghub.inviteStatus.v1",
    UPDATER_STATE: "pixelrunner.updater.state.v1"
  };

  const DEFAULT_AI_OPTIMIZE_APP_ID = "2042544874578251778";
  const DEFAULT_GLOBAL_AI_OPTIMIZE_APP_ID = "2077336528350871553";
  const RUNNINGHUB_REGIONS = {
    CN: "cn",
    GLOBAL: "global"
  };

  const RUNNINGHUB_INVITE_CONFIG = Object.freeze({
    cn: Object.freeze({
      region: "cn",
      code: "eervi6km",
      registerUrl: "https://www.runninghub.cn/?inviteCode=eervi6km",
      inviteUrl: "https://www.runninghub.cn/invite"
    }),
    global: Object.freeze({
      region: "global",
      code: "qs9zvbim",
      registerUrl: "https://www.runninghub.ai/?inviteCode=qs9zvbim",
      inviteUrl: "https://www.runninghub.ai/invite"
    })
  });

  function getRunningHubInviteConfig(region) {
    return normalizeRunningHubRegion(region) === RUNNINGHUB_REGIONS.GLOBAL
      ? RUNNINGHUB_INVITE_CONFIG.global
      : RUNNINGHUB_INVITE_CONFIG.cn;
  }

  function normalizeRunningHubRegion(value) {
    const marker = String(value || "").trim().toLowerCase();
    return ["global", "international", "intl", "overseas", "ai"].includes(marker)
      ? RUNNINGHUB_REGIONS.GLOBAL
      : RUNNINGHUB_REGIONS.CN;
  }

  function getDefaultAiOptimizeAppId(region) {
    return normalizeRunningHubRegion(region) === RUNNINGHUB_REGIONS.CN
      ? DEFAULT_AI_OPTIMIZE_APP_ID
      : DEFAULT_GLOBAL_AI_OPTIMIZE_APP_ID;
  }

  const DEFAULT_SETTINGS = {
    apiKey: "",
    runningHubRegion: RUNNINGHUB_REGIONS.CN,
    pollInterval: 2,
    timeout: 180,
    maxConcurrentTasks: 3,
    localQueueEnabled: false,
    reuseAppFormValues: false,
    aiOptimizeAppId: DEFAULT_AI_OPTIMIZE_APP_ID,
    aiOptimizeAppIds: {
      cn: DEFAULT_AI_OPTIMIZE_APP_ID,
      global: DEFAULT_GLOBAL_AI_OPTIMIZE_APP_ID
    },
    irregularSelectionEnabled: false,
    captureResolution: "native",
    generativeFillContextExpansion: 128,
    generativeFillMaskExpansion: 4,
    generativeFillFeather: 36,
    autoReturnToPhotoshop: true,
    autoDetailTransferEnabled: false,
    autoDetailTransferRadius: 5,
    autoDetailTransferOutputMode: "merged",
    batchDrawCount: 1,
    ratioOffsetCorrectionEnabled: false,
    appPickerLayout: "visual",
    plusModeEnabled: false,
    locale: "zh-CN"
  };

  const DEFAULT_THIRD_PARTY_SETTINGS = {
    provider: "grs",
    grs: {
      region: GRS_REGIONS.CN,
      apiUrl: getGrsApiUrl(GRS_REGIONS.CN),
      apiKey: "",
      imageModels: [...GRS_IMAGE_MODEL_IDS],
      chatModels: [...GRS_CHAT_MODEL_IDS],
      chatModel: "gpt-5.5",
      selectedModel: "gpt-image-2",
      aspectRatio: "auto",
      resolution: "1K",
      adapter: "grs-image-generate"
    },
    gemini: normalizeGeminiSettings(DEFAULT_GEMINI_SETTINGS)
  };

  const THIRD_PARTY_APP_ID = "__pixelrunner_third_party_api__";

  const DEFAULT_THEME = {
    preset: "focus",
    basePreset: "focus",
    style: "business",
    customImage: "",
    customImageName: "",
    customImageOpacity: 100,
    glass: false
  };

  const THEME_STYLE_NAMES = Object.freeze([
    "business",
    "flat",
    "pixel",
    "cyberpunk",
    "glass",
    "cream"
  ]);

  const THEME_PRESET_NAMES = Object.freeze([
    "classic",
    "aurora",
    "graphite",
    "rose",
    "studio",
    "minimal",
    "mist",
    "focus"
  ]);

  const DEFAULT_TEMPLATE_CATEGORY_ID = "default";
  const DEFAULT_TEMPLATE_CATEGORY_NAME = "默认分类";

  const state = {
    apps: [],
    currentApp: null,
    workspaceMode: "app",
    quickEntries: [],
    templates: [],
    templateCategories: [],
    activePromptBundleName: "像素起子资料包",
    activePromptBundleId: "builtin",
    promptHistory: [],
    appPickerKeyword: "",
    appPickerView: "picker",
    appPickerEditingAppId: null,
    appPickerEditorSnapshot: "",
    appPickerPendingDeleteId: "",
    appPickerConfirm: null,
    appManagerKeyword: "",
    appManagerSort: "manual",
    templateManagerKeyword: "",
    templateManagerSort: "manual",
    templateManagerCategoryId: DEFAULT_TEMPLATE_CATEGORY_ID,
    settings: { ...DEFAULT_SETTINGS },
    apiProfiles: [],
    activeApiProfileId: "",
    runningHubInviteStatus: "",
    thirdPartySettings: normalizeThirdPartySettings(DEFAULT_THIRD_PARTY_SETTINGS),
    settingsLoaded: false,
    accountSummary: {
      balance: null,
      points: null,
      region: RUNNINGHUB_REGIONS.CN,
      currency: "R",
      updatedAt: 0
    },
    thirdPartyAccountSummaries: {},
    hostRuntime: null,
    currentDocumentInfo: null,
    editingAppId: null,
    editingTemplateId: null,
    appEditorSnapshot: "",
    templateEditorSnapshot: "",
    formValues: {},
    templatePicker: {
      open: false,
      targetKey: "",
      selectedIds: [],
      keyword: "",
      categoryId: DEFAULT_TEMPLATE_CATEGORY_ID,
      mode: "multiple",
      maxSelection: 5,
      applyMode: "replace"
    },
    thirdPartyEffect: {
      presetId: "",
      values: {},
      extraNote: "",
      lastCompiledPrompt: "",
      viewMode: "controls",
      manualOverride: false,
      modalOpen: false,
      modalView: "home",
      categoryId: "",
      keyword: "",
      favoritesOnly: false,
      favoriteIds: [],
      paramMemory: {}
    },
    imageCapture: {
      asset: null,
      assets: [],
      selectedAssetId: "",
      quality: 82
    },
    lastRunPayload: null,
    lastResult: {
      appName: "",
      sourceDocument: null,
      outputUrl: "",
      dataUrl: "",
      filePath: "",
      resultImage: null,
      cachedResult: false,
      taskId: "",
      placedAt: 0
    },
    runningTasks: [],
    runningTask: {
      taskId: "",
      appName: "",
      status: "idle"
    },
    sound: {
      enabled: true,
      volume: 80,
      muted: false,
      presetId: "builtin:ding",
      customSounds: [],
      playerReady: false
    },
    comfyui: {
      url: "http://127.0.0.1:8188",
      servers: [{ id: "srv_default", url: "http://127.0.0.1:8188", label: "本机默认", apiKey: "" }],
      recentUrls: ["http://127.0.0.1:8188"],
      serverManagerOpen: false,
      connected: false,
      connecting: false,
      loadingWorkflows: false,
      loadingWorkflow: false,
      lastError: "",
      systemStats: null,
      psctV2: { available: false },
      psctCategories: null,
      paramTranslations: null,
      workflows: [],
      localWorkflows: [],
      selectedCategory: "__all__",
      lastWorkflowKey: "",
      currentWorkflowKey: "",
      currentWorkflowName: "",
      currentWorkflow: null,
      currentWorkflowMeta: null,
      currentNodes: [],
      nodeValues: {},
      ignoredNodesByWorkflow: {},
      presetsByWorkflow: {},
      psctPresets: {},
      activePresetName: "",
      presetSaveOpen: false,
      imageAssets: {},
      favoriteRefImages: [],
      refPickerSlotKey: "",
      selectionExpansion: "none",
      autoCaptureSelection: true,
      autoReturnToPhotoshop: true,
      includeTempOutputs: false,
      showAllNodes: false,
      nodeSearch: "",
      workflowSearch: "",
      keyNodeOrder: {},
      collapsedByWorkflow: {},
      savedValuesByWorkflow: {},
      liveTask: null,
      livePreviewExpanded: false,
      lastUploadReusedCount: 0,
      results: [],
      resultIndex: 0,
      galleryExpanded: false,
      lastResultTaskId: "",
      lastResultSourceDocument: null
    },
    theme: { ...DEFAULT_THEME }
  };

  function normalizeTheme(theme) {
    const source = theme && typeof theme === "object" ? theme : {};
    const preset = THEME_PRESET_NAMES.includes(String(source.preset || ""))
      ? String(source.preset)
      : DEFAULT_THEME.preset;
    const style = THEME_STYLE_NAMES.includes(String(source.style || ""))
      ? String(source.style)
      : DEFAULT_THEME.style;
    const customImage = String(source.customImage || "").trim();
    const basePreset = THEME_PRESET_NAMES.includes(String(source.basePreset || ""))
      ? String(source.basePreset)
      : preset;
    const rawOpacity = source.customImageOpacity;
    const customImageOpacity =
      rawOpacity !== undefined && rawOpacity !== null && rawOpacity !== "" && Number.isFinite(Number(rawOpacity))
        ? Math.min(100, Math.max(0, Math.round(Number(rawOpacity))))
        : DEFAULT_THEME.customImageOpacity;
    return {
      preset: customImage ? "custom" : preset,
      basePreset: customImage ? basePreset : preset,
      style,
      customImage,
      customImageName: String(source.customImageName || "").trim(),
      customImageOpacity,
      glass: Boolean(source.glass || customImage || style === "glass")
    };
  }

  function normalizeSettings(settings) {
    const source = settings && typeof settings === "object" ? settings : {};
    const runningHubRegion = normalizeRunningHubRegion(source.runningHubRegion || source.region);
    const sourceAiOptimizeAppIds = source.aiOptimizeAppIds && typeof source.aiOptimizeAppIds === "object"
      ? source.aiOptimizeAppIds
      : {};
    const hasRegionalCnId = Object.prototype.hasOwnProperty.call(sourceAiOptimizeAppIds, RUNNINGHUB_REGIONS.CN);
    const hasRegionalGlobalId = Object.prototype.hasOwnProperty.call(sourceAiOptimizeAppIds, RUNNINGHUB_REGIONS.GLOBAL);
    const legacyAiOptimizeAppId = String(source.aiOptimizeAppId == null ? "" : source.aiOptimizeAppId).trim();
    const aiOptimizeAppIds = {
      cn: String(
        hasRegionalCnId
          ? sourceAiOptimizeAppIds.cn
          : runningHubRegion === RUNNINGHUB_REGIONS.CN
            ? legacyAiOptimizeAppId || DEFAULT_AI_OPTIMIZE_APP_ID
            : DEFAULT_AI_OPTIMIZE_APP_ID
      ).trim(),
      global: String(
        hasRegionalGlobalId && String(sourceAiOptimizeAppIds.global || "").trim()
          ? sourceAiOptimizeAppIds.global
          : runningHubRegion === RUNNINGHUB_REGIONS.GLOBAL
            ? legacyAiOptimizeAppId || DEFAULT_GLOBAL_AI_OPTIMIZE_APP_ID
            : DEFAULT_GLOBAL_AI_OPTIMIZE_APP_ID
      ).trim()
    };
    const pollInterval = Math.min(15, Math.max(1, Math.floor(Number(source.pollInterval) || DEFAULT_SETTINGS.pollInterval)));
    const timeout = Math.min(600, Math.max(10, Math.floor(Number(source.timeout) || DEFAULT_SETTINGS.timeout)));
    const maxConcurrentTasks = Math.min(100, Math.max(1, Math.floor(Number(source.maxConcurrentTasks) || DEFAULT_SETTINGS.maxConcurrentTasks)));
    const captureResolution = String(source.captureResolution || "").trim().toLowerCase();
    const rawGenerativeFillFeather = Number(source.generativeFillFeather);
    const rawGenerativeFillContextExpansion = Number(source.generativeFillContextExpansion);
    const rawGenerativeFillMaskExpansion = Number(source.generativeFillMaskExpansion);
    const generativeFillContextExpansion = Number.isFinite(rawGenerativeFillContextExpansion)
      ? Math.min(2048, Math.max(0, Math.floor(rawGenerativeFillContextExpansion)))
      : DEFAULT_SETTINGS.generativeFillContextExpansion;
    const generativeFillMaskExpansion = Number.isFinite(rawGenerativeFillMaskExpansion)
      ? Math.min(128, Math.max(0, Math.floor(rawGenerativeFillMaskExpansion)))
      : DEFAULT_SETTINGS.generativeFillMaskExpansion;
    const generativeFillFeather = Number.isFinite(rawGenerativeFillFeather)
      ? Math.min(256, Math.max(0, Math.floor(rawGenerativeFillFeather)))
      : DEFAULT_SETTINGS.generativeFillFeather;

    const rawAutoDetailTransferRadius = Number(source.autoDetailTransferRadius);
    const autoDetailTransferRadius = Number.isFinite(rawAutoDetailTransferRadius)
      ? Math.min(30, Math.max(1, Math.floor(rawAutoDetailTransferRadius)))
      : DEFAULT_SETTINGS.autoDetailTransferRadius;
    const rawBatchDrawCount = Number(source.batchDrawCount);
    const batchDrawCount = Number.isFinite(rawBatchDrawCount)
      ? Math.min(4, Math.max(1, Math.floor(rawBatchDrawCount)))
      : DEFAULT_SETTINGS.batchDrawCount;

    return {
      apiKey: String(source.apiKey || "").trim(),
      runningHubRegion,
      pollInterval,
      timeout,
      maxConcurrentTasks,
      localQueueEnabled: source.localQueueEnabled === true,
      reuseAppFormValues: source.reuseAppFormValues === true,
      aiOptimizeAppId: aiOptimizeAppIds[runningHubRegion],
      aiOptimizeAppIds,
      irregularSelectionEnabled: source.irregularSelectionEnabled === true,
      captureResolution: Object.hasOwn(CAPTURE_RESOLUTION_LIMITS, captureResolution) ? captureResolution : DEFAULT_SETTINGS.captureResolution,
      generativeFillContextExpansion,
      generativeFillMaskExpansion,
      generativeFillFeather,
      autoReturnToPhotoshop: source.autoReturnToPhotoshop !== false,
      autoDetailTransferEnabled: source.autoDetailTransferEnabled === true,
      autoDetailTransferRadius,
      autoDetailTransferOutputMode: String(source.autoDetailTransferOutputMode || "") === "grouped" ? "grouped" : "merged",
      batchDrawCount,
      ratioOffsetCorrectionEnabled: source.ratioOffsetCorrectionEnabled === true,
      appPickerLayout: String(source.appPickerLayout || "") === "compact" ? "compact" : DEFAULT_SETTINGS.appPickerLayout,
      plusModeEnabled: source.plusModeEnabled === true,
      locale: String(source.locale || "").trim().toLowerCase().startsWith("en") ? "en" : DEFAULT_SETTINGS.locale,
      activeApiProfileId: String(source.activeApiProfileId || "").trim()
    };
  }

  function normalizeApiProfileRecord(profile, index = 0) {
    const source = profile && typeof profile === "object" ? profile : {};
    const apiKey = String(source.apiKey || "").trim();
    const name = String(source.name || source.title || `API ${index + 1}`).trim() || `API ${index + 1}`;
    const id = String(source.id || "").trim() || modules.runtime.createId("api");
    const now = Date.now();
    return {
      id,
      name,
      apiKey,
      region: normalizeRunningHubRegion(source.region || source.runningHubRegion),
      createdAt: Number(source.createdAt) > 0 ? Number(source.createdAt) : now + index,
      updatedAt: Number(source.updatedAt) > 0 ? Number(source.updatedAt) : now + index
      ,favorite: source.favorite === true || source.isFavorite === true
    };
  }

  function normalizeApiProfileList(profiles) {
    const seenIds = new Set();
    const seenKeys = new Set();
    return (Array.isArray(profiles) ? profiles : [])
      .map((item, index) => normalizeApiProfileRecord(item, index))
      .filter((item) => {
        const key = `${item.region}:${item.apiKey.toLowerCase()}`;
        if (!item.apiKey || seenKeys.has(key)) return false;
        seenKeys.add(key);
        if (seenIds.has(item.id)) item.id = modules.runtime.createId("api");
        seenIds.add(item.id);
        return true;
      });
  }

  function getActiveApiProfile() {
    const activeId = String(state.activeApiProfileId || state.settings.activeApiProfileId || "").trim();
    const region = normalizeRunningHubRegion(state.settings.runningHubRegion);
    return (
      state.apiProfiles.find((item) => String(item.id) === activeId && item.region === region) ||
      state.apiProfiles.find((item) => item.region === region) ||
      null
    );
  }

  function normalizeModelList(models, fallback) {
    const source = Array.isArray(models) ? models : String(models || "").split(",");
    const seen = new Set();
    const out = [];
    source.forEach((item) => {
      const text = String(item || "").trim();
      const key = text.toLowerCase();
      if (!text || seen.has(key)) return;
      seen.add(key);
      out.push(text);
    });
    return out.length ? out : fallback.slice();
  }

  function normalizeThirdPartySettings(settings) {
    const source = settings && typeof settings === "object" ? settings : {};
    const grsSource = source.grs && typeof source.grs === "object" ? source.grs : {};
    const fallback = DEFAULT_THIRD_PARTY_SETTINGS.grs;
    const storedModels = Array.isArray(grsSource.imageModels || grsSource.models)
      ? (grsSource.imageModels || grsSource.models)
      : String(grsSource.imageModels || grsSource.models || "").split(",");
    const requestedModel = normalizeSharedGrsModelId(grsSource.selectedModel || fallback.selectedModel);
    const imageModels = normalizeModelList([...fallback.imageModels, ...storedModels, requestedModel], fallback.imageModels)
      .map(normalizeSharedGrsModelId)
      .filter((model, index, models) => Boolean(model) && models.indexOf(model) === index);
    const selectedModel = requestedModel || imageModels[0] || fallback.selectedModel;
    const storedChatModels = Array.isArray(grsSource.chatModels)
      ? grsSource.chatModels
      : String(grsSource.chatModels || "").split(",");
    const requestedChatModel = normalizeSharedGrsModelId(grsSource.chatModel || fallback.chatModel);
    const chatModels = normalizeModelList([...fallback.chatModels, ...storedChatModels, requestedChatModel], fallback.chatModels)
      .map(normalizeSharedGrsModelId)
      .filter((model, index, models) => Boolean(model) && models.indexOf(model) === index);
    const capabilities = getGrsImageModelCapabilities(selectedModel);
    const requestedAspectRatio = String(grsSource.aspectRatio || fallback.aspectRatio).trim();
    const requestedResolution = String(grsSource.resolution || fallback.resolution).trim();
    const aspectRatio = capabilities.aspectRatios.includes(requestedAspectRatio) || capabilities.allowCustomAspectRatio
      ? requestedAspectRatio
      : capabilities.defaultAspectRatio;
    const resolution = capabilities.resolutions.includes(requestedResolution)
      ? requestedResolution
      : capabilities.defaultResolution;
    const region = normalizeGrsRegion(grsSource.region, grsSource.apiUrl);
    const geminiSource = source.gemini && typeof source.gemini === "object" ? source.gemini : {};
    return {
      provider: String(source.provider || "").trim().toLowerCase() === "gemini" ? "gemini" : "grs",
      grs: {
        region,
        apiUrl: getGrsApiUrl(region),
        apiKey: String(grsSource.apiKey || "").trim(),
        imageModels,
        chatModels,
        chatModel: requestedChatModel || chatModels[0] || fallback.chatModel,
        selectedModel: selectedModel || fallback.selectedModel,
        aspectRatio: aspectRatio || capabilities.defaultAspectRatio,
        resolution: resolution || capabilities.defaultResolution,
        adapter: fallback.adapter
      },
      gemini: normalizeGeminiSettings(geminiSource)
    };
  }

  function isThirdPartyApp(app) {
    return Boolean(app && String(app.id || "") === THIRD_PARTY_APP_ID);
  }

  function normalizeGrsModelId(value) {
    return normalizeSharedGrsModelId(value);
  }

  function normalizeSearchText(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[\s_\-·.。:：/\\|()[\]{}"'`~!！?？,，;；]+/g, "");
  }

  function fuzzyMatchText(target, query) {
    const rawQuery = String(query || "").trim();
    if (!rawQuery) return true;
    const rawTarget = String(target || "").trim();
    if (!rawTarget) return false;

    const normalizedTarget = normalizeSearchText(rawTarget);
    const normalizedQuery = normalizeSearchText(rawQuery);
    if (!normalizedQuery) return true;
    if (!normalizedTarget) return false;
    if (normalizedTarget.includes(normalizedQuery)) return true;

    let queryIndex = 0;
    for (let index = 0; index < normalizedTarget.length && queryIndex < normalizedQuery.length; index += 1) {
      if (normalizedTarget[index] === normalizedQuery[queryIndex]) queryIndex += 1;
    }
    return queryIndex === normalizedQuery.length;
  }

  function isGrsNanoBananaModel(value) {
    return isSharedGrsNanoBananaModel(value);
  }

  function isGrsGptImageModel(value) {
    return isSharedGrsGptImageModel(value);
  }

  function getThirdPartyProviderDescriptor(settings = state.thirdPartySettings, override = null) {
    const normalized = normalizeThirdPartySettings(settings);
    const overrideProvider = override && typeof override === "object" && override.provider
      ? String(override.provider).trim().toLowerCase()
      : "";
    const provider = overrideProvider === "gemini" || overrideProvider === "grs"
      ? overrideProvider
      : normalized.provider;
    if (provider === "gemini") {
      const hasExplicitChannel = Boolean(
        override && typeof override === "object" && override.channelId != null && String(override.channelId).trim()
      );
      const requestedChannelId = hasExplicitChannel
        ? String(override.channelId).trim()
        : normalized.gemini.channelId;
      const channelKnown = !hasExplicitChannel || Object.prototype.hasOwnProperty.call(GEMINI_CHANNEL_PRESETS, requestedChannelId);
      if (!channelKnown) {
        return {
          id: "gemini",
          label: requestedChannelId,
          shortLabel: requestedChannelId,
          channelId: requestedChannelId,
          apiUrl: "",
          exists: false,
          config: {
            apiKey: "",
            apiUrl: "",
            selectedModel: "",
            imageModels: [],
            chatModels: []
          }
        };
      }
      const preset = getGeminiChannelPreset(requestedChannelId);
      const activeConfig = normalized.gemini.channels && normalized.gemini.channels[preset.id]
        ? normalized.gemini.channels[preset.id]
        : normalized.gemini;
      const currentApiUrl = activeConfig.apiUrl || preset.apiUrl;
      return {
        id: "gemini",
        label: preset.label,
        shortLabel: preset.label,
        channelId: preset.id,
        apiUrl: currentApiUrl,
        exists: true,
        config: activeConfig
      };
    }
    const region = getGrsRegionConfig(normalized.grs.region, normalized.grs.apiUrl);
    return {
      id: "grs",
      label: "GRS",
      shortLabel: `GRS · ${region.label}`,
      channelId: "",
      apiUrl: normalized.grs.apiUrl,
      exists: true,
      config: normalized.grs
    };
  }

  function getThirdPartyModelCapabilities(
    model,
    provider = state.thirdPartySettings && state.thirdPartySettings.provider,
    options = {}
  ) {
    if (String(provider || "").trim().toLowerCase() === "gemini") {
      const normalizedModel = String(model || "").trim();
      const geminiSettings = state.thirdPartySettings && state.thirdPartySettings.gemini;
      const channelId = String(options && options.channelId || (geminiSettings && geminiSettings.channelId) || "").trim();
      const apiUrl = String(options && options.apiUrl || (geminiSettings && geminiSettings.apiUrl) || "").trim();
      return getGeminiImageModelCapabilities(normalizedModel, channelId, apiUrl);
    }
    return getGrsImageModelCapabilities(model);
  }

  function getThirdPartyApp(options = {}) {
    const normalized = normalizeThirdPartySettings(state.thirdPartySettings);
    const descriptor = options && options.descriptor
      ? options.descriptor
      : getThirdPartyProviderDescriptor(normalized, options);
    const config = (descriptor && descriptor.config) || {};
    const imageModels = Array.isArray(config.imageModels) ? config.imageModels : [];
    const rawSelectedModel = String(options.model || config.selectedModel || imageModels[0] || "").trim();
    const selectedModel = descriptor.id === "gemini" && isMomoChannel(descriptor.channelId, descriptor.apiUrl || config.apiUrl)
      ? normalizeMomoModelId(rawSelectedModel)
      : rawSelectedModel;
    const modelOptionsSource = selectedModel && !imageModels.includes(selectedModel)
      ? [selectedModel, ...imageModels]
      : imageModels;
    const capabilities = getThirdPartyModelCapabilities(selectedModel, descriptor.id, {
      channelId: descriptor.channelId,
      apiUrl: descriptor.apiUrl || config.apiUrl || ""
    });
    const mjProtocol = descriptor.id === "gemini" ? String(capabilities.midjourneyProtocol || "") : "";
    const isMjProxy = mjProtocol === "mj-proxy";
    const isMaiguangMj = mjProtocol === "maiguang-mj";
    const isMomoMj = mjProtocol === "momo-openai-images";
    const promptHint = isMomoMj
      ? pickLocaleText("使用 Momo Midjourney 单次模型接口。垫图、风格参考和角色参考请填写上游可访问的 HTTP(S) 图片 URL。", "Uses Momo's single-request Midjourney model. Image, style, and character references must be reachable HTTP(S) URLs.")
      : isMjProxy
        ? "支持直接捕获画布/参考图垫图；下方选择比例后自动附带 --ar，也可在提示词末尾附带 --v、--stylize、--chaos、--cref 等 MJ 原生参数。"
      : isMaiguangMj
        ? "单次提交最多返回 4 张独立成图并全部自动贴回；比例、画质与 2K 高清可在下方直接选择。"
        : "";
    const inputs = [
      { key: "prompt", label: "提示词", name: "提示词", type: "textarea", required: true, hint: promptHint },
      {
        key: "model",
        label: "模型",
        name: "模型",
        type: "select",
        required: true,
        options: modelOptionsSource.map((model) => ({
          value: model,
          label: descriptor.id === "grs" ? getGrsImageModelLabel(model) : model
        }))
      }
    ];
    if (isMaiguangMj) {
      inputs.unshift(
        { key: "mainImage", label: "参考图（最多 1 张）", name: "参考图", type: "image", required: false }
      );
    } else if (isMjProxy) {
      inputs.unshift(
        { key: "mainImage", label: "主图 / 垫图", name: "主图", type: "image", required: false },
        { key: "referenceImage", label: "参考图", name: "参考图", type: "image", required: false }
      );
    } else if (!isMomoMj) {
      inputs.unshift(
        { key: "mainImage", label: "主图", name: "主图", type: "image", required: false },
        { key: "referenceImage", label: "参考图", name: "参考图", type: "image", required: false }
      );
    }
    if (isMomoMj) {
      inputs.push(
        {
          key: "speed",
          label: pickLocaleText("生成速度", "Speed"),
          name: pickLocaleText("生成速度", "Speed"),
          type: "select",
          default: "relax",
          required: true,
          options: [
            { value: "relax", label: "Relax" },
            { value: "fast", label: "Fast" }
          ],
          hint: pickLocaleText("一次请求生成 4 张图，按提交的速度计费。Fast 即使降速仍按 Fast 计价。", "One request returns four images. Fast is billed at the Fast rate even if generation slows down.")
        },
        {
          key: "aspectRatio",
          label: pickLocaleText("画幅比例", "Aspect ratio"),
          name: pickLocaleText("画幅比例", "Aspect ratio"),
          type: "select",
          default: "1:1",
          required: true,
          options: capabilities.aspectRatios
        },
        {
          key: "quality",
          label: pickLocaleText("图像品质", "Image quality"),
          name: pickLocaleText("图像品质", "Image quality"),
          type: "select",
          default: "standard",
          options: [
            { value: "standard", label: pickLocaleText("标准", "Standard") },
            { value: "hd", label: "HD" }
          ]
        },
        {
          key: "style",
          label: pickLocaleText("风格", "Style"),
          name: pickLocaleText("风格", "Style"),
          type: "select",
          default: "vivid",
          options: [
            { value: "vivid", label: pickLocaleText("标准风格", "Vivid") },
            { value: "natural", label: "Raw" }
          ]
        },
        {
          key: "model_version",
          label: pickLocaleText("模型版本", "Model version"),
          name: pickLocaleText("模型版本", "Model version"),
          type: "select",
          default: "",
          options: ["9", "8.2", "7", "6.1", "niji_8"].map(value => ({ value, label: value }))
        },
        {
          key: "response_format",
          label: pickLocaleText("返回格式", "Response format"),
          name: pickLocaleText("返回格式", "Response format"),
          type: "select",
          default: "url",
          options: [
            { value: "url", label: "URL" },
            { value: "b64_json", label: "Base64 JSON" }
          ]
        },
        ...[
          ["imageUrls", "垫图 URL", "Image prompt URLs"],
          ["styleUrls", "风格参考 URL", "Style reference URLs"],
          ["characterUrls", "角色参考 URL", "Character reference URLs"]
        ].map(([key, zh, en]) => ({
          key, label: pickLocaleText(zh, en), name: pickLocaleText(zh, en),
          type: "textarea", promptLike: false, group: "mj-references",
          hint: pickLocaleText("每行一个公开可访问的 HTTP(S) 图片地址。", "One public HTTP(S) image URL per line.")
        })),
        ...[
          ["stylize", "风格化", "Stylize", "--s", 1, 1000],
          ["chaos", "混乱度", "Chaos", "--chaos", 1, 100],
          ["weird", "怪异度", "Weird", "--weird", 1],
          ["imageWeight", "图片权重", "Image weight", "--iw", 0.1],
          ["qualityValue", "画质参数", "Quality value", "--q", 0.1],
          ["seed", "种子", "Seed", "--seed", 1]
        ].map(([key, zh, en, flag, step, max]) => {
          const label = `${pickLocaleText(zh, en)} (${flag})${max ? ` · 0–${max}` : ""}`;
          return { key, label, name: label, type: "number", group: "mj-advanced", step, ...(max ? { min: 0, max } : {}) };
        }),
        { key: "negativePrompt", label: pickLocaleText("排除内容 (--no)", "Exclude (--no)"), type: "text", promptLike: false, group: "mj-advanced" },
        { key: "tile", label: pickLocaleText("平铺 (--tile)", "Tile (--tile)"), type: "checkbox", group: "mj-advanced", default: false },
        { key: "depthReferenceUrl", label: pickLocaleText("深度参考 URL (--dref)", "Depth reference URL (--dref)"), type: "text", promptLike: false, group: "mj-advanced" }
      );
    } else if (isMjProxy) {
      inputs.push(
        {
          key: "mode",
          label: "队列模式",
          name: "队列模式",
          type: "select",
          required: true,
          default: "relax",
          options: [
            { value: "relax", label: "Relax（慢速·默认）" },
            { value: "fast", label: "Fast（快速）" },
            { value: "turbo", label: "Turbo（极速）" }
          ],
          hint: "队列模式由接口字段传递，无需在提示词中写 --fast / --relax。"
        },
        {
          key: "botType",
          label: "风格引擎",
          name: "风格引擎",
          type: "select",
          required: true,
          default: "MID_JOURNEY",
          options: [
            { value: "MID_JOURNEY", label: "Midjourney（通用/写实）" },
            { value: "NIJI_JOURNEY", label: "Niji Journey（二次元/动漫）" }
          ]
        },
        {
          key: "aspectRatio",
          label: "比例",
          name: "比例",
          type: "select",
          required: true,
          default: "auto",
          options: capabilities.aspectRatios
        },
        {
          key: "splitGrid",
          label: "四宫格处理",
          name: "四宫格处理",
          type: "select",
          required: true,
          default: "keep",
          options: [
            { value: "keep", label: "保留四宫格原图" },
            { value: "split", label: "自动拆分为 4 个独立图层" }
          ]
        }
      );
    } else if (isMaiguangMj) {
      inputs.push(
        {
          key: "aspectRatio",
          label: "比例",
          name: "比例",
          type: "select",
          required: true,
          default: "auto",
          options: capabilities.aspectRatios
        },
        {
          key: "quality",
          label: "画质",
          name: "画质",
          type: "select",
          required: true,
          default: "1",
          options: [
            { value: "1", label: "标准 (1 · 默认)" },
            { value: "0.5", label: "经济 (0.5)" },
            { value: "0.25", label: "草图 (0.25)" },
            { value: "2", label: "精细 (2)" }
          ]
        },
        {
          key: "hd",
          label: "高清模式",
          name: "高清模式",
          type: "select",
          required: true,
          default: capabilities.defaultHd,
          options: [
            { value: "false", label: "标准分辨率" },
            { value: "true", label: "2K 高清 (hd)" }
          ]
        }
      );
    } else {
      inputs.push({
        key: "aspectRatio",
        label: "比例",
        name: "比例",
        type: "select",
        required: true,
        options: capabilities.allowCustomAspectRatio ? [...capabilities.aspectRatios, { value: "__custom__", label: "自定义比例" }] : capabilities.aspectRatios,
        allowCustom: capabilities.allowCustomAspectRatio,
        customKey: "aspectRatioCustom",
        customPlaceholder: "例如 5:4、7:5 或 1328x768",
        ...(capabilities.isBanana3 && descriptor.id === "gemini"
          ? { hint: "选择 auto 时，有输入图将自动匹配最接近的标准比例，无输入图默认 1:1。" }
          : {})
      });
      inputs.push({
        key: "resolution",
        label: "分辨率",
        name: "分辨率",
        type: "select",
        required: true,
        options: capabilities.resolutions,
        ...(Array.isArray(capabilities.resolutions) && capabilities.resolutions.includes("8K")
          ? { hint: "支持 1K / 2K / 4K / 8K；部分第三方中转暂最高支持 4K，8K 耗时与体积较大。" }
          : {})
      });
      if (capabilities.supportsBackground) {
        inputs.push({
          key: "background",
          label: "背景",
          name: "背景",
          type: "select",
          required: true,
          default: capabilities.defaultBackground || "auto",
          options: [
            { value: "auto", label: "自动 (auto · 默认)" },
            { value: "opaque", label: "不透明背景 (opaque)" },
            { value: "transparent", label: "透明背景 (transparent)" }
          ],
          hint: "默认 auto 不传该字段以兼容所有中转；选择 transparent 可输出带透明通道的 PNG（需渠道支持）。"
        });
      }
      if (capabilities.supportsLayering) {
        inputs.push({
          key: "layer",
          label: pickLocaleText("分层生成", "Layered output"),
          name: pickLocaleText("分层生成", "Layered output"),
          type: "checkbox",
          default: false,
          hint: pickLocaleText(
            "单次提交最多拆成 6 层，层数为上限，实际返回张数由服务决定。启用后会忽略透明背景选项。",
            "One request can return up to 6 layers. This is a maximum, not a guaranteed count. Transparent-background options are omitted when enabled."
          )
        });
        inputs.push({
          key: "layer_max_count",
          label: pickLocaleText("最多图层数", "Maximum layers"),
          name: pickLocaleText("最多图层数", "Maximum layers"),
          type: "select",
          default: "4",
          options: [2, 3, 4, 5, 6].map(value => ({ value: String(value), label: String(value) }))
        });
      }
    }
    return {
      id: THIRD_PARTY_APP_ID,
      appId: THIRD_PARTY_APP_ID,
      name: "第三方 API",
      description: `${descriptor.label} 第三方生图入口`,
      provider: descriptor.id,
      channelId: descriptor.channelId,
      thirdParty: true,
      inputs
    };
  }

  function normalizeAppInputs(inputs) {
    if (!Array.isArray(inputs)) return [];

    return inputs
      .filter((item) => item && typeof item === "object")
      .map((item, index) => {
        const source = item && typeof item === "object" ? item : {};
        const key = String(source.key || source.name || `param_${index + 1}`).trim();
        if (!key) return null;

        return {
          ...source,
          key,
          label: String(source.label || source.name || key).trim(),
          name: String(source.name || source.label || key).trim(),
          type: String(source.type || "text").trim() || "text",
          required: source.required !== false,
          default: source.default,
          options: Array.isArray(source.options) ? source.options : undefined
        };
      })
      .filter(Boolean);
  }

  function resolveAppId(source) {
    if (!source || typeof source !== "object") return "";
    const candidates = [
      source.appId,
      source.webappId,
      source.webAppId,
      source.workflowId,
      source.workflowID,
      source.code,
      source.appid,
      source.webappid
    ];

    for (let index = 0; index < candidates.length; index += 1) {
      const value = String(candidates[index] == null ? "" : candidates[index]).trim();
      if (!value) continue;
      if (["null", "undefined"].includes(value.toLowerCase())) continue;
      return value;
    }

    return "";
  }

  function normalizeAppRecord(app, index = 0) {
    const runtime = modules.runtime;
    const source = app && typeof app === "object" ? app : {};
    const now = Date.now();
    const appId = resolveAppId(source);
    const id = String(source.id || "").trim() || runtime.createId("app");
    const fallbackName = `应用 ${index + 1}`;
    const name = String(source.name || source.title || fallbackName).trim() || fallbackName;
    const previewImage = String(
      source.previewImage ||
      source.thumbnail ||
      source.preview ||
      source.cover ||
      source.coverUrl ||
      source.image ||
      source.imageUrl ||
      source.icon ||
      ""
    ).trim();

    return {
      id,
      appId,
      region: normalizeRunningHubRegion(source.region || source.runningHubRegion),
      name,
      description: String(source.description || "").trim(),
      previewImage,
      inputs: normalizeAppInputs(source.inputs),
      createdAt: Number(source.createdAt) > 0 ? Number(source.createdAt) : now,
      updatedAt: Number(source.updatedAt) > 0 ? Number(source.updatedAt) : now
    };
  }

  function normalizeTemplateRecord(template, index = 0) {
    const runtime = modules.runtime;
    const source = template && typeof template === "object" ? template : {};
    const id = String(source.id || "").trim() || runtime.createId("tpl");
    const title = String(source.title || "").trim();
    const content = String(source.content == null ? "" : source.content);
    const categoryId = String(source.categoryId || source.groupId || source.pageId || DEFAULT_TEMPLATE_CATEGORY_ID).trim() || DEFAULT_TEMPLATE_CATEGORY_ID;
    const now = Date.now();
    if (!title || !content.trim()) return null;

    return {
      id,
      title,
      content,
      categoryId,
      createdAt: Number(source.createdAt) > 0 ? Number(source.createdAt) : now + index,
      updatedAt: Number(source.updatedAt) > 0 ? Number(source.updatedAt) : now + index,
      favorite: source.favorite === true || source.isFavorite === true,
      source: String(source.source || "").trim(),
      sourceHistoryId: String(source.sourceHistoryId || "").trim(),
      promptHistoryFavoriteBaseline: typeof source.promptHistoryFavoriteBaseline === "boolean" ? source.promptHistoryFavoriteBaseline : null,
      promptHistoryFavoriteRefs: Array.isArray(source.promptHistoryFavoriteRefs)
        ? [...new Set(source.promptHistoryFavoriteRefs.map((id) => String(id || "").trim()).filter(Boolean))]
        : []
    };
  }

  const KNOWN_BUILTIN_TEMPLATE_CATEGORY_NAMES = Object.freeze({
    [DEFAULT_TEMPLATE_CATEGORY_ID]: DEFAULT_TEMPLATE_CATEGORY_NAME,
    "tplcat-1779326366496-xfnkno": "人像",
    "tplcat-1779326961693-u6zuo0": "场景",
    "tplcat-1779327224333-3m6lze": "道具",
    "tplcat-1779327439569-2c8j5t": "特效",
    "tplcat-particles-vfx": "粒子",
    "tplcat-retouch-refine": "精修增强",
    "tplcat-background-repair": "背景修复",
    "tplcat-cinematic-lighting": "影视布光",
    "tplcat-poster-layout": "海报排版",
    "tplcat-1780921463451-z99vlv": "图片风格",
    "tplcat-gemini-v8-hair-body": "造型与材质",
    "tplcat-1791456104657-s2ras3": "半合成"
  });

  function isPlaceholderTemplateCategoryName(name) {
    const text = String(name || "").trim();
    return !text || text === "导入分类";
  }

  function resolveKnownTemplateCategoryName(id, fallbackName = "") {
    const key = String(id || "").trim();
    if (!isPlaceholderTemplateCategoryName(fallbackName)) return String(fallbackName).trim();
    if (key && Object.prototype.hasOwnProperty.call(KNOWN_BUILTIN_TEMPLATE_CATEGORY_NAMES, key)) {
      return KNOWN_BUILTIN_TEMPLATE_CATEGORY_NAMES[key];
    }
    return String(fallbackName || "").trim();
  }

  function normalizeTemplateCategoryRecord(category, index = 0) {
    const source = category && typeof category === "object" ? category : {};
    const id = String(source.id || source.categoryId || source.key || "").trim() || (index === 0 ? DEFAULT_TEMPLATE_CATEGORY_ID : modules.runtime.createId("tplcat"));
    const rawName = String(source.name || source.title || source.label || "").trim();
    const resolvedName = resolveKnownTemplateCategoryName(id, rawName);
    const name = resolvedName || (id === DEFAULT_TEMPLATE_CATEGORY_ID ? DEFAULT_TEMPLATE_CATEGORY_NAME : `分类 ${index + 1}`);
    const now = Date.now();
    return {
      id,
      name,
      createdAt: Number(source.createdAt) > 0 ? Number(source.createdAt) : now + index,
      updatedAt: Number(source.updatedAt) > 0 ? Number(source.updatedAt) : now + index
    };
  }

  function normalizeTemplateCategoryList(categories, templates = []) {
    const indexById = new Map();
    const out = [];
    const pushCategory = (category, index = out.length) => {
      const item = normalizeTemplateCategoryRecord(category, index);
      if (!item) return;
      if (indexById.has(item.id)) item.id = modules.runtime.createId("tplcat");
      indexById.set(item.id, out.length);
      out.push(item);
    };

    pushCategory({ id: DEFAULT_TEMPLATE_CATEGORY_ID, name: DEFAULT_TEMPLATE_CATEGORY_NAME }, 0);
    (Array.isArray(categories) ? categories : []).forEach((item, index) => {
      const normalized = normalizeTemplateCategoryRecord(item, index + 1);
      if (normalized.id === DEFAULT_TEMPLATE_CATEGORY_ID) {
        out[0] = {
          ...out[0],
          ...normalized,
          id: DEFAULT_TEMPLATE_CATEGORY_ID,
          name: isPlaceholderTemplateCategoryName(normalized.name) ? DEFAULT_TEMPLATE_CATEGORY_NAME : normalized.name
        };
        return;
      }
      if (!indexById.has(normalized.id)) {
        indexById.set(normalized.id, out.length);
        out.push(normalized);
      } else {
        const existingIndex = indexById.get(normalized.id);
        const existing = out[existingIndex];
        if (existing && isPlaceholderTemplateCategoryName(existing.name) && !isPlaceholderTemplateCategoryName(normalized.name)) {
          out[existingIndex] = { ...existing, name: normalized.name, updatedAt: Math.max(existing.updatedAt || 0, normalized.updatedAt || 0) };
        }
      }
    });

    (Array.isArray(templates) ? templates : []).forEach((template) => {
      const categoryId = String(template && template.categoryId || "").trim();
      if (!categoryId) return;
      const hintedName = resolveKnownTemplateCategoryName(
        categoryId,
        String(template.categoryName || template.group || template.page || "").trim()
      );
      if (indexById.has(categoryId)) {
        const existingIndex = indexById.get(categoryId);
        const existing = out[existingIndex];
        if (existing && isPlaceholderTemplateCategoryName(existing.name) && !isPlaceholderTemplateCategoryName(hintedName)) {
          out[existingIndex] = { ...existing, name: hintedName };
        }
        return;
      }
      pushCategory({ id: categoryId, name: hintedName || "导入分类" }, out.length);
    });

    return out;
  }

  function normalizeTemplateList(templates) {
    const seenIds = new Set();
    return (Array.isArray(templates) ? templates : [])
      .map((item, index) => normalizeTemplateRecord(item, index))
      .filter((item) => {
        if (!item) return false;
        if (seenIds.has(item.id)) item.id = modules.runtime.createId("tpl");
        seenIds.add(item.id);
        return true;
      });
  }

  function normalizeAppList(apps) {
    return (Array.isArray(apps) ? apps : [])
      .filter((item) => item && typeof item === "object")
      .map((item, index) => normalizeAppRecord(item, index))
      .filter((item) => item.appId);
  }

  function getAppInputCount(app) {
    return Array.isArray(app && app.inputs) ? app.inputs.length : 0;
  }

  function getAppDisplayName(app) {
    return String((app && (app.name || app.title)) || "未命名应用");
  }

  function getAppDisplayId(app) {
    return String((app && (app.appId || app.id)) || "-");
  }

  function isPromptLikeInput(input) {
    if (!input || typeof input !== "object") return false;
    if (input.promptLike === false) return false;
    const key = String(input.key || "").toLowerCase();
    const label = String(input.label || input.name || "").toLowerCase();
    const fieldType = String(input.fieldType || input.type || "").toLowerCase();
    const hint = `${key} ${label} ${fieldType}`;

    if (/prompt|negative|positive|hint/.test(hint)) return true;
    if (/提示词|负向|正向|输入文本|文本输入/.test(hint)) return true;
    if ((fieldType.includes("text") || fieldType.includes("string")) && /(input|text|string|文本|输入)/.test(hint)) return true;
    return false;
  }

  function buildDefaultFormValues(app) {
    const values = {};
    const inputs = Array.isArray(app && app.inputs) ? app.inputs : [];

    inputs.forEach((input) => {
      const key = String(input.key || "").trim();
      if (!key) return;

      if (input.type === "image" || input.type === "file") {
        values[key] = null;
        return;
      }

      if (input.default != null) {
        values[key] = input.default;
        return;
      }

      if (input.type === "boolean" || input.type === "switch" || input.type === "checkbox") {
        values[key] = false;
        return;
      }

      values[key] = "";
    });

    return values;
  }

  modules.state = {
    STORAGE_KEYS,
    DEFAULT_AI_OPTIMIZE_APP_ID,
    DEFAULT_GLOBAL_AI_OPTIMIZE_APP_ID,
    RUNNINGHUB_REGIONS,
    RUNNINGHUB_INVITE_CONFIG,
    getRunningHubInviteConfig,
    GRS_REGIONS,
    GRS_CHAT_MODEL_IDS,
    GRS_IMAGE_MODEL_IDS,
    MOMO_SERVICE_ENDPOINTS,
    MOMO_DEFAULT_API_URL,
    CUSTOM_API_FORMATS,
    GEMINI_ASPECT_RATIOS,
    GEMINI_BACKGROUND_OPTIONS,
    GEMINI_BANANA3_RESOLUTIONS,
    GEMINI_CHANNEL_PRESETS,
    GEMINI_CHAT_MODEL_IDS,
    GEMINI_IMAGE_MODEL_IDS,
    GEMINI_RESOLUTIONS,
    DEFAULT_SETTINGS,
    DEFAULT_THIRD_PARTY_SETTINGS,
    THIRD_PARTY_APP_ID,
    DEFAULT_THEME,
    THEME_STYLE_NAMES,
    THEME_PRESET_NAMES,
    DEFAULT_TEMPLATE_CATEGORY_ID,
    DEFAULT_TEMPLATE_CATEGORY_NAME,
    state,
    normalizeTheme,
    normalizeRunningHubRegion,
    normalizeGrsRegion,
    normalizeCustomApiFormat,
    normalizeGeminiChannelId,
    normalizeGeminiBackground,
    normalizeMomoEndpoint,
    getGeminiChannelModelDefaults,
    getGeminiChannelPreset,
    getGeminiImageModelCapabilities,
    getMidjourneyProtocol,
    isBanana3Model,
    isMaiguangLayeredBanana3Model,
    isMidjourneyModel,
    isMomoChannel,
    isOfficialGoogleGeminiChannel,
    isPureGeminiProtocol,
    getGrsRegionConfig,
    getGrsApiUrl,
    getGrsImageModelLabel,
    getDefaultAiOptimizeAppId,
    normalizeSettings,
    normalizeApiProfileRecord,
    normalizeApiProfileList,
    getActiveApiProfile,
    normalizeThirdPartySettings,
    getThirdPartyProviderDescriptor,
    isThirdPartyApp,
    normalizeGrsModelId,
    normalizeSearchText,
    fuzzyMatchText,
    isGrsNanoBananaModel,
    isGrsGptImageModel,
    getThirdPartyModelCapabilities,
    getThirdPartyApp,
    normalizeAppInputs,
    resolveAppId,
    normalizeAppRecord,
    normalizeAppList,
    normalizeTemplateRecord,
    normalizeTemplateCategoryRecord,
    normalizeTemplateCategoryList,
    normalizeTemplateList,
    getAppInputCount,
    getAppDisplayName,
    getAppDisplayId,
    isPromptLikeInput,
    buildDefaultFormValues
  };
})(window);
