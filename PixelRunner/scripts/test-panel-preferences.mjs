import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { createPanelPreferences } from "../src/webview/panel-preferences.js";

// Exercise the real WebView storage bridge, with a separate store for the old WebView origin.
const browser = new Map();
const host = new Map();
const calls = [];
const warnings = [];
let receive;
let holdWrite;
globalThis.localStorage = { getItem: key => browser.get(key) ?? null };
globalThis.document = { getElementById: () => null, querySelectorAll: () => [] };
globalThis.window = {
  addEventListener(name, fn) { if (name === "message") receive = fn; },
  uxpHost: {
    postMessage({ method, id, args: [key, value] }) {
      calls.push([method, key]);
      const respond = result => receive({ data: { id, result } });
      if (method === "storage.getItems") respond(key.map(k => host.get(k) ?? null));
      else if (method === "storage.getItem") respond(host.get(key) ?? null);
      else if (method === "storage.setItem") {
        if (holdWrite) return holdWrite(() => receive({ data: { id, error: { message: "disk full" } } }));
        host.set(key, value);
        respond(true);
      } else throw new Error(`Unexpected bridge method: ${method}`);
    }
  }
};
await import("../src/webview/runtime.js");
await import("../src/webview/state.js");
await import("../src/webview/app-discovery.js");
const modules = window.PixelRunnerModules;
modules.ui = { logToWorkspace: (...args) => warnings.push(args) };
const { runtime, state: { STORAGE_KEYS: k, state } } = modules;
const read = key => JSON.parse(host.get(key));
async function start() {
  calls.length = 0;
  const prefs = modules.panelPreferences = createPanelPreferences(modules);
  await prefs.hydrate(await runtime.storageGetItems(prefs.keys));
  await settle();
  return prefs;
}

test("migrate preferences and discovery caches once; defer backup until the workspace is ready", async () => {
  browser.set(k.PANEL_PREFERENCES, JSON.stringify({
    stars: ["btnTool", "btnTool", null], compact: true, recent: ["a", "b", "c", "d", "e", "f", "g"], search: "not saved"
  }));
  browser.set(k.GUIDE_PROGRESS, '{"split":5}');
  const cachedAt = Date.now();
  browser.set(k.DISCOVERY_LIST_CACHE, JSON.stringify({ "cn:zh-CN": { items: [{ appId: "42" }], cachedAt } }));
  browser.set(k.DISCOVERY_IO_CACHE, JSON.stringify({ "cn:zh-CN:42": { hasSchema: true, imageCount: 3, cachedAt } }));
  const prefs = await start();
  assert.deepEqual(read(k.PANEL_PREFERENCES), { stars: ["btnTool"], compact: true, recent: ["a", "b", "c", "d", "e", "f"] });
  assert.deepEqual(read(k.GUIDE_PROGRESS), { split: 5 });
  assert.ok(!host.has(k.WORKSPACE_BACKUP));
  state.apps = [{ id: "restored" }];
  prefs.workspaceReady();
  await settle();
  const backup = read(k.WORKSPACE_BACKUP);
  assert.deepEqual(backup.apps, state.apps);
  assert.deepEqual(backup.panelPreferences, { stars: ["btnTool"], compact: true });
  assert.ok(!JSON.stringify(backup).includes("cachedAt"));
  assert.equal(warnings.length, 0);

  browser.set(k.PANEL_PREFERENCES, '{"stars":["obsolete"]}');
  host.set(k.GUIDE_PROGRESS, "{}");
  const next = await start();
  next.workspaceReady();
  await modules.appDiscovery.loadList();
  assert.equal(modules.appDiscovery.state.fromCache, true);
  assert.equal(modules.appDiscovery.state.items[0].imageCount, 3);
  assert.deepEqual(next.get(k.GUIDE_PROGRESS), {});
  assert.deepEqual(state.panelPreferences.stars, ["btnTool"]);
  assert.deepEqual(calls, [["storage.getItems", next.keys]], "No per-item bridge reads or repeat migrations");
});

test("restore only missing panel data from backup, including explicit false and empty favorites", async () => {
  host.clear();
  browser.set(k.PANEL_PREFERENCES, '{"stars":["obsolete"],"compact":true}');
  await runtime.saveWorkspaceBackup({ panelPreferences: { stars: [], compact: false, recent: ["private"] } });
  const prefs = await start();
  assert.deepEqual(read(k.PANEL_PREFERENCES), { stars: [], compact: false, recent: [] });
  prefs.workspaceReady();
  state.panelPreferences.stars.push("btnNew");
  prefs.save(k.PANEL_PREFERENCES, state.panelPreferences, { backup: true });
  await settle();
  assert.deepEqual(read(k.WORKSPACE_BACKUP).panelPreferences, { stars: ["btnNew"], compact: false });
  host.delete(k.PANEL_PREFERENCES);
  await start();
  assert.deepEqual(state.panelPreferences.stars, ["btnNew"]);
});

test("a slow failed write cannot drop the latest edit; cache and guide changes do not rewrite the workspace", async () => {
  const prefs = await start();
  prefs.workspaceReady();
  let reject;
  holdWrite = callback => { reject = callback; };
  prefs.save(k.GUIDE_PROGRESS, { observe: 1 });
  prefs.save(k.GUIDE_PROGRESS, { observe: 2 });
  prefs.save(k.GUIDE_PROGRESS, { observe: 3 });
  holdWrite = null;
  reject();
  await settle();
  assert.deepEqual(read(k.GUIDE_PROGRESS), { observe: 3 });
  assert.equal(warnings.length, 1);
  assert.deepEqual(calls.filter(([method]) => method === "storage.setItem").map(([, key]) => key), [k.GUIDE_PROGRESS, k.GUIDE_PROGRESS]);
});

test("old backups, corrupt caches and unavailable WebView storage still allow startup", async () => {
  host.clear();
  await runtime.saveWorkspaceBackup({ apps: [{ id: "old" }] });
  host.set(k.DISCOVERY_IO_CACHE, "broken");
  globalThis.localStorage.getItem = () => { throw new Error("unavailable"); };
  const prefs = await start();
  assert.deepEqual(state.panelPreferences, { stars: [], compact: false, recent: [] });
  assert.deepEqual(prefs.get(k.DISCOVERY_IO_CACHE), {});
  assert.deepEqual(read(k.WORKSPACE_BACKUP).apps, [{ id: "old" }]);
});
