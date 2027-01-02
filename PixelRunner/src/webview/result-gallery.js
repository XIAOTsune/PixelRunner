import { MAX_GALLERY_ITEMS } from "../shared/gallery-limits.js";
import { createGallerySession } from "./gallery-session.js";
import { createStagePreview, createThumbnailQueue } from "./gallery-previews.js";
import { pickLocaleText } from "../shared/i18n.js";

(function initResultGalleryModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});

  const galleryState = {
    items: [],
    selectedId: "",
    modalOpen: false,
    viewMode: "single",
    compareSplit: 50,
    compareSplitEnabled: true,
    holdOriginal: false,
    zoom: 1,
    panX: 0,
    panY: 0,
    placingId: ""
  };

  let draggingSplit = false;
  let draggingPan = false;
  let panStartX = 0;
  let panStartY = 0;
  let panOriginX = 0;
  let panOriginY = 0;
  let actionsBound = false;
  let clearConfirmTimer = 0;
  const galleryImageSources = new WeakMap();
  const stagePreview = createStagePreview((item, isCurrent) => modules.workspace.resolveResultImage(item, isCurrent), syncGalleryImage);
  const beforePreview = createStagePreview((item, isCurrent) => modules.workspace.resolveResultImage(item, isCurrent), syncGalleryImage);
  let session;
  let touchTimer;
  const thumbnails = createThumbnailQueue(item => {
    session?.sync();
    if (item.taskId) modules.workspace?.refreshTaskThumbnails?.();
    if (!galleryState.modalOpen) return;
    const modal = modules.runtime.getById("resultGalleryModal");
    if (!modal) return;
    if (item.id === galleryState.selectedId) {
      const after = modal.querySelector(".result-gallery-img-after");
      if (after) stagePreview.show(item, after);
    }
    for (const button of modal.querySelectorAll(".result-gallery-modal-thumb, .result-gallery-grid-cell")) {
      if (button.dataset.galleryId === item.id) syncGalleryImage(button.querySelector("img"), item.thumbnailSrc);
    }
  });

  function pickText(zh, en, params) {
    return pickLocaleText(zh, en, params);
  }

  function esc(value) {
    return modules.runtime && typeof modules.runtime.escapeHtml === "function"
      ? modules.runtime.escapeHtml(value)
      : String(value || "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
  }

  function createItemId() {
    if (modules.runtime && typeof modules.runtime.createId === "function") {
      return modules.runtime.createId("gal");
    }
    return `gal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function getEngineLabel(engine) {
    const key = String(engine || "").trim().toLowerCase();
    if (key === "comfyui") return "ComfyUI";
    if (key === "thirdparty" || key === "grs" || key === "gemini") return pickText("第三方 API", "3rd-Party API");
    if (key === "demo") return pickText("V3.1 演示", "V3.1 Demo");
    return "RunningHub";
  }

  function formatTimeShort(ts) {
    const d = new Date(Number(ts) || Date.now());
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }

  function getSelectedItem() {
    if (!galleryState.items.length) return null;
    const found = galleryState.items.find((item) => item.id === galleryState.selectedId);
    if (found) return found;
    galleryState.selectedId = galleryState.items[0].id;
    return galleryState.items[0];
  }

  function getSelectedIndex() {
    const item = getSelectedItem();
    if (!item) return -1;
    return galleryState.items.findIndex((entry) => entry.id === item.id);
  }

  function resetTransform() {
    galleryState.zoom = 1;
    galleryState.panX = 0;
    galleryState.panY = 0;
  }

  function clampZoom(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 1;
    return Math.min(4, Math.max(0.5, Math.round(num * 100) / 100));
  }

  function getItems() {
    return galleryState.items.slice();
  }

  // A reload can interrupt thumbnail generation after the original was saved.
  // Recover missing previews only while the gallery is visible, two at a time.
  function recoverThumbnail(item) {
    if (!item.restored || item.thumbnailSrc || item.deferRemoteThumbnail) return;
    thumbnails.schedule(item, item.filePath
      ? isCurrent => modules.workspace.resolveResultImage(item, isCurrent)
      : item.outputUrl);
  }

  function restoreSession() {
    if (session || !modules.runtime?.isPluginRuntime?.()) return;
    const warned = new Set();
    session = createGallerySession({
      onError(kind) {
        if (warned.has(kind)) return;
        warned.add(kind);
        const message = kind === "update"
          ? pickText("画廊更改未能保存，重启后可能再次显示已删除的图片。", "Gallery changes could not be saved. Deleted items may return after restarting.")
          : kind === "restore"
            ? pickText("画廊恢复失败，本次仅保留在内存中。", "Gallery restoration failed. This session is in memory only.")
            : pickText("部分画廊图片未能缓存，请在关闭前保存原图。", "Some results could not be cached. Save the originals before closing.");
        modules.ui?.logToWorkspace?.(message, "warn");
      },
      runtime: modules.runtime, getItems, evict: removeItem,
      merge(records) {
        // New results may have arrived while the host was validating the cache.
        for (const row of records) {
          if (galleryState.items.length >= MAX_GALLERY_ITEMS) break;
          if (galleryState.items.some(item => item.id === row.id) || findItemByTaskId(row.taskId, row.outputIndex)) continue;
          const item = {
            ...row, restored: true, dataUrl: "", sourceDocument: null, resultImage: null,
            comparison: row.beforePath ? { filePath: row.beforePath } : null
          };
          galleryState.items.push(item);
          if (galleryState.modalOpen) recoverThumbnail(item);
        }
        getSelectedItem();
        renderStrip();
        if (galleryState.modalOpen) renderModal();
      }
    });
    return session.restore();
  }

  function addTaskResults(entries, options = {}) {
    const list = Array.isArray(entries) ? entries : [entries];
    const added = [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const raw = list[i];
      if (!raw || typeof raw !== "object") continue;
      const filePath = String(raw.filePath || "").trim();
      const outputUrl = String(raw.outputUrl || "").trim();
      const mimeType = raw.mimeType || raw.resultImage?.mimeType || "image/png";
      const resultImage = raw.resultImage && typeof raw.resultImage === "object" ? { ...raw.resultImage } : null;
      const inline = raw.dataUrl || (!filePath && resultImage?.base64 ? `data:${mimeType};base64,${resultImage.base64}` : "");
      if (resultImage) delete resultImage.base64;
      const localSrc = String(raw.src || raw.previewDataUrl || inline || "").trim();
      if (!localSrc && !filePath && !outputUrl) continue;
      // Avoid firing a concurrent remote GET outputUrl when the host already
      // downloaded a local filePath or is actively downloading for placement.
      const deferRemoteThumbnail = Boolean(options.deferRemoteThumbnail || raw.deferRemoteThumbnail) && !filePath && !localSrc && Boolean(outputUrl);
      const src = localSrc || (!filePath && !deferRemoteThumbnail ? outputUrl : "");
      // Preserve one full source for inline-only results. A file preview is not
      // an original, even if delivered as a large Base64 string by the host.
      const previewOnly = !filePath && !inline && !outputUrl;
      const dataUrl = filePath ? "" : String(inline || (previewOnly ? localSrc : "")).trim();

      const item = {
        id: String(raw.id || createItemId()),
        taskId: String(raw.taskId || "").trim(),
        outputIndex: Number.isFinite(Number(raw.outputIndex)) ? Math.max(0, Number(raw.outputIndex)) : 0,
        batchGroupId: String(raw.batchGroupId || "").trim(),
        batchIndex: Number(raw.batchIndex) || 0,
        batchTotal: Number(raw.batchTotal) || 1,
        engine: String(raw.engine || "runninghub").trim(),
        appName: String(raw.appName || "AI 任务").trim(),
        promptSummary: String(raw.promptSummary || "").trim().slice(0, 180),
        label: String(raw.label || "").trim(),
        thumbnailSrc: String(raw.thumbnailSrc || "").trim(),
        dataUrl,
        outputUrl,
        deferRemoteThumbnail,
        previewOnly,
        filePath,
        mimeType,
        resultImage,
        originalPreviewSrc: String(raw.originalPreviewSrc || "").trim(),
        sourceDocument: raw.sourceDocument && typeof raw.sourceDocument === "object" ? raw.sourceDocument : null,
        returned: Boolean(raw.returned),
        createdAt: Number(raw.createdAt) || Date.now()
      };

      if (!item.thumbnailSrc && src) {
        if (src.startsWith("data:") && src.length < 4096) item.thumbnailSrc = src;
        thumbnails.schedule(item, src);
      }
      galleryState.items.unshift(item);
      added.unshift(item);
    }

    if (galleryState.items.length > MAX_GALLERY_ITEMS) {
      const newest = new Set(added);
      const kept = new Set([...galleryState.items].sort((a, b) =>
        Number(newest.has(b)) - Number(newest.has(a)) || (b.usedAt || b.createdAt) - (a.usedAt || a.createdAt)
      ).slice(0, MAX_GALLERY_ITEMS));
      galleryState.items = galleryState.items.filter(item => {
        if (kept.has(item)) return true;
        thumbnails.cancel(item);
        return false;
      });
    }

    if (added.length > 0 && (options.selectNewest !== false || !galleryState.selectedId)) {
      galleryState.selectedId = added[0].id;
    }

    renderStrip();
    if (galleryState.modalOpen) {
      renderModal();
    }
    return added;
  }

  function markTaskReturned(taskId, returned = true) {
    const key = String(taskId || "").trim();
    if (!key) return;
    let changed = false;
    galleryState.items.forEach((item) => {
      if (item.taskId === key && item.returned !== Boolean(returned)) {
        item.returned = Boolean(returned);
        changed = true;
      }
    });
    if (changed) {
      renderStrip();
      if (galleryState.modalOpen) renderModal();
    }
  }

  function markItemReturned(itemId, returned = true) {
    const item = galleryState.items.find((entry) => entry.id === itemId);
    if (!item) return;
    item.returned = Boolean(returned);
    renderStrip();
    if (galleryState.modalOpen) renderModal();
  }

  function removeItem(itemId, { syncTaskCard = false } = {}) {
    const idx = galleryState.items.findIndex((entry) => entry.id === itemId);
    if (idx < 0) return;
    const removed = galleryState.items[idx];
    thumbnails.cancel(removed);
    galleryState.items.splice(idx, 1);
    renderStrip();
    if (galleryState.selectedId === itemId) {
      const next = galleryState.items[Math.min(idx, galleryState.items.length - 1)] || null;
      galleryState.selectedId = next ? next.id : "";
    }
    if (
      syncTaskCard &&
      removed &&
      removed.taskId &&
      !galleryState.items.some((entry) => entry.taskId === removed.taskId) &&
      modules.workspace &&
      typeof modules.workspace.deleteRunningTask === "function"
    ) {
      modules.workspace.deleteRunningTask(removed.taskId);
    }
    if (galleryState.items.length === 0 && galleryState.modalOpen) {
      closeModal();
    } else if (galleryState.modalOpen) {
      renderModal();
    }
  }

  function findItemByTaskId(taskId, outputIndex) {
    const key = String(taskId || "").trim();
    if (!key) return null;
    const matches = galleryState.items.filter((item) => item.taskId === key);
    if (!matches.length) return null;
    return outputIndex === undefined
      ? matches[0]
      : matches.find((item) => item.outputIndex === Number(outputIndex)) || null;
  }

  function updateItemPreview(taskId, outputIndex = 0, previewSrc = "", { thumbnail = false } = {}) {
    const key = String(taskId || "").trim();
    const src = String(previewSrc || "").trim();
    if (!key || !src) return false;
    const target = findItemByTaskId(key, outputIndex);
    if (!target) return false;
    thumbnails.cancel(target);
    target.deferRemoteThumbnail = false;
    if (!thumbnail && target.previewOnly) target.dataUrl = src;
    target.thumbnailSrc = thumbnail || src.length < 4096 ? src : "";
    if (!thumbnail) {
      thumbnails.schedule(target, src);
      if (target.id === galleryState.selectedId) stagePreview.release();
    }
    renderStrip();
    if (galleryState.modalOpen) renderModal();
    return true;
  }

  function resumeDeferredThumbnails(taskId, { allowRemote = true } = {}) {
    const key = String(taskId || "").trim();
    if (!key) return 0;
    let resumed = 0;
    let selectedChanged = false;
    for (const item of galleryState.items) {
      if (item.taskId !== key || !item.deferRemoteThumbnail) continue;
      item.deferRemoteThumbnail = false;
      resumed += 1;
      if (item.id === galleryState.selectedId) selectedChanged = true;
      if (item.thumbnailSrc) continue;
      if (item.filePath && modules.workspace && typeof modules.workspace.resolveResultImage === "function") {
        thumbnails.schedule(item, isCurrent => modules.workspace.resolveResultImage(item, isCurrent));
      } else if (allowRemote !== false && item.outputUrl) {
        thumbnails.schedule(item, item.outputUrl);
      }
    }
    if (selectedChanged && galleryState.modalOpen) renderModal();
    return resumed;
  }

  function removeItemsByTaskId(taskId) {
    const key = String(taskId || "").trim();
    if (!key) return;
    session?.removeTask(key);
    const before = galleryState.items.length;
    galleryState.items = galleryState.items.filter(item => {
      if (item.taskId !== key) return true;
      thumbnails.cancel(item);
      return false;
    });
    if (galleryState.items.length === before) return;
    renderStrip();
    if (!galleryState.items.some((item) => item.id === galleryState.selectedId)) {
      galleryState.selectedId = galleryState.items[0] ? galleryState.items[0].id : "";
    }
    if (galleryState.items.length === 0 && galleryState.modalOpen) {
      closeModal();
    } else if (galleryState.modalOpen) {
      renderModal();
    }
  }

  function clearAll() {
    if (clearConfirmTimer) window.clearTimeout(clearConfirmTimer);
    clearConfirmTimer = 0;
    galleryState.clearConfirmPending = false;
    galleryState.items.forEach(thumbnails.cancel);
    galleryState.items = [];
    session?.clear();
    renderStrip();
    galleryState.selectedId = "";
    resetTransform();
    if (galleryState.modalOpen) {
      closeModal();
    }
  }

  function openModal(itemId = "", { viewMode = "single" } = {}) {
    galleryState.viewMode = viewMode;
    if (!galleryState.items.length) return;
    if (itemId && galleryState.items.some((item) => item.id === itemId)) {
      galleryState.selectedId = itemId;
    } else if (!getSelectedItem()) {
      galleryState.selectedId = galleryState.items[0].id;
    }
    galleryState.holdOriginal = false;
    resetTransform();
    if (!galleryState.modalOpen) galleryState.items.forEach(recoverThumbnail);
    galleryState.modalOpen = true;
    renderModal();
    if (modules.workspace && typeof modules.workspace.setModalOpen === "function") {
      modules.workspace.setModalOpen("resultGalleryModal", true);
    } else {
      const modal = modules.runtime && modules.runtime.getById("resultGalleryModal");
      if (modal) modal.classList.add("is-open");
    }
  }

  function closeModal() {
    galleryState.modalOpen = false;
    if (galleryState.clearConfirmPending) {
      window.clearTimeout(clearConfirmTimer);
      galleryState.clearConfirmPending = false;
      renderStrip();
    }
    for (const item of galleryState.items) if (item.restored && !item.thumbnailSrc) thumbnails.cancel(item);
    beforePreview.release();
    stagePreview.release();
    galleryState.holdOriginal = false;
    draggingSplit = false;
    draggingPan = false;
    // Release the hidden image elements without deleting any gallery entries.
    for (const id of ["resultGalleryModalStage", "resultGalleryModalThumbs"]) {
      const container = modules.runtime?.getById(id);
      if (container) container.textContent = "";
    }
    if (modules.workspace && typeof modules.workspace.setModalOpen === "function") {
      modules.workspace.setModalOpen("resultGalleryModal", false);
    } else {
      const modal = modules.runtime && modules.runtime.getById("resultGalleryModal");
      if (modal) modal.classList.remove("is-open");
    }
  }

  function selectItem(itemId) {
    if (!galleryState.items.some((item) => item.id === itemId)) return;
    galleryState.selectedId = itemId;
    renderStrip();
    if (galleryState.modalOpen) {
      renderModal();
    }
  }

  function stepSelection(delta) {
    if (galleryState.items.length <= 1) return;
    const idx = getSelectedIndex();
    const nextIdx = (idx + delta + galleryState.items.length) % galleryState.items.length;
    galleryState.selectedId = galleryState.items[nextIdx].id;
    renderStrip();
    if (galleryState.modalOpen) renderModal();
  }

  function renderStrip() {
    session?.sync();
    const open = modules.runtime?.getById?.("btnOpenGallery");
    if (open) {
      open.hidden = !galleryState.items.length;
      open.textContent = `${pickText("画廊", "Gallery")} ${galleryState.items.length}`;
    }
    const clear = modules.runtime?.getById?.("btnClearGallery");
    if (clear) clear.textContent = galleryState.clearConfirmPending ? pickText("确认清空?", "Confirm?") : pickText("清空画廊", "Clear gallery");
  }

  function applyStageTransformInPlace() {
    const modal = modules.runtime && modules.runtime.getById("resultGalleryModal");
    if (!modal) return;
    const transform = `translate(${galleryState.panX}px, ${galleryState.panY}px) scale(${galleryState.zoom})`;
    modal.querySelectorAll(".result-gallery-zoom-layer").forEach((el) => {
      el.style.transform = transform;
    });
    const zoomLabel = modal.querySelector("[data-gallery-zoom-readout]");
    if (zoomLabel) {
      zoomLabel.textContent = `${Math.round(galleryState.zoom * 100)}%`;
    }
  }

  function applyCompareSplitInPlace() {
    const modal = modules.runtime && modules.runtime.getById("resultGalleryModal");
    if (!modal) return;
    const stage = modal.querySelector(".result-gallery-single-viewport");
    if (!stage) return;
    const before = stage.querySelector(".result-gallery-img-before");
    const item = getSelectedItem();
    const visible = galleryState.compareSplitEnabled || galleryState.holdOriginal;
    if (before && visible && item.comparison) beforePreview.show(item.comparison, before);
    else {
      beforePreview.release();
      if (before) syncGalleryImage(before, visible ? item.originalPreviewSrc : "");
    }
    const splitPct = Math.max(0, Math.min(100, galleryState.compareSplit));
    stage.style.setProperty("--gallery-split", `${splitPct}%`);
    stage.classList.toggle("is-hold-original", galleryState.holdOriginal);
    const label = stage.querySelector("[data-gallery-original-label]");
    if (label) label.hidden = !galleryState.holdOriginal;
    modal.querySelector('[data-action="gallery-hold-original"]')?.classList.toggle("is-active", galleryState.holdOriginal);
  }

  function syncGalleryLayout(container, layout) {
    if (container.firstElementChild && container.__galleryLayout === layout) return;
    container.innerHTML = layout;
    container.__galleryLayout = layout;
  }

  function syncGalleryImage(image, src) {
    // Avoid reading large data URLs back out of the DOM on every selection.
    if (galleryImageSources.get(image) === src) return;
    if (src) image.setAttribute("src", src);
    else image.removeAttribute("src");
    galleryImageSources.set(image, src);
  }

  function syncGalleryThumbs(container, selectedId) {
    container.hidden = galleryState.items.length <= 1;
    if (container.hidden) {
      container.textContent = "";
      return;
    }
    const ids = new Set(galleryState.items.map(entry => entry.id));
    const existing = new Map();
    for (const button of Array.from(container.children)) {
      const id = button.dataset.galleryId;
      if (ids.has(id) && !existing.has(id)) existing.set(id, button);
      else button.remove();
    }
    galleryState.items.forEach((entry, index) => {
      let button = existing.get(entry.id);
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.className = "result-gallery-modal-thumb";
        button.dataset.action = "gallery-select-item";
        button.dataset.galleryId = entry.id;
        const image = document.createElement("img");
        image.draggable = true;
        image.loading = "lazy";
        image.decoding = "async";
        button.appendChild(image);
      }
      existing.delete(entry.id);
      const title = entry.label || entry.appName;
      if (button.title !== title) button.title = title;
      const image = button.firstElementChild;
      syncGalleryImage(image, entry.thumbnailSrc);
      const alt = `#${index + 1}`;
      if (image.alt !== alt) image.alt = alt;
      button.classList.toggle("is-selected", entry.id === selectedId);
      const badge = image.nextElementSibling;
      if (entry.returned && !badge) {
        const marker = document.createElement("span");
        marker.className = "result-gallery-thumb-placed";
        marker.textContent = "✓";
        button.appendChild(marker);
      } else if (!entry.returned && badge) badge.remove();
      if (container.children[index] !== button) container.insertBefore(button, container.children[index] || null);
    });
  }

  function renderGrid(stage, selectedIndex) {
    beforePreview.release();
    stagePreview.release();
    const start = Math.floor(selectedIndex / 4) * 4;
    const page = galleryState.items.slice(start, start + 4);
    syncGalleryLayout(stage, `<div class="result-gallery-grid-stage">${page.map((entry, index) => `
      <button type="button" class="result-gallery-grid-cell" data-action="gallery-grid-select" data-gallery-id="${esc(entry.id)}">
        <span class="result-gallery-grid-viewport" data-gallery-pan-surface="1">
          <span class="result-gallery-zoom-layer"><img alt="#${start + index + 1}" decoding="async" draggable="false" /></span>
        </span>
        <span class="result-gallery-grid-badge-row"><span class="result-gallery-grid-badge">#${start + index + 1}</span></span>
      </button>`).join("")}</div>`);
    stage.querySelectorAll(".result-gallery-grid-cell").forEach((cell, index) => {
      cell.classList.toggle("is-selected", start + index === selectedIndex);
      cell.setAttribute("aria-pressed", String(start + index === selectedIndex));
      syncGalleryImage(cell.querySelector("img"), page[index].thumbnailSrc);
    });
  }

  function renderModal() {
    const runtime = modules.runtime;
    if (!runtime || !galleryState.modalOpen) return;
    const item = getSelectedItem();
    if (!item) return;

    const idx = getSelectedIndex();
    const kickerEl = runtime.getById("resultGalleryModalKicker");
    const titleEl = runtime.getById("resultGalleryModalTitle");
    const stageEl = runtime.getById("resultGalleryModalStage");
    const controlsEl = runtime.getById("resultGalleryModalControls");
    const thumbsEl = runtime.getById("resultGalleryModalThumbs");
    const footerEl = runtime.getById("resultGalleryModalFooter");

    const grid = galleryState.viewMode === "grid" && galleryState.items.length > 1;
    const hasOriginal = !grid && Boolean(item.originalPreviewSrc || item.comparison);
    if (session) {
      item.usedAt = Date.now();
      clearTimeout(touchTimer);
      touchTimer = setTimeout(() => session.touch(item.id), 300);
    }

    if (kickerEl) {
      kickerEl.textContent = `${getEngineLabel(item.engine)} · ${formatTimeShort(item.createdAt)}${item.returned ? ` · ${pickText("已贴回", "Placed")}` : ""}`;
    }
    if (titleEl) {
      const labelPart = item.label ? ` · ${item.label}` : "";
      titleEl.textContent = `${idx + 1} / ${galleryState.items.length} · ${item.appName}${labelPart}`;
    }

    if (stageEl && grid) {
      renderGrid(stageEl, idx);
    } else if (stageEl) {
      const showSplit = hasOriginal && galleryState.compareSplitEnabled;
      syncGalleryLayout(stageEl, `
        <div
          class="result-gallery-single-viewport ${showSplit ? "has-split" : ""}"
          data-gallery-pan-surface="1"
        >
          <div class="result-gallery-zoom-layer">
            <img class="result-gallery-img-after" decoding="async" draggable="false" />
            ${
              hasOriginal
                ? `<img class="result-gallery-img-before" decoding="async" alt="${esc(pickText("原图", "Original"))}" draggable="false" />`
                : ""
            }
          </div>
          ${
            showSplit
              ? `
                <span class="result-gallery-compare-tag is-before">${esc(pickText("原图", "Original"))}</span>
                <span class="result-gallery-compare-tag is-after">${esc(pickText("AI 返图", "AI Result"))}</span>
                <div class="result-gallery-split-line" data-gallery-split-handle="1" title="${esc(pickText("左右拖动对比原图与返图", "Drag to compare Before / After"))}">
                  <span class="result-gallery-split-knob">⇆</span>
                </div>
              `
              : hasOriginal
                ? `<span class="result-gallery-compare-tag is-before" data-gallery-original-label hidden>${esc(pickText("正在查看原图", "Viewing Original"))}</span>`
                : ""
          }
        </div>
      `);
      const after = stageEl.querySelector(".result-gallery-img-after");
      if (after.alt !== item.appName) after.alt = item.appName;
      stagePreview.show(item, after);
    }

    if (controlsEl) {
      syncGalleryLayout(controlsEl, `
        <div class="result-gallery-controls-left">
          ${galleryState.items.length > 1 ? `<button class="mini-btn" type="button" data-action="gallery-view-mode" data-gallery-view="${grid ? "single" : "grid"}">${grid ? esc(pickText("单图", "Single")) : "2×2"}</button>` : ""}
          ${
            hasOriginal
              ? `
                <button class="mini-btn" type="button" data-action="gallery-toggle-split">${esc(pickText("卷帘对比", "Split Compare"))}</button>
                <button class="mini-btn" type="button" data-action="gallery-hold-original" title="${esc(pickText("按住此按钮或空格键对比原图", "Hold or press Space to view original"))}">${esc(pickText("按住看原图", "Hold Original"))}</button>
              `
              : ""
          }
        </div>
        <div class="result-gallery-controls-right">
          <button class="mini-btn" type="button" data-action="gallery-zoom-out" title="${esc(pickText("缩小", "Zoom out"))}">−</button>
          <button class="mini-btn" type="button" data-action="gallery-zoom-reset" data-gallery-zoom-readout="1" title="${esc(pickText("重置缩放与位置", "Reset zoom"))}">100%</button>
          <button class="mini-btn" type="button" data-action="gallery-zoom-in" title="${esc(pickText("放大", "Zoom in"))}">+</button>
        </div>
      `);
      controlsEl.querySelector('[data-action="gallery-toggle-split"]')?.classList.toggle("is-active", galleryState.compareSplitEnabled);
    }
    applyStageTransformInPlace();
    applyCompareSplitInPlace();

    if (thumbsEl) syncGalleryThumbs(thumbsEl, item.id);

    if (footerEl) {
      const busy = galleryState.placingId === item.id;
      const autoBlend = Boolean(modules.blendMatch && typeof modules.blendMatch.getSettings === "function" && modules.blendMatch.getSettings().autoEnabled);
      const autoDetail = modules.state?.state?.settings?.autoDetailTransferEnabled === true;
      const postBadges = [
        autoBlend ? pickText("自动对齐校色", "Auto Blend") : "",
        autoDetail ? pickText("自动细节迁移", "Auto Detail") : ""
      ].filter(Boolean);
      const postHint = postBadges.length
        ? `<span class="result-gallery-post-hint">${esc(pickText(`回贴联动：${postBadges.join(" + ")}`, `Post chain: ${postBadges.join(" + ")}`))}</span>`
        : "";

      footerEl.innerHTML = `
        ${postHint ? `<div class="result-gallery-footer-meta">${postHint}</div>` : ""}
        <div class="result-gallery-footer-actions">
          <button class="primary-btn result-gallery-primary-btn" type="button" data-action="${item.restored ? "gallery-place-current" : "gallery-place-source"}" data-gallery-id="${esc(item.id)}" ${busy ? "disabled" : ""}>${esc(busy ? pickText("正在贴回...", "Placing...") : item.restored ? pickText("贴到当前文档", "Place to Current") : pickText("贴回原选区", "Place to Source"))}</button>
          ${!window.pixelRunnerDesktop && modules.runtime.isPluginRuntime() ? `<button class="mini-btn" type="button" data-action="gallery-reveal-original" data-gallery-id="${esc(item.id)}">${esc(pickText("打开原图文件夹", "Open Originals Folder"))}</button>` : ""}
          <button class="mini-btn result-gallery-delete-btn" type="button" data-action="gallery-delete-item" data-gallery-id="${esc(item.id)}">${esc(pickText("删除", "Delete"))}</button>
        </div>
      `;
    }
  }

  async function placeItem(itemId, targetMode = "source") {
    const item = galleryState.items.find((entry) => entry.id === itemId) || getSelectedItem();
    if (!item || galleryState.placingId) return;
    galleryState.placingId = item.id;
    if (galleryState.modalOpen) renderModal();
    try {
      if (modules.workspace && typeof modules.workspace.placeGalleryItem === "function") {
        const res = await modules.workspace.placeGalleryItem(item, { targetMode });
        if (res && !res.queued && res.ok !== false && res.placed !== false) {
          markItemReturned(item.id, true);
        }
      } else {
        markItemReturned(item.id, true);
        if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
          modules.ui.logToWorkspace(pickText("已将画廊返图贴回工作区。", "Placed gallery item."), "success");
        }
      }
    } catch (error) {
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(
          pickText(`从画廊贴回失败：${error && error.message ? error.message : error}`, `Failed to place from gallery: ${error && error.message ? error.message : error}`),
          "error", { stage: "place", taskId: item.taskId, appName: item.appName, hint: "place" }
        );
      }
    } finally {
      galleryState.placingId = "";
      renderStrip();
      if (galleryState.modalOpen) renderModal();
    }
  }

  async function saveOriginal(itemId) {
    const item = galleryState.items.find(entry => entry.id === itemId) || getSelectedItem();
    if (!item) return;
    let resolved;
    try {
      resolved = await modules.workspace.resolveResultImage(item);
      if (!resolved.src) throw new Error(pickText("原图不可用。", "Original unavailable."));
      const link = document.createElement("a");
      link.href = resolved.src;
      link.download = `pixelrunner-${item.engine || "ai"}-${Date.now()}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      modules.ui?.logToWorkspace?.(pickText("已触发返图保存下载。", "Triggered image download."), "success");
    } catch (error) {
      modules.ui?.logToWorkspace?.(error.message, "error");
    } finally {
      if (resolved?.revoke) setTimeout(resolved.revoke, 0);
    }
  }

  // ==================== Browser Preview Demo Generator ====================
  // Generates crisp, visually distinct Before/After preview cards ONLY in browser preview mode
  // so users can interactively test split-compare and 2x2 grid sync-zoom without Photoshop.

  function createDemoSourceCanvas(width = 768, height = 768) {
    if (typeof document === "undefined" || typeof document.createElement !== "function") return null;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, "#1c2536");
    bg.addColorStop(0.55, "#2d3b52");
    bg.addColorStop(1, "#18202c");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Soft studio key light
    const glow = ctx.createRadialGradient(width * 0.35, height * 0.32, 30, width * 0.35, height * 0.32, width * 0.52);
    glow.addColorStop(0, "rgba(255, 224, 188, 0.45)");
    glow.addColorStop(1, "rgba(255, 224, 188, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    // Stylized portrait silhouette & geometric studio subject
    ctx.fillStyle = "#e8c8b0";
    ctx.beginPath();
    ctx.arc(width * 0.5, height * 0.42, width * 0.17, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#3c4a66";
    ctx.beginPath();
    ctx.ellipse(width * 0.5, height * 0.86, width * 0.34, height * 0.3, 0, Math.PI, Math.PI * 2);
    ctx.fill();

    // Subtle facial shading details
    ctx.fillStyle = "rgba(70, 48, 42, 0.72)";
    ctx.beginPath();
    ctx.arc(width * 0.44, height * 0.40, 9, 0, Math.PI * 2);
    ctx.arc(width * 0.56, height * 0.40, 9, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, width - 48, height - 48);

    ctx.fillStyle = "rgba(255,255,255,0.82)";
    ctx.font = "600 22px system-ui, -apple-system, sans-serif";
    ctx.fillText("ORIGINAL INPUT · 原图样本", 44, height - 44);
    return canvas;
  }

  function renderDemoVariantDataUrl(baseCanvas, variantIndex, promptSummary) {
    const variants = [
      { name: "自然精修 · 暖调光", tint: "rgba(255, 178, 118, 0.24)", rim: "rgba(255, 222, 165, 0.52)", badge: "#f59e0b", contrast: 1.08 },
      { name: "冷调电影 · 胶片感", tint: "rgba(74, 168, 226, 0.26)", rim: "rgba(128, 232, 255, 0.48)", badge: "#0ea5e9", contrast: 1.14 },
      { name: "柔焦逆光 · 梦幻辉", tint: "rgba(244, 134, 186, 0.24)", rim: "rgba(255, 210, 234, 0.58)", badge: "#ec4899", contrast: 1.04 },
      { name: "棚拍锐利 · 高反差", tint: "rgba(110, 231, 183, 0.20)", rim: "rgba(196, 255, 232, 0.45)", badge: "#10b981", contrast: 1.22 }
    ];
    const v = variants[variantIndex % variants.length];
    const canvas = document.createElement("canvas");
    canvas.width = baseCanvas.width;
    canvas.height = baseCanvas.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { dataUrl: "", label: v.name };

    ctx.drawImage(baseCanvas, 0, 0);

    // Apply stylized lighting/color grade overlay
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const rimGrad = ctx.createRadialGradient(
      canvas.width * (0.25 + (variantIndex % 4) * 0.16),
      canvas.height * 0.26,
      20,
      canvas.width * 0.5,
      canvas.height * 0.45,
      canvas.width * 0.65
    );
    rimGrad.addColorStop(0, v.rim);
    rimGrad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rimGrad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();

    ctx.fillStyle = v.tint;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle specular eye-light & light flare difference
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.beginPath();
    ctx.arc(canvas.width * 0.44 - 3, canvas.height * 0.40 - 3, 3.2, 0, Math.PI * 2);
    ctx.arc(canvas.width * 0.56 - 3, canvas.height * 0.40 - 3, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Top badge
    ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
    ctx.fillRect(36, 36, 320, 44);
    ctx.fillStyle = v.badge;
    ctx.fillRect(36, 36, 8, 44);
    ctx.fillStyle = "#ffffff";
    ctx.font = "600 20px system-ui, -apple-system, sans-serif";
    ctx.fillText(`AI 候选 #${variantIndex + 1} · ${v.name}`, 56, 65);

    if (promptSummary) {
      ctx.fillStyle = "rgba(15, 23, 42, 0.68)";
      ctx.fillRect(36, canvas.height - 96, canvas.width - 72, 60);
      ctx.fillStyle = "rgba(241, 245, 249, 0.92)";
      ctx.font = "500 17px system-ui, -apple-system, sans-serif";
      const snippet = promptSummary.replace(/\s+/g, " ").slice(0, 42);
      ctx.fillText(`Prompt: ${snippet}${promptSummary.length > 42 ? "..." : ""}`, 52, canvas.height - 59);
    }

    return {
      dataUrl: canvas.toDataURL("image/png"),
      label: v.name
    };
  }

  async function generateDemoBatch({ count = 1, appName = "第三方 API", engine = "demo", promptSummary = "", originalPreviewSrc = "" } = {}) {
    const n = Math.min(4, Math.max(1, Number(count) || 1));
    let baseCanvas = null;
    if (originalPreviewSrc && typeof Image !== "undefined") {
      baseCanvas = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const maxSide = 768;
          const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
          const c = document.createElement("canvas");
          c.width = Math.max(256, Math.round((img.width || 768) * scale));
          c.height = Math.max(256, Math.round((img.height || 768) * scale));
          const ctx = c.getContext("2d");
          if (ctx) ctx.drawImage(img, 0, 0, c.width, c.height);
          resolve(c);
        };
        img.onerror = () => resolve(null);
        img.src = originalPreviewSrc;
      });
    }
    if (!baseCanvas) {
      baseCanvas = createDemoSourceCanvas(768, 768);
    }
    if (!baseCanvas) return [];

    const resolvedOriginal = originalPreviewSrc || baseCanvas.toDataURL("image/png");
    const batchGroupId = createItemId();
    const entries = [];
    for (let i = 0; i < n; i += 1) {
      const rendered = renderDemoVariantDataUrl(baseCanvas, i, promptSummary);
      entries.push({
        taskId: `demo-${batchGroupId}-${i + 1}`,
        batchGroupId,
        batchIndex: i + 1,
        batchTotal: n,
        engine,
        appName,
        promptSummary,
        label: rendered.label,
        src: rendered.dataUrl,
        dataUrl: rendered.dataUrl,
        originalPreviewSrc: resolvedOriginal,
        returned: false,
        createdAt: Date.now() + i
      });
    }
    return addTaskResults(entries, { selectNewest: true });
  }

  function bindActions() {
    if (actionsBound) return;
    actionsBound = true;
    const runtime = modules.runtime;
    const closeBtn = runtime && runtime.getById("resultGalleryModalClose");
    const backdrop = runtime && runtime.getById("resultGalleryBackdrop");

    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    if (backdrop) backdrop.addEventListener("click", closeModal);

    document.addEventListener("click", (event) => {
      const target = event.target && event.target.closest("[data-action]");
      if (!target) return;
      const action = target.getAttribute("data-action");

      if (action === "gallery-open-item") {
        event.preventDefault();
        openModal(target.getAttribute("data-gallery-id") || "", { viewMode: "single" });
        return;
      }
      if (action === "gallery-open-single") {
        event.preventDefault();
        openModal("", { viewMode: "single" });
        return;
      }
      if (action === "gallery-open-grid") {
        event.preventDefault();
        openModal("", { viewMode: "grid" });
        return;
      }
      if (action === "gallery-clear-all") {
        event.preventDefault();
        const hasUnplaced = galleryState.items.some((item) => !item.returned);
        if (hasUnplaced && !galleryState.clearConfirmPending) {
          galleryState.clearConfirmPending = true;
          renderStrip();
          if (clearConfirmTimer) window.clearTimeout(clearConfirmTimer);
          clearConfirmTimer = window.setTimeout(() => {
            clearConfirmTimer = 0;
            if (galleryState.clearConfirmPending) {
              galleryState.clearConfirmPending = false;
              renderStrip();
            }
          }, 3000);
          if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
            modules.ui.logToWorkspace(
              pickText("画廊中仍有未贴回的返图。再次点击「确认清空?」将删除画廊缓存，重启后无法恢复。", "Unplaced results remain. Confirm to delete the gallery cache. This cannot be undone."),
              "warn"
            );
          }
          return;
        }
        clearAll();
        return;
      }
      if (action === "gallery-quick-place") {
        event.preventDefault();
        event.stopPropagation();
        void placeItem(target.getAttribute("data-gallery-id") || "", "source");
        return;
      }
      if (action === "gallery-view-mode") {
        event.preventDefault();
        const mode = target.getAttribute("data-gallery-view") === "grid" ? "grid" : "single";
        galleryState.viewMode = mode;
        resetTransform();
        galleryState.holdOriginal = false;
        renderModal();
        return;
      }
      if (action === "gallery-select-item" || action === "gallery-grid-select") {
        event.preventDefault();
        selectItem(target.getAttribute("data-gallery-id") || "");
        return;
      }
      if (action === "gallery-prev") {
        event.preventDefault();
        stepSelection(-1);
        return;
      }
      if (action === "gallery-next") {
        event.preventDefault();
        stepSelection(1);
        return;
      }
      if (action === "gallery-toggle-split") {
        event.preventDefault();
        galleryState.compareSplitEnabled = !galleryState.compareSplitEnabled;
        galleryState.holdOriginal = false;
        renderModal();
        return;
      }
      if (action === "gallery-zoom-in") {
        event.preventDefault();
        galleryState.zoom = clampZoom(galleryState.zoom * 1.25);
        applyStageTransformInPlace();
        return;
      }
      if (action === "gallery-zoom-out") {
        event.preventDefault();
        galleryState.zoom = clampZoom(galleryState.zoom / 1.25);
        applyStageTransformInPlace();
        return;
      }
      if (action === "gallery-zoom-reset") {
        event.preventDefault();
        resetTransform();
        applyStageTransformInPlace();
        return;
      }
      if (action === "gallery-place-source") {
        event.preventDefault();
        void placeItem(target.getAttribute("data-gallery-id") || "", "source");
        return;
      }
      if (action === "gallery-reveal-original") {
        event.preventDefault();
        const item = galleryState.items.find((entry) => entry.id === target.getAttribute("data-gallery-id"));
        if (!item || !modules.workspace || typeof modules.workspace.showLocalOriginal !== "function") return;
        target.disabled = true;
        void modules.workspace
          .showLocalOriginal(item)
          .catch((error) => {
            const notice = document.createElement("div");
            notice.className = "subtle-note";
            notice.textContent = error.message;
            target.parentElement?.after(notice);
            modules.ui.logToWorkspace(error.message, "error");
          })
          .finally(() => {
            target.disabled = false;
          });
        return;
      }
      if (action === "gallery-place-current") {
        event.preventDefault();
        void placeItem(target.getAttribute("data-gallery-id") || "", "active");
        return;
      }
      if (action === "gallery-save-item") {
        event.preventDefault();
        void saveOriginal(target.getAttribute("data-gallery-id") || "");
        return;
      }
      if (action === "gallery-delete-item") {
        event.preventDefault();
        removeItem(target.getAttribute("data-gallery-id") || "", { syncTaskCard: true });
      }
    });

    // Double-click grid cell to inspect in single view
    document.addEventListener("dblclick", (event) => {
      const cell = event.target && event.target.closest(".result-gallery-grid-cell");
      if (!cell || !galleryState.modalOpen) return;
      const id = cell.getAttribute("data-gallery-id") || "";
      if (id) galleryState.selectedId = id;
      galleryState.viewMode = "single";
      resetTransform();
      renderModal();
    });

    // Hold original button (pointer down/up)
    document.addEventListener("pointerdown", (event) => {
      if (!galleryState.modalOpen) return;
      const holdBtn = event.target && event.target.closest('[data-action="gallery-hold-original"]');
      if (holdBtn) {
        galleryState.holdOriginal = true;
        applyCompareSplitInPlace();
        return;
      }
      const splitHandle = event.target && event.target.closest("[data-gallery-split-handle]");
      if (splitHandle) {
        event.preventDefault();
        draggingSplit = true;
        return;
      }
      const panSurface = event.target && event.target.closest("[data-gallery-pan-surface]");
      if (panSurface && galleryState.zoom > 1.01) {
        event.preventDefault();
        draggingPan = true;
        panStartX = event.clientX;
        panStartY = event.clientY;
        panOriginX = galleryState.panX;
        panOriginY = galleryState.panY;
      }
    });

    document.addEventListener("pointermove", (event) => {
      if (!galleryState.modalOpen) return;
      if (draggingSplit) {
        const viewport = document.querySelector("#resultGalleryModalStage .result-gallery-single-viewport");
        if (!viewport) return;
        const rect = viewport.getBoundingClientRect();
        if (rect.width > 0) {
          galleryState.compareSplit = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100));
          applyCompareSplitInPlace();
        }
        return;
      }
      if (draggingPan) {
        galleryState.panX = panOriginX + (event.clientX - panStartX);
        galleryState.panY = panOriginY + (event.clientY - panStartY);
        applyStageTransformInPlace();
      }
    });

    const releasePointer = () => {
      if (galleryState.holdOriginal) {
        galleryState.holdOriginal = false;
        applyCompareSplitInPlace();
      }
      draggingSplit = false;
      draggingPan = false;
    };
    document.addEventListener("pointerup", releasePointer);
    document.addEventListener("pointercancel", releasePointer);

    // Wheel zoom (sync across single & 2x2 grid)
    document.addEventListener(
      "wheel",
      (event) => {
        if (!galleryState.modalOpen) return;
        const surface = event.target && event.target.closest("[data-gallery-pan-surface]");
        if (!surface) return;
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
        galleryState.zoom = clampZoom(galleryState.zoom * factor);
        if (galleryState.zoom <= 1.01) {
          galleryState.panX = 0;
          galleryState.panY = 0;
        }
        applyStageTransformInPlace();
      },
      { passive: false }
    );

    // Keyboard shortcuts inside modal: Esc, Left/Right, Hold Space to compare original
    document.addEventListener("keydown", (event) => {
      if (!galleryState.modalOpen) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeModal();
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        stepSelection(-1);
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        stepSelection(1);
        return;
      }
      if (event.code === "Space" && !galleryState.holdOriginal) {
        event.preventDefault();
        galleryState.holdOriginal = true;
        applyCompareSplitInPlace();
      }
    });

    document.addEventListener("keyup", (event) => {
      if (!galleryState.modalOpen) return;
      if (event.code === "Space" && galleryState.holdOriginal) {
        event.preventDefault();
        galleryState.holdOriginal = false;
        applyCompareSplitInPlace();
      }
    });
  }

  modules.resultGallery = {
    bindActions,
    restoreSession,
    addTaskResults,
    markTaskReturned,
    markItemReturned,
    removeItem,
    clearAll,
    openModal,
    closeModal,
    selectItem,
    renderStrip,
    renderModal,
    getItems,
    getSelectedItem,
    findItemByTaskId,
    updateItemPreview,
    resumeDeferredThumbnails,
    removeItemsByTaskId,
    generateDemoBatch
  };
})(window);
