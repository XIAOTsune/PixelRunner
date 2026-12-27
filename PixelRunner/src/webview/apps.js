import { draftStore } from "./draft-store.js";

(function initAppsModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const attemptedPreviews = new Map();
  let previewAccount = "";
  let appPreviewHydrationRunning = false;
  const imagesOnDisk = draftStore("pixelrunner-app-input-images");
  const imageFallback = new Map();
  let navigation = Promise.resolve();

  function navigate(select) {
    const result = navigation.then(select);
    navigation = result.catch(() => {});
    return result;
  }

  function draftKey(app) {
    return app.thirdParty ? JSON.stringify([app.id, app.provider, app.channelId || ""]) : String(app.id);
  }

  function normalizeAppId(rawValue) {
    const text = String(rawValue || "").trim();
    if (!text) return "";
    if (/^\d+$/.test(text)) return text;

    try {
      const decoded = decodeURIComponent(text);
      const url = new URL(decoded);
      const queryKeys = ["appId", "webappId", "id", "workflowId", "code"];
      for (const key of queryKeys) {
        const value = url.searchParams.get(key);
        if (value && value.trim()) return value.trim();
      }
      const pathMatch = decoded.match(/\/(\d+)(?:[/?#]|$)/);
      if (pathMatch) return pathMatch[1];
    } catch (_) {
      const queryMatch = text.match(/[?&](?:appId|webappId|id|workflowId|code)=([^&#]+)/i);
      if (queryMatch) return decodeURIComponent(queryMatch[1]).trim();
      const pathMatch = text.match(/\/(\d+)(?:[/?#]|$)/);
      if (pathMatch) return pathMatch[1];
    }

    return text;
  }

  function getAppEditorDraft() {
    const runtime = modules.runtime;
    return JSON.stringify({
      id: modules.state.state.editingAppId || "",
      name: String(runtime.getById("appEditorNameInput")?.value || "").trim(),
      appId: normalizeAppId(runtime.getById("appEditorAppIdInput")?.value || ""),
      description: String(runtime.getById("appEditorDescriptionInput")?.value || "").trim(),
      previewImage: String(runtime.getById("appEditorPreviewImageInput")?.value || "").trim(),
      inputsText: String(runtime.getById("appEditorInputsInput")?.value || "").trim()
    });
  }

  function getPickerEditorDraft() {
    const runtime = modules.runtime;
    return JSON.stringify({
      id: modules.state.state.appPickerEditingAppId || "",
      name: String(runtime.getById("appPickerEditorNameInput")?.value || "").trim(),
      appId: normalizeAppId(runtime.getById("appPickerEditorAppIdInput")?.value || ""),
      description: String(runtime.getById("appPickerEditorDescriptionInput")?.value || "").trim(),
      previewImage: String(runtime.getById("appPickerEditorPreviewImageInput")?.value || "").trim(),
      inputsText: String(runtime.getById("appPickerEditorInputsInput")?.value || "").trim()
    });
  }

  function markAppEditorPristine() {
    modules.state.state.appEditorSnapshot = getAppEditorDraft();
  }

  function isEmptyAppEditorDraft(draftText) {
    const draft = modules.runtime.readJsonText(draftText, null);
    if (!draft || typeof draft !== "object") return false;
    return (
      !String(draft.id || "").trim() &&
      !String(draft.name || "").trim() &&
      !String(draft.appId || "").trim() &&
      !String(draft.description || "").trim() &&
      !String(draft.previewImage || "").trim() &&
      ["", "[]"].includes(String(draft.inputsText || "").trim())
    );
  }

  function isAppEditorDirty() {
    const snapshot = String(modules.state.state.appEditorSnapshot || "");
    const draft = getAppEditorDraft();
    if (!snapshot) return !isEmptyAppEditorDraft(draft);
    return draft !== snapshot;
  }

  function isPickerEditorDirty() {
    return getPickerEditorDraft() !== String(modules.state.state.appPickerEditorSnapshot || "");
  }

  function confirmDiscardAppEditorChanges() {
    if (!isAppEditorDirty()) return true;
    modules.runtime.setSummaryStatus(modules.runtime.getById("appEditorStatus"), "当前应用编辑区有未保存修改，请先保存或手动清空后再切换。", "warn");
    return false;
  }

  async function persistCurrentAppId(appId) {
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.CURRENT_APP_ID, String(appId || ""));
  }

  function getReusableFormValues(app, values) {
    const source = values && typeof values === "object" ? values : {};
    const reusableKeys = new Set();
    (Array.isArray(app && app.inputs) ? app.inputs : []).forEach((input) => {
      const key = String(input && input.key || "").trim();
      if (!key || ["image", "file", "image-url"].includes(String(input.type || "").toLowerCase())) return;
      reusableKeys.add(key);
      if (input.allowCustom) reusableKeys.add(String(input.customKey || `${key}Custom`));
    });
    return Object.fromEntries(Array.from(reusableKeys).filter((key) => Object.prototype.hasOwnProperty.call(source, key)).map((key) => [key, source[key]]));
  }

  async function saveCurrentAppFormValues() {
    const state = modules.state.state;
    const app = state.currentApp;
    if (!app || state.workspaceMode !== "app") return;
    if (!state.settings.reuseAppFormValues) return;
    if (modules.workspace && typeof modules.workspace.collectFormValuesFromDom === "function") {
      modules.workspace.collectFormValuesFromDom();
    }
    const key = draftKey(app);
    const fields = getReusableFormValues(app, state.formValues);
    const images = {};
    for (const input of app.inputs || []) {
      if (modules.workspace && typeof modules.workspace.isImageInput === "function" && modules.workspace.isImageInput(input) && state.formValues[input.key] != null) {
        images[input.key] = state.formValues[input.key];
      }
    }
    imageFallback.set(key, images);
    // Large captures go to IndexedDB. Keep the in-memory copy if storage is unavailable.
    try {
      await imagesOnDisk.put(key, images);
      if (imageFallback.get(key) === images) imageFallback.delete(key);
    } catch (_) {}
    const raw = await modules.runtime.storageGetItem(modules.state.STORAGE_KEYS.APP_FORM_VALUES);
    const parsed = modules.runtime.readJsonText(raw, {});
    const saved = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    saved[key] = fields;
    const appIds = Object.keys(saved);
    appIds.slice(0, Math.max(0, appIds.length - 100)).forEach((id) => delete saved[id]);
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.APP_FORM_VALUES, JSON.stringify(saved));
  }

  async function getSavedAppFormValues(app) {
    if (!modules.state.state.settings.reuseAppFormValues || !app) return {};
    const key = draftKey(app);
    const [raw, images] = await Promise.all([
      modules.runtime.storageGetItem(modules.state.STORAGE_KEYS.APP_FORM_VALUES),
      imageFallback.get(key) || imagesOnDisk.get(key).catch(() => null)
    ]);
    const saved = modules.runtime.readJsonText(raw, {});
    const fields = (saved && typeof saved === "object" && (saved[key] || saved[String(app.id)])) || {};
    const schema = app.thirdParty ? modules.state.getThirdPartyApp({ model: fields.model }) : app;
    const restored = getReusableFormValues(schema, fields);
    for (const input of schema.inputs || []) {
      if (modules.workspace && typeof modules.workspace.isImageInput === "function" && modules.workspace.isImageInput(input) && images && images[input.key] != null) {
        restored[input.key] = images[input.key];
      }
    }
    return restored;
  }

  function pickText(zh, en, params) {
    return modules.i18n && typeof modules.i18n.pickLocaleText === "function"
      ? modules.i18n.pickLocaleText(zh, en, params)
      : zh;
  }

  function getThirdPartyPickerButton() {
    const state = modules.state.state;
    const isActive = state.workspaceMode === "app" && modules.state.isThirdPartyApp(state.currentApp);
    const descriptor = modules.state.getThirdPartyProviderDescriptor();
    const configured = Boolean(String(descriptor.config.apiKey || "").trim());
    const titleText = configured
      ? pickText("进入 {label} 生图入口", "Open {label} image generation", { label: descriptor.label })
      : pickText("请在第三方支持中配置 {label} API Key", "Configure {label} API Key in Third-Party Settings", { label: descriptor.label });
    const statusText = configured
      ? String(descriptor.config.selectedModel || pickText("未选择模型", "No model"))
      : pickText("待配置 API Key", "API Key required");
    return `<button class="picker-item picker-item-special app-picker-special-card third-party-picker-item ${isActive ? "active" : ""}" type="button" data-action="select-third-party-app" title="${modules.runtime.escapeHtml(titleText)}"><span class="picker-item-title">${modules.runtime.escapeHtml(pickText("第三方 API", "Third-Party API"))}</span><span class="picker-item-meta"><span>${modules.runtime.escapeHtml(descriptor.shortLabel)}</span><span>${modules.runtime.escapeHtml(statusText)}</span></span></button>`;
  }

  function getComfyUiPickerButton() {
    const state = modules.state.state;
    const comfy = state.comfyui || {};
    const isActive = state.workspaceMode === "comfyui";
    const titleText = pickText("ComfyUI 桥接", "ComfyUI Bridge");
    const hostLabel =
      modules.comfyui && typeof modules.comfyui.getServerHostLabel === "function"
        ? modules.comfyui.getServerHostLabel(comfy.url)
        : String(comfy.url || "127.0.0.1:8188").replace(/^https?:\/\//i, "");
    const statusText = comfy.connected
      ? comfy.currentWorkflowName
        ? `${comfy.psctV2 && comfy.psctV2.available ? "PSCT V2 · " : ""}${String(comfy.currentWorkflowName)}`
        : comfy.psctV2 && comfy.psctV2.available
          ? pickText("已连 PSCT V2", "PSCT V2 Ready")
          : pickText("已连接 · {count} 工作流", "Connected · {count} WFs", { count: (comfy.workflows || []).length })
      : pickText("本地 / 局域网 / PSCT V2", "Local / LAN / PSCT V2");
    const tooltipText = comfy.connected
      ? pickText("进入 ComfyUI 桥接（已连接 {host}）", "Open ComfyUI Bridge (connected to {host})", { host: hostLabel })
      : pickText("进入 ComfyUI 桥接，连接本地或局域网 ComfyUI 工作流", "Open ComfyUI Bridge for local or LAN ComfyUI workflows");
    return `<button class="picker-item picker-item-special app-picker-special-card comfyui-picker-item ${isActive ? "active" : ""}" type="button" data-action="select-comfyui-mode" title="${modules.runtime.escapeHtml(tooltipText)}"><span class="picker-item-title">${modules.runtime.escapeHtml(titleText)}</span><span class="picker-item-meta"><span>${modules.runtime.escapeHtml(hostLabel)}</span><span>${modules.runtime.escapeHtml(statusText)}</span></span></button>`;
  }

  function getAppPreviewImage(app) {
    if (!app || typeof app !== "object") return "";
    const url = String(app.previewImage || app.thumbnail || app.preview || app.cover || app.coverUrl || app.image || app.imageUrl || app.icon || "").trim();
    return /^(?:https?:\/\/[^/\s]+|data:image\/(?:png|jpe?g|gif|webp|avif);base64,|blob:|(?:\.\/)?assets\/)/i.test(url) ? url : "";
  }

  function getCurrentRunningHubRegion() {
    return modules.state.normalizeRunningHubRegion(modules.state.state.settings.runningHubRegion);
  }

  function getPreferredParsedAppName(value) {
    const name = String(value || "").trim();
    return name;
  }

  function getRegionApps() {
    const region = getCurrentRunningHubRegion();
    return (Array.isArray(modules.state.state.apps) ? modules.state.state.apps : []).filter(
      (app) => modules.state.normalizeRunningHubRegion(app && app.region) === region
    );
  }

  async function hydrateMissingAppPreviews(options = {}) {
    const state = modules.state.state;
    if (appPreviewHydrationRunning || !modules.runtime.isPluginRuntime()) return;
    const apiKey = String(state.settings.apiKey || "").trim();
    const region = getCurrentRunningHubRegion();
    if (!apiKey) return;
    if (previewAccount !== apiKey) {
      attemptedPreviews.clear();
      previewAccount = apiKey;
    }
    for (const [key, expires] of attemptedPreviews) if (expires <= Date.now()) attemptedPreviews.delete(key);
    const candidates = getRegionApps()
      .filter((app) => app && String(app.appId || "").trim() && !getAppPreviewImage(app))
      .filter(app => !attemptedPreviews.has(`${region}:${app.appId}`))
      .slice(0, 4);
    if (candidates.length === 0) return;

    appPreviewHydrationRunning = true;
    let changed = false;
    try {
      for (const app of candidates) {
        const key = `${region}:${app.appId}`;
        if (attemptedPreviews.has(key)) continue;
        if (getCurrentRunningHubRegion() !== region || apiKey !== String(state.settings.apiKey || "").trim()) break;
        if (attemptedPreviews.size >= 256) attemptedPreviews.delete(attemptedPreviews.keys().next().value);
        attemptedPreviews.set(key, Date.now() + 5 * 60 * 1000);
        try {
          const result = await modules.runtime.callHost(
            "runninghub.fetchAppPreview",
            [{ appId: app.appId, apiKey, region }],
            { timeoutMs: 12000 }
          );
          if (getCurrentRunningHubRegion() !== region || apiKey !== String(state.settings.apiKey || "").trim()) break;
          const previewImage = getAppPreviewImage(result);
          if (!previewImage) continue;
          app.previewImage = previewImage;
          if (!String(app.description || "").trim() && result && result.description) app.description = String(result.description).trim();
          if ((!String(app.name || "").trim() || /^应用\s+\d+$/.test(String(app.name || ""))) && result && result.name) app.name = String(result.name).trim();
          app.updatedAt = Date.now();
          changed = true;
        } catch (_) { break; }
      }

      if (changed) {
        await saveAppsToStorage(state.apps, { preserveEmpty: true });
        if (!options.quiet) modules.ui.logToWorkspace("已自动补全部分 RunningHub 应用封面。", "success");
      }
    } finally {
      appPreviewHydrationRunning = false;
    }
  }

  function renderAppThumb(app, extraClass = "") {
    const runtime = modules.runtime;
    const image = getAppPreviewImage(app);
    const label = runtime.escapeHtml(modules.state.getAppDisplayName(app)).slice(0, 2).toUpperCase();
    const className = `app-card-thumb ${extraClass}`.trim();
    if (!image) {
      return `<div class="${className} is-empty" aria-hidden="true"><span>${label || "AI"}</span></div>`;
    }
    return `<div class="${className}" aria-hidden="true"><img src="${runtime.escapeHtml(image)}" alt="" loading="lazy" data-app-preview-image /><span>${label || "AI"}</span></div>`;
  }

  function showAppPickerView(view) {
    const runtime = modules.runtime;
    const state = modules.state.state;
    const nextView = ["picker", "discover", "editor", "confirm"].includes(String(view || "")) ? String(view) : "picker";
    state.appPickerView = nextView;
    const pickerView = runtime.getById("appPickerListView");
    const discoverView = runtime.getById("appPickerDiscoverView");
    const editorView = runtime.getById("appPickerEditorView");
    const confirmView = runtime.getById("appPickerConfirmView");
    const modeTabs = runtime.getById("appPickerModeTabs");
    const titleEl = runtime.getById("appPickerTitle");
    if (pickerView) pickerView.hidden = nextView !== "picker";
    if (discoverView) discoverView.hidden = nextView !== "discover";
    if (editorView) editorView.hidden = nextView !== "editor";
    if (confirmView) confirmView.hidden = nextView !== "confirm";
    if (modeTabs) {
      modeTabs.hidden = nextView === "confirm";
      modeTabs.querySelectorAll("[data-picker-tab]").forEach((btn) => {
        const tab = btn.getAttribute("data-picker-tab");
        const active = tab === nextView;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", String(active));
      });
    }
    if (titleEl) {
      titleEl.textContent = nextView === "editor"
        ? (state.appPickerEditingAppId ? pickText("编辑应用", "Edit App") : pickText("手动导入应用", "Manual Import"))
        : nextView === "discover"
          ? pickText("发现 RunningHub 应用", "Discover RunningHub Apps")
          : nextView === "confirm"
            ? pickText("确认操作", "Confirm Action")
            : pickText("选择与管理应用", "Select & Manage Apps");
    }
    if (nextView === "discover" && modules.appDiscovery && typeof modules.appDiscovery.onViewShown === "function") {
      modules.appDiscovery.onViewShown();
    }
  }

  function setPickerEditorStatus(message, status = "info") {
    modules.runtime.setSummaryStatus(modules.runtime.getById("appPickerEditorStatus"), message, status);
  }

  function renderPickerConfirmView() {
    const runtime = modules.runtime;
    const confirm = modules.state.state.appPickerConfirm || {};
    const titleEl = runtime.getById("appPickerConfirmTitle");
    const messageEl = runtime.getById("appPickerConfirmMessage");
    const confirmButton = runtime.getById("btnConfirmAppPickerAction");
    const cancelButton = runtime.getById("btnCancelAppPickerConfirm");
    if (titleEl) titleEl.textContent = confirm.title || pickText("确认操作", "Confirm action");
    if (messageEl) runtime.setSummaryStatus(messageEl, confirm.message || pickText("确定继续吗？", "Continue?"), confirm.status || "warn");
    if (confirmButton) confirmButton.textContent = confirm.confirmText || pickText("确认", "Confirm");
    if (cancelButton) cancelButton.textContent = confirm.cancelText || pickText("取消", "Cancel");
  }

  function openPickerConfirm(config = {}) {
    modules.state.state.appPickerConfirm = {
      title: String(config.title || pickText("确认操作", "Confirm action")),
      message: String(config.message || pickText("确定继续吗？", "Continue?")),
      confirmText: String(config.confirmText || pickText("确认", "Confirm")),
      cancelText: String(config.cancelText || pickText("取消", "Cancel")),
      status: String(config.status || "warn"),
      onConfirm: typeof config.onConfirm === "function" ? config.onConfirm : null,
      onCancel: typeof config.onCancel === "function" ? config.onCancel : null,
      returnView: String(config.returnView || modules.state.state.appPickerView || "picker")
    };
    showAppPickerView("confirm");
    renderPickerConfirmView();
  }

  function requestDiscardPickerEditorChanges(onDiscard) {
    if (!isPickerEditorDirty()) {
      if (typeof onDiscard === "function") onDiscard();
      return true;
    }
    openPickerConfirm({
      title: pickText("放弃未保存修改", "Discard unsaved changes"),
      message: pickText("当前应用编辑视图里有未保存修改，确定放弃这些内容吗？", "Discard unsaved changes to this app?"),
      confirmText: pickText("放弃修改", "Discard changes"),
      returnView: "editor",
      onConfirm: () => {
        modules.state.state.appPickerEditorSnapshot = getPickerEditorDraft();
        if (typeof onDiscard === "function") onDiscard();
      }
    });
    return false;
  }

  function analyzeAppInputsText(text) {
    const marker = String(text || "").trim();
    if (!marker) return { normalized: [], summary: pickText("当前应用还没有输入结构。", "No input schema yet."), status: "info" };

    const parsed = JSON.parse(marker);
    if (!Array.isArray(parsed)) throw new Error(pickText("输入结构必须是 JSON 数组", "The input schema must be a JSON array."));

    const normalized = modules.state.normalizeAppInputs(parsed);
    const imageCount = normalized.filter((item) => item.type === "image" || item.type === "file").length;
    const promptCount = normalized.filter((item) => modules.state.isPromptLikeInput(item)).length;
    const requiredCount = normalized.filter((item) => item.required).length;
    const optionalCount = Math.max(0, normalized.length - requiredCount);
    const selectCount = normalized.filter((item) => item.type === "select" || item.type === "enum").length;
    const booleanCount = normalized.filter((item) => ["boolean", "switch", "checkbox"].includes(String(item.type || "").toLowerCase())).length;
    const previewKeys = normalized
      .slice(0, 5)
      .map((item) => item.label || item.name || item.key)
      .filter(Boolean)
      .join("、");

    return {
      normalized,
      summary:
        normalized.length > 0
          ? `已识别 ${normalized.length} 个输入项，其中必填 ${requiredCount} 个、选填 ${optionalCount} 个、图像 ${imageCount} 个、提示词 ${promptCount} 个、选项 ${selectCount} 个、布尔 ${booleanCount} 个。${previewKeys ? `字段预览：${previewKeys}${normalized.length > 5 ? "等" : ""}。` : ""}`
          : pickText("已解析输入结构，但暂未识别到可用字段。", "The schema contains no usable fields."),
      status: normalized.length > 0 ? "success" : "info"
    };
  }

  function summarizeParsedApp(result) {
    const inputs = Array.isArray(result && result.inputs) ? result.inputs : [];
    const analysis = analyzeAppInputsText(JSON.stringify(inputs));
    const summary = String(analysis.summary || "").replace(/^已识别\s*/, "");
    return {
      name: String((result && (result.name || result.appId)) || "未命名应用"),
      inputCount: inputs.length,
      summary
    };
  }

  function renderAppInputsSummary(text) {
    const summaryEl = modules.runtime.getById("appEditorSchemaSummary");
    if (!summaryEl) return;

    try {
      const result = analyzeAppInputsText(text);
      summaryEl.classList.remove("is-hidden");
      modules.runtime.setSummaryStatus(summaryEl, result.summary, result.status);
    } catch (error) {
      summaryEl.classList.remove("is-hidden");
      modules.runtime.setSummaryStatus(summaryEl, `输入结构格式错误：${error.message}`, "error");
    }
  }

  function renderPickerAppInputsSummary(text) {
    const summaryEl = modules.runtime.getById("appPickerEditorSchemaSummary");
    if (!summaryEl) return;

    try {
      const result = analyzeAppInputsText(text);
      summaryEl.classList.remove("is-hidden");
      modules.runtime.setSummaryStatus(summaryEl, result.summary, result.status);
    } catch (error) {
      summaryEl.classList.remove("is-hidden");
      modules.runtime.setSummaryStatus(summaryEl, `输入结构格式错误：${error.message}`, "error");
    }
  }

  function parseAppInputsText(text) {
    return analyzeAppInputsText(text).normalized;
  }

  async function loadAppsFromStorage() {
    const runtime = modules.runtime;
    const keys = modules.state.STORAGE_KEYS;
    const primaryRaw = await runtime.storageGetItem(keys.APPS);
    const primaryPayload = runtime.readJsonText(primaryRaw, []);
    const primaryApps = normalizeStoredApps(primaryPayload);
    if (primaryApps.length > 0) return primaryApps;

    for (const legacyKey of keys.LEGACY_APPS) {
      const legacyRaw = await runtime.storageGetItem(legacyKey);
      const legacyApps = normalizeStoredApps(runtime.readJsonText(legacyRaw, []));
      if (legacyApps.length > 0) return legacyApps;
    }

    return [];
  }

  function normalizeStoredApps(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return modules.state.normalizeAppList(Array.isArray(payload) ? payload : []);
    }

    const appsByRegion = payload.appsByRegion && typeof payload.appsByRegion === "object"
      ? payload.appsByRegion
      : null;
    if (appsByRegion) {
      const regionalApps = [];
      [modules.state.RUNNINGHUB_REGIONS.CN, modules.state.RUNNINGHUB_REGIONS.GLOBAL].forEach((region) => {
        (Array.isArray(appsByRegion[region]) ? appsByRegion[region] : []).forEach((app) => {
          if (!app || typeof app !== "object") return;
          regionalApps.push({ ...app, region });
        });
      });
      return modules.state.normalizeAppList(regionalApps);
    }

    return modules.state.normalizeAppList(Array.isArray(payload.apps) ? payload.apps : []);
  }

  function buildRegionalAppStoragePayload(apps) {
    const normalized = modules.state.normalizeAppList(apps);
    return {
      version: 3,
      appsByRegion: {
        cn: normalized.filter((app) => modules.state.normalizeRunningHubRegion(app.region) === modules.state.RUNNINGHUB_REGIONS.CN),
        global: normalized.filter((app) => modules.state.normalizeRunningHubRegion(app.region) === modules.state.RUNNINGHUB_REGIONS.GLOBAL)
      }
    };
  }

  async function saveAppsToStorage(apps, options = {}) {
    if (modules.runtime.isPluginRuntime() && modules.state.state.appsLoaded === false && !options.allowBeforeLoad) {
      throw new Error("应用列表尚未完成加载，已阻止写入以保护原有应用数据，请重新加载面板后重试。");
    }
    const normalizedApps = modules.state.normalizeAppList(apps).map((item) => ({
      id: item.id,
      appId: item.appId,
      region: item.region,
      name: item.name,
      description: item.description,
      previewImage: item.previewImage,
      inputs: item.inputs,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt || Date.now()
    }));

    await modules.runtime.storageSetItem(
      modules.state.STORAGE_KEYS.APPS,
      JSON.stringify(buildRegionalAppStoragePayload(normalizedApps))
    );
    modules.state.state.apps = normalizedApps;
    if (!options.skipBackup && modules.runtime.backupWorkspaceFromState) await modules.runtime.backupWorkspaceFromState();
    if (!options.skipRender) {
      await hydrateCurrentApp({ quiet: true, preserveEmpty: options.preserveEmpty });
      renderSavedAppsList();
      modules.workspace.renderWorkspace();
      renderAppPickerList();
    }
  }

  function getVisibleApps() {
    const state = modules.state.state;
    const keyword = String(state.appManagerKeyword || "").trim();
    const regionApps = getRegionApps();
    const list = !keyword
      ? [...regionApps]
      : regionApps.filter((item) => {
          const marker = `${modules.state.getAppDisplayName(item)} ${modules.state.getAppDisplayId(item)} ${item.description || ""}`;
          return modules.state.fuzzyMatchText(marker, keyword);
        });

    const sortMode = String(state.appManagerSort || "manual");
    if (sortMode === "manual") return list;
    list.sort((a, b) => {
      if (sortMode === "name_asc") return modules.state.getAppDisplayName(a).localeCompare(modules.state.getAppDisplayName(b), "zh-CN");
      if (sortMode === "name_desc") return modules.state.getAppDisplayName(b).localeCompare(modules.state.getAppDisplayName(a), "zh-CN");
      if (sortMode === "created_desc") return Number(b.createdAt || 0) - Number(a.createdAt || 0);
      return Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
    });
    return list;
  }

  async function reorderAppById(draggedId, targetId) {
    const dragged = String(draggedId || "");
    const target = String(targetId || "");
    if (!dragged || !target || dragged === target) return false;

    const apps = modules.state.state.apps.slice();
    const fromIndex = apps.findIndex((item) => String(item.id) === dragged);
    const toIndex = apps.findIndex((item) => String(item.id) === target);
    if (fromIndex < 0 || toIndex < 0) return false;

    const [item] = apps.splice(fromIndex, 1);
    const nextIndex = apps.findIndex((entry) => String(entry.id) === target);
    apps.splice(nextIndex < 0 ? toIndex : nextIndex, 0, item);

    modules.state.state.appManagerSort = "manual";
    const sortInput = modules.runtime.getById("appManagerSortInput");
    if (sortInput) sortInput.value = "manual";
    await saveAppsToStorage(apps);
    modules.runtime.setSummaryStatus(modules.runtime.getById("savedAppsSummary"), pickText("应用顺序已同步到本地设置。", "App order saved locally."), "success");
    modules.ui.logToWorkspace(pickText("应用卡片顺序已保存。", "App order saved."), "success");
    return true;
  }

  function renderAppPickerList() {
    const runtime = modules.runtime;
    const state = modules.state.state;
    const listEl = runtime.getById("appPickerList");
    const statsEl = runtime.getById("appPickerStats");
    if (!listEl) return;
    const layout = String(state.settings && state.settings.appPickerLayout) === "compact" ? "compact" : "visual";
    listEl.dataset.layout = layout;

    const keyword = String(state.appPickerKeyword || "").trim();
    const regionApps = getRegionApps();
    const visibleApps = !keyword
      ? regionApps
      : regionApps.filter((item) => modules.state.fuzzyMatchText(`${modules.state.getAppDisplayName(item)} ${modules.state.getAppDisplayId(item)} ${item.description || ""}`, keyword));

    if (statsEl) statsEl.textContent = `${visibleApps.length + 1} / ${regionApps.length + 1}`;
    const quickEntryButton = `<button class="picker-item picker-item-special app-picker-special-card ${state.workspaceMode === "quick" ? "active" : ""}" type="button" data-action="select-quick-mode"><span class="picker-item-title">快捷入口</span><span class="picker-item-meta"><span>框选后点击即跑</span><span>${modules.runtime.escapeHtml(String(state.quickEntries.length || 0))} 个入口</span></span></button>`;
    const thirdPartyButton = getThirdPartyPickerButton();
    const comfyUiButton = getComfyUiPickerButton();
    const specialApps = `<div class="app-picker-special-grid" aria-label="${pickText("特殊应用", "Special apps")}">${quickEntryButton}${comfyUiButton}${thirdPartyButton}</div>`;

    const itemsHtml =
      visibleApps.length === 0
        ? regionApps.length === 0
          ? `<div class="picker-empty"><strong>${runtime.escapeHtml(pickText("还没有已保存应用", "No saved apps yet"))}</strong><p>${runtime.escapeHtml(pickText("可以逛逛作者主页精选应用，或点击“手动导入”粘贴应用 ID。", "Browse featured creator apps or switch to Manual Import."))}</p><div class="picker-empty-actions"><button class="primary-btn" type="button" data-action="open-discover-apps">${runtime.escapeHtml(pickText("发现作者精选应用", "Browse Creator Apps"))}</button></div></div>`
          : `<div class="picker-empty"><strong>${runtime.escapeHtml(pickText("没有匹配结果", "No matching results"))}</strong><p>${runtime.escapeHtml(pickText("换个关键词再试试。", "Try a different keyword."))}</p></div>`
        : visibleApps
            .map((app) => {
              const isActive = state.workspaceMode === "app" && state.currentApp && String(state.currentApp.id) === String(app.id);
              return `<article class="picker-item app-picker-card app-picker-tile is-draggable ${isActive ? "active" : ""}" draggable="true" data-app-id="${runtime.escapeHtml(String(app.id || ""))}"><button class="app-picker-card-main" type="button" value="${runtime.escapeHtml(String(app.id || ""))}" data-action="select-app" data-app-id="${runtime.escapeHtml(String(app.id || ""))}">${renderAppThumb(app)}<span class="picker-item-title">${runtime.escapeHtml(modules.state.getAppDisplayName(app))}</span><span class="picker-item-meta">${runtime.escapeHtml(modules.state.getAppDisplayId(app))}</span></button><div class="app-picker-card-actions"><button class="mini-btn app-picker-icon-btn" type="button" data-action="edit-picker-app" data-app-id="${runtime.escapeHtml(String(app.id || ""))}" title="${pickText("编辑应用", "Edit app")}" aria-label="${pickText("编辑应用", "Edit app")}">✎</button><button class="mini-btn app-picker-icon-btn" type="button" data-action="delete-picker-app" data-app-id="${runtime.escapeHtml(String(app.id || ""))}" title="${pickText("删除应用", "Delete app")}" aria-label="${pickText("删除应用", "Delete app")}">⌫</button></div></article>`;
            })
            .join("");

    listEl.innerHTML = `${specialApps}<div class="app-picker-items-grid">${itemsHtml}</div>`;
  }

  function renderSavedAppsList() {
    const runtime = modules.runtime;
    const state = modules.state.state;
    const listEl = runtime.getById("savedAppsList");
    const summaryEl = runtime.getById("savedAppsSummary");
    if (!listEl || !summaryEl) return;

    const visibleApps = getVisibleApps();
    const regionApps = getRegionApps();
    const keyword = String(state.appManagerKeyword || "").trim();
    runtime.setSummaryStatus(summaryEl, keyword ? `已保存应用：${visibleApps.length} / ${regionApps.length} 个` : `已保存应用：${regionApps.length} 个`, "info");

    if (visibleApps.length === 0) {
      listEl.innerHTML =
        regionApps.length === 0
          ? `<div class="picker-empty"><strong>还没有已保存应用</strong><p>输入应用 ID 或链接后解析并保存。</p></div>`
          : `<div class="picker-empty"><strong>没有匹配到应用</strong><p>调整搜索词后再试一次。</p></div>`;
      return;
    }

    listEl.innerHTML = visibleApps
      .map((app) => {
        const isEditing = String(modules.state.state.editingAppId || "") === String(app.id);
        const isCurrent = state.currentApp && String(state.currentApp.id) === String(app.id);
        const description = String(app.description || "").trim();
        return `<article class="list-item saved-app-item compact-card is-draggable ${isEditing ? "is-editing" : ""}" draggable="true" data-app-id="${runtime.escapeHtml(String(app.id))}"><div class="drag-handle" aria-hidden="true">≡</div>${renderAppThumb(app, "app-card-thumb-small")}<div class="saved-app-main compact-card-main"><div class="compact-card-topline"><strong>${runtime.escapeHtml(modules.state.getAppDisplayName(app))}</strong><div class="inline-actions compact-card-actions"><button class="mini-btn" type="button" data-action="edit-app" data-app-id="${runtime.escapeHtml(String(app.id))}">修改</button><button class="mini-btn" type="button" data-action="delete-app" data-app-id="${runtime.escapeHtml(String(app.id))}">删除</button></div></div><span>应用 ID：${runtime.escapeHtml(modules.state.getAppDisplayId(app))}</span><span>输入项：${runtime.escapeHtml(String(modules.state.getAppInputCount(app)))}${isCurrent ? " · 当前使用" : ""}${isEditing ? " · 正在编辑" : ""}</span>${description ? `<span>${runtime.escapeHtml(description)}</span>` : ""}</div></article>`;
      })
      .join("");
  }

  function bindAppDragSorting(container) {
    if (!container || container.dataset.appDragBound === "true") return;
    container.dataset.appDragBound = "true";
    let draggedId = "";

    container.addEventListener("dragstart", (event) => {
      if (event.target && event.target.closest(".compact-card-actions, input, textarea, select")) return;
      const item = event.target && event.target.closest("[data-app-id][draggable='true']");
      if (!item || item.classList.contains("picker-item-special")) return;
      draggedId = String(item.getAttribute("data-app-id") || item.getAttribute("value") || "");
      item.classList.add("is-dragging");
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", draggedId);
      }
    });

    container.addEventListener("dragover", (event) => {
      const item = event.target && event.target.closest("[data-app-id][draggable='true']");
      if (!draggedId || !item || item.classList.contains("picker-item-special")) return;
      event.preventDefault();
      item.classList.add("is-drag-over");
    });

    container.addEventListener("dragleave", (event) => {
      const item = event.target && event.target.closest("[data-app-id][draggable='true']");
      if (item) item.classList.remove("is-drag-over");
    });

    container.addEventListener("drop", async (event) => {
      const item = event.target && event.target.closest("[data-app-id][draggable='true']");
      if (!draggedId || !item || item.classList.contains("picker-item-special")) return;
      event.preventDefault();
      const targetId = String(item.getAttribute("data-app-id") || item.getAttribute("value") || "");
      container.querySelectorAll(".is-drag-over").forEach((node) => node.classList.remove("is-drag-over"));
      await reorderAppById(draggedId, targetId);
      draggedId = "";
    });

    container.addEventListener("dragend", () => {
      draggedId = "";
      container.querySelectorAll(".is-dragging, .is-drag-over").forEach((node) => {
        node.classList.remove("is-dragging", "is-drag-over");
      });
    });
  }

  function setCurrentAppById(appId, options = {}) {
    return navigate(() => selectApp(appId, options));
  }

  async function selectApp(appId, options = {}) {
    const state = modules.state.state;
    if (String(appId || "") === modules.state.THIRD_PARTY_APP_ID) {
      return selectThirdParty(options);
    }
    const nextApp = state.apps.find((item) => String(item.id) === String(appId));
    if (!nextApp || modules.state.normalizeRunningHubRegion(nextApp.region) !== getCurrentRunningHubRegion()) return false;

    await saveCurrentAppFormValues();
    const previousWasThirdParty = modules.state.isThirdPartyApp(state.currentApp);
    const saved = await getSavedAppFormValues(nextApp);
    state.currentApp = nextApp;
    state.formValues = {
      ...modules.state.buildDefaultFormValues(nextApp),
      ...saved
    };
    await persistCurrentAppId(nextApp.id || "");
    if (!options.preserveWorkspaceMode && modules.quickEntries && typeof modules.quickEntries.setWorkspaceMode === "function") {
      await modules.quickEntries.setWorkspaceMode("app", { skipRender: true });
    } else if (!options.preserveWorkspaceMode) {
      state.workspaceMode = "app";
      await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.WORKSPACE_MODE, "app");
    }
    modules.workspace.renderWorkspace();
    renderSavedAppsList();
    renderAppPickerList();
    if (previousWasThirdParty) modules.state.state.thirdPartySettings = modules.state.normalizeThirdPartySettings(modules.state.state.thirdPartySettings);
    if (!options.quiet) modules.ui.logToWorkspace(`已选择应用：${modules.state.getAppDisplayName(nextApp)}`);
    return true;
  }

  async function clearCurrentAppSelection(options = {}) {
    const state = modules.state.state;
    state.currentApp = null;
    state.formValues = {};
    await persistCurrentAppId("");
    modules.workspace.renderWorkspace();
    renderSavedAppsList();
    renderAppPickerList();
    if (!options.quiet) modules.ui.logToWorkspace(pickText("当前应用已清空，请重新选择应用。", "Current app cleared. Select another app."), "warn");
  }

  function setCurrentThirdPartyApp(options = {}) {
    return navigate(() => selectThirdParty(options));
  }

  async function selectThirdParty(options = {}) {
    const state = modules.state.state;
    await saveCurrentAppFormValues();
    const nextApp = modules.state.getThirdPartyApp();
    const defaults = modules.state.buildDefaultFormValues(nextApp);
    const descriptor = modules.state.getThirdPartyProviderDescriptor();
    const config = descriptor.config;
    const rawLast = await modules.runtime.storageGetItem(modules.state.STORAGE_KEYS.THIRD_PARTY_LAST_SELECTION);
    const last = modules.runtime.readJsonText(rawLast, {});
    const matchingLast = last && typeof last === "object" &&
      String(last.provider || "grs") === descriptor.id &&
      (descriptor.id !== "gemini" || !last.model || config.imageModels.includes(last.model)) &&
      (descriptor.id !== "gemini" || String(last.channelId || "") === String(descriptor.channelId || ""))
      ? last
      : {};
    const saved = await getSavedAppFormValues(nextApp);
    state.currentApp = nextApp;
    state.formValues = {
      ...defaults,
      model: config.selectedModel || defaults.model || "",
      aspectRatio: config.aspectRatio || defaults.aspectRatio || "auto",
      resolution: config.resolution || defaults.resolution || "1K",
      ...matchingLast,
      ...saved
    };
    modules.workspace.updateThirdPartyDynamicOptions(state.formValues.model);
    await persistCurrentAppId(modules.state.THIRD_PARTY_APP_ID);
    if (!options.preserveWorkspaceMode && modules.quickEntries && typeof modules.quickEntries.setWorkspaceMode === "function") {
      await modules.quickEntries.setWorkspaceMode("app", { skipRender: true });
    } else if (!options.preserveWorkspaceMode) {
      state.workspaceMode = "app";
      await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.WORKSPACE_MODE, "app");
    }
    modules.workspace.renderWorkspace();
    renderSavedAppsList();
    renderAppPickerList();
    if (!options.quiet) {
      modules.ui.logToWorkspace(
        String(descriptor.config.apiKey || "").trim()
          ? `已选择第三方 API：${descriptor.label} 生图入口`
          : `已选择第三方 API，但 ${descriptor.label} 尚未配置 API Key。请到设置页的第三方支持中完成配置。`,
        String(descriptor.config.apiKey || "").trim() ? "info" : "warn"
      );
    }
    return true;
  }

  async function hydrateCurrentApp(options = {}) {
    const state = modules.state.state;
    const currentId = state.currentApp && state.currentApp.id;
    if (currentId && (await setCurrentAppById(currentId, { quiet: true, preserveWorkspaceMode: true }))) return;

    const persistedId = await modules.runtime.storageGetItem(modules.state.STORAGE_KEYS.CURRENT_APP_ID);
    if (persistedId === modules.state.THIRD_PARTY_APP_ID && (await setCurrentThirdPartyApp({ quiet: true, preserveWorkspaceMode: true }))) return;
    if (persistedId && (await setCurrentAppById(persistedId, { quiet: true, preserveWorkspaceMode: true }))) return;

    state.currentApp = null;
    state.formValues = {};
    const firstRegionApp = getRegionApps()[0] || null;
    if (firstRegionApp && !options.preserveEmpty) return setCurrentAppById(firstRegionApp.id, { quiet: true, preserveWorkspaceMode: true });

    modules.workspace.renderWorkspace();
    if (!options.quiet) modules.ui.logToWorkspace(pickText("当前还没有可用的已保存应用。", "No saved apps available."), "warn");
  }

  async function refreshWorkspaceApps(options = {}) {
    modules.state.state.apps = await loadAppsFromStorage();
    modules.state.state.appsLoaded = true;
    await hydrateCurrentApp({ quiet: true, preserveEmpty: options.preserveEmpty });
    renderSavedAppsList();
    renderAppPickerList();
    if (!options.quiet) modules.ui.logToWorkspace(`应用列表已刷新，当前区域共 ${getRegionApps().length} 个应用。`);
  }

  async function refreshCurrentWorkspaceApp(options = {}) {
    const state = modules.state.state;
    if (state.workspaceMode === "comfyui" && modules.comfyui) {
      await modules.comfyui.connectServer({ forceRefresh: true, autoFetchWorkflows: true, quiet: Boolean(options.quiet) });
      return true;
    }
    const currentApp = state.currentApp;
    if (!currentApp) {
      await refreshWorkspaceApps(options);
      return false;
    }

    const alternateApp = getRegionApps().find((item) => String(item.id || "") !== String(currentApp.id || ""));

    if (alternateApp) {
      await setCurrentAppById(alternateApp.id, { quiet: true });
    } else {
      state.currentApp = null;
      state.formValues = {};
      modules.workspace.renderWorkspace();
    }

    await new Promise((resolve) => window.setTimeout(resolve, 0));
    await setCurrentAppById(currentApp.id, { quiet: true });

    if (!options.quiet) {
      modules.ui.logToWorkspace(`已刷新当前应用：${modules.state.getAppDisplayName(currentApp)}，表单参数已重置。`, "info");
    }
    return true;
  }

  function fillPickerEditor(app) {
    const runtime = modules.runtime;
    const safeApp = app && typeof app === "object" ? app : null;
    modules.state.state.appPickerEditingAppId = safeApp ? String(safeApp.id) : null;

    if (runtime.getById("appPickerEditorNameInput")) runtime.getById("appPickerEditorNameInput").value = safeApp ? safeApp.name || "" : "";
    if (runtime.getById("appPickerEditorAppIdInput")) runtime.getById("appPickerEditorAppIdInput").value = safeApp ? safeApp.appId || "" : "";
    if (runtime.getById("appPickerEditorDescriptionInput")) runtime.getById("appPickerEditorDescriptionInput").value = safeApp ? safeApp.description || "" : "";
    if (runtime.getById("appPickerEditorPreviewImageInput")) runtime.getById("appPickerEditorPreviewImageInput").value = safeApp ? getAppPreviewImage(safeApp) : "";
    if (runtime.getById("appPickerEditorInputsInput")) runtime.getById("appPickerEditorInputsInput").value = safeApp ? JSON.stringify(safeApp.inputs || [], null, 2) : "[]";

    renderPickerAppInputsSummary(runtime.getById("appPickerEditorInputsInput")?.value || "[]");
    setPickerEditorStatus(safeApp ? `正在编辑应用：${modules.state.getAppDisplayName(safeApp)}` : pickText("输入应用 ID 或链接后解析，确认名称后保存。", "Parse an app ID or link, confirm its name, then save."), "info");
    modules.state.state.appPickerEditorSnapshot = getPickerEditorDraft();
  }

  function openPickerEditor(appId = null, options = {}) {
    const open = () => {
      const app = appId ? modules.state.state.apps.find((item) => String(item.id) === String(appId)) : null;
      fillPickerEditor(app || null);
      showAppPickerView("editor");
      modules.runtime.getById("appPickerEditorAppIdInput")?.focus();
    };
    if (!options.force && modules.state.state.appPickerView === "editor" && isPickerEditorDirty()) {
      return requestDiscardPickerEditorChanges(open);
    }
    open();
    return true;
  }

  function closePickerEditor(options = {}) {
    const close = () => {
      modules.state.state.appPickerEditingAppId = null;
      modules.state.state.appPickerEditorSnapshot = "";
      showAppPickerView("picker");
      renderAppPickerList();
    };
    if (!options.force && isPickerEditorDirty()) return requestDiscardPickerEditorChanges(close);
    close();
    return true;
  }

  function readPickerEditorForm() {
    const runtime = modules.runtime;
    const appId = normalizeAppId(runtime.getById("appPickerEditorAppIdInput")?.value || "");
    const name = String(runtime.getById("appPickerEditorNameInput")?.value || "").trim();
    if (!appId) throw new Error(pickText("请先填写应用 ID", "Enter an app ID first."));
    if (!name) throw new Error(pickText("请先填写应用名称", "Enter an app name first."));

    return {
      id: modules.state.state.appPickerEditingAppId || runtime.createId("app"),
      appId,
      region: modules.state.state.appPickerEditingAppId
        ? modules.state.state.apps.find((item) => String(item.id) === String(modules.state.state.appPickerEditingAppId))?.region
        : getCurrentRunningHubRegion(),
      name,
      description: String(runtime.getById("appPickerEditorDescriptionInput")?.value || "").trim(),
      previewImage: String(runtime.getById("appPickerEditorPreviewImageInput")?.value || "").trim(),
      inputs: parseAppInputsText(runtime.getById("appPickerEditorInputsInput")?.value || "[]")
    };
  }

  async function saveAppRecord(formValue, options = {}) {
    const apps = modules.state.state.apps;
    const existingIndex = apps.findIndex((item) => String(item.id) === String(formValue.id));
    const formRegion = modules.state.normalizeRunningHubRegion(formValue.region);
    const duplicateIndex = apps.findIndex(
      (item) =>
        String(item.appId) === String(formValue.appId) &&
        modules.state.normalizeRunningHubRegion(item.region) === formRegion &&
        String(item.id) !== String(formValue.id)
    );
    const now = Date.now();

    const nextApp = modules.state.normalizeAppRecord({
      ...formValue,
      id: duplicateIndex >= 0 ? apps[duplicateIndex].id : formValue.id,
      createdAt: existingIndex >= 0 ? apps[existingIndex].createdAt : duplicateIndex >= 0 ? apps[duplicateIndex].createdAt : now,
      updatedAt: now
    });

    const nextApps = [...apps];
    if (existingIndex >= 0) nextApps[existingIndex] = nextApp;
    else if (duplicateIndex >= 0) nextApps[duplicateIndex] = nextApp;
    else nextApps.unshift(nextApp);

    await saveAppsToStorage(nextApps);
    if (options.select !== false) await setCurrentAppById(nextApp.id, { quiet: true });
    return { nextApp, created: existingIndex < 0 && duplicateIndex < 0 };
  }

  function bindAppPicker() {
    const runtime = modules.runtime;
    const state = modules.state.state;
    const openButton = runtime.getById("btnOpenAppPicker");
    const refreshButton = runtime.getById("btnRefreshWorkspaceApps");
    const closeButton = runtime.getById("appPickerModalClose");
    const searchInput = runtime.getById("appPickerSearchInput");
    const listEl = runtime.getById("appPickerList");
    const editorCancelButton = runtime.getById("btnCancelPickerAppEditor");
    const editorSaveButton = runtime.getById("btnSavePickerAppEditor");
    const editorParseButton = runtime.getById("btnParsePickerApp");
    const confirmCancelButton = runtime.getById("btnCancelAppPickerConfirm");
    const confirmButton = runtime.getById("btnConfirmAppPickerAction");
    bindAppPreviewImageFallbacks();
    bindAppDragSorting(listEl);
    bindAppDragSorting(runtime.getById("savedAppsList"));

    const closePickerModal = () => {
      if (state.appPickerView === "editor" && isPickerEditorDirty()) {
        requestDiscardPickerEditorChanges(() => {
          showAppPickerView("picker");
          modules.workspace.setModalOpen("appPickerModal", false);
        });
        return;
      }
      showAppPickerView("picker");
      modules.workspace.setModalOpen("appPickerModal", false);
    };

    if (openButton) {
      openButton.addEventListener("click", () => {
        state.appPickerKeyword = "";
        if (searchInput) searchInput.value = "";
        const modalCard = document.querySelector("#appPickerModal .app-picker-modal-card");
        if (modalCard) modalCard.style.height = "";
        renderAppPickerList();
        showAppPickerView("picker");
        modules.workspace.setModalOpen("appPickerModal", true);
        void hydrateMissingAppPreviews({ quiet: true });
      });
    }

    if (refreshButton) {
      refreshButton.addEventListener("click", async () => {
        await refreshCurrentWorkspaceApp({ quiet: true });
        modules.ui.logToWorkspace("工作台应用已刷新，当前应用表单已回到默认参数。", "info");
        modules.settings.renderSettingsDiagnostics("工作台应用已刷新，当前应用表单已回到默认参数。", {
          runtime: state.hostRuntime,
          hasApiKey: Boolean(state.settings.apiKey)
        });
      });
    }

    if (closeButton) closeButton.addEventListener("click", closePickerModal);

    document.addEventListener("click", async (event) => {
      if (event.target && event.target.closest("#appPickerBackdrop")) {
        closePickerModal();
        return;
      }

      const actionTarget = event.target && event.target.closest("[data-action]");
      if (actionTarget && listEl && listEl.contains(actionTarget)) {
        const action = actionTarget.getAttribute("data-action");
        const actionAppId = actionTarget.getAttribute("data-app-id") || actionTarget.getAttribute("value");
        if (action === "edit-picker-app" && actionAppId) {
          openPickerEditor(actionAppId);
          return;
        }
        if (action === "delete-picker-app" && actionAppId) {
          const target = state.apps.find((app) => String(app.id) === String(actionAppId));
          if (!target) return;
          openPickerConfirm({
            title: "删除应用",
            message: `确定删除“${modules.state.getAppDisplayName(target)}”吗？这个操作不会删除资料包，也不会自动切换到其他应用。`,
            confirmText: "删除",
            onConfirm: async () => {
              await deleteAppById(actionAppId);
              modules.runtime.setSummaryStatus(modules.runtime.getById("appPickerStats"), "应用已删除。", "warn");
              showAppPickerView("picker");
            }
          });
          return;
        }
      }

      const item = event.target && event.target.closest(".picker-item");
      if (!item || !listEl || !listEl.contains(item)) return;

      if (item.getAttribute("data-action") === "select-quick-mode") {
        await modules.quickEntries.setWorkspaceMode("quick");
        renderAppPickerList();
        closePickerModal();
        modules.ui.logToWorkspace("已切换到快捷入口模式。", "info");
        return;
      }

      if (item.getAttribute("data-action") === "select-comfyui-mode") {
        await modules.quickEntries.setWorkspaceMode("comfyui");
        renderAppPickerList();
        closePickerModal();
        modules.ui.logToWorkspace(pickText("已切换到 ComfyUI 桥接模式。", "Switched to ComfyUI Bridge mode."), "info");
        if (modules.comfyui && typeof modules.comfyui.ensureInitialHydration === "function") {
          void modules.comfyui.ensureInitialHydration();
        }
        return;
      }

      if (item.getAttribute("data-action") === "select-third-party-app") {
        if (await setCurrentThirdPartyApp()) {
          renderAppPickerList();
          closePickerModal();
        }
        return;
      }

      const appId = item.getAttribute("value") || item.getAttribute("data-app-id");
      if (!appId) return;
      if (await setCurrentAppById(appId)) {
        renderAppPickerList();
        closePickerModal();
      }
    });

    if (searchInput) {
      searchInput.addEventListener("input", () => {
        state.appPickerKeyword = searchInput.value || "";
        renderAppPickerList();
      });
    }

    const modeTabs = runtime.getById("appPickerModeTabs");
    if (modeTabs) {
      modeTabs.addEventListener("click", (event) => {
        const tabBtn = event.target && event.target.closest("[data-picker-tab]");
        if (!tabBtn) return;
        const targetTab = tabBtn.getAttribute("data-picker-tab");
        if (!targetTab || targetTab === state.appPickerView) return;
        const switchTo = () => {
          if (targetTab === "editor") {
            openPickerEditor(null, { force: true });
          } else {
            showAppPickerView(targetTab);
            if (targetTab === "picker") renderAppPickerList();
          }
        };
        if (state.appPickerView === "editor" && isPickerEditorDirty()) {
          requestDiscardPickerEditorChanges(switchTo);
          return;
        }
        switchTo();
      });
    }
    if (listEl) {
      listEl.addEventListener("click", (event) => {
        const openDiscoverBtn = event.target && event.target.closest("[data-action='open-discover-apps']");
        if (!openDiscoverBtn) return;
        showAppPickerView("discover");
      });
    }
    if (editorCancelButton) editorCancelButton.addEventListener("click", () => closePickerEditor());
    if (editorParseButton) {
      editorParseButton.addEventListener("click", async () => {
        editorParseButton.disabled = true;
        try {
          const parsed = await parsePickerAppReference();
          setPickerEditorStatus(`解析成功：${parsed.name || parsed.appId || "未命名应用"}，请确认后保存。`, "success");
        } catch (error) {
          setPickerEditorStatus(error.message, "error");
        } finally {
          editorParseButton.disabled = false;
        }
      });
    }
    if (editorSaveButton) {
      editorSaveButton.addEventListener("click", async () => {
        editorSaveButton.disabled = true;
        try {
          const formValue = readPickerEditorForm();
          const result = await saveAppRecord(formValue, { select: true });
          modules.state.state.appPickerEditorSnapshot = getPickerEditorDraft();
          modules.ui.logToWorkspace(`应用已保存并切换：${result.nextApp.name}`, "success");
          closePickerEditor({ force: true });
        } catch (error) {
          setPickerEditorStatus(`保存失败：${error.message}`, "error");
        } finally {
          editorSaveButton.disabled = false;
        }
      });
    }

    ["appPickerEditorAppIdInput", "appPickerEditorNameInput", "appPickerEditorDescriptionInput", "appPickerEditorPreviewImageInput", "appPickerEditorInputsInput"].forEach((id) => {
      const element = runtime.getById(id);
      if (!element) return;
      element.addEventListener("input", () => {
        if (id === "appPickerEditorInputsInput") renderPickerAppInputsSummary(element.value || "[]");
        setPickerEditorStatus(state.appPickerEditingAppId ? "已修改当前应用，记得保存。" : "填写应用信息后保存。", "pending");
      });
    });

    if (confirmCancelButton) {
      confirmCancelButton.addEventListener("click", () => {
        const confirm = state.appPickerConfirm;
        state.appPickerConfirm = null;
        if (confirm && typeof confirm.onCancel === "function") confirm.onCancel();
        showAppPickerView(confirm && confirm.returnView ? confirm.returnView : "picker");
      });
    }
    if (confirmButton) {
      confirmButton.addEventListener("click", async () => {
        const confirm = state.appPickerConfirm;
        state.appPickerConfirm = null;
        if (confirm && typeof confirm.onConfirm === "function") await confirm.onConfirm();
        if (state.appPickerView === "confirm") showAppPickerView("picker");
      });
    }
  }

  function bindAppPreviewImageFallbacks() {
    if (document.body.dataset.appPreviewFallbackBound === "true") return;
    document.body.dataset.appPreviewFallbackBound = "true";
    document.addEventListener(
      "error",
      (event) => {
        const image = event.target;
        if (!image || image.tagName !== "IMG" || !image.hasAttribute("data-app-preview-image")) return;
        const thumb = image.closest(".app-card-thumb");
        if (thumb) thumb.classList.add("is-empty");
      },
      true
    );
  }

  function fillAppEditor(app) {
    const runtime = modules.runtime;
    const safeApp = app && typeof app === "object" ? app : null;
    modules.state.state.editingAppId = safeApp ? String(safeApp.id) : null;

    if (runtime.getById("appEditorNameInput")) runtime.getById("appEditorNameInput").value = safeApp ? safeApp.name || "" : "";
    if (runtime.getById("appEditorAppIdInput")) runtime.getById("appEditorAppIdInput").value = safeApp ? safeApp.appId || "" : "";
    if (runtime.getById("appEditorDescriptionInput")) runtime.getById("appEditorDescriptionInput").value = safeApp ? safeApp.description || "" : "";
    if (runtime.getById("appEditorPreviewImageInput")) runtime.getById("appEditorPreviewImageInput").value = safeApp ? getAppPreviewImage(safeApp) : "";
    if (runtime.getById("appEditorInputsInput")) runtime.getById("appEditorInputsInput").value = safeApp ? JSON.stringify(safeApp.inputs || [], null, 2) : "[]";

    renderAppInputsSummary(runtime.getById("appEditorInputsInput")?.value || "[]");

    const deleteButton = runtime.getById("btnDeleteEditingApp");
    if (deleteButton) deleteButton.hidden = !safeApp;

    modules.runtime.setSummaryStatus(runtime.getById("appEditorStatus"), safeApp ? `正在编辑应用：${modules.state.getAppDisplayName(safeApp)}` : "输入应用 ID 或链接后解析，确认名称后保存。", "info");
    markAppEditorPristine();
    renderSavedAppsList();
  }

  function openAppEditor(appId = null, options = {}) {
    if (!options.force && !confirmDiscardAppEditorChanges()) return false;
    const app = appId ? modules.state.state.apps.find((item) => String(item.id) === String(appId)) : null;
    fillAppEditor(app || null);
    modules.runtime.getById("appEditorAppIdInput")?.focus();
    modules.runtime.getById("appEditorAppIdInput")?.scrollIntoView({ block: "center", behavior: "smooth" });
    return true;
  }

  function closeAppEditor(options = {}) {
    if (!options.force && !confirmDiscardAppEditorChanges()) return false;
    modules.state.state.editingAppId = null;
    modules.state.state.appEditorSnapshot = "";
    fillAppEditor(null);
    return true;
  }

  async function parseAppReference() {
    const runtime = modules.runtime;
    const inputEl = runtime.getById("appEditorAppIdInput");
    const nameEl = runtime.getById("appEditorNameInput");
    const descriptionEl = runtime.getById("appEditorDescriptionInput");
    const previewImageEl = runtime.getById("appEditorPreviewImageInput");
    const inputsEl = runtime.getById("appEditorInputsInput");
    const normalizedAppId = normalizeAppId(inputEl?.value || "");
    if (!normalizedAppId) throw new Error("请先输入有效的应用 ID 或 URL");

    if (inputEl) inputEl.value = normalizedAppId;

    const preferredName = getPreferredParsedAppName(nameEl?.value);
    const apiKey = String(modules.state.state.settings.apiKey || "").trim();
    const statusEl = runtime.getById("appEditorStatus");
    runtime.setSummaryStatus(statusEl, `正在解析应用 ${normalizedAppId}...`, "info");

    if (!modules.runtime.isPluginRuntime()) {
      runtime.setSummaryStatus(statusEl, `当前是浏览器预览模式，已提取应用 ID：${normalizedAppId}。完整解析请在 UXP 插件内测试。`, "warn");
      return { ok: true, appId: normalizedAppId, name: preferredName || "", description: "", inputs: [] };
    }

    const result = await modules.runtime.callHost(
      "runninghub.parseApp",
      [{ appId: normalizedAppId, apiKey, preferredName, region: getCurrentRunningHubRegion() }],
      { timeoutMs: 45000 }
    );

    if (nameEl) nameEl.value = result && result.name ? result.name : preferredName;
    if (descriptionEl) descriptionEl.value = result && result.description ? result.description : "";
    if (previewImageEl) previewImageEl.value = result ? getAppPreviewImage(result) : "";
    if (inputsEl) inputsEl.value = JSON.stringify((result && result.inputs) || [], null, 2);
    renderAppInputsSummary(inputsEl?.value || "[]");

    const parsedSummary = summarizeParsedApp(result);
    runtime.setSummaryStatus(statusEl, `解析成功：${parsedSummary.name}。${parsedSummary.summary} 请确认名称和输入结构后保存。`, "success");
    modules.ui.logToWorkspace(`应用解析成功：${parsedSummary.name}。${parsedSummary.summary}`, "success");
    return result;
  }

  async function parsePickerAppReference() {
    const runtime = modules.runtime;
    const inputEl = runtime.getById("appPickerEditorAppIdInput");
    const nameEl = runtime.getById("appPickerEditorNameInput");
    const descriptionEl = runtime.getById("appPickerEditorDescriptionInput");
    const previewImageEl = runtime.getById("appPickerEditorPreviewImageInput");
    const inputsEl = runtime.getById("appPickerEditorInputsInput");
    const normalizedAppId = normalizeAppId(inputEl?.value || "");
    if (!normalizedAppId) throw new Error("请先输入有效的应用 ID 或 URL");

    if (inputEl) inputEl.value = normalizedAppId;

    const preferredName = getPreferredParsedAppName(nameEl?.value);
    const apiKey = String(modules.state.state.settings.apiKey || "").trim();
    setPickerEditorStatus(`正在解析应用 ${normalizedAppId}...`, "info");

    if (!modules.runtime.isPluginRuntime()) {
      setPickerEditorStatus(`当前是浏览器预览模式，已提取应用 ID：${normalizedAppId}。完整解析请在 UXP 插件内测试。`, "warn");
      return { ok: true, appId: normalizedAppId, name: preferredName || "", description: "", inputs: [] };
    }

    const result = await modules.runtime.callHost(
      "runninghub.parseApp",
      [{ appId: normalizedAppId, apiKey, preferredName, region: getCurrentRunningHubRegion() }],
      { timeoutMs: 45000 }
    );

    if (nameEl) nameEl.value = result && result.name ? result.name : preferredName;
    if (descriptionEl) descriptionEl.value = result && result.description ? result.description : "";
    if (previewImageEl) previewImageEl.value = result ? getAppPreviewImage(result) : "";
    if (inputsEl) inputsEl.value = JSON.stringify((result && result.inputs) || [], null, 2);
    renderPickerAppInputsSummary(inputsEl?.value || "[]");

    modules.ui.logToWorkspace(`应用解析成功：${result && (result.name || result.appId) ? result.name || result.appId : normalizedAppId}`, "success");
    return result;
  }

  function readAppEditorForm() {
    const runtime = modules.runtime;
    const appId = normalizeAppId(runtime.getById("appEditorAppIdInput")?.value || "");
    const name = String(runtime.getById("appEditorNameInput")?.value || "").trim();
    if (!appId) throw new Error("请先填写应用 ID");
    if (!name) throw new Error("请先填写应用名称");

    return {
      id: modules.state.state.editingAppId || runtime.createId("app"),
      appId,
      region: modules.state.state.editingAppId
        ? modules.state.state.apps.find((item) => String(item.id) === String(modules.state.state.editingAppId))?.region
        : getCurrentRunningHubRegion(),
      name,
      description: String(runtime.getById("appEditorDescriptionInput")?.value || "").trim(),
      previewImage: String(runtime.getById("appEditorPreviewImageInput")?.value || "").trim(),
      inputs: parseAppInputsText(runtime.getById("appEditorInputsInput")?.value || "[]")
    };
  }

  async function saveEditedApp() {
    const formValue = readAppEditorForm();
    const { nextApp } = await saveAppRecord(formValue, { select: true });
    modules.runtime.setSummaryStatus(modules.runtime.getById("appEditorStatus"), `应用已保存：${nextApp.name}`, "success");
    modules.ui.logToWorkspace(`应用已保存：${nextApp.name}`, "success");
    fillAppEditor(null);
  }

  async function deleteAppById(appId) {
    const target = modules.state.state.apps.find((item) => String(item.id) === String(appId));
    if (!target) return;

    const wasCurrent = modules.state.state.currentApp && String(modules.state.state.currentApp.id) === String(appId);
    const nextApps = modules.state.state.apps.filter((item) => String(item.id) !== String(appId));
    await saveAppsToStorage(nextApps, { preserveEmpty: wasCurrent });

    if (String(modules.state.state.editingAppId || "") === String(appId)) {
      modules.state.state.editingAppId = null;
      modules.state.state.appEditorSnapshot = "";
      fillAppEditor(null);
    }

    if (wasCurrent) {
      await clearCurrentAppSelection({ quiet: true });
      modules.ui.logToWorkspace("已删除当前应用，当前选择已清空，请重新选择应用。", "warn");
    }

    modules.ui.logToWorkspace(`应用已删除：${target.name}`, "warn");
  }

  async function importAppsFromTextarea() {
    const input = modules.runtime.getById("appTransferInput");
    if (!input) return;
    const marker = String(input.value || "").trim();
    if (!marker) throw new Error("请先粘贴应用列表 JSON");

    let parsed = JSON.parse(marker);
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.apps)) parsed = parsed.apps;
    const importedApps = modules.state.normalizeAppList(parsed);
    if (importedApps.length === 0) throw new Error("没有解析到可导入的应用记录");

    const nextApps = modules.state.state.apps.slice();
    const existingIds = new Set(nextApps.map((item) => String(item.id || "")));
    const nameIndexMap = new Map();
    nextApps.forEach((app, index) => {
      const key = `${modules.state.normalizeRunningHubRegion(app && app.region)}:${String((app && (app.name || app.title)) || "").trim().toLowerCase()}`;
      if (key && !nameIndexMap.has(key)) nameIndexMap.set(key, index);
    });

    importedApps.forEach((app) => {
      const key = `${modules.state.normalizeRunningHubRegion(app && app.region)}:${String((app && (app.name || app.title)) || "").trim().toLowerCase()}`;
      const previousIndex = key ? nameIndexMap.get(key) : -1;
      const previous = previousIndex >= 0 ? nextApps[previousIndex] : null;
      const nextId = previous ? previous.id : app.id && !existingIds.has(String(app.id)) ? app.id : modules.runtime.createId("app");
      const nextApp = modules.state.normalizeAppRecord({
        ...app,
        id: nextId,
        createdAt: previous ? previous.createdAt : app.createdAt || Date.now(),
        updatedAt: Date.now()
      });
      if (previous) {
        nextApps[previousIndex] = nextApp;
        return;
      }
      existingIds.add(String(nextId));
      if (key) nameIndexMap.set(key, nextApps.length);
      nextApps.push(nextApp);
    });

    await saveAppsToStorage(nextApps);
    input.dataset.userEdited = "";
    input.value = JSON.stringify(nextApps, null, 2);
  }

  function exportAppsToTextarea() {
    const input = modules.runtime.getById("appTransferInput");
    if (!input) return;
    input.dataset.userEdited = "";
    input.value = JSON.stringify(modules.state.state.apps, null, 2);
  }

  modules.apps = {
    loadAppsFromStorage,
    saveAppsToStorage,
    renderAppInputsSummary,
    bindAppPicker,
    renderSavedAppsList,
    renderAppPickerList,
    setCurrentAppById,
    setCurrentThirdPartyApp,
    saveCurrentAppFormValues,
    hydrateCurrentApp,
    refreshWorkspaceApps,
    openAppEditor,
    closeAppEditor,
    fillAppEditor,
    parseAppReference,
    saveEditedApp,
    deleteAppById,
    reorderAppById,
    importAppsFromTextarea,
    exportAppsToTextarea,
    refreshCurrentWorkspaceApp,
    isAppEditorDirty,
    isPickerEditorDirty,
    confirmDiscardAppEditorChanges,
    markAppEditorPristine,
    openPickerEditor,
    closePickerEditor,
    parsePickerAppReference,
    clearCurrentAppSelection,
    getAppPreviewImage,
    renderPickerAppInputsSummary,
    openPickerConfirm,
    hydrateMissingAppPreviews,
    saveAppRecord,
    showAppPickerView,
    normalizeAppId
  };
})(window);
