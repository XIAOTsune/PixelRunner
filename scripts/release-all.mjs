#!/usr/bin/env node
/**
 * PixelRunner 全版本一键打包 & GitHub CI 全平台发版脚本
 *
 * 用法示例：
 *   1) 仅本地打包当前版本：
 *      node ./scripts/release-all.mjs
 *
 *   2) 升级版本号并本地打包：
 *      node ./scripts/release-all.mjs --version 3.1.2
 *
 *   3) 升级版本号 + 本地打包 + 提交推送 main + 推送 v3.1.2 标签自动触发 GitHub Actions 全平台发版：
 *      node ./scripts/release-all.mjs --version 3.1.2 --ci --notes "更新说明..."
 *
 * 参数说明：
 *   --version, -v <X.Y.Z>   目标三段式版本号（留空则沿用 manifest.json 当前版本）
 *   --skip-tests            跳过测试（不推荐）
 *   --push                  提交变更并推送到 GitHub origin/main
 *   --ci, --publish         在 --push 基础上创建/更新带更新说明的 vX.Y.Z 标签并推送，自动触发云端全平台发版 CI
 *   --notes <text>          本次发版的中文更新说明（会写入 git tag，自动同步到 GitHub Release 与插件在线更新弹窗）
 *   --message, -m <text>    自定义 git commit 提交信息
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const PLUGIN_DIR = path.join(ROOT_DIR, "PixelRunner");
const DESKTOP_DIR = path.join(ROOT_DIR, "PixelRunner_Desktop");
const MACOS_DIR = path.join(ROOT_DIR, "PixelRunner_Macos");
const RELEASE_ACTIONS_URL = "https://github.com/XIAOTsune/PixelRunner/actions/workflows/release.yml";
const RELEASES_PAGE_URL = "https://github.com/XIAOTsune/PixelRunner/releases";
const MACOS_ACTIONS_URL = "https://github.com/XIAOTsune/PixelRunner/actions/workflows/build-macos.yml";

function parseArgs(argv) {
  const opts = {
    version: "",
    skipTests: false,
    push: false,
    ci: false,
    notes: "",
    message: ""
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--version" || arg === "-v") {
      opts.version = String(argv[++i] || "").trim().replace(/^v/i, "");
    } else if (arg.startsWith("--version=")) {
      opts.version = arg.slice("--version=".length).trim().replace(/^v/i, "");
    } else if (arg === "--skip-tests") {
      opts.skipTests = true;
    } else if (arg === "--push") {
      opts.push = true;
    } else if (arg === "--ci" || arg === "--publish") {
      opts.ci = true;
      opts.push = true;
    } else if (arg === "--notes") {
      opts.notes = String(argv[++i] || "").trim();
    } else if (arg.startsWith("--notes=")) {
      opts.notes = arg.slice("--notes=".length).trim();
    } else if (arg === "--message" || arg === "-m") {
      opts.message = String(argv[++i] || "").trim();
    } else if (arg.startsWith("--message=")) {
      opts.message = arg.slice("--message=".length).trim();
    }
  }
  return opts;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJsonVersion(filePath, nextVersion) {
  if (!fs.existsSync(filePath)) return false;
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw);
  const rootMatches = String(parsed.version || "") === nextVersion;
  const lockPkg = parsed.packages && parsed.packages[""];
  const lockMatches = !lockPkg || String(lockPkg.version || "") === nextVersion;
  if (rootMatches && lockMatches) return false;

  if (lockPkg) {
    parsed.version = nextVersion;
    parsed.packages[""].version = nextVersion;
    const eol = raw.includes("\r\n") ? "\r\n" : "\n";
    fs.writeFileSync(filePath, JSON.stringify(parsed, null, 2).replace(/\n/g, eol) + eol, "utf8");
    return true;
  }

  const updated = raw.replace(
    /("version"\s*:\s*")([^"]+)(")/,
    `$1${nextVersion}$3`
  );
  fs.writeFileSync(filePath, updated, "utf8");
  return true;
}

function runStep(label, command, args, cwd) {
  console.log(`\n==> ${label}`);
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: false
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${label} 失败（退出码 ${result.status}）`);
  }
}

function formatSize(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifestPath = path.join(PLUGIN_DIR, "manifest.json");
  const currentVersion = String(readJson(manifestPath).version || "").trim();
  const targetVersion = opts.version || currentVersion;

  if (!/^\d+\.\d+\.\d+$/.test(targetVersion)) {
    throw new Error(`无效版本号：${targetVersion}（请使用类似 3.1.2 的三段式版本号）`);
  }

  const releaseTag = `v${targetVersion}`;
  console.log(`PixelRunner 全版本一键打包目标版本：V${targetVersion}${opts.ci ? `（完成后自动触发云端 CI 发版 ${releaseTag}）` : ""}`);

  // 0. Sync version across manifests, package.json, and package-lock.json
  const versionFiles = [
    path.join(PLUGIN_DIR, "manifest.json"),
    path.join(PLUGIN_DIR, "package.json"),
    path.join(PLUGIN_DIR, "package-lock.json"),
    path.join(DESKTOP_DIR, "package.json"),
    path.join(DESKTOP_DIR, "package-lock.json"),
    path.join(DESKTOP_DIR, "plugin", "manifest.json"),
    path.join(MACOS_DIR, "package.json"),
    path.join(MACOS_DIR, "package-lock.json"),
    path.join(MACOS_DIR, "plugin", "manifest.json")
  ];
  for (const file of versionFiles) {
    if (writeJsonVersion(file, targetVersion)) {
      console.log(`  [version] 已同步 ${path.relative(ROOT_DIR, file)} -> ${targetVersion}`);
    }
  }

  // 1. Build dev bundles & verify sync + tests
  runStep("构建开发包 (build.mjs)", process.execPath, ["./scripts/build.mjs"], PLUGIN_DIR);
  runStep("校验 dist 同步 (check-dist-sync.mjs)", process.execPath, ["./scripts/check-dist-sync.mjs"], PLUGIN_DIR);
  if (!opts.skipTests) {
    runStep("运行 UXP 发布架构与权限测试", process.execPath, ["./scripts/test-release-package.mjs"], PLUGIN_DIR);
    runStep("运行 UXP 发布兼容构建测试", process.execPath, ["./scripts/test-release-compat.mjs"], PLUGIN_DIR);
    runStep("运行 UXP 宿主网络测试", process.execPath, ["./scripts/test-uxp-network.mjs"], PLUGIN_DIR);
    runStep("运行多语言校验 (test-i18n.mjs)", process.execPath, ["./scripts/test-i18n.mjs"], PLUGIN_DIR);
    runStep("运行第三方 Gemini 配置测试", process.execPath, ["./scripts/test-third-party-gemini-config.mjs"], PLUGIN_DIR);
    runStep("运行 GRS 配置测试", process.execPath, ["./scripts/test-grs-config.mjs"], PLUGIN_DIR);
    runStep("运行 ComfyUI 桥接测试", process.execPath, ["./scripts/test-comfyui-bridge.mjs"], PLUGIN_DIR);
    runStep("运行任务卡状态测试", process.execPath, ["./scripts/test-task-card-status.mjs"], PLUGIN_DIR);
    runStep("运行在线更新测试", process.execPath, ["./scripts/test-updater.mjs"], PLUGIN_DIR);
    runStep("运行 V3.1 回归测试", process.execPath, ["./scripts/test-v31-demo.mjs"], PLUGIN_DIR);
    const desktopTests = fs.readdirSync(path.join(DESKTOP_DIR, "tests"))
      .filter((name) => name.endsWith(".test.mjs"))
      .map((name) => path.join("tests", name));
    if (desktopTests.length > 0) {
      runStep("运行桌面版核心单元测试", process.execPath, ["--test", ...desktopTests], DESKTOP_DIR);
    }
  }

  // 2. Package Standard UXP Release (Manifest 5 + Photoshop UXP networking)
  runStep(
    `打包标准 UXP 版 (像素起子V${targetVersion}.zip，Photoshop UXP 网络)`,
    process.execPath,
    ["./scripts/package-test.mjs", "--release", "--flavor", "standard"],
    PLUGIN_DIR
  );

  // 3. Build & Package Windows Desktop Edition (+ Chinese alias)
  runStep("构建 Windows 桌面版原生组件 (build-native.mjs)", process.execPath, ["./scripts/build-native.mjs"], DESKTOP_DIR);
  runStep("构建 Windows 桌面版 UI", process.execPath, ["./scripts/build.mjs"], DESKTOP_DIR);
  runStep(
    `打包 Windows 桌面版 (PixelRunner-Desktop-${targetVersion}d-Windows.zip)`,
    process.execPath,
    ["./scripts/package.mjs"],
    DESKTOP_DIR
  );
  const desktopZip = path.join(DESKTOP_DIR, "out", `PixelRunner-Desktop-${targetVersion}d-Windows.zip`);
  const desktopAliasZip = path.join(DESKTOP_DIR, "out", `像素起子v${targetVersion}桌面版-Windows.zip`);
  if (fs.existsSync(desktopZip)) {
    fs.copyFileSync(desktopZip, desktopAliasZip);
    console.log(`已同步中文别名包：${desktopAliasZip}`);
  }

  // 4. Package macOS Source Handoff
  runStep(
    `打包 macOS 源码交付包 (PixelRunner-macOS-${targetVersion}d-Source.zip)`,
    process.execPath,
    ["./scripts/package-source.mjs"],
    MACOS_DIR
  );

  // 5. Optional git commit, push to origin/main, and push tag to trigger full-platform CI release
  if (opts.push) {
    const statusRes = spawnSync("git", ["status", "--porcelain"], { cwd: ROOT_DIR, encoding: "utf8" });
    const hasChanges = Boolean(String(statusRes.stdout || "").trim());
    if (hasChanges) {
      const commitMsg = opts.message || `release: build and publish ${releaseTag}`;
      runStep("暂存变更 (git add)", "git", ["add", "-A"], ROOT_DIR);
      runStep("提交变更 (git commit)", "git", ["commit", "-m", commitMsg], ROOT_DIR);
    } else {
      console.log("\n==> 工作区无新增未提交变更，直接推送到 GitHub");
    }
    runStep("推送代码到 GitHub (git push origin HEAD:main)", "git", ["push", "origin", "HEAD:main"], ROOT_DIR);

    if (opts.ci) {
      const tagNotes = opts.notes || `PixelRunner ${releaseTag} 正式发布`;
      runStep(
        `创建/更新发布标签 ${releaseTag}（附带更新说明）`,
        "git",
        ["tag", "-a", "-f", releaseTag, "-m", tagNotes],
        ROOT_DIR
      );
      runStep(
        `推送标签触发 GitHub Actions 全平台发版 CI (${releaseTag})`,
        "git",
        ["push", "origin", `refs/tags/${releaseTag}`, "--force"],
        ROOT_DIR
      );
    }
  }

  // 6. Print summary
  const artifacts = [
    path.join(PLUGIN_DIR, "release", `像素起子V${targetVersion}.zip`),
    desktopZip,
    desktopAliasZip,
    path.join(MACOS_DIR, "out", `PixelRunner-macOS-${targetVersion}d-Source.zip`)
  ];

  console.log("\n============================================================");
  console.log(`PixelRunner V${targetVersion} 全版本打包完成：`);
  for (const file of artifacts) {
    if (fs.existsSync(file)) {
      const st = fs.statSync(file);
      console.log(`  ✔ ${file} (${formatSize(st.size)})`);
    } else {
      console.log(`  - 未生成: ${file}`);
    }
  }
  console.log("------------------------------------------------------------");
  if (opts.ci) {
    console.log(`✔ 已推送标签 ${releaseTag}，GitHub Actions 全平台发版流水线已自动启动：`);
    console.log(`  CI 进度页：${RELEASE_ACTIONS_URL}`);
    console.log(`  发布下载页：${RELEASES_PAGE_URL}`);
  } else {
    console.log(`如需自动触发云端全平台发版（Win + macOS + 通用 UXP + 在线更新清单），可运行：`);
    console.log(`  node ./scripts/release-all.mjs --version ${targetVersion} --ci --notes "更新说明"`);
    console.log(`或手动访问 GitHub Actions 页面点击 Run workflow：`);
    console.log(`  ${RELEASE_ACTIONS_URL}`);
    console.log(`单独构建 macOS 桌面版：`);
    console.log(`  ${MACOS_ACTIONS_URL}`);
  }
  console.log("============================================================\n");
}

try {
  main();
} catch (error) {
  console.error(`\n[release-all] 失败：${error && error.message ? error.message : error}`);
  process.exit(1);
}
