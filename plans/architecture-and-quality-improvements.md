# PixelRunner 代码评审问题、风险与改进计划

- **评审基线版本**：v3.1.7（`PixelRunner/manifest.json`）
- **记录日期**：2026-12-15
- **文档定位**：汇总当前代码库的主要不足、潜在风险与可落地的渐进式重构清单，供后续排期逐项处理。

---

## 优先级总览

| 优先级 | 主题 | 目标 | 预估改动风险 |
| :---: | :--- | :--- | :---: |
| **P0** | 安全、合规与仓库卫生清理 | 消除私钥误泄、杀软误报与杂项残留 | 低 |
| **P1** | CI 与测试防线补齐 | 让 GitHub Actions 覆盖全量单元测试并补齐遗漏脚本 | 低 |
| **P2** | 基础工具收敛与静态检查 | 消除重复工具代码，补齐 ESLint / 轻量类型检查 | 中低 |
| **P3** | 巨型单文件渐进式拆分 & 前端治理 | 拆分 `workspace.js`、`app.css` 等超大文件，收敛 `innerHTML` 与全局命名空间 | 中高 |

---

## 2026-12-16 进度（源码 v3.1.8）

- **P0 已完成**。签名页已移出本机工作区，两个生成脚本统一限制私钥和签名页的路径。已删除调试页和域名拦截脚本，更新 UXP 及 macOS 源码打包清单。README 下载链接与 `update-manifest.json` 中的 v3.1.7 保持一致。
- **P1 已完成本地验证**。`npm --prefix PixelRunner test` 自动发现并串行执行 46 个 Node 测试脚本，包含更新器和加固构建。依赖 Chrome 的图库测试使用 `npm --prefix PixelRunner run test:browser`。发版、PR 和推送到 `main` 的工作流共用 Node 测试入口。
- **验收**。Windows 上通过干净安装、开发构建、dist 同步检查、46 个 UXP Node 脚本、25 项桌面端测试和 Chrome 图库测试。标准 UXP 发布 ZIP 的 35 个条目中未发现 PowerShell 脚本、私钥文件或签名页。GitHub Actions 尚未远程执行。
- **P2 已完成本地验证**。Host 和 WebView 共用图片编解码和 Data URL 解析，更新器与 ComfyUI 复用 HTTP 超时处理。新增 `test-shared-utils.mjs`。`npm --prefix PixelRunner run check:static` 检查 UXP 源码与脚本，并对共享层、Host 桥接、WebView 运行时和任务调度器执行 JSDoc 类型检查。初始 ESLint 基线仅保留 23 个文件的 66 处 `no-unused-vars`，随重构逐步清理。
- **P3 样式拆分已完成**。`src/styles/index.css` 按原层叠顺序导入 27 个模块，三端 WebView 构建产物的 CSS 哈希一致。标准 UXP ZIP 已验证包含 `dist/app.css`。桌面构建脚本在 Windows 执行，未验证 macOS 原生运行。
- **P3 工作区拆分已完成**。`workspace/` 下的 9 个 ES 模块分别处理表单、账户、图库、任务模型、卡片、历史、提交、轮询和结果回贴。入口保留事件协调及 `PixelRunnerModules.workspace` 兼容接口。通过静态检查、48 个 UXP 脚本、25 项桌面测试、dist 和 Chrome 图库测试。
- **P3 Photoshop 模块已拆分**。图像采样、缓存、匹配计划、对齐、色彩与图层写回按职责分离。工具入口统一分派滤镜、修图、细节迁移与辉光。保留原有 20 个导出，清理无引用的内部分支。静态检查与全套自动化测试通过，尚未在 Photoshop 中手动验收。
- **P3 外部数据渲染已完成首批迁移**。发现卡片、任务错误、第三方模型选项和 ComfyUI 节点标题与提示使用 `src/shared/html.js`。`html` 默认转义文本和带引号的普通属性值，`trustedHtml` 仅用于内部生成的 HTML 片段。该工具不校验 URL 协议。新增 `test-html.mjs`，覆盖嵌套模板、选项、卡片、错误详情和节点面板。
- **WebGL2 补充验证**。融合匹配回归页改为加载构建后的 `dist/core.bundle.js`，覆盖 Base64 图像输入。Chrome 实测位移 `(-3, 2)`、共享遮罩比例 `0.936343`，通过对齐与恒等变换检查。Node 环境缺少 WebGL2 OffscreenCanvas，辉光 CPU/GPU 逐像素一致性检查仍跳过。
- **本轮验收**。Windows 上通过静态检查、49 个 UXP Node 脚本、25 项桌面测试、dist 同步检查和 Chrome 图库测试。三端前端构建通过，标准 UXP ZIP 的 35 个条目及样式引用已核对。ESLint 基线剩余 20 个文件的 34 处 `no-unused-vars`。原生 Photoshop、macOS 和远程 GitHub Actions 尚未验证。

下文保留评审时的问题描述和改进建议。

## P0：安全、合规与仓库卫生清理

### 1. 移出仓库目录内的离线私钥签名页
- **现状与风险**：`PixelRunner/像素起子激活码生成器.html` 虽然已被 `PixelRunner/.gitignore` 忽略，但该文件内嵌 Ed25519 私钥且直接位于项目工作区目录中。一旦进行整目录压缩备份、云盘同步或误发诊断包，存在极高私钥泄露风险。
- **改进动作**：
  - 将个人离线签名页移至仓库目录之外的受保护路径（例如独立加密目录或离线设备），并确保不再生成到仓库内。
  - 可在 `scripts/build-private-license-issuer.mjs` 中增加路径校验，拒绝输出路径落在当前 Git 仓库目录内（与 `generate-license-keypair.mjs` 保持一致）。

### 2. 评估移除 `Adobe域名拦截.ps1` 出主仓库与正式发布包
- **现状与风险**：
  - `PixelRunner/Adobe域名拦截.ps1` 被 Git 追踪，且被 `PixelRunner/scripts/package-test.mjs`（`ADOBE_DOMAIN_FILTER_SCRIPT`）直接打入正式 UXP 发布包。
  - 该脚本包含 UAC 提权并修改 Windows 防火墙动态域名规则拦截 `*.adobe.io` / `*.adobestats.io` 的逻辑：
    1. 极易触发 Windows Defender / 第三方杀毒软件对整个发布包误报报毒；
    2. 对公开开源项目合规性、第三方渠道分发及潜在合作存在品牌/法务风险。
- **改进动作**：
  - 从 `PixelRunner/scripts/package-test.mjs` 的 `getIncludedEntries` 中移除该文件，并同步更新关联测试（如 `test-release-package.mjs`）。
  - 评估将其从公开仓库移除（或迁至独立私有辅助仓库）。

### 3. 清理仓库杂项与版本文档同步
- **遗留调试文件**：删除被误提交的 `PixelRunner/.tmp-module-check.html`。
- **文档版本号对齐**：`PixelRunner/manifest.json` 与 `package.json` 已升至 `3.1.7`，但根目录 `README.md` 的下载段落与链接仍为 `3.1.6`。发版流程或 `scripts/set-release-version.mjs` 可评估是否同步检查/提示 `README.md` 版本号一致性。

---

## P1：CI 与测试防线补齐

### 1. 补齐 `package.json` 中遗漏的测试脚本
- **现状**：
  - `PixelRunner/scripts/test-updater.mjs` 在 CI 里执行了，但未加入 `PixelRunner/package.json` 的 `scripts.test`；
  - `PixelRunner/scripts/test-gallery-browser.mjs` 同样未纳入 `scripts.test`（需确认是否依赖浏览器环境，若是可单列 `test:browser` 并在文档说明）。
- **改进动作**：
  - 将 `test:updater` 加入 `PixelRunner/package.json` 的 `npm test` 链中；
  - 核对 `PixelRunner/scripts/test-*.mjs` 清单，确保所有可在 Node 环境运行的测试都纳入统一入口。

### 2. 让 GitHub Actions 跑全量核心测试
- **现状**：`.github/workflows/release.yml` 的 `build-windows` 任务中仅手动执行了 8 个 UXP 测试脚本，跳过了其余 36 套测试（包括油画、辉光、藏色、对齐校色、ComfyUI、选区蒙版、离线授权、持久化等）；实测全量 44 套 UXP 测试耗时仅约 1 分钟。
- **改进动作**：
  - 将 `.github/workflows/release.yml` 中逐条手写的 `node ./PixelRunner/scripts/test-*.mjs` 替换为 `npm --prefix PixelRunner test`（同时保留 `check-dist-sync.mjs` 与 `npm --prefix PixelRunner_Desktop test`）。
  - 可考虑新增一个 `pull_request` / `push` 触发的轻量 `ci.yml` 工作流，在合并代码前自动跑完构建与全量测试，而不是仅在发版时才验证。

---

## P2：基础工具收敛与静态检查

### 1. 收敛 Host 端重复工具函数到 `src/shared/`
- **现状**：多个基础工具函数在不同模块中存在多份实现，后续修复边界问题（如空白符、URL-safe Base64、超时 Abort 清理）容易漏改：
  - `parseDataUrl`：在 `src/host/comfyui.js`、`runninghub.js`、`third-party-gemini.js`、`third-party-grs.js`、`src/webview/ratio-offset-correction.js`、`selection-mask.js` 重复实现 6 遍；
  - `arrayBufferToBase64` / `base64ToArrayBuffer` / `base64ToUint8Array`：在 `comfyui.js`、`files.js`、`runninghub.js`、`third-party-gemini.js`、`third-party-grs.js` 各自实现，未能统一复用 `src/shared/binary-base64.js`；
  - `fetchWithTimeout`：在 `comfyui.js`、`updater.js` 等处重复实现；
  - `parseJsonSafe`：在 `third-party-gemini.js`、`third-party-grs.js`、`updater.js` 重复实现。
- **改进动作**：
  - 在 `PixelRunner/src/shared/` 下扩充或新建 `binary-base64.js`（补齐 `parseDataUrl`、`arrayBufferToBase64`、`base64ToArrayBuffer`、`base64ToUint8Array`）与 `http-utils.js`（`fetchWithTimeout`、`parseJsonSafe`），逐步替换各模块本地副本并补齐单元测试。

### 2. 引入轻量静态检查（ESLint + 可选 JSDoc 类型检查）
- **现状**：项目已有约 8 万行原创 JS，但尚未配置 ESLint 或 TypeScript/JSDoc 静态检查，难以在提交前拦截未定义变量、悬空 Promise、死代码、拼写错误与签名漂移。
- **改进动作**：
  - 引入最小规则集 ESLint（如 `no-undef`、`no-unused-vars`、`no-floating-promises` 或基础 recommended 规则），先对新文件与 `src/shared/` 启用，再逐步覆盖全仓；
  - 优先为 `src/shared/` 与核心桥接契约（Host ↔ WebView 消息结构、任务对象 schema）补充 JSDoc 类型标注，配合 `tsc --noEmit --allowJs --checkJs` 对共享层做零运行成本的类型检查。

---

## P3：巨型单文件渐进式拆分与前端架构治理

### 1. 拆分核心巨型文件（按职责渐进瘦身，不搞推倒重写）

当前体量过大的单体文件清单：
- `PixelRunner/app.css`（~14,825 行）
- `PixelRunner/src/webview/workspace.js`（~8,094 行）
- `PixelRunner/src/host/photoshop/blend-match.js`（~7,264 行）
- `PixelRunner/src/host/photoshop/tool-actions.js`（~3,577 行）
- `PixelRunner/src/webview/comfyui.js`（~2,847 行）
- `PixelRunner/src/webview/settings.js`（~2,836 行）

**建议拆分方向**：
1. **`app.css`（收益最高、风险最低）**：
   - 按功能拆分为 `src/styles/tokens.css`（主题/变量）、`base.css`、`workspace.css`、`relight.css`、`tools.css`、`settings.css`、`modals.css`，通过 `esbuild` 在构建阶段合并输出为 `app.css`（或 `dist/app.css`），运行时零变化。
2. **`src/webview/workspace.js`**：
   - 拆出独立子模块：
     - `workspace/task-runner.js`（任务轮询、状态流转、临时失败退避与 Momo 挂起恢复）
     - `workspace/result-delivery.js`（结果下载重试队列与自动回贴重试队列）
     - `workspace/form-inputs.js`（动态表单控件解析、图片/数值/选区输入处理）
     - `workspace/task-cards-view.js`（任务卡片与弹窗视图渲染）
   - `workspace.js` 本身退化为装配与事件协调入口。
3. **`src/host/photoshop/blend-match.js` 与 `tool-actions.js`**：
   - `blend-match.js` 可按阶段拆为：图层/像素准备与缓存、对齐参数求解与网格变形、色彩匹配执行、PS 图层写回与备份；
   - `tool-actions.js` 可按工具域拆为：`tool-glow.js`、`tool-retouch.js`（频率分离/中性灰/观察层）、`tool-filters.js` 等，由 `tool-actions.js` 统一路由分发。

### 2. WebView 模块化演进（减少对 `window.PixelRunnerModules` 全局挂载的隐式依赖）
- **现状**：WebView 端大多模块通过 IIFE 挂载到 `window.PixelRunnerModules`，依赖 `src/webview-core-entry.js` 和 `src/webview-entry.js` 的手工导入顺序，静态分析工具无法追踪模块间依赖关系。
- **改进动作**：
  - 结合已有 `esbuild` 打包链，新模块一律采用标准 ES Module `import/export`（参考 `oil-renderer.js`、`relight-render.js`、`task-scheduler.js` 的写法）；
  - 改造旧模块时保留 `window.PixelRunnerModules.xxx` 兼容导出层，确保不影响既有测试与 `release-obfuscation.mjs` 的保留名约定，逐步平滑迁移。

### 3. 安全收口 `innerHTML` 渲染（防范外部数据 XSS）
- **现状**：WebView 共有约 65 处 `.innerHTML =`（主要集中在 `workspace.js` 20 处、`settings.js` 13 处、`templates.js` 8 处）。由于面板会展示 RunningHub 发现页、ComfyUI 节点元数据、第三方 API 返回文本，且 WebView 拥有调用 `uxpHost` 桥接（含读写文件、执行 PS 动作）的权限，一旦遗漏 `escapeHtml` 风险较高。
- **改进动作**：
  - 抽一个极轻量的安全 HTML 模板标签工具（例如 `html\`...\`` 默认对所有插值自动执行 `escapeHtml`，仅对显式 `trustedHtml(...)` 放行静态图标/可控片段）；
  - 优先审计并替换展示外部接口返回内容的渲染点（应用发现卡片、任务错误信息、第三方模型列表、ComfyUI 节点标题与提示）。

---

## 验收与推进原则

- **小步快跑**：每完成一个子项即执行 `npm --prefix PixelRunner test`、`npm --prefix PixelRunner_Desktop test` 以及 `npm --prefix PixelRunner run check:dist`，确保全量绿灯再合入。
- **行为零回归**：P2/P3 重构期间不顺手改功能语义，拆分与新需求分开提交，便于 `git bisect` 定位问题。
