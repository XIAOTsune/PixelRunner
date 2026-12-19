import assert from "node:assert/strict";
import { scene, tiles, baseline } from "./bench-full-render.mjs";
import { BrowserWorker, runTiles, workerScript } from "./render-pool-harness.mjs";
import { createTilePool, tileConcurrency } from "../src/webview/tile-pool.js";
import { glazeChannel, acceptGlazeReply } from "../src/host/glaze-channel.js";
import { buildGlazeAttention, glazeDefaults, glazePadding, renderGlazeTile } from "../src/shared/color-glaze.js";
import { OIL_STYLES, renderOilPainting } from "../src/webview/oil-renderer.js";
import { oilWorkspace } from "../src/webview/oil-kernel.js";
import { checkOilSource, oilHistoryId } from "../src/host/photoshop/oil-source.js";
import { renderTrace } from "../src/shared/render-trace.js";

// Source deliveries need no Git history. Set COMPARE_GIT=1 for release review.
const oldOil = process.env.COMPARE_GIT === "1" ? await baseline("webview/oil-renderer") : null;
const oldGlaze = process.env.COMPARE_GIT === "1" ? await baseline("shared/color-glaze") : null;
const source = scene(137, 209), original = source.data.slice();
let index = 0;
for (const style of Object.keys(OIL_STYLES)) {
  for (const colorMode of ["original", "natural", "style"]) {
    const i = index++;
    const params = { style, colorMode, amount: [100, 39, 100][i % 3], texture: [0, 65, 100, 70][i % 4],
      thickness: i % 2 ? 100 : 35, size: [0, 50, 100][i % 3], detail: i * 7, colorStrength: i % 2 ? 100 : 43 };
    const workspace = await oilWorkspace(source.width * source.height);
    assert(workspace);
    const expected = await renderOilPainting(source, params);
    if (oldOil) assert.deepEqual(expected, await oldOil.renderOilPainting(source, params));
    const result = await renderOilPainting(source, params, null, null, renderTrace(true), workspace);
    assert.deepEqual(result, expected, `${style}/${colorMode}`);
  }
}
assert.deepEqual(source.data, original);
assert.equal(await oilWorkspace(50000001), null);
const wasm = globalThis.WebAssembly;
try {
  globalThis.WebAssembly = { instantiate() { throw Error("blocked"); } };
  assert.equal(await oilWorkspace(100), null);
} finally { globalThis.WebAssembly = wasm; }
const info = { width: 137, height: 209, documentId: 19 };
const doc = { activeHistoryState: { id: 404 } };
const captured = { ...info, historyId: oilHistoryId(doc) };
checkOilSource(captured, 19, doc, info);
assert.throws(() => checkOilSource(captured, 14, doc, info));
assert.throws(() => checkOilSource(captured, 19, doc, { ...info, width: 153 }));
doc.activeHistoryState.id++;
assert.throws(() => checkOilSource(captured, 19, doc, info));
assert.equal(oilHistoryId({ get activeHistoryState() { throw Error(); } }), null);

const device = { hardwareConcurrency: 12, deviceMemory: 8 };
const saved = globalThis.Worker;
try {
  globalThis.Worker = undefined;
  assert.equal(tileConcurrency(4000, 3000, device), 0);
  assert.equal(await createTilePool("", 1).run({ id: 2 }), null);
  globalThis.Worker = BrowserWorker;
  for (const [cores, ram, workers] of [[2,8,0], [8,2,0], [4,8,2], [6,8,3], [8,8,4], [16,4,2]]) {
    assert.equal(tileConcurrency(4000, 3000, { hardwareConcurrency: cores, deviceMemory: ram }), workers);
  }
  assert.equal(tileConcurrency(500, 500, device), 0);
  const script = await workerScript(true);
  const settings = glazeDefaults();
  const image = scene(803, 779);
  const attention = buildGlazeAttention(image);
  function* inputs() {
    yield* tiles(image, glazePadding(image.width, image.height, settings), attention);
    yield { ...scene(12, 18), components: 3, data: new Uint8Array(12 * 18 * 3).fill(93), crop: { x: 2, y: 4, width: 8, height: 9 } };
  }
  const expected = Array.from(inputs()).flatMap(tile => (oldGlaze?.renderGlazeTile || renderGlazeTile)(tile, settings));
  for (const bridge of [true, false]) {
    let n = 0;
    const trace = renderTrace(true);
    await runTiles(script, 3, bridge, inputs(), settings, layer => assert.deepEqual(layer, expected[n++]), trace);
    assert.equal(n, expected.length);
    if (bridge) assert.equal(trace.values.workerTiles, 5);
  }
  // One layer, one shimmer pair and two pairs, including partially transparent RGB.
  for (const variant of ["paint", "light", "both"]) {
    const params = glazeDefaults();
    Object.assign(params.shadow, { enabled: variant !== "light", mode: variant === "paint" ? "paint" : "pearl",
      sparkle: 100, method: "turns", strength: 275 });
    params.light.enabled = variant !== "paint";
    const tile = { ...source, attention, crop: { x: 0, y: 0, width: source.width, height: source.height } };
    const layers = (oldGlaze || { renderGlazeTile }).renderGlazeTile(tile, params);
    const output = [];
    await runTiles(script, 2, true, [tile], params, layer => output.push(layer));
    assert.deepEqual(output, layers, variant);
  }
  const pool = createTilePool("self.onmessage=()=>{}", 1, 40);
  const timed = pool.run({ id: 1 });
  assert.equal(await pool.run({ id: 2 }), null);
  assert.equal(await timed, null);
  assert.equal(await pool.run({ id: 3 }), null);
  const broken = createTilePool('throw Error("blocked")', 1);
  assert.equal(await broken.run({ id: 4 }), null);
  const active = createTilePool(script, 2);
  const stopped = active.run({ id: 5 });
  active.dispose();
  assert.equal(await stopped, null);
  const target = {};
  let sent;
  const channel = glazeChannel(target, "apply", packet => { sent = packet; }, 2, 100);
  const pending = channel.run(inputs().next().value, settings, 3);
  acceptGlazeReply({}, { id: sent.id, failed: true });
  assert(!channel.disabled);
  acceptGlazeReply(target, { id: sent.id, index: 0, chunk: "truncated" });
  assert.equal(await pending, null);
  acceptGlazeReply(target, { id: sent.id, index: 1 });
  assert(channel.disabled);
  const silent = glazeChannel(target, "apply2", () => {}, 2, 5);
  assert.equal(await silent.run(inputs().next().value, settings, 3), null);
  assert(silent.disabled);
} finally { globalThis.Worker = saved; }
console.log("Full render: hardened pool, fallback, history, JS/SIMD parity passed");
