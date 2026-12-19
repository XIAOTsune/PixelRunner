export function renderDiagnostics() {
  try { return localStorage.getItem("pixelrunner.renderDiagnostics") === "1"; } catch { return false; }
}

// Timings are opt-in, additive wall milliseconds. Never record image content.
export function renderClock() {
  return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
}

export function renderTrace(enabled, initial = {}) {
  if (!enabled) return null;
  /** @type {Record<string, number>} */
  const values = { ...initial };
  const start = renderClock();
  let last = start;
  return {
    values,
    add(key, ms) { values[key] = (values[key] || 0) + ms; },
    mark(stage) {
      const now = renderClock();
      values[stage] = (values[stage] || 0) + now - last;
      last = now;
    },
    total() { return renderClock() - start; }
  };
}
