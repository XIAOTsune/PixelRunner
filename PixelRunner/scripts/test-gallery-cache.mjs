import assert from "node:assert/strict";
import { createGalleryCache, readGalleryImage } from "../src/host/gallery-cache.js";
import { createGallery } from "../src/webview/workspace/gallery.js";
import { createGallerySession } from "../src/webview/gallery-session.js";
import { createUploadTransfer, appendUploadTransferChunk, releaseBridgeTransfer } from "../src/host/bridge-transfer.js";
import { placeImageFromUrl } from "../src/host/photoshop/service.js";

// New cache instances share only these UXP-like disk entries, not JS state.
function folder(path) {
  const entries = new Map();
  return {
    entries,
    async getEntries() { return [...entries.values()]; },
    async getEntry(name) {
      if (!entries.has(name)) throw Error(`missing ${name}`);
      return entries.get(name);
    },
    async createFolder(name) {
      const child = folder(`${path}/${name}`);
      entries.set(name, child);
      return child;
    },
    async createFile(name, { overwrite }) {
      if (!overwrite) assert(!entries.has(name));
      let data;
      const file = {
        name, nativePath: `${path}/${name}`,
        async write(value) { data = value; }, async read() { return data; },
        async getMetadata() { return { size: data.byteLength ?? data.length }; },
        async delete() { entries.delete(file.name); }
      };
      entries.set(name, file);
      return file;
    },
    async renameEntry(file, name) {
      if (this.fail) throw Error("commit failed");
      entries.delete(file.name);
      file.name = name;
      entries.set(name, file);
    }
  };
}
const root = folder("data"), temp = folder("temp");
const storage = { formats: { binary: "binary", utf8: "utf8" }, localFileSystem: {
  getDataFolder: async () => root, getTemporaryFolder: async () => temp
} };
let clock = Date.now();
const start = maxBytes => createGalleryCache({ getStorage: async () => storage, now: () => clock++, maxBytes });
const jpeg = Uint8Array.of(255, 216, 255, 224, 1, 2, 3, 4, 255, 217).buffer;
const url = buffer => `data:image/jpeg;base64,${Buffer.from(buffer).toString("base64")}`;
const save = id => ({ save: { id }, image: { dataUrl: url(jpeg) } });
const restore = async cache => (await cache({ restore: true })).items;
const ids = async cache => (await restore(cache)).map(item => item.id);
let cache = start();
assert.deepEqual(await restore(cache), []);
const disk = await root.getEntry("gallery-cache");
const assets = () => [...disk.entries.keys()].filter(name => name.startsWith("g-"));
const index = () => disk.entries.get("index.v1.json").read();
const source = await temp.createFile("pixelrunner-gemini-photo.jpg", {});
await source.write(jpeg);
await cache({ save: { id: "photo", taskId: "job", outputUrl: "https://example.org/expired?signature=secret", sourceDocument: { documentId: 33 }, apiKey: "secret", resultImage: { base64: "large" } },
  image: { filePath: source.nativePath }, before: { dataUrl: url(jpeg) } });
await source.delete();
assert.equal(assets().length, 2);
assert.doesNotMatch(await index(), /secret|large|documentId|base64|temp\//);
await cache({ patches: [{ id: "photo", returned: true, thumbnailSrc: "data:image/png;base64,AAAA" }] });
cache = start();
const [item] = await restore(cache);
assert.equal(item.returned, true);
assert.equal(item.thumbnailSrc, "data:image/png;base64,AAAA");
for (const path of [item.filePath, item.beforePath]) assert.deepEqual((await readGalleryImage(storage, path)).buffer, jpeg);
await assert.rejects(readGalleryImage(storage, "gallery-cache:../index.v1.json"));
await cache({ save: { id: "truncated" }, image: { dataUrl: url(jpeg.slice(0, -2)) } });
await cache({ save: { id: "outside" }, image: { filePath: "other/pixelrunner-gemini-photo.jpg" } });
assert.deepEqual(await ids(cache), ["photo"]);
// Exercise the same byte resolution and placement-file preparation as real Photoshop.
globalThis.require = name => name === "photoshop" ? { app: {} } : { storage };
const prepared = await placeImageFromUrl({ filePath: item.filePath, cacheOnly: true, cleanupLocalSource: true });
assert.deepEqual(await temp.entries.get(prepared.filePath.split("/").pop()).read(), jpeg);
assert.equal(assets().length, 2);
// The restored item must never inherit the previous session's document.
let currentDoc = null, placement;
const workspace = createGallery({
  modules: { runtime: { isPluginRuntime: () => true }, state: { state: {} }, ui: { logToWorkspace() {} } },
  getRunningTasks: () => [], captureSourceDocumentInfo: async () => currentDoc,
  autoPlaceResult: async result => { placement = result; return { placed: true }; }
});
const restored = { ...item, restored: true };
await assert.rejects(workspace.placeGalleryItem(restored), /Photoshop/);
assert.equal(placement, undefined);
currentDoc = { hasActiveDocument: true, documentId: 99 };
await workspace.placeGalleryItem(restored, { targetMode: "source" });
assert.equal(placement.sourceDocument, currentDoc);
assert.equal(placement.filePath, item.filePath);
disk.fail = true;
await assert.rejects(cache(save("failed")), /commit failed/);
disk.fail = false;
assert.equal(assets().length, 2);
assert.deepEqual(await ids(start()), ["photo"]);
await cache({ remove: ["photo"] });
assert.equal(assets().length, 0);
await cache(save("missing"));
await cache(save("incomplete"));
await disk.entries.get(assets()[0]).delete();
await disk.entries.get(assets()[0]).write(new ArrayBuffer(1));
await cache({ save: { id: "remote", outputUrl: "https://example.org/test.jpg" } });
await cache({ save: { id: "invalid", outputUrl: "file:///outside" } });
assert.deepEqual(await ids(start()), ["remote"]);
assert.equal(assets().length, 0);
await cache({ clear: true });
cache = start(2 * jpeg.byteLength);
await cache(save("one"));
await cache(save("two"));
await cache({ patches: [{ id: "one", touch: true }] });
await cache(save("three"));
assert.deepEqual(await ids(cache), ["three", "one"]);
assert.equal(assets().length, 2);
clock += 8 * 86400000;
assert.deepEqual(await ids(start()), []);
assert.equal(assets().length, 0);
cache = start();
await Promise.all(Array.from({ length: 33 }, (_, i) => cache(save(`row${i}`))));
assert.equal(assets().length, 30);
assert.equal((await ids(start())).at(-1), "row3");
await disk.entries.get("index.v1.json").write("[broken");
cache = start();
assert.deepEqual(await ids(cache), []);
assert.equal(assets().length, 0);

let items = [], chunks = 0;
let blockSave, blockRestore, clearAttempts = 0;
const runtime = { async callHost(method, [payload]) {
  switch (method) {
    case "bridge.createUploadTransfer": return createUploadTransfer(payload);
    case "bridge.appendUploadTransferChunk": chunks++; return appendUploadTransferChunk(payload);
    case "bridge.releaseTransfer": return releaseBridgeTransfer(payload);
    case "gallery.restore":
      if (blockRestore) await blockRestore;
      return cache({ restore: true });
    case "gallery.update":
      if (payload.clear && ++clearAttempts === 1) throw Error("temporary storage error");
      if (payload.save && blockSave) await blockSave;
      return cache(payload);
    default: throw Error(method);
  }
} };
const session = () => createGallerySession({ runtime, getItems: () => items.slice(), merge: rows => items.push(...rows), evict: id => items = items.filter(row => row.id !== id) });
const live = session();
await live.restore();
const large = new Uint8Array(1600000);
large.set(new Uint8Array(jpeg));
large.set([255, 217], large.length - 2);
items.push({ id: "chunked", dataUrl: url(large), originalPreviewSrc: url(jpeg), returned: false });
await live.sync();
assert(chunks > 1);
const [largeItem] = await restore(start());
assert.deepEqual((await readGalleryImage(storage, largeItem.filePath)).buffer, large.buffer);
assert((await index()).length < 1024);
const before = assets();
items[0].returned = true;
await live.sync();
assert.deepEqual(assets(), before);
assert.equal((await restore(start()))[0].returned, true);
let release;
blockSave = new Promise(resolve => { release = resolve; });
items.push({ id: "late", dataUrl: url(jpeg) });
const writing = live.sync();
await new Promise(resolve => setImmediate(resolve));
items = [];
live.clear();
release();
await writing;
assert.equal(clearAttempts, 2);
assert.deepEqual(await ids(start()), []);
assert.equal(assets().length, 0);
await cache(save("old"));
blockRestore = new Promise(resolve => { release = resolve; });
const reloaded = session();
const loading = reloaded.restore();
reloaded.clear();
items.push({ id: "new", dataUrl: url(jpeg) });
release();
await loading;
assert.deepEqual(await ids(start()), ["new"]);
console.log("Gallery restart, original/compare bytes, placement preparation, LRU, cleanup, rollback and late writes passed.");
