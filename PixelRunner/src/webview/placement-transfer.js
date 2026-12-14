// Limit each WebView-to-host message to roughly 2 MiB of base64.
const UPLOAD_CHUNK_BYTES = 1536 * 1024;

// When Photoshop's HTTP response is damaged, ask the embedded browser for
// the exact original URL it can display. Never substitute its thumbnail.
export async function cachePanelResult(callHost, payload, timeoutMs, browserFetch, method = "photoshop.cacheResultFromUrl") {
  const cache = (staged) => callHost(method, [{ ...payload, ...staged }], { timeoutMs });
  try {
    return await cache({});
  } catch (original) {
    if (
      !browserFetch ||
      !/^https?:\/\//i.test(payload.url) ||
      !/truncated|not a recognizable image|图片数据不完整/i.test(original.message)
    ) {
      throw original;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 120000));
    let staged;
    try {
      const response = await browserFetch(payload.url, { credentials: "omit", signal: controller.signal });
      if (!response.ok || response.status === 206) throw new Error("未取得完整原图");
      const limit = 256 * 1024 * 1024;
      if (Number(response.headers.get("content-length")) > limit) throw new Error("原图超过 256 MiB");
      const blob = await response.blob();
      if (!blob.size || blob.size > limit) throw new Error("原图大小无效");
      staged = await stageBlobForPlacement(callHost, blob, blob.type || "application/octet-stream");
      return await cache(staged);
    } catch (secondary) {
      throw new Error(`${original.message}；内置浏览器读取原图也未成功（${secondary.message}）`);
    } finally {
      clearTimeout(timer);
      if (staged && staged.transferId) {
        await callHost("bridge.releaseTransfer", [{ transferId: staged.transferId }]).catch(() => {});
      }
    }
  }
}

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
