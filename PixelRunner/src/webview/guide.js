import { guideLessons } from "./guide-lessons.js";

// Maps old step indexes (including the completion sentinel) to expanded lessons.
const LEGACY_STEPS = {
  observe: [0, 2, 3], "first-image": [0, 2, 3, 4, 5, 8, 10, 11, 13],
  split: [0, 0, 5], capture: [0, 1, 3, 4], optimize: [0, 1, 3, 4],
  gallery: [0, 2, 3, 4], license: [0, 1, 3]
};

function readProgress(lessons, modules) {
  const key = modules.state.STORAGE_KEYS.GUIDE_PROGRESS;
  const latest = modules.panelPreferences.get(key);
  const saved = latest ?? modules.runtime.readJsonText(modules.runtime.readBrowserStorage("pixelrunner.guide.v1"), null);
  const progress = {};
  for (const { id, steps } of lessons) {
    let index = saved?.[id];
    if (!latest && LEGACY_STEPS[id]) index = LEGACY_STEPS[id][index];
    if (Number.isInteger(index) && index >= 0 && index <= steps.length) progress[id] = index;
  }
  if (!latest && saved) modules.panelPreferences.save(key, progress);
  return progress;
}

export function bindGuide(modules) {
  const byId = modules.runtime.getById;
  const t = (key, params) => modules.i18n.t(`common.guide.${key}`, params);
  const catalog = byId("guideCatalog");
  const search = byId("guideSearch");
  const group = byId("guideGroup");
  const list = byId("guideList");
  const dock = byId("guideDock");
  const instruction = byId("guideInstruction");
  const body = byId("guideBody");
  const fold = byId("guideFold");
  const help = byId("guideHelp");
  const previous = byId("guidePrevious");
  const next = byId("guideNext");
  if (![catalog, search, group, list, dock, instruction, body, fold, help, previous, next,
    ...["btnOpenGuide", "guideClose", "guideIndex", "guideLocate", "guideExit"].map(id => byId(id))].every(Boolean)) return;
  let lessons = guideLessons(modules.i18n.pickLocaleText);
  const progress = readProgress(lessons, modules);
  let current = null;
  let index = 0;
  let highlight = null;
  let popup = null;
  let showingHelp = false;

  function saveProgress() {
    // The step after the last one marks completion. Reviewing keeps that mark.
    if (progress[current.id] === current.steps.length) return;
    progress[current.id] = index;
    modules.panelPreferences.save(modules.state.STORAGE_KEYS.GUIDE_PROGRESS, progress);
  }

  function fillGroups() {
    const selected = group.selectedIndex;
    group.replaceChildren(new Option(t("all"), ""));
    for (const name of new Set(lessons.map(item => item.group))) group.add(new Option(name, name));
    if (selected > 0) group.selectedIndex = selected;
  }

  function renderList() {
    const terms = search.value.trim().toLowerCase().split(/\s+/);
    const results = lessons.filter(item => {
      if (group.value && item.group !== group.value) return false;
      const text = [item.group, item.title, item.keywords, ...item.steps.flatMap(step => [step.text, step.check, step.help])].join(" ").toLowerCase();
      return terms.every(term => text.includes(term));
    });
    const done = lessons.filter(item => progress[item.id] === item.steps.length).length;
    byId("guideSummary").textContent = t("summary", { count: results.length, done, total: lessons.length });
    list.replaceChildren();
    list.scrollTop = 0;
    if (!results.length) {
      const empty = document.createElement("p");
      empty.textContent = t("empty");
      const reset = document.createElement("button");
      reset.className = "mini-btn";
      reset.textContent = t("reset");
      reset.addEventListener("click", () => {
        search.value = "";
        group.value = "";
        renderList();
        search.focus();
      });
      list.append(empty, reset);
      return;
    }
    let heading;
    for (const item of results) {
      if (item.group !== heading) {
        heading = item.group;
        const title = document.createElement("h4");
        title.textContent = heading;
        list.append(title);
      }
      const button = document.createElement("button");
      button.className = "guide-topic";
      button.dataset.lesson = item.id;
      const name = document.createElement("span");
      name.textContent = item.title;
      const badge = document.createElement("small");
      const saved = progress[item.id];
      if (saved === item.steps.length) badge.textContent = t("review");
      else if (saved !== undefined) badge.textContent = t("resume", { step: saved + 1 });
      else badge.textContent = t("steps", { count: item.steps.length });
      button.append(name, badge);
      button.addEventListener("click", () => startLesson(item));
      list.append(button);
    }
  }

  function openCatalog(lessonId, completed = false) {
    if (!lessonId) {
      search.value = "";
      group.value = "";
    }
    renderList();
    if (completed) {
      const title = lessons.find(item => item.id === lessonId).title;
      byId("guideSummary").textContent += `\n${t("ready", { title })}`;
    }
    catalog.showModal();
    const row = lessonId && list.querySelector(`[data-lesson="${lessonId}"]`);
    (row || search).focus();
  }

  function clearHighlight() {
    highlight?.classList.remove("guide-target");
    highlight = null;
  }

  function updatePopupSpace() {
    if (popup) popup.style.setProperty("--guide-top", `${dock.getBoundingClientRect().bottom + 4}px`);
  }

  function setPopup(element) {
    if (popup !== element) {
      popup?.classList.remove("guide-window");
      popup?.style.removeProperty("--guide-top");
      popup = element;
      popup?.classList.add("guide-window");
    }
    updatePopupSpace();
  }

  function renderFeedback(note) {
    const step = current.steps[index];
    instruction.textContent = step.text;
    dock.classList.toggle("show-help", showingHelp || Boolean(note));
    help.textContent = t(showingHelp ? "back" : "help");
    help.setAttribute("aria-pressed", String(showingHelp));
    byId("guideCheckLabel").textContent = t(showingHelp || note ? "tip" : "check");
    byId("guideCheck").textContent = showingHelp ? step.help : note || step.check;
    const scroll = instruction.parentElement;
    scroll.scrollTop = showingHelp ? scroll.scrollHeight : 0;
  }

  function locate() {
    if (!current) return;
    clearHighlight();
    const step = current.steps[index];
    const active = windows.find(element => element.classList.contains("is-open")) || null;
    // Photoshop-only steps should not point at an unrelated plugin action.
    byId("guideLocate").hidden = !step.target;
    if (!step.target && !active) {
      renderFeedback();
      setPopup(null);
      return;
    }
    const inside = step.inside && byId(step.inside);
    let note = "";
    if (active) {
      if (inside && active.contains(inside)) {
        const tabs = active.querySelector("#appPickerModeTabs");
        highlight = inside.offsetHeight ? inside : tabs?.offsetHeight ? tabs : active.querySelector(".card-head");
      } else {
        note = t("closeWindow");
        highlight = active.querySelector(".card-head");
      }
    } else {
      const target = byId(step.target);
      const view = target.closest(".panel-view");
      const tab = Object.keys(modules.main.VIEW_MAP).find(key => modules.main.VIEW_MAP[key] === view?.id);
      if (tab && !view.classList.contains("active")) modules.ui.setActiveView(tab);
      if ((view?.id === "viewTools" || view?.id === "viewSettings") && target.closest("[hidden]")) {
        view.dispatchEvent(new CustomEvent("guide-reveal", { detail: { targetId: target.id } }));
      }
      const details = target.closest("details.settings-collapsible");
      if (details) details.open = true;
      // Forms are rebuilt when the user changes apps or quick settings.
      const selector = step.action === "prompt" ? "textarea[data-form-key]" : `button[data-action="${step.action}"]`;
      const action = step.action && Array.from(target.querySelectorAll(selector))
        .find(button => button.offsetHeight && button.offsetWidth);
      highlight = action || target.closest(".checkbox-line") || target;
      const missing = (step.action && !action) || (target.id === "btnCreateQuickEntry" && target.disabled);
      if (missing || !highlight.offsetHeight || !highlight.offsetWidth) {
        if (view.id === "viewWorkspace") {
          highlight = byId("btnOpenAppPicker");
          note = t("chooseApp");
        } else {
          highlight = details?.querySelector("summary") || view;
        }
      } else if (inside && index > 0 && step.target === current.steps[index - 1].target &&
          (step.target === "btnOpenImageSplitter" || step.action === "open-ai-optimize")) {
        note = t("reopen");
      }
    }
    renderFeedback(note);
    setPopup(active);
    if (!highlight) return;
    highlight.classList.add("guide-target");
    if (popup) {
      highlight.scrollIntoView({ block: "center", inline: "nearest" });
    } else {
      const panel = byId("appMain");
      const bounds = highlight.getBoundingClientRect();
      const offset = Math.max(6, (panel.clientHeight - bounds.height) / 2);
      panel.scrollTop += bounds.top - panel.getBoundingClientRect().top - offset;
    }
  }

  // Observe actual user actions. Never open, submit or dismiss a tool for them.
  const windows = ["imageSplitModal", "appPickerModal", "resultGalleryModal", "aiOptimizeModal"].map(id => byId(id));
  const popupChanges = new MutationObserver(locate);
  const formChanges = new MutationObserver(() => {
    if (!popup && current?.steps[index].action && (!highlight?.isConnected || highlight.id === "btnOpenAppPicker")) locate();
  });
  const sizeChanges = new ResizeObserver(updatePopupSpace);

  function renderStep() {
    byId("guideLesson").textContent = current.title;
    byId("guideLesson").title = current.title;
    byId("guidePosition").textContent = `${index + 1} / ${current.steps.length}`;
    byId("guideProgress").style.width = `${100 * (index + 1) / current.steps.length}%`;
    fold.textContent = t(body.hidden ? "unfold" : "fold");
    fold.setAttribute("aria-expanded", String(!body.hidden));
    previous.disabled = index === 0;
    next.textContent = t(index === current.steps.length - 1 ? "finish" : "next");
    locate();
  }

  function startLesson(item) {
    catalog.close();
    modules.workspace.setModalOpen("donationModal", false);
    if (current !== item) {
      current = item;
      index = progress[item.id] < item.steps.length ? progress[item.id] : 0;
    }
    dock.hidden = body.hidden = showingHelp = false;
    for (const element of windows) {
      popupChanges.observe(element, { attributeFilter: ["class"] });
    }
    for (const id of ["appPickerListView", "appPickerModeTabs"]) {
      popupChanges.observe(byId(id), { attributeFilter: ["hidden"] });
    }
    for (const id of ["workspaceInputArea", "workspaceQuickBar"]) {
      formChanges.observe(byId(id), { childList: true, subtree: true });
    }
    sizeChanges.observe(dock);
    saveProgress();
    renderStep();
    instruction.parentElement.focus({ preventScroll: true });
  }

  function exitLesson() {
    clearHighlight();
    popupChanges.disconnect();
    formChanges.disconnect();
    sizeChanges.disconnect();
    const focusTarget = popup?.querySelector(".card-head button") || document.querySelector(".view-nav .active");
    setPopup(null);
    dock.hidden = true;
    current = null;
    focusTarget?.focus({ preventScroll: true });
  }

  function move(delta) {
    showingHelp = false;
    index += delta;
    saveProgress();
    if (index === current.steps.length) {
      const finished = current.id;
      exitLesson();
      openCatalog(finished, true);
      return;
    }
    renderStep();
    if (previous.disabled) next.focus({ preventScroll: true });
  }

  fillGroups();
  byId("btnOpenGuide").addEventListener("click", () => openCatalog());
  byId("guideClose").addEventListener("click", () => catalog.close());
  search.addEventListener("input", renderList);
  group.addEventListener("change", renderList);
  byId("guideIndex").addEventListener("click", () => openCatalog(current.id));
  byId("guideLocate").addEventListener("click", () => {
    showingHelp = false;
    locate();
  });
  fold.addEventListener("click", () => {
    body.hidden = !body.hidden;
    renderStep();
  });
  help.addEventListener("click", () => {
    showingHelp = !showingHelp;
    locate();
  });
  byId("guideExit").addEventListener("click", exitLesson);
  previous.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  window.addEventListener("pixelrunner:locale-change", () => {
    lessons = guideLessons(modules.i18n.pickLocaleText);
    fillGroups();
    if (current) {
      current = lessons.find(item => item.id === current.id);
      renderStep();
    }
    if (catalog.open) renderList();
  });
}
