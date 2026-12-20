import { resolveBlendMatchColorPlan } from "../src/host/photoshop/blend-match-plan.js";
import { buildColorGate } from "../src/host/photoshop/blend-match-color.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { analyzeFaces, resetFaceLandmarkerCache } from "../src/webview/blend-match/face-landmarker.js";
import { buildFaceAlignment } from "../src/shared/blend-match-face.js";
import { faceOffsetAt } from "../src/shared/blend-match-warp.js";
import { readFaceAssetChunk } from "../src/host/photoshop/blend-match.js";
import { computeSharedContentReference, estimateTranslationReference } from "../src/shared/blend-match-reference.js";
import { applyBlendMatchColorToRgb, applyBlendMatchColorToRgba } from "../src/shared/blend-match-color.js";
import { applyGlobalAndLocalWarp, buildConservativeCpuFallbackAlignment, buildCpuBlendMatchPlanFromSamples, buildTrustedGpuBlendMatchPlanFromSamples, getBlendMatchConfig } from "../src/host/photoshop/blend-match.js";

function makeSample(width, height, color = [92, 118, 144, 255]) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const texture = ((x * 13 + y * 7) % 17) - 8;
      data[index] = Math.max(0, Math.min(255, color[0] + texture));
      data[index + 1] = Math.max(0, Math.min(255, color[1] + texture));
      data[index + 2] = Math.max(0, Math.min(255, color[2] + texture));
      data[index + 3] = color[3] ?? 255;
    }
  }
  return { width, height, data };
}

function paintRect(sample, left, top, right, bottom, color) {
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const index = (y * sample.width + x) * 4;
      sample.data.set(color, index);
    }
  }
}

function shiftSample(sample, dx, dy) {
  const output = makeSample(sample.width, sample.height, [0, 0, 0, 0]);
  for (let y = 0; y < sample.height; y += 1) {
    for (let x = 0; x < sample.width; x += 1) {
      const sourceX = x - dx;
      const sourceY = y - dy;
      if (sourceX < 0 || sourceY < 0 || sourceX >= sample.width || sourceY >= sample.height) continue;
      const from = (sourceY * sample.width + sourceX) * 4;
      output.data.set(sample.data.subarray(from, from + 4), (y * sample.width + x) * 4);
    }
  }
  return output;
}

function buildStats(sample) {
  let r = 0;
  let g = 0;
  let b = 0;
  let luma = 0;
  const count = sample.width * sample.height;
  for (let index = 0; index < sample.data.length; index += 4) {
    r += sample.data[index];
    g += sample.data[index + 1];
    b += sample.data[index + 2];
    luma += sample.data[index] * 0.2126 + sample.data[index + 1] * 0.7152 + sample.data[index + 2] * 0.0722;
  }
  return {
    count,
    meanR: r / count,
    meanG: g / count,
    meanB: b / count,
    meanLuma: luma / count,
    weightedMeanR: r / count,
    weightedMeanG: g / count,
    weightedMeanB: b / count,
    weightedMeanLuma: luma / count,
    weightedMeanSat: 0.2,
    detailEnergy: 3
  };
}

// Deterministic landmark fixtures. Check the actual inverse map (including
// enlargement to output resolution), not only the detector's status flag.
function faceFixture(dx = 0, dy = 0, degrees = 0) {
  const features = {
    33: [-20,-12], 133: [-7,-12], 362: [7,-12], 263: [20,-12],
    10: [0,-36], 152: [0,36], 234: [-30,0], 454: [30,0],
    1: [0,4], 168: [0,-11], 6: [0,-7], 197: [0,-2], 4: [0,3],
    98: [-7,3], 327: [7,3], 61: [-12,14], 291: [12,14], 0: [0,13],
    13: [0,15], 14: [0,17], 148: [-6,35], 377: [6,35]
  };
  const theta = degrees * Math.PI / 180;
  return Array.from({ length: 478 }, (_, i) => {
    const [x, y] = features[i] || [0,0];
    return [64 + dx + x * Math.cos(theta) - y * Math.sin(theta), 64 + dy + x * Math.sin(theta) + y * Math.cos(theta)];
  }).flat();
}
const refFace = faceFixture();
const moved = faceFixture(4, 6, 6);
const pair = { source: [moved], reference: [refFace] };
const mapFaces = (analysis, alignment = {}) => buildFaceAlignment(analysis, alignment, 256, 128);
const faces = mapFaces(pair);
assert.equal(faces.length, 1);
for (const i of [33, 263, 61, 291, 152]) {
  const [x, y] = refFace.slice(2 * i, 2 * i + 2);
  const d = faceOffsetAt(faces, x, y);
  assert.ok(Math.hypot(x + d.dx - moved[2*i], y + d.dy - moved[2*i+1]) < 0.01);
}
assert.equal(faceOffsetAt(faces, 0, 0), null);
assert.deepEqual(mapFaces({ ...pair, source: [faceFixture(0.45)] }), []);
assert.deepEqual(mapFaces({ ...pair, source: [faceFixture(0,0,26)] }), []);
assert.deepEqual(mapFaces({ ...pair, source: [faceFixture(60)] }), []);
assert.deepEqual(mapFaces({ ...pair, source: [moved, moved] }), []);
assert.deepEqual(mapFaces({ ...pair, source: [[NaN]] }), []);
assert.deepEqual(mapFaces({ ...pair, reference: [] }), []);
assert.equal(mapFaces({source:[faceFixture(119), moved],reference:[refFace,faceFixture(125)]}).length, 2);
const grid = { local: { applied: true, strength: 1, rows: 2, cols: 2,
  tiles: [0,1,2,3].map(i => ({ row: i >> 1, col: i % 2, dx: 0, dy: (i >> 1) ? 6 : -6 })) } };
assert.ok(mapFaces({ ...pair, source: [] }, grid)[0].protect);
assert.equal(mapFaces({ ...pair, source: [refFace] }, grid)[0].protect, true);
const unstretched = mapFaces({ ...pair, source: [] }, { applied: true, sampleScaleX: 1.1, sampleScaleY: 1 / 1.1 });
assert.equal(unstretched[0].protect, true);
const centerOffset = faceOffsetAt(unstretched, 64, 64);
assert.ok(Math.abs(centerOffset.dx - (64 - 64 / 1.1)) < 1e-6, "preserve globally mapped face center");
assert.ok(Math.abs(faceOffsetAt(unstretched, 74, 64).dx - centerOffset.dx) < 1e-6, "no horizontal stretch");
const smile = faceFixture(4,6);
smile[28 + 1] += 5;
smile[61*2 + 1] -= 3;
assert.ok(Math.abs(faceOffsetAt(mapFaces({ ...pair, source: [smile] }),64,80).dy - 6) < 1e-6);
const jaw = faceFixture(4,6);
for (const i of [148,152,377]) jaw[i*2] += 3;
const chinField = mapFaces({ ...pair, source: [jaw] });
assert.ok(Math.abs(faceOffsetAt(chinField,64,100).dx - 4) < 1e-6, "do not undo AI chin edits");
const pixelMap = makeSample(256, 256);
for (let i = 0; i < 256 * 256; i++) pixelMap.data[i*4] = i % 256;
const shift = mapFaces({ ...pair, source: [faceFixture(6)] }, { applied:true, sampleDx:2 });
const warped = applyGlobalAndLocalWarp(pixelMap, {applied:true,sampleDx:2,faces:shift},{width:128,height:128});
assert.equal(warped.data[(128*256+128)*4],140, "face replaces and does not double global motion");
assert.equal(warped.data[0],4, "preserve background alignment");
assert.equal(getBlendMatchConfig().faceAlignmentEnabled, true);
assert.equal(getBlendMatchConfig({alignmentEnabled:false}).faceAlignmentEnabled, false);
assert.deepEqual(applyBlendMatchColorToRgb(110,80,150,{config:{totalStrength:0},profile:{midDelta:25}}),[110,80,150]);
await assert.rejects(readFaceAssetChunk({name:"unknown",offset:0}), /invalid-face-asset/);

// Pin the resources used by both WebView loading paths, including the byte
// counts checked before creating the offline detector.
const resources = {
  "face_landmarker.task": "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
  "vision_wasm_internal.wasm": "f576c8eb51efd419e700b13c5802cfb9df1d150e1ada442a73eb1194bb2683e3"
};
const savedFetch = globalThis.fetch;
let detectorLoads = 0, detections = 0;
try {
  globalThis.fetch = async url => {
    assert.ok(url.startsWith("assets/face-landmarker/"));
    const data = await readFile(new URL("../" + url, import.meta.url));
    assert.equal(createHash("sha256").update(data).digest("hex"), resources[url.split("/").pop()]);
    return { ok: true, arrayBuffer: async () => data };
  };
  globalThis.ImageData = class {
    constructor(data) { this.data = data; }
  };
  globalThis.window = {
    createPixelRunnerFaceDetector(wasm, model) {
      detectorLoads++;
      assert.ok(wasm.length > model.length);
      return { detect(image) {
        detections++;
        const face = Array.from({ length: 478 }, () => ({ x: 0.25, y: 0.75 }));
        return { faceLandmarks: image.data[0] ? [face] : [] };
      }};
    }
  };
  const blank = makeSample(8, 4, [0, 0, 0, 255]);
  const portrait = makeSample(8, 4);
  assert.deepEqual((await analyzeFaces(portrait, blank)).source, []);
  assert.equal(detections, 1, "a blank reference skips detection on the returned image");
  const detected = await analyzeFaces(portrait, portrait);
  assert.equal(detectorLoads, 1);
  assert.equal(detections, 3);
  assert.equal(detected.source[0].length, 956);
  assert.deepEqual(detected.source[0].slice(0, 2), [2, 3]);

  // Verify the UXP plugin:/ fallback path when local binary fetch is unavailable:
  // segment-by-segment getEntry(), Uint8Array + ArrayBuffer file.read() outputs,
  // and multi-chunk Base64 reassembly must reproduce the exact pinned binaries.
  resetFaceLandmarkerCache();
  let chunkCalls = 0;
  let fallbackLoads = 0;
  const strictPluginStorage = {
    formats: { binary: "binary" },
    localFileSystem: {
      async getPluginFolder() {
        return {
          async getEntry(seg1) {
            assert.equal(seg1.includes("/"), false, "must traverse UXP folders segment by segment");
            if (seg1 !== "assets") throw new Error("unexpected-root-entry");
            return {
              async getEntry(seg2) {
                assert.equal(seg2, "face-landmarker");
                return {
                  async getEntry(fileName) {
                    const raw = await readFile(new URL("../assets/face-landmarker/" + fileName, import.meta.url));
                    return {
                      async read() {
                        return fileName.endsWith(".wasm")
                          ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
                          : raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
                      }
                    };
                  }
                };
              }
            };
          }
        };
      }
    }
  };
  globalThis.fetch = async () => {
    throw new Error("plugin-scheme-fetch-disabled");
  };
  globalThis.window = {
    createPixelRunnerFaceDetector(wasm, model) {
      fallbackLoads += 1;
      assert.equal(createHash("sha256").update(wasm).digest("hex"), resources["vision_wasm_internal.wasm"]);
      assert.equal(createHash("sha256").update(model).digest("hex"), resources["face_landmarker.task"]);
      return {
        detect() {
          const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.25 }));
          return { faceLandmarks: [face] };
        }
      };
    }
  };
  const fallbackResult = await analyzeFaces(portrait, portrait, async (method, args) => {
    assert.equal(method, "photoshop.runToolAction");
    assert.equal(args[0].action, "blendMatchFaceAsset");
    chunkCalls += 1;
    return readFaceAssetChunk(args[0], { storage: strictPluginStorage });
  });
  assert.equal(fallbackLoads, 1);
  assert.equal(chunkCalls, 19, "15 WASM chunks + 4 model chunks must stream via host fallback");
  assert.deepEqual(fallbackResult.reference[0].slice(0, 2), [4, 1]);
} finally {
  resetFaceLandmarkerCache();
  globalThis.fetch = savedFetch;
  delete globalThis.window;
  delete globalThis.ImageData;
}
const faceOnly = applyGlobalAndLocalWarp(pixelMap, { faces: shift }, { width: 128, height: 128 });
assert.equal(faceOnly.data[(128 * 256 + 128) * 4], 140);
assert.deepEqual(faceOnly.data.slice(0, 16), pixelMap.data.slice(0, 16), "outside the face remains untouched");

const faceSample = { ...makeSample(128,128), scaleX:1, scaleY:1 };
faceSample.stats = buildStats(faceSample);
const faceOptions = {
  sourceSample: faceSample, referenceSample: faceSample, faceAnalysis: pair,
  config: getBlendMatchConfig({alignmentMaxOffset:3,mode:"natural",alignmentScaleEnabled:false,localAlignmentEnabled:false})
};
const facePlan = buildCpuBlendMatchPlanFromSamples(faceOptions);
assert.equal(facePlan.alignment.faceStatus, "aligned");
const rearranged = { ...faceSample, data: faceSample.data.slice() };
[rearranged.data[0], rearranged.data[4]] = [rearranged.data[4], rearranged.data[0]];
const changedPlan = buildCpuBlendMatchPlanFromSamples({ ...faceOptions, sourceSample: rearranged });
assert.notEqual(changedPlan.sampleHash, facePlan.sampleHash, "same stats do not imply identical pixels");
assert.ok(!JSON.stringify(facePlan).includes(JSON.stringify(moved)), "raw landmarks remain transient");
const disabledPlan = buildCpuBlendMatchPlanFromSamples({
  ...faceOptions, config:{...faceOptions.config,faceAlignmentEnabled:false}, existingAlignment:facePlan.alignment
});
assert.equal(disabledPlan.alignment.faces, undefined);
assert.notEqual(disabledPlan.configHash,facePlan.configHash);
const gpuFace = buildTrustedGpuBlendMatchPlanFromSamples({
  ...faceOptions, gpuPlan:{
    alignment:{backend:"webgl2",applied:false,confidence:0.82,score:0.74,secondScore:0.63,scoreGap:0.11,sampleCount:1100},
    sharedMask:{width:128,height:128,base64:Buffer.alloc(128*128,255).toString("base64"),sharedRatio:1,excludedRatio:0,effectiveWeight:128*128}
  }
});
assert.equal(gpuFace.plan?.alignment.faceStatus, "aligned", gpuFace.reason);
assert.deepEqual(gpuFace.plan.alignment.faces, facePlan.alignment.faces);

const defaultBlendMatchConfig = getBlendMatchConfig();
assert.equal(defaultBlendMatchConfig.mode, "balanced");
assert.equal(defaultBlendMatchConfig.totalStrength, 100);
assert.equal(defaultBlendMatchConfig.featherRadius, 72);
assert.equal(getBlendMatchConfig({ featherRadius: 999 }).featherRadius, 128);
assert.equal(
  getBlendMatchConfig({ mode: "balanced", alignmentMaxOffset: 96 }).alignmentMaxOffset,
  120,
  "balanced must retain the baseline structural-search range when older settings are restored"
);

const colorConsistencyConfig = {
  mode: "balanced", totalStrength: 78, luminanceStrength: 82, colorStrength: 76,
  saturationStrength: 62, contrastStrength: 58, featherRadius: 16,
  alignmentEnabled: true, alignmentMaxOffset: 12, alignmentMaxScale: 2.5,
  alignmentMaxRotation: 1.75, alignmentMaxStretch: 2.5, localAlignmentEnabled: true,
  localMeshStrength: 0.58, localMeshMaxOffset: 6, previewMaxEdge: 512
};

function buildAllSharedColorPlan(source, reference, cacheKey) {
  const mask = new Uint8Array(source.width * source.height).fill(255);
  return buildCpuBlendMatchPlanFromSamples({
    documentId: 11,
    layerId: 51,
    layerName: "color consistency fixture",
    bounds: { left: 0, top: 0, right: source.width, bottom: source.height },
    previewCacheKey: cacheKey,
    config: colorConsistencyConfig,
    sourceSample: { ...source, scaleX: 1, scaleY: 1, stats: buildStats(source) },
    referenceSample: { ...reference, scaleX: 1, scaleY: 1, stats: buildStats(reference) },
    existingAlignment: {
      backend: "cpu",
      trusted: true,
      applied: false,
      dx: 0,
      dy: 0,
      confidence: 1,
      reason: "deterministic-all-shared-fixture",
      sharedMask: {
        width: source.width,
        height: source.height,
        base64: Buffer.from(mask).toString("base64"),
        sharedRatio: 1,
        excludedRatio: 0,
        effectiveWeight: mask.length
      }
    }
  });
}

const globalSource = makeSample(48, 40, [80, 105, 130, 255]);
const globalReference = makeSample(48, 40, [104, 129, 154, 255]);
const globalMask = computeSharedContentReference(globalSource, globalReference);
assert.ok(globalMask.sharedRatio > 0.88, `global color cast should remain shared, got ${globalMask.sharedRatio}`);

const addedSource = makeSample(48, 40);
const addedReference = makeSample(48, 40);
paintRect(addedReference, 17, 12, 28, 25, [250, 30, 18, 255]);
const addedMask = computeSharedContentReference(addedSource, addedReference);
assert.ok(addedMask.sharedRatio > 0.55, "a small added object must not exclude the full image");
assert.ok(addedMask.mask[18 * 48 + 22] < 0.3, "high-saturation added content must be excluded from color inference");

const deletedSource = makeSample(48, 40);
paintRect(deletedSource, 17, 12, 28, 25, [250, 30, 18, 255]);
const deletedReference = makeSample(48, 40);
const deletedMask = computeSharedContentReference(deletedSource, deletedReference);
assert.ok(deletedMask.mask[18 * 48 + 22] < 0.3, "deleted content must be excluded from color inference");

const replacementSource = makeSample(48, 40);
const replacementReference = makeSample(48, 40);
paintRect(replacementReference, 3, 3, 45, 37, [230, 20, 20, 255]);
const replacementMask = computeSharedContentReference(replacementSource, replacementReference);
assert.ok(replacementMask.sharedRatio < 0.45, "large replacement must trigger conservative shared-area rejection");

const garmentReference = makeSample(96, 112, [104, 112, 126, 255]);
const garmentSource = makeSample(96, 112, [124, 132, 146, 255]);
paintRect(garmentReference, 28, 18, 69, 88, [112, 20, 48, 255]);
paintRect(garmentSource, 28, 18, 69, 88, [224, 104, 132, 255]);
paintRect(garmentSource, 38, 28, 59, 79, [194, 132, 116, 255]);
const garmentMask = computeSharedContentReference(garmentSource, garmentReference);
assert.ok(garmentMask.mask[56 * 96 + 48] < 0.22, `smooth changed garment interior must be excluded, got ${garmentMask.mask[56 * 96 + 48]}`);
assert.ok(garmentMask.mask[100 * 96 + 10] > 0.72, "unchanged background with a global cast must remain color evidence");
let allRed = 0;
let sharedRed = 0;
let sharedWeight = 0;
for (let pixel = 0; pixel < garmentMask.mask.length; pixel += 1) {
  allRed += garmentSource.data[pixel * 4];
  sharedRed += garmentSource.data[pixel * 4] * garmentMask.mask[pixel];
  sharedWeight += garmentMask.mask[pixel];
}
allRed /= garmentMask.mask.length;
sharedRed /= sharedWeight;
assert.ok(Math.abs(sharedRed - 124) < Math.abs(allRed - 124) * 0.45, "replacement colors must not drag shared-region color statistics");

const alphaSource = makeSample(48, 40);
const alphaReference = makeSample(48, 40);
paintRect(alphaReference, 0, 0, 5, 40, [92, 118, 144, 0]);
const alphaMask = computeSharedContentReference(alphaSource, alphaReference);
assert.ok(alphaMask.mask[20 * 48 + 1] < 0.2, "transparent edge must not become color evidence");
assert.ok(alphaMask.mask[20 * 48 + 20] > 0.7, "opaque interior should remain shared");

const translatedReference = makeSample(48, 40);
paintRect(translatedReference, 9, 7, 13, 34, [255, 255, 255, 255]);
paintRect(translatedReference, 18, 15, 37, 19, [15, 15, 15, 255]);
const translatedSource = shiftSample(translatedReference, 3, -2);
const referenceTransform = estimateTranslationReference(translatedSource, translatedReference, 5);
assert.ok(Math.abs(referenceTransform.dx - 3) <= 1 && Math.abs(referenceTransform.dy + 2) <= 1, JSON.stringify(referenceTransform));
assert.ok(referenceTransform.confidence > 0.05, "textured translation should be measurable");

const fastCpuTransform = buildConservativeCpuFallbackAlignment(
  { ...translatedSource, scaleX: 1, scaleY: 1 },
  { ...translatedReference, scaleX: 1, scaleY: 1 },
  { alignmentMaxOffset: 16 }
);
assert.equal(fastCpuTransform.search.fullCpuSearch, false, "preview fallback must not run the full affine/grid CPU search");
assert.equal(fastCpuTransform.search.source, "cpu-translation-proxy");
assert.ok(Math.abs(fastCpuTransform.sampleDx - 3) <= 1 && Math.abs(fastCpuTransform.sampleDy + 2) <= 1, JSON.stringify(fastCpuTransform));

const largeShiftReference = makeSample(256, 224, [78, 105, 131, 255]);
paintRect(largeShiftReference, 14, 18, 42, 196, [238, 236, 226, 255]);
paintRect(largeShiftReference, 74, 38, 218, 59, [18, 30, 42, 255]);
paintRect(largeShiftReference, 132, 84, 178, 178, [206, 74, 38, 255]);
paintRect(largeShiftReference, 196, 136, 238, 210, [48, 184, 124, 255]);
const largeShiftSource = shiftSample(largeShiftReference, 52, -28);
const largeShiftPlan = buildCpuBlendMatchPlanFromSamples({
  documentId: 12,
  layerId: 52,
  layerName: "large translation fixture",
  bounds: { left: 0, top: 0, right: largeShiftReference.width, bottom: largeShiftReference.height },
  previewCacheKey: "large-translation-fallback",
  config: {
    ...getBlendMatchConfig({
      mode: "balanced",
      alignmentMaxOffset: 120,
      alignmentScaleEnabled: false,
      alignmentMaxScale: 0,
      alignmentMaxRotation: 0,
      alignmentMaxStretch: 0,
      localAlignmentEnabled: false
    }),
    alignmentScaleEnabled: false,
    alignmentMaxScale: 0,
    alignmentMaxRotation: 0,
    alignmentMaxStretch: 0,
    localAlignmentEnabled: false
  },
  sourceSample: { ...largeShiftSource, scaleX: 1, scaleY: 1, stats: buildStats(largeShiftSource) },
  referenceSample: { ...largeShiftReference, scaleX: 1, scaleY: 1, stats: buildStats(largeShiftReference) }
});
assert.equal(largeShiftPlan.alignment.search.fullCpuSearch, true, "GPU fallback must use the complete CPU search");
assert.equal(largeShiftPlan.alignment.search.cpuPyramid.used, true, "large preview fallback must use the CPU pyramid locator");
assert.equal(largeShiftPlan.alignment.search.cpuPyramid.accepted, true, JSON.stringify(largeShiftPlan.alignment.search.cpuPyramid));
assert.ok(Math.abs(largeShiftPlan.alignment.sampleDx - 52) <= 2, JSON.stringify(largeShiftPlan.alignment));
assert.ok(Math.abs(largeShiftPlan.alignment.sampleDy + 28) <= 2, JSON.stringify(largeShiftPlan.alignment));
console.log(
  `Blend-match CPU pyramid fixture: global=${largeShiftPlan.alignment.search.timings.globalSearchMs}ms, ` +
  `proxy=${largeShiftPlan.alignment.search.cpuPyramid.proxyMs}ms, ` +
  `refine=${largeShiftPlan.alignment.search.cpuPyramid.refineMs}ms.`
);

const lowTexture = { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(128) };
for (let index = 3; index < lowTexture.data.length; index += 4) lowTexture.data[index] = 255;
const lowTextureTransform = estimateTranslationReference(lowTexture, lowTexture, 4);
assert.equal(lowTextureTransform.sampleCount, 0, "low texture should not fabricate alignment samples");
assert.equal(lowTextureTransform.confidence, 0, "low texture must stay low confidence");

const gpuFixture = { dx: referenceTransform.dx + 0.2, dy: referenceTransform.dy - 0.15, confidence: referenceTransform.confidence + 0.01 };
assert.ok(Math.abs(gpuFixture.dx - referenceTransform.dx) <= 0.5);
assert.ok(Math.abs(gpuFixture.dy - referenceTransform.dy) <= 0.5);
assert.ok(Math.abs(gpuFixture.confidence - referenceTransform.confidence) <= 0.05);

const planMaskBytes = new Uint8Array(globalSource.width * globalSource.height).fill(255);
const trustedGpuPlan = buildTrustedGpuBlendMatchPlanFromSamples({
  documentId: 7,
  layerId: 42,
  layerName: "AI result",
  bounds: { left: 0, top: 0, right: globalSource.width, bottom: globalSource.height },
  previewCacheKey: "fixture-cache",
  config: {
    mode: "balanced", totalStrength: 78, luminanceStrength: 82, colorStrength: 76,
    saturationStrength: 62, contrastStrength: 58, featherRadius: 16,
    alignmentEnabled: true, alignmentMaxOffset: 12, alignmentMaxScale: 2.5,
    alignmentMaxRotation: 1.75, alignmentMaxStretch: 2.5, localAlignmentEnabled: true,
    localMeshStrength: 0.58, localMeshMaxOffset: 6, previewMaxEdge: 512
  },
  sourceSample: { ...globalSource, scaleX: 1, scaleY: 1, stats: { count: globalSource.width * globalSource.height, weightedMeanLuma: 105, weightedMeanSat: 0.2, detailEnergy: 3 } },
  referenceSample: { ...globalReference, scaleX: 1, scaleY: 1, stats: { count: globalReference.width * globalReference.height, weightedMeanLuma: 129, weightedMeanSat: 0.2, detailEnergy: 3 } },
  gpuPlan: {
    alignment: {
      backend: "webgl2", applied: false, dx: 0, dy: 0, sampleDx: 0, sampleDy: 0,
      sampleScale: 1, sampleScaleX: 1, sampleScaleY: 1, sampleRotation: 0,
      confidence: 0.82, score: 0.74, secondScore: 0.63, scoreGap: 0.11, sampleCount: 1100,
      local: { enabled: false, applied: false, validTiles: 0, totalTiles: 0, tiles: [] }
    },
    sharedMask: {
      width: globalSource.width, height: globalSource.height,
      base64: Buffer.from(planMaskBytes).toString("base64"),
      sharedRatio: 1, excludedRatio: 0, effectiveWeight: planMaskBytes.length
    },
    metadata: { backend: "webgl2", timings: { total: 4.2 } }
  }
});
assert.ok(trustedGpuPlan.plan, `qualified GPU plan should not run CPU alignment fallback: ${trustedGpuPlan.reason}`);
assert.equal(trustedGpuPlan.plan.alignment.backend, "webgl2");
assert.equal(trustedGpuPlan.plan.alignment.trusted, true);

const cpuFallbackSource = { ...garmentSource, scaleX: 1, scaleY: 1, stats: buildStats(garmentSource) };
const cpuFallbackReference = { ...garmentReference, scaleX: 1, scaleY: 1, stats: buildStats(garmentReference) };
const cpuFallbackPlan = buildCpuBlendMatchPlanFromSamples({
  documentId: 9,
  layerId: 43,
  layerName: "changed garment",
  bounds: { left: 0, top: 0, right: garmentSource.width, bottom: garmentSource.height },
  previewCacheKey: "cpu-fallback-fixture",
  config: {
    mode: "balanced", totalStrength: 78, luminanceStrength: 82, colorStrength: 76,
    saturationStrength: 62, contrastStrength: 58, featherRadius: 16,
    alignmentEnabled: true, alignmentMaxOffset: 16, alignmentMaxScale: 2.5,
    alignmentMaxRotation: 1.75, alignmentMaxStretch: 2.5, localAlignmentEnabled: true,
    localMeshStrength: 0.58, localMeshMaxOffset: 6, previewMaxEdge: 512
  },
  sourceSample: cpuFallbackSource,
  referenceSample: cpuFallbackReference,
  fastFallback: true
});
assert.equal(cpuFallbackPlan.alignment.search.fullCpuSearch, false);
assert.ok(cpuFallbackPlan.sharedMask && cpuFallbackPlan.sharedMask.excludedRatio > 0.12, "CPU ColorPlan must carry a shared-content mask");
assert.ok(cpuFallbackPlan.color.profile && cpuFallbackPlan.color.profile.sharedMask, "CPU ColorPlan must report shared-mask statistics");

const gatedProfile = JSON.parse(JSON.stringify(cpuFallbackPlan.color.profile));
assert.ok(gatedProfile.gate, "carry the color gate over the preview bridge");
const gated = applyBlendMatchColorToRgba(garmentSource, { profile: gatedProfile });
const inserted = (56 * 96 + 48) * 4, shared = (100 * 96 + 10) * 4;
assert.deepEqual(gated.data.slice(inserted, inserted + 4), garmentSource.data.slice(inserted, inserted + 4), "protect changed garment RGB");
assert.ok(gated.data[shared] < garmentSource.data[shared], "correct shared background");
const pairGate = buildColorGate(new Float32Array([30, 220]), new Float32Array([0, 1]), 2, 1);
const ramp = applyBlendMatchColorToRgba({ width: 4, height: 1, data: new Uint8Array(16).fill(100) },
  { profile: { midDelta: 20, shadowDelta: 20, highlightDelta: 20, gate: pairGate } });
assert.deepEqual([...ramp.data.filter((v,i) => i % 4 === 0)], [100, 105, 115, 120], "pixel-center bilinear scaling");
assert.ok(ramp.data.every((v,i) => i % 4 !== 3 || v === 100), "gate never changes opacity");
assert.equal(buildColorGate(new Float32Array(2), new Float32Array([1, 1]), 2, 1), null);
assert.equal(atob(buildColorGate(new Float32Array(2), new Float32Array(2), 2, 1).base64), "\0\0");

const hugeReplacementSource = makeSample(64, 64);
const hugeReplacementReference = makeSample(64, 64);
paintRect(hugeReplacementSource, 3, 3, 61, 61, [235, 40, 90, 255]);
const hugeReplacementPlan = buildCpuBlendMatchPlanFromSamples({
  documentId: 9,
  layerId: 44,
  layerName: "mostly replaced",
  bounds: { left: 0, top: 0, right: 64, bottom: 64 },
  previewCacheKey: "mostly-replaced-fixture",
  config: cpuFallbackPlan.config,
  sourceSample: { ...hugeReplacementSource, scaleX: 1, scaleY: 1, stats: buildStats(hugeReplacementSource) },
  referenceSample: { ...hugeReplacementReference, scaleX: 1, scaleY: 1, stats: buildStats(hugeReplacementReference) },
  fastFallback: true
});
assert.equal(hugeReplacementPlan.alignment.colorInferenceLimited, true, "very small shared area must stop color inference");
assert.equal(hugeReplacementPlan.color.profile, null);
assert.deepEqual(hugeReplacementPlan.color.corrections.colorBalance, { cyanRed: 0, magentaGreen: 0, yellowBlue: 0 });

for (const allowRebuild of [true, false]) {
  const stale = structuredClone(hugeReplacementPlan);
  stale.color.version = 0;
  stale.color.corrections.brightness = 25;
  const resolved = resolveBlendMatchColorPlan({
    plan: stale, config: cpuFallbackPlan.config, alignment: stale.alignment, allowRebuild,
    sourceSample: { ...hugeReplacementSource, stats: buildStats(hugeReplacementSource) },
    referenceSample: { ...hugeReplacementReference, stats: buildStats(hugeReplacementReference) }
  });
  assert.equal(resolved.rebuilt, allowRebuild);
  assert.equal(resolved.colorProfile, null);
  assert.deepEqual(resolved.corrections, hugeReplacementPlan.color.corrections, "cache miss must respect the shared-area veto");
}

const stableColorSource = makeSample(96, 80, [82, 106, 132, 255]);
const stableColorReference = makeSample(96, 80, [105, 129, 155, 255]);
const stableColorPlan = buildAllSharedColorPlan(stableColorSource, stableColorReference, "stable-color-baseline");
const residualOutlierSource = makeSample(96, 80, [82, 106, 132, 255]);
paintRect(residualOutlierSource, 26, 17, 64, 54, [244, 58, 122, 255]);
const residualOutlierPlan = buildAllSharedColorPlan(residualOutlierSource, stableColorReference, "stable-color-residual-outlier");
const stableProfile = stableColorPlan.color.profile;
const residualProfile = residualOutlierPlan.color.profile;
assert.ok(stableProfile && residualProfile, "robust shared-region ColorPlans must be available");
assert.equal(stableColorPlan.color.previewRenderable, true, "profile ColorPlan must be renderable in preview");
const sharedColorOptions = {
  config: colorConsistencyConfig,
  corrections: stableColorPlan.color.corrections,
  profile: stableProfile
};
const sharedRgb = applyBlendMatchColorToRgb(82, 106, 132, sharedColorOptions);
const sharedRgba = applyBlendMatchColorToRgba({ width: 1, height: 1, scaleX: 1, scaleY: 1, data: new Uint8Array([82, 106, 132, 255]) }, sharedColorOptions);
assert.deepEqual(Array.from(sharedRgba.data), [...sharedRgb, 255], "RGBA and preview RGB color paths must agree");
assert.ok(Math.abs(residualProfile.midDelta - stableProfile.midDelta) < 1.5, "a minority changed region must not drag global luminance correction");
assert.ok(Math.abs(residualProfile.uDelta - stableProfile.uDelta) < 1.5, "a minority changed region must not drag blue/yellow correction");
assert.ok(Math.abs(residualProfile.vDelta - stableProfile.vDelta) < 1.5, "a minority changed region must not drag red/cyan correction");
assert.ok(Math.abs(residualProfile.saturationFactor - stableProfile.saturationFactor) < 0.025, "a high-saturation changed region must not drag saturation correction");

const thresholdSource = makeSample(72, 64, [92, 108, 124, 255]);
const thresholdReferenceLow = makeSample(72, 64, [109, 125, 141, 255]);
const thresholdReferenceHigh = makeSample(72, 64, [111, 127, 143, 255]);
const thresholdLowProfile = buildAllSharedColorPlan(thresholdSource, thresholdReferenceLow, "continuous-threshold-low").color.profile;
const thresholdHighProfile = buildAllSharedColorPlan(thresholdSource, thresholdReferenceHigh, "continuous-threshold-high").color.profile;
assert.ok(thresholdHighProfile.mismatchSeverity > thresholdLowProfile.mismatchSeverity, "mismatch response should increase continuously");
assert.ok(Math.abs(thresholdHighProfile.midDelta - thresholdLowProfile.midDelta) < 3, "nearby casts must not trigger a discontinuous strategy jump");
assert.ok(thresholdLowProfile.evidenceReliability > 0.98 && thresholdHighProfile.evidenceReliability > 0.98, "full shared evidence should retain correction strength");

// Use a known inverse warp, the same coordinate convention as the output sampler.
// Two ramp channels measure endpoint error independently of the texture used to fit it.
function measureWarp(name, flow, { config = {}, gpuTransform = null, replaceCenter = false, sparse = false } = {}) {
  const w = 176, h = 144;
  const source = makeSample(w, h), reference = makeSample(w, h), coordinates = makeSample(w, h);
  function pattern(x, y) {
    if (sparse && (x < 50 || x > 125 || y < 38 || y > 108)) return 122;
    return 122 + 29 * Math.sin(0.38 * x + 0.12 * y) + 24 * Math.cos(0.31 * y - 0.18 * x) +
      22 * Math.sin(0.16 * x + Math.sin(0.11 * y) * 3) + 18 * Math.cos(0.011 * x * y);
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const [dx, dy] = flow(x, y);
    source.data.fill(Math.round(pattern(x, y)), i, i + 3);
    reference.data.fill(Math.round(pattern(x + dx, y + dy)), i, i + 3);
    coordinates.data.set([(x % 32) * 8, (y % 32) * 8, 0, 255], i);
  }
  if (replaceCenter) paintRect(reference, 58, 42, 120, 98, [228, 48, 64, 255]);
  const options = {
    config: { ...getBlendMatchConfig({ mode: "natural", alignmentMaxOffset: 12, alignmentScaleEnabled: false, alignmentMaxScale: 0, alignmentMaxStretch: 0, alignmentMaxRotation: 0 }), ...config },
    sourceSample: { ...source, scaleX: 1, scaleY: 1, stats: buildStats(source) },
    referenceSample: { ...reference, scaleX: 1, scaleY: 1, stats: buildStats(reference) },
    bounds: { left: 0, top: 0, right: w, bottom: h }, documentId: 20, layerId: 2, previewCacheKey: name
  };
  const planned = gpuTransform ? buildTrustedGpuBlendMatchPlanFromSamples({
    ...options,
    gpuPlan: {
      alignment: { ...gpuTransform, backend: "webgl2", confidence: 0.8, score: 0.86, secondScore: 0.68, scoreGap: 0.18, sampleCount: 850 },
      sharedMask: { width: w, height: h, base64: Buffer.alloc(w * h, 255).toString("base64"), sharedRatio: 1, excludedRatio: 0, effectiveWeight: w * h }
    }
  }).plan : buildCpuBlendMatchPlanFromSamples(options);
  const aligned = applyGlobalAndLocalWarp(coordinates, planned.alignment, source) || coordinates;
  let sum = 0, count = 0;
  for (let y = 8; y < h - 8; y++) for (let x = 8; x < w - 8; x++) {
    if (sparse && (x < 50 || x > 125 || y < 38 || y > 108)) continue;
    if (x % 32 < 8 || x % 32 > 23 || y % 32 < 8 || y % 32 > 23) continue;
    const i = (y * w + x) * 4;
    const [dx, dy] = flow(x, y);
    sum += Math.hypot((aligned.data[i] - coordinates.data[i]) / 8 - dx, (aligned.data[i + 1] - coordinates.data[i + 1]) / 8 - dy);
    count++;
  }
  return { error: sum / count, local: planned.alignment.localDeformation, ms: planned.alignment.search?.timings?.localMeshMs };
}

const wave = measureWarp("opposing-local-motion", (x, y) => [3 + 2.8 * Math.sin(y / 31), -1 + 2 * Math.sin(x / 43)]);
const bulge = measureWarp("stationary-background", (x, y) => {
  const weight = Math.exp(-(((x - 86) / 30) ** 2 + ((y - 72) / 33) ** 2));
  return [4 * weight, -2 * weight];
});
const rigid = measureWarp("rigid-motion", () => [3, -2]);
const replacement = measureWarp("replacement-only", () => [0, 0], { replaceCenter: true });
function sparseFlow(x, y) {
  const bump = Math.exp(-(((x - 88) / 30) ** 2 + ((y - 72) / 29) ** 2));
  return [3.5 * bump, -1.5 * bump];
}
const sparse = measureWarp("isolated-texture", sparseFlow, { sparse: true });
const sparseGlobal = measureWarp("isolated-texture-global-only", sparseFlow, { sparse: true, config: { localAlignmentEnabled: false } });
const angle = -1.6 * Math.PI / 180;
function rotatedWave(x, y) {
  return [
    (Math.cos(angle) * (x - 88) - Math.sin(angle) * (y - 72)) / 1.02 - (x - 88) + 2.4 * Math.sin(y / 30),
    (Math.sin(angle) * (x - 88) + Math.cos(angle) * (y - 72)) / 0.99 - (y - 72) + 1.8 * Math.cos(x / 40)
  ];
}
const affine = measureWarp("affine-with-local-residual", rotatedWave, { config: {
  alignmentScaleEnabled: true, alignmentMaxScale: 2, alignmentMaxStretch: 2, alignmentMaxRotation: 1.6
} });
const gpuAffine = measureWarp("trusted-gpu-affine-with-local-residual", rotatedWave, { gpuTransform: {
  applied: true, sampleDx: 0, sampleDy: 0, sampleRotation: 1.6, sampleScaleX: 1.02, sampleScaleY: 0.99
} });
console.log("Mean endpoint error in sample pixels:", { wave, bulge, rigid, affine, gpuAffine });
assert.ok(wave.local && wave.error < 0.6);
assert.ok(bulge.local && bulge.error < 0.4);
assert.ok(!rigid.local && rigid.error < 0.05);
assert.ok(!replacement.local && replacement.error < 0.05, "a repainted subject must not move the document");
assert.ok(sparse.local && sparse.error < sparseGlobal.error * 0.7, "isolated texture should improve over global alignment");
assert.ok(affine.local && affine.error < 0.8);
assert.ok(gpuAffine.local && gpuAffine.error < 0.7);

const tonalSource = makeSample(96, 72), tonalReference = makeSample(96, 72);
for (let p = 0; p < 96 * 72; p++) {
  const y = 45 + (p % 96) * 1.8;
  const cast = Math.max(-1, Math.min(1, (y - 128) / 60)) * 18;
  tonalSource.data.set([y - cast, y, y + cast, 255], p * 4);
  tonalReference.data.set([y, y, y, 255], p * 4);
}
const tonalPlan = buildAllSharedColorPlan(tonalSource, tonalReference, "opposing-tonal-casts");
const tonalOutput = applyBlendMatchColorToRgba(tonalSource, { profile: tonalPlan.color.profile });
const commonProfile = { ...tonalPlan.color.profile, tonalChroma: null };
const commonOutput = applyBlendMatchColorToRgba(tonalSource, { profile: commonProfile });
let chromaError = 0;
const bandGain = [0, 0];
for (let p = 0; p < tonalOutput.data.length; p += 4) {
  const residual = Math.abs(tonalOutput.data[p] - tonalOutput.data[p + 2]);
  chromaError += residual;
  const band = tonalReference.data[p] < 128 ? 0 : 1;
  bandGain[band] += Math.abs(commonOutput.data[p] - commonOutput.data[p + 2]) - residual;
}
chromaError /= tonalSource.width * tonalSource.height;
console.log("Opposing tonal casts, mean absolute red-blue residual:", chromaError.toFixed(3));
assert.ok(tonalPlan.color.profile.tonalChroma && chromaError < 14);
assert.ok(bandGain.every(gain => gain > 0), "each exposure band should improve independently");
for (const limit of [0, 255]) {
  assert.deepEqual(applyBlendMatchColorToRgb(limit, limit, limit, { profile: tonalPlan.color.profile }),
    applyBlendMatchColorToRgb(limit, limit, limit, { profile: commonProfile }));
}
assert.equal(stableProfile.tonalChroma, null, "one exposure band cannot support split-tone inference");

// Full default-config affine accuracy & performance regression guard.
{
  const w = 384, h = 384;
  const makeTextured = (dx = 0, dy = 0, sx = 1, sy = 1, rotDeg = 0) => {
    const data = new Uint8Array(w * h * 4);
    const rad = -rotDeg * Math.PI / 180;
    const c = Math.cos(rad), s = Math.sin(rad);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const lx = x - w / 2, ly = y - h / 2;
        const px = (lx * c - ly * s) / sx + w / 2 + dx;
        const py = (lx * s + ly * c) / sy + h / 2 + dy;
        const v1 = Math.sin(px * 0.13) * Math.cos(py * 0.11) * 60 + Math.sin((px + py) * 0.05) * 50 + 128;
        const v2 = ((Math.floor(px / 23) + Math.floor(py / 19)) % 2 === 0 ? 35 : -35);
        const i = (y * w + x) * 4;
        data[i] = Math.max(0, Math.min(255, Math.round(v1 + v2)));
        data[i + 1] = Math.max(0, Math.min(255, Math.round(v1 * 0.9 - v2 * 0.4 + 12)));
        data[i + 2] = Math.max(0, Math.min(255, Math.round(v1 * 0.8 + Math.sin(px * 0.07) * 30 + 20)));
        data[i + 3] = 255;
      }
    }
    return { width: w, height: h, scaleX: 4, scaleY: 4, data, stats: buildStats({ width: w, height: h, data }) };
  };
  const affineRef = makeTextured(0, 0, 1, 1, 0);
  const affineSrc = makeTextured(3, -2, 1.015, 0.99, 1.25);
  const affinePlan = buildCpuBlendMatchPlanFromSamples({
    documentId: 99,
    layerId: 100,
    layerName: "default-config-affine-perf",
    bounds: { left: 0, top: 0, right: w * 4, bottom: h * 4 },
    previewCacheKey: "default-config-affine-perf",
    config: getBlendMatchConfig({}),
    sourceSample: affineSrc,
    referenceSample: affineRef
  });
  const timings = affinePlan.alignment.search?.timings || {};
  assert.ok(affinePlan.alignment.applied, "full default-config affine shift must be detected");
  assert.ok(Math.abs(affinePlan.alignment.sampleDx + 3) <= 1, `sampleDx mismatch: ${affinePlan.alignment.sampleDx}`);
  assert.ok(Math.abs(affinePlan.alignment.sampleDy - 2) <= 1, `sampleDy mismatch: ${affinePlan.alignment.sampleDy}`);
  assert.ok(Math.abs(affinePlan.alignment.rotation + 1.25) <= 0.3, `rotation mismatch: ${affinePlan.alignment.rotation}`);
  assert.ok(Math.abs(affinePlan.alignment.scaleXPercent - (100 / 1.015)) <= 0.6, `scaleX mismatch: ${affinePlan.alignment.scaleXPercent}`);
  assert.ok(Math.abs(affinePlan.alignment.scaleYPercent - (100 / 0.99)) <= 0.6, `scaleY mismatch: ${affinePlan.alignment.scaleYPercent}`);
  assert.ok(timings.refineMs < 500, `affine refine must stay fast (<500ms), got ${timings.refineMs}ms`);
  console.log(`Default-config 384x384 affine benchmark: refine=${timings.refineMs}ms, global=${timings.globalSearchMs}ms, total=${timings.totalMs}ms.`);
}

{
  const gpuAlignmentSource = await readFile(new URL("../src/webview/blend-match/gpu/webgl-alignment.js", import.meta.url), "utf8");
  for (const token of ["SCORE_COMBINED_SHADER", "reducePairLevels", "distinctSecond"]) {
    assert.ok(gpuAlignmentSource.includes(token), `webgl-alignment.js must retain optimization token: ${token}`);
  }
}

console.log("Blend-match reference tests passed. Run tests/blend-match-webgl.html in a WebGL2 browser for GPU readback coverage.");
