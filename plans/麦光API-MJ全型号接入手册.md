# 麦光 API｜Midjourney 接入手册

**2026 年 12 月 13 日版**　适用于麦光在线调用，以及通过 API 接入的应用、插件和工作流。

## 01　选模型与看价格

想用 V9，选 `midjourney V9`；要指定 1K 或 2K，选对应的 SM 型号；需要同时参考 2–4 张图，优先选 TL 凯多。Niji 8 有三种入口，调用方式见第 06 节。

| 完整模型 ID（可复制） | 公开基准价 / 次 | 出图与参考图 |
|---|---|---|
| `midjourney V9` | Relax ¥0.60 / Fast ¥1.00 | 4 张单图；支持内容、风格、角色参考 |
| `SM-Midjourney v8.2` | ¥0.80 | 1K，最多 4 张；参考图最多 1 张 |
| `SM-Midjourney v8.2-2K` | ¥1.00 | 2K，最多 4 张；参考图最多 1 张 |
| `TL-Mjdjourney-凯多` | ¥0.60 | 四宫格切分为 4 张；参考图最多 4 张 |
| `KZ-midjourney-niji8-特惠` | ¥0.36 | 目录标注 4 图；参考上限和交付格式待确认 |

> **四张图不等于下四单。** 当前目录中，V9 按速度分档，其余四款为固定价。不要按旧版通用说明把单价再乘四。上述价格取自本站公开目录，两个分组的公开倍率均为 1；账户实际结算请查[使用记录](https://maiguang.top/usage-logs)。

### 不写代码，直接在网页生成

1. 打开[在线调用](https://maiguang.top/playground)，进入图片生成。选择「MJ图片」或「图片集合（用图片的直接用这个分组）」，按完整型号搜索。
2. 输入提示词，选择画幅和该型号提供的参数。V9 可以选择速度、版本、品质和风格；添加参考图时，打开「参考链接」，每行粘贴一个公开 HTTPS 图片链接。
3. 核对价格后点一次生成。等待期间不要重复点击。完成后查看整组图片；断线时先查任务或使用记录，再决定是否重新生成。

### 手册导航

| 章节 | 内容 |
|---|---|
| 02 · 首次接入 | 配置地址和密钥，查询可用模型，提交第一单 |
| 03 · V9 参数 | 速度、版本、比例、品质、三类参考图 |
| 04 · V9 进阶 | 多种参考图组合、提示词参数、冲突排查 |
| 05 · SM v8.2 | 1K 文生图、2K 单图参考、字段类型 |
| 06 · TL 与 KZ | 凯多多图参考、三种 Niji 8 入口与区别 |
| 07 · 结果与排错 | 读取全部图片、异常处理、扣费核对 |

---

## 02　首次接入：先查权限，再提交一次

在[API 密钥](https://maiguang.top/keys)创建令牌，选择「MJ图片」或「图片集合（用图片的直接用这个分组）」。两组的公开目录都列有这 5 款，实际可用范围由你的令牌决定。

| 配置项 | 填写内容 |
|---|---|
| 站点根地址 | `https://maiguang.top` |
| 客户端自动补齐路径时的 Base URL | `https://maiguang.top/v1` |
| 可用模型 | `GET /v1/models`，读取 `data[].id` |
| 图片生成 | `POST /v1/images/generations`，请求体为 JSON |
| 请求头 | `Authorization: Bearer <本站密钥>` 和 `Content-Type: application/json` |

### 第一步：只读查询，不会生成图片

下面的命令适用于 Bash 或 Git Bash。在同一个终端里执行，密钥输入时不回显。不要把密钥写进网页前端、插件安装包或截图。

```bash
MG_SITE='https://maiguang.top'
read -rsp '麦光 API Key: ' MG_KEY; echo
curl -sS "$MG_SITE/v1/models" -H "Authorization: Bearer $MG_KEY"
```

从结果中原样复制模型 ID，保留大小写、空格和后缀。没有看到目标型号时，先检查令牌分组、模型限制和[模型广场](https://maiguang.top/pricing)，不要用猜测的名称提交。

### 第二步：用 V9 Relax 生成四张图（会计费）

确认列表有 `midjourney V9` 再执行。以下命令只发一次，响应保存到 `mj-result.json`。正常完成一单的公开基准价为 ¥0.60。

```bash
curl -sS "$MG_SITE/v1/images/generations" \
  -H "Authorization: Bearer $MG_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary '{
    "model": "midjourney V9",
    "prompt": "清晨的竹林茶室，窗边一只白瓷杯，柔和侧光",
    "speed": "relax", "model_version": "9", "size": "3:2",
    "quality": "standard", "style": "vivid",
    "n": 4, "response_format": "url"
  }' -o mj-result.json -w 'HTTP %{http_code}\n'
unset MG_KEY
```

> 后续各节的 JSON 是替换用的请求体，不是必须依次执行的步骤。每次重新提交都可能产生新费用。使用 SDK 时请关闭生成请求的自动重试，并确认它能传递自定义字段。

---

## 03　V9：速度、版本与参考图

本站模型 ID 是 `midjourney V9`，中间有一个空格。不要使用 `midjourney`、`midjourney_fast` 或 `midjourney_relax` 作为本站模型名。

**只用同步接口** `POST /v1/images/generations`。直接发送 JSON，不加查询参数，不启用流式输出。此型号不使用旧版 `/mj/*`、Gemini 原生协议或异步任务轮询。

### 参数表

| 字段 | 合法值与用途 |
|---|---|
| `model`、`prompt` | 必填字符串。使用完整模型 ID 和非空提示词。 |
| `speed` | 小写 `relax`（省略时默认，¥0.60）或 `fast`（¥1.00）。按提交的档位计费。 |
| `model_version` | 字符串 `"9"`、`"8.2"`、`"7"`、`"6.1"`、`"niji_8"`。在线调用默认 `"9"`。 |
| `size` | 在线画幅：`1:1`、`16:9`、`9:16`、`3:2`、`2:3`、`21:9`。在线默认 `1:1`。 |
| `quality` | `standard` 标准，或 `hd` 高清。部分版本会忽略高清选项，不保证特定像素。 |
| `style` | `vivid` 标准风格，或 `natural` 自然风格（Raw）。 |
| `n` | 建议写数字 `4` 或省略。固定一单四张，不能用它改成一张或两组。 |
| `response_format` | `url` 或 `b64_json`。客户端按实际返回读取。 |
| `stream` | 省略或布尔值 `false`。不接受 `true`。 |

若客户端只能填像素尺寸，可使用 `1024x1024`、`1792x1024`、`1024x1792`、`1536x1024` 或 `1024x1536` 表示构图方向。这些是兼容写法，不是精确输出尺寸承诺。

### 三种参考图，各放一个数组

| 想保留什么 | JSON 字段 | 示例用途 |
|---|---|---|
| 主体与构图 | `image_prompts` | 参考建筑外形、摆放位置 |
| 颜色与质感 | `style_references` | 参考配色、画法、光线 |
| 角色特征 | `character_references` | 参考同一角色的外观 |

每项只放 `source_type` 和 `source_url`，格式见下一节。三类数组均可传多项，未用的字段省略。现有文档未给出各类或合计的确切上限，不应写成“不限张数”。

> 在线调用请用公开 HTTPS 直链；API 接受 HTTP(S) 图片链接。不要传本地路径、`blob:`、Base64、需要登录的分享页或额外的 `weight` 字段。请确保链接在生成期间有效，且你有权使用对应素材。

---

## 04　V9：带参考图的完整示例

下面用 Fast 档生成一组图，公开基准价为 ¥1.00。将三个 `.example` 占位地址替换为可访问的图片直链。只有风格参考时，删掉另外两个数组即可。

```json
{
  "model": "midjourney V9",
  "prompt": "旅行者来到海边灯塔，蓝调暮色，水彩插画 --s 300 --no 文字,水印",
  "speed": "fast", "model_version": "9", "size": "16:9",
  "quality": "hd", "style": "natural", "n": 4, "response_format": "url",
  "image_prompts": [
    {"source_type": "url", "source_url": "https://img.example/coast.jpg"}
  ],
  "style_references": [
    {"source_type": "url", "source_url": "https://img.example/watercolor.jpg"}
  ],
  "character_references": [
    {"source_type": "url", "source_url": "https://img.example/traveler.jpg"}
  ]
}
```

### 高级参数写在提示词末尾

以下写法来自 V9 渠道说明，具体效果取决于所选版本。它们不是新的 JSON 字段，也不自动适用于 SM、TL 或 KZ。

| 目的 | 写法示例 | 说明 |
|---|---|---|
| 风格化、构图变化 | `--s 300`、`--chaos 20` | 前者 0–1000，后者 0–100 |
| 排除元素、指定种子 | `--no 文字,水印`、`--seed 12345` | 种子可为 0；不保证完全复现 |
| 参考图权重 | `--iw 2`、`--sref 图片URL::2` | 分别用于内容图与带权重的风格参考 |
| 怪异度、平铺 | `--weird 300`、`--tile` | 渠道说明标注 V8.1+ / V9 |
| 画质、深度参考 | `--q 1`、`--dref 图片URL` | V9 用法；`--q` 不等于 `quality` |

### 两条容易踩坑的规则

- **画幅或版本不生效：** 提示词里的 `--ar`、`--v`、`--niji`、`--raw`、`--hd` 可能覆盖表单。使用表单控制时，删掉提示词里同类参数。
- **速度只能用 `speed`：** 不要在提示词写 `--fast`、`--relax`、`--turbo`、`--speed`、`--mode`、`--repeat`、`--r` 或 `--draft`。本站会拒绝这类请求。也不要发送重复字段或未定义的顶层参数。

---

## 05　SM v8.2：按型号选择 1K 或 2K

两个型号都使用 `size` 指定画幅，`n` 固定为数字 `1`，表示只提交一次。一次最多返回 4 张单图。分辨率由完整模型 ID 区分，别把 `2K` 填进 `size`。

| 选项 | 1K 标准版 | 2K 高清版 |
|---|---|---|
| `model` | `SM-Midjourney v8.2` | `SM-Midjourney v8.2-2K` |
| `hd` | `false` | `true` |
| 公开基准价 | ¥0.80 / 次 | ¥1.00 / 次 |

### 1K · 纯文字生成

```json
{
  "model": "SM-Midjourney v8.2",
  "prompt": "雨后山间茶室，屋檐上有水珠，远处青山隐入薄雾",
  "size": "16:9", "quality": "1", "hd": false,
  "n": 1, "response_format": "url"
}
```

### 2K · 参考一张图生成

```json
{
  "model": "SM-Midjourney v8.2-2K",
  "prompt": "保持茶室建筑轮廓和机位，改成秋日黄昏，室内亮起暖灯",
  "image": "https://img.example/teahouse.png",
  "size": "3:2", "quality": "1", "hd": true,
  "n": 1, "response_format": "url"
}
```

### 字段检查

- `prompt`：站内 SM 指南给出的上限为 32,768 个字符。这个限制不应直接套用到其他系列。
- `size`：`1:1`、`3:2`、`2:3`、`4:3`、`3:4`、`5:4`、`4:5`、`16:9`、`9:16`、`21:9`。传比例，不传像素尺寸。
- `quality`：字符串 `"0.25"`、`"0.5"`、`"1"` 或 `"2"`，默认 `"1"`。`hd` 是布尔值，不加引号。
- 参考图：最多 1 张。优先用 `image` 传图片直链或图片 Data URL；支持 `images` 时可改传单元素数组，二选一。`response_format` 默认 `url`，也可请求 `b64_json`。

> SM 示例按站内指南和在线调用规格整理。公开目录并未单列 SM 的专用图片端点，第三方客户端对特殊字段的转发也可能不同。先确认当前接入支持相应字段，不能只看 `hd` 就认定输出一定为 2K。

---

## 06　TL 凯多与 KZ Niji 8

### TL 凯多：最多四张参考图

完整 ID 是 `TL-Mjdjourney-凯多`。这里确实写作 `Mjdjourney`，不要自动改成 `Midjourney`。公开基准价 ¥0.60 / 次。按站内 TL 专章，一次任务会把四宫格切为四张单图。

| 字段 | 使用规则 |
|---|---|
| `n` | 固定为数字 `1`，只提交一次 |
| `aspect_ratio` | `1:1`、`16:9`、`9:16`、`4:3`、`3:4`、`3:2`、`2:3`、`21:9`、`9:21` |
| `version` | `--v 8.2`、`--v 7`、`--niji 8`、`--niji 7`；网页默认 `--v 8.2` |
| `image` | 最多 4 个公开图片 URL 组成的数组。TL 专章也列出 `reference_images`，二选一即可 |

**带两张参考图，使用 Niji 8。** 如果只想文生图，删除 `image` 数组。提示词后缀与字段同时使用时，两边的画幅和版本要一致，避免客户端遗漏特殊字段时改变构图。

```json
{
  "model": "TL-Mjdjourney-凯多",
  "prompt": "沿用第一张图的建筑和第二张图的蓝紫色调，夜景插画 --ar 3:4 --niji 8",
  "aspect_ratio": "3:4", "version": "--niji 8", "n": 1,
  "image": ["https://img.example/house.jpg", "https://img.example/colors.jpg"]
}
```

### 想用 Niji 8，三种入口怎么选？

| 入口 | 调用方式 | 公开基准价 / 次 |
|---|---|---|
| V9 版本选择 | `midjourney V9` 配 `"model_version": "niji_8"` | Relax ¥0.60 / Fast ¥1.00 |
| TL 版本选择 | `TL-Mjdjourney-凯多` 配 `"version": "--niji 8"` | ¥0.60 |
| KZ 独立型号 | `KZ-midjourney-niji8-特惠`，型号本身已标明 Niji 8 | ¥0.36 |

### KZ：已确认的信息与接入边界

KZ 在两个分组均有上架，目录标注按次、4 图。它是独立的模型 ID，不是前两种入口的别名。可先通过 `GET /v1/models` 核对权限。

> **尚未确认：** KZ 专属请求字段、画幅枚举、参考图数量、返回四张单图还是一张四宫格。不要直接把 TL 或 V9 示例的模型名换成 KZ。需要立即接入多图参考时，使用上面的 TL 示例。

---

## 07　读取图片、处理异常与核对费用

### 正常响应示意：V9 一次返回四张图

```json
{
  "data": [
    {"url": "https://img.example/1.png"}, {"url": "https://img.example/2.png"},
    {"url": "https://img.example/3.png"}, {"url": "https://img.example/4.png"}
  ]
}
```

遍历整个 `data`，不要只显示 `data[0]`。有 `url` 就读取图片链接，有 `b64_json` 就按 Base64 解码。四张图片是不同构图，不是四个图层。以下 JavaScript 只解析已取得的响应，不会发起新请求。

```js
function readMJ(body, model) {
  const rows = body?.data ?? body?.result?.data;
  const pictures = Array.isArray(rows)
    ? rows.filter(x => x?.url?.trim() || x?.b64_json?.trim()) : [];
  const v9 = model === 'midjourney V9';
  const complete = v9 ? rows?.length === 4 && pictures.length === 4
                      : pictures.length > 0;
  const status = String(body?.status ?? '').toUpperCase();
  const review = !!body?.error || !complete ||
    (v9 ? !!status && status !== 'SUCCESS' : ['FAILED','FAILURE'].includes(status));
  return { pictures, review }; // review 为真时保留原响应，先核对，不自动重发
}
```

### 异常时先查原单

| 现象 | 应该怎么做 |
|---|---|
| 模型找不到、401 或 403 | 检查密钥、分组、可用额度和 `data[].id`。不要用展示名或去掉前缀。 |
| 400 或字段不支持 | 对照所属系列核对字段、类型和参考图链接。V9 不接收 SM 的 `hd` 或 TL 的 `version`。 |
| 429、超时、断网、5xx | 暂停自动提交。先查原任务和[使用记录](https://maiguang.top/usage-logs)，确认未受理后再决定是否重试。 |
| 只有任务号或部分图片 | V9 要求同步四图；不完整时保留响应。其他型号如返回任务号及本站查询地址，只查询原单，不猜测路径。 |
| 显示失败但余额有变动 | HTTP 错误不等于退款到账。若有 `accounting_status`，结合流水核对。未解决时提供时间、模型、任务号、金额和脱敏错误。 |

**安全提示：** 只向确认属于本站的 API 地址发送本站密钥。下载结果、读取参考图或跟随外部链接时，不要附带本站密钥。

**资料依据：** [麦光模型广场](https://maiguang.top/pricing)、[站内 MJ 与 TL 指南](https://maiguang.top/docs)、V9 Relax / Fast 对接说明、在线调用规格与本站请求校验。价格按 2026-12-13 的公开目录核对；本手册不是逐型号付费实测报告。
