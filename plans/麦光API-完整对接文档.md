# 麦光 API 使用文档

先用密钥查出可调用的模型，再选择文本、图片或视频接口。下列示例只访问当前麦光站点，不会在本页执行。

## 目录

- [开始接入](#start)
- [拉取可用模型](#models)
- [查询模型价格](#pricing)
- [文本对话与推理](#text)
- [图片生成与编辑](#images)
- [视频生成与下载](#video)
- [余额与用量](#balance)
- [报错排查](#errors)

<a id="start"></a>

## 01 · 开始接入

登录后在 [API 密钥](https://maiguang.top/keys) 创建令牌，选择需要的分组、模型权限和额度。密钥只放在自己的服务端或终端，不要放进网页代码或聊天截图。

示例适用于 Bash（包括 Git Bash）。先在同一终端设置站点地址和密钥；输入密钥时不会回显。命令路径已含版本号，不要给站点地址再加 /v1。

**终端准备**

```bash
MG_SITE='https://maiguang.top'
read -rsp '麦光 API Key: ' MG_KEY; echo
```

兼容客户端若单独要求 OpenAI Base URL，填写 `https://maiguang.top/v1`。请求生成内容可能计费；查模型、价格或用量无需先生成内容。

<a id="models"></a>

## 02 · 拉取可用模型

用将来实际发请求的那把密钥查询。复制 data 数组里每项的 id，原样替换下文的 YOUR_…_MODEL，不要用展示名称。

**列出可用模型**

```bash
curl -sS "$MG_SITE/v1/models" \
  -H "Authorization: Bearer $MG_KEY"
```

**返回结构示意**

```json
{"object":"list","data":[{"id":"MODEL_ID","object":"model"}]}
```

只想得到每行一个模型名？已安装 jq 的终端可以这样筛选：

**只列模型 ID**

```bash
curl -sS "$MG_SITE/v1/models" \
  -H "Authorization: Bearer $MG_KEY" | jq -r '.data[].id'
```

若 data 为空，先确认分组与密钥的模型限制。模型广场是价格目录，不保证其中每个模型都能用这把密钥调用。

<a id="pricing"></a>

## 03 · 查询模型价格

在 [模型广场](https://maiguang.top/pricing) 看展示价格，登录后查看适用分组。程序读取目录使用 GET /api/pricing，不是 /v1/models。若本站要求登录，请在站内模型广场查看，不要用模型密钥代替账户登录。

**读取价格目录**

```bash
curl -sS "$MG_SITE/api/pricing"
```

**按模型 ID 查价格（需要 jq）**

```bash
MODEL='要查询的模型 ID'
curl -sS "$MG_SITE/api/pricing" | jq --arg m "$MODEL" \
  '.data[] | select(.model_name == $m)'
```

按 data[].model_name 匹配。固定计价记录（quota_type=1）查看 model_price；倍率计价记录的 model_ratio、completion_ratio 是倍率，不是金额。若有 billing_mode=tiered_expr 或插件计价规则，还要看适用阶梯、用量单位及分组。不要用一个 model_price 推算所有图片、视频或文本的费用。

找不到模型时，先检查 ID、登录状态及可用分组；目录价不是某次调用的账单，实际消耗请看使用记录。

<a id="text"></a>

## 04 · 文本对话与推理

选择与模型匹配的一种协议即可。下例请求非流式回答；不要用另一种协议的字段读取结果。

### OpenAI · Chat Completions

**发送聊天消息**

```bash
curl -sS "$MG_SITE/v1/chat/completions" \
  -H "Authorization: Bearer $MG_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary '{
  "model": "YOUR_TEXT_MODEL",
  "messages": [
    {
      "role": "user",
      "content": "用一句话介绍麦光。"
    }
  ]
}'
```

读 choices[0].message.content。需要逐段显示时，支持的模型可加 stream: true，逐个读取 SSE 事件中的 choices[0].delta.content，而不是将整段响应当 JSON。深度推理参数如 reasoning_effort 仅限支持的模型；不要依赖模型一定返回思考内容。

### OpenAI · Responses

**发送 Responses 请求**

```bash
curl -sS "$MG_SITE/v1/responses" \
  -H "Authorization: Bearer $MG_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary '{
  "model": "YOUR_TEXT_MODEL",
  "input": "用一句话介绍麦光。"
}'
```

输入字段叫 input。非流式返回从 output 中找到 message，再读取其 content 里 type 为 output_text 的 text；不要读取 choices。

### Anthropic · Messages

**发送 Messages 请求**

```bash
curl -sS "$MG_SITE/v1/messages" \
  -H "x-api-key: $MG_KEY" \
  -H "anthropic-version: 2023-06-01" \
  -H 'Content-Type: application/json' \
  --data-binary '{
  "model": "YOUR_CLAUDE_MODEL",
  "max_tokens": 256,
  "messages": [
    {
      "role": "user",
      "content": "用一句话介绍麦光。"
    }
  ]
}'
```

读取 content 数组内 type 为 text 的块。启用 stream 后，文本增量在 content_block_delta 事件的 delta.text。

### Gemini · generateContent

**发送 Gemini 文本请求**

```bash
MODEL='YOUR_GEMINI_MODEL'
curl -sS "$MG_SITE/v1beta/models/${MODEL}:generateContent" \
  -H "x-goog-api-key: $MG_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary '{
  "contents": [
    {
      "parts": [
        {
          "text": "用一句话介绍麦光。"
        }
      ]
    }
  ]
}'
```

读取 candidates[].content.parts[].text。需要流式时，支持的模型可用 :streamGenerateContent?alt=sse，逐个读取事件中的文本片段。

<a id="images"></a>

## 05 · 图片生成与编辑

### OpenAI 格式：文生图与参考图编辑

**生成一张图片**

```bash
curl -sS "$MG_SITE/v1/images/generations" \
  -H "Authorization: Bearer $MG_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary '{
  "model": "YOUR_IMAGE_MODEL",
  "prompt": "画一只坐在窗边看雨的橘猫",
  "n": 1
}'
```

**编辑本地 reference.png**

```bash
curl -sS "$MG_SITE/v1/images/edits" \
  -H "Authorization: Bearer $MG_KEY" \
  -F 'model=YOUR_EDIT_MODEL' \
  -F 'prompt=将窗外改为雪景，保留橘猫的姿势' \
  -F 'image=@reference.png'
```

编辑示例通过表单发送本地文件，让 curl 自动生成表单边界。仅编辑模型支持参考图；多图、蒙版、size 和 quality 的支持范围因模型而异。

普通 JSON 成功响应：从 data[].url 获取图片，或把 data[].b64_json 解码成图片文件；JSON 本身不是图片。不要把本站密钥附到返回的第三方资源地址。

### Banana / Gemini 原生格式

**原生格式生成图片**

```bash
MODEL='YOUR_BANANA_MODEL'
curl -sS "$MG_SITE/v1beta/models/${MODEL}:generateContent" \
  -H "x-goog-api-key: $MG_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary '{
  "contents": [
    {
      "parts": [
        {
          "text": "画一只坐在窗边看雨的橘猫"
        }
      ]
    }
  ],
  "generationConfig": {
    "responseModalities": [
      "TEXT",
      "IMAGE"
    ]
  }
}'
```

**原生格式参考图编辑（需要 jq）**

```bash
MODEL='YOUR_BANANA_MODEL'
base64 < reference.png | tr -d '\r\n' | jq -Rs '{
  contents: [{parts: [{text:"将窗外改为雪景"},
    {inlineData:{mimeType:"image/png", data:.}}]}],
  generationConfig:{responseModalities:["TEXT","IMAGE"]}
}' | curl -sS "$MG_SITE/v1beta/models/${MODEL}:generateContent" \
  -H "x-goog-api-key: $MG_KEY" -H 'Content-Type: application/json' \
  --data-binary @-
```

编辑示例读取当前目录的 PNG。遍历 candidates[].content.parts[]，找含 inlineData 的项，将 data 做 Base64 解码，按 mimeType 保存。不要把普通 text 当成图片。

### Midjourney（MJ）对接文档

以下规则仅适用于麦光 MJ 模型。请勿套用到其他图片模型。请先用自己的密钥查询可用模型：只有列表返回的模型 ID 才能用于调用。

#### 提交一次，最多四张

使用 Bash。将 MG_SITE 设为麦光实际站点地址（不含 /v1），用 read -rsp 安全输入本站密钥。先 GET /v1/models，从 data[].id 原样复制 MJ 模型名。下例以 Midjourney v8.2-特惠 为例；若列表中没有，不要照抄示例名。

调用 POST /v1/images/generations。n 固定为 1，表示提交一次，不是只要一张图。一次任务最多返回四张单图，不要填 n=4，也不要循环提交四次。

**MJ 单次提交示例**

```bash
MG_SITE='https://请替换为麦光站点域名'
read -rsp '麦光 API Key: ' MG_KEY; echo
curl -sS "$MG_SITE/v1/models" -H "Authorization: Bearer $MG_KEY"

# 确认有该模型后再执行：生成可能计费
curl -sS "$MG_SITE/v1/images/generations" \
  -H "Authorization: Bearer $MG_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"model":"Midjourney v8.2-特惠","prompt":"白色桌面上的陶瓷杯，柔和棚拍光线，无文字。","size":"16:9","n":1,"quality":"1","hd":false}'
```

#### 参数与参考图

model 和 prompt 必填。提示词最多 32768 个字符。size 填宽高比，可选 1:1、3:2、2:3、4:3、3:4、5:4、4:5、16:9、9:16、21:9；不要填像素尺寸。

quality 是字符串："0.25"、"0.5"、"1" 或 "2"，默认 "1"。hd 是布尔值，默认 false；true 表示请求 2K 高清。

参考图最多一张。用 image 或只有一项的 images，二选一；值为可直接访问的 HTTP(S) 图片地址或图片 Data URL，不要填本地文件路径。

#### 读取全部结果与计费

response_format 可填 url（默认）或 b64_json。遍历整个 data 数组：每项取 url 或解码 b64_json，不要只读取 data[0]，也不要假设一定有四项。

MJ 计价单位是单张图，不是整组。按规则先预留四张额度，成功后按实际返回的单图数量结算；四宫格预览不计作第五张。价格以本站模型广场为准，实际扣费以使用记录为准。

#### 断线或等待超时怎么办

超时不代表任务没有受理。已有任务号时保存任务号；如果响应提供 Location，只查询原任务，确认查询地址属于本站后才携带本站密钥。完成后读取 result.data 或统一响应中的 data。不要因断线、等待或未拿到全部图片再次提交。

未拿到任务号时，先核对本站使用记录。若任务失败且返回 accounting_status，请按该字段核对退款进度，不要仅凭 HTTP 状态判断退款已经到账。当前没有把未经本站确认的 MJ 专用异步路径列为可调用接口。

<a id="video"></a>

## 06 · 视频生成与下载

以下为支持 OpenAI 视频兼容接口的模型。生成是异步的：第一次响应是任务凭据，不是视频文件。

### ① 提交一次，保存任务号

**创建视频任务**

```bash
curl -sS "$MG_SITE/v1/videos" \
  -H "Authorization: Bearer $MG_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary '{
  "model": "YOUR_VIDEO_MODEL",
  "prompt": "雨滴从窗沿落下，镜头缓慢推进。"
}'
```

**受理响应示意**

```json
{"id":"task_example","object":"video","status":"queued"}
```

保存实际返回的 id。若模型需要 seconds 或 size，使用模型支持的时长和像素尺寸；参考图、比例和分辨率不是所有模型通用的参数。

### ② 用原任务号查进度

**查询视频任务**

```bash
VIDEO_ID='替换为提交响应中的 id'
curl -sS "$MG_SITE/v1/videos/$VIDEO_ID" \
  -H "Authorization: Bearer $MG_KEY"
```

queued 是排队，in_progress 是生成中：等几秒再查，遇到限流就延长间隔。completed 可下载，failed 则看 error.message。HTTP 200 只说明查询成功，不表示视频已完成。

### ③ 完成后保存成品

**下载已完成的视频**

```bash
curl --fail --show-error "$MG_SITE/v1/videos/$VIDEO_ID/content" \
  -H "Authorization: Bearer $MG_KEY" --output result.mp4
```

此接口返回文件内容而不是 JSON。查询超时先用同一 id 重查；提交超时又没有拿到 id 时，先看使用记录，不要自动重新下单。

<a id="balance"></a>

## 07 · 余额与用量

想看账户还有多少钱？登录 [我的钱包](https://maiguang.top/wallet)。想核对某次调用？打开 [使用记录](https://maiguang.top/usage-logs)。想在程序里看单把密钥的余量？使用下面的只读接口。

**查询当前密钥额度**

```bash
curl -sS "$MG_SITE/api/usage/token/" \
  -H "Authorization: Bearer $MG_KEY"
```

**有限额度的返回示意**

```json
{"code":true,"data":{"total_available":8000,"total_used":2000,"unlimited_quota":false}}
```

data.total_available 是令牌剩余额度，total_used 是令牌累计用量，单位是内部额度，不是人民币数额。unlimited_quota=true 仅表示这把令牌没有单独额度上限，不代表账户余额无限。

只有开启账户额度查询权限，才会另有 data.user_quota.total_available。没有 user_quota 不代表账户余额为零；无需为查余额而扩大密钥权限，直接看钱包即可。

<a id="errors"></a>

## 08 · 报错排查

**`400 / 422` 参数不被接受**

确认请求格式、必填字段和模型 ID；先去掉可选的尺寸、时长、质量，再按该模型支持的参数逐项添加。

**`401` 未通过身份验证**

检查密钥是否完整、是否过期或已被停用。按示例使用正确的鉴权请求头，不要把账户密码当成密钥。

**`403 / 额度不足` 无法调用或余额不足**

先读错误正文，区分模型或分组权限、IP 限制、密钥额度和账户余额。不要只凭状态码判断需要充值。

**`404` 接口或任务不存在**

核对路径是否多写了一次 /v1。查视频时，使用提交时的账户和本站返回的任务号，而不是模型名。

**`429` 请求太频繁**

降低并发；如果响应有 Retry-After，就按它指定的时间再试。视频只重查原任务。

**`5xx / 超时` 服务暂不可用或结果未确认**

读取或查询操作可以稍后重试。生成请求超时不代表没有受理；先查原任务和使用记录，避免重复生成。

**`200 + failed` 请求查到了，但视频没有生成成功**

查看任务 status 和 error.message；不要下载失败任务。排查时保留发生时间、模型名、请求号或任务号，不要提供完整密钥。

[返回开始接入 ↑](#start)
