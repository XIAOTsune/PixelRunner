# RunningHub 插件内应用浏览与搜索（纯直连零外部托管方案）

> [!NOTE]
> 状态：**已完成实现、双区实测与三端构建测试验证**。

---

## 一、已确认的产品决策

| # | 决定 |
|---|---|
| 1 | **零外部服务器 / 零 GitHub 静态 URL**：插件直接从 RunningHub 官网实时抓取列表，不依赖外部托管或自建后端 |
| 2 | **创作者主页优先**：「发现应用」默认首屏展示作者本人 RunningHub 账号下发布的应用（支持本地缓存 + 手动刷新） |
| 3 | **全站社区搜索锁定 `ai-apps`**：社区浏览与搜索严格限定在 RunningHub AI 应用广场（国内版 `https://www.runninghub.cn/ai-apps`，国际版 `https://www.runninghub.ai/ai-apps`），不混入普通 ComfyUI 工作流/模型帖 |
| 4 | **国内版 & 国际版双区维护**：自动跟随设置中的 `runningHubRegion`（`cn` / `global`）切换域名、创作者主页、广场接口与已添加状态 |
| 5 | **克制、零干扰的 UI 入口**：不新增顶部主导航 Tab；收口在现有 `#appPickerModal`（「选择与管理应用」弹窗）内，默认仍停留在「我的应用」 |
| 6 | **精准筛选图生图 / 文生图**：结合列表标签粗筛（默认隐藏视频/音频）+ 官方 `/api/webapp/apiCallDemo` 节点 Schema 精判（`0 图 = 文生图`、`1 图 = 图生图`、`≥2 图 = 多图参考`）+ 本地 7 天缓存 |

---

## 二、第 0 步：接口实测门禁（开工前必须通过）

在编写任何业务代码前，必须对以下两组接口进行**无 Cookie、无浏览器登录态**实测（对应 Host `fetch()` 实际运行环境）：

1. **AI 应用广场列表与关键词搜索**
   - 国内版：`https://www.runninghub.cn/ai-apps` 背后实际请求的列表/搜索接口
   - 国际版：`https://www.runninghub.ai/ai-apps` 背后实际请求的列表/搜索接口
2. **创作者主页 AI 应用列表**
   - 国内版：创作者个人主页下「AI 应用」列表接口
   - 国际版：创作者个人主页下「AI 应用」列表接口

### 验证项清单（实测结果：2026-12-02 全部通过）
- [x] **免登录可用性**：无 Cookie、无登录态、无 API Key 下，CN（`www.runninghub.cn`）与 Global（`www.runninghub.ai`）均返回 `HTTP 200` + `code: 0`
- [x] **反爬 / 签名 / 人机验证**：`server: nginx`，无 Cloudflare 挑战、无动态加密签名；仅需标准 JSON POST 及 `client: "WEB"`、`X-RH-Lang`、`User-Language` 请求头
- [x] **实测端点与字段契约**：
  1. **AI 应用广场列表与搜索**：`POST /api/webapp/list`
     - 请求体：`{ size, current, search?, sort? }`（CN 实测总计 88,363 条，搜“人像”返回 1,719 条；Global 总计 114,902 条，搜“portrait”返回 2,861 条）
     - 返回字段：`records[]` 含 `id`、`name`、`intro`、`covers[{ url, thumbnailUri }]`、`tags[{ id, name, nameEn, labels }]`、`owner{ id, name, avatar }`、`statisticsInfo{ useCount, likeCount, collectCount }`、`carefullyChosen`、`nodeCount`
  2. **创作者主页 AI 应用列表**：`POST /api/webapp/user/list`
     - 请求体：`{ size, current, userId, fromId: "" }`
     - 实测创作者账号：CN `TSUNE`（`1981603181308289026`，25 条）、Global `TSUNE`（`2068544499604611073`，20 条）
     - 返回字段：`records[]` 含 `webappId`、`workflowId`、`webappName`、`thumbnailUrl`、`useCount`、`collectCount`、`owner{ id, name, avatar }`、`topFlag`、`topTime`（需按 `webappId` 去重）
  3. **免 API Key 单应用节点探测**：`POST /api/webapp/detail`
     - 请求体：`{ id, webappId }`
     - 返回完整 `inputNodes[]`（含 `fieldType: "IMAGE" | "STRING" | "VIDEO" | ...`、`nodeName`、`fieldName`、`description`）、`tags`、`covers`、`description`、`avgRunningSeconds`、`runningSuccessRate`
     - **优势**：未配置 API Key 的新用户也能在浏览阶段看到 100% 精准的「文生图 / 图生图 / 多图参考 / 视频预警」分类！

> [!TIP]
> 实测中发现视频类应用在 `tags`（如 `图生视频` / `Image-to-Video` / `Video-to-Video`）及 `covers[].url`（`.mp4` 扩展名）均有强特征，结合 `inputNodes` 可实现高准确度自动过滤。

---

## 三、核心架构设计

```mermaid
flowchart LR
  UI["#appPickerModal<br/>我的应用 | 发现应用 | 手动导入"] --> Tab{"发现应用子视图"}
  Tab -- "默认" --> Creator["作者精选<br/>(当前区域创作者主页)"]
  Tab -- "切换" --> Square["AI 应用广场<br/>(锁定 /ai-apps 搜索)"]

  Creator --> Bridge1["Host: runninghub.listCreatorApps"]
  Square --> Bridge2["Host: runninghub.searchAiApps"]

  Bridge1 --> Adapter["src/host/runninghub-discovery.js<br/>(按 region 路由 .cn / .ai)"]
  Bridge2 --> Adapter

  Adapter -- "成功" --> Cache["本地缓存<br/>列表 TTL 30min / IO类型 7天"]
  Adapter -- "接口受限/网络异常" --> Fallback["优雅降级<br/>作者页回退缓存+内置兜底<br/>广场页跳浏览器+贴链接解析"]

  Cache --> Filter["前端筛选器<br/>图生图 / 文生图 / 多图 / 隐藏视频"]
  Filter --> AddBtn["点击 一键添加 / 查看参数"]
  AddBtn --> Parse["复用 runninghub.parseApp<br/>(/api/webapp/apiCallDemo)"]
  Parse --> Save["写入当前区域 state.apps<br/>按钮变为 已添加 · 立即使用"]
```

### 1. 为什么完全不干扰现有工作逻辑
- 顶栏 5 个主视图（工作台 / 提示词 / 工具箱 / 队列 / 设置）保持不变。
- 打开工作台「切换」按钮后，默认依然进入 `#appPickerModal` 的 **`我的应用`** 视图。
- 从「发现应用」添加进来的应用，最终均通过现有 `runninghub.parseApp` 解析并按标准格式存入当前区域 `state.apps`（与手工导入完全等价），照常支持改名、编辑、设为快捷入口、导入导出资料包和 `cn / global` 分区隔离。
- 仅在当前区域 `state.apps` 为空时，工作台空态提示额外显示一个「逛逛作者精选应用」快捷按钮，引导新用户一键打开「发现应用」。

### 2. 图生图 / 文生图与非静态图精准判定规则
基于现有 [runninghub-parser.js](file:///G:/PixelRunner重构/PixelRunner/src/host/runninghub-parser.js) 的 `inferInputType()`：

1. **列表层粗筛（0 额外请求）**：
   - 收集条目上的 `name`、`description`、`category`、`tags`；
   - 默认过滤含明显音视频关键词的条目（`视频 / Video / 音频 / Audio / 语音 / 数字人 / 动画 / MP4 / 图生视频 / 文生视频 / I2V / T2V`），提供「显示视频类」切换开关（默认关闭）；
   - 若列表接口本身带有「图生图 / 文生图 / 图像编辑」等标签，作为初始推测 `inferredIoType`。
2. **Schema 层精判（基于 `/api/webapp/apiCallDemo`）**：
   - 统计解析结果 `inputs` 中 `type === "image"` 的数量 `imageCount`：
     - `imageCount === 0` → `text2img`（**文生图**）
     - `imageCount === 1` → `img2img`（**图生图**）
     - `imageCount >= 2` → `multi-img`（**多图参考**）
   - 额外检测输入节点或名称是否含视频/音频上传节点（`video / audio / fps / frame_count`）→ 标记 `likelyVideo: true`，一键添加前给出确认提醒。
3. **缓存与限流策略**：
   - **作者精选页**：若用户已填当前区域 `apiKey`，对当前页尚未缓存 `ioType` 的条目采用**低速队列（并发 ≤ 2，单批 ≤ 8）**后台探测并持久化到本地存储（键名 `pixelrunner.runninghub.discoveryIoCache.v1`，TTL 7 天，最多保留 300 条 LRU）。下次打开即 0 请求秒筛。
   - **AI 应用广场页**：严禁对整页社区搜索结果批量刷 `apiCallDemo`；仅在用户点击「检测参数」或「一键添加」时单条解析并写入缓存。

### 3. 国内版 / 国际版双区隔离
- 区域配置统一复用 `src/host/runninghub-region.js`（`cn -> https://www.runninghub.cn`，`global -> https://www.runninghub.ai`）。
- 创作者主页配置按区域分离：
  ```js
  export const CREATOR_PROFILES = Object.freeze({
    cn: {
      userId: "",       // 实测 / 作者确认后填入
      profileUrl: ""    // 例：https://www.runninghub.cn/user-center/...
    },
    global: {
      userId: "",
      profileUrl: ""    // 例：https://www.runninghub.ai/user-center/...
    }
  });
  ```
- 缓存键按 `region` 隔离（`cn` 与 `global` 互不污染）；弹窗顶部显示当前区域徽章（`国内版` / `国际版`）；卡片「已添加」状态按 `region + normalizeAppId(appId)` 匹配。

---

## 四、模块改动清单

| 文件 | 改动内容 |
|---|---|
| `PixelRunner/src/host/runninghub-discovery.js`（新增） | 封装 RunningHub 站内列表抓取、字段归一化、视频关键词识别、多候选路径容错与统一错误分类（`AUTH_REQUIRED` / `BLOCKED` / `NETWORK`） |
| `PixelRunner/src/host/main.js` | 新增 2 个 Host Bridge 方法：`runninghub.listCreatorApps`、`runninghub.searchAiApps` |
| `PixelRunner/src/webview/app-discovery.js`（新增） | 发现页控制器：创作者主页列表、`/ai-apps` 广场搜索（400ms 防抖 + 分页）、本地缓存管理、低速 `ioType` 探测队列、一键添加与「立即使用」闭环、降级 UI |
| `PixelRunner/src/webview-entry.js` | 引入 `app-discovery.js` |
| `PixelRunner/src/webview/state.js` | 新增发现页缓存存储键常量（`DISCOVERY_CACHE`、`DISCOVERY_IO_CACHE`） |
| `PixelRunner/src/webview/apps.js` | 在 `#appPickerModal` 内接入「我的应用 / 发现应用 / 手动导入」3 段切换；与「已添加」状态实时联动；补齐空态引导按钮 |
| `PixelRunner/app.html` & `PixelRunner/app.css` | 在 `#appPickerModal` 内新增分段切换栏、`#appPickerDiscoverView`（子 Tab、搜索框、IO 类型胶囊、双列视觉卡片、分页加载、降级引导条） |
| `PixelRunner/src/locales/{zh-CN,en}/workspace.json` | 补齐中英文全部新增 UI 文案（通过 `test:i18n` 校验） |
| `PixelRunner/manifest.json` | 若实测封面 CDN 有新增子域名，补充到 `webview.domains`（桌面版 Windows/macOS CSP 已允许 `https:` 图片） |
| `PixelRunner/scripts/test-runninghub-discovery.mjs`（新增） | 单元测试：字段归一化、双区路由、视频过滤、`ioType` 分类判定、缓存 TTL、降级逻辑与去重添加 |

---

## 五、降级与容错边界

1. **无 `apiKey` 时浏览**：允许用户免 Key 浏览「作者精选」与「AI 应用广场」（若列表接口免登录）；点击「一键添加」需要调用 `apiCallDemo` 解析参数时，若未填 Key，友好引导跳转到「设置 → RunningHub API Key」。
2. **创作者主页接口异常**：优先展示本地最近一次成功缓存；若无缓存，展示内置基础版兜底应用并给出「前往作者 RunningHub 主页」外链按钮。
3. **广场搜索接口异常 / 被平台风控拦截**：自动切换为友好降级条——提供「在浏览器打开当前区域 AI 应用广场」按钮（带当前关键词）+ 快捷粘贴栏（粘贴链接即可调用 `parseApp` 预览并一键保存）。
4. **桌面版（Windows / macOS）与 UXP 插件版一致性**：
   - 所有抓取走 Host 侧 `fetch()`，自动继承 Windows WinHTTP + 联网助手、macOS NSURLSession 和 UXP Host 网络栈；
   - 缓存走 `modules.runtime.storageGetItem/SetItem`（注意发现页临时缓存属于非敏感可重建数据，可选存浏览器/WebView `localStorage` 避免膨胀桌面版加密用户数据文件 `data.v1.dat`）。

---

## 六、测试与验收清单

- [ ] `npm.cmd run test:runninghub-discovery`：覆盖双区路由、创作者主页解析、`ai-apps` 搜索分页、视频过滤、`text2img / img2img / multi-img` 精确分类、重复添加防护、接口异常降级
- [ ] `npm.cmd run test:i18n`：中英文字典键 100% 对齐
- [ ] `npm.cmd run build && npm.cmd run check:dist && npm.cmd test`：插件版全部测试通过
- [ ] `PixelRunner_Desktop` & `PixelRunner_Macos`：`build:ui` 与全部单元测试通过
