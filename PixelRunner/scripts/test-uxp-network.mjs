import assert from "node:assert/strict";
import { createContext, runInContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Load the real standard entry together with probes into the shared network code.
const { outputFiles: [host], metafile } = await build({
  stdin: {
    contents: `import "./host-entry.js";
      import { fetchBinaryWithMetadata } from "./host/photoshop/deps.js";
      import { observeRunningHubProgress, readRunningHubProgress, stopRunningHubProgress } from "./host/runninghub-progress.js";
      globalThis.networkProbe = { fetchBinaryWithMetadata, observeRunningHubProgress, readRunningHubProgress, stopRunningHubProgress };`,
    resolveDir: fileURLToPath(new URL("../src/", import.meta.url))
  },
  bundle: true,
  write: false,
  metafile: true,
  format: "iife",
  external: ["photoshop", "uxp"]
});
assert.ok(!Object.keys(metafile.inputs).some((name) => /host-network-panel-entry|native-fetch|native-websocket/.test(name)));

const requests = [];
const sockets = [];
const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64"));
let streamReads = 0;
const nativeFetch = async (url, options) => {
  requests.push({ url, options });
  if (url.includes("result.png")) return {
    ok: true, status: 200, url,
    headers: new Headers({ "content-type": "image/png", "content-length": String(png.length) }),
    body: { getReader() { streamReads++; throw new Error("UXP stream is unavailable"); } },
    async arrayBuffer() { return png.slice().buffer; }
  };
  return { ok: true, status: 200, async text() {
    return JSON.stringify({ code: 0, data: { remainMoney: "12.50", remainPoint: 40, currentTaskCounts: 0 } });
  } };
};
class UxpWebSocket {
  constructor(url) { this.url = url; sockets.push(this); }
  close() { this.closed = true; }
}
const replies = [];
const webview = { postMessage(message) { replies.push(message); } };
let mount, receive;
const sandbox = createContext({
  console, URL, Headers, Uint8Array, ArrayBuffer, atob, btoa, setTimeout, clearTimeout,
  fetch: nativeFetch, WebSocket: UxpWebSocket,
  require(name) {
    if (name === "photoshop") return { app: { version: "26.0.0" } };
    if (name === "uxp") return {};
    assert.fail(`The standard UXP entry must not load a native addon: ${name}`);
  },
  document: {
    body: { classList: { add() {} } },
    getElementById(id) { return id === "pixelrunnerWebview" ? webview : null; },
    addEventListener(type, listener) { if (type === "DOMContentLoaded") mount = listener; }
  }
});
sandbox.window = sandbox;
sandbox.addEventListener = (type, listener) => { if (type === "message") receive = listener; };
runInContext(host.text, sandbox);
mount();
assert.equal(sandbox.fetch, nativeFetch, "standard startup preserves Photoshop fetch");
assert.equal(sandbox.WebSocket, UxpWebSocket, "standard startup preserves Photoshop WebSocket");
receive({ source: webview, data: { type: "pixelrunner.webview.ready" } });
receive({ source: webview, data: { id: "account", method: "runninghub.fetchAccountStatus", args: [{ apiKey: "local-test-key", region: "cn" }] } });
await new Promise((resolve) => setImmediate(resolve));
const account = replies.find((reply) => reply.id === "account");
assert.equal(account?.error, null);
assert.equal(account.result.balance, "12.50");
assert.equal(requests.length, 1);
assert.match(requests[0].url, /runninghub\.cn/);

const downloaded = await sandbox.networkProbe.fetchBinaryWithMetadata("https://new-cdn.example.test/result.png");
assert.deepEqual([...new Uint8Array(downloaded.buffer)], [...png]);
assert.equal(streamReads, 0, "result downloads read arrayBuffer without touching Response.body");

try {
  const url = "wss://www.runninghub.cn/ws/c_instance?clientId=local-test";
  sandbox.networkProbe.observeRunningHubProgress("task", "cn", { data: { netWssUrl: url } }, "running");
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, url);
  sockets[0].onopen();
  sockets[0].onmessage({ data: JSON.stringify({ type: "progress", data: { value: 3, max: 4 } }) });
  const progress = sandbox.networkProbe.readRunningHubProgress([[{ taskId: "task", region: "cn" }]])[0];
  assert.equal(progress.channel, "connected");
  assert.equal(progress.step.value, 3);
  assert.equal(progress.step.max, 4);
} finally {
  sandbox.networkProbe.stopRunningHubProgress("task", "cn");
}
assert.equal(sockets[0].closed, true);
console.log("Standard UXP preserves Photoshop HTTP/WebSocket and downloads PNGs through arrayBuffer without a native addon.");
