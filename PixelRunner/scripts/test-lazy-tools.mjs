import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { setImmediate } from "node:timers/promises";
import { build } from "esbuild";
import { renderWorkers } from "./render-workers.mjs";
import { bindLazyTools } from "../src/webview/lazy-tools.js";

const scripts = [], actions = [], errors = [];
class Button extends EventTarget {
  setAttribute(name, value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
  click() { this.dispatchEvent(new Event("click")); }
}
const notice = {}, oil = new Button(), post = new Button(), rig = [new Button(), new Button()];
const elements = { localLoadStatus: notice, btnOpenOilPainting: oil, btnOpenPostFxPanel: post };
globalThis.window = new EventTarget();
globalThis.document = Object.assign(new EventTarget(), {
  querySelectorAll: () => rig,
  createElement: () => ({ remove() { this.removed = true; } }),
  head: { appendChild: script => scripts.push(script) }
});
const modules = {
  runtime: { getById: id => elements[id] }, i18n: { getLocale: () => "en" },
  ui: { logToWorkspace: message => errors.push(message) }
};
bindLazyTools(modules);
oil.click();
assert.equal(oil["aria-busy"], "true");
assert.equal(scripts[0].src, "dist/tools.core.js");
scripts[0].onerror();
await setImmediate();
assert.ok(scripts[0].removed);
assert.match(errors[0], /retry/);
assert.ok(!oil["aria-busy"] && !notice.hidden);
oil.click();
document.hidden = true;
document.dispatchEvent(new Event("visibilitychange"));
assert.ok(notice.hidden);
document.hidden = false;
post.click();
window.dispatchEvent(new Event("click"));
assert.ok(notice.hidden);
oil.click();
rig[0].click();
assert.ok(!oil["aria-busy"] && !notice.hidden);
assert.equal(scripts.length, 2);
modules.toolOpeners = { relight() { actions.push("bind"); return () => actions.push("open"); } };
scripts[1].onload();
await setImmediate();
assert.deepEqual(actions, ["bind", "open"]);
assert.equal(errors.length, 1);
assert.ok(notice.hidden);
assert.equal(getEventListeners(window, "click").length, 0);
assert.equal(getEventListeners(document, "keydown").length, 0);
rig[1].click();
rig[0].click();
assert.deepEqual(actions, ["bind", "open", "open", "open"]);
assert.equal(scripts.length, 2);

// Check the actual output contributions, not just top-level import statements.
const { metafile } = await build({
  entryPoints: ["webview", "webview-core", "webview-tools"].map(name => `src/${name}-entry.js`),
  bundle: true, write: false, outdir: "dist", metafile: true, format: "iife", target: "chrome114",
  charset: "utf8", plugins: [renderWorkers()]
});
for (const { inputs, entryPoint } of Object.values(metafile.outputs)) {
  const lazy = entryPoint.endsWith("webview-tools-entry.js");
  for (const name of ["space-fx", "space-warp.worker", "oil-painting", "oil.worker", "post-fx", "relight", "relight.worker", "relight-photo.worker"]) {
    assert.equal(!!inputs[`src/webview/${name}.js`]?.bytesInOutput, lazy, `${entryPoint}: ${name}`);
  }
  for (const file of ["relight-meshes.json", "third-party-effect-catalog.js"]) {
    assert.ok(!inputs[`src/webview/${file}`], `${entryPoint} must not include ${file}`);
  }
}
console.log("Lazy tools: retry, intent cancellation, shared registration, one-time binding and bundle boundaries passed");
