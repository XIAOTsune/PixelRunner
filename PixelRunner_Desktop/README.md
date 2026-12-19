# 像素起子桌面版 · Windows 原生浮窗

版本 `3.2.0d`，与原版插件 `3.2.0` 同步，后缀 `d` 表示桌面版。构建时自动读取原版 `PixelRunner/manifest.json`；Adobe manifest 与 npm 内部版本保留数字格式，界面、日志和安装包名称使用带 `d` 的版本。本目录采用 **UXP Hybrid + C++ + Microsoft WebView2**。窗口使用 32px 单行标题栏，取消系统标题栏，保留拖动、边缘缩放、置顶、最小化和最大化。

打开方式与一般 PS 插件相同：先启动 Photoshop，从插件菜单打开像素起子。主界面显示在 Windows 浮窗中，界面与原生组件直接传递消息，无需打开 UXP WebView，也无需选择连接文件夹。

## 安装与打开

需要 Windows 10/11 x64、Photoshop 26.0+、Microsoft Edge WebView2 Runtime。

1. 保存图片并关闭 Photoshop。
2. 完整解压 `PixelRunner-Desktop-3.2.0d-Windows.zip`，不要在压缩包内直接运行。
3. 右键 **安装像素起子（右键以管理员身份运行）.cmd**，选择「以管理员身份运行」，在系统授权窗口选择「是」。普通双击也会自动请求系统授权。
4. 选择要安装的 Photoshop，点击「安装到这里」。
5. 重新打开 Photoshop，选择 **增效工具 / 插件 → 像素起子桌面版 → 打开像素起子工作台**。

如果提示 WebView2 Runtime 不可用，打开包内「WebView2运行时下载」链接，安装微软的 Evergreen Standalone Installer（x64），然后重新打开 PS。

安装器只操作自己在 PS `Plug-ins/PixelRunner_Desktop` 中的组件。更新先暂存校验、备份，再切换版本；失败时恢复原版本。卸载通过包内 **卸载像素起子（保留资料）.cmd**，不会删除其他插件、用户设置或生成图片。PS 运行时会提示保存并关闭，可点击「重试」继续。

本版本使用原生 DLL，尚未签名。当前开发验证不代表所有 PS 版本和安装方式均已通过验收，具体测试结果以交付说明为准。

## 实现方式

```text
Photoshop
  UXP startup / command
    ├─ 现有 PS 文档、选区、蒙版、回贴、工具与授权逻辑
    ├─ 原生网络适配 → 匿名管道 IPC → 独立进程 PixelRunnerNetworkHelper.exe（WinHTTP HTTP/HTTPS & WebSocket）
    └─ pixelrunner-window.uxpaddon
         ├─ 原生本地目录打开（ShellExecuteW，用于自定义音效文件夹等）
         └─ Windows STA 线程 → WebView2 浮窗 → 现有工作台
```

- 构建复用 `../PixelRunner` 的界面、业务模块和 PS 工具。
- 原生浮窗使用 `postWindowMessage / takeWindowMessages`，不通过本地文件夹轮询配对。
- UXP `fetch` 被适配为原生 WinHTTP，支持 JSON、二进制、multipart 上传、取消、超时及结果下载；不声明 UXP 网络权限。
- 跳转由适配层处理，不会自动把 API 认证信息发送给不同域名。
- WebView2 从本地虚拟来源 `https://pixelrunner.local` 加载打包资源。此地址没有项目中转服务器。
- 窗口「×」隐藏浮窗，PS 菜单可再次打开；退出插件时停止网络任务并关闭窗口线程。
- 新建窗口默认置顶，点击「取消置顶」可关闭；隐藏再打开保留本次窗口的选择。
- RunningHub API Key 保存前检查网址、Bearer 前缀及空格 / 不可见字符；已有异常值查询时显示具体提示。密钥框关闭浏览器自动填充和密码自动保存。
- 保存接口与原版保持一致，底层转存到独立的 Windows 用户目录；从旧桌面版 UXP 存储自动迁移，并保留桌面版原有离线授权身份。
- 工作台界面使用系统 WebView2。安装包内的 `PixelRunnerNetworkHelper.exe` 负责全部云端 HTTP/HTTPS 请求及 RunningHub 实时进度 WebSocket。

**独立进程联网（完全隔离 Photoshop）。** 所有云端 HTTP/HTTPS 请求（含上传、提交、查询与结果下载）以及 RunningHub 实时步骤 WebSocket **默认直接通过继承的私有匿名管道，交由同一 Windows 用户下的独立子进程 `win/x64/PixelRunnerNetworkHelper.exe` 发出，完全不经过 `Photoshop.exe` 进程**。助手由 Windows Job Object 托管，请求结束、取消或插件退出时立即退出，不开放本机网络端口。

即使本机防火墙禁止 `Photoshop.exe` 出站联网，桌面版依然可正常完成所有云端调用。若本机启用了严格出站白名单，只需单独放行 Photoshop 插件目录中的 `PixelRunner_Desktop/win/x64/PixelRunnerNetworkHelper.exe`。助手遵循系统代理、DNS 和证书设置；安装器不会修改防火墙规则。

**实时进度：** RunningHub 的步骤消息同样经由独立进程 `PixelRunnerNetworkHelper.exe` 中的 WinHTTP WebSocket 接收，最终任务状态仍以 REST 查询为准；未收到有效步骤时不估算进度百分比。

**余额查询：** API Key 字段填写密钥字符串；国内版密钥用于国内版，国际版密钥用于国际版。错误码 `806` 表示服务没有找到密钥对应账号，不能据此判断为网络断开。如果提示当前填入的是网址，请在设置中重新粘贴密钥并保存；升级不会覆盖已有配置。

## 资料保留与原版导入

- 应用、API 档案、提示词、资料包、主题和设置保存到 `%APPDATA%\PixelRunnerDesktop\data.v1.dat`，与安装目录和 PS 大版本分开。
- 整份资料使用 Windows DPAPI 当前用户加密；原子替换前保留 `data.v1.bak`，主文件异常时尝试恢复上一份有效备份。
- 升级、脚本卸载和重新安装不删除该目录。在同一电脑、同一 Windows 用户下可继续使用。删除 Windows 用户目录或手动删除该目录仍会失去资料；加密文件不能直接复制到另一台电脑使用。
- 首次启动自动读取原版 `com.tsune.pixelrunner` 的 UXP 用户存储，优先当前 PS 版本；没有资料时再查找其他 PS 大版本。
- 自动合并应用、提示词、API 档案和设置。桌面版已有修改优先，API 档案按密钥及区域去重，并修正重复档案 ID；已有有效桌面授权优先；否则仅在原版授权签名与其安装身份校验通过时成对导入。两边均未激活且桌面缺少有效安装身份时，可沿用原版的有效安装身份。仅能导入旧存储中的资料，无法读取标准面板已转存到 UXP secureStorage 的密钥，需要在桌面版重新填写。
- 导入只读取原版，不修改其资料。导入成功后记住状态，以后两边独立保存，不实时同步；没有找到原版时下次启动继续检查。读取暂时失败时显示提示，已有桌面版资料仍可使用。
- 旧桌面版 UXP 存储会保留兼容副本。用户资料写入失败会明确报错，不会悄悄改存到浏览器而显示成功。

## 发给用户的文件

直接分发 `out/PixelRunner-Desktop-3.2.0d-Windows.zip`。它包含：

```text
PixelRunner-Desktop-3.2.0d-Windows/
  安装像素起子（右键以管理员身份运行）.cmd
  卸载像素起子（保留资料）.cmd
  先看这里－安装说明.txt
  files/    程序、安装脚本、校验清单、运行时下载链接
```

构建目录只打包产品文件，不包含本机 API、应用资料、测试资料或用户数据目录。用户只需解压并右键运行安装入口，无需 UXP Developer Tool。

## 开发构建

需要 Node.js 24 与 npm。原生编译使用项目内便携 Zig，不需要全局安装 Visual Studio。

```powershell
npm install
npm run setup:native
npm run build
npm test
npm run test:native
npm run test:installer
npm run package:win
```

`setup:native` 获取微软官方 WebView2 SDK 和 nlohmann/json 头文件。原生 DLL 通过 Zig 编译为 x64 Windows；可通过环境变量 `PIXELRUNNER_ZIG` 指定其他兼容 Zig 编译器。

- `out/plugin/`：可加载的插件目录，含 manifest、UI、UXP bundle、原生 addon 和 WebView2Loader.dll。
- `out/PixelRunner-Desktop-3.2.0d-Windows.zip`：发给用户的压缩包。
- `out/PixelRunner-Desktop-3.2.0d-Windows/`：压缩包对应目录。
- `.tools/`：本机 SDK 和下载缓存，不进版本控制。
- `.build/`：原生编译缓存和验证程序，不进入安装包。

源码：

```text
native/              原生窗口、WinHTTP、加密资料、原版资料读取、最小 UXP ABI 适配
src/host/            UXP 入口、网络、资料迁移与合并
src/renderer/        WebView2 消息适配、浮窗样式
plugin/              manifest 6 与宿主入口
installer/           PS 自动检测、安装、更新、卸载
scripts/             构建、打包与验证
tests/               网络序列化和权限边界测试
```

本实现没有使用或分发 TT AI 的代码、资源或原生二进制。UXP 原生入口使用公开 ABI 的自行声明；第三方依赖许可随安装包保存。正式发布前还需使用适用版本的 Adobe 官方 SDK 复核 ABI 和分发要求。

## 验证范围

`npm test` 验证网络序列化、取消、进度、Key 校验、资料迁移及合并；`npm run test:native` 验证 addon 模拟 ABI、DPAPI 加密、跨进程重开、损坏恢复、LevelDB 表 / Snappy / 分片日志 / 删除 / 校验、实际 WinHTTP 和 WebSocket，以及无系统标题栏窗口、置顶切换、最大化还原、隐藏重开和线程重启。工作台页面加载测试使用模拟 PS 响应。原版存储读取器已对本机原版资料做只读验证。

`npm run test:installer` 在隔离的测试目录验证首次安装、升级、拒绝损坏安装包、卸载和重装，检查用户资料及其他插件始终保留。

PS 真实插件加载、全部 PS 工具、付费云端调用、PS 忙碌状态和大图需要在实际 Photoshop 中验收。安装器不会在测试时自动修改运行中的 Photoshop。

## 许可

项目代码遵循仓库 GPL-3.0-only。WebView2 SDK/Loader 和 nlohmann/json 保留其许可，见安装包 `plugin/third-party/`。
