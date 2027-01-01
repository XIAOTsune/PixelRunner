import { validateRunningHubApiKey } from "../shared/runninghub-key.js";
import { html, renderOption } from "../shared/html.js";

(function initSettingsModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  let accountRefreshPromise = null;
  let accountRefreshGeneration = 0;
  let accountSummaryIdentity = "";
  let accountRefreshPendingIdentity = "";
  const apiProfileUiState = {
    editorMode: "closed",
    editingProfileId: "",
    draftRegion: "cn",
    filterRegion: "all",
    confirmDeleteId: ""
  };
  const apiSwitcherState = {
    open: false,
    closeTimer: 0
  };
  const API_SWITCHER_CLOSE_MS = 160;

  function tKey(key, fallback, params) {
    const i18n = getI18n();
    if (i18n && typeof i18n.t === "function") {
      const value = i18n.t(key, params);
      if (value && value !== key) return value;
    }
    return interpolateText(fallback, params);
  }

  function getApiRegionMeta(region) {
    const normalized = modules.state.normalizeRunningHubRegion(region);
    const isGlobal = normalized === modules.state.RUNNINGHUB_REGIONS.GLOBAL;
    return {
      key: normalized,
      isGlobal,
      cls: isGlobal ? "is-global" : "is-cn",
      shortLabel: isGlobal ? pickText("国际", "Global") : pickText("国内", "CN"),
      badgeLabel: isGlobal
        ? tKey("settings.api.globalBadge", "国际 .ai")
        : tKey("settings.api.cnBadge", "国内 .cn"),
      fullLabel: isGlobal ? pickText("国际版", "Global") : pickText("国内版", "CN")
    };
  }

  function getEffectiveEditorRegion() {
    if (apiProfileUiState.editorMode !== "closed") {
      return modules.state.normalizeRunningHubRegion(apiProfileUiState.draftRegion);
    }
    return getCurrentRunningHubRegion();
  }

  function getI18n() {
    return modules.i18n || null;
  }

  function interpolateText(text, params) {
    if (!params || typeof params !== "object") return String(text || "");
    return String(text || "").replace(/\{(\w+)\}/g, (match, key) =>
      Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match
    );
  }

  function pickText(zh, en, params) {
    const i18n = getI18n();
    if (i18n && typeof i18n.pickLocaleText === "function") {
      return i18n.pickLocaleText(zh, en, params);
    }
    return interpolateText(zh, params);
  }

  function renderLocaleControl(locale) {
    const active = locale === "en" ? "en" : "zh-CN";
    document.querySelectorAll("[data-locale-option]").forEach((button) => {
      const value = button.getAttribute("data-locale-option");
      const isSelected = value === active;
      button.classList.toggle("is-active", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    });
  }

  function refreshAllLocalizedViews() {
    if (modules.i18n && typeof modules.i18n.translateDom === "function") {
      modules.i18n.translateDom(document);
    }
    renderAccountRechargeActions();
    renderApiProfileControls();
    renderRunningHubInviteCard(getEffectiveEditorRegion());
    renderLocaleControl(modules.state.state.settings.locale);
    if (modules.workspace && typeof modules.workspace.renderWorkspace === "function") {
      modules.workspace.renderWorkspace();
    }
    if (modules.workspace && typeof modules.workspace.updateRunButtonState === "function") {
      modules.workspace.updateRunButtonState();
    }
    if (modules.apps && typeof modules.apps.renderAppPickerList === "function") {
      modules.apps.renderAppPickerList();
    }
    if (modules.templates && typeof modules.templates.renderPromptBundleManager === "function") {
      modules.templates.renderPromptBundleManager();
    }
    if (modules.promptHistory && typeof modules.promptHistory.renderSettingsSummary === "function") {
      modules.promptHistory.renderSettingsSummary();
    }
    if (modules.ui && typeof modules.ui.refreshDynamicLabels === "function") {
      modules.ui.refreshDynamicLabels();
    }
    if (modules.license && typeof modules.license.renderStatus === "function") {
      modules.license.renderStatus();
    }
    renderSettingsStatus(
      pickText("界面语言已切换为简体中文。", "Interface language switched to English."),
      "success"
    );
  }

  async function applyLocaleSetting(locale, options = {}) {
    const i18n = getI18n();
    const normalized = i18n ? i18n.normalizeLocale(locale) : (String(locale || "").toLowerCase().startsWith("en") ? "en" : "zh-CN");
    modules.state.state.settings = modules.state.normalizeSettings({
      ...modules.state.state.settings,
      locale: normalized
    });
    if (i18n && typeof i18n.applyLocale === "function") {
      i18n.applyLocale(normalized, { syncHost: options.syncHost !== false });
    }
    renderLocaleControl(normalized);
    if (options.persist !== false) {
      assertSettingsLoadedForPersist();
      await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.LOCALE, normalized);
      await writeSettingsStorage(
        modules.state.state.settings,
        modules.state.normalizeThirdPartySettings(modules.state.state.thirdPartySettings)
      );
    }
    if (options.rerender !== false) {
      refreshAllLocalizedViews();
    }
    return normalized;
  }

  function renderSettingsStatus(message, type = "info") {
    modules.runtime.setSummaryStatus(modules.runtime.getById("settingsStatusSummary"), message, type);
  }

  function getRunningHubAccountPages(region = getCurrentRunningHubRegion()) {
    const isGlobal = region === modules.state.RUNNINGHUB_REGIONS.GLOBAL;
    const baseUrl = isGlobal ? "https://www.runninghub.ai" : "https://www.runninghub.cn";
    const regionLabel = isGlobal ? pickText("国际版", "Global") : pickText("国内版", "CN");
    return {
      label: `RunningHub ${regionLabel}`,
      regionLabel,
      apiKey: `${baseUrl}/call-api/bill-task?tab=keys&type=shared`,
      recharge: `${baseUrl}/call-api/bill-task?tab=detail`,
      rechargeDestination: pickText("账户控制台", "Console")
    };
  }

  function getThirdPartyAccountPages(providerId) {
    if (providerId === "grs") {
      const langPath = modules.i18n && modules.i18n.isEnglish() ? "en" : "zh";
      return {
        label: "GRS",
        apiKey: `https://grsai.ai/${langPath}/api-keys`,
        recharge: `https://grsai.ai/${langPath}/billing`
      };
    }
    const channel = modules.state.getGeminiChannelPreset(providerId);
    if (!channel.keyUrl && !channel.apiKeyPageUrl && !channel.rechargePageUrl) return null;
    return {
      label: channel.label,
      apiKey: channel.apiKeyPageUrl || `${channel.keyUrl}/console/token`,
      recharge: channel.rechargePageUrl || `${channel.keyUrl}/console/topup`
    };
  }

  function getWorkspaceAccountPages() {
    const state = modules.state.state;
    if (state.workspaceMode === "app" && modules.state.isThirdPartyApp(state.currentApp)) {
      const provider = modules.state.getThirdPartyProviderDescriptor();
      return getThirdPartyAccountPages(provider.channelId || provider.id);
    }
    return getRunningHubAccountPages();
  }

  function renderAccountRechargeActions() {
    const runtime = modules.runtime;
    const actions = runtime.getById("accountRechargeActions");
    const button = runtime.getById("btnAccountRecharge");
    if (!actions || !button) return;
    const pages = getWorkspaceAccountPages();
    const guide = pages?.regionLabel ? modules.i18n?.t?.("settings.api.billingGuide") : "";
    const title = pages ? [`打开 ${getAccountPageLabel(pages, "recharge")}`, guide].filter(Boolean).join("\n") : "";
    const status = runtime.getById("accountLinkStatus");
    if (status && button.title !== title) status.hidden = true;
    actions.hidden = !pages;
    button.title = title;
    if (pages) button.setAttribute("aria-label", `${pages.label} 充值`);

    const switcherBtn = runtime.getById("accountRunningHubRegion");
    if (switcherBtn) {
      const isRunningHub = Boolean(pages?.regionLabel);
      switcherBtn.hidden = !isRunningHub;
      if (!isRunningHub) {
        closeWorkspaceApiSwitcher();
      } else {
        const active = getActiveApiProfile();
        const regionMeta = getApiRegionMeta(active ? active.region : getCurrentRunningHubRegion());
        const displayName = active
          ? active.name
          : tKey("workspace.account.unconfiguredBadge", "未配置 API");
        switcherBtn.innerHTML = html`<span class="account-switcher-region ${regionMeta.cls}">${regionMeta.shortLabel}</span><span class="account-switcher-sep" aria-hidden="true">·</span><span class="account-switcher-name">${displayName}</span><span class="account-switcher-caret" aria-hidden="true">▾</span>`;
        switcherBtn.title = active
          ? pickText(
              "当前使用：{name}（{region}）· 点击快速切换 API",
              "Active: {name} ({region}) · Click to switch API",
              { name: active.name, region: regionMeta.badgeLabel }
            )
          : tKey("workspace.account.switcherTitle", "点击快速切换 RunningHub API 档案");
        switcherBtn.setAttribute("aria-expanded", apiSwitcherState.open ? "true" : "false");
        if (apiSwitcherState.open) renderWorkspaceApiSwitcherPopover();
      }
    }
  }

  function getAccountPageLabel(pages, action) {
    return `${pages.label} ${action === "recharge" ? pages.rechargeDestination || "充值页面" : "API Key 管理页面"}`;
  }

  async function openAccountPage(pages, action, statusId) {
    if (!pages) return;
    const runtime = modules.runtime;
    const url = pages[action];
    const label = getAccountPageLabel(pages, action);
    const status = runtime.getById(statusId);
    try {
      if (runtime.isPluginRuntime()) {
        const result = await runtime.callHost(
          "shell.openExternal",
          [url, [`将使用系统默认浏览器打开 ${label}。`, pages.regionLabel && modules.i18n?.t?.(
            action === "recharge" ? "settings.api.billingGuide" : "settings.api.copyGuide"
          )].filter(Boolean).join("\n")],
          { timeoutMs: 15000 }
        );
        if (!result?.ok) throw new Error("请检查系统默认浏览器设置");
      } else {
        global.open(url, "_blank", "noopener");
      }
      if (status) status.hidden = true;
    } catch (error) {
      if (status) status.hidden = false;
      runtime.setSummaryStatus(status, `打开 ${label} 失败：${error.message}`, "error");
    }
  }

  function renderSettingsDiagnostics(message, options = {}) {
    const box = modules.runtime.getById("thirdPartyStatusSummary");
    if (!box) return;

    const runtimeText = options.runtime ? `<p>宿主环境：${modules.runtime.escapeHtml(options.runtime)}</p>` : "";
    const apiKeyText = options.hasApiKey
      ? "<p>API Key：已配置，会写入宿主本地存储。</p>"
      : "<p>API Key：尚未配置。</p>";
    const appText = `<p>已保存应用：${modules.runtime.escapeHtml(String(modules.state.state.apps.length))} 个。</p>`;
    const templateText = `<p>已保存模板：${modules.runtime.escapeHtml(String(modules.state.state.templates.length))} 条。</p>`;
    const currentApp = modules.state.state.currentApp;
    const currentAppText = currentApp
      ? `<p>当前应用：${modules.runtime.escapeHtml(modules.state.getAppDisplayName(currentApp))}。</p>`
      : "<p>当前应用：尚未选择。</p>";

    const thirdPartyText = "<p>第三方 API：工作台卡片始终显示，使用当前已保存供应商配置。</p>";

    box.innerHTML = `<p>${modules.runtime.escapeHtml(String(message || ""))}</p>${runtimeText}${apiKeyText}${appText}${templateText}${currentAppText}${thirdPartyText}`;
  }

  function updateAccountSummary(account, options = {}) {
    const balanceEl = modules.runtime.getById("accountBalanceValue");
    const pointsEl = modules.runtime.getById("accountPointsValue");
    const summaryEl = modules.runtime.getById("accountSummary");
    if (!balanceEl || !pointsEl || !summaryEl) return;

    const hasAccount = account && account.ok;
    const region = modules.state.normalizeRunningHubRegion(
      hasAccount && account.region ? account.region : modules.state.state.settings.runningHubRegion
    );
    const currency = String((hasAccount && account.currency) || (region === modules.state.RUNNINGHUB_REGIONS.GLOBAL ? "USD" : "R")).trim();
    balanceEl.textContent = hasAccount && account.balance != null
      ? region === modules.state.RUNNINGHUB_REGIONS.GLOBAL
        ? `$${account.balance}`
        : String(account.balance)
      : "--";
    pointsEl.textContent = hasAccount && account.points != null ? String(account.points) : "--";
    summaryEl.classList.toggle("is-empty", !hasAccount);
    summaryEl.classList.toggle("is-error", !hasAccount && Boolean(options.errorMessage));
    modules.state.state.accountSummary = {
      balance: hasAccount && account.balance != null ? Number(account.balance) : null,
      points: hasAccount && account.points != null ? Number(account.points) : null,
      region,
      currency,
      updatedAt: account && account.stale && Number(account.updatedAt) > 0 ? Number(account.updatedAt) : Date.now(),
      stale: Boolean(account && account.stale),
      lastError: String((account && account.errorMessage) || options.errorMessage || "").trim()
    };
    if (modules.workspace && typeof modules.workspace.renderWorkspaceAccountSummary === "function") {
      modules.workspace.renderWorkspaceAccountSummary();
    }
  }

  function setApiKeyVisibility(visible) {
    const input = modules.runtime.getById("settingsApiKeyInput");
    const toggleButton = modules.runtime.getById("btnResetSettings");
    const nextVisible = Boolean(visible);
    if (input) {
      input.type = nextVisible ? "text" : "password";
    }
    if (toggleButton) {
      toggleButton.dataset.visible = nextVisible ? "true" : "false";
      toggleButton.setAttribute("aria-pressed", nextVisible ? "true" : "false");
      toggleButton.setAttribute("aria-label", nextVisible ? "隐藏 API Key" : "显示 API Key");
      toggleButton.setAttribute("title", nextVisible ? "隐藏 API Key" : "显示 API Key");
    }
  }

  async function refreshAccountSummary(options = {}) {
    const apiKey = String((options.apiKey != null ? options.apiKey : modules.state.state.settings.apiKey) || "").trim();
    const region = modules.state.normalizeRunningHubRegion(
      options.region != null ? options.region : modules.state.state.settings.runningHubRegion
    );
    if (!apiKey || !modules.runtime.isPluginRuntime()) {
      accountRefreshGeneration += 1;
      accountRefreshPromise = null;
      accountSummaryIdentity = "";
      accountRefreshPendingIdentity = "";
      updateAccountSummary(null);
      return null;
    }

    const requestIdentity = `${region}:${apiKey}`;
    if (accountSummaryIdentity && accountSummaryIdentity !== requestIdentity) {
      accountSummaryIdentity = "";
      updateAccountSummary(null);
    }

    if (accountRefreshPromise && accountRefreshPendingIdentity !== requestIdentity) {
      accountRefreshGeneration += 1;
      accountRefreshPromise = null;
      accountRefreshPendingIdentity = "";
    }

    if (!options.force && accountRefreshPromise && accountRefreshPendingIdentity === requestIdentity) {
      return accountRefreshPromise;
    }

    const requestGeneration = accountRefreshGeneration + 1;
    accountRefreshGeneration = requestGeneration;
    const requestPromise = modules.runtime
      .callHost("runninghub.fetchAccountStatus", [{ apiKey, region }], { timeoutMs: 40000 })
      .then((account) => {
        if (!account || account.ok !== true) throw new Error("RunningHub 账户接口未返回有效数据");
        if (requestGeneration === accountRefreshGeneration) {
          accountSummaryIdentity = requestIdentity;
          updateAccountSummary(account);
        }
        return account;
      })
      .catch((error) => {
        if (!options.quiet && modules.ui && typeof modules.ui.logToWorkspace === "function") {
          modules.ui.logToWorkspace(`余额刷新失败：${error.message || error}`, "warn");
        }
        const currentSummary = modules.state.state.accountSummary || {};
        const keepLastGoodSummary = accountSummaryIdentity === requestIdentity && Number(currentSummary.updatedAt) > 0;
        if (requestGeneration === accountRefreshGeneration) {
          if (keepLastGoodSummary) {
            updateAccountSummary({ ...currentSummary, ok: true, stale: true, region, errorMessage: error.message || String(error) });
          } else {
            updateAccountSummary(null, { errorMessage: error.message || String(error) });
          }
        }
        return keepLastGoodSummary
          ? { ...currentSummary, ok: false, stale: true, region }
          : null;
      })
      .finally(() => {
        if (accountRefreshPromise === requestPromise) {
          accountRefreshPromise = null;
          accountRefreshPendingIdentity = "";
        }
      });

    accountRefreshPromise = requestPromise;
    accountRefreshPendingIdentity = requestIdentity;
    return requestPromise;
  }

  function formatParseDebug(debugRecord) {
    if (!debugRecord || typeof debugRecord !== "object") return "暂无解析调试记录。";
    return JSON.stringify(debugRecord, null, 2);
  }

  async function loadParseDebug() {
    const box = modules.runtime.getById("parseDebugOutput");
    const raw = await modules.runtime.storageGetItem("rh_last_parse_debug");
    const parsed = modules.runtime.readJsonText(raw, null);
    const text = formatParseDebug(parsed);
    if (box) box.textContent = text;
    return parsed;
  }

  function fillSettingsForm(settings) {
    const profiles = modules.state.normalizeApiProfileList(modules.state.state.apiProfiles);
    if (profiles.length === 0) {
      apiProfileUiState.editorMode = "create";
      apiProfileUiState.editingProfileId = "";
      apiProfileUiState.draftRegion = modules.state.normalizeRunningHubRegion(settings.runningHubRegion);
      const keyInput = modules.runtime.getById("settingsApiKeyInput");
      if (keyInput && !keyInput.value && settings.apiKey) keyInput.value = settings.apiKey;
    } else if (apiProfileUiState.editorMode === "closed") {
      apiProfileUiState.draftRegion = modules.state.normalizeRunningHubRegion(settings.runningHubRegion);
    }
    renderRunningHubRegionControl(getEffectiveEditorRegion());
    renderApiProfileControls();
    renderAccountRechargeActions();
    if (modules.runtime.getById("settingsPollIntervalInput")) {
      modules.runtime.getById("settingsPollIntervalInput").value = String(
        settings.pollInterval ?? modules.state.DEFAULT_SETTINGS.pollInterval
      );
    }
    if (modules.runtime.getById("settingsTimeoutInput")) {
      modules.runtime.getById("settingsTimeoutInput").value = String(
        settings.timeout ?? modules.state.DEFAULT_SETTINGS.timeout
      );
    }
    if (modules.runtime.getById("settingsMaxConcurrentTasksInput")) {
      modules.runtime.getById("settingsMaxConcurrentTasksInput").value = String(
        settings.maxConcurrentTasks ?? modules.state.DEFAULT_SETTINGS.maxConcurrentTasks
      );
    }
    if (modules.runtime.getById("settingsLocalQueueEnabledInput")) {
      modules.runtime.getById("settingsLocalQueueEnabledInput").checked = settings.localQueueEnabled === true;
    }
    if (modules.runtime.getById("settingsReuseAppFormValuesInput")) {
      modules.runtime.getById("settingsReuseAppFormValuesInput").checked = settings.reuseAppFormValues === true;
    }
    if (modules.runtime.getById("settingsRatioOffsetCorrectionInput")) {
      modules.runtime.getById("settingsRatioOffsetCorrectionInput").checked = settings.ratioOffsetCorrectionEnabled === true;
    }
    if (modules.runtime.getById("settingsAiOptimizeAppIdInput")) {
      modules.runtime.getById("settingsAiOptimizeAppIdInput").value = String(
        settings.aiOptimizeAppId ?? modules.state.getDefaultAiOptimizeAppId(settings.runningHubRegion)
      );
    }
    if (modules.runtime.getById("settingsIrregularSelectionEnabledInput")) {
      modules.runtime.getById("settingsIrregularSelectionEnabledInput").checked = settings.irregularSelectionEnabled === true;
    }
    if (modules.runtime.getById("settingsGenerativeFillFeatherInput")) {
      modules.runtime.getById("settingsGenerativeFillFeatherInput").value = String(
        settings.generativeFillFeather ?? modules.state.DEFAULT_SETTINGS.generativeFillFeather
      );
    }
    if (modules.runtime.getById("settingsGenerativeFillContextInput")) {
      modules.runtime.getById("settingsGenerativeFillContextInput").value = String(
        settings.generativeFillContextExpansion ?? modules.state.DEFAULT_SETTINGS.generativeFillContextExpansion
      );
    }
    if (modules.runtime.getById("settingsGenerativeFillMaskExpansionInput")) {
      modules.runtime.getById("settingsGenerativeFillMaskExpansionInput").value = String(
        settings.generativeFillMaskExpansion ?? modules.state.DEFAULT_SETTINGS.generativeFillMaskExpansion
      );
    }
    if (modules.runtime.getById("settingsAppPickerLayoutInput")) {
      modules.runtime.getById("settingsAppPickerLayoutInput").checked = String(settings.appPickerLayout || "") === "compact";
    }
    if (modules.runtime.getById("settingsPlusModeEnabledInput")) {
      modules.runtime.getById("settingsPlusModeEnabledInput").checked = settings.plusModeEnabled === true;
    }
    fillThirdPartySettingsForm(modules.state.state.thirdPartySettings);
  }

  function maskApiKey(apiKey) {
    const value = String(apiKey || "").trim();
    if (!value) return "未填写";
    if (value.length <= 8) return `${value.slice(0, 2)}****${value.slice(-2)}`;
    return `${value.slice(0, 4)}****${value.slice(-4)}`;
  }

  function getActiveApiProfile() {
    return modules.state.getActiveApiProfile ? modules.state.getActiveApiProfile() : null;
  }

  function getCurrentRunningHubRegion() {
    return modules.state.normalizeRunningHubRegion(modules.state.state.settings.runningHubRegion);
  }

  function renderRunningHubRegionControl(region = getCurrentRunningHubRegion()) {
    const normalized = modules.state.normalizeRunningHubRegion(region);
    document.querySelectorAll("[data-runninghub-region]").forEach((button) => {
      const isActive = modules.state.normalizeRunningHubRegion(button.getAttribute("data-runninghub-region")) === normalized;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
    const apiKeyButton = modules.runtime.getById("btnRunningHubApiKeyPage");
    if (apiKeyButton) {
      const title = `打开 ${getAccountPageLabel(getRunningHubAccountPages(normalized), "apiKey")}`;
      const status = modules.runtime.getById("runningHubAccountLinkStatus");
      if (status && apiKeyButton.title !== title) status.hidden = true;
      apiKeyButton.title = title;
    }
    renderRunningHubInviteCard(normalized);
  }

  async function copyTextToClipboard(text) {
    const value = String(text || "");
    if (!value) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch (_) {}
    try {
      const helper = document.createElement("textarea");
      helper.value = value;
      helper.setAttribute("readonly", "readonly");
      helper.style.position = "fixed";
      helper.style.opacity = "0";
      helper.style.pointerEvents = "none";
      document.body.appendChild(helper);
      helper.focus();
      helper.select();
      const copied = Boolean(document.execCommand && document.execCommand("copy"));
      document.body.removeChild(helper);
      return copied;
    } catch (_) {
      return false;
    }
  }

  function renderRunningHubInviteCard(region = getCurrentRunningHubRegion()) {
    const runtime = modules.runtime;
    const normalized = modules.state.normalizeRunningHubRegion(region);
    const invite = modules.state.getRunningHubInviteConfig(normalized);
    const isGlobal = normalized === modules.state.RUNNINGHUB_REGIONS.GLOBAL;
    const regionLabel = isGlobal ? pickText("国际版", "Global") : pickText("国内版", "CN");
    const statusMode = String(modules.state.state.runningHubInviteStatus || "").trim();
    const collapsed = statusMode === "filled" || statusMode === "dismissed";

    const expandedEl = runtime.getById("runningHubInviteExpanded");
    const collapsedEl = runtime.getById("runningHubInviteCollapsed");
    const codePill = runtime.getById("runningHubInviteCodePill");
    const collapsedText = runtime.getById("runningHubInviteCollapsedText");

    if (codePill) codePill.textContent = `${regionLabel} · ${invite.code}`;
    if (expandedEl) expandedEl.hidden = collapsed;
    if (collapsedEl) collapsedEl.hidden = !collapsed;
    if (collapsedText) {
      collapsedText.textContent =
        statusMode === "filled"
          ? pickText(
              "感谢填写 {region}邀请码 {code}，支持像素起子持续更新 ♥",
              "Thanks for using {region} invite code {code} ♥",
              { region: regionLabel, code: invite.code }
            )
          : pickText(
              "RunningHub {region}邀请码：{code}（注册 ≤ 7 天可填）",
              "RunningHub {region} invite code: {code} (≤ 7 days)",
              { region: regionLabel, code: invite.code }
            );
    }
  }

  async function setRunningHubInviteStatus(nextStatus, feedbackMessage = "") {
    const statusValue = ["filled", "dismissed"].includes(String(nextStatus || "")) ? String(nextStatus) : "";
    modules.state.state.runningHubInviteStatus = statusValue;
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.RUNNINGHUB_INVITE_STATUS, statusValue);
    renderRunningHubInviteCard();
    const statusEl = modules.runtime.getById("runningHubInviteStatus");
    if (statusEl) {
      if (feedbackMessage) {
        statusEl.hidden = false;
        modules.runtime.setSummaryStatus(statusEl, feedbackMessage, "success");
      } else {
        statusEl.hidden = true;
      }
    }
  }

  async function openRunningHubInviteUrl(url, label, statusEl, preMessage = "") {
    const runtime = modules.runtime;
    try {
      if (runtime.isPluginRuntime()) {
        const result = await runtime.callHost(
          "shell.openExternal",
          [url, `将使用系统默认浏览器打开 ${label}。`],
          { timeoutMs: 15000 }
        );
        if (!result?.ok) throw new Error("请检查系统默认浏览器设置");
      } else {
        global.open(url, "_blank", "noopener");
      }
      if (statusEl && preMessage) {
        statusEl.hidden = false;
        runtime.setSummaryStatus(statusEl, preMessage, "success");
      }
    } catch (error) {
      if (statusEl) {
        statusEl.hidden = false;
        runtime.setSummaryStatus(
          statusEl,
          `${preMessage ? `${preMessage} ` : ""}${pickText("打开网页失败：", "Failed to open page: ")}${error.message}`,
          "warn"
        );
      }
    }
  }

  function getSelectedGrsRegion() {
    const activeButton = document.querySelector("[data-grs-region].is-active");
    const stored = modules.state.state.thirdPartySettings && modules.state.state.thirdPartySettings.grs
      ? modules.state.state.thirdPartySettings.grs
      : modules.state.DEFAULT_THIRD_PARTY_SETTINGS.grs;
    return modules.state.normalizeGrsRegion(
      activeButton ? activeButton.getAttribute("data-grs-region") : stored.region,
      stored.apiUrl
    );
  }

  function renderGrsRegionControl(region = getSelectedGrsRegion()) {
    const normalized = modules.state.normalizeGrsRegion(region);
    document.querySelectorAll("[data-grs-region]").forEach((button) => {
      const isActive = modules.state.normalizeGrsRegion(button.getAttribute("data-grs-region")) === normalized;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
  }

  function renderApiProfileControls() {
    const runtime = modules.runtime;
    const profilesSection = runtime.getById("apiProfilesSection");
    const filterBar = runtime.getById("apiProfileFilterBar");
    const activeNotice = runtime.getById("apiFilteredActiveNotice");
    const listEl = runtime.getById("apiProfileList");
    const editorEl = runtime.getById("apiProfileEditor");
    const editorTitle = runtime.getById("apiEditorTitle");
    const editorIntro = runtime.getById("apiEditorIntro");
    const addButton = runtime.getById("btnNewApiProfile");
    const cancelTopButton = runtime.getById("btnCancelApiProfileTop");
    const cancelBottomButton = runtime.getById("btnCancelApiProfile");
    const saveButton = runtime.getById("btnSaveSettings");

    const allProfiles = modules.state.normalizeApiProfileList(modules.state.state.apiProfiles);
    const active = getActiveApiProfile();

    if (allProfiles.length === 0) {
      apiProfileUiState.editorMode = "create";
      apiProfileUiState.editingProfileId = "";
      apiProfileUiState.confirmDeleteId = "";
    } else if (
      apiProfileUiState.editorMode === "edit" &&
      !allProfiles.some((item) => String(item.id) === String(apiProfileUiState.editingProfileId))
    ) {
      apiProfileUiState.editorMode = "closed";
      apiProfileUiState.editingProfileId = "";
    }

    const isEditing = allProfiles.length === 0 || apiProfileUiState.editorMode !== "closed";
    const isFirstSetup = allProfiles.length === 0;
    const isEditMode = apiProfileUiState.editorMode === "edit";
    const editingProfile = isEditMode
      ? allProfiles.find((item) => String(item.id) === String(apiProfileUiState.editingProfileId)) || null
      : null;

    if (profilesSection) profilesSection.hidden = isEditing || allProfiles.length === 0;
    if (editorEl) editorEl.hidden = !isEditing;
    if (addButton) addButton.hidden = isEditing;

    if (!isEditing && allProfiles.length > 0) {
      const cnCount = allProfiles.filter((item) => item.region === modules.state.RUNNINGHUB_REGIONS.CN).length;
      const globalCount = allProfiles.filter((item) => item.region === modules.state.RUNNINGHUB_REGIONS.GLOBAL).length;
      const counts = { all: allProfiles.length, cn: cnCount, global: globalCount };

      if (filterBar) {
        filterBar.querySelectorAll("[data-api-filter]").forEach((button) => {
          const filter = button.getAttribute("data-api-filter") || "all";
          const selected = filter === apiProfileUiState.filterRegion;
          button.classList.toggle("is-active", selected);
          button.setAttribute("aria-pressed", selected ? "true" : "false");
          const countEl = button.querySelector("[data-api-count]");
          if (countEl) countEl.textContent = String(counts[filter] ?? 0);
        });
      }

      const filtered = apiProfileUiState.filterRegion === "all"
        ? allProfiles
        : allProfiles.filter((item) => item.region === apiProfileUiState.filterRegion);

      if (activeNotice) {
        if (apiProfileUiState.filterRegion !== "all" && active && active.region !== apiProfileUiState.filterRegion) {
          const activeMeta = getApiRegionMeta(active.region);
          activeNotice.textContent = tKey(
            "settings.api.filteredActiveNotice",
            `当前正在使用：${active.name}（${activeMeta.badgeLabel}）`,
            { name: active.name, region: activeMeta.badgeLabel }
          );
          activeNotice.hidden = false;
        } else {
          activeNotice.hidden = true;
        }
      }

      if (listEl) {
        if (!filtered.length) {
          const targetRegion = apiProfileUiState.filterRegion === "global"
            ? modules.state.RUNNINGHUB_REGIONS.GLOBAL
            : modules.state.RUNNINGHUB_REGIONS.CN;
          const regionMeta = getApiRegionMeta(targetRegion);
          const emptyHint = tKey("settings.api.emptyRegionHint", "当前区域暂无已保存的 API 档案。");
          const addRegionText = tKey(
            "settings.api.addRegionProfile",
            `+ 新增${regionMeta.fullLabel} API`,
            { region: regionMeta.fullLabel }
          );
          listEl.innerHTML = html`
            <div class="api-profile-empty-box">
              <span>${emptyHint}</span>
              <button class="mini-btn" type="button" data-api-action="create-in-region" data-api-region="${targetRegion}">${addRegionText}</button>
            </div>
          `;
        } else {
          const activeBadgeText = tKey("settings.api.activeBadge", "使用中");
          const editTitle = tKey("settings.api.editProfileTitle", "编辑档案");
          const deleteTitle = tKey("settings.api.deleteProfileTitle", "删除档案");
          const confirmBtnText = tKey("settings.api.confirmDeleteBtn", "确认删除");
          const cancelBtnText = tKey("settings.api.cancelDeleteBtn", "取消");

          listEl.innerHTML = filtered
            .map((profile) => {
              const isActive = Boolean(active && String(profile.id) === String(active.id));
              const isConfirming = String(apiProfileUiState.confirmDeleteId) === String(profile.id);
              const meta = getApiRegionMeta(profile.region);
              const confirmPrompt = tKey(
                "settings.api.confirmDeleteTitle",
                `确认删除「${profile.name}」？`,
                { name: profile.name }
              );
              const activeBadgeMarkup = isActive
                ? html`<span class="api-active-pill">${activeBadgeText}</span>`
                : "";
              const confirmMarkup = isConfirming
                ? html`
                    <div class="api-profile-delete-confirm">
                      <span>${confirmPrompt}</span>
                      <div class="api-profile-delete-actions">
                        <button class="mini-btn" type="button" data-api-action="delete-cancel">${cancelBtnText}</button>
                        <button class="mini-btn api-confirm-danger-btn" type="button" data-api-action="delete-confirm" data-api-profile-id="${profile.id}">${confirmBtnText}</button>
                      </div>
                    </div>
                  `
                : "";
              return `
                <div class="api-profile-card ${isActive ? "is-active" : ""} ${isConfirming ? "is-confirming-delete" : ""}" role="listitem">
                  <div class="api-profile-card-row">
                    <button class="api-profile-card-main" type="button" data-api-action="select" data-api-profile-id="${modules.runtime.escapeHtml(profile.id)}" aria-pressed="${isActive ? "true" : "false"}">
                      <span class="api-profile-radio" aria-hidden="true"></span>
                      <span class="api-profile-info">
                        <span class="api-profile-top">
                          <span class="api-profile-name" title="${modules.runtime.escapeHtml(profile.name)}">${modules.runtime.escapeHtml(profile.name)}</span>
                          <span class="api-region-pill ${meta.cls}">${modules.runtime.escapeHtml(meta.badgeLabel)}</span>
                          ${activeBadgeMarkup}
                        </span>
                        <span class="api-profile-key">${modules.runtime.escapeHtml(maskApiKey(profile.apiKey))}</span>
                      </span>
                    </button>
                    <div class="api-profile-card-actions">
                      <button class="api-icon-btn" type="button" data-api-action="edit" data-api-profile-id="${modules.runtime.escapeHtml(profile.id)}" title="${modules.runtime.escapeHtml(editTitle)}" aria-label="${modules.runtime.escapeHtml(editTitle)}">
                        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.6 2.4a1.6 1.6 0 0 1 2.2 2.2L6.2 12.2l-3.1.8.8-3.1 7.7-7.5Z"/></svg>
                      </button>
                      <button class="api-icon-btn is-danger" type="button" data-api-action="delete-ask" data-api-profile-id="${modules.runtime.escapeHtml(profile.id)}" title="${modules.runtime.escapeHtml(deleteTitle)}" aria-label="${modules.runtime.escapeHtml(deleteTitle)}">
                        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3h4v1.5M5 4.5l.6 8.3a1 1 0 0 0 1 .9h2.8a1 1 0 0 0 1-.9L11 4.5"/></svg>
                      </button>
                    </div>
                  </div>
                  ${confirmMarkup}
                </div>
              `;
            })
            .join("");
        }
      }
    }

    if (isEditing) {
      if (editorTitle) {
        editorTitle.textContent = isFirstSetup
          ? tKey("settings.api.editorTitleFirst", "配置 RunningHub API")
          : isEditMode && editingProfile
            ? tKey("settings.api.editorTitleEdit", `编辑档案：${editingProfile.name}`, { name: editingProfile.name })
            : tKey("settings.api.editorTitleCreate", "新增 API 档案");
      }
      if (editorIntro) editorIntro.hidden = isEditMode;
      if (cancelTopButton) cancelTopButton.hidden = isFirstSetup;
      if (cancelBottomButton) cancelBottomButton.hidden = isFirstSetup;
      if (saveButton) {
        saveButton.textContent = isEditMode
          ? tKey("settings.api.saveChanges", "保存修改")
          : tKey("settings.api.saveAndUse", "保存并启用");
      }
      renderRunningHubRegionControl(apiProfileUiState.draftRegion);
    } else {
      renderRunningHubInviteCard(getCurrentRunningHubRegion());
    }
  }

  function openApiProfileEditor(options = {}) {
    const runtime = modules.runtime;
    const allProfiles = modules.state.normalizeApiProfileList(modules.state.state.apiProfiles);
    const mode = options.mode === "edit" ? "edit" : "create";
    const keyInput = runtime.getById("settingsApiKeyInput");
    const nameInput = runtime.getById("settingsApiProfileNameInput");

    apiProfileUiState.confirmDeleteId = "";
    setApiKeyVisibility(false);

    if (mode === "edit") {
      const target = allProfiles.find((item) => String(item.id) === String(options.profileId || ""));
      if (!target) return false;
      apiProfileUiState.editorMode = "edit";
      apiProfileUiState.editingProfileId = target.id;
      apiProfileUiState.draftRegion = target.region;
      if (keyInput) keyInput.value = target.apiKey || "";
      if (nameInput) nameInput.value = target.name || "";
    } else {
      apiProfileUiState.editorMode = "create";
      apiProfileUiState.editingProfileId = "";
      const fallbackRegion = apiProfileUiState.filterRegion !== "all"
        ? apiProfileUiState.filterRegion
        : getCurrentRunningHubRegion();
      apiProfileUiState.draftRegion = modules.state.normalizeRunningHubRegion(options.region || fallbackRegion);
      if (keyInput) keyInput.value = "";
      if (nameInput) nameInput.value = "";
    }

    renderApiProfileControls();
    if (options.focus !== false) {
      const focusTarget = mode === "edit" ? nameInput || keyInput : keyInput;
      if (focusTarget && typeof focusTarget.focus === "function") focusTarget.focus();
    }
    return true;
  }

  function closeApiProfileEditor() {
    const allProfiles = modules.state.normalizeApiProfileList(modules.state.state.apiProfiles);
    apiProfileUiState.confirmDeleteId = "";
    setApiKeyVisibility(false);
    if (allProfiles.length === 0) {
      apiProfileUiState.editorMode = "create";
      apiProfileUiState.editingProfileId = "";
    } else {
      apiProfileUiState.editorMode = "closed";
      apiProfileUiState.editingProfileId = "";
      apiProfileUiState.draftRegion = getCurrentRunningHubRegion();
    }
    renderApiProfileControls();
  }

  function positionWorkspaceApiSwitcher() {
    const button = modules.runtime.getById("accountRunningHubRegion");
    const popover = modules.runtime.getById("workspaceApiSwitcherPopover");
    if (!button || !popover || !button.getBoundingClientRect) return;
    const buttonRect = button.getBoundingClientRect();
    const popoverRect = popover.getBoundingClientRect();
    const width = popoverRect.width || 272;
    const height = popoverRect.height || 200;
    const margin = 8;
    const left = Math.max(margin, Math.min(global.innerWidth - width - margin, buttonRect.left));
    const preferredTop = buttonRect.bottom + 6;
    const top = preferredTop + height + margin <= global.innerHeight
      ? preferredTop
      : Math.max(margin, buttonRect.top - height - 6);
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function renderWorkspaceApiSwitcherPopover() {
    const runtime = modules.runtime;
    const listEl = runtime.getById("workspaceApiSwitcherList");
    const countEl = runtime.getById("workspaceApiSwitcherCount");
    const addBtn = runtime.getById("btnSwitcherAddApi");
    const manageBtn = runtime.getById("btnSwitcherManageApi");
    if (!listEl) return;

    const allProfiles = modules.state.normalizeApiProfileList(modules.state.state.apiProfiles);
    const active = getActiveApiProfile();
    if (countEl) countEl.textContent = String(allProfiles.length);

    if (!allProfiles.length) {
      const emptyText = tKey("workspace.account.switcherEmpty", "尚未保存 RunningHub API 档案");
      listEl.innerHTML = html`<div class="api-switcher-empty">${emptyText}</div>`;
      if (addBtn) addBtn.textContent = tKey("workspace.account.switcherAddFirst", "+ 添加 RunningHub API");
      if (manageBtn) manageBtn.hidden = true;
      return;
    }

    if (addBtn) addBtn.textContent = tKey("workspace.account.switcherAdd", "+ 新增 API");
    if (manageBtn) manageBtn.hidden = false;

    const activeBadgeText = tKey("settings.api.activeBadge", "使用中");
    listEl.innerHTML = allProfiles
      .map((profile) => {
        const isActive = Boolean(active && String(profile.id) === String(active.id));
        const meta = getApiRegionMeta(profile.region);
        const activeTag = isActive ? html`<span class="api-active-pill">${activeBadgeText}</span>` : "";
        return `
          <button class="api-switcher-item ${isActive ? "is-active" : ""}" type="button" role="listitem" data-switcher-profile-id="${modules.runtime.escapeHtml(profile.id)}" aria-pressed="${isActive ? "true" : "false"}">
            <span class="api-switcher-item-dot" aria-hidden="true"></span>
            <span class="api-switcher-item-body">
              <span class="api-switcher-item-top">
                <span class="api-switcher-item-name" title="${modules.runtime.escapeHtml(profile.name)}">${modules.runtime.escapeHtml(profile.name)}</span>
                <span class="api-region-pill ${meta.cls}">${modules.runtime.escapeHtml(meta.badgeLabel)}</span>
                ${activeTag}
              </span>
              <span class="api-switcher-item-key">${modules.runtime.escapeHtml(maskApiKey(profile.apiKey))}</span>
            </span>
          </button>
        `;
      })
      .join("");
  }

  function openWorkspaceApiSwitcher() {
    const popover = modules.runtime.getById("workspaceApiSwitcherPopover");
    const button = modules.runtime.getById("accountRunningHubRegion");
    if (!popover || !button || button.hidden) return;
    if (document.body && popover.parentNode !== document.body && typeof document.body.appendChild === "function") {
      document.body.appendChild(popover);
    }
    if (apiSwitcherState.closeTimer) {
      global.clearTimeout(apiSwitcherState.closeTimer);
      apiSwitcherState.closeTimer = 0;
    }
    renderWorkspaceApiSwitcherPopover();
    popover.hidden = false;
    popover.classList.remove("is-closing");
    positionWorkspaceApiSwitcher();
    popover.classList.add("is-open");
    apiSwitcherState.open = true;
    button.setAttribute("aria-expanded", "true");
  }

  function closeWorkspaceApiSwitcher() {
    const popover = modules.runtime.getById("workspaceApiSwitcherPopover");
    const button = modules.runtime.getById("accountRunningHubRegion");
    if (button) button.setAttribute("aria-expanded", "false");
    if (!popover || popover.hidden) {
      apiSwitcherState.open = false;
      return;
    }
    popover.classList.remove("is-open");
    popover.classList.add("is-closing");
    apiSwitcherState.open = false;
    if (apiSwitcherState.closeTimer) global.clearTimeout(apiSwitcherState.closeTimer);
    apiSwitcherState.closeTimer = global.setTimeout(() => {
      popover.classList.remove("is-closing");
      popover.hidden = true;
      apiSwitcherState.closeTimer = 0;
    }, API_SWITCHER_CLOSE_MS);
  }

  function toggleWorkspaceApiSwitcher() {
    if (apiSwitcherState.open) closeWorkspaceApiSwitcher();
    else openWorkspaceApiSwitcher();
  }

  function fillThirdPartyModelSelect(models, selected) {
    const select = modules.runtime.getById("thirdPartyGrsDefaultModelInput");
    if (!select) return;
    const list = Array.isArray(models) && models.length ? models : modules.state.DEFAULT_THIRD_PARTY_SETTINGS.grs.imageModels;
    const value = String(selected || list[0] || "").trim();
    select.innerHTML = list
      .map((model) => renderOption(String(model), modules.state.getGrsImageModelLabel(model), String(model) === value))
      .join("");
    if (value && !list.includes(value)) {
      select.insertAdjacentHTML("afterbegin", renderOption(value, value, true));
    }
  }

  function fillThirdPartyChatModelSelect(models, selected, fallbackModels = []) {
    const select = modules.runtime.getById("thirdPartyGrsChatModelInput");
    if (!select) return;
    const source = Array.isArray(models) && models.length
      ? models
      : (Array.isArray(fallbackModels) && fallbackModels.length ? fallbackModels : modules.state.GRS_CHAT_MODEL_IDS);
    const value = String(selected || source[0] || "").trim();
    const options = source.includes(value) || !value ? source : [value, ...source];
    select.innerHTML = options
      .map((model) => renderOption(model, model, model === value))
      .join("");
  }

  function fillThirdPartyCapabilitySelects(model, selectedAspectRatio, selectedResolution) {
    const capabilities = modules.state.getThirdPartyModelCapabilities(model, "grs");
    const ratioSelect = modules.runtime.getById("thirdPartyGrsDefaultRatioInput");
    const resolutionSelect = modules.runtime.getById("thirdPartyGrsDefaultResolutionInput");
    const ratio = capabilities.aspectRatios.includes(String(selectedAspectRatio || ""))
      ? String(selectedAspectRatio)
      : capabilities.defaultAspectRatio;
    const resolution = capabilities.resolutions.includes(String(selectedResolution || ""))
      ? String(selectedResolution)
      : capabilities.defaultResolution;
    if (ratioSelect) {
      ratioSelect.innerHTML = capabilities.aspectRatios
        .map((value) => renderOption(value, value, value === ratio))
        .join("");
    }
    if (resolutionSelect) {
      resolutionSelect.innerHTML = capabilities.resolutions
        .map((value) => renderOption(value, value, value === resolution))
        .join("");
    }
  }

  function getSelectedThirdPartyProvider() {
    const activeButton = document.querySelector("[data-third-party-provider].is-active");
    return String(activeButton && activeButton.getAttribute("data-third-party-provider") || "grs") === "gemini" ? "gemini" : "grs";
  }

  function getSelectedGeminiChannel() {
    const activeButton = document.querySelector("[data-gemini-channel].is-active");
    const stored = modules.state.state.thirdPartySettings?.gemini?.channelId;
    return modules.state.normalizeGeminiChannelId(activeButton ? activeButton.getAttribute("data-gemini-channel") : stored);
  }

  function renderThirdPartyProviderControls(provider, channelId) {
    const normalizedProvider = String(provider || "") === "gemini" ? "gemini" : "grs";
    const normalizedChannel = modules.state.normalizeGeminiChannelId(channelId);
    document.querySelectorAll("[data-third-party-provider]").forEach((button) => {
      const isActive = button.getAttribute("data-third-party-provider") === normalizedProvider;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
    document.querySelectorAll("[data-gemini-channel]").forEach((button) => {
      const isActive = modules.state.normalizeGeminiChannelId(button.getAttribute("data-gemini-channel")) === normalizedChannel;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
    const grsGroup = modules.runtime.getById("thirdPartyGrsSettingsGroup");
    const geminiGroup = modules.runtime.getById("thirdPartyGeminiSettingsGroup");
    if (grsGroup) grsGroup.hidden = normalizedProvider !== "grs";
    if (geminiGroup) geminiGroup.hidden = normalizedProvider !== "gemini";
    const accountActions = modules.runtime.getById("newApiAccountActions");
    if (accountActions) {
      accountActions.hidden = !getThirdPartyAccountPages(normalizedChannel);
      const status = modules.runtime.getById("newApiAccountLinkStatus");
      if (status && accountActions.dataset.channel !== normalizedChannel) status.hidden = true;
      accountActions.dataset.channel = normalizedChannel;
    }
  }

  function fillGeminiModelSelect(selectId, models, selected, fallbackModels = []) {
    const select = modules.runtime.getById(selectId);
    if (!select) return;
    const list = Array.isArray(models) && models.length
      ? models
      : (Array.isArray(fallbackModels) ? fallbackModels : modules.state.GEMINI_IMAGE_MODEL_IDS);
    if (!list.length) {
      select.innerHTML = '<option value="">请先刷新模型列表</option>';
      return;
    }
    const value = String(selected || list[0] || "").trim();
    const options = list.includes(value) || !value ? list : [value, ...list];
    select.innerHTML = options
      .map((model) => {
        const label = String(model) === "midjourney" ? "Midjourney" : String(model);
        return renderOption(String(model), label, String(model) === value);
      })
      .join("");
  }

  function fillGeminiCapabilitySelects(model, selectedAspectRatio, selectedResolution, channelId = "") {
    const ratioSelect = modules.runtime.getById("thirdPartyGeminiDefaultRatioInput");
    const resolutionSelect = modules.runtime.getById("thirdPartyGeminiDefaultResolutionInput");
    const capabilities = modules.state.getThirdPartyModelCapabilities(model, "gemini", { channelId });
    const ratios = Array.isArray(capabilities.aspectRatios) && capabilities.aspectRatios.length
      ? capabilities.aspectRatios
      : modules.state.GEMINI_ASPECT_RATIOS;
    const resolutions = Array.isArray(capabilities.resolutions) && capabilities.resolutions.length
      ? capabilities.resolutions
      : modules.state.GEMINI_RESOLUTIONS;
    const ratio = ratios.includes(String(selectedAspectRatio || "")) ? String(selectedAspectRatio) : capabilities.defaultAspectRatio;
    const resolution = resolutions.includes(String(selectedResolution || "").toUpperCase())
      ? String(selectedResolution).toUpperCase()
      : "1K";
    if (ratioSelect) {
      ratioSelect.innerHTML = ratios
        .map((value) => renderOption(value, value, value === ratio))
        .join("");
    }
    if (resolutionSelect) {
      resolutionSelect.disabled = capabilities.midjourneyProtocol === "newapi-openai-images";
      if (resolutionSelect.disabled) {
        resolutionSelect.innerHTML = '<option value="">请在工作台选择标准或 HD</option>';
        return;
      }
      resolutionSelect.innerHTML = resolutions
        .map((value) => renderOption(value, value, value === resolution))
        .join("");
    }
  }

  function fillMomoEndpointSelect(currentApiUrl) {
    const select = modules.runtime.getById("thirdPartyMomoEndpointInput");
    if (!select) return;
    const endpoints = modules.state.MOMO_SERVICE_ENDPOINTS;
    const current = modules.state.normalizeMomoEndpoint(currentApiUrl);
    select.innerHTML = endpoints
      .map((ep) => renderOption(ep.url, ep.label, ep.url === current))
      .join("");
  }

  function getSelectedMomoEndpoint() {
    const select = modules.runtime.getById("thirdPartyMomoEndpointInput");
    const value = String(select && select.value || "").trim().replace(/\/+$/, "");
    return modules.state.normalizeMomoEndpoint(value);
  }

  function renderMomoEndpointControls(channelId, currentApiUrl) {
    const group = modules.runtime.getById("thirdPartyMomoEndpointGroup");
    if (!group) return;
    const visible = channelId === "momo";
    group.hidden = !visible;
    if (visible) fillMomoEndpointSelect(currentApiUrl);
  }

  function renderCustomNewApiControls(channelId, currentApiUrl, currentApiFormat = "auto") {
    const group = modules.runtime.getById("thirdPartyCustomNewApiGroup");
    const input = modules.runtime.getById("thirdPartyCustomNewApiUrlInput");
    const formatSelect = modules.runtime.getById("thirdPartyCustomApiFormatInput");
    const visible = channelId === "custom";
    if (group) group.hidden = !visible;
    if (input) input.value = visible ? String(currentApiUrl || "") : "";
    if (formatSelect) {
      formatSelect.value = visible ? modules.state.normalizeCustomApiFormat(currentApiFormat) : "auto";
    }
  }

  function fillGeminiSettingsForm(gemini) {
    const active = gemini.channels?.[gemini.channelId] || gemini;
    const modelDefaults = modules.state.getGeminiChannelModelDefaults(gemini.channelId);
    renderCustomNewApiControls(gemini.channelId, active.apiUrl, active.apiFormat);
    if (modules.runtime.getById("thirdPartyGeminiApiKeyInput")) {
      modules.runtime.getById("thirdPartyGeminiApiKeyInput").value = active.apiKey || "";
    }
    fillGeminiModelSelect("thirdPartyGeminiDefaultModelInput", active.imageModels, active.selectedModel, modelDefaults.imageModels);
    fillGeminiModelSelect("thirdPartyGeminiChatModelInput", active.chatModels, active.chatModel, modelDefaults.chatModels);
    fillGeminiCapabilitySelects(active.selectedModel, active.aspectRatio, active.resolution, gemini.channelId);
    renderMomoEndpointControls(gemini.channelId, active.apiUrl);
  }

  function refreshThirdPartyWorkspacePreview() {
    if (!modules.state.isThirdPartyApp(modules.state.state.currentApp)) return;
    const app = modules.state.getThirdPartyApp();
    const descriptor = modules.state.getThirdPartyProviderDescriptor();
    const config = descriptor.config;
    modules.state.state.formValues = {
      ...modules.state.getThirdPartyFormValues(app),
      model: config.selectedModel || config.imageModels?.[0] || "",
      aspectRatio: config.aspectRatio || "auto",
      resolution: config.resolution || "1K"
    };
    modules.state.state.currentApp = app;
    if (modules.workspace && typeof modules.workspace.updateThirdPartyDynamicOptions === "function") {
      modules.workspace.updateThirdPartyDynamicOptions(modules.state.state.formValues.model);
    }
    if (modules.workspace && typeof modules.workspace.renderWorkspace === "function") modules.workspace.renderWorkspace();
    if (modules.apps && typeof modules.apps.renderAppPickerList === "function") modules.apps.renderAppPickerList();
  }

  function fillThirdPartySettingsForm(settings) {
    const normalized = modules.state.normalizeThirdPartySettings(settings);
    const grs = normalized.grs;
    renderThirdPartyProviderControls(normalized.provider, normalized.gemini.channelId);
    renderGrsRegionControl(grs.region);
    if (modules.runtime.getById("thirdPartyGrsApiKeyInput")) modules.runtime.getById("thirdPartyGrsApiKeyInput").value = grs.apiKey || "";
    fillThirdPartyModelSelect(grs.imageModels, grs.selectedModel);
    fillThirdPartyChatModelSelect(grs.chatModels, grs.chatModel, modules.state.GRS_CHAT_MODEL_IDS);
    fillThirdPartyCapabilitySelects(grs.selectedModel, grs.aspectRatio, grs.resolution);
    fillGeminiSettingsForm(normalized.gemini);
    const statusEl = modules.runtime.getById("thirdPartyStatusSummary");
    renderMomoEndpointControls(normalized.gemini.channelId, normalized.gemini.apiUrl);
    const descriptor = modules.state.getThirdPartyProviderDescriptor(normalized);
    const hasApiKey = Boolean(String(descriptor.config.apiKey || "").trim());
    const hasApiUrl = descriptor.id !== "gemini" || Boolean(String(descriptor.config.apiUrl || "").trim());
    modules.runtime.setSummaryStatus(
      statusEl,
      hasApiKey && hasApiUrl
        ? `${descriptor.label} 已配置 · ${descriptor.config.selectedModel || "请刷新模型列表"}`
        : !hasApiUrl
          ? `${descriptor.label} 尚未配置服务地址`
          : `${descriptor.label} 尚未配置 API Key`,
      hasApiKey && hasApiUrl ? "success" : "warn"
    );
  }

  function readThirdPartySettingsForm() {
    const current = modules.state.normalizeThirdPartySettings(modules.state.state.thirdPartySettings);
    const channelId = getSelectedGeminiChannel();
    const modelDefaults = modules.state.getGeminiChannelModelDefaults(channelId);
    const momoApiUrl = channelId === "momo" ? getSelectedMomoEndpoint() : undefined;
    const customApiUrl = channelId === "custom"
      ? modules.runtime.getById("thirdPartyCustomNewApiUrlInput")?.value || ""
      : undefined;
    const customApiFormat = channelId === "custom"
      ? modules.state.normalizeCustomApiFormat(modules.runtime.getById("thirdPartyCustomApiFormatInput")?.value)
      : channelId === "google"
        ? "gemini"
        : "auto";
    const activeGemini = {
      ...(current.gemini.channels?.[channelId] || {}),
      apiUrl: channelId === "momo"
        ? momoApiUrl
        : channelId === "custom"
          ? customApiUrl
          : current.gemini.channels?.[channelId]?.apiUrl,
      apiFormat: customApiFormat,
      apiKey: modules.runtime.getById("thirdPartyGeminiApiKeyInput")?.value || "",
      selectedModel: modules.runtime.getById("thirdPartyGeminiDefaultModelInput")?.value || "",
      imageModels: current.gemini.channels?.[channelId]?.imageModels || current.gemini.imageModels || modelDefaults.imageModels,
      chatModels: current.gemini.channels?.[channelId]?.chatModels || modelDefaults.chatModels,
      chatModel: modules.runtime.getById("thirdPartyGeminiChatModelInput")?.value || "",
      aspectRatio: modules.runtime.getById("thirdPartyGeminiDefaultRatioInput")?.value || "",
      resolution: modules.runtime.getById("thirdPartyGeminiDefaultResolutionInput")?.value || ""
    };
    return modules.state.normalizeThirdPartySettings({
      provider: getSelectedThirdPartyProvider(),
      grs: {
        region: getSelectedGrsRegion(),
        apiKey: modules.runtime.getById("thirdPartyGrsApiKeyInput")?.value || "",
        imageModels: modules.state.state.thirdPartySettings?.grs?.imageModels || modules.state.GRS_IMAGE_MODEL_IDS,
        chatModels: modules.state.state.thirdPartySettings?.grs?.chatModels || modules.state.GRS_CHAT_MODEL_IDS,
        chatModel: modules.runtime.getById("thirdPartyGrsChatModelInput")?.value || "",
        selectedModel: modules.runtime.getById("thirdPartyGrsDefaultModelInput")?.value || "",
        aspectRatio: modules.runtime.getById("thirdPartyGrsDefaultRatioInput")?.value || "",
        resolution: modules.runtime.getById("thirdPartyGrsDefaultResolutionInput")?.value || ""
      },
      gemini: {
        ...current.gemini,
        channelId,
        channels: {
          ...current.gemini.channels,
          [channelId]: activeGemini
        }
      }
    });
  }

  const DARK_THEME_TOKENS = {
    "--border": "rgba(169, 194, 214, 0.14)",
    "--border-strong": "rgba(169, 194, 214, 0.26)",
    "--text": "#d8e5f0",
    "--text-strong": "#f6fbf8",
    "--muted": "#9eb0bf",
    "--muted-soft": "#8092a3"
  };

  const THEME_STYLE_LABELS = {
    business: "简洁商务",
    flat: "平面风",
    pixel: "像素风",
    cyberpunk: "赛博朋克",
    glass: "玻璃风",
    cream: "奶油风"
  };

  const THEME_STYLE_TOKENS = {
    business: {
      "--chrome-border-width": "1px",
      "--chrome-shadow": "0 2px 8px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.04)",
      "--control-radius": "4px",
      "--control-border-width": "1px",
      "--control-shadow-offset": "0 1px 0",
      "--control-sheen": "linear-gradient(180deg, rgba(255, 255, 255, 0.055), rgba(255, 255, 255, 0) 55%)",
      "--control-hover-transform": "translateY(-0.5px)",
      "--control-hover-shadow-offset": "0 2px 0",
      "--control-active-transform": "translateY(1px)",
      "--control-active-shadow-offset": "0 0 0",
      "--control-disabled-shadow": "none",
      "--nav-radius": "5px",
      "--nav-tab-radius": "4px",
      "--layout-gap": "5px",
      "--workspace-section-gap": "8px",
      "--surface-card-padding": "7px 9px",
      "--surface-card-decoration": "none",
      "--joined-card-radius": "5px",
      "--field-radius": "4px",
      "--field-border-width": "1px",
      "--field-shadow": "inset 0 1px 2px rgba(0, 0, 0, 0.22)",
      "--field-focus-transform": "none",
      "--field-focus-shadow": "0 0 0 2px var(--accent-soft)",
      "--workspace-card-gap": "7px",
      "--workspace-card-padding": "9px 10px",
      "--workspace-card-radius": "6px",
      "--workspace-card-border": "1px solid var(--border-strong)",
      "--workspace-card-background": "rgba(var(--surface-rgb), var(--surface-alpha))",
      "--workspace-card-shadow": "inset 0 1px 0 rgba(255, 255, 255, 0.035), 0 2px 8px rgba(0, 0, 0, 0.16)",
      "--item-border-width": "1px",
      "--item-shadow": "none",
      "--item-hover-transform": "none",
      "--item-hover-shadow": "none",
      "--radius-xl": "6px",
      "--radius-lg": "5px",
      "--radius-md": "4px",
      "--radius-sm": "3px"
    },
    flat: {
      "--chrome-border-width": "1px",
      "--chrome-shadow": "none",
      "--control-radius": "2px",
      "--control-border-width": "1.5px",
      "--control-shadow-offset": "0 0 0",
      "--control-sheen": "none",
      "--control-hover-transform": "none",
      "--control-hover-shadow-offset": "0 0 0",
      "--control-active-transform": "scale(0.985)",
      "--control-active-shadow-offset": "0 0 0",
      "--control-disabled-shadow": "none",
      "--nav-radius": "0px",
      "--nav-tab-radius": "0px",
      "--layout-gap": "6px",
      "--workspace-section-gap": "8px",
      "--surface-card-padding": "8px 10px",
      "--surface-card-decoration": "none",
      "--joined-card-radius": "2px",
      "--field-radius": "2px",
      "--field-border-width": "1.5px",
      "--field-shadow": "none",
      "--field-focus-transform": "none",
      "--field-focus-shadow": "0 0 0 1px var(--accent)",
      "--workspace-card-gap": "8px",
      "--workspace-card-padding": "10px 11px",
      "--workspace-card-radius": "2px",
      "--workspace-card-border": "1px solid var(--border-strong)",
      "--workspace-card-background": "rgb(var(--surface-rgb))",
      "--workspace-card-shadow": "none",
      "--item-border-width": "1px",
      "--item-shadow": "none",
      "--item-hover-transform": "none",
      "--item-hover-shadow": "none",
      "--radius-xl": "2px",
      "--radius-lg": "2px",
      "--radius-md": "2px",
      "--radius-sm": "1px"
    },
    pixel: {
      "--chrome-border-width": "2px",
      "--chrome-shadow": "3px 3px 0 rgba(0, 0, 0, 0.82)",
      "--control-radius": "0px",
      "--control-border-width": "2px",
      "--control-shadow-offset": "2px 2px 0",
      "--control-sheen": "none",
      "--control-hover-transform": "translate(-1px, -1px)",
      "--control-hover-shadow-offset": "3px 3px 0",
      "--control-active-transform": "translate(2px, 2px)",
      "--control-active-shadow-offset": "0 0 0",
      "--control-disabled-shadow": "1px 1px 0 rgba(0, 0, 0, 0.55)",
      "--nav-radius": "0px",
      "--nav-tab-radius": "0px",
      "--layout-gap": "7px",
      "--workspace-section-gap": "9px",
      "--surface-card-padding": "8px 10px",
      "--surface-card-decoration": "none",
      "--joined-card-radius": "0px",
      "--field-radius": "0px",
      "--field-border-width": "2px",
      "--field-shadow": "inset 2px 2px 0 rgba(0, 0, 0, 0.48), inset -1px -1px 0 rgba(255, 255, 255, 0.14)",
      "--field-focus-transform": "none",
      "--field-focus-shadow": "0 0 0 2px var(--accent), inset 2px 2px 0 rgba(0, 0, 0, 0.45)",
      "--workspace-card-gap": "8px",
      "--workspace-card-padding": "9px 10px",
      "--workspace-card-radius": "0px",
      "--workspace-card-border": "2px solid var(--control-edge)",
      "--workspace-card-background": "rgb(var(--surface-rgb))",
      "--workspace-card-shadow": "inset 2px 2px 0 rgba(255, 255, 255, 0.16), inset -2px -2px 0 rgba(0, 0, 0, 0.42), 3px 3px 0 rgba(0, 0, 0, 0.78)",
      "--item-border-width": "2px",
      "--item-shadow": "inset 1px 1px 0 rgba(255, 255, 255, 0.14), 2px 2px 0 rgba(0, 0, 0, 0.65)",
      "--item-hover-transform": "translate(-1px, -1px)",
      "--item-hover-shadow": "3px 3px 0 var(--accent)",
      "--radius-xl": "0px",
      "--radius-lg": "0px",
      "--radius-md": "0px",
      "--radius-sm": "0px"
    },
    cyberpunk: {
      "--chrome-border-width": "1px",
      "--chrome-shadow": "0 0 18px var(--accent-soft), inset 0 1px 0 var(--accent)",
      "--control-radius": "1px",
      "--control-border-width": "1px",
      "--control-shadow-offset": "0 0 0",
      "--control-sheen": "repeating-linear-gradient(-45deg, rgba(255, 255, 255, 0.06) 0 3px, transparent 3px 8px)",
      "--control-hover-transform": "translateY(-1px)",
      "--control-hover-shadow-offset": "0 0 14px",
      "--control-active-transform": "translateY(1px)",
      "--control-active-shadow-offset": "0 0 6px",
      "--control-disabled-shadow": "none",
      "--nav-radius": "1px",
      "--nav-tab-radius": "1px",
      "--layout-gap": "6px",
      "--workspace-section-gap": "8px",
      "--surface-card-padding": "8px 10px",
      "--surface-card-decoration": "none",
      "--joined-card-radius": "1px",
      "--field-radius": "1px",
      "--field-border-width": "1px",
      "--field-shadow": "inset 0 0 12px rgba(0, 0, 0, 0.65)",
      "--field-focus-transform": "none",
      "--field-focus-shadow": "0 0 0 1px var(--accent), 0 0 16px var(--accent-soft)",
      "--workspace-card-gap": "8px",
      "--workspace-card-padding": "9px 10px",
      "--workspace-card-radius": "2px",
      "--workspace-card-border": "1px solid var(--accent-soft)",
      "--workspace-card-background": "linear-gradient(160deg, rgba(10, 13, 24, 0.94), rgba(6, 8, 16, 0.96))",
      "--workspace-card-shadow": "inset 0 1px 0 var(--accent-soft), 0 0 18px var(--accent-wash)",
      "--item-border-width": "1px",
      "--item-shadow": "none",
      "--item-hover-transform": "translateX(2px)",
      "--item-hover-shadow": "0 0 12px var(--accent-soft)",
      "--radius-xl": "2px",
      "--radius-lg": "2px",
      "--radius-md": "1px",
      "--radius-sm": "1px"
    },
    glass: {
      "--chrome-border-width": "1px",
      "--chrome-shadow": "inset 0 1px 1px rgba(255, 255, 255, 0.34), inset 0 -1px 0 rgba(0, 0, 0, 0.2), 0 10px 30px rgba(0, 0, 0, 0.28)",
      "--control-radius": "8px",
      "--control-border-width": "1px",
      "--control-shadow-offset": "0 2px 10px",
      "--control-sheen": "linear-gradient(135deg, rgba(255, 255, 255, 0.26) 0%, rgba(255, 255, 255, 0.05) 45%, rgba(255, 255, 255, 0) 68%)",
      "--control-hover-transform": "translateY(-1px)",
      "--control-hover-shadow-offset": "0 4px 16px",
      "--control-active-transform": "scale(0.975)",
      "--control-active-shadow-offset": "0 1px 4px",
      "--control-disabled-shadow": "none",
      "--nav-radius": "10px",
      "--nav-tab-radius": "7px",
      "--layout-gap": "7px",
      "--workspace-section-gap": "9px",
      "--surface-card-padding": "8px 11px",
      "--surface-card-decoration": "linear-gradient(135deg, rgba(255, 255, 255, 0.14), rgba(255, 255, 255, 0.02) 48%, transparent)",
      "--joined-card-radius": "9px",
      "--field-radius": "7px",
      "--field-border-width": "1px",
      "--field-shadow": "inset 0 1px 1px rgba(255, 255, 255, 0.18), inset 0 -1px 2px rgba(0, 0, 0, 0.2)",
      "--field-focus-transform": "none",
      "--field-focus-shadow": "0 0 0 2px var(--accent-soft), inset 0 1px 1px rgba(255, 255, 255, 0.28)",
      "--workspace-card-gap": "8px",
      "--workspace-card-padding": "10px 12px",
      "--workspace-card-radius": "10px",
      "--workspace-card-border": "1px solid rgba(255, 255, 255, 0.22)",
      "--workspace-card-background": "linear-gradient(145deg, rgba(255, 255, 255, 0.12), rgba(var(--surface-rgb), 0.34) 48%, rgba(var(--surface-soft-rgb), 0.22))",
      "--workspace-card-shadow": "inset 0 1px 1px rgba(255, 255, 255, 0.3), inset 0 -1px 0 rgba(0, 0, 0, 0.18), 0 12px 32px rgba(0, 0, 0, 0.24)",
      "--item-border-width": "1px",
      "--item-shadow": "inset 0 1px 0 rgba(255, 255, 255, 0.16)",
      "--item-hover-transform": "translateY(-1px)",
      "--item-hover-shadow": "inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 6px 16px rgba(0, 0, 0, 0.2)",
      "--radius-xl": "10px",
      "--radius-lg": "9px",
      "--radius-md": "7px",
      "--radius-sm": "5px"
    },
    cream: {
      "--chrome-border-width": "1px",
      "--chrome-shadow": "0 5px 16px rgba(138, 102, 66, 0.12), inset 0 0 0 1.5px rgba(255, 255, 255, 0.92)",
      "--control-radius": "8px",
      "--control-border-width": "1px",
      "--control-shadow-offset": "0 2px 0",
      "--control-sheen": "linear-gradient(180deg, rgba(255, 255, 255, 0.72), rgba(255, 255, 255, 0.08) 54%, rgba(255, 255, 255, 0))",
      "--control-hover-transform": "translateY(-1px)",
      "--control-hover-shadow-offset": "0 3px 0",
      "--control-active-transform": "translateY(1.5px)",
      "--control-active-shadow-offset": "0 0.5px 0",
      "--control-disabled-shadow": "none",
      "--nav-radius": "10px",
      "--nav-tab-radius": "7px",
      "--layout-gap": "7px",
      "--workspace-section-gap": "9px",
      "--surface-card-padding": "9px 11px",
      "--surface-card-decoration": "none",
      "--joined-card-radius": "9px",
      "--field-radius": "7px",
      "--field-border-width": "1.5px",
      "--field-shadow": "inset 0 2px 4px rgba(138, 102, 66, 0.08)",
      "--field-focus-transform": "none",
      "--field-focus-shadow": "0 0 0 3px var(--accent-soft)",
      "--workspace-card-gap": "8px",
      "--workspace-card-padding": "10px 12px",
      "--workspace-card-radius": "10px",
      "--workspace-card-border": "1.5px solid #e2d3be",
      "--workspace-card-background": "linear-gradient(180deg, #fffdf9 0%, #faf3e8 100%)",
      "--workspace-card-shadow": "inset 0 0 0 1.5px rgba(255, 255, 255, 0.92), 0 5px 15px rgba(138, 102, 66, 0.1)",
      "--item-border-width": "1px",
      "--item-shadow": "inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 2px 6px rgba(138, 102, 66, 0.08)",
      "--item-hover-transform": "translateY(-1px)",
      "--item-hover-shadow": "0 4px 10px rgba(138, 102, 66, 0.14)",
      "--radius-xl": "10px",
      "--radius-lg": "9px",
      "--radius-md": "7px",
      "--radius-sm": "6px"
    }
  };

  const LEGACY_THEME_STYLE = THEME_STYLE_TOKENS.business;
  const MINIMAL_THEME_STYLE = THEME_STYLE_TOKENS.business;
  const MATTE_THEME_STYLE = THEME_STYLE_TOKENS.business;
  const FOCUS_THEME_STYLE = THEME_STYLE_TOKENS.business;

  const THEME_PRESET_LABELS = {
    classic: "经典",
    aurora: "极光",
    graphite: "石墨",
    rose: "玫瑰",
    studio: "影棚",
    minimal: "极简黑",
    mist: "雾银",
    focus: "专注"
  };

  const THEME_PRESETS = {
    classic: {
      ...DARK_THEME_TOKENS,
      ...LEGACY_THEME_STYLE,
      "--bg-top": "#111822",
      "--bg-mid": "#18212d",
      "--bg-bottom": "#0c1219",
      "--panel": "#18222d",
      "--panel-soft": "#1f2b37",
      "--panel-strong": "#243342",
      "--ink": "#304150",
      "--surface-rgb": "31, 45, 59",
      "--surface-soft-rgb": "35, 49, 62",
      "--control-rgb": "68, 96, 121",
      "--control-edge": "#35506a",
      "--control-ink": "#203648",
      "--surface-alpha": "0.96",
      "--surface-soft-alpha": "0.9",
      "--surface-glass-alpha": "0.62",
      "--theme-image-overlay": "rgba(8, 12, 18, 0.48)",
      "--accent": "#63d67b",
      "--accent-strong": "#28c45b",
      "--accent-soft": "rgba(99, 214, 123, 0.16)",
      "--accent-wash": "rgba(99, 214, 123, 0.09)",
      "--cta": "#a9def2",
      "--cta-strong": "#8ac6df"
    },
    aurora: {
      ...DARK_THEME_TOKENS,
      ...LEGACY_THEME_STYLE,
      "--bg-top": "#0b1a20",
      "--bg-mid": "#14333b",
      "--bg-bottom": "#081318",
      "--panel": "#12313a",
      "--panel-soft": "#1a4550",
      "--panel-strong": "#245966",
      "--ink": "#2f6270",
      "--surface-rgb": "22, 58, 68",
      "--surface-soft-rgb": "27, 73, 84",
      "--control-rgb": "42, 116, 126",
      "--control-edge": "#2d7582",
      "--control-ink": "#082b2c",
      "--surface-alpha": "0.96",
      "--surface-soft-alpha": "0.9",
      "--surface-glass-alpha": "0.62",
      "--theme-image-overlay": "rgba(4, 24, 28, 0.46)",
      "--accent": "#74d8c7",
      "--accent-strong": "#35bfa8",
      "--accent-soft": "rgba(116, 216, 199, 0.18)",
      "--accent-wash": "rgba(116, 216, 199, 0.1)",
      "--cta": "#f4d47d",
      "--cta-strong": "#dbb95f"
    },
    graphite: {
      ...DARK_THEME_TOKENS,
      ...LEGACY_THEME_STYLE,
      "--bg-top": "#12151a",
      "--bg-mid": "#202832",
      "--bg-bottom": "#0b0e13",
      "--panel": "#202832",
      "--panel-soft": "#2b3540",
      "--panel-strong": "#354250",
      "--ink": "#4b5c6d",
      "--surface-rgb": "35, 43, 52",
      "--surface-soft-rgb": "45, 56, 68",
      "--control-rgb": "77, 92, 108",
      "--control-edge": "#56687a",
      "--control-ink": "#172331",
      "--surface-alpha": "0.96",
      "--surface-soft-alpha": "0.9",
      "--surface-glass-alpha": "0.62",
      "--theme-image-overlay": "rgba(8, 11, 15, 0.48)",
      "--accent": "#9ab0c6",
      "--accent-strong": "#7f99b4",
      "--accent-soft": "rgba(154, 176, 198, 0.2)",
      "--accent-wash": "rgba(154, 176, 198, 0.11)",
      "--cta": "#d7e1ea",
      "--cta-strong": "#b7c7d5"
    },
    rose: {
      ...DARK_THEME_TOKENS,
      ...LEGACY_THEME_STYLE,
      "--bg-top": "#1d1420",
      "--bg-mid": "#302234",
      "--bg-bottom": "#120d16",
      "--panel": "#2b1f30",
      "--panel-soft": "#3b2b41",
      "--panel-strong": "#513b58",
      "--ink": "#65496e",
      "--surface-rgb": "50, 36, 56",
      "--surface-soft-rgb": "66, 48, 73",
      "--control-rgb": "114, 76, 106",
      "--control-edge": "#7f5576",
      "--control-ink": "#371827",
      "--surface-alpha": "0.96",
      "--surface-soft-alpha": "0.9",
      "--surface-glass-alpha": "0.62",
      "--theme-image-overlay": "rgba(27, 10, 22, 0.46)",
      "--accent": "#ff9bb4",
      "--accent-strong": "#e87595",
      "--accent-soft": "rgba(255, 155, 180, 0.18)",
      "--accent-wash": "rgba(255, 155, 180, 0.1)",
      "--cta": "#aee7dd",
      "--cta-strong": "#7dd3c4"
    },
    studio: {
      ...DARK_THEME_TOKENS,
      ...LEGACY_THEME_STYLE,
      "--bg-top": "#17171a",
      "--bg-mid": "#252823",
      "--bg-bottom": "#101111",
      "--panel": "#252823",
      "--panel-soft": "#33362e",
      "--panel-strong": "#424638",
      "--ink": "#585d4a",
      "--surface-rgb": "42, 45, 39",
      "--surface-soft-rgb": "58, 61, 51",
      "--control-rgb": "91, 99, 71",
      "--control-edge": "#69724d",
      "--control-ink": "#302a10",
      "--surface-alpha": "0.96",
      "--surface-soft-alpha": "0.9",
      "--surface-glass-alpha": "0.62",
      "--theme-image-overlay": "rgba(16, 16, 12, 0.46)",
      "--accent": "#ffd56a",
      "--accent-strong": "#e8b93b",
      "--accent-soft": "rgba(255, 213, 106, 0.18)",
      "--accent-wash": "rgba(255, 213, 106, 0.1)",
      "--cta": "#8fd6ff",
      "--cta-strong": "#65bce9"
    },
    minimal: {
      ...DARK_THEME_TOKENS,
      ...MINIMAL_THEME_STYLE,
      "--bg-top": "#111214",
      "--bg-mid": "#141518",
      "--bg-bottom": "#0d0e10",
      "--panel": "#191a1e",
      "--panel-soft": "#202125",
      "--panel-strong": "#292a2f",
      "--ink": "#34363c",
      "--surface-rgb": "27, 28, 32",
      "--surface-soft-rgb": "33, 34, 39",
      "--control-rgb": "49, 50, 56",
      "--control-edge": "#42444c",
      "--control-ink": "#111216",
      "--surface-alpha": "0.98",
      "--surface-soft-alpha": "0.94",
      "--surface-glass-alpha": "0.68",
      "--theme-image-overlay": "rgba(7, 8, 10, 0.52)",
      "--border": "rgba(235, 236, 240, 0.1)",
      "--border-strong": "rgba(235, 236, 240, 0.18)",
      "--text": "#dddfe3",
      "--text-strong": "#f5f5f6",
      "--muted": "#9b9da4",
      "--muted-soft": "#767982",
      "--accent": "#e4e5e8",
      "--accent-strong": "#c8cad0",
      "--accent-soft": "rgba(228, 229, 232, 0.14)",
      "--accent-wash": "rgba(228, 229, 232, 0.07)",
      "--cta": "#b9bcc4",
      "--cta-strong": "#9397a1"
    },
    mist: {
      ...DARK_THEME_TOKENS,
      ...MATTE_THEME_STYLE,
      "--bg-top": "#171b1e",
      "--bg-mid": "#1b2024",
      "--bg-bottom": "#121518",
      "--panel": "#20262a",
      "--panel-soft": "#293136",
      "--panel-strong": "#343e44",
      "--ink": "#3d494f",
      "--surface-rgb": "32, 38, 42",
      "--surface-soft-rgb": "41, 49, 54",
      "--control-rgb": "57, 67, 73",
      "--control-edge": "#4d5a61",
      "--control-ink": "#10201d",
      "--surface-alpha": "0.97",
      "--surface-soft-alpha": "0.92",
      "--surface-glass-alpha": "0.66",
      "--theme-image-overlay": "rgba(10, 15, 17, 0.48)",
      "--border": "rgba(188, 207, 207, 0.12)",
      "--border-strong": "rgba(188, 207, 207, 0.22)",
      "--text": "#dce5e3",
      "--text-strong": "#f2f7f5",
      "--muted": "#9eacab",
      "--muted-soft": "#7f8d8d",
      "--accent": "#9fc7bd",
      "--accent-strong": "#78aa9f",
      "--accent-soft": "rgba(159, 199, 189, 0.16)",
      "--accent-wash": "rgba(159, 199, 189, 0.08)",
      "--cta": "#bdcbd2",
      "--cta-strong": "#95aab4"
    },
    focus: {
      ...DARK_THEME_TOKENS,
      ...FOCUS_THEME_STYLE,
      "--bg-top": "#1e1e20",
      "--bg-mid": "#1e1e20",
      "--bg-bottom": "#1b1b1d",
      "--panel": "#262628",
      "--panel-soft": "#303033",
      "--panel-strong": "#37373b",
      "--ink": "#343a3d",
      "--surface-rgb": "38, 38, 40",
      "--surface-soft-rgb": "48, 48, 51",
      "--control-rgb": "56, 56, 60",
      "--control-edge": "#47474c",
      "--control-ink": "#16130c",
      "--surface-alpha": "0.99",
      "--surface-soft-alpha": "0.96",
      "--surface-glass-alpha": "0.7",
      "--theme-image-overlay": "rgba(5, 7, 8, 0.56)",
      "--border": "rgba(220, 226, 224, 0.09)",
      "--border-strong": "rgba(220, 226, 224, 0.17)",
      "--text": "#dedee2",
      "--text-strong": "#eeeef0",
      "--muted": "#b4b4bc",
      "--muted-soft": "#a5a5ad",
      "--accent": "#dbb477",
      "--accent-strong": "#c69b59",
      "--accent-soft": "rgba(219, 180, 119, 0.15)",
      "--accent-wash": "rgba(219, 180, 119, 0.075)",
      "--cta": "#dbb477",
      "--cta-strong": "#c69b59"
    }
  };

  const CUSTOM_THEME_SKIN_SELECTORS = [
    ".view-nav",
    ".panel-header-strip",
    ".overlay-card",
    ".workspace-app-card",
    ".workspace-input-card",
    ".workspace-run-card",
    ".log-card",
    ".selection-meta",
    ".diagnostic-box",
    ".list-shell",
    ".picker-list",
    ".input-zone",
    ".field-input",
    ".summary-strip",
    ".picker-item",
    ".list-item",
    ".tool-item"
  ];

  const CUSTOM_THEME_DEEP_SELECTORS = [
    ".workspace-app-card",
    ".workspace-input-card",
    ".workspace-run-card",
    ".log-card",
    ".overlay-card"
  ];

  const CUSTOM_THEME_LIGHT_SELECTORS = [
    ".input-zone",
    ".field-input",
    ".workspace-app-meta",
    ".image-capture-stage",
    ".image-capture-preview"
  ];

  function makeThemeImageValue(dataUrl) {
    const value = String(dataUrl || "").trim();
    if (!value) return "";
    return `url(${JSON.stringify(value)})`;
  }

  function clearInlineThemeImages() {
    document.body.style.removeProperty("background-image");
    document.body.style.removeProperty("background-size");
    document.body.style.removeProperty("background-position");
    document.body.removeAttribute("data-custom-theme-image-ready");
    const elements = document.querySelectorAll(
      [...CUSTOM_THEME_SKIN_SELECTORS, ...CUSTOM_THEME_DEEP_SELECTORS, ...CUSTOM_THEME_LIGHT_SELECTORS].join(",")
    );
    elements.forEach((element) => {
      element.style.removeProperty("background-image");
      element.style.removeProperty("background-size");
      element.style.removeProperty("background-position");
      element.style.removeProperty("background-blend-mode");
    });
  }

  function applyInlineThemeImages(dataUrl) {
    const imageValue = makeThemeImageValue(dataUrl);
    clearInlineThemeImages();
    if (!imageValue) return false;

    document.documentElement.style.setProperty("--theme-image", imageValue);
    document.body.dataset.customThemeImageReady = "true";

    return true;
  }

  function syncThemeOpacityUi(opacityPercent, hasCustomImage) {
    const numericOpacity = Math.min(100, Math.max(0, Math.round(Number(opacityPercent ?? 100))));
    const field = modules.runtime.getById("themeImageOpacityField");
    const input = modules.runtime.getById("themeImageOpacityInput");
    const valueEl = modules.runtime.getById("themeImageOpacityValue");
    const emptyHint = modules.runtime.getById("themeImageOpacityEmptyHint");
    if (field) {
      field.classList.toggle("is-disabled", !hasCustomImage);
    }
    if (input) {
      input.value = String(numericOpacity);
      input.disabled = !hasCustomImage;
      input.style.setProperty("--range-progress", `${numericOpacity}%`);
    }
    if (valueEl) {
      valueEl.textContent = `${numericOpacity}%`;
    }
    if (emptyHint) {
      emptyHint.hidden = Boolean(hasCustomImage);
    }
  }

  function refreshThemeSkin() {
    const theme = modules.state && modules.state.state ? modules.state.state.theme : null;
    if (!theme || !theme.customImage) {
      clearInlineThemeImages();
      return false;
    }
    return applyInlineThemeImages(theme.customImage);
  }

  function applyTheme(theme) {
    const normalized = modules.state.normalizeTheme(theme);
    const root = document.documentElement;
    const presetName = normalized.preset === "custom" ? normalized.basePreset : normalized.preset;
    const styleName = normalized.style || "business";
    const preset = THEME_PRESETS[presetName] || THEME_PRESETS.focus;
    const styleTokens = THEME_STYLE_TOKENS[styleName] || THEME_STYLE_TOKENS.business;
    const appBackground =
      styleName === "cream"
        ? "radial-gradient(circle at 12% 4%, var(--accent-soft), transparent 40%), radial-gradient(circle at 88% 92%, rgba(255, 214, 165, 0.22), transparent 44%), linear-gradient(180deg, #fcf7ee 0%, #f5ecde 52%, #ede0cd 100%)"
        : styleName === "cyberpunk"
          ? "radial-gradient(circle at 6% 4%, var(--accent-soft), transparent 42%), radial-gradient(circle at 96% 92%, var(--accent-wash), transparent 46%), linear-gradient(180deg, #05070e 0%, #090d19 52%, #04060b 100%)"
          : styleName === "glass"
            ? "radial-gradient(circle at 14% 10%, var(--accent-soft), transparent 48%), radial-gradient(circle at 86% 24%, rgba(120, 178, 255, 0.22), transparent 44%), radial-gradient(circle at 74% 88%, var(--accent-soft), transparent 50%), radial-gradient(circle at 18% 82%, rgba(164, 126, 255, 0.16), transparent 44%), linear-gradient(155deg, var(--bg-top) 0%, var(--bg-mid) 46%, var(--bg-bottom) 100%)"
            : styleName === "flat"
              ? "var(--bg-bottom)"
              : styleName === "pixel"
                ? "linear-gradient(180deg, var(--bg-top) 0%, var(--bg-bottom) 100%)"
                : "radial-gradient(circle at 8% 0%, var(--accent-wash), transparent 32%), linear-gradient(180deg, var(--bg-top) 0%, var(--bg-mid) 48%, var(--bg-bottom) 100%)";

    Object.entries(preset).forEach(([key, value]) => root.style.setProperty(key, value));
    Object.entries(styleTokens).forEach(([key, value]) => root.style.setProperty(key, value));
    root.style.setProperty("--app-background", appBackground);

    if (styleName === "cream") {
      root.style.setProperty("--bg-top", "#faf6ef");
      root.style.setProperty("--bg-mid", "#f4ede2");
      root.style.setProperty("--bg-bottom", "#ede4d6");
      root.style.setProperty("--panel", "#fdfaf4");
      root.style.setProperty("--panel-soft", "#f5eee3");
      root.style.setProperty("--panel-strong", "#ece2d3");
      root.style.setProperty("--surface-rgb", "253, 250, 244");
      root.style.setProperty("--surface-soft-rgb", "244, 236, 224");
      root.style.setProperty("--control-rgb", "238, 229, 215");
      root.style.setProperty("--control-edge", "#cbbba6");
      root.style.setProperty("--ink", "#d5c7b5");
      root.style.setProperty("--border", "rgba(130, 108, 86, 0.2)");
      root.style.setProperty("--border-strong", "rgba(130, 108, 86, 0.34)");
      root.style.setProperty("--text", "#3f352c");
      root.style.setProperty("--text-strong", "#261e17");
      root.style.setProperty("--muted", "#7b6c5d");
      root.style.setProperty("--muted-soft", "#9b8c7c");
      root.style.setProperty("--control-ink", "#261e17");
      root.style.setProperty("color-scheme", "light");
    } else {
      root.style.setProperty("color-scheme", "dark");
    }

    const hasCustomImage = Boolean(normalized.customImage);
    const opacityPercent = normalized.customImageOpacity;
    const opacityRatio = hasCustomImage ? Math.max(0, Math.min(1, opacityPercent / 100)) : 0;

    document.body.dataset.themePreset = presetName;
    document.body.dataset.themeStyle = styleName;
    document.body.classList.toggle("has-custom-theme-image", hasCustomImage);
    document.body.classList.toggle("has-glass-theme", Boolean(normalized.glass || styleName === "glass"));
    if (hasCustomImage) {
      const imageValue = makeThemeImageValue(normalized.customImage);
      root.style.setProperty("--theme-image", imageValue);
      root.style.setProperty("--theme-image-opacity", String(opacityRatio));
      root.style.setProperty("--surface-alpha", "0.24");
      root.style.setProperty("--surface-soft-alpha", "0.18");
      root.style.setProperty("--surface-glass-alpha", "0.14");
      applyInlineThemeImages(normalized.customImage);
    } else {
      root.style.removeProperty("--theme-image");
      root.style.setProperty("--theme-image-opacity", "0");
      clearInlineThemeImages();
    }
    syncThemeOpacityUi(opacityPercent, hasCustomImage);
    modules.state.state.theme = normalized;

    document.querySelectorAll(".theme-style-card[data-theme-style]").forEach((button) => {
      const isSelected = String(button.getAttribute("data-theme-style")) === styleName;
      button.classList.toggle("is-selected", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    });
    const swatches = document.querySelectorAll(".theme-swatch[data-theme-preset]");
    swatches.forEach((button) => {
      const isSelected = String(button.getAttribute("data-theme-preset")) === presetName;
      button.classList.toggle("is-selected", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    });
    const statusEl = modules.runtime.getById("themeStatusSummary");
    if (statusEl) {
      const i18n = getI18n();
      const styleLabel = i18n
        ? i18n.t(`settings.theme.styles.${styleName}`, undefined, THEME_STYLE_LABELS[styleName] || styleName)
        : (THEME_STYLE_LABELS[styleName] || "简洁商务");
      const presetLabel = i18n
        ? i18n.t(`settings.theme.presets.${presetName}`, undefined, THEME_PRESET_LABELS[presetName] || presetName)
        : (THEME_PRESET_LABELS[presetName] || "专注");
      modules.runtime.setSummaryStatus(
        statusEl,
        hasCustomImage
          ? pickText(
              "已启用「{style} · {preset}」+ 自定义背景：{name}（{opacity}%）",
              "Active: {style} · {preset} + Custom BG ({name}, {opacity}%)",
              {
                style: styleLabel,
                preset: presetLabel,
                name: normalized.customImageName || pickText("背景照片", "Image"),
                opacity: opacityPercent
              }
            )
          : pickText("已启用「{style} · {preset}」。", "Active theme: {style} · {preset}.", { style: styleLabel, preset: presetLabel }),
        "success"
      );
    }
    if (modules.ui && typeof modules.ui.syncNavIndicator === "function") {
      requestAnimationFrame(() => modules.ui.syncNavIndicator());
    }
  }

  async function saveThemeSnapshot(theme) {
    const normalized = modules.state.normalizeTheme(theme);
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.THEME, JSON.stringify(normalized));
    applyTheme(normalized);
    return normalized;
  }

  async function loadThemeSnapshot() {
    const raw = await modules.runtime.storageGetItem(modules.state.STORAGE_KEYS.THEME);
    return modules.state.normalizeTheme(modules.runtime.readJsonText(raw, modules.state.DEFAULT_THEME));
  }

  function readImageFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取主题照片失败，请换一张图片重试。"));
      reader.readAsDataURL(file);
    });
  }

  function compressThemeImageDataUrl(dataUrl, options = {}) {
    const source = String(dataUrl || "").trim();
    if (!source) return Promise.resolve("");
    const maxWidth = Math.max(640, Number(options.maxWidth) || 1600);
    const quality = Math.max(0.55, Math.min(0.92, Number(options.quality) || 0.82));

    return new Promise((resolve) => {
      if (typeof Image === "undefined" || typeof document === "undefined") {
        resolve(source);
        return;
      }

      const image = new Image();
      image.onload = () => {
        const width = Number(image.naturalWidth || image.width || 0);
        const height = Number(image.naturalHeight || image.height || 0);
        if (!width || !height) {
          resolve(source);
          return;
        }

        const scale = Math.min(1, maxWidth / width);
        const targetWidth = Math.max(1, Math.round(width * scale));
        const targetHeight = Math.max(1, Math.round(height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const context = canvas.getContext("2d");
        if (!context) {
          resolve(source);
          return;
        }

        context.drawImage(image, 0, 0, targetWidth, targetHeight);
        try {
          const compressed = canvas.toDataURL("image/jpeg", quality);
          resolve(compressed && compressed.length < source.length ? compressed : source);
        } catch (_) {
          resolve(source);
        }
      };
      image.onerror = () => resolve(source);
      image.src = source;
    });
  }

  function readSettingsForm() {
    modules.state.state.thirdPartySettings = readThirdPartySettingsForm();
    const runningHubRegion = getCurrentRunningHubRegion();
    const aiOptimizeAppId = modules.runtime.getById("settingsAiOptimizeAppIdInput")?.value || "";
    return modules.state.normalizeSettings({
      apiKey: modules.state.state.settings.apiKey || "",
      runningHubRegion,
      pollInterval: modules.runtime.getById("settingsPollIntervalInput")?.value,
      timeout: modules.runtime.getById("settingsTimeoutInput")?.value,
      maxConcurrentTasks: modules.runtime.getById("settingsMaxConcurrentTasksInput")?.value,
      localQueueEnabled: modules.runtime.getById("settingsLocalQueueEnabledInput")?.checked === true,
      reuseAppFormValues: modules.runtime.getById("settingsReuseAppFormValuesInput")?.checked === true,
      ratioOffsetCorrectionEnabled: modules.runtime.getById("settingsRatioOffsetCorrectionInput")?.checked === true,
      antiModerationUnlocked: modules.state.state.settings.antiModerationUnlocked === true,
      antiModerationEnabled: modules.state.state.settings.antiModerationEnabled === true,
      antiModerationColorMode: modules.state.state.settings.antiModerationColorMode,
      antiModerationFlipVertical: modules.state.state.settings.antiModerationFlipVertical === true,
      autoReturnToPhotoshop: modules.state.state.settings.autoReturnToPhotoshop,
      autoDetailTransferEnabled: modules.state.state.settings.autoDetailTransferEnabled === true,
      autoDetailTransferRadius: modules.state.state.settings.autoDetailTransferRadius,
      autoDetailTransferOutputMode: modules.state.state.settings.autoDetailTransferOutputMode,
      batchDrawCount: modules.state.state.settings.batchDrawCount,
      aiOptimizeAppId,
      aiOptimizeAppIds: {
        ...(modules.state.state.settings.aiOptimizeAppIds || {}),
        [runningHubRegion]: aiOptimizeAppId
      },
      irregularSelectionEnabled: modules.runtime.getById("settingsIrregularSelectionEnabledInput")?.checked === true,
      captureResolution: modules.state.state.settings.captureResolution,
      generativeFillFeather: modules.runtime.getById("settingsGenerativeFillFeatherInput")?.value,
      generativeFillContextExpansion: modules.runtime.getById("settingsGenerativeFillContextInput")?.value,
      generativeFillMaskExpansion: modules.runtime.getById("settingsGenerativeFillMaskExpansionInput")?.value,
      appPickerLayout: modules.runtime.getById("settingsAppPickerLayoutInput")?.checked === true ? "compact" : "visual",
      plusModeEnabled: modules.runtime.getById("settingsPlusModeEnabledInput")?.checked === true,
      locale: modules.state.state.settings.locale,
      activeApiProfileId: modules.state.state.activeApiProfileId || modules.state.state.settings.activeApiProfileId || ""
    });
  }

  function readAdvancedSettingsForm() {
    const runningHubRegion = getCurrentRunningHubRegion();
    const aiOptimizeAppId = modules.runtime.getById("settingsAiOptimizeAppIdInput")?.value || "";
    return modules.state.normalizeSettings({
      ...modules.state.state.settings,
      pollInterval: modules.runtime.getById("settingsPollIntervalInput")?.value,
      timeout: modules.runtime.getById("settingsTimeoutInput")?.value,
      maxConcurrentTasks: modules.runtime.getById("settingsMaxConcurrentTasksInput")?.value,
      localQueueEnabled: modules.runtime.getById("settingsLocalQueueEnabledInput")?.checked === true,
      reuseAppFormValues: modules.runtime.getById("settingsReuseAppFormValuesInput")?.checked === true,
      ratioOffsetCorrectionEnabled: modules.runtime.getById("settingsRatioOffsetCorrectionInput")?.checked === true,
      antiModerationUnlocked: modules.state.state.settings.antiModerationUnlocked === true,
      antiModerationEnabled: modules.state.state.settings.antiModerationEnabled === true,
      antiModerationColorMode: modules.state.state.settings.antiModerationColorMode,
      antiModerationFlipVertical: modules.state.state.settings.antiModerationFlipVertical === true,
      autoReturnToPhotoshop: modules.state.state.settings.autoReturnToPhotoshop,
      autoDetailTransferEnabled: modules.state.state.settings.autoDetailTransferEnabled === true,
      autoDetailTransferRadius: modules.state.state.settings.autoDetailTransferRadius,
      autoDetailTransferOutputMode: modules.state.state.settings.autoDetailTransferOutputMode,
      batchDrawCount: modules.state.state.settings.batchDrawCount,
      aiOptimizeAppId,
      aiOptimizeAppIds: {
        ...(modules.state.state.settings.aiOptimizeAppIds || {}),
        [runningHubRegion]: aiOptimizeAppId
      },
      irregularSelectionEnabled: modules.runtime.getById("settingsIrregularSelectionEnabledInput")?.checked === true,
      generativeFillFeather: modules.runtime.getById("settingsGenerativeFillFeatherInput")?.value,
      generativeFillContextExpansion: modules.runtime.getById("settingsGenerativeFillContextInput")?.value,
      generativeFillMaskExpansion: modules.runtime.getById("settingsGenerativeFillMaskExpansionInput")?.value,
      appPickerLayout: modules.runtime.getById("settingsAppPickerLayoutInput")?.checked === true ? "compact" : "visual",
      plusModeEnabled: modules.runtime.getById("settingsPlusModeEnabledInput")?.checked === true,
      apiKey: modules.state.state.settings.apiKey,
      runningHubRegion: modules.state.state.settings.runningHubRegion,
      activeApiProfileId: modules.state.state.activeApiProfileId || modules.state.state.settings.activeApiProfileId || ""
    });
  }

  // Serialize full snapshots. While storage is busy only the latest pending value is needed.
  let settingsWriteTail = Promise.resolve();
  let pendingSettingsWrite = null;

  function assertSettingsLoadedForPersist() {
    if (
      modules.runtime &&
      typeof modules.runtime.isPluginRuntime === "function" &&
      modules.runtime.isPluginRuntime() &&
      modules.state &&
      modules.state.state &&
      modules.state.state.settingsLoaded === false
    ) {
      throw new Error(
        pickText(
          "本地设置尚未加载完成，已阻止写入以防止覆盖原有配置，请重新打开面板后重试。",
          "Local settings have not finished loading yet. Save was blocked to prevent overwriting existing configuration."
        )
      );
    }
  }

  async function writeSettingsStorage(nextSettings, thirdParty) {
    assertSettingsLoadedForPersist();
    const value = JSON.stringify({
      pollInterval: nextSettings.pollInterval,
      timeout: nextSettings.timeout,
      maxConcurrentTasks: nextSettings.maxConcurrentTasks,
      localQueueEnabled: nextSettings.localQueueEnabled,
      ratioOffsetCorrectionEnabled: nextSettings.ratioOffsetCorrectionEnabled,
      antiModerationUnlocked: nextSettings.antiModerationUnlocked,
      antiModerationEnabled: nextSettings.antiModerationEnabled,
      antiModerationColorMode: nextSettings.antiModerationColorMode,
      antiModerationFlipVertical: nextSettings.antiModerationFlipVertical,
      aiOptimizeAppId: nextSettings.aiOptimizeAppId,
      aiOptimizeAppIds: nextSettings.aiOptimizeAppIds,
      irregularSelectionEnabled: nextSettings.irregularSelectionEnabled,
      generativeFillContextExpansion: nextSettings.generativeFillContextExpansion,
      generativeFillMaskExpansion: nextSettings.generativeFillMaskExpansion,
      generativeFillFeather: nextSettings.generativeFillFeather,
      autoReturnToPhotoshop: nextSettings.autoReturnToPhotoshop,
      autoDetailTransferEnabled: nextSettings.autoDetailTransferEnabled,
      autoDetailTransferRadius: nextSettings.autoDetailTransferRadius,
      autoDetailTransferOutputMode: nextSettings.autoDetailTransferOutputMode,
      batchDrawCount: nextSettings.batchDrawCount,
      appPickerLayout: nextSettings.appPickerLayout,
      plusModeEnabled: nextSettings.plusModeEnabled,
      locale: nextSettings.locale,
      runningHubRegion: nextSettings.runningHubRegion,
      activeApiProfileId: nextSettings.activeApiProfileId,
      captureResolution: nextSettings.captureResolution,
      thirdParty
    });
    if (pendingSettingsWrite) {
      pendingSettingsWrite.value = value;
      return pendingSettingsWrite.done;
    }
    const pending = { value };
    pendingSettingsWrite = pending;
    pending.done = settingsWriteTail.then(() => {
      pendingSettingsWrite = null;
      return modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.SETTINGS, pending.value);
    });
    // Propagate the failure to this batch without blocking the next save.
    settingsWriteTail = pending.done.catch(() => {});
    return pending.done;
  }

  function applySettingsSnapshot(nextSettings, thirdParty, options = {}) {
    modules.state.state.settings = nextSettings;
    modules.state.state.thirdPartySettings = thirdParty;
    modules.state.state.settingsLoaded = true;
    if (!options.skipFillForm) {
      fillSettingsForm(nextSettings);
    }
    if (modules.workspace && typeof modules.workspace.updateRunButtonState === "function") {
      modules.workspace.updateRunButtonState();
    }
    if (modules.workspace && typeof modules.workspace.renderWorkspace === "function") {
      modules.workspace.renderWorkspace();
    }
    if (modules.apps && typeof modules.apps.renderAppPickerList === "function") {
      modules.apps.renderAppPickerList();
    }
    renderSettingsDiagnostics(options.diagnosticsMessage || "当前设置已同步。", {
      runtime: modules.state.state.hostRuntime,
      hasApiKey: Boolean(nextSettings.apiKey)
    });
  }

  async function loadSettingsSnapshot() {
    const k = modules.state.STORAGE_KEYS;
    const keys = [k.API_KEY, k.SETTINGS, k.API_PROFILES, k.THIRD_PARTY_SETTINGS, k.THIRD_PARTY_GRS_API_KEY, k.THIRD_PARTY_GEMINI_API_KEYS, k.LOCALE,
      ...(modules.panelPreferences?.keys || [])];
    const [key, settings, profiles, thirdPartyValue, rawThirdPartyApiKey, geminiKeys, localeValue, ...preferences] = modules.runtime.storageGetItems
      ? await modules.runtime.storageGetItems(keys)
      : await Promise.all(keys.map(item => modules.runtime.storageGetItem(item)));
    await modules.panelPreferences?.hydrate(preferences);
    const apiKey = String(key || "").trim();
    const rawSettings = modules.runtime.readJsonText(settings, {});
    const rawApiProfiles = modules.runtime.readJsonText(profiles, null);
    const rawThirdPartySettings = modules.runtime.readJsonText(thirdPartyValue, null);
    const rawGeminiApiKeys = modules.runtime.readJsonText(geminiKeys, {});
    const legacyThirdParty = rawSettings && rawSettings.thirdParty && typeof rawSettings.thirdParty === "object" ? rawSettings.thirdParty : {};
    const storedThirdParty = rawThirdPartySettings && typeof rawThirdPartySettings === "object" ? rawThirdPartySettings : {};
    const legacyGrs = legacyThirdParty.grs && typeof legacyThirdParty.grs === "object" ? legacyThirdParty.grs : {};
    const storedGrs = storedThirdParty.grs && typeof storedThirdParty.grs === "object" ? storedThirdParty.grs : {};
    const legacyGemini = legacyThirdParty.gemini && typeof legacyThirdParty.gemini === "object" ? legacyThirdParty.gemini : {};
    const storedGemini = storedThirdParty.gemini && typeof storedThirdParty.gemini === "object" ? storedThirdParty.gemini : {};
    const storedGeminiChannels = storedGemini.channels && typeof storedGemini.channels === "object" ? storedGemini.channels : {};
    const legacyGeminiChannels = legacyGemini.channels && typeof legacyGemini.channels === "object" ? legacyGemini.channels : {};
    const geminiChannels = {};
    for (const channelId of Object.keys(modules.state.GEMINI_CHANNEL_PRESETS)) {
      geminiChannels[channelId] = {
        ...(legacyGeminiChannels[channelId] || {}),
        ...(storedGeminiChannels[channelId] || {}),
        ...(rawGeminiApiKeys && rawGeminiApiKeys[channelId] !== undefined ? { apiKey: rawGeminiApiKeys[channelId] } : {})
      };
    }
    const mergedThirdParty = {
      ...legacyThirdParty,
      ...storedThirdParty,
      grs: {
        ...legacyGrs,
        ...storedGrs,
        ...(rawThirdPartyApiKey !== null && rawThirdPartyApiKey !== undefined ? { apiKey: rawThirdPartyApiKey } : {})
      },
      gemini: {
        ...legacyGemini,
        ...storedGemini,
        channels: geminiChannels
      }
    };
    const thirdParty = modules.state.normalizeThirdPartySettings(mergedThirdParty);
    modules.state.state.thirdPartySettings = thirdParty;
    const runningHubRegion = modules.state.normalizeRunningHubRegion(rawSettings && rawSettings.runningHubRegion);
    const storedProfiles = modules.state.normalizeApiProfileList(
      Array.isArray(rawApiProfiles) ? rawApiProfiles : rawApiProfiles && Array.isArray(rawApiProfiles.profiles) ? rawApiProfiles.profiles : []
    );
    const hasExactRegionalKey = Boolean(
      apiKey && storedProfiles.some((profile) => String(profile.apiKey) === apiKey && profile.region === runningHubRegion)
    );
    const migratedProfiles = !apiKey || hasExactRegionalKey
      ? storedProfiles
      : modules.state.normalizeApiProfileList([
          ...storedProfiles,
          { name: storedProfiles.length ? "已恢复 API" : "默认 API", apiKey, region: runningHubRegion }
        ]);
    const activeApiProfileId = String(
      (rawApiProfiles && rawApiProfiles.activeApiProfileId) ||
        (rawSettings && rawSettings.activeApiProfileId) ||
        ""
    ).trim();
    const activeProfile =
      migratedProfiles.find((profile) => String(profile.id) === activeApiProfileId && profile.region === runningHubRegion) ||
      migratedProfiles.find((profile) => String(profile.apiKey) === apiKey && profile.region === runningHubRegion) ||
      migratedProfiles.find((profile) => profile.region === runningHubRegion) ||
      null;
    modules.state.state.apiProfiles = migratedProfiles;
    modules.state.state.activeApiProfileId = activeProfile ? activeProfile.id : "";
    const savedLocaleRaw = String((localeValue) || "").trim();
    const resolvedLocale = savedLocaleRaw || (rawSettings && rawSettings.locale) || modules.state.DEFAULT_SETTINGS.locale;
    return modules.state.normalizeSettings({
      apiKey: activeProfile ? activeProfile.apiKey : apiKey,
      runningHubRegion,
      pollInterval: rawSettings && rawSettings.pollInterval,
      timeout: rawSettings && rawSettings.timeout,
      maxConcurrentTasks: rawSettings && rawSettings.maxConcurrentTasks,
      localQueueEnabled: rawSettings ? rawSettings.localQueueEnabled : undefined,
      ratioOffsetCorrectionEnabled: rawSettings ? rawSettings.ratioOffsetCorrectionEnabled : undefined,
      antiModerationUnlocked: rawSettings ? rawSettings.antiModerationUnlocked : undefined,
      antiModerationEnabled: rawSettings ? rawSettings.antiModerationEnabled : undefined,
      antiModerationColorMode: rawSettings ? rawSettings.antiModerationColorMode : undefined,
      antiModerationFlipVertical: rawSettings ? rawSettings.antiModerationFlipVertical : undefined,
      aiOptimizeAppId: rawSettings && rawSettings.aiOptimizeAppId,
      aiOptimizeAppIds: rawSettings && rawSettings.aiOptimizeAppIds,
      irregularSelectionEnabled: rawSettings ? rawSettings.irregularSelectionEnabled : undefined,
      captureResolution: rawSettings ? rawSettings.captureResolution : undefined,
      generativeFillContextExpansion: rawSettings && rawSettings.generativeFillContextExpansion,
      generativeFillMaskExpansion: rawSettings && rawSettings.generativeFillMaskExpansion,
      generativeFillFeather: rawSettings && rawSettings.generativeFillFeather,
      autoReturnToPhotoshop: rawSettings ? rawSettings.autoReturnToPhotoshop : undefined,
      autoDetailTransferEnabled: rawSettings ? rawSettings.autoDetailTransferEnabled : undefined,
      autoDetailTransferRadius: rawSettings && rawSettings.autoDetailTransferRadius,
      autoDetailTransferOutputMode: rawSettings && rawSettings.autoDetailTransferOutputMode,
      batchDrawCount: rawSettings && rawSettings.batchDrawCount,
      appPickerLayout: rawSettings && rawSettings.appPickerLayout,
      plusModeEnabled: rawSettings ? rawSettings.plusModeEnabled : undefined,
      locale: resolvedLocale,
      activeApiProfileId: activeProfile ? activeProfile.id : ""
    });
  }

  async function saveSettingsSnapshot(settings, options = {}) {
    validateRunningHubApiKey(settings?.apiKey);
    assertSettingsLoadedForPersist();
    const normalized = modules.state.normalizeSettings(settings);
    const thirdParty = modules.state.normalizeThirdPartySettings(modules.state.state.thirdPartySettings);
    const profiles = modules.state.normalizeApiProfileList(
      Array.isArray(options.profiles) ? options.profiles : modules.state.state.apiProfiles
    );
    const requestedActiveId = String(normalized.activeApiProfileId || modules.state.state.activeApiProfileId || "").trim();
    const activeProfile =
      profiles.find(
        (profile) =>
          String(profile.id) === requestedActiveId &&
          profile.region === normalized.runningHubRegion
      ) ||
      profiles.find(
        (profile) =>
          normalized.apiKey &&
          String(profile.apiKey) === String(normalized.apiKey) &&
          profile.region === normalized.runningHubRegion
      ) ||
      null;
    const nextSettings = modules.state.normalizeSettings({
      ...normalized,
      apiKey: activeProfile ? activeProfile.apiKey : normalized.apiKey,
      runningHubRegion: activeProfile ? activeProfile.region : normalized.runningHubRegion,
      activeApiProfileId: activeProfile ? activeProfile.id : ""
    });
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.API_KEY, nextSettings.apiKey);
    await modules.runtime.storageSetItem(
      modules.state.STORAGE_KEYS.API_PROFILES,
      JSON.stringify({
        version: 2,
        activeApiProfileId: nextSettings.activeApiProfileId,
        profiles
      })
    );
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.THIRD_PARTY_SETTINGS, JSON.stringify(thirdParty));
    await modules.runtime.storageSetItem(modules.state.STORAGE_KEYS.THIRD_PARTY_GRS_API_KEY, thirdParty.grs.apiKey || "");
    await modules.runtime.storageSetItem(
      modules.state.STORAGE_KEYS.THIRD_PARTY_GEMINI_API_KEYS,
      JSON.stringify(Object.fromEntries(
        Object.entries(thirdParty.gemini.channels || {}).map(([channelId, config]) => [channelId, String(config && config.apiKey || "")])
      ))
    );
    await writeSettingsStorage(nextSettings, thirdParty);

    modules.state.state.apiProfiles = profiles;
    modules.state.state.activeApiProfileId = nextSettings.activeApiProfileId;
    applySettingsSnapshot(nextSettings, thirdParty, { skipFillForm: options.skipFillForm === true });
    if (!options.quiet) {
      renderSettingsStatus(
        options.statusMessage || pickText("设置已保存到宿主本地存储。", "Settings saved to local host storage."),
        "success"
      );
    }
    modules.ui.logToWorkspace(
      options.logMessage ||
        `设置已保存：轮询 ${nextSettings.pollInterval}s，超时 ${nextSettings.timeout}s，并发 ${nextSettings.maxConcurrentTasks} 个。`,
      "success"
    );
    return nextSettings;
  }

  async function saveAdvancedSettingsSnapshot(options = {}) {
    assertSettingsLoadedForPersist();
    const thirdParty = modules.state.normalizeThirdPartySettings(modules.state.state.thirdPartySettings);
    const nextSettings = readAdvancedSettingsForm();
    modules.state.state.activeApiProfileId = nextSettings.activeApiProfileId;
    applySettingsSnapshot(nextSettings, thirdParty, {
      diagnosticsMessage: "高级设置已自动同步。",
      skipFillForm: true
    });
    await writeSettingsStorage(nextSettings, thirdParty);
    if (!options.quiet) {
      renderSettingsStatus("高级设置已自动保存并立即生效。", "success");
    }
    return nextSettings;
  }

  async function patchQuickSettings(partial = {}, options = {}) {
    assertSettingsLoadedForPersist();
    const thirdParty = modules.state.normalizeThirdPartySettings(modules.state.state.thirdPartySettings);
    const nextSettings = modules.state.normalizeSettings({
      ...modules.state.state.settings,
      ...(partial && typeof partial === "object" ? partial : {})
    });
    modules.state.state.activeApiProfileId = nextSettings.activeApiProfileId;
    if (options.rerender === false) {
      modules.state.state.settings = nextSettings;
    } else {
      applySettingsSnapshot(nextSettings, thirdParty, {
        diagnosticsMessage: "运行快捷选项已同步。"
      });
    }
    await writeSettingsStorage(nextSettings, thirdParty);
    if (!options.quiet && modules.ui && typeof modules.ui.logToWorkspace === "function" && options.logMessage) {
      modules.ui.logToWorkspace(options.logMessage, "info");
    }
    return nextSettings;
  }

  async function initializeSettings() {
    renderSettingsStatus("正在读取本地设置...", "info");
    try {
      if (modules.runtime.isPluginRuntime()) {
        const hostInfo = await modules.runtime.callHost("host.ping");
        modules.state.state.hostRuntime = hostInfo && hostInfo.runtime ? String(hostInfo.runtime) : "uxp-host";
      } else {
        modules.state.state.hostRuntime = "browser-preview";
      }
    } catch (_) {
      modules.state.state.hostRuntime = modules.runtime.isPluginRuntime() ? "uxp-host" : "browser-preview";
    }

    const snapshot = await loadSettingsSnapshot();
    const theme = await loadThemeSnapshot();
    const savedInviteStatus = String(
      (await modules.runtime.storageGetItem(modules.state.STORAGE_KEYS.RUNNINGHUB_INVITE_STATUS)) || ""
    ).trim();
    modules.state.state.runningHubInviteStatus = ["filled", "dismissed"].includes(savedInviteStatus)
      ? savedInviteStatus
      : "";
    modules.state.state.settings = snapshot;
    modules.state.state.settingsLoaded = true;
    await applyLocaleSetting(snapshot.locale, { persist: false, rerender: false });
    fillSettingsForm(snapshot);
    renderRunningHubInviteCard(snapshot.runningHubRegion);
    applyTheme(theme);
    setApiKeyVisibility(false);
    renderSettingsStatus(pickText("设置已加载，可以直接修改并保存。", "Settings loaded and ready."), "success");
    renderSettingsDiagnostics(pickText("当前设置快照已读取完成。", "Settings snapshot loaded."), {
      runtime: modules.state.state.hostRuntime,
      hasApiKey: Boolean(snapshot.apiKey)
    });

    void refreshAccountSummary({ apiKey: snapshot.apiKey, quiet: true }).catch(() => {});
  }

  function bindAppManagerControls() {
    const runtime = modules.runtime;
    const searchInput = runtime.getById("appManagerSearchInput");
    const sortInput = runtime.getById("appManagerSortInput");
    if (searchInput) {
      searchInput.addEventListener("input", () => {
        modules.state.state.appManagerKeyword = searchInput.value || "";
        modules.apps.renderSavedAppsList();
      });
    }
    if (sortInput) {
      sortInput.value = modules.state.state.appManagerSort || "manual";
      sortInput.addEventListener("change", () => {
        modules.state.state.appManagerSort = sortInput.value || "manual";
        modules.apps.renderSavedAppsList();
      });
    }
  }

  function bindSettingsActions() {
    const runtime = modules.runtime;
    const saveButton = runtime.getById("btnSaveSettings");
    const resetButton = runtime.getById("btnResetSettings");
    const newApiProfileButton = runtime.getById("btnNewApiProfile");
    const cancelApiProfileTopButton = runtime.getById("btnCancelApiProfileTop");
    const cancelApiProfileButton = runtime.getById("btnCancelApiProfile");
    const apiProfileFilterBar = runtime.getById("apiProfileFilterBar");
    const apiProfileList = runtime.getById("apiProfileList");
    const apiProfileEditor = runtime.getById("apiProfileEditor");
    const runningHubRegionButtons = Array.from(document.querySelectorAll("[data-runninghub-region]"));
    const workspaceApiSwitcherBtn = runtime.getById("accountRunningHubRegion");
    const workspaceApiSwitcherPopover = runtime.getById("workspaceApiSwitcherPopover");
    const workspaceApiSwitcherList = runtime.getById("workspaceApiSwitcherList");
    const switcherAddApiButton = runtime.getById("btnSwitcherAddApi");
    const switcherManageApiButton = runtime.getById("btnSwitcherManageApi");
    const grsRegionButtons = Array.from(document.querySelectorAll("[data-grs-region]"));
    const thirdPartyProviderButtons = Array.from(document.querySelectorAll("[data-third-party-provider]"));
    const geminiChannelButtons = Array.from(document.querySelectorAll("[data-gemini-channel]"));
    const localeButtons = Array.from(document.querySelectorAll("[data-locale-option]"));
    localeButtons.forEach((button) => {
      button.addEventListener("click", () => {
        const nextLocale = button.getAttribute("data-locale-option") || "zh-CN";
        void applyLocaleSetting(nextLocale, { persist: true, rerender: true });
      });
    });
    const resetAiOptimizeButton = runtime.getById("btnResetAiOptimizeAppId");
    const parseAppButton = runtime.getById("btnParseApp");
    const saveEditingAppButton = runtime.getById("btnSaveEditingApp");
    const deleteEditingAppButton = runtime.getById("btnDeleteEditingApp");
    const saveTemplateButton = runtime.getById("btnSaveTemplate");
    const resetTemplateButton = runtime.getById("btnResetTemplateEditor");
    const loadParseDebugButton = runtime.getById("btnLoadParseDebug");
    const saveThirdPartySettingsButton = runtime.getById("btnSaveThirdPartySettings");
    const refreshGrsModelsButton = runtime.getById("btnRefreshThirdPartyGrsModels");
    const refreshGeminiModelsButton = runtime.getById("btnRefreshThirdPartyGeminiModels");
    const themeImageInput = runtime.getById("themeImageInput");
    const themeImageOpacityInput = runtime.getById("themeImageOpacityInput");
    const clearThemeImageButton = runtime.getById("btnClearThemeImage");
    const clearPromptHistoryButton = runtime.getById("btnClearPromptHistory");
    const fieldIds = [
      "settingsApiKeyInput",
      "settingsApiProfileNameInput",
      "thirdPartyGrsApiKeyInput",
      "thirdPartyGrsChatModelInput",
      "thirdPartyGrsDefaultModelInput",
      "thirdPartyGrsDefaultRatioInput",
      "thirdPartyGrsDefaultResolutionInput",
      "thirdPartyGeminiApiKeyInput",
      "thirdPartyGeminiChatModelInput",
      "thirdPartyGeminiDefaultModelInput",
      "thirdPartyGeminiDefaultRatioInput",
      "thirdPartyGeminiDefaultResolutionInput",
      "thirdPartyMomoEndpointInput",
      "thirdPartyCustomNewApiUrlInput",
      "thirdPartyCustomApiFormatInput"
    ];
    const advancedSettingFieldIds = [
      "settingsPollIntervalInput",
      "settingsTimeoutInput",
      "settingsMaxConcurrentTasksInput",
      "settingsLocalQueueEnabledInput",
      "settingsReuseAppFormValuesInput",
      "settingsRatioOffsetCorrectionInput",
      "settingsAiOptimizeAppIdInput",
      "settingsIrregularSelectionEnabledInput",
      "settingsGenerativeFillContextInput",
      "settingsGenerativeFillMaskExpansionInput",
      "settingsGenerativeFillFeatherInput",
      "settingsAppPickerLayoutInput",
      "settingsPlusModeEnabledInput"
    ];
    const immediateAdvancedFieldIds = new Set([
      "settingsLocalQueueEnabledInput",
      "settingsReuseAppFormValuesInput",
      "settingsRatioOffsetCorrectionInput",
      "settingsIrregularSelectionEnabledInput",
      "settingsAppPickerLayoutInput",
      "settingsPlusModeEnabledInput"
    ]);
    const irregularSelectionSettingFieldIds = new Set([
      "settingsIrregularSelectionEnabledInput",
      "settingsGenerativeFillContextInput",
      "settingsGenerativeFillMaskExpansionInput",
      "settingsGenerativeFillFeatherInput"
    ]);
    let advancedSaveTimer = null;
    let advancedSaveQueue = Promise.resolve();

    bindAppManagerControls();

    if (clearPromptHistoryButton) {
      clearPromptHistoryButton.addEventListener("click", async () => {
        try {
          await modules.promptHistory.clearHistory();
          modules.ui.logToWorkspace("提示词历史已清空。", "info");
        } catch (error) {
          const status = runtime.getById("promptHistorySettingsStatus");
          if (status) runtime.setSummaryStatus(status, `清空提示词历史失败：${error.message}`, "error");
        }
      });
    }

    function scheduleAdvancedSettingsSave(sourceId, options = {}) {
      const sectionLabel = irregularSelectionSettingFieldIds.has(sourceId) ? "不规则选区设置" : "高级设置";
      const run = async () => {
        advancedSaveTimer = null;
        try {
          const saveOperation = advancedSaveQueue
            .catch(() => {})
            .then(() => saveAdvancedSettingsSnapshot({ quiet: true }));
          advancedSaveQueue = saveOperation;
          await saveOperation;
          renderSettingsStatus(`${sectionLabel}已自动保存并立即生效。`, "success");
        } catch (error) {
          renderSettingsStatus(`${sectionLabel}自动保存失败：${error.message}`, "error");
          modules.ui.logToWorkspace(`${sectionLabel}自动保存失败：${error.message}`, "error");
        }
      };

      if (advancedSaveTimer) {
        window.clearTimeout(advancedSaveTimer);
        advancedSaveTimer = null;
      }

      if (options.immediate) {
        void run();
        return;
      }

      renderSettingsStatus(`${sectionLabel}将在停止输入后自动保存。`, "pending");
      advancedSaveTimer = window.setTimeout(run, 450);
    }

    async function persistApiProfileSelection(profile) {
      if (!profile) return;
      const normalized = modules.state.normalizeApiProfileRecord(profile, 0);
      const previousRegion = getCurrentRunningHubRegion();
      const previousActiveId = String(modules.state.state.activeApiProfileId || "");
      const regionChanged = normalized.region !== previousRegion;
      if (previousActiveId === String(normalized.id) && !regionChanged) {
        return;
      }
      apiProfileUiState.confirmDeleteId = "";
      const meta = getApiRegionMeta(normalized.region);
      const nextSettings = modules.state.normalizeSettings({
        ...modules.state.state.settings,
        apiKey: normalized.apiKey,
        runningHubRegion: normalized.region,
        activeApiProfileId: normalized.id
      });
      const saved = await saveSettingsSnapshot(nextSettings, {
        profiles: modules.state.state.apiProfiles,
        statusMessage: pickText(
          "已切换到：{name}（{region}）",
          "Switched to: {name} ({region})",
          { name: normalized.name, region: meta.badgeLabel }
        ),
        logMessage: pickText(
          "已切换 RunningHub API：{name}（{region}）",
          "Switched RunningHub API: {name} ({region})",
          { name: normalized.name, region: meta.badgeLabel }
        )
      });
      await refreshAccountSummary({ apiKey: saved.apiKey, region: saved.runningHubRegion, quiet: true, force: true });
      if (regionChanged && modules.apps && typeof modules.apps.hydrateCurrentApp === "function") {
        await modules.apps.hydrateCurrentApp({ quiet: true });
      }
      renderAccountRechargeActions();
    }

    async function saveApiProfileEditor() {
      const keyInput = runtime.getById("settingsApiKeyInput");
      const nameInput = runtime.getById("settingsApiProfileNameInput");
      const rawKey = String((keyInput && keyInput.value) || "").trim();
      if (!rawKey) {
        throw new Error(pickText("请先粘贴 RunningHub API Key。", "Please paste your RunningHub API Key first."));
      }
      const apiKey = validateRunningHubApiKey(rawKey);
      const draftRegion = modules.state.normalizeRunningHubRegion(apiProfileUiState.draftRegion);
      const rawName = String((nameInput && nameInput.value) || "").trim();
      const existingProfiles = modules.state.normalizeApiProfileList(modules.state.state.apiProfiles);
      const isEdit = apiProfileUiState.editorMode === "edit";
      const editingId = isEdit ? String(apiProfileUiState.editingProfileId || "") : "";
      const now = Date.now();

      const duplicate = existingProfiles.find(
        (item) =>
          String(item.id) !== editingId &&
          item.region === draftRegion &&
          String(item.apiKey).trim().toLowerCase() === apiKey.toLowerCase()
      );
      if (duplicate) {
        throw new Error(
          pickText(
            "该区域已保存相同的 API Key（档案：{name}），无需重复添加。",
            "This API Key is already saved in this region ({name}).",
            { name: duplicate.name }
          )
        );
      }

      const previousRegion = getCurrentRunningHubRegion();
      const previousActive = getActiveApiProfile();
      const meta = getApiRegionMeta(draftRegion);
      let nextProfiles;
      let targetProfile;
      let shouldActivate = true;

      if (isEdit) {
        const index = existingProfiles.findIndex((item) => String(item.id) === editingId);
        if (index < 0) {
          throw new Error(pickText("要编辑的 API 档案不存在。", "API profile to edit no longer exists."));
        }
        targetProfile = modules.state.normalizeApiProfileRecord({
          ...existingProfiles[index],
          name: rawName || existingProfiles[index].name,
          apiKey,
          region: draftRegion,
          updatedAt: now
        }, index);
        nextProfiles = existingProfiles.slice();
        nextProfiles[index] = targetProfile;
        shouldActivate = !previousActive || String(previousActive.id) === String(targetProfile.id);
      } else {
        const regionCount = existingProfiles.filter((item) => item.region === draftRegion).length;
        const defaultName = `${meta.fullLabel} API ${regionCount + 1}`;
        targetProfile = modules.state.normalizeApiProfileRecord({
          name: rawName || defaultName,
          apiKey,
          region: draftRegion,
          createdAt: now,
          updatedAt: now
        }, existingProfiles.length);
        nextProfiles = [targetProfile, ...existingProfiles];
        shouldActivate = true;
      }

      const activeAfterSave = shouldActivate ? targetProfile : previousActive;
      const nextSettings = modules.state.normalizeSettings({
        ...modules.state.state.settings,
        apiKey: activeAfterSave ? activeAfterSave.apiKey : "",
        runningHubRegion: activeAfterSave ? activeAfterSave.region : draftRegion,
        activeApiProfileId: activeAfterSave ? activeAfterSave.id : ""
      });

      apiProfileUiState.editorMode = "closed";
      apiProfileUiState.editingProfileId = "";
      apiProfileUiState.confirmDeleteId = "";
      if (apiProfileUiState.filterRegion !== "all" && apiProfileUiState.filterRegion !== targetProfile.region) {
        apiProfileUiState.filterRegion = "all";
      }
      setApiKeyVisibility(false);

      const saved = await saveSettingsSnapshot(nextSettings, {
        profiles: nextProfiles,
        statusMessage: shouldActivate
          ? pickText(
              "已保存并启用：{name}（{region}）",
              "Saved & activated: {name} ({region})",
              { name: targetProfile.name, region: meta.badgeLabel }
            )
          : pickText(
              "已更新档案：{name}（{region}）",
              "Updated profile: {name} ({region})",
              { name: targetProfile.name, region: meta.badgeLabel }
            ),
        logMessage: shouldActivate
          ? pickText(
              "已保存并启用 RunningHub API：{name}（{region}）",
              "Saved & activated RunningHub API: {name} ({region})",
              { name: targetProfile.name, region: meta.badgeLabel }
            )
          : pickText(
              "已更新 RunningHub API 档案：{name}（{region}）",
              "Updated RunningHub API profile: {name} ({region})",
              { name: targetProfile.name, region: meta.badgeLabel }
            )
      });

      if (shouldActivate) {
        await refreshAccountSummary({ apiKey: saved.apiKey, region: saved.runningHubRegion, quiet: true, force: true });
        if (saved.runningHubRegion !== previousRegion && modules.apps && typeof modules.apps.hydrateCurrentApp === "function") {
          await modules.apps.hydrateCurrentApp({ quiet: true });
        }
      }
      renderAccountRechargeActions();
      return saved;
    }

    async function deleteApiProfileById(profileId) {
      const existingProfiles = modules.state.normalizeApiProfileList(modules.state.state.apiProfiles);
      const target = existingProfiles.find((item) => String(item.id) === String(profileId || ""));
      if (!target) return;

      const previousActive = getActiveApiProfile();
      const previousRegion = getCurrentRunningHubRegion();
      const wasActive = Boolean(previousActive && String(previousActive.id) === String(target.id));
      const nextProfiles = modules.state.normalizeApiProfileList(
        existingProfiles.filter((item) => String(item.id) !== String(target.id))
      );

      let nextActive = previousActive;
      if (wasActive) {
        nextActive =
          nextProfiles.find((item) => item.region === previousRegion) ||
          nextProfiles[0] ||
          null;
      }

      apiProfileUiState.confirmDeleteId = "";
      if (nextProfiles.length === 0) {
        apiProfileUiState.editorMode = "create";
        apiProfileUiState.editingProfileId = "";
        apiProfileUiState.draftRegion = previousRegion;
        const keyInput = runtime.getById("settingsApiKeyInput");
        const nameInput = runtime.getById("settingsApiProfileNameInput");
        if (keyInput) keyInput.value = "";
        if (nameInput) nameInput.value = "";
      }

      const nextSettings = modules.state.normalizeSettings({
        ...modules.state.state.settings,
        apiKey: nextActive ? nextActive.apiKey : "",
        runningHubRegion: nextActive ? nextActive.region : previousRegion,
        activeApiProfileId: nextActive ? nextActive.id : ""
      });

      const saved = await saveSettingsSnapshot(nextSettings, {
        profiles: nextProfiles,
        quiet: true,
        logMessage: pickText("已删除 API 档案：{name}", "Deleted API profile: {name}", { name: target.name })
      });
      if (wasActive) {
        await refreshAccountSummary({ apiKey: saved.apiKey, region: saved.runningHubRegion, quiet: true, force: true });
        if (saved.runningHubRegion !== previousRegion && modules.apps && typeof modules.apps.hydrateCurrentApp === "function") {
          await modules.apps.hydrateCurrentApp({ quiet: true });
        }
      }
      renderAccountRechargeActions();
      renderSettingsStatus(
        pickText("已删除 API 档案：{name}", "Deleted API profile: {name}", { name: target.name }),
        "warn"
      );
    }

    runningHubRegionButtons.forEach((button) => {
      button.addEventListener("click", () => {
        const nextRegion = modules.state.normalizeRunningHubRegion(button.getAttribute("data-runninghub-region"));
        if (nextRegion === apiProfileUiState.draftRegion) return;
        apiProfileUiState.draftRegion = nextRegion;
        const allProfiles = modules.state.normalizeApiProfileList(modules.state.state.apiProfiles);
        if (allProfiles.length === 0) {
          modules.state.state.settings = modules.state.normalizeSettings({
            ...modules.state.state.settings,
            runningHubRegion: nextRegion
          });
          renderAccountRechargeActions();
        }
        renderRunningHubRegionControl(nextRegion);
      });
    });

    grsRegionButtons.forEach((button) => {
      button.addEventListener("click", async () => {
        if (button.classList.contains("is-active")) return;
        const previousThirdParty = modules.state.normalizeThirdPartySettings(modules.state.state.thirdPartySettings);
        grsRegionButtons.forEach((item) => { item.disabled = true; });
        const statusEl = runtime.getById("thirdPartyStatusSummary");
        try {
          renderGrsRegionControl(button.getAttribute("data-grs-region"));
          runtime.setSummaryStatus(statusEl, "正在切换 GRS 服务节点...", "info");
          await saveSettingsSnapshot(readSettingsForm());
          const regionConfig = modules.state.getGrsRegionConfig(modules.state.state.thirdPartySettings.grs.region);
          runtime.setSummaryStatus(statusEl, `已切换到 GRS ${regionConfig.label}。`, "success");
        } catch (error) {
          modules.state.state.thirdPartySettings = previousThirdParty;
          fillThirdPartySettingsForm(previousThirdParty);
          runtime.setSummaryStatus(statusEl, `切换 GRS 节点失败：${error.message}`, "error");
        } finally {
          grsRegionButtons.forEach((item) => { item.disabled = false; });
        }
      });
    });

    thirdPartyProviderButtons.forEach((button) => {
      button.addEventListener("click", () => {
        const provider = button.getAttribute("data-third-party-provider") === "gemini" ? "gemini" : "grs";
        if (provider === getSelectedThirdPartyProvider()) return;
        const snapshot = readThirdPartySettingsForm();
        modules.state.state.thirdPartySettings = modules.state.normalizeThirdPartySettings({ ...snapshot, provider });
        fillThirdPartySettingsForm(modules.state.state.thirdPartySettings);
        refreshThirdPartyWorkspacePreview();
        renderSettingsStatus("检测到未保存的供应商切换。", "pending");
      });
    });
    runtime.getById("btnCopyAndOpenRunningHubInvite")?.addEventListener("click", async () => {
      const region = getEffectiveEditorRegion();
      const invite = modules.state.getRunningHubInviteConfig(region);
      const regionLabel = region === modules.state.RUNNINGHUB_REGIONS.GLOBAL ? pickText("国际版", "Global") : pickText("国内版", "CN");
      const copied = await copyTextToClipboard(invite.code);
      const statusEl = runtime.getById("runningHubInviteStatus");
      const msg = copied
        ? pickText(
            "已复制{region}邀请码 {code}，正在打开填写页（请点页面底部「填写邀请码」粘贴）。",
            "Copied {region} code {code}. Opening invite page — click \"Enter Invite Code\" at the bottom to paste.",
            { region: regionLabel, code: invite.code }
          )
        : pickText(
            "请手动输入{region}邀请码 {code}，正在打开填写页。",
            "Opening invite page. Please enter {region} code: {code}.",
            { region: regionLabel, code: invite.code }
          );
      await openRunningHubInviteUrl(invite.inviteUrl, `RunningHub ${regionLabel} 邀请填写页`, statusEl, msg);
    });

    runtime.getById("btnOpenRunningHubInviteRegister")?.addEventListener("click", async () => {
      const region = getEffectiveEditorRegion();
      const invite = modules.state.getRunningHubInviteConfig(region);
      const regionLabel = region === modules.state.RUNNINGHUB_REGIONS.GLOBAL ? pickText("国际版", "Global") : pickText("国内版", "CN");
      const statusEl = runtime.getById("runningHubInviteStatus");
      const msg = pickText(
        "已打开 RunningHub {region}专属邀请注册页（注册后自动关联 {code}）。",
        "Opened RunningHub {region} invite sign-up page (auto-binds {code}).",
        { region: regionLabel, code: invite.code }
      );
      await openRunningHubInviteUrl(invite.registerUrl, `RunningHub ${regionLabel} 邀请注册页`, statusEl, msg);
    });

    runtime.getById("btnMarkRunningHubInviteFilled")?.addEventListener("click", () => {
      void setRunningHubInviteStatus(
        "filled",
        pickText("太感谢啦！你的支持就是像素起子持续免费更新的最大动力 ♥", "Thank you so much for supporting PixelRunner ♥")
      );
    });

    runtime.getById("btnDismissRunningHubInvite")?.addEventListener("click", () => {
      void setRunningHubInviteStatus("dismissed", "");
    });

    runtime.getById("btnExpandRunningHubInvite")?.addEventListener("click", () => {
      void setRunningHubInviteStatus("", "");
    });

    [
      ["btnRunningHubApiKeyPage", () => getRunningHubAccountPages(getEffectiveEditorRegion()), "apiKey", "runningHubAccountLinkStatus"],
      ["btnGrsApiKeyPage", () => getThirdPartyAccountPages("grs"), "apiKey", "grsAccountLinkStatus"],
      ["btnGrsRechargePage", () => getThirdPartyAccountPages("grs"), "recharge", "grsAccountLinkStatus"],
      ["btnNewApiKeyPage", () => getThirdPartyAccountPages(getSelectedGeminiChannel()), "apiKey", "newApiAccountLinkStatus"],
      ["btnNewRechargePage", () => getThirdPartyAccountPages(getSelectedGeminiChannel()), "recharge", "newApiAccountLinkStatus"],
      ["btnAccountRecharge", getWorkspaceAccountPages, "recharge", "accountLinkStatus"]
    ].forEach(([id, getPages, action, statusId]) => {
      runtime.getById(id)?.addEventListener("click", () => void openAccountPage(getPages(), action, statusId));
    });
geminiChannelButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const channelId = modules.state.normalizeGeminiChannelId(button.getAttribute("data-gemini-channel"));
    if (channelId === getSelectedGeminiChannel()) return;
    const snapshot = readThirdPartySettingsForm();
    modules.state.state.thirdPartySettings = modules.state.normalizeThirdPartySettings({
      ...snapshot,
      gemini: { ...snapshot.gemini, channelId }
    });
    fillThirdPartySettingsForm(modules.state.state.thirdPartySettings);
    refreshThirdPartyWorkspacePreview();
    renderSettingsStatus("检测到未保存的 Gemini 渠道切换。", "pending");
  });
});

const momoEndpointSelect = runtime.getById("thirdPartyMomoEndpointInput");
if (momoEndpointSelect) {
  momoEndpointSelect.addEventListener("change", () => {
    modules.state.state.thirdPartySettings = readThirdPartySettingsForm();
    refreshThirdPartyWorkspacePreview();
    renderSettingsStatus("检测到未保存的服务地址修改。", "pending");
  });
}

const customNewApiUrlInput = runtime.getById("thirdPartyCustomNewApiUrlInput");
if (customNewApiUrlInput) {
  customNewApiUrlInput.addEventListener("change", () => {
    modules.state.state.thirdPartySettings = readThirdPartySettingsForm();
    refreshThirdPartyWorkspacePreview();
    renderSettingsStatus("检测到未保存的服务地址修改。", "pending");
  });
}

const customApiFormatInput = runtime.getById("thirdPartyCustomApiFormatInput");
if (customApiFormatInput) {
  customApiFormatInput.addEventListener("change", () => {
    modules.state.state.thirdPartySettings = readThirdPartySettingsForm();
    refreshThirdPartyWorkspacePreview();
    renderSettingsStatus("检测到未保存的接口协议格式修改。", "pending");
  });
}

    if (apiProfileFilterBar) {
      apiProfileFilterBar.addEventListener("click", (event) => {
        const button = event.target && event.target.closest("[data-api-filter]");
        if (!button) return;
        const nextFilter = button.getAttribute("data-api-filter") || "all";
        if (nextFilter === apiProfileUiState.filterRegion) return;
        apiProfileUiState.filterRegion = nextFilter;
        apiProfileUiState.confirmDeleteId = "";
        renderApiProfileControls();
      });
    }

    if (apiProfileList) {
      apiProfileList.addEventListener("click", async (event) => {
        const target = event.target && event.target.closest("[data-api-action]");
        if (!target) return;
        const action = target.getAttribute("data-api-action");
        const profileId = target.getAttribute("data-api-profile-id");
        if (action === "create-in-region") {
          openApiProfileEditor({ mode: "create", region: target.getAttribute("data-api-region") });
          return;
        }
        if (action === "select" && profileId) {
          const profile = modules.state.state.apiProfiles.find((item) => String(item.id) === String(profileId));
          if (!profile) return;
          try {
            await persistApiProfileSelection(profile);
          } catch (error) {
            renderSettingsStatus(
              pickText("切换 API 档案失败：{msg}", "Failed to switch API profile: {msg}", { msg: error.message }),
              "error"
            );
          }
          return;
        }
        if (action === "edit" && profileId) {
          openApiProfileEditor({ mode: "edit", profileId });
          return;
        }
        if (action === "delete-ask" && profileId) {
          apiProfileUiState.confirmDeleteId =
            String(apiProfileUiState.confirmDeleteId) === String(profileId) ? "" : String(profileId);
          renderApiProfileControls();
          return;
        }
        if (action === "delete-cancel") {
          apiProfileUiState.confirmDeleteId = "";
          renderApiProfileControls();
          return;
        }
        if (action === "delete-confirm" && profileId) {
          try {
            await deleteApiProfileById(profileId);
          } catch (error) {
            renderSettingsStatus(
              pickText("删除 API 档案失败：{msg}", "Failed to delete API profile: {msg}", { msg: error.message }),
              "error"
            );
          }
        }
      });
    }

    if (newApiProfileButton) {
      newApiProfileButton.addEventListener("click", () => {
        openApiProfileEditor({ mode: "create" });
      });
    }

    [cancelApiProfileTopButton, cancelApiProfileButton].forEach((button) => {
      if (!button) return;
      button.addEventListener("click", () => {
        closeApiProfileEditor();
      });
    });

    if (apiProfileEditor) {
      apiProfileEditor.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && modules.state.normalizeApiProfileList(modules.state.state.apiProfiles).length > 0) {
          event.preventDefault();
          closeApiProfileEditor();
        }
      });
    }

    const viewSettingsEl = runtime.getById("viewSettings");
    if (viewSettingsEl) {
      viewSettingsEl.addEventListener("guide-reveal", (event) => {
        const targetId = event && event.detail ? event.detail.targetId : "";
        const editorTargets = new Set([
          "runningHubRegionControl",
          "btnRunningHubApiKeyPage",
          "settingsApiKeyInput",
          "settingsApiProfileNameInput",
          "btnSaveSettings"
        ]);
        if (editorTargets.has(targetId) && apiProfileUiState.editorMode === "closed") {
          openApiProfileEditor({ mode: "create", focus: false });
        }
      });
    }

    if (workspaceApiSwitcherBtn) {
      workspaceApiSwitcherBtn.addEventListener("click", (event) => {
        event.preventDefault();
        toggleWorkspaceApiSwitcher();
      });
    }

    if (workspaceApiSwitcherList) {
      workspaceApiSwitcherList.addEventListener("click", async (event) => {
        const item = event.target && event.target.closest("[data-switcher-profile-id]");
        if (!item) return;
        const profileId = item.getAttribute("data-switcher-profile-id");
        const profile = modules.state.state.apiProfiles.find((entry) => String(entry.id) === String(profileId));
        closeWorkspaceApiSwitcher();
        if (!profile) return;
        try {
          await persistApiProfileSelection(profile);
        } catch (error) {
          modules.ui?.logToWorkspace?.(`切换 API 档案失败：${error.message}`, "error");
        }
      });
    }

    if (switcherAddApiButton) {
      switcherAddApiButton.addEventListener("click", () => {
        closeWorkspaceApiSwitcher();
        modules.ui?.setActiveView?.("tabSettings");
        openApiProfileEditor({ mode: "create" });
        runtime.getById("runningHubApiCard")?.scrollIntoView({ block: "nearest" });
      });
    }

    if (switcherManageApiButton) {
      switcherManageApiButton.addEventListener("click", () => {
        closeWorkspaceApiSwitcher();
        modules.ui?.setActiveView?.("tabSettings");
        if (modules.state.normalizeApiProfileList(modules.state.state.apiProfiles).length > 0) {
          closeApiProfileEditor();
        }
        runtime.getById("runningHubApiCard")?.scrollIntoView({ block: "start" });
      });
    }

    document.addEventListener("pointerdown", (event) => {
      if (!apiSwitcherState.open) return;
      const target = event && event.target;
      if (workspaceApiSwitcherPopover && target && workspaceApiSwitcherPopover.contains(target)) return;
      if (workspaceApiSwitcherBtn && target && workspaceApiSwitcherBtn.contains(target)) return;
      closeWorkspaceApiSwitcher();
    }, true);

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && apiSwitcherState.open) {
        event.preventDefault();
        closeWorkspaceApiSwitcher();
        workspaceApiSwitcherBtn?.focus?.();
      }
    });

    global.addEventListener("resize", () => {
      if (apiSwitcherState.open) positionWorkspaceApiSwitcher();
    });

    runtime.getById("appMain")?.addEventListener("scroll", () => {
      if (apiSwitcherState.open) closeWorkspaceApiSwitcher();
    }, { passive: true });

    document.querySelectorAll(".theme-style-card[data-theme-style]").forEach((button) => {
      button.addEventListener("click", async () => {
        const style = String(button.getAttribute("data-theme-style") || "business");
        try {
          await saveThemeSnapshot({
            ...modules.state.state.theme,
            style,
            glass: Boolean(modules.state.state.theme.customImage || style === "glass")
          });
        } catch (error) {
          runtime.setSummaryStatus(runtime.getById("themeStatusSummary"), pickText("风格保存失败：{msg}", "Failed to save style: {msg}", { msg: error.message }), "error");
        }
      });
    });

    document.querySelectorAll(".theme-swatch[data-theme-preset]").forEach((button) => {
      button.addEventListener("click", async () => {
        const preset = String(button.getAttribute("data-theme-preset") || "focus");
        const hasCustomImage = Boolean(modules.state.state.theme && modules.state.state.theme.customImage);
        try {
          await saveThemeSnapshot({
            ...modules.state.state.theme,
            preset: hasCustomImage ? "custom" : preset,
            basePreset: preset,
            glass: Boolean(hasCustomImage || modules.state.state.theme.style === "glass")
          });
        } catch (error) {
          runtime.setSummaryStatus(runtime.getById("themeStatusSummary"), pickText("配色保存失败：{msg}", "Failed to save palette: {msg}", { msg: error.message }), "error");
        }
      });
    });

    if (themeImageInput) {
      themeImageInput.addEventListener("change", async () => {
        const file = themeImageInput.files && themeImageInput.files[0];
        if (!file) return;
        try {
          const dataUrl = await readImageFileAsDataUrl(file);
          const skinDataUrl = await compressThemeImageDataUrl(dataUrl);
          const nextOpacity =
            Number(modules.state.state.theme && modules.state.state.theme.customImageOpacity) > 0
              ? Number(modules.state.state.theme.customImageOpacity)
              : 100;
          await saveThemeSnapshot({
            ...modules.state.state.theme,
            preset: "custom",
            basePreset:
              modules.state.state.theme.preset === "custom"
                ? modules.state.state.theme.basePreset || "classic"
                : modules.state.state.theme.preset || "classic",
            customImage: skinDataUrl,
            customImageName: String(file.name || "自定义照片"),
            customImageOpacity: nextOpacity,
            glass: true
          });
          runtime.setSummaryStatus(
            runtime.getById("themeStatusSummary"),
            pickText(
              "自定义主题已启用：{name}（{opacity}%，约 {kb} KB）。",
              "Custom background applied: {name} ({opacity}%, ~{kb} KB).",
              { name: file.name || pickText("背景照片", "Image"), opacity: nextOpacity, kb: Math.ceil(skinDataUrl.length / 1024) }
            ),
            "success"
          );
        } catch (error) {
          runtime.setSummaryStatus(
            runtime.getById("themeStatusSummary"),
            pickText("主题照片应用失败：{msg}", "Failed to apply background image: {msg}", { msg: error.message }),
            "error"
          );
        } finally {
          themeImageInput.value = "";
        }
      });
    }

    if (themeImageOpacityInput) {
      themeImageOpacityInput.addEventListener("input", () => {
        const nextOpacity = Math.min(100, Math.max(0, Math.round(Number(themeImageOpacityInput.value) || 0)));
        const hasCustomImage = Boolean(modules.state.state.theme && modules.state.state.theme.customImage);
        syncThemeOpacityUi(nextOpacity, hasCustomImage);
        if (hasCustomImage) {
          document.documentElement.style.setProperty("--theme-image-opacity", String(nextOpacity / 100));
          modules.state.state.theme = {
            ...modules.state.state.theme,
            customImageOpacity: nextOpacity
          };
        }
      });
      themeImageOpacityInput.addEventListener("change", async () => {
        const nextOpacity = Math.min(100, Math.max(0, Math.round(Number(themeImageOpacityInput.value) || 0)));
        if (!modules.state.state.theme || !modules.state.state.theme.customImage) return;
        try {
          await saveThemeSnapshot({
            ...modules.state.state.theme,
            customImageOpacity: nextOpacity
          });
        } catch (error) {
          runtime.setSummaryStatus(
            runtime.getById("themeStatusSummary"),
            pickText("不透明度保存失败：{msg}", "Failed to save opacity: {msg}", { msg: error.message }),
            "error"
          );
        }
      });
    }

    if (clearThemeImageButton) {
      clearThemeImageButton.addEventListener("click", async () => {
        await saveThemeSnapshot({
          ...modules.state.state.theme,
          preset:
            modules.state.state.theme.preset === "custom"
              ? modules.state.state.theme.basePreset || "focus"
              : modules.state.state.theme.preset,
          basePreset: modules.state.state.theme.basePreset || "focus",
          customImage: "",
          customImageName: "",
          glass: modules.state.state.theme.style === "glass"
        });
      });
    }

    fieldIds.forEach((id) => {
      const element = runtime.getById(id);
      if (!element) return;
      if (id === "thirdPartyGrsDefaultModelInput") {
        element.addEventListener("change", () => {
          fillThirdPartyCapabilitySelects(
            element.value,
            runtime.getById("thirdPartyGrsDefaultRatioInput")?.value,
            runtime.getById("thirdPartyGrsDefaultResolutionInput")?.value
          );
        });
      }
      if (["thirdPartyGeminiDefaultModelInput", "thirdPartyGeminiDefaultRatioInput", "thirdPartyGeminiDefaultResolutionInput"].includes(id)) {
        element.addEventListener("change", () => {
          if (id === "thirdPartyGeminiDefaultModelInput") {
            fillGeminiCapabilitySelects(
              element.value,
              runtime.getById("thirdPartyGeminiDefaultRatioInput")?.value,
              runtime.getById("thirdPartyGeminiDefaultResolutionInput")?.value,
              getSelectedGeminiChannel()
            );
          }
          modules.state.state.thirdPartySettings = readThirdPartySettingsForm();
          refreshThirdPartyWorkspacePreview();
        });
      }
      element.addEventListener("input", () => renderSettingsStatus("检测到未保存修改。", "pending"));
    });

    if (refreshGrsModelsButton) {
      refreshGrsModelsButton.addEventListener("click", async () => {
        const statusEl = runtime.getById("thirdPartyStatusSummary");
        const snapshot = readThirdPartySettingsForm();
        const grs = snapshot.grs;
        if (!String(grs.apiKey || "").trim()) {
          runtime.setSummaryStatus(statusEl, "请先填写 GRS API Key。", "warn");
          return;
        }
        if (!modules.runtime.isPluginRuntime()) {
          runtime.setSummaryStatus(statusEl, "浏览器预览模式无法请求 GRS 模型列表。", "warn");
          return;
        }
        refreshGrsModelsButton.disabled = true;
        runtime.setSummaryStatus(statusEl, "正在从 GRS 获取模型列表...", "info");
        try {
          const result = await modules.runtime.callHost(
            "thirdParty.grs.listModels",
            [{ config: grs, kind: "all" }],
            { timeoutMs: 30000 }
          );
          const normalizeModels = (models) => (Array.isArray(models) ? models : [])
            .map((model) => String(model && (model.id || model.name) || model || "").replace(/^models\//i, "").trim())
            .filter((model, index, list) => model && list.indexOf(model) === index);
          const remoteModels = normalizeModels(result && result.models);
          const imageModels = normalizeModels(result && result.imageModels);
          const chatModels = normalizeModels(result && result.chatModels);
          if (!remoteModels.length && !imageModels.length && !chatModels.length) {
            throw new Error("GRS 未返回可用模型");
          }
          const effectiveImageModels = imageModels.length ? imageModels : grs.imageModels;
          const effectiveChatModels = chatModels.length ? chatModels : grs.chatModels;
          if (!effectiveImageModels.length && !effectiveChatModels.length) {
            throw new Error("GRS 未返回可用的生图或文字模型");
          }
          const nextGrs = {
            ...grs,
            imageModels: effectiveImageModels,
            chatModels: effectiveChatModels,
            selectedModel: effectiveImageModels.includes(grs.selectedModel) ? grs.selectedModel : (effectiveImageModels[0] || ""),
            chatModel: effectiveChatModels.includes(grs.chatModel) ? grs.chatModel : (effectiveChatModels[0] || "")
          };
          modules.state.state.thirdPartySettings = modules.state.normalizeThirdPartySettings({
            ...snapshot,
            grs: nextGrs
          });
          fillThirdPartySettingsForm(modules.state.state.thirdPartySettings);
          refreshThirdPartyWorkspacePreview();
          runtime.setSummaryStatus(
            statusEl,
            `已获取 ${effectiveImageModels.length} 个生图模型、${effectiveChatModels.length} 个文字模型，请保存第三方设置。`,
            "success"
          );
        } catch (error) {
          runtime.setSummaryStatus(statusEl, `模型刷新失败，已保留现有列表：${error.message}`, "error");
        } finally {
          refreshGrsModelsButton.disabled = false;
        }
      });
    }

    if (refreshGeminiModelsButton) {
      refreshGeminiModelsButton.addEventListener("click", async () => {
        const statusEl = runtime.getById("thirdPartyStatusSummary");
        const snapshot = readThirdPartySettingsForm();
        const gemini = snapshot.gemini;
        const active = gemini.channels?.[gemini.channelId] || gemini;
        if (gemini.channelId === "custom" && !String(active.apiUrl || "").trim()) {
          runtime.setSummaryStatus(statusEl, "请先填写有效的 NewAPI 服务根地址。", "warn");
          return;
        }
        if (!String(active.apiKey || "").trim()) {
          runtime.setSummaryStatus(statusEl, "请先填写当前 NewAPI 渠道的 API Key。", "warn");
          return;
        }
        if (!modules.runtime.isPluginRuntime()) {
          runtime.setSummaryStatus(statusEl, "浏览器预览模式无法请求 NewAPI 模型列表。", "warn");
          return;
        }
        refreshGeminiModelsButton.disabled = true;
        runtime.setSummaryStatus(statusEl, `正在从 ${modules.state.getGeminiChannelPreset(gemini.channelId).label} 获取模型...`, "info");
        try {
          const result = await modules.runtime.callHost(
            "thirdParty.gemini.listModels",
            [{ config: { ...active, channelId: gemini.channelId } }],
            { timeoutMs: 30000 }
          );
          const remoteModels = (Array.isArray(result && result.models) ? result.models : [])
            .map((model) => String(model && (model.id || model.name) || model || "").replace(/^models\//i, "").trim())
            .filter((model, index, models) => model && models.indexOf(model) === index);
          if (!remoteModels.length) throw new Error("渠道未返回可用模型");
          const imageModels = (Array.isArray(result && result.imageModels) ? result.imageModels : [])
            .map((model) => String(model || "").replace(/^models\//i, "").trim())
            .filter((model, index, models) => model && models.indexOf(model) === index);
          const textModels = (Array.isArray(result && result.chatModels) ? result.chatModels : [])
            .map((model) => String(model || "").replace(/^models\//i, "").trim())
            .filter((model, index, models) => model && models.indexOf(model) === index);
          const effectiveImageModels = imageModels.length ? imageModels : active.imageModels.filter(
            model => !modules.state.isMomoChannel(gemini.channelId, active.apiUrl) || !/^midjourney$/i.test(model)
          );
          const effectiveChatModels = textModels.length ? textModels : active.chatModels;
          if (!effectiveImageModels.length && !effectiveChatModels.length) {
            throw new Error("当前渠道未返回可用的生图或文字模型");
          }
          const nextChannel = {
            ...active,
            imageModels: effectiveImageModels,
            chatModels: effectiveChatModels,
            selectedModel: effectiveImageModels.includes(active.selectedModel) ? active.selectedModel : (effectiveImageModels[0] || ""),
            chatModel: effectiveChatModels.includes(active.chatModel) ? active.chatModel : (effectiveChatModels[0] || "")
          };
          modules.state.state.thirdPartySettings = modules.state.normalizeThirdPartySettings({
            ...snapshot,
            gemini: {
              ...gemini,
              channels: { ...gemini.channels, [gemini.channelId]: nextChannel }
            }
          });
          fillThirdPartySettingsForm(modules.state.state.thirdPartySettings);
          refreshThirdPartyWorkspacePreview();
          runtime.setSummaryStatus(
            statusEl,
            `已获取 ${imageModels.length} 个生图模型、${textModels.length} 个文字模型，请保存第三方设置。`,
            "success"
          );
        } catch (error) {
          runtime.setSummaryStatus(statusEl, `模型刷新失败，已保留现有列表：${error.message}`, "error");
        } finally {
          refreshGeminiModelsButton.disabled = false;
        }
      });
    }

    if (saveThirdPartySettingsButton) {
      saveThirdPartySettingsButton.addEventListener("click", async () => {
        const statusEl = runtime.getById("thirdPartyStatusSummary");
        saveThirdPartySettingsButton.disabled = true;
        runtime.setSummaryStatus(statusEl, "正在保存第三方设置...", "info");
        try {
          await saveSettingsSnapshot(readSettingsForm());
          const descriptor = modules.state.getThirdPartyProviderDescriptor();
          runtime.setSummaryStatus(
            statusEl,
            `第三方设置已保存 · ${descriptor.label} · ${descriptor.config.selectedModel || "请刷新模型列表"}`,
            "success"
          );
        } catch (error) {
          runtime.setSummaryStatus(statusEl, `第三方设置保存失败：${error.message}`, "error");
        } finally {
          saveThirdPartySettingsButton.disabled = false;
        }
      });
    }

    advancedSettingFieldIds.forEach((id) => {
      const element = runtime.getById(id);
      if (!element) return;
      const eventName = element.type === "checkbox" ? "change" : "input";
      element.addEventListener(eventName, () => {
        if (irregularSelectionSettingFieldIds.has(id)) {
          modules.state.state.settings = readAdvancedSettingsForm();
        }
        if (id === "settingsMaxConcurrentTasksInput") {
          const previewSettings = modules.state.normalizeSettings({
            ...modules.state.state.settings,
            maxConcurrentTasks: element.value
          });
          modules.state.state.settings.maxConcurrentTasks = previewSettings.maxConcurrentTasks;
          if (modules.workspace && typeof modules.workspace.flushQueuedTasks === "function") {
            modules.workspace.flushQueuedTasks();
          } else if (modules.workspace && typeof modules.workspace.updateRunButtonState === "function") {
            modules.workspace.updateRunButtonState();
          }
        }
        if (id === "settingsLocalQueueEnabledInput") {
          const previewSettings = modules.state.normalizeSettings({
            ...modules.state.state.settings,
            localQueueEnabled: element.checked === true
          });
          modules.state.state.settings.localQueueEnabled = previewSettings.localQueueEnabled;
          if (modules.workspace && typeof modules.workspace.flushQueuedTasks === "function") {
            modules.workspace.flushQueuedTasks();
          } else if (modules.workspace && typeof modules.workspace.updateRunButtonState === "function") {
            modules.workspace.updateRunButtonState();
          }
        }
        if (id === "settingsRatioOffsetCorrectionInput") {
          const previewSettings = modules.state.normalizeSettings({
            ...modules.state.state.settings,
            ratioOffsetCorrectionEnabled: element.checked === true
          });
          modules.state.state.settings.ratioOffsetCorrectionEnabled = previewSettings.ratioOffsetCorrectionEnabled;
          if (modules.workspace && typeof modules.workspace.updateRunButtonState === "function") {
            modules.workspace.updateRunButtonState();
          }
        }
        scheduleAdvancedSettingsSave(id, { immediate: immediateAdvancedFieldIds.has(id) });
      });
    });

    if (saveButton) {
      saveButton.addEventListener("click", async () => {
        saveButton.disabled = true;
        renderSettingsStatus(pickText("正在保存 API 档案...", "Saving API profile..."), "info");
        try {
          await saveApiProfileEditor();
        } catch (error) {
          renderSettingsStatus(
            pickText("API 档案保存失败：{msg}", "Failed to save API profile: {msg}", { msg: error.message }),
            "error"
          );
          renderSettingsDiagnostics("保存设置时发生错误，请检查宿主桥接与当前环境。", {
            runtime: modules.state.state.hostRuntime,
            hasApiKey: Boolean(modules.state.state.settings.apiKey)
          });
          modules.ui.logToWorkspace(`设置保存失败：${error.message}`, "error");
        } finally {
          saveButton.disabled = false;
        }
      });
    }

    if (resetButton) {
      setApiKeyVisibility(false);
      resetButton.addEventListener("click", () => {
        const input = runtime.getById("settingsApiKeyInput");
        const visible = input ? input.type !== "password" : false;
        setApiKeyVisibility(!visible);
      });
    }

    if (resetAiOptimizeButton) {
      resetAiOptimizeButton.addEventListener("click", async () => {
        const input = runtime.getById("settingsAiOptimizeAppIdInput");
        if (input) input.value = modules.state.getDefaultAiOptimizeAppId(getCurrentRunningHubRegion());
        scheduleAdvancedSettingsSave("settingsAiOptimizeAppIdInput", { immediate: true });
      });
    }

    if (parseAppButton) {
      parseAppButton.addEventListener("click", async () => {
        parseAppButton.disabled = true;
        try {
          const parsed = await modules.apps.parseAppReference();
          if (parsed) {
            renderSettingsDiagnostics(
              `应用解析完成：${parsed.name || parsed.appId || "未命名应用"}。`,
              {
                runtime: modules.state.state.hostRuntime,
                hasApiKey: Boolean(modules.state.state.settings.apiKey)
              }
            );
          }
        } catch (error) {
          runtime.setSummaryStatus(runtime.getById("appEditorStatus"), error.message, "error");
        } finally {
          parseAppButton.disabled = false;
        }
      });
    }

    ["appEditorAppIdInput", "appEditorNameInput", "appEditorDescriptionInput", "appEditorPreviewImageInput", "appEditorInputsInput"].forEach((id) => {
      const element = runtime.getById(id);
      if (!element) return;
      element.addEventListener("input", () => {
        if (id === "appEditorInputsInput") {
          modules.apps.renderAppInputsSummary(element.value || "[]");
        }
        runtime.setSummaryStatus(
          runtime.getById("appEditorStatus"),
          modules.state.state.editingAppId
            ? "已修改当前应用，记得保存。"
            : "输入应用 ID 或链接后解析，确认名称后保存。",
          "pending"
        );
      });
    });

    if (saveEditingAppButton) {
      saveEditingAppButton.addEventListener("click", async () => {
        try {
          await modules.apps.saveEditedApp();
          runtime.setSummaryStatus(runtime.getById("savedAppsSummary"), "应用已保存。", "success");
        } catch (error) {
          runtime.setSummaryStatus(runtime.getById("appEditorStatus"), `保存失败：${error.message}`, "error");
        }
      });
    }

    if (deleteEditingAppButton) {
      deleteEditingAppButton.addEventListener("click", async () => {
        if (!modules.state.state.editingAppId) return;
        await modules.apps.deleteAppById(modules.state.state.editingAppId);
        runtime.setSummaryStatus(runtime.getById("savedAppsSummary"), "应用已删除。", "warn");
      });
    }

    if (resetTemplateButton) {
      resetTemplateButton.addEventListener("click", async () => {
        await modules.templates.fillTemplateEditor(null);
      });
    }

    if (loadParseDebugButton) {
      loadParseDebugButton.addEventListener("click", async () => {
        try {
          const debug = await loadParseDebug();
          renderSettingsDiagnostics(
            debug ? "已加载最近一次应用解析调试记录。" : "当前还没有解析调试记录，请先解析一次应用。",
            {
              runtime: modules.state.state.hostRuntime,
              hasApiKey: Boolean(modules.state.state.settings.apiKey)
            }
          );
        } catch (error) {
          renderSettingsDiagnostics(`读取解析调试记录失败：${error.message}`, {
            runtime: modules.state.state.hostRuntime,
            hasApiKey: Boolean(modules.state.state.settings.apiKey)
          });
        }
      });
    }

    ["templateTitleInput", "templateContentInput"].forEach((id) => {
      const element = runtime.getById(id);
      if (!element) return;
      element.addEventListener("input", () => {
        modules.templates.updateTemplateLengthHint();
      });
    });

    if (saveTemplateButton) {
      saveTemplateButton.addEventListener("click", async () => {
        try {
          await modules.templates.saveEditedTemplate();
          runtime.setSummaryStatus(runtime.getById("savedTemplatesSummary"), "模板已保存。", "success");
        } catch (error) {
          runtime.setSummaryStatus(runtime.getById("templateStatusSummary"), `保存失败：${error.message}`, "error");
        }
      });
    }

    document.addEventListener("click", async (event) => {
      const actionTarget = event.target && event.target.closest("[data-action]");
      if (!actionTarget) return;

      const action = actionTarget.getAttribute("data-action");
      const appId = actionTarget.getAttribute("data-app-id");
      if (action === "edit-app" && appId) {
        modules.apps.openAppEditor(appId);
        return;
      }
      if (action === "delete-app" && appId) {
        await modules.apps.deleteAppById(appId);
        runtime.setSummaryStatus(runtime.getById("savedAppsSummary"), "应用已删除。", "warn");
      }
    });
  }

  modules.settings = {
    renderSettingsStatus,
    renderSettingsDiagnostics,
    renderAccountRechargeActions,
    openApiProfileEditor,
    closeApiProfileEditor,
    closeWorkspaceApiSwitcher,
    updateAccountSummary,
    refreshAccountSummary,
    loadParseDebug,
    initializeSettings,
    patchQuickSettings,
    refreshThemeSkin,
    applyLocaleSetting,
    bindSettingsActions
  };
})(window);
