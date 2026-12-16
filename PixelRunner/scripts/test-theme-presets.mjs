import { readAppStyles } from "./styles.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const expectedStyles = ["business", "flat", "pixel", "cyberpunk", "glass", "cream"];
const expectedPresets = ["classic", "aurora", "graphite", "rose", "studio", "minimal", "mist", "focus"];

globalThis.window = {};
await import("../src/webview/state.js");

const { THEME_STYLE_NAMES, THEME_PRESET_NAMES, normalizeTheme } = window.PixelRunnerModules.state;
assert.deepEqual([...THEME_STYLE_NAMES], expectedStyles, "theme normalization exposes every supported UI style");
assert.deepEqual([...THEME_PRESET_NAMES], expectedPresets, "theme normalization exposes every supported preset");
assert.equal(normalizeTheme({}).preset, "focus", "new installations default to the focus preset");
assert.equal(normalizeTheme({}).style, "business", "new installations default to the business UI style");

for (const style of expectedStyles) {
  assert.equal(normalizeTheme({ style }).style, style, `${style} survives theme style normalization`);
}
for (const preset of expectedPresets) {
  assert.equal(normalizeTheme({ preset }).preset, preset, `${preset} survives theme normalization`);
}

assert.deepEqual(
  normalizeTheme({ preset: "custom", basePreset: "focus", style: "cyberpunk", customImage: "data:image/png;base64,AA==" }),
  {
    preset: "custom",
    basePreset: "focus",
    style: "cyberpunk",
    customImage: "data:image/png;base64,AA==",
    customImageName: "",
    customImageOpacity: 100,
    glass: true
  },
  "custom backgrounds preserve a base preset, UI style, and default opacity"
);
assert.equal(normalizeTheme({ customImageOpacity: 0 }).customImageOpacity, 0, "0% custom image opacity is preserved");
assert.equal(normalizeTheme({ customImageOpacity: 42.6 }).customImageOpacity, 43, "custom image opacity rounds to integer percent");
assert.equal(normalizeTheme({ customImageOpacity: -20 }).customImageOpacity, 0, "negative custom image opacity clamps to 0");
assert.equal(normalizeTheme({ customImageOpacity: 180 }).customImageOpacity, 100, "overshoot custom image opacity clamps to 100");
assert.equal(normalizeTheme({ preset: "unknown", style: "unknown" }).preset, "focus", "unknown presets fall back safely");
assert.equal(normalizeTheme({ preset: "unknown", style: "unknown" }).style, "business", "unknown styles fall back safely");
assert.equal(normalizeTheme({ style: "glass" }).glass, true, "glass UI style enables glass flag");

const [html, settingsSource, css] = await Promise.all([
  readFile(path.join(rootDir, "app.html"), "utf8"),
  readFile(path.join(rootDir, "src", "webview", "settings.js"), "utf8"),
  readAppStyles()
]);

const htmlStyles = [...html.matchAll(/data-theme-style="([^"]+)"/g)].map((match) => match[1]);
assert.deepEqual(htmlStyles, expectedStyles, "settings UI lists every UI style exactly once and in the intended order");

const htmlPresets = [...html.matchAll(/data-theme-preset="([^"]+)"/g)].map((match) => match[1]);
assert.deepEqual(htmlPresets, expectedPresets, "settings UI lists every theme exactly once and in the intended order");

const registryStart = settingsSource.indexOf("const THEME_PRESETS = {");
const registryEnd = settingsSource.indexOf("const CUSTOM_THEME_SKIN_SELECTORS", registryStart);
assert.ok(registryStart >= 0 && registryEnd > registryStart, "theme token registry is discoverable");
const presetRegistry = settingsSource.slice(registryStart, registryEnd);
const registeredPresets = [...presetRegistry.matchAll(/^    ([a-z][a-z0-9-]*): \{/gm)].map((match) => match[1]);
assert.deepEqual(registeredPresets, expectedPresets, "theme token registry matches state and UI presets");

for (const token of [
  "--app-background",
  "--theme-image-opacity",
  "--control-radius",
  "--field-radius",
  "--workspace-card-radius",
  "--layout-gap"
]) {
  assert.match(css, new RegExp(`var\\(${token.replace("--", "--")}\\)`), `${token} is consumed by the stylesheet`);
}
assert.match(html, /id="themeImageOpacityInput"/, "settings UI exposes custom background opacity slider");
assert.ok(
  !/#btnOpenGlowPanel\s*,\s*#btnGlowPreviewApply\s*\{[^}]*linear-gradient/s.test(css),
  "glow primary buttons must not use legacy ID linear-gradient override that breaks under flat theme"
);

console.log("Theme preset checks passed.");
