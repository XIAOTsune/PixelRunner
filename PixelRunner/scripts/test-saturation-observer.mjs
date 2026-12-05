import assert from "node:assert/strict";
import { runToolActionByName } from "../src/host/photoshop/tool-actions.js";

function createMockPhotoshop({
  mode = "RGBColorMode",
  bitsPerChannel = 8,
  hasSelection = false,
  discardSettingsOnMake = false,
  rejectExplicitSet = false
} = {}) {
  let nextId = 100;
  const commands = [];
  const layerDescriptors = new Map();

  function makeLayer(name, kind = "pixel", extra = {}) {
    return {
      id: ++nextId,
      name,
      kind,
      visible: true,
      isClippingMask: false,
      layers: null,
      async move(targetLayer, placement) {
        moveLog.push({ layerId: this.id, targetId: targetLayer && targetLayer.id, placement });
        if (placement === "placeBefore" && targetLayer) {
          const topIdx = doc.layers.findIndex((l) => l.id === targetLayer.id);
          if (topIdx >= 0) {
            const curIdx = doc.layers.findIndex((l) => l.id === this.id);
            if (curIdx >= 0) {
              doc.layers.splice(curIdx, 1);
              const nextTargetIdx = doc.layers.findIndex((l) => l.id === targetLayer.id);
              doc.layers.splice(nextTargetIdx, 0, this);
            }
          }
          for (const maybeGroup of doc.layers) {
            if (Array.isArray(maybeGroup.layers)) {
              const tIdx = maybeGroup.layers.findIndex((l) => l.id === targetLayer.id);
              const cIdx = maybeGroup.layers.findIndex((l) => l.id === this.id);
              if (tIdx >= 0 && cIdx >= 0) {
                maybeGroup.layers.splice(cIdx, 1);
                const nextTIdx = maybeGroup.layers.findIndex((l) => l.id === targetLayer.id);
                maybeGroup.layers.splice(nextTIdx, 0, this);
              }
            }
          }
        }
      },
      ...extra
    };
  }

  const moveLog = [];
  const topExistingLayer = makeLayer("Top Grading Layer", "curves");
  const bottomSourceLayer = makeLayer("Background", "pixel");

  const doc = {
    id: 1,
    name: "Portrait.psd",
    width: 1200,
    height: 1600,
    resolution: 72,
    bitsPerChannel,
    mode,
    selection: hasSelection ? { bounds: { left: 10, top: 10, right: 200, bottom: 200 } } : null,
    layers: [topExistingLayer, bottomSourceLayer],
    activeLayers: [bottomSourceLayer],
    async createLayerGroup({ name, fromLayers }) {
      const group = makeLayer(name, "group", { layers: [...fromLayers] });
      const childIds = new Set(fromLayers.map((l) => l.id));
      doc.layers = doc.layers.filter((l) => !childIds.has(l.id));
      // Insert below existing top layer to verify moveLayerToDocumentTop works.
      doc.layers.splice(1, 0, group);
      doc.activeLayers = [group];
      return group;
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

        if (obj === "make" && desc.using && desc.using._obj === "adjustmentLayer") {
          const typeObj = desc.using.type && desc.using.type._obj;
          const layer = makeLayer(desc.using.name || typeObj, typeObj);
          // Insert right above currently active layer (below topExistingLayer).
          const activeIdx = doc.layers.findIndex((l) => l.id === doc.activeLayers[0]?.id);
          doc.layers.splice(activeIdx >= 0 ? activeIdx : 0, 0, layer);
          doc.activeLayers = [layer];
          layerDescriptors.set(layer.id, {
            id: layer.id,
            name: layer.name,
            adjustment: [!discardSettingsOnMake && desc.using.type.colorCorrection
              ? desc.using.type
              : { _obj: typeObj, presetKind: { _enum: "presetKindType", _value: "presetKindDefault" } }]
          });
          results.push({ layerID: layer.id });
          continue;
        }

        if (obj === "set" && desc.to && desc.to._obj === "selectiveColor") {
          const target = Array.isArray(desc._target) ? desc._target : [desc._target];
          const layerId = target.length === 1 && target[0]?._ref === "adjustmentLayer" ? target[0]._id : 0;
          if (!layerId || rejectExplicitSet) {
            results.push({ _obj: "error", result: -25920, message: "The command Set is not currently available." });
            continue;
          }
          // Only persist if the descriptor follows real Photoshop Action Manager schema!
          const validList = Array.isArray(desc.to.colorCorrection)
            && desc.to.colorCorrection.every((entry) =>
              entry._obj === "colorCorrection"
              && entry.colors && entry.colors._enum === "colors"
              && entry.black && entry.black._unit === "percentUnit"
            );
          if (validList && layerId) {
            layerDescriptors.set(layerId, {
              id: layerId,
              adjustment: [{
                _obj: "selectiveColor",
                presetKind: desc.to.presetKind,
                method: desc.to.method,
                colorCorrection: desc.to.colorCorrection
              }]
            });
          }
          results.push({});
          continue;
        }

        if (obj === "get") {
          const target = Array.isArray(desc._target) ? desc._target[0] : desc._target;
          const layerId = target && target._id;
          results.push(layerDescriptors.get(layerId) || {});
          continue;
        }

        if (obj === "ungroup") {
          const active = doc.activeLayers[0];
          if (active) active.isClippingMask = false;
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
        return await fn();
      }
    },
    action,
    constants: {
      ElementPlacement: {
        PLACEBEFORE: "placeBefore",
        PLACEAFTER: "placeAfter"
      }
    }
  };

  return { photoshop, app, document: doc, commands, moveLog };
}

// 1. Standard 8-bit RGB with active selection and non-top active layer
{
  const ctx = createMockPhotoshop({ bitsPerChannel: 8, hasSelection: true });
  const res = await runToolActionByName({ action: "saturationObserverLayer", layerName: "饱和度观察层" }, ctx);

  assert.equal(res.ok, true);
  assert.equal(res.selectiveApplied, true);
  assert.equal(res.selectiveVerified, true);
  assert.equal(res.selectiveMatchedCount, 9);
  assert.equal(res.selectiveMethod, "absolute");
  assert.equal(ctx.document.selection, null, "Active selection should be cleared before creating observation layers");

  assert.equal(ctx.commands.filter((c) => c._obj === "set" && c.to?._obj).length, 1,
    "Only the group color label uses Set on the normal creation path");
  const payload = ctx.commands.find((c) => c._obj === "make" && c.using?.type?._obj === "selectiveColor").using.type;
  assert.equal(payload.adjustment, undefined, "Must use colorCorrection key instead of adjustment");
  assert.equal(payload.method._enum, "correctionMethod");
  assert.equal(payload.method._value, "absolute");
  assert.equal(Array.isArray(payload.colorCorrection), true);
  assert.equal(payload.colorCorrection.length, 9);

  const expected = {
    reds: -100,
    yellows: -100,
    greens: -100,
    cyans: -100,
    blues: -100,
    magentas: -100,
    whites: 100,
    neutrals: 100,
    blacks: 100
  };
  for (const item of payload.colorCorrection) {
    assert.equal(item._obj, "colorCorrection");
    assert.equal(item.color, undefined, "Must use plural `colors` key, not `color`");
    assert.equal(item.colors._enum, "colors");
    assert.equal(item.black._unit, "percentUnit");
    assert.equal(item.cyan._unit, "percentUnit");
    assert.equal(item.magenta._unit, "percentUnit");
    assert.equal(item.yellow._unit, "percentUnit");
    assert.equal(item.black._value, expected[item.colors._value]);
  }

  // Group should be moved to top of document stack, with Curves above Selective Color
  assert.equal(ctx.document.layers[0].id, res.groupId, "Saturation check group must be placed at top of document");
  assert.equal(ctx.document.layers[0].layers[0].kind, "curves", "Curves layer should be above Selective Color inside group");
  assert.equal(ctx.document.layers[0].layers[1].kind, "selectiveColor", "Selective Color layer should be below Curves inside group");

  const hidden = await runToolActionByName({ action: "saturationObserverLayer" }, ctx);
  const shown = await runToolActionByName({ action: "saturationObserverLayer" }, ctx);
  assert.equal(hidden.groupId, res.groupId);
  assert.equal(hidden.visible, false);
  assert.equal(shown.groupId, res.groupId);
  assert.equal(shown.visible, true);
  assert.equal(ctx.commands.filter((c) => c._obj === "make").length, 2);
}

// 2. A host that creates the layer but silently ignores settings can retry by ID.
{
  const ctx = createMockPhotoshop({ bitsPerChannel: 16, discardSettingsOnMake: true });
  const res = await runToolActionByName({ action: "saturationObserverLayer" }, ctx);
  assert.equal(res.selectiveApplied, true);
  assert.equal(res.selectiveVerified, true);
  const selectiveSets = ctx.commands.filter((c) => c._obj === "set" && c.to && c.to._obj === "selectiveColor");
  assert.equal(selectiveSets.length, 1, "Retry only the explicit adjustment layer ID");
  assert.equal(selectiveSets[0]._target[0]._ref, "adjustmentLayer");
  assert.ok(selectiveSets[0]._target[0]._id > 0);
}

// 3. A rejected retry keeps the existing warning and never sends the invalid
// layer adjustment property Set that produces the Photoshop dialog.
{
  const ctx = createMockPhotoshop({ discardSettingsOnMake: true, rejectExplicitSet: true });
  const res = await runToolActionByName({ action: "saturationObserverLayer" }, ctx);
  assert.equal(res.selectiveApplied, false);
  assert.equal(res.selectiveVerified, false);
  const selectiveSets = ctx.commands.filter((c) => c._obj === "set" && c.to && c.to._obj === "selectiveColor");
  assert.equal(selectiveSets.length, 1);
  assert.equal(selectiveSets[0]._target[0]._ref, "adjustmentLayer");
  assert.match(res.message, /未能自动写入|could not be auto-applied/i);
}

// 4. Reject Grayscale and 32-bit documents cleanly
{
  const grayCtx = createMockPhotoshop({ mode: "GrayscaleMode" });
  await assert.rejects(
    () => runToolActionByName({ action: "saturationObserverLayer" }, grayCtx),
    /灰度|Grayscale/i
  );

  const bit32Ctx = createMockPhotoshop({ bitsPerChannel: 32 });
  await assert.rejects(
    () => runToolActionByName({ action: "saturationObserverLayer" }, bit32Ctx),
    /32 位|32-bit/i
  );
}

console.log("Saturation observer layer tests passed.");
