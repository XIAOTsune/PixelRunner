import { resolveObjectURL } from "node:buffer";
import { Worker as Thread } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { renderWorkers } from "./render-workers.mjs";
import { createTilePool } from "../src/webview/tile-pool.js";
import { glazeDispatch } from "../src/webview/glaze-dispatch.js";
import { glazeChannel, acceptGlazeReply } from "../src/host/glaze-channel.js";
import { glazeLayers } from "../src/shared/color-glaze.js";

export async function workerScript(harden = false, name = "glaze-tile") {
  const { outputFiles } = await build({
    stdin: { contents: `export { default } from "./${name}.worker.js";`,
      resolveDir: fileURLToPath(new URL("../src/webview/", import.meta.url)) },
    bundle: true, write: false, format: "esm", target: "chrome114", plugins: [renderWorkers(harden)]
  });
  return (await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`)).default;
}

export class BrowserWorker {
  constructor(url) {
    this.thread = new Thread(`
      const { parentPort, workerData } = require("node:worker_threads");
      globalThis.self = { postMessage: (data, transfer) => parentPort.postMessage(data, transfer) };
      workerData.text().then(code => {
        new Function(code)();
        parentPort.on("message", data => self.onmessage({ data }));
      });`, { eval: true, workerData: resolveObjectURL(url) });
    this.thread.on("message", data => this.onmessage({ data }));
    this.thread.on("error", e => this.onerror(e));
  }
  postMessage(data, transfer) { this.thread.postMessage(data, transfer); }
  terminate() { void this.thread.terminate(); }
}

export async function runTiles(script, size, bridge, tiles, settings, consume, trace) {
  const target = {}, queue = [];
  let id = 0, wireMs = 0, chars = 0;
  function wire(data) {
    const start = performance.now();
    const text = JSON.stringify(data);
    chars += text.length;
    const result = JSON.parse(text);
    wireMs += performance.now() - start;
    return result;
  }
  const dispatch = glazeDispatch(script, size, async (_, [packet]) => acceptGlazeReply(target, wire(packet)));
  const channel = glazeChannel(target, "bench", packet => dispatch.receive(wire(packet)), size);
  const pool = createTilePool(script, size);
  async function flush() {
    const layers = await queue.shift();
    if (!layers) throw Error("Worker unavailable");
    for (const layer of layers) consume(layer);
  }
  try {
    for (const tile of tiles) {
      queue.push(bridge ? channel.run(tile, settings, glazeLayers(settings).length, trace) :
        pool.run({ tile, settings, id: ++id }, [tile.data.buffer]).then(result => result?.layers));
      if (queue.length === size) await flush();
    }
    while (queue.length) await flush();
  } finally {
    channel.close();
    dispatch.dispose();
    pool.dispose();
  }
  return { wireMs: Math.round(wireMs), chars };
}
