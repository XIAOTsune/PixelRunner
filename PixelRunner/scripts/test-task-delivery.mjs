import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { createResultDelivery } from "../src/webview/workspace/result-delivery.js";
import { createTaskHistory } from "../src/webview/workspace/task-history.js";
import { createTaskRunner } from "../src/webview/workspace/task-runner.js";
import { createTaskSubmission } from "../src/webview/workspace/task-submission.js";
import { createTaskCardsView } from "../src/webview/workspace/task-cards-view.js";
import { createStagePreview } from "../src/webview/gallery-previews.js";
import { createAccount } from "../src/webview/workspace/account.js";

const noop = () => {};
const taskId = "test-task";
const sourceDocument = { hasActiveDocument: true, documentId: 42 };
const payload = { provider: "gemini", apiUrl: "https://example.test", inputs: { model: "test", image: "large image" }, settings: {} };

function workspace(callHost) {
  const timers = new Set();
  globalThis.window = { setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn) };
  const state = { runningTasks: [], settings: {} };
  const modules = {
    runtime: { callHost, getById: noop, isPluginRuntime: () => true },
    state: { state, normalizeRunningHubRegion: () => "cn" }, ui: { logToWorkspace: noop }
  };
  const common = { modules, getRunningTasks: () => state.runningTasks, updateRunButtonState: noop, logTask: noop };
  const history = createTaskHistory({ ...common, normalizeTaskChargeValue: v => v ?? null, scheduleRunSubmissionFlush: noop });
  return { ...common, ...history, timers, state, task: () => state.runningTasks.find(t => t.taskId === taskId) };
}

function deliveryFixture({ busy = [], failed = [], download = false } = {}) {
  const outputs = [1, 2, 3, 4].map(n => download && n === 2 ? { outputUrl: "https://example.test/2" } : { filePath: `${n}.png` });
  const result = { taskId, sourceDocument, outputs, filePath: outputs[0].filePath };
  const calls = [], marked = [], completed = [];
  let downloads = 0;
  const ctx = workspace(async (method, [args]) => {
    if (method === "photoshop.cacheResultFromUrl") {
      if (++downloads === 1) throw new Error("network timeout");
      return { cached: true, filePath: "2.png" };
    }
    if (method === "runninghub.fetchTaskStatus") return { outputs };
    assert.equal(method, "photoshop.placeResultFromUrl");
    const slice = args.dataUrl.startsWith("data:image/");
    const n = Number(slice ? args.dataUrl.at(-1) : args.filePath[0]);
    calls.push(n);
    assert.equal(args.targetDocumentId, 42);
    assert.equal(args.placementJobKey, `task:${taskId}::${slice ? "slice" : "output"}-${n}`);
    assert.ok(!("placementBatch" in args));
    if (busy[0] === n) { busy.shift(); throw new Error("Photoshop is busy"); }
    if (failed.includes(n)) throw new Error("layer failed");
    return { placed: true, documentId: 42 };
  });
  ctx.modules.resultGallery = {
    findItemByTaskId: (_, i) => ({ id: i + 1 }), markItemReturned: id => marked.push(id), markTaskReturned: id => completed.push(id)
  };
  ctx.upsertRunningTask({ ...result, status: "placing" });
  const delivery = createResultDelivery({ ...ctx, global: window, runState: {}, getDocumentCanvasBounds: noop,
    getResultDefaultLayerName: () => "AI", refreshPhotoshopDocumentStatus: noop, markLastResultPlaced: noop,
    setLastResult: noop, showLocalOriginal: noop });
  async function retry() {
    const queue = delivery.pendingAutoPlacements.get(taskId) || delivery.pendingResultDownloads.get(taskId);
    assert.ok(queue, "must retain outstanding work");
    queue.nextRetryAt = 0;
    const [fn] = ctx.timers;
    ctx.timers.delete(fn);
    fn();
    await settle();
  }
  return { ...ctx, delivery, calls, marked, completed, retry, start: () => delivery.autoPlaceTaskOutputs(result, {}) };
}

for (const busy of [[1], [2], [4], [2, 2, 3]]) {
  test(`resume all outputs after PS busy on ${busy}`, async () => {
    const ctx = deliveryFixture({ busy: [...busy] });
    assert.equal((await ctx.start()).queued, true);
    for (const n of busy) {
      assert.equal(ctx.task().status, "placing");
      assert.equal(ctx.completed.length, 0);
      assert.equal(ctx.calls.at(-1), n);
      await ctx.retry();
    }
    assert.deepEqual(ctx.calls, [...busy, 1, 2, 3, 4].sort());
    assert.deepEqual(ctx.marked, [1, 2, 3, 4]);
    assert.deepEqual(ctx.completed, [taskId]);
    assert.equal(ctx.task().status, "succeeded");
    assert.equal(ctx.task().galleryPlaced, true);
    assert.ok(ctx.task().outputs.every(out => out.placed));
    assert.equal(ctx.task().filePath, "1.png");
    assert.equal(ctx.timers.size, 0);
  });
}

test("download retry can transfer to a busy PS and keep the remaining outputs", async () => {
  const ctx = deliveryFixture({ download: true, busy: [2] });
  assert.equal((await ctx.start()).phase, "download");
  await ctx.retry();
  await ctx.retry();
  assert.deepEqual(ctx.calls, [1, 2, 2, 3, 4]);
  assert.equal(ctx.task().status, "succeeded");
  assert.equal(ctx.task().outputs[1].cachedResult, false);
});

test("earlier failed output is still reported after a later busy retry", async () => {
  const ctx = deliveryFixture({ failed: [1], busy: [2] });
  await ctx.start();
  await ctx.retry();
  assert.equal(ctx.task().status, "placement-failed");
  assert.match(ctx.task().detail, /第1张/);
  assert.deepEqual(ctx.marked, [2, 3, 4]);
  assert.equal(ctx.completed.length, 0);
});

test("retry after PS retry limit skips confirmed outputs", async () => {
  const ctx = deliveryFixture({ busy: Array(9).fill(2) });
  await ctx.start();
  for (let i = 0; i < 8; i++) await ctx.retry();
  assert.equal(ctx.task().status, "placement-failed");
  await ctx.delivery.retryTaskAutoPlacement(taskId);
  assert.deepEqual(ctx.marked, [1, 2, 3, 4]);
  assert.equal(ctx.task().status, "succeeded");
});

async function startGeneration(tracked) {
  const balance = Promise.withResolvers();
  const events = [];
  const ctx = workspace(async (method, [args]) => {
    if (method.endsWith(".submitTask")) return { taskId };
    if (method.endsWith(".fetchAccountStatus")) {
      events.push("account");
      return balance.promise;
    }
    assert.match(method, /\.(pollTask|fetchTaskStatus)$/);
    assert.equal(args.taskId, taskId);
    return { filePath: "1.png", status: "SUCCESS" };
  });
  const account = createAccount({ ...ctx, hasTaskChargeValue: t => t.charge != null });
  const snapshot = { balance: 10 };
  const flow = {
    ...ctx, ...account, getThirdPartyAccountSnapshot: () => snapshot, restoreAntiModerationResult: r => r,
    hydrateTaskOutputPreviews: noop, setLastResult: noop, collectPrimaryInputPreviewSrc: noop, extractPromptSummaryFromPayload: noop,
    recordResultToGallery: () => events.push("gallery"), autoPlaceTaskOutputs: async () => { events.push("place"); return { placed: true }; }
  };
  if (tracked) {
    ctx.upsertRunningTask({ taskId, provider: payload.provider, apiUrl: payload.apiUrl, accountSnapshot: snapshot, status: "tracking" });
    createTaskRunner(flow).startTaskStatusTracking(taskId, payload, sourceDocument, true);
  } else {
    createTaskSubmission({ ...flow, isLocalQueueEnabled: () => true, getActiveRunningTasks: noop, getLocalQueuedTasks: noop,
      submissions: { takeAvailable: () => [{ localTaskId: "local-1", payload, sourceDocument, willAutoPlace: true }], remove: noop }
    }).flushQueuedTasks();
  }
  await settle();
  return { ...ctx, balance, events };
}

for (const tracked of [false, true]) {
  test(`balance never delays ${tracked ? "tracked" : "normal"} gallery or placement`, async () => {
    const ctx = await startGeneration(tracked);
    assert.deepEqual(ctx.events, ["account", "gallery", "place"]);
    assert.equal(ctx.task().status, "succeeded");
    const detail = ctx.task().detail;
    ctx.balance.resolve({ ok: true, balance: 9 });
    await settle();
    assert.equal(ctx.task().charge, 1);
    assert.equal(ctx.task().detail, detail);
  });
}

test("late balance never recreates a deleted task", async () => {
  const ctx = await startGeneration(true);
  ctx.state.runningTasks = [];
  ctx.balance.resolve({ ok: true, balance: 9 });
  await settle();
  assert.equal(ctx.task(), undefined);
});

test("balance failure does not undo delivery", async () => {
  const ctx = await startGeneration(false);
  ctx.balance.reject(new Error("account timeout"));
  await settle();
  assert.equal(ctx.task().status, "succeeded");
  assert.equal(ctx.task().galleryPlaced, true);
});

test("a split grid resumes with the remaining slices, not the original grid", async t => {
  let slices = 0;
  globalThis.Image = class {
    naturalWidth = 128;
    naturalHeight = 128;
    set src(_) { this.onload(); }
  };
  globalThis.document = { createElement: () => ({
    getContext: () => ({ drawImage: noop }), toDataURL: () => `data:image/png;base64,slice${++slices}`
  }) };
  t.after(() => { delete globalThis.Image; delete globalThis.document; });
  const ctx = deliveryFixture({ busy: [2] });
  const grid = { taskId, sourceDocument, dataUrl: "data:image/png;base64,grid", outputs: [] };
  ctx.upsertRunningTask(grid);
  const result = await ctx.delivery.autoPlaceTaskOutputs(grid, { inputs: { splitGrid: "split" } });
  assert.equal(result.queued, true);
  await ctx.retry();
  assert.equal(slices, 4);
  assert.deepEqual(ctx.calls, [1, 2, 2, 3, 4]);
  assert.deepEqual(ctx.completed, [taskId]);
  assert.equal(ctx.task().status, "succeeded");
});

test("download retry continues the batch without a PS retry", async () => {
  const ctx = deliveryFixture({ download: true });
  assert.equal((await ctx.start()).phase, "download");
  await ctx.retry();
  assert.deepEqual(ctx.calls, [1, 2, 3, 4]);
  assert.deepEqual(ctx.completed, [taskId]);
  assert.equal(ctx.task().filePath, "1.png");
  assert.equal(ctx.task().status, "succeeded");
});

test("a late balance does not overwrite reported charges", async () => {
  const ctx = await startGeneration(true);
  ctx.upsertRunningTask({ taskId, charge: 0.5 });
  ctx.balance.resolve({ ok: true, balance: 9 });
  await settle();
  assert.equal(ctx.task().charge, 0.5);
});

test("a new task during the balance query makes per-task cost ambiguous", async () => {
  const ctx = await startGeneration(true);
  ctx.upsertRunningTask({ taskId: "next", provider: payload.provider, apiUrl: payload.apiUrl, status: "running" });
  ctx.balance.resolve({ ok: true, balance: 8 });
  await settle();
  assert.ok(ctx.task().charge == null);
});

test("account queries omit image inputs and ignore superseded responses", async () => {
  const requests = [];
  const ctx = workspace((_, [args]) => {
    const request = Promise.withResolvers();
    requests.push({ ...request, args });
    return request.promise;
  });
  const account = createAccount(ctx);
  const config = { apiFormat: "custom", image: "large image" };
  const refresh = () => account.refreshThirdPartyAccountSummary({ ...payload, config }, { force: true });
  const first = refresh(), second = refresh();
  assert.equal(requests[0].args.config.apiFormat, config.apiFormat);
  assert.ok(!JSON.stringify(requests[0].args).includes("large image"));
  requests[1].resolve({ ok: true, balance: 8 });
  await second;
  requests[0].resolve({ ok: true, balance: 9 });
  assert.equal(await first, null);
  assert.equal(account.getThirdPartyAccountSnapshot(payload).balance, 8);
});

test("placeTaskResultInCurrentDocument succeeds after target-document failure (including multi-output tasks)", async () => {
  const placedDocs = [];
  const ctx = workspace(async (method, [args]) => {
    assert.equal(method, "photoshop.placeResultFromUrl");
    placedDocs.push({ docId: args.targetDocumentId, filePath: args.filePath });
    return { placed: true, documentId: args.targetDocumentId };
  });
  ctx.modules.resultGallery = {
    findItemByTaskId: () => null,
    markItemReturned: noop,
    markTaskReturned: noop
  };
  const multiOutputs = [
    { filePath: "out-1.png", returned: false },
    { filePath: "out-2.png", returned: false }
  ];
  ctx.upsertRunningTask({
    taskId,
    remoteTaskId: taskId,
    appName: "TestApp",
    status: "placement-failed",
    placementRetryable: false,
    placementErrorType: "target-document",
    detail: "源 Photoshop 文档已关闭",
    sourceDocument: { hasActiveDocument: true, documentId: 42, width: 1024, height: 1024 },
    outputs: multiOutputs
  });
  const delivery = createResultDelivery({
    ...ctx,
    global: window,
    runState: {},
    getDocumentCanvasBounds: noop,
    getResultDefaultLayerName: () => "AI",
    refreshPhotoshopDocumentStatus: async () => ({ hasActiveDocument: true, documentId: 99, title: "Target.psd", width: 1024, height: 1024 }),
    markLastResultPlaced: noop,
    setLastResult: noop,
    showLocalOriginal: noop
  });
  const res = await delivery.placeTaskResultInCurrentDocument(taskId);
  assert.equal(res.placed, true);
  assert.deepEqual(placedDocs, [
    { docId: 99, filePath: "out-1.png" },
    { docId: 99, filePath: "out-2.png" }
  ]);
  assert.equal(ctx.task().status, "succeeded");
});

test("task cards never emit remote outputUrl when filePath exists or host is downloading, and hydrate locally from filePath", async () => {
  const ctx = workspace(async () => ({}));
  const updatedGallery = [];
  ctx.modules.resultGallery = {
    findItemByTaskId: () => null,
    updateItemPreview: (id, idx, src, opts) => updatedGallery.push({ id, idx, src, opts })
  };
  const hydratedPaths = [];
  const cards = createTaskCardsView({
    modules: ctx.modules,
    getRunningTasks: ctx.getRunningTasks,
    getActiveRunningTasks: () => [],
    resolveTempPreviewSrc: async (filePath) => {
      hydratedPaths.push(filePath);
      return `data:image/jpeg;base64,thumb-${filePath}`;
    },
    syncPrimaryRunningTask: noop,
    upsertRunningTask: ctx.upsertRunningTask
  });

  // 1. Pre-downloaded 4-up task with BOTH filePath and outputUrl (large >2MB PNGs, no previewDataUrl/dataUrl)
  const outputs = [1, 2, 3, 4].map((n) => ({
    filePath: `/tmp/pixelrunner-gemini-t1-${n}.png`,
    outputUrl: `https://cdn.example.com/t1-${n}.png`,
    previewDataUrl: "",
    dataUrl: "",
    mimeType: "image/png"
  }));
  ctx.upsertRunningTask({
    taskId,
    remoteTaskId: taskId,
    status: "succeeded",
    filePath: outputs[0].filePath,
    outputUrl: outputs[0].outputUrl,
    outputs
  });
  assert.deepEqual(cards.extractTaskPreviewItems(ctx.task()), [], "must not fall back to remote outputUrl when filePath exists");

  cards.hydrateTaskOutputPreviews(taskId, outputs);
  await settle();
  await settle();
  assert.deepEqual(hydratedPaths, outputs.map((o) => o.filePath), "must hydrate from local filePath even when outputUrl is set");
  assert.equal(updatedGallery.length, 4);
  assert.deepEqual(
    cards.extractTaskPreviewItems(ctx.task()).map((item) => item.src),
    outputs.map((o) => `data:image/jpeg;base64,thumb-${o.filePath}`)
  );

  // 2. While host is downloading or placing remote-only outputs, cards must not fire remote <img> GET
  const remoteOnly = {
    taskId: "downloading-task",
    status: "downloading",
    outputUrl: "https://cdn.example.com/downloading.png",
    outputs: [{ outputUrl: "https://cdn.example.com/downloading.png" }]
  };
  assert.deepEqual(cards.extractTaskPreviewItems(remoteOnly), []);
  assert.deepEqual(cards.extractTaskPreviewItems({ ...remoteOnly, status: "placing" }), []);
  assert.deepEqual(
    cards.extractTaskPreviewItems({ ...remoteOnly, status: "succeeded" }).map((item) => item.src),
    ["https://cdn.example.com/downloading.png"]
  );

  // 3. Single-output task (outputs: []) with filePath + outputUrl hydrates locally without remote GET
  const singleId = "single-local-task";
  ctx.upsertRunningTask({
    taskId: singleId,
    remoteTaskId: singleId,
    status: "succeeded",
    filePath: "/tmp/pixelrunner-gemini-single.png",
    outputUrl: "https://cdn.example.com/single.png",
    outputs: []
  });
  const getSingle = () => ctx.state.runningTasks.find((t) => t.taskId === singleId);
  assert.deepEqual(cards.extractTaskPreviewItems(getSingle()), []);
  cards.hydrateTaskOutputPreviews(singleId, []);
  await settle();
  await settle();
  assert.deepEqual(
    cards.extractTaskPreviewItems(getSingle()).map((item) => item.src),
    ["data:image/jpeg;base64,thumb-/tmp/pixelrunner-gemini-single.png"]
  );
});

test("createStagePreview never fetches remote outputUrl when filePath is set or remote thumbnail is deferred", async () => {
  const synced = [];
  let resolveCount = 0;
  const preview = createStagePreview(
    async (item) => {
      resolveCount += 1;
      if (item.filePath === "expired.png") throw new Error("ENOENT");
      return { src: `blob:local-${item.filePath}`, revoke: noop };
    },
    (_img, src) => synced.push(src || "")
  );
  const img = {};

  // filePath + outputUrl: must show thumbnailSrc (not outputUrl), then resolve local filePath
  preview.show({
    filePath: "cached.png",
    outputUrl: "https://cdn.example.com/cached.png",
    thumbnailSrc: "data:image/jpeg;base64,local-thumb"
  }, img);
  assert.deepEqual(synced, ["data:image/jpeg;base64,local-thumb"]);
  await new Promise((resolve) => setTimeout(resolve, 110));
  assert.equal(resolveCount, 1);
  assert.deepEqual(synced, ["data:image/jpeg;base64,local-thumb", "blob:local-cached.png"]);

  // deferRemoteThumbnail: must not touch outputUrl while host is downloading
  synced.length = 0;
  preview.show({
    filePath: "",
    outputUrl: "https://cdn.example.com/in-flight.png",
    thumbnailSrc: "",
    deferRemoteThumbnail: true
  }, img);
  assert.deepEqual(synced, [""]);

  // Expired filePath with no thumbnail falls back to outputUrl only after local read fails
  synced.length = 0;
  preview.show({
    filePath: "expired.png",
    outputUrl: "https://cdn.example.com/expired.png",
    thumbnailSrc: ""
  }, img);
  assert.deepEqual(synced, [""]);
  await new Promise((resolve) => setTimeout(resolve, 110));
  assert.deepEqual(synced, ["", "https://cdn.example.com/expired.png"]);
  preview.release();
});

test("resultGallery skips remote thumbnail fetch when filePath exists or deferRemoteThumbnail is set, and cacheAutoPlacementResult hydrates locally before placement cleanup", async (t) => {
  const imageLoads = [];
  globalThis.Image = class MockImage {
    set src(value) {
      if (value) {
        imageLoads.push(value);
        queueMicrotask(() => this.onerror?.());
      }
    }
    removeAttribute() {}
  };
  t.after(() => { delete globalThis.Image; });

  const prevWindow = globalThis.window;
  globalThis.window = { PixelRunnerModules: { runtime: { getById: () => null }, workspace: {} } };
  await import("../src/webview/result-gallery.js");
  const gallery = globalThis.window.PixelRunnerModules.resultGallery;
  gallery.clearAll();

  // 1. filePath + outputUrl must NOT trigger remote new Image().src = outputUrl
  gallery.addTaskResults([{
    taskId: "t-local",
    outputIndex: 0,
    filePath: "/tmp/pixelrunner-gemini-1.png",
    outputUrl: "https://cdn.example.com/should-not-get-1.png"
  }]);
  assert.deepEqual(imageLoads, []);

  // 2. remote-only with deferRemoteThumbnail: true must NOT trigger remote Image load while host downloads
  gallery.addTaskResults([{
    taskId: "t-defer",
    outputIndex: 0,
    outputUrl: "https://cdn.example.com/should-not-get-2.png"
  }], { deferRemoteThumbnail: true });
  assert.deepEqual(imageLoads, []);

  // 3. When cacheAutoPlacementResult hydrates a local thumbnail before cleanupLocalSource deletes the temp file,
  //    subsequent resumeDeferredThumbnails is a no-op with 0 remote Image loads.
  const ctx = workspace(async (method) => {
    if (method === "photoshop.cacheResultFromUrl") {
      return { ok: true, cached: true, filePath: "/tmp/pixelrunner-result-t-defer.png", mimeType: "image/png" };
    }
    assert.equal(method, "photoshop.placeResultFromUrl");
    return { placed: true, documentId: 42 };
  });
  ctx.modules.resultGallery = gallery;
  ctx.upsertRunningTask({
    taskId: "t-defer",
    remoteTaskId: "t-defer",
    status: "placing",
    outputUrl: "https://cdn.example.com/should-not-get-2.png",
    outputs: [{ outputUrl: "https://cdn.example.com/should-not-get-2.png" }]
  });
  const delivery = createResultDelivery({
    ...ctx,
    global: globalThis.window,
    runState: {},
    getDocumentCanvasBounds: noop,
    getResultDefaultLayerName: () => "AI",
    refreshPhotoshopDocumentStatus: noop,
    markLastResultPlaced: noop,
    setLastResult: noop,
    showLocalOriginal: noop,
    resolveTempPreviewSrc: async (filePath) => `data:image/jpeg;base64,cached-thumb-${filePath}`
  });
  await delivery.autoPlaceResult({
    taskId: "t-defer",
    sourceDocument,
    outputIndex: 0,
    outputUrl: "https://cdn.example.com/should-not-get-2.png"
  });
  gallery.resumeDeferredThumbnails("t-defer");
  assert.deepEqual(imageLoads, [], "cached host thumbnail must prevent any remote WebView Image GET");
  assert.equal(
    gallery.findItemByTaskId("t-defer", 0).thumbnailSrc,
    "data:image/jpeg;base64,cached-thumb-/tmp/pixelrunner-result-t-defer.png"
  );

  // 4. Download failure (allowRemote: false) must not trigger remote fallback GETs
  gallery.addTaskResults([{
    taskId: "t-fail-410",
    outputIndex: 0,
    outputUrl: "https://cdn.example.com/gone-410.png"
  }], { deferRemoteThumbnail: true });
  gallery.resumeDeferredThumbnails("t-fail-410", { allowRemote: false });
  assert.deepEqual(imageLoads, []);

  // 5. Non-download completion without local thumbnail unlocks remote thumbnail once host is done
  gallery.addTaskResults([{
    taskId: "t-fallback",
    outputIndex: 0,
    outputUrl: "https://cdn.example.com/late-thumb.png"
  }], { deferRemoteThumbnail: true });
  assert.deepEqual(imageLoads, []);
  gallery.resumeDeferredThumbnails("t-fallback", { allowRemote: true });
  assert.deepEqual(imageLoads, ["https://cdn.example.com/late-thumb.png"]);

  gallery.clearAll();
  globalThis.window = prevWindow;
});
