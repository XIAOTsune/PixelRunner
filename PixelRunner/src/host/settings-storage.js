import { decodeUtf8 } from "../shared/license-core.js";
import { isSensitiveKey } from "../shared/storage-policy.js";

function withTimeout(promise, timeoutMs) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Secure storage timeout")), timeoutMs);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

// Host localStorage (UXP) / encrypted desktop store is the primary synchronous store.
// For standard UXP users who previously migrated sensitive keys into UXP secureStorage
// on an earlier 3.2.0 build, perform a one-time bounded-timeout recovery back into local
// storage on read without ever blocking writes or deadlocking startup.
export function createSettingsStorage(getLocal, getSecure, options = {}) {
  const recoveryTimeoutMs = Math.max(50, Number(options.recoveryTimeoutMs) || 1500);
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
    return tryRecoverFromSecure(local, key);
  }

  async function set(input, value) {
    const key = String(input ?? "").trim();
    if (!key || key.length > 256) throw new Error("Invalid storage key");
    const local = getLocal();
    const text = String(value ?? "");
    local.setItem(key, text);
    if (local.getItem(key) !== text) throw new Error("Storage write failed");
    checkedSecureKeys.add(key);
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

  return { get, set, getMany };
}
