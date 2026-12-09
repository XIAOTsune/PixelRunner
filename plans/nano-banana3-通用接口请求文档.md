# `nano-banana3` / `H原生-nano-banana-3` 通用接口适配文档

本文档为**通用 API 接入规范**，适用于任意后端、脚本或客户端接入 `nano-banana3` 与 `H原生-nano-banana-3` 图像生成/编辑模型。

---

## 1. 协议与端点（Endpoint）

两个模型均仅支持 **Gemini 原生 `generateContent` 协议**，不走 OpenAI `/v1/images/generations` 或 `/v1/chat/completions`。

- **HTTP 方法**：`POST`
- **基础地址（Base URL）**：`https://maiguang.top`（如你配置的是 `https://maiguang.top/v1`，请求原生接口时需将 `/v1` 替换为 `/v1beta`）
- **路径模板**：

```text
POST {BASE_ORIGIN}/v1beta/models/{urlEncode(model)}:generateContent
```

- **两个模型的实际请求地址**：
  - `nano-banana3`：
    ```text
    https://maiguang.top/v1beta/models/nano-banana3:generateContent
    ```
  - `H原生-nano-banana-3`（**必须对模型名做 URL 编码**）：
    ```text
    https://maiguang.top/v1beta/models/H%E5%8E%9F%E7%94%9F-nano-banana-3:generateContent
    ```

> **禁止使用的端点（实测报错）**：
> - `POST /v1/images/generations` → 返回 `HTTP 500`（`not supported model for image generation`）
> - `POST /v1/chat/completions` → 返回 `HTTP 503 / 504`

---

## 2. 认证与请求头（Headers）

```http
Content-Type: application/json
Accept: application/json
Authorization: Bearer <YOUR_API_KEY>
x-goog-api-key: <YOUR_API_KEY>
```

> 建议同时携带 `Authorization: Bearer` 与 `x-goog-api-key`，可兼容各类 Gemini / 中转网关鉴权配置。

---

## 3. 请求体结构与核心约束

### 3.1 字段说明

| 字段路径 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `contents` | `Array` | 是 | 对话内容数组，单轮生图/改图传 1 条 `{ "role": "user", "parts": [...] }` |
| `contents[0].parts` | `Array` | 是 | 文本提示词 `{ "text": "..." }` + 可选输入图片 `{ "inlineData": { "mimeType", "data" } }` |
| `generationConfig.responseModalities` | `string[]` | 推荐必填 | 固定传 `["TEXT", "IMAGE"]` |
| `generationConfig.imageConfig.aspectRatio` | `string` | **必填** | **不可省略，且不可传 `"auto"`**，必须传明确的 `宽:高` 字符串（详见 3.2） |
| `generationConfig.imageConfig.imageSize` | `string` | 否 | 清晰度档位：`"1K"`、`"2K"`、`"4K"`（大写；省略时默认输出 1K） |

### 3.2 关键适配规则（必读）

1. **`aspectRatio` 必须显式传入**
   - 省略 `aspectRatio`、省略整个 `imageConfig`、或传入 `"auto"`，上游均会在约 1 秒内直接返回 `HTTP 503 / 504`（`bad_response_status_code`）。
   - 支持的标准比例：
     ```text
     "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"
     ```
   - 如果调用方业务存在「自动比例」选项，建议在发请求前做如下兜底转换：
     - **有输入图（图生图）**：读取主图宽高比 `width / height`，按对数距离 `Math.abs(Math.log((w / h) / (rw / rh)))` 匹配最接近的标准比例。
     - **无输入图（文生图）**：默认补 `"1:1"`。
2. **清晰度参数位置**
   - `imageSize` 必须放在 `generationConfig.imageConfig.imageSize`（不能放在 `generationConfig.imageSize` 顶层，否则会被静默忽略并退回 1K）。
3. **多张出图**
   - 不要依赖 `candidateCount > 1`；若一次需要生成 N 张图，请并发发起 N 个独立的单张 `:generateContent` 请求。
4. **输入图片格式**
   - `inlineData.data` 为**纯 Base64 字符串**，不能带 `data:image/png;base64,` 前缀。
   - `inlineData.mimeType` 支持 `image/png`、`image/jpeg`、`image/webp`。

---

## 4. JSON 请求示例

### 4.1 文生图（Text-to-Image）

```json
{
  "contents": [
    {
      "role": "user",
      "parts": [
        {
          "text": "A minimalist red apple on a clean white studio background, soft natural lighting"
        }
      ]
    }
  ],
  "generationConfig": {
    "responseModalities": ["TEXT", "IMAGE"],
    "imageConfig": {
      "aspectRatio": "16:9",
      "imageSize": "2K"
    }
  }
}
```

### 4.2 图生图 / 多参考图编辑（Image-to-Image）

```json
{
  "contents": [
    {
      "role": "user",
      "parts": [
        {
          "text": "保持第一张图的主体构图不变，融合第二张图的暖色调光线风格"
        },
        {
          "inlineData": {
            "mimeType": "image/png",
            "data": "<主图纯Base64>"
          }
        },
        {
          "inlineData": {
            "mimeType": "image/jpeg",
            "data": "<参考图纯Base64>"
          }
        }
      ]
    }
  ],
  "generationConfig": {
    "responseModalities": ["TEXT", "IMAGE"],
    "imageConfig": {
      "aspectRatio": "3:4",
      "imageSize": "2K"
    }
  }
}
```

---

## 5. 响应格式与解析规范

成功时返回 `HTTP 200`，图像位于 `candidates[].content.parts[]` 中。

### 5.1 响应示例

```json
{
  "candidates": [
    {
      "content": {
        "role": "model",
        "parts": [
          {
            "inline_data": {
              "mime_type": "image/jpeg",
              "data": "/9j/4AAQSkZJRgABAQEB..."
            }
          }
        ]
      },
      "finishReason": "STOP",
      "index": 0
    }
  ],
  "modelVersion": "nano-banana-3",
  "usageMetadata": {
    "promptTokenCount": 758,
    "candidatesTokenCount": 2071,
    "totalTokenCount": 2829
  }
}
```

### 5.2 响应解析要点

1. **同时兼容下划线与驼峰字段名**：实测响应中可能返回 `inline_data` / `mime_type`，也可能返回 `inlineData` / `mimeType`，解析时必须两者兼认。
2. **跳过思考过程片段**：若某个 `part` 带有 `"thought": true`，应跳过它，只取最终输出图。
3. **兼容 URL 形式兜底**：部分网关可能返回 `fileData.fileUri` / `file_data.file_uri`，建议一并兼容。

---

## 6. 多语言调用示例

### 6.1 cURL

```bash
# 请求 H原生-nano-banana-3（中文模型名已 URL 编码）
curl -X POST "https://maiguang.top/v1beta/models/H%E5%8E%9F%E7%94%9F-nano-banana-3:generateContent" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <YOUR_API_KEY>" \
  -H "x-goog-api-key: <YOUR_API_KEY>" \
  -d '{
    "contents": [{"role": "user", "parts": [{"text": "A cozy sunlit cafe interior, film photography"}]}],
    "generationConfig": {
      "responseModalities": ["TEXT", "IMAGE"],
      "imageConfig": {
        "aspectRatio": "16:9",
        "imageSize": "2K"
      }
    }
  }'
```

### 6.2 Python（标准库，无第三方依赖）

```python
import base64
import json
import urllib.parse
import urllib.request


def generate_banana3(
    api_key: str,
    prompt: str,
    model: str = "H原生-nano-banana-3",  # 或 "nano-banana3"
    aspect_ratio: str = "1:1",          # 必填，不能为 None 或 "auto"
    image_size: str = "1K",             # "1K" | "2K" | "4K"
    input_images: list[tuple[str, bytes]] | None = None,  # [(mime_type, raw_bytes), ...]
    base_origin: str = "https://maiguang.top",
    timeout: int = 180,
) -> list[tuple[str, bytes]]:
    encoded_model = urllib.parse.quote(model, safe="")
    url = f"{base_origin.rstrip('/')}/v1beta/models/{encoded_model}:generateContent"

    parts: list[dict] = [{"text": prompt}]
    for mime, raw in (input_images or []):
        parts.append({
            "inlineData": {
                "mimeType": mime,
                "data": base64.b64encode(raw).decode("ascii"),
            }
        })

    payload = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "responseModalities": ["TEXT", "IMAGE"],
            "imageConfig": {
                "aspectRatio": aspect_ratio,
                **({"imageSize": image_size} if image_size else {}),
            },
        },
    }

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Authorization": f"Bearer {api_key}",
            "x-goog-api-key": api_key,
        },
        method="POST",
    )

    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    outputs: list[tuple[str, bytes]] = []
    for cand in data.get("candidates", []):
        for part in cand.get("content", {}).get("parts", []):
            if part.get("thought") is True:
                continue
            inline = part.get("inlineData") or part.get("inline_data")
            if inline and inline.get("data"):
                mime = inline.get("mimeType") or inline.get("mime_type") or "image/jpeg"
                outputs.append((mime, base64.b64decode(inline["data"])))
    return outputs
```

### 6.3 Node.js（原生 `fetch`）

```js
export async function generateBanana3({
  apiKey,
  prompt,
  model = "H原生-nano-banana-3", // 或 "nano-banana3"
  aspectRatio = "1:1",           // 必填，不能省略或传 "auto"
  imageSize = "1K",              // "1K" | "2K" | "4K"
  inputImages = [],              // [{ mimeType: "image/png", base64: "..." }]
  baseOrigin = "https://maiguang.top",
  timeoutMs = 180_000,
}) {
  const url = `${baseOrigin.replace(/\/+$/, "")}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const parts = [
    { text: prompt },
    ...inputImages.map((img) => ({
      inlineData: { mimeType: img.mimeType, data: img.base64 },
    })),
  ];

  const body = {
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig: {
        aspectRatio,
        ...(imageSize ? { imageSize } : {}),
      },
    },
  };

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${apiKey}`,
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}: ${await resp.text()}`);
  }

  const json = await resp.json();
  const outputs = [];
  for (const cand of json?.candidates ?? []) {
    for (const part of cand?.content?.parts ?? []) {
      if (part?.thought === true) continue;
      const inline = part?.inlineData ?? part?.inline_data;
      if (inline?.data) {
        outputs.push({
          mimeType: inline.mimeType ?? inline.mime_type ?? "image/jpeg",
          base64: inline.data,
        });
      }
    }
  }
  return outputs;
}
```

---

## 7. 常见报错与排查速查

| 现象 / 状态码 | 常见原因 | 解决方法 |
|---|---|---|
| `HTTP 503 / 504`（约 1 秒内快速返回） | 未传 `generationConfig.imageConfig.aspectRatio`，或传了 `"auto"` | 必须传入明确比例（如 `"1:1"`、`"16:9"`、`"3:4"`） |
| `HTTP 500`（`only imagen models are supported`） | 请求了 `/v1/images/generations` | 改用 `/v1beta/models/{model}:generateContent` |
| `HTTP 404` | 路径写成了 `/v1/models/...`，或中文模型名未做 URL 编码 | 确认使用 `/v1beta/models/...` 并对模型名执行 `encodeURIComponent` |
| 返回 `200` 但解析不到图片 | 只读了 `inlineData` 未兼容 `inline_data` | 同时兼容 `inlineData` / `inline_data` 与 `mimeType` / `mime_type` |
| 选了 `4K` 但实际只出 `1K` | `imageSize` 放错层级 | 确保放在 `generationConfig.imageConfig.imageSize` |
| 4K 超时或响应被截断 | 客户端超时过短或响应体大小限制过小 | 超时设为 `180s–300s`，响应体上限建议 ≥ `20 MB`（4K 单张约 6 MB Base64） |
