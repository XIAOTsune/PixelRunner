import { readAppStyles } from "./styles.mjs";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  listCustomSoundsWithStorage,
  openCustomSoundsFolderWithStorage,
  readCustomSoundWithStorage
} from "../src/host/files.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 1. Both built-in audio assets exist in PixelRunner/video/
await access(path.join(rootDir, "video", "提示音--叮.mp3"));
await access(path.join(rootDir, "video", "提示音.MP3"));

// 2. Host custom-sounds folder listing, reading, security validation, and opening
const mockAudioBytes = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x01, 0x02]);
const mockEntries = [
  { name: "叮咚.mp3", isFolder: false, nativePath: "C:\\Data\\custom-sounds\\叮咚.mp3", read: async () => mockAudioBytes },
  { name: "通知.WAV", isFolder: false, nativePath: "C:\\Data\\custom-sounds\\通知.WAV", read: async () => mockAudioBytes },
  { name: "readme.txt", isFolder: false, nativePath: "C:\\Data\\custom-sounds\\readme.txt", read: async () => mockAudioBytes },
  { name: ".hidden.mp3", isFolder: false, nativePath: "C:\\Data\\custom-sounds\\.hidden.mp3", read: async () => mockAudioBytes },
  { name: "subfolder", isFolder: true, nativePath: "C:\\Data\\custom-sounds\\subfolder" }
];
const mockCustomFolder = {
  nativePath: "C:\\Data\\custom-sounds",
  getEntries: async () => mockEntries,
  getEntry: async (name) => {
    const hit = mockEntries.find((e) => e.name === name);
    if (!hit) throw new Error("ENOENT");
    return hit;
  }
};
const mockStorage = {
  formats: { binary: "binary" },
  types: { folder: "folder" },
  localFileSystem: {
    getDataFolder: async () => ({
      getEntry: async (name) => (name === "custom-sounds" ? mockCustomFolder : null),
      createFolder: async () => mockCustomFolder
    })
  }
};

const listed = await listCustomSoundsWithStorage(mockStorage);
assert.equal(listed.ok, true);
assert.equal(listed.folderPath, "C:\\Data\\custom-sounds");
assert.equal(listed.items.length, 2, "filters only non-hidden supported audio files");
assert.deepEqual(listed.items.map((i) => i.id).sort(), ["custom:叮咚.mp3", "custom:通知.WAV"]);

const readRes = await readCustomSoundWithStorage({ name: "叮咚.mp3" }, mockStorage);
assert.equal(readRes.ok, true);
assert.equal(readRes.mimeType, "audio/mpeg");
assert.match(readRes.dataUrl, /^data:audio\/mpeg;base64,/);

await assert.rejects(
  () => readCustomSoundWithStorage({ name: "../secret.mp3" }, mockStorage),
  /无效的音效文件名/,
  "blocks path traversal in custom sound filename"
);
await assert.rejects(
  () => readCustomSoundWithStorage({ name: "readme.txt" }, mockStorage),
  /仅支持/,
  "blocks non-audio extension"
);

let openedPath = "";
const openRes = await openCustomSoundsFolderWithStorage(mockStorage, async ([p]) => {
  openedPath = p;
  return { ok: true };
});
assert.equal(openRes.ok, true);
assert.equal(openedPath, "C:\\Data\\custom-sounds");
assert.equal(openRes.items.length, 2);

// 3. Webview sound.js behavior: left-click opens popover, NO contextmenu/long-press, default ding sound
const listeners = new Map();
function makeMockElement(id) {
  const map = new Map();
  const classes = new Set();
  const el = {
    id,
    dataset: {},
    hidden: id === "soundVolumePopover",
    value: id === "soundVolumeSlider" ? "80" : "builtin:ding",
    textContent: "",
    innerHTML: "",
    title: "",
    style: {},
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c)
    },
    attributes: new Map(),
    setAttribute(k, v) { this.attributes.set(k, String(v)); },
    getAttribute(k) { return this.attributes.get(k) ?? null; },
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, []);
      map.get(type).push(fn);
    },
    emit(type, evt = { preventDefault() {}, stopPropagation() {} }) {
      for (const fn of (map.get(type) || [])) fn(evt);
    },
    hasListener(type) { return (map.get(type) || []).length > 0; },
    getBoundingClientRect: () => ({ left: 100, right: 134, top: 10, bottom: 44, width: 260, height: 220 }),
    contains: () => false
  };
  listeners.set(id, el);
  return el;
}

const domIds = [
  "btnSoundToggle",
  "soundVolumePopover",
  "soundVolumeSlider",
  "soundVolumeValue",
  "btnSoundMute",
  "btnSoundPreview",
  "soundEffectSelect",
  "btnSoundRefreshCustom",
  "btnSoundOpenFolder"
];
domIds.forEach(makeMockElement);

const postedMessages = [];
const playerFrame = makeMockElement("soundPlayerFrame");
playerFrame.contentWindow = { postMessage: (msg) => postedMessages.push(msg) };

const kv = new Map();
const hostCalls = [];
globalThis.window = {
  innerWidth: 400,
  innerHeight: 700,
  PixelRunnerModules: {},
  addEventListener: () => {},
  setTimeout: (fn) => { fn(); return 1; },
  clearTimeout: () => {}
};
globalThis.document = {
  addEventListener: () => {}
};

await import("../src/webview/state.js");
window.PixelRunnerModules.runtime = {
  isPluginRuntime: () => true,
  escapeHtml: (s) => String(s || ""),
  getById: (id) => listeners.get(id) || null,
  storageGetItem: async (k) => kv.get(k) ?? null,
  storageSetItem: async (k, v) => { kv.set(k, String(v)); },
  callHost: async (method, args) => {
    hostCalls.push({ method, args });
    if (method === "file.listCustomSounds") return listed;
    if (method === "file.readCustomSound") return readRes;
    if (method === "file.openCustomSoundsFolder") return { ok: true, path: "C:\\Data\\custom-sounds", items: listed.items };
    return null;
  }
};
window.PixelRunnerModules.ui = { logToWorkspace: () => {} };

await import("../src/webview/sound.js");
const sound = window.PixelRunnerModules.sound;
await sound.initialize();

const toggleBtn = listeners.get("btnSoundToggle");
const popover = listeners.get("soundVolumePopover");
const effectSelect = listeners.get("soundEffectSelect");

assert.equal(sound.getPresetId(), "builtin:ding", "defaults to new ding chime");
assert.equal(toggleBtn.hasListener("contextmenu"), false, "right-click contextmenu handler is completely removed");
assert.equal(toggleBtn.hasListener("pointerdown"), false, "long-press pointerdown handler is completely removed");
assert.equal(popover.hidden, true, "popover starts hidden");

// Clicking volume button opens popover (and clicking again closes it)
toggleBtn.emit("click");
assert.equal(popover.hidden, false, "clicking volume button opens popover");
assert.equal(toggleBtn.getAttribute("aria-expanded"), "true");
toggleBtn.emit("click");
assert.equal(popover.hidden, true, "clicking volume button again closes popover");

// Built-in options + custom options are rendered
assert.ok(effectSelect.innerHTML.includes("builtin:ding"), "dropdown includes new default ding sound");
assert.ok(effectSelect.innerHTML.includes("builtin:classic"), "dropdown preserves original classic sound");
assert.ok(effectSelect.innerHTML.includes("custom:叮咚.mp3"), "dropdown includes custom sounds from folder");

// Selecting a custom sound loads its dataUrl and previews it
await sound.selectSoundPreset("custom:叮咚.mp3");
assert.equal(sound.getPresetId(), "custom:叮咚.mp3");
assert.equal(kv.get(window.PixelRunnerModules.state.STORAGE_KEYS.SOUND_PRESET), "custom:叮咚.mp3");
const lastPlay = [...postedMessages].reverse().find((m) => m.type === "pixelrunner.sound.play");
assert.ok(lastPlay && lastPlay.src.startsWith("data:audio/mpeg;base64,"), "plays custom sound via dataUrl");

// Clicking custom sound folder button invokes host file.openCustomSoundsFolder
listeners.get("btnSoundOpenFolder").emit("click");
await new Promise((r) => setTimeout(r, 10));
assert.ok(hostCalls.some((c) => c.method === "file.openCustomSoundsFolder"), "opens custom sounds folder via host");

// Static checks: no remaining right-click wording in app.html, popover lives outside clipped header, manifest allows folder openPath, and startup render is not clobbered by translateDom
const [appHtml, appCss, soundPlayerHtml, manifestJson, mainJs] = await Promise.all([
  readFile(path.join(rootDir, "app.html"), "utf8"),
  readAppStyles(),
  readFile(path.join(rootDir, "sound-player.html"), "utf8"),
  readFile(path.join(rootDir, "manifest.json"), "utf8"),
  readFile(path.join(rootDir, "src", "webview", "main.js"), "utf8")
]);
const manifest = JSON.parse(manifestJson);
assert.ok(
  Array.isArray(manifest?.requiredPermissions?.launchProcess?.extensions) &&
  manifest.requiredPermissions.launchProcess.extensions.includes(""),
  "manifest.json includes empty extension '' so UXP shell.openPath can open folders"
);
assert.ok(!appHtml.includes("右键"), "app.html has no right-click sound hint left");
assert.ok(
  !/id="appPickerMeta"[^>]*data-i18n=/.test(appHtml),
  "appPickerMeta must not carry static data-i18n that clobbers the selected app on translateDom"
);
assert.ok(
  !/renderWorkspace\(\);\s*[\r\n]+\s*if\s*\([^)]*translateDom/.test(mainJs),
  "main.js must not invoke translateDom(document) after renderWorkspace() on startup"
);
assert.ok(
  appHtml.indexOf('id="soundVolumePopover"') > appHtml.indexOf("</main>"),
  "soundVolumePopover is mounted at top level outside overflow-hidden/backdrop-filter header strip"
);
assert.match(appCss, /\.sound-volume-popover\s*\{[^}]*z-index:\s*2000;/s, "soundVolumePopover floats above all panels");
assert.match(soundPlayerHtml, /提示音--叮\.mp3/, "sound-player.html defaults to 提示音--叮.mp3");
assert.match(soundPlayerHtml, /<script>[\s\S]*<\/script>/, "sound-player.html preserves inline script structure for desktop builds");

console.log("Sound popover, default ding chime, folder permissions, and startup render checks passed.");
