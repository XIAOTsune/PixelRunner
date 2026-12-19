import { openRenderWorker } from "./render-worker.js";

// One application owns the slots; the producer applies backpressure (no hidden queue).
export function tileConcurrency(width, height, device = navigator) {
  const cores = device.hardwareConcurrency || 4, memory = device.deviceMemory;
  if (typeof Worker !== "function" || cores < 4 || memory <= 2 || width * height < 1500000) return 0;
  return Math.min(memory <= 4 ? 2 : 4, Math.floor(cores / 2), Math.ceil(width / 768) * Math.ceil(height / 768));
}

export function createTilePool(script, limit, timeout = 8000) {
  const slots = [];
  let stopped = false;
  function dispose() {
    stopped = true;
    for (const slot of slots) {
      clearTimeout(slot.timer);
      slot.worker.terminate();
      slot.resolve?.(null);
    }
    slots.length = 0;
  }
  function run(job, transfer = []) {
    if (stopped) return Promise.resolve(null);
    return new Promise(resolve => {
      try {
        let slot = slots.find(s => !s.resolve);
        if (!slot) {
          if (slots.length >= limit) return resolve(null);
          const worker = openRenderWorker(script);
          slot = { worker };
          slots.push(slot);
          worker.onerror = worker.onmessageerror = dispose;
          worker.onmessage = ({ data }) => {
            if (stopped || !slot.resolve || data?.id !== slot.id) return;
            if (data.failed) return dispose();
            clearTimeout(slot.timer);
            slot.resolve(data);
            slot.resolve = null;
          };
        }
        slot.resolve = resolve;
        slot.id = job.id;
        slot.timer = setTimeout(dispose, timeout);
        slot.worker.postMessage(job, transfer);
      } catch {
        dispose();
        resolve(null);
      }
    });
  }
  return { run, dispose };
}
