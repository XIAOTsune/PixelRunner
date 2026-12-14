# PixelRunner（像素起子）代码架构与业务逻辑建构梳理

> 基于仓库源码（当前版本 `3.1.0` / 桌面版 `3.1.0d`）梳理。
> 核心定位：**Photoshop 26.0+ AI 修图与本地后期工作台**，采用 **单源多端复用（Single Source of Truth）+ 双运行域隔离（UXP Host / WebView）+ 独立子进程联网** 架构。

---

## 一、总体代码架构（Code Architecture）

### 1.1 单源多端目录与四形态交付

整个仓库以 [`PixelRunner/`](../PixelRunner) 作为唯一的业务与 UI 源码中心，通过 **esbuild 构建期插件注入 + 原生 UXP Hybrid Addon** 衍生出 4 种交付形态：

```mermaid
flowchart TB
  subgraph SSOT["单一源码中心 (PixelRunner/src)"]
    HOST["src/host/*<br/>PS 桥接 / 多云端与 ComfyUI 客户端 / 授权校验 / 文件 IO"]
    SHARED["src/shared/*<br/>纯逻辑契约 (授权加解密 / 渠道协议 / ComfyUI 图解析 / 校色数学 / i18n)"]
    CORE["src/webview-core-entry.js<br/>核心算法与工作台调度 (可独立发布混淆)"]
    APP["src/webview-entry.js<br/>UI 外壳 / 状态机 / 资产与设置模块"]
  end

  subgraph Targets["四端构建形态"]
    T1["1. 标准 UXP 停靠面板<br/>Manifest 5 · UXP WebView<br/>PixelRunner/release/像素起子V3.1.0.zip"]
    T2["2. UXP 混合网络面板<br/>Manifest 5 + pixelrunner-network.uxpaddon<br/>独立联网助手 (Windows)"]
    T3["3. Windows 桌面浮窗版 (3.1.0d)<br/>PixelRunner_Desktop/<br/>Manifest 6 + C++ + WebView2 + WinHTTP Helper"]
    T4["4. macOS 桌面浮窗版 (3.1.0d)<br/>PixelRunner_Macos/<br/>Manifest 6 + ObjC++ + WKWebView + NSURLSession Helper"]
  end

  SSOT --> T1
  SSOT --> T2
  SSOT -->|"esbuild hostAdapter / settingsAdapter"| T3
  SSOT -->|"esbuild 适配 + 复用 Win JS 适配层"| T4
```

| 形态 | 关键入口与目录 | 渲染载体 | 网络出站方式 | 数据持久化 |
| :--- | :--- | :--- | :--- | :--- |
| **标准 UXP 面板** | [`src/host-entry.js`](../PixelRunner/src/host-entry.js) + [`manifest.json`](../PixelRunner/manifest.json) | UXP 内置 `<webview>` (`plugin:/app.html`) | UXP 宿主原生 `fetch` | UXP Host `localStorage` |
| **UXP 混合网络面板** | [`src/host-network-panel-entry.js`](../PixelRunner/src/host-network-panel-entry.js) + [`native/network-addon.cpp`](../PixelRunner/native/network-addon.cpp) | UXP 内置 `<webview>` | `pixelrunner-network.uxpaddon` → 独立子进程 `PixelRunnerNetworkHelper` | UXP Host `localStorage` |
| **Windows 桌面版** | [`PixelRunner_Desktop/src/host/main.js`](../PixelRunner_Desktop/src/host/main.js) + [`native/`](../PixelRunner_Desktop/native) | 独立 STA 线程 **WebView2** 无边框浮窗 (`https://pixelrunner.local`) | 匿名管道 IPC → `PixelRunnerNetworkHelper.exe` (WinHTTP HTTP + WS) | `%APPDATA%\PixelRunnerDesktop\data.v1.dat` (Windows **DPAPI** 加密 + `.bak` 原子替换) |
| **macOS 桌面版** | [`PixelRunner_Macos/src/host/main.js`](../PixelRunner_Macos/src/host/main.js) + [`native/`](../PixelRunner_Macos/native) | Cocoa 无边框浮窗 **WKWebView** (`pixelrunner://local`) | 私有 Unix socketpair → `PixelRunnerNetworkHelper` (NSURLSession HTTP + WS) | `~/Library/Application Support/PixelRunnerDesktop/` (**AES-256-CBC + HMAC-SHA256**，密钥存 macOS Keychain) |

> [!TIP]
> **巧妙的零侵入复用设计（见 [`PixelRunner_Desktop/scripts/build.mjs`](../PixelRunner_Desktop/scripts/build.mjs)）**：
> - **宿主复用**：构建时通过 `esbuild` `onLoad` 钩子截断原版 [`src/host/main.js`](../PixelRunner/src/host/main.js) 的 `mountWebView()`，导出 `handleBridgeRequest`，并将存储锚点 `localStorage` 无缝替换为 `getDesktopStorage()`。
> - **前端复用**：在 `app.html` 中于 `core.bundle.js` 之前注入 [`native-bridge.js`](../PixelRunner_Desktop/src/renderer/native-bridge.js)，将 `window.uxpHost.postMessage` 代理到 WebView2 (`window.chrome.webview`) 或 WKWebView，并动态织入 CSP 与 30px 自定义标题栏。前端业务代码几乎零感知端差异。

---

### 1.2 三包分离构建体系（Triple-Bundle Strategy）

构建脚本 [`PixelRunner/scripts/build.mjs`](../PixelRunner/scripts/build.mjs) 将源码打包为 3 个 IIFE Bundle，职责边界非常清晰：

1. **`dist/host.bundle.js`**（UXP Host 域）：
   - 入口：[`src/host-entry.js`](../PixelRunner/src/host-entry.js)（或混合网络版 [`src/host-network-panel-entry.js`](../PixelRunner/src/host-network-panel-entry.js)）。
   - 负责所有特权操作：Photoshop `batchPlay` / `imaging` API、本地文件系统读写、所有云端/本地 HTTP 与 WebSocket 通信、Host 侧授权强校验、存储读写。
2. **`dist/core.bundle.js`**（WebView 域 — 核心产品层，先加载）：
   - 入口：[`src/webview-core-entry.js`](../PixelRunner/src/webview-core-entry.js)。
   - 包含核心算法与差异化业务逻辑：实时辉光（WebGL + CPU）、对齐校色（WebGL 对齐与预览）、空间特效、镜头与后期（Canvas/WebGL）、不规则选区蒙版引擎、比例偏移修正、AI 工作台编排器 [`workspace.js`](../PixelRunner/src/webview/workspace.js)、AI 提示词优化 [`ai-optimize.js`](../PixelRunner/src/webview/ai-optimize.js)。
   - **安全设计**：发布模式（`--release --obfuscate`）仅对 `core.bundle.js` 做代码混淆硬化，保持 UXP Host 胶水与协议层纯净兼容。
3. **`dist/app.bundle.js`**（WebView 域 — 应用框架与 UI 层，后加载）：
   - 入口：[`src/webview-entry.js`](../PixelRunner/src/webview-entry.js)。
   - 包含无框架（Vanilla JS + 模块注册表 `window.PixelRunnerModules`）的运行底座：i18n、RPC 通信 [`runtime.js`](../PixelRunner/src/webview/runtime.js)、全局状态树 [`state.js`](../PixelRunner/src/webview/state.js)、UI 交互、应用管理与发现广场、图形化效果库、ComfyUI 面板、结果画廊、提示词/资料包/快捷入口、切图工具、提示音、主题与设置、启动编排 [`main.js`](../PixelRunner/src/webview/main.js)。

---

### 1.3 双域 RPC 通信与防阻塞调度架构

WebView 无法直接调用 Photoshop DOM 或突破跨域/防火墙，因此所有能力均通过 **请求-响应异步 RPC 协议**（`{ id, method, args }` ↔ `{ id, result, error }`）经由 [`src/webview/runtime.js`](../PixelRunner/src/webview/runtime.js) 发送到 [`src/host/main.js`](../PixelRunner/src/host/main.js) 的统一分发器 `handleBridgeRequest`。

```mermaid
sequenceDiagram
  autonumber
  participant UI as WebView (runtime.js / workspace.js)
  participant Bridge as Host Router (host/main.js)
  participant Auth as License Enforcer (license-enforcement.js)
  participant PSQ as PS 优先级串行队列 (PHOTOSHOP_BRIDGE_PRIORITY)
  participant Net as Native Network Helper (独立子进程)
  participant PS as Photoshop UXP API (imaging / batchPlay)

  UI->>Bridge: postMessage({ id, method, args })
  Bridge->>Auth: assertBridgeRequest(message)
  alt 未授权访问付费能力
    Auth-->>Bridge: throw LicenseFeatureError
    Bridge-->>UI: { id, error: LICENSE_REQUIRED }
  else 校验通过
    alt 云端 / ComfyUI 请求 (runninghub.* / thirdParty.* / comfyui.*)
      Bridge->>Net: globalThis.fetch / WebSocket (IPC 管道)
      Net-->>Bridge: HTTP / WS 响应
    else Photoshop 文档操作 (photoshop.*)
      Note over Bridge,PSQ: 下载图片在队列外并行；仅 PS 临界区入队串行
      Bridge->>PSQ: enqueue (CAPTURE=100 > DOC_INFO=80 > STD=60 > PLACE=30 > BLEND=20)
      PSQ->>PS: executeAsModal / imaging / batchPlay
      PS-->>PSQ: 图层/像素结果
      PSQ-->>Bridge: 释放队列并调度下一任务
    end
    Bridge-->>UI: postMessage({ id, result })
  end
```

**Host 层的 4 个关键工程护栏**：
1. **来源白名单校验**（[`src/host/main.js#L648-L651`](../PixelRunner/src/host/main.js#L648-L651)）：仅放行 `plugin:` / `file:` / `uxp:` 来源消息，防止远程内容触碰 Host 桥接。
2. **Photoshop 优先级串行队列**（[`src/host/main.js#L90-L179`](../PixelRunner/src/host/main.js#L90-L179)）：Photoshop `executeAsModal` 同一时刻只允许一个模态操作。队列按优先级 `CAPTURE (100) > DOCUMENT_INFO (80) > STANDARD (60) > PLACEMENT (30) > BLEND_MATCH (20)` 串行排程，而远端返图下载在队列外并发执行，保证用户主动截选区不会被后台回贴卡死。
3. **回贴任务幂等去重**（[`src/host/main.js#L196-L222`](../PixelRunner/src/host/main.js#L196-L222)）：WebView 超时不会中止 Host 正在进行的回贴，重试请求通过 `task:<taskId>` 复用到同一个 in-flight/已完成的 Promise（5 分钟 TTL），避免重复回贴多个图层。
4. **独立子进程联网代理**（[`PixelRunner_Desktop/src/host/native-fetch.js`](../PixelRunner_Desktop/src/host/native-fetch.js)）：覆写 Host 的 `globalThis.fetch / FormData / Blob / Headers / WebSocket`，通过私有匿名管道（Win）/ Unix socketpair（Mac）将请求交给 `PixelRunnerNetworkHelper` 子进程发出；同时在跨源 30x 重定向时自动剥离 `Authorization`、`Cookie`、`x-api-key` 防止凭证泄露。

---

### 1.4 核心代码规模与模块职责地图

源码重心高度集中在 **AI 工作台编排、PS 像素桥接与对齐校色、ComfyUI 工作流解析、本地 GPU/CPU 特效引擎** 四大核心模块：

| 层级 | 核心文件（按体量） | 代码量 | 核心职责 |
| :--- | :--- | :---: | :--- |
| **PS 桥接与本地工具 (Host)** | [`host/photoshop/blend-match.js`](../PixelRunner/src/host/photoshop/blend-match.js) | 7,147 行 | AI 返图与底图的几何配准、色温/明度/色彩统计匹配、边缘过渡融合与缓存计划 |
| | [`host/photoshop/tool-actions.js`](../PixelRunner/src/host/photoshop/tool-actions.js) | 3,477 行 | 观察层（4 类）、中性灰、双曲线 D&B、高低频、细节迁移、局部锐化、滤镜/盖印与辉光图层回写 |
| | [`host/photoshop/service.js`](../PixelRunner/src/host/photoshop/service.js) | 2,463 行 | 文档/选区/不规则选区快照捕获、PNG 底层 chunk 与 Alpha 边界解析/四角锚定、多来源回贴定位 |
| | [`host/photoshop/pixel-capture.js`](../PixelRunner/src/host/photoshop/pixel-capture.js) | 183 行 | sRGB 8-bit 像素提取、非 8-bit/非 RGB 文档临时副本转换兜底 |
| **AI 引擎后端适配 (Host)** | [`host/runninghub.js`](../PixelRunner/src/host/runninghub.js) + [`runninghub-parser.js`](../PixelRunner/src/host/runninghub-parser.js) + [`runninghub-discovery.js`](../PixelRunner/src/host/runninghub-discovery.js) | 3,846 行 | RunningHub 国内/国际双区适配、应用 URL/ID 动态解析、广场与作者应用免 Key 发现、上传/提交/轮询/WS 步骤进度/扣费估算 |
| | [`host/comfyui.js`](../PixelRunner/src/host/comfyui.js) + [`shared/comfyui-workflow.js`](../PixelRunner/src/shared/comfyui-workflow.js) | 4,530 行 | ComfyUI 直连、工作流 JSON/PNG 元数据解析、Graph→API Prompt 编译、图片指纹去重上传、WebSocket 实时预览与节点进度 |
| | [`host/third-party-gemini.js`](../PixelRunner/src/host/third-party-gemini.js) + [`shared/gemini-config.js`](../PixelRunner/src/shared/gemini-config.js) | 2,135 行 | 兼容 Gemini / OpenAI Image / NewAPI（阿吉、墨墨含 Midjourney、麦光、自定义）协议适配与余额/模型探测 |
| | [`host/third-party-grs.js`](../PixelRunner/src/host/third-party-grs.js) + [`shared/grs-config.js`](../PixelRunner/src/shared/grs-config.js) | 1,384 行 | GRS 国内/国际双节点（GPT-Image / Nano-Banana / Chat）图像生成、SSE 解析与提示词优化 |
| **工作台编排与资产 (WebView)** | [`webview/workspace.js`](../PixelRunner/src/webview/workspace.js) | 6,741 行 | **业务总控中枢**：动态表单渲染、选区捕图、并发/本地排队、`×1~×4` 抽卡、任务状态机、错误诊断、自动回贴重试与细节迁移编排 |
| | [`webview/third-party-effects.js`](../PixelRunner/src/webview/third-party-effects.js) + [`third-party-effect-catalog.js`](../PixelRunner/src/webview/third-party-effect-catalog.js) | 5,019 行 | 跨引擎 17 大类 124 项图形化效果预设库、中英/拼音首字母搜索、参数滑块→提示词实时编译与参数记忆 |
| | [`webview/comfyui.js`](../PixelRunner/src/webview/comfyui.js) | 2,985 行 | ComfyUI 动态节点表单、关键/全部节点过滤、拖拽排序、随机种子策略、PSCT v2 兼容、系统显存控制 |
| | [`webview/settings.js`](../PixelRunner/src/webview/settings.js) + [`templates.js`](../PixelRunner/src/webview/templates.js) + [`apps.js`](../PixelRunner/src/webview/apps.js) + [`result-gallery.js`](../PixelRunner/src/webview/result-gallery.js) | 7,605 行 | 多 API 档案、资料包导入导出（双区合并）、提示词历史/收藏/组合写入、应用管理、卷帘/空格原图对比画廊 |
| **本地特效渲染引擎 (WebView)** | `webview/glow/*` (含 WebGL + CPU) | ~3,500 行 | 多级金字塔模糊、高光隔离保护（肤色/纯白/暗部）、星芒/变形宽银幕光晕预览与合成 |
| | [`webview/blend-match.js`](../PixelRunner/src/webview/blend-match.js) + `blend-match/gpu/*` | 4,491 行 | WebGL 硬件加速对齐辅助 + 实时融合预览调参面板 |
| | [`webview/space-fx.js`](../PixelRunner/src/webview/space-fx.js) | 2,099 行 | 热浪/气流/刀光位移场生成、手绘路径/中心点交互、滚轮缩放预览 |
| | [`webview/post-fx.js`](../PixelRunner/src/webview/post-fx.js) + `post-fx/*` | 2,116 行 | 自然胶片（光晕/颗粒）、CRT、像素化、风切拖影、破碎（4000px 预览 + 原尺寸应用） |

---

## 二、业务逻辑建构（Business Logic Architecture）

PixelRunner 的核心业务围绕 **三大顶层工作视图**（`工作台 Workspace` / `工具箱 Tools` / `设置 Settings`）展开，其中最核心的业务闭环是 **「从 Photoshop 画布出发，经多 AI 引擎生成，再精准融合回贴到 Photoshop」** 的端到端修图流水线。

### 2.1 AI 修图全链路业务闭环

```mermaid
flowchart LR
  subgraph S1["1. 图像与选区捕获"]
    A1["PS 整图 / 矩形选区"]
    A2["不规则选区模式<br/>上下文扩展 + 蒙版膨胀 + 3-pass 羽化"]
    A3["本地图 / 画廊结果复用"]
  end

  subgraph S2["2. 参数与提示词构建"]
    B1["动态表单 / 快捷入口"]
    B2["124项图形化效果库<br/>控件参数 → 提示词编译"]
    B3["提示词预设 / 历史 / AI 优化"]
    B4["比例偏移修正<br/>边缘延展 Pad 为 1:1 正方形"]
  end

  subgraph S3["3. 调度与多引擎执行"]
    C1["批次抽卡 ×1~×4<br/>+ 并发控制 / 本地排队"]
    C2["RunningHub 双区<br/>(WebApp + Plus 48G)"]
    C3["第三方 API<br/>(GRS / NewAPI / Gemini / MJ)"]
    C4["本地 / 局域网 ComfyUI<br/>(Workflow + WS 实时预览)"]
  end

  subgraph S4["4. 结果对比与精准回贴"]
    D1["任务卡片左文右缩略图<br/>+ 卷帘/空格原图对比画廊"]
    D2["比例偏移逆裁剪<br/>+ 不规则蒙版羽化合成"]
    D3["自动回贴 / 手动回贴<br/>(文档 ID 校验 + 失败自动重试)"]
    D4["可选后置流水线:<br/>① 自动对齐与校色<br/>② 自动细节迁移"]
  end

  S1 --> S2 --> S3 --> S4
  C1 --> C2 & C3 & C4
  C2 & C3 & C4 --> D1 --> D2 --> D3 --> D4
```

### 2.2 关键业务子系统拆解

#### 1. 三大 AI 引擎抽象与差异化业务流

工作台通过 `state.workspaceMode` 与统一任务记录结构，将 3 类完全异构的 AI 后端收口到同一套任务队列、状态卡片、画廊与回贴管道中：

- **RunningHub 引擎**（[`host/runninghub.js`](../PixelRunner/src/host/runninghub.js) + [`host/runninghub-parser.js`](../PixelRunner/src/host/runninghub-parser.js)）：
  - **双区完全隔离**：国内版（`.cn`）与国际版（`.ai`）独立保存 API Key、API 档案、应用列表、默认 AI 优化应用 ID 与邀请码配置。
  - **应用解析与发现广场**：支持粘贴应用 ID/URL 自动解析 ComfyUI 节点动态表单；内置 [`app-discovery.js`](../PixelRunner/src/webview/app-discovery.js) 浏览作者精选与 RunningHub 广场，支持**免 Key 检测输入类型**与过滤视频类应用。
  - **进度与计费隐私边界**（详见 [`docs/runninghub-progress-privacy.md`](../PixelRunner/docs/runninghub-progress-privacy.md)）：WebSocket 仅用于观察实时步骤，**终态权威严格以 REST 轮询为准**；无有效步骤时不伪造估算百分比。扣费优先展示平台结算，无法直接获取时通过 [`runninghub-balance.js`](../PixelRunner/src/host/runninghub-balance.js) 余额窗口差估算（并发重叠窗口存在多笔未知费用时不胡乱归属，提供「查扣费」复查）。
- **第三方大模型 API 引擎**（[`host/third-party-grs.js`](../PixelRunner/src/host/third-party-grs.js) + [`host/third-party-gemini.js`](../PixelRunner/src/host/third-party-gemini.js)）：
  - **多渠道与多协议统一**：支持 **GRS**（国内/国际双节点，支持 `gpt-image`、`nano-banana` 等接口及 SSE 流解析）与 **NewAPI / Gemini 家族**（预置阿吉 Aji、墨墨 Momo 含 Midjourney Imagine/Task 轮询、麦光 Maiguang、自定义 NewAPI 根地址），自动探测并按图像/对话模型分类。
  - **跨引擎图形化效果预设库**（[`webview/third-party-effects.js`](../PixelRunner/src/webview/third-party-effects.js)）：内置 **17 大类 124 项**专业修图/创意模板，以滑块、芯片、开关驱动结构化提示词编译器，支持中/英/拼音首字母模糊搜索、收藏置顶、参数自动记忆，以及手动微调后 `manualOverride` 保护，并已向 RunningHub 与 ComfyUI 文本节点全面开放。
- **ComfyUI 本地/局域网桥接引擎**（[`webview/comfyui.js`](../PixelRunner/src/webview/comfyui.js) + [`shared/comfyui-workflow.js`](../PixelRunner/src/shared/comfyui-workflow.js) + [`host/comfyui.js`](../PixelRunner/src/host/comfyui.js)）：
  - **零插件依赖 + 扩展增强**：直连标准 ComfyUI HTTP/WS 接口，自动拉取 `/object_info` 解析任意工作流节点参数，也兼容 PSCT v2 扩展接口；支持导入 `.json` 或从 `.png` 隐写元数据直接提取工作流。
  - **执行优化**：图片按字节指纹缓存上传（5 分钟 TTL，避免重复上传同一张 PS 截屏）；支持关键/全部节点切换、卡片拖拽排序、随机/递增/固定种子控制、WS 实时采样步数与二进制预览图回传、显存释放与队列清理。

#### 2. 选区捕获、比例修正与高精度回贴引擎

这是像素起子作为 **Photoshop 深度集成插件** 最具壁垒的业务链路：

1. **不规则选区与生成式填充管道**（[`webview/selection-mask.js`](../PixelRunner/src/webview/selection-mask.js) + [`host/photoshop/service.js`](../PixelRunner/src/host/photoshop/service.js)）：
   - 捕获套索/魔棒等不规则选区时，在 PS 中创建临时选区通道快照（`PixelRunner GF Snapshot ...`）并提取 8-bit 选区蒙版。
   - 自动按 `max(contextExpansion, maskExpansion + feather + 2)` 向四周扩展捕获上下文图像送给 AI，避免局部重绘丢失环境光影。
   - 回贴前对蒙版执行 **单调队列 O(WH) 形态学膨胀** + **3-pass 盒式模糊** + **arcsin 曲线羽化**（最高支持 `256px`），生成带 Alpha 的羽化层；并且对 PNG 四角全透明像素注入 `alpha=1` 锚点（`buildBoundsAnchoredPng`），防止 Photoshop 置入 PNG 时自动裁切透明边界导致图层错位。
2. **比例偏移修正（Ratio Offset Correction）**（[`webview/ratio-offset-correction.js`](../PixelRunner/src/webview/ratio-offset-correction.js)）：
   - 针对部分 AI 模型处理非 1:1 构图时容易产生拉伸或裁切偏移的问题，在提交前将主图通过**边缘像素拉伸延展**补齐为 1:1 正方形（蒙版图补黑），AI 返图后再按记录的 `offsetX / offsetY / originalWidth / originalHeight` 精准裁回原比例。
3. **返图后置精修双流水线**（[`host/photoshop-bridge.js`](../PixelRunner/src/host/photoshop-bridge.js) + [`workspace.js`](../PixelRunner/src/webview/workspace.js)）：
   - **自动对齐与校色（Blend Match）**：隐藏新回贴图层采集下方原图参考 → 在 WebView/Host 计算仿射/像素级对齐与多通道亮度/色偏映射 → 输出自然融合层。
   - **自动细节迁移（Detail Transfer）**：利用高低频分离原理，提取下方原图高频纹理叠加到当前 AI 图层的低频光影色彩上，并自动继承 AI 图层蒙版、默认输出合成新层，显著缓解 AI 涂抹感。

#### 3. 并发、队列与任务容错状态机

- **并发与本地排队**：支持 1~100 最大并发上限；开启「本地排队」时，新任务进入 `local-queued` 态，待前序云端任务完成后通过 `flushQueuedTasks` 自动逐一放行上传（适配限制并发上传的第三方渠道）。
- **单次抽卡（`×1 ~ ×4`）**：一次性按当前表单快照派生多条独立任务（ComfyUI 自动变体种子），统一汇总至融合任务卡片与 [`result-gallery.js`](../PixelRunner/src/webview/result-gallery.js) 对比画廊。
- **自动回贴退避重试**：若返图时 Photoshop 正处于模态工具/弹窗阻塞状态，识别为可重试阻塞错误（`isAutoPlacementBlockedError`）并按退避策略自动重试，同时允许用户手动暂停/恢复或一键重贴。

#### 4. Photoshop 本地后期工具箱（免费层 vs 离线授权层）

| 分类 | 功能模块 | 计算位置 | 授权要求 |
| :--- | :--- | :--- | :---: |
| **高级实时特效面板** | 实时辉光（Glow Lab）、空间特效（热浪/气流/刀光）、镜头与后期（胶片/CRT/像素/风切/破碎）、对齐与校色（Blend Match） | WebView（WebGL2/WebGL + Canvas/CPU 降级实时预览，确认后回写 PS 图层；Blend Match 结合 Host 统计采样） | **本机离线授权** |
| **免费独立工具** | 社交平台切图（[`image-splitter.js`](../PixelRunner/src/webview/image-splitter.js)） | WebView 切片计算 + Host 目录句柄批量写盘 | 免费 |
| **免费图层辅助（10 项）** | 瑕疵/明暗观察、饱和度观察、偏色观察、溢出观察（支持再次点击显隐切换）、中性灰、双曲线 D&B、绘画藏色（暗部/亮部、珠光、手绘蒙版）、高低频（高斯/中间值/表面模糊）、细节迁移、局部高反差锐化 | Host `batchPlay`（[`tool-actions.js`](../PixelRunner/src/host/photoshop/tool-actions.js)） | 免费 |
| **免费滤镜与合并（6 项）** | 高斯模糊、锐化、高反差保留、内容识别填充、选择并遮住、盖印图层 | Host `batchPlay` / 系统滤镜对话框 | 免费 |

#### 5. 离线密码学授权体系（无硬件指纹、无联网校验）

授权核心位于 [`src/shared/license-core.js`](../PixelRunner/src/shared/license-core.js) 与 [`src/host/license-enforcement.js`](../PixelRunner/src/host/license-enforcement.js)：

- **隐私友好身份**：首次运行使用 `crypto.getRandomValues` 生成 32 字节随机 `installationId`，经 `SHA-512 (tweetnacl)` + Crockford Base32 派生出可读设备代码 `PR2-XXXX-XXXX-XXXX-XXXX-XXXX`，**不采集任何硬件序列号或机器指纹**。
- **Ed25519 非对称离线签名**：激活码前缀 `PRL2`，内含 JSON 载荷（含 `productId`、`deviceCodeHash`、`features` / `entitlement: "product-perpetual"`、`keyId`）与 Ed25519 签名；客户端内置公钥集验证，统一授权策略（一码解锁全部付费工具，兼容历史退役特性字段）。
- **纵深防御**：UI 按钮状态仅作交互提示，真正的门禁在 Host `handleBridgeRequest` 入口由 `hostLicenseEnforcer.assertBridgeRequest(message)` 强制拦截所有受保护的捕获、分析与回贴方法；桌面版还将授权存储纳入加密用户数据并禁止回退到明文浏览器存储。

#### 6. 资产持久化、资料包与跨版本迁移

- **启动容灾恢复**（[`src/webview/main.js#L46-L84`](../PixelRunner/src/webview/main.js#L46-L84)）：每次写盘同步维护脱敏快照 `WORKSPACE_BACKUP`（自动剔除 API Key/Token/WSS URL）；若主数据区为空但存在备份则自动恢复，全新安装则自动注入内置基础资料包。
- **桌面版自动无损迁移原版资料**（[`PixelRunner_Desktop/src/host/persistent-storage.js`](../PixelRunner_Desktop/src/host/persistent-storage.js)）：首次启动通过原生 LevelDB/Snappy 只读解析器（`native/legacy-storage.cpp`）读取原版 `com.tsune.pixelrunner` 的 UXP 存储，按“桌面版修改优先、API 档案按密钥+区域去重、不复制原版授权身份（仅在当前未激活且原版有效时继承）”的规则安全合并，并保留 `.bak` 损坏自动回滚机制。
- **个性化与双语**：6 套界面风格 × 8 套配色 + 自定义背景图；[`src/locales/`](../PixelRunner/src/locales) 覆盖 `zh-CN` / `en` 六大命名空间（连同 Photoshop 新建图层名与日志同步切换）；提示音支持内置音效与自定义本地音效文件夹。

---

## 三、质量保障与一键发布流水线

- **37 项自动化测试**（见 [`PixelRunner/package.json`](../PixelRunner/package.json#L17)）：覆盖发布兼容、离线授权与签发器、资料包兼容、不规则选区蒙版、比例偏移修正、RunningHub 账号/计费/进度/发现广场、GRS/Gemini/ComfyUI 桥接、Blend Match、Glow、Post FX、Space FX、高低频与观察层、桌面版原生加密/网络/安装器测试等。
- **全版本一键构建发布**（[`scripts/release-all.mjs`](../scripts/release-all.mjs)）：统一同步 4 处版本号 → 构建并校验 `dist` → 跑核心回归 → 依次产出 5 份本地产物（标准 UXP 版、Hybrid Network Windows 版、Windows 桌面版及中文别名包、macOS 源码交付包）→ 可选提交推送至 GitHub 并配合 [`.github/workflows/build-macos.yml`](../.github/workflows/build-macos.yml) 云端编译 macOS 双架构包。
