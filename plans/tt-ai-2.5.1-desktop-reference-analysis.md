# TT AI 2.5.1 Windows 实现参考分析

日期：2026-11-28。

> 后续实施：用户已明确选择 TT AI 类似的 Hybrid 形式。`PixelRunner_Desktop` 现已重写为 0.2.0，采用 UXP Hybrid、C++ 原生浮窗、WebView2 和 WinHTTP；旧 Electron 项目与旧安装包已清理。下文对照表和建议记录的是重写前的分析，当前实现与验证范围见 [桌面版 README](../PixelRunner_Desktop/README.md)。

## 结论

本次提供的 TT AI Windows 包采用 **UXP 混合插件 + C++ 原生 addon + Microsoft WebView2 浮窗**。它的窗口由 PS 插件创建，不是当前 PixelRunner Desktop 采用的独立 Electron EXE。

最值得 PixelRunner 借鉴的是自动安装、插件启动加载和自动建立通信的使用流程。建议保留独立 Electron 工作台与桌面后台，优先消除用户操作 UXP Developer Tool、查找 manifest.json 和手选连接文件夹的步骤。

窗口脱离 UXP WebView 与网络请求脱离 Photoshop 进程是两件事。TT AI 的原生窗口能绕开 UXP WebView 控件，但仍需要系统 WebView2。其 addon 包含 WinHTTP 网络能力，不能据此断言所有请求都不受针对 Photoshop 的进程防火墙规则影响。

## 检查范围与边界

用户指定目录：

`E:\BaiduNetdiskDownload\TT AI V2.5.1\TT AI V2.5.1`

检查了：

- Windows 外层 ZIP 与内层 `TT_AI_protected.zip`。
- 安装说明、BAT、PowerShell 安装器。
- 内层包的 manifest、宿主入口、窗口适配和部分界面脚本。
- `win/x64/ttai-main-window.uxpaddon` 的 PE 资源、DLL 标志、导入、导出和静态字符串。

未执行安装器、目标 JavaScript 或目标二进制；未安装 TT AI，也未修改 PS 或系统配置。内层包解压到 REA 创建的临时目录以便静态检查。

REA JavaScript 分析选择了 6 个文件，其他源码与动态解码关系没有完整分析。原生反编译工具不可用，因此没有取得 C++ 反编译调用链；网络进程归属和实际窗口生命周期没有运行时证据。

## 已确认的实现

### 安装器自动寻找 PS 并部署插件

`TT_AI_Windows_installer/install_windows.ps1`：

- 第 43 行起：读取 HKLM 下 Adobe Photoshop 的版本配置，以及 WOW6432Node，并扫描 Program Files/Adobe。
- 第 78 行起：构造每个 Photoshop 安装目录的 `Plug-ins` 路径。
- 第 90 行起：多个版本时显示图形列表，由用户选择。
- 第 163 行起：提示关闭 PS；不会强制终止进程。
- 第 169 行起：解压内层包，寻找 manifest.json 以确定插件根目录。
- 第 202 行起：安装到 `<Photoshop>/Plug-ins/TTAI_PS_Plugin`。
- 第 211 行起：提示安装完成、重启 PS。

因此，该安装器没有要求用户通过 UXP Developer Tool 逐个添加文件，也没有要求选择两边共享的交换目录。

原安装器更新时直接删除同名插件目录再复制。我们的实现应采用暂存、校验、备份与回滚，避免原样复用这一更新策略。上述代码仅用于理解流程，没有执行。

### 插件启动方式

内层 `manifest.json` 声明：

```json
{
  "manifestVersion": 6,
  "host": {
    "app": "PS",
    "minVersion": "24.2.0",
    "data": { "apiVersion": 2, "loadEvent": "startup" }
  },
  "addon": { "name": "ttai-main-window.uxpaddon" }
}
```

同时声明 `enableAddon: true`。入口为多个 command，包含主窗口、图像管理器、提示词助手等，不是通常的 UXP panel 入口。

`loadEvent: startup` 是 PS 插件加载声明，不是 Windows 开机自启。静态宿主脚本包含恢复已保存浮窗的逻辑；尚未在实际 PS 中验证其行为。

### 主界面是原生 WebView2 浮窗

`index.html` 加载宿主脚本。`js/_86b154a8z.js` 中明确调用：

```javascript
await require('ttai-main-window.uxpaddon')
```

它检查组件接口：

- `showWindow`、`activateWindow`、`closeWindow`。
- `postWindowMessage`、`takeWindowMessages`。
- `getWindowStatus`、`getSavedWindowIds`。
- `setConfigDirectory`。

创建窗口时传入插件的本机路径和窗口 ID。界面以 `https://ttai.local` 作为本地来源，通过 `window.chrome.webview` 与原生组件通信。这是本地页面来源标识，不代表网站托管服务。

原生 addon 为 64 位 Windows PE DLL，大小 1,623,040 字节，导出 `uxp_addon_init` 和 `uxp_addon_terminate`。包内没有独立 Windows EXE、Electron ASAR 或单独的 WebView2 安装程序。

二进制中可见 WebView2 环境创建、组合控制器、窗口消息和运行时查找相关信息，包括 `Evergreen Runtime required`。可以确认其使用系统 WebView2 的方向；具体机器上的运行时选择仍未测试。

### PS 文档操作继续由 UXP 宿主执行

窗口适配将界面消息传回 UXP 宿主；宿主使用 `require('photoshop')`、`batchPlay` 读取 PS 状态和执行文档操作。

`js/_86b154a8z.js` 的窗口队列通过 `takeWindowMessages(windowId)` 获取消息，通过 `postWindowMessage(windowId, message)` 返回消息。静态代码中的轮询延迟为 `0x28`，即 40 ms。

这避免了我们的初始验证版通过连接文件夹配对的步骤，但同时增加了原生组件、窗口线程、消息队列、焦点与生命周期的维护工作。

### 包含本机服务和原生网络能力

原生组件导入 WINHTTP.dll 及以下函数：

- `WinHttpOpen`、`WinHttpConnect`、`WinHttpOpenRequest`。
- `WinHttpSendRequest`、`WinHttpReceiveResponse`、`WinHttpReadData`。
- WinHTTP WebSocket 升级、发送和接收接口。

宿主还调用 `startBridgeService`、`stopBridgeService`、`getBridgeServiceStatus`，检查端口 `0x1fa2`、`0x1fa3`，即 8098、8099。相关 UI 将其描述为浏览器 / 即梦桥接。

不能将这些本机端口直接当成主界面与 PS 的通信通道。主窗口代码已有原生窗口消息接口；本机服务是另一项能力。

## 与 PixelRunner Desktop 的对照

| 项目 | TT AI 提供包 | PixelRunner Desktop 当前版本 |
|---|---|---|
| 主程序形式 | PS 加载原生 addon 并创建浮窗 | 独立 Electron EXE |
| 浏览器内核 | Microsoft WebView2 | 随应用分发 Chromium |
| PS 接口 | UXP 宿主 | UXP 桥接助手 |
| 首次部署 | 安装器自动发现 PS 并复制插件 | 手动通过 UXP Developer Tool 加载 |
| 主窗口通信 | addon 窗口消息队列 | 本地文件请求、附件、回执 |
| 首次配对 | 原生组件内建立 | 用户选择连接文件夹 |
| 启动声明 | PS startup 加载 | 桥接面板加载后连接 |
| 网络执行 | 含 WebView2 / WinHTTP；逐条请求归属未验证 | API 和结果下载在 Electron 后台 |
| PS 关闭后的独立使用 | 提供包未见独立启动入口 | 可以启动并管理应用与配置服务 |

这里的表格说明静态实现差异，不表示 TT AI 的所有功能已运行验证，也不表示 PixelRunner 的所有 PS 工具已实机验收。

## 建议的下一阶段

1. **自动发现 PS。** 桌面程序检测安装版本，多个版本时让用户明确选择，不要求用户寻找安装目录。
2. **自动部署连接助手。** 用户只需点击「安装 Photoshop 连接助手」。需要系统授权时由安装程序处理，并明确目标 PS 版本。卸载、更新、备份与回滚均只操作自己的组件。
3. **默认自动配对。** 两边使用约定位置或安装时生成的连接配置，启动后自动连接。手选文件夹保留为修复入口。
4. **缩小连接向导的职责。** 普通路径为「选择 PS → 安装助手 → 重启 PS → 已连接」。现有 UXP Developer Tool 流程保留给开发与安装失败时排查。
5. **评估启动生命周期。** 验证当前 PS 版本下 startup 加载和无常驻可见面板的行为；必要时采用最小原生组件协助启动或通信。
6. **继续保留 Electron 网络后台。** 不因参考浮窗方案而把云端请求重新放回 PS 原生 addon。

特别注意：TT AI 的 `Plug-ins` 目录部署针对其混合插件包。不能未经验证，就把它当成当前纯 UXP 桥接插件在所有 PS 版本上的通用部署方式。应比较支持的插件安装 / CCX 分发方式，做小型安装验证后再决定。

本轮只完成参考分析，没有将 TT AI 代码、资源或二进制加入 PixelRunner 产品，也没有实施新的安装器。

## 证据索引

REA 原始记录保存在本机 `diagnostics/tt-ai-reference/rea-evidence.local`，该文件因 `.local` 扩展名不进入版本控制。

- Windows 外层 ZIP SHA-256：`e8187c26f6fbc42387b03b69b0821ec132ee2f3b498180899e05a2c77a57a3f1`。
- 内层 ZIP SHA-256：`ac5498b56970229718e3a709f14cd3fc3c84632f2cbd9296d16e723f25863cad`。
- addon SHA-256：`5f587f61b6418da06e66947d7d659c542d26a9c7d266faaf5485ee6348eac80c`。
- 安装器 SHA-256：`bf1ad43a6db166db43172aa59d17f58c5e7acb54653dc608b26d688c27c8f58b`。
- 外层 ZIP inventory：`ev_e1aa5db51f1127bf587ed9f4b1ed0b34e952b9da5deeeaf9791ce760fad3d1d5`。
- 内层提取记录：`ev_c0c81bb29b3c42632f9fe74965318a97332f8681967b6a65624a498b769f0474`。
- JavaScript 静态分析：`ev_a0a695fcd744e3ab6803bff33a8508055f7ed703b3c5a654f091f9bfa3446288`。
- addon PE 资源：`ev_684544be1436f0b5ad450891f56db6c260705952f449ac154c72f2a12c565a5b`。

DLL 导入导出和二进制字符串由普通本地脚本读取原始字节，属于静态字节观察，不是 REA 反编译证据。JavaScript 字符偏移与上述分析对应的文件 SHA 绑定；混淆代码中的动态调用没有据此认定为实际运行。

官方参考：<https://developer.adobe.com/photoshop/uxp/2022/guides/hybrid-plugins/>。Adobe 将该形式定义为 UXP 与 C++ 原生库结合，最低版本要求与目标 manifest 的 24.2 方向一致。官方概念说明不证明任意目录直装方法在目标机器可用。
