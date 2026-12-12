// Static images only. The two RGBA samples are already in the WebView for preview.
const folder = "assets/face-landmarker/";
// Keep in sync with the pinned assets and their checksums in test-blend-match.
const assetSizes = { "vision_wasm_internal.wasm": 14754812, "face_landmarker.task": 3758596 };
let pending;

function loadScript() {
  if (window.createPixelRunnerFaceDetector) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = folder + "vision.js";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("face-runtime-unavailable"));
    document.head.appendChild(script);
  });
}

async function readAsset(name, callHost) {
  try {
    const response = await fetch(folder + name);
    if (!response.ok && response.status !== 0) throw new Error("local-fetch-unavailable");
    const data = new Uint8Array(await response.arrayBuffer());
    if (data.length !== assetSizes[name]) throw new Error("face-asset-size");
    return data;
  } catch (error) {
    // Some hosts can render plugin:/ scripts but cannot fetch local binary files.
    if (!callHost) throw error;
    const data = new Uint8Array(assetSizes[name]);
    let offset = 0;
    while (offset < data.length) {
      const part = await callHost("photoshop.runToolAction", [{
        action: "blendMatchFaceAsset", name, offset
      }], { timeoutMs: 10000 });
      if (part.size !== data.length) throw new Error("face-asset-size");
      const binary = atob(part.base64);
      if (binary.length !== Math.min(1024 * 1024, data.length - offset)) throw new Error("face-asset-read");
      for (let i = 0; i < binary.length; i++) data[offset++] = binary.charCodeAt(i);
    }
    return data;
  }
}

async function initialize(callHost) {
  const [wasm, model] = await Promise.all([
    readAsset("vision_wasm_internal.wasm", callHost),
    readAsset("face_landmarker.task", callHost),
    loadScript()
  ]);
  return window.createPixelRunnerFaceDetector(wasm, model);
}

function detect(detector, sample) {
  const { width, height, data } = sample;
  const image = new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width, height);
  return detector.detect(image).faceLandmarks.map(face =>
    face.flatMap(({ x, y }) => [Math.round(x * width * 100) / 100, Math.round(y * height * 100) / 100])
  );
}

export async function analyzeFaces(source, reference, callHost) {
  const start = performance.now();
  let timer;
  try {
    if (!pending) pending = initialize(callHost).catch(error => { pending = null; throw error; });
    const detector = await Promise.race([pending, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("face-init-timeout")), 12000);
    })]);
    const ready = performance.now();
    const targets = detect(detector, reference);
    const faces = targets.length ? detect(detector, source) : [];
    return {
      source: faces, reference: targets,
      loadMs: Math.round(ready - start), detectMs: Math.round(performance.now() - ready)
    };
  } finally {
    clearTimeout(timer);
  }
}
