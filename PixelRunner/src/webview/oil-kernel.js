import encoded from "./oil-kernel.generated.js";
import { base64ToUint8Array } from "../shared/binary-base64.js";

// Private per render, no shared memory, fetch, threads or persistent canvas.
export async function oilWorkspace(count) {
  if (typeof WebAssembly === "undefined" || count > 50000000) return null;
  try {
    const { instance } = await WebAssembly.instantiate(base64ToUint8Array(encoded));
    const kernel = instance.exports;
    const base = kernel.__heap_base.value;
    const rgba = base + (512 + 128) * 4;
    const pages = Math.ceil((rgba + count * 5 - kernel.memory.buffer.byteLength) / 65536);
    if (pages > 0) kernel.memory.grow(pages);
    const { buffer } = kernel.memory;
    return {
      kernel, hairs: new Float32Array(buffer, base, 512), pigment: new Float32Array(buffer, base + 2048, 128),
      pixels: new Uint8ClampedArray(buffer, rgba, count * 4), relief: new Uint8ClampedArray(buffer, rgba + count * 4, count)
    };
  } catch {
    // Includes unsupported SIMD, CSP and allocation failure. No stroke has run yet.
    return null;
  }
}
