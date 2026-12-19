import { MAX_GALLERY_ITEMS, MAX_THUMBNAIL_CHARS, MAX_GALLERY_URL_CHARS } from "../shared/gallery-limits.js";
import { readHttpResultUrl } from "../shared/result-url.js";
import { consumeUploadTransfer } from "./bridge-transfer.js";
import { base64ToArrayBuffer, deleteFileQuietly, detectImageFileType, ensureDeps, parseDataUrl, validateImageCompleteness } from "./photoshop/deps.js";

const INDEX = "index.v1.json";
const ASSET = /^g-[a-z0-9]+-[a-z0-9]+\.(png|jpg|webp|gif|bmp|tiff?)$/;
const MAX_AGE = 7 * 86400000;
const MAX_BYTES = 512 * 1024 * 1024;
const PREFIX = "gallery-cache:";

async function getFolder(storage) {
  const root = await storage.localFileSystem.getDataFolder();
  try { return await root.getEntry("gallery-cache"); }
  catch { return root.createFolder("gallery-cache"); }
}

// A virtual reference never grants access to a native path, including other
// files in the plugin data folder. Placement reads a copy, never deletes it.
export async function readGalleryImage(storage, path) {
  const name = path.slice(PREFIX.length);
  if (!path.startsWith(PREFIX) || !ASSET.test(name)) throw Error("无效的画廊图片引用");
  const file = await (await getFolder(storage)).getEntry(name);
  const buffer = await file.read({ format: storage.formats.binary });
  const type = detectImageFileType(buffer);
  if (!type || !validateImageCompleteness(buffer, type).valid) throw Error("画廊缓存图片不可用");
  return { buffer, mimeType: type.mimeType };
}

function thumbnail(src) {
  return typeof src === "string" && src.length <= MAX_THUMBNAIL_CHARS && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(src) ? src : "";
}

function remote(src) {
  return typeof src === "string" && src.length <= MAX_GALLERY_URL_CHARS ? readHttpResultUrl(src) : "";
}

// Never serialize an entire task, Photoshop bindings, masks or request settings.
function metadata(item) {
  const text = key => typeof item[key] === "string" ? item[key].slice(0, 256) : "";
  return {
    id: text("id"), taskId: text("taskId"), outputIndex: Number(item.outputIndex) || 0,
    batchGroupId: text("batchGroupId"), batchIndex: Number(item.batchIndex) || 0, batchTotal: Number(item.batchTotal) || 1,
    engine: text("engine"), appName: text("appName"), label: text("label"), promptSummary: text("promptSummary"),
    createdAt: Number(item.createdAt) || Date.now(), returned: !!item.returned,
    mimeType: text("mimeType"), thumbnailSrc: thumbnail(item.thumbnailSrc), outputUrl: remote(item.outputUrl),
    originalPreviewSrc: remote(item.originalPreviewSrc)
  };
}

async function sourceBuffer(storage, source) {
  if (source.transferId) return consumeUploadTransfer(source.transferId).buffer;
  if (source.filePath) {
    const name = source.filePath.split(/[\\/]/).pop();
    if (!/^pixelrunner-(gemini|result)-[a-z0-9_-]+\.(png|jpe?g|webp)$/i.test(name)) throw Error("无效的临时结果文件");
    const temp = await storage.localFileSystem.getTemporaryFolder();
    const file = await temp.getEntry(name);
    const normalize = path => String(path).replace(/\\/g, "/").toLowerCase();
    if (normalize(file.nativePath) !== normalize(source.filePath)) throw Error("临时结果路径不匹配");
    return file.read({ format: storage.formats.binary });
  }
  const parsed = parseDataUrl(source.dataUrl);
  return parsed?.base64 ? base64ToArrayBuffer(parsed.base64) : null;
}

function filesOf(rows) {
  return new Set(rows.flatMap(row => [row.image?.name, row.before?.name]).filter(Boolean));
}

export function createGalleryCache({ getStorage = async () => (await ensureDeps()).storage, now = Date.now, maxBytes = MAX_BYTES } = {}) {
  let queue = Promise.resolve();
  let rows;
  async function update(request) {
    const storage = await getStorage();
    const folder = await getFolder(storage);
    const restore = request.restore === true;
    const garbage = new Set();
    const cleanup = new Set();
    let committed = false;
    let next = rows;
    if (restore || !next) {
      const entries = await folder.getEntries();
      for (const entry of entries) if (ASSET.test(entry.name)) garbage.add(entry.name);
      const index = entries.find(file => file.name === INDEX);
      const raw = index ? await index.read({ format: storage.formats.utf8 }) : "[]";
      let saved;
      try { saved = JSON.parse(raw); } catch { saved = []; }
      next = [];
      const validAsset = async asset => {
        if (!asset || !garbage.has(asset.name) || !(asset.size > 0)) return null;
        try {
          const file = await folder.getEntry(asset.name);
          if ((await file.getMetadata()).size === asset.size) return { name: asset.name, size: asset.size };
        } catch { /* Removed outside the plugin. */ }
        return null;
      };
      for (const record of Array.isArray(saved) ? saved : []) {
        if (!record?.id || !record.usedAt) continue;
        const row = metadata(record);
        row.image = await validAsset(record.image);
        if (!row.image && !row.outputUrl) continue;
        row.before = await validAsset(record.before);
        row.usedAt = Math.min(Number(record.usedAt), now());
        next.push(row);
      }
    } else {
      for (const name of filesOf(next)) garbage.add(name);
    }
    const remove = new Set(request.remove || []);
    next = request.clear ? [] : next.filter(row => !remove.has(row.id)).map(row => ({ ...row }));
    for (const patch of request.patches || []) {
      const row = next.find(r => r.id === patch.id);
      if (!row) continue;
      if (patch.touch) row.usedAt = now();
      if (typeof patch.returned === "boolean") row.returned = patch.returned;
      if (patch.thumbnailSrc) row.thumbnailSrc = thumbnail(patch.thumbnailSrc) || row.thumbnailSrc;
    }

    async function writeAsset(source, budget) {
      if (!source) return null;
      const buffer = await sourceBuffer(storage, source);
      const type = detectImageFileType(buffer);
      if (!type || buffer.byteLength > budget || !validateImageCompleteness(buffer, type).valid) return null;
      const name = `g-${now().toString(36)}-${Math.random().toString(36).slice(2)}.${type.extension}`;
      if (!ASSET.test(name)) return null;
      const file = await folder.createFile(name, { overwrite: false });
      cleanup.add(name);
      await file.write(buffer, { format: storage.formats.binary });
      if ((await file.getMetadata()).size !== buffer.byteLength) throw Error("画廊图片写入不完整");
      return { name, size: buffer.byteLength };
    }

    try {
      if (request.save?.id) {
        const row = metadata(request.save);
        row.image = await writeAsset(request.image, maxBytes).catch(() => null);
        if (row.image) row.outputUrl = "";
        if (row.image || row.outputUrl) {
          row.before = await writeAsset(request.before, maxBytes - (row.image?.size || 0)).catch(() => null);
          row.usedAt = now();
          next = [row, ...next.filter(entry => entry.id !== row.id)];
        }
      }
      // Budget by recency, but preserve the insertion order for the filmstrip.
      let bytes = 0;
      const keep = new Set();
      for (const row of [...next].sort((a, b) => b.usedAt - a.usedAt)) {
        if (!(now() - row.usedAt < MAX_AGE) || keep.size === MAX_GALLERY_ITEMS) continue;
        const size = (row.image?.size || 0) + (row.before?.size || 0);
        if (bytes + size > maxBytes) continue;
        bytes += size;
        keep.add(row);
      }
      next = next.filter(row => keep.has(row));
      const pending = await folder.createFile("pending.json", { overwrite: true });
      await pending.write(JSON.stringify(next), { format: storage.formats.utf8 });
      if (typeof folder.renameEntry === "function") await folder.renameEntry(pending, INDEX, { overwrite: true });
      else await pending.moveTo(folder, { newName: INDEX, overwrite: true });
      rows = next;
      committed = true;
    } finally {
      // Failed commits must leave the old index and all of its originals intact.
      if (committed) {
        const retained = filesOf(rows);
        for (const name of garbage) if (!retained.has(name)) cleanup.add(name);
        for (const name of retained) cleanup.delete(name);
      }
      for (const name of cleanup) await folder.getEntry(name).then(deleteFileQuietly).catch(() => {});
    }
    if (!restore) return { ids: rows.map(row => row.id) };
    return { items: rows.map(({ image, before, ...row }) => ({
      ...row, filePath: image ? PREFIX + image.name : "", beforePath: before ? PREFIX + before.name : ""
    })) };
  }
  return request => {
    const run = queue.then(() => update(request));
    queue = run.catch(() => {});
    return run;
  };
}

export const updateGalleryCache = createGalleryCache();
