import { pickLocaleText } from "../shared/i18n.js";

// Synchronous UI reads, one startup batch, and at most one write in flight per key.
function toolIds(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(id => typeof id === "string" && /^[a-z][\w-]*$/i.test(id)))];
}

export function createPanelPreferences(modules) {
  const { runtime, state: { STORAGE_KEYS: k, state } } = modules;
  const keys = [k.PANEL_PREFERENCES, k.GUIDE_PROGRESS, k.DISCOVERY_LIST_CACHE, k.DISCOVERY_IO_CACHE];
  const values = new Map();
  const pending = new Map();
  let ready = false;
  let needsBackup = false;

  let warned = false;
  function warn() {
    if (warned) return;
    warned = true;
    modules.ui?.logToWorkspace(pickLocaleText(
      "面板偏好保存失败，本次会话仍可使用。", "Panel preferences could not be saved. You can still use them this session."
    ), "warn");
  }

  async function persist(key) {
    if (pending.has(key)) {
      pending.get(key).dirty = true;
      return;
    }
    const job = { dirty: true };
    pending.set(key, job);
    try {
      while (job.dirty) {
        job.dirty = false;
        try {
          const saved = key === k.WORKSPACE_BACKUP
            ? await runtime.backupWorkspaceFromState()
            : await runtime.storageSetItem(key, JSON.stringify(values.get(key)));
          if (saved === false) warn();
        } catch {
          // A failed write must not discard a newer edit or block startup.
          warn();
        }
      }
    } finally {
      pending.delete(key);
    }
  }

  function save(key, value, { backup = false } = {}) {
    values.set(key, value);
    void persist(key);
    if (backup) {
      if (ready) void persist(k.WORKSPACE_BACKUP);
      else needsBackup = true;
    }
  }

  async function loadPanel(data, missing) {
    let backup;
    if (missing || !data) {
      // A surviving backup may be newer than the pre-migration WebView copy.
      try {
        backup = (await runtime.loadWorkspaceBackup())?.panelPreferences;
      } catch {
        // Leave the primary key absent so a later startup can retry recovery.
        missing = false;
      }
    }
    const panel = {
      stars: toolIds(backup?.stars ?? data?.stars),
      compact: (backup?.compact ?? data?.compact) === true,
      recent: toolIds(data?.recent).slice(0, 6)
    };
    state.panelPreferences = panel;
    values.set(k.PANEL_PREFERENCES, panel);
    if (missing) save(k.PANEL_PREFERENCES, panel, { backup: Boolean(data && !backup) });
  }

  async function hydrate(rawValues) {
    for (const [index, key] of keys.entries()) {
      // A populated host record, including an empty selection, always wins over WebView data.
      const missing = rawValues[index] == null;
      const legacy = missing && runtime.isPluginRuntime() ? runtime.readBrowserStorage(key) : null;
      const parsed = runtime.readJsonText(rawValues[index] ?? legacy, null);
      const data = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
      if (key === k.PANEL_PREFERENCES) await loadPanel(data, missing);
      else if (missing && data) save(key, data);
      else if (!missing) values.set(key, data || {});
    }
  }

  return {
    keys, hydrate, save, get: key => values.get(key),
    workspaceReady() {
      // Until workspace restore has completed, the apps/template arrays can still be empty.
      ready = true;
      if (needsBackup) void persist(k.WORKSPACE_BACKUP);
      needsBackup = false;
    }
  };
}
