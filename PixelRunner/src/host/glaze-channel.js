import { glazeLayers } from "../shared/color-glaze.js";
import { arrayBufferToBase64, base64ToUint8Array } from "../shared/binary-base64.js";
import { RENDER_CHUNK_BYTES as stride } from "../shared/render-transfer.js";
import { renderClock } from "../shared/render-trace.js";

// Responses never enter the Photoshop queue. Match both panel and one-shot job,
// not a layer/document ID supplied by the renderer. Late messages are harmless.
const pending = new Map();
let sequence = 0;
export function acceptGlazeReply(target, packet) {
  const entry = pending.get(packet?.id);
  if (entry && entry.target === target) entry.receive(packet);
}

export function glazeChannel(target, requestId, send, size, timeout = 10000) {
  const jobs = new Set();
  let disabled = false;
  function close() {
    disabled = true;
    for (const id of jobs) pending.get(id).finish(null);
  }
  function run({ data, ...tile }, settings, layerCount, trace) {
    if (disabled || jobs.size >= size) return null;
    const start = renderClock();
    const id = `${requestId}:${++sequence}`;
    const bytes = tile.crop.width * tile.crop.height * 4;
    const specs = glazeLayers(settings);
    const layout = [];
    if (specs.length !== layerCount) return null;
    for (let layer = 0; layer < layerCount; layer++) {
      const length = specs[layer].sparkle ? bytes / 4 : bytes;
      for (let offset = 0; offset < length; offset += stride) layout.push({ layer, offset, length });
    }
    const buffers = [], seen = new Set();
    let kernelMs;
    return new Promise(resolve => {
      const timer = setTimeout(close, timeout);
      function finish(result) {
        clearTimeout(timer);
        pending.delete(id);
        jobs.delete(id);
        resolve(result);
      }
      function receive({ index, chunk, kernelMs: ms, timings }) {
        try {
          if (!Number.isInteger(index) || index < 0 || index >= layout.length || seen.has(index)) return close();
          const { layer, offset, length } = layout[index];
          const expected = Math.min(stride, length - offset);
          if (typeof chunk !== "string" || chunk.length !== 4 * Math.ceil(expected / 3)) return close();
          const before = renderClock();
          const decoded = base64ToUint8Array(chunk);
          if (decoded.length !== expected) return close();
          if (length <= stride) buffers[layer] = decoded;
          else {
            if (!buffers[layer]) buffers[layer] = new Uint8Array(bytes);
            buffers[layer].set(decoded, offset);
          }
          seen.add(index);
          if (!index) {
            kernelMs = ms;
            if (trace) for (const [key, value] of Object.entries(timings || {})) {
              if (Number.isFinite(value)) trace.add(`worker.${key}`, value);
            }
          }
          if (seen.size === layout.length) {
            for (let i = 1; i < layerCount; i++) {
              if (!specs[i].sparkle) continue;
              const tone = buffers[i - 1], alpha = buffers[i];
              const rgba = buffers[i] = new Uint8Array(bytes);
              for (let k = 0, p = 0; k < alpha.length; k++, p += 4) {
                if (tone[p + 3]) rgba[p] = rgba[p + 1] = rgba[p + 2] = 255;
                rgba[p + 3] = alpha[k];
              }
            }
            const wall = renderClock() - start;
            trace?.add("workerRoundTrip", wall);
            trace?.add("workerTiles", 1);
            finish(buffers);
            // Stop dispatching if overhead on a substantial tile consumes even
            // the ideal parallel saving. Already posted tiles may still finish.
            if (bytes >= 1024 * 1024 && wall > Math.max(500, size * kernelMs)) disabled = true;
          }
          trace?.add("hostDecode", renderClock() - before);
        } catch { close(); }
      }
      pending.set(id, { target, finish, receive });
      jobs.add(id);
      try {
        const count = Math.ceil(data.length / stride);
        for (let index = 0; index < count; index++) {
          const part = arrayBufferToBase64(data.subarray(index * stride, (index + 1) * stride));
          send({ id, index, count, part, ...(!index && { tile, settings, diagnostics: !!trace }) });
        }
        trace?.add("encodeAndSend", renderClock() - start);
      } catch { close(); }
    });
  }
  return { size, run, close, get disabled() { return disabled; } };
}
