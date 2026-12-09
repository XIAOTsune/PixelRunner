# 像素起子 macOS 桌面版

版本 `3.1.0d`，随原版 `PixelRunner/manifest.json` 自动同步，`d` 表示桌面版。项目采用 **Photoshop UXP Hybrid + Objective-C++ + Cocoa/WKWebView**，目标支持 macOS 12+、Photoshop 26.0+，同时构建 Apple Silicon 和 Intel 原生组件。

当前交付的是源码与构建流程。已在 Windows 完成 UI 构建、JavaScript 测试、原版资料解析器测试和安装脚本静态检查；**尚未使用 Apple SDK 编译，未在 Mac/Photoshop 中运行，也未完成 Developer ID 签名或 Apple 公证。** 源码交接 ZIP 不能直接安装为插件。需要 Mac 继续编译及验收，编译中可能还有 SDK 或真实 UXP ABI 兼容问题需要处理。

## 运行方式

```text
Photoshop UXP（取图、选区、蒙版、回贴、工具、授权）
  ├─ 原生 addon 消息队列与原生目录打开（NSWorkspace）
  ├─ 私有 Unix socketpair IPC → 独立子进程 PixelRunnerNetworkHelper（NSURLSession HTTP/HTTPS & WebSocket）
  ├─ Cocoa 原生窄边框窗口 → 系统 WKWebView → 共用工作台
  └─ 独立资料文件 + macOS 钥匙串密钥
```

- 取消系统标题栏，使用约 30px 单行窄标题栏，默认置顶；可拖动、缩放、最小化、最大化、隐藏重开。
- 界面通过受限的 `pixelrunner://local` 本地协议读取安装包资源，不需要 UXP WebView 或 WebView2。
- **独立进程联网（完全隔离 Photoshop）：** 所有云端 HTTP/HTTPS 请求（上传、提交、查询与结果下载）以及 RunningHub 实时步骤 WebSocket **默认直接通过私有 Unix socketpair IPC 交由同一用户下的独立子进程 `PixelRunnerNetworkHelper` 发出，完全不经过 Photoshop 进程**。
- 助手沿用系统代理及证书设置。即使防火墙禁止 Photoshop 出站联网，桌面版仍可正常工作；按需单独允许安装目录内 `mac/arm64/PixelRunnerNetworkHelper` 或 `mac/x64/PixelRunnerNetworkHelper` 访问对应服务即可。最终任务状态仍以 REST 查询为准。
- 复用原版界面、PS 工具及云端业务模块。HTTP 序列化、WebSocket 事件和资料合并逻辑复用 Windows 版模块，三个源码目录需保持相邻。用户安装包已经打包所有运行资源，不依赖源码目录或 Node.js。
- 原生入口自行声明公开 UXP ABI。正式发布前必须通过 Adobe 官方 SDK 核对 arm64 / x64 ABI、Host 加载与分发要求。

## 资料保留

资料放在 `~/Library/Application Support/PixelRunnerDesktop/`，不放在插件程序目录。应用、提示词、API 档案、主题和设置在升级或使用本项目脚本卸载时保留。

数据文件采用 AES-256-CBC + HMAC-SHA256，密钥保存在当前用户的 macOS 钥匙串中，保存时进行文件锁、临时写入、原子替换和上一份备份。钥匙串不可用时明确报错，不回退到明文。卸载不删除数据文件、钥匙串或用户生成图片；手动删除用户目录、钥匙串项或重装系统仍可能导致数据不可恢复。加密文件不能直接当成跨设备资料包。

首次启动只读导入原版 `com.tsune.pixelrunner` 的资料，优先当前 PS 大版本，再查找其他已安装版本的用户存储。合并应用、提示词及 API 档案，保留桌面版已有修改，不复制原版授权码与安装身份。之后两边独立保存，不实时同步。读取失败时保留桌面版已有数据并提示，下次启动继续重试。

Mac 上的原版存储布局按 Adobe UXP 目录与现有解析格式实现；实际 Mac 数据迁移、钥匙串授权、PS 升级后的访问仍需实测。

## 在 Mac 构建

保持以下目录结构，或使用 `npm run package:source` 生成的完整源码交接包：

```text
PixelRunner/          原版业务和资源
PixelRunner_Desktop/  共用 JavaScript 适配与测试资料生成器
PixelRunner_Macos/    macOS 平台实现
```

安装 Node.js 24 LTS 和 Xcode Command Line Tools（`xcode-select --install`），进入 `PixelRunner_Macos`：

```sh
npm ci
npm run setup:native
npm run build
npm test
npm run test:native
npm run test:installer
npm run package:mac
```

如果要同时构建原版 Photoshop 停靠面板的 Hybrid 联网验证包，在同一工作区的 `PixelRunner` 目录运行 `npm ci` 和 `npm run package:network-panel`。该验证包沿用原版插件 ID，切换前应退出 Photoshop，同一环境中只加载一个原版面板。

`setup:native` 下载 nlohmann/json 3.12.0 头文件与许可，使用 Apple 自带 Cocoa、WebKit、Foundation、Security、CommonCrypto，不安装额外浏览器内核。

原生构建使用 `xcrun clang++`，分别生成：

```text
out/plugin/mac/arm64/pixelrunner-window.uxpaddon
out/plugin/mac/x64/pixelrunner-window.uxpaddon
```

默认使用 ad hoc 签名，供开发验收。公共分发应配置 `PIXELRUNNER_SIGN_IDENTITY` 为 Developer ID Application 身份，在实际 Photoshop 中验证签名和 Hardened Runtime，然后完成适用的 Apple 公证与 Gatekeeper 下载场景测试。仅有 ad hoc 签名不代表可以无提示分发。此工程不会自动关闭 Gatekeeper、清理全盘隔离标记或修改 Photoshop.app 本体。

GitHub Actions 的全平台发布需要配置以下仓库 Secrets。

- `MACOS_CERT_P12_BASE64` 和 `MACOS_CERT_PASSWORD` 保存包含签名私钥的 Developer ID Application 证书及其导出密码。
- `MACOS_SIGN_IDENTITY` 填写该证书的完整签名身份或证书 SHA-1 指纹。
- `APPLE_ID`、`APPLE_TEAM_ID` 和 `APPLE_APP_PASSWORD` 用于提交 Apple 公证，密码使用 App 专用密码。

全平台发布使用同一个 Developer ID 为 Mac 桌面版和通用 UXP 包的原生组件签名。两个提交都需取得 Apple 的 `Accepted` 结果，发布作业才会上传安装包并更新在线版本清单。单独的 Mac 构建可以生成开发验收包，勾选正式分发选项时会使用相同的签名和公证检查。

若 Adobe UXP 需要的原生加载方式与当前动态库形式不符，先按官方 SDK 调整构建产物，再进行分发。当前打包器检查真实 Mach-O、arm64/x64 架构和签名；缺少组件时拒绝产生可安装 ZIP。

## 发给用户

Mac 完成构建、签名和验收后，分发：

```text
PixelRunner-Desktop-3.1.0d-macOS.zip
  PixelRunner-Desktop-3.1.0d-macOS/
    mac_点我安装.command
    mac_卸载（保留资料）.command
    先看这里－安装说明.txt
    files/  插件、脚本与校验清单
```

用户完整解压、保存图片并退出 PS（Command+Q），双击安装文件，选择 PS。需要写入受保护目录时，系统弹出管理员密码窗口；macOS 不使用 Windows 的“右键以管理员身份运行”。首次被系统拦截时，确认来源后按 macOS 的“右键 → 打开”或“隐私与安全性”流程处理。

安装目标为 Adobe 标准目录 `…/Adobe Photoshop 2025/Plug-ins/PixelRunner_Macos`，与 Photoshop.app 同级。暂不支持直接修改单独 `.app` 内部的 Plug-ins，以免改变 Photoshop 本体签名。更新先暂存和校验，再备份与切换；卸载只操作通过 manifest ID 验证的自有组件。

## 当前 Windows 可执行的检查

```powershell
npm ci
npm run build:ui
npm test
# 需要已有 bash；例如 Git for Windows 的 bash
$env:PIXELRUNNER_BASH = 'D:\VSCODE\Git\bin\bash.exe'
npm run test:installer
npm run package:source
```

`npm run test:native` 只在 Mac 执行。它会编译隔离验证程序，测试 Keychain 加密与备份、原版资料解析、HTTP / WebSocket 和真实 WKWebView 消息通信。测试会创建隔离的钥匙串测试项，便于跨进程验证；不要把测试数据加入安装包。

待 Mac 验收：两种架构编译、真实 UXP 初始化与退出、窗口焦点及拖动缩放、RunningHub 余额/上传/进度/回贴、第三方渠道、文件选择、提示音、原版资料迁移、安装升级卸载和真实下载后的 Gatekeeper 行为。测试程序通过也不代表所有 PS 工具已验收。

## 许可与参考

代码遵循仓库 GPL-3.0-only，nlohmann/json 的 MIT 许可随构建产物保存。参考了用户提供的 TT AI macOS 包的架构及安装目录，未复制其代码、资源或二进制。参考检查记录见 `../plans/tt-ai-macos-reference-analysis.md`。
