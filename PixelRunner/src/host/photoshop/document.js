import { checkedBatchPlay } from "./commands.js";
import { ensureDeps } from "./deps.js";

// All pixels crossing the Photoshop/WebView/remote-image boundary use this
// explicit interchange space.  Relying on the document's working space here
// makes wide-gamut documents look different once the bytes are decoded by a
// browser canvas or a remote service.
export const STANDARD_PIXEL_COLOR_SPACE = "RGB";
export const STANDARD_PIXEL_COLOR_PROFILE = "sRGB IEC61966-2.1";

function unwrapPhotoshopValue(value) {
  if (!value || typeof value !== "object") return value;
  return value._value ?? value.value ?? value.name ?? value;
}

function normalizeTextValue(value) {
  const unwrapped = unwrapPhotoshopValue(value);
  return String(unwrapped == null ? "" : unwrapped).trim();
}

export function toNumberValue(value) {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "object") {
    const nested = value._value ?? value.value;
    const result = Number(nested);
    return Number.isFinite(result) ? result : null;
  }
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

const channelDepths = ["ONE", "EIGHT", "SIXTEEN", "THIRTYTWO"];
const documentModes = ["RGB", "CMYK", "LAB", "GRAYSCALE", "BITMAP", "INDEXEDCOLOR", "MULTICHANNEL", "DUOTONE"];

function enumName(value, values, keys) {
  if (value == null || !values) return null;
  const raw = unwrapPhotoshopValue(value);
  return keys.find(key => values[key] != null && (value === values[key] || raw === values[key]));
}

export function normalizeBitsPerChannel(value, constants) {
  const text = enumName(value, constants?.BitsPerChannelType, channelDepths) || normalizeTextValue(value);
  if (!text) return "";
  const normalized = text.toUpperCase().replace(/^(?:.*\.)?BITSPERCHANNELTYPE\./, "")
    .replace(/[\s_-]+/g, "").replace(/^(8|16|32|1)(?:BITS?(?:\/CHANNEL)?|位)$/, "$1");
  if (normalized === "8" || normalized === "EIGHT") return "EIGHT";
  if (normalized === "16" || normalized === "SIXTEEN") return "SIXTEEN";
  if (normalized === "32" || normalized === "THIRTYTWO") return "THIRTYTWO";
  if (normalized === "1" || normalized === "ONE") return "ONE";
  return normalized;
}

export function getBitsPerChannelLabel(value) {
  const normalized = normalizeBitsPerChannel(value);
  if (normalized === "EIGHT") return "8 位";
  if (normalized === "SIXTEEN") return "16 位";
  if (normalized === "THIRTYTWO") return "32 位";
  if (normalized === "ONE") return "1 位";
  return normalizeTextValue(value);
}

export function normalizeDocumentMode(value, constants) {
  const name = enumName(value, constants?.DocumentMode, documentModes) || normalizeTextValue(value?._class ?? value);
  const normalized = name.toUpperCase().replace(/^(?:.*\.)?DOCUMENTMODE\./, "").replace(/[\s_-]+/g, "");
  if (!normalized) return "";
  if (normalized === "RGB" || normalized === "RGBMODE" || normalized.includes("RGBCOLOR")) return "RGB";
  if (normalized === "CMYK" || normalized === "CMYKMODE" || normalized.includes("CMYKCOLOR")) return "CMYK";
  if (normalized === "LAB" || normalized.includes("LABCOLOR")) return "LAB";
  if (normalized === "GRAYSCALE" || normalized.includes("GRAYSCALE")) return "GRAYSCALE";
  if (normalized === "BITMAP" || normalized.includes("BITMAP")) return "BITMAP";
  if (normalized === "INDEXEDCOLOR" || normalized.includes("INDEXED")) return "INDEXEDCOLOR";
  if (normalized === "MULTICHANNEL" || normalized.includes("MULTICHANNEL")) return "MULTICHANNEL";
  if (normalized === "DUOTONE" || normalized.includes("DUOTONE")) return "DUOTONE";
  return normalized;
}

export function getDocumentInfo(doc, constants) {
  if (!doc) {
    return {
      ok: false,
      hasActiveDocument: false
    };
  }

  const metadataErrors = [];
  const read = (name) => {
    try {
      return doc[name];
    } catch (error) {
      metadataErrors.push(`${name}: ${String(error && error.message || error)}`);
      return null;
    }
  };
  const mode = read("mode");
  const bitsPerChannel = normalizeBitsPerChannel(read("bitsPerChannel"), constants);
  const colorProfileName = read("colorProfileName");
  const colorProfileType = read("colorProfileType");
  if (metadataErrors.length) {
    console.warn("[PixelRunner/Photoshop] document metadata unavailable", JSON.stringify({ documentId: Number(doc.id) || 0, errors: metadataErrors }));
  }

  return {
    ok: true,
    hasActiveDocument: true,
    documentId: Number(doc.id) || 0,
    title: String(doc.title || doc.name || "Untitled"),
    width: toNumberValue(doc.width),
    height: toNumberValue(doc.height),
    resolution: toNumberValue(doc.resolution),
    bitsPerChannel,
    bitsPerChannelLabel: getBitsPerChannelLabel(bitsPerChannel),
    mode: normalizeDocumentMode(mode, constants),
    colorProfileName: normalizeTextValue(colorProfileName),
    colorProfileType: normalizeTextValue(colorProfileType),
    metadataErrors,
    selectionBounds: getSelectionBounds(doc)
  };
}

// Only query unresolved fields. Converted preview pixels do not describe the source document.
export async function resolveDocumentFormat(info, action) {
  const missing = [];
  if (!documentModes.includes(info.mode)) missing.push("mode");
  if (!channelDepths.includes(info.bitsPerChannel)) missing.push("depth");
  if (!missing.length) return true;
  try {
    const replies = await checkedBatchPlay(action, missing.map(property => ({
      _obj: "get",
      _target: [{ _property: property }, { _ref: "document", _id: info.documentId }],
      _options: { dialogOptions: "dontDisplay" }
    })), {});
    for (const reply of replies) {
      if (!reply || reply._obj === "error") continue;
      if (missing.includes("mode") && reply.mode != null) info.mode = normalizeDocumentMode(reply.mode);
      if (missing.includes("depth") && reply.depth != null) {
        info.bitsPerChannel = normalizeBitsPerChannel(reply.depth);
        info.bitsPerChannelLabel = getBitsPerChannelLabel(info.bitsPerChannel);
      }
    }
  } catch (error) {
    console.warn("[PixelRunner/Photoshop] document format query failed", info.documentId, error.message);
  }
  return documentModes.includes(info.mode) && channelDepths.includes(info.bitsPerChannel);
}

export function buildDataUrl(mimeType, base64) {
  return `data:${mimeType};base64,${base64}`;
}

export function ensureSelectionExists(doc) {
  try {
    const bounds = doc && doc.selection && doc.selection.bounds;
    return Boolean(bounds);
  } catch (_) {
    return false;
  }
}

export function normalizeBounds(rawBounds) {
  if (!rawBounds) return null;

  if (Array.isArray(rawBounds) && rawBounds.length >= 4) {
    const left = toNumberValue(rawBounds[0]);
    const top = toNumberValue(rawBounds[1]);
    const right = toNumberValue(rawBounds[2]);
    const bottom = toNumberValue(rawBounds[3]);
    if (![left, top, right, bottom].every(Number.isFinite)) return null;
    if (right <= left || bottom <= top) return null;
    return { left, top, right, bottom };
  }

  if (typeof rawBounds === "object") {
    const left = toNumberValue(rawBounds.left);
    const top = toNumberValue(rawBounds.top);
    const right = toNumberValue(rawBounds.right);
    const bottom = toNumberValue(rawBounds.bottom);
    if (![left, top, right, bottom].every(Number.isFinite)) return null;
    if (right <= left || bottom <= top) return null;
    return { left, top, right, bottom };
  }

  return null;
}

export function getSelectionBounds(doc) {
  try {
    return normalizeBounds(doc && doc.selection && doc.selection.bounds);
  } catch (_) {
    return null;
  }
}

export async function selectBoundsForMask(doc, action, bounds) {
  if (typeof doc?.selection?.selectRectangle === "function") {
    await doc.selection.selectRectangle(bounds);
    return;
  }
  // The Action Manager rectangle is in document pixels regardless of ruler units.
  const rectangle = { _obj: "rectangle" };
  for (const side of ["left", "top", "right", "bottom"]) {
    rectangle[side] = { _unit: "pixelsUnit", _value: bounds[side] };
  }
  const [reply] = await checkedBatchPlay(action, [{
    _obj: "set",
    _target: [{ _ref: "channel", _property: "selection" }],
    to: rectangle,
    _options: { dialogOptions: "dontDisplay" }
  }], {});
  if (reply?._obj === "error") throw Error(reply.message || "PS 无法恢复回贴选区。");
}

export function listOpenDocuments(app) {
  const docs = app && app.documents;
  if (!docs) return [];
  if (Array.isArray(docs)) return docs;
  if (typeof docs.length === "number") return Array.from(docs);
  if (typeof docs.forEach === "function") {
    const out = [];
    docs.forEach((item) => out.push(item));
    return out;
  }
  return [];
}

export function findOpenDocumentById(app, documentId) {
  const targetId = Number(documentId);
  if (!Number.isFinite(targetId) || targetId <= 0) return null;
  return listOpenDocuments(app).find((doc) => Number(doc && doc.id) === targetId) || null;
}

export async function activateDocument(app, action, documentId) {
  const targetId = Number(documentId);
  if (!Number.isFinite(targetId) || targetId <= 0) {
    return app && app.activeDocument ? app.activeDocument : null;
  }

  const target = findOpenDocumentById(app, targetId);
  if (!target) {
    throw new Error(`Target document is unavailable: #${targetId}`);
  }

  if (app.activeDocument && Number(app.activeDocument.id) === targetId) {
    return app.activeDocument;
  }

  if (typeof target.activate === "function") {
    try {
      await target.activate();
    } catch (_) {}
  }

  if (app.activeDocument && Number(app.activeDocument.id) === targetId) {
    return app.activeDocument;
  }

  try {
    app.activeDocument = target;
  } catch (_) {}

  if (app.activeDocument && Number(app.activeDocument.id) === targetId) {
    return app.activeDocument;
  }

  if (action && typeof action.batchPlay === "function") {
    await checkedBatchPlay(action, [{
      _obj: "select",
      _target: [{ _ref: "document", _id: targetId }]
    }], {});
  }

  if (app.activeDocument && Number(app.activeDocument.id) === targetId) {
    return app.activeDocument;
  }

  throw new Error(`Failed to activate target document: #${targetId}`);
}

export async function renameActiveLayer(layerName) {
  const trimmed = String(layerName || "").trim();
  if (!trimmed) return null;

  const { photoshop } = await ensureDeps();
  const app = photoshop.app;
  if (!app || !app.activeDocument || !app.activeDocument.activeLayers || !app.activeDocument.activeLayers.length) {
    return null;
  }

  const layer = app.activeDocument.activeLayers[0];
  try {
    layer.name = trimmed;
    return trimmed;
  } catch (_) {
    return String(layer.name || trimmed);
  }
}

export async function ensureActiveDocument() {
  const { photoshop } = await ensureDeps();
  const app = photoshop.app;
  if (!app || !app.activeDocument) {
    throw new Error("No active Photoshop document");
  }

  return {
    photoshop,
    app,
    document: app.activeDocument
  };
}
