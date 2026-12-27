import { styleOptions } from "./styles.mjs";
// Optional DOM regression test. Run from the plugin root with CHROME_PATH set if needed.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

function checkGallery() {
  const errors = [];
  window.addEventListener("error", event => errors.push(event.message));
  const check = (value, label) => {
    if (!value || errors.length) throw new Error(errors[0] || label);
  };
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 8;
  const ctx = canvas.getContext("2d");
  const fx = window.PixelRunnerModules.postFxWebglRenderer;
  for (const filmFinish of [false, true]) {
    ctx.fillStyle = "red"; ctx.fillRect(0, 0, 8, 4);
    ctx.fillStyle = "blue"; ctx.fillRect(0, 4, 8, 4);
    const result = fx.renderImage(canvas, { effectType: "pixelate", effectAmount: 100,
      pixelBlockSize: 2, pixelLevels: 8, filmFinish, amount: 0 }, { returnDataUrl: false });
    ctx.clearRect(0, 0, 8, 8);
    ctx.drawImage(result.canvas, 0, 0);
    const top = ctx.getImageData(2, 1, 1, 1).data, bottom = ctx.getImageData(2, 6, 1, 1).data;
    check(top[0] > 200 && bottom[2] > 200, `Post-FX orientation / finish=${filmFinish}: ${top}, ${bottom}`);
  }
  fx.reset();
  function preview(i) {
    ctx.fillStyle = `rgb(${i}, 50, 120)`;
    ctx.fillRect(0, 0, 8, 8);
    return canvas.toDataURL();
  }
  const gallery = window.PixelRunnerModules.resultGallery;
  gallery.bindActions();
  const entries = Array.from({ length: 30 }, (_, i) => ({
    id: `a${i}`, taskId: `t${i}`, src: preview(i), originalPreviewSrc: preview(100 + i)
  }));
  gallery.addTaskResults(entries);
  gallery.openModal("a0");
  const thumbs = document.getElementById("resultGalleryModalThumbs");
  const stage = document.getElementById("resultGalleryModalStage");
  const buttons = [...thumbs.children];
  const after = stage.querySelector(".result-gallery-img-after");
  const before = stage.querySelector(".result-gallery-img-before");
  check(buttons.length === 30 && after.src === entries[0].src, "initial render");
  check(document.querySelector('[data-action="gallery-place-source"]') && !document.querySelector('[data-action="gallery-use-as-input"]'), "gallery offers placement without input action");
  buttons[1].focus();
  buttons[1].click();
  check(buttons[1].classList.contains("is-selected") && after.src === entries[1].src, "select thumbnail");
  after.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -1 }));
  const viewport = stage.firstElementChild;
  const rect = viewport.getBoundingClientRect();
  const handle = stage.querySelector("[data-gallery-split-handle]");
  handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  document.dispatchEvent(new PointerEvent("pointermove", { clientX: rect.left + rect.width / 4 }));
  document.dispatchEvent(new PointerEvent("pointerup"));
  const observer = new MutationObserver(() => {});
  observer.observe(document.body, { subtree: true, attributeFilter: ["src"] });
  gallery.markItemReturned("a1", true);
  check(!observer.takeRecords().length && after.isConnected, "status must not reload images");
  observer.disconnect();
  check(buttons[1].querySelector(".result-gallery-thumb-placed"), "placed marker");
  check(after.parentElement.style.transform.includes("scale(1.15)"), "zoom retained");
  check(Math.abs(parseFloat(viewport.style.getPropertyValue("--gallery-split")) - 25) < 1, "split retained");
  document.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }));
  check(viewport.classList.contains("is-hold-original"), "hold original");
  document.dispatchEvent(new KeyboardEvent("keyup", { code: "Space" }));
  check(!viewport.classList.contains("is-hold-original"), "release original");
  for (let i = 0; i < 60; i++) {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    const entry = entries[(i + 2) % 30];
    check(after.src === entry.src && before.src === entry.originalPreviewSrc, "keyboard navigation");
  }
  check(buttons.every((button, i) => button === thumbs.children[i]), "reuse all 30 buttons");
  const updated = preview(240);
  gallery.updateItemPreview("t1", 0, updated);
  check(after.src === updated && buttons[1].firstElementChild.src === updated, "preview replacement");
  check(document.activeElement === buttons[1], "preserve focus");
  const toggle = document.querySelector('[data-action="gallery-toggle-split"]');
  toggle.focus();
  toggle.click();
  const label = stage.querySelector("[data-gallery-original-label]");
  check(label.hidden && !toggle.classList.contains("is-active"), "disable split");
  document.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
  check(!label.hidden && label.isConnected && document.activeElement === toggle, "hold while switching");
  document.dispatchEvent(new KeyboardEvent("keyup", { code: "Space" }));
  check(label.hidden && !stage.firstElementChild.classList.contains("is-hold-original"), "release after switching");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
  toggle.click();
  check(toggle.classList.contains("is-active") && stage.querySelector("[data-gallery-split-handle]"), "restore split");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  gallery.renderModal();
  check(!stage.childElementCount && !thumbs.childElementCount && gallery.getItems().length === 30, "close");
  gallery.openModal();
  check(stage.querySelector(".result-gallery-img-after").src === updated, "restore selection");
  const focused = thumbs.children[1];
  focused.focus();
  gallery.removeItem("a0");
  check(thumbs.children[0] === focused && focused === document.activeElement, "delete preceding item");
  const clear = document.createElement("button");
  clear.dataset.action = "gallery-clear-all";
  document.body.appendChild(clear);
  clear.click();
  check(gallery.getItems().length === 29, "confirm unplaced results");
  clear.click();
  check(!gallery.getItems().length && !stage.childElementCount && !thumbs.childElementCount, "clear");
}

async function checkEffects() {
  const step = msg => { document.body.dataset.step = `effects: ${msg}`; };
  step("start");
  window.loadEffects();
  const { postFx, postFxWebglRenderer: gpu, spaceFx, ui } = window.PixelRunnerModules;
  const check = (ok, label) => { if (!ok) throw new Error(label); };
  const byId = id => document.getElementById(id);
  const change = (id, value) => {
    byId(id).value = String(value);
    byId(id).dispatchEvent(new Event("input", { bubbles: true }));
  };
  ui.bindStudioSliderUX();
  postFx.bindActions();
  const select = effect => document.querySelector(`[data-post-fx-effect="${effect}"]`).click();
  const preset = id => document.querySelector(`[data-post-fx-preset-pill="${id}"]`).click();
  const params = () => postFx.getState().params;
  change("postFxGrainInput", 90);
  preset("ccd");
  check(params().grain === 34 && params().amount === 76 && params().contrast === 18, "CCD loads the full preset");
  check(byId("postFxPresetBadgeModal").textContent === "CCD 直闪" && byId("postFxPresetDescription").textContent.includes("直闪"), "CCD name and description");
  change("postFxGrainInput", 88);
  byId("postFxGrainInput").dispatchEvent(new MouseEvent("dblclick"));
  check(params().grain === 34, "double-click restores the active preset, not Natural Film");
  select("crt");
  check(params().effectAmount === 72 && params().crtStrength === 100 && !byId("postFxCrtStrengthInput"), "one CRT strength control");
  change("postFxEffectAmountInput", 46);
  const overlay = byId("postFxFilmFinishInput");
  check(!overlay.checked && !byId("postFxFinishOptions").hidden && byId("postFxFinishPreset").textContent === "CCD 直闪", "film overlay is opt-in and names the preset");
  check(byId("btnPostFxReseed").hidden, "grain reseed hidden without film");
  overlay.click();
  check(!byId("btnPostFxReseed").hidden, "grain reseed available for film overlay");
  change("postFxCrtConvergenceInput", 67);
  byId("postFxEffectEnabledInput").click();
  select("shatter");
  check(params().effectEnabled && params().effectAmount === 100, "shatter starts enabled with its own amount");
  change("postFxShatterCracksInput", 73);
  select("film");
  preset("blueHour");
  change("postFxGrainInput", 72);
  byId("btnPostFxReset").click();
  check(params().grain === 20 && params().warmth === -18 && params().crtConvergence === 67, "reset only the selected film preset");
  select("crt");
  check(params().effectAmount === 46, "CRT retains its amount");
  byId("postFxEffectAmountInput").dispatchEvent(new MouseEvent("dblclick"));
  check(params().effectAmount === 72, "double-click restores the CRT default");
  check(params().filmFinish && byId("postFxFinishPreset").textContent === "蓝调 Live", "explicit overlay follows the selected preset");
  byId("btnPostFxReset").click();
  check(byId("postFxCrtConvergenceInput").value === "22" && params().preset === "blueHour", "CRT resets the slider and keeps film settings");
  check(!overlay.checked && params().shatterCracks === 73, "reset removes overlay without clearing shatter settings");

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 144;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "black"; ctx.fillRect(0, 0, 144, 144);
  ctx.fillStyle = "white"; ctx.fillRect(72, 0, 72, 144);
  const redNearEdge = halation => {
    const result = gpu.renderImage(canvas, { effectType: "film", effectAmount: 100, amount: 100, halation,
      halationRadius: 50, halationThreshold: 68 }, { returnDataUrl: false });
    const target = document.createElement("canvas").getContext("2d");
    target.drawImage(result.canvas, 0, 0);
    return target.getImageData(70, 72, 1, 1).data[0];
  };
  check(redNearEdge(100) > redNearEdge(0) + 5, "halation spills into the dark side of a highlight");
  select("film");
  preset("natural");
  canvas.width = 256;
  for (let i = 0; i < 256; i++) {
    ctx.fillStyle = `rgb(${i},${i},${i})`;
    ctx.fillRect(i, 0, 1, 144);
  }
  const tone = gpu.renderImage(canvas, { ...params(), amount: 100, halation: 0, grain: 0, vignette: 0, dispersion: 0 }, { returnDataUrl: false });
  ctx.drawImage(tone.canvas, 0, 0);
  const ramp = ctx.getImageData(0, 72, 256, 1).data;
  check(!ramp[0] && !ramp[1] && !ramp[2] && ramp[1020] > ramp[980] && ramp[1020] < 255, "film GPU preserves ink and rolls off white");
  check(ramp[64 * 4] < ramp[64 * 4 + 2] && ramp[220 * 4] > ramp[220 * 4 + 2], "film GPU cool shadows and warm lights");
  gpu.reset();

  spaceFx.bindSpaceFxActions();
  const viewport = byId("spaceFxPreviewViewport");
  viewport.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 150 });
  const field = () => spaceFx.prepareSpaceFxRenderContext(96, 48, { effect: "heat", angle: 90 }).field.data;
  const same = (a, b) => a.every((v, i) => v === b[i]);
  const point = field();
  byId("btnSpaceFxDraw").click();
  viewport.dispatchEvent(new PointerEvent("pointerdown", { clientX: 30, clientY: 20 }));
  window.dispatchEvent(new PointerEvent("pointermove", { clientX: 190, clientY: 50 }));
  window.dispatchEvent(new PointerEvent("pointerup", { clientX: 190, clientY: 50 }));
  const path = field();
  check(!same(point, path) && byId("spaceFxAngleInput").disabled, "path controls orientation");
  const marker = viewport.querySelector(".space-fx-control-center");
  check(marker.hidden && !byId("spaceFxDrawPath").getAttribute("d"), "guides do not cover the finished stroke");
  for (const effect of ["heat", "slash", "airflow"]) {
    const off = spaceFx.prepareSpaceFxRenderContext(96, 48, { effect, intensity: 0, glow: 0 });
    check(off.field.data.every((value, i) => i % 4 >= 2 || value === 0), `${effect}: no path displacement at zero`);
  }
  byId("btnSpaceFxPointMode").click();
  check(same(point, field()) && !byId("spaceFxAngleInput").disabled, "point mode restores the old center and ignores the stroke");
  check(!marker.hidden && byId("spaceFxBrushInput").disabled, "point heat has a visible center and no brush");
  viewport.dispatchEvent(new PointerEvent("pointerdown", { clientX: 60, clientY: 75 }));
  check(!same(point, field()), "a new center works with a saved stroke");
  const beforeZoom = field();
  viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: -1, clientX: 150, clientY: 75 }));
  viewport.dispatchEvent(new PointerEvent("pointerdown", { clientX: 230, clientY: 75 }));
  window.dispatchEvent(new PointerEvent("pointerup", { clientX: 230, clientY: 75 }));
  const relocated = field();
  check(!same(beforeZoom, relocated) && Math.abs(parseFloat(marker.style.left) - 230) < 0.01, "zoomed click places the center");
  viewport.dispatchEvent(new PointerEvent("pointerdown", { clientX: 120, clientY: 75 }));
  window.dispatchEvent(new PointerEvent("pointermove", { clientX: 135, clientY: 75 }));
  window.dispatchEvent(new PointerEvent("pointerup", { clientX: 135, clientY: 75 }));
  check(same(relocated, field()) && Math.abs(parseFloat(marker.style.left) - 245) < 0.01, "zoomed drag pans without changing the center");
  byId("btnSpaceFxDraw").click();
  check(same(path, field()), "returning to draw mode restores the saved stroke");
  const spacePreset = name => document.querySelector(`[data-space-fx-preset="${name}"]`).click();
  spacePreset("slash");
  const core = byId("spaceFxCoreInput");
  check(!core.closest("label").hidden && byId("spaceFxAngleInput").disabled && byId("spaceFxRangeInput").disabled, "drawn slash sets its own direction and length");
  const slash = { effect: "slash", angle: 20, range: 40, glow: 60 };
  const trail = options => spaceFx.prepareSpaceFxRenderContext(96, 48, { ...slash, ...options }).field.data;
  check(same(trail(), trail({ angle: -80, range: 100 })), "pin settings have no influence on the stroke");
  change("spaceFxCoreInput", 49);
  byId("btnSpaceFxPointMode").click();
  check(!byId("spaceFxRangeInput").disabled && !byId("spaceFxBrushInput").disabled && !byId("spaceFxBrushGroup").hidden, "pinned slash has length and width");
  check(byId("spaceFxBrushGroup").textContent.includes("刀身宽度") && marker.hidden && viewport.querySelector(".space-fx-control-line").hidden && viewport.querySelector(".space-fx-control-range").hidden, "guides do not cover the blade");
  spacePreset("heat");
  check(core.closest("label").hidden && byId("spaceFxBrushGroup").hidden && !byId("spaceFxRangeInput").disabled, "heat hides irrelevant controls");
  spacePreset("airflow");
  check(!byId("spaceFxBrushInput").disabled && !byId("spaceFxRangeInput").disabled, "point airflow uses width and length");
  const tint = byId("spaceFxGlowColorEnabledInput");
  check(!tint.checked && byId("spaceFxGlowColorInput").disabled && byId("spaceFxGlowColorPickerInput").disabled, "airflow starts with scene colors");
  tint.click();
  check(!byId("spaceFxGlowColorInput").disabled && !byId("spaceFxGlowColorPickerInput").disabled, "custom tint enables both controls");
  tint.click();
  byId("btnSpaceFxDraw").click();
  check(byId("spaceFxAngleInput").disabled && byId("spaceFxRangeInput").disabled, "the drawn wind sets length and direction");
  const wind = options => spaceFx.prepareSpaceFxRenderContext(96, 48, { effect: "airflow", ...options }).field.data;
  const drawnWind = wind();
  check(same(drawnWind, wind({ angle: 70, range: 10 })), "a drawn gust ignores pinned angle and length");
  byId("btnSpaceFxPointMode").click();
  check(!same(drawnWind, wind()), "point airflow does not follow a saved stroke");
  spacePreset("slash");
  check(core.value === "49", "switching presets keeps user changes");
  core.dispatchEvent(new MouseEvent("dblclick"));
  check(core.value === "92", "double-click resets slash core");

  // Exercise the actual PNG write path with a simulated host, including a strip boundary.
  byId("btnSpaceFxReset").click();
  const { runtime, workspace } = window.PixelRunnerModules;
  canvas.width = 800;
  canvas.height = 400;
  ctx.fillStyle = "#172134";
  ctx.fillRect(0, 0, 800, 400);
  ctx.fillStyle = "#ee8959";
  ctx.fillRect(0, 0, 400, 400);
  ctx.fillStyle = "#ffeeca";
  for (let x = 10; x < 800; x += 30) ctx.fillRect(x, 0, 2, 400);
  const dataUrl = canvas.toDataURL();
  const placed = [];
  workspace.setModalOpen = () => {};
  runtime.isPluginRuntime = () => true;
  runtime.callHost = async (method, [request]) => {
    step(`${method} ${placed.length}`);
    if (method === "photoshop.captureLicensedSpaceFxPreview" || method === "photoshop.captureLicensedSpaceFxSource") {
      return { dataUrl, documentId: 44, document: { width: 800, height: 400 } };
    }
    if (method !== "photoshop.placeLicensedSpaceFxResult") throw new Error(method);
    placed.push(request);
    return { layerName: request.layerName };
  };
  step("open");
  await spaceFx.openModal();
  step("opened");
  check(!byId("btnSpaceFxApply").disabled, "fixture captured");
  const apply = () => new Promise((resolve, reject) => {
    ui.logToWorkspace = (message, level) => level === "success" ? resolve() : reject(new Error(message));
    step("apply");
    byId("btnSpaceFxApply").click();
  });
  await apply();
  check(placed.map(item => item.blendMode).join() === "normal,screen,screen", "three layers in bottom-to-top order");
  check(placed[1].layerName.endsWith("外晕") && placed[2].layerName.endsWith("亮芯"), "separate named light layers");
  async function verifyLayers() {
    ctx.clearRect(0, 0, 800, 400);
    for (const item of placed) {
      check(item.targetDocumentId === 44 && item.anchorTransparentCanvas && item.targetBounds.right === 800, "preserve registered bounds");
      const image = new Image();
      step(`decode ${item.layerName}`);
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error(`invalid PNG for ${item.layerName}`));
        image.src = item.dataUrl;
      });
      check(image.width === 800 && image.height === 400, "full-size PNG");
      ctx.globalCompositeOperation = item.blendMode === "screen" ? "screen" : "source-over";
      ctx.drawImage(image, 0, 0);
    }
    const preview = byId("spaceFxResultCanvas").getContext("2d").getImageData(0, 0, 800, 400).data;
    check(ctx.getImageData(0, 0, 800, 400).data.every((v, i) => Math.abs(v - preview[i]) <= 4), "composited PNGs match preview");
  }
  await verifyLayers();
  placed.length = 0;
  change("spaceFxIntensityInput", 0);
  change("spaceFxHaloInput", 0);
  await apply();
  check(placed.length === 1 && placed[0].blendMode === "screen" && placed[0].layerName.endsWith("亮芯"), "core-only slash skips the source copy and empty halo");
  change("spaceFxCoreInput", 0);
  byId("btnSpaceFxApply").click();
  check(placed.length === 1 && byId("spaceFxHint").dataset.status === "warn", "empty slash warns without writing a layer");

  placed.length = 0;
  spacePreset("airflow");
  await spaceFx.openModal();
  await apply();
  check(placed.map(item => item.blendMode).join() === "normal,normal,screen", "airflow layers in bottom-to-top order");
  check(placed[1].layerName.endsWith("薄雾") && placed[2].layerName.endsWith("散射光"), "independent mist and scattering");
  await verifyLayers();
  placed.length = 0;
  change("spaceFxGlowInput", 0);
  await apply();
  check(placed.length === 1 && placed[0].layerName.endsWith("变形"), "pure airflow refraction skips both light layers");
  placed.length = 0;
  change("spaceFxIntensityInput", 0);
  byId("btnSpaceFxApply").click();
  check(!placed.length && byId("spaceFxHint").dataset.status === "warn", "empty airflow warns without writing a layer");
  change("spaceFxGlowInput", 60);
  await apply();
  check(placed.length === 1 && placed[0].layerName.endsWith("散射光"), "scattering alone does not duplicate the original");
}

async function checkInputShortcuts() {
  window.loadWorkspace();
  const modules = window.PixelRunnerModules;
  const { state } = modules.state;
  const errors = [];
  window.addEventListener("error", event => errors.push(event.message));
  modules.ui = { logToWorkspace(message, level) { if (level === "error") errors.push(message); } };
  const check = (value, label) => { if (!value || errors.length) throw new Error(errors[0] || label); };
  const find = selector => document.querySelector(selector);
  const run = find("#btnRun");
  let clicks = 0;
  run.addEventListener("click", event => { clicks++; event.stopImmediatePropagation(); });
  const app = { id: "test", name: "Test", inputs: [
    { key: "image", type: "image" }, { key: "reference", type: "image", required: false },
    { key: "prompt", type: "textarea" }
  ] };
  state.currentApp = app;
  state.formValues = {};
  modules.workspace.bindWorkspaceActions();
  modules.comfyui.bindActions();
  const render = () => modules.workspace.renderWorkspace();
  render();

  const hint = find("#psDocumentStatus");
  check(hint.hidden && hint.closest('[data-reference-slot="image"]'), "hidden below primary image before host snapshot");
  window.bindDocumentStatus(modules.runtime);
  const send = data => window.dispatchEvent(new MessageEvent("message", { data: { type: "pixelrunner.ps.documentChanged", ...data } }));
  const doc = { title: "<img src=x>" + "long".repeat(90), hasActiveDocument: true, width: 1920, height: 1080 };
  send(doc);
  check(!hint.hidden && !hint.title && hint.textContent === "建议 16:9", "canvas ratio only");
  send({ ...doc, hasSelection: true, selectionWidth: 900, selectionHeight: 1200 });
  check(hint.textContent === "建议 3:4", "selection overrides canvas");

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 8;
  const png = canvas.toDataURL();
  canvas.getContext("2d").fillRect(0, 0, 8, 8);
  const other = canvas.toDataURL();
  const data = new DataTransfer();
  data.setData("text/plain", "copied text");
  data.items.add(new File([Uint8Array.from(atob(png.split(",")[1]), c => c.charCodeAt(0))], "clip.png", { type: "image/png" }));
  const options = { bubbles: true, cancelable: true };
  const paste = (target = document.body) => !target.dispatchEvent(new ClipboardEvent("paste", { ...options, clipboardData: data }));
  const enter = keys => find("#dynamicInputContainer textarea").dispatchEvent(new KeyboardEvent("keydown", { ...options, key: "Enter", ...keys }));
  async function imported() {
    for (let i = 0; i < 100 && run.disabled; i++) await new Promise(resolve => setTimeout(resolve, 10));
    check(!run.disabled, "import must release run button");
  }
  check(!paste(find("textarea")), "do not intercept editable paste");
  check(enter({}) && enter({ ctrlKey: true, isComposing: true }), "preserve Enter and IME");
  enter({ ctrlKey: true, repeat: true });
  check(clicks === 0, "ignore repeated submission");
  enter({ ctrlKey: true });
  check(clicks === 1, "Ctrl+Enter");
  check(paste() && run.disabled, "clipboard import locks submission");
  enter({ metaKey: true });
  await imported();
  const note = find('[data-reference-slot="image"] .image-capture-stage-note');
  check(note.contains(hint) && hint.textContent === "建议 3:4" && document.querySelectorAll(".ps-document-ratio").length === 1, "single hint beside source after rebuild");
  note.style.width = "236px";
  window.setTestLocale("en");
  check(hint.textContent === "Suggested 3:4" && note.scrollWidth <= note.clientWidth, "localized narrow image note");
  send({ ...doc, width: 0 });
  check(hint.hidden && !hint.textContent, "hide invalid dimensions");
  send(doc);
  send({ hasActiveDocument: false });
  check(hint.hidden && !hint.textContent, "clear suggestion on document close");
  window.setTestLocale("zh-CN");
  const first = state.formValues.image;
  check(clicks === 1 && first?.uploadDataUrl.startsWith("data:image/jpeg"), "standard image pipeline");
  paste();
  await imported();
  check(state.formValues.reference && state.formValues.image === first, "fill next empty slot");
  paste();
  check(!run.disabled && state.formValues.image === first, "do not overwrite full slots");
  paste(find('[data-reference-slot="image"]'));
  await imported();
  check(state.formValues.image !== first, "explicit paste replaces a slot");
  const previous = state.formValues.image;
  paste(find('[data-reference-slot="image"]'));
  state.currentApp = { ...app, id: "next" };
  await imported();
  check(state.formValues.image === previous, "ignore a stale import after app switch");

  state.currentApp = modules.state.getThirdPartyApp();
  state.formValues = modules.state.getThirdPartyFormValues(state.currentApp);
  render();
  const slots = [...document.querySelectorAll("[data-reference-slot]")].slice(0, 2);
  check(slots.length === 2 && paste() && paste(), "third-party consecutive pastes");
  await imported();
  check(slots.every(slot => state.formValues[slot.dataset.referenceSlot]?.uploadDataUrl), "keep both imports across a third-party render");
  enter({ metaKey: true });
  check(clicks === 2, "third-party Cmd+Enter");

  state.currentApp = null;
  state.workspaceMode = "comfyui";
  Object.assign(state.comfyui, { currentWorkflow: {}, showAllNodes: true, collapsedByWorkflow: { default: { 1: false } },
    currentNodes: [{ nodeId: "1", type: "LoadImage", widgets: [
      { name: "mask", isImageInput: true, isMaskInput: true }, { name: "image", isImageInput: true },
      { name: "prompt", widgetType: "STRING", config: { multiline: true }, value: "" }
    ] }] });
  render();
  check(hint.parentElement === find("#workspaceInputArea"), "hint falls back to form footer without a primary card");
  const assets = state.comfyui.imageAssets;
  check(paste(), "ComfyUI paste");
  await imported();
  check(!assets["1.mask"] && assets["1.image"]?.uploadDataUrl === png, "preserve PNG alpha and skip masks");
  enter({ ctrlKey: true });
  check(clicks === 3, "ComfyUI shortcut");

  const drag = (target, type, dataTransfer) => !target.dispatchEvent(new DragEvent(type, { ...options, dataTransfer }));
  const drop = (transfer, key) => {
    const slot = find(`[data-reference-slot="1.${key}"]`);
    check(drag(slot, "dragover", transfer) && slot.classList.contains("is-drag-over"), "highlight drop target");
    check(drag(slot, "drop", transfer) && !slot.classList.contains("is-drag-over"), "accept drop");
  };
  state.runningTasks = [{ taskId: "task", status: "SUCCESS", appName: "Test", outputs: [{}, { dataUrl: png }, { dataUrl: other }] }];
  find("#taskThumbs").innerHTML = modules.workspace.renderRunningTaskList(state.runningTasks);
  const taskData = new DataTransfer();
  drag(find('img[data-result-source="2"]'), "dragstart", taskData);
  drop(taskData, "mask");
  await imported();
  check(assets["1.mask"]?.dataUrl === other, "drag the actual output, not its filtered position");
  drop(data, "mask");
  await imported();
  check(assets["1.mask"].dataUrl === png, "local file drop");

  // Emulate the existing host transfer without a real network request or filesystem access.
  const gallery = modules.resultGallery;
  let requests = 0;
  modules.runtime.isPluginRuntime = () => true;
  modules.runtime.callHost = async (method, [request]) => {
    if (method === "bridge.fetchImageData" && request.filePath === "test.png") {
      requests++;
      return { ok: true, mimeType: "image/png", transfer: { id: "original", totalChunks: 1 } };
    }
    if (method === "bridge.readTransferChunk" && request.transferId === "original") return { chunk: other.split(",")[1] };
    throw new Error(`Unexpected host call: ${method}`);
  };
  gallery.addTaskResults([{ id: "entry", taskId: "gallery", src: png, filePath: "test.png" }, { id: "second", src: png }]);
  gallery.openModal("entry");
  const modal = find("#resultGalleryModal");
  const thumb = modal.querySelector(".result-gallery-modal-thumb img");
  check(!paste() && enter({ ctrlKey: true }) && clicks === 3, "skip shortcuts behind gallery");
  const transfer = new DataTransfer();
  drag(thumb, "dragstart", transfer);
  check(getComputedStyle(modal).pointerEvents === "none", "expose slots while dragging");
  drag(thumb, "dragend", transfer);
  check(!requests && modal.classList.contains("is-open") && !modal.classList.contains("is-dragging-reference"), "cancel without reading the original");
  drag(thumb, "dragstart", transfer);
  drop(transfer, "image");
  await imported();
  check(requests === 1 && !modal.classList.contains("is-open") && assets["1.image"].dataUrl === other, "drop original and close gallery");
}

async function checkLargeGallery() {
  const { resultGallery: gallery, runtime } = window.PixelRunnerModules;
  const check = (ok, label) => { if (!ok) throw new Error(label); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(predicate, label) {
    document.body.dataset.step = label;
    for (let i = 0; i < 300; i++) {
      if (predicate()) return;
      await wait(20);
    }
    throw new Error(label);
  }
  const heap = () => { window.gc(); return Math.round(performance.memory.usedJSHeapSize / 1024); };
  const active = new Set();
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
  let created = 0, released = 0, reads = 0, cancelled = 0, resume;
  URL.createObjectURL = blob => {
    const url = create(blob);
    active.add(url);
    created++;
    return url;
  };
  URL.revokeObjectURL = url => {
    if (active.delete(url)) released++;
    revoke(url);
  };
  gallery.clearAll();
  const stage = document.getElementById("resultGalleryModalStage");
  const after = () => stage.querySelector(".result-gallery-img-after");
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1152;
  const ctx = canvas.getContext("2d");
  const tile = ctx.createImageData(448, 448);
  let seed = 1;
  for (let i = 0; i < tile.data.length; i += 4) {
    seed = Math.imul(1664525, seed) + 1013904223 | 0;
    tile.data[i] = seed & 255;
    tile.data[i + 1] = seed >>> 8 & 255;
    tile.data[i + 2] = seed >>> 16 & 255;
    tile.data[i + 3] = 255;
  }
  function sample(i) {
    ctx.fillStyle = `rgb(${i * 5},85,120)`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.putImageData(tile, i * 12, 0);
    return canvas.toDataURL("image/jpeg", 0.9);
  }
  const original = sample(0);
  runtime.callHost = async (method, [request]) => {
    if (method === "bridge.fetchImageData") {
      reads++;
      if (request.filePath === "slow.jpg") await new Promise(resolve => { resume = resolve; });
      return { ok: true, mimeType: "image/jpeg", transfer: { id: request.filePath, totalChunks: 1 } };
    }
    if (method === "bridge.readTransferChunk") return { chunk: original.split(",")[1] };
    if (method === "bridge.releaseTransfer") { cancelled++; return {}; }
    throw new Error(method);
  };
  const start = heap();
  let rawBytes = 0;
  for (let i = 0; i < 33; i++) {
    const previewDataUrl = sample(i);
    if (i >= 3) rawBytes += previewDataUrl.length;
    gallery.addTaskResults({ id: `big${i}`, taskId: `task${i}`, filePath: `${i}.jpg`, previewDataUrl, originalPreviewSrc: original });
  }
  check(gallery.getItems().length === 30 && !gallery.findItemByTaskId("task2"), "evict first three results");
  await until(() => gallery.getItems().every(item => item.thumbnailSrc), "thumbnail queue stalled");
  const thumbBytes = gallery.getItems().reduce((total, entry) => total + entry.thumbnailSrc.length, 0);
  check(!reads && thumbBytes < rawBytes / 4, "no eager host reads; reduced thumbnail payload");
  gallery.openModal("big32", { viewMode: "grid" });
  const grid = [...stage.querySelectorAll(".result-gallery-grid-cell img")];
  const strip = [...document.querySelectorAll(".result-gallery-modal-thumb img")];
  check(grid.length === 4 && strip.length === 30, "grid and strip count");
  await until(() => [...grid, ...strip].every(image => image.naturalWidth), "thumbnail dimensions");
  check([...grid, ...strip].every(image => image.naturalWidth === 320 && image.naturalHeight === 180), "only thumbnails in strip/grid");
  check(reads === 0, "grid never requests originals");
  const full = heap();
  grid[1].dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  grid.length = strip.length = 0;
  await until(() => after()?.naturalWidth === 2048, "selected original did not load");
  check(reads === 1 && active.size === 1, "one active full-size preview");
  const toggle = document.querySelector('[data-action="gallery-toggle-split"]');
  toggle.click();
  check(!stage.querySelector(".result-gallery-img-before").hasAttribute("src"), "disabled comparison releases source");
  document.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }));
  check(stage.querySelector(".result-gallery-img-before").src === original, "on-demand comparison");
  document.dispatchEvent(new KeyboardEvent("keyup", { code: "Space" }));
  toggle.click();
  for (let i = 3; i <= 32; i++) gallery.selectItem(`big${i}`);
  check(!active.size, "changing selection revokes immediately");
  await until(() => active.size === 1, "final selection loaded");
  check(reads === 2, "coalesce rapid selections");
  gallery.updateItemPreview("task32", 0, original);
  check(!active.size, "preview replacement cleanup");
  await until(() => active.size === 1, "replacement loaded");
  gallery.removeItemsByTaskId("task32");
  check(!active.size, "task deletion cleanup");
  gallery.selectItem("big3");
  await until(() => active.size === 1, "oldest loaded");
  gallery.addTaskResults([{ id: "slow", filePath: "slow.jpg" }, { id: "inline", dataUrl: original }], { selectNewest: false });
  check(!active.size, "selected eviction cleanup");
  await until(() => resume, "pending host read");
  gallery.selectItem("inline");
  resume();
  await until(() => cancelled === 1, "stale host transfer cancelled");
  check(after().src === original && !active.size, "no stale overwrite or leaked URL");
  gallery.selectItem("big31");
  await until(() => active.size === 1, "loaded before close");
  gallery.closeModal();
  check(!active.size, "close cleanup");
  gallery.openModal("big31");
  await until(() => active.size === 1, "loaded before deletion");
  gallery.removeItem("big31");
  check(!active.size, "delete cleanup");
  gallery.selectItem("big30");
  await until(() => active.size === 1, "loaded before clear");
  gallery.clearAll();
  check(!active.size && released === created, "all object URLs released");
  runtime.callHost = async () => { throw new Error("expired file"); };
  gallery.addTaskResults({ id: "expired", filePath: "expired.jpg", previewDataUrl: original });
  gallery.openModal("expired");
  await until(() => after()?.naturalWidth === 320, "late thumbnail fallback after missing original");
  await wait(120);
  check(after().naturalWidth === 320 && !active.size, "expired file keeps thumbnail visible");
  gallery.clearAll();
  URL.createObjectURL = create;
  URL.revokeObjectURL = revoke;
  await wait(100);
  return `33 HD results: ${rawBytes} preview chars to ${thumbBytes} thumbnail chars; ${released}/${created} object URLs released; JS heap KiB start/full/clear ${start}/${full}/${heap()}`;
}

async function checkGallerySession() {
  const { resultGallery: gallery, runtime, workspace } = window.PixelRunnerModules;
  const check = (ok, label) => { if (!ok) throw new Error(label); };
  const find = selector => document.querySelector(selector);
  const click = action => find(`[data-action="gallery-${action}"]`).click();
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const canvas = document.createElement("canvas");
  const sample = width => { canvas.width = width; return canvas.toDataURL(); };
  const thumbnailSrc = sample(10), original = sample(640), comparison = sample(800);
  const filePath = "gallery-cache:g-origin-1.png", beforePath = "gallery-cache:g-before-1.png";
  const items = [{ id: "saved", filePath, beforePath, thumbnailSrc, appName: "Saved" },
    { id: "another", filePath: "gallery-cache:g-another-1.png", thumbnailSrc: "", appName: "Another" }];
  let ids = items.map(item => item.id), placed, reads = 0;
  const updates = [];
  runtime.callHost = async (method, [payload]) => {
    if (method === "gallery.restore") return { items };
    if (method === "gallery.update") {
      updates.push(payload);
      ids = payload.clear ? [] : ids.filter(id => !payload.remove?.includes(id));
      return { ids };
    }
    if (method === "bridge.fetchImageData") {
      reads++;
      return { ok: true, dataUrl: payload.filePath === beforePath ? comparison : original };
    }
    throw Error(method);
  };
  workspace.placeGalleryItem = async (item, options) => { placed = { item, options }; return { placed: true }; };
  await gallery.restoreSession();
  const open = find("#btnOpenGallery");
  check(!open.hidden && gallery.getItems().length === 2 && !reads && !updates.length, "restore without eagerly loading originals");
  open.click();
  if (!find('[data-action="gallery-toggle-split"]').classList.contains("is-active")) click("toggle-split");
  await wait(150);
  check(find(".result-gallery-img-after").src === original && find(".result-gallery-img-before").src === comparison, "restored split comparison");
  for (let i = 0; i < 100 && !gallery.getItems()[1].thumbnailSrc; i++) await wait(20);
  check(updates.some(update => update.patches?.some(patch => patch.id === "another" && patch.thumbnailSrc && patch.thumbnailSrc !== original)), "repair missing thumbnail on open");
  check(!find('[data-action="gallery-place-source"]'), "no stale document placement");
  click("place-current");
  await wait(10);
  check(placed?.options.targetMode === "active" && placed.item.sourceDocument === null && placed.item.filePath === filePath, "place restored original into active document");
  check(updates.some(update => update.patches?.some(patch => patch.id === "saved" && patch.returned)), "persist placed flag");
  check(!find('[data-action="gallery-use-as-input"]') && find("#resultGalleryModal").classList.contains("is-open"), "restored gallery has no input action");
  click("delete-item");
  await wait(10);
  check(ids.length === 1 && ids[0] === "another", "delete restored item");
  click("clear-all");
  check(gallery.getItems().length === 1, "confirm before clearing unplaced results");
  click("clear-all");
  await wait(10);
  check(open.hidden && !ids.length && updates.some(update => update.clear) && !updates.some(update => update.save), "clear persisted session without rewriting originals");
}

const chrome = process.env.CHROME_PATH || (process.platform === "win32"
  ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" : "google-chrome");
const html = readFileSync("app.html", "utf8");
const inputArea = html.match(/<section id="workspaceInputArea"[\s\S]*?<\/section>/)[0];
const galleryButton = html.match(/<button id="btnOpenGallery"[^>]*><\/button>/)[0];
const modal = html.slice(html.indexOf('<div id="resultGalleryModal"'), html.indexOf('<div id="templateFormModal"'));
const effects = html.slice(html.indexOf('<div id="spaceFxModal"'), html.indexOf('<div id="oilPaintingModal"'))
  + html.slice(html.indexOf('<div id="postFxModal"'), html.indexOf('<div id="glowModal"'));
const parent = realpathSync(tmpdir());
const dir = mkdtempSync(join(parent, "pr-gallery-"));
try {
  buildSync({
    stdin: {
      contents: `import "./src/webview/post-fx/webgl-renderer.js";
        import "./src/webview/runtime.js";
        import { bindDocumentStatus } from "./src/webview/workspace/document-status.js";
        import { setLocale } from "./src/shared/i18n.js";
        window.bindDocumentStatus = bindDocumentStatus;
        window.setTestLocale = setLocale;
        import "./src/webview/result-gallery.js";
        window.loadEffects = () => {
          require("./src/webview/i18n.js");
          require("./src/webview/ui.js");
          require("./src/webview/post-fx.js");
          require("./src/webview/space-fx.js");
        };
        window.loadWorkspace = () => {
          require("./src/webview/state.js");
          require("./src/webview/templates.js");
          require("./src/webview/workspace.js");
          require("./src/webview/comfyui.js");
        };`,
      resolveDir: process.cwd()
    },
    bundle: true, platform: "browser", loader: { ".worker.js": "text" }, outfile: join(dir, "app.js")
  });
  buildSync({ ...styleOptions, outfile: join(dir, "app.css") });
  const page = join(dir, "test.html");
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="app.css">
    <body><section id="viewWorkspace" class="panel-view active">
      ${inputArea}<button id="btnRun"></button><div id="taskThumbs"></div></section>${galleryButton}${modal}${effects}<script src="app.js"></script><script>
    (async () => { try { (${checkGallery.toString()})(); await (${checkInputShortcuts.toString()})(); const report = await (${checkLargeGallery.toString()})();
      await (${checkGallerySession.toString()})(); await (${checkEffects.toString()})(); document.body.textContent = 'gallery passed: ' + report; }
    catch (error) { document.body.textContent = error.stack; } })();</script>`);
  const output = execFileSync(chrome, ["--headless=new", "--enable-unsafe-swiftshader", "--no-first-run", "--disable-background-networking",
    `--user-data-dir=${join(dir, "profile")}`, "--enable-precise-memory-info", "--js-flags=--expose-gc", "--virtual-time-budget=30000", "--dump-dom", pathToFileURL(page).href],
  { encoding: "utf8", timeout: 25000, stdio: ["ignore", "pipe", "pipe"] });
  const report = output.match(/>gallery passed: ([^<]+)<\/body>/);
  if (!report) throw new Error(output.match(/<body[^>]*>[^<]*/)?.[0] || output.slice(-400));
  console.log(report[1]);
  console.log("Effects passed: preset switching, slider and effect resets, WebGL film and halation, point and path modes, slash and airflow PNG layer compositing");
  console.log("Gallery DOM passed: 30 thumbnails, 60 switches, preview, focus, zoom, split, close, restore, current-document placement, delete, clear");
  console.log("Workspace DOM passed: live canvas and selection ratio hints, paste, shortcuts, stale imports, file/task/gallery drops and ComfyUI masks");
} finally {
  if (dirname(realpathSync(dir)) === parent) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
