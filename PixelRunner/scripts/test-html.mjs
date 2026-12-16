import assert from "node:assert/strict";
import test from "node:test";
import { escapeHtml, html, renderOption, trustedHtml } from "../src/shared/html.js";

const raw = `A&B <sample> "'`;
const escaped = "A&amp;B &lt;sample&gt; &quot;&#39;";
const list = {};
globalThis.document = {
  getElementById: id => id === "appDiscoverList" ? list : null,
  querySelectorAll: () => []
};
globalThis.window = {};
await import("../src/webview/runtime.js");
await import("../src/webview/state.js");
await import("../src/webview/workspace.js");
await import("../src/webview/app-discovery.js");
await import("../src/webview/comfyui.js");
const { runtime, appDiscovery, workspace, comfyui, state: { state } } = window.PixelRunnerModules;

test("templates escape plain values and only preserve explicitly wrapped markup", () => {
  assert.equal(runtime.escapeHtml, escapeHtml);
  assert.equal(html`${null}${undefined}${0}/${false}`, "0/false");
  const fragment = html`<strong title="${raw}">${raw}</strong>`;
  assert.equal(fragment, `<strong title="${escaped}">${escaped}</strong>`);
  assert.equal(html`${trustedHtml(fragment)}`, fragment);
  assert.equal(html`${fragment}`, escapeHtml(fragment));
  assert.equal(html`${{ html: fragment, toString: () => raw }}`, escaped);
});

test("model options preserve selection and escape both values and labels", () => {
  assert.equal(renderOption(raw, raw, true), `<option value="${escaped}" selected>${escaped}</option>`);
  assert.doesNotMatch(renderOption(raw, "Midjourney", false), /selected/);
});

test("discovery cards render pins, tags, descriptions and buttons with escaped metadata", () => {
  appDiscovery.state.items = [{
    appId: raw, name: raw, previewImage: `https://example.org/${raw}`, pinned: true,
    tags: [raw], description: "&lt;example&gt; &amp; text"
  }];
  appDiscovery.render();
  const card = list.innerHTML;
  assert.ok(card.includes(`<img src="https://example.org/${escaped}"`));
  assert.ok(card.includes(`title="${escaped}">${escaped}</strong>`));
  assert.ok(card.includes(`<span class="discover-tag">${escaped}</span>`));
  assert.ok(card.includes(`data-discover-action="add" data-app-id="${escaped}"`));
  assert.match(card, /<span class="discover-pin-badge">/);
  assert.match(card, /title="&lt;example&gt; &amp; text"/);
  assert.doesNotMatch(card, /<sample>|&amp;lt;/);
});

test("task details escape platform text and retain response limits and provider filtering", () => {
  const task = { errorCode: raw, platformErrorMessage: raw, platformErrorRaw: raw + "x".repeat(4000) + "truncated" };
  const details = workspace.getTaskPlatformErrorDetails({ provider: "gemini", ...task });
  assert.ok(details.includes(` · ${escaped}</summary><div>平台消息：${escaped}</div><pre>${escaped}`));
  assert.doesNotMatch(details, /<sample>|truncated/);
  const comfy = workspace.getTaskPlatformErrorDetails({ provider: "comfyui", ...task });
  assert.ok(comfy.includes(`<div>${escaped}</div>`));
  const hub = workspace.getTaskPlatformErrorDetails({ provider: "runninghub", ...task, errorCode: 500 });
  assert.doesNotMatch(hub, /sample|truncated|<pre>/);
  const card = workspace.renderRunningTaskList([{ taskId: "t1", provider: "gemini", status: "running", detail: raw, ...task }]);
  assert.ok(card.includes(`${escaped}<details class="running-task-platform-error">`));
});

test("ComfyUI node titles, widget labels and tooltips stay text inside real controls", () => {
  Object.assign(state.comfyui, {
    currentWorkflow: {}, currentWorkflowMeta: { tip: raw }, showAllNodes: true,
    currentNodes: [{ nodeId: "7", title: raw, type: `type ${raw}`, isPsctMain: true,
      widgets: [{ name: `key ${raw}`, label: raw, config: { tooltip: raw }, widgetType: "STRING", value: raw }]
    }]
  });
  const panel = comfyui.renderPanel();
  assert.ok(panel.includes(`<span class="comfy-node-title">${escaped}</span>`));
  assert.ok(panel.includes(`title="key ${escaped}: ${escaped}"`));
  assert.ok(panel.includes(`<span>${escaped}</span>`));
  assert.ok(panel.includes(`data-comfy-param="7.key ${escaped}"`));
  assert.ok(panel.includes(`💡 ${escaped}</div>`));
  assert.doesNotMatch(panel, /<sample>|&amp;lt;/);
});
