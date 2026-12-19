import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { createDocumentMonitor } from "../src/host/photoshop/document-monitor.js";

// Exercise the actual panel entry points with a deterministic UXP timer queue.
for (const entry of ["host-entry", "host-network-panel-entry"]) {
  const { outputFiles: [host] } = await build({
    entryPoints: [fileURLToPath(new URL(`../src/${entry}.js`, import.meta.url))],
    bundle: true, write: false, format: "iife", external: ["uxp", "photoshop", "pixelrunner-network.uxpaddon"]
  });
  let previewReady;
  runInNewContext(host.text, {
    window: {}, location: { protocol: "file:" },
    document: { addEventListener(name, fn) { if (name === "DOMContentLoaded") previewReady = fn; }, getElementById() {} }
  });
  previewReady();
  const timeouts = new Map(), messages = [], handlers = {};
  let entries, subscription, reads = 0, removed = 0;
  let doc = { id: 13, title: "横图.psd", width: { _value: 1920 }, height: 1080, selection: {} };
  const photoshop = {
    app: { version: "26.0", get activeDocument() { reads++; return doc; } },
    action: {
      addNotificationListener(events, callback) {
        assert.ok(!subscription);
        subscription = { events, callback };
      },
      removeNotificationListener(events, callback) {
        assert.equal(subscription.events, events);
        assert.equal(subscription.callback, callback);
        subscription = null;
        removed++;
      }
    }
  };
  const webview = { postMessage(message) { if (message.type === "pixelrunner.ps.documentChanged") messages.push(message); } };
  const context = {
    console,
    require(name) {
      if (name === "uxp") return { entrypoints: { setup(config) { entries = config; } } };
      if (name === "photoshop") return photoshop;
      throw Error(`No native addon in ${entry} test`);
    },
    document: {
      body: { classList: { add() {} } },
      getElementById(id) { return id === "pixelrunnerWebview" ? webview : null; },
      addEventListener(name, handler) { handlers[name] = handler; }
    },
    addEventListener(name, handler) { handlers[name] = handler; },
    removeEventListener(name) { delete handlers[name]; },
    setTimeout(fn, ms) { timeouts.set(fn, ms); return fn; },
    clearTimeout(fn) { timeouts.delete(fn); },
    clearInterval() {}
  };
  const flush = () => {
    assert.equal(timeouts.size, 1);
    const [[fn, ms]] = timeouts;
    assert.ok(ms >= 250 && ms <= 300);
    timeouts.clear();
    fn();
  };
  context.window = context;
  runInNewContext(host.text, context);
  handlers.DOMContentLoaded();
  const panel = entries.panels.mainPanel;
  panel.hide();
  const ready = () => handlers.message({ source: webview, data: { type: "pixelrunner.webview.ready" } });
  ready();
  assert.equal(reads, 0);
  panel.show();
  panel.show();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].width, 1920);
  const { events, callback } = subscription;
  for (const event of ["open", "close", "make", "select", "set"]) assert.ok(events.includes(event));
  callback("set", { _target: [{ _ref: "brush" }] });
  assert.equal(timeouts.size, 0);
  doc.selection.bounds = [12, 15, 1036, 1039];
  for (let i = 0; i < 1000; i++) callback("set", { _target: [{ _ref: "channel", _property: "selection" }] });
  assert.equal(reads, 1);
  flush();
  assert.equal(reads, 2);
  assert.deepEqual({ ...messages.at(-1) }, {
    type: "pixelrunner.ps.documentChanged", hasActiveDocument: true, documentId: 13, title: "横图.psd",
    width: 1920, height: 1080, hasSelection: true, selectionWidth: 1024, selectionHeight: 1024
  });
  callback("select"); flush();
  assert.equal(messages.length, 2, "identical snapshot should not cross the bridge");
  doc.selection.bounds = null;
  callback("set"); flush();
  assert.equal(messages.at(-1).hasSelection, false);
  callback("open"); panel.hide();
  const before = reads;
  doc = { id: 14, title: "B", width: 200, height: 300 };
  callback("select");
  assert.equal(reads, before);
  assert.equal(timeouts.size, 0);
  panel.show();
  assert.equal(messages.at(-1).documentId, 14);
  doc = null;
  callback("close"); flush();
  assert.equal(messages.at(-1).hasActiveDocument, false);
  const count = messages.length;
  callback("open");
  handlers.message({ source: webview, data: { type: "pixelrunner.webview.failed" } });
  panel.hide();
  panel.show();
  callback("open");
  assert.equal(timeouts.size, 0);
  assert.equal(messages.length, count);
  ready();
  assert.equal(messages.length, count + 1, "reloaded view needs the same snapshot");
  callback("open");
  await panel.destroy();
  callback("open");
  assert.equal(timeouts.size, 0);
  assert.equal(removed, 1);
  panel.show();
  await entries.plugin.destroy();
  assert.equal(removed, 2);
  assert.equal(handlers.message, undefined);

  // Even if entrypoints.setup throws and DOMContentLoaded has already fired, mountWebView still binds.
  let immediateMounted = false;
  const fallbackCtx = {
    console: { log() {}, warn() {}, error() {} },
    require(name) {
      if (name === "uxp") return { entrypoints: { setup() { throw new Error("unsupported setup"); } } };
      if (name === "photoshop") return photoshop;
      throw Error(`No native addon in ${entry} fallback test`);
    },
    document: {
      readyState: "complete",
      body: { classList: { add() {} } },
      getElementById(id) { return id === "pixelrunnerWebview" ? { postMessage() {} } : null; },
      addEventListener() {}
    },
    addEventListener(name) { if (name === "message") immediateMounted = true; },
    removeEventListener() {},
    setTimeout, clearTimeout, clearInterval() {}
  };
  fallbackCtx.window = fallbackCtx;
  runInNewContext(host.text, fallbackCtx);
  assert.equal(immediateMounted, true, "mountWebView must still bind when DOM is already ready and entrypoints.setup throws");
}

let fallback, unbound;
const limited = createDocumentMonitor({ app: {}, action: {
  async addNotificationListener(names, callback) {
    if (names.includes("historyStateChanged")) throw Error("unsupported event");
    fallback = { names, callback };
  },
  removeNotificationListener(names, callback) { unbound = { names, callback }; }
} }, { postMessage() {} });
limited.setVisible(true);
await Promise.resolve();
await limited.dispose();
assert.deepEqual(fallback.names, ["select", "open", "close", "make", "set"]);
assert.equal(unbound.names, fallback.names);
assert.equal(unbound.callback, fallback.callback);

let complete, removals = 0;
const monitor = createDocumentMonitor({ app: {}, action: {
  addNotificationListener() { return new Promise(resolve => { complete = resolve; }); },
  removeNotificationListener() { removals++; }
} }, { postMessage() {} });
monitor.setVisible(true);
const pending = monitor.dispose();
complete();
await pending;
await monitor.dispose();
assert.equal(removals, 1, "late registration cleaned up exactly once");
console.log("Photoshop panel document notifications, debounce, hide/show and cleanup passed");
