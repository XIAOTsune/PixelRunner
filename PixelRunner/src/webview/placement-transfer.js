// Limit each WebView-to-host message to roughly 2 MiB of base64.
const UPLOAD_CHUNK_BYTES = 1536 * 1024;

function encodeUint8ArrayToBase64(bytes) {
  const chunkSize = 0x8000;
  const parts = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize));
    parts.push(String.fromCharCode.apply(null, slice));
  }
  return btoa(parts.join(""));
}

export async function stageBlobForPlacement(callHost, blob, mimeType = "image/png", onProgress) {
  const arrayBuffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  if (!bytes.byteLength) throw new Error("返图图像数据为空");
  if (bytes.byteLength < UPLOAD_CHUNK_BYTES) {
    return {
      dataUrl: `data:${mimeType};base64,${encodeUint8ArrayToBase64(bytes)}`,
      transferId: ""
    };
  }
  const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / UPLOAD_CHUNK_BYTES));
  const created = await callHost("bridge.createUploadTransfer", [{
    mimeType,
    totalChunks,
    totalBytes: bytes.byteLength
  }], { timeoutMs: 30000 });
  const transferId = String(created && created.transferId || "").trim();
  if (!transferId) throw new Error("无法初始化大图分片传输会话");
  try {
    for (let index = 0; index < totalChunks; index += 1) {
      if (typeof onProgress === "function") onProgress(index + 1, totalChunks);
      const start = index * UPLOAD_CHUNK_BYTES;
      const slice = bytes.subarray(start, Math.min(bytes.byteLength, start + UPLOAD_CHUNK_BYTES));
      const chunk = encodeUint8ArrayToBase64(slice);
      await callHost("bridge.appendUploadTransferChunk", [{
        transferId,
        index,
        chunk
      }], { timeoutMs: 60000 });
    }
    return { dataUrl: "", transferId };
  } catch (error) {
    void callHost("bridge.releaseTransfer", [{ transferId }], { timeoutMs: 10000 }).catch(() => {});
    throw error;
  }
}
