import { renderDiagnostics, renderTrace } from "../shared/render-trace.js";
import { createRenderWorker } from "./render-worker.js";
import oilWorker from "./oil.worker.js";
import { bindCanvasViewport } from "./canvas-viewport.js";
import { renderOilPainting } from "./oil-renderer.js";
import { getFullBounds, imageDataToBlob, imageToImageData, loadImage, resolveCapturedImageSource } from "./effect-image.js";
import { stageBlobForPlacement } from "./placement-transfer.js";

const modules = (window.PixelRunnerModules = window.PixelRunnerModules || {});
const t = (key, params) => modules.i18n.t(`tools.oil.${key}`, params);
const allowed = () => modules.license.requireFeature("oilPainting");

async function capture(preview, trace) {
  const { callHost } = modules.runtime;
  const method = preview ? "photoshop.captureLicensedOilPaintingSource" : "photoshop.captureLicensedOilPaintingPreview";
  const captured = await callHost(method, [{
    expectedDocumentId: preview?.id, ignoreSelection: true, maxDimension: 1152,
    captureFormat: "png", allowChunkedTransfer: true, diagnostics: !!trace
  }], { timeoutMs: 180000 });
  trace?.mark("captureRoundTrip");
  if (trace) trace.values.capture = captured.timings;
  const resolved = await resolveCapturedImageSource(callHost, captured);
  trace?.mark("downloadAndBase64");
  try {
    const image = await loadImage(resolved.url);
    const id = Number(captured.documentId);
    const bounds = getFullBounds(captured, image.naturalWidth, image.naturalHeight);
    if (!id || (preview && (id !== preview.id || bounds.right !== preview.bounds.right ||
        bounds.bottom !== preview.bounds.bottom || image.naturalWidth !== bounds.right || image.naturalHeight !== bounds.bottom))) {
      throw new Error(t("changed"));
    }
    trace?.mark("decode");
    const source = imageToImageData(image);
    trace?.mark("imageData");
    return { id, bounds, source, historyId: captured.historyId };
  } finally {
    resolved.revoke();
  }
}

async function place(full, painting, style, trace) {
  const { callHost } = modules.runtime;
  const png = await imageDataToBlob(painting, "image/png", trace);
  if (trace) trace.values.outputBytes = png.size;
  const staged = await stageBlobForPlacement(callHost, png);
  trace?.mark("base64AndUpload");
  try {
    if (!allowed()) return false;
    const placed = await callHost("photoshop.placeLicensedOilPaintingResult", [{
      oilSource: { width: full.bounds.right, height: full.bounds.bottom, historyId: full.historyId }, diagnostics: !!trace,
      ...staged, mimeType: "image/png", targetDocumentId: full.id, sourceDocumentId: full.id,
      targetBounds: full.bounds, fitMode: "stretch", preserveCanvasBounds: true,
      anchorTransparentCanvas: true, preferTransformBounds: false, applyMask: false,
      opacity: 100, blendMode: "normal",
      layerName: `PixelRunner · ${modules.i18n.t("tools.cards.oilPainting.title")} · ${t(style)}`
    }], { timeoutMs: 180000 });
    trace?.mark("placeRoundTrip");
    if (trace) trace.values.placement = placed?.timings;
    return true;
  } finally {
    if (staged.transferId) {
      await callHost("bridge.releaseTransfer", [{ transferId: staged.transferId }]).catch(() => {});
    }
  }
}

function bindActions() {
  const el = id => modules.runtime.getById(id);
  const modal = el("oilPaintingModal");
  const canvas = el("oilCanvas"), status = el("oilStatus");
  const compare = el("oilCompare"), apply = el("oilApply"), recapture = el("oilRecapture");
  const enableViewport = bindCanvasViewport(suffix => el(`oil${suffix}`));
  const styles = [...modal.querySelectorAll("[data-oil-style]")];
  const colors = [...modal.querySelectorAll("[data-oil-color]")];
  const sliders = [...modal.querySelectorAll("[data-oil-param]")];
  const renderer = createRenderWorker(oilWorker);
  let cache = {};
  let style = "veil", colorMode = "original";
  let preview = null, painting = null, original = false;
  let generation = 0, timer = 0, open = false, applying = false;

  function message(text, error = false) {
    status.textContent = text;
    status.dataset.error = String(error);
  }

  function display() {
    const frame = original ? preview.source : painting;
    canvas.width = frame.width;
    canvas.height = frame.height;
    canvas.getContext("2d").putImageData(frame, 0, 0);
    compare.textContent = t(original ? "effect" : "compare");
  }

  function sync() {
    for (const button of styles) button.setAttribute("aria-pressed", String(button.dataset.oilStyle === style));
    for (const button of colors) button.setAttribute("aria-pressed", String(button.dataset.oilColor === colorMode));
    for (const slider of sliders) {
      const key = slider.dataset.oilParam;
      slider.parentElement.hidden = key === "colorStrength" && colorMode === "original";
      slider.parentElement.querySelector("output").value = `${slider.value}%`;
      slider.style.setProperty("--slider-pct", `${slider.value}%`);
    }
    for (const control of [...styles, ...colors, ...sliders, el("oilReset"), el("oilClose")]) control.disabled = applying;
    enableViewport(!!preview);
    compare.disabled = !painting;
    apply.disabled = !painting || applying;
  }

  async function render(source, job, trace) {
    const params = { style, colorMode };
    for (const slider of sliders) params[slider.dataset.oilParam] = Number(slider.value);
    const update = progress => message(t("painting", { percent: Math.floor(progress * 100) }));
    const pixels = await renderer.run(source, params, update, !applying, trace);
    if (job !== generation) throw new Error("Superseded");
    if (pixels) return new ImageData(pixels, source.width, source.height);
    if (trace) trace.values.fallback = true;
    const result = await renderOilPainting(source, params, async progress => {
      update(progress);
      await new Promise(resolve => setTimeout(resolve, 0));
      if (job !== generation) throw new Error("Superseded");
    }, applying ? null : cache, trace);
    return new ImageData(result.data, result.width, result.height);
  }

  function schedule(delay = 130) {
    if (!preview || applying) return sync();
    clearTimeout(timer);
    renderer.cancel();
    const job = ++generation;
    painting = null;
    sync();
    message(t("painting", { percent: 0 }));
    timer = setTimeout(async () => {
      try {
        const result = await render(preview.source, job);
        if (job !== generation) return;
        painting = result;
        original = false;
        display();
        message(t("ready", { size: `${result.width}×${result.height}`, full: `${preview.bounds.right}×${preview.bounds.bottom}` }));
      } catch (error) {
        if (job === generation) message(error.message, true);
      } finally {
        if (job === generation) sync();
      }
    }, delay);
  }

  function clear() {
    generation++;
    renderer.dispose();
    cache = {};
    clearTimeout(timer);
    painting = preview = null;
    canvas.width = canvas.height = 1;
    recapture.disabled = false;
    sync();
  }

  async function readPreview() {
    if (applying || !allowed()) return;
    clear();
    if (!modules.runtime.isPluginRuntime()) return message(t("unavailable"), true);
    const job = generation;
    recapture.disabled = true;
    message(t("capture"));
    try {
      const result = await capture();
      if (job !== generation) return;
      recapture.disabled = false;
      preview = result;
      original = true;
      display();
      schedule(0);
    } catch (error) {
      if (job !== generation) return;
      recapture.disabled = false;
      message(error.message, true);
    }
  }

  apply.addEventListener("click", async () => {
    if (!painting || applying || !allowed()) return;
    const trace = renderTrace(renderDiagnostics());
    applying = true;
    recapture.disabled = true;
    sync();
    try {
      message(t("capture"));
      const full = await capture(preview, trace);
      const output = await render(full.source, generation, trace);
      trace?.mark("outputImageData");
      message(t("placing"));
      if (await place(full, output, style, trace)) message(t("done", { full: `${output.width}×${output.height}` }));
    } catch (error) {
      message(error.message, true);
    } finally {
      if (trace) console.info("[render/oil]", { ...trace.values, clickMs: trace.total() });
      applying = recapture.disabled = false;
      sync();
    }
  });
  for (const button of styles) button.addEventListener("click", () => {
    style = button.dataset.oilStyle;
    schedule(0);
  });
  for (const button of colors) button.addEventListener("click", () => {
    colorMode = button.dataset.oilColor;
    schedule(0);
  });
  for (const slider of sliders) slider.addEventListener("input", () => schedule(slider.dataset.oilParam === "amount" ? 40 : 130));
  el("oilReset").addEventListener("click", () => {
    colorMode = "original";
    for (const slider of sliders) slider.value = slider.defaultValue;
    schedule(0);
  });
  compare.addEventListener("click", () => { original = !original; display(); });
  recapture.addEventListener("click", readPreview);
  function openModal() {
    if (open || !allowed()) return;
    open = true;
    modules.workspace.setModalOpen(modal.id, true);
    void readPreview();
  }
  function close() {
    if (!open || applying) return;
    open = false;
    clear();
    modules.workspace.setModalOpen(modal.id, false);
  }
  el("oilClose").addEventListener("click", close);
  el("oilBackdrop").addEventListener("click", close);
  document.addEventListener("keydown", event => { if (event.key === "Escape") close(); });
  return openModal;
}

modules.oilPainting = { bindActions };
