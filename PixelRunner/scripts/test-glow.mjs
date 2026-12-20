import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

class TestImageData {
  constructor(dataOrWidth, widthOrHeight, height) {
    if (typeof dataOrWidth === "number") {
      this.width = dataOrWidth;
      this.height = widthOrHeight;
      this.data = new Uint8ClampedArray(this.width * this.height * 4);
      return;
    }
    this.data = dataOrWidth;
    this.width = widthOrHeight;
    this.height = height;
  }
}

const sandbox = {
  console,
  performance,
  ImageData: TestImageData,
  Uint8Array,
  Uint8ClampedArray,
  Float32Array,
  Map,
  Math,
  Number,
  String,
  Array,
  Object,
  Promise,
  setTimeout,
  clearTimeout
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
const context = vm.createContext(sandbox);

function loadModule(relativePath) {
  const source = fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
  vm.runInContext(source, context, { filename: relativePath });
}

[
  "src/webview/glow/presets.js",
  "src/webview/glow/cross-star.js",
  "src/webview/glow/source-mask.js",
  "src/webview/glow/pyramid-blur.js",
  "src/webview/glow/compositor.js",
  "src/webview/glow/preview-engine.js"
].forEach(loadModule);

const modules = sandbox.PixelRunnerModules;
const presets = modules.glowPresets;
const compositor = modules.glowCompositor;

function createSyntheticGlowImage(width = 120, height = 80) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      let r = 7;
      let g = 8;
      let b = 11;

      // Point light.
      const pointDx = x - 12;
      const pointDy = y - 12;
      const pointDistance = Math.sqrt(pointDx * pointDx + pointDy * pointDy);
      if (pointDistance < 8) {
        const energy = 1 - pointDistance / 8;
        r = 255;
        g = Math.round(170 + energy * 85);
        b = Math.round(72 + energy * 183);
      // White flat product/cloth-like surface.
      } else if (x >= 26 && x < 50 && y >= 4 && y < 34) {
        r = 238;
        g = 238;
        b = 238;
      // Skin-like area.
      } else if (x >= 54 && x < 80 && y >= 4 && y < 38) {
        r = 210;
        g = 139;
        b = 112;
      // Deep shadow area.
      } else if (x >= 84 && y < 42) {
        r = 5;
        g = 7;
        b = 12;
      // Colored neon strips.
      } else if (y >= 48) {
        r = 8;
        g = 7;
        b = 14;
        if (y >= 54 && y < 58) {
          r = 255;
          g = 26;
          b = 218;
        } else if (y >= 66 && y < 70) {
          r = 22;
          g = 225;
          b = 255;
        }
      }

      data[index] = r;
      data[index + 1] = g;
      data[index + 2] = b;
      data[index + 3] = 255;
    }
  }
  return new TestImageData(data, width, height);
}

function createFlatMasks(width, height) {
  const total = width * height;
  return {
    luma: new Float32Array(total),
    protectMask: new Float32Array(total),
    sourceMask: new Float32Array(total)
  };
}

function meanMask(mask, width, left, top, right, bottom) {
  let sum = 0;
  let count = 0;
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      sum += mask[y * width + x];
      count += 1;
    }
  }
  return count ? sum / count : 0;
}

function sumRgb(imageData) {
  let total = 0;
  for (let index = 0; index < imageData.data.length; index += 4) {
    total += imageData.data[index] + imageData.data[index + 1] + imageData.data[index + 2];
  }
  return total;
}

function screenPreview(base, glow) {
  const out = new TestImageData(base.width, base.height);
  for (let index = 0; index < out.data.length; index += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      const baseValue = base.data[index + channel] / 255;
      const glowValue = glow.data[index + channel] / 255;
      out.data[index + channel] = Math.round((1 - (1 - baseValue) * (1 - glowValue)) * 255);
    }
    out.data[index + 3] = base.data[index + 3];
  }
  return out;
}

function assertImageEqual(actual, expected, message) {
  assert.equal(actual.width, expected.width, `${message}: width`);
  assert.equal(actual.height, expected.height, `${message}: height`);
  assert.deepEqual(actual.data, expected.data, message);
}

const normalized = presets.normalizeGlowParams({
  style: "shine",
  strength: 400,
  radius: -20,
  threshold: Number.NaN,
  colorEnabled: false,
  colorAmount: 100
});
assert.equal(normalized.strength, 100, "strength must be clamped");
assert.equal(normalized.radius, 1, "radius must be clamped");
assert.equal(normalized.threshold, 81, "invalid threshold must use its fallback");
assert.equal(normalized.composite.colorAmount, 0, "disabled tint must have no output amount");
assert.equal("softAddMix" in normalized.composite, false, "final-only parameters must not expose softAddMix");
assert.equal("colorProtect" in normalized.composite, false, "final-only parameters must not expose colorProtect");
for (const obsoleteField of ["highlightProtect", "shadowProtect", "coreSuppression", "coreCeiling", "haloBoost", "haloMix"]) {
  assert.equal(obsoleteField in normalized.composite, false, `${obsoleteField} must not stamp masks into the final glow`);
}
for (const style of ["none", "darkSoft", "whiteSoft", "shine", "starburst", "anamorphic"]) {
  const styleParams = presets.normalizeGlowParams({ style });
  assert.equal(styleParams.source.skinProtect, 0, `${style} must keep glow skin-tone protection disabled`);
}
assert.equal(presets.normalizeGlowParams({ style: "whiteSoft" }).edgeSuppression, 15, "whiteSoft default edgeSuppression");
assert.equal(presets.normalizeGlowParams({ style: "darkSoft" }).edgeSuppression, 30, "darkSoft default edgeSuppression");
assert.equal(presets.normalizeGlowParams({ style: "shine" }).edgeSuppression, 45, "shine default edgeSuppression");
assert.equal(presets.normalizeGlowParams({ style: "anamorphic" }).edgeSuppression, 80, "anamorphic default edgeSuppression");
assert.equal(presets.normalizeGlowParams({ style: "shine", edgeSuppression: -25 }).edgeSuppression, 0, "edgeSuppression must clamp at 0");
assert.equal(presets.normalizeGlowParams({ style: "shine", edgeSuppression: 250 }).edgeSuppression, 100, "edgeSuppression must clamp at 100");

const disabled = presets.normalizeGlowParams({ style: "none", strength: 100 });
assert.equal(disabled.strength, 0, "none style must normalize to zero strength");
assert.equal(disabled.composite.intensity, 0, "none style must emit zero energy");

let previousIntensity = -1;
for (let strength = 0; strength <= 100; strength += 1) {
  const params = presets.normalizeGlowParams({ style: "shine", strength, radius: 160, threshold: 20 });
  assert.ok(params.composite.intensity >= previousIntensity, "strength intensity must be monotonic");
  previousIntensity = params.composite.intensity;
}

let previousMappedPeak = -1;
for (const energy of [0, 0.02, 0.08, 0.2, 0.5, 1, 2, 4, 8]) {
  const mapped = compositor.toneMapGlow(energy, energy * 0.6, energy * 0.2, 1, 0.18);
  assert.ok(mapped[0] + 1e-12 >= previousMappedPeak, "tone-mapped core energy must stay monotonic");
  assert.ok(mapped[0] < 1 || energy === 0, "the glow shoulder must approach white without hard clipping");
  if (energy > 0) {
    assert.ok(Math.abs(mapped[1] / mapped[0] - 0.6) < 1e-9, "tone mapping must preserve green chroma ratio");
    assert.ok(Math.abs(mapped[2] / mapped[0] - 0.2) < 1e-9, "tone mapping must preserve blue chroma ratio");
  }
  if (energy === 8) {
    assert.ok(mapped[0] - previousMappedPeak > 0.05, "strong reflections must retain tonal separation above 4x peak energy");
  }
  previousMappedPeak = mapped[0];
}

const invariantWidth = 48;
const invariantHeight = 32;
const invariantGlow = modules.glowPyramidBlur.createLayer(invariantWidth, invariantHeight);
invariantGlow.r.fill(0.42);
invariantGlow.g.fill(0.3);
invariantGlow.b.fill(0.1);
const clearMasks = createFlatMasks(invariantWidth, invariantHeight);
const texturedMasks = createFlatMasks(invariantWidth, invariantHeight);
for (let index = 0; index < invariantWidth * invariantHeight; index += 1) {
  texturedMasks.luma[index] = (index % 17) / 16;
  texturedMasks.protectMask[index] = (index % 5) / 4;
  texturedMasks.sourceMask[index] = (index % 11) / 10;
}
const invariantParams = presets.normalizeGlowParams({ style: "shine", strength: 55, radius: 80, threshold: 20 });
assertImageEqual(
  compositor.renderGlowLayer(invariantGlow, clearMasks, invariantParams),
  compositor.renderGlowLayer(invariantGlow, texturedMasks, invariantParams),
  "source and protection masks must not stamp texture into non-chromatic glow"
);

const blueTint = presets.normalizeGlowParams({ style: "shine", colorEnabled: true, colorAmount: 100, colorHex: "#0000ff" });
const bluePixel = compositor.renderGlowLayer(invariantGlow, clearMasks, blueTint).data;
assert.ok(bluePixel[0] === 0 && bluePixel[1] === 0 && bluePixel[2] > 0, "pure blue tint must preserve zero red and green");
const neon = modules.glowPyramidBlur.createLayer(1, 1);
neon.r[0] = 0.6;
neon.g[0] = 0.015;
const neonPixel = compositor.renderGlowLayer(neon, createFlatMasks(1, 1), invariantParams).data;
assert.ok(neonPixel[0] > neonPixel[1] && neonPixel[1] > 0 && neonPixel[2] === 0, "saturating an orange neon must retain the weaker green channel");

const lamp = modules.glowPyramidBlur.createLayer(97, 65);
const center = 32 * lamp.width + 48;
lamp.r[center] = 1;
const haloRatios = ["darkSoft", "shine", "whiteSoft"].map((style) => {
  const params = presets.normalizeGlowParams({ style, strength: 50, radius: 220 });
  const { glowLayer } = modules.glowPyramidBlur.buildMultiScaleGlow(lamp, params);
  assert.ok(Math.abs(glowLayer.r[center - 16] - glowLayer.r[center + 16]) < 1e-7,
    "soft halos must stay centered at odd image dimensions");
  assert.ok(glowLayer.g[center + 16] / glowLayer.r[center + 16] > glowLayer.g[center] / glowLayer.r[center],
    "scattered light should lose saturation gradually away from the red core");
  return glowLayer.r[center + 16] / glowLayer.r[center];
});
assert.ok(haloRatios[0] < haloRatios[1] && haloRatios[1] < haloRatios[2], "black and white diffusion must have distinct outer halos");

const radialSize = 65;
const radialCenter = Math.floor(radialSize / 2);
const radialGlow = modules.glowPyramidBlur.createLayer(radialSize, radialSize);
const radialMasks = createFlatMasks(radialSize, radialSize);
for (let y = 0; y < radialSize; y += 1) {
  for (let x = 0; x < radialSize; x += 1) {
    const dx = x - radialCenter;
    const dy = y - radialCenter;
    const energy = Math.exp(-(dx * dx + dy * dy) / (2 * 10 * 10));
    const index = y * radialSize + x;
    radialGlow.r[index] = energy;
    radialGlow.g[index] = energy * 0.72;
    radialGlow.b[index] = energy * 0.16;
    radialMasks.protectMask[index] = ((x * 13 + y * 7) % 19) / 18;
    radialMasks.sourceMask[index] = ((x * 5 + y * 11) % 23) / 22;
  }
}
const radialParams = presets.normalizeGlowParams({ style: "shine", strength: 40, radius: 20, threshold: 3 });
const radialLayer = compositor.renderGlowLayer(radialGlow, radialMasks, radialParams);
let previousRadialValue = radialLayer.data[(radialCenter * radialSize + radialCenter) * 4];
for (let x = radialCenter + 1; x < radialSize; x += 1) {
  const currentValue = radialLayer.data[(radialCenter * radialSize + x) * 4];
  assert.ok(currentValue <= previousRadialValue + 1, "a smooth point light must not develop a brighter outer ring");
  previousRadialValue = currentValue;
}
assert.ok(
  radialLayer.data[(radialCenter * radialSize + radialCenter) * 4] > radialLayer.data[(radialCenter * radialSize + radialCenter + 12) * 4],
  "the emitting core must remain brighter than its halo"
);

const zeroBase = createSyntheticGlowImage(16, 10);
const zeroGlow = modules.glowPyramidBlur.createLayer(16, 10);
zeroGlow.r.fill(0.8);
zeroGlow.g.fill(0.7);
zeroGlow.b.fill(0.6);
const zeroMasks = createFlatMasks(16, 10);
const zeroParams = presets.normalizeGlowParams({ style: "shine", strength: 0, radius: 80, threshold: 20 });
const zeroComposed = compositor.composeProtected(zeroBase, zeroGlow, zeroMasks, zeroParams);
const zeroLayer = compositor.renderGlowLayer(zeroGlow, zeroMasks, zeroParams);
assertImageEqual(zeroComposed, zeroBase, "zero strength must preserve every base pixel");
for (let index = 0; index < zeroLayer.data.length; index += 4) {
  assert.equal(zeroLayer.data[index], 0, "zero strength glow red must be zero");
  assert.equal(zeroLayer.data[index + 1], 0, "zero strength glow green must be zero");
  assert.equal(zeroLayer.data[index + 2], 0, "zero strength glow blue must be zero");
  assert.equal(zeroLayer.data[index + 3], 255, "final glow layer must stay opaque");
}

const cacheParams = presets.normalizeGlowParams({ style: "shine", strength: 40, radius: 90, threshold: 20 });
const sourceKey = modules.glowPreviewEngine.getSourceCacheKey(cacheParams, 1000, 667);
const wideParams = presets.normalizeGlowParams({ style: "shine", strength: 40, radius: 380, threshold: 20 });
assert.equal(modules.glowPreviewEngine.getSourceCacheKey(wideParams, 1000, 667), sourceKey,
  "diffusion must reuse the same lights");
assert.notEqual(modules.glowPreviewEngine.getBlurCacheKey(wideParams, sourceKey),
  modules.glowPreviewEngine.getBlurCacheKey(cacheParams, sourceKey), "diffusion must rebuild the halo");
const featherParams = structuredClone(cacheParams);
featherParams.source.sourceFeatherRadius += 1;
const tintOnlyParams = presets.normalizeGlowParams({
  style: "shine",
  strength: 40,
  radius: 90,
  threshold: 20,
  colorEnabled: true,
  colorAmount: 75,
  colorHex: "#40a0ff"
});
assert.notEqual(
  modules.glowPreviewEngine.getSourceCacheKey(featherParams, 1000, 667),
  sourceKey,
  "sourceFeatherRadius must invalidate the source cache"
);
const edgeSuppressParams = presets.normalizeGlowParams({
  style: "shine",
  strength: 40,
  radius: 90,
  threshold: 20,
  edgeSuppression: 0
});
assert.notEqual(
  modules.glowPreviewEngine.getSourceCacheKey(edgeSuppressParams, 1000, 667),
  sourceKey,
  "edgeSuppression must invalidate the source cache"
);
assert.equal(
  modules.glowPreviewEngine.getSourceCacheKey(tintOnlyParams, 1000, 667),
  sourceKey,
  "composite-only tint changes must keep the source cache hot"
);
assert.equal(
  modules.glowPreviewEngine.getBlurCacheKey(tintOnlyParams, sourceKey),
  modules.glowPreviewEngine.getBlurCacheKey(cacheParams, sourceKey),
  "composite-only tint changes must keep the blur cache hot"
);
assert.equal(modules.glowPreviewEngine.getCacheInfo().hasSourceImage, false, "empty source cache must report accurately");

const synthetic = createSyntheticGlowImage();
const params = presets.normalizeGlowParams({ style: "shine", strength: 55, radius: 100, threshold: 20 });
const sourceStartedAt = performance.now();
const sourceResult = modules.glowSourceMask.buildSourceMask(synthetic, params, { includeDebug: false });
const sourceMs = performance.now() - sourceStartedAt;
const blurStartedAt = performance.now();
const blurResult = modules.glowPyramidBlur.buildMultiScaleGlow(sourceResult.sourceLayer, params);
const blurMs = performance.now() - blurStartedAt;
const compositeStartedAt = performance.now();
const glowLayer = compositor.renderGlowLayer(blurResult.glowLayer, sourceResult.masks, params);
const composed = compositor.composeProtected(synthetic, blurResult.glowLayer, sourceResult.masks, params);
const compositeMs = performance.now() - compositeStartedAt;

const pointActivity = meanMask(sourceResult.masks.sourceMask, synthetic.width, 6, 6, 19, 19);
const whiteActivity = meanMask(sourceResult.masks.sourceMask, synthetic.width, 29, 8, 47, 31);
const skinActivity = meanMask(sourceResult.masks.sourceMask, synthetic.width, 57, 8, 77, 34);
const darkActivity = meanMask(sourceResult.masks.sourceMask, synthetic.width, 88, 5, 116, 37);
const neonActivity = meanMask(sourceResult.masks.sourceMask, synthetic.width, 4, 52, 116, 76);
assert.ok(pointActivity > whiteActivity, "point lights must be selected more strongly than white planes");
assert.ok(pointActivity > skinActivity, "point lights must be selected more strongly than skin");
assert.ok(darkActivity < 0.001, "deep shadows must not become glow sources");
assert.ok(neonActivity > darkActivity, "colored neon must remain a valid glow source");
assert.ok(sumRgb(glowLayer) > 0, "synthetic image must produce visible glow energy");

// Compare a uniform field, a hard silhouette and a small light of the same color.
function peakEmission(color, shape = "point", edgeSuppression = 100) {
  const image = new TestImageData(31, 31);
  for (let p = 0; p < image.width * image.height; p += 1) {
    const lit = shape === "flat" || (shape === "edge" ? p % image.width >= 15 : p === 15 * image.width + 15);
    image.data.set(lit ? color : [8, 8, 8, 255], p * 4);
  }
  const testParams = presets.normalizeGlowParams({ style: "shine", strength: 40, radius: 20, threshold: 3, edgeSuppression });
  const { sourceLayer } = modules.glowSourceMask.buildSourceMask(image, testParams, { includeDebug: false });
  return Math.max(...sourceLayer.r, ...sourceLayer.g, ...sourceLayer.b);
}
for (const color of [[235, 50, 50, 255], [0, 0, 255, 255], [255, 230, 0, 255], [255, 255, 255, 255]]) {
  assert.equal(peakEmission(color, "flat", 100), 0, "uniform color must not count as local contrast at full edge suppression");
}
const whiteLamp = [255, 255, 255, 255];
assert.ok(peakEmission(whiteLamp, "edge", 100) < peakEmission(whiteLamp, "point", 100) * 0.1, "one-sided edges must not form a bright outline at full edge suppression");
assert.ok(peakEmission(whiteLamp, "flat", 0) > 0.3, "zero edge suppression must preserve optical bloom on broad bright lights");
assert.ok(peakEmission(whiteLamp, "edge", 0) > peakEmission(whiteLamp, "point", 0) * 0.5, "zero edge suppression must preserve backlit edge bloom");
const edgeCurve = [0, 30, 60, 100].map((level) => peakEmission(whiteLamp, "edge", level));
for (let index = 1; index < edgeCurve.length; index += 1) {
  assert.ok(edgeCurve[index] <= edgeCurve[index - 1], "edge emission must decrease monotonically as edgeSuppression increases");
}
assert.ok(peakEmission([0, 0, 255, 255], "point", 100) > 0, "compact blue lights must still glow");
assert.ok(peakEmission([170, 170, 170, 255], "point", 100) > 0, "low-key scenes must retain relative highlights");
assert.equal(peakEmission([80, 80, 80, 255], "point", 100), 0, "scene adaptation must not promote shadows");
assert.equal(peakEmission([80, 80, 80, 255], "point", 0), 0, "zero edge suppression must still keep shadows dark");
assert.equal(peakEmission([255, 255, 255, 0], "point", 100), 0, "invisible RGB must not leak into glow");
assert.equal(peakEmission([255, 255, 255, 0], "point", 0), 0, "invisible RGB must not leak into glow at zero edge suppression");

const starSyntheticParams = presets.normalizeGlowParams({ style: "starburst", strength: 70, starVisible: 100 });
const starSynthetic = modules.glowSourceMask.buildSourceMask(synthetic, starSyntheticParams, { includeDebug: false });
assert.ok(starSynthetic.starSources.every((source) => !(source.x >= 26 && source.x < 50 && source.y >= 4 && source.y < 34)), "white flat planes must not become Cross-Star sources");
assert.ok(starSynthetic.starSources.every((source) => !(source.x >= 54 && source.x < 80 && source.y >= 4 && source.y < 38)), "skin-like regions must not become Cross-Star sources");
assert.ok(starSynthetic.starSources.every((source) => !(source.x >= 84 && source.y < 42)), "dark regions must not become Cross-Star sources");

const finalSimulation = screenPreview(synthetic, glowLayer);
assertImageEqual(composed, finalSimulation, "CPU preview must match the final Photoshop Screen contract");

const strengthEnergies = [];
for (const strength of [0, 20, 40, 60, 80, 100]) {
  const strengthParams = presets.normalizeGlowParams({ style: "shine", strength, radius: 100, threshold: 20 });
  strengthEnergies.push(sumRgb(compositor.renderGlowLayer(blurResult.glowLayer, sourceResult.masks, strengthParams)));
}
for (let index = 1; index < strengthEnergies.length; index += 1) {
  assert.ok(strengthEnergies[index] >= strengthEnergies[index - 1], "rendered glow energy must be monotonic with strength");
}

for (const radii of [[63, 64, 65, 66], [92, 93, 94, 95], [144, 145, 146, 147], [196, 197, 198, 199], [373, 374, 375, 376]]) {
  let previousEnergy = 0;
  for (const radius of radii) {
    const radiusParams = presets.normalizeGlowParams({ style: "shine", strength: 55, radius, threshold: 20 });
    const radiusBlur = modules.glowPyramidBlur.buildMultiScaleGlow(sourceResult.sourceLayer, radiusParams);
    const radiusGlow = compositor.renderGlowLayer(radiusBlur.glowLayer, sourceResult.masks, radiusParams);
    const energy = sumRgb(radiusGlow);
    assert.ok(energy >= previousEnergy, "diffusion energy must be monotonic across mip transitions");
    if (previousEnergy > 0) {
      assert.ok(energy / previousEnergy < 1.035, "mip transitions must not cause a visible diffusion jump");
    }
    previousEnergy = energy;
  }
}

// Cross-Star source and geometry contract.
function createStarImage(width = 96, height = 64, points = [[28, 32], [36, 32]]) {
  const image = new TestImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      image.data[index] = 5; image.data[index + 1] = 5; image.data[index + 2] = 7; image.data[index + 3] = 255;
      for (const [cx, cy] of points) {
        if (Math.hypot(x - cx, y - cy) < 4) {
          image.data[index] = 255; image.data[index + 1] = 220; image.data[index + 2] = 180;
        }
      }
    }
  }
  return image;
}

const cluster = {
  width: 1000, height: 600,
  sources: [{ x: 50, y: 50, quality: 1 }, { x: 65, y: 50, quality: 0.95 }, { x: 100, y: 50, quality: 0.9 }]
};
const separated = modules.glowCrossStar.selectSources(cluster, { starRange: 68 }).starSources;
assert.deepEqual(Array.from(separated, s => s.x), [50, 100], "the better local peak must win in a dense cluster");
assert.equal(modules.glowCrossStar.selectSources(cluster, { starRange: 100 }).starSources.length, 3,
  "at maximum visibility more peaks should be resolved");
const starImage = createStarImage();
const starParams = presets.normalizeGlowParams({ style: "starburst", strength: 70, starLength: 52, starVisible: 68, starRotation: 0 });
const smallLamps = createStarImage(96, 64, []);
for (const [startX, size] of [[20, 1], [70, 2]]) {
  for (let y = 32; y < 32 + size; y += 1) {
    for (let x = startX; x < startX + size; x += 1) smallLamps.data.set([255, 255, 255, 255], 4 * (y * smallLamps.width + x));
  }
}
const smallSources = modules.glowSourceMask.buildSourceMask(smallLamps, starParams, { includeDebug: false }).starSources;
assert.ok(smallSources.find(source => source.area === 4).quality > smallSources.find(source => source.area === 1).quality,
  "a resolved two-pixel-wide lamp must rank above a lone pixel of equal brightness");
assert.equal(starParams.blur.optics.starShape, "natural", "Cross-Star must default to natural shape");
assert.equal(starParams.blur.optics.starCount, undefined, "starCount must not participate in Cross-Star optics");
const starSource = modules.glowSourceMask.buildSourceMask(starImage, starParams, { includeDebug: false });
assert.equal(starSource.starSources.length, 2, "two independent highlights must retain separate centers");
assert.ok(Math.abs(starSource.starSources[0].x - 28) < 1 && Math.abs(starSource.starSources[1].x - 36) < 1, "source centers must remain stable");
const starBlur = modules.glowPyramidBlur.buildMultiScaleGlow(starSource.sourceLayer, starParams);
assert.equal(starBlur.starSources.length, 2, "geometry must emit one cross per source");
const horizontal = starBlur.glowLayer.r[32 * 96 + 35];
const diagonal = starBlur.glowLayer.r[35 * 96 + 31];
assert.ok(horizontal > diagonal * 1.15, "Cross-Star must favor its horizontal and vertical axes");
const zeroStrengthParams = presets.normalizeGlowParams({ style: "starburst", strength: 0, starVisible: 68 });
const zeroVisibleParams = presets.normalizeGlowParams({ style: "starburst", strength: 70, starVisible: 0 });
const zeroStrength = modules.glowPyramidBlur.buildMultiScaleGlow(modules.glowSourceMask.buildSourceMask(starImage, zeroStrengthParams, { includeDebug: false }).sourceLayer, zeroStrengthParams);
const zeroVisible = modules.glowPyramidBlur.buildMultiScaleGlow(modules.glowSourceMask.buildSourceMask(starImage, zeroVisibleParams, { includeDebug: false }).sourceLayer, zeroVisibleParams);
assert.equal(sumRgb(modules.glowCompositor.renderGlowLayer(zeroStrength.glowLayer, starSource.masks, zeroStrengthParams)), 0, "strength=0 must close Cross-Star energy");
assert.equal(sumRgb(modules.glowCompositor.renderGlowLayer(zeroVisible.glowLayer, starSource.masks, zeroVisibleParams)), 0, "visible=0 must close Cross-Star energy");
const edgeImage = createStarImage(96, 64, [[1, 32]]);
const edgeParams = presets.normalizeGlowParams({ style: "starburst", strength: 70, starLength: 100, starVisible: 100 });
const edgeResult = modules.glowPyramidBlur.buildMultiScaleGlow(modules.glowSourceMask.buildSourceMask(edgeImage, edgeParams, { includeDebug: false }).sourceLayer, edgeParams);
assert.ok(edgeResult.glowLayer.r[32 * 96 + 95] < 0.0001, "out-of-bounds rays must not replicate onto the opposite edge");
const starEnergy = (config) => {
  const params = presets.normalizeGlowParams({ style: "starburst", strength: 70, starVisible: 100, ...config });
  const source = modules.glowSourceMask.buildSourceMask(starImage, params, { includeDebug: false });
  const blur = modules.glowPyramidBlur.buildMultiScaleGlow(source.sourceLayer, params);
  return { params, image: modules.glowCompositor.renderGlowLayer(blur.glowLayer, source.masks, params) };
};
const shortStar = starEnergy({ starLength: 20 });
const mediumStar = starEnergy({ starLength: 50 });
const longStar = starEnergy({ starLength: 90 });
assert.ok(sumRgb(mediumStar.image) >= sumRgb(shortStar.image), "Cross-Star energy must grow with length");
assert.ok(sumRgb(longStar.image) >= sumRgb(mediumStar.image), "Cross-Star energy must remain monotonic at long lengths");
const rotation0 = starEnergy({ starRotation: 0 }).image;
const rotation15 = starEnergy({ starRotation: 15 }).image;
const rotation30 = starEnergy({ starRotation: 30 }).image;
const imageDistance = (a, b) => {
  let total = 0;
  for (let index = 0; index < a.data.length; index += 4) {
    total += Math.abs(a.data[index] - b.data[index]) + Math.abs(a.data[index + 1] - b.data[index + 1]) + Math.abs(a.data[index + 2] - b.data[index + 2]);
  }
  return total;
};
assert.ok(imageDistance(rotation0, rotation15) > 0 && imageDistance(rotation15, rotation30) > 0, "rotation must affect Cross-Star geometry");
assert.ok(imageDistance(rotation0, rotation15) < imageDistance(rotation0, rotation30) * 1.15, "rotation changes must remain continuous");
const weakStar = starEnergy({ strength: 25 }).image;
const strongStar = starEnergy({ strength: 90 }).image;
assert.ok(sumRgb(strongStar) >= sumRgb(weakStar), "Cross-Star energy must grow with strength");
const starSourceKey = modules.glowPreviewEngine.getSourceCacheKey(starParams, 96, 64);
assert.equal(modules.glowPreviewEngine.getSourceCacheKey(presets.normalizeGlowParams({ style: "starburst", strength: 20, starLength: 70 }), 96, 64), starSourceKey, "star geometry changes must keep source analysis hot");
assert.notEqual(modules.glowPreviewEngine.getGeometryCacheKey(starParams, starBlur), modules.glowPreviewEngine.getGeometryCacheKey(presets.normalizeGlowParams({ style: "starburst", strength: 70, starLength: 70 }), starBlur), "length must invalidate geometry only");
assert.notEqual(modules.glowPreviewEngine.getCompositeCacheKey(starParams, "geometry"), modules.glowPreviewEngine.getCompositeCacheKey(presets.normalizeGlowParams({ style: "starburst", strength: 20 }), "geometry"), "strength must invalidate composite only");

// A compact lamp on a dark frame used to disappear between directional taps.
const streakImage = new TestImageData(769, 37);
const lampX = 362;
const lampY = 18;
const lampColors = [[255, 242, 216, 255], [224, 192, 154, 255], [123, 102, 85, 255]];
const background = [3, 4, 5, 255];
for (let y = 0; y < streakImage.height; y += 1) {
  for (let x = 0; x < streakImage.width; x += 1) {
    const distance = Math.max(Math.abs(x - lampX), Math.abs(y - lampY));
    streakImage.data.set(lampColors[distance] || background, (y * streakImage.width + x) * 4);
  }
}
const streakConfig = { style: "anamorphic", strength: 70, threshold: 25, streakVisible: 100, streakLength: 300 };
const streakParams = presets.normalizeGlowParams(streakConfig);
const streakSource = modules.glowSourceMask.buildSourceMask(streakImage, streakParams, { includeDebug: false });
const streakBlur = modules.glowPyramidBlur.buildMultiScaleGlow(streakSource.sourceLayer, streakParams);
const streakOutput = compositor.renderGlowLayer(streakBlur.glowLayer, streakSource.masks, streakParams);
const streakRed = (x, y) => streakOutput.data[(y * streakImage.width + x) * 4];
for (const side of [-1, 1]) {
  let previous = streakRed(lampX + side * 9, lampY);
  for (let distance = 10; distance <= 233; distance += 1) {
    const current = streakRed(lampX + side * distance, lampY);
    assert.ok(current > 0 && current <= previous + 1, "long anamorphic rays must fade without gaps or bright beads");
    previous = current;
  }
}
assert.ok(streakRed(lampX + 80, lampY) > streakRed(lampX + 80, lampY + 5) + 20, "the continuous streak must stay narrow");
assert.ok(streakRed(lampX + 6, lampY + 3) > streakRed(lampX + 80, lampY + 3),
  "the streak should have a soft halo near its center and taper to a thin tail");
const shortStreakParams = presets.normalizeGlowParams({ ...streakConfig, streakLength: 16 });
const shortStreak = modules.glowPyramidBlur.buildMultiScaleGlow(streakSource.sourceLayer, shortStreakParams).glowLayer;
assert.ok(shortStreak.r[lampY * streakImage.width + lampX + 80] < 0.00001, "the length control must still shorten the ray");

const edgeSeed = modules.glowPyramidBlur.createLayer(97, 9);
edgeSeed.b[4 * edgeSeed.width] = 1;
const edgeStreak = modules.glowPyramidBlur.buildMultiScaleGlow(edgeSeed, shortStreakParams).glowLayer;
assert.ok(edgeStreak.b[4 * edgeSeed.width + 5] > 0, "edge highlights must emit into the canvas");
assert.equal(edgeStreak.b[3 * edgeSeed.width + 96], 0, "clipped streaks must not wrap onto an adjacent row");
assert.equal(edgeStreak.r[4 * edgeSeed.width + 5], 0, "streak geometry must preserve the source color");

const shaderSource = fs.readFileSync(path.join(repoRoot, "src/webview/glow/gpu/webgl-compositor.js"), "utf8");
const gpuSourceMaskSource = fs.readFileSync(path.join(repoRoot, "src/webview/glow/gpu/webgl-source-mask.js"), "utf8");
const gpuBlurSource = fs.readFileSync(path.join(repoRoot, "src/webview/glow/gpu/webgl-pyramid-blur.js"), "utf8");
for (const token of [
  "uniform float uEdgeSuppression;",
  "mix(1.0, focusGate, uEdgeSuppression)",
  "mix(opticalBrightEnergy, strictBrightEnergy, uEdgeSuppression)"
]) {
  assert.ok(gpuSourceMaskSource.includes(token), `WebGL2 source mask must retain shared edgeSuppression token: ${token}`);
}
for (const token of [
  "mappedPeak = peak * response / (1.0 + peak * response)",
  "return energy * (mappedPeak / peak)",
  "if (uIntensity <= 0.000001)",
  "floor(clamp(glow + previewDither"
]) {
  assert.ok(shaderSource.includes(token), `WebGL2 compositor must retain shared formula token: ${token}`);
}
for (const obsoleteToken of [
  "uSoftAddMix",
  "uColorProtect",
  "uSourceAnchorBase",
  "uSourceAnchorAmount",
  "uHighlightProtect",
  "uShadowProtect",
  "uCoreSuppression",
  "uCoreCeiling",
  "uHaloBoost",
  "uHaloMix",
  "coreLimit ="
]) {
  assert.equal(shaderSource.includes(obsoleteToken), false, `obsolete GPU parameter must be removed: ${obsoleteToken}`);
}
assert.ok(gpuBlurSource.includes("count - 1 + finalMix"), "GPU mip normalization must retain continuous last-level mixing");

const totalMs = sourceMs + blurMs + compositeMs;
console.log(
  `[glow] synthetic 120x80: source ${sourceMs.toFixed(1)}ms / blur ${blurMs.toFixed(1)}ms / ` +
  `composite ${compositeMs.toFixed(1)}ms / total ${totalMs.toFixed(1)}ms / mips ${blurResult.levels.mips.length}`
);
console.log("[glow] cache-key coverage: sourceFeatherRadius invalidates correctly");

if (typeof OffscreenCanvas !== "function") {
  console.log("[glow] SKIP CPU/GPU pixel parity: Node runtime does not provide a WebGL2 OffscreenCanvas");
} else {
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext("webgl2");
  if (!gl) {
    console.log("[glow] SKIP CPU/GPU pixel parity: Node runtime cannot create a WebGL2 context");
  } else {
    console.log("[glow] SKIP CPU/GPU pixel parity: browser-backed module loading is required for WebGL2 readback");
  }
}

console.log("Glow algorithm tests passed.");
