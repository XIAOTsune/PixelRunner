import { findInpaintingCandidates, INPAINT_SIZE, makeInpaintingInput, packInpaintingPatch } from "./inpainting.js";
import { createSkinRetouchWebGlModel, unpackSkinRetouchWeights } from "./webgl-model.js";

const MODEL_ASSETS = "assets/skin-retouch/ai/";
const MODEL_FILES = ["skin-smooth-512-gpu", "skin-blemish-768-gpu"];
const REPAIR_MODEL = "skin-inpaint-128-gpu";
let runtime;
let inference = Promise.resolve();

async function readAsset(base, name, signal) {
  const url = new URL(name, base).href;
  try {
    const response = await fetch(url, { signal });
    if (response.ok) return await response.arrayBuffer();
  } catch {
    // Custom WebView schemes may expose same-origin package resources through XHR only.
  }
  if (signal?.aborted) throw signal.reason;
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.responseType = "arraybuffer";
    xhr.timeout = 15000;
    const abort = () => xhr.abort();
    const fail = () => reject(new Error(`Skin retouch AI asset unavailable: ${name}`));
    xhr.onload = () => {
      if ((xhr.status === 0 || xhr.status === 200) && xhr.response?.byteLength) resolve(xhr.response);
      else fail();
    };
    xhr.onerror = xhr.ontimeout = xhr.onabort = fail;
    xhr.onloadend = () => signal?.removeEventListener("abort", abort);
    signal?.addEventListener("abort", abort, { once: true });
    xhr.send();
  });
}

async function loadRuntime(base) {
  const previous = window.regeneratorRuntime;
  try {
    const script = document.createElement("script");
    script.src = new URL("tf.min.js", base).href;
    await new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error("Skin retouch TensorFlow.js runtime unavailable"));
      };
      document.head.appendChild(script);
    });
    if (typeof window.PixelRunnerRetouchTf?.env !== "function") throw new Error("Unexpected skin retouch TensorFlow.js runtime");
    return window.PixelRunnerRetouchTf;
  } finally {
    if (previous === undefined) delete window.regeneratorRuntime;
    else window.regeneratorRuntime = previous;
    delete window.PixelRunnerRetouchTf;
  }
}

async function loadBackend(base) {
  const testCanvas = document.createElement("canvas");
  const gl = testCanvas.getContext("webgl2");
  const floatRenderTarget = gl?.getExtension("EXT_color_buffer_float");
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  if (!floatRenderTarget) throw new Error("WebGL2 float textures are unavailable");

  runtime ||= loadRuntime(base).catch((error) => {
    runtime = null;
    throw error;
  });
  const tf = await runtime;
  tf.env().set("WEBGL_VERSION", 2);
  tf.env().set("WEBGL_CONV_IM2COL", false);
  tf.env().set("WEBGL_DELETE_TEXTURE_THRESHOLD", 128 * 1024 * 1024);
  if (!await tf.setBackend("webgl")) throw new Error("WebGL2 inference is unavailable");
  if (!tf.env().getBool("WEBGL_RENDER_FLOAT32_ENABLED")) {
    tf.removeBackend("webgl");
    throw new Error("WebGL2 float inference is unavailable");
  }
  return tf;
}

function makeImageCrop(source, crop, size) {
  const original = document.createElement("canvas");
  const resized = document.createElement("canvas");
  original.width = source.width;
  original.height = source.height;
  resized.width = resized.height = size;
  try {
    original.getContext("2d").putImageData(source, 0, 0);
    const ctx = resized.getContext("2d", { willReadFrequently: true });
    const { left, top, edge, width = edge, height = edge } = crop;
    ctx.drawImage(original, left, top, width, height, 0, 0, size, size);
    return ctx.getImageData(0, 0, size, size).data;
  } finally {
    original.width = original.height = resized.width = resized.height = 0;
  }
}

function makeRgbCrop(source, crop, size) {
  const data = makeImageCrop(source, crop, size);
  const rgb = new Float32Array(size * size * 3);
  for (let i = 0; i < size * size; i += 1) {
    rgb[i * 3] = data[i * 4] / 255;
    rgb[i * 3 + 1] = data[i * 4 + 1] / 255;
    rgb[i * 3 + 2] = data[i * 4 + 2] / 255;
  }
  return rgb;
}

export function getNeuralCrop(source, box) {
  const edge = Math.min(source.width, source.height, Math.ceil(Math.max(box.width, box.height) * 1.32));
  if (edge < 64 || edge < Math.max(box.width, box.height)) return null;
  const left = Math.round(Math.max(0, Math.min(source.width - edge, box.x + (box.width - edge) / 2)));
  const top = Math.round(Math.max(0, Math.min(source.height - edge, box.y + (box.height - edge) / 2)));
  return { left, top, edge };
}

export function analyzeNeuralSkinRetouch(source, crop, isCurrent, options = {}) {
  // The isolated TF.js backend belongs to a single analysis until it is disposed.
  // A new selection can queue immediately while a cancelled GPU readback drains.
  const task = inference.then(() => analyze(source, crop, isCurrent, options));
  inference = task.catch(() => {});
  return task;
}

async function analyze(source, crop, isCurrent, options) {
  const { signal, readRepairSource, onMetrics } = options;
  const current = () => !signal?.aborted && isCurrent();
  if (!current()) return null;
  const base = new URL(MODEL_ASSETS, options.assetBase || document.baseURI);
  const started = performance.now();
  const tf = await loadBackend(base);
  onMetrics?.({ phase: "backend", milliseconds: performance.now() - started });

  async function loadModel(name) {
    const start = performance.now();
    const [json, compressed] = await Promise.all([
      readAsset(base, `${name}.json`, signal),
      readAsset(base, `${name}.bin`, signal)
    ]);
    if (!current()) return null;
    const graph = JSON.parse(new TextDecoder().decode(json));
    const fetched = performance.now();
    const bytes = unpackSkinRetouchWeights(graph, compressed);
    const decoded = performance.now();
    const model = createSkinRetouchWebGlModel(tf, graph, bytes);
    onMetrics?.({
      name, phase: "load", bytes: compressed.byteLength, decodedBytes: bytes.byteLength,
      fetchMs: fetched - start, unpackMs: decoded - fetched, tensorMs: performance.now() - decoded,
      memory: tf.memory()
    });
    return model;
  }

  async function runModel(model, input, name) {
    const start = performance.now();
    const values = await model.run(input);
    if (values.some((value) => !Number.isFinite(value))) throw new Error("Non-finite skin retouch model output");
    onMetrics?.({ name, phase: "infer", milliseconds: performance.now() - start, memory: tf.memory() });
    return values;
  }

  const maps = [];
  try {
    for (const name of MODEL_FILES) {
      if (!current()) return null;
      const model = await loadModel(name);
      if (!model) return null;
      try {
        const [, size] = model.inputShape;
        const values = await runModel(model, makeRgbCrop(source, crop, size), name);
        maps.push({ data: values, size });
      } finally {
        model.dispose();
      }
    }
    if (!current()) return null;
    const repairs = [];
    const candidates = findInpaintingCandidates(maps[1], crop, source, options);
    if (candidates.length && readRepairSource) {
      let model;
      try {
        model = await loadModel(REPAIR_MODEL);
        if (!model || !current()) return null;
        if (model.inputShape[1] !== INPAINT_SIZE || model.inputShape[3] !== 4) throw new Error("Invalid ABPN inpainting input");
        for (const candidate of candidates) {
          if (!current()) return null;
          try {
            const native = await readRepairSource(candidate);
            if (!current()) return null;
            const rgba = makeImageCrop(native.source, native.crop, INPAINT_SIZE);
            const prediction = await runModel(model, makeInpaintingInput(rgba, candidate.alpha), REPAIR_MODEL);
            if (!current()) return null;
            repairs.push(packInpaintingPatch(candidate, prediction));
          } catch (error) {
            if (!current()) return null;
            if (error.staleCapture) throw error;
            console.warn("[PixelRunner] Skin retouch inpainting crop failed", error);
          }
        }
      } catch (error) {
        if (!current()) return null;
        if (error.staleCapture) throw error;
        console.warn("[PixelRunner] Skin retouch inpainting unavailable", error);
      } finally {
        model?.dispose();
      }
    }
    return { crop, blend: maps[0], blemishes: maps[1], repairs, repairCount: candidates.length };
  } finally {
    const released = tf.memory();
    tf.removeBackend("webgl");
    tf.registerBackend("webgl", () => new tf.MathBackendWebGL(), 2);
    onMetrics?.({ phase: "release", memory: released, backend: tf.getBackend() || null });
  }
}

export function projectNeuralSkinRetouch(maps, source, target) {
  if (!maps) return null;
  const srcX = (source.bounds.right - source.bounds.left) / source.width;
  const srcY = (source.bounds.bottom - source.bounds.top) / source.height;
  const dstX = target.width / (target.bounds.right - target.bounds.left);
  const dstY = target.height / (target.bounds.bottom - target.bounds.top);
  const { left, top, edge } = maps.crop;
  return {
    blend: maps.blend,
    blemishes: maps.blemishes,
    left: (source.bounds.left + left * srcX - target.bounds.left) * dstX,
    top: (source.bounds.top + top * srcY - target.bounds.top) * dstY,
    width: edge * srcX * dstX,
    height: edge * srcY * dstY,
    repairs: maps.repairs?.map((patch) => ({
      ...patch,
      left: (source.bounds.left + patch.left * srcX - target.bounds.left) * dstX,
      top: (source.bounds.top + patch.top * srcY - target.bounds.top) * dstY,
      width: patch.width * srcX * dstX,
      height: patch.height * srcY * dstY
    }))
  };
}
