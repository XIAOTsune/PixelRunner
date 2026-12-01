import * as i18n from "../shared/i18n.js";
import zhErrors from "../locales/zh-CN/errors.json";
import zhHost from "../locales/zh-CN/host.json";
import zhCommon from "../locales/zh-CN/common.json";
import enErrors from "../locales/en/errors.json";
import enHost from "../locales/en/host.json";
import enCommon from "../locales/en/common.json";

i18n.registerMessages("zh-CN", zhCommon, "common");
i18n.registerMessages("zh-CN", zhErrors, "errors");
i18n.registerMessages("zh-CN", zhHost, "host");

i18n.registerMessages("en", enCommon, "common");
i18n.registerMessages("en", enErrors, "errors");
i18n.registerMessages("en", enHost, "host");

export const {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  normalizeLocale,
  getLocale,
  setLocale,
  isEnglish,
  t,
  pickLocaleText
} = i18n;
