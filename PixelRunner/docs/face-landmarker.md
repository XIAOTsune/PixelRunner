# 人脸对齐的离线资源

资源放在 `assets/face-landmarker/`，由插件与两端桌面 UI 共用。Face Landmarker 在 WebView 中使用 CPU、WASM 和静态图片模式，每张图最多检测 4 张脸。原图未检出脸时跳过返图检测。同一对预览图在当前面板内复用结果，面板关闭或刷新后丢弃。宿主只缓存形变参数，设置中只保存开关。

| 资源 | 来源 |
| --- | --- |
| SDK | [@mediapipe/tasks-vision 1.4.0](https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-1.4.0.tgz) |
| 模型 | [Face Landmarker float16 v1](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) |
| 运行时、许可证与声明 | SDK 的 `wasm/vision_wasm_internal.wasm`、`LICENSE`、`NOTICE` |

SDK 包的完整性值为 `sha512-XWynWyK9Zv9b7EjFt9gIRLe9GYUubpi0r7y8Tsr/4uoharaPxG1SpntU8l0XT47QenylzuvXnjQBzgnuAamc/g==`。模型和 WASM 的 SHA-256 固定在 `scripts/test-blend-match.mjs`。

## 更新资源

1. 核对上游版本、许可和校验值。保留 SDK 的 LICENSE 和 NOTICE。
2. 保留 `vision.js` 中 PixelRunner 的函数包装和末尾模型初始化代码。按顺序嵌入 SDK 中的 `wasm/vision_wasm_internal.js` 和 `vision_bundle.js`，删除两段代码中的 sourceMappingURL 注释。包装层的 fetch 只提供传入的本地 WASM，禁止 XMLHttpRequest 回退。无需加载远程脚本或模型。
3. 将模型和 WASM 的文件大小更新到 `src/webview/blend-match/face-landmarker.js`，更新测试哈希。宿主每次回传最多 1 MiB，用于不能直接读取本地二进制的 WebView。
4. 运行 `npm run test:blend-match`，再在 WebView 内分别用单人、多人、无人脸的图像验证检测、开关与应用。检查工作区日志的首次加载和检测耗时，确认关闭像素对齐后不会启动模型。
