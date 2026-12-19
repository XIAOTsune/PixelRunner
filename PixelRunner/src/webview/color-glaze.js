import { createRenderWorker } from "./render-worker.js";
import { tileConcurrency } from "./tile-pool.js";
import { glazeDispatch } from "./glaze-dispatch.js";
import tileWorker from "./glaze-tile.worker.js";
import { renderDiagnostics } from "../shared/render-trace.js";
import glazeWorker from "./glaze.worker.js";
import { renderGlazePreview } from "./glaze-preview.js";
import { bindCanvasViewport } from "./canvas-viewport.js";
import { buildGlazeAttention, glazeDefaults, glazeLayers, maxGlazeStrength, palettes, methods, tones } from "../shared/color-glaze.js";
import { imageToImageData, loadImage, resolveCapturedImageSource } from "./effect-image.js";

export function bindColorGlaze(modules) {
  const { runtime, ui, workspace, i18n } = modules;
  const modal = runtime.getById("colorGlazeModal");
  if (!modal) return;
  const get = suffix => runtime.getById(`glaze${suffix}`);
  const t = (key, params) => i18n.t(`tools.colorGlaze.${key}`, params);
  const canvas = get("Canvas");
  const enableViewport = bindCanvasViewport(get);
  const sliders = {};
  const defaults = glazeDefaults();
  const fineKeys = ["richness", "softness", "sparkle"];
  const guardKeys = ["whiteGuard"];
  let settings = glazeDefaults(), current = "light";
  let source = null, target = null, rendered = null, request = 0, timer;
  const renderer = createRenderWorker(glazeWorker);
  let generation = 0, cache = {};
  let previewRange = false;
  let applying = false, comparing = false, capturing = false;

  function draw() {
    if (source) canvas.getContext("2d").putImageData(comparing ? source : rendered || source, 0, 0);
  }

  function updateActions() {
    const layers = glazeLayers(settings);
    const empty = !layers.length;
    get("Apply").disabled = applying || !source || empty;
    get("Compare").disabled = !source || applying;
    get("RangePreview").disabled = !source || applying;
    get("RangePreview").setAttribute("aria-pressed", String(previewRange));
    const selected = layers.some(layer => layer.key === current);
    get("RangeHint").textContent = t(previewRange
      ? (selected ? "maskHint" : "inactiveRange") : `${current}Range`);
    enableViewport(!!source && !applying);
    get("Refresh").disabled = applying || capturing;
    get("Hint").textContent = t(empty ? "none" : settings.manual ? "brushHint" : "hint");
  }

  const progress = get("Progress");
  function showProgress(fraction, started, preview = false) {
    const elapsed = Date.now() - started;
    if (preview && elapsed < 200) return;
    const percent = Math.min(99, Math.floor(fraction * 100));
    progress.classList.toggle("is-preview", preview);
    get("Stage").textContent = t(preview ? "previewing" : fraction >= 1 ? "finishing" : "busy");
    get("Percent").textContent = `${percent}%`;
    get("Bar").value = percent;
    get("Eta").textContent = fraction > 0 && fraction < 1 && elapsed >= 300
      ? t("remaining", { seconds: Math.ceil(elapsed * (1 - fraction) / fraction / 1000) }) : "";
    progress.hidden = false;
  }

  function resetPreview() {
    ++generation;
    clearTimeout(timer);
    renderer.dispose();
    cache = {};
  }

  function schedulePreview() {
    updateActions();
    if (!source || applying) return;
    const job = ++generation;
    clearTimeout(timer);
    renderer.cancel();
    progress.hidden = true;
    // Swap only complete frames, including while comparing with the original.
    timer = setTimeout(async () => {
      const started = Date.now();
      const params = { settings, attention: target.attention, mask: previewRange ? current : null };
      const update = fraction => showProgress(fraction, started, true);
      try {
        let pixels = await renderer.run(source, params, update);
        if (job !== generation) return;
        if (!pixels) {
          pixels = await renderGlazePreview(source, params, async fraction => {
            update(fraction);
            await new Promise(resolve => setTimeout(resolve, 0));
            if (job !== generation) throw new Error("Superseded");
          }, cache, 48);
        }
        if (job !== generation) return;
        rendered = new ImageData(pixels, source.width, source.height);
        draw();
      } catch (error) {
        if (job === generation) get("Status").textContent = error.message;
      } finally {
        if (job === generation) progress.hidden = true;
      }
    }, previewRange ? 0 : 40);
  }

  function syncSliders() {
    const tone = settings[current];
    for (const [key, input] of Object.entries(sliders)) {
      const shared = key in defaults;
      input.value = (shared ? settings : tone)[key];
      input.dataset.default = (shared ? defaults : defaults[current])[key];
      input.nextElementSibling.textContent = `${input.value}%`;
      ui.syncSliderFill(input);
    }
    get("Edited").hidden = fineKeys.every(key => tone[key] === defaults[current][key]) &&
      guardKeys.every(key => settings[key] === defaults[key]);
    sliders.threshold.previousElementSibling.textContent = t(`${current}Threshold`);
    sliders.sparkle.parentElement.hidden = tone.mode !== "pearl";
  }

  function syncControls() {
    const tone = settings[current];
    for (const key of tones) {
      const checkbox = get(key === "shadow" ? "ShadowOn" : "LightOn");
      checkbox.checked = settings[key].enabled;
      checkbox.setAttribute("aria-label", t(key));
      const button = modal.querySelector(`[data-tone="${key}"]`);
      button.textContent = `${t(key)} · ${t(settings[key].mode)}`;
      button.setAttribute("aria-pressed", String(key === current));
      button.parentElement.classList.toggle("is-current", key === current);
    }
    for (const button of modal.querySelectorAll("[data-glaze-mode]")) {
      button.setAttribute("aria-pressed", String(button.dataset.glazeMode === tone.mode));
    }
    get("Palette").value = tone.preset;
    get("Method").value = tone.method;
    get("Manual").checked = settings.manual;
    get("Minus").disabled = tone.colors.length <= 2;
    get("Plus").disabled = tone.colors.length >= 6;
    get("Swatches").replaceChildren(...tone.colors.map((color, index) => {
      const input = document.createElement("input");
      input.type = "color";
      input.value = color;
      input.setAttribute("aria-label", t("swatch", { n: index + 1 }));
      input.addEventListener("input", () => {
        tone.colors[index] = input.value;
        tone.preset = get("Palette").value = "custom";
        schedulePreview();
      });
      return input;
    }));
    syncSliders();
    updateActions();
  }

  function translate() {
    get("Palette").replaceChildren(...Object.keys(palettes).map(key => new Option(t(key === "pearl" ? "pearlWhite" : key), key)));
    const custom = new Option(t("custom"), "custom");
    custom.disabled = true;
    get("Palette").add(custom);
    get("Method").replaceChildren(...methods.map(key => new Option(t(key), key)));
    for (const [key, input] of Object.entries(sliders)) {
      if (key !== "threshold") input.previousElementSibling.textContent = t(key);
    }
    get("Minus").title = t("remove");
    get("Plus").title = t("add");
    canvas.setAttribute("aria-label", i18n.t("tools.items.colorGlaze.title"));
    syncControls();
  }

  async function capture() {
    const id = ++request;
    resetPreview();
    capturing = true;
    progress.hidden = true;
    comparing = previewRange = false;
    source = rendered = target = null;
    canvas.width = canvas.height = 1;
    updateActions();
    get("Status").textContent = t("waiting");
    try {
      if (!runtime.isPluginRuntime()) throw Error(t("browser"));
      const asset = await runtime.callHost("photoshop.captureColorGlazePreview", [], { timeoutMs: 60000 });
      const image = await resolveCapturedImageSource(runtime.callHost, asset);
      try {
        if (id !== request) return;
        const bitmap = await loadImage(image.url);
        if (id !== request) return;
        source = imageToImageData(bitmap);
        const attention = buildGlazeAttention(source);
        target = { attention, documentId: asset.documentId, width: asset.originalWidth, height: asset.originalHeight };
        canvas.width = source.width;
        canvas.height = source.height;
        get("Status").textContent = "";
        draw();
        schedulePreview();
      } finally {
        image.revoke();
      }
    } catch (error) {
      if (id === request) get("Status").textContent = error.message;
    } finally {
      if (id === request) {
        capturing = false;
        updateActions();
      }
    }
  }

  function close() {
    if (applying) return;
    ++request;
    resetPreview();
    comparing = previewRange = false;
    source = target = rendered = null;
    enableViewport(false);
    workspace.setModalOpen(modal.id, false);
    runtime.getById("btnColorGlaze")?.focus();
  }

  async function apply() {
    if (get("Apply").disabled || !target) return;
    applying = true;
    resetPreview();
    get("Controls").inert = true;
    for (const key of ["Reset", "Close"]) get(key).disabled = true;
    updateActions();
    const started = Date.now();
    const workers = tileConcurrency(target.width, target.height);
    const diagnostics = renderDiagnostics();
    const dispatch = glazeDispatch(tileWorker, workers, runtime.callHost);
    const onProgress = value => typeof value === "number" ? showProgress(value, started) : dispatch.receive(value);
    get("Status").textContent = "";
    onProgress(0);
    let success = false;
    try {
      const result = await runtime.callHost("photoshop.runToolAction", [{ action: "colorGlaze", ...target, settings, workers, diagnostics }],
        { timeoutMs: 600000, onProgress });
      if (diagnostics) console.info("[render/glaze]", { ...result.timings, workers, clickMs: Date.now() - started });
      get("Bar").value = 100;
      get("Percent").textContent = "100%";
      get("Stage").textContent = t("done");
      get("Eta").textContent = "";
      success = true;
      await new Promise(resolve => setTimeout(resolve, 200));
      ui.logToWorkspace(t(settings.manual ? "brushDone" : "done"), "success");
    } catch (error) {
      get("Status").textContent = error.message;
      ui.logToWorkspace(error.message, "error");
    } finally {
      progress.hidden = true;
      dispatch.dispose();
      applying = false;
      get("Controls").inert = false;
      for (const key of ["Reset", "Close"]) get(key).disabled = false;
      if (success) close();
      else schedulePreview();
    }
  }

  function addSlider(group, key) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "range";
    input.min = 0;
    input.max = key === "strength" ? maxGlazeStrength : 100;
    sliders[key] = input;
    label.append(document.createElement("span"), input, document.createElement("output"));
    get(group).append(label);
    input.oninput = () => {
      const values = key in defaults ? settings : settings[current];
      values[key] = input.valueAsNumber;
      syncSliders();
      schedulePreview();
    };
  }
  addSlider("Threshold", "threshold");
  for (const key of ["strength", "size"]) addSlider("Sliders", key);
  for (const key of fineKeys) addSlider("Fine", key);
  for (const key of guardKeys) addSlider("Guards", key);
  for (const key of tones) {
    get(key === "shadow" ? "ShadowOn" : "LightOn").onchange = event => {
      settings[key].enabled = event.target.checked;
      if (event.target.checked) current = key;
      else current = tones.find(range => settings[range].enabled) || current;
      syncControls();
      schedulePreview();
    };
    modal.querySelector(`[data-tone="${key}"]`).onclick = () => {
      current = key;
      syncControls();
      if (previewRange) schedulePreview();
    };
  }
  for (const button of modal.querySelectorAll("[data-glaze-mode]")) {
    button.onclick = () => {
      settings[current].mode = button.dataset.glazeMode;
      syncControls();
      schedulePreview();
    };
  }
  get("Palette").onchange = event => {
    const tone = settings[current];
    tone.preset = event.target.value;
    tone.colors = [...palettes[tone.preset]];
    syncControls();
    schedulePreview();
  };
  get("Method").onchange = event => {
    settings[current].method = event.target.value;
    schedulePreview();
  };
  for (const key of ["Minus", "Plus"]) {
    get(key).onclick = () => {
      const tone = settings[current];
      if (key === "Minus") tone.colors.pop();
      else tone.colors.push("#e3968d");
      tone.preset = "custom";
      syncControls();
      schedulePreview();
    };
  }
  get("Manual").onchange = event => {
    settings.manual = event.target.checked;
    updateActions();
  };
  function changePreviewMode(showRange) {
    if (showRange === previewRange) return;
    previewRange = showRange;
    rendered = null;
    draw();
  }
  get("RangePreview").onclick = () => {
    changePreviewMode(!previewRange);
    schedulePreview();
  };
  get("Reset").onclick = () => {
    changePreviewMode(false);
    settings = glazeDefaults();
    current = "light";
    syncControls();
    schedulePreview();
  };
  function compare(active) {
    comparing = active;
    draw();
  }
  ui.bindHoldCompareButton(get("Compare"), compare);
  get("Compare").onkeydown = event => { if (event.key === " ") compare(true); };
  get("Compare").onkeyup = event => { if (event.key === " ") compare(false); };
  get("Compare").onblur = () => compare(false);
  get("Refresh").onclick = capture;
  get("Apply").onclick = apply;
  get("Close").onclick = get("Backdrop").onclick = close;
  modal.onkeydown = event => { if (event.key === "Escape") close(); };
  window.addEventListener("pixelrunner:locale-change", translate);
  translate();
  ui.bindStudioSliderUX(modal);
  return () => {
    workspace.setModalOpen(modal.id, true);
    get("Close").focus();
    void capture();
  };
}
