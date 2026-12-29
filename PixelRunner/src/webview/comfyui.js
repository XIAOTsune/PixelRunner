import { buildComfyLocalImage } from "./local-image.js";
import { html, trustedHtml } from "../shared/html.js";
import {
  DEFAULT_COMFYUI_URL,
  SEED_CONTROL_VALUES,
  SELECTION_EXPANSION_PRESETS,
  classifyComfyNodePriority,
  detectWorkflowHasImageInputs,
  extractPngComfyWorkflow,
  extractWorkflowMetadata,
  getFriendlyComfyNodeTitle,
  getSelectionExpansionPreset,
  groupWorkflowsByCategory,
  isComfyCoreExpandedNode,
  isComfyPromptWidget,
  isPsctV2Workflow,
  localizeComfyParamName,
  normalizeComfyServerList,
  normalizeComfyServerProfile,
  normalizeComfyServerUrl,
  parseWorkflowWidgets
} from "../shared/comfyui-workflow.js";
import { encodeLocalImageAsJpeg } from "./local-image.js";
import { formatImageAssetMeta } from "./image-asset-meta.js";
import { pickLocaleText } from "../shared/i18n.js";

(function initComfyUiModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const EMPTY_IMAGE_PLACEHOLDER = {
    dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAACISURBVHhe7dChAQAwDITAjP6bt54VQJxBctue2THYNIDBpgEMNg1gsGkAg00DGGwawGDTAAabBjDYNIDBpgEMNg1gsGkAg00DGGwawGDTAAabBjDYNIDBpgEMNg1gsGkAg00DGGwawGDTAAabBjDYNIDBpgEMNg1gsGkAg00DGGwawGDTAAabD4jT8konzddhAAAAAElFTkSuQmCC",
    mimeType: "image/png",
    width: 64,
    height: 64
  };
  const MAX_LOCAL_WORKFLOWS = 12;
  const MAX_WORKFLOW_PREFS = 40;
  const MAX_LOCAL_WORKFLOW_STORAGE_BYTES = 1800000;
  const MAX_FAVORITE_REF_IMAGES = 12;
  const MAX_FAVORITE_REF_STORAGE_BYTES = 1600000;
  const EVENT_POLL_INTERVAL_MS = 3000;

  let persistPrefsTimer = 0;
  let actionsBound = false;
  let autoConnectAttempted = false;
  let draggingNodeId = "";
  let eventPollTimer = 0;
  let eventPollInFlight = false;

  function getComfyState() {
    return modules.state.state.comfyui;
  }

  function esc(value) {
    return modules.runtime.escapeHtml(value);
  }

  function pickText(zh, en, params) {
    return pickLocaleText(zh, en, params);
  }

  function isComfyModeActive() {
    return modules.state.state.workspaceMode === "comfyui";
  }

  function getServerHostLabel(url) {
    return String(url || DEFAULT_COMFYUI_URL)
      .replace(/^https?:\/\//i, "")
      .replace(/\/+$/, "");
  }

  function getActiveServerProfile() {
    const comfy = getComfyState();
    const normalized = normalizeComfyServerUrl(comfy.url);
    const servers = normalizeComfyServerList(comfy.servers, normalized);
    comfy.servers = servers;
    return servers.find((s) => s.url.toLowerCase() === normalized.toLowerCase()) || servers[0];
  }

  function upsertServerProfile(profile) {
    const comfy = getComfyState();
    const next = normalizeComfyServerProfile(profile, (comfy.servers || []).length);
    const list = normalizeComfyServerList(comfy.servers, comfy.url);
    const idx = list.findIndex((s) => s.url.toLowerCase() === next.url.toLowerCase());
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...next, id: list[idx].id };
    } else {
      list.unshift(next);
    }
    comfy.servers = list.slice(0, 12);
    comfy.url = next.url;
    updateRecentUrls(next.url);
    return next;
  }

  function updateRecentUrls(url) {
    const comfy = getComfyState();
    const normalized = normalizeComfyServerUrl(url);
    const list = [normalized, ...(Array.isArray(comfy.recentUrls) ? comfy.recentUrls : [])]
      .map((item) => normalizeComfyServerUrl(item))
      .filter((item, idx, arr) => item && arr.indexOf(item) === idx)
      .slice(0, 8);
    comfy.recentUrls = list;
  }

  function formatDurationShort(ms) {
    const sec = Math.max(0, Number(ms) || 0) / 1000;
    if (sec < 60) return `${sec.toFixed(1)}s`;
    const m = Math.floor(sec / 60);
    const s = Math.round(sec % 60);
    return `${m}m${s}s`;
  }

  async function persistConfig() {
    const comfy = getComfyState();
    const payload = {
      url: normalizeComfyServerUrl(comfy.url),
      servers: normalizeComfyServerList(comfy.servers, comfy.url),
      recentUrls: Array.isArray(comfy.recentUrls) ? comfy.recentUrls.slice(0, 8) : [DEFAULT_COMFYUI_URL],
      lastWorkflowKey: String(comfy.lastWorkflowKey || comfy.currentWorkflowKey || ""),
      selectedCategory: String(comfy.selectedCategory || "__all__"),
      selectionExpansion: String(comfy.selectionExpansion || "none"),
      autoCaptureSelection: comfy.autoCaptureSelection !== false,
      autoReturnToPhotoshop: comfy.autoReturnToPhotoshop !== false,
      includeTempOutputs: comfy.includeTempOutputs === true,
      showAllNodes: comfy.showAllNodes === true
    };
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.COMFYUI_CONFIG, JSON.stringify(payload));
  }

  function trimObjectEntries(obj, limit) {
    const source = obj && typeof obj === "object" ? obj : {};
    const keys = Object.keys(source);
    if (keys.length <= limit) return source;
    const out = {};
    keys.slice(keys.length - limit).forEach((k) => {
      out[k] = source[k];
    });
    return out;
  }

  async function persistWorkflowPrefs() {
    const comfy = getComfyState();
    const payload = {
      keyNodeOrder: trimObjectEntries(comfy.keyNodeOrder, MAX_WORKFLOW_PREFS),
      collapsedByWorkflow: trimObjectEntries(comfy.collapsedByWorkflow, MAX_WORKFLOW_PREFS),
      savedValuesByWorkflow: trimObjectEntries(comfy.savedValuesByWorkflow, MAX_WORKFLOW_PREFS),
      ignoredNodesByWorkflow: trimObjectEntries(comfy.ignoredNodesByWorkflow, MAX_WORKFLOW_PREFS)
    };
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.COMFYUI_WORKFLOW_PREFS, JSON.stringify(payload));
  }

  function schedulePersistWorkflowPrefs() {
    if (persistPrefsTimer) window.clearTimeout(persistPrefsTimer);
    persistPrefsTimer = window.setTimeout(() => {
      persistPrefsTimer = 0;
      void persistWorkflowPrefs();
    }, 350);
  }

  async function persistPresets() {
    const comfy = getComfyState();
    const trimmed = trimObjectEntries(comfy.presetsByWorkflow, MAX_WORKFLOW_PREFS);
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.COMFYUI_PRESETS, JSON.stringify(trimmed));
  }

  async function persistFavoriteRefImages() {
    const comfy = getComfyState();
    const list = (Array.isArray(comfy.favoriteRefImages) ? comfy.favoriteRefImages : []).slice(0, MAX_FAVORITE_REF_IMAGES);
    while (list.length > 0) {
      const text = JSON.stringify(list);
      if (text.length <= MAX_FAVORITE_REF_STORAGE_BYTES) {
        await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.COMFYUI_REF_FAVORITES, text);
        return;
      }
      list.pop();
    }
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.COMFYUI_REF_FAVORITES, "[]");
  }

  async function persistLocalWorkflows() {
    const comfy = getComfyState();
    const list = (Array.isArray(comfy.localWorkflows) ? comfy.localWorkflows : []).slice(0, MAX_LOCAL_WORKFLOWS);
    while (list.length > 0) {
      const text = JSON.stringify(list);
      if (text.length <= MAX_LOCAL_WORKFLOW_STORAGE_BYTES) {
        await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.COMFYUI_LOCAL_WORKFLOWS, text);
        return;
      }
      list.pop();
    }
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.COMFYUI_LOCAL_WORKFLOWS, "[]");
  }

  async function initialize() {
    const comfy = getComfyState();
    const keys = modules.state.STORAGE_KEYS;
    try {
      const [rawConfig, rawPrefs, rawLocal, rawPresets, rawFavs] = await Promise.all([
        modules.runtime.storageGetItem(keys.COMFYUI_CONFIG),
        modules.runtime.storageGetItem(keys.COMFYUI_WORKFLOW_PREFS),
        modules.runtime.storageGetItem(keys.COMFYUI_LOCAL_WORKFLOWS),
        modules.runtime.storageGetItem(keys.COMFYUI_PRESETS),
        modules.runtime.storageGetItem(keys.COMFYUI_REF_FAVORITES)
      ]);
      const cfg = modules.runtime.readJsonText(rawConfig, null);
      if (cfg && typeof cfg === "object") {
        comfy.url = normalizeComfyServerUrl(cfg.url || DEFAULT_COMFYUI_URL);
        comfy.servers = normalizeComfyServerList(
          Array.isArray(cfg.servers) && cfg.servers.length ? cfg.servers : cfg.recentUrls,
          comfy.url
        );
        comfy.recentUrls = Array.isArray(cfg.recentUrls) && cfg.recentUrls.length
          ? cfg.recentUrls.map(normalizeComfyServerUrl)
          : comfy.servers.map((s) => s.url);
        comfy.lastWorkflowKey = String(cfg.lastWorkflowKey || "");
        comfy.selectedCategory = String(cfg.selectedCategory || "__all__");
        comfy.selectionExpansion = getSelectionExpansionPreset(cfg.selectionExpansion).id;
        comfy.autoCaptureSelection = cfg.autoCaptureSelection !== false;
        comfy.autoReturnToPhotoshop = cfg.autoReturnToPhotoshop !== false;
        comfy.includeTempOutputs = cfg.includeTempOutputs === true;
        comfy.showAllNodes = cfg.showAllNodes === true;
      }
      const prefs = modules.runtime.readJsonText(rawPrefs, null);
      if (prefs && typeof prefs === "object") {
        if (prefs.keyNodeOrder && typeof prefs.keyNodeOrder === "object") comfy.keyNodeOrder = prefs.keyNodeOrder;
        if (prefs.collapsedByWorkflow && typeof prefs.collapsedByWorkflow === "object") {
          comfy.collapsedByWorkflow = prefs.collapsedByWorkflow;
        }
        if (prefs.savedValuesByWorkflow && typeof prefs.savedValuesByWorkflow === "object") {
          comfy.savedValuesByWorkflow = prefs.savedValuesByWorkflow;
        }
        if (prefs.ignoredNodesByWorkflow && typeof prefs.ignoredNodesByWorkflow === "object") {
          comfy.ignoredNodesByWorkflow = prefs.ignoredNodesByWorkflow;
        }
      }
      const localList = modules.runtime.readJsonText(rawLocal, []);
      if (Array.isArray(localList)) {
        comfy.localWorkflows = localList
          .filter((item) => item && typeof item === "object" && item.key && item.workflow)
          .slice(0, MAX_LOCAL_WORKFLOWS);
      }
      const presets = modules.runtime.readJsonText(rawPresets, {});
      if (presets && typeof presets === "object") {
        comfy.presetsByWorkflow = presets;
      }
      const favs = modules.runtime.readJsonText(rawFavs, []);
      if (Array.isArray(favs)) {
        comfy.favoriteRefImages = favs
          .filter((item) => item && typeof item === "object" && item.id && item.dataUrl)
          .slice(0, MAX_FAVORITE_REF_IMAGES);
      }
    } catch (_) {}

    if (isComfyModeActive()) {
      void ensureInitialHydration();
    }
  }

  function refreshUI() {
    if (modules.apps && typeof modules.apps.renderAppPickerList === "function") {
      modules.apps.renderAppPickerList();
    }
    if (isComfyModeActive() && modules.workspace && typeof modules.workspace.renderWorkspace === "function") {
      modules.workspace.renderWorkspace();
    }
  }

  function startEventWatcherLoop() {
    if (eventPollTimer || !modules.runtime.isPluginRuntime()) return;
    eventPollTimer = window.setInterval(() => {
      void pollServerEvents();
    }, EVENT_POLL_INTERVAL_MS);
  }

  function stopEventWatcherLoop() {
    if (!eventPollTimer) return;
    window.clearInterval(eventPollTimer);
    eventPollTimer = 0;
  }

  async function pollServerEvents() {
    const comfy = getComfyState();
    if (!isComfyModeActive() || !comfy.connected || eventPollInFlight || !modules.runtime.isPluginRuntime()) return;
    eventPollInFlight = true;
    try {
      const res = await modules.runtime.callHost("comfyui.readEvents", [{ url: comfy.url }], { timeoutMs: 2500 });
      if (!res || !res.ok) return;
      if (res.queueRemaining != null && Number.isFinite(Number(res.queueRemaining)) && comfy.systemStats) {
        const nextPending = Math.max(0, Number(res.queueRemaining) - (comfy.systemStats.queueRunning || 0));
        if (comfy.systemStats.queuePending !== nextPending) {
          comfy.systemStats.queuePending = nextPending;
          patchStatsStrip();
        }
      }
      const events = Array.isArray(res.events) ? res.events : [];
      if (events.length === 0) return;

      let treeChanged = false;
      let orderEvent = null;
      for (const ev of events) {
        if (ev.type === "psct.tree_changed") treeChanged = true;
        if (ev.type === "psct.param_order") orderEvent = ev.data || null;
      }

      if (orderEvent && Array.isArray(orderEvent.nodeIds) && orderEvent.nodeIds.length > 0 && comfy.currentWorkflowKey) {
        saveNodeOrder(orderEvent.nodeIds);
        if (!treeChanged) refreshUI();
      }
      if (treeChanged) {
        await refreshWorkflowList({ quiet: true, forceRefresh: false, preserveCurrentEdits: true });
        modules.ui.logToWorkspace(
          pickText("检测到 ComfyUI 工作流已更新，已无感刷新并保留当前参数。", "ComfyUI workflow updated; seamlessly refreshed while preserving edits."),
          "info"
        );
      }
    } catch (_) {
    } finally {
      eventPollInFlight = false;
    }
  }

  async function ensureInitialHydration() {
    const comfy = getComfyState();
    if (comfy.lastWorkflowKey && !comfy.currentWorkflow && comfy.lastWorkflowKey.startsWith("local:")) {
      const localItem = comfy.localWorkflows.find((item) => item.key === comfy.lastWorkflowKey);
      if (localItem) {
        await loadLocalWorkflowEntry(localItem, { quiet: true });
      }
    }
    if (!autoConnectAttempted && modules.runtime.isPluginRuntime()) {
      autoConnectAttempted = true;
      await connectServer({ quiet: true, autoFetchWorkflows: true });
    }
    if (comfy.connected) startEventWatcherLoop();
  }

  async function connectServer(options = {}) {
    const comfy = getComfyState();
    if (comfy.connecting) return false;
    const url = normalizeComfyServerUrl(options.url || comfy.url);
    comfy.url = url;
    upsertServerProfile({
      ...getActiveServerProfile(),
      url,
      ...(options.label !== undefined ? { label: options.label } : {}),
      ...(options.apiKey !== undefined ? { apiKey: options.apiKey } : {})
    });
    comfy.connecting = true;
    comfy.lastError = "";
    await persistConfig();
    refreshUI();

    if (!modules.runtime.isPluginRuntime()) {
      comfy.connecting = false;
      comfy.connected = false;
      comfy.lastError = pickText("浏览器预览模式下无法直接连接本地 ComfyUI 服务", "Cannot connect to local ComfyUI in browser preview");
      if (!options.quiet) modules.ui.logToWorkspace(comfy.lastError, "warn");
      refreshUI();
      return false;
    }

    try {
      const res = await modules.runtime.callHost(
        "comfyui.connect",
        [{ url, forceRefresh: options.forceRefresh !== false }],
        { timeoutMs: 15000 }
      );
      comfy.connected = Boolean(res && res.ok);
      comfy.systemStats = res || null;
      comfy.psctV2 = (res && res.psctV2) || { available: false };
      comfy.lastError = "";
      startEventWatcherLoop();
      if (!options.quiet) {
        const gpu = res && res.gpuSummary ? ` · ${res.gpuSummary}` : "";
        const psctTag = comfy.psctV2 && comfy.psctV2.available ? ` · PSCT V2 (${comfy.psctV2.nodeVersion || "v2"})` : "";
        modules.ui.logToWorkspace(
          pickText("ComfyUI 已连接：{url}{gpu}{psctTag}", "ComfyUI connected: {url}{gpu}{psctTag}", { url, gpu, psctTag }),
          "success"
        );
      }
      if (options.autoFetchWorkflows !== false) {
        await refreshWorkflowList({
          quiet: Boolean(options.quiet),
          forceRefresh: false,
          preserveCurrentEdits: Boolean(options.preserveCurrentEdits)
        });
      }
      return true;
    } catch (error) {
      comfy.connected = false;
      comfy.systemStats = null;
      comfy.psctV2 = { available: false };
      comfy.lastError = String((error && error.message) || error || "连接失败");
      stopEventWatcherLoop();
      if (!options.quiet) {
        modules.ui.logToWorkspace(
          pickText("ComfyUI 连接失败：{err}", "ComfyUI connection failed: {err}", { err: comfy.lastError }),
          "error"
        );
      }
      return false;
    } finally {
      comfy.connecting = false;
      refreshUI();
    }
  }

  async function refreshWorkflowList(options = {}) {
    const comfy = getComfyState();
    if (!modules.runtime.isPluginRuntime()) return false;
    comfy.loadingWorkflows = true;
    refreshUI();
    try {
      const res = await modules.runtime.callHost(
        "comfyui.listWorkflows",
        [{ url: comfy.url, forceRefresh: Boolean(options.forceRefresh) }],
        { timeoutMs: 32000 }
      );
      comfy.workflows = Array.isArray(res && res.workflows) ? res.workflows : [];
      if (res && res.psctV2) comfy.psctV2 = res.psctV2;
      comfy.psctCategories = Array.isArray(res && res.psctCategories) ? res.psctCategories : null;
      if (res && res.paramTranslations && typeof res.paramTranslations === "object") {
        comfy.paramTranslations = res.paramTranslations;
      }
      comfy.connected = true;
      comfy.lastError = "";

      const grouped = groupWorkflowsByCategory(comfy.workflows, comfy.localWorkflows, comfy.psctCategories);
      const totalServerCount = grouped
        .filter((cat) => cat.name !== "本地导入")
        .reduce((sum, cat) => sum + cat.workflows.length, 0);

      if (!options.quiet) {
        modules.ui.logToWorkspace(
          pickText(
            "已同步 ComfyUI 工作流 {count} 个（节点定义 {nodes} 种）",
            "Loaded {count} ComfyUI workflows ({nodes} node types)",
            { count: totalServerCount, nodes: Number(res && res.objectInfoCount) || 0 }
          ),
          "info"
        );
      }

      // Seamless reload of currently loaded workflow while preserving user edits!
      if (options.preserveCurrentEdits && comfy.currentWorkflowKey) {
        const preservedEdits = { ...(comfy.nodeValues || {}) };
        if (comfy.currentWorkflowKey.startsWith("psct:")) {
          await loadPsctWorkflow(comfy.currentWorkflowKey.slice("psct:".length), { quiet: true, preserveEdits: preservedEdits });
        } else if (comfy.currentWorkflowKey.startsWith("server:")) {
          await loadServerWorkflow(comfy.currentWorkflowKey.slice("server:".length), { quiet: true, preserveEdits: preservedEdits });
        } else if (comfy.currentWorkflowKey.startsWith("local:")) {
          const localItem = comfy.localWorkflows.find((item) => item.key === comfy.currentWorkflowKey);
          if (localItem) await loadLocalWorkflowEntry(localItem, { quiet: true, preserveEdits: preservedEdits });
        }
      } else if (!comfy.currentWorkflow && comfy.lastWorkflowKey) {
        // Restore last selected workflow if none loaded yet
        if (comfy.lastWorkflowKey.startsWith("local:")) {
          const localItem = comfy.localWorkflows.find((item) => item.key === comfy.lastWorkflowKey);
          if (localItem) await loadLocalWorkflowEntry(localItem, { quiet: true });
        } else if (comfy.lastWorkflowKey.startsWith("psct:")) {
          const rel = comfy.lastWorkflowKey.slice("psct:".length);
          const allPsct = grouped.flatMap((c) => c.workflows).filter((w) => w.source === "psct");
          if (allPsct.some((w) => w.path === rel)) {
            await loadPsctWorkflow(rel, { quiet: true });
          }
        } else {
          const matchPath = comfy.lastWorkflowKey.replace(/^server:/, "");
          const matched = comfy.workflows.find((wf) => wf.path === matchPath || wf.name === matchPath);
          if (matched) await loadServerWorkflow(matched.path, { quiet: true });
        }
      } else if (comfy.currentWorkflow && comfy.currentWorkflowKey.startsWith("local:") && options.forceRefresh) {
        const localItem = comfy.localWorkflows.find((item) => item.key === comfy.currentWorkflowKey);
        if (localItem) await loadLocalWorkflowEntry(localItem, { quiet: true, preserveEdits: { ...(comfy.nodeValues || {}) } });
      }
      return true;
    } catch (error) {
      const msg = String((error && error.message) || error || "获取工作流列表失败");
      comfy.lastError = msg;
      if (!options.quiet) modules.ui.logToWorkspace(`ComfyUI 工作流刷新失败：${msg}`, "error", { stage: "workflow", provider: "ComfyUI" });
      return false;
    } finally {
      comfy.loadingWorkflows = false;
      refreshUI();
    }
  }

  function releaseWorkflowTransientMemory(comfy) {
    // Release transient previews and image blobs when switching workflows to keep memory lean
    if (comfy.liveTask && comfy.liveTask.status !== "running" && comfy.liveTask.status !== "queued") {
      comfy.liveTask = null;
    }
    comfy.refPickerSlotKey = "";
    comfy.presetSaveOpen = false;
  }

  function applyLoadedWorkflow(wfKey, name, workflow, nodes, metadata = null, options = {}) {
    const comfy = getComfyState();
    const isSameWorkflow = comfy.currentWorkflowKey === wfKey;
    releaseWorkflowTransientMemory(comfy);

    comfy.currentWorkflowKey = wfKey;
    comfy.lastWorkflowKey = wfKey;
    comfy.currentWorkflowName = name;
    comfy.currentWorkflow = workflow;
    comfy.currentWorkflowMeta = metadata || extractWorkflowMetadata(workflow);
    comfy.currentNodes = Array.isArray(nodes) ? nodes : [];
    if (!isSameWorkflow) {
      comfy.imageAssets = {};
      comfy.activePresetName = "";
    }

    // Initialize defaultIgnore states for nodes that haven't been configured yet
    if (!comfy.ignoredNodesByWorkflow || typeof comfy.ignoredNodesByWorkflow !== "object") {
      comfy.ignoredNodesByWorkflow = {};
    }
    if (!comfy.ignoredNodesByWorkflow[wfKey]) {
      const defaults = {};
      for (const n of comfy.currentNodes) {
        if (n && n.defaultIgnore) defaults[String(n.nodeId || n.id)] = true;
      }
      comfy.ignoredNodesByWorkflow[wfKey] = defaults;
    }

    if (options.preserveEdits && typeof options.preserveEdits === "object") {
      // Seamless refresh: keep only edits whose paramKey still exists in the refreshed workflow
      const validKeys = new Set();
      for (const n of comfy.currentNodes) {
        const nid = String(n.nodeId || n.id);
        for (const w of n.widgets || []) {
          if (w && w.name) validKeys.add(`${nid}.${w.name}`);
        }
      }
      const nextValues = {};
      for (const [k, v] of Object.entries(options.preserveEdits)) {
        if (validKeys.has(k)) nextValues[k] = v;
      }
      comfy.nodeValues = nextValues;
    } else {
      const saved = comfy.savedValuesByWorkflow && comfy.savedValuesByWorkflow[wfKey];
      comfy.nodeValues = saved && typeof saved === "object" ? { ...saved } : {};
    }

    void persistConfig();
    if (comfy.psctV2 && comfy.psctV2.available && comfy.currentWorkflowMeta && comfy.currentWorkflowMeta.key) {
      void syncPsctServerPresets(comfy.currentWorkflowMeta.key);
    } else {
      comfy.psctPresets = {};
    }
    refreshUI();
  }

  async function syncPsctServerPresets(workflowKey) {
    const comfy = getComfyState();
    if (!workflowKey || !modules.runtime.isPluginRuntime() || !comfy.connected) return;
    try {
      const res = await modules.runtime.callHost("comfyui.getPresets", [{ url: comfy.url, key: workflowKey }], { timeoutMs: 8000 });
      if (res && res.ok && res.presets && typeof res.presets === "object") {
        comfy.psctPresets = res.presets;
        refreshUI();
      }
    } catch (_) {}
  }

  async function loadPsctWorkflow(relPath, options = {}) {
    const comfy = getComfyState();
    const cleanRel = String(relPath || "").trim();
    if (!cleanRel) return false;
    comfy.loadingWorkflow = true;
    refreshUI();
    try {
      const res = await modules.runtime.callHost(
        "comfyui.loadWorkflow",
        [{ url: comfy.url, name: `psct:${cleanRel}`, source: "psct" }],
        { timeoutMs: 32000 }
      );
      const wfKey = `psct:${cleanRel}`;
      applyLoadedWorkflow(wfKey, res.name || cleanRel.split("/").pop(), res.workflow, res.nodes, res.metadata, options);
      if (!options.quiet) {
        modules.ui.logToWorkspace(
          pickText("已加载 PSCT V2 工作流：{name}（{count} 个开放节点）", "Loaded PSCT V2 workflow: {name} ({count} exposed nodes)", {
            name: comfy.currentWorkflowName,
            count: comfy.currentNodes.length
          }),
          "success"
        );
      }
      return true;
    } catch (error) {
      const msg = String((error && error.message) || error || "加载 PSCT 工作流失败");
      if (!options.quiet) modules.ui.logToWorkspace(`加载 PSCT 工作流失败：${msg}`, "error", { stage: "workflow", provider: "ComfyUI" });
      return false;
    } finally {
      comfy.loadingWorkflow = false;
      refreshUI();
    }
  }

  async function loadServerWorkflow(wfPath, options = {}) {
    const comfy = getComfyState();
    const cleanPath = String(wfPath || "").trim();
    if (!cleanPath) return false;
    comfy.loadingWorkflow = true;
    refreshUI();
    try {
      const res = await modules.runtime.callHost(
        "comfyui.loadWorkflow",
        [{ url: comfy.url, name: cleanPath }],
        { timeoutMs: 32000 }
      );
      const wfKey = `server:${res.path || cleanPath}`;
      applyLoadedWorkflow(wfKey, res.name || cleanPath.replace(/\.json$/i, ""), res.workflow, res.nodes, res.metadata, options);
      if (!options.quiet) {
        modules.ui.logToWorkspace(
          pickText("已加载 ComfyUI 工作流：{name}（{count} 个可编辑节点）", "Loaded ComfyUI workflow: {name} ({count} editable nodes)", {
            name: comfy.currentWorkflowName,
            count: comfy.currentNodes.length
          }),
          "success"
        );
      }
      return true;
    } catch (error) {
      const msg = String((error && error.message) || error || "加载工作流失败");
      if (!options.quiet) modules.ui.logToWorkspace(`加载 ComfyUI 工作流失败：${msg}`, "error", { stage: "workflow", provider: "ComfyUI" });
      return false;
    } finally {
      comfy.loadingWorkflow = false;
      refreshUI();
    }
  }

  async function loadLocalWorkflowEntry(localEntry, options = {}) {
    if (!localEntry || !localEntry.workflow) return false;
    const comfy = getComfyState();
    comfy.loadingWorkflow = true;
    refreshUI();
    try {
      let nodes;
      let metadata = null;
      if (modules.runtime.isPluginRuntime() && comfy.connected) {
        const res = await modules.runtime.callHost(
          "comfyui.loadWorkflow",
          [{ url: comfy.url, name: localEntry.name, workflow: localEntry.workflow }],
          { timeoutMs: 30000 }
        );
        nodes = res.nodes;
        metadata = res.metadata;
      } else {
        nodes = parseWorkflowWidgets(localEntry.workflow, null);
        metadata = extractWorkflowMetadata(localEntry.workflow);
      }
      applyLoadedWorkflow(localEntry.key, localEntry.name, localEntry.workflow, nodes, metadata, options);
      if (!options.quiet) {
        modules.ui.logToWorkspace(
          pickText("已加载本地工作流：{name}（{count} 个可编辑节点）", "Loaded local workflow: {name} ({count} editable nodes)", {
            name: localEntry.name,
            count: comfy.currentNodes.length
          }),
          "success"
        );
      }
      return true;
    } catch (_) {
      const nodes = parseWorkflowWidgets(localEntry.workflow, null);
      applyLoadedWorkflow(localEntry.key, localEntry.name, localEntry.workflow, nodes, extractWorkflowMetadata(localEntry.workflow), options);
      if (!options.quiet) {
        modules.ui.logToWorkspace(`本地工作流已以离线模式解析：${localEntry.name}`, "warn");
      }
      return true;
    } finally {
      comfy.loadingWorkflow = false;
      refreshUI();
    }
  }

  async function registerImportedWorkflow(name, workflow, sourceType = "json") {
    const comfy = getComfyState();
    const cleanName = String(name || "导入工作流").trim() || "导入工作流";
    const key = `local:${cleanName}`;
    const nextEntry = {
      key,
      name: cleanName,
      workflow,
      sourceType,
      importedAt: Date.now()
    };
    comfy.localWorkflows = [
      nextEntry,
      ...(Array.isArray(comfy.localWorkflows) ? comfy.localWorkflows.filter((item) => item.key !== key) : [])
    ].slice(0, MAX_LOCAL_WORKFLOWS);
    await persistLocalWorkflows();
    await loadLocalWorkflowEntry(nextEntry);
    return nextEntry;
  }

  async function importLocalWorkflow() {
    if (modules.runtime.isPluginRuntime()) {
      try {
        const res = await modules.runtime.callHost("comfyui.importWorkflowFile", [], { timeoutMs: 60000 });
        if (!res || res.outcome === "cancelled" || !res.workflow) return false;
        await registerImportedWorkflow(res.name, res.workflow, res.sourceType || "json");
        return true;
      } catch (error) {
        modules.ui.logToWorkspace(`导入工作流失败：${error.message || error}`, "error", { stage: "workflow", provider: "ComfyUI" });
        return false;
      }
    }
    const fileInput = document.getElementById("comfyLocalWorkflowFileInput");
    if (fileInput) {
      fileInput.value = "";
      fileInput.click();
    }
    return false;
  }

  async function handleBrowserWorkflowFile(file) {
    if (!file) return;
    const name = String(file.name || "workflow.json");
    const ext = name.split(".").pop().toLowerCase();
    try {
      if (ext === "png") {
        const buffer = await file.arrayBuffer();
        const extracted = extractPngComfyWorkflow(buffer);
        if (!extracted) throw new Error("该 PNG 图片中未找到 ComfyUI 工作流元数据");
        await registerImportedWorkflow(name.replace(/\.png$/i, ""), extracted, "png");
      } else {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object") throw new Error("文件内容不是有效的工作流 JSON 对象");
        const cleanName = name.replace(/^\./, "").replace(/\.(?:json|psapi)$/i, "");
        await registerImportedWorkflow(cleanName, parsed, isPsctV2Workflow(parsed) ? "psapi" : "json");
      }
    } catch (error) {
      modules.ui.logToWorkspace(`导入工作流失败：${error.message || error}`, "error", { stage: "workflow", provider: "ComfyUI" });
    }
  }

  async function deleteCurrentLocalWorkflow() {
    const comfy = getComfyState();
    if (!comfy.currentWorkflowKey || !comfy.currentWorkflowKey.startsWith("local:")) return;
    const removedName = comfy.currentWorkflowName;
    comfy.localWorkflows = comfy.localWorkflows.filter((item) => item.key !== comfy.currentWorkflowKey);
    comfy.currentWorkflowKey = "";
    comfy.currentWorkflowName = "";
    comfy.currentWorkflow = null;
    comfy.currentWorkflowMeta = null;
    comfy.currentNodes = [];
    comfy.imageAssets = {};
    if (comfy.lastWorkflowKey === `local:${removedName}`) comfy.lastWorkflowKey = "";
    await Promise.all([persistLocalWorkflows(), persistConfig()]);
    modules.ui.logToWorkspace(`已删除本地导入工作流：${removedName}`, "info");
    refreshUI();
  }

  function getIgnoredNodesMap(wfKey = null) {
    const comfy = getComfyState();
    const key = wfKey || comfy.currentWorkflowKey || "default";
    const map = comfy.ignoredNodesByWorkflow && comfy.ignoredNodesByWorkflow[key];
    return map && typeof map === "object" ? map : {};
  }

  function isNodeIgnored(nodeId) {
    return Boolean(getIgnoredNodesMap()[String(nodeId)]);
  }

  function setNodeIgnored(nodeId, ignored) {
    const comfy = getComfyState();
    const wfKey = comfy.currentWorkflowKey || "default";
    if (!comfy.ignoredNodesByWorkflow || typeof comfy.ignoredNodesByWorkflow !== "object") {
      comfy.ignoredNodesByWorkflow = {};
    }
    if (!comfy.ignoredNodesByWorkflow[wfKey] || typeof comfy.ignoredNodesByWorkflow[wfKey] !== "object") {
      comfy.ignoredNodesByWorkflow[wfKey] = {};
    }
    comfy.ignoredNodesByWorkflow[wfKey][String(nodeId)] = Boolean(ignored);
    schedulePersistWorkflowPrefs();
  }

  function getWorkflowPresetsMap() {
    const comfy = getComfyState();
    const wfKey = comfy.currentWorkflowKey || "";
    const localMap = (wfKey && comfy.presetsByWorkflow && comfy.presetsByWorkflow[wfKey]) || {};
    const remoteMap = (comfy.psctPresets && typeof comfy.psctPresets === "object") ? comfy.psctPresets : {};
    return { ...localMap, ...remoteMap };
  }

  function applyPresetByName(presetName) {
    const comfy = getComfyState();
    const wfKey = comfy.currentWorkflowKey;
    if (!wfKey) return;

    if (!presetName) {
      // Reset to workflow default values!
      comfy.activePresetName = "";
      comfy.nodeValues = {};
      if (comfy.savedValuesByWorkflow) delete comfy.savedValuesByWorkflow[wfKey];
      const defaultIgnored = {};
      for (const n of comfy.currentNodes || []) {
        if (n && n.defaultIgnore) defaultIgnored[String(n.nodeId || n.id)] = true;
      }
      comfy.ignoredNodesByWorkflow[wfKey] = defaultIgnored;
      schedulePersistWorkflowPrefs();
      modules.ui.logToWorkspace(pickText("已重置为工作流默认参数。", "Reset to workflow default parameters."), "info");
      refreshUI();
      return;
    }

    const presets = getWorkflowPresetsMap();
    const preset = presets[presetName];
    if (!preset || typeof preset !== "object") return;

    comfy.activePresetName = presetName;
    const nextValues = {};
    // Support both flat { "7.steps": 25 } (PixelRunner format) and nested { "7": { steps: { value: 25, seedMode } } } (PSCT V2 format)
    if (preset.flatValues && typeof preset.flatValues === "object") {
      Object.assign(nextValues, preset.flatValues);
    } else if (preset.values && typeof preset.values === "object") {
      for (const [nodeId, entries] of Object.entries(preset.values)) {
        if (entries && typeof entries === "object" && !Array.isArray(entries)) {
          for (const [k, item] of Object.entries(entries)) {
            if (item && typeof item === "object" && Object.prototype.hasOwnProperty.call(item, "value")) {
              nextValues[`${nodeId}.${k}`] = item.value;
              if (item.seedMode) nextValues[`${nodeId}.control_after_generate`] = item.seedMode;
            } else {
              nextValues[`${nodeId}.${k}`] = item;
            }
          }
        } else {
          nextValues[nodeId] = entries;
        }
      }
    }
    comfy.nodeValues = nextValues;
    comfy.savedValuesByWorkflow[wfKey] = { ...nextValues };

    // Restore node visibility / ignore states
    if (preset.visibility && typeof preset.visibility === "object") {
      const nextIgnored = {};
      for (const [nid, visible] of Object.entries(preset.visibility)) {
        if (visible === false) nextIgnored[String(nid)] = true;
      }
      comfy.ignoredNodesByWorkflow[wfKey] = nextIgnored;
    }

    // Restore referenced favorite images if stored
    if (preset.favRefIds && typeof preset.favRefIds === "object") {
      for (const [slotKey, favId] of Object.entries(preset.favRefIds)) {
        const hit = (comfy.favoriteRefImages || []).find((f) => f.id === favId);
        if (hit) {
          comfy.imageAssets[slotKey] = { ...hit, id: modules.runtime.createId("comfy-img") };
        }
      }
    }

    schedulePersistWorkflowPrefs();
    modules.ui.logToWorkspace(pickText("已加载参数预设：{name}", "Loaded preset: {name}", { name: presetName }), "success");
    refreshUI();
  }

  async function saveCurrentAsPreset(rawName) {
    const comfy = getComfyState();
    const wfKey = comfy.currentWorkflowKey;
    const name = String(rawName || "").trim().slice(0, 32);
    if (!wfKey || !name) return false;

    const ignoredMap = getIgnoredNodesMap(wfKey);
    const visibility = {};
    const nestedValues = {};
    const flatValues = {};
    const favRefIds = {};

    for (const node of comfy.currentNodes || []) {
      const nid = String(node.nodeId || node.id);
      visibility[nid] = !ignoredMap[nid];
      const nodeEntries = {};
      for (const w of node.widgets || []) {
        if (!w || w.isConnected) continue;
        const paramKey = `${nid}.${w.name}`;
        if (w.isImageInput) {
          const bound = comfy.imageAssets[paramKey];
          if (bound && bound.favoriteId) favRefIds[paramKey] = bound.favoriteId;
          continue;
        }
        const val = Object.prototype.hasOwnProperty.call(comfy.nodeValues, paramKey)
          ? comfy.nodeValues[paramKey]
          : w.value;
        flatValues[paramKey] = val;
        if (w.name !== "control_after_generate") {
          const entry = { value: val };
          if (w.isSeed) {
            const ctrlKey = `${nid}.control_after_generate`;
            const ctrlMode = comfy.nodeValues[ctrlKey];
            if (ctrlMode) entry.seedMode = ctrlMode;
          }
          nodeEntries[w.name] = entry;
        }
      }
      if (Object.keys(nodeEntries).length > 0) nestedValues[nid] = nodeEntries;
    }

    if (!comfy.presetsByWorkflow || typeof comfy.presetsByWorkflow !== "object") {
      comfy.presetsByWorkflow = {};
    }
    if (!comfy.presetsByWorkflow[wfKey] || typeof comfy.presetsByWorkflow[wfKey] !== "object") {
      comfy.presetsByWorkflow[wfKey] = {};
    }
    comfy.presetsByWorkflow[wfKey][name] = {
      updatedAt: new Date().toISOString(),
      flatValues,
      values: nestedValues,
      visibility,
      favRefIds
    };
    comfy.activePresetName = name;
    comfy.presetSaveOpen = false;
    await persistPresets();

    // Also sync to PSCT V2 server if available!
    const psctKey = comfy.currentWorkflowMeta && comfy.currentWorkflowMeta.key;
    if (comfy.psctV2 && comfy.psctV2.available && psctKey && modules.runtime.isPluginRuntime()) {
      try {
        const res = await modules.runtime.callHost(
          "comfyui.savePreset",
          [{ url: comfy.url, key: psctKey, name, values: nestedValues, visibility, overwrite: true }],
          { timeoutMs: 10000 }
        );
        if (res && res.ok && res.presets) comfy.psctPresets = res.presets;
      } catch (_) {}
    }

    modules.ui.logToWorkspace(pickText("已保存参数预设：{name}", "Saved preset: {name}", { name }), "success");
    refreshUI();
    return true;
  }

  async function deleteActivePreset() {
    const comfy = getComfyState();
    const wfKey = comfy.currentWorkflowKey;
    const name = comfy.activePresetName;
    if (!wfKey || !name) return;

    if (comfy.presetsByWorkflow && comfy.presetsByWorkflow[wfKey]) {
      delete comfy.presetsByWorkflow[wfKey][name];
      await persistPresets();
    }
    const psctKey = comfy.currentWorkflowMeta && comfy.currentWorkflowMeta.key;
    if (comfy.psctV2 && comfy.psctV2.available && psctKey && modules.runtime.isPluginRuntime()) {
      try {
        const res = await modules.runtime.callHost("comfyui.deletePreset", [{ url: comfy.url, key: psctKey, name }], { timeoutMs: 10000 });
        if (res && res.ok && res.presets) comfy.psctPresets = res.presets;
      } catch (_) {}
    }
    comfy.activePresetName = "";
    modules.ui.logToWorkspace(pickText("已删除参数预设：{name}", "Deleted preset: {name}", { name }), "info");
    refreshUI();
  }

  function getVisibleNodes() {
    const comfy = getComfyState();
    const nodes = Array.isArray(comfy.currentNodes) ? comfy.currentNodes : [];
    const keyword = String(comfy.nodeSearch || "").trim().toLowerCase();

    const hasPsctExposed = nodes.some((n) => n && (n.isPsctExposed || n.isPsctMain));
    let list = nodes.map((node, index) => ({
      node,
      priority: classifyComfyNodePriority(node),
      index
    }));

    const hasKeyNodes = list.some((entry) => entry.priority >= 0);
    if (!comfy.showAllNodes) {
      if (hasPsctExposed) {
        list = list.filter((entry) => entry.node.isPsctExposed || entry.node.isPsctMain);
      } else if (hasKeyNodes) {
        list = list.filter((entry) => entry.priority >= 0);
      }
    }

    if (keyword) {
      list = list.filter((entry) => {
        const title = getFriendlyComfyNodeTitle(entry.node).toLowerCase();
        const type = String(entry.node.type || "").toLowerCase();
        const id = String(entry.node.nodeId || entry.node.id || "").toLowerCase();
        const widgetText = (entry.node.widgets || [])
          .map((w) => `${w.name || ""} ${localizeComfyParamName(w.name, comfy.paramTranslations)}`.toLowerCase())
          .join(" ");
        return title.includes(keyword) || type.includes(keyword) || id.includes(keyword) || widgetText.includes(keyword);
      });
    }

    const wfKey = comfy.currentWorkflowKey || "default";
    const savedOrder = Array.isArray(comfy.keyNodeOrder && comfy.keyNodeOrder[wfKey])
      ? comfy.keyNodeOrder[wfKey]
      : [];

    list.sort((a, b) => {
      const aId = String(a.node.nodeId || a.node.id || a.index);
      const bId = String(b.node.nodeId || b.node.id || b.index);
      const aSaved = savedOrder.indexOf(aId);
      const bSaved = savedOrder.indexOf(bId);
      if (aSaved !== -1 || bSaved !== -1) {
        if (aSaved === -1) return 1;
        if (bSaved === -1) return -1;
        return aSaved - bSaved;
      }
      if (hasPsctExposed) {
        const ao = Number.isFinite(Number(a.node.sortOrder)) ? Number(a.node.sortOrder) : a.index;
        const bo = Number.isFinite(Number(b.node.sortOrder)) ? Number(b.node.sortOrder) : b.index;
        if (ao !== bo) return ao - bo;
      }
      const aRank = a.priority >= 0 ? a.priority : 100;
      const bRank = b.priority >= 0 ? b.priority : 100;
      if (aRank !== bRank) return aRank - bRank;
      return a.index - b.index;
    });

    return {
      visible: list.map((entry) => entry.node),
      totalCount: nodes.length,
      keyCount: hasPsctExposed
        ? nodes.filter((n) => n && (n.isPsctExposed || n.isPsctMain)).length
        : nodes.filter((n) => classifyComfyNodePriority(n) >= 0).length
    };
  }

  function isNodeCollapsed(nodeOrId) {
    const comfy = getComfyState();
    const node = nodeOrId && typeof nodeOrId === "object"
      ? nodeOrId
      : (Array.isArray(comfy.currentNodes) ? comfy.currentNodes : []).find(
          (item) => item && String(item.nodeId || item.id) === String(nodeOrId)
        ) || null;
    const nodeId = node ? String(node.nodeId || node.id) : String(nodeOrId || "");
    const wfKey = comfy.currentWorkflowKey || "default";
    const map = comfy.collapsedByWorkflow && comfy.collapsedByWorkflow[wfKey];
    if (map && Object.prototype.hasOwnProperty.call(map, nodeId)) {
      return Boolean(map[nodeId]);
    }
    if (node) {
      return !isComfyCoreExpandedNode(node);
    }
    return true;
  }

  function setNodeCollapsed(nodeId, collapsed) {
    const comfy = getComfyState();
    const wfKey = comfy.currentWorkflowKey || "default";
    if (!comfy.collapsedByWorkflow || typeof comfy.collapsedByWorkflow !== "object") comfy.collapsedByWorkflow = {};
    if (!comfy.collapsedByWorkflow[wfKey] || typeof comfy.collapsedByWorkflow[wfKey] !== "object") {
      comfy.collapsedByWorkflow[wfKey] = {};
    }
    comfy.collapsedByWorkflow[wfKey][String(nodeId)] = Boolean(collapsed);
    schedulePersistWorkflowPrefs();
  }

  function saveNodeOrder(orderIds) {
    const comfy = getComfyState();
    const wfKey = comfy.currentWorkflowKey || "default";
    if (!comfy.keyNodeOrder || typeof comfy.keyNodeOrder !== "object") comfy.keyNodeOrder = {};
    comfy.keyNodeOrder[wfKey] = orderIds.filter((id, idx, arr) => id && arr.indexOf(id) === idx);
    schedulePersistWorkflowPrefs();
  }

  function setParamValue(paramKey, value) {
    const comfy = getComfyState();
    comfy.nodeValues[paramKey] = value;
    const wfKey = comfy.currentWorkflowKey;
    if (wfKey) {
      if (!comfy.savedValuesByWorkflow || typeof comfy.savedValuesByWorkflow !== "object") {
        comfy.savedValuesByWorkflow = {};
      }
      comfy.savedValuesByWorkflow[wfKey] = {
        ...(comfy.savedValuesByWorkflow[wfKey] || {}),
        [paramKey]: value
      };
      schedulePersistWorkflowPrefs();
    }
  }

  function applySeedUpdates(seedUpdates) {
    if (!seedUpdates || typeof seedUpdates !== "object") return;
    const keys = Object.keys(seedUpdates);
    if (!keys.length) return;
    for (const key of keys) {
      setParamValue(key, seedUpdates[key]);
      const input = document.querySelector(`[data-comfy-param="${CSS.escape ? CSS.escape(key) : key}"]`);
      if (input) input.value = String(seedUpdates[key]);
    }
  }

  function varyBatchSeeds(editedValues, batchOffset = 1) {
    const comfy = getComfyState();
    if (!editedValues || typeof editedValues !== "object") return;
    for (const node of comfy.currentNodes || []) {
      const nid = String(node.nodeId || node.id);
      for (const w of node.widgets || []) {
        if (!w || !w.isSeed) continue;
        const key = `${nid}.${w.name}`;
        const ctrlKey = `${nid}.control_after_generate`;
        const ctrl = editedValues[ctrlKey] ||
          (node.widgets.find((item) => item && item.name === "control_after_generate") || {}).value ||
          "fixed";
        if (ctrl === "fixed") {
          const base = Number.isFinite(Number(editedValues[key])) ? Number(editedValues[key]) : Number(w.value) || 0;
          editedValues[key] = (Math.trunc(base) + batchOffset) % 0xffffffffffff;
        }
      }
    }
  }

  function getCaptureOptionsFromPreset(overrideFull = false) {
    const comfy = getComfyState();
    const preset = getSelectionExpansionPreset(overrideFull ? "full" : comfy.selectionExpansion);
    return {
      ignoreSelection: preset.ignoreSelection,
      captureFullDocument: preset.ignoreSelection,
      selectionPadding: preset.padding
    };
  }

  async function captureImageForSlot(paramKey, { fullCanvas = false } = {}) {
    const comfy = getComfyState();
    if (!modules.workspace || typeof modules.workspace.captureCurrentDocumentImage !== "function") {
      modules.ui.logToWorkspace("Photoshop 图像捕获模块不可用", "error");
      return;
    }
    try {
      const asset = await modules.workspace.captureCurrentDocumentImage(getCaptureOptionsFromPreset(fullCanvas));
      if (!asset) return;
      comfy.imageAssets[paramKey] = asset;
      refreshUI();
      modules.ui.logToWorkspace(
        pickText("已捕获 Photoshop {mode}到节点参数 {key}", "Captured Photoshop {mode} for {key}", {
          mode: fullCanvas ? "全图" : "选区/图像",
          key: paramKey
        }),
        "success"
      );
    } catch (error) {
      modules.ui.logToWorkspace(`捕获 Photoshop 图像失败：${error.message || error}`, "error", {
        stage: "capture", provider: "ComfyUI", appName: comfy.currentWorkflowName
      });
    }
  }

  async function selectLocalImageForSlot(paramKey) {
    const comfy = getComfyState();
    if (modules.runtime.isPluginRuntime()) {
      try {
        const res = await modules.runtime.callHost("file.openImage", [], { timeoutMs: 60000 });
        if (!res || res.outcome === "cancelled" || !res.dataUrl) return;
        const encoded = await encodeLocalImageAsJpeg(res.dataUrl, {
          maxDimension: 2048,
          quality: 92,
          name: res.name || "local.png"
        }).catch(() => ({
          dataUrl: res.dataUrl,
          mimeType: res.mimeType || "image/png",
          width: 0,
          height: 0
        }));
        comfy.imageAssets[paramKey] = {
          id: modules.runtime.createId("comfy-img"),
          source: "local-file",
          name: res.name || "local-image",
          mimeType: encoded.mimeType || res.mimeType || "image/png",
          dataUrl: encoded.dataUrl || res.dataUrl,
          uploadDataUrl: res.dataUrl,
          width: encoded.width || 0,
          height: encoded.height || 0
        };
        refreshUI();
      } catch (error) {
        modules.ui.logToWorkspace(`读取本地图片失败：${error.message || error}`, "error");
      }
      return;
    }
    const input = document.querySelector(`[data-comfy-local-image="${paramKey}"]`);
    if (input) {
      input.value = "";
      input.click();
    }
  }

  async function favoriteSlotImage(paramKey) {
    const comfy = getComfyState();
    const asset = comfy.imageAssets[paramKey];
    if (!asset || !(asset.dataUrl || asset.uploadDataUrl)) return;
    const previewSrc = asset.dataUrl || asset.uploadDataUrl;
    const encoded = await encodeLocalImageAsJpeg(previewSrc, {
      maxDimension: 1024,
      quality: 84,
      name: asset.name || "ref.jpg"
    }).catch(() => ({
      dataUrl: previewSrc,
      mimeType: asset.mimeType || "image/jpeg",
      width: asset.width || 0,
      height: asset.height || 0
    }));
    const favId = modules.runtime.createId("comfy-fav");
    const entry = {
      id: favId,
      favoriteId: favId,
      source: "favorite",
      name: String(asset.name || "参考图").slice(0, 48),
      mimeType: encoded.mimeType || "image/jpeg",
      dataUrl: encoded.dataUrl || previewSrc,
      uploadDataUrl: encoded.dataUrl || previewSrc,
      width: encoded.width || asset.width || 0,
      height: encoded.height || asset.height || 0,
      savedAt: Date.now()
    };
    asset.favoriteId = favId;
    comfy.favoriteRefImages = [
      entry,
      ...(Array.isArray(comfy.favoriteRefImages) ? comfy.favoriteRefImages : [])
    ].slice(0, MAX_FAVORITE_REF_IMAGES);
    await persistFavoriteRefImages();
    modules.ui.logToWorkspace(pickText("已收藏参考图：{name}", "Favorited reference image: {name}", { name: entry.name }), "success");
    refreshUI();
  }

  async function fillDimensionFromPhotoshop(paramKey, axis) {
    if (!modules.runtime.isPluginRuntime()) {
      modules.ui.logToWorkspace("浏览器预览模式下无法读取 Photoshop 文档尺寸", "warn");
      return;
    }
    try {
      const docInfo = await modules.runtime.callHost("photoshop.getActiveDocumentInfo", [], { timeoutMs: 8000 });
      if (!docInfo || !docInfo.hasActiveDocument) {
        modules.ui.logToWorkspace("请先在 Photoshop 中打开一个文档", "warn");
        return;
      }
      const sel = docInfo.selectionBounds;
      const useSelection = sel && Number(sel.right) > Number(sel.left) && Number(sel.bottom) > Number(sel.top);
      const width = useSelection ? Math.round(Number(sel.right) - Number(sel.left)) : Math.round(Number(docInfo.width) || 0);
      const height = useSelection ? Math.round(Number(sel.bottom) - Number(sel.top)) : Math.round(Number(docInfo.height) || 0);
      const val = axis === "height" ? height : width;
      if (val > 0) {
        setParamValue(paramKey, val);
        const input = document.querySelector(`[data-comfy-param="${CSS.escape ? CSS.escape(paramKey) : paramKey}"]`);
        if (input) input.value = String(val);
        modules.ui.logToWorkspace(`已填充${useSelection ? "选区" : "文档"}${axis === "height" ? "高度" : "宽度"}：${val}px`, "info");
      }
    } catch (error) {
      modules.ui.logToWorkspace(`读取文档尺寸失败：${error.message || error}`, "error");
    }
  }

  // Live task telemetry callbacks from workspace.js
  function onTaskSubmitted(submitResult, payload) {
    const comfy = getComfyState();
    comfy.lastUploadReusedCount = Number(submitResult && submitResult.uploadReusedCount) || 0;
    comfy.liveTask = {
      taskId: String((submitResult && submitResult.taskId) || ""),
      workflowName: String((payload && payload.workflowName) || comfy.currentWorkflowName || "工作流"),
      status: "queued",
      currentNodeTitle: "",
      step: null,
      nodeTimings: [],
      totalElapsedMs: 0,
      queueRemaining: null,
      previewDataUrl: "",
      uploadReusedCount: comfy.lastUploadReusedCount,
      startedAt: Date.now()
    };
    const injected = Array.isArray(submitResult && submitResult.injectedNodes) ? submitResult.injectedNodes : [];
    if (injected.length > 0) {
      modules.ui.logToWorkspace(
        `[ComfyUI] 已将图像传入节点：${injected.map((id) => `#${id}`).join("、")}${comfy.lastUploadReusedCount > 0 ? "（复用缓存）" : ""}`,
        "info"
      );
    }
    patchLiveTaskCard();
  }

  function updateLiveTaskSnapshot(snapshot) {
    const comfy = getComfyState();
    if (!snapshot || !snapshot.taskId) return;
    const prev = comfy.liveTask && comfy.liveTask.taskId === snapshot.taskId ? comfy.liveTask : null;
    comfy.liveTask = {
      taskId: snapshot.taskId,
      workflowName: (prev && prev.workflowName) || comfy.currentWorkflowName || "工作流",
      status: snapshot.phase === "running" ? "running" : "queued",
      currentNodeTitle: String(snapshot.currentNodeTitle || ""),
      currentNodeElapsedMs: Number(snapshot.currentNodeElapsedMs) || 0,
      step: snapshot.step || null,
      nodeTimings: Array.isArray(snapshot.nodeTimings) ? snapshot.nodeTimings : [],
      totalElapsedMs: Number(snapshot.totalElapsedMs) || 0,
      queueRemaining: snapshot.queueRemaining,
      previewDataUrl: snapshot.previewDataUrl || (prev && prev.previewDataUrl) || "",
      previewUpdatedAt: snapshot.previewDataUrl ? snapshot.previewUpdatedAt : prev?.previewUpdatedAt,
      uploadReusedCount: (prev && prev.uploadReusedCount) || 0,
      startedAt: (prev && prev.startedAt) || Date.now()
    };
    patchLiveTaskCard();
  }

  function onTaskEnded(info) {
    const comfy = getComfyState();
    if (!comfy.liveTask) return;
    if (info && info.taskId && comfy.liveTask.taskId && comfy.liveTask.taskId !== info.taskId) return;
    // Release preview base64 buffer immediately on end to save memory
    comfy.liveTask = {
      ...comfy.liveTask,
      status: String((info && info.status) || "succeeded"),
      message: String((info && info.message) || ""),
      taskCostTime: info && info.taskCostTime,
      nodeTimings: Array.isArray(info && info.nodeTimings) && info.nodeTimings.length > 0
        ? info.nodeTimings
        : comfy.liveTask.nodeTimings || [],
      previewDataUrl: ""
    };
    patchLiveTaskCard();
  }

  function patchStatsStrip() {
    if (!isComfyModeActive()) return;
    const el = document.getElementById("comfyStatsStripMount");
    if (el) el.innerHTML = renderStatsStripInner();
  }

  function patchLiveTaskCard() {
    if (!isComfyModeActive()) return;
    const el = document.getElementById("comfyLiveTaskMount");
    if (!el) return;
    const lt = getComfyState().liveTask;
    if (lt && (lt.status === "running" || lt.status === "queued")) {
      const card = el.querySelector?.(".comfy-live-card");
      if (card && patchActiveLiveTask(card, lt)) return;
    }
    el.innerHTML = renderLiveTaskCard();
  }

  function renderStatsStripInner() {
    const comfy = getComfyState();
    const stats = comfy.systemStats;
    if (!comfy.connected || !stats) {
      return comfy.lastError ? `<div class="comfy-error-strip">${esc(comfy.lastError)}</div>` : "";
    }
    const vramPct = stats.vramPercent != null && Number.isFinite(Number(stats.vramPercent)) ? Number(stats.vramPercent) : null;
    const ramPct = stats.ramPercent != null && Number.isFinite(Number(stats.ramPercent)) ? Number(stats.ramPercent) : null;
    const psctBadge = comfy.psctV2 && comfy.psctV2.available
      ? `<span class="comfy-stat-chip is-psct" title="已检测到 Ps-Comfy-TiHeaveN V2 节点扩展">PSCT V2</span>`
      : "";
    return `
      <div class="comfy-stats-strip">
        ${psctBadge}
        ${stats.gpuName ? `<span class="comfy-stat-chip" title="${esc(stats.gpuSummary || stats.gpuName)}">${esc(stats.gpuName)}</span>` : ""}
        ${
          vramPct !== null
            ? `<span class="comfy-stat-chip comfy-meter-chip" title="${esc(`VRAM ${stats.vramUsedGb}/${stats.vramTotalGb} GB`)}">
                 <span>显存 ${stats.vramUsedGb}/${stats.vramTotalGb}G</span>
                 <span class="comfy-mini-meter"><i style="width:${vramPct}%"></i></span>
               </span>`
            : ""
        }
        ${
          ramPct !== null
            ? `<span class="comfy-stat-chip comfy-meter-chip" title="${esc(`RAM ${stats.ramUsedGb}/${stats.ramTotalGb} GB`)}">
                 <span>内存 ${ramPct}%</span>
                 <span class="comfy-mini-meter"><i style="width:${ramPct}%"></i></span>
               </span>`
            : ""
        }
        <span class="comfy-stat-chip">${esc(pickText("队列", "Queue"))}: ${Number(stats.queueRunning) || 0}/${Number(stats.queuePending) || 0}</span>
      </div>
    `;
  }

  // Preserve the stop button, animation and decoded image while the card structure is stable.
  function patchActiveLiveTask(card, lt) {
    const preview = card.querySelector(".comfy-live-preview-box");
    const stepLabel = card.querySelector(".comfy-live-step");
    const timings = Array.isArray(lt.nodeTimings) ? lt.nodeTimings.slice(-6) : [];
    const chips = card.querySelectorAll(".comfy-timing-chip");
    const step = lt.step?.max > 0 ? lt.step : null;
    if (card.getAttribute("data-live-task") !== lt.taskId || !card.classList.contains(`is-${lt.status}`) ||
        Boolean(lt.previewDataUrl) !== Boolean(preview) || Boolean(step) !== Boolean(stepLabel) || chips.length !== timings.length) return false;
    const title = card.querySelector(".comfy-live-status");
    const text = activeLiveTaskTitle(lt);
    if (title.textContent !== text) title.textContent = text;
    if (step) {
      const pct = liveStepPercent(step);
      const label = `${step.value}/${step.max} (${pct}%)`;
      if (stepLabel.textContent !== label) stepLabel.textContent = label;
      const bar = card.querySelector(".comfy-live-bar span");
      if (bar.style.width !== `${pct}%`) bar.style.width = `${pct}%`;
    }
    for (let i = 0; i < chips.length; i++) {
      const row = timings[i];
      if (chips[i].title !== row.title) return false;
      chips[i].classList.toggle("is-active", row.status === "running");
      const duration = chips[i].querySelector("b");
      const value = formatDurationShort(row.durationMs);
      if (duration.textContent !== value) duration.textContent = value;
    }
    if (preview) {
      preview.classList.toggle("is-expanded", Boolean(getComfyState().livePreviewExpanded));
      const img = preview.querySelector("img");
      if (img.getAttribute("src") !== lt.previewDataUrl) img.src = lt.previewDataUrl;
    }
    return true;
  }

  function activeLiveTaskTitle(lt) {
    return lt.status === "running"
      ? lt.currentNodeTitle || pickText("采样执行中", "Executing")
      : pickText("队列等待中", "Queued");
  }

  function liveStepPercent(step) {
    return Math.min(100, Math.max(0, Math.round((step.value / step.max) * 100)));
  }

  function renderLiveTaskCard() {
    const comfy = getComfyState();
    const lt = comfy.liveTask;
    if (!lt) return "";
    const isRunning = lt.status === "running" || lt.status === "queued";
    const isFailed = lt.status === "failed" || lt.status === "cancelled";
    const step = lt.step && lt.step.max > 0 ? lt.step : null;
    const pct = step ? liveStepPercent(step) : null;
    const statusText = isRunning
      ? activeLiveTaskTitle(lt)
      : lt.status === "succeeded"
        ? pickText("完成 · 总耗时 {sec}s", "Done · {sec}s", { sec: lt.taskCostTime != null ? lt.taskCostTime : formatDurationShort(lt.totalElapsedMs) })
        : lt.status === "cancelled"
          ? pickText("已中止", "Aborted")
          : pickText("执行失败", "Failed");

    const timings = (Array.isArray(lt.nodeTimings) ? lt.nodeTimings : []).slice(-6);
    const timingsHtml = timings.length > 0
      ? `<div class="comfy-timing-chips">${timings
          .map((row) => `<span class="comfy-timing-chip ${row.status === "running" ? "is-active" : ""}" title="${esc(row.title)}">${esc(row.title)} <b>${esc(formatDurationShort(row.durationMs))}</b></span>`)
          .join("")}</div>`
      : "";

    const previewHtml = lt.previewDataUrl
      ? `<button class="comfy-live-preview-box ${comfy.livePreviewExpanded ? "is-expanded" : ""}" type="button" data-action="comfy-toggle-live-preview" title="${esc(pickText("点击放大/缩小实时采样预览", "Click to expand/shrink live sampler preview"))}">
           <img src="${esc(lt.previewDataUrl)}" alt="Live K-Sampler" />
           <span class="comfy-live-badge">LIVE</span>
         </button>`
      : "";

    return `
      <section class="comfy-live-card is-${esc(lt.status)}" data-live-task="${esc(lt.taskId)}">
        <div class="comfy-live-head">
          <div class="comfy-live-title-group">
            <span class="comfy-live-dot ${isRunning ? "is-pulsing" : ""}"></span>
            <strong class="comfy-live-status">${esc(statusText)}</strong>
            ${step ? `<span class="comfy-live-step">${step.value}/${step.max} (${pct}%)</span>` : ""}
            ${lt.uploadReusedCount > 0 ? `<span class="comfy-reuse-badge" title="${esc(pickText("选区图像未变化，已复用上次上传结果", "Unchanged image reused without re-uploading"))}">♻ 复用</span>` : ""}
          </div>
          <div class="inline-actions">
            ${
              isRunning
                ? `<button class="mini-btn comfy-danger-btn" type="button" data-action="comfy-stop-active">${esc(pickText("中止", "Stop"))}</button>`
                : `<button class="mini-btn" type="button" data-action="comfy-dismiss-live" title="${esc(pickText("收起", "Dismiss"))}">×</button>`
            }
          </div>
        </div>
        ${
          isRunning
            ? `<div class="comfy-live-bar ${pct === null ? "is-indeterminate" : ""}"><span ${pct !== null ? `style="width:${pct}%"` : ""}></span></div>`
            : ""
        }
        ${isFailed && lt.message ? `<div class="comfy-live-error">${esc(lt.message)}</div>` : ""}
        ${previewHtml}
        ${timingsHtml}
      </section>
    `;
  }

  function renderWidgetControl(node, widget, pairedControlWidget = null) {
    const comfy = getComfyState();
    const nodeId = String(node.nodeId || node.id);
    const paramKey = `${nodeId}.${widget.name}`;
    const escapedKey = esc(paramKey);
    const cfg = widget.config || {};
    const currentValue = Object.prototype.hasOwnProperty.call(comfy.nodeValues, paramKey)
      ? comfy.nodeValues[paramKey]
      : widget.value;

    if (widget.isConnected) {
      const typeTag = cfg.typeName ? ` (${cfg.typeName})` : "";
      return `<div class="comfy-connected-pill" title="${esc(pickText("由工作流上游连线提供", "Provided by upstream node connection"))}">🔗 ${esc(pickText("已连接", "Connected"))}${esc(typeTag)}</div>`;
    }

    if (widget.isImageInput) {
      const asset = comfy.imageAssets[paramKey];
      const hasAsset = Boolean(asset && (asset.dataUrl || asset.uploadDataUrl || asset.base64 || asset.uploadBase64));
      const previewSrc = hasAsset
        ? (modules.workspace && typeof modules.workspace.getImageAssetPreviewSrc === "function"
            ? modules.workspace.getImageAssetPreviewSrc(asset)
            : asset.dataUrl || asset.uploadDataUrl)
        : "";
      const metaText = hasAsset
        ? formatImageAssetMeta(asset)
        : comfy.autoCaptureSelection
          ? pickText("未绑定 · 运行时按扩展档位自动抓 PS 选区", "Unbound · Auto-captures PS selection on Run")
          : pickText("点击「选区」「全图」或「本地」加载图像", "Click Selection, Full, or Local to load");
      const maskBadge = widget.isMaskInput
        ? `<span class="comfy-widget-badge">${esc(pickText("蒙版", "Mask"))}</span>`
        : node.isPsctMain
          ? `<span class="comfy-widget-badge is-main">${esc(pickText("起点", "Start"))}</span>`
          : "";
      const favCount = Array.isArray(comfy.favoriteRefImages) ? comfy.favoriteRefImages.length : 0;
      const showRefPicker = comfy.refPickerSlotKey === paramKey;

      return `
        <div class="comfy-image-slot ${hasAsset ? "is-filled" : ""}" data-comfy-drop-key="${escapedKey}" data-reference-slot="${escapedKey}" data-filled="${hasAsset}" data-mask="${Boolean(widget.isMaskInput)}" tabindex="0" role="group" aria-label="${esc(widget.name || paramKey)}" title="${pickText("Ctrl / Cmd + V 粘贴图片，或拖入任务/画廊缩略图", "Ctrl / Cmd + V to paste, or drag a task or gallery thumbnail here")}">
          <div class="comfy-image-slot-preview">
            ${
              hasAsset && previewSrc
                ? `<img src="${esc(previewSrc)}" alt="${esc(widget.name)}" />`
                : `<div class="comfy-image-slot-empty">${maskBadge}<span>${esc(widget.isMaskInput ? pickText("选区蒙版入口", "Mask Input") : pickText("图像输入口", "Image Input"))}</span></div>`
            }
          </div>
          <div class="comfy-image-slot-footer">
            <span class="comfy-image-slot-meta">${esc(metaText)}</span>
            <div class="inline-actions comfy-image-slot-actions">
              <button class="mini-btn" type="button" data-action="comfy-capture-image" data-comfy-key="${escapedKey}">${esc(hasAsset ? pickText("重抓", "Recap") : pickText("选区", "Select"))}</button>
              <button class="mini-btn" type="button" data-action="comfy-capture-full" data-comfy-key="${escapedKey}" title="${esc(pickText("忽略选区直接抓取整个画布", "Capture entire canvas"))}">${esc(pickText("全图", "Full"))}</button>
              <button class="mini-btn" type="button" data-action="comfy-local-image" data-comfy-key="${escapedKey}">${esc(pickText("本地", "Local"))}</button>
              <button class="mini-btn" type="button" data-action="comfy-favorite-image" data-comfy-key="${escapedKey}" ${hasAsset ? "" : "disabled"} title="${esc(pickText("收藏到参考图库（预设可引用）", "Save to favorite references"))}">★</button>
              <button class="mini-btn" type="button" data-action="comfy-clear-image" data-comfy-key="${escapedKey}" ${hasAsset ? "" : "disabled"}>${esc(pickText("清空", "Clear"))}</button>
              ${
                favCount > 0
                  ? `<button class="mini-btn ${showRefPicker ? "is-active" : ""}" type="button" data-action="comfy-toggle-ref-picker" data-comfy-key="${escapedKey}" title="${esc(pickText("从收藏参考图库选择", "Pick from favorites"))}">图库(${favCount})</button>`
                  : ""
              }
            </div>
          </div>
          ${
            showRefPicker && favCount > 0
              ? `<div class="comfy-ref-picker">
                  ${comfy.favoriteRefImages
                    .map(
                      (fav) => `
                        <div class="comfy-ref-thumb-wrap">
                          <button class="comfy-ref-thumb" type="button" data-action="comfy-pick-fav-ref" data-comfy-key="${escapedKey}" data-fav-id="${esc(fav.id)}" title="${esc(fav.name)}">
                            <img src="${esc(fav.dataUrl)}" alt="${esc(fav.name)}" />
                          </button>
                          <button class="comfy-ref-del" type="button" data-action="comfy-delete-fav-ref" data-fav-id="${esc(fav.id)}" title="${esc(pickText("移除收藏", "Delete"))}">×</button>
                        </div>
                      `
                    )
                    .join("")}
                </div>`
              : ""
          }
          <input type="file" accept="image/*" data-comfy-local-image="${escapedKey}" hidden />
        </div>
      `;
    }

    if (widget.name === "control_after_generate") {
      const labels = {
        fixed: pickText("固定", "fixed"),
        randomize: pickText("随机", "random"),
        increment: pickText("递增 +1", "inc +1"),
        decrement: pickText("递减 -1", "dec -1")
      };
      const cur = String(currentValue || "fixed");
      return `<select class="field-input comfy-field-input" data-comfy-param="${escapedKey}">${SEED_CONTROL_VALUES.map(
        (opt) => `<option value="${esc(opt)}" ${cur === opt ? "selected" : ""}>${esc(labels[opt] || opt)}</option>`
      ).join("")}</select>`;
    }

    if (widget.widgetType === "COMBO" && Array.isArray(cfg.options) && cfg.options.length > 0) {
      const options = cfg.options;
      const labels = Array.isArray(cfg.labels) ? cfg.labels : [];
      const isMultiple = Boolean(cfg.multiple);
      const selectedSet = new Set(
        isMultiple
          ? (Array.isArray(currentValue) ? currentValue : [currentValue]).map((v) => String(v ?? ""))
          : [String(currentValue ?? "")]
      );
      return `<select class="field-input comfy-field-input ${isMultiple ? "comfy-multi-select" : ""}" data-comfy-param="${escapedKey}" ${isMultiple ? "multiple" : ""}>${options
        .map((opt, idx) => {
          const val = String(opt ?? "");
          const lbl = labels[idx] !== undefined ? String(labels[idx]) : val;
          return `<option value="${esc(val)}" ${selectedSet.has(val) ? "selected" : ""}>${esc(lbl)}</option>`;
        })
        .join("")}</select>`;
    }

    if (widget.widgetType === "BOOL") {
      const checked = currentValue === true || String(currentValue).toLowerCase() === "true" || String(currentValue) === "1";
      return `<label class="checkbox-line comfy-bool-toggle"><input type="checkbox" data-comfy-param="${escapedKey}" ${checked ? "checked" : ""} /><span>${esc(checked ? pickText("已开启", "Enabled") : pickText("已关闭", "Disabled"))}</span></label>`;
    }

    if (widget.isSeed) {
      const ctrlKey = `${nodeId}.control_after_generate`;
      const ctrlVal = Object.prototype.hasOwnProperty.call(comfy.nodeValues, ctrlKey)
        ? String(comfy.nodeValues[ctrlKey] || "fixed")
        : String((pairedControlWidget && pairedControlWidget.value) || "fixed");
      const ctrlLabels = {
        fixed: pickText("固定", "Fixed"),
        randomize: pickText("随机", "Rand"),
        increment: pickText("+1", "+1"),
        decrement: pickText("-1", "-1")
      };
      return `
        <div class="comfy-seed-row">
          <input class="field-input comfy-field-input" type="number" step="1" data-comfy-param="${escapedKey}" data-comfy-type="INT" value="${esc(String(currentValue ?? 0))}" />
          <button class="mini-btn comfy-seed-rand-btn" type="button" data-action="comfy-randomize-seed" data-comfy-key="${escapedKey}" title="${esc(pickText("生成随机种子", "Randomize seed"))}">🎲</button>
          <select class="field-input comfy-seed-mode-select" data-comfy-param="${esc(ctrlKey)}" title="${esc(pickText("运行后种子控制", "Control after generate"))}">
            ${SEED_CONTROL_VALUES.map((opt) => `<option value="${esc(opt)}" ${ctrlVal === opt ? "selected" : ""}>${esc(ctrlLabels[opt] || opt)}</option>`).join("")}
          </select>
        </div>
      `;
    }

    if (widget.widgetType === "INT" || widget.widgetType === "FLOAT") {
      const step = cfg.step !== undefined ? cfg.step : widget.widgetType === "INT" ? 1 : 0.01;
      const hasMin = cfg.min != null && cfg.min !== "" && Number.isFinite(Number(cfg.min));
      const hasMax = cfg.max != null && cfg.max !== "" && Number.isFinite(Number(cfg.max));
      const minNum = hasMin ? Number(cfg.min) : 0;
      const maxNum = hasMax ? Number(cfg.max) : 100;
      const minAttr = hasMin ? `min="${esc(String(minNum))}"` : "";
      const maxAttr = hasMax ? `max="${esc(String(maxNum))}"` : "";
      const isDimWidth = widget.widgetType === "INT" && /^width$/i.test(widget.name);
      const isDimHeight = widget.widgetType === "INT" && /^height$/i.test(widget.name);

      if (isDimWidth || isDimHeight) {
        return `
          <div class="comfy-dim-row">
            <input class="field-input comfy-field-input" type="number" ${minAttr} ${maxAttr} step="${esc(String(step))}" data-comfy-param="${escapedKey}" data-comfy-type="INT" value="${esc(String(currentValue ?? ""))}" />
            <button class="mini-btn comfy-dim-fill-btn" type="button" data-action="comfy-fill-doc-dim" data-comfy-key="${escapedKey}" data-dim-axis="${isDimHeight ? "height" : "width"}" title="${esc(pickText("设为当前 PS 选区/文档尺寸", "Fill from active PS selection/document"))}">${esc(isDimHeight ? pickText("文档H", "Doc H") : pickText("文档W", "Doc W"))}</button>
          </div>
        `;
      }

      const showSlider = hasMin && hasMax && maxNum > minNum && (maxNum - minNum) <= 200;
      if (showSlider) {
        const numericVal = Number.isFinite(Number(currentValue)) ? Number(currentValue) : minNum;
        return `
          <div class="comfy-slider-row">
            <input class="comfy-range-input" type="range" min="${esc(String(minNum))}" max="${esc(String(maxNum))}" step="${esc(String(step))}" value="${esc(String(numericVal))}" data-comfy-slider="${escapedKey}" />
            <input class="field-input comfy-field-input comfy-slider-num" type="number" ${minAttr} ${maxAttr} step="${esc(String(step))}" data-comfy-param="${escapedKey}" data-comfy-type="${esc(widget.widgetType)}" value="${esc(String(currentValue ?? ""))}" />
          </div>
        `;
      }

      return `<input class="field-input comfy-field-input" type="number" ${minAttr} ${maxAttr} step="${esc(String(step))}" data-comfy-param="${escapedKey}" data-comfy-type="${esc(widget.widgetType)}" value="${esc(String(currentValue ?? ""))}" />`;
    }

    const isPromptTextarea =
      isComfyPromptWidget(node, widget) ||
      cfg.multiline ||
      /prompt|text|caption|positive|negative|clip/i.test(`${node.type || ""} ${widget.name || ""}`) ||
      String(currentValue || "").length > 60;

    if (isPromptTextarea) {
      const fxMod = modules.thirdPartyEffects;
      const fxBtn = fxMod && typeof fxMod.renderPromptToolbarButton === "function"
        ? fxMod.renderPromptToolbarButton(paramKey, { engine: "comfyui" })
        : "";
      const fxDeck = fxMod && typeof fxMod.renderInlinePromptDeck === "function"
        ? fxMod.renderInlinePromptDeck(paramKey, { engine: "comfyui", showQuickBarWhenEmpty: false })
        : { html: "", hideTextarea: false };
      const recentCount = modules.promptHistory && typeof modules.promptHistory.getItems === "function"
        ? modules.promptHistory.getItems().length
        : 0;
      const recentBtn = recentCount > 0
        ? `<button class="mini-btn comfy-recent-prompt-btn" type="button" data-action="comfy-toggle-recent-prompts" data-comfy-key="${escapedKey}" title="${esc(pickText("填入最近使用过的提示词", "Insert from recent prompts"))}">${esc(pickText("最近", "Recent"))}</button>`
        : "";
      const presetBtn = `<button class="mini-btn template-trigger-btn" type="button" data-action="comfy-open-prompt-presets" data-comfy-key="${escapedKey}" title="${esc(pickText("从提示词预设库插入内容", "Insert from prompt presets"))}">${esc(pickText("预设", "Presets"))}</button>`;
      const showRecentPanel = comfy._openRecentPromptKey === paramKey && recentCount > 0;
      const recentListHtml = showRecentPanel
        ? `<div class="comfy-recent-prompt-list">${modules.promptHistory
            .getCandidates(paramKey, comfy.currentWorkflowKey, 8)
            .map((item) => {
              const snippet = String(item.content || "").replace(/\s+/g, " ").trim();
              return `<button class="comfy-recent-prompt-item" type="button" data-action="comfy-apply-recent-prompt" data-comfy-key="${escapedKey}" data-history-id="${esc(item.id)}" title="${esc(item.content)}">${esc(snippet.slice(0, 96))}${snippet.length > 96 ? "…" : ""}</button>`;
            })
            .join("")}</div>`
        : "";

      return `
        <div class="comfy-prompt-wrap">
          ${fxBtn || recentBtn || presetBtn ? `<div class="comfy-prompt-toolbar">${fxBtn}${presetBtn}${recentBtn}</div>` : ""}
          ${recentListHtml}
          ${fxDeck.html}
          <textarea class="field-input field-textarea comfy-field-textarea" rows="3" data-comfy-param="${escapedKey}" placeholder="${esc(cfg.placeholder || "")}" ${fxDeck.hideTextarea ? "hidden" : ""}>${esc(String(currentValue ?? ""))}</textarea>
        </div>
      `;
    }

    return `<input class="field-input comfy-field-input" type="text" data-comfy-param="${escapedKey}" placeholder="${esc(cfg.placeholder || "")}" value="${esc(String(currentValue ?? ""))}" />`;
  }

  function renderNodeCard(node) {
    const comfy = getComfyState();
    const nodeId = String(node.nodeId || node.id);
    const title = getFriendlyComfyNodeTitle(node);
    const typeName = String(node.type || "");
    const collapsed = isNodeCollapsed(node);
    const ignored = isNodeIgnored(nodeId);
    const rawWidgets = (Array.isArray(node.widgets) ? node.widgets : []).filter((w) => {
      if (!w) return false;
      if (w.isConnected && !comfy.showAllNodes) return false;
      return true;
    });

    // Pair `control_after_generate` into its preceding seed widget so it takes 1 compact row!
    const hasSeedWidget = rawWidgets.some((w) => w.isSeed);
    const pairedControl = hasSeedWidget ? rawWidgets.find((w) => w.name === "control_after_generate") : null;
    const widgets = pairedControl
      ? rawWidgets.filter((w) => w !== pairedControl)
      : rawWidgets;

    if (widgets.length === 0) return "";

    const roleBadge = node.isPsctMain
      ? html`<span class="comfy-node-role-badge is-start">${pickText("起点", "Start")}</span>`
      : node.isPsctExposed
        ? html`<span class="comfy-node-role-badge is-psct">PSCT</span>`
        : "";

    const widgetRows = widgets
      .map((w) => {
        const fullWidth =
          w.isImageInput ||
          w.isSeed ||
          isComfyPromptWidget(node, w) ||
          (w.widgetType === "STRING" &&
            (w.config?.multiline || /prompt|text|caption/i.test(`${node.type || ""} ${w.name || ""}`)));
        const zhLabel = w.label && w.label !== w.name
          ? w.label
          : localizeComfyParamName(w.name, comfy.paramTranslations);
        const labelTooltip = w.config?.tooltip
          ? `${w.name}: ${w.config.tooltip}`
          : `${nodeId}.${w.name}`;
        return html`
          <div class="comfy-widget-row ${fullWidth ? "is-stacked" : ""}">
            <label class="comfy-widget-label" title="${labelTooltip}">
              <span>${zhLabel}</span>
              ${zhLabel !== w.name ? trustedHtml(html`<small class="comfy-widget-raw-key">${w.name}</small>`) : ""}
            </label>
            <div class="comfy-widget-control">${trustedHtml(renderWidgetControl(node, w, w.isSeed ? pairedControl : null))}</div>
          </div>
        `;
      })
      .join("");

    return html`
      <article class="comfy-node-card ${collapsed ? "is-collapsed" : ""} ${ignored ? "is-ignored" : ""}" data-comfy-node-id="${nodeId}">
        <header class="comfy-node-header" draggable="true" data-comfy-drag-node="${nodeId}" title="${pickText("点击折叠/展开，拖动调整节点顺序", "Click to fold/unfold, drag to reorder")}">
          <span class="comfy-node-grip" aria-hidden="true">⋮⋮</span>
          ${trustedHtml(roleBadge)}
          <span class="comfy-node-title">${title}</span>
          <span class="comfy-node-meta">#${nodeId}${typeName && typeName !== title ? ` · ${typeName}` : ""}</span>
          <button class="comfy-node-ignore-btn ${ignored ? "is-active" : ""}" type="button" data-action="comfy-toggle-ignore-node" data-comfy-node-id="${nodeId}" title="${ignored ? pickText("已忽略此节点（不应用编辑参数，点击恢复）", "Ignored (keeps workflow default; click to enable)") : pickText("忽略此节点（不应用编辑参数）", "Ignore this node's edits")}">${ignored ? pickText("已忽略", "Ignored") : pickText("忽略", "Ignore")}</button>
          <button class="comfy-node-toggle-btn" type="button" data-action="comfy-toggle-node" data-comfy-node-id="${nodeId}" aria-expanded="${collapsed ? "false" : "true"}">${collapsed ? "▸" : "▾"}</button>
        </header>
        <div class="comfy-node-body" ${collapsed ? "hidden" : ""}>
          ${trustedHtml(widgetRows)}
        </div>
      </article>
    `;
  }

  function renderResultGallery() {
    const comfy = getComfyState();
    const results = Array.isArray(comfy.results) ? comfy.results : [];
    if (results.length === 0) return "";

    const idx = Math.max(0, Math.min(results.length - 1, Number(comfy.resultIndex) || 0));
    comfy.resultIndex = idx;
    const current = results[idx];
    const src = current.dataUrl || current.outputUrl || "";

    return `
      <section class="comfy-gallery-card">
        <div class="comfy-gallery-head">
          <span class="comfy-section-title">${esc(pickText("生成结果图库", "Result Gallery"))} (${results.length})</span>
          <div class="inline-actions">
            ${
              results.length > 1
                ? `<button class="mini-btn" type="button" data-action="comfy-prev-result" title="${esc(pickText("上一张", "Previous"))}">‹</button>
                   <button class="mini-btn" type="button" data-action="comfy-next-result" title="${esc(pickText("下一张", "Next"))}">›</button>`
                : ""
            }
            <button class="mini-btn" type="button" data-action="comfy-clear-results">${esc(pickText("清空", "Clear"))}</button>
          </div>
        </div>
        <div class="comfy-gallery-stage ${comfy.galleryExpanded ? "is-expanded" : ""}" data-action="comfy-toggle-gallery-zoom" title="${esc(pickText("点击放大/缩小预览", "Click to toggle preview size"))}">
          ${src ? `<img src="${esc(src)}" alt="${esc(current.filename || "ComfyUI Result")}" />` : ""}
          <div class="comfy-gallery-caption">
            <span>${idx + 1} / ${results.length} · ${esc(current.filename || "result.png")}${current.returned ? ` · ${esc(pickText("已贴回", "Placed"))}` : ""}</span>
          </div>
        </div>
        <div class="comfy-gallery-actions">
          <button class="mini-btn comfy-gallery-primary-btn" type="button" data-action="comfy-return-current">${esc(pickText("贴回原选区", "Place to Source"))}</button>
          <button class="mini-btn" type="button" data-action="comfy-return-current-doc">${esc(pickText("贴到当前文档", "Place Active Doc"))}</button>
          ${results.length > 1 ? `<button class="mini-btn" type="button" data-action="comfy-return-all">${esc(pickText("贴回全部", "Place All"))}</button>` : ""}
          <button class="mini-btn" type="button" data-action="comfy-save-current">${esc(pickText("保存", "Save"))}</button>
          <button class="mini-btn" type="button" data-action="comfy-delete-result">${esc(pickText("删", "Del"))}</button>
        </div>
        ${
          results.length > 1
            ? `<div class="comfy-gallery-thumbs">${results
                .map(
                  (item, i) =>
                    `<button class="comfy-gallery-thumb ${i === idx ? "is-selected" : ""}" type="button" data-action="comfy-select-result" data-comfy-result-index="${i}"><img src="${esc(item.dataUrl || item.outputUrl || "")}" alt="${i + 1}" /></button>`
                )
                .join("")}</div>`
            : ""
        }
      </section>
    `;
  }

  function renderMeta() {
    const comfy = getComfyState();
    const activeServer = getActiveServerProfile();
    const hostLabel = activeServer && activeServer.label
      ? `${activeServer.label} (${getServerHostLabel(comfy.url)})`
      : getServerHostLabel(comfy.url);
    const statusClass = comfy.connecting ? "is-pending" : comfy.connected ? "is-connected" : "is-disconnected";
    const statusText = comfy.connecting
      ? pickText("连接中...", "Connecting...")
      : comfy.connected
        ? comfy.psctV2 && comfy.psctV2.available
          ? "PSCT V2"
          : pickText("已连接", "Connected")
        : pickText("未连接", "Disconnected");
    const subParts = [hostLabel];
    if (comfy.currentWorkflowName) subParts.push(comfy.currentWorkflowName);

    return `
      <div class="workspace-app-summary workspace-comfy-summary">
        <div class="workspace-comfy-copy">
          <div class="workspace-app-name">${esc(pickText("ComfyUI 桥接", "ComfyUI Bridge"))}</div>
          <span class="workspace-quick-count">${esc(subParts.join(" · "))}</span>
        </div>
        <span class="comfy-status-pill ${statusClass}">${esc(statusText)}</span>
      </div>
    `;
  }

  function renderServerManagerDrawer() {
    const comfy = getComfyState();
    if (!comfy.serverManagerOpen) return "";
    const active = getActiveServerProfile();
    const canDelete = Array.isArray(comfy.servers) && comfy.servers.length > 1;
    return `
      <div class="comfy-server-drawer">
        <div class="comfy-server-drawer-grid">
          <label class="comfy-drawer-field">
            <span>${esc(pickText("服务器地址", "Server URL"))}</span>
            <input id="comfyServerUrlInput" class="field-input comfy-field-input" type="text" value="${esc(active.url)}" placeholder="http://127.0.0.1:8188" />
          </label>
          <label class="comfy-drawer-field">
            <span>${esc(pickText("备注名称", "Label"))}</span>
            <input id="comfyServerLabelInput" class="field-input comfy-field-input" type="text" value="${esc(active.label || "")}" placeholder="${esc(pickText("如：本机 4090 / 局域网", "e.g. Local 4090"))}" />
          </label>
          <label class="comfy-drawer-field is-full">
            <span>${esc(pickText("独立 API Key（comfy.org 节点，如 Nano Banana Pro）", "Server API Key (comfy.org API nodes)"))}</span>
            <input id="comfyServerApiKeyInput" class="field-input comfy-field-input" type="password" autocomplete="off" value="${esc(active.apiKey || "")}" placeholder="${esc(pickText("可选 · 仅对该服务器生效", "Optional · per-server key"))}" />
          </label>
        </div>
        <div class="comfy-server-drawer-actions">
          <button class="mini-btn comfy-gallery-primary-btn" type="button" data-action="comfy-save-server">${esc(pickText("保存并连接", "Save & Connect"))}</button>
          <button class="mini-btn" type="button" data-action="comfy-add-server">${esc(pickText("新增服务器", "Add New"))}</button>
          ${canDelete ? `<button class="mini-btn comfy-danger-btn" type="button" data-action="comfy-delete-server">${esc(pickText("删除当前", "Delete"))}</button>` : ""}
          <button class="mini-btn" type="button" data-action="comfy-restart-server" ${!comfy.connected ? "disabled" : ""} title="${esc(pickText("重启 ComfyUI 服务器（需 ComfyUI-Manager）", "Restart ComfyUI server"))}" >${esc(pickText("重启服务", "Restart"))}</button>
        </div>
      </div>
    `;
  }

  function renderPanel(section = "") {
    const comfy = getComfyState();
    const servers = normalizeComfyServerList(comfy.servers, comfy.url);
    comfy.servers = servers;
    const activeServer = getActiveServerProfile();

    const categories = groupWorkflowsByCategory(comfy.workflows, comfy.localWorkflows, comfy.psctCategories);
    const activeCategory = comfy.selectedCategory === "__all__" || categories.some((c) => c.name === comfy.selectedCategory)
      ? comfy.selectedCategory
      : "__all__";
    const wfFilter = String(comfy.workflowSearch || "").trim().toLowerCase();

    const filteredCategories = categories
      .filter((cat) => activeCategory === "__all__" || cat.name === activeCategory)
      .map((cat) => ({
        ...cat,
        workflows: cat.workflows.filter(
          (wf) =>
            !wfFilter ||
            wf.name.toLowerCase().includes(wfFilter) ||
            cat.name.toLowerCase().includes(wfFilter)
        )
      }))
      .filter((cat) => cat.workflows.length > 0);

    const totalWorkflows = categories.reduce((sum, cat) => sum + cat.workflows.length, 0);
    const isLocalSelected = String(comfy.currentWorkflowKey || "").startsWith("local:");
    const { visible: visibleNodes, totalCount, keyCount } = getVisibleNodes();
    const presetsMap = getWorkflowPresetsMap();
    const presetNames = Object.keys(presetsMap);
    const activeMeta = comfy.currentWorkflowMeta;
    const activeExpansion = getSelectionExpansionPreset(comfy.selectionExpansion).id;

    const workflowOptionsHtml = filteredCategories
      .map((cat) => {
        const opts = cat.workflows
          .map((wf) => {
            const prefix = wf.source === "local" ? "📁 " : wf.source === "psct" ? "✦ " : "";
            const staleMark = wf.stale ? " ⚠" : "";
            return `<option value="${esc(wf.key)}" ${comfy.currentWorkflowKey === wf.key ? "selected" : ""}>${esc(`${prefix}${wf.name}${staleMark}`)}</option>`;
          })
          .join("");
        return `<optgroup label="${esc(cat.name)} (${cat.workflows.length})">${opts}</optgroup>`;
      })
      .join("");

    if (section === "workflows") return workflowOptionsHtml;
    const categoryPillsHtml = categories.length > 1
      ? `<div class="comfy-category-pills" role="tablist">
           <button class="comfy-cat-pill ${activeCategory === "__all__" ? "is-active" : ""}" type="button" data-action="comfy-select-category" data-category="__all__">${esc(pickText("全部", "All"))} (${totalWorkflows})</button>
           ${categories
             .map(
               (cat) => `<button class="comfy-cat-pill ${activeCategory === cat.name ? "is-active" : ""}" type="button" data-action="comfy-select-category" data-category="${esc(cat.name)}">${esc(cat.name)} (${cat.workflows.length})</button>`
             )
             .join("")}
         </div>`
      : "";

    const tipBannerHtml = activeMeta && activeMeta.tip
      ? html`<div class="comfy-tip-banner">💡 ${activeMeta.tip}</div>`
      : "";

    const presetBarHtml = comfy.currentWorkflow
      ? `<div class="comfy-preset-bar">
           <select id="comfyPresetSelect" class="field-input comfy-preset-select" title="${esc(pickText("参数预设（可保存参数、忽略状态与收藏参考图）", "Parameter presets"))}">
             <option value="" ${!comfy.activePresetName ? "selected" : ""}>${esc(pickText("默认预设（工作流原值）", "Default (Workflow Values)"))}</option>
             ${presetNames
               .map((pName) => `<option value="${esc(pName)}" ${comfy.activePresetName === pName ? "selected" : ""}>★ ${esc(pName)}</option>`)
               .join("")}
           </select>
           <button class="mini-btn" type="button" data-action="comfy-open-save-preset" title="${esc(pickText("将当前参数保存为预设", "Save current params as preset"))}">${esc(pickText("+预设", "+Save"))}</button>
           ${
             comfy.activePresetName
               ? `<button class="mini-btn comfy-danger-btn" type="button" data-action="comfy-delete-preset" title="${esc(pickText("删除当前预设", "Delete preset"))}">${esc(pickText("删", "Del"))}</button>`
               : ""
           }
           <button class="mini-btn" type="button" data-action="comfy-reset-defaults" title="${esc(pickText("重置为工作流原始默认参数", "Reset to workflow defaults"))}">↺</button>
         </div>
         ${
           comfy.presetSaveOpen
             ? `<div class="comfy-preset-save-row">
                  <input id="comfyPresetNameInput" class="field-input comfy-field-input" type="text" maxlength="32" value="${esc(comfy.activePresetName || "")}" placeholder="${esc(pickText("输入预设名称...", "Preset name..."))}" />
                  <button class="mini-btn comfy-gallery-primary-btn" type="button" data-action="comfy-confirm-save-preset">${esc(pickText("保存", "Save"))}</button>
                  <button class="mini-btn" type="button" data-action="comfy-cancel-save-preset">${esc(pickText("取消", "Cancel"))}</button>
                </div>`
             : ""
         }`
      : "";

    const nodesHtml = !comfy.currentWorkflow
      ? `<div class="empty-panel comfy-empty-state">
           <h4>${esc(pickText("选择或导入 ComfyUI 工作流", "Select or Import a ComfyUI Workflow"))}</h4>
           <p>${esc(pickText("兼容标准 ComfyUI 工作流（含子图）与 Ps-Comfy-TiHeaveN V2（.psapi）；支持实时 K 采样预览、参数预设、多服务器独立 API Key 与选区复用加速。", "Supports standard ComfyUI (incl. subgraphs) & PSCT V2 (.psapi) with live K-Sampler preview, presets, per-server API keys, and upload reuse."))}</p>
         </div>`
      : visibleNodes.length === 0
        ? `<div class="empty-panel comfy-empty-state">
             <h4>${esc(pickText("未找到匹配的节点参数", "No matching node parameters"))}</h4>
             <p>${esc(totalCount > 0 ? pickText("可切换「全部」或清空搜索词查看全部 {total} 个节点。", "Switch to All or clear filter to inspect all {total} nodes.", { total: totalCount }) : pickText("该工作流没有暴露可编辑参数，仍可直接运行。", "This workflow has no editable widgets, but you can still run it."))}</p>
           </div>`
        : `<div class="comfy-nodes-list">${visibleNodes.map(renderNodeCard).join("")}</div>`;
    if (section === "nodes") return { nodesHtml, count: visibleNodes.length };

    return `
      <div class="comfy-bridge-panel">
        <section class="comfy-section comfy-connection-section">
          <div class="comfy-connection-row">
            <select id="comfyServerSelect" class="field-input comfy-server-select" title="${esc(pickText("切换 ComfyUI 服务器", "Switch ComfyUI server"))}">
              ${servers
                .map((srv) => {
                  const lbl = srv.label ? `${srv.label} · ${getServerHostLabel(srv.url)}` : getServerHostLabel(srv.url);
                  const keyBadge = srv.apiKey ? " 🔑" : "";
                  return `<option value="${esc(srv.url)}" ${srv.url.toLowerCase() === activeServer.url.toLowerCase() ? "selected" : ""}>${esc(lbl + keyBadge)}</option>`;
                })
                .join("")}
            </select>
            <button class="mini-btn comfy-connect-btn" type="button" data-action="comfy-connect" ${comfy.connecting ? "disabled" : ""}>
              ${esc(comfy.connecting ? "..." : comfy.connected ? pickText("重连", "Sync") : pickText("连接", "Conn"))}
            </button>
            <button class="mini-btn ${comfy.serverManagerOpen ? "is-active" : ""}" type="button" data-action="comfy-toggle-server-manager" title="${esc(pickText("服务器与 API Key 设置", "Server & API Key settings"))}">⚙</button>
          </div>
          <div class="comfy-quick-server-bar">
            <button class="mini-btn" type="button" data-action="comfy-free-memory" ${!comfy.connected ? "disabled" : ""} title="${esc(pickText("卸载模型并释放 ComfyUI 显存/内存缓存", "Unload models & free VRAM/RAM"))}">${esc(pickText("释放显存", "Free VRAM"))}</button>
            <button class="mini-btn" type="button" data-action="comfy-clear-queue" ${!comfy.connected ? "disabled" : ""} title="${esc(pickText("中止当前任务并清空服务器所有队列", "Interrupt & clear all server queues"))}">${esc(pickText("清队列", "Stop All"))}</button>
            <button class="mini-btn" type="button" data-action="comfy-open-web" title="${esc(pickText("在默认浏览器中打开 ComfyUI 网页端", "Open ComfyUI in browser"))}">${esc(pickText("打开网页", "Web UI"))}</button>
            <button class="mini-btn" type="button" data-action="comfy-refresh-stats" ${!comfy.connected ? "disabled" : ""} title="${esc(pickText("刷新显存与队列状态", "Refresh hardware & queue stats"))}">↻</button>
          </div>
          ${renderServerManagerDrawer()}
          <div id="comfyStatsStripMount">${renderStatsStripInner()}</div>
        </section>

        <div id="comfyLiveTaskMount">${renderLiveTaskCard()}</div>

        <section class="comfy-section comfy-workflow-section">
          ${categoryPillsHtml}
          <div class="comfy-workflow-select-row">
            <select id="comfyWorkflowSelect" class="field-input comfy-workflow-select" data-action="comfy-select-workflow">
              <option value="">-- ${esc(pickText("选择工作流", "Select Workflow"))} (${totalWorkflows}) --</option>
              ${workflowOptionsHtml}
            </select>
            <button class="mini-btn" type="button" data-action="comfy-refresh-workflows" ${comfy.loadingWorkflows ? "disabled" : ""} title="${esc(pickText("无感刷新工作流（保留当前已改参数）", "Seamless refresh (keeps current edits)"))}">
              ${esc(comfy.loadingWorkflows ? "..." : pickText("刷新", "Refresh"))}
            </button>
          </div>
          <div class="comfy-workflow-tools">
            <button class="mini-btn" type="button" data-action="comfy-import-workflow">${esc(pickText("导入 JSON/PNG/PSAPI", "Import"))}</button>
            ${
              isLocalSelected
                ? `<button class="mini-btn comfy-danger-btn" type="button" data-action="comfy-delete-local-workflow">${esc(pickText("删本地", "Remove"))}</button>`
                : ""
            }
            ${
              totalWorkflows > 6
                ? `<input id="comfyWorkflowSearchInput" class="field-input comfy-inline-search" type="search" value="${esc(comfy.workflowSearch || "")}" placeholder="${esc(pickText("筛选工作流...", "Filter..."))}" />`
                : ""
            }
            <input id="comfyLocalWorkflowFileInput" type="file" accept=".json,.png,.psapi,application/json,image/png" hidden />
          </div>
          ${tipBannerHtml}
          ${presetBarHtml}
          <div class="comfy-selection-expansion-bar">
            <span class="comfy-expansion-label" title="${esc(pickText("局部重绘时自动向外扩展选区上下文范围，提高参考一致性", "Expand selection context boundary for better inpainting consistency"))}">${esc(pickText("选区扩展", "Expand"))}</span>
            <div class="comfy-expansion-group" role="group">
              ${SELECTION_EXPANSION_PRESETS.map(
                (p) => `<button class="comfy-exp-btn ${activeExpansion === p.id ? "is-active" : ""}" type="button" data-action="comfy-set-expansion" data-expansion="${esc(p.id)}" title="${esc(p.ignoreSelection ? pickText("忽略选区直接抓取整张画布", "Capture entire canvas") : pickText("向外扩展 {px}px", "Expand {px}px", { px: p.padding }))}">${esc(pickText(p.labelZh, p.labelEn))}</button>`
              ).join("")}
            </div>
          </div>
          <div class="comfy-options-strip">
            <label class="comfy-option-check" title="${esc(pickText("未手动绑定图片的图像节点，运行时自动抓取当前 PS 选区（未变化时自动复用上次上传）", "Auto-capture active PS selection into unbound image nodes (deduplicated)")) }">
              <input type="checkbox" data-comfy-option="autoCaptureSelection" ${comfy.autoCaptureSelection ? "checked" : ""} />
              <span>${esc(pickText("自动抓选区", "Auto Capture"))}</span>
            </label>
            <label class="comfy-option-check" title="${esc(pickText("生成完成后自动按原选区贴回 Photoshop（不规则选区保留轮廓蒙版，不自动绑定对齐校色）", "Automatically place generated outputs back into Photoshop (irregular selection preserves its mask without auto Blend Match)"))}">
              <input type="checkbox" data-comfy-option="autoReturnToPhotoshop" ${comfy.autoReturnToPhotoshop ? "checked" : ""} />
              <span>${esc(pickText("自动贴回", "Auto Place"))}</span>
            </label>
            <label class="comfy-option-check" title="${esc(pickText("默认优先下载 SaveImage / 终点输出；勾选后同时下载 PreviewImage 临时预览图", "Include temporary PreviewImage outputs"))}">
              <input type="checkbox" data-comfy-option="includeTempOutputs" ${comfy.includeTempOutputs ? "checked" : ""} />
              <span>${esc(pickText("含预览图", "Include Temp"))}</span>
            </label>
          </div>
        </section>

        ${
          comfy.currentWorkflow
            ? `<section class="comfy-section comfy-params-section">
                 <div class="comfy-params-toolbar">
                   <span class="comfy-section-title">${esc(pickText("开放参数", "Parameters"))} (<span id="comfyFilteredNodeCount">${visibleNodes.length}</span>/${totalCount})</span>
                   <div class="comfy-params-toolbar-right">
                     ${
                       keyCount > 0 && keyCount < totalCount
                         ? `<div class="comfy-mode-switch" role="group">
                              <button class="mini-btn ${!comfy.showAllNodes ? "is-active" : ""}" type="button" data-action="comfy-nodes-mode" data-mode="key">${esc(pickText("开放", "Key"))}</button>
                              <button class="mini-btn ${comfy.showAllNodes ? "is-active" : ""}" type="button" data-action="comfy-nodes-mode" data-mode="all">${esc(pickText("全部", "All"))}</button>
                            </div>`
                         : ""
                     }
                     ${
                       totalCount > 3
                         ? `<input id="comfyNodeSearchInput" class="field-input comfy-inline-search" type="search" value="${esc(comfy.nodeSearch || "")}" placeholder="${esc(pickText("搜节点/参数...", "Search..."))}" />`
                         : ""
                     }
                   </div>
                 </div>
                 <div id="comfyFilteredNodes">${nodesHtml}</div>
               </section>`
            : `<section class="comfy-section comfy-params-section">${nodesHtml}</section>`
        }

        ${renderResultGallery()}
      </div>
    `;
  }

  async function buildComfyRunPayload() {
    const comfy = getComfyState();
    if (!comfy.currentWorkflow) {
      throw new Error(pickText("请先选择或导入一个 ComfyUI 工作流", "Please select or import a ComfyUI workflow first"));
    }
    if (!modules.runtime.isPluginRuntime()) {
      throw new Error(pickText("浏览器预览模式下无法运行 ComfyUI 任务", "Cannot run ComfyUI tasks in browser preview"));
    }

    const activeServer = getActiveServerProfile();
    const ignoredMap = getIgnoredNodesMap();
    const ignoredNodeIds = Object.keys(ignoredMap).filter((id) => ignoredMap[id]);

    const boundImages = {};
    let sourceDocument = null;
    const imageNodes = (comfy.currentNodes || []).flatMap((node) =>
      (node.widgets || [])
        .filter((w) => w && w.isImageInput)
        .map((w) => ({
          key: `${node.nodeId || node.id}.${w.name}`,
          nodeId: String(node.nodeId || node.id),
          widgetName: String(w.name || "image"),
          isMask: Boolean(w.isMaskInput),
          isMain: Boolean(node.isPsctMain)
        }))
    );

    const hasAssetBinary = (asset) => Boolean(
      asset && (
        String(asset.uploadDataUrl || "").trim() ||
        String(asset.dataUrl || "").trim() ||
        String(asset.uploadBase64 || "").trim() ||
        String(asset.base64 || "").trim()
      )
    );

    for (const slot of imageNodes) {
      const asset = comfy.imageAssets[slot.key];
      if (hasAssetBinary(asset)) {
        boundImages[slot.key] = {
          dataUrl: String(asset.uploadDataUrl || asset.dataUrl || "").trim(),
          base64: String(asset.uploadBase64 || asset.base64 || "").trim(),
          mimeType: asset.uploadMimeType || asset.mimeType || "image/png",
          filename: asset.name || "ps_input.png"
        };
        if (!sourceDocument && asset.source !== "local-file" && asset.source !== "favorite" && asset.document) {
          sourceDocument = {
            ...asset.document,
            documentId: Number(asset.documentId || asset.document.documentId) || 0,
            selectionBounds: asset.selectionBounds || asset.document.selectionBounds || null,
            contextBounds: asset.contextBounds || null,
            generativeFill:
              asset.selectionMask && modules.selectionMask && typeof modules.selectionMask.toGenerativeFillMeta === "function"
                ? modules.selectionMask.toGenerativeFillMeta(asset)
                : undefined
          };
        }
      }
    }

    // Auto-capture from Photoshop if workflow has unbound image inputs and autoCaptureSelection is enabled
    const hasImageInputs = detectWorkflowHasImageInputs(comfy.currentWorkflow, comfy.currentNodes);
    const mainSlot = imageNodes.find((s) => s.isMain);
    const nonMaskSlots = imageNodes.filter((s) => !s.isMask);
    const hasAnyBoundNonMask = nonMaskSlots.some((s) => Boolean(boundImages[s.key]));
    const hasUnboundMask = imageNodes.some((s) => s.isMask && !boundImages[s.key]);
    const needsFallbackImage = hasImageInputs && (
      mainSlot
        ? !boundImages[mainSlot.key]
        : imageNodes.length === 0 || !hasAnyBoundNonMask
    );
    const needsAutoCapture = needsFallbackImage || (hasImageInputs && hasUnboundMask);

    let fallbackImage = null;
    let fallbackMask = null;

    if (needsAutoCapture && comfy.autoCaptureSelection) {
      try {
        const captured = await modules.workspace.captureCurrentDocumentImage(getCaptureOptionsFromPreset(false));
        if (hasAssetBinary(captured)) {
          if (needsFallbackImage) {
            fallbackImage = {
              dataUrl: String(captured.uploadDataUrl || captured.dataUrl || "").trim(),
              base64: String(captured.uploadBase64 || captured.base64 || "").trim(),
              mimeType: captured.uploadMimeType || captured.mimeType || "image/jpeg",
              filename: "pixelrunner_ps_selection.jpg"
            };
          }
          if (captured.selectionMask && captured.selectionMask.placementMaskDataUrl) {
            fallbackMask = {
              dataUrl: captured.selectionMask.placementMaskDataUrl,
              mimeType: "image/png",
              filename: "pixelrunner_ps_mask.png"
            };
          }
          if (!sourceDocument) {
            sourceDocument = {
              ...(captured.document || {}),
              hasActiveDocument: true,
              documentId: Number(captured.documentId || (captured.document && captured.document.documentId)) || 0,
              selectionBounds: captured.selectionBounds || (captured.document && captured.document.selectionBounds) || null,
              contextBounds: captured.contextBounds || null,
              generativeFill:
                captured.selectionMask && modules.selectionMask && typeof modules.selectionMask.toGenerativeFillMeta === "function"
                  ? modules.selectionMask.toGenerativeFillMeta(captured)
                  : undefined
            };
          }
        }
      } catch (captureErr) {
        modules.ui.logToWorkspace(
          `ComfyUI 自动抓取选区未成功，将尝试使用工作流默认图：${captureErr.message || captureErr}`,
          "warn"
        );
      }
    }

    for (const slot of imageNodes) {
      if (boundImages[slot.key]) continue;
      if (slot.isMain && fallbackImage) continue;
      if (slot.isMask && fallbackMask) continue;
      boundImages[slot.key] = {
        dataUrl: EMPTY_IMAGE_PLACEHOLDER.dataUrl,
        mimeType: EMPTY_IMAGE_PLACEHOLDER.mimeType,
        filename: "pixelrunner_empty_slot.png"
      };
    }

    if (!sourceDocument) {
      try {
        const docInfo = await modules.runtime.callHost("photoshop.getActiveDocumentInfo", [], { timeoutMs: 8000 });
        if (docInfo && docInfo.hasActiveDocument) sourceDocument = docInfo;
      } catch (_) {}
    }

    // Collect prompt-like fields so workspace.js can record them in prompt history upon success!
    const promptHistoryInputs = [];
    const promptHistoryValues = {};
    for (const node of comfy.currentNodes || []) {
      const nid = String(node.nodeId || node.id);
      if (ignoredMap[nid]) continue;
      for (const w of node.widgets || []) {
        if (!w || w.isConnected || w.widgetType !== "STRING") continue;
        const looksPrompt =
          isComfyPromptWidget(node, w) ||
          Boolean(w.config?.multiline) ||
          /prompt|text|caption|positive|negative/i.test(`${node.type || ""} ${w.name || ""}`);
        if (!looksPrompt) continue;
        const pKey = `${nid}.${w.name}`;
        const val = Object.prototype.hasOwnProperty.call(comfy.nodeValues, pKey) ? comfy.nodeValues[pKey] : w.value;
        const text = String(val == null ? "" : val).trim();
        if (text) {
          promptHistoryInputs.push({ key: pKey, label: `${getFriendlyComfyNodeTitle(node)} · ${w.name}`, type: "textarea" });
          promptHistoryValues[pKey] = text;
        }
      }
    }

    const timeoutSec = Math.max(120, Number(modules.state.state.settings.timeout) || 600);
    const payload = {
      provider: "comfyui",
      providerLabel: "ComfyUI",
      appId: comfy.currentWorkflowKey || "comfyui",
      appName: `ComfyUI · ${comfy.currentWorkflowName || "工作流"}`,
      url: normalizeComfyServerUrl(comfy.url),
      apiKey: String((activeServer && activeServer.apiKey) || "").trim(),
      workflow: comfy.currentWorkflow,
      workflowName: comfy.currentWorkflowName || "工作流",
      outputNodeId: String((comfy.currentWorkflowMeta && comfy.currentWorkflowMeta.outputNode && comfy.currentWorkflowMeta.outputNode.nodeId) || ""),
      editedValues: { ...(comfy.nodeValues || {}) },
      ignoredNodeIds,
      boundImages,
      imageTargets: imageNodes.map((s) => ({
        nodeId: s.nodeId,
        widgetName: s.widgetName,
        isMask: s.isMask
      })),
      fallbackImage,
      fallbackMask,
      autoReturnToPhotoshop: comfy.autoReturnToPhotoshop !== false,
      includeTempOutputs: comfy.includeTempOutputs === true,
      _promptHistoryInputs: promptHistoryInputs,
      _promptHistoryValues: promptHistoryValues,
      settings: {
        ...modules.state.state.settings,
        timeout: timeoutSec
      },
      inputs: {}
    };

    return { payload, sourceDocument };
  }

  function recordTaskResults(taskId, outputs, sourceDocument, options = {}) {
    const comfy = getComfyState();
    const list = (Array.isArray(outputs) ? outputs : []).map((item, idx) => ({
      index: idx,
      filename: String(item.filename || `comfyui_${idx + 1}.png`),
      subfolder: String(item.subfolder || ""),
      type: String(item.type || "output"),
      nodeId: String(item.nodeId || ""),
      mimeType: String(item.mimeType || "image/png"),
      outputUrl: String(item.outputUrl || ""),
      dataUrl: String(item.dataUrl || ""),
      returned: Boolean(options.returned),
      sourceDocument: sourceDocument || null
    }));
    if (list.length === 0) return;
    comfy.results = list;
    comfy.resultIndex = 0;
    comfy.lastResultTaskId = String(taskId || "");
    comfy.lastResultSourceDocument = sourceDocument || null;
    refreshUI();
  }

  function markTaskResultsReturned(taskId) {
    const comfy = getComfyState();
    if (taskId && comfy.lastResultTaskId && String(comfy.lastResultTaskId) !== String(taskId)) return;
    if (!Array.isArray(comfy.results) || !comfy.results.length) return;
    comfy.results.forEach((item) => {
      item.returned = true;
    });
    refreshUI();
  }

  async function placeGalleryItems(items, { toActiveDocument = false } = {}) {
    const comfy = getComfyState();
    if (!items.length) return;
    if (!modules.runtime.isPluginRuntime()) {
      modules.ui.logToWorkspace("浏览器预览模式下不可贴回 Photoshop。", "warn");
      return;
    }
    let activeDoc = null;
    if (toActiveDocument) {
      activeDoc = await modules.runtime.callHost("photoshop.getActiveDocumentInfo", [], { timeoutMs: 8000 });
      if (!activeDoc || !activeDoc.hasActiveDocument) {
        throw new Error("请先打开一个 Photoshop 文档");
      }
    }

    let placedCount = 0;
    let queuedCount = 0;
    const useUnifiedAutoPlace = typeof modules.workspace?.autoPlaceResult === "function";
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const sourceDoc = toActiveDocument
        ? { ...activeDoc, selectionBounds: activeDoc.selectionBounds || null }
        : item.sourceDocument || comfy.lastResultSourceDocument || null;
      const resultPayload = {
        appName: `ComfyUI · ${comfy.currentWorkflowName || "结果"}`,
        sourceDocument: sourceDoc,
        outputUrl: item.outputUrl,
        dataUrl: item.dataUrl,
        taskId: `${comfy.lastResultTaskId || "comfy"}_gallery_${item.index}_${Date.now()}`,
        layerNameSuffix: items.length > 1 ? `#${i + 1}` : ""
      };
      let res;
      if (useUnifiedAutoPlace) {
        res = await modules.workspace.autoPlaceResult(resultPayload);
      } else {
        const req = modules.workspace.buildAutoPlacementHostRequest(resultPayload);
        res = await modules.runtime.callHost(req.method, [req.payload], { timeoutMs: req.timeoutMs });
      }
      if (res && res.placed) {
        item.returned = true;
        placedCount += 1;
      } else if (res && res.queued) {
        queuedCount += 1;
      }
    }
    refreshUI();
    if (placedCount > 0 && queuedCount > 0) {
      modules.ui.logToWorkspace(`已贴回 ${placedCount} 张 ComfyUI 结果，另有 ${queuedCount} 张已加入自动重试队列。`, "warn");
    } else if (queuedCount > 0) {
      modules.ui.logToWorkspace(`Photoshop 当前忙碌，${queuedCount} 张 ComfyUI 结果已加入自动重试队列。`, "warn");
    } else {
      modules.ui.logToWorkspace(`已将 ${placedCount} 张 ComfyUI 结果贴回 Photoshop。`, "success");
    }
  }

  async function saveCurrentGalleryImage() {
    const comfy = getComfyState();
    const item = comfy.results[comfy.resultIndex];
    if (!item || !item.dataUrl) return;
    if (modules.runtime.isPluginRuntime()) {
      try {
        const res = await modules.runtime.callHost(
          "comfyui.saveImage",
          [{ dataUrl: item.dataUrl, filename: item.filename || "comfyui_result.png" }],
          { timeoutMs: 30000 }
        );
        if (res && res.outcome === "saved") {
          modules.ui.logToWorkspace(`已保存图片：${res.savedPath}`, "success");
        }
      } catch (error) {
        modules.ui.logToWorkspace(`保存图片失败：${error.message || error}`, "error");
      }
      return;
    }
    const link = document.createElement("a");
    link.href = item.dataUrl;
    link.download = item.filename || "comfyui_result.png";
    link.click();
  }

  function bindActions() {
    if (actionsBound) return;
    actionsBound = true;

    const container = modules.runtime.getById("dynamicInputContainer");
    if (!container) return;

    container.addEventListener("click", async (event) => {
      if (!isComfyModeActive()) return;
      const comfy = getComfyState();

      // Header click toggles collapse unless clicking a button
      const header = event.target && event.target.closest(".comfy-node-header");
      if (header && !event.target.closest("button") && container.contains(header)) {
        const nodeId = String(header.getAttribute("data-comfy-drag-node") || "");
        if (nodeId) {
          setNodeCollapsed(nodeId, !isNodeCollapsed(nodeId));
          refreshUI();
          return;
        }
      }

      const target = event.target && event.target.closest("[data-action]");
      if (!target || !container.contains(target)) return;
      const action = target.getAttribute("data-action");

      if (action === "comfy-connect") {
        await connectServer({ url: comfy.url, forceRefresh: true, autoFetchWorkflows: true });
        return;
      }

      if (action === "comfy-toggle-server-manager") {
        comfy.serverManagerOpen = !comfy.serverManagerOpen;
        refreshUI();
        return;
      }

      if (action === "comfy-save-server") {
        const urlEl = document.getElementById("comfyServerUrlInput");
        const labelEl = document.getElementById("comfyServerLabelInput");
        const keyEl = document.getElementById("comfyServerApiKeyInput");
        const url = normalizeComfyServerUrl(urlEl ? urlEl.value : comfy.url);
        const label = labelEl ? labelEl.value.trim() : "";
        const apiKey = keyEl ? keyEl.value.trim() : "";
        upsertServerProfile({ url, label, apiKey });
        comfy.serverManagerOpen = false;
        await persistConfig();
        await connectServer({ url, label, apiKey, forceRefresh: true, autoFetchWorkflows: true });
        return;
      }

      if (action === "comfy-add-server") {
        const urlEl = document.getElementById("comfyServerUrlInput");
        const labelEl = document.getElementById("comfyServerLabelInput");
        const keyEl = document.getElementById("comfyServerApiKeyInput");
        const url = normalizeComfyServerUrl(urlEl ? urlEl.value : "");
        if (!url) return;
        upsertServerProfile({
          id: modules.runtime.createId("srv"),
          url,
          label: labelEl ? labelEl.value.trim() : "",
          apiKey: keyEl ? keyEl.value.trim() : ""
        });
        await persistConfig();
        modules.ui.logToWorkspace(`已添加 ComfyUI 服务器：${url}`, "success");
        await connectServer({ url, forceRefresh: true, autoFetchWorkflows: true });
        return;
      }

      if (action === "comfy-delete-server") {
        const currentUrl = normalizeComfyServerUrl(comfy.url).toLowerCase();
        const remaining = (comfy.servers || []).filter((s) => s.url.toLowerCase() !== currentUrl);
        if (remaining.length === 0) return;
        comfy.servers = remaining;
        comfy.url = remaining[0].url;
        comfy.serverManagerOpen = false;
        await persistConfig();
        modules.ui.logToWorkspace(`已移除服务器，切换到 ${comfy.url}`, "info");
        await connectServer({ url: comfy.url, forceRefresh: true, autoFetchWorkflows: true });
        return;
      }

      if (action === "comfy-free-memory") {
        if (!modules.runtime.isPluginRuntime()) return;
        target.disabled = true;
        try {
          await modules.runtime.callHost("comfyui.freeMemory", [{ url: comfy.url }], { timeoutMs: 12000 });
          modules.ui.logToWorkspace("已请求 ComfyUI 卸载模型并释放显存缓存。", "success");
          const stats = await modules.runtime.callHost("comfyui.fetchStats", [{ url: comfy.url }], { timeoutMs: 6000 }).catch(() => null);
          if (stats && stats.ok) {
            comfy.systemStats = { ...(comfy.systemStats || {}), ...stats };
            patchStatsStrip();
          }
        } catch (error) {
          modules.ui.logToWorkspace(`释放显存失败：${error.message || error}`, "error");
        } finally {
          target.disabled = false;
        }
        return;
      }

      if (action === "comfy-clear-queue") {
        if (!modules.runtime.isPluginRuntime()) return;
        target.disabled = true;
        try {
          await modules.runtime.callHost("comfyui.clearQueue", [{ url: comfy.url }], { timeoutMs: 10000 });
          onTaskEnded({ status: "cancelled", message: "已清空全部队列" });
          modules.ui.logToWorkspace("已中止当前任务并清空 ComfyUI 服务器全部队列。", "warn");
        } catch (error) {
          modules.ui.logToWorkspace(`清空队列失败：${error.message || error}`, "error");
        } finally {
          target.disabled = false;
        }
        return;
      }

      if (action === "comfy-stop-active") {
        if (!modules.runtime.isPluginRuntime()) return;
        const tid = comfy.liveTask && comfy.liveTask.taskId;
        target.disabled = true;
        try {
          await modules.runtime.callHost("comfyui.cancelTask", [{ url: comfy.url, taskId: tid || "" }], { timeoutMs: 10000 });
          onTaskEnded({ taskId: tid, status: "cancelled", message: "已中止当前任务" });
          modules.ui.logToWorkspace("已发送中止当前 ComfyUI 任务请求。", "warn");
        } catch (error) {
          modules.ui.logToWorkspace(`中止任务失败：${error.message || error}`, "error");
        } finally {
          target.disabled = false;
        }
        return;
      }

      if (action === "comfy-dismiss-live") {
        comfy.liveTask = null;
        patchLiveTaskCard();
        return;
      }

      if (action === "comfy-toggle-live-preview") {
        comfy.livePreviewExpanded = !comfy.livePreviewExpanded;
        patchLiveTaskCard();
        return;
      }

      if (action === "comfy-open-web") {
        const targetUrl = normalizeComfyServerUrl(comfy.url);
        if (modules.runtime.isPluginRuntime()) {
          await modules.runtime.callHost("shell.openExternal", [targetUrl], { timeoutMs: 6000 }).catch(() => {});
        } else {
          window.open(targetUrl, "_blank", "noopener");
        }
        return;
      }

      if (action === "comfy-refresh-stats") {
        if (!modules.runtime.isPluginRuntime()) return;
        try {
          const stats = await modules.runtime.callHost("comfyui.fetchStats", [{ url: comfy.url }], { timeoutMs: 6000 });
          if (stats && stats.ok) {
            comfy.systemStats = { ...(comfy.systemStats || {}), ...stats };
            patchStatsStrip();
          }
        } catch (_) {}
        return;
      }

      if (action === "comfy-restart-server") {
        if (!modules.runtime.isPluginRuntime()) return;
        target.disabled = true;
        try {
          const res = await modules.runtime.callHost("comfyui.restartServer", [{ url: comfy.url }], { timeoutMs: 12000 });
          modules.ui.logToWorkspace(res && res.message ? res.message : "已发送重启请求", res && res.ok ? "warn" : "error");
        } catch (error) {
          modules.ui.logToWorkspace(`重启失败：${error.message || error}`, "error");
        } finally {
          target.disabled = false;
        }
        return;
      }

      if (action === "comfy-select-category") {
        comfy.selectedCategory = String(target.getAttribute("data-category") || "__all__");
        await persistConfig();
        refreshUI();
        return;
      }

      if (action === "comfy-set-expansion") {
        const nextId = getSelectionExpansionPreset(target.getAttribute("data-expansion")).id;
        comfy.selectionExpansion = nextId;
        await persistConfig();
        refreshUI();
        return;
      }

      if (action === "comfy-refresh-workflows") {
        await refreshWorkflowList({ forceRefresh: true, preserveCurrentEdits: true });
        return;
      }

      if (action === "comfy-import-workflow") {
        await importLocalWorkflow();
        return;
      }

      if (action === "comfy-delete-local-workflow") {
        await deleteCurrentLocalWorkflow();
        return;
      }

      if (action === "comfy-open-save-preset") {
        comfy.presetSaveOpen = !comfy.presetSaveOpen;
        refreshUI();
        if (comfy.presetSaveOpen) {
          const input = document.getElementById("comfyPresetNameInput");
          if (input) input.focus();
        }
        return;
      }

      if (action === "comfy-cancel-save-preset") {
        comfy.presetSaveOpen = false;
        refreshUI();
        return;
      }

      if (action === "comfy-confirm-save-preset") {
        const input = document.getElementById("comfyPresetNameInput");
        const name = input ? input.value.trim() : "";
        if (!name) {
          modules.ui.logToWorkspace("请输入预设名称", "warn");
          return;
        }
        await saveCurrentAsPreset(name);
        return;
      }

      if (action === "comfy-delete-preset") {
        await deleteActivePreset();
        return;
      }

      if (action === "comfy-reset-defaults") {
        applyPresetByName("");
        return;
      }

      if (action === "comfy-nodes-mode") {
        comfy.showAllNodes = target.getAttribute("data-mode") === "all";
        await persistConfig();
        refreshUI();
        return;
      }

      if (action === "comfy-toggle-node") {
        const nodeId = String(target.getAttribute("data-comfy-node-id") || "");
        if (nodeId) {
          setNodeCollapsed(nodeId, !isNodeCollapsed(nodeId));
          refreshUI();
        }
        return;
      }

      if (action === "comfy-toggle-ignore-node") {
        const nodeId = String(target.getAttribute("data-comfy-node-id") || "");
        if (nodeId) {
          setNodeIgnored(nodeId, !isNodeIgnored(nodeId));
          refreshUI();
        }
        return;
      }

      if (action === "comfy-randomize-seed") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        if (!key) return;
        const nextSeed = Math.floor(Math.random() * 0xffffffffffff);
        setParamValue(key, nextSeed);
        const input = container.querySelector(`[data-comfy-param="${CSS.escape ? CSS.escape(key) : key}"]`);
        if (input) input.value = String(nextSeed);
        return;
      }

      if (action === "comfy-fill-doc-dim") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        const axis = String(target.getAttribute("data-dim-axis") || "width");
        if (key) await fillDimensionFromPhotoshop(key, axis);
        return;
      }

      if (action === "comfy-toggle-recent-prompts") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        comfy._openRecentPromptKey = comfy._openRecentPromptKey === key ? "" : key;
        refreshUI();
        return;
      }

      if (action === "comfy-open-prompt-presets") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        if (key && modules.templates && typeof modules.templates.openTemplatePicker === "function") {
          modules.templates.openTemplatePicker({
            mode: "multiple",
            maxSelection: 5,
            targetKey: key,
            onApply: (content) => {
              setParamValue(key, content);
              refreshUI();
            }
          });
        }
        return;
      }

      if (action === "tp-effect-toggle-view") {
        event.preventDefault();
        event.stopPropagation();
        if (modules.thirdPartyEffects && typeof modules.thirdPartyEffects.toggleViewMode === "function") {
          modules.thirdPartyEffects.toggleViewMode();
        }
        return;
      }

      if (action === "comfy-apply-recent-prompt") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        const historyId = String(target.getAttribute("data-history-id") || "");
        const hit = modules.promptHistory && typeof modules.promptHistory.getItems === "function"
          ? modules.promptHistory.getItems().find((i) => String(i.id) === historyId)
          : null;
        if (hit && key) {
          setParamValue(key, hit.content);
          comfy._openRecentPromptKey = "";
          refreshUI();
        }
        return;
      }

      if (action === "comfy-capture-image") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        if (key) await captureImageForSlot(key, { fullCanvas: false });
        return;
      }

      if (action === "comfy-capture-full") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        if (key) await captureImageForSlot(key, { fullCanvas: true });
        return;
      }

      if (action === "comfy-local-image") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        if (key) await selectLocalImageForSlot(key);
        return;
      }

      if (action === "comfy-favorite-image") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        if (key) await favoriteSlotImage(key);
        return;
      }

      if (action === "comfy-toggle-ref-picker") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        comfy.refPickerSlotKey = comfy.refPickerSlotKey === key ? "" : key;
        refreshUI();
        return;
      }

      if (action === "comfy-pick-fav-ref") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        const favId = String(target.getAttribute("data-fav-id") || "");
        const hit = (comfy.favoriteRefImages || []).find((f) => f.id === favId);
        if (key && hit) {
          comfy.imageAssets[key] = { ...hit, id: modules.runtime.createId("comfy-img") };
          comfy.refPickerSlotKey = "";
          refreshUI();
        }
        return;
      }

      if (action === "comfy-delete-fav-ref") {
        const favId = String(target.getAttribute("data-fav-id") || "");
        comfy.favoriteRefImages = (comfy.favoriteRefImages || []).filter((f) => f.id !== favId);
        await persistFavoriteRefImages();
        refreshUI();
        return;
      }

      if (action === "comfy-clear-image") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        if (key) {
          delete comfy.imageAssets[key];
          refreshUI();
        }
        return;
      }

      if (action === "comfy-prev-result") {
        if (comfy.results.length) {
          comfy.resultIndex = (comfy.resultIndex - 1 + comfy.results.length) % comfy.results.length;
          refreshUI();
        }
        return;
      }

      if (action === "comfy-next-result") {
        if (comfy.results.length) {
          comfy.resultIndex = (comfy.resultIndex + 1) % comfy.results.length;
          refreshUI();
        }
        return;
      }

      if (action === "comfy-select-result") {
        comfy.resultIndex = Number(target.getAttribute("data-comfy-result-index")) || 0;
        refreshUI();
        return;
      }

      if (action === "comfy-toggle-gallery-zoom") {
        comfy.galleryExpanded = !comfy.galleryExpanded;
        refreshUI();
        return;
      }

      if (action === "comfy-delete-result") {
        if (comfy.results.length) {
          comfy.results.splice(comfy.resultIndex, 1);
          comfy.resultIndex = Math.max(0, Math.min(comfy.resultIndex, comfy.results.length - 1));
          refreshUI();
        }
        return;
      }

      if (action === "comfy-clear-results") {
        comfy.results = [];
        comfy.resultIndex = 0;
        refreshUI();
        return;
      }

      if (action === "comfy-return-current" || action === "comfy-return-current-doc" || action === "comfy-return-all") {
        const items =
          action === "comfy-return-all"
            ? comfy.results.slice()
            : comfy.results[comfy.resultIndex]
              ? [comfy.results[comfy.resultIndex]]
              : [];
        target.disabled = true;
        try {
          await placeGalleryItems(items, { toActiveDocument: action === "comfy-return-current-doc" });
        } catch (error) {
          modules.ui.logToWorkspace(`贴回 Photoshop 失败：${error.message || error}`, "error");
        } finally {
          target.disabled = false;
        }
        return;
      }

      if (action === "comfy-save-current") {
        await saveCurrentGalleryImage();
      }
    });

    container.addEventListener("change", async (event) => {
      if (!isComfyModeActive()) return;
      const comfy = getComfyState();
      const target = event.target;
      if (!target) return;

      if (target.id === "comfyServerSelect") {
        const nextUrl = normalizeComfyServerUrl(target.value);
        comfy.url = nextUrl;
        await persistConfig();
        await connectServer({ url: nextUrl, forceRefresh: true, autoFetchWorkflows: true });
        return;
      }

      if (target.id === "comfyPresetSelect") {
        applyPresetByName(String(target.value || ""));
        return;
      }

      if (target.id === "comfyWorkflowSelect") {
        const key = String(target.value || "").trim();
        if (!key) return;
        if (key.startsWith("local:")) {
          const localEntry = comfy.localWorkflows.find((item) => item.key === key);
          if (localEntry) await loadLocalWorkflowEntry(localEntry);
        } else if (key.startsWith("psct:")) {
          await loadPsctWorkflow(key.slice("psct:".length));
        } else if (key.startsWith("server:")) {
          await loadServerWorkflow(key.slice("server:".length));
        }
        return;
      }

      if (target.id === "comfyLocalWorkflowFileInput") {
        const file = target.files && target.files[0];
        if (file) await handleBrowserWorkflowFile(file);
        return;
      }

      const localImgKey = target.getAttribute && target.getAttribute("data-comfy-local-image");
      if (localImgKey && target.files && target.files[0]) {
        const assets = comfy.imageAssets;
        try {
          const asset = await buildComfyLocalImage(target.files[0], modules.runtime.createId("comfy-img"));
          if (assets !== comfy.imageAssets) return;
          assets[localImgKey] = asset;
          refreshUI();
        } catch (error) {
          modules.ui.logToWorkspace(error.message, "error");
        }
        return;
      }

      const optionKey = target.getAttribute && target.getAttribute("data-comfy-option");
      if (optionKey) {
        comfy[optionKey] = Boolean(target.checked);
        await persistConfig();
        refreshUI();
        return;
      }

      const paramKey = target.getAttribute && target.getAttribute("data-comfy-param");
      if (paramKey) {
        let value;
        if (target.type === "checkbox") {
          value = Boolean(target.checked);
          const span = target.nextElementSibling;
          if (span) span.textContent = value ? pickText("已开启", "Enabled") : pickText("已关闭", "Disabled");
        } else if (target.tagName === "SELECT" && target.multiple) {
          value = Array.from(target.options || [])
            .filter((o) => o.selected)
            .map((o) => o.value);
        } else if (target.type === "number") {
          value = target.value === "" ? "" : Number(target.value);
        } else {
          value = target.value;
        }
        setParamValue(paramKey, value);
      }
    });

    container.addEventListener("input", (event) => {
      if (!isComfyModeActive()) return;
      const comfy = getComfyState();
      const target = event.target;
      if (!target) return;

      // Keep the composing input mounted, including its native IME selection.
      if (target.id === "comfyWorkflowSearchInput") {
        comfy.workflowSearch = target.value || "";
        const select = container.querySelector("#comfyWorkflowSelect");
        if (select) select.innerHTML = select.options[0].outerHTML + renderPanel("workflows");
        return;
      }
      if (target.id === "comfyNodeSearchInput") {
        comfy.nodeSearch = target.value || "";
        const { nodesHtml, count } = renderPanel("nodes");
        container.querySelector("#comfyFilteredNodes").innerHTML = nodesHtml;
        container.querySelector("#comfyFilteredNodeCount").textContent = String(count);
        return;
      }

      // Sync range slider -> paired numeric input
      const sliderKey = target.getAttribute && target.getAttribute("data-comfy-slider");
      if (sliderKey) {
        const val = Number(target.value);
        setParamValue(sliderKey, val);
        const numInput = container.querySelector(`[data-comfy-param="${CSS.escape ? CSS.escape(sliderKey) : sliderKey}"]`);
        if (numInput) numInput.value = String(val);
        return;
      }

      const paramKey = target.getAttribute && target.getAttribute("data-comfy-param");
      if (paramKey && target.type !== "checkbox") {
        const value = target.type === "number" ? (target.value === "" ? "" : Number(target.value)) : target.value;
        setParamValue(paramKey, value);
        if (target.type === "number" && Number.isFinite(value)) {
          const slider = container.querySelector(`[data-comfy-slider="${CSS.escape ? CSS.escape(paramKey) : paramKey}"]`);
          if (slider) slider.value = String(value);
        }
      }
    });

    container.addEventListener("keydown", async (event) => {
      if (!isComfyModeActive()) return;
      if (event.key === "Enter" && event.target && event.target.id === "comfyPresetNameInput") {
        event.preventDefault();
        const name = event.target.value.trim();
        if (name) await saveCurrentAsPreset(name);
        return;
      }
      if (event.key === "Enter" && event.target && event.target.id === "comfyServerUrlInput") {
        event.preventDefault();
        const saveBtn = container.querySelector('[data-action="comfy-save-server"]');
        if (saveBtn) saveBtn.click();
      }
    });

    // Drag-and-drop node card reordering
    container.addEventListener("dragstart", (event) => {
      if (!isComfyModeActive()) return;
      const handle = event.target && event.target.closest("[data-comfy-drag-node]");
      if (!handle) return;
      draggingNodeId = String(handle.getAttribute("data-comfy-drag-node") || "");
      const card = handle.closest(".comfy-node-card");
      if (card) card.classList.add("is-dragging");
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", draggingNodeId);
      }
    });

    container.addEventListener("dragover", (event) => {
      if (!isComfyModeActive() || !draggingNodeId) return;
      const card = event.target && event.target.closest(".comfy-node-card");
      if (!card || card.getAttribute("data-comfy-node-id") === draggingNodeId) return;
      event.preventDefault();
      card.classList.add("is-drag-over");
    });

    container.addEventListener("dragleave", (event) => {
      const card = event.target && event.target.closest(".comfy-node-card");
      if (card) card.classList.remove("is-drag-over");
    });

    container.addEventListener("drop", (event) => {
      if (!isComfyModeActive() || !draggingNodeId) return;
      const targetCard = event.target && event.target.closest(".comfy-node-card");
      if (!targetCard) return;
      event.preventDefault();
      targetCard.classList.remove("is-drag-over");
      const targetId = String(targetCard.getAttribute("data-comfy-node-id") || "");
      if (!targetId || targetId === draggingNodeId) return;
      const listEl = targetCard.parentElement;
      if (!listEl) return;
      const cards = Array.from(listEl.querySelectorAll(".comfy-node-card"));
      const order = cards.map((el) => String(el.getAttribute("data-comfy-node-id") || ""));
      const fromIdx = order.indexOf(draggingNodeId);
      const toIdx = order.indexOf(targetId);
      if (fromIdx < 0 || toIdx < 0) return;
      order.splice(fromIdx, 1);
      const insertAt = order.indexOf(targetId);
      const rect = targetCard.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      order.splice(after ? insertAt + 1 : insertAt, 0, draggingNodeId);
      saveNodeOrder(order);
      refreshUI();
    });

    container.addEventListener("dragend", () => {
      draggingNodeId = "";
      container.querySelectorAll(".comfy-node-card.is-dragging, .comfy-node-card.is-drag-over").forEach((el) => {
        el.classList.remove("is-dragging", "is-drag-over");
      });
    });
  }

  function setParamValueFromExternal(paramKey, value, { rerender = false } = {}) {
    setParamValue(paramKey, value);
    if (rerender) {
      refreshUI();
      return;
    }
    const input = document.querySelector(`[data-comfy-param="${CSS.escape ? CSS.escape(paramKey) : paramKey}"]`);
    if (input && input.value !== String(value ?? "")) {
      input.value = String(value ?? "");
    }
  }

  modules.comfyui = {
    initialize,
    bindActions,
    ensureInitialHydration,
    connectServer,
    refreshWorkflowList,
    loadServerWorkflow,
    loadPsctWorkflow,
    loadLocalWorkflowEntry,
    importLocalWorkflow,
    buildComfyRunPayload,
    applySeedUpdates,
    varyBatchSeeds,
    onTaskSubmitted,
    updateLiveTaskSnapshot,
    onTaskEnded,
    setParamValueFromExternal,
    recordTaskResults,
    markTaskResultsReturned,
    getServerHostLabel,
    renderMeta,
    renderPanel
  };
})(window);
