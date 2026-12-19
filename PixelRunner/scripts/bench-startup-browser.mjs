/* global window, document, KeyboardEvent, MutationObserver, DataTransfer */
// Run after build. Optional argument: a second directory with app.html and dist/
// from a pre-split checkout. Use fresh profiles, no virtual clock or HTTP cache.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { once } from "node:events";

function probe(baseline, faults) {
  const errors = [], longTasks = [];
  window.addEventListener("error", e => errors.push(e.message));
  window.addEventListener("unhandledrejection", e => errors.push(String(e.reason)));
  new PerformanceObserver(list => longTasks.push(...list.getEntries().map(e => [e.startTime, e.duration])))
    .observe({ type: "longtask", buffered: true });
  const now = () => performance.now();
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const check = (ok, message) => { if (!ok || errors.length) throw Error(errors[0] || message); };
  const el = id => document.getElementById(id);
  const scripts = () => performance.getEntriesByType("resource").filter(e => e.initiatorType === "script" && !e.name.endsWith("/probe.js"));
  const send = result => fetch("/done", { method: "POST", body: JSON.stringify(result) });
  async function until(predicate, message) {
    const start = now();
    while (!predicate()) {
      check(now() - start < 5000, message);
      await delay(5);
    }
  }
  async function exercisePhoto(report) {
    const src = document.createElement("canvas");
    src.width = src.height = 420;
    const paint = src.getContext("2d");
    paint.fillStyle = "#5783a7";
    paint.fillRect(0, 0, 420, 420);
    const transfer = new DataTransfer();
    transfer.items.add(new File([await new Promise(resolve => src.toBlob(resolve))], "fixture.png", { type: "image/png" }));
    const file = el("relightFile");
    file.files = transfer.files;
    const ctx = el("relightCanvas").getContext("2d");
    const put = ctx.putImageData;
    let frame, count = 0, elapsed, start;
    ctx.putImageData = function (image, x, y) {
      put.call(this, image, x, y);
      elapsed = now() - start;
      frame = image.data;
      count++;
    };
    async function draw(action, sample) {
      const before = count;
      start = now();
      // Bracket the application's RAF callback; this excludes waiting for
      // the next vsync and any asynchronous Worker execution.
      let entered;
      if (sample) window.requestAnimationFrame(() => { entered = now(); });
      action();
      if (sample) window.requestAnimationFrame(() => { report[sample] = now() - entered; });
      await until(() => count > before, "photo not painted");
      return elapsed;
    }
    const view = name => document.querySelector('#relightView [data-view="' + name + '"]').click();
    await draw(() => file.dispatchEvent(new Event("change")));
    await delay(100);
    const from = longTasks.length;
    report.scene = await draw(() => {
      for (const key of ["fog", "cloud", "dispersion", "weather"]) el("relightScene-" + key).click();
    }, "sceneRAF");
    report.map = await draw(() => view("map"), "mapRAF");
    check(frame.length === 420 * 420 * 4 && frame[0] !== 87, "missing map");
    await draw(() => view("original"));
    check(frame[0] === 87 && frame[1] === 131 && frame[2] === 167, "original mismatch");
    await delay(100);
    report.sceneLong = longTasks.slice(from);
    view("photo");
    await new Promise(resolve => window.requestAnimationFrame(resolve));
    el("relightDialog").close();
    const closed = count;
    await delay(200);
    check(count === closed, "closed photo painted");
    delete ctx.putImageData;
  }
  async function exercise(m) {
    const report = { ready: now() };
    await delay(120);
    const startup = scripts();
    report.scripts = startup.map(e => new URL(e.name).pathname);
    report.bytes = startup.reduce((sum, e) => sum + e.decodedBodySize, 0);
    report.long = longTasks.slice();
    check(report.scripts.sort().join() === "/dist/app.bundle.js,/dist/core.bundle.js", report.scripts.join());
    check(!window.PixelRunnerRelightMeshes && !window.PixelRunnerEffectCatalog && (baseline || !m.oilPainting), "eager tools");
    const fx = m.thirdPartyEffects;
    const visible = id => el(id).classList.contains("is-open");
    if (faults) {
      await fx.openModal();
      check(!visible("effectPresetModal") && !el("localLoadStatus").hidden, "missing effect error");
      const first = fx.openModal();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      await first;
      check(!visible("effectPresetModal") && el("localLoadStatus").hidden, "stale effect open");
    }
    for (const i of [1, 2]) {
      const start = now();
      await fx.openModal();
      check(visible("effectPresetModal"), "effect open");
      report[`effect${i}`] = now() - start;
      fx.closeModal();
      await delay(220);
    }
    el("tabTools").click();
    await delay(200);
    // Real unlicensed browser: no capture or tool loading before authorization.
    el("btnOpenOilPainting").click();
    check(visible("licenseFeatureModal") && !m.toolOpeners, "missing authorization gate");
    el("licenseFeatureModalClose").click();
    await delay(220);
    const dialog = el("relightDialog");
    const open = () => el("btnOpenRelight").click();
    if (faults) {
      open();
      await until(() => !el("btnOpenRelight").hasAttribute("aria-busy"), "tool loading stuck");
      check(!dialog.open && !el("localLoadStatus").hidden, "missing tool failure");
      open();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      await until(() => m.toolOpeners, "missing lazy bundle");
      check(!dialog.open, "stale tool open");
      open();
      await until(() => !el("relightModelRetry").hidden, "missing mesh error");
      el("relightModelRetry").click();
      dialog.close();
      await delay(150);
      check(!dialog.open && !document.querySelector('#relightQuickPresets canvas[width="144"]'), "closed thumbnail painted");
    }
    for (const i of [1, 2]) {
      const start = now();
      const opened = new Promise(resolve => {
        const observer = new MutationObserver(() => { observer.disconnect(); resolve(); });
        observer.observe(dialog, { attributes: true, attributeFilter: ["open"] });
      });
      open();
      await opened;
      check(dialog.open, "rig open");
      report[`dialog${i}`] = now() - start;
      await until(() => document.querySelectorAll('#relightQuickPresets canvas[width="144"]').length === 4, "missing thumbnails");
      if (i === 1) report.thumbnails = now() - start;
      await delay(120);
      dialog.close();
      await delay(100);
    }
    if (!baseline) {
      // Check the actual lazy bundle and its binders in the full DOM. Retain the
      // real feature gates; no license or Photoshop data is supplied by this page.
      check(scripts().filter(e => e.name.endsWith("/tools.core.js")).length === (faults ? 2 : 1), "tool request count");
      for (const name of ["oilPainting", "spaceFx", "postFx"]) {
        const openTool = m.toolOpeners[name]();
        await openTool();
        check(visible("licenseFeatureModal"), `missing ${name} gate`);
        el("licenseFeatureModalClose").click();
      }
    }
    await delay(100);
    for (const name of ["relight-meshes", "effect-catalog"]) {
      check(scripts().filter(e => e.name.endsWith(`/${name}.js`)).length === (faults ? 2 : 1), `request count: ${name}`);
    }
    report.interactionLong = longTasks.slice(report.long.length);
    open();
    await until(() => dialog.open, "photo dialog");
    await exercisePhoto(report);
    return report;
  }
  document.addEventListener("DOMContentLoaded", () => {
    const m = window.PixelRunnerModules;
    m.runtime.postHostMessage = message => {
      if (message.type === "pixelrunner.webview.failed") send({ error: message.message });
      if (message.type === "pixelrunner.webview.ready") exercise(m).then(send, error => send({ error: String(error.stack) }));
    };
  }, { once: true });
}

async function run(root, baseline, faults) {
  const parent = realpathSync(tmpdir());
  const profile = mkdtempSync(join(parent, "pr-startup-"));
  const server = createServer();
  let browser, timer;
  try {
    const failed = new Set();
    const report = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error("Startup timeout")), 20000);
      server.on("request", (req, res) => {
        const url = req.url;
        res.setHeader("Cache-Control", "no-store");
        if (url === "/done" && req.method === "POST") {
          let data = "";
          req.on("data", chunk => { data += chunk; });
          req.on("end", () => { res.end(); resolve(data); });
          return;
        }
        if (url === "/probe.js") {
          res.setHeader("Content-Type", "application/javascript");
          return res.end(`(${probe.toString()})(${baseline}, ${faults});`);
        }
        if (!/^\/(app\.html|sound-player\.html|dist\/[\w.-]+\.(js|css)|icons\/(vx|zfb)\.png)$/.test(url)) {
          res.writeHead(404); return res.end();
        }
        if (faults && /\/(tools\.core|relight-meshes|effect-catalog)\.js$/.test(url) && !failed.has(url)) {
          failed.add(url); res.writeHead(404); return res.end();
        }
        try {
          const ext = url.split(".").pop();
          res.setHeader("Content-Type", { js: "application/javascript", html: "text/html", css: "text/css", png: "image/png" }[ext]);
          const data = readFileSync(join(url.startsWith("/icons/") ? process.cwd() : root, url));
          res.end(url === "/app.html" ? data.toString().replace('<script src="dist/core', '<script src="probe.js"></script><script src="dist/core') : data);
        } catch (error) { res.writeHead(404); res.end(); reject(error); }
      });
      server.listen(0, "127.0.0.1", () => {
        const chrome = process.env.CHROME_PATH || (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "google-chrome");
        browser = spawn(chrome, ["--headless=new", "--no-first-run", "--disable-background-networking", "--window-size=480,850",
          `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}/app.html`], { windowsHide: true, stdio: "ignore" });
        browser.on("error", reject);
      });
    });
    console.log(baseline ? "baseline" : faults ? "failure/retry" : "current", report);
    if (JSON.parse(report).error) throw Error("Startup browser regression");
  } finally {
    clearTimeout(timer);
    server.close(); server.closeAllConnections();
    if (browser?.pid && browser.exitCode === null) { const exit = once(browser, "exit"); browser.kill(); await exit; }
    // Chrome subprocesses may briefly keep the profile locked on Windows.
    if (dirname(realpathSync(profile)) === parent) {
      await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
    }
  }
}
for (let i = 0; i < Number(process.env.STARTUP_SAMPLES || 1); i++) {
  if (process.argv[2]) await run(process.argv[2], true, false);
  await run(process.cwd(), false, false);
}
await run(process.cwd(), false, true);
