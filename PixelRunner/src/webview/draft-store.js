// Adapted from GPL-3.0 upstream derivative (PixelRunner R2.7).
export function draftStore(databaseName = "pixelrunner-app-draft") {
  let open;
  function db() {
    if (!open) {
      open = new Promise((resolve, reject) => {
        const req = indexedDB.open(databaseName, 1);
        req.onupgradeneeded = () => req.result.createObjectStore("draft");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return open;
  }
  return {
    async get(key) {
      const d = await db();
      return new Promise((resolve, reject) => {
        const r = d.transaction("draft").objectStore("draft").get(key);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    },
    async put(key, value) {
      const d = await db();
      return new Promise((resolve, reject) => {
        const t = d.transaction("draft", "readwrite");
        t.objectStore("draft").put(value, key);
        t.oncomplete = resolve;
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      });
    }
  };
}
