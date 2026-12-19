// Limit each WebView-to-host message to roughly 2 MiB of base64.
import { arrayBufferToBase64 } from "../shared/binary-base64.js";
import { RENDER_CHUNK_BYTES as UPLOAD_CHUNK_BYTES } from "../shared/render-transfer.js";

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

export async function stageBlobForPlacement(callHost, blob, mimeType = "image/png", onProgress) {
  // Keep only the current chunk materialized outside the browser's Blob store.
  const stream = blob.size >= UPLOAD_CHUNK_BYTES && typeof blob.slice === "function";
  const bytes = stream ? null : new Uint8Array(await blob.arrayBuffer());
  const totalBytes = stream ? blob.size : bytes.byteLength;
  if (!totalBytes) throw new Error("返图图像数据为空");
  if (totalBytes < UPLOAD_CHUNK_BYTES) {
    return { dataUrl: `data:${mimeType};base64,${arrayBufferToBase64(bytes)}`, transferId: "" };
  }
  const totalChunks = Math.ceil(totalBytes / UPLOAD_CHUNK_BYTES);
  const created = await callHost("bridge.createUploadTransfer", [{
    mimeType,
    totalChunks,
    totalBytes
  }], { timeoutMs: 30000 });
  const transferId = String(created && created.transferId || "").trim();
  if (!transferId) throw new Error("无法初始化大图分片传输会话");
  try {
    for (let index = 0; index < totalChunks; index += 1) {
      if (typeof onProgress === "function") onProgress(index + 1, totalChunks);
      const start = index * UPLOAD_CHUNK_BYTES;
      const end = Math.min(totalBytes, start + UPLOAD_CHUNK_BYTES);
      const chunk = arrayBufferToBase64(stream ? await blob.slice(start, end).arrayBuffer() : bytes.subarray(start, end));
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
