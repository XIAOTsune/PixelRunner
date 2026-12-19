import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { buildGlazeAttention, compositeGlaze, glazeDefaults, glazeLayers, glazePadding, normalizeGlaze, renderGlazeMask, renderGlazeTile, methods } from "../src/shared/color-glaze.js";
import { runToolActionByName } from "../src/host/photoshop/tool-actions.js";
import { captureDocumentPreview } from "../src/host/photoshop/service.js";

const defaults = glazeDefaults();
assert.equal(defaults.manual, false);
assert.deepEqual(defaults.light, {
  enabled: true, mode: "pearl", preset: "shell", method: "curves",
  colors: ["#5ddbdd", "#a078f5", "#ff80b6", "#ffca70", "#6adbb2"],
  threshold: 9, strength: 100, richness: 80, size: 57, softness: 72, sparkle: 16
});
assert.equal(defaults.shadow.strength, 80);
assert.equal(defaults.whiteGuard, 0);
assert.deepEqual(normalizeGlaze({ skinGuard: 100, light: { protect: 100 } }), defaults);
assert.notEqual(defaults.shadow.colors, defaults.light.colors);
assert.notEqual(defaults.light.colors, glazeDefaults().light.colors);
assert.deepEqual(glazeLayers(defaults), [{ key: "shadow", sparkle: false }, { key: "light", sparkle: false }, { key: "light", sparkle: true }]);
// Keep the balanced pearl preset as an independent shape/edge regression fixture.
const balancedPearl = normalizeGlaze({
  shadow: { strength: 56 },
  light: { ...defaults.shadow, threshold: 58, strength: 72 }
});
const shimmer = normalizeGlaze({ ...balancedPearl, light: { ...balancedPearl.light, sparkle: 16 } });
const colors = ["#abcdef", "#123456"];
const safe = normalizeGlaze({ manual: "false", shadow: { mode: "unknown", colors, size: -1, strength: 500 },
  light: { method: "bad", colors: ["#abcdef", "oops"], softness: NaN } });
assert.equal(safe.manual, false);
assert.deepEqual(safe.light, defaults.light);
assert.deepEqual(safe.shadow, { ...defaults.shadow, colors, preset: "custom", strength: 300, size: 0 });
for (const n of [1, 6, 7]) {
  const custom = normalizeGlaze({ light: { colors: Array(n).fill("#000000") } });
  assert.equal(custom.light.colors.length, n === 6 ? 6 : defaults.light.colors.length);
}
const empty = normalizeGlaze({ shadow: { strength: 0 }, light: { enabled: false } });
assert.deepEqual(glazeLayers(empty), []);
assert.deepEqual(renderGlazeTile({ width: 1, height: 1 }, empty), []);
const row = { width: 3, height: 1, data: Uint8Array.of(36,36,36,255, 210,210,210,255, 75,75,75,0) };
const [dark, bright, sparkle] = renderGlazeTile(row, shimmer);
assert(dark[3] > 0 && bright[3] === 0 && dark[7] === 0 && bright[7] > 0);
assert([dark, bright, sparkle].every(buffer => buffer[11] === 0));
assert.deepEqual([...compositeGlaze(row.data, [dark, bright, sparkle]).slice(-4)], [75,75,75,0]);

// Test both the preview mask and actual layer opacity on a neutral ramp.
const ramp = { width: 256, height: 1, components: 3, data: Uint8Array.from({ length: 768 }, (_, i) => Math.floor(i / 3)) };
const ranges = (shadow, light) => normalizeGlaze({ shadow: { threshold: shadow, strength: 56 }, light: { threshold: light, strength: 56 }, whiteGuard: 0 });
const samples = (settings, key) => renderGlazeMask(ramp, settings, key).filter((_, i) => i % 4 === 0);
const lightMask = samples(balancedPearl, "light");
const lightAlpha = renderGlazeTile(ramp, balancedPearl)[1].filter((_, i) => i % 4 === 3);
for (const values of [lightMask, lightAlpha]) {
  assert(values.every((v, i) => !i || v >= values[i - 1]));
  assert(values[180] > values[150]);
}
assert.equal(lightMask[205], 255);
assert.equal(lightAlpha[235], Math.round(255 * balancedPearl.light.strength / 100));
const whiteProtected = normalizeGlaze({ whiteGuard: 100 });
assert.equal(samples(whiteProtected, "light")[235], 0);
assert.equal(renderGlazeTile(ramp, whiteProtected)[1][235 * 4 + 3], 0);

const gap = ranges(25, 75), balanced = ranges(50, 50);
const noRange = ranges(-5, 120);
assert.deepEqual(glazeLayers(noRange), []);
assert.deepEqual(renderGlazeTile(ramp, noRange), []);
assert.equal(normalizeGlaze({ light: { threshold: NaN } }).light.threshold, 9);
for (const key of ["shadow", "light"]) {
  const selected = samples(balanced, key), narrow = samples(gap, key);
  const start = key === "shadow" ? 0 : 255;
  assert.equal(selected[start], 255);
  assert.equal(selected[255 - start], 0);
  assert(Math.abs(selected[127] - 128) < 4);
  assert(selected.every((v, i) => !i || (start ? v >= selected[i-1] : v <= selected[i-1])));
  assert(narrow.every((v, i) => v <= selected[i]));
  assert.equal(narrow[127], 0);
  assert(samples(noRange, key).every(v => !v));
  const overlap = ranges(100, 0);
  assert(samples(overlap, key).every(v => v === 128));
  const other = key === "shadow" ? "light" : "shadow";
  overlap[other].strength = 100;
  const atFullOpacity = samples(overlap, key);
  overlap[other].strength = 300;
  assert.deepEqual(samples(overlap, key), atFullOpacity);
  overlap[other].strength = 0;
  assert(samples(overlap, key).every(v => v === 255));
  overlap[other].strength = 1;
  assert(samples(overlap, key).every(v => v >= 250));
  overlap[other].enabled = false;
  assert(samples(overlap, key).every(v => v === 255));
}
for (const layer of renderGlazeTile(ramp, gap)) assert.equal(layer[127 * 4 + 3], 0);
const swatches = { width: 4, height: 1, data: Uint8Array.of(220,168,148,255, 230,231,232,255, 45,110,196,128, 230,231,232,0) };
const guards = normalizeGlaze({ shadow: { enabled: false }, light: { threshold: 0 }, skinGuard: 101, whiteGuard: 100 });
const unguarded = normalizeGlaze({ ...guards, skinGuard: 0, whiteGuard: -20 });
assert.deepEqual([...renderGlazeMask(swatches, guards, "light").filter((_, i) => i % 4 === 0)], [255,0,128,0]);
assert.deepEqual([...renderGlazeMask(swatches, unguarded, "light").filter((_, i) => i % 4 === 0)], [255,255,128,0]);
const [guarded] = renderGlazeTile(swatches, guards), [bare] = renderGlazeTile(swatches, unguarded);
assert(guarded[3] === bare[3] && guarded[7] === 0 && bare[3] > 0 && bare[7] > 0);
assert.equal(guarded[11], bare[11]);

const width = 79, height = 63;
const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : (i * 71 + (i >> 5)) % 256);
const source = { width, height, data };
const original = data.slice();
const full = renderGlazeTile(source, shimmer);
assert.deepEqual(full, renderGlazeTile(source, shimmer));
assert.notDeepEqual(full[0], renderGlazeTile(source, normalizeGlaze({ shadow: { method: "curves" } }))[0]);
assert(full[2].some((v, i) => i % 4 === 3 && v > 0));
assert.equal(glazeLayers(normalizeGlaze({ light: { sparkle: 0 } })).length, 2);
const luma = (a, i) => a[i] * 0.299 + a[i + 1] * 0.587 + a[i + 2] * 0.114;
const result = compositeGlaze(data, renderGlazeTile(source, defaults));
assert(data.some((_, i) => i % 4 === 0 && Math.abs(luma(data, i) - luma(result, i)) > 3));
for (const key of ["light", "shadow"]) {
  const other = key === "light" ? "shadow" : "light";
  const layers = [50, 100, 200, 300].map(strength => renderGlazeTile(ramp, normalizeGlaze({
    [other]: { enabled: false }, [key]: { strength, threshold: key === "light" ? 0 : 100 }
  }))[0]);
  const energy = layers.map(layer => layer.reduce((sum, value, i) => i % 4 === 3 ? sum : sum + Math.abs(value - (i >> 2)), 0));
  assert(energy[1] < energy[2] && energy[2] < energy[3]);
  assert.deepEqual(layers.map(layer => layer[3]), [128,255,255,255]);
  const half = renderGlazeTile(swatches, normalizeGlaze({ [other]: { enabled: false },
    [key]: { threshold: key === "light" ? 0 : 100, strength: 300, softness: 0 } }))[0];
  assert.equal(half[11], 128);
  assert.equal(half[15], 0);
}
assert.deepEqual(data, original);

// The same flat patch must stay uniform at any position. Strong edges and
// shadows should take more color than weak transitions and even midtones.
function patch(rgb, step = 0, settings = balancedPearl) {
  const data = Uint8Array.from([...rgb, 255, ...rgb.map(v => v + step), 255]);
  return [...compositeGlaze(data, renderGlazeTile({ data, width: 2, height: 1 }, settings)).slice(0, 3)];
}
const spread = rgb => Math.max(...rgb) - Math.min(...rgb);
// Compare bands because the palette cycles with luminance and pure white
// has no chroma headroom. Check both flat surfaces and shallow folds.
for (const step of [0, -12]) {
  const bands = [155, 185, 215].map(start => {
    let total = 0;
    for (let y = start; y < start + 20; y++) total += spread(patch([y, y, y], step));
    return total / 20;
  });
  assert(bands[0] < bands[1] && bands[1] < bands[2]);
  assert(bands[2] >= 6);
}
const gray = [50, 50, 50];
assert(spread(patch(gray, 80)) > spread(patch(gray, 4)));
assert(spread(patch(gray)) > spread(patch([110, 110, 110])));
assert(spread(patch([55, 35, 38], 80)) > 20);
assert(spread(patch([40, 45, 55], 80)) >= 15);
assert.deepEqual(patch([0, 0, 0], 100), [0, 0, 0]);
assert.deepEqual(patch([255, 255, 255], -100), [255, 255, 255]);
// A high-key sky with a slow blue gradient should not acquire contour bands.
function renderStrip(width, colorAt, settings = balancedPearl) {
  const data = new Uint8Array(width * 4);
  for (let x = 0; x < width; x++) data.set([...colorAt(x), 255], x * 4);
  const layers = renderGlazeTile({ width, height: 1, fullHeight: 1920, data }, settings);
  return { data, output: compositeGlaze(data, layers) };
}
const sky = renderStrip(640, x => [136 + Math.floor(x / 10), 201 + Math.floor(x / 20), 249]);
assert.deepEqual(sky.output, new Uint8ClampedArray(sky.data));

// Hold the sample at the same gray while changing the extent and sign
// of its contrast. Contiguous folds should get stronger, opposing accents.
const neutral = y => [y, y, y];
function stripCenter(colorAt, settings) {
  const { output } = renderStrip(121, x => colorAt(x - 60), settings);
  return output.slice(60 * 4, 60 * 4 + 3);
}
const foldCenter = (surround, settings) => stripCenter(x => Math.abs(x) <= 7 ? neutral(125) : surround, settings);
const warmOnly = { colors: ["#ec622c", "#f6984b"] };
const warmTones = normalizeGlaze({ shadow: { ...balancedPearl.shadow, ...warmOnly }, light: { ...balancedPearl.light, ...warmOnly } });
for (const sign of [-1, 1]) {
  const surround = neutral(125 - sign * 22);
  const fold = foldCenter(surround);
  const grain = stripCenter(x => x ? surround : neutral(125));
  const stripes = stripCenter(x => neutral(x % 2 ? 125 - sign * 44 : 125));
  assert(sign * (fold[0] - fold[2]) > 12);
  assert(Math.abs(luma(fold, 0) - 125) < 5);
  assert(spread(fold) > 3 * Math.max(spread(grain), spread(stripes)));
  const warmFold = foldCenter(surround, warmTones);
  assert(warmFold[0] > warmFold[2] + 8);
}
// Pearl on light neutrals should follow broad ridges and creases without
// yellowing the ridge or adding equally strong color to isolated glints.
const coolOnly = { colors: ["#2299ff", "#612cac"] };
const coolTones = normalizeGlaze({ shadow: { ...balancedPearl.shadow, ...coolOnly }, light: { ...balancedPearl.light, ...coolOnly } });
for (const sign of [-1, 1]) {
  const surround = neutral(210 - sign * 22);
  const shape = x => Math.abs(x) <= 7 ? neutral(210) : surround;
  const fold = stripCenter(shape);
  const glint = stripCenter(x => x ? surround : neutral(210));
  assert(sign * (fold[0] - fold[2]) > 12);
  assert(fold[1] - fold[2] < 8);
  assert(spread(fold) > 2 * spread(glint));
  assert(Math.abs(luma(fold, 0) - 210) < 5);
  const warm = stripCenter(shape, warmTones), cool = stripCenter(shape, coolTones);
  assert(warm[0] > warm[2] + 8 && cool[2] > cool[0] + 8);
}
// Retain color in open shadows while leaving near-black backgrounds quiet.
assert(spread(stripCenter(() => neutral(10))) <= 3);
assert(spread(stripCenter(() => neutral(50))) >= 5);

// A change in hue alone can define a shape, even at constant luma.
for (const wall of [[159, 113, 98], [91, 137, 152]]) {
  assert(Math.abs(luma(wall, 0) - 125) < 0.1);
  const fold = foldCenter(wall);
  assert(Math.sign(wall[0] - wall[2]) * (fold[0] - fold[2]) > 5);
  assert(Math.abs(luma(fold, 0) - 125) < 1);
}
// Limit flecks in dark hair and check the entire bright side of a hard
// edge, where a halo can peak several pixels away from the boundary.
assert(spread(stripCenter(x => neutral(x ? 25 : 60))) < 10);
const silhouette = renderStrip(121, x => neutral(x < 60 ? 60 : 190));
for (let i = 60 * 4; i < silhouette.output.length; i += 4) {
  assert(spread(silhouette.output.subarray(i, i + 3)) < 19);
}

// Put the same silver strand above and below its surroundings in luminance.
// The red-green shift must reverse, even with the default softening enabled.
function strandChange(rgb, step) {
  const { output } = renderStrip(65, x => x === 32 ? rgb : rgb.map(v => v + step));
  return rgb.map((v, i) => output[32 * 4 + i] - v);
}
const silver = [153, 174, 204];
const ridge = strandChange(silver, -34), crease = strandChange(silver, 30);
assert(ridge[0] - ridge[1] > 3 && crease[0] - crease[1] < -3);
for (const change of [ridge, crease]) assert(Math.abs(luma(change, 0)) < 5);
// A vivid cyan reflection has less headroom than the silver strand.
const cyan = strandChange([93, 232, 247], -34);
assert(Math.max(...cyan.map(Math.abs)) < Math.max(...ridge.map(Math.abs)) / 2);

// Equal-luma warm and cool surroundings should pull the same neutral crease
// in opposite directions. A hard silhouette must not borrow that color.
function reflectedGray(surround, settings) {
  const { output } = renderStrip(65, x => x === 32 ? [68, 68, 68] : surround, settings);
  return [...output.slice(128, 131)];
}
const warmWall = [114, 93, 82], coolWall = [82, 103, 114];
assert(Math.abs(luma(warmWall, 0) - luma(coolWall, 0)) < 0.1);
const warmGray = reflectedGray(warmWall), coolGray = reflectedGray(coolWall);
assert(warmGray[0] > warmGray[2] + 4 && coolGray[2] > coolGray[0] + 4);
for (const pixel of [warmGray, coolGray]) assert(Math.abs(luma(pixel, 0) - 68) < 5);
assert.deepEqual(reflectedGray(warmWall.map(v => v + 82)), reflectedGray(coolWall.map(v => v + 82)));
// An explicitly warm palette still wins over a cool reflection.
const warmPalette = normalizeGlaze({ ...balancedPearl, shadow: { ...balancedPearl.shadow, ...warmOnly } });
const painted = reflectedGray(coolWall, warmPalette);
assert(painted[0] > painted[2] + 4);

// Keep a dark blue fold blue on both sides, retaining saturation and a
// visible hue shift without rotating into purple or cyan.
const navy = [40, 60, 88];
for (const step of [-34, 30]) {
  const shift = strandChange(navy, step), pixel = navy.map((v, i) => v + shift[i]);
  assert(pixel[0] < pixel[1] && pixel[1] < pixel[2]);
  assert(spread(pixel) >= spread(navy));
  const u = navy[2] - luma(navy, 0), v = navy[0] - luma(navy, 0);
  const rotation = Math.abs((u * shift[0] - v * shift[2]) / (u * u + v * v));
  assert(rotation > 0.02 && rotation < 0.18);
}

const flat = new Uint8Array(width * height * 4);
for (let i = 0; i < flat.length; i += 4) flat.set([...gray, 255], i);
const dimensions = { fullWidth: 1280, fullHeight: 1000 };
const rgb = data.filter((_, i) => i % 4 !== 3);
assert.deepEqual(renderGlazeTile({ ...source, ...dimensions, data: rgb, components: 3 }, defaults),
  renderGlazeTile({ ...source, ...dimensions }, defaults));
const uniform = renderGlazeTile({ ...source, ...dimensions, data: flat }, defaults)[0];
assert(uniform.every((v, i) => v === uniform[i % 4]));
// Hidden colors must be ignored both in the local mean and during smoothing.
const cutout = data.slice();
for (let i = 3; i < cutout.length; i += 12) cutout[i] = 0;
const before = renderGlazeTile({ ...source, ...dimensions, data: cutout }, defaults);
for (let i = 0; i < cutout.length; i += 12) cutout.fill(255, i, i + 3);
assert.deepEqual(renderGlazeTile({ ...source, ...dimensions, data: cutout }, defaults), before);

// The off-center shape differs in color but has the same luma as the background.
assert.equal(buildGlazeAttention({ ...source, data: flat }), null);
assert.equal(buildGlazeAttention({ ...source, data: new Uint8Array(flat.length) }), null);
const scene = { width: 160, height: 128, data: new Uint8Array(160 * 128 * 4) };
for (let y = 0; y < scene.height; y++) for (let x = 0; x < scene.width; x++) {
  const accent = x >= 12 && x < 44 && y >= 74 && y < 106 && (x >> 2) % 2;
  scene.data.set(accent ? warmWall : coolWall, (y * scene.width + x) * 4);
  scene.data[(y * scene.width + x) * 4 + 3] = 255;
}
const map = buildGlazeAttention(scene);
assert.equal(map.width, 80);
assert.equal(map.height, 64);
assert(map.gains[45 * map.width + 14] > 120);
assert(map.gains[32 * map.width + 40] < 90);
assert(map.gains.every(n => Number.isInteger(n) && n >= 60 && n <= 150));
assert.deepEqual(JSON.parse(JSON.stringify(map)), map);
assert.deepEqual(buildGlazeAttention({ ...scene, data: scene.data.filter((_, i) => i % 4 !== 3), components: 3 }), map);
for (let i = 3; i < scene.data.length; i += 12) scene.data[i] = 0;
const maskedMap = buildGlazeAttention(scene);
assert(maskedMap);
for (let i = 0; i < scene.data.length; i += 12) scene.data.fill(255, i, i + 3);
assert.deepEqual(buildGlazeAttention(scene), maskedMap);

// Spatial gain changes color without modifying selection, alpha or luma.
const focused = renderGlazeTile({ ...source, attention: map }, defaults);
const unweighted = renderGlazeTile(source, defaults);
assert.notDeepEqual(focused, unweighted);
focused.forEach((layer, n) => {
  for (let i = 3; i < layer.length; i += 4) assert.equal(layer[i], unweighted[n][i]);
});
const focusedResult = compositeGlaze(data, focused), baseline = compositeGlaze(data, unweighted);
for (let i = 0; i < data.length; i += 4) assert(Math.abs(luma(baseline, i) - luma(focusedResult, i)) <= 1.5);
for (const invalid of [{}, { ...map, width: 81 }, { ...map, height: -1 }, { ...map, gains: [] },
  ...[NaN, Infinity, 0, 151, null].map(value => ({ width: 1, height: 1, gains: [value] }))]) {
  assert.deepEqual(renderGlazeTile({ ...source, attention: invalid }, defaults), unweighted);
}

// Compare overlapping reads and disjoint writes with one whole-frame pass.
for (const method of methods) {
  const settings = normalizeGlaze({ shadow: { method, strength: 275, threshold: 62 },
    light: { method, mode: "paint", threshold: 35, size: 48, softness: 100 } });
  // Place the test rectangle across a varying area of the document map.
  const position = { ...dimensions, attention: map, originX: 110, originY: 609 };
  const reference = renderGlazeTile({ ...source, ...position, data: cutout }, settings);
  assert.notDeepEqual(reference, renderGlazeTile({ ...source, ...dimensions, data: cutout }, settings));
  const pad = glazePadding(dimensions.fullWidth, dimensions.fullHeight, settings);
  const actual = reference.map(buffer => new Uint8Array(buffer.length));
  for (const left of [0, 32]) for (const top of [0, 28]) {
    const w = left ? width - left : 32, h = top ? height - top : 28;
    const x0 = Math.max(0, left - pad), y0 = Math.max(0, top - pad);
    const cols = Math.min(width, left + w + pad) - x0, rows = Math.min(height, top + h + pad) - y0;
    const part = new Uint8Array(cols * rows * 4);
    for (let y = 0; y < rows; y++) {
      const offset = ((y0 + y) * width + x0) * 4;
      part.set(cutout.subarray(offset, offset + cols * 4), y * cols * 4);
    }
    const tile = renderGlazeTile({ data: part, width: cols, height: rows, ...position,
      originX: position.originX + x0, originY: position.originY + y0,
      crop: { x: left - x0, y: top - y0, width: w, height: h } }, settings);
    tile.forEach((buffer, i) => {
      for (let y = 0; y < h; y++) actual[i].set(buffer.subarray(y * w * 4, (y + 1) * w * 4), ((top + y) * width + left) * 4);
    });
  }
  assert.deepEqual(actual, reference, method);
}

function mockHost({ failWrite, cancel, failMask, properties, trim } = {}) {
  const observer = { id: 1, name: "Clipping Check", visible: true };
  const hidden = { id: 2, name: "Color Cast Check", visible: false };
  const anchor = { id: 3, name: "Art", visible: true };
  const buffers = [], writes = [], history = [], commands = [], progress = [];
  const resources = new Set();
  function managed(image) {
    resources.add(image);
    image.dispose = () => assert(resources.delete(image));
    return image;
  }
  const execution = {
    hostControl: {
      suspendHistory({ documentID }) { assert.equal(documentID, 20); return 91; },
      resumeHistory(id, commit) { assert.equal(id, 91); history.push(commit); }
    },
    reportProgress({ value }) { progress.push(value); }
  };
  let next = 4, group;
  function move(before, placement) {
    assert.equal(placement, "placeBefore");
    const stack = this === group ? doc.layers : group.layers;
    stack.splice(stack.indexOf(this), 1);
    stack.splice(stack.indexOf(before), 0, this);
  }
  const doc = {
    id: 20, mode: "RGBColor", bitsPerChannel: 16, width: 770, height: 2, layers: [observer, hidden, anchor],
    createLayer({ name }) { return { id: next++, name, move }; },
    createLayerGroup({ name, fromLayers }) {
      group = { id: next++, name, move, layers: [...fromLayers].reverse() };
      doc.layers.unshift(group);
      return group;
    }
  };
  const app = { activeDocument: doc };
  const photoshop = {
    app, core: { executeAsModal: fn => fn(execution) },
    action: { batchPlay(list) {
      commands.push(...list);
      if (list[0]._obj === "get") return list.map(({ _target: [property, target] }) => {
        assert.deepEqual(target, { _ref: "document", _id: doc.id });
        const key = property._property;
        assert(["mode", "depth"].includes(key));
        return { [key]: properties?.[key] };
      });
      return list.map(d => failMask && d._obj === "make" ? { _obj: "error", result: -1 } : {});
    } },
    imaging: {
      getPixels({ sourceBounds, applyAlpha, targetSize, colorSpace, colorProfile, componentSize }) {
        assert.equal(observer.visible, false);
        assert.equal(applyAlpha, false);
        if (group) assert.equal(group.visible, false);
        if (trim && !targetSize) sourceBounds = { ...sourceBounds, left: Math.max(760, sourceBounds.left), right: 767 };
        const w = targetSize ? 1 : sourceBounds.right - sourceBounds.left;
        const h = targetSize ? 1 : sourceBounds.bottom - sourceBounds.top;
        const components = targetSize ? 4 : 3;
        return { level: 0, sourceBounds: targetSize ? { left: 1, top: 0, width: 1, height: 1 } : sourceBounds,
          imageData: managed({ width: w, height: h, colorSpace, colorProfile, componentSize, components,
            getData: () => targetSize ? Uint8Array.of(1, 2, 3, 86) : new Uint8Array(w * h * components).fill(50) }) };
      },
      encodeImageData() { assert.fail("Transparent capture must not be flattened"); },
      createImageDataFromBuffer(buffer, options) {
        assert.equal(options.components, 4);
        assert.equal(buffer.length, options.width * options.height * 4);
        if (trim) assert.equal(options.width, 7);
        else assert([768, 2].includes(options.width));
        return managed({ buffer });
      },
      putPixels({ layerID, targetBounds, replace, imageData }) {
        buffers.push(imageData.buffer);
        assert.equal(replace, false);
        writes.push([layerID, targetBounds.left, targetBounds.top]);
        if (cancel) execution.isCancelled = true;
        if (failWrite) throw Error("write failed");
      }
    }
  };
  function run(overrides, onProgress) {
    return runToolActionByName({ action: "colorGlaze", documentId: 20, width: 770, height: 2, settings: defaults, ...overrides }, { photoshop, app, document: doc }, onProgress);
  }
  return { execution, doc, photoshop, run, buffers, writes, history, resources, commands, progress };
}

{
  const host = mockHost();
  const fractions = [];
  assert.equal((await host.run({ settings: balancedPearl }, v => fractions.push(v))).layerCount, 2);
  assert.deepEqual(fractions, [768 / 770, 1]);
  assert.deepEqual(host.doc.layers[2].layers.map(l => l.id), [5,4]);
  assert.deepEqual(host.writes, [0,768].flatMap(x => [4,5].map(id => [id,x,0])));
}
{
  // A trimmed read can land entirely inside the second tile's halo.
  const host = mockHost({ trim: true });
  const attention = { width: 2, height: 1, gains: [67, 150] };
  await host.run({ attention });
  const read = { data: new Uint8Array(7 * 2 * 3).fill(50), components: 3, width: 7, height: 2,
    fullWidth: 770, fullHeight: 2, originX: 760, attention };
  assert.deepEqual(host.buffers, renderGlazeTile(read, defaults));
  assert.notDeepEqual(host.buffers, renderGlazeTile({ ...read, originX: 0 }, defaults));
  assert.deepEqual(host.writes, [[4, 760, 0], [5, 760, 0], [6, 760, 0]]);
  assert.equal(host.resources.size, 0);
  assert.equal(host.progress.at(-1), 1);
}
for (const manual of [true, false]) {
  const host = mockHost();
  if (!manual) host.doc.bitsPerChannel = 8;
  const output = await host.run({ settings: { ...shimmer, manual } });
  assert.equal(output.layerCount, 3);
  assert.deepEqual(host.doc.layers.map(l => l.id), [1, 2, output.groupId, 3]);
  assert.deepEqual(host.doc.layers.map(l => l.visible), [true, false, true, true]);
  assert.deepEqual(host.doc.layers[2].layers.map(l => l.id), [6,5,4]);
  assert.deepEqual(host.writes, [0,768].flatMap(x => [4,5,6].map(id => [id,x,0])));
  assert.equal(host.progress.at(-1), 1);
  assert.equal(host.resources.size, 0);
  assert.deepEqual(host.history, [true]);
  assert.equal(host.commands.some(d => d.using?._value === "hideAll"), manual);
  assert.equal(host.commands.some(d => d._target?.[0]?._value === "mask"), manual);
  assert.equal(host.commands.some(d => d._obj === "exchange"), manual);
}
for (const failure of ["cancel", "failWrite", "failMask"]) {
  const host = mockHost({ [failure]: true });
  await assert.rejects(host.run({ settings: { ...defaults, manual: true } }), failure === "cancel" ? /取消|cancel/ : failure === "failWrite" ? /write failed/ : /蒙版|mask/);
  assert.deepEqual(host.history, [false]);
  assert.equal(host.resources.size, 0);
}
const stale = mockHost();
for (const override of [{ documentId: 21 }, { width: 771 }, { settings: empty }]) await assert.rejects(stale.run(override));
stale.doc.mode = "CMYK";
await assert.rejects(stale.run(), /RGB/);
assert.deepEqual(stale.history, []);

async function capture(host) {
  globalThis.require = name => name === "photoshop" ? host.photoshop : { storage: {} };
  try {
    return await captureDocumentPreview({ colorGlazePreview: true, ignoreSelection: true, maxDimension: 1280,
      skipUploadAsset: true, preservePreviewAlpha: true, captureFormat: "png", omitDuplicatePayload: true, rawBase64Only: true });
  } finally {
    delete globalThis.require;
  }
}

// One translucent pixel in a cropped composite must keep its offset and alpha in the PNG.
{
  const preview = mockHost();
  preview.doc.width = 3;
  preview.doc.height = 1;
  const asset = await capture(preview);
  assert.equal(asset.originalWidth, 3);
  assert.equal(asset.dataUrl, "");
  const png = Buffer.from(asset.base64, "base64");
  const idat = png.indexOf("IDAT");
  const pixels = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
  assert.deepEqual([...pixels], [0, 0,0,0,0, 1,2,3,86, 0,0,0,0]);
  assert.equal(preview.resources.size, 0);
  assert.equal(preview.doc.layers[0].visible, true);
}

for (const [mode, bitsPerChannel, expected] of [
  ["DocumentMode.RGB", "BitsPerChannelType.EIGHT", "EIGHT"],
  [{ _class: "RGBColor" }, { _value: "sixteen" }, "SIXTEEN"],
  ["RGBMode", 8, "EIGHT"],
  [101, 202, "SIXTEEN"]
]) {
  const host = mockHost();
  host.photoshop.constants = { DocumentMode: { RGB: 101 }, BitsPerChannelType: { SIXTEEN: 202 } };
  Object.assign(host.doc, { mode, bitsPerChannel });
  const asset = await capture(host);
  assert.equal(asset.document.mode, "RGB");
  assert.equal(asset.document.bitsPerChannel, expected);
  const fractions = [];
  assert.equal((await host.run({ settings: balancedPearl }, v => fractions.push(v))).layerCount, 2);
  assert.deepEqual(fractions, [768 / 770, 1]);
  assert(!host.commands.some(cmd => cmd._obj === "get"));
}

// The preview is always sRGB/8. Eligibility depends on the original document.
const properties = { mode: { _enum: "colorSpace", _value: "RGBColor" }, depth: 16 };
const fallback = mockHost({ properties });
fallback.doc.mode = undefined;
Object.defineProperty(fallback.doc, "bitsPerChannel", { get() { throw Error("unavailable"); } });
const recovered = await capture(fallback);
assert.equal(recovered.document.mode, "RGB");
assert.equal(recovered.document.bitsPerChannel, "SIXTEEN");
assert.equal(recovered.document.bitsPerChannelLabel, "16 位");
properties.depth = 32;
await assert.rejects(fallback.run(), /32/);
assert.deepEqual(fallback.history, []);
properties.depth = 8;
assert.equal((await fallback.run()).layerCount, 3);

for (const [mode, bitsPerChannel, message] of [["CMYKColor", 8, /CMYK/], ["RGB", 32, /32/],
  ["RGB", undefined, /无法确认|could not verify/i]]) {
  const host = mockHost();
  Object.assign(host.doc, { mode, bitsPerChannel });
  await assert.rejects(capture(host), message);
  await assert.rejects(host.run(), message);
  assert.deepEqual(host.history, []);
  assert.deepEqual(host.writes, []);
  assert(host.doc.layers[0].visible);
}
// Resolve the second tile first; a failed remote job must be recomputed once in Host.
for (const mode of ["reverse", "fallback", "cancel", "failWrite"]) {
  const host = mockHost({ failWrite: mode === "failWrite" });
  const progress = () => {};
  let first, closed = false;
  progress.channel = {
    size: 2,
    run(input, settings) {
      return new Promise(resolve => {
        if (!first) first = resolve;
        else {
          resolve(renderGlazeTile(input, settings));
          if (mode === "cancel") host.execution.isCancelled = true;
          else setTimeout(() => first(mode === "fallback" ? null : renderGlazeTile(firstInput, settings)), 5);
        }
        firstInput ||= input;
      });
    },
    close() { closed = true; first?.(null); }
  };
  let firstInput;
  const result = host.run({ diagnostics: true }, progress);
  if (mode === "cancel" || mode === "failWrite") {
    await assert.rejects(result, mode === "cancel" ? /取消|cancel/ : /write failed/);
    assert.deepEqual(host.history, [false]);
    if (mode === "cancel") assert.deepEqual(host.writes, []);
  } else {
    const { timings } = await result;
    assert.equal(timings.hostTiles || 0, mode === "fallback" ? 1 : 0);
    assert.deepEqual(host.writes, [0,768].flatMap(x => [4,5,6].map(id => [id,x,0])));
    assert.deepEqual(host.history, [true]);
  }
  assert(closed);
  assert.equal(host.resources.size, 0);
}
// A failed fallback copy must not send pixels owned by Photoshop to an async job.
{
  const host = mockHost();
  const { getPixels } = host.photoshop.imaging;
  host.photoshop.imaging.getPixels = args => {
    const pixels = getPixels(args);
    const data = pixels.imageData.getData();
    data.slice = () => { throw new RangeError("allocation denied"); };
    pixels.imageData.getData = () => data;
    return pixels;
  };
  const progress = () => {};
  progress.channel = {
    size: 2, disabled: false,
    close() { this.disabled = true; },
    run() { assert(this.disabled); return null; }
  };
  const { timings } = await host.run({ diagnostics: true }, progress);
  assert.equal(timings.hostTiles, 2);
  assert.deepEqual(host.history, [true]);
  assert.equal(host.writes.length, 6);
  assert.equal(host.resources.size, 0);
}
console.log("Color glaze tests passed");
