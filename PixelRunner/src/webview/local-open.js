// One pending user intent across tools and effects. Cancelling the intent leaves
// the local script in flight, so a quick reopen still shares the same download.
let current;
export function beginLocalOpen(modules, label, button) {
  current?.cancel();
  const notice = modules.runtime.getById("localLoadStatus");
  function onKey(event) { if (event.key === "Escape") cancel(); }
  function onVisibility() { if (document.hidden) cancel(); }
  const options = { capture: true };
  let timer;
  function cancel() {
    if (current !== intent) return false;
    current = null;
    clearTimeout(timer);
    if (notice) {
      window.removeEventListener("click", cancel, options);
      document.removeEventListener("keydown", onKey, options);
      document.removeEventListener("visibilitychange", onVisibility, options);
      window.removeEventListener("pagehide", cancel, options);
      notice.hidden = true;
    }
    button?.removeAttribute("aria-busy");
    return true;
  }
  function fail(message) {
    if (current !== intent) return;
    button?.removeAttribute("aria-busy");
    if (notice) notice.textContent = message;
    modules.ui.logToWorkspace(message, "error");
    timer = setTimeout(cancel, 5000);
  }
  const intent = { cancel, fail };
  current = intent;
  if (notice) {
    notice.textContent = label;
    notice.hidden = false;
    button?.setAttribute("aria-busy", "true");
    window.addEventListener("click", cancel, options);
    document.addEventListener("keydown", onKey, options);
    document.addEventListener("visibilitychange", onVisibility, options);
    window.addEventListener("pagehide", cancel, options);
  }
  return intent;
}
