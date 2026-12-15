import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { compositeGlaze, glazeDefaults, glazeLayers, normalizeGlaze, renderGlazeMask, renderGlazeTile, textures } from "../src/shared/color-glaze.js";
import { runToolActionByName } from "../src/host/photoshop/tool-actions.js";
import { captureDocumentPreview } from "../src/host/photoshop/service.js";

const defaults = glazeDefaults();
assert.equal(defaults.manual, false);
assert.deepEqual(defaults.light, {
  enabled: true, mode: "pearl", preset: "pearl", texture: "soft",
  colors: ["#fb9fc7", "#90dadd", "#ffe099", "#c3a2f5"],
  threshold: 58, strength: 56, richness: 70, size: 72, softness: 72, protect: 100, sparkle: 16
});
assert.deepEqual(defaults.shadow, { ...defaults.light, threshold: 42 });
assert.equal(defaults.skinGuard, 80);
assert.equal(defaults.whiteGuard, 85);
assert.notEqual(defaults.shadow, defaults.light);
assert.notEqual(defaults.shadow.colors, defaults.light.colors);
assert.notEqual(defaults.light.colors, glazeDefaults().light.colors);
assert.deepEqual(glazeLayers(defaults), [{ key: "shadow", sparkle: false }, { key: "light", sparkle: false }]);
const shimmer = normalizeGlaze({ light: { protect: 88 } });
const colors = ["#abcdef", "#123456"];
const safe = normalizeGlaze({ manual: "false", shadow: { mode: "unknown", colors, size: -1, strength: 300 },
  light: { texture: "bad", colors: ["#abcdef", "oops"], softness: NaN } });
assert.equal(safe.manual, false);
assert.deepEqual(safe.light, defaults.light);
assert.deepEqual(safe.shadow, { ...defaults.shadow, colors, preset: "custom", strength: 100, size: 0 });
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

// Use an unprotected neutral ramp to isolate the threshold, independent of texture.
const ramp = { width: 256, height: 1, components: 3, data: Uint8Array.from({ length: 768 }, (_, i) => Math.floor(i / 3)) };
const ranges = (shadow, light) => normalizeGlaze({ shadow: { threshold: shadow }, light: { threshold: light }, whiteGuard: 0 });
const samples = (settings, key) => renderGlazeMask(ramp, settings, key).filter((_, i) => i % 4 === 0);
const gap = ranges(25, 75), balanced = ranges(50, 50);
const noRange = ranges(-5, 120);
assert.deepEqual(glazeLayers(noRange), []);
assert.deepEqual(renderGlazeTile(ramp, noRange), []);
assert.equal(normalizeGlaze({ light: { threshold: NaN } }).light.threshold, 58);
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
assert.deepEqual([...renderGlazeMask(swatches, guards, "light").filter((_, i) => i % 4 === 0)], [0,0,128,0]);
assert.deepEqual([...renderGlazeMask(swatches, unguarded, "light").filter((_, i) => i % 4 === 0)], [255,255,128,0]);
const [guarded] = renderGlazeTile(swatches, guards), [bare] = renderGlazeTile(swatches, unguarded);
assert(guarded[3] === 0 && guarded[7] === 0 && bare[3] > 0 && bare[7] > 0);
assert.equal(guarded[11], bare[11]);

const width = 79, height = 63;
const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : (i * 71 + (i >> 5)) % 256);
const source = { width, height, data };
const original = data.slice();
const full = renderGlazeTile(source, shimmer);
assert.deepEqual(full, renderGlazeTile(source, shimmer));
assert.notDeepEqual(full[0], renderGlazeTile(source, { ...shimmer, seed: defaults.seed + 1 })[0]);
assert(full[2].some((v, i) => i % 4 === 3 && v > 0));
assert.equal(glazeLayers(normalizeGlaze({ light: { protect: 88, sparkle: 0 } })).length, 2);
const protectedSettings = normalizeGlaze({ shadow: { strength: 100 }, light: { strength: 100, protect: 100 } });
const protectedLayers = renderGlazeTile(source, protectedSettings);
assert.equal(protectedLayers.length, 2);
const result = compositeGlaze(data, protectedLayers);
const luma = (a, i) => a[i] * 0.299 + a[i + 1] * 0.587 + a[i + 2] * 0.114;
for (let i = 0; i < data.length; i += 4) assert(Math.abs(luma(data, i) - luma(result, i)) <= 1.5);
assert.deepEqual(data, original);

// Every texture must agree at both horizontal and vertical seams, including shimmer.
for (const texture of textures) {
  const settings = normalizeGlaze({ shadow: { texture, mode: "pearl", protect: 70, threshold: 62 }, light: { texture, mode: "paint", threshold: 35 } });
  const reference = renderGlazeTile(source, settings);
  const actual = reference.map(buffer => new Uint8Array(buffer.length));
  for (const left of [0, 32]) for (const top of [0, 28]) {
    const w = left ? width - left : 32, h = top ? height - top : 28;
    const part = new Uint8Array(w * h * 4);
    const offset = y => ((top + y) * width + left) * 4;
    for (let y = 0; y < h; y++) part.set(data.subarray(offset(y), offset(y) + w * 4), y * w * 4);
    const tile = renderGlazeTile({ data: part, width: w, height: h, left, top, fullWidth: width, fullHeight: height }, settings);
    tile.forEach((buffer, i) => {
      for (let y = 0; y < h; y++) actual[i].set(buffer.subarray(y * w * 4, (y + 1) * w * 4), offset(y));
    });
  }
  assert.deepEqual(actual, reference, texture);
}
// Corresponding pixel centers at 3x resolution have the same coordinates in the pattern.
const scaled = renderGlazeTile({ width: 1, height: 1, left: 1, top: 1, fullWidth: 9, fullHeight: 3, data: row.data.slice(0, 4) }, defaults);
assert.deepEqual(scaled[0], dark.slice(0, 4));

function mockHost({ failWrite, cancel, failMask, properties } = {}) {
  const observer = { id: 1, name: "Clipping Check", visible: true };
  const hidden = { id: 2, name: "Color Cast Check", visible: false };
  const anchor = { id: 3, name: "Art", visible: true };
  const writes = [], history = [], commands = [], progress = [];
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
        const w = targetSize ? 1 : sourceBounds.right - sourceBounds.left;
        const h = targetSize ? 1 : sourceBounds.bottom - sourceBounds.top;
        const components = targetSize ? 4 : 3;
        return { level: 0, sourceBounds: targetSize ? { left: 1, top: 0, width: 1, height: 1 } : sourceBounds,
          imageData: managed({ width: w, height: h, colorSpace, colorProfile, componentSize, components,
            getData: () => targetSize ? Uint8Array.of(1, 2, 3, 86) : new Uint8Array(w * h * components).fill(128) }) };
      },
      encodeImageData() { assert.fail("Transparent capture must not be flattened"); },
      createImageDataFromBuffer(buffer, options) {
        assert.equal(options.components, 4);
        assert.equal(buffer.length, options.width * options.height * 4);
        return managed({ buffer });
      },
      putPixels({ layerID, targetBounds, replace }) {
        assert.equal(replace, false);
        writes.push([layerID, targetBounds.left, targetBounds.top]);
        if (cancel) execution.isCancelled = true;
        if (failWrite) throw Error("write failed");
      }
    }
  };
  function run(overrides) {
    return runToolActionByName({ action: "colorGlaze", documentId: 20, width: 770, height: 2, settings: defaults, ...overrides }, { photoshop, app, document: doc });
  }
  return { doc, photoshop, run, writes, history, resources, commands, progress };
}

{
  const host = mockHost();
  assert.equal((await host.run()).layerCount, 2);
  assert.deepEqual(host.doc.layers[2].layers.map(l => l.id), [5,4]);
  assert.deepEqual(host.writes, [0,768].flatMap(x => [4,5].map(id => [id,x,0])));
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
  assert.equal((await host.run()).layerCount, 2);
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
assert.equal((await fallback.run()).layerCount, 2);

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
console.log("Color glaze tests passed");
