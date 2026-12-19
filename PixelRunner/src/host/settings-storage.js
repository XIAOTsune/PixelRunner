import { encodeUtf8, decodeUtf8 } from "../shared/license-core.js";
import { isSensitiveKey } from "../shared/storage-policy.js";

// The license enforcer has its own synchronous storage contract. Only asynchronous
// settings requests go through UXP secureStorage. Desktop storage is already encrypted.
export function createSettingsStorage(getLocal, getSecure) {
  const pending = new Map();
  async function access(input, write, value) {
    const key = String(input ?? "").trim();
    if (!key || key.length > 256) throw new Error("Invalid storage key");
    const local = getLocal();
    const secure = isSensitiveKey(key) && !key.startsWith("pixelrunner.license.") ? getSecure() : null;
    const text = String(value ?? "");
    if (secure === null) {
      if (!write) return local.getItem(key);
      local.setItem(key, text);
      if (local.getItem(key) !== text) throw new Error("Storage write failed");
      return true;
    }
    if (!secure) throw new Error("UXP secure storage unavailable");
    // Serialize migration and saves per key. A failed operation never poisons retries.
    const previous = pending.get(key) || Promise.resolve();
    const task = previous.catch(() => {}).then(async () => {
      const legacy = local.getItem(key);
      if (!write) {
        // Some UXP builds reject reads of absent keys. Check the inventory first;
        // never mistake a failed decryption of an existing item for an empty store.
        let present = true;
        if (typeof secure.key === "function" && Number.isInteger(secure.length)) {
          present = false;
          for (let i = 0; i < secure.length; i++) {
            if (await secure.key(i) === key) { present = true; break; }
          }
        }
        const stored = present ? await secure.getItem(key) : null;
        if (stored != null) {
          const result = JSON.parse(decodeUtf8(stored));
          if (typeof result !== "string") throw new Error("Invalid secure storage value");
          if (legacy != null) local.removeItem(key);
          return result;
        }
        if (legacy == null) return null;
      }
      // JSON distinguishes empty credentials from missing items.
      const encoded = JSON.stringify(write ? text : legacy);
      await secure.setItem(key, encodeUtf8(encoded));
      const check = await secure.getItem(key);
      if (!check || decodeUtf8(check) !== encoded) throw new Error("Secure storage verification failed");
      if (legacy != null) local.removeItem(key);
      return write ? true : legacy;
    });
    pending.set(key, task);
    try { return await task; } finally { if (pending.get(key) === task) pending.delete(key); }
  }
  return {
    get: key => access(key, false),
    set: (key, value) => access(key, true, value),
    async getMany(keys) {
      if (!Array.isArray(keys) || keys.length > 16) throw new Error("Invalid storage request");
      return Promise.all(keys.map(key => access(key, false)));
    }
  };
}
