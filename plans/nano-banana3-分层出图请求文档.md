# 香蕉 3｜分层出图请求文档

麦光接入示例 · 2026 年 12 月 12 日 · 适用于支持分层的 `KZ-gemini-nano-banana-3` 图片接口

**拆一张图，只提交一次。** `n` 固定为 `1`，`layer` 设为 `true`，用 `layer_max_count` 限定最多几层。设为 `4` 表示最多四层，不保证恰好四层。接收方要读取全部返回图片，而不是只取第一张。

## 1. 提交一张原图，最多拆成四层

以下使用麦光预设站点地址。接入其他站点时，替换域名和该站提供的完整模型名。先确认所用账号可访问该模型，且渠道支持分层；只看到“香蕉 3”这个名字不足以确认。

```http
POST https://maiguang.top/v1/images/generations
Authorization: Bearer <你的接口密钥>
Content-Type: application/json
Accept: application/json
```

```json
{
  "model": "KZ-gemini-nano-banana-3",
  "prompt": "将这张商品海报按背景、商品、文字、装饰拆分。保留原画幅、位置、比例和文字内容，不增加新元素。各层使用相同大小的画布，背景单独保留，其余层非主体区域透明，叠放后尽量还原原图。",
  "image": "data:image/png;base64,<原图的Base64>",
  "size": "3:4",
  "resolution": "2k",
  "n": 1,
  "layer": true,
  "layer_max_count": 4,
  "response_format": "url"
}
```

发送前替换密钥和图片占位符，示例按竖版 3:4 海报填写。`image` 传完整的数据地址，保留逗号前的格式声明，逗号后放原图编码，不写本地文件路径。若原图是 JPEG，前缀改为 `data:image/jpeg;base64,`。密钥只放请求头，不写入提示词、日志或分享文件。

若客户端已设置基础地址 `https://maiguang.top/v1`，只追加 `/images/generations`。这条线路有图和无图都提交 JSON，不改走 `/images/edits` 或 `/chat/completions`。

## 2. 换层数、传参考图或直接生成

| 字段 | 填写规则 |
|---|---|
| `model`、`prompt` | 传完整模型名和非空提示词。提示词描述希望怎样拆分，不能代替分层开关。 |
| `layer`、`layer_max_count` | 开启时传布尔值 `true` 和整数 `2` 至 `6`。麦光开启后若未指定上限，按 `4` 发送。关闭时两个字段都省略。 |
| `n` | 分层时固定为数字 `1`，不填层数，也不按层数重复提交。 |
| `size` | 填画幅比例，如 `1:1`、`3:4`、`16:9`，或该线路的 `auto`。拆原图时优先用与原图一致的比例。 |
| `resolution` | 小写 `1k`、`2k`、`4k` 或 `8k`，只选渠道支持的档位。此线路不另传 `size_tier`、`aspect_ratio`。 |
| `response_format` | `url` 请求图片链接；渠道支持时可用 `b64_json` 请求图片编码。 |
| `thinking_level` | 可选。支持时可填 `medium` 或 `high`；默认最简时省略。 |

**主图加参考图：** 删除第 1 节的 `image`，换成下面的 `images` 字段，其他字段保留。第一张是待拆的原图，后面才是参考图。提示词应说明参考图用途，例如“只拆第一张图，第二张仅供识别商品轮廓”。

```json
{
  "images": [
    "data:image/png;base64,<主图的Base64>",
    "data:image/jpeg;base64,<参考图的Base64>"
  ]
}
```

**没有原图，直接分层生成：** 不传 `image` 和 `images`，把提示词改为画面描述，例如“生成一张浅蓝背景的柠檬汽水海报，背景、玻璃瓶、柠檬切片分别成层，画布对齐”。

**保留背景层：** 分层时不要同时请求整图透明底。麦光会省略 `background: "transparent"` 和配套的 `output_format: "png"`。提示词中要求前景透明，不代表渠道一定返回带透明通道的图片。

## 3. 接收结果并检查是否真的分层

下面是结构示例，链接仅为占位。上限设为四层，实际收到三张时应全部保留。

```json
{
  "data": [
    { "url": "https://images.example/layer-1.png" },
    { "url": "https://images.example/layer-2.png" },
    { "url": "https://images.example/layer-3.png" }
  ]
}
```

1. 遍历 `data[]`。有 `url` 就下载该项图片；有 `b64_json` 就解码为图片。保留返回序号，不假定第一张一定是背景。
2. 在同一画布中逐层显示、隐藏，检查前景透明度、画布尺寸、位置和叠放效果。多张完整海报不等于拆出了图层。
3. 需要 Photoshop 文件时，由客户端把各张图片放进同一图层组后另存。此请求不保证返回 PSD、可编辑文字、固定层名或精确还原被遮挡的内容。

## 4. 常见问题

- **只有一张合成图，或成功响应里没有图片：** 先检查是否读取了整个结果数组，再核对模型全名、渠道分层能力和两个分层字段。只有一张图时不能据此确认拆层成功。
- **提示模型或字段不支持：** 查渠道模型清单中的 `supported_parameters`、`supports_layer` 或 `capabilities.layer`。若没有相关说明，向渠道确认。不要把此示例直接套到旧通用文档中的 `nano-banana3` 或 `H原生-nano-banana-3` 原生线路。
- **等待超时：** 先通过请求编号核对任务状态和扣费记录，不要自动换接口重复提交。麦光请求会携带 `X-Request-Id` 和 `Idempotency-Key`；是否能防止重复计费取决于渠道实现。

**核对范围：** 本文依据麦光现有请求实现和 1212.0.9 双端交接记录整理。已用本地模拟核对无图、单图、多图请求和多层接收。此前 Mac 端交接记录注明做过实机分层；本次未向线上提交付费请求，未验证指定账号的模型权限、当前渠道实际返回的层数或 Photoshop 回贴效果。
