import { createSkinRetouchCache, renderSkinRetouch } from "./renderer.js";

let previewSource = null;
let previewSelection = null;
const cache = createSkinRetouchCache();

self.onmessage = ({ data: { id, kind, source, params, options } }) => {
  try {
    if (kind === "preview" && source) {
      previewSource = source;
      previewSelection = options.selectionMask;
    }
    const rendered = kind === "preview"
      ? renderSkinRetouch(previewSource, params, { ...options, selectionMask: previewSelection, cache })
      : renderSkinRetouch(source, params, options);
    const { effect, retouchedUnmasked, lowLayer, highLayer, effectiveMask, edgeGate } = rendered;
    const result = kind === "preview"
      ? { width: rendered.width, height: rendered.height, effect, effectiveMask, edgeGate }
      : { retouchedUnmasked, lowLayer, highLayer, effectiveMask };
    const transfer = [effect, retouchedUnmasked, lowLayer, highLayer].filter(Boolean).map((image) => image.data.buffer);
    transfer.push(effectiveMask.buffer);
    // The preview cache owns edgeGate, so structured clone must leave its buffer attached.
    self.postMessage({ id, result }, transfer);
  } catch (error) {
    self.postMessage({ id, error: error.message || String(error) });
  }
};
