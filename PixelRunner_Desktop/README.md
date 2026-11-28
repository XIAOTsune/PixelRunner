# 像素起子桌面版 · Windows 原生浮窗

版本 `0.2.1`。本目录已改为 **UXP Hybrid + C++ + Microsoft WebView2**，替换旧 Electron 工作台。

打开方式与一般 PS 插件相同：先启动 Photoshop，从插件菜单打开像素起子。主界面显示在 Windows 浮窗中，界面与原生组件直接传递消息，无需打开 UXP WebView，也无需选择连接文件夹。

## 安装与打开

需要 Windows 10/11 x64、Photoshop 26.0+、Microsoft Edge WebView2 Runtime。

1. 保存图片并关闭 Photoshop。
2. 完整解压 `PixelRunner-Hybrid-0.2.1-Windows` 安装包。
3. 双击 **双击安装.cmd**，在系统授权窗口选择「是」。
4. 选择要安装的 Photoshop，点击「安装到这里」。
5. 重新打开 Photoshop，选择 **增效工具 / 插件 → 像素起子桌面版 → 打开像素起子工作台**。

如果提示 WebView2 Runtime 不可用，打开包内「WebView2运行时下载」链接，安装微软的 Evergreen Standalone Installer（x64），然后重新打开 PS。

安装器只操作自己在 PS `Plug-ins/PixelRunner_Desktop` 中的组件。更新先暂存校验、备份，再切换版本；失败时恢复原版本。卸载通过包内 **卸载桌面版.cmd**，不会删除其他插件、用户设置或生成图片。

本版本使用原生 DLL，尚未签名。当前开发验证不代表所有 PS 版本和安装方式均已通过验收，具体测试结果以交付说明为准。

## 实现方式

```text
Photoshop
  UXP startup / command
    ├─ 现有 PS 文档、选区、蒙版、回贴、工具与授权逻辑
    ├─ 原生 HTTP 适配 → WinHTTP 工作线程
    └─ pixelrunner-window.uxpaddon
         └─ Windows STA 线程 → WebView2 浮窗 → 现有工作台
```

- 原 `../PixelRunner` 的 UI、业务模块和 PS 工具通过构建复用，原目录不修改。
- 原生浮窗使用 `postWindowMessage / takeWindowMessages`，不通过本地文件夹轮询配对。
- UXP `fetch` 被适配为原生 WinHTTP，支持 JSON、二进制、multipart 上传、取消、超时及结果下载；不声明 UXP 网络权限。
- 跳转由适配层处理，不会自动把 API 认证信息发送给不同域名。
- WebView2 从本地虚拟来源 `https://pixelrunner.local` 加载打包资源。此地址没有项目中转服务器。
- 窗口「×」隐藏浮窗，PS 菜单可再次打开；退出插件时停止网络任务并关闭窗口线程。
- 新建窗口默认置顶，点击「取消置顶」可关闭；隐藏再打开保留本次窗口的选择。
- RunningHub API Key 保存前检查网址、Bearer 前缀及空格 / 不可见字符；已有异常值查询时显示具体提示。密钥框关闭浏览器自动填充和密码自动保存。
- 保留现有 UXP 存储与离线授权。旧 Electron 设置不会自动迁入。可以用资料包导入应用与提示词，并重新配置 API Key。
- 依赖系统 WebView2；不再分发 Electron 或独立桌面 EXE。

**网络边界：** WinHTTP 绕过 UXP 网络 API，但原生 addon 由 PS 加载，仍可能受针对 Photoshop 进程的防火墙规则影响。系统代理、DNS、证书和云端服务状态也仍然适用。

**实时进度：** RunningHub 的步骤消息通过原生 WinHTTP WebSocket 接收，最终任务状态仍以 REST 查询为准；未收到有效步骤时不估算进度百分比。

**余额查询：** API Key 字段填写密钥字符串；国内版密钥用于国内版，国际版密钥用于国际版。错误码 `806` 表示服务没有找到密钥对应账号，不能据此判断为网络断开。如果提示当前填入的是网址，请在设置中重新粘贴密钥并保存；升级不会覆盖已有配置。

## 开发构建

需要 Node.js 24 与 npm。原生编译使用项目内便携 Zig，不需要全局安装 Visual Studio。

```powershell
npm install
npm run setup:native
npm run build
npm test
npm run test:native
npm run package:win
```

`setup:native` 获取微软官方 WebView2 SDK 和 nlohmann/json 头文件。原生 DLL 通过 Zig 编译为 x64 Windows；可通过环境变量 `PIXELRUNNER_ZIG` 指定其他兼容 Zig 编译器。

- `out/plugin/`：可加载的插件目录，含 manifest、UI、UXP bundle、原生 addon 和 WebView2Loader.dll。
- `out/PixelRunner-Hybrid-0.2.1-Windows/`：用户安装包目录。
- `.tools/`：本机 SDK 和下载缓存，不进版本控制。
- `.build/`：原生编译缓存和验证程序，不进入安装包。

源码：

```text
native/              原生窗口、WinHTTP、最小 UXP ABI 适配
src/host/            UXP 入口与原生网络适配
src/renderer/        WebView2 消息适配、浮窗样式
plugin/              manifest 6 与宿主入口
installer/           PS 自动检测、安装、更新、卸载
scripts/             构建、打包与验证
tests/               网络序列化和权限边界测试
```

本实现没有使用或分发 TT AI 的代码、资源或原生二进制。UXP 原生入口使用公开 ABI 的自行声明；第三方依赖许可随安装包保存。正式发布前还需使用适用版本的 Adobe 官方 SDK 复核 ABI 和分发要求。

## 验证范围

`npm test` 验证 Unicode、图片上传、跳转认证边界、请求取消、进度事件路由、Key 校验及错误输入不覆盖已保存密钥；`npm run test:native` 检查 addon 导出与模拟 UXP ABI、编解码、实际 WinHTTP 请求、RunningHub 余额业务经本机 HTTP 服务的鉴权及 JSON POST、WebSocket 分片收包 / 拒绝 / 取消 / 退出，以及 WebView2 双向通信、默认置顶、隐藏重开和线程重启。工作台页面加载测试使用模拟 PS 响应。

PS 真实插件加载、全部 PS 工具、付费云端调用、PS 忙碌状态和大图需要在实际 Photoshop 中验收。安装器不会在测试时自动修改运行中的 Photoshop。

## 许可

项目代码遵循仓库 GPL-3.0-only。WebView2 SDK/Loader 和 nlohmann/json 保留其许可，见安装包 `plugin/third-party/`。
