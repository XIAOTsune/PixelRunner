import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as i18n from "../src/shared/i18n.js";
import { getRunningHubSafeError } from "../src/shared/runninghub-error-hints.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const localesDir = path.join(rootDir, "src", "locales");

function flattenKeys(obj, prefix = "", out = {}) {
  for (const [key, value] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      flattenKeys(value, full, out);
    } else {
      out[full] = String(value);
    }
  }
  return out;
}

function extractPlaceholders(text) {
  return [...String(text).matchAll(/\{([a-zA-Z0-9_.-]+)\}/g)].map((m) => m[1]).sort();
}

const zhFiles = (await readdir(path.join(localesDir, "zh-CN"))).filter((f) => f.endsWith(".json")).sort();
const enFiles = (await readdir(path.join(localesDir, "en"))).filter((f) => f.endsWith(".json")).sort();
assert.deepEqual(zhFiles, enFiles, "zh-CN and en must have the exact same locale namespace files");

for (const file of zhFiles) {
  const namespace = file.replace(/\.json$/, "");
  const zhJson = JSON.parse(await readFile(path.join(localesDir, "zh-CN", file), "utf8"));
  const enJson = JSON.parse(await readFile(path.join(localesDir, "en", file), "utf8"));

  i18n.registerMessages("zh-CN", zhJson, namespace);
  i18n.registerMessages("en", enJson, namespace);

  const zhFlat = flattenKeys(zhJson);
  const enFlat = flattenKeys(enJson);
  const zhKeys = Object.keys(zhFlat).sort();
  const enKeys = Object.keys(enFlat).sort();

  assert.deepEqual(zhKeys, enKeys, `Locale keys mismatch in ${file}`);
  for (const key of zhKeys) {
    assert.ok(zhFlat[key].trim().length > 0, `Empty zh-CN value for ${namespace}.${key}`);
    assert.ok(enFlat[key].trim().length > 0, `Empty en value for ${namespace}.${key}`);
    assert.deepEqual(
      extractPlaceholders(zhFlat[key]),
      extractPlaceholders(enFlat[key]),
      `Placeholder mismatch for ${namespace}.${key}`
    );
  }
}

// Verify runtime locale switching & interpolation
i18n.setLocale("zh-CN");
assert.equal(i18n.t("common.brandName"), "像素起子");
assert.equal(i18n.t("workspace.run.concurrencyFull", { active: 2, max: 3 }), "并发已满 2/3");
assert.match(getRunningHubSafeError("wallet", 416).message, /余额或积分不足.*错误码 416/);

i18n.setLocale("en");
assert.equal(i18n.t("common.brandName"), "PixelRunner");
assert.equal(i18n.t("workspace.run.concurrencyFull", { active: 2, max: 3 }), "Busy 2/3");
assert.match(getRunningHubSafeError("wallet", 416).message, /Insufficient RunningHub balance.*Code 416/);

// Verify fallback to zh-CN
i18n.setLocale("zh-CN");
assert.equal(i18n.normalizeLocale("en-US"), "en");
assert.equal(i18n.normalizeLocale("zh-Hans"), "zh-CN");

// Verify all data-i18n keys in app.html exist in both locales
const appHtml = await readFile(path.join(rootDir, "app.html"), "utf8");
const zhAll = i18n.getRegisteredMessages("zh-CN");
const enAll = i18n.getRegisteredMessages("en");
const htmlKeyMatches = [...appHtml.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)].map((m) => m[1]);
for (const key of htmlKeyMatches) {
  assert.ok(Object.prototype.hasOwnProperty.call(zhAll, key), `Missing zh-CN key referenced in app.html: ${key}`);
  assert.ok(Object.prototype.hasOwnProperty.call(enAll, key), `Missing en key referenced in app.html: ${key}`);
}

console.log(`i18n checks passed (${Object.keys(zhAll).length} keys across ${zhFiles.length} namespaces).`);
