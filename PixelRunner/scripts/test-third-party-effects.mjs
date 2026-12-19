import { readAppStyles } from "./styles.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  EFFECT_CATEGORIES,
  EFFECT_PRESETS,
  QUICK_CATEGORY_IDS,
  compileEffectPrompt,
  describeSliderLevel,
  getDefaultControlValues,
  getEffectCategoryById,
  getEffectCategoryCounts,
  getEffectCategoryIcon,
  getEffectPresetById,
  hasNonDefaultControlValues,
  normalizeControlValues,
  searchEffectPresets,
  toPinyinInitials
} from "../src/webview/third-party-effect-catalog.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 1. Catalog integrity checks
assert.equal(EFFECT_CATEGORIES.length, 17, "catalog defines all 17 effect categories");
assert.ok(EFFECT_PRESETS.length >= 90, `catalog has rich preset library (got ${EFFECT_PRESETS.length})`);

const counts = getEffectCategoryCounts();
const seenPresetIds = new Set();
for (const cat of EFFECT_CATEGORIES) {
  assert.ok(cat.id && cat.name && cat.nameEn, `category ${cat.id} has bilingual names`);
  assert.ok(counts[cat.id] > 0, `category ${cat.id} has at least one preset`);
  assert.match(getEffectCategoryIcon(cat.id), /^<svg\b/, `category ${cat.id} provides vector SVG icon`);
}
for (const quickId of QUICK_CATEGORY_IDS) {
  assert.ok(getEffectCategoryById(quickId), `quick category ${quickId} exists`);
}

for (const preset of EFFECT_PRESETS) {
  assert.ok(!seenPresetIds.has(preset.id), `unique preset id: ${preset.id}`);
  seenPresetIds.add(preset.id);
  assert.ok(getEffectCategoryById(preset.category), `preset ${preset.id} belongs to valid category`);
  assert.ok(preset.title && preset.titleEn, `preset ${preset.id} has bilingual titles`);
  assert.ok(preset.summary && preset.summaryEn, `preset ${preset.id} has bilingual summaries`);
  assert.ok(Array.isArray(preset.controls) && preset.controls.length >= 1, `preset ${preset.id} has graphical controls`);

  const defaults = getDefaultControlValues(preset);
  const compiled = compileEffectPrompt(preset, defaults);
  assert.ok(compiled.includes("【修图目标】"), `preset ${preset.id} compiles structured goal`);
  assert.ok(compiled.length >= 40, `preset ${preset.id} compiles rich prompt text`);
  assert.equal(hasNonDefaultControlValues(preset, defaults, ""), false, `defaults are pristine for ${preset.id}`);
}

// 2. Control normalization, slider levels & prompt compilation behavior
const portrait = getEffectPresetById("head-portrait-refine");
assert.ok(portrait);
const normalized = normalizeControlValues(portrait, { skin: 180, contour: -10, keepTexture: false });
assert.equal(normalized.skin, 100, "slider clamps upper bound");
assert.equal(normalized.contour, 0, "slider clamps lower bound");
assert.equal(normalized.keepTexture, false, "toggle respects boolean override");
assert.equal(hasNonDefaultControlValues(portrait, normalized, ""), true, "modified controls mark dirty");
assert.equal(describeSliderLevel(0), "关闭");
assert.equal(describeSliderLevel(25), "轻微");
assert.equal(describeSliderLevel(60), "自然适中");
assert.equal(describeSliderLevel(80), "明显强化");
assert.equal(describeSliderLevel(95), "极致");

const withNote = compileEffectPrompt(portrait, normalized, "保留左眼下方泪痣");
assert.ok(withNote.includes("【补充微调】保留左眼下方泪痣"), "extra note appends cleanly");
assert.ok(!withNote.includes("面部修容"), "zero-valued slider omits disabled instruction");

// 3. Chinese, English & Pinyin fuzzy search + favorites boost
assert.equal(toPinyinInitials("面部精修"), "mbjx");
assert.ok(
  searchEffectPresets({ keyword: "mbjx" }).some((p) => p.id === "head-portrait-refine"),
  "pinyin initials match facial retouch preset"
);
assert.ok(
  searchEffectPresets({ keyword: "hs" })[0]?.id === "legs-cg-black-stockings",
  "pinyin initials prioritize exact hosiery preset"
);
assert.ok(
  searchEffectPresets({ keyword: "tyndall" }).some((p) => p.id === "lighting-tyndall"),
  "English search matches preset"
);
const favOnly = searchEffectPresets({ favoritesOnly: true, favoriteIds: ["lighting-tyndall", "legs-cg-black-stockings"] });
assert.equal(favOnly.length, 2, "favorites filter returns only bookmarked presets");

// 4. Webview integration smoke test (state, storage memory, prompt sync, external override)
const storage = new Map();
let workspaceRenderCount = 0;
let runButtonUpdateCount = 0;
globalThis.window = {
  PixelRunnerModules: {},
  setTimeout: (fn) => {
    fn();
    return 1;
  },
  clearTimeout: () => {}
};
const handlers = new Map();
globalThis.document = {
  body: { classList: { toggle: () => {} } },
  querySelector: () => null,
  addEventListener: (name, fn) => handlers.set(name, fn)
};

await import("../src/webview/state.js");
const stateMod = window.PixelRunnerModules.state;
window.PixelRunnerModules.runtime = {
  isPluginRuntime: () => false,
  escapeHtml: (s) => String(s || ""),
  getById: () => null,
  storageGetItems: async keys => keys.map(k => storage.get(k) ?? null),
  storageGetItem: async (k) => storage.get(k) ?? null,
  storageSetItem: async (k, v) => { storage.set(k, String(v)); }
};
window.PixelRunnerModules.ui = { logToWorkspace: () => {} };
window.PixelRunnerModules.workspace = {
  renderWorkspace: () => { workspaceRenderCount += 1; },
  updateRunButtonState: () => { runButtonUpdateCount += 1; },
  setModalOpen: () => {}
};

await import("../src/webview/third-party-effects.js");
const fx = window.PixelRunnerModules.thirdPartyEffects;

stateMod.state.currentApp = stateMod.getThirdPartyApp();
assert.match(fx.renderInlinePromptDeck("prompt", { showQuickBarWhenEmpty: true }).html, /tp-quick-cat-pill/);
assert.equal(globalThis.PixelRunnerEffectCatalog, undefined);
const scripts = [];
document.createElement = () => ({ remove() {} });
document.head = { appendChild: script => scripts.push(script) };
const firstTry = fx.initialize();
assert.equal(scripts[0].src, "dist/effect-catalog.js");
scripts[0].onerror();
await assert.rejects(firstTry, /effect-catalog/);
storage.set(stateMod.STORAGE_KEYS.THIRD_PARTY_EFFECT_FAVORITES, JSON.stringify(["unknown", EFFECT_PRESETS[1].id]));
const opening = fx.openModal({ categoryId: "hair" });
const latest = fx.openModal({ categoryId: "head" });
assert.equal(scripts.length, 2, "concurrent opens reuse the retry");
await import("../src/webview/effect-catalog-entry.js");
scripts[1].onload();
await Promise.all([opening, latest]);
assert.equal(stateMod.state.thirdPartyEffect.categoryId, "head");
assert.deepEqual(stateMod.state.thirdPartyEffect.favoriteIds, [EFFECT_PRESETS[1].id]);
fx.closeModal();
fx.selectEffectPreset("head-portrait-refine");
assert.equal(stateMod.state.thirdPartyEffect.presetId, "head-portrait-refine");
assert.ok(stateMod.state.formValues.prompt.includes("商业级人像精修"), "selecting preset writes compiled prompt to formValues.prompt");
assert.ok(workspaceRenderCount >= 1, "selecting preset triggers workspace render");

// An inline edit updates the prompt without re-rendering the workspace.
fx.bindActions();
const rendersBeforeEdit = workspaceRenderCount;
handlers.get("input")({ target: { getAttribute: key => key === "data-tp-ctrl-type" ? "extra" : null, value: "retain natural texture" } });
assert.ok(stateMod.state.formValues.prompt.includes("retain natural texture"));
assert.equal(workspaceRenderCount, rendersBeforeEdit);
assert.ok(runButtonUpdateCount > 0, "editing effects refreshes the run button");

// Toggle favorite persists to storage
assert.equal(fx.toggleFavorite("head-portrait-refine"), true);
assert.ok(storage.get(stateMod.STORAGE_KEYS.THIRD_PARTY_EFFECT_FAVORITES).includes("head-portrait-refine"));

// Inline deck renders graphical controls and hides raw textarea in controls mode
const deck = fx.renderInlinePromptDeck();
assert.equal(deck.hideTextarea, true, "controls mode hides raw textarea while keeping DOM value synced");
assert.ok(deck.html.includes("tp-effect-deck"), "renders inline graphical deck");
assert.ok(deck.html.includes("tp-ctrl-range"), "renders slider controls");

// Toggle to raw mode reveals textarea
fx.toggleViewMode();
const rawDeck = fx.renderInlinePromptDeck();
assert.equal(rawDeck.hideTextarea, false, "raw mode reveals editable textarea");

// Manual edit marks override, and clearActiveEffect resets cleanly
fx.markRawPromptEdited("自定义修改后的提示词");
assert.equal(stateMod.state.thirdPartyEffect.manualOverride, true);
fx.clearActiveEffect({ clearPrompt: true });
assert.equal(stateMod.state.thirdPartyEffect.presetId, "");
assert.equal(stateMod.state.formValues.prompt, "");

// External prompt overwrite (e.g., template picker) cleanly unbinds active graphical effect
fx.selectEffectPreset("lighting-tyndall");
stateMod.state.formValues.prompt = "外部模板直接替换的提示词";
const afterExternal = fx.renderInlinePromptDeck();
assert.equal(stateMod.state.thirdPartyEffect.presetId, "", "external prompt replacement unbinds graphical effect");
assert.equal(afterExternal.hideTextarea, false);

// 5. Static HTML & CSS wiring assertions
const [appHtml, appCss] = await Promise.all([
  readFile(path.join(rootDir, "app.html"), "utf8"),
  readAppStyles()
]);
assert.match(appHtml, /id="effectPresetModal"/, "app.html includes effect preset modal");
assert.match(appCss, /\.effect-cat-grid/, "app.css styles 3-column effect category grid");
assert.match(appCss, /\.tp-effect-deck/, "app.css styles inline graphical effect deck");

console.log(`Third-party graphical effects checks passed (${EFFECT_CATEGORIES.length} categories, ${EFFECT_PRESETS.length} presets).`);
