import {
  EFFECT_CATEGORIES,
  EFFECT_PRESETS,
  MAX_EFFECT_STACK_SIZE,
  QUICK_CATEGORY_IDS,
  compileCombinedEffectPrompt,
  compileEffectPrompt,
  describeSliderLevel,
  detectEffectStackConflicts,
  getDefaultControlValues,
  getEffectCategoryById,
  getEffectCategoryCounts,
  getEffectCategoryIcon,
  getEffectPresetById,
  hasNonDefaultControlValues,
  normalizeControlValues,
  searchEffectPresets
} from "./third-party-effect-catalog.js";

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
        items: [],
        activeIndex: 0,
        targetFieldKey: "prompt",
        targetEngine: "thirdParty", // "thirdParty" | "runninghub" | "comfyui"
        comfyTargetParamKey: "",
        extraNote: "",
        lastCompiledPrompt: "",
        viewMode: "controls",
        manualOverride: false,
        modalOpen: false,
        modalView: "home",
        modalStackMode: false,
        categoryId: "",
        keyword: "",
        favoritesOnly: false,
        favoriteIds: [],
        paramMemory: {}
      };
    }
    const eff = root.thirdPartyEffect;
    if (!Array.isArray(eff.items)) {
      eff.items = eff.presetId && getEffectPresetById(eff.presetId)
        ? [{ presetId: eff.presetId, values: { ...(eff.values || {}) } }]
        : [];
    }
    if (!Number.isInteger(eff.activeIndex) || eff.activeIndex < 0 || eff.activeIndex >= Math.max(1, eff.items.length)) {
      eff.activeIndex = 0;
    }
    if (!eff.targetFieldKey) eff.targetFieldKey = "prompt";
    if (!eff.targetEngine) eff.targetEngine = "thirdParty";
    return eff;
  }

  function syncLegacyMirrorFields(eff) {
    if (!eff) return;
    if (!Array.isArray(eff.items) || eff.items.length === 0) {
      eff.presetId = "";
      eff.values = {};
      eff.activeIndex = 0;
      return;
    }
    const idx = Math.max(0, Math.min(eff.items.length - 1, Number(eff.activeIndex) || 0));
    eff.activeIndex = idx;
    const active = eff.items[idx];
    eff.presetId = active ? active.presetId : "";
    eff.values = active ? active.values : {};
  }

  function getStackItems() {
    const eff = getEffectState();
    const valid = (Array.isArray(eff.items) ? eff.items : [])
      .map((entry) => {
        if (!entry || typeof entry !== "object") return null;
        const preset = getEffectPresetById(entry.presetId);
        if (!preset) return null;
        return {
          presetId: preset.id,
          preset,
          values: normalizeControlValues(preset, entry.values || {})
        };
      })
      .filter(Boolean)
      .slice(0, MAX_EFFECT_STACK_SIZE);
    return valid;
  }

  function getActiveStackEntry() {
    const eff = getEffectState();
    const stack = getStackItems();
    if (!stack.length) return null;
    const idx = Math.max(0, Math.min(stack.length - 1, Number(eff.activeIndex) || 0));
    return stack[idx] || stack[0];
  }

  function getActivePreset() {
    const entry = getActiveStackEntry();
    return entry ? entry.preset : null;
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

  function getPresetBadgeSummary(preset, values) {
    if (!preset) return "";
    const normalized = normalizeControlValues(preset, values || {});
    const sliders = (preset.controls || []).filter((c) => c.type === "slider");
    if (sliders.length > 0) {
      return sliders
        .slice(0, 2)
        .map((c) => `${normalized[c.id]}${c.unit || "%"}`)
        .join("/");
    }
    const chipCtrl = (preset.controls || []).find((c) => c.type === "chips");
    if (chipCtrl) {
      const hit = (chipCtrl.options || []).find((o) => o.value === normalized[chipCtrl.id]);
      if (hit) return pickText(hit.label, hit.labelEn);
    }
    return "";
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
    if (!Array.isArray(eff.items) || eff.items.length === 0) return false;
    if (engine === "comfyui") {
      return eff.targetEngine === "comfyui" && String(eff.comfyTargetParamKey || "") === String(fieldKey || "");
    }
    if (eff.targetEngine === "comfyui") return false;
    return getEffectiveFieldKey() === String(fieldKey || "prompt");
  }

  async function initialize() {
    const eff = getEffectState();
    const keys = modules.state && modules.state.STORAGE_KEYS;
    if (!keys || !modules.runtime) return;

    try {
      const rawFavs = await modules.runtime.storageGetItem(keys.THIRD_PARTY_EFFECT_FAVORITES);
      if (rawFavs) {
        const parsed = JSON.parse(rawFavs);
        if (Array.isArray(parsed)) {
          eff.favoriteIds = [...new Set(parsed.map((id) => String(id || "").trim()).filter((id) => Boolean(getEffectPresetById(id))))];
        }
      }
    } catch (_) {}

    try {
      const rawMemory = await modules.runtime.storageGetItem(keys.THIRD_PARTY_EFFECT_MEMORY);
      if (rawMemory) {
        const parsed = JSON.parse(rawMemory);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const clean = {};
          Object.entries(parsed).forEach(([id, entry]) => {
            const preset = getEffectPresetById(id);
            if (!preset || !entry || typeof entry !== "object") return;
            clean[id] = {
              values: normalizeControlValues(preset, entry.values || {}),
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

  function rememberActiveEntry() {
    const eff = getEffectState();
    const active = getActiveStackEntry();
    if (!active) return;
    const map = eff.paramMemory && typeof eff.paramMemory === "object" ? eff.paramMemory : (eff.paramMemory = {});
    const note = eff.items.length === 1 ? eff.extraNote : "";
    if (hasNonDefaultControlValues(active.preset, active.values, note)) {
      map[active.preset.id] = {
        values: normalizeControlValues(active.preset, active.values),
        extraNote: String(note || "").slice(0, 300),
        ts: Date.now()
      };
    } else {
      delete map[active.preset.id];
    }
    schedulePersistMemory();
  }

  function isFavorite(presetId) {
    const eff = getEffectState();
    return Array.isArray(eff.favoriteIds) && eff.favoriteIds.includes(String(presetId || ""));
  }

  function toggleFavorite(presetId) {
    const id = String(presetId || "").trim();
    if (!getEffectPresetById(id)) return false;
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

  function compileCurrentStackPrompt() {
    const eff = getEffectState();
    const stack = getStackItems();
    if (!stack.length) return "";
    if (stack.length === 1) {
      return compileEffectPrompt(stack[0].preset, stack[0].values, eff.extraNote);
    }
    return compileCombinedEffectPrompt(stack, eff.extraNote);
  }

  function buildFooterStatusText(promptText, manualOverride, stackCount = 1) {
    const charCount = Array.from(String(promptText || "")).length;
    if (manualOverride) {
      return pickText(
        `已手动微调原文（${charCount} 字）· 调节上方参数将按当前滑块重新生成`,
        `Manual text edit (${charCount} chars) · Adjusting controls will regenerate`
      );
    }
    if (stackCount > 1) {
      return pickText(
        `已联合编译 ${stackCount} 项效果（${charCount} 字 · 护栏自动去重）· 可直接运行或收藏快捷入口`,
        `Combined ${stackCount} effects (${charCount} chars · deduplicated guardrails) · Ready to run`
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
          statusEl.textContent = buildFooterStatusText(compiled, false, eff.items.length);
        }
        const activeEntry = getActiveStackEntry();
        const resetBtn = promptField.querySelector('[data-action="tp-effect-reset"]');
        if (resetBtn && activeEntry) {
          const dirty = hasNonDefaultControlValues(activeEntry.preset, activeEntry.values, eff.items.length === 1 ? eff.extraNote : "");
          resetBtn.disabled = !dirty;
        }
        // Refresh active stack pill summary in place
        if (activeEntry) {
          const summaryBadge = promptField.querySelector(`.tp-stack-pill[data-stack-index="${eff.activeIndex}"] .tp-stack-pill-val`);
          if (summaryBadge) {
            summaryBadge.textContent = getPresetBadgeSummary(activeEntry.preset, activeEntry.values);
          }
        }
      }
    }
    if (modules.workspace && typeof modules.workspace.updateRunButtonState === "function") {
      modules.workspace.updateRunButtonState();
    }
  }

  function syncCompiledPromptToWorkspace({ rerenderWorkspace = false } = {}) {
    const eff = getEffectState();
    syncLegacyMirrorFields(eff);
    if (!eff.items.length) return "";
    const compiled = compileCurrentStackPrompt();
    eff.lastCompiledPrompt = compiled;
    eff.manualOverride = false;
    writePromptToTarget(compiled, { rerenderWorkspace });
    return compiled;
  }

  function syncExternalPromptState(fieldKey) {
    const eff = getEffectState();
    if (!eff.items.length) return;
    const engine = resolveCurrentTargetEngine();
    if (engine === "comfyui") return;
    const targetKey = getEffectiveFieldKey(fieldKey);
    if (targetKey !== getEffectiveFieldKey()) return;
    const currentPrompt = String((modules.state.state.formValues && modules.state.state.formValues[targetKey]) || "");
    if (!eff.manualOverride && eff.lastCompiledPrompt && currentPrompt !== eff.lastCompiledPrompt) {
      eff.items = [];
      eff.activeIndex = 0;
      eff.extraNote = "";
      eff.lastCompiledPrompt = "";
      eff.viewMode = "controls";
      eff.manualOverride = false;
      syncLegacyMirrorFields(eff);
    }
  }

  function createInitialEntryForPreset(preset) {
    const eff = getEffectState();
    const remembered = eff.paramMemory && eff.paramMemory[preset.id];
    return {
      presetId: preset.id,
      values: remembered
        ? normalizeControlValues(preset, remembered.values)
        : getDefaultControlValues(preset),
      rememberedNote: remembered ? String(remembered.extraNote || "") : ""
    };
  }

  function addOrTogglePresetInStack(presetId, { toggleIfExists = true, keepModalOpen = true } = {}) {
    const preset = getEffectPresetById(presetId);
    if (!preset) return null;
    const eff = getEffectState();
    const existingIdx = eff.items.findIndex((item) => item.presetId === preset.id);

    if (existingIdx >= 0) {
      if (toggleIfExists) {
        eff.items.splice(existingIdx, 1);
        if (eff.activeIndex >= eff.items.length) {
          eff.activeIndex = Math.max(0, eff.items.length - 1);
        }
      } else {
        eff.activeIndex = existingIdx;
      }
      syncLegacyMirrorFields(eff);
      if (eff.items.length > 0) {
        syncCompiledPromptToWorkspace({ rerenderWorkspace: true });
      } else {
        eff.lastCompiledPrompt = "";
        writePromptToTarget("", { rerenderWorkspace: true });
      }
      if (keepModalOpen) renderModal();
      return preset;
    }

    if (eff.items.length >= MAX_EFFECT_STACK_SIZE) {
      if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
        modules.ui.logToWorkspace(
          pickText(
            `最多同时组合 ${MAX_EFFECT_STACK_SIZE} 个效果预设，请先移除一个再添加。`,
            `Up to ${MAX_EFFECT_STACK_SIZE} stacked effects allowed. Remove one first.`
          ),
          "warn"
        );
      }
      return null;
    }

    const init = createInitialEntryForPreset(preset);
    eff.items.push({ presetId: init.presetId, values: init.values });
    eff.activeIndex = eff.items.length - 1;
    if (eff.items.length === 1 && init.rememberedNote && !eff.extraNote) {
      eff.extraNote = init.rememberedNote;
    }
    eff.viewMode = "controls";
    eff.manualOverride = false;
    eff.categoryId = preset.category;
    syncLegacyMirrorFields(eff);
    syncCompiledPromptToWorkspace({ rerenderWorkspace: true });
    if (keepModalOpen) {
      renderModal();
    } else {
      closeModal();
    }
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(
        eff.items.length > 1
          ? pickText(
              `已叠加效果「${preset.title}」（当前组合 ${eff.items.length}/${MAX_EFFECT_STACK_SIZE}）。`,
              `Stacked "${preset.titleEn}" (${eff.items.length}/${MAX_EFFECT_STACK_SIZE}).`
            )
          : pickText(
              `已选用图形化效果「${preset.title}」，可拖动下方滑块微调或继续叠加。`,
              `Selected visual effect "${preset.titleEn}".`
            ),
        "success"
      );
    }
    return preset;
  }

  function selectEffectPreset(presetId, options = {}) {
    const preset = getEffectPresetById(presetId);
    if (!preset) return null;
    const eff = getEffectState();

    // If explicitly stacking (e.g. clicking "+" or when modal opened in stack mode)
    if (options.append || options.stack) {
      return addOrTogglePresetInStack(presetId, {
        toggleIfExists: Boolean(options.toggleIfExists),
        keepModalOpen: options.keepModalOpen !== false
      });
    }

    // If already has multiple items in stack and modal is open in stack mode, toggle/add cleanly
    if (eff.modalStackMode && eff.items.length >= 1) {
      return addOrTogglePresetInStack(presetId, {
        toggleIfExists: true,
        keepModalOpen: true
      });
    }

    // Single-select behavior (fast 1-click apply for single effect, preserves V3.0.2 compatibility)
    const init = createInitialEntryForPreset(preset);
    eff.items = [{ presetId: init.presetId, values: init.values }];
    eff.activeIndex = 0;
    eff.extraNote = init.rememberedNote;
    eff.viewMode = "controls";
    eff.manualOverride = false;
    eff.categoryId = preset.category;
    syncLegacyMirrorFields(eff);

    closeModal();
    syncCompiledPromptToWorkspace({ rerenderWorkspace: true });

    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(
        pickText(
          `已启用图形化效果「${preset.title}」，可拖动滑块微调或点击「+ 叠加」组合多项效果。`,
          `Loaded visual effect "${preset.titleEn}". Adjust controls or stack up to ${MAX_EFFECT_STACK_SIZE} effects.`
        ),
        "success"
      );
    }
    return preset;
  }

  function setActiveStackIndex(index) {
    const eff = getEffectState();
    if (!eff.items.length) return;
    const next = Math.max(0, Math.min(eff.items.length - 1, Number(index) || 0));
    eff.activeIndex = next;
    syncLegacyMirrorFields(eff);
    if (eff.targetEngine === "comfyui") {
      if (modules.comfyui && typeof modules.comfyui.renderWorkspace === "function") {
        modules.comfyui.renderWorkspace();
      }
    } else if (modules.workspace && typeof modules.workspace.renderWorkspace === "function") {
      modules.workspace.renderWorkspace();
    }
  }

  function removeStackIndex(index) {
    const eff = getEffectState();
    const idx = Number(index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= eff.items.length) return;
    const removed = getEffectPresetById(eff.items[idx].presetId);
    eff.items.splice(idx, 1);
    if (eff.activeIndex >= eff.items.length) {
      eff.activeIndex = Math.max(0, eff.items.length - 1);
    }
    syncLegacyMirrorFields(eff);
    if (eff.items.length === 0) {
      eff.extraNote = "";
      eff.lastCompiledPrompt = "";
      eff.viewMode = "controls";
      eff.manualOverride = false;
      writePromptToTarget("", { rerenderWorkspace: true });
    } else {
      syncCompiledPromptToWorkspace({ rerenderWorkspace: true });
    }
    if (eff.modalOpen) renderModal();
    if (removed && modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(
        pickText(`已移除效果「${removed.title}」。`, `Removed effect "${removed.titleEn}".`),
        "info"
      );
    }
  }

  function resetActiveEffect() {
    const eff = getEffectState();
    const active = getActiveStackEntry();
    if (!active) return;
    eff.items[eff.activeIndex] = {
      presetId: active.preset.id,
      values: getDefaultControlValues(active.preset)
    };
    if (eff.items.length === 1) {
      eff.extraNote = "";
    }
    if (eff.paramMemory && eff.paramMemory[active.preset.id]) {
      delete eff.paramMemory[active.preset.id];
      schedulePersistMemory();
    }
    syncLegacyMirrorFields(eff);
    syncCompiledPromptToWorkspace({ rerenderWorkspace: true });
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(
        pickText(`已恢复「${active.preset.title}」的默认参数。`, `Reset "${active.preset.titleEn}" to defaults.`),
        "info"
      );
    }
  }

  function clearActiveEffect({ clearPrompt = true } = {}) {
    const eff = getEffectState();
    const count = eff.items.length;
    const prev = getActivePreset();
    eff.items = [];
    eff.activeIndex = 0;
    eff.extraNote = "";
    eff.lastCompiledPrompt = "";
    eff.viewMode = "controls";
    eff.manualOverride = false;
    syncLegacyMirrorFields(eff);
    if (clearPrompt) {
      writePromptToTarget("", { rerenderWorkspace: true });
    } else if (eff.targetEngine === "comfyui") {
      if (modules.comfyui && typeof modules.comfyui.renderWorkspace === "function") {
        modules.comfyui.renderWorkspace();
      }
    } else if (modules.workspace && typeof modules.workspace.renderWorkspace === "function") {
      modules.workspace.renderWorkspace();
    }
    if (eff.modalOpen) renderModal();
    if (prev && modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(
        pickText(
          clearPrompt
            ? count > 1
              ? `已清空 ${count} 项图形化效果组合。`
              : `已关闭图形化效果「${prev.title}」。`
            : `已切回自由编辑模式（保留当前提示词）。`,
          clearPrompt
            ? count > 1
              ? `Cleared ${count} stacked visual effects.`
              : `Closed visual effect "${prev.titleEn}".`
            : "Switched to plain prompt mode."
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
    if (!eff.items.length) return;
    eff.manualOverride = String(rawText || "") !== String(eff.lastCompiledPrompt || "");
    const statusEl = document.querySelector("#dynamicInputContainer .tp-effect-footer-status");
    if (statusEl) {
      statusEl.textContent = buildFooterStatusText(rawText, eff.manualOverride, eff.items.length);
    }
  }

  // ==================== Modal Rendering (Home Category Grid + Multi-Select Effect List) ====================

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

  function openModal(options = {}) {
    const eff = getEffectState();
    const nextEngine = options.targetEngine || resolveCurrentTargetEngine();
    const nextFieldKey = options.targetFieldKey
      ? String(options.targetFieldKey).trim()
      : nextEngine === "thirdParty"
        ? "prompt"
        : eff.targetFieldKey || "prompt";

    // Switching target field/engine cleanly resets previous binding if different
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
    if (changedTarget && !options.keepStack) {
      eff.items = [];
      eff.activeIndex = 0;
      eff.extraNote = "";
      eff.lastCompiledPrompt = "";
      syncLegacyMirrorFields(eff);
    }

    eff.modalStackMode = Boolean(options.stackMode || eff.items.length >= 1);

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
    setModalOpen(false);
  }

  function getTargetEngineKicker() {
    const eff = getEffectState();
    if (eff.targetEngine === "comfyui") {
      return pickText("ComfyUI 文本节点 · 图形化效果组合", "ComfyUI Text Node · Visual Effects");
    }
    if (eff.targetEngine === "runninghub") {
      return pickText("RunningHub 提示词 · 图形化效果组合", "RunningHub Prompt · Visual Effects");
    }
    return pickText("全引擎通用 · 图形化效果组合（最多叠加 4 项）", "Cross-Engine · Visual Effect Presets (Stack up to 4)");
  }

  function renderModalFooter() {
    const runtime = modules.runtime;
    const footerEl = runtime && runtime.getById("effectPresetFooter");
    if (!footerEl) return;
    const eff = getEffectState();
    const stack = getStackItems();
    if (!stack.length) {
      footerEl.hidden = true;
      footerEl.innerHTML = "";
      return;
    }
    footerEl.hidden = false;
    const warnings = detectEffectStackConflicts(stack);
    const pillsHtml = stack
      .map(
        (entry, i) => `
          <span class="effect-modal-stack-pill">
            <span class="effect-modal-stack-num">${i + 1}</span>
            <span>${runtime.escapeHtml(getPresetTitle(entry.preset))}</span>
            <button type="button" class="effect-modal-stack-rm" data-action="effect-stack-remove" data-stack-index="${i}" aria-label="${runtime.escapeHtml(pickText("移除", "Remove"))}">×</button>
          </span>
        `
      )
      .join("");

    const warnHtml = warnings.length
      ? `<div class="effect-modal-conflict-warn">⚠ ${runtime.escapeHtml(isEnglish() ? warnings[0].en : warnings[0].zh)}</div>`
      : "";

    footerEl.innerHTML = `
      ${warnHtml}
      <div class="effect-modal-footer-row">
        <div class="effect-modal-stack-summary">
          <span class="effect-modal-stack-count">${runtime.escapeHtml(pickText(`已选组合 ${stack.length}/${MAX_EFFECT_STACK_SIZE}`, `Stacked ${stack.length}/${MAX_EFFECT_STACK_SIZE}`))}</span>
          <div class="effect-modal-stack-pills">${pillsHtml}</div>
        </div>
        <div class="inline-actions effect-modal-footer-actions">
          <button class="mini-btn" type="button" data-action="tp-effect-clear">${runtime.escapeHtml(pickText("清空", "Clear"))}</button>
          <button class="primary-btn" type="button" data-action="effect-modal-done">${runtime.escapeHtml(pickText("应用组合", "Apply Stack"))}</button>
        </div>
      </div>
    `;
  }

  function renderModal() {
    const runtime = modules.runtime;
    const eff = getEffectState();
    const headerBar = runtime.getById("effectPresetToolbar");
    const bodyEl = runtime.getById("effectPresetBody");
    const searchInput = runtime.getById("effectPresetSearchInput");
    const kickerEl = document.querySelector("#effectPresetModal .card-kicker");
    if (kickerEl) kickerEl.textContent = getTargetEngineKicker();
    if (!bodyEl) return;

    const favCount = Array.isArray(eff.favoriteIds) ? eff.favoriteIds.length : 0;
    const totalCount = EFFECT_PRESETS.length;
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
          <div class="effect-toolbar-meta">${runtime.escapeHtml(pickText(`${EFFECT_CATEGORIES.length} 类 · ${totalCount} 个效果 · 支持多选叠加`, `${EFFECT_CATEGORIES.length} groups · ${totalCount} effects · Stackable`))}</div>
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
        const matches = searchEffectPresets({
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
    renderModalFooter();
  }

  function renderModalHomeGrid(container) {
    const runtime = modules.runtime;
    const counts = getEffectCategoryCounts();
    const totalCount = EFFECT_PRESETS.length;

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
    const list = searchEffectPresets({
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
      const stackIdx = eff.items.findIndex((item) => item.presetId === preset.id);
      const isInStack = stackIdx >= 0;
      const catObj = getEffectCategoryById(preset.category);
      const ctrlCount = Array.isArray(preset.controls) ? preset.controls.length : 0;
      const hasMemory = Boolean(eff.paramMemory && eff.paramMemory[preset.id]);

      return `
        <article class="effect-preset-card ${isInStack ? "is-active" : ""} ${fav ? "is-favorite" : ""}" data-effect-preset-id="${id}">
          <button class="effect-preset-main" type="button" data-action="effect-apply-preset" data-effect-preset-id="${id}">
            <span class="effect-preset-emblem" data-tone="${runtime.escapeHtml((catObj && catObj.tone) || "sky")}">${getEffectCategoryIcon(preset.category)}</span>
            <span class="effect-preset-copy">
              <span class="effect-preset-title-row">
                <strong class="effect-preset-title">${runtime.escapeHtml(getPresetTitle(preset))}</strong>
                ${isInStack ? `<span class="effect-pill is-active">${runtime.escapeHtml(pickText(`组合 #${stackIdx + 1}`, `#${stackIdx + 1}`))}</span>` : ""}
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
            <button class="effect-icon-btn effect-append-btn ${isInStack ? "is-in-stack" : ""}" type="button" data-action="effect-append-preset" data-effect-preset-id="${id}" title="${runtime.escapeHtml(isInStack ? pickText("从当前组合中移除", "Remove from stack") : pickText("叠加到当前效果组合（最多 4 项）", "Stack onto current effects (max 4)"))}" aria-label="${runtime.escapeHtml(isInStack ? pickText("从组合移除", "Remove from stack") : pickText("叠加效果", "Stack effect"))}">${isInStack ? "✓" : "+"}</button>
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
    const eff = getEffectState();
    const bound = isBoundToField(fieldKey, engine);
    const count = bound ? eff.items.length : 0;
    const label = count > 1
      ? pickText(`效果库(${count})`, `Effects(${count})`)
      : pickText("效果库", "Effects");
    const title = pickText(
      "打开 104 项图形化效果预设库（支持多选叠加，跨引擎通用）",
      "Open 104 visual effect presets (stack up to 4 across all engines)"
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
      const levelText = describeSliderLevel(numVal, ctrl);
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
    const showQuickBarWhenEmpty = options.showQuickBarWhenEmpty !== undefined
      ? Boolean(options.showQuickBarWhenEmpty)
      : engine === "thirdParty";

    if (engine !== "comfyui") {
      syncExternalPromptState(fieldKey);
    }

    const eff = getEffectState();
    const bound = isBoundToField(fieldKey, engine);
    const stack = bound ? getStackItems() : [];
    if (!stack.length) {
      return {
        html: showQuickBarWhenEmpty ? renderInlineQuickBar(fieldKey, engine) : "",
        hideTextarea: false
      };
    }

    const activeIdx = Math.max(0, Math.min(stack.length - 1, Number(eff.activeIndex) || 0));
    const active = stack[activeIdx];
    const preset = active.preset;
    const values = active.values;

    const runtime = modules.runtime;
    const catObj = getEffectCategoryById(preset.category);
    const dirty = hasNonDefaultControlValues(preset, values, stack.length === 1 ? eff.extraNote : "");
    const isRaw = eff.viewMode === "raw";
    const currentPrompt = engine === "comfyui"
      ? String(eff.lastCompiledPrompt || "")
      : String((modules.state.state.formValues && modules.state.state.formValues[fieldKey]) || eff.lastCompiledPrompt || "");
    const warnings = detectEffectStackConflicts(stack);

    const stackPillsHtml = stack
      .map((entry, idx) => {
        const isSelected = idx === activeIdx;
        const valSummary = getPresetBadgeSummary(entry.preset, entry.values);
        return `
          <div class="tp-stack-pill ${isSelected ? "is-active" : ""}" data-stack-index="${idx}">
            <button class="tp-stack-pill-main" type="button" data-action="effect-stack-focus" data-stack-index="${idx}" title="${runtime.escapeHtml(getPresetSummary(entry.preset))}">
              <span class="tp-stack-pill-title">${runtime.escapeHtml(getPresetTitle(entry.preset))}</span>
              ${valSummary ? `<span class="tp-stack-pill-val">${runtime.escapeHtml(valSummary)}</span>` : ""}
            </button>
            <button class="tp-stack-pill-rm" type="button" data-action="effect-stack-remove" data-stack-index="${idx}" aria-label="${runtime.escapeHtml(pickText("移除", "Remove"))}">×</button>
          </div>
        `;
      })
      .join("");

    const canStackMore = stack.length < MAX_EFFECT_STACK_SIZE;
    const addMoreBtn = canStackMore
      ? `<button class="tp-stack-add-btn" type="button" data-action="effect-stack-add" data-effect-engine="${runtime.escapeHtml(engine)}" data-effect-field-key="${runtime.escapeHtml(fieldKey)}" title="${runtime.escapeHtml(pickText(`叠加更多效果（${stack.length}/${MAX_EFFECT_STACK_SIZE}）`, `Stack more effects (${stack.length}/${MAX_EFFECT_STACK_SIZE})`))}">${runtime.escapeHtml(pickText("+ 叠加", "+ Stack"))}</button>`
      : "";

    const controlsHtml = (preset.controls || []).map((ctrl) => renderSingleControl(ctrl, values[ctrl.id])).join("");
    const conflictBanner = warnings.length
      ? `<div class="tp-effect-conflict-note">⚠ ${runtime.escapeHtml(isEnglish() ? warnings[0].en : warnings[0].zh)}</div>`
      : "";

    const deckHtml = `
      <div id="thirdPartyEffectDeck" class="tp-effect-deck ${isRaw ? "is-raw-mode" : "is-controls-mode"} ${stack.length > 1 ? "is-multi-stack" : ""}">
        <div class="tp-stack-bar" role="tablist" aria-label="${runtime.escapeHtml(pickText("已选图形化效果组合", "Selected visual effects"))}">
          ${stackPillsHtml}
          ${addMoreBtn}
        </div>
        ${conflictBanner}
        <div class="tp-effect-deck-head">
          <span class="tp-effect-deck-emblem" data-tone="${runtime.escapeHtml((catObj && catObj.tone) || "sky")}">${getEffectCategoryIcon(preset.category)}</span>
          <div class="tp-effect-deck-heading">
            <div class="tp-effect-deck-title-row">
              <strong class="tp-effect-deck-title">${runtime.escapeHtml(getPresetTitle(preset))}</strong>
              ${catObj ? `<span class="tp-effect-deck-cat">${runtime.escapeHtml(getCategoryLabel(catObj))}</span>` : ""}
              ${stack.length > 1 ? `<span class="tp-effect-deck-cat is-stack-badge">${activeIdx + 1}/${stack.length}</span>` : ""}
            </div>
            <span class="tp-effect-deck-summary">${runtime.escapeHtml(getPresetSummary(preset))}</span>
          </div>
          <div class="tp-effect-deck-actions">
            <button class="mini-btn tp-effect-head-btn" type="button" data-action="tp-effect-switch" title="${runtime.escapeHtml(pickText("打开效果库切换或叠加", "Open effects library"))}">${runtime.escapeHtml(pickText("换效果", "Switch"))}</button>
            <button class="mini-btn tp-effect-head-btn ${isRaw ? "is-active" : ""}" type="button" data-action="tp-effect-toggle-view" title="${runtime.escapeHtml(isRaw ? pickText("切回图形化参数面板", "Back to controls") : pickText("查看或手动微调联合编译后的提示词原文", "View or edit compiled prompt"))}">${runtime.escapeHtml(isRaw ? pickText("参数", "Controls") : pickText("原文", "Prompt"))}</button>
            <button class="mini-btn tp-effect-head-btn" type="button" data-action="tp-effect-reset" ${dirty ? "" : "disabled"} title="${runtime.escapeHtml(pickText("恢复当前效果默认参数", "Reset active effect to defaults"))}">${runtime.escapeHtml(pickText("重置", "Reset"))}</button>
            <button class="mini-btn tp-effect-head-btn tp-effect-close-btn" type="button" data-action="tp-effect-clear" title="${runtime.escapeHtml(pickText("关闭全部效果并清空提示词", "Clear all effects & prompt"))}" aria-label="${runtime.escapeHtml(pickText("清空效果", "Clear effects"))}">×</button>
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
                  <span class="tp-effect-footer-status">${runtime.escapeHtml(buildFooterStatusText(currentPrompt, eff.manualOverride, stack.length))}</span>
                </div>
              </div>
            `
            : `
              <div class="tp-effect-raw-banner">
                <span class="tp-effect-footer-status">${runtime.escapeHtml(buildFooterStatusText(currentPrompt, eff.manualOverride, stack.length))}</span>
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
          comfyTargetParamKey: comfyParamKey || undefined,
          keepStack: isBoundToField(engine === "comfyui" ? comfyParamKey : fieldKey || "prompt", engine)
        });
        return;
      }
      if (action === "effect-stack-add") {
        event.preventDefault();
        const engine = target.getAttribute("data-effect-engine") || resolveCurrentTargetEngine();
        const fieldKey = target.getAttribute("data-effect-field-key") || "";
        openModal({
          view: "home",
          targetEngine: engine,
          targetFieldKey: fieldKey || undefined,
          keepStack: true,
          stackMode: true
        });
        return;
      }
      if (action === "effect-stack-focus") {
        event.preventDefault();
        setActiveStackIndex(Number(target.getAttribute("data-stack-index")));
        return;
      }
      if (action === "effect-stack-remove") {
        event.preventDefault();
        event.stopPropagation();
        removeStackIndex(Number(target.getAttribute("data-stack-index")));
        return;
      }
      if (action === "effect-modal-done") {
        event.preventDefault();
        closeModal();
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
          targetFieldKey: fieldKey,
          keepStack: isBoundToField(fieldKey, engine)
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
      if (action === "effect-append-preset") {
        event.preventDefault();
        event.stopPropagation();
        selectEffectPreset(target.getAttribute("data-effect-preset-id") || "", {
          append: true,
          toggleIfExists: true,
          keepModalOpen: true
        });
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
        const eff = getEffectState();
        openModal(
          active
            ? { categoryId: active.category, view: "list", keepStack: true, stackMode: eff.items.length > 1 }
            : { view: "home", keepStack: true }
        );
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
        const active = getActiveStackEntry();
        if (!active || !ctrlId) return;
        eff.items[eff.activeIndex].values = { ...active.values, [ctrlId]: val };
        syncLegacyMirrorFields(eff);
        const group = target.closest(".tp-ctrl-chips");
        if (group) {
          group.querySelectorAll(".tp-ctrl-chip").forEach((btn) => {
            const isSelected = btn === target;
            btn.classList.toggle("is-active", isSelected);
            btn.setAttribute("aria-pressed", isSelected ? "true" : "false");
          });
        }
        rememberActiveEntry();
        syncCompiledPromptToWorkspace({ rerenderWorkspace: false });
        return;
      }
      if (action === "tp-ctrl-suggest") {
        event.preventDefault();
        const ctrlId = target.getAttribute("data-tp-ctrl-id") || "";
        const val = target.getAttribute("data-tp-suggest-val") || "";
        const eff = getEffectState();
        const active = getActiveStackEntry();
        if (!active || !ctrlId) return;
        eff.items[eff.activeIndex].values = { ...active.values, [ctrlId]: val };
        syncLegacyMirrorFields(eff);
        const row = target.closest(".tp-ctrl-text-row");
        const input = row ? row.querySelector('input[data-tp-ctrl-type="text"]') : null;
        if (input) input.value = val;
        rememberActiveEntry();
        syncCompiledPromptToWorkspace({ rerenderWorkspace: false });
      }
    });

    document.addEventListener("input", (event) => {
      const el = event.target;
      if (!el || !el.getAttribute) return;
      const ctrlType = el.getAttribute("data-tp-ctrl-type");
      if (!ctrlType) return;

      const eff = getEffectState();
      const active = getActiveStackEntry();
      if (!active) return;

      if (ctrlType === "slider") {
        const ctrlId = el.getAttribute("data-tp-ctrl-id") || "";
        const ctrl = (active.preset.controls || []).find((c) => c.id === ctrlId);
        const val = Number(el.value);
        if (!ctrl || !Number.isFinite(val)) return;
        const min = Number(ctrl.min ?? 0);
        const max = Number(ctrl.max ?? 100);
        const pct = max > min ? Math.round(((val - min) / (max - min)) * 100) : 0;
        el.style.setProperty("--fill", `${pct}%`);
        const row = el.closest(".tp-ctrl-slider-row");
        const badge = row ? row.querySelector(`[data-tp-slider-val="${ctrlId}"]`) : null;
        if (badge) {
          badge.textContent = `${describeSliderLevel(val, ctrl)} · ${val}${ctrl.unit || "%"}`;
        }
        eff.items[eff.activeIndex].values = { ...active.values, [ctrlId]: val };
        syncLegacyMirrorFields(eff);
        rememberActiveEntry();
        syncCompiledPromptToWorkspace({ rerenderWorkspace: false });
        return;
      }

      if (ctrlType === "text") {
        const ctrlId = el.getAttribute("data-tp-ctrl-id") || "";
        if (!ctrlId) return;
        eff.items[eff.activeIndex].values = { ...active.values, [ctrlId]: String(el.value || "") };
        syncLegacyMirrorFields(eff);
        rememberActiveEntry();
        syncCompiledPromptToWorkspace({ rerenderWorkspace: false });
        return;
      }

      if (ctrlType === "extra") {
        eff.extraNote = String(el.value || "");
        rememberActiveEntry();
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
      const active = getActiveStackEntry();
      if (!active || !ctrlId) return;
      eff.items[eff.activeIndex].values = { ...active.values, [ctrlId]: Boolean(el.checked) };
      syncLegacyMirrorFields(eff);
      rememberActiveEntry();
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
    addOrTogglePresetInStack,
    setActiveStackIndex,
    removeStackIndex,
    resetActiveEffect,
    clearActiveEffect,
    toggleViewMode,
    toggleFavorite,
    markRawPromptEdited,
    syncExternalPromptState,
    renderPromptToolbarButton,
    renderInlinePromptDeck,
    getActivePreset,
    getStackItems
  };
})(window);
