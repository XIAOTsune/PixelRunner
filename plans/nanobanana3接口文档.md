# 香蕉3（Nano Banana 3）接口文档

更新日期：2026-12-09 · 版本：1.0

香蕉3支持文生图、参考图编辑、PDF/视频/YouTube参考、最高8K输出、透明背景、图片超分和多图层图片返回。PDF和视频作为生成图片的参考素材，输出仍为图片。

**适用范围：已开通香蕉3完整高级能力的接入站点。** 请使用平台提供的接入域名；仅能在模型列表看到香蕉3，不代表该站点已上线本文全部功能。本文不表示所有生产站点已经完成升级。

### 墨墨API 主站的 8K 接入范围

主站 增加香蕉3的8K档位。OpenAI Images 使用 `quality: "8K"`（也支持 `size: "8K"`、`size: "8192x8192"` 或 `resolution: "8K"`）；Chat 使用 `image_size: "8K"`；Gemini 使用 `generationConfig.imageConfig.imageSize: "8K"`；异步接口使用 `resolution: "8K"`。页面选择香蕉3后可选8K。

本次  更新仅覆盖8K分辨率，不表示主站已具备本文的 `auto` 比例、透明背景、PDF/视频参考、超分及多图层等完整高级能力。主站仍使用 ，未迁移 Go。

## 1. 接口与认证

| 用途 | 方法与路径 |
| --- | --- |
| 同步生成/编辑/超分，推荐 | `POST /v1/images/generations` |
| Gemini格式生成 | `POST /v1beta/models/nano-banana-3:generateContent` |
| OpenAI Chat格式生成 | `POST /v1/chat/completions` |
| 异步提交任务 | `POST /api/public/v1/images/generate` |
| 查询异步任务 | `GET /api/public/v1/creations/{id}` |

所有示例中的域名、素材URL、API Key、任务ID和签名均为占位内容。`BASE_URL` 是接入站点根地址，**不含 `/v1`**，避免拼成 `/v1/v1/...`。

```bash
export BASE_URL='https://YOUR_API_DOMAIN'
export API_KEY='YOUR_API_KEY'
```

请求头：

```http
Authorization: Bearer YOUR_API_KEY
Content-Type: application/json
```

默认价格与 Pro 同价；实际价格、专属价格和可用额度以账号控制台为准。API Key应保存在服务端。

## 2. 快速开始：自动比例生成

```bash
curl --request POST "$BASE_URL/v1/images/generations" \
  --header "Authorization: Bearer $API_KEY" \
  --header 'Content-Type: application/json' \
  --connect-timeout 10 --max-time 1020 \
  --data '{
    "model": "nano-banana-3",
    "prompt": "设计一张夏日饮品海报，根据内容自动选择适合的画面比例",
    "quality": "2K",
    "aspect_ratio": "auto",
    "response_format": "url"
  }'
```

成功返回HTTP200。以下只展示主要字段：

```json
{
  "created": 1796774400,
  "data": [
    {
      "url": "https://images.example.com/result.png",
      "thoughtSignature": "SIGNATURE_IF_PRESENT"
    }
  ]
}
```

遍历 `data` 数组获取全部结果，不要固定只读取 `data[0]`。签名字段按实际生成结果返回，可能不存在；不得自行生成或修改。图片链接有保存期限，请及时下载到自己的存储。

## 3. 同步 Images 请求参数

请求体为JSON，以下参数用于 `/v1/images/generations`。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `model` | string | 必填，`nano-banana-3`或兼容别名 |
| `prompt` | string | 普通生成/编辑必填；UPSCALE应省略 |
| `quality` | string | `1K`、`2K`、`4K`、`8K`，建议显式设置 |
| `aspect_ratio` | string | `auto`或下方具体比例；UPSCALE应省略 |
| `images` | string[] | 参考图片URL或完整图片Base64 data URI；保留图片顺序 |
| `reference_media` | object[] | PDF、视频、YouTube参考，格式见第6节 |
| `background` | string | `auto`、`opaque`、`transparent` |
| `output_format` | string | `png`或`jpeg`，兼容`jpg`；透明背景必须使用PNG |
| `response_format` | string | `url`或`b64_json`；建议明确设置，8K和多图优先URL |
| `thinking_level` | string | `minimal`、`medium`、`high` |
| `task` | string | 纯超分填写`UPSCALE`；普通生成不传 |
| `generationConfig` | object | 高级参数，见第10节；不能透传任意字段 |

`quality`也可用`resolution`或`generationConfig.imageConfig.imageSize`指定。建议只使用一种写法；同时填写时必须一致。`size: "8192x8192"`会同时约束8K与1:1，不适合与`aspect_ratio: "auto"`组合。

### 比例与分辨率

支持的比例：

```text
auto
1:1、2:3、3:2、3:4、4:3、4:5、5:4
9:16、16:9、21:9、1:4、4:1、1:8、8:1
```

- `auto`表示自动构图；接受`Auto`、`AUTO`，推荐统一写小写。
- 省略比例与显式`auto`含义不同。需要自动构图时请明确传`auto`。
- 固定画布需求请指定具体比例，不要依赖自动模式产生固定尺寸。
- 8K、1:1目标尺寸为8192×8192；其他比例按分辨率档位分配尺寸，不能假定长边总是8192。
- 不支持512/0.5K。需要透明图时明确传`output_format: "png"`。

`output_format`决定图片文件格式；`response_format`决定返回URL还是Base64，两者互不替代。

## 4. 8K与透明背景

发送至同步Images接口：

```json
{
  "model": "nano-banana-3",
  "prompt": "一只红色陶瓷茶杯的产品抠图，主体完整，边缘清晰",
  "quality": "8K",
  "aspect_ratio": "1:1",
  "background": "transparent",
  "output_format": "png",
  "response_format": "url"
}
```

返回PNG保留透明通道，不把白底图当成透明图。`transparent`不能与JPEG组合。

8K透明PNG可能超过100MB，下载和客户端内存预算应按实际文件大小设置。优先使用URL并流式保存，不建议把多张8K图片的Base64同时装入内存。

## 5. 参考图编辑

```json
{
  "model": "nano-banana-3",
  "prompt": "保留参考图中的商品造型，将场景改为暖色木质桌面",
  "images": [
    "https://cdn.example.com/product.png"
  ],
  "quality": "2K",
  "aspect_ratio": "auto",
  "response_format": "url"
}
```

同步接口也支持完整data URI，例如`data:image/png;base64,IMAGE_BASE64`。其中`IMAGE_BASE64`必须替换为真实图片文件编码，不能只传文件路径或裸Base64字符串。

参考图数量、体积受接入站点限制；多图按数组顺序提供。URL必须能直接获取图片文件，不能使用登录页、预览页或需要Cookie的链接。

## 6. PDF、视频与YouTube参考

### 6.1 PDF与MP4

附件格式沿用香蕉2.1的`reference_media`：

```json
{
  "model": "nano-banana-3",
  "prompt": "结合PDF中的品牌信息和视频中的场景设计一张宣传海报",
  "quality": "2K",
  "aspect_ratio": "16:9",
  "response_format": "url",
  "reference_media": [
    {
      "type": "file",
      "mime_type": "application/pdf",
      "url": "https://cdn.example.com/brief.pdf"
    },
    {
      "type": "video",
      "mime_type": "video/mp4",
      "url": "https://cdn.example.com/clip.mp4"
    }
  ]
}
```

| 字段 | 说明 |
| --- | --- |
| `type` | PDF填`file`，视频和YouTube填`video` |
| `url` | 公网下载URL或完整Base64 data URI |
| `mime_type` | 可选，建议填写与实际文件一致的MIME |

香蕉3支持以下内联格式：

```json
{
  "reference_media": [
    {"type": "file", "url": "data:application/pdf;base64,PDF_BASE64"},
    {"type": "video", "url": "data:video/mp4;base64,VIDEO_BASE64"}
  ]
}
```

上面是请求中的附件字段片段，不是完整生成请求；Base64占位内容必须替换。与旧版2.1文档的“附件仅URL”说明不同，**本节明确支持香蕉3的data URI输入**。

### 6.2 YouTube公开链接

```json
{
  "model": "nano-banana-3",
  "prompt": "参考这个视频的角色与场景，设计一张明亮的卡通海报",
  "quality": "1K",
  "aspect_ratio": "auto",
  "reference_media": [
    {
      "type": "video",
      "url": "https://www.youtube.com/watch?v=PUBLIC_VIDEO_ID"
    }
  ],
  "response_format": "url"
}
```

YouTube使用公开、无需登录的视频链接，无需将其伪装成MP4地址。不保证私人、已删除、年龄限制或地区受限视频可读取。其他视频网站的播放页面不能据此视为支持。

### 6.3 附件要求

- PDF/视频URL必须无需额外请求头即可下载；不要使用内网地址或本地路径。
- 签名URL建议至少有效30分钟，并覆盖排队与生成全过程。
- MIME必须与文件内容一致。Gemini入口按MIME区分图片、PDF和视频，不把PDF/视频当成图片。
- 保持`reference_media`的数组顺序；同时提供`images`时，图片输入在前，PDF/视频按附件数组的相对顺序处理。不承诺跨`images`和`reference_media`交错排序。
- 站点请求体、单文件、附件总大小及数量限制均可能影响受理；data URI会增加请求体积。长视频和大文件应优先使用可下载URL。

## 7. UPSCALE图片超分

超分用于保留原图内容并提升分辨率，不是通过提示词重画。

### 2K图片放大到8K

```json
{
  "model": "nano-banana-3",
  "task": "UPSCALE",
  "images": [
    "https://cdn.example.com/source-2k.png"
  ],
  "quality": "8K",
  "output_format": "png",
  "response_format": "url"
}
```

约束：

- 不传`prompt`、`aspect_ratio`、`background`或`reference_media`；相同含义的嵌套字段也不能传。
- 输入为1–14张图片，仍受站点参考图数量上限约束；多图输入不保证逐张一对一输出，单图超分更便于控制结果。
- 输入每边须在16–16384像素内，长短边比不超过8。
- 8K超分要求输入至少达到2K级像素量：不低于2048×2048的90%，以容纳原生尺寸取整。
- 输入图片仍受上传文件体积限制。满足分辨率不等于满足体积限制；超限会明确失败，服务不会偷偷缩小输入图。
- 1K小图需要先独立请求放到2K，再将结果用于8K超分。这是两次任务、两次计费，不会自动追加中间任务。

## 8. 多图层返回

通过提示词要求拆图层，不使用`SVG_LAYERING`、`layers`或`layer_count`参数；也不要用`n`当图层数量控制器。

```json
{
  "model": "nano-banana-3",
  "images": ["https://cdn.example.com/scene.png"],
  "prompt": "将输入图片拆成三个完整画布、像素对齐的独立PNG图层，按底图到前景顺序返回：第一张为干净补全背景，第二张仅红色方块的透明前景，第三张仅蓝色球体的透明前景。各图保持相同画布大小和原位置。必须分别返回三张图片，不是拼接图。",
  "quality": "1K",
  "output_format": "png",
  "response_format": "url"
}
```

响应示意：

```json
{
  "created": 1796774400,
  "data": [
    {"url": "https://images.example.com/layer-1.png", "thoughtSignature": "SIGNATURE_1"},
    {"url": "https://images.example.com/layer-2.png", "thoughtSignature": "SIGNATURE_2"},
    {"url": "https://images.example.com/layer-3.png", "thoughtSignature": "SIGNATURE_3"}
  ]
}
```

服务完整返回实际生成的全部最终图片，保持模型返回顺序、PNG透明通道及可用签名，不只取主图。图层数和内容由模型实际输出决定，**不保证每次严格生成指定数量**；数组顺序也不等于已经验证的语义层级，客户应检查内容再合成。

没有固定`layer_id`、Z坐标或PSD返回。当前不支持SVG图层。思考阶段图片不作为最终图片计数。

## 9. Gemini格式与MIME附件

```bash
curl --request POST "$BASE_URL/v1beta/models/nano-banana-3:generateContent" \
  --header "Authorization: Bearer $API_KEY" \
  --header 'Content-Type: application/json' \
  --connect-timeout 10 --max-time 1020 \
  --data '{
    "contents": [{
      "role": "user",
      "parts": [
        {"text": "结合文档与视频生成宣传海报"},
        {"fileData": {"mimeType": "application/pdf", "fileUri": "https://cdn.example.com/brief.pdf"}},
        {"fileData": {"mimeType": "video/mp4", "fileUri": "https://cdn.example.com/clip.mp4"}}
      ]
    }],
    "generationConfig": {
      "responseModalities": ["TEXT", "IMAGE"],
      "imageConfig": {"imageSize": "2K", "aspectRatio": "auto"},
      "thinkingConfig": {"thinkingLevel": "HIGH"}
    }
  }'
```

内联附件使用`inlineData`；其中`data`是**不含data URI前缀**的标准Base64：

```json
{
  "inlineData": {
    "mimeType": "application/pdf",
    "data": "PDF_BASE64"
  }
}
```

图片声明`image/png`或实际图片MIME，PDF声明`application/pdf`，MP4声明`video/mp4`。YouTube放在`fileData.fileUri`中，并声明视频MIME，例如`video/mp4`。

Gemini响应读取`candidates[].content.parts[]`。图片可用`inlineData`携带Base64，也可用`fileData`携带图片URL；签名在对应part的`thoughtSignature`。保留全部最终图片及顺序，不把`thought: true`的思考图片当成最终图层。

响应结构示意，不保证文本和图片part数量固定：

```json
{
  "candidates": [{
    "content": {
      "role": "model",
      "parts": [
        {"inlineData": {"mimeType": "image/png", "data": "IMAGE_BASE64"}, "thoughtSignature": "SIGNATURE_IF_PRESENT"}
      ]
    },
    "finishReason": "STOP"
  }]
}
```

需要固定URL交付方式时，推荐使用Images接口的`response_format: "url"`。本文不承诺任意Gemini工具、多轮历史或系统指令原样透传。

## 10. 高级配置字段

`generationConfig`可用于上述同步接口及香蕉3异步接口。推荐将同一参数放在一个位置，不重复填写顶层与嵌套别名。

| 字段 | 允许值/说明 |
| --- | --- |
| `imageConfig.imageSize` | `1K`、`2K`、`4K`、`8K` |
| `imageConfig.aspectRatio` | `auto`或第3节列出的具体比例 |
| `imageConfig.background` | `AUTO`、`OPAQUE`、`TRANSPARENT`；嵌套写法使用大写 |
| `imageConfig.task` | `UPSCALE`；普通生成不传 |
| `responseFormat.image.mimeType` | `IMAGE_PNG`或`IMAGE_JPEG`，不是`image/png` |
| `thinkingConfig.thinkingLevel` | `MINIMAL`、`MEDIUM`、`HIGH` |
| `thinkingConfig.includeThoughts` | boolean；不表示返回逐步推理过程 |
| `responseModalities` | `["IMAGE"]`或`["TEXT","IMAGE"]`；必须包含`IMAGE` |
| `temperature` | 0–2 |
| `topP` | 0–1 |
| `topK` | 1–1000的整数 |

透明PNG的嵌套写法：

```json
{
  "generationConfig": {
    "imageConfig": {
      "imageSize": "2K",
      "aspectRatio": "auto",
      "background": "TRANSPARENT"
    },
    "responseFormat": {"image": {"mimeType": "IMAGE_PNG"}},
    "thinkingConfig": {"thinkingLevel": "HIGH"}
  }
}
```

这是高级配置片段，需与模型、提示词等请求字段组合。未列出的高级配置不在本文支持范围内。

## 11. 异步调用

8K、复杂附件和多图层任务推荐使用异步接口，避免长时间保持生成连接。

### 11.1 提交

异步图片引用字段为`image_urls`，同步Images的字段为`images`，不要混用。异步`image_urls`使用公网HTTP/HTTPS图片URL；内联图片请使用同步接口。

```bash
export IDEMPOTENCY_KEY='YOUR_SAVED_UNIQUE_OPERATION_ID'

curl --request POST "$BASE_URL/api/public/v1/images/generate" \
  --header "Authorization: Bearer $API_KEY" \
  --header 'Content-Type: application/json' \
  --header "X-Idempotency-Key: $IDEMPOTENCY_KEY" \
  --data '{
    "model": "nano-banana-3",
    "prompt": "参考商品图片，制作清晰的产品宣传海报",
    "resolution": "2K",
    "aspect_ratio": "auto",
    "image_urls": ["https://cdn.example.com/product.png"],
    "response_format": "url"
  }'
```

异步优先使用`resolution`指定分辨率；`reference_media`用法与同步相同，高级参数可放在`generationConfig`中。不需要传`async: true`或`stream: true`。

HTTP202受理响应示意：

```json
{
  "id": "YOUR_TASK_ID",
  "task_id": "YOUR_TASK_ID",
  "status": "queued"
}
```

立即保存`id`；受理不等于生成成功。

异步8K超分请求示例：

```json
{
  "model": "nano-banana-3",
  "image_urls": ["https://cdn.example.com/source-2k.png"],
  "resolution": "8K",
  "response_format": "url",
  "generationConfig": {
    "imageConfig": {"task": "UPSCALE"},
    "responseFormat": {"image": {"mimeType": "IMAGE_PNG"}}
  }
}
```

### 11.2 查询

```bash
curl "$BASE_URL/api/public/v1/creations/$TASK_ID" \
  --header "Authorization: Bearer $API_KEY"
```

同一任务查询间隔至少5秒；收到429时遵循`Retry-After`。

| `status` | 含义 |
| --- | --- |
| `queued` | 等待执行，继续查询 |
| `processing` | 正在处理，继续查询 |
| `completed` | 完成，读取全部图片 |
| `failed` | 失败，读取错误并停止轮询 |

URL模式成功示意：

```json
{
  "id": "YOUR_TASK_ID",
  "status": "completed",
  "result_urls": [
    "https://images.example.com/layer-1.png",
    "https://images.example.com/layer-2.png"
  ],
  "data": [
    {"url": "https://images.example.com/layer-1.png", "thoughtSignature": "SIGNATURE_1"},
    {"url": "https://images.example.com/layer-2.png", "thoughtSignature": "SIGNATURE_2"}
  ]
}
```

`result_urls`和`data`描述同一组结果，不应拼接成重复图片。需要逐图签名时读取`data`。

提交时使用`response_format: "b64_json"`，查询成功返回：

```json
{
  "id": "YOUR_TASK_ID",
  "status": "completed",
  "data": [
    {"b64_json": "IMAGE_1_BASE64", "thoughtSignature": "SIGNATURE_1"},
    {"b64_json": "IMAGE_2_BASE64", "thoughtSignature": "SIGNATURE_2"}
  ]
}
```

Base64不含data URI前缀。查询时无需重复传返回格式；这是完整JSON响应，不是SSE。

### 11.3 幂等与未知结果

每项业务操作生成并保存一个唯一的`X-Idempotency-Key`，最长128字符。它用于异步受理去重，不是自动重做生成的开关；不要给同一操作换新键重复提交。

如果已经取得任务ID，继续查询原任务。提交超时或断线且未取得任务ID时，保存原幂等键、请求时间及请求信息，先核对原任务；本文示例不自动重发POST。同步接口也不能假定具有相同的幂等保护。

## 12. Chat兼容接口

已有Chat调用方可以继续使用：

```json
{
  "model": "nano-banana-3",
  "messages": [{
    "role": "user",
    "content": [
      {"type": "text", "text": "保留商品外观，将背景改成浅蓝色"},
      {"type": "image_url", "image_url": {"url": "https://cdn.example.com/product.png"}}
    ]
  }],
  "quality": "2K",
  "aspect_ratio": "auto",
  "response_format": "url"
}
```

发送至`POST /v1/chat/completions`。全部结果图片包含在`choices[0].message.content`中；如有逐图签名，位于`message.image_signatures`，每项为`index`和`thoughtSignature`，索引从0开始。使用流式响应时，对应字段位于`delta`。

新接入方推荐Images接口，直接遍历`data[]`更容易处理多图。文本增量或网络分块不代表已生成完整图片；以最终响应为准。

## 13. 保存全部结果图片：Python示例

以下代码读取已保存的Images成功响应，或异步任务完成响应，不会再提交生成请求。先将JSON响应保存为`result.json`。

```python
import base64
import json
from pathlib import Path
from urllib.request import urlopen

result = json.loads(Path("result.json").read_text(encoding="utf-8"))
items = result.get("data")
if not items:
    items = [{"url": url} for url in result.get("result_urls", [])]
if not items:
    raise ValueError("响应中没有最终图片，请先检查任务状态和错误")

output = Path("banana3-results")
output.mkdir(exist_ok=True)

for index, item in enumerate(items):
    path = output / f"image-{index + 1:02d}.bin"
    if item.get("b64_json"):
        path.write_bytes(base64.b64decode(item["b64_json"], validate=True))
    else:
        with urlopen(item["url"], timeout=120) as response, path.open("wb") as file:
            while chunk := response.read(1024 * 1024):
                file.write(chunk)

    with path.open("rb") as file:
        header = file.read(12)
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        suffix = ".png"
    elif header.startswith(b"\xff\xd8\xff"):
        suffix = ".jpg"
    else:
        raise ValueError(f"未知图片格式：{path}")
    path.rename(path.with_suffix(suffix))
    if item.get("thoughtSignature"):
        (output / f"image-{index + 1:02d}.signature.txt").write_text(
            item["thoughtSignature"], encoding="utf-8"
        )
```

保存时不转码、不压缩，可以保留PNG透明通道及原始图片字节。签名应与对应图片一起保存；签名缺失时不要伪造。

## 14. 错误与超时处理

| 情况 | 处理建议 |
| --- | --- |
| 参数错误，如非法比例、参数冲突、透明背景配JPEG | 修正请求后再创建新任务 |
| 401/403 | 检查API Key、账号和模型权限 |
| 429 | 遵循`Retry-After`；已经受理的任务继续查询原ID |
| 附件下载失败 | 核对URL有效期、访问权限、文件本体和MIME |
| 输入图片过小或文件过大 | 根据错误调整输入；超分不会自动缩图或追加中间任务 |
| 生成失败或服务不可用 | 记录返回错误、时间和任务ID，核对任务状态 |
| 504、连接中断、客户端超时 | 结果可能未知，不代表未生成，不自动重复POST |

错误的HTTP状态及包装形式可能受接入站点配置影响。异步查询失败可能返回非2xx状态，客户端仍需读取JSON错误正文；不能只处理HTTP200。流式连接已开始时，HTTP200也不等于最终成功。

复杂任务可能持续数分钟；同步调用建议为客户端和中间代理预留超过16分钟的等待窗口。上面的curl示例等待最多1020秒，这只是客户端等待配置，不是完成时间承诺。更适合长期任务的方式是异步提交后查询。

已返回的图片链接过期、下载失败或签名缺失，都不应触发自动重新生成。保存原任务信息以便核查。
