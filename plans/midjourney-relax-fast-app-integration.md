# Midjourney Relax / Fast 插件与 App 对接指南

本文说明如何从插件、网页或移动 App 调用 NewAPI 暴露的单次模型 `midjourney`。接口兼容 OpenAI Images API 和 Gemini `generateContent` 两种请求格式。请使用管理员提供的 NewAPI 域名和用户 API Key。

开发接入重点：第 4 节为 UI 提交与轮询代码，第 5 节为品质、比例、版本、参考图和高级功能的字段映射。

## 1. 接入前准备

管理员需要先完成以下配置：

1. 上游渠道已启用模型 `midjourney`，并已将该模型加入用户可访问的分组。
2. 在「系统设置 → 模型定价设置」中搜索 `midjourney`，分别填写 Relax 和 Fast 的单次价格并保存。两档都必须配置，价格单位为美元/次。
3. 为用户创建并启用一个有权调用 `midjourney` 的 NewAPI Key。

客户端只负责提交速度模式，不在客户端计算或传入价格。模型名必须使用 `midjourney`。

可以用模型列表接口确认当前 Key 是否能看到该模型：

```bash
curl 'https://api.momoapi.icu/v1/models' \
  -H 'Authorization: Bearer sk-你的NewAPI密钥'
```

返回的 `data[].id` 中应包含 `midjourney`。未出现时请管理员检查渠道模型、分组可见性和 Key 权限。

## 2. 认证与服务地址

OpenAI API Key 认证：

```http
Authorization: Bearer sk-你的NewAPI密钥
Content-Type: application/json
```

将下文的 `https://api.momoapi.icu` 替换成部署管理员提供的 API 根地址。不要在公开插件代码、网页源码或移动 App 包中硬编码管理员 Key；生产 App 应通过自己的后端安全地签发或代理用户凭证。

## 3. OpenAI Images API

### 请求

```http
POST https://api.momoapi.icu/v1/images/generations
```

```bash
curl -X POST 'https://api.momoapi.icu/v1/images/generations' \
  -H 'Authorization: Bearer sk-你的NewAPI密钥' \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "midjourney",
    "prompt": "一只白鹿站在清晨森林里，薄雾，电影感光线 --ar 2:3 --v 9",
    "speed": "fast",
    "size": "1024x1536",
    "n": 4,
    "response_format": "url"
  }'
```

### 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `model` | 是 | 固定为 `midjourney`。 |
| `prompt` | 是 | 描述要生成的内容。版本、画幅、风格可用结构化字段设置；高级参数写入提示词，见第 5 节。 |
| `speed` | 否 | `relax` 或 `fast`。不传时默认为 `relax`；大小写敏感。 |
| `n` | 否 | Midjourney 固定返回四张图；此字段被忽略，不影响计费次数。 |
| `size` | 否 | 可选画布尺寸/比例；如 `1024x1024`、`1024x1536` 或 `16:9`。 |
| `response_format` | 否 | `url` 或 `b64_json`，具体可用形式取决于渠道返回格式。 |
| `quality`、`style`、`model_version` | 否 | 品质、风格和版本，字段值及 UI 映射见第 5 节。 |

参考图字段及完整结构见第 5 节；所有参考图 URL 必须可被上游直接访问。

### 计费

| 请求中的 `speed` | NewAPI 计价键 | 计费次数 |
|---|---|---:|
| `relax` | `midjourney_relax` | 1 次 |
| `fast` | `midjourney_fast` | 1 次 |
| 未传 | `midjourney_relax` | 1 次 |

返回四张图仍按一个请求计一次。计费使用客户端提交的速度；如果上游 Fast 时长耗尽后自动降级为 Relax，仍按本次提交的 `fast` 价格计费。不要在客户端按张数乘价。

如果管理员给某用户配置了名为 `midjourney` 的专属按次价格，该用户专属价会覆盖模型的 Relax/Fast 分档价；要让用户使用两档分价，应避免给该用户设置覆盖 `midjourney` 的专属单价。

### 响应

同步调用成功时返回图像生成结果。OpenAI 兼容响应通常在 `data` 数组中包含 `url` 或 `b64_json`：

```json
{
  "created": 1797000000,
  "data": [
    {"url": "https://api.momoapi.icu/图片结果地址"},
    {"url": "https://api.momoapi.icu/图片结果地址"},
    {"url": "https://api.momoapi.icu/图片结果地址"},
    {"url": "https://api.momoapi.icu/图片结果地址"}
  ]
}
```

根据实际响应解析 `data[i].url` 或 `data[i].b64_json`；若为 Base64，客户端可用 `data:image/png;base64,<内容>` 展示。图片 URL 的数量和字段取决于上游响应与渠道设置。

## 4. JavaScript / TypeScript 示例

以下代码用于提交表单、查询任务、取得图片结果。第 5 节说明表单控件的字段映射。`buildMidjourneyPayload` 接收 UI 已读取的值，与 React、Vue 或原生 App 的控件实现无关。

```ts
type MidjourneyForm = {
  prompt: string;
  speed: 'relax' | 'fast';
  quality?: 'standard' | 'hd';
  aspectRatio?: '1:1' | '16:9' | '9:16' | '3:2' | '2:3' | '21:9';
  style?: 'vivid' | 'natural';
  version?: '9' | '8.2' | '7' | '6.1' | 'niji_8';
  responseFormat?: 'url' | 'b64_json';
  imageUrls?: string[];
  styleUrls?: string[];
  characterUrls?: string[];
  stylize?: number;
  chaos?: number;
  weird?: number;
  negativePrompt?: string;
  imageWeight?: number;
  qualityValue?: number; // 提示词 --q，与 quality: 'hd' 不同
  seed?: number;
  tile?: boolean;
  depthReferenceUrl?: string;
};

function buildMidjourneyPrompt(form: MidjourneyForm) {
  const parts = [form.prompt.trim()];
  for (const [flag, value] of [
    ['--s', form.stylize],
    ['--chaos', form.chaos],
    ['--weird', form.weird],
    ['--iw', form.imageWeight],
    ['--q', form.qualityValue],
    ['--seed', form.seed],
  ] as const) {
    // 判断 undefined，不用 if (value)，避免把 0 丢掉。
    if (value !== undefined) {
      if (!Number.isFinite(value)) throw new Error(`${flag} 必须是数字`);
      parts.push(`${flag} ${value}`);
    }
  }
  if (form.negativePrompt?.trim()) parts.push(`--no ${form.negativePrompt.trim()}`);
  if (form.tile) parts.push('--tile');
  if (form.depthReferenceUrl?.trim()) parts.push(`--dref ${form.depthReferenceUrl.trim()}`);
  return parts.join(' ');
}

function buildMidjourneyPayload(form: MidjourneyForm) {
  if (!form.prompt.trim()) throw new Error('请输入提示词');
  if (!['relax', 'fast'].includes(form.speed)) throw new Error('速度只能是 relax 或 fast');
  const refs = (urls?: string[]) => {
    const items = (urls ?? []).map((url) => url.trim()).filter(Boolean)
      .map((source_url) => ({ source_type: 'url', source_url }));
    return items.length ? items : undefined;
  };
  // JSON.stringify 会省略 undefined 字段。
  return {
    model: 'midjourney',
    prompt: buildMidjourneyPrompt(form),
    speed: form.speed,
    quality: form.quality,
    size: form.aspectRatio,
    style: form.style,
    model_version: form.version,
    response_format: form.responseFormat ?? 'url',
    image_prompts: refs(form.imageUrls),
    style_references: refs(form.styleUrls),
    character_references: refs(form.characterUrls),
  };
}

const API_BASE = 'https://api.momoapi.icu';

async function imagePost(body: object, apiKey: string, submit: boolean, signal?: AbortSignal) {
  const response = await fetch(`${API_BASE}/v1/images/generations${submit ? '?async=true' : ''}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message ?? `HTTP ${response.status}`);
  return data;
}

async function submitFromUi(form: MidjourneyForm, apiKey: string, signal?: AbortSignal): Promise<string> {
  const data = await imagePost(buildMidjourneyPayload(form), apiKey, true, signal);
  if (typeof data.task_id !== 'string' || !data.task_id) throw new Error('提交结果缺少 task_id');
  return data.task_id;
}

async function waitForImages(
  taskId: string,
  apiKey: string,
  signal?: AbortSignal,
  onProgress?: (status: string, progress: string) => void,
): Promise<Array<{ url: string }>> {
  // 最多查询 200 次；超过后保存 taskId，稍后继续查原任务。
  for (let attempt = 0; attempt < 200; attempt++) {
    signal?.throwIfAborted();
    const result = await imagePost({ id: taskId }, apiKey, false, signal);
    onProgress?.(result.status, result.progress ?? '0%');
    if (result.status === 'SUCCESS') return result.results;
    if (result.status === 'FAILED') {
      throw new Error(result.error ?? result.errorMessage ?? '生成失败');
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  throw new Error(`查询次数已达上限，请稍后继续查询原任务：${taskId}`);
}
```

UI 的“生成”事件使用上面的函数。这里的 `form` 是从控件读取的状态，`apiKey` 是当前用户自己的 Key：

```ts
const generationController = new AbortController();

async function onGenerate(form: MidjourneyForm, apiKey: string) {
  const taskId = await submitFromUi(form, apiKey, generationController.signal);
  // 在此保存 taskId，供关闭/重开页面后继续查询；不要保存管理员 Key。
  const images = await waitForImages(taskId, apiKey, generationController.signal, (status, progress) => {
    console.log({ taskId, status, progress }); // 写入插件自己的任务状态
  });
  return images; // 每项 url 写入插件自己的图片结果状态
}
```

每次新的生成操作创建新的 `AbortController`；停止轮询可调用 `generationController.abort()`；这只停止客户端查询，不取消服务器任务，也不触发退款。网络中断、页面关闭或轮询次数达到上限后，继续查询已保存的 `task_id`，不要自动重新提交生图。若提交时断网且未收到 `task_id`，应先在任务日志核实是否创建成功。

### 异步流程

提交请求：

```http
POST /v1/images/generations?async=true
```

立即返回：

```json
{"task_id":"task_...","status":"pending"}
```

推荐使用相同 Key 轮询兼容状态接口：

```http
POST /v1/images/generations
Content-Type: application/json

{"id":"task_..."}
```

处理中返回 `task_id`、`status` 和 `progress`；完成时 `status` 为 `SUCCESS`，图片在 `results[].url` 中，可为 HTTP URL 或 `data:image/...;base64,...`。失败时 HTTP 仍可能为 200，但 `status` 为 `FAILED`，应读取 `error`，不能只凭 HTTP 200 判断生成成功。

也可以使用 `GET /v1/images/generations/{task_id}`：完成时返回保存的原始协议结果，OpenAI 读取 `data[]`，Gemini 读取 `candidates[]`。普通用户只能查询自己的任务，建议始终使用提交时的 Key。

异步请求会先按选定速度预扣；失败后系统会退款。提交成功表示任务已进入本地队列，不代表图像已生成完成。

## 5. UI 字段到请求字段的映射

把 UI 表单状态映射到请求 JSON 后，随一次生图请求提交。服务端不会接收独立的“品质设置”或“比例设置”请求。

### OpenAI Images 请求映射

| UI 控件 | JSON 字段 | 可用值/示例 | 说明 |
|---|---|---|---|
| 提示词输入框 | `prompt` | `"一只白鹿 --v 9"` | 必填。提示词中的 MJ 参数可以作为最终覆盖值。 |
| 速度选择 | `speed` | `"relax"` / `"fast"` | 不传等同 `relax`，同时决定 Relax/Fast 单次价格。 |
| 图像品质选择 | `quality` | `"standard"` / `"hd"` | 直接发送到请求体；按上游文档，提示词含 `--hd` 时以提示词参数为准。 |
| 比例选择 | `size` | `"1024x1024"`、`"1024x1536"`、`"16:9"` | 服务端原样转发；按上游文档，提示词含 `--ar` 时以提示词参数为准。 |
| 风格选择 | `style` | `"vivid"` / `"natural"` | 直接发送到请求体；按上游文档，提示词含 `--raw` 时以提示词参数为准。 |
| 版本选择 | `model_version` | `"9"`、`"8.2"`、`"7"`、`"6.1"`、`"niji_8"` | 直接发送到请求体；提示词中的 `--v` / `--niji` 优先。 |
| 参考图 URL | `image_prompts` | `[{"source_type":"url","source_url":"https://..."}]` | 放入可被上游访问的图片 URL 数组。 |
| 风格参考 URL | `style_references` | `[{"source_type":"url","source_url":"https://..."}]` | 直接传结构化数组，或按上游文档把 `--sref URL` 放入提示词。 |
| 角色参考 URL | `character_references` | `[{"source_type":"url","source_url":"https://..."}]` | 直接传结构化数组，或按上游文档把 `--cref URL` 放入提示词。 |
| 返回格式 | `response_format` | `"url"` / `"b64_json"` | 选择 URL 或 Base64；最终以渠道返回字段为准。 |

示例：UI 选择“Fast、高清、16:9、V9、Vivid”后，发送：

```json
{
  "model": "midjourney",
  "prompt": "夏天的森林，阳光穿过树叶",
  "speed": "fast",
  "quality": "hd",
  "style": "vivid",
  "size": "16:9",
  "model_version": "9",
  "response_format": "url",
  "n": 4
}
```

示例：UI 选择一张参考图和一个风格参考后，发送（把示例图片地址替换为实际素材 URL）：

```json
{
  "model": "midjourney",
  "prompt": "将参考主体制作成电影感场景",
  "speed": "relax",
  "size": "1024x1536",
  "image_prompts": [
    {"source_type": "url", "source_url": "https://api.momoapi.icu/api/materials/file/参考图令牌"}
  ],
  "style_references": [
    {"source_type": "url", "source_url": "https://api.momoapi.icu/api/materials/file/风格图令牌"}
  ]
}
```

### 比例与品质的准确含义

比例可以直接放到 `size`，例如 `"16:9"`。若插件使用像素尺寸选项，按此表转换；这些字符串表示画幅，不保证返回图片恰好等于该像素数：

| UI 比例值 | `size` 推荐值 | 兼容的尺寸写法 |
|---|---|---|
| 1:1 | `"1:1"` | `"1024x1024"` |
| 16:9 | `"16:9"` | `"1792x1024"` |
| 9:16 | `"9:16"` | `"1024x1792"` |
| 3:2 | `"3:2"` | `"1536x1024"` |
| 2:3 | `"2:3"` | `"1024x1536"` |
| 21:9 | `"21:9"` | 也可在 `prompt` 中使用 `--ar 21:9` |

`quality: "hd"` 是高清选项，`quality: "standard"` 是标准选项。上游文档约定：所选版本不支持 HD 时会忽略高清选项。它与提示词中的画质参数 `--q 1` 是不同参数，也不等同于 Gemini 图像模型的 `1K/2K/4K` 分辨率档位。

`style: "natural"` 表示 Raw 模式；`style: "vivid"` 表示标准风格。版本 `"niji_8"` 表示二次元版本，提示词写法为 `--niji 8`。

### 高级功能如何从 UI 传入

下列功能没有在这份渠道协议中定义单独的顶层 JSON 字段。将控件值拼接到 `prompt`；Gemini 则拼接到 `contents[0].parts[0].text`。第 4 节的 `buildMidjourneyPrompt` 已实现对应转换。

| UI 输入 | 表单状态 | 发送内容 | 取值/条件 |
|---|---|---|---|
| 风格化 | `stylize` | `--s 300`（或 `--stylize 300`） | 0–1000 |
| 混乱度 | `chaos` | `--chaos 50` | 0–100 |
| 怪异度 | `weird` | `--weird 300` | 按渠道文档，V8.1+/V9 |
| 排除元素 | `negativePrompt` | `--no 文字, 水印` | 不是单独的 `negative_prompt` 字段 |
| 图片权重 | `imageWeight` | `--iw 2` | 配合参考图使用 |
| 画质参数 | `qualityValue` | `--q 1` | 按渠道文档为 V9 参数；不替代 `quality` |
| 平铺开关 | `tile` | 开启添加 `--tile`；关闭省略 | 按渠道文档，V8.1+/V9 |
| 种子 | `seed` | `--seed 12345` | 数字；显式的 0 也保留 |
| 深度参考 | `depthReferenceUrl` | `--dref 图片URL` | 按渠道文档，V9；URL 需可访问 |
| 带权重的风格参考 | 提示词参数 | `--sref 图片URL::2` | 需要权重时用此写法，不猜测未定义的 JSON `weight` 字段 |

例如 UI 输入风格化 300、混乱度 0、排除“文字, 水印”、种子 12345，最终请求片段为：

```json
{
  "model": "midjourney",
  "prompt": "夏天的森林 --s 300 --chaos 0 --seed 12345 --no 文字, 水印",
  "speed": "relax",
  "size": "16:9",
  "quality": "standard"
}
```

上表中的版本约束来自本渠道对接文档；NewAPI 保留并转发这些参数，实际生成由渠道处理。不要据此给其他渠道自动启用相同参数。

### 参考图如何取得和提交

先取得可被上游访问的图片 URL，再放入 `image_prompts`、`style_references` 或 `character_references` 数组。数组的每项均为 `{"source_type":"url","source_url":"图片URL"}`，支持发送多项；没有选择图片时省略数组。

可在本站素材库上传图片并复制公网 URL，或使用插件自己的上传服务。素材库 `POST /api/materials` 使用网站用户登录鉴权，并非直接用生图 `sk-` Key 调用的上传接口；插件仅接入生图 Key 时，使用用户提供的素材库 URL 或自己的上传服务。当前 NewAPI 没有上游文档中的 `POST /v1/uploads` 路由。

`C:\...` 本地路径、`file://` 地址和浏览器 `blob:` 地址不能作为上游参考图 URL。提交前确认该 URL 在不携带网站登录 Cookie 的情况下能访问；素材库文件还需要所在存储节点可达。

### 参数优先级与调用范围

按渠道文档，提示词里的 `--ar`、`--v`/`--niji`、`--raw`、`--hd` 优先于同项结构化字段。例如 `size: "16:9"` 同时配上 `prompt: "森林 --ar 1:1"`，按 1:1 处理。要让 UI 的比例选择生效，就不要保留提示词里冲突的 `--ar`。高级输入也不要与用户手写的同名提示词参数重复；示例函数不负责解析或删除手写参数。

速度始终通过 `speed` 或 `generationConfig.speed` 提交以决定计费，不用提示词中的速度参数代替。客户端不传价格，不把 `model` 改成 `midjourney_fast` 或 `midjourney_relax`；这两个名字是服务端计价键。

一次请求固定生成四张图；不要提供通过 `n` 改变张数的调用逻辑。根据渠道文档，本单次接口没有情绪板、编辑器动作、Vary/局部重绘/缩放/U1–U4 等后续操作的调用协议，不能把旧 `/mj/*` 的动作接口直接套用到这些结果上。

### Gemini 请求映射

使用同一份 UI 状态时，按下表转换。品质和 Raw 风格使用已有提示词参数，不猜测文档未定义的 `generationConfig.quality` / `style`。

| UI 输入 | Gemini 请求位置 / 转换 |
|---|---|
| 提示词及高级功能 | `contents[0].parts[0].text`，可以复用 `buildMidjourneyPrompt(form)` |
| 速度 | `generationConfig.speed`，值为 `"relax"` / `"fast"` |
| 比例 | `generationConfig.aspectRatio`，例如 `"16:9"` |
| 高清 / 标准 | 高清向提示词追加 `--hd`；标准不追加 |
| Raw / 标准风格 | Raw 向提示词追加 `--raw`；标准不追加 |
| 版本 | `generationConfig.modelVersion`，例如 `"9"` 或 `"niji_8"` |
| 参考图 | `generationConfig.imagePrompts`，元素为 `{"sourceType":"url","sourceUrl":"图片URL"}` |
| 风格参考 | `generationConfig.styleReferences`，元素同上 |
| 角色参考 | 提示词使用 `--cref 图片URL`；渠道文档没有明确 Gemini 的 `characterReferences` 字段 |

注意两种协议的图片项拼写不同：OpenAI 是 `source_type` / `source_url`，Gemini 是 `sourceType` / `sourceUrl`。上游文档对 Gemini `imageSize` 的取值没有明确列举，本指南使用已明确的 `aspectRatio`，不把 `imageSize: "2K"` 当作高清功能。

例如：Fast、高清、Raw、16:9、V9，再加一张参考图：

```json
{
  "contents": [
    {"role": "user", "parts": [{"text": "夏天的森林，阳光穿过树叶 --hd --raw"}]}
  ],
  "generationConfig": {
    "speed": "fast",
    "aspectRatio": "16:9",
    "modelVersion": "9",
    "imagePrompts": [
      {"sourceType": "url", "sourceUrl": "https://api.momoapi.icu/api/materials/file/图片令牌"}
    ]
  }
}
```

将此 JSON 提交到 `POST /v1beta/models/midjourney:generateContent`，或加 `?async=true` 异步提交；轮询方式见第 4 节。示例图片地址需替换为素材库实际复制的 URL。

## 6. Gemini 原生协议

支持 Gemini `generateContent` 请求格式。速度字段放在 `generationConfig.speed`，不是顶层 `speed`。

```http
POST https://api.momoapi.icu/v1beta/models/midjourney:generateContent
Authorization: Bearer sk-你的NewAPI密钥
Content-Type: application/json
```

```json
{
  "contents": [
    {
      "role": "user",
      "parts": [{"text": "一只白鹿站在清晨森林里，薄雾 --ar 2:3 --v 9"}]
    }
  ],
  "generationConfig": {
    "speed": "fast",
    "aspectRatio": "2:3"
  }
}
```

`generationConfig.speed` 只接受 `relax` 或 `fast`；未传时默认 `relax`。结果按该速度对应的单次价格结算。Gemini 响应中的图像通常位于 `candidates[].content.parts[].inlineData`，其中 `data` 为 Base64 内容。

需要异步提交时，在 URL 末尾加 `?async=true`。返回的 `task_id` 使用第 4 节的接口查询：POST 查询统一读取 `results[].url`；GET 查询保留 Gemini 原始结构，读取 `candidates[].content.parts[].inlineData`。不要把 POST 查询结果当作 `candidates` 解析。

## 7. 错误处理

| HTTP 状态 | 常见原因 | 客户端处理 |
|---:|---|---|
| 400 | 缺少模型/提示词、`speed` 不是 `relax` 或 `fast`、请求 JSON 格式错误 | 修正请求后重试；不要自动改成 Fast。 |
| 401 | Key 无效、已禁用或认证格式错误 | 重新认证，不要重复提交生成任务。 |
| 403 | 用户余额或可用额度不足，或 Key 无权访问模型 | 提示用户检查余额/模型权限。 |
| 404 | 任务不存在、调用方无权查询该任务 | 检查 task_id，并确认使用原用户 Key。 |
| 429 | 触发并发/速率限制 | 延迟重试；轮询使用退避间隔。 |
| 5xx | NewAPI 或上游暂时失败 | 对提交请求使用谨慎重试，先确认是否已拿到 task_id，避免重复计费。 |

错误响应通常为 OpenAI 风格：

```json
{"error":{"message":"错误详情","type":"invalid_request_error","code":"..."}}
```

## 8. 与旧 MJ 代理接口的区别

本指南对应的是单次模型 `midjourney`：

- OpenAI 路由：`POST /v1/images/generations`，速度字段为 `speed`。
- Gemini 路由：`POST /v1beta/models/midjourney:generateContent`，速度字段为 `generationConfig.speed`。

它与旧的 `POST /mj/submit/imagine` 是两套不同接口。旧接口使用 `mode` 字段和 `mj_imagine` 模型能力；不要把 `mode` 传给本指南的 OpenAI/Gemini 路由，也不要把 `speed` 传给旧接口。
