import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createBridgeResponse } from "../src/host/bridge.js";
import * as i18n from "../src/shared/i18n.js";
import { cleanLogText, createWorkspaceLog, makeLogEntry } from "../src/webview/workspace-log.js";

for (const locale of ["zh-CN", "en"]) {
  const json = await readFile(new URL("../src/locales/" + locale + "/workspace.json", import.meta.url), "utf8");
  i18n.registerMessages(locale, JSON.parse(json), "workspace");
}

class Element {
  constructor(tag = "div", id = "") {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.className = "";
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.hidden = false;
    this.disabled = false;
    this.scrollTop = 0;
    this.parentNode = null;
    this._textContent = "";
    const classes = new Set();
    this.classList = {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name),
      toggle: (name, force) => {
        const next = force === undefined ? !classes.has(name) : Boolean(force);
        next ? classes.add(name) : classes.delete(name);
        return next;
      }
    };
  }
  get textContent() { return this._textContent + this.children.map(child => child.textContent).join(""); }
  set textContent(value) { this._textContent = String(value); this.children = []; }
  get lastElementChild() { return this.children.at(-1) || null; }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this);
  }
  append(...nodes) { for (const node of nodes) { node.parentNode = this; this.children.push(node); } }
  prepend(node) { node.parentNode = this; this.children.unshift(node); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  async click() { for (const listener of this.listeners.click || []) await listener({ target: this }); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  focus() { document.activeElement = this; }
  scrollIntoView() { this.scrolled = true; }
}

const ids = ["logWindow", "logFeedback", "runningTaskList", "logLatestPreview", "logIssueBadge",
  "logAll", "logIssues", "logCopy", "logCard", "btnToggleLog", "btnClearLog"];
const elements = Object.fromEntries(ids.map(id => [id, new Element("div", id)]));
globalThis.document = { activeElement: null, createElement: tag => new Element(tag) };

elements.runningTaskList.append(Object.assign(new Element("article"), { dataset: { taskId: "remote-42" } }));
const sent = [];
const copied = [];
const modules = {
  main: { displayVersion: "3.1.5" },
  state: { state: { runningTasks: [{
    taskId: "remote-42",
    logContext: { runId: "local-42" }
  }] } },
  workspace: { clearCompletedRunningTasks: () => 3 },
  runtime: {
    getById: id => elements[id],
    postHostMessage: message => sent.push(message)
  }
};
const log = createWorkspaceLog(modules, async value => { copied.push(value); return true; });
log.bind();
assert.equal(elements.logWindow.children.length, 1);
assert.match(elements.logWindow.textContent, /像素起子 3\.1\.5/);

log.logToWorkspace("任务已加入本地队列", "info", {
  stage: "queue", runId: "local-42", provider: "RunningHub", appName: "局部精修",
  appId: "public-app-123", region: "cn", batch: "2/3"
});
log.logToWorkspace("任务已提交 remote-42", "success", {
  stage: "submit", runId: "local-42", taskId: "remote-42",
  provider: "RunningHub", appName: "局部精修", appId: "public-app-123",
  region: "cn", batch: "2/3"
});
const unsafe = "错误内容 <img src=x> https://service.test/api?token=top-secret api_key=sk-secret123 prompt=private words";
log.logToWorkspace(unsafe, "error", {
  stage: "run", runId: "local-42", taskId: "remote-42",
  provider: "RunningHub", appName: "局部精修", appId: "public-app-123",
  region: "cn", batch: "2/3", errorCode: 416, httpStatus: 503
});

const issue = elements.logWindow.children[0];
assert.equal(issue.dataset.level, "error");
assert.match(issue.textContent, /执行任务/);
assert.match(issue.textContent, /错误码 416/);
assert.match(issue.textContent, /HTTP 503/);
assert.match(issue.textContent, /局部精修/);
assert.doesNotMatch(issue.textContent, /top-secret|sk-secret123|private words|service\.test/);
assert.doesNotMatch(issue.children.map(child => child.tagName).join(","), /IMG/);
assert.match(issue.textContent, /本次经过.*本地排队.*信息\s.*提交任务.*成功/);
assert.match(sent.at(-1).message, /remote-42.*错误码 416.*HTTP 503/);

await elements.logIssueBadge.click();
assert.equal(elements.logWindow.children.length, 1);
assert.equal(elements.logIssues.attributes["aria-pressed"], "true");
await elements.logAll.click();
assert.equal(elements.logWindow.children.length, 4);
const latestIssue = elements.logWindow.children[0];
const details = latestIssue.children.find(child => child.tagName === "DETAILS");
assert.match(details.textContent, /日志编号/);
const actions = latestIssue.children.find(child => child.className === "log-actions");
await actions.children.find(button => button.textContent === "复制诊断").click();
assert.match(copied.at(-1), /remote-42/);
assert.doesNotMatch(copied.at(-1), /top-secret|sk-secret123|private words|service\.test/);

await actions.children.find(button => button.textContent === "定位任务").click();
assert.equal(document.activeElement.dataset.taskId, "remote-42");
assert.equal(document.activeElement.scrolled, true);

i18n.setLocale("en");
log.refresh();

assert.equal(elements.logIssues.textContent, "Issues 1");
await elements.logCopy.click();
assert.match(copied.at(-1), /PixelRunner 3\.1\.5/);
assert.doesNotMatch(copied.at(-1), /top-secret|sk-secret123|private words/);

assert.equal(makeLogEntry("no stage", "error", { stage: "wrong" }).stage, "");

for (let i = 0; i < 305; i++) log.logToWorkspace("event-" + i, "info");
assert.equal(elements.logWindow.children.length, 300);
await elements.btnClearLog.click();
assert.equal(elements.logWindow.children.length, 1);
assert.match(elements.logWindow.textContent, /3 finished task cards/);
assert.ok(sent.length > 300);
assert.equal(elements.logIssueBadge.hidden, true);
const failure = Object.assign(new Error("private raw text"), { httpStatus: 429, raw: { apiKey: "private" } });
const reply = createBridgeResponse({ id: "example", method: "runninghub.submitTask" }, null, failure);
assert.equal(reply.error.httpStatus, 429);
assert.doesNotMatch(JSON.stringify(reply), /private/);
assert.match(cleanLogText("file C:\\Users\\person\\image.png"), /\[…\]/);

// Exercise concurrent failures through the real queue and ID replacement.
i18n.setLocale("zh-CN");
globalThis.document.querySelectorAll = () => [];
globalThis.window = {
  setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
  PixelRunnerModules: {
    ui: log,
    state: {
      state: { runningTasks: [], settings: { maxConcurrentTasks: 3 } },
      normalizeRunningHubRegion: value => value || "cn"
    },
    runtime: {
      getById: () => null, isPluginRuntime: () => true,
      async callHost(method, [args]) {
        if (args.appId === "rejected") throw Object.assign(new Error("private body"), { httpStatus: 429 });
        if (method.endsWith(".submitTask")) return { taskId: "task-" + args.appId };
        if (method === "comfyui.pollTask") return { failed: true, message: "[#27 KSampler] CUDA out of memory" };
        return { failed: true, message: "private body", errorCode: 433, result: { prompt: "private" } };
      }
    }
  }
};
await import("../src/webview/workspace.js");
const workspace = window.PixelRunnerModules.workspace;
const momoChannelError = workspace.normalizeTaskFailureMessage(
  "Gemini 渠道服务异常（HTTP 503）：No available channel for model mj_imagine under group default (distributor) (request id: momo-req-123)",
  { provider: "gemini", channelId: "momo", model: "midjourney" }
);
assert.match(momoChannelError, /NewAPI Midjourney 在分组「default」中找不到模型「mj_imagine」的可用通道/);
assert.match(momoChannelError, /momo-req-123/);
const payload = { settings: {}, inputs: { prompt: "private" }, apiKey: "private", region: "cn" };
const runId = workspace.enqueueRunTaskFlow({ ...payload, appId: "first", appName: "精修", _batchIndex: 2, _batchTotal: 3 });
const other = workspace.enqueueRunTaskFlow({ ...payload, appId: "second", appName: "重绘", provider: "comfyui" });
const local = workspace.enqueueRunTaskFlow({ ...payload, appId: "rejected", appName: "放大" });
workspace.flushQueuedTasks();
await new Promise(resolve => setImmediate(resolve));
const errors = elements.logWindow.children.filter(item => item.dataset.level === "error");
assert.equal(errors.length, 3);
const remoteFailure = errors.find(item => item.textContent.includes(runId));
assert.match(remoteFailure.textContent, /执行任务.*433.*节点参数.*精修.*2\/3.*task-first/);
assert.ok(!remoteFailure.textContent.includes(other));
assert.match(errors.find(item => item.textContent.includes(other)).textContent, /#27 KSampler.*显存/);
assert.match(errors.find(item => item.textContent.includes(local)).textContent, /提交任务.*HTTP 429.*频繁/);
assert.doesNotMatch(JSON.stringify(sent), /private|top-secret|sk-secret123/);
assert.match(window.PixelRunnerModules.state.state.runningTasks.find(task => task.taskId === "task-second").detail, /KSampler/);
console.log("Workspace log and concurrent task diagnostics passed.");
