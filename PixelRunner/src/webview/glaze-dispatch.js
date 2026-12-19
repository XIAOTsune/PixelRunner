import { createTilePool } from "./tile-pool.js";

// Pure computation only: never enqueue a nested Photoshop command from a modal.
export function glazeDispatch(script, size, callHost) {
  const pool = createTilePool(script, size);
  const incoming = new Map();
  let closed = false;
  async function receive({ id, part, index, count, tile, settings, diagnostics }) {
    if (closed || !size || count > 3 || index < 0 || index >= count) return;
    if (!incoming.has(id)) {
      if (incoming.size >= size) return;
      incoming.set(id, { parts: [], received: 0 });
    }
    const job = incoming.get(id);
    if (job.parts[index] !== undefined) return;
    job.parts[index] = part;
    if (!index) Object.assign(job, { id, tile, settings, diagnostics });
    if (++job.received !== count) return;
    incoming.delete(id);
    const result = await pool.run(job);
    if (closed) return;
    const send = packet => callHost("bridge.glazeReply", [{ id, ...packet }], { timeoutMs: 10000 });
    try {
      if (!result) await send({ failed: true });
      else await Promise.all(result.chunks.map((chunk, index) => send({ index, chunk,
        ...(!index && { kernelMs: result.kernelMs, timings: result.timings }) })));
    } catch {
      // Host retains the original tile and owns the only write path.
      pool.dispose();
    }
  }
  return { receive, dispose() { closed = true; incoming.clear(); pool.dispose(); } };
}
