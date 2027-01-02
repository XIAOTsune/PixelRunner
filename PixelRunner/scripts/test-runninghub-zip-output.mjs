import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
import {
  extractImagesFromZipBuffer,
  inflateRaw,
  isZipBuffer
} from "../src/host/zip-images.js";
import {
  extractOutputItems,
  extractOutputUrl,
  extractReadyZipOutputItems,
  extractZipOutputItems,
  fetchRunningHubTaskStatus,
  pollRunningHubTask
} from "../src/host/runninghub.js";
import { getRunningHubSafeError } from "../src/shared/runninghub-error-hints.js";
import { createResultDelivery } from "../src/webview/workspace/result-delivery.js";
import { createTaskHistory } from "../src/webview/workspace/task-history.js";

// Valid minimal 1x1 PNG, JPEG, and WebP fixtures that pass detectImageFileType + validateImageCompleteness.
const VALID_PNG = Uint8Array.from(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN9cAAAAASUVORK5CYII=",
  "base64"
));
const VALID_JPG = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9
]);
const VALID_WEBP = (() => {
  const payload = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, // RIFF
    0x14, 0x00, 0x00, 0x00, // size = 20 (total 28 bytes)
    0x57, 0x45, 0x42, 0x50, // WEBP
    0x56, 0x50, 0x38, 0x4c, // VP8L
    0x08, 0x00, 0x00, 0x00, // chunk len = 8
    0x2f, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
  ]);
  return payload;
})();

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Minimal ZIP builder for tests supporting Store (0), Deflate (8), Data Descriptor (bit 3),
 * custom flags (e.g. encrypted bit 0), custom methods, and corrupt CRC injection.
 */
function buildTestZip(entries, { comment = "" } = {}) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    const rawData = entry.data instanceof Uint8Array ? entry.data : Buffer.from(entry.data || "");
    const method = entry.method ?? 8;
    const compressed = method === 8
      ? new Uint8Array(zlib.deflateRawSync(rawData, { level: entry.level ?? 6 }))
      : rawData;
    const flags = (entry.flags ?? 0) | 0x0800 | (entry.dataDescriptor ? 0x0008 : 0);
    const checksum = entry.corruptCrc ? ((crc32(rawData) ^ 0x12345678) >>> 0) : crc32(rawData);

    const lfh = Buffer.alloc(30 + nameBytes.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(entry.dataDescriptor ? 0 : checksum, 14);
    lfh.writeUInt32LE(entry.dataDescriptor ? 0 : compressed.length, 18);
    lfh.writeUInt32LE(entry.dataDescriptor ? 0 : rawData.length, 22);
    lfh.writeUInt16LE(nameBytes.length, 26);
    lfh.writeUInt16LE(0, 28);
    nameBytes.copy(lfh, 30);

    const dd = entry.dataDescriptor ? Buffer.alloc(16) : Buffer.alloc(0);
    if (entry.dataDescriptor) {
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(checksum, 4);
      dd.writeUInt32LE(compressed.length, 8);
      dd.writeUInt32LE(rawData.length, 12);
    }

    const cd = Buffer.alloc(46 + nameBytes.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(checksum, 16);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(rawData.length, 24);
    cd.writeUInt16LE(nameBytes.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBytes.copy(cd, 46);

    localParts.push(lfh, Buffer.from(compressed), dd);
    cdParts.push(cd);
    offset += lfh.length + compressed.length + dd.length;
  }

  const cdBuffer = Buffer.concat(cdParts);
  const commentBytes = Buffer.from(comment, "utf8");
  const eocd = Buffer.alloc(22 + commentBytes.length);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(commentBytes.length, 20);
  commentBytes.copy(eocd, 22);

  return Buffer.concat([...localParts, cdBuffer, eocd]);
}

test("inflateRaw matches Node zlib across stored, fixed, dynamic, and large repetitive streams", () => {
  const samples = [
    new Uint8Array(0),
    Buffer.from("hello pixelrunner"),
    VALID_PNG,
    Buffer.alloc(131072, 0x41), // heavy RLE overlapping back-reference
    (() => {
      const buf = new Uint8Array(65536);
      for (let i = 0; i < buf.length; i += 1) {
        buf[i] = i % 17 === 0 ? (i * 31) & 0xff : (i & 0x0f);
      }
      return buf;
    })()
  ];

  for (const sample of samples) {
    for (const level of [0, 1, 6, 9]) {
      const compressed = zlib.deflateRawSync(sample, { level });
      const inflated = inflateRaw(compressed, Math.max(1024, sample.length + 16));
      assert.deepEqual(Buffer.from(inflated), Buffer.from(sample));
    }
  }

  // Zip bomb guard: hard output cap aborts expansion
  const bomb = zlib.deflateRawSync(Buffer.alloc(65536, 0x5a), { level: 9 });
  assert.throws(
    () => inflateRaw(bomb, 4096),
    (err) => err.zipCode === "size-limit"
  );
});

test("extractImagesFromZipBuffer extracts PNG/JPG/WebP in natural order, skips junk, and supports data descriptors", () => {
  const zip = buildTestZip([
    { name: "out/img_10.webp", data: VALID_WEBP, method: 8 },
    { name: "__MACOSX/out/._img_1.png", data: VALID_PNG, method: 8 },
    { name: "out/.DS_Store", data: Buffer.from("junk"), method: 0 },
    { name: "out/readme.txt", data: Buffer.from("prompt notes"), method: 8 },
    { name: "out/layers.psd", data: Buffer.from("8BPS"), method: 8 },
    { name: "out/broken.png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x00]), method: 0 },
    { name: "out/img_2.jpg", data: VALID_JPG, method: 0, dataDescriptor: true },
    { name: "out/img_1.png", data: VALID_PNG, method: 8, dataDescriptor: true },
    { name: "out/中文图_3.png", data: VALID_PNG, method: 8 }
  ], { comment: "RunningHub batch export" });

  assert.equal(isZipBuffer(zip), true);
  const res = extractImagesFromZipBuffer(zip);
  assert.deepEqual(res.images.map((i) => i.filename), [
    "img_1.png",
    "img_2.jpg",
    "img_10.webp",
    "中文图_3.png"
  ]);
  assert.deepEqual(res.images.map((i) => i.mimeType), [
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/png"
  ]);
  assert.equal(res.skippedInvalidCount, 1);
  assert.deepEqual(new Uint8Array(res.images[0].buffer), VALID_PNG);
  assert.deepEqual(new Uint8Array(res.images[1].buffer), VALID_JPG);
  assert.deepEqual(new Uint8Array(res.images[2].buffer), VALID_WEBP);
});

test("extractImagesFromZipBuffer enforces CRC-32, encryption/method reporting, and size/count caps", () => {
  const badCrcZip = buildTestZip([{ name: "a.png", data: VALID_PNG, corruptCrc: true }]);
  assert.throws(() => extractImagesFromZipBuffer(badCrcZip), (err) => err.zipCode === "corrupt");

  const encryptedZip = buildTestZip([{ name: "secret.png", data: VALID_PNG, flags: 0x0001 }]);
  const encryptedRes = extractImagesFromZipBuffer(encryptedZip);
  assert.equal(encryptedRes.images.length, 0);
  assert.equal(encryptedRes.encryptedCount, 1);

  const lzmaZip = buildTestZip([{ name: "a.png", data: VALID_PNG, method: 14 }]);
  const lzmaRes = extractImagesFromZipBuffer(lzmaZip);
  assert.equal(lzmaRes.images.length, 0);
  assert.equal(lzmaRes.unsupportedMethodCount, 1);

  const manyZip = buildTestZip([
    { name: "1.png", data: VALID_PNG },
    { name: "2.png", data: VALID_PNG },
    { name: "3.png", data: VALID_PNG }
  ]);
  const capped = extractImagesFromZipBuffer(manyZip, { maxImages: 2 });
  assert.equal(capped.images.length, 2);
  assert.equal(capped.truncatedCount, 1);
});

test("RunningHub output extraction strictly prioritizes direct images over ZIP archives", () => {
  const mixedPayload = {
    status: "SUCCESS",
    results: [
      { url: "https://rh-images.example.com/job/pack.zip", outputType: "zip" },
      { url: "https://rh-images.example.com/job/final_1.png", outputType: "png" },
      { url: "https://rh-images.example.com/job/final_2.png", outputType: "png" }
    ]
  };
  assert.deepEqual(extractOutputItems(mixedPayload).map((i) => i.outputUrl), [
    "https://rh-images.example.com/job/final_1.png",
    "https://rh-images.example.com/job/final_2.png"
  ]);
  assert.deepEqual(extractZipOutputItems(mixedPayload), []);

  const zipOnlyPayload = {
    status: "SUCCESS",
    results: [
      { url: "https://rh-images.example.com/job/notes.txt", outputType: "txt" },
      { url: "https://rh-images.example.com/job/batch_results.zip", outputType: "zip" }
    ]
  };
  assert.deepEqual(extractOutputItems(zipOnlyPayload), []);
  assert.deepEqual(extractZipOutputItems(zipOnlyPayload).map((i) => i.outputUrl), [
    "https://rh-images.example.com/job/batch_results.zip"
  ]);
  assert.equal(extractOutputUrl(zipOnlyPayload), "https://rh-images.example.com/job/batch_results.zip");
  assert.deepEqual(extractReadyZipOutputItems({ ...zipOnlyPayload, status: "RUNNING" }), []);
});

test("pollRunningHubTask and fetchRunningHubTaskStatus unpack ZIP-only RunningHub results and place all images in PS", async (t) => {
  const prevFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = prevFetch; });

  const zipBuffer = buildTestZip([
    { name: "batch/result_10.webp", data: VALID_WEBP, method: 8 },
    { name: "batch/result_1.png", data: VALID_PNG, method: 8 },
    { name: "batch/result_2.jpg", data: VALID_JPG, method: 0 },
    { name: "batch/log.txt", data: Buffer.from("ok"), method: 8 }
  ]);
  let zipDownloads = 0;

  globalThis.fetch = async (url) => {
    const reqUrl = String(url);
    if (reqUrl.includes("/openapi/v2/query")) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        text: async () => JSON.stringify({
          taskId: "rh-zip-task-1",
          status: "SUCCESS",
          results: [{ url: "https://rh-images.example.com/job/output_pack.zip", outputType: "zip" }],
          usage: { consumeMoney: "0.25", taskCostTime: "12" }
        })
      };
    }
    if (reqUrl === "https://rh-images.example.com/job/output_pack.zip") {
      zipDownloads += 1;
      return {
        ok: true,
        status: 200,
        url: reqUrl,
        headers: {
          get: (name) => {
            const key = String(name).toLowerCase();
            if (key === "content-type") return "application/zip";
            if (key === "content-length") return String(zipBuffer.length);
            return "";
          }
        },
        arrayBuffer: async () => zipBuffer.buffer.slice(zipBuffer.byteOffset, zipBuffer.byteOffset + zipBuffer.byteLength)
      };
    }
    throw new Error(`Unexpected URL: ${reqUrl}`);
  };

  const polled = await pollRunningHubTask([{
    apiKey: "rh-test-key",
    taskId: "rh-zip-task-1",
    region: "cn",
    settings: { pollInterval: 1, timeout: 30 }
  }]);
  assert.equal(polled.ok, true);
  assert.equal(polled.status, "SUCCEEDED");
  assert.equal(polled.extractedFromZip, true);
  assert.equal(polled.outputUrl, "");
  assert.equal(polled.archiveUrl, "https://rh-images.example.com/job/output_pack.zip");
  assert.equal(polled.outputs.length, 3);
  assert.deepEqual(polled.outputs.map((o) => o.filename), ["result_1.png", "result_2.jpg", "result_10.webp"]);
  assert.deepEqual(polled.outputs.map((o) => o.mimeType), ["image/png", "image/jpeg", "image/webp"]);
  assert.ok(polled.outputs.every((o) => o.outputUrl === "" && o.dataUrl.startsWith("data:image/")));
  assert.equal(zipDownloads, 1);

  // Repeated fetchRunningHubTaskStatus reuses cached unpacked delivery without re-downloading the ZIP
  const statusAgain = await fetchRunningHubTaskStatus([{
    apiKey: "rh-test-key",
    taskId: "rh-zip-task-1",
    region: "cn"
  }]);
  assert.equal(statusAgain.ok, true);
  assert.equal(statusAgain.outputs.length, 3);
  assert.equal(zipDownloads, 1);

  // End-to-end WebView autoPlaceTaskOutputs places all 3 unpacked images into PS as usual
  const placedCalls = [];
  const state = { runningTasks: [], settings: {} };
  const noop = () => {};
  globalThis.window = { setTimeout: () => 0, clearTimeout: noop };
  const modules = {
    runtime: {
      isPluginRuntime: () => true,
      getById: noop,
      callHost: async (method, [args]) => {
        assert.equal(method, "photoshop.placeResultFromUrl");
        placedCalls.push({ layerName: args.layerName, dataUrl: args.dataUrl });
        return { placed: true, documentId: 7 };
      }
    },
    state: { state, normalizeRunningHubRegion: () => "cn" },
    ui: { logToWorkspace: noop },
    resultGallery: { findItemByTaskId: () => null, markItemReturned: noop, markTaskReturned: noop }
  };
  const history = createTaskHistory({
    modules,
    getRunningTasks: () => state.runningTasks,
    updateRunButtonState: noop,
    logTask: noop,
    normalizeTaskChargeValue: (v) => v ?? null,
    scheduleRunSubmissionFlush: noop
  });
  history.upsertRunningTask({
    taskId: "rh-zip-task-1",
    remoteTaskId: "rh-zip-task-1",
    appName: "批量套图",
    status: "placing",
    outputs: polled.outputs
  });
  const delivery = createResultDelivery({
    global: globalThis.window,
    modules,
    runState: {},
    getRunningTasks: () => state.runningTasks,
    logTask: noop,
    updateRunButtonState: noop,
    markLastResultPlaced: noop,
    showLocalOriginal: noop,
    setLastResult: noop,
    refreshPhotoshopDocumentStatus: noop,
    getResultDefaultLayerName: () => "批量套图",
    formatSelectionLabel: () => "",
    getDocumentCanvasBounds: noop,
    upsertRunningTask: history.upsertRunningTask
  });
  const placed = await delivery.autoPlaceTaskOutputs({
    taskId: "rh-zip-task-1",
    appName: "批量套图",
    sourceDocument: { hasActiveDocument: true, documentId: 7 },
    outputs: polled.outputs
  }, { appName: "批量套图" });
  assert.equal(placed.placedCount, 3);
  assert.deepEqual(placedCalls.map((c) => c.layerName), ["批量套图 #1", "批量套图 #2", "批量套图 #3"]);
  assert.ok(placedCalls[0].dataUrl.startsWith("data:image/png;base64,"));
  assert.ok(placedCalls[1].dataUrl.startsWith("data:image/jpeg;base64,"));
  assert.ok(placedCalls[2].dataUrl.startsWith("data:image/webp;base64,"));
});

test("RunningHub ZIP failure modes surface clear safe diagnostics (not masked as generic error)", async (t) => {
  const prevFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = prevFetch; });

  const cases = [
    {
      taskId: "rh-zip-encrypted",
      zip: buildTestZip([{ name: "a.png", data: VALID_PNG, flags: 0x0001 }]),
      pattern: /ZIP 压缩包已加密/
    },
    {
      taskId: "rh-zip-no-images",
      zip: buildTestZip([{ name: "notes.txt", data: Buffer.from("no images here") }]),
      pattern: /未包含可识别的图片/
    },
    {
      taskId: "rh-zip-corrupt",
      zip: Buffer.from("<html>not a zip</html>"),
      pattern: /ZIP 压缩包已损坏/
    }
  ];

  for (const item of cases) {
    globalThis.fetch = async (url) => {
      const reqUrl = String(url);
      if (reqUrl.includes("/openapi/v2/query")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => "application/json" },
          text: async () => JSON.stringify({
            taskId: item.taskId,
            status: "SUCCESS",
            results: [{ url: `https://rh-images.example.com/${item.taskId}.zip`, outputType: "zip" }],
            usage: { consumeMoney: "0.1" }
          })
        };
      }
      return {
        ok: true,
        status: 200,
        url: reqUrl,
        headers: { get: () => "application/zip" },
        arrayBuffer: async () => item.zip.buffer.slice(item.zip.byteOffset, item.zip.byteOffset + item.zip.byteLength)
      };
    };
    const res = await fetchRunningHubTaskStatus([{ apiKey: "rh-key", taskId: item.taskId, region: "cn" }]);
    assert.equal(res.failed, true);
    assert.match(res.message, item.pattern);
    const safe = getRunningHubSafeError(res.message);
    assert.match(safe.message, item.pattern, "getRunningHubSafeError must preserve local ZIP error diagnostic");
  }
});
