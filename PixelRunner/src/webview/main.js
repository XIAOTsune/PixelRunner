import { bindLazyTools } from "./lazy-tools.js";
import { bindDocumentStatus } from "./workspace/document-status.js";
import { createPanelPreferences } from "./panel-preferences.js";
import { bindPanelNavigation } from "./panel-navigation.js";
import { bindGuide } from "./guide.js";
import { version as manifestVersion } from "../../manifest.json";

const displayVersion = typeof PIXELRUNNER_DISPLAY_VERSION === "string" ? PIXELRUNNER_DISPLAY_VERSION : manifestVersion;

window.PixelRunnerModules = window.PixelRunnerModules || {};

window.PixelRunnerModules.main = {
  displayVersion,
  VIEW_MAP: {
    tabWorkspace: "viewWorkspace",
    tabTools: "viewTools",
    tabSettings: "viewSettings"
  }
};

async function initializePixelRunnerApp() {
  const modules = window.PixelRunnerModules;
  document.body.classList.toggle("is-browser-preview", !modules.runtime.isPluginRuntime());

  modules.ui.bindTabs();
  modules.panelPreferences = createPanelPreferences(modules);
  modules.ui.bindTactileFeedback();
  modules.ui.bindSettingsCollapsibles();
  modules.ui.bindToolActions();
  modules.imageSplitter.bindActions();
  modules.blendMatch.bindBlendMatchActions();
  bindLazyTools(modules);
  modules.workspace.bindWorkspaceActions();
  modules.aiOptimize.bindModalEvents();
  modules.ui.bindPlaceholderActions();
  modules.templates.bindTemplateActions();
  modules.thirdPartyEffects?.bindActions();
  modules.resultGallery?.bindActions();
  void modules.resultGallery?.restoreSession?.();
  modules.comfyui?.bindActions();
  modules.promptHistory.bindActions();
  modules.settings.bindSettingsActions();
  modules.updater?.bindActions();
  modules.license.bindActions();
  modules.sound.initialize();

  const startupWarnings = [];
  const runStartupStage = async (label, task) => {
    try {
      await task();
    } catch (error) {
      const message = String(error?.message || error || "未知错误");
      startupWarnings.push(`${label}：${message}`);
      modules.ui.logToWorkspace(`${label}失败（已继续加载其余模块）：${message}`, "warn", {
        stage: "startup",
        provider: "PixelRunner"
      });
    }
  };

  await runStartupStage("读取设置", () => modules.settings.initializeSettings());
  bindPanelNavigation(modules);
  bindGuide(modules);
  modules.apps.bindAppPicker();
  modules.appDiscovery?.bindActions();
  await runStartupStage("读取提示词历史", () => modules.promptHistory.initialize());
  await runStartupStage("初始化 ComfyUI", () => modules.comfyui?.initialize());
  await runStartupStage("读取授权状态", () => modules.license.initialize());
  await runStartupStage("加载应用与资料包", async () => {
    await modules.apps.refreshWorkspaceApps({ quiet: true });
    await modules.quickEntries.initializeQuickEntries();
    await modules.templates.refreshTemplates({ quiet: true });
    const keys = modules.state.STORAGE_KEYS;
    const hostStorageOptions = { requireHost: modules.runtime.isPluginRuntime() };
    const activeId = await modules.runtime.storageGetItem(keys.ACTIVE_PROMPT_BUNDLE, hostStorageOptions);
    if (activeId) modules.state.state.activePromptBundleId = String(activeId);
    const workspace = modules.state.state;
    const hasData = workspace.apps.length > 0 || workspace.templates.length > 0 || workspace.quickEntries.length > 0 ||
      Boolean(await modules.runtime.storageGetItem(keys.PROMPT_TEMPLATE_CATEGORIES, hostStorageOptions));
    const marker = await modules.runtime.storageGetItem(keys.WORKSPACE_INIT, hostStorageOptions);
    const backup = (!hasData || !activeId) && modules.runtime.loadWorkspaceBackup ? await modules.runtime.loadWorkspaceBackup() : null;
    if (!activeId && backup && backup.activePromptBundleId) {
      modules.state.state.activePromptBundleId = String(backup.activePromptBundleId);
      await modules.runtime.storageSetItem(keys.ACTIVE_PROMPT_BUNDLE, String(backup.activePromptBundleId), hostStorageOptions);
    }
    if (!hasData && backup) {
      await modules.runtime.storageSetItem(keys.APPS, JSON.stringify({ version: 3, appsByRegion: {
        cn: backup.apps.filter((item) => String(item.region || "cn") === "cn"),
        global: backup.apps.filter((item) => String(item.region || "cn") !== "cn")
      }}));
      await modules.runtime.storageSetItem(keys.PROMPT_TEMPLATES, JSON.stringify(backup.templates));
      await modules.runtime.storageSetItem(keys.PROMPT_TEMPLATE_CATEGORIES, JSON.stringify(backup.templateCategories));
      await modules.runtime.storageSetItem(keys.QUICK_ENTRIES, JSON.stringify({ version: 1, entries: backup.quickEntries }));
      if (backup.activePromptBundleId) {
        modules.state.state.activePromptBundleId = String(backup.activePromptBundleId);
        await modules.runtime.storageSetItem(keys.ACTIVE_PROMPT_BUNDLE, String(backup.activePromptBundleId), hostStorageOptions);
      }
      await modules.runtime.storageSetItem(keys.WORKSPACE_INIT, "true", hostStorageOptions);
    } else if (!hasData && !marker) await modules.templates.initializeBuiltinBundle();
    else if (!marker) await modules.runtime.storageSetItem(keys.WORKSPACE_INIT, "true", hostStorageOptions);
    if (typeof modules.templates.hydrateActivePromptBundleFromStorage === "function") {
      await modules.templates.hydrateActivePromptBundleFromStorage();
    }
    if (!hasData && (backup || !marker)) {
      await modules.apps.refreshWorkspaceApps({ quiet: true });
      await modules.quickEntries.initializeQuickEntries();
      await modules.templates.refreshTemplates({ quiet: true });
    }
  });

  modules.panelPreferences.workspaceReady();
  modules.apps.renderSavedAppsList();
  modules.templates.renderSavedTemplatesList();
  await runStartupStage("渲染资料包管理", () => modules.templates.renderPromptBundleManager());
  modules.promptHistory.renderSettingsSummary();
  modules.workspace.renderWorkspace();
  await runStartupStage("恢复待处理任务", () => modules.workspace.restorePendingMomoTasks());
  modules.ui.setActiveView("tabWorkspace");
  if (typeof modules.ui.refreshDynamicLabels === "function") {
    modules.ui.refreshDynamicLabels();
  }
  if (startupWarnings.length > 0) {
    modules.settings.renderSettingsStatus(`部分配置加载异常：${startupWarnings[0]}`, "warn");
  }
  if (modules.runtime.isPluginRuntime()) bindDocumentStatus(modules.runtime);
  void modules.updater?.initialize({ displayVersion });

  modules.runtime.postHostMessage({
    type: "pixelrunner.webview.ready",
    version: displayVersion
  });
}

function start() {
  void initializePixelRunnerApp().catch((error) => {
      const modules = window.PixelRunnerModules;
      modules.runtime?.postHostMessage({ type: "pixelrunner.webview.failed", message: String(error?.message || error) });
      modules.settings.renderSettingsStatus(`初始化失败：${error.message}`, "error");
      modules.settings.renderSettingsDiagnostics("应用初始化未完成，请先检查 src/webview-entry.js 与宿主桥接。", {
        runtime: modules.state.state.hostRuntime,
        hasApiKey: false
      });
      modules.ui.logToWorkspace(`初始化失败：${error.message}`, "error", { stage: "startup", provider: "PixelRunner" });
    });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
  start();
}
