import { decodeUtf8 } from "../shared/license-core.js";
import { isSensitiveKey } from "../shared/storage-policy.js";
import { DISPOSABLE_CACHE_KEYS, isMirroredCriticalKey } from "./uxp-data-mirror.js";

function withTimeout(promise, timeoutMs) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Secure storage timeout")), timeoutMs);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

function tryEvictDisposableCaches(local, excludeKey) {
  if (!local || typeof local.removeItem !== "function") return false;
  let evicted = false;
  for (const cacheKey of DISPOSABLE_CACHE_KEYS) {
    if (cacheKey === excludeKey) continue;
    try {
      if (local.getItem(cacheKey) != null) {
        local.removeItem(cacheKey);
        evicted = true;
      }
    } catch {
      // Ignore individual eviction failures.
    }
  }
  return evicted;
}

// Host localStorage (UXP) / encrypted desktop store is the primary synchronous store.
// For standard UXP users, critical keys are also mirrored into UXP PluginData so
// LevelDB localStorage corruption or quota pressure cannot wipe API keys, apps,
// prompts, or license records. Also performs a one-time bounded-timeout recovery
// from UXP secureStorage for users upgrading from an earlier 3.2.0 build.
export function createSettingsStorage(getLocal, getSecure, options = {}) {
  const recoveryTimeoutMs = Math.max(50, Number(options.recoveryTimeoutMs) || 1500);
  const mirror = options.mirror || null;
  const checkedSecureKeys = new Set();
  let secureKeySet = null;
  let secureTimedOut = false;

  async function tryRecoverFromSecure(local, key) {
    if (secureTimedOut || checkedSecureKeys.has(key)) return null;
    if (!isSensitiveKey(key) || key.startsWith("pixelrunner.license.")) return null;

    let secure = null;
    try {
      secure = typeof getSecure === "function" ? getSecure() : null;
    } catch {
      return null;
    }
    if (!secure || typeof secure.getItem !== "function") return null;

    try {
      const recovered = await withTimeout((async () => {
        if (typeof secure.key === "function" && Number.isInteger(secure.length)) {
          if (!secureKeySet) {
            const names = new Set();
            for (let i = 0; i < secure.length; i++) {
              names.add(await secure.key(i));
            }
            secureKeySet = names;
          }
          if (!secureKeySet.has(key)) return null;
        }
        const stored = await secure.getItem(key);
        if (stored == null) return null;
        const text = typeof stored === "string" ? stored : decodeUtf8(stored);
        const parsed = JSON.parse(text);
        return typeof parsed === "string" ? parsed : null;
      })(), recoveryTimeoutMs);

      checkedSecureKeys.add(key);
      if (recovered != null && local.getItem(key) == null) {
        try {
          local.setItem(key, recovered);
        } catch {
          // Return recovered value even if backfilling local storage fails.
        }
        if (mirror && isMirroredCriticalKey(key)) {
          void mirror.set(key, recovered).catch(() => {});
        }
      }
      return recovered;
    } catch (error) {
      if (String(error?.message || "") === "Secure storage timeout") {
        secureTimedOut = true;
      } else {
        checkedSecureKeys.add(key);
      }
      return null;
    }
  }

  async function get(input) {
    const key = String(input ?? "").trim();
    if (!key || key.length > 256) throw new Error("Invalid storage key");
    const local = getLocal();
    const existing = local.getItem(key);
    if (existing != null) return existing;
    if (mirror && isMirroredCriticalKey(key)) {
      const fromMirror = await mirror.get(key).catch(() => null);
      if (fromMirror != null) {
        try {
          local.setItem(key, fromMirror);
        } catch {
          if (tryEvictDisposableCaches(local, key)) {
            try {
              local.setItem(key, fromMirror);
            } catch {
              // Still return the mirrored value even if localStorage cannot accept backfill.
            }
          }
        }
        return fromMirror;
      }
    }
    return tryRecoverFromSecure(local, key);
  }

  async function set(input, value) {
    const key = String(input ?? "").trim();
    if (!key || key.length > 256) throw new Error("Invalid storage key");
    const local = getLocal();
    const text = String(value ?? "");
    try {
      local.setItem(key, text);
    } catch (firstError) {
      if (!tryEvictDisposableCaches(local, key)) throw firstError;
      local.setItem(key, text);
    }
    if (local.getItem(key) !== text) throw new Error("Storage write failed");
    checkedSecureKeys.add(key);
    if (mirror && isMirroredCriticalKey(key)) {
      await mirror.set(key, text);
    }
    return true;
  }

  async function getMany(keys) {
    if (!Array.isArray(keys) || keys.length > 16) throw new Error("Invalid storage request");
    const results = [];
    for (const key of keys) {
      results.push(await get(key));
    }
    return results;
  }

  async function hydrateMirror() {
    if (!mirror || typeof mirror.syncWithLocal !== "function") return { restored: 0, mirrored: 0 };
    try {
      return await mirror.syncWithLocal(getLocal());
    } catch {
      return { restored: 0, mirrored: 0 };
    }
  }

  return { get, set, getMany, hydrateMirror };
}
