import { version as manifestVersion } from "../../manifest.json";
import {
  UPDATER_CHECK_INTERVAL_MS,
  UPDATER_RELEASES_PAGE_URL,
  classifyReleaseRelation,
  compareSemver,
  getBuildFlavorMeta,
  isNewerVersion,
  normalizeBuildFlavor,
  normalizeSemver
} from "../shared/updater-config.js";

(function initUpdaterModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});

  const DEFAULT_PREFS = Object.freeze({
    autoCheck: true,
    lastCheckedAt: 0,
    skippedVersion: ""
  });

  const updaterState = {
    initialized: false,
    checking: false,
    downloading: false,
    loadingHistory: false,
    activeTab: "latest",
    currentVersion: normalizeSemver(typeof PIXELRUNNER_DISPLAY_VERSION === "string" ? PIXELRUNNER_DISPLAY_VERSION : manifestVersion) || manifestVersion,
    displayVersion: typeof PIXELRUNNER_DISPLAY_VERSION === "string" ? PIXELRUNNER_DISPLAY_VERSION : manifestVersion,
    flavor: normalizeBuildFlavor(typeof PIXELRUNNER_BUILD_FLAVOR === "string" ? PIXELRUNNER_BUILD_FLAVOR : "uxp-standard"),
    canAutoInstall: false,
    prefs: { ...DEFAULT_PREFS },
    latestResult: null,
    historyReleases: [],
    historyFetchedAt: 0,
    historyError: "",
    selectedHistoryVersion: "",
    pendingRollbackVersion: "",
    activeDownloadMode: "update",
    activeDownloadVersion: "",
    lastDownload: null,
    progress: null
  };

  function isEnglish() {
    return Boolean(modules.i18n && typeof modules.i18n.isEnglish === "function" && modules.i18n.isEnglish());
  }

  function pickText(zhText, enText) {
    return isEnglish() ? enText : zhText;
  }

  function getFlavorLabel(flavor = updaterState.flavor) {
    const meta = getBuildFlavorMeta(flavor);
    return isEnglish() ? meta.labelEn : meta.labelZh;
  }

  function supportsAutoInstall() {
    return Boolean(updaterState.canAutoInstall && updaterState.flavor.startsWith("desktop-"));
  }

  function formatBytes(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) return "";
    if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MB`;
    if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
    return `${value} B`;
  }

  function formatSpeed(bytesPerSec) {
    const value = Number(bytesPerSec);
    if (!Number.isFinite(value) || value <= 0) return "";
    return `${formatBytes(value)}/s`;
  }

  function getProgressPhaseLabel(phase) {
    const isRollback = updaterState.activeDownloadMode === "rollback";
    switch (String(phase || "")) {
      case "preparing":
        return pickText("等待选择保存位置…", "Choosing save location…");
      case "connecting":
        return pickText("正在连接下载服务器…", "Connecting to download server…");
      case "downloading":
        return isRollback
          ? pickText("正在下载历史回退安装包…", "Downloading rollback package…")
          : pickText("正在下载安装包…", "Downloading update package…");
      case "verifying":
        return pickText("正在校验安装包完整性 (SHA-256)…", "Verifying package integrity (SHA-256)…");
      case "writing":
        return pickText("正在写入本地安装包…", "Saving package to disk…");
      case "launching":
        return pickText("正在启动自动更新程序…", "Launching auto-updater…");
      case "done":
        return isRollback
          ? pickText("回退安装包准备完成", "Rollback package ready")
          : pickText("更新包准备完成", "Update package ready");
      case "error":
        return isRollback
          ? pickText("回退安装包下载失败", "Rollback download failed")
          : pickText("更新下载失败", "Update download failed");
      default:
        return isRollback
          ? pickText("正在处理回退包…", "Processing rollback package…")
          : pickText("正在处理更新…", "Updating…");
    }
  }

  function getDownloadingButtonText(pct, indeterminate) {
    const isRollback = updaterState.activeDownloadMode === "rollback";
    if (indeterminate) {
      return isRollback
        ? pickText("正在下载回退包…", "Downloading rollback…")
        : pickText("正在下载更新…", "Downloading update…");
    }
    return isRollback
      ? pickText(`正在下载回退包 ${pct}%…`, `Downloading rollback ${pct}%…`)
      : pickText(`正在更新 ${pct}%…`, `Updating ${pct}%…`);
  }

  function renderUpdateProgress() {
    const box = modules.runtime.getById("updateProgressBox");
    if (!box) return;
    const progress = updaterState.progress;
    if (!progress || !progress.visible) {
      box.hidden = true;
      box.classList.remove("is-success", "is-error");
      return;
    }
    box.hidden = false;
    box.classList.toggle("is-success", progress.state === "success");
    box.classList.toggle("is-error", progress.state === "error");

    const pct = Math.max(0, Math.min(100, Math.round(Number(progress.percent) || 0)));
    const indeterminate = Boolean(progress.indeterminate) && progress.state !== "success" && progress.state !== "error";

    const labelEl = modules.runtime.getById("updateProgressLabel");
    if (labelEl) labelEl.textContent = progress.label || getProgressPhaseLabel(progress.phase);

    const percentEl = modules.runtime.getById("updateProgressPercent");
    if (percentEl) {
      percentEl.textContent = progress.state === "error"
        ? pickText("失败", "Failed")
        : indeterminate
          ? pickText("处理中", "Working")
          : `${pct}%`;
    }

    const trackEl = modules.runtime.getById("updateProgressTrack");
    if (trackEl) {
      trackEl.classList.toggle("is-indeterminate", indeterminate);
      trackEl.setAttribute("aria-valuenow", String(pct));
    }

    const fillEl = modules.runtime.getById("updateProgressFill");
    if (fillEl) {
      fillEl.style.width = `${pct}%`;
    }

    const metaEl = modules.runtime.getById("updateProgressMeta");
    if (metaEl) {
      if (progress.metaText) {
        metaEl.textContent = progress.metaText;
      } else {
        const parts = [];
        const loadedText = formatBytes(progress.loadedBytes);
        const totalText = formatBytes(progress.totalBytes);
        if (loadedText && totalText) {
          parts.push(`${loadedText} / ${totalText}`);
        } else if (loadedText) {
          parts.push(loadedText);
        } else if (totalText) {
          parts.push(pickText(`包体大小 ${totalText}`, `Package size ${totalText}`));
        }
        const speedText = progress.phase === "downloading" ? formatSpeed(progress.speedBytesPerSec) : "";
        if (speedText) parts.push(speedText);
        metaEl.textContent = parts.join(" · ");
      }
    }

    if (updaterState.downloading) {
      const btnText = getDownloadingButtonText(pct, indeterminate);
      const downloadBtn = modules.runtime.getById("btnUpdateDownloadPackage");
      if (downloadBtn && updaterState.activeTab === "latest") {
        downloadBtn.textContent = btnText;
      }
      const historyDownloadBtn = modules.runtime.getById("btnHistoryDownloadPackage");
      if (historyDownloadBtn && updaterState.activeTab === "history") {
        historyDownloadBtn.textContent = btnText;
      }
    }
  }

  function handleProgressEvent(event) {
    if (!event || typeof event !== "object") return;
    if (!updaterState.downloading && event.phase !== "done" && event.phase !== "cancelled") return;
    if (event.phase === "cancelled") {
      updaterState.progress = null;
      renderUpdateProgress();
      return;
    }
    const prev = updaterState.progress || {};
    const nextPercent = Number.isFinite(Number(event.percent)) ? Number(event.percent) : (prev.percent || 0);
    updaterState.progress = {
      visible: true,
      phase: String(event.phase || prev.phase || "downloading"),
      percent: event.phase === "done" ? 100 : Math.max(prev.percent || 0, nextPercent),
      loadedBytes: Number(event.loadedBytes) || prev.loadedBytes || 0,
      totalBytes: Number(event.totalBytes) || prev.totalBytes || 0,
      speedBytesPerSec: Number(event.speedBytesPerSec) || 0,
      indeterminate: Boolean(event.indeterminate),
      state: event.phase === "done" ? "success" : "active",
      label: "",
      metaText: ""
    };
    renderUpdateProgress();
  }

  function formatPublishedDate(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw.slice(0, 10);
    return parsed.toISOString().slice(0, 10);
  }

  function getNotesPreview(release) {
    const raw = (isEnglish() && release && release.notesEn)
      ? release.notesEn
      : String((release && release.notes) || "");
    const firstLine = raw
      .split(/\r?\n/)
      .map((line) => line.replace(/^[\s#>*•\-·]+/, "").trim())
      .find(Boolean);
    if (!firstLine) return pickText("点击查看该版本详情与更新说明", "Click to inspect release details");
    return firstLine.length > 68 ? `${firstLine.slice(0, 68)}…` : firstLine;
  }

  function getStorageKey() {
    return (modules.state && modules.state.STORAGE_KEYS && modules.state.STORAGE_KEYS.UPDATER_STATE) || "pixelrunner.updater.state.v1";
  }

  function normalizePrefs(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    return {
      autoCheck: source.autoCheck !== false,
      lastCheckedAt: Number.isFinite(Number(source.lastCheckedAt)) ? Math.max(0, Number(source.lastCheckedAt)) : 0,
      skippedVersion: normalizeSemver(source.skippedVersion || "")
    };
  }

  async function loadPrefs() {
    try {
      const raw = await modules.runtime.storageGetItem(getStorageKey());
      const parsed = modules.runtime.readJsonText ? modules.runtime.readJsonText(raw, null) : (raw ? JSON.parse(raw) : null);
      updaterState.prefs = normalizePrefs(parsed);
    } catch (_) {
      updaterState.prefs = { ...DEFAULT_PREFS };
    }
    return updaterState.prefs;
  }

  async function savePrefs(patch = {}) {
    updaterState.prefs = normalizePrefs({ ...updaterState.prefs, ...patch });
    try {
      await modules.runtime.storageSetItem(getStorageKey(), JSON.stringify(updaterState.prefs));
    } catch (_) {}
    return updaterState.prefs;
  }

  function syncVersionTexts() {
    const versionText = `v${updaterState.displayVersion}`;
    document.querySelectorAll(".version-text").forEach((el) => {
      if (el) el.textContent = versionText;
    });
    const currentInfoEl = modules.runtime.getById("updateCurrentVersionText");
    if (currentInfoEl) {
      currentInfoEl.textContent = `${versionText} · ${getFlavorLabel()}`;
    }
  }

  function renderHeaderBadges() {
    const result = updaterState.latestResult;
    const hasVisibleUpdate = Boolean(
      result &&
      result.hasUpdate &&
      isNewerVersion(result.latestVersion, updaterState.currentVersion) &&
      result.latestVersion !== updaterState.prefs.skippedVersion
    );
    const label = hasVisibleUpdate
      ? pickText(`新版本 v${result.latestVersion}`, `Update v${result.latestVersion}`)
      : "";
    ["btnHeaderUpdateBadge", "btnSettingsUpdateBadge"].forEach((id) => {
      const btn = modules.runtime.getById(id);
      if (!btn) return;
      btn.hidden = !hasVisibleUpdate;
      if (hasVisibleUpdate) {
        btn.textContent = label;
        btn.title = pickText(`发现新版本 v${result.latestVersion}，点击查看更新详情`, `New version v${result.latestVersion} available`);
      }
    });
    const inlineBtn = modules.runtime.getById("btnOpenUpdateModalInline");
    if (inlineBtn) {
      const hasAnyNewer = Boolean(result && result.hasUpdate && isNewerVersion(result.latestVersion, updaterState.currentVersion));
      inlineBtn.hidden = !hasAnyNewer;
      if (hasAnyNewer) {
        inlineBtn.textContent = pickText(`下载 v${result.latestVersion} 更新`, `Download v${result.latestVersion}`);
      }
    }
  }

  function setSettingsSummary(message, level = "info") {
    const summaryEl = modules.runtime.getById("updateCheckStatusSummary");
    if (!summaryEl) return;
    if (typeof modules.runtime.setSummaryStatus === "function") {
      modules.runtime.setSummaryStatus(summaryEl, message, level);
    } else {
      summaryEl.textContent = message;
    }
  }

  function setModalStatus(message, level = "info") {
    const statusEl = modules.runtime.getById("updateModalStatus");
    if (!statusEl) return;
    if (!message) {
      statusEl.hidden = true;
      return;
    }
    statusEl.hidden = false;
    if (typeof modules.runtime.setSummaryStatus === "function") {
      modules.runtime.setSummaryStatus(statusEl, message, level);
    } else {
      statusEl.textContent = message;
    }
  }

  function renderSettingsControls() {
    syncVersionTexts();
    const autoCheckEl = modules.runtime.getById("settingsAutoCheckUpdateInput");
    if (autoCheckEl) autoCheckEl.checked = updaterState.prefs.autoCheck !== false;
    const checkBtn = modules.runtime.getById("btnCheckUpdate");
    if (checkBtn) checkBtn.disabled = updaterState.checking;
  }

  function getSelectedHistoryRelease() {
    const list = updaterState.historyReleases;
    if (!Array.isArray(list) || list.length === 0) return null;
    if (updaterState.selectedHistoryVersion) {
      const found = list.find((item) => item && item.version === updaterState.selectedHistoryVersion);
      if (found) return found;
    }
    return list[0] || null;
  }

  function renderModalTabs() {
    const isHistory = updaterState.activeTab === "history";
    const latestTabBtn = modules.runtime.getById("btnUpdateTabLatest");
    const historyTabBtn = modules.runtime.getById("btnUpdateTabHistory");
    const latestPanel = modules.runtime.getById("updateLatestPanel");
    const historyPanel = modules.runtime.getById("updateHistoryPanel");
    const titleEl = modules.runtime.getById("updateModalTitle");

    if (latestTabBtn) {
      latestTabBtn.classList.toggle("is-active", !isHistory);
      latestTabBtn.setAttribute("aria-selected", isHistory ? "false" : "true");
      latestTabBtn.disabled = updaterState.downloading;
    }
    if (historyTabBtn) {
      historyTabBtn.classList.toggle("is-active", isHistory);
      historyTabBtn.setAttribute("aria-selected", isHistory ? "true" : "false");
      historyTabBtn.disabled = updaterState.downloading;
    }
    if (latestPanel) latestPanel.hidden = isHistory;
    if (historyPanel) historyPanel.hidden = !isHistory;
    if (titleEl) {
      if (isHistory) {
        titleEl.textContent = pickText("历史版本与回退", "Version History & Rollback");
      } else if (updaterState.latestResult && updaterState.latestResult.hasUpdate) {
        titleEl.textContent = pickText("发现新版本", "New Version Available");
      } else {
        titleEl.textContent = pickText("版本更新与回退", "Updates & Rollback");
      }
    }
  }

  function renderLatestPanel() {
    const result = updaterState.latestResult;
    const versionEl = modules.runtime.getById("updateModalVersionRange");
    const metaEl = modules.runtime.getById("updateModalMeta");
    const notesEl = modules.runtime.getById("updateModalNotes");
    const pkgEl = modules.runtime.getById("updateModalPackageInfo");
    const downloadBtn = modules.runtime.getById("btnUpdateDownloadPackage");
    const openFolderBtn = modules.runtime.getById("btnUpdateOpenFolder");
    const skipBtn = modules.runtime.getById("btnUpdateSkipVersion");

    if (!result) {
      if (versionEl) versionEl.textContent = `v${updaterState.displayVersion}`;
      if (metaEl) metaEl.textContent = getFlavorLabel();
      if (notesEl) {
        notesEl.textContent = pickText(
          "尚未检查最新版本，可点击设置页的「检查更新」或切换到「历史版本与回退」查看历史记录。",
          "No update check has been run yet. Click \"Check for Updates\" or switch to \"History & Rollback\"."
        );
      }
      if (pkgEl) {
        pkgEl.textContent = pickText("点击「检查更新」以获取当前版本匹配的安装包。", "Check for updates to match an installer for your edition.");
      }
      if (downloadBtn) {
        downloadBtn.hidden = true;
        downloadBtn.disabled = true;
      }
      if (openFolderBtn) openFolderBtn.hidden = true;
      if (skipBtn) skipBtn.hidden = true;
      return;
    }

    if (versionEl) {
      versionEl.textContent = result.hasUpdate
        ? `v${updaterState.displayVersion}  →  v${result.latestVersion}`
        : pickText(`当前已是最新版本 v${updaterState.displayVersion}`, `Up to date (v${updaterState.displayVersion})`);
    }
    if (metaEl) {
      const dateText = formatPublishedDate(result.publishedAt);
      const parts = [getFlavorLabel(result.flavor)];
      if (dateText) parts.push(pickText(`发布日期：${dateText}`, `Released ${dateText}`));
      metaEl.textContent = parts.join(" · ");
    }
    if (notesEl) {
      const rawNotes = (isEnglish() && result.notesEn) ? result.notesEn : (result.notes || "");
      notesEl.textContent = rawNotes || pickText("暂无详细说明，可点击「前往下载页」查看完整更新记录。", "No release notes provided. Click \"Download Page\" for full details.");
    }
    const pkg = result.matchedPackage;
    const autoInstallAvailable = supportsAutoInstall();
    if (pkgEl) {
      if (pkg) {
        const sizeText = formatBytes(pkg.size);
        const verifyText = autoInstallAvailable
          ? pickText("SHA-256 校验通过后自动安装（资料保留）", "Auto-installs after SHA-256 check (data preserved)")
          : pickText("下载后自动校验完整性", "Auto integrity check");
        pkgEl.textContent = `${pkg.name}${sizeText ? `（${sizeText}）` : ""} · ${verifyText}`;
      } else {
        pkgEl.textContent = pickText(
          `暂未找到「${getFlavorLabel(result.flavor)}」的直链，请点击「前往下载页」手动下载。`,
          `No direct installer matched for ${getFlavorLabel(result.flavor)}. Please click "Download Page" to download manually.`
        );
      }
    }
    if (downloadBtn) {
      downloadBtn.hidden = !pkg;
      downloadBtn.disabled = updaterState.downloading || !pkg;
      const pct = updaterState.progress && !updaterState.progress.indeterminate
        ? Math.max(0, Math.min(100, Math.round(Number(updaterState.progress.percent) || 0)))
        : null;
      downloadBtn.textContent = updaterState.downloading
        ? getDownloadingButtonText(pct != null ? pct : 0, pct == null)
        : autoInstallAvailable
          ? (result.hasUpdate
            ? pickText("下载并自动更新", "Download & Auto-Update")
            : pickText("重新下载并自动安装", "Redownload & Auto-Install"))
          : pickText("下载并校验", "Download & Verify");
    }
    if (openFolderBtn) {
      const hasFolder = Boolean(updaterState.lastDownload && updaterState.lastDownload.folderPath);
      openFolderBtn.hidden = !hasFolder;
    }
    if (skipBtn) {
      skipBtn.hidden = !result.hasUpdate;
      skipBtn.disabled = updaterState.downloading;
    }
  }

  function renderHistoryPanel() {
    const summaryEl = modules.runtime.getById("updateHistorySummary");
    const refreshBtn = modules.runtime.getById("btnRefreshUpdateHistory");
    const listEl = modules.runtime.getById("updateHistoryList");
    const detailEl = modules.runtime.getById("updateHistoryDetail");

    if (refreshBtn) {
      refreshBtn.disabled = updaterState.loadingHistory || updaterState.downloading;
      refreshBtn.textContent = updaterState.loadingHistory
        ? pickText("加载中…", "Loading…")
        : pickText("刷新", "Refresh");
    }
    if (summaryEl) {
      const count = updaterState.historyReleases.length;
      if (updaterState.loadingHistory && count === 0) {
        summaryEl.textContent = pickText("正在获取历史版本记录…", "Loading release history…");
      } else if (count > 0) {
        summaryEl.textContent = pickText(
          `当前 v${updaterState.displayVersion} · 共加载 ${count} 个版本，可查看记录或回退`,
          `Current v${updaterState.displayVersion} · ${count} releases available`
        );
      } else {
        summaryEl.textContent = pickText(
          `当前版本 v${updaterState.displayVersion} · ${getFlavorLabel()}`,
          `Current v${updaterState.displayVersion} · ${getFlavorLabel()}`
        );
      }
    }

    if (!listEl) return;
    listEl.textContent = "";

    const releases = updaterState.historyReleases;
    if (updaterState.loadingHistory && releases.length === 0) {
      const loadingDiv = document.createElement("div");
      loadingDiv.className = "update-history-empty";
      loadingDiv.textContent = pickText("正在从 GitHub 获取历史版本列表，请稍候…", "Fetching release history from GitHub…");
      listEl.appendChild(loadingDiv);
      if (detailEl) detailEl.hidden = true;
      return;
    }

    if (releases.length === 0) {
      const emptyDiv = document.createElement("div");
      emptyDiv.className = "update-history-empty";
      emptyDiv.textContent = updaterState.historyError
        ? pickText(`加载历史版本失败：${updaterState.historyError}`, `Failed to load history: ${updaterState.historyError}`)
        : pickText("暂无可展示的历史版本，请点击右上角「刷新」重试。", "No release history available yet. Click \"Refresh\" to retry.");
      listEl.appendChild(emptyDiv);
      if (detailEl) detailEl.hidden = true;
      return;
    }

    const selected = getSelectedHistoryRelease();
    if (selected && updaterState.selectedHistoryVersion !== selected.version) {
      updaterState.selectedHistoryVersion = selected.version;
    }
    const latestVersion = releases[0] ? releases[0].version : "";

    for (const release of releases) {
      const relation = release.relation || classifyReleaseRelation(release.version, updaterState.currentVersion);
      const itemBtn = document.createElement("button");
      itemBtn.type = "button";
      itemBtn.className = "update-history-item";
      itemBtn.setAttribute("role", "option");
      const isSelected = Boolean(selected && release.version === selected.version);
      itemBtn.classList.toggle("is-selected", isSelected);
      itemBtn.setAttribute("aria-selected", isSelected ? "true" : "false");
      itemBtn.disabled = updaterState.downloading;

      const head = document.createElement("div");
      head.className = "update-history-item-head";

      const titleWrap = document.createElement("span");
      titleWrap.className = "update-history-item-title";

      const verSpan = document.createElement("span");
      verSpan.className = "update-history-version";
      verSpan.textContent = `v${release.version}`;
      titleWrap.appendChild(verSpan);

      if (release.version === latestVersion) {
        const latestBadge = document.createElement("span");
        latestBadge.className = "update-history-badge is-latest";
        latestBadge.textContent = pickText("最新", "Latest");
        titleWrap.appendChild(latestBadge);
      }
      if (relation === "current") {
        const curBadge = document.createElement("span");
        curBadge.className = "update-history-badge is-current";
        curBadge.textContent = pickText("当前版本", "Current");
        titleWrap.appendChild(curBadge);
      } else if (relation === "older") {
        const rollbackBadge = document.createElement("span");
        rollbackBadge.className = "update-history-badge is-rollback";
        rollbackBadge.textContent = pickText("可回退", "Rollback");
        titleWrap.appendChild(rollbackBadge);
      } else if (relation === "newer") {
        const upgradeBadge = document.createElement("span");
        upgradeBadge.className = "update-history-badge is-upgrade";
        upgradeBadge.textContent = pickText("可升级", "Upgrade");
        titleWrap.appendChild(upgradeBadge);
      }

      const dateSpan = document.createElement("span");
      dateSpan.className = "update-history-date";
      dateSpan.textContent = formatPublishedDate(release.publishedAt) || "";

      head.appendChild(titleWrap);
      head.appendChild(dateSpan);

      const preview = document.createElement("div");
      preview.className = "update-history-preview";
      preview.textContent = getNotesPreview(release);

      itemBtn.appendChild(head);
      itemBtn.appendChild(preview);
      itemBtn.addEventListener("click", () => {
        if (updaterState.downloading) return;
        updaterState.selectedHistoryVersion = release.version;
        updaterState.pendingRollbackVersion = "";
        renderHistoryPanel();
      });

      listEl.appendChild(itemBtn);
    }

    if (!detailEl || !selected) {
      if (detailEl) detailEl.hidden = true;
      return;
    }
    detailEl.hidden = false;

    const relation = selected.relation || classifyReleaseRelation(selected.version, updaterState.currentVersion);
    const detailVerEl = modules.runtime.getById("updateHistoryDetailVersion");
    const detailMetaEl = modules.runtime.getById("updateHistoryDetailMeta");
    const warningEl = modules.runtime.getById("updateRollbackWarning");
    const detailNotesEl = modules.runtime.getById("updateHistoryDetailNotes");
    const detailPkgEl = modules.runtime.getById("updateHistoryDetailPackage");
    const confirmBoxEl = modules.runtime.getById("updateRollbackConfirmBox");
    const confirmTextEl = modules.runtime.getById("updateRollbackConfirmText");
    const confirmBtnEl = modules.runtime.getById("btnConfirmRollbackDownload");
    const cancelConfirmBtnEl = modules.runtime.getById("btnCancelRollbackDownload");
    const actionBtn = modules.runtime.getById("btnHistoryDownloadPackage");
    const exportBackupBtn = modules.runtime.getById("btnHistoryExportBackup");
    const openFolderBtn = modules.runtime.getById("btnHistoryOpenFolder");

    if (detailVerEl) {
      if (relation === "older") {
        detailVerEl.textContent = `v${updaterState.displayVersion}  ↩  v${selected.version}`;
      } else if (relation === "newer") {
        detailVerEl.textContent = `v${updaterState.displayVersion}  →  v${selected.version}`;
      } else {
        detailVerEl.textContent = pickText(`v${selected.version}（当前版本）`, `v${selected.version} (Current)`);
      }
    }
    if (detailMetaEl) {
      const dateText = formatPublishedDate(selected.publishedAt);
      const parts = [getFlavorLabel()];
      if (dateText) parts.push(pickText(`发布日期：${dateText}`, `Released ${dateText}`));
      if (relation === "older") {
        parts.push(pickText("旧版本 · 支持下载回退", "Older release · Rollback available"));
      }
      detailMetaEl.textContent = parts.join(" · ");
    }
    if (warningEl) {
      warningEl.hidden = relation !== "older";
      if (relation === "older") {
        const isPre320 = compareSemver(selected.version, "3.2.0") < 0;
        warningEl.textContent = isPre320
          ? pickText(
              `跨大版本回退提示：v${selected.version} 早于 3.2.0，应用与配置存储结构与当前版本存在差异。强烈建议先点击「先导出资料包备份」保存应用和提示词，关闭 Photoshop 并保持相同安装方式后再替换安装。`,
              `Major rollback notice: v${selected.version} predates 3.2.0 and uses an older storage schema. Export a bundle backup first, close Photoshop, and keep the same installation method before reinstalling.`
            )
          : pickText(
              "版本回退提示：回退前请先导出资料包备份并关闭 Photoshop，务必保持与当前相同的安装方式（避免 UXP 切换存储目录），下载校验通过后解压替换或按包内说明重新安装。",
              "Rollback notice: Export a bundle backup and close Photoshop before rolling back. Keep the same installation method so UXP preserves your local storage, then extract and reinstall."
            );
      }
    }
    if (exportBackupBtn) {
      const canExport = Boolean(modules.templates && typeof modules.templates.exportTemplatesAsJson === "function");
      exportBackupBtn.hidden = relation !== "older" || !canExport;
      exportBackupBtn.disabled = updaterState.downloading;
    }
    if (detailNotesEl) {
      const rawNotes = (isEnglish() && selected.notesEn) ? selected.notesEn : (selected.notes || "");
      detailNotesEl.textContent = rawNotes || pickText("该版本暂无详细更新日志，可点击「查看此版本发布页」在 GitHub 查看。", "No release notes provided for this version. Click \"Open Release Page\" for details.");
    }

    const pkg = selected.matchedPackage;
    const historyAutoInstall = relation !== "older" && supportsAutoInstall();
    if (detailPkgEl) {
      if (pkg) {
        const sizeText = formatBytes(pkg.size);
        const verifyText = historyAutoInstall
          ? pickText("支持 SHA-256 校验与一键自动安装", "SHA-256 verified · one-click auto-install")
          : pickText("支持 SHA-256 自动校验", "SHA-256 verified download");
        detailPkgEl.textContent = `${pkg.name}${sizeText ? `（${sizeText}）` : ""} · ${verifyText}`;
      } else {
        detailPkgEl.textContent = pickText(
          `该历史版本未提供「${getFlavorLabel()}」的自动校验直链，请点击「查看此版本发布页」在浏览器中手动下载。`,
          `No verified direct installer found for ${getFlavorLabel()} in this release. Click "Open Release Page" to download manually.`
        );
      }
    }

    const showingConfirm = Boolean(
      relation === "older" &&
      pkg &&
      updaterState.pendingRollbackVersion === selected.version &&
      !updaterState.downloading
    );
    if (confirmBoxEl) {
      confirmBoxEl.hidden = !showingConfirm;
    }
    if (confirmTextEl && showingConfirm) {
      confirmTextEl.textContent = pickText(
        `确认下载 v${selected.version} 安装包用于版本回退吗？下载完成后会自动校验 SHA-256，不会直接覆盖当前插件目录。`,
        `Download v${selected.version} to roll back? The ZIP will be verified via SHA-256 and saved without overwriting your current folder automatically.`
      );
    }
    if (confirmBtnEl) confirmBtnEl.disabled = updaterState.downloading;
    if (cancelConfirmBtnEl) cancelConfirmBtnEl.disabled = updaterState.downloading;

    if (actionBtn) {
      actionBtn.hidden = !pkg || showingConfirm;
      actionBtn.disabled = updaterState.downloading || !pkg;
      const pct = updaterState.progress && !updaterState.progress.indeterminate
        ? Math.max(0, Math.min(100, Math.round(Number(updaterState.progress.percent) || 0)))
        : null;
      if (updaterState.downloading) {
        actionBtn.textContent = getDownloadingButtonText(pct != null ? pct : 0, pct == null);
      } else if (relation === "older") {
        actionBtn.textContent = pickText(`回退到 v${selected.version}`, `Rollback to v${selected.version}`);
      } else if (relation === "newer") {
        actionBtn.textContent = historyAutoInstall
          ? pickText(`自动升级到 v${selected.version}`, `Auto-Upgrade to v${selected.version}`)
          : pickText(`升级到 v${selected.version}`, `Upgrade to v${selected.version}`);
      } else {
        actionBtn.textContent = historyAutoInstall
          ? pickText(`自动重装 v${selected.version}`, `Auto-Reinstall v${selected.version}`)
          : pickText(`重新下载 v${selected.version}`, `Redownload v${selected.version}`);
      }
    }
    if (openFolderBtn) {
      const hasFolder = Boolean(updaterState.lastDownload && updaterState.lastDownload.folderPath);
      openFolderBtn.hidden = !hasFolder;
    }
  }

  function renderUpdateModal() {
    renderModalTabs();
    renderLatestPanel();
    renderHistoryPanel();
    const closeBtn = modules.runtime.getById("updateModalClose");
    if (closeBtn) closeBtn.disabled = updaterState.downloading;
    renderUpdateProgress();
  }

  function setModalOpen(open, options = {}) {
    const modal = modules.runtime.getById("updateModal");
    if (!modal) return;
    if (open) {
      if (options.tab === "history" || options.tab === "latest") {
        updaterState.activeTab = options.tab;
      }
      updaterState.pendingRollbackVersion = "";
      renderUpdateModal();
    }
    if (modules.workspace && typeof modules.workspace.setModalOpen === "function") {
      modules.workspace.setModalOpen("updateModal", Boolean(open));
    } else {
      modal.classList.remove("is-closing");
      modal.classList.toggle("is-open", Boolean(open));
      document.body.classList.toggle("modal-open", Boolean(open) || Boolean(document.querySelector(".overlay-modal.is-open")));
    }
    modal.setAttribute("aria-hidden", open ? "false" : "true");
  }

  function switchModalTab(tab) {
    if (updaterState.downloading) return;
    const nextTab = tab === "history" ? "history" : "latest";
    updaterState.activeTab = nextTab;
    updaterState.pendingRollbackVersion = "";
    renderUpdateModal();
    if (nextTab === "history" && !updaterState.historyFetchedAt && !updaterState.loadingHistory) {
      void loadUpdateHistory({ force: false });
    }
  }

  async function openExternalUrl(url) {
    const target = String(url || UPDATER_RELEASES_PAGE_URL).trim();
    if (!target) return;
    if (modules.runtime.isPluginRuntime()) {
      await modules.runtime.callHost("shell.openExternal", [target, "Open PixelRunner GitHub Releases"], { timeoutMs: 10000 });
    } else if (typeof window.open === "function") {
      window.open(target, "_blank", "noopener,noreferrer");
    }
  }

  async function checkForUpdates(options = {}) {
    const silent = Boolean(options.silent);
    const force = Boolean(options.force);
    if (updaterState.checking || updaterState.downloading) return updaterState.latestResult;

    if (!force && silent) {
      if (updaterState.prefs.autoCheck === false) return null;
      if (Date.now() - Number(updaterState.prefs.lastCheckedAt || 0) < UPDATER_CHECK_INTERVAL_MS) {
        return null;
      }
    }

    if (!modules.runtime.isPluginRuntime()) {
      if (!silent) {
        setSettingsSummary(pickText("浏览器预览模式无法调用宿主检查更新。", "Update check requires Photoshop plugin runtime."), "warn");
      }
      return null;
    }

    updaterState.checking = true;
    renderSettingsControls();
    if (!silent) {
      setSettingsSummary(pickText("正在检查最新版本，请稍候...", "Checking for updates..."), "info");
    }

    try {
      const result = await modules.runtime.callHost(
        "updater.check",
        [{
          timeoutMs: silent ? 6000 : 10000
        }],
        { timeoutMs: 45000 }
      );
      updaterState.latestResult = result;
      if (typeof result.canAutoInstall === "boolean") {
        updaterState.canAutoInstall = result.canAutoInstall;
      }
      updaterState.lastDownload = null;
      updaterState.progress = null;
      if (Array.isArray(result.history) && result.history.length > 0 && updaterState.historyReleases.length === 0) {
        updaterState.historyReleases = result.history;
      }
      await savePrefs({ lastCheckedAt: Date.now() });
      renderHeaderBadges();

      if (result.hasUpdate) {
        setSettingsSummary(
          pickText(
            `发现新版本 v${result.latestVersion}（当前 v${updaterState.displayVersion}），可点击查看更新并下载安装包。`,
            `New version v${result.latestVersion} available (current v${updaterState.displayVersion}).`
          ),
          "success"
        );
        if (!silent) {
          setModalStatus("");
          setModalOpen(true, { tab: "latest" });
        }
      } else {
        setSettingsSummary(
          pickText(
            `当前已是最新版本 v${updaterState.displayVersion}。如需查看过往更新或回退，请点击「历史版本与回退」。`,
            `You are already on the latest version (v${updaterState.displayVersion}). Use "Version History & Rollback" to view older releases.`
          ),
          "success"
        );
      }
      return result;
    } catch (error) {
      const message = String(error && error.message || error || "未知错误");
      if (!silent) {
        setSettingsSummary(
          pickText(
            `检查更新失败：请先确认已开启网络代理（挂梯子）后重试。（${message}）`,
            `Update check failed. Please check your network/proxy and try again. (${message})`
          ),
          "error"
        );
      }
      return null;
    } finally {
      updaterState.checking = false;
      renderSettingsControls();
    }
  }

  async function loadUpdateHistory(options = {}) {
    const force = Boolean(options.force);
    if (updaterState.loadingHistory) return updaterState.historyReleases;
    if (!force && updaterState.historyFetchedAt && updaterState.historyReleases.length > 0) {
      renderHistoryPanel();
      return updaterState.historyReleases;
    }

    if (!modules.runtime.isPluginRuntime()) {
      updaterState.historyError = pickText("浏览器预览模式无法获取历史版本列表。", "Release history requires Photoshop plugin runtime.");
      renderHistoryPanel();
      return [];
    }

    updaterState.loadingHistory = true;
    updaterState.historyError = "";
    renderHistoryPanel();

    try {
      const result = await modules.runtime.callHost(
        "updater.getHistory",
        [{ timeoutMs: 10000 }],
        { timeoutMs: 45000 }
      );
      const releases = Array.isArray(result && result.releases) ? result.releases : [];
      if (typeof result?.canAutoInstall === "boolean") {
        updaterState.canAutoInstall = result.canAutoInstall;
      }
      updaterState.historyReleases = releases;
      updaterState.historyFetchedAt = Date.now();
      updaterState.historyError = "";

      if (releases.length > 0) {
        if (!updaterState.selectedHistoryVersion || !releases.some((item) => item.version === updaterState.selectedHistoryVersion)) {
          updaterState.selectedHistoryVersion = releases[0].version;
        }
        if (!updaterState.latestResult) {
          const newest = releases[0];
          updaterState.latestResult = {
            ok: true,
            checkedAt: result.fetchedAt || Date.now(),
            source: (result.sourcesUsed && result.sourcesUsed[0]) || "history",
            currentVersion: updaterState.currentVersion,
            flavor: updaterState.flavor,
            latestVersion: newest.version,
            tag: newest.tag,
            hasUpdate: isNewerVersion(newest.version, updaterState.currentVersion),
            publishedAt: newest.publishedAt,
            releaseUrl: newest.releaseUrl,
            notes: newest.notes,
            notesEn: newest.notesEn,
            matchedPackage: newest.matchedPackage,
            packages: newest.packages,
            history: releases
          };
          renderHeaderBadges();
        }
      }
      renderUpdateModal();
      return releases;
    } catch (error) {
      const message = String(error && error.message || error || "未知错误");
      updaterState.historyError = message;
      renderHistoryPanel();
      setModalStatus(
        pickText(
          `获取历史版本失败：请确认已开启网络代理（挂梯子）后重试。（${message}）`,
          `Failed to load release history. Please check your network/proxy and try again. (${message})`
        ),
        "error"
      );
      return [];
    } finally {
      updaterState.loadingHistory = false;
      renderHistoryPanel();
    }
  }

  async function openUpdateHistoryModal(options = {}) {
    setModalStatus("");
    setModalOpen(true, { tab: "history" });
    await loadUpdateHistory({ force: Boolean(options.force) });
  }

  async function downloadReleasePackage(release, options = {}) {
    const pkg = release && release.matchedPackage;
    if (!pkg || updaterState.downloading) return;
    if (!modules.runtime.isPluginRuntime()) return;

    const mode = options.mode || "update";
    const targetVersion = String(release.version || release.latestVersion || "").trim();
    const isRollback = mode === "rollback";
    const isReinstall = mode === "reinstall";
    const wantAutoInstall = Boolean(options.autoInstall) && !isRollback && supportsAutoInstall();

    updaterState.downloading = true;
    updaterState.pendingRollbackVersion = "";
    updaterState.activeDownloadMode = mode;
    updaterState.activeDownloadVersion = targetVersion;
    updaterState.progress = {
      visible: true,
      phase: "connecting",
      percent: 4,
      loadedBytes: 0,
      totalBytes: Number(pkg.size) || 0,
      speedBytesPerSec: 0,
      indeterminate: true,
      state: "active",
      label: "",
      metaText: ""
    };
    renderUpdateModal();
    setModalStatus(
      isRollback
        ? pickText(`正在下载 v${targetVersion} 回退安装包并校验完整性…`, `Downloading and verifying rollback package v${targetVersion}…`)
        : wantAutoInstall
          ? pickText("正在下载并校验安装包，完成后将自动启动更新程序…", "Downloading and verifying package; installer will launch automatically…")
          : pickText("正在下载并校验安装包…", "Downloading and verifying package…"),
      "info"
    );

    try {
      const downloaded = await modules.runtime.callHost(
        "updater.downloadPackage",
        [{
          url: pkg.url,
          expectedSha256: pkg.sha256,
          autoInstall: wantAutoInstall
        }],
        { timeoutMs: 320000 }
      );
      if (downloaded && downloaded.cancelled) {
        updaterState.progress = null;
        renderUpdateProgress();
        setModalStatus(pickText("已取消下载。", "Download cancelled."), "warn");
        return;
      }
      if (!downloaded?.verified) throw new Error(pickText("未能验证安装包。", "Package verification failed."));
      updaterState.lastDownload = downloaded;
      const sizeText = formatBytes(downloaded.byteLength);
      const verifyNote = pickText("SHA-256 校验通过", "SHA-256 verified");
      updaterState.progress = {
        visible: true,
        phase: "done",
        percent: 100,
        loadedBytes: Number(downloaded.byteLength) || Number(pkg.size) || 0,
        totalBytes: Number(downloaded.byteLength) || Number(pkg.size) || 0,
        speedBytesPerSec: 0,
        indeterminate: false,
        state: "success",
        label: downloaded.autoInstallLaunched
          ? pickText("下载完成，自动更新程序已启动", "Downloaded · Auto-updater launched")
          : downloaded.autoInstallCancelled
            ? pickText("安装包已下载，自动安装未启动", "Package downloaded · Auto-install cancelled")
            : isRollback
              ? pickText(`v${targetVersion} 回退安装包已下载并校验完成`, `Rollback package v${targetVersion} downloaded & verified`)
              : pickText("安装包已下载并校验完成", "Package downloaded & verified"),
        metaText: `${verifyNote}${sizeText ? ` · ${sizeText}` : ""}`
      };
      renderUpdateProgress();
      if (downloaded.autoInstallLaunched) {
        const isMacDesktop = updaterState.flavor === "desktop-macos";
        setModalStatus(
          isMacDesktop
            ? pickText(
              `${verifyNote}${sizeText ? `（${sizeText}）` : ""}，自动更新程序已启动！请先保存图片并退出 Photoshop（Command+Q），退出后将提示管理员授权并自动覆盖升级到原位置（资料全部保留）。`,
              `${verifyNote}${sizeText ? ` (${sizeText})` : ""}. Auto-updater launched! Save your work and quit Photoshop (Command+Q) to complete the upgrade automatically.`
            )
            : pickText(
              `${verifyNote}${sizeText ? `（${sizeText}）` : ""}，自动更新程序已启动！请先保存图片并关闭 Photoshop，关闭后会自动覆盖升级到原位置并询问是否重新打开 Photoshop（资料全部保留）。`,
              `${verifyNote}${sizeText ? ` (${sizeText})` : ""}. Auto-updater launched! Save your work and close Photoshop to finish upgrading automatically.`
            ),
          "success"
        );
      } else if (downloaded.autoInstallCancelled) {
        setModalStatus(
          pickText(
            `${verifyNote}${sizeText ? `（${sizeText}）` : ""}，但未获得管理员权限，自动安装未启动。你可重新点击自动更新并允许授权，或点击「打开保存位置」手动解压安装。`,
            `${verifyNote}${sizeText ? ` (${sizeText})` : ""}, but administrator permission was cancelled. Retry auto-update or open the folder to install manually.`
          ),
          "warn"
        );
      } else {
        const installGuide = isRollback
          ? (updaterState.flavor.startsWith("desktop-")
            ? pickText("请先备份资料并关闭 Photoshop，完整解压此旧版本安装包后按包内说明重新安装即可完成回退。", "Back up your data, close Photoshop, extract this older archive and follow its installation instructions to complete the rollback.")
            : pickText("请先关闭 Photoshop，解压此旧版本 ZIP 并替换原插件目录后重启 Photoshop 即可完成回退。", "Close Photoshop, extract this older ZIP to replace your plugin folder, then restart Photoshop to complete the rollback."))
          : isReinstall
            ? (updaterState.flavor.startsWith("desktop-")
              ? pickText("请关闭 Photoshop，解压安装包并按包内说明重新安装。", "Close Photoshop, extract the archive and follow the installation instructions to reinstall.")
              : pickText("请关闭 Photoshop，解压 ZIP 替换插件目录后重启 Photoshop。", "Close Photoshop, extract the ZIP to replace your plugin folder, then restart Photoshop."))
            : (updaterState.flavor.startsWith("desktop-")
              ? pickText("请备份资料、关闭 Photoshop，完整解压后按包内说明安装。", "Back up your data, close Photoshop, extract the archive and follow the installation instructions.")
              : pickText("请解压 ZIP 并替换插件目录后重启 Photoshop。", "Unzip and replace the plugin folder, then restart Photoshop."));
        setModalStatus(
          `${verifyNote}${sizeText ? `（${sizeText}）` : ""}：${downloaded.filePath || downloaded.fileName}。${installGuide}`,
          "success"
        );
      }
    } catch (error) {
      const prev = updaterState.progress || {};
      updaterState.progress = {
        visible: true,
        phase: "error",
        percent: Math.max(8, Number(prev.percent) || 8),
        loadedBytes: Number(prev.loadedBytes) || 0,
        totalBytes: Number(prev.totalBytes) || Number(pkg.size) || 0,
        speedBytesPerSec: 0,
        indeterminate: false,
        state: "error",
        label: isRollback
          ? pickText("回退包下载未完成", "Rollback download failed")
          : pickText("更新下载未完成", "Update download failed"),
        metaText: String(error && error.message || error || "")
      };
      renderUpdateProgress();
      setModalStatus(
        pickText(
          `下载失败：请确认已开启网络代理（挂梯子）后重试，或点击「查看发布页」改用浏览器下载。（${String(error && error.message || error)}）`,
          `Download failed. Please check your network/proxy or open the release page to download in your browser. (${String(error && error.message || error)})`
        ),
        "error"
      );
    } finally {
      updaterState.downloading = false;
      renderUpdateModal();
    }
  }

  async function downloadMatchedPackage() {
    const result = updaterState.latestResult;
    if (!result || !result.matchedPackage) return;
    await downloadReleasePackage(result, {
      mode: result.hasUpdate ? "update" : "reinstall",
      autoInstall: true
    });
  }

  function handleHistoryDownloadClick() {
    const selected = getSelectedHistoryRelease();
    if (!selected || !selected.matchedPackage || updaterState.downloading) return;
    const relation = selected.relation || classifyReleaseRelation(selected.version, updaterState.currentVersion);
    if (relation === "older") {
      updaterState.pendingRollbackVersion = selected.version;
      renderHistoryPanel();
      return;
    }
    const mode = relation === "newer" ? "update" : "reinstall";
    void downloadReleasePackage(selected, { mode, autoInstall: true });
  }

  function openLastDownloadedFolder() {
    const folder = updaterState.lastDownload && (updaterState.lastDownload.folderPath || updaterState.lastDownload.filePath);
    if (!folder || !modules.runtime.isPluginRuntime()) return;
    void modules.runtime.callHost("shell.openPath", [folder, "Open downloaded update folder"], { timeoutMs: 10000 }).catch(() => {});
  }

  function bindActions() {
    const runtime = modules.runtime;
    const checkBtn = runtime.getById("btnCheckUpdate");
    if (checkBtn) {
      checkBtn.addEventListener("click", () => {
        void checkForUpdates({ silent: false, force: true });
      });
    }
    const historyBtn = runtime.getById("btnOpenUpdateHistory");
    if (historyBtn) {
      historyBtn.addEventListener("click", () => {
        void openUpdateHistoryModal({ force: false });
      });
    }
    const releasesBtn = runtime.getById("btnOpenReleasesPage");
    if (releasesBtn) {
      releasesBtn.addEventListener("click", () => {
        const url = (updaterState.latestResult && updaterState.latestResult.releaseUrl) || UPDATER_RELEASES_PAGE_URL;
        void openExternalUrl(url);
      });
    }
    ["btnHeaderUpdateBadge", "btnSettingsUpdateBadge", "btnOpenUpdateModalInline"].forEach((id) => {
      const btn = runtime.getById(id);
      if (!btn) return;
      btn.addEventListener("click", () => {
        if (updaterState.latestResult) {
          setModalStatus("");
          setModalOpen(true, { tab: "latest" });
        } else {
          void checkForUpdates({ silent: false, force: true });
        }
      });
    });

    const tabLatestBtn = runtime.getById("btnUpdateTabLatest");
    if (tabLatestBtn) {
      tabLatestBtn.addEventListener("click", () => switchModalTab("latest"));
    }
    const tabHistoryBtn = runtime.getById("btnUpdateTabHistory");
    if (tabHistoryBtn) {
      tabHistoryBtn.addEventListener("click", () => switchModalTab("history"));
    }
    const refreshHistoryBtn = runtime.getById("btnRefreshUpdateHistory");
    if (refreshHistoryBtn) {
      refreshHistoryBtn.addEventListener("click", () => {
        setModalStatus("");
        void loadUpdateHistory({ force: true });
      });
    }

    document.addEventListener("keydown", (event) => {
      const modal = runtime.getById("updateModal");
      if (event.key === "Escape" && modal && modal.classList.contains("is-open") && !updaterState.downloading) {
        setModalOpen(false);
      }
    });

    const autoCheckEl = runtime.getById("settingsAutoCheckUpdateInput");
    if (autoCheckEl) {
      autoCheckEl.addEventListener("change", () => {
        void savePrefs({ autoCheck: Boolean(autoCheckEl.checked) });
      });
    }
    const closeBtn = runtime.getById("updateModalClose");
    const backdrop = runtime.getById("updateModalBackdrop");
    if (closeBtn) closeBtn.addEventListener("click", () => { if (!updaterState.downloading) setModalOpen(false); });
    if (backdrop) backdrop.addEventListener("click", () => { if (!updaterState.downloading) setModalOpen(false); });

    const downloadBtn = runtime.getById("btnUpdateDownloadPackage");
    if (downloadBtn) {
      downloadBtn.addEventListener("click", () => {
        void downloadMatchedPackage();
      });
    }

    const openFolderBtn = runtime.getById("btnUpdateOpenFolder");
    if (openFolderBtn) {
      openFolderBtn.addEventListener("click", openLastDownloadedFolder);
    }

    const modalReleaseBtn = runtime.getById("btnUpdateOpenReleasePage");
    if (modalReleaseBtn) {
      modalReleaseBtn.addEventListener("click", () => {
        const url = (updaterState.latestResult && updaterState.latestResult.releaseUrl) || UPDATER_RELEASES_PAGE_URL;
        void openExternalUrl(url);
      });
    }

    const skipBtn = runtime.getById("btnUpdateSkipVersion");
    if (skipBtn) {
      skipBtn.addEventListener("click", async () => {
        const version = updaterState.latestResult && updaterState.latestResult.latestVersion;
        if (version) await savePrefs({ skippedVersion: version });
        renderHeaderBadges();
        setModalOpen(false);
      });
    }

    const historyDownloadBtn = runtime.getById("btnHistoryDownloadPackage");
    if (historyDownloadBtn) {
      historyDownloadBtn.addEventListener("click", handleHistoryDownloadClick);
    }
    const historyExportBackupBtn = runtime.getById("btnHistoryExportBackup");
    if (historyExportBackupBtn) {
      historyExportBackupBtn.addEventListener("click", async () => {
        if (updaterState.downloading) return;
        if (!modules.templates || typeof modules.templates.exportTemplatesAsJson !== "function") return;
        try {
          const result = await modules.templates.exportTemplatesAsJson();
          if (result && result.outcome === "saved") {
            setModalStatus(
              pickText(
                `资料包备份已保存：${result.savedPath || "JSON 文件"}。现在可以放心下载回退包。`,
                `Backup exported: ${result.savedPath || "JSON file"}. You can now proceed with the rollback.`
              ),
              "success"
            );
          }
        } catch (error) {
          setModalStatus(
            pickText(
              `导出备份失败：${String(error && error.message || error)}`,
              `Backup export failed: ${String(error && error.message || error)}`
            ),
            "error"
          );
        }
      });
    }
    const confirmRollbackBtn = runtime.getById("btnConfirmRollbackDownload");
    if (confirmRollbackBtn) {
      confirmRollbackBtn.addEventListener("click", () => {
        const selected = getSelectedHistoryRelease();
        if (!selected || !selected.matchedPackage || updaterState.downloading) return;
        void downloadReleasePackage(selected, { mode: "rollback", autoInstall: false });
      });
    }
    const cancelRollbackBtn = runtime.getById("btnCancelRollbackDownload");
    if (cancelRollbackBtn) {
      cancelRollbackBtn.addEventListener("click", () => {
        updaterState.pendingRollbackVersion = "";
        renderHistoryPanel();
      });
    }
    const historyOpenFolderBtn = runtime.getById("btnHistoryOpenFolder");
    if (historyOpenFolderBtn) {
      historyOpenFolderBtn.addEventListener("click", openLastDownloadedFolder);
    }
    const historyReleaseBtn = runtime.getById("btnHistoryOpenReleasePage");
    if (historyReleaseBtn) {
      historyReleaseBtn.addEventListener("click", () => {
        const selected = getSelectedHistoryRelease();
        const url = (selected && selected.releaseUrl) || UPDATER_RELEASES_PAGE_URL;
        void openExternalUrl(url);
      });
    }

    global.addEventListener("pixelrunner:locale-change", () => {
      renderSettingsControls();
      renderHeaderBadges();
      renderUpdateModal();
    });
  }

  async function initialize(options = {}) {
    if (options && options.displayVersion) {
      updaterState.displayVersion = String(options.displayVersion);
      updaterState.currentVersion = normalizeSemver(options.displayVersion) || updaterState.currentVersion;
    }
    await loadPrefs();
    updaterState.initialized = true;
    renderSettingsControls();
    renderHeaderBadges();
    if (modules.runtime.isPluginRuntime() && updaterState.prefs.autoCheck !== false) {
      global.setTimeout(() => {
        void checkForUpdates({ silent: true, force: false });
      }, 3000);
    }
  }

  modules.updater = {
    state: updaterState,
    bindActions,
    initialize,
    checkForUpdates,
    loadUpdateHistory,
    openUpdateHistoryModal,
    downloadMatchedPackage,
    downloadReleasePackage,
    handleProgressEvent,
    setModalOpen,
    switchModalTab,
    syncVersionTexts,
    getFlavorLabel
  };
})(window);
