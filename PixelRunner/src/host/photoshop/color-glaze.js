import { renderTrace } from "../../shared/render-trace.js";
import { glazeLayers, glazePadding, normalizeGlaze, renderGlazeTile } from "../../shared/color-glaze.js";
import { pickLocaleText as text } from "../../shared/i18n.js";
import { getDocumentInfo, resolveDocumentFormat, STANDARD_PIXEL_COLOR_PROFILE } from "./document.js";
import { getSrgb8Pixels } from "./pixel-capture.js";
import { assertBatchPlaySucceeded } from "./commands.js";

export async function assertColorGlazeFormat(info, action) {
  const known = await resolveDocumentFormat(info, action);
  const depth = { ONE: 1, EIGHT: 8, SIXTEEN: 16, THIRTYTWO: 32 }[info.bitsPerChannel];
  const format = { mode: info.mode || "?", bits: depth || info.bitsPerChannel || "?" };
  if (!known) {
    throw Error(text("无法确认文档格式（{mode} / {bits}），请刷新预览。",
      "Could not verify document format ({mode} / {bits}). Refresh the preview.", format));
  }
  if (info.mode !== "RGB" || ![8, 16].includes(depth)) {
    throw Error(text("当前为 {mode} / {bits} 位，绘画藏色支持 8 位或 16 位 RGB 文档。",
      "Detected {mode} / {bits}-bit. Use an 8-bit or 16-bit RGB document.", format));
  }
}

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

async function writeTiles(imaging, info, layers, settings, attention, execution, onProgress, trace) {
  const { documentId: documentID, width: fullWidth, height: fullHeight } = info;
  const side = 768, pad = glazePadding(fullWidth, fullHeight, settings);
  const channel = onProgress?.channel;
  const queue = [];
  async function readTile(tile) {
    const { left, top } = tile;
    const read = {
      left: Math.max(0, left - pad), top: Math.max(0, top - pad),
      right: Math.min(fullWidth, tile.right + pad), bottom: Math.min(fullHeight, tile.bottom + pad)
    };
    trace?.mark("schedule");
    const { imageData, sourceBounds, level } = await getSrgb8Pixels(imaging, {
      documentID, sourceBounds: read, applyAlpha: false
    });
    trace?.mark("getPixels");
    try {
      const { width, height, components } = imageData;
      if (!width || !height) return null;
      const data = await imageData.getData({ chunky: true });
      trace?.mark("getData");
      const bounds = sourceBounds || read;
      const right = bounds.right ?? bounds.left + bounds.width;
      const bottom = bounds.bottom ?? bounds.top + bounds.height;
      if (level > 0 || ![3, 4].includes(components) || data.length !== width * height * components ||
          bounds.left < read.left || bounds.top < read.top || right > read.right || bottom > read.bottom ||
          width !== right - bounds.left || height !== bottom - bounds.top) {
        throw Error(text("藏色需要原尺寸 RGB 像素。", "Native RGB pixels are required for color glaze."));
      }
      // Photoshop may trim transparent margins, including the entire output crop.
      const targetBounds = { left: Math.max(left, bounds.left), top: Math.max(top, bounds.top) };
      const crop = {
        x: targetBounds.left - bounds.left, y: targetBounds.top - bounds.top,
        width: Math.min(tile.right, right) - targetBounds.left,
        height: Math.min(tile.bottom, bottom) - targetBounds.top
      };
      if (crop.width <= 0 || crop.height <= 0) return null;
      // Own the fallback bytes across imageData.dispose and asynchronous writes.
      let owned = data;
      if (channel && !channel.disabled) {
        try { owned = data.slice(); }
        catch { channel.close(); } // Compute synchronously before disposing the borrowed pixels.
      }
      const input = { data: owned, width, height, components, crop, fullWidth, fullHeight,
        attention, originX: bounds.left, originY: bounds.top };
      trace?.mark("ownInput");
      const remote = channel?.run(input, settings, layers.length, trace);
      const local = remote ? null : renderGlazeTile(input, settings, null, trace);
      return { input, targetBounds, remote, local };
    } finally {
      imageData.dispose();
    }
  }
  async function flush() {
    const { job, fraction } = queue.shift();
    if (job) {
      const { input, targetBounds, remote, local } = job;
      const { crop } = input;
      trace?.mark("dispatch");
      const poll = remote && setInterval(() => { if (execution.isCancelled) channel.close(); }, 100);
      let result;
      try { result = local || await remote; }
      finally { if (poll) clearInterval(poll); }
      checkCancelled(execution);
      trace?.mark("workerWait");
      const buffers = result || renderGlazeTile(input, settings, null, trace);
      if (!remote || !result) trace?.add("hostTiles", 1);
      for (const [index, buffer] of buffers.entries()) {
        checkCancelled(execution);
        const pixels = await imaging.createImageDataFromBuffer(buffer, {
          width: crop.width, height: crop.height, components: 4, chunky: true, colorSpace: "RGB", colorProfile: STANDARD_PIXEL_COLOR_PROFILE
        });
        trace?.mark("createImageData");
        try {
          await imaging.putPixels({ documentID, layerID: layers[index].id, imageData: pixels, targetBounds, replace: false });
          trace?.mark("putPixels");
        } finally {
          pixels.dispose();
        }
      }
    }
    execution.reportProgress?.({ value: fraction });
    if (fraction < 1) onProgress?.(fraction);
  }
  try {
    for (let top = 0; top < fullHeight; top += side) {
      for (let left = 0; left < fullWidth; left += side) {
        checkCancelled(execution);
        const tile = { left, top, right: Math.min(fullWidth, left + side), bottom: Math.min(fullHeight, top + side) };
        const job = await readTile(tile);
        const fraction = (top * fullWidth + (tile.bottom - top) * tile.right) / (fullWidth * fullHeight);
        queue.push({ job, fraction });
        while (queue.length >= (channel && !channel.disabled ? channel.size : 1)) await flush();
      }
    }
    while (queue.length) await flush();
  } finally {
    channel?.close();
  }
}

export async function applyColorGlaze(payload, { photoshop, app }, helpers) {
  const { core, action, constants, imaging } = photoshop;
  const trace = renderTrace(payload.diagnostics);
  const settings = normalizeGlaze(payload.settings);
  const specs = glazeLayers(settings);
  if (!specs.length) throw Error(text("请至少开启一个有强度的区域。", "Enable a tone range with nonzero strength."));
  const name = text("像素起子 · 绘画藏色", "PixelRunner · Color Glaze");
  return core.executeAsModal(async execution => {
    const doc = app.activeDocument;
    const info = getDocumentInfo(doc, constants);
    if (!doc || info.documentId !== payload.documentId || info.width !== payload.width || info.height !== payload.height) {
      throw Error(text("文档或尺寸已变化，请刷新预览。", "The document or its size changed. Refresh the preview."));
    }
    await assertColorGlazeFormat(info, action);
    trace?.mark("document");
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
      trace?.mark("layersGroup");
      await writeTiles(imaging, info, layers, settings, payload.attention, execution, helpers.onProgress, trace);
      helpers.onProgress?.(1);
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
      trace?.mark("visibilityMask");
      commit = true;
      return { ok: true, groupId: group.id, layerCount: layers.length, ...(trace && { timings: trace.values }) };
    } finally {
      await execution.hostControl.resumeHistory(history, commit);
      trace?.mark("history");
    }
  }, { commandName: name });
}
