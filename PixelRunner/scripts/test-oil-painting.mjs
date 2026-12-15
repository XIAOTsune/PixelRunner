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
  const ungraded = await renderOilPainting(source, { style, colorMode: "original" });
  assert.notDeepEqual(ungraded.data, data, "original colours still receive brush strokes");
  for (const colorMode of ["natural", "style"]) {
    assert.deepEqual(await renderOilPainting(source, { style, colorMode, colorStrength: 0 }), ungraded);
  }
  assert.deepEqual(await renderOilPainting(source, { style, colorMode: "style", colorStrength: 100, thickness: 0 }), image);
  assert.notDeepEqual(await renderOilPainting(source, { style, thickness: 100 }), image, `${style} supports thick paint`);
}
assert.deepEqual(data, untouched, "input stays intact");
const transparent = data.slice();
for (let i = 0; i < transparent.length; i += 4) if (!transparent[i + 3]) transparent[i] = 255;
const original = await renderOilPainting(source);
for (const thickness of [0, 100]) {
  const painted = await renderOilPainting({ ...source, data: transparent }, { thickness });
  const expected = thickness ? await renderOilPainting(source, { thickness }) : original;
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3]) assert.equal(painted.data[p], expected.data[p], "hidden red must not bleed into paint");
  }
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

// A dark line with a junction beside a flat, warm midtone. Measure both
// unwanted blade glints and the texture of paint away from any contour.
const panel = { width: 480, height: 300, data: new Uint8ClampedArray(480 * 300 * 4) };
for (let y = 0; y < panel.height; y++) {
  for (let x = 0; x < panel.width; x++) {
    const dark = Math.abs(x - 120) < 4 || (Math.abs(y - 150) < 3 && x < 160);
    panel.data.set(dark ? [70, 45, 25, 255] : [210, 185, 165, 255], (y * panel.width + x) * 4);
  }
}
for (const style of ["nocturne", "gold", "veil"]) {
  for (const thickness of [0, 100]) {
    const guarded = await renderOilPainting(panel, { style, colorMode: "original", thickness });
    let glints = 0;
    for (let y = 20; y < 280; y++) {
      for (let x = 117; x <= 123; x++) {
        if (guarded.data[(y * panel.width + x) * 4 + 1] > 80) glints++;
      }
    }
    assert.ok(glints < 260 * 7 * 0.03, `${style} relief stays off the dark line at ${thickness}%`);
  }
}

async function dryTexture(texture, thickness = 0) {
  const image = await renderOilPainting(panel, { style: "veil", colorMode: "original", texture, thickness });
  const green = (x, y) => image.data[(y * panel.width + x) * 4 + 1];
  let tone = 0, variation = 0;
  for (let y = 20; y < 280; y++) {
    for (let x = 240; x < 440; x++) {
      tone += green(x, y);
      variation += Math.hypot(green(x + 1, y) - green(x - 1, y), green(x, y + 1) - green(x, y - 1));
    }
  }
  assert.ok(Math.abs(tone / 52000 - 185) < 3, "dry brushing preserves the midtone");
  return variation / 52000;
}
const untextured = await dryTexture(0), brushed = await dryTexture(65);
assert.ok(brushed > 5 && brushed > untextured * 2, "visible bristles remain in flat areas");
assert.ok(await dryTexture(100) > brushed * 1.15, "texture controls dry brush strength");
const loaded = await dryTexture(65, 50), heavy = await dryTexture(65, 100);
assert.ok(loaded > brushed * 1.2 && heavy > loaded * 1.2,
  "heavier paint increases relief on a flat midtone at fixed texture");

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
// Warm skin, a saturated red and a neutral dress should survive the brush
// even though the full nocturne palette intentionally suppresses their hue.
const swatches = { ...bands, data: bands.data.slice() };
const colors = [[225, 36, 55], [190, 136, 105], [232, 232, 232], [30, 85, 190]];
for (let p = 0; p < swatches.data.length; p += 4) {
  swatches.data.set(colors[Math.floor((p / 4 % swatches.width) / 80)], p);
}
async function colorError(colorMode, colorStrength) {
  const image = await renderOilPainting(swatches, { style: "nocturne", colorMode, colorStrength });
  let total = 0;
  for (const [index, rgb] of colors.entries()) {
    for (const [channel, value] of rgb.entries()) {
      const delta = Math.abs(column(image, index * 80 + 40, channel) - value);
      if (colorMode === "original") assert.ok(delta < 5, "retain the source palette");
      total += delta;
    }
  }
  return total;
}
const neutral = await colorError("original", 100);
const natural = await colorError("natural", 100);
const subtle = await colorError("style", 30);
const graded = await colorError("style", 100);
assert.ok(neutral < natural && natural < subtle && subtle < graded * 0.5, "independent pigment grading");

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

// Subtract the source gradient on soft concentric rings. Aligned strokes
// vary more across the rings than along them, regardless of orientation.
async function followArc() {
  const width = 640, centre = width / 2, data = new Uint8ClampedArray(width * width * 4);
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const v = Math.round(135 + 22 * Math.cos(0.045 * Math.hypot(x - centre, y - centre)));
      data.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  const image = await renderOilPainting({ width, height: width, data }, { style: "veil", colorMode: "original", texture: 80, thickness: 35 });
  const relief = i => image.data[i] - data[i];
  let across = 0, along = 0;
  for (let y = 1; y < width - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const dx = x - centre, dy = y - centre, r = Math.hypot(dx, dy);
      if (r < 45 || r > 285) continue;
      const i = (y * width + x) * 4 + 1;
      const gx = relief(i + 4) - relief(i - 4), gy = relief(i + width * 4) - relief(i - width * 4);
      across += Math.abs(gx * dx + gy * dy) / r;
      along += Math.abs(gy * dx - gx * dy) / r;
    }
  }
  assert.ok(across > along * 1.4, "brush texture follows gently shaded arcs");
}
await followArc();

// Compare a white ribbon against an equally bright, flat background. Read
// well inside the ribbon so blurring its outline cannot stand in for relief.
async function whiteRelief(texture, thickness = 100) {
  const width = 720, height = 420, data = new Uint8ClampedArray(width * height * 4);
  const centre = y => 180 + 28 * Math.sin(y / 120);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = Math.abs(x - centre(y)) < 30 || x >= 410 ? 250 : 18;
      data.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  const image = await renderOilPainting({ width, height, data }, { style: "nocturne", texture, thickness });
  const green = (x, y) => image.data[(y * width + x) * 4 + 1];
  let total = 0, shaded = 0, background = 0, count = 0;
  for (let y = 24; y < height - 24; y++) {
    for (let dx = -12; dx <= 12; dx++) {
      const value = green(Math.round(centre(y)) + dx, y);
      total += value;
      if (value < 230) shaded++;
      if (green(580 + dx, y) < 230) background++;
      count++;
    }
  }
  assert.ok(total / count > 240, "white paint stays luminous");
  assert.ok(background / count < 0.005, "no heavy knife marks on flat backgrounds");
  return shaded / count;
}
const smoothWhite = await whiteRelief(0);
const baseWhite = await whiteRelief(65, 0);
const mediumWhite = await whiteRelief(65, 50);
const raisedWhite = await whiteRelief(65);
assert.ok(baseWhite < mediumWhite && mediumWhite < raisedWhite, "thickness builds relief independently of texture");
const heavyWhite = await whiteRelief(100);
assert.ok(raisedWhite > smoothWhite + 0.01, "short shadows inside bright paint");
assert.ok(heavyWhite > raisedWhite * 1.4 && heavyWhite < 0.18, "texture adds sparse, deeper ridges");

// A rippled light mass, a thin light and a dark silhouette against bright sky.
// Measure whole strips of paint so a single bristle cannot satisfy the test.
async function edgeProfile(detail) {
  const width = 600, height = 384, data = new Uint8ClampedArray(width * height * 4);
  const edge = y => 135 + Math.round(5 * Math.sin(y * 0.11) + 3 * Math.cos(y * 0.37));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const bright = (x >= 90 && x < edge(y)) || (x >= 250 && x < 253) || (x >= 350 && (x < 445 || x > 480));
      const value = bright ? 245 : 20;
      data.set([value, value, value, 255], (y * width + x) * 4);
    }
  }
  const image = await renderOilPainting({ width, height, data }, { style: "nocturne", detail });
  const light = (x, y) => image.data[(y * width + x) * 4 + 1];
  let loose = 0, sharp = 0, trails = 0, stray = 0, line = 0, silhouette = 0;
  for (let y = 20; y < height - 20; y++) {
    const boundary = edge(y);
    const contrast = light(boundary - 2, y) - light(boundary + 1, y);
    if (contrast < 120) loose++;
    if (contrast > 170) sharp++;
    line += light(251, y);
    silhouette += light(462, y);
    for (let dx = 10; dx < 34; dx++) {
      if (light(boundary + dx, y) > 65) trails++;
      if (light(253 + dx, y) > 65) stray++;
    }
  }
  const rows = height - 40;
  assert.ok(line / rows > 210 && silhouette / rows < 40, "keep isolated light and dark silhouette intact");
  assert.ok(stray < rows * 0.1, "thin lights cannot supply long trails");
  return { loose: loose / rows, sharp: sharp / rows, coverage: trails / (rows * 24) };
}
const broken = await edgeProfile(50);
const precise = await edgeProfile(100);
assert.ok(broken.loose > 0.25 && broken.sharp > 0.1, "mix lost and sharp edges along the same contour");
assert.ok(broken.coverage > 0.02 && broken.coverage < 0.25, "broad highlights leave sparse trails");
assert.ok(precise.sharp > broken.sharp + 0.25 && precise.coverage < broken.coverage / 4, "detail restores the edge");

await assert.rejects(renderOilPainting({ width: 3, height: 5, data }), /RGBA/);
const single = { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 15, 0]) };
assert.deepEqual(await renderOilPainting(single), single);
const app = await readFile(new URL("../app.html", import.meta.url), "utf8");
assert.match(app, /data-license-feature="oilPainting"/);
assert.match(app, /data-license-status-for="oilPainting"/);
for (const id of Object.keys(OIL_STYLES)) assert.ok(app.includes(`data-oil-style="${id}"`));
for (const id of ["original", "natural", "style"]) assert.ok(app.includes(`data-oil-color="${id}"`));
for (const id of ["thickness", "colorStrength"]) assert.ok(app.includes(`data-oil-param="${id}"`));
for (const suffix of ["Viewport", "Canvas", "ZoomIn", "ZoomOut", "ZoomReset"]) assert.ok(app.includes(`id="oil${suffix}"`));
console.log("Oil painting tests passed.");
