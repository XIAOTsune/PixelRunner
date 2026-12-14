// Adapted from GPL-3.0 upstream derivative (PixelRunner R2.7).
// All paths are derived inside this plugin's data directory. One folder per
// output makes the exact file visible even if Explorer cannot select a file.
async function subfolder(parent, name) {
  try {
    return await parent.getEntry(name);
  } catch (_) {
    try {
      return await parent.createFolder(name);
    } catch (_) {
      return parent.getEntry(name);
    }
  }
}

export async function recoveryFolder(storage, taskId, index) {
  const id = String(taskId || "");
  if (!id || !Number.isSafeInteger(index) || index < 0 || index > 9999) {
    throw Error("返图缺少任务编号或图片序号。");
  }
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  const label = id.replace(/[^a-z0-9_-]/gi, "-").slice(-48);
  const root = await subfolder(await storage.localFileSystem.getDataFolder(), "回贴原图");
  const task = await subfolder(root, "任务-" + label + "-" + (hash >>> 0).toString(16));
  return subfolder(task, "第" + String(index + 1).padStart(3, "0") + "张");
}

export async function archivedOriginal(folder) {
  const files = await folder.getEntries();
  return files.find((f) => f.isFile !== false && /^原图\.(png|jpg|webp|gif|bmp|tiff?)$/i.test(f.name)) || null;
}

export async function storeOriginal(folder, buffer, type, formats) {
  if (!["png", "jpg", "webp", "gif", "bmp", "tif", "tiff"].includes(type) || !buffer?.byteLength) {
    throw Error("返图没有可用的原始图像数据。");
  }
  const filename = "原图." + type;
  const pending = await folder.createFile("正在保存-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2), { overwrite: false });
  try {
    await pending.write(buffer, { format: formats.binary });
    const size = (await pending.getMetadata()).size;
    if (Number(size) !== buffer.byteLength) throw Error("原图写入不完整。");
    if (typeof folder.renameEntry === "function") await folder.renameEntry(pending, filename, { overwrite: false });
    else await pending.moveTo(folder, { newName: filename, overwrite: false });
    return await folder.getEntry(filename);
  } catch (error) {
    try { await pending.delete(); } catch (_) {}
    const existing = await archivedOriginal(folder);
    if (existing) return existing;
    throw error;
  }
}
