#!/usr/bin/env node
/**
 * PixelRunner 全版本一键打包 & 同步脚本
 *
 * 用法示例：
 *   node ./scripts/release-all.mjs
 *   node ./scripts/release-all.mjs --version 3.1.0
 *   node ./scripts/release-all.mjs --version 3.1.0 --push --message "release: rebuild v3.1.0"
 *   node ./scripts/release-all.mjs --skip-tests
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
const MACOS_ACTIONS_URL = "https://github.com/XIAOTsune/PixelRunner/actions/workflows/build-macos.yml";

function parseArgs(argv) {
  const opts = {
    version: "",
    skipTests: false,
    skipNetworkPanel: false,
    push: false,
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
    } else if (arg === "--skip-network-panel") {
      opts.skipNetworkPanel = true;
    } else if (arg === "--push") {
      opts.push = true;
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
  if (String(parsed.version || "") === nextVersion) return false;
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
    throw new Error(`无效版本号：${targetVersion}（请使用类似 3.1.0 的三段式版本号）`);
  }

  console.log(`PixelRunner 全版本一键打包目标版本：V${targetVersion}`);

  if (targetVersion !== currentVersion) {
    const versionFiles = [
      path.join(PLUGIN_DIR, "manifest.json"),
      path.join(PLUGIN_DIR, "package.json"),
      path.join(DESKTOP_DIR, "package.json"),
      path.join(MACOS_DIR, "package.json")
    ];
    for (const file of versionFiles) {
      if (writeJsonVersion(file, targetVersion)) {
        console.log(`  [version] 已更新 ${path.relative(ROOT_DIR, file)} -> ${targetVersion}`);
      }
    }
  }

  // 1. Build dev bundles & verify sync + tests
  runStep("构建开发包 (build.mjs)", process.execPath, ["./scripts/build.mjs"], PLUGIN_DIR);
  runStep("校验 dist 同步 (check-dist-sync.mjs)", process.execPath, ["./scripts/check-dist-sync.mjs"], PLUGIN_DIR);
  if (!opts.skipTests) {
    runStep("运行 ComfyUI 桥接测试", process.execPath, ["./scripts/test-comfyui-bridge.mjs"], PLUGIN_DIR);
    runStep("运行任务卡状态测试", process.execPath, ["./scripts/test-task-card-status.mjs"], PLUGIN_DIR);
    runStep("运行在线更新测试", process.execPath, ["./scripts/test-updater.mjs"], PLUGIN_DIR);
    runStep("运行 V3.1 回归测试", process.execPath, ["./scripts/test-v31-demo.mjs"], PLUGIN_DIR);
  }

  // 2. Package Standard UXP Release
  runStep(
    `打包标准 UXP 版 (像素起子V${targetVersion}.zip)`,
    process.execPath,
    ["./scripts/package-test.mjs", "--release"],
    PLUGIN_DIR
  );

  // 3. Package Hybrid Network Windows Release
  if (!opts.skipNetworkPanel) {
    runStep(
      `打包混合网络增强版 (像素起子V${targetVersion}-Hybrid-Network-Windows.zip)`,
      process.execPath,
      ["./scripts/package-test.mjs", "--release", "--network-panel"],
      PLUGIN_DIR
    );
  }

  // 4. Build & Package Windows Desktop Edition (+ Chinese alias)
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

  // 5. Package macOS Source Handoff
  runStep(
    `打包 macOS 源码交付包 (PixelRunner-macOS-${targetVersion}d-Source.zip)`,
    process.execPath,
    ["./scripts/package-source.mjs"],
    MACOS_DIR
  );

  // 6. Optional git commit & push to origin/main
  if (opts.push) {
    const statusRes = spawnSync("git", ["status", "--porcelain"], { cwd: ROOT_DIR, encoding: "utf8" });
    const hasChanges = Boolean(String(statusRes.stdout || "").trim());
    if (hasChanges) {
      const commitMsg = opts.message || `release: build and sync v${targetVersion}`;
      runStep("暂存变更 (git add)", "git", ["add", "-A"], ROOT_DIR);
      runStep("提交变更 (git commit)", "git", ["commit", "-m", commitMsg], ROOT_DIR);
    } else {
      console.log("\n==> 工作区无新增未提交变更，直接推送到 GitHub");
    }
    runStep("推送到 GitHub (git push origin main)", "git", ["push", "origin", "main"], ROOT_DIR);
  }

  // 7. Print summary
  const artifacts = [
    path.join(PLUGIN_DIR, "release", `像素起子V${targetVersion}.zip`),
    path.join(PLUGIN_DIR, "release", `像素起子V${targetVersion}-Hybrid-Network-Windows.zip`),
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
  console.log(`GitHub Actions macOS 打包页面（点击右上角 Run workflow）：`);
  console.log(`  ${MACOS_ACTIONS_URL}`);
  console.log("============================================================\n");
}

try {
  main();
} catch (error) {
  console.error(`\n[release-all] 失败：${error && error.message ? error.message : error}`);
  process.exit(1);
}
