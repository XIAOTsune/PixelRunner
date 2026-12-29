export const DEFAULT_COMFYUI_URL = "http://127.0.0.1:8188";

export const SEED_CONTROL_VALUES = Object.freeze([
  "fixed",
  "randomize",
  "increment",
  "decrement"
]);

export const SELECTION_EXPANSION_PRESETS = Object.freeze([
  { id: "none", labelZh: "无", labelEn: "None", padding: 0, ignoreSelection: false },
  { id: "small", labelZh: "小", labelEn: "Small", padding: 64, ignoreSelection: false },
  { id: "medium", labelZh: "中", labelEn: "Med", padding: 128, ignoreSelection: false },
  { id: "large", labelZh: "大", labelEn: "Large", padding: 256, ignoreSelection: false },
  { id: "full", labelZh: "全图", labelEn: "Full", padding: 0, ignoreSelection: true }
]);

export const PSCT_V2_KIND = "ps-comfy-tiheaven/workflow";

export const COMFY_PARAM_ZH_MAP = Object.freeze({
  prompt: "提示词",
  text: "文本",
  string: "文本",
  str: "文本",
  multiline_text: "多行文本",
  prompt_text: "提示词",
  input_text: "输入文本",
  text_positive: "正向提示词",
  text_negative: "反向提示词",
  positive: "正向提示词",
  negative: "反向提示词",
  caption: "描述文本",
  seed: "随机种子",
  noise_seed: "噪波种子",
  control_after_generate: "运行后控制",
  steps: "步数",
  cfg: "引导系数 (CFG)",
  guidance: "引导强度",
  denoise: "重绘幅度",
  sampler_name: "采样器",
  scheduler: "调度器",
  width: "宽度",
  height: "高度",
  batch_size: "批次大小",
  ckpt_name: "主模型",
  unet_name: "UNet 模型",
  vae_name: "VAE 模型",
  clip_name: "CLIP 模型",
  clip_name1: "CLIP 模型 1",
  clip_name2: "CLIP 模型 2",
  lora_name: "LoRA 模型",
  strength_model: "模型强度",
  strength_clip: "CLIP 强度",
  strength: "强度",
  weight: "权重",
  control_net_name: "ControlNet",
  start_percent: "起始时机",
  end_percent: "结束时机",
  image: "输入图像",
  mask: "蒙版",
  channel: "通道",
  upscale_method: "放大算法",
  scale_by: "缩放倍率",
  crop: "裁剪方式",
  filename_prefix: "文件名前缀",
  format: "保存格式",
  output_format: "输出格式",
  bit_depth: "位深度",
  input_color_space: "色彩空间",
  quality: "质量",
  lossless: "无损压缩",
  compression: "压缩级别",
  model_name: "模型名称",
  shift: "偏移 (Shift)",
  feather: "羽化",
  grow_mask_by: "蒙版扩展",
  expand: "扩展像素",
  blur_radius: "模糊半径",
  radius: "半径",
  sigma: "平滑系数",
  threshold: "阈值",
  opacity: "不透明度",
  blend_factor: "混合系数",
  blend_mode: "混合模式",
  mode: "模式",
  min_long_side: "最小长边",
  max_long_side: "最大长边",
  reference: "参考图像",
  reference_image: "参考图像",
  aspect_ratio: "画幅比例",
  ratio: "画幅比例",
  resolution: "分辨率",
  size: "尺寸",
  megapixels: "像素数 (MP)",
  start_at_step: "起始步数",
  end_at_step: "结束步数",
  add_noise: "添加噪波",
  return_with_leftover_noise: "保留剩余噪波",
  stop_at_clip_layer: "CLIP 跳过层",
  eta: "采样 Eta",
  s_churn: "Churn",
  s_tmin: "Tmin",
  s_tmax: "Tmax",
  s_noise: "Noise"
});

const SEED_CONTROL_SET = new Set(SEED_CONTROL_VALUES);
const MAX_SAFE_SEED = 0xffffffffffff; // 2^48 - 1, safe in JS & ComfyUI INT64

const FRONTEND_ONLY_NODE_TYPES = new Set([
  "PrimitiveNode",
  "PrimitiveString",
  "PrimitiveStringMultiline",
  "PrimitiveInt",
  "PrimitiveFloat",
  "PrimitiveBool",
  "PrimitiveBoolean",
  "Reroute",
  "Note",
  "MarkdownNote"
]);

const LOAD_IMAGE_NODE_TYPES = new Set([
  "LoadImage",
  "LoadImageMask",
  "PS Bridge Load Image",
  "PS Bridge Load Image Mask"
]);

const MASK_IMAGE_NODE_TYPES = new Set([
  "LoadImageMask",
  "PS Bridge Load Image Mask"
]);

const AT37_PREFIX = /^@37\s*/i;
const LEADING_ORDER_RE = /^(\d+)[._\-\s]*/;

export function normalizeComfyServerUrl(rawUrl) {
  let value = String(rawUrl || "").trim();
  if (!value) return DEFAULT_COMFYUI_URL;
  if (!/^https?:\/\//i.test(value)) {
    value = `http://${value}`;
  }
  return value.replace(/\/+$/, "");
}

export function toComfyWebSocketUrl(baseUrl, clientId) {
  const normalized = normalizeComfyServerUrl(baseUrl);
  const wsBase = normalized.replace(/^http/i, (scheme) => (scheme.toLowerCase() === "https" ? "wss" : "ws"));
  const cid = encodeURIComponent(String(clientId || ""));
  return `${wsBase}/ws?clientId=${cid}`;
}

export function normalizeWorkflowPath(value) {
  let path = String(value || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^workflows\//i, "")
    .replace(/^\/+/, "");
  if (path && !/\.(?:json|psapi)$/i.test(path)) {
    path += ".json";
  }
  return path;
}

export function normalizeComfyServerProfile(profile, index = 0) {
  if (typeof profile === "string") {
    const url = normalizeComfyServerUrl(profile);
    return {
      id: `srv_${index}_${url.replace(/[^a-z0-9]/gi, "").slice(-10)}`,
      url,
      label: "",
      apiKey: ""
    };
  }
  const source = profile && typeof profile === "object" ? profile : {};
  const url = normalizeComfyServerUrl(source.url || DEFAULT_COMFYUI_URL);
  const label = String(source.label || source.name || "").trim().slice(0, 48);
  const apiKey = String(source.apiKey || "").trim();
  const id = String(source.id || "").trim() || `srv_${index}_${url.replace(/[^a-z0-9]/gi, "").slice(-10)}`;
  return { id, url, label, apiKey };
}

export function normalizeComfyServerList(servers, fallbackUrl = DEFAULT_COMFYUI_URL) {
  const seen = new Set();
  const list = [];
  const raw = Array.isArray(servers) ? servers : [];
  raw.forEach((item, idx) => {
    const normalized = normalizeComfyServerProfile(item, idx);
    const key = normalized.url.toLowerCase();
    if (!normalized.url || seen.has(key)) return;
    seen.add(key);
    list.push(normalized);
  });
  if (list.length === 0) {
    list.push(normalizeComfyServerProfile(fallbackUrl || DEFAULT_COMFYUI_URL, 0));
  }
  return list.slice(0, 12);
}

export function getSelectionExpansionPreset(presetId) {
  const key = String(presetId || "none").trim().toLowerCase();
  return SELECTION_EXPANSION_PRESETS.find((item) => item.id === key) || SELECTION_EXPANSION_PRESETS[0];
}

export function localizeComfyParamName(paramName, extraTranslations = null) {
  const raw = String(paramName || "").trim();
  if (!raw) return "";
  if (/[\u4e00-\u9fff]/.test(raw)) return raw;
  if (extraTranslations && typeof extraTranslations === "object") {
    const dynamicHit = extraTranslations[raw] || extraTranslations[raw.toLowerCase()];
    if (typeof dynamicHit === "string" && dynamicHit.trim()) {
      return dynamicHit.trim();
    }
  }
  const lower = raw.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(COMFY_PARAM_ZH_MAP, lower)) {
    return COMFY_PARAM_ZH_MAP[lower];
  }
  return raw;
}

export function isPsctV2Workflow(workflow) {
  return Boolean(
    workflow &&
    typeof workflow === "object" &&
    workflow.kind === PSCT_V2_KIND &&
    workflow.prompt &&
    typeof workflow.prompt === "object"
  );
}

export function isPrimitiveNodeType(type) {
  return /^Primitive(?:String|StringMultiline|Int|Float|Bool|Boolean|Node)$/i.test(String(type || "").trim());
}

export function isFrontendOnlyNodeType(type) {
  const text = String(type || "").trim();
  return FRONTEND_ONLY_NODE_TYPES.has(text) || isPrimitiveNodeType(text);
}

export function isLoadImageNodeType(type) {
  return LOAD_IMAGE_NODE_TYPES.has(String(type || "").trim());
}

export function isMaskImageNodeType(type) {
  return MASK_IMAGE_NODE_TYPES.has(String(type || "").trim());
}

export function isMultiSelectConfig(config) {
  if (!config || typeof config !== "object") return false;
  const flags = [
    "multi_select",
    "multiselect",
    "multiSelect",
    "multiple",
    "allow_multiple",
    "allowMultiple",
    "is_multi_select",
    "isMultiSelect"
  ];
  for (const key of flags) {
    if (config[key] === true) return true;
  }
  const mode = config.selection_mode ?? config.selectionMode ?? config.mode;
  if (typeof mode === "string" && /multi|multiple/i.test(mode)) return true;
  return Array.isArray(config.default);
}

export function isSeedLikeInt(inputName, inputDef) {
  if (!Array.isArray(inputDef) || inputDef.length === 0) return false;
  const type = inputDef[0];
  if (typeof type !== "string" || type.toUpperCase() !== "INT") return false;
  const config = inputDef[1] && typeof inputDef[1] === "object" ? inputDef[1] : {};
  const nameLower = String(inputName || "").toLowerCase();
  return (
    nameLower === "seed" ||
    nameLower === "noise_seed" ||
    nameLower.endsWith("_seed") ||
    config.control_after_generate === true ||
    (Number.isFinite(Number(config.max)) && Number(config.max) > 281474976710656)
  );
}

export function classifyComfyInput(inputDef) {
  if (!Array.isArray(inputDef) || inputDef.length === 0) {
    return { widgetType: "CONNECTED", config: {} };
  }

  const firstElement = inputDef[0];
  const rawConfig = inputDef.length > 1 && inputDef[1] && typeof inputDef[1] === "object" ? inputDef[1] : {};

  if (rawConfig.forceInput === true) {
    return {
      widgetType: "CONNECTED",
      config: rawConfig,
      typeName: typeof firstElement === "string" ? firstElement.toUpperCase() : "CONNECTED"
    };
  }

  // Combo/dropdown: [["option1", "option2", ...], { ... }]
  if (Array.isArray(firstElement)) {
    const comboConfig = { ...rawConfig, options: firstElement };
    comboConfig.multiple = isMultiSelectConfig(comboConfig);
    return {
      widgetType: "COMBO",
      config: comboConfig,
      isImageUpload: Boolean(rawConfig.image_upload)
    };
  }

  if (typeof firstElement === "string") {
    const typeStr = firstElement.toUpperCase();
    switch (typeStr) {
      case "INT":
        return {
          widgetType: "INT",
          config: {
            default: rawConfig.default ?? 0,
            min: rawConfig.min ?? 0,
            max: rawConfig.max ?? 99999999,
            step: rawConfig.step ?? 1,
            tooltip: rawConfig.tooltip || ""
          }
        };
      case "FLOAT":
        return {
          widgetType: "FLOAT",
          config: {
            default: rawConfig.default ?? 0.0,
            min: rawConfig.min ?? 0.0,
            max: rawConfig.max ?? 100.0,
            step: rawConfig.step ?? 0.01,
            round: rawConfig.round ?? 0.001,
            tooltip: rawConfig.tooltip || ""
          }
        };
      case "STRING": {
        const stringConfig = {
          default: rawConfig.default ?? "",
          multiline: Boolean(rawConfig.multiline),
          placeholder: rawConfig.placeholder ?? "",
          tooltip: rawConfig.tooltip || "",
          options: Array.isArray(rawConfig.options)
            ? rawConfig.options
            : Array.isArray(rawConfig.values)
              ? rawConfig.values
              : undefined,
          labels: Array.isArray(rawConfig.labels) ? rawConfig.labels : undefined
        };
        stringConfig.multiple = isMultiSelectConfig(rawConfig);
        return { widgetType: "STRING", config: stringConfig };
      }
      case "COMBO": {
        const comboOptions = Array.isArray(rawConfig.options)
          ? rawConfig.options
          : Array.isArray(rawConfig.values)
            ? rawConfig.values
            : [];
        const comboConfig = { ...rawConfig, options: comboOptions };
        comboConfig.multiple = isMultiSelectConfig(rawConfig);
        return {
          widgetType: "COMBO",
          config: comboConfig,
          isImageUpload: Boolean(rawConfig.image_upload)
        };
      }
      case "COMFY_DYNAMICCOMBO_V3": {
        const dynamicOptions = parseDynamicComboOptions(rawConfig);
        const optionKeys = dynamicOptions.map((opt) => opt.key);
        const defaultKey =
          rawConfig.default != null && optionKeys.includes(String(rawConfig.default))
            ? String(rawConfig.default)
            : optionKeys[0] ?? "";
        return {
          widgetType: "DYNAMIC_COMBO",
          config: {
            ...rawConfig,
            options: optionKeys,
            default: defaultKey,
            dynamicOptions
          },
          isImageUpload: false
        };
      }
      case "BOOLEAN":
        return {
          widgetType: "BOOL",
          config: {
            default: Boolean(rawConfig.default ?? false),
            tooltip: rawConfig.tooltip || ""
          }
        };
      default:
        return { widgetType: "CONNECTED", config: {}, typeName: typeStr };
    }
  }

  return { widgetType: "CONNECTED", config: {} };
}

function normalizeInputSectionDefs(inputSection) {
  const all = {};
  if (!inputSection || typeof inputSection !== "object") return all;
  if (
    (inputSection.required && typeof inputSection.required === "object") ||
    (inputSection.optional && typeof inputSection.optional === "object")
  ) {
    if (inputSection.required && typeof inputSection.required === "object") {
      Object.assign(all, inputSection.required);
    }
    if (inputSection.optional && typeof inputSection.optional === "object") {
      Object.assign(all, inputSection.optional);
    }
    return all;
  }
  for (const [k, v] of Object.entries(inputSection)) {
    if (Array.isArray(v)) all[k] = v;
  }
  return all;
}

function parseDynamicComboOptions(rawConfig) {
  const rawOptions = Array.isArray(rawConfig && rawConfig.options) ? rawConfig.options : [];
  const normalized = [];
  for (const opt of rawOptions) {
    if (typeof opt === "string" || typeof opt === "number") {
      normalized.push({ key: String(opt), inputs: {} });
    } else if (opt && typeof opt === "object") {
      const key = String(opt.key ?? opt.value ?? opt.name ?? "");
      if (!key) continue;
      normalized.push({
        key,
        inputs: normalizeInputSectionDefs(opt.inputs)
      });
    }
  }
  return normalized;
}

function getAllNodeInputDefs(nodeInfo) {
  return normalizeInputSectionDefs(nodeInfo && nodeInfo.input);
}

function isObjectWidgetValues(widgetsValues) {
  return Boolean(widgetsValues && typeof widgetsValues === "object" && !Array.isArray(widgetsValues));
}

function buildDisplayMeta(rawTitle, classType, nodeId) {
  const titleStr = String(rawTitle || "").trim();
  const hasAt37Tag = AT37_PREFIX.test(titleStr);
  const cleanTitle = hasAt37Tag
    ? titleStr.replace(AT37_PREFIX, "").trim()
    : titleStr || String(classType || `Node ${nodeId}`);
  const orderMatch = cleanTitle.match(LEADING_ORDER_RE);
  const sortOrder = orderMatch ? parseInt(orderMatch[1], 10) : 9999;
  return { displayTitle: cleanTitle || String(classType || `Node ${nodeId}`), hasAt37Tag, sortOrder };
}

export function isLikelyImageWidget(nodeType, widgetName, config) {
  if (config && config.image_upload) return true;
  if (isLoadImageNodeType(nodeType) && String(widgetName || "").toLowerCase() === "image") return true;
  return false;
}

/**
 * Expand ComfyUI LiteGraph Subgraphs (`definitions.subgraphs`) into a flat LiteGraph workflow
 * with composite node IDs (`outerId:innerId`), preserving boundary links and PSCT exposed props.
 */
export function expandSubgraphsInWorkflow(workflow, depth = 0) {
  if (!workflow || typeof workflow !== "object" || !Array.isArray(workflow.nodes) || depth > 4) {
    return workflow;
  }
  const subgraphs = workflow.definitions && Array.isArray(workflow.definitions.subgraphs)
    ? workflow.definitions.subgraphs
    : [];
  if (subgraphs.length === 0) return workflow;

  const subgraphById = new Map();
  for (const sg of subgraphs) {
    if (sg && sg.id) subgraphById.set(String(sg.id), sg);
  }
  const hasSubgraphInstance = workflow.nodes.some((n) => n && subgraphById.has(String(n.type || "")));
  if (!hasSubgraphInstance) return workflow;

  const flatNodes = [];
  const flatLinks = [];
  let nextLinkId = 1;
  const origLinks = Array.isArray(workflow.links) ? workflow.links : [];
  for (const link of origLinks) {
    if (Array.isArray(link) && Number.isFinite(Number(link[0]))) {
      nextLinkId = Math.max(nextLinkId, Number(link[0]) + 1);
    }
  }

  // Map outer links by ID
  const outerLinkById = new Map();
  for (const link of origLinks) {
    if (Array.isArray(link) && link.length >= 5) {
      outerLinkById.set(link[0], {
        id: link[0],
        originId: String(link[1]),
        originSlot: link[2],
        targetId: String(link[3]),
        targetSlot: link[4],
        type: link[5]
      });
    }
  }

  // Track output remapping for expanded subgraph nodes:
  // `${outerId}:${outerOutputSlot}` -> { originId, originSlot, type }
  const subgraphOutputRemap = new Map();
  // Track pending incoming links into subgraph inputs:
  // outerLinkId -> Array<{ targetId, targetSlot, targetInputName }>
  const subgraphInputRemap = new Map();

  for (const node of workflow.nodes) {
    if (!node || typeof node !== "object") continue;
    const sg = subgraphById.get(String(node.type || ""));
    if (!sg) {
      flatNodes.push({
        ...node,
        id: String(node.id),
        inputs: Array.isArray(node.inputs) ? node.inputs.map((inp) => ({ ...inp })) : node.inputs,
        outputs: Array.isArray(node.outputs) ? node.outputs.map((out) => ({ ...out })) : node.outputs
      });
      continue;
    }

    // Muted subgraph instance: drop all inner nodes
    if (node.mode === 2) continue;

    const outerId = String(node.id);
    const outerTitle = String(node.title || sg.name || `Subgraph ${outerId}`).trim();
    const outerPsct = node.properties && node.properties.psct && typeof node.properties.psct === "object"
      ? node.properties.psct
      : null;

    // Build inner link lookup (supports both array format [id, oId, oSlot, tId, tSlot, type] and object format { id, origin_id, ... })
    const innerLinks = Array.isArray(sg.links) ? sg.links : [];
    const innerLinkById = new Map();
    for (const rawLink of innerLinks) {
      if (Array.isArray(rawLink) && rawLink.length >= 5) {
        innerLinkById.set(rawLink[0], {
          id: rawLink[0],
          originId: rawLink[1],
          originSlot: rawLink[2],
          targetId: rawLink[3],
          targetSlot: rawLink[4],
          type: rawLink[5]
        });
      } else if (rawLink && typeof rawLink === "object" && rawLink.id != null) {
        innerLinkById.set(rawLink.id, {
          id: rawLink.id,
          originId: rawLink.origin_id,
          originSlot: rawLink.origin_slot,
          targetId: rawLink.target_id,
          targetSlot: rawLink.target_slot,
          type: rawLink.type
        });
      }
    }

    const inputNodeId = sg.inputNode && sg.inputNode.id != null ? sg.inputNode.id : -10;
    const outputNodeId = sg.outputNode && sg.outputNode.id != null ? sg.outputNode.id : -20;

    // Map inner nodes with composite IDs
    const innerNodes = Array.isArray(sg.nodes) ? sg.nodes : [];
    const innerLinkIdMap = new Map(); // old inner link id -> new flat link id

    for (const inner of innerNodes) {
      if (!inner || typeof inner !== "object") continue;
      const compId = `${outerId}:${inner.id}`;
      const clonedInputs = Array.isArray(inner.inputs) ? inner.inputs.map((inp) => ({ ...inp })) : [];

      // Merge outer subgraph psct overrides if outer exposed inner params via proxyWidgets
      const innerProps = inner.properties && typeof inner.properties === "object" ? { ...inner.properties } : {};
      if (outerPsct && outerPsct.exposed && !innerProps.psct) {
        const proxyWidgets = Array.isArray(node.properties && node.properties.proxyWidgets)
          ? node.properties.proxyWidgets
          : [];
        const matchedParams = proxyWidgets
          .filter((entry) => Array.isArray(entry) && String(entry[0]) === String(inner.id) && entry[1])
          .map((entry) => String(entry[1]));
        if (matchedParams.length > 0) {
          innerProps.psct = {
            exposed: true,
            params: matchedParams,
            displayTitle: `${outerTitle} / ${inner.title || inner.type}`
          };
        }
      }

      // Rewire each input link of this inner node
      for (let slotIdx = 0; slotIdx < clonedInputs.length; slotIdx += 1) {
        const inp = clonedInputs[slotIdx];
        if (!inp || inp.link == null) continue;
        const innerLink = innerLinkById.get(inp.link);
        if (!innerLink) {
          inp.link = null;
          continue;
        }
        if (String(innerLink.originId) === String(inputNodeId)) {
          // Connects from subgraph outer input slot!
          const outerInput = Array.isArray(node.inputs) ? node.inputs[innerLink.originSlot] : null;
          if (outerInput && outerInput.link != null) {
            const list = subgraphInputRemap.get(outerInput.link) || [];
            list.push({ targetId: compId, targetSlot: slotIdx, inputObj: inp, type: innerLink.type });
            subgraphInputRemap.set(outerInput.link, list);
            inp.link = null; // will be filled after link rewrite
          } else {
            inp.link = null;
          }
        } else {
          // Internal link between two inner nodes
          let newLid = innerLinkIdMap.get(innerLink.id);
          if (!newLid) {
            newLid = nextLinkId++;
            innerLinkIdMap.set(innerLink.id, newLid);
            flatLinks.push([
              newLid,
              `${outerId}:${innerLink.originId}`,
              innerLink.originSlot,
              compId,
              slotIdx,
              innerLink.type
            ]);
          }
          inp.link = newLid;
        }
      }

      flatNodes.push({
        ...inner,
        id: compId,
        title: inner.title ? `${outerTitle} · ${inner.title}` : inner.title,
        properties: innerProps,
        mode: node.mode === 4 ? 4 : inner.mode,
        inputs: clonedInputs,
        outputs: Array.isArray(inner.outputs) ? inner.outputs.map((out) => ({ ...out })) : inner.outputs
      });
    }

    // Resolve subgraph outputs (links targeting outputNodeId)
    for (const innerLink of innerLinkById.values()) {
      if (String(innerLink.targetId) === String(outputNodeId)) {
        subgraphOutputRemap.set(`${outerId}:${innerLink.targetSlot}`, {
          originId: `${outerId}:${innerLink.originId}`,
          originSlot: innerLink.originSlot,
          type: innerLink.type
        });
      }
    }
  }

  // Rewrite outer links (handling links from subgraph outputs and links into subgraph inputs)
  const flatNodeById = new Map(flatNodes.map((n) => [String(n.id), n]));
  for (const link of outerLinkById.values()) {
    let originId = link.originId;
    let originSlot = link.originSlot;
    const remappedOut = subgraphOutputRemap.get(`${originId}:${originSlot}`);
    if (remappedOut) {
      originId = remappedOut.originId;
      originSlot = remappedOut.originSlot;
    }

    const remappedIns = subgraphInputRemap.get(link.id);
    if (remappedIns && remappedIns.length > 0) {
      for (const target of remappedIns) {
        const newLid = nextLinkId++;
        target.inputObj.link = newLid;
        flatLinks.push([newLid, originId, originSlot, target.targetId, target.targetSlot, link.type || target.type]);
      }
      continue;
    }

    if (flatNodeById.has(originId) && flatNodeById.has(link.targetId)) {
      flatLinks.push([link.id, originId, originSlot, link.targetId, link.targetSlot, link.type]);
    }
  }

  const expanded = {
    ...workflow,
    nodes: flatNodes,
    links: flatLinks
  };
  // Recursively expand nested subgraphs if any remain
  return expandSubgraphsInWorkflow(expanded, depth + 1);
}

/**
 * Extract high-level metadata from a workflow (supports `.psapi`, LiteGraph with `properties.psct`, and vanilla JSON).
 */
export function extractWorkflowMetadata(workflow) {
  const empty = {
    isPsctV2: false,
    key: "",
    displayName: "",
    tip: "",
    imageNode: null,
    outputNode: null,
    images: [],
    titles: {},
    hasSubgraphs: false,
    hasPsctProperties: false
  };
  if (!workflow || typeof workflow !== "object") return empty;

  if (isPsctV2Workflow(workflow)) {
    const meta = workflow.meta && typeof workflow.meta === "object" ? workflow.meta : {};
    const wfMeta = meta.workflow && typeof meta.workflow === "object" ? meta.workflow : {};
    return {
      isPsctV2: true,
      key: String(meta.key || "").trim(),
      displayName: String(wfMeta.displayName || "").trim(),
      tip: String(wfMeta.tip || "").trim(),
      imageNode: meta.imageNode && meta.imageNode.nodeId
        ? { nodeId: String(meta.imageNode.nodeId), input: String(meta.imageNode.input || "image") }
        : null,
      outputNode: meta.outputNode && meta.outputNode.nodeId
        ? { nodeId: String(meta.outputNode.nodeId), classType: String(meta.outputNode.classType || "") }
        : null,
      images: Array.isArray(meta.images) ? meta.images : [],
      titles: meta.titles && typeof meta.titles === "object" ? meta.titles : {},
      hasSubgraphs: false,
      hasPsctProperties: true
    };
  }

  const hasSubgraphs = Boolean(
    workflow.definitions &&
    Array.isArray(workflow.definitions.subgraphs) &&
    workflow.definitions.subgraphs.length > 0
  );

  if (Array.isArray(workflow.nodes)) {
    let imageNode = null;
    let outputNode = null;
    let hasPsctProperties = false;
    const titles = {};

    for (const node of workflow.nodes) {
      if (!node || typeof node !== "object") continue;
      const nid = String(node.id);
      const rawTitle = String(node.title || "").trim();
      if (rawTitle) titles[nid] = rawTitle;

      const psct = node.properties && node.properties.psct;
      if (psct && typeof psct === "object") {
        if (psct.exposed || psct.main || psct.output) hasPsctProperties = true;
        if (psct.main && isLoadImageNodeType(node.type)) {
          imageNode = { nodeId: nid, input: "image" };
        }
        if (psct.output) {
          outputNode = { nodeId: nid, classType: String(node.type || "") };
        }
      }
      if (!imageNode && isLoadImageNodeType(node.type) && rawTitle.toLowerCase() === "main") {
        imageNode = { nodeId: nid, input: "image" };
      }
    }

    return {
      ...empty,
      imageNode,
      outputNode,
      titles,
      hasSubgraphs,
      hasPsctProperties
    };
  }

  return empty;
}

function parsePsctV2WorkflowWidgets(workflow, objectInfo = null) {
  const meta = workflow.meta && typeof workflow.meta === "object" ? workflow.meta : {};
  const prompt = workflow.prompt && typeof workflow.prompt === "object" ? workflow.prompt : {};
  const result = [];
  const emittedNodeIds = new Set();

  // 1. Primary image node (start node) & additional reference images from meta.images
  const metaImages = Array.isArray(meta.images) ? meta.images : [];
  const mainImageId = meta.imageNode && meta.imageNode.nodeId ? String(meta.imageNode.nodeId) : "";
  const orderedImageEntries = [];
  if (mainImageId && prompt[mainImageId]) {
    orderedImageEntries.push({
      nodeId: mainImageId,
      input: String(meta.imageNode.input || "image"),
      title: (meta.titles && meta.titles[mainImageId]) || "起点选区图",
      isMain: true
    });
  }
  for (const entry of metaImages) {
    if (!entry || !entry.nodeId) continue;
    const nid = String(entry.nodeId);
    if (nid === mainImageId || !prompt[nid]) continue;
    orderedImageEntries.push({
      nodeId: nid,
      input: String(entry.input || "image"),
      title: String(entry.title || (meta.titles && meta.titles[nid]) || "参考图"),
      isMain: Boolean(entry.isMain)
    });
  }

  orderedImageEntries.forEach((imgEntry, idx) => {
    const promptNode = prompt[imgEntry.nodeId];
    const classType = String((promptNode && promptNode.class_type) || "LoadImage");
    const currentVal = promptNode && promptNode.inputs ? promptNode.inputs[imgEntry.input] : "";
    result.push({
      id: imgEntry.nodeId,
      nodeId: imgEntry.nodeId,
      title: imgEntry.title || (imgEntry.isMain ? "起点图像" : "参考图像"),
      rawTitle: imgEntry.title || classType,
      type: classType,
      hasAt37Tag: false,
      isPsctExposed: true,
      isPsctMain: Boolean(imgEntry.isMain),
      defaultIgnore: false,
      sortOrder: imgEntry.isMain ? -100 : -50 + idx,
      widgets: [
        {
          name: imgEntry.input || "image",
          label: imgEntry.isMain ? "选区主图" : "参考图像",
          widgetType: "STRING",
          config: { image_upload: true },
          value: typeof currentVal === "string" ? currentVal : "",
          isConnected: false,
          isImageInput: true,
          isMaskInput: isMaskImageNodeType(classType),
          isSeed: false
        }
      ],
      connectedInputs: {}
    });
    emittedNodeIds.add(imgEntry.nodeId);
  });

  // 2. Exposed parameter nodes from meta.params
  const paramsList = Array.isArray(meta.params) ? meta.params : [];
  paramsList.forEach((row, rowIdx) => {
    if (!row || typeof row !== "object") return;
    const nodeId = String(row.nodeId || "");
    if (!nodeId || !prompt[nodeId]) return;
    const promptNode = prompt[nodeId];
    const classType = String(promptNode.class_type || "Node");
    const info = objectInfo && objectInfo[classType];
    const defs = getAllNodeInputDefs(info);
    const items = Array.isArray(row.items) ? row.items : [];
    const widgets = [];

    for (const item of items) {
      if (!item || !item.key) continue;
      const key = String(item.key);
      const rawType = String(item.type || "STRING").toUpperCase();
      const inputDef = defs[key];
      const classified = inputDef ? classifyComfyInput(inputDef) : null;

      let widgetType = rawType === "BOOLEAN" ? "BOOL" : rawType;
      if (!["INT", "FLOAT", "STRING", "COMBO", "BOOL"].includes(widgetType)) {
        widgetType = classified ? classified.widgetType : "STRING";
      }
      const options = Array.isArray(item.options)
        ? item.options
        : classified && Array.isArray(classified.config.options)
          ? classified.config.options
          : undefined;
      if (options && options.length > 0 && widgetType !== "COMBO") {
        widgetType = "COMBO";
      }

      const config = {
        ...(classified ? classified.config : {}),
        ...(item.min != null ? { min: item.min } : {}),
        ...(item.max != null ? { max: item.max } : {}),
        ...(item.step != null ? { step: item.step } : {}),
        ...(item.multiline ? { multiline: true } : {}),
        ...(options ? { options } : {})
      };

      const value = item.value !== undefined
        ? item.value
        : promptNode.inputs && Object.prototype.hasOwnProperty.call(promptNode.inputs, key)
          ? promptNode.inputs[key]
          : config.default;

      const isImage = Boolean(config.image_upload || isLikelyImageWidget(classType, key, config));
      const isSeed = Boolean(item.seedMode) ||
        Boolean(inputDef && isSeedLikeInt(key, inputDef)) ||
        /^(?:noise_)?seed$/i.test(key);

      widgets.push({
        name: key,
        label: String(item.label || key),
        widgetType,
        config,
        value,
        isConnected: false,
        isImageInput: isImage,
        isMaskInput: isImage && isMaskImageNodeType(classType),
        isSeed
      });

      if (isSeed) {
        const seedMode = SEED_CONTROL_SET.has(String(item.seedMode || "").toLowerCase())
          ? String(item.seedMode).toLowerCase()
          : item.controlAfterGenerate === true
            ? "randomize"
            : "fixed";
        widgets.push({
          name: "control_after_generate",
          label: "运行后控制",
          widgetType: "COMBO",
          config: { options: [...SEED_CONTROL_VALUES] },
          value: seedMode,
          isConnected: false,
          isImageInput: false,
          isMaskInput: false,
          isSeed: false
        });
      }
    }

    if (widgets.length > 0) {
      const existing = emittedNodeIds.has(nodeId) ? result.find((n) => n.nodeId === nodeId) : null;
      if (existing) {
        for (const w of widgets) {
          if (!existing.widgets.some((ew) => ew.name === w.name)) existing.widgets.push(w);
        }
      } else {
        result.push({
          id: nodeId,
          nodeId,
          title: String(row.displayTitle || row.title || (meta.titles && meta.titles[nodeId]) || classType),
          rawTitle: String(row.title || classType),
          type: classType,
          hasAt37Tag: false,
          isPsctExposed: true,
          isPsctMain: nodeId === mainImageId,
          defaultIgnore: Boolean(row.defaultIgnore),
          sortOrder: Number.isFinite(Number(row.order)) ? Number(row.order) : rowIdx,
          widgets,
          connectedInputs: {}
        });
        emittedNodeIds.add(nodeId);
      }
    }
  });

  result.sort((a, b) => a.sortOrder - b.sortOrder);
  return result;
}

/**
 * Parse a ComfyUI `.psapi` (PSCT V2), LiteGraph workflow (including subgraphs), OR API Prompt JSON
 * into structured editable nodes.
 */
export function parseWorkflowWidgets(rawWorkflow, objectInfo = null) {
  if (!rawWorkflow || typeof rawWorkflow !== "object") return [];

  // 0. PSCT V2 `.psapi` format
  if (isPsctV2Workflow(rawWorkflow)) {
    return parsePsctV2WorkflowWidgets(rawWorkflow, objectInfo);
  }

  // Expand LiteGraph subgraphs if present
  const workflow = Array.isArray(rawWorkflow.nodes)
    ? expandSubgraphsInWorkflow(rawWorkflow)
    : rawWorkflow;

  // 1. API Prompt format: { "3": { class_type, inputs: {...} } }
  if (!Array.isArray(workflow.nodes)) {
    const promptSourceIds = collectPromptSourceNodeIdsFromApiPrompt(workflow);
    const apiResult = [];
    for (const nodeId of Object.keys(workflow)) {
      const node = workflow[nodeId];
      if (!node || typeof node !== "object" || !node.class_type || !node.inputs || typeof node.inputs !== "object") {
        continue;
      }
      const classType = String(node.class_type);
      if (isFrontendOnlyNodeType(classType) && !/^PrimitiveString(?:Multiline)?$/i.test(classType)) continue;

      const info = objectInfo && objectInfo[classType];
      const defs = getAllNodeInputDefs(info);
      const widgets = [];

      for (const name of Object.keys(node.inputs)) {
        const value = node.inputs[name];
        const connected =
          Array.isArray(value) &&
          value.length === 2 &&
          (typeof value[0] === "string" || typeof value[0] === "number") &&
          typeof value[1] === "number";
        const classified = defs[name] ? classifyComfyInput(defs[name]) : null;
        if (connected) {
          widgets.push({
            name,
            widgetType: "CONNECTED",
            config: { typeName: (classified && classified.typeName) || "CONNECTED" },
            value: "已连接",
            isConnected: true,
            isImageInput: false,
            isMaskInput: false,
            isSeed: false
          });
          continue;
        }

        let widgetType = classified ? classified.widgetType : "STRING";
        if (widgetType === "CONNECTED") {
          widgetType =
            typeof value === "boolean"
              ? "BOOL"
              : typeof value === "number"
                ? Number.isInteger(value)
                  ? "INT"
                  : "FLOAT"
                : "STRING";
        }
        const config = classified ? { ...classified.config } : {};
        const isImage = Boolean(
          (classified && classified.isImageUpload) || isLikelyImageWidget(classType, name, config)
        );
        const isMask = isImage && isMaskImageNodeType(classType);
        const isSeed = Boolean(defs[name] && isSeedLikeInt(name, defs[name])) || /^(?:noise_)?seed$/i.test(name);

        widgets.push({
          name,
          widgetType,
          config,
          value,
          isConnected: false,
          isImageInput: isImage,
          isMaskInput: isMask,
          isSeed
        });
      }

      if (isLoadImageNodeType(classType) && !widgets.some((w) => w.name === "image")) {
        widgets.unshift({
          name: "image",
          widgetType: "STRING",
          config: {},
          value: "",
          isConnected: false,
          isImageInput: true,
          isMaskInput: isMaskImageNodeType(classType),
          isSeed: false
        });
      }

      if (widgets.length > 0) {
        const rawTitle = (node._meta && node._meta.title) || node.title || classType;
        const meta = buildDisplayMeta(rawTitle, classType, nodeId);
        apiResult.push({
          id: String(nodeId),
          nodeId: String(nodeId),
          title: meta.displayTitle,
          rawTitle: String(rawTitle || ""),
          type: classType,
          hasAt37Tag: meta.hasAt37Tag,
          isPsctExposed: false,
          isPsctMain: isLoadImageNodeType(classType) && String(rawTitle || "").trim().toLowerCase() === "main",
          isPromptSource: promptSourceIds.has(String(nodeId)),
          defaultIgnore: false,
          sortOrder: meta.sortOrder,
          widgets,
          connectedInputs: {}
        });
      }
    }

    apiResult.sort((a, b) => a.sortOrder - b.sortOrder);
    return apiResult;
  }

  // 2. LiteGraph format: { nodes: [...], links: [...] }
  const result = [];
  const promptSourceIds = collectPromptSourceNodeIdsFromLiteGraph(workflow);
  const linkMap = {};
  if (Array.isArray(workflow.links)) {
    for (const link of workflow.links) {
      if (!Array.isArray(link) || link.length < 5) continue;
      linkMap[link[0]] = {
        sourceNodeId: link[1],
        sourceSlot: link[2],
        targetNodeId: link[3],
        targetSlot: link[4],
        type: link[5]
      };
    }
  }

  for (const node of workflow.nodes) {
    if (!node || typeof node !== "object") continue;
    const classType = String(node.type || "").trim();
    const isBackendPrimitiveString =
      /^PrimitiveString(?:Multiline)?$/i.test(classType) &&
      Boolean(objectInfo && objectInfo[classType] && objectInfo[classType].input);
    if (!classType || (isFrontendOnlyNodeType(classType) && !isBackendPrimitiveString)) continue;
    // Skip muted (mode === 2) and bypassed (mode === 4) nodes from active UI controls
    if (node.mode === 2 || node.mode === 4) continue;

    const nodeId = String(node.id);
    const psctProp = node.properties && node.properties.psct && typeof node.properties.psct === "object"
      ? node.properties.psct
      : null;
    const isPsctExposed = Boolean(psctProp && (psctProp.exposed || psctProp.main));
    const isPsctMain = Boolean(psctProp && psctProp.main) ||
      (isLoadImageNodeType(classType) && String(node.title || "").trim().toLowerCase() === "main");
    const psctParamFilter = psctProp && psctProp.exposed && Array.isArray(psctProp.params) && psctProp.params.length > 0
      ? new Set(psctProp.params.map(String))
      : null;

    const rawTitle =
      (psctProp && psctProp.displayTitle) ||
      node.title ||
      (node.properties && node.properties.title) ||
      (node._meta && node._meta.title) ||
      classType;
    const meta = buildDisplayMeta(rawTitle, classType, nodeId);
    const nodeInfo = objectInfo && objectInfo[classType];

    const connectedInputNames = new Set();
    const connectedInputs = {};
    if (Array.isArray(node.inputs)) {
      for (const inp of node.inputs) {
        if (inp && inp.link !== null && inp.link !== undefined) {
          connectedInputNames.add(inp.name);
          connectedInputs[inp.name] = linkMap[inp.link] || null;
        }
      }
    }

    const widgets = [];
    const widgetValues = node.widgets_values;
    const objWidgetValues = isObjectWidgetValues(widgetValues);

    if (!nodeInfo || !nodeInfo.input) {
      // Unknown node fallback
      if (objWidgetValues) {
        for (const [wName, val] of Object.entries(widgetValues)) {
          if (val === undefined || val === null) continue;
          let wType = "STRING";
          if (typeof val === "number") wType = Number.isInteger(val) ? "INT" : "FLOAT";
          else if (typeof val === "boolean") wType = "BOOL";
          widgets.push({
            name: wName,
            widgetType: wType,
            config: {},
            value: val,
            isConnected: connectedInputNames.has(wName),
            isImageInput: isLikelyImageWidget(classType, wName, {}),
            isMaskInput: isMaskImageNodeType(classType) && wName === "image",
            isSeed: /^(?:noise_)?seed$/i.test(wName)
          });
        }
      } else if (Array.isArray(widgetValues)) {
        if (Array.isArray(node.widgets) && node.widgets.length > 0) {
          node.widgets.forEach((w, idx) => {
            if (!w || !w.name) return;
            const val = idx < widgetValues.length ? widgetValues[idx] : undefined;
            let wType = "STRING";
            if (typeof val === "number") wType = Number.isInteger(val) ? "INT" : "FLOAT";
            else if (typeof val === "boolean") wType = "BOOL";
            else if (w.type === "combo" || (w.options && w.options.values)) wType = "COMBO";
            const widgetConfig =
              wType === "COMBO"
                ? {
                    options: (w.options && w.options.values) || [],
                    multiple: isMultiSelectConfig(w.options || {})
                  }
                : {};
            widgets.push({
              name: w.name,
              widgetType: wType,
              config: widgetConfig,
              value: val,
              isConnected: connectedInputNames.has(w.name),
              isImageInput: isLikelyImageWidget(classType, w.name, widgetConfig),
              isMaskInput: isMaskImageNodeType(classType) && w.name === "image",
              isSeed: /^(?:noise_)?seed$/i.test(w.name)
            });
          });
        } else {
          widgetValues.forEach((val, idx) => {
            if (val === undefined || val === null) return;
            let wType = "STRING";
            if (typeof val === "number") wType = Number.isInteger(val) ? "INT" : "FLOAT";
            else if (typeof val === "boolean") wType = "BOOL";
            widgets.push({
              name: `param_${idx}`,
              widgetType: wType,
              config: {},
              value: val,
              isConnected: false,
              isImageInput: isLoadImageNodeType(classType) && idx === 0,
              isMaskInput: isMaskImageNodeType(classType) && idx === 0,
              isSeed: false
            });
          });
        }
      }

      if (isLoadImageNodeType(classType) && !widgets.some((w) => w.isImageInput)) {
        widgets.unshift({
          name: "image",
          widgetType: "STRING",
          config: {},
          value: "",
          isConnected: false,
          isImageInput: true,
          isMaskInput: isMaskImageNodeType(classType),
          isSeed: false
        });
      }

      const filteredWidgets = psctParamFilter
        ? widgets.filter((w) => psctParamFilter.has(w.name) || w.name === "control_after_generate" || w.isImageInput)
        : widgets;

      if (filteredWidgets.length > 0) {
        result.push({
          id: nodeId,
          nodeId,
          title: meta.displayTitle,
          rawTitle: String(rawTitle || ""),
          type: classType,
          hasAt37Tag: meta.hasAt37Tag,
          isPsctExposed,
          isPsctMain,
          isPromptSource: promptSourceIds.has(nodeId),
          defaultIgnore: Boolean(psctProp && psctProp.defaultIgnore),
          sortOrder: psctProp && psctProp.order != null && Number.isFinite(Number(psctProp.order)) ? Number(psctProp.order) : meta.sortOrder,
          widgets: filteredWidgets,
          connectedInputs,
          _isUnknown: true
        });
      }
      continue;
    }

    // Known node type using object_info
    const allInputs = getAllNodeInputDefs(nodeInfo);
    const arrValues = Array.isArray(widgetValues) ? widgetValues : [];
    const cursor = { index: 0 };

    const appendParsedInputDefs = (inputDefs, keyPrefix = "", embeddedObj = null) => {
      for (const [inputName, inputDef] of Object.entries(inputDefs)) {
        const fullName = keyPrefix ? `${keyPrefix}.${inputName}` : inputName;
        const { widgetType, config, typeName, isImageUpload } = classifyComfyInput(inputDef);

        if (widgetType === "CONNECTED") {
          if (connectedInputNames.has(fullName) || (!keyPrefix && connectedInputNames.has(inputName))) {
            widgets.push({
              name: fullName,
              widgetType: "CONNECTED",
              config: { typeName: typeName || "CONNECTED" },
              value: "已连接",
              isConnected: true,
              isImageInput: false,
              isMaskInput: false,
              isSeed: false
            });
          }
          continue;
        }

        if (widgetType === "DYNAMIC_COMBO") {
          const isConnected = connectedInputNames.has(fullName);
          let rawVal;
          if (embeddedObj && Object.prototype.hasOwnProperty.call(embeddedObj, inputName)) {
            rawVal = embeddedObj[inputName];
          } else if (objWidgetValues) {
            rawVal = Object.prototype.hasOwnProperty.call(widgetValues, fullName)
              ? widgetValues[fullName]
              : !keyPrefix && Object.prototype.hasOwnProperty.call(widgetValues, inputName)
                ? widgetValues[inputName]
                : undefined;
          } else {
            rawVal = cursor.index < arrValues.length ? arrValues[cursor.index] : undefined;
            cursor.index += 1;
          }

          let nestedObj = null;
          let selectedKey = config.default;
          if (isObjectWidgetValues(rawVal)) {
            nestedObj = rawVal;
            const candidate = rawVal[inputName] ?? rawVal.key ?? rawVal.value;
            if (candidate !== undefined && candidate !== null && candidate !== "") {
              selectedKey = String(candidate);
            }
          } else if (rawVal !== undefined && rawVal !== null && rawVal !== "") {
            selectedKey = String(rawVal);
          }

          widgets.push({
            name: fullName,
            widgetType: "COMBO",
            config: { ...config, isDynamicCombo: true },
            value: selectedKey,
            isConnected,
            isImageInput: false,
            isMaskInput: false,
            isSeed: false
          });

          const dynOptions = Array.isArray(config.dynamicOptions) ? config.dynamicOptions : [];
          const matchedOpt =
            dynOptions.find((opt) => opt.key === selectedKey) ||
            dynOptions.find((opt) => opt.key === config.default) ||
            dynOptions[0] ||
            null;
          if (matchedOpt && matchedOpt.inputs && Object.keys(matchedOpt.inputs).length > 0) {
            appendParsedInputDefs(matchedOpt.inputs, fullName, nestedObj);
          }
          continue;
        }

        const isConnected = connectedInputNames.has(fullName);
        let currentValue = config.default;
        if (embeddedObj && Object.prototype.hasOwnProperty.call(embeddedObj, inputName)) {
          currentValue = embeddedObj[inputName];
        } else if (objWidgetValues) {
          if (Object.prototype.hasOwnProperty.call(widgetValues, fullName)) {
            currentValue = widgetValues[fullName];
          } else if (!keyPrefix && Object.prototype.hasOwnProperty.call(widgetValues, inputName)) {
            currentValue = widgetValues[inputName];
          }
        } else {
          if (cursor.index < arrValues.length) {
            currentValue = arrValues[cursor.index];
          }
          cursor.index += 1;
        }

        const isImage = Boolean(isImageUpload || isLikelyImageWidget(classType, inputName, config));
        const isMask = isImage && isMaskImageNodeType(classType);
        const seedLike = isSeedLikeInt(inputName, inputDef);

        widgets.push({
          name: fullName,
          widgetType,
          config,
          value: currentValue,
          isConnected,
          isImageInput: isImage,
          isMaskInput: isMask,
          isSeed: seedLike
        });

        // ComfyUI frontend appends `control_after_generate` immediately after seed INT widgets.
        if (seedLike) {
          if (objWidgetValues && typeof widgetValues.control_after_generate === "string" && SEED_CONTROL_SET.has(widgetValues.control_after_generate)) {
            widgets.push({
              name: "control_after_generate",
              widgetType: "COMBO",
              config: { options: [...SEED_CONTROL_VALUES] },
              value: widgetValues.control_after_generate,
              isConnected: false,
              isImageInput: false,
              isMaskInput: false,
              isSeed: false
            });
          } else if (
            !objWidgetValues &&
            !embeddedObj &&
            cursor.index < arrValues.length &&
            typeof arrValues[cursor.index] === "string" &&
            SEED_CONTROL_SET.has(arrValues[cursor.index])
          ) {
            widgets.push({
              name: "control_after_generate",
              widgetType: "COMBO",
              config: { options: [...SEED_CONTROL_VALUES] },
              value: arrValues[cursor.index],
              isConnected: false,
              isImageInput: false,
              isMaskInput: false,
              isSeed: false
            });
            cursor.index += 1;
          }
        }
      }
    };

    appendParsedInputDefs(allInputs);

    if (isLoadImageNodeType(classType) && !widgets.some((w) => w.name === "image")) {
      widgets.unshift({
        name: "image",
        widgetType: "STRING",
        config: { multiline: false },
        value: "",
        isConnected: false,
        isImageInput: true,
        isMaskInput: isMaskImageNodeType(classType),
        isSeed: false
      });
    }

    const filteredWidgets = psctParamFilter
      ? widgets.filter((w) => psctParamFilter.has(w.name) || w.name === "control_after_generate" || w.isImageInput)
      : widgets;

    if (filteredWidgets.length > 0) {
      result.push({
        id: nodeId,
        nodeId,
        title: meta.displayTitle,
        rawTitle: String(rawTitle || ""),
        type: classType,
        hasAt37Tag: meta.hasAt37Tag,
        isPsctExposed,
        isPsctMain,
        isPromptSource: promptSourceIds.has(nodeId),
        defaultIgnore: Boolean(psctProp && psctProp.defaultIgnore),
        sortOrder: psctProp && psctProp.order != null && Number.isFinite(Number(psctProp.order)) ? Number(psctProp.order) : meta.sortOrder,
        widgets: filteredWidgets,
        connectedInputs
      });
    }
  }

  result.sort((a, b) => a.sortOrder - b.sortOrder);
  return result;
}

export function normalizeLoadImageInputs(prompt) {
  for (const nodeId of Object.keys(prompt || {})) {
    const node = prompt[nodeId];
    if (!node || !node.inputs || (node.class_type !== "LoadImage" && node.class_type !== "LoadImageMask")) continue;
    let image = node.inputs.image;
    while (Array.isArray(image) && image.length > 0) {
      image = image[0];
    }
    if (typeof image === "string") {
      node.inputs.image = image;
    }
  }
}

function coerceEditedValue(rawValue, widgetType, originalValue) {
  if (widgetType === "INT") {
    const parsed = parseInt(String(rawValue), 10);
    return Number.isFinite(parsed) ? parsed : Number.isFinite(Number(originalValue)) ? Number(originalValue) : 0;
  }
  if (widgetType === "FLOAT") {
    const parsed = parseFloat(String(rawValue));
    return Number.isFinite(parsed) ? parsed : Number.isFinite(Number(originalValue)) ? Number(originalValue) : 0.0;
  }
  if (widgetType === "BOOL") {
    if (typeof rawValue === "string") return rawValue.trim().toLowerCase() === "true" || rawValue.trim() === "1";
    return Boolean(rawValue);
  }
  return rawValue;
}

function applySeedControl(seedValue, controlMode, inputDef) {
  const numericSeed = Number.isFinite(Number(seedValue)) ? Math.trunc(Number(seedValue)) : 0;
  const rawMax = inputDef && inputDef[1] && Number.isFinite(Number(inputDef[1].max))
    ? Number(inputDef[1].max)
    : MAX_SAFE_SEED;
  const maxSeed = Math.max(1, Math.min(rawMax, MAX_SAFE_SEED));

  if (controlMode === "randomize") {
    return Math.floor(Math.random() * maxSeed);
  }
  if (controlMode === "increment") {
    return numericSeed + 1 > maxSeed ? 0 : numericSeed + 1;
  }
  if (controlMode === "decrement") {
    return Math.max(0, numericSeed - 1);
  }
  return numericSeed;
}

function toIgnoredNodeSet(options) {
  const raw = options && options.ignoredNodeIds;
  if (!raw) return new Set();
  if (raw instanceof Set) return new Set(Array.from(raw, String));
  if (Array.isArray(raw)) return new Set(raw.map(String));
  if (typeof raw === "object") {
    return new Set(Object.keys(raw).filter((k) => Boolean(raw[k])));
  }
  return new Set();
}

/**
 * Convert `.psapi` (PSCT V2), LiteGraph workflow (including subgraphs), OR API Prompt JSON + user edits
 * into a ComfyUI API prompt.
 * Returns { prompt, seedUpdates, skippedNodes, imageNodeId, imageInputName, outputNodeId }.
 */
export function convertToApiPrompt(rawWorkflow, objectInfo = {}, editedValues = {}, options = {}) {
  if (!rawWorkflow || typeof rawWorkflow !== "object") {
    throw new Error("工作流数据为空或格式不正确");
  }
  const safeEdits = editedValues && typeof editedValues === "object" ? editedValues : {};
  const ignoredSet = toIgnoredNodeSet(options);
  const seedUpdates = {};
  const skippedNodes = [];
  const wfMeta = extractWorkflowMetadata(rawWorkflow);
  const imageNodeId = wfMeta.imageNode ? String(wfMeta.imageNode.nodeId) : "";
  const imageInputName = wfMeta.imageNode ? String(wfMeta.imageNode.input || "image") : "image";
  const outputNodeId = wfMeta.outputNode ? String(wfMeta.outputNode.nodeId) : "";

  // 0. PSCT V2 `.psapi` format: workflow.prompt is already ComfyUI API Prompt!
  if (isPsctV2Workflow(rawWorkflow)) {
    const basePrompt = rawWorkflow.prompt;
    const psctMeta = rawWorkflow.meta && typeof rawWorkflow.meta === "object" ? rawWorkflow.meta : {};
    const seedModeMap = new Map();
    for (const row of Array.isArray(psctMeta.params) ? psctMeta.params : []) {
      if (!row || !row.nodeId) continue;
      for (const item of Array.isArray(row.items) ? row.items : []) {
        if (item && item.key && item.seedMode) {
          seedModeMap.set(`${row.nodeId}.${item.key}`, String(item.seedMode).toLowerCase());
        }
      }
    }

    const apiPrompt = {};
    for (const nodeId of Object.keys(basePrompt)) {
      const node = basePrompt[nodeId];
      if (!node || typeof node !== "object" || !node.class_type) continue;
      if (isFrontendOnlyNodeType(node.class_type) && !/^PrimitiveString(?:Multiline)?$/i.test(String(node.class_type))) continue;

      const inputs = { ...(node.inputs || {}) };
      const info = objectInfo && objectInfo[node.class_type];
      const defs = getAllNodeInputDefs(info);
      const isNodeIgnored = ignoredSet.has(String(nodeId));

      if (!isNodeIgnored) {
        for (const name of Object.keys(inputs)) {
          const key = `${nodeId}.${name}`;
          const original = inputs[name];
          const isConn =
            Array.isArray(original) &&
            original.length === 2 &&
            (typeof original[0] === "string" || typeof original[0] === "number");
          if (isConn && !isLoadImageNodeType(node.class_type)) continue;

          let value = Object.prototype.hasOwnProperty.call(safeEdits, key) ? safeEdits[key] : original;
          if (Object.prototype.hasOwnProperty.call(safeEdits, key)) {
            const classified = defs[name] ? classifyComfyInput(defs[name]) : null;
            if (classified && classified.widgetType !== "CONNECTED") {
              value = coerceEditedValue(value, classified.widgetType, original);
            } else if (typeof original === "number") {
              value = Number.isInteger(original) ? parseInt(String(value), 10) : parseFloat(String(value));
              if (!Number.isFinite(value)) value = original;
            } else if (typeof original === "boolean") {
              value = value === true || String(value).trim().toLowerCase() === "true";
            }
          }

          const inputDef = defs[name];
          const isSeed = Boolean(inputDef && isSeedLikeInt(name, inputDef)) || /^(?:noise_)?seed$/i.test(name) || seedModeMap.has(key);
          if (isSeed) {
            const controlKey = `${nodeId}.control_after_generate`;
            const controlMode = Object.prototype.hasOwnProperty.call(safeEdits, controlKey)
              ? safeEdits[controlKey]
              : seedModeMap.get(key);
            if (controlMode && controlMode !== "fixed") {
              value = applySeedControl(value, controlMode, inputDef);
              seedUpdates[key] = value;
            }
          }
          inputs[name] = value;
        }
      }

      apiPrompt[String(nodeId)] = {
        class_type: node.class_type,
        inputs
      };
    }

    if (Object.keys(apiPrompt).length === 0) {
      throw new Error("PSCT V2 工作流格式不正确：未包含有效节点");
    }
    normalizeLoadImageInputs(apiPrompt);
    return { prompt: apiPrompt, seedUpdates, skippedNodes, imageNodeId, imageInputName, outputNodeId };
  }

  // Expand LiteGraph subgraphs if present
  const workflow = Array.isArray(rawWorkflow.nodes)
    ? expandSubgraphsInWorkflow(rawWorkflow)
    : rawWorkflow;

  // 1. API Prompt format
  if (!Array.isArray(workflow.nodes)) {
    const apiPrompt = {};
    for (const nodeId of Object.keys(workflow)) {
      const node = workflow[nodeId];
      if (!node || typeof node !== "object" || !node.class_type) continue;
      if (isFrontendOnlyNodeType(node.class_type) && !/^PrimitiveString(?:Multiline)?$/i.test(String(node.class_type))) continue;

      const inputs = { ...(node.inputs || {}) };
      const info = objectInfo && objectInfo[node.class_type];
      const defs = getAllNodeInputDefs(info);
      const isNodeIgnored = ignoredSet.has(String(nodeId));

      if (!isNodeIgnored) {
        for (const name of Object.keys(inputs)) {
          const key = `${nodeId}.${name}`;
          const original = inputs[name];
          const isConn =
            Array.isArray(original) &&
            original.length === 2 &&
            (typeof original[0] === "string" || typeof original[0] === "number");
          if (isConn && !isLoadImageNodeType(node.class_type)) continue;

          let value = Object.prototype.hasOwnProperty.call(safeEdits, key) ? safeEdits[key] : original;
          if (Object.prototype.hasOwnProperty.call(safeEdits, key)) {
            if (typeof original === "number") {
              value = Number.isInteger(original) ? parseInt(String(value), 10) : parseFloat(String(value));
              if (!Number.isFinite(value)) value = original;
            } else if (typeof original === "boolean") {
              value = value === true || String(value).trim().toLowerCase() === "true";
            }
          }
          const inputDef = defs[name];
          if ((inputDef && isSeedLikeInt(name, inputDef)) || /^(?:noise_)?seed$/i.test(name)) {
            const controlMode = safeEdits[`${nodeId}.control_after_generate`];
            if (controlMode && controlMode !== "fixed") {
              value = applySeedControl(value, controlMode, inputDef);
              seedUpdates[key] = value;
            }
          }
          inputs[name] = value;
        }
      }

      apiPrompt[String(nodeId)] = {
        class_type: node.class_type,
        inputs
      };
    }

    if (Object.keys(apiPrompt).length === 0) {
      throw new Error("工作流格式不正确：未包含有效节点");
    }
    normalizeLoadImageInputs(apiPrompt);
    return { prompt: apiPrompt, seedUpdates, skippedNodes, imageNodeId, imageInputName, outputNodeId };
  }

  // 2. LiteGraph format
  const prompt = {};
  const linkMap = {};
  if (Array.isArray(workflow.links)) {
    for (const link of workflow.links) {
      if (!Array.isArray(link) || link.length < 5) continue;
      linkMap[link[0]] = {
        sourceNodeId: link[1],
        sourceSlot: link[2],
        type: link[5]
      };
    }
  }

  const nodeById = {};
  for (const n of workflow.nodes) {
    if (n && n.id !== undefined) nodeById[String(n.id)] = n;
  }

  function resolvePrimitiveValue(nodeId, visited) {
    const key = String(nodeId);
    if (visited.has(key)) return undefined;
    visited.add(key);

    const node = nodeById[key];
    if (!node) return undefined;

    if (isPrimitiveNodeType(node.type)) {
      const origVal = Array.isArray(node.widgets_values) && node.widgets_values.length > 0
        ? node.widgets_values[0]
        : isObjectWidgetValues(node.widgets_values)
          ? Object.values(node.widgets_values)[0]
          : undefined;

      if (ignoredSet.has(key)) return origVal;

      let editedVal;
      let found = false;
      if (Object.prototype.hasOwnProperty.call(safeEdits, `${key}.param_0`)) {
        editedVal = safeEdits[`${key}.param_0`];
        found = true;
      }
      if (!found && Array.isArray(node.widgets) && node.widgets[0] && node.widgets[0].name) {
        const wKey = `${key}.${node.widgets[0].name}`;
        if (Object.prototype.hasOwnProperty.call(safeEdits, wKey)) {
          editedVal = safeEdits[wKey];
          found = true;
        }
      }
      if (!found) {
        for (const editKey of Object.keys(safeEdits)) {
          if (editKey.startsWith(`${key}.`) && !editKey.endsWith(".param_1") && !editKey.endsWith(".control_after_generate")) {
            editedVal = safeEdits[editKey];
            found = true;
            break;
          }
        }
      }

      if (found && editedVal !== undefined) {
        if (typeof origVal === "number") {
          const coerced = Number.isInteger(origVal) ? parseInt(String(editedVal), 10) : parseFloat(String(editedVal));
          return Number.isFinite(coerced) ? coerced : origVal;
        }
        if (typeof origVal === "boolean") {
          return editedVal === true || String(editedVal).trim().toLowerCase() === "true";
        }
        return editedVal;
      }
      return origVal;
    }

    if (node.type === "Reroute") {
      const firstInput = Array.isArray(node.inputs) ? node.inputs[0] : null;
      if (firstInput && firstInput.link != null) {
        const upstream = linkMap[firstInput.link];
        if (upstream) {
          return resolveConnection(upstream.sourceNodeId, upstream.sourceSlot, visited);
        }
      }
      return undefined;
    }

    return undefined;
  }

  function resolveConnection(sourceNodeId, sourceSlot, visited = new Set()) {
    const key = String(sourceNodeId);
    const sourceNode = nodeById[key];
    if (!sourceNode) return [key, sourceSlot];

    // Muted node (mode === 2): drop the connection
    if (sourceNode.mode === 2) return undefined;

    // Bypassed node (mode === 4): pass through matching input type (or same slot / first connected input)
    if (sourceNode.mode === 4) {
      if (visited.has(`bypass:${key}`)) return undefined;
      visited.add(`bypass:${key}`);
      const outputDef = Array.isArray(sourceNode.outputs) ? sourceNode.outputs[sourceSlot] : null;
      const desiredType = outputDef && outputDef.type ? String(outputDef.type) : "";
      const inputs = Array.isArray(sourceNode.inputs) ? sourceNode.inputs : [];
      const matchingInput =
        (desiredType && inputs.find((inp) => inp && inp.link != null && String(inp.type || "") === desiredType)) ||
        (inputs[sourceSlot] && inputs[sourceSlot].link != null ? inputs[sourceSlot] : null) ||
        inputs.find((inp) => inp && inp.link != null);
      if (matchingInput) {
        const upstream = linkMap[matchingInput.link];
        if (upstream) return resolveConnection(upstream.sourceNodeId, upstream.sourceSlot, visited);
      }
      return undefined;
    }

    if (isPrimitiveNodeType(sourceNode.type)) {
      return resolvePrimitiveValue(sourceNodeId, visited);
    }

    if (sourceNode.type === "Reroute") {
      return resolvePrimitiveValue(sourceNodeId, visited);
    }

    return [key, sourceSlot];
  }

  for (const node of workflow.nodes) {
    if (!node || typeof node !== "object") continue;
    const classType = String(node.type || "").trim();
    const isBackendPrimitiveString =
      /^PrimitiveString(?:Multiline)?$/i.test(classType) &&
      Boolean(objectInfo && objectInfo[classType] && objectInfo[classType].input);
    if (!classType || (isFrontendOnlyNodeType(classType) && !isBackendPrimitiveString)) continue;
    if (node.mode === 2 || node.mode === 4) continue;

    const nodeId = String(node.id);
    const isNodeIgnored = ignoredSet.has(nodeId);
    const nodeInfo = objectInfo && objectInfo[classType];
    const inputs = {};

    const connectedInputs = {};
    if (Array.isArray(node.inputs)) {
      for (const inp of node.inputs) {
        if (inp && inp.link !== null && inp.link !== undefined) {
          const linkInfo = linkMap[inp.link];
          if (linkInfo) {
            const resolved = resolveConnection(linkInfo.sourceNodeId, linkInfo.sourceSlot, new Set());
            if (resolved !== undefined) {
              connectedInputs[inp.name] = resolved;
            }
          }
        }
      }
    }

    const widgetValues = node.widgets_values;
    const objWidgetValues = isObjectWidgetValues(widgetValues);

    if (!nodeInfo || !nodeInfo.input) {
      Object.assign(inputs, connectedInputs);
      if (objWidgetValues) {
        for (const [wName, val] of Object.entries(widgetValues)) {
          if (Object.prototype.hasOwnProperty.call(connectedInputs, wName)) continue;
          const editKey = `${nodeId}.${wName}`;
          inputs[wName] = !isNodeIgnored && Object.prototype.hasOwnProperty.call(safeEdits, editKey)
            ? safeEdits[editKey]
            : val;
        }
      } else if (Array.isArray(widgetValues) && Array.isArray(node.widgets)) {
        node.widgets.forEach((w, idx) => {
          if (!w || !w.name || Object.prototype.hasOwnProperty.call(connectedInputs, w.name)) return;
          const editKey = `${nodeId}.${w.name}`;
          const val = !isNodeIgnored && Object.prototype.hasOwnProperty.call(safeEdits, editKey)
            ? safeEdits[editKey]
            : idx < widgetValues.length
              ? widgetValues[idx]
              : undefined;
          if (val !== undefined) inputs[w.name] = val;
        });
      }
      skippedNodes.push(`[${nodeId}] ${classType}`);
      prompt[nodeId] = { class_type: classType, inputs };
      continue;
    }

    const allInputDefs = getAllNodeInputDefs(nodeInfo);
    const arrValues = Array.isArray(widgetValues) ? widgetValues : [];
    const cursor = { index: 0 };

    const consumeArraySubValues = (subDefs, keyPrefix, targetMap) => {
      for (const [subName, subDef] of Object.entries(subDefs || {})) {
        const subFullKey = `${keyPrefix}.${subName}`;
        const { widgetType: subType, config: subConfig } = classifyComfyInput(subDef);
        if (subType === "CONNECTED") continue;
        const val = cursor.index < arrValues.length ? arrValues[cursor.index] : undefined;
        cursor.index += 1;
        targetMap[subFullKey] = val;
        if (subType === "DYNAMIC_COMBO") {
          if (!isObjectWidgetValues(val)) {
            const subKey = val !== undefined && val !== null && val !== "" ? String(val) : subConfig.default;
            const dynOpts = Array.isArray(subConfig.dynamicOptions) ? subConfig.dynamicOptions : [];
            const matched = dynOpts.find((o) => o.key === subKey) || dynOpts[0] || null;
            if (matched && matched.inputs) consumeArraySubValues(matched.inputs, subFullKey, targetMap);
          }
        } else if (
          isSeedLikeInt(subName, subDef) &&
          cursor.index < arrValues.length &&
          typeof arrValues[cursor.index] === "string" &&
          SEED_CONTROL_SET.has(arrValues[cursor.index])
        ) {
          cursor.index += 1;
        }
      }
    };

    const serializeInputDefs = (inputDefs, keyPrefix = "", embeddedObj = null, preReadMap = null) => {
      for (const [inputName, inputDef] of Object.entries(inputDefs)) {
        const fullKey = keyPrefix ? `${keyPrefix}.${inputName}` : inputName;
        const { widgetType, config } = classifyComfyInput(inputDef);

        if (widgetType === "CONNECTED") {
          if (Object.prototype.hasOwnProperty.call(connectedInputs, fullKey)) {
            inputs[fullKey] = connectedInputs[fullKey];
          } else if (!keyPrefix && Object.prototype.hasOwnProperty.call(connectedInputs, inputName)) {
            inputs[inputName] = connectedInputs[inputName];
          } else if (!isNodeIgnored && isLoadImageNodeType(classType) && Object.prototype.hasOwnProperty.call(safeEdits, `${nodeId}.${fullKey}`)) {
            inputs[fullKey] = safeEdits[`${nodeId}.${fullKey}`];
          }
          continue;
        }

        if (widgetType === "DYNAMIC_COMBO") {
          let rawVal;
          if (preReadMap && Object.prototype.hasOwnProperty.call(preReadMap, fullKey)) {
            rawVal = preReadMap[fullKey];
          } else if (embeddedObj && Object.prototype.hasOwnProperty.call(embeddedObj, inputName)) {
            rawVal = embeddedObj[inputName];
          } else if (objWidgetValues) {
            rawVal = Object.prototype.hasOwnProperty.call(widgetValues, fullKey)
              ? widgetValues[fullKey]
              : !keyPrefix && Object.prototype.hasOwnProperty.call(widgetValues, inputName)
                ? widgetValues[inputName]
                : undefined;
          } else {
            rawVal = cursor.index < arrValues.length ? arrValues[cursor.index] : undefined;
            cursor.index += 1;
          }

          let nestedObj = null;
          let origKey = config.default;
          if (isObjectWidgetValues(rawVal)) {
            nestedObj = rawVal;
            const candidate = rawVal[inputName] ?? rawVal.key ?? rawVal.value;
            if (candidate !== undefined && candidate !== null && candidate !== "") {
              origKey = String(candidate);
            }
          } else if (rawVal !== undefined && rawVal !== null && rawVal !== "") {
            origKey = String(rawVal);
          }

          const dynOptions = Array.isArray(config.dynamicOptions) ? config.dynamicOptions : [];
          const origOpt =
            dynOptions.find((o) => o.key === origKey) ||
            dynOptions.find((o) => o.key === config.default) ||
            dynOptions[0] ||
            null;

          // Consume the original option's array slots in order before resolving any edited option switch.
          const consumedSubMap = preReadMap ? { ...preReadMap } : {};
          if (!objWidgetValues && !embeddedObj && !nestedObj && !preReadMap && origOpt && origOpt.inputs) {
            consumeArraySubValues(origOpt.inputs, fullKey, consumedSubMap);
          }

          if (Object.prototype.hasOwnProperty.call(connectedInputs, fullKey)) {
            inputs[fullKey] = connectedInputs[fullKey];
            continue;
          }

          const editKey = `${nodeId}.${fullKey}`;
          const selectedKey = !isNodeIgnored && Object.prototype.hasOwnProperty.call(safeEdits, editKey)
            ? String(safeEdits[editKey])
            : origKey != null
              ? String(origKey)
              : "";
          if (selectedKey !== "") {
            inputs[fullKey] = selectedKey;
          }

          const activeOpt =
            dynOptions.find((o) => o.key === selectedKey) ||
            origOpt ||
            dynOptions[0] ||
            null;
          if (activeOpt && activeOpt.inputs && Object.keys(activeOpt.inputs).length > 0) {
            const useConsumed = !objWidgetValues && !nestedObj && activeOpt === origOpt ? consumedSubMap : null;
            serializeInputDefs(activeOpt.inputs, fullKey, nestedObj, useConsumed);
          }
          continue;
        }

        const seedLike = isSeedLikeInt(inputName, inputDef);
        let origVal;
        let workflowSeedControl;

        if (preReadMap && Object.prototype.hasOwnProperty.call(preReadMap, fullKey)) {
          origVal = preReadMap[fullKey];
        } else if (embeddedObj && Object.prototype.hasOwnProperty.call(embeddedObj, inputName)) {
          origVal = embeddedObj[inputName];
        } else if (objWidgetValues) {
          if (Object.prototype.hasOwnProperty.call(widgetValues, fullKey)) {
            origVal = widgetValues[fullKey];
          } else if (!keyPrefix && Object.prototype.hasOwnProperty.call(widgetValues, inputName)) {
            origVal = widgetValues[inputName];
          } else {
            origVal = undefined;
          }
          if (seedLike && typeof widgetValues.control_after_generate === "string" && SEED_CONTROL_SET.has(widgetValues.control_after_generate)) {
            workflowSeedControl = widgetValues.control_after_generate;
          }
        } else if (!keyPrefix) {
          origVal = cursor.index < arrValues.length ? arrValues[cursor.index] : undefined;
          cursor.index += 1;
          if (
            seedLike &&
            cursor.index < arrValues.length &&
            typeof arrValues[cursor.index] === "string" &&
            SEED_CONTROL_SET.has(arrValues[cursor.index])
          ) {
            workflowSeedControl = arrValues[cursor.index];
            cursor.index += 1;
          }
        } else {
          origVal = undefined;
        }

        if (Object.prototype.hasOwnProperty.call(connectedInputs, fullKey)) {
          const editKey = `${nodeId}.${fullKey}`;
          if (!isNodeIgnored && isLoadImageNodeType(classType) && Object.prototype.hasOwnProperty.call(safeEdits, editKey)) {
            inputs[fullKey] = safeEdits[editKey];
          } else {
            inputs[fullKey] = connectedInputs[fullKey];
          }
          continue;
        }

        const editKey = `${nodeId}.${fullKey}`;
        let value = !isNodeIgnored && Object.prototype.hasOwnProperty.call(safeEdits, editKey)
          ? coerceEditedValue(safeEdits[editKey], widgetType, origVal)
          : origVal;

        if (value === undefined && keyPrefix && config && config.default !== undefined) {
          value = config.default;
        }

        if (value !== undefined) {
          if (seedLike && !isNodeIgnored) {
            const controlKey = `${nodeId}.control_after_generate`;
            const controlMode = Object.prototype.hasOwnProperty.call(safeEdits, controlKey)
              ? safeEdits[controlKey]
              : workflowSeedControl;
            if (controlMode && controlMode !== "fixed") {
              value = applySeedControl(value, controlMode, inputDef);
              seedUpdates[editKey] = value;
            }
          }
          inputs[fullKey] = value;
        }
      }
    };

    serializeInputDefs(allInputDefs);

    // Preserve dynamic/autogrow connected inputs (e.g. COMFY_AUTOGROW_V3 slots like image_1, image_2, image_5_1)
    for (const [connName, connVal] of Object.entries(connectedInputs)) {
      if (!Object.prototype.hasOwnProperty.call(inputs, connName)) {
        inputs[connName] = connVal;
      }
    }

    prompt[nodeId] = { class_type: classType, inputs };
  }

  normalizeLoadImageInputs(prompt);
  return { prompt, seedUpdates, skippedNodes, imageNodeId, imageInputName, outputNodeId };
}

/**
 * Replace PS Bridge pseudo-nodes or inject uploaded images into LoadImage / LoadImageMask nodes.
 * When `primaryImageNodeId` is specified (e.g. PSCT V2 start node or `main` node),
 * `fallbackImageName` is directed exclusively to that start node so reference LoadImage nodes stay intact.
 */
export function injectUploadedImagesIntoPrompt(
  prompt,
  {
    boundUploads = {},
    fallbackImageName = "",
    fallbackMaskName = "",
    primaryImageNodeId = "",
    primaryImageInput = "image",
    fallbackImageTargets = []
  } = {}
) {
  const injectedNodes = [];
  const boundNodeIds = new Set();

  for (const [paramKey, uploadedName] of Object.entries(boundUploads || {})) {
    if (!uploadedName) continue;
    const dotAt = paramKey.lastIndexOf(".");
    const nodeId = dotAt > 0 ? paramKey.slice(0, dotAt) : paramKey;
    const widgetName = dotAt > 0 ? paramKey.slice(dotAt + 1) : "image";
    const node = prompt && prompt[nodeId];
    if (!node || !node.inputs) continue;

    if (node.class_type === "PS Bridge Load Image" || node.class_type === "PS Bridge Load Image Mask") {
      const isMask = node.class_type === "PS Bridge Load Image Mask";
      const channel = node.inputs.channel || "alpha";
      node.class_type = isMask ? "LoadImageMask" : "LoadImage";
      node.inputs = isMask ? { image: uploadedName, channel } : { image: uploadedName };
    } else {
      node.inputs[widgetName] = uploadedName;
    }
    boundNodeIds.add(nodeId);
    injectedNodes.push(nodeId);
  }

  const targetMainId = String(primaryImageNodeId || "").trim();
  const hasDesignatedMain = Boolean(targetMainId && prompt && prompt[targetMainId]);

  if (hasDesignatedMain && fallbackImageName && !boundNodeIds.has(targetMainId)) {
    const mainNode = prompt[targetMainId];
    if (mainNode && mainNode.inputs) {
      if (mainNode.class_type === "PS Bridge Load Image") {
        mainNode.class_type = "LoadImage";
        mainNode.inputs = { image: fallbackImageName };
      } else {
        mainNode.inputs[primaryImageInput || "image"] = fallbackImageName;
      }
      boundNodeIds.add(targetMainId);
      injectedNodes.push(targetMainId);
    }
  }

  // Inject into any detected image-upload targets (including custom LoadImage / image_upload: true nodes)
  if (Array.isArray(fallbackImageTargets) && fallbackImageTargets.length > 0) {
    for (const target of fallbackImageTargets) {
      if (!target || !target.nodeId) continue;
      const nodeId = String(target.nodeId);
      if (boundNodeIds.has(nodeId)) continue;
      const node = prompt && prompt[nodeId];
      if (!node || !node.inputs) continue;
      const widgetName = String(target.widgetName || "image");
      if (target.isMask) {
        const nameToUse = fallbackMaskName || fallbackImageName;
        if (!nameToUse) continue;
        if (node.class_type === "PS Bridge Load Image Mask") {
          const channel = node.inputs.channel || "alpha";
          node.class_type = "LoadImageMask";
          node.inputs = { image: nameToUse, channel };
        } else {
          node.inputs[widgetName] = nameToUse;
        }
        boundNodeIds.add(nodeId);
        injectedNodes.push(nodeId);
      } else if (!hasDesignatedMain && fallbackImageName) {
        if (node.class_type === "PS Bridge Load Image") {
          node.class_type = "LoadImage";
          node.inputs = { image: fallbackImageName };
        } else {
          node.inputs[widgetName] = fallbackImageName;
        }
        boundNodeIds.add(nodeId);
        injectedNodes.push(nodeId);
      }
    }
  }

  for (const nodeId of Object.keys(prompt || {})) {
    const node = prompt[nodeId];
    if (!node || !node.inputs) continue;

    if (boundNodeIds.has(nodeId)) continue;

    if (node.class_type === "PS Bridge Load Image Mask" || node.class_type === "LoadImageMask") {
      const nameToUse = fallbackMaskName || fallbackImageName;
      if (!nameToUse) continue;
      if (node.class_type === "PS Bridge Load Image Mask") {
        const channel = node.inputs.channel || "alpha";
        node.class_type = "LoadImageMask";
        node.inputs = { image: nameToUse, channel };
      } else {
        node.inputs.image = nameToUse;
      }
      injectedNodes.push(nodeId);
    } else if (!hasDesignatedMain && (node.class_type === "PS Bridge Load Image" || node.class_type === "LoadImage")) {
      if (!fallbackImageName) continue;
      if (node.class_type === "PS Bridge Load Image") {
        node.class_type = "LoadImage";
        node.inputs = { image: fallbackImageName };
      } else {
        node.inputs.image = fallbackImageName;
      }
      injectedNodes.push(nodeId);
    }
  }

  normalizeLoadImageInputs(prompt);
  return injectedNodes;
}

const NON_PROMPT_NODE_TYPE_RE =
  /saveimage|previewimage|saveanimated|savevideo|checkpoint|unetloader|diffusionmodel|vaeloader|cliploader|loraloader|ksampler|samplercustom|controlnetloader|upscalemodel|loadimage|ps\s*bridge.*image|image\s*loader|image\s*saver|save\s*text|\bnote$|\bmarkdownnote$/i;

const NON_PROMPT_STRING_WIDGET_RE =
  /^(?:filename_prefix|file_?name|file_?path|output_?path|output_?dir|folder|directory|subfolder|save_?path|path|url|uri|endpoint|api_?key|token|model_?name|ckpt_?name|lora_?name|vae_?name|clip_?name\d*|control_?net_?name|image|mask|channel|delimiter|separator|sep|prefix|suffix|find|replace|regex|pattern|format|extension|ext|color|hex|font|font_?name|align|mode|method|type|seed|control_after_generate)$/i;

const PROMPT_NODE_HINT_RE =
  /cliptextencode|textencode|prompt|positive|negative|caption|textmultiline|string.*multiline|stringconstant|stringliteral|primitivestring|textbox|simpletext|showtext|wildcard|\bcr[\s_-]*(?:text|prompt|string|multiline|simple\s*text|combine\s*prompt|input\s*text)|cr[\s_-]*(?:文本|提示词|字符|多行)|(?:^|[\s_-])(?:string|text)(?:$|[\s_-])|提示词|文本输入|字符输入|描述/i;

const PROMPT_WIDGET_NAME_RE =
  /^(?:prompt|positive|negative|caption|text|text_g|text_l|text_positive|text_negative|text_a|text_b|text1|text2|t5xxl|clip_l|clip_g|string|str|string_a|string_b|multiline_text|prompt_text|input_text|system_prompt|user_prompt|wildcard_text|populated_text)$/i;

const PROMPT_CONSUMER_TYPE_RE =
  /cliptextencode|textencode|prompt|conditioning|wildcard|stringconcat|textconcat|combine.*prompt|combine.*text|\bcr[\s_-]*(?:combine|prompt|text|string)/i;

const PROMPT_CONSUMER_INPUT_RE =
  /^(?:prompt|positive|negative|caption|text|text_g|text_l|text_positive|text_negative|text_a|text_b|text1|text2|t5xxl|clip_l|clip_g|string|str|string_a|string_b|part1|part2|part3|part4|multiline_text|prompt_text|input_text|system_prompt|user_prompt)$/i;

function isStringLikeLinkType(type) {
  const t = String(type || "").trim().toUpperCase();
  return !t || t === "*" || t === "STRING" || t === "TEXT";
}

function collectPromptSourceNodeIdsFromLiteGraph(workflow) {
  const promptSources = new Set();
  if (!workflow || !Array.isArray(workflow.nodes) || !Array.isArray(workflow.links)) return promptSources;

  const nodeById = new Map();
  for (const node of workflow.nodes) {
    if (node && node.id !== undefined) nodeById.set(String(node.id), node);
  }
  const linkById = new Map();
  for (const link of workflow.links) {
    if (Array.isArray(link) && link.length >= 5) {
      linkById.set(link[0], {
        originId: String(link[1]),
        originSlot: link[2],
        targetId: String(link[3]),
        targetSlot: link[4],
        type: link[5]
      });
    }
  }

  const queue = [];
  const visited = new Set();
  const enqueueUpstream = (originId) => {
    const id = String(originId);
    if (!id || visited.has(id)) return;
    const node = nodeById.get(id);
    if (!node || node.mode === 2) return;
    visited.add(id);
    if (
      (!isFrontendOnlyNodeType(node.type) || /^PrimitiveString(?:Multiline)?$/i.test(String(node.type || ""))) &&
      !NON_PROMPT_NODE_TYPE_RE.test(String(node.type || "").toLowerCase())
    ) {
      promptSources.add(id);
    }
    queue.push(node);
  };

  for (const node of workflow.nodes) {
    if (!node || typeof node !== "object" || node.mode === 2 || !Array.isArray(node.inputs)) continue;
    const typeText = String(node.type || "").toLowerCase();
    const titleText = String(node.title || "").toLowerCase();
    const isConsumerNode = PROMPT_CONSUMER_TYPE_RE.test(`${typeText} ${titleText}`);
    for (const inp of node.inputs) {
      if (!inp || inp.link == null) continue;
      const link = linkById.get(inp.link);
      if (!link) continue;
      const inputName = String(inp.name || "").trim();
      const inputType = inp.type || link.type;
      if (!isStringLikeLinkType(inputType)) continue;
      if (isConsumerNode || PROMPT_CONSUMER_INPUT_RE.test(inputName)) {
        enqueueUpstream(link.originId);
      }
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || !Array.isArray(current.inputs)) continue;
    for (const inp of current.inputs) {
      if (!inp || inp.link == null) continue;
      const link = linkById.get(inp.link);
      if (!link) continue;
      const inputType = inp.type || link.type;
      if (isStringLikeLinkType(inputType)) {
        enqueueUpstream(link.originId);
      }
    }
  }

  return promptSources;
}

function collectPromptSourceNodeIdsFromApiPrompt(workflow) {
  const promptSources = new Set();
  if (!workflow || typeof workflow !== "object" || Array.isArray(workflow.nodes)) return promptSources;

  const queue = [];
  const visited = new Set();
  const enqueueUpstream = (originId) => {
    const id = String(originId);
    if (!id || visited.has(id)) return;
    const node = workflow[id];
    if (!node || typeof node !== "object" || !node.class_type) return;
    visited.add(id);
    if (
      (!isFrontendOnlyNodeType(node.class_type) || /^PrimitiveString(?:Multiline)?$/i.test(String(node.class_type || ""))) &&
      !NON_PROMPT_NODE_TYPE_RE.test(String(node.class_type || "").toLowerCase())
    ) {
      promptSources.add(id);
    }
    queue.push(node);
  };

  const isConnTuple = (val) =>
    Array.isArray(val) &&
    val.length === 2 &&
    (typeof val[0] === "string" || typeof val[0] === "number") &&
    typeof val[1] === "number";

  for (const node of Object.values(workflow)) {
    if (!node || typeof node !== "object" || !node.class_type || !node.inputs || typeof node.inputs !== "object") continue;
    const typeText = String(node.class_type || "").toLowerCase();
    const titleText = String((node._meta && node._meta.title) || node.title || "").toLowerCase();
    const isConsumerNode = PROMPT_CONSUMER_TYPE_RE.test(`${typeText} ${titleText}`);
    for (const [inputName, value] of Object.entries(node.inputs)) {
      if (!isConnTuple(value)) continue;
      if (PROMPT_CONSUMER_INPUT_RE.test(inputName) || (isConsumerNode && !/^(?:clip|model|vae|image|images|mask|latent|samples|conditioning|control_net)$/i.test(inputName))) {
        enqueueUpstream(value[0]);
      }
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || !current.inputs || typeof current.inputs !== "object") continue;
    for (const [inputName, value] of Object.entries(current.inputs)) {
      if (!isConnTuple(value)) continue;
      if (PROMPT_CONSUMER_INPUT_RE.test(inputName) || !/^(?:clip|model|vae|image|images|mask|latent|samples|conditioning|control_net)$/i.test(inputName)) {
        enqueueUpstream(value[0]);
      }
    }
  }

  return promptSources;
}

export function isComfyPromptWidget(node, widget) {
  if (!widget || widget.isConnected || widget.isImageInput || widget.isMaskInput) return false;
  if (widget.widgetType !== "STRING") return false;
  const typeText = String((node && (node.type || node.class_type)) || "").toLowerCase();
  if (NON_PROMPT_NODE_TYPE_RE.test(typeText)) return false;
  const widgetName = String(widget.name || "").trim();
  if (NON_PROMPT_STRING_WIDGET_RE.test(widgetName)) return false;
  if (widget.config && widget.config.multiline) return true;
  if (node && node.isPromptSource === true) return true;
  if (PROMPT_WIDGET_NAME_RE.test(widgetName)) return true;
  const titleText = String((node && (node.title || node.name)) || "").toLowerCase();
  return PROMPT_NODE_HINT_RE.test(`${typeText} ${titleText}`);
}

export function isComfyPromptNode(node) {
  if (!node || typeof node !== "object") return false;
  const editableWidgets = (Array.isArray(node.widgets) ? node.widgets : []).filter((w) => w && !w.isConnected);
  if (editableWidgets.length === 0) return false;
  const typeText = String(node.type || node.class_type || "").toLowerCase();
  if (NON_PROMPT_NODE_TYPE_RE.test(typeText)) return false;
  if (node.isPromptSource === true && editableWidgets.some((w) => w.widgetType === "STRING" && !w.isImageInput && !w.isMaskInput)) {
    return true;
  }
  return editableWidgets.some((w) => isComfyPromptWidget(node, w));
}

/**
 * Smart priority classification for ComfyUI nodes.
 * Returns a non-negative rank for key user-facing input nodes, or -1 for secondary nodes.
 */
export function classifyComfyNodePriority(node) {
  if (!node || typeof node !== "object") return -1;
  const editableWidgets = (Array.isArray(node.widgets) ? node.widgets : []).filter((w) => w && !w.isConnected);
  if (editableWidgets.length === 0) return -1;

  if (node.isPsctMain) return 0;
  if (node.isPsctExposed) return 1;
  if (node.hasAt37Tag) return 2;

  const typeText = String(node.type || node.class_type || "").toLowerCase();
  const titleText = String(node.title || node.name || "").toLowerCase();
  const widgetNames = editableWidgets.map((w) => String(w.name || "").toLowerCase()).join(" ");
  const text = `${typeText} ${titleText} ${widgetNames}`;

  if (editableWidgets.some((w) => w.isMaskInput) || (/loadimage|ps\s*bridge.*image|image\s*loader/.test(text) && /mask/.test(text))) {
    return 0;
  }
  if (editableWidgets.some((w) => w.isImageInput) || /loadimage|ps\s*bridge.*image|image\s*loader/.test(text)) {
    return 1;
  }
  if (isComfyPromptNode(node) || /cliptextencode|textencode|prompt|positive|negative|caption|textmultiline|string.*multiline/.test(text)) {
    return 10;
  }
  if (
    /emptylatent|latentimage|sd3latent|empty.*latent|imageresize|imagescale|repaint|aspect.?ratio|resolution|dimensions|megapixel/.test(text) ||
    (/\bwidth\b/.test(widgetNames) && /\bheight\b/.test(widgetNames)) ||
    /\b(aspect_ratio|ratio|resolution|megapixels|min_long_side|max_long_side)\b/.test(widgetNames)
  ) {
    return 15;
  }
  if (/ksampler|samplercustom|sampler|scheduler|fluxguidance|cfgguider|basicscheduler|randomnoise/.test(text) || /\b(seed|noise_seed|steps|cfg|denoise|guidance)\b/.test(widgetNames)) {
    return 20;
  }
  if (/checkpoint|unetloader|diffusionmodel|vaeloader|cliploader|loraloader|controlnet|ipadapter|upscalemodel|colorrepair/.test(text)) {
    return 40;
  }
  return -1;
}

/**
 * Determine whether a ComfyUI node should be expanded by default in the side panel.
 * Only core user-facing inputs (input images/masks, prompts, aspect ratio, resolution/dimensions)
 * stay expanded by default; model loaders, samplers, save nodes, and misc controls default to collapsed.
 */
export function isComfyCoreExpandedNode(node) {
  if (!node || typeof node !== "object") return false;
  const editableWidgets = (Array.isArray(node.widgets) ? node.widgets : []).filter((w) => w && !w.isConnected);
  if (editableWidgets.length === 0) return false;

  if (node.isPsctMain || node.hasAt37Tag) return true;

  const typeText = String(node.type || node.class_type || "").toLowerCase();
  const titleText = String(node.title || node.name || "").toLowerCase();
  const widgetNames = editableWidgets.map((w) => String(w.name || "").toLowerCase()).join(" ");
  const text = `${typeText} ${titleText}`;

  // 1. Input images & masks
  if (
    editableWidgets.some((w) => w.isImageInput || w.isMaskInput) ||
    /loadimage|ps\s*bridge.*image|image\s*loader|load.*mask/.test(text)
  ) {
    return true;
  }

  // Exclude explicit save/model/sampler nodes from accidentally matching prompt/dimension heuristics
  const isLoaderOrSamplerOrSave =
    /saveimage|previewimage|saveanimated|checkpoint|unetloader|diffusionmodel|vaeloader|cliploader|loraloader|ksampler|samplercustom|controlnetloader|upscalemodel/.test(
      typeText
    );
  if (isLoaderOrSamplerOrSave) return false;

  // 2. Prompts & standalone/multiline text inputs (including CR Text / CR-文本 / String nodes)
  if (
    isComfyPromptNode(node) ||
    /cliptextencode|textencode|prompt|positive|negative|caption|textmultiline|string.*multiline|提示词|描述/.test(text)
  ) {
    return true;
  }

  // 3. Aspect ratio, resolution & canvas dimensions
  if (
    /emptylatent|latentimage|sd3latent|empty.*latent|imageresize|imagescale|repaint.?size|aspect.?ratio|resolution|dimensions|megapixel|比例|分辨率|尺寸/.test(
      text
    ) ||
    (/\bwidth\b/.test(widgetNames) && /\bheight\b/.test(widgetNames)) ||
    /\b(aspect_ratio|ratio|resolution|megapixels|min_long_side|max_long_side|output_size|image_size)\b/.test(widgetNames)
  ) {
    return true;
  }

  return false;
}

export function getFriendlyComfyNodeTitle(node) {
  if (!node || typeof node !== "object") return "节点参数";
  const rawTitle = String(node.title || "").replace(AT37_PREFIX, "").trim();
  const type = String(node.type || node.class_type || "").trim();
  const opaque = !rawTitle || /^(?:node\s*)?\d+$/i.test(rawTitle) || /^[0-9a-f]{16,}$/i.test(rawTitle);
  // If the workflow author gave a meaningful custom title different from the raw class name, keep it!
  if (rawTitle && !opaque && rawTitle.toLowerCase() !== type.toLowerCase()) {
    return rawTitle;
  }
  const text = `${rawTitle} ${type}`.toLowerCase();
  if (/loadimagemask|ps\s*bridge.*mask/.test(text)) return "输入蒙版";
  if (/loadimage|ps\s*bridge.*image/.test(text)) return "输入图像";
  if (/negative/.test(text)) return "反向提示词";
  if (/cliptextencode|textencode/.test(text)) return "提示词";
  if (/ksampler|samplercustom/.test(text)) return "采样器";
  if (/emptylatent|latentimage/.test(text)) return "画布尺寸";
  if (/loraloader/.test(text)) return "LoRA 模型";
  if (/checkpoint|unetloader|diffusionmodel/.test(text)) return "主模型";
  if (/controlnet/.test(text)) return "ControlNet";
  if (/tiheavencolorrepair/.test(text)) return "颜色修复";
  if (/tiheavenrepaintsize/.test(text)) return "重绘尺寸";
  return rawTitle || type || "节点参数";
}

/**
 * Group server + PSCT V2 + local workflows into structured category tabs.
 */
export function groupWorkflowsByCategory(serverWorkflows = [], localWorkflows = [], psctCategories = null) {
  const categoryMap = new Map();
  const ensureCat = (name) => {
    const key = String(name || "默认").trim() || "默认";
    if (!categoryMap.has(key)) categoryMap.set(key, []);
    return categoryMap.get(key);
  };

  if (Array.isArray(psctCategories) && psctCategories.length > 0) {
    for (const cat of psctCategories) {
      if (!cat || !cat.name) continue;
      const bucket = ensureCat(cat.name);
      for (const wf of Array.isArray(cat.workflows) ? cat.workflows : []) {
        if (!wf || !wf.name) continue;
        bucket.push({
          key: `psct:${cat.name}/${wf.name}`,
          name: String(wf.displayName || wf.name),
          rawName: String(wf.name),
          category: String(cat.name),
          path: `${cat.name}/${wf.name}`,
          source: "psct",
          hasApi: Boolean(wf.hasApi),
          stale: Boolean(wf.stale),
          tip: String(wf.tip || ""),
          workflowKey: String(wf.key || "")
        });
      }
    }
  }

  for (const wf of Array.isArray(serverWorkflows) ? serverWorkflows : []) {
    if (!wf || !wf.path) continue;
    // Skip PSCT V2 internal folder if PSCT categories already listed them
    if (Array.isArray(psctCategories) && psctCategories.length > 0 && /^Ps-Comfy-TiHeaveN-V2\//i.test(wf.path)) {
      continue;
    }
    const cleanPath = String(wf.path).replace(/\\/g, "/");
    const slashIdx = cleanPath.indexOf("/");
    const category = slashIdx > 0 ? cleanPath.slice(0, slashIdx) : "默认";
    const displayName = slashIdx > 0
      ? cleanPath.slice(slashIdx + 1).replace(/\.json$/i, "")
      : String(wf.name || cleanPath).replace(/\.json$/i, "");
    ensureCat(category).push({
      key: `server:${wf.path}`,
      name: displayName,
      rawName: String(wf.name || displayName),
      category,
      path: wf.path,
      source: "server",
      hasApi: false,
      stale: false,
      tip: "",
      workflowKey: ""
    });
  }

  if (Array.isArray(localWorkflows) && localWorkflows.length > 0) {
    const localBucket = ensureCat("本地导入");
    for (const wf of localWorkflows) {
      if (!wf || !wf.key) continue;
      localBucket.push({
        key: String(wf.key),
        name: String(wf.name || "本地工作流"),
        rawName: String(wf.name || "本地工作流"),
        category: "本地导入",
        path: String(wf.key),
        source: "local",
        hasApi: isPsctV2Workflow(wf.workflow),
        stale: false,
        tip: isPsctV2Workflow(wf.workflow) ? String(wf.workflow.meta?.workflow?.tip || "") : "",
        workflowKey: isPsctV2Workflow(wf.workflow) ? String(wf.workflow.meta?.key || "") : ""
      });
    }
  }

  const ordered = [];
  if (categoryMap.has("默认")) {
    ordered.push({ name: "默认", workflows: categoryMap.get("默认") });
  }
  for (const [name, list] of categoryMap.entries()) {
    if (name === "默认" || name === "本地导入") continue;
    ordered.push({ name, workflows: list });
  }
  if (categoryMap.has("本地导入")) {
    ordered.push({ name: "本地导入", workflows: categoryMap.get("本地导入") });
  }
  return ordered;
}

/**
 * Extract output images from a ComfyUI `/history/{prompt_id}` entry.
 * Prioritizes designated `outputNodeId` (PSCT V2 end node) when provided,
 * then `type === "output"` (SaveImage) over `type === "temp"` (PreviewImage)
 * unless `includeTemp` is true or no `output` images exist.
 */
export function extractComfyOutputImages(historyEntry, options = {}) {
  const includeTemp = options && options.includeTemp === true;
  const outputNodeId = String((options && options.outputNodeId) || "").trim();
  if (!historyEntry || typeof historyEntry !== "object" || !historyEntry.outputs) return [];

  const NON_IMAGE_EXT_RE = /\.(?:mp4|webm|mkv|mov|avi|flv|wmv|mp3|wav|flac|ogg|m4a|aac|txt|json|csv|zip|pdf|glb|obj)$/i;
  const OUTPUT_LIST_KEYS = ["images", "gifs", "webp", "png", "jpg", "jpeg", "avif", "previews"];

  const collectFromOutput = (nodeId, output) => {
    const collected = [];
    const seen = new Set();
    if (!output || typeof output !== "object") return collected;

    const pushList = (list, defaultType = "output") => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (!item || typeof item !== "object" || !item.filename) continue;
        const filename = String(item.filename).trim();
        if (!filename || NON_IMAGE_EXT_RE.test(filename)) continue;
        const subfolder = String(item.subfolder || "");
        const type = String(item.type || defaultType || "output");
        const dedupKey = `${type}\0${subfolder}\0${filename}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        collected.push({
          filename,
          subfolder,
          type,
          nodeId: String(nodeId)
        });
      }
    };

    const scanContainer = (container) => {
      if (!container || typeof container !== "object") return;
      for (const key of OUTPUT_LIST_KEYS) {
        if (Array.isArray(container[key])) {
          pushList(container[key], key === "previews" ? "temp" : "output");
        }
      }
    };

    scanContainer(output);
    if (output.ui && typeof output.ui === "object") {
      scanContainer(output.ui);
    }
    return collected;
  };

  if (outputNodeId && historyEntry.outputs[outputNodeId]) {
    const designated = collectFromOutput(outputNodeId, historyEntry.outputs[outputNodeId]);
    if (designated.length > 0) return designated;
  }

  const savedOutputs = [];
  const tempOutputs = [];

  for (const [nodeId, output] of Object.entries(historyEntry.outputs)) {
    for (const normalized of collectFromOutput(nodeId, output)) {
      if (normalized.type === "temp") {
        tempOutputs.push(normalized);
      } else {
        savedOutputs.push(normalized);
      }
    }
  }

  if (includeTemp) return [...savedOutputs, ...tempOutputs];
  return savedOutputs.length > 0 ? savedOutputs : tempOutputs;
}

/**
 * Parse ComfyUI WebSocket binary preview frames:
 * - Event 1 (PREVIEW_IMAGE): [4B eventType=1][4B format: 1=JPEG, 2=PNG][image bytes]
 * - Event 4 (PREVIEW_IMAGE_WITH_METADATA): [4B eventType=4][4B metaLen][UTF-8 JSON meta][image bytes]
 * Returns `{ eventType, mimeType, bytes, metadata }` or `null`.
 */
export function parseComfyBinaryPreview(rawBuffer) {
  const bytes = rawBuffer instanceof Uint8Array
    ? rawBuffer
    : rawBuffer instanceof ArrayBuffer
      ? new Uint8Array(rawBuffer)
      : ArrayBuffer.isView(rawBuffer)
        ? new Uint8Array(rawBuffer.buffer, rawBuffer.byteOffset, rawBuffer.byteLength)
        : null;
  if (!bytes || bytes.byteLength < 12) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eventType = view.getUint32(0, false);

  const sniffMime = (slice, fallback = "image/jpeg") => {
    if (slice.length >= 4 && slice[0] === 0x89 && slice[1] === 0x50 && slice[2] === 0x4e && slice[3] === 0x47) {
      return "image/png";
    }
    if (slice.length >= 3 && slice[0] === 0xff && slice[1] === 0xd8 && slice[2] === 0xff) {
      return "image/jpeg";
    }
    if (
      slice.length >= 12 &&
      slice[0] === 0x52 && slice[1] === 0x49 && slice[2] === 0x46 && slice[3] === 0x46 &&
      slice[8] === 0x57 && slice[9] === 0x45 && slice[10] === 0x42 && slice[11] === 0x50
    ) {
      return "image/webp";
    }
    return fallback;
  };

  if (eventType === 1) {
    const formatCode = view.getUint32(4, false);
    const payload = bytes.subarray(8);
    if (payload.byteLength < 8) return null;
    const defaultMime = formatCode === 2 ? "image/png" : "image/jpeg";
    return {
      eventType: 1,
      mimeType: sniffMime(payload, defaultMime),
      bytes: payload,
      metadata: null
    };
  }

  if (eventType === 4) {
    const metaLen = view.getUint32(4, false);
    const payloadStart = 8 + metaLen;
    if (payloadStart >= bytes.byteLength) return null;
    let metadata = null;
    try {
      const metaSlice = bytes.subarray(8, payloadStart);
      const text = typeof TextDecoder === "function"
        ? new TextDecoder("utf-8").decode(metaSlice)
        : String.fromCharCode(...metaSlice);
      metadata = JSON.parse(text);
    } catch (_) {}
    const payload = bytes.subarray(payloadStart);
    if (payload.byteLength < 8) return null;
    const metaMime = metadata && typeof metadata.image_type === "string" && metadata.image_type.startsWith("image/")
      ? metadata.image_type
      : "image/jpeg";
    return {
      eventType: 4,
      mimeType: sniffMime(payload, metaMime),
      bytes: payload,
      metadata
    };
  }

  return null;
}

/**
 * Fast deterministic fingerprint for image byte deduplication (avoid re-uploading unchanged PS selections).
 */
export function computeBytesFingerprint(rawBytes) {
  const bytes = rawBytes instanceof Uint8Array
    ? rawBytes
    : rawBytes instanceof ArrayBuffer
      ? new Uint8Array(rawBytes)
      : new Uint8Array(0);
  const len = bytes.length;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  // For very large buffers (>2MB), stride densely while always hashing head & tail completely
  const stride = len > 2 * 1024 * 1024 ? Math.max(1, Math.floor(len / 524288)) : 1;
  for (let i = 0; i < len; i += stride) {
    const b = bytes[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= b ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  const tailStart = Math.max(0, len - 256);
  for (let i = tailStart; i < len; i += 1) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  return `${len}_${h1.toString(16).padStart(8, "0")}_${h2.toString(16).padStart(8, "0")}`;
}

/**
 * Format ComfyUI `/prompt` validation or execution errors into clear readable diagnostics.
 */
export function formatComfyPromptError(errorData, httpStatus = 400) {
  if (!errorData || typeof errorData !== "object") {
    return `ComfyUI 提交失败（HTTP ${httpStatus}）`;
  }
  const parts = [];
  if (errorData.error && typeof errorData.error === "object") {
    const msg = String(errorData.error.message || "").trim();
    const details = String(errorData.error.details || "").trim();
    if (msg) parts.push(details ? `${msg}: ${details}` : msg);
  } else if (typeof errorData.error === "string" && errorData.error.trim()) {
    parts.push(errorData.error.trim());
  }

  if (errorData.node_errors && typeof errorData.node_errors === "object") {
    for (const [nodeId, info] of Object.entries(errorData.node_errors)) {
      const classType = (info && info.class_type) || "Node";
      const errList = Array.isArray(info && info.errors) ? info.errors : [];
      const errMsgs = errList
        .map((e) => {
          const m = String((e && e.message) || "").trim();
          const d = String((e && e.details) || "").trim();
          return d ? `${m} (${d})` : m;
        })
        .filter(Boolean)
        .join("; ");
      if (errMsgs) parts.push(`[#${nodeId} ${classType}] ${errMsgs}`);
    }
  }

  return parts.length > 0
    ? `ComfyUI 工作流校验失败：${parts.join(" | ")}`
    : `ComfyUI 提交失败（HTTP ${httpStatus}）`;
}

/**
 * Extract embedded ComfyUI `workflow` or `prompt` JSON from a PNG ArrayBuffer/Uint8Array.
 * Supports standard uncompressed `tEXt` and `iTXt` chunks written by ComfyUI SaveImage.
 */
export function extractPngComfyWorkflow(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || 0);
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length < 16 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null;
  }

  const decoder = typeof TextDecoder === "function" ? new TextDecoder("utf-8") : null;
  const decodeUtf8 = (slice) => {
    if (decoder) return decoder.decode(slice);
    let out = "";
    for (let i = 0; i < slice.length; i += 1) out += String.fromCharCode(slice[i]);
    return out;
  };

  let workflowJson = null;
  let promptJson = null;
  let offset = 8;

  while (offset + 12 <= bytes.length) {
    const length =
      ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>> 0;
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > bytes.length) break;

    if (type === "tEXt" || type === "iTXt") {
      let sep = dataStart;
      while (sep < dataEnd && bytes[sep] !== 0) sep += 1;
      const keyword = decodeUtf8(bytes.subarray(dataStart, sep)).trim().toLowerCase();
      if (keyword === "workflow" || keyword === "prompt") {
        let textStart = sep + 1;
        let compressed = false;
        if (type === "iTXt") {
          // compressionFlag (1), compressionMethod (1), languageTag\0, translatedKeyword\0
          if (textStart + 2 <= dataEnd) {
            compressed = bytes[textStart] === 1;
            textStart += 2;
            while (textStart < dataEnd && bytes[textStart] !== 0) textStart += 1;
            textStart += 1;
            while (textStart < dataEnd && bytes[textStart] !== 0) textStart += 1;
            textStart += 1;
          }
        }
        if (!compressed && textStart < dataEnd) {
          const text = decodeUtf8(bytes.subarray(textStart, dataEnd));
          try {
            const parsed = JSON.parse(text);
            if (keyword === "workflow") workflowJson = parsed;
            else if (keyword === "prompt") promptJson = parsed;
          } catch (_) {}
        }
      }
    } else if (type === "IEND") {
      break;
    }

    offset = dataEnd + 4; // skip CRC
  }

  return workflowJson || promptJson || null;
}

export function detectWorkflowHasImageInputs(workflow, parsedNodes = null) {
  if (Array.isArray(parsedNodes) && parsedNodes.length > 0) {
    return parsedNodes.some((node) => Array.isArray(node.widgets) && node.widgets.some((w) => w && w.isImageInput));
  }
  if (!workflow || typeof workflow !== "object") return false;
  if (isPsctV2Workflow(workflow)) {
    const meta = workflow.meta || {};
    if (meta.imageNode && meta.imageNode.nodeId) return true;
    if (Array.isArray(meta.images) && meta.images.length > 0) return true;
    return Object.values(workflow.prompt || {}).some((n) => n && isLoadImageNodeType(n.class_type));
  }
  if (Array.isArray(workflow.nodes)) {
    return workflow.nodes.some((n) => n && n.mode !== 2 && n.mode !== 4 && isLoadImageNodeType(n.type));
  }
  return Object.values(workflow).some((n) => n && isLoadImageNodeType(n.class_type));
}
