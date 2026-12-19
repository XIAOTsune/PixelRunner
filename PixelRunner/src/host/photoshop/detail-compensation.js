import { detailCompensation, encodeDetailLayer } from "../../shared/detail-compensation.js";
import { pickLocaleText as text } from "../../shared/i18n.js";
import { checkedBatchPlay } from "./commands.js";
import { ensureSelectionExists, getDocumentInfo, resolveDocumentFormat } from "./document.js";
import { clearSelection, deleteLayerById, moveLayerRelative, selectChannel, selectLayerById, setActiveLayerStyle } from "./tool-common.js";

// Read the target by ID and the underlying composite in document RGB. Keep
// coordinates even when Photoshop trims transparent borders differently.
async function readPlane(imaging, documentID, layerID, read, bitDepth) {
  const { imageData, sourceBounds, level } = await imaging.getPixels({
    documentID, ...(layerID ? { layerID } : {}), sourceBounds: read, componentSize: bitDepth, applyAlpha: false
  });
  try {
    if (!imageData?.width || !imageData.height) return null;
    const { width, height, components, colorProfile } = imageData;
    const left = (sourceBounds || read).left - read.left, top = (sourceBounds || read).top - read.top;
    const stride = read.right - read.left, rows = read.bottom - read.top;
    const data = await imageData.getData({ chunky: true, fullRange: false });
    if (level > 0 || ![3, 4].includes(components) || data.length !== width * height * components ||
        left < 0 || top < 0 || left + width > stride || top + height > rows || data.BYTES_PER_ELEMENT !== bitDepth / 8) {
      throw Error(text("补偿层需要原尺寸 RGB 像素。", "Detail compensation requires native RGB pixels."));
    }
    const max = bitDepth === 16 ? 32768 : 255;
    const luma = new Float32Array(stride * rows).fill(-1);
    for (let y = 0, j = 0; y < height; y++) {
      for (let x = 0; x < width; x++, j += components) {
        if (components === 4 && data[j + 3] < max / 2) continue;
        luma[(y + top) * stride + left + x] = (0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2]) * 255 / max;
      }
    }
    return { luma, colorProfile };
  } finally {
    imageData?.dispose();
  }
}

async function writeCompensationTiles(imaging, info, targetId, layer, bounds, radius, bitDepth, execution) {
  const side = 512, pad = 2 * Math.round(radius);
  const { documentId: documentID } = info;
  const total = Math.ceil((bounds.right - bounds.left) / side) * Math.ceil((bounds.bottom - bounds.top) / side);
  let done = 0, written = false;
  for (let top = bounds.top; top < bounds.bottom; top += side) {
    for (let left = bounds.left; left < bounds.right; left += side) {
      if (execution?.isCancelled) throw Error(text("已取消细节迁移。", "Detail transfer cancelled."));
      const width = Math.min(side, bounds.right - left), height = Math.min(side, bounds.bottom - top);
      const read = {
        left: Math.max(0, left - pad), top: Math.max(0, top - pad),
        right: Math.min(info.width, left + width + pad), bottom: Math.min(info.height, top + height + pad)
      };
      const ai = await readPlane(imaging, documentID, targetId, read, bitDepth);
      const ref = ai && await readPlane(imaging, documentID, null, read, bitDepth);
      if (ref) {
        const stride = read.right - read.left;
        const valid = new Uint8Array(ai.luma.length);
        for (let i = 0; i < valid.length; i++) valid[i] = ai.luma[i] >= 0 && ref.luma[i] >= 0;
        const delta = detailCompensation(ref.luma, ai.luma, valid, stride, read.bottom - read.top, radius);
        const data = encodeDetailLayer(delta, stride, left - read.left, top - read.top, width, height, bitDepth);
        if (data.some(v => v !== 0)) {
          const colorProfile = ai.colorProfile || info.colorProfileName;
          if (!colorProfile) throw Error(text("无法确认 RGB 配置文件。", "Cannot verify the document RGB profile."));
          const imageData = await imaging.createImageDataFromBuffer(data, {
            width, height, components: 4, chunky: true, colorSpace: "RGB", colorProfile
          });
          try {
            await imaging.putPixels({ documentID, layerID: layer.id, imageData, targetBounds: { left, top }, replace: false });
            written = true;
          } finally {
            imageData.dispose();
          }
        }
      }
      done++;
      execution?.reportProgress?.({ value: done / total });
    }
  }
  return written;
}

async function isClipped(action, layer) {
  if (typeof layer.isClippingMask === "boolean" || typeof layer.grouped === "boolean") {
    return Boolean(layer.isClippingMask || layer.grouped);
  }
  const [result] = await checkedBatchPlay(action, [{
    _obj: "get", _target: [{ _property: "group" }, { _ref: "layer", _id: layer.id }]
  }]);
  if (typeof result?.group !== "boolean") throw Error(text("无法确认剪贴状态。", "Cannot verify clipping status."));
  return result.group;
}

export async function createDetailCompensation({ document, action, constants, imaging, execution, stack, bounds,
  radius, strength, selectionChannel, useSelection }) {
  const info = getDocumentInfo(document, constants);
  await resolveDocumentFormat(info, action);
  const bitDepth = { EIGHT: 8, SIXTEEN: 16 }[info.bitsPerChannel];
  if (!bounds || !imaging?.createImageDataFromBuffer || info.mode !== "RGB" || !bitDepth) {
    throw Error(text("补偿层需要支持像素读写的 Photoshop 和 8/16 位 RGB 文档。", "Use an 8/16-bit RGB document and Photoshop with Imaging API support."));
  }
  const target = stack.targetLayer;
  const kind = String(target.kind?._value ?? target.kind?.value ?? target.kind).toLowerCase();
  if (target.layers?.length || kind === "group" || kind === "layersection" || await isClipped(action, target)) {
    throw Error(text("请选中未被剪贴的 AI 图层。", "Select an unclipped AI image layer."));
  }
  if (ensureSelectionExists(document) || useSelection) {
    if (!selectionChannel || !document.selection?.load || !document.channels?.getByName) {
      throw Error(text("无法安全保留选区。", "Cannot preserve the selection."));
    }
    await clearSelection(action);
  }
  const hidden = [...stack.visibleLayersAbove];
  if (target.visible) hidden.push(target);
  let layer;
  try {
    let written;
    try {
      for (const item of hidden) item.visible = false;
      layer = await document.createLayer({ name: text("细节补偿", "Detail Compensation") });
      layer.visible = false; // No earlier tile can enter a subsequent composite read.
      written = await writeCompensationTiles(imaging, info, target.id, layer, bounds, radius, bitDepth, execution);
    } finally {
      for (const item of hidden) item.visible = true;
    }
    if (execution?.isCancelled) throw Error(text("已取消细节迁移。", "Detail transfer cancelled."));
    if (!written) {
      await checkedBatchPlay(action, [{ _obj: "delete", _target: [{ _ref: "layer", _id: layer.id }] }]);
      await selectLayerById(action, target.id);
      return null;
    }
    await moveLayerRelative(layer, target, constants, "PLACEBEFORE");
    await selectLayerById(action, layer.id);
    layer.visible = true;
    await setActiveLayerStyle(action, strength, "linearLight");
    if (!await isClipped(action, layer)) {
      await checkedBatchPlay(action, [{ _obj: "groupEvent", _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }] }]);
      if (!await isClipped(action, layer)) throw Error(text("无法剪贴补偿层。", "Could not clip the detail layer."));
    }
    if (useSelection) {
      // Preserve the exact feathered selection without deleting layer pixels.
      await document.selection.load(document.channels.getByName(selectionChannel));
      if (!ensureSelectionExists(document)) throw Error(text("无法恢复选区。", "Cannot restore the selection."));
      await checkedBatchPlay(action, [{
        _obj: "make", new: { _class: "channel" }, at: { _ref: "channel", _enum: "channel", _value: "mask" },
        using: { _enum: "userMaskEnabled", _value: "revealSelection" }
      }]);
      await selectChannel(action, "RGB");
    }
    return layer.id;
  } catch (error) {
    if (layer) await deleteLayerById(action, layer.id);
    throw error;
  }
}
