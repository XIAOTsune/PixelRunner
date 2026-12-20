import { pickLocaleText as text } from "../../shared/i18n.js";
import { buildComfyLocalImage } from "../local-image.js";

const SLOT = "[data-reference-slot]";
const RESULT_TYPE = "application/x-pixelrunner-result";

function clipboardImage(data) {
  const item = Array.from(data?.items || []).find(entry => entry.kind === "file" && entry.type.startsWith("image/"));
  return item?.getAsFile() || Array.from(data?.files || []).find(file => file.type.startsWith("image/"));
}

export function bindInputShortcuts({ modules, container, runButton, hasVisibleModal, getRunningTasks, resolveResultImage, onImportChange }) {
  const pending = new Set();
  const active = () => container.closest("#viewWorkspace.active") && !hasVisibleModal() && !document.querySelector("dialog[open]");
  const log = (message, level) => modules.ui.logToWorkspace(message, level);
  function hasPendingImport(key) {
    for (const job of pending) {
      if ((!key || key === job.key) && job.isCurrent()) return true;
    }
    return false;
  }
  const available = slot => !slot.closest("[hidden], [inert], .comfy-node-card.is-ignored") && !hasPendingImport(slot.dataset.referenceSlot);

  container.addEventListener("keydown", event => {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey ||
        event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        !event.target.matches?.(".prompt-field textarea[data-form-key], textarea.comfy-field-textarea[data-comfy-param]") || !active()) return;
    event.preventDefault();
    // Reuse the button's validation, cooldown, queue and concurrency rules.
    if (!event.repeat && runButton && !runButton.disabled && !runButton.hidden) runButton.click();
  });

  async function importImage(slot, file, result) {
    const key = slot.dataset.referenceSlot;
    const state = modules.state.state;
    const mode = state.workspaceMode;
    const comfy = mode === "comfyui";
    const destination = () => comfy ? state.comfyui.imageAssets : state.formValues;
    const fields = destination();
    // Third-party apps rebuild their descriptor on each render, including after a sibling slot fills.
    const app = () => comfy ? state.comfyui.currentWorkflow : state.currentApp?.id;
    const originalApp = app();
    const model = fields.model;
    const previous = fields[key];
    const label = slot.getAttribute("aria-label") || key;
    const job = { key, isCurrent: () => mode === state.workspaceMode && originalApp === app() &&
      fields === destination() && fields.model === model && fields[key] === previous };
    pending.add(job);
    let resolved;
    try {
      onImportChange();
      if (result) {
        // Resolve the original only on drop. Never accept file paths or URLs from external drag data.
        resolved = await resolveResultImage(result);
        const dataUrl = resolved.src || result.src || "";
        if (!job.isCurrent()) return;
        file = resolved.blob || (/^data:image\//i.test(dataUrl) && { dataUrl });
        if (!file && dataUrl.startsWith("blob:")) file = await (await fetch(dataUrl)).blob();
        if (!file) throw new Error(text("无法读取返图，请先保存到本地再导入。", "Save the result locally before importing it."));
      }
      const asset = comfy
        ? await buildComfyLocalImage(file, modules.runtime.createId("comfy-img"))
        : modules.workspace.cloneCaptureAsset(await modules.workspace.buildLocalImageAsset(file));
      // An app switch, workflow reload or newer edit must not receive an old async import.
      if (!job.isCurrent()) return;
      fields[key] = asset;
      modules.workspace.renderWorkspace();
      log(text(`图片已填入「${label}」。`, `Image added to “${label}”.`), "success");
    } catch (error) {
      log(text(`图片导入失败：${error.message}`, `Image import failed: ${error.message}`), "error");
    } finally {
      resolved?.revoke?.();
      pending.delete(job);
      onImportChange();
    }
  }

  document.addEventListener("paste", event => {
    const target = event.target?.closest ? event.target : document.activeElement;
    if (!target || event.defaultPrevented || !active() || target.isContentEditable ||
        target.closest("input, textarea, select, [role='textbox']")) return;
    const file = clipboardImage(event.clipboardData);
    if (!file) return;
    const slots = Array.from(container.querySelectorAll(SLOT));
    if (!slots.length) return;
    const focused = target.closest(SLOT);
    const slot = focused && container.contains(focused) ? focused : slots.find(node =>
      available(node) && node.dataset.filled !== "true" && node.dataset.mask !== "true");
    event.preventDefault();
    if (!slot || !available(slot)) {
      log(text("没有可用的空图片栏。请先聚焦要替换的图片栏。", "No empty image slot. Focus a slot to replace its image."), "warn");
      return;
    }
    void importImage(slot, file);
  });

  let draggedResult = null;
  let highlighted = null;
  const gallery = modules.runtime.getById("resultGalleryModal");
  function clearDrag() {
    highlighted?.classList.remove("is-drag-over");
    highlighted = null;
    draggedResult = null;
    gallery?.classList.remove("is-dragging-reference");
  }

  document.addEventListener("dragstart", event => {
    const image = event.target;
    if (event.defaultPrevented || !event.dataTransfer || !image.matches?.("img[data-result-source], .result-gallery-modal-thumb img")) return;
    const thumb = image.closest("[data-gallery-id], [data-task-id]");
    if (!thumb || !container.closest("#viewWorkspace.active") || !container.querySelector(SLOT)) return;
    const { galleryId, taskId } = thumb.dataset;
    if (galleryId) {
      draggedResult = modules.resultGallery.getItems().find(item => item.id === galleryId);
    } else {
      const task = getRunningTasks().find(item => String(item.taskId) === taskId);
      if (!task) return;
      const source = image.dataset.resultSource;
      draggedResult = source === "gallery" ? modules.resultGallery.findItemByTaskId(task.remoteTaskId || task.taskId)
        : source === "task" ? task : task.outputs?.[Number(source)];
    }
    if (!draggedResult) return;
    event.dataTransfer.clearData();
    event.dataTransfer.setData(RESULT_TYPE, "1");
    event.dataTransfer.effectAllowed = "copy";
    if (typeof event.dataTransfer.setDragImage === "function") {
      // Avoid rasterizing a large remote transparent PNG as an OS drag ghost.
      const dragAnchor = (image.naturalWidth > 320 || image.naturalHeight > 320)
        ? (image.closest("button") || image)
        : image;
      const w = Math.max(24, Math.min(64, dragAnchor.clientWidth || 48));
      const h = Math.max(24, Math.min(64, dragAnchor.clientHeight || 48));
      try {
        event.dataTransfer.setDragImage(dragAnchor, Math.round(w / 2), Math.round(h / 2));
      } catch (_) {}
    }
    if (galleryId) gallery.classList.add("is-dragging-reference");
    // The thumbnail can be detached by a status update before dragend bubbles to the document.
    image.addEventListener("dragend", clearDrag, { once: true });
  });
  const internal = data => draggedResult && Array.from(data.types).includes(RESULT_TYPE);
  container.addEventListener("dragover", event => {
    const slot = event.target.closest(SLOT);
    const data = event.dataTransfer;
    if (!slot || !data || !(internal(data) || Array.from(data.types).includes("Files"))) return;
    event.preventDefault();
    if (!available(slot)) {
      data.dropEffect = "none";
      return;
    }
    const zone = slot.querySelector("[data-image-drop-zone]") || slot;
    if (highlighted !== zone) highlighted?.classList.remove("is-drag-over");
    highlighted = zone;
    highlighted.classList.add("is-drag-over");
    data.dropEffect = "copy";
  });
  container.addEventListener("dragleave", event => {
    const slot = event.target.closest(SLOT);
    if (slot && !slot.contains(event.relatedTarget) && slot.contains(highlighted)) {
      highlighted.classList.remove("is-drag-over");
      highlighted = null;
    }
  });
  container.addEventListener("drop", event => {
    const slot = event.target.closest(SLOT);
    const data = event.dataTransfer;
    if (!slot || !data) return;
    const result = internal(data) ? draggedResult : null;
    const file = data.files?.[0];
    if (!result && !file) return;
    event.preventDefault();
    event.stopPropagation();
    const accepted = available(slot);
    if (accepted && result && gallery?.classList.contains("is-dragging-reference")) modules.resultGallery.closeModal();
    clearDrag();
    if (!accepted) return;
    if (!result && !file.type.startsWith("image/") && !/\.(jpe?g|png|webp|gif|bmp|tiff?)$/i.test(file.name)) {
      log(text("请拖入图片文件。", "Drop an image file here."), "warn");
      return;
    }
    void importImage(slot, file, result);
  });
  return hasPendingImport;
}
