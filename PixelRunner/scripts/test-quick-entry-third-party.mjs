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

for (const t of activeTimeouts) clearTimeout(t);
for (const t of activeIntervals) clearInterval(t);

console.log("Third-party quick entry tests passed.");
