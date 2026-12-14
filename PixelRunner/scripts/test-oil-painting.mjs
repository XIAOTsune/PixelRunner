import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { OIL_STYLES, renderOilPainting } from "../src/webview/oil-renderer.js";

const width = 145, height = 97;
const data = new Uint8ClampedArray(width * height * 4);
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    data.set([x, 2 * y, x > 68 ? 200 : 20, x < 7 ? 0 : y < 15 ? 128 : 255], (y * width + x) * 4);
  }
}
const source = { width, height, data };
const untouched = data.slice();
const disabled = await renderOilPainting(source, { amount: 0 });
assert.deepEqual(disabled, source);
assert.notEqual(disabled.data, data);
const results = [];
for (const style of Object.keys(OIL_STYLES)) {
  const image = await renderOilPainting(source, { style });
  assert.deepEqual(image, await renderOilPainting(source, { style }), "fixed stroke sequence");
  assert.equal(image.width, width);
  assert.equal(image.height, height);
  for (let p = 3; p < data.length; p += 4) assert.equal(image.data[p], data[p]);
  assert.notDeepEqual(image.data, data);
  for (const prior of results) assert.notDeepEqual(image.data, prior);
  results.push(image.data);
}
assert.deepEqual(data, untouched, "input stays intact");
const transparent = data.slice();
for (let i = 0; i < transparent.length; i += 4) if (!transparent[i + 3]) transparent[i] = 255;
const painted = await renderOilPainting({ ...source, data: transparent });
const original = await renderOilPainting(source);
for (let p = 0; p < data.length; p += 4) {
  if (data[p + 3]) assert.equal(painted.data[p], original.data[p], "hidden red must not bleed into paint");
}
for (const control of ["size", "texture", "detail"]) {
  const result = await renderOilPainting(source, { [control]: 0 });
  assert.notDeepEqual(result.data, original.data, `${control} affects painting`);
}
// A one-pixel catchlight should stay centred in both directions. Averaging
// against the top-left neighbour used to double it towards the bottom-right.
const cross = { width: 224, height: 288, data: new Uint8ClampedArray(224 * 288 * 4) };
for (let y = 0; y < cross.height; y++) {
  for (let x = 0; x < cross.width; x++) {
    const value = x === 110 || y === 140 ? 234 : 32;
    cross.data.set([value, value, value, 255], (y * cross.width + x) * 4);
  }
}
function lineContrast(image, vertical) {
  function brightness(offset) {
    let sum = 0;
    for (let i = 10; i < 210; i++) {
      const x = vertical ? 110 + offset : i;
      const y = vertical ? i : 140 + offset;
      sum += image.data[(y * image.width + x) * 4 + 1];
    }
    return sum / 200;
  }
  return brightness(0) - Math.max(brightness(-1), brightness(1));
}
const soft = await renderOilPainting(cross, { detail: 0 });
const crisp = await renderOilPainting(cross, { detail: 100 });
for (const vertical of [false, true]) {
  assert.ok(lineContrast(crisp, vertical) > 65, "the brightest line remains at the source coordinate");
  assert.ok(lineContrast(crisp, vertical) > lineContrast(soft, vertical), "detail strengthens fine contours");
}

// Compare identical highlights in isolation and in a dense woven pattern.
const bands = { width: 320, height: 224, data: new Uint8ClampedArray(320 * 224 * 4) };
function fillBands(valueAt) {
  for (let y = 0; y < bands.height; y++) {
    for (let x = 0; x < bands.width; x++) {
      const value = valueAt(x);
      bands.data.set([value, value, value, 255], (y * bands.width + x) * 4);
    }
  }
}
function column(image, x, channel = 1) {
  let sum = 0;
  for (let y = 10; y < 210; y++) sum += image.data[(y * image.width + x) * 4 + channel];
  return sum / 200;
}
fillBands(x => (x === 80 || (x >= 160 && x % 5 === 0)) ? 234 : 32);
const fabric = await renderOilPainting(bands);
const fullDetail = await renderOilPainting(bands, { detail: 100 });
const contrast = (image, x) => column(image, x) - Math.max(column(image, x - 1), column(image, x + 1));
assert.ok(contrast(fabric, 80) > contrast(fabric, 240) + 32, "isolated highlights take priority");
assert.ok(contrast(fullDetail, 240) > contrast(fabric, 240) + 32, "detail can restore fabric contours");

fillBands(x => [20, 110, 205, 255][Math.floor(x / 80)]);
const nocturne = await renderOilPainting(bands, { style: "nocturne" });
assert.ok(column(nocturne, 40) < 32 && column(nocturne, 280) > 230, "retain night and bright whites");
assert.ok(column(nocturne, 120, 2) > column(nocturne, 120, 0) + 5, "cool midtones");
assert.ok(column(nocturne, 200, 0) > column(nocturne, 200, 2) + 32, "golden highlights");
for (let p = 0; p < bands.data.length; p += 4) {
  if ((p / 4) % bands.width < 100) bands.data[p + 3] = 0;
}
const masked = await renderOilPainting(bands, { style: "nocturne" });
for (let p = 0; p < bands.data.length; p += 4) {
  if (!bands.data[p + 3]) bands.data.fill(255, p, p + 3);
}
const maskedWhite = await renderOilPainting(bands, { style: "nocturne" });
for (let p = 0; p < bands.data.length; p++) {
  if (bands.data[p | 3]) assert.equal(masked.data[p], maskedWhite.data[p], "hidden colours cannot change exposure");
}

// Rotate the same strip of light. The thick paint should have stronger
// variation across the contour than along it, with no glints far into shadow.
async function stripTexture(style, vertical, texture) {
  const side = 360, data = new Uint8ClampedArray(side * side * 4);
  const index = (a, b) => (vertical ? b * side + a : a * side + b) * 4;
  for (let a = 0; a < side; a++) {
    const value = a >= 155 && a < 205 ? 190 : 22;
    for (let b = 0; b < side; b++) data.set([value, value, value, 255], index(a, b));
  }
  const image = await renderOilPainting({ width: side, height: side, data }, { style, texture });
  const light = (a, b) => image.data[index(a, b) + 1];
  let across = 0, along = 0, shadowPeak = 0;
  for (let b = 10; b < side - 10; b++) {
    for (let a = 0; a < 88; a++) shadowPeak = Math.max(shadowPeak, light(a, b));
    for (let a = 149; a < 160; a++) {
      across += Math.abs(light(a, b) - light(a + 1, b));
      along += Math.abs(light(a, b) - light(a, b + 1));
    }
  }
  assert.ok(shadowPeak < 65, "flat shadows stay dark");
  assert.ok(across > along * 1.5, "paint follows the contour");
  return across;
}
for (const style of ["nocturne", "gold"]) {
  for (const vertical of [true, false]) {
    const smooth = await stripTexture(style, vertical, 0);
    const thick = await stripTexture(style, vertical, 100);
    assert.ok(thick > smooth * 1.3, "texture builds relief at bright edges");
  }
}

await assert.rejects(renderOilPainting({ width: 3, height: 5, data }), /RGBA/);
const single = { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 15, 0]) };
assert.deepEqual(await renderOilPainting(single), single);
const app = await readFile(new URL("../app.html", import.meta.url), "utf8");
assert.match(app, /data-license-feature="oilPainting"/);
assert.match(app, /data-license-status-for="oilPainting"/);
for (const id of Object.keys(OIL_STYLES)) assert.ok(app.includes(`data-oil-style="${id}"`));
console.log("Oil painting tests passed.");
