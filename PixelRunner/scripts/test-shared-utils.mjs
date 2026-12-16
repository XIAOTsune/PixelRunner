import assert from "node:assert/strict";
import {
  arrayBufferToBase64, base64ToArrayBuffer, base64ToUint8Array, decodeBinaryBase64,
  normalizeBase64Text, parseDataUrl, parseImageDataUrl, parseUploadDataUrl
} from "../src/shared/binary-base64.js";
import { fetchWithTimeout, parseJsonSafe } from "../src/shared/http-utils.js";

assert.deepEqual(parseUploadDataUrl(" DATA:;BASE64, Zg== "), { mimeType: "application/octet-stream", base64: "Zg==" });
assert.deepEqual(parseImageDataUrl(" data:;base64,Zg== "), { mimeType: "image/png", base64: "Zg==" });
assert.equal(parseDataUrl(" data:;base64,Zg=="), null);
assert.equal(parseDataUrl("data:image/jpeg;base64,"), null);
assert.equal(parseUploadDataUrl("data:text/plain,abc"), null);
assert.equal(normalizeBase64Text(" -_8\n"), "+/8=");
assert.equal(normalizeBase64Text("A"), "");
assert.deepEqual(decodeBinaryBase64("-_8"), new Uint8Array([251, 255]));
assert.throws(() => decodeBinaryBase64("X"), /长度/);
assert.throws(() => decodeBinaryBase64("!!"), /字符/);
assert.throws(() => base64ToArrayBuffer("!!!!"));
assert.equal(base64ToUint8Array("").length, 0);
const bytes = Uint8Array.from({ length: 70000 }, (_, i) => i % 256);
const slice = bytes.subarray(17, -5);
const expected = Buffer.from(slice).toString("base64");
assert.equal(arrayBufferToBase64(new DataView(bytes.buffer, slice.byteOffset, slice.length)), expected);
assert.deepEqual(new Uint8Array(base64ToArrayBuffer(expected)), slice);
Object.defineProperty(slice, "toBase64", { value: undefined });
assert.equal(arrayBufferToBase64(slice), expected);

assert.equal(parseJsonSafe("false"), false);
assert.equal(parseJsonSafe(""), null);
assert.equal(parseJsonSafe("<html>"), null);
const { fetch, setTimeout, clearTimeout, AbortController } = globalThis;
const controllers = new Set();
const config = { timeoutMs: 2345, timeoutMessage: "deadline", controllers };
let expire;
try {
  globalThis.setTimeout = (callback, delay) => {
    assert.equal(delay, 2345);
    expire = callback;
    return 0;
  };
  globalThis.clearTimeout = (id) => {
    assert.equal(id, 0);
    expire = null;
  };
  const response = { ok: true };
  globalThis.fetch = async (_, options) => {
    assert.equal(options.signal, [...controllers][0].signal);
    return response;
  };
  assert.equal(await fetchWithTimeout("test", {}, config), response);
  assert.equal(controllers.size, 0);
  assert.equal(expire, null);
  await assert.rejects(fetchWithTimeout("test", {}, {
    ...config,
    async readResponse() {
      await Promise.resolve();
      const [controller] = controllers;
      expire();
      controller.signal.throwIfAborted();
    }
  }), /deadline/);
  assert.equal(controllers.size, 0);
  assert.equal(expire, null);
  globalThis.fetch = async () => { throw new Error("offline"); };
  await assert.rejects(fetchWithTimeout("test", {}, config), /offline/);
  assert.equal(controllers.size, 0);
  assert.equal(expire, null);
  globalThis.AbortController = undefined;
  globalThis.fetch = async (_, options) => options.timeoutMs;
  assert.equal(await fetchWithTimeout("test", { timeoutMs: 2345 }, config), 2345);
  assert.equal(expire, null);
} finally {
  Object.assign(globalThis, { fetch, setTimeout, clearTimeout, AbortController });
}
