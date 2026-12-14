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
