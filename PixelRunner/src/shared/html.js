/** @param {unknown} value */
export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** @type {WeakMap<object, string>} */
const fragments = new WeakMap();

/**
 * Only wrap static markup or HTML already rendered by a controlled template.
 * @param {string} markup
 */
export function trustedHtml(markup) {
  const token = {};
  fragments.set(token, markup);
  return token;
}

/**
 * Escape text and quoted attribute values. URL schemes need separate validation.
 * @param {TemplateStringsArray} strings
 * @param {...unknown} values
 */
export function html(strings, ...values) {
  let output = strings[0];
  for (const [index, value] of values.entries()) {
    const fragment = value !== null && typeof value === "object" ? fragments.get(value) : undefined;
    output += (fragment ?? escapeHtml(value)) + strings[index + 1];
  }
  return output;
}

/**
 * @param {unknown} value
 * @param {unknown} label
 * @param {boolean} selected
 */
export function renderOption(value, label, selected) {
  return html`<option value="${value}" ${selected ? "selected" : ""}>${label}</option>`;
}
