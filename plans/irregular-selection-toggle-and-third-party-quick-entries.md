# 移除创成式填充入口 · 不规则选区全局开关 · ComfyUI 占位 · 第三方快捷入口

> [!NOTE]
> 状态：**计划阶段，尚未修改任何代码**。

## 已确认的决定

| # | 决定 |
|---|---|
| 1 | 加一个**全局开关**"不规则选区模式"，默认关闭（矩形）。开启后，捕获图像的**预览**和**回贴**都按不规则选区来；发给应用的仍然是**矩形图**，选区单独记下来 |
| 2 | 应用没有蒙版字段时，也按不规则选区贴回 |
| 3 | 旧的创成式填充 App ID 和来源配置**直接移除**，不做迁移 |
| 4 | 第三方快捷入口**锁定**创建时的渠道、模型、分辨率、提示词（以及比例、模式等其余非图片参数） |
| 5 | ComfyUI 桥接卡片显示"敬请期待"，点了不进入任何模式 |
| 6 | 开关开启后，**不会**自动把蒙版填进应用自带的蒙版字段，蒙版字段始终由用户手动填写 |
| 7 | **回贴后的自动校色统一由工具箱的"开启自动校色"控制**（即对齐与校色里的 `autoEnabled`）。不规则选区和校色从此互不相关；创成式填充专用的校色配置和"回贴自动校色"选项一并删除 |
| 8 | 删除比例偏移校正里专门处理创成式填充 `referenceImage` 的那段特殊逻辑 |
| 9 | 结果来自不规则回贴时，工具箱自动校色**强制使用 `featherRadius = 0`**，边缘只交给不规则选区自己的外扩/羽化参数；强度、对齐等其余参数仍跟随工具箱设置 |

---

## 核心设计：选区记在"捕获资源"上

```mermaid
flowchart LR
  A["点击捕获 / 快捷入口运行"] --> B{"开关开启 且 有选区?"}
  B -- 否 --> C["现有矩形捕获（不变）"]
  B -- 是 --> D["宿主 generativeFillCapture 捕获<br/>矩形上下文图 + 选区蒙版"]
  D --> E["webview 生成 placementMask（外扩/羽化）<br/>+ 遮罩预览图；立即删除 PS 临时通道"]
  E --> F["asset.selectionMask = {...}"]
  F --> G["表单预览：选区外压暗"]
  F --> H["运行：上传矩形图（不变）<br/>sourceDocument.generativeFill ← asset.selectionMask"]
  H --> I["回贴：PNG 不规则蒙版"]
  I --> J{"工具箱 开启自动校色?"}
  J -- 是 --> K["placeResultWithBlendMatch（工具箱设置）"]
  J -- 否 --> L["placeResultFromUrl"]
```

**设计要点**

- **回贴只用 PNG 蒙版（`placementMaskDataUrl`），不保留 PS 临时通道。** 表单里捕获的图可以反复运行；如果依赖通道，第一次任务结束后 `scheduleTaskSelectionSnapshotCleanup` 就会把通道删掉，后面几次运行就没有选区了。宿主已经支持只用 PNG 蒙版回贴（[service.js](file:///g:/PixelRunner重构/PixelRunner/src/host/photoshop/service.js#L2250-L2267)），所以捕获完就**立即删除通道**。这样 PS 文档里不会留下临时通道，捕获的图也能反复用。
  - 代价：蒙版分辨率跟上传图一样（最长边 1536），拉回原尺寸后边缘会稍微软一点；默认有 36px 羽化，实际看不出来。
- **开关只在捕获那一刻生效。** 捕获时资源带上了 `selectionMask`，运行时就按不规则方式贴回；之后再切换开关，不影响已经捕获的图（预览上能看出区别）。
- **整张文档捕获（没有选区）时**，开关开着也按原来的方式处理。

---

## 改动清单

### 1. 新建通用模块 `src/webview/selection-mask.js`

从 [generative-fill.js](file:///g:/PixelRunner重构/PixelRunner/src/webview/generative-fill.js) 搬过来，**算法不改**：

- `getCaptureContextPadding`、`dilateAlphaMask`、`boxBlurAlphaMask`、`buildFeatheredAlpha`、`buildOutwardFeatherAlpha`、`buildMaskVariants`（只保留 `placementMask` 和 `shape`；`apiMask` 现在没人用了，删掉）
- 读取设置：`getConfiguredFeather / ContextExpansion / MaskExpansion`
- 新增 `captureIrregularAsset(baseSettings)`：
  1. `photoshop.captureDocumentPreview`，参数为 `{ ...baseSettings, selectionPadding, captureSelectionMask: true, generativeFillCapture: true, expectedDocumentId, expectedSelectionBounds }`
  2. 生成 `buildMaskVariants`
  3. 调 `photoshop.deleteSelectionSnapshot` 删除临时通道
  4. 用 `buildMaskedPreview` 生成预览图
  5. 返回 `{ ...captured, selectionMask: {...} }`
  - 任何一步出错都要删除通道，然后把错误抛出去
- 新增 `buildMaskedPreview(asset, placementMask)`：用 canvas 把选区外压暗到约 35% 亮度，生成预览用的 dataUrl
- 新增 `toGenerativeFillMeta(asset)`：把 `asset.selectionMask` 转成现有回贴流程认识的 `generativeFill` 结构，内容为 `{ selectionBounds, contextBounds, selectionPadding, maskExpansion, feather, maskShape, placementMaskDataUrl, useCurrentSelectionMask: true }`。**不带** `selectionSnapshotChannelName`，也**不带** `autoColorCorrection`

> [!NOTE]
> 内部字段名 `sourceDocument.generativeFill` 先**保留**，这样宿主的回贴路径不用动。等功能稳定后，可以单独再做一次只改名字的重构，改成 `irregularSelection`。

### 2. 捕获、预览、回贴（[workspace.js](file:///g:/PixelRunner重构/PixelRunner/src/webview/workspace.js)）

- `captureCurrentDocumentImage()`：开关开启**且**文档当前有选区时，走 `selectionMask.captureIrregularAsset(getImageCaptureSettings())`；否则走原流程
- `cloneCaptureAsset()`：保留 `selectionMask` 字段
- `getImageAssetPreviewSrc()`：有 `selectionMask.maskedPreviewDataUrl` 时优先显示它；`buildImageInputPayloadValue()` **不变**，依旧上传 `uploadDataUrl`，也就是矩形图
- `renderImageField()`：来源文案改为"来源：Photoshop 不规则选区"
- `resolveSourceDocumentFromImageInputs()`：命中的资源带 `selectionMask` 时，往 sourceDocument 写入 `generativeFill = toGenerativeFillMeta(asset)`
- 多个图片字段时：以第一个带 `selectionMask` 的字段为准（和现有"第一个有资源的字段"规则一致）
- `buildAutoPlacementPayload()`：图层名改为 `getResultDefaultLayerName()`；其余字段已经按 `generativeFill` 分流，不用改
- `buildAutoPlacementHostRequest()`：**删除 `generativeFill` 专用分支**。不规则回贴和普通回贴都走同一套逻辑：
  - 工具箱 `autoEnabled` 开启 → `photoshop.placeResultWithBlendMatch`，带工具箱设置；如果是不规则回贴，传入的 `blendMatch` 改成 `{ ...settings, featherRadius: 0 }`（决定 9）
  - 关闭 → `photoshop.placeResultFromUrl`
- `getAutoPlacementFusionSuffix()`：去掉创成式填充专用文案
- `scheduleTaskSelectionSnapshotCleanup()`：新流程没有通道了，变成空操作；保留它，用来清理旧版本遗留的任务

### 3. 自动校色统一到工具箱

| 文件 | 改动 |
|---|---|
| [photoshop-bridge.js](file:///g:/PixelRunner重构/PixelRunner/src/host/photoshop-bridge.js#L14-L28) | 删除 `GENERATIVE_FILL_COLOR_CORRECTION_CONFIG` 和 `placeResultWithGenerativeFillColorCorrection` |
| [host/main.js](file:///g:/PixelRunner重构/PixelRunner/src/host/main.js#L492-L495) | 删除 `photoshop.placeResultWithGenerativeFillColorCorrection` 这条路由和对应的 import |
| [blend-match.js (webview)](file:///g:/PixelRunner重构/PixelRunner/src/webview/blend-match.js#L2427-L2450) | `applyAutoPlacementFusion` 删除 `generativeFillCorrection` 特例，恢复为统一的授权检查和 `autoEnabled` 判断，文案统一为"对齐与校色"。走"非打包"兜底路径（直接调用 `photoshop.runToolAction`）时，如果 `resultContext.sourceDocument.generativeFill` 存在，同样把 `featherRadius` 覆盖为 0 |
| host `blend-match.js` | `colorCorrectionOnly` 分支已经没有调用方了，可以保留（无害），也可以顺手删掉文案键 `host.layers.blendMatchOpColorOnly`。**建议保留**，降低改动风险 |

> [!WARNING]
> **行为变化：** 以前创成式填充的校色**不需要**"对齐与校色"授权，而且强制开启。改完后，不规则回贴是否校色完全由工具箱开关和授权决定；没有授权的用户不会再得到自动校色。

### 4. 设置页（[app.html](file:///g:/PixelRunner重构/PixelRunner/app.html#L567-L602) / [settings.js](file:///g:/PixelRunner重构/PixelRunner/src/webview/settings.js) / [state.js](file:///g:/PixelRunner重构/PixelRunner/src/webview/state.js)）

- "创成式填充设置"分组改名为 **"不规则选区"**，内容如下：
  - 新增开关 `irregularSelectionEnabled`（默认 `false`）
  - 保留：上下文（像素）、选区扩展（像素）、向外羽化（像素）。只改文案，**键名不变**（`generativeFillContextExpansion / MaskExpansion / Feather`），这样用户已经调过的数值不会丢
  - **删除**：应用 ID 输入框、恢复默认按钮、来源切换、"回贴自动校色"复选框
  - 新增一句提示："开启后，捕获的图会记住不规则选区，回贴时按选区形状贴回；发给应用的仍是矩形图。是否自动校色请在工具箱 → 对齐与校色 中设置。"
- state 中删除：`generativeFillAppId(s)`、`generativeFillSource`、`generativeFillColorCorrectionEnabled`、`GENERATIVE_FILL_SOURCES`、`DEFAULT_*_GENERATIVE_FILL_APP_ID`、`GENERATIVE_FILL_APP_ID`、`getDefaultGenerativeFillAppId`、`normalizeGenerativeFillSource`
- 存储里的旧字段：读取和规范化时直接忽略，下次保存时自然清掉
- `settings.js`：删除 `saveGenerativeFillSource`、`btnResetGenerativeFillAppId` 的绑定、自动保存列表里的旧 ID；新增开关的读、写、自动保存
- i18n（zh-CN / en 的 `settings.json`）：更新 `settings.generativeFill.*` 的文案，新增 `irregularSelection.toggle / toggleHint`，删除 appId 和 colorCorrection 相关的键；[host.json](file:///g:/PixelRunner重构/PixelRunner/src/locales/zh-CN/host.json) 里的创成式填充文案一并清理

### 5. 移除创成式填充入口 + ComfyUI 占位

- [apps.js](file:///g:/PixelRunner重构/PixelRunner/src/webview/apps.js#L146-L167)：删除 `getGenerativeFillPickerButton` 和 `select-generative-fill`；新增 `getComfyUiPickerButton()`，样式为 `is-unavailable`，标题"ComfyUI 桥接"，副标题"敬请期待"，`data-action="comfyui-coming-soon"`，点击后只在日志里提示"ComfyUI 桥接即将推出"
- [quick-entries.js](file:///g:/PixelRunner重构/PixelRunner/src/webview/quick-entries.js#L114-L127)：`workspaceMode` 只剩 `app` 和 `quick`，存储中遗留的 `"generative-fill"` 自动回到 `app`
- workspace.js：删除所有 `generativeFillMode` 分支（运行按钮的隐藏和禁用、grid 隐藏、提示文案、`modules.generativeFill.render()` 调用）
- **删除** `generative-fill.js` 中剩下的界面和提交逻辑（整个文件删除）、`app.html` 里的 `#generativeFillSurface`、[webview-core-entry.js](file:///g:/PixelRunner重构/PixelRunner/src/webview-core-entry.js#L23) 里的 import、`main.js` 里的 `bindActions`，以及 `app.css` 中的 `.generative-fill-*` 和 `workspace-mode-generative-fill` 样式
- 第三方提示词包装 `buildThirdPartyGenerativeFillPrompt` 随文件一起删除

### 6. 比例偏移校正

- [ratio-offset-correction.js](file:///g:/PixelRunner重构/PixelRunner/src/webview/ratio-offset-correction.js#L247-L250)：删除 `isGenerativeFillMask` 这个特例，只保留按字段本身判断的 `isMaskInput` / `isCoordinateInput` 逻辑

### 7. 第三方 API 进快捷入口

**数据结构**（[quick-entries.js](file:///g:/PixelRunner重构/PixelRunner/src/webview/quick-entries.js#L55-L83)）

```js
{
  id, title,
  provider: "runninghub" | "thirdParty",   // 旧数据没有这个字段时默认是 runninghub
  appRef: { savedAppId, appId, appName },  // 只有 runninghub 用
  thirdParty: {                            // 只有 thirdParty 用；不存 apiKey
    provider: "gemini" | "grs",
    channelId, channelLabel,
    model, mode,
    aspectRatio, aspectRatioCustom, resolution
  },
  inputValues,      // 含 prompt 等非图片参数（沿用现有逻辑）
  imageBindings, meta
}
```

- `normalizeQuickEntryRecord`：
  - `provider === "thirdParty"` 时，要求有 `thirdParty.provider` 和 `thirdParty.model`，不要求 `appRef`
  - 其余情况按 runninghub 处理（兼容旧数据）
- `buildEntryFromCurrentApp`：当前应用是第三方时，从当前 descriptor（provider、channelId）和 `formValues`（model、mode、aspectRatio、resolution、prompt 等）生成 thirdParty 记录；跳过 RunningHub appId 校验
- 列表卡片的副标题：`第三方 · {Gemini|GRS} · {渠道名} · {模型}`

**运行**（[workspace.js](file:///g:/PixelRunner重构/PixelRunner/src/webview/workspace.js#L3079) `runQuickEntry`）

- 按 `entry.provider` 分流：
  - `runninghub`：保持现状
  - `thirdParty`：
    1. `descriptor = getThirdPartyProviderDescriptor(settings, { provider, channelId })` 取得**锁定的渠道**；这个渠道不存在或没有 API Key 时，报错"快捷入口锁定的 {渠道} 未配置 API Key，请在第三方支持中配置"
    2. `app = getThirdPartyApp({ model: entry.thirdParty.model })`
    3. 合并参数：`defaults ← entry.inputValues ← { model, mode, aspectRatio, aspectRatioCustom, resolution }`，再把捕获结果写入绑定的图片字段（`mainImage`）
    4. `buildThirdPartyRunPayload({ app, inputs, descriptorOverride: descriptor, appName: entry.title })`
    5. 跳过 RunningHub 的区域检查、API Key 检查和 appId 检查；并发和冷却检查保留
- `buildThirdPartyRunPayload` 新增 `descriptorOverride` 参数；`config.selectedModel` 使用锁定的模型，**不会**改动当前全局的第三方设置
- `state.getThirdPartyProviderDescriptor` 需要支持传入 `{ provider, channelId }` 覆盖当前选择（需要先确认它现在的签名）
- 导出和导入（`mergeImportedQuickEntries`）自动带上 thirdParty 字段，**不包含 API Key**

### 8. 测试与构建

- 删除 `scripts/test-generative-fill-sources.mjs`，新增：
  - `test-selection-mask.mjs`：蒙版生成、`cloneCaptureAsset` 是否保留 `selectionMask`、`toGenerativeFillMeta` 的输出、sourceDocument 的推导、`buildAutoPlacementHostRequest` 的分流（自动校色开/关 × 不规则/矩形）
  - `test-quick-entry-third-party.mjs`：规范化、旧数据兼容、锁定渠道和模型、缺少 Key 时报错、导出不含 Key
- 回归测试：`test-workspace-persistence`、`test-third-party-gemini-config`、`test-grs-config`、`test-ratio-offset-correction`、`test-blend-match`、`test-bundle-compat`、`test-i18n`
- `scripts/build.mjs`、`check-dist-sync.mjs`；确认 `PixelRunner_Desktop` / `PixelRunner_Macos` 的打包脚本里没有写死引用 `generative-fill.js`

---

## 已解决：避免两次羽化（决定 9）

工具箱"对齐与校色"默认 `featherRadius = 72`，它会根据结果图层的透明度**向内**再羽化一次（[blend-match.js host](file:///g:/PixelRunner重构/PixelRunner/src/host/photoshop/blend-match.js#L3440-L3461)）。不规则回贴本身已经有**向外**的羽化，两者叠加会让边缘过软、范围变小。

**处理方式**：结果来自不规则回贴（`sourceDocument.generativeFill` 存在）时，自动校色把 `featherRadius` 强制设为 0；矩形回贴不受影响，仍然完全按工具箱设置。覆盖点有两处：`buildAutoPlacementHostRequest`（打包路径）和 `applyAutoPlacementFusion`（兜底路径）。测试 `test-selection-mask.mjs` 中加一条用例：不规则回贴并开启自动校色时，`featherRadius === 0`，其余参数和工具箱设置一致。

## 状态

> [!NOTE]
> 所有决定都已确认，计划可以执行。

## 执行顺序

1. 新建 `selection-mask.js`，旧功能保持可用 → 跑测试
2. 加开关，接入捕获、预览和回贴；把自动校色统一到工具箱 → 跑测试
3. 移除创成式填充入口、旧设置、界面和比例偏移特例；加 ComfyUI 占位 → 跑测试和构建
4. 第三方快捷入口 → 跑测试和构建
