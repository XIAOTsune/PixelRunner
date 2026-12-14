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
await assert.rejects(renderOilPainting({ width: 3, height: 5, data }), /RGBA/);
const single = { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 15, 0]) };
assert.deepEqual(await renderOilPainting(single), single);
const app = await readFile(new URL("../app.html", import.meta.url), "utf8");
assert.match(app, /data-license-feature="oilPainting"/);
assert.match(app, /data-license-status-for="oilPainting"/);
for (const id of Object.keys(OIL_STYLES)) assert.ok(app.includes(`data-oil-style="${id}"`));
console.log("Oil painting tests passed.");
