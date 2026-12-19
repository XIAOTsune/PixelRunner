import assert from "node:assert/strict";
import { checkedBatchPlay, withHistory } from "../src/host/photoshop/commands.js";
import { placeSessionToken } from "../src/host/photoshop/service.js";
import { createSettingsStorage } from "../src/host/settings-storage.js";
import { createRenderWorker } from "../src/webview/render-worker.js";
import { renderFilmImageData } from "../src/webview/post-fx/renderer.js";
import { parseRunningHubApp } from "../src/host/runninghub-parser.js";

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
const local = { getItem: k => legacy.get(k) ?? null, removeItem: k => legacy.delete(k) };
const secure = {
  get length() { return store.size; }, key: async i => [...store.keys()][i],
  setItem: async () => { throw new Error("unavailable"); },
  getItem: async k => { if (!store.has(k)) throw new Error("not found"); return store.get(k); }
};
const settings = createSettingsStorage(() => local, () => secure);
await assert.rejects(settings.get(key), /unavailable/);
assert.equal(legacy.get(key), "测试");
secure.setItem = async () => store.set(key, new Uint8Array([0]));
await assert.rejects(settings.get(key), /verification/);
assert.equal(legacy.get(key), "测试");
store.clear();
secure.setItem = async (k, v) => store.set(k, v);
assert.deepEqual(await Promise.all([settings.get(key), settings.set(key, "new"), settings.get(key)]), ["测试", true, "new"]);
assert.equal(legacy.size, 0);
assert.deepEqual(await settings.getMany([key, "rh_settings"]), ["new", null]);
await assert.rejects(settings.getMany(Array(17).fill(key)));
legacy.set(key, "stale");
secure.getItem = async () => { throw new Error("decryption"); };
await assert.rejects(settings.get(key), /decryption/);
assert.equal(legacy.get(key), "stale");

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
  for (const status of [401, 403, 404, 429, 503]) {
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      return new Response("{}", { status });
    };
    await assert.rejects(parseRunningHubApp([{ appId: "1234567890123456789", apiKey: "test-secret" }]));
    assert.ok(calls.length > 0 && calls.length <= (status === 404 ? 5 : 1), `${status}: ${calls.length} requests`);
    for (const { url, options } of calls) {
      assert.doesNotMatch(url, /test-secret|apiKey/i);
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
console.log("Audit regressions passed: history, placement, migration, dispersion, worker retry, parser budgets, ComfyUI slot policy");
