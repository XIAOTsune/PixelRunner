import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

// Exercise each product entry, so a shared adapter's optional fallback cannot
// accidentally enable Photoshop networking in either desktop product.
for (const [platform, productRoot] of [
  ["Windows", new URL("../", import.meta.url)],
  ["macOS", new URL("../../PixelRunner_Macos/", import.meta.url)]
]) {
  test(`${platform} desktop entry tracks document visibility and uses helper HTTP and WebSocket, including helper failure`, async () => {
    const { outputFiles: [host] } = await build({
      entryPoints: [fileURLToPath(new URL("src/host/main.js", productRoot))], bundle: true, write: false, format: "iife",
      external: ["photoshop", "uxp", "pixelrunner-window.uxpaddon"]
    });
    let entries, tick, failure;
    const messages = [], requests = [], socketRequests = [], closed = [];
    const windowStatus = { open: true, ready: true, visible: true, error: "" };
    const snapshots = [];
    let listener, reads = 0;
    const photoshop = {
      app: { version: "26.0.0", get activeDocument() { reads++; return { id: 4, title: "Desktop", width: 8, height: 6 }; } },
      action: {
        addNotificationListener(events, fn) { listener = fn; },
        removeNotificationListener(events, fn) { assert.equal(fn, listener); listener = null; }
      }
    };
    const addon = {
      showWindow() {}, closeWindow() {}, postWindowMessage(text) { snapshots.push(JSON.parse(text)); },
      takeWindowMessages() { return JSON.stringify(messages.splice(0).map((message) => JSON.stringify(message))); },
      getWindowStatus() { return JSON.stringify(windowStatus); },
      startHttp() { assert.fail("Desktop must not use Photoshop in-process HTTP"); },
      startHelperHttp(input) {
        const request = JSON.parse(input);
        requests.push(request);
        messages.push({ type: "pixelrunner.native.http", id: request.id, ...(failure
          ? { error: failure }
          : { result: { status: 200, headers: [["content-type", "image/png"]], bodyBase64: "iVBORw0KGgo=" } }) });
      },
      cancelHttp() {},
      openSocket(input) {
        const request = JSON.parse(input);
        socketRequests.push(request);
        messages.push({ type: "pixelrunner.native.socket", id: request.id, event: "message", data: "helper progress" });
      },
      closeSocket(id) { closed.push(id); },
      readUserData() { return '{"entries":{}}'; }, writeUserData() { return true; },
      readPhotoshopData() { return '{"found":false}'; }
    };
    const context = {
      console, URL, atob, btoa, setTimeout, clearTimeout,
      fetch() { assert.fail("Desktop must not use UXP fetch"); },
      WebSocket: class { constructor() { assert.fail("Desktop must not use UXP WebSocket"); } },
      document: { getElementById() { return null; }, addEventListener() {} },
      setInterval(callback) { tick = callback; return 1; }, clearInterval() {},
      require(name) {
        if (name === "uxp") return {
          entrypoints: { setup(value) { entries = value; } },
          storage: { localFileSystem: { async getPluginFolder() { return { nativePath: "test-plugin" }; } } }
        };
        if (name === "photoshop") return photoshop;
        if (name === "pixelrunner-window.uxpaddon") return addon;
        throw new Error(`Unexpected module: ${name}`);
      }
    };
    context.window = context;
    runInNewContext(host.text, context);
    try {
      await entries.commands.openWorkspace();
      messages.push({ type: "pixelrunner.webview.ready" });
      tick();
      assert.equal(snapshots.at(-1).type, "pixelrunner.ps.documentChanged");
      assert.equal(snapshots.at(-1).documentId, 4);
      windowStatus.visible = false;
      tick();
      listener("open");
      tick();
      assert.equal(reads, 1);
      windowStatus.visible = true;
      tick();
      tick();
      assert.equal(reads, 2, "reopen refreshes once, drain loop does not poll Photoshop");
      messages.push({ type: "pixelrunner.webview.failed", message: "render error" });
      tick();
      await new Promise(resolve => setImmediate(resolve));
      tick();
      assert.equal(listener, null);
      assert.equal(reads, 2, "native ready flag alone cannot reactivate a failed view");
      messages.push({ type: "pixelrunner.webview.ready" });
      tick();
      assert.equal(reads, 3);
      for (const url of ["https://api.example.test/task", "https://cdn.example.test/result.png"]) {
        const pending = context.fetch(url);
        tick();
        assert.equal(Buffer.from(await (await pending).arrayBuffer()).toString("base64"), "iVBORw0KGgo=");
      }
      assert.equal(requests.length, 2);
      assert.ok(requests.every((request) => request.connectTimeoutMs === undefined));
      const socket = new context.WebSocket("wss://api.example.test/progress");
      const received = [];
      socket.onmessage = ({ data }) => received.push(data);
      tick();
      assert.equal(socketRequests.length, 1);
      assert.deepEqual(received, ["helper progress"]);
      socket.close();
      assert.deepEqual(closed, [socket.id]);

      for (const error of [
        { message: "Helper failed to launch", helperUnavailable: true },
        { message: "Helper connect failed", retryViaHelper: true },
        { message: "Connection interrupted", responseUnknown: true }
      ]) {
        failure = error;
        const pending = context.fetch("https://api.example.test/task", { method: "POST", body: "{}" });
        tick();
        await assert.rejects(pending, /联网助手|请求可能已送达/);
      }
      assert.equal(requests.length, 5, "helper errors never replay a POST through Photoshop");
    } finally {
      await entries?.plugin.destroy();
      assert.equal(listener, null);
    }
  });
}

test("Windows desktop plugin.destroy returns synchronously even if removeNotificationListener never settles, and native window uses non-blocking hide and bounded shutdown", async () => {
  const { outputFiles: [host] } = await build({
    entryPoints: [fileURLToPath(new URL("../src/host/main.js", import.meta.url))],
    bundle: true, write: false, format: "iife",
    external: ["photoshop", "uxp", "pixelrunner-window.uxpaddon"]
  });
  let entries, tick, closeCalls = 0, removeCalls = 0;
  const messages = [];
  const addon = {
    showWindow() {},
    closeWindow() { closeCalls++; return true; },
    postWindowMessage() { return true; },
    takeWindowMessages() { return JSON.stringify(messages.splice(0).map((item) => JSON.stringify(item))); },
    getWindowStatus() { return JSON.stringify({ open: true, ready: true, visible: true, error: "" }); },
    startHttp() {}, startHelperHttp() {}, cancelHttp() {},
    openSocket() {}, closeSocket() {},
    readUserData() { return '{"entries":{}}'; },
    writeUserData() { return true; },
    readPhotoshopData() { return '{"found":false}'; }
  };
  const photoshop = {
    app: { version: "26.0.0", activeDocument: { id: 1, title: "Doc", width: 100, height: 100 } },
    action: {
      addNotificationListener() { return Promise.resolve(); },
      removeNotificationListener() { removeCalls++; return new Promise(() => {}); }
    }
  };
  const context = {
    console, URL, atob, btoa, setTimeout, clearTimeout,
    document: { getElementById() { return null; }, addEventListener() {} },
    setInterval(callback) { tick = callback; return 1; },
    clearInterval() {},
    require(name) {
      if (name === "uxp") return {
        entrypoints: { setup(value) { entries = value; } },
        storage: { localFileSystem: { async getPluginFolder() { return { nativePath: "test-plugin" }; } } }
      };
      if (name === "photoshop") return photoshop;
      if (name === "pixelrunner-window.uxpaddon") return addon;
      throw new Error(`Unexpected module: ${name}`);
    }
  };
  context.window = context;
  runInNewContext(host.text, context);
  await entries.commands.openWorkspace();
  messages.push({ type: "pixelrunner.webview.ready" });
  tick();
  await new Promise((resolve) => setImmediate(resolve));
  const result = entries.plugin.destroy();
  assert.equal(result, undefined, "Windows desktop plugin.destroy must return synchronously without awaiting host IPC");
  assert.equal(closeCalls, 1);
  assert.equal(removeCalls, 1);

  const windowCpp = await fs.readFile(new URL("../native/window.cpp", import.meta.url), "utf8");
  assert.match(windowCpp, /bool\s+closeWindow\(\)\s*\{[^}]*ShowWindowAsync\(/);
  assert.match(windowCpp, /cv\.wait_for\([^)]*2000/);
  assert.match(windowCpp, /uiThread\.detach\(\)/);
});
