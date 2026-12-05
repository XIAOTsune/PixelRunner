import { createSkinRetouchWebGlModel } from "./webgl-model.js";

const MODEL_ASSETS = "assets/skin-retouch/ai/";
const MODEL_FILES = ["skin-smooth-512-gpu", "skin-blemish-768-gpu"];
let runtime;

async function readAsset(base, name) {
  const url = new URL(name, base).href;
  try {
    const response = await fetch(url);
    if (response.ok) return await response.arrayBuffer();
  } catch {
    // Custom WebView schemes may expose same-origin package resources through XHR only.
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.responseType = "arraybuffer";
    xhr.timeout = 15000;
    const fail = () => reject(new Error(`Skin retouch AI asset unavailable: ${name}`));
    xhr.onload = () => {
      if ((xhr.status === 0 || xhr.status === 200) && xhr.response?.byteLength) resolve(xhr.response);
      else fail();
    };
    xhr.onerror = xhr.ontimeout = fail;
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

function makeRgbCrop(source, crop, size) {
  const original = document.createElement("canvas");
  const resized = document.createElement("canvas");
  original.width = source.width;
  original.height = source.height;
  resized.width = resized.height = size;
  try {
    original.getContext("2d").putImageData(source, 0, 0);
    const ctx = resized.getContext("2d", { willReadFrequently: true });
    const { left, top, edge } = crop;
    ctx.drawImage(original, left, top, edge, edge, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    const rgb = new Float32Array(size * size * 3);
    for (let i = 0; i < size * size; i += 1) {
      rgb[i * 3] = data[i * 4] / 255;
      rgb[i * 3 + 1] = data[i * 4 + 1] / 255;
      rgb[i * 3 + 2] = data[i * 4 + 2] / 255;
    }
    return rgb;
  } finally {
    original.width = original.height = resized.width = resized.height = 0;
  }
}

export function getNeuralCrop(source, box) {
  const edge = Math.min(source.width, source.height, Math.ceil(Math.max(box.width, box.height) * 1.32));
  if (edge < 64 || edge < Math.max(box.width, box.height)) return null;
  const left = Math.round(Math.max(0, Math.min(source.width - edge, box.x + (box.width - edge) / 2)));
  const top = Math.round(Math.max(0, Math.min(source.height - edge, box.y + (box.height - edge) / 2)));
  return { left, top, edge };
}

export async function analyzeNeuralSkinRetouch(source, crop, isCurrent) {
  const base = new URL(MODEL_ASSETS, document.baseURI);
  const graphs = await Promise.all(MODEL_FILES.map(async (name) => {
    const bytes = await readAsset(base, `${name}.json`);
    return JSON.parse(new TextDecoder().decode(bytes));
  }));
  if (!isCurrent()) return null;
  const tf = await loadBackend(base);
  const maps = [];
  try {
    for (const [index, name] of MODEL_FILES.entries()) {
      if (!isCurrent()) return null;
      const bytes = await readAsset(base, `${name}.bin`);
      if (!isCurrent()) return null;
      const model = createSkinRetouchWebGlModel(tf, graphs[index], bytes);
      try {
        const [, size] = model.inputShape;
        const values = await model.run(makeRgbCrop(source, crop, size));
        if (values.some((value) => !Number.isFinite(value))) throw new Error("Non-finite skin retouch model output");
        maps.push({ data: values, size });
      } finally {
        model.dispose();
      }
    }
    return { crop, blend: maps[0], blemishes: maps[1] };
  } finally {
    // Release reusable textures when the selected face has been analyzed.
    tf.removeBackend("webgl");
    tf.registerBackend("webgl", () => new tf.MathBackendWebGL(), 2);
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
    height: edge * srcY * dstY
  };
}
