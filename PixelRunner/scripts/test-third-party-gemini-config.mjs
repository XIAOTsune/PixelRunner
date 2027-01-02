import assert from "node:assert/strict";

const resultPng = Uint8Array.from(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/nCUAAAAASUVORK5CYII=",
  "base64"
));

import {
  GEMINI_BACKGROUND_OPTIONS,
  GEMINI_BANANA3_RESOLUTIONS,
  GEMINI_MODEL_CATALOG_VERSION,
  GEMINI_CHANNEL_PRESETS,
  buildGeminiGenerateRequest,
  buildMaiguangLayeredBanana3Request,
  buildGeminiModelsRequest,
  buildMomoMidjourneyImageRequest,
  buildMomoMidjourneyImageGenerationRequest,
  buildMomoMidjourneyImageStatusRequest,
  buildMomoMidjourneyImagineRequest,
  buildMomoMidjourneyTaskRequest,
  buildNewApiChatRequest,
  buildNewApiModelsRequest,
  buildNewApiPricingRequest,
  buildOpenAiImageGenerateRequest,
  classifyNewApiModels,
  getGeminiChannelModelDefaults,
  getGeminiChannelPreset,
  getGeminiImageModelCapabilities,
  getMidjourneyProtocol,
  getNewApiEndpoint,
  getOpenAiImageQuality,
  getOpenAiImageSize,
  getOpenAiImageSizeTier,
  isBanana3Model,
  isMaiguangChannel,
  isLikelyGeminiImageModel,
  isLikelyTextGenerationModel,
  isMaiguangMidjourneyModel,
  isMaiguangLayeredBanana3Model,
  isMidjourneyModel,
  isMidjourneyProxyModel,
  isOfficialGoogleGeminiChannel,
  isOfficialOpenAiChannel,
  isOpenAiImageProtocolModel,
  isPureGeminiProtocol,
  matchClosestStandardAspectRatio,
  normalizeCustomApiFormat,
  normalizeGeminiBackground,
  normalizeGeminiFailure,
  normalizeGeminiSettings,
  normalizeCustomNewApiUrl,
  parseGeminiImageResponse,
  parseGeminiModelsResponse,
  parseGeminiTextResponse,
  parseNewApiChatResponse,
  parseNewApiModelsResponse,
  parseNewApiPricingResponse,
  parseOpenAiImageResponse,
  resolveBanana3AspectRatio,
  MOMO_SERVICE_ENDPOINTS,
  MOMO_DEFAULT_API_URL,
  isMomoMidjourneyModel,
  normalizeMomoModelId,
  normalizeMomoEndpoint
} from "../src/shared/gemini-config.js";
import {
  cancelThirdPartyGeminiTask,
  checkThirdPartyGeminiEndpoint,
  fetchThirdPartyGeminiAccountStatus,
  fetchThirdPartyGeminiTaskCharge,
  fetchThirdPartyGeminiTaskStatus,
  listThirdPartyGeminiModels,
  pollThirdPartyGeminiTask,
  runThirdPartyGeminiPromptOptimize,
  submitThirdPartyGeminiTask
} from "../src/host/third-party-gemini.js";

const momoMidjourneyModelId = "midjourney";

assert.equal(getGeminiChannelPreset("aji").apiUrl, "https://ai.ajiai.top");
assert.equal(getGeminiChannelPreset("momo").apiUrl, "https://api.momoapi.icu");
assert.equal(getGeminiChannelPreset("maiguang").apiUrl, "https://maiguang.top");
assert.equal(getGeminiChannelPreset("maiguang").apiKeyPageUrl, "https://maiguang.top/keys");
assert.equal(getGeminiChannelPreset("maiguang").rechargePageUrl, "https://maiguang.top/wallet");
assert.equal(getGeminiChannelPreset("openai").apiUrl, "https://api.openai.com");
assert.equal(getGeminiChannelPreset("openai").apiKeyPageUrl, "https://platform.openai.com/api-keys");
assert.equal(getGeminiChannelPreset("openai").rechargePageUrl, "https://platform.openai.com/settings/organization/billing/overview");
assert.equal(getGeminiChannelPreset("google").apiUrl, "https://generativelanguage.googleapis.com");
assert.equal(getGeminiChannelPreset("google").label, "Gemini 官方");
assert.equal(getGeminiChannelPreset("google").apiKeyPageUrl, "https://aistudio.google.com/apikey");
assert.equal(getGeminiChannelPreset("google").rechargePageUrl, "https://aistudio.google.com/usage");
assert.equal(getGeminiChannelPreset("unknown").id, "aji");
assert.deepEqual(Object.keys(GEMINI_CHANNEL_PRESETS), ["aji", "momo", "maiguang", "openai", "google", "custom"]);
assert.equal(getGeminiChannelPreset("custom").label, "自定义 NewAPI");
assert.ok(getGeminiChannelModelDefaults("google").imageModels.includes("gemini-nano-banana-3"));
assert.ok(getGeminiChannelModelDefaults("google").chatModels.includes("gemini-2.5-flash"));
assert.equal(isOfficialGoogleGeminiChannel("google", ""), true);
assert.equal(isOfficialGoogleGeminiChannel("custom", "https://generativelanguage.googleapis.com/v1beta"), true);
assert.equal(isPureGeminiProtocol("google", "", "auto"), true);
assert.equal(isPureGeminiProtocol("custom", "https://my-gemini-proxy.workers.dev", "gemini"), true);
assert.equal(isPureGeminiProtocol("custom", "https://my-newapi.example.com", "auto"), false);
assert.equal(normalizeCustomApiFormat("gemini"), "gemini");
assert.equal(normalizeCustomApiFormat("other"), "auto");
assert.ok(getGeminiChannelModelDefaults("openai").imageModels.includes("gpt-image-1"));
assert.ok(getGeminiChannelModelDefaults("openai").chatModels.includes("gpt-4.1-mini"));
assert.equal(getNewApiEndpoint("https://api.openai.com/v1", "/v1/images/generations"), "https://api.openai.com/v1/images/generations");
assert.equal(getNewApiEndpoint("https://api.openai.com", "/v1/models"), "https://api.openai.com/v1/models");
assert.equal(isOfficialOpenAiChannel("openai", ""), true);
assert.equal(isOfficialOpenAiChannel("custom", "https://api.openai.com/v1"), true);
assert.equal(isOpenAiImageProtocolModel("gpt-image-1", "openai", "https://api.openai.com"), true);
assert.equal(getOpenAiImageSize("4:3", "gpt-image-1", { channelId: "openai" }), "1536x1024");
assert.equal(getOpenAiImageSize("3:4", "gpt-image-1", { channelId: "openai" }), "1024x1536");
assert.equal(getOpenAiImageSize("16:9", "dall-e-3", { channelId: "openai" }), "1792x1024");
assert.equal(getOpenAiImageQuality("2K", "gpt-image-1", { channelId: "openai" }), "high");
assert.equal(getOpenAiImageQuality("1K", "gpt-image-1", { channelId: "openai" }), "medium");
assert.ok(getGeminiChannelModelDefaults("maiguang").imageModels.includes("AS原生-gemini-3-pro-image-preview"));
assert.ok(getGeminiChannelModelDefaults("maiguang").imageModels.includes("gpt-image-2.6"));
assert.ok(getGeminiChannelModelDefaults("maiguang").imageModels.includes("SM-Midjourney v8.2"));
assert.ok(getGeminiChannelModelDefaults("maiguang").chatModels.includes("低价-gemini-3.8-flash"));
assert.ok(getGeminiChannelModelDefaults("aji").imageModels.includes("nano-banana-2-4k"));
assert.ok(getGeminiChannelModelDefaults("aji").imageModels.includes("WJbanana2-1K"));
assert.ok(getGeminiChannelModelDefaults("aji").imageModels.includes("WJbanana2-1k"));
assert.ok(getGeminiChannelModelDefaults("aji").chatModels.includes("gpt-5.6-sol"));
assert.ok(getGeminiChannelModelDefaults("momo").imageModels.includes("[yu]gemini-3.1-flash-lite-image"));
assert.ok(!getGeminiChannelModelDefaults("momo").imageModels.includes(momoMidjourneyModelId), "Momo Midjourney is added from the live model list");
assert.ok(getGeminiChannelModelDefaults("momo").chatModels.includes("[文本]gemini-3.5-flash"));
assert.ok(getGeminiChannelModelDefaults("momo").chatModels.includes("[YZ-k]claude-opus-4-8"));
assert.ok(getGeminiChannelModelDefaults("momo").chatModels.includes("tsc1-gpt-5.6-terra"));
assert.equal(getGeminiChannelModelDefaults("aji").imageModels.length, 40);
assert.equal(getGeminiChannelModelDefaults("aji").chatModels.length, 5);
assert.equal(getGeminiChannelModelDefaults("momo").imageModels.length, 6);
assert.equal(getGeminiChannelModelDefaults("momo").chatModels.length, 19);
assert.deepEqual(getGeminiChannelModelDefaults("custom"), { imageModels: [], chatModels: [] });
assert.equal(normalizeCustomNewApiUrl(" https://newapi.example.com/proxy/ "), "https://newapi.example.com/proxy");
assert.equal(normalizeCustomNewApiUrl("http://127.0.0.1:3000/"), "http://127.0.0.1:3000");
assert.equal(normalizeCustomNewApiUrl("https://user:pass@newapi.example.com"), "");
assert.equal(normalizeCustomNewApiUrl("https://newapi.example.com/?token=secret"), "");

const migrated = normalizeGeminiSettings({
  channelId: "momo",
  apiUrl: "https://wrong.example/v1beta",
  apiKey: " momo-key ",
  imageModels: ["models/custom-image"],
  selectedModel: "models/custom-image",
  aspectRatio: "16:9",
  resolution: "2k",
  channels: { aji: { apiKey: "aji-key", selectedModel: "aji-image" } }
});
assert.equal(migrated.channelId, "momo");
assert.equal(migrated.apiUrl, "https://api.momoapi.icu");
assert.equal(migrated.apiKey, "momo-key");
assert.equal(migrated.selectedModel, "custom-image");
assert.equal(migrated.resolution, "2K");
assert.equal(migrated.channels.aji.apiKey, "aji-key");
assert.equal(migrated.channels.aji.selectedModel, "aji-image");
assert.equal(migrated.channels.aji.modelCatalogVersion, GEMINI_MODEL_CATALOG_VERSION);
assert.ok(migrated.channels.aji.imageModels.includes("AJbanana3-4k"));
assert.ok(migrated.channels.momo.chatModels.includes("[文本]gemini-3-flash"));

const releasedMomoSelection = normalizeGeminiSettings({
  channelId: "momo",
  selectedModel: momoMidjourneyModelId,
  imageModels: [momoMidjourneyModelId, "[c]gemini-3-pro-image-preview"]
});
assert.equal(releasedMomoSelection.selectedModel, momoMidjourneyModelId);
assert.ok(releasedMomoSelection.imageModels.includes(momoMidjourneyModelId));
const oldMomoDefaults = normalizeGeminiSettings({
  channelId: "momo", modelCatalogVersion: 7, selectedModel: "mj_imagine",
  imageModels: [...getGeminiChannelModelDefaults("momo").imageModels, "mj_imagine", "midjourney"]
});
assert.ok(!oldMomoDefaults.imageModels.includes("midjourney"));
for (const selectedModel of ["mj_imagine", "midjourney"]) {
  const stale = normalizeGeminiSettings({ channelId: "momo", selectedModel, imageModels: ["mj_imagine", "another-image"] });
  assert.ok(!stale.imageModels.includes("mj_imagine") && !stale.imageModels.includes("midjourney"));
  assert.notEqual(stale.selectedModel, "midjourney");
}

const ajiMidjourneySelection = normalizeGeminiSettings({
  channelId: "aji",
  selectedModel: momoMidjourneyModelId,
  imageModels: [momoMidjourneyModelId, "mj_imagine", "aji-image"]
});
assert.equal(ajiMidjourneySelection.selectedModel, "midjourney");
assert.ok(!ajiMidjourneySelection.imageModels.includes("mj_imagine"));

const upgradedLegacyDefaults = normalizeGeminiSettings({
  channelId: "momo",
  selectedModel: "gemini-3-pro-image-preview",
  chatModel: "gemini-2.5-flash"
});
assert.equal(upgradedLegacyDefaults.selectedModel, "[c]gemini-3-pro-image-preview");
assert.equal(upgradedLegacyDefaults.chatModel, "[文本]gemini-3-flash");

const modelsRequest = buildGeminiModelsRequest({ apiUrl: "https://ai.ajiai.top/", apiKey: "secret" });
assert.equal(modelsRequest.url, "https://ai.ajiai.top/v1beta/models");
assert.equal(modelsRequest.options.headers.Authorization, "Bearer secret");
assert.equal(modelsRequest.options.headers["x-goog-api-key"], "secret");

const openAiModelsRequest = buildNewApiModelsRequest({ apiUrl: "https://ai.ajiai.top/", apiKey: "secret" });
assert.equal(openAiModelsRequest.url, "https://ai.ajiai.top/v1/models");
assert.equal(openAiModelsRequest.options.headers.Authorization, "Bearer secret");
assert.equal(buildNewApiPricingRequest({ apiUrl: "https://api.momoapi.icu" }).url, "https://api.momoapi.icu/api/pricing");

const generateRequest = buildGeminiGenerateRequest({
  apiUrl: "https://api.momoapi.icu",
  apiKey: "secret",
  model: "models/gemini-image",
  prompt: "test prompt",
  images: [{ mimeType: "image/png", data: "aGVsbG8=" }],
  aspectRatio: "1:1",
  resolution: "2K"
});
assert.equal(generateRequest.url, "https://api.momoapi.icu/v1beta/models/gemini-image:generateContent");
assert.equal(generateRequest.body.contents[0].parts[0].text, "test prompt");
assert.equal(generateRequest.body.contents[0].parts[1].inlineData.data, "aGVsbG8=");
assert.deepEqual(generateRequest.body.generationConfig.responseModalities, ["TEXT", "IMAGE"]);
assert.deepEqual(generateRequest.body.generationConfig.imageConfig, { aspectRatio: "1:1", imageSize: "2K" });

const textRequest = buildGeminiGenerateRequest({ model: "gemini-text", prompt: "test", responseModalities: ["TEXT"] });
assert.equal(textRequest.body.generationConfig.imageConfig, undefined);

const chatRequest = buildNewApiChatRequest({
  apiUrl: "https://ai.ajiai.top",
  apiKey: "secret",
  model: "gpt-5.6-sol",
  prompt: "test",
  systemInstruction: "optimize"
});
assert.equal(chatRequest.url, "https://ai.ajiai.top/v1/chat/completions");
assert.equal(chatRequest.body.model, "gpt-5.6-sol");
assert.deepEqual(chatRequest.body.messages, [
  { role: "system", content: "optimize" },
  { role: "user", content: "test" }
]);

assert.deepEqual(
  parseGeminiModelsResponse({ models: [{ name: "models/a", displayName: "A" }, { name: "a" }, { id: "b" }] }).map((item) => item.id),
  ["a", "b"]
);
assert.equal(parseGeminiTextResponse({ candidates: [{ content: { parts: [{ text: "hello " }, { text: "world" }] } }] }), "hello world");
assert.deepEqual(parseNewApiModelsResponse({ data: [{ id: "image-model" }, { id: "image-model" }, { id: "chat-model" }] }).map((item) => item.id), ["image-model", "chat-model"]);
assert.deepEqual(parseNewApiPricingResponse({ data: [{ model_name: "image-model", supported_endpoint_types: ["gemini", "openai"] }] })[0].supportedEndpointTypes, ["gemini", "openai"]);
assert.equal(parseNewApiChatResponse({ choices: [{ message: { content: "optimized" } }] }), "optimized");
assert.equal(isLikelyGeminiImageModel("AJbanana2-4k"), true);
assert.equal(isLikelyGeminiImageModel("MJ Fast"), true);
assert.equal(isLikelyGeminiImageModel("proxy-mj_v7"), true);
assert.equal(isLikelyTextGenerationModel("[文本]gemini-3.5-flash"), true);
assert.equal(isLikelyTextGenerationModel("gemini-3.1-flash-image-preview"), false);

const classifiedModels = classifyNewApiModels({
  openAiModels: [{ id: "AJbanana2-4k" }, { id: "gpt-5.6-sol" }, { id: "veo-3.1" }],
  geminiModels: [{ id: "AJbanana2-4k", supportedGenerationMethods: ["generateContent"] }],
  pricingModels: [
    { id: "AJbanana2-4k", supportedEndpointTypes: ["gemini", "openai"] },
    { id: "gpt-5.6-sol", supportedEndpointTypes: ["openai"] }
  ]
});
assert.deepEqual(classifiedModels.imageModels, ["AJbanana2-4k"]);
assert.deepEqual(classifiedModels.chatModels, ["gpt-5.6-sol"]);

const midjourneyVariants = classifyNewApiModels({
  openAiModels: [{ id: "midjourney" }, { id: "mj_imagine" }, { id: "MJ Fast" }, { id: "proxy-mj_v7" }]
});
assert.deepEqual(midjourneyVariants.imageModels, ["midjourney", "mj_imagine", "MJ Fast", "proxy-mj_v7"]);
assert.equal(getMidjourneyProtocol("MJ Fast", "custom", "https://relay.example.com"), "mj-proxy");
assert.equal(getMidjourneyProtocol("proxy-mj_v7", "custom", "https://relay.example.com"), "mj-proxy");
assert.equal(getMidjourneyProtocol("midjourney", "custom", "https://relay.example.com", "gemini"), "newapi-gemini-mj");
assert.equal(getMidjourneyProtocol("midjourney", "custom", "https://relay.example.com"), "newapi-openai-images");

// Cross-channel model classification: keep gpt-image, seedream, Maiguang MJ, non-gemini image endpoints, and exclude video models
const maiguangClassified = classifyNewApiModels({
  openAiModels: [
    { id: "AS原生-gemini-3.1-flash-image-preview" },
    { id: "gpt-image-2.6" },
    { id: "原生-gpt-image-2.5" },
    { id: "seedream-5.5" },
    { id: "SM-Midjourney v8.2" },
    { id: "grok-imagine-video-1.5-preview" },
    { id: "低价-gemini-3.8-flash" },
    { id: "claude-sonnet-4-5" }
  ],
  geminiModels: [],
  pricingModels: [
    { id: "AS原生-gemini-3.1-flash-image-preview", supportedEndpointTypes: ["gemini", "openai"] },
    { id: "gpt-image-2.6", supportedEndpointTypes: ["image-generation", "openai"] },
    { id: "原生-gpt-image-2.5", supportedEndpointTypes: ["image-generation"] },
    { id: "seedream-5.5", supportedEndpointTypes: ["openai"] },
    { id: "SM-Midjourney v8.2", supportedEndpointTypes: ["openai"] },
    { id: "grok-imagine-video-1.5-preview", supportedEndpointTypes: ["openai"] },
    { id: "低价-gemini-3.8-flash", supportedEndpointTypes: ["gemini", "openai"] },
    { id: "claude-sonnet-4-5", supportedEndpointTypes: ["anthropic"] }
  ]
});
assert.deepEqual(maiguangClassified.imageModels, [
  "AS原生-gemini-3.1-flash-image-preview",
  "gpt-image-2.6",
  "原生-gpt-image-2.5",
  "seedream-5.5",
  "SM-Midjourney v8.2"
]);
assert.deepEqual(maiguangClassified.chatModels, [
  "低价-gemini-3.8-flash",
  "claude-sonnet-4-5"
]);

// Maiguang protocol selection & request builders
assert.equal(isOpenAiImageProtocolModel("AS原生-gemini-3.1-flash-image-preview", "maiguang", "https://maiguang.top"), false);
assert.equal(isOpenAiImageProtocolModel("H原生-nano-banana-2.1", "maiguang", "https://maiguang.top"), false);
assert.equal(isOpenAiImageProtocolModel("gpt-image-2.6", "maiguang", "https://maiguang.top"), true);
assert.equal(isMaiguangMidjourneyModel("SM-Midjourney v8.2", "maiguang", "https://maiguang.top"), true);
assert.equal(isMaiguangMidjourneyModel("TL-Mjdjourney-凯多", "maiguang", "https://maiguang.top"), true);
assert.equal(isMaiguangMidjourneyModel("SM-Midjourney v8.2", "momo", "https://api.momoapi.icu"), false);
const mgMjReq = buildOpenAiImageGenerateRequest({
  apiUrl: "https://maiguang.top",
  apiKey: "mg-key",
  channelId: "maiguang",
  model: "SM-Midjourney v8.2-2K",
  prompt: "cyberpunk skyline",
  aspectRatio: "16:9",
  resolution: "1K",
  referenceImage: "data:image/png;base64,aGVsbG8="
});
assert.equal(mgMjReq.url, "https://maiguang.top/v1/images/generations");
assert.equal(mgMjReq.body.n, 1);
assert.equal(mgMjReq.body.size, "16:9");
assert.equal(mgMjReq.body.quality, "1");
assert.equal(mgMjReq.body.hd, true);
assert.equal(mgMjReq.body.image, "data:image/png;base64,aGVsbG8=");
const tlMjReq = buildOpenAiImageGenerateRequest({
  apiUrl: "https://maiguang.top", apiKey: "mg-key", channelId: "maiguang",
  model: "TL-Mjdjourney-凯多", prompt: "coast", referenceImages: ["data:image/png;base64,YQ==", "data:image/jpeg;base64,Yg=="]
});
assert.deepEqual(tlMjReq.body.image, ["data:image/png;base64,YQ==", "data:image/jpeg;base64,Yg=="]);
const parsedOpenAi = parseOpenAiImageResponse({
  data: [
    { url: "https://cdn.example.com/1.png" },
    { url: "https://cdn.example.com/2.png" }
  ]
});
assert.equal(parsedOpenAi.images.length, 2);
assert.equal(parsedOpenAi.image.url, "https://cdn.example.com/1.png");

const parsedImages = parseGeminiImageResponse({
  candidates: [
    { content: { parts: [{ inlineData: { mimeType: "image/png", data: "aaa" } }] } },
    { content: { parts: [{ inline_data: { mime_type: "image/jpeg", data: "bbb" } }] } }
  ]
});
assert.equal(parsedImages.images.length, 2);
assert.equal(parsedImages.image.dataUrl, "data:image/png;base64,aaa");
assert.equal(parsedImages.images[1].mimeType, "image/jpeg");

assert.equal(normalizeGeminiFailure({ status: 401 }).code, "auth");
assert.equal(normalizeGeminiFailure({ status: 429 }).code, "rate-limit");
assert.equal(normalizeGeminiFailure({ status: 503, rawText: "upstream failed" }).code, "service");
assert.equal(normalizeGeminiFailure({ timedOut: true }).code, "timeout");
assert.equal(normalizeGeminiFailure({ json: { promptFeedback: { blockReason: "SAFETY" } } }).code, "safety");
assert.ok(!normalizeGeminiFailure({ status: 500, rawText: "Bearer super-secret" }).message.includes("super-secret"));
assert.ok(!normalizeGeminiFailure({ status: 500, rawText: "upstream echoed abc-123", apiKey: "abc-123" }).message.includes("abc-123"));

// Momo endpoint whitelist
assert.equal(MOMO_SERVICE_ENDPOINTS.length, 3);
assert.equal(MOMO_SERVICE_ENDPOINTS[0].url, "https://api.momoapi.icu");
assert.equal(MOMO_SERVICE_ENDPOINTS[1].url, "https://api1.momoapi.icu");
assert.equal(MOMO_SERVICE_ENDPOINTS[2].url, "https://api2.momoapi.icu");
assert.equal(MOMO_DEFAULT_API_URL, "https://api.momoapi.icu");

assert.equal(normalizeMomoEndpoint("https://api.momoapi.icu"), "https://api.momoapi.icu");
assert.equal(normalizeMomoEndpoint("https://api1.momoapi.icu"), "https://api1.momoapi.icu");
assert.equal(normalizeMomoEndpoint("https://api2.momoapi.icu"), "https://api2.momoapi.icu");
assert.equal(normalizeMomoEndpoint("https://api.momoapi.icu/"), "https://api.momoapi.icu");
assert.equal(normalizeMomoEndpoint("https://api1.momoapi.icu/"), "https://api1.momoapi.icu");
assert.equal(normalizeMomoEndpoint("https://api2.momoapi.icu/"), "https://api2.momoapi.icu");
assert.equal(normalizeMomoEndpoint("https://evil.example.com"), MOMO_DEFAULT_API_URL);
assert.equal(normalizeMomoEndpoint(""), MOMO_DEFAULT_API_URL);
assert.equal(normalizeMomoEndpoint("  "), MOMO_DEFAULT_API_URL);

// normalizeGeminiSettings preserves Momo user-chosen apiUrl
const momoCustomSettings = normalizeGeminiSettings({
  channelId: "momo",
  channels: {
    momo: { apiUrl: "https://api2.momoapi.icu", apiKey: "momo-key", selectedModel: "model-a" }
  }
});
assert.equal(momoCustomSettings.channelId, "momo");
assert.equal(momoCustomSettings.apiUrl, "https://api2.momoapi.icu");
assert.equal(momoCustomSettings.channels.momo.apiUrl, "https://api2.momoapi.icu");

// Old momo config without apiUrl defaults to default
const oldMomoSettings = normalizeGeminiSettings({
  channelId: "momo",
  channels: { momo: { apiKey: "old-key" } }
});
assert.equal(oldMomoSettings.channels.momo.apiUrl, MOMO_DEFAULT_API_URL);
assert.equal(oldMomoSettings.apiUrl, MOMO_DEFAULT_API_URL);

const upgradedMomoCatalog = normalizeGeminiSettings({
  channelId: "momo",
  channels: { momo: { modelCatalogVersion: 2, imageModels: ["[c]gemini-3-pro-image-preview"], selectedModel: "[c]gemini-3-pro-image-preview" } }
});
assert.ok(!upgradedMomoCatalog.channels.momo.imageModels.includes(momoMidjourneyModelId));
assert.ok(!upgradedMomoCatalog.channels.momo.imageModels.includes("midjourney"));

// Aji channel ignores custom apiUrl
const ajiCustomSettings = normalizeGeminiSettings({
  channelId: "aji",
  channels: { aji: { apiUrl: "https://custom.example.com", apiKey: "aji-key", selectedModel: "model-b" } }
});
assert.equal(ajiCustomSettings.channelId, "aji");
assert.equal(ajiCustomSettings.apiUrl, "https://ai.ajiai.top");
assert.equal(ajiCustomSettings.channels.aji.apiUrl, "https://ai.ajiai.top");

const customNewApiSettings = normalizeGeminiSettings({
  channelId: "custom",
  channels: {
    custom: {
      apiUrl: "https://newapi.example.com/proxy/",
      apiKey: "custom-key",
      selectedModel: "gemini-image-model",
      imageModels: ["gemini-image-model"],
      chatModels: []
    }
  }
});
assert.equal(customNewApiSettings.channelId, "custom");
assert.equal(customNewApiSettings.apiUrl, "https://newapi.example.com/proxy");
assert.equal(customNewApiSettings.selectedModel, "gemini-image-model");
assert.deepEqual(customNewApiSettings.chatModels, []);
assert.equal(normalizeGeminiSettings({ channelId: "custom", apiUrl: "file:///etc/passwd" }).apiUrl, "");

const customImageRequest = buildGeminiGenerateRequest({
  apiUrl: "https://newapi.example.com/proxy",
  apiKey: "custom-key",
  model: "gemini-image-model",
  prompt: "custom image"
});
assert.equal(customImageRequest.url, "https://newapi.example.com/proxy/v1beta/models/gemini-image-model:generateContent");
assert.equal(buildNewApiModelsRequest({ apiUrl: "https://newapi.example.com/proxy", apiKey: "custom-key" }).url,
  "https://newapi.example.com/proxy/v1/models");

const customGeminiMidjourneyRequest = buildGeminiGenerateRequest({
  channelId: "custom",
  apiFormat: "gemini",
  apiUrl: "https://newapi.example.com/proxy",
  apiKey: "custom-key",
  model: "midjourney",
  prompt: "portrait",
  speed: "fast",
  aspectRatio: "16:9",
  modelVersion: "9",
  quality: "hd",
  style: "natural",
  images: [{ mimeType: "image/jpeg", data: "cGhvdG8=" }],
  imageUrls: ["https://assets.example/image.png"]
});
assert.equal(customGeminiMidjourneyRequest.url, "https://newapi.example.com/proxy/v1beta/models/midjourney:generateContent");
assert.equal(customGeminiMidjourneyRequest.body.generationConfig.speed, "fast");
assert.equal(customGeminiMidjourneyRequest.body.generationConfig.modelVersion, "9");
assert.equal(customGeminiMidjourneyRequest.body.generationConfig.imageConfig.aspectRatio, "16:9");
assert.deepEqual(customGeminiMidjourneyRequest.body.generationConfig.imagePrompts, [
  { sourceType: "url", sourceUrl: "https://assets.example/image.png" }
]);
assert.match(customGeminiMidjourneyRequest.body.contents[0].parts[0].text, /--v 9 --raw --hd/);
assert.deepEqual(customGeminiMidjourneyRequest.body.contents[0].parts[1].inlineData, {
  mimeType: "image/jpeg", data: "cGhvdG8="
});
assert.equal(customGeminiMidjourneyRequest.options.headers["x-goog-api-key"], "custom-key");

// Build requests use Momo current apiUrl
const momoGenReq = buildGeminiGenerateRequest({
  apiUrl: "https://api2.momoapi.icu", apiKey: "secret", model: "gemini-image", prompt: "hello"
});
assert.equal(momoGenReq.url, "https://api2.momoapi.icu/v1beta/models/gemini-image:generateContent");

const momoNewApiReq = buildNewApiModelsRequest({ apiUrl: "https://api1.momoapi.icu", apiKey: "key" });
assert.equal(momoNewApiReq.url, "https://api1.momoapi.icu/v1/models");

const momoPricingReq = buildNewApiPricingRequest({ apiUrl: "https://api2.momoapi.icu" });
assert.equal(momoPricingReq.url, "https://api2.momoapi.icu/api/pricing");

const mjImagineReq = buildMomoMidjourneyImagineRequest({
  apiUrl: "https://api2.momoapi.icu", apiKey: "secret", prompt: "a palace", mode: "fast", state: "order-1"
});
assert.equal(mjImagineReq.url, "https://api2.momoapi.icu/mj/submit/imagine");
assert.deepEqual(JSON.parse(mjImagineReq.options.body), { prompt: "a palace", mode: "fast", state: "order-1" });
const mjTaskReq = buildMomoMidjourneyTaskRequest({ apiUrl: "https://api2.momoapi.icu", apiKey: "secret", taskId: "task/1" });
assert.equal(mjTaskReq.url, "https://api2.momoapi.icu/mj/task/task%2F1/fetch");
const mjImageReq = buildMomoMidjourneyImageRequest({ apiUrl: "https://api2.momoapi.icu", apiKey: "secret", taskId: "task/1" });
assert.equal(mjImageReq.url, "https://api2.momoapi.icu/mj/image/task%2F1");
assert.equal(isMomoMidjourneyModel("models/midjourney"), true);
assert.equal(normalizeMomoModelId("mj_imagine"), "midjourney");
const momoMidjourneyImageReq = buildMomoMidjourneyImageGenerationRequest({
  apiUrl: "https://api.momoapi.icu/v1",
  apiKey: "secret",
  model: "midjourney",
  prompt: "a palace --ar 21:9",
  speed: "fast",
  aspectRatio: "16:9",
  quality: "hd",
  style: "natural",
  modelVersion: "9",
  imageUrls: "https://assets.example/image.jpg\nhttps://assets.example/image-2.jpg",
  styleUrls: ["https://assets.example/style.png"],
  characterUrls: ["https://assets.example/character.png"],
  stylize: 300,
  chaos: 0,
  negativePrompt: "text, watermark",
  seed: 0
});
assert.equal(momoMidjourneyImageReq.url, "https://api.momoapi.icu/v1/images/generations?async=true");
assert.deepEqual(momoMidjourneyImageReq.body, {
  model: "midjourney",
  prompt: "a palace --ar 21:9 --s 300 --chaos 0 --seed 0 --no text, watermark",
  speed: "fast",
  response_format: "url",
  size: "16:9",
  quality: "hd",
  style: "natural",
  model_version: "9",
  image_prompts: [
    { source_type: "url", source_url: "https://assets.example/image.jpg" },
    { source_type: "url", source_url: "https://assets.example/image-2.jpg" }
  ],
  style_references: [{ source_type: "url", source_url: "https://assets.example/style.png" }],
  character_references: [{ source_type: "url", source_url: "https://assets.example/character.png" }]
});
assert.ok(!("n" in momoMidjourneyImageReq.body), "Momo Midjourney keeps the single-request price and does not control its fixed result count");
assert.equal(buildMomoMidjourneyImageStatusRequest({ apiUrl: "https://api.momoapi.icu", apiKey: "secret", taskId: "task-1" }).url,
  "https://api.momoapi.icu/v1/images/generations");
assert.deepEqual(JSON.parse(buildMomoMidjourneyImageStatusRequest({ apiUrl: "https://api.momoapi.icu", apiKey: "secret", taskId: "task-1" }).options.body), { id: "task-1" });
assert.throws(() => buildMomoMidjourneyImageGenerationRequest({ prompt: "x", speed: "turbo" }), /relax 或 fast/);
const defaults = buildMomoMidjourneyImageGenerationRequest({
  apiUrl: "https://api.momoapi.icu", prompt: "snow --stylize 0 --c 0 --tile --seed 1",
  stylize: 100, chaos: 50, tile: true, seed: 0, weird: 0, qualityValue: 1, imageWeight: 0.5,
  depthReferenceUrl: "https://assets.example/depth.png", version: "niji_8", mode: "turbo"
});
assert.deepEqual(defaults.body, {
  model: "midjourney", speed: "relax", response_format: "url", model_version: "niji_8",
  prompt: "snow --stylize 0 --c 0 --tile --seed 1 --weird 0 --iw 0.5 --q 1 --dref https://assets.example/depth.png"
});
for (const url of ["blob:img", "file:///test.jpg", "http://127.0.0.1/test"]) {
  assert.throws(() => buildMomoMidjourneyImageGenerationRequest({ prompt: "x", depthReferenceUrl: url }), /HTTP/);
}
assert.throws(() => buildMomoMidjourneyImageGenerationRequest({ prompt: "test", chaos: 101 }), /100/);
assert.throws(() => buildMomoMidjourneyImageGenerationRequest({ prompt: "test", stylize: -1 }), /1000/);
assert.throws(() => buildMomoMidjourneyImageGenerationRequest({ prompt: "x", speed: "relax", imageUrls: "C:\\image.png" }), /HTTP\(S\)/);

const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = async (url, options = {}) => {
    const requestUrl = String(url);
    if (requestUrl.endsWith("/api/pricing")) {
      assert.equal(options.headers.Authorization, undefined);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [
          { model_name: "AJbanana2-4k", supported_endpoint_types: ["gemini", "openai"] },
          { model_name: "gpt-5.6-sol", supported_endpoint_types: ["openai"] }
        ] })
      };
    }
    assert.equal(options.headers.Authorization, "Bearer model-key");
    if (requestUrl.endsWith("/v1/models")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [
          { id: "AJbanana2-4k" },
          { id: "gpt-5.6-sol" },
          { id: "veo-3.1" }
        ] })
      };
    }
    assert.equal(requestUrl, "https://ai.ajiai.top/v1beta/models");
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ models: [
        { name: "models/AJbanana2-4k", supportedGenerationMethods: ["generateContent"] },
        { name: "models/text-embedding", supportedGenerationMethods: ["embedContent"] }
      ] })
    };
  };
  const listed = await listThirdPartyGeminiModels([{ config: { apiUrl: "https://ai.ajiai.top", apiKey: "model-key" } }]);
  assert.deepEqual(listed.models, ["AJbanana2-4k", "gpt-5.6-sol", "veo-3.1"]);
  assert.deepEqual(listed.imageModels, ["AJbanana2-4k"]);
  assert.deepEqual(listed.chatModels, ["gpt-5.6-sol"]);
  assert.deepEqual(listed.endpoints, { openai: true, gemini: true, pricing: true });

  globalThis.fetch = async (url) => {
    const requestUrl = String(url);
    if (requestUrl.endsWith("/v1/models")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [
          { id: "midjourney" },
          { id: "mj_imagine" },
          { id: "midjourney_fast" },
          { id: "midjourney_relax" },
          { id: "mj_fast" },
          { id: "midjourney-v8.2" }
        ] })
      };
    }
    return { ok: false, status: 404, text: async () => "not found" };
  };
  const momoMjListed = await listThirdPartyGeminiModels([{
    config: { apiUrl: "https://api.momoapi.icu", apiKey: "model-key", channelId: "momo" }
  }]);
  assert.deepEqual(momoMjListed.imageModels, ["midjourney", "mj_fast", "midjourney-v8.2"]);
  assert.deepEqual(momoMjListed.models, momoMjListed.imageModels);
  assert.deepEqual(momoMjListed.chatModels, []);

  globalThis.fetch = async (url, options = {}) => {
    const requestUrl = String(url);
    if (requestUrl.endsWith("/api/pricing")) {
      assert.equal(options.headers.Authorization, undefined);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [{ model_name: "gemini-image-model", supported_endpoint_types: ["gemini"] }] })
      };
    }
    assert.equal(options.headers.Authorization, "Bearer custom-key");
    if (requestUrl.endsWith("/v1/models")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: "gemini-image-model" }] }) };
    }
    assert.equal(requestUrl, "https://newapi.example.com/proxy/v1beta/models");
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ models: [
        { name: "models/gemini-image-model", supportedGenerationMethods: ["generateContent"] }
      ] })
    };
  };
  const customListed = await listThirdPartyGeminiModels([{
    config: { apiUrl: "https://newapi.example.com/proxy", apiKey: "custom-key", channelId: "custom" }
  }]);
  assert.deepEqual(customListed.imageModels, ["gemini-image-model"]);
  assert.deepEqual(customListed.chatModels, []);
  assert.deepEqual(customListed.endpoints, { openai: true, gemini: true, pricing: true });

  await assert.rejects(
    () => listThirdPartyGeminiModels([{ config: { apiUrl: "", apiKey: "custom-key", channelId: "custom" } }]),
    /NewAPI 服务根地址/
  );

  globalThis.fetch = async (url, options = {}) => {
    const body = JSON.parse(options.body);
    assert.equal(String(url), "https://api.momoapi.icu/v1/chat/completions");
    assert.equal(body.model, "[文本]gemini-3-flash");
    assert.equal(body.messages[1].content, "original prompt");
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: "optimized prompt" } }] })
    };
  };
  const optimized = await runThirdPartyGeminiPromptOptimize([{
    config: { apiUrl: "https://api.momoapi.icu", apiKey: "text-key", chatModel: "[文本]gemini-3-flash" },
    prompt: "original prompt",
    timeoutMs: 1000
  }]);
  assert.equal(optimized.text, "optimized prompt");

  globalThis.fetch = async (url, options = {}) => {
    const body = JSON.parse(options.body);
    assert.equal(body.contents[0].parts[0].text, "draw this");
    assert.equal(body.contents[0].parts[1].inlineData.data, "aW5wdXQ=");
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ inline_data: { mime_type: "image/png", data: "b3V0cHV0" } }] } }] })
    };
  };
  const submitted = await submitThirdPartyGeminiTask([{
    config: { apiUrl: "https://api.momoapi.icu", apiKey: "image-key", selectedModel: "gemini-image" },
    inputs: {
      model: "gemini-image",
      prompt: "draw this",
      mainImage: { mimeType: "image/png", base64: "aW5wdXQ=" },
      aspectRatio: "1:1",
      resolution: "1K"
    },
    timeoutMs: 1000
  }]);
  assert.match(submitted.taskId, /^gemini-job-/);
  assert.equal(submitted.status, "RUNNING");
  assert.equal(submitted.dataUrl, undefined);
  const polled = await pollThirdPartyGeminiTask([{ taskId: submitted.taskId, timeoutMs: 2000, settings: { pollInterval: 0.01 } }]);
  assert.equal(polled.status, "SUCCEEDED");
  assert.equal(polled.dataUrl, "data:image/png;base64,b3V0cHV0");

  globalThis.fetch = async (url, options = {}) => {
    assert.equal(String(url), "https://newapi.example.com/proxy/v1beta/models/gemini-image-model:generateContent");
    assert.equal(options.headers.Authorization, "Bearer custom-image-key");
    assert.equal(JSON.parse(options.body).contents[0].parts[0].text, "custom endpoint image");
    return {
      ok: true,
      status: 200,
      headers: { get: () => "" },
      text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "Y3VzdG9t" } }] } }] })
    };
  };
  const customSubmitted = await submitThirdPartyGeminiTask([{
    config: {
      apiUrl: "https://newapi.example.com/proxy",
      apiKey: "custom-image-key",
      selectedModel: "gemini-image-model",
      channelId: "custom"
    },
    inputs: { model: "gemini-image-model", prompt: "custom endpoint image" },
    timeoutMs: 1000
  }]);
  const customPolled = await pollThirdPartyGeminiTask([{
    taskId: customSubmitted.taskId,
    timeoutMs: 2000,
    settings: { pollInterval: 0.01 }
  }]);
  assert.equal(customPolled.status, "SUCCEEDED");
  assert.equal(customPolled.dataUrl, "data:image/png;base64,Y3VzdG9t");

  let midjourneyRequestCount = 0;
  globalThis.fetch = async (url, options = {}) => {
    const requestUrl = String(url);
    midjourneyRequestCount += 1;
    assert.equal(options.headers.Authorization, "Bearer mj-key");
    if (requestUrl === "https://api.momoapi.icu/v1/images/generations?async=true") {
      assert.equal(options.method, "POST");
      assert.deepEqual(JSON.parse(options.body), {
        model: "midjourney",
        prompt: "a palace --v 8.2 --s 300",
        speed: "fast",
        response_format: "url",
        size: "16:9",
        quality: "hd",
        style: "vivid",
        model_version: "8.2"
      });
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        text: async () => JSON.stringify({ task_id: "momo-mj-task-1", status: "pending" })
      };
    }
    if (requestUrl === "https://api.momoapi.icu/v1/images/generations") {
      assert.equal(options.method, "POST");
      assert.deepEqual(JSON.parse(options.body), { id: "momo-mj-task-1" });
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        text: async () => JSON.stringify({
          task_id: "momo-mj-task-1",
          status: "SUCCESS",
          progress: "100%",
          results: [
            { url: "data:image/png;base64,b3V0cHV0" },
            { url: "data:image/png;base64,YW5vdGhlcg==" },
            { b64_json: "YQ==" },
            { url: "data:image/png;base64,b3V0cHV0" }
          ]
        })
      };
    }
    throw new Error(`Unexpected Momo Midjourney URL: ${requestUrl}`);
  };
  const midjourneySubmitted = await submitThirdPartyGeminiTask([{
    requestId: "mj-request",
    config: { apiUrl: "https://api.momoapi.icu", apiKey: "mj-key", selectedModel: momoMidjourneyModelId, channelId: "momo" },
    inputs: {
      model: momoMidjourneyModelId,
      prompt: "a palace --v 8.2",
      speed: "fast",
      quality: "hd",
      style: "vivid",
      aspectRatio: "16:9",
      model_version: "8.2",
      stylize: 300
    },
    timeoutMs: 1000
  }]);
  assert.equal(midjourneySubmitted.taskId, "momo-mj-task-1");
  assert.equal(midjourneySubmitted.status, "PENDING");
  const midjourneyPolled = await pollThirdPartyGeminiTask([{
    taskId: midjourneySubmitted.taskId,
    config: { apiUrl: "https://api.momoapi.icu", apiKey: "mj-key", selectedModel: momoMidjourneyModelId, channelId: "momo" },
    inputs: { model: momoMidjourneyModelId, prompt: "a palace" },
    timeoutMs: 1000,
    settings: { pollInterval: 0.01 }
  }]);
  assert.equal(midjourneyPolled.status, "SUCCESS");
  assert.equal(midjourneyPolled.outputs.length, 4);
  assert.equal(midjourneyPolled.raw, undefined);
  assert.deepEqual(midjourneyPolled.outputs.map(item => item.index), [1, 2, 3, 4]);
  assert.notEqual(midjourneyPolled.failed, true);
  assert.ok(midjourneyPolled.filePath || midjourneyPolled.dataUrl);
  assert.equal(midjourneyRequestCount, 2);
  let downloadedWithoutKey = false;
  globalThis.fetch = async (url, options) => {
    if (String(url) === "https://cdn.example.com/result.png") {
      downloadedWithoutKey = !options.headers.Authorization;
      return { ok: true, status: 200, headers: { get: name => name === "content-type" ? "image/png" : "" },
        arrayBuffer: async () => resultPng.buffer };
    }
    assert.equal(String(url), "https://api.momoapi.icu/v1/images/generations");
    return { ok: true, status: 200, text: async () => JSON.stringify({
      status: "SUCCESS", results: [{ url: "https://cdn.example.com/result.png" }]
    }) };
  };
  const remoteImage = await fetchThirdPartyGeminiTaskStatus([{
    taskId: midjourneySubmitted.taskId,
    config: { apiUrl: "https://api.momoapi.icu", apiKey: "mj-key", selectedModel: "midjourney", channelId: "momo" }
  }]);
  assert.equal(downloadedWithoutKey, true);
  assert.ok(remoteImage.outputs[0].dataUrl.startsWith("data:image/png;base64,"));

  let genericMidjourneyRequestCount = 0;
  globalThis.fetch = async (url, options = {}) => {
    genericMidjourneyRequestCount += 1;
    assert.equal(options.headers.Authorization, "Bearer custom-mj-key");
    if (String(url) === "https://newapi.example.com/v1/images/generations?async=true") {
      assert.deepEqual(JSON.parse(options.body), {
        model: "midjourney", prompt: "portrait", speed: "relax", response_format: "url"
      });
      return { ok: true, status: 200, headers: { get: () => "" }, text: async () => JSON.stringify({
        task_id: "custom-mj-task", status: "PENDING"
      }) };
    }
    assert.equal(String(url), "https://newapi.example.com/v1/images/generations");
    assert.deepEqual(JSON.parse(options.body), { id: "custom-mj-task" });
    return { ok: true, status: 200, headers: { get: () => "" }, text: async () => JSON.stringify({
      status: "SUCCESS", results: [{ b64_json: "b3V0cHV0" }]
    }) };
  };
  const customNewApiMjSubmitted = await submitThirdPartyGeminiTask([{
    config: { apiUrl: "https://newapi.example.com", apiKey: "custom-mj-key", selectedModel: "midjourney", channelId: "custom" },
    inputs: { model: "midjourney", prompt: "portrait", speed: "relax" },
    timeoutMs: 1000
  }]);
  assert.equal(customNewApiMjSubmitted.taskId, "custom-mj-task");
  const customNewApiMjPolled = await pollThirdPartyGeminiTask([{
    taskId: customNewApiMjSubmitted.taskId,
    config: { apiUrl: "https://newapi.example.com", apiKey: "custom-mj-key", selectedModel: "midjourney", channelId: "custom" },
    inputs: { model: "midjourney" }, timeoutMs: 1000,
    settings: { pollInterval: 0.01 }
  }]);
  assert.equal(customNewApiMjPolled.status, "SUCCESS");
  assert.ok(customNewApiMjPolled.outputs[0].dataUrl.startsWith("data:image/png;base64,"));
  assert.equal(genericMidjourneyRequestCount, 2);

  globalThis.fetch = async (url, options = {}) => {
    assert.equal(options.headers.Authorization, "Bearer mj-key");
    if (String(url).endsWith("?async=true")) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        text: async () => JSON.stringify({ task_id: "momo-mj-failed", status: "pending" })
      };
    }
    assert.equal(String(url), "https://api.momoapi.icu/v1/images/generations");
    return {
      ok: true,
      status: 200,
      headers: { get: () => "" },
      text: async () => JSON.stringify({
        task_id: "momo-mj-failed",
        status: "FAILED",
        error: "No available channel for model mj_imagine under group default (distributor) (request id: momo-failed-req)"
      })
    };
  };
  const failedMomoSubmission = await submitThirdPartyGeminiTask([{
    config: { apiUrl: "https://api.momoapi.icu", apiKey: "mj-key", selectedModel: "midjourney", channelId: "momo" },
    inputs: { model: "midjourney", prompt: "a failed palace", speed: "relax" },
    timeoutMs: 1000
  }]);
  const failedMomoStatus = await fetchThirdPartyGeminiTaskStatus([{
    taskId: failedMomoSubmission.taskId,
    config: { apiUrl: "https://api.momoapi.icu", apiKey: "mj-key", selectedModel: "midjourney", channelId: "momo" },
    inputs: { model: "midjourney" },
    timeoutMs: 1000
  }]);
  assert.equal(failedMomoStatus.status, "FAILED");
  assert.equal(failedMomoStatus.failed, true);
  assert.match(failedMomoStatus.message, /mj_imagine.*default/);
  assert.match(failedMomoStatus.message, /momo-failed-req/);
  const momoConfig = { channelId: "momo", apiUrl: "https://api.momoapi.icu", apiKey: "mj-key", selectedModel: "midjourney" };
  const momoArgs = [{ config: momoConfig, taskId: "task-status", inputs: { prompt: "test" } }];
  const mockResponse = body => async () => ({ ok: true, status: 200, headers: { get: () => "" }, text: async () => JSON.stringify(body) });
  // Public links bypass the upload service; captures use the selected Momo endpoint.
  const pngBase64 = Buffer.from(resultPng).toString("base64");
  const captured = { dataUrl: `data:image/png;base64,${pngBase64}`, mimeType: "image/png" };
  const withReferences = {
    config: momoConfig,
    inputs: {
      prompt: "forest --s 120", model_version: "9", stylize: "100", chaos: "0",
      imageWeight: "1.5", imageUrls: "https://cdn.example/1.png?sig=123\nhttps://assets.example/second.png",
      styleUrls: "https://cdn.example/2.png?sig=123", characterUrls: "https://cdn.example/3.png?sig=123",
      depthReferenceUrl: "https://cdn.example/4.png?sig=123"
    }
  };
  let generated = 0;
  globalThis.fetch = async (url, options) => {
    generated++;
    assert.equal(String(url), "https://api.momoapi.icu/v1/images/generations?async=true");
    assert.equal(options.headers.Authorization, "Bearer mj-key");
    assert.doesNotMatch(options.body, /rh-upload-key|private|base64|mjUpload/);
    const body = JSON.parse(options.body);
    assert.deepEqual(body.image_prompts.map(ref => ref.source_url), ["https://cdn.example/1.png?sig=123", "https://assets.example/second.png"]);
    assert.deepEqual(body.style_references, [{ source_type: "url", source_url: "https://cdn.example/2.png?sig=123" }]);
    assert.deepEqual(body.character_references, [{ source_type: "url", source_url: "https://cdn.example/3.png?sig=123" }]);
    assert.equal(body.prompt, "forest --s 120 --chaos 0 --iw 1.5 --dref https://cdn.example/4.png?sig=123");
    return mockResponse({ task_id: "four-roles" })();
  };
  for (const key of ["mjImage", "mjStyleImage", "mjCharacterImage", "mjDepthImage"]) {
    await assert.rejects(submitThirdPartyGeminiTask([{
      ...withReferences, referenceUpload: { apiKey: "rh-upload-key" },
      inputs: { ...withReferences.inputs, [key]: captured, mjUpload: true }
    }]), /公网图片链接/);
  }
  for (const url of [captured.dataUrl, "blob:img", "file:///ref.jpg", "http://localhost/test", "http://192.168.0.1/ref.png"]) {
    await assert.rejects(submitThirdPartyGeminiTask([{
      ...withReferences, inputs: { ...withReferences.inputs, styleUrls: url }
    }]), /HTTP/);
  }
  await assert.rejects(submitThirdPartyGeminiTask([{
    ...withReferences, inputs: { ...withReferences.inputs, depthReferenceUrl: "https://example.com/d.png\nhttps://example.com/e.png" }
  }]), /深度参考/);
  assert.equal(generated, 0);
  assert.equal((await submitThirdPartyGeminiTask([withReferences])).taskId, "four-roles");
  assert.equal(generated, 1);
  const momoBackup = { ...momoConfig, apiUrl: "https://api1.momoapi.icu" };
  const captureInputs = {
    prompt: "umbrella", speed: "fast", model_version: "9",
    imageUrls: { uploadBase64: pngBase64, dataUrl: "preview", mimeType: "image/jpeg" },
    imageUrlLinks: "https://cdn.example/extra.png", styleUrls: captured,
    characterUrls: { base64: pngBase64 }, depthImage: captured
  };
  const originalInputs = JSON.stringify(captureInputs);
  const signed = index => `https://cdn.example/upload/${index}.png?e=123&s=a%2Fb+c%3D&x=1`;
  const urlRef = source_url => ({ source_type: "url", source_url });
  let uploaded = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer mj-key");
    if (url === `${momoBackup.apiUrl}/v1/uploads`) {
      assert.equal(options.redirect, "error");
      assert.ok(!Object.keys(options.headers).some(key => key.toLowerCase() === "content-type"));
      assert.ok(options.body instanceof FormData);
      const file = options.body.get("file");
      assert.equal(file.type, "image/png");
      assert.equal(file.name, "reference.png");
      assert.deepEqual(new Uint8Array(await file.arrayBuffer()), resultPng);
      return mockResponse({ url: signed(++uploaded) })();
    }
    generated++;
    assert.equal(url, `${momoBackup.apiUrl}/v1/images/generations?async=true`);
    assert.doesNotMatch(options.body, /mj-key|rh-upload-key|base64|iVBOR/);
    const body = JSON.parse(options.body);
    assert.equal(body.speed, "fast");
    assert.equal(body.prompt, `umbrella --dref ${signed(4)}`);
    assert.deepEqual(body.image_prompts, [urlRef(signed(1)), urlRef(captureInputs.imageUrlLinks)]);
    assert.deepEqual(body.style_references, [urlRef(signed(2))]);
    assert.deepEqual(body.character_references, [urlRef(signed(3))]);
    return mockResponse({ task_id: "momo-uploads" })();
  };
  const submitCaptures = (inputs = captureInputs, config = momoBackup) => submitThirdPartyGeminiTask([{ config, inputs }]);
  await assert.rejects(submitCaptures({ ...captureInputs, depthImage: { base64: "aW52YWxpZA==" } }), /PNG/);
  await assert.rejects(submitCaptures({ ...captureInputs, speed: "turbo" }), /速度/);
  await assert.rejects(submitCaptures({ ...captureInputs, prompt: "umbrella --v 7" }), /V9/);
  const tooLarge = "AAAA".repeat(Math.ceil((20 * 1024 * 1024 + 1) / 3));
  await assert.rejects(submitCaptures({ ...captureInputs, characterUrls: { base64: tooLarge } }), /20 MiB/);
  await assert.rejects(submitCaptures(captureInputs, { ...momoBackup, apiUrl: "https://relay.example.com" }), /官方线路/);
  assert.equal(uploaded, 0, "validate all inputs before uploading any file");
  assert.equal((await submitCaptures()).taskId, "momo-uploads");
  assert.equal(uploaded, 4);
  assert.equal(generated, 2, "four uploads followed by one paid generation");
  assert.equal(JSON.stringify(captureInputs), originalInputs);
  for (const response of [
    { ...await mockResponse({ error: { message: "rejected" } })(), ok: false, status: 422 },
    await mockResponse({ url: "http://localhost/private" })(), await mockResponse({})()
  ]) {
    const calls = [];
    globalThis.fetch = async url => { calls.push(url); return response; };
    await assert.rejects(submitCaptures(), /上传失败，未提交生图/);
    assert.deepEqual(calls, [`${momoBackup.apiUrl}/v1/uploads`]);
  }
  // Custom OpenAI-compatible MJ relays retain their inline Base64 protocol.
  globalThis.fetch = async (url, options) => {
    generated++;
    assert.equal(String(url), "https://relay.example.com/v1/images/generations?async=true");
    assert.equal(options.headers.Authorization, "Bearer mj-key");
    assert.doesNotMatch(options.body, /mj-key|rh-upload-key/);
    const body = JSON.parse(options.body);
    assert.equal(body.model_version, "8.2");
    assert.deepEqual(body.image_prompts, [{ source_type: "base64", source_url: captured.dataUrl }]);
    assert.deepEqual(body.style_references, [{ source_type: "base64", source_url: captured.dataUrl }]);
    assert.deepEqual(body.character_references, [{ source_type: "base64", source_url: captured.dataUrl }]);
    return mockResponse({ task_id: "custom-base64-v82" })();
  };
  const capturedCustom = await submitThirdPartyGeminiTask([{
    config: { ...momoConfig, channelId: "custom", apiUrl: "https://relay.example.com" },
    inputs: {
      model: "midjourney", prompt: "umbrella", speed: "relax", model_version: "8.2",
      imageUrls: captured, styleUrls: captured, characterUrls: captured
    }
  }]);
  assert.equal(capturedCustom.taskId, "custom-base64-v82");
  assert.equal(generated, 3, "one captured reference request makes one paid generation submission");
  globalThis.fetch = mockResponse({ status: "pending" });
  await assert.rejects(submitThirdPartyGeminiTask(momoArgs), /task_id.*扣费/);
  globalThis.fetch = mockResponse({ error: { message: "Test error" } });
  await assert.rejects(fetchThirdPartyGeminiTaskStatus(momoArgs), /Test error/);
  globalThis.fetch = mockResponse({ status: "FAILED", errorMessage: "Denied mj-key" });
  const denied = await fetchThirdPartyGeminiTaskStatus(momoArgs);
  assert.match(denied.message, /Denied/);
  assert.doesNotMatch(JSON.stringify(denied), /mj-key/);

  globalThis.fetch = async (url, options = {}) => {
    assert.equal(options.headers.Authorization === "Bearer account-key" || options.headers.Authorization === undefined, true);
    if (String(url).endsWith("/api/status")) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        text: async () => JSON.stringify({ data: { quota_display_type: "USD", quota_per_unit: 500000, usd_exchange_rate: 7.3 } })
      };
    }
    if (String(url).endsWith("/api/usage/token/")) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        text: async () => JSON.stringify({ code: true, data: { total_available: 5000000, total_used: 500000, total_granted: 5500000, unlimited_quota: false } })
      };
    }
    assert.equal(String(url).endsWith("/api/log/token"), true);
    return {
      ok: true,
      status: 200,
      headers: { get: () => "" },
      text: async () => JSON.stringify({ success: true, data: [{ request_id: "provider-request-1", quota: 12500 }] })
    };
  };
  const account = await fetchThirdPartyGeminiAccountStatus([{
    channelId: "momo",
    config: { apiUrl: "https://api.momoapi.icu", apiKey: "account-key", channelId: "momo" },
    timeoutMs: 1000
  }]);
  assert.equal(account.balance, 10);
  assert.equal(account.balanceDisplay, "$10");
  assert.equal(account.usedDisplay, "$1");
  const charge = await fetchThirdPartyGeminiTaskCharge([{
    providerRequestId: "provider-request-1",
    config: { apiUrl: "https://api.momoapi.icu", apiKey: "account-key" },
    timeoutMs: 1000
  }]);
  assert.equal(charge.balanceCharge, 0.025);
  assert.equal(charge.chargeDisplay, "-$0.025");

  globalThis.fetch = async () => ({
    ok: false,
    status: 401,
    text: async () => JSON.stringify({ error: { message: "invalid key" } })
  });
  await assert.rejects(
    () => listThirdPartyGeminiModels([{ config: { apiUrl: "https://ai.ajiai.top", apiKey: "bad-key" } }]),
    /API Key 无效/
  );

  let markFetchStarted;
  const fetchStarted = new Promise((resolve) => { markFetchStarted = resolve; });
  globalThis.fetch = async (url, options = {}) => new Promise((resolve, reject) => {
    markFetchStarted();
    options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  });
  const pendingTask = await submitThirdPartyGeminiTask([{
    requestId: "cancel-request",
    config: { apiUrl: "https://ai.ajiai.top", apiKey: "key", selectedModel: "gemini-image" },
    inputs: { model: "gemini-image", prompt: "cancel me" },
    timeoutMs: 1000
  }]);
  await fetchStarted;
  const cancelled = await cancelThirdPartyGeminiTask([{ taskId: pendingTask.taskId }]);
  assert.equal(cancelled.localRequestCancelled, true);
  assert.equal(cancelled.remoteCancelled, false);
  const cancelledResult = await pollThirdPartyGeminiTask([{ taskId: pendingTask.taskId, timeoutMs: 1000 }]);
  assert.equal(cancelledResult.status, "CANCELLED");
  assert.equal(cancelledResult.failed, true);

  globalThis.fetch = async (url, options = {}) => new Promise((resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  });
  await assert.rejects(
    () => listThirdPartyGeminiModels([{ config: { apiUrl: "https://ai.ajiai.top", apiKey: "key" }, timeoutMs: 100 }]),
    /请求超时/
  );

  globalThis.fetch = async (_url, { signal }) => ({
    ok: true,
    status: 200,
    text: () => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("aborted while reading body", "AbortError")), { once: true });
    })
  });
  const timedOutTask = await submitThirdPartyGeminiTask([{
    config: { apiUrl: "https://ai.ajiai.top", apiKey: "key", selectedModel: "gemini-image" },
    inputs: { model: "gemini-image", prompt: "wait for response body" },
    timeoutMs: 100
  }]);
  const timedOutResult = await pollThirdPartyGeminiTask([{
    taskId: timedOutTask.taskId,
    timeoutMs: 1000,
    settings: { pollInterval: 0.01 }
  }]);
  assert.equal(timedOutResult.status, "FAILED");
  assert.match(timedOutResult.message, /请求超时/);
} finally {
  globalThis.fetch = originalFetch;
}

// KZ Banana 3 layered output uses one generation request and delivers every returned layer.
{
  let layeredRequestCount = 0;
  globalThis.fetch = async (url, options = {}) => {
    assert.equal(String(url), "https://maiguang.top/v1/images/generations");
    assert.equal(options.headers.Authorization, "Bearer mg-layer-key");
    assert.ok(options.headers["X-Request-Id"]);
    assert.equal(options.headers["Idempotency-Key"], options.headers["X-Request-Id"]);
    layeredRequestCount += 1;
    const body = JSON.parse(options.body);
    assert.equal(body.model, "KZ-gemini-nano-banana-3");
    assert.equal(body.n, 1);
    assert.equal(body.layer, true);
    assert.equal(body.layer_max_count, 3);
    assert.equal(body.image, "data:image/png;base64,bWFpbg==");
    assert.equal(body.background, undefined);
    return {
      ok: true,
      status: 200,
      headers: { get: () => "" },
      text: async () => JSON.stringify({ data: [
        { b64_json: "bGF5ZXIx" },
        { b64_json: "bGF5ZXIy" },
        { b64_json: "bGF5ZXIz" }
      ] })
    };
  };
  const layeredSubmitted = await submitThirdPartyGeminiTask([{
    config: { apiUrl: "https://maiguang.top", apiKey: "mg-layer-key", channelId: "maiguang", selectedModel: "KZ-gemini-nano-banana-3" },
    inputs: {
      model: "KZ-gemini-nano-banana-3",
      prompt: "split poster layers",
      aspectRatio: "3:4",
      resolution: "2K",
      layer: true,
      layer_max_count: "3",
      background: "transparent",
      mainImage: { mimeType: "image/png", base64: "bWFpbg==" }
    },
    timeoutMs: 1000
  }]);
  const layeredResult = await pollThirdPartyGeminiTask([{
    taskId: layeredSubmitted.taskId,
    timeoutMs: 1000,
    settings: { pollInterval: 0.01 }
  }]);
  assert.equal(layeredRequestCount, 1);
  assert.equal(layeredResult.status, "SUCCEEDED");
  assert.equal(layeredResult.outputs.length, 3);
  assert.deepEqual(layeredResult.outputs.map((item) => item.dataUrl), [
    "data:image/png;base64,bGF5ZXIx",
    "data:image/png;base64,bGF5ZXIy",
    "data:image/png;base64,bGF5ZXIz"
  ]);
  const base = { model: "KZ-gemini-nano-banana-3", prompt: "test", apiUrl: "https://maiguang.top/v1" };
  const noSource = buildMaiguangLayeredBanana3Request({ ...base, layer: true });
  assert.equal(noSource.body.layer_max_count, 4);
  assert.equal(noSource.body.image, undefined);
  assert.equal(noSource.body.images, undefined);
  assert.equal(noSource.url, "https://maiguang.top/v1/images/generations");
  const twoImages = ["data:image/png;base64,YQ==", "data:image/jpeg;base64,Yg=="];
  const withRefs = buildMaiguangLayeredBanana3Request({ ...base, images: twoImages, layer: true, layer_max_count: 6 });
  assert.deepEqual(withRefs.body.images, twoImages);
  assert.equal(withRefs.body.layer_max_count, 6);
  assert.equal(withRefs.body.image, undefined);
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(url, noSource.url);
    assert.equal(body.layer, undefined);
    assert.equal(body.layer_max_count, undefined);
    assert.equal(body.background, "transparent");
    assert.equal(body.output_format, "png");
    assert.equal(body.resolution, "2k");
    assert.deepEqual(body.images, twoImages);
    return { ok: true, status: 200, headers: { get: () => "" }, text: async () => JSON.stringify({ data: [{ b64_json: "YQ==" }] }) };
  };
  const single = await submitThirdPartyGeminiTask([{
    config: { apiUrl: base.apiUrl, channelId: "maiguang", apiKey: "mg-layer-key" },
    inputs: { ...base, mainImage: twoImages[0], referenceImage: twoImages[1], layer: false, layer_max_count: 5, background: "transparent", resolution: "2K" }
  }]);
  const singleResult = await pollThirdPartyGeminiTask([{ taskId: single.taskId, timeoutMs: 1000, settings: { pollInterval: 0.01 } }]);
  assert.equal(singleResult.status, "SUCCEEDED", singleResult.message);
  globalThis.fetch = originalFetch;
}

  // Maiguang OpenAI /v1/images/generations (text-to-image), /v1/images/edits (image-to-image), and Midjourney external URL fetch without leaking Authorization
  {
    let seenExternalAuth = "unset";
    globalThis.fetch = async (url, options = {}) => {
      const requestUrl = String(url);
      if (requestUrl === "https://maiguang.top/v1/images/generations") {
        assert.equal(options.headers.Authorization, "Bearer mg-secret");
        const body = JSON.parse(options.body);
        assert.equal(body.model, "SM-Midjourney v8.2");
        assert.equal(body.n, 1);
        assert.equal(body.size, "16:9");
        assert.equal(body.quality, "1");
        assert.equal(body.hd, true);
        assert.equal(body.image, "data:image/png;base64,aW5wdXQ=");
        return {
          ok: true,
          status: 200,
          headers: { get: () => "" },
          text: async () => JSON.stringify({
            data: [
              { url: "https://cdn.external-host.example/mj-1.png" },
              { url: "https://cdn.external-host.example/mj-2.png" }
            ]
          })
        };
      }
      if (requestUrl === "https://cdn.external-host.example/mj-1.png" || requestUrl === "https://cdn.external-host.example/mj-2.png") {
        seenExternalAuth = options.headers && options.headers.Authorization;
        return {
          ok: true,
          status: 200,
          headers: { get: (name) => (String(name).toLowerCase() === "content-type" ? "image/png" : "") },
          arrayBuffer: async () => resultPng.buffer
        };
      }
      throw new Error(`Unexpected URL: ${requestUrl}`);
    };
    const mgMjSubmitted = await submitThirdPartyGeminiTask([{
      config: { apiUrl: "https://maiguang.top", apiKey: "mg-secret", channelId: "maiguang", selectedModel: "SM-Midjourney v8.2" },
      inputs: {
        model: "SM-Midjourney v8.2",
        prompt: "mountain sunrise",
        mainImage: { mimeType: "image/png", base64: "aW5wdXQ=" },
        aspectRatio: "16:9",
        quality: "1",
        hd: "true"
      },
      timeoutMs: 1000
    }]);
    const mgMjPolled = await pollThirdPartyGeminiTask([{ taskId: mgMjSubmitted.taskId, timeoutMs: 2000, settings: { pollInterval: 0.01 } }]);
    assert.equal(mgMjPolled.status, "SUCCEEDED");
    assert.equal(seenExternalAuth, undefined);
    assert.equal(mgMjPolled.outputUrl, "https://cdn.external-host.example/mj-1.png");
    assert.deepEqual(mgMjPolled.outputUrls, [
      "https://cdn.external-host.example/mj-1.png",
      "https://cdn.external-host.example/mj-2.png"
    ]);
    assert.equal(mgMjPolled.outputs.length, 2);
    assert.ok(mgMjPolled.outputs[0].dataUrl.startsWith("data:image/png;base64,"));
    assert.ok(mgMjPolled.outputs[1].dataUrl.startsWith("data:image/png;base64,"));
    assert.ok(mgMjPolled.dataUrl.startsWith("data:image/png;base64,"));

    // Maiguang V9 uploads raw files first and only sends validated URLs to the sync generation endpoint.
    const v9Site = "https://maiguang.top";
    const v9Config = { apiUrl: `${v9Site}/v1`, apiKey: "mg-v9-key", channelId: "maiguang", selectedModel: "midjourney V9" };
    const runV9 = async (inputs, config = v9Config) => {
      const { taskId } = await submitThirdPartyGeminiTask([{ config, inputs: { prompt: "ink", ...inputs }, timeoutMs: 1000 }]);
      return pollThirdPartyGeminiTask([{ taskId, timeoutMs: 1000, settings: { pollInterval: 0.01 } }]);
    };
    const png = Buffer.from(resultPng).toString("base64");
    const webp = "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA";
    const path1 = `/pg-media/${"a".repeat(32)}.png`;
    const path2 = `/pg-media/${"b".repeat(32)}.webp`;
    const v9Response = (body, status = 200) => ({ ok: status === 200, status, text: async () => JSON.stringify(body) });
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith("/references/v9")) return v9Response({ path: calls.length === 1 ? path1 : path2 });
      return v9Response({ data: [{ b64_json: png }] });
    };
    const captured = { mainImage: { uploadBase64: png, mimeType: "image/jpeg" }, referenceImage2: `data:image/webp;base64,${webp}` };
    const v9Result = await runV9({ ...captured, mainImageRole: "style", aspectRatio: "3:2", hd: "true", speed: "fast", style: "natural" });
    assert.equal(v9Result.status, "SUCCEEDED", v9Result.message);
    assert.deepEqual(calls.map(call => call.url), ["references/v9", "references/v9", "generations"].map(path => `${v9Site}/v1/images/${path}`));
    for (const { options } of calls) {
      assert.equal(options.method, "POST");
      assert.equal(options.headers.Authorization, "Bearer mg-v9-key");
    }
    for (const [i, data] of [png, webp].entries()) {
      assert.equal(calls[i].options.headers["Content-Type"], i ? "image/webp" : "image/png");
      assert.deepEqual(Buffer.from(calls[i].options.body), Buffer.from(data, "base64"));
    }
    assert.deepEqual(JSON.parse(calls[2].options.body), {
      model: "midjourney V9", model_version: "9", n: 4, prompt: "ink", speed: "fast", quality: "hd", style: "natural",
      size: "3:2", response_format: "url", style_references: [{ source_type: "url", source_url: v9Site + path1 }],
      image_prompts: [{ source_type: "url", source_url: v9Site + path2 }]
    });
    calls.length = 0;
    assert.equal((await runV9({})).status, "SUCCEEDED");
    assert.equal(calls.length, 1);
    assert.equal(JSON.parse(calls[0].options.body).speed, "relax");
    assert.equal(JSON.parse(calls[0].options.body).image_prompts, undefined);
    calls.length = 0;
    assert.equal((await runV9({ mainImageRole: "character", referenceImage3: png })).status, "SUCCEEDED");
    assert.equal(JSON.parse(calls[1].options.body).image_prompts[0].source_url, v9Site + path1);
    assert.equal(JSON.parse(calls[1].options.body).character_references, undefined);
    calls.length = 0;
    const jpeg = "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==";
    const jpgPath = `/pg-media/${"c".repeat(32)}.jpg`;
    const publicUrl = "https://example.org/sky.png";
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      return v9Response(url.endsWith("/references/v9") ? { path: jpgPath } : { data: [{ b64_json: png }] });
    };
    assert.equal((await runV9({ mainImage: jpeg, mainImageRole: "character", referenceImage4: { url: publicUrl } })).status, "SUCCEEDED");
    assert.equal(calls.length, 2);
    assert.equal(calls[0].options.headers["Content-Type"], "image/jpeg");
    assert.deepEqual(Buffer.from(calls[0].options.body), Buffer.from(jpeg, "base64"));
    const characterRequest = JSON.parse(calls[1].options.body);
    assert.deepEqual(characterRequest.character_references, [{ source_type: "url", source_url: v9Site + jpgPath }]);
    assert.deepEqual(characterRequest.image_prompts, [{ source_type: "url", source_url: publicUrl }]);
    calls.length = 0;
    const oversized = Buffer.from(resultPng);
    oversized.writeUInt32BE(8192, 16);
    oversized.writeUInt32BE(4097, 20);
    for (const invalid of [{ referenceImage4: oversized.toString("base64") }, { referenceImage3: "broken" }, { speed: "turbo" }]) {
      assert.equal((await runV9({ ...captured, ...invalid })).status, "FAILED");
    }
    assert.equal((await runV9(captured, { ...v9Config, apiUrl: "https://relay.example" })).status, "FAILED");
    assert.equal(calls.length, 0);
    for (const failure of [v9Response({ path: path2 + "?extra=1" }), v9Response({ error: { message: "rate limited" } }, 429)]) {
      calls.length = 0;
      globalThis.fetch = async url => {
        calls.push(url);
        return calls.length === 1 ? v9Response({ path: path1 }) : failure;
      };
      assert.equal((await runV9({ ...captured, referenceImage4: png })).status, "FAILED");
      assert.deepEqual(calls, Array(2).fill(`${v9Site}/v1/images/references/v9`));
    }

    // Even if the host finishes a pending upload after cancellation, no new request may start.
    const originalAbortController = globalThis.AbortController;
    try {
      for (const controller of [originalAbortController, undefined]) {
        globalThis.AbortController = controller;
        calls.length = 0;
        let finishUpload;
        globalThis.fetch = url => {
          calls.push(url);
          return new Promise(resolve => { finishUpload = resolve; });
        };
        const { taskId } = await submitThirdPartyGeminiTask([{ config: v9Config, inputs: { prompt: "ink", ...captured } }]);
        await cancelThirdPartyGeminiTask([{ taskId }]);
        finishUpload(v9Response({ path: path1 }));
        await new Promise(resolve => setImmediate(resolve));
        assert.equal((await pollThirdPartyGeminiTask([{ taskId }])).status, "CANCELLED");
        assert.deepEqual(calls, [`${v9Site}/v1/images/references/v9`]);
      }
    } finally {
      globalThis.AbortController = originalAbortController;
    }

    let tlCaptureSubmissions = 0;
    globalThis.fetch = async (url, options = {}) => {
      assert.equal(String(url), "https://maiguang.top/v1/images/generations");
      assert.equal(options.headers.Authorization, "Bearer mg-tl-key");
      const body = JSON.parse(options.body);
      assert.equal(body.model, "TL-Mjdjourney-凯多");
      assert.deepEqual(body.image, [
        "data:image/png;base64,YQ==", "data:image/jpeg;base64,Yg==",
        "data:image/png;base64,Yw==", "data:image/png;base64,ZA=="
      ]);
      tlCaptureSubmissions += 1;
      return { ok: true, status: 200, headers: { get: () => "" }, text: async () => JSON.stringify({
        data: [{ b64_json: Buffer.from(resultPng).toString("base64") }]
      }) };
    };
    const tlSubmitted = await submitThirdPartyGeminiTask([{
      config: { apiUrl: "https://maiguang.top", apiKey: "mg-tl-key", channelId: "maiguang", selectedModel: "TL-Mjdjourney-凯多" },
      inputs: {
        model: "TL-Mjdjourney-凯多", prompt: "island",
        mainImage: { mimeType: "image/png", base64: "YQ==" },
        referenceImage2: { mimeType: "image/jpeg", base64: "Yg==" },
        referenceImage3: { mimeType: "image/png", base64: "Yw==" },
        referenceImage4: { mimeType: "image/png", base64: "ZA==" }
      },
      timeoutMs: 1000
    }]);
    const tlPolled = await pollThirdPartyGeminiTask([{ taskId: tlSubmitted.taskId, timeoutMs: 1000, settings: { pollInterval: 0.01 } }]);
    assert.equal(tlPolled.status, "SUCCEEDED");
    assert.equal(tlCaptureSubmissions, 1);

    // Midjourney protocol routing & request builder checks (Momo midjourney alias, base64Array, --ar, botType, turbo, Custom NewAPI)
    assert.equal(getMidjourneyProtocol("midjourney", "momo", "https://api.momoapi.icu"), "newapi-openai-images");
    assert.equal(getMidjourneyProtocol("midjourney", "custom", "https://relay.example.com"), "newapi-openai-images");
    assert.equal(getMidjourneyProtocol("MJ Fast", "custom", "https://relay.example.com"), "mj-proxy");
    assert.equal(getMidjourneyProtocol("SM-Midjourney v8.2", "maiguang", "https://maiguang.top"), "maiguang-mj");
    assert.equal(isMidjourneyProxyModel("midjourney", "momo"), false);
    assert.equal(isMidjourneyProxyModel("midjourney", "custom"), false);
    assert.equal(isMidjourneyModel("SM-Midjourney v8.2", "maiguang"), true);
    assert.equal(isOpenAiImageProtocolModel("midjourney", "momo"), true);

    const mjRichReq = buildMomoMidjourneyImagineRequest({
      apiUrl: "https://relay.example.com/proxy",
      apiKey: "mj-key",
      channelId: "custom",
      prompt: "floating castle",
      mode: "turbo",
      botType: "NIJI_JOURNEY",
      aspectRatio: "16:9",
      base64Array: ["data:image/png;base64,aW5wdXQ="]
    });
    assert.equal(mjRichReq.url, "https://relay.example.com/proxy/mj/submit/imagine");
    assert.equal(mjRichReq.body.prompt, "floating castle --ar 16:9");
    assert.equal(mjRichReq.body.mode, "turbo");
    assert.equal(mjRichReq.body.botType, "NIJI_JOURNEY");
    assert.deepEqual(mjRichReq.body.base64Array, ["data:image/png;base64,aW5wdXQ="]);

    const mjNoDupAr = buildMomoMidjourneyImagineRequest({
      apiUrl: "https://api.momoapi.icu",
      apiKey: "mj-key",
      prompt: "floating castle --ar 3:2",
      aspectRatio: "16:9"
    });
    assert.equal(mjNoDupAr.body.prompt, "floating castle --ar 3:2");

    // Regression: Midjourney IN_PROGRESS with blurry preview imageUrl must keep polling until SUCCESS,
    // and fallback CDN fetch works for non-Discord public HTTPS hosts without leaking Authorization.
    let mjProgressPolls = 0;
    let seenCdnAuth = "unset";
    globalThis.fetch = async (url, options = {}) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith("/mj/submit/imagine")) {
        const body = JSON.parse(options.body);
        assert.equal(body.prompt, "samurai in neon rain --ar 9:16");
        assert.deepEqual(body.base64Array, ["data:image/png;base64,aW5wdXQ="]);
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ code: 1, description: "submitted", result: "mj-task-progress" })
        };
      }
      if (requestUrl.endsWith("/mj/task/mj-task-progress/fetch")) {
        mjProgressPolls += 1;
        if (mjProgressPolls === 1) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              status: "IN_PROGRESS",
              progress: "31%",
              imageUrl: "https://cdn.discordapp.com/blurry-31-preview.webp"
            })
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            status: "SUCCESS",
            progress: "100%",
            imageUrl: "https://img-cdn.example.com/final-grid.png"
          })
        };
      }
      if (requestUrl.endsWith("/mj/image/mj-task-progress")) {
        return { ok: false, status: 404, text: async () => "not found" };
      }
      if (requestUrl === "https://img-cdn.example.com/final-grid.png") {
        seenCdnAuth = options.headers && options.headers.Authorization;
        return {
          ok: true,
          status: 200,
          headers: { get: (name) => (String(name).toLowerCase() === "content-type" ? "image/png" : "") },
          arrayBuffer: async () => resultPng.buffer
        };
      }
      throw new Error(`Unexpected URL: ${requestUrl}`);
    };
    const customProxySubmitted = await submitThirdPartyGeminiTask([{
      config: { apiUrl: "https://relay.example.com", apiKey: "mj-key", channelId: "custom", selectedModel: "MJ Fast" },
      inputs: {
        model: "MJ Fast",
        prompt: "samurai in neon rain",
        mainImage: { mimeType: "image/png", base64: "aW5wdXQ=" },
        aspectRatio: "9:16",
        mode: "fast",
        splitGrid: "split"
      },
      timeoutMs: 2000
    }]);
    assert.equal(customProxySubmitted.taskId, "mj-task-progress");
    const customProxyPolled = await pollThirdPartyGeminiTask([{
      taskId: customProxySubmitted.taskId,
      config: { apiUrl: "https://relay.example.com", apiKey: "mj-key", channelId: "custom", selectedModel: "MJ Fast" },
      inputs: { model: "MJ Fast", splitGrid: "split" },
      timeoutMs: 2000,
      settings: { pollInterval: 0.01 }
    }]);
    assert.equal(mjProgressPolls, 2);
    assert.equal(customProxyPolled.status, "SUCCESS");
    assert.equal(customProxyPolled.outputUrl, "https://img-cdn.example.com/final-grid.png");
    assert.equal(seenCdnAuth, undefined);
    assert.ok(customProxyPolled.dataUrl.startsWith("data:image/png;base64,"));

    // Midjourney submit business error code surfaces proxy description clearly
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ code: 24, description: "可能包含敏感词", result: "" })
    });
    await assert.rejects(
      () => submitThirdPartyGeminiTask([{
        config: { apiUrl: "https://relay.example.com", apiKey: "mj-key", channelId: "custom", selectedModel: "MJ Fast" },
        inputs: { model: "MJ Fast", prompt: "blocked test" },
        timeoutMs: 1000
      }]),
      /可能包含敏感词/
    );

    // Momo Images async submission rejection preserves the provider explanation.
    globalThis.fetch = async () => ({
      ok: false,
      status: 400,
      headers: { get: () => "" },
      text: async () => JSON.stringify({ error: { message: "提示词可能包含敏感词" } })
    });
    await assert.rejects(submitThirdPartyGeminiTask([{
        config: { apiUrl: "https://api.momoapi.icu", apiKey: "mj-key", channelId: "momo", selectedModel: "midjourney" },
        inputs: { model: "midjourney", prompt: "blocked test", speed: "relax" },
        timeoutMs: 1000
      }]), /敏感词/);

    // Custom NewAPI proxy alias falls back to OpenAI /v1/images/generations after a 404
    globalThis.fetch = async (url, options = {}) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith("/mj/submit/imagine")) {
        return { ok: false, status: 404, text: async () => "Not Found" };
      }
      assert.equal(requestUrl, "https://relay.example.com/v1/images/generations");
      assert.equal(JSON.parse(options.body).model, "MJ Fast");
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        text: async () => JSON.stringify({ data: [{ b64_json: "b3V0cHV0" }] })
      };
    };
    const customMjFallback = await submitThirdPartyGeminiTask([{
      config: { apiUrl: "https://relay.example.com", apiKey: "custom-key", channelId: "custom", selectedModel: "MJ Fast" },
      inputs: { model: "MJ Fast", prompt: "fallback test" },
      timeoutMs: 1000
    }]);
    assert.match(customMjFallback.taskId, /^gemini-job-/);
    const customMjFallbackPolled = await pollThirdPartyGeminiTask([{
      taskId: customMjFallback.taskId,
      config: { apiUrl: "https://relay.example.com", apiKey: "custom-key", channelId: "custom", selectedModel: "MJ Fast" },
      inputs: { model: "MJ Fast" },
      timeoutMs: 2000,
      settings: { pollInterval: 0.01 }
    }]);
    assert.equal(customMjFallbackPolled.status, "SUCCEEDED");
    assert.equal(customMjFallbackPolled.dataUrl, "data:image/png;base64,b3V0cHV0");

    globalThis.fetch = async (url, options = {}) => {
      assert.equal(String(url), "https://maiguang.top/v1/images/edits");
      assert.equal(options.headers.Authorization, "Bearer mg-secret");
      assert.equal(options.headers["Content-Type"], undefined);
      assert.ok(options.body instanceof FormData);
      assert.equal(options.body.get("model"), "gpt-image-2.6");
      assert.equal(options.body.get("prompt"), "relight portrait");
      assert.equal(options.body.get("size"), "1024x1024");
      assert.equal(options.body.getAll("image").length, 1);
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        text: async () => JSON.stringify({ data: [{ b64_json: "b3V0cHV0" }] })
      };
    };
    const mgEditSubmitted = await submitThirdPartyGeminiTask([{
      config: { apiUrl: "https://maiguang.top", apiKey: "mg-secret", channelId: "maiguang", selectedModel: "gpt-image-2.6" },
      inputs: {
        model: "gpt-image-2.6",
        prompt: "relight portrait",
        mainImage: { mimeType: "image/png", base64: "aW5wdXQ=" },
        aspectRatio: "1:1"
      },
      timeoutMs: 1000
    }]);
    const mgEditPolled = await pollThirdPartyGeminiTask([{ taskId: mgEditSubmitted.taskId, timeoutMs: 2000, settings: { pollInterval: 0.01 } }]);
    assert.equal(mgEditPolled.status, "SUCCEEDED");
    assert.equal(mgEditPolled.dataUrl, "data:image/png;base64,b3V0cHV0");

    // Official OpenAI multi-image edit uses image[], official size & quality, and /v1/models-only listing
    globalThis.fetch = async (url, options = {}) => {
      const reqUrl = String(url);
      if (reqUrl === "https://api.openai.com/v1/models") {
        return {
          ok: true,
          status: 200,
          headers: { get: () => "" },
          text: async () => JSON.stringify({ data: [{ id: "gpt-image-1" }, { id: "gpt-4.1-mini" }] })
        };
      }
      assert.equal(reqUrl, "https://api.openai.com/v1/images/edits");
      assert.ok(options.body instanceof FormData);
      assert.equal(options.body.get("model"), "gpt-image-1");
      assert.equal(options.body.get("size"), "1536x1024");
      assert.equal(options.body.get("quality"), "high");
      assert.equal(options.body.getAll("image[]").length, 2);
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        text: async () => JSON.stringify({ data: [{ b64_json: "b3V0cHV0" }] })
      };
    };
    const openAiModelsListed = await listThirdPartyGeminiModels([{
      config: { channelId: "openai", apiUrl: "https://api.openai.com", apiKey: "sk-openai-test" }
    }]);
    assert.equal(openAiModelsListed.source, "openai");
    assert.deepEqual(openAiModelsListed.imageModels, ["gpt-image-1"]);
    assert.deepEqual(openAiModelsListed.chatModels, ["gpt-4.1-mini"]);
    const openAiEditSubmitted = await submitThirdPartyGeminiTask([{
      config: { channelId: "openai", apiUrl: "https://api.openai.com", apiKey: "sk-openai-test", selectedModel: "gpt-image-1" },
      inputs: {
        model: "gpt-image-1",
        prompt: "blend two photos",
        mainImage: { mimeType: "image/png", base64: "aW5wdXQ=" },
        referenceImage: { mimeType: "image/png", base64: "aW5wdXQy" },
        aspectRatio: "4:3",
        resolution: "2K"
      },
      timeoutMs: 1000
    }]);
    const openAiEditPolled = await pollThirdPartyGeminiTask([{ taskId: openAiEditSubmitted.taskId, timeoutMs: 2000, settings: { pollInterval: 0.01 } }]);
    assert.equal(openAiEditPolled.status, "SUCCEEDED");
    assert.equal(openAiEditPolled.dataUrl, "data:image/png;base64,b3V0cHV0");
  }

// checkThirdPartyGeminiEndpoint
{
  globalThis.fetch = async (url) => {
    assert.equal(String(url), "https://api1.momoapi.icu/api/status");
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data: {} })
    };
  };
  const checkOk = await checkThirdPartyGeminiEndpoint([{ apiUrl: "https://api1.momoapi.icu" }]);
  assert.equal(checkOk.ok, true);
  assert.equal(checkOk.apiUrl, "https://api1.momoapi.icu");

  globalThis.fetch = async () => {
    const error = new Error("network error");
    throw error;
  };
  const checkFail = await checkThirdPartyGeminiEndpoint([{ apiUrl: "https://api2.momoapi.icu", timeoutMs: 5000 }]);
  assert.equal(checkFail.ok, false);
  assert.ok(checkFail.message.includes("network error") || checkFail.message.includes("不可达"));
}

globalThis.window = {};
await import("../src/webview/state.js");
const stateModule = globalThis.window.PixelRunnerModules.state;
const thirdParty = stateModule.normalizeThirdPartySettings({
  enabled: true,
  provider: "gemini",
  gemini: {
    channelId: "momo",
    channels: {
      aji: { apiKey: "aji-key", selectedModel: "aji-image" },
      momo: { apiKey: "momo-key", selectedModel: "momo-image", aspectRatio: "16:9", resolution: "2K" }
    }
  }
});
assert.equal(thirdParty.provider, "gemini");
assert.equal(thirdParty.grs.apiUrl, "https://grsai.dakka.com.cn");
assert.equal(thirdParty.gemini.apiKey, "momo-key");
assert.equal(thirdParty.gemini.channels.aji.apiKey, "aji-key");
assert.equal(stateModule.getThirdPartyProviderDescriptor(thirdParty).label, "墨墨 Momo");

const customProviderState = stateModule.normalizeThirdPartySettings({
  provider: "gemini",
  gemini: {
    channelId: "custom",
    channels: { custom: { apiUrl: "https://newapi.example.com", apiKey: "custom-key", selectedModel: "gemini-image-model", imageModels: ["gemini-image-model"] } }
  }
});
assert.equal(stateModule.getThirdPartyProviderDescriptor(customProviderState).label, "自定义 NewAPI");
assert.equal(stateModule.getThirdPartyProviderDescriptor(customProviderState).apiUrl, "https://newapi.example.com");
stateModule.state.thirdPartySettings = customProviderState;
assert.equal(stateModule.getThirdPartyApp().channelId, "custom");

stateModule.state.thirdPartySettings = stateModule.normalizeThirdPartySettings({
  provider: "gemini",
  gemini: { channelId: "momo", channels: { momo: { selectedModel: momoMidjourneyModelId, imageModels: ["midjourney"] } } }
});
const midjourneyApp = stateModule.getThirdPartyApp();
const mjDefaults = stateModule.buildDefaultFormValues(midjourneyApp);
assert.deepEqual(midjourneyApp.inputs.filter(input => input.group === "mj-basic").map(input => input.key),
  ["model", "model_version", "aspectRatio", "speed"]);
assert.equal(midjourneyApp.inputs.some(input => input.type === "image"), true);
assert.deepEqual(midjourneyApp.inputs.filter(input => input.group === "mj-references").map(input => input.key),
  ["imageUrls", "imageUrlLinks", "styleUrls", "styleUrlLinks", "characterUrls", "characterUrlLinks", "depthImage", "depthReferenceUrl", "imageWeight"]);
for (const [key, value] of Object.entries({
  model: "midjourney", speed: "relax", aspectRatio: "1:1", model_version: "9", quality: "standard",
  style: "vivid", stylize: "100", chaos: "0", weird: "0", imageWeight: "1", qualityValue: ""
})) {
  const input = midjourneyApp.inputs.find(input => input.key === key);
  assert.equal(input.type, "select");
  assert.ok(input.options.some(option => option.value === value));
  assert.equal(mjDefaults[key], value);
}
assert.equal(mjDefaults.mjUpload, undefined);
assert.equal(mjDefaults.seed, "");
assert.ok(midjourneyApp.inputs.every(input => input.key === "prompt" || !input.required || mjDefaults[input.key]));
assert.equal(midjourneyApp.inputs.find((input) => input.key === "quality").group, "mj-advanced");
assert.equal(midjourneyApp.inputs.find((input) => input.key === "model").hidden, false);
assert.equal(midjourneyApp.inputs.find((input) => input.key === "response_format").default, "url");
assert.deepEqual(midjourneyApp.inputs.filter(stateModule.isPromptLikeInput).map(input => input.key), ["prompt"]);

const momoMidjourneyAliasApp = stateModule.getThirdPartyApp({ model: "midjourney" });
assert.deepEqual(momoMidjourneyAliasApp.inputs.map((input) => input.key), midjourneyApp.inputs.map((input) => input.key));

stateModule.state.thirdPartySettings = stateModule.normalizeThirdPartySettings({
  provider: "gemini",
  gemini: { channelId: "custom", channels: { custom: {
    apiUrl: "https://newapi.example.com",
    apiFormat: "gemini",
    selectedModel: "midjourney",
    imageModels: ["midjourney"]
  } } }
});
const customGeminiMidjourneyApp = stateModule.getThirdPartyApp();
assert.equal(customGeminiMidjourneyApp.inputs.find((input) => input.key === "mainImage").type, "image");
assert.equal(customGeminiMidjourneyApp.inputs.find((input) => input.key === "speed").default, "relax");
assert.equal(customGeminiMidjourneyApp.inputs.find((input) => input.key === "imageUrls").group, "mj-references");

stateModule.state.thirdPartySettings = stateModule.normalizeThirdPartySettings({
  provider: "gemini",
  gemini: { channelId: "custom", channels: { custom: {
    apiUrl: "https://newapi.example.com", apiFormat: "auto", selectedModel: "midjourney", imageModels: ["midjourney"]
  } } }
});
const customOpenAiMidjourneyApp = stateModule.getThirdPartyApp();
assert.equal(customOpenAiMidjourneyApp.newApiMidjourney, true);
assert.ok(!customOpenAiMidjourneyApp.inputs.some(input => input.key === "depthImage"));
assert.equal(customOpenAiMidjourneyApp.inputs.find(input => input.key === "imageUrls").type, "image");
assert.ok(customOpenAiMidjourneyApp.inputs.some(input => input.key === "imageUrlLinks"));

stateModule.state.thirdPartySettings = stateModule.normalizeThirdPartySettings({
  provider: "gemini",
  gemini: { channelId: "maiguang", channels: { maiguang: { selectedModel: "SM-Midjourney v8.2-2K" } } }
});
const maiguangMj2kApp = stateModule.getThirdPartyApp();
assert.deepEqual(maiguangMj2kApp.inputs.map((input) => input.key), [
  "mainImage",
  "prompt",
  "model",
  "aspectRatio",
  "quality",
  "hd"
]);
assert.equal(maiguangMj2kApp.inputs.find((input) => input.key === "quality").default, "1");
assert.equal(maiguangMj2kApp.inputs.find((input) => input.key === "hd").default, "true");
assert.equal(stateModule.getThirdPartyApp({ model: "SM-Midjourney v8.2" }).inputs.find((input) => input.key === "hd").default, "false");
const maiguangV9App = stateModule.getThirdPartyApp({ model: "midjourney V9" });
assert.match(maiguangV9App.inputs.find(input => input.key === "mainImage").warning, /6 小时|6 hours/);
assert.deepEqual(maiguangV9App.inputs.filter(input => input.type === "image").map(input => input.key),
  ["mainImage", "referenceImage2", "referenceImage3", "referenceImage4"]);
assert.equal(maiguangV9App.inputs.find(input => input.key === "mainImageRole").default, "content");
assert.equal(maiguangV9App.inputs.find(input => input.key === "speed").default, "relax");
assert.ok(getGeminiChannelModelDefaults("maiguang").imageModels.includes("midjourney V9"));
const maiguangTlApp = stateModule.getThirdPartyApp({ model: "TL-Mjdjourney-凯多" });
assert.deepEqual(maiguangTlApp.inputs.filter(input => input.type === "image").map(input => input.key),
  ["mainImage", "referenceImage2", "referenceImage3", "referenceImage4"]);

// Momo with custom apiUrl in descriptor
const momoCustomState = stateModule.normalizeThirdPartySettings({
  enabled: true,
  provider: "gemini",
  gemini: {
    channelId: "momo",
    channels: { momo: { apiUrl: "https://api2.momoapi.icu", apiKey: "momo-key", selectedModel: "img" } }
  }
});
assert.equal(stateModule.getThirdPartyProviderDescriptor(momoCustomState).apiUrl, "https://api2.momoapi.icu");

// Old momo without apiUrl defaults in descriptor
const momoOldState = stateModule.normalizeThirdPartySettings({
  enabled: true,
  provider: "gemini",
  gemini: {
    channelId: "momo",
    channels: { momo: { apiKey: "old-momo" } }
  }
});
assert.equal(stateModule.getThirdPartyProviderDescriptor(momoOldState).apiUrl, MOMO_DEFAULT_API_URL);

const legacyThirdParty = stateModule.normalizeThirdPartySettings({ enabled: true, grs: { apiKey: "legacy-grs-key" } });
assert.equal(legacyThirdParty.provider, "grs");
assert.equal(legacyThirdParty.grs.apiKey, "legacy-grs-key");

const maiguangProviderState = stateModule.normalizeThirdPartySettings({
  provider: "gemini",
  gemini: {
    channelId: "maiguang",
    channels: { maiguang: { apiKey: "mg-key", selectedModel: "gpt-image-2.6" } }
  }
});
assert.equal(stateModule.getThirdPartyProviderDescriptor(maiguangProviderState).label, "麦光 Maiguang");
assert.equal(stateModule.getThirdPartyProviderDescriptor(maiguangProviderState).apiUrl, "https://maiguang.top");

assert.equal(stateModule.MOMO_DEFAULT_API_URL, MOMO_DEFAULT_API_URL);
assert.equal(stateModule.MOMO_SERVICE_ENDPOINTS.length, 3);
assert.equal(stateModule.normalizeMomoEndpoint("https://api1.momoapi.icu"), "https://api1.momoapi.icu");
assert.equal(stateModule.normalizeMomoEndpoint("bad-url"), MOMO_DEFAULT_API_URL);

// Maiguang 4K / 2K / 1K OpenAI-compatible protocol (gpt-request-standard.md)
{
  assert.equal(isMaiguangChannel("maiguang", ""), true);
  assert.equal(isMaiguangChannel("custom", "https://maiguang.top/v1"), true);
  assert.equal(getOpenAiImageSizeTier("4K", { channelId: "maiguang" }), "4k");
  assert.equal(getOpenAiImageSizeTier("2K", { channelId: "maiguang" }), "2k");
  assert.equal(getOpenAiImageSizeTier("1K", { channelId: "maiguang" }), "1k");
  assert.equal(getOpenAiImageSizeTier("4K", { channelId: "openai" }), "");
  assert.equal(getOpenAiImageSize("1:1", "gpt-image-2.6", { channelId: "maiguang", resolution: "4K" }), "4096x4096");
  assert.equal(getOpenAiImageSize("16:9", "gpt-image-2.6", { channelId: "maiguang", resolution: "4K" }), "4096x2304");
  assert.equal(getOpenAiImageSize("3:4", "原生-gpt-image-2.6", { channelId: "maiguang", resolution: "4K" }), "3072x4096");
  assert.equal(getOpenAiImageSize("1:1", "gpt-image-2.6", { channelId: "maiguang", resolution: "2K" }), "2048x2048");
  assert.equal(getOpenAiImageSize("1:1", "gpt-image-1", { channelId: "openai", resolution: "4K" }), "1024x1024");

  const mg4kGen = buildOpenAiImageGenerateRequest({
    apiUrl: "https://maiguang.top",
    apiKey: "mg-key",
    channelId: "maiguang",
    model: "gpt-image-2.6",
    prompt: "4k studio portrait",
    aspectRatio: "16:9",
    resolution: "4K"
  });
  assert.equal(mg4kGen.body.size, "4096x2304");
  assert.equal(mg4kGen.body.size_tier, "4k");
  assert.equal(mg4kGen.body.aspect_ratio, "16:9");
  assert.equal(mg4kGen.body.response_format, "url");

  const mg4kAutoGen = buildOpenAiImageGenerateRequest({
    apiUrl: "https://maiguang.top",
    apiKey: "mg-key",
    channelId: "maiguang",
    model: "原生-gpt-image-2.6",
    prompt: "4k auto ratio",
    aspectRatio: "auto",
    resolution: "4K"
  });
  assert.equal(mg4kAutoGen.body.size, undefined);
  assert.equal(mg4kAutoGen.body.aspect_ratio, undefined);
  assert.equal(mg4kAutoGen.body.size_tier, "4k");
  assert.equal(mg4kAutoGen.body.response_format, "url");

  const openAiOfficialGen = buildOpenAiImageGenerateRequest({
    apiUrl: "https://api.openai.com",
    apiKey: "sk-openai",
    channelId: "openai",
    model: "gpt-image-1",
    prompt: "official",
    aspectRatio: "16:9",
    resolution: "4K"
  });
  assert.equal(openAiOfficialGen.body.size, "1536x1024");
  assert.equal(openAiOfficialGen.body.quality, "high");
  assert.equal(openAiOfficialGen.body.size_tier, undefined);
  assert.equal(openAiOfficialGen.body.aspect_ratio, undefined);
  assert.equal(openAiOfficialGen.body.response_format, undefined);

  const parsedMultiContainer = parseOpenAiImageResponse({
    output: {
      images: [
        { image_url: "https://cdn.example.com/o1.png" },
        { base64: "b3V0Mg==" }
      ]
    }
  });
  assert.equal(parsedMultiContainer.images.length, 2);
  assert.equal(parsedMultiContainer.images[0].url, "https://cdn.example.com/o1.png");
  assert.equal(parsedMultiContainer.images[1].data, "b3V0Mg==");

  // Maiguang 4K multi-image edit uses image[], source.png, reference.png, size_tier=4k, aspect_ratio, response_format=url
  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, options = {}) => {
      assert.equal(String(url), "https://maiguang.top/v1/images/edits");
      assert.ok(options.body instanceof FormData);
      assert.equal(options.body.get("model"), "原生-gpt-image-2.6");
      assert.equal(options.body.get("size"), "3072x4096");
      assert.equal(options.body.get("size_tier"), "4k");
      assert.equal(options.body.get("aspect_ratio"), "3:4");
      assert.equal(options.body.get("response_format"), "url");
      const files = options.body.getAll("image[]");
      assert.equal(files.length, 2);
      assert.equal(files[0].name, "source.png");
      assert.equal(files[1].name, "reference.png");
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        text: async () => JSON.stringify({ data: [{ b64_json: "b3V0MQ==" }, { b64_json: "b3V0Mg==" }] })
      };
    };
    const mg4kEditSub = await submitThirdPartyGeminiTask([{
      config: { apiUrl: "https://maiguang.top", apiKey: "mg-key", channelId: "maiguang", selectedModel: "原生-gpt-image-2.6" },
      inputs: {
        model: "原生-gpt-image-2.6",
        prompt: "4k retouch",
        mainImage: { mimeType: "image/png", base64: "aW5wdXQ=" },
        referenceImage: { mimeType: "image/png", base64: "aW5wdXQy" },
        aspectRatio: "3:4",
        resolution: "4K"
      },
      timeoutMs: 1000
    }]);
    const mg4kEditRes = await pollThirdPartyGeminiTask([{ taskId: mg4kEditSub.taskId, timeoutMs: 2000, settings: { pollInterval: 0.01 } }]);
    assert.equal(mg4kEditRes.status, "SUCCEEDED");
    assert.equal(mg4kEditRes.outputs.length, 2);

    // Banana3 multi-image Gemini native response: filters thought=true intermediate images and delivers all final images
    const parsedBanana3 = parseGeminiImageResponse({
      candidates: [
        {
          content: {
            parts: [
              { thought: true, inlineData: { mimeType: "image/png", data: "dGhvdWdodA==" } },
              { inlineData: { mimeType: "image/png", data: "aW1nMQ==" } },
              { inlineData: { mimeType: "image/png", data: "aW1nMg==" } },
              { inlineData: { mimeType: "image/jpeg", data: "aW1nMw==" } }
            ]
          }
        }
      ]
    });
    assert.equal(parsedBanana3.images.length, 3);
    assert.deepEqual(parsedBanana3.images.map((item) => item.data), ["aW1nMQ==", "aW1nMg==", "aW1nMw=="]);

    globalThis.fetch = async (url, options = {}) => {
      assert.match(String(url), /\/v1beta\/models\/banana3:generateContent$/);
      const body = JSON.parse(options.body);
      assert.equal(body.generationConfig.imageConfig.imageSize, "4K");
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        text: async () => JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, inlineData: { mimeType: "image/png", data: "dGhvdWdodA==" } },
                  { inlineData: { mimeType: "image/png", data: "aW1nMQ==" } },
                  { inlineData: { mimeType: "image/png", data: "aW1nMg==" } },
                  { inlineData: { mimeType: "image/png", data: "aW1nMw==" } }
                ]
              }
            }
          ]
        })
      };
    };
    const banana3Sub = await submitThirdPartyGeminiTask([{
      config: { apiUrl: "https://maiguang.top", apiKey: "mg-key", channelId: "maiguang", selectedModel: "banana3" },
      inputs: { model: "banana3", prompt: "generate 3 variations", aspectRatio: "1:1", resolution: "4K" },
      timeoutMs: 1000
    }]);
    const banana3Res = await pollThirdPartyGeminiTask([{ taskId: banana3Sub.taskId, timeoutMs: 2000, settings: { pollInterval: 0.01 } }]);
    assert.equal(banana3Res.status, "SUCCEEDED");
    assert.equal(banana3Res.outputs.length, 3);
    assert.equal(banana3Res.outputs[0].dataUrl, "data:image/png;base64,aW1nMQ==");
    assert.equal(banana3Res.outputs[1].dataUrl, "data:image/png;base64,aW1nMg==");
    assert.equal(banana3Res.outputs[2].dataUrl, "data:image/png;base64,aW1nMw==");

    // Banana 3 comprehensive cross-channel adaptation (Maiguang / Momo / Aji / Custom):
    // 1. Model detection across dynamic pulled names
    assert.equal(isBanana3Model("gemini-nano-banana-3"), true);
    assert.equal(isBanana3Model("nano-banana3"), true);
    assert.equal(isBanana3Model("H原生-nano-banana-3"), true);
    assert.equal(isBanana3Model("[c]gemini-nano-banana-3"), true);
    assert.equal(isBanana3Model("[yu]nano-banana-3-preview"), true);
    assert.equal(isBanana3Model("AJbanana3"), true);
    assert.equal(isBanana3Model("AJbanana3-4k"), true);
    assert.equal(isMaiguangLayeredBanana3Model("KZ-gemini-nano-banana-3", "maiguang", "https://maiguang.top"), true);
    assert.equal(isMaiguangLayeredBanana3Model("KZ-gemini-nano-banana-3", "momo", "https://api.momoapi.icu"), false);
    assert.equal(isBanana3Model("nano-banana-2"), false);
    assert.equal(isBanana3Model("H原生-nano-banana-2.1"), false);
    assert.equal(isBanana3Model("gemini-3-pro-image-preview"), false);
    assert.equal(isBanana3Model("gemini-3.1-flash-image-preview"), false);

    // 2. Only KZ Banana 3 uses the Maiguang Images API.
    assert.equal(isOpenAiImageProtocolModel("KZ-gemini-nano-banana-3", "maiguang"), true);
    assert.ok(getGeminiChannelModelDefaults("maiguang").imageModels.includes("H原生-nano-banana-3"));
    assert.ok(getGeminiChannelModelDefaults("maiguang").imageModels.includes("KZ-gemini-nano-banana-3"));
    assert.ok(getGeminiChannelModelDefaults("maiguang").imageModels.includes("nano-banana3"));
    assert.equal(isOpenAiImageProtocolModel("H原生-nano-banana-3", "maiguang", "https://maiguang.top"), false);
    assert.equal(isOpenAiImageProtocolModel("nano-banana3", "maiguang", "https://maiguang.top"), false);
    assert.equal(isOpenAiImageProtocolModel("[c]gemini-nano-banana-3", "momo", "https://api.momoapi.icu"), false);
    assert.equal(isOpenAiImageProtocolModel("gemini-nano-banana-3", "custom", "https://relay.example.com/v1"), false);

    // 3. Capabilities: 8K resolution + background ("auto", "opaque", "transparent") + extended aspect ratios
    const b3Caps = getGeminiImageModelCapabilities("H原生-nano-banana-3", "maiguang", "https://maiguang.top");
    assert.equal(b3Caps.isBanana3, true);
    assert.deepEqual(b3Caps.resolutions, ["1K", "2K", "4K", "8K"]);
    assert.equal(b3Caps.supportsBackground, true);
    assert.deepEqual(b3Caps.backgrounds, ["auto", "opaque", "transparent"]);
    assert.equal(b3Caps.defaultBackground, "auto");
    assert.ok(b3Caps.aspectRatios.includes("1:8"));
    assert.ok(b3Caps.aspectRatios.includes("8:1"));

    const layeredB3Caps = getGeminiImageModelCapabilities("KZ-gemini-nano-banana-3", "maiguang", "https://maiguang.top");
    assert.equal(layeredB3Caps.supportsLayering, true);
    assert.equal(layeredB3Caps.defaultLayerMaxCount, 4);
    const layeredB3Request = buildMaiguangLayeredBanana3Request({
      apiUrl: "https://maiguang.top/v1",
      apiKey: "mg-key",
      model: "KZ-gemini-nano-banana-3",
      prompt: "split the poster into layers",
      aspectRatio: "3:4",
      resolution: "2K",
      images: ["data:image/png;base64,bWFpbg==", "data:image/jpeg;base64,cmVm"],
      layer: true,
      layerMaxCount: "5",
      background: "transparent"
    });
    assert.equal(layeredB3Request.url, "https://maiguang.top/v1/images/generations");
    assert.deepEqual(layeredB3Request.body, {
      model: "KZ-gemini-nano-banana-3",
      prompt: "split the poster into layers",
      size: "3:4",
      resolution: "2k",
      n: 1,
      response_format: "url",
      images: ["data:image/png;base64,bWFpbg==", "data:image/jpeg;base64,cmVm"],
      layer: true,
      layer_max_count: 5
    });
    assert.equal("background" in layeredB3Request.body, false);
    assert.equal("output_format" in layeredB3Request.body, false);

    const nonB3Caps = getGeminiImageModelCapabilities("gemini-3-pro-image-preview", "momo", "https://api.momoapi.icu");
    assert.equal(nonB3Caps.isBanana3, false);
    assert.deepEqual(nonB3Caps.resolutions, ["1K", "2K", "4K"]);
    assert.equal(nonB3Caps.supportsBackground, false);

    // 4. Endpoint normalization strips /v1 and /v1beta and URL-encodes Chinese model names
    const cnB3Req = buildGeminiGenerateRequest({
      apiUrl: "https://maiguang.top/v1",
      apiKey: "mg-key",
      model: "H原生-nano-banana-3",
      prompt: "studio product shot",
      aspectRatio: "auto",
      resolution: "8K",
      background: "transparent"
    });
    assert.equal(cnB3Req.url, "https://maiguang.top/v1beta/models/H%E5%8E%9F%E7%94%9F-nano-banana-3:generateContent");
    assert.equal(cnB3Req.options.headers.Authorization, "Bearer mg-key");
    assert.equal(cnB3Req.options.headers["x-goog-api-key"], "mg-key");
    assert.deepEqual(cnB3Req.body.generationConfig.imageConfig, {
      aspectRatio: "1:1",
      imageSize: "8K",
      background: "TRANSPARENT"
    });
    assert.equal(cnB3Req.body.generationConfig.responseFormat, undefined);

    // Default "auto" background must be OMITTED from imageConfig (prevents HTTP 400 invalid background on Momo/Maiguang)
    const cnB3AutoBgReq = buildGeminiGenerateRequest({
      apiUrl: "https://maiguang.top",
      apiKey: "mg-key",
      model: "H原生-nano-banana-3",
      prompt: "studio product shot",
      aspectRatio: "auto",
      resolution: "4K",
      background: "auto"
    });
    assert.deepEqual(cnB3AutoBgReq.body.generationConfig.imageConfig, {
      aspectRatio: "1:1",
      imageSize: "4K"
    });
    assert.equal("background" in cnB3AutoBgReq.body.generationConfig.imageConfig, false);

    // 5. Auto aspect ratio fallback matches closest standard ratio by log distance
    assert.equal(matchClosestStandardAspectRatio(1920, 1080), "16:9");
    assert.equal(matchClosestStandardAspectRatio(1080, 1920), "9:16");
    assert.equal(matchClosestStandardAspectRatio(1200, 1600), "3:4");
    assert.equal(matchClosestStandardAspectRatio(2560, 1080), "21:9");
    assert.equal(resolveBanana3AspectRatio("auto", { width: 1200, height: 1600 }), "3:4");
    assert.equal(resolveBanana3AspectRatio("auto", null), "1:1");
    assert.equal(resolveBanana3AspectRatio("16:9", { width: 1200, height: 1600 }), "16:9");
    assert.equal(normalizeGeminiBackground("OPAQUE"), "opaque");
    assert.equal(normalizeGeminiBackground("invalid"), "auto");

    // Non-Banana3 model ignores 8K and never sends background
    const legacyModelReq = buildGeminiGenerateRequest({
      apiUrl: "https://api.momoapi.icu",
      apiKey: "momo-key",
      model: "[c]gemini-3-pro-image-preview",
      prompt: "portrait",
      aspectRatio: "auto",
      resolution: "8K",
      background: "transparent"
    });
    assert.equal(legacyModelReq.body.generationConfig.imageConfig, undefined);

    // Settings normalization preserves 8K on Banana 3 models
    const b3Settings = normalizeGeminiSettings({
      channelId: "momo",
      channels: {
        momo: {
          apiKey: "momo-key",
          selectedModel: "[c]gemini-nano-banana-3",
          imageModels: ["[c]gemini-nano-banana-3"],
          aspectRatio: "1:8",
          resolution: "8K"
        }
      }
    });
    assert.equal(b3Settings.resolution, "8K");
    assert.equal(b3Settings.aspectRatio, "1:8");

    // 6. End-to-end submitThirdPartyGeminiTask with PNG header auto-aspect-ratio detection + 8K + background
    const png16x9 = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x07, 0x80, // width = 1920
      0x00, 0x00, 0x04, 0x38, // height = 1080
      0x08, 0x02, 0x00, 0x00, 0x00
    ]);
    const png16x9Base64 = Buffer.from(png16x9).toString("base64");
    globalThis.fetch = async (url, options = {}) => {
      assert.equal(String(url), "https://api.momoapi.icu/v1beta/models/%5Bc%5Dgemini-nano-banana-3:generateContent");
      const body = JSON.parse(options.body);
      assert.deepEqual(body.generationConfig.imageConfig, {
        aspectRatio: "16:9",
        imageSize: "8K",
        background: "OPAQUE"
      });
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        text: async () => JSON.stringify({
          candidates: [{ content: { parts: [{ inline_data: { mime_type: "image/png", data: "OGs=" } }] } }]
        })
      };
    };
    const momoB3Sub = await submitThirdPartyGeminiTask([{
      config: { apiUrl: "https://api.momoapi.icu", apiKey: "momo-key", channelId: "momo", selectedModel: "[c]gemini-nano-banana-3" },
      inputs: {
        model: "[c]gemini-nano-banana-3",
        prompt: "upscale to 8K",
        mainImage: { mimeType: "image/png", base64: png16x9Base64 },
        aspectRatio: "auto",
        resolution: "8K",
        background: "opaque"
      },
      timeoutMs: 1000
    }]);
    const momoB3Res = await pollThirdPartyGeminiTask([{ taskId: momoB3Sub.taskId, timeoutMs: 2000, settings: { pollInterval: 0.01 } }]);
    assert.equal(momoB3Res.status, "SUCCEEDED");
    assert.equal(momoB3Res.dataUrl, "data:image/png;base64,OGs=");

    // 7. WebView getThirdPartyApp dynamically exposes background selector & 8K only for Banana 3
    stateModule.state.thirdPartySettings = stateModule.normalizeThirdPartySettings({
      provider: "gemini",
      gemini: {
        channelId: "maiguang",
        channels: { maiguang: { selectedModel: "H原生-nano-banana-3", imageModels: ["H原生-nano-banana-3", "AS原生-gemini-3-pro-image-preview"] } }
      }
    });
    const b3App = stateModule.getThirdPartyApp();
    assert.deepEqual(b3App.inputs.find((i) => i.key === "resolution").options, ["1K", "2K", "4K", "8K"]);
    const bgInput = b3App.inputs.find((i) => i.key === "background");
    assert.ok(bgInput, "Banana 3 exposes background selector");
    assert.equal(bgInput.default, "auto");
    assert.deepEqual(bgInput.options.map((o) => o.value), GEMINI_BACKGROUND_OPTIONS);
    assert.deepEqual(GEMINI_BANANA3_RESOLUTIONS, ["1K", "2K", "4K", "8K"]);

    const nonB3App = stateModule.getThirdPartyApp({ model: "AS原生-gemini-3-pro-image-preview" });
    assert.deepEqual(nonB3App.inputs.find((i) => i.key === "resolution").options, ["1K", "2K", "4K"]);
    assert.equal(nonB3App.inputs.find((i) => i.key === "background"), undefined);

    // 8. Google Gemini Official & Custom Pure Gemini Native protocol tests
    // Headers: ONLY x-goog-api-key (NEVER Authorization: Bearer)
    const googleModelsReq = buildGeminiModelsRequest({
      channelId: "google",
      apiUrl: "https://generativelanguage.googleapis.com",
      apiKey: "AIza-test-key"
    });
    assert.equal(googleModelsReq.url, "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200");
    assert.equal(googleModelsReq.options.headers["x-goog-api-key"], "AIza-test-key");
    assert.equal(googleModelsReq.options.headers.Authorization, undefined);

    const customPureGeminiGenReq = buildGeminiGenerateRequest({
      channelId: "custom",
      apiFormat: "gemini",
      apiUrl: "https://gemini-proxy.example.workers.dev/v1beta",
      apiKey: "AIza-proxy-key",
      model: "gemini-nano-banana-3",
      prompt: "glass icon",
      aspectRatio: "auto",
      resolution: "8K",
      background: "transparent"
    });
    assert.equal(customPureGeminiGenReq.url, "https://gemini-proxy.example.workers.dev/v1beta/models/gemini-nano-banana-3:generateContent");
    assert.equal(customPureGeminiGenReq.options.headers["x-goog-api-key"], "AIza-proxy-key");
    assert.equal(customPureGeminiGenReq.options.headers.Authorization, undefined);
    assert.deepEqual(customPureGeminiGenReq.body.generationConfig.imageConfig, {
      aspectRatio: "1:1",
      imageSize: "8K",
      background: "TRANSPARENT"
    });
    assert.equal(isOpenAiImageProtocolModel("custom-model-name", "custom", "https://gemini-proxy.example.workers.dev", "gemini"), false);

    // Settings normalize preserves custom apiFormat="gemini" and google apiFormat="gemini"
    const customPureSettings = normalizeGeminiSettings({
      channelId: "custom",
      channels: {
        custom: {
          apiUrl: "https://gemini-proxy.example.workers.dev",
          apiKey: "AIza-proxy-key",
          apiFormat: "gemini",
          selectedModel: "gemini-nano-banana-3",
          imageModels: ["gemini-nano-banana-3"],
          resolution: "8K"
        }
      }
    });
    assert.equal(customPureSettings.apiFormat, "gemini");
    assert.equal(customPureSettings.resolution, "8K");

    // End-to-end Google Official: listModels (with nextPageToken), submitTask, optimizePrompt, checkEndpoint, accountStatus
    let googleListPages = 0;
    globalThis.fetch = async (url, options = {}) => {
      const reqUrl = String(url);
      assert.equal(options.headers.Authorization, undefined, "pure Gemini must never send Authorization header");
      assert.equal(options.headers["x-goog-api-key"], "AIza-official");
      if (reqUrl.startsWith("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200")) {
        if (reqUrl.includes("pageToken=page-2")) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => "" },
            text: async () => JSON.stringify({
              models: [
                { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] },
                { name: "models/veo-2.0-generate-001", supportedGenerationMethods: ["predictLongRunning"] }
              ]
            })
          };
        }
        googleListPages += 1;
        return {
          ok: true,
          status: 200,
          headers: { get: () => "" },
          text: async () => JSON.stringify({
            models: [
              { name: "models/gemini-nano-banana-3", supportedGenerationMethods: ["generateContent"] },
              { name: "models/imagen-4.0-generate-001", supportedGenerationMethods: ["predict"] }
            ],
            nextPageToken: "page-2"
          })
        };
      }
      if (reqUrl === "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent") {
        const body = JSON.parse(options.body);
        assert.deepEqual(body.generationConfig.responseModalities, ["TEXT"]);
        assert.ok(body.systemInstruction.parts[0].text.includes("提示词优化"));
        return {
          ok: true,
          status: 200,
          headers: { get: () => "" },
          text: async () => JSON.stringify({
            candidates: [{ content: { parts: [{ text: "cinematic optimized prompt" }] } }]
          })
        };
      }
      if (reqUrl === "https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent") {
        const body = JSON.parse(options.body);
        assert.deepEqual(body.generationConfig.imageConfig, {
          aspectRatio: "1:1",
          imageSize: "8K",
          background: "TRANSPARENT"
        });
        return {
          ok: true,
          status: 200,
          headers: { get: () => "" },
          text: async () => JSON.stringify({
            candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "Z29vZ2xl" } }] } }]
          })
        };
      }
      throw new Error(`Unexpected Google URL: ${reqUrl}`);
    };
    const googleListed = await listThirdPartyGeminiModels([{
      config: { channelId: "google", apiUrl: "https://generativelanguage.googleapis.com", apiKey: "AIza-official" }
    }]);
    assert.equal(googleListPages, 1, "the second page is requested once");
    assert.equal(googleListed.source, "gemini");
    assert.deepEqual(googleListed.endpoints, { openai: false, gemini: true, pricing: false });
    assert.deepEqual(googleListed.imageModels, ["gemini-nano-banana-3"]);
    assert.deepEqual(googleListed.chatModels, ["gemini-2.5-flash"]);

    const googleOpt = await runThirdPartyGeminiPromptOptimize([{
      config: { channelId: "google", apiUrl: "https://generativelanguage.googleapis.com", apiKey: "AIza-official", chatModel: "gemini-2.5-flash" },
      prompt: "a cat"
    }]);
    assert.equal(googleOpt.text, "cinematic optimized prompt");

    const googleSub = await submitThirdPartyGeminiTask([{
      config: { channelId: "google", apiUrl: "https://generativelanguage.googleapis.com", apiKey: "AIza-official", selectedModel: "gemini-nano-banana-3" },
      inputs: { model: "gemini-nano-banana-3", prompt: "sticker", aspectRatio: "auto", resolution: "8K", background: "transparent" },
      timeoutMs: 1000
    }]);
    const googlePolled = await pollThirdPartyGeminiTask([{ taskId: googleSub.taskId, timeoutMs: 2000, settings: { pollInterval: 0.01 } }]);
    assert.equal(googlePolled.status, "SUCCEEDED");
    assert.equal(googlePolled.dataUrl, "data:image/png;base64,Z29vZ2xl");

    await assert.rejects(
      () => fetchThirdPartyGeminiAccountStatus([{
        config: { channelId: "google", apiUrl: "https://generativelanguage.googleapis.com", apiKey: "AIza-official" }
      }]),
      /Gemini 官方 API Key 不提供余额查询接口/
    );

    const googleCheck = await checkThirdPartyGeminiEndpoint([{
      channelId: "google",
      apiUrl: "https://generativelanguage.googleapis.com",
      apiKey: "AIza-official"
    }]);
    assert.equal(googleCheck.ok, true);
    assert.match(googleCheck.message, /Gemini 官方接口可访问/);

    // 9. Explicit background defaults to UPPERCASE ("TRANSPARENT"), falls back to lowercase if relay rejects uppercase,
    // and Momo channel attaches responseFormat.image.mimeType = "IMAGE_PNG" for transparent PNG.
    const seenBgValues = [];
    globalThis.fetch = async (url, options = {}) => {
      const body = JSON.parse(options.body);
      const bg = body.generationConfig.imageConfig.background;
      seenBgValues.push(bg);
      assert.deepEqual(body.generationConfig.responseFormat, { image: { mimeType: "IMAGE_PNG" } });
      if (bg === "TRANSPARENT") {
        return {
          ok: false,
          status: 400,
          headers: { get: () => "" },
          text: async () => JSON.stringify({ error: { message: "invalid background" } })
        };
      }
      assert.equal(bg, "transparent");
      return {
        ok: true,
        status: 200,
        headers: { get: () => "" },
        text: async () => JSON.stringify({
          candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "dHJhbnM=" } }] } }]
        })
      };
    };
    const bgRetrySub = await submitThirdPartyGeminiTask([{
      config: { apiUrl: "https://api.momoapi.icu", apiKey: "momo-key", channelId: "momo", selectedModel: "[Mo]nano-banana3" },
      inputs: { model: "[Mo]nano-banana3", prompt: "cutout icon", aspectRatio: "1:1", resolution: "2K", background: "transparent" },
      timeoutMs: 1000
    }]);
    const bgRetryRes = await pollThirdPartyGeminiTask([{ taskId: bgRetrySub.taskId, timeoutMs: 2000, settings: { pollInterval: 0.01 } }]);
    assert.equal(bgRetryRes.status, "SUCCEEDED");
    assert.deepEqual(seenBgValues, ["TRANSPARENT", "transparent"]);

    // 10. When relay rejects BOTH uppercase & lowercase background, surface clear guidance
    globalThis.fetch = async () => ({
      ok: false,
      status: 400,
      headers: { get: () => "" },
      text: async () => JSON.stringify({ error: { message: "invalid background" } })
    });
    const bgUnsupSub = await submitThirdPartyGeminiTask([{
      config: { apiUrl: "https://api.momoapi.icu", apiKey: "momo-key", channelId: "momo", selectedModel: "[Mo]nano-banana3" },
      inputs: { model: "[Mo]nano-banana3", prompt: "cutout icon", aspectRatio: "1:1", resolution: "2K", background: "opaque" },
      timeoutMs: 1000
    }]);
    const bgUnsupRes = await pollThirdPartyGeminiTask([{ taskId: bgUnsupSub.taskId, timeoutMs: 2000, settings: { pollInterval: 0.01 } }]);
    assert.equal(bgUnsupRes.status, "FAILED");
    assert.match(bgUnsupRes.message, /暂不支持 background="opaque"/);

    // 11. When 8K hits HTTP 400 (with auto background omitted), surface clear 8K/4K diagnostic hint
    globalThis.fetch = async (url, options = {}) => {
      const body = JSON.parse(options.body);
      assert.equal("background" in body.generationConfig.imageConfig, false, "auto background must not be sent");
      assert.equal(body.generationConfig.imageConfig.imageSize, "8K");
      return {
        ok: false,
        status: 400,
        headers: { get: () => "" },
        text: async () => JSON.stringify({ error: { message: "upstream returned an error; generation outcome is unknown" } })
      };
    };
    const mg8kErrSub = await submitThirdPartyGeminiTask([{
      config: { apiUrl: "https://maiguang.top", apiKey: "mg-key", channelId: "maiguang", selectedModel: "H原生-nano-banana-3" },
      inputs: { model: "H原生-nano-banana-3", prompt: "high res test", aspectRatio: "auto", resolution: "8K", background: "auto" },
      timeoutMs: 1000
    }]);
    const mg8kErrRes = await pollThirdPartyGeminiTask([{ taskId: mg8kErrSub.taskId, timeoutMs: 2000, settings: { pollInterval: 0.01 } }]);
    assert.equal(mg8kErrRes.status, "FAILED");
    assert.match(mg8kErrRes.message, /upstream returned an error/);
    assert.match(mg8kErrRes.message, /建议改选 4K/);

    // 12. Concurrent 4-image pre-download in deliverOpenAiImageResult preserves exact order and does not retry single failures
    {
      const urls = [
        "https://cdn.example.com/batch-1.png",
        "https://cdn.example.com/batch-2.png",
        "https://cdn.example.com/batch-3.png",
        "https://cdn.example.com/batch-4.png"
      ];
      const gates = urls.map(() => Promise.withResolvers());
      const started = [];
      let allStartedResolve;
      const allStarted = new Promise((resolve) => { allStartedResolve = resolve; });
      globalThis.fetch = async (url) => {
        const requestUrl = String(url);
        if (requestUrl === "https://maiguang.top/v1/images/generations") {
          return {
            ok: true,
            status: 200,
            headers: { get: () => "" },
            text: async () => JSON.stringify({ data: urls.map((u) => ({ url: u })) })
          };
        }
        const idx = urls.indexOf(requestUrl);
        assert.ok(idx >= 0, `Unexpected URL: ${requestUrl}`);
        started.push(idx);
        if (started.length === 4) allStartedResolve();
        await gates[idx].promise;
        return {
          ok: true,
          status: 200,
          headers: { get: (name) => (String(name).toLowerCase() === "content-type" ? "image/png" : "") },
          arrayBuffer: async () => resultPng.buffer.slice(0)
        };
      };
      const sub = await submitThirdPartyGeminiTask([{
        config: { apiUrl: "https://maiguang.top", apiKey: "mg-key", channelId: "maiguang", selectedModel: "SM-Midjourney v8.2" },
        inputs: { model: "SM-Midjourney v8.2", prompt: "four castles" },
        timeoutMs: 3000
      }]);
      // All 4 image GETs must start before ANY of them resolves (true concurrency).
      await Promise.race([
        allStarted,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`Expected 4 concurrent GETs, only started ${started.length}`)), 1000))
      ]);
      assert.equal(started.length, 4, "all 4 downloads must start concurrently");
      // Resolve out-of-order (#4 -> #2 -> #3 -> #1) and verify output order stays [1, 2, 3, 4].
      gates[3].resolve();
      gates[1].resolve();
      gates[2].resolve();
      gates[0].resolve();
      const res = await pollThirdPartyGeminiTask([{ taskId: sub.taskId, timeoutMs: 3000, settings: { pollInterval: 0.01 } }]);
      assert.equal(res.status, "SUCCEEDED");
      assert.equal(res.outputs.length, 4);
      assert.deepEqual(res.outputs.map((item) => item.index), [1, 2, 3, 4]);
      assert.deepEqual(res.outputs.map((item) => item.outputUrl), urls);
      assert.ok(res.outputs.every((item) => Boolean(item.filePath || item.dataUrl)));
    }

    // 13. Single-image 410 failure in 4-image pre-download does NOT independently retry and does NOT block siblings
    {
      const urls = [
        "https://cdn.example.com/partial-1.png",
        "https://cdn.example.com/partial-2.png",
        "https://cdn.example.com/partial-3.png",
        "https://cdn.example.com/partial-4.png"
      ];
      const hitCounts = new Map();
      globalThis.fetch = async (url) => {
        const requestUrl = String(url);
        if (requestUrl === "https://maiguang.top/v1/images/generations") {
          return {
            ok: true,
            status: 200,
            headers: { get: () => "" },
            text: async () => JSON.stringify({ data: urls.map((u) => ({ url: u })) })
          };
        }
        hitCounts.set(requestUrl, (hitCounts.get(requestUrl) || 0) + 1);
        if (requestUrl === urls[1]) {
          return { ok: false, status: 410, headers: { get: () => "" }, text: async () => "Gone" };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: (name) => (String(name).toLowerCase() === "content-type" ? "image/png" : "") },
          arrayBuffer: async () => resultPng.buffer.slice(0)
        };
      };
      const sub = await submitThirdPartyGeminiTask([{
        config: { apiUrl: "https://maiguang.top", apiKey: "mg-key", channelId: "maiguang", selectedModel: "SM-Midjourney v8.2" },
        inputs: { model: "SM-Midjourney v8.2", prompt: "four castles partial" },
        timeoutMs: 3000
      }]);
      const res = await pollThirdPartyGeminiTask([{ taskId: sub.taskId, timeoutMs: 3000, settings: { pollInterval: 0.01 } }]);
      assert.equal(res.status, "SUCCEEDED");
      assert.equal(res.outputs.length, 4);
      assert.equal(hitCounts.get(urls[1]), 1, "failed single image must not be independently retried");
      assert.equal(res.outputs[1].delivery, "url");
      assert.equal(res.outputs[1].outputUrl, urls[1]);
      assert.equal(res.outputs[1].filePath, "");
      assert.equal(res.outputs[1].dataUrl, "");
      for (const okIdx of [0, 2, 3]) {
        assert.equal(hitCounts.get(urls[okIdx]), 1);
        assert.ok(res.outputs[okIdx].filePath || res.outputs[okIdx].dataUrl);
      }
    }

    // 14. requireDownload: true (NewAPI Midjourney) aborts pending siblings and surfaces the true failure error
    {
      const urls = [
        "https://cdn.example.com/req-1.png",
        "https://cdn.example.com/req-2.png",
        "https://cdn.example.com/req-3.png",
        "https://cdn.example.com/req-4.png"
      ];
      let abortedSiblings = 0;
      let failedHits = 0;
      globalThis.fetch = async (url, options = {}) => {
        const requestUrl = String(url);
        if (requestUrl === "https://api.momoapi.icu/v1/images/generations") {
          return {
            ok: true,
            status: 200,
            headers: { get: () => "" },
            text: async () => JSON.stringify({
              status: "SUCCESS",
              results: urls.map((u) => ({ url: u }))
            })
          };
        }
        if (requestUrl === urls[1]) {
          failedHits += 1;
          return { ok: false, status: 410, headers: { get: () => "" }, text: async () => "Gone" };
        }
        return new Promise((resolve, reject) => {
          const onAbort = () => {
            abortedSiblings += 1;
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
          };
          if (options.signal?.aborted) return onAbort();
          options.signal?.addEventListener("abort", onAbort, { once: true });
        });
      };
      await assert.rejects(
        () => fetchThirdPartyGeminiTaskStatus([{
          taskId: "momo-mj-req-fail",
          config: { apiUrl: "https://api.momoapi.icu", apiKey: "mj-key", selectedModel: "midjourney", channelId: "momo" },
          timeoutMs: 3000
        }]),
        (err) => {
          assert.equal(err.status, 410, `expected root HTTP 410 error, got ${err.message}`);
          return true;
        }
      );
      assert.equal(failedHits, 1);
      assert.equal(abortedSiblings, 3, "requireDownload failure should abort the 3 pending sibling downloads");
    }

    // 15. Momo Midjourney proxy multi-URL fallback downloads all 4 URLs concurrently and preserves order
    {
      const urls = [
        "https://img-cdn.example.com/mj-multi-1.png",
        "https://img-cdn.example.com/mj-multi-2.png",
        "https://img-cdn.example.com/mj-multi-3.png",
        "https://img-cdn.example.com/mj-multi-4.png"
      ];
      const gates = urls.map(() => Promise.withResolvers());
      const started = [];
      let allStartedResolve;
      const allStarted = new Promise((resolve) => { allStartedResolve = resolve; });
      globalThis.fetch = async (url) => {
        const requestUrl = String(url);
        if (requestUrl.includes("/mj/task/mj-multi-4/fetch")) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => "" },
            text: async () => JSON.stringify({
              status: "SUCCESS",
              progress: "100%",
              imageUrls: urls
            })
          };
        }
        const idx = urls.indexOf(requestUrl);
        assert.ok(idx >= 0, `Unexpected Momo MJ URL: ${requestUrl}`);
        started.push(idx);
        if (started.length === 4) allStartedResolve();
        await gates[idx].promise;
        return {
          ok: true,
          status: 200,
          headers: { get: (name) => (String(name).toLowerCase() === "content-type" ? "image/png" : "") },
          arrayBuffer: async () => resultPng.buffer.slice(0)
        };
      };
      const statusPromise = fetchThirdPartyGeminiTaskStatus([{
        taskId: "mj-multi-4",
        config: { apiUrl: "https://relay.example.com", apiKey: "mj-key", channelId: "custom", selectedModel: "MJ Fast" },
        inputs: { model: "MJ Fast" },
        timeoutMs: 3000
      }]);
      await Promise.race([
        allStarted,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`Expected 4 concurrent Momo MJ GETs, got ${started.length}`)), 1000))
      ]);
      assert.equal(started.length, 4);
      gates[2].resolve();
      gates[0].resolve();
      gates[3].resolve();
      gates[1].resolve();
      const res = await statusPromise;
      assert.equal(res.status, "SUCCESS");
      assert.equal(res.outputs.length, 4);
      assert.deepEqual(res.outputs.map((item) => item.index), [1, 2, 3, 4]);
      assert.deepEqual(res.outputs.map((item) => item.outputUrl), urls);
      assert.ok(res.outputs.every((item) => Boolean(item.filePath || item.dataUrl)));
    }
  } finally {
    globalThis.fetch = prevFetch;
  }
}

console.log("Gemini channel, migration, request, response, failure contract, and Momo endpoint checks passed.");
