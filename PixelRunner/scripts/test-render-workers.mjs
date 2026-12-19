import { createPhotoQueue } from "../src/webview/relight-photo.js";
import { renderLights, toLightMap } from "../src/webview/relight-render.js";
import { sceneDefaults } from "../src/webview/relight-scene.js";
import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import { Worker as Thread } from "node:worker_threads";
import { build } from "esbuild";
import { renderWorkers } from "./render-workers.mjs";
import { buildGlazeAttention, compositeGlaze, glazeDefaults, renderGlazeMask, renderGlazeTile } from "../src/shared/color-glaze.js";
import { renderGlazePreview } from "../src/webview/glaze-preview.js";
import { renderOilPainting } from "../src/webview/oil-renderer.js";
import { createModelQueue, loadRelightMeshes } from "../src/webview/relight-preview.js";
import { renderModelFrame } from "../src/webview/relight-model-preview.js";
import meshes from "../src/webview/relight-meshes.json" with { type: "json" };
import { createRenderWorker } from "../src/webview/render-worker.js";

// Exercise the actual embedded scripts on another thread, including transfer
// and release hardening. Adapt only the browser's Worker messaging API.
async function script(name, hardened = false) {
  const { outputFiles } = await build({
    stdin: { contents: `export { default } from "./src/webview/${name}.worker.js";`, resolveDir: process.cwd() },
    bundle: true, write: false, format: "esm", target: "chrome114", plugins: [renderWorkers(hardened)]
  });
  return (await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`)).default;
}
const oilScript = await script("oil", true), glazeScript = await script("glaze");
const rigScript = await script("relight");
assert.ok(!rigScript.includes(meshes.head[0]), "the worker must not bundle another copy of the mesh catalog");
let photoReplies = 0;
let transfers = 0, jobs = 0, meshesSent = 0, modelReplies = 0;
globalThis.Worker = class {
  constructor(url) {
    this.thread = new Thread(`
      const { parentPort, workerData } = require("node:worker_threads");
      globalThis.self = { postMessage: (data, transfer) => parentPort.postMessage(data, transfer) };
      workerData.text().then(code => {
        new Function(code)();
        parentPort.on("message", data => self.onmessage({ data }));
      });`, { eval: true, workerData: resolveObjectURL(url) });
    this.thread.on("message", data => {
      if (this.photo && data.pixels) photoReplies++;
      if (this.model && data.pixels) modelReplies++;
      this.onmessage({ data });
    });
  }
  postMessage(data, transfer) {
    if (Array.isArray(data.input)) {
      this.model = true;
      meshesSent++;
    } else if (data.input) transfers++;
    if (data.input?.normals) {
      this.photo = true;
      assert.deepEqual(transfer, [data.input.base.buffer, data.input.normals.buffer, data.input.depth.buffer]);
    }
    if (data.id) jobs++;
    this.thread.postMessage(data, transfer);
    if (data.input?.data) assert.equal(data.input.data.byteLength, 0);
  }
  terminate() { void this.thread.terminate(); }
};
const width = 87, height = 459;
const data = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => (i * 31 + (i >> 6)) % 256);
const source = { width, height, data }, untouched = data.slice();
const settings = glazeDefaults(), attention = buildGlazeAttention(source);
const params = { settings, attention };
const glaze = createRenderWorker(glazeScript), oil = createRenderWorker(oilScript);
const noop = () => {};
try {
  const fallbackCache = {};
  async function checkGlaze() {
    const expected = compositeGlaze(data, renderGlazeTile({ ...source, attention }, settings));
    assert.deepEqual(await glaze.run(source, params, noop), expected);
    assert.deepEqual(await renderGlazePreview(source, params, noop, fallbackCache, 48), expected);
  }
  await checkGlaze();
  const { shadow, light } = fallbackCache.strips[0];
  settings.whiteGuard = 60;
  Object.assign(settings.light, { threshold: 47, strength: 170, sparkle: 30 });
  await checkGlaze();
  assert.equal(fallbackCache.strips[0].light, light);
  settings.light.colors[0] = "#552233";
  await checkGlaze();
  assert.notEqual(fallbackCache.strips[0].light, light);
  assert.equal(fallbackCache.strips[0].shadow, shadow);
  settings.shadow.size = 100;
  await checkGlaze();
  assert.notEqual(fallbackCache.strips[0].shadow, shadow);
  assert.deepEqual(await glaze.run(source, { ...params, mask: "light" }, noop), renderGlazeMask(source, settings, "light"));
  const beforeDrag = jobs;
  const drag = Array.from({ length: 10 }, () => glaze.run(source, params, noop));
  assert.deepEqual(await Promise.all(drag.slice(0, -1)), Array(9).fill(null));
  assert.deepEqual(await drag.at(-1), compositeGlaze(data, renderGlazeTile({ ...source, attention }, settings)));
  assert.equal(jobs - beforeDrag, 2, "only first and last rapid input reach the worker");
  const stale = glaze.run(source, params, () => glaze.cancel());
  assert.equal(await stale, null);
  settings.shadow.method = "turns";
  await checkGlaze();
  assert.equal(transfers, 1, "parameter changes and cancellation reuse the worker source");

  const oilCache = {};
  const options = { style: "veil", thickness: 50, colorMode: "original" };
  await renderOilPainting(source, options, noop, oilCache);
  const paint = oilCache.paint;
  for (const delta of [{}, { amount: 39 }, { amount: 0 }, { texture: 22 }, { style: "gold" }]) {
    const current = { ...options, ...delta };
    const expected = (await renderOilPainting(source, current)).data;
    assert.deepEqual(await oil.run(source, current, noop), expected);
    assert.deepEqual((await renderOilPainting(source, current, noop, oilCache)).data, expected);
    assert.equal(oilCache.paint === paint, !delta.texture && !delta.style);
  }
  const replacement = { width, height, data: data.slice().reverse() };
  assert.deepEqual(await oil.run(replacement, options, noop, false), (await renderOilPainting(replacement, options)).data);
  assert.equal(transfers, 3);
  assert.deepEqual(data, untouched);
} finally {
  glaze.dispose();
  oil.dispose();
}

// A model job has no image source: only the chosen geometry crosses once.
// Compare the reused depth, floor and shadow buffers to a cold render.
function pose(i) {
  const a = i * 0.17;
  return { yaw: a, pitch: i * 0.061, size: 96, env: [0.23, 0.32, 0.12], lamps: [{
    light: { type: ["directional", "spot", "point"][i % 3], power: 75, soft: 36, texture: "leaves" },
    dir: [Math.sin(a), 0, Math.cos(a)], len: 1.2, rgb: [1, 0.8, 0.7]
  }] };
}
let meshScript;
globalThis.document = {
  createElement: () => ({ remove() {} }),
  head: { appendChild(script) { meshScript = script; } }
};
const firstLoad = loadRelightMeshes();
assert.equal(firstLoad, loadRelightMeshes());
assert.equal(meshScript.src, "dist/relight-meshes.js");
meshScript.onerror();
await assert.rejects(firstLoad, /catalog unavailable/);
const retry = loadRelightMeshes();
globalThis.PixelRunnerRelightMeshes = meshes;
meshScript.onload();
assert.equal(await retry, meshes);
delete globalThis.document;
const frames = [];
let received;
const rig = createModelQueue(rigScript, (id, size, pixels) => {
  frames.push({ id, size, pixels });
  received();
});
function request(id, params, count = 1) {
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Missing ${id} preview`)), 5000);
    received = () => {
      if (!--count) {
        clearTimeout(timer);
        resolve();
      }
    };
  });
  rig.request(id, params);
  return done;
}
function checkFrame(id, params) {
  const pixels = renderModelFrame(meshes[id], params, null, {});
  assert.deepEqual(frames.at(-1), { id, size: params.size, pixels });
}
try {
  const start = jobs;
  const drag = request("head", pose(0), 2);
  for (let i = 1; i <= 12; i++) rig.request("head", pose(i));
  await drag;
  assert.equal(jobs - start, 2);
  assert.equal(meshesSent, 1);
  checkFrame("head", pose(12));
  for (const id of Object.keys(meshes)) {
    for (const params of [pose(1), pose(2), { ...pose(3), size: 132, lamps: [] }]) {
      await request(id, params);
      checkFrame(id, params);
    }
  }
  assert.equal(modelReplies, frames.length, "model must run in the worker, not silently fall back");
  const previous = frames.length;
  const swap = request("sphere", pose(4));
  rig.request("cube", pose(5));
  await swap;
  checkFrame("cube", pose(5));
  assert.equal(frames.length, previous + 1, "do not present a superseded mesh");
  rig.request("head", pose(6));
  rig.dispose();
  await request("body", pose(7));
  checkFrame("body", pose(7));
  assert.equal(frames.length, previous + 2, "disposed rig must not publish a late frame");
} finally {
  rig.dispose();
}

// A worker that fails after the source transfer must leave the original
// usable by the main-thread renderer and stop retrying on every slider edit.
const failed = createRenderWorker("self.onmessage = ({ data }) => self.postMessage({ id: data.id, failed: true });");
assert.equal(await failed.run(source, params, noop), null);
assert.equal(await failed.run(source, params, noop), null);
assert.equal(transfers, 4);
assert.deepEqual(data, untouched);
const space = createRenderWorker(await script("space-warp", true));
const field = { width: 1, height: 1, data: new Float32Array([1, 0, 0, 1]) };
const moved = await space.run(source, { effect: "heat", field }, noop, false);
assert.deepEqual(moved.slice(0, 3), data.slice(4, 7));
assert.equal(moved[3], data[3]);
assert.deepEqual(data, untouched);
const photoScript = await script("relight-photo", true);
const surface = {
  w: width, h: height, sx: width / height, sy: 1, base: data,
  normals: Float32Array.from({ length: width * height * 3 }, (_, i) => i % 3 === 2 ? 0.9 : 0.2),
  depth: Float32Array.from({ length: width * height }, (_, i) => (i % 50) / 100)
};
function lighting(ambient, map = false) {
  return { ambient, map, lights: [{ type: "spot", x: 0.4, y: 0.6, height: 95, color: "#55aa44", power: 77, soft: 42 }],
    scene: { ...sceneDefaults, fog: true, cloud: true, dispersion: true, weather: true } };
}
function expectedPhoto({ lights, scene, ambient, map }) {
  const frame = { data: new Uint8ClampedArray(untouched.length) };
  renderLights({ ...surface, base: untouched }, lights, ambient, frame, scene);
  if (map) toLightMap(frame, untouched);
  return frame.data;
}
const photos = [];
const photo = createPhotoQueue(photoScript, (input, map, pixels) => {
  assert.equal(input, surface);
  photos.push({ map, pixels });
  received();
});
function preview(params, count = 1) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Missing photo frame")), 5000);
    received = () => {
      if (!--count) { clearTimeout(timer); resolve(); }
    };
    photo.request(surface, params);
  });
}
try {
  const sent = transfers;
  const drag = preview(lighting(20), 2);
  for (let i = 21; i <= 40; i++) photo.request(surface, lighting(i));
  await drag;
  assert.deepEqual(photos[1], { map: false, pixels: expectedPhoto(lighting(40)) });
  const swap = preview(lighting(50));
  photo.request(surface, lighting(60, true));
  await swap;
  assert.equal(photos.length, 3);
  assert.deepEqual(photos[2], { map: true, pixels: expectedPhoto(lighting(60, true)) });
  assert.equal(photoReplies, 4, "worker handled both drag endpoints and view change");
  assert.equal(transfers - sent, 1, "resident surface was not resent");
  photo.request(surface, lighting(70));
  photo.dispose();
  await preview(lighting(80));
  assert.equal(photos.length, 4);
  assert.deepEqual(photos.at(-1).pixels, expectedPhoto(lighting(80)));
  assert.deepEqual(data, untouched);
} finally {
  photo.dispose();
}
globalThis.Worker = class { constructor() { throw new Error("Blob workers unavailable"); } };
const cpu = await new Promise(resolve => {
  const local = createPhotoQueue(photoScript, (_, map, pixels) => resolve(pixels));
  local.request(surface, lighting(60, true));
});
assert.deepEqual(cpu, expectedPhoto(lighting(60, true)));
assert.equal(await createRenderWorker(oilScript).run(source, {}, noop), null);
await new Promise(resolve => {
  const local = createModelQueue(rigScript, (id, size, pixels) => {
    local.dispose();
    resolve(pixels);
  });
  local.request("sphere", pose(8));
}).then(pixels => assert.deepEqual(pixels, renderModelFrame(meshes.sphere, pose(8), null, {})));
delete globalThis.PixelRunnerRelightMeshes;
delete globalThis.Worker;
assert.equal(await createRenderWorker(glazeScript).run(source, params, noop), null);
console.log("Render workers passed: transfers, cancellation, cache invalidation, fallback and pixel parity");
