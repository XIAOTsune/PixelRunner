import assert from "node:assert/strict";

const storage = new Map();
const hostCalls = [];
const logs = [];
const elements = new Map();

globalThis.Image = class FakeImage {
  constructor() {
    this.naturalWidth = 32;
    this.naturalHeight = 32;
    this.width = 32;
    this.height = 32;
  }
  set src(v) {
    this._src = v;
    queueMicrotask(() => this.onload && this.onload());
  }
};

globalThis.document = {
  body: { classList: { toggle: () => {} } },
  getElementById: (id) => elements.get(id) || null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      fillStyle: "",
      globalCompositeOperation: "source-over",
      drawImage: () => {},
      fillRect: () => {},
      getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      putImageData: () => {}
    }),
    toDataURL: (mime = "image/png") => `data:${mime};base64,dGVzdA==`
  })
};

const activeTimeouts = new Set();
const activeIntervals = new Set();

globalThis.window = {
  setTimeout: (fn, ms) => {
    const t = setTimeout(() => { activeTimeouts.delete(t); fn(); }, ms);
    if (typeof t.unref === "function") t.unref();
    activeTimeouts.add(t);
    return t;
  },
  clearTimeout: (t) => { activeTimeouts.delete(t); clearTimeout(t); },
  setInterval: (fn, ms) => {
    const t = setInterval(fn, ms);
    if (typeof t.unref === "function") t.unref();
    activeIntervals.add(t);
    return t;
  },
  clearInterval: (t) => { activeIntervals.delete(t); clearInterval(t); },
  PixelRunnerModules: {
    runtime: {
      createId: (prefix = "id") => `${prefix}-${Math.random().toString(36).slice(2, 8)}`,
      escapeHtml: (value) => String(value ?? ""),
      getById: (id) => elements.get(id) || null,
      isPluginRuntime: () => true,
      readJsonText: (raw, fallback) => {
        try {
          return raw ? JSON.parse(raw) : fallback;
        } catch (_) {
          return fallback;
        }
      },
      storageGetItem: async (key) => (storage.has(key) ? storage.get(key) : null),
      storageSetItem: async (key, value) => { storage.set(key, String(value)); },
      callHost: async (method, args = []) => {
        hostCalls.push({ method, args });
        if (method === "photoshop.getActiveDocumentInfo") {
          return {
            ok: true,
            hasActiveDocument: true,
            documentId: 7,
            title: "Poster.psd",
            width: 1000,
            height: 1000,
            selectionBounds: { left: 10, top: 20, right: 310, bottom: 320 }
          };
        }
        if (method === "photoshop.captureDocumentPreview") {
          return {
            ok: true,
            kind: "captured-document-image",
            source: "photoshop-document",
            documentId: 7,
            document: {
              ok: true,
              hasActiveDocument: true,
              documentId: 7,
              title: "Poster.psd",
              width: 1000,
              height: 1000,
              selectionBounds: { left: 10, top: 20, right: 310, bottom: 320 }
            },
            selectionBounds: { left: 10, top: 20, right: 310, bottom: 320 },
            capturedFromSelection: true,
            width: 300,
            height: 300,
            originalWidth: 300,
            originalHeight: 300,
            mimeType: "image/jpeg",
            dataUrl: "data:image/jpeg;base64,Y2FwdHVyZQ==",
            base64: "Y2FwdHVyZQ==",
            uploadMimeType: "image/jpeg",
            uploadDataUrl: "data:image/jpeg;base64,Y2FwdHVyZQ==",
            uploadBase64: "Y2FwdHVyZQ==",
            uploadWidth: 300,
            uploadHeight: 300,
            uploadBytes: 1024
          };
        }
        if (method === "thirdPartyGemini.submitTask" || method === "thirdPartyGrs.submitTask") {
          return { taskId: "tp-task-1", status: "running" };
        }
        return { ok: true };
      }
    },
    ui: {
      logToWorkspace: (msg, level) => logs.push({ msg, level })
    },
    templates: {
      getTextLength: (text) => String(text || "").length,
      getTailPreview: (text) => String(text || "").slice(-10),
      PROMPT_WARN_CHARS: 2000
    }
  }
};

await import("../src/webview/state.js");
await import("../src/webview/selection-mask.js");
await import("../src/webview/quick-entries.js");
await import("../src/webview/workspace.js");

const modules = globalThis.window.PixelRunnerModules;
const { state: appState, normalizeThirdPartySettings, getThirdPartyProviderDescriptor, getThirdPartyApp } = modules.state;
const { quickEntries, workspace } = modules;

// 1. Legacy RunningHub entry normalization compatibility (no provider field)
const legacyRh = quickEntries.normalizeQuickEntryRecord({
  id: "q-legacy",
  title: "老快捷入口",
  appRef: { savedAppId: "app-1", appId: "12345", appName: "老应用" },
  inputValues: { prompt: "hello" },
  imageBindings: [{ inputKey: "image" }]
});
assert.equal(legacyRh.provider, "runninghub");
assert.equal(legacyRh.appRef.appId, "12345");
assert.equal(legacyRh.thirdParty, undefined);

// 2. Third-party entry normalization: no appRef required, never retains apiKey
const normalizedTp = quickEntries.normalizeQuickEntryRecord({
  id: "q-tp-1",
  title: "Aji 精修",
  provider: "thirdParty",
  thirdParty: {
    provider: "gemini",
    channelId: "aji",
    channelLabel: "阿吉 Aji",
    model: "gemini-3.1-flash-image-preview",
    mode: "",
    aspectRatio: "16:9",
    aspectRatioCustom: "",
    resolution: "2K",
    apiKey: "sk-MUST-NOT-BE-STORED"
  },
  inputValues: { prompt: "cinematic lighting", mainImage: { dataUrl: "data:image/jpeg;base64,ignored" } },
  imageBindings: [{ inputKey: "mainImage" }]
});
assert.equal(normalizedTp.provider, "thirdParty");
assert.equal(normalizedTp.appRef, undefined);
assert.equal(normalizedTp.thirdParty.provider, "gemini");
assert.equal(normalizedTp.thirdParty.channelId, "aji");
assert.equal(normalizedTp.thirdParty.model, "gemini-3.1-flash-image-preview");
assert.equal(normalizedTp.thirdParty.resolution, "2K");
assert.equal("apiKey" in normalizedTp.thirdParty, false, "thirdParty record must never store apiKey");
assert.equal(normalizedTp.inputValues.mainImage, undefined, "image assets stripped from inputValues");
assert.equal(normalizedTp.inputValues.prompt, "cinematic lighting");

// Invalid thirdParty records are rejected
assert.equal(quickEntries.normalizeQuickEntryRecord({ title: "bad", provider: "thirdParty", thirdParty: { provider: "gemini" } }), null);
assert.equal(quickEntries.normalizeQuickEntryRecord({ title: "bad", provider: "thirdParty", thirdParty: { provider: "other", model: "x" } }), null);

// 3. Configure two channels (Gemini Momo + GRS) and create a quick entry locked to Gemini Momo
appState.settings.apiKey = ""; // RunningHub API Key intentionally empty!
appState.thirdPartySettings = normalizeThirdPartySettings({
  provider: "gemini",
  grs: {
    region: "cn",
    apiKey: "grs-secret-key",
    selectedModel: "gpt-image-2",
    aspectRatio: "auto",
    resolution: "1K"
  },
  gemini: {
    channelId: "momo",
    channels: {
      aji: {
        apiKey: "",
        selectedModel: "gemini-2.5-flash-image"
      },
      momo: {
        apiKey: "momo-secret-key",
        apiUrl: "https://api.momofast.com",
        selectedModel: "gemini-3.1-flash-image-preview",
        imageModels: ["gemini-3.1-flash-image-preview", "gemini-2.5-flash-image"]
      }
    }
  }
});

// Verify getThirdPartyProviderDescriptor override works without mutating global state
const overrideMomo = getThirdPartyProviderDescriptor(appState.thirdPartySettings, { provider: "gemini", channelId: "momo" });
assert.equal(overrideMomo.id, "gemini");
assert.equal(overrideMomo.channelId, "momo");
assert.equal(overrideMomo.config.apiKey, "momo-secret-key");
const overrideUnknown = getThirdPartyProviderDescriptor(appState.thirdPartySettings, { provider: "gemini", channelId: "unknown-channel" });
assert.equal(overrideUnknown.exists, false);
assert.equal(overrideUnknown.config.apiKey, "");

// Create quick entry from current third-party app (Momo)
appState.currentApp = getThirdPartyApp();
appState.formValues = {
  prompt: "studio portrait retouch",
  model: "gemini-3.1-flash-image-preview",
  aspectRatio: "3:4",
  resolution: "4K",
  mainImage: { dataUrl: "data:image/jpeg;base64,old" }
};
const createdEntry = await quickEntries.createFromCurrentApp("墨墨人像精修");
assert.equal(createdEntry.provider, "thirdParty");
assert.equal(createdEntry.thirdParty.provider, "gemini");
assert.equal(createdEntry.thirdParty.channelId, "momo");
assert.equal(createdEntry.thirdParty.model, "gemini-3.1-flash-image-preview");
assert.equal(createdEntry.thirdParty.aspectRatio, "3:4");
assert.equal(createdEntry.thirdParty.resolution, "4K");
assert.equal(createdEntry.inputValues.prompt, "studio portrait retouch");
assert.equal(createdEntry.imageBindings[0].inputKey, "mainImage");

// Card subtitle displays "第三方 · Gemini · 墨墨 Momo · gemini-3.1-flash-image-preview"
const panelHtml = workspace.renderQuickEntriesPanel();
assert.match(panelHtml, /第三方 · Gemini · 墨墨 Momo · gemini-3\.1-flash-image-preview/);

// 4. Switch global third-party settings to GRS (different provider & model), then run the locked Momo quick entry!
appState.thirdPartySettings.provider = "grs";
appState.thirdPartySettings.gemini.channelId = "aji";
const globalSnapshotBefore = JSON.stringify(appState.thirdPartySettings);

const runResult = await workspace.runQuickEntry(createdEntry.id);
assert.equal(runResult.payload.provider, "gemini", "uses locked provider instead of current global GRS");
assert.equal(runResult.payload.channelId, "momo", "uses locked channelId instead of current global Aji");
assert.equal(runResult.payload.apiKey, "momo-secret-key", "uses locked channel API key");
assert.equal(runResult.payload.config.selectedModel, "gemini-3.1-flash-image-preview", "uses locked model");
assert.equal(runResult.payload.inputs.model, "gemini-3.1-flash-image-preview");
assert.equal(runResult.payload.inputs.aspectRatio, "3:4");
assert.equal(runResult.payload.inputs.resolution, "4K");
assert.equal(runResult.payload.inputs.prompt, "studio portrait retouch");
assert.equal(runResult.payload.inputs.mainImage.dataUrl, "data:image/jpeg;base64,Y2FwdHVyZQ==");
assert.equal(runResult.payload.appName, "墨墨人像精修");
assert.equal(
  JSON.stringify(appState.thirdPartySettings),
  globalSnapshotBefore,
  "running a locked third-party quick entry must NOT mutate global thirdPartySettings"
);

// 5. Missing API Key on locked channel throws clear error
const ajiNoKeyEntry = quickEntries.normalizeQuickEntryRecord({
  id: "q-aji-nokey",
  title: "阿吉无 Key 入口",
  provider: "thirdParty",
  thirdParty: {
    provider: "gemini",
    channelId: "aji",
    channelLabel: "阿吉 Aji",
    model: "gemini-2.5-flash-image",
    aspectRatio: "auto",
    resolution: "1K"
  },
  inputValues: { prompt: "test" },
  imageBindings: [{ inputKey: "mainImage" }]
});
appState.quickEntries.push(ajiNoKeyEntry);
// Wait for run cooldown to avoid triggering cooldown error first (use fresh Date.now offset)
const realDateNow = Date.now;
Date.now = () => realDateNow() + 10000;
try {
  await assert.rejects(
    () => workspace.runQuickEntry(ajiNoKeyEntry.id),
    /快捷入口锁定的 阿吉 Aji 未配置 API Key，请在第三方支持中配置/
  );
} finally {
  Date.now = realDateNow;
}

// 6. Export/import preserves thirdParty fields and never contains any API Key
const imported = quickEntries.mergeImportedQuickEntries([
  {
    ...createdEntry,
    id: "imported-id-1",
    title: "导入的第三方入口"
  }
]);
const importedEntry = imported.entries.find((e) => e.title === "导入的第三方入口");
assert.ok(importedEntry);
assert.equal(importedEntry.provider, "thirdParty");
assert.equal(importedEntry.thirdParty.channelId, "momo");
assert.equal(importedEntry.thirdParty.model, "gemini-3.1-flash-image-preview");
const serializedExport = JSON.stringify(imported.entries);
assert.doesNotMatch(serializedExport, /momo-secret-key|grs-secret-key|apiKey/i, "exported quick entries must not contain API keys");

// 7. Banana 3 quick entry preserves 8K & background, and switching away clamps 8K cleanly
appState.thirdPartySettings = normalizeThirdPartySettings({
  provider: "gemini",
  gemini: {
    channelId: "maiguang",
    channels: {
      maiguang: {
        apiKey: "mg-secret-key",
        selectedModel: "H原生-nano-banana-3",
        imageModels: ["H原生-nano-banana-3", "AS原生-gemini-3-pro-image-preview"]
      }
    }
  }
});
appState.currentApp = getThirdPartyApp();
appState.formValues = {
  prompt: "transparent sticker",
  model: "H原生-nano-banana-3",
  aspectRatio: "auto",
  resolution: "8K",
  background: "transparent"
};
const b3Entry = await quickEntries.createFromCurrentApp("麦光 Banana3 透明 8K");
assert.equal(b3Entry.thirdParty.resolution, "8K");
assert.equal(b3Entry.thirdParty.background, "transparent");
workspace.updateThirdPartyDynamicOptions("AS原生-gemini-3-pro-image-preview");
assert.equal(appState.formValues.resolution, "1K", "switching away from Banana 3 clamps 8K back to 1K");
assert.equal(appState.currentApp.inputs.find((i) => i.key === "background"), undefined);

// KZ and Momo use one paid request, without changing the global batch preference.
appState.settings.batchDrawCount = 4;
appState.workspaceMode = "app";
const quickBar = {};
elements.set("workspaceQuickBar", quickBar);
workspace.updateThirdPartyDynamicOptions("KZ-gemini-nano-banana-3");
assert.equal(appState.formValues.layer, false);
assert.equal(appState.formValues.layer_max_count, "4");
appState.formValues.layer = true;
workspace.renderRunQuickBar();
assert.match(quickBar.innerHTML, /quick-cycle-batch"\s+disabled.*[\s\S]*×1/);
const kzEntry = await quickEntries.createFromCurrentApp("KZ 分层");
assert.equal(kzEntry.thirdParty.layer, true);
assert.equal(kzEntry.thirdParty.layer_max_count, "4");
appState.formValues.layer = false;
workspace.renderRunQuickBar();
assert.match(quickBar.innerHTML, /×4/);

const key = modules.state.STORAGE_KEYS.MOMO_PENDING_TASKS;
const momo = { apiKey: "momo-secret-key", selectedModel: "midjourney", imageModels: ["midjourney"] };
appState.thirdPartySettings = normalizeThirdPartySettings({
  provider: "gemini", gemini: { channelId: "momo", channels: { momo } }
});
appState.currentApp = getThirdPartyApp();
appState.formValues = {
  ...modules.state.buildDefaultFormValues(appState.currentApp),
  model: "midjourney", prompt: "private prompt", speed: "fast", seed: 0,
  imageUrls: "https://assets.example/secret", splitGrid: "split", mode: "turbo", mainImage: { url: "stale" }
};
workspace.renderRunQuickBar();
assert.match(quickBar.innerHTML, /quick-cycle-batch"\s+disabled.*[\s\S]*×1/);
assert.equal(appState.settings.batchDrawCount, 4);
const mjEntry = await quickEntries.createFromCurrentApp("Momo MJ");
assert.equal(mjEntry.thirdParty.speed, "fast");
assert.equal(mjEntry.inputValues.seed, 0);
const legacyMj = quickEntries.normalizeQuickEntryRecord({
  ...mjEntry, thirdParty: { ...mjEntry.thirdParty, model: "mj_imagine" }
});
assert.equal(legacyMj.thirdParty.model, "midjourney");
const mjPayload = workspace.buildThirdPartyRunPayload();
assert.equal(mjPayload.inputs.splitGrid, undefined);
assert.equal(mjPayload.inputs.mode, undefined);
assert.equal(mjPayload.inputs.mainImage, undefined);
elements.delete("workspaceQuickBar");

// Exercise the workbench with a simulated clock, including backoff and resuming after restart.
const timers = new Map();
window.setTimeout = (fn, ms) => { timers.set(fn, ms); return fn; };
window.clearTimeout = fn => timers.delete(fn);
const settle = () => new Promise(resolve => setImmediate(resolve));
const runTimer = async ms => {
  const fn = [...timers.keys()].find(callback => timers.get(callback) === ms);
  assert.ok(fn, "expected timer " + ms + "ms");
  timers.delete(fn);
  await fn();
  await settle();
};
const outputs = [1, 2, 3, 4].map(i => ({ dataUrl: "data:image/png;base64," + i }));
const gallery = [];
modules.resultGallery = { addTaskResults: items => gallery.push(...items) };
const statusCalls = [];
let submitCount = 0;
let status = { status: "PENDING", stillRunning: true, progress: "0%" };
modules.runtime.callHost = async (method, [args]) => {
  if (method.endsWith(".fetchAccountStatus")) return { ok: true };
  if (method === "thirdParty.gemini.submitTask") {
    submitCount += 1;
    return { taskId: "task_momo" };
  }
  if (method === "thirdParty.gemini.fetchTaskStatus") {
    statusCalls.push(args);
    if (status instanceof Error) throw status;
    return status;
  }
  throw new Error("Unexpected call " + method);
};
appState.runningTasks = [];
appState.settings.maxConcurrentTasks = 4;
appState.settings.autoReturnToPhotoshop = true;
const current = () => appState.runningTasks.find(task => task.taskId === "task_momo");
workspace.enqueueRunTaskFlow(mjPayload);
workspace.flushQueuedTasks();
await settle();
assert.equal(current()?.status, "queued", JSON.stringify(logs.slice(-3)));
const snapshot = storage.get(key);
assert.equal(JSON.parse(snapshot)[0].taskId, "task_momo");
assert.doesNotMatch(snapshot, /secret|prompt|imageUrls|apiKey/i);
appState.thirdPartySettings.gemini.channelId = "aji";
status = Object.assign(new Error("limited"), { httpStatus: 429 });
await runTimer(3000);
status = { status: "IN_PROGRESS", stillRunning: true, progress: "37%" };
await runTimer(6000);
assert.match(current().detail, /37%/);
assert.match(workspace.renderRunningTaskList([current()]), /停止查询/);
assert.match(workspace.getRunningHubProgressMarkup(current()), /aria-valuenow="37"/);
workspace.pauseMomoTask("task_momo");
assert.equal(current().status, "query-paused");
assert.match(workspace.renderRunningTaskList([current()]), /继续查询/);
assert.doesNotMatch(workspace.renderRunningTaskList([current()]), /已取消/);
assert.ok(![...timers.values()].includes(3000));
workspace.clearCompletedRunningTasks();
assert.ok(current(), "paused tasks survive clearing completed cards");
workspace.deleteRunningTask("task_momo");
await settle();
assert.deepEqual(JSON.parse(storage.get(key)), []);
storage.set(key, snapshot);
await workspace.restorePendingMomoTasks();
assert.equal(current().status, "query-paused");
assert.equal(current().apiKey, "");
status = { status: "SUCCESS", dataUrl: outputs[0].dataUrl, outputs };
workspace.resumeMomoTask("task_momo");
workspace.resumeMomoTask("task_momo");
await settle();
assert.equal(current().status, "succeeded", current().detail);
assert.deepEqual(gallery.map(item => item.outputIndex), [0, 1, 2, 3]);
assert.ok(gallery.every(item => !item.returned));
assert.equal(submitCount, 1);
assert.equal(statusCalls.length, 4);
assert.ok(statusCalls.every(args => args.taskId === "task_momo" && args.config.selectedModel === "midjourney" &&
  args.config.apiKey === "momo-secret-key" && args.config.channelId === "momo"));
assert.ok(statusCalls.every(args => !args.inputs && !args.app));
assert.deepEqual(JSON.parse(storage.get(key)), []);
workspace.deleteRunningTask("task_momo");
storage.set(key, snapshot);
await workspace.restorePendingMomoTasks();
status = { status: "PENDING", stillRunning: true };
workspace.resumeMomoTask("task_momo");
await settle();
for (let i = 1; i < 200; i += 1) await runTimer(3000);
assert.equal(current().status, "query-paused");
assert.match(current().detail, /200/);
assert.ok(![...timers.values()].includes(3000));
status = { status: "FAILED", failed: true, message: "model unavailable" };
workspace.resumeMomoTask("task_momo");
await settle();
assert.equal(current().status, "failed");
assert.match(current().detail, /model unavailable/);
assert.deepEqual(JSON.parse(storage.get(key)), []);
assert.equal(submitCount, 1);

for (const t of activeTimeouts) clearTimeout(t);
for (const t of activeIntervals) clearInterval(t);

console.log("Third-party quick entry tests passed.");
