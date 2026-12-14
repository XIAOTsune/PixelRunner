export function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("无法读取 Photoshop 预览图像"));
    image.src = dataUrl;
  });
}

export function releaseCanvasBacking(canvas) {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch (_) {}
}

function decodeBase64ChunkToUint8Array(base64Chunk) {
  const binary = atob(String(base64Chunk || ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function dataUrlToUint8Array(dataUrl) {
  const raw = String(dataUrl || "");
  const comma = raw.indexOf(",");
  const base64 = comma >= 0 ? raw.slice(comma + 1) : raw;
  return decodeBase64ChunkToUint8Array(base64);
}

export function canvasToBlob(canvas, mimeType = "image/png") {
  return new Promise((resolve, reject) => {
    if (canvas && typeof canvas.toBlob === "function") {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Canvas 导出图像数据失败"));
      }, mimeType);
      return;
    }
    try {
      const dataUrl = canvas.toDataURL(mimeType);
      resolve(new Blob([dataUrlToUint8Array(dataUrl)], { type: mimeType }));
    } catch (error) {
      reject(error);
    }
  });
}

export function imageToImageData(image) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, image.naturalWidth || image.width || 1);
  canvas.height = Math.max(1, image.naturalHeight || image.height || 1);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    releaseCanvasBacking(canvas);
    throw new Error("当前环境不支持 Canvas 预览");
  }
  try {
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    releaseCanvasBacking(canvas);
  }
}

export async function imageDataToBlob(imageData, mimeType = "image/png") {
  const canvas = document.createElement("canvas");
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  const context = canvas.getContext("2d");
  if (!context) {
    releaseCanvasBacking(canvas);
    throw new Error("当前环境不支持 Canvas 输出");
  }
  try {
    context.putImageData(imageData, 0, 0);
    return await canvasToBlob(canvas, mimeType);
  } finally {
    releaseCanvasBacking(canvas);
  }
}

export async function resolveCapturedImageSource(callHost, captured, onProgress) {
  if (captured && captured.transfer && captured.transfer.id) {
    const transfer = captured.transfer;
    const transferId = String(transfer.id);
    const totalChunks = Math.max(1, Number(transfer.totalChunks) || 1);
    const mimeType = String(transfer.mimeType || captured.mimeType || "image/png");
    const byteParts = [];
    let completed = false;
    try {
      for (let index = 0; index < totalChunks; index += 1) {
        if (typeof onProgress === "function") onProgress(index + 1, totalChunks);
        const part = await callHost("bridge.readTransferChunk", [{ transferId, index }], { timeoutMs: 60000 });
        byteParts.push(decodeBase64ChunkToUint8Array(part && part.chunk));
      }
      completed = true;
    } finally {
      if (!completed) {
        void callHost("bridge.releaseTransfer", [{ transferId }], { timeoutMs: 10000 }).catch(() => {});
      }
    }
    const blob = new Blob(byteParts, { type: mimeType });
    const objectUrl = URL.createObjectURL(blob);
    return {
      url: objectUrl,
      objectUrl,
      revoke() {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch (_) {}
      }
    };
  }
  const inlineUrl = String(captured && captured.dataUrl || "").trim();
  if (!inlineUrl) throw new Error("Photoshop 未返回可用图像");
  return {
    url: inlineUrl,
    objectUrl: "",
    revoke() {}
  };
}

export function getFullBounds(captured, width, height) {
  const documentInfo = captured && captured.document && typeof captured.document === "object"
    ? captured.document
    : {};
  return {
    left: 0,
    top: 0,
    right: Math.max(1, Number(documentInfo.width) || Number(captured && captured.originalWidth) || Number(width) || 1),
    bottom: Math.max(1, Number(documentInfo.height) || Number(captured && captured.originalHeight) || Number(height) || 1)
  };
}
