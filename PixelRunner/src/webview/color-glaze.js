import { compositeGlaze, glazeDefaults, glazeLayers, glazePadding, palettes, renderGlazeMask, renderGlazeTile, methods, tones } from "../shared/color-glaze.js";
import { imageToImageData, loadImage, resolveCapturedImageSource } from "./effect-image.js";

// 100% fits the entire capture. Only the canvas display moves, never the output coordinates.
function bindGlazeViewport(get) {
  const viewport = get("Viewport"), canvas = get("Canvas");
  const plus = get("ZoomIn"), minus = get("ZoomOut"), reset = get("ZoomReset");
  const maxScale = 8;
  let enabled = false, scale = 1, x = 0, y = 0, drag = null;

  function position() {
    const { clientWidth: width, clientHeight: height } = viewport;
    const fit = Math.min(width / canvas.width, height / canvas.height);
    const clamp = (value, overflow) => {
      const limit = Math.max(0, overflow / 2);
      return Math.max(-limit, Math.min(value, limit));
    };
    x = clamp(x, canvas.width * fit * scale - width);
    y = clamp(y, canvas.height * fit * scale - height);
    canvas.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  }

  function endDrag(event) {
    if (!drag || (event?.pointerId != null && event.pointerId !== drag.id)) return;
    if (viewport.hasPointerCapture(drag.id)) viewport.releasePointerCapture(drag.id);
    drag = null;
    viewport.classList.remove("is-dragging");
  }

  function zoom(next, anchorX = 0, anchorY = 0) {
    endDrag();
    next = Math.min(maxScale, Math.max(1, next));
    x = anchorX + (x - anchorX) * next / scale;
    y = anchorY + (y - anchorY) * next / scale;
    scale = next;
    position();
    viewport.classList.toggle("is-zoomed", scale > 1);
    reset.textContent = `${Math.round(scale * 100)}%`;
    minus.disabled = !enabled || scale === 1;
    plus.disabled = !enabled || scale === maxScale;
    reset.disabled = !enabled;
  }

  plus.onclick = () => zoom(scale * 1.25);
  minus.onclick = () => zoom(scale / 1.25);
  reset.onclick = () => zoom(1);
  viewport.ondblclick = () => { if (enabled) zoom(1); };
  viewport.addEventListener("wheel", event => {
    if (!enabled || !event.deltaY) return;
    event.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const delta = event.deltaMode === 0 ? event.deltaY : event.deltaY * 32;
    zoom(scale * 1.25 ** Math.max(-1, Math.min(1, -delta / 100)),
      event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2);
  }, { passive: false });
  viewport.onpointerdown = event => {
    if (!enabled || scale === 1 || event.button !== 0 || drag) return;
    viewport.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    viewport.classList.add("is-dragging");
  };
  viewport.onpointermove = event => {
    if (drag?.id !== event.pointerId) return;
    x += event.clientX - drag.x;
    y += event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    position();
  };
  viewport.onpointerup = viewport.onpointercancel = viewport.onlostpointercapture = endDrag;
  window.addEventListener("blur", endDrag);
  new ResizeObserver(position).observe(viewport);
  zoom(1);
  return active => {
    if (enabled === active) return;
    enabled = active;
    zoom(active ? scale : 1);
  };
}

export function bindColorGlaze(modules) {
  const { runtime, ui, workspace, i18n } = modules;
  const modal = runtime.getById("colorGlazeModal");
  if (!modal) return;
  const get = suffix => runtime.getById(`glaze${suffix}`);
  const t = (key, params) => i18n.t(`tools.colorGlaze.${key}`, params);
  const canvas = get("Canvas");
  const enableViewport = bindGlazeViewport(get);
  const sliders = {};
  const defaults = glazeDefaults();
  const fineKeys = ["richness", "softness", "protect", "sparkle"];
  const guardKeys = ["skinGuard", "whiteGuard"];
  let settings = glazeDefaults(), current = "light";
  let source = null, target = null, rendered = null, request = 0, timer;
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

  function schedulePreview() {
    clearTimeout(timer);
    updateActions();
    if (!source || applying) return;
    // Yield between strips so a new slider input can cancel the pending frame.
    // Swap only complete frames, including while the original is held for comparison.
    const { width, height, data } = source;
    if (previewRange) {
      timer = setTimeout(() => {
        rendered = new ImageData(renderGlazeMask(source, settings, current), width, height);
        draw();
      }, 0);
      return;
    }
    const pad = glazePadding(width, height, settings);
    let top = 0, frame;
    function renderStrip() {
      frame ??= new ImageData(width, height);
      const rows = Math.min(48, height - top);
      const offset = top * width * 4;
      const pixels = data.subarray(offset, offset + rows * width * 4);
      const start = Math.max(0, top - pad), end = Math.min(height, top + rows + pad);
      const layers = renderGlazeTile({
        data: data.subarray(start * width * 4, end * width * 4), width, height: end - start, fullHeight: height,
        crop: { x: 0, y: top - start, width, height: rows }
      }, settings);
      frame.data.set(compositeGlaze(pixels, layers), offset);
      top += rows;
      if (top < height) {
        timer = setTimeout(renderStrip, 0);
        return;
      }
      rendered = frame;
      draw();
    }
    timer = setTimeout(renderStrip, 40);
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
    sliders.sparkle.disabled = tone.protect === 100;
    sliders.sparkle.nextElementSibling.textContent = sliders.sparkle.disabled ? "—" : `${tone.sparkle}%`;
    sliders.sparkle.parentElement.title = sliders.sparkle.disabled ? t("locked") : "";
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
    clearTimeout(timer);
    capturing = true;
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
        target = { documentId: asset.documentId, width: asset.originalWidth, height: asset.originalHeight };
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
    clearTimeout(timer);
    comparing = previewRange = false;
    source = target = rendered = null;
    enableViewport(false);
    workspace.setModalOpen(modal.id, false);
    runtime.getById("btnColorGlaze")?.focus();
  }

  async function apply() {
    if (get("Apply").disabled || !target) return;
    applying = true;
    clearTimeout(timer);
    get("Controls").inert = true;
    for (const key of ["Reset", "Close"]) get(key).disabled = true;
    updateActions();
    get("Status").textContent = t("busy");
    let success = false;
    try {
      await runtime.callHost("photoshop.runToolAction", [{ action: "colorGlaze", ...target, settings }], { timeoutMs: 600000 });
      success = true;
      ui.logToWorkspace(t(settings.manual ? "brushDone" : "done"), "success");
    } catch (error) {
      get("Status").textContent = error.message;
      ui.logToWorkspace(error.message, "error");
    } finally {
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
    input.max = 100;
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
