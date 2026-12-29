import assert from "node:assert/strict";
import test from "node:test";

let instance = 0;
async function setup() {
  const listeners = {};
  const writes = [];
  const run = { addEventListener(type, fn) { this[type] = fn; } };
  const bar = { contains: () => true };
  let popWrites = 0;
  const pop = {
    contains: () => true,
    set innerHTML(html) { this.html = html; popWrites++; }
  };
  const summary = {};
  const elements = { btnRun: run, workspaceQuickBar: bar, workspaceQuickMorePopover: pop, taskStatusSummary: summary };
  globalThis.document = {
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    querySelectorAll: () => [], querySelector: () => null
  };
  let tick;
  const modules = {
    runtime: {
      getById: id => elements[id] || null, escapeHtml: String, isPluginRuntime: () => false,
      callHost: async method => { throw Error(`Unexpected call ${method}`); }
    },
    ui: { logToWorkspace() {} },
    settings: { patchQuickSettings: async (patch, options) => { writes.push({patch, options}); Object.assign(state.settings, patch); } },
    comfyui: {}
  };
  globalThis.window = {
    PixelRunnerModules: modules, setTimeout: () => 1, clearTimeout() {},
    setInterval(fn) { tick = fn; return 1; }, clearInterval() { tick = null; }
  };
  const suffix = `?test=${++instance}`;
  await import(`../src/webview/state.js${suffix}`);
  await import(`../src/webview/workspace.js${suffix}`);
  const { workspace: ws, state: { state } } = modules;
  state.settings = { ...state.settings, generativeFillFeather: 0, localQueueEnabled: true, maxConcurrentTasks: 3 };
  state.workspaceMode = "comfyui";
  state.comfyui = { currentWorkflow: {} };
  ws.bindWorkspaceActions();
  return { ws, modules, state, run, summary, pop, writes, tick: () => tick(), popWrites: () => popWrites,
    dispatch: (type, target) => listeners[type][0]({target, preventDefault() {}}) };
}
const payload = appName => ({ appName, provider: "comfyui", settings: {} });
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

test("100 queued jobs survive history trimming, remote id changes and same-ms FIFO", async t => {
  const { ws, modules, state, run, summary } = await setup();
  const submissions = [];
  const polls = [];
  modules.runtime.callHost = async (method, [args]) => {
    if (method === "comfyui.submitTask") {
      submissions.push(args.appName);
      return {taskId: `remote-${args.appName}`};
    }
    assert.equal(method, "comfyui.pollTask");
    return new Promise(resolve => polls.push(resolve));
  };
  t.mock.method(Date, "now", () => 1700000000000);
  ws.upsertRunningTask({taskId: "busy", provider: "comfyui", status: "running"});
  for (let i = 0; i < 100; i++) ws.enqueueRunTaskFlow(payload(String(i)), null);
  ws.flushQueuedTasks();
  assert.equal(state.runningTasks.length, 101);
  assert.match(run.textContent, /加入队列/);
  assert.match(summary.textContent, /1\/1/);
  assert.equal(submissions.length, 0);
  ws.upsertRunningTask({taskId: "busy", status: "succeeded"});
  for (let i = 0; i < 100; i++) {
    ws.flushQueuedTasks();
    ws.flushQueuedTasks();
    await nextTurn();
    assert.equal(submissions.length, i + 1);
    assert.equal(submissions[i], String(i));
    assert.equal(polls.length, 1);
    polls.shift()({failed: true, message: "simulated failure"});
    await nextTurn();
  }
  assert.equal(state.runningTasks.length, 24);
  assert.ok(state.runningTasks.every(task => task.status === "failed"));
});

test("run is guarded throughout async preparation and unlocks on failure", async () => {
  const { modules, run, state } = await setup();
  let rejectPrepare;
  let starts = 0;
  modules.comfyui.buildComfyRunPayload = () => {
    starts++;
    return new Promise((_, reject) => { rejectPrepare = reject; });
  };
  const first = run.click();
  const second = run.click();
  assert.equal(starts, 1);
  assert.equal(run.disabled, true);
  rejectPrepare(Error("capture failed"));
  await Promise.all([first, second]);
  assert.equal(run.disabled, false);
  modules.comfyui.buildComfyRunPayload = async () => ({payload: payload("retry")});
  await run.click();
  assert.equal(state.runningTasks.length, 1);
});

test("ticks and task events preserve quick controls, including zero feather", async () => {
  const { ws, pop, popWrites, tick, dispatch, writes } = await setup();
  await dispatch("click", { closest: () => ({ getAttribute: () => "quick-toggle-more" }) });
  assert.match(pop.html, /value="0" data-quick-setting="generativeFillFeather"/);
  const count = popWrites();
  ws.upsertRunningTask({taskId: "active", provider: "comfyui", status: "running"});
  const label = {};
  const target = { getAttribute: key => key === "data-quick-setting" ? "generativeFillFeather" : null,
    parentElement: { querySelector: () => label } };
  for (let i = 1; i <= 50; i++) {
    target.value = String(i * 4);
    dispatch("input", target);
    tick();
  }
  assert.equal(popWrites(), count);
  assert.equal(label.textContent, "200px");
  assert.equal(writes.length, 0);
  await dispatch("change", target);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].patch.generativeFillFeather, 200);
  assert.equal(writes[0].options.rerender, false);
});

test("reset and cancelled jobs never launch and parallel flushes respect the limit", async () => {
  const { ws, modules, state } = await setup();
  const started = [];
  modules.runtime.callHost = async (method, [args]) => {
    if (method === "comfyui.submitTask") {
      started.push(args.appName);
      return { taskId: `remote-${args.appName}` };
    }
    assert.equal(method, "comfyui.pollTask");
    return new Promise(() => {});
  };
  ws.enqueueRunTaskFlow(payload("stale"), null);
  state.runningTasks = [];
  const cancelled = ws.enqueueRunTaskFlow(payload("cancelled"), null);
  ws.upsertRunningTask({ taskId: cancelled, status: "cancelled" });
  state.settings.localQueueEnabled = false;
  for (let i = 0; i < 5; i++) ws.enqueueRunTaskFlow(payload(String(i)), null);
  ws.flushQueuedTasks();
  ws.flushQueuedTasks();
  await nextTurn();
  ws.flushQueuedTasks();
  assert.deepEqual(started, ["0", "1", "2"]);
  ws.upsertRunningTask({ taskId: "remote-1", status: "downloading" });
  ws.flushQueuedTasks();
  await nextTurn();
  assert.deepEqual(started, ["0", "1", "2", "3"]);
});

test("progress snapshots update once per batch, skip unchanged steps and leave elapsed time live", async t => {
  const { ws, modules, state, tick } = await setup();
  let now = 1700000000000;
  t.mock.method(Date, "now", () => now);
  const ids = ["one", "two", "three"];
  for (const taskId of ids) ws.upsertRunningTask({ taskId, status: "running", region: "cn" });
  const meta = {};
  let renders = 0;
  const list = {
    children: [{ getAttribute: () => "one", querySelector: () => meta }],
    set innerHTML(value) { renders++; }
  };
  const getById = modules.runtime.getById;
  modules.runtime.getById = id => id === "runningTaskList" ? list : getById(id);
  modules.runtime.isPluginRuntime = () => true;
  modules.runtime.callHost = async () => ids.map(taskId => ({
    taskId, region: "cn", phase: "running", step: { value: 3, max: 10 }, channel: "connected"
  }));
  await ws.refreshRunningHubProgress();
  assert.equal(renders, 1);
  const snapshot = state.runningTasks;
  assert.ok(snapshot.every(task => task.stepProgress.value === 3));
  await ws.refreshRunningHubProgress();
  assert.equal(state.runningTasks, snapshot);
  now += 5000;
  tick();
  await nextTurn();
  assert.match(meta.textContent, /00:05/);
  assert.equal(renders, 1);
});

test("ComfyUI reuses only the visible task's frame, then releases it on completion", async () => {
  const { ws, modules, state } = await setup();
  document.getElementById = () => null;
  await import(`../src/webview/comfyui.js?test=${instance}`);
  const requests = [];
  let updates = 0;
  const update = modules.comfyui.updateLiveTaskSnapshot;
  modules.comfyui.updateLiveTaskSnapshot = snapshot => { updates++; update(snapshot); };
  modules.runtime.isPluginRuntime = () => true;
  modules.runtime.callHost = async (method, [tasks]) => {
    assert.equal(method, "comfyui.readProgress");
    requests.push(tasks);
    return tasks.map(({ taskId, knownPreviewUpdatedAt }) => ({
      taskId, phase: "running", previewUpdatedAt: 20, previewDataUrl: knownPreviewUpdatedAt === 20 ? "" : `preview-${taskId}`
    }));
  };
  for (const taskId of ["a", "b"]) ws.upsertRunningTask({ taskId, status: "running", provider: "comfyui" });
  await ws.refreshRunningHubProgress();
  const { taskId } = state.comfyui.liveTask;
  await ws.refreshRunningHubProgress();
  assert.equal(updates, 2);
  assert.equal(requests[1].find(t => t.taskId === taskId).knownPreviewUpdatedAt, 20);
  assert.equal(requests[1].find(t => t.taskId !== taskId).knownPreviewUpdatedAt, undefined);
  assert.equal(state.comfyui.liveTask.previewDataUrl, `preview-${taskId}`);
  modules.comfyui.onTaskEnded({ taskId });
  assert.equal(state.comfyui.liveTask.previewDataUrl, "");
});

test("slow settings writes keep the latest snapshot and recover after failure", async () => {
  const { modules, state } = await setup();
  await import(`../src/webview/settings.js?test=${instance}`);
  const pending = [];
  modules.runtime.storageSetItem = (key, value) => new Promise((resolve, reject) => {
    pending.push({ key, saved: JSON.parse(value), resolve, reject });
  });
  const change = value => modules.settings.patchQuickSettings({ generativeFillFeather: value }, { rerender: false });
  const first = change(12);
  await nextTurn();
  const second = change(48);
  const last = change(0);
  assert.equal(state.settings.generativeFillFeather, 0);
  await nextTurn();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].saved.generativeFillFeather, 12);
  pending.shift().reject(Error("storage unavailable"));
  await assert.rejects(first, /storage unavailable/);
  await nextTurn();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].key, modules.state.STORAGE_KEYS.SETTINGS);
  assert.equal(pending[0].saved.generativeFillFeather, 0);
  pending.shift().resolve(true);
  await Promise.all([second, last]);
});

test("queued work keeps the placement choice made at enqueue, including workflow overrides", async () => {
  const { ws, modules, state } = await setup();
  const placements = [];
  modules.runtime.isPluginRuntime = () => true;
  modules.runtime.callHost = async (method, [args]) => {
    if (method === "comfyui.submitTask") return { taskId: args.appName };
    if (method === "comfyui.pollTask" && args.taskId.startsWith("tracked")) return { timedOut: true };
    if (["comfyui.pollTask", "comfyui.fetchTaskStatus"].includes(method)) return { dataUrl: "data:image/png;base64,AQID" };
    if (method === "photoshop.getActiveDocumentInfo") return { documentId: 1 };
    if (method === "photoshop.placeResultFromUrl") {
      placements.push(args.taskId);
      return { placed: true, documentId: 1 };
    }
    throw Error(`Unexpected call ${method}`);
  };
  state.settings.autoReturnToPhotoshop = false;
  ws.enqueueRunTaskFlow(payload("gallery"), null);
  state.settings.autoReturnToPhotoshop = true;
  ws.enqueueRunTaskFlow(payload("place"), null);
  ws.enqueueRunTaskFlow({ ...payload("workflow"), autoReturnToPhotoshop: false }, null);
  ws.enqueueRunTaskFlow(payload("tracked-place"), null);
  state.settings.autoReturnToPhotoshop = false;
  ws.enqueueRunTaskFlow(payload("tracked-gallery"), null);
  for (const enabled of [true, false, true, false, true]) {
    state.settings.autoReturnToPhotoshop = enabled;
    ws.flushQueuedTasks();
    await nextTurn();
  }
  assert.deepEqual(placements, ["place", "tracked-place"]);
  assert.equal(state.runningTasks.length, 5);
  assert.ok(state.runningTasks.every(task => task.status === "succeeded"));
});

test("run action distinguishes missing keys, required values and a ready batch", async () => {
  const { ws, modules, state, run, summary } = await setup();
  modules.runtime.isPluginRuntime = () => true;
  state.workspaceMode = "app";
  state.currentApp = { id: "demo", name: "Long application name", inputs: [{ key: "subject", label: "主体", type: "text", required: true }] };
  state.formValues = { subject: " " };
  state.settings.apiKey = "";
  ws.updateRunButtonState();
  assert.match(run.textContent, /配置 RunningHub/);
  assert.doesNotMatch(summary.textContent, /已就绪/);
  state.settings.apiKey = "demo";
  ws.updateRunButtonState();
  assert.match(summary.textContent, /必填项.*主体/);
  state.formValues.subject = "test";
  state.settings.batchDrawCount = 3;
  ws.updateRunButtonState();
  assert.equal(summary.textContent, "");
  assert.equal(summary.hidden, true);
  assert.equal(run.textContent, "开始运行 ×3");
  state.currentApp = { id: modules.state.THIRD_PARTY_APP_ID, inputs: [] };
  ws.updateRunButtonState();
  assert.match(run.textContent, /配置 .*密钥/);
  assert.doesNotMatch(summary.textContent, /已就绪/);
  let tab;
  modules.ui.setActiveView = id => { tab = id; };
  await run.click();
  assert.equal(tab, "tabSettings");
});
