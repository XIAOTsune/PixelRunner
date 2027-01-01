import assert from "node:assert/strict";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webviewDir = path.join(rootDir, "src", "webview");

function createFakeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add(...names) { names.forEach((n) => set.add(n)); },
    remove(...names) { names.forEach((n) => set.delete(n)); },
    toggle(name, force) {
      if (force === undefined) {
        if (set.has(name)) { set.delete(name); return false; }
        set.add(name); return true;
      }
      if (force) { set.add(name); return true; }
      set.delete(name); return false;
    },
    contains(name) { return set.has(name); },
    toString() { return [...set].join(" "); }
  };
}

function createFakeElement(id = "", tagName = "div", attrs = {}) {
  const listeners = new Map();
  const attributes = new Map(Object.entries(attrs));
  const element = {
    id,
    tagName: tagName.toUpperCase(),
    value: "",
    type: attrs.type || "",
    checked: false,
    hidden: Boolean(attrs.hidden),
    disabled: false,
    textContent: "",
    innerHTML: "",
    title: "",
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    children: [],
    parentNode: null,
    classList: createFakeClassList(attrs.classes || []),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    async dispatch(type, event = {}) {
      const ev = {
        type,
        target: element,
        preventDefault() {},
        stopPropagation() {},
        ...event
      };
      for (const fn of listeners.get(type) || []) {
        await fn(ev);
      }
    },
    click() { return element.dispatch("click"); },
    focus() { element.focused = true; },
    scrollIntoView() { element.scrolled = true; },
    getBoundingClientRect() { return { left: 20, top: 20, right: 140, bottom: 44, width: 120, height: 24 }; },
    setAttribute(k, v) { attributes.set(k, String(v)); },
    removeAttribute(k) { attributes.delete(k); },
    getAttribute(k) { return attributes.has(k) ? attributes.get(k) : null; },
    contains(node) { return node === element || element.children.includes(node); },
    closest(selector) {
      if (selector.startsWith("[data-")) {
        const attr = selector.slice(1, -1);
        return attributes.has(attr) ? element : null;
      }
      return null;
    },
    querySelector(selector) {
      if (selector === "[data-api-count]") return element._countChild || null;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === "[data-api-filter]") return element._filterButtons || [];
      return [];
    },
    appendChild(child) {
      child.parentNode = element;
      element.children.push(child);
      return child;
    }
  };
  return element;
}

const [{ outputFiles: [stateBundle] }, { outputFiles: [settingsBundle] }] = await Promise.all([
  build({ entryPoints: [path.join(webviewDir, "state.js")], bundle: true, write: false, format: "iife" }),
  build({ entryPoints: [path.join(webviewDir, "settings.js")], bundle: true, write: false, format: "iife" })
]);

const elements = new Map();
const reg = (id, tag = "div", attrs = {}) => {
  const el = createFakeElement(id, tag, attrs);
  elements.set(id, el);
  return el;
};

const regionButtons = [
  createFakeElement("", "button", { "data-runninghub-region": "cn", classes: ["is-active"] }),
  createFakeElement("", "button", { "data-runninghub-region": "global" })
];
const filterButtons = ["all", "cn", "global"].map((key) => {
  const btn = createFakeElement("", "button", { "data-api-filter": key });
  btn._countChild = createFakeElement("", "small", { "data-api-count": key });
  return btn;
});

reg("runningHubApiCard", "section");
reg("apiProfilesSection", "div", { hidden: true });
const filterBar = reg("apiProfileFilterBar", "div");
filterBar._filterButtons = filterButtons;
reg("apiFilteredActiveNotice", "div", { hidden: true });
const profileList = reg("apiProfileList", "div");
const profileEditor = reg("apiProfileEditor", "div");
reg("apiEditorTitle", "h4");
reg("apiEditorIntro", "p");
reg("runningHubRegionControl", "div");
const keyInput = reg("settingsApiKeyInput", "input", { type: "password" });
const nameInput = reg("settingsApiProfileNameInput", "input", { type: "text" });
const eyeBtn = reg("btnResetSettings", "button");
const addBtn = reg("btnNewApiProfile", "button");
const cancelTopBtn = reg("btnCancelApiProfileTop", "button", { hidden: true });
const cancelBottomBtn = reg("btnCancelApiProfile", "button", { hidden: true });
const saveBtn = reg("btnSaveSettings", "button");
const statusSummary = reg("settingsStatusSummary", "div", { hidden: true });
reg("runningHubInviteCard", "div");
reg("runningHubInviteExpanded", "div");
reg("runningHubInviteCollapsed", "div", { hidden: true });
reg("runningHubInviteCodePill", "span");
reg("runningHubInviteCollapsedText", "span");
reg("accountRechargeActions", "div");
reg("btnAccountRecharge", "button");
const switcherBtn = reg("accountRunningHubRegion", "button");
const switcherPopover = reg("workspaceApiSwitcherPopover", "div", { hidden: true });
const switcherList = reg("workspaceApiSwitcherList", "div");
reg("workspaceApiSwitcherCount", "span");
reg("btnSwitcherAddApi", "button");
reg("btnSwitcherManageApi", "button");
reg("thirdPartyStatusSummary", "div");
const saveThirdPartyBtn = reg("btnSaveThirdPartySettings", "button");
reg("viewSettings", "section");
reg("appMain", "main");

const docListeners = new Map();
const fakeDocument = {
  body: createFakeElement("body", "body"),
  documentElement: createFakeElement("html", "html"),
  getElementById(id) { return elements.get(id) || null; },
  querySelector(selector) {
    if (selector === "[data-third-party-provider].is-active") return null;
    if (selector === "[data-gemini-channel].is-active") return null;
    if (selector === "[data-grs-region].is-active") return null;
    return null;
  },
  querySelectorAll(selector) {
    if (selector === "[data-runninghub-region]") return regionButtons;
    return [];
  },
  addEventListener(type, fn) {
    if (!docListeners.has(type)) docListeners.set(type, []);
    docListeners.get(type).push(fn);
  }
};

const storage = new Map();
const logs = [];
let hydratedCount = 0;
let activeView = "tabWorkspace";
let idCounter = 0;

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const modules = {
  runtime: {
    getById(id) { return elements.get(id) || null; },
    escapeHtml,
    isPluginRuntime() { return false; },
    createId(prefix) { return `${prefix}_${++idCounter}`; },
    readJsonText(raw, fallback) {
      if (!raw) return fallback;
      try { return JSON.parse(raw); } catch { return fallback; }
    },
    setSummaryStatus(el, msg, type) {
      if (!el) return;
      el.textContent = msg;
      el.dataset.status = type;
      el.hidden = false;
    },
    async storageGetItem(k) { return storage.has(k) ? storage.get(k) : null; },
    async storageSetItem(k, v) { storage.set(k, String(v)); },
    async storageGetItems(keys) { return keys.map((k) => (storage.has(k) ? storage.get(k) : null)); },
    readBrowserStorage() { return null; },
    writeBrowserStorage() {}
  },
  ui: {
    logToWorkspace(msg, level) { logs.push({ msg, level }); },
    setActiveView(tab) { activeView = tab; }
  },
  apps: {
    renderAppPickerList() {},
    async hydrateCurrentApp() { hydratedCount += 1; }
  },
  workspace: {
    updateRunButtonState() {},
    renderWorkspace() {},
    renderWorkspaceAccountSummary() {}
  }
};

const sandbox = {
  window: null,
  document: fakeDocument,
  console,
  innerWidth: 380,
  innerHeight: 720,
  setTimeout: (fn) => { fn(); return 1; },
  clearTimeout() {},
  addEventListener() {},
  Event: class { constructor(type) { this.type = type; } },
  CustomEvent: class { constructor(type, opts = {}) { this.type = type; this.detail = opts.detail; } },
  PixelRunnerModules: modules
};
sandbox.window = sandbox;

vm.runInNewContext(stateBundle.text, sandbox);
vm.runInNewContext(settingsBundle.text, sandbox);

modules.settings.bindSettingsActions();
await modules.settings.initializeSettings();

// 1. First-time setup (0 profiles): inline editor open, list hidden, cancel hidden
assert.equal(elements.get("apiProfilesSection").hidden, true);
assert.equal(profileEditor.hidden, false);
assert.equal(addBtn.hidden, true);
assert.equal(cancelTopBtn.hidden, true);
assert.equal(cancelBottomBtn.hidden, true);
assert.match(switcherBtn.innerHTML, /未配置 API/);

// 2. Eye toggle cleanly flips visibility without overwriting status with legacy reset text
await eyeBtn.click();
assert.equal(keyInput.type, "text");
assert.doesNotMatch(statusSummary.textContent, /表单已恢复/);
await eyeBtn.click();
assert.equal(keyInput.type, "password");

// 3. Save first CN profile
keyInput.value = "rh_cn_consumer_0001";
nameInput.value = "国内消费级";
await saveBtn.click();

assert.equal(modules.state.state.apiProfiles.length, 1);
assert.equal(modules.state.state.settings.runningHubRegion, "cn");
assert.equal(modules.state.state.settings.apiKey, "rh_cn_consumer_0001");
assert.equal(elements.get("apiProfilesSection").hidden, false);
assert.equal(profileEditor.hidden, true);
assert.equal(addBtn.hidden, false);
assert.match(profileList.innerHTML, /国内消费级/);
assert.match(profileList.innerHTML, /国内 \.cn/);
assert.match(profileList.innerHTML, /使用中/);
assert.match(switcherBtn.innerHTML, /国内.*国内消费级/);

// 4. Open "+ 新增 API", switch draft region to global, then Cancel -> active CN profile untouched!
await addBtn.click();
assert.equal(profileEditor.hidden, false);
assert.equal(elements.get("apiProfilesSection").hidden, true);
assert.equal(cancelBottomBtn.hidden, false);
await regionButtons[1].click(); // global .ai
assert.equal(modules.state.state.settings.runningHubRegion, "cn", "switching draft region must not mutate active region");
await cancelBottomBtn.click();
assert.equal(profileEditor.hidden, true);
assert.equal(elements.get("apiProfilesSection").hidden, false);
assert.equal(modules.state.state.settings.runningHubRegion, "cn");

// 5. Add second profile in global (.ai)
await addBtn.click();
await regionButtons[1].click();
keyInput.value = "rh_ai_consumer_9999";
nameInput.value = "海外消费级";
await saveBtn.click();

assert.equal(modules.state.state.apiProfiles.length, 2);
assert.equal(modules.state.state.settings.runningHubRegion, "global");
assert.equal(modules.state.state.settings.apiKey, "rh_ai_consumer_9999");
assert.equal(hydratedCount, 1, "switching region on save hydrates apps");
assert.equal(filterButtons[0]._countChild.textContent, "2");
assert.equal(filterButtons[1]._countChild.textContent, "1");
assert.equal(filterButtons[2]._countChild.textContent, "1");
assert.match(switcherBtn.innerHTML, /国际.*海外消费级/);

// 6. Duplicate key in same region is rejected cleanly
await addBtn.click();
await regionButtons[1].click();
keyInput.value = "rh_ai_consumer_9999";
nameInput.value = "重复测试";
await saveBtn.click();
assert.equal(profileEditor.hidden, false, "editor stays open on duplicate error");
assert.match(statusSummary.textContent, /已保存相同的 API Key/);
await cancelTopBtn.click();

// 7. Filter by CN shows filtered-active notice and only CN profile
await filterBar.dispatch("click", { target: filterButtons[1] });
assert.equal(elements.get("apiFilteredActiveNotice").hidden, false);
assert.match(elements.get("apiFilteredActiveNotice").textContent, /海外消费级/);
assert.match(profileList.innerHTML, /国内消费级/);
assert.doesNotMatch(profileList.innerHTML, /海外消费级/);

// 8. Edit inactive CN profile without changing active global profile
const cnProfile = modules.state.state.apiProfiles.find((p) => p.region === "cn");
const globalProfile = modules.state.state.apiProfiles.find((p) => p.region === "global");
await profileList.dispatch("click", {
  target: createFakeElement("", "button", { "data-api-action": "edit", "data-api-profile-id": cnProfile.id })
});
assert.equal(profileEditor.hidden, false);
assert.equal(nameInput.value, "国内消费级");
assert.equal(keyInput.value, "rh_cn_consumer_0001");
nameInput.value = "国内主号";
await saveBtn.click();
assert.equal(modules.state.state.apiProfiles.find((p) => p.id === cnProfile.id).name, "国内主号");
assert.equal(modules.state.state.activeApiProfileId, globalProfile.id, "editing inactive profile keeps active profile unchanged");
assert.equal(modules.state.state.settings.runningHubRegion, "global");

// 9. Workspace quick-switcher popover lists all profiles and switches region + profile in 1 click
await switcherBtn.click();
assert.equal(switcherPopover.hidden, false);
assert.match(switcherList.innerHTML, /海外消费级/);
assert.match(switcherList.innerHTML, /国内主号/);
await switcherList.dispatch("click", {
  target: createFakeElement("", "button", { "data-switcher-profile-id": cnProfile.id })
});
assert.equal(switcherPopover.hidden, true);
assert.equal(modules.state.state.activeApiProfileId, cnProfile.id);
assert.equal(modules.state.state.settings.runningHubRegion, "cn");
assert.equal(hydratedCount, 2);
assert.match(switcherBtn.innerHTML, /国内.*国内主号/);

// 10. Inline delete confirmation protects against accidental deletion
await filterBar.dispatch("click", { target: filterButtons[0] }); // all
await profileList.dispatch("click", {
  target: createFakeElement("", "button", { "data-api-action": "delete-ask", "data-api-profile-id": globalProfile.id })
});
assert.match(profileList.innerHTML, /确认删除「海外消费级」/);
assert.equal(modules.state.state.apiProfiles.length, 2);
await profileList.dispatch("click", {
  target: createFakeElement("", "button", { "data-api-action": "delete-cancel" })
});
assert.doesNotMatch(profileList.innerHTML, /确认删除/);
assert.equal(modules.state.state.apiProfiles.length, 2);
await profileList.dispatch("click", {
  target: createFakeElement("", "button", { "data-api-action": "delete-ask", "data-api-profile-id": globalProfile.id })
});
await profileList.dispatch("click", {
  target: createFakeElement("", "button", { "data-api-action": "delete-confirm", "data-api-profile-id": globalProfile.id })
});
assert.equal(modules.state.state.apiProfiles.length, 1);
assert.equal(modules.state.state.activeApiProfileId, cnProfile.id);

// 11. Saving third-party settings does not touch committed RunningHub profiles
keyInput.value = "unsaved-draft-should-be-ignored";
await saveThirdPartyBtn.click();
assert.equal(modules.state.state.settings.apiKey, "rh_cn_consumer_0001");
assert.equal(modules.state.state.apiProfiles.length, 1);

// 12. Switcher "Add API" navigates to settings and opens create editor
await switcherBtn.click();
await elements.get("btnSwitcherAddApi").click();
assert.equal(activeView, "tabSettings");
assert.equal(profileEditor.hidden, false);
assert.equal(keyInput.value, "");

console.log("Multi-API profiles UI & workspace quick-switcher tests passed.");
