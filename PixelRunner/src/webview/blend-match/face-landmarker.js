// Static images only. The two RGBA samples are already in the WebView for preview.
const folder = "assets/face-landmarker/";
// Keep in sync with the pinned assets and their checksums in test-blend-match.
const assetSizes = { "vision_wasm_internal.wasm": 14754812, "face_landmarker.task": 3758596 };
const FACE_INIT_TIMEOUT_MS = 25000;
const FACE_ASSET_CHUNK_TIMEOUT_MS = 15000;
let pending;
let scriptPending;

function loadScript() {
  if (typeof window.createPixelRunnerFaceDetector === "function") return Promise.resolve();
  if (scriptPending) return scriptPending;
  const loading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = folder + "vision.js";
    const timer = setTimeout(() => script.onerror(), FACE_INIT_TIMEOUT_MS);
    script.onload = () => {
      clearTimeout(timer);
      if (typeof window.createPixelRunnerFaceDetector === "function") {
        resolve();
      } else {
        script.remove?.();
        reject(new Error("face-runtime-unavailable"));
      }
    };
    script.onerror = () => {
      clearTimeout(timer);
      script.remove?.();
      reject(new Error("face-runtime-unavailable"));
    };
    document.head.appendChild(script);
  }).finally(() => {
    if (scriptPending === loading) scriptPending = null;
  });
  scriptPending = loading;
  return scriptPending;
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
      }], { timeoutMs: FACE_ASSET_CHUNK_TIMEOUT_MS });
      if (!part || part.size !== data.length || typeof part.base64 !== "string") throw new Error("face-asset-size");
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

export function resetFaceLandmarkerCache() {
  pending = null;
  scriptPending = null;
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
  const attempt = pending || (pending = initialize(callHost));
  try {
    const detector = await Promise.race([attempt, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("face-init-timeout")), FACE_INIT_TIMEOUT_MS);
    })]);
    const ready = performance.now();
    const targets = detect(detector, reference);
    const faces = targets.length ? detect(detector, source) : [];
    return {
      source: faces, reference: targets,
      loadMs: Math.round(ready - start), detectMs: Math.round(performance.now() - ready)
    };
  } catch (error) {
    if (pending === attempt) pending = null;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
