# AI 精修局部修补

在 Photoshop 选中一张脸，打开「智能磨皮」，点击「读取选区」和「AI 精修」。检测仍使用 768 × 768 的 ABPN DetectionUNet，匀肤使用 512 × 512 的生成器。PixelRunner 结合 ≥0.50 的检测峰值、局部色差和周围皮肤取候选，合并相近区域，避开五官保护区和部分深色小痣，最多处理 12 处。检测结果生成后，只有存在候选才读取修补权重和 Photoshop 原尺寸 RGB 裁片。

修补使用 ModelScope 发布的 ABPN RetouchingNet，输入为 128 × 128 的 NHWC RGB 和已知区域掩码。已知 RGB 归一化到 `[-1, 1]`，待填区域的 RGB 和掩码置零。WebGL2 给出 RGB 预测，渲染器用另一张羽化蒙版融合，并同步降低该处原高频比例。修补像素按文档坐标缓存。预览、1:1、单层加蒙版和高低频组使用同一份缓存。选区覆盖率限制最终融合，透明像素和擦除画笔受到保护。

## 权重与可复现构建

原始 LiteRT 固定在 Hugging Face revision `27853792fc20e63354b60b270bee03e2c787b9e9`。其模型卡标注 Apache 2.0，发布内容包含匀肤和检测两个模型。原始 ModelScope 项目 `damo/cv_unet_skin-retouching` 的模型卡同样标注 Apache 2.0，权重版权属于 Alibaba, Inc. 及其关联公司。ModelScope 源码中的 `RetouchingNet` 和 `GatedConvBNActiv` 描述了联合检查点的推理结构。本次提取其中的 `inpainting_net`，保留卷积步幅、双边填充和近邻上采样，并将推理 BatchNorm 折进卷积。[LiteRT 模型卡](https://huggingface.co/ellyxeo/skin-retouch-gpu/tree/27853792fc20e63354b60b270bee03e2c787b9e9) · [ModelScope 模型卡](https://modelscope.cn/models/damo/cv_unet_skin-retouching) · [ModelScope 推理源码](https://github.com/modelscope/modelscope/tree/60f17a49d694c4e0da62bf63bfd9945f18c085ec/modelscope/models/cv/skin_retouching)

| 原文件 | SHA-256 |
| --- | --- |
| `skin-smooth-512-gpu.tflite`（解 gzip 后） | `c50b14b594f5136bccbf35ff11ea20c075f681ad4d088ecbc24466cdab52b043` |
| `skin-blemish-768-gpu.tflite`（解 gzip 后） | `8dce541ec9c75fec40e85433832b4c781b9b7d7f23dfcbc93635bd222fdccfc5` |
| `joint_20210926.pth`（ModelScope revision `b011563a12af3b2eb02469081892128c15a97edb`） | `c9e1388b19d9334c90db08308c86de208f535920ee381ae8a9cb63484a78351a` |
| 原版 TensorFlow.js 4.22.0 `tf.min.js` | `300dfae273d20b4046f46a06d735688f03675a807561e9bcb5f664eb2f3d2831` |

离线运行依赖隔离后的 TensorFlow.js 4.22.0（Apache 2.0）和随 app bundle 打包的 fflate 0.8.2（MIT）。Apache 2.0 和 MIT 均允许商业使用和再分发，随包保留许可与归属说明。现有人脸关键点资源继续使用其独立运行库。[资产声明](../assets/skin-retouch/ai/NOTICE.txt) · [模型许可](../assets/skin-retouch/ai/model.LICENSE) · [fflate 许可](../assets/skin-retouch/ai/fflate.LICENSE)

从 `PixelRunner` 目录运行。复现时使用 Python 3.10、numpy 2.2.6、tflite 2.18.0 与 PyTorch 2.7.1 CPU。原始检查点只在转换时使用。

```powershell
python scripts/convert-skin-retouch-webgl.py skin-smooth-512-gpu.tflite.gz assets/skin-retouch/ai --storage int8-gzip --inpaint joint_20210926.pth --inpaint-storage int8-gzip --tfjs tf.min.js
python scripts/convert-skin-retouch-webgl.py skin-blemish-768-gpu.tflite.gz assets/skin-retouch/ai --storage fp16-gzip
```

把三份模型的存储参数改成 `fp16`、输出到空目录可生成 B。用 `--inpaint-bits 7` 可复现 7 位实验。生成的 C 权重 SHA-256 如下。

| 权重 | SHA-256 |
| --- | --- |
| 匀肤 | `2088dfe3c4a50766fae7211cce4223b243c53bf95c003df862d57ae49776ecca` |
| 检测 | `9edc68181edeb4c4bbd6cf86916d4e6c5afe9b6432a017737436bf3a5b458e3c` |
| 修补 | `e90dc2b2bf2ce715be0cafd7faaeac630c4b3ce24ab70a89706d3161b3f876ae` |

## 体积

A 为 `eaa52f3` 的 FP16 匀肤、FP16 检测和像素去瑕。B 使用 A 的原精度并接入 FP16 修补。C 是发行候选。下表单位为字节，模型行按「权重 + JSON 图」列出。

| 资产 | A | B | C |
| --- | ---: | ---: | ---: |
| 匀肤 | 26,775,050 + 5,223 | 26,775,050 + 5,223 | 11,659,873 + 5,597 |
| 瑕疵检测 | 36,063,500 + 4,695 | 36,063,500 + 4,695 | 14,170,240 + 4,712 |
| 局部修补 | — | 72,136,380 + 8,257 | 31,369,465 + 8,719 |
| 独立 TensorFlow.js 运行库 | 1,469,920 | 1,469,920 | 1,469,920 |
| AI 目录（工作区） | 64,342,378 | 约 136.49 MB | 58,714,592 |
| UXP 标准发行包展开 | 69.30 MB | 141.47 MB | 63.69 MB |
| UXP 标准发行 ZIP | 42.51 MB | 109.39 MB | 59.90 MB |

以同一台机器的打包脚本重建了 A 和 C。B 用 C 的发行内容替换三份模型后按同一 DEFLATE 等级打包。C 的 Windows ZIP 约 60.91 MB，展开约 67.36 MB，含安装脚本和插件。macOS 界面构建目录约 71.36 MB，含 source map，源码交接 ZIP 约 60.26 MB。原版 UXP 的实际安装目录和 macOS 原生安装包本轮未测，展开总量为安装文件占用的参考。资产逐包只出现一份。原有权重在 ZIP 内已能压缩，加入修补模型后 C 的 UXP ZIP 比 A 增加约 17.39 MB，展开体积减少约 5.61 MB。

无损试验将检测和匀肤的 FP16 字节按张量分成高低字节平面再 gzip，权重分别得到 14.17 MB 与 23.17 MB。最后仅检测采用此方案，C 检测输出与 B 逐元素一致。匀肤的 INT8 版本还节省约 11.51 MB。在正常人像与多肤色样片的融合图中观察肤色、孔纹、光影与渐变，未见由该量化造成的可见退步。检测改 INT8 时，实拍每张图有 0–544 个网格点跨过 0.35，0–411 个跨过 0.50，故保留检测精度。修补用逐输出通道 INT8，重纹理暗红样片的 7 位尝试出现比 B 更显眼的偏粉填补区，保留 8 位。两种 INT8 仅改变存储，推理仍是反量化后的 FP32 WebGL2。

## 实拍与运行数据

固定默认商业参数，强度 88、匀肤 65、祛痘去斑 70、纹理保留 90。同图四列送进共用渲染器按实际像素显示。使用注明许可的 Wikimedia Commons 实拍，本轮没有收到用户原图。先用 `spots`、`acne-2` 和人像调整筛选，其余新增样片用于复核。无法识别完整脸的近景在诊断页中指定裁区，生产界面仍要求检测出一张脸。

- 大痘的高光与暗边明显减弱，仍有红晕和更柔的纹理。结痂样片的白环只弱化了一部分。[大痘 100%](../../diagnostics/skin-retouch-inpainting.local/spots-100.png) · [结痂与发丝 100%](../../diagnostics/skin-retouch-inpainting.local/acne-12-100.png)
- 局部深红印的中心亮度约从 A 的 112.8 提升到 B 的 144.8、C 的 145.3（0–255 亮度）。原印明显变淡，填补区仍可看到一圈较软的纹理与边界。邻近嘴角和胡须处保守，密集的小斑和连续红影仍有残留。[深色印 100%](../../diagnostics/skin-retouch-inpainting.local/acne-2-100.png) · [胡须与嘴角 100%](../../diagnostics/skin-retouch-inpainting.local/acne-11-100.png)
- 正常人像的面部光影与毛孔一致，眉眼、发丝和胡须主体保留。雀斑近景仍可能淡化单个高置信色点，深肤色高光近景中仍有白头未修复。另将这三张图关闭修补、固定检测权重，仅切换匀肤的 FP16 / INT8 版本，实际融合图最大单通道差均为 1/255。[人像 100%](../../diagnostics/skin-retouch-inpainting.local/portrait-100.png) · [雀斑近景 100%](../../diagnostics/skin-retouch-inpainting.local/closeup-100.png) · [深肤色高光 100%](../../diagnostics/skin-retouch-inpainting.local/acne-0-100.png) · [单独匀肤对照](../../diagnostics/skin-retouch-inpainting.local/portrait-smooth-only-100.png) · [匀肤量化记录](../../diagnostics/skin-retouch-inpainting.local/smooth-only.json)
- 在 11 张样片中，B 与 C 的固定 0.35/0.50 面积和候选坐标均相同。100% 融合图 B/C 的最大单通道差为 0–7/255，逐图均值最高约 0.15/255。未保护的重纹理区域中两者均可出现轻微模糊。[诊断汇总](../../diagnostics/skin-retouch-inpainting.local/summary.json) · [逐次推理记录](../../diagnostics/skin-retouch-inpainting.local/results.json) · [样片署名](../../diagnostics/skin-retouch-inpainting.local/credits.md)

Windows、Ryzen 9 8945HS、RTX 4060 Laptop、驱动 616.92，Chromium 158 / ANGLE D3D11。以下是实拍运行的近似平均耗时（ms），加载列为本地 HTTP 读入 / gzip 解包 / 解码与建张量。A 参考 B 的前两步，两套加载使用本轮计时器。

| 模型 | A 加载 / 首推 | B 加载 / 首推 | C 加载 / 首推 | B / C 后续单裁片 |
| --- | --- | --- | --- | --- |
| 匀肤 512 | 74 / 0 / 17 · 1493 | 74 / 0 / 17 · 1493 | 42 / 139 / 30 · 1192 | 每个选区一次 |
| 检测 768 | 111 / 0 / 20 · 858 | 111 / 0 / 20 · 858 | 53 / 210 / 28 · 841 | 每个选区一次 |
| 修补 128 | — | 168 / 0 / 42 · 349 | 97 / 356 / 74 · 314 | 约 50 / 50 |

8–12 处的常见分析，A 参考约 2.3–2.6 s，B 约 3.5–3.8 s，C 约 3.9–4.4 s。首个完全冷启动的修补图编译耗时更长，独立 FP16 对照约 4.0 s，热推理 26–32 ms。固定裁片测试中，256 热推理 108–125 ms，TF.js 纹理池峰值约 537 MB。128 热推理约 26–32 ms，同测试中纹理池约 366 MB。生产阈值下实拍推理后观测到的纹理池最大值约 201 MB。PyTorch 原始 FP32 与转换后的 WebGL2 FP16，128 孔内最大绝对误差 0.00107，256 为 0.00143（模型输出范围 `[-1, 1]`）。128 INT8 孔内均值差 0.0152。图层融合后误差见逐图数据。[原始 PyTorch 对照](../../diagnostics/skin-retouch-inpainting.local/parity.json)

实际 WebView2 滑杆从输入到新画面约 0.26–0.69 s，用缓存裁片且修补推理次数不增加。单一选区分析结束时 TF.js 的前台张量和 GPU 使用字节归零，后端移除，纹理池释放。浏览器 A/B/C 和附加 INT8 对照的进程树粗采样约 2.09 GB 峰值总工作集、2.07 GB 峰值私有提交，包含浏览器、GPU 进程与诊断画布。[WebView2 1:1、局部失败与缺权重记录](../../diagnostics/skin-retouch-inpainting.local/webview2-loupe.txt) · [进程树内存](../../diagnostics/skin-retouch-inpainting.local/host-memory.json)

## 平台

- 原版 UXP 通过共享项目全套测试、磨皮回归与发行包构建。当前 Windows 已安装 Photoshop，尚未在其原版停靠面板中加载本轮包。
- Windows 编译原生插件并生成 Windows ZIP。真实 WebView2 + 模拟 Photoshop 桥接验证了 1:1、AI 开关、滑杆缓存、单层蒙版合成、分层数据、选区空洞、换文档、重新读取取消、单裁片失败和缺修补权重。1:1 与单层蒙版重组的最大差为 0/255。WebView2 的 CSP 拒绝了一次 `wasm-eval` 探测，WebGL2 路径执行成功。真实 Photoshop 回贴及可编辑图层仍待宿主内验收。
- macOS 界面构建、13 项平台单测与源码包已完成。仍需在 Apple SDK 下构建原生插件，并在 WKWebView 实测。
