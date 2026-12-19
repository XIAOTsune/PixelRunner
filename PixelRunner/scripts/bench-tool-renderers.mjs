// Manual CPU benchmark, not a CI timing gate. Excludes WebView scheduling,
// Worker startup, capture, bridge transfers and Photoshop layer writes.
import { createHash } from "node:crypto";
import { buildGlazeAttention, glazeDefaults, renderGlazeTile } from "../src/shared/color-glaze.js";
import { renderGlazePreview } from "../src/webview/glaze-preview.js";
import { renderOilPainting } from "../src/webview/oil-renderer.js";

function scene(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const lum = 126 + 55 * Math.sin(x / 128) + 54 * Math.cos(y / 111) + 12 * Math.sin(x * 0.54 + y * 0.29);
      data[i] = lum + 15 * Math.sin(y / 15);
      data[i + 1] = lum;
      data[i + 2] = lum + 24 * Math.cos(x / 21);
      data[i + 3] = x < width / 10 ? x % 256 : 255;
    }
  }
  return { width, height, data };
}

async function measure(label, render) {
  const samples = [];
  let result;
  for (let i = 0; i <= 3; i++) {
    const start = performance.now();
    result = await render(i);
    if (i) samples.push(Math.round(performance.now() - start));
  }
  const hash = createHash("sha256").update(result).digest("hex").slice(0, 16);
  console.log(`${label}: ${samples.sort((a, b) => a - b)[1]} ms median, SHA256 prefix ${hash}`);
}

const glaze = scene(1280, 854), settings = glazeDefaults(), attention = buildGlazeAttention(glaze);
const tile = { ...scene(880, 880), fullWidth: 3840, fullHeight: 2560, originX: 500, originY: 500,
  attention, crop: { x: 56, y: 56, width: 768, height: 768 } };
const preview = cache => renderGlazePreview(glaze, { settings, attention }, () => {}, cache);
await measure("Glaze host tile 768x768", () => Buffer.concat(renderGlazeTile(tile, settings)));
await measure("Glaze preview 1280x854", () => preview({}));
const glazeCache = {};
await measure("Glaze change strength", i => {
  settings.light.strength = 100 + i * 15;
  return preview(glazeCache);
});

const oil = scene(1152, 768);
const paint = async (style, amount, cache) =>
  (await renderOilPainting(oil, { style, colorMode: "original", amount }, null, cache)).data;
for (const style of ["veil", "gold"]) {
  await measure(`Oil ${style} 1152x768`, () => paint(style, 100, {}));
}
const oilCache = {};
await measure("Oil veil change amount", i => paint("veil", 100 - i * 10, oilCache));
