import assert from "node:assert/strict";
import {
  analyzeDetailTransferStack,
  findVisibleTopObservationLayers,
  isObservationLayerName,
  runToolActionByName
} from "../src/host/photoshop/tool-actions.js";

function createMockPhotoshop({ mode = "RGBColorMode", bitsPerChannel = 8, hasSelection = false } = {}) {
  let nextId = 200;
  const commands = [];

  function makeLayer(name, kind = "pixel", extra = {}) {
    return {
      id: ++nextId,
      name,
      kind,
      visible: true,
      allLocked: false,
      isClippingMask: false,
      opacity: 100,
      blendMode: "normal",
      labelColor: "none",
      hasBlackMask: false,
      layers: null,
      async move(targetLayer, placement) {
        if (placement !== "placeBefore" || !targetLayer) return;
        const topIdx = doc.layers.findIndex((l) => l.id === targetLayer.id);
        if (topIdx >= 0) {
          const curIdx = doc.layers.findIndex((l) => l.id === this.id);
          if (curIdx >= 0) {
            doc.layers.splice(curIdx, 1);
            const nextIdx = doc.layers.findIndex((l) => l.id === targetLayer.id);
            doc.layers.splice(nextIdx, 0, this);
          }
          return;
        }
        for (const group of doc.layers) {
          if (Array.isArray(group.layers)) {
            const tIdx = group.layers.findIndex((l) => l.id === targetLayer.id);
            const cIdx = group.layers.findIndex((l) => l.id === this.id);
            if (tIdx >= 0 && cIdx >= 0) {
              group.layers.splice(cIdx, 1);
              const nextTIdx = group.layers.findIndex((l) => l.id === targetLayer.id);
              group.layers.splice(nextTIdx, 0, this);
            }
          }
        }
      },
      async sendToBack() {},
      async duplicate(targetDoc) {
        const copy = makeLayer(this.name, this.kind);
        targetDoc.layers.unshift(copy);
        targetDoc.activeLayers = [copy];
        return copy;
      },
      ...extra
    };
  }

  const baseLayer = makeLayer("Background", "pixel");
  const duplicateSnapshots = [];
  const openTempDocs = new Set();
  const doc = {
    id: 1,
    name: "Retouch.psd",
    width: 1600,
    height: 2000,
    resolution: 72,
    bitsPerChannel,
    mode,
    selection: hasSelection ? { bounds: { left: 0, top: 0, right: 100, bottom: 100 } } : null,
    layers: [baseLayer],
    activeLayers: [baseLayer],
    async createLayer({ name, blendMode, opacity }) {
      const layer = makeLayer(name || "Layer", "pixel", {
        blendMode: blendMode || "normal",
        opacity: opacity ?? 100
      });
      doc.layers.unshift(layer);
      doc.activeLayers = [layer];
      return layer;
    },
    async createLayerGroup({ name, fromLayers }) {
      const group = makeLayer(name, "group", { layers: [...fromLayers] });
      const ids = new Set(fromLayers.map((l) => l.id));
      doc.layers = doc.layers.filter((l) => !ids.has(l.id));
      doc.layers.unshift(group);
      doc.activeLayers = [group];
      return group;
    },
    async duplicate(name) {
      duplicateSnapshots.push({
        name,
        visibleLayerNames: doc.layers.filter((l) => l.visible !== false).map((l) => l.name),
        openTempDocsAtCreate: openTempDocs.size
      });
      const stamped = makeLayer(name || "Stamped", "pixel");
      const tempDoc = {
        id: ++nextId,
        name,
        activeLayers: [stamped],
        async close() {
          openTempDocs.delete(tempDoc.id);
        }
      };
      openTempDocs.add(tempDoc.id);
      return tempDoc;
    }
  };

  function findLayer(id, list = doc.layers) {
    for (const layer of list) {
      if (layer.id === id) return layer;
      if (Array.isArray(layer.layers)) {
        const found = findLayer(id, layer.layers);
        if (found) return found;
      }
    }
    return null;
  }

  const app = { activeDocument: doc };
  const action = {
    async batchPlay(descriptors) {
      const results = [];
      for (const desc of descriptors) {
        commands.push(desc);
        const obj = desc._obj;

        if (obj === "set" && Array.isArray(desc._target) && desc._target[0]?._ref === "channel" && desc._target[0]?._property === "selection") {
          if (doc.selection?.load) doc.selection.bounds = null;
          else doc.selection = null;
          results.push({});
          continue;
        }
        if (obj === "groupEvent" && !doc.ignoreClip) doc.activeLayers[0].isClippingMask = true;
        if (obj === "select") {
          const target = Array.isArray(desc._target) ? desc._target[0] : desc._target;
          if (target && target._ref === "layer" && target._id) {
            const found = findLayer(target._id);
            if (found) doc.activeLayers = [found];
          }
          results.push({});
          continue;
        }
        if (obj === "duplicate") {
          const active = doc.activeLayers[0];
          const copy = makeLayer(desc.name || `${active.name} copy`, active.kind);
          doc.layers.unshift(copy);
          doc.activeLayers = [copy];
          results.push({ id: copy.id });
          continue;
        }
        if (obj === "make" && desc.using && desc.using._obj === "adjustmentLayer") {
          const kind = desc.using.type && desc.using.type._obj;
          const layer = makeLayer(desc.using.name || kind, kind);
          doc.layers.unshift(layer);
          doc.activeLayers = [layer];
          results.push({ layerID: layer.id });
          continue;
        }
        if (obj === "make" && desc.using && desc.using._obj === "layer") {
          const layer = makeLayer(desc.using.name || "Layer", "pixel");
          doc.layers.unshift(layer);
          doc.activeLayers = [layer];
          results.push({ layerID: layer.id });
          continue;
        }
        if (obj === "make" && desc.at && desc.at._value === "mask" && desc.using && desc.using._value === "hideAll") {
          if (doc.activeLayers[0]) doc.activeLayers[0].hasBlackMask = true;
          results.push({});
          continue;
        }
        if (obj === "invert") {
          if (doc.activeLayers[0]) doc.activeLayers[0].hasBlackMask = true;
          results.push({});
          continue;
        }
        if (obj === "newPlacedLayer") {
          if (doc.activeLayers[0]) doc.activeLayers[0].kind = "smartObject";
          results.push({});
          continue;
        }
        if (obj === "delete") {
          const target = Array.isArray(desc._target) ? desc._target[0] : desc._target;
          const deleteId = target && target._id ? target._id : doc.activeLayers[0]?.id;
          if (deleteId) {
            doc.layers = doc.layers.filter((l) => l.id !== deleteId);
          }
          results.push({});
          continue;
        }
        if (obj === "mergeLayersNew") {
          const active = doc.activeLayers[0];
          const idx = active ? doc.layers.findIndex((l) => l.id === active.id) : -1;
          if (idx >= 0 && idx + 1 < doc.layers.length) {
            const below = doc.layers[idx + 1];
            doc.layers.splice(idx, 1);
            doc.activeLayers = [below];
          }
          results.push({});
          continue;
        }
        if (obj === "set" && desc.to && desc.to._obj === "layer") {
          const active = doc.activeLayers[0];
          if (active && desc.to.name) active.name = desc.to.name;
          if (active && desc.to.opacity) active.opacity = desc.to.opacity._value;
          if (active && desc.to.mode) active.blendMode = desc.to.mode._value;
          if (active && desc.to.color) active.labelColor = desc.to.color._value;
          results.push({});
          continue;
        }
        results.push({});
      }
      return results;
    }
  };

  const photoshop = {
    core: { async executeAsModal(fn) { return await fn(); } },
    action,
    constants: {
      BlendMode: { SOFTLIGHT: "softLight" },
      ElementPlacement: { PLACEBEFORE: "placeBefore" },
      SaveOptions: { DONOTSAVECHANGES: "doNotSaveChanges" }
    }
  };

  return { photoshop, app, document: doc, commands, findLayer, duplicateSnapshots };
}

// 1. Blemish & Tone check replaces B&W: red=-40 + S-curve + violet + single-instance toggle
{
  const ctx = createMockPhotoshop({ hasSelection: true });
  const res1 = await runToolActionByName({ action: "observerLayer" }, ctx);
  assert.equal(res1.ok, true);
  assert.equal(res1.toggled, false);
  assert.equal(res1.visible, true);
  assert.equal(ctx.document.selection, null);
  const bwSet = ctx.commands.find((c) => c._obj === "set" && c.to && c.to._obj === "blackAndWhite");
  assert.ok(bwSet, "must apply Blemish B&W preset");
  assert.equal(bwSet.to.red, -40);
  assert.equal(bwSet.to.yellow, 50);
  const curveSet = ctx.commands.find((c) => c._obj === "set" && c.to && c.to._obj === "curves");
  assert.ok(curveSet, "must apply contrast S-curve");
  assert.equal(curveSet.to.adjustment[0].curve.length, 5);
  assert.equal(ctx.document.layers[0].labelColor, "violet");
  assert.equal(findVisibleTopObservationLayers(ctx.document).length, 1);

  // Clicking again toggles visibility off instead of creating a duplicate
  const res2 = await runToolActionByName({ action: "observerLayer" }, ctx);
  assert.equal(res2.toggled, true);
  assert.equal(res2.visible, false);
  assert.equal(findVisibleTopObservationLayers(ctx.document).length, 0);

  // Clicking a third time toggles visibility back on
  const res3 = await runToolActionByName({ action: "observerLayer" }, ctx);
  assert.equal(res3.toggled, true);
  assert.equal(res3.visible, true);
  assert.equal(findVisibleTopObservationLayers(ctx.document).length, 1);
}

// 2. Color Cast check layer (Hue/Saturation +75) & single-instance toggle
{
  const ctx = createMockPhotoshop();
  const res = await runToolActionByName({ action: "colorCastObserverLayer" }, ctx);
  assert.equal(res.ok, true);
  assert.equal(res.toggled, false);
  assert.equal(res.visible, true);
  const hueSet = ctx.commands.find((c) => c._obj === "set" && c.to && c.to._obj === "hueSaturation");
  assert.ok(hueSet);
  assert.equal(hueSet.to.adjustment[0].saturation, 75);
  assert.equal(isObservationLayerName(res.layerName), true);

  const toggleOff = await runToolActionByName({ action: "colorCastObserverLayer" }, ctx);
  assert.equal(toggleOff.toggled, true);
  assert.equal(toggleOff.visible, false);
}

// 3. Clipping check layer (Threshold level=250) & single-instance toggle
{
  const ctx = createMockPhotoshop();
  const res = await runToolActionByName({ action: "clippingObserverLayer" }, ctx);
  assert.equal(res.ok, true);
  assert.equal(res.level, 250);
  const thrSet = ctx.commands.find((c) => c._obj === "set" && c.to && c.to._obj === "thresholdClassEvent");
  assert.ok(thrSet);
  assert.equal(thrSet.to.level, 250);
  assert.equal(isObservationLayerName(res.layerName), true);

  const toggleOff = await runToolActionByName({ action: "clippingObserverLayer" }, ctx);
  assert.equal(toggleOff.toggled, true);
  assert.equal(toggleOff.visible, false);
}

// 4. Neutral Gray resets default B&W brush colors
{
  const ctx = createMockPhotoshop();
  const res = await runToolActionByName({ action: "neutralGrayLayer" }, ctx);
  assert.equal(res.ok, true);
  assert.ok(ctx.commands.some((c) => c._obj === "reset" && c._target?.[0]?._property === "colors"));
}

// 5. Double Curves D&B: Luminosity blend mode + black masks + white foreground color ready
{
  const ctx = createMockPhotoshop();
  const res = await runToolActionByName({ action: "dodgeBurnCurves" }, ctx);
  assert.equal(res.ok, true);
  const dodge = ctx.findLayer(res.dodgeLayerId);
  const burn = ctx.findLayer(res.burnLayerId);
  assert.equal(dodge.blendMode, "luminosity");
  assert.equal(burn.blendMode, "luminosity");
  assert.equal(dodge.hasBlackMask, true);
  assert.equal(burn.hasBlackMask, true);
  assert.ok(ctx.commands.some((c) => c._obj === "reset" && c._target?.[0]?._property === "colors"));
  assert.ok(ctx.commands.some((c) => c._obj === "exchange" && c._target?.[0]?._property === "colors"));
}

// 6. Local High Pass Sharpen: hides active observer during stamp, restores after, Smart Object + High Pass + Soft Light + black mask
{
  const ctx = createMockPhotoshop();
  await runToolActionByName({ action: "observerLayer" }, ctx);
  const observer = ctx.document.layers[0];
  assert.equal(observer.visible, true);

  const res = await runToolActionByName({ action: "localHighPassSharpen", radius: 2.5 }, ctx);
  assert.equal(res.ok, true);
  assert.equal(res.smartObject, true);
  assert.equal(res.radius, 2.5);
  assert.equal(observer.visible, true, "Observation layer visibility must be restored after stamping");
  const sharpened = ctx.findLayer(res.layerId);
  assert.equal(sharpened.kind, "smartObject");
  assert.equal(sharpened.blendMode, "softLight");
  assert.equal(sharpened.hasBlackMask, true);
  assert.ok(ctx.commands.some((c) => c._obj === "highPass" && c.radius._value === 2.5));
}

// 7. Frequency Separation supports Median & Surface Blur methods
{
  const medianCtx = createMockPhotoshop();
  const medianRes = await runToolActionByName({ action: "frequencySeparation", blurRadius: 8, blurMethod: "median" }, medianCtx);
  assert.equal(medianRes.ok, true);
  assert.equal(medianRes.blurMethod, "median");
  assert.ok(medianCtx.commands.some((c) => c._obj === "median" && c.radius._value === 8));

  const surfaceCtx = createMockPhotoshop();
  const surfaceRes = await runToolActionByName({ action: "frequencySeparation", blurRadius: 10, blurMethod: "surface" }, surfaceCtx);
  assert.equal(surfaceRes.ok, true);
  assert.equal(surfaceRes.blurMethod, "surface");
  assert.ok(surfaceCtx.commands.some((c) => c._obj === "surfaceBlur" && c.radius._value === 10 && c.threshold >= 12));
}

// 8. Detail Transfer: stack analysis, merged output (default), grouped output, 16-bit support, and error when no layer below
{
  const nestedStack = [
    { id: 1, name: "TopObserver", visible: true },
    {
      id: 2,
      name: "Group",
      visible: true,
      layers: [
        { id: 3, name: "AboveInGroup", visible: true },
        { id: 4, name: "AI Result", visible: true },
        { id: 5, name: "HiddenBelowInGroup", visible: false }
      ]
    },
    { id: 6, name: "OriginalPhoto", visible: true }
  ];
  const analyzed = analyzeDetailTransferStack(nestedStack, 4);
  assert.equal(analyzed.found, true);
  assert.deepEqual(analyzed.visibleLayersAbove.map((l) => l.id), [1, 3]);
  assert.equal(analyzed.hasVisibleBelow, true);

  const bottomOnly = analyzeDetailTransferStack([{ id: 1, name: "Top", visible: true }, { id: 2, name: "Bottom", visible: true }], 2);
  assert.equal(bottomOnly.hasVisibleBelow, false);

  // Reject when active layer has no visible original layers underneath
  const emptyBelowCtx = createMockPhotoshop();
  await assert.rejects(
    () => runToolActionByName({ action: "detailTransfer" }, emptyBelowCtx),
    /下方没有可见的原始图层/
  );

  // Merged output mode: hides top observer & AI layer appropriately, restores visibility, applies blur + applyImage + merge
  const mergedCtx = createMockPhotoshop();
  const aiLayer = await mergedCtx.document.createLayer({ name: "像素起子 AI 返图" });
  const topAdj = await mergedCtx.document.createLayer({ name: "调色层" });
  mergedCtx.document.activeLayers = [aiLayer];

  const mergedRes = await runToolActionByName({ action: "detailTransfer", blurRadius: 6, detailStrength: 85, outputMode: "merged" }, mergedCtx);
  assert.equal(mergedRes.ok, true);
  assert.equal(mergedRes.outputMode, "merged");
  assert.equal(mergedRes.blurRadius, 6);
  assert.equal(mergedRes.detailStrength, 85);
  assert.equal(mergedCtx.duplicateSnapshots.length, 2);
  assert.deepEqual(mergedCtx.duplicateSnapshots[0].visibleLayerNames, ["像素起子 AI 返图", "Background"]);
  assert.deepEqual(mergedCtx.duplicateSnapshots[1].visibleLayerNames, ["Background"]);
  assert.equal(topAdj.visible, true, "layers above AI layer must be restored");
  assert.equal(aiLayer.visible, true, "AI layer visibility must be restored");
  assert.equal(mergedCtx.commands.filter((c) => c._obj === "gaussianBlur" && c.radius._value === 6).length, 2);
  assert.ok(mergedCtx.commands.some((c) => c._obj === "applyImageEvent" && c.with.calculation._value === "subtract"));
  assert.ok(mergedCtx.commands.some((c) => c._obj === "mergeLayersNew"));
  const resultLayer = mergedCtx.findLayer(mergedRes.resultLayerId);
  assert.ok(resultLayer);
  assert.equal(resultLayer.name, "细节迁移");
  assert.equal(mergedCtx.document.layers.indexOf(resultLayer), mergedCtx.document.layers.indexOf(aiLayer) - 1, "merged detail transfer layer sits directly above AI layer");

  // Grouped output mode on 16-bit document
  const groupedCtx = createMockPhotoshop({ bitsPerChannel: 16 });
  const aiLayer16 = await groupedCtx.document.createLayer({ name: "AI Layer 16" });
  groupedCtx.document.activeLayers = [aiLayer16];
  const groupedRes = await runToolActionByName({ action: "detailTransfer", blurRadius: 4, detailStrength: 90, outputMode: "grouped" }, groupedCtx);
  assert.equal(groupedRes.ok, true);
  assert.equal(groupedRes.outputMode, "grouped");
  assert.equal(groupedRes.frequencyMethod, "addInverted16");
  const groupLayer = groupedCtx.findLayer(groupedRes.groupId);
  assert.ok(groupLayer && groupLayer.kind === "group");
  assert.equal(groupLayer.name, "细节迁移组");
  const highLayer = groupedCtx.findLayer(groupedRes.highLayerId);
  assert.equal(highLayer.blendMode, "linearLight");
  assert.equal(highLayer.opacity, 90);

  // 9. Blend Match + Detail Transfer together: target layer carries a feather user mask (hasUserMask: true)
  //    Must copy mask via load-selection -> revealSelection (never `_obj: "duplicate"` channel `to: layer`),
  //    close tempDocAi before creating tempDocOrig, honor explicit payload.layerId, and restore RGB channel.
  const maskedCtx = createMockPhotoshop();
  const blendLayer = await maskedCtx.document.createLayer({ name: "像素起子 对齐与校色 - AI 返图" });
  blendLayer.hasUserMask = true;
  const decoyTopLayer = await maskedCtx.document.createLayer({ name: "无关顶层" });
  maskedCtx.document.activeLayers = [decoyTopLayer];

  const maskedRes = await runToolActionByName(
    { action: "detailTransfer", blurRadius: 5, detailStrength: 100, outputMode: "merged", layerId: blendLayer.id },
    maskedCtx
  );
  assert.equal(maskedRes.ok, true);
  assert.equal(maskedRes.sourceLayerId, blendLayer.id, "explicit layerId targets Blend Match result layer");
  assert.equal(maskedRes.maskInherited, true, "feather mask from Blend Match is inherited safely");
  assert.equal(maskedCtx.duplicateSnapshots.length, 2);
  assert.equal(maskedCtx.duplicateSnapshots[0].openTempDocsAtCreate, 0);
  assert.equal(
    maskedCtx.duplicateSnapshots[1].openTempDocsAtCreate,
    0,
    "tempDocAi must be closed before creating tempDocOrig to avoid peak memory spikes"
  );
  assert.equal(
    maskedCtx.commands.some((c) => c._obj === "duplicate" && Array.isArray(c._target) && c._target.some((t) => t._value === "mask")),
    false,
    "must never execute crash-prone batchPlay duplicate of mask channel to layer"
  );
  assert.ok(
    maskedCtx.commands.some((c) => c._obj === "set" && c.to && !Array.isArray(c.to) && c.to._ref === "channel" && c.to._value === "mask"),
    "loads mask selection with single-object channel reference"
  );
  assert.ok(
    maskedCtx.commands.some((c) => c._obj === "make" && c.using && c.using._value === "revealSelection"),
    "creates copied mask via revealSelection"
  );
  const lastSelectChannel = [...maskedCtx.commands].reverse().find(
    (c) => c._obj === "select" && Array.isArray(c._target) && c._target[0]?._ref === "channel"
  );
  assert.equal(lastSelectChannel?._target[0]?._value, "RGB", "restores composite RGB channel after copying mask");
}

// Clipped output is isolated from input and does not use Apply Image or merge.
for (const bits of [8, 16]) {
  const ctx = createMockPhotoshop({ bitsPerChannel: bits });
  const doc = ctx.document;
  doc.width = 552;
  doc.height = 42;
  const ai = await doc.createLayer({ name: "AI" });
  const observer = await doc.createLayer({ name: "Observer" });
  const writes = [];
  let disposed = 0, fail = false, matched = false;
  ctx.photoshop.imaging = {
    async getPixels({ layerID, sourceBounds, componentSize }) {
      assert.equal(componentSize, bits);
      assert.deepEqual(doc.layers.filter(l => l.visible).map(l => l.name), ["Background"]);
      if (layerID) assert.equal(layerID, ai.id);
      const { left, top, right, bottom } = sourceBounds;
      const width = right - left, height = bottom - top;
      const raw = bits === 8 ? new Uint8Array(width * height * 3) : new Uint16Array(width * height * 3);
      for (let i = 0; i < raw.length; i++) {
        const value = layerID || matched ? 120 : 120 + (Math.floor(i / 3) % 2 ? -7 : 7);
        raw[i] = bits === 8 ? value : value * 128;
      }
      return { sourceBounds, level: 0, imageData: { width, height, components: 3, colorProfile: "Native RGB",
        getData: async () => raw, dispose() { disposed++; } } };
    },
    async createImageDataFromBuffer(data, opts) {
      assert.equal(opts.colorProfile, "Native RGB");
      assert.equal(data.BYTES_PER_ELEMENT, bits / 8);
      assert.equal(data.length, opts.width * opts.height * 4);
      return { ...opts, dispose() { disposed++; } };
    },
    async putPixels({ layerID, targetBounds, imageData }) {
      assert.notEqual(layerID, ai.id);
      if (fail) throw Error("write failed");
      writes.push([layerID, targetBounds.left, targetBounds.top, imageData.width, imageData.height]);
    }
  };
  const request = { action: "detailTransfer", outputMode: "compensation", layerId: ai.id, detailStrength: 65,
    targetBounds: { left: 7, top: 4, right: 547, bottom: 40 } };
  const res = await runToolActionByName(request, ctx);
  const layer = ctx.findLayer(res.resultLayerId);
  assert.deepEqual(writes, [[layer.id, 7, 4, 512, 36], [layer.id, 519, 4, 28, 36]]);
  assert.equal(disposed, 6);
  assert.deepEqual(doc.layers.slice(0, 3), [observer, layer, ai]);
  assert.equal(layer.blendMode, "linearLight");
  assert.equal(layer.opacity, 65);
  assert.equal(layer.isClippingMask, true);
  assert.equal(ai.opacity, 100);
  assert.ok(ai.visible && observer.visible);
  assert.ok(ctx.commands.some(c => c._obj === "groupEvent"));
  assert.ok(!ctx.commands.some(c => ["mergeLayersNew", "applyImageEvent", "gaussianBlur"].includes(c._obj)));
  fail = true;
  await assert.rejects(runToolActionByName(request, ctx), /write failed/);
  assert.equal(disposed, 9);
  assert.ok(ai.visible && observer.visible && layer.visible);
  assert.equal(doc.layers.length, 4, "remove failed output");
  matched = true;
  assert.equal((await runToolActionByName(request, ctx)).skipped, true);
  assert.equal(doc.layers.length, 4, "no empty correction layer");
  matched = false;
  fail = false;
  doc.ignoreClip = true;
  await assert.rejects(runToolActionByName(request, ctx), /剪贴|clip/);
  assert.equal(doc.layers.length, 4, "do not leave an unclipped layer");
  doc.ignoreClip = false;
  ctx.photoshop.core.executeAsModal = fn => fn({ isCancelled: true });
  await assert.rejects(runToolActionByName(request, ctx), /取消|cancelled/);
  assert.equal(doc.layers.length, 4);
  assert.ok(ai.visible && observer.visible && layer.visible);
  ctx.photoshop.core.executeAsModal = fn => fn();
  doc.activeLayers = [ai];
  const bounds = { left: 12, top: 3, right: 34, bottom: 21 };
  doc.selection = { bounds };
  const manual = { action: "detailTransfer", outputMode: "compensation" };
  await assert.rejects(runToolActionByName(manual, ctx), /选区|selection/);
  assert.equal(doc.selection.bounds, bounds);
  let saved, loads = 0;
  doc.channels = { getByName(name) { assert.equal(name, saved); return { async remove() { saved = null; } }; } };
  doc.selection.save = async name => { saved = name; };
  doc.selection.load = async () => { doc.selection.bounds = bounds; loads++; };
  const selected = await runToolActionByName(manual, ctx);
  assert.deepEqual(writes.at(-1), [selected.resultLayerId, 12, 3, 22, 18]);
  assert.ok(ctx.commands.some(c => c.using?._value === "revealSelection"));
  assert.equal(loads, 2, "selection used for the mask, then restored");
  assert.equal(saved, null);
  assert.equal(doc.selection.bounds, bounds);
  ai.isClippingMask = true;
  await assert.rejects(runToolActionByName(request, ctx), /剪贴|unclipped/);
}

console.log("Layer helper tests passed.");
