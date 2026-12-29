import assert from "node:assert/strict";
import { checkedBatchPlay, withHistory } from "../src/host/photoshop/commands.js";
import { placeSessionToken } from "../src/host/photoshop/service.js";
import { createSettingsStorage } from "../src/host/settings-storage.js";
import { createUxpDataMirror, DISPOSABLE_CACHE_KEYS } from "../src/host/uxp-data-mirror.js";
import { createRenderWorker } from "../src/webview/render-worker.js";
import { renderFilmImageData } from "../src/webview/post-fx/renderer.js";
import { fetchRunningHubAppPreview, parseRunningHubApp } from "../src/host/runninghub-parser.js";
import { readThirdPartyGeminiTempPreview } from "../src/host/third-party-gemini.js";
import { fetchThirdPartyGrsTaskStatus, pollThirdPartyGrsTask } from "../src/host/third-party-grs.js";
import fs from "node:fs";

const problem = { _obj: "error", message: "descriptor failed" };
await assert.rejects(checkedBatchPlay({ batchPlay: async () => [{}, problem] }, [{ _obj: "first" }, { _obj: "second" }]), /descriptor failed/);
const history = [];
const execution = { hostControl: {
  suspendHistory: async ({ documentID }) => `doc:${documentID}`,
  resumeHistory: async (...args) => history.push(args)
} };
assert.equal(await withHistory(execution, 42, "success", () => 7), 7);
await assert.rejects(withHistory(execution, 42, "failure", () => { throw new Error("rollback"); }), /rollback/);
assert.deepEqual(history, [["doc:42", true], ["doc:42", false]]);
for (const [doc, layer, error] of [[1, 8, true], [1, 7, false], [2, 8, false], [1, 8, false]]) {
  const app = { activeDocument: { id: 1, activeLayers: [{ id: 7 }] } };
  const placed = placeSessionToken({ async batchPlay() {
    app.activeDocument = { id: doc, activeLayers: [{ id: layer }] };
    return [error ? problem : {}];
  } }, "test-token", app);
  if (doc === 1 && layer === 8 && !error) assert.equal(await placed, 8);
  else await assert.rejects(placed);
}

for (const ids of [[8, 9], [0], [-1], [1.5], [Infinity], []]) {
  const app = { activeDocument: { id: 1, activeLayers: [{ id: 7 }] } };
  await assert.rejects(placeSessionToken({ async batchPlay() {
    app.activeDocument.activeLayers = ids.map(id => ({ id }));
    return [{}];
  } }, "test-token", app), /未创建新的置入图层/);
}

const key = "rh_api_key", legacy = new Map([[key, "测试"]]), store = new Map();
const local = {
  getItem: k => legacy.get(k) ?? null,
  setItem: (k, v) => legacy.set(k, String(v)),
  removeItem: k => legacy.delete(k)
};
const secure = {
  get length() { return store.size; },
  key: async i => [...store.keys()][i],
  getItem: async k => { if (!store.has(k)) throw new Error("not found"); return store.get(k); }
};
const settings = createSettingsStorage(() => local, () => secure, { recoveryTimeoutMs: 60 });
assert.equal(await settings.get(key), "测试");
assert.equal(await settings.set(key, "new"), true);
assert.equal(legacy.get(key), "new");
assert.deepEqual(await settings.getMany([key, "rh_settings"]), ["new", null]);
await assert.rejects(settings.getMany(Array(17).fill(key)));

// Recover a sensitive key previously moved into UXP secureStorage back into localStorage.
legacy.delete(key);
store.set(key, new TextEncoder().encode(JSON.stringify("recovered-from-secure")));
const recoveredSettings = createSettingsStorage(() => local, () => secure, { recoveryTimeoutMs: 60 });
assert.equal(await recoveredSettings.get(key), "recovered-from-secure");
assert.equal(legacy.get(key), "recovered-from-secure");

// A failing or hanging secureStorage must never block startup reads or subsequent writes.
legacy.clear();
const brokenSecure = { getItem: async () => { throw new Error("decryption"); } };
const resilientSettings = createSettingsStorage(() => local, () => brokenSecure, { recoveryTimeoutMs: 60 });
assert.equal(await resilientSettings.get(key), null);
assert.equal(await resilientSettings.set(key, "saved-ok"), true);
assert.equal(legacy.get(key), "saved-ok");

legacy.clear();
let hangingReads = 0;
const hangingSecure = { getItem: () => { hangingReads += 1; return new Promise(() => {}); } };
const boundedSettings = createSettingsStorage(() => local, () => hangingSecure, { recoveryTimeoutMs: 60 });
assert.deepEqual(await boundedSettings.getMany([key, "rh_settings", "pixelrunner.thirdParty.settings.v1"]), [null, null, null]);
assert.equal(hangingReads, 1, "timeout disables further slow secureStorage probes in the session");
assert.equal(await boundedSettings.set(key, "after-timeout"), true);
assert.equal(legacy.get(key), "after-timeout");

// UXP PluginData mirror: atomic .bak rollover, recovery after localStorage wipe, corrupt primary fallback, and quota eviction
{
  const virtualFiles = new Map();
  const mockUxpStorage = {
    formats: { utf8: "utf8" },
    localFileSystem: {
      async getDataFolder() {
        return {
          async getEntry(name) {
            if (!virtualFiles.has(name)) throw new Error("ENOENT");
            return { async read() { return virtualFiles.get(name); } };
          },
          async createFile(name) {
            return { async write(content) { virtualFiles.set(name, String(content)); } };
          }
        };
      }
    }
  };
  const diskLocalMap = new Map();
  let simulateQuotaFull = false;
  const quotaLocal = {
    getItem: (k) => diskLocalMap.get(k) ?? null,
    removeItem: (k) => diskLocalMap.delete(k),
    setItem(k, v) {
      if (simulateQuotaFull && DISPOSABLE_CACHE_KEYS.some((ck) => diskLocalMap.has(ck))) {
        throw new Error("QuotaExceededError");
      }
      diskLocalMap.set(k, String(v));
    }
  };
  const mirror1 = createUxpDataMirror(() => mockUxpStorage);
  const durable = createSettingsStorage(() => quotaLocal, () => null, { mirror: mirror1 });
  await durable.set("rh_api_key", "mirror-api-key-1");
  await durable.set("rh_ai_apps_v2", JSON.stringify({ version: 3, appsByRegion: { cn: [{ id: "a1", name: "App1" }], global: [] } }));
  await durable.set("pixelrunner.license.installationId.v1", "install-id-1");
  await durable.set("pixelrunner.license.activation.v1", "PRL2.fake.sig");
  assert.ok(virtualFiles.has("user-data-mirror.v1.json"), "primary mirror file must be created");
  assert.ok(virtualFiles.has("user-data-mirror.v1.bak"), "backup mirror file must rotate on subsequent writes");

  // Quota eviction: disposable caches get cleared automatically so critical writes succeed
  diskLocalMap.set(DISPOSABLE_CACHE_KEYS[0], "x".repeat(1024));
  simulateQuotaFull = true;
  await durable.set("rh_prompt_templates", JSON.stringify([{ id: "t1", title: "Saved Prompt" }]));
  simulateQuotaFull = false;
  assert.equal(diskLocalMap.has(DISPOSABLE_CACHE_KEYS[0]), false, "disposable cache should be evicted on quota failure");
  assert.equal(JSON.parse(diskLocalMap.get("rh_prompt_templates"))[0].title, "Saved Prompt");

  // Full localStorage wipe -> recover all critical keys via PluginData mirror
  diskLocalMap.clear();
  const mirror2 = createUxpDataMirror(() => mockUxpStorage);
  const restored = createSettingsStorage(() => quotaLocal, () => null, { mirror: mirror2 });
  const syncStats = await restored.hydrateMirror();
  assert.equal(syncStats.restored, 5);
  assert.equal(await restored.get("rh_api_key"), "mirror-api-key-1");
  assert.equal(await restored.get("pixelrunner.license.installationId.v1"), "install-id-1");
  assert.equal(await restored.get("pixelrunner.license.activation.v1"), "PRL2.fake.sig");
  assert.equal(JSON.parse(await restored.get("rh_prompt_templates"))[0].title, "Saved Prompt");

  // Corrupt primary mirror -> recover transparently from .bak
  diskLocalMap.clear();
  virtualFiles.set("user-data-mirror.v1.json", "{corrupt-json");
  const mirror3 = createUxpDataMirror(() => mockUxpStorage);
  const bakRecovered = createSettingsStorage(() => quotaLocal, () => null, { mirror: mirror3 });
  assert.equal(await bakRecovered.get("rh_api_key"), "mirror-api-key-1");
  assert.equal(await bakRecovered.get("pixelrunner.license.activation.v1"), "PRL2.fake.sig");
}

const source = { width: 128, height: 8, data: Uint8ClampedArray.from({ length: 4096 }, (_, i) => i % 4 === 3 ? 255 : (i * 11) % 256) };
assert.notDeepEqual(renderFilmImageData(source, { dispersion: 100 }).data, renderFilmImageData(source, { dispersion: 0 }).data);
const original = { Worker: globalThis.Worker, setTimeout, clearTimeout, fetch };
try {
  const workers = [];
  let expire;
  globalThis.setTimeout = callback => { expire = callback; return 1; };
  globalThis.clearTimeout = () => {};
  globalThis.Worker = class {
    constructor() { workers.push(this); }
    postMessage({ id }) { this.id = id; }
    terminate() { this.terminated = true; }
  };
  const renderer = createRenderWorker("");
  const stuck = renderer.run(source, {});
  expire();
  assert.equal(await stuck, null);
  assert.ok(workers[0].terminated);
  const retry = renderer.run(source, {});
  workers[1].onmessage({ data: { id: workers[1].id, pixels: source.data } });
  assert.equal(await retry, source.data);
  renderer.dispose();
} finally { Object.assign(globalThis, original); }
try {
  // 1) Public app parses in 1 request via POST /api/webapp/detail without apiKey in URL.
  {
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push({ url: String(url), options });
      return new Response(JSON.stringify({
        code: 0,
        data: {
          id: "1234567890123456789",
          name: "公开测试应用",
          description: "<p>测试说明</p>",
          covers: [{ thumbnailUri: "https://rh-images.xiaoyaoyou.com/cover.jpg" }],
          inputNodes: [
            { nodeId: "2", fieldName: "image", fieldType: "IMAGE", descriptionCn: "主图" },
            { nodeId: "1", fieldName: "prompt", fieldType: "STRING", descriptionCn: "提示词" }
          ]
        }
      }), { status: 200 });
    };
    const parsed = await parseRunningHubApp([{ appId: "1234567890123456789", apiKey: "test-secret" }]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://www.runninghub.cn/api/webapp/detail");
    assert.equal(calls[0].options.method, "POST");
    assert.doesNotMatch(calls[0].url, /test-secret|apiKey/i);
    assert.equal(calls[0].options.headers.Authorization, "Bearer test-secret");
    assert.equal(parsed.inputs.length, 2);
    assert.equal(parsed.previewImage, "https://rh-images.xiaoyaoyou.com/cover.jpg");
    assert.equal(parsed.description, "测试说明");

    const preview = await fetchRunningHubAppPreview([{ appId: "1234567890123456789", apiKey: "test-secret" }]);
    assert.equal(preview.ok, true);
    assert.equal(preview.previewImage, "https://rh-images.xiaoyaoyou.com/cover.jpg");
  }

  // 2) Private/unlisted app falls back to official GET /api/webapp/apiCallDemo?apiKey=...&webappId=...
  {
    const calls = [];
    globalThis.fetch = async (url, options) => {
      const target = String(url);
      calls.push({ url: target, options });
      if (target.endsWith("/api/webapp/detail")) {
        return new Response(JSON.stringify({ code: 403, msg: "private" }), { status: 403 });
      }
      if (target.includes("/api/webapp/apiCallDemo")) {
        assert.match(target, /[?&]apiKey=test-secret(?:&|$)/);
        assert.match(target, /[?&]webappId=1234567890123456789(?:&|$)/);
        return new Response(JSON.stringify({
          code: 0,
          data: {
            nodeInfoList: [{ nodeId: "9", fieldName: "prompt", fieldType: "STRING", fieldValue: "hello" }]
          }
        }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    };
    const parsed = await parseRunningHubApp([{ appId: "1234567890123456789", apiKey: "test-secret" }]);
    assert.equal(parsed.inputs.length, 1);
    assert.equal(parsed.inputs[0].key, "9:prompt");
    assert.ok(calls.some((call) => call.url.includes("/api/webapp/apiCallDemo")));
  }

  // 3) Rate limits and server errors abort immediately without hammering; auth errors abort on apiCallDemo.
  for (const status of [401, 403, 404, 429, 503]) {
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push({ url: String(url), options });
      return new Response("{}", { status });
    };
    await assert.rejects(parseRunningHubApp([{ appId: "1234567890123456789", apiKey: "test-secret" }]));
    const maxBudget = status === 429 || status === 503 ? 1 : status === 401 || status === 403 ? 2 : 6;
    assert.ok(calls.length > 0 && calls.length <= maxBudget, `${status}: ${calls.length} requests`);
    assert.doesNotMatch(calls[0].url, /test-secret|apiKey/i);
    for (const { options } of calls) {
      assert.equal(options.headers.Authorization, "Bearer test-secret");
    }
  }
} finally { globalThis.fetch = original.fetch; }
// Only an explicitly designated PSCT main slot should implicitly use the current image.
const imageNode = { nodeId: "1", type: "LoadImage", widgets: [{ name: "image", isImageInput: true }] };
const comfyui = { currentWorkflow: {}, currentNodes: [imageNode], imageAssets: {}, autoCaptureSelection: true };
const modules = {
  runtime: { isPluginRuntime: () => true },
  state: { state: { comfyui, settings: {} } },
  workspace: { captureCurrentDocumentImage: async () => ({ base64: "cGhvdG9zaG9w", documentId: 42 }) }
};
const originalWindow = globalThis.window;
try {
  globalThis.window = { PixelRunnerModules: modules };
  await import("../src/webview/comfyui.js");
  const ordinary = await modules.comfyui.buildComfyRunPayload();
  assert.equal(ordinary.payload.fallbackImage.base64, "cGhvdG9zaG9w");
  const blank = ordinary.payload.boundImages["1.image"];
  assert.equal(blank.filename, "pixelrunner_empty_slot.png");
  const png = Buffer.from(blank.dataUrl.split(",")[1], "base64");
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [64, 64]);
  imageNode.isPsctMain = true;
  const main = await modules.comfyui.buildComfyRunPayload();
  assert.equal(main.payload.boundImages["1.image"], undefined);
  assert.equal(main.payload.fallbackImage.base64, "cGhvdG9zaG9w");
  comfyui.imageAssets["1.image"] = { base64: "bG9jYWw=", source: "local-file" };
  for (const isMain of [true, false]) {
    imageNode.isPsctMain = isMain;
    const explicit = await modules.comfyui.buildComfyRunPayload();
    assert.equal(explicit.payload.boundImages["1.image"].base64, "bG9jYWw=");
  }
} finally {
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
}

// Local cached pixelrunner-result-* temp files are readable without falling back to expired remote URLs.
{
  const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const prevReq = globalThis.require;
  globalThis.require = (name) => {
    if (name === "uxp") {
      return {
        storage: {
          formats: { binary: "binary" },
          localFileSystem: {
            async getTemporaryFolder() {
              return {
                async getEntry(fileName) {
                  return {
                    nativePath: `C:\\Temp\\${fileName}`,
                    async read() { return pngBytes.buffer.slice(0); }
                  };
                }
              };
            }
          }
        }
      };
    }
    if (name === "photoshop") return { app: {}, core: {}, action: {}, imaging: {} };
    throw new Error(`Unexpected require: ${name}`);
  };
  try {
    const ok = await readThirdPartyGeminiTempPreview([{ filePath: "C:\\Temp\\pixelrunner-result-task123-abc.png" }]);
    assert.equal(ok.ok, true);
    assert.match(ok.dataUrl, /^data:image\/png;base64,/);
    await assert.rejects(
      readThirdPartyGeminiTempPreview([{ filePath: "C:\\Other\\pixelrunner-result-task123-abc.png" }]),
      /路径不匹配/
    );
    await assert.rejects(
      readThirdPartyGeminiTempPreview([{ filePath: "C:\\Temp\\unrelated.png" }]),
      /不支持读取非 PixelRunner 临时图片文件/
    );
  } finally {
    if (prevReq === undefined) delete globalThis.require;
    else globalThis.require = prevReq;
  }
}

// GRS recovery infers POST /v1/draw/result for nano-banana when in-memory meta is absent,
// and polling survives transient HTTP 503 blips.
{
  const savedFetch = globalThis.fetch;
  try {
    const seen = [];
    globalThis.fetch = async (url, init = {}) => {
      seen.push({ url: String(url), method: init.method || "GET" });
      return new Response(JSON.stringify({ code: 0, data: { status: "succeeded", results: [{ url: "https://cdn.example.test/out.png" }] } }), { status: 200 });
    };
    const recovered = await fetchThirdPartyGrsTaskStatus([{
      apiKey: "grs-test-key",
      taskId: "recovered-task-1",
      model: "nano-banana-pro"
    }]);
    assert.equal(recovered.ok, true);
    assert.equal(seen[0].method, "POST");
    assert.match(seen[0].url, /\/v1\/draw\/result$/);

    let attempts = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      if (attempts === 1) return new Response("service unavailable", { status: 503 });
      return new Response(JSON.stringify({ code: 0, data: { status: "succeeded", results: [{ url: "https://cdn.example.test/out2.png" }] } }), { status: 200 });
    };
    const polled = await pollThirdPartyGrsTask([{
      apiKey: "grs-test-key",
      taskId: "transient-task-2",
      model: "nano-banana-pro",
      settings: { pollInterval: 0.01, timeoutSeconds: 10 }
    }]);
    assert.equal(polled.ok, true);
    assert.equal(attempts, 2);
  } finally {
    globalThis.fetch = savedFetch;
  }
}

// Windows native launcher uses config.json (no PS 5.1 single-quote literal interpolation),
// and network-helper avoids stack UAF via shared_ptr + ExitProcess(0).
{
  const winWindowCpp = fs.readFileSync(new URL("../../PixelRunner_Desktop/native/window.cpp", import.meta.url), "utf8");
  const winHelperCpp = fs.readFileSync(new URL("../../PixelRunner_Desktop/native/network-helper.cpp", import.meta.url), "utf8");
  assert.doesNotMatch(winWindowCpp, /escapePsSingleQuoted/);
  assert.match(winWindowCpp, /config\.json/);
  assert.match(winHelperCpp, /std::make_shared<SessionState>/);
  assert.match(winHelperCpp, /ExitProcess\(0\)/);
}

console.log("Audit regressions passed: history, placement, migration, dispersion, worker retry, parser budgets, ComfyUI slot policy");
