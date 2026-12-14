import assert from "node:assert/strict";
import test from "node:test";
import { createBridgeResponse } from "../src/host/bridge.js";

test("capture bridge sends each image once and restores exact fields for WebView callers", async () => {
  let receive, result, wire, legacy = false;
  globalThis.window = {
    addEventListener(name, callback) { if (name === "message") receive = callback; },
    uxpHost: { postMessage(request) {
      if (legacy) delete request.captureTransfer;
      wire = JSON.stringify(createBridgeResponse(request, result));
      receive({ data: JSON.parse(wire) });
    } }
  };
  await import("../src/webview/runtime.js");
  const { callHost } = window.PixelRunnerModules.runtime;
  const jpg = "AQID".repeat(262144);
  const png = "BwgJ".repeat(131072);
  const preview = { kind: "captured-document-image", base64: jpg, dataUrl: `data:image/jpeg;base64,${jpg}`, mimeType: "image/jpeg" };
  const request = async (method = "photoshop.captureDocumentPreview") => {
    assert.deepEqual(await callHost(method), result);
    return wire.length / JSON.stringify(result).length;
  };
  result = Object.freeze({ ...preview, uploadBase64: jpg, uploadMimeType: preview.mimeType,
    uploadDataUrl: preview.dataUrl, selectionMaskDataUrl: "data:image/png;base64,AAAA" });
  const shared = await request();
  assert.ok(shared < 0.251);
  legacy = true;
  assert.ok(await request() >= 1);
  legacy = false;
  result = { ...preview, uploadBase64: png, uploadDataUrl: `data:image/png;base64,${png}`, uploadMimeType: "image/png" };
  const separate = await request();
  assert.ok(separate < 0.501);
  console.log(`Serialized response vs original payload: shared ${(100*shared).toFixed(2)}%, separate ${(100*separate).toFixed(2)}%`);
  result = { ...preview, uploadBase64: "", uploadDataUrl: "", uploadMimeType: "" };
  assert.ok(await request("photoshop.captureImageSplitSource") < 0.501);
  result = { ...preview, dataUrl: "data:image/jpeg;base64,AAAA", uploadBase64: jpg, uploadDataUrl: "" };
  await request();
  assert.ok(await request("photoshop.getActiveDocumentInfo") >= 1);
});

import { crc32, deflateSync, inflateSync } from "node:zlib";
import { preparePngPlacement } from "../src/host/photoshop/service.js";

function chunk(name, data) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  bytes.write(name, 4);
  bytes.set(data, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

function makePng(width, height, scanlines, type = 6, metadata = []) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = type;
  const data = deflateSync(scanlines);
  const file = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header),
    ...metadata, chunk("IDAT", data.subarray(0, 5)), chunk("IDAT", data.subarray(5)), chunk("IEND", [])]);
  return Uint8Array.from(file).buffer;
}

function filterRows(raw, stride) {
  const filtered = Buffer.from(raw);
  for (let row = 0; row < raw.length; row += stride) {
    const filter = (row / stride) % 5;
    filtered[row] = filter;
    for (let x = 1; x < stride; x++) {
      const i = row + x;
      const a = x > 4 ? raw[i - 4] : 0;
      const b = row ? raw[i - stride] : 0;
      const c = row && x > 4 ? raw[i - stride - 4] : 0;
      const distances = [a, b, c].map(value => Math.abs(a + b - c - value));
      const paeth = [a, b, c][distances.indexOf(Math.min(...distances))];
      filtered[i] -= [0, a, b, Math.floor((a + b) / 2), paeth][filter];
    }
  }
  return filtered;
}

test("transparent PNG uses one inflate for bounds and anchors, across all five filters", async t => {
  const width = 15, height = 10, stride = 4 * width + 1;
  const raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      raw.set([x * 71, y * 89, x + y, x >= 2 && x < 9 && y >= 1 && y < 7 ? x * 17 : 0], y * stride + 1 + x * 4);
    }
  }
  const file = makePng(width, height, filterRows(raw, stride), 6, [chunk("sRGB", [1])]);
  const original = file.slice(0);
  const Inflate = globalThis.DecompressionStream;
  let inflates = 0;
  t.after(() => { globalThis.DecompressionStream = Inflate; });
  globalThis.DecompressionStream = class extends Inflate {
    constructor(format) { super(format); inflates++; }
  };
  const { pngInfo, placementBuffer } = await preparePngPlacement(file);
  assert.equal(inflates, 1);
  assert.deepEqual(file, original);
  assert.equal(pngInfo.boundsAnchored, true);
  assert.equal("_meta" in pngInfo, false);
  assert.deepEqual(pngInfo.alphaBounds, { left: 2, top: 1, right: 9, bottom: 7, width: 7, height: 6 });
  const bytes = Buffer.from(placementBuffer);
  const chunks = {};
  for (let i = 8; i < bytes.length;) {
    const end = i + 8 + bytes.readUInt32BE(i);
    assert.equal(crc32(bytes.subarray(i + 4, end)), bytes.readUInt32BE(end));
    chunks[bytes.toString("ascii", i + 4, i + 8)] = bytes.subarray(i + 8, end);
    i = end + 4;
  }
  assert.deepEqual([...chunks.sRGB], [1]);
  for (const y of [0, height - 1]) {
    for (const x of [0, width - 1]) raw.set([0, 0, 0, 1], y * stride + 1 + x * 4);
  }
  assert.deepEqual(inflateSync(chunks.IDAT), raw);
  assert.equal((await preparePngPlacement(file, { preserveCanvasBounds: true })).placementBuffer, file);
  assert.equal(inflates, 1);
  const cached = await preparePngPlacement(file, { cacheOnly: true });
  assert.equal(cached.placementBuffer, file);
  assert.deepEqual(cached.pngInfo.alphaBounds, pngInfo.alphaBounds);
  assert.equal(cached.pngInfo.boundsAnchored, false);
  globalThis.DecompressionStream = undefined;
  assert.equal((await preparePngPlacement(file)).placementBuffer, file);
});

test("single-pixel, grayscale, RGB, palette and empty alpha bounds keep original bytes", async () => {
  for (const [type, channels, metadata] of [
    [0, 1, [chunk("tRNS", [0, 0])]], [2, 3, [chunk("tRNS", [0, 0, 0, 0, 0, 0])]],
    [3, 1, [chunk("PLTE", [0, 0, 0, 255, 0, 0]), chunk("tRNS", [0])]], [4, 2, []]
  ]) {
    const raw = Buffer.alloc(5 * channels + 1);
    raw[3 * channels] = 1;
    const file = makePng(5, 1, raw, type, metadata);
    const { pngInfo, placementBuffer } = await preparePngPlacement(file);
    assert.equal(placementBuffer, file);
    assert.deepEqual(pngInfo.alphaBounds, { left: 2, top: 0, right: 3, bottom: 1, width: 1, height: 1 });
  }
  for (const raw of [Buffer.alloc(5), Buffer.from([5, 0, 0, 0, 1]), Buffer.alloc(2)]) {
    const file = makePng(1, 1, raw);
    const result = await preparePngPlacement(file);
    assert.equal(result.pngInfo.alphaBounds, null);
    assert.equal(result.placementBuffer, file);
  }
});
