import { isTaskTerminalStatus } from "../task-scheduler.js";
import { recheckRunningHubTaskCharge } from "../runninghub-charge.js";
import { isThirdPartyTaskRecord, isThirdPartyRunPayload } from "./task-model.js";

export function createAccount({
  modules, getRunningTasks, hasTaskChargeValue, upsertRunningTask
}) {
  let accountRefreshTimer = 0;
  const thirdPartyAccountRefreshPromises = new Map();

  function getThirdPartyAccountKey(value = {}) {
    const provider = String(value.provider || "").trim() || "grs";
    const channelId = String(value.channelId || "").trim();
    const apiUrl = String(value.apiUrl || value.config && value.config.apiUrl || "").trim().replace(/\/+$/, "");
    return `${provider}:${channelId || apiUrl}`;
  }

  function getCurrentThirdPartyAccountPayload() {
    const descriptor = modules.state.getThirdPartyProviderDescriptor();
    return {
      provider: descriptor.id,
      providerLabel: descriptor.label,
      channelId: descriptor.channelId,
      apiUrl: descriptor.apiUrl,
      apiKey: String(descriptor.config && descriptor.config.apiKey || "").trim(),
      config: {
        ...(descriptor.config || {}),
        apiUrl: descriptor.apiUrl,
        channelId: descriptor.channelId
      }
    };
  }

  function getThirdPartyAccountSummary(payload = getCurrentThirdPartyAccountPayload()) {
    const summaries = modules.state.state.thirdPartyAccountSummaries || {};
    return summaries[getThirdPartyAccountKey(payload)] || null;
  }

  function setThirdPartyAccountSummary(payload, summary) {
    const state = modules.state.state;
    state.thirdPartyAccountSummaries = {
      ...(state.thirdPartyAccountSummaries || {}),
      [getThirdPartyAccountKey(payload)]: summary
    };
    return summary;
  }

  function renderWorkspaceAccountSummary() {
    const state = modules.state.state;
    const summaryEl = modules.runtime.getById("accountSummary");
    const balanceLabel = modules.runtime.getById("accountBalanceLabel");
    const balanceValue = modules.runtime.getById("accountBalanceValue");
    const secondaryLabel = modules.runtime.getById("accountPointsLabel");
    const secondaryValue = modules.runtime.getById("accountPointsValue");
    if (!summaryEl || !balanceLabel || !balanceValue || !secondaryLabel || !secondaryValue) return;

    modules.settings?.renderAccountRechargeActions?.();
    const showThirdParty = state.workspaceMode === "app" && modules.state.isThirdPartyApp(state.currentApp);
    if (!showThirdParty) {
      const account = state.accountSummary || {};
      const isGlobal = modules.state.normalizeRunningHubRegion(account.region || state.settings.runningHubRegion) === modules.state.RUNNINGHUB_REGIONS.GLOBAL;
      balanceLabel.textContent = "余额";
      secondaryLabel.textContent = "积分";
      const hasBalance = account.balance != null && Number.isFinite(Number(account.balance));
      balanceValue.textContent = hasBalance ? `${isGlobal ? "$" : ""}${Number(account.balance)}` : "--";
      secondaryValue.textContent = account.points != null && Number.isFinite(Number(account.points)) ? String(Number(account.points)) : "--";
      summaryEl.classList.toggle("is-empty", !hasBalance && account.points == null);
      summaryEl.classList.toggle("is-stale", account.stale === true);
      summaryEl.classList.toggle("is-error", !account.stale && Boolean(account.lastError));
      summaryEl.title = account.stale === true && account.updatedAt
        ? `显示上次成功查询的 RunningHub 余额与积分，更新时间 ${new Date(account.updatedAt).toLocaleTimeString()}。当前刷新失败：${account.lastError || "请检查网络后重试"}`
        : account.lastError
          ? `RunningHub 余额与积分查询失败：${account.lastError}`
          : "RunningHub 账户余额与积分";
      return;
    }

    summaryEl.classList.remove("is-stale");
    summaryEl.classList.remove("is-error");
    const payload = getCurrentThirdPartyAccountPayload();
    const descriptor = modules.state.getThirdPartyProviderDescriptor();
    const account = getThirdPartyAccountSummary(payload);
    balanceLabel.textContent = "余额";
    secondaryLabel.textContent = account && (account.unsupported || account.error)
      ? "状态"
      : String(account && account.secondaryLabel || "已用");
    balanceValue.textContent = account && account.loading ? "读取中" : account && account.ok ? String(account.balanceDisplay || "--") : "--";
    secondaryValue.textContent = account && account.loading
      ? "--"
      : account && account.ok
        ? String(account.secondaryDisplay || account.usedDisplay || "--")
        : account && account.unsupported
          ? "未提供"
          : account && account.error
            ? "失败"
            : "--";
    summaryEl.classList.toggle("is-empty", !(account && account.ok));
    summaryEl.title = account && account.error
      ? `${descriptor.label}：${account.error}`
      : account && account.updatedAt
        ? `${descriptor.label} · 余额更新时间 ${new Date(account.updatedAt).toLocaleTimeString()}`
        : `${descriptor.label} 额度`;
  }

  async function refreshThirdPartyAccountSummary(payload = getCurrentThirdPartyAccountPayload(), options = {}) {
    if (!payload || !modules.runtime.isPluginRuntime()) return null;
    const key = getThirdPartyAccountKey(payload);
    const current = getThirdPartyAccountSummary(payload);
    if (!options.force && current && current.ok && Date.now() - Number(current.updatedAt || 0) < 30000) {
      renderWorkspaceAccountSummary();
      return current;
    }
    if (!options.force && thirdPartyAccountRefreshPromises.has(key)) return thirdPartyAccountRefreshPromises.get(key);

    const provider = String(payload.provider || "").trim();

    setThirdPartyAccountSummary(payload, { ...(current || {}), ok: false, loading: true, error: "" });
    renderWorkspaceAccountSummary();
    // Do not serialize reference images or previews just to read the balance.
    const { apiUrl, apiKey, channelId, apiFormat, region, timeoutMs } = payload;
    const config = payload.config || {};
    const accountRequest = {
      provider, apiUrl, apiKey, channelId, apiFormat, region, timeoutMs,
      config: { apiUrl: config.apiUrl, apiKey: config.apiKey, channelId: config.channelId, apiFormat: config.apiFormat, region: config.region }
    };
    const request = modules.runtime
      .callHost(`thirdParty.${provider}.fetchAccountStatus`, [accountRequest], { timeoutMs: 18000 })
      .then((account) => {
        if (thirdPartyAccountRefreshPromises.get(key) !== request) return null;
        return setThirdPartyAccountSummary(payload, { ...account, loading: false, error: "" });
      })
      .catch((error) => {
        if (thirdPartyAccountRefreshPromises.get(key) !== request) return null;
        const failed = setThirdPartyAccountSummary(payload, {
          ok: false,
          loading: false,
          error: String(error && error.message || error || "余额读取失败"),
          updatedAt: Date.now()
        });
        if (!options.quiet) modules.ui.logToWorkspace(`${payload.providerLabel || "第三方 API"}余额读取失败：${failed.error}`, "warn");
        return failed;
      })
      .finally(() => {
        if (thirdPartyAccountRefreshPromises.get(key) === request) thirdPartyAccountRefreshPromises.delete(key);
        renderWorkspaceAccountSummary();
      });
    thirdPartyAccountRefreshPromises.set(key, request);
    return request;
  }

  function getTaskActivityStartedAt(task) {
    return Number(task && (task.submittedAt || task.createdAt || 0)) || 0;
  }

  function getTaskActivityFinishedAt(task, fallbackEnd = Date.now()) {
    if (!task || typeof task !== "object") return 0;
    const explicitEnd = Number(task.finishedAt || 0);
    if (explicitEnd > 0) return explicitEnd;
    if (isTaskTerminalStatus(task.status)) return Number(task.updatedAt || fallbackEnd) || fallbackEnd;
    return fallbackEnd;
  }

  function doTaskActivityWindowsOverlap(leftTask, rightTask, fallbackEnd = Date.now()) {
    const leftStart = getTaskActivityStartedAt(leftTask);
    const rightStart = getTaskActivityStartedAt(rightTask);
    if (!leftStart || !rightStart) return false;
    const leftEnd = getTaskActivityFinishedAt(leftTask, fallbackEnd);
    const rightEnd = getTaskActivityFinishedAt(rightTask, fallbackEnd);
    return leftStart <= rightEnd && rightStart <= leftEnd;
  }

  function getThirdPartyAccountSnapshot(payload) {
    const account = getThirdPartyAccountSummary(payload) || {};
    return {
      provider: String(payload && payload.provider || "").trim(),
      channelId: String(payload && payload.channelId || "").trim(),
      apiUrl: String(payload && payload.apiUrl || payload && payload.config && payload.config.apiUrl || "").trim(),
      balance: account.balance != null && Number.isFinite(Number(account.balance)) ? Number(account.balance) : null,
      used: account.used != null && Number.isFinite(Number(account.used)) ? Number(account.used) : null,
      currency: String(account.currency || "").trim(),
      unit: String(account.unit || "").trim(),
      updatedAt: Number(account.updatedAt) || 0
    };
  }

  function formatThirdPartyChargeValue(value, account) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return "";
    const currency = String(account && account.currency || "").toUpperCase();
    const unit = String(account && account.unit || "").trim();
    const digits = Math.abs(amount) >= 1 ? 2 : 4;
    const normalized = amount.toFixed(digits).replace(/\.?0+$/, "");
    if (currency === "USD") return `-$${normalized}`;
    if (currency === "CNY") return `-¥${normalized}`;
    if (currency === "TOKENS") return `-${Math.round(amount)} Tokens`;
    if (currency === "CREDITS") return `-${normalized} 积分`;
    return `-${unit ? `${unit} ` : ""}${normalized}`;
  }

  function hasOverlappingThirdPartyTask(task) {
    if (!task || !isThirdPartyTaskRecord(task)) return false;
    const taskId = String(task.taskId || "").trim();
    const provider = String(task.provider || "").trim();
    const apiUrl = String(task.apiUrl || "").trim().replace(/\/+$/, "");
    const now = Date.now();
    // A new submission can affect this balance even after generation has finished.
    const activity = { ...task, finishedAt: now };
    return getRunningTasks().some((item) => {
      if (!item || !isThirdPartyTaskRecord(item) || String(item.taskId || "").trim() === taskId) return false;
      if (String(item.provider || "").trim() !== provider) return false;
      if (String(item.apiUrl || "").trim().replace(/\/+$/, "") !== apiUrl) return false;
      return doTaskActivityWindowsOverlap(activity, item, now);
    });
  }

  async function refreshThirdPartyAccountAndPatchTaskCharge(taskId, payload) {
    const normalizedTaskId = String(taskId || "").trim();
    if (!normalizedTaskId || !payload || !isThirdPartyRunPayload(payload)) return null;
    const findTask = () => getRunningTasks().find((item) => item.taskId === normalizedTaskId);
    const original = findTask();
    const account = await refreshThirdPartyAccountSummary(payload, { quiet: true, force: true });
    const task = findTask();
    if (!account?.ok || !original || !task || task.createdAt !== original.createdAt ||
        task.accountSnapshot !== original.accountSnapshot || task.apiKey !== original.apiKey ||
        hasTaskChargeValue(task) || hasOverlappingThirdPartyTask(task)) return null;
    const before = task.accountSnapshot && typeof task.accountSnapshot === "object" ? task.accountSnapshot : null;
    if (before?.balance == null || account.balance == null) return null;
    const beforeBalance = Number(before.balance);
    const afterBalance = Number(account.balance);
    if (!Number.isFinite(beforeBalance) || !Number.isFinite(afterBalance) || beforeBalance <= afterBalance) return null;
    const balanceCharge = Number((beforeBalance - afterBalance).toFixed(4));
    const chargeDisplay = formatThirdPartyChargeValue(balanceCharge, account);
    if (!chargeDisplay) return null;
    const patch = { charge: balanceCharge, balanceCharge, coinsCharge: null, chargeDisplay };
    upsertRunningTask({ taskId: normalizedTaskId, ...patch });
    return patch;
  }

  function scheduleThirdPartyTaskChargeRefresh(taskId, payload) {
    void refreshThirdPartyAccountAndPatchTaskCharge(taskId, payload).catch(() => {
      modules.ui.logToWorkspace("未能更新本次消费信息，不影响任务结果。", "warn");
    });
  }

  async function refreshPendingRunningHubTaskCharge(task, options = {}) {
    const { taskId, remoteTaskId, apiKey, region } = task;
    if (!remoteTaskId || !apiKey || !modules.runtime.isPluginRuntime()) return;
    const findPendingTask = () => getRunningTasks().find((item) =>
      item.taskId === taskId && item.remoteTaskId === remoteTaskId && item.apiKey === apiKey && item.region === region &&
      (item.chargePending === true || item.chargeState === "estimated")
    );
    const charge = await recheckRunningHubTaskCharge(modules.runtime, { apiKey, taskId: remoteTaskId, region }, findPendingTask, options);
    const current = findPendingTask();
    if (!charge || !current) return;
    if (current.chargeState === "estimated" && charge.chargeState === "unavailable") return;
    upsertRunningTask({
      ...current,
      charge: charge.balanceCharge,
      balanceCharge: charge.balanceCharge,
      coinsCharge: charge.coinsCharge,
      pointsCharge: charge.pointsCharge,
      chargePending: !charge.chargeDisplay,
      chargeState: charge.chargeState,
      chargeDisplay: charge.chargeDisplay
    });
    if (charge.chargeDisplay) scheduleAccountSummaryRefresh();
  }

  function scheduleAccountSummaryRefresh(delayMs = 1200) {
    if (!modules.runtime.isPluginRuntime()) return;
    if (!modules.settings || typeof modules.settings.refreshAccountSummary !== "function") return;
    if (accountRefreshTimer) window.clearTimeout(accountRefreshTimer);
    accountRefreshTimer = window.setTimeout(() => {
      accountRefreshTimer = 0;
      void modules.settings.refreshAccountSummary({ quiet: true, force: true });
    }, Math.max(0, Number(delayMs) || 0));
  }

  return {
    getCurrentThirdPartyAccountPayload, renderWorkspaceAccountSummary,
    refreshThirdPartyAccountSummary, getThirdPartyAccountSnapshot,
    scheduleThirdPartyTaskChargeRefresh, refreshPendingRunningHubTaskCharge,
    scheduleAccountSummaryRefresh
  };
}
