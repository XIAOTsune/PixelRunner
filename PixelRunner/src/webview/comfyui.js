import {
  DEFAULT_COMFYUI_URL,
  SEED_CONTROL_VALUES,
  classifyComfyNodePriority,
  detectWorkflowHasImageInputs,
  extractPngComfyWorkflow,
  getFriendlyComfyNodeTitle,
  normalizeComfyServerUrl,
  parseWorkflowWidgets
} from "../shared/comfyui-workflow.js";
import { encodeLocalImageAsJpeg } from "./local-image.js";
import { formatImageAssetMeta } from "./image-asset-meta.js";
import { pickLocaleText } from "../shared/i18n.js";

(function initComfyUiModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const MAX_LOCAL_WORKFLOWS = 12;
  const MAX_WORKFLOW_PREFS = 40;
  const MAX_LOCAL_WORKFLOW_STORAGE_BYTES = 1800000;
  let persistPrefsTimer = 0;
  let actionsBound = false;
  let autoConnectAttempted = false;
  let draggingNodeId = "";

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

  function updateRecentUrls(url) {
    const comfy = getComfyState();
    const normalized = normalizeComfyServerUrl(url);
    const list = [normalized, ...(Array.isArray(comfy.recentUrls) ? comfy.recentUrls : [])]
      .map((item) => normalizeComfyServerUrl(item))
      .filter((item, idx, arr) => item && arr.indexOf(item) === idx)
      .slice(0, 6);
    comfy.recentUrls = list;
  }

  async function persistConfig() {
    const comfy = getComfyState();
    const payload = {
      url: normalizeComfyServerUrl(comfy.url),
      recentUrls: Array.isArray(comfy.recentUrls) ? comfy.recentUrls.slice(0, 6) : [DEFAULT_COMFYUI_URL],
      lastWorkflowKey: String(comfy.lastWorkflowKey || comfy.currentWorkflowKey || ""),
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
      savedValuesByWorkflow: trimObjectEntries(comfy.savedValuesByWorkflow, MAX_WORKFLOW_PREFS)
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
      const [rawConfig, rawPrefs, rawLocal] = await Promise.all([
        modules.runtime.storageGetItem(keys.COMFYUI_CONFIG),
        modules.runtime.storageGetItem(keys.COMFYUI_WORKFLOW_PREFS),
        modules.runtime.storageGetItem(keys.COMFYUI_LOCAL_WORKFLOWS)
      ]);
      const cfg = modules.runtime.readJsonText(rawConfig, null);
      if (cfg && typeof cfg === "object") {
        comfy.url = normalizeComfyServerUrl(cfg.url || DEFAULT_COMFYUI_URL);
        comfy.recentUrls = Array.isArray(cfg.recentUrls) && cfg.recentUrls.length
          ? cfg.recentUrls.map(normalizeComfyServerUrl)
          : [comfy.url];
        comfy.lastWorkflowKey = String(cfg.lastWorkflowKey || "");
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
      }
      const localList = modules.runtime.readJsonText(rawLocal, []);
      if (Array.isArray(localList)) {
        comfy.localWorkflows = localList
          .filter((item) => item && typeof item === "object" && item.key && item.workflow)
          .slice(0, MAX_LOCAL_WORKFLOWS);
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
  }

  async function connectServer(options = {}) {
    const comfy = getComfyState();
    if (comfy.connecting) return false;
    const url = normalizeComfyServerUrl(options.url || comfy.url);
    comfy.url = url;
    updateRecentUrls(url);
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
      comfy.lastError = "";
      if (!options.quiet) {
        const gpu = res && res.gpuSummary ? ` · ${res.gpuSummary}` : "";
        modules.ui.logToWorkspace(
          pickText("ComfyUI 已连接：{url}{gpu}", "ComfyUI connected: {url}{gpu}", { url, gpu }),
          "success"
        );
      }
      if (options.autoFetchWorkflows !== false) {
        await refreshWorkflowList({ quiet: Boolean(options.quiet), forceRefresh: false });
      }
      return true;
    } catch (error) {
      comfy.connected = false;
      comfy.systemStats = null;
      comfy.lastError = String((error && error.message) || error || "连接失败");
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
      comfy.connected = true;
      comfy.lastError = "";
      if (!options.quiet) {
        modules.ui.logToWorkspace(
          pickText(
            "已同步 ComfyUI 工作流 {count} 个（节点定义 {nodes} 种）",
            "Loaded {count} ComfyUI workflows ({nodes} node types)",
            { count: comfy.workflows.length, nodes: Number(res && res.objectInfoCount) || 0 }
          ),
          "info"
        );
      }

      // Restore last selected workflow if none loaded yet
      if (!comfy.currentWorkflow && comfy.lastWorkflowKey) {
        if (comfy.lastWorkflowKey.startsWith("local:")) {
          const localItem = comfy.localWorkflows.find((item) => item.key === comfy.lastWorkflowKey);
          if (localItem) await loadLocalWorkflowEntry(localItem, { quiet: true });
        } else {
          const matchPath = comfy.lastWorkflowKey.replace(/^server:/, "");
          const matched = comfy.workflows.find((wf) => wf.path === matchPath || wf.name === matchPath);
          if (matched) await loadServerWorkflow(matched.path, { quiet: true });
        }
      } else if (comfy.currentWorkflow && comfy.currentWorkflowKey.startsWith("local:") && options.forceRefresh) {
        // Re-parse currently loaded local workflow with refreshed object_info
        const localItem = comfy.localWorkflows.find((item) => item.key === comfy.currentWorkflowKey);
        if (localItem) await loadLocalWorkflowEntry(localItem, { quiet: true });
      }
      return true;
    } catch (error) {
      const msg = String((error && error.message) || error || "获取工作流列表失败");
      comfy.lastError = msg;
      if (!options.quiet) modules.ui.logToWorkspace(`ComfyUI 工作流刷新失败：${msg}`, "error");
      return false;
    } finally {
      comfy.loadingWorkflows = false;
      refreshUI();
    }
  }

  function applyLoadedWorkflow(wfKey, name, workflow, nodes) {
    const comfy = getComfyState();
    comfy.currentWorkflowKey = wfKey;
    comfy.lastWorkflowKey = wfKey;
    comfy.currentWorkflowName = name;
    comfy.currentWorkflow = workflow;
    comfy.currentNodes = Array.isArray(nodes) ? nodes : [];
    comfy.imageAssets = {};
    const saved = comfy.savedValuesByWorkflow && comfy.savedValuesByWorkflow[wfKey];
    comfy.nodeValues = saved && typeof saved === "object" ? { ...saved } : {};
    void persistConfig();
    refreshUI();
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
      applyLoadedWorkflow(wfKey, res.name || cleanPath.replace(/\.json$/i, ""), res.workflow, res.nodes);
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
      if (!options.quiet) modules.ui.logToWorkspace(`加载 ComfyUI 工作流失败：${msg}`, "error");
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
      if (modules.runtime.isPluginRuntime() && comfy.connected) {
        const res = await modules.runtime.callHost(
          "comfyui.loadWorkflow",
          [{ url: comfy.url, name: localEntry.name, workflow: localEntry.workflow }],
          { timeoutMs: 30000 }
        );
        nodes = res.nodes;
      } else {
        nodes = parseWorkflowWidgets(localEntry.workflow, null);
      }
      applyLoadedWorkflow(localEntry.key, localEntry.name, localEntry.workflow, nodes);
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
    } catch (error) {
      const nodes = parseWorkflowWidgets(localEntry.workflow, null);
      applyLoadedWorkflow(localEntry.key, localEntry.name, localEntry.workflow, nodes);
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
        modules.ui.logToWorkspace(`导入工作流失败：${error.message || error}`, "error");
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
        if (!parsed || typeof parsed !== "object") throw new Error("JSON 内容不是有效的工作流对象");
        await registerImportedWorkflow(name.replace(/\.json$/i, ""), parsed, "json");
      }
    } catch (error) {
      modules.ui.logToWorkspace(`导入工作流失败：${error.message || error}`, "error");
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
    comfy.currentNodes = [];
    comfy.imageAssets = {};
    if (comfy.lastWorkflowKey === `local:${removedName}`) comfy.lastWorkflowKey = "";
    await Promise.all([persistLocalWorkflows(), persistConfig()]);
    modules.ui.logToWorkspace(`已删除本地导入工作流：${removedName}`, "info");
    refreshUI();
  }

  function getVisibleNodes() {
    const comfy = getComfyState();
    const nodes = Array.isArray(comfy.currentNodes) ? comfy.currentNodes : [];
    const keyword = String(comfy.nodeSearch || "").trim().toLowerCase();

    let list = nodes.map((node, index) => ({
      node,
      priority: classifyComfyNodePriority(node),
      index
    }));

    const hasKeyNodes = list.some((entry) => entry.priority >= 0);
    if (!comfy.showAllNodes && hasKeyNodes) {
      list = list.filter((entry) => entry.priority >= 0);
    }

    if (keyword) {
      list = list.filter((entry) => {
        const title = getFriendlyComfyNodeTitle(entry.node).toLowerCase();
        const type = String(entry.node.type || "").toLowerCase();
        const id = String(entry.node.nodeId || entry.node.id || "").toLowerCase();
        const widgetText = (entry.node.widgets || []).map((w) => String(w.name || "").toLowerCase()).join(" ");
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
      const aRank = a.priority >= 0 ? a.priority : 100;
      const bRank = b.priority >= 0 ? b.priority : 100;
      if (aRank !== bRank) return aRank - bRank;
      return a.index - b.index;
    });

    return {
      visible: list.map((entry) => entry.node),
      totalCount: nodes.length,
      keyCount: nodes.filter((n) => classifyComfyNodePriority(n) >= 0).length
    };
  }

  function isNodeCollapsed(nodeId) {
    const comfy = getComfyState();
    const wfKey = comfy.currentWorkflowKey || "default";
    const map = comfy.collapsedByWorkflow && comfy.collapsedByWorkflow[wfKey];
    if (map && Object.prototype.hasOwnProperty.call(map, nodeId)) {
      return Boolean(map[nodeId]);
    }
    return false;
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

  async function captureImageForSlot(paramKey) {
    const comfy = getComfyState();
    if (!modules.workspace || typeof modules.workspace.captureCurrentDocumentImage !== "function") {
      modules.ui.logToWorkspace("Photoshop 图像捕获模块不可用", "error");
      return;
    }
    try {
      const asset = await modules.workspace.captureCurrentDocumentImage();
      if (!asset) return;
      comfy.imageAssets[paramKey] = asset;
      refreshUI();
      modules.ui.logToWorkspace(
        pickText("已捕获 Photoshop 图像到节点参数 {key}", "Captured Photoshop image for {key}", { key: paramKey }),
        "success"
      );
    } catch (error) {
      modules.ui.logToWorkspace(`捕获 Photoshop 图像失败：${error.message || error}`, "error");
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

  function renderWidgetControl(node, widget) {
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
      const hasAsset = Boolean(asset && (asset.dataUrl || asset.uploadDataUrl));
      const previewSrc = hasAsset
        ? (modules.workspace && typeof modules.workspace.getImageAssetPreviewSrc === "function"
            ? modules.workspace.getImageAssetPreviewSrc(asset)
            : asset.dataUrl || asset.uploadDataUrl)
        : "";
      const metaText = hasAsset
        ? formatImageAssetMeta(asset)
        : comfy.autoCaptureSelection
          ? pickText("未绑定 · 运行时自动抓取当前 PS 选区", "Unbound · Auto-captures active PS selection on Run")
          : pickText("点击「捕获 PS」或「本地」加载图像", "Click Capture PS or Local to load image");
      const maskBadge = widget.isMaskInput
        ? `<span class="comfy-widget-badge">${esc(pickText("蒙版", "Mask"))}</span>`
        : "";

      return `
        <div class="comfy-image-slot ${hasAsset ? "is-filled" : ""}" data-comfy-drop-key="${escapedKey}">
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
              <button class="mini-btn" type="button" data-action="comfy-capture-image" data-comfy-key="${escapedKey}">${esc(hasAsset ? pickText("重抓 PS", "Recapture") : pickText("捕获 PS", "Capture PS"))}</button>
              <button class="mini-btn" type="button" data-action="comfy-local-image" data-comfy-key="${escapedKey}">${esc(pickText("本地", "Local"))}</button>
              ${hasAsset ? `<button class="mini-btn" type="button" data-action="comfy-clear-image" data-comfy-key="${escapedKey}">${esc(pickText("清空", "Clear"))}</button>` : ""}
            </div>
          </div>
          <input type="file" accept="image/*" data-comfy-local-image="${escapedKey}" hidden />
        </div>
      `;
    }

    if (widget.name === "control_after_generate") {
      const labels = {
        fixed: pickText("固定 (fixed)", "fixed"),
        randomize: pickText("每次随机 (randomize)", "randomize"),
        increment: pickText("每次递增 (+1)", "increment"),
        decrement: pickText("每次递减 (-1)", "decrement")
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
      return `
        <div class="comfy-seed-row">
          <input class="field-input comfy-field-input" type="number" step="1" data-comfy-param="${escapedKey}" data-comfy-type="INT" value="${esc(String(currentValue ?? 0))}" />
          <button class="mini-btn comfy-seed-rand-btn" type="button" data-action="comfy-randomize-seed" data-comfy-key="${escapedKey}" title="${esc(pickText("生成随机种子", "Randomize seed"))}">🎲</button>
        </div>
      `;
    }

    if (widget.widgetType === "INT" || widget.widgetType === "FLOAT") {
      const step = cfg.step !== undefined ? cfg.step : widget.widgetType === "INT" ? 1 : 0.01;
      const minAttr = cfg.min !== undefined ? `min="${esc(String(cfg.min))}"` : "";
      const maxAttr = cfg.max !== undefined ? `max="${esc(String(cfg.max))}"` : "";
      return `<input class="field-input comfy-field-input" type="number" ${minAttr} ${maxAttr} step="${esc(String(step))}" data-comfy-param="${escapedKey}" data-comfy-type="${esc(widget.widgetType)}" value="${esc(String(currentValue ?? ""))}" />`;
    }

    const isPromptTextarea =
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
      return `
        <div class="comfy-prompt-wrap">
          ${fxBtn ? `<div class="comfy-prompt-toolbar">${fxBtn}</div>` : ""}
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
    const collapsed = isNodeCollapsed(nodeId);
    const widgets = (Array.isArray(node.widgets) ? node.widgets : []).filter((w) => {
      if (!w) return false;
      // Hide read-only connected inputs in compact key mode to keep UI clean
      if (w.isConnected && !comfy.showAllNodes) return false;
      return true;
    });
    if (widgets.length === 0) return "";

    return `
      <article class="comfy-node-card ${collapsed ? "is-collapsed" : ""}" data-comfy-node-id="${esc(nodeId)}">
        <header class="comfy-node-header" draggable="true" data-comfy-drag-node="${esc(nodeId)}" title="${esc(pickText("点击折叠/展开，拖动调整节点顺序", "Click to fold/unfold, drag to reorder"))}">
          <span class="comfy-node-grip" aria-hidden="true">⋮⋮</span>
          <span class="comfy-node-title">${esc(title)}</span>
          <span class="comfy-node-meta">#${esc(nodeId)}${typeName && typeName !== title ? ` · ${esc(typeName)}` : ""}</span>
          <button class="comfy-node-toggle-btn" type="button" data-action="comfy-toggle-node" data-comfy-node-id="${esc(nodeId)}" aria-expanded="${collapsed ? "false" : "true"}">${collapsed ? "▸" : "▾"}</button>
        </header>
        <div class="comfy-node-body" ${collapsed ? "hidden" : ""}>
          ${widgets
            .map((w) => {
              const fullWidth =
                w.isImageInput ||
                (w.widgetType === "STRING" &&
                  (w.config?.multiline || /prompt|text|caption/i.test(`${node.type || ""} ${w.name || ""}`)));
              return `
                <div class="comfy-widget-row ${fullWidth ? "is-stacked" : ""}">
                  <label class="comfy-widget-label" title="${esc(w.config?.tooltip || `${nodeId}.${w.name}`)}">${esc(w.name)}</label>
                  <div class="comfy-widget-control">${renderWidgetControl(node, w)}</div>
                </div>
              `;
            })
            .join("")}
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
    const hostLabel = getServerHostLabel(comfy.url);
    const statusClass = comfy.connecting ? "is-pending" : comfy.connected ? "is-connected" : "is-disconnected";
    const statusText = comfy.connecting
      ? pickText("连接中...", "Connecting...")
      : comfy.connected
        ? pickText("已连接", "Connected")
        : pickText("未连接", "Disconnected");
    const subParts = [hostLabel];
    if (comfy.currentWorkflowName) subParts.push(comfy.currentWorkflowName);
    else if (comfy.connected && comfy.workflows.length) {
      subParts.push(pickText("{count} 个工作流", "{count} workflows", { count: comfy.workflows.length }));
    }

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

  function renderPanel() {
    const comfy = getComfyState();
    const wfFilter = String(comfy.workflowSearch || "").trim().toLowerCase();
    const serverWorkflows = (Array.isArray(comfy.workflows) ? comfy.workflows : []).filter(
      (wf) => !wfFilter || String(wf.name || "").toLowerCase().includes(wfFilter)
    );
    const localWorkflows = (Array.isArray(comfy.localWorkflows) ? comfy.localWorkflows : []).filter(
      (wf) => !wfFilter || String(wf.name || "").toLowerCase().includes(wfFilter)
    );
    const totalWorkflows = (comfy.workflows || []).length + (comfy.localWorkflows || []).length;
    const isLocalSelected = String(comfy.currentWorkflowKey || "").startsWith("local:");
    const stats = comfy.systemStats;
    const { visible: visibleNodes, totalCount, keyCount } = getVisibleNodes();

    const serverOptionsHtml = serverWorkflows.length
      ? `<optgroup label="${esc(pickText("服务器工作流", "Server Workflows"))} (${serverWorkflows.length})">${serverWorkflows
          .map((wf) => {
            const key = `server:${wf.path}`;
            return `<option value="${esc(key)}" ${comfy.currentWorkflowKey === key ? "selected" : ""}>${esc(wf.name)}</option>`;
          })
          .join("")}</optgroup>`
      : "";

    const localOptionsHtml = localWorkflows.length
      ? `<optgroup label="${esc(pickText("本地导入工作流", "Imported Local Workflows"))} (${localWorkflows.length})">${localWorkflows
          .map((wf) => `<option value="${esc(wf.key)}" ${comfy.currentWorkflowKey === wf.key ? "selected" : ""}>📁 ${esc(wf.name)}</option>`)
          .join("")}</optgroup>`
      : "";

    const statsBarHtml =
      comfy.connected && stats
        ? `<div class="comfy-stats-strip">
             ${stats.gpuSummary ? `<span class="comfy-stat-chip">${esc(stats.gpuSummary)}</span>` : ""}
             ${stats.comfyVersion ? `<span class="comfy-stat-chip">v${esc(stats.comfyVersion)}</span>` : ""}
             <span class="comfy-stat-chip">${esc(pickText("队列", "Queue"))}: ${Number(stats.queueRunning) || 0}/${Number(stats.queuePending) || 0}</span>
           </div>`
        : comfy.lastError
          ? `<div class="comfy-error-strip">${esc(comfy.lastError)}</div>`
          : "";

    const nodesHtml = !comfy.currentWorkflow
      ? `<div class="empty-panel comfy-empty-state">
           <h4>${esc(pickText("选择或导入 ComfyUI 工作流", "Select or Import a ComfyUI Workflow"))}</h4>
           <p>${esc(pickText("连接本地/局域网 ComfyUI 后可直接拉取工作流列表，也支持直接导入 .json 工作流或带工作流信息的 .png 原图。", "Connect to your ComfyUI server to browse workflows, or import a .json workflow / ComfyUI .png directly."))}</p>
         </div>`
      : visibleNodes.length === 0
        ? `<div class="empty-panel comfy-empty-state">
             <h4>${esc(pickText("未找到匹配的节点参数", "No matching node parameters"))}</h4>
             <p>${esc(totalCount > 0 ? pickText("可切换「全部节点」或清空搜索词查看全部 {total} 个节点。", "Switch to All Nodes or clear filter to inspect all {total} nodes.", { total: totalCount }) : pickText("该工作流没有暴露可编辑参数，仍可直接运行。", "This workflow has no editable widgets, but you can still run it."))}</p>
           </div>`
        : `<div class="comfy-nodes-list">${visibleNodes.map(renderNodeCard).join("")}</div>`;

    return `
      <div class="comfy-bridge-panel">
        <section class="comfy-section comfy-connection-section">
          <div class="comfy-connection-row">
            <input
              id="comfyServerUrlInput"
              class="field-input comfy-url-input"
              type="text"
              list="comfyRecentUrlList"
              value="${esc(comfy.url)}"
              placeholder="http://127.0.0.1:8188"
            />
            <datalist id="comfyRecentUrlList">
              ${(comfy.recentUrls || []).map((u) => `<option value="${esc(u)}"></option>`).join("")}
            </datalist>
            <button class="mini-btn comfy-connect-btn" type="button" data-action="comfy-connect" ${comfy.connecting ? "disabled" : ""}>
              ${esc(comfy.connecting ? pickText("连接中", "...") : comfy.connected ? pickText("重连", "Reconnect") : pickText("连接", "Connect"))}
            </button>
          </div>
          ${statsBarHtml}
        </section>

        <section class="comfy-section comfy-workflow-section">
          <div class="comfy-workflow-select-row">
            <select id="comfyWorkflowSelect" class="field-input comfy-workflow-select" data-action="comfy-select-workflow">
              <option value="">-- ${esc(pickText("选择工作流", "Select Workflow"))} (${totalWorkflows}) --</option>
              ${serverOptionsHtml}
              ${localOptionsHtml}
            </select>
            <button class="mini-btn" type="button" data-action="comfy-refresh-workflows" ${comfy.loadingWorkflows ? "disabled" : ""} title="${esc(pickText("刷新节点定义与工作流列表", "Refresh node info & workflows"))}">
              ${esc(comfy.loadingWorkflows ? "..." : pickText("刷新", "Refresh"))}
            </button>
          </div>
          <div class="comfy-workflow-tools">
            <button class="mini-btn" type="button" data-action="comfy-import-workflow">${esc(pickText("导入 JSON / PNG", "Import JSON / PNG"))}</button>
            ${
              isLocalSelected
                ? `<button class="mini-btn" type="button" data-action="comfy-delete-local-workflow">${esc(pickText("删本地", "Remove"))}</button>`
                : ""
            }
            ${
              totalWorkflows > 8
                ? `<input id="comfyWorkflowSearchInput" class="field-input comfy-inline-search" type="search" value="${esc(comfy.workflowSearch || "")}" placeholder="${esc(pickText("筛选工作流...", "Filter workflows..."))}" />`
                : ""
            }
            <input id="comfyLocalWorkflowFileInput" type="file" accept=".json,.png,application/json,image/png" hidden />
          </div>
          <div class="comfy-options-strip">
            <label class="comfy-option-check" title="${esc(pickText("未手动绑定图片的图像节点，运行时自动抓取当前 PS 选区或画布", "Auto-capture active PS selection into unbound LoadImage nodes on Run"))}">
              <input type="checkbox" data-comfy-option="autoCaptureSelection" ${comfy.autoCaptureSelection ? "checked" : ""} />
              <span>${esc(pickText("自动抓选区", "Auto Capture"))}</span>
            </label>
            <label class="comfy-option-check" title="${esc(pickText("生成完成后自动按原选区贴回 Photoshop（支持不规则选区与对齐校色）", "Automatically place generated outputs back into Photoshop"))}">
              <input type="checkbox" data-comfy-option="autoReturnToPhotoshop" ${comfy.autoReturnToPhotoshop ? "checked" : ""} />
              <span>${esc(pickText("自动贴回", "Auto Place"))}</span>
            </label>
            <label class="comfy-option-check" title="${esc(pickText("默认优先下载 SaveImage 输出；勾选后同时下载 PreviewImage 临时预览图", "Include temporary PreviewImage outputs alongside SaveImage"))}">
              <input type="checkbox" data-comfy-option="includeTempOutputs" ${comfy.includeTempOutputs ? "checked" : ""} />
              <span>${esc(pickText("含预览图", "Include Temp"))}</span>
            </label>
          </div>
        </section>

        ${
          comfy.currentWorkflow
            ? `<section class="comfy-section comfy-params-section">
                 <div class="comfy-params-toolbar">
                   <span class="comfy-section-title">${esc(pickText("节点参数", "Parameters"))} (${visibleNodes.length}/${totalCount})</span>
                   <div class="comfy-params-toolbar-right">
                     ${
                       keyCount > 0 && keyCount < totalCount
                         ? `<div class="comfy-mode-switch" role="group">
                              <button class="mini-btn ${!comfy.showAllNodes ? "is-active" : ""}" type="button" data-action="comfy-nodes-mode" data-mode="key">${esc(pickText("关键", "Key"))}</button>
                              <button class="mini-btn ${comfy.showAllNodes ? "is-active" : ""}" type="button" data-action="comfy-nodes-mode" data-mode="all">${esc(pickText("全部", "All"))}</button>
                            </div>`
                         : ""
                     }
                     ${
                       totalCount > 3
                         ? `<input id="comfyNodeSearchInput" class="field-input comfy-inline-search" type="search" value="${esc(comfy.nodeSearch || "")}" placeholder="${esc(pickText("搜节点/参数...", "Search nodes..."))}" />`
                         : ""
                     }
                   </div>
                 </div>
                 ${nodesHtml}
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

    const boundImages = {};
    let sourceDocument = null;
    const imageNodes = (comfy.currentNodes || []).flatMap((node) =>
      (node.widgets || [])
        .filter((w) => w && w.isImageInput)
        .map((w) => ({
          key: `${node.nodeId || node.id}.${w.name}`,
          isMask: Boolean(w.isMaskInput)
        }))
    );

    for (const slot of imageNodes) {
      const asset = comfy.imageAssets[slot.key];
      if (asset && (asset.uploadDataUrl || asset.dataUrl || asset.base64)) {
        boundImages[slot.key] = {
          dataUrl: asset.uploadDataUrl || asset.dataUrl || "",
          base64: asset.uploadBase64 || asset.base64 || "",
          mimeType: asset.uploadMimeType || asset.mimeType || "image/png",
          filename: asset.name || "ps_input.png"
        };
        if (!sourceDocument && asset.source !== "local-file" && asset.document) {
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
    const hasUnboundImageSlots =
      hasImageInputs && (imageNodes.length === 0 || imageNodes.some((slot) => !boundImages[slot.key]));

    let fallbackImage = null;
    let fallbackMask = null;

    if (hasUnboundImageSlots && comfy.autoCaptureSelection) {
      try {
        const captured = await modules.workspace.captureCurrentDocumentImage();
        if (captured && (captured.uploadDataUrl || captured.dataUrl)) {
          fallbackImage = {
            dataUrl: captured.uploadDataUrl || captured.dataUrl,
            mimeType: captured.uploadMimeType || captured.mimeType || "image/jpeg",
            filename: "pixelrunner_ps_selection.jpg"
          };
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

    if (!sourceDocument) {
      try {
        const docInfo = await modules.runtime.callHost("photoshop.getActiveDocumentInfo", [], { timeoutMs: 8000 });
        if (docInfo && docInfo.hasActiveDocument) sourceDocument = docInfo;
      } catch (_) {}
    }

    const timeoutSec = Math.max(120, Number(modules.state.state.settings.timeout) || 600);
    const payload = {
      provider: "comfyui",
      providerLabel: "ComfyUI",
      appId: comfy.currentWorkflowKey || "comfyui",
      appName: `ComfyUI · ${comfy.currentWorkflowName || "工作流"}`,
      url: normalizeComfyServerUrl(comfy.url),
      workflow: comfy.currentWorkflow,
      workflowName: comfy.currentWorkflowName || "工作流",
      editedValues: { ...(comfy.nodeValues || {}) },
      boundImages,
      fallbackImage,
      fallbackMask,
      autoReturnToPhotoshop: comfy.autoReturnToPhotoshop !== false,
      includeTempOutputs: comfy.includeTempOutputs === true,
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
      const req = modules.workspace.buildAutoPlacementHostRequest(resultPayload);
      const res = await modules.runtime.callHost(req.method, [req.payload], { timeoutMs: req.timeoutMs });
      if (res && res.placed) {
        item.returned = true;
        placedCount += 1;
      }
    }
    refreshUI();
    modules.ui.logToWorkspace(`已将 ${placedCount} 张 ComfyUI 结果贴回 Photoshop。`, "success");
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

      // Header click toggles collapse unless clicking drag handle or button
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
        const urlInput = document.getElementById("comfyServerUrlInput");
        const url = urlInput ? urlInput.value.trim() : comfy.url;
        await connectServer({ url, forceRefresh: true, autoFetchWorkflows: true });
        return;
      }

      if (action === "comfy-refresh-workflows") {
        await refreshWorkflowList({ forceRefresh: true });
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

      if (action === "comfy-randomize-seed") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        if (!key) return;
        const nextSeed = Math.floor(Math.random() * 0xffffffffffff);
        setParamValue(key, nextSeed);
        const input = container.querySelector(`[data-comfy-param="${CSS.escape ? CSS.escape(key) : key}"]`);
        if (input) input.value = String(nextSeed);
        return;
      }

      if (action === "comfy-capture-image") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        if (key) await captureImageForSlot(key);
        return;
      }

      if (action === "comfy-local-image") {
        const key = String(target.getAttribute("data-comfy-key") || "");
        if (key) await selectLocalImageForSlot(key);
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

      if (target.id === "comfyServerUrlInput") {
        comfy.url = normalizeComfyServerUrl(target.value);
        await persistConfig();
        return;
      }

      if (target.id === "comfyWorkflowSelect") {
        const key = String(target.value || "").trim();
        if (!key) return;
        if (key.startsWith("local:")) {
          const localEntry = comfy.localWorkflows.find((item) => item.key === key);
          if (localEntry) await loadLocalWorkflowEntry(localEntry);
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
        const file = target.files[0];
        const reader = new FileReader();
        reader.onload = () => {
          comfy.imageAssets[localImgKey] = {
            id: modules.runtime.createId("comfy-img"),
            source: "local-file",
            name: file.name || "local.png",
            mimeType: file.type || "image/png",
            dataUrl: String(reader.result || ""),
            uploadDataUrl: String(reader.result || "")
          };
          refreshUI();
        };
        reader.readAsDataURL(file);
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

      if (target.id === "comfyWorkflowSearchInput") {
        comfy.workflowSearch = target.value || "";
        refreshUI();
        const nextInput = document.getElementById("comfyWorkflowSearchInput");
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(nextInput.value.length, nextInput.value.length);
        }
        return;
      }

      if (target.id === "comfyNodeSearchInput") {
        comfy.nodeSearch = target.value || "";
        refreshUI();
        const nextInput = document.getElementById("comfyNodeSearchInput");
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(nextInput.value.length, nextInput.value.length);
        }
        return;
      }

      const paramKey = target.getAttribute && target.getAttribute("data-comfy-param");
      if (paramKey && target.type !== "checkbox") {
        const value = target.type === "number" ? (target.value === "" ? "" : Number(target.value)) : target.value;
        setParamValue(paramKey, value);
      }
    });

    container.addEventListener("keydown", async (event) => {
      if (!isComfyModeActive()) return;
      if (event.key === "Enter" && event.target && event.target.id === "comfyServerUrlInput") {
        event.preventDefault();
        await connectServer({ url: event.target.value.trim(), forceRefresh: true, autoFetchWorkflows: true });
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
    loadLocalWorkflowEntry,
    importLocalWorkflow,
    registerImportedWorkflow,
    renderMeta,
    renderPanel,
    renderWorkspace: refreshUI,
    setParamValueFromExternal,
    buildComfyRunPayload,
    applySeedUpdates,
    recordTaskResults,
    markTaskResultsReturned,
    getServerHostLabel
  };
})(window);
