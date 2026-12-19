import { glazeLayers, renderGlazeTile } from "../shared/color-glaze.js";
import { arrayBufferToBase64, base64ToUint8Array } from "../shared/binary-base64.js";
import { RENDER_CHUNK_BYTES } from "../shared/render-transfer.js";
import { renderClock, renderTrace } from "../shared/render-trace.js";

self.onmessage = ({ data: { id, tile, settings, parts, diagnostics } }) => {
  try {
    const trace = renderTrace(diagnostics);
    if (parts) tile.data = base64ToUint8Array(parts.join(""));
    trace?.mark("inputDecode");
    const start = renderClock();
    const layers = renderGlazeTile(tile, settings, null, trace);
    const kernelMs = renderClock() - start;
    if (!parts) {
      self.postMessage({ id, layers, kernelMs }, layers.map(layer => layer.buffer));
      return;
    }
    const chunks = [];
    const specs = glazeLayers(settings);
    for (let n = 0; n < layers.length; n++) {
      let layer = layers[n];
      if (specs[n].sparkle) {
        // Shimmer RGB is white exactly where the preceding tone has alpha.
        const alpha = new Uint8Array(layer.length / 4);
        for (let k = 0; k < alpha.length; k++) alpha[k] = layer[k * 4 + 3];
        layer = alpha;
      }
      for (let i = 0; i < layer.length; i += RENDER_CHUNK_BYTES) {
        chunks.push(arrayBufferToBase64(layer.subarray(i, i + RENDER_CHUNK_BYTES)));
      }
    }
    trace?.mark("outputEncode");
    self.postMessage({ id, chunks, kernelMs, timings: trace?.values });
  } catch {
    self.postMessage({ id, failed: true });
  }
};
