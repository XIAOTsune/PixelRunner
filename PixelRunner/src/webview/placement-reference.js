// Adapted from GPL-3.0 upstream derivative (PixelRunner R2.7).
// The local reference is taken from the submitted PS capture, before another
// job can add visible layers. It is never included in the provider request.
export async function samplePlacementReference(src, bounds) {
  if (!src?.startsWith("data:image/") || !bounds) return null;
  const img = new Image();
  img.src = src;
  await img.decode();
  const scale = Math.min(1, 320 / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let raw = "";
    for (let i = 0; i < data.length; i += 8192) raw += String.fromCharCode(...data.subarray(i, i + 8192));
    return { width: canvas.width, height: canvas.height, bounds: { ...bounds }, rgba: btoa(raw) };
  } finally {
    canvas.width = canvas.height = 0;
  }
}
