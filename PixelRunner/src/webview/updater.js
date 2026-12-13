import { version as manifestVersion } from "../../manifest.json";
import {
  UPDATER_CHECK_INTERVAL_MS,
  UPDATER_RELEASES_PAGE_URL,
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
    skippedVersion: "",
    customManifestUrl: ""
  });

  const updaterState = {
    initialized: false,
    checking: false,
    downloading: false,
    currentVersion: normalizeSemver(typeof PIXELRUNNER_DISPLAY_VERSION === "string" ? PIXELRUNNER_DISPLAY_VERSION : manifestVersion) || "3.1.2",
    displayVersion: typeof PIXELRUNNER_DISPLAY_VERSION === "string" ? PIXELRUNNER_DISPLAY_VERSION : manifestVersion,
    flavor: normalizeBuildFlavor(typeof PIXELRUNNER_BUILD_FLAVOR === "string" ? PIXELRUNNER_BUILD_FLAVOR : "uxp-standard"),
    prefs: { ...DEFAULT_PREFS },
    latestResult: null,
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
    switch (String(phase || "")) {
      case "preparing":
        return pickText("等待选择保存位置…", "Choosing save location…");
      case "connecting":
        return pickText("正在连接下载服务器…", "Connecting to download server…");
      case "downloading":
        return pickText("正在下载安装包…", "Downloading update package…");
      case "verifying":
        return pickText("正在校验安装包完整性 (SHA-256)…", "Verifying package integrity (SHA-256)…");
      case "writing":
        return pickText("正在写入本地安装包…", "Saving package to disk…");
      case "launching":
        return pickText("正在启动自动更新程序…", "Launching auto-updater…");
      case "done":
        return pickText("更新包准备完成", "Update package ready");
      case "error":
        return pickText("更新下载失败", "Update download failed");
      default:
        return pickText("正在处理更新…", "Updating…");
    }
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

    const downloadBtn = modules.runtime.getById("btnUpdateDownloadPackage");
    if (downloadBtn && updaterState.downloading) {
      downloadBtn.textContent = indeterminate
        ? pickText("正在下载更新…", "Downloading update…")
        : pickText(`正在更新 ${pct}%…`, `Updating ${pct}%…`);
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

  function getStorageKey() {
    return (modules.state && modules.state.STORAGE_KEYS && modules.state.STORAGE_KEYS.UPDATER_STATE) || "pixelrunner.updater.state.v1";
  }

  function normalizePrefs(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    return {
      autoCheck: source.autoCheck !== false,
      lastCheckedAt: Number.isFinite(Number(source.lastCheckedAt)) ? Math.max(0, Number(source.lastCheckedAt)) : 0,
      skippedVersion: normalizeSemver(source.skippedVersion || ""),
      customManifestUrl: String(source.customManifestUrl || "").trim()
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
    const mirrorEl = modules.runtime.getById("settingsUpdateMirrorUrlInput");
    if (mirrorEl) mirrorEl.value = updaterState.prefs.customManifestUrl || "";
    const checkBtn = modules.runtime.getById("btnCheckUpdate");
    if (checkBtn) checkBtn.disabled = updaterState.checking;
  }

  function renderUpdateModal() {
    const result = updaterState.latestResult;
    if (!result) return;
    const versionEl = modules.runtime.getById("updateModalVersionRange");
    const metaEl = modules.runtime.getById("updateModalMeta");
    const notesEl = modules.runtime.getById("updateModalNotes");
    const pkgEl = modules.runtime.getById("updateModalPackageInfo");
    const downloadBtn = modules.runtime.getById("btnUpdateDownloadPackage");
    const openFolderBtn = modules.runtime.getById("btnUpdateOpenFolder");
    const skipBtn = modules.runtime.getById("btnUpdateSkipVersion");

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
    if (pkgEl) {
      if (pkg) {
        const sizeText = formatBytes(pkg.size);
        const verifyText = pkg.sha256 ? pickText("下载后自动校验完整性", "Auto integrity check") : pickText("官方安全直链", "Official HTTPS download");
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
        ? (pct != null ? pickText(`正在更新 ${pct}%…`, `Updating ${pct}%…`) : pickText("正在下载并校验...", "Downloading & verifying..."))
        : pickText("下载并自动更新", "Download & Auto-Update");
    }
    const closeBtn = modules.runtime.getById("updateModalClose");
    if (closeBtn) closeBtn.disabled = updaterState.downloading;
    if (openFolderBtn) {
      const hasFolder = Boolean(updaterState.lastDownload && updaterState.lastDownload.folderPath);
      openFolderBtn.hidden = !hasFolder;
    }
    if (skipBtn) {
      skipBtn.hidden = !result.hasUpdate;
      skipBtn.disabled = updaterState.downloading;
    }
    renderUpdateProgress();
  }

  function setModalOpen(open) {
    const modal = modules.runtime.getById("updateModal");
    if (!modal) return;
    if (open) renderUpdateModal();
    if (modules.workspace && typeof modules.workspace.setModalOpen === "function") {
      modules.workspace.setModalOpen("updateModal", Boolean(open));
    } else {
      modal.classList.remove("is-closing");
      modal.classList.toggle("is-open", Boolean(open));
      document.body.classList.toggle("modal-open", Boolean(open) || Boolean(document.querySelector(".overlay-modal.is-open")));
    }
    modal.setAttribute("aria-hidden", open ? "false" : "true");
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
    if (updaterState.checking) return updaterState.latestResult;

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
          currentVersion: updaterState.currentVersion,
          flavor: updaterState.flavor,
          customManifestUrl: updaterState.prefs.customManifestUrl,
          timeoutMs: silent ? 6000 : 10000
        }],
        { timeoutMs: 45000 }
      );
      updaterState.latestResult = result;
      updaterState.lastDownload = null;
      updaterState.progress = null;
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
          setModalOpen(true);
        }
      } else {
        setSettingsSummary(
          pickText(
            `当前已是最新版本 v${updaterState.displayVersion}，无需更新。`,
            `You are already on the latest version (v${updaterState.displayVersion}).`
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

  async function downloadMatchedPackage() {
    const result = updaterState.latestResult;
    const pkg = result && result.matchedPackage;
    if (!pkg || updaterState.downloading) return;
    if (!modules.runtime.isPluginRuntime()) return;

    updaterState.downloading = true;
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
      pickText("正在下载并校验安装包，完成后将自动启动更新程序...", "Downloading and verifying package; installer will launch automatically..."),
      "info"
    );

    try {
      const downloaded = await modules.runtime.callHost(
        "updater.downloadPackage",
        [{
          url: pkg.url,
          fileName: pkg.name,
          expectedSize: Number(pkg.size) || 0,
          expectedSha256: pkg.sha256 || "",
          autoInstall: true,
          timeoutMs: 300000
        }],
        { timeoutMs: 320000 }
      );
      if (downloaded && downloaded.cancelled) {
        updaterState.progress = null;
        renderUpdateProgress();
        setModalStatus(pickText("已取消下载。", "Download cancelled."), "warn");
        return;
      }
      updaterState.lastDownload = downloaded;
      const sizeText = formatBytes(downloaded.byteLength);
      const verifyNote = downloaded.verified
        ? pickText("SHA-256 校验通过", "SHA-256 verified")
        : pickText("下载完成", "Downloaded");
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
          : pickText("安装包已下载并校验完成", "Package downloaded & verified"),
        metaText: `${verifyNote}${sizeText ? ` · ${sizeText}` : ""}`
      };
      renderUpdateProgress();
      if (downloaded.autoInstallLaunched) {
        setModalStatus(
          pickText(
            `${verifyNote}${sizeText ? `（${sizeText}）` : ""}，自动更新程序已启动！请先在系统授权提示中点「是」，再保存图片并关闭 Photoshop，关闭后会自动覆盖升级到原位置并询问是否重新打开 Photoshop。`,
            `${verifyNote}${sizeText ? ` (${sizeText})` : ""}. Auto-updater launched! Approve UAC, save your work, and close Photoshop to finish upgrading automatically.`
          ),
          "success"
        );
      } else if (downloaded.autoInstallCancelled) {
        setModalStatus(
          pickText(
            `${verifyNote}${sizeText ? `（${sizeText}）` : ""}，但未获得管理员权限，自动安装未启动。你可重新点击「下载并自动更新」并允许授权，或点击「打开保存位置」手动解压安装。`,
            `${verifyNote}${sizeText ? ` (${sizeText})` : ""}, but administrator permission was cancelled. Retry auto-update or open the folder to install manually.`
          ),
          "warn"
        );
      } else {
        const installGuide = updaterState.flavor.startsWith("desktop-")
          ? pickText("请关闭 Photoshop，完整解压后运行安装脚本即可升级（所有资料会自动保留）。", "Close Photoshop, unzip completely, and run the installer to upgrade (all data is preserved).")
          : pickText("请解压 ZIP 并替换插件目录后重启 Photoshop。", "Unzip and replace the plugin folder, then restart Photoshop.");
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
        label: pickText("更新下载未完成", "Update download failed"),
        metaText: String(error && error.message || error || "")
      };
      renderUpdateProgress();
      setModalStatus(
        pickText(
          `下载失败：请确认已开启网络代理（挂梯子）后重试，或点击「前往下载页」改用浏览器下载。（${String(error && error.message || error)}）`,
          `Download failed. Please check your network/proxy or click "Download Page" to download in your browser. (${String(error && error.message || error)})`
        ),
        "error"
      );
    } finally {
      updaterState.downloading = false;
      renderUpdateModal();
    }
  }

  function bindActions() {
    const runtime = modules.runtime;
    const checkBtn = runtime.getById("btnCheckUpdate");
    if (checkBtn) {
      checkBtn.addEventListener("click", () => {
        void checkForUpdates({ silent: false, force: true });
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
          setModalOpen(true);
        } else {
          void checkForUpdates({ silent: false, force: true });
        }
      });
    });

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
    const mirrorEl = runtime.getById("settingsUpdateMirrorUrlInput");
    if (mirrorEl) {
      mirrorEl.addEventListener("change", () => {
        void savePrefs({ customManifestUrl: String(mirrorEl.value || "").trim() });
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
      openFolderBtn.addEventListener("click", () => {
        const folder = updaterState.lastDownload && (updaterState.lastDownload.folderPath || updaterState.lastDownload.filePath);
        if (!folder || !modules.runtime.isPluginRuntime()) return;
        void modules.runtime.callHost("shell.openPath", [folder, "Open downloaded update folder"], { timeoutMs: 10000 }).catch(() => {});
      });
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
    downloadMatchedPackage,
    handleProgressEvent,
    setModalOpen,
    syncVersionTexts,
    getFlavorLabel
  };
})(window);
