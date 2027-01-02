<div align="center">

<img src="PixelRunner/icons/icon.png" width="92" height="92" alt="像素起子 PixelRunner 图标" />

# 像素起子 · PixelRunner

### 把云端 AI 工作流与专业后期精修，无缝带进 Photoshop

从选区捕获、多引擎生成、画廊卷帘对比，到自动回贴与对齐校色——全程留在熟悉的 Photoshop 图层流程里完成。

<p>
  <a href="https://github.com/XIAOTsune/PixelRunner/releases/latest">
    <img src="https://img.shields.io/github/v/release/XIAOTsune/PixelRunner?display_name=tag&style=flat-square&color=6d8f54&label=Release" alt="最新发布版本" />
  </a>
  <img src="https://img.shields.io/badge/Photoshop-26.0%2B-386b9a?style=flat-square&logo=adobephotoshop&logoColor=white" alt="支持 Photoshop 26.0 及以上" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20UXP-4a6274?style=flat-square" alt="支持 Windows、macOS 与 UXP" />
  <img src="https://img.shields.io/badge/Language-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87%20%2F%20English-8a6d96?style=flat-square" alt="简体中文和英文双语界面" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-GPL--3.0--only-526c82?style=flat-square" alt="GPL-3.0-only 开源许可" />
  </a>
  <a href="https://github.com/XIAOTsune/PixelRunner/stargazers">
    <img src="https://img.shields.io/github/stars/XIAOTsune/PixelRunner?style=flat-square&color=c79b52&label=Stars" alt="GitHub Stars" />
  </a>
</p>

<p>
  <a href="#立即下载-v323"><strong>立即下载 v3.2.3</strong></a>
  &nbsp; · &nbsp;
  <a href="#核心功能一览">核心功能</a>
  &nbsp; · &nbsp;
  <a href="#版本选择">版本选择</a>
  &nbsp; · &nbsp;
  <a href="#快速安装">快速安装</a>
  &nbsp; · &nbsp;
  <a href="#合作伙伴--runninghub">RunningHub 福利</a>
  &nbsp; · &nbsp;
  <a href="PixelRunner/pages/runninghub-guide.html">使用指南</a>
  &nbsp; · &nbsp;
  <a href="https://github.com/XIAOTsune/PixelRunner/issues">反馈问题</a>
</p>

<br />

<img src="docs/images/readme-overview.svg" width="100%" alt="像素起子在 Photoshop 中串起图像选区、AI 工作流、任务进度和结果回贴的界面示意图" />

</div>

<br />

> [!TIP]
> **v3.2.3 现已发布**
> - **多 API 档案管理 & 顶栏快捷切换**：清晰管理国内 `.cn` / 国际 `.ai` 多个 RunningHub API Key，工作台顶部一键切换当前档案。
> - **RunningHub 回传 ZIP 自动解包**：原生支持只回传 `.zip` 的批量出图工作流，自动提取包内 `PNG / JPG / WebP` 并按自然顺序入画廊、贴回 Photoshop。
> - **多图并发预下载 & 防重复请求**：第三方多图响应并发落盘、消除 WebView 重复拉图，并新增过期临时文件自动清理与多图内存预算控制。
> - **macOS / Windows 桌面端非阻塞退出**：根治 macOS 退出 Photoshop 时的偶发假死，并对齐 Windows 桌面端安全退出机制。

---

## 立即下载 v3.2.3

> 要求 **Adobe Photoshop 26.0 或更高版本**。支持在插件内「检查更新 → 下载并校验（SHA-256）」，Windows / macOS 桌面端支持一键自动安装更新。

<table>
  <thead>
    <tr>
      <th width="34%" align="center">Windows 桌面浮窗版（推荐）</th>
      <th width="34%" align="center">macOS 桌面浮窗版（推荐）</th>
      <th width="32%" align="center">Photoshop UXP 通用面板</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center">
        <strong>v3.2.3d</strong> · Windows 10 / 11 x64<br />
        <sub>独立 WebView2 浮窗 · 独立联网助手 · 一键自动更新</sub><br /><br />
        <a href="https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.3/PixelRunner-Desktop-3.2.3d-Windows.zip">
          <img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD_Windows_%E5%AE%89%E8%A3%85%E5%8C%85-3.2.3d-386b9a?style=for-the-badge" alt="下载 Windows 桌面版 3.2.3d" />
        </a>
      </td>
      <td align="center">
        <strong>v3.2.3d</strong> · Apple Silicon / Intel<br />
        <sub>原生 WKWebView 浮窗 · 独立联网助手 · 一键自动更新</sub><br /><br />
        <a href="https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.3/PixelRunner-Desktop-3.2.3d-macOS.zip">
          <img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD_macOS_%E5%AE%89%E8%A3%85%E5%8C%85-3.2.3d-526c82?style=for-the-badge" alt="下载 macOS 桌面版 3.2.3d" />
        </a>
      </td>
      <td align="center">
        <strong>v3.2.3</strong> · Photoshop 26.0+<br />
        <sub>内置停靠面板 · UXP 开发者工具加载 · 双平台通用</sub><br /><br />
        <a href="https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.3/PixelRunner-UXP-3.2.3.zip">
          <img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD_UXP_%E6%8F%92%E4%BB%B6%E5%8C%85-3.2.3-6d8f54?style=for-the-badge" alt="下载 UXP 通用插件包 3.2.3" />
        </a>
      </td>
    </tr>
  </tbody>
</table>

<p align="center">
  <a href="https://github.com/XIAOTsune/PixelRunner/releases/tag/v3.2.3">完整版本说明</a>
  &nbsp; · &nbsp;
  <a href="https://github.com/XIAOTsune/PixelRunner/releases">查看历史版本</a>
  &nbsp; · &nbsp;
  <a href="#版本选择">不确定选哪个版本？</a>
</p>

> [!NOTE]
> 发布沿用无签名的 v1 更新清单，SHA-256 用于校验下载文件完整性（不证明发布者身份）。如需为自己的 Fork 仓库发布更新，请在构建前修改 `PixelRunner/src/shared/updater-config.js` 中的 `UPDATER_REPO_OWNER` 与 `UPDATER_REPO_NAME`。

---

## 一站式修图工作流

<table>
  <tr>
    <td width="20%" align="center"><strong>01 · 选区捕获</strong><br /><sub>整图 / 矩形 / 不规则选区<br />自动保留蒙版与上下文</sub></td>
    <td width="20%" align="center"><strong>02 · 模型与预设</strong><br /><sub>RunningHub / ComfyUI<br />第三方 API / 124 项预设</sub></td>
    <td width="20%" align="center"><strong>03 · 并发生成</strong><br /><sub>本地排队与并发控制<br />实时进度、耗时与计费</sub></td>
    <td width="20%" align="center"><strong>04 · 画廊挑图</strong><br /><sub>卷帘对比 / 空格看原图<br />2×2 宫格挑卡与原图导出</sub></td>
    <td width="20%" align="center"><strong>05 · 回贴精修</strong><br /><sub>精准对齐校色自动融合<br />辉光 / 空间 / 后期特效</sub></td>
  </tr>
</table>

---

## 核心功能一览

### 1. 多引擎云端工作流

| 引擎 / 能力 | 支持范围与核心特性 |
| :--- | :--- |
| **RunningHub** | 支持**国内 `.cn` / 国际 `.ai`** 双区与多 API 档案管理（顶栏一键切换）；内置应用发现、搜索解析、进度与扣费追踪；**自动解包工作流回传的 `.zip` 图片包**并按自然序入画廊/贴回。 |
| **ComfyUI** | 直连本地或局域网 ComfyUI 服务，自动同步工作流与节点（兼容 CR、PrimitiveString、PSCT V2）；支持 `SaveImageWebsocket` K 采样实时画面预览与队列管理。 |
| **第三方 API & Midjourney** | 内置 **GRS、Aji、Momo、麦光** 及自定义 Gemini / OpenAI 兼容 NewAPI 渠道；支持识别并调用 **Midjourney**（V8 / V8.2 / V9，单次 4 图并发预下载，Relax / Fast 档位切换，Base64 参考图直传不经外部图床）。 |
| **图形化效果预设库** | 内置 **17 大类、124 项**可视化参数预设，调参后直接写入第三方 API、RunningHub 提示词或 ComfyUI 文本节点；配合提示词收藏、组合包、历史记录与快捷入口高频复用。 |

<details>
  <summary><strong>Midjourney 参考图与型号说明</strong></summary>

- 展开「参考图」即可直接捕获 Photoshop 画布、导入本地图片或粘贴公开链接，支持多参考图槽位（内容与构图、风格与色调、角色、深度参考）。
- 参考图以 Base64 随请求直传，不经过 RunningHub 或第三方图床；V8 / V8.2 均可使用 Base64 参考图，V9 若遇个别中转站未适配会在表单内提示，墨墨深度参考仍使用 V9 公开链接。

</details>

### 2. 选区捕获、返图画廊与智能回贴

- **精准选区与色彩兼容**：支持整图、矩形选区与不规则选区捕获，自动兼容非 RGB 文档转换，完整保留选区边界与羽化蒙版。
- **对比挑图画廊**：支持单图卷帘拖拽对比、按住 `Space` 速览原图、2×2 宫格多图挑卡、单张/全部一键回贴、拖拽设为输入图及本地原图保存。
- **稳定可靠的任务调度**：内置本地并发排队、状态追踪、任务日志编号诊断与过期临时文件自动清理，避免长时间高强度出图拖慢系统。

### 3. Photoshop 本地精修与创意后期

| 工具模块 | 功能亮点 |
| :--- | :--- |
| **对齐与校色（Blend Match）** | 自动对齐 AI 返图与原图的像素位移、光影和色调，支持离线人脸关键点辅助对齐，可在回贴时全自动联动执行。 |
| **创意后期引擎** | **实时辉光**、**空间特效**（统一气流折射/散射与环境取色）、**油画引擎**、**镜头与胶片后期**，全部支持高分辨率独立图层输出。 |
| **日常效率辅助** | **社交平台多比例一键切图**、观察层、中性灰、高低频、饱和度观察层与常用滤镜修复——无需云端 AI 账号，离线即用。 |
| **个性化工作台** | 简体中文 / English 双语切换、**6 种界面风格**、**8 套主题配色**、自定义背景图与任务完成提示音。 |

---

## 版本选择

两个版本共享完全一致的 AI 工作台与 Photoshop 工具，主要区别在于**窗口形态与联网方式**：

| 对比维度 | Windows / macOS 桌面浮窗版（推荐） | Photoshop UXP 通用面板 |
| :--- | :--- | :--- |
| **窗口形态** | 独立原生悬浮窗（支持置顶、贴边缩放、收起隐藏） | 停靠在 Photoshop 内部的原生插件面板 |
| **联网方式** | 通过独立进程 `PixelRunnerNetworkHelper` 联网，**不受 PS 防火墙拦截限制** | 使用 Photoshop UXP 宿主网络环境 |
| **安装方式** | 解压后双击/右键运行内置安装脚本即可 | 需通过 Adobe UXP Developer Tool 加载 `manifest.json` |
| **更新体验** | 插件内 **一键下载 → SHA-256 校验 → 自动安装** | 插件内下载并校验 ZIP 后手动解压替换 |
| **资料存储** | 本机独立加密存储（首次打开自动继承原 UXP 版资料） | 保存在 Photoshop UXP 本地存储中 |

---

## 快速安装

确认已安装 **Adobe Photoshop 26.0 或更高版本**，下载对应安装包后按步骤操作：

<details open>
  <summary><strong>Windows 桌面版（3 步安装）</strong></summary>

1. 下载并**完整解压** `PixelRunner-Desktop-3.2.3d-Windows.zip`（不要在压缩包内直接运行）。
2. 保存图片并关闭 Photoshop，右键 `安装像素起子（右键以管理员身份运行）.cmd` → 选择**以管理员身份运行**，按提示选择 Photoshop。
3. 重新打开 Photoshop → 顶部菜单「增效工具 / 插件 → 像素起子桌面版 → 打开像素起子工作台」。

</details>

<details>
  <summary><strong>macOS 桌面版（3 步安装）</strong></summary>

1. 下载并解压 `PixelRunner-Desktop-3.2.3d-macOS.zip`。
2. 关闭 Photoshop，双击 `mac_点我安装.command` 并选择要安装的 Photoshop。
3. 重新打开 Photoshop → 顶部菜单「增效工具 / 插件 → 像素起子桌面版 → 打开像素起子工作台」。

> 首次运行如出现系统安全提示，可在 Finder 中右键安装脚本选择「打开」并确认，**无需关闭 Gatekeeper**。

</details>

<details>
  <summary><strong>UXP 通用插件面板</strong></summary>

1. 下载并解压 `PixelRunner-UXP-3.2.3.zip`。
2. 打开 Adobe UXP Developer Tool，点击 **Add Plugin** 并载入解压目录中的 `manifest.json`。
3. 点击 **Load**，在 Photoshop「增效工具 / Plugins → 像素起子」中打开面板并配置 API。

</details>

---

## 合作伙伴 · RunningHub

<div align="center">
  <a href="https://www.runninghub.ai/call-api/llm/models?source=github&inviteCode=qs9zvbim">
    <img src="runninghub合作/主横幅预览.png" width="100%" alt="RunningHub API — Access 400+ leading AI models via API, Test the API for Free" />
  </a>
  <p>
    <strong>本项目由 RunningHub 提供支持 · 单一接口直连 400+ 主流大模型 · 免费测试</strong><br />
    <a href="https://www.runninghub.cn/call-api/llm/models?source=github&inviteCode=eervi6km"><strong>国内版免费测试 API（runninghub.cn · 邀请码 <code>eervi6km</code>）</strong></a>
    &nbsp; · &nbsp;
    <a href="https://www.runninghub.ai/call-api/llm/models?source=github&inviteCode=qs9zvbim"><strong>国际版免费测试 API（runninghub.ai · 邀请码 <code>qs9zvbim</code>）</strong></a>
    &nbsp; · &nbsp;
    <a href="mailto:zhenyuedong@haima.me">合作与折扣咨询</a>
  </p>
</div>

> Access **400+** leading AI models via API — Seedance, Kling, MiniMax, Nano Banana, Veo, and more — at highly competitive prices. High-Concurrency Support · Free API Testing · End-to-End Encryption.

| RunningHub API 核心亮点 | 限时活动与会员好礼 |
| :--- | :--- |
| - **Seedance 满血版 API 全网骨折价**：在线工具 **Seedance 2.6（720p）低至 0.15 元/秒**，**Seedance 2.6 Flash（720p）低至 0.05 元/秒**，节省 60%–80% 成本。<br />- **超稳定高并发高折扣**：随用随充、按需弹性付费，不捆绑、不排队、不抽卡。<br />- **全链路在线创作工具**：无限画布、ComfyUI、Agent 等在线工具，支持从剧本到成片全链路制作。<br />- **一站式全模态接入**：统一接入 LLM API、多模态 API、工作流 API 与 AI 应用。<br />- **丰富模型生态**：400+ 主流模型（支持国际版权限），8000+ 版本任选。<br />- **规模化生产验证**：数千家企业信赖，700 万 C 端月活验证。 | 购买指定会员，享多重创作好礼：<br /><br />- **模型折扣**：<br />  · Seedance 2.6 低至 **0.15 元/秒**<br />  · Seedance 2.6 Flash（720p）低至 **0.05 元/秒**<br />  · HappyWan 低至 **0.09 元/秒**<br />  · Kling 4.5 低至 **0.12 元/秒**<br />  · PixVerse V7 低至 **0.14 元/秒**<br />- **免费生成**：限时加赠指定模型免费生成次数<br />- **积分加赠**：指定会员额外赠送积分 |

> 国内版邀请码：`eervi6km`（[直达国内版](https://www.runninghub.cn/call-api/llm/models?source=github&inviteCode=eervi6km)） · 国际版邀请码：`qs9zvbim`（[直达国际版](https://www.runninghub.ai/call-api/llm/models?source=github&inviteCode=qs9zvbim)） · 商务合作与折扣咨询：<a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>

---

## 数据隐私与开源许可

- **无自有中转服务器**：任务与图像直接发送到你自行配置的 AI 服务，不经过第三方中转代理。
- **本机密钥隔离**：API Key 仅保存在本机，桌面端使用当前系统用户凭据独立加密存储；分享日志或诊断信息前请先剔除密钥等敏感字段。
- **开源许可与离线授权说明**：仓库代码采用 [GPL-3.0-only](LICENSE) 许可。官方构建中部分本地创意工具支持在设置中激活本机离线授权（不读取硬件序列号），发布时的代码混淆属于构建步骤，两者均不替代源代码许可证；二次分发请同步遵循 GPL-3.0 协议并核对第三方许可。社交平台切图与 Photoshop 原生图层辅助工具完全无需云端账号。

---

## 使用指南与开发构建

- **文档与支持**：[插件内使用指南](PixelRunner/pages/runninghub-guide.html) · [RunningHub 服务区域说明](PixelRunner/docs/runninghub-regions.md) · [任务进度与隐私说明](PixelRunner/docs/runninghub-progress-privacy.md) · [更新日志与下载](https://github.com/XIAOTsune/PixelRunner/releases) · [问题反馈与建议](https://github.com/XIAOTsune/PixelRunner/issues)

<details>
  <summary><strong>开发者构建、静态检查与测试说明</strong></summary>

需要 **Node.js 24**、npm 和 **Adobe UXP Developer Tool**。克隆仓库后在根目录执行：

```bash
git clone https://github.com/XIAOTsune/PixelRunner.git
cd PixelRunner
npm --prefix PixelRunner ci
npm --prefix PixelRunner run build
npm --prefix PixelRunner run check:static
npm --prefix PixelRunner test
```

- **静态检查（`check:static`）**：依次运行 ESLint 与 TypeScript 的 JS 类型检查。ESLint 覆盖 UXP 的 `src` 与 `scripts`，无历史忽略基线；除 `== null` / `!= null` 判空外使用严格相等，禁止 `eval`、字符串定时器和动态函数构造。类型检查范围见 `PixelRunner/tsconfig.json`。
- **自动化测试**：`npm --prefix PixelRunner test` 自动运行 `PixelRunner/scripts/` 中的全部 `test-*.mjs`；图库浏览器测试需安装 Chrome 后单独执行 `npm --prefix PixelRunner run test:browser`（如 Chrome 不在默认路径，可设置环境变量 `CHROME_PATH`）。
- **WebGL2 对齐验证**：运行 `npm --prefix PixelRunner run build` 后，用支持 WebGL2 的浏览器打开 `PixelRunner/tests/blend-match-webgl.html`，页面应显示位移 `dx=-3`、`dy=2` 与共享遮罩比例 `sharedRatio`。
- **共享样式体系**：三端共用 `PixelRunner/src/styles/`，新增样式文件按层叠顺序在 `index.css` 中导入；`npm --prefix PixelRunner run build` 生成 UXP 的 `dist/app.css`，桌面端构建会各自输出对应的 `app.css`。
- **多端构建文档**：在 UXP Developer Tool 中加载 `PixelRunner/manifest.json` 即可调试 UXP 面板；Windows 与 macOS 桌面版原生构建说明分别位于 [`PixelRunner_Desktop`](PixelRunner_Desktop/) 与 [`PixelRunner_Macos`](PixelRunner_Macos/)。

</details>

---

<div align="center">
  <sub>像素起子 PixelRunner 采用 <a href="LICENSE">GNU General Public License v3.0 only</a> 开源发布 · 欢迎 Star 与提交 Issue 共同完善</sub>
</div>
