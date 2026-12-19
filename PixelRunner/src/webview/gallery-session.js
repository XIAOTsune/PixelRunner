import { MAX_THUMBNAIL_CHARS, MAX_GALLERY_URL_CHARS } from "../shared/gallery-limits.js";
import { readHttpResultUrl } from "../shared/result-url.js";

// Send existing Base64 in aligned pieces; don't decode the entire original and
// encode it again just to move it back to the host.
async function stageImage(call, src, transfers) {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(src);
  if (!match) return null;
  const size = 1024 * 1024;
  if (src.length < size / 2) return { dataUrl: src };
  const offset = match[0].length;
  const totalChunks = Math.ceil((src.length - offset) / size);
  const { transferId } = await call("bridge.createUploadTransfer", { mimeType: match[1], totalChunks });
  transfers.push(transferId);
  for (let index = 0; index < totalChunks; index++) {
    const start = offset + index * size;
    await call("bridge.appendUploadTransferChunk", { transferId, index, chunk: src.slice(start, start + size) });
  }
  return { transferId };
}

const thumbnail = item => item.thumbnailSrc?.length <= MAX_THUMBNAIL_CHARS && item.thumbnailSrc.startsWith("data:image/") ? item.thumbnailSrc : "";
const remote = src => src?.length <= MAX_GALLERY_URL_CHARS ? readHttpResultUrl(src) : "";

async function saveItem(call, item) {
  const transfers = [];
  try {
    const { id, taskId, outputIndex, batchGroupId, batchIndex, batchTotal, engine, appName, label,
      promptSummary, createdAt, mimeType, outputUrl, originalPreviewSrc, filePath } = item;
    const image = filePath ? { filePath } : await stageImage(call, item.dataUrl, transfers);
    const before = await stageImage(call, originalPreviewSrc, transfers).catch(() => null);
    const save = { id, taskId, outputIndex, batchGroupId, batchIndex, batchTotal, engine, appName, label,
      promptSummary, createdAt, mimeType, outputUrl: remote(outputUrl), originalPreviewSrc: remote(originalPreviewSrc),
      returned: item.returned, thumbnailSrc: thumbnail(item) };
    return await call("gallery.update", { save, image, before });
  } finally {
    for (const transferId of transfers) void call("bridge.releaseTransfer", { transferId }).catch(() => {});
  }
}

// Serialize commits against the *current* gallery. Removed entries don't wait in
// a queue with their Base64, and a late save is always followed by its deletion.
export function createGallerySession({ runtime, getItems, merge, evict, onError }) {
  const call = (method, payload) => runtime.callHost(method, [payload], { timeoutMs: 60000 });
  const known = new Map();
  const removedTasks = new Set();
  let ready = false;
  let clearPending = false;
  let touchId = "";
  let dirty = false;
  let running = null;
  function remember(item) {
    known.set(item.id, { returned: item.returned, thumbnailSrc: thumbnail(item) });
  }
  function reconcile(response) {
    if (!Array.isArray(response?.ids)) return;
    const kept = new Set(response.ids);
    for (const item of getItems()) if (item.restored && !kept.has(item.id)) evict(item.id);
  }
  async function flush() {
    while (dirty) {
      dirty = false;
      const items = getItems();
      const remove = [...known.keys()].filter(id => !items.some(item => item.id === id));
      const patches = [];
      for (const item of items) {
        const previous = known.get(item.id);
        if (!previous) continue;
        const patch = { id: item.id };
        if (item.id === touchId) patch.touch = true;
        if (previous.returned !== item.returned) patch.returned = item.returned;
        if (previous.thumbnailSrc !== thumbnail(item)) patch.thumbnailSrc = thumbnail(item);
        if (Object.keys(patch).length > 1) patches.push(patch);
      }
      touchId = "";
      if (clearPending || remove.length || patches.length) {
        const clear = clearPending;
        clearPending = false;
        let result;
        try {
          result = await call("gallery.update", { clear, remove, patches });
        } catch (error) {
          // An idempotent removal is safe to retry, even after a lost reply.
          if (clear) clearPending = true;
          throw error;
        }
        if (clear) known.clear();
        for (const id of remove) known.delete(id);
        for (const patch of patches) Object.assign(known.get(patch.id) || {}, patch);
        reconcile(result);
      }
      for (const item of items.reverse()) {
        if (dirty) break;
        if (known.has(item.id) || item.restored || item.previewOnly || item.engine === "demo") continue;
        remember(item);
        try {
          const result = await saveItem(call, item);
          reconcile(result);
          if (!result?.ids?.includes(item.id)) onError?.("save");
        } catch {
          // Keep the id for subsequent removals if the host committed before timeout.
          onError?.("save");
        }
      }
    }
  }
  function sync() {
    if (!ready) return;
    dirty = true;
    if (!running) {
      running = Promise.resolve().then(flush).catch(() => {
        dirty = true;
        return flush();
      }).catch(() => {
        onError?.("update");
      }).finally(() => {
        running = null;
        if (dirty) sync();
      });
    }
    return running;
  }
  async function restore() {
    try {
      const { items } = await call("gallery.restore", {});
      if (!Array.isArray(items)) return;
      items.forEach(remember);
      if (!clearPending) merge(items.filter(item => !removedTasks.has(item.taskId)));
      removedTasks.clear();
      ready = true;
      await sync();
    } catch {
      onError?.("restore");
    }
  }
  return {
    restore, sync,
    touch(id) { touchId = id; sync(); },
    removeTask(id) { if (!ready) removedTasks.add(id); },
    clear() { clearPending = true; sync(); }
  };
}
