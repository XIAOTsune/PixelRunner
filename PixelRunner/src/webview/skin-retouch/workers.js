export function createSkinRetouchWorkers() {
  const clients = new Map();
  let unavailable = typeof Worker !== "function";

  function getClient(index) {
    if (unavailable) throw new Error("Skin retouch workers are unavailable");
    if (clients.has(index)) return clients.get(index);
    const worker = new Worker(new URL("dist/skin-retouch.worker.js", document.baseURI));
    const client = { worker, request: 0, source: null, pending: null };
    clients.set(index, client);
    worker.onmessage = ({ data }) => {
      if (data.id !== client.pending?.id) return;
      const { resolve, reject, timer } = client.pending;
      client.pending = null;
      clearTimeout(timer);
      if (data.error) reject(new Error(data.error));
      else resolve(data.result);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      close(index, new Error(event.message || "Skin retouch worker could not start"));
    };
    worker.onmessageerror = () => close(index, new Error("Skin retouch worker result could not be read"));
    return client;
  }

  function close(index, error = new Error("Skin retouch worker closed")) {
    const client = clients.get(index);
    if (!client) return;
    clients.delete(index);
    client.worker.terminate();
    if (client.pending) {
      clearTimeout(client.pending.timer);
      client.pending.reject(error);
    }
  }

  function dispatch(index, kind, source, params, options) {
    const client = getClient(index);
    const id = ++client.request;
    const changed = kind === "tile" || client.source !== source;
    const packet = {
      id, kind, params,
      source: changed ? { width: source.width, height: source.height, data: source.data } : null,
      options: { ...options, selectionMask: changed ? options.selectionMask : null }
    };
    const transfer = kind === "tile" ? [source.data.buffer] : [];
    if (kind === "tile" && options.paintMask) transfer.push(options.paintMask.buffer);
    if (kind === "tile" && options.selectionMask) transfer.push(options.selectionMask.buffer);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close(index, new Error("Skin retouch worker timed out")), 30000);
      client.pending = { id, resolve, reject, timer };
      try {
        client.worker.postMessage(packet, transfer);
        if (kind === "preview") client.source = source;
      } catch (error) {
        close(index, error);
      }
    });
  }

  return {
    get available() { return !unavailable; },
    preview: (source, params, options) => dispatch(-1, "preview", source, params, options),
    tile: (index, source, params, options) => dispatch(index, "tile", source, params, options),
    close,
    dispose() {
      for (const index of clients.keys()) close(index);
    },
    disable() {
      unavailable = true;
      this.dispose();
    }
  };
}
