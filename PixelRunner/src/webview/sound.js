(function initSoundModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const PLAYER_READY = "pixelrunner.sound.ready";
  const PLAYER_PLAYBACK = "pixelrunner.sound.playback";
  const POPOVER_CLOSE_MS = 170;
  const DEFAULT_PRESET_ID = "builtin:ding";

  const BUILTIN_SOUNDS = Object.freeze([
    Object.freeze({
      id: "builtin:ding",
      label: "提示音 - 叮（默认）",
      labelEn: "Ding Chime (Default)",
      src: "./video/提示音--叮.mp3"
    }),
    Object.freeze({
      id: "builtin:classic",
      label: "经典提示音",
      labelEn: "Classic Chime",
      src: "./video/提示音.MP3"
    })
  ]);

  const customSoundDataCache = new Map();

  const localState = {
    initialized: false,
    enabled: true,
    volume: 80,
    muted: false,
    presetId: DEFAULT_PRESET_ID,
    resolvedSrc: BUILTIN_SOUNDS[0].src,
    customSounds: [],
    customFolderPath: "",
    playerReady: false,
    lastActiveTaskCount: 0,
    queueArmed: false,
    preferenceLoaded: false,
    preferenceVersion: 0,
    popoverOpen: false,
    popoverCloseTimer: 0
  };

  function isEnglish() {
    return Boolean(modules.i18n && typeof modules.i18n.getLocale === "function" && modules.i18n.getLocale() === "en");
  }

  function pickText(zh, en) {
    return isEnglish() ? en : zh;
  }

  function getEnabledStorageKey() {
    return (modules.state && modules.state.STORAGE_KEYS && modules.state.STORAGE_KEYS.SOUND_ENABLED) || "pixelrunner.sound_enabled";
  }

  function getVolumeStorageKey() {
    return (modules.state && modules.state.STORAGE_KEYS && modules.state.STORAGE_KEYS.SOUND_VOLUME) || "pixelrunner.sound_volume";
  }

  function getMutedStorageKey() {
    return (modules.state && modules.state.STORAGE_KEYS && modules.state.STORAGE_KEYS.SOUND_MUTED) || "pixelrunner.sound_muted";
  }

  function getPresetStorageKey() {
    return (modules.state && modules.state.STORAGE_KEYS && modules.state.STORAGE_KEYS.SOUND_PRESET) || "pixelrunner.sound_preset.v1";
  }

  function getToggleButton() {
    return modules.runtime.getById("btnSoundToggle");
  }

  function getPopover() {
    return modules.runtime.getById("soundVolumePopover");
  }

  function getVolumeSlider() {
    return modules.runtime.getById("soundVolumeSlider");
  }

  function getVolumeValue() {
    return modules.runtime.getById("soundVolumeValue");
  }

  function getMuteButton() {
    return modules.runtime.getById("btnSoundMute");
  }

  function getPreviewButton() {
    return modules.runtime.getById("btnSoundPreview");
  }

  function getEffectSelect() {
    return modules.runtime.getById("soundEffectSelect");
  }

  function getRefreshCustomButton() {
    return modules.runtime.getById("btnSoundRefreshCustom");
  }

  function getOpenFolderButton() {
    return modules.runtime.getById("btnSoundOpenFolder");
  }

  function getPlayerFrame() {
    return modules.runtime.getById("soundPlayerFrame");
  }

  function clampVolume(value) {
    return Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  }

  function isEffectivelyAudible() {
    return Boolean(localState.enabled && !localState.muted && localState.volume > 0);
  }

  function findBuiltinSound(presetId) {
    return BUILTIN_SOUNDS.find((item) => item.id === String(presetId || "")) || null;
  }

  function findCustomSound(presetId) {
    const id = String(presetId || "");
    return (localState.customSounds || []).find((item) => item && item.id === id) || null;
  }

  function normalizePresetId(presetId) {
    const raw = String(presetId || "").trim();
    if (!raw) return DEFAULT_PRESET_ID;
    if (findBuiltinSound(raw)) return raw;
    if (raw.startsWith("custom:")) return raw;
    return DEFAULT_PRESET_ID;
  }

  function syncState() {
    if (modules.state && modules.state.state && modules.state.state.sound) {
      modules.state.state.sound.enabled = Boolean(localState.enabled);
      modules.state.state.sound.volume = clampVolume(localState.volume);
      modules.state.state.sound.muted = Boolean(localState.muted);
      modules.state.state.sound.presetId = localState.presetId;
      modules.state.state.sound.customSounds = Array.isArray(localState.customSounds) ? localState.customSounds.slice() : [];
      modules.state.state.sound.playerReady = Boolean(localState.playerReady);
    }
  }

  function updateToggleUi() {
    const button = getToggleButton();
    if (!button) return;
    const audible = isEffectivelyAudible();
    button.dataset.enabled = localState.enabled ? "true" : "false";
    button.dataset.muted = localState.muted ? "true" : "false";
    button.dataset.volume = String(clampVolume(localState.volume));
    button.setAttribute("aria-expanded", localState.popoverOpen ? "true" : "false");
    button.title = audible
      ? pickText("提示音设置（音量、静音与音效）", "Notification sound (volume, mute & chime)")
      : pickText("提示音已静音（点击打开设置）", "Sound muted (click to open settings)");
    button.setAttribute("aria-label", button.title);
  }

  function renderSoundOptions() {
    const select = getEffectSelect();
    if (!select) return;
    const escapeHtml = modules.runtime && typeof modules.runtime.escapeHtml === "function"
      ? modules.runtime.escapeHtml
      : (value) => String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

    const builtinOptions = BUILTIN_SOUNDS.map((item) => {
      const label = pickText(item.label, item.labelEn);
      return `<option value="${escapeHtml(item.id)}">${escapeHtml(label)}</option>`;
    }).join("");

    const customList = Array.isArray(localState.customSounds) ? localState.customSounds : [];
    const customGroup = customList.length > 0
      ? `<optgroup label="${escapeHtml(pickText(`自定义音效（${customList.length}）`, `Custom Sounds (${customList.length})`))}">${customList
          .map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.label || item.name)}</option>`)
          .join("")}</optgroup>`
      : "";

    select.innerHTML = `<optgroup label="${escapeHtml(pickText("内置音效", "Built-in Sounds"))}">${builtinOptions}</optgroup>${customGroup}`;

    // Ensure selected value exists in options, otherwise fall back cleanly to default
    const hasSelected = Boolean(findBuiltinSound(localState.presetId) || findCustomSound(localState.presetId));
    const effectiveId = hasSelected ? localState.presetId : DEFAULT_PRESET_ID;
    select.value = effectiveId;
  }

  function updatePopoverUi() {
    const volume = clampVolume(localState.volume);
    const slider = getVolumeSlider();
    const valueEl = getVolumeValue();
    const muteButton = getMuteButton();

    if (slider && Number(slider.value) !== volume) slider.value = String(volume);
    if (valueEl) {
      valueEl.textContent = localState.muted || !localState.enabled
        ? pickText(`静音 · ${volume}%`, `Muted · ${volume}%`)
        : `${volume}%`;
    }
    if (muteButton) {
      const isMuted = Boolean(localState.muted || !localState.enabled);
      muteButton.textContent = isMuted ? pickText("取消静音", "Unmute") : pickText("静音", "Mute");
      muteButton.setAttribute("aria-pressed", isMuted ? "true" : "false");
      muteButton.title = isMuted ? pickText("取消静音", "Unmute sound") : pickText("静音提示音", "Mute sound");
    }
    renderSoundOptions();
  }

  function postToPlayer(message) {
    const frame = getPlayerFrame();
    if (!frame || !frame.contentWindow) return false;
    try {
      frame.contentWindow.postMessage(message, "*");
      return true;
    } catch (_) {
      return false;
    }
  }

  function syncPlayerConfig(srcOverride = "") {
    const targetSrc = String(srcOverride || localState.resolvedSrc || BUILTIN_SOUNDS[0].src);
    postToPlayer({
      type: "pixelrunner.sound.config",
      enabled: Boolean(localState.enabled),
      volume: clampVolume(localState.volume) / 100,
      muted: Boolean(localState.muted),
      src: targetSrc
    });
  }

  async function persistSoundPreferences() {
    await Promise.all([
      modules.runtime.storageSetItem(getEnabledStorageKey(), localState.enabled ? "true" : "false"),
      modules.runtime.storageSetItem(getVolumeStorageKey(), String(clampVolume(localState.volume))),
      modules.runtime.storageSetItem(getMutedStorageKey(), localState.muted ? "true" : "false"),
      modules.runtime.storageSetItem(getPresetStorageKey(), localState.presetId)
    ].map((promise) => (promise && typeof promise.catch === "function" ? promise.catch(() => {}) : promise)));
  }

  function logSoundMessage(message, type = "info") {
    if (modules.ui && typeof modules.ui.logToWorkspace === "function") {
      modules.ui.logToWorkspace(message, type);
    }
  }

  async function resolveAudioSrc(presetId = localState.presetId) {
    const normalizedId = normalizePresetId(presetId);
    const builtin = findBuiltinSound(normalizedId);
    if (builtin) {
      localState.resolvedSrc = builtin.src;
      return builtin.src;
    }

    if (normalizedId.startsWith("custom:")) {
      const filename = normalizedId.slice("custom:".length);
      if (customSoundDataCache.has(filename)) {
        const cached = customSoundDataCache.get(filename);
        localState.resolvedSrc = cached;
        return cached;
      }
      if (modules.runtime && typeof modules.runtime.isPluginRuntime === "function" && modules.runtime.isPluginRuntime()) {
        try {
          const result = await modules.runtime.callHost("file.readCustomSound", [{ name: filename }], { timeoutMs: 15000 });
          if (result && result.ok && result.dataUrl) {
            customSoundDataCache.set(filename, result.dataUrl);
            localState.resolvedSrc = result.dataUrl;
            return result.dataUrl;
          }
        } catch (error) {
          logSoundMessage(
            pickText(
              `读取自定义音效失败，已切回默认音效：${error && error.message ? error.message : error}`,
              `Failed to load custom sound, falling back to default: ${error && error.message ? error.message : error}`
            ),
            "warn"
          );
        }
      }
    }

    localState.presetId = DEFAULT_PRESET_ID;
    localState.resolvedSrc = BUILTIN_SOUNDS[0].src;
    syncState();
    updatePopoverUi();
    return BUILTIN_SOUNDS[0].src;
  }

  async function refreshCustomSounds(options = {}) {
    if (!modules.runtime || typeof modules.runtime.isPluginRuntime !== "function" || !modules.runtime.isPluginRuntime()) {
      renderSoundOptions();
      return localState.customSounds;
    }
    try {
      const result = await modules.runtime.callHost("file.listCustomSounds", [], { timeoutMs: 10000 });
      const items = Array.isArray(result && result.items) ? result.items : [];
      localState.customSounds = items;
      localState.customFolderPath = String((result && result.folderPath) || "");
      // Drop stale cached dataUrls for removed files
      const validNames = new Set(items.map((item) => String(item && item.name || "")));
      for (const cachedName of Array.from(customSoundDataCache.keys())) {
        if (!validNames.has(cachedName)) customSoundDataCache.delete(cachedName);
      }
      if (localState.presetId.startsWith("custom:") && !findCustomSound(localState.presetId)) {
        localState.presetId = DEFAULT_PRESET_ID;
        localState.resolvedSrc = BUILTIN_SOUNDS[0].src;
        await persistSoundPreferences();
      }
      syncState();
      updatePopoverUi();
      if (!options.quiet) {
        logSoundMessage(
          pickText(
            `已扫描自定义音效文件夹，找到 ${items.length} 个音频文件。`,
            `Scanned custom sounds folder: ${items.length} audio file(s) found.`
          ),
          "info"
        );
      }
      return items;
    } catch (error) {
      if (!options.quiet) {
        logSoundMessage(
          pickText(
            `扫描自定义音效失败：${error && error.message ? error.message : error}`,
            `Failed to scan custom sounds: ${error && error.message ? error.message : error}`
          ),
          "warn"
        );
      }
      return localState.customSounds;
    }
  }

  async function openCustomSoundsFolder() {
    if (!modules.runtime || typeof modules.runtime.isPluginRuntime !== "function" || !modules.runtime.isPluginRuntime()) {
      logSoundMessage(
        pickText(
          "当前为浏览器预览环境，请在 Photoshop 插件中点击此按钮打开自定义音效文件夹。",
          "Custom sounds folder can only be opened inside the Photoshop plugin."
        ),
        "info"
      );
      return false;
    }
    const button = getOpenFolderButton();
    if (button) button.disabled = true;
    try {
      const result = await modules.runtime.callHost("file.openCustomSoundsFolder", [], { timeoutMs: 15000 });
      if (result && Array.isArray(result.items)) {
        localState.customSounds = result.items;
        localState.customFolderPath = String(result.path || "");
        syncState();
        updatePopoverUi();
      }
      if (result && result.ok) {
        logSoundMessage(
          pickText(
            `已打开自定义音效文件夹：${result.path || ""}（放入音频后点“刷新”或重新打开弹窗即可选用）`,
            `Opened custom sounds folder: ${result.path || ""}`
          ),
          "success"
        );
        return true;
      }
      logSoundMessage(
        pickText(
          `未能自动打开文件夹，请手动前往：${(result && result.path) || "插件数据目录/custom-sounds"}`,
          `Could not open folder automatically. Path: ${(result && result.path) || "custom-sounds"}`
        ),
        "warn"
      );
      return false;
    } catch (error) {
      logSoundMessage(
        pickText(
          `打开自定义音效文件夹失败：${error && error.message ? error.message : error}`,
          `Failed to open custom sounds folder: ${error && error.message ? error.message : error}`
        ),
        "error"
      );
      return false;
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function loadPreferences() {
    const currentVersion = ++localState.preferenceVersion;
    let enabled = true;
    let volume = 80;
    let muted = false;
    let presetId = DEFAULT_PRESET_ID;
    try {
      const raw = await modules.runtime.storageGetItem(getEnabledStorageKey());
      if (raw != null) {
        const marker = String(raw).trim().toLowerCase();
        enabled = !["false", "0", "off", "no"].includes(marker);
      }
    } catch (_) {}
    try {
      const rawVolume = await modules.runtime.storageGetItem(getVolumeStorageKey());
      if (rawVolume != null && String(rawVolume).trim() !== "") {
        volume = clampVolume(rawVolume);
      }
    } catch (_) {}
    try {
      const rawMuted = await modules.runtime.storageGetItem(getMutedStorageKey());
      if (rawMuted != null) {
        const marker = String(rawMuted).trim().toLowerCase();
        muted = ["true", "1", "on", "yes"].includes(marker);
      }
    } catch (_) {}
    try {
      const rawPreset = await modules.runtime.storageGetItem(getPresetStorageKey());
      if (rawPreset != null && String(rawPreset).trim() !== "") {
        presetId = normalizePresetId(rawPreset);
      }
    } catch (_) {}

    // Migrate legacy disabled state cleanly into muted so single mute control stays consistent
    if (!enabled) {
      muted = true;
      enabled = true;
    }

    if (currentVersion !== localState.preferenceVersion) return;
    localState.enabled = enabled;
    localState.volume = volume;
    localState.muted = muted;
    localState.presetId = presetId;
    localState.preferenceLoaded = true;
    await refreshCustomSounds({ quiet: true });
    const src = await resolveAudioSrc(localState.presetId);
    syncState();
    updateToggleUi();
    updatePopoverUi();
    syncPlayerConfig(src);
  }

  async function playCompletionSound(reason = "queue-empty", options = {}) {
    const forcePreview = Boolean(options.forcePreview);
    if (!forcePreview && !isEffectivelyAudible()) return false;

    const src = await resolveAudioSrc(localState.presetId);
    const effectiveVolume = forcePreview
      ? (localState.volume > 0 ? clampVolume(localState.volume) / 100 : 0.5)
      : clampVolume(localState.volume) / 100;

    const posted = postToPlayer({
      type: "pixelrunner.sound.play",
      reason,
      src,
      volume: effectiveVolume,
      muted: forcePreview ? false : Boolean(localState.muted),
      forcePreview
    });
    if (posted) return true;

    try {
      const audio = new Audio(src);
      audio.volume = effectiveVolume;
      audio.muted = forcePreview ? false : Boolean(localState.muted);
      audio.currentTime = 0;
      await audio.play();
      return true;
    } catch (error) {
      logSoundMessage(`提示音播放失败：${error.message || error}`, "warn");
      return false;
    }
  }

  async function setVolume(value, options = {}) {
    localState.preferenceVersion += 1;
    localState.preferenceLoaded = true;
    localState.enabled = true;
    localState.volume = clampVolume(value);
    if (localState.volume > 0 && options.unmute !== false) {
      localState.muted = false;
    }
    syncState();
    updateToggleUi();
    updatePopoverUi();
    syncPlayerConfig();
    await persistSoundPreferences();
  }

  async function toggleMuted() {
    localState.preferenceVersion += 1;
    localState.preferenceLoaded = true;
    localState.enabled = true;
    localState.muted = !localState.muted;
    syncState();
    updateToggleUi();
    updatePopoverUi();
    syncPlayerConfig();
    await persistSoundPreferences();
    if (!localState.muted && localState.volume > 0) {
      await playCompletionSound("volume-preview");
    }
  }

  async function selectSoundPreset(presetId, options = {}) {
    localState.preferenceVersion += 1;
    localState.preferenceLoaded = true;
    localState.presetId = normalizePresetId(presetId);
    const src = await resolveAudioSrc(localState.presetId);
    syncState();
    updatePopoverUi();
    syncPlayerConfig(src);
    await persistSoundPreferences();
    if (options.preview !== false) {
      await playCompletionSound("preset-preview", { forcePreview: true });
    }
  }

  function positionPopover() {
    const button = getToggleButton();
    const popover = getPopover();
    if (!button || !popover || !button.getBoundingClientRect) return;
    const buttonRect = button.getBoundingClientRect();
    const popoverRect = popover.getBoundingClientRect();
    const width = popoverRect.width || 272;
    const height = popoverRect.height || 235;
    const margin = 8;
    const left = Math.max(margin, Math.min(global.innerWidth - width - margin, buttonRect.right - width));
    const preferredTop = buttonRect.bottom + margin;
    const top = preferredTop + height + margin <= global.innerHeight
      ? preferredTop
      : Math.max(margin, buttonRect.top - height - margin);
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function openPopover() {
    const popover = getPopover();
    if (!popover) return;
    if (document && document.body && popover.parentNode !== document.body && typeof document.body.appendChild === "function") {
      document.body.appendChild(popover);
    }
    if (localState.popoverCloseTimer) {
      global.clearTimeout(localState.popoverCloseTimer);
      localState.popoverCloseTimer = 0;
    }
    popover.hidden = false;
    popover.classList.remove("is-closing");
    updatePopoverUi();
    positionPopover();
    popover.classList.add("is-open");
    localState.popoverOpen = true;
    updateToggleUi();
    void refreshCustomSounds({ quiet: true }).then(() => {
      if (localState.popoverOpen) positionPopover();
    });
  }

  function closePopover() {
    const popover = getPopover();
    if (!popover || popover.hidden) return;
    popover.classList.remove("is-open");
    popover.classList.add("is-closing");
    localState.popoverOpen = false;
    updateToggleUi();
    if (localState.popoverCloseTimer) global.clearTimeout(localState.popoverCloseTimer);
    localState.popoverCloseTimer = global.setTimeout(() => {
      popover.classList.remove("is-closing");
      popover.hidden = true;
      localState.popoverCloseTimer = 0;
    }, POPOVER_CLOSE_MS);
  }

  function togglePopover() {
    if (localState.popoverOpen) closePopover();
    else openPopover();
  }

  function handleDocumentPointerDown(event) {
    if (!localState.popoverOpen) return;
    const popover = getPopover();
    const button = getToggleButton();
    const target = event && event.target;
    if (popover && target && popover.contains(target)) return;
    if (button && target && button.contains(target)) return;
    closePopover();
  }

  function handleKeyDown(event) {
    if (!event) return;
    if (event.key === "Escape" && localState.popoverOpen) {
      event.preventDefault();
      closePopover();
      const button = getToggleButton();
      if (button && typeof button.focus === "function") button.focus();
    }
  }

  function handleQueueState(activeCount) {
    const count = Math.max(0, Number(activeCount) || 0);
    if (count > 0) {
      localState.queueArmed = true;
    } else if (localState.queueArmed && localState.lastActiveTaskCount > 0) {
      localState.queueArmed = false;
      void playCompletionSound("queue-empty");
    }
    localState.lastActiveTaskCount = count;
  }

  function handleWindowMessage(event) {
    const payload = event && event.data;
    if (!payload || typeof payload !== "object") return;

    if (payload.type === PLAYER_READY) {
      localState.playerReady = true;
      syncState();
      syncPlayerConfig();
      return;
    }

    if (payload.type === PLAYER_PLAYBACK && payload.ok === false) {
      logSoundMessage(`提示音播放失败：${payload.message || "未知原因"}`, "warn");
    }
  }

  function bindEvents() {
    const button = getToggleButton();
    if (button && !button.dataset.soundBound) {
      button.dataset.soundBound = "true";
      button.addEventListener("click", (event) => {
        event.preventDefault();
        togglePopover();
      });
    }

    const slider = getVolumeSlider();
    if (slider && !slider.dataset.soundVolumeBound) {
      slider.dataset.soundVolumeBound = "true";
      slider.addEventListener("input", () => {
        void setVolume(slider.value);
      });
      slider.addEventListener("change", () => {
        void setVolume(slider.value);
      });
    }

    const muteButton = getMuteButton();
    if (muteButton && !muteButton.dataset.soundMuteBound) {
      muteButton.dataset.soundMuteBound = "true";
      muteButton.addEventListener("click", () => {
        void toggleMuted();
      });
    }

    const previewButton = getPreviewButton();
    if (previewButton && !previewButton.dataset.soundPreviewBound) {
      previewButton.dataset.soundPreviewBound = "true";
      previewButton.addEventListener("click", () => {
        void playCompletionSound("volume-preview", { forcePreview: true });
      });
    }

    const effectSelect = getEffectSelect();
    if (effectSelect && !effectSelect.dataset.soundPresetBound) {
      effectSelect.dataset.soundPresetBound = "true";
      effectSelect.addEventListener("change", () => {
        void selectSoundPreset(effectSelect.value, { preview: true });
      });
    }

    const refreshBtn = getRefreshCustomButton();
    if (refreshBtn && !refreshBtn.dataset.soundRefreshBound) {
      refreshBtn.dataset.soundRefreshBound = "true";
      refreshBtn.addEventListener("click", () => {
        void refreshCustomSounds({ quiet: false });
      });
    }

    const openFolderBtn = getOpenFolderButton();
    if (openFolderBtn && !openFolderBtn.dataset.soundFolderBound) {
      openFolderBtn.dataset.soundFolderBound = "true";
      openFolderBtn.addEventListener("click", () => {
        void openCustomSoundsFolder();
      });
    }

    const frame = getPlayerFrame();
    if (frame && !frame.dataset.soundFrameBound) {
      frame.dataset.soundFrameBound = "true";
      frame.addEventListener("load", () => {
        syncPlayerConfig();
      });
    }

    if (!localState.initialized) {
      global.addEventListener("message", handleWindowMessage);
      document.addEventListener("pointerdown", handleDocumentPointerDown, true);
      document.addEventListener("keydown", handleKeyDown);
      global.addEventListener("resize", () => {
        if (localState.popoverOpen) positionPopover();
      });
      global.addEventListener("blur", () => {
        closePopover();
      });
    }
  }

  function initialize() {
    bindEvents();
    localState.initialized = true;
    syncState();
    updateToggleUi();
    updatePopoverUi();
    syncPlayerConfig();
    return loadPreferences();
  }

  function refreshUi() {
    updateToggleUi();
    updatePopoverUi();
  }

  modules.sound = {
    BUILTIN_SOUNDS,
    DEFAULT_PRESET_ID,
    initialize,
    refreshUi,
    loadPreferences,
    refreshCustomSounds,
    openCustomSoundsFolder,
    selectSoundPreset,
    setVolume,
    toggleMuted,
    openPopover,
    closePopover,
    openVolumePopover: openPopover,
    closeVolumePopover: closePopover,
    togglePopover,
    playCompletionSound,
    handleQueueState,
    isEnabled: () => Boolean(localState.enabled),
    isMuted: () => Boolean(localState.muted),
    getVolume: () => clampVolume(localState.volume),
    getPresetId: () => localState.presetId
  };
})(window);
