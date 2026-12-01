const SUPPORTED_LOCALES = Object.freeze(["zh-CN", "en"]);
const DEFAULT_LOCALE = "zh-CN";
const SHARED_STATE_KEY = "__PIXELRUNNER_I18N_STATE__";

function getSharedState() {
  const root = typeof globalThis !== "undefined" ? globalThis : {};
  if (!root[SHARED_STATE_KEY]) {
    root[SHARED_STATE_KEY] = {
      locale: DEFAULT_LOCALE,
      messages: {
        "zh-CN": Object.create(null),
        en: Object.create(null)
      },
      listeners: new Set()
    };
  }
  return root[SHARED_STATE_KEY];
}

export { SUPPORTED_LOCALES, DEFAULT_LOCALE };

export function normalizeLocale(value) {
  const raw = String(value == null ? "" : value).trim().toLowerCase();
  if (!raw || raw === "auto") return DEFAULT_LOCALE;
  if (raw === "en" || raw.startsWith("en-") || raw.startsWith("en_") || raw === "english") {
    return "en";
  }
  if (raw === "zh" || raw.startsWith("zh-") || raw.startsWith("zh_") || raw === "chinese") {
    return "zh-CN";
  }
  return DEFAULT_LOCALE;
}

export function normalizeLocalePreference(value) {
  const raw = String(value == null ? "" : value).trim().toLowerCase();
  if (!raw || raw === "auto") return "auto";
  return normalizeLocale(raw);
}

export function detectSystemLocale() {
  try {
    const navLang =
      typeof navigator !== "undefined"
        ? navigator.language || (Array.isArray(navigator.languages) ? navigator.languages[0] : "")
        : "";
    if (navLang) return normalizeLocale(navLang);
  } catch (_) {
    // ignore
  }
  return DEFAULT_LOCALE;
}

export function resolveLocale(preference) {
  const normalizedPref = normalizeLocalePreference(preference);
  if (normalizedPref === "auto") {
    return detectSystemLocale();
  }
  return normalizedPref;
}

export function getLocale() {
  return getSharedState().locale;
}

export function isEnglish(locale = getLocale()) {
  return normalizeLocale(locale) === "en";
}

export function registerMessages(locale, dict, prefix = "") {
  const targetLocale = normalizeLocale(locale);
  const store = getSharedState().messages[targetLocale];
  if (!dict || typeof dict !== "object") return;
  const assignNested = (obj, baseKey) => {
    for (const [key, value] of Object.entries(obj)) {
      const fullKey = baseKey ? `${baseKey}.${key}` : key;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        assignNested(value, fullKey);
      } else if (typeof value === "string") {
        store[fullKey] = value;
      }
    }
  };
  assignNested(dict, prefix);
}

export function formatTemplate(template, params) {
  const text = String(template == null ? "" : template);
  if (!params || typeof params !== "object") return text;
  return text.replace(/\{([a-zA-Z0-9_.-]+)\}/g, (match, token) => {
    if (Object.prototype.hasOwnProperty.call(params, token) && params[token] !== undefined && params[token] !== null) {
      return String(params[token]);
    }
    return match;
  });
}

export function t(key, params = undefined, fallback = "") {
  const state = getSharedState();
  const locale = state.locale;
  const lookupKey = String(key || "").trim();
  if (!lookupKey) return fallback ? formatTemplate(fallback, params) : "";
  const activeDict = state.messages[locale] || Object.create(null);
  const defaultDict = state.messages[DEFAULT_LOCALE] || Object.create(null);
  let template = activeDict[lookupKey];
  if (template === undefined) template = defaultDict[lookupKey];
  if (template === undefined) template = fallback || lookupKey;
  return formatTemplate(template, params);
}

export function pickLocaleText(zhText, enText, params = undefined) {
  const template = isEnglish() ? (enText || zhText) : zhText;
  return formatTemplate(template, params);
}

export function setLocale(locale, options = {}) {
  const next = normalizeLocale(locale);
  const state = getSharedState();
  const changed = state.locale !== next;
  state.locale = next;
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = next;
    document.documentElement.dataset.locale = next;
  }
  if (changed || options.force) {
    for (const listener of state.listeners) {
      try {
        listener(next);
      } catch (_) {
        // ignore listener errors
      }
    }
  }
  return next;
}

export function onLocaleChange(listener) {
  if (typeof listener !== "function") return () => {};
  const state = getSharedState();
  state.listeners.add(listener);
  return () => {
    state.listeners.delete(listener);
  };
}

export function translateDom(root) {
  const scope = root || (typeof document !== "undefined" ? document : null);
  if (!scope || typeof scope.querySelectorAll !== "function") return;
  const locale = getLocale();
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = locale;
    document.documentElement.dataset.locale = locale;
    const brandTitle = t("common.brandName", undefined, isEnglish(locale) ? "PixelRunner" : "像素起子");
    if (document.title !== brandTitle) {
      document.title = brandTitle;
    }
  }

  scope.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (!key) return;
    el.textContent = t(key, undefined, el.textContent);
  });
  scope.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    if (!key) return;
    el.setAttribute("placeholder", t(key, undefined, el.getAttribute("placeholder") || ""));
  });
  scope.querySelectorAll("[data-i18n-title]").forEach((el) => {
    const key = el.getAttribute("data-i18n-title");
    if (!key) return;
    el.setAttribute("title", t(key, undefined, el.getAttribute("title") || ""));
  });
  scope.querySelectorAll("[data-i18n-aria-label]").forEach((el) => {
    const key = el.getAttribute("data-i18n-aria-label");
    if (!key) return;
    el.setAttribute("aria-label", t(key, undefined, el.getAttribute("aria-label") || ""));
  });
  scope.querySelectorAll("[data-i18n-alt]").forEach((el) => {
    const key = el.getAttribute("data-i18n-alt");
    if (!key) return;
    el.setAttribute("alt", t(key, undefined, el.getAttribute("alt") || ""));
  });
}

export function getRegisteredMessages(locale) {
  return { ...(getSharedState().messages[normalizeLocale(locale)] || {}) };
}
