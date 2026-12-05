import { createFaceProtectionRegions } from "./face-protection.js";

let models;

async function loadModels() {
  const assets = new URL("assets/skin-retouch/", document.baseURI);
  const script = document.createElement("script");
  script.src = new URL("face-api.min.js", assets).href;
  await new Promise((resolve, reject) => {
    script.onload = resolve;
    script.onerror = () => reject(new Error("Face landmark runtime could not be loaded"));
    document.head.appendChild(script);
  });
  const api = window.faceapi;
  await api.tf.setBackend("cpu");
  await Promise.all([
    api.nets.tinyFaceDetector.loadFromUri(assets.href),
    api.nets.faceLandmark68TinyNet.loadFromUri(assets.href)
  ]);
  return api;
}

export async function detectSkinRetouchFaces(source) {
  if (Math.min(source.width, source.height) < 64) return [];
  models ||= loadModels();
  const canvas = document.createElement("canvas");
  let timeout;
  try {
    const api = await Promise.race([
      models,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Face landmark runtime timed out")), 3000);
      })
    ]);
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return [];
    ctx.putImageData(source, 0, 0);
    const detections = await api.detectAllFaces(canvas, new api.TinyFaceDetectorOptions({
      inputSize: 320,
      scoreThreshold: 0.42
    })).withFaceLandmarks(true);
    return detections.map(({ detection, landmarks }) => {
      const { x, y, width, height } = detection.box;
      return { box: { x, y, width, height }, regions: createFaceProtectionRegions(landmarks.positions) };
    });
  } catch (error) {
    console.warn("[PixelRunner] Face landmarks unavailable; keeping local contour protection", error);
    return [];
  } finally {
    clearTimeout(timeout);
    canvas.width = canvas.height = 0;
  }
}
