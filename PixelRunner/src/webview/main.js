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

function initializePixelRunnerApp() {
  const modules = window.PixelRunnerModules;
  document.body.classList.toggle("is-browser-preview", !modules.runtime.isPluginRuntime());

  modules.ui.bindTabs();
  bindPanelNavigation();
  modules.ui.bindTactileFeedback();
  modules.ui.bindSettingsCollapsibles();
  modules.ui.bindToolActions();
  modules.imageSplitter.bindActions();
  modules.blendMatch.bindBlendMatchActions();
  modules.spaceFx.bindSpaceFxActions();
  modules.oilPainting.bindActions();
  modules.postFx.bindActions();
  modules.apps.bindAppPicker();
  modules.appDiscovery?.bindActions();
  modules.workspace.bindWorkspaceActions();
  modules.relight?.bind();
  modules.aiOptimize.bindModalEvents();
  modules.ui.bindPlaceholderActions();
  bindGuide(modules);
  modules.templates.bindTemplateActions();
  modules.thirdPartyEffects?.bindActions();
  modules.resultGallery?.bindActions();
  modules.comfyui?.bindActions();
  modules.promptHistory.bindActions();
  modules.settings.bindSettingsActions();
  modules.updater?.bindActions();
  modules.license.bindActions();
  modules.sound.initialize();

  modules.settings.initializeSettings()
    .then(() => modules.promptHistory.initialize())
    .then(() => modules.thirdPartyEffects?.initialize())
    .then(() => modules.comfyui?.initialize())
    .then(() => modules.license.initialize())
    .then(async () => {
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
      const backup = modules.runtime.loadWorkspaceBackup ? await modules.runtime.loadWorkspaceBackup() : null;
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
      await modules.apps.refreshWorkspaceApps({ quiet: true });
      await modules.quickEntries.initializeQuickEntries();
      await modules.templates.refreshTemplates({ quiet: true });
    })
    .then(async () => {
      modules.apps.renderSavedAppsList();
      modules.templates.renderSavedTemplatesList();
      await modules.templates.renderPromptBundleManager();
      modules.promptHistory.renderSettingsSummary();
      modules.workspace.renderWorkspace();
      await modules.workspace.restorePendingMomoTasks();
      modules.ui.setActiveView("tabWorkspace");
      if (typeof modules.ui.refreshDynamicLabels === "function") {
        modules.ui.refreshDynamicLabels();
      }
      if (modules.runtime.isPluginRuntime()) {
        modules.workspace.refreshPhotoshopDocumentStatus({ quiet: true });
      }
      void modules.updater?.initialize({ displayVersion });

      modules.runtime.postHostMessage({
        type: "pixelrunner.webview.ready",
        version: displayVersion
      });
    })
    .catch((error) => {
      modules.settings.renderSettingsStatus(`初始化失败：${error.message}`, "error");
      modules.settings.renderSettingsDiagnostics("应用初始化未完成，请先检查 src/webview-entry.js 与宿主桥接。", {
        runtime: modules.state.state.hostRuntime,
        hasApiKey: false
      });
      modules.ui.logToWorkspace(`初始化失败：${error.message}`, "error", { stage: "startup", provider: "PixelRunner" });
    });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializePixelRunnerApp, { once: true });
} else {
  initializePixelRunnerApp();
}
