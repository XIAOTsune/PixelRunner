import { createHash } from "node:crypto";
import meshes from "../src/webview/relight-meshes.json" with { type: "json" };
import { renderModelFrame } from "../src/webview/relight-model-preview.js";

// Model CPU only. A fresh cache includes decoding the selected mesh but not
// WebView startup, Worker messaging, compositing or the marker overlay.
function pose(i, size, rotate) {
  const lamps = [
    [-38, 32, 100, [1, .76, .55]], [50, 10, 43, [.68, .8, 1]], [152, 24, 80, [1, .95, .86]]
  ].map(([azimuth, elevation, power, rgb], index) => {
    const a = (azimuth + (!index && !rotate ? i : 0)) * Math.PI / 180;
    const e = elevation * Math.PI / 180;
    const dir = [Math.sin(a) * Math.cos(e), -Math.sin(e), Math.cos(a) * Math.cos(e)];
    return { light: { power, type: "directional", soft: 24, texture: "none" }, dir, len: 1, rgb };
  });
  return { yaw: -.18 + (rotate ? i * .012 : 0), pitch: .11, size, lamps, env: [.28, .28, .28] };
}

for (const scenario of ["cold", "move", "rotate", "full"]) {
  const times = [], cache = {};
  const size = scenario === "full" ? 416 : 264;
  let pixels;
  for (let i = 0; i < 40; i++) {
    const params = pose(i, size, scenario === "rotate");
    const start = performance.now();
    pixels = renderModelFrame(meshes.head, params, null, scenario === "cold" ? {} : cache);
    if (i >= 5) times.push(performance.now() - start);
  }
  const hash = createHash("sha256").update(pixels).digest("hex").slice(0, 16);
  const median = times.sort((a, b) => a - b)[17].toFixed(2);
  console.log(`Head ${scenario} ${size}x${size}: ${median} ms median, SHA256 prefix ${hash}`);
}
