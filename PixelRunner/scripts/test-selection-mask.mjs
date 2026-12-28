import assert from "node:assert/strict";

const elements = new Map();
const hostCalls = [];
const logs = [];
const storage = new Map();

function createMockCanvas() {
  let width = 0;
  let height = 0;
  let lastImageData = null;
  const ops = [];
  const context = {
    fillStyle: "",
    globalCompositeOperation: "source-over",
    drawImage: (...args) => ops.push(["drawImage", args.length]),
    fillRect: (...args) => ops.push(["fillRect", context.fillStyle, ...args]),
    getImageData: (_x, _y, w, h) => {
      const data = new Uint8ClampedArray(w * h * 4);
      // Paint a small centered white square inside the mask
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const inside = x >= Math.floor(w / 4) && x < Math.floor((w * 3) / 4) &&
            y >= Math.floor(h / 4) && y < Math.floor((h * 3) / 4);
          const idx = (y * w + x) * 4;
          data[idx] = inside ? 255 : 0;
          data[idx + 1] = inside ? 255 : 0;
          data[idx + 2] = inside ? 255 : 0;
          data[idx + 3] = inside ? 255 : 0;
        }
      }
      return { data, width: w, height: h };
    },
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData: (imageData) => {
      lastImageData = imageData;
      ops.push(["putImageData", imageData.width, imageData.height]);
    }
  };
  return {
    get width() { return width; },
    set width(v) { width = v; },
    get height() { return height; },
    set height(v) { height = v; },
    ops,
    get lastImageData() { return lastImageData; },
    getContext: () => context,
    toDataURL: (mimeType = "image/png") =>
      mimeType === "image/jpeg"
        ? "data:image/jpeg;base64,bWFza2VkUHJldmlldw=="
        : "data:image/png;base64,cGxhY2VtZW50TWFzaw=="
  };
}

const createdCanvases = [];

globalThis.Image = class FakeImage {
  constructor() {
    this.naturalWidth = 32;
    this.naturalHeight = 32;
    this.width = 32;
    this.height = 32;
  }
  set src(value) {
    this._src = value;
    queueMicrotask(() => {
      if (this.onload) this.onload();
    });
  }
  get src() {
    return this._src;
  }
};

globalThis.document = {
  body: { classList: { toggle: () => {} } },
  getElementById: (id) => elements.get(id) || null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: (tagName) => {
    assert.equal(tagName, "canvas");
    const canvas = createMockCanvas();
    createdCanvases.push(canvas);
    return canvas;
  }
};

let pluginRuntime = true;
let blendMatchUnlocked = true;
let blendMatchSettings = {
  mode: "natural",
  totalStrength: 64,
  luminanceStrength: 70,
  colorStrength: 68,
  saturationStrength: 20,
  contrastStrength: 15,
  featherRadius: 72,
  alignmentEnabled: true,
  autoEnabled: false
};

globalThis.window = {
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  PixelRunnerModules: {
    runtime: {
      createId: (prefix = "id") => `${prefix}-1`,
      escapeHtml: (value) => String(value ?? ""),
      getById: (id) => elements.get(id) || null,
      isPluginRuntime: () => pluginRuntime,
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
            documentId: 42,
            title: "Demo.psd",
            width: 1200,
            height: 800,
            selectionBounds: { left: 100, top: 120, right: 500, bottom: 420 }
          };
        }
        if (method === "photoshop.captureDocumentPreview") {
          return {
            ok: true,
            kind: "captured-document-image",
            source: "photoshop-document",
            documentId: 42,
            document: {
              ok: true,
              hasActiveDocument: true,
              documentId: 42,
              title: "Demo.psd",
              width: 1200,
              height: 800,
              selectionBounds: { left: 100, top: 120, right: 500, bottom: 420 }
            },
            selectionBounds: { left: 100, top: 120, right: 500, bottom: 420 },
            contextBounds: { left: 0, top: 0, right: 628, bottom: 548 },
            selectionMaskDataUrl: "data:image/png;base64,cmF3TWFzaw==",
            selectionMaskWidth: 32,
            selectionMaskHeight: 32,
            selectionMaskBounds: { left: 100, top: 120, right: 500, bottom: 420 },
            selectionMaskShape: "selection-layer-alpha",
            selectionSnapshotChannelName: "PixelRunnerTempChannel_42",
            capturedFromSelection: true,
            width: 32,
            height: 32,
            originalWidth: 628,
            originalHeight: 548,
            mimeType: "image/jpeg",
            dataUrl: "data:image/jpeg;base64,cmVjdFByZXZpZXc=",
            base64: "cmVjdFByZXZpZXc=",
            uploadMimeType: "image/jpeg",
            uploadDataUrl: "data:image/jpeg;base64,cmVjdFVwbG9hZA==",
            uploadBase64: "cmVjdFVwbG9hZA==",
            uploadWidth: 32,
            uploadHeight: 32,
            uploadBytes: 2048
          };
        }
        if (method === "photoshop.deleteSelectionSnapshot") {
          return { ok: true };
        }
        if (method === "photoshop.runToolAction") {
          return { ok: true, message: "ok", logs: [] };
        }
        return { ok: true };
      }
    },
    ui: {
      logToWorkspace: (msg, level) => logs.push({ msg, level })
    },
    license: {
      isFeatureUnlocked: () => blendMatchUnlocked
    },
    blendMatch: {
      getSettings: () => ({ ...blendMatchSettings })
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
await import("../src/webview/apps.js");
await import("../src/webview/ratio-offset-correction.js");
await import("../src/webview/workspace.js");

const modules = globalThis.window.PixelRunnerModules;
const { state: appState, normalizeSettings } = modules.state;
const { selectionMask, workspace, quickEntries, apps, ratioOffsetCorrection } = modules;

// 1. Settings normalization: toggle default false, legacy generativeFill keys ignored, numeric params preserved
const normalizedDefault = normalizeSettings({
  generativeFillAppId: "legacy-app-id",
  generativeFillAppIds: { cn: "legacy-cn", global: "legacy-global" },
  generativeFillSource: "third-party",
  generativeFillColorCorrectionEnabled: true,
  generativeFillContextExpansion: 256,
  generativeFillMaskExpansion: 8,
  generativeFillFeather: 24
});
assert.equal(normalizedDefault.irregularSelectionEnabled, false);
assert.equal(normalizedDefault.captureResolution, "native", "capture resolution defaults to native pixels");
assert.equal(normalizedDefault.generativeFillContextExpansion, 256);
assert.equal(normalizedDefault.generativeFillMaskExpansion, 8);
assert.equal(normalizedDefault.generativeFillFeather, 24);
assert.equal("generativeFillAppId" in normalizedDefault, false);
assert.equal("generativeFillAppIds" in normalizedDefault, false);
assert.equal("generativeFillSource" in normalizedDefault, false);
assert.equal("generativeFillColorCorrectionEnabled" in normalizedDefault, false);
assert.equal(normalizeSettings({ irregularSelectionEnabled: true }).irregularSelectionEnabled, true);
assert.equal(normalizeSettings({ irregularSelectionEnabled: "true" }).irregularSelectionEnabled, false);
assert.equal(normalizeSettings({ captureResolution: "2K" }).captureResolution, "2k");
assert.equal(normalizeSettings({ captureResolution: "4k" }).captureResolution, "4k");
assert.equal(normalizeSettings({ captureResolution: "8k" }).captureResolution, "native", "unknown capture resolutions fall back to native");

// 2. Mask math & variants (no apiMask)
assert.equal(selectionMask.getCaptureContextPadding(128, 4, 36), 128);
assert.equal(selectionMask.getCaptureContextPadding(20, 4, 36), 42);
const baseMask = new Uint8ClampedArray(16 * 16);
for (let y = 6; y < 10; y += 1) {
  for (let x = 6; x < 10; x += 1) baseMask[y * 16 + x] = 255;
}
const dilated = selectionMask.dilateAlphaMask(baseMask, 16, 16, 1);
assert.equal(dilated[5 * 16 + 6], 255, "dilateAlphaMask expands outward by radius");
assert.equal(dilated[4 * 16 + 6], 0, "dilateAlphaMask stops outside radius");
const feathered = selectionMask.buildOutwardFeatherAlpha(dilated, 16, 16, 4);
assert.equal(feathered[7 * 16 + 7], 255, "interior remains fully opaque");
assert.ok(feathered[4 * 16 + 7] > 0 && feathered[4 * 16 + 7] < 255, "outward feather produces smooth transition");

const variants = await selectionMask.buildMaskVariants({
  asset: { uploadWidth: 32, uploadHeight: 32 },
  contextBounds: { left: 0, top: 0, right: 64, bottom: 64 },
  maskExpansion: 2,
  feather: 6,
  maskAsset: {
    dataUrl: "data:image/png;base64,cmF3TWFzaw==",
    width: 32,
    height: 32,
    shape: "selection-layer-alpha"
  }
});
assert.equal("apiMask" in variants, false, "buildMaskVariants no longer emits apiMask");
assert.equal(variants.shape, "selection-layer-alpha");
assert.match(variants.placementMask.dataUrl, /^data:image\/png;base64,/);

// 3. captureIrregularAsset: captures, deletes temporary channel immediately, generates masked preview
hostCalls.length = 0;
appState.settings = normalizeSettings({ irregularSelectionEnabled: true });
const captured = await selectionMask.captureIrregularAsset({
  maxDimension: 1536,
  quality: 82,
  expectedDocumentId: 42,
  expectedSelectionBounds: { left: 100, top: 120, right: 500, bottom: 420 }
});
const captureCall = hostCalls.find((c) => c.method === "photoshop.captureDocumentPreview");
const deleteCall = hostCalls.find((c) => c.method === "photoshop.deleteSelectionSnapshot");
assert.ok(captureCall, "calls photoshop.captureDocumentPreview");
assert.equal(captureCall.args[0].captureSelectionMask, true);
assert.equal(captureCall.args[0].generativeFillCapture, true);
assert.ok(deleteCall, "immediately deletes temporary selection snapshot channel");
assert.equal(deleteCall.args[0].selectionSnapshotChannelName, "PixelRunnerTempChannel_42");
assert.equal(captured.selectionSnapshotChannelName, "", "returned asset does not keep channel name");
assert.ok(captured.selectionMask && captured.selectionMask.placementMaskDataUrl);
assert.equal(captured.selectionMask.maskedPreviewDataUrl, "data:image/jpeg;base64,bWFza2VkUHJldmlldw==");

// Error path still cleans up snapshot channel
const origCallHost = modules.runtime.callHost;
let errorDeleteCalls = 0;
modules.runtime.callHost = async (method, args = []) => {
  if (method === "photoshop.captureDocumentPreview") {
    return {
      ok: true,
      documentId: 99,
      uploadDataUrl: "data:image/jpeg;base64,abc",
      selectionMaskDataUrl: "",
      selectionSnapshotChannelName: "TempOnError_99"
    };
  }
  if (method === "photoshop.deleteSelectionSnapshot") {
    errorDeleteCalls += 1;
    assert.equal(args[0].documentId, 99);
    assert.equal(args[0].selectionSnapshotChannelName, "TempOnError_99");
    return { ok: true };
  }
  return origCallHost(method, args);
};
await assert.rejects(
  () => selectionMask.captureIrregularAsset({
    expectedDocumentId: 99,
    expectedSelectionBounds: { left: 0, top: 0, right: 100, bottom: 100 }
  }),
  /不规则选区蒙版/
);
assert.equal(errorDeleteCalls, 1, "deletes selection snapshot channel when irregular capture fails");
modules.runtime.callHost = origCallHost;

// 4. captureCurrentDocumentImage routes to irregular capture when switch ON + has selection, and regular when OFF
hostCalls.length = 0;
appState.settings = normalizeSettings({ irregularSelectionEnabled: true, captureResolution: "4k" });
const capturedViaWorkspace = await workspace.captureCurrentDocumentImage();
assert.ok(capturedViaWorkspace.selectionMask && capturedViaWorkspace.selectionMask.placementMaskDataUrl, "captureCurrentDocumentImage attaches selectionMask when enabled");
const irregularOptions = hostCalls.find((call) => call.method === "photoshop.captureDocumentPreview").args[0];
assert.equal(irregularOptions.generativeFillCapture, true);
assert.equal(irregularOptions.maxDimension, 4096);
assert.equal(irregularOptions.forceMaxDimension, true);
assert.deepEqual(capturedViaWorkspace.selectionBounds, { left: 100, top: 120, right: 500, bottom: 420 });

hostCalls.length = 0;
appState.settings = normalizeSettings({ irregularSelectionEnabled: false });
const capturedRegularViaWorkspace = await workspace.captureCurrentDocumentImage();
assert.equal(capturedRegularViaWorkspace.selectionMask, undefined, "captureCurrentDocumentImage uses regular capture when switch is off");
const nativeOptions = hostCalls.find((call) => call.method === "photoshop.captureDocumentPreview").args[0];
assert.ok(!nativeOptions.generativeFillCapture);
assert.equal(nativeOptions.maxDimension, 0, "native uploads retain original dimensions");
assert.equal(nativeOptions.previewMaxDimension, 1536, "native capture keeps a lightweight preview");
assert.equal(nativeOptions.forceMaxDimension, false);

appState.settings = normalizeSettings({ captureResolution: "2k", irregularSelectionEnabled: false });
hostCalls.length = 0;
await workspace.captureCurrentDocumentImage();
const capture2kCall = hostCalls.find((call) => call.method === "photoshop.captureDocumentPreview");
assert.equal(capture2kCall.args[0].maxDimension, 2048, "Photoshop uploads are capped at the selected 2K edge");
assert.equal(capture2kCall.args[0].previewMaxDimension, 1536, "workspace previews remain memory-friendly");
assert.equal(capture2kCall.args[0].forceMaxDimension, true, "selected limits resize before compression");

// 4b. cloneCaptureAsset preserves selectionMask; preview uses maskedPreviewDataUrl; upload uses rectangular uploadDataUrl
const cloned = workspace.cloneCaptureAsset(captured);
assert.deepEqual(cloned.selectionMask, captured.selectionMask, "cloneCaptureAsset preserves selectionMask");
assert.notEqual(cloned.selectionMask, captured.selectionMask, "cloneCaptureAsset deep-clones selectionMask");
assert.equal(
  workspace.getImageAssetPreviewSrc(cloned),
  "data:image/jpeg;base64,bWFza2VkUHJldmlldw==",
  "preview src prefers maskedPreviewDataUrl"
);
const uploadValue = workspace.buildImageInputPayloadValue(cloned);
assert.equal(uploadValue.dataUrl, "data:image/jpeg;base64,cmVjdFVwbG9hZA==", "upload payload keeps rectangular uploadDataUrl");

// 5. toGenerativeFillMeta excludes selectionSnapshotChannelName and autoColorCorrection
const gfMeta = selectionMask.toGenerativeFillMeta(cloned);
assert.equal(gfMeta.useCurrentSelectionMask, true);
assert.equal(gfMeta.placementMaskDataUrl, cloned.selectionMask.placementMaskDataUrl);
assert.equal("selectionSnapshotChannelName" in gfMeta, false);
assert.equal("autoColorCorrection" in gfMeta, false);

// 6. resolveSourceDocumentFromImageInputs: single & multi-field rules
const twoImageApp = {
  id: "app-2img",
  inputs: [
    { key: "imageA", type: "image" },
    { key: "imageB", type: "image" }
  ]
};
const previousApp = appState.currentApp;
const previousSettings = appState.settings;
const container = { innerHTML: "", querySelectorAll: () => [] };
elements.set("dynamicInputContainer", container);
appState.currentApp = twoImageApp;
const resolutions = ["native", "2k", "4k"];
for (const captureResolution of resolutions) {
  appState.settings = normalizeSettings({ captureResolution });
  workspace.renderWorkspace();
  const cards = container.innerHTML.split('data-action="toggle-capture-resolution"').slice(1);
  assert.equal(cards.length, 2, "each image field has a resolution button");
  for (const card of cards) {
    for (const value of resolutions) {
      assert.ok(card.includes(`data-resolution="${value}" aria-pressed="${value === captureResolution}"`));
    }
  }
}
elements.delete("dynamicInputContainer");
appState.currentApp = previousApp;
appState.settings = previousSettings;

const regularAsset = workspace.cloneCaptureAsset({ ...captured, selectionMask: null });
const irregularAsset2 = workspace.cloneCaptureAsset({
  ...captured,
  selectionMask: {
    ...captured.selectionMask,
    placementMaskDataUrl: "data:image/png;base64,c2Vjb25kTWFzaw=="
  }
});
// First regular, second irregular -> picks irregular field
const resolvedSecond = workspace.resolveSourceDocumentFromImageInputs(twoImageApp, {
  imageA: regularAsset,
  imageB: irregularAsset2
});
assert.equal(resolvedSecond.generativeFill.placementMaskDataUrl, "data:image/png;base64,c2Vjb25kTWFzaw==");
// Both irregular -> first irregular field wins
const resolvedFirst = workspace.resolveSourceDocumentFromImageInputs(twoImageApp, {
  imageA: cloned,
  imageB: irregularAsset2
});
assert.equal(resolvedFirst.generativeFill.placementMaskDataUrl, cloned.selectionMask.placementMaskDataUrl);
// Both regular -> no generativeFill
const resolvedRegular = workspace.resolveSourceDocumentFromImageInputs(twoImageApp, {
  imageA: regularAsset
});
assert.equal(resolvedRegular.generativeFill, undefined);

// 7. buildAutoPlacementPayload & buildAutoPlacementHostRequest matrix
const irregularResult = {
  outputUrl: "https://example.com/out.png",
  sourceDocument: resolvedFirst
};
const regularResult = {
  outputUrl: "https://example.com/out.png",
  sourceDocument: resolvedRegular
};

const irregularPlacementPayload = workspace.buildAutoPlacementPayload(irregularResult);
const regularPlacementPayload = workspace.buildAutoPlacementPayload(regularResult);
assert.equal(irregularPlacementPayload.requirePlacementMask, true);
assert.equal(irregularPlacementPayload.preserveCanvasBounds, true);
assert.equal(irregularPlacementPayload.layerName, regularPlacementPayload.layerName, "irregular placement uses standard result layer name");
assert.notEqual(irregularPlacementPayload.layerName, "创成式填充");

// Matrix: autoEnabled OFF x regular & irregular
blendMatchSettings.autoEnabled = false;
blendMatchUnlocked = true;
assert.equal(workspace.buildAutoPlacementHostRequest(regularResult).method, "photoshop.placeResultFromUrl");
assert.equal(workspace.buildAutoPlacementHostRequest(irregularResult).method, "photoshop.placeResultFromUrl");

// Matrix: autoEnabled ON x regular -> keeps toolbox featherRadius
blendMatchSettings.autoEnabled = true;
const reqRegularAuto = workspace.buildAutoPlacementHostRequest(regularResult);
assert.equal(reqRegularAuto.method, "photoshop.placeResultWithBlendMatch");
assert.equal(reqRegularAuto.payload.blendMatch.featherRadius, 72);
assert.equal(reqRegularAuto.payload.blendMatch.totalStrength, 64);

// Matrix: autoEnabled ON x irregular -> decoupled from Blend Match (hint only, never bundled)
const reqIrregularAuto = workspace.buildAutoPlacementHostRequest(irregularResult);
assert.equal(reqIrregularAuto.method, "photoshop.placeResultFromUrl", "irregular placement does not bind to placeResultWithBlendMatch");
assert.equal("blendMatch" in reqIrregularAuto.payload, false, "irregular placement omits blendMatch payload");

// Face analysis happens in the WebView after placement. Disabling either
// alignment switch restores the single bundled host operation.
blendMatchSettings.faceAlignmentEnabled = true;
assert.equal(workspace.buildAutoPlacementHostRequest(regularResult).method, "photoshop.placeResultFromUrl");
blendMatchSettings.alignmentEnabled = false;
assert.equal(workspace.buildAutoPlacementHostRequest(regularResult).method, "photoshop.placeResultWithBlendMatch");
blendMatchSettings.alignmentEnabled = true;
delete blendMatchSettings.faceAlignmentEnabled;

// Matrix: autoEnabled ON + unlicensed -> falls back to placeResultFromUrl
blendMatchUnlocked = false;
assert.equal(workspace.buildAutoPlacementHostRequest(irregularResult).method, "photoshop.placeResultFromUrl");
blendMatchUnlocked = true;

// 8. Non-bundled path in webview/blend-match.js also decouples irregular placement and only logs a hint
await import("../src/webview/blend-match.js");
const bmModule = modules.blendMatch;
// Seed blend-match internal settings via storage + bind/load or directly through settings update
storage.set(modules.state.STORAGE_KEYS.BLEND_MATCH_SETTINGS, JSON.stringify({
  ...blendMatchSettings,
  autoEnabled: true,
  featherRadius: 72,
  totalStrength: 64
}));
bmModule.bindBlendMatchActions();
await new Promise((r) => setTimeout(r, 10));

hostCalls.length = 0;
logs.length = 0;
const irregularFusion = await bmModule.applyAutoPlacementFusion({ layerId: 101 }, { taskId: "t-irreg", sourceDocument: resolvedFirst });
assert.equal(bmModule.getSettings().faceAlignmentEnabled, true);
assert.equal(irregularFusion, null, "irregular placement skips auto blendMatch fusion");
assert.equal(hostCalls.length, 0, "irregular placement does not invoke blendMatch host actions");
assert.ok(logs.some((entry) => /不规则选区.*对齐与校色/.test(entry.msg)), "logs hint-only notice when blendMatch autoEnabled is on");

// Quick bar shows hint-only notice when both irregular selection and blendMatch are enabled (and no Enable Blend button when off)
const quickBar = { innerHTML: "", hidden: false };
elements.set("workspaceQuickBar", quickBar);
appState.workspaceMode = "app";
appState.settings = normalizeSettings({ irregularSelectionEnabled: true });
bmModule.setAutoEnabled(true);
workspace.renderRunQuickBar();
assert.match(quickBar.innerHTML, /workspace-seam-hint/, "shows hint banner when irregular selection and blendMatch are both on");
assert.doesNotMatch(quickBar.innerHTML, /workspace-seam-hint-btn/, "hint banner does not bind a toggle button");
bmModule.setAutoEnabled(false);
workspace.renderRunQuickBar();
assert.doesNotMatch(quickBar.innerHTML, /workspace-seam-hint/, "no blend-match binding prompt when blendMatch is off");
bmModule.setAutoEnabled(true);
elements.delete("workspaceQuickBar");

hostCalls.length = 0;
await bmModule.applyAutoPlacementFusion({ layerId: 102 }, { taskId: "t-reg", sourceDocument: resolvedRegular });
const fallbackRegCall = hostCalls.find((c) => c.method === "photoshop.runToolAction" && c.args[0].action === "blendMatch");
assert.ok(fallbackRegCall);
assert.equal(fallbackRegCall.args[0].featherRadius, 72, "fallback path keeps toolbox featherRadius for rectangular placement");

hostCalls.length = 0;
blendMatchUnlocked = false;
const unlicensedFusion = await bmModule.applyAutoPlacementFusion({ layerId: 103 }, { taskId: "t-unlic", sourceDocument: resolvedFirst });
assert.equal(unlicensedFusion, null, "unlicensed user gets no auto color correction even on irregular placement");
assert.equal(hostCalls.length, 0);
blendMatchUnlocked = true;

// 9. ComfyUI active bridge card & workspaceMode legacy fallback
const pickerList = { dataset: {}, innerHTML: "" };
elements.set("appPickerList", pickerList);
apps.renderAppPickerList();
assert.match(pickerList.innerHTML, /data-action="select-comfyui-mode"/);
assert.match(pickerList.innerHTML, /ComfyUI 桥接/);
assert.doesNotMatch(pickerList.innerHTML, /is-unavailable/);
assert.doesNotMatch(pickerList.innerHTML, /select-generative-fill/);

storage.set(modules.state.STORAGE_KEYS.WORKSPACE_MODE, "comfyui");
const restoredComfyMode = await quickEntries.loadWorkspaceModeFromStorage();
assert.equal(restoredComfyMode, "comfyui", "comfyui workspaceMode persists and restores cleanly");

storage.set(modules.state.STORAGE_KEYS.WORKSPACE_MODE, "generative-fill");
const restoredMode = await quickEntries.loadWorkspaceModeFromStorage();
assert.equal(restoredMode, "app", "legacy generative-fill workspaceMode falls back to app");

// 10. Ratio offset correction no longer treats referenceImage as mask for generativeFill payloads
const transformedKeys = [];
const ratioPayload = {
  provider: "grs",
  appId: modules.state.THIRD_PARTY_APP_ID,
  app: modules.state.getThirdPartyApp(),
  inputs: {
    mainImage: { id: "main", dataUrl: "data:image/jpeg;base64,a", width: 1600, height: 900 },
    referenceImage: { id: "ref", dataUrl: "data:image/jpeg;base64,b", width: 1600, height: 900 },
    prompt: "test",
    model: "gpt-image-2",
    aspectRatio: "16:9",
    resolution: "1K"
  },
  generativeFill: gfMeta,
  settings: { ratioOffsetCorrectionEnabled: true }
};
const prepared = await ratioOffsetCorrection.prepareRunPayload(ratioPayload, resolvedFirst, {
  transformImage: async (value, opts) => {
    transformedKeys.push({ id: value.id, mode: opts.mode });
    return {
      value: { ...value, width: 1600, height: 1600 },
      transform: ratioOffsetCorrection.computeSquareTransform(1600, 900)
    };
  }
});
assert.deepEqual(transformedKeys, [{ id: "main", mode: "edge" }], "referenceImage is not treated as generative-fill mask");
assert.equal(prepared.applied, true);

// 11. Host generativeFillCapture skips redundant applyLayerMaskFromSelection when solidColorLayer already has userMask
const batchPlayOps = [];
let createdMaskLayerName = "";
let maskDocCreated = null;
const fakePngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).buffer;
const fakeMaskLayer = {
  id: 501,
  name: "",
  duplicate: async (targetDoc) => {
    const dup = { id: 601, name: createdMaskLayerName };
    targetDoc.activeLayers = [dup];
    return dup;
  }
};
const fakeSourceDoc = {
  id: 42,
  title: "Irregular.psd",
  width: 800,
  height: 600,
  resolution: 72,
  mode: "RGB",
  bitsPerChannel: 8,
  selection: { bounds: { left: 100, top: 100, right: 300, bottom: 300 } },
  layers: [{ id: 10, name: "Background", visible: true }],
  activeLayers: [{ id: 10, name: "Background", visible: true }]
};
const fakeApp = {
  activeDocument: fakeSourceDoc,
  documents: {
    forEach: (cb) => {
      cb(fakeSourceDoc);
      if (maskDocCreated) cb(maskDocCreated);
    },
    add: async ({ width, height, name }) => {
      maskDocCreated = {
        id: 43,
        title: name,
        width,
        height,
        activeLayers: [],
        closeWithoutSaving: async () => {
          maskDocCreated = null;
          fakeApp.activeDocument = fakeSourceDoc;
        }
      };
      fakeApp.activeDocument = maskDocCreated;
      return maskDocCreated;
    }
  }
};
globalThis.require = (id) => {
  if (id === "photoshop") {
    return {
      app: fakeApp,
      core: { executeAsModal: async (fn) => fn() },
      imaging: {
        getPixels: async () => ({
          imageData: {
            width: 300,
            height: 300,
            colorSpace: "RGB",
            colorProfile: "sRGB IEC61966-2.1",
            componentSize: 8,
            dispose: () => {}
          }
        }),
        encodeImageData: async () => "cmVjdFVwbG9hZA=="
      },
      action: {
        batchPlay: async (descriptors) => {
          const d = descriptors[0];
          batchPlayOps.push(d);
          if (d._obj === "make" && d._target?.[0]?._ref === "contentLayer") {
            createdMaskLayerName = d.using.name;
            fakeMaskLayer.name = createdMaskLayerName;
            fakeSourceDoc.activeLayers = [fakeMaskLayer];
            return [{ layerID: 501 }];
          }
          if (d._obj === "make" && d.at?._value === "mask") {
            return [{ _obj: "error", message: "The command 'Make' is not currently available" }];
          }
          if (d._obj === "get" && d._target?.[0]?._ref === "layer") {
            return [{
              layerID: 501,
              name: createdMaskLayerName,
              hasUserMask: true,
              userMaskEnabled: true,
              bounds: { left: 100, top: 100, right: 300, bottom: 300 }
            }];
          }
          if (d._obj === "select" && d._target?.[0]?._ref === "document") {
            fakeApp.activeDocument = d._target[0]._id === 43 && maskDocCreated ? maskDocCreated : fakeSourceDoc;
          }
          return [{}];
        }
      }
    };
  }
  if (id === "uxp") {
    return {
      storage: {
        formats: { binary: "binary" },
        localFileSystem: {
          getTemporaryFolder: async () => ({
            createFile: async () => ({
              read: async () => fakePngBytes,
              delete: async () => {}
            })
          }),
          createSessionToken: async () => "fake-token"
        }
      }
    };
  }
  throw new Error(`Unexpected require(${id})`);
};
const photoshopService = await import("../src/host/photoshop/service.js");
const hostIrregularCapture = await photoshopService.captureDocumentPreview({
  generativeFillCapture: true,
  captureSelectionMask: true,
  selectionPadding: 64,
  maxDimension: 1536,
  expectedDocumentId: 42,
  expectedSelectionBounds: { left: 100, top: 100, right: 300, bottom: 300 }
});
assert.equal(hostIrregularCapture.ok, true, "host irregular capture succeeds when solidColorLayer already has userMask");
assert.match(hostIrregularCapture.selectionMaskDataUrl, /^data:image\/png;base64,/);
assert.equal(
  batchPlayOps.some((d) => d._obj === "make" && d.at?._value === "mask"),
  false,
  "does not invoke redundant applyLayerMaskFromSelection when solidColorLayer already attached a userMask"
);
assert.ok(
  batchPlayOps.some((d) => d._obj === "duplicate" && d._target?.[0]?._property === "selection"),
  "preserves user selection via temporary snapshot channel"
);
assert.ok(
  batchPlayOps.some((d) => d._obj === "set" && d._target?.[0]?._property === "selection" && d.to?._name),
  "restores user selection after irregular mask export"
);
delete globalThis.require;

console.log("Selection mask, decoupled blend-match, host capture fix, ComfyUI placeholder, and ratio cleanup tests passed.");
