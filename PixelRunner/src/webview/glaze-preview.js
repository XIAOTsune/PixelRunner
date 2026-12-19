import { compositeGlaze, glazePadding, renderGlazeMask, renderGlazeTile } from "../shared/color-glaze.js";

// The attention map is fixed at capture time. Each strip owns at most one
// displacement per tone; never share them across captures or strip layouts.
export async function renderGlazePreview(source, { settings, attention, mask }, progress, cache, stripHeight = 192) {
  if (mask) return renderGlazeMask(source, settings, mask);
  const { width, height, data } = source;
  const pad = glazePadding(width, height, settings);
  if (cache.source !== source || cache.pad !== pad || cache.stripHeight !== stripHeight) {
    Object.assign(cache, { source, pad, stripHeight, strips: [] });
  }
  const frame = new Uint8ClampedArray(data.length);
  for (let top = 0, index = 0; top < height; top += stripHeight, index++) {
    const rows = Math.min(stripHeight, height - top);
    const offset = top * width * 4;
    const start = Math.max(0, top - pad), end = Math.min(height, top + rows + pad);
    const layers = renderGlazeTile({
      data: data.subarray(start * width * 4, end * width * 4), width, height: end - start,
      fullHeight: height, attention, originY: start, crop: { x: 0, y: top - start, width, height: rows }
    }, settings, cache.strips[index] ??= {});
    const pixels = data.subarray(offset, offset + rows * width * 4);
    frame.set(compositeGlaze(pixels, layers), offset);
    if (top + rows < height) await progress((top + rows) / height);
  }
  return frame;
}
