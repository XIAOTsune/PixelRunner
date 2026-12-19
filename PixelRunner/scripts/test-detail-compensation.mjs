import assert from "node:assert/strict";
import { detailCompensation, encodeDetailLayer } from "../src/shared/detail-compensation.js";

const w = 83, h = 61;
const plane = (fn) => Float32Array.from({ length: w * h }, (_, i) => fn(i % w, Math.floor(i / w)));
const valid = new Uint8Array(w * h).fill(1);
const flat = plane(() => 120);
const ref = plane((x, y) => 120 + ((x * 17 + y * 13) % 19) - 9);
const ai = ref.map(v => 120 + (v - 120) * 0.25);
const compute = (orig, generated) => detailCompensation(orig, generated, valid, w, h, 5);
const zero = d => assert.ok(d.every(x => Math.abs(x) < 0.001));
zero(compute(ref, ref));
zero(compute(ref, ref.map(v => v + 12)));
zero(compute(ai, ref));
zero(compute(flat, flat.map(v => v + 12)));
zero(compute(plane(x => x < 40 ? 20 : 200), plane(x => x < 43 ? 20 : 200)));
zero(compute(plane((x, y) => x === 40 && y === 32 ? 40 : 120), flat));
zero(compute(ref, ref.map(v => 120 - (v - 120) / 2)));
const before = ai.slice();
const delta = compute(ref, ai);
assert.deepEqual(before, ai);
const error = d => d.reduce((sum, v, i) => sum + Math.abs(ai[i] + v - ref[i]), 0);
assert.ok(error(delta) < 0.45 * error(new Float32Array(w * h)), "missing fine texture improves");
valid[41 + 22 * w] = 0;
assert.equal(Math.abs(compute(ref, flat)[41 + 22 * w]), 0);
valid.fill(1);
for (const depth of [8, 16]) {
  const max = depth === 8 ? 255 : 32768;
  const data = encodeDetailLayer(delta, w, 0, 0, w, h, depth);
  for (let i = 0; i < delta.length; i++) {
    const simulated = (2 * data[4*i] / max - 1) * 255 * data[4*i+3] / max;
    assert.ok(Math.abs(simulated - delta[i]) < 0.11, "signed delta round trip");
  }
  assert.ok(encodeDetailLayer(compute(ref, ref), w, 0, 0, w, h, depth).every(v => v === 0));
  const crop = (p) => Float32Array.from({ length: 41 * 45 }, (_, i) => p[(Math.floor(i / 41) + 7) * w + i % 41 + 13]);
  const tile = detailCompensation(crop(ref), crop(ai), crop(valid), 41, 45, 5);
  assert.deepEqual(encodeDetailLayer(tile, 41, 10, 10, 21, 25, depth),
    encodeDetailLayer(delta, w, 23, 17, 21, 25, depth), "tile halo matches full-frame output");
}
console.log("Detail compensation fixtures passed.");
