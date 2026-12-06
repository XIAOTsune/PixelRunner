import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// 1. WebView integration: V3.1 settings, single-select cross-engine effects, and fused task-card gallery sync
const storage = new Map();
let comfyWriteLog = null;
let workspaceRenders = 0;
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
  storageGetItem: async (k) => storage.get(k) ?? null,
  storageSetItem: async (k, v) => { storage.set(k, String(v)); }
};
window.PixelRunnerModules.ui = { logToWorkspace: () => {} };
window.PixelRunnerModules.workspace = {
  renderWorkspace: () => { workspaceRenders += 1; },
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
assert.ok(appHtml.includes("v3.1.0"), "app.html displays v3.1.0");

console.log("V3.1 demo tests passed (focused single-effect cross-engine, fused task-card gallery, quick switches).");
