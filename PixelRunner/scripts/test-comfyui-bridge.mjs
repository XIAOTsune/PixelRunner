import assert from "node:assert/strict";
import {
  classifyComfyNodePriority,
  convertToApiPrompt,
  extractComfyOutputImages,
  extractPngComfyWorkflow,
  formatComfyPromptError,
  injectUploadedImagesIntoPrompt,
  normalizeComfyServerUrl,
  normalizeWorkflowPath,
  parseWorkflowWidgets,
  toComfyWebSocketUrl
} from "../src/shared/comfyui-workflow.js";
import {
  cancelComfyUiTask,
  clearComfyObjectInfoCache,
  connectComfyUi,
  listComfyUiWorkflows,
  loadComfyUiWorkflow,
  pollComfyUiTask,
  readComfyUiProgress,
  submitComfyUiTask
} from "../src/host/comfyui.js";

// 1. URL & path normalization
assert.equal(normalizeComfyServerUrl("127.0.0.1:8188/"), "http://127.0.0.1:8188");
assert.equal(normalizeComfyServerUrl("https://comfy.local/"), "https://comfy.local");
assert.equal(normalizeComfyServerUrl(""), "http://127.0.0.1:8188");
assert.equal(toComfyWebSocketUrl("http://127.0.0.1:8188", "cid_1"), "ws://127.0.0.1:8188/ws?clientId=cid_1");
assert.equal(toComfyWebSocketUrl("https://comfy.local", "cid_2"), "wss://comfy.local/ws?clientId=cid_2");
assert.equal(normalizeWorkflowPath("workflows/sub/portrait"), "sub/portrait.json");
assert.equal(normalizeWorkflowPath("demo.json"), "demo.json");

// 2. LiteGraph parsing + Muted/Bypassed + Primitive/Reroute + Seed control
const mockObjectInfo = {
  LoadImage: {
    input: {
      required: {
        image: [["a.png", "b.png"], { image_upload: true }]
      }
    }
  },
  LoadImageMask: {
    input: {
      required: {
        image: [["m.png"], { image_upload: true }],
        channel: [["alpha", "red", "green", "blue"]]
      }
    }
  },
  CLIPTextEncode: {
    input: {
      required: {
        text: ["STRING", { multiline: true }],
        clip: ["CLIP"]
      }
    }
  },
  KSampler: {
    input: {
      required: {
        model: ["MODEL"],
        seed: ["INT", { default: 0, min: 0, max: 0xffffffffffffffff }],
        steps: ["INT", { default: 20, min: 1, max: 100 }],
        cfg: ["FLOAT", { default: 7.0, min: 0, max: 30, step: 0.5 }],
        sampler_name: [["euler", "dpmpp_2m"]],
        scheduler: [["normal", "karras"]],
        positive: ["CONDITIONING"],
        negative: ["CONDITIONING"],
        latent_image: ["LATENT"],
        denoise: ["FLOAT", { default: 1.0, min: 0, max: 1, step: 0.01 }]
      }
    }
  },
  ImageBlur: {
    input: {
      required: {
        image: ["IMAGE"],
        blur_radius: ["INT", { default: 3, min: 1, max: 31 }]
      }
    }
  },
  SaveImage: {
    input: {
      required: {
        images: ["IMAGE"],
        filename_prefix: ["STRING", { default: "ComfyUI" }]
      }
    }
  }
};

const sampleWorkflow = {
  nodes: [
    {
      id: 1,
      type: "LoadImage",
      title: "@37 1.主图输入",
      widgets_values: ["default.png", "image"],
      outputs: [{ name: "IMAGE", type: "IMAGE", links: [10] }]
    },
    {
      id: 2,
      type: "ImageBlur",
      title: "Bypassed Blur",
      mode: 4, // Bypassed!
      inputs: [{ name: "image", type: "IMAGE", link: 10 }],
      outputs: [{ name: "IMAGE", type: "IMAGE", links: [11] }],
      widgets_values: [5]
    },
    {
      id: 3,
      type: "ImageBlur",
      title: "Muted Blur",
      mode: 2, // Muted!
      inputs: [{ name: "image", type: "IMAGE", link: 10 }],
      widgets_values: [9]
    },
    {
      id: 4,
      type: "PrimitiveString",
      widgets_values: ["a sunny portrait"]
    },
    {
      id: 5,
      type: "Reroute",
      inputs: [{ name: "", type: "STRING", link: 12 }],
      outputs: [{ name: "", type: "STRING", links: [13] }]
    },
    {
      id: 6,
      type: "CLIPTextEncode",
      title: "@37 2.正向提示词",
      inputs: [{ name: "text", type: "STRING", link: 13 }],
      widgets_values: ["ignored because connected"]
    },
    {
      id: 7,
      type: "KSampler",
      title: "采样器",
      widgets_values: [42, "increment", 28, 7.5, "dpmpp_2m", "karras", 0.85]
    },
    {
      id: 8,
      type: "SaveImage",
      inputs: [{ name: "images", type: "IMAGE", link: 11 }],
      widgets_values: ["PixelRunner_Out"]
    },
    {
      id: 9,
      type: "PS Bridge Load Image Mask",
      title: "蒙版输入",
      widgets_values: ["mask.png", "alpha"]
    }
  ],
  links: [
    [10, 1, 0, 2, 0, "IMAGE"],
    [11, 2, 0, 8, 0, "IMAGE"],
    [12, 4, 0, 5, 0, "STRING"],
    [13, 5, 0, 6, 0, "STRING"]
  ]
};

const parsedNodes = parseWorkflowWidgets(sampleWorkflow, mockObjectInfo);
assert.ok(!parsedNodes.some((n) => n.nodeId === "2" || n.nodeId === "3"), "muted and bypassed nodes are omitted from UI");
assert.ok(!parsedNodes.some((n) => n.nodeId === "4" || n.nodeId === "5"), "PrimitiveString and Reroute are hidden from UI");
assert.equal(parsedNodes[0].title, "1.主图输入", "@37 prefix is stripped and numeric order preserved");
assert.equal(parsedNodes[0].hasAt37Tag, true);
assert.equal(parsedNodes[0].widgets[0].isImageInput, true, "LoadImage image widget detected");

const samplerNode = parsedNodes.find((n) => n.nodeId === "7");
assert.ok(samplerNode);
const controlWidget = samplerNode.widgets.find((w) => w.name === "control_after_generate");
assert.equal(controlWidget.value, "increment", "control_after_generate parsed after seed");
assert.equal(classifyComfyNodePriority(samplerNode), 20, "KSampler classified as key node");

const { prompt, seedUpdates } = convertToApiPrompt(sampleWorkflow, mockObjectInfo, {
  "7.steps": "30",
  "7.cfg": "6.5"
});
assert.equal(prompt["2"], undefined, "bypassed node not emitted into API prompt");
assert.equal(prompt["3"], undefined, "muted node not emitted into API prompt");
assert.deepEqual(prompt["8"].inputs.images, ["1", 0], "bypassed node connection passes straight through to upstream node #1");
assert.equal(prompt["6"].inputs.text, "a sunny portrait", "PrimitiveString -> Reroute chain inlined cleanly");
assert.equal(prompt["7"].inputs.seed, 43, "workflow default control_after_generate=increment increments seed");
assert.equal(seedUpdates["7.seed"], 43, "seedUpdates reports updated seed");
assert.equal(prompt["7"].inputs.steps, 30);
assert.equal(prompt["7"].inputs.cfg, 6.5);

// Inject bound + fallback images and convert PS Bridge pseudo-node
injectUploadedImagesIntoPrompt(prompt, {
  boundUploads: { "1.image": "sub/ps_slot_1.png" },
  fallbackMaskName: "ps_mask.png"
});
assert.equal(prompt["1"].inputs.image, "sub/ps_slot_1.png");
assert.equal(prompt["9"].class_type, "LoadImageMask", "PS Bridge Load Image Mask converted to LoadImageMask");
assert.equal(prompt["9"].inputs.image, "ps_mask.png");

// 3. API Prompt format parsing & conversion
const apiFormatWorkflow = {
  "10": { class_type: "LoadImage", inputs: { image: "old.png" } },
  "11": { class_type: "KSampler", inputs: { seed: 100, steps: 20, cfg: 7, denoise: 1, model: ["1", 0] } }
};
const apiParsed = parseWorkflowWidgets(apiFormatWorkflow, mockObjectInfo);
assert.equal(apiParsed.length, 2);
const apiConverted = convertToApiPrompt(apiFormatWorkflow, mockObjectInfo, {
  "11.steps": "25",
  "11.control_after_generate": "decrement"
});
assert.equal(apiConverted.prompt["11"].inputs.steps, 25);
assert.equal(apiConverted.prompt["11"].inputs.seed, 99);
assert.deepEqual(apiConverted.prompt["11"].inputs.model, ["1", 0]);

// 4. PNG tEXt metadata extraction
function buildPngWithTextChunk(keyword, text) {
  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const payloadStr = `${keyword}\0${text}`;
  const payload = new TextEncoder().encode(payloadStr);
  const chunk = new Uint8Array(12 + payload.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, payload.length, false);
  chunk.set(new TextEncoder().encode("tEXt"), 4);
  chunk.set(payload, 8);
  const iend = Uint8Array.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0]);
  const full = new Uint8Array(sig.length + chunk.length + iend.length);
  full.set(sig, 0);
  full.set(chunk, sig.length);
  full.set(iend, sig.length + chunk.length);
  return full.buffer;
}

const pngBuf = buildPngWithTextChunk("workflow", JSON.stringify({ nodes: [{ id: 1, type: "LoadImage" }], links: [] }));
const extracted = extractPngComfyWorkflow(pngBuf);
assert.ok(extracted && Array.isArray(extracted.nodes) && extracted.nodes.length === 1, "extractPngComfyWorkflow parses tEXt workflow chunk");

// 5. Output prioritization (SaveImage over PreviewImage)
const mixedHistory = {
  outputs: {
    "5": { images: [{ filename: "preview_1.png", subfolder: "", type: "temp" }] },
    "8": { images: [{ filename: "final_1.png", subfolder: "out", type: "output" }] }
  }
};
const defaultOuts = extractComfyOutputImages(mixedHistory);
assert.equal(defaultOuts.length, 1);
assert.equal(defaultOuts[0].filename, "final_1.png", "prefers SaveImage output over PreviewImage temp");
assert.equal(extractComfyOutputImages(mixedHistory, { includeTemp: true }).length, 2, "includeTemp includes both");
const tempOnlyOuts = extractComfyOutputImages({
  outputs: { "5": { images: [{ filename: "preview_only.png", subfolder: "", type: "temp" }] } }
});
assert.equal(tempOnlyOuts.length, 1, "falls back to temp when no output images exist");

// 6. Error formatting
const errText = formatComfyPromptError({
  error: { message: "Prompt outputs failed validation" },
  node_errors: {
    "4": {
      class_type: "CheckpointLoaderSimple",
      errors: [{ message: "Value not in list", details: "ckpt_name: missing.safetensors" }]
    }
  }
}, 400);
assert.match(errText, /CheckpointLoaderSimple/);
assert.match(errText, /missing\.safetensors/);

// 7. Host ComfyUI service integration test with mocked fetch & WebSocket
const origFetch = globalThis.fetch;
const origWebSocket = globalThis.WebSocket;
const fetchLog = [];
let mockWsInstance = null;

class MockWebSocket {
  constructor(url) {
    this.url = url;
    this.closed = false;
    mockWsInstance = this;
    queueMicrotask(() => {
      if (this.onopen) this.onopen();
    });
  }
  emitJson(obj) {
    if (this.onmessage) this.onmessage({ data: JSON.stringify(obj) });
  }
  close() {
    this.closed = true;
    if (this.onclose) this.onclose();
  }
}

let historyReady = false;
globalThis.WebSocket = MockWebSocket;
globalThis.fetch = async (url, options = {}) => {
  const u = String(url);
  fetchLog.push({ url: u, method: options.method || "GET" });
  if (u.endsWith("/system_stats")) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        system: { comfyui_version: "0.3.18", os: "nt" },
        devices: [{ name: "cuda:0 NVIDIA GeForce RTX 4090", vram_total: 24 * 1024 ** 3, vram_free: 20 * 1024 ** 3 }]
      })
    };
  }
  if (u.endsWith("/queue") && (options.method || "GET") === "GET") {
    return {
      ok: true,
      status: 200,
      json: async () => ({ queue_running: [], queue_pending: [[0, "prompt-cancel-pending"]] })
    };
  }
  if (u.endsWith("/queue") && options.method === "POST") {
    return { ok: true, status: 200, text: async () => "ok" };
  }
  if (u.endsWith("/object_info")) {
    return { ok: true, status: 200, json: async () => mockObjectInfo };
  }
  if (u.includes("/userdata?dir=workflows")) {
    return { ok: true, status: 200, json: async () => ["portrait.json", { path: "fx/glow.json" }] };
  }
  if (u.includes("/userdata/workflows%2Fportrait.json")) {
    return { ok: true, status: 200, json: async () => sampleWorkflow };
  }
  if (u.endsWith("/upload/image")) {
    return { ok: true, status: 200, json: async () => ({ name: "uploaded_ps.png", subfolder: "" }) };
  }
  if (u.endsWith("/prompt")) {
    return { ok: true, status: 200, json: async () => ({ prompt_id: "pid-123" }) };
  }
  if (u.includes("/history/pid-123")) {
    return {
      ok: true,
      status: 200,
      json: async () =>
        historyReady
          ? {
              "pid-123": {
                status: { completed: true, status_str: "success" },
                outputs: {
                  "8": { images: [{ filename: "out_001.png", subfolder: "", type: "output" }] }
                }
              }
            }
          : {}
    };
  }
  if (u.includes("/view?")) {
    return {
      ok: true,
      status: 200,
      headers: { get: () => "image/png" },
      arrayBuffer: async () => Uint8Array.from([137, 80, 78, 71]).buffer
    };
  }
  if (u.endsWith("/interrupt")) {
    return { ok: true, status: 200, text: async () => "ok" };
  }
  return { ok: false, status: 404, text: async () => "Not Found" };
};

try {
  clearComfyObjectInfoCache();
  const conn = await connectComfyUi([{ url: "127.0.0.1:8188" }]);
  assert.equal(conn.ok, true);
  assert.match(conn.gpuSummary, /RTX 4090/);
  assert.equal(conn.comfyVersion, "0.3.18");

  const wfList = await listComfyUiWorkflows([{ url: "http://127.0.0.1:8188" }]);
  assert.equal(wfList.workflows.length, 2);
  assert.equal(wfList.objectInfoCount, Object.keys(mockObjectInfo).length);

  const loaded = await loadComfyUiWorkflow([{ url: "http://127.0.0.1:8188", name: "portrait.json" }]);
  assert.equal(loaded.ok, true);
  assert.ok(loaded.nodes.length >= 4);

  const submitted = await submitComfyUiTask([{
    url: "http://127.0.0.1:8188",
    workflow: sampleWorkflow,
    editedValues: { "7.steps": 24 },
    fallbackImage: { dataUrl: "data:image/png;base64,iVBORw0KGgo=" }
  }]);
  assert.equal(submitted.taskId, "pid-123");
  assert.equal(submitted.seedUpdates["7.seed"], 43);

  // Simulate real-time WebSocket progress events
  mockWsInstance.emitJson({ type: "executing", data: { prompt_id: "pid-123", node: "7" } });
  mockWsInstance.emitJson({ type: "progress", data: { prompt_id: "pid-123", node: "7", value: 12, max: 24 } });
  const snapshots = readComfyUiProgress([[{ taskId: "pid-123" }]]);
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].currentNodeTitle, "采样器");
  assert.deepEqual(snapshots[0].step, { value: 12, max: 24 });

  // Complete history and poll
  historyReady = true;
  const polled = await pollComfyUiTask([{ url: "http://127.0.0.1:8188", taskId: "pid-123", pollIntervalMs: 500 }]);
  assert.equal(polled.ok, true);
  assert.equal(polled.outputs.length, 1);
  assert.match(polled.dataUrl, /^data:image\/png;base64,/);
  assert.equal(mockWsInstance.closed, true, "WebSocket monitor disposed after completion");

  // Pending task cancellation deletes from /queue without interrupting active jobs
  fetchLog.length = 0;
  await cancelComfyUiTask([{ url: "http://127.0.0.1:8188", taskId: "prompt-cancel-pending" }]);
  assert.ok(fetchLog.some((entry) => entry.url.endsWith("/queue") && entry.method === "POST"), "pending task deleted via POST /queue");
  assert.ok(!fetchLog.some((entry) => entry.url.endsWith("/interrupt")), "pending task cancellation does not send global /interrupt");
} finally {
  globalThis.fetch = origFetch;
  globalThis.WebSocket = origWebSocket;
  clearComfyObjectInfoCache();
}

console.log("ComfyUI bridge workflow engine, PNG extractor, and host service tests passed.");
