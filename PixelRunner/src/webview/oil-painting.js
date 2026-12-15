import { bindCanvasViewport } from "./canvas-viewport.js";
import { renderOilPainting } from "./oil-renderer.js";
import { getFullBounds, imageDataToBlob, imageToImageData, loadImage, resolveCapturedImageSource } from "./effect-image.js";
import { stageBlobForPlacement } from "./placement-transfer.js";

const modules = (window.PixelRunnerModules = window.PixelRunnerModules || {});
const t = (key, params) => modules.i18n.t(`tools.oil.${key}`, params);
const allowed = () => modules.license.requireFeature("oilPainting");

async function capture(preview) {
  const { callHost } = modules.runtime;
  const method = preview ? "photoshop.captureLicensedOilPaintingSource" : "photoshop.captureLicensedOilPaintingPreview";
  const captured = await callHost(method, [{
    expectedDocumentId: preview?.id, ignoreSelection: true, maxDimension: 1152,
    captureFormat: "png", allowChunkedTransfer: true
  }], { timeoutMs: 180000 });
  const resolved = await resolveCapturedImageSource(callHost, captured);
  try {
    const image = await loadImage(resolved.url);
    const id = Number(captured.documentId);
    const bounds = getFullBounds(captured, image.naturalWidth, image.naturalHeight);
    if (!id || (preview && (id !== preview.id || bounds.right !== preview.bounds.right ||
        bounds.bottom !== preview.bounds.bottom || image.naturalWidth !== bounds.right || image.naturalHeight !== bounds.bottom))) {
      throw new Error(t("changed"));
    }
    return { id, bounds, source: imageToImageData(image) };
  } finally {
    resolved.revoke();
  }
}

async function place(full, painting, style) {
  const { callHost } = modules.runtime;
  const staged = await stageBlobForPlacement(callHost, await imageDataToBlob(painting));
  try {
    if (!allowed()) return false;
    await callHost("photoshop.placeLicensedOilPaintingResult", [{
      ...staged, mimeType: "image/png", targetDocumentId: full.id, sourceDocumentId: full.id,
      targetBounds: full.bounds, fitMode: "stretch", preserveCanvasBounds: true,
      anchorTransparentCanvas: true, preferTransformBounds: false, applyMask: false,
      opacity: 100, blendMode: "normal",
      layerName: `PixelRunner · ${modules.i18n.t("tools.cards.oilPainting.title")} · ${t(style)}`
    }], { timeoutMs: 180000 });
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

  async function render(source, job) {
    const params = { style, colorMode };
    for (const slider of sliders) params[slider.dataset.oilParam] = Number(slider.value);
    const result = await renderOilPainting(source, params, async progress => {
      message(t("painting", { percent: Math.floor(progress * 100) }));
      await new Promise(resolve => setTimeout(resolve, 0));
      if (job !== generation) throw new Error("Superseded");
    });
    return new ImageData(result.data, result.width, result.height);
  }

  function schedule(delay = 130) {
    sync();
    if (!preview || applying) return;
    clearTimeout(timer);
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
    applying = true;
    recapture.disabled = true;
    sync();
    try {
      message(t("capture"));
      const full = await capture(preview);
      const output = await render(full.source, generation);
      message(t("placing"));
      if (await place(full, output, style)) message(t("done", { full: `${output.width}×${output.height}` }));
    } catch (error) {
      message(error.message, true);
    } finally {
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
  for (const slider of sliders) slider.addEventListener("input", () => schedule());
  el("oilReset").addEventListener("click", () => {
    colorMode = "original";
    for (const slider of sliders) slider.value = slider.defaultValue;
    schedule(0);
  });
  compare.addEventListener("click", () => { original = !original; display(); });
  recapture.addEventListener("click", readPreview);
  el("btnOpenOilPainting").addEventListener("click", () => {
    if (open || !allowed()) return;
    open = true;
    modules.workspace.setModalOpen(modal.id, true);
    void readPreview();
  });
  function close() {
    if (!open || applying) return;
    open = false;
    clear();
    modules.workspace.setModalOpen(modal.id, false);
  }
  el("oilClose").addEventListener("click", close);
  el("oilBackdrop").addEventListener("click", close);
  document.addEventListener("keydown", event => { if (event.key === "Escape") close(); });
}

modules.oilPainting = { bindActions };
