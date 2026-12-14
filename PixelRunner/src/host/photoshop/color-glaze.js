import { glazeLayers, normalizeGlaze, renderGlazeTile } from "../../shared/color-glaze.js";
import { pickLocaleText as text } from "../../shared/i18n.js";
import { getDocumentInfo, STANDARD_PIXEL_COLOR_PROFILE } from "./document.js";
import { getSrgb8Pixels } from "./pixel-capture.js";
import { assertBatchPlaySucceeded } from "./commands.js";

function layerName({ key, sparkle }, settings) {
  const range = key === "shadow" ? text("暗部", "Shadows") : text("亮部", "Highlights");
  const effect = sparkle ? text("微闪", "Shimmer") : settings[key].mode === "pearl"
    ? text("珠光", "Pearl") : text("绘画", "Paint");
  return `${range} · ${effect}`;
}

async function selectLayer(action, id) {
  assertBatchPlaySucceeded(await action.batchPlay([{
    _obj: "select", _target: [{ _ref: "layer", _id: id }], makeVisible: false
  }], {}), "Select layer");
}

function checkCancelled(execution) {
  if (execution.isCancelled) throw Error(text("已取消藏色。", "Color glaze cancelled."));
}

async function writeTiles(imaging, info, layers, settings, execution) {
  const { documentId: documentID, width: fullWidth, height: fullHeight } = info;
  const side = 768;
  for (let top = 0; top < fullHeight; top += side) {
    for (let left = 0; left < fullWidth; left += side) {
      checkCancelled(execution);
      const tile = { left, top, right: Math.min(fullWidth, left + side), bottom: Math.min(fullHeight, top + side) };
      const { imageData, sourceBounds, level } = await getSrgb8Pixels(imaging, {
        documentID, sourceBounds: tile, applyAlpha: false
      });
      try {
        const { width, height, components } = imageData;
        if (!width || !height) continue;
        const data = await imageData.getData({ chunky: true });
        const bounds = sourceBounds || tile;
        const right = bounds.right ?? bounds.left + bounds.width;
        const bottom = bounds.bottom ?? bounds.top + bounds.height;
        if (level > 0 || ![3, 4].includes(components) || data.length !== width * height * components ||
            bounds.left < left || bounds.top < top || right > tile.right || bottom > tile.bottom ||
            width !== right - bounds.left || height !== bottom - bounds.top) {
          throw Error(text("藏色需要原尺寸 RGB 像素。", "Native RGB pixels are required for color glaze."));
        }
        const targetBounds = { left: bounds.left, top: bounds.top };
        const buffers = renderGlazeTile({ data, width, height, components, ...targetBounds, fullWidth, fullHeight }, settings);
        for (const [index, buffer] of buffers.entries()) {
          checkCancelled(execution);
          const pixels = await imaging.createImageDataFromBuffer(buffer, {
            width, height, components: 4, chunky: true, colorSpace: "RGB", colorProfile: STANDARD_PIXEL_COLOR_PROFILE
          });
          try {
            await imaging.putPixels({ documentID, layerID: layers[index].id, imageData: pixels, targetBounds, replace: false });
          } finally {
            pixels.dispose();
          }
        }
      } finally {
        imageData.dispose();
      }
      execution.reportProgress?.({ value: (top * fullWidth + (tile.bottom - top) * tile.right) / (fullWidth * fullHeight) });
    }
  }
}

export async function applyColorGlaze(payload, { photoshop, app }, helpers) {
  const { core, action, constants, imaging } = photoshop;
  const settings = normalizeGlaze(payload.settings);
  const specs = glazeLayers(settings);
  if (!specs.length) throw Error(text("请至少开启一个有强度的区域。", "Enable a tone range with nonzero strength."));
  const name = text("像素起子 · 绘画藏色", "PixelRunner · Color Glaze");
  return core.executeAsModal(async execution => {
    const doc = app.activeDocument;
    const info = getDocumentInfo(doc);
    if (!doc || info.documentId !== payload.documentId || info.width !== payload.width || info.height !== payload.height) {
      throw Error(text("文档或尺寸已变化，请刷新预览。", "The document or its size changed. Refresh the preview."));
    }
    if (info.mode !== "RGB" || !["EIGHT", "SIXTEEN"].includes(info.bitsPerChannel)) {
      throw Error(text("绘画藏色支持 8 位或 16 位 RGB 文档。", "Use an 8-bit or 16-bit RGB document."));
    }
    const history = await execution.hostControl.suspendHistory({ documentID: doc.id, name });
    let commit = false;
    try {
      const observers = helpers.findVisibleTopObservationLayers(doc);
      const anchor = Array.from(doc.layers).find(layer => !helpers.isObservationLayerName(layer.name));
      if (!anchor) throw Error(text("没有可用于藏色的画面。", "No artwork available for color glaze."));
      for (const observer of observers) observer.visible = false;
      await selectLayer(action, anchor.id);
      const layers = [];
      for (const spec of specs) layers.push(await doc.createLayer({ name: layerName(spec, settings) }));
      // Photoshop displays layers from top to bottom. The renderer composites in reverse order.
      const stack = [...layers].reverse();
      const group = await doc.createLayerGroup({ name, fromLayers: stack });
      // Keep the group's pixels out of subsequent composite reads and place it below check layers.
      group.visible = false;
      const root = Array.from(doc.layers);
      if (root[root.findIndex(layer => layer.id === anchor.id) - 1]?.id !== group.id) {
        await helpers.moveLayerRelative(group, anchor, constants, "PLACEBEFORE");
      }
      for (let i = 1; i < layers.length; i++) {
        const children = Array.from(group.layers);
        const below = children.findIndex(layer => layer.id === layers[i - 1].id);
        if (children[below - 1]?.id !== layers[i].id) {
          await helpers.moveLayerRelative(layers[i], layers[i - 1], constants, "PLACEBEFORE");
        }
      }
      await writeTiles(imaging, info, layers, settings, execution);
      for (const observer of observers) observer.visible = true;
      group.visible = true;
      await selectLayer(action, group.id);
      if (settings.manual) {
        if (!await helpers.addBlackHideAllMask(action)) throw Error(text("创建黑蒙版失败。", "Could not create a black mask."));
        assertBatchPlaySucceeded(await action.batchPlay([{
          _obj: "select", _target: [{ _ref: "channel", _enum: "channel", _value: "mask" }], makeVisible: false
        }], {}), "Select glaze mask");
        await helpers.resetDefaultColors(action, { whiteForeground: true });
      }
      checkCancelled(execution);
      commit = true;
      return { ok: true, groupId: group.id, layerCount: layers.length };
    } finally {
      await execution.hostControl.resumeHistory(history, commit);
    }
  }, { commandName: name });
}
