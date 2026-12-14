// Adapted from GPL-3.0 upstream derivative (PixelRunner R2.7).
import { stageBlobForPlacement, cachePanelResult } from "./placement-transfer.js";

export async function saveLocalOriginal(runtime, item, openFolder = true) {
  const { taskId, outputIndex = 0, filePath = "", outputUrl = "", dataUrl = "" } = item;
  const payload = { taskId, outputIndex, filePath, url: outputUrl, dataUrl };
  let staged;
  try {
    if (dataUrl.length > 2 * 1024 * 1024) {
      const blob = await (await fetch(dataUrl)).blob();
      staged = await stageBlobForPlacement(runtime.callHost, blob, blob.type);
      Object.assign(payload, staged);
    }
    const saved = await cachePanelResult(
      runtime.callHost,
      payload,
      150000,
      openFolder ? window.fetch.bind(window) : null,
      "photoshop.recoverOriginal"
    );
    if (!saved?.filePath || !saved?.folderPath) throw Error("宿主没有返回本地原图。");
    if (openFolder) {
      let opened;
      try {
        opened = await runtime.callHost("shell.openPath", [saved.folderPath, "打开当前返图所在的文件夹"]);
      } catch (_) {}
      if (opened?.ok !== true) throw Error("原图已保存，请将路径复制到资源管理器：" + saved.filePath);
    }
    return saved;
  } finally {
    if (staged?.transferId) {
      await runtime.callHost("bridge.releaseTransfer", [{ transferId: staged.transferId }]).catch(() => {});
    }
  }
}
