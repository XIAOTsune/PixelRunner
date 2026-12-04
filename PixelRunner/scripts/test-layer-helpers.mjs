import assert from "node:assert/strict";
import {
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
      const stamped = makeLayer(name || "Stamped", "pixel");
      return {
        id: 99,
        name,
        activeLayers: [stamped],
        async close() {}
      };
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
          doc.selection = null;
          results.push({});
          continue;
        }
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

  return { photoshop, app, document: doc, commands, findLayer };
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

console.log("Layer helper tests passed.");
