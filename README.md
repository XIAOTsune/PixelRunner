<p align="center">
  <img src="PixelRunner/icons/icon.png" width="88" height="88" alt="像素起子像素风头像" />
</p>

<h1 align="center">像素起子</h1>

<p align="center">
  <strong>把 AI 修图工作台，带进 Photoshop。</strong><br />
  从选区、云端生成到自动回贴与本地精修，留在熟悉的 Photoshop 流程里完成。
</p>

<p align="center">
  <a href="https://github.com/XIAOTsune/PixelRunner/releases"><img src="https://img.shields.io/github/v/release/XIAOTsune/PixelRunner?display_name=tag&style=flat-square&color=6d8f54" alt="最新发布版本" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--only-526c82?style=flat-square" alt="GPL 3.0 only 许可证" /></a>
  <img src="https://img.shields.io/badge/Photoshop-26.0%2B-386b9a?style=flat-square" alt="需要 Photoshop 26.0 或更高版本" />
  <img src="https://img.shields.io/badge/language-简体中文%20%2F%20English-927392?style=flat-square" alt="简体中文和英文界面" />
</p>

<p align="center">
  <a href="https://github.com/XIAOTsune/PixelRunner/releases"><strong>下载最新版本</strong></a>
  &nbsp; · &nbsp;
  <a href="#快速安装">快速安装</a>
  &nbsp; · &nbsp;
  <a href="#功能一览">功能一览</a>
  &nbsp; · &nbsp;
  <a href="PixelRunner/pages/runninghub-guide.html">使用指南</a>
  &nbsp; · &nbsp;
  <a href="https://github.com/XIAOTsune/PixelRunner/issues">反馈问题</a>
</p>

<p align="center">
  <img src="docs/images/readme-overview.svg" width="100%" alt="像素起子在 Photoshop 中串起图像选区、AI 工作流、任务进度和结果回贴的界面示意图" />
</p>

## 下载像素起子 3.2.0

下方链接对应已发布的 3.2.0。支持在插件内「检查更新 → 下载并校验」，解压后按包内说明安装。发布沿用无签名的 v1 更新清单，无需配置更新密钥。SHA-256 用于校验下载文件是否与清单一致，不证明发布者身份。

如需为自己的分支发布更新，请在构建前修改 `PixelRunner/src/shared/updater-config.js` 中的 `UPDATER_REPO_OWNER` 和 `UPDATER_REPO_NAME`，使它们与发布仓库一致。

选择你习惯的运行方式。桌面浮窗版提供独立联网助手，UXP 版以 Photoshop 插件面板运行。

- **Windows 桌面版** · Windows 10 / 11，x64　[下载 3.2.0d 安装包](https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip)
- **macOS 桌面版** · Apple Silicon / Intel　[下载 3.2.0d 安装包](https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.0/PixelRunner-Desktop-3.2.0d-macOS.zip)
- **Photoshop UXP 面板** · Photoshop 26.0+　[下载 3.2.0 插件包](https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.0/PixelRunner-UXP-3.2.0.zip)

<p align="center">
  <a href="https://github.com/XIAOTsune/PixelRunner/releases/tag/v3.2.0">版本说明</a>
  &nbsp; · &nbsp;
  <a href="https://github.com/XIAOTsune/PixelRunner/releases">所有版本</a>
  &nbsp; · &nbsp;
  <a href="#uxp-通用版与桌面浮窗版">选择适合你的版本</a>
</p>

## 功能一览

把云端 AI 能力、Photoshop 选区和本地精修工具放进一套连贯的图像编辑流程。

### 云端模型与工作流

- **RunningHub** 支持国内与国际服务区域，可在插件中发现应用、搜索并添加工作流。
- **ComfyUI** 可连接本地或局域网服务，同步工作流与节点，查看实时执行进度并将结果带回 Photoshop。
- **第三方 API** 支持 GRS、Aji、Momo、麦光及自定义兼容 Gemini 的 NewAPI，各渠道可单独配置地址、密钥和模型列表。
- **Midjourney 模型**可从支持的 NewAPI 模型列表中识别并调用。在墨墨 Momo 渠道刷新模型列表，选择 `midjourney`，填写画面描述即可生成。每次生成 4 张，按所选的 Relax 或 Fast 档位计费。
  - 展开「参考图」，可直接捕获 Photoshop 图像、导入图片，或粘贴公开图片链接。参考图作为 Base64 随 MJ 请求发送，不经过 RunningHub 或外部图床。
  - V8 / V8.2 等型号可使用 Base64 参考图。V9 也会发送 Base64，但部分中转站尚未适配时可能无法使用，表单会显示提示。墨墨深度参考仍使用 V9 公开图片链接。
- **效果预设库**内含 17 类、124 项图形化效果。参数可调整后写入第三方 API、RunningHub 提示词和 ComfyUI 文本节点。
- **提示词与快捷入口**支持收藏、组合、历史记录和快速复用常用应用参数。

工作台任务卡片展示状态、有效进度和费用信息。并发控制、本地排队与快捷入口帮助管理日常提交。

### 选区、回贴与任务对比

- 捕获整图、矩形选区或不规则选区。保留上下文与蒙版，生成结果可自然融合回原图位置。
- 选择自动回贴，或将结果先保存到画廊后再挑选。
- 任务卡片与工作区日志记录任务阶段和错误诊断。

### Photoshop 本地工具

- **对齐与校色** 让 AI 返图匹配原图像素位置、光影与色彩，也可在回贴时自动执行。
- **创意后期** 提供实时辉光、空间特效、镜头和胶片效果，可输出独立图层。
- **快速辅助** 包含社交平台比例切图、观察层、中性灰、高低频、饱和度观察层和常用滤镜修复。
- **本地处理** 可直接使用当前文档或本地图片。部分创意工具需要本机离线授权。
- **界面与提示音** 支持简体中文和 English、6 种界面风格、8 套配色、自定义背景图与提示音。

仓库代码许可证为 [GPL-3.0-only](LICENSE)。官方构建的离线授权用于功能激活，发布时的混淆属于构建步骤，两者都不替代源代码许可证。分发时请一并核对对应源码、构建说明和第三方许可。

部分本地创意工具需在设置中激活离线授权。离线授权不读取硬件序列号。社交平台切图与 Photoshop 原生图层辅助无需云端 AI 账号。

## 快速安装

首先确认 Photoshop 版本为 **26.0 或更高版本**，再从上方下载列表选择一种安装包。

<details>
  <summary><strong>Windows 桌面版</strong></summary>

1. 下载并完整解压 Windows ZIP 文件。
2. 右键运行「安装像素起子（右键以管理员身份运行）.cmd」，按提示选择 Photoshop 版本。
3. 打开 Photoshop，从「增效工具 / 插件」菜单启动像素起子。

</details>

<details>
  <summary><strong>macOS 桌面版</strong></summary>

1. 下载并解压 macOS ZIP 文件。
2. 双击 `mac_点我安装.command`，然后选择 Photoshop。
3. 打开 Photoshop，从「增效工具 / 插件」菜单启动像素起子。

首次运行若出现系统安全提示，可在 Finder 中右键安装脚本并选择「打开」，再根据系统提示确认。无需关闭 Gatekeeper。

</details>

<details>
  <summary><strong>UXP 通用插件面板</strong></summary>

1. 下载并解压 UXP 插件 ZIP 文件。
2. 打开 Adobe UXP Developer Tool，选择 **Add Plugin** 并载入解压目录中的 `manifest.json`。
3. 点击 **Load**，然后从 Photoshop 的「增效工具 / Plugins → 像素起子」中打开面板。
4. 在设置中配置你要使用的 AI 服务。

</details>

## UXP 通用版与桌面浮窗版

两个版本复用像素起子的工作台与 Photoshop 工具，联网方式有所不同。

- **UXP 通用面板** 直接在 Photoshop 中停靠，网络请求使用 Photoshop UXP 环境。需要允许 Photoshop 访问你配置的服务。
- **Windows / macOS 桌面浮窗** 使用独立的 `PixelRunnerNetworkHelper` 进程联网。可在防火墙中单独允许助手访问相关服务。
- **安装方式** UXP 版使用 Adobe UXP Developer Tool 加载插件。桌面版解压发布包并运行内置安装器。

## 从整图到返图

<p align="center"><strong>捕获图像与选区　→　选择 AI 工作流或模型　→　提交并查看任务　→　对比结果并回贴　→　本地精修</strong></p>

你可以将结果自动放回 Photoshop，也可以先保存在画廊中挑选。工作台日志会保留任务阶段和错误诊断，方便定位问题。分享诊断信息前，请删除 API Key 等敏感内容。

## 数据与网络

- 项目不提供图像或 API 请求的自有中转服务器。任务会直接发送到你选择的 AI 服务。
- API Key 保存在本机。桌面版将密钥独立加密保存。
- 仅提交当前任务所需的参数和图像；各 AI 服务的使用规则由对应服务商决定。
- UXP 版的请求经过 Photoshop 网络环境。桌面版云端请求由独立助手发出。

## 使用指南与支持

- [插件内使用指南](PixelRunner/pages/runninghub-guide.html)
- [RunningHub 服务区域说明](PixelRunner/docs/runninghub-regions.md)
- [任务进度与隐私说明](PixelRunner/docs/runninghub-progress-privacy.md)
- [查看更新日志与下载](https://github.com/XIAOTsune/PixelRunner/releases)
- [提交问题或功能建议](https://github.com/XIAOTsune/PixelRunner/issues)

## 开发与构建

需要 Node.js 24、npm 和 Adobe UXP Developer Tool。克隆项目后，在仓库根目录运行：

```bash
git clone https://github.com/XIAOTsune/PixelRunner.git
cd PixelRunner
npm --prefix PixelRunner ci
npm --prefix PixelRunner run build
npm --prefix PixelRunner run check:static
npm --prefix PixelRunner test
```

`check:static` 依次运行 ESLint 和 TypeScript 的 JS 类型检查。ESLint 覆盖 UXP 的 `src` 与 `scripts`。无历史忽略基线；除 `== null` / `!= null` 判空外使用严格相等，禁止 eval、字符串定时器和动态函数构造。类型检查范围见 `PixelRunner/tsconfig.json`。

`npm --prefix PixelRunner test` 自动运行 `PixelRunner/scripts/` 中的 `test-*.mjs`，图库浏览器测试单独运行。安装 Chrome 后，执行 `npm --prefix PixelRunner run test:browser` 验证缩略图切换、缩放和焦点恢复。若 Chrome 安装在非默认位置，可将 `CHROME_PATH` 设为浏览器可执行文件的完整路径。

要验证融合匹配的 WebGL2 对齐结果，请先运行 `npm --prefix PixelRunner run build`，再用支持 WebGL2 的浏览器打开 `PixelRunner/tests/blend-match-webgl.html`。页面应显示位移 `dx=-3`、`dy=2` 和共享遮罩比例 `sharedRatio`。

三端共用 `PixelRunner/src/styles/`。新增样式文件时，按层叠顺序在 `index.css` 中导入。`npm --prefix PixelRunner run build` 生成 UXP 的 `dist/app.css`，桌面端构建会各自生成 `app.css`。

随后在 UXP Developer Tool 中加载 `PixelRunner/manifest.json`。Windows 桌面版与 macOS 桌面版的构建说明分别位于 [`PixelRunner_Desktop`](PixelRunner_Desktop/) 和 [`PixelRunner_Macos`](PixelRunner_Macos/) 目录。

## 合作伙伴

<p align="center">
  <a href="https://www.runninghub.ai/call-api/llm/models?source=github&inviteCode=qs9zvbim">
    <img src="runninghub合作/主横幅预览.png" width="100%" alt="RunningHub API — Access 400+ leading AI models via API, Test the API for Free" />
  </a>
</p>

<p align="center">
  <strong>本项目由 RunningHub 提供支持 · 单一接口直连 400+ 主流大模型 · 免费测试</strong><br />
  <a href="https://www.runninghub.cn/call-api/llm/models?source=github&inviteCode=eervi6km"><strong>国内版免费测试 API（runninghub.cn）</strong></a>
  &nbsp; · &nbsp;
  <a href="https://www.runninghub.ai/call-api/llm/models?source=github&inviteCode=qs9zvbim"><strong>国际版免费测试 API（runninghub.ai）</strong></a>
  &nbsp; · &nbsp;
  <a href="mailto:zhenyuedong@haima.me">折扣获取与免费测试联系</a>
</p>

### RunningHub API 核心亮点

Access **400+** leading AI models via API — Seedance, Kling, MiniMax, Nano Banana, Veo, and more — at highly competitive prices. High-Concurrency Support · Free API Testing · End-to-End Encryption.

- **Seedance 满血版 API 接入全网骨折价**：在线工具 **Seedance 2.6（720p）低至 0.15 元/秒**，**Seedance 2.6 Flash（720p）低至 0.05 元/秒**，节省 60%–80% 成本。
- **超稳定高并发高折扣**：随用随充、按需弹性付费，不捆绑、不排队、不抽卡。
- **全链路在线创作工具**：无限画布、ComfyUI、Agent 等在线工具，支持从剧本到成片全链路制作。
- **一站式全模态接入**：统一接入 LLM API、多模态 API、工作流 API 与 AI 应用。
- **丰富模型生态**：400+ 主流模型（支持国际版权限），8000+ 版本任选。
- **规模化生产验证**：数千家企业信赖，700 万 C 端月活验证。

### 限时活动与会员好礼

购买指定会员，享多重创作好礼：

- **模型折扣**：Seedance 2.6 低至 **0.15 元/秒** · HappyWan 低至 **0.09 元/秒** · Kling 4.5 低至 **0.12 元/秒** · PixVerse V7 低至 **0.14 元/秒**（Seedance 2.6 Flash 720p 低至 **0.05 元/秒**）
- **免费生成**：限时加赠指定模型免费生成次数
- **积分加赠**：指定会员额外赠送积分

> 国内版邀请码：`eervi6km`（[直达国内版](https://www.runninghub.cn/call-api/llm/models?source=github&inviteCode=eervi6km)） · 国际版邀请码：`qs9zvbim`（[直达国际版](https://www.runninghub.ai/call-api/llm/models?source=github&inviteCode=qs9zvbim)） · 合作与折扣咨询：<a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>

## 许可证

像素起子使用 [GNU General Public License v3.0 only](LICENSE)。
