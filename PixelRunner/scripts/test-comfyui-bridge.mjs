import assert from "node:assert/strict";
import {
  classifyComfyNodePriority,
  computeBytesFingerprint,
  convertToApiPrompt,
  expandSubgraphsInWorkflow,
  extractComfyOutputImages,
  extractPngComfyWorkflow,
  extractWorkflowMetadata,
  formatComfyPromptError,
  groupWorkflowsByCategory,
  injectUploadedImagesIntoPrompt,
  isComfyCoreExpandedNode,
  isComfyPromptNode,
  isComfyPromptWidget,
  isPsctV2Workflow,
  localizeComfyParamName,
  normalizeComfyServerList,
  normalizeComfyServerUrl,
  normalizeWorkflowPath,
  parseComfyBinaryPreview,
  parseWorkflowWidgets,
  toComfyWebSocketUrl
} from "../src/shared/comfyui-workflow.js";
import {
  cancelComfyUiTask,
  clearComfyObjectInfoCache,
  clearComfyUiQueue,
  connectComfyUi,
  deleteComfyUiPreset,
  fetchComfyUiPresets,
  freeComfyUiMemory,
  listComfyUiWorkflows,
  loadComfyUiWorkflow,
  pollComfyUiTask,
  readComfyUiEvents,
  readComfyUiProgress,
  restartComfyUiServer,
  saveComfyUiPreset,
  submitComfyUiTask
} from "../src/host/comfyui.js";

// 1. URL, server profiles, localization & path normalization
assert.equal(normalizeComfyServerUrl("127.0.0.1:8188/"), "http://127.0.0.1:8188");
assert.equal(normalizeComfyServerUrl("https://comfy.local/"), "https://comfy.local");
assert.equal(normalizeComfyServerUrl(""), "http://127.0.0.1:8188");
assert.equal(toComfyWebSocketUrl("http://127.0.0.1:8188", "cid_1"), "ws://127.0.0.1:8188/ws?clientId=cid_1");
assert.equal(toComfyWebSocketUrl("https://comfy.local", "cid_2"), "wss://comfy.local/ws?clientId=cid_2");
assert.equal(normalizeWorkflowPath("workflows/sub/portrait"), "sub/portrait.json");
assert.equal(normalizeWorkflowPath("demo.json"), "demo.json");

const normalizedServers = normalizeComfyServerList([
  { url: "127.0.0.1:8188/", label: "本机 4090", apiKey: "sk-local" },
  { url: "http://127.0.0.1:8188", label: "duplicate" },
  { url: "192.168.1.9:8188", label: "工作室", apiKey: "sk-lan" }
]);
assert.equal(normalizedServers.length, 2, "deduplicates servers by normalized URL");
assert.equal(normalizedServers[0].apiKey, "sk-local");
assert.equal(normalizedServers[1].apiKey, "sk-lan");

assert.equal(localizeComfyParamName("steps"), "步数");
assert.equal(localizeComfyParamName("denoise"), "重绘幅度");
assert.equal(localizeComfyParamName("custom_strength", { custom_strength: "自定义强度" }), "自定义强度");

// 2. LiteGraph parsing + Muted/Bypassed + Primitive/Reroute + Seed control + Ignored nodes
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
  },
  SaveImageWebsocket: {
    input: {
      required: {
        images: ["IMAGE"]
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

// Ignored node skips edited overrides & restores workflow default
const ignoredRun = convertToApiPrompt(
  sampleWorkflow,
  mockObjectInfo,
  { "7.steps": "99", "7.cfg": "12" },
  { ignoredNodeIds: ["7"] }
);
assert.equal(ignoredRun.prompt["7"].inputs.steps, 28, "ignored node retains workflow default steps");
assert.equal(ignoredRun.prompt["7"].inputs.cfg, 7.5, "ignored node retains workflow default cfg");

// Inject bound + fallback images and convert PS Bridge pseudo-node
injectUploadedImagesIntoPrompt(prompt, {
  boundUploads: { "1.image": "sub/ps_slot_1.png" },
  fallbackMaskName: "ps_mask.png"
});
assert.equal(prompt["1"].inputs.image, "sub/ps_slot_1.png");
assert.equal(prompt["9"].class_type, "LoadImageMask", "PS Bridge Load Image Mask converted to LoadImageMask");
assert.equal(prompt["9"].inputs.image, "ps_mask.png");

// 3. PSCT V2 `.psapi` workflow parsing, conversion, primary start node isolation & designated output node
const psctV2Workflow = {
  kind: "ps-comfy-tiheaven/workflow",
  schema: 2,
  meta: {
    schema: 2,
    key: "0123456789abcdef0123456789abcdef",
    workflow: { displayName: "PSCT 局部重绘", tip: "框选需要重绘的区域后点击运行" },
    imageNode: { nodeId: "1", input: "image" },
    outputNode: { nodeId: "20", classType: "SaveImageWebsocket" },
    images: [
      { nodeId: "1", input: "image", title: "起点主图", isMain: true },
      { nodeId: "2", input: "image", title: "风格参考图", isMain: false }
    ],
    titles: { "1": "起点主图", "2": "风格参考图", "10": "核心采样", "20": "最终输出" },
    params: [
      {
        nodeId: "10",
        order: 0,
        title: "KSampler",
        displayTitle: "核心采样",
        defaultIgnore: false,
        items: [
          { key: "seed", label: "种子", type: "INT", value: 100, seedMode: "increment" },
          { key: "steps", label: "采样步数", type: "INT", value: 20, min: 1, max: 50, step: 1 },
          { key: "denoise", label: "重绘幅度", type: "FLOAT", value: 0.75, min: 0, max: 1, step: 0.05 }
        ]
      }
    ]
  },
  prompt: {
    "1": { class_type: "LoadImage", inputs: { image: "orig_main.png" } },
    "2": { class_type: "LoadImage", inputs: { image: "fixed_style_ref.png" } },
    "10": { class_type: "KSampler", inputs: { seed: 100, steps: 20, denoise: 0.75 } },
    "20": { class_type: "SaveImageWebsocket", inputs: { images: ["10", 0] } }
  }
};

assert.equal(isPsctV2Workflow(psctV2Workflow), true);
const psctMeta = extractWorkflowMetadata(psctV2Workflow);
assert.equal(psctMeta.imageNode.nodeId, "1");
assert.equal(psctMeta.outputNode.nodeId, "20");
assert.equal(psctMeta.tip, "框选需要重绘的区域后点击运行");

const psctNodes = parseWorkflowWidgets(psctV2Workflow, mockObjectInfo);
assert.equal(psctNodes.length, 3, "parses main image + ref image + exposed sampler");
assert.equal(psctNodes[0].isPsctMain, true);
assert.equal(psctNodes[2].title, "核心采样");

const psctConverted = convertToApiPrompt(psctV2Workflow, mockObjectInfo, { "10.steps": "26" });
assert.equal(psctConverted.prompt["10"].inputs.steps, 26);
assert.equal(psctConverted.prompt["10"].inputs.seed, 101, "applies PSCT seedMode=increment");
assert.equal(psctConverted.imageNodeId, "1");
assert.equal(psctConverted.outputNodeId, "20");

injectUploadedImagesIntoPrompt(psctConverted.prompt, {
  fallbackImageName: "ps_selection_main.png",
  primaryImageNodeId: psctConverted.imageNodeId,
  primaryImageInput: psctConverted.imageInputName
});
assert.equal(psctConverted.prompt["1"].inputs.image, "ps_selection_main.png", "injects PS selection into designated start node");
assert.equal(psctConverted.prompt["2"].inputs.image, "fixed_style_ref.png", "does NOT overwrite unrelated style reference LoadImage");

// 4. LiteGraph Subgraph (`definitions.subgraphs`) expansion & conversion
const subgraphWorkflow = {
  nodes: [
    { id: 1, type: "LoadImage", widgets_values: ["in.png"], outputs: [{ name: "IMAGE", type: "IMAGE", links: [100] }] },
    {
      id: 2,
      type: "sg-blur-uuid",
      title: "自定义子图模糊",
      inputs: [{ name: "image", type: "IMAGE", link: 100 }],
      outputs: [{ name: "IMAGE", type: "IMAGE", links: [101] }]
    },
    { id: 3, type: "SaveImage", inputs: [{ name: "images", type: "IMAGE", link: 101 }], widgets_values: ["SubOut"] }
  ],
  links: [
    [100, 1, 0, 2, 0, "IMAGE"],
    [101, 2, 0, 3, 0, "IMAGE"]
  ],
  definitions: {
    subgraphs: [
      {
        id: "sg-blur-uuid",
        name: "BlurSubgraph",
        inputNode: { id: -10 },
        outputNode: { id: -20 },
        nodes: [
          {
            id: 50,
            type: "ImageBlur",
            title: "内部模糊",
            inputs: [{ name: "image", type: "IMAGE", link: 1 }],
            outputs: [{ name: "IMAGE", type: "IMAGE", links: [2] }],
            widgets_values: [7]
          }
        ],
        links: [
          [1, -10, 0, 50, 0, "IMAGE"],
          [2, 50, 0, -20, 0, "IMAGE"]
        ]
      }
    ]
  }
};
const expandedSg = expandSubgraphsInWorkflow(subgraphWorkflow);
assert.ok(expandedSg.nodes.some((n) => String(n.id) === "2:50"), "subgraph inner node expanded with composite ID");
const sgPromptRes = convertToApiPrompt(subgraphWorkflow, mockObjectInfo, { "2:50.blur_radius": "11" });
assert.deepEqual(sgPromptRes.prompt["2:50"].inputs.image, ["1", 0], "outer input linked into subgraph inner node");
assert.equal(sgPromptRes.prompt["2:50"].inputs.blur_radius, 11, "edited value applied to subgraph inner node");
assert.deepEqual(sgPromptRes.prompt["3"].inputs.images, ["2:50", 0], "subgraph output wired to outer SaveImage");

// 5. Category grouping
const groupedCats = groupWorkflowsByCategory(
  [{ name: "root_wf", path: "root_wf.json" }, { name: "人像/精修", path: "人像/精修.json" }],
  [{ key: "local:test", name: "本地测试", workflow: {} }],
  [{ name: "默认", workflows: [{ name: "psct_demo", displayName: "PSCT演示", hasApi: true }] }]
);
assert.equal(groupedCats[0].name, "默认");
assert.equal(groupedCats[groupedCats.length - 1].name, "本地导入");
assert.ok(groupedCats.some((c) => c.name === "人像"));

// 6. Binary WebSocket Preview Frame Parser (Event 1 & Event 4) + Content Fingerprint
function makePreviewFrameV1(formatCode, payloadBytes) {
  const buf = new Uint8Array(8 + payloadBytes.length);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, 1, false);
  dv.setUint32(4, formatCode, false);
  buf.set(payloadBytes, 8);
  return buf.buffer;
}
function makePreviewFrameV4(metaObj, payloadBytes) {
  const metaBytes = new TextEncoder().encode(JSON.stringify(metaObj));
  const buf = new Uint8Array(8 + metaBytes.length + payloadBytes.length);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, 4, false);
  dv.setUint32(4, metaBytes.length, false);
  buf.set(metaBytes, 8);
  buf.set(payloadBytes, 8 + metaBytes.length);
  return buf.buffer;
}
const fakePng = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const fakeJpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]);

const parsedV1 = parseComfyBinaryPreview(makePreviewFrameV1(1, fakeJpeg));
assert.ok(parsedV1 && parsedV1.mimeType === "image/jpeg" && parsedV1.bytes.length === fakeJpeg.length);
const parsedV4 = parseComfyBinaryPreview(makePreviewFrameV4({ image_type: "image/png" }, fakePng));
assert.ok(parsedV4 && parsedV4.mimeType === "image/png" && parsedV4.bytes.length === fakePng.length);

const fp1 = computeBytesFingerprint(fakePng);
const fp2 = computeBytesFingerprint(new Uint8Array(fakePng));
const fp3 = computeBytesFingerprint(fakeJpeg);
assert.equal(fp1, fp2);
assert.notEqual(fp1, fp3);

// 7. API Prompt format parsing & conversion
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

// 8. PNG tEXt metadata extraction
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

// 9. Output prioritization (designated outputNodeId > SaveImage > PreviewImage)
const mixedHistory = {
  outputs: {
    "5": { images: [{ filename: "preview_1.png", subfolder: "", type: "temp" }] },
    "8": { images: [{ filename: "final_1.png", subfolder: "out", type: "output" }] }
  }
};
const defaultOuts = extractComfyOutputImages(mixedHistory);
assert.equal(defaultOuts.length, 1);
assert.equal(defaultOuts[0].filename, "final_1.png", "prefers SaveImage output over PreviewImage temp");
assert.equal(extractComfyOutputImages(mixedHistory, { outputNodeId: "5" })[0].filename, "preview_1.png", "respects designated outputNodeId");
assert.equal(extractComfyOutputImages(mixedHistory, { includeTemp: true }).length, 2, "includeTemp includes both");

// 10. Error formatting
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

// 11. Host ComfyUI service V2 integration test with mocked fetch & WebSocket
const origFetch = globalThis.fetch;
const origWebSocket = globalThis.WebSocket;
const fetchLog = [];
const wsInstances = [];

class MockWebSocket {
  constructor(url) {
    this.url = url;
    this.closed = false;
    wsInstances.push(this);
    queueMicrotask(() => {
      if (this.onopen) this.onopen();
    });
  }
  emitJson(obj) {
    if (this.onmessage) this.onmessage({ data: JSON.stringify(obj) });
  }
  emitBinary(arrayBuffer) {
    if (this.onmessage) this.onmessage({ data: arrayBuffer });
  }
  close() {
    this.closed = true;
    if (this.onclose) this.onclose();
  }
}

let historyMode = "pending";
let lastPromptPayload = null;
let uploadPostCount = 0;
let storedPresets = {};

globalThis.WebSocket = MockWebSocket;
globalThis.fetch = async (url, options = {}) => {
  const u = String(url);
  const method = options.method || "GET";
  fetchLog.push({ url: u, method });

  if (u.endsWith("/system_stats")) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        system: { comfyui_version: "0.3.18", os: "nt", ram_total: 64 * 1024 ** 3, ram_free: 32 * 1024 ** 3 },
        devices: [{ name: "cuda:0 NVIDIA GeForce RTX 4090", vram_total: 24 * 1024 ** 3, vram_free: 18 * 1024 ** 3 }]
      })
    };
  }
  if (u.endsWith("/ps-comfy-tiheaven/v2/info")) {
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        ok: true,
        api: 2,
        schema: 2,
        nodeLoadedVersion: "2.3.0",
        workflowRoot: "Ps-Comfy-TiHeaveN-V2",
        capabilities: ["tree", "presets", "param-translations"]
      })
    };
  }
  if (u.endsWith("/ps-comfy-tiheaven/v2/tree")) {
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        ok: true,
        categories: [{ name: "默认", workflows: [{ name: "inpaint", displayName: "局部重绘", hasApi: true, key: "0123456789abcdef0123456789abcdef" }] }]
      })
    };
  }
  if (u.includes("/ps-comfy-tiheaven/v2/param-translations")) {
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true, translations: { denoise: "降噪强度" } })
    };
  }
  if (u.includes("/ps-comfy-tiheaven/v2/presets/delete")) {
    const body = JSON.parse(options.body || "{}");
    delete storedPresets[body.name];
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, presets: storedPresets }) };
  }
  if (u.includes("/ps-comfy-tiheaven/v2/presets")) {
    if (method === "POST") {
      const body = JSON.parse(options.body || "{}");
      storedPresets[body.name] = { values: body.values, visibility: body.visibility };
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, name: body.name, presets: storedPresets }) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, presets: storedPresets }) };
  }
  if (u.endsWith("/queue") && method === "GET") {
    return {
      ok: true,
      status: 200,
      json: async () => ({ queue_running: [], queue_pending: [[0, "prompt-cancel-pending"]] })
    };
  }
  if (u.endsWith("/queue") && method === "POST") {
    return { ok: true, status: 200, text: async () => "ok" };
  }
  if (u.endsWith("/free") && method === "POST") {
    return { ok: true, status: 200, text: async () => "ok" };
  }
  if (u.endsWith("/api/manager/reboot")) {
    return { ok: true, status: 200, text: async () => "rebooting" };
  }
  if (u.endsWith("/object_info")) {
    return { ok: true, status: 200, json: async () => mockObjectInfo };
  }
  if (u.includes("/userdata?dir=workflows")) {
    return { ok: true, status: 200, json: async () => ["portrait.json", { path: "fx/glow.json" }] };
  }
  if (u.includes(".inpaint.psapi")) {
    return { ok: true, status: 200, json: async () => psctV2Workflow };
  }
  if (u.includes("/userdata/workflows%2Fportrait.json")) {
    return { ok: true, status: 200, json: async () => sampleWorkflow };
  }
  if (u.endsWith("/upload/image")) {
    uploadPostCount += 1;
    return { ok: true, status: 200, json: async () => ({ name: `uploaded_ps_${uploadPostCount}.png`, subfolder: "" }) };
  }
  if (u.endsWith("/prompt")) {
    lastPromptPayload = JSON.parse(options.body || "{}");
    const pid = `pid-${fetchLog.length}`;
    return { ok: true, status: 200, json: async () => ({ prompt_id: pid }) };
  }
  if (u.includes("/history/")) {
    const pid = u.split("/history/")[1];
    return {
      ok: true,
      status: 200,
      json: async () => {
        if (historyMode === "saveImage") {
          return {
            [pid]: {
              status: { completed: true, status_str: "success" },
              outputs: { "8": { images: [{ filename: "out_001.png", subfolder: "", type: "output" }] } }
            }
          };
        }
        if (historyMode === "wsSaveOnly") {
          return {
            [pid]: {
              status: { completed: true, status_str: "success" },
              outputs: {}
            }
          };
        }
        return {};
      }
    };
  }
  if (u.includes("/view?")) {
    return {
      ok: true,
      status: 200,
      headers: { get: () => "image/png" },
      arrayBuffer: async () => fakePng.buffer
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
  assert.equal(conn.vramPercent, 25);
  assert.equal(conn.ramPercent, 50);
  assert.equal(conn.psctV2.available, true, "detects PSCT V2 server capabilities");
  assert.equal(conn.psctV2.nodeVersion, "2.3.0");

  // Simulate watcher event push (`psct.tree_changed`)
  const watcherWs = wsInstances[wsInstances.length - 1];
  watcherWs.emitJson({ type: "psct.tree_changed", data: { reason: "export" } });
  const evRes = readComfyUiEvents([{ url: "http://127.0.0.1:8188" }]);
  assert.equal(evRes.events.length, 1);
  assert.equal(evRes.events[0].type, "psct.tree_changed");

  const wfList = await listComfyUiWorkflows([{ url: "http://127.0.0.1:8188" }]);
  assert.equal(wfList.workflows.length, 2);
  assert.equal(wfList.psctCategories.length, 1);
  assert.equal(wfList.paramTranslations.denoise, "降噪强度");

  // Load PSCT V2 `.psapi` workflow
  const loadedPsct = await loadComfyUiWorkflow([{ url: "http://127.0.0.1:8188", name: "psct:默认/inpaint", source: "psct" }]);
  assert.equal(loadedPsct.ok, true);
  assert.equal(loadedPsct.metadata.isPsctV2, true);

  // Submit with per-server apiKey + upload deduplication test
  const sameDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const sub1 = await submitComfyUiTask([{
    url: "http://127.0.0.1:8188",
    apiKey: "comfy-org-key-xyz",
    workflow: sampleWorkflow,
    editedValues: { "7.steps": 24 },
    fallbackImage: { dataUrl: sameDataUrl }
  }]);
  assert.equal(lastPromptPayload.extra_data.api_key_comfy_org, "comfy-org-key-xyz", "attaches per-server api_key_comfy_org");
  assert.equal(uploadPostCount, 1);
  assert.equal(sub1.uploadReusedCount, 0);

  // Simulate live K-Sampler binary preview + step timings on task WS
  const taskWs1 = wsInstances[wsInstances.length - 1];
  taskWs1.emitJson({ type: "execution_start", data: { prompt_id: sub1.taskId } });
  taskWs1.emitJson({ type: "executing", data: { prompt_id: sub1.taskId, node: "1" } });
  taskWs1.emitJson({ type: "executing", data: { prompt_id: sub1.taskId, node: "7" } });
  taskWs1.emitJson({ type: "progress", data: { prompt_id: sub1.taskId, node: "7", value: 12, max: 24 } });
  taskWs1.emitBinary(makePreviewFrameV1(1, fakeJpeg));

  const snaps = readComfyUiProgress([[{ taskId: sub1.taskId }]]);
  assert.equal(snaps.length, 1);
  assert.equal(snaps[0].currentNodeTitle, "采样器");
  assert.deepEqual(snaps[0].step, { value: 12, max: 24 });
  assert.equal(snaps[0].nodeTimings.length, 2, "tracks step-by-step node timings");
  assert.match(snaps[0].previewDataUrl, /^data:image\/jpeg;base64,/, "decodes live K-Sampler preview frame");

  const previewTimestamp = snaps[0].previewUpdatedAt;
  assert.ok(previewTimestamp > 0);
  const [delta] = readComfyUiProgress([[{ taskId: sub1.taskId, knownPreviewUpdatedAt: previewTimestamp }]]);
  assert.equal(delta.previewDataUrl, "", "no duplicate preview bytes across the host bridge");
  assert.deepEqual(delta.step, snaps[0].step);
  const [stale] = readComfyUiProgress([[{ taskId: sub1.taskId, knownPreviewUpdatedAt: previewTimestamp - 1 }]]);
  assert.equal(stale.previewDataUrl, snaps[0].previewDataUrl, "stale viewers receive a full frame");

  historyMode = "saveImage";
  const polled1 = await pollComfyUiTask([{ url: "http://127.0.0.1:8188", taskId: sub1.taskId, pollIntervalMs: 500 }]);
  assert.equal(polled1.ok, true);
  assert.equal(polled1.outputs.length, 1);
  assert.equal(polled1.nodeTimings.length, 2);
  assert.equal(taskWs1.closed, true, "WebSocket monitor disposed after completion");

  // Second submit with SAME image bytes must reuse upload cache (uploadPostCount stays 1!)
  historyMode = "wsSaveOnly";
  const sub2 = await submitComfyUiTask([{
    url: "http://127.0.0.1:8188",
    workflow: psctV2Workflow,
    fallbackImage: { dataUrl: sameDataUrl }
  }]);
  assert.equal(uploadPostCount, 1, "unchanged selection image reuses previous upload without re-uploading");
  assert.equal(sub2.uploadReusedCount, 1);

  // Test SaveImageWebsocket output capture when /history has empty outputs,
  // including async Blob frames resolving AFTER executing: { node: null } clears currentNodeClass!
  const taskWs2 = wsInstances[wsInstances.length - 1];
  taskWs2.emitJson({ type: "executing", data: { prompt_id: sub2.taskId, node: "20" } });
  const pngFrame = makePreviewFrameV1(2, fakePng);
  let resolveBlob;
  const asyncBlobFrame = {
    arrayBuffer: () => new Promise((resolve) => {
      const ab = pngFrame instanceof ArrayBuffer ? pngFrame.slice(0) : pngFrame.buffer.slice(pngFrame.byteOffset, pngFrame.byteOffset + pngFrame.byteLength);
      resolveBlob = () => resolve(ab);
    })
  };
  taskWs2.onmessage?.({ data: asyncBlobFrame });
  taskWs2.emitJson({ type: "executing", data: { prompt_id: sub2.taskId, node: null } });
  resolveBlob();
  await Promise.resolve();
  const polled2 = await pollComfyUiTask([{ url: "http://127.0.0.1:8188", taskId: sub2.taskId, pollIntervalMs: 500 }]);
  assert.equal(polled2.ok, true, "SaveImageWebsocket async Blob output captured even after executing:null");
  assert.match(polled2.dataUrl, /^data:image\/png;base64,/);

  // Server controls & presets proxy
  const freeRes = await freeComfyUiMemory([{ url: "http://127.0.0.1:8188" }]);
  assert.equal(freeRes.ok, true);
  const clearRes = await clearComfyUiQueue([{ url: "http://127.0.0.1:8188" }]);
  assert.equal(clearRes.ok, true);
  const rebootRes = await restartComfyUiServer([{ url: "http://127.0.0.1:8188" }]);
  assert.equal(rebootRes.ok, true);

  const savedP = await saveComfyUiPreset([{
    url: "http://127.0.0.1:8188",
    key: "0123456789abcdef0123456789abcdef",
    name: "人像精修预设",
    values: { "10": { steps: { value: 28 } } },
    visibility: { "10": true }
  }]);
  assert.equal(savedP.ok, true);
  const fetchedP = await fetchComfyUiPresets([{ url: "http://127.0.0.1:8188", key: "0123456789abcdef0123456789abcdef" }]);
  assert.ok(fetchedP.presets["人像精修预设"]);
  const delP = await deleteComfyUiPreset([{ url: "http://127.0.0.1:8188", key: "0123456789abcdef0123456789abcdef", name: "人像精修预设" }]);
  assert.equal(delP.presets["人像精修预设"], undefined);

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

// 9. ComfyUI V3 COMFY_DYNAMICCOMBO_V3 (SaveImageAdvanced), dynamic connected slots & expanded output extraction
const v3ObjectInfo = {
  ...mockObjectInfo,
  SaveImageAdvanced: {
    input: {
      required: {
        images: ["IMAGE"],
        filename_prefix: ["STRING", { default: "ComfyUI" }],
        format: [
          "COMFY_DYNAMICCOMBO_V3",
          {
            options: [
              {
                key: "png",
                inputs: {
                  required: {
                    bit_depth: ["COMBO", { options: ["8-bit", "16-bit"], default: "8-bit" }],
                    input_color_space: ["COMBO", { options: ["sRGB", "linear"], default: "sRGB" }]
                  }
                }
              },
              {
                key: "jpeg",
                inputs: {
                  required: {
                    quality: ["INT", { default: 95, min: 1, max: 100 }]
                  }
                }
              }
            ]
          }
        ]
      }
    }
  },
  DynamicImageBatch: {
    input: {
      required: {
        images: ["COMFY_AUTOGROW_V3", { template: { prefix: "image_" } }],
        mode: [["concat", "stack"], { default: "concat" }]
      }
    }
  }
};

const v3Workflow = {
  nodes: [
    { id: 1, type: "LoadImage", widgets_values: ["src.png"], outputs: [{ name: "IMAGE", type: "IMAGE", links: [1] }] },
    {
      id: 2,
      type: "DynamicImageBatch",
      inputs: [{ name: "image_1", type: "IMAGE", link: 1 }, { name: "image_5_1", type: "IMAGE", link: 1 }],
      outputs: [{ name: "IMAGE", type: "IMAGE", links: [2] }],
      widgets_values: ["concat"]
    },
    {
      id: 3,
      type: "SaveImageAdvanced",
      inputs: [{ name: "images", type: "IMAGE", link: 2 }],
      widgets_values: ["QwenOut", "png", "16-bit", "sRGB"]
    }
  ],
  links: [
    [1, 1, 0, 2, 0, "IMAGE"],
    [2, 2, 0, 3, 0, "IMAGE"]
  ]
};

const v3Parsed = parseWorkflowWidgets(v3Workflow, v3ObjectInfo);
const saveAdvNode = v3Parsed.find((n) => n.id === "3");
assert.ok(saveAdvNode, "parses SaveImageAdvanced node");
assert.equal(saveAdvNode.widgets.find((w) => w.name === "format")?.value, "png");
assert.equal(saveAdvNode.widgets.find((w) => w.name === "format.bit_depth")?.value, "16-bit");
assert.equal(saveAdvNode.widgets.find((w) => w.name === "format.input_color_space")?.value, "sRGB");

const v3Converted = convertToApiPrompt(v3Workflow, v3ObjectInfo, {});
assert.deepEqual(v3Converted.prompt["2"].inputs.image_1, ["1", 0], "preserves COMFY_AUTOGROW_V3 connected slot image_1");
assert.deepEqual(v3Converted.prompt["2"].inputs.image_5_1, ["1", 0], "preserves COMFY_AUTOGROW_V3 connected slot image_5_1");
assert.equal(v3Converted.prompt["3"].inputs.filename_prefix, "QwenOut");
assert.equal(v3Converted.prompt["3"].inputs.format, "png", "serializes required V3 dynamic combo format");
assert.equal(v3Converted.prompt["3"].inputs["format.bit_depth"], "16-bit");
assert.equal(v3Converted.prompt["3"].inputs["format.input_color_space"], "sRGB");

// Switching DynamicCombo format via edits switches to jpeg sub-inputs cleanly
const v3Switched = convertToApiPrompt(v3Workflow, v3ObjectInfo, { "3.format": "jpeg" });
assert.equal(v3Switched.prompt["3"].inputs.format, "jpeg");
assert.equal(v3Switched.prompt["3"].inputs["format.quality"], 95);
assert.equal(v3Switched.prompt["3"].inputs["format.bit_depth"], undefined);

// Missing widgets_values still falls back to default V3 format
const v3EmptyWidgets = convertToApiPrompt(
  { ...v3Workflow, nodes: v3Workflow.nodes.map((n) => (n.id === 3 ? { ...n, widgets_values: ["Fallback"] } : n)) },
  v3ObjectInfo,
  {}
);
assert.equal(v3EmptyWidgets.prompt["3"].inputs.format, "png");
assert.equal(v3EmptyWidgets.prompt["3"].inputs["format.bit_depth"], "8-bit");

// Expanded output extraction (webp, avif, ui.images, deduplication, skip mp4)
const multiSaveHistory = {
  outputs: {
    "10": {
      webp: [{ filename: "anim.webp", subfolder: "", type: "output" }],
      ui: { images: [{ filename: "custom.avif", subfolder: "sub", type: "output" }, { filename: "anim.webp", subfolder: "", type: "output" }] },
      gifs: [{ filename: "clip.mp4", subfolder: "", type: "output" }, { filename: "loop.gif", subfolder: "", type: "output" }]
    }
  }
};
const extractedMulti = extractComfyOutputImages(multiSaveHistory);
assert.deepEqual(
  extractedMulti.map((i) => i.filename),
  ["loop.gif", "anim.webp", "custom.avif"],
  "extracts images across gifs/webp/ui.images, skips mp4, deduplicates"
);

// 10. Core expanded node classification (prompts, input images, aspect ratio, resolution expanded; loaders/samplers/save collapsed)
assert.equal(
  isComfyCoreExpandedNode({ type: "LoadImage", widgets: [{ name: "image", widgetType: "COMBO", isImageInput: true }] }),
  true,
  "LoadImage expanded by default"
);
assert.equal(
  isComfyCoreExpandedNode({ type: "CLIPTextEncode", widgets: [{ name: "text", widgetType: "STRING", config: { multiline: true } }] }),
  true,
  "Prompt node expanded by default"
);
assert.equal(
  isComfyCoreExpandedNode({ type: "EmptyLatentImage", widgets: [{ name: "width", widgetType: "INT" }, { name: "height", widgetType: "INT" }] }),
  true,
  "Resolution/dimensions node expanded by default"
);
assert.equal(
  isComfyCoreExpandedNode({ type: "AspectRatioSelector", widgets: [{ name: "aspect_ratio", widgetType: "COMBO" }] }),
  true,
  "Aspect ratio node expanded by default"
);
assert.equal(
  isComfyCoreExpandedNode({ type: "CLIPLoaderGGUF", widgets: [{ name: "clip_name", widgetType: "COMBO" }] }),
  false,
  "CLIPLoaderGGUF collapsed by default"
);
assert.equal(
  isComfyCoreExpandedNode({ type: "VAELoader", widgets: [{ name: "vae_name", widgetType: "COMBO" }] }),
  false,
  "VAELoader collapsed by default"
);
assert.equal(
  isComfyCoreExpandedNode({ type: "KSampler", widgets: [{ name: "steps", widgetType: "INT" }, { name: "cfg", widgetType: "FLOAT" }] }),
  false,
  "KSampler collapsed by default"
);
assert.equal(
  isComfyCoreExpandedNode({ type: "SaveImageAdvanced", widgets: [{ name: "filename_prefix", widgetType: "STRING" }, { name: "format", widgetType: "COMBO" }] }),
  false,
  "SaveImageAdvanced collapsed by default"
);

// 10b. Comfyroll CR Text / CR-文本 / standalone string prompt nodes & graph-linked prompt sources
const crObjectInfo = {
  ...mockObjectInfo,
  "CR Text": {
    input: {
      required: {
        text: ["STRING", { default: "", multiline: true }]
      }
    }
  },
  "CR String": {
    input: {
      required: {
        string: ["STRING", { default: "", multiline: false }]
      }
    }
  },
  "CR Text Replace": {
    input: {
      required: {
        text: ["STRING", { default: "", multiline: true, forceInput: true }],
        find: ["STRING", { default: "", multiline: false }],
        replace: ["STRING", { default: "", multiline: false }]
      }
    }
  },
  PrimitiveStringMultiline: {
    input: {
      required: {
        value: ["STRING", { default: "", multiline: true }]
      }
    }
  },
  CustomMysteryBox: {
    input: {
      required: {
        val: ["STRING", { default: "" }]
      }
    }
  }
};

const crLiteGraphWorkflow = {
  nodes: [
    {
      id: 21,
      type: "CR Text",
      title: "CR-文本",
      widgets_values: ["editorial studio portrait"],
      outputs: [{ name: "text", type: "STRING", links: [201] }]
    },
    {
      id: 22,
      type: "CR String",
      title: "CR-字符输入",
      widgets_values: ["bad anatomy"],
      outputs: [{ name: "STRING", type: "STRING", links: [202] }]
    },
    {
      id: 23,
      type: "CLIPTextEncode",
      title: "Positive CLIP",
      inputs: [{ name: "text", type: "STRING", link: 201 }],
      widgets_values: ["ignored"]
    },
    {
      id: 24,
      type: "CLIPTextEncode",
      title: "Negative CLIP",
      inputs: [{ name: "text", type: "STRING", link: 202 }],
      widgets_values: ["ignored"]
    },
    {
      id: 25,
      type: "CR Text Replace",
      inputs: [{ name: "text", type: "STRING", link: 201 }],
      widgets_values: ["studio", "outdoor"]
    },
    {
      id: 26,
      type: "PrimitiveStringMultiline",
      title: "多行字符串",
      widgets_values: ["cinematic lighting"],
      outputs: [{ name: "STRING", type: "STRING", links: [203] }]
    },
    {
      id: 27,
      type: "CustomMysteryBox",
      title: "自定义输入",
      widgets_values: ["secret prompt"],
      outputs: [{ name: "STRING", type: "STRING", links: [204] }]
    },
    {
      id: 28,
      type: "CLIPTextEncode",
      inputs: [{ name: "text", type: "STRING", link: 204 }],
      widgets_values: [""]
    },
    {
      id: 29,
      type: "CLIPTextEncode",
      inputs: [{ name: "text", type: "STRING", link: 203 }],
      widgets_values: [""]
    }
  ],
  links: [
    [201, 21, 0, 23, 0, "STRING"],
    [202, 22, 0, 24, 0, "STRING"],
    [203, 26, 0, 29, 0, "STRING"],
    [204, 27, 0, 28, 0, "STRING"]
  ]
};

const crParsed = parseWorkflowWidgets(crLiteGraphWorkflow, crObjectInfo);
const crTextNode = crParsed.find((n) => n.nodeId === "21");
const crStringNode = crParsed.find((n) => n.nodeId === "22");
const crReplaceNode = crParsed.find((n) => n.nodeId === "25");
const primMultilineNode = crParsed.find((n) => n.nodeId === "26");
const customBoxNode = crParsed.find((n) => n.nodeId === "27");

assert.ok(crTextNode, "CR Text node parsed");
assert.equal(crTextNode.isPromptSource, true, "CR Text marked as prompt source from graph");
assert.equal(classifyComfyNodePriority(crTextNode), 10, "CR Text classified as key prompt node");
assert.equal(isComfyCoreExpandedNode(crTextNode), true, "CR Text expanded by default");
assert.equal(isComfyPromptWidget(crTextNode, crTextNode.widgets[0]), true, "CR Text widget treated as prompt textarea");

assert.ok(crStringNode, "CR String node parsed");
assert.equal(classifyComfyNodePriority(crStringNode), 10, "CR String classified as key prompt node");
assert.equal(isComfyCoreExpandedNode(crStringNode), true, "CR String expanded by default");
assert.equal(isComfyPromptWidget(crStringNode, crStringNode.widgets[0]), true, "CR String widget treated as prompt textarea");

assert.ok(crReplaceNode, "CR Text Replace node parsed");
assert.equal(crReplaceNode.widgets.find((w) => w.name === "find")?.value, "studio", "forceInput: true does not shift widgets_values cursor");
assert.equal(crReplaceNode.widgets.find((w) => w.name === "replace")?.value, "outdoor");
assert.equal(isComfyPromptWidget(crReplaceNode, crReplaceNode.widgets.find((w) => w.name === "find")), false, "find/replace are not treated as prompt textareas");

assert.ok(primMultilineNode, "backend-registered PrimitiveStringMultiline is exposed for editing");
assert.equal(classifyComfyNodePriority(primMultilineNode), 10, "PrimitiveStringMultiline classified as key prompt node");
assert.equal(isComfyCoreExpandedNode(primMultilineNode), true, "PrimitiveStringMultiline expanded by default");

assert.ok(customBoxNode, "custom graph-linked string node parsed");
assert.equal(customBoxNode.isPromptSource, true, "custom node wired to CLIPTextEncode marked as prompt source");
assert.equal(classifyComfyNodePriority(customBoxNode), 10, "graph-linked custom string node prioritized as prompt");
assert.equal(isComfyCoreExpandedNode(customBoxNode), true, "graph-linked custom string node expanded by default");

const crConverted = convertToApiPrompt(crLiteGraphWorkflow, crObjectInfo, {
  "21.text": "updated editorial portrait",
  "22.string": "low quality",
  "26.value": "soft rim light"
});
assert.equal(crConverted.prompt["21"].inputs.text, "updated editorial portrait", "CR Text edited value applied in API prompt");
assert.equal(crConverted.prompt["22"].inputs.string, "low quality", "CR String edited value applied in API prompt");
assert.deepEqual(crConverted.prompt["23"].inputs.text, ["21", 0], "CLIPTextEncode keeps link to CR Text");
assert.equal(crConverted.prompt["25"].inputs.find, "studio", "forceInput: true preserves find value in API prompt");
assert.equal(crConverted.prompt["25"].inputs.replace, "outdoor", "forceInput: true preserves replace value in API prompt");
assert.equal(crConverted.prompt["29"].inputs.text, "soft rim light", "PrimitiveStringMultiline edit inlined cleanly into CLIPTextEncode");

// Offline unknown CR-Text node (no objectInfo) still recognized as prompt node
const offlineCrNodes = parseWorkflowWidgets(
  { nodes: [{ id: 31, type: "CR Text", title: "CR-文本", widgets_values: ["hello"] }], links: [] },
  null
);
assert.equal(classifyComfyNodePriority(offlineCrNodes[0]), 10, "offline CR Text prioritized as prompt");
assert.equal(isComfyCoreExpandedNode(offlineCrNodes[0]), true, "offline CR Text expanded by default");
assert.equal(isComfyPromptNode(offlineCrNodes[0]), true);

// API Prompt format with CR Text & PrimitiveStringMultiline
const crApiWorkflow = {
  "1": { class_type: "CR Text", inputs: { text: "api cr prompt" }, _meta: { title: "CR-文本" } },
  "2": { class_type: "PrimitiveStringMultiline", inputs: { value: "api prim prompt" } },
  "3": { class_type: "CLIPTextEncode", inputs: { text: ["1", 0], clip: ["4", 0] } },
  "5": { class_type: "CLIPTextEncode", inputs: { text: ["2", 0], clip: ["4", 0] } }
};
const crApiParsed = parseWorkflowWidgets(crApiWorkflow, crObjectInfo);
assert.equal(classifyComfyNodePriority(crApiParsed.find((n) => n.nodeId === "1")), 10);
assert.equal(classifyComfyNodePriority(crApiParsed.find((n) => n.nodeId === "2")), 10);
const crApiConverted = convertToApiPrompt(crApiWorkflow, crObjectInfo, {
  "1.text": "edited api cr prompt",
  "2.value": "edited api prim prompt"
});
assert.equal(crApiConverted.prompt["1"].inputs.text, "edited api cr prompt");
assert.equal(crApiConverted.prompt["2"].inputs.value, "edited api prim prompt");

// PSCT V2 (.psapi) workflow preserves PrimitiveStringMultiline instead of stripping it
const psctV2WithPrim = {
  kind: "ps-comfy-tiheaven/workflow",
  schema: 2,
  meta: {
    schema: 2,
    key: "fedcba9876543210fedcba9876543210",
    workflow: { displayName: "PSCT Prim Test" },
    params: [{ nodeId: "1", order: 0, title: "多行字符串", items: [{ key: "value", type: "STRING", value: "psct prim prompt" }] }]
  },
  prompt: {
    "1": { class_type: "PrimitiveStringMultiline", inputs: { value: "psct prim prompt" } },
    "2": { class_type: "CLIPTextEncode", inputs: { text: ["1", 0], clip: ["3", 0] } }
  }
};
const psctV2Converted = convertToApiPrompt(psctV2WithPrim, crObjectInfo, { "1.value": "updated psct prim" });
assert.ok(psctV2Converted.prompt["1"], "PSCT V2 must retain PrimitiveStringMultiline node");
assert.equal(psctV2Converted.prompt["1"].inputs.value, "updated psct prim");
assert.deepEqual(psctV2Converted.prompt["2"].inputs.text, ["1", 0]);

// 11. /api/view fallback & cache: "no-store"
const origFetchFallback = globalThis.fetch;
try {
  const seenCaches = [];
  const seenViewUrls = [];
  globalThis.fetch = async (url, init = {}) => {
    seenCaches.push(init.cache);
    const u = String(url);
    if (u.includes("/history/api-view-test")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          "api-view-test": {
            status: { completed: true },
            outputs: { "3": { images: [{ filename: "qwen.avif", subfolder: "", type: "output" }] } }
          }
        })
      };
    }
    if (u.includes("/view?")) {
      seenViewUrls.push(u);
      if (u.includes("/api/view?")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => "" },
          arrayBuffer: async () => new Uint8Array([0x00, 0x00, 0x00, 0x1c]).buffer
        };
      }
      return { ok: false, status: 404 };
    }
    return { ok: false, status: 404 };
  };
  const fallbackPoll = await pollComfyUiTask([{ url: "http://127.0.0.1:8188", taskId: "api-view-test", pollIntervalMs: 500 }]);
  assert.equal(fallbackPoll.ok, true, "falls back from /view to /api/view");
  assert.equal(fallbackPoll.outputs[0].mimeType, "image/avif", "detects avif mime type");
  assert.ok(seenViewUrls.some((u) => u.includes("/api/view?")), "called /api/view fallback");
  assert.ok(seenCaches.every((c) => c === "no-store"), "all ComfyUI requests set cache: no-store");
} finally {
  globalThis.fetch = origFetchFallback;
}

// 12. Hash-named uploads prevent multi-slot collision, custom image_upload injection, and stale cache retry
const origFetchUpload = globalThis.fetch;
try {
  clearComfyObjectInfoCache();
  const uploadedFiles = [];
  let promptAttempts = 0;
  let lastPromptBody = null;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith("/object_info")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ...mockObjectInfo,
          CustomImageLoader: {
            input: {
              required: {
                src_image: [["default.png"], { image_upload: true }]
              }
            }
          }
        })
      };
    }
    if (u.endsWith("/upload/image")) {
      const text = Buffer.from(init.body).toString("latin1");
      const m = text.match(/filename="([^"]+)"/);
      const fname = m ? m[1] : "unknown.png";
      uploadedFiles.push(fname);
      return { ok: true, status: 200, text: async () => JSON.stringify({ name: fname, subfolder: "" }) };
    }
    if (u.endsWith("/prompt")) {
      promptAttempts += 1;
      lastPromptBody = JSON.parse(init.body);
      // Simulate server restart losing cached file on the 2nd task's first attempt!
      if (promptAttempts === 2) {
        return {
          ok: false,
          status: 400,
          text: async () => JSON.stringify({ error: { message: "Invalid image file" } })
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ prompt_id: `upload-test-${promptAttempts}` }) };
    }
    return { ok: false, status: 404 };
  };

  const multiSlotWf = {
    nodes: [
      { id: 1, type: "LoadImage", widgets_values: ["orig1.png"] },
      { id: 2, type: "CustomImageLoader", widgets_values: ["orig2.png"] },
      { id: 3, type: "SaveImage", inputs: [{ name: "images", type: "IMAGE", link: 1 }], widgets_values: ["Out"] }
    ],
    links: [[1, 1, 0, 3, 0, "IMAGE"]]
  };

  const imgA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]).toString("base64");
  const imgB = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 8, 7, 6]).toString("base64");

  const run1 = await submitComfyUiTask([{
    url: "http://127.0.0.1:8188",
    workflow: multiSlotWf,
    boundImages: {
      "1.image": { base64: imgA, mimeType: "image/png", filename: "same_name.png" }
    },
    fallbackImage: { base64: imgB, mimeType: "image/png", filename: "same_name.png" }
  }]);
  assert.equal(run1.ok, true);
  assert.equal(uploadedFiles.length, 2);
  assert.notEqual(uploadedFiles[0], uploadedFiles[1], "different images get distinct content-hash filenames even with identical source name");
  assert.equal(lastPromptBody.prompt["1"].inputs.image, uploadedFiles[0], "bound image injected into LoadImage #1");
  assert.equal(lastPromptBody.prompt["2"].inputs.src_image, uploadedFiles[1], "fallback image injected into custom image_upload node #2");

  // Run 2 reuses cache -> server rejects (attempt 2) -> clears cache, re-uploads, retries (attempt 3) and succeeds!
  const run2 = await submitComfyUiTask([{
    url: "http://127.0.0.1:8188",
    workflow: multiSlotWf,
    boundImages: {
      "1.image": { base64: imgA, mimeType: "image/png", filename: "same_name.png" }
    }
  }]);
  assert.equal(run2.ok, true, "automatically clears stale upload cache and retries /prompt on failure");
  assert.equal(promptAttempts, 3);
  assert.equal(uploadedFiles.length, 3, "re-uploaded image after cache-invalidation retry");
} finally {
  globalThis.fetch = origFetchUpload;
  clearComfyObjectInfoCache();
}

console.log("ComfyUI bridge V2 (PSCT V2, subgraphs, V3 DynamicCombo, Autogrow, multi-save, core-collapse, hash uploads, cache retry) tests passed.");
