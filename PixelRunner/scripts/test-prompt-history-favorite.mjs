import assert from "node:assert/strict";
let idSequence = 0;

const persisted = new Map();
persisted.set("prompt-bundles", JSON.stringify([
  { id: "builtin", name: "内置资料包", builtin: true, content: "" }
]));
const savedTemplate = { id: "template-1" };
const templateCalls = [];
const historyRecord = {
  id: "history-1",
  appId: "app-1",
  appName: "测试应用",
  fieldKey: "prompt",
  fieldLabel: "提示词",
  content: "完整提示词内容",
  createdAt: 100,
  lastUsedAt: 200
};
const badge = { textContent: "" };
const status = { textContent: "" };
const list = { innerHTML: "", parentElement: { classList: { add() {} } } };
const pickerList = { innerHTML: "" };
const pickerStats = { textContent: "" };
const managerList = { innerHTML: "" };
const managerSummary = { textContent: "" };

const modules = {
  state: {
    STORAGE_KEYS: {
      PROMPT_HISTORY: "prompt-history",
      PROMPT_TEMPLATES: "prompt-templates",
      PROMPT_TEMPLATE_CATEGORIES: "prompt-template-categories",
      PROMPT_BUNDLES: "prompt-bundles",
      ACTIVE_PROMPT_BUNDLE: "active-prompt-bundle"
    },
    DEFAULT_TEMPLATE_CATEGORY_ID: "default",
    DEFAULT_TEMPLATE_CATEGORY_NAME: "默认分类",
    RUNNINGHUB_REGIONS: { CN: "cn", GLOBAL: "global" },
    normalizeAppList(apps) { return Array.isArray(apps) ? apps : []; },
    normalizeRunningHubRegion(region) { return region === "global" ? "global" : "cn"; },
    state: {
      promptHistory: [],
      currentApp: null,
      apps: [],
      quickEntries: [],
      activePromptBundleId: "builtin",
      activePromptBundleName: "内置资料包",
      templates: [],
      templateCategories: [{ id: "default", name: "默认分类" }],
      templateManagerCategoryId: "default",
      templatePicker: { categoryId: "default", selectedIds: [] }
    },
    fuzzyMatchText(text, keyword) {
      return String(text || "").toLowerCase().includes(String(keyword || "").trim().toLowerCase());
    },
    resolveAppId() { return ""; },
    normalizeTemplateRecord(template, index = 0) {
      if (!template || !template.title || !String(template.content || "").trim()) return null;
      return { ...template, createdAt: template.createdAt || 100 + index, updatedAt: template.updatedAt || 100 + index, favorite: template.favorite === true };
    },
    normalizeTemplateCategoryList(categories, templates = []) {
      const items = Array.isArray(categories) ? categories.slice() : [];
      if (!items.some((item) => item.id === "default")) items.unshift({ id: "default", name: "默认分类" });
      templates.forEach((item) => {
        const id = String(item.categoryId || "default");
        if (!items.some((category) => String(category.id) === id)) items.push({ id, name: "测试分类" });
      });
      return items;
    }
  },
  runtime: {
    createId(prefix) { return `${prefix}-generated-${++idSequence}`; },
    isPluginRuntime() { return false; },
    async storageGetItem(key) {
      if (persisted.has(key)) return persisted.get(key);
      return key === "prompt-history" ? JSON.stringify([historyRecord]) : null;
    },
    async storageSetItem(key, value) { persisted.set(key, value); },
    async backupWorkspaceFromState() {},
    readJsonText(value, fallback) { try { return JSON.parse(value); } catch { return fallback; } },
    escapeHtml(value) { return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); },
    getById(id) {
      return ({
        promptHistorySettingsSummary: badge,
        promptHistorySettingsStatus: status,
        promptHistorySettingsList: list,
        templatePickerList: pickerList,
        templatePickerStats: pickerStats,
        savedTemplatesList: managerList,
        savedTemplatesSummary: managerSummary
      })[id] || null;
    },
    setSummaryStatus(element, message) { if (element) element.textContent = message; }
  },
  templates: {
    async savePromptHistoryToDefaultCategory(item) {
      templateCalls.push(["save", item.id]);
      return { template: savedTemplate, owned: true, previousFavorite: false };
    },
    async removePromptHistoryTemplate(item) { templateCalls.push(["remove", item.id, item.savedTemplateId]); }
  },
  ui: { logToWorkspace() {} }
};

globalThis.window = { PixelRunnerModules: modules };
await import("../src/webview/prompt-history.js");
await modules.promptHistory.initialize();

const item = modules.state.state.promptHistory[0];
assert.equal(item.savedAsTemplate, false);
await modules.promptHistory.toggleSavedTemplate(item.id);
assert.equal(item.savedAsTemplate, true);
assert.equal(item.savedTemplateId, "template-1");
assert.equal(item.savedTemplateOwned, true);
assert.match(list.innerHTML, /aria-pressed="true"/);
assert.doesNotMatch(list.innerHTML, /disabled/);

await modules.promptHistory.toggleSavedTemplate(item.id);
const unstarredItem = modules.state.state.promptHistory[0];
assert.equal(unstarredItem.savedAsTemplate, false);
assert.equal(unstarredItem.savedTemplateId, "");
assert.deepEqual(templateCalls, [["save", "history-1"], ["remove", "history-1", "template-1"]]);
assert.match(list.innerHTML, /aria-pressed="false"/);
assert.equal(JSON.parse(persisted.get("prompt-history"))[0].savedAsTemplate, false);

await import("../src/webview/templates.js");
modules.state.state.promptHistory = [];
const createdFavorite = await modules.templates.savePromptHistoryToDefaultCategory({ id: "history-created", appName: "测试应用", fieldLabel: "提示词", content: "由历史新建的模板" });
assert.equal(createdFavorite.owned, true);
assert.equal(createdFavorite.template.source, "prompt-history");
assert.equal(modules.state.state.templates.length, 1);
await modules.templates.removePromptHistoryTemplate({ id: "history-created", content: "由历史新建的模板", savedTemplateId: createdFavorite.template.id, savedTemplateOwned: true });
assert.equal(modules.state.state.templates.length, 0);

const sharedFavorite = await modules.templates.savePromptHistoryToDefaultCategory({ id: "history-owner", appName: "测试应用", fieldLabel: "提示词", content: "被两条历史引用的模板" });
modules.state.state.promptHistory = [
  { id: "history-owner", content: "被两条历史引用的模板", savedAsTemplate: true, savedTemplateId: sharedFavorite.template.id, savedTemplateOwned: true },
  { id: "history-secondary", content: "被两条历史引用的模板", savedAsTemplate: true, savedTemplateId: sharedFavorite.template.id, savedTemplateOwned: false }
];
await modules.templates.removePromptHistoryTemplate(modules.state.state.promptHistory[0]);
assert.equal(modules.state.state.templates.length, 1);
modules.state.state.promptHistory[0].savedAsTemplate = false;
await modules.templates.removePromptHistoryTemplate(modules.state.state.promptHistory[1]);
assert.equal(modules.state.state.templates.length, 0);

modules.state.state.templates = [{ id: "existing-template", title: "已有模板", content: "本来未收藏", categoryId: "default", favorite: false }];
const existingFavorite = await modules.templates.savePromptHistoryToDefaultCategory({ id: "history-existing", appName: "测试应用", fieldLabel: "提示词", content: "本来未收藏" });
assert.equal(existingFavorite.owned, false);
assert.equal(existingFavorite.previousFavorite, false);
assert.equal(modules.state.state.templates[0].favorite, true);
await modules.templates.removePromptHistoryTemplate({ id: "history-existing", content: "本来未收藏", savedTemplateId: existingFavorite.template.id, savedTemplateOwned: false, savedTemplatePreviousFavorite: false });
assert.equal(modules.state.state.templates.length, 1);
assert.equal(modules.state.state.templates[0].favorite, false);

modules.state.state.templates[0].favorite = true;
const preexistingFavorite = await modules.templates.savePromptHistoryToDefaultCategory({ id: "history-pre-favorite", appName: "测试应用", fieldLabel: "提示词", content: "本来未收藏" });
assert.equal(preexistingFavorite.previousFavorite, true);
await modules.templates.removePromptHistoryTemplate({ id: "history-pre-favorite", content: "本来未收藏", savedTemplateId: preexistingFavorite.template.id, savedTemplateOwned: false, savedTemplatePreviousFavorite: true });
assert.equal(modules.state.state.templates[0].favorite, true);

// All-category preset search regression test (picker + manager)
{
  modules.state.state.templateCategories = [
    { id: "default", name: "默认分类" },
    { id: "portrait", name: "人像精修" },
    { id: "lighting", name: "光影氛围" }
  ];
  modules.state.state.templates = [
    { id: "tpl-a", title: "清透肌肤", content: "保留毛孔质感", categoryId: "portrait", favorite: false },
    { id: "tpl-b", title: "电影逆光", content: "金色轮廓光影", categoryId: "lighting", favorite: false },
    { id: "tpl-c", title: "基础扩图", content: "自然延展背景", categoryId: "default", favorite: false }
  ];
  modules.state.state.templatePicker = { categoryId: "default", keyword: "", selectedIds: [], mode: "single", maxSelection: 1 };
  modules.templates.renderTemplatePickerList();
  assert.match(pickerList.innerHTML, /基础扩图/);
  assert.doesNotMatch(pickerList.innerHTML, /电影逆光/, "without search keyword, picker shows only active category");

  modules.state.state.templatePicker.keyword = "逆光";
  modules.templates.renderTemplatePickerList();
  assert.match(pickerList.innerHTML, /电影逆光/, "picker search matches presets across all categories");
  assert.match(pickerList.innerHTML, /光影氛围/, "picker search shows matched preset category name");
  assert.match(pickerStats.textContent, /全部分类 · 1 \/ 3/);

  modules.state.state.templatePicker.keyword = "人像精修";
  modules.templates.renderTemplatePickerList();
  assert.match(pickerList.innerHTML, /清透肌肤/, "picker search also matches category name across all categories");

  modules.state.state.templateManagerCategoryId = "default";
  modules.state.state.templateManagerKeyword = "毛孔";
  modules.templates.renderSavedTemplatesList();
  assert.match(managerList.innerHTML, /清透肌肤/, "manager search matches presets across all categories");
  assert.match(managerSummary.textContent, /全部分类：1 \/ 3 条/);
}

delete globalThis.window;
console.log("Prompt history favorite toggle tests passed.");
