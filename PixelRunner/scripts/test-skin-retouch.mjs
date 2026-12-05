import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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

// 4. UI preview canvas visibility, paid-zone placement, 1:1 loupe, split handle, brush cursor & slider count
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
