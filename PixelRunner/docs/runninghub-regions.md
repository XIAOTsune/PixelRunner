# RunningHub 国内版与国际版 API 接入

更新日期：2026-11-11

## 结论

RunningHub 国际版沿用国内版的消费级 API 路径、鉴权方式和主要请求结构，服务基址从
`https://www.runninghub.cn` 切换为 `https://www.runninghub.ai`。插件必须把区域同时用于应用解析、
文件上传、任务提交、结果查询、任务取消和账户查询，不能只替换提交接口。

国内版与国际版应视为两套独立配置。API Key、账户余额以及 AI 应用/工作流 ID 都应与区域一起保存；
用户切换区域时，插件应切换到该区域的 API 档案和应用列表。账户卡片保留余额项，并把账户接口的
`remainPoint` 单独显示为“积分”；不要使用 `remainCoins` 代替积分。

## 接口映射

| 能力 | 方法与路径 | 关键字段 |
| --- | --- | --- |
| AI 应用提交 | `POST /task/openapi/ai-app/run` | `apiKey`, `webappId`, `nodeInfoList`, 可选 `instanceType` |
| 工作流提交（兼容） | `POST /task/openapi/create` | `apiKey`, `workflowId`, `nodeParams` |
| V2 文件上传 | `POST /openapi/v2/media/upload/binary` | Bearer 鉴权，multipart 字段 `file` |
| V2 查询任务结果 | `POST /openapi/v2/query` | Bearer 鉴权，`taskId`；返回 `status`、`results[].url`、`results[].outputType`、`usage.settleMode`、`usage.chargedPoint` |
| V1 查询输出（兼容） | `POST /task/openapi/outputs` | `apiKey`, `taskId`；仅在 V2 不可用或已完成但无结果时回退 |
| 取消任务 | `POST /task/openapi/cancel` | `apiKey`, `taskId` |
| 查询账户 | `POST /uc/openapi/accountStatus` | 请求体字段为小写 `apikey` |

以上接口均使用 `Authorization: Bearer <API Key>`。账户接口返回 `remainMoney`、`remainCoins`、
`remainPoint`、`currentTaskCounts`、`currency` 和 `apiType`。插件把 `remainPoint` 作为独立 `points`
字段返回；缺失时保持空值，不回退到 `remainCoins`。

V2 任务成功结果中的 `usage.settleMode: "POINT"` 与 `usage.chargedPoint` 是积分结算首选字段；聚合
`usage.chargedPoint` 缺失时，可汇总去重后的 `taskUsageList[].usage.chargedPoint`。V1 兼容结果中的
`settleMode: "POINT"` / `chargedPoint` 也用于积分结算，相同任务的多个输出不重复计费。若 V2 成功响应缺少积分结算，
插件会尝试从 V1 输出接口补充结算。结算晚于任务结果时，插件按原区域和任务 ID 在后台重查，卡片也可用「查扣费」手动查询。
国内版和国际版都支持余额估算。插件读取同一区域、同一 API Key 的任务窗口前后余额，扣除该窗口内已确认的逐任务结算后，只有一项扣费能归属到单个任务卡片时才显示「估算」。
多笔未知扣费共享同一段余额变化时，任务卡片显示「平台未返回扣费」。在窗口外提交的任务或其他账户操作也可能影响余额，因此逐任务 API 结算优先。
账户文档没有明确 `remainPoint` 是否仅包含 API 可用付费积分，UI 不应擅自标成“可用积分”。

任务状态和提交响应可能包含数字错误码或平台字符串码。任务卡片只保留经过筛选的安全错误码和预定义中文诊断，不回显或保存原始平台消息及响应；
`804` / `APIKEY_TASK_IS_RUNNING` 与 `813` / `APIKEY_TASK_IS_QUEUED` 表示继续跟踪现有任务，不是失败重试信号。

## 插件约束

- 区域值使用 `cn` 和 `global`，旧配置默认迁移为 `cn`。
- API 档案和应用记录都保存区域；相同 Key 或应用 ID 可以分别存在于两个区域。
- 本地应用存储与资料包均使用 `appsByRegion.cn/global` 分区；旧资料包中无区域信息的应用默认归入 `cn`。
- 提交时把区域复制到任务载荷，后续轮询和取消始终使用任务原区域。
- UXP 通用开发版与正式版均使用源 Manifest 5，`network.domains: "all"` 允许宿主访问国内/国际 API、动态 CDN 和 WebSocket。`.ai` 页面资源仍需加入范围受限的 `webview.domains`；WebView 导航权限与宿主网络权限分别管理。
- 返图会使用 `xiaoyaoyou.com` 下的 RunningHub CDN，也可能按存储区域返回 `myqcloud.com` 或 `volces.com` 下的对象存储域名。WebView 缩略图权限应覆盖这些域名；通用 UXP 正式版通过 Photoshop UXP 下载图片，Windows / macOS 桌面版通过各自的 `PixelRunnerNetworkHelper` 下载。下载器统一使用 `response.arrayBuffer()` 读取图片，并保留截断检测及断点续传。
- V2 轮询只能在 `status` 进入成功终态后接受 `results[]` 中的图片 URL；`RUNNING` 阶段即使提前出现预览或中间产物 URL，也必须继续等待最终结果。
- V2 结果可能是 PNG、JPG 或 WebP；下载时必须按字节签名和响应 MIME 确定临时文件扩展名，不能一律写成 `.png`。
- 国际版 AI 优化默认应用 ID 为 `2077336528350871553`，创成式填充默认应用 ID 为 `2077331388482748417`；用户保存的非空自定义 ID 优先。
- 应用解析默认请求中文元数据，并优先使用响应中的中文名称字段；国际版已有纯英文名称在重新解析时会更新为平台中文原名，用户手动填写的中文名称仍优先。

实时进度只取宿主 WSS 的有效 value/max，标注为“当前步骤进度（非任务总进度）”；REST 是最终状态依据。
详细的区域文档差异、隐私边界与 UXP 手动验证见 [runninghub-progress-privacy.md](runninghub-progress-privacy.md)。

## 官方资料

- 国际版 API 文档目录：https://www.runninghub.ai/runninghub-api-doc-en
- 国内版 V2 查询任务结果：https://www.runninghub.cn/runninghub-api-doc-cn/api-425767306.md
- 适合机器读取的文档索引：https://www.runninghub.ai/runninghub-api-doc-en/llms.txt
- 使用说明：https://www.runninghub.ai/runninghub-api-doc-en/doc-6333420.md
- AI 应用提交：https://www.runninghub.ai/runninghub-api-doc-en/api-425761096.md
- V2 文件上传：https://www.runninghub.ai/runninghub-api-doc-en/api-402739351.md
- 查询任务输出：https://www.runninghub.ai/runninghub-api-doc-en/api-425761034.md
- 取消任务：https://www.runninghub.ai/runninghub-api-doc-en/api-276642709.md
- 查询账户：https://www.runninghub.ai/runninghub-api-doc-en/api-276642710.md
- 错误码：https://www.runninghub.ai/runninghub-api-doc-en/doc-6913925.md
- 国际版消费级 API 控制台：https://www.runninghub.ai/enterprise-api/consumerApi
- 国际版 AI 应用广场：https://www.runninghub.ai/ai-apps
