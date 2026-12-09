# SM 麦光请求 GPT（OpenAI 兼容协议）接口标准

> **核对范围**：基于当前实装桌面版（`F:\SM MaiGuang\app` 与 `D:\sm-nsis-build\work-1207-0.1\stage\app` 一致，版本 `1208.0.7`）源码静态核对。
> 核心实现文件：[openai-compatible.ts](file:///D:/sm-nsis-build/work-1207-0.1/stage/app/src/providers/openai-compatible.ts)、[model-routes.ts](file:///D:/sm-nsis-build/work-1207-0.1/stage/app/src/providers/model-routes.ts)、[transport.ts](file:///D:/sm-nsis-build/work-1207-0.1/stage/app/src/providers/transport.ts)、[response-boundary.ts](file:///D:/sm-nsis-build/work-1207-0.1/stage/app/src/providers/response-boundary.ts)、[data-url.ts](file:///D:/sm-nsis-build/work-1207-0.1/stage/app/src/providers/data-url.ts)、[bridge.js](file:///D:/sm-nsis-build/work-1207-0.1/stage/app/dist/ui/bridge.js)。

---

## 1. 地址规范与鉴权

### 1.1 Base URL 归一化
- 仅允许 `https://`；`http://` 仅允许本机回环地址（`localhost`、`127.0.0.1`、`[::1]`）。
- 不允许 URL 内携带用户名、密码或 `#hash`。
- 统一按 OpenAI 兼容前缀归一化：去掉末尾斜杠后，如果不以 `/v1` 结尾，自动补全为 `{base}/v1`（幂等，不会出现 `/v1/v1`）。
- 请求中 **禁止自动跟随重定向**（`redirect: "error"`）。

### 1.2 通用请求头
- `Authorization: Bearer <API_KEY>`（未配 Key 时省略）
- `Accept: application/json`
- 生成类 POST 请求额外附带幂等与追踪头：
  - `Idempotency-Key: <idempotencyKey>`
  - `X-Request-Id: <requestId>`
  - `X-SM-Request-Id: <requestId>`
  - 当携带主图且计算出校验和时附带：`X-SM-Image-SHA256: <sha256>`

---

## 2. 协议路由规则（`openai-images` 与 `openai-chat`）

麦光对 GPT / OpenAI 兼容族模型区分两条出图协议与一条纯文本对话协议：
- **模型系列识别**：模型名匹配独立词 `gpt` 归为 `GPT` 系列；匹配 `gpt-image`、`dall-e` 等归为图像模型。
- **路由优先级**：
  1. 用户手工指定（且不与服务端显式能力声明冲突）。
  2. `/v1/models` 探测中服务端显式声明的端点类型（`supported_endpoint_types` 等）：
     - 图像生成类型：`image`、`image-generation`、`openai-images`
     - 图像编辑类型：`image-edit`、`image-edits`、`images-edits`
     - 对话类型：`openai`、`openai-chat`、`chat-completions`
  3. 同一站点同一凭据 90 天内历史成功记录。
  4. 站点默认协议推断（出图默认 `openai-images`，对话默认 `openai-chat`）。
- **单次请求不静默降级重发**：请求发给 `openai-images` 后若失败，不会在后台自动改走 `openai-chat` 重试扣费。

---

## 3. 图像生成与编辑接口（`openai-images`）

### 3.1 端点选择
- **无输入图（文生图）**：`POST {base}/v1/images/generations`
- **有输入图（图生图 / 局部编辑 / 带参考图）**：`POST {base}/v1/images/edits`
  - 优先取 `slot === "source"` 作为主图；若没有主图但有参考图，取第一张 `slot === "reference"` 作为主图，其余参考图按原始顺序追加。

### 3.2 文生图请求体（`application/json`）
```json
{
  "model": "gpt-image-1",
  "prompt": "用户提示词",
  "n": 1,
  "response_format": "url",
  "size": "1024x1024",
  "size_tier": "1k",
  "aspect_ratio": "1:1"
}
```
字段说明：
- `model`（必填）：当前选中的模型 ID。
- `prompt`（必填）：非空提示词字符串。
- `n`（必填）：整数，范围 **1–4**（硬上限 4，防止中转站 422 拒收）。
- `response_format`（必填）：`"url"` 或 `"b64_json"`（由站点配置的交付方式决定，默认 `"url"`）。
- `size`（可选）：像素尺寸字符串 `{width}x{height}`，前端有明确宽高时传入。
- `size_tier`（可选）：`"1k"` | `"2k"` | `"4k"`，分辨率档位。
- `aspect_ratio`（可选）：如 `"1:1"`、`"16:9"`、`"3:4"` 等。
- 说明：`size`、`size_tier`、`aspect_ratio` 按实际有值一并发送，由中转站自行取用其支持的字段。

### 3.3 图生图 / 编辑请求体（`POST {base}/v1/images/edits`）
默认传输方式为 **`multipart/form-data`**（`requestImageMode` 未配置时默认 `multipart`）：
- 表单文本字段：
  - `model`、`prompt`、`n`（字符串）、`response_format`
  - 可选：`size`、`size_tier`、`aspect_ratio`
- 表单文件字段：
  - **仅主图（无额外参考图）**：使用单数键 `image`，文件名为 `source.png` / `source.jpg` / `source.webp`。
  - **主图 + 参考图（多图）**：统一使用数组键 `image[]`，主图永远第一张（`source.<ext>`），随后按序追加参考图（1 张参考图命名为 `reference.<ext>`，多张命名为 `reference-1.<ext>`、`reference-2.<ext>`…）。
- **JSON 传输模式**（仅当站点显式配置为非 `multipart` 且没有多张参考图时）：
  - `Content-Type: application/json`，在 3.2 的 JSON 基础上增加 `"image": "<data URL 或 base64>"`。
  - 多图模式下若配置为非 `multipart`，直接拒绝并报 `PROVIDER_REFERENCE_TRANSFER_UNSUPPORTED`。

### 3.4 输入图片限制
- 允许格式：`image/png`、`image/jpeg`、`image/webp`。
- 单张输入图大小硬上限：**64 MiB**（超出报 `PROVIDER_INPUT_TOO_LARGE`）。
- 仅在有输入图时计算原字节 SHA-256 写入 `X-SM-Image-SHA256`。

---

## 4. 对话协议出图接口（`openai-chat`）

用于仅开放对话端点的图像模型或中转站兼容路径。

- **端点**：`POST {base}/v1/chat/completions`
- **Content-Type**：`application/json`
- **输入图传输**：强制转为 `data:image/<mime>;base64,...` 放入 `messages[0].content` 数组。
- **请求体**：
```json
{
  "model": "模型ID",
  "messages": [
    {
      "role": "user",
      "content": [
        { "type": "text", "text": "用户提示词" },
        { "type": "image_url", "image_url": { "url": "data:image/png;base64,..." } }
      ]
    }
  ],
  "n": 1,
  "size": "1024x1024",
  "size_tier": "1k",
  "aspect_ratio": "1:1",
  "image_config": {
    "aspect_ratio": "1:1",
    "image_size": "1K"
  }
}
```
说明：
- 纯文字无图时，`messages[0].content` 直接为纯文本字符串（兼容不支持多模态数组的老站点）。
- 当 `n > 1`（2–4 张）时，麦光不会把 `n > 1` 压在单次对话请求里，而是**并发拆分为 `n` 次独立请求**（每次 `n: 1`），请求头分别加 `-n0`、`-n1`… 后缀，最后合并所有成功返回的图片。

---

## 5. 纯文本对话接口（如提示词优化）

- **端点**：`POST {base}/v1/chat/completions`
- **适用协议**：`openai-chat` 与 `openai-images` 共用同一 Base，均可调用。
- **超时**：默认 `60,000 ms`（可被站点 `timeoutMs` 覆盖）。
- **请求体**：
```json
{
  "model": "文本模型ID",
  "messages": [
    { "role": "system", "content": "..." },
    { "role": "user", "content": "..." }
  ]
}
```
- **响应提取**：读取 `choices[0].message.content`（兼容纯字符串或 `[{ type: "text", text }]` 数组拼接），无有效文本报 `PROVIDER_OUTPUT_INVALID`。

---

## 6. 探测、余额与异步轮询接口

### 6.1 零成本站点与模型探测
- **端点**：`GET {base}/v1/models`（同时在探测阶段会尝试用户原地址与补 `/v1` 候选，最多 3 个候选，单次超时 `10,000 ms`）。
- **响应校验**：同时检查 `Content-Type` 与正文首字符，拦截返回 200 HTML 首页的假成功；读取 `data` 或 `models` 数组，单次最多保留 200 个模型，提取 `id`、`display_name`、`metadata.type`、`supported_endpoint_types`、`enabled_size_tiers` / `size_tiers` / `resolutions`。

### 6.2 余额查询（依次探测，单次 6 秒超时，遇 401/403 立即停止）
按顺序尝试以下 5 个只读 `GET` 端点，取首个能解析出数值的结果：
1. `{origin}/api/usage/token/` → `data.total_available` / `total_available`
2. `{origin}/v1/balance` → `balance` + `currency`
3. `{origin}/v1/credits` → `data.total_available` / `total_available`
4. `{origin}/v1/dashboard/billing/subscription` → `hard_limit_usd`
5. `{origin}/api/user/self` → `data.quota` / `data.quota_per_unit`（默认 `500000`）

### 6.3 异步任务轮询与取消（如中转站返回任务号而非同步出图）
- 若提交响应返回 `task_no` / `task_id` / `id` / `request_id` 且无直接图片，进入异步轮询：
  - 轮询端点依次尝试：`GET /v1/tasks/{id}` → `/v1/images/midjourney/tasks/{id}` → `/v1/images/tasks/{id}` → `/v1/images/generations/{id}`（404/405 自动试下一路径）。
  - 状态映射：`pending/created/waiting/not_start/submitted/queued` → `queued`；`in_progress/processing/running/generating` → `running`；`succeeded/success/done/completed/finished` → `completed`；`error/failure/failed/canceled/cancelled/timeout` → `failed`。
  - 取消端点：`POST {base}/v1/tasks/{id}/cancel`（仅异步协议启用；标准同步 `openai-images` / `openai-chat` 声明不支持远端取消）。

---

## 7. 响应解析、超时与安全边界

### 7.1 超时与体积上限
- **出图提交 / 读响应超时**：默认 **`180,000 ms`（3 分钟）**，用户配置更长 `timeoutMs` 时优先（配置上限 `600,000 ms`）。
- **响应体大小上限**：标准 JSON 响应上限 **`88 MiB`**；错误响应体仅读前 **`64 KiB`**（限时 `2,000 ms`）。
- **单张 Base64 输出上限**：字符长度上限 **`28,000,000`**（超出报 `PROVIDER_OUTPUT_TOO_LARGE`）。
- **输出图片 URL 长度上限**：**`8,192`** 字符，且禁止控制字符、内嵌账密或泄露 API Key。

### 7.2 图片输出提取规则
1. 顶层检查容器键：`data`、`output`、`images`、`image_urls`、`results`、`result`、`artifacts`（最多向下展开 1 层嵌套，不做全量递归扫描）。
2. `openai-chat` 协议额外从 `choices[].message.content` 中提取 Markdown 图片：`![alt](https://...)` 与 `![alt](data:image/...;base64,...)`。
3. 单条记录优先取 URL（`url` / `image_url` / `imageUrl` / 纯 URL 字符串），其次取 Base64（`b64_json` / `base64` / `result` / 纯 Base64 字符串）。
   - `openai-chat` 模式下外部图片链接强制要求 `https://`（明文 `http://` 报 `PROVIDER_OUTPUT_URL_INSECURE`）。
4. 最多接收 `4` 张有效图；HTTP 200 但提取不到任何合法图片时，**明确报错 `PROVIDER_OUTPUT_INVALID`**，不静默当作成功。
5. 用量与费用回执：提取响应头 `x-oneapi-request-id` / `x-request-id` 及 JSON 中的 `usage`（`prompt_tokens` / `input_tokens`、`completion_tokens` / `output_tokens`、`total_tokens`、`cost` / `total_cost`、`currency`）。

### 7.3 常见错误归类
- `401` / `403` → `PROVIDER_UNAUTHORIZED`（不可重试）
- `404` / `405` / `410` → `PROVIDER_CONTRACT_MISMATCH`（不可重试）
- `408` / `429` → `PROVIDER_RATE_LIMITED`（可重试，尊重 `Retry-After` 头，上限 600 秒）
- `5xx` → `PROVIDER_TEMPORARY_FAILURE`（可重试）
- 非 JSON / HTML 响应 → `PROVIDER_RESPONSE_HTML` / `PROVIDER_RESPONSE_NOT_JSON`
- 幂等防重：同一 `idempotencyKey` 请求体指纹一致时复用在途/已完成结果；指纹不同直接报 `IDEMPOTENCY_KEY_CONFLICT`。所有日志与报错都会对 `apiKey` 自动脱敏为 `[REDACTED]`。
