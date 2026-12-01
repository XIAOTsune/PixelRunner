import * as i18n from "../shared/i18n.js";
import zhCommon from "../locales/zh-CN/common.json";
import zhWorkspace from "../locales/zh-CN/workspace.json";
import zhTools from "../locales/zh-CN/tools.json";
import zhSettings from "../locales/zh-CN/settings.json";
import zhErrors from "../locales/zh-CN/errors.json";
import zhHost from "../locales/zh-CN/host.json";

import enCommon from "../locales/en/common.json";
import enWorkspace from "../locales/en/workspace.json";
import enTools from "../locales/en/tools.json";
import enSettings from "../locales/en/settings.json";
import enErrors from "../locales/en/errors.json";
import enHost from "../locales/en/host.json";

(function initWebviewI18nModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});

  i18n.registerMessages("zh-CN", zhCommon, "common");
  i18n.registerMessages("zh-CN", zhWorkspace, "workspace");
  i18n.registerMessages("zh-CN", zhTools, "tools");
  i18n.registerMessages("zh-CN", zhSettings, "settings");
  i18n.registerMessages("zh-CN", zhErrors, "errors");
  i18n.registerMessages("zh-CN", zhHost, "host");

  i18n.registerMessages("en", enCommon, "common");
  i18n.registerMessages("en", enWorkspace, "workspace");
  i18n.registerMessages("en", enTools, "tools");
  i18n.registerMessages("en", enSettings, "settings");
  i18n.registerMessages("en", enErrors, "errors");
  i18n.registerMessages("en", enHost, "host");

  async function syncLocaleToHost(locale) {
    const runtime = modules.runtime;
    if (!runtime || typeof runtime.callHost !== "function" || !runtime.isPluginRuntime()) return;
    try {
      await runtime.callHost("i18n.setLocale", [i18n.normalizeLocale(locale)], { timeoutMs: 4000 });
    } catch (_) {
      // ignore if older host does not support i18n.setLocale
    }
  }

  function applyLocale(locale, options = {}) {
    const next = i18n.setLocale(locale, { force: true });
    i18n.translateDom(document);
    if (options.syncHost !== false) {
      void syncLocaleToHost(next);
    }
    if (typeof global.dispatchEvent === "function" && typeof CustomEvent === "function") {
      global.dispatchEvent(new CustomEvent("pixelrunner:locale-change", { detail: { locale: next } }));
    }
    return next;
  }

  modules.i18n = {
    ...i18n,
    applyLocale,
    syncLocaleToHost
  };
})(typeof window !== "undefined" ? window : globalThis);
