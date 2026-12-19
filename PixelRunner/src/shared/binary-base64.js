// Adapted from GPL-3.0 upstream derivative (PixelRunner R2.7).
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const values = new Int16Array(128).fill(-1);
for (let n = 0; n < 64; n++) values[alphabet.charCodeAt(n)] = n;

/** @param {unknown} value */
export function parseDataUrl(value, defaultMime = "application/octet-stream") {
  const match = String(value || "").match(/^data:([^;,]+)?;base64,(.+)$/i);
  return match ? { mimeType: match[1] || defaultMime, base64: match[2] } : null;
}

/** @param {unknown} value */
export function parseUploadDataUrl(value, defaultMime = "application/octet-stream") {
  const parsed = parseDataUrl(String(value || "").trim(), defaultMime);
  if (!parsed) return null;
  return { mimeType: parsed.mimeType.trim() || defaultMime, base64: parsed.base64.trim() };
}

/** @param {unknown} value */
export function parseImageDataUrl(value) {
  return parseDataUrl(String(value || "").trim(), "image/png");
}

/** @param {unknown} value */
export function cleanBase64Text(value) {
  return String(value || "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
}

/** @param {unknown} value */
export function normalizeBase64Text(value) {
  const text = cleanBase64Text(value);
  const padding = text.length % 4;
  if (!text || padding === 1) return "";
  return padding > 1 ? `${text}${"=".repeat(4 - padding)}` : text;
}

/** @param {unknown} raw */
export function toUint8Bytes(raw) {
  if (!raw) return null;
  if (raw instanceof Uint8Array) return raw;
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  if (raw instanceof ArrayBuffer || Object.prototype.toString.call(raw) === "[object ArrayBuffer]") {
    return new Uint8Array(/** @type {ArrayBuffer} */ (raw));
  }
  return null;
}

/** @param {ArrayBuffer | ArrayBufferView} buffer */
export function arrayBufferToBase64(buffer) {
  const bytes = toUint8Bytes(buffer);
  if (!bytes || bytes.byteLength === 0) return "";
  if (typeof bytes.toBase64 === "function") return bytes.toBase64();
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

/** @param {string} base64 */
export function base64ToUint8Array(base64) {
  if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(String(base64 || ""));
  const binary = atob(String(base64 || ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** @param {string} base64 */
export function base64ToArrayBuffer(base64) {
  return base64ToUint8Array(base64).buffer;
}

/** @param {string} text */
export function decodeBinaryBase64(text) {
  const input = cleanBase64Text(String(text)).replace(/=+$/, "");
  if (input.length % 4 === 1) throw Error("图片的 Base64 长度无效。");
  const bytes = new Uint8Array(Math.floor((input.length * 6) / 8));
  let acc = 0, bits = 0, index = 0;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i), value = code < 128 ? values[code] : -1;
    if (value < 0) throw Error("图片传输数据含无效字符。");
    acc = (acc << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = (acc >> bits) & 255;
    }
  }
  return bytes;
}
