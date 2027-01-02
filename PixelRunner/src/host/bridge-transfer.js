export const BRIDGE_TRANSFER_CHUNK_CHARS = 2 * 1024 * 1024;
export const BRIDGE_TRANSFER_INLINE_LIMIT_CHARS = 2 * 1024 * 1024;
export const BRIDGE_BATCH_INLINE_PREVIEW_LIMIT_CHARS = BRIDGE_TRANSFER_INLINE_LIMIT_CHARS;
export const BRIDGE_MULTI_ITEM_INLINE_PREVIEW_MAX_CHARS = 512 * 1024;
const BRIDGE_TRANSFER_TTL_MS = 5 * 60 * 1000;
const BRIDGE_TRANSFER_MAX_ITEMS = 8;

/**
 * Cap total inline previewDataUrl characters across file-backed multi-image
 * outputs so a single bridge response never balloons into tens of megabytes.
 * Items that lose their inline preview hydrate lazily from local filePath.
 */
export function applyBatchInlinePreviewBudget(outputs, options = {}) {
  if (!Array.isArray(outputs) || outputs.length === 0) return outputs;
  const isMulti = outputs.length > 1;
  const maxBatchChars = Math.max(0, Number(options.maxBatchChars) || BRIDGE_BATCH_INLINE_PREVIEW_LIMIT_CHARS);
  const perItemCap = Math.max(
    0,
    Number(options.perItemMaxChars) || (isMulti ? BRIDGE_MULTI_ITEM_INLINE_PREVIEW_MAX_CHARS : BRIDGE_TRANSFER_INLINE_LIMIT_CHARS)
  );
  let remaining = maxBatchChars;
  for (const item of outputs) {
    if (!item || typeof item !== "object") continue;
    if (!String(item.filePath || "").trim()) continue;
    const preview = typeof item.previewDataUrl === "string" ? item.previewDataUrl : "";
    if (!preview) continue;
    if (preview.length > perItemCap || preview.length > remaining) {
      item.previewDataUrl = "";
    } else {
      remaining -= preview.length;
    }
  }
  return outputs;
}

const downloadTransfers = new Map();
const uploadTransfers = new Map();
let transferSeq = 0;

function decodeBase64ChunkToBytes(base64Chunk) {
  const cleaned = String(base64Chunk || "").replace(/\s+/g, "");
  if (!cleaned) return new Uint8Array(0);
  if (typeof Buffer !== "undefined" && typeof Buffer.from === "function") {
    const buf = Buffer.from(cleaned, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  if (typeof atob === "function") {
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  throw new Error("Base64 解码不可用");
}

function sweepExpired(store) {
  const cutoff = Date.now() - BRIDGE_TRANSFER_TTL_MS;
  for (const [id, entry] of store.entries()) {
    if (!entry || entry.touchedAt < cutoff) {
      store.delete(id);
    }
  }
  while (store.size > BRIDGE_TRANSFER_MAX_ITEMS) {
    let oldestId = "";
    let oldestTime = Infinity;
    for (const [id, entry] of store.entries()) {
      const t = Number(entry && entry.touchedAt) || 0;
      if (t < oldestTime) {
        oldestTime = t;
        oldestId = id;
      }
    }
    if (!oldestId) break;
    store.delete(oldestId);
  }
}

function nextTransferId(prefix) {
  transferSeq += 1;
  return `${prefix}-${Date.now()}-${transferSeq}`;
}

export function stageDownloadTransfer({ base64, mimeType = "image/png", chunkSize = BRIDGE_TRANSFER_CHUNK_CHARS } = {}) {
  sweepExpired(downloadTransfers);
  const raw = String(base64 || "");
  if (!raw) throw new Error("待传输图像数据为空");
  const alignedChunkSize = Math.max(4, Math.floor((Number(chunkSize) || BRIDGE_TRANSFER_CHUNK_CHARS) / 4) * 4);
  const totalChunks = Math.max(1, Math.ceil(raw.length / alignedChunkSize));
  const id = nextTransferId("dl");
  downloadTransfers.set(id, {
    base64: raw,
    mimeType: String(mimeType || "image/png"),
    totalLength: raw.length,
    chunkSize: alignedChunkSize,
    totalChunks,
    touchedAt: Date.now()
  });
  sweepExpired(downloadTransfers);
  return {
    id,
    mimeType: String(mimeType || "image/png"),
    totalLength: raw.length,
    chunkSize: alignedChunkSize,
    totalChunks
  };
}

export function readDownloadTransferChunk(payload = {}) {
  sweepExpired(downloadTransfers);
  const transferId = String(payload.transferId || payload.id || "").trim();
  const index = Math.floor(Number(payload.index));
  const entry = downloadTransfers.get(transferId);
  if (!entry) {
    throw new Error("图像分片传输会话已过期或不存在，请重试");
  }
  if (!Number.isFinite(index) || index < 0 || index >= entry.totalChunks) {
    throw new Error(`图像分片索引越界：${index}`);
  }
  entry.touchedAt = Date.now();
  const start = index * entry.chunkSize;
  const chunk = entry.base64.slice(start, start + entry.chunkSize);
  const done = index >= entry.totalChunks - 1;
  if (done) {
    downloadTransfers.delete(transferId);
  }
  return {
    transferId,
    index,
    chunk,
    done,
    totalChunks: entry.totalChunks
  };
}

export function createUploadTransfer(payload = {}) {
  sweepExpired(uploadTransfers);
  const totalChunks = Math.max(1, Math.floor(Number(payload.totalChunks) || 1));
  const totalBytes = Math.max(0, Math.floor(Number(payload.totalBytes) || 0));
  const mimeType = String(payload.mimeType || "image/png").trim() || "image/png";
  const transferId = nextTransferId("ul");
  uploadTransfers.set(transferId, {
    mimeType,
    totalChunks,
    totalBytes,
    chunks: new Array(totalChunks),
    receivedCount: 0,
    receivedBytes: 0,
    touchedAt: Date.now()
  });
  sweepExpired(uploadTransfers);
  return {
    transferId,
    chunkSize: BRIDGE_TRANSFER_CHUNK_CHARS
  };
}

export function appendUploadTransferChunk(payload = {}) {
  sweepExpired(uploadTransfers);
  const transferId = String(payload.transferId || payload.id || "").trim();
  const index = Math.floor(Number(payload.index));
  const entry = uploadTransfers.get(transferId);
  if (!entry) {
    throw new Error("上传分片传输会话已过期或不存在，请重试");
  }
  if (!Number.isFinite(index) || index < 0 || index >= entry.totalChunks) {
    throw new Error(`上传分片索引越界：${index}`);
  }
  const bytes = decodeBase64ChunkToBytes(payload.chunk);
  if (!entry.chunks[index]) {
    entry.receivedCount += 1;
  } else {
    entry.receivedBytes -= entry.chunks[index].byteLength;
  }
  entry.chunks[index] = bytes;
  entry.receivedBytes += bytes.byteLength;
  entry.touchedAt = Date.now();
  return {
    transferId,
    index,
    receivedChunks: entry.receivedCount,
    totalChunks: entry.totalChunks,
    byteLength: bytes.byteLength
  };
}

export function consumeUploadTransfer(transferId) {
  sweepExpired(uploadTransfers);
  const id = String(transferId || "").trim();
  const entry = uploadTransfers.get(id);
  if (!entry) {
    throw new Error("待写入的图像分片会话已失效，请重新点击应用");
  }
  uploadTransfers.delete(id);
  for (let i = 0; i < entry.totalChunks; i += 1) {
    if (!(entry.chunks[i] instanceof Uint8Array)) {
      throw new Error(`图像分片不完整（缺少分片 ${i + 1}/${entry.totalChunks}）`);
    }
  }
  const merged = new Uint8Array(entry.receivedBytes);
  let offset = 0;
  for (let i = 0; i < entry.chunks.length; i += 1) {
    const part = entry.chunks[i];
    merged.set(part, offset);
    offset += part.byteLength;
    entry.chunks[i] = null;
  }
  return {
    buffer: merged.buffer,
    mimeType: entry.mimeType,
    byteLength: merged.byteLength
  };
}

export function releaseBridgeTransfer(payload = {}) {
  const transferId = typeof payload === "string"
    ? payload.trim()
    : String((payload && (payload.transferId || payload.id)) || "").trim();
  if (!transferId) return { released: false };
  const removedDownload = downloadTransfers.delete(transferId);
  const removedUpload = uploadTransfers.delete(transferId);
  return { released: removedDownload || removedUpload };
}
