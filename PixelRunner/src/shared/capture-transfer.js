// Negotiate per request so either side can still run with an older bundle.
const CAPTURE_METHODS = new Set([
  "photoshop.captureDocumentPreview",
  "photoshop.captureImageSplitSource",
  "photoshop.captureLicensedGlowPreview",
  "photoshop.captureLicensedSpaceFxPreview",
  "photoshop.captureLicensedSpaceFxSource"
]);

/** @param {string} method */
export function supportsCompactCapture(method) {
  return CAPTURE_METHODS.has(method);
}

function matchesDataUrl(url, mimeType, base64) {
  if (!mimeType || !base64 || typeof url !== "string") return false;
  const prefix = `data:${mimeType};base64,`;
  return url.length === prefix.length + base64.length && url.startsWith(prefix) && url.endsWith(base64);
}

/** @param {import("./contracts.js").BridgeRequest} message */
export function packCapture(message, result) {
  if (message?.captureTransfer !== 1 || !supportsCompactCapture(message.method) ||
      result?.kind !== "captured-document-image") return result;
  const preview = matchesDataUrl(result.dataUrl, result.mimeType, result.base64);
  const upload = matchesDataUrl(result.uploadDataUrl, result.uploadMimeType, result.uploadBase64);
  const shared = Boolean(result.base64 && result.base64 === result.uploadBase64);
  if (!preview && !upload && !shared) return result;
  const wire = { ...result, captureAliases: { preview, upload, shared } };
  if (preview) delete wire.dataUrl;
  if (upload) delete wire.uploadDataUrl;
  if (shared) delete wire.uploadBase64;
  return wire;
}

export function unpackCapture(result) {
  if (result?.kind !== "captured-document-image" || !result.captureAliases) return result;
  const { captureAliases, ...capture } = result;
  if (captureAliases.shared) capture.uploadBase64 = capture.base64;
  if (captureAliases.preview) capture.dataUrl = `data:${capture.mimeType};base64,${capture.base64}`;
  if (captureAliases.upload) {
    capture.uploadDataUrl = captureAliases.shared && captureAliases.preview && capture.mimeType === capture.uploadMimeType
      ? capture.dataUrl : `data:${capture.uploadMimeType};base64,${capture.uploadBase64}`;
  }
  return capture;
}
