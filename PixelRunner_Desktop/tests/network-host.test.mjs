import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { compileFunction, runInNewContext } from "node:vm";
import { build } from "esbuild";
import fs from "node:fs/promises";
import path from "node:path";

// Exercise each product entry, so a shared adapter's optional fallback cannot
// accidentally enable Photoshop networking in either desktop product.
for (const [platform, productRoot] of [
  ["Windows", new URL("../", import.meta.url)],
  ["macOS", new URL("../../PixelRunner_Macos/", import.meta.url)]
]) {
  test(`${platform} desktop entry uses helper HTTP and WebSocket, including helper failure`, async () => {
    // Evaluate only the actual build script's adapter declaration. Importing the
    // whole script would write product output; duplicating it would hide drift.
    const buildSource = await fs.readFile(new URL("scripts/build.mjs", productRoot), "utf8");
    const adapterStart = buildSource.indexOf("const hostAdapter=");
    const adapterEnd = buildSource.indexOf("const settingsAdapter=");
    assert.ok(adapterStart >= 0 && adapterEnd > adapterStart);
    const hostAdapter = compileFunction(`${buildSource.slice(adapterStart, adapterEnd)};return hostAdapter;`,
      ["fs", "path", "root", "shared"])(fs, path, fileURLToPath(productRoot),
      fileURLToPath(new URL("../../PixelRunner/", import.meta.url)));
    const { outputFiles: [host] } = await build({
      entryPoints: [fileURLToPath(new URL("src/host/main.js", productRoot))], bundle: true, write: false, format: "iife",
      plugins: [hostAdapter],
      external: ["photoshop", "uxp", "pixelrunner-window.uxpaddon"]
    });
    let entries, tick, failure;
    const messages = [], requests = [], socketRequests = [], closed = [];
    const addon = {
      showWindow() {}, closeWindow() {}, postWindowMessage() {},
      takeWindowMessages() { return JSON.stringify(messages.splice(0).map((message) => JSON.stringify(message))); },
      getWindowStatus() { return '{"error":""}'; },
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
        if (name === "photoshop") return { app: { version: "26.0.0" } };
        if (name === "pixelrunner-window.uxpaddon") return addon;
        throw new Error(`Unexpected module: ${name}`);
      }
    };
    context.window = context;
    runInNewContext(host.text, context);
    try {
      await entries.commands.openWorkspace();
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
      entries?.plugin.destroy();
    }
  });
}
