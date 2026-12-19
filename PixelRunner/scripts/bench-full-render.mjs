// Manual full-resolution comparison. No Photoshop, no preview cache, no downsampling of output.
import { renderTrace } from '../src/shared/render-trace.js';
import { createRenderWorker } from '../src/webview/render-worker.js';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export function baseline(path) {
  const bytes = execFileSync('git', ['show', `0d484dc:PixelRunner/src/${path}.js`],
    { cwd: fileURLToPath(new URL('.', import.meta.url)) });
  return import(`data:text/javascript;base64,${bytes.toString('base64')}`);
}

export function scene(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p += 4) {
      const v = x > width * 0.85 ? 28 : 122 + 72 * Math.sin(x / 123) + 58 * Math.cos(y / 96) + 11 * Math.sin(x * 0.57 + y * 0.28);
      data[p] = v + 17 * Math.sin(y / 15);
      data[p + 1] = v;
      data[p + 2] = v + 24 * Math.cos(x / 21);
      data[p + 3] = x < width / 10 ? x % 256 : 255;
    }
  }
  return { width, height, data };
}

export function* tiles({ data, width: fullWidth, height: fullHeight }, pad, attention) {
  for (let y = 0; y < fullHeight; y += 768) for (let x = 0; x < fullWidth; x += 768) {
    const originX = Math.max(0, x - pad), originY = Math.max(0, y - pad);
    const width = Math.min(fullWidth, x + 768 + pad) - originX;
    const height = Math.min(fullHeight, y + 768 + pad) - originY;
    const pixels = new Uint8Array(width * height * 4);
    for (let i = 0; i < height; i++) {
      const start = ((originY + i) * fullWidth + originX) * 4;
      pixels.set(data.subarray(start, start + width * 4), i * width * 4);
    }
    yield { data: pixels, width, height, fullWidth, fullHeight, originX, originY, attention,
      crop: { x: x - originX, y: y - originY, width: Math.min(768, fullWidth - x), height: Math.min(768, fullHeight - y) } };
  }
}

async function main() {
  const [, , backend = 'current', sizes = '1920x1080,3840x2160,6000x4000', tools = 'glaze,veil', repeats = '3'] = process.argv;
  const glaze = backend === 'base' ? await baseline('shared/color-glaze') : await import('../src/shared/color-glaze.js');
  const oil = backend === 'base' ? await baseline('webview/oil-renderer') : await import('../src/webview/oil-renderer.js');
  const wasm = backend === "wasm" && await import("../src/webview/oil-kernel.js");
  const pool = /^(pool|json)([234])$/.exec(backend);
  const worker = backend === "worker";
  const harness = (pool || worker) && await import('./render-pool-harness.mjs');
  const script = harness && await harness.workerScript(false, worker ? "oil" : "glaze-tile");
  if (harness) globalThis.Worker = harness.BrowserWorker;
  console.log(process.version, os.cpus()[0].model, os.cpus().length, os.platform(), backend);
  for (const size of sizes.split(',')) {
    const [width, height] = size.split('x').map(Number);
    const image = scene(width, height), settings = glaze.glazeDefaults();
    const attention = glaze.buildGlazeAttention(scene(1280, Math.round(1280 * height / width)));
    for (const tool of tools.split(',')) {
      const samples = [];
      for (let run = 0; run <= Number(repeats); run++) {
        const hash = createHash('sha256');
        let ms = 0;
        let stats;
        const trace = renderTrace(process.env.TRACE === "1");
        if (pool && tool === 'glaze') {
          const start = performance.now();
          stats = await harness.runTiles(script, +pool[2], pool[1] === 'json',
            tiles(image, glaze.glazePadding(width, height, settings), attention), settings, layer => hash.update(layer), trace);
          ms = performance.now() - start;
        } else if (tool === 'glaze') {
          for (const tile of tiles(image, glaze.glazePadding(width, height, settings), attention)) {
            const start = performance.now();
            const layers = glaze.renderGlazeTile(tile, settings, null, trace);
            ms += performance.now() - start;
            for (const layer of layers) hash.update(layer);
          }
        } else {
          const start = performance.now();
          const params = { style: tool, colorMode: 'original', amount: 100 };
          if (worker) {
            const pixels = await createRenderWorker(script).run(image, params, null, false, trace);
            ms = performance.now() - start;
            if (!pixels) throw Error("Worker unavailable");
            hash.update(pixels);
          } else {
            const memory = wasm ? await wasm.oilWorkspace(width * height) : null;
            if (wasm && !memory) throw Error("SIMD unavailable");
            const result = await oil.renderOilPainting(image, params, null, null, trace, memory);
            if (memory) result.data = result.data.slice();
            ms = performance.now() - start;
            hash.update(result.data);
          }
        }
        if (trace) console.log(JSON.stringify(trace.values));
        if (run) samples.push(Math.round(ms));
        console.log(size, tool, run, Math.round(ms), hash.digest('hex').slice(0, 16), 'peakMiB', Math.round(process.resourceUsage().maxRSS / 1024), stats || '');
      }
      if (samples.length) console.log('median', size, tool, samples.sort((a,b) => a - b)[samples.length >> 1]);
    }
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
