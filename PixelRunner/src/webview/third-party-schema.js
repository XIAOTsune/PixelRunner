import { MOMO_MJ_REFERENCES, isMomoChannel } from "../shared/gemini-config.js";
import { getGrsImageModelLabel } from "../shared/grs-config.js";
import { pickLocaleText } from "../shared/i18n.js";

export const THIRD_PARTY_APP_ID = "__pixelrunner_third_party_api__";

function getNewApiMidjourneyInputs(prompt, model, capabilities, momoMidjourney) {
  const t = pickLocaleText;
  const field = (key, label, type, group, options = {}) => ({
    key, label, name: label, type, group, required: false, ...options
  });
  const select = (key, label, value, options, group = "mj-advanced") =>
    field(key, label, "select", group, {
      default: value,
      options: options.map(([id, text]) => ({ value: String(id), label: text }))
    });
  const preset = (key, label, value, options, range, group) => ({
    ...select(key, label, value, [...options, ["__custom__", t("自定义", "Custom")]], group),
    allowCustom: true, customPlaceholder: range
  });
  const ratios = {
    "1:1": t("方图", "Square"), "16:9": t("横屏", "Wide"), "9:16": t("竖屏", "Vertical"),
    "3:2": t("横幅", "Landscape"), "2:3": t("人像", "Portrait"), "21:9": t("宽银幕", "Cinema")
  };
  return [
    {
      ...prompt, label: t("画面描述", "Prompt"), hint: "",
      placeholder: t("描述想画的内容，例如清晨的松林里，一只白鹿穿过薄雾，电影感逆光",
        "Describe the scene, e.g. a white deer in a misty pine forest, cinematic backlight")
    },
    {
      ...model, label: t("模型", "Model"), hidden: false, group: "mj-basic",
      options: model.options.map(option => option.value === "midjourney" ? { ...option, label: "Midjourney" } : option)
    },
    select("model_version", t("版本", "Version"), "9", [
      ["9", "V9"], ["8.2", "V8.2"], ["7", "V7"], ["6.1", "V6.1"], ["niji_8", t("Niji 8 · 动漫", "Niji 8 · Anime")]
    ], "mj-basic"),
    select("aspectRatio", t("画幅", "Aspect ratio"), capabilities.defaultAspectRatio,
      capabilities.aspectRatios.map(ratio => [ratio, ratios[ratio] ? ratio + " · " + ratios[ratio] : ratio]), "mj-basic"),
    select("speed", t("速度", "Speed"), "relax", [
      ["relax", t("Relax · 经济", "Relax · Economy")], ["fast", t("Fast · 快速", "Fast · Priority")]
    ], "mj-basic"),
    { key: "response_format", type: "hidden", default: "url" },
    ...MOMO_MJ_REFERENCES.flatMap(({ key, linksKey, imageKey, zh, en }) => {
      if (key === "depthReferenceUrl") {
        return [
          ...(momoMidjourney ? [field(imageKey, t(zh, en), "image", "mj-references")] : []),
          field(key, t("深度参考链接 · V9", "Depth reference URL · V9"), "text", "mj-references", {
            promptLike: false, placeholder: t("可选，粘贴一个公开图片链接", "Optional, paste one public image URL")
          })
        ];
      }
      return [
        field(key, t(zh, en), "image", "mj-references"),
        field(linksKey, t("或粘贴图片链接", "Or paste image URLs"), "textarea", "mj-references", {
          promptLike: false, placeholder: t("可选，公开 HTTP(S) 图片链接，每行一个", "Optional public HTTP(S) image URLs, one per line")
        })
      ];
    }),
    preset("imageWeight", t("构图参考强度", "Image weight"), "1", [
      [0.5, t("弱 · 0.5", "Low · 0.5")], [1, t("标准 · 1", "Normal · 1")], [1.5, t("强 · 1.5", "High · 1.5")],
      [2, t("很强 · 2", "Very high · 2")]
    ], "0–3", "mj-references"),
    select("quality", t("清晰度", "Quality"), "standard", [["standard", t("标准", "Standard")], ["hd", t("高清 HD", "HD")]]),
    select("style", t("风格模式", "Style"), "vivid", [["vivid", t("标准", "Standard")], ["natural", t("自然 Raw", "Raw")]]),
    preset("stylize", t("风格化", "Stylize"), "100", [
      [0, t("关闭 · 0", "Off · 0")], [50, t("克制 · 50", "Low · 50")], [100, t("标准 · 100", "Normal · 100")],
      [250, t("艺术 · 250", "Artistic · 250")], [500, t("强烈 · 500", "High · 500")], [1000, t("极致 · 1000", "Max · 1000")]
    ], "0–1000"),
    preset("chaos", t("画面变化", "Variety"), "0", [
      [0, t("稳定 · 0", "Stable · 0")], [10, t("轻微 · 10", "Low · 10")], [25, t("多样 · 25", "Varied · 25")],
      [50, t("大胆 · 50", "Bold · 50")], [100, t("随机 · 100", "Wild · 100")]
    ], "0–100"),
    preset("weird", t("奇异度", "Weirdness"), "0", [
      [0, t("关闭 · 0", "Off · 0")], [100, t("轻微 · 100", "Low · 100")], [300, t("超现实 · 300", "Surreal · 300")],
      [1000, t("强烈 · 1000", "High · 1000")]
    ], "0–3000"),
    select("qualityValue", t("细节档位 · V7", "Detail · V7"), "", [
      ["", t("跟随模型", "Model default")], [1, "1"], [2, "2"], [4, "4"]
    ]),
    field("seed", t("随机种子", "Seed"), "number", "mj-advanced", { step: 1, placeholder: t("留空随机", "Random if empty") }),
    field("tile", t("无缝平铺", "Seamless tile"), "checkbox", "mj-advanced"),
    field("negativePrompt", t("排除内容", "Exclude"), "text", "mj-advanced", {
      promptLike: false, placeholder: t("例如文字，水印，边框", "e.g. text, watermark, border")
    })
  ];
}

export function buildThirdPartyApp(descriptor, config, selectedModel, modelOptionsSource, capabilities) {
  const mjProtocol = descriptor.id === "gemini" ? String(capabilities.midjourneyProtocol || "") : "";
  const isMjProxy = mjProtocol === "mj-proxy";
  const isMaiguangMj = mjProtocol === "maiguang-mj";
  const isMaiguangV9 = capabilities.maiguangV9 === true;
  const isMaiguangTlMj = isMaiguangMj && /^TL-Mjdjourney-凯多$/i.test(selectedModel);
  const isSingleRequestMj = mjProtocol === "newapi-openai-images";
  const momoMidjourney = isSingleRequestMj && isMomoChannel(descriptor.channelId, descriptor.apiUrl || config.apiUrl);
  const isGeminiMj = mjProtocol === "newapi-gemini-mj";
  const promptHint = isGeminiMj
    ? pickLocaleText("可直接捕获 Photoshop 画布或导入图片作为垫图。V9 的 Base64 参考图可能需要中转站适配。", "Capture the Photoshop canvas or import an image as a prompt. V9 Base64 references may require relay support.")
    : isMjProxy
      ? "支持直接捕获画布/参考图垫图；下方选择比例后自动附带 --ar，也可在提示词末尾附带 --v、--stylize、--chaos、--cref 等 MJ 原生参数。若使用 V9，Base64 参考图可能需要中转站适配。"
    : isMaiguangV9
      ? pickLocaleText("V9 每次生成 4 张图。主图可选用途，其余参考图用于内容和构图。", "V9 generates four images. Choose a role for the main image. Other references guide content and composition.")
    : isMaiguangMj
      ? "单次提交最多返回 4 张独立成图并全部自动贴回；比例、画质与 2K 高清可在下方直接选择。"
      : "";
  let inputs = [
    { key: "prompt", label: "提示词", name: "提示词", type: "textarea", required: true, hint: promptHint },
    {
      key: "model",
      label: "模型",
      name: "模型",
      type: "select",
      required: true,
      hidden: isSingleRequestMj,
      ...(isSingleRequestMj ? { default: selectedModel } : {}),
      options: modelOptionsSource.map((model) => ({
        value: model,
        label: descriptor.id === "grs" ? getGrsImageModelLabel(model) : model
      }))
    }
  ];
  if (isMaiguangMj) {
    const referenceFields = [
      { key: "mainImage", label: "参考图 1", name: "参考图 1", type: "image", required: false,
        ...(isMaiguangTlMj ? { hint: pickLocaleText("凯多型号最多可添加 4 张参考图。", "The TL model accepts up to four reference images.") } : {}),
        ...(isMaiguangV9 ? {
          label: pickLocaleText("主图", "Main image"),
          warning: pickLocaleText("开始后，参考图将自动上传到麦光。临时链接最长有效 6 小时，持有链接的人无需登录即可查看。",
            "References upload to Maiguang when you start. Anyone with a temporary link can view the image for up to 6 hours.")
        } : {}) }
    ];
    if (isMaiguangTlMj || isMaiguangV9) {
      for (let index = 2; index <= 4; index += 1) {
        referenceFields.push({ key: `referenceImage${index}`, label: `参考图 ${index}`, name: `参考图 ${index}`, type: "image", required: false });
      }
    }
    inputs.unshift(...referenceFields);
  } else if (isMjProxy) {
    inputs.unshift(
      { key: "mainImage", label: "主图 / 垫图", name: "主图", type: "image", required: false },
      { key: "referenceImage", label: "参考图", name: "参考图", type: "image", required: false }
    );
  } else if (!isSingleRequestMj) {
    inputs.unshift(
      { key: "mainImage", label: "主图", name: "主图", type: "image", required: false },
      { key: "referenceImage", label: "参考图", name: "参考图", type: "image", required: false }
    );
  }
  if (isSingleRequestMj) {
    inputs = getNewApiMidjourneyInputs(inputs[0], inputs[1], capabilities, momoMidjourney);
  } else if (isSingleRequestMj || isGeminiMj) {
    inputs.push(
      {
        key: "speed",
        label: pickLocaleText("生成速度", "Speed"),
        name: pickLocaleText("生成速度", "Speed"),
        type: "select",
        default: "relax",
        required: true,
        options: [
          { value: "relax", label: "Relax" },
          { value: "fast", label: "Fast" }
        ],
        hint: pickLocaleText("一次请求生成 4 张图，按提交的速度计费。Fast 即使降速仍按 Fast 计价。", "One request returns four images. Fast is billed at the Fast rate even if generation slows down.")
      },
      {
        key: "aspectRatio",
        label: pickLocaleText("画幅比例", "Aspect ratio"),
        name: pickLocaleText("画幅比例", "Aspect ratio"),
        type: "select",
        default: capabilities.defaultAspectRatio,
        required: true,
        options: capabilities.aspectRatios
      },
      {
        key: "quality",
        label: pickLocaleText("图像品质", "Image quality"),
        name: pickLocaleText("图像品质", "Image quality"),
        type: "select",
        default: "",
        group: "mj-advanced",
        options: [
          { value: "standard", label: pickLocaleText("标准", "Standard") },
          { value: "hd", label: "HD" }
        ]
      },
      {
        key: "style",
        label: pickLocaleText("风格", "Style"),
        name: pickLocaleText("风格", "Style"),
        type: "select",
        default: "",
        group: "mj-advanced",
        options: [
          { value: "vivid", label: pickLocaleText("标准风格", "Vivid") },
          { value: "natural", label: "Raw" }
        ]
      },
      {
        key: "model_version",
        label: pickLocaleText("模型版本", "Model version"),
        name: pickLocaleText("模型版本", "Model version"),
        type: "select",
        default: "",
        group: "mj-advanced",
        options: ["9", "8.2", "7", "6.1", "niji_8"].map(value => ({ value, label: value }))
      },
      {
        key: "response_format",
        type: "hidden",
        default: "url"
      },
      ...[
        ["imageUrls", "参考图链接", "Reference image URLs"],
        ["styleUrls", "风格参考链接", "Style reference URLs"],
        ["characterUrls", "角色参考链接", "Character reference URLs"]
      ].map(([key, zh, en]) => ({
        key, label: pickLocaleText(zh, en), name: pickLocaleText(zh, en),
        type: "textarea", promptLike: false, group: key === "imageUrls" ? "mj-references" : "mj-advanced",
        hint: pickLocaleText("每行一个公开可访问的 HTTP(S) 图片地址。", "One public HTTP(S) image URL per line.")
      })),
      ...[
        ["stylize", "风格化", "Stylize", "--s", 1, 1000],
        ["chaos", "混乱度", "Chaos", "--chaos", 1, 100],
        ["weird", "怪异度", "Weird", "--weird", 1],
        ["imageWeight", "图片权重", "Image weight", "--iw", 0.1],
        ["qualityValue", "画质参数", "Quality value", "--q", 0.1],
        ["seed", "种子", "Seed", "--seed", 1]
      ].map(([key, zh, en, flag, step, max]) => {
        const label = `${pickLocaleText(zh, en)} (${flag})${max ? ` · 0–${max}` : ""}`;
        return { key, label, name: label, type: "number", group: "mj-advanced", step, ...(max ? { min: 0, max } : {}) };
      }),
      { key: "negativePrompt", label: pickLocaleText("排除内容 (--no)", "Exclude (--no)"), type: "text", promptLike: false, group: "mj-advanced" },
      { key: "tile", label: pickLocaleText("平铺 (--tile)", "Tile (--tile)"), type: "checkbox", group: "mj-advanced", default: false },
      { key: "depthReferenceUrl", label: pickLocaleText("深度参考 URL (--dref)", "Depth reference URL (--dref)"), type: "text", promptLike: false, group: "mj-advanced" }
    );
  } else if (isMjProxy) {
    inputs.push(
      {
        key: "mode",
        label: "队列模式",
        name: "队列模式",
        type: "select",
        required: true,
        default: "relax",
        options: [
          { value: "relax", label: "Relax（慢速·默认）" },
          { value: "fast", label: "Fast（快速）" },
          { value: "turbo", label: "Turbo（极速）" }
        ],
        hint: "队列模式由接口字段传递，无需在提示词中写 --fast / --relax。"
      },
      {
        key: "botType",
        label: "风格引擎",
        name: "风格引擎",
        type: "select",
        required: true,
        default: "MID_JOURNEY",
        options: [
          { value: "MID_JOURNEY", label: "Midjourney（通用/写实）" },
          { value: "NIJI_JOURNEY", label: "Niji Journey（二次元/动漫）" }
        ]
      },
      {
        key: "aspectRatio",
        label: "比例",
        name: "比例",
        type: "select",
        required: true,
        default: "auto",
        options: capabilities.aspectRatios
      },
      {
        key: "splitGrid",
        label: "四宫格处理",
        name: "四宫格处理",
        type: "select",
        required: true,
        default: "keep",
        options: [
          { value: "keep", label: "保留四宫格原图" },
          { value: "split", label: "自动拆分为 4 个独立图层" }
        ]
      }
    );
  } else if (isMaiguangV9) {
    const select = (key, label, value, options) => ({
      key, label, name: label, type: "select", required: true, default: value,
      options: options.map(([value, label]) => ({ value, label }))
    });
    inputs.push(
      select("mainImageRole", pickLocaleText("主图用途", "Main image role"), "content", [
        ["content", pickLocaleText("内容", "Content")], ["style", pickLocaleText("风格", "Style")],
        ["character", pickLocaleText("角色", "Character")]
      ]),
      select("aspectRatio", pickLocaleText("比例", "Aspect ratio"), capabilities.defaultAspectRatio,
        capabilities.aspectRatios.map(ratio => [ratio, ratio])),
      select("speed", pickLocaleText("速度", "Speed"), "relax", [["relax", "Relax"], ["fast", "Fast"]]),
      select("hd", pickLocaleText("画质", "Quality"), "false", [
        ["false", pickLocaleText("标准", "Standard")], ["true", pickLocaleText("高清", "HD")]
      ]),
      select("style", pickLocaleText("风格", "Style"), "vivid", [
        ["vivid", pickLocaleText("标准", "Vivid")], ["natural", pickLocaleText("自然", "Natural")]
      ])
    );
  } else if (isMaiguangMj) {
    inputs.push(
      {
        key: "aspectRatio",
        label: "比例",
        name: "比例",
        type: "select",
        required: true,
        default: "auto",
        options: capabilities.aspectRatios
      },
      {
        key: "quality",
        label: "画质",
        name: "画质",
        type: "select",
        required: true,
        default: "1",
        options: [
          { value: "1", label: "标准 (1 · 默认)" },
          { value: "0.5", label: "经济 (0.5)" },
          { value: "0.25", label: "草图 (0.25)" },
          { value: "2", label: "精细 (2)" }
        ]
      },
      {
        key: "hd",
        label: "高清模式",
        name: "高清模式",
        type: "select",
        required: true,
        default: capabilities.defaultHd,
        options: [
          { value: "false", label: "标准分辨率" },
          { value: "true", label: "2K 高清 (hd)" }
        ]
      }
    );
  } else {
    inputs.push({
      key: "aspectRatio",
      label: "比例",
      name: "比例",
      type: "select",
      required: true,
      options: capabilities.allowCustomAspectRatio ? [...capabilities.aspectRatios, { value: "__custom__", label: "自定义比例" }] : capabilities.aspectRatios,
      allowCustom: capabilities.allowCustomAspectRatio,
      customKey: "aspectRatioCustom",
      customPlaceholder: "例如 5:4、7:5 或 1328x768",
      ...(capabilities.isBanana3 && descriptor.id === "gemini"
        ? { hint: "选择 auto 时，有输入图将自动匹配最接近的标准比例，无输入图默认 1:1。" }
        : {})
    });
    inputs.push({
      key: "resolution",
      label: "分辨率",
      name: "分辨率",
      type: "select",
      required: true,
      options: capabilities.resolutions,
      ...(Array.isArray(capabilities.resolutions) && capabilities.resolutions.includes("8K")
        ? { hint: "支持 1K / 2K / 4K / 8K；部分第三方中转暂最高支持 4K，8K 耗时与体积较大。" }
        : {})
    });
    if (capabilities.supportsBackground) {
      inputs.push({
        key: "background",
        label: "背景",
        name: "背景",
        type: "select",
        required: true,
        default: capabilities.defaultBackground || "auto",
        options: [
          { value: "auto", label: "自动 (auto · 默认)" },
          { value: "opaque", label: "不透明背景 (opaque)" },
          { value: "transparent", label: "透明背景 (transparent)" }
        ],
        hint: "默认 auto 不传该字段以兼容所有中转；选择 transparent 可输出带透明通道的 PNG（需渠道支持）。"
      });
    }
    if (capabilities.supportsLayering) {
      inputs.push({
        key: "layer",
        label: pickLocaleText("分层生成", "Layered output"),
        name: pickLocaleText("分层生成", "Layered output"),
        type: "checkbox",
        default: false,
        hint: pickLocaleText(
          "单次提交最多拆成 6 层，层数为上限，实际返回张数由服务决定。启用后会忽略透明背景选项。",
          "One request can return up to 6 layers. This is a maximum, not a guaranteed count. Transparent-background options are omitted when enabled."
        )
      });
      inputs.push({
        key: "layer_max_count",
        label: pickLocaleText("最多图层数", "Maximum layers"),
        name: pickLocaleText("最多图层数", "Maximum layers"),
        type: "select",
        default: "4",
        options: [2, 3, 4, 5, 6].map(value => ({ value: String(value), label: String(value) }))
      });
    }
  }
  return {
    id: THIRD_PARTY_APP_ID,
    appId: THIRD_PARTY_APP_ID,
    name: "第三方 API",
    description: `${descriptor.label} 第三方生图入口`,
    provider: descriptor.id,
    channelId: descriptor.channelId,
    thirdParty: true,
    momoMidjourney,
    newApiMidjourney: isSingleRequestMj,
    maiguangV9: isMaiguangV9,
    inputs
  };
}
