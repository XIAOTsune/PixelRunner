import { readAppStyles } from "./styles.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

globalThis.window = {
  PixelRunnerModules: {
    runtime: {
      createId: (prefix = "id") => `${prefix}-test`
    }
  }
};

await import("../src/webview/state.js");
await import("../src/webview/anti-moderation.js");

const modules = globalThis.window.PixelRunnerModules;
const antiMod = modules.antiModeration;

// 1. Settings normalization & hidden-lock safety
const defaultSettings = modules.state.normalizeSettings({});
assert.equal(defaultSettings.antiModerationUnlocked, false);
assert.equal(defaultSettings.antiModerationEnabled, false);
assert.equal(defaultSettings.antiModerationColorMode, "rb-swap");
assert.equal(defaultSettings.antiModerationFlipVertical, false);

const lockedEnabled = modules.state.normalizeSettings({
  antiModerationUnlocked: false,
  antiModerationEnabled: true
});
assert.equal(lockedEnabled.antiModerationEnabled, false, "locked anti-moderation must never stay enabled");

const unlockedSettings = modules.state.normalizeSettings({
  antiModerationUnlocked: true,
  antiModerationEnabled: true,
  antiModerationColorMode: "orange-cyan-swap",
  antiModerationFlipVertical: true
});
assert.equal(unlockedSettings.antiModerationUnlocked, true);
assert.equal(unlockedSettings.antiModerationEnabled, true);
assert.equal(unlockedSettings.antiModerationColorMode, "orange-cyan-swap");
assert.equal(unlockedSettings.antiModerationFlipVertical, true);
assert.equal(
  modules.state.normalizeSettings({ antiModerationColorMode: "invalid-mode" }).antiModerationColorMode,
  "rb-swap"
);

// 2. Exact integer involution checks across all 3 color modes
const samplePixels = [
  [224, 172, 140, 255], // human skin
  [255, 128, 0, 255],   // vivid orange
  [255, 0, 0, 255],     // pure red
  [0, 200, 255, 255],   // cyan-blue
  [40, 210, 40, 255],   // pure green
  [180, 40, 200, 255],  // purple
  [128, 128, 128, 255], // neutral gray
  [255, 255, 255, 255], // white
  [0, 0, 0, 255]        // black
];

for (const mode of antiMod.COLOR_MODES) {
  const original = new Uint8ClampedArray(samplePixels.flat());
  const buf = new Uint8ClampedArray(original);

  antiMod.transformRgbaPixels(buf, mode);
  // Skin tone [224, 172, 140] must shift from warm orange (R > B) to cool cyan-blue (B > R)
  assert.ok(buf[2] > buf[0], `${mode}: skin pixel should become cool blue/cyan (B > R), got (${buf[0]},${buf[1]},${buf[2]})`);
  // Neutral gray must stay unchanged
  const grayIdx = 6 * 4;
  assert.deepEqual(Array.from(buf.slice(grayIdx, grayIdx + 4)), [128, 128, 128, 255], `${mode}: gray must stay unchanged`);

  if (mode === "rb-swap") {
    assert.deepEqual(Array.from(buf.slice(0, 4)), [140, 172, 224, 255]);
    // Pure green (R===B) stays unchanged in R<->B swap
    assert.deepEqual(Array.from(buf.slice(4 * 4, 4 * 4 + 4)), [40, 210, 40, 255]);
  }
  if (mode === "orange-cyan-swap") {
    // Green and purple stay completely untouched
    assert.deepEqual(Array.from(buf.slice(4 * 4, 4 * 4 + 4)), [40, 210, 40, 255], "orange-cyan-swap should preserve green");
    assert.deepEqual(Array.from(buf.slice(5 * 4, 5 * 4 + 4)), [180, 40, 200, 255], "orange-cyan-swap should preserve purple");
    // Cyan shifts to orange (R > B)
    const cyanIdx = 3 * 4;
    assert.ok(buf[cyanIdx] > buf[cyanIdx + 2], "orange-cyan-swap should shift cyan to orange");
  }

  // Applying a second time must recover the exact bit-for-bit original pixels
  antiMod.transformRgbaPixels(buf, mode);
  assert.deepEqual(Array.from(buf), Array.from(original), `${mode}: double application must be exact identity`);
}

// Exhaustive RGB cube grid involution check (17^3 = 4913 colors across all modes)
{
  const grid = [];
  for (let r = 0; r <= 255; r += 15) {
    for (let g = 0; g <= 255; g += 15) {
      for (let b = 0; b <= 255; b += 15) {
        grid.push(r, g, b, 255);
      }
    }
  }
  const baseGrid = new Uint8ClampedArray(grid);
  for (const mode of antiMod.COLOR_MODES) {
    const copy = new Uint8ClampedArray(baseGrid);
    antiMod.transformRgbaPixels(copy, mode);
    antiMod.transformRgbaPixels(copy, mode);
    assert.deepEqual(Array.from(copy), Array.from(baseGrid), `${mode}: exhaustive RGB grid must round-trip with 0 error`);
  }
}

// 3. Vertical flip exact involution check
{
  const w = 2;
  const h = 4;
  const original = new Uint8ClampedArray([
    10, 11, 12, 255, 20, 21, 22, 255,
    30, 31, 32, 255, 40, 41, 42, 255,
    50, 51, 52, 255, 60, 61, 62, 255,
    70, 71, 72, 255, 80, 81, 82, 255
  ]);
  const copy = new Uint8ClampedArray(original);
  antiMod.flipRgbaVertical(copy, w, h);
  assert.deepEqual(Array.from(copy.slice(0, 8)), [70, 71, 72, 255, 80, 81, 82, 255]);
  assert.deepEqual(Array.from(copy.slice(24, 32)), [10, 11, 12, 255, 20, 21, 22, 255]);
  antiMod.flipRgbaVertical(copy, w, h);
  assert.deepEqual(Array.from(copy), Array.from(original));
}

// 4. Payload preparation: all regular images transformed, masks/control only vertically flipped when enabled, prompt untouched
const recordedCalls = [];
async function fakeTransformAsset(value, options = {}) {
  recordedCalls.push({
    key: options.key,
    applyColor: options.applyColor,
    flipVertical: options.flipVertical,
    colorMode: options.colorMode,
    isMask: options.isMask
  });
  if (Array.isArray(value)) {
    return {
      value: value.map((item, idx) => ({ ...item, dataUrl: `data:image/png;base64,t-${options.key}-${idx}` })),
      changed: true
    };
  }
  return {
    value: { ...value, dataUrl: `data:image/png;base64,t-${options.key}`, url: "" },
    changed: true
  };
}

const cloudPayload = {
  appId: "rh-app",
  appName: "Portrait App",
  app: {
    inputs: [
      { key: "mainImage", label: "主图", type: "image" },
      { key: "referenceImage", label: "参考图", type: "image" },
      { key: "imageUrls", label: "多参考图", type: "image" },
      { key: "maskImage", label: "蒙版", type: "image" },
      { key: "depthMap", label: "深度控制图", type: "image" },
      { key: "prompt", label: "提示词", type: "textarea" }
    ]
  },
  inputs: {
    mainImage: { dataUrl: "data:image/png;base64,main" },
    referenceImage: { dataUrl: "data:image/png;base64,ref" },
    imageUrls: [{ dataUrl: "data:image/png;base64,arr1" }, { dataUrl: "data:image/png;base64,arr2" }],
    maskImage: { dataUrl: "data:image/png;base64,mask" },
    depthMap: { dataUrl: "data:image/png;base64,depth" },
    prompt: "keep original prompt untouched"
  },
  settings: {
    antiModerationEnabled: true,
    antiModerationColorMode: "rb-swap",
    antiModerationFlipVertical: false
  }
};

const preparedNoFlip = await antiMod.prepareRunPayload(cloudPayload, { documentId: 9 }, { transformAsset: fakeTransformAsset });
assert.equal(preparedNoFlip.applied, true);
assert.equal(preparedNoFlip.payload.inputs.prompt, "keep original prompt untouched", "prompt must not be modified");
assert.deepEqual(
  recordedCalls.map((c) => ({ key: c.key, applyColor: c.applyColor, flipVertical: c.flipVertical })),
  [
    { key: "mainImage", applyColor: true, flipVertical: false },
    { key: "referenceImage", applyColor: true, flipVertical: false },
    { key: "imageUrls", applyColor: true, flipVertical: false }
  ],
  "masks and control maps must be skipped when vertical flip is off"
);
assert.equal(preparedNoFlip.sourceDocument.antiModeration.colorMode, "rb-swap");
assert.equal(preparedNoFlip.sourceDocument.antiModeration.flipVertical, false);

// Now with flipVertical: true -> masks/control maps get vertical flip ONLY (applyColor: false)
recordedCalls.length = 0;
const preparedWithFlip = await antiMod.prepareRunPayload(
  { ...cloudPayload, settings: { ...cloudPayload.settings, antiModerationFlipVertical: true } },
  { documentId: 9 },
  { transformAsset: fakeTransformAsset }
);
assert.equal(preparedWithFlip.applied, true);
assert.deepEqual(
  recordedCalls.map((c) => ({ key: c.key, applyColor: c.applyColor, flipVertical: c.flipVertical })),
  [
    { key: "mainImage", applyColor: true, flipVertical: true },
    { key: "referenceImage", applyColor: true, flipVertical: true },
    { key: "imageUrls", applyColor: true, flipVertical: true },
    { key: "maskImage", applyColor: false, flipVertical: true },
    { key: "depthMap", applyColor: false, flipVertical: true }
  ]
);

// 5. Local ComfyUI payload support (boundImages, fallbackImage, fallbackMask, empty slot skip)
recordedCalls.length = 0;
const comfyPayload = {
  provider: "comfyui",
  appId: "wf-1",
  boundImages: {
    "1.image": { dataUrl: "data:image/png;base64,comfy-main", filename: "main.png" },
    "2.image": { dataUrl: "data:image/png;base64,comfy-ref", filename: "ref.png" },
    "3.mask": { dataUrl: "data:image/png;base64,comfy-mask", filename: "mask.png" },
    "4.image": { dataUrl: "data:image/png;base64,empty", filename: "pixelrunner_empty_slot.png" }
  },
  imageTargets: [
    { nodeId: "1", widgetName: "image", isMask: false },
    { nodeId: "2", widgetName: "image", isMask: false },
    { nodeId: "3", widgetName: "mask", isMask: true },
    { nodeId: "4", widgetName: "image", isMask: false }
  ],
  fallbackImage: { dataUrl: "data:image/png;base64,fallback", filename: "ps.jpg" },
  fallbackMask: { dataUrl: "data:image/png;base64,fb-mask", filename: "mask.png" },
  settings: {
    antiModerationEnabled: true,
    antiModerationColorMode: "hue-180",
    antiModerationFlipVertical: true
  }
};
const preparedComfy = await antiMod.prepareRunPayload(comfyPayload, { documentId: 3 }, { transformAsset: fakeTransformAsset });
assert.equal(preparedComfy.applied, true);
assert.deepEqual(
  recordedCalls.map((c) => ({ key: c.key, applyColor: c.applyColor, flipVertical: c.flipVertical })),
  [
    { key: "1.image", applyColor: true, flipVertical: true },
    { key: "2.image", applyColor: true, flipVertical: true },
    { key: "3.mask", applyColor: false, flipVertical: true },
    { key: "fallbackImage", applyColor: true, flipVertical: true },
    { key: "fallbackMask", applyColor: false, flipVertical: true }
  ]
);

// Disabled payload
const disabledResult = await antiMod.prepareRunPayload({ ...cloudPayload, settings: {} }, { documentId: 1 }, { transformAsset: fakeTransformAsset });
assert.equal(disabledResult.applied, false);
assert.equal(disabledResult.reason, "disabled");

// 6. Canvas-backed transformImageSrc + restoreImageSrc test
const fakePixels = new Uint8ClampedArray([224, 172, 140, 255, 255, 128, 0, 255]);
let scaleCalls = [];
globalThis.Image = class FakeImage {
  constructor() {
    this.naturalWidth = 2;
    this.naturalHeight = 1;
    this.width = 2;
    this.height = 1;
  }
  set src(val) {
    this._src = val;
    queueMicrotask(() => this.onload && this.onload());
  }
};
globalThis.document = {
  createElement: (tag) => {
    assert.equal(tag, "canvas");
    const ctx = {
      save: () => {},
      restore: () => {},
      translate: () => {},
      scale: (sx, sy) => scaleCalls.push([sx, sy]),
      drawImage: () => {},
      getImageData: () => ({ data: fakePixels }),
      putImageData: () => {}
    };
    return {
      width: 0,
      height: 0,
      getContext: () => ctx,
      toDataURL: (mime) => `data:${mime};base64,cmVzdG9yZWQ=`
    };
  }
};

const forward = await antiMod.transformImageSrc("data:image/png;base64,src", {
  applyColor: true,
  flipVertical: true,
  colorMode: "rb-swap"
});
assert.equal(forward.changed, true);
assert.deepEqual(Array.from(fakePixels.slice(0, 4)), [140, 172, 224, 255]);
assert.deepEqual(scaleCalls, [[1, -1]]);

const restored = await antiMod.restoreImageSrc(forward.dataUrl, {
  enabled: true,
  colorMode: "rb-swap",
  flipVertical: true
});
assert.equal(restored.changed, true);
assert.equal(restored.mimeType, "image/png");
assert.deepEqual(Array.from(fakePixels.slice(0, 4)), [224, 172, 140, 255]);
assert.deepEqual(scaleCalls, [[1, -1], [1, -1]]);

// 7. Static wiring assertions across workspace, settings, host, entry, and CSS
const [workspaceSource, settingsSource, hostMainSource, coreEntrySource, cssSource] = await Promise.all([
  readFile(new URL("../src/webview/workspace.js", import.meta.url), "utf8"),
  readFile(new URL("../src/webview/settings.js", import.meta.url), "utf8"),
  readFile(new URL("../src/host/main.js", import.meta.url), "utf8"),
  readFile(new URL("../src/webview-core-entry.js", import.meta.url), "utf8"),
  readAppStyles()
]);

assert.match(coreEntrySource, /import "\.\/webview\/anti-moderation\.js";/);
assert.match(hostMainSource, /case "bridge\.fetchImageData":/);
assert.match(workspaceSource, /handleVersionEasterEggClick/);
assert.match(workspaceSource, /data-action="quick-toggle-anti-moderation"/);
assert.match(workspaceSource, /防误审/);
assert.match(workspaceSource, /antiModerationFlipVertical/);
assert.doesNotMatch(workspaceSource, /antiModerationFlipHorizontal/, "horizontal flip should not exist");
const taskRunnerSource = await readFile(new URL("../src/webview/workspace/task-runner.js", import.meta.url), "utf8");
const taskSubmissionSource = await readFile(new URL("../src/webview/workspace/task-submission.js", import.meta.url), "utf8");
assert.match(taskSubmissionSource, /restoreAntiModerationResult\(pollResult, payload, sourceDocument, remoteTaskId\)/);
assert.match(taskRunnerSource, /restoreAntiModerationResult\(statusResult, payload, sourceDocument, remoteTaskId\)/);
assert.match(settingsSource, /antiModerationUnlocked: nextSettings\.antiModerationUnlocked/);
assert.match(settingsSource, /antiModerationEnabled: nextSettings\.antiModerationEnabled/);
assert.match(cssSource, /\.floating-hint-toast/);

console.log("Anti-moderation (防误审) checks passed.");
