import { pickLocaleText as text } from "../shared/i18n.js";

export function bindPanelNavigation(modules) {
  const prefs = (modules.state.state.panelPreferences ||= { stars: [], compact: false, recent: [] });
  if (!Array.isArray(prefs.stars)) prefs.stars = [];
  if (!Array.isArray(prefs.recent)) prefs.recent = [];
  const save = (backup) => modules.panelPreferences?.save(modules.state.STORAGE_KEYS.PANEL_PREFERENCES, prefs, { backup });
  const compact = document.getElementById("compactLayout");
  if (compact) compact.checked = prefs.compact === true;
  document.body.classList.toggle("compact-layout", compact?.checked === true);
  compact?.addEventListener("change", () => {
    document.body.classList.toggle("compact-layout", compact?.checked === true);
    prefs.compact = compact.checked;
    save(true);
  });
  document.querySelectorAll(".settings-jumps button").forEach(button => {
    button.addEventListener("click", () => {
      const target = document.getElementById(button.dataset.jump);
      if (!target) return;
      if (target.matches("details")) target.open = true;
      (target.querySelector("summary") || target).focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    });
  });

  const tools = document.getElementById("viewTools");
  const search = document.getElementById("toolSearch");
  const favorites = document.getElementById("toolFavorites");
  const recent = document.getElementById("toolRecent");
  const empty = document.getElementById("toolNoResults");
  if (!tools || !search || !favorites || !recent || !empty) return;
  let filter = "";
  const items = [];
  for (const row of tools.querySelectorAll(".tool-studio-grid > section, .image-splitter-tool-card, .tool-item")) {
    const action = row.querySelector("button[id]");
    const name = row.querySelector("h3, h4");
    if (!action || !name) continue;
    const id = action.id;
    const star = document.createElement("button");
    star.type = "button";
    star.className = "tool-star";
    star.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.9 5.9 6.5 1-4.7 4.6 1.1 6.5L12 18l-5.8 3 1.1-6.5-4.7-4.6 6.5-1Z"/></svg>';
    name.before(star);
    items.push({ row, name, id, star });
    star.addEventListener("click", () => {
      prefs.stars = prefs.stars.includes(id) ? prefs.stars.filter(item => item !== id) : [...prefs.stars, id];
      save(true);
      refresh();
    });
    action.addEventListener("click", () => {
      prefs.recent = [id, ...prefs.recent.filter(item => item !== id)].slice(0, 6);
      save(false);
      if (filter === "recent") refresh();
    });
  }
  function refresh() {
    const query = search.value.trim().toLowerCase();
    favorites.setAttribute("aria-pressed", String(filter === "stars"));
    recent.setAttribute("aria-pressed", String(filter === "recent"));
    for (const { row, name, id, star } of items) {
      const starred = prefs.stars.includes(id);
      star.title = (starred ? text("取消收藏", "Unstar") : text("收藏", "Star")) + " · " + name.textContent;
      star.setAttribute("aria-label", star.title);
      star.setAttribute("aria-pressed", String(starred));
      row.hidden = Boolean((filter && !prefs[filter].includes(id)) || !row.textContent.toLowerCase().includes(query));
    }
    for (const group of tools.querySelectorAll(".tool-group-grid > section")) {
      group.hidden = !group.querySelector(".tool-item:not([hidden])");
    }
    empty.hidden = items.some(({ row }) => !row.hidden);
    empty.textContent = query ? text("没有匹配的工具，试试其他关键词。", "No matches. Try a different search.")
      : filter === "stars" ? text("点击工具名称旁的星标即可收藏。", "Use the star beside a tool to save it here.")
        : text("最近打开的 6 个工具会显示在这里。", "Your last six tools will appear here.");
  }
  for (const [button, mode] of [[favorites, "stars"], [recent, "recent"]]) {
    button.addEventListener("click", () => { filter = filter === mode ? "" : mode; refresh(); });
  }
  search.addEventListener("input", refresh);
  tools.addEventListener("guide-reveal", () => { search.value = filter = ""; refresh(); });
  window.addEventListener("pixelrunner:locale-change", refresh);
  refresh();
}
