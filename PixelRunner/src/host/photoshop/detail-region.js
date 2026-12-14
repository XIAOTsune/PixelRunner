// Adapted from GPL-3.0 upstream derivative (PixelRunner R2.7).
import { normalizeBounds } from "./document.js";

export function detailRegion(doc, layer, requested, blurRadius) {
  const canvas = { left: 0, top: 0, right: Number(doc.width), bottom: Number(doc.height) };
  const target = normalizeBounds(layer.bounds) || canvas;
  const limit = normalizeBounds(requested) || canvas;
  const bounds = {
    left: Math.max(0, Math.floor(Math.max(target.left, limit.left))),
    top: Math.max(0, Math.floor(Math.max(target.top, limit.top))),
    right: Math.min(canvas.right, Math.ceil(Math.min(target.right, limit.right))),
    bottom: Math.min(canvas.bottom, Math.ceil(Math.min(target.bottom, limit.bottom)))
  };
  if (bounds.left >= bounds.right || bounds.top >= bounds.bottom) {
    throw Error("细节迁移目标与图层没有重叠。");
  }
  const halo = Math.ceil(blurRadius * 4);
  return {
    bounds,
    work: {
      left: Math.max(0, bounds.left - halo),
      top: Math.max(0, bounds.top - halo),
      right: Math.min(canvas.right, bounds.right + halo),
      bottom: Math.min(canvas.bottom, bounds.bottom + halo)
    }
  };
}

export async function copyDetailTiles(imaging, documentID, layerID, work, execution) {
  const side = 1024;
  for (let top = work.top; top < work.bottom; top += side) {
    for (let left = work.left; left < work.right; left += side) {
      if (execution?.isCancelled) throw Error("已取消细节迁移。");
      const tile = {
        left,
        top,
        right: Math.min(left + side, work.right),
        bottom: Math.min(top + side, work.bottom)
      };
      const { imageData, sourceBounds, level } = await imaging.getPixels({
        documentID,
        sourceBounds: tile,
        applyAlpha: false
      });
      try {
        if (!imageData?.width || !imageData.height) continue;
        if (level > 0) throw Error("细节迁移需要原始分辨率。");
        const { left: x, top: y } = sourceBounds || tile;
        await imaging.putPixels({
          documentID,
          layerID,
          imageData,
          targetBounds: { left: x, top: y },
          replace: false
        });
      } finally {
        imageData?.dispose();
      }
    }
  }
}
