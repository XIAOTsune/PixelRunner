// Best effort only. A history ID is not a content fingerprint or a cache key.
export function oilHistoryId(doc) {
  try {
    const id = doc.activeHistoryState?.id;
    return Number.isFinite(id) ? id : null;
  } catch { return null; }
}

export function checkOilSource(source, targetId, doc, info) {
  if (!source) return;
  if (info.documentId !== targetId || source.width !== info.width || source.height !== info.height ||
      (source.historyId != null && source.historyId !== oilHistoryId(doc))) {
    throw new Error("油画源文档已变化，请重新取图。The source document changed. Capture again.");
  }
}
