import assert from "node:assert/strict";
import { getThirdPartyGenerationTimeoutMs } from "../src/shared/third-party-timeout.js";

import {
  GRS_CHAT_MODEL_IDS,
  GRS_IMAGE_MODEL_IDS,
  getGrsApiUrl,
  getGrsImageModelCapabilities,
  normalizeGrsRegion
} from "../src/shared/grs-config.js";
import {
  buildThirdPartyGrsImageRequest,
  fetchThirdPartyGrsAccountStatus,
  listThirdPartyGrsModels
} from "../src/host/third-party-grs.js";

assert.equal(normalizeGrsRegion("cn"), "cn");
assert.equal(normalizeGrsRegion("global"), "global");
assert.equal(normalizeGrsRegion("", "https://grsai.dakka.com.cn/v1/draw/nano-banana"), "cn");
assert.equal(normalizeGrsRegion("", "https://grsaiapi.com/v1/draw/nano-banana"), "global");
assert.equal(getGrsApiUrl("cn"), "https://grsai.dakka.com.cn");
assert.equal(getGrsApiUrl("global"), "https://grsaiapi.com");

assert.ok(GRS_IMAGE_MODEL_IDS.includes("nano-banana-2-2k-cl"));
assert.ok(GRS_IMAGE_MODEL_IDS.includes("nano-banana-2-lite"));
assert.ok(GRS_CHAT_MODEL_IDS.includes("gemini-3.5-flash"));
assert.ok(!GRS_CHAT_MODEL_IDS.includes("gpt-5-mini"));

for (const [resolution, seconds] of [["1K", 180], ["2K", 240], ["4K", 360], ["8K", 600]]) {
  assert.equal(getThirdPartyGenerationTimeoutMs({ inputs: { resolution }, settings: { timeout: 10 } }), seconds * 1000);
}
assert.equal(getThirdPartyGenerationTimeoutMs({ inputs: { model: "nano-banana-2-4k-cl" } }), 360000);
assert.equal(getThirdPartyGenerationTimeoutMs({ inputs: { resolution: "2K" }, settings: { timeout: 500 } }), 500000);

const modelCases = [
  ["nano-banana-2", ["1K", "2K", "4K"]],
  ["nano-banana-2-cl", ["1K"]],
  ["nano-banana-2-2k-cl", ["2K"]],
  ["nano-banana-2-4k-cl", ["4K"]],
  ["nano-banana-pro-cl", ["1K"]],
  ["nano-banana-pro-vip", ["1K", "2K"]],
  ["nano-banana-pro-4k-vip", ["4K"]]
];

for (const [model, resolutions] of modelCases) {
  assert.deepEqual(getGrsImageModelCapabilities(model).resolutions, resolutions, model);
}

const banana2Capabilities = getGrsImageModelCapabilities("nano-banana-2");
for (const ratio of ["5:4", "4:5", "1:4", "4:1", "1:8", "8:1"]) {
  assert.ok(banana2Capabilities.aspectRatios.includes(ratio), ratio);
}
assert.ok(!getGrsImageModelCapabilities("nano-banana-pro").aspectRatios.includes("1:8"));

const twoKRequest = buildThirdPartyGrsImageRequest({
  inputs: {
    model: "nano-banana-2-2k-cl",
    prompt: "test",
    aspectRatio: "1:8",
    resolution: "4K"
  }
});
assert.equal(twoKRequest.endpointPath, "/v1/draw/nano-banana");
assert.equal(twoKRequest.body.imageSize, "2K");
assert.equal(twoKRequest.body.aspectRatio, "1:8");
assert.equal(twoKRequest.body.webHook, "-1");
assert.equal(twoKRequest.body.cdn, undefined);

const liteRequest = buildThirdPartyGrsImageRequest({
  inputs: {
    model: "nano-banana-2-lite",
    prompt: "test",
    aspectRatio: "5:4",
    resolution: "4K"
  }
});
assert.equal(liteRequest.body.imageSize, undefined);
assert.equal(liteRequest.body.aspectRatio, "5:4");

const gptRequest = buildThirdPartyGrsImageRequest({
  inputs: {
    model: "gpt-image-2",
    prompt: "test",
    aspectRatio: "1774x887",
    resolution: "4K"
  }
});
assert.equal(gptRequest.endpointPath, "/v1/draw/completions");
assert.equal(gptRequest.body.aspectRatio, "auto");
assert.equal(gptRequest.body.imageSize, undefined);
assert.equal(gptRequest.body.cdn, undefined);

const gptSunburstRequest = buildThirdPartyGrsImageRequest({
  inputs: {
    model: "gpt-image-2.5-sunburst",
    prompt: "test",
    aspectRatio: "1:1",
    resolution: "4K"
  }
});
assert.equal(gptSunburstRequest.endpointPath, "/v1/draw/completions");
assert.equal(gptSunburstRequest.body.imageSize, "4K");

const banana21Request = buildThirdPartyGrsImageRequest({
  inputs: {
    model: "nano-banana-2.1",
    prompt: "test",
    resolution: "2K"
  }
});
assert.equal(banana21Request.endpointPath, "/v1/draw/nano-banana");
assert.equal(banana21Request.body.imageSize, "2K");

const builtinModels = await listThirdPartyGrsModels([{ kind: "image" }]);
assert.equal(builtinModels.source, "builtin");
assert.deepEqual(builtinModels.models, GRS_IMAGE_MODEL_IDS);

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  assert.equal(String(url), "https://grsai.dakka.com.cn/client/serverGrsai/getModelListV2");
  assert.equal(options.method, "POST");
  assert.match(String(options.headers && options.headers.Authorization || ""), /^Bearer sk-test$/);
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({
      code: 0,
      data: {
        list: [
          { name: "new-image-model", type: "image", desc: "new image" },
          { name: "flux-pro-1.1", type: "draw", desc: "draw alias" },
          { name: "gpt-image-2.6", desc: "missing type and costType" },
          { name: "new-text-model", type: "text", costType: 1, desc: "new text" },
          { name: "deepseek-r1", type: "chat", desc: "chat alias" },
          { name: "new-video-model", type: "video", desc: "new video" }
        ]
      }
    })
  };
};
try {
  const scannedModels = await listThirdPartyGrsModels([{
    kind: "all",
    config: { apiKey: "sk-test", apiUrl: "https://grsai.dakka.com.cn" },
    timeoutMs: 1000
  }]);
  assert.equal(scannedModels.source, "grs-api");
  assert.deepEqual(scannedModels.imageModels, ["new-image-model", "flux-pro-1.1", "gpt-image-2.6"]);
  assert.deepEqual(scannedModels.chatModels, ["new-text-model", "deepseek-r1"]);
  assert.deepEqual(scannedModels.models, ["new-image-model", "flux-pro-1.1", "gpt-image-2.6", "new-text-model", "deepseek-r1"]);
  assert.equal(scannedModels.details[0].kind, "image");
} finally {
  globalThis.fetch = originalFetch;
}

// GRS credits: prefer POST /client/openapi/getAPIKeyCredits (body apiKey, no secret in URL)
globalThis.fetch = async (url, options = {}) => {
  assert.equal(String(url), "https://grsai.dakka.com.cn/client/openapi/getAPIKeyCredits");
  assert.equal(options.headers.Authorization, "Bearer sk-test");
  assert.equal(options.method, "POST");
  assert.deepEqual(JSON.parse(options.body), { apiKey: "sk-test" });
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ code: 0, data: { credits: 12345.5 }, msg: "success" })
  };
};
try {
  const account = await fetchThirdPartyGrsAccountStatus([{
    config: { apiKey: "sk-test", apiUrl: "https://grsai.dakka.com.cn" },
    region: "cn",
    timeoutMs: 1000
  }]);
  assert.equal(account.balance, 12345.5);
  assert.equal(account.balanceDisplay, "12,345.5");
  assert.equal(account.secondaryDisplay, "积分");
} finally {
  globalThis.fetch = originalFetch;
}

// GRS credits fallback: fall back to legacy GET /client/common/getCredits?apikey=... when OpenAPI endpoint has no balance
const grsFallbackCalls = [];
globalThis.fetch = async (url, options = {}) => {
  grsFallbackCalls.push({ url: String(url), method: options.method });
  if (String(url).endsWith("/client/openapi/getAPIKeyCredits")) {
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ code: -1, data: null, msg: "unsupported" })
    };
  }
  assert.equal(String(url), "https://grsai.dakka.com.cn/client/common/getCredits?apikey=sk-test");
  assert.equal(options.method, "GET");
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ code: 0, data: { credits: 880 }, msg: "success" })
  };
};
try {
  const account = await fetchThirdPartyGrsAccountStatus([{
    config: { apiKey: "sk-test", apiUrl: "https://grsai.dakka.com.cn" },
    region: "cn",
    timeoutMs: 1000
  }]);
  assert.equal(account.balance, 880);
  assert.equal(grsFallbackCalls.length, 2);
} finally {
  globalThis.fetch = originalFetch;
}

globalThis.window = {};
await import("../src/webview/state.js");
const stateModule = globalThis.window.PixelRunnerModules.state;
assert.equal(stateModule.DEFAULT_THIRD_PARTY_SETTINGS.grs.region, "cn");
assert.equal(stateModule.DEFAULT_THIRD_PARTY_SETTINGS.grs.apiUrl, "https://grsai.dakka.com.cn");
assert.ok(stateModule.DEFAULT_THIRD_PARTY_SETTINGS.grs.chatModels.includes("gpt-6-astra"));

const migratedGlobal = stateModule.normalizeThirdPartySettings({
  enabled: true,
  grs: {
    apiUrl: "https://grsaiapi.com",
    selectedModel: "nano-banana-2-2k-cl",
    resolution: "4K"
  }
});
assert.equal(migratedGlobal.grs.region, "global");
assert.equal(migratedGlobal.grs.apiUrl, "https://grsaiapi.com");
assert.equal(migratedGlobal.grs.resolution, "2K");
assert.ok(migratedGlobal.grs.imageModels.includes("nano-banana-2-lite"));

const migratedRemoteModels = stateModule.normalizeThirdPartySettings({
  grs: {
    chatModels: ["new-text-model"],
    chatModel: "new-text-model",
    imageModels: ["new-image-model"],
    selectedModel: "new-image-model"
  }
});
assert.ok(migratedRemoteModels.grs.chatModels.includes("new-text-model"));
assert.equal(migratedRemoteModels.grs.chatModel, "new-text-model");
assert.ok(migratedRemoteModels.grs.imageModels.includes("new-image-model"));

const migratedCn = stateModule.normalizeThirdPartySettings({
  grs: { apiUrl: "https://grsai.dakka.com.cn/v1/draw/nano-banana" }
});
assert.equal(migratedCn.grs.region, "cn");
assert.equal(migratedCn.grs.apiUrl, "https://grsai.dakka.com.cn");

// Banana 3 support on GRS (8K + background + dynamic naming variants)
const banana3Caps = getGrsImageModelCapabilities("nano-banana-3");
assert.deepEqual(banana3Caps.resolutions, ["1K", "2K", "4K", "8K"]);
assert.equal(banana3Caps.supportsImageSize, true);
assert.equal(banana3Caps.supportsBackground, true);
assert.deepEqual(banana3Caps.backgrounds, ["auto", "opaque", "transparent"]);
assert.equal(banana3Caps.defaultBackground, "auto");
assert.ok(banana3Caps.aspectRatios.includes("1:8"));
assert.deepEqual(getGrsImageModelCapabilities("nano-banana3").resolutions, ["1K", "2K", "4K", "8K"]);
assert.deepEqual(getGrsImageModelCapabilities("gemini-nano-banana-3").resolutions, ["1K", "2K", "4K", "8K"]);
const banana3Req = buildThirdPartyGrsImageRequest({
  inputs: { model: "nano-banana-3", prompt: "multi shot", aspectRatio: "16:9", resolution: "8K", background: "transparent" }
});
assert.equal(banana3Req.endpointPath, "/v1/draw/nano-banana");
assert.equal(banana3Req.body.imageSize, "8K");
assert.equal(banana3Req.body.background, "transparent");
const banana3AutoBgReq = buildThirdPartyGrsImageRequest({
  inputs: { model: "nano-banana-3", prompt: "auto bg", aspectRatio: "1:1", resolution: "4K", background: "auto" }
});
assert.equal(banana3AutoBgReq.body.imageSize, "4K");
assert.equal(banana3AutoBgReq.body.background, undefined);

console.log("GRS region, model catalog, capabilities, and request contract checks passed.");
