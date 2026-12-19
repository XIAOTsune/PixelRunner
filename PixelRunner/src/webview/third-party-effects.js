import { beginLocalOpen } from "./local-open.js";
import { createCatalogLoader } from "./local-catalog.js";
import {
  EFFECT_CATEGORIES, QUICK_CATEGORY_IDS, getEffectCategoryById, getEffectCategoryIcon
} from "./third-party-effect-categories.js";

const loadCatalog = createCatalogLoader("dist/effect-catalog.js", () => {
  const catalog = globalThis.PixelRunnerEffectCatalog;
  return catalog?.getEffectPresetById ? catalog : null;
});

(function initThirdPartyEffectsModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const MAX_MEMORY_ENTRIES = 120;
  let memorySaveTimer = null;
  let searchDebounceTimer = null;
  let isSearchComposing = false;

  function isEnglish() {
    return Boolean(modules.i18n && typeof modules.i18n.getLocale === "function" && modules.i18n.getLocale() === "en");
  }

  function pickText(zh, en) {
    return isEnglish() ? en : zh;
  }

  function getEffectState() {
    const root = modules.state && modules.state.state;
    if (!root) return {};
    if (!root.thirdPartyEffect || typeof root.thirdPartyEffect !== "object") {
      root.thirdPartyEffect = {
        presetId: "",
        values: {},
        targetFieldKey: "prompt",
        targetEngine: "thirdParty",
        comfyTargetParamKey: "",
        extraNote: "",
        lastCompiledPrompt: "",
        viewMode: "controls",
        manualOverride: false,
        modalOpen: false,
        modalView: "home",
        categoryId: "",
        keyword: "",
        favoritesOnly: false,
        favoriteIds: [],
        paramMemory: {}
      };
    }
    const eff = root.thirdPartyEffect;
    if (!eff.targetFieldKey) eff.targetFieldKey = "prompt";
    if (!eff.targetEngine) eff.targetEngine = "thirdParty";
    return eff;
  }

  function getActivePreset() {
    const eff = getEffectState();
    return catalog && eff.presetId ? catalog.getEffectPresetById(eff.presetId) : null;
  }

  function getCategoryLabel(cat) {
    if (!cat) return pickText("全部效果", "All Effects");
    return pickText(cat.name, cat.nameEn);
  }

  function getPresetTitle(preset) {
    if (!preset) return "";
    return pickText(preset.title, preset.titleEn);
  }

  function getPresetSummary(preset) {
    if (!preset) return "";
    return pickText(preset.summary, preset.summaryEn);
  }

  function getControlLabel(ctrl) {
    if (!ctrl) return "";
    return pickText(ctrl.label, ctrl.labelEn);
  }

  function getPluginStorageOptions() {
    return { requireHost: modules.runtime && modules.runtime.isPluginRuntime() };
  }

  function resolveCurrentTargetEngine() {
    const root = modules.state && modules.state.state;
    if (!root) return "thirdParty";
    if (root.workspaceMode === "comfyui") return "comfyui";
    if (modules.state && typeof modules.state.isThirdPartyApp === "function" && modules.state.isThirdPartyApp(root.currentApp)) {
      return "thirdParty";
    }
    return "runninghub";
  }

  function getEffectiveFieldKey(explicitKey) {
    const eff = getEffectState();
    const cleaned = String(explicitKey || eff.targetFieldKey || "prompt").trim();
    return cleaned || "prompt";
  }

  function isBoundToField(fieldKey, engine = resolveCurrentTargetEngine()) {
    const eff = getEffectState();
    if (!eff.presetId) return false;
    if (engine === "comfyui") {
      return eff.targetEngine === "comfyui" && String(eff.comfyTargetParamKey || "") === String(fieldKey || "");
    }
    if (eff.targetEngine === "comfyui") return false;
    return getEffectiveFieldKey() === String(fieldKey || "prompt");
  }

  let catalog;
  let initializing;
  let opening;

  function initialize() {
    if (catalog) return Promise.resolve();
    if (!initializing) {
      initializing = loadCatalog().then(async library => {
        const keys = modules.state.STORAGE_KEYS;
        const [favorites, memory] = await modules.runtime.storageGetItems([
          keys.THIRD_PARTY_EFFECT_FAVORITES, keys.THIRD_PARTY_EFFECT_MEMORY
        ]).catch(() => [null, null]);
        catalog = library;
        restorePreferences(favorites, memory);
      }).finally(() => { initializing = null; });
    }
    return initializing;
  }

  function restorePreferences(rawFavs, rawMemory) {
    const eff = getEffectState();
    try {
      if (rawFavs) {
        const parsed = JSON.parse(rawFavs);
        if (Array.isArray(parsed)) {
          eff.favoriteIds = [...new Set(parsed.map((id) => String(id || "").trim()).filter((id) => Boolean(catalog.getEffectPresetById(id))))];
        }
      }
    } catch (_) {}

    try {
      if (rawMemory) {
        const parsed = JSON.parse(rawMemory);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const clean = {};
          Object.entries(parsed).forEach(([id, entry]) => {
            const preset = catalog.getEffectPresetById(id);
            if (!preset || !entry || typeof entry !== "object") return;
            clean[id] = {
              values: catalog.normalizeControlValues(preset, entry.values || {}),
              extraNote: String(entry.extraNote || "").slice(0, 300),
              ts: Number(entry.ts) || Date.now()
            };
          });
          eff.paramMemory = clean;
        }
      }
    } catch (_) {}
  }

  async function persistFavorites() {
    const eff = getEffectState();
    const keys = modules.state && modules.state.STORAGE_KEYS;
    if (!keys || !modules.runtime) return;
    try {
      await modules.runtime.storageSetItem(
        keys.THIRD_PARTY_EFFECT_FAVORITES,
        JSON.stringify(Array.isArray(eff.favoriteIds) ? eff.favoriteIds : []),
        getPluginStorageOptions()
      );
    } catch (_) {}
  }

  function schedulePersistMemory() {
    if (memorySaveTimer) window.clearTimeout(memorySaveTimer);
    memorySaveTimer = window.setTimeout(() => {
      memorySaveTimer = null;
      const eff = getEffectState();
      const keys = modules.state && modules.state.STORAGE_KEYS;
      if (!keys || !modules.runtime) return;
      const entries = Object.entries(eff.paramMemory || {})
        .sort((a, b) => (Number(b[1]?.ts) || 0) - (Number(a[1]?.ts) || 0))
        .slice(0, MAX_MEMORY_ENTRIES);
      const compact = Object.fromEntries(entries);
      eff.paramMemory = compact;
      void modules.runtime.storageSetItem(
        keys.THIRD_PARTY_EFFECT_MEMORY,
        JSON.stringify(compact),
        getPluginStorageOptions()
      ).catch(() => {});
    }, 350);
  }

  function rememberCurrentEffect() {
    const eff = getEffectState();
    const preset = getActivePreset();
    if (!preset) return;
    const map = eff.paramMemory && typeof eff.paramMemory === "object" ? eff.paramMemory : (eff.paramMemory = {});
    if (catalog.hasNonDefaultControlValues(preset, eff.values, eff.extraNote)) {
      map[preset.id] = {
        values: catalog.normalizeControlValues(preset, eff.values),
        extraNote: String(eff.extraNote || "").slice(0, 300),
        ts: Date.now()
      };
    } else {
      delete map[preset.id];
    }
    schedulePersistMemory();
  }

  function isFavorite(presetId) {
    const eff = getEffectState();
    return Array.isArray(eff.favoriteIds) && eff.favoriteIds.includes(String(presetId || ""));
  }

  function toggleFavorite(presetId) {
    const id = String(presetId || "").trim();
    if (!catalog?.getEffectPresetById(id)) return false;
    const eff = getEffectState();
    const list = Array.isArray(eff.favoriteIds) ? eff.favoriteIds.slice() : [];
    const idx = list.indexOf(id);
    if (idx >= 0) list.splice(idx, 1);
    else list.unshift(id);
    eff.favoriteIds = list;
    void persistFavorites();
    renderModal();
    return idx < 0;
  }

  function buildFooterStatusText(promptText, manualOverride) {
    const charCount = Array.from(String(promptText || "")).length;
    if (manualOverride) {
      return pickText(
        `已手动微调原文（${charCount} 字）· 调节上方参数将按当前滑块重新生成`,
        `Manual text edit (${charCount} chars) · Adjusting controls will regenerate`
      );
    }
    return pickText(
      `已自动编译 ${charCount} 字提示词 · 可直接「开始运行」或「快捷」收藏`,
      `Compiled ${charCount} chars · Ready to Run or Pin as Quick Action`
    );
  }

  function writePromptToTarget(compiled, { rerenderWorkspace = false } = {}) {
    const eff = getEffectState();
    const engine = eff.targetEngine || resolveCurrentTargetEngine();

    if (engine === "comfyui") {
      const paramKey = String(eff.comfyTargetParamKey || "").trim();
      if (paramKey && modules.comfyui && typeof modules.comfyui.setParamValueFromExternal === "function") {
        modules.comfyui.setParamValueFromExternal(paramKey, compiled, { rerender: rerenderWorkspace });
      }
      return;
    }

    const fieldKey = getEffectiveFieldKey();
    if (modules.state && modules.state.state && modules.state.state.formValues) {
      modules.state.state.formValues[fieldKey] = compiled;
    }

    if (rerenderWorkspace) {
      if (modules.workspace && typeof modules.workspace.renderWorkspace === "function") {
        modules.workspace.renderWorkspace();
      }
      return;
    }

    const container = modules.runtime && modules.runtime.getById("dynamicInputContainer");
    if (container) {
      const promptEl = container.querySelector(`textarea[data-form-key="${fieldKey}"]`);
      if (promptEl && promptEl.value !== compiled) {
        promptEl.value = compiled;
      }
      const promptField = promptEl ? promptEl.closest(".prompt-field") : container.querySelector(".prompt-field");
      if (promptField) {
        const hintEl = promptField.querySelector(".prompt-length-hint");
        if (hintEl && modules.workspace && typeof modules.workspace.formatPromptLengthHint === "function") {
          const info = modules.workspace.formatPromptLengthHint(compiled);
          hintEl.textContent = info.text;
          hintEl.classList.toggle("is-warning", info.warning);
        }
        const statusEl = promptField.querySelector(".tp-effect-footer-status");
        if (statusEl) {
          statusEl.textContent = buildFooterStatusText(compiled, false);
        }
        const preset = getActivePreset();
        const resetBtn = promptField.querySelector('[data-action="tp-effect-reset"]');
        if (resetBtn && preset) {
          const dirty = catalog.hasNonDefaultControlValues(preset, eff.values, eff.extraNote);
          resetBtn.disabled = !dirty;
        }
      }
    }
    if (modules.workspace && typeof modules.workspace.updateRunButtonState === "function") {
      modules.workspace.updateRunButtonState();
    }
  }

  function syncCompiledPromptToWorkspace({ rerenderWorkspace = false } = {}) {
    const eff = getEffectState();
    const preset = getActivePreset();
    if (!preset) return "";
    const compiled = catalog.compileEffectPrompt(preset, eff.values, eff.extraNote);
    eff.lastCompiledPrompt = compiled;
    eff.manualOverride = false;
    writePromptToTarget(compiled, { rerenderWorkspace });
    return compiled;
  }

  function syncExternalPromptState(fieldKey) {
    const eff = getEffectState();
    if (!eff.presetId) return;
    if (resolveCurrentTargetEngine() === "comfyui") return;
    const targetKey = getEffectiveFieldKey(fieldKey);
    if (targetKey !== getEffectiveFieldKey()) return;
    const currentPrompt = String((modules.state.state.formValues && modules.state.state.formValues[targetKey]) || "");
    if (!eff.manualOverride && eff.lastCompiledPrompt && currentPrompt !== eff.lastCompiledPrompt) {
      eff.presetId = "";
      eff.values = {};
      eff.extraNote = "";
      eff.lastCompiledPrompt = "";
      eff.viewMode = "controls";
      eff.manualOverride = false;
    }
  }

  function selectEffectPreset(presetId) {
    const preset = catalog?.getEffectPresetById(presetId);
    if (!preset) return null;
    const eff = getEffectState();
    const remembered = eff.paramMemory && eff.paramMemory[preset.id];
    const initialValues = remembered
      ? catalog.normalizeControlValues(preset, remembered.values)
      : catalog.getDefaultControlValues(preset);
    const initialNote = remembered ? String(remembered.extraNote || "") : "";

    eff.presetId = preset.id;
    eff.values = initialValues;
    eff.extraNote = initialNote;
    eff.viewMode = "controls";
    eff.manualOverride = false;
    eff.categoryId = preset.category;

    closeModal();
    syncCompiledPromptToWorkspace({ rerenderWorkspace: true });

    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(
        pickText(
          `已启用图形化效果「${preset.title}」，可拖动下方滑块精准微调参数。`,
          `Loaded visual effect "${preset.titleEn}". Adjust controls below.`
        ),
        "success"
      );
    }
    return preset;
  }

  function resetActiveEffect() {
    const eff = getEffectState();
    const preset = getActivePreset();
    if (!preset) return;
    eff.values = catalog.getDefaultControlValues(preset);
    eff.extraNote = "";
    if (eff.paramMemory && eff.paramMemory[preset.id]) {
      delete eff.paramMemory[preset.id];
      schedulePersistMemory();
    }
    syncCompiledPromptToWorkspace({ rerenderWorkspace: true });
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(
        pickText(`已恢复「${preset.title}」的默认参数。`, `Reset "${preset.titleEn}" to defaults.`),
        "info"
      );
    }
  }

  function clearActiveEffect({ clearPrompt = true } = {}) {
    const eff = getEffectState();
    const prev = getActivePreset();
    eff.presetId = "";
    eff.values = {};
    eff.extraNote = "";
    eff.lastCompiledPrompt = "";
    eff.viewMode = "controls";
    eff.manualOverride = false;
    if (clearPrompt) {
      writePromptToTarget("", { rerenderWorkspace: true });
    } else if (eff.targetEngine === "comfyui") {
      if (modules.comfyui && typeof modules.comfyui.renderWorkspace === "function") {
        modules.comfyui.renderWorkspace();
      }
    } else if (modules.workspace && typeof modules.workspace.renderWorkspace === "function") {
      modules.workspace.renderWorkspace();
    }
    if (prev && modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(
        pickText(
          clearPrompt ? `已关闭图形化效果「${prev.title}」。` : `已切回自由编辑模式（保留当前提示词）。`,
          clearPrompt ? `Closed visual effect "${prev.titleEn}".` : "Switched to plain prompt mode."
        ),
        "info"
      );
    }
  }

  function toggleViewMode() {
    const eff = getEffectState();
    if (!getActivePreset()) return;
    eff.viewMode = eff.viewMode === "raw" ? "controls" : "raw";
    if (eff.targetEngine === "comfyui") {
      if (modules.comfyui && typeof modules.comfyui.renderWorkspace === "function") {
        modules.comfyui.renderWorkspace();
      }
      return;
    }
    if (modules.workspace && typeof modules.workspace.renderWorkspace === "function") {
      modules.workspace.renderWorkspace();
    }
  }

  function markRawPromptEdited(rawText) {
    const eff = getEffectState();
    if (!eff.presetId) return;
    eff.manualOverride = String(rawText || "") !== String(eff.lastCompiledPrompt || "");
    const statusEl = document.querySelector("#dynamicInputContainer .tp-effect-footer-status");
    if (statusEl) {
      statusEl.textContent = buildFooterStatusText(rawText, eff.manualOverride);
    }
  }

  // ==================== Modal Rendering ====================

  function setModalOpen(open) {
    const eff = getEffectState();
    eff.modalOpen = Boolean(open);
    if (modules.workspace && typeof modules.workspace.setModalOpen === "function") {
      modules.workspace.setModalOpen("effectPresetModal", Boolean(open));
      return;
    }
    const modal = modules.runtime && modules.runtime.getById("effectPresetModal");
    if (!modal) return;
    modal.classList.toggle("is-open", Boolean(open));
    document.body.classList.toggle("modal-open", Boolean(open) || Boolean(document.querySelector(".overlay-modal.is-open")));
  }

  async function openModal(options = {}) {
    opening?.cancel();
    if (!catalog) {
      const app = modules.state.state.currentApp;
      const engine = resolveCurrentTargetEngine();
      const intent = opening = beginLocalOpen(modules, pickText("正在加载效果库…", "Loading effect library…"));
      const stale = () => app !== modules.state.state.currentApp || engine !== resolveCurrentTargetEngine();
      try {
        await initialize();
      } catch (_) {
        if (stale()) intent.cancel();
        else intent.fail(pickText("效果库加载失败，请重试。", "Could not load the effect library. Please retry."));
        return;
      }
      if (!intent.cancel() || stale()) return;
    }
    const eff = getEffectState();
    const nextEngine = options.targetEngine || resolveCurrentTargetEngine();
    const nextFieldKey = options.targetFieldKey
      ? String(options.targetFieldKey).trim()
      : nextEngine === "thirdParty"
        ? "prompt"
        : eff.targetFieldKey || "prompt";

    const changedTarget =
      (nextEngine === "comfyui" && (eff.targetEngine !== "comfyui" || String(options.comfyTargetParamKey || "") !== eff.comfyTargetParamKey)) ||
      (nextEngine !== "comfyui" && (eff.targetEngine === "comfyui" || (options.targetFieldKey && eff.targetFieldKey !== nextFieldKey)));

    eff.targetEngine = nextEngine;
    if (nextEngine === "comfyui") {
      eff.comfyTargetParamKey = String(options.comfyTargetParamKey || eff.comfyTargetParamKey || "");
    } else {
      eff.targetFieldKey = nextFieldKey;
      eff.comfyTargetParamKey = "";
    }
    if (changedTarget) {
      eff.presetId = "";
      eff.values = {};
      eff.extraNote = "";
      eff.lastCompiledPrompt = "";
    }

    if (options.categoryId !== undefined) {
      eff.categoryId = String(options.categoryId || "");
      eff.modalView = options.view || "list";
      eff.keyword = "";
      eff.favoritesOnly = Boolean(options.favoritesOnly);
    } else if (options.favoritesOnly) {
      eff.categoryId = "";
      eff.modalView = "list";
      eff.keyword = "";
      eff.favoritesOnly = true;
    } else if (options.view === "list") {
      eff.modalView = "list";
    } else {
      eff.modalView = "home";
      eff.categoryId = "";
      eff.keyword = "";
      eff.favoritesOnly = false;
    }
    renderModal();
    setModalOpen(true);
  }

  function closeModal() {
    opening?.cancel();
    setModalOpen(false);
  }

  function getTargetEngineKicker() {
    const eff = getEffectState();
    if (eff.targetEngine === "comfyui") {
      return pickText("ComfyUI 文本节点 · 图形化效果预设", "ComfyUI Text Node · Visual Effects");
    }
    if (eff.targetEngine === "runninghub") {
      return pickText("RunningHub 提示词 · 图形化效果预设", "RunningHub Prompt · Visual Effects");
    }
    return pickText("图形化效果预设库 · 专注单项精准调参", "Visual Effect Presets · Focused Single-Effect Tuning");
  }

  function renderModal() {
    if (!catalog) return;
    const runtime = modules.runtime;
    const eff = getEffectState();
    const headerBar = runtime.getById("effectPresetToolbar");
    const bodyEl = runtime.getById("effectPresetBody");
    const searchInput = runtime.getById("effectPresetSearchInput");
    const kickerEl = document.querySelector("#effectPresetModal .card-kicker");
    if (kickerEl) kickerEl.textContent = getTargetEngineKicker();
    if (!bodyEl) return;

    const favCount = Array.isArray(eff.favoriteIds) ? eff.favoriteIds.length : 0;
    const totalCount = catalog.EFFECT_PRESETS.length;
    const isListView = eff.modalView === "list" || Boolean(String(eff.keyword || "").trim()) || Boolean(eff.favoritesOnly);

    if (searchInput && document.activeElement !== searchInput) {
      searchInput.value = eff.keyword || "";
    }

    if (headerBar) {
      if (!isListView) {
        headerBar.innerHTML = `
          <div class="effect-toolbar-left">
            <span class="effect-toolbar-icon">${getEffectCategoryIcon("all")}</span>
            <strong class="effect-toolbar-title">${runtime.escapeHtml(pickText("全部效果分类", "All Effect Categories"))}</strong>
          </div>
          <div class="effect-toolbar-meta">${runtime.escapeHtml(pickText(`${EFFECT_CATEGORIES.length} 类 · ${totalCount} 个效果`, `${EFFECT_CATEGORIES.length} groups · ${totalCount} effects`))}</div>
          <div class="effect-toolbar-actions">
            <button class="mini-btn effect-fav-filter-btn ${eff.favoritesOnly ? "is-active" : ""}" type="button" data-action="effect-modal-favorites" title="${runtime.escapeHtml(pickText("只看收藏", "Favorites only"))}">★ ${favCount}</button>
          </div>
        `;
      } else {
        const catObj = eff.categoryId ? getEffectCategoryById(eff.categoryId) : null;
        const iconSvg = eff.favoritesOnly && !catObj
          ? '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m12 3.5 2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17.4 6.6 20.3l1-6.1-4.4-4.3 6.1-.9L12 3.5Z"/></svg>'
          : getEffectCategoryIcon(catObj ? catObj.id : "all");
        const listTitle = String(eff.keyword || "").trim()
          ? pickText(`搜索「${eff.keyword.trim()}」`, `Search "${eff.keyword.trim()}"`)
          : eff.favoritesOnly && !catObj
            ? pickText("已收藏效果", "Favorite Effects")
            : getCategoryLabel(catObj);
        const matches = catalog.searchEffectPresets({
          categoryId: eff.categoryId,
          keyword: eff.keyword,
          favoritesOnly: eff.favoritesOnly,
          favoriteIds: eff.favoriteIds
        });
        headerBar.innerHTML = `
          <div class="effect-toolbar-left">
            <button class="mini-btn effect-back-btn" type="button" data-action="effect-modal-back">← ${runtime.escapeHtml(pickText("分类", "Categories"))}</button>
            <span class="effect-toolbar-icon">${iconSvg}</span>
            <strong class="effect-toolbar-title">${runtime.escapeHtml(listTitle)}</strong>
          </div>
          <div class="effect-toolbar-meta">${runtime.escapeHtml(pickText(`${matches.length} 个`, `${matches.length}`))}</div>
          <div class="effect-toolbar-actions">
            <button class="mini-btn effect-fav-filter-btn ${eff.favoritesOnly ? "is-active" : ""}" type="button" data-action="effect-modal-toggle-fav-filter" title="${runtime.escapeHtml(pickText("筛选收藏", "Filter favorites"))}">★</button>
          </div>
        `;
      }
    }

    if (!isListView) {
      renderModalHomeGrid(bodyEl);
    } else {
      renderModalPresetList(bodyEl);
    }
  }

  function renderModalHomeGrid(container) {
    const runtime = modules.runtime;
    const counts = catalog.getEffectCategoryCounts();
    const totalCount = catalog.EFFECT_PRESETS.length;

    const allCard = `
      <button class="effect-cat-card effect-cat-card-all" type="button" data-action="effect-select-category" data-effect-category="">
        <span class="effect-cat-count">${totalCount}</span>
        <span class="effect-cat-emblem" data-tone="accent">${getEffectCategoryIcon("all")}</span>
        <span class="effect-cat-name">${runtime.escapeHtml(pickText("全部", "All"))}</span>
      </button>
    `;

    const catCards = EFFECT_CATEGORIES.map((cat) => {
      const count = counts[cat.id] || 0;
      const escapedId = runtime.escapeHtml(cat.id);
      return `
        <button class="effect-cat-card" type="button" data-action="effect-select-category" data-effect-category="${escapedId}" data-tone="${runtime.escapeHtml(cat.tone || "sky")}">
          ${count > 0 ? `<span class="effect-cat-count">${count}</span>` : ""}
          <span class="effect-cat-emblem" data-tone="${runtime.escapeHtml(cat.tone || "sky")}">${getEffectCategoryIcon(cat.id)}</span>
          <span class="effect-cat-name">${runtime.escapeHtml(getCategoryLabel(cat))}</span>
        </button>
      `;
    }).join("");

    container.innerHTML = `<div class="effect-cat-grid">${allCard}${catCards}</div>`;
  }

  function renderModalPresetList(container) {
    const runtime = modules.runtime;
    const eff = getEffectState();
    const activeId = String(eff.presetId || "");
    const list = catalog.searchEffectPresets({
      categoryId: eff.categoryId,
      keyword: eff.keyword,
      favoritesOnly: eff.favoritesOnly,
      favoriteIds: eff.favoriteIds
    });

    if (list.length === 0) {
      container.innerHTML = `
        <div class="picker-empty effect-empty-state">
          <strong>${runtime.escapeHtml(eff.favoritesOnly ? pickText("还没有收藏的效果", "No favorite effects yet") : pickText("没有找到匹配的效果", "No matching effects"))}</strong>
          <p>${runtime.escapeHtml(eff.favoritesOnly ? pickText("点击任意效果右侧的星标即可收藏，方便高频调用。", "Click the star on any effect to bookmark it.") : pickText("试试换个关键词，或支持中文拼音首字母（如 mbjx / hs / lg）。", "Try another keyword or return to browse all categories."))}</p>
        </div>
      `;
      return;
    }

    const showCatBadge = !eff.categoryId || Boolean(String(eff.keyword || "").trim());
    const cards = list.map((preset) => {
      const id = runtime.escapeHtml(preset.id);
      const fav = isFavorite(preset.id);
      const isActive = activeId === preset.id;
      const catObj = getEffectCategoryById(preset.category);
      const ctrlCount = Array.isArray(preset.controls) ? preset.controls.length : 0;
      const hasMemory = Boolean(eff.paramMemory && eff.paramMemory[preset.id]);

      return `
        <article class="effect-preset-card ${isActive ? "is-active" : ""} ${fav ? "is-favorite" : ""}" data-effect-preset-id="${id}">
          <button class="effect-preset-main" type="button" data-action="effect-apply-preset" data-effect-preset-id="${id}">
            <span class="effect-preset-emblem" data-tone="${runtime.escapeHtml((catObj && catObj.tone) || "sky")}">${getEffectCategoryIcon(preset.category)}</span>
            <span class="effect-preset-copy">
              <span class="effect-preset-title-row">
                <strong class="effect-preset-title">${runtime.escapeHtml(getPresetTitle(preset))}</strong>
                ${isActive ? `<span class="effect-pill is-active">${runtime.escapeHtml(pickText("使用中", "Active"))}</span>` : ""}
              </span>
              <span class="effect-preset-summary">${runtime.escapeHtml(getPresetSummary(preset))}</span>
              <span class="effect-preset-meta">
                ${showCatBadge && catObj ? `<span class="effect-pill">${runtime.escapeHtml(getCategoryLabel(catObj))}</span>` : ""}
                <span class="effect-pill is-param">${runtime.escapeHtml(pickText(`${ctrlCount} 项参数`, `${ctrlCount} controls`))}</span>
                ${hasMemory ? `<span class="effect-pill is-saved">${runtime.escapeHtml(pickText("已调参", "Customized"))}</span>` : ""}
              </span>
            </span>
          </button>
          <div class="effect-preset-side-actions">
            <button class="effect-icon-btn effect-star-btn ${fav ? "is-starred" : ""}" type="button" data-action="effect-toggle-favorite" data-effect-preset-id="${id}" title="${runtime.escapeHtml(fav ? pickText("取消收藏", "Unfavorite") : pickText("收藏效果", "Favorite"))}" aria-label="${runtime.escapeHtml(fav ? pickText("取消收藏", "Unfavorite") : pickText("收藏效果", "Favorite"))}">${fav ? "★" : "☆"}</button>
          </div>
        </article>
      `;
    }).join("");

    container.innerHTML = `<div class="effect-preset-list">${cards}</div>`;
  }

  // ==================== Inline Cross-Engine Workspace Components ====================

  function renderPromptToolbarButton(fieldKey = "prompt", options = {}) {
    const runtime = modules.runtime;
    const engine = options.engine || resolveCurrentTargetEngine();
    const bound = isBoundToField(fieldKey, engine);
    const label = pickText("效果库", "Effects");
    const title = pickText(
      "打开图形化效果预设库（按部位/光影/风格精准单选调参）",
      "Open visual effect presets with interactive controls"
    );
    const dataAttrs = engine === "comfyui"
      ? `data-effect-engine="comfyui" data-comfy-param-key="${runtime.escapeHtml(fieldKey)}"`
      : `data-effect-engine="${runtime.escapeHtml(engine)}" data-effect-field-key="${runtime.escapeHtml(fieldKey)}"`;
    return `<button class="mini-btn effect-trigger-btn ${bound ? "is-active" : ""}" type="button" data-action="open-effect-preset-modal" ${dataAttrs} title="${runtime.escapeHtml(title)}"><span class="effect-trigger-icon" aria-hidden="true">${getEffectCategoryIcon("all")}</span><span>${runtime.escapeHtml(label)}</span></button>`;
  }

  function renderInlineQuickBar(fieldKey = "prompt", engine = "thirdParty") {
    const runtime = modules.runtime;
    const chipsHtml = QUICK_CATEGORY_IDS.map((catId) => {
      const cat = getEffectCategoryById(catId);
      if (!cat) return "";
      const label = pickText(cat.shortName, cat.shortNameEn);
      return `<button class="tp-quick-cat-pill" type="button" data-action="open-effect-category-quick" data-effect-category="${runtime.escapeHtml(cat.id)}" data-effect-field-key="${runtime.escapeHtml(fieldKey)}" data-effect-engine="${runtime.escapeHtml(engine)}" data-tone="${runtime.escapeHtml(cat.tone)}"><span class="tp-quick-cat-icon">${getEffectCategoryIcon(cat.id)}</span><span>${runtime.escapeHtml(label)}</span></button>`;
    }).join("");

    return `
      <div class="tp-effect-quickbar" role="region" aria-label="${runtime.escapeHtml(pickText("图形化效果快捷入口", "Quick visual effects"))}">
        <div class="tp-effect-quickbar-chips">
          ${chipsHtml}
          <button class="tp-quick-cat-pill tp-quick-cat-more" type="button" data-action="open-effect-preset-modal" data-effect-field-key="${runtime.escapeHtml(fieldKey)}" data-effect-engine="${runtime.escapeHtml(engine)}">${runtime.escapeHtml(pickText(`全部 ${EFFECT_CATEGORIES.length} 类 ›`, `All ${EFFECT_CATEGORIES.length} ›`))}</button>
        </div>
      </div>
    `;
  }

  function renderSingleControl(ctrl, value) {
    const runtime = modules.runtime;
    const escapedId = runtime.escapeHtml(ctrl.id);
    const label = runtime.escapeHtml(getControlLabel(ctrl));

    if (ctrl.type === "slider") {
      const min = Number(ctrl.min ?? 0);
      const max = Number(ctrl.max ?? 100);
      const step = Number(ctrl.step ?? 5);
      const numVal = Number.isFinite(Number(value)) ? Number(value) : Number(ctrl.default ?? 50);
      const pct = max > min ? Math.round(((numVal - min) / (max - min)) * 100) : 0;
      const levelText = catalog.describeSliderLevel(numVal, ctrl);
      const desc = pickText(ctrl.desc, ctrl.descEn);
      return `
        <div class="tp-ctrl-row tp-ctrl-slider-row">
          <div class="tp-ctrl-head">
            <span class="tp-ctrl-label">${label}</span>
            <span class="tp-ctrl-val-badge" data-tp-slider-val="${escapedId}">${runtime.escapeHtml(levelText)} · ${runtime.escapeHtml(String(numVal))}${runtime.escapeHtml(ctrl.unit || "%")}</span>
          </div>
          <input
            class="tp-ctrl-range"
            type="range"
            min="${min}"
            max="${max}"
            step="${step}"
            value="${numVal}"
            style="--fill:${pct}%"
            data-tp-ctrl-type="slider"
            data-tp-ctrl-id="${escapedId}"
            aria-label="${label}"
          />
          ${desc ? `<span class="tp-ctrl-desc">${runtime.escapeHtml(desc)}</span>` : ""}
        </div>
      `;
    }

    if (ctrl.type === "chips") {
      const currentVal = String(value ?? ctrl.default ?? "");
      const pills = (ctrl.options || []).map((opt) => {
        const active = opt.value === currentVal;
        return `<button class="tp-ctrl-chip ${active ? "is-active" : ""}" type="button" data-action="tp-ctrl-chip" data-tp-ctrl-id="${escapedId}" data-tp-ctrl-value="${runtime.escapeHtml(opt.value)}" aria-pressed="${active ? "true" : "false"}">${runtime.escapeHtml(pickText(opt.label, opt.labelEn))}</button>`;
      }).join("");
      return `
        <div class="tp-ctrl-row tp-ctrl-chips-row">
          <span class="tp-ctrl-label">${label}</span>
          <div class="tp-ctrl-chips" role="group" aria-label="${label}">${pills}</div>
        </div>
      `;
    }

    if (ctrl.type === "text") {
      const currentVal = String(value ?? "");
      const placeholder = runtime.escapeHtml(pickText(ctrl.placeholder, ctrl.placeholderEn));
      const suggestions = Array.isArray(ctrl.suggestions) && ctrl.suggestions.length > 0
        ? `<div class="tp-ctrl-suggestions">${ctrl.suggestions.map((s) => `<button class="tp-ctrl-suggest-pill" type="button" data-action="tp-ctrl-suggest" data-tp-ctrl-id="${escapedId}" data-tp-suggest-val="${runtime.escapeHtml(s)}">${runtime.escapeHtml(s)}</button>`).join("")}</div>`
        : "";
      return `
        <div class="tp-ctrl-row tp-ctrl-text-row">
          <span class="tp-ctrl-label">${label}</span>
          <input
            class="field-input tp-ctrl-text-input"
            type="text"
            value="${runtime.escapeHtml(currentVal)}"
            placeholder="${placeholder}"
            data-tp-ctrl-type="text"
            data-tp-ctrl-id="${escapedId}"
            aria-label="${label}"
          />
          ${suggestions}
        </div>
      `;
    }

    if (ctrl.type === "toggle") {
      const checked = Boolean(value);
      return `
        <label class="tp-ctrl-row tp-ctrl-toggle-row">
          <input type="checkbox" data-tp-ctrl-type="toggle" data-tp-ctrl-id="${escapedId}" ${checked ? "checked" : ""} />
          <span class="tp-ctrl-toggle-label">${label}</span>
        </label>
      `;
    }

    return "";
  }

  function renderInlinePromptDeck(fieldKey = "prompt", options = {}) {
    const engine = options.engine || resolveCurrentTargetEngine();
    const showQuickBarWhenEmpty = options.showQuickBarWhenEmpty === true;

    if (engine !== "comfyui") {
      syncExternalPromptState(fieldKey);
    }

    const eff = getEffectState();
    const preset = isBoundToField(fieldKey, engine) ? getActivePreset() : null;
    if (!preset) {
      return {
        html: showQuickBarWhenEmpty ? renderInlineQuickBar(fieldKey, engine) : "",
        hideTextarea: false
      };
    }

    const runtime = modules.runtime;
    const catObj = getEffectCategoryById(preset.category);
    const values = catalog.normalizeControlValues(preset, eff.values);
    const dirty = catalog.hasNonDefaultControlValues(preset, values, eff.extraNote);
    const isRaw = eff.viewMode === "raw";
    const currentPrompt = engine === "comfyui"
      ? String(eff.lastCompiledPrompt || "")
      : String((modules.state.state.formValues && modules.state.state.formValues[fieldKey]) || eff.lastCompiledPrompt || "");

    const controlsHtml = (preset.controls || []).map((ctrl) => renderSingleControl(ctrl, values[ctrl.id])).join("");

    const deckHtml = `
      <div id="thirdPartyEffectDeck" class="tp-effect-deck ${isRaw ? "is-raw-mode" : "is-controls-mode"}">
        <div class="tp-effect-deck-head">
          <span class="tp-effect-deck-emblem" data-tone="${runtime.escapeHtml((catObj && catObj.tone) || "sky")}">${getEffectCategoryIcon(preset.category)}</span>
          <div class="tp-effect-deck-heading">
            <div class="tp-effect-deck-title-row">
              <strong class="tp-effect-deck-title">${runtime.escapeHtml(getPresetTitle(preset))}</strong>
              ${catObj ? `<span class="tp-effect-deck-cat">${runtime.escapeHtml(getCategoryLabel(catObj))}</span>` : ""}
            </div>
            <span class="tp-effect-deck-summary">${runtime.escapeHtml(getPresetSummary(preset))}</span>
          </div>
          <div class="tp-effect-deck-actions">
            <button class="mini-btn tp-effect-head-btn" type="button" data-action="tp-effect-switch" title="${runtime.escapeHtml(pickText("切换其他图形化效果", "Switch effect"))}">${runtime.escapeHtml(pickText("换效果", "Switch"))}</button>
            <button class="mini-btn tp-effect-head-btn ${isRaw ? "is-active" : ""}" type="button" data-action="tp-effect-toggle-view" title="${runtime.escapeHtml(isRaw ? pickText("切回图形化参数面板", "Back to controls") : pickText("查看或手动微调生成的提示词原文", "View or edit raw prompt"))}">${runtime.escapeHtml(isRaw ? pickText("参数", "Controls") : pickText("原文", "Prompt"))}</button>
            <button class="mini-btn tp-effect-head-btn" type="button" data-action="tp-effect-reset" ${dirty ? "" : "disabled"} title="${runtime.escapeHtml(pickText("恢复该效果默认参数", "Reset to defaults"))}">${runtime.escapeHtml(pickText("重置", "Reset"))}</button>
            <button class="mini-btn tp-effect-head-btn tp-effect-close-btn" type="button" data-action="tp-effect-clear" title="${runtime.escapeHtml(pickText("关闭效果并清空提示词", "Close effect & clear prompt"))}" aria-label="${runtime.escapeHtml(pickText("关闭效果", "Close effect"))}">×</button>
          </div>
        </div>
        ${
          !isRaw
            ? `
              <div class="tp-effect-deck-body">
                <div class="tp-effect-controls-stack">${controlsHtml}</div>
                <div class="tp-ctrl-row tp-ctrl-extra-row">
                  <span class="tp-ctrl-label">${runtime.escapeHtml(pickText("补充微调（可选）", "Extra Note (Optional)"))}</span>
                  <input
                    class="field-input tp-ctrl-text-input"
                    type="text"
                    value="${runtime.escapeHtml(eff.extraNote || "")}"
                    placeholder="${runtime.escapeHtml(pickText("例如：保留左脸泪痣、背景偏冷调一点", "e.g. keep beauty mark, slightly cooler tone"))}"
                    data-tp-ctrl-type="extra"
                    aria-label="${runtime.escapeHtml(pickText("补充微调", "Extra note"))}"
                  />
                </div>
                <div class="tp-effect-deck-footer">
                  <span class="tp-effect-footer-status">${runtime.escapeHtml(buildFooterStatusText(currentPrompt, eff.manualOverride))}</span>
                </div>
              </div>
            `
            : `
              <div class="tp-effect-raw-banner">
                <span class="tp-effect-footer-status">${runtime.escapeHtml(buildFooterStatusText(currentPrompt, eff.manualOverride))}</span>
              </div>
            `
        }
      </div>
    `;

    return {
      html: deckHtml,
      hideTextarea: !isRaw
    };
  }

  // ==================== Event Binding ====================

  function bindActions() {
    const runtime = modules.runtime;
    const closeBtn = runtime.getById("effectPresetModalClose");
    const backdrop = runtime.getById("effectPresetBackdrop");
    const searchInput = runtime.getById("effectPresetSearchInput");

    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    if (backdrop) backdrop.addEventListener("click", closeModal);

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      const eff = getEffectState();
      if (!eff.modalOpen) return;
      event.preventDefault();
      closeModal();
    });

    if (searchInput) {
      const applySearch = () => {
        const eff = getEffectState();
        const val = String(searchInput.value || "");
        if (searchDebounceTimer) window.clearTimeout(searchDebounceTimer);
        searchDebounceTimer = window.setTimeout(() => {
          eff.keyword = val;
          if (val.trim()) {
            eff.modalView = "list";
          } else if (!eff.categoryId && !eff.favoritesOnly) {
            eff.modalView = "home";
          }
          renderModal();
        }, 120);
      };
      searchInput.addEventListener("compositionstart", () => { isSearchComposing = true; });
      searchInput.addEventListener("compositionend", () => { isSearchComposing = false; applySearch(); });
      searchInput.addEventListener("input", () => {
        if (isSearchComposing) return;
        applySearch();
      });
    }

    document.addEventListener("click", (event) => {
      const target = event.target && event.target.closest("[data-action]");
      if (!target) return;
      const action = target.getAttribute("data-action");

      if (action === "open-effect-preset-modal") {
        event.preventDefault();
        const engine = target.getAttribute("data-effect-engine") || resolveCurrentTargetEngine();
        const fieldKey = target.getAttribute("data-effect-field-key") || "";
        const comfyParamKey = target.getAttribute("data-comfy-param-key") || "";
        openModal({
          view: "home",
          targetEngine: engine,
          targetFieldKey: fieldKey || undefined,
          comfyTargetParamKey: comfyParamKey || undefined
        });
        return;
      }
      if (action === "open-effect-category-quick") {
        event.preventDefault();
        const engine = target.getAttribute("data-effect-engine") || resolveCurrentTargetEngine();
        const fieldKey = target.getAttribute("data-effect-field-key") || "prompt";
        openModal({
          categoryId: target.getAttribute("data-effect-category") || "",
          view: "list",
          targetEngine: engine,
          targetFieldKey: fieldKey
        });
        return;
      }
      if (action === "effect-select-category") {
        event.preventDefault();
        const eff = getEffectState();
        eff.categoryId = target.getAttribute("data-effect-category") || "";
        eff.favoritesOnly = false;
        eff.keyword = "";
        eff.modalView = "list";
        renderModal();
        return;
      }
      if (action === "effect-modal-back") {
        event.preventDefault();
        const eff = getEffectState();
        eff.categoryId = "";
        eff.keyword = "";
        eff.favoritesOnly = false;
        eff.modalView = "home";
        renderModal();
        return;
      }
      if (action === "effect-modal-favorites") {
        event.preventDefault();
        const eff = getEffectState();
        eff.categoryId = "";
        eff.keyword = "";
        eff.favoritesOnly = true;
        eff.modalView = "list";
        renderModal();
        return;
      }
      if (action === "effect-modal-toggle-fav-filter") {
        event.preventDefault();
        const eff = getEffectState();
        eff.favoritesOnly = !eff.favoritesOnly;
        renderModal();
        return;
      }
      if (action === "effect-apply-preset") {
        event.preventDefault();
        selectEffectPreset(target.getAttribute("data-effect-preset-id") || "");
        return;
      }
      if (action === "effect-toggle-favorite") {
        event.preventDefault();
        event.stopPropagation();
        toggleFavorite(target.getAttribute("data-effect-preset-id") || "");
        return;
      }
      if (action === "tp-effect-switch") {
        event.preventDefault();
        const active = getActivePreset();
        openModal(active ? { categoryId: active.category, view: "list" } : { view: "home" });
        return;
      }
      if (action === "tp-effect-toggle-view") {
        event.preventDefault();
        toggleViewMode();
        return;
      }
      if (action === "tp-effect-reset") {
        event.preventDefault();
        resetActiveEffect();
        return;
      }
      if (action === "tp-effect-clear") {
        event.preventDefault();
        clearActiveEffect({ clearPrompt: true });
        return;
      }
      if (action === "tp-ctrl-chip") {
        event.preventDefault();
        const ctrlId = target.getAttribute("data-tp-ctrl-id") || "";
        const val = target.getAttribute("data-tp-ctrl-value") || "";
        const eff = getEffectState();
        const preset = getActivePreset();
        if (!preset || !ctrlId) return;
        eff.values = { ...catalog.normalizeControlValues(preset, eff.values), [ctrlId]: val };
        const group = target.closest(".tp-ctrl-chips");
        if (group) {
          group.querySelectorAll(".tp-ctrl-chip").forEach((btn) => {
            const active = btn === target;
            btn.classList.toggle("is-active", active);
            btn.setAttribute("aria-pressed", active ? "true" : "false");
          });
        }
        rememberCurrentEffect();
        syncCompiledPromptToWorkspace({ rerenderWorkspace: false });
        return;
      }
      if (action === "tp-ctrl-suggest") {
        event.preventDefault();
        const ctrlId = target.getAttribute("data-tp-ctrl-id") || "";
        const val = target.getAttribute("data-tp-suggest-val") || "";
        const eff = getEffectState();
        const preset = getActivePreset();
        if (!preset || !ctrlId) return;
        eff.values = { ...catalog.normalizeControlValues(preset, eff.values), [ctrlId]: val };
        const row = target.closest(".tp-ctrl-text-row");
        const input = row ? row.querySelector('input[data-tp-ctrl-type="text"]') : null;
        if (input) input.value = val;
        rememberCurrentEffect();
        syncCompiledPromptToWorkspace({ rerenderWorkspace: false });
      }
    });

    document.addEventListener("input", (event) => {
      const el = event.target;
      if (!el || !el.getAttribute) return;
      const ctrlType = el.getAttribute("data-tp-ctrl-type");
      if (!ctrlType) return;

      const eff = getEffectState();
      const preset = getActivePreset();
      if (!preset) return;

      if (ctrlType === "slider") {
        const ctrlId = el.getAttribute("data-tp-ctrl-id") || "";
        const ctrl = (preset.controls || []).find((c) => c.id === ctrlId);
        const val = Number(el.value);
        if (!ctrl || !Number.isFinite(val)) return;
        const min = Number(ctrl.min ?? 0);
        const max = Number(ctrl.max ?? 100);
        const pct = max > min ? Math.round(((val - min) / (max - min)) * 100) : 0;
        el.style.setProperty("--fill", `${pct}%`);
        const row = el.closest(".tp-ctrl-slider-row");
        const badge = row ? row.querySelector(`[data-tp-slider-val="${ctrlId}"]`) : null;
        if (badge) {
          badge.textContent = `${catalog.describeSliderLevel(val, ctrl)} · ${val}${ctrl.unit || "%"}`;
        }
        eff.values = { ...catalog.normalizeControlValues(preset, eff.values), [ctrlId]: val };
        rememberCurrentEffect();
        syncCompiledPromptToWorkspace({ rerenderWorkspace: false });
        return;
      }

      if (ctrlType === "text") {
        const ctrlId = el.getAttribute("data-tp-ctrl-id") || "";
        if (!ctrlId) return;
        eff.values = { ...catalog.normalizeControlValues(preset, eff.values), [ctrlId]: String(el.value || "") };
        rememberCurrentEffect();
        syncCompiledPromptToWorkspace({ rerenderWorkspace: false });
        return;
      }

      if (ctrlType === "extra") {
        eff.extraNote = String(el.value || "");
        rememberCurrentEffect();
        syncCompiledPromptToWorkspace({ rerenderWorkspace: false });
      }
    });

    document.addEventListener("change", (event) => {
      const el = event.target;
      if (!el || !el.getAttribute) return;
      const ctrlType = el.getAttribute("data-tp-ctrl-type");
      if (ctrlType !== "toggle") return;
      const ctrlId = el.getAttribute("data-tp-ctrl-id") || "";
      const eff = getEffectState();
      const preset = getActivePreset();
      if (!preset || !ctrlId) return;
      eff.values = { ...catalog.normalizeControlValues(preset, eff.values), [ctrlId]: Boolean(el.checked) };
      rememberCurrentEffect();
      syncCompiledPromptToWorkspace({ rerenderWorkspace: false });
    });
  }

  modules.thirdPartyEffects = {
    initialize,
    bindActions,
    openModal,
    closeModal,
    renderModal,
    selectEffectPreset,
    resetActiveEffect,
    clearActiveEffect,
    toggleViewMode,
    toggleFavorite,
    markRawPromptEdited,
    syncExternalPromptState,
    renderPromptToolbarButton,
    renderInlinePromptDeck,
    getActivePreset
  };
})(window);
