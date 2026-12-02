export const DEFAULT_COMFYUI_URL = "http://127.0.0.1:8188";

export const SEED_CONTROL_VALUES = Object.freeze([
  "fixed",
  "randomize",
  "increment",
  "decrement"
]);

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
  if (path && !/\.json$/i.test(path)) {
    path += ".json";
  }
  return path;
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
    (Number.isFinite(Number(config.max)) && Number(config.max) > 281474976710656)
  );
}

export function classifyComfyInput(inputDef) {
  if (!Array.isArray(inputDef) || inputDef.length === 0) {
    return { widgetType: "CONNECTED", config: {} };
  }

  const firstElement = inputDef[0];
  const rawConfig = inputDef.length > 1 && inputDef[1] && typeof inputDef[1] === "object" ? inputDef[1] : {};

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

function getAllNodeInputDefs(nodeInfo) {
  const all = {};
  if (nodeInfo && nodeInfo.input) {
    if (nodeInfo.input.required && typeof nodeInfo.input.required === "object") {
      Object.assign(all, nodeInfo.input.required);
    }
    if (nodeInfo.input.optional && typeof nodeInfo.input.optional === "object") {
      Object.assign(all, nodeInfo.input.optional);
    }
  }
  return all;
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
 * Parse a ComfyUI LiteGraph workflow OR API Prompt JSON into structured editable nodes.
 */
export function parseWorkflowWidgets(workflow, objectInfo = null) {
  if (!workflow || typeof workflow !== "object") return [];

  // 1. API Prompt format: { "3": { class_type, inputs: {...} } }
  if (!Array.isArray(workflow.nodes)) {
    const apiResult = [];
    for (const nodeId of Object.keys(workflow)) {
      const node = workflow[nodeId];
      if (!node || typeof node !== "object" || !node.class_type || !node.inputs || typeof node.inputs !== "object") {
        continue;
      }
      const classType = String(node.class_type);
      if (isFrontendOnlyNodeType(classType)) continue;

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
    if (!classType || isFrontendOnlyNodeType(classType)) continue;
    // Skip muted (mode === 2) and bypassed (mode === 4) nodes from active UI controls
    if (node.mode === 2 || node.mode === 4) continue;

    const nodeId = String(node.id);
    const rawTitle =
      node.title || (node.properties && node.properties.title) || (node._meta && node._meta.title) || classType;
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

      if (widgets.length > 0) {
        result.push({
          id: nodeId,
          nodeId,
          title: meta.displayTitle,
          rawTitle: String(rawTitle || ""),
          type: classType,
          hasAt37Tag: meta.hasAt37Tag,
          sortOrder: meta.sortOrder,
          widgets,
          connectedInputs,
          _isUnknown: true
        });
      }
      continue;
    }

    // Known node type using object_info
    const allInputs = getAllNodeInputDefs(nodeInfo);
    const arrValues = Array.isArray(widgetValues) ? widgetValues : [];
    let widgetValueIndex = 0;

    for (const [inputName, inputDef] of Object.entries(allInputs)) {
      const { widgetType, config, typeName, isImageUpload } = classifyComfyInput(inputDef);

      if (widgetType === "CONNECTED") {
        if (connectedInputNames.has(inputName)) {
          widgets.push({
            name: inputName,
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

      const isConnected = connectedInputNames.has(inputName);
      let currentValue = config.default;
      if (objWidgetValues && Object.prototype.hasOwnProperty.call(widgetValues, inputName)) {
        currentValue = widgetValues[inputName];
      } else if (!objWidgetValues) {
        if (widgetValueIndex < arrValues.length) {
          currentValue = arrValues[widgetValueIndex];
        }
        widgetValueIndex += 1;
      }

      const isImage = Boolean(isImageUpload || isLikelyImageWidget(classType, inputName, config));
      const isMask = isImage && isMaskImageNodeType(classType);
      const seedLike = isSeedLikeInt(inputName, inputDef);

      widgets.push({
        name: inputName,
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
          widgetValueIndex < arrValues.length &&
          typeof arrValues[widgetValueIndex] === "string" &&
          SEED_CONTROL_SET.has(arrValues[widgetValueIndex])
        ) {
          widgets.push({
            name: "control_after_generate",
            widgetType: "COMBO",
            config: { options: [...SEED_CONTROL_VALUES] },
            value: arrValues[widgetValueIndex],
            isConnected: false,
            isImageInput: false,
            isMaskInput: false,
            isSeed: false
          });
          widgetValueIndex += 1;
        }
      }
    }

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

    if (widgets.length > 0) {
      result.push({
        id: nodeId,
        nodeId,
        title: meta.displayTitle,
        rawTitle: String(rawTitle || ""),
        type: classType,
        hasAt37Tag: meta.hasAt37Tag,
        sortOrder: meta.sortOrder,
        widgets,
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

/**
 * Convert LiteGraph workflow or API Prompt JSON + user edits into a ComfyUI API prompt.
 * Returns { prompt, seedUpdates, skippedNodes }.
 */
export function convertToApiPrompt(workflow, objectInfo = {}, editedValues = {}) {
  if (!workflow || typeof workflow !== "object") {
    throw new Error("工作流数据为空或格式不正确");
  }
  const safeEdits = editedValues && typeof editedValues === "object" ? editedValues : {};
  const seedUpdates = {};
  const skippedNodes = [];

  // 1. API Prompt format
  if (!Array.isArray(workflow.nodes)) {
    const apiPrompt = {};
    for (const nodeId of Object.keys(workflow)) {
      const node = workflow[nodeId];
      if (!node || typeof node !== "object" || !node.class_type) continue;
      if (isFrontendOnlyNodeType(node.class_type)) continue;

      const inputs = { ...(node.inputs || {}) };
      const info = objectInfo && objectInfo[node.class_type];
      const defs = getAllNodeInputDefs(info);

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

      apiPrompt[String(nodeId)] = {
        class_type: node.class_type,
        inputs
      };
    }

    if (Object.keys(apiPrompt).length === 0) {
      throw new Error("工作流格式不正确：未包含有效节点");
    }
    normalizeLoadImageInputs(apiPrompt);
    return { prompt: apiPrompt, seedUpdates, skippedNodes };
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
    if (!classType || isFrontendOnlyNodeType(classType)) continue;
    if (node.mode === 2 || node.mode === 4) continue;

    const nodeId = String(node.id);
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
          inputs[wName] = Object.prototype.hasOwnProperty.call(safeEdits, editKey) ? safeEdits[editKey] : val;
        }
      } else if (Array.isArray(widgetValues) && Array.isArray(node.widgets)) {
        node.widgets.forEach((w, idx) => {
          if (!w || !w.name || Object.prototype.hasOwnProperty.call(connectedInputs, w.name)) return;
          const editKey = `${nodeId}.${w.name}`;
          const val = Object.prototype.hasOwnProperty.call(safeEdits, editKey)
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
    let widgetValueIndex = 0;

    for (const [inputName, inputDef] of Object.entries(allInputDefs)) {
      const { widgetType } = classifyComfyInput(inputDef);

      if (widgetType === "CONNECTED") {
        if (Object.prototype.hasOwnProperty.call(connectedInputs, inputName)) {
          inputs[inputName] = connectedInputs[inputName];
        } else if (isLoadImageNodeType(classType) && Object.prototype.hasOwnProperty.call(safeEdits, `${nodeId}.${inputName}`)) {
          inputs[inputName] = safeEdits[`${nodeId}.${inputName}`];
        }
        continue;
      }

      const seedLike = isSeedLikeInt(inputName, inputDef);
      let origVal;
      let workflowSeedControl;

      if (objWidgetValues) {
        origVal = Object.prototype.hasOwnProperty.call(widgetValues, inputName) ? widgetValues[inputName] : undefined;
        if (seedLike && typeof widgetValues.control_after_generate === "string" && SEED_CONTROL_SET.has(widgetValues.control_after_generate)) {
          workflowSeedControl = widgetValues.control_after_generate;
        }
      } else {
        origVal = widgetValueIndex < arrValues.length ? arrValues[widgetValueIndex] : undefined;
        widgetValueIndex += 1;
        if (
          seedLike &&
          widgetValueIndex < arrValues.length &&
          typeof arrValues[widgetValueIndex] === "string" &&
          SEED_CONTROL_SET.has(arrValues[widgetValueIndex])
        ) {
          workflowSeedControl = arrValues[widgetValueIndex];
          widgetValueIndex += 1;
        }
      }

      if (Object.prototype.hasOwnProperty.call(connectedInputs, inputName)) {
        const editKey = `${nodeId}.${inputName}`;
        if (isLoadImageNodeType(classType) && Object.prototype.hasOwnProperty.call(safeEdits, editKey)) {
          inputs[inputName] = safeEdits[editKey];
        } else {
          inputs[inputName] = connectedInputs[inputName];
        }
        continue;
      }

      const editKey = `${nodeId}.${inputName}`;
      let value = Object.prototype.hasOwnProperty.call(safeEdits, editKey)
        ? coerceEditedValue(safeEdits[editKey], widgetType, origVal)
        : origVal;

      if (value !== undefined) {
        if (seedLike) {
          const controlKey = `${nodeId}.control_after_generate`;
          const controlMode = Object.prototype.hasOwnProperty.call(safeEdits, controlKey)
            ? safeEdits[controlKey]
            : workflowSeedControl;
          if (controlMode && controlMode !== "fixed") {
            value = applySeedControl(value, controlMode, inputDef);
            seedUpdates[editKey] = value;
          }
        }
        inputs[inputName] = value;
      }
    }

    prompt[nodeId] = { class_type: classType, inputs };
  }

  normalizeLoadImageInputs(prompt);
  return { prompt, seedUpdates, skippedNodes };
}

/**
 * Replace PS Bridge pseudo-nodes or inject uploaded images into LoadImage / LoadImageMask nodes.
 */
export function injectUploadedImagesIntoPrompt(prompt, { boundUploads = {}, fallbackImageName = "", fallbackMaskName = "" } = {}) {
  const injectedNodes = [];
  const boundNodeIds = new Set();

  for (const [paramKey, uploadedName] of Object.entries(boundUploads || {})) {
    if (!uploadedName) continue;
    const dotAt = paramKey.indexOf(".");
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
    } else if (node.class_type === "PS Bridge Load Image" || node.class_type === "LoadImage") {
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

/**
 * Smart priority classification for ComfyUI nodes.
 * Returns a non-negative rank for key user-facing input nodes, or -1 for secondary nodes.
 */
export function classifyComfyNodePriority(node) {
  if (!node || typeof node !== "object") return -1;
  const editableWidgets = (Array.isArray(node.widgets) ? node.widgets : []).filter((w) => w && !w.isConnected);
  if (editableWidgets.length === 0) return -1;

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
  if (/cliptextencode|textencode|prompt|positive|negative|caption|textmultiline|string.*multiline/.test(text)) {
    return 10;
  }
  if (/ksampler|samplercustom|sampler|scheduler|fluxguidance|cfgguider|basicscheduler|randomnoise/.test(text) || /\b(seed|noise_seed|steps|cfg|denoise|guidance)\b/.test(widgetNames)) {
    return 20;
  }
  if (/emptylatent|latentimage|sd3latent|empty.*latent|imageresize|imagescale/.test(text) || (/\bwidth\b/.test(widgetNames) && /\bheight\b/.test(widgetNames))) {
    return 30;
  }
  if (/checkpoint|unetloader|diffusionmodel|vaeloader|cliploader|loraloader|controlnet|ipadapter|upscalemodel/.test(text)) {
    return 40;
  }
  return -1;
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
  return rawTitle || type || "节点参数";
}

/**
 * Extract output images from a ComfyUI `/history/{prompt_id}` entry.
 * Prioritizes `type === "output"` (SaveImage) over `type === "temp"` (PreviewImage)
 * unless `includeTemp` is true or no `output` images exist.
 */
export function extractComfyOutputImages(historyEntry, options = {}) {
  const includeTemp = options && options.includeTemp === true;
  if (!historyEntry || typeof historyEntry !== "object" || !historyEntry.outputs) return [];

  const savedOutputs = [];
  const tempOutputs = [];

  for (const [nodeId, output] of Object.entries(historyEntry.outputs)) {
    if (!output || typeof output !== "object") continue;
    const lists = [];
    if (Array.isArray(output.images)) lists.push(output.images);
    if (Array.isArray(output.gifs)) lists.push(output.gifs);

    for (const list of lists) {
      for (const item of list) {
        if (!item || !item.filename) continue;
        const normalized = {
          filename: String(item.filename),
          subfolder: String(item.subfolder || ""),
          type: String(item.type || "output"),
          nodeId: String(nodeId)
        };
        if (normalized.type === "temp") {
          tempOutputs.push(normalized);
        } else {
          savedOutputs.push(normalized);
        }
      }
    }
  }

  if (includeTemp) return [...savedOutputs, ...tempOutputs];
  return savedOutputs.length > 0 ? savedOutputs : tempOutputs;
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
  if (Array.isArray(workflow.nodes)) {
    return workflow.nodes.some((n) => n && n.mode !== 2 && n.mode !== 4 && isLoadImageNodeType(n.type));
  }
  return Object.values(workflow).some((n) => n && isLoadImageNodeType(n.class_type));
}
