// Keep stable lesson IDs for local progress. Targets are static panel controls,
// never selectors supplied by a workflow, a translation or a user.
export function guideLessons(pick) {
  const lessons = [];
  // Each language supplies the action, an observable checkpoint and a recovery tip.
  function step(target, zh, en, options = {}) {
    const [text, check, help] = zh.map((value, i) => pick(value, en[i]));
    return { target, text, check, help, ...options };
  }
  function lesson(group, id, zh, en, steps, keywords = "") {
    lessons.push({ group, id, title: pick(zh, en), steps, keywords });
  }

  const start = pick("第一次使用", "First steps");
  lesson(start, "observe", "检查照片明暗（免费）", "Try a free lighting check", [
    step(null,
      ["在 Photoshop 里点「文件 → 打开」，选一张彩色练习照。", "看到照片后，回到这里点「下一步」。不用登录，也不扣费。", "用照片副本练习。若挡住画布，点上方「收起」，随时能展开。"],
      ["In Photoshop, choose File → Open and select a color photo.", "When the photo appears, click Next here. No sign-in or credits needed.", "Use a copy. Hide the guide to make more room, then show it again."]),
    step("btnObserver",
      ["在下方「瑕疵/明暗观察」旁，点一次橙框里的「创建」。", "照片变成黑白是正常的。看看脸颊，暗沉的地方会更明显。", "找不到橙框就点「定位」。若画面没变，先退出 PS 的裁剪或文字编辑，再看图层面板。"],
      ["Click Create in the orange frame next to the light and shadow check.", "The photo turns black and white. Look for uneven patches on the cheeks.", "Use Locate to find the frame. Finish any crop or text edit and check the Layers panel."]),
    step("btnObserver",
      ["再点一次同一个按钮，隐藏观察层。", "颜色恢复了就完成了。以后导出前，记得关掉观察层。", "在 Photoshop 点「窗口 → 图层」，关闭观察层左侧的小眼睛。无需删除原图。"],
      ["Click the same button again to hide the check layer.", "Colors should return. Hide check layers before exporting.", "Choose Window → Layers and turn off the eye beside the check layer. Keep your original."])
  ], "入门 新手 离线 无需账号 beginner offline");
  lesson(start, "first-image", "RunningHub 局部修图", "First retouch with RunningHub", [
    step("runningHubRegionControl",
      ["先看你注册 RunningHub 的网址。结尾是 .cn 选国内版，.ai 选国际版。", "对应区域已选中。已有可用账号配置？可直接点到选应用那一步。", "还不想注册或付费？点「目录」，先练免费的照片明暗检查。"],
      ["Match the region to your RunningHub site. Choose China for .cn or Global for .ai.", "The matching region is selected. Already connected? Skip ahead to app selection.", "To practice without signing up or paying, choose the free lighting check in Topics."]),
    step("btnRunningHubApiKeyPage",
      ["点「获取 API Key」，登录后复制密钥。插件靠它识别你的账号。", "复制的是一串字符。请保密，别把它发给客服。", "充值余额用企业级 API，充值积分用消费级 API。只选已有额度的那一种。"],
      ["Click Get API Key. Sign in and copy the key that identifies your account.", "Copy the key string. Keep it private, even from support.", "Use an enterprise key for balance or a consumer key for points. Check which you funded."]),
    step("settingsApiKeyInput",
      ["回到插件，把完整密钥粘贴到橙框里。", "只填密钥本身。网址、登录密码或插件激活码都不能用。", "已有其他账号要保留？点右上角「+ 新增 API」建立独立档案，避免改到原账号。"],
      ["Return to the plugin and paste the full key in the orange field.", "Use the key alone. A URL, password or plugin activation code will not work.", "To keep an existing account, click + Add API to create a separate profile first."]),
    step("btnSaveSettings",
      ["点「保存并启用」，等下方出现连接结果。", "连接成功再继续。保存设置不会开始生图。", "提示 401 时，先核对区域，再复制完整密钥。仍有问题可在目录搜“连不上”。"],
      ["Click Save & Use and wait for the connection status below.", "Continue once connected. Saving does not generate an image.", "For 401, verify the region and recopy the key. Search Topics for “connection” if needed."]),
    step("btnOpenAppPicker",
      ["点「切换」。在「我的应用」找能用文字修改照片的图生图应用。", "选中后，工作台应有图片栏和提示词框。", "列表空？在「发现应用」选「图生图」，添加支持局部编辑的应用，再回「我的应用」选它。"],
      ["Click Switch. In My Apps, select an image editor that accepts a text prompt.", "Look for an image slot and prompt box on the workspace.", "Empty list? In Discover, filter by image-to-image. Add a local retouching app and select it in My Apps."], { inside: "appPickerModeTabs" }),
    step(null,
      ["在 Photoshop 打开练习图。用左侧矩形选框工具，拖框圈住一件杂物。", "看到虚线围着杂物，四周留一点背景。先别取消选区。", "按 M 切到选框工具。想重画可用「选择 → 取消选择」，再拖一次。"],
      ["Open a practice photo in Photoshop. Use the Rectangular Marquee to draw around an object.", "Look for a dashed border with some background inside. Keep the selection active.", "Press M for the marquee. Use Select → Deselect to start over."]),
    step("workspaceInputArea",
      ["回到插件，点主图栏的「捕获图像」。", "缩略图里能看到要去掉的杂物。确认范围内没有不想上传的内容。", "拍到整张图？回 PS 重新框选，保持这个文档在最前，再捕获一次。"],
      ["Back in the plugin, click Capture in the main image slot.", "Check the thumbnail includes the object and no private details you want to exclude.", "Got the whole photo? Redraw the selection, keep that document active and capture again."], { action: "capture-field-image" }),
    step("workspaceInputArea",
      ["在提示词框写「移除杂物，延续周围纹理，保持原有光线」。", "把“杂物”换成具体物件，比如“红色路牌”。再补齐带星号的必填项。", "只有图片没有文字框？点「切换」，找同时支持图片和文字的编辑应用。"],
      ["In the prompt, type “Remove the object. Continue the surrounding texture and keep the lighting.”", "Replace “object” with a name like “red sign”. Fill all starred fields.", "No prompt box? Switch to an editor that takes both an image and text."], { action: "prompt" }),
    step("workspaceQuickBar",
      ["看橙框里的字。若写着「自动回贴」，点一下换成「仅进画廊」。", "显示「仅进画廊」就停。这样可以先看生成结果，再决定要不要放回 PS。", "已经显示「仅进画廊」就不用点。点错了再点一次切回来。"],
      ["If the orange control says Auto Place, click it once to choose Gallery Only.", "Leave Gallery Only selected so you can preview before placing the result in PS.", "Already set? Skip this step. Click again if you switched by mistake."], { action: "quick-toggle-auto-return" }),
    step("workspaceQuickBar",
      ["检查张数。点橙框里的数字，直到显示 ×1。", "先只试一张。多张可能分开计费。", "如果数字是灰色的，当前模式可能限制了张数。先核对实际显示的数量。"],
      ["Click the batch number until it reads ×1.", "Start with one image. Multiple outputs may cost extra.", "A disabled count can be fixed by the current mode. Check the displayed number before running."], { action: "quick-cycle-batch" }),
    step("btnRun",
      ["这一步会上传素材，可能扣费。确认有权上传并接受费用后，只点一次「开始运行」。", "也可在提示词框按 Ctrl / Cmd + Enter 提交。只想了解流程，可直接点「下一步」。", "按钮是灰色？检查星号项和图片缩略图，等应用解析完成。提交过就不要连点。"],
      ["Running uploads inputs and may cost money. Click Run once only if authorized and comfortable with the cost.", "Or press Ctrl / Cmd + Enter in the prompt. To just read along, click Next without running.", "Disabled? Check starred fields and thumbnails and wait for parsing. Avoid repeat submissions."]),
    step("runningTaskList",
      ["保持原文档打开。任务完成后，点结果小图，拖动分割线对比前后。", "放大看杂物是否消失、背景纹理是否连贯。", "还在排队或下载？继续等。超时先到服务方查原任务，避免重复扣费。"],
      ["Keep the source open. Click the finished thumbnail and drag the divider to compare.", "Zoom in. Is the object gone and the background continuous?", "If queued or downloading, wait. After a timeout check the original job before paying for another run."], { inside: "resultGalleryModalStage" }),
    step("runningTaskList",
      ["满意就点「贴回原选区」，把选好的图放回 Photoshop。", "在 PS 图层面板点结果层的小眼睛，对比边缘。原图还在下方。", "找不到结果？先点任务缩略图重新打开画廊，核对源文档还开着，别重新运行。"],
      ["Choose Place to Source to put the selected result back into Photoshop.", "Toggle the eye beside the result layer to inspect its edges against the source.", "Reopen the gallery from the task thumbnail and verify the source is still open. Avoid rerunning."], { inside: "resultGalleryModalFooter" })
  ], "新手 入门 抠图 消除 跑图 生成 修复");
  lesson(start, "split", "照片切九宫格（免费）", "Export a free 3 × 3 grid", [
    step("btnOpenImageSplitter",
      ["点「打开切图」，再点「选择本地图片」，挑一张方图。", "预览里出现照片。先不用管默认分成了几块。", "可用 JPG 或 PNG。想用 PS 里的图，切换到「当前 Photoshop 文档」再读取。"],
      ["Open the splitter, choose a local image and select a square photo.", "Look for your photo in the preview. Ignore the initial grid.", "Try a JPG or PNG. To use your canvas, switch to Current Photoshop Document and load it."], { inside: "btnImageSplitLoadSource" }),
    step("btnOpenImageSplitter",
      ["点「布局（列 × 行）」下拉框，选 3 × 3。", "预览里横向三格、纵向三格，一共九张。", "分割线切到人脸了？先在 PS 调整构图，再重新载入。"],
      ["Open the layout menu and choose 3 × 3.", "Check the preview shows three rows and three columns, nine tiles total.", "If a line crosses a face, reframe the photo in PS and reload it."], { inside: "imageSplitPresetInput" }),
    step("btnOpenImageSplitter",
      ["把文件名改成好认的名字，比如「海边练习」，再选格式。", "普通照片用 JPG。要保留透明背景选 PNG。", "只填名字，不用写文件夹路径。JPG 会把透明区域变成白色。"],
      ["Give the set a name like “Beach” and pick a format.", "Use JPG for photos or PNG to keep transparency.", "Enter just the name, without the folder path. JPG turns transparency white."], { inside: "imageSplitBaseNameInput" }),
    step("btnOpenImageSplitter",
      ["点「选择导出文件夹」，选一个空文件夹。", "下方能看到刚选的保存位置。", "记不住位置？先在桌面建一个「九宫格」文件夹，再选它。"],
      ["Choose an empty export folder.", "Verify the destination shown below.", "Create a folder called “Grid” on your desktop and select it so you can find the files later."], { inside: "btnImageSplitChooseFolder" }),
    step("btnOpenImageSplitter",
      ["点「导出切片」，等底部提示完成，再打开保存文件夹。", "应有 9 张小图。可以关闭切图窗口了。", "按钮灰色？检查是否有图片预览、文件名和导出位置。"],
      ["Click Export Slices and wait for completion. Open the destination folder.", "Count nine files, then close the splitter.", "Disabled? Check the preview, file name and export folder."], { inside: "btnImageSplitExport" })
  ], "社交平台 切片 拼图");

  const services = pick("连接与生图", "AI services");
  lesson(services, "accounts", "切换 RunningHub 账号和区域", "Manage RunningHub accounts", [
    step("runningHubApiCard",
      ["在「API 设置」卡片里可直接看到全部已保存的档案与 .cn / .ai 分区标签。", "点任意档案卡片即可一键切换账号和区域；也可在工作台顶栏点击当前 API 胶囊快速切换。要加新账号，点右上角「+ 新增 API」。", "给档案起个好认的名字，比如“工作室国内版”，不要用密钥当名字。"],
      ["The API Settings card lists all saved profiles with their .cn / .ai region badges.", "Click any profile card to switch account and region in one click, or use the quick switcher pill in the workspace header. Click + Add API to add another.", "Use a clear name like “Studio China”. Keep keys out of names."]),
    step("runningHubRegionControl",
      ["新增或编辑档案时，按密钥来源选 .cn 或 .ai，填入同站点的 API Key。", "区域和账号对应。切换区域后，应用列表也会自动同步切换。", "之前的应用不见了？切回原来的区域看看，先别重新导入。"],
      ["When adding or editing a profile, match .cn or .ai to the key issuer and paste that site's API key.", "Each region keeps a separate app list.", "Missing apps? Switch back to the previous region before importing again."]),
    step("btnSaveSettings",
      ["点「保存并启用」，等连接提示，再回工作台。", "确认余额或积分属于这次想用的账号。", "连接失败？先核对档案名和区域，再去目录搜“密钥”。"],
      ["Click Save & Use, wait for connection feedback and return to the workspace.", "Verify the balance or points match your intended account.", "Check profile and region, then search Topics for “key”."])
  ], "切号 充值");
  lesson(services, "apps", "发现应用或用链接手动导入", "Find or import an app", [
    step("btnOpenAppPicker",
      ["点「切换」。想找新应用就选「发现应用」，手里有链接可直接看下一步。", "在作者主页或 AI 应用广场找一个合适的应用，点添加。", "只写文字选「文生图」，要改照片选「图生图」，还要参考风格选「多图参考」。"],
      ["Click Switch → Discover. If you have a link, skip to the next step.", "Find and add an app from the creator page or app directory.", "Choose text-to-image for words, image-to-image for edits or multiple references for style images."], { inside: "appPickerModeTabs" }),
    step("btnOpenAppPicker",
      ["有链接时，选「手动导入」，粘贴应用链接或 ID，点「解析」。", "名称和输入项都对再保存。已经添加过就跳过。", "解析失败？用应用详情页的链接，并核对国内版和国际版是否一致。"],
      ["For a link, select Manual Import, paste the app URL or ID and click Parse.", "Check the name and inputs before saving. Skip if already added.", "Use an app detail URL from the selected region."], { inside: "appPickerModeTabs" }),
    step("btnOpenAppPicker",
      ["在「我的应用」点刚添加的应用。", "回到工作台，能看到它的名字和输入栏。", "清空搜索词。仍没有就关闭选择窗口，在工作台刷新应用后再找。"],
      ["Select the new entry in My Apps.", "The workspace shows its name and input fields.", "Clear the search. If needed, close the picker, refresh apps and retry."], { inside: "appPickerList" }),
    step("settingsAppPickerLayoutInput",
      ["应用太多时，可以打开紧凑布局。", "下次打开列表，同一屏能看到更多名字。", "想看封面就关掉这个开关。"],
      ["Enable compact layout for a long list.", "More names fit in the picker.", "Turn it off to see covers again."])
  ], "找不到应用 工作流 导入 搜不到");
  lesson(services, "third-party", "第三方 API 与自定义模型", "Third-party APIs and custom models", [
    step("thirdPartyProviderControl",
      ["看密钥由谁提供，选择 GRS 或 NewAPI / OpenAI / Gemini。", "GRS 要选节点。另一组要选对应渠道，例如阿吉、墨墨、麦光或官方。", "不清楚选哪个？先看购买记录里的平台名。RunningHub 密钥不能混用。"],
      ["Match your key issuer to GRS or NewAPI / OpenAI / Gemini.", "For GRS select a node. Otherwise select the channel, such as Aji, Momo, Maiguang or official.", "Check your provider receipt. RunningHub keys belong in their own settings."]),
    step("thirdPartyProviderControl",
      ["填当前渠道的密钥，点「刷新模型」。", "分别选生图模型和优化文字用的文本模型。", "自定义渠道还需要服务方给的根地址和协议。模型为空先检查这两项。"],
      ["Paste the channel key and refresh models.", "Choose an image model and a text model for prompt refinement.", "For custom channels check the provider's base URL and protocol if the list is empty."]),
    step("btnSaveThirdPartySettings",
      ["先保留默认比例和分辨率，点「保存第三方设置」。", "看保存提示，记住刚才选的渠道名。", "切换渠道后要核对各自保存的密钥和模型。"],
      ["Keep the initial size and aspect ratio and save third-party settings.", "Check the save message and channel name.", "Each channel has its own key and model choices."]),
    step("btnOpenAppPicker",
      ["点「切换 → 第三方 API」，选模型并写描述。图生图还要加照片。", "第三方服务可能波动。某个模型一直不出图？确认原任务失败后，试试其他同类模型。", "先查原任务和扣费记录，避免重复提交。换模型后再核对费用、参数和图片上传权限。"],
      ["Use Switch → Third-party API. Choose a model, describe the image and add a photo for edits.", "Third-party services can be unreliable. If a model keeps failing, confirm the job failed before trying a similar model.", "Check job status and charges to avoid duplicates. Review cost, settings and upload permission before running."], { inside: "appPickerList" })
  ], "GRS Aji Momo Maiguang Gemini OpenAI NewAPI GPT 自定义 API 中转");
  lesson(services, "mj", "麦光与墨墨 Midjourney 文生图与参考图", "Midjourney with Maiguang and Momo", [
    step("thirdPartyProviderControl",
      ["Midjourney 已适配麦光 Maiguang 和墨墨 Momo。在「NewAPI / OpenAI / Gemini」下选择密钥对应的渠道。", "填入密钥，点「刷新模型」。在「默认生图模型」选 Midjourney 型号，点「保存第三方设置」。", "墨墨请选择 midjourney。如果列表中没有该模型，请确认密钥的模型权限。"],
      ["Midjourney is supported on Maiguang and Momo. Under NewAPI / OpenAI / Gemini, choose the provider that issued your key.", "Enter the key and refresh models. Select a Midjourney model as the default for images and save settings.", "For Momo, select midjourney. If it is missing, check whether your key can access the model."]),
    step("btnOpenAppPicker",
      ["点「切换 → 第三方 API」，核对工作台上的渠道和 Midjourney 型号。", "在提示词框试写“雨夜的花店，暖色橱窗，街道倒影”。", "墨墨支持 Relax 和 Fast 两种速度，提交前请核对速度和费用。"],
      ["Use Switch → Third-party API. Check the provider and Midjourney model in the workspace.", "Try “Flower shop on a rainy night, warm window light, street reflections.”", "Momo offers Relax and Fast. Check the speed and cost before submitting."], { inside: "appPickerList" }),
    step("workspaceInputArea",
      ["纯文字生图无需参考图。使用墨墨时，展开「参考图」，选择构图、风格、角色或空间深度（V9），再捕获、导入或粘贴公网图片链接。", "开始生成时，本地参考图会上传到墨墨图床。请先确认允许上传，再核对缩略图和费用。", "墨墨支持 JPEG、PNG、WebP，每张不超过 20 MiB。签名链接有效期为 24 小时。"],
      ["References are optional. For Momo, select composition, style, character or depth (V9) under References, then capture, import or paste a public image URL.", "When you start generation, local references are uploaded to Momo. Check upload permission, thumbnails and cost first.", "Momo accepts JPEG, PNG and WebP up to 20 MiB each. Signed links last 24 hours."])
  ], "MJ V9 V8 墨墨 Momo 麦光 Maiguang Midjunry Midjounry");
  lesson(services, "comfy", "连接 ComfyUI 并运行工作流", "Connect and run ComfyUI", [
    step("btnOpenAppPicker",
      ["先启动 ComfyUI，再点「切换 → ComfyUI 桥接」。", "在浏览器里能打开自己的 ComfyUI 页面，先留着网页。", "网页都打不开？先检查服务是否启动、地址和端口有没有写错。"],
      ["Start ComfyUI, then use Switch → ComfyUI Bridge.", "Open your ComfyUI page in a browser and keep it handy.", "If it does not open, check the server, address and port first."], { inside: "appPickerList" }),
    step("workspaceInputArea",
      ["点服务器旁的齿轮，照着网页填地址和端口，点「保存并连接」。", "出现「已连接」再刷新工作流。", "在另一台电脑上运行时，要填那台电脑的局域网地址。多台服务器可以分别保存。"],
      ["Click the server gear. Match the browser address and port, then save and connect.", "Wait for Connected before refreshing workflows.", "For another computer use its LAN address. Save servers separately."], { action: "comfy-toggle-server-manager" }),
    step("workspaceInputArea",
      ["选一个工作流，或导入工作流 JSON、带工作流的 PNG。", "能看到图片、提示词等输入节点。先保留原采样参数。", "看不到需要的节点？先清空筛选。普通 PNG 可能没有工作流信息。"],
      ["Select a workflow or import a workflow JSON or PNG with embedded workflow data.", "Look for image and prompt nodes. Keep the original sampling settings.", "Clear filters. Ordinary PNGs may not contain a workflow."]),
    step("btnRun",
      ["确认服务器和输入。工作流里有付费节点时，先确认费用再运行。", "看节点进度，等结果出现在任务里。", "共享服务器上先问清队列情况，别清掉别人的任务。"],
      ["Verify the server, inputs and any paid nodes before running.", "Follow node progress and look for a result in Tasks.", "On shared servers check with others before clearing any queue."])
  ], "本地工作流 PSCT 节点 服务器 连不上");
  const inputs = pick("图像与提示词", "Images & prompts");
  lesson(inputs, "capture", "捕获整图、选区或多张参考图", "Capture a canvas, region or references", [
    step("btnOpenAppPicker",
      ["点「切换」，选能修改照片的图生图应用。", "看到主图栏。如果还想参考风格，需要另一个图片栏。", "只有文字框？到「发现应用」筛选「图生图」或「多图参考」。"],
      ["Click Switch and select an image editor.", "Look for a main image slot and an extra slot for style references.", "Only text fields? Filter Discover by image-to-image or multiple references."], { inside: "appPickerList" }),
    step("workspaceInputArea",
      ["在 PS 框选要修改的地方，再点主图「捕获图像」。", "核对缩略图和来源。要整张图，先用「选择 → 取消选择」再捕获。", "改了图片或重画选区，插件里的旧缩略图不会跟着更新。请重新捕获。"],
      ["Select an area in PS and click Capture on the main image.", "Check preview and source. For the full canvas use Select → Deselect before capturing.", "Capture again after editing the image or selection. The thumbnail is a snapshot."], { action: "capture-field-image" }),
    step("workspaceInputArea",
      ["在另一个图片栏点「本地」选文件，或把任务卡、画廊的缩略图拖进去。", "也可以在文本框外按 Ctrl / Cmd + V 粘贴图片。默认填入首个空栏，聚焦指定栏则会替换。", "只有一个栏时不要覆盖主图。先换支持多图的应用。"],
      ["Use Local in another slot, or drag a task or gallery thumbnail into it.", "Outside text fields, Ctrl / Cmd + V fills the first empty slot. Focus a slot to replace its image.", "If there is only one slot, switch to a multi-image app first."], { action: "select-local-image" }),
    step("workspaceInputArea",
      ["Banana 3 系列遇到大图容易生图失败。点捕获框右上角「清空」左边的滑杆图标。", "在「捕获分辨率」选 4K，看到 4K 标记后，重新捕获或导入大图。", "4K 把输入图长边限制在 4096 像素以内。已有图片不会自动缩小，出图分辨率也不会改变。"],
      ["Large inputs can cause Banana 3 models to fail. Click the sliders left of Clear at the top right of the capture box.", "Choose 4K under Capture resolution. When the 4K badge appears, capture or import the image again.", "4K limits the longest input edge to 4096 pixels. Existing images and output resolution stay unchanged."], { action: "toggle-capture-resolution" })
  ], "上传失败 图片太大 缩图");
  lesson(inputs, "mask", "套索修图，消除回贴硬边", "Feather a lasso selection", [
    step("settingsIrregularSelectionEnabledInput",
      ["打开「不规则选区」，先用默认值。", "上下文让模型看到周围环境，扩展控制往外贴多远，羽化让边缘渐隐。", "先只改一项，便于判断哪个数值影响接缝。"],
      ["Enable irregular selections with the defaults.", "Context includes surroundings, expansion extends placement and feathering softens edges.", "Change one value at a time to track its effect."]),
    step("workspaceInputArea",
      ["选图生图应用。在 PS 用套索沿目标画一圈，再捕获。", "来源显示不规则选区。上传的是包含周围内容的矩形。", "缩略图有不想上传的区域？缩小上下文或重画选区再捕获。"],
      ["Choose an image editor. Lasso the subject in PS and capture.", "Check for an irregular selection. Uploads include a surrounding rectangle.", "To exclude private areas reduce context or redraw and recapture."], { action: "capture-field-image" }),
    step("settingsGenerativeFillFeatherInput",
      ["有明显接缝时，把羽化稍微调大一点。", "重新捕获，下一次回贴时放大检查边缘。", "附近细节也模糊了？把羽化或扩展调小。"],
      ["For a visible seam increase feathering slightly.", "Recapture and zoom in after the next placement.", "If nearby detail blurs, reduce feathering or expansion."])
  ], "蒙版 接缝 魔棒 边缘");
  lesson(inputs, "prompts", "组合提示词、效果预设与历史", "Combine templates, effects and history", [
    step("workspaceInputArea",
      ["先写“保留人物姿势”，再点提示词框旁的「预设」。", "搜一个光线模板。想保留原句时选追加。", "替换会覆盖原文字。拿不准就先复制一份。"],
      ["Write “Keep the pose”, then open Presets beside the prompt.", "Find a lighting template. Append to keep the original sentence.", "Replace overwrites text, so keep a copy when unsure."], { action: "open-template-picker" }),
    step("workspaceInputArea",
      ["打开效果预设库，选一个效果，调整参数后写入。", "读一遍提示词，去掉重复或冲突的要求。", "找不到入口时，换一个支持效果预设的文本框。"],
      ["Open the effect library, choose one effect, adjust it and insert.", "Remove repeated or conflicting instructions.", "Look for a text field that supports effect presets."], { action: "open-effect-preset-modal" }),
    step("promptHistorySettingsSummary",
      ["展开「提示词历史」，找上次成功使用的描述。", "常用的可以收藏，下次不用重写。", "历史为空时先确认用过提示词。清空前备份想保留的内容。"],
      ["Open Prompt History and find a previous successful prompt.", "Favorite useful prompts for reuse.", "If empty, check that you used prompts. Back up important text before clearing."])
  ], "关键词 模板 收藏 prompt");
  lesson(inputs, "optimize", "让 AI 优化提示词", "Refine a prompt with AI", [
    step("workspaceInputArea",
      ["放入一张有权上传的图片，写下主提示词。", "写清保留什么、改变什么，例如“保留姿态，只改变光线”。", "没有图片栏时，先换一个支持 AI 优化的图生图应用。"],
      ["Add an image you can upload and a main prompt.", "Specify what to keep and change, e.g. “Keep pose, change lighting only.”", "If there is no image slot, switch to a supported image editor."]),
    step("workspaceInputArea",
      ["点「AI优化」，核对预览图，在补充要求里写想调整的地方。", "图片和原提示词都正确，再考虑开始优化。", "按钮不可用？检查主图缩略图和提示词是否都有内容。"],
      ["Click AI Polish, check the preview and add specific requests.", "Verify both image and original prompt before starting.", "If disabled, check the main thumbnail and prompt."], { action: "open-ai-optimize", inside: "aiOptimizeExtraInput" }),
    step("workspaceInputArea",
      ["「开始优化」可能上传素材并计费，确认后再点。", "等结果文本出现，读完再选「追加到当前」或「替换当前」。", "只想参考？复制喜欢的句子，关闭窗口，原提示词可以保留。"],
      ["Starting optimization may upload inputs and cost money. Confirm before clicking.", "Read the result before appending or replacing.", "To keep the original, copy the phrases you like and close the window."], { action: "open-ai-optimize", inside: "btnStartAiOptimize" }),
    step("settingsAiOptimizeAppIdInput",
      ["优化失败时，检查 RunningHub 优化应用 ID。成功了可直接完成。", "这里填的是应用编号。", "第三方渠道要去「第三方支持」核对优化用的文本模型。"],
      ["If optimization fails, check the RunningHub optimizer app ID. Skip on success.", "This field takes the app number.", "For third-party channels check the text model in third-party settings."])
  ]);
  lesson(inputs, "shortcuts", "复用参数和快捷入口", "Reuse settings and quick entries", [
    step("settingsReuseAppFormValuesInput",
      ["打开「复用应用参数」。", "切换应用再回来，看看输入项是否恢复。", "想保存几种不同搭配，可以把每一种做成快捷入口。"],
      ["Enable app parameter reuse.", "Switch away and back to check the fields.", "Use separate quick entries for different combinations."]),
    step("btnCreateQuickEntry",
      ["在普通应用填好提示词和参数，点「快捷」并命名。", "名字最好包含用途，比如“证件照换白底”。", "按钮不可用？先选普通应用。快捷入口不会替你保存下次需要的照片。"],
      ["Fill a regular app's prompt and settings. Click Quick and name it.", "Use a descriptive name like “White portrait background”.", "Select a regular app if disabled. Provide a fresh image for each use."]),
    step("btnOpenAppPicker",
      ["先在 PS 框选，再点「切换 → 快捷入口」。", "点击入口会直接提交任务。确认选区和费用后再点。", "只想查看时停在列表里，别点入口。"],
      ["Select an area in PS and use Switch → Quick Entries.", "Clicking an entry submits immediately. Check selection and price first.", "To browse only, stay in the list without selecting an entry."], { inside: "appPickerList" })
  ], "一键 批处理 记住");

  const jobs = pick("运行与返图", "Tasks & results");
  lesson(jobs, "gallery", "批量出图、画廊对比和手动回贴", "Batch, compare and place results", [
    step("workspaceQuickBar",
      ["想挑图再放回 PS？点「自动回贴」，切换到「仅进画廊」。", "已经显示「仅进画廊」时不用再点。", "只想自动放回原位置就保留「自动回贴」，不要关原文档。"],
      ["Switch Auto Place to Gallery Only to review results first.", "Leave it if it already says Gallery Only.", "For automatic placement, keep Auto Place and the original document open."], { action: "quick-toggle-auto-return" }),
    step("workspaceQuickBar",
      ["点 ×1 可切换张数。先看清数量和费用再运行。", "多张可能分别扣费，留意回贴模式是否变化。", "只练习时可以用以前的任务，不需要重新生成。"],
      ["Click ×1 to cycle counts. Check quantity and cost before running.", "Each image may cost extra. Check the placement mode again.", "Practice on a previous task to avoid a new charge."], { action: "quick-cycle-batch" }),
    step("runningTaskList",
      ["点任务缩略图打开画廊。按左右方向键切换，滚轮放大。", "拖分割线或按住空格看原图，重点看脸和边缘。", "只有一张时无法切换。先选有原图的任务练对比。"],
      ["Click a thumbnail. Use arrow keys to switch and the wheel to zoom.", "Drag the divider or hold Space to see the original. Inspect faces and edges.", "Switching requires multiple results. Pick a task with a source for comparison."], { inside: "resultGalleryModalStage" }),
    step("runningTaskList",
      ["选好一张，点「贴回原选区」。", "在 PS 里确认结果图层和位置，再清理任务。", "找不到原位置？确认最初捕获的文档仍然打开。"],
      ["Choose a result and place it back to the source.", "Verify the layer and position in PS before clearing tasks.", "Make sure the document used for capture is still open."], { inside: "resultGalleryModalFooter" })
  ], "抽卡 贴回 多张 批次");
  lesson(jobs, "queue", "排队、并发与 Plus 模式", "Queue, concurrency and Plus", [
    step("settingsMaxConcurrentTasksInput",
      ["并发数就是同时提交的任务上限。经常提示任务过多时，先降低它。", "数值应在服务商允许的范围内。", "遇到 429 先等已提交的任务完成，不要连续重试。"],
      ["Concurrency limits simultaneous jobs. Lower it for too-many-task errors.", "Stay within the provider limit.", "For 429 wait for existing jobs to finish before retrying."]),
    step("settingsLocalQueueEnabledInput",
      ["想一次只交一个任务，就打开「本地排队」。", "看任务列表，其余任务应在本地等待。", "关闭前先看队列，等待任务可能按并发上限一起提交。"],
      ["Enable local queuing for one submission at a time.", "Other tasks should wait locally.", "Check the queue before turning it off. Waiting jobs may be submitted together."]),
    step("settingsPlusModeEnabledInput",
      ["只有遇到显存不足时，再考虑显示 Plus 按钮。", "支持的应用可用更大显存，费用也可能更高。", "普通任务用常规运行即可。没有 Plus 时检查应用支持情况。"],
      ["Consider showing Plus if a task runs out of GPU memory.", "Supported apps can use more GPU memory at a higher cost.", "Use normal runs for routine work. Check app support if Plus is absent."])
  ], "卡住 显存不足 429 限流");
  lesson(jobs, "match", "返图错位、偏色或纹理模糊", "Fix misalignment, color or lost texture", [
    step("btnOpenBlendMatchPanel",
      ["在 PS 选返图层，保留下方原图可见。打开「对齐与校色」。", "先预览位置，再调颜色和羽化。边缘吻合再分析并融合。", "提示授权时去目录搜“激活”。构图变化太大可先手动对齐。"],
      ["Select the result above the visible source. Open alignment and color matching.", "Preview position, adjust color and feathering, then analyze and blend.", "Search Topics for activation if locked. Align large composition changes manually."]),
    step("btnDetailTransfer",
      ["位置对了但皮肤发糊？选返图层，打开「细节迁移」。", "从标准半径开始，放大看下方原图的纹理是否自然。", "出现重影时先核对两层位置，再调细节。"],
      ["If aligned skin looks soft, select the result and open Detail Transfer.", "Start with the standard radius and zoom in to check texture.", "For ghosting, verify both layers line up before adjusting detail."]),
    step("workspaceQuickBar",
      ["手动效果稳定后，再按需开自动对齐校色或细节迁移。", "两个都开时先对齐，再迁移细节。", "大幅改变构图的任务，先关掉联动，逐张检查。"],
      ["After manual tests, enable automatic matching or detail transfer if useful.", "With both on, alignment happens first.", "Disable automation for major composition changes and review each image."], { action: "quick-toggle-blend-match" })
  ], "融合 模糊 不清晰 色差 偏移");

  const tools = pick("本地工具箱", "Local tools");
  lesson(tools, "relight", "3D 打光与光影层", "3D lighting and light layers", [
    step("btnOpenRelight",
      ["在 PS 打开练习照。先读下一步，再点「打开布光台」。", "想保留照片细节，可以只输出光影层。", "只想学灯位？可以先用白模练习。关闭布光台就能回到引导。"],
      ["Open a practice photo in PS. Read the next step before opening the lighting studio.", "Use a light layer to preserve photo detail.", "Practice on the white model. Close the studio to return to this guide."]),
    step("btnOpenRelight",
      ["打开布光台，点「读取 PS」，选「三点人像」，拖动灯位。", "切换「光照效果」和「原图」，满意后输出 PS 光影层或导出 PNG。", "想用 AI 打光可生成提示词填入工作台。只看白模时，先确认已读取照片。"],
      ["Open the studio, load from PS, choose three-point portrait lighting and drag a light.", "Compare the lighting view and original. Output a PS light layer or PNG.", "For AI lighting generate a prompt for the workspace. If only a model appears, load the photo."])
  ], "布光 灯光 光照");
  lesson(tools, "effects", "辉光、空间特效、镜头与油画", "Glow, distortions, film and oil paint", [
    step("btnOpenGlowPanel",
      ["用有灯光的照片打开实时辉光。先调阈值，让效果只落在亮处。", "再调强度和半径。灯光有柔和光晕，暗部仍清晰时再应用。", "这组特效需要本机授权。画面发白时提高阈值，想要光线形状可试星芒。"],
      ["Open Glow on a photo with lights. Set the threshold to isolate highlights.", "Adjust strength and radius until lights glow but shadows stay clear.", "Local activation is required. Raise the threshold for haze or try starbursts."]),
    step("btnOpenSpaceFxPanel",
      ["打开空间特效，选热浪，在预览里点一下效果中心。", "调低强度，背景只轻微扭曲就可以点「应用特效」。", "避开脸部。要让热浪沿特定方向走，可手绘路径。"],
      ["Open spatial effects, select heat haze and click the preview to place its center.", "Use low strength for subtle distortion before applying.", "Avoid faces. Draw a path to control direction."]),
    step("btnOpenPostFxPanel",
      ["打开镜头与后期，选「自然胶片」，再微调颗粒和暗角。", "对比原图，四角还有细节再应用到盖印图层。", "脸上颗粒太明显？放大到 100% 后降低颗粒强度。"],
      ["Open post effects, choose natural film and adjust grain and vignette.", "Compare corners against the original before applying to a stamped layer.", "For rough skin, inspect at 100% and reduce grain."]),
    step("btnOpenOilPainting",
      ["打开油画工坊，从预设开始，逐项调笔触、厚涂和细节。", "眼睛轮廓还清晰时，再生成油画图层。", "效果太重时，降低 PS 里结果层的不透明度。"],
      ["Start the oil studio with a preset. Adjust brushwork, thickness and detail one at a time.", "Keep eyes recognizable before creating the layer.", "Lower the result layer opacity in PS if too strong."])
  ], "滤镜 星芒 散光 调色 胶片");
  lesson(tools, "check", "用观察层检查颜色和曝光", "Check color and exposure", [
    step("btnSaturationObserver",
      ["创建饱和度观察层。找出比周围明显更亮的地方。", "越亮代表饱和度越高。记住位置后再点同一按钮隐藏。", "只开一种观察层，以免几个效果叠在一起。"],
      ["Create a saturation check layer and look for bright patches.", "Brighter means more saturated. Click again to hide.", "Use one check layer at a time."]),
    step("btnColorCastObserver",
      ["打开偏色观察，比较脸颊和脖子的颜色。", "色差会被放大。记下差异后再点一次隐藏。", "回到正常颜色后再判断要不要修，避免调过头。"],
      ["Enable color cast checking and compare cheeks with neck.", "Differences are exaggerated. Click again to hide.", "Decide on corrections in normal color to avoid overdoing it."]),
    step("btnClippingObserver",
      ["打开溢出观察，调阈值看高光和暗部。", "重点看白衣服和黑头发。检查完再点一次隐藏。", "导出前若画面异常，在 PS 图层面板关掉剩余观察层。"],
      ["Enable clipping checks and adjust the threshold.", "Inspect white clothing and dark hair. Click again to hide.", "Hide remaining check layers in PS before export."])
  ]);
  lesson(tools, "retouch", "人像精修与绘画藏色", "Portrait retouching and glazing", [
    step("btnFreqSep",
      ["在练习副本上打开高低频，慢慢调半径。", "低频预览刚好看不清毛孔时创建。低频修色块，高频修纹理。", "脸部轮廓也模糊了就减小半径。"],
      ["Open frequency separation on a copy and slowly adjust radius.", "Create when pores just disappear. Use low for color and high for texture.", "Reduce radius if facial contours blur."]),
    step("btnNeutralGray",
      ["创建中性灰层，用低流量白画笔轻刷暗处。", "白色提亮，黑色压暗。切换图层小眼睛对比。", "没变化时，检查是否选中了新建的柔光层。"],
      ["Create neutral gray and gently brush shadows with low-flow white.", "White lightens and black darkens. Toggle layer visibility to compare.", "Check the new Soft Light layer is selected."]),
    step("btnDodgeBurnCurves",
      ["也可以用双曲线。选提亮曲线旁的黑色蒙版，用白画笔轻刷。", "只有涂过的地方变亮。压暗时换另一条曲线的蒙版。", "画出了白线？检查选中的是蒙版缩略图。"],
      ["Alternatively use D&B curves. Brush white on the brightening curve's black mask.", "Only painted areas lighten. Use the other mask for shadows.", "White strokes? Select the mask thumbnail."]),
    step("btnColorGlaze",
      ["打开绘画藏色，分别选亮部和暗部颜色。只想局部上色就选黑蒙版。", "创建图层组后，在黑蒙版上用白画笔显出颜色。", "上色范围太大时，换黑画笔在蒙版上涂回。"],
      ["Choose highlight and shadow colors in Glaze. Pick a black mask for local color.", "Create the group and brush white on the mask to reveal color.", "Paint black on the mask to hide excess color."]),
    step("btnLocalSharpen",
      ["创建局部锐化层，用白画笔在黑蒙版上轻刷眼睛和发丝。", "放大到 100%，边缘应更清楚且没有白边。", "有白边时降低锐化层不透明度。"],
      ["Create local sharpening and brush white on the black mask over eyes and hair.", "At 100% edges should be clear without halos.", "Lower layer opacity for white halos."])
  ], "磨皮 修脸 高低频 肤色");
  lesson(tools, "filters", "盖印、滤镜与选区修复", "Stamp, filter and repair", [
    step("btnStamp",
      ["先点盖印，把当前可见的画面合成一个新图层。", "在 PS 图层面板选中新像素层。原来各层还在。", "先关掉不想合进去的图层，再盖印。"],
      ["Stamp visible content onto a new layer.", "Select the new pixel layer. Originals remain below.", "Hide unwanted layers before stamping."]),
    step("btnGaussianBlur",
      ["想柔化照片，在副本上打开高斯模糊，慢慢增大半径。", "看预览。只体验时点取消，继续用清晰的副本。", "不想模糊整张图，先在 PS 建立选区。"],
      ["Preview Gaussian blur on a copy and increase radius gradually.", "Cancel after practice to keep the copy sharp.", "Make a selection first for local blur."]),
    step("btnSharpen",
      ["想提高清晰度，在清晰的副本上试锐化。", "放大到 100% 对比眼睛和发丝。", "太锐可降低副本不透明度。下一步是另一种锐化方法，任选一种。"],
      ["Try sharpening on a clear duplicate.", "Compare eyes and hair at 100%.", "Reduce opacity if too sharp. The next method is an alternative."]),
    step("btnHighPass",
      ["另复制一层原图，做高反差保留。只调到刚能看见轮廓。", "把副本混合模式改成柔光，检查边缘。", "画面一直灰色？检查改的是副本的混合模式。"],
      ["Apply High Pass to a fresh duplicate until outlines just appear.", "Set the duplicate to Soft Light and inspect edges.", "Still gray? Check the duplicate's blend mode."]),
    step("btnSelectAndMask",
      ["要修选区时，在 PS 框选对象，打开「选择并遮住」。", "细化边缘后，输出为选区。", "看不到选区虚线？检查输出方式和 PS 的选区边缘显示。"],
      ["Select an object and open Select and Mask.", "Refine edges and output a selection.", "If the border is missing, check output mode and selection edge visibility."]),
    step("btnContentAwareFill",
      ["想消除杂物时，选像素层，只圈住杂物，再用内容识别填充。", "放大看接缝和重复纹理。", "选区内是想保留的人物时不要填充。先重画选区。"],
      ["Select a pixel layer, circle only the distraction and use Content-Aware Fill.", "Check seams and repeated textures.", "Redraw first if the selection contains a subject you want to keep."])
  ]);

  const settings = pick("设置与维护", "Settings and maintenance");
  lesson(settings, "license", "激活本机授权，解锁特效", "Activate local effects", [
    step("btnCopyLicenseDeviceCode",
      ["先看授权状态。未激活时复制设备代码，按下方联系方式申请激活码。", "只需要设备代码，别发 API Key。已经激活可直接完成。", "本机授权用于解锁特效。生图账号和额度需另外配置。"],
      ["Check activation. If inactive, copy the device code and use the contact below to request activation.", "Only share the device code. If activated, finish here.", "Activation unlocks local effects. Configure generation credits separately."]),
    step("licenseActivationCode",
      ["把本机对应的激活码粘贴到橙框里。", "确认填的是收到的激活码，别填刚复制的设备代码。", "换过设备时，先核对本机设备代码是否变化。"],
      ["Paste the activation code issued for this device.", "Use the received activation code, not the copied device code.", "After changing devices, recheck the device code."]),
    step("btnActivateLicense",
      ["点「激活」，等待状态更新。", "看到已激活，再回工具箱打开特效。", "仍未激活时，核对粘贴内容是否完整，记录错误提示。"],
      ["Click Activate and wait for status to update.", "Return to Tools after activation succeeds.", "If unsuccessful, check for missing characters and note the error."])
  ], "解锁 付费 设备 未授权");
  lesson(settings, "bundle", "备份与迁移应用、预设和快捷入口", "Back up and move apps and presets", [
    step("btnExportTemplatesJson",
      ["先在旧电脑导出资料包，保存到能找到的位置。", "文件包含两区应用、提示词分类、预设和快捷入口。", "分享前检查私人内容。把备份再复制一份到目标电脑。"],
      ["Export the bundle on the old computer to a familiar folder.", "It includes both regions' apps, prompt categories, presets and quick entries.", "Check for private content before sharing. Copy a backup to the new computer."]),
    step("btnImportTemplatesJson",
      ["在新电脑先导出一份现有资料备份，再导入可信的资料包。", "检查当前资料包和区域，试找一个熟悉的应用。", "旧包没写区域时，应用会归入国内版。切换区域再找一次。"],
      ["Back up the destination first, then import a trusted bundle.", "Check the active bundle and region for a familiar app.", "Older unmarked apps appear in the China region. Switch regions to check."])
  ], "换电脑 恢复 模板 JSON");
  lesson(settings, "appearance", "切换语言、主题、背景与提示音", "Language, theme, background and sound", [
    step("localeControl",
      ["选中文或 English。", "界面文字跟着变化，新建图层会使用所选语言。", "原来图层的名字不会跟着改。想换回来就点原语言。"],
      ["Select Chinese or English.", "Check interface labels and newly created layer names.", "Existing layers keep their names. Choose the previous language to switch back."]),
    step("themeStyleGrid",
      ["先选界面样式，再在下方选配色。", "检查文字和按钮是否看得清。", "背景太花时，先试纯色样式。"],
      ["Choose a style, then a color scheme below.", "Check button and text readability.", "Try a plain style if the background is distracting."]),
    step("themeImageInput",
      ["想用自己的背景，选择一张本地图片。", "看工作台背景是否出现刚选的图。", "文字看不清时，降低背景图片的不透明度。"],
      ["Choose a local image as a background.", "Check the workspace for your image.", "Reduce background opacity if labels are hard to read."]),
    step("btnSoundToggle",
      ["点扬声器图标，调节音量、换音效或静音。", "点面板其他地方可以收起。", "听不到时，先检查静音状态和系统音量。"],
      ["Click the speaker to adjust volume, choose a sound or mute.", "Click outside to dismiss.", "Check mute and system volume if silent."])
  ], "声音 静音 皮肤 颜色 英语 English");
  lesson(settings, "update", "查看版本和检查更新", "Check version and updates", [
    step("btnCheckUpdate",
      ["记下当前版本，点「检查更新」。", "查看版本和更新说明。安装前保存 PS 文档，等当前任务完成。", "如果只是想查版本，这里就可以停下。"],
      ["Note the installed version and check for updates.", "Read the notes. Save PS documents and finish tasks before installing.", "For a version check only, stop here."]),
    step("btnOpenReleasesPage",
      ["可直接点「下载并校验」，也可打开发布页下载。", "选与当前系统和插件版本类型对应的安装包。", "按包内说明操作，重新打开插件后核对版本号。"],
      ["Choose Download & Verify, or open the releases page.", "Match your system and plugin edition.", "Follow the package instructions and verify the version after reopening."])
  ], "升级 下载 安装");

  const help = pick("常见问题排查", "Troubleshooting");
  lesson(help, "connection", "连不上、密钥无效或余额不足", "Connection, key or credit issues", [
    step("runningHubRegionControl",
      ["连不上或报 401？先核对档案和密钥来源。第三方用户直接看最后一步。", "国内版用 .cn 的密钥，国际版用 .ai 的密钥。", "重新复制完整密钥并保存。分享错误截图前遮住密钥。"],
      ["For connection errors or 401 check the active profile and key issuer. Third-party users can skip to the last step.", "Match keys to .cn or .ai.", "Recopy the full key and save. Hide keys in screenshots."]),
    step("runningHubApiCard",
      ["报 416 或额度不足，先核对标记为「使用中」的档案是不是充值时的账号。", "企业级看余额，消费级看积分。", "有积分却提示余额不够？检查密钥类型，再决定是否充值。"],
      ["For 416 or low credits check that the Active profile matches the account you topped up.", "Enterprise uses balance and consumer keys use points.", "If points remain, check key type before buying credits."]),
    step("thirdPartyProviderControl",
      ["第三方用户核对渠道、节点或地址和协议，再刷新模型。", "列表里能找到有权限使用的模型，选中后保存。", "保存后仍失败？记录渠道名、模型名和错误提示，不要附带密钥。"],
      ["Check third-party channel, node or address and protocol. Refresh models.", "Choose an available model and save.", "Record channel, model and error without the key if still failing."])
  ], "连接不上 无法连接 认证失败 积分不足 403 欠费 充值 invalid key");
  lesson(help, "cannot-run", "捕获失败或运行按钮灰色", "Capture fails or Run is disabled", [
    step("btnOpenAppPicker",
      ["点「切换」，选一个应用或工作流。", "工作台出现名称和输入栏。", "应用列表空就去「发现应用」添加。连接异常在目录搜“连不上”。"],
      ["Use Switch to choose an app or workflow.", "Check its name and input fields.", "Add an app via Discover or search Topics for “connection”."], { inside: "appPickerList" }),
    step("workspaceInputArea",
      ["打开 PS 文档，结束正在编辑的文字或裁剪，再捕获。", "看缩略图里是否有清晰的画面。", "空白时检查选区内是否有可见内容。图片太大可先降低捕获分辨率。"],
      ["Open the PS document, finish text edits or crops and capture again.", "Check for a visible preview.", "For blank images check visible pixels inside the selection. Lower capture resolution for large files."]),
    step("btnRun",
      ["检查带星号的图片、文字和选项，等上传或解析完成。", "「开始运行」不再灰色就说明可以尝试了，先核对费用。", "仍然灰色？打开下方「运行日志」找最近的报错。"],
      ["Complete starred images, text and options. Wait for uploads and parsing.", "Check that Run is enabled and review costs first.", "Still disabled? Check the latest error in the log below."])
  ], "点不了 按不了 无法运行 不能运行 灰的 上传失败 没反应");
  lesson(help, "generation-failed", "第三方 API 不出图、Banana 3 生图失败", "Third-party API or Banana 3 generation failed", [
    step("runningTaskList",
      ["先看任务状态。排队、运行或下载中的任务先等一等，别重复点「运行」。", "如果显示超时，到服务方查原任务和扣费记录。确认失败后再往下排查。", "已经出图但没回到 PS？打开画廊选中结果，点「贴回原选区」。"],
      ["Check the task status. If queued, running or downloading, wait without clicking Run again.", "After a timeout, check the original job and charges with the provider. Continue once failure is confirmed.", "Image ready but not in PS? Select it in the gallery and choose Place to Source."]),
    step("workspaceInputArea",
      ["Banana 3 用了超大图？点捕获框右上角「清空」左侧的滑杆，选「捕获分辨率 → 4K」。", "看到 4K 标记后，重新捕获或导入大图。原来的缩略图不会自动缩小。", "只用文字或图片已经很小？直接看下一步。4K 限制的是输入图长边，出图尺寸不用改。"],
      ["Using a large image with Banana 3? Click the sliders left of Clear and choose Capture resolution → 4K.", "Once the 4K badge appears, capture or import the image again. Existing images won’t resize automatically.", "Text only or already using a small image? Skip this step. The limit affects input dimensions only."], { action: "toggle-capture-resolution" }),
    step("workspaceInputArea",
      ["第三方服务可能波动。某个模型反复失败时，打开工作台的「模型」，换一个同样支持当前用途的模型。", "确认模型名已变化，再检查提示词、参考图、尺寸和费用。确认无误后只提交一次。", "没有其他型号？回「设置 → 第三方支持」刷新模型。Midjourney 可选麦光或墨墨。"],
      ["Third-party services can fluctuate. If one model keeps failing, choose another for the same task under Model in the workspace.", "Check the new model name, prompt, references, size and price. Submit only once.", "No other models? Refresh the list in Settings → Third-Party Providers. For Midjourney, choose Maiguang or Momo."])
  ], "模型跑不出来 跑不动 切换模型 换模型 第三方API 大图 图片太大 Banana3 Nano Banana 3 4K switch models");
  lesson(help, "missing-result", "任务完成却没回贴，返图在哪里？", "Completed but no image in PS?", [
    step("runningTaskList",
      ["先别重新运行。点已完成任务的缩略图，看看画廊有没有结果。", "有图时保持源文档打开，点「贴回原选区」。", "画廊里没有图？检查任务是否还在下载，再去服务方核对原任务。"],
      ["Avoid rerunning. Click the completed task thumbnail and check the gallery.", "If a result exists, keep the source open and choose Place to Source.", "No image? Check download progress and the original task at the provider."], { inside: "resultGalleryModalFooter" }),
    step("workspaceQuickBar",
      ["看当前模式。「仅进画廊」会把图片留在插件里。", "下次要直接放回 PS，切到「自动回贴」。", "改开关只影响之后的任务。之前的图仍要从画廊手动贴回。"],
      ["Gallery Only keeps images in the plugin.", "Choose Auto Place for future jobs to place in PS.", "The switch applies to future tasks. Place earlier results manually."], { action: "quick-toggle-auto-return" }),
    step("settingsRatioOffsetCorrectionInput",
      ["贴回后比例不对？下次可试比例偏移修正。", "它会先补边成方形，再居中裁回。", "超宽或超高图可能损失较多分辨率，先用普通比例的副本试。"],
      ["For incorrect proportions try ratio correction next time.", "This pads to square and crops back to center.", "Extreme shapes lose resolution. Try a typical aspect ratio first."])
  ], "没有回贴 不回贴 没有返图 找不到结果 没出图 没贴回 放回失败");
  lesson(help, "timeout", "任务卡住、超时与反馈日志", "Stalled jobs, timeouts and support logs", [
    step("runningTaskList",
      ["查看任务卡上的状态，分清排队、运行和下载。", "排队时等服务端处理。下载中表示还在取回结果。", "超时后先到服务方检查原任务是否出图或扣费，再决定是否重试。"],
      ["Check whether the task is queued, running or downloading.", "Queued jobs wait for the server. Downloads are retrieving results.", "After a timeout check existing results and charges before retrying."]),
    step("settingsTimeoutInput",
      ["经常等网络响应超时，先检查网络，再适当延长请求超时。", "修改会自动保存。延长等待时间不会加快排队。", "只有个别任务慢时，先核对服务方进度，不用反复改设置。"],
      ["For repeated response timeouts check connectivity, then increase request timeout if needed.", "Changes save automatically. This will not speed up queues.", "For one slow job check provider progress first."]),
    step("btnToggleLog",
      ["展开「运行日志」，筛选「错误与警告」，复制相关记录。", "反馈时附上插件版本、PS 版本和出错前点了什么。", "发出前删掉密钥、私人链接和图片信息。不要直接发完整日志。"],
      ["Expand the log, filter errors and warnings and copy relevant entries.", "Include plugin and PS versions and what you clicked before the error.", "Remove keys, private links and image details. Avoid sharing the entire log."])
  ], "报错 日志 客服 错误 一直转圈 进度不动 error");
  return lessons;
}
