---
name: release-all
description: >-
  PixelRunner 全版本一键发版与打包流程：覆盖指定版本号（如 3.1.0 或新版本），运行核心测试、
  重新打包全部 4 个本地安装包（标准 UXP 版、Windows 桌面版及中文别名包、
  macOS 源码交付包），提交并推送到 GitHub origin/main，最后给出 GitHub Actions 云端全平台发版与 macOS 打包网页链接。
  当用户说“一键打包发版”、“执行 release-all”、“重新打包覆盖 xxx 版本并同步 GitHub”、
  “全版本打包并给我 mac 打包链接”时使用此技能。
---

# PixelRunner 全版本一键打包 & 同步 GitHub

## 目标
使用仓库根目录的 [`scripts/release-all.mjs`](file:///g:/PixelRunner重构/scripts/release-all.mjs) 一键完成：
1. 若用户指定了新版本号（如 `--version 3.2.0`），同步更新 4 个清单/包文件的版本号（`PixelRunner/manifest.json`、`PixelRunner/package.json`、`PixelRunner_Desktop/package.json`、`PixelRunner_Macos/package.json`）；若覆盖当前版本（如 `3.1.0`），直接沿用并覆盖打包。
2. 构建开发包（`build.mjs`）、校验 `dist` 同步（`check-dist-sync.mjs`）并运行核心回归测试（`test-comfyui-bridge.mjs`、`test-task-card-status.mjs`、`test-v31-demo.mjs`）。
3. 重新打包并覆盖全部 **4 个本地安装包**：
   - `PixelRunner/release/像素起子V{ver}.zip`（标准 UXP 插件）
   - `PixelRunner_Desktop/out/PixelRunner-Desktop-{ver}d-Windows.zip`（Windows 桌面版）
   - `PixelRunner_Desktop/out/像素起子v{ver}桌面版-Windows.zip`（Windows 桌面版中文别名包）
   - `PixelRunner_Macos/out/PixelRunner-macOS-{ver}d-Source.zip`（macOS 源码交付包）
4. 将源码与测试变更提交并推送到 `origin/main`（不要提交 `.zip` 等已忽略产物）。
5. 向用户返回所有已覆盖包的 clickable 路径和 GitHub Actions macOS 云端打包链接。

## 执行步骤

### 1. 运行全版本打包与 CI 发版脚本
在仓库根目录 `g:\PixelRunner重构` 执行：
```powershell
# 仅本地打包
node ./scripts/release-all.mjs --version <版本号>

# 本地打包 + 自动提交推送 main + 推送 v<版本号> 标签触发 GitHub Actions 全平台发版与在线更新清单同步
node ./scripts/release-all.mjs --version <版本号> --ci --notes "本次更新说明..."
```
> 注意：
> - 若省略 `--version`，自动读取 `PixelRunner/manifest.json` 中的当前版本号。
> - `--ci` 会自动同步所有 `manifest.json` / `package.json` / `package-lock.json` 版本号、跑完全套单测与本地打包、推送 `HEAD:main` 并推送带更新说明的 `v<版本号>` 标签，自动触发 `.github/workflows/release.yml` 完成 Windows + macOS + 通用标准 UXP（含双平台 Hybrid 联网回退）构建、发布 GitHub Release 并回写 `update-manifest.json`。
> - 在 Windows 沙箱环境中，原生联网组件编译调用的 `zig.exe` 或 `git` 写入/推送如被沙箱拦截，使用 `BypassSandbox: true` 重新运行对应步骤即可。

### 2. 提交并推送到 GitHub
确认 `git status -s` 仅包含预期源码变更后，提交并推送到 `origin/main`：
```powershell
git status -s
git add <改动文件>
git commit -m "<清晰的提交信息>"
git push origin main
```
（也可以直接由用户在本地终端执行 `node ./scripts/release-all.mjs --version 3.1.0 --push --message "..."` 一步完成打包+推送。）

### 3. 向用户汇报结果
回复中必须包含：
1. 本次覆盖打包的版本号与全部 5 个生成包的 `file:///` 可点击链接；
2. 推送到 `origin/main` 的 commit hash；
3. GitHub Actions 云端打包 macOS 的直达链接（提醒点击右上角 **Run workflow**、分支选 `main`）：
   - https://github.com/XIAOTsune/PixelRunner/actions/workflows/build-macos.yml
