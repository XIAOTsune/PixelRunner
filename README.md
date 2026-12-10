# 像素起子

<p align="center">
  <img src="PixelRunner/icons/icon.png" width="112" height="112" alt="像素起子图标" />
</p>

<h3 align="center">Photoshop 里的 AI 修图工作台</h3>

<p align="center">
  把云端 AI 工作流、第三方大模型图形化效果预设、局部选区生成和高频后期工具放进熟悉的 Photoshop 工作台。
  <br />从选区捕获、云端生成到自动对齐校色回贴，留在同一条修图流程里完成。
</p>

<p align="center">
  <a href="https://github.com/XIAOTsune/PixelRunner/releases"><img alt="仓库版本" src="https://img.shields.io/badge/source-3.1.0-2f855a?style=flat-square"></a>
  <a href="https://github.com/XIAOTsune/PixelRunner/blob/main/LICENSE"><img alt="许可证" src="https://img.shields.io/badge/license-GPL--3.0--only-2563eb?style=flat-square"></a>
  <img alt="Photoshop" src="https://img.shields.io/badge/Photoshop-26.0%2B-31a8ff?style=flat-square">
  <img alt="Adobe UXP" src="https://img.shields.io/badge/Adobe%20UXP-Manifest%205%20%2F%206-ff61f6?style=flat-square">
  <img alt="Bilingual" src="https://img.shields.io/badge/i18n-%E4%B8%AD%E6%96%87%20%2F%20English-0d9488?style=flat-square">
</p>

<p align="center">
  <a href="https://github.com/XIAOTsune/PixelRunner/releases">下载插件</a> ·
  <a href="PixelRunner/pages/runninghub-guide.html">使用指南</a> ·
  <a href="#功能一览">功能一览</a> ·
  <a href="#桌面版与独立联网">桌面版与独立联网</a> ·
  <a href="#开发与构建">开发与构建</a>
</p>

---

像素起子已演进为覆盖 **RunningHub 工作流（含内置应用发现广场）**、**本地/局域网 ComfyUI 桥接**、**第三方 API 与跨引擎 124 项图形化效果预设库**、**运行栏高频开关前置与融合式任务返图对比**、**不规则选区与自动对齐校色/细节迁移**、**本地后期工具箱**、**个性化主题与自定义提示音** 的 Photoshop AI 修图工作台，提供使用 Photoshop 宿主网络的 **UXP 通用停靠面板** 及自带独立联网助手的 **Windows / macOS 原生桌面浮窗版（`3.1.0d`）**。

## 功能一览

| AI 工作流与第三方 API | Photoshop 本地工具箱 | 资产管理与体验 |
| --- | --- | --- |
| RunningHub 国内版与国际版分区支持 | 不规则选区捕获、上下文扩展与羽化回贴 | 6 套界面风格 × 8 套配色与自定义背景图 |
| 内置应用发现广场（作者精选 / 广场搜索 / 一键添加） | AI 返图自动对齐与校色（支持返图后自动执行） | 简体中文 / English 双语（含图层名与日志） |
| GRS、阿吉 Aji、墨墨 Momo、麦光 Maiguang、自定义 NewAPI | 实时辉光、空间特效、镜头与后期 | 提示音设置弹窗（音量/静音/试听/自定义音效目录） |
| 第三方 API 专属「效果预设库」（17 大类 · 124 项图形化调参） | 观察层、中性灰、高低频、滤镜修复与盖印 | 分类提示词预设、收藏、组合写入与最近 30 条历史 |
| 并发控制、本地排队、比例偏移修正、Plus 模式与步骤进度 | 社交平台切图（免费工具，本地图/当前文档） | 资料包导入导出（双区分区备份）与一键快捷入口 |

### AI 工作区与图形化效果库

- **RunningHub 集成**：支持从插件内置的 **发现应用** 广场（作者主页精选与 RunningHub 广场，支持免 Key 检测输入类型、隐藏视频类）一键添加应用，也可粘贴应用 ID 或详情页链接解析并自动生成动态表单。
- **ComfyUI 桥接（V3.0.0 新增）**：直连本地或局域网 ComfyUI 服务，自动同步工作流与节点定义，也支持直接导入 `.json` 工作流或带工作流元数据的 `.png` 原图；支持关键/全部节点切换、拖拽排序、WebSocket 实时节点与采样步数进度、自动抓取 PS 选区/不规则蒙版及结果图库回贴。
- **第三方 API 多渠道**：支持 **GRS**（国内直连 / 国际节点）与兼容 Gemini 的 **NewAPI**（内置 **阿吉 Aji**、**墨墨 Momo** 含 Midjourney Imagine、**麦光 Maiguang** 以及 **自定义 NewAPI 根地址**），各渠道独立保存 API Key 与模型列表。
- **跨引擎图形化效果预设库（V3.1.0 升级）**：内置 **17 大类、124 项**可视化修图与创意效果预设（覆盖面部、头发、身形、服装、配饰、光影、背景、电商、去杂、特效等），现已向第三方 API、RunningHub 提示词与 ComfyUI 文本节点全面开放；支持九宫格大图标与列表视图切换、中/英/拼音首字母模糊搜索、收藏置顶、专注单项滑块/芯片/开关精准调参、参数自动记忆以及查看/微调编译后的最终提示词。
- **运行栏高频开关前置与融合任务对比（V3.1.0 新增）**：在运行按钮正上方集成 **不规则选区**（支持最高 `256px` 大图羽化与快捷档位）、**自动回贴 / 仅进画廊**、**对齐校色**、**细节迁移**（自动继承 AI 图层蒙版并默认合成新层）、**`×1~×4` 单次抽卡** 与次级快捷浮层；任务卡片采用**左文右缩略图**紧凑融合布局，点击缩略图直接打开大图卷帘对比 / 按住空格看原图弹窗，并可一键贴回原选区。
- **运行控制与诊断**：支持并发上限、**本地排队**（逐个自动上传）、**比例偏移修正**（强制 1:1 运行并裁回原比例）、**Plus 模式**（48G 显存）、任务取消与中文错误码诊断。RunningHub 费用优先展示平台结算，可独立归属的余额差标为「估算」并支持点击「查扣费」复查；步骤进度仅在收到有效实时数据时展示，不估算百分比。
- **AI 优化提示词**：可调用已配置的文字模型结合参考图优化提示词，确认后替换或追加到输入区。

### Photoshop 工具箱

| 工具 | 说明 |
| --- | --- |
| 不规则选区模式 | 捕获套索/魔棒等不规则选区轮廓，自动扩展上下文像素生成，回贴时按扩展与羽化平滑融合 |
| 对齐与校色 | 采样原图参考，自动匹配 AI 返图的像素对齐、明度色彩与边缘过渡；支持「AI 返图后立即对齐与校色」 |
| 实时辉光 | 实时预览高光辉光、阈值、半径、柔焦与星芒，确认后输出独立结果层 |
| 空间特效 | 本地生成热浪、气流、刀光等空间扭曲位移效果，支持点击定中心、滚轮缩放预览 |
| 镜头与后期 | 提供自然胶片、CRT、像素化、风切拖影与破碎，支持最长边 4000px 预览并按原尺寸输出 |
| 社交平台切图 | 免费工具，支持本地图片或当前 Photoshop 文档按常见平台比例批量切分导出 JPG / PNG |
| 图层辅助与滤镜修复 | 免费工具，一键创建黑白/饱和度观察层、中性灰、高低频，以及高斯模糊、锐化、高反差保留、内容识别填充、选择并遮住、盖印图层 |

实时辉光、空间特效、镜头与后期、对齐与校色需要本机离线授权（不读取硬件序列号，可在设置 → 授权与设备中查看）；社交平台切图与其余 Photoshop 原生辅助操作免费且不依赖云端 AI 账号。

### 提示词、提示音、主题与资料包

- **提示词资产**：分类预设支持收藏与多段组合写入，最近 30 条成功提示词自动存入历史记录；**快捷入口**可打包应用与全部非图片参数，框选后一键开跑。
- **资料包备份**：一次性导出/导入双区应用、提示词分类与预设、快捷入口，按“区域 + 名称”独立合并，兼容旧版资料包。
- **提示音弹窗与自定义音效（V3.0.0 升级）**：左键点击顶部喇叭图标打开设置弹窗，支持音量滑块、静音、试听与音效切换（默认全新 `提示音 - 叮`，保留经典提示音）；点击「自定义音效 · 打开文件夹」即可放入自己的 `mp3 / wav / ogg / m4a / aac / flac / webm` 音频并刷新选用。
- **外观与双语**：提供 **6 套界面风格**（简洁商务、平面风、像素风、赛博朋克、玻璃风、奶油风）× **8 套配色方案**自由组合，支持上传自定义背景照片与不透明度调节；支持 **简体中文 / English** 实时切换。

## 使用流程

```text
打开 Photoshop 并加载像素起子（停靠面板或桌面浮窗）
                      ↓
选择 RunningHub 应用（支持内置发现广场）或 第三方 API（支持图形化效果库）
                      ↓
捕获当前整图 / 矩形选区 / 不规则选区
                      ↓
填写参数或通过效果预设滑块调参并提交
                      ↓
实时跟踪任务状态、步数进度与结算诊断
                      ↓
返图自动回贴 Photoshop（可选自动对齐与校色），继续后期精修
```

## 桌面版与独立联网

仓库当前源码版本为 `3.1.0`（桌面版为 `3.1.0d`），提供以下构建形态：

| 形态 | 目录 / 产物 | 说明 |
| --- | --- | --- |
| UXP 通用版停靠面板 | `PixelRunner/release/像素起子V<版本>.zip`（云端名 `PixelRunner-UXP-<版本>.zip`） | Manifest 5，通过 Photoshop UXP 的 HTTP、图片下载和 WebSocket 环境联网，通过 UXP Developer Tool 加载 |
| UXP Hybrid 验证面板 | `PixelRunner/release/像素起子V<版本>-Hybrid-Network.zip` | 单独选择构建的 Manifest 6 验证包，HTTP 优先使用 helper、助手无法启动时可回退，WebSocket 使用 UXP；不作为通用正式版或在线更新产物 |
| Windows 桌面浮窗版 | [PixelRunner_Desktop](PixelRunner_Desktop/README.md) (`3.1.0d`) | UXP Hybrid + C++ + WebView2 独立浮窗，一键脚本安装，无需 UXP Developer Tool |
| macOS 桌面浮窗版 | [PixelRunner_Macos](PixelRunner_Macos/README.md) (`3.1.0d`) | UXP Hybrid + Objective-C++ + Cocoa/WKWebView（提供 Mac 构建源码包） |

**UXP 通用正式版：** HTTP/HTTPS、结果图片下载和 RunningHub / ComfyUI WebSocket 使用 Photoshop UXP 宿主提供的网络环境。正式包保留源 Manifest 5 的 `network.domains: "all"` 权限，不包含原生联网 addon 或 `PixelRunnerNetworkHelper`，需要允许 Photoshop 联网。

**Windows / macOS 桌面版：** 任务 API、结果图片下载和实时进度 WebSocket 通过各自的独立子进程 `PixelRunnerNetworkHelper` 发出。桌面入口使用 `preferHelper`，助手不可用时报告错误，不回退到 Photoshop 网络。严格出站白名单环境需放行安装目录中的 helper；桌面版的独立联网机制不适用于通用 UXP 正式版。

## 安装

### 使用发布包

已发布压缩包版本以 [GitHub Releases](https://github.com/XIAOTsune/PixelRunner/releases) 页面为准：

- **Windows 桌面浮窗版（推荐）**：下载 `PixelRunner-Desktop-3.1.0d-Windows.zip` 解压后，右键以管理员身份运行安装脚本即可，详见 [Windows 桌面版说明](PixelRunner_Desktop/README.md)。
- **UXP 停靠面板**：
  1. 下载并解压插件压缩包。
  2. 打开 Adobe UXP Developer Tool，选择 **Add Plugin** 载入根目录的 `manifest.json`，点击 **Load**。
  3. 在 Photoshop 的 **增效工具 / Plugins → 像素起子** 中打开面板。
  4. 在设置中配置 RunningHub 或第三方 API 后即可使用。

### 从源码构建

需要 Adobe Photoshop 26.0+、Adobe UXP Developer Tool、Node.js 18+（桌面版原生构建需 Node.js 24）和 npm。

```bash
git clone https://github.com/XIAOTsune/PixelRunner.git
cd PixelRunner/PixelRunner
npm install
npm run build
```

然后在 UXP Developer Tool 中载入 `PixelRunner/manifest.json`。

## 服务与数据

- RunningHub 国内版与国际版是独立配置；API Key、应用和任务区域按所选站点分别处理。
- API Key 仅保存在本机存储中（桌面版使用本机用户级加密独立存放）。提交云端任务时，仅将当前任务所需的图片和参数发送到你配置的服务，无项目中转服务器。
- RunningHub 账户积分来自 `remainPoint`。任务卡片可用「查扣费」重新查询原任务。并发任务共享一段余额变化且有多笔未知费用时，卡片保留平台未返回扣费的状态。
- 实时进度只显示有效的当前步骤数据；没有可用进度时显示不定进度，不估算总百分比或剩余时间。

详细说明：[像素起子 V3.1.0 使用指南](PixelRunner/pages/runninghub-guide.html) · [区域与账户字段](PixelRunner/docs/runninghub-regions.md) · [进度与隐私边界](PixelRunner/docs/runninghub-progress-privacy.md)

## 开发与构建

在 `PixelRunner/` 目录运行：

```bash
npm install
npm run build                 # 构建 UXP 插件 bundle
npm run build:watch           # 监听源码并持续构建
npm test                      # 运行完整 38 项自动化测试
npm run package:test          # 构建测试包
npm run package:release       # 运行测试并构建 Manifest 5 通用正式包
npm run package:network-panel # 显式构建独立命名的 Hybrid 验证包
```

通用开发版和正式版均使用 `src/host-entry.js` 与源 Manifest 5；`package:release`、`release-all` 和 release workflow 显式选择 `--flavor standard`，不会随构建平台切换。`src/host-network-panel-entry.js` 仅用于显式选择 `--flavor hybrid`（兼容旧参数 `--network-panel`）的验证包；`--native-dir` 也仅允许用于该验证包，不能切换通用正式包。两种 flavor 的目录与 ZIP 名称隔离，Hybrid 不替代 `PixelRunner-UXP-*.zip`。界面入口为 `src/webview-entry.js`，Photoshop 与服务桥接位于 `src/host/`，界面和工作区功能位于 `src/webview/`，中英双语词条位于 `src/locales/`。`dist/` 为构建产物，不直接编辑。

## RunningHub 合作

<p align="center">
  <a href="https://www.runninghub.ai/call-api?source=github">
    <img src="runninghub合作/logo1.png" width="150" alt="RunningHub Logo" />
  </a>
</p>

## 赞助支持 · SPONSOR

### RunningHub API

Access 400+ leading AI models via API — Seedance, Kling, MiniMax, Nano Banana, Veo, and more — at highly competitive prices.

- High-Concurrency Support
- Free API Testing
- End-to-End Encryption

RunningHub 为本项目提供 AI 能力支持。

### Seedance 2.5（720p）在线工具低至 ¥0.15/秒

Seedance 满血版 API 接入，在线工具 **Seedance 2.5（720p）低至 ¥0.15/秒**，节省 60%-80% 成本。

- 超稳定高并发高折扣，随用随充、按需弹性付费，不捆绑、不排队、不抽卡
- 无限画布、ComfyUI、Agent 等在线工具，支持从剧本到成片的全链路制作
- 一站式接入 LLM API、多模态 API、工作流 API、AI 应用
- 400+ 主流模型，支持国际版权限，8000+ 版本任选
- 数千家企业信赖，500 万 C 端月活验证

<p align="center">
  <a href="https://www.runninghub.ai/call-api?source=github"><strong>Test the API for Free · 免费测试 API</strong></a>
  <br />
  <strong>RunningHub 折扣获取与免费测试联系：</strong>
  <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>
</p>

<p align="center">
  本项目由 <a href="https://www.runninghub.ai/call-api?source=github">RunningHub</a> 提供支持 · 单一接口直连 400+ 主流大模型 · 免费测试
</p>

## 常见问题

### 像素起子是独立软件吗？

不是。它是 Photoshop UXP 插件（原版停靠面板或 Windows/macOS 桌面浮窗版），需配合 Photoshop 26.0+ 运行。

### 使用插件必须有 RunningHub 账号吗？

不需要。只有 RunningHub 工作流需要 RunningHub API Key；第三方 AI 任务可使用 GRS、阿吉、墨墨、麦光或自定义 NewAPI；Photoshop 本地工具箱与切图功能完全不依赖在线 AI 账号。

### Photoshop 被防火墙禁网了还能用插件吗？

Windows / macOS **桌面浮窗版**可以：任务请求、结果下载与实时进度连接由独立联网助手 `PixelRunnerNetworkHelper` 发出，需要允许该助手联网。**UXP 通用正式版**使用 Photoshop UXP 网络，需要允许 Photoshop 出站联网；禁止 Photoshop 联网会影响其云端功能。

### API Key 会上传到项目服务器吗？

不会。插件没有项目自有中转服务器。API Key 仅保存在本机存储，用于直接请求你配置的服务。

### 插件为什么需要 Photoshop 26.0 以上版本？

当前 UXP manifest 声明的最低 Photoshop 版本为 26.0.0。

## 许可证

像素起子以 [GNU General Public License v3.0](LICENSE) 开源（`GPL-3.0-only`）。

Copyright 2026 XIAOTsune
