import { renderWorkers } from "./render-workers.mjs";
import fs from "node:fs/promises";
import path from "node:path";

export async function buildDesktop({ build, root, target, flavor, displayVersion }) {
  const shared = path.resolve(root, "../PixelRunner");
  const output = path.join(root, "out/plugin");
  const dist = path.join(output, "dist");
  await fs.mkdir(dist, { recursive: true });
  await fs.rm(path.join(output, "assets"), { recursive: true, force: true });
  for (const name of ["skin-retouch.worker.js", "skin-retouch.worker.js.map"]) {
    await fs.rm(path.join(dist, name), { force: true });
  }

  const options = {
    bundle: true, charset: "utf8", sourcemap: true, logLevel: "info",
    nodePaths: [path.join(root, "node_modules")], target, format: "iife", platform: "browser"
  };
  const define = {
    PIXELRUNNER_DISPLAY_VERSION: JSON.stringify(displayVersion),
    PIXELRUNNER_BUILD_FLAVOR: JSON.stringify(flavor)
  };
  await build({
    ...options, define,
    entryPoints: [path.join(root, "src/host/main.js")],
    outfile: path.join(dist, "host.bundle.js"),
    external: ["uxp", "photoshop", "pixelrunner-window.uxpaddon"]
  });
  for (const name of ["relight-meshes", "effect-catalog"]) {
    await build({
      ...options,
      entryPoints: [path.join(shared, `src/webview/${name}-entry.js`)],
      outfile: path.join(dist, `${name}.js`)
    });
  }
  for (const [entry, name] of [["webview-core-entry.js", "core.bundle.js"], ["webview-tools-entry.js", "tools.core.js"], ["webview-entry.js", "app.bundle.js"]]) {
    await build({
      ...options, define,
      entryPoints: [path.join(shared, "src", entry)],
      outfile: path.join(dist, name),
      plugins: [renderWorkers()]
    });
  }
  await build({
    ...options,
    entryPoints: [path.join(root, "src/renderer/native-bridge.js")],
    outfile: path.join(dist, "native-bridge.js")
  });
  for (const name of ["manifest.json", "index.html"]) {
    await fs.copyFile(path.join(root, "plugin", name), path.join(output, name));
  }
  for (const name of ["assets", "icons", "video", "pages"]) {
    await fs.cp(path.join(shared, name), path.join(output, name), { recursive: true });
  }
  await fs.copyFile(path.join(shared, "LICENSE"), path.join(output, "LICENSE"));
  await build({
    absWorkingDir: shared, entryPoints: ["src/styles/index.css"],
    outfile: path.join(output, "app.css"), bundle: true, charset: "utf8"
  });
  await fs.copyFile(path.join(root, "src/renderer/native.css"), path.join(output, "native.css"));

  const sound = await fs.readFile(path.join(shared, "sound-player.html"), "utf8");
  const inline = sound.match(/<script>([\s\S]*?)<\/script>/);
  if (!inline) throw new Error("提示音页面结构已变化");
  await fs.writeFile(path.join(output, "sound-player.js"), inline[1]);
  await fs.writeFile(path.join(output, "sound-player.html"), sound.replace(inline[0], '<script src="sound-player.js"></script>'));

  let html = await fs.readFile(path.join(shared, "app.html"), "utf8");
  const icon = paths => `<svg viewBox="0 0 16 16" aria-hidden="true">${paths}</svg>`;
  const header = `<header class="native-header"><div class="native-brand"><img src="icons/icon.png" alt=""/><span data-i18n="common.brandName">像素起子</span><span class="native-connected" title="已连接 Photoshop" role="img" aria-label="已连接 Photoshop" data-i18n-title="common.native.connectedPs" data-i18n-aria-label="common.native.connectedPs"></span></div><div class="native-actions"><button id="nativePin" class="native-control" type="button" aria-pressed="true" title="取消置顶" aria-label="取消置顶" data-i18n-title="common.native.unpin" data-i18n-aria-label="common.native.unpin">${icon('<path d="M6 2h4l-1 4 3 3H4l3-3-1-4ZM8 9v5"/>')}</button><button id="nativeMinimize" class="native-control" type="button" title="最小化" aria-label="最小化" data-i18n-title="common.native.minimize" data-i18n-aria-label="common.native.minimize">${icon('<path d="M3 11h10"/>')}</button><button id="nativeMaximize" class="native-control" type="button" title="最大化" aria-label="最大化" data-i18n-title="common.native.maximize" data-i18n-aria-label="common.native.maximize">${icon('<rect x="3" y="3" width="10" height="10"/>')}</button><button id="nativeClose" class="native-control native-close" type="button" title="隐藏窗口" aria-label="隐藏窗口" data-i18n-title="common.native.hideWindow" data-i18n-aria-label="common.native.hideWindow">${icon('<path d="m4 4 8 8M12 4l-8 8"/>')}</button></div></header>`;
  // Standard UXP consumes the fallback markup; desktop consumes only named slots.
  function fill(name, value, fallback = false, count = 1) {
    const start = `<!--desktop:${name}-->`, end = `<!--/desktop:${name}-->`;
    const pieces = html.split(start);
    if (pieces.length !== count + 1) throw new Error(`Invalid desktop slot: ${name}`);
    html = pieces.shift() + pieces.map(piece => {
      if (!fallback) return value + piece;
      const parts = piece.split(end);
      if (parts.length !== 2) throw new Error(`Invalid desktop fallback: ${name}`);
      return value + parts[1];
    }).join("");
  }
  fill("css", '<link rel="stylesheet" href="app.css"/><link rel="stylesheet" href="native.css"/>', true);
  fill("api", '<input id="settingsApiKeyInput" class="field-input" type="password" autocomplete="off" spellcheck="false" autocapitalize="none" aria-describedby="runningHubApiKeyHint" placeholder="粘贴 RunningHub 密钥字符串" data-i18n-placeholder="settings.api.desktopApiKeyPlaceholder" /><span id="runningHubApiKeyHint" class="field-hint settings-field-hint" data-i18n="settings.api.desktopApiKeyHint">点击「获取 API Key」，复制密钥字符串后粘贴到这里；请勿填写网址。</span>', true);
  fill("header", header);
  fill("resize", ["n", "s", "e", "w", "ne", "nw", "se", "sw"].map(edge => `<div class="native-resize" data-edge="${edge}" aria-hidden="true"></div>`).join(""));
  fill("bridge", '<script src="dist/native-bridge.js"></script>');
  fill("version", `v${displayVersion}`, true, 3);
  if (html.includes("desktop:") || html.split("Content-Security-Policy").length !== 2) throw new Error("Unexpected desktop template or CSP");
  await fs.writeFile(path.join(output, "app.html"), html);
  console.log(`Hybrid workspace UI built: ${output}`);
}
