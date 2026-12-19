(function initPromptHistoryModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  function pickText(zh, en) {
    return modules.i18n?.pickLocaleText?.(zh, en) ?? zh;
  }
  const MAX_ITEMS = 30;
  const MAX_FIELD_ITEMS = 10;
  let historyCleared = false;

  function getStorageKey() { return modules.state.STORAGE_KEYS.PROMPT_HISTORY; }

  function normalizeItem(source) {
    if (!source || typeof source !== "object" || typeof source.content !== "string") return null;
    const content = source.content;
    if (!content.trim()) return null;
    const appId = String(source.appId || source.applicationId || "").trim();
    const fieldKey = String(source.fieldKey || source.key || "prompt").trim() || "prompt";
    const fieldLabel = String(source.fieldLabel || source.label || fieldKey || pickText("提示词", "Prompt")).trim() || pickText("提示词", "Prompt");
    const now = Date.now();
    const validTime = (value) => Number.isFinite(Number(value)) && Number(value) > 0;
    const createdAt = validTime(source.createdAt) ? Number(source.createdAt) : validTime(source.lastUsedAt) ? Number(source.lastUsedAt) : now;
    return {
      id: String(source.id || modules.runtime.createId("prompt-history")), appId,
      appName: String(source.appName || source.applicationName || pickText("未命名应用", "Untitled app")).trim() || pickText("未命名应用", "Untitled app"),
      fieldKey, fieldLabel, content,
      createdAt,
      lastUsedAt: validTime(source.lastUsedAt) ? Number(source.lastUsedAt) : createdAt,
      favorite: source.favorite === true || source.isFavorite === true,
      savedAsTemplate: source.savedAsTemplate === true || source.templateSaved === true,
      savedTemplateId: String(source.savedTemplateId || "").trim(),
      savedTemplateOwned: source.savedTemplateOwned === true,
      savedTemplatePreviousFavorite: source.savedTemplatePreviousFavorite === true
    };
  }

  function normalizeList(value) {
    const seen = new Set();
    const ids = new Set();
    return (Array.isArray(value) ? value : []).map((item) => normalizeItem(item)).filter(Boolean)
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.lastUsedAt - a.lastUsedAt).filter((item) => {
      const fingerprint = JSON.stringify([item.appId, item.fieldKey, item.content.trim()]);
      if (seen.has(fingerprint)) return false;
      seen.add(fingerprint);
      if (ids.has(item.id)) item.id = modules.runtime.createId("prompt-history");
      ids.add(item.id);
      return true;
    }).slice(0, MAX_ITEMS);
  }

  async function persist() { await modules.runtime.storageSetItem(getStorageKey(), JSON.stringify(modules.state.state.promptHistory || [])); }

  async function initialize() {
    const raw = await modules.runtime.storageGetItem(getStorageKey());
    const parsed = modules.runtime.readJsonText(raw, []);
    const normalized = normalizeList(parsed);
    modules.state.state.promptHistory = normalized;
    if (JSON.stringify(Array.isArray(parsed) ? parsed : []) !== JSON.stringify(normalized)) await persist();
    historyCleared = false;
    refreshViews();
    return normalized;
  }

  function getItems() {
    return [...(modules.state.state.promptHistory || [])].sort((a, b) => b.lastUsedAt - a.lastUsedAt).slice(0, MAX_ITEMS);
  }

  function getCandidates(fieldKey, appId, limit = MAX_FIELD_ITEMS) {
    const key = String(fieldKey || "").trim();
    const currentAppId = String(appId == null ? modules.state.resolveAppId(modules.state.state.currentApp) || "" : appId).trim();
    const items = getItems();
    return items.map((item, index) => {
      const sameField = Boolean(key) && String(item.fieldKey || "").trim() === key;
      const sameApp = Boolean(currentAppId) && String(item.appId || "").trim() === currentAppId;
      return { item, bucket: sameApp && sameField ? 0 : sameApp ? 1 : sameField ? 2 : 3, index };
    }).sort((a, b) => a.bucket - b.bucket || a.index - b.index).slice(0, Math.min(MAX_FIELD_ITEMS, Math.max(0, limit))).map((entry) => entry.item);
  }

  function getForField(fieldKey, appId) { return getCandidates(fieldKey, appId); }

  function formatAge(timestamp) {
    const elapsed = Math.max(0, Date.now() - Number(timestamp || 0));
    if (elapsed < 60000) return pickText("刚刚", "Just now");
    if (elapsed < 3600000) return `${Math.max(1, Math.floor(elapsed / 60000))}${pickText(" 分钟前", "m ago")}`;
    if (elapsed < 86400000) return `${Math.max(1, Math.floor(elapsed / 3600000))}${pickText(" 小时前", "h ago")}`;
    return `${Math.max(1, Math.floor(elapsed / 86400000))}${pickText(" 天前", "d ago")}`;
  }

  function renderItem(item, key, options = {}) {
    const runtime = modules.runtime;
    const content = String(item.content || "").replace(/\s+/g, " ").trim();
    const preview = content.length > 180 ? `${content.slice(0, 180)}…` : content;
    const meta = `${item.appName || pickText("未命名应用", "Untitled app")} · ${item.fieldLabel || item.fieldKey || pickText("提示词", "Prompt")} · ${formatAge(item.lastUsedAt)}`;
    const saved = item.savedAsTemplate === true;
    const favorite = `<button class="prompt-history-favorite ${saved ? "is-favorite" : ""}" type="button" data-action="save-prompt-history-template" data-history-id="${runtime.escapeHtml(item.id)}" aria-pressed="${saved ? "true" : "false"}" aria-label="${saved ? pickText("取消收藏", "Remove from favorites") : pickText("收藏到默认分类", "Save to default category")}" title="${saved ? pickText("取消收藏", "Remove from favorites") : pickText("收藏到默认分类", "Save to default category")}">${saved ? "★" : "☆"}</button>`;
    const itemMain = options.selectable === false
      ? `<details class="prompt-history-details"><summary><strong>${runtime.escapeHtml(preview)}</strong><span>${runtime.escapeHtml(meta)}</span></summary><pre class="prompt-history-full-content">${runtime.escapeHtml(item.content)}</pre></details>`
      : `<button class="prompt-history-apply" type="button" data-action="apply-prompt-history" data-form-key="${runtime.escapeHtml(key)}" data-history-id="${runtime.escapeHtml(item.id)}"><strong>${runtime.escapeHtml(preview)}</strong><span>${runtime.escapeHtml(meta)}</span></button>`;
    return `<div class="prompt-history-item">${itemMain}${favorite}</div>`;
  }

  function renderTrigger(fieldKey) {
    const key = String(fieldKey || "").trim();
    const runtime = modules.runtime;
    return `<button class="mini-btn prompt-history-trigger-btn" type="button" data-action="toggle-prompt-history" data-form-key="${runtime.escapeHtml(key)}" aria-controls="${runtime.escapeHtml(panelId(key))}" aria-expanded="false">${pickText("最近", "Recent")}</button>`;
  }

  function panelId(key) { return `prompt-history-${encodeURIComponent(key)}`; }

  function renderList(items, key = "", selectable = false) {
    if (items.length) return items.map((item) => renderItem(item, key, { selectable })).join("");
    return selectable
      ? `<div class="prompt-history-empty">${pickText("暂无最近记录", "No recent prompts")}<span>${pickText("完成一次成功运行后会显示在这里。", "Prompts appear here after a successful run.")}</span></div>`
      : `<div class="prompt-history-empty">${pickText("暂无历史记录。", "No history yet.")}</div>`;
  }

  function renderPanel(fieldKey) {
    const key = String(fieldKey || "").trim();
    const escape = modules.runtime.escapeHtml;
    return `<div id="${escape(panelId(key))}" class="prompt-history-panel" data-history-panel="${escape(key)}" role="region" aria-label="${pickText("最近使用的提示词", "Recent prompts")}" hidden>${renderList(getCandidates(key), key, true)}</div>`;
  }

  function togglePanel(button) {
    const key = button.getAttribute("data-form-key");
    const panel = modules.runtime.getById(panelId(key));
    if (!panel) return;
    const expanded = button.getAttribute("aria-expanded") !== "true";
    panel.innerHTML = renderList(getCandidates(key), key, true);
    panel.hidden = !expanded;
    button.setAttribute("aria-expanded", String(expanded));
  }

  async function toggleSavedTemplate(historyId) {
    const item = (modules.state.state.promptHistory || []).find((entry) => String(entry.id) === String(historyId));
    if (!item) return false;
    if (!modules.templates) {
      throw new Error(pickText("提示词预设功能尚未就绪，请稍后重试。", "Prompt presets are not ready. Try again later."));
    }
    if (item.savedAsTemplate === true) {
      if (typeof modules.templates.removePromptHistoryTemplate !== "function") throw new Error(pickText("取消收藏功能尚未就绪，请稍后重试。", "Favorites are not ready. Try again later."));
      await modules.templates.removePromptHistoryTemplate(item);
      item.savedAsTemplate = false;
      item.savedTemplateId = "";
      item.savedTemplateOwned = false;
      item.savedTemplatePreviousFavorite = false;
      modules.ui.logToWorkspace(`${pickText("已取消收藏提示词：", "Removed from favorites: ")}${item.fieldLabel || item.fieldKey || pickText("提示词", "Prompt")}`, "info");
    } else {
      if (typeof modules.templates.savePromptHistoryToDefaultCategory !== "function") throw new Error(pickText("提示词预设功能尚未就绪，请稍后重试。", "Prompt presets are not ready. Try again later."));
      const result = await modules.templates.savePromptHistoryToDefaultCategory(item);
      item.savedAsTemplate = true;
      item.savedTemplateId = String(result && result.template && result.template.id || result && result.id || "");
      item.savedTemplateOwned = result && result.owned === true;
      item.savedTemplatePreviousFavorite = result && result.previousFavorite === true;
      modules.ui.logToWorkspace(`${pickText("已收藏提示词到默认分类：", "Saved to the default category: ")}${item.fieldLabel || item.fieldKey || pickText("提示词", "Prompt")}`, "success");
    }
    modules.state.state.promptHistory = normalizeList(modules.state.state.promptHistory);
    refreshViews();
    await persist();
    return true;
  }

  function bindActions() {
    if (!global.document || global.document.documentElement?.dataset.promptHistoryActionsBound === "true") return;
    if (global.document.documentElement) global.document.documentElement.dataset.promptHistoryActionsBound = "true";
    global.document.addEventListener("click", async (event) => {
      const button = event.target && event.target.closest("button[data-action='save-prompt-history-template'][data-history-id]");
      if (!button || button.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;
      try {
        await toggleSavedTemplate(button.getAttribute("data-history-id"));
      } catch (error) {
        button.disabled = false;
        const message = error && error.message ? error.message : String(error || pickText("收藏提示词失败", "Failed to save prompt"));
        modules.ui.logToWorkspace(`${pickText("收藏提示词失败：", "Failed to save prompt: ")}${message}`, "error");
        const status = modules.runtime.getById("promptHistorySettingsStatus");
        if (status) modules.runtime.setSummaryStatus(status, `${pickText("收藏失败：", "Failed to save: ")}${message}`, "error");
      }
    });
  }

  function refreshViews() {
    renderSettingsSummary();
    const container = modules.runtime.getById("dynamicInputContainer");
    if (container) container.querySelectorAll("[data-history-panel]").forEach((panel) => {
      const key = panel.getAttribute("data-history-panel");
      panel.innerHTML = renderList(getCandidates(key), key, true);
    });
  }

  async function recordSuccessfulRun(payload) {
    const source = payload && typeof payload === "object" ? payload : {};
    const app = source.app && typeof source.app === "object" ? source.app : modules.state.state.currentApp;
    const appId = String(source.appId || modules.state.resolveAppId(app) || "").trim();
    const appName = String(source.appName || (app && app.name) || pickText("未命名应用", "Untitled app")).trim() || pickText("未命名应用", "Untitled app");
    const inputs = source.inputs && typeof source.inputs === "object" ? source.inputs : {};
    const metas = Array.isArray(app && app.inputs) ? app.inputs : [];
    const now = Date.now(); let changed = false;
    metas.forEach((input) => {
      if (!modules.state.isPromptLikeInput(input)) return;
      const fieldKey = String(input.key || "").trim();
      const content = String(inputs[fieldKey] == null ? "" : inputs[fieldKey]).trim();
      if (!fieldKey || !content) return;
      const list = Array.isArray(modules.state.state.promptHistory) ? modules.state.state.promptHistory : [];
      const existing = list.find((item) => item.appId === appId && item.fieldKey === fieldKey && item.content.trim() === content);
      const fieldLabel = String(input.label || input.name || fieldKey).trim() || fieldKey;
      if (existing) { existing.lastUsedAt = now; existing.appName = appName; existing.fieldLabel = fieldLabel; }
      else list.push({ id: modules.runtime.createId("prompt-history"), appId, appName, fieldKey, fieldLabel, content, createdAt: now, lastUsedAt: now });
      modules.state.state.promptHistory = normalizeList(list); changed = true;
    });
    if (changed) { historyCleared = false; refreshViews(); await persist(); }
  }

  function applyHistoryItem(historyId, fieldKey) {
    const item = (modules.state.state.promptHistory || []).find((entry) => String(entry.id) === String(historyId));
    const key = String(fieldKey || "").trim();
    if (!item || !key) return false;
    modules.state.state.formValues[key] = item.content; item.lastUsedAt = Date.now();
    modules.state.state.promptHistory = normalizeList(modules.state.state.promptHistory); void persist(); refreshViews(); return true;
  }

  async function clearHistory() {
    modules.state.state.promptHistory = [];
    historyCleared = true;
    refreshViews();
    await persist();
  }

  function renderSettingsSummary() {
    const items = getItems();
    const badge = modules.runtime.getById("promptHistorySettingsSummary");
    const status = modules.runtime.getById("promptHistorySettingsStatus");
    const list = modules.runtime.getById("promptHistorySettingsList");
    if (badge) badge.textContent = pickText(`${items.length} 条`, String(items.length));
    if (status) modules.runtime.setSummaryStatus(status, items.length ? pickText(`已保存 ${items.length} 条成功使用过的提示词。`, `Saved prompts from successful runs: ${items.length}.`) : historyCleared ? pickText("提示词历史已清空。", "Prompt history cleared.") : pickText("暂无历史记录。", "No history yet."), historyCleared ? "success" : "info");
    if (list) { list.innerHTML = renderList(items); list.parentElement?.classList.add("is-expanded"); }
  }

  modules.promptHistory = { initialize, getItems, getForField, getCandidates, renderTrigger, renderPanel, togglePanel, bindActions, toggleSavedTemplate, saveAsTemplate: toggleSavedTemplate, recordSuccessfulRun, applyHistoryItem, clearHistory, renderSettingsSummary };
})(window);
