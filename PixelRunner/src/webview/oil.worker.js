import { installRenderWorker } from "./render-worker.js";
import { renderOilPainting } from "./oil-renderer.js";
import { oilWorkspace } from "./oil-kernel.js";

installRenderWorker(async (source, params, progress, cache, trace) => {
  const count = source.width * source.height;
  const workspace = !cache && count >= 2000000 && params.amount !== 0 ? await oilWorkspace(count) : null;
  if (trace) {
    trace.values.backend = workspace ? "wasm-simd" : "js";
    trace.mark("workspace");
  }
  const { data } = await renderOilPainting(source, params, progress, cache, trace, workspace);
  // WebAssembly.Memory itself cannot be detached for postMessage.
  const output = workspace ? data.slice() : data;
  trace?.mark("export");
  return output;
});
