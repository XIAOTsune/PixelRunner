(function initUiModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});
  const DONATION_LINKS = {
    wx: "wxp://f2f0xp-V9KpvqacwxxGZ3zXDCGI_z11NO-xT2ukCb4JHZyI",
    zfb: "https://qr.alipay.com/fkx12142r0sdwj4kizujk2f",
    runninghub: {
      cn: "https://www.runninghub.cn/?inviteCode=eervi6km",
      global: "https://www.runninghub.ai/?inviteCode=qs9zvbim"
    },
    runninghubInvite: {
      cn: { code: "eervi6km", inviteUrl: "https://www.runninghub.cn/invite", registerUrl: "https://www.runninghub.cn/?inviteCode=eervi6km", label: "国内版" },
      global: { code: "qs9zvbim", inviteUrl: "https://www.runninghub.ai/invite", registerUrl: "https://www.runninghub.ai/?inviteCode=qs9zvbim", label: "国际版" }
    },
    tutorial: "./pages/runninghub-guide.html"
  };
  const GLOW_DEFAULTS = {
    style: "shine",
    strength: 40,
    radius: 20,
    threshold: 20,
    saturation: 0,
    brightnessBias: 0,
    colorEnabled: false,
    colorAmount: 0,
    colorHex: "#ffd27a",
    chromatic: 0,
    starLength: 52,
    starRotation: 0,
    starVisible: 68,
    streakLength: 86,
    streakVisible: 62
  };
  const GLOW_THRESHOLD_CURVE_EXPONENT = 2.15;
  const GLOW_PREVIEW_LAYER_NAME = "PixelRunner Glow Preview";
  const GLOW_STYLE_LABELS = {
    none: "无",
    darksoft: "黑柔",
    darkSoft: "黑柔",
    whitesoft: "白柔",
    whiteSoft: "白柔",
    shine: "辉光",
    starburst: "星芒",
    anamorphic: "宽幕拉丝",
    natural: "黑柔",
    soft: "白柔",
    dreamy: "辉光"
  };

  function syncSliderFill(input) {
    if (!input || input.type !== "range") return;
    const min = Number(input.min);
    const max = Number(input.max);
    const val = Number(input.value);
    const safeMin = Number.isFinite(min) ? min : 0;
    const safeMax = Number.isFinite(max) && max > safeMin ? max : 100;
    const safeVal = Number.isFinite(val) ? val : safeMin;
    const pct = Math.max(0, Math.min(100, ((safeVal - safeMin) / (safeMax - safeMin)) * 100));
    input.style.setProperty("--slider-pct", `${pct.toFixed(2)}%`);
  }

  function syncAllSliderFills(root = document) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll('.studio-modal-card input[type="range"]').forEach(syncSliderFill);
  }

  function bindStudioSliderUX(root = document) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    const resetTip = pickText("双击恢复默认值", "Double-click to reset");
    root.querySelectorAll('.studio-modal-card input[type="range"]').forEach((input) => {
      syncSliderFill(input);
      if (input.dataset.studioSliderBound === "true") return;
      input.dataset.studioSliderBound = "true";
      const getDefaultVal = () => (input.dataset.default != null ? String(input.dataset.default) : String(input.defaultValue || ""));
      if (!input.title && getDefaultVal() !== "") input.title = resetTip;
      input.addEventListener("input", () => syncSliderFill(input));
      input.addEventListener("change", () => syncSliderFill(input));
      const resetToDefault = () => {
        const nextVal = getDefaultVal();
        if (input.disabled || nextVal === "") return;
        if (String(input.value) === nextVal) return;
        input.value = nextVal;
        syncSliderFill(input);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      };
      input.addEventListener("dblclick", (event) => {
        event.preventDefault();
        resetToDefault();
      });
      const fieldLabel = input.closest("label.field")?.querySelector(".field-label");
      if (fieldLabel && fieldLabel.dataset.studioResetBound !== "true") {
        fieldLabel.dataset.studioResetBound = "true";
        if (!fieldLabel.title && getDefaultVal() !== "") fieldLabel.title = resetTip;
        fieldLabel.addEventListener("dblclick", (event) => {
          event.preventDefault();
          resetToDefault();
        });
      }
    });
  }

  function isEditableTarget(target) {
    if (!target || !target.tagName) return false;
    const tag = String(target.tagName).toUpperCase();
    if (tag === "TEXTAREA" || tag === "SELECT") return true;
    if (tag === "INPUT") {
      const type = String(target.type || "").toLowerCase();
      return !["range", "checkbox", "radio", "button", "submit", "reset"].includes(type);
    }
    return Boolean(target.isContentEditable);
  }

  function bindHoldCompareButton(button, onToggle) {
    if (!button || button.dataset.compareBound === "true") return;
    button.dataset.compareBound = "true";
    let active = false;
    const set = (next) => {
      const state = Boolean(next);
      if (active === state) return;
      active = state;
      button.classList.toggle("is-active", state);
      button.setAttribute("aria-pressed", state ? "true" : "false");
      if (typeof onToggle === "function") onToggle(state);
    };
    button.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
      event.preventDefault();
      set(true);
    });
    const release = (event) => {
      if (!active) return;
      if (event) event.stopPropagation();
      set(false);
    };
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("pointerleave", release);
    window.addEventListener("pointerup", release);
    window.addEventListener("blur", release);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
    });
  }

  function pickText(zh, en, params) {
    if (modules.i18n && typeof modules.i18n.pickLocaleText === "function") {
      return modules.i18n.pickLocaleText(zh, en, params);
    }
    return zh;
  }

  function updateLogLatestPreview(text, type = "info") {
    const preview = modules.runtime.getById("logLatestPreview");
    if (!preview) return;
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    preview.textContent = clean || pickText("空闲", "Idle");
    preview.dataset.level = String(type || "info");
    preview.classList.remove("is-pulsing");
    void preview.offsetWidth;
    preview.classList.add("is-pulsing");
  }

  function logToWorkspace(message, type = "info") {
    const runtime = modules.runtime;
    const logWindow = runtime.getById("logWindow");
    if (!logWindow) return;

    const normalizedType = String(type || "info").toUpperCase();
    const text = `[${normalizedType}] ${String(message || "")}`;
    logWindow.value = logWindow.value ? `${logWindow.value}\n${text}` : text;
    logWindow.scrollTop = logWindow.scrollHeight;
    updateLogLatestPreview(String(message || ""), type);

    runtime.postHostMessage({
      type: "pixelrunner.webview.log",
      level: String(type || "info"),
      message: String(message || "")
    });
  }

  function syncNavIndicator(activeTabId) {
    const indicator = modules.runtime.getById("navActiveIndicator");
    if (!indicator) return;
    const nav = indicator.parentElement;
    if (!nav) return;
    const activeTab =
      (activeTabId ? modules.runtime.getById(activeTabId) : null) ||
      nav.querySelector(".nav-tab.active");
    if (!activeTab) return;
    const navRect = nav.getBoundingClientRect();
    const tabRect = activeTab.getBoundingClientRect();
    if (!navRect.width || !tabRect.width) return;
    const left = Math.max(0, tabRect.left - navRect.left - (nav.clientLeft || 0));
    indicator.style.width = `${tabRect.width}px`;
    indicator.style.transform = `translate3d(${left}px, 0, 0)`;
    indicator.classList.add("is-ready");
  }

  function setActiveView(activeTabId) {
    if (modules.sound && typeof modules.sound.closeVolumePopover === "function") {
      modules.sound.closeVolumePopover();
    }
    Object.entries(modules.main.VIEW_MAP).forEach(([tabId, viewId]) => {
      const tab = modules.runtime.getById(tabId);
      const view = modules.runtime.getById(viewId);
      const isActive = tabId === activeTabId;
      if (tab) {
        tab.classList.toggle("active", isActive);
        tab.setAttribute("aria-selected", String(isActive));
      }
      if (view) {
        view.classList.toggle("active", isActive);
        view.classList.toggle("is-hidden", !isActive);
      }
    });
    syncNavIndicator(activeTabId);
  }

  function bindTabs() {
    Object.keys(modules.main.VIEW_MAP).forEach((tabId) => {
      const tab = modules.runtime.getById(tabId);
      if (!tab) return;
      tab.addEventListener("click", () => setActiveView(tabId));
    });
    if (typeof window !== "undefined") {
      window.addEventListener("resize", () => syncNavIndicator());
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => syncNavIndicator());
      }
    }
    const logCard = modules.runtime.getById("logCard");
    const toggleLogBtn = modules.runtime.getById("btnToggleLog");
    if (logCard && toggleLogBtn) {
      toggleLogBtn.addEventListener("click", () => {
        const collapsed = logCard.classList.toggle("is-collapsed");
        toggleLogBtn.setAttribute("aria-expanded", String(!collapsed));
      });
    }
    const logWindow = modules.runtime.getById("logWindow");
    if (logWindow && logWindow.value) {
      const lastLine = logWindow.value.split(/\r?\n/).filter(Boolean).pop() || "";
      updateLogLatestPreview(lastLine.replace(/^\[[^\]]+\]\s*/, ""), "info");
    }
  }

  function bindTactileFeedback() {
    const TACTILE_SELECTOR = ".ghost-btn, .mini-btn, .secondary-btn, .primary-btn, .nav-tab, .donation-card, .region-segmented-btn, .theme-swatch, .theme-style-card, .post-fx-effect-card";
    let activeEl = null;
    let releaseTimer = null;
    const clearActive = () => {
      if (releaseTimer) clearTimeout(releaseTimer);
      releaseTimer = null;
      if (activeEl) activeEl.classList.remove("is-pressed");
      activeEl = null;
    };
    document.addEventListener("pointerdown", (event) => {
      const target = event.target && event.target.closest ? event.target.closest(TACTILE_SELECTOR) : null;
      if (!target || target.disabled) return;
      clearActive();
      activeEl = target;
      target.classList.add("is-pressed");
    });
    const handleRelease = () => {
      if (!activeEl) return;
      const el = activeEl;
      if (releaseTimer) clearTimeout(releaseTimer);
      releaseTimer = setTimeout(() => {
        el.classList.remove("is-pressed");
        if (activeEl === el) activeEl = null;
        releaseTimer = null;
      }, 115);
    };
    document.addEventListener("pointerup", handleRelease);
    document.addEventListener("pointercancel", clearActive);
    window.addEventListener("blur", clearActive);
  }

  function bindSettingsCollapsibles() {
    const detailsList = Array.from(document.querySelectorAll("details.settings-collapsible"));
    const prefersReducedMotion = () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    detailsList.forEach((details) => {
      if (!details || details.dataset.prAccordionBound === "true") return;
      const children = Array.from(details.children || []);
      const summary = children.find((el) => el.matches && el.matches("summary.settings-collapse-summary"));
      const body = children.find((el) => el.classList && el.classList.contains("collapsible-body"));
      if (!summary || !body) return;
      details.dataset.prAccordionBound = "true";

      const anim = { timer: null, onEnd: null, phase: "idle" };

      const clearListeners = () => {
        if (anim.timer) {
          clearTimeout(anim.timer);
          anim.timer = null;
        }
        if (anim.onEnd) {
          body.removeEventListener("transitionend", anim.onEnd);
          anim.onEnd = null;
        }
      };

      const finishAnimation = (finalOpen) => {
        clearListeners();
        details.classList.remove("is-animating", "is-expanding", "is-collapsing");
        body.style.removeProperty("transition");
        body.style.removeProperty("height");
        body.style.removeProperty("padding-top");
        body.style.removeProperty("padding-bottom");
        body.style.removeProperty("opacity");
        body.style.removeProperty("transform");
        body.style.removeProperty("overflow");
        body.style.removeProperty("will-change");
        details.open = finalOpen;
        anim.phase = "idle";
      };

      summary.addEventListener("click", (event) => {
        if (prefersReducedMotion()) return;
        event.preventDefault();

        const shouldExpand =
          anim.phase === "expanding"
            ? false
            : anim.phase === "collapsing"
              ? true
              : !details.open;

        const isPixelStyle = document.body && document.body.dataset.themeStyle === "pixel";
        const expandEase = isPixelStyle ? "steps(5)" : "cubic-bezier(0.22, 1, 0.36, 1)";
        const collapseEase = isPixelStyle ? "steps(4)" : "cubic-bezier(0.4, 0, 0.2, 1)";

        if (shouldExpand) {
          const interruptingCollapse = anim.phase === "collapsing";
          const startHeight = interruptingCollapse ? body.getBoundingClientRect().height : 0;
          const startOpacity = interruptingCollapse ? (getComputedStyle(body).opacity || "0") : "0";
          clearListeners();

          details.open = true;
          details.classList.remove("is-collapsing");
          details.classList.add("is-animating", "is-expanding");
          anim.phase = "expanding";

          body.style.transition = "none";
          body.style.height = "auto";
          body.style.paddingTop = "";
          body.style.paddingBottom = "";
          body.style.overflow = "hidden";
          const targetHeight = body.offsetHeight || body.scrollHeight;

          body.style.height = `${startHeight}px`;
          body.style.opacity = startOpacity;
          body.style.transform = interruptingCollapse ? "translateY(-2px)" : "translateY(-6px)";
          if (!interruptingCollapse) {
            body.style.paddingTop = "0px";
            body.style.paddingBottom = "0px";
          }
          void body.offsetHeight;

          body.style.willChange = "height, opacity, transform";
          body.style.transition = [
            `height 250ms ${expandEase}`,
            `padding-top 250ms ${expandEase}`,
            `padding-bottom 250ms ${expandEase}`,
            "opacity 200ms ease-out",
            `transform 250ms ${expandEase}`
          ].join(", ");
          body.style.height = `${targetHeight}px`;
          body.style.paddingTop = "";
          body.style.paddingBottom = "";
          body.style.opacity = "1";
          body.style.transform = "translateY(0)";

          anim.onEnd = (endEvent) => {
            if (endEvent.target !== body || endEvent.propertyName !== "height") return;
            finishAnimation(true);
          };
          body.addEventListener("transitionend", anim.onEnd);
          anim.timer = setTimeout(() => finishAnimation(true), 320);
        } else {
          const startHeight = body.getBoundingClientRect().height || body.offsetHeight;
          const startOpacity = getComputedStyle(body).opacity || "1";
          clearListeners();

          details.classList.remove("is-expanding");
          details.classList.add("is-animating", "is-collapsing");
          anim.phase = "collapsing";

          body.style.transition = "none";
          body.style.overflow = "hidden";
          body.style.height = `${startHeight}px`;
          body.style.opacity = startOpacity;
          body.style.transform = "translateY(0)";
          void body.offsetHeight;

          body.style.willChange = "height, opacity, transform";
          body.style.transition = [
            `height 200ms ${collapseEase}`,
            `padding-top 200ms ${collapseEase}`,
            `padding-bottom 200ms ${collapseEase}`,
            "opacity 145ms ease-in",
            `transform 200ms ${collapseEase}`
          ].join(", ");
          body.style.height = "0px";
          body.style.paddingTop = "0px";
          body.style.paddingBottom = "0px";
          body.style.opacity = "0";
          body.style.transform = "translateY(-4px)";

          anim.onEnd = (endEvent) => {
            if (endEvent.target !== body || endEvent.propertyName !== "height") return;
            finishAnimation(false);
          };
          body.addEventListener("transitionend", anim.onEnd);
          anim.timer = setTimeout(() => finishAnimation(false), 270);
        }
      });
    });
  }

  function bindPlaceholderActions() {
    const runtime = modules.runtime;
    const logWindow = runtime.getById("logWindow");
    const clearButton = runtime.getById("btnClearLog");
    const donateButtons = ["btnDonate", "btnDonateTools", "btnDonateSettings"]
      .map((id) => runtime.getById(id))
      .filter(Boolean);
    const donationModalClose = runtime.getById("donationModalClose");
    const donationStatusHint = runtime.getById("donationStatusHint");
    const donationCards = ["donationWxCard", "donationZfbCard"]
      .map((id) => runtime.getById(id))
      .filter(Boolean);
    const btnOpenRunningHubCnSite = runtime.getById("btnOpenRunningHubCnSite");
    const btnOpenRunningHubGlobalSite = runtime.getById("btnOpenRunningHubGlobalSite");
    const btnOpenTutorialSite = runtime.getById("btnOpenTutorialSite");

    const setDonationStatus = (message, type = "info") => {
      runtime.setSummaryStatus(donationStatusHint, message, type);
    };

    const openDonationModal = () => {
      modules.workspace.setModalOpen("donationModal", true);
      setDonationStatus("二维码已就绪，可点击二维码尝试打开链接。", "info");
    };

    const closeDonationModal = () => {
      modules.workspace.setModalOpen("donationModal", false);
    };

    const openLinkInPreview = (url, label) => {
      try {
        global.open(String(url || "").trim(), "_blank", "noopener");
        setDonationStatus(`已尝试打开 ${label}。`, "success");
      } catch (_) {
        setDonationStatus(`打开 ${label} 失败，请直接扫码或手动访问。`, "error");
      }
    };

    const openExternalLink = async (url, label, developerText) => {
      const target = String(url || "").trim();
      if (!target) return;

      if (!runtime.isPluginRuntime()) {
        openLinkInPreview(target, label);
        return;
      }

      try {
        const result = await runtime.callHost("shell.openExternal", [target, developerText], { timeoutMs: 15000 });
        if (result && result.ok) {
          setDonationStatus(`已打开 ${label}。`, "success");
          return;
        }
        setDonationStatus(`打开 ${label} 失败，请直接扫码或手动访问。`, "error");
      } catch (error) {
        setDonationStatus(`打开 ${label} 失败：${error.message}`, "error");
      }
    };

    const openTutorialPage = async () => {
      if (!runtime.isPluginRuntime()) {
        openLinkInPreview(DONATION_LINKS.tutorial, "教程页面");
        return;
      }

      try {
        const resolved = await runtime.callHost("shell.resolveTutorialPath", [], { timeoutMs: 15000 });
        const tutorialPath = String((resolved && resolved.path) || "").trim();
        const tutorialUrl = String((resolved && resolved.url) || "").trim();
        if (!tutorialPath && !tutorialUrl) {
          setDonationStatus("无法定位本地教程文件，请检查 pages/runninghub-guide.html。", "error");
          return;
        }

        const opened = tutorialUrl
          ? await runtime.callHost(
              "shell.openExternal",
              [tutorialUrl, "将使用系统默认浏览器打开本地教程页面。"],
              { timeoutMs: 15000 }
            )
          : await runtime.callHost(
              "shell.openPath",
              [tutorialPath, "将使用系统默认浏览器打开本地教程页面。"],
              { timeoutMs: 15000 }
            );
        if (opened && opened.ok) {
          setDonationStatus("已打开教程页面。", "success");
          return;
        }
        setDonationStatus("打开教程失败，请检查系统默认浏览器设置。", "error");
      } catch (error) {
        setDonationStatus(`打开教程失败：${error.message}`, "error");
      }
    };

    donateButtons.forEach((button) => {
      button.addEventListener("click", openDonationModal);
    });

    if (donationModalClose) donationModalClose.addEventListener("click", closeDonationModal);

    document.addEventListener("click", (event) => {
      if (event.target && event.target.closest("#donationBackdrop")) closeDonationModal();
    });

    donationCards.forEach((card) => {
      card.addEventListener("click", () => {
        const label = card.id === "donationWxCard" ? "微信赞助链接" : "支付宝赞助链接";
        void openExternalLink(card.getAttribute("data-donation-url"), label, `将尝试打开 ${label}。`);
      });
    });

    [
      { button: btnOpenRunningHubCnSite, region: "cn", label: "RunningHub 国内站" },
      { button: btnOpenRunningHubGlobalSite, region: "global", label: "RunningHub 国际站" }
    ].forEach(({ button, region, label }) => {
      if (!button) return;
      button.addEventListener("click", () => {
        void openExternalLink(
          DONATION_LINKS.runninghub[region] || DONATION_LINKS.runninghub.cn,
          label,
          `将使用系统默认浏览器打开 ${label}。`
        );
      });
    });

    const copyDonationText = async (text) => {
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
        document.body.appendChild(helper);
        helper.focus();
        helper.select();
        const copied = Boolean(document.execCommand && document.execCommand("copy"));
        document.body.removeChild(helper);
        return copied;
      } catch (_) {
        return false;
      }
    };

    document.querySelectorAll("[data-donation-invite-action]").forEach((button) => {
      button.addEventListener("click", async () => {
        const action = button.getAttribute("data-donation-invite-action");
        const region = button.getAttribute("data-donation-invite-region") === "global" ? "global" : "cn";
        const info = DONATION_LINKS.runninghubInvite[region];
        if (!info) return;
        if (action === "copy-open") {
          const copied = await copyDonationText(info.code);
          await openExternalLink(
            info.inviteUrl,
            `RunningHub ${info.label}邀请填写页`,
            `将使用系统默认浏览器打开 RunningHub ${info.label}邀请填写页。`
          );
          setDonationStatus(
            copied
              ? `已复制${info.label}邀请码 ${info.code}，打开网页后点击底部「填写邀请码」粘贴即可（仅限注册 ≤ 7 天）。`
              : `已打开${info.label}邀请填写页，请手动输入邀请码：${info.code}。`,
            "success"
          );
          return;
        }
        if (action === "register") {
          await openExternalLink(
            info.registerUrl,
            `RunningHub ${info.label}邀请注册页`,
            `将使用系统默认浏览器打开 RunningHub ${info.label}邀请注册页。`
          );
          setDonationStatus(`已打开 RunningHub ${info.label}专属邀请注册页（自动关联 ${info.code}）。`, "success");
        }
      });
    });

    if (btnOpenTutorialSite) {
      btnOpenTutorialSite.addEventListener("click", () => {
        void openTutorialPage();
      });
    }

    if (clearButton && logWindow) {
      clearButton.addEventListener("click", () => {
        const removedCount =
          modules.workspace && typeof modules.workspace.clearCompletedRunningTasks === "function"
            ? modules.workspace.clearCompletedRunningTasks()
            : 0;
        logWindow.value =
          removedCount > 0
            ? `[系统] 日志已清空，已移除 ${removedCount} 张已结束的任务卡片，等待新的操作记录。`
            : "[系统] 日志已清空，等待新的操作记录。";
      });
    }
  }

  function bindToolActions() {
    const runtime = modules.runtime;
    const glowStyleInput = runtime.getById("glowStyleInput");
    const glowStrengthInput = runtime.getById("glowStrengthInput");
    const glowRadiusInput = runtime.getById("glowRadiusInput");
    const glowStarLengthInput = runtime.getById("glowStarLengthInput");
    const glowStarRotationInput = runtime.getById("glowStarRotationInput");
    const glowStarVisibleInput = runtime.getById("glowStarVisibleInput");
    const glowStreakLengthInput = runtime.getById("glowStreakLengthInput");
    const glowStreakVisibleInput = runtime.getById("glowStreakVisibleInput");
    const glowThresholdInput = runtime.getById("glowThresholdInput");
    const glowBrightnessBiasInput = runtime.getById("glowBrightnessBiasInput");
    const glowColorEnabledInput = runtime.getById("glowColorEnabledInput");
    const glowColorAmountInput = runtime.getById("glowColorAmountInput");
    const glowColorPickerInput = runtime.getById("glowColorPickerInput");
    const glowChromaticEnabledInput = runtime.getById("glowChromaticEnabledInput");
    const glowChromaticInput = runtime.getById("glowChromaticInput");
    const glowStrengthValue = runtime.getById("glowStrengthValue");
    const glowStrengthParamValue = runtime.getById("glowStrengthParamValue");
    const glowRadiusParamValue = runtime.getById("glowRadiusParamValue");
    const glowStarLengthParamValue = runtime.getById("glowStarLengthParamValue");
    const glowStarRotationParamValue = runtime.getById("glowStarRotationParamValue");
    const glowStarVisibleParamValue = runtime.getById("glowStarVisibleParamValue");
    const glowStreakLengthParamValue = runtime.getById("glowStreakLengthParamValue");
    const glowStreakVisibleParamValue = runtime.getById("glowStreakVisibleParamValue");
    const glowThresholdLabel = runtime.getById("glowThresholdLabel");
    const glowThresholdParamValue = runtime.getById("glowThresholdParamValue");
    const glowExposureParamValue = runtime.getById("glowExposureParamValue");
    const glowColorParamValue = runtime.getById("glowColorParamValue");
    const glowChromaticParamValue = runtime.getById("glowChromaticParamValue");
    const glowStyleBadge = runtime.getById("glowStyleBadge");
    const glowRadiusValue = runtime.getById("glowRadiusValue");
    const glowThresholdValue = runtime.getById("glowThresholdValue");
    const glowPreviewState = runtime.getById("glowPreviewState");
    const glowHint = runtime.getById("glowHint");
    const glowQuickHint = runtime.getById("glowQuickHint");
    const glowOpenButton = runtime.getById("btnOpenGlowPanel");
    const glowApplyButton = runtime.getById("btnGlowPreviewApply");
    const glowCancelButton = runtime.getById("btnGlowPreviewCancel");
    const glowResetButton = runtime.getById("btnGlowReset");
    const glowRecaptureButton = runtime.getById("btnGlowRecapture");
    const glowCompareButton = runtime.getById("btnGlowCompare");
    const glowZoomLabel = runtime.getById("glowZoomLabel");
    const glowModalClose = runtime.getById("glowModalClose");
    const glowInlinePreview = runtime.getById("glowInlinePreview");
    const glowPreviewViewport = runtime.getById("glowPreviewViewport");
    const glowPreviewResultCanvas = runtime.getById("glowPreviewResultCanvas");
    const glowPreviewBaseImage = runtime.getById("glowPreviewBaseImage");
    const glowPreviewGlowImage = runtime.getById("glowPreviewGlowImage");
    const glowPreviewResultImage = runtime.getById("glowPreviewResultImage");
    const glowPreviewSourceMaskImage = runtime.getById("glowPreviewSourceMaskImage");
    const glowPreviewProtectMaskImage = runtime.getById("glowPreviewProtectMaskImage");
    const glowDebugPanel = document.querySelector(".glow-debug-panel");
    const glowPreviewLumaImage = runtime.getById("glowPreviewLumaImage");
    const glowPreviewContrastImage = runtime.getById("glowPreviewContrastImage");
    const glowPreviewWhiteFlatImage = runtime.getById("glowPreviewWhiteFlatImage");
    const glowPreviewSkinLikeImage = runtime.getById("glowPreviewSkinLikeImage");
    const glowPreviewDarkProtectImage = runtime.getById("glowPreviewDarkProtectImage");
    const glowPreviewMeta = runtime.getById("glowPreviewMeta");
    const glowWorkbench = document.querySelector("#glowModal .glow-workbench");
    const glowSliderStack = document.querySelector("#glowModal .glow-slider-stack");

    let glowPreviewTimer = 0;
    let glowRefinePreviewTimer = 0;
    let glowPreviewInFlight = false;
    let glowPreviewNeedsReplay = false;
    let glowPreviewOpen = false;
    let glowPreviewHasContent = false;
    let glowCompareOriginal = false;
    let glowLastPreviewSignature = "";
    let glowLastPreviewQuality = "";
    let glowPreviewQuality = "full";
    // Stage completed GPU frames until the UI verifies the job ID.
    const glowFrameCanvas = document.createElement("canvas");
    let glowCpuSourceAsset = null;
    let glowPreviewJobId = 0;
    let glowSliderDragging = false;
    let glowDragPreviewRaf = 0;
    let glowDragKickoffTimer = 0;
    let glowDragStartedAt = 0;
    let glowGpuFastPathAvailable = true;
    const GLOW_PROCESS_DIMENSION = 1000;
    const GLOW_INTERACTIVE_PROCESS_DIMENSION = GLOW_PROCESS_DIMENSION;
    const GLOW_DRAG_PROCESS_DIMENSION = GLOW_PROCESS_DIMENSION;
    const GLOW_FULL_PROCESS_DIMENSION = GLOW_PROCESS_DIMENSION;
    const glowPreviewView = {
      scale: 1,
      x: 0,
      y: 0,
      isPanning: false,
      startX: 0,
      startY: 0,
      startPanX: 0,
      startPanY: 0
    };

    const readGlowSlider = (input, fallback, min, max) => {
      if (!input) return fallback;
      const parsed = Number(input.value);
      if (!Number.isFinite(parsed)) return fallback;
      return Math.max(min, Math.min(max, Math.round(parsed)));
    };

    const readGlowStyle = () => {
      const nextStyle = String((glowStyleInput && glowStyleInput.value) || GLOW_DEFAULTS.style).trim();
      return GLOW_STYLE_LABELS[nextStyle] ? nextStyle : GLOW_DEFAULTS.style;
    };

    const getGlowStyleLabel = (style) => GLOW_STYLE_LABELS[String(style || "").trim().toLowerCase()] || GLOW_STYLE_LABELS[GLOW_DEFAULTS.style];

    const readGlowColorHex = () => {
      const value = String((glowColorPickerInput && glowColorPickerInput.value) || GLOW_DEFAULTS.colorHex).trim();
      return /^#[0-9a-fA-F]{6}$/.test(value) ? value : GLOW_DEFAULTS.colorHex;
    };

    const mapThresholdSliderToEffective = (sliderValue) => {
      const normalized = Math.max(0, Math.min(100, Number(sliderValue) || 0)) / 100;
      return Math.round(Math.pow(normalized, GLOW_THRESHOLD_CURVE_EXPONENT) * 100);
    };

    const isOpticalGlowStyle = (style) => style === "starburst" || style === "anamorphic";

    const readGlowState = () => {
      const style = readGlowStyle();
      const thresholdSlider = readGlowSlider(glowThresholdInput, GLOW_DEFAULTS.threshold, 0, 100);
      return {
        style,
        strength: readGlowSlider(glowStrengthInput, GLOW_DEFAULTS.strength, 0, 100),
        radius: isOpticalGlowStyle(style) ? GLOW_DEFAULTS.radius : readGlowSlider(glowRadiusInput, GLOW_DEFAULTS.radius, 1, 500),
        threshold: isOpticalGlowStyle(style) ? thresholdSlider : mapThresholdSliderToEffective(thresholdSlider),
        saturation: 0,
        brightnessBias: readGlowSlider(glowBrightnessBiasInput, GLOW_DEFAULTS.brightnessBias, -100, 100),
        colorEnabled: !!(glowColorEnabledInput && glowColorEnabledInput.checked),
        colorAmount: readGlowSlider(glowColorAmountInput, GLOW_DEFAULTS.colorAmount, 0, 100),
        colorHex: readGlowColorHex(),
        chromaticEnabled: !!(glowChromaticEnabledInput && glowChromaticEnabledInput.checked),
        chromatic: readGlowSlider(glowChromaticInput, GLOW_DEFAULTS.chromatic, 0, 100),
        starLength: readGlowSlider(glowStarLengthInput, GLOW_DEFAULTS.starLength, 1, 100),
        starRotation: readGlowSlider(glowStarRotationInput, GLOW_DEFAULTS.starRotation, -45, 45),
        starVisible: readGlowSlider(glowStarVisibleInput, GLOW_DEFAULTS.starVisible, 0, 100),
        streakLength: readGlowSlider(glowStreakLengthInput, GLOW_DEFAULTS.streakLength, 16, 300),
        streakVisible: readGlowSlider(glowStreakVisibleInput, GLOW_DEFAULTS.streakVisible, 0, 100)
      };
    };

    const setGlowButtonsDisabled = (disabled) => {
      [glowOpenButton, glowApplyButton, glowCancelButton, glowResetButton, glowRecaptureButton, glowModalClose].filter(Boolean).forEach((button) => {
        button.disabled = disabled;
      });
    };

    const setGlowStatus = (message, type = "info") => {
      if (glowHint) runtime.setSummaryStatus(glowHint, message, type);
    };

    const setQuickGlowStatus = (message, type = "info") => {
      if (glowQuickHint) runtime.setSummaryStatus(glowQuickHint, message, type);
    };

    const setGlowPreviewBadge = (message, type = "info") => {
      if (!glowPreviewState) return;
      glowPreviewState.textContent = message;
      glowPreviewState.dataset.status = type;
    };

    const getGlowStateSummary = (state = readGlowState()) => {
      const thresholdLabel = isOpticalGlowStyle(state.style) ? "触发阈值" : "阈值";
      const base = `${getGlowStyleLabel(state.style)} / 强度 ${state.strength}% / ${thresholdLabel} ${(state.threshold / 100).toFixed(2)}`;
      if (state.style === "starburst") {
        return `${base} / 星芒长度 ${state.starLength} / 旋转 ${state.starRotation}° / 显示 ${state.starVisible}%`;
      }
      if (state.style === "anamorphic") {
        return `${base} / 拉丝长度 ${state.streakLength} / 显示 ${state.streakVisible}%`;
      }
      return `${base} / 扩散 ${state.radius} / 曝光 ${state.brightnessBias} / 颜色 ${state.colorEnabled ? `${state.colorHex} ${state.colorAmount}%` : "关"} / 色散 ${state.chromaticEnabled ? state.chromatic : "关"}`;
    };

    const updateGlowLabels = () => {
      const state = readGlowState();
      const thresholdSlider = readGlowSlider(glowThresholdInput, GLOW_DEFAULTS.threshold, 0, 100);
      const opticalStyle = isOpticalGlowStyle(state.style);
      const thresholdLabel = opticalStyle ? "触发阈值" : "阈值";
      if (glowStrengthValue) glowStrengthValue.textContent = `${getGlowStyleLabel(state.style)} ${state.strength}%`;
      if (glowStyleBadge) glowStyleBadge.textContent = `风格 ${getGlowStyleLabel(state.style)}`;
      if (glowRadiusValue) {
        glowRadiusValue.textContent = state.style === "starburst"
          ? `星芒 ${state.starLength}`
          : (state.style === "anamorphic" ? `拉丝 ${state.streakLength}` : `扩散 ${state.radius}`);
      }
      if (glowThresholdValue) glowThresholdValue.textContent = `${thresholdLabel} ${(state.threshold / 100).toFixed(2)}`;
      if (glowThresholdLabel) glowThresholdLabel.textContent = thresholdLabel;
      if (glowStrengthParamValue) glowStrengthParamValue.textContent = String(state.strength);
      if (glowRadiusParamValue) glowRadiusParamValue.textContent = String(state.radius);
      if (glowStarLengthParamValue) glowStarLengthParamValue.textContent = String(state.starLength);
      if (glowStarRotationParamValue) glowStarRotationParamValue.textContent = `${state.starRotation}°`;
      if (glowStarVisibleParamValue) glowStarVisibleParamValue.textContent = String(state.starVisible);
      if (glowStreakLengthParamValue) glowStreakLengthParamValue.textContent = String(state.streakLength);
      if (glowStreakVisibleParamValue) glowStreakVisibleParamValue.textContent = String(state.streakVisible);
      if (glowThresholdParamValue) glowThresholdParamValue.textContent = `${(state.threshold / 100).toFixed(2)}`;
      if (glowExposureParamValue) glowExposureParamValue.textContent = String(state.brightnessBias);
      if (glowColorParamValue) glowColorParamValue.textContent = state.colorEnabled ? `${state.colorAmount}%` : pickText("关", "Off");
      if (glowChromaticParamValue) glowChromaticParamValue.textContent = state.chromaticEnabled ? String(state.chromatic) : pickText("关", "Off");
      if (glowColorAmountInput) glowColorAmountInput.disabled = !state.colorEnabled;
      if (glowColorPickerInput) glowColorPickerInput.disabled = !state.colorEnabled;
      if (glowChromaticInput) glowChromaticInput.disabled = !state.chromaticEnabled;
      if (glowSliderStack) glowSliderStack.dataset.style = state.style;
      document.querySelectorAll("[data-glow-style-pill]").forEach((pill) => {
        const active = pill.getAttribute("data-glow-style-pill") === state.style;
        pill.classList.toggle("is-selected", active);
        pill.setAttribute("aria-pressed", active ? "true" : "false");
      });
      const glowModalEl = runtime.getById("glowModal");
      if (glowModalEl) syncAllSliderFills(glowModalEl);
    };

    const updateGlowWorkbenchLayout = () => {
      if (!glowWorkbench || !glowSliderStack) return;
      const rect = glowWorkbench.getBoundingClientRect ? glowWorkbench.getBoundingClientRect() : null;
      const width = Number(rect && rect.width) || 0;
      glowWorkbench.classList.toggle("is-side-by-side", width >= 900);
    };

    const clampGlowPreviewView = () => {
      const scale = Math.max(0.35, Math.min(8, Number(glowPreviewView.scale) || 1));
      glowPreviewView.scale = scale;
      const viewportRect = glowPreviewViewport && glowPreviewViewport.getBoundingClientRect
        ? glowPreviewViewport.getBoundingClientRect()
        : { width: 0, height: 0 };
      const viewportWidth = Number(viewportRect.width) || 0;
      const viewportHeight = Number(viewportRect.height) || 0;
      const naturalWidth = Number(glowPreviewResultImage && glowPreviewResultImage.naturalWidth) || viewportWidth || 1;
      const naturalHeight = Number(glowPreviewResultImage && glowPreviewResultImage.naturalHeight) || viewportHeight || 1;
      const baseNaturalWidth = Number(glowPreviewBaseImage && glowPreviewBaseImage.naturalWidth) || 0;
      const baseNaturalHeight = Number(glowPreviewBaseImage && glowPreviewBaseImage.naturalHeight) || 0;
      const canvasWidth = Number(glowPreviewResultCanvas && glowPreviewResultCanvas.width) || 0;
      const canvasHeight = Number(glowPreviewResultCanvas && glowPreviewResultCanvas.height) || 0;
      const contentWidth = baseNaturalWidth || canvasWidth || naturalWidth;
      const contentHeight = baseNaturalHeight || canvasHeight || naturalHeight;
      const fitScale = Math.min(viewportWidth / contentWidth || 1, viewportHeight / contentHeight || 1);
      const renderedWidth = contentWidth * fitScale * scale;
      const renderedHeight = contentHeight * fitScale * scale;
      const maxX = Math.max(0, (renderedWidth - viewportWidth) / 2);
      const maxY = Math.max(0, (renderedHeight - viewportHeight) / 2);
      glowPreviewView.x = Math.max(-maxX, Math.min(maxX, Number(glowPreviewView.x) || 0));
      glowPreviewView.y = Math.max(-maxY, Math.min(maxY, Number(glowPreviewView.y) || 0));
    };

    const applyGlowCompareState = () => {
      if (glowPreviewViewport) {
        glowPreviewViewport.classList.toggle("is-comparing-original", glowCompareOriginal);
      }
      if (glowCompareButton) {
        glowCompareButton.classList.toggle("is-active", glowCompareOriginal);
        glowCompareButton.setAttribute("aria-pressed", glowCompareOriginal ? "true" : "false");
      }
    };

    const setGlowCompareOriginal = (active) => {
      const next = Boolean(active) && glowPreviewHasContent;
      if (glowCompareOriginal === next) return;
      glowCompareOriginal = next;
      applyGlowCompareState();
    };

    const applyGlowPreviewTransform = () => {
      clampGlowPreviewView();
      if (glowZoomLabel) glowZoomLabel.textContent = `${Math.round((Number(glowPreviewView.scale) || 1) * 100)}%`;
      if (glowPreviewBaseImage) {
        glowPreviewBaseImage.style.transform = `translate(${glowPreviewView.x}px, ${glowPreviewView.y}px) scale(${glowPreviewView.scale})`;
      }
      if (glowPreviewGlowImage) {
        glowPreviewGlowImage.style.transform = `translate(${glowPreviewView.x}px, ${glowPreviewView.y}px) scale(${glowPreviewView.scale})`;
      }
      if (glowPreviewResultCanvas) {
        glowPreviewResultCanvas.style.transform = `translate(${glowPreviewView.x}px, ${glowPreviewView.y}px) scale(${glowPreviewView.scale})`;
      }
      if (!glowPreviewResultImage) return;
      glowPreviewResultImage.style.transform = `translate(${glowPreviewView.x}px, ${glowPreviewView.y}px) scale(${glowPreviewView.scale})`;
    };

    const drawGlowPreviewToCanvas = (glowResult) => {
      if (!glowPreviewResultCanvas || !glowResult) return false;
      const frame = glowResult.previewRenderedOnGpu ? glowFrameCanvas : (glowResult.finalSimImageData || glowResult.previewImageData);
      if (!frame || !frame.width || !frame.height) return false;
      const { width, height } = frame;
      if (glowPreviewResultCanvas.width !== width) glowPreviewResultCanvas.width = width;
      if (glowPreviewResultCanvas.height !== height) glowPreviewResultCanvas.height = height;
      const ctx = glowPreviewResultCanvas.getContext("2d", { alpha: true, desynchronized: true });
      if (!ctx) return false;
      if (glowResult.previewRenderedOnGpu) {
        ctx.save();
        ctx.globalCompositeOperation = "copy";
        ctx.drawImage(frame, 0, 0);
        ctx.restore();
      } else {
        ctx.putImageData(frame, 0, 0);
      }
      glowPreviewResultCanvas.classList.add("is-active");
      if (glowPreviewResultImage) glowPreviewResultImage.classList.remove("is-active");
      return true;
    };

    const resetGlowPreviewTransform = () => {
      glowPreviewView.scale = 1;
      glowPreviewView.x = 0;
      glowPreviewView.y = 0;
      applyGlowPreviewTransform();
    };

    const zoomGlowPreview = (nextScale, anchorX, anchorY) => {
      if (!glowPreviewViewport) return;
      const previousScale = Math.max(0.35, Number(glowPreviewView.scale) || 1);
      const scale = Math.max(0.35, Math.min(8, Number(nextScale) || 1));
      const rect = glowPreviewViewport.getBoundingClientRect();
      const localX = Number(anchorX) - rect.left - rect.width / 2;
      const localY = Number(anchorY) - rect.top - rect.height / 2;
      if (Math.abs(scale - previousScale) >= 0.001) {
        glowPreviewView.x = (glowPreviewView.x - localX) * (scale / previousScale) + localX;
        glowPreviewView.y = (glowPreviewView.y - localY) * (scale / previousScale) + localY;
      }
      glowPreviewView.scale = scale;
      if (scale <= 1.001) {
        glowPreviewView.x = 0;
        glowPreviewView.y = 0;
      }
      applyGlowPreviewTransform();
    };

    const GLOW_PREVIEW_MAX_DIMENSION = 3000;

    const captureGlowCpuSource = async (maxDimension = GLOW_PREVIEW_MAX_DIMENSION) => {
      if (modules.license && !modules.license.requireFeature("glow")) {
        throw new Error("实时辉光需要授权");
      }
      const captured = await runtime.callHost("photoshop.captureLicensedGlowPreview", [{
        maxDimension,
        ignoreSelection: true,
        quality: 92,
        uploadTargetBytes: 18_000_000,
        uploadHardLimitBytes: 24_000_000
      }], { timeoutMs: 60000 });
      if (!captured || !String(captured.dataUrl || "").trim()) {
        throw new Error("未能捕获当前 Photoshop 图像用于 CPU 辉光。");
      }
      return captured;
    };

    const clearGlowPreviewLayer = async () => {
      try {
        await runtime.callHost("photoshop.runToolAction", [{ action: "glowPreviewCancel" }], { timeoutMs: 30000 });
      } catch (_) {}
    };

    const clearInlineGlowPreview = () => {
      if (glowInlinePreview) glowInlinePreview.hidden = true;
      [
        glowPreviewBaseImage,
        glowPreviewGlowImage,
        glowPreviewSourceMaskImage,
        glowPreviewProtectMaskImage,
        glowPreviewLumaImage,
        glowPreviewContrastImage,
        glowPreviewWhiteFlatImage,
        glowPreviewSkinLikeImage,
        glowPreviewDarkProtectImage
      ].filter(Boolean).forEach((image) => image.removeAttribute("src"));
      if (glowPreviewResultCanvas) {
        const ctx = glowPreviewResultCanvas.getContext("2d");
        if (ctx) ctx.clearRect(0, 0, glowPreviewResultCanvas.width || 0, glowPreviewResultCanvas.height || 0);
        glowPreviewResultCanvas.classList.remove("is-active");
      }
      if (glowPreviewGlowImage) glowPreviewGlowImage.removeAttribute("src");
      if (glowPreviewResultImage) {
        glowPreviewResultImage.removeAttribute("src");
        glowPreviewResultImage.classList.remove("is-active");
      }
      glowPreviewHasContent = false;
      resetGlowPreviewTransform();
      if (glowPreviewMeta) glowPreviewMeta.textContent = "Glow Lab 等待捕获图像";
    };

    const updateInlineGlowPreview = (asset, glowResult) => {
      if (!asset || !glowResult) return;
      const sourceDataUrl = String(asset.dataUrl || "").trim();
      if (glowPreviewBaseImage) {
        if (sourceDataUrl) glowPreviewBaseImage.src = sourceDataUrl;
        else glowPreviewBaseImage.removeAttribute("src");
      }
      if (glowPreviewGlowImage) glowPreviewGlowImage.removeAttribute("src");
      if (glowPreviewResultImage) {
        glowPreviewResultImage.removeAttribute("src");
        glowPreviewResultImage.classList.remove("is-active");
      }
      const drawn = drawGlowPreviewToCanvas(glowResult);
      if (!drawn && !glowResult.previewRenderedOnGpu && glowPreviewResultImage) {
        glowPreviewResultImage.src = String(glowResult.previewDataUrl || glowResult.finalSimDataUrl || "").trim() || sourceDataUrl;
        glowPreviewResultImage.classList.add("is-active");
        if (glowPreviewResultCanvas) glowPreviewResultCanvas.classList.remove("is-active");
      }
      if (!glowPreviewHasContent) {
        resetGlowPreviewTransform();
      } else {
        applyGlowPreviewTransform();
      }
      glowPreviewHasContent = true;
      applyGlowCompareState();
      if (glowPreviewSourceMaskImage) glowPreviewSourceMaskImage.src = String(glowResult.sourceMaskDataUrl || "").trim();
      if (glowPreviewProtectMaskImage) glowPreviewProtectMaskImage.src = String(glowResult.protectMaskDataUrl || "").trim();
      if (glowPreviewLumaImage) glowPreviewLumaImage.src = String(glowResult.debugDataUrls && glowResult.debugDataUrls.luma || "").trim();
      if (glowPreviewContrastImage) glowPreviewContrastImage.src = String(glowResult.debugDataUrls && glowResult.debugDataUrls.contrast || "").trim();
      if (glowPreviewWhiteFlatImage) glowPreviewWhiteFlatImage.src = String(glowResult.debugDataUrls && glowResult.debugDataUrls.whiteFlat || "").trim();
      if (glowPreviewSkinLikeImage) glowPreviewSkinLikeImage.src = String(glowResult.debugDataUrls && glowResult.debugDataUrls.skinLike || "").trim();
      if (glowPreviewDarkProtectImage) glowPreviewDarkProtectImage.src = String(glowResult.debugDataUrls && glowResult.debugDataUrls.darkProtect || "").trim();
      if (glowInlinePreview) glowInlinePreview.hidden = false;
      if (glowPreviewMeta) {
        const state = readGlowState();
        const timings = glowResult.timings || {};
        const qualityLabel = glowPreviewQuality === "interactive" ? pickText("快速", "Fast") : pickText("实时", "Live");
        glowPreviewMeta.textContent = `${glowResult.width}×${glowResult.height} · ${qualityLabel} · ${timings.totalMs || glowResult.elapsedMs || 0}ms · ${getGlowStateSummary(state)}`;
      }
    };

    const callGlowCpuPreviewAction = async (action) => {
      if (modules.license && !modules.license.requireFeature("glow")) {
        throw new Error("实时辉光需要授权");
      }
      const state = readGlowState();
      const jobId = ++glowPreviewJobId;
      if (action === "glowPreviewStart" || !glowCpuSourceAsset) {
        const captured = await captureGlowCpuSource(GLOW_PREVIEW_MAX_DIMENSION);
        if (!glowPreviewOpen || jobId !== glowPreviewJobId) return { stale: true };
        glowCpuSourceAsset = captured;
      }
      const sourceDataUrl = String(glowCpuSourceAsset.dataUrl || "").trim();
      const isInteractive = glowPreviewQuality === "interactive";
      const useFastInteractivePath = isInteractive && glowSliderDragging;
      const targetProcessDimension = useFastInteractivePath
        ? GLOW_DRAG_PROCESS_DIMENSION
        : (isInteractive ? GLOW_INTERACTIVE_PROCESS_DIMENSION : GLOW_FULL_PROCESS_DIMENSION);
      const sourceDocWidth = Number(glowCpuSourceAsset && (glowCpuSourceAsset.originalWidth || glowCpuSourceAsset.width)) || 0;
      const sourceDocHeight = Number(glowCpuSourceAsset && (glowCpuSourceAsset.originalHeight || glowCpuSourceAsset.height)) || 0;
      const sourceMaxSide = Math.max(1, sourceDocWidth, sourceDocHeight);
      const previewScale = targetProcessDimension > 0 ? Math.min(1, targetProcessDimension / sourceMaxSide) : 1;
      const targetWidth = Math.max(1, Math.round(sourceDocWidth * previewScale) || targetProcessDimension || sourceDocWidth || 1);
      const targetHeight = Math.max(1, Math.round(sourceDocHeight * previewScale) || targetProcessDimension || sourceDocHeight || 1);
      const gpuOnlyEligible = !!(
        useFastInteractivePath &&
        glowGpuFastPathAvailable &&
        modules.glowGpuCapabilities &&
        typeof modules.glowGpuCapabilities.canUseWebgl2 === "function" &&
        modules.glowGpuCapabilities.canUseWebgl2(targetWidth, targetHeight)
      );
      const previewOptions = {
        jobId,
        includeDebug: false,
        includeGlowLayer: false,
        returnImageData: true,
        previewTargetCanvas: glowFrameCanvas,
        processMaxDimension: targetProcessDimension
      };
      let glowResult;
      try {
        glowResult = await modules.glowPreviewEngine.createPreview(sourceDataUrl, state, { ...previewOptions, gpuOnly: gpuOnlyEligible });
      } catch (error) {
        if (!gpuOnlyEligible) throw error;
        glowGpuFastPathAvailable = false;
        glowResult = await modules.glowPreviewEngine.createPreview(sourceDataUrl, state, previewOptions);
      }
      if (Number(glowResult.jobId) !== Number(glowPreviewJobId)) {
        return {
          ok: false,
          stale: true,
          message: "已丢弃过期辉光预览结果。"
        };
      }
      updateInlineGlowPreview(glowCpuSourceAsset, glowResult);
      const timings = glowResult.timings || {};
      const sourceBackend = timings.sourceBackend || "cpu";
      const blurBackend = timings.blurBackend || "cpu";
      const compositeBackend = timings.compositeBackend || "cpu";
      const qualityLabel = glowPreviewQuality === "interactive" ? "快速" : "精细";
      return {
        ok: true,
        message: `Glow Lab 已更新（${qualityLabel}）：${glowResult.width}x${glowResult.height}，source ${sourceBackend} ${timings.sourceMs || 0}ms / blur ${blurBackend} ${timings.blurMs || 0}ms / composite ${compositeBackend} ${timings.compositeMs || 0}ms / total ${timings.totalMs || 0}ms。`,
        layerName: GLOW_PREVIEW_LAYER_NAME,
        elapsedMs: timings.totalMs || 0
      };
    };

    const commitGlowCpuResult = async () => {
      if (modules.license && !modules.license.requireFeature("glow")) {
        throw new Error("实时辉光需要授权");
      }
      const state = readGlowState();
      const layerName = `Glow ${state.strength}%`;
      const commitStrength = state.style === "none" ? 0 : state.strength;
      if (!glowCpuSourceAsset) {
        glowCpuSourceAsset = await captureGlowCpuSource(GLOW_PREVIEW_MAX_DIMENSION);
      }
      let glowResult;
      try {
        glowResult = await modules.glowPreviewEngine.createPreview(
          String(glowCpuSourceAsset.dataUrl || "").trim(),
          { ...state, strength: commitStrength, useGpu: true },
          { includeDebug: false, includePreview: false, processMaxDimension: GLOW_FULL_PROCESS_DIMENSION }
        );
      } catch (_) {
        glowResult = await modules.glowPreviewEngine.createPreview(
          String(glowCpuSourceAsset.dataUrl || "").trim(),
          { ...state, strength: commitStrength, useGpu: false },
          { includeDebug: false, includePreview: false, processMaxDimension: GLOW_FULL_PROCESS_DIMENSION }
        );
      }
      const documentInfo = glowCpuSourceAsset.document || {};
      const result = await runtime.callHost("photoshop.placeLicensedGlowResult", [{
        dataUrl: glowResult.glowLayerDataUrl,
        targetDocumentId: glowCpuSourceAsset.documentId,
        targetBounds: {
          left: 0,
          top: 0,
          right: Number(documentInfo.width) || Number(glowCpuSourceAsset.originalWidth) || Number(glowResult.width) || 1,
          bottom: Number(documentInfo.height) || Number(glowCpuSourceAsset.originalHeight) || Number(glowResult.height) || 1
        },
        fitMode: "stretch",
        preserveCanvasBounds: true,
        anchorTransparentCanvas: true,
        applyMask: false,
        opacity: 100,
        blendMode: "screen",
        layerName
      }], { timeoutMs: 120000 });
      glowCpuSourceAsset = null;
      const timings = glowResult && glowResult.timings ? glowResult.timings : {};
      const backendLabel = [
        timings.sourceBackend || "cpu",
        timings.blurBackend || "cpu",
        timings.compositeBackend || "cpu"
      ].join("/");
      return {
        ok: true,
        message: result && result.message ? `${result.message}（backend ${backendLabel}）` : `已按预览一致算法生成 ${layerName}（backend ${backendLabel}）。`,
        layerName: result && result.layerName ? result.layerName : layerName
      };
    };

    const getGlowStateSignature = () => {
      const state = readGlowState();
      return [
        state.style,
        state.strength,
        state.radius,
        state.starLength,
        state.starRotation,
        state.starVisible,
        state.streakLength,
        state.streakVisible,
        state.threshold,
        state.brightnessBias,
        state.colorEnabled ? state.colorHex : "color-off",
        state.colorEnabled ? state.colorAmount : 0,
        state.chromaticEnabled ? state.chromatic : 0
      ].join("|");
    };

    const getGlowPreviewSignature = () => `${getGlowStateSignature()}|${glowPreviewQuality}`;

    const getGlowPreviewDelay = () => {
      if (glowSliderDragging) return 24;
      const state = readGlowState();
      const cacheInfo = modules.glowPreviewEngine && typeof modules.glowPreviewEngine.getCacheInfo === "function"
        ? modules.glowPreviewEngine.getCacheInfo()
        : null;
      if (cacheInfo && cacheInfo.hasBlurResult) {
        return state.strength >= 76 ? 160 : 120;
      }
      if (cacheInfo && cacheInfo.hasSourceResult) {
        return state.radius >= 92 ? 210 : 170;
      }
      let delay = 220;
      if (state.radius >= 72) delay = 280;
      if (state.radius >= 92 || state.strength >= 76) delay = 340;
      if (state.brightnessBias >= 32) delay += 20;
      if (state.style === "shine") delay += 20;
      return delay;
    };

    const requestLiveGlowPreviewDuringDrag = () => {
      if (!glowPreviewOpen || !runtime.isPluginRuntime()) return;
      if (glowDragPreviewRaf) return;
      glowDragPreviewRaf = window.requestAnimationFrame(() => {
        glowDragPreviewRaf = 0;
        glowPreviewQuality = "interactive";
        glowPreviewJobId += 1;
        void runGlowPreviewUpdate("glowPreviewUpdate");
      });
    };

    const runGlowPreviewUpdate = async (action = "glowPreviewUpdate") => {
      if (!glowPreviewOpen || !runtime.isPluginRuntime()) return;
      const nextSignature = getGlowStateSignature();
      const nextPreviewSignature = getGlowPreviewSignature();
      if (action === "glowPreviewUpdate" && nextSignature === glowLastPreviewSignature && nextPreviewSignature === glowLastPreviewQuality && !glowPreviewNeedsReplay) {
        return;
      }
      if (glowPreviewInFlight) {
        glowPreviewNeedsReplay = true;
        glowPreviewJobId += 1;
        return;
      }

      glowPreviewInFlight = true;
      glowPreviewNeedsReplay = false;
      const state = readGlowState();
      setGlowPreviewBadge("正在预览", "pending");
      setGlowStatus(`正在更新辉光预览：${getGlowStateSummary(state)}`, "pending");

      try {
        const result = await callGlowCpuPreviewAction(action);
        if (result && result.stale) return;
        const message = result && result.message ? result.message : "辉光预览已更新。";
        glowLastPreviewSignature = nextSignature;
        glowLastPreviewQuality = nextPreviewSignature;
        setGlowPreviewBadge("Glow Lab", "success");
        setGlowStatus(message, "success");
      } catch (error) {
        const message = `辉光预览失败：${error.message}`;
        setGlowPreviewBadge("预览失败", "error");
        setGlowStatus(message, "error");
        logToWorkspace(message, "error");
      } finally {
        glowPreviewInFlight = false;
        if (!glowPreviewOpen) modules.glowPreviewEngine?.clearCache();
        if (glowPreviewNeedsReplay && glowPreviewOpen) {
          glowPreviewNeedsReplay = false;
          void runGlowPreviewUpdate("glowPreviewUpdate");
        }
      }
    };

    const scheduleGlowPreviewUpdate = (quality = "interactive") => {
      if (!glowPreviewOpen || !runtime.isPluginRuntime()) return;
      if (glowPreviewTimer) clearTimeout(glowPreviewTimer);
      if (glowRefinePreviewTimer) {
        clearTimeout(glowRefinePreviewTimer);
        glowRefinePreviewTimer = 0;
      }
      glowPreviewQuality = quality;
      glowPreviewJobId += 1;
      const delay = getGlowPreviewDelay();
      glowPreviewTimer = window.setTimeout(() => {
        glowPreviewTimer = 0;
        void runGlowPreviewUpdate("glowPreviewUpdate");
      }, delay);
      if (quality === "interactive") {
        glowRefinePreviewTimer = 0;
      }
    };

    const flushGlowPreviewUpdate = async () => {
      if (!glowPreviewOpen || !runtime.isPluginRuntime()) return;
      if (glowPreviewTimer) {
        clearTimeout(glowPreviewTimer);
        glowPreviewTimer = 0;
      }
      if (glowRefinePreviewTimer) {
        clearTimeout(glowRefinePreviewTimer);
        glowRefinePreviewTimer = 0;
      }
      glowPreviewQuality = "full";
      if (glowPreviewInFlight) {
        glowPreviewNeedsReplay = true;
      }
      while (glowPreviewInFlight || glowPreviewNeedsReplay) {
        if (!glowPreviewInFlight && glowPreviewNeedsReplay) {
          glowPreviewNeedsReplay = false;
          await runGlowPreviewUpdate("glowPreviewUpdate");
        } else {
          await new Promise((resolve) => window.setTimeout(resolve, 80));
        }
      }
      await runGlowPreviewUpdate("glowPreviewUpdate");
    };

    const openGlowModal = async () => {
      if (modules.license && !modules.license.requireFeature("glow")) return;
      glowPreviewOpen = true;
      glowLastPreviewSignature = "";
      glowLastPreviewQuality = "";
      glowPreviewQuality = "full";
      glowGpuFastPathAvailable = true;
      glowPreviewJobId += 1;
      if (modules.glowPreviewEngine && typeof modules.glowPreviewEngine.clearCache === "function") {
        modules.glowPreviewEngine.clearCache();
      }
      updateGlowWorkbenchLayout();
      modules.workspace.setModalOpen("glowModal", true);
      updateGlowLabels();

      if (!runtime.isPluginRuntime()) {
        setGlowPreviewBadge("浏览器预览", "warn");
        setGlowStatus("浏览器预览模式下不会真正生成 Photoshop 预览层。", "warn");
        setQuickGlowStatus("浏览器预览模式下可查看 UI，但不会执行实际辉光。", "warn");
        return;
      }

      setGlowButtonsDisabled(true);
      try {
        await runGlowPreviewUpdate("glowPreviewStart");
        setQuickGlowStatus(`实时辉光面板已打开，当前风格为 ${getGlowStyleLabel(readGlowState().style)}。`, "success");
      } finally {
        setGlowButtonsDisabled(false);
      }
    };

    const closeGlowModal = async (discardPreview = true) => {
      glowPreviewOpen = false;
      glowCompareOriginal = false;
      applyGlowCompareState();
      glowLastPreviewSignature = "";
      glowCpuSourceAsset = null;
      glowPreviewJobId += 1;
      clearInlineGlowPreview();
      modules.glowPreviewEngine?.clearCache();
      if (glowPreviewTimer) {
        clearTimeout(glowPreviewTimer);
        glowPreviewTimer = 0;
      }
      if (glowRefinePreviewTimer) {
        clearTimeout(glowRefinePreviewTimer);
        glowRefinePreviewTimer = 0;
      }

      if (discardPreview) {
        setQuickGlowStatus("已取消插件内辉光预览，未写回 Photoshop。", "info");
      }

      modules.workspace.setModalOpen("glowModal", false);
    };

    updateGlowLabels();
    updateGlowWorkbenchLayout();
    window.addEventListener("resize", updateGlowWorkbenchLayout);
    if (typeof ResizeObserver === "function" && glowSliderStack) {
      const glowLayoutObserver = new ResizeObserver(() => {
        updateGlowWorkbenchLayout();
      });
      glowLayoutObserver.observe(glowSliderStack);
      if (glowWorkbench) glowLayoutObserver.observe(glowWorkbench);
    }

    if (glowPreviewViewport) {
      glowPreviewViewport.addEventListener("wheel", (event) => {
        event.preventDefault();
        const direction = event.deltaY > 0 ? -1 : 1;
        const factor = direction > 0 ? 1.18 : 1 / 1.18;
        zoomGlowPreview(glowPreviewView.scale * factor, event.clientX, event.clientY);
      }, { passive: false });

      glowPreviewViewport.addEventListener("pointerdown", (event) => {
        if (event.button != null && event.button !== 0) return;
        if ((Number(glowPreviewView.scale) || 1) <= 1.001) return;
        event.preventDefault();
        glowPreviewView.isPanning = true;
        glowPreviewView.startX = event.clientX;
        glowPreviewView.startY = event.clientY;
        glowPreviewView.startPanX = glowPreviewView.x;
        glowPreviewView.startPanY = glowPreviewView.y;
        glowPreviewViewport.classList.add("is-panning");
      });

      const movePan = (event) => {
        if (!glowPreviewView.isPanning) return;
        event.preventDefault();
        glowPreviewView.x = glowPreviewView.startPanX + event.clientX - glowPreviewView.startX;
        glowPreviewView.y = glowPreviewView.startPanY + event.clientY - glowPreviewView.startY;
        applyGlowPreviewTransform();
      };

      const endPan = (event) => {
        if (!glowPreviewView.isPanning) return;
        event.preventDefault();
        glowPreviewView.isPanning = false;
        glowPreviewViewport.classList.remove("is-panning");
      };
      window.addEventListener("pointermove", movePan, { passive: false });
      window.addEventListener("pointerup", endPan, { passive: false });
      window.addEventListener("pointercancel", endPan, { passive: false });
      window.addEventListener("blur", () => {
        glowPreviewView.isPanning = false;
        glowPreviewViewport.classList.remove("is-panning");
      });
      glowPreviewViewport.addEventListener("dblclick", resetGlowPreviewTransform);
    }

    if (glowPreviewResultImage) {
      glowPreviewResultImage.addEventListener("load", applyGlowPreviewTransform);
    }

    document.querySelectorAll("[data-glow-zoom]").forEach((button) => {
      button.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
      });
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        const action = String(button.getAttribute("data-glow-zoom") || "");
        if (action === "reset") {
          resetGlowPreviewTransform();
          return;
        }
        if (!glowPreviewViewport) return;
        const rect = glowPreviewViewport.getBoundingClientRect();
        const factor = action === "in" ? 1.25 : 1 / 1.25;
        zoomGlowPreview(glowPreviewView.scale * factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
      });
    });

    const glowRealtimeInputs = [
      glowStrengthInput,
      glowRadiusInput,
      glowStarLengthInput,
      glowStarRotationInput,
      glowStarVisibleInput,
      glowStreakLengthInput,
      glowStreakVisibleInput,
      glowThresholdInput,
      glowBrightnessBiasInput,
      glowColorAmountInput,
      glowChromaticInput
    ]
      .filter(Boolean);

    const stopSliderDragging = () => {
      if (!glowSliderDragging) return;
      glowSliderDragging = false;
      glowDragStartedAt = 0;
      if (glowDragKickoffTimer) {
        clearTimeout(glowDragKickoffTimer);
        glowDragKickoffTimer = 0;
      }
      if (glowDragPreviewRaf) {
        window.cancelAnimationFrame(glowDragPreviewRaf);
        glowDragPreviewRaf = 0;
      }
      scheduleGlowPreviewUpdate("full");
    };

    glowRealtimeInputs.forEach((input) => {
      input.addEventListener("pointerdown", () => {
        if (glowPreviewTimer) {
          clearTimeout(glowPreviewTimer);
          glowPreviewTimer = 0;
        }
        if (glowRefinePreviewTimer) {
          clearTimeout(glowRefinePreviewTimer);
          glowRefinePreviewTimer = 0;
        }
        glowSliderDragging = true;
        glowDragStartedAt = performance.now();
      });
      input.addEventListener("pointerup", stopSliderDragging);
      input.addEventListener("pointercancel", stopSliderDragging);
    });
    window.addEventListener("pointerup", stopSliderDragging);
    window.addEventListener("blur", stopSliderDragging);

    [
      glowStyleInput,
      glowStrengthInput,
      glowRadiusInput,
      glowStarLengthInput,
      glowStarRotationInput,
      glowStarVisibleInput,
      glowStreakLengthInput,
      glowStreakVisibleInput,
      glowThresholdInput,
      glowBrightnessBiasInput,
      glowColorEnabledInput,
      glowColorAmountInput,
      glowColorPickerInput,
      glowChromaticEnabledInput,
      glowChromaticInput
    ]
      .filter(Boolean)
      .forEach((input) => {
        input.addEventListener("input", () => {
          updateGlowLabels();
          if (glowSliderDragging) {
            requestLiveGlowPreviewDuringDrag();
          } else {
            scheduleGlowPreviewUpdate("interactive");
          }
        });
        input.addEventListener("change", () => {
          updateGlowLabels();
          stopSliderDragging();
          scheduleGlowPreviewUpdate("full");
        });
      });

    const resetGlowDefaults = () => {
      if (glowStyleInput) glowStyleInput.value = GLOW_DEFAULTS.style;
      if (glowStrengthInput) glowStrengthInput.value = String(GLOW_DEFAULTS.strength);
      if (glowRadiusInput) glowRadiusInput.value = String(GLOW_DEFAULTS.radius);
      if (glowThresholdInput) glowThresholdInput.value = String(GLOW_DEFAULTS.threshold);
      if (glowBrightnessBiasInput) glowBrightnessBiasInput.value = String(GLOW_DEFAULTS.brightnessBias);
      if (glowColorEnabledInput) glowColorEnabledInput.checked = GLOW_DEFAULTS.colorEnabled;
      if (glowColorAmountInput) glowColorAmountInput.value = String(GLOW_DEFAULTS.colorAmount);
      if (glowColorPickerInput) glowColorPickerInput.value = GLOW_DEFAULTS.colorHex;
      if (glowChromaticEnabledInput) glowChromaticEnabledInput.checked = false;
      if (glowChromaticInput) glowChromaticInput.value = String(GLOW_DEFAULTS.chromatic);
      if (glowStarLengthInput) glowStarLengthInput.value = String(GLOW_DEFAULTS.starLength);
      if (glowStarRotationInput) glowStarRotationInput.value = String(GLOW_DEFAULTS.starRotation);
      if (glowStarVisibleInput) glowStarVisibleInput.value = String(GLOW_DEFAULTS.starVisible);
      if (glowStreakLengthInput) glowStreakLengthInput.value = String(GLOW_DEFAULTS.streakLength);
      if (glowStreakVisibleInput) glowStreakVisibleInput.value = String(GLOW_DEFAULTS.streakVisible);
      updateGlowLabels();
      scheduleGlowPreviewUpdate("full");
      setGlowStatus(pickText("已重置辉光参数为默认值。", "Glow parameters reset to defaults."), "info");
    };

    document.querySelectorAll("[data-glow-style-pill]").forEach((pill) => {
      pill.addEventListener("click", () => {
        const nextStyle = String(pill.getAttribute("data-glow-style-pill") || GLOW_DEFAULTS.style);
        if (glowStyleInput) glowStyleInput.value = nextStyle;
        updateGlowLabels();
        scheduleGlowPreviewUpdate("full");
      });
    });

    bindHoldCompareButton(glowCompareButton, setGlowCompareOriginal);

    if (glowResetButton) {
      glowResetButton.addEventListener("click", resetGlowDefaults);
    }

    if (glowRecaptureButton) {
      glowRecaptureButton.addEventListener("click", async () => {
        if (!runtime.isPluginRuntime()) {
          setGlowStatus("浏览器预览模式下无法重新捕获 Photoshop 图像。", "warn");
          return;
        }
        setGlowButtonsDisabled(true);
        glowLastPreviewSignature = "";
        glowLastPreviewQuality = "";
        glowCpuSourceAsset = null;
        modules.glowPreviewEngine?.clearCache();
        try {
          await runGlowPreviewUpdate("glowPreviewStart");
        } finally {
          setGlowButtonsDisabled(false);
        }
      });
    }

    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("keydown", (event) => {
        if (!glowPreviewOpen || isEditableTarget(event.target)) return;
        if (event.key === "Escape") {
          event.preventDefault();
          void closeGlowModal(true);
          return;
        }
        if (event.code === "Space" && !event.repeat) {
          event.preventDefault();
          setGlowCompareOriginal(true);
          return;
        }
        if (event.key === "0" && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          resetGlowPreviewTransform();
        }
      });
      document.addEventListener("keyup", (event) => {
        if (event.code === "Space" && glowCompareOriginal) {
          setGlowCompareOriginal(false);
        }
      });
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("blur", () => {
        if (glowCompareOriginal) setGlowCompareOriginal(false);
      });
    }

    bindStudioSliderUX(document);

    if (glowOpenButton) {
      glowOpenButton.addEventListener("click", () => {
        void openGlowModal();
      });
    }

    if (glowApplyButton) {
      glowApplyButton.addEventListener("click", async () => {
        const state = readGlowState();
        if (!runtime.isPluginRuntime()) {
          setGlowStatus("浏览器预览模式下不会把辉光应用到 Photoshop。", "warn");
          await closeGlowModal(false);
          return;
        }

        setGlowButtonsDisabled(true);
        try {
          await flushGlowPreviewUpdate();
          const result = await commitGlowCpuResult();
          const successMessage = result && result.message ? result.message : `已生成 Glow ${state.strength}%`;
          logToWorkspace(successMessage, "success");
          setGlowStatus(successMessage, "success");
          setQuickGlowStatus(getGlowStateSummary(state), "success");
          await closeGlowModal(false);
        } catch (error) {
          const message = `应用实时辉光失败：${error.message}`;
          logToWorkspace(message, "error");
          setGlowStatus(message, "error");
        } finally {
          setGlowButtonsDisabled(false);
        }
      });
    }

    if (glowCancelButton) {
      glowCancelButton.addEventListener("click", () => {
        void closeGlowModal(true);
      });
    }

    if (glowModalClose) {
      glowModalClose.addEventListener("click", () => {
        void closeGlowModal(true);
      });
    }

    if (glowDebugPanel) {
      glowDebugPanel.addEventListener("toggle", () => {
        if (glowDebugPanel.open) {
          glowLastPreviewSignature = "";
          scheduleGlowPreviewUpdate();
        }
      });
    }

    document.addEventListener("click", (event) => {
      if (event.target && event.target.closest("#glowBackdrop")) {
        void closeGlowModal(true);
      }
    });

    const freqSepRadiusInput = runtime.getById("freqSepRadiusInput");
    const freqSepRadiusValue = runtime.getById("freqSepRadiusValue");
    const freqSepColorAdjustToggle = runtime.getById("freqSepColorAdjustToggle");
    const freqSepApplyButton = runtime.getById("btnFreqSepApply");
    const freqSepPreviewCanvas = runtime.getById("freqSepPreviewCanvas");
    const freqSepPreviewEmpty = runtime.getById("freqSepPreviewEmpty");
    const freqSepPreviewState = runtime.getById("freqSepPreviewState");
    const freqSepPreviewMeta = runtime.getById("freqSepPreviewMeta");
    const freqSepPreviewRefreshButton = runtime.getById("btnFreqSepRefreshPreview");
    const freqSepVisualBoostToggle = runtime.getById("freqSepVisualBoostToggle");
    let freqSepPreviewAsset = null;
    let freqSepPreviewSource = null;
    let freqSepPreviewMode = "split";
    let freqSepPreviewJobId = 0;
    let freqSepPreviewTimer = null;

    const FREQ_SEP_PREVIEW_MAX_DIMENSION = 1100;

    const setFreqSepPreviewState = (message) => {
      if (freqSepPreviewState) freqSepPreviewState.textContent = String(message || "");
    };

    const loadFreqSepImage = (dataUrl) => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("高低频预览读取图像失败。"));
      image.src = dataUrl;
    });

    const getFreqSepPreviewSize = (width, height) => {
      const sourceWidth = Math.max(1, Number(width) || 1);
      const sourceHeight = Math.max(1, Number(height) || 1);
      const maxEdge = Math.max(sourceWidth, sourceHeight);
      if (maxEdge <= FREQ_SEP_PREVIEW_MAX_DIMENSION) return { width: sourceWidth, height: sourceHeight };
      const scale = FREQ_SEP_PREVIEW_MAX_DIMENSION / maxEdge;
      return {
        width: Math.max(1, Math.round(sourceWidth * scale)),
        height: Math.max(1, Math.round(sourceHeight * scale))
      };
    };

    const imageToFreqSepImageData = async (dataUrl) => {
      const image = await loadFreqSepImage(dataUrl);
      const size = getFreqSepPreviewSize(image.naturalWidth || image.width, image.naturalHeight || image.height);
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(image, 0, 0, size.width, size.height);
      return {
        width: size.width,
        height: size.height,
        imageData: ctx.getImageData(0, 0, size.width, size.height)
      };
    };

    const runFreqSepBoxBlurPass = (source, target, width, height, radius, horizontal) => {
      const windowSize = radius * 2 + 1;
      if (horizontal) {
        for (let y = 0; y < height; y += 1) {
          const rowOffset = y * width * 4;
          for (let channel = 0; channel < 4; channel += 1) {
            let sum = 0;
            for (let k = -radius; k <= radius; k += 1) {
              const x = Math.min(width - 1, Math.max(0, k));
              sum += source[rowOffset + x * 4 + channel];
            }
            for (let x = 0; x < width; x += 1) {
              target[rowOffset + x * 4 + channel] = sum / windowSize;
              const removeX = Math.min(width - 1, Math.max(0, x - radius));
              const addX = Math.min(width - 1, Math.max(0, x + radius + 1));
              sum += source[rowOffset + addX * 4 + channel] - source[rowOffset + removeX * 4 + channel];
            }
          }
        }
        return;
      }

      for (let x = 0; x < width; x += 1) {
        for (let channel = 0; channel < 4; channel += 1) {
          let sum = 0;
          for (let k = -radius; k <= radius; k += 1) {
            const y = Math.min(height - 1, Math.max(0, k));
            sum += source[(y * width + x) * 4 + channel];
          }
          for (let y = 0; y < height; y += 1) {
            target[(y * width + x) * 4 + channel] = sum / windowSize;
            const removeY = Math.min(height - 1, Math.max(0, y - radius));
            const addY = Math.min(height - 1, Math.max(0, y + radius + 1));
            sum += source[(addY * width + x) * 4 + channel] - source[(removeY * width + x) * 4 + channel];
          }
        }
      }
    };

    const createFreqSepLowData = (sourceData, width, height, radius) => {
      const blurRadius = Math.max(1, Math.round(Number(radius) || 1));
      let current = new Float32Array(sourceData.length);
      current.set(sourceData);
      let temp = new Float32Array(sourceData.length);
      const iterations = 3;
      for (let pass = 0; pass < iterations; pass += 1) {
        runFreqSepBoxBlurPass(current, temp, width, height, blurRadius, true);
        const next = pass === iterations - 1 ? new Uint8ClampedArray(sourceData.length) : new Float32Array(sourceData.length);
        runFreqSepBoxBlurPass(temp, next, width, height, blurRadius, false);
        current = next;
        temp = new Float32Array(sourceData.length);
      }
      return current instanceof Uint8ClampedArray ? current : new Uint8ClampedArray(current);
    };

    const renderFreqSepPreview = () => {
      if (!freqSepPreviewCanvas || !freqSepPreviewSource) return;
      const jobId = freqSepPreviewJobId;
      const radius = Math.min(50, Math.max(1, Number(freqSepRadiusInput && freqSepRadiusInput.value) || 10));
      const { width, height, imageData } = freqSepPreviewSource;
      const ctx = freqSepPreviewCanvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      if (freqSepPreviewCanvas.width !== width) freqSepPreviewCanvas.width = width;
      if (freqSepPreviewCanvas.height !== height) freqSepPreviewCanvas.height = height;
      setFreqSepPreviewState("计算预览");

      window.setTimeout(() => {
        if (jobId !== freqSepPreviewJobId) return;
        const source = imageData.data;
        const low = createFreqSepLowData(source, width, height, radius);
        const output = ctx.createImageData(width, height);
        const data = output.data;
        const splitX = Math.floor(width / 2);
        const boost = freqSepVisualBoostToggle && freqSepVisualBoostToggle.checked ? 2.35 : 1;

        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const index = (y * width + x) * 4;
            const showLow = freqSepPreviewMode === "low" || (freqSepPreviewMode === "split" && x < splitX);
            const showHigh = freqSepPreviewMode === "high" || (freqSepPreviewMode === "split" && x >= splitX);
            if (showLow && !showHigh) {
              data[index] = low[index];
              data[index + 1] = low[index + 1];
              data[index + 2] = low[index + 2];
            } else {
              data[index] = Math.min(255, Math.max(0, 128 + (source[index] - low[index]) * boost));
              data[index + 1] = Math.min(255, Math.max(0, 128 + (source[index + 1] - low[index + 1]) * boost));
              data[index + 2] = Math.min(255, Math.max(0, 128 + (source[index + 2] - low[index + 2]) * boost));
            }
            data[index + 3] = source[index + 3];
          }
        }

        if (freqSepPreviewMode === "split") {
          for (let y = 0; y < height; y += 1) {
            const index = (y * width + splitX) * 4;
            data[index] = 245;
            data[index + 1] = 245;
            data[index + 2] = 245;
            data[index + 3] = 210;
          }
        }

        ctx.putImageData(output, 0, 0);
        if (freqSepPreviewEmpty) freqSepPreviewEmpty.classList.add("is-hidden");
        setFreqSepPreviewState("实时预览");
        if (freqSepPreviewMeta) {
          const modeLabel = freqSepPreviewMode === "low" ? "低频" : (freqSepPreviewMode === "high" ? "高频" : "低频 <- 预览 -> 高频");
          freqSepPreviewMeta.textContent = `${modeLabel} · ${width}x${height} · 半径 ${radius}px`;
        }
      }, 0);
    };

    const scheduleFreqSepPreviewRender = (delay = 120) => {
      if (!freqSepPreviewSource) return;
      freqSepPreviewJobId += 1;
      if (freqSepPreviewTimer) window.clearTimeout(freqSepPreviewTimer);
      freqSepPreviewTimer = window.setTimeout(renderFreqSepPreview, delay);
    };

    const captureFreqSepPreview = async (force = false) => {
      if (!freqSepPreviewCanvas) return;
      if (!runtime.isPluginRuntime()) {
        setFreqSepPreviewState("浏览器模式");
        if (freqSepPreviewMeta) freqSepPreviewMeta.textContent = "浏览器预览模式下无法捕获 Photoshop 图像";
        return;
      }
      if (freqSepPreviewSource && !force) {
        scheduleFreqSepPreviewRender(0);
        return;
      }
      setFreqSepPreviewState("捕获图像");
      if (freqSepPreviewRefreshButton) freqSepPreviewRefreshButton.disabled = true;
      try {
        freqSepPreviewAsset = await runtime.callHost("photoshop.captureDocumentPreview", [{
          maxDimension: FREQ_SEP_PREVIEW_MAX_DIMENSION,
          ignoreSelection: true,
          quality: 92
        }], { timeoutMs: 60000 });
        const dataUrl = String(freqSepPreviewAsset && freqSepPreviewAsset.dataUrl || "").trim();
        if (!dataUrl) throw new Error("未能捕获当前 Photoshop 图像。");
        freqSepPreviewSource = await imageToFreqSepImageData(dataUrl);
        scheduleFreqSepPreviewRender(0);
      } catch (error) {
        setFreqSepPreviewState("预览失败");
        if (freqSepPreviewMeta) freqSepPreviewMeta.textContent = error.message;
        logToWorkspace(`高低频预览失败：${error.message}`, "warn");
      } finally {
        if (freqSepPreviewRefreshButton) freqSepPreviewRefreshButton.disabled = false;
      }
    };

    const openFreqSepModal = () => {
      if (modules.workspace && typeof modules.workspace.setModalOpen === "function") {
        modules.workspace.setModalOpen("freqSepModal", true);
      }
      void captureFreqSepPreview(true);
    };

    const closeFreqSepModal = () => {
      if (modules.workspace && typeof modules.workspace.setModalOpen === "function") {
        modules.workspace.setModalOpen("freqSepModal", false);
      }
    };

    if (freqSepRadiusInput && freqSepRadiusValue) {
      const syncFreqSepRadius = () => {
        freqSepRadiusValue.textContent = String(freqSepRadiusInput.value || "10");
        scheduleFreqSepPreviewRender(90);
      };
      freqSepRadiusInput.addEventListener("input", syncFreqSepRadius);
      syncFreqSepRadius();
    }

    let freqSepBlurMethod = "gaussian";
    document.querySelectorAll("[data-freq-sep-blur-method]").forEach((button) => {
      button.addEventListener("click", () => {
        const nextMethod = String(button.getAttribute("data-freq-sep-blur-method") || "gaussian");
        freqSepBlurMethod = ["gaussian", "median", "surface"].includes(nextMethod) ? nextMethod : "gaussian";
        document.querySelectorAll("[data-freq-sep-blur-method]").forEach((item) => {
          item.classList.toggle("active", item === button);
        });
      });
    });

    document.querySelectorAll("[data-freq-sep-preview-mode]").forEach((button) => {
      button.addEventListener("click", () => {
        freqSepPreviewMode = String(button.getAttribute("data-freq-sep-preview-mode") || "split");
        document.querySelectorAll("[data-freq-sep-preview-mode]").forEach((item) => {
          item.classList.toggle("active", item === button);
        });
        scheduleFreqSepPreviewRender(0);
      });
    });

    if (freqSepVisualBoostToggle) {
      freqSepVisualBoostToggle.addEventListener("change", () => scheduleFreqSepPreviewRender(0));
    }

    if (freqSepPreviewRefreshButton) {
      freqSepPreviewRefreshButton.addEventListener("click", () => {
        void captureFreqSepPreview(true);
      });
    }

    ["freqSepModalClose", "btnFreqSepCancel"].forEach((id) => {
      const button = runtime.getById(id);
      if (button) button.addEventListener("click", closeFreqSepModal);
    });

    document.addEventListener("click", (event) => {
      if (event.target && event.target.closest("#freqSepBackdrop")) {
        closeFreqSepModal();
      }
    });

    if (freqSepApplyButton) {
      freqSepApplyButton.addEventListener("click", async () => {
        if (!runtime.isPluginRuntime()) {
          logToWorkspace("浏览器预览模式下不会执行高低频分离。", "info");
          return;
        }

        const blurRadius = Math.min(50, Math.max(1, Number(freqSepRadiusInput && freqSepRadiusInput.value) || 10));
        const blurMethodLabel = freqSepBlurMethod === "median"
          ? "中间值"
          : freqSepBlurMethod === "surface"
            ? "表面模糊"
            : "高斯模糊";
        const payload = {
          action: "frequencySeparation",
          blurRadius,
          blurMethod: freqSepBlurMethod,
          createColorAdjust: !freqSepColorAdjustToggle || freqSepColorAdjustToggle.checked
        };

        freqSepApplyButton.disabled = true;
        logToWorkspace(`正在创建高低频分离（${blurMethodLabel} · 半径 ${blurRadius}px）...`, "info");
        try {
          const result = await runtime.callHost("photoshop.runToolAction", [payload], { timeoutMs: 60000 });
          logToWorkspace(result && result.message ? result.message : "已创建高低频分离图层组。", "success");
          closeFreqSepModal();
        } catch (error) {
          logToWorkspace(`高低频执行失败：${error.message}`, "error");
        } finally {
          freqSepApplyButton.disabled = false;
        }
      });
    }

    const detailTransferRadiusInput = runtime.getById("detailTransferRadiusInput");
    const detailTransferRadiusValue = runtime.getById("detailTransferRadiusValue");
    const detailTransferStrengthInput = runtime.getById("detailTransferStrengthInput");
    const detailTransferStrengthValue = runtime.getById("detailTransferStrengthValue");
    const detailTransferApplyButton = runtime.getById("btnDetailTransferApply");
    let detailTransferOutputMode = "merged";

    const syncDetailTransferPresetChips = (radius) => {
      document.querySelectorAll("[data-detail-transfer-radius]").forEach((btn) => {
        const presetRadius = Number(btn.getAttribute("data-detail-transfer-radius"));
        btn.classList.toggle("active", presetRadius === radius);
      });
    };

    const syncDetailTransferControls = () => {
      const radius = Math.min(30, Math.max(1, Number(detailTransferRadiusInput && detailTransferRadiusInput.value) || 5));
      const strength = Math.min(100, Math.max(10, Number(detailTransferStrengthInput && detailTransferStrengthInput.value) || 100));
      if (detailTransferRadiusValue) detailTransferRadiusValue.textContent = String(radius);
      if (detailTransferStrengthValue) detailTransferStrengthValue.textContent = String(strength);
      syncDetailTransferPresetChips(radius);
      document.querySelectorAll("[data-detail-transfer-output]").forEach((btn) => {
        btn.classList.toggle("active", btn.getAttribute("data-detail-transfer-output") === detailTransferOutputMode);
      });
    };

    const openDetailTransferModal = () => {
      syncDetailTransferControls();
      modules.workspace.setModalOpen("detailTransferModal", true);
    };

    const closeDetailTransferModal = () => {
      modules.workspace.setModalOpen("detailTransferModal", false);
    };

    if (detailTransferRadiusInput) {
      detailTransferRadiusInput.addEventListener("input", syncDetailTransferControls);
    }
    if (detailTransferStrengthInput) {
      detailTransferStrengthInput.addEventListener("input", syncDetailTransferControls);
    }
    document.querySelectorAll("[data-detail-transfer-radius]").forEach((button) => {
      button.addEventListener("click", () => {
        const nextRadius = Math.min(30, Math.max(1, Number(button.getAttribute("data-detail-transfer-radius")) || 5));
        if (detailTransferRadiusInput) detailTransferRadiusInput.value = String(nextRadius);
        syncDetailTransferControls();
      });
    });
    document.querySelectorAll("[data-detail-transfer-output]").forEach((button) => {
      button.addEventListener("click", () => {
        detailTransferOutputMode = button.getAttribute("data-detail-transfer-output") === "grouped" ? "grouped" : "merged";
        syncDetailTransferControls();
      });
    });
    ["detailTransferModalClose", "btnDetailTransferCancel"].forEach((id) => {
      const button = runtime.getById(id);
      if (button) button.addEventListener("click", closeDetailTransferModal);
    });
    document.addEventListener("click", (event) => {
      if (event.target && event.target.closest("#detailTransferBackdrop")) {
        closeDetailTransferModal();
      }
    });
    if (detailTransferApplyButton) {
      detailTransferApplyButton.addEventListener("click", async () => {
        if (!runtime.isPluginRuntime()) {
          logToWorkspace("浏览器预览模式下不会执行细节迁移。", "info");
          return;
        }
        const blurRadius = Math.min(30, Math.max(1, Number(detailTransferRadiusInput && detailTransferRadiusInput.value) || 5));
        const detailStrength = Math.min(100, Math.max(10, Number(detailTransferStrengthInput && detailTransferStrengthInput.value) || 100));
        const payload = {
          action: "detailTransfer",
          blurRadius,
          detailStrength,
          outputMode: detailTransferOutputMode
        };
        detailTransferApplyButton.disabled = true;
        logToWorkspace(`正在执行细节迁移（半径 ${blurRadius}px · 强度 ${detailStrength}%）...`, "info");
        try {
          const result = await runtime.callHost("photoshop.runToolAction", [payload], { timeoutMs: 60000 });
          logToWorkspace(result && result.message ? result.message : "已完成细节迁移。", "success");
          closeDetailTransferModal();
        } catch (error) {
          logToWorkspace(`细节迁移失败：${error.message}`, "error");
        } finally {
          detailTransferApplyButton.disabled = false;
        }
      });
    }

    const toolConfigs = [
      { id: "btnObserver", isObserver: true, payload: { action: "observerLayer" }, pending: "正在切换/创建瑕疵/明暗观察层...", success: (result) => (result && result.message ? result.message : "已创建瑕疵/明暗观察层") },
      { id: "btnSaturationObserver", isObserver: true, payload: { action: "saturationObserverLayer" }, pending: "正在切换/创建饱和度观察层...", success: (result) => {
        if (result && !result.toggled) {
          if (result.selectiveVerified) {
            logToWorkspace(`可选颜色参数已自动写入并校验通过（绝对模式 · ${result.selectiveMatchedCount || 9}/9 色域），画面越亮代表饱和度越高，可拖动上方曲线增强对比。`, "info");
          } else if (result.selectiveApplied === false) {
            logToWorkspace(
              "可选颜色参数未能自动写入，请在“可选颜色”属性中切换为“绝对”并设置：白/中性/黑的“黑色”为 +100%；红/黄/绿/青/蓝/洋红的“黑色”为 -100%。",
              "warn"
            );
          }
        }
        return (result && result.message ? result.message : "已创建饱和度观察层");
      } },
      { id: "btnColorCastObserver", isObserver: true, payload: { action: "colorCastObserverLayer" }, pending: "正在切换/创建偏色观察层...", success: (result) => (result && result.message ? result.message : "已创建偏色观察层") },
      { id: "btnClippingObserver", isObserver: true, payload: { action: "clippingObserverLayer" }, pending: "正在切换/创建溢出观察层...", success: (result) => (result && result.message ? result.message : "已创建溢出观察层") },
      { id: "btnNeutralGray", payload: { action: "neutralGrayLayer" }, pending: "正在创建中性灰图层...", success: (result) => (result && result.message ? result.message : "已创建中性灰图层") },
      { id: "btnDodgeBurnCurves", payload: { action: "dodgeBurnCurves" }, pending: "正在创建双曲线 D&B...", success: (result) => (result && result.message ? result.message : "已创建双曲线 D&B") },
      { id: "btnFreqSep", openModal: openFreqSepModal },
      { id: "btnDetailTransfer", openModal: openDetailTransferModal },
      { id: "btnLocalSharpen", payload: { action: "localHighPassSharpen", radius: 2 }, pending: "正在创建局部锐化层...", success: (result) => (result && result.message ? result.message : "已创建局部锐化层") },
      { id: "btnGaussianBlur", payload: { action: "gaussianBlur", radius: 4 }, pending: "正在打开高斯模糊...", success: (result) => (result && result.message ? result.message : "已打开高斯模糊") },
      { id: "btnSharpen", payload: { action: "sharpen" }, pending: "正在打开锐化...", success: (result) => (result && result.message ? result.message : "已打开锐化") },
      { id: "btnHighPass", payload: { action: "highPass", radius: 2 }, pending: "正在打开高反差保留...", success: (result) => (result && result.message ? result.message : "已打开高反差保留") },
      { id: "btnStamp", payload: { action: "stampVisible", layerName: "盖印图层" }, pending: "正在生成盖印图层...", success: (result) => (result && result.message ? result.message : "已生成盖印图层") },
      { id: "btnContentAwareFill", payload: { action: "contentAwareFill" }, pending: "正在触发内容识别填充...", success: (result) => (result && result.message ? result.message : "已触发内容识别填充") },
      { id: "btnSelectAndMask", payload: { action: "selectAndMask" }, pending: "正在触发选择并遮住...", success: (result) => (result && result.message ? result.message : "已触发选择并遮住") }
    ];

    toolConfigs.forEach((config) => {
      const button = runtime.getById(config.id);
      if (!button) return;
      button.addEventListener("click", async () => {
        if (typeof config.openModal === "function") {
          config.openModal();
          return;
        }
        if (!runtime.isPluginRuntime()) {
          logToWorkspace(`浏览器预览模式下不会执行工具动作：${config.id}`, "info");
          return;
        }
        button.disabled = true;
        logToWorkspace(config.pending, "info");
        try {
          const result = await runtime.callHost("photoshop.runToolAction", [config.payload], { timeoutMs: 45000 });
          if (config.isObserver && result && typeof result.visible === "boolean") {
            button.classList.toggle("is-observer-active", result.visible);
          }
          logToWorkspace(config.success(result), "success");
        } catch (error) {
          logToWorkspace(`工具执行失败：${error.message}`, "error");
        } finally {
          button.disabled = false;
        }
      });
    });
  }

  function refreshDynamicLabels() {
    syncNavIndicator();
    if (modules.sound && typeof modules.sound.refreshUi === "function") {
      modules.sound.refreshUi();
    }
    const logWindow = modules.runtime.getById("logWindow");
    if (logWindow && logWindow.value) {
      const lines = logWindow.value.split(/\r?\n/).filter(Boolean);
      if (lines.length === 1 && /已启动|ready\. Select an app/i.test(lines[0])) {
        const versionEl = document.querySelector(".version-text");
        const ver = (versionEl ? versionEl.textContent : "3.1.0").replace(/^v/i, "");
        const boot = modules.i18n
          ? modules.i18n.t("workspace.log.bootMessage", { version: ver })
          : lines[0];
        logWindow.value = boot;
        updateLogLatestPreview(boot.replace(/^\[[^\]]+\]\s*/, ""), "info");
      }
    }
  }

  modules.ui = {
    logToWorkspace,
    setActiveView,
    syncNavIndicator,
    refreshDynamicLabels,
    syncSliderFill,
    syncAllSliderFills,
    bindStudioSliderUX,
    bindHoldCompareButton,
    isEditableTarget,
    bindTabs,
    bindTactileFeedback,
    bindSettingsCollapsibles,
    bindPlaceholderActions,
    bindToolActions
  };
})(window);
