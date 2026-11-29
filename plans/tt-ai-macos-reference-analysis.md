# TT AI 2.5.1 macOS 实现参考

日期：2026-11-29。

用户指定：`E:\BaiduNetdiskDownload\TT AI V2.5.1\TT AI V2.5.1\TT AI_V2.5.1_macOS\TT_AI_macOS_installer`。

静态检查确认：外层包含中文说明、`.command` 安装器和 `TT_AI_protected.zip`。manifest 6 声明 UXP Hybrid addon、PS 最低 24.2、startup 加载；内层有 `mac/arm64/ttai-main-window.uxpaddon` 与 `mac/x64/ttai-main-window.uxpaddon`。安装器将插件部署到 `/Applications/Adobe Photoshop*/Plug-ins/TTAI_PS_Plugin`，使用 AppleScript 请求管理员权限。说明文件明确称 Objective-C++ / WKWebView 浮窗。

本次只读取安装脚本，未执行参考包、安装器或原生库。REA 仅对 `js/_86b154a8z.js` 做有限静态分析，其余 100 个 JS 文件没有分析；混淆动态关系仍未知。`inspect_macho` 在 Windows 被工具明确拒绝，原因是缺少 macOS 原生分析工具，因此没有声称核实其原生调用链。归档 inventory 与文件头识别可确认双架构文件布局，但不证明运行行为。

参考安装器包含删除旧插件和清理组件隔离标记的步骤，仅作为待审查的目标内容；没有执行这些命令。本项目自行实现带校验、暂存与回滚的安装器，不全局关闭 Gatekeeper，不修改 Photoshop.app 本体。

PixelRunner_Macos 设计：复用原版界面与业务、Windows 版 JS 序列化和资料合并；平台窗口采用 Cocoa/WKWebView，网络采用 NSURLSession，独立资料采用 Keychain 保护密钥及加密文件；首次只读复制原版 UXP 用户资料。

记录身份：

- 内层 ZIP SHA-256：`a2e1c71dc2284ae0a437e31764e8f3824c92621790a19277a174339a37de6491`。
- arm64 addon 文件 SHA-256：`c3c2cc8bee71c3005c72a251a3d794586b5574e4f5724a8f2debf4b6de950512`。
- REA archive inspection：`ev_dfb96823d95d4e4d746362ed650c218512085f89ca0b2c4cac21b0ffce7ae632`。
- REA extraction：`ev_29fec37b21010178c23f8b6e4d88a91674ef4d3dbafae951824bfad29cef4baa`。
- REA selected JS analysis：`ev_f1928c0754b05c89d795734d0c2905ef32ec4300a635b13ada876b6ad6ea8d20`。

当前机器没有 Mac。平台源码和安装器需在 Mac 上编译、签名与真实 PS 验收后才可称可安装版本。源码交接包单独命名，不用缺失原生组件的目录充当用户安装包。
