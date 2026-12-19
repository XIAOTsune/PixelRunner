import { renderTrace } from "../shared/render-trace.js";

export function openRenderWorker(script) {
  const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  try {
    return new Worker(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function copyImage(source) {
  // Preserve the original for comparison and main-thread fallback.
  const data = source.data.slice();
  return { input: { width: source.width, height: source.height, data }, transfer: [data.buffer] };
}

// Keep the source and completed passes warm across edits. Reject late
// messages even if a new job has started. Non-image inputs specify a codec.
export function createRenderWorker(script, { prepare = copyImage, length = (source, _params) => source.data.length } = {}) {
  let worker, pending, resident, timeout;
  let sequence = 0, cancelling = false;
  let disabled = typeof Worker !== "function";

  function finish(data) {
    clearTimeout(timeout);
    pending?.resolve(data);
    pending = null;
  }

  function dispose() {
    worker?.terminate();
    worker = resident = null;
    cancelling = false;
    finish(null);
  }

  function unavailable() {
    disabled = true;
    dispose();
  }

  // Some WebViews accept construction but silently refuse Blob scripts.
  function watchdog() {
    clearTimeout(timeout);
    const active = worker, job = pending?.id;
    timeout = setTimeout(() => {
      if (worker === active && pending?.id === job) dispose();
    }, 10000);
  }

  function send() {
    if (!pending || cancelling) return;
    const { id, source, params, preview, trace } = pending;
    try {
      const { input, transfer } = preview && resident === source ? { input: null, transfer: [] } : prepare(source);
      trace?.mark("workerPrepare");
      worker.postMessage({ id, input, params, preview, diagnostics: !!trace }, transfer);
      trace?.mark("workerPost");
      resident = source;
    } catch {
      unavailable();
    }
  }

  function start() {
    worker = openRenderWorker(script);
    const active = worker;
    const onError = event => {
      event.preventDefault();
      if (worker === active) unavailable();
    };
    worker.onerror = onError;
    worker.onmessageerror = onError;
    worker.onmessage = ({ data }) => {
      if (worker !== active) return;
      if (data?.cancelled) {
        cancelling = false;
        send();
        return;
      }
      if (!pending || data?.id !== pending.id) return;
      if (Number.isFinite(data.progress)) {
        watchdog();
        pending.progress?.(data.progress);
      } else if (data.pixels instanceof Uint8ClampedArray && data.pixels.length === length(pending.source, pending.params)) {
        const { preview, trace } = pending;
        if (trace) {
          trace.mark("workerWait");
          trace.values.worker = data.timings;
        }
        finish(data.pixels);
        if (!preview) dispose();
      } else {
        unavailable();
      }
    };
  }

  function cancel() {
    if (!pending) return;
    if (!pending.preview) return dispose();
    // Until the current strip yields, keep only the latest request locally.
    // Otherwise rapid edits queue an expensive first strip for every input.
    if (!cancelling) {
      try {
        cancelling = true;
        worker.postMessage({ cancel: true });
      } catch {
        dispose();
      }
    }
    finish(null);
  }

  function run(source, params, progress, preview = true, trace = null) {
    cancel();
    if (disabled) return null;
    return new Promise(resolve => {
      pending = { resolve, id: ++sequence, source, params, progress, preview, trace };
      try {
        if (!worker) start();
        watchdog();
        send();
      } catch {
        unavailable();
      }
    });
  }

  return { run, dispose, cancel };
}

export function installRenderWorker(render) {
  let source, cache, active;
  const scope = /** @type {{ postMessage(message: object, transfer?: Transferable[]): void }} */ (/** @type {unknown} */ (self));
  self.onmessage = async ({ data: { id, input, params, preview, cancel, diagnostics } }) => {
    active = id;
    if (cancel) return scope.postMessage({ cancelled: true });
    if (input) {
      source = input;
      cache = preview ? {} : null;
    }
    async function checkpoint(progress) {
      scope.postMessage({ id, progress });
      // Let cancellation messages through between preview strips/passes.
      // Full renders don't need to yield to keep the UI responsive.
      if (preview) await new Promise(resolve => setTimeout(resolve, 0));
      if (id !== active) throw new Error("Superseded");
    }
    try {
      const trace = renderTrace(diagnostics);
      const pixels = trace ? await render(source, params, checkpoint, cache, trace) : await render(source, params, checkpoint, cache);
      if (trace) trace.values.total = trace.total();
      if (id === active) scope.postMessage({ id, pixels, timings: trace?.values }, [pixels.buffer]);
    } catch {
      if (id === active) scope.postMessage({ id, failed: true });
    }
  };
}
