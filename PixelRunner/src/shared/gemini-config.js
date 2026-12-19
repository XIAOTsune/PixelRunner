const DEFAULT_CHANNEL_ID = "aji";
export const GEMINI_MODEL_CATALOG_VERSION = 8;

const LEGACY_IMAGE_MODEL_IDS = Object.freeze([
  "gemini-2.5-flash-image",
  "gemini-2.5-flash-image-preview",
  "gemini-3-pro-image-preview",
  "gemini-3-pro-image-preview-1k",
  "gemini-3-pro-image-preview-2k",
  "gemini-3-pro-image-preview-4k"
]);

const LEGACY_CHAT_MODEL_IDS = Object.freeze([
  "gemini-2.5-flash",
  "gemini-3-pro-preview",
  "gemini-3-pro-preview-thinking"
]);

const AJI_IMAGE_MODEL_IDS = Object.freeze([
  "AJbanana2",
  "AJbanana2-1k",
  "AJbanana2-2k",
  "AJbanana2-4k",
  "AJbanana3",
  "AJbanana3-1k",
  "AJbanana3-2k",
  "AJbanana3-4k",
  "banana-pro",
  "banana-pro-1k",
  "banana-pro-2k",
  "banana-pro-4k",
  "Banana-pro-A-1k",
  "Banana-pro-A-2k",
  "Banana-pro-A-4k",
  "Banana-pro-D",
  "Banana-pro-D-1k",
  "Banana-pro-D-2k",
  "Banana-pro-D-4k",
  "gemini-2.5-flash-image",
  "gemini-3-pro-image-preview",
  "gemini-3-pro-image-preview-1k",
  "gemini-3-pro-image-preview-2k",
  "gemini-3-pro-image-preview-4k",
  "gemini-3.1-flash-image-preview",
  "gemini-3.1-flash-image-preview-1k",
  "gemini-3.1-flash-image-preview-2k",
  "gemini-3.1-flash-image-preview-4k",
  "gemini-3.1-flash-lite-image",
  "nano-banana-2",
  "nano-banana-2-1k",
  "nano-banana-2-2k",
  "nano-banana-2-4k",
  "WJbanana2",
  "WJbanana2-1K",
  "WJbanana2-1k",
  "WJbanana2-2K",
  "WJbanana2-2k",
  "WJbanana2-4K",
  "WJbanana2-4k"
]);

const AJI_CHAT_MODEL_IDS = Object.freeze([
  "gpt-5.5",
  "gpt-5.5-plus",
  "gpt-5.6-luna",
  "gpt-5.6-sol",
  "gpt-5.6-terra"
]);

const MOMO_IMAGE_MODEL_IDS = Object.freeze([
  "[c]gemini-3-pro-image-preview",
  "[c]gemini-3.1-flash-image-preview",
  "[m]gemini-3.1-flash-image-preview",
  "[yu]gemini-3-pro-image-preview",
  "[yu]gemini-3.1-flash-image-preview",
  "[yu]gemini-3.1-flash-lite-image"
]);

const MOMO_CHAT_MODEL_IDS = Object.freeze([
  "[文本]gemini-3-flash",
  "[文本]gemini-3.1-pro-preview",
  "[文本]gemini-3.5-flash",
  "[Yz-k]claude-opus-4-6",
  "[Yz-k]claude-opus-4-7",
  "[YZ-k]claude-opus-4-8",
  "[Yz]claude-opus-4-6",
  "[Yz]claude-opus-4-7",
  "[Yz]claude-opus-4-8",
  "tsc-gpt-5.4",
  "tsc-gpt-5.5",
  "tsc-gpt-5.6-luna",
  "tsc-gpt-5.6-sol",
  "tsc-gpt-5.6-terra",
  "tsc1-gpt-5.4",
  "tsc1-gpt-5.5",
  "tsc1-gpt-5.6-luna",
  "tsc1-gpt-5.6-sol",
  "tsc1-gpt-5.6-terra"
]);

const MAIGUANG_V9_MODEL = "midjourney V9";
const MAIGUANG_V9_RATIOS = ["1:1", "16:9", "9:16", "3:2", "2:3", "21:9"];
const MAIGUANG_IMAGE_MODEL_IDS = Object.freeze([
  "H原生-nano-banana-3",
  "KZ-gemini-nano-banana-3",
  "nano-banana3",
  "AS原生-gemini-3-pro-image-preview",
  "AS原生-gemini-3.1-flash-image-preview",
  "AS原生-gemini-nano-banana-2.1",
  "M-gemini-3-pro-image-preview",
  "M-nano-banana-2.1",
  "H原生-nano-banana-pro",
  "H原生-nano-banana-2.1",
  "低价AS原生-gemini-3-pro-image-preview",
  "低价AS原生-gemini-3.1-flash-image-preview",
  "低价AS原生-gemini-nano-banana-2.1",
  "gpt-image-2.6",
  "gpt-image-2.6-sunburst",
  "gpt-image-2.6-flare",
  "gpt-image-2.5",
  "gpt-image-2.5-sunburst",
  "gpt-image-2.5-flare",
  "gpt-image-2",
  "原生-gpt-image-2.6",
  "原生-gpt-image-2.5",
  MAIGUANG_V9_MODEL,
  "SM-Midjourney v8.2",
  "SM-Midjourney v8.2-2K"
]);

const MAIGUANG_CHAT_MODEL_IDS = Object.freeze([
  "低价-gemini-3.8-flash",
  "gpt-5.6-terra",
  "gpt-6-sol",
  "claude-sonnet-4-5",
  "claude-opus-5",
  "deepseek-v4.1-flash"
]);

const OPENAI_OFFICIAL_IMAGE_MODEL_IDS = Object.freeze([
  "gpt-image-1.5",
  "gpt-image-1",
  "gpt-image-1-mini",
  "dall-e-3"
]);

const OPENAI_OFFICIAL_CHAT_MODEL_IDS = Object.freeze([
  "gpt-4.1-mini",
  "gpt-4o-mini",
  "gpt-5-mini"
]);

const GOOGLE_OFFICIAL_IMAGE_MODEL_IDS = Object.freeze([
  "gemini-nano-banana-3",
  "gemini-3.1-flash-image-preview",
  "gemini-3-pro-image-preview",
  "gemini-2.5-flash-image"
]);

const GOOGLE_OFFICIAL_CHAT_MODEL_IDS = Object.freeze([
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-3-flash-preview",
  "gemini-3.1-pro-preview"
]);

export const CUSTOM_API_FORMATS = Object.freeze(["auto", "gemini"]);

export function normalizeCustomApiFormat(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "gemini" || normalized === "gemini-native" || normalized === "google") return "gemini";
  return "auto";
}

export const GEMINI_CHANNEL_MODEL_DEFAULTS = Object.freeze({
  aji: Object.freeze({ imageModels: AJI_IMAGE_MODEL_IDS, chatModels: AJI_CHAT_MODEL_IDS }),
  momo: Object.freeze({ imageModels: MOMO_IMAGE_MODEL_IDS, chatModels: MOMO_CHAT_MODEL_IDS }),
  maiguang: Object.freeze({ imageModels: MAIGUANG_IMAGE_MODEL_IDS, chatModels: MAIGUANG_CHAT_MODEL_IDS }),
  openai: Object.freeze({ imageModels: OPENAI_OFFICIAL_IMAGE_MODEL_IDS, chatModels: OPENAI_OFFICIAL_CHAT_MODEL_IDS }),
  google: Object.freeze({ imageModels: GOOGLE_OFFICIAL_IMAGE_MODEL_IDS, chatModels: GOOGLE_OFFICIAL_CHAT_MODEL_IDS }),
  custom: Object.freeze({ imageModels: Object.freeze([]), chatModels: Object.freeze([]) })
});

export const MOMO_SERVICE_ENDPOINTS = Object.freeze([
  Object.freeze({ url: "https://api.momoapi.icu", label: "国内优化（默认）", description: "默认地址，推荐使用" }),
  Object.freeze({ url: "https://api1.momoapi.icu", label: "国内优化（备用）", description: "备用地址" }),
  Object.freeze({ url: "https://api2.momoapi.icu", label: "无国内优化", description: "有代理时优先使用" })
]);

export const MOMO_DEFAULT_API_URL = "https://api.momoapi.icu";

export const MOMO_MJ_REFERENCES = Object.freeze([
  { key: "imageUrls", imageKey: "imageUrls", linksKey: "imageUrlLinks", legacyImageKey: "mjImage", zh: "内容与构图", en: "Content & composition" },
  { key: "styleUrls", imageKey: "styleUrls", linksKey: "styleUrlLinks", legacyImageKey: "mjStyleImage", zh: "风格与色调", en: "Style & colors" },
  { key: "characterUrls", imageKey: "characterUrls", linksKey: "characterUrlLinks", legacyImageKey: "mjCharacterImage", zh: "角色", en: "Character" },
  { key: "depthReferenceUrl", imageKey: "depthImage", linksKey: "depthReferenceUrl", legacyImageKey: "mjDepthImage", zh: "空间深度 · V9", en: "Depth · V9" }
]);

export function normalizeMomoEndpoint(value) {
  const input = String(value || "").trim().replace(/\/+$/, "");
  const match = MOMO_SERVICE_ENDPOINTS.find((ep) => ep.url === input);
  return match ? match.url : MOMO_DEFAULT_API_URL;
}

export const GEMINI_CHANNEL_PRESETS = Object.freeze({
  aji: Object.freeze({
    id: "aji",
    label: "阿吉 Aji",
    apiUrl: "https://ai.ajiai.top",
    keyUrl: "https://ai.ajiai.top",
    apiKeyPageUrl: "https://ai.ajiai.top/console/token",
    rechargePageUrl: "https://ai.ajiai.top/console/topup"
  }),
  momo: Object.freeze({
    id: "momo",
    label: "墨墨 Momo",
    apiUrl: MOMO_DEFAULT_API_URL,
    keyUrl: MOMO_DEFAULT_API_URL,
    apiKeyPageUrl: `${MOMO_DEFAULT_API_URL}/console/token`,
    rechargePageUrl: `${MOMO_DEFAULT_API_URL}/console/topup`
  }),
  maiguang: Object.freeze({
    id: "maiguang",
    label: "麦光 Maiguang",
    apiUrl: "https://maiguang.top",
    keyUrl: "https://maiguang.top",
    apiKeyPageUrl: "https://maiguang.top/keys",
    rechargePageUrl: "https://maiguang.top/wallet"
  }),
  openai: Object.freeze({
    id: "openai",
    label: "OpenAI 官方",
    apiUrl: "https://api.openai.com",
    keyUrl: "https://platform.openai.com",
    apiKeyPageUrl: "https://platform.openai.com/api-keys",
    rechargePageUrl: "https://platform.openai.com/settings/organization/billing/overview"
  }),
  google: Object.freeze({
    id: "google",
    label: "Gemini 官方",
    apiUrl: "https://generativelanguage.googleapis.com",
    keyUrl: "https://aistudio.google.com",
    apiKeyPageUrl: "https://aistudio.google.com/apikey",
    rechargePageUrl: "https://aistudio.google.com/usage"
  }),
  custom: Object.freeze({
    id: "custom",
    label: "自定义 NewAPI",
    apiUrl: "",
    keyUrl: "",
    apiKeyPageUrl: "",
    rechargePageUrl: ""
  })
});

export const GEMINI_IMAGE_MODEL_IDS = Object.freeze([...new Set([
  ...AJI_IMAGE_MODEL_IDS,
  ...MOMO_IMAGE_MODEL_IDS,
  ...MAIGUANG_IMAGE_MODEL_IDS,
  ...OPENAI_OFFICIAL_IMAGE_MODEL_IDS,
  ...GOOGLE_OFFICIAL_IMAGE_MODEL_IDS
])].filter((model) => !isMomoMidjourneyModel(model)));

export const GEMINI_CHAT_MODEL_IDS = Object.freeze([...new Set([
  ...AJI_CHAT_MODEL_IDS,
  ...MOMO_CHAT_MODEL_IDS,
  ...MAIGUANG_CHAT_MODEL_IDS,
  ...OPENAI_OFFICIAL_CHAT_MODEL_IDS,
  ...GOOGLE_OFFICIAL_CHAT_MODEL_IDS
])]);

export const GEMINI_ASPECT_RATIOS = Object.freeze([
  "auto",
  "1:1",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "5:4",
  "4:5",
  "21:9"
]);

export const GEMINI_BANANA3_STANDARD_ASPECT_RATIOS = Object.freeze([
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9"
]);

export const GEMINI_BANANA3_EXTRA_ASPECT_RATIOS = Object.freeze([
  "1:4",
  "4:1",
  "1:8",
  "8:1"
]);

export const GEMINI_BANANA3_ASPECT_RATIOS = Object.freeze([
  ...GEMINI_ASPECT_RATIOS,
  ...GEMINI_BANANA3_EXTRA_ASPECT_RATIOS
]);

export const GEMINI_RESOLUTIONS = Object.freeze(["1K", "2K", "4K"]);
export const GEMINI_BANANA3_RESOLUTIONS = Object.freeze(["1K", "2K", "4K", "8K"]);
export const GEMINI_BACKGROUND_OPTIONS = Object.freeze(["auto", "opaque", "transparent"]);
export const GEMINI_DEFAULT_BACKGROUND = "auto";

const BANANA3_MODEL_PATTERN = /(?:nano[\s_-]*banana|banana|香蕉)[\s_-]*3(?:\.\d+)?(?:$|[\s_-])/i;

export function isBanana3Model(value) {
  const model = normalizeGeminiModelId(value);
  if (!model) return false;
  return BANANA3_MODEL_PATTERN.test(model);
}

export function normalizeGeminiBackground(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return GEMINI_BACKGROUND_OPTIONS.includes(normalized) ? normalized : GEMINI_DEFAULT_BACKGROUND;
}

export function matchClosestStandardAspectRatio(width, height, candidates = GEMINI_BANANA3_STANDARD_ASPECT_RATIOS) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return "1:1";
  const targetRatio = w / h;
  const list = Array.isArray(candidates) && candidates.length ? candidates : GEMINI_BANANA3_STANDARD_ASPECT_RATIOS;
  let best = "1:1";
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const ratio of list) {
    const match = String(ratio || "").trim().match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
    if (!match) continue;
    const rw = Number(match[1]);
    const rh = Number(match[2]);
    if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw <= 0 || rh <= 0) continue;
    const distance = Math.abs(Math.log(targetRatio / (rw / rh)));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = ratio;
    }
  }
  return best;
}

export function resolveBanana3AspectRatio(aspectRatio, sourceImage = null) {
  const requested = String(aspectRatio || "").trim();
  if (requested && requested.toLowerCase() !== "auto" && /^\d+:\d+$/.test(requested)) {
    return requested;
  }
  if (sourceImage && typeof sourceImage === "object") {
    const width = Number(sourceImage.width || sourceImage.uploadWidth || sourceImage.originalWidth);
    const height = Number(sourceImage.height || sourceImage.uploadHeight || sourceImage.originalHeight);
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      return matchClosestStandardAspectRatio(width, height);
    }
  }
  return "1:1";
}

export function getGeminiImageModelCapabilities(model, channelId = "", apiUrl = "", apiFormat = "") {
  const normalizedModel = normalizeGeminiModelId(model);
  const midjourneyProtocol = getMidjourneyProtocol(normalizedModel, channelId, apiUrl, apiFormat);
  const midjourney = Boolean(midjourneyProtocol);
  const maiguangV9 = midjourneyProtocol === "maiguang-mj" && isMaiguangV9Model(model, channelId, apiUrl);
  const singleRequestMidjourney = midjourneyProtocol === "newapi-openai-images";
  const officialOpenAi = isOfficialOpenAiChannel(channelId, apiUrl);
  const banana3 = !midjourney && !officialOpenAi && isBanana3Model(normalizedModel);
  const supportsLayering = banana3 && isMaiguangLayeredBanana3Model(normalizedModel, channelId, apiUrl);
  return {
    model: normalizedModel,
    family: "gemini",
    isBanana3: banana3,
    midjourney,
    midjourneyProtocol,
    maiguangV9,
    aspectRatios: maiguangV9 ? [...MAIGUANG_V9_RATIOS] : singleRequestMidjourney
      ? ["1:1", "16:9", "9:16", "3:2", "2:3", "21:9"]
      : banana3 ? [...GEMINI_BANANA3_ASPECT_RATIOS] : [...GEMINI_ASPECT_RATIOS],
    resolutions: midjourney
      ? []
      : banana3
        ? [...GEMINI_BANANA3_RESOLUTIONS]
        : [...GEMINI_RESOLUTIONS],
    allowCustomAspectRatio: false,
    defaultAspectRatio: singleRequestMidjourney || maiguangV9 ? "1:1" : "auto",
    defaultResolution: "1K",
    defaultHd: /2k|4k|hd/i.test(normalizedModel) ? "true" : "false",
    supportsImageSize: !midjourney,
    supportsBackground: banana3,
    backgrounds: banana3 ? [...GEMINI_BACKGROUND_OPTIONS] : [],
    defaultBackground: banana3 ? GEMINI_DEFAULT_BACKGROUND : "",
    supportsLayering,
    defaultLayerMaxCount: supportsLayering ? 4 : 0,
    experimental: false
  };
}

export function normalizeGeminiChannelId(value) {
  const id = String(value || "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(GEMINI_CHANNEL_PRESETS, id) ? id : DEFAULT_CHANNEL_ID;
}

export function normalizeCustomNewApiUrl(value) {
  const input = String(value || "").trim();
  if (!input) return "";
  try {
    const url = new URL(input);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) return "";
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch (_) {
    return "";
  }
}

export function getGeminiChannelPreset(value) {
  return GEMINI_CHANNEL_PRESETS[normalizeGeminiChannelId(value)];
}

export function getGeminiChannelModelDefaults(value) {
  return GEMINI_CHANNEL_MODEL_DEFAULTS[normalizeGeminiChannelId(value)];
}

export function normalizeGeminiBaseUrl(value, channelId = DEFAULT_CHANNEL_ID) {
  const preset = getGeminiChannelPreset(channelId);
  try {
    const url = new URL(String(value || "").trim() || preset.apiUrl);
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch (_) {
    return preset.apiUrl;
  }
}

export function normalizeGeminiModelId(value) {
  return String(value || "").trim().replace(/^models\//i, "");
}

export function isMomoMidjourneyModel(value) {
  return normalizeGeminiModelId(value).toLowerCase() === "midjourney";
}

export function normalizeMomoModelId(value) {
  const model = normalizeGeminiModelId(value);
  return /^(mj_imagine|midjourney)$/i.test(model) ? "midjourney" : model;
}

export function isMomoNonCallableModel(value) {
  return /^(?:mj_imagine|midjourney_(?:fast|relax))$/i.test(normalizeGeminiModelId(value));
}

function normalizeStringList(value, fallback = []) {
  const source = Array.isArray(value) ? value : String(value || "").split(",");
  const seen = new Set();
  const output = [];
  source.forEach((item) => {
    const model = normalizeGeminiModelId(item);
    if (!model || seen.has(model)) return;
    seen.add(model);
    output.push(model);
  });
  return output.length ? output : [...fallback];
}

function createDefaultChannelSettings(channelId) {
  const preset = getGeminiChannelPreset(channelId);
  const modelDefaults = getGeminiChannelModelDefaults(channelId);
  return {
    apiUrl: preset.apiUrl,
    apiKey: "",
    apiFormat: channelId === "google" ? "gemini" : "auto",
    modelCatalogVersion: GEMINI_MODEL_CATALOG_VERSION,
    imageModels: [...modelDefaults.imageModels],
    chatModels: [...modelDefaults.chatModels],
    chatModel: modelDefaults.chatModels[0],
    selectedModel: channelId === "custom"
      ? ""
      : channelId === "momo"
        ? MOMO_IMAGE_MODEL_IDS[0]
        : channelId === "maiguang"
          ? MAIGUANG_IMAGE_MODEL_IDS[0]
          : channelId === "openai"
            ? OPENAI_OFFICIAL_IMAGE_MODEL_IDS[0]
            : channelId === "google"
              ? GOOGLE_OFFICIAL_IMAGE_MODEL_IDS[0]
              : "gemini-3-pro-image-preview",
    aspectRatio: "auto",
    resolution: "1K"
  };
}

export const DEFAULT_GEMINI_SETTINGS = Object.freeze({
  channelId: DEFAULT_CHANNEL_ID,
  ...createDefaultChannelSettings(DEFAULT_CHANNEL_ID),
  channels: Object.freeze({
    aji: Object.freeze(createDefaultChannelSettings("aji")),
    momo: Object.freeze(createDefaultChannelSettings("momo")),
    maiguang: Object.freeze(createDefaultChannelSettings("maiguang")),
    openai: Object.freeze(createDefaultChannelSettings("openai")),
    google: Object.freeze(createDefaultChannelSettings("google")),
    custom: Object.freeze(createDefaultChannelSettings("custom"))
  })
});

function normalizeChannelApiUrl(sourceApiUrl, channelId) {
  if (channelId === "custom") return normalizeCustomNewApiUrl(sourceApiUrl);
  if (channelId === "momo") {
    const stored = String(sourceApiUrl || "").trim().replace(/\/+$/, "");
    if (stored) return normalizeMomoEndpoint(stored);
    return MOMO_DEFAULT_API_URL;
  }
  return getGeminiChannelPreset(channelId).apiUrl;
}

function normalizeChannelSettings(value, channelId) {
  const source = value && typeof value === "object" ? value : {};
  const fallback = createDefaultChannelSettings(channelId);
  const shouldUpgradeCatalog = Number(source.modelCatalogVersion || 0) < GEMINI_MODEL_CATALOG_VERSION;
  const rawImageModels = Array.isArray(source.imageModels || source.models)
    ? (source.imageModels || source.models)
    : String(source.imageModels || source.models || "").split(",");
  const resolvedApiUrl = normalizeChannelApiUrl(source.apiUrl, channelId);
  const momo = isMomoChannel(channelId, resolvedApiUrl);
  // Version 7 bundled both aliases even for keys with no Midjourney access.
  const bundledMj = momo && shouldUpgradeCatalog && rawImageModels.some(item => /^mj_imagine$/i.test(normalizeGeminiModelId(item))) &&
    MOMO_IMAGE_MODEL_IDS.every(id => rawImageModels.includes(id));
  const listedModels = rawImageModels
    .filter(item => momo
      ? !isMomoNonCallableModel(item) && !(bundledMj && isMomoMidjourneyModel(item))
      : channelId === "custom" || !/^mj_imagine$/i.test(normalizeGeminiModelId(item)))
    .map(item => momo ? normalizeMomoModelId(item) : normalizeGeminiModelId(item))
    .filter(Boolean);
  const storedModel = momo ? normalizeMomoModelId(source.selectedModel) : normalizeGeminiModelId(source.selectedModel);
  const unsupportedChannelModel = momo
    ? isMomoNonCallableModel(storedModel) || isMomoMidjourneyModel(storedModel) && !listedModels.includes("midjourney")
    : channelId !== "custom" && /^mj_imagine$/i.test(storedModel);
  const requestedModel = unsupportedChannelModel || shouldUpgradeCatalog && LEGACY_IMAGE_MODEL_IDS.includes(storedModel) && !fallback.imageModels.includes(storedModel)
    ? fallback.selectedModel
    : (storedModel || fallback.selectedModel);
  const imageModels = normalizeStringList(
    [
      ...(shouldUpgradeCatalog ? fallback.imageModels : []),
      ...(listedModels.length ? listedModels : fallback.imageModels),
      requestedModel
    ],
    fallback.imageModels
  );
  const storedChatModel = normalizeGeminiModelId(source.chatModel);
  const requestedChatModel = shouldUpgradeCatalog && LEGACY_CHAT_MODEL_IDS.includes(storedChatModel) && !fallback.chatModels.includes(storedChatModel)
    ? fallback.chatModel
    : (storedChatModel || fallback.chatModel);
  const rawChatModels = Array.isArray(source.chatModels) ? source.chatModels : String(source.chatModels || "").split(",");
  const chatModels = normalizeStringList(
    [
      ...(shouldUpgradeCatalog ? fallback.chatModels : []),
      ...(rawChatModels.some((item) => String(item || "").trim()) ? rawChatModels : fallback.chatModels),
      requestedChatModel
    ],
    fallback.chatModels
  );
  const selectedModel = requestedModel || imageModels[0] || fallback.selectedModel;
  const capabilities = getGeminiImageModelCapabilities(selectedModel, channelId, resolvedApiUrl);
  const allowedRatios = capabilities.aspectRatios.length ? capabilities.aspectRatios : GEMINI_ASPECT_RATIOS;
  const allowedResolutions = capabilities.resolutions.length ? capabilities.resolutions : GEMINI_RESOLUTIONS;
  const requestedRatio = String(source.aspectRatio || fallback.aspectRatio).trim();
  const requestedResolution = String(source.resolution || fallback.resolution).trim().toUpperCase();
  return {
    apiUrl: resolvedApiUrl,
    apiKey: String(source.apiKey || "").trim(),
    apiFormat: channelId === "google"
      ? "gemini"
      : channelId === "custom"
        ? normalizeCustomApiFormat(source.apiFormat)
        : "auto",
    modelCatalogVersion: GEMINI_MODEL_CATALOG_VERSION,
    imageModels,
    chatModels,
    chatModel: requestedChatModel || chatModels[0] || fallback.chatModel,
    selectedModel,
    aspectRatio: allowedRatios.includes(requestedRatio) ? requestedRatio : capabilities.defaultAspectRatio,
    resolution: allowedResolutions.includes(requestedResolution) ? requestedResolution : fallback.resolution
  };
}

export function normalizeGeminiSettings(value) {
  const source = value && typeof value === "object" ? value : {};
  const channelId = normalizeGeminiChannelId(source.channelId);
  const storedChannels = source.channels && typeof source.channels === "object" ? source.channels : {};
  const channels = {};
  for (const id of Object.keys(GEMINI_CHANNEL_PRESETS)) {
    const stored = storedChannels[id] && typeof storedChannels[id] === "object" ? storedChannels[id] : {};
    const activeLegacy = id === channelId ? source : {};
    channels[id] = normalizeChannelSettings({ ...activeLegacy, ...stored }, id);
  }
  const active = channels[channelId];
  return {
    channelId,
    ...active,
    channels
  };
}

function getGeminiEndpoint(apiUrl, model = "") {
  const host = normalizeGeminiBaseUrl(apiUrl).replace(/\/v1(?:beta)?$/i, "");
  if (!model) return `${host}/v1beta/models`;
  return `${host}/v1beta/models/${encodeURIComponent(normalizeGeminiModelId(model))}:generateContent`;
}

export function getNewApiEndpoint(apiUrl, path) {
  const base = normalizeGeminiBaseUrl(apiUrl);
  const normalizedPath = String(path || "");
  if (/\/v1$/i.test(base) && /^\/v1(?:\/|$)/i.test(normalizedPath)) {
    return `${base}${normalizedPath.slice(3)}`;
  }
  return `${base}${normalizedPath}`;
}

function buildGeminiHeaders(apiKey) {
  const token = String(apiKey || "").trim();
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "Content-Type": "application/json"
  };
}

function buildGeminiNativeHeaders(apiKey, options = {}) {
  const token = String(apiKey || "").trim();
  const headers = {
    "x-goog-api-key": token,
    Accept: "application/json",
    "Content-Type": "application/json"
  };
  if (!options.pureGemini) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function buildGeminiModelsRequest(config = {}) {
  const pureGemini = isPureGeminiProtocol(config.channelId, config.apiUrl, config.apiFormat);
  const baseUrl = getGeminiEndpoint(config.apiUrl);
  return {
    url: pureGemini ? `${baseUrl}?pageSize=200` : baseUrl,
    options: {
      method: "GET",
      headers: buildGeminiNativeHeaders(config.apiKey, { pureGemini })
    }
  };
}

export function buildNewApiModelsRequest(config = {}) {
  return {
    url: getNewApiEndpoint(config.apiUrl, "/v1/models"),
    options: {
      method: "GET",
      headers: buildGeminiHeaders(config.apiKey)
    }
  };
}

export function buildNewApiPricingRequest(config = {}) {
  return {
    url: getNewApiEndpoint(config.apiUrl, "/api/pricing"),
    options: {
      method: "GET",
      headers: { "Content-Type": "application/json" }
    }
  };
}

export function buildNewApiChatRequest(config = {}) {
  const body = {
    model: normalizeGeminiModelId(config.model),
    messages: [],
    stream: false
  };
  const systemInstruction = String(config.systemInstruction || "").trim();
  if (systemInstruction) body.messages.push({ role: "system", content: systemInstruction });
  body.messages.push({ role: "user", content: String(config.prompt || "").trim() });
  return {
    url: getNewApiEndpoint(config.apiUrl, "/v1/chat/completions"),
    options: {
      method: "POST",
      headers: buildGeminiHeaders(config.apiKey),
      body: JSON.stringify(body)
    },
    body
  };
}

function buildGeminiMidjourneyPrompt(config = {}) {
  let prompt = String(config.prompt || "").trim();
  if (!prompt) throw new Error("请输入提示词");
  const existingFlags = new Set(Array.from(prompt.matchAll(/(?:^|\s)--([\w-]+)(?=\s|=|$)/g), match => match[1].toLowerCase()));
  const parts = [prompt];
  const version = String(config.modelVersion || "").trim();
  if (version && !existingFlags.has("v") && !existingFlags.has("niji")) {
    parts.push(version === "niji_8" ? "--niji 8" : `--v ${version}`);
  }
  if (String(config.style || "").trim() === "natural" && !existingFlags.has("raw")) parts.push("--raw");
  if (String(config.quality || "").trim() === "hd" && !existingFlags.has("hd")) parts.push("--hd");
  /** @type {[string, string, string[]?, [number, number]?][]} */
  const numericFlags = [
    ["stylize", "s", ["stylize"], [0, 1000]],
    ["chaos", "chaos", ["c"], [0, 100]],
    ["weird", "weird", ["w"]],
    ["imageWeight", "iw"],
    ["qualityValue", "q", ["quality"]],
    ["seed", "seed"]
  ];
  for (const [key, flag, aliases, bounds] of numericFlags) {
    if (existingFlags.has(flag) || (aliases || []).some(alias => existingFlags.has(alias))) continue;
    const raw = config[key];
    if (raw == null || String(raw).trim() === "") continue;
    const value = Number(raw);
    if (!Number.isFinite(value) || bounds && (value < bounds[0] || value > bounds[1])) {
      throw new Error(`--${flag} 参数无效`);
    }
    parts.push(`--${flag} ${value}`);
  }
  const exclude = String(config.negativePrompt || "").trim();
  if (exclude && !existingFlags.has("no")) parts.push(`--no ${exclude}`);
  if (config.tile === true && !existingFlags.has("tile")) parts.push("--tile");
  const depthUrls = newApiReferenceUrls(config.depthReferenceUrl || "", "深度参考");
  if (depthUrls.length > 1) throw new Error("只能填写一个深度参考地址");
  if (depthUrls.length && !existingFlags.has("dref")) parts.push(`--dref ${depthUrls[0]}`);
  const characterUrls = newApiReferenceUrls(config.characterUrls || [], "角色参考");
  if (characterUrls.length && !existingFlags.has("cref")) parts.push(`--cref ${characterUrls.join(" ")}`);
  return parts.join(" ");
}

export function buildGeminiGenerateRequest(config = {}) {
  const model = normalizeGeminiModelId(config.model);
  let prompt = String(config.prompt || "").trim();
  const images = Array.isArray(config.images) ? config.images : [];
  const banana3 = isBanana3Model(model);
  const isMidjourney = getMidjourneyProtocol(model, config.channelId, config.apiUrl, config.apiFormat) === "newapi-gemini-mj";
  if (isMidjourney) prompt = buildGeminiMidjourneyPrompt(config);
  const parts = [];
  if (prompt) parts.push({ text: prompt });
  images.forEach((image) => {
    const data = String(image && (image.data || image.base64) || "").trim();
    if (!data) return;
    parts.push({
      inlineData: {
        mimeType: String(image.mimeType || "image/png").trim() || "image/png",
        data
      }
    });
  });

  const responseModalities = Array.isArray(config.responseModalities) && config.responseModalities.length
    ? config.responseModalities.map((item) => String(item || "").trim().toUpperCase()).filter(Boolean)
    : ["TEXT", "IMAGE"];
  const generationConfig = { responseModalities };
  if (isMidjourney) {
    const speed = String(config.speed || "relax").trim().toLowerCase();
    if (!["relax", "fast"].includes(speed)) throw new Error("速度只能是 relax 或 fast");
    generationConfig.speed = speed;
    const modelVersion = String(config.modelVersion || "").trim();
    if (modelVersion) generationConfig.modelVersion = modelVersion;
    const imageUrls = newApiReferenceUrls(config.imageUrls || [], "垫图");
    const styleUrls = newApiReferenceUrls(config.styleUrls || [], "风格参考");
    if (imageUrls.length) generationConfig.imagePrompts = imageUrls.map(sourceUrl => ({ sourceType: "url", sourceUrl }));
    if (styleUrls.length) generationConfig.styleReferences = styleUrls.map(sourceUrl => ({ sourceType: "url", sourceUrl }));
  }
  const rawAspectRatio = String(config.aspectRatio || "").trim();
  const effectiveAspectRatio = banana3
    ? resolveBanana3AspectRatio(rawAspectRatio, config.sourceImage || images[0] || null)
    : (rawAspectRatio && rawAspectRatio.toLowerCase() !== "auto" ? rawAspectRatio : "");
  const imageSize = String(config.imageSize || config.resolution || "").trim().toUpperCase();
  const allowedImageSizes = banana3 ? GEMINI_BANANA3_RESOLUTIONS : GEMINI_RESOLUTIONS;
  const effectiveImageSize = allowedImageSizes.includes(imageSize) ? imageSize : "";
  const normalizedBackground = banana3 ? normalizeGeminiBackground(config.background) : "";
  const explicitBackground = normalizedBackground && normalizedBackground !== GEMINI_DEFAULT_BACKGROUND
    ? (String(config.backgroundCase || "").trim().toLowerCase() === "lower"
      ? normalizedBackground.toLowerCase()
      : normalizedBackground.toUpperCase())
    : "";
  const isMomo = isMomoChannel(config.channelId, config.apiUrl);

  if (responseModalities.includes("IMAGE") && (effectiveAspectRatio || effectiveImageSize || explicitBackground)) {
    generationConfig.imageConfig = {};
    if (effectiveAspectRatio) generationConfig.imageConfig.aspectRatio = effectiveAspectRatio;
    if (effectiveImageSize) generationConfig.imageConfig.imageSize = effectiveImageSize;
    if (explicitBackground) generationConfig.imageConfig.background = explicitBackground;
  }
  if (responseModalities.includes("IMAGE") && isMomo && normalizedBackground === "transparent") {
    generationConfig.responseFormat = { image: { mimeType: "IMAGE_PNG" } };
  }

  const body = {
    contents: [{ role: "user", parts }],
    generationConfig
  };
  const systemInstruction = String(config.systemInstruction || "").trim();
  if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };

  const pureGemini = isPureGeminiProtocol(config.channelId, config.apiUrl, config.apiFormat);
  return {
    url: getGeminiEndpoint(config.apiUrl, model),
    options: {
      method: "POST",
      headers: buildGeminiNativeHeaders(config.apiKey, { pureGemini }),
      body: JSON.stringify(body)
    },
    body
  };
}

export function parseGeminiModelsResponse(value) {
  const models = value && Array.isArray(value.models) ? value.models : [];
  const seen = new Set();
  return models
    .map((item) => ({
      id: normalizeGeminiModelId(item && (item.name || item.id)),
      displayName: String(item && item.displayName || "").trim(),
      description: String(item && item.description || "").trim(),
      supportedGenerationMethods: Array.isArray(item && item.supportedGenerationMethods) ? [...item.supportedGenerationMethods] : []
    }))
    .filter((item) => {
      if (!item.id || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
}

export function parseNewApiModelsResponse(value) {
  const models = Array.isArray(value)
    ? value
    : value && Array.isArray(value.data)
      ? value.data
      : value && Array.isArray(value.models)
        ? value.models
        : value && value.data && Array.isArray(value.data.data)
          ? value.data.data
          : value && value.data && Array.isArray(value.data.list)
            ? value.data.list
            : [];
  const seen = new Set();
  return models
    .map((item) => ({
      id: normalizeGeminiModelId(item && (item.id || item.name || item.model_name || item.modelName) || item),
      ownedBy: String(item && (item.owned_by || item.ownedBy) || "").trim()
    }))
    .filter((item) => {
      if (!item.id || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
}

export function parseNewApiPricingResponse(value) {
  const models = Array.isArray(value)
    ? value
    : value && Array.isArray(value.data)
      ? value.data
      : value && value.data && Array.isArray(value.data.data)
        ? value.data.data
        : value && value.data && Array.isArray(value.data.list)
          ? value.data.list
          : [];
  const seen = new Set();
  return models
    .map((item) => ({
      id: normalizeGeminiModelId(item && (item.model_name || item.modelName || item.id)),
      supportedEndpointTypes: Array.isArray(item && item.supported_endpoint_types)
        ? item.supported_endpoint_types.map((type) => String(type || "").trim().toLowerCase()).filter(Boolean)
        : [],
      enabledGroups: Array.isArray(item && item.enable_groups) ? [...item.enable_groups] : []
    }))
    .filter((item) => {
      if (!item.id || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
}

const NON_IMAGE_OR_VIDEO_MODEL_PATTERN = /(?:video|veo|sora|seedance|kling|hailuo|runway|luma|vidu|whisper|audio|speech|tts|asr|embedding|embed|rerank|moderation|realtime)/i;
const IMAGE_MODEL_HINT_PATTERN = /(?:image|banana|midjourney|(?:^|[^a-z0-9])mj(?=$|[^a-z0-9]|\d)|flux|seedream|imagen|dall-?e|ideogram|recraft|kolors|cogview|wanx|hidream|kontext|jimeng|gpt-image|qwen-image|z-image|grok-imagine|生图|绘图|画图|出图|即梦|香蕉)/i;
const OPENAI_IMAGE_PROTOCOL_PATTERN = /(?:gpt-image|dall-?e|seedream|flux|imagen|ideogram|recraft|kolors|cogview|wanx|hidream|kontext|jimeng|qwen-image|z-image|grok-imagine)/i;
const GEMINI_NATIVE_IMAGE_PATTERN = /(?:gemini|banana|香蕉)/i;
const MAIGUANG_MIDJOURNEY_MODEL_PATTERN = /(?:midjourney|mjdjourney|\bmj[\s_-]*v?\d)/i;
const MIDJOURNEY_PROXY_MODEL_PATTERN = /(?:midjourney|(?:^|[^a-z0-9])mj(?=$|[^a-z0-9]|\d))/i;
export const MAIGUANG_MJ_QUALITY_OPTIONS = Object.freeze(["0.25", "0.5", "1", "2"]);
const MAIGUANG_MJ_ASPECT_RATIOS = new Set(["1:1", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "21:9"]);
const OPENAI_RATIO_TO_SIZE_1K = Object.freeze({
  "1:1": "1024x1024",
  "16:9": "1536x1024",
  "9:16": "1024x1536",
  "3:2": "1536x1024",
  "2:3": "1024x1536",
  "4:3": "1408x1120",
  "3:4": "1120x1408",
  "5:4": "1280x1024",
  "4:5": "1024x1280",
  "21:9": "1792x896"
});
const OPENAI_RATIO_TO_SIZE_2K = Object.freeze({
  "1:1": "2048x2048",
  "16:9": "2560x1440",
  "9:16": "1440x2560",
  "3:2": "2496x1664",
  "2:3": "1664x2496",
  "4:3": "2304x1728",
  "3:4": "1728x2304",
  "5:4": "2240x1792",
  "4:5": "1792x2240",
  "21:9": "3136x1344"
});
const OPENAI_RATIO_TO_SIZE_4K = Object.freeze({
  "1:1": "4096x4096",
  "16:9": "4096x2304",
  "9:16": "2304x4096",
  "3:2": "3840x2560",
  "2:3": "2560x3840",
  "4:3": "4096x3072",
  "3:4": "3072x4096",
  "5:4": "3840x3072",
  "4:5": "3072x3840",
  "21:9": "4032x1728"
});
const OPENAI_TIER_RATIO_TO_SIZE = Object.freeze({
  "1k": OPENAI_RATIO_TO_SIZE_1K,
  "2k": OPENAI_RATIO_TO_SIZE_2K,
  "4k": OPENAI_RATIO_TO_SIZE_4K
});

const OPENAI_OFFICIAL_GPT_IMAGE_RATIO_TO_SIZE = Object.freeze({
  "1:1": "1024x1024",
  "16:9": "1536x1024",
  "3:2": "1536x1024",
  "4:3": "1536x1024",
  "5:4": "1536x1024",
  "21:9": "1536x1024",
  "9:16": "1024x1536",
  "2:3": "1024x1536",
  "3:4": "1024x1536",
  "4:5": "1024x1536"
});
const OPENAI_DALLE3_RATIO_TO_SIZE = Object.freeze({
  "1:1": "1024x1024",
  "16:9": "1792x1024",
  "3:2": "1792x1024",
  "4:3": "1792x1024",
  "5:4": "1792x1024",
  "21:9": "1792x1024",
  "9:16": "1024x1792",
  "2:3": "1024x1792",
  "3:4": "1024x1792",
  "4:5": "1024x1792"
});

export function isOfficialOpenAiChannel(channelId = "", apiUrl = "") {
  if (String(channelId || "").trim().toLowerCase() === "openai") return true;
  const host = String(apiUrl || "").trim().replace(/^https?:\/\//i, "");
  return /(^|\.)api\.openai\.com(?::\d+)?(?:\/|$)/i.test(host);
}

export function isOfficialGoogleGeminiChannel(channelId = "", apiUrl = "") {
  if (String(channelId || "").trim().toLowerCase() === "google") return true;
  const host = String(apiUrl || "").trim().replace(/^https?:\/\//i, "");
  return /(^|\.)generativelanguage\.googleapis\.com(?::\d+)?(?:\/|$)/i.test(host);
}

export function isPureGeminiProtocol(channelId = "", apiUrl = "", apiFormat = "") {
  if (isOfficialGoogleGeminiChannel(channelId, apiUrl)) return true;
  return normalizeCustomApiFormat(apiFormat) === "gemini";
}

export function isMaiguangChannel(channelId = "", apiUrl = "") {
  if (String(channelId || "").trim().toLowerCase() === "maiguang") return true;
  const host = String(apiUrl || "").trim().replace(/^https?:\/\//i, "");
  return /(^|\.)maiguang\.top(?::\d+)?(?:\/|$)/i.test(host);
}

export function isMaiguangLayeredBanana3Model(model, channelId = "", apiUrl = "") {
  const normalizedModel = normalizeGeminiModelId(model);
  return isMaiguangChannel(channelId, apiUrl) && /^kz/i.test(normalizedModel) && isBanana3Model(normalizedModel);
}

export function isMomoChannel(channelId = "", apiUrl = "") {
  if (String(channelId || "").trim().toLowerCase() === "momo") return true;
  const host = String(apiUrl || "").trim().replace(/^https?:\/\//i, "");
  return /(^|\.)momoapi\.icu(?::\d+)?(?:\/|$)/i.test(host);
}

export function getOpenAiImageSizeTier(resolution, options = {}) {
  if (isOfficialOpenAiChannel(options.channelId, options.apiUrl)) return "";
  const normalized = String(resolution || "").trim().toLowerCase();
  if (normalized === "1k" || normalized === "2k" || normalized === "4k") return normalized;
  return "";
}

export function getOpenAiImageSize(aspectRatio, model = "", options = {}) {
  const ratio = String(aspectRatio || "").trim();
  if (!ratio || ratio === "auto") return "";
  const normalizedModel = normalizeGeminiModelId(model).toLowerCase();
  if (/^dall-?e-?3$/i.test(normalizedModel)) {
    return OPENAI_DALLE3_RATIO_TO_SIZE[ratio] || "";
  }
  if (/^dall-?e-?2$/i.test(normalizedModel)) {
    return "1024x1024";
  }
  if (isOfficialOpenAiChannel(options.channelId, options.apiUrl) || /^gpt-image-1(?:[.\-_]|$)/i.test(normalizedModel)) {
    return OPENAI_OFFICIAL_GPT_IMAGE_RATIO_TO_SIZE[ratio] || "";
  }
  const tier = getOpenAiImageSizeTier(options.resolution, options) || "1k";
  const table = OPENAI_TIER_RATIO_TO_SIZE[tier] || OPENAI_RATIO_TO_SIZE_1K;
  return table[ratio] || OPENAI_RATIO_TO_SIZE_1K[ratio] || "";
}

export function getOpenAiImageQuality(resolution, model = "", options = {}) {
  if (!isOfficialOpenAiChannel(options.channelId, options.apiUrl)) return "";
  const res = String(resolution || "").trim().toUpperCase();
  if (!res) return "";
  const normalizedModel = normalizeGeminiModelId(model).toLowerCase();
  if (/^dall-?e-?3$/i.test(normalizedModel)) {
    return res === "2K" || res === "4K" ? "hd" : "standard";
  }
  if (/^dall-?e-?2$/i.test(normalizedModel)) {
    return "";
  }
  if (res === "2K" || res === "4K") return "high";
  if (res === "1K") return "medium";
  return "";
}

export function isLikelyGeminiImageModel(value) {
  const model = normalizeGeminiModelId(value);
  if (!model) return false;
  if (isMomoMidjourneyModel(model)) return true;
  if (NON_IMAGE_OR_VIDEO_MODEL_PATTERN.test(model)) return false;
  return IMAGE_MODEL_HINT_PATTERN.test(model);
}

export function isMaiguangMidjourneyModel(model, channelId = "", apiUrl = "") {
  const normalizedModel = normalizeGeminiModelId(model);
  if (!normalizedModel) return false;
  return isMaiguangChannel(channelId, apiUrl) && MAIGUANG_MIDJOURNEY_MODEL_PATTERN.test(normalizedModel);
}

export function isMaiguangV9Model(model, channelId = "", apiUrl = "") {
  return isMaiguangChannel(channelId, apiUrl) && normalizeGeminiModelId(model).toLowerCase() === MAIGUANG_V9_MODEL.toLowerCase();
}

export function isMidjourneyProxyModel(model, channelId = "", apiUrl = "") {
  const normalizedModel = normalizeGeminiModelId(model);
  if (!normalizedModel) return false;
  if (isMaiguangMidjourneyModel(normalizedModel, channelId, apiUrl)) return false;
  if (isMomoMidjourneyModel(normalizedModel)) return false;
  if (isMomoChannel(channelId, apiUrl) && isMomoNonCallableModel(normalizedModel)) return false;
  return MIDJOURNEY_PROXY_MODEL_PATTERN.test(normalizedModel);
}

export function getMidjourneyProtocol(model, channelId = "", apiUrl = "", apiFormat = "") {
  if (normalizeCustomApiFormat(apiFormat) === "gemini" &&
      !isOfficialGoogleGeminiChannel(channelId, apiUrl) &&
      MIDJOURNEY_PROXY_MODEL_PATTERN.test(normalizeGeminiModelId(model))) {
    return "newapi-gemini-mj";
  }
  if (isMaiguangMidjourneyModel(model, channelId, apiUrl)) return "maiguang-mj";
  if (isMomoMidjourneyModel(model) && !isOfficialGoogleGeminiChannel(channelId, apiUrl)) return "newapi-openai-images";
  if (isMidjourneyProxyModel(model, channelId, apiUrl)) return "mj-proxy";
  return "";
}

export function isMidjourneyModel(model, channelId = "", apiUrl = "", apiFormat = "") {
  return Boolean(getMidjourneyProtocol(model, channelId, apiUrl, apiFormat));
}

export function isOpenAiImageProtocolModel(model, channelId = "", apiUrl = "", apiFormat = "") {
  const normalizedModel = normalizeGeminiModelId(model);
  if (!normalizedModel) return false;
  if (isPureGeminiProtocol(channelId, apiUrl, apiFormat)) return false;
  if (isOfficialOpenAiChannel(channelId, apiUrl)) return true;
  if (isMaiguangLayeredBanana3Model(normalizedModel, channelId, apiUrl)) return true;
  if (getMidjourneyProtocol(normalizedModel, channelId, apiUrl) === "newapi-openai-images") return true;
  if (isMidjourneyProxyModel(normalizedModel, channelId, apiUrl)) return false;
  if (isMaiguangMidjourneyModel(normalizedModel, channelId, apiUrl)) return true;
  if (OPENAI_IMAGE_PROTOCOL_PATTERN.test(normalizedModel)) return true;
  if (MAIGUANG_MIDJOURNEY_MODEL_PATTERN.test(normalizedModel)) return true;
  return !GEMINI_NATIVE_IMAGE_PATTERN.test(normalizedModel);
}

export function getMaiguangV9Options(config) {
  const size = !config.aspectRatio || config.aspectRatio === "auto" ? "1:1" : config.aspectRatio;
  const speed = config.speed || "relax";
  const style = config.style || "vivid";
  if (!MAIGUANG_V9_RATIOS.includes(size)) throw new Error("麦光 V9 不支持该画幅，请重新选择比例");
  if (!["relax", "fast"].includes(speed)) throw new Error("麦光 V9 仅支持 Relax 或 Fast 速度");
  if (!["vivid", "natural"].includes(style)) throw new Error("请重新选择麦光 V9 风格");
  if (!["content", "style", "character"].includes(config.mainImageRole || "content")) throw new Error("请重新选择麦光 V9 主图用途");
  return {
    model: MAIGUANG_V9_MODEL, model_version: "9", n: 4, size, speed, style,
    quality: String(config.hd) === "true" || config.quality === "hd" ? "hd" : "standard",
    response_format: config.responseFormat === "b64_json" ? "b64_json" : "url"
  };
}

export function buildOpenAiImageGenerateRequest(config = {}) {
  const model = normalizeGeminiModelId(config.model);
  const prompt = String(config.prompt || "").trim();
  const aspectRatio = String(config.aspectRatio || "").trim();
  const resolution = String(config.resolution || "").trim().toUpperCase();
  const isMaiguangMj = isMaiguangMidjourneyModel(model, config.channelId, config.apiUrl);

  const body = {
    model,
    prompt,
    n: 1
  };

  if (isMaiguangV9Model(model, config.channelId, config.apiUrl)) {
    Object.assign(body, getMaiguangV9Options(config));
    const references = config.referenceImages || [config.referenceImage];
    references.forEach((url, index) => {
      if (!url) return;
      if (!/^https?:\/\/[^\s/]+(?:\/\S*)?$/i.test(url)) throw new Error("麦光 V9 参考图必须使用图片网址");
      const role = index === 0 ? config.mainImageRole : "content";
      const key = role === "style" ? "style_references" : role === "character" ? "character_references" : "image_prompts";
      if (!body[key]) body[key] = [];
      body[key].push({ source_type: "url", source_url: url });
    });
  } else if (isMaiguangMj) {
    if (MAIGUANG_MJ_ASPECT_RATIOS.has(aspectRatio)) body.size = aspectRatio;
    const rawQuality = String(config.quality || "").trim();
    body.quality = MAIGUANG_MJ_QUALITY_OPTIONS.includes(rawQuality) ? rawQuality : "1";
    const explicitHd = config.hd;
    if (explicitHd === true || String(explicitHd || "").trim().toLowerCase() === "true") {
      body.hd = true;
    } else if (explicitHd === false || String(explicitHd || "").trim().toLowerCase() === "false") {
      body.hd = false;
    } else {
      body.hd = /2k|4k|hd/i.test(model) || resolution === "2K" || resolution === "4K";
    }
    const refImages = (Array.isArray(config.referenceImages) ? config.referenceImages : [])
      .map(value => String(value || "").trim()).filter(Boolean);
    const refImage = String(config.referenceImage || "").trim();
    if (/^TL-Mjdjourney-凯多$/i.test(model) && refImages.length) body.image = refImages;
    else if (refImages.length) body.image = refImages[0];
    else if (refImage) body.image = refImage;
  } else {
    const isOfficial = isOfficialOpenAiChannel(config.channelId, config.apiUrl);
    const isMaiguang = isMaiguangChannel(config.channelId, config.apiUrl);
    const mappedSize = getOpenAiImageSize(aspectRatio, model, {
      channelId: config.channelId,
      apiUrl: config.apiUrl,
      resolution
    });
    if (mappedSize) body.size = mappedSize;
    if (!isOfficial) {
      const sizeTier = getOpenAiImageSizeTier(resolution, { channelId: config.channelId, apiUrl: config.apiUrl });
      if (sizeTier) body.size_tier = sizeTier;
      if (aspectRatio && aspectRatio !== "auto") body.aspect_ratio = aspectRatio;
      if (isMaiguang) {
        const responseFormat = String(config.responseFormat || "url").trim().toLowerCase();
        body.response_format = responseFormat === "b64_json" ? "b64_json" : "url";
      }
    }
    const mappedQuality = getOpenAiImageQuality(resolution, model, { channelId: config.channelId, apiUrl: config.apiUrl });
    if (mappedQuality) body.quality = mappedQuality;
  }

  return {
    url: getNewApiEndpoint(config.apiUrl, "/v1/images/generations"),
    options: {
      method: "POST",
      headers: buildGeminiHeaders(config.apiKey),
      body: JSON.stringify(body)
    },
    body
  };
}

export function buildMaiguangLayeredBanana3Request(config = {}) {
  const model = normalizeGeminiModelId(config.model);
  const prompt = String(config.prompt || "").trim();
  const requestedSize = String(config.aspectRatio || "auto").trim().toLowerCase();
  const size = requestedSize === "auto" || GEMINI_BANANA3_ASPECT_RATIOS.includes(requestedSize) ? requestedSize : "auto";
  const requestedResolution = String(config.resolution || "1k").trim().toLowerCase();
  const resolution = ["1k", "2k", "4k", "8k"].includes(requestedResolution) ? requestedResolution : "1k";
  const layer = config.layer === true || String(config.layer || "").trim().toLowerCase() === "true";
  const body = {
    model,
    prompt,
    size,
    resolution,
    n: 1,
    response_format: String(config.responseFormat || "url").trim().toLowerCase() === "b64_json" ? "b64_json" : "url"
  };

  const images = (Array.isArray(config.images) ? config.images : [])
    .map(value => String(value || "").trim())
    .filter(value => /^data:image\/[a-z0-9.+-]+;base64,/i.test(value));
  if (images.length === 1) body.image = images[0];
  else if (images.length > 1) body.images = images;

  if (layer) {
    body.layer = true;
    const requestedCount = Number(config.layerMaxCount ?? config.layer_max_count);
    body.layer_max_count = Number.isInteger(requestedCount) && requestedCount >= 2 && requestedCount <= 6 ? requestedCount : 4;
  } else {
    const background = normalizeGeminiBackground(config.background);
    if (background !== GEMINI_DEFAULT_BACKGROUND) {
      body.background = background;
      if (background === "transparent") body.output_format = "png";
    }
  }

  const thinkingLevel = String(config.thinkingLevel || "").trim().toLowerCase();
  if (["medium", "high"].includes(thinkingLevel)) body.thinking_level = thinkingLevel;

  const headers = buildGeminiHeaders(config.apiKey);
  if (config.requestId) {
    headers["X-Request-Id"] = config.requestId;
    headers["Idempotency-Key"] = config.requestId;
  }
  return {
    url: getNewApiEndpoint(config.apiUrl, "/v1/images/generations"),
    options: {
      method: "POST",
      headers,
      body: JSON.stringify(body)
    },
    body
  };
}

function parseOpenAiImageEntry(item) {
  if (!item) return null;
  if (typeof item === "string") {
    const text = item.trim();
    if (!text) return null;
    if (/^https?:\/\//i.test(text)) return { mimeType: "", data: "", dataUrl: "", url: text };
    const dataUrlMatch = text.match(/^data:([^;,]+)?;base64,(.+)$/i);
    if (dataUrlMatch) {
      const mimeType = String(dataUrlMatch[1] || "image/png").trim() || "image/png";
      const data = String(dataUrlMatch[2] || "").trim();
      return data ? { mimeType, data, dataUrl: `data:${mimeType};base64,${data}`, url: "" } : null;
    }
    return null;
  }
  if (typeof item !== "object") return null;
  const rawUrl = String(item.url || item.image_url || item.imageUrl || "").trim();
  if (/^https?:\/\//i.test(rawUrl)) {
    return { mimeType: "", data: "", dataUrl: "", url: rawUrl };
  }
  const urlDataMatch = rawUrl.match(/^data:([^;,]+)?;base64,(.+)$/i);
  if (urlDataMatch) {
    const mimeType = String(urlDataMatch[1] || "image/png").trim() || "image/png";
    const data = String(urlDataMatch[2] || "").trim();
    return data ? { mimeType, data, dataUrl: `data:${mimeType};base64,${data}`, url: "" } : null;
  }
  const b64 = String(item.b64_json || item.b64Json || item.base64 || (typeof item.result === "string" ? item.result : "") || "").trim();
  if (b64) {
    const dataUrlMatch = b64.match(/^data:([^;,]+)?;base64,(.+)$/i);
    if (dataUrlMatch) {
      const mimeType = String(dataUrlMatch[1] || "image/png").trim() || "image/png";
      const data = String(dataUrlMatch[2] || "").trim();
      return data ? { mimeType, data, dataUrl: `data:${mimeType};base64,${data}`, url: "" } : null;
    }
    if (!/^https?:\/\//i.test(b64)) {
      const mimeType = String(item.mime_type || item.mimeType || "image/png").trim() || "image/png";
      return { mimeType, data: b64, dataUrl: `data:${mimeType};base64,${b64}`, url: "" };
    }
    return { mimeType: "", data: "", dataUrl: "", url: b64 };
  }
  return null;
}

const OPENAI_IMAGE_CONTAINER_KEYS = ["data", "output", "images", "image_urls", "results", "result", "artifacts"];

export function parseOpenAiImageResponse(value, { preserveOrder = false } = {}) {
  const images = [];
  const seen = new Set();
  const pushItem = (raw) => {
    const parsed = parseOpenAiImageEntry(raw);
    if (!parsed) return;
    if (!preserveOrder) {
      const key = parsed.url || parsed.data;
      if (seen.has(key)) return;
      seen.add(key);
    }
    images.push(parsed);
  };
  const collectContainer = (container, depth = 0) => {
    if (!container || depth > 2) return;
    if (Array.isArray(container)) {
      container.forEach((item) => pushItem(item));
      return;
    }
    if (typeof container === "string") {
      pushItem(container);
      return;
    }
    if (typeof container !== "object") return;
    pushItem(container);
    for (const key of OPENAI_IMAGE_CONTAINER_KEYS) {
      if (Object.prototype.hasOwnProperty.call(container, key) && container[key] != null) {
        collectContainer(container[key], depth + 1);
      }
    }
  };
  if (value && typeof value === "object") {
    for (const key of OPENAI_IMAGE_CONTAINER_KEYS) {
      if (Object.prototype.hasOwnProperty.call(value, key) && value[key] != null) {
        collectContainer(value[key], 1);
      }
    }
  }
  return { image: images[0] || null, images };
}

export function buildMomoMidjourneyImagineRequest(config = {}) {
  let prompt = String(config.prompt || "").trim();
  const aspectRatio = String(config.aspectRatio || "").trim();
  if (aspectRatio && aspectRatio !== "auto" && /^\d+:\d+$/.test(aspectRatio) && !/(?:^|\s)--(?:ar|aspect)\b/i.test(prompt)) {
    prompt = prompt ? `${prompt} --ar ${aspectRatio}` : `--ar ${aspectRatio}`;
  }
  const body = { prompt };
  const mode = String(config.mode || "").trim().toLowerCase();
  if (mode === "fast" || mode === "relax" || mode === "turbo") body.mode = mode;
  const botType = String(config.botType || "").trim().toUpperCase();
  if (botType === "NIJI_JOURNEY") body.botType = botType;
  const base64Array = Array.isArray(config.base64Array)
    ? config.base64Array.map((item) => String(item || "").trim()).filter((item) => /^data:image\/[^;,]+;base64,/i.test(item))
    : [];
  if (base64Array.length) body.base64Array = base64Array;
  const state = String(config.state || "").trim();
  if (state) body.state = state;
  const channelId = String(config.channelId || "momo").trim() || "momo";
  return {
    url: `${normalizeGeminiBaseUrl(config.apiUrl, channelId)}/mj/submit/imagine`,
    options: {
      method: "POST",
      headers: buildGeminiHeaders(config.apiKey),
      body: JSON.stringify(body)
    },
    body
  };
}

export function buildMomoMidjourneyTaskRequest(config = {}) {
  const taskId = encodeURIComponent(String(config.taskId || "").trim());
  const channelId = String(config.channelId || "momo").trim() || "momo";
  return {
    url: `${normalizeGeminiBaseUrl(config.apiUrl, channelId)}/mj/task/${taskId}/fetch`,
    options: {
      method: "GET",
      headers: buildGeminiHeaders(config.apiKey)
    }
  };
}

function newApiMidjourneyNumericValue(config, key, flag, bounds = null) {
  const raw = config[key];
  if (raw == null || String(raw).trim() === "") return "";
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${flag} 必须是数字`);
  if (bounds && (value < bounds[0] || value > bounds[1])) {
    throw new Error(`${flag} 必须在 ${bounds[0]} 至 ${bounds[1]} 之间`);
  }
  return String(value);
}

function isNonPublicMomoReferenceHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const octets = ipv4.slice(1).map(Number);
    if (octets.some(value => value > 255)) return true;
    const [a, b] = octets;
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 ||
      a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 ||
      a === 198 && (b === 18 || b === 19);
  }
  if (host.includes(":")) {
    if (host === "::" || host === "::1" || host.startsWith("fc") || host.startsWith("fd") ||
        /^fe[89ab]/.test(host) || host.startsWith("ff")) return true;
    const mappedIpv4 = host.match(/(?:^|:)ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedIpv4) return isNonPublicMomoReferenceHost(mappedIpv4[1]);
  }
  return false;
}

function newApiReferenceUrls(value, label) {
  const entries = Array.isArray(value) ? value : String(value || "").split(/\r?\n/);
  return entries.map(item => String(item || "").trim()).filter(Boolean).map(url => {
    let parsed;
    try { parsed = new URL(url); } catch (_) {}
    if (!parsed || !/^https?:\/\//i.test(url) || /\s/.test(url) || parsed.username || parsed.password ||
        isNonPublicMomoReferenceHost(parsed.hostname)) {
      throw new Error(`${label}必须填写公网可访问的 HTTP(S) 图片地址，每行一个`);
    }
    return url;
  });
}

function buildMomoMidjourneyPrompt(config, depthUrl) {
  const prompt = String(config.prompt || "").trim();
  if (!prompt) throw new Error("请输入提示词");
  const parts = [prompt];
  const flags = new Set(Array.from(prompt.matchAll(/(?:^|\s)--([\w-]+)(?=\s|=|$)/g), match => match[1].toLowerCase()));
  /** @type {[string, string, string?, [number, number]?][]} */
  const numericFlags = [
    ["stylize", "s", "stylize", [0, 1000]],
    ["chaos", "chaos", "c", [0, 100]],
    ["weird", "weird", "w"],
    ["imageWeight", "iw"],
    ["qualityValue", "q", "quality"],
    ["seed", "seed"]
  ];
  for (const [key, flag, alias, bounds] of numericFlags) {
    if (flags.has(flag) || flags.has(alias)) continue;
    const value = newApiMidjourneyNumericValue(config, key, `--${flag}`, bounds);
    if (value !== "") parts.push(`--${flag} ${value}`);
  }
  const exclude = String(config.negativePrompt || "").trim();
  if (exclude && !flags.has("no")) parts.push(`--no ${exclude}`);
  if (config.tile === true && !flags.has("tile")) parts.push("--tile");
  if (depthUrl && !flags.has("dref")) parts.push(`--dref ${depthUrl}`);
  return parts.join(" ");
}

export function getMomoVersionOptions(values) {
  const flag = String(values.prompt || "").match(/(?:^|\s)--(v|version|niji)(?:\s+|=)([\d.]+)/i);
  const version = flag ? (flag[1].toLowerCase() === "niji" ? "niji_" : "") + flag[2] :
    String(values.model_version || values.modelVersion || values.version || "9").trim();
  return {
    version, fromPrompt: Boolean(flag),
    hd: ["9", "8.2"].includes(version),
    detail: version === "7",
    effects: ["9", "8.2", "7"].includes(version),
    depth: version === "9"
  };
}

export function getMomoReferenceUrls(ref, value) {
  const urls = newApiReferenceUrls(value, ref.zh + "参考图");
  if (ref.key === "depthReferenceUrl" && urls.length > 1) throw new Error("只能填写一个深度参考地址");
  return urls;
}

export function getMidjourneyReferenceData(asset) {
  return asset?.uploadDataUrl || asset?.uploadBase64 || asset?.dataUrl || asset?.base64 || "";
}

export function getMomoMidjourneyReferenceLinks(config) {
  const source = config && typeof config === "object" ? config : {};
  const references = {};
  for (const ref of MOMO_MJ_REFERENCES) {
    if (source[ref.legacyImageKey]) {
      throw new Error("旧参考图字段无法使用。请在当前 MJ 参考图卡片重新捕获或导入图片，也可粘贴公网图片链接。");
    }
    const candidate = source[ref.imageKey];
    const isCapture = Boolean(getMidjourneyReferenceData(candidate));
    const explicitLinks = source[ref.linksKey];
    const linksValue = explicitLinks != null && String(explicitLinks).trim()
      ? explicitLinks : isCapture ? "" : candidate?.url || candidate;
    references[ref.key] = getMomoReferenceUrls(ref, linksValue);
    if (ref.key === "depthReferenceUrl" && candidate) {
      if (!getMomoVersionOptions(source).depth) throw new Error("深度参考需要 V9，请切换版本或移除深度参考。");
      if (String(explicitLinks || "").trim() || /(?:^|\s)--dref(?:\s|=|$)/i.test(source.prompt || "")) {
        throw new Error("深度参考只能使用一张图片，请移除深度参考图或链接（--dref）。");
      }
    }
  }
  return references;
}

export function buildNewApiMidjourneyImageGenerationRequest(config = {}) {
  const references = getMomoMidjourneyReferenceLinks(config);
  const speed = String(config.speed || "relax").trim();
  if (!["relax", "fast"].includes(speed)) throw new Error("速度只能是 relax 或 fast");
  const body = { model: "midjourney", prompt: buildMomoMidjourneyPrompt(config, references.depthReferenceUrl[0]), speed };
  const size = String(config.aspectRatio || config.size || "").trim();
  if (size && size !== "auto") {
    if (!/^[1-9]\d*[:x][1-9]\d*$/i.test(size)) throw new Error("比例或尺寸格式无效");
    body.size = size;
  }
  for (const [key, raw, options] of [
    ["quality", config.quality, ["standard", "hd"]],
    ["style", config.style, ["vivid", "natural"]],
    ["model_version", config.model_version || config.modelVersion || config.version, ["9", "8.2", "7", "6.1", "niji_8"]],
    ["response_format", config.response_format || config.responseFormat || "url", ["url", "b64_json"]]
  ]) {
    const value = String(raw || "").trim();
    if (!value) continue;
    if (!options.includes(value)) throw new Error(`${key} 仅支持 ${options.join("、")}`);
    body[key] = value;
  }

  const useInlineReferences = !isMomoChannel(config.channelId, config.apiUrl);
  for (const [key, field, dataKey] of [
    ["imageUrls", "image_prompts", "imagePromptBase64"],
    ["styleUrls", "style_references", "styleReferenceBase64"],
    ["characterUrls", "character_references", "characterReferenceBase64"]
  ]) {
    // Only custom relays use inline references. Momo requires signed upload URLs.
    const base64 = useInlineReferences ? String(config[dataKey] || "").trim() : "";
    const items = references[key].map(source_url => ({ source_type: "url", source_url }));
    if (base64) items.unshift({ source_type: "base64", source_url: base64 });
    if (items.length) body[field] = items;
  }

  return {
    url: getNewApiEndpoint(config.apiUrl, "/v1/images/generations?async=true"),
    options: { method: "POST", headers: buildGeminiHeaders(config.apiKey), body: JSON.stringify(body) },
    body
  };
}

export const buildMomoMidjourneyImageGenerationRequest = buildNewApiMidjourneyImageGenerationRequest;

export function buildNewApiMidjourneyImageStatusRequest(config = {}) {
  const taskId = String(config.taskId || "").trim();
  if (!taskId) throw new Error("缺少 Midjourney task_id");
  return {
    url: getNewApiEndpoint(config.apiUrl, "/v1/images/generations"),
    options: {
      method: "POST",
      headers: buildGeminiHeaders(config.apiKey),
      body: JSON.stringify({ id: taskId })
    }
  };
}

export const buildMomoMidjourneyImageStatusRequest = buildNewApiMidjourneyImageStatusRequest;

export function buildMomoMidjourneyImageRequest(config = {}) {
  const taskId = encodeURIComponent(String(config.taskId || "").trim());
  const channelId = String(config.channelId || "momo").trim() || "momo";
  return {
    url: `${normalizeGeminiBaseUrl(config.apiUrl, channelId)}/mj/image/${taskId}`,
    options: {
      method: "GET",
      headers: buildGeminiHeaders(config.apiKey)
    }
  };
}

export function isLikelyTextGenerationModel(value) {
  const model = normalizeGeminiModelId(value);
  if (!model || isLikelyGeminiImageModel(model)) return false;
  return !NON_IMAGE_OR_VIDEO_MODEL_PATTERN.test(model);
}

export function classifyNewApiModels({ openAiModels = [], geminiModels = [], pricingModels = [] } = {}) {
  const records = new Map();
  const ensureRecord = (id) => {
    const normalizedId = normalizeGeminiModelId(id);
    if (!normalizedId) return null;
    if (!records.has(normalizedId)) {
      records.set(normalizedId, {
        id: normalizedId,
        displayName: "",
        supportedGenerationMethods: [],
        supportedEndpointTypes: [],
        sources: []
      });
    }
    return records.get(normalizedId);
  };

  openAiModels.forEach((item) => {
    const record = ensureRecord(item && (item.id || item.name) || item);
    if (record && !record.sources.includes("openai")) record.sources.push("openai");
  });
  geminiModels.forEach((item) => {
    const record = ensureRecord(item && (item.id || item.name) || item);
    if (!record) return;
    if (!record.sources.includes("gemini")) record.sources.push("gemini");
    record.displayName = String(item && item.displayName || record.displayName).trim();
    record.supportedGenerationMethods = Array.isArray(item && item.supportedGenerationMethods)
      ? [...item.supportedGenerationMethods]
      : record.supportedGenerationMethods;
  });

  const pricingById = new Map(pricingModels.map((item) => [normalizeGeminiModelId(item && item.id), item]));
  records.forEach((record, id) => {
    const pricing = pricingById.get(id);
    record.supportedEndpointTypes = Array.isArray(pricing && pricing.supportedEndpointTypes)
      ? [...pricing.supportedEndpointTypes]
      : [];
  });

  const details = [...records.values()];
  const hasImageEndpoint = (item) =>
    item.supportedEndpointTypes.some((type) => ["image-generation", "images", "image", "midjourney", "dall-e"].includes(type));
  const imageModels = details
    .filter((item) => {
      if (NON_IMAGE_OR_VIDEO_MODEL_PATTERN.test(item.id) && !hasImageEndpoint(item)) return false;
      return hasImageEndpoint(item) || isLikelyGeminiImageModel(item.id);
    })
    .map((item) => item.id);
  const chatModels = details
    .filter((item) => {
      if (hasImageEndpoint(item)) return false;
      const hasSupportedChatSource = item.sources.includes("openai") || item.sources.includes("gemini");
      return hasSupportedChatSource && isLikelyTextGenerationModel(item.id);
    })
    .map((item) => item.id);
  return { models: details.map((item) => item.id), imageModels, chatModels, details };
}

export function parseGeminiTextResponse(value) {
  const candidates = value && Array.isArray(value.candidates) ? value.candidates : [];
  return candidates
    .flatMap((candidate) => candidate && candidate.content && Array.isArray(candidate.content.parts) ? candidate.content.parts : [])
    .map((part) => String(part && part.text || ""))
    .filter(Boolean)
    .join("")
    .trim();
}

export function parseNewApiChatResponse(value) {
  const choices = value && Array.isArray(value.choices) ? value.choices : [];
  const content = choices[0] && choices[0].message && choices[0].message.content;
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => String(item && (item.text || item.content) || ""))
    .filter(Boolean)
    .join("")
    .trim();
}

function extractMarkdownImagesFromText(text) {
  const source = String(text || "");
  if (!source) return [];
  const found = [];
  const regex = /!\[[^\]]*\]\(((?:https?:\/\/|data:image\/)[^)\s]+)\)/gi;
  let match;
  while ((match = regex.exec(source)) !== null) {
    const raw = String(match[1] || "").trim();
    if (!raw) continue;
    if (/^https?:\/\//i.test(raw)) {
      found.push({ mimeType: "", data: "", dataUrl: "", url: raw });
      continue;
    }
    const dataMatch = raw.match(/^data:([^;,]+)?;base64,(.+)$/i);
    if (dataMatch) {
      const mimeType = String(dataMatch[1] || "image/png").trim() || "image/png";
      const data = String(dataMatch[2] || "").trim();
      if (data) found.push({ mimeType, data, dataUrl: `data:${mimeType};base64,${data}`, url: "" });
    }
  }
  return found;
}

export function parseGeminiImageResponse(value) {
  const candidates = value && Array.isArray(value.candidates) ? value.candidates : [];
  const primaryImages = [];
  const thoughtImages = [];
  const markdownImages = [];
  const seenPrimary = new Set();
  const seenThought = new Set();
  const seenMarkdown = new Set();

  const pushUnique = (target, seen, item) => {
    if (!item) return;
    const key = item.url ? `url:${item.url}` : `b64:${item.data.slice(0, 64)}:${item.data.length}`;
    if (seen.has(key)) return;
    seen.add(key);
    target.push(item);
  };

  candidates.forEach((candidate) => {
    const parts = candidate && candidate.content && Array.isArray(candidate.content.parts) ? candidate.content.parts : [];
    parts.forEach((part) => {
      if (!part || typeof part !== "object") return;
      const isThought = part.thought === true;
      const target = isThought ? thoughtImages : primaryImages;
      const seen = isThought ? seenThought : seenPrimary;

      const inline = part.inlineData || part.inline_data;
      const data = String(inline && inline.data || "").trim();
      if (data) {
        const mimeType = String(inline.mimeType || inline.mime_type || "image/png").trim() || "image/png";
        pushUnique(target, seen, { mimeType, data, dataUrl: `data:${mimeType};base64,${data}`, url: "" });
        return;
      }

      const fileData = part.fileData || part.file_data;
      const fileUri = String(fileData && (fileData.fileUri || fileData.file_uri || fileData.url) || "").trim();
      const fileMime = String(fileData && (fileData.mimeType || fileData.mime_type) || "").trim().toLowerCase();
      if (/^https?:\/\//i.test(fileUri) && (!fileMime || fileMime.startsWith("image/"))) {
        pushUnique(target, seen, { mimeType: fileMime, data: "", dataUrl: "", url: fileUri });
        return;
      }

      if (!isThought && typeof part.text === "string" && part.text.includes("![")) {
        extractMarkdownImagesFromText(part.text).forEach((img) => pushUnique(markdownImages, seenMarkdown, img));
      }
    });
  });

  const images = primaryImages.length > 0
    ? primaryImages
    : markdownImages.length > 0
      ? markdownImages
      : thoughtImages;
  return { image: images[0] || null, images };
}

function extractGeminiSafetyReason(value) {
  const promptReason = String(value && value.promptFeedback && value.promptFeedback.blockReason || "").trim();
  if (promptReason) return promptReason;
  const candidates = value && Array.isArray(value.candidates) ? value.candidates : [];
  const blocked = candidates.find((candidate) => /SAFETY|BLOCK|PROHIBITED/i.test(String(candidate && candidate.finishReason || "")));
  return String(blocked && blocked.finishReason || "").trim();
}

export function extractGeminiErrorText(value, rawText = "", apiKey = "") {
  const detail = typeof value?.error === "string" ? value.error : value?.error?.message || value?.error?.status || value?.error?.code;
  const secret = String(apiKey || "").trim();
  let text = String(detail || rawText || "").replace(/Bearer\s+[A-Za-z0-9._~+\/-]+/gi, "Bearer [REDACTED]").trim();
  if (secret) text = text.split(secret).join("[REDACTED]");
  return text.replace(/\s+/g, " ").slice(0, 300);
}

export function normalizeGeminiFailure(input = {}) {
  const status = Number(input.status) || 0;
  const safetyReason = extractGeminiSafetyReason(input.json);
  const detail = extractGeminiErrorText(input.json, input.rawText || (input.error && input.error.message), input.apiKey);
  if (input.cancelled) return { code: "cancelled", status, message: "Gemini 请求已取消" };
  if (input.timedOut || /abort|timeout|timed out/i.test(detail)) return { code: "timeout", status, message: "Gemini 请求超时，请稍后重试" };
  if (safetyReason) return { code: "safety", status, message: `内容被 Gemini 安全策略拦截（${safetyReason}）` };
  if (status === 401 || status === 403) return { code: "auth", status, message: "Gemini API Key 无效、已过期或无权访问当前模型" };
  if (status === 429) return { code: "rate-limit", status, message: "Gemini 请求过于频繁或额度不足，请稍后重试" };
  if (status >= 500) return { code: "service", status, message: `Gemini 渠道服务异常（HTTP ${status}）${detail ? `：${detail}` : ""}` };
  if (status >= 400) return { code: "request", status, message: `Gemini 请求失败（HTTP ${status}）${detail ? `：${detail}` : ""}` };
  return { code: "network", status, message: detail ? `Gemini 请求失败：${detail}` : "Gemini 网络请求失败" };
}
