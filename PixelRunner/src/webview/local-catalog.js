// Classic scripts work in file: WebViews that disallow fetching a sibling JSON file.
// Use only fixed local paths. Share in-flight requests, but never cache a failed load.
export function createCatalogLoader(path, readCatalog) {
  let pending;
  return function load() {
    const ready = readCatalog();
    if (ready) return Promise.resolve(ready);
    if (pending) return pending;
    pending = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const finish = () => {
        clearTimeout(timer);
        script.onload = script.onerror = null;
        script.remove();
        const catalog = readCatalog();
        if (catalog) resolve(catalog);
        else reject(new Error(`Local catalog unavailable: ${path}`));
      };
      const timer = setTimeout(finish, 15000);
      script.src = path;
      script.onload = script.onerror = finish;
      try {
        document.head.appendChild(script);
      } catch (_) {
        finish();
      }
    }).finally(() => { pending = null; });
    return pending;
  };
}
