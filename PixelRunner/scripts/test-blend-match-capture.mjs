import assert from "node:assert/strict";
import { captureCompositeRawSample, captureCompositeSample, captureIsolatedSourceSampleV2 } from "../src/host/photoshop/blend-match-samples.js";
import { previewBlendMatchSamplesActiveLayer, hydrateBlendMatchPreviewPlan } from "../src/host/photoshop/blend-match.js";
import { getSrgb8Pixels } from "../src/host/photoshop/pixel-capture.js";

const bounds = { left: 0, top: 0, right: 2, bottom: 1 };
const layer = { id: 41, name: "Masked smart object", visible: true, bounds };
const doc = { id: 7, width: 2, height: 1, mode: "RGB", bitsPerChannel: 16, activeLayers: [layer] };
const app = { activeDocument: doc, documents: [doc] };
const source = [0, 128, 255, 255, 64, 191, 0, 128];
const reference = [128, 0, 255, 255, 0, 64, 128, 255];
const calls = [], reads = [], actions = [];
let disposed = 0, encoded = 0, truncate = false;
const imaging = {
  async getPixels(options) {
    calls.push({ ...options, visible: layer.visible });
    if (options.componentSize === 8) throw Error("无法更新智能对象文件");
    const isSource = options.layerID === layer.id || options.documentID !== doc.id;
    return { imageData: {
      width: 2, height: 1, components: isSource ? 4 : 3, componentSize: 16,
      colorSpace: "RGB", colorProfile: "sRGB IEC61966-2.1",
      async getData(params) {
        reads.push(params);
        if (isSource) return Uint16Array.of(0, 16384, 32768, 32768, 8192, 24576, 0, 16384);
        return truncate ? new Uint16Array(5) : Uint16Array.of(16384, 0, 32768, 0, 8192, 16384);
      },
      dispose() { disposed++; }
    } };
  },
  async encodeImageData() { encoded++; return "unexpected"; }
};
const action = {
  async batchPlay([command]) {
    actions.push(command._obj);
    if (command._target[0]._id === layer.id && command._obj !== "select") layer.visible = command._obj === "show";
    return [{}];
  }
};
const context = { app, document: doc, photoshop: { core: { executeAsModal: fn => fn() }, imaging, action } };
const samples = await previewBlendMatchSamplesActiveLayer({ previewDeferCpuPlan: true }, context);
assert.deepEqual([...Buffer.from(samples.sourceSample.base64, "base64")], source);
assert.deepEqual([...Buffer.from(samples.referenceSample.base64, "base64")], reference);
assert.deepEqual(calls.map(c => [c.documentID, c.layerID, c.visible]), [[7, 41, true], [7, undefined, false]]);
assert.ok(calls.every(c => !("componentSize" in c) && c.applyAlpha === false && c.colorSpace === "RGB" && c.colorProfile === "sRGB IEC61966-2.1"));
assert.ok(reads.every(r => r.chunky && r.fullRange === false));
assert.deepEqual(actions, ["hide", "show"]);
assert.equal(layer.visible, true);
assert.equal(disposed, 2);
const plan = await hydrateBlendMatchPreviewPlan({ previewCacheKey: samples.previewCacheKey }, context);
assert.ok(plan.planId && plan.colorPlan);
assert.equal(calls.length, 2, "CPU fallback must reuse the preview samples");

// Missing document depth: Photoshop rejects conversion but returns valid native data.
const raw = await captureCompositeRawSample(imaging, { id: 7 }, bounds, 512, 41);
assert.deepEqual(calls.slice(-2).map(c => c.componentSize), [8, undefined]);
assert.deepEqual([...raw.data], source);
const png = await captureCompositeSample(imaging, doc, bounds, 512, true, false, 41);
assert.equal(png.mimeType, "image/png");
assert.ok(png.base64.startsWith("iVBOR"));
assert.equal(encoded, 0);
assert.equal(disposed, 4);

// A failed reference read must restore visibility and release both Photoshop buffers.
truncate = true;
await assert.rejects(previewBlendMatchSamplesActiveLayer({}, context), /完整的像素数据/);
assert.equal(layer.visible, true);
assert.equal(disposed, 6);
truncate = false;
await assert.rejects(getSrgb8Pixels(imaging, { documentID: 7, layerID: 41 }), /RGB\/sRGB\/8 位/);
assert.equal(disposed, 7);
const wrongProfile = { async getPixels(options) {
  const result = await imaging.getPixels(options);
  result.imageData.colorProfile = "Adobe RGB (1998)";
  return result;
} };
await assert.rejects(captureCompositeRawSample(wrongProfile, doc, bounds, 512, 41), error =>
  error.causes.length === 2 && /Adobe RGB/.test(error.message));
assert.equal(disposed, 8);

// Apply isolates a copy with different layer IDs, then samples its composite.
const copyLayer = { ...layer, id: 42 };
const temp = { ...doc, id: 8, bitsPerChannel: "SIXTEEN", activeLayers: [copyLayer], layers: [copyLayer, { id: 43 }],
  closeWithoutSaving() { app.documents.pop(); } };
doc.duplicate = () => { app.documents.push(temp); return temp; };
const isolated = await captureIsolatedSourceSampleV2(imaging, app, action, doc, layer.id, bounds);
assert.deepEqual([...isolated.data], source);
assert.equal(calls.at(-1).documentID, temp.id);
assert.equal(calls.at(-1).componentSize, undefined);
assert.equal(app.activeDocument, doc);
assert.deepEqual(app.documents, [doc]);
assert.equal(disposed, 9);

// Open the actual panel against a mock WebView. The GPU path and a failed GPU
// attempt should each make just one plan request, without a seed grace timer.
const ctx = {
  createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
  putImageData() {}, save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}
};
const canvas = () => ({ getContext: () => ctx, style: {}, closest: () => ({ classList: { add() {} } }) });
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
globalThis.document = { querySelectorAll: () => [], createElement: canvas };
for (const gpuAvailable of [true, false]) {
  const requests = [], timers = [], warnings = [];
  let open;
  const controls = {
    btnOpenBlendMatchPanel: { addEventListener: (_, fn) => { open = fn; } },
    blendMatchPreviewCanvas: canvas()
  };
  const modules = {
    runtime: {
      getById: id => controls[id], storageGetItem: () => null, readJsonText: () => ({ faceAlignmentEnabled: false }),
      isPluginRuntime: () => true,
      async callHost(_, [request]) {
        requests.push(request);
        if (request.action === "blendMatchPreviewSamples") return structuredClone(samples);
        if (request.action === "blendMatchPreviewPlan") return plan;
        throw Error(request.action);
      }
    },
    ui: { logToWorkspace(message, level) { if (level === "warn") warnings.push(message); } },
    blendMatchWebglAlignment: { createWebglAlignmentEngine: () => ({
      estimateGradientAlignmentGpu() {
        if (!gpuAvailable) throw Error("mock context lost");
        return { gpu: true, score: 0.9, confidence: 0.8, search: { scoreCalls: 1 }, sharedMask: { base64: "//8=" } };
      }
    }) }
  };
  globalThis.window = {
    PixelRunnerModules: modules, atob, requestAnimationFrame: queueMicrotask,
    setTimeout(fn, ms) { timers.push(ms); queueMicrotask(fn); }
  };
  await import(`../src/webview/blend-match.js?gpu=${gpuAvailable}`);
  modules.blendMatch.bindBlendMatchActions();
  await nextTurn();
  open();
  await nextTurn();
  assert.deepEqual(requests.map(r => r.action), ["blendMatchPreviewSamples", "blendMatchPreviewPlan"], warnings.join("\n"));
  assert.equal(Boolean(requests[1].gpuPlan), gpuAvailable, warnings.join("\n"));
  assert.equal(requests[1].previewCacheKey, samples.previewCacheKey);
  assert.ok(!timers.includes(120));
  assert.equal(warnings.length, gpuAvailable ? 0 : 1, warnings.join("\n"));
  if (!gpuAvailable) assert.match(warnings[0], /mock context lost/);
}
console.log("Blend Match native 16-bit capture and preview handoff passed.");
