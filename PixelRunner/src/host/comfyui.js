import {
  DEFAULT_COMFYUI_URL,
  convertToApiPrompt,
  extractComfyOutputImages,
  extractPngComfyWorkflow,
  formatComfyPromptError,
  injectUploadedImagesIntoPrompt,
  normalizeComfyServerUrl,
  normalizeWorkflowPath,
  parseWorkflowWidgets,
  toComfyWebSocketUrl
} from "../shared/comfyui-workflow.js";

const REQUEST_TIMEOUT_MS = 30000;
const POLL_HTTP_TIMEOUT_MS = 10000;
const DOWNLOAD_TIMEOUT_MS = 60000;
const INTERRUPT_TIMEOUT_MS = 8000;
const MONITOR_IDLE_MS = 10 * 60 * 1000;

const objectInfoCacheByUrl = new Map();
const activeTasks = new Map(); // promptId -> { url, clientId, cancelled, controllers: Set, monitor, nodeTitleMap, startedAt }

function normalizeRequest(args) {
  const source = Array.isArray(args) ? args[0] : args;
  return source && typeof source === "object" ? source : {};
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createAbortError(message = "ComfyUI 任务已取消") {
  const error = new Error(message);
  error.name = "AbortError";
  error.cancelled = true;
  return error;
}

function parseDataUrl(value) {
  const match = String(value || "").trim().match(/^data:([^;,]+)?;base64,(.+)$/i);
  if (!match) return null;
  return {
    mimeType: String(match[1] || "image/png").trim() || "image/png",
    base64: String(match[2] || "").trim()
  };
}

function base64ToUint8Array(base64) {
  const clean = String(base64 || "").replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function arrayBufferToBase64(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || 0);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize)));
  }
  return btoa(binary);
}

function mimeToExtension(mimeType) {
  const lower = String(mimeType || "").toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  return "png";
}

function filenameToMime(filename, headerMime = "") {
  const cleanHeader = String(headerMime || "").split(";")[0].trim().toLowerCase();
  if (cleanHeader && cleanHeader.startsWith("image/")) return cleanHeader;
  const ext = String(filename || "").split(".").pop().toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  return "image/png";
}

function asciiToBytes(text) {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

function sanitizeUploadFilename(name, fallbackExt = "png") {
  const base = String(name || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/[^\x20-\x7e]/g, "_")
    .trim();
  if (!base) return `pixelrunner_input.${fallbackExt}`;
  return /\.[a-z0-9]{2,5}$/i.test(base) ? base : `${base}.${fallbackExt}`;
}

async function fetchWithTimeout(url, options = {}, { timeoutMs = REQUEST_TIMEOUT_MS, task = null, label = "ComfyUI 请求", bodyMode = "json" } = {}) {
  if (task && task.cancelled) throw createAbortError();
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      controller?.abort();
    } catch (_) {}
  }, Math.max(1000, Number(timeoutMs) || REQUEST_TIMEOUT_MS));

  if (task && controller) task.controllers.add(controller);

  try {
    const requestOptions = { ...options };
    if (controller) requestOptions.signal = controller.signal;
    const response = await fetch(url, requestOptions);
    let body = null;
    if (bodyMode === "json" && response.ok) {
      body = await response.json();
    } else if (bodyMode === "jsonOrText") {
      if (response.ok) {
        body = { json: await response.json(), text: "" };
      } else {
        const text = await response.text();
        let json = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch (_) {}
        body = { json, text };
      }
    } else if (bodyMode === "arrayBuffer" && response.ok) {
      body = await response.arrayBuffer();
    } else if (bodyMode === "text") {
      body = await response.text();
    }
    if (task && task.cancelled) throw createAbortError();
    return { response, body };
  } catch (error) {
    if (task && task.cancelled) throw createAbortError();
    if (timedOut) throw new Error(`${label}超时，请确认 ComfyUI 服务是否运行正常`);
    throw error;
  } finally {
    clearTimeout(timer);
    if (task && controller) task.controllers.delete(controller);
  }
}

function summarizeSystemStats(stats) {
  const system = stats && typeof stats === "object" ? stats.system || {} : {};
  const devices = Array.isArray(stats && stats.devices) ? stats.devices : [];
  const primary = devices[0] || null;
  let gpuSummary = "";
  if (primary) {
    const rawName = String(primary.name || primary.type || "GPU")
      .replace(/^cuda:\d+\s*/i, "")
      .replace(/\s*:\s*cudaMallocAsync/i, "")
      .trim();
    const vramTotalGb = Number(primary.vram_total) > 0 ? (Number(primary.vram_total) / (1024 ** 3)).toFixed(1) : "";
    const vramFreeGb = Number(primary.vram_free) > 0 ? (Number(primary.vram_free) / (1024 ** 3)).toFixed(1) : "";
    gpuSummary = vramTotalGb
      ? `${rawName} (${vramFreeGb}/${vramTotalGb} GB)`
      : rawName;
  }
  return {
    comfyVersion: String(system.comfyui_version || "").trim(),
    os: String(system.os || "").trim(),
    gpuSummary
  };
}

function extractQueueCounts(queueBody) {
  const running = Array.isArray(queueBody && queueBody.queue_running) ? queueBody.queue_running.length : 0;
  const pending = Array.isArray(queueBody && queueBody.queue_pending) ? queueBody.queue_pending.length : 0;
  return { queueRunning: running, queuePending: pending };
}

function createComfyProgressMonitor(baseUrl, clientId, nodeTitleMap = {}) {
  const monitor = {
    clientId,
    promptId: "",
    phase: "queued",
    step: null,
    currentNodeId: "",
    currentNodeTitle: "",
    queueRemaining: null,
    executionError: null,
    interrupted: false,
    channel: "unavailable",
    updatedAt: Date.now(),
    socket: null,
    idleTimer: null,
    touch() {
      clearTimeout(monitor.idleTimer);
      monitor.idleTimer = setTimeout(() => monitor.dispose(), MONITOR_IDLE_MS);
      monitor.idleTimer?.unref?.();
    },
    dispose() {
      clearTimeout(monitor.idleTimer);
      monitor.idleTimer = null;
      const sock = monitor.socket;
      monitor.socket = null;
      if (sock) {
        sock.onopen = sock.onmessage = sock.onerror = sock.onclose = null;
        try {
          sock.close();
        } catch (_) {}
      }
    }
  };

  if (typeof globalThis.WebSocket !== "function") {
    monitor.channel = "unsupported";
    return monitor;
  }

  try {
    const wsUrl = toComfyWebSocketUrl(baseUrl, clientId);
    const sock = new globalThis.WebSocket(wsUrl);
    monitor.socket = sock;
    monitor.channel = "connecting";
    monitor.touch();

    sock.onopen = () => {
      if (monitor.socket !== sock) return;
      monitor.channel = "connected";
      monitor.touch();
    };
    sock.onmessage = (event) => {
      if (monitor.socket !== sock) return;
      if (typeof event.data !== "string") return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      if (!msg || typeof msg !== "object") return;
      const type = String(msg.type || "");
      const data = msg.data && typeof msg.data === "object" ? msg.data : {};
      const matchesPrompt = !monitor.promptId || !data.prompt_id || String(data.prompt_id) === String(monitor.promptId);

      if (type === "status") {
        const execInfo = data.status && data.status.exec_info;
        if (execInfo && Number.isFinite(Number(execInfo.queue_remaining))) {
          monitor.queueRemaining = Number(execInfo.queue_remaining);
        }
        monitor.updatedAt = Date.now();
        monitor.touch();
        return;
      }
      if (!matchesPrompt) return;

      if (type === "execution_start") {
        monitor.phase = "running";
        monitor.step = null;
        monitor.updatedAt = Date.now();
        monitor.touch();
      } else if (type === "executing") {
        if (data.node == null) {
          monitor.currentNodeId = "";
          monitor.currentNodeTitle = "";
          monitor.step = null;
        } else {
          const nid = String(data.node);
          monitor.phase = "running";
          monitor.currentNodeId = nid;
          monitor.currentNodeTitle = String(nodeTitleMap[nid] || `#${nid}`);
          monitor.step = null;
        }
        monitor.updatedAt = Date.now();
        monitor.touch();
      } else if (type === "progress") {
        const value = Number(data.value);
        const max = Number(data.max);
        if (Number.isFinite(value) && Number.isFinite(max) && max > 0) {
          monitor.phase = "running";
          monitor.step = { value, max };
          if (data.node != null) {
            const nid = String(data.node);
            monitor.currentNodeId = nid;
            monitor.currentNodeTitle = String(nodeTitleMap[nid] || monitor.currentNodeTitle || `#${nid}`);
          }
          monitor.updatedAt = Date.now();
          monitor.touch();
        }
      } else if (type === "execution_error") {
        const nodeId = String(data.node_id || "");
        const nodeType = String(data.node_type || "");
        const exMsg = String(data.exception_message || "ComfyUI 节点执行出错").trim();
        monitor.executionError = `[#${nodeId || "?"} ${nodeType || "Node"}] ${exMsg}`;
        monitor.updatedAt = Date.now();
      } else if (type === "execution_interrupted") {
        monitor.interrupted = true;
        monitor.updatedAt = Date.now();
      }
    };
    sock.onerror = () => {
      if (monitor.socket !== sock) return;
      monitor.channel = "error";
    };
    sock.onclose = () => {
      if (monitor.socket !== sock) return;
      monitor.socket = null;
      monitor.channel = "closed";
    };
  } catch (_) {
    monitor.channel = "error";
  }

  return monitor;
}

function cleanupActiveTask(promptId) {
  const key = String(promptId || "").trim();
  if (!key) return;
  const entry = activeTasks.get(key);
  if (!entry) return;
  activeTasks.delete(key);
  for (const controller of entry.controllers) {
    try {
      controller.abort();
    } catch (_) {}
  }
  entry.controllers.clear();
  entry.monitor?.dispose?.();
}

export function clearComfyObjectInfoCache(url = "") {
  if (url) {
    objectInfoCacheByUrl.delete(normalizeComfyServerUrl(url));
  } else {
    objectInfoCacheByUrl.clear();
  }
}

async function ensureObjectInfo(url, { forceRefresh = false, task = null } = {}) {
  const normalizedUrl = normalizeComfyServerUrl(url);
  if (!forceRefresh && objectInfoCacheByUrl.has(normalizedUrl)) {
    return objectInfoCacheByUrl.get(normalizedUrl);
  }
  const req = await fetchWithTimeout(
    `${normalizedUrl}/object_info`,
    { method: "GET" },
    { timeoutMs: REQUEST_TIMEOUT_MS, task, label: "获取 ComfyUI 节点信息", bodyMode: "json" }
  );
  if (!req.response.ok || !req.body || typeof req.body !== "object") {
    throw new Error(`获取 ComfyUI 节点信息失败（HTTP ${req.response.status}）`);
  }
  objectInfoCacheByUrl.set(normalizedUrl, req.body);
  return req.body;
}

async function uploadImageToComfy(baseUrl, imageAsset, fallbackName, task) {
  let mimeType = "image/png";
  let base64 = "";
  let filename = fallbackName || "pixelrunner_input.png";

  if (typeof imageAsset === "string") {
    const parsed = parseDataUrl(imageAsset);
    if (parsed) {
      mimeType = parsed.mimeType;
      base64 = parsed.base64;
    } else {
      base64 = imageAsset;
    }
  } else if (imageAsset && typeof imageAsset === "object") {
    const dataUrl = String(imageAsset.uploadDataUrl || imageAsset.dataUrl || "").trim();
    const parsed = dataUrl ? parseDataUrl(dataUrl) : null;
    if (parsed) {
      mimeType = parsed.mimeType;
      base64 = parsed.base64;
    } else {
      base64 = String(imageAsset.uploadBase64 || imageAsset.base64 || "").trim();
      mimeType = String(imageAsset.uploadMimeType || imageAsset.mimeType || "image/png").trim() || "image/png";
    }
    if (imageAsset.filename || imageAsset.name) {
      filename = String(imageAsset.filename || imageAsset.name);
    }
  }

  if (!base64) throw new Error("待上传的图片数据为空");

  const ext = mimeToExtension(mimeType);
  const safeName = sanitizeUploadFilename(filename, ext);
  const imgBytes = base64ToUint8Array(base64);
  const boundary = `----PixelRunnerBoundary${Date.now()}${Math.random().toString(16).slice(2, 10)}`;

  const partOverwrite = asciiToBytes(
    `--${boundary}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n`
  );
  const partImageHeader = asciiToBytes(
    `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${safeName}"\r\nContent-Type: ${mimeType}\r\n\r\n`
  );
  const partFooter = asciiToBytes(`\r\n--${boundary}--\r\n`);

  const bodyBytes = new Uint8Array(
    partOverwrite.length + partImageHeader.length + imgBytes.length + partFooter.length
  );
  let offset = 0;
  bodyBytes.set(partOverwrite, offset);
  offset += partOverwrite.length;
  bodyBytes.set(partImageHeader, offset);
  offset += partImageHeader.length;
  bodyBytes.set(imgBytes, offset);
  offset += imgBytes.length;
  bodyBytes.set(partFooter, offset);

  const req = await fetchWithTimeout(
    `${baseUrl}/upload/image`,
    {
      method: "POST",
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`
      },
      body: bodyBytes.buffer
    },
    { timeoutMs: REQUEST_TIMEOUT_MS, task, label: "上传图片到 ComfyUI", bodyMode: "jsonOrText" }
  );

  if (!req.response.ok) {
    throw new Error(`上传图片到 ComfyUI 失败（HTTP ${req.response.status}）`);
  }
  const data = req.body && req.body.json ? req.body.json : {};
  const uploadedName = String(data.name || safeName);
  const subfolder = String(data.subfolder || "").trim();
  return subfolder ? `${subfolder}/${uploadedName}` : uploadedName;
}

function parseWorkflowListResponse(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    const rawPath =
      typeof item === "string"
        ? item
        : item && typeof item === "object"
          ? String(item.path || item.name || "")
          : "";
    if (!rawPath || !/\.json$/i.test(rawPath)) continue;
    const path = normalizeWorkflowPath(rawPath);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const name = path.replace(/\.json$/i, "");
    out.push({ name, path, source: "server" });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  return out;
}

export async function connectComfyUi(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  if (req.forceRefresh !== false) {
    clearComfyObjectInfoCache(url);
  }

  const statsReq = await fetchWithTimeout(
    `${url}/system_stats`,
    { method: "GET" },
    { timeoutMs: Number(req.timeoutMs) || 12000, label: "连接 ComfyUI", bodyMode: "json" }
  );
  if (!statsReq.response.ok) {
    throw new Error(`连接 ComfyUI 失败（HTTP ${statsReq.response.status}）`);
  }

  let queueCounts = { queueRunning: 0, queuePending: 0 };
  try {
    const queueReq = await fetchWithTimeout(
      `${url}/queue`,
      { method: "GET" },
      { timeoutMs: 6000, label: "读取 ComfyUI 队列", bodyMode: "json" }
    );
    if (queueReq.response.ok && queueReq.body) {
      queueCounts = extractQueueCounts(queueReq.body);
    }
  } catch (_) {}

  const summary = summarizeSystemStats(statsReq.body);
  return {
    ok: true,
    url,
    stats: statsReq.body,
    ...summary,
    ...queueCounts
  };
}

export async function listComfyUiWorkflows(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  const objectInfo = await ensureObjectInfo(url, { forceRefresh: Boolean(req.forceRefresh) });

  let workflows = [];
  let listSupported = false;
  const candidateUrls = [
    `${url}/api/userdata?dir=workflows&recurse=true`,
    `${url}/userdata?dir=workflows&recurse=true`,
    `${url}/userdata?dir=workflows`
  ];

  for (const endpoint of candidateUrls) {
    try {
      const wfReq = await fetchWithTimeout(
        endpoint,
        { method: "GET" },
        { timeoutMs: 15000, label: "获取工作流列表", bodyMode: "json" }
      );
      if (wfReq.response.ok && Array.isArray(wfReq.body)) {
        workflows = parseWorkflowListResponse(wfReq.body);
        listSupported = true;
        break;
      }
    } catch (_) {}
  }

  return {
    ok: true,
    url,
    workflows,
    listSupported,
    objectInfoCount: Object.keys(objectInfo || {}).length
  };
}

export async function loadComfyUiWorkflow(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  let workflow = req.workflow && typeof req.workflow === "object" ? req.workflow : null;
  const rawName = String(req.name || req.path || "").trim();
  const wfPath = rawName ? normalizeWorkflowPath(rawName) : "";

  if (!workflow && wfPath) {
    const encoded = encodeURIComponent(`workflows/${wfPath}`);
    const endpoints = [`${url}/api/userdata/${encoded}`, `${url}/userdata/${encoded}`];
    let lastStatus = 0;
    for (const endpoint of endpoints) {
      try {
        const wfReq = await fetchWithTimeout(
          endpoint,
          { method: "GET" },
          { timeoutMs: REQUEST_TIMEOUT_MS, label: "加载 ComfyUI 工作流", bodyMode: "json" }
        );
        lastStatus = wfReq.response.status;
        if (wfReq.response.ok && wfReq.body && typeof wfReq.body === "object") {
          workflow = wfReq.body;
          break;
        }
      } catch (_) {}
    }
    if (!workflow) {
      throw new Error(`加载工作流失败${lastStatus ? `（HTTP ${lastStatus}）` : ""}：${wfPath}`);
    }
  }

  if (!workflow || typeof workflow !== "object") {
    throw new Error("未提供有效的 ComfyUI 工作流 JSON");
  }

  let objectInfo = objectInfoCacheByUrl.get(url) || null;
  if (!objectInfo && req.skipObjectInfoFetch !== true) {
    try {
      objectInfo = await ensureObjectInfo(url, { forceRefresh: false });
    } catch (_) {
      objectInfo = null;
    }
  }

  const nodes = parseWorkflowWidgets(workflow, objectInfo);
  return {
    ok: true,
    url,
    name: rawName ? rawName.replace(/\.json$/i, "") : "导入的工作流",
    path: wfPath,
    workflow,
    nodes,
    objectInfoCount: objectInfo ? Object.keys(objectInfo).length : 0
  };
}

export async function submitComfyUiTask(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  const workflow = req.workflow;
  if (!workflow || typeof workflow !== "object") {
    throw new Error("请先加载一个 ComfyUI 工作流");
  }

  const tempTask = {
    url,
    cancelled: false,
    controllers: new Set()
  };

  const objectInfo = await ensureObjectInfo(url, { task: tempTask });
  const editedValues = req.editedValues && typeof req.editedValues === "object" ? req.editedValues : {};
  const { prompt, seedUpdates, skippedNodes } = convertToApiPrompt(workflow, objectInfo, editedValues);

  // Build friendly node title lookup for real-time WS progress display
  const nodeTitleMap = {};
  if (Array.isArray(workflow.nodes)) {
    for (const node of workflow.nodes) {
      if (node && node.id !== undefined) {
        nodeTitleMap[String(node.id)] = String(node.title || node.type || `#${node.id}`).replace(/^@37\s*/i, "").trim();
      }
    }
  } else {
    for (const [nid, node] of Object.entries(prompt)) {
      nodeTitleMap[nid] = String((node && node.class_type) || `#${nid}`);
    }
  }

  // Upload bound images and optional fallback PS selection / mask
  const boundImages = req.boundImages && typeof req.boundImages === "object" ? req.boundImages : {};
  const boundUploads = {};
  let uploadIndex = 0;
  for (const [paramKey, asset] of Object.entries(boundImages)) {
    if (!asset) continue;
    uploadIndex += 1;
    boundUploads[paramKey] = await uploadImageToComfy(
      url,
      asset,
      `pixelrunner_slot_${uploadIndex}.png`,
      tempTask
    );
  }

  let fallbackImageName = "";
  if (req.fallbackImage) {
    fallbackImageName = await uploadImageToComfy(url, req.fallbackImage, "pixelrunner_ps_capture.png", tempTask);
  }

  let fallbackMaskName = "";
  if (req.fallbackMask) {
    fallbackMaskName = await uploadImageToComfy(url, req.fallbackMask, "pixelrunner_ps_mask.png", tempTask);
  }

  const injectedNodes = injectUploadedImagesIntoPrompt(prompt, {
    boundUploads,
    fallbackImageName,
    fallbackMaskName
  });

  const clientId = `pixelrunner_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const monitor = createComfyProgressMonitor(url, clientId, nodeTitleMap);

  let queueReq;
  try {
    queueReq = await fetchWithTimeout(
      `${url}/prompt`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, client_id: clientId })
      },
      { timeoutMs: REQUEST_TIMEOUT_MS, task: tempTask, label: "提交 ComfyUI 工作流", bodyMode: "jsonOrText" }
    );
  } catch (error) {
    monitor.dispose();
    throw error;
  }

  if (!queueReq.response.ok) {
    monitor.dispose();
    const errJson = queueReq.body && queueReq.body.json;
    throw new Error(formatComfyPromptError(errJson, queueReq.response.status));
  }

  const queueData = (queueReq.body && queueReq.body.json) || {};
  const promptId = String(queueData.prompt_id || "").trim();
  if (!promptId) {
    monitor.dispose();
    throw new Error("ComfyUI 已接受请求但未返回 prompt_id");
  }

  monitor.promptId = promptId;
  activeTasks.set(promptId, {
    url,
    clientId,
    cancelled: false,
    controllers: new Set(),
    monitor,
    nodeTitleMap,
    startedAt: Date.now()
  });

  return {
    ok: true,
    taskId: promptId,
    clientId,
    status: "queued",
    seedUpdates,
    injectedNodes,
    skippedNodes,
    nodeCount: Object.keys(prompt).length
  };
}

export function readComfyUiProgress(args = []) {
  const list = Array.isArray(args) && Array.isArray(args[0]) ? args[0] : Array.isArray(args) ? args : [];
  const snapshots = [];

  for (const item of list) {
    const taskId = String((item && item.taskId) || item || "").trim();
    if (!taskId) continue;
    const entry = activeTasks.get(taskId);
    if (!entry || !entry.monitor) continue;
    const m = entry.monitor;
    snapshots.push({
      taskId,
      phase: m.phase || "queued",
      step: m.step ? { value: m.step.value, max: m.step.max } : null,
      currentNodeId: m.currentNodeId || "",
      currentNodeTitle: m.currentNodeTitle || "",
      queueRemaining: m.queueRemaining,
      channel: m.channel || "unavailable"
    });
  }

  return snapshots;
}

async function downloadComfyOutputs(baseUrl, imageInfos, task) {
  const outputs = [];
  for (let i = 0; i < imageInfos.length; i += 1) {
    const info = imageInfos[i];
    if (task && task.cancelled) throw createAbortError();
    const viewUrl =
      `${baseUrl}/view?filename=${encodeURIComponent(info.filename)}` +
      `&subfolder=${encodeURIComponent(info.subfolder || "")}` +
      `&type=${encodeURIComponent(info.type || "output")}`;
    const imgReq = await fetchWithTimeout(
      viewUrl,
      { method: "GET" },
      { timeoutMs: DOWNLOAD_TIMEOUT_MS, task, label: `下载第 ${i + 1} 张 ComfyUI 输出`, bodyMode: "arrayBuffer" }
    );
    if (!imgReq.response.ok || !imgReq.body) {
      throw new Error(`下载 ComfyUI 输出图失败（HTTP ${imgReq.response.status}）：${info.filename}`);
    }
    const headerMime = imgReq.response.headers && typeof imgReq.response.headers.get === "function"
      ? imgReq.response.headers.get("content-type")
      : "";
    const mimeType = filenameToMime(info.filename, headerMime);
    const base64 = arrayBufferToBase64(imgReq.body);
    outputs.push({
      index: i,
      filename: info.filename,
      subfolder: info.subfolder || "",
      type: info.type || "output",
      nodeId: info.nodeId || "",
      mimeType,
      outputUrl: viewUrl,
      dataUrl: `data:${mimeType};base64,${base64}`
    });
  }
  return outputs;
}

function parseHistoryExecutionError(historyEntry) {
  const status = historyEntry && historyEntry.status;
  if (!status || status.status_str !== "error") return "";
  const messages = Array.isArray(status.messages) ? status.messages : [];
  for (const entry of messages) {
    if (Array.isArray(entry) && entry[0] === "execution_error" && entry[1] && typeof entry[1] === "object") {
      const info = entry[1];
      return `[#${info.node_id || "?"} ${info.node_type || "Node"}] ${info.exception_message || "执行出错"}`;
    }
  }
  return "ComfyUI 工作流执行失败";
}

async function isPromptInQueue(baseUrl, promptId, task) {
  try {
    const req = await fetchWithTimeout(
      `${baseUrl}/queue`,
      { method: "GET" },
      { timeoutMs: 5000, task, label: "检查 ComfyUI 队列", bodyMode: "json" }
    );
    if (!req.response.ok || !req.body) return { known: false, inRunning: false, inPending: false };
    const inRunning = Array.isArray(req.body.queue_running) &&
      req.body.queue_running.some((item) => Array.isArray(item) && String(item[1]) === String(promptId));
    const inPending = Array.isArray(req.body.queue_pending) &&
      req.body.queue_pending.some((item) => Array.isArray(item) && String(item[1]) === String(promptId));
    return { known: true, inRunning, inPending };
  } catch (_) {
    return { known: false, inRunning: false, inPending: false };
  }
}

export async function pollComfyUiTask(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  const promptId = String(req.taskId || "").trim();
  if (!promptId) throw new Error("缺少 ComfyUI 任务 ID");

  const pollIntervalMs = Math.max(500, Math.min(5000, Number(req.pollIntervalMs) || 1000));
  const timeoutMs = Math.max(15000, Number(req.timeoutMs) || Number(req.timeout || 600) * 1000);
  const includeTemp = req.includeTempOutputs === true;

  let task = activeTasks.get(promptId);
  if (!task) {
    task = {
      url,
      clientId: "",
      cancelled: false,
      controllers: new Set(),
      monitor: null,
      nodeTitleMap: {},
      startedAt: Date.now()
    };
    activeTasks.set(promptId, task);
  }

  const startTime = Date.now();
  let pollCount = 0;
  let missingFromQueueStreak = 0;

  try {
    while (Date.now() - startTime < timeoutMs) {
      if (task.cancelled) throw createAbortError();
      if (task.monitor && task.monitor.interrupted) throw createAbortError("ComfyUI 任务已被中断");
      if (task.monitor && task.monitor.executionError) {
        return {
          ok: false,
          failed: true,
          taskId: promptId,
          status: "failed",
          message: task.monitor.executionError
        };
      }

      pollCount += 1;
      try {
        const remainingMs = Math.max(1000, timeoutMs - (Date.now() - startTime));
        const histReq = await fetchWithTimeout(
          `${url}/history/${encodeURIComponent(promptId)}`,
          { method: "GET" },
          { timeoutMs: Math.min(POLL_HTTP_TIMEOUT_MS, remainingMs), task, label: "查询 ComfyUI 进度", bodyMode: "json" }
        );
        if (histReq.response.ok && histReq.body && histReq.body[promptId]) {
          const entry = histReq.body[promptId];
          const errText = parseHistoryExecutionError(entry);
          if (errText) {
            return {
              ok: false,
              failed: true,
              taskId: promptId,
              status: "failed",
              message: errText
            };
          }
          const completed = Boolean(entry.status && entry.status.completed) || Boolean(entry.outputs && Object.keys(entry.outputs).length > 0);
          if (completed) {
            const imageInfos = extractComfyOutputImages(entry, { includeTemp });
            if (imageInfos.length === 0) {
              return {
                ok: false,
                failed: true,
                taskId: promptId,
                status: "failed",
                message: "工作流已执行完成，但没有产生可下载的图像输出（请确认包含 SaveImage 或 PreviewImage 节点）"
              };
            }
            const outputs = await downloadComfyOutputs(url, imageInfos, task);
            const elapsedSec = Number(((Date.now() - task.startedAt) / 1000).toFixed(1));
            return {
              ok: true,
              taskId: promptId,
              status: "succeeded",
              outputs,
              outputUrl: outputs[0].outputUrl,
              dataUrl: outputs[0].dataUrl,
              taskCostTime: elapsedSec
            };
          }
        }
      } catch (error) {
        if (task.cancelled || (error && (error.cancelled || error.name === "AbortError"))) {
          throw createAbortError();
        }
      }

      // Periodically verify the task is still in ComfyUI's queue so externally interrupted jobs don't hang.
      if (pollCount >= 4 && pollCount % 4 === 0) {
        const qState = await isPromptInQueue(url, promptId, task);
        if (qState.known && !qState.inRunning && !qState.inPending) {
          missingFromQueueStreak += 1;
          if (missingFromQueueStreak >= 2) {
            // Double-check history one final time before declaring interrupted
            try {
              const finalHist = await fetchWithTimeout(
                `${url}/history/${encodeURIComponent(promptId)}`,
                { method: "GET" },
                { timeoutMs: 5000, task, label: "最终确认 ComfyUI 结果", bodyMode: "json" }
              );
              if (finalHist.response.ok && finalHist.body && finalHist.body[promptId]) {
                const entry = finalHist.body[promptId];
                const errText = parseHistoryExecutionError(entry);
                if (errText) {
                  return { ok: false, failed: true, taskId: promptId, status: "failed", message: errText };
                }
                const imageInfos = extractComfyOutputImages(entry, { includeTemp });
                if (imageInfos.length > 0) {
                  const outputs = await downloadComfyOutputs(url, imageInfos, task);
                  return {
                    ok: true,
                    taskId: promptId,
                    status: "succeeded",
                    outputs,
                    outputUrl: outputs[0].outputUrl,
                    dataUrl: outputs[0].dataUrl,
                    taskCostTime: Number(((Date.now() - task.startedAt) / 1000).toFixed(1))
                  };
                }
              }
            } catch (_) {}
            throw createAbortError("ComfyUI 队列中已找不到该任务（可能已在 ComfyUI 端被中断或清空）");
          }
        } else {
          missingFromQueueStreak = 0;
        }
      }

      await sleep(pollIntervalMs);
    }

    return {
      ok: false,
      timedOut: true,
      stillRunning: true,
      taskId: promptId,
      status: "RUNNING"
    };
  } finally {
    cleanupActiveTask(promptId);
  }
}

export async function fetchComfyUiTaskStatus(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  const promptId = String(req.taskId || "").trim();
  const includeTemp = req.includeTempOutputs === true;
  if (!promptId) throw new Error("缺少 ComfyUI 任务 ID");

  const histReq = await fetchWithTimeout(
    `${url}/history/${encodeURIComponent(promptId)}`,
    { method: "GET" },
    { timeoutMs: POLL_HTTP_TIMEOUT_MS, label: "查询 ComfyUI 任务状态", bodyMode: "json" }
  );
  if (histReq.response.ok && histReq.body && histReq.body[promptId]) {
    const entry = histReq.body[promptId];
    const errText = parseHistoryExecutionError(entry);
    if (errText) {
      return { ok: false, failed: true, taskId: promptId, status: "failed", message: errText };
    }
    const imageInfos = extractComfyOutputImages(entry, { includeTemp });
    if (imageInfos.length > 0) {
      const outputs = await downloadComfyOutputs(url, imageInfos, null);
      return {
        ok: true,
        taskId: promptId,
        status: "succeeded",
        outputs,
        outputUrl: outputs[0].outputUrl,
        dataUrl: outputs[0].dataUrl
      };
    }
  }

  const qState = await isPromptInQueue(url, promptId, null);
  if (qState.inRunning) return { ok: true, taskId: promptId, status: "running" };
  if (qState.inPending) return { ok: true, taskId: promptId, status: "queued" };
  return { ok: true, taskId: promptId, status: "running" };
}

export async function cancelComfyUiTask(args = []) {
  const req = normalizeRequest(args);
  const promptId = String(req.taskId || "").trim();
  const entry = promptId ? activeTasks.get(promptId) : null;
  const url = normalizeComfyServerUrl(req.url || (entry && entry.url) || DEFAULT_COMFYUI_URL);

  if (entry) {
    entry.cancelled = true;
    for (const controller of entry.controllers) {
      try {
        controller.abort();
      } catch (_) {}
    }
  }

  // First check whether promptId is pending in queue vs actively running
  let shouldInterrupt = true;
  if (promptId) {
    const qState = await isPromptInQueue(url, promptId, null);
    if (qState.inPending && !qState.inRunning) {
      try {
        await fetchWithTimeout(
          `${url}/queue`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ delete: [promptId] })
          },
          { timeoutMs: INTERRUPT_TIMEOUT_MS, label: "移出 ComfyUI 队列", bodyMode: "text" }
        );
        shouldInterrupt = false;
      } catch (_) {}
    }
  }

  if (shouldInterrupt) {
    try {
      await fetchWithTimeout(
        `${url}/interrupt`,
        { method: "POST" },
        { timeoutMs: INTERRUPT_TIMEOUT_MS, label: "中断 ComfyUI 任务", bodyMode: "text" }
      );
    } catch (_) {}
  }

  if (promptId) cleanupActiveTask(promptId);
  return { ok: true, taskId: promptId, cancelled: true };
}

function getUxpStorage() {
  if (typeof require !== "function") throw new Error("UXP 文件系统不可用");
  const uxp = require("uxp");
  if (!uxp || !uxp.storage || !uxp.storage.localFileSystem) {
    throw new Error("UXP 文件系统不可用");
  }
  return uxp.storage;
}

export async function importComfyUiWorkflowFileWithStorage(storage) {
  const fileSystem = storage && storage.localFileSystem;
  if (!fileSystem || typeof fileSystem.getFileForOpening !== "function") {
    throw new Error("UXP 打开文件接口不可用");
  }
  const picked = await fileSystem.getFileForOpening({
    allowMultiple: false,
    types: ["json", "png"]
  });
  const entry = Array.isArray(picked) ? picked[0] : picked;
  if (!entry) return { outcome: "cancelled", name: "", workflow: null };
  const fileName = String(entry.name || "workflow.json");
  const ext = fileName.split(".").pop().toLowerCase();

  if (ext === "png") {
    const binary = storage.formats && storage.formats.binary;
    if (!binary) throw new Error("当前 UXP 版本未提供二进制文件读取格式");
    const bytes = await entry.read({ format: binary });
    const extracted = extractPngComfyWorkflow(bytes);
    if (!extracted) {
      throw new Error("该 PNG 图片中未找到 ComfyUI 工作流元数据（workflow / prompt）");
    }
    return {
      outcome: "loaded",
      name: fileName.replace(/\.png$/i, ""),
      fileName,
      workflow: extracted,
      sourceType: "png"
    };
  }

  const utf8 = storage.formats && storage.formats.utf8;
  if (!utf8) throw new Error("当前 UXP 版本未提供 UTF-8 文件读取格式");
  const text = String(await entry.read({ format: utf8 }));
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_) {
    throw new Error("所选 JSON 文件不是有效的 JSON 格式");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("所选 JSON 文件不是有效的 ComfyUI 工作流");
  }
  return {
    outcome: "loaded",
    name: fileName.replace(/\.json$/i, ""),
    fileName,
    workflow: parsed,
    sourceType: "json"
  };
}

export async function saveComfyUiImageWithStorage(request, storage) {
  const source = request && typeof request === "object" ? request : {};
  const dataUrl = String(source.dataUrl || "").trim();
  const parsed = dataUrl ? parseDataUrl(dataUrl) : null;
  const base64 = parsed ? parsed.base64 : String(source.base64 || "").trim();
  const mimeType = parsed ? parsed.mimeType : String(source.mimeType || "image/png");
  if (!base64) throw new Error("没有可保存的图像数据");

  const ext = mimeToExtension(mimeType);
  const rawName = String(source.filename || `comfyui_result.${ext}`).trim();
  const suggestedName = /\.[a-z0-9]{2,5}$/i.test(rawName) ? rawName : `${rawName}.${ext}`;

  const fileSystem = storage && storage.localFileSystem;
  if (!fileSystem || typeof fileSystem.getFileForSaving !== "function") {
    throw new Error("UXP 保存文件接口不可用");
  }
  const binary = storage.formats && storage.formats.binary;
  if (!binary) throw new Error("当前 UXP 版本未提供二进制文件格式");

  const entry = await fileSystem.getFileForSaving(suggestedName, { types: [ext] });
  if (!entry) return { outcome: "cancelled", savedPath: "" };
  const bytes = base64ToUint8Array(base64);
  await entry.write(bytes.buffer, { format: binary });
  return {
    outcome: "saved",
    savedPath: String(entry.nativePath || entry.name || suggestedName),
    byteLength: bytes.byteLength
  };
}

export function importComfyUiWorkflowFile() {
  return importComfyUiWorkflowFileWithStorage(getUxpStorage());
}

export function saveComfyUiImage(args = []) {
  return saveComfyUiImageWithStorage(normalizeRequest(args), getUxpStorage());
}
