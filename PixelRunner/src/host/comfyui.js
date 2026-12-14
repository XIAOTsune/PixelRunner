import {
  DEFAULT_COMFYUI_URL,
  computeBytesFingerprint,
  convertToApiPrompt,
  extractComfyOutputImages,
  extractPngComfyWorkflow,
  extractWorkflowMetadata,
  formatComfyPromptError,
  injectUploadedImagesIntoPrompt,
  isPsctV2Workflow,
  normalizeComfyServerUrl,
  normalizeWorkflowPath,
  parseComfyBinaryPreview,
  parseWorkflowWidgets,
  toComfyWebSocketUrl
} from "../shared/comfyui-workflow.js";

const REQUEST_TIMEOUT_MS = 30000;
const POLL_HTTP_TIMEOUT_MS = 10000;
const DOWNLOAD_TIMEOUT_MS = 60000;
const INTERRUPT_TIMEOUT_MS = 8000;
const MONITOR_IDLE_MS = 10 * 60 * 1000;
const PREVIEW_THROTTLE_MS = 180;
const MAX_UPLOAD_CACHE_PER_SERVER = 64;
const UPLOAD_CACHE_TTL_MS = 5 * 60 * 1000;
const PSCT_V2_PREFIX = "/ps-comfy-tiheaven/v2";

const objectInfoCacheByUrl = new Map();
const psctInfoCacheByUrl = new Map(); // url -> { available, ... }
const uploadCacheByUrl = new Map(); // url -> Map(fingerprint -> { name, uploadedAt })
const activeTasks = new Map(); // promptId -> { url, clientId, cancelled, controllers: Set, monitor, nodeTitleMap, nodeClassMap, outputNodeId, startedAt }
const serverWatchers = new Map(); // url -> { socket, events: [], queueRemaining, connected, lastPingAt, dispose }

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
  const bytes = buffer instanceof Uint8Array
    ? buffer
    : buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : ArrayBuffer.isView(buffer)
        ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
        : new Uint8Array(0);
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
  if (ext === "avif") return "image/avif";
  if (ext === "bmp") return "image/bmp";
  if (ext === "tif" || ext === "tiff") return "image/tiff";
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

async function fetchWithTimeout(
  url,
  options = {},
  { timeoutMs = REQUEST_TIMEOUT_MS, task = null, label = "ComfyUI 请求", bodyMode = "json" } = {}
) {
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
    if (!requestOptions.cache) requestOptions.cache = "no-store";
    if (controller) requestOptions.signal = controller.signal;
    const response = await fetch(url, requestOptions);
    let body = null;
    if (bodyMode === "json" && response.ok) {
      body = await response.json();
    } else if (bodyMode === "jsonOrText") {
      if (response.ok && typeof response.json === "function" && typeof response.text !== "function") {
        body = { json: await response.json(), text: "" };
      } else if (typeof response.text === "function") {
        const text = await response.text();
        let json = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch (_) {}
        body = { json, text };
      } else if (typeof response.json === "function") {
        body = { json: await response.json(), text: "" };
      } else {
        body = { json: null, text: "" };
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
  let gpuName = "";
  let gpuSummary = "";
  let vramTotalGb = 0;
  let vramFreeGb = 0;
  let vramUsedGb = 0;
  let vramPercent = null;

  if (primary) {
    gpuName = String(primary.name || primary.type || "GPU")
      .replace(/^cuda:\d+\s*/i, "")
      .replace(/\s*:\s*cudaMallocAsync/i, "")
      .trim();
    const total = Number(primary.vram_total) || 0;
    const free = Number(primary.vram_free) || 0;
    if (total > 0) {
      vramTotalGb = Number((total / (1024 ** 3)).toFixed(1));
      vramFreeGb = Number((free / (1024 ** 3)).toFixed(1));
      vramUsedGb = Number(Math.max(0, total - free) / (1024 ** 3)).toFixed(1);
      vramUsedGb = Number(vramUsedGb);
      vramPercent = Math.min(100, Math.max(0, Math.round(((total - free) / total) * 100)));
      gpuSummary = `${gpuName} (${vramFreeGb}/${vramTotalGb} GB)`;
    } else {
      gpuSummary = gpuName;
    }
  }

  const ramTotal = Number(system.ram_total) || 0;
  const ramFree = Number(system.ram_free) || 0;
  const ramTotalGb = ramTotal > 0 ? Number((ramTotal / (1024 ** 3)).toFixed(1)) : 0;
  const ramUsedGb = ramTotal > 0 ? Number((Math.max(0, ramTotal - ramFree) / (1024 ** 3)).toFixed(1)) : 0;
  const ramPercent = ramTotal > 0 ? Math.min(100, Math.max(0, Math.round(((ramTotal - ramFree) / ramTotal) * 100))) : null;

  return {
    comfyVersion: String(system.comfyui_version || "").trim(),
    os: String(system.os || "").trim(),
    gpuName,
    gpuSummary,
    vramTotalGb,
    vramFreeGb,
    vramUsedGb,
    vramPercent,
    ramTotalGb,
    ramUsedGb,
    ramPercent
  };
}

function extractQueueCounts(queueBody) {
  const running = Array.isArray(queueBody && queueBody.queue_running) ? queueBody.queue_running.length : 0;
  const pending = Array.isArray(queueBody && queueBody.queue_pending) ? queueBody.queue_pending.length : 0;
  return { queueRunning: running, queuePending: pending };
}

function createComfyProgressMonitor(baseUrl, clientId, nodeTitleMap = {}, nodeClassMap = {}) {
  const monitor = {
    clientId,
    promptId: "",
    phase: "queued",
    step: null,
    currentNodeId: "",
    currentNodeTitle: "",
    currentNodeClass: "",
    currentNodeStartedAt: 0,
    nodeTimings: [],
    executedNodeCount: 0,
    queueRemaining: null,
    previewDataUrl: "",
    previewUpdatedAt: 0,
    lastPreviewEncodeAt: 0,
    websocketOutputs: [],
    executionError: null,
    interrupted: false,
    channel: "unavailable",
    startedAt: Date.now(),
    updatedAt: Date.now(),
    socket: null,
    idleTimer: null,
    finalizeCurrentNode(now = Date.now()) {
      if (!monitor.currentNodeId || !monitor.currentNodeStartedAt) return;
      const elapsed = Math.max(0, now - monitor.currentNodeStartedAt);
      const last = monitor.nodeTimings[monitor.nodeTimings.length - 1];
      if (last && last.nodeId === monitor.currentNodeId && last.status === "running") {
        last.durationMs = elapsed;
        last.status = "done";
      }
      monitor.currentNodeStartedAt = 0;
    },
    startNode(nid, now = Date.now()) {
      if (monitor.currentNodeId && monitor.currentNodeId !== nid) {
        monitor.finalizeCurrentNode(now);
      }
      if (monitor.currentNodeId === nid && monitor.currentNodeStartedAt > 0) return;
      const title = String(nodeTitleMap[nid] || `#${nid}`);
      const classType = String(nodeClassMap[nid] || "");
      monitor.currentNodeId = nid;
      monitor.currentNodeTitle = title;
      monitor.currentNodeClass = classType;
      monitor.currentNodeStartedAt = now;
      monitor.executedNodeCount += 1;
      monitor.nodeTimings.push({
        nodeId: nid,
        title,
        classType,
        startedAt: now,
        durationMs: 0,
        status: "running"
      });
      if (monitor.nodeTimings.length > 24) {
        monitor.nodeTimings.shift();
      }
    },
    handleBinaryFrame(rawBuffer) {
      const now = Date.now();
      const isWebsocketSave = monitor.currentNodeClass === "SaveImageWebsocket";
      // Throttle before copying and encoding preview bytes. Every output frame must be kept.
      if (!isWebsocketSave && now - monitor.lastPreviewEncodeAt < PREVIEW_THROTTLE_MS) return;
      const parsed = parseComfyBinaryPreview(rawBuffer);
      if (!parsed || !parsed.bytes || parsed.bytes.byteLength < 8) return;
      const base64 = arrayBufferToBase64(parsed.bytes);
      const dataUrl = `data:${parsed.mimeType};base64,${base64}`;

      if (isWebsocketSave) {
        monitor.websocketOutputs.push({
          index: monitor.websocketOutputs.length,
          filename: `comfyui_ws_${monitor.websocketOutputs.length + 1}.${mimeToExtension(parsed.mimeType)}`,
          subfolder: "",
          type: "output",
          nodeId: monitor.currentNodeId || "",
          mimeType: parsed.mimeType,
          outputUrl: "",
          dataUrl
        });
      }

      monitor.previewDataUrl = dataUrl;
      monitor.previewUpdatedAt = Math.max(now, monitor.previewUpdatedAt + 1);
      monitor.lastPreviewEncodeAt = now;
      monitor.updatedAt = now;
      monitor.touch();
    },
    touch() {
      clearTimeout(monitor.idleTimer);
      monitor.idleTimer = setTimeout(() => monitor.dispose(), MONITOR_IDLE_MS);
      monitor.idleTimer?.unref?.();
    },
    dispose() {
      clearTimeout(monitor.idleTimer);
      monitor.idleTimer = null;
      monitor.previewDataUrl = "";
      monitor.websocketOutputs = [];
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
    try {
      sock.binaryType = "arraybuffer";
    } catch (_) {}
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
      const rawData = event && event.data;
      if (rawData instanceof ArrayBuffer || ArrayBuffer.isView(rawData)) {
        monitor.handleBinaryFrame(rawData);
        return;
      }
      if (rawData && typeof rawData === "object" && typeof rawData.arrayBuffer === "function") {
        void rawData.arrayBuffer().then((buf) => {
          if (monitor.socket === sock) monitor.handleBinaryFrame(buf);
        }).catch(() => {});
        return;
      }
      if (typeof rawData !== "string") return;

      let msg;
      try {
        msg = JSON.parse(rawData);
      } catch (_) {
        return;
      }
      if (!msg || typeof msg !== "object") return;
      const type = String(msg.type || "");
      const data = msg.data && typeof msg.data === "object" ? msg.data : {};
      const matchesPrompt = !monitor.promptId || !data.prompt_id || String(data.prompt_id) === String(monitor.promptId);

      if (type === "status") {
        const execInfo = data.status && data.status.exec_info;
        if (execInfo && execInfo.queue_remaining != null && Number.isFinite(Number(execInfo.queue_remaining))) {
          monitor.queueRemaining = Number(execInfo.queue_remaining);
        }
        monitor.updatedAt = Date.now();
        monitor.touch();
        return;
      }
      if (!matchesPrompt) return;

      const now = Date.now();
      if (type === "execution_start") {
        monitor.phase = "running";
        monitor.step = null;
        monitor.startedAt = now;
        monitor.updatedAt = now;
        monitor.touch();
      } else if (type === "executing") {
        if (data.node == null) {
          monitor.finalizeCurrentNode(now);
          monitor.currentNodeId = "";
          monitor.currentNodeTitle = "";
          monitor.currentNodeClass = "";
          monitor.step = null;
        } else {
          const nid = String(data.node);
          monitor.phase = "running";
          monitor.startNode(nid, now);
          monitor.step = null;
        }
        monitor.updatedAt = now;
        monitor.touch();
      } else if (type === "progress") {
        const value = Number(data.value);
        const max = Number(data.max);
        if (Number.isFinite(value) && Number.isFinite(max) && max > 0) {
          monitor.phase = "running";
          monitor.step = { value, max };
          if (data.node != null) {
            const nid = String(data.node);
            if (nid !== monitor.currentNodeId) {
              monitor.startNode(nid, now);
            }
          }
          monitor.updatedAt = now;
          monitor.touch();
        }
      } else if (type === "execution_cached") {
        monitor.updatedAt = now;
        monitor.touch();
      } else if (type === "execution_error") {
        monitor.finalizeCurrentNode(now);
        const nodeId = String(data.node_id || "");
        const nodeType = String(data.node_type || "");
        const exMsg = String(data.exception_message || "ComfyUI 节点执行出错").trim();
        monitor.executionError = `[#${nodeId || "?"} ${nodeType || "Node"}] ${exMsg}`;
        monitor.updatedAt = now;
      } else if (type === "execution_interrupted") {
        monitor.finalizeCurrentNode(now);
        monitor.interrupted = true;
        monitor.updatedAt = now;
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

function ensureServerWatcher(baseUrl) {
  const url = normalizeComfyServerUrl(baseUrl);
  if (typeof globalThis.WebSocket !== "function") return null;

  const existing = serverWatchers.get(url);
  if (existing && existing.socket && existing.connected) {
    existing.lastPingAt = Date.now();
    return existing;
  }
  if (existing) {
    existing.dispose();
    serverWatchers.delete(url);
  }

  const watcher = {
    url,
    socket: null,
    connected: false,
    queueRemaining: null,
    events: [],
    lastPingAt: Date.now(),
    dispose() {
      watcher.connected = false;
      const sock = watcher.socket;
      watcher.socket = null;
      if (sock) {
        sock.onopen = sock.onmessage = sock.onerror = sock.onclose = null;
        try {
          sock.close();
        } catch (_) {}
      }
    }
  };

  try {
    const cid = `pixelrunner_watch_${Date.now().toString(36)}`;
    const sock = new globalThis.WebSocket(toComfyWebSocketUrl(url, cid));
    watcher.socket = sock;

    sock.onopen = () => {
      if (watcher.socket !== sock) return;
      watcher.connected = true;
    };
    sock.onmessage = (event) => {
      if (watcher.socket !== sock || typeof event.data !== "string") return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      if (!msg || typeof msg !== "object") return;
      const type = String(msg.type || "");
      const data = msg.data && typeof msg.data === "object" ? msg.data : {};
      if (type === "psct.tree_changed" || type === "psct.param_order") {
        watcher.events.push({ type, data, ts: Date.now() });
        if (watcher.events.length > 20) watcher.events.shift();
      } else if (type === "status") {
        const q = data.status && data.status.exec_info && data.status.exec_info.queue_remaining;
        if (q != null && Number.isFinite(Number(q))) {
          watcher.queueRemaining = Number(q);
        }
      }
    };
    sock.onerror = () => {
      if (watcher.socket !== sock) return;
      watcher.connected = false;
    };
    sock.onclose = () => {
      if (watcher.socket !== sock) return;
      watcher.connected = false;
      watcher.socket = null;
    };
    serverWatchers.set(url, watcher);
  } catch (_) {
    return null;
  }

  return watcher;
}

export function readComfyUiEvents(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  const watcher = serverWatchers.get(url);
  if (!watcher) {
    return { ok: true, connected: false, events: [], queueRemaining: null };
  }
  const events = watcher.events.splice(0, watcher.events.length);
  return {
    ok: true,
    connected: watcher.connected,
    events,
    queueRemaining: watcher.queueRemaining
  };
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
    const normalized = normalizeComfyServerUrl(url);
    objectInfoCacheByUrl.delete(normalized);
    psctInfoCacheByUrl.delete(normalized);
    uploadCacheByUrl.delete(normalized);
    const watcher = serverWatchers.get(normalized);
    if (watcher) {
      watcher.dispose();
      serverWatchers.delete(normalized);
    }
  } else {
    objectInfoCacheByUrl.clear();
    psctInfoCacheByUrl.clear();
    uploadCacheByUrl.clear();
    for (const watcher of serverWatchers.values()) {
      watcher.dispose();
    }
    serverWatchers.clear();
  }
}

async function detectPsctV2Capabilities(baseUrl, { forceRefresh = false } = {}) {
  const url = normalizeComfyServerUrl(baseUrl);
  if (!forceRefresh && psctInfoCacheByUrl.has(url)) {
    return psctInfoCacheByUrl.get(url);
  }
  try {
    const req = await fetchWithTimeout(
      `${url}${PSCT_V2_PREFIX}/info`,
      { method: "GET" },
      { timeoutMs: 4000, label: "检测 PSCT V2 节点", bodyMode: "jsonOrText" }
    );
    if (req.response.ok && req.body && req.body.json && req.body.json.ok !== false && Number(req.body.json.api) >= 2) {
      const data = req.body.json;
      const info = {
        available: true,
        api: Number(data.api) || 2,
        schema: Number(data.schema) || 2,
        nodeVersion: String(data.nodeLoadedVersion || data.node || ""),
        workflowRoot: String(data.workflowRoot || "Ps-Comfy-TiHeaveN-V2"),
        defaultCategory: String(data.defaultCategory || "默认"),
        capabilities: Array.isArray(data.capabilities) ? data.capabilities : []
      };
      psctInfoCacheByUrl.set(url, info);
      return info;
    }
  } catch (_) {}
  const unavailable = { available: false };
  psctInfoCacheByUrl.set(url, unavailable);
  return unavailable;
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

function getServerUploadCache(baseUrl) {
  const key = normalizeComfyServerUrl(baseUrl);
  let cache = uploadCacheByUrl.get(key);
  if (!cache) {
    cache = new Map();
    uploadCacheByUrl.set(key, cache);
  }
  return cache;
}

async function uploadImageToComfy(baseUrl, imageAsset, fallbackName, task, { skipCache = false } = {}) {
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
  const imgBytes = base64ToUint8Array(base64);
  const fingerprint = computeBytesFingerprint(imgBytes);
  const hashToken = String(fingerprint || "").replace(/[^a-z0-9]/gi, "").slice(0, 16) || `${Date.now().toString(36)}`;
  const safeName = sanitizeUploadFilename(`pixelrunner_${hashToken}.${ext}`, ext);
  const cache = getServerUploadCache(baseUrl);

  if (!skipCache && cache.has(fingerprint)) {
    const hit = cache.get(fingerprint);
    const isFresh = hit && hit.name && (Date.now() - Number(hit.uploadedAt || 0) < UPLOAD_CACHE_TTL_MS);
    if (isFresh) {
      // Refresh LRU position
      cache.delete(fingerprint);
      cache.set(fingerprint, hit);
      return { name: hit.name, reused: true, fingerprint, byteLength: imgBytes.byteLength };
    }
    cache.delete(fingerprint);
  }

  const boundary = `----PixelRunnerBoundary${Date.now()}${Math.random().toString(16).slice(2, 10)}`;

  const partType = asciiToBytes(
    `--${boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\ninput\r\n`
  );
  const partOverwrite = asciiToBytes(
    `--${boundary}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n`
  );
  const partImageHeader = asciiToBytes(
    `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${safeName}"\r\nContent-Type: ${mimeType}\r\n\r\n`
  );
  const partFooter = asciiToBytes(`\r\n--${boundary}--\r\n`);

  const bodyBytes = new Uint8Array(
    partType.length + partOverwrite.length + partImageHeader.length + imgBytes.length + partFooter.length
  );
  let offset = 0;
  bodyBytes.set(partType, offset);
  offset += partType.length;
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
  const fullPath = subfolder ? `${subfolder}/${uploadedName}` : uploadedName;

  cache.set(fingerprint, { name: fullPath, uploadedAt: Date.now() });
  if (cache.size > MAX_UPLOAD_CACHE_PER_SERVER) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }

  return { name: fullPath, reused: false, fingerprint, byteLength: imgBytes.byteLength };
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

  const [queueCounts, psctV2] = await Promise.all([
    fetchWithTimeout(
      `${url}/queue`,
      { method: "GET" },
      { timeoutMs: 6000, label: "读取 ComfyUI 队列", bodyMode: "json" }
    )
      .then((qReq) => (qReq.response.ok && qReq.body ? extractQueueCounts(qReq.body) : { queueRunning: 0, queuePending: 0 }))
      .catch(() => ({ queueRunning: 0, queuePending: 0 })),
    detectPsctV2Capabilities(url, { forceRefresh: req.forceRefresh !== false })
  ]);

  if (req.startWatcher !== false) {
    ensureServerWatcher(url);
  }

  const summary = summarizeSystemStats(statsReq.body);
  return {
    ok: true,
    url,
    stats: statsReq.body,
    psctV2,
    ...summary,
    ...queueCounts
  };
}

export async function fetchComfyUiSystemStats(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  const [statsReq, queueReq] = await Promise.all([
    fetchWithTimeout(`${url}/system_stats`, { method: "GET" }, { timeoutMs: 6000, label: "获取 ComfyUI 资源状态", bodyMode: "json" }),
    fetchWithTimeout(`${url}/queue`, { method: "GET" }, { timeoutMs: 6000, label: "读取 ComfyUI 队列", bodyMode: "json" }).catch(() => null)
  ]);
  if (!statsReq.response.ok) {
    throw new Error(`获取 ComfyUI 资源状态失败（HTTP ${statsReq.response.status}）`);
  }
  const summary = summarizeSystemStats(statsReq.body);
  const queueCounts = queueReq && queueReq.response.ok && queueReq.body
    ? extractQueueCounts(queueReq.body)
    : { queueRunning: 0, queuePending: 0 };
  return {
    ok: true,
    url,
    ...summary,
    ...queueCounts
  };
}

export async function listComfyUiWorkflows(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  const objectInfo = await ensureObjectInfo(url, { forceRefresh: Boolean(req.forceRefresh) });
  const psctV2 = await detectPsctV2Capabilities(url, { forceRefresh: Boolean(req.forceRefresh) });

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

  let psctCategories = null;
  let paramTranslations = null;
  if (psctV2 && psctV2.available) {
    const [treeRes, transRes] = await Promise.all([
      fetchWithTimeout(`${url}${PSCT_V2_PREFIX}/tree`, { method: "GET" }, { timeoutMs: 10000, label: "获取 PSCT V2 工作流树", bodyMode: "jsonOrText" }).catch(() => null),
      fetchWithTimeout(`${url}${PSCT_V2_PREFIX}/param-translations?locale=zh`, { method: "GET" }, { timeoutMs: 8000, label: "获取参数中文映射", bodyMode: "jsonOrText" }).catch(() => null)
    ]);
    if (treeRes && treeRes.response.ok && treeRes.body && treeRes.body.json && Array.isArray(treeRes.body.json.categories)) {
      psctCategories = treeRes.body.json.categories;
    }
    if (transRes && transRes.response.ok && transRes.body && transRes.body.json && transRes.body.json.translations) {
      paramTranslations = transRes.body.json.translations;
    }
  }

  return {
    ok: true,
    url,
    workflows,
    psctV2,
    psctCategories,
    paramTranslations,
    listSupported,
    objectInfoCount: Object.keys(objectInfo || {}).length
  };
}

export async function loadComfyUiWorkflow(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  let workflow = req.workflow && typeof req.workflow === "object" ? req.workflow : null;
  const rawName = String(req.name || req.path || "").trim();
  const isPsctRequest = req.source === "psct" || rawName.startsWith("psct:");
  const psctRel = rawName.replace(/^psct:/, "");
  const wfPath = !isPsctRequest && rawName ? normalizeWorkflowPath(rawName) : "";

  if (!workflow && isPsctRequest && psctRel) {
    const slash = psctRel.indexOf("/");
    const category = slash > 0 ? psctRel.slice(0, slash) : "默认";
    const name = slash > 0 ? psctRel.slice(slash + 1) : psctRel;
    const psctInfo = await detectPsctV2Capabilities(url);
    const rootName = (psctInfo && psctInfo.workflowRoot) || "Ps-Comfy-TiHeaveN-V2";
    const apiRelPath = `workflows/${rootName}/${category}/.${name}.psapi`;
    const uiRelPath = `workflows/${rootName}/${category}/${name}.json`;
    const candidates = [
      `${url}/api/userdata/${encodeURIComponent(apiRelPath)}`,
      `${url}/userdata/${encodeURIComponent(apiRelPath)}`,
      `${url}/api/userdata/${encodeURIComponent(uiRelPath)}`,
      `${url}/userdata/${encodeURIComponent(uiRelPath)}`
    ];
    let lastStatus = 0;
    for (const endpoint of candidates) {
      try {
        const wfReq = await fetchWithTimeout(
          endpoint,
          { method: "GET" },
          { timeoutMs: REQUEST_TIMEOUT_MS, label: "加载 PSCT V2 工作流", bodyMode: "json" }
        );
        lastStatus = wfReq.response.status;
        if (wfReq.response.ok && wfReq.body && typeof wfReq.body === "object") {
          workflow = wfReq.body;
          break;
        }
      } catch (_) {}
    }
    if (!workflow) {
      throw new Error(`加载 PSCT V2 工作流失败${lastStatus ? `（HTTP ${lastStatus}）` : ""}：${category}/${name}`);
    }
  } else if (!workflow && wfPath) {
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
  const metadata = extractWorkflowMetadata(workflow);
  const displayName = metadata.displayName || (rawName ? rawName.replace(/^psct:/, "").replace(/\.(?:json|psapi)$/i, "") : "导入的工作流");

  return {
    ok: true,
    url,
    name: displayName,
    path: isPsctRequest ? psctRel : wfPath,
    workflow,
    nodes,
    metadata,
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
  const ignoredNodeIds = req.ignoredNodeIds || [];
  const { prompt, seedUpdates, skippedNodes, imageNodeId, imageInputName, outputNodeId } = convertToApiPrompt(
    workflow,
    objectInfo,
    editedValues,
    { ignoredNodeIds }
  );

  // Build friendly node title & class lookup for real-time WS progress & SaveImageWebsocket capture
  const nodeTitleMap = {};
  const nodeClassMap = {};
  const wfMeta = extractWorkflowMetadata(workflow);
  for (const [nid, node] of Object.entries(prompt)) {
    nodeClassMap[nid] = String((node && node.class_type) || "");
    nodeTitleMap[nid] = String(
      (wfMeta.titles && wfMeta.titles[nid]) ||
      (node && node.class_type) ||
      `#${nid}`
    ).replace(/^@37\s*/i, "").trim();
  }
  if (Array.isArray(workflow.nodes)) {
    for (const node of workflow.nodes) {
      if (node && node.id !== undefined) {
        const nid = String(node.id);
        nodeTitleMap[nid] = String(node.title || node.type || `#${nid}`).replace(/^@37\s*/i, "").trim();
      }
    }
  }

  // Detect all image_upload targets from object_info + request so fallback captures inject into custom image loaders too
  const fallbackImageTargets = Array.isArray(req.imageTargets) ? req.imageTargets.slice() : [];
  if (objectInfo && typeof objectInfo === "object") {
    const seenTargets = new Set(fallbackImageTargets.map((t) => `${t.nodeId}.${t.widgetName || "image"}`));
    for (const [nid, node] of Object.entries(prompt)) {
      if (!node || !node.class_type) continue;
      const info = objectInfo[node.class_type];
      if (!info || !info.input) continue;
      const sections = [info.input.required, info.input.optional];
      for (const sec of sections) {
        if (!sec || typeof sec !== "object") continue;
        for (const [wName, def] of Object.entries(sec)) {
          if (Array.isArray(def) && def[1] && typeof def[1] === "object" && def[1].image_upload) {
            const key = `${nid}.${wName}`;
            if (!seenTargets.has(key)) {
              seenTargets.add(key);
              fallbackImageTargets.push({
                nodeId: nid,
                widgetName: wName,
                isMask: /mask/i.test(node.class_type)
              });
            }
          }
        }
      }
    }
  }

  // Upload bound images and optional fallback PS selection / mask (with content-hash filenames & deduplication)
  const boundImages = req.boundImages && typeof req.boundImages === "object" ? req.boundImages : {};
  const uploadAllImages = async (forceSkipCache) => {
    const boundUploads = {};
    let uploadIndex = 0;
    let uploadReusedCount = 0;

    for (const [paramKey, asset] of Object.entries(boundImages)) {
      if (!asset) continue;
      uploadIndex += 1;
      const uploaded = await uploadImageToComfy(
        url,
        asset,
        `pixelrunner_slot_${uploadIndex}.png`,
        tempTask,
        { skipCache: forceSkipCache }
      );
      boundUploads[paramKey] = uploaded.name;
      if (uploaded.reused) uploadReusedCount += 1;
    }

    let fallbackImageName = "";
    if (req.fallbackImage) {
      const uploaded = await uploadImageToComfy(url, req.fallbackImage, "pixelrunner_ps_capture.png", tempTask, {
        skipCache: forceSkipCache
      });
      fallbackImageName = uploaded.name;
      if (uploaded.reused) uploadReusedCount += 1;
    }

    let fallbackMaskName = "";
    if (req.fallbackMask) {
      const uploaded = await uploadImageToComfy(url, req.fallbackMask, "pixelrunner_ps_mask.png", tempTask, {
        skipCache: forceSkipCache
      });
      fallbackMaskName = uploaded.name;
      if (uploaded.reused) uploadReusedCount += 1;
    }

    return { boundUploads, fallbackImageName, fallbackMaskName, uploadReusedCount };
  };

  let uploadState = await uploadAllImages(req.skipUploadCache === true);
  let injectedNodes = injectUploadedImagesIntoPrompt(prompt, {
    boundUploads: uploadState.boundUploads,
    fallbackImageName: uploadState.fallbackImageName,
    fallbackMaskName: uploadState.fallbackMaskName,
    primaryImageNodeId: imageNodeId,
    primaryImageInput: imageInputName,
    fallbackImageTargets
  });

  const clientId = `pixelrunner_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const monitor = createComfyProgressMonitor(url, clientId, nodeTitleMap, nodeClassMap);

  const apiKey = String(req.apiKey || "").trim();
  const buildPromptBody = () => {
    const body = { prompt, client_id: clientId };
    if (apiKey) body.extra_data = { api_key_comfy_org: apiKey };
    return body;
  };

  let queueReq;
  try {
    queueReq = await fetchWithTimeout(
      `${url}/prompt`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPromptBody())
      },
      { timeoutMs: REQUEST_TIMEOUT_MS, task: tempTask, label: "提交 ComfyUI 工作流", bodyMode: "jsonOrText" }
    );
    // If ComfyUI restarted or cleared input/ while cached uploads were reused, clear upload cache and retry once!
    if (!queueReq.response.ok && uploadState.uploadReusedCount > 0 && req.skipUploadCache !== true) {
      uploadCacheByUrl.delete(url);
      uploadState = await uploadAllImages(true);
      injectedNodes = injectUploadedImagesIntoPrompt(prompt, {
        boundUploads: uploadState.boundUploads,
        fallbackImageName: uploadState.fallbackImageName,
        fallbackMaskName: uploadState.fallbackMaskName,
        primaryImageNodeId: imageNodeId,
        primaryImageInput: imageInputName,
        fallbackImageTargets
      });
      queueReq = await fetchWithTimeout(
        `${url}/prompt`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildPromptBody())
        },
        { timeoutMs: REQUEST_TIMEOUT_MS, task: tempTask, label: "重试提交 ComfyUI 工作流", bodyMode: "jsonOrText" }
      );
    }
  } catch (error) {
    monitor.dispose();
    throw error;
  }

  const uploadReusedCount = uploadState.uploadReusedCount;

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
    nodeClassMap,
    outputNodeId,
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
    uploadReusedCount,
    outputNodeId,
    nodeCount: Object.keys(prompt).length
  };
}

export function readComfyUiProgress(args = []) {
  const list = Array.isArray(args) && Array.isArray(args[0]) ? args[0] : Array.isArray(args) ? args : [];
  const snapshots = [];
  const now = Date.now();

  for (const item of list) {
    const taskId = String((item && item.taskId) || item || "").trim();
    if (!taskId) continue;
    const entry = activeTasks.get(taskId);
    if (!entry || !entry.monitor) continue;
    const m = entry.monitor;
    const nodeTimings = m.nodeTimings.map((row) => ({
      nodeId: row.nodeId,
      title: row.title,
      durationMs: row.status === "running" && row.startedAt > 0 ? Math.max(0, now - row.startedAt) : row.durationMs,
      status: row.status
    }));
    snapshots.push({
      taskId,
      phase: m.phase || "queued",
      step: m.step ? { value: m.step.value, max: m.step.max } : null,
      currentNodeId: m.currentNodeId || "",
      currentNodeTitle: m.currentNodeTitle || "",
      currentNodeElapsedMs: m.currentNodeStartedAt > 0 ? Math.max(0, now - m.currentNodeStartedAt) : 0,
      nodeTimings,
      executedNodeCount: m.executedNodeCount || 0,
      totalElapsedMs: Math.max(0, now - (entry.startedAt || m.startedAt || now)),
      queueRemaining: m.queueRemaining,
      previewDataUrl: item.knownPreviewUpdatedAt === m.previewUpdatedAt ? "" : m.previewDataUrl || "",
      previewUpdatedAt: m.previewUpdatedAt || 0,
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
    const query =
      `filename=${encodeURIComponent(info.filename)}` +
      `&subfolder=${encodeURIComponent(info.subfolder || "")}` +
      `&type=${encodeURIComponent(info.type || "output")}`;
    const candidates = [`${baseUrl}/view?${query}`, `${baseUrl}/api/view?${query}`];
    let viewUrl = candidates[0];
    let imgReq = null;
    for (let c = 0; c < candidates.length; c += 1) {
      viewUrl = candidates[c];
      imgReq = await fetchWithTimeout(
        viewUrl,
        { method: "GET" },
        { timeoutMs: DOWNLOAD_TIMEOUT_MS, task, label: `下载第 ${i + 1} 张 ComfyUI 输出`, bodyMode: "arrayBuffer" }
      );
      if (imgReq.response.ok && imgReq.body) break;
    }
    if (!imgReq || !imgReq.response.ok || !imgReq.body) {
      throw new Error(`下载 ComfyUI 输出图失败（HTTP ${imgReq ? imgReq.response.status : 0}）：${info.filename}`);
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

function snapshotFinalNodeTimings(task) {
  const m = task && task.monitor;
  if (!m) return [];
  m.finalizeCurrentNode(Date.now());
  return m.nodeTimings.map((row) => ({
    nodeId: row.nodeId,
    title: row.title,
    durationMs: row.durationMs,
    status: row.status
  }));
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
      nodeClassMap: {},
      outputNodeId: String(req.outputNodeId || ""),
      startedAt: Date.now()
    };
    activeTasks.set(promptId, task);
  }
  const outputNodeId = String(req.outputNodeId || task.outputNodeId || "").trim();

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
          message: task.monitor.executionError,
          nodeTimings: snapshotFinalNodeTimings(task)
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
              message: errText,
              nodeTimings: snapshotFinalNodeTimings(task)
            };
          }
          const completed = Boolean(entry.status && entry.status.completed) || Boolean(entry.outputs && Object.keys(entry.outputs).length > 0);
          if (completed) {
            const imageInfos = extractComfyOutputImages(entry, { includeTemp, outputNodeId });
            let outputs = [];
            if (imageInfos.length > 0) {
              try {
                outputs = await downloadComfyOutputs(url, imageInfos, task);
              } catch (downloadErr) {
                if (task.cancelled || (downloadErr && (downloadErr.cancelled || downloadErr.name === "AbortError"))) {
                  throw createAbortError();
                }
                return {
                  ok: false,
                  failed: true,
                  taskId: promptId,
                  status: "failed",
                  message: String((downloadErr && downloadErr.message) || downloadErr || "下载 ComfyUI 输出图失败"),
                  nodeTimings: snapshotFinalNodeTimings(task)
                };
              }
            } else if (task.monitor && task.monitor.websocketOutputs.length > 0) {
              // PSCT V2 / SaveImageWebsocket outputs captured directly over WebSocket!
              outputs = task.monitor.websocketOutputs.slice();
            }

            if (outputs.length === 0) {
              return {
                ok: false,
                failed: true,
                taskId: promptId,
                status: "failed",
                message: "工作流已执行完成，但没有产生可下载的图像输出（请确认包含 SaveImage、SaveImageAdvanced、PreviewImage 或 SaveImageWebsocket 等图像输出节点）",
                nodeTimings: snapshotFinalNodeTimings(task)
              };
            }
            const elapsedSec = Number(((Date.now() - task.startedAt) / 1000).toFixed(1));
            return {
              ok: true,
              taskId: promptId,
              status: "succeeded",
              outputs,
              outputUrl: outputs[0].outputUrl,
              dataUrl: outputs[0].dataUrl,
              taskCostTime: elapsedSec,
              nodeTimings: snapshotFinalNodeTimings(task)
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
            // Double-check history & websocket outputs one final time before declaring interrupted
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
                  return {
                    ok: false,
                    failed: true,
                    taskId: promptId,
                    status: "failed",
                    message: errText,
                    nodeTimings: snapshotFinalNodeTimings(task)
                  };
                }
                const imageInfos = extractComfyOutputImages(entry, { includeTemp, outputNodeId });
                const outputs = imageInfos.length > 0
                  ? await downloadComfyOutputs(url, imageInfos, task)
                  : task.monitor && task.monitor.websocketOutputs.length > 0
                    ? task.monitor.websocketOutputs.slice()
                    : [];
                if (outputs.length > 0) {
                  return {
                    ok: true,
                    taskId: promptId,
                    status: "succeeded",
                    outputs,
                    outputUrl: outputs[0].outputUrl,
                    dataUrl: outputs[0].dataUrl,
                    taskCostTime: Number(((Date.now() - task.startedAt) / 1000).toFixed(1)),
                    nodeTimings: snapshotFinalNodeTimings(task)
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
  const outputNodeId = String(req.outputNodeId || "").trim();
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
    const imageInfos = extractComfyOutputImages(entry, { includeTemp, outputNodeId });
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

export async function freeComfyUiMemory(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  const res = await fetchWithTimeout(
    `${url}/free`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        unload_models: req.unloadModels !== false,
        free_memory: req.freeMemory !== false
      })
    },
    { timeoutMs: 12000, label: "释放 ComfyUI 显存及模型缓存", bodyMode: "text" }
  );
  if (!res.response.ok) {
    throw new Error(`释放显存失败（HTTP ${res.response.status}）`);
  }
  return { ok: true, url };
}

export async function clearComfyUiQueue(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);

  for (const [pid, entry] of Array.from(activeTasks.entries())) {
    if (normalizeComfyServerUrl(entry.url) === url) {
      entry.cancelled = true;
      cleanupActiveTask(pid);
    }
  }

  await fetchWithTimeout(
    `${url}/queue`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clear: true })
    },
    { timeoutMs: INTERRUPT_TIMEOUT_MS, label: "清空 ComfyUI 队列", bodyMode: "text" }
  ).catch(() => {});

  await fetchWithTimeout(
    `${url}/interrupt`,
    { method: "POST" },
    { timeoutMs: INTERRUPT_TIMEOUT_MS, label: "中断 ComfyUI 当前任务", bodyMode: "text" }
  ).catch(() => {});

  return { ok: true, url };
}

export async function restartComfyUiServer(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  uploadCacheByUrl.delete(url);

  const candidates = [
    { url: `${url}/api/manager/reboot`, method: "GET" },
    { url: `${url}/manager/reboot`, method: "GET" },
    { url: `${url}/api/manager/reboot`, method: "POST" },
    { url: `${url}/manager/reboot`, method: "POST" }
  ];

  for (const candidate of candidates) {
    try {
      const res = await fetchWithTimeout(
        candidate.url,
        { method: candidate.method },
        { timeoutMs: 8000, label: "重启 ComfyUI 服务器", bodyMode: "text" }
      );
      if (res.response.ok) {
        return { ok: true, url, message: "已发送 ComfyUI 重启指令" };
      }
    } catch (error) {
      // A connection reset right after hitting reboot often means ComfyUI already started restarting!
      if (/failed to fetch|network|reset|closed|aborted/i.test(String(error && error.message || ""))) {
        return { ok: true, url, message: "已触发 ComfyUI 重启，等待服务恢复..." };
      }
    }
  }

  return {
    ok: false,
    unsupported: true,
    url,
    message: "未检测到 ComfyUI-Manager 重启接口（需安装 ComfyUI-Manager 才能远程重启）"
  };
}

export async function fetchComfyUiPresets(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  const key = String(req.key || "").trim();
  if (!key) return { ok: true, presets: {} };
  const res = await fetchWithTimeout(
    `${url}${PSCT_V2_PREFIX}/presets?key=${encodeURIComponent(key)}`,
    { method: "GET" },
    { timeoutMs: 8000, label: "读取 PSCT 预设", bodyMode: "jsonOrText" }
  );
  if (!res.response.ok || !res.body || !res.body.json || res.body.json.ok === false) {
    return { ok: false, presets: {} };
  }
  return { ok: true, key, presets: res.body.json.presets || {} };
}

export async function saveComfyUiPreset(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  const key = String(req.key || "").trim();
  const name = String(req.name || "").trim();
  if (!key || !name) throw new Error("缺少预设名称或工作流标识");
  const res = await fetchWithTimeout(
    `${url}${PSCT_V2_PREFIX}/presets`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        key,
        name,
        values: req.values || {},
        visibility: req.visibility || {},
        references: req.references || {},
        overwrite: req.overwrite !== false
      })
    },
    { timeoutMs: 10000, label: "保存 PSCT 预设", bodyMode: "jsonOrText" }
  );
  if (!res.response.ok || !res.body || !res.body.json || res.body.json.ok === false) {
    const msg = (res.body && res.body.json && res.body.json.message) || `保存预设失败（HTTP ${res.response.status}）`;
    throw new Error(msg);
  }
  return { ok: true, key, name: res.body.json.name || name, presets: res.body.json.presets || {} };
}

export async function deleteComfyUiPreset(args = []) {
  const req = normalizeRequest(args);
  const url = normalizeComfyServerUrl(req.url || DEFAULT_COMFYUI_URL);
  const key = String(req.key || "").trim();
  const name = String(req.name || "").trim();
  if (!key || !name) throw new Error("缺少预设名称或工作流标识");
  const res = await fetchWithTimeout(
    `${url}${PSCT_V2_PREFIX}/presets/delete`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, name })
    },
    { timeoutMs: 10000, label: "删除 PSCT 预设", bodyMode: "jsonOrText" }
  );
  if (!res.response.ok || !res.body || !res.body.json || res.body.json.ok === false) {
    const msg = (res.body && res.body.json && res.body.json.message) || `删除预设失败（HTTP ${res.response.status}）`;
    throw new Error(msg);
  }
  return { ok: true, key, presets: res.body.json.presets || {} };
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
    types: ["json", "png", "psapi"]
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
    throw new Error("所选文件不是有效的 JSON 格式");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("所选文件不是有效的 ComfyUI 工作流");
  }
  const cleanName = fileName.replace(/^\./, "").replace(/\.(?:json|psapi)$/i, "");
  return {
    outcome: "loaded",
    name: cleanName || "导入工作流",
    fileName,
    workflow: parsed,
    sourceType: isPsctV2Workflow(parsed) ? "psapi" : "json"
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
