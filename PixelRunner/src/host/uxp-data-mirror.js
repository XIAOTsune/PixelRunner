const MIRROR_FILE_NAME = "user-data-mirror.v1.json";
const MIRROR_BACKUP_FILE_NAME = "user-data-mirror.v1.bak";
const MIRROR_SCHEMA_VERSION = 1;
const MAX_MIRROR_BYTES = 16 * 1024 * 1024;

export const DISPOSABLE_CACHE_KEYS = Object.freeze([
  "pixelrunner.runninghub.discoveryListCache.v1",
  "pixelrunner.runninghub.discoveryIoCache.v1",
  "rh_last_parse_debug"
]);

const MIRRORED_CRITICAL_KEYS = new Set([
  "rh_api_key",
  "rh_settings",
  "rh_ai_apps_v2",
  "rh_ai_apps",
  "rh_ai_apps_v1",
  "ai_apps",
  "runninghub_ai_apps",
  "rh_prompt_templates",
  "pixelrunner.runninghub.apiProfiles.v1",
  "pixelrunner.promptTemplateCategories.v1",
  "pixelrunner.promptHistory.v1",
  "pixelrunner.promptBundles.v1",
  "pixelrunner.activePromptBundle.v1",
  "pixelrunner.current_app_id",
  "pixelrunner.workspaceMode",
  "pixelrunner.quickEntries.v1",
  "pixelrunner.workspace.initialized.v1",
  "pixelrunner.workspace.backup.v1",
  "pixelrunner.builtinBundle.v1",
  "pixelrunner.sound_enabled",
  "pixelrunner.sound_volume",
  "pixelrunner.sound_muted",
  "pixelrunner.sound_preset.v1",
  "pixelrunner.theme.v1",
  "pixelrunner.locale.v1",
  "pixelrunner.blendMatch.settings.v1",
  "pixelrunner.thirdParty.settings.v1",
  "pixelrunner.thirdParty.grs.apiKey",
  "pixelrunner.thirdParty.gemini.apiKeys.v1",
  "pixelrunner.thirdParty.lastSelection.v1",
  "pixelrunner.thirdParty.effectFavorites.v1",
  "pixelrunner.thirdParty.effectMemory.v1",
  "pixelrunner.panel.v1",
  "pixelrunner.guide.v2",
  "pixelrunner.comfyui.config.v1",
  "pixelrunner.comfyui.workflowPrefs.v1",
  "pixelrunner.comfyui.localWorkflows.v1",
  "pixelrunner.comfyui.presets.v1",
  "pixelrunner.comfyui.refFavorites.v1",
  "pixelrunner.runninghub.inviteStatus.v1",
  "pixelrunner.updater.state.v1",
  "pixelrunner.license.installationId.v1",
  "pixelrunner.license.activation.v1"
]);

export function isMirroredCriticalKey(key) {
  const normalized = String(key || "").trim();
  return MIRRORED_CRITICAL_KEYS.has(normalized) || normalized.startsWith("pixelrunner.license.");
}

export function listMirroredCriticalKeys() {
  return Array.from(MIRRORED_CRITICAL_KEYS);
}

function parseMirrorPayload(text) {
  if (!text || typeof text !== "string") return null;
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || parsed.schemaVersion !== MIRROR_SCHEMA_VERSION) return null;
  if (!parsed.entries || typeof parsed.entries !== "object" || Array.isArray(parsed.entries)) return null;
  const entries = {};
  for (const [key, value] of Object.entries(parsed.entries)) {
    if (typeof key === "string" && key && typeof value === "string") {
      entries[key] = value;
    }
  }
  return entries;
}

async function readTextEntry(folder, fileName, utf8Format) {
  try {
    const entry = await folder.getEntry(fileName);
    if (!entry || typeof entry.read !== "function") return null;
    const raw = utf8Format ? await entry.read({ format: utf8Format }) : await entry.read();
    return typeof raw === "string" ? raw : String(raw ?? "");
  } catch {
    return null;
  }
}

async function writeTextEntry(folder, fileName, content, utf8Format) {
  const entry = await folder.createFile(fileName, { overwrite: true });
  if (!entry || typeof entry.write !== "function") {
    throw new Error(`Unable to write ${fileName}`);
  }
  if (utf8Format) {
    await entry.write(content, { format: utf8Format });
  } else {
    await entry.write(content);
  }
}

export function createUxpDataMirror(getStorage) {
  let loaded = false;
  let loadPromise = null;
  let cachedEntries = {};
  let lastValidSerialized = "";
  let writeChain = Promise.resolve();
  let pendingFlush = false;

  async function resolveDataFolder() {
    let storage = null;
    try {
      storage = typeof getStorage === "function" ? getStorage() : null;
    } catch {
      return null;
    }
    const lfs = storage && storage.localFileSystem;
    if (!lfs || typeof lfs.getDataFolder !== "function") return null;
    try {
      const folder = await lfs.getDataFolder();
      return { folder, utf8Format: storage.formats ? storage.formats.utf8 : undefined };
    } catch {
      return null;
    }
  }

  async function ensureLoaded() {
    if (loaded) return cachedEntries;
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      const resolved = await resolveDataFolder();
      if (!resolved || !resolved.folder) {
        loaded = true;
        return cachedEntries;
      }
      const { folder, utf8Format } = resolved;
      const primaryText = await readTextEntry(folder, MIRROR_FILE_NAME, utf8Format);
      if (primaryText) {
        try {
          const parsed = parseMirrorPayload(primaryText);
          if (parsed) {
            cachedEntries = parsed;
            lastValidSerialized = primaryText;
            loaded = true;
            return cachedEntries;
          }
        } catch {
          // Fall through to .bak recovery.
        }
      }
      const backupText = await readTextEntry(folder, MIRROR_BACKUP_FILE_NAME, utf8Format);
      if (backupText) {
        try {
          const parsed = parseMirrorPayload(backupText);
          if (parsed) {
            cachedEntries = parsed;
            lastValidSerialized = backupText;
            loaded = true;
            return cachedEntries;
          }
        } catch {
          // Corrupt backup; start clean without throwing.
        }
      }
      loaded = true;
      return cachedEntries;
    })().finally(() => {
      loadPromise = null;
    });
    return loadPromise;
  }

  function schedulePersist() {
    if (pendingFlush) return writeChain;
    pendingFlush = true;
    writeChain = writeChain.then(async () => {
      pendingFlush = false;
      const resolved = await resolveDataFolder();
      if (!resolved || !resolved.folder) return;
      const { folder, utf8Format } = resolved;
      const payload = JSON.stringify({
        schemaVersion: MIRROR_SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        entries: cachedEntries
      });
      if (payload.length > MAX_MIRROR_BYTES) return;
      if (lastValidSerialized) {
        try {
          await writeTextEntry(folder, MIRROR_BACKUP_FILE_NAME, lastValidSerialized, utf8Format);
        } catch {
          // Best-effort backup rotation; continue writing primary.
        }
      }
      await writeTextEntry(folder, MIRROR_FILE_NAME, payload, utf8Format);
      lastValidSerialized = payload;
    }).catch(() => {});
    return writeChain;
  }

  async function get(key) {
    if (!isMirroredCriticalKey(key)) return null;
    const entries = await ensureLoaded();
    return Object.prototype.hasOwnProperty.call(entries, key) ? entries[key] : null;
  }

  async function set(key, value) {
    if (!isMirroredCriticalKey(key)) return false;
    await ensureLoaded();
    const text = String(value ?? "");
    if (cachedEntries[key] === text) return true;
    cachedEntries = { ...cachedEntries, [key]: text };
    await schedulePersist();
    return true;
  }

  async function syncWithLocal(local) {
    if (!local || typeof local.getItem !== "function" || typeof local.setItem !== "function") return { restored: 0, mirrored: 0 };
    const entries = await ensureLoaded();
    let restored = 0;
    let mirrored = 0;
    const nextEntries = { ...entries };

    for (const key of MIRRORED_CRITICAL_KEYS) {
      let localValue = null;
      try {
        localValue = local.getItem(key);
      } catch {
        localValue = null;
      }
      const hasMirror = Object.prototype.hasOwnProperty.call(entries, key) && entries[key] !== "";
      if ((localValue == null || localValue === "") && hasMirror) {
        try {
          local.setItem(key, entries[key]);
          restored += 1;
        } catch {
          // Best-effort backfill into localStorage.
        }
      } else if (localValue != null && localValue !== "" && nextEntries[key] !== String(localValue)) {
        nextEntries[key] = String(localValue);
        mirrored += 1;
      }
    }

    if (mirrored > 0) {
      cachedEntries = nextEntries;
      await schedulePersist();
    }
    return { restored, mirrored };
  }

  return {
    get,
    set,
    syncWithLocal,
    flush: () => writeChain
  };
}
