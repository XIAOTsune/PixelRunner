import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

class TestImageData {
  constructor(width, height) {
    this.width = Math.max(1, Math.floor(Number(width) || 1));
    this.height = Math.max(1, Math.floor(Number(height) || 1));
    this.data = new Uint8ClampedArray(this.width * this.height * 4);
  }
}

globalThis.ImageData = TestImageData;
globalThis.window = { PixelRunnerModules: {} };
await import(new URL(`../src/webview/space-fx.js?test=${Date.now()}`, import.meta.url));

const { renderSpaceFxImageData, prepareSpaceFxRenderContext } = window.PixelRunnerModules.spaceFx;
assert.equal(typeof renderSpaceFxImageData, "function");
assert.equal(typeof prepareSpaceFxRenderContext, "function");

function createSynthetic(width, height) {
  const imageData = new ImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const checker = ((x >> 2) + (y >> 2)) % 2;
      imageData.data[index] = checker ? 236 : 18;
      imageData.data[index + 1] = (x * 17 + y * 3) & 255;
      imageData.data[index + 2] = checker ? 44 : 212;
      imageData.data[index + 3] = 255;
    }
  }
  return imageData;
}

function maxAlpha(imageData) {
  let max = 0;
  for (let index = 3; index < imageData.data.length; index += 4) max = Math.max(max, imageData.data[index]);
  return max;
}

const heatParams = {
  effect: "heat",
  intensity: 52,
  range: 62,
  feather: 54,
  angle: 90,
  detail: 64,
  glow: 38,
  glowColor: 55,
  glowColorEnabled: true,
  glowColorHex: "#ffd27a",
  brush: 42
};
const source = createSynthetic(96, 64);
const heatContext = prepareSpaceFxRenderContext(source.width, source.height, heatParams);
assert.ok(Math.max(heatContext.field.width, heatContext.field.height) <= 420, "small fixtures stay within the low-resolution field cap");

const largeContext = prepareSpaceFxRenderContext(1920, 1080, heatParams);
assert.ok(Math.max(largeContext.field.width, largeContext.field.height) <= 420, "large output keeps a low-resolution displacement field");
assert.equal(largeContext.width, 1920, "render context preserves the requested full output width");
assert.equal(largeContext.height, 1080, "render context preserves the requested full output height");

const warp = renderSpaceFxImageData(source, source.width, source.height, heatParams, null, {
  outputMode: "warp",
  includeMap: false,
  renderContext: heatContext
});
const glow = renderSpaceFxImageData(source, source.width, source.height, heatParams, null, {
  outputMode: "glow",
  includeMap: false,
  renderContext: heatContext
});
const smoke = renderSpaceFxImageData(source, source.width, source.height, heatParams, null, {
  outputMode: "smoke",
  includeMap: false,
  renderContext: heatContext
});
assert.equal(warp.imageData.width, source.width);
assert.equal(warp.imageData.height, source.height);
assert.equal(maxAlpha(warp.imageData), 255, "warp output remains an opaque document layer");
assert.ok(maxAlpha(glow.imageData) > 0, "glow output contains an independently controllable transparent effect");
assert.equal(maxAlpha(smoke.imageData), 0, "non-airflow effects do not synthesize a smoke layer");
assert.equal(warp.mapImageData, null, "final layer rendering skips the displacement-map allocation");

const zeroGlowParams = { ...heatParams, glow: 0 };
const zeroGlowContext = prepareSpaceFxRenderContext(source.width, source.height, zeroGlowParams);
const zeroGlow = renderSpaceFxImageData(source, source.width, source.height, zeroGlowParams, null, {
  outputMode: "glow",
  includeMap: false,
  renderContext: zeroGlowContext
});
assert.equal(maxAlpha(zeroGlow.imageData), 0, "zero glow produces a strictly transparent glow output");

const airflowParams = {
  ...heatParams,
  effect: "airflow",
  angle: 0,
  intensity: 45,
  glowColorEnabled: false,
  glow: 42
};
const airflowContext = prepareSpaceFxRenderContext(source.width, source.height, airflowParams);
function airLayer(outputMode, overrides = {}, image = source, renderContext = airflowContext) {
  return renderSpaceFxImageData(image, image.width, image.height, { ...airflowParams, ...overrides }, null,
    { outputMode, includeMap: false, renderContext });
}
const airflowWarp = airLayer("warp");
const airflowSmoke = airLayer("smoke");
const airflowGlow = airLayer("glow");
assert.equal(maxAlpha(airflowWarp.imageData), 255, "airflow warp remains independently opaque");
assert.notDeepEqual(airflowWarp.imageData.data, source.data, "the pressure field actually bends the image");
assert.ok(maxAlpha(airflowSmoke.imageData) > 0, "airflow smoke is emitted as a separate transparent layer");
assert.ok(maxAlpha(airflowGlow.imageData) > 0, "airflow glow is emitted as a separate transparent layer");
assert.equal(maxAlpha(airLayer("smoke", { intensity: 0 }).imageData), 0, "zero refraction removes the mist");
assert.deepEqual(airLayer("composite", { glow: 0 }, source, null).imageData.data, airflowWarp.imageData.data,
  "turning off scattering gives pure refraction with no extra color or change in displacement");
const airTint = { glowColorEnabled: true, glowColorHex: "#bd6de2", glowColor: 100 };
assert.deepEqual(airLayer("warp", airTint, source, null).imageData.data, airflowWarp.imageData.data, "tint cannot change the warp");

// A neutral plate must remain neutral. Two differently lit halves must not share a global color.
const plate = new ImageData(source.width, source.height);
for (let i = 0; i < plate.data.length; i += 4) plate.data.set([73, 73, 73, 255], i);
const gray = airLayer("composite", {}, plate).imageData.data;
for (let i = 0; i < gray.length; i += 4) {
  if (gray[i] !== gray[i + 1] || gray[i] !== gray[i + 2]) assert.fail("untinted airflow added a color cast");
  const x = (i / 4) % plate.width;
  plate.data.set(x < 48 ? [230, 80, 30, 255] : [20, 80, 220, 255], i);
  if (x === 48) plate.data.set([0, 255, 0, 0], i);
}
for (const mode of ["smoke", "glow"]) {
  const local = airLayer(mode, {}, plate).imageData.data;
  const picked = airLayer(mode, airTint, plate).imageData.data;
  let warm = 0, cool = 0;
  for (let i = 0; i < local.length; i += 4) {
    const x = (i / 4) % plate.width;
    assert.equal(local[i + 3], picked[i + 3], "color selection only changes RGB");
    if (x === 48) assert.equal(local[i + 3], 0, "no light outside the document matte");
    if (!local[i + 3]) continue;
    assert.deepEqual([...picked.subarray(i, i + 3)], [189, 109, 226], "100% tint uses the selected color");
    if (x < 46 && local[i] > local[i + 2]) warm++;
    if (x > 50 && local[i] < local[i + 2]) cool++;
  }
  assert.ok(warm && cool, `${mode} picks up both local color temperatures`);
}

const sourceText = await readFile(new URL("../src/webview/space-fx.js", import.meta.url), "utf8");
const hostText = await readFile(new URL("../src/host/main.js", import.meta.url), "utf8");
const serviceText = await readFile(new URL("../src/host/photoshop/service.js", import.meta.url), "utf8");
assert.match(sourceText, /PREVIEW_CAPTURE_MAX_DIMENSION = 2200/);
assert.ok(sourceText.includes("drawImageToImageData(fullImage, 0)"), "final warp reads the full captured dimensions");
const { renderWarp } = await import("../src/webview/space-warp.js");
const ink = new ImageData(4, 1);
ink.data.set([255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 0]);
const inkField = { width: 1, height: 1, data: new Float32Array([1, 0, 0, 0.5]) };
const shiftInk = () => renderWarp(ink, { effect: "airflow", field: inkField }, () => {});
assert.deepEqual([...(await shiftInk()).slice(0, 8)], [0, 0, 0, 255, 255, 255, 255, 255], "a displaced ink line leaves no ghost");
inkField.data[0] = 0.5;
assert.deepEqual([...(await shiftInk()).slice(8)], [255, 255, 255, 255, 255, 0, 0, 0], "invisible RGB cannot bleed into the edge");
for (const [effect, angle] of [["heat", 90], ["slash", -24], ["airflow", 0]]) {
  const params = { ...heatParams, effect, angle };
  const off = { ...params, intensity: 0, glow: 0 };
  const context = prepareSpaceFxRenderContext(source.width, source.height, off);
  const result = renderSpaceFxImageData(source, source.width, source.height, off, null, { renderContext: context });
  assert.deepEqual(result.imageData.data, source.data, `${effect}: zero intensity and glow must preserve the source`);
  assert.deepEqual(await renderWarp(source, { ...off, field: context.field }, () => {}), source.data, `${effect}: zero warp in worker`);
  const lightOnly = { ...off, glow: 50 };
  const light = renderSpaceFxImageData(source, source.width, source.height, lightOnly, null, { outputMode: "glow" });
  assert.ok(maxAlpha(light.imageData) > 0, `${effect}: glow remains independently adjustable`);

  const preview = prepareSpaceFxRenderContext(1000, 500, params).field;
  const full = prepareSpaceFxRenderContext(4000, 2000, params).field;
  assert.equal(preview.data.length, full.data.length);
  for (let i = 0; i < preview.data.length; i++) {
    const scale = i % 4 < 2 ? 4 : 1; // Pixel offsets scale, light and mask do not.
    if (Math.abs(full.data[i] - preview.data[i] * scale) > 0.0001) {
      assert.fail(`${effect}: preview and output disagree at field index ${i}`);
    }
  }
}
const slashSource = createSynthetic(800, 400);
const slashParams = { effect: "slash", angle: 0, range: 72, brush: 34, feather: 38, intensity: 56, detail: 54, glow: 56, core: 92, halo: 64 };
const slashContext = prepareSpaceFxRenderContext(800, 400, slashParams);
function slashLayer(outputMode, overrides = {}, renderContext = slashContext) {
  return renderSpaceFxImageData(slashSource, 800, 400, { ...slashParams, ...overrides }, null,
    { outputMode, includeMap: false, renderContext }).imageData;
}
const core = slashLayer("core");
const halo = slashLayer("halo");
const slashWarp = slashLayer("warp");
const composite = slashLayer("composite");
const alphaAt = (image, x, y) => image.data[(800 * y + x) * 4 + 3];
assert.ok(alphaAt(core, 400, 200) > 200 && alphaAt(core, 400, 208) < 5, "the bright edge is narrow and crosses the pin");
assert.ok(alphaAt(halo, 400, 208) > 40, "soft halo extends beyond the core");
const tint = { glowColorHex: "#7ddfff", glowColor: 100 };
const centerIndex = (200 * 800 + 400) * 4;
assert.equal(slashLayer("halo", tint).data[centerIndex], 125, "full tint matches the selected color");
assert.equal(slashLayer("halo", { ...tint, glowColor: 0 }).data[centerIndex], 255, "zero tint gives neutral white");
assert.equal(slashLayer("halo", { ...tint, glowColorEnabled: false }).data[centerIndex], 255, "disabling tint gives neutral white");
assert.ok(alphaAt(core, 120, 223) > 0 && alphaAt(core, 120, 223) < 100, "the blade tapers toward the tip");
assert.equal(alphaAt(halo, 70, 227), 0, "no light beyond the tip");
assert.ok(alphaAt(slashLayer("core", { detail: 0 }), 400, 204) > alphaAt(core, 400, 204), "sharpness narrows the core");
assert.ok(alphaAt(slashLayer("core", { feather: 100 }, null), 120, 223) < alphaAt(core, 120, 223), "taper controls the ends");
assert.ok(alphaAt(slashLayer("halo", { brush: 90 }, null), 400, 220) > alphaAt(halo, 400, 220), "width works in point mode");
for (const [mode, other, layer] of [["core", "halo", core], ["halo", "core", halo]]) {
  assert.equal(maxAlpha(slashLayer(mode, { [mode]: 0 })), 0);
  assert.equal(maxAlpha(slashLayer(mode, { glow: 0 })), 0);
  assert.deepEqual(slashLayer(mode, { [other]: 0 }).data, layer.data, `${mode} is independent of ${other}`);
}
assert.deepEqual(await renderWarp(slashSource, { ...slashParams, field: slashContext.field }, () => {}), slashWarp.data);
for (let i = 0; i < slashWarp.data.length; i += 4) {
  for (let c = 0; c < 3; c++) {
    let v = slashWarp.data[i + c];
    for (const layer of [halo, core]) v += (255 - v) * layer.data[i + c] * layer.data[i + 3] / (255 * 255);
    if (Math.abs(v - composite.data[i + c]) > 2) assert.fail(`preview differs from independent Screen layers at pixel ${i / 4}`);
  }
}
for (const [params, context, expected] of [[heatParams, heatContext, warp], [airflowParams, airflowContext, airflowWarp]]) {
  const pixels = await renderWarp(source, { ...params, field: context.field }, () => {});
  assert.deepEqual(pixels, expected.imageData.data, `${params.effect} full-size warp matches reference`);
}
assert.match(sourceText, /stageBlobForPlacement/);
assert.doesNotMatch(sourceText, /toDataURL/);
assert.doesNotMatch(sourceText, /softenAirflowResult/, "the old second softening pass stays removed");
assert.match(hostText, /photoshop.captureLicensedSpaceFxSource/);
assert.match(hostText, /fullResolution: true/);
assert.match(hostText, /skipUploadAsset: true/);
assert.match(serviceText, /options.fullResolution === true/);

console.log("Space FX full-resolution and layered-output tests passed.");
