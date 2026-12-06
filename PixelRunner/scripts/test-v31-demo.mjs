import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import {
  MAX_EFFECT_STACK_SIZE,
  compileCombinedEffectPrompt,
  detectEffectStackConflicts,
  getDefaultControlValues,
  getEffectPresetById
} from "../src/webview/third-party-effect-catalog.js";

// 1. Combined multi-effect prompt compilation & guardrail deduplication
const facePreset = getEffectPresetById("head-portrait-refine");
const lightPreset = getEffectPresetById("lighting-tyndall");
const bgPreset = getEffectPresetById("bg-scene-replace") || getEffectPresetById("background-bokeh") || null;

assert.ok(facePreset && lightPreset, "core presets exist for stacking test");
const combinedTwo = compileCombinedEffectPrompt(
  [
    { preset: facePreset, values: getDefaultControlValues(facePreset) },
    { preset: lightPreset, values: getDefaultControlValues(lightPreset) }
  ],
  "保留发丝自然光泽"
);

assert.ok(combinedTwo.includes("【修图目标（组合 2 项）】"), "combined prompt lists stacked goal count");
assert.ok(combinedTwo.includes(`1. 【${facePreset.title}】`), "includes first preset numbered goal");
assert.ok(combinedTwo.includes(`2. 【${lightPreset.title}】`), "includes second preset numbered goal");
assert.ok(combinedTwo.includes("【补充微调】保留发丝自然光泽"), "appends unified extra note");
// Guardrail should appear once (deduplicated)
const guardrailMatches = combinedTwo.match(/【画面保护】/g) || [];
assert.equal(guardrailMatches.length, 1, "guardrail section is merged and deduplicated");

// Conflict detection on duplicate background presets
const bgPresets = [
  ...new Set(
    ["background-blur", "background-studio", "background-bokeh", "bg-scene-replace"]
      .map((id) => getEffectPresetById(id))
      .filter(Boolean)
  )
];
if (bgPresets.length >= 2) {
  const warnings = detectEffectStackConflicts(bgPresets.slice(0, 2).map((p) => ({ preset: p })));
  assert.ok(warnings.some((w) => w.code === "duplicate-background"), "detects duplicate background preset conflict");
}

// 2. WebView integration: state normalization, multi-effect cross-engine stacking, and unified result gallery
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

// Verify new V3.1 settings defaults and clamping
const normalizedDefault = stateMod.normalizeSettings({});
assert.equal(normalizedDefault.autoReturnToPhotoshop, true);
assert.equal(normalizedDefault.autoDetailTransferEnabled, false);
assert.equal(normalizedDefault.autoDetailTransferRadius, 5);
assert.equal(normalizedDefault.autoDetailTransferOutputMode, "grouped");
assert.equal(normalizedDefault.batchDrawCount, 1);

const normalizedCustom = stateMod.normalizeSettings({
  autoReturnToPhotoshop: false,
  autoDetailTransferEnabled: true,
  autoDetailTransferRadius: 99,
  autoDetailTransferOutputMode: "merged",
  batchDrawCount: 9
});
assert.equal(normalizedCustom.autoReturnToPhotoshop, false);
assert.equal(normalizedCustom.autoDetailTransferEnabled, true);
assert.equal(normalizedCustom.autoDetailTransferRadius, 30, "clamps detail radius to max 30");
assert.equal(normalizedCustom.autoDetailTransferOutputMode, "merged");
assert.equal(normalizedCustom.batchDrawCount, 4, "clamps batch draw count to max 4");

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

// Multi-effect stacking on RunningHub custom prompt field
stateMod.state.workspaceMode = "apps";
stateMod.state.currentApp = { id: "rh-app-1", name: "RH 商业修图", inputs: [{ key: "node_prompt", type: "textarea" }] };
stateMod.state.formValues = { node_prompt: "" };

fx.openModal({ targetEngine: "runninghub", targetFieldKey: "node_prompt", view: "home" });
fx.selectEffectPreset("head-portrait-refine");
fx.addOrTogglePresetInStack("lighting-tyndall", { toggleIfExists: false, keepModalOpen: false });

assert.equal(fx.getStackItems().length, 2, "stacks two presets on RunningHub prompt field");
assert.ok(stateMod.state.formValues.node_prompt.includes("【修图目标（组合 2 项）】"), "writes combined prompt directly to RunningHub target field");

// Switching active stack index updates mirrored presetId cleanly
fx.setActiveStackIndex(0);
assert.equal(stateMod.state.thirdPartyEffect.presetId, "head-portrait-refine");
fx.setActiveStackIndex(1);
assert.equal(stateMod.state.thirdPartyEffect.presetId, "lighting-tyndall");

// Enforces MAX_EFFECT_STACK_SIZE cap
fx.addOrTogglePresetInStack("legs-cg-black-stockings", { toggleIfExists: false, keepModalOpen: false });
fx.addOrTogglePresetInStack("cleanup-dewrinkle", { toggleIfExists: false, keepModalOpen: false });
assert.ok(fx.getStackItems().length <= MAX_EFFECT_STACK_SIZE);

// Cross-engine ComfyUI write
fx.openModal({ targetEngine: "comfyui", comfyTargetParamKey: "6::text", view: "home" });
fx.selectEffectPreset("head-portrait-refine");
assert.equal(comfyWriteLog?.key, "6::text", "writes compiled effect prompt into ComfyUI text node");
assert.ok(String(comfyWriteLog?.val || "").includes("商业级人像精修"));

// Unified Result Gallery behavior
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
gallery.markTaskReturned("t1", true);
assert.equal(gallery.getItems().find((i) => i.taskId === "t1")?.returned, true);
gallery.removeItem(added[0].id);
assert.equal(gallery.getItems().length, 1);
gallery.clearAll();
assert.equal(gallery.getItems().length, 0);

// 3. Markup sanity checks in app.html
const appHtml = await readFile(new URL("../app.html", import.meta.url), "utf8");
assert.ok(appHtml.includes('id="workspaceQuickBar"'), "app.html includes run quick switches bar");
assert.ok(appHtml.includes('id="resultGalleryStrip"'), "app.html includes unified result gallery strip");
assert.ok(appHtml.includes('id="resultGalleryModal"'), "app.html includes result gallery compare modal");
assert.ok(appHtml.includes('id="effectPresetFooter"'), "app.html includes multi-effect modal footer");
assert.ok(appHtml.includes("v3.1.0"), "app.html displays v3.1.0");

console.log("V3.1 demo tests passed (run quick switches, unified gallery, multi-effect cross-engine stack).");
