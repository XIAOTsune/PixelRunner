import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { captureDocumentPreview, placeSkinRetouchPixels, stageSkinRetouchPixels } from "../src/host/photoshop/service.js";
import { createFaceProtectionRegions, getSelectedRetouchFace, projectFaceProtectionRegions, rasterizeFaceProtection } from "../src/webview/skin-retouch/face-protection.js";
import { getNeuralCrop, projectNeuralSkinRetouch } from "../src/webview/skin-retouch/neural-retouch.js";
import { findInpaintingCandidates, INPAINT_SIZE, makeInpaintingInput, packInpaintingPatch } from "../src/webview/skin-retouch/inpainting.js";
import {
  buildPlacementMaskImageData,
  computeSkinMask,
  createSkinRetouchCache,
  normalizeSkinRetouchParams,
  renderSkinRetouch,
  renderSkinRetouchOverlay,
  renderSkinRetouchTiledAsync,
  sampleAverageRgbAtNormalized
} from "../src/webview/skin-retouch/renderer.js";

// Local healing must respond to both dark and red marks without flattening a continuous shadow.
{
  const width = 256;
  const height = 224;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const shade = 23 * Math.tanh((x - 166) / 8);
      const pores = 3 * Math.sin(x * 2.2) * Math.cos(y * 2.1);
      const red = Math.exp(-((x - 100) ** 2 + (y - 90) ** 2) / 32);
      const dark = 32 * Math.exp(-((x - 123) ** 2 + (y - 151) ** 2) / 38);
      const base = shade + pores - dark;
      data.set([205 + base + 12 * red, 156 + base - 22 * red, 131 + base - 13 * red, 255], (y * width + x) * 4);
    }
  }
  const source = { width, height, data };
  const render = (blemishRemove) => renderSkinRetouch(source, {
    blemishRemove, smoothness: 0, textureKeep: 100
  }, { referenceLongEdge: 1600 }).effect;
  const untreated = render(0);
  const treated = render(70);
  const lightness = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
  const redness = ([r, g]) => r - g;
  const contrast = (image, measure, x1, y1, x2, y2) => Math.abs(
    measure(getRgb(image, x1, y1)) - measure(getRgb(image, x2, y2))
  );
  assert.ok(contrast(treated, redness, 100, 90, 100, 108) < 0.45 * contrast(untreated, redness, 100, 90, 100, 108));
  assert.ok(contrast(treated, lightness, 123, 151, 123, 131) < 0.45 * contrast(untreated, lightness, 123, 151, 123, 131));
  assert.ok(Math.abs(contrast(treated, lightness, 176, 115, 156, 115)
    - contrast(untreated, lightness, 176, 115, 156, 115)) <= 2);
}

// A small selection on either face should select its scale even when it misses the face-box center.
{
  const faces = [
    { box: { x: -4, y: 10, width: 28, height: 40 } },
    { box: { x: 45, y: 20, width: 19, height: 26 } }
  ];
  const selection = new Float32Array(80 * 60);
  assert.equal(getSelectedRetouchFace(faces, selection, 80, 60), null);
  selection[46 * 80 + 23] = 1;
  assert.equal(getSelectedRetouchFace(faces, selection, 80, 60), faces[0]);
  selection[25 * 80 + 52] = 1;
  assert.equal(getSelectedRetouchFace(faces, selection, 80, 60), null);
}

// A projected model map must stay within the selection and match the native tiled result.
{
  const source = createSyntheticPortrait();
  const { width, height } = source;
  const selectionMask = new Float32Array(width * height).fill(1);
  selectionMask[90 * width + 92] = 0;
  const bounds = { left: 300, top: 200, right: 620, bottom: 520 };
  const crop = getNeuralCrop(source, { x: 52, y: 50, width: 70, height: 80 });
  const maps = {
    crop,
    blend: { size: 4, data: new Float32Array(4 * 4 * 3).fill(0.67) },
    blemishes: { size: 4, data: new Float32Array(4 * 4).fill(0.8) }
  };
  const frame = { width, height, bounds };
  const neural = projectNeuralSkinRetouch(maps, frame, frame);
  const options = { selectionMask, neural, wantUnmasked: true };
  const reference = renderSkinRetouch(source, {}, { selectionMask });
  const treated = renderSkinRetouch(source, {}, options);
  assert.deepEqual(getRgb(treated.effect, 92, 90), getRgb(source, 92, 90));
  assert.notDeepEqual(getRgb(reference.effect, 95, 95), getRgb(treated.effect, 95, 95));
  assert.deepEqual(getRgb(reference.effect, 10, 10), getRgb(treated.effect, 10, 10));
  const tiled = await renderSkinRetouchTiledAsync(source, {}, { ...options, nativeMask: true, tileSize: 64 });
  assert.equal(tiled.maskBytes[90 * width + 92], 0);
  assert.deepEqual(getRgb(tiled.retouchedUnmasked, 95, 95), getRgb(treated.retouchedUnmasked, 95, 95));
  const detail = projectNeuralSkinRetouch(maps, frame, {
    width: 80, height: 80, bounds: { left: 380, top: 280, right: 460, bottom: 360 }
  });
  assert.equal(detail.left, crop.left * 2 - 80);
  assert.equal(detail.top, crop.top * 2 - 80);
  assert.equal(detail.width, crop.edge * 2);
}

function createSyntheticPortrait(width = 160, height = 160) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      // Default: cool blue studio background
      let r = 42;
      let g = 112;
      let b = 208;

      // Skin face oval centered at (80, 80)
      const dx = (x - 80) / 56;
      const dy = (y - 80) / 64;
      const inFace = dx * dx + dy * dy <= 1;
      if (inFace) {
        // Gentle 3D shading gradient across face (macro lighting)
        const shade = 1 - 0.14 * dx * dx - 0.08 * dy;
        // Fine 2px micro-pore texture
        const pore = ((x % 2 === 0 ? 1 : -1) * (y % 2 === 0 ? 1 : -1)) * 5;
        r = 216 * shade + pore;
        g = 166 * shade + pore * 0.85;
        b = 138 * shade + pore * 0.7;

        // Dark reddish acne blemish spot around (62, 92), radius 5px
        const bDist = Math.hypot(x - 62, y - 92);
        if (bDist < 5.5) {
          const spotW = Math.cos((bDist / 5.5) * (Math.PI / 2));
          r -= 24 * spotW;
          g -= 58 * spotW;
          b -= 52 * spotW;
        }

        // Sharp dark eyelash / eye border feature at y = 58..61, x = 52..72
        if (y >= 58 && y <= 60 && x >= 52 && x <= 74) {
          r = 18;
          g = 15;
          b = 16;
        }
        // Crisp bright catchlight right next to lash at y = 61..63, x = 56..68
        if (y >= 61 && y <= 63 && x >= 56 && x <= 68) {
          r = 242;
          g = 238;
          b = 235;
        }
      }

      // Warm wooden prop in bottom-right corner (similar hue to skin, for exclude-eyedropper test)
      if (x >= 126 && y >= 126) {
        r = 178;
        g = 128;
        b = 92;
      }

      data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

function getRgb(img, x, y) {
  const idx = (y * img.width + x) * 4;
  return [img.data[idx], img.data[idx + 1], img.data[idx + 2]];
}

const portrait = createSyntheticPortrait();

// The patch geometry is canonical. It crosses the x=64 tile split, a lasso
// hole and transparent source pixels. The loupe projects the same patch.
{
  const width = 160;
  const height = 160;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) pixels.set([194, 141, 113, 255], i * 4);
  for (let y = 92; y < 102; y += 1) {
    for (let x = 60; x < 72; x += 1) pixels.set([180, 75, 72, 255], (y * width + x) * 4);
  }
  const source = { width, height, data: pixels };
  const selectionMask = new Float32Array(width * height).fill(1);
  const paintMask = new Float32Array(width * height);
  const hole = 96 * width + 63;
  const transparent = 94 * width + 65;
  const handMask = 97 * width + 67;
  selectionMask[hole] = 0;
  pixels[transparent * 4 + 3] = 130;
  paintMask[handMask] = -1;
  const size = 128;
  const probs = new Float32Array(size * size);
  for (let y = 74; y < 80; y += 1) {
    probs.fill(0.68, y * size + 48, y * size + 52);
    probs.fill(0.54, y * size + 54, y * size + 57);
  }
  const crop = { left: 0, top: 0, edge: width };
  const blemishes = { data: probs, size };
  const candidates = findInpaintingCandidates(blemishes, crop, source, { selectionMask });
  assert.equal(candidates.length, 1, "Overlapping expanded marks share one inference crop");
  const inputPixels = new Uint8ClampedArray(INPAINT_SIZE ** 2 * 4).fill(255);
  const input = makeInpaintingInput(inputPixels, candidates[0].alpha);
  const center = candidates[0].alpha.findIndex((alpha) => alpha === 255) * 4;
  assert.deepEqual([...input.slice(center, center + 4)], [0, 0, 0, 0], "Holes are zero RGB with a zero known mask");
  assert.deepEqual([...input.slice(0, 4)], [1, 1, 1, 1], "Known RGB is normalized to [-1, 1]");
  const prediction = new Float32Array(INPAINT_SIZE ** 2 * 3);
  for (let i = 0; i < prediction.length; i += 3) prediction.set([0.79, 0.38, 0.17], i);
  const patch = packInpaintingPatch(candidates[0], prediction);
  const frame = { width, height, bounds: { left: 100, top: 200, right: 260, bottom: 360 } };
  const blend = { size: 2, data: new Float32Array(12).fill(0.5) };
  const maps = { crop, blend, blemishes, repairs: [patch, { ...patch, left: patch.left + 2 }] };
  const neural = projectNeuralSkinRetouch(maps, frame, frame);
  const loupe = projectNeuralSkinRetouch(maps, frame,
    { width: 40, height: 40, bounds: { left: 150, top: 280, right: 190, bottom: 320 } });
  assert.equal(loupe.repairs[0].left, patch.left - 50);
  assert.equal(loupe.repairs[0].top, patch.top - 80);
  const options = { selectionMask, paintMask, neural, wantUnmasked: true };
  const params = { strength: 100, smoothness: 0, blemishRemove: 100 };
  const rendered = renderSkinRetouch(source, params, options);
  const prior = renderSkinRetouch(source, params, { ...options, neural: { ...neural, repairs: [] } });
  assert.ok(rendered.effect.data[(98 * width + 64) * 4] > prior.effect.data[(98 * width + 64) * 4] + 12);
  for (const i of [hole, transparent, handMask]) {
    assert.deepEqual(rendered.effect.data.slice(i * 4, i * 4 + 4), prior.effect.data.slice(i * 4, i * 4 + 4));
  }
  const tiled = await renderSkinRetouchTiledAsync(source, params, { ...options, nativeMask: true, tileSize: 64 });
  assert.deepEqual(tiled.retouchedUnmasked.data, rendered.retouchedUnmasked.data, "Inpainting is invariant across output tiles");
  const layered = await renderSkinRetouchTiledAsync(source, params, { ...options, outputMode: "layered", nativeMask: true, tileSize: 64 });
  for (let i = 0; i < pixels.length; i += 4) {
    if (!tiled.maskBytes[i / 4]) continue;
    for (let c = 0; c < 3; c += 1) {
      const composed = layered.lowLayer.data[i + c] + 2 * layered.highLayer.data[i + c] - 255;
      assert.ok(Math.abs(composed - tiled.retouchedUnmasked.data[i + c]) <= 2);
    }
  }
  const without = { ...options, neural: { ...neural, repairs: [] } };
  assert.deepEqual(renderSkinRetouch(source, { ...params, blemishRemove: 0 }, options).effect.data,
    renderSkinRetouch(source, { ...params, blemishRemove: 0 }, without).effect.data);
  assert.deepEqual(renderSkinRetouch(source, { ...params, strength: 0 }, options).effect.data, pixels);
  const excluded = findInpaintingCandidates(blemishes, crop, source, { faceRegions: [{
    points: [{ x: 50, y: 87 }, { x: 80, y: 87 }, { x: 80, y: 104 }, { x: 50, y: 104 }], padding: 1, feather: 3
  }] });
  assert.equal(excluded.length, 0, "Candidates covered by feature protection have no repair inference");
}

// 1. Skin color mask detects skin, rejects cool background & deep dark eye lashes, supports exclude eyedropper
{
  const params = normalizeSkinRetouchParams({ skinTolerance: 55, shadowProtect: 45, maskFeather: 2 });
  const mask = computeSkinMask(portrait.data, portrait.width, portrait.height, params);
  const cheekMask = mask[95 * portrait.width + 100];
  const bgMask = mask[10 * portrait.width + 10];
  const lashMask = mask[59 * portrait.width + 62];
  assert.ok(cheekMask > 0.78, `Cheek skin should have high mask weight, got ${cheekMask}`);
  assert.ok(bgMask < 0.05, `Blue background should be excluded, got ${bgMask}`);
  assert.ok(lashMask < 0.15, `Dark eyelash should be protected by shadow guard, got ${lashMask}`);

  // Sample warm wooden prop as negative exclude sample -> carves out prop while keeping cheek
  const propSample = sampleAverageRgbAtNormalized(portrait, 142 / 159, 142 / 159, 2);
  const carvedParams = normalizeSkinRetouchParams({
    ...params,
    excludeSamples: [propSample]
  });
  const carvedMask = computeSkinMask(portrait.data, portrait.width, portrait.height, carvedParams);
  const propMaskBefore = mask[142 * portrait.width + 142];
  const propMaskAfter = carvedMask[142 * portrait.width + 142];
  assert.ok(propMaskAfter < propMaskBefore * 0.35 && propMaskAfter < 0.2, `Exclude sample must suppress warm background prop (${propMaskBefore} -> ${propMaskAfter})`);
  assert.ok(carvedMask[95 * portrait.width + 100] > 0.55, "Excluding dark wood prop should keep cheek skin selected");
}

// 2. Three-band retouch suppresses blemish spot, preserves fine pore texture, and protects sharp eye boundary
{
  const result = renderSkinRetouch(portrait, {
    strength: 95,
    smoothness: 80,
    blemishRemove: 85,
    textureKeep: 90,
    edgeProtect: 88,
    toneEvenness: 55,
    radius: 16,
    maskFeather: 2
  }, { includeLayers: true });

  // Measure blemish contrast before vs after relative to neighboring clean cheek
  const origBlemish = getRgb(portrait, 62, 92);
  const origClean = getRgb(portrait, 80, 92);
  const origDelta = Math.hypot(origClean[0] - origBlemish[0], origClean[1] - origBlemish[1], origClean[2] - origBlemish[2]);

  const outBlemish = getRgb(result.effect, 62, 92);
  const outClean = getRgb(result.effect, 80, 92);
  const outDelta = Math.hypot(outClean[0] - outBlemish[0], outClean[1] - outBlemish[1], outClean[2] - outBlemish[2]);
  assert.ok(outDelta < origDelta * 0.65, `Blemish delta should drop substantially (${origDelta.toFixed(1)} -> ${outDelta.toFixed(1)})`);

  // Measure high-frequency pore retention: textureKeep=95 retains much more 2px alternating texture than textureKeep=0
  const smoothNoTex = renderSkinRetouch(portrait, {
    strength: 95,
    smoothness: 80,
    blemishRemove: 70,
    textureKeep: 0,
    edgeProtect: 80,
    radius: 16,
    maskFeather: 2
  });
  let texDiffHigh = 0;
  let texDiffZero = 0;
  for (let y = 85; y < 105; y += 1) {
    for (let x = 92; x < 112; x += 1) {
      const p1 = getRgb(result.effect, x, y)[0];
      const p2 = getRgb(result.effect, x + 1, y)[0];
      texDiffHigh += Math.abs(p1 - p2);

      const q1 = getRgb(smoothNoTex.effect, x, y)[0];
      const q2 = getRgb(smoothNoTex.effect, x + 1, y)[0];
      texDiffZero += Math.abs(q1 - q2);
    }
  }
  assert.ok(texDiffHigh > texDiffZero * 1.8, `High textureKeep must retain micro pores (${texDiffHigh} vs ${texDiffZero})`);

  // Measure sharp eye border protection: dark lash vs bright catchlight contrast stays crisp
  const edgeGateAtEye = result.edgeGate[60 * portrait.width + 62];
  assert.ok(edgeGateAtEye > 0.55, `Dense high-contrast eye edge must trigger feature protection gate, got ${edgeGateAtEye}`);
  const origEyeContrast = getRgb(portrait, 62, 62)[0] - getRgb(portrait, 62, 59)[0];
  const outEyeContrast = getRgb(result.effect, 62, 62)[0] - getRgb(result.effect, 62, 59)[0];
  assert.ok(outEyeContrast > origEyeContrast * 0.92, `Sharp eye border must stay crisp (${outEyeContrast} / ${origEyeContrast})`);

  // Halo-free border check: skin pixel sitting right beside the dark blue studio edge (x=134, y=80)
  // must NOT get darkened or blue-shifted by halo bleeding from the background!
  const origBorderSkin = getRgb(portrait, 134, 80);
  const outBorderSkin = getRgb(result.effect, 134, 80);
  assert.ok(Math.abs(outBorderSkin[0] - origBorderSkin[0]) <= 12 && Math.abs(outBorderSkin[2] - origBorderSkin[2]) <= 12,
    `Skin adjacent to background edge must stay halo-free (orig=${origBorderSkin.join(",")}, out=${outBorderSkin.join(",")})`);

  // Background stays untouched
  assert.deepEqual(getRgb(result.effect, 10, 10), getRgb(portrait, 10, 10));

  // Layered output Linear Light exact reconstruction: low + 2*high - 255 ~= retouchedUnmasked
  let maxErr = 0;
  for (let y = 40; y < 120; y += 2) {
    for (let x = 40; x < 120; x += 2) {
      const idx = (y * portrait.width + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        const reconstructed = Math.max(0, Math.min(255, result.lowLayer.data[idx + c] + 2 * result.highLayer.data[idx + c] - 255));
        const err = Math.abs(reconstructed - result.retouchedUnmasked.data[idx + c]);
        if (err > maxErr) maxErr = err;
      }
    }
  }
  assert.ok(maxErr <= 3, `Linear Light layered reconstruction must match single-layer result (maxErr=${maxErr})`);

  // Overlays & 4-corner anchored placement mask
  const skinOverlay = renderSkinRetouchOverlay(portrait, result, "skinMask");
  const edgeOverlay = renderSkinRetouchOverlay(portrait, result, "edgeProtect");
  assert.equal(skinOverlay.data.length, portrait.data.length);
  assert.equal(edgeOverlay.data.length, portrait.data.length);

  const maskImg = buildPlacementMaskImageData(result.effectiveMask, portrait.width, portrait.height);
  assert.ok(maskImg.data[3] >= 1, "Top-left corner must be alpha-anchored >= 1");
  assert.ok(maskImg.data[(portrait.width - 1) * 4 + 3] >= 1, "Top-right corner must be alpha-anchored >= 1");
  assert.ok(maskImg.data[((portrait.height - 1) * portrait.width) * 4 + 3] >= 1, "Bottom-left corner must be alpha-anchored >= 1");
  assert.ok(maskImg.data[(portrait.width * portrait.height - 1) * 4 + 3] >= 1, "Bottom-right corner must be alpha-anchored >= 1");
  assert.ok(maskImg.data[(95 * portrait.width + 100) * 4 + 3] > 180, "Cheek region should have strong mask alpha");
}

// 3. Tiled low-memory async renderer matches single-pass output seamlessly across tile seams (single & layered)
{
  const testParams = {
    strength: 92,
    smoothness: 76,
    blemishRemove: 82,
    textureKeep: 84,
    edgeProtect: 85,
    toneEvenness: 52,
    radius: 14,
    maskFeather: 2
  };
  const reference = renderSkinRetouch(portrait, testParams, { includeLayers: true });

  const progressEvents = [];
  const tiledSingle = await renderSkinRetouchTiledAsync(portrait, testParams, {
    outputMode: "single",
    tileSize: 64,
    maskMaxDim: 160,
    onProgress: (info) => progressEvents.push(info)
  });
  assert.ok(progressEvents.length >= 4, `Expected multi-tile progress updates, got ${progressEvents.length}`);
  assert.equal(progressEvents[progressEvents.length - 1].percent, 100);
  assert.ok(tiledSingle.retouchedUnmasked && !tiledSingle.lowLayer && !tiledSingle.highLayer, "Single mode should only allocate retouchedUnmasked");

  let maxSingleDiff = 0;
  for (let i = 0; i < portrait.data.length; i += 1) {
    const diff = Math.abs(tiledSingle.retouchedUnmasked.data[i] - reference.retouchedUnmasked.data[i]);
    if (diff > maxSingleDiff) maxSingleDiff = diff;
  }
  assert.ok(maxSingleDiff <= 2, `Tiled single-layer render must match non-tiled without seams (maxDiff=${maxSingleDiff})`);

  // Compact placementMask must be 4-corner alpha-anchored
  const pm = tiledSingle.placementMask;
  assert.ok(pm.data[3] >= 1 && pm.data[(pm.width - 1) * 4 + 3] >= 1);
  assert.ok(pm.data[((pm.height - 1) * pm.width) * 4 + 3] >= 1 && pm.data[(pm.width * pm.height - 1) * 4 + 3] >= 1);
  assert.ok(pm.data[(95 * pm.width + 100) * 4 + 3] > 180, "Tiled placement mask should retain strong cheek alpha");

  // Layered tiled mode
  const tiledLayered = await renderSkinRetouchTiledAsync(portrait, testParams, {
    outputMode: "layered",
    tileSize: 64,
    maskMaxDim: 96
  });
  assert.ok(!tiledLayered.retouchedUnmasked && tiledLayered.lowLayer && tiledLayered.highLayer, "Layered mode should only allocate low/high layers");
  assert.equal(tiledLayered.placementMask.width, 96);
  let maxLowDiff = 0;
  let maxHighDiff = 0;
  for (let i = 0; i < portrait.data.length; i += 1) {
    const dL = Math.abs(tiledLayered.lowLayer.data[i] - reference.lowLayer.data[i]);
    const dH = Math.abs(tiledLayered.highLayer.data[i] - reference.highLayer.data[i]);
    if (dL > maxLowDiff) maxLowDiff = dL;
    if (dH > maxHighDiff) maxHighDiff = dH;
  }
  assert.ok(maxLowDiff <= 2 && maxHighDiff <= 2, `Tiled layered render must match non-tiled (lowDiff=${maxLowDiff}, highDiff=${maxHighDiff})`);

  // 1:1 local crop rendered with referenceLongEdge should match full-image radii
  const cropRes = renderSkinRetouch(portrait, testParams, { referenceLongEdge: 3200 });
  assert.equal(cropRes.width, portrait.width);
  assert.ok(cropRes.effect && cropRes.effect.data.length === portrait.data.length);

  // Multi-stage preview cache must match uncached render bit-for-bit across L2/L1/L0 parameter changes
  const cache = createSkinRetouchCache();
  const c0 = renderSkinRetouch(portrait, testParams, { cache });
  const c1 = renderSkinRetouch(portrait, { ...testParams, strength: 70, blemishRemove: 95, textureKeep: 105 }, { cache });
  const u1 = renderSkinRetouch(portrait, { ...testParams, strength: 70, blemishRemove: 95, textureKeep: 105 });
  assert.deepEqual(c1.effect.data, u1.effect.data, "L2 cached render must match uncached render bit-for-bit");
  const c2 = renderSkinRetouch(portrait, { ...testParams, smoothness: 42 }, { cache });
  const u2 = renderSkinRetouch(portrait, { ...testParams, smoothness: 42 });
  assert.deepEqual(c2.effect.data, u2.effect.data, "L1 cached render must match uncached render bit-for-bit");
  const c3 = renderSkinRetouch(portrait, { ...testParams, skinTolerance: 68 }, { cache });
  const u3 = renderSkinRetouch(portrait, { ...testParams, skinTolerance: 68 });
  assert.deepEqual(c3.effect.data, u3.effect.data, "L0 cached render must match uncached render bit-for-bit");
  assert.ok(c0.effect.data.length === portrait.data.length);
}

// Isolated coarse grain and broader blotches should fade while a smooth ramp keeps its shape.
{
  const width = 240;
  const height = 160;
  const data = new Uint8ClampedArray(width * height * 4);
  const clean = new Uint8ClampedArray(data.length);
  const colors = [196, 145, 114];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const shading = x * 0.13 + y * 0.035 + 5 * Math.cos(x / 60);
      const pore = (x + y) % 2 ? 3 : -3;
      const grain = 28 * Math.exp(-((x - 74) ** 2 + (y - 80) ** 2) / 4);
      const blotch = 23 * Math.exp(-((x - 168) ** 2 + (y - 80) ** 2) / 190);
      for (let c = 0; c < 3; c += 1) {
        clean[offset + c] = colors[c] + shading + pore;
        data[offset + c] = colors[c] + shading + pore + grain + blotch;
      }
      clean[offset + 3] = data[offset + 3] = 255;
    }
  }
  const { effect } = renderSkinRetouch({ width, height, data }, {
    strength: 95, smoothness: 80, blemishRemove: 85, textureKeep: 80, radius: 36
  }, { referenceLongEdge: 1600 });
  const red = (bytes, x, y) => bytes[(y * width + x) * 4];
  const deviation = (bytes, x) => Math.abs(red(bytes, x, 80) - red(clean, x, 80));
  assert.ok(deviation(effect.data, 74) < 0.35 * deviation(data, 74), "Coarse bright grain must not be restored by the high band");
  assert.ok(deviation(effect.data, 168) < 0.6 * deviation(data, 168), "Broader blotches should soften");
  assert.ok(deviation(effect.data, 40) <= 2 && deviation(effect.data, 41) <= 2, "The naturally smooth ramp needs little correction");
  assert.ok(Math.abs(red(effect.data, 40, 80) - red(effect.data, 41, 80)) >= 4, "Even pores should remain visible");
}

// Default settings should separate dense coarse texture from soft facial contours.
{
  const width = 420;
  const height = 250;
  const data = new Uint8ClampedArray(width * height * 4);
  const channels = [202, 151, 123];
  const lipColor = [8, -13, -8];
  const contour = [];
  const textureProjection = (x, y) => Math.sin(2 * Math.PI * x / 9) * Math.sin(2 * Math.PI * y / 10);
  const pores = (x, y) => (x + y) % 2 ? 1 : -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const shading = 0.025 * x + 0.018 * y;
      const fine = 2.7 * pores(x, y);
      const grain = x < 180 ? 7.8 * textureProjection(x, y)
        + 4.2 * Math.sin(2 * Math.PI * (x + y) / 12) * Math.sin(2 * Math.PI * (x - y) / 15) : 0;
      const foldDistance = y - 139 - 3 * Math.sin(x / 23);
      const lipDistance = y - 182 - 2 * Math.sin(x / 18);
      const stepDistance = y - 65 - 6 * Math.sin((x - 240) / 22);
      const fold = x > 207 ? -25 * Math.exp(-Math.pow(foldDistance / 3.1, 2)) : 0;
      const lip = x > 207 ? 1 / (1 + Math.exp(-lipDistance / 1.5)) : 0;
      const softStep = x > 207 ? 18 * (1 / (1 + Math.exp(-stepDistance / 1.6)) - 0.5) : 0;
      const offset = (y * width + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        data[offset + c] = channels[c] + shading + fine + grain + fold + softStep + lip * lipColor[c];
      }
      data[offset + 3] = 255;
      if (x >= 234 && x <= 384 && (Math.abs(foldDistance) < 4 || Math.abs(lipDistance) < 3)) {
        contour.push(offset);
      }
    }
  }
  const source = { width, height, data };
  const options = { referenceLongEdge: 1600 };
  const output = renderSkinRetouch(source, {}, { ...options, wantUnmasked: true });
  const tiled = await renderSkinRetouchTiledAsync(source, {}, { ...options, tileSize: 128, nativeMask: true });
  const compareTexture = (pixels, left, right, top, bottom) => {
    let fine = 0;
    let grain = 0;
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const response = pixels[(y * width + x) * 4] - channels[0] - 0.025 * x - 0.018 * y;
        fine += response * pores(x, y);
        grain += response * textureProjection(x, y);
      }
    }
    return { fine, grain };
  };
  const before = compareTexture(data, 26, 152, 26, 214);
  const after = compareTexture(output.effect.data, 26, 152, 26, 214);
  assert.ok(after.grain < 0.40 * before.grain, "Default retouch must attenuate repetitive mid-scale grain");
  assert.ok(after.fine > 0.58 * before.fine, "Fine pores should survive among coarse grains");
  const cleanBefore = compareTexture(data, 230, 390, 12, 44);
  const cleanAfter = compareTexture(output.effect.data, 230, 390, 12, 44);
  assert.ok(cleanAfter.fine > 0.78 * cleanBefore.fine, "Already even pores should keep most of their contrast");

  for (const offset of contour) {
    for (let c = 0; c < 3; c += 1) {
      assert.ok(Math.abs(output.effect.data[offset + c] - data[offset + c]) <= 1,
        "Warm, moderate-contrast folds and lip edges should stay sharp");
    }
  }
  for (let i = 0; i < width * height; i += 1) {
    const coverage = tiled.maskBytes[i] / 255;
    for (let c = 0; c < 3; c += 1) {
      const offset = i * 4 + c;
      const original = data[offset];
      const composited = Math.round(original + (tiled.retouchedUnmasked.data[offset] - original) * coverage);
      assert.ok(Math.abs(composited - output.effect.data[offset]) <= 1,
        "Native layer plus its mask should reconstruct the preview across tile edges");
    }
  }
}

// Full feature interiors must keep original pixels even when they match skin
// color or are explicitly painted into a broad Photoshop selection.
{
  const width = 260;
  const height = 210;
  const data = new Uint8ClampedArray(width * height * 4);
  const selectionMask = new Float32Array(width * height).fill(1);
  const paintMask = new Float32Array(width * height).fill(1);
  const landmarks = Array.from({ length: 68 }, () => ({ x: 130, y: 106 }));
  const ellipse = (start, count, cx, cy, rx, ry, tilt) => {
    for (let i = 0; i < count; i += 1) {
      const angle = i * 2 * Math.PI / count;
      const x = rx * Math.cos(angle);
      landmarks[start + i] = { x: cx + x, y: cy + ry * Math.sin(angle) + tilt * x };
    }
  };
  for (let i = 0; i < 5; i += 1) {
    landmarks[17 + i] = { x: 75 + i * 10, y: 49 - i * 2 };
    landmarks[22 + i] = { x: 143 + i * 10, y: 34 - i * 2 };
  }
  ellipse(36, 6, 105, 69, 19, 9, -0.26);
  ellipse(42, 6, 160, 54, 19, 9, -0.26);
  ellipse(48, 12, 137, 133, 32, 13, -0.22);
  landmarks[30] = { x: 130, y: 96 };
  ellipse(31, 5, 130, 104, 13, 4, -0.26);
  const regions = createFaceProtectionRegions(landmarks);
  assert.equal(regions.length, 6);
  const protection = rasterizeFaceProtection(regions, width, height, 0, 0);
  assert.equal(protection[45 * width + 95], 1, "Eyebrows should be protected at their landmarks");
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const grain = 10 * Math.sin(x * 0.69) * Math.sin(y * 0.63);
      const specular = 13 * Math.exp(-((x - 131) ** 2 + (y - 135) ** 2) / 14);
      data.set([203 + grain + specular, 152 + grain + specular, 124 + grain + specular, 255], (y * width + x) * 4);
    }
  }
  const source = { width, height, data };
  const options = { selectionMask, paintMask, referenceLongEdge: 1600 };
  const unprotected = renderSkinRetouch(source, {}, options);
  const protectedRender = renderSkinRetouch(source, {}, { ...options, faceRegions: regions });
  const tiled = await renderSkinRetouchTiledAsync(source, {}, {
    ...options, faceRegions: regions, nativeMask: true, tileSize: 64
  });
  let protectedChangesPrevented = 0;
  for (let i = 0; i < protection.length; i += 1) {
    if (protection[i] !== 1) continue;
    assert.equal(protectedRender.effectiveMask[i], 0);
    assert.equal(tiled.maskBytes[i], 0);
    const offset = i * 4;
    assert.deepEqual(protectedRender.effect.data.subarray(offset, offset + 4), data.subarray(offset, offset + 4));
    if (Math.abs(unprotected.effect.data[offset] - data[offset]) > 1) protectedChangesPrevented += 1;
  }
  assert.ok(protectedChangesPrevented > 600, "Region protection must preserve warm eye and lip pixels the skin mask admits");
  assert.equal(protection[170 * width + 47], 0);
  assert.ok(protectedRender.effectiveMask[170 * width + 47] > 0.9, "The neighboring cheek should still get the effect");

  const base = { width, height, bounds: { left: 200, top: 100, right: 200 + width, bottom: 100 + height } };
  const crop = { width: 100, height: 100, bounds: { left: 283, top: 140, right: 383, bottom: 240 } };
  const cropRegions = projectFaceProtectionRegions(regions, base, crop);
  const cropProtection = rasterizeFaceProtection(cropRegions, crop.width, crop.height, 0, 0);
  const sameCrop = rasterizeFaceProtection(regions, crop.width, crop.height, 83, 40);
  assert.deepEqual(cropProtection, sameCrop, "Loupe and tile masks must keep the same absolute feature coordinates");
}

// Selection coverage is a hard limit for both preview and native placement.
{
  const { width, height } = portrait;
  const selectionMask = new Float32Array(width * height);
  const paintMask = new Float32Array(width * height).fill(1);
  for (let y = 65; y < 125; y += 1) {
    for (let x = 45; x < 115; x += 1) {
      if (Math.hypot(x - 80, y - 95) > 30 || (x > 84 && x < 91 && y > 90 && y < 100)) continue;
      selectionMask[y * width + x] = x < 58 ? 0.35 : 1;
    }
  }
  const params = { strength: 95, smoothness: 75, blemishRemove: 90, radius: 36 };
  const reference = renderSkinRetouch(portrait, params, { selectionMask, paintMask, wantUnmasked: true });
  const result = await renderSkinRetouchTiledAsync(portrait, params, {
    selectionMask, paintMask, nativeMask: true, tileSize: 64, concurrency: 3,
    renderTile: async (_worker, source, tileParams, options) => renderSkinRetouch(source, tileParams, options)
  });
  for (let i = 0; i < selectionMask.length; i += 1) {
    assert.ok(reference.effectiveMask[i] <= selectionMask[i] + 1e-6, "Paint and feathering must stay inside the lasso coverage");
    assert.ok(Math.abs(result.maskBytes[i] - Math.round(reference.effectiveMask[i] * 255)) <= 1);
    if (selectionMask[i] === 0) {
      assert.equal(result.maskBytes[i], 0, "Lasso holes and pixels outside must stay fully masked");
      const offset = i * 4;
      assert.deepEqual(reference.effect.data.subarray(offset, offset + 4), portrait.data.subarray(offset, offset + 4));
    }
  }
  assert.ok(result.maskBytes[92 * width + 62] > 150);
}

// The native crop bridge aligns actual Photoshop bounds and writes an editable mask in one history step.
{
  const selectionBounds = { left: 3, top: 2, right: 5, bottom: 4 };
  const cropBounds = { left: 2, top: 1, right: 6, bottom: 5 };
  const doc = { id: 7, width: 20, height: 18, layers: [], selection: { bounds: null } };
  const calls = [];
  let failMask = false;
  const image = (data, width, height, components) => ({
    width, height, components, colorSpace: "RGB", colorProfile: "sRGB IEC61966-2.1", componentSize: 8,
    getData: async () => data,
    dispose() {}
  });
  const photoshop = {
    app: { activeDocument: doc, documents: [doc] },
    constants: {},
    action: { batchPlay: async () => [] },
    core: { executeAsModal: async (callback) => callback({ hostControl: {
      suspendHistory: async () => 91,
      resumeHistory: async (id, commit) => calls.push({ id, commit })
    } }) },
    imaging: {
      getSelection: async () => ({
        imageData: image(Uint8Array.of(255, 128, 0, 255), 2, 2, 1),
        sourceBounds: selectionBounds
      }),
      getPixels: async (options) => {
        calls.push({ capture: options.sourceBounds });
        return { imageData: image(new Uint8Array(16 * 3).fill(100), 4, 4, 3), sourceBounds: cropBounds };
      },
      createImageDataFromBuffer: async (data, options) => ({ data, ...options, dispose() {} }),
      putPixels: async ({ targetBounds }) => calls.push({ pixels: targetBounds }),
      putLayerMask: async ({ targetBounds, imageData, replace }) => {
        calls.push({ mask: targetBounds, coverage: imageData.data[6], replace });
        if (failMask) throw new Error("Mask write failed");
      }
    }
  };
  doc.createLayer = async () => ({ id: 8 });
  const previousRequire = globalThis.require;
  globalThis.require = (name) => name === "photoshop" ? photoshop : { storage: {} };
  try {
    assert.equal((await captureDocumentPreview({ skinRetouchSelection: true })).needsSelection, true);
    assert.deepEqual(calls, [], "No selection must not trigger a whole-document capture");
    doc.selection.bounds = selectionBounds;
    const capture = await captureDocumentPreview({ skinRetouchSelection: true, fullResolution: true, selectionPadding: 1 });
    assert.deepEqual(capture.captureBounds, cropBounds);
    assert.deepEqual([...Buffer.from(capture.selectionBase64, "base64")], [
      0, 0, 0, 0,
      0, 255, 128, 0,
      0, 0, 255, 0,
      0, 0, 0, 0
    ]);
    const payload = {
      targetBounds: cropBounds, targetDocumentId: doc.id, maskBase64: capture.selectionBase64,
      pixelBase64: Buffer.alloc(16 * 4, 255).toString("base64")
    };
    assert.equal((await placeSkinRetouchPixels(payload)).appliedMaskMode, "skin-selection");
    assert.deepEqual(calls.slice(-3), [
      { pixels: { left: 2, top: 1 } },
      { mask: { left: 2, top: 1 }, coverage: 128, replace: false },
      { id: 91, commit: true }
    ]);
    const transferId = "test-native-selected-strips";
    const coverage = Buffer.from(capture.selectionBase64, "base64");
    for (let top = 0; top < 4; top += 2) {
      stageSkinRetouchPixels({
        transferId, width: 4, height: 4, top,
        pixelBase64: Buffer.alloc(8 * 4, 255).toString("base64"),
        maskBase64: coverage.subarray(top * 4, top * 4 + 8).toString("base64")
      });
    }
    const stagedPayload = { transferId, targetBounds: cropBounds, targetDocumentId: doc.id };
    assert.equal((await placeSkinRetouchPixels(stagedPayload)).placed, true);
    assert.deepEqual(calls.at(-2), { mask: { left: 2, top: 1 }, coverage: 128, replace: false });
    await assert.rejects(placeSkinRetouchPixels(stagedPayload), /像素传输未完成/);
    failMask = true;
    await assert.rejects(placeSkinRetouchPixels(payload), /Mask write failed/);
    assert.deepEqual(calls.at(-1), { id: 91, commit: false }, "An incomplete mask write must roll back its layers");
  } finally {
    if (previousRequire === undefined) delete globalThis.require;
    else globalThis.require = previousRequire;
  }
}

// UI preview canvas visibility, paid-zone placement, 1:1 loupe, split handle, brush cursor & slider count
{
  const appHtml = await readFile(new URL("../app.html", import.meta.url), "utf8");
  const skinJs = await readFile(new URL("../src/webview/skin-retouch.js", import.meta.url), "utf8");
  assert.match(appHtml, /id="skinRetouchResultCanvas"[^>]*is-active/, "Skin Retouch canvas must carry is-active so .post-fx-result-canvas does not hide it");
  assert.match(appHtml, /id="btnSkinRetouchLoupe"/, "Skin Retouch preview must provide a 1:1 Detail loupe toggle");
  assert.match(appHtml, /id="skinRetouchSplitHandle"/, "Skin Retouch preview must provide a draggable split comparison handle");
  assert.match(appHtml, /id="skinRetouchBrushCursor"/, "Skin Retouch preview must provide a live brush size cursor");
  assert.match(appHtml, /id="skinRetouchBlemishInput"/, "Skin Retouch modal must provide an independent Blemish Healing slider");
  assert.match(skinJs, /canvas\.classList\.add\("is-active"\)/, "drawPreviewCanvas must ensure the preview canvas stays visible");
  assert.match(skinJs, /renderSkinRetouchTiledAsync/, "Apply must use low-memory tiled async renderer");
  assert.match(skinJs, /createSkinRetouchCache/, "Preview must use multi-stage incremental cache for smooth slider dragging");
  assert.match(appHtml, /id="btnOpenSkinRetouchPanel"[^>]*data-license-feature="skinRetouch"/, "Skin Retouch button must require unified license activation");
  const modalStart = appHtml.indexOf('id="skinRetouchModal"');
  const modalEnd = appHtml.indexOf("</div>\r\n\r\n  <div id=", modalStart);
  const modalSlice = modalEnd > modalStart ? appHtml.slice(modalStart, modalEnd) : appHtml.slice(modalStart, modalStart + 9500);
  const sliderMatches = modalSlice.match(/type="range"/g) || [];
  assert.ok(sliderMatches.length <= 6, `Skin Retouch modal should stay compact (<=6 range sliders including brush size), found ${sliderMatches.length}`);
}

console.log("Smart skin retouch engine tests passed.");
