import assert from "node:assert/strict";
import { runToolActionByName } from "../src/host/photoshop/tool-actions.js";

function createMockPhotoshop({ bitsPerChannel = 8, sourceKind = "pixel", failApplyImage = false } = {}) {
  let nextId = 10;
  const commands = [];
  const doc = {
    id: 1,
    name: "Portrait.psd",
    width: 1200,
    height: 1600,
    resolution: 72,
    bitsPerChannel,
    mode: "RGBColorMode",
    selection: null,
    layers: [],
    activeLayers: [],
    async createLayerGroup({ name, fromLayers }) {
      const groupId = ++nextId;
      const children = [...fromLayers];
      const group = {
        id: groupId,
        name,
        kind: "group",
        visible: true,
        layers: children,
        async move() {}
      };
      const childIds = new Set(children.map((l) => l.id));
      doc.layers = doc.layers.filter((l) => !childIds.has(l.id));
      doc.layers.unshift(group);
      doc.activeLayers = [group];
      return group;
    }
  };

  function makeLayer(name, kind = "pixel") {
    const layer = {
      id: ++nextId,
      name,
      kind,
      visible: true,
      allLocked: false,
      isClippingMask: false,
      opacity: 100,
      blendMode: "normal",
      async move() {},
      async sendToBack() {}
    };
    return layer;
  }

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

  const sourceLayer = makeLayer("Background", sourceKind);
  doc.layers.push(sourceLayer);
  doc.activeLayers = [sourceLayer];

  const app = { activeDocument: doc };
  const action = {
    async batchPlay(descriptors) {
      const results = [];
      for (const desc of descriptors) {
        commands.push(desc);
        const obj = desc._obj;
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
        if (obj === "make") {
          const layer = makeLayer(desc.using?.name || "Layer", "pixel");
          doc.layers.unshift(layer);
          doc.activeLayers = [layer];
          results.push({ id: layer.id });
          continue;
        }
        if (obj === "rasterizeLayer") {
          if (doc.activeLayers[0]) doc.activeLayers[0].kind = "pixel";
          results.push({});
          continue;
        }
        if (obj === "applyLocking") {
          const active = doc.activeLayers[0];
          if (active) active.allLocked = Boolean(desc.layerLocking?.protectAll);
          results.push({});
          continue;
        }
        if (obj === "groupEvent") {
          if (doc.activeLayers[0]) doc.activeLayers[0].isClippingMask = true;
          results.push({});
          continue;
        }
        if (obj === "ungroup") {
          if (doc.activeLayers[0]) doc.activeLayers[0].isClippingMask = false;
          results.push({});
          continue;
        }
        if (obj === "set") {
          assert.equal(desc.to?.locked, undefined, "must never use legacy set.locked");
          assert.equal(desc.to?.group, undefined, "must never use legacy set.group");
          const active = doc.activeLayers[0];
          if (active && desc.to?.name) active.name = desc.to.name;
          if (active && desc.to?.opacity) active.opacity = desc.to.opacity._value;
          if (active && desc.to?.mode) active.blendMode = desc.to.mode._value;
          results.push({});
          continue;
        }
        if (obj === "applyImageEvent") {
          const active = doc.activeLayers[0];
          if (active && active.kind !== "pixel") {
            results.push({ _obj: "error", result: -25920, message: "命令“应用图像”当前不可用" });
            continue;
          }
          if (failApplyImage) {
            results.push({ _obj: "error", result: -25920, message: "命令“应用图像”当前不可用" });
            continue;
          }
          results.push({});
          continue;
        }
        if (obj === "mergeLayersNew") {
          const active = doc.activeLayers[0];
          const idx = doc.layers.indexOf(active);
          if (idx >= 0 && doc.layers[idx + 1]) {
            const below = doc.layers[idx + 1];
            doc.layers.splice(idx, 1);
            doc.activeLayers = [below];
          }
          results.push({});
          continue;
        }
        results.push({});
      }
      return results;
    }
  };

  const photoshop = {
    core: {
      async executeAsModal(fn) {
        return fn();
      }
    },
    action,
    constants: {
      ElementPlacement: { PLACEBEFORE: "placeBefore" },
      SaveOptions: { DONOTSAVECHANGES: "doNotSaveChanges" }
    }
  };

  return { photoshop, app, document: doc, commands, findLayer };
}

// 1. 8-bit pixel layer uses Apply Image subtract scale=2 offset=128 + linearLight 100% + proper applyLocking & groupEvent
{
  const ctx = createMockPhotoshop({ bitsPerChannel: 8, sourceKind: "pixel" });
  const res = await runToolActionByName({ action: "frequencySeparation", blurRadius: 8, createColorAdjust: true }, ctx);
  assert.equal(res.ok, true);
  assert.equal(res.frequencyMethod, "subtract8");
  const applyCmd = ctx.commands.find((c) => c._obj === "applyImageEvent");
  assert.ok(applyCmd, "must invoke applyImageEvent");
  assert.equal(applyCmd.with.calculation._value, "subtract");
  assert.equal(applyCmd.with.scale, 2);
  assert.equal(applyCmd.with.offset, 128);
  assert.equal(applyCmd.with.preserveTransparency, true);
  assert.equal(applyCmd.with.to._ref[1]._name, `__PR_FS_LOW_${res.lowLayerId}__`);
  const highLayer = ctx.findLayer(res.highLayerId);
  assert.equal(highLayer.blendMode, "linearLight");
  assert.equal(highLayer.opacity, 100);
  const lowLayer = ctx.findLayer(res.lowLayerId);
  assert.equal(lowLayer.allLocked, true);
  assert.ok(ctx.commands.some((c) => c._obj === "applyLocking" && c.layerLocking.protectAll === true));
  assert.ok(ctx.commands.some((c) => c._obj === "groupEvent"));
}

// 2. 16-bit Smart Object automatically rasterizes and uses Add + Invert scale=2 offset=0
{
  const ctx = createMockPhotoshop({ bitsPerChannel: 16, sourceKind: "smartObject" });
  const res = await runToolActionByName({ action: "frequencySeparation", blurRadius: 12, createColorAdjust: false }, ctx);
  assert.equal(res.ok, true);
  assert.equal(res.frequencyMethod, "addInverted16");
  assert.ok(ctx.commands.some((c) => c._obj === "rasterizeLayer"), "Smart Object must be rasterized before blur/applyImage");
  const applyCmd = ctx.commands.find((c) => c._obj === "applyImageEvent");
  assert.equal(applyCmd.with.calculation._value, "add");
  assert.equal(applyCmd.with.invert, true);
  assert.equal(applyCmd.with.scale, 2);
  assert.equal(applyCmd.with.offset, 0);
}

// 3. When Apply Image fails (or on 32-bit), falls back to exact mathematical Invert + 50% Normal + Merge + Linear Light 100%
{
  const ctx = createMockPhotoshop({ bitsPerChannel: 8, sourceKind: "pixel", failApplyImage: true });
  const res = await runToolActionByName({ action: "frequencySeparation", blurRadius: 10, createColorAdjust: true }, ctx);
  assert.equal(res.ok, true);
  assert.equal(res.frequencyMethod, "layerBlendFallback");
  assert.ok(ctx.commands.some((c) => c._obj === "invert"), "fallback must invert duplicated low layer");
  assert.ok(ctx.commands.some((c) => c._obj === "set" && c.to?.opacity?._value === 50 && c.to?.mode?._value === "normal"), "fallback must blend inverted low at 50% normal");
  assert.ok(ctx.commands.some((c) => c._obj === "mergeLayersNew"), "fallback must merge down into high layer");
  const highLayer = ctx.findLayer(res.highLayerId);
  assert.equal(highLayer.blendMode, "linearLight");
  assert.equal(highLayer.opacity, 100);
}

console.log("Frequency separation tests passed.");
