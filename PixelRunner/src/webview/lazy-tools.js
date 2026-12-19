import { createCatalogLoader } from "./local-catalog.js";
import { beginLocalOpen } from "./local-open.js";

export function bindLazyTools(modules) {
  const load = createCatalogLoader("dist/tools.core.js", () => modules.toolOpeners);
  function bind(name, buttons) {
    let open;
    async function activate(event) {
      const button = event.currentTarget;
      if (!open) {
        const en = modules.i18n.getLocale() === "en";
        const intent = beginLocalOpen(modules, en ? "Loading tool…" : "正在加载工具…", button);
        let tools;
        try {
          tools = modules.toolOpeners || await load();
          if (typeof tools[name] !== "function") throw Error("Missing tool: " + name);
        } catch (_) {
          intent.fail(en ? "Could not load tool. Please retry." : "工具加载失败，请重试。");
          return;
        }
        if (!intent.cancel()) return;
        open = tools[name]();
      }
      // Each original opener still checks its feature before capture.
      await open();
    }
    for (const button of buttons) button?.addEventListener("click", activate);
  }
  bind("spaceFx", [modules.runtime.getById("btnOpenSpaceFxPanel")]);
  bind("oilPainting", [modules.runtime.getById("btnOpenOilPainting")]);
  bind("postFx", [modules.runtime.getById("btnOpenPostFxPanel")]);
  bind("relight", document.querySelectorAll("[data-open-relight]"));
}
