import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// 1. WebView integration: V3.1 settings, single-select cross-engine effects, and fused task-card gallery sync
const storage = new Map();
let comfyWriteLog = null;
globalThis.window = {
  PixelRunnerModules: {},
  setTimeout: (fn) => {
    fn();
    return 1;
  },
  clearTimeout: () => {}
};
globalThis.document = {
  body: { classList: { toggle: () => {} } },
  querySelector: () => null,
  addEventListener: () => {}
};

await import("../src/webview/state.js");
const stateMod = window.PixelRunnerModules.state;

// Verify V3.1 settings defaults and clamping
const normalizedDefault = stateMod.normalizeSettings({});
assert.equal(normalizedDefault.autoReturnToPhotoshop, true);
assert.equal(normalizedDefault.autoDetailTransferEnabled, false);
assert.equal(normalizedDefault.autoDetailTransferRadius, 5);
assert.equal(normalizedDefault.autoDetailTransferOutputMode, "merged");
assert.equal(stateMod.normalizeSettings({ autoDetailTransferOutputMode: "compensation" }).autoDetailTransferOutputMode, "compensation");
assert.equal(normalizedDefault.batchDrawCount, 1);

const normalizedCustom = stateMod.normalizeSettings({
  autoReturnToPhotoshop: false,
  autoDetailTransferEnabled: true,
  autoDetailTransferRadius: 99,
  autoDetailTransferOutputMode: "grouped",
  batchDrawCount: 9,
  generativeFillFeather: 180
});
assert.equal(normalizedCustom.autoReturnToPhotoshop, false);
assert.equal(normalizedCustom.autoDetailTransferEnabled, true);
assert.equal(normalizedCustom.autoDetailTransferRadius, 30, "clamps detail radius to max 30");
assert.equal(normalizedCustom.autoDetailTransferOutputMode, "grouped");
assert.equal(normalizedCustom.batchDrawCount, 4, "clamps batch draw count to max 4");
assert.equal(normalizedCustom.generativeFillFeather, 180, "supports large 4K feather values up to 256px");
assert.equal(stateMod.normalizeSettings({ generativeFillFeather: 999 }).generativeFillFeather, 256, "clamps feather to 256px max");

window.PixelRunnerModules.runtime = {
  isPluginRuntime: () => false,
  escapeHtml: (s) => String(s || ""),
  createId: (p) => `${p}-test-${Math.random().toString(36).slice(2, 6)}`,
  getById: () => null,
  storageGetItems: async keys => keys.map(k => storage.get(k) ?? null),
  storageGetItem: async (k) => storage.get(k) ?? null,
  storageSetItem: async (k, v) => { storage.set(k, String(v)); }
};
window.PixelRunnerModules.ui = { logToWorkspace: () => {} };
window.PixelRunnerModules.workspace = {
  renderWorkspace: () => {},
  renderTaskGalleryBar: () => {},
  updateRunButtonState: () => {},
  setModalOpen: () => {}
};
window.PixelRunnerModules.comfyui = {
  renderWorkspace: () => {},
  setParamValueFromExternal: (key, val) => { comfyWriteLog = { key, val }; }
};

await import("../src/webview/third-party-effects.js");
await import("../src/webview/result-gallery.js");

const fx = window.PixelRunnerModules.thirdPartyEffects;
await import("../src/webview/effect-catalog-entry.js");
await fx.initialize();
const gallery = window.PixelRunnerModules.resultGallery;

// Focused single-preset cross-engine selection on RunningHub prompt field (no stacking)
stateMod.state.workspaceMode = "apps";
stateMod.state.currentApp = { id: "rh-app-1", name: "RH 商业修图", inputs: [{ key: "node_prompt", type: "textarea" }] };
stateMod.state.formValues = { node_prompt: "" };

fx.openModal({ targetEngine: "runninghub", targetFieldKey: "node_prompt", view: "home" });
fx.selectEffectPreset("head-portrait-refine");
assert.equal(stateMod.state.thirdPartyEffect.presetId, "head-portrait-refine");
assert.ok(stateMod.state.formValues.node_prompt.includes("商业级人像精修"), "writes single preset prompt to RunningHub target field");

// Selecting another preset cleanly replaces rather than stacking
fx.selectEffectPreset("lighting-tyndall");
assert.equal(stateMod.state.thirdPartyEffect.presetId, "lighting-tyndall");
assert.ok(!stateMod.state.formValues.node_prompt.includes("商业级人像精修"), "replaces previous preset instead of stacking");

// Cross-engine ComfyUI write
fx.openModal({ targetEngine: "comfyui", comfyTargetParamKey: "6::text", view: "home" });
fx.selectEffectPreset("head-portrait-refine");
assert.equal(comfyWriteLog?.key, "6::text", "writes compiled effect prompt into ComfyUI text node");
assert.ok(String(comfyWriteLog?.val || "").includes("商业级人像精修"));

// Fused Task-Card + Result Gallery lifecycle sync
const added = gallery.addTaskResults([
  {
    taskId: "t1",
    batchGroupId: "b1",
    batchIndex: 1,
    batchTotal: 2,
    engine: "thirdParty",
    appName: "第三方 API",
    dataUrl: "data:image/png;base64,AAA",
    originalPreviewSrc: "data:image/png;base64,ORIG"
  },
  {
    taskId: "t2",
    batchGroupId: "b1",
    batchIndex: 2,
    batchTotal: 2,
    engine: "thirdParty",
    appName: "第三方 API",
    dataUrl: "data:image/png;base64,BBB",
    originalPreviewSrc: "data:image/png;base64,ORIG"
  }
]);
assert.equal(added.length, 2);
assert.equal(gallery.getItems().length, 2);
assert.ok(gallery.findItemByTaskId("t1"), "finds gallery item by taskId");
gallery.markTaskReturned("t1", true);
assert.equal(gallery.getItems().find((i) => i.taskId === "t1")?.returned, true);
gallery.removeItemsByTaskId("t1");
assert.equal(gallery.getItems().length, 1, "deleting task card removes matching gallery item");
assert.equal(gallery.findItemByTaskId("t1"), null);
gallery.clearAll();
assert.equal(gallery.getItems().length, 0);

// 2. Markup sanity checks in app.html
const appHtml = await readFile(new URL("../app.html", import.meta.url), "utf8");
assert.ok(appHtml.includes('id="workspaceQuickBar"'), "app.html includes run quick switches bar");
assert.ok(!appHtml.includes('id="taskGalleryBar"'), "top task gallery bar is removed");
assert.ok(!appHtml.includes('id="resultGalleryStrip"'), "standalone duplicate gallery strip is removed");
assert.ok(!appHtml.includes('id="effectPresetFooter"'), "multi-effect stack modal footer is removed");
assert.ok(!appHtml.includes('id="btnGalleryViewGrid"'), "grid/single switcher removed from compare modal");
assert.ok(appHtml.includes('id="resultGalleryModal"'), "app.html keeps streamlined compare modal");
const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
const labels = [...appHtml.matchAll(/<!--desktop:version-->(.*?)<!--\/desktop:version-->/g)];
assert.ok(labels.length && labels.every(([, label]) => label === `v${manifest.version}`), "app.html displays manifest version");

// 3. Image completeness validation & truncated-download auto-retry (unexpected EOF guard)
const { validateImageCompleteness, fetchBinaryWithMetadata } = await import("../src/host/photoshop/deps.js");

// Complete minimal PNG (header + IHDR + IEND)
const validPng = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00,
  0x90, 0x77, 0x53, 0xde,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82
]).buffer;
assert.equal(validateImageCompleteness(validPng, "png").valid, true, "accepts complete PNG with IEND");

// Truncated PNG (missing IEND)
const truncatedPng = validPng.slice(0, validPng.byteLength - 6);
assert.equal(validateImageCompleteness(truncatedPng, "png").valid, false, "rejects truncated PNG missing IEND");

// Complete vs truncated JPEG
const validJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]).buffer;
const truncatedJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]).buffer;
assert.equal(validateImageCompleteness(validJpg, "jpg").valid, true, "accepts complete JPEG with FFD9");
assert.equal(validateImageCompleteness(truncatedJpg, "jpg").valid, false, "rejects truncated JPEG missing FFD9");

// Complete vs truncated WebP (RIFF size header check)
const validWebp = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x0c, 0x00, 0x00, 0x00, // RIFF + 12 bytes payload => 20 bytes total
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20, 0x00, 0x00, 0x00, 0x00
]).buffer;
const truncatedWebp = validWebp.slice(0, 16);
assert.equal(validateImageCompleteness(validWebp, "webp").valid, true, "accepts complete WebP");
assert.equal(validateImageCompleteness(truncatedWebp, "webp").valid, false, "rejects truncated WebP");

// Verify fetchBinaryWithMetadata automatically retries when first download is truncated
const origFetch = globalThis.fetch;
let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls += 1;
  const payload = fetchCalls === 1 ? truncatedPng : validPng;
  return {
    ok: true,
    status: 200,
    url: "https://example.com/result.png",
    headers: new Map([
      ["content-type", "image/png"],
      ["content-length", String(validPng.byteLength)]
    ]),
    async arrayBuffer() {
      return payload;
    }
  };
};
try {
  const downloaded = await fetchBinaryWithMetadata("https://example.com/result.png", { maxAttempts: 3 });
  assert.equal(fetchCalls, 2, "retries truncated download automatically and succeeds on 2nd attempt");
  assert.equal(downloaded.buffer.byteLength, validPng.byteLength);
} finally {
  globalThis.fetch = origFetch;
}

for (const changedObject of [false, true]) {
  const received = 20;
  const requests = [];
  globalThis.fetch = async (_url, { headers } = {}) => {
    requests.push(headers);
    const responseHeaders = new Headers({
      "content-type": "image/png",
      "content-length": validPng.byteLength,
      etag: '"original"'
    });
    if (requests.length === 1) {
      return {
        ok: true,
        status: 200,
        headers: responseHeaders,
        async arrayBuffer() { return validPng.slice(0, received); }
      };
    }
    if (requests.length === 2) {
      responseHeaders.set("content-range", `bytes ${received}-${validPng.byteLength - 1}/${validPng.byteLength}`);
      if (changedObject) responseHeaders.set("etag", '"changed"');
      return { ok: true, status: 206, headers: responseHeaders, arrayBuffer: async () => validPng.slice(received) };
    }
    return { ok: true, status: 200, headers: responseHeaders, arrayBuffer: async () => validPng };
  };
  try {
    const downloaded = await fetchBinaryWithMetadata("https://example.com/result.png");
    assert.deepEqual(downloaded.buffer, validPng);
    assert.deepEqual(requests[1], { Range: `bytes=${received}-${validPng.byteLength - 1}`, "If-Range": '"original"' });
    assert.equal(requests.length, changedObject ? 3 : 2);
    if (changedObject) assert.equal(requests[2], undefined, "different ETag triggers a full redownload");
  } finally {
    globalThis.fetch = origFetch;
  }
}

{
  const previousFetch = globalThis.fetch;
  let streamReads = 0;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    url: "https://example.com/result.png",
    headers: new Headers({
      "content-type": "image/png",
      "content-length": validPng.byteLength,
      etag: '"stable"'
    }),
    body: {
      getReader() {
        streamReads += 1;
        throw new Error("UXP response stream is unavailable");
      }
    },
    async arrayBuffer() {
      return validPng.slice(0);
    }
  });
  try {
    const downloaded = await fetchBinaryWithMetadata("https://example.com/result.png");
    assert.deepEqual(downloaded.buffer, validPng);
    assert.equal(streamReads, 0, "image downloads use the complete response buffer");
  } finally {
    globalThis.fetch = previousFetch;
  }
}

{
  const { placeImageFromUrl } = await import("../src/host/photoshop/service.js");
  const previousRequire = globalThis.require;
  const legacyPath = "C:/temp/pixelrunner-gemini-old.png";
  globalThis.require = (name) => name === "photoshop"
    ? { app: { activeDocument: { id: 7 } } }
    : { storage: { formats: { binary: "binary" }, localFileSystem: {
        async getTemporaryFolder() {
          return {
            async getEntry() {
              return { nativePath: legacyPath, async read() { return validJpg; } };
            },
            async createFile(filename) {
              assert.match(filename, /\.jpg$/);
              return { nativePath: filename, async write(bytes) { assert.deepEqual(bytes, validJpg); } };
            }
          };
        }
      } } };
  try {
    const recovered = await placeImageFromUrl({ filePath: legacyPath, cacheOnly: true });
    assert.equal(recovered.resultFormat, "jpg");
  } finally {
    if (previousRequire === undefined) delete globalThis.require;
    else globalThis.require = previousRequire;
  }
}

console.log("V3.1 demo tests passed (focused single-effect cross-engine, fused task-card gallery, quick switches, EOF guard).");
