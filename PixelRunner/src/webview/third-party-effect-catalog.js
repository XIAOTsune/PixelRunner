// PixelRunner Third-Party API Graphical Effect Catalog & Prompt Compiler
// Pure ES module (no DOM dependency) so both the webview and Node tests share one source of truth.

export const EFFECT_CATEGORIES = Object.freeze([
  { id: "head", name: "头部面部", nameEn: "Face & Head", tone: "rose", shortName: "面部", shortNameEn: "Face" },
  { id: "hair", name: "头发毛发", nameEn: "Hair & Fur", tone: "amber", shortName: "发丝", shortNameEn: "Hair" },
  { id: "neck", name: "颈部肩颈", nameEn: "Neck & Shoulders", tone: "sky", shortName: "肩颈", shortNameEn: "Neck" },
  { id: "torso", name: "躯干腰腹", nameEn: "Torso & Waist", tone: "lavender", shortName: "体态", shortNameEn: "Torso" },
  { id: "arms", name: "手臂肩腋", nameEn: "Arms", tone: "mint", shortName: "手臂", shortNameEn: "Arms" },
  { id: "hands", name: "手部美甲", nameEn: "Hands & Nails", tone: "warm", shortName: "手部", shortNameEn: "Hands" },
  { id: "legs", name: "腿部丝袜", nameEn: "Legs & Hosiery", tone: "rose", shortName: "腿部", shortNameEn: "Legs" },
  { id: "feet", name: "脚部足踝", nameEn: "Feet & Ankles", tone: "amber", shortName: "脚部", shortNameEn: "Feet" },
  { id: "clothing", name: "服装材质", nameEn: "Clothing & Fabric", tone: "sky", shortName: "服装", shortNameEn: "Outfit" },
  { id: "accessory", name: "配饰道具", nameEn: "Props & Accessories", tone: "lavender", shortName: "配饰", shortNameEn: "Props" },
  { id: "fullbody", name: "全身进阶", nameEn: "Full Body & Pro", tone: "mint", shortName: "全身", shortNameEn: "Body" },
  { id: "lighting", name: "光影布光", nameEn: "Lighting & Grade", tone: "sun", shortName: "光影", shortNameEn: "Light" },
  { id: "background", name: "背景场景", nameEn: "Background & Scene", tone: "sky", shortName: "背景", shortNameEn: "Scene" },
  { id: "weapon", name: "武器特效", nameEn: "Weapons", tone: "warm", shortName: "武器", shortNameEn: "Weapon" },
  { id: "cleanup", name: "去杂清理", nameEn: "Cleanup & Erase", tone: "mint", shortName: "去杂", shortNameEn: "Clean" },
  { id: "effects", name: "特效氛围", nameEn: "VFX & Particles", tone: "lavender", shortName: "特效", shortNameEn: "VFX" },
  { id: "other", name: "创意工具", nameEn: "Creative Tools", tone: "amber", shortName: "创意", shortNameEn: "Other" }
]);

// Quick-jump categories displayed on the compact workspace launcher strip
export const QUICK_CATEGORY_IDS = Object.freeze(["head", "hair", "clothing", "lighting", "background", "effects"]);

// Crisp 24x24 vector SVG paths matching PixelRunner's icon language
export const EFFECT_CATEGORY_ICONS = Object.freeze({
  all: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/></svg>',
  head: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="11.5" r="7.5"/><circle cx="9.2" cy="10.5" r="0.9" fill="currentColor" stroke="none"/><circle cx="14.8" cy="10.5" r="0.9" fill="currentColor" stroke="none"/><path d="M9.5 14.8c.7.9 1.6 1.3 2.5 1.3s1.8-.4 2.5-1.3"/><path d="M5.5 9.2c1.8-2.4 4.2-3.2 6.5-3.2 2.4 0 4.7.8 6.5 3.2"/></svg>',
  hair: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5.5 19c.2-4.6 1.2-7.8 2.6-10.2C9.5 6.4 11 5 13 5c3.2 0 5.5 2.5 5.5 6.4 0 2.7-.8 5.2-1.8 7.6"/><path d="M9.5 19c.3-3.6 1.5-6.8 3.8-9.2"/><path d="M13.3 19c.4-2.5 1.2-4.8 2.6-6.8"/></svg>',
  neck: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9.5 4.5v5.8c0 1.4-1.2 2.4-2.7 3l-2.3.9"/><path d="M14.5 4.5v5.8c0 1.4 1.2 2.4 2.7 3l2.3.9"/><path d="M6.5 15.6c1.8 1.2 3.7 1.8 5.5 1.8s3.7-.6 5.5-1.8"/><circle cx="12" cy="19.2" r="1.2"/></svg>',
  torso: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7.5 4.5h9l1.3 4.2c-.9 2-1.8 3.6-1.8 5.3 0 1.8.8 3.5 1.5 5.5h-11c.7-2 1.5-3.7 1.5-5.5 0-1.7-.9-3.3-1.8-5.3L7.5 4.5Z"/><path d="M9.6 4.5 12 7.5l2.4-3"/></svg>',
  arms: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 17.5c0-3.2 1.6-6.2 4.2-7.5l2.3-1.2c1.4-.7 2.8-.1 3.4 1.2.5 1.2.1 2.7-1.1 3.4l-1.8 1"/><path d="M6 17.5h10.5c1.5 0 2.5-1.2 2.5-2.7 0-2.5-1.7-4.8-4.2-5.3"/></svg>',
  hands: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8.5 11.5V6.5a1.2 1.2 0 1 1 2.4 0v4.3"/><path d="M10.9 10.2V5.3a1.2 1.2 0 1 1 2.4 0v5.1"/><path d="M13.3 10.6V6.4a1.2 1.2 0 1 1 2.4 0v4.8"/><path d="M15.7 11.4V8.5a1.15 1.15 0 1 1 2.3 0v5.3c0 3.4-2.5 5.7-5.8 5.7h-.7c-2.6 0-4.6-1.5-5.6-4L4.7 12.6a1.2 1.2 0 0 1 2.1-1.1l1.7 2.2"/></svg>',
  legs: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 4h8l-.8 6.5L13.5 20h-2.1l.6-8.2L9.8 20H7.6L8.8 10.5 8 4Z"/></svg>',
  feet: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9.5 4.5v6.8c0 1.4-.8 2.6-2 3.4l-1.4.9c-.8.5-1.1 1.5-.7 2.4.4.8 1.2 1.2 2.1 1.2h10.2c1.2 0 2.1-.9 2.1-2 0-1-.7-1.9-1.7-2.1l-3.4-.7c-1-.2-1.7-1.1-1.7-2.1V4.5"/></svg>',
  clothing: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8.5 4.5 5 7.2l2 3.3 1.5-.8V19.5h7V9.7l1.5.8 2-3.3-3.5-2.7a3.6 3.6 0 0 1-7 0Z"/></svg>',
  accessory: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8.5 5.5h7l2.5 3.3-6 5.4-6-5.4 2.5-3.3Z"/><circle cx="12" cy="15.5" r="4.5"/></svg>',
  fullbody: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="5.2" r="2.2"/><path d="M7.5 10.2h9M12 10.2v5.3M12 15.5l-2.6 4.8M12 15.5l2.6 4.8M9.5 10.2 8 15M14.5 10.2 16 15"/></svg>',
  lighting: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8"/></svg>',
  background: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="m4.5 16.5 4.8-4.8 3.4 3.3 2.7-2.6 4.1 4.1"/><circle cx="15.8" cy="8.8" r="1.3"/></svg>',
  weapon: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M19.5 4.5 14 6 6.8 13.2l4 4L18 10l1.5-5.5Z"/><path d="M5.5 12.5 11.5 18.5M7 17l-2.5 2.5"/></svg>',
  cleanup: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14.5 4.5 19.5 9.5 10.5 18.5H5.5v-5l9-9Z"/><path d="M11.5 7.5 16.5 12.5M4.5 19.5h15"/></svg>',
  effects: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.5 13.9 9l5.6 1.9-5.6 1.9L12 18.5l-1.9-5.7-5.6-1.9L10.1 9 12 3.5Z"/><path d="M18.5 15.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2Z"/></svg>',
  other: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.8 19.5 8v8L12 20.2 4.5 16V8L12 3.8Z"/><path d="M4.5 8 12 12.2 19.5 8M12 12.2v8"/></svg>'
});

// Concise Chinese -> Pinyin initials dictionary for instant fuzzy search
const PINYIN_INITIALS = {
  全: "q", 部: "b", 头: "t", 面: "m", 脸: "l", 眼: "y", 睛: "j", 瞳: "t", 孔: "k", 鼻: "b", 梁: "l",
  嘴: "z", 唇: "c", 眉: "m", 毛: "m", 牙: "y", 齿: "c", 泪: "l", 痕: "h", 下: "x", 颌: "h", 线: "x",
  精: "j", 修: "x", 磨: "m", 皮: "p", 肤: "f", 质: "z", 容: "r", 妆: "z", 睫: "j", 甜: "t", 美: "m",
  偶: "o", 像: "x", 清: "q", 冷: "l", 御: "y", 姐: "j", 少: "s", 年: "n", 男: "n", 仙: "x", 侠: "x",
  表: "b", 情: "q", 控: "k", 制: "z", 提: "t", 亮: "l", 柔: "r", 润: "r", 发: "f", 丝: "s", 沙: "s",
  龙: "l", 风: "f", 吹: "c", 动: "d", 态: "t", 飘: "p", 逸: "y", 刘: "l", 海: "h", 假: "j", 蓬: "p",
  松: "s", 颈: "j", 肩: "j", 锁: "s", 骨: "g", 天: "t", 鹅: "e", 躯: "q", 干: "g", 腰: "y", 腹: "f",
  体: "t", 肉: "r", 感: "g", 纤: "x", 细: "x", 胸: "x", 曲: "q", 马: "m", 甲: "j", 肌: "j", 湿: "s",
  身: "s", 水: "s", 光: "g", 手: "s", 臂: "b", 副: "f", 乳: "r", 腋: "y", 指: "z", 套: "t", 腿: "t",
  袜: "w", 黑: "h", 白: "b", 渔: "y", 网: "w", 勒: "l", 破: "p", 损: "s", 脚: "j", 足: "z", 踝: "h",
  透: "t", 服: "f", 装: "z", 材: "c", 衣: "y", 廉: "l", 价: "j", 绷: "b", 紧: "j", 褶: "z", 皱: "z",
  盔: "k", 机: "j", 护: "h", 打: "d", 底: "d", 裤: "k", 带: "d", 配: "p", 饰: "s", 道: "d", 具: "j",
  金: "j", 属: "s", 木: "m", 旧: "j", 战: "z", 宝: "b", 石: "s", 绒: "r", 接: "j", 缝: "f", 归: "g",
  位: "w", 超: "c", 校: "x", 色: "s", 盲: "m", 盒: "h", 玩: "w", 视: "s", 图: "t", 影: "y", 棚: "p",
  拍: "p", 补: "b", 轮: "l", 廓: "k", 丁: "d", 达: "d", 尔: "e", 过: "g", 曝: "p", 电: "d", 胶: "j",
  片: "p", 调: "t", 赛: "s", 博: "b", 霓: "n", 虹: "h", 日: "r", 系: "x", 镜: "j", 晕: "y", 背: "b",
  景: "j", 虚: "x", 化: "h", 扩: "k", 充: "c", 空: "k", 气: "q", 场: "c", 照: "z", 替: "t", 换: "h",
  国: "g", 墨: "m", 武: "w", 器: "q", 兵: "b", 剑: "j", 斩: "z", 枪: "q", 焰: "y", 烟: "y", 雾: "w",
  去: "q", 杂: "z", 物: "w", 路: "l", 人: "r", 擦: "c", 除: "c", 印: "y", 文: "w", 字: "z", 碎: "s",
  地: "d", 特: "t", 效: "x", 火: "h", 冰: "b", 霜: "s", 雷: "l", 樱: "y", 花: "h", 瓣: "b", 萤: "y",
  粒: "l", 子: "z", 翼: "y", 创: "c", 意: "y", 植: "z", 入: "r", 溶: "r", 油: "y", 画: "h", 笔: "b",
  触: "c", 写: "x", 实: "s", 然: "r", 自: "z", 综: "z", 合: "h", 升: "s", 级: "j", 塑: "s", 形: "x",
  中: "z", 性: "x", 灰: "h", 优: "y", 高: "g", 强: "q", 锐: "r", 瘦: "s", 胖: "p", 丰: "f", 满: "m",
  移: "y", 删: "s", 改: "g", 加: "j", 暗: "a", 暖: "n", 酷: "k", 帅: "s", 可: "k", 爱: "a"
};

export function toPinyinInitials(text) {
  let out = "";
  for (const ch of String(text || "")) {
    out += PINYIN_INITIALS[ch] || ch.toLowerCase();
  }
  return out;
}

// Helper constructors for compact, readable preset definitions
function slider(id, label, labelEn, defaultVal = 65, opts = {}) {
  return {
    type: "slider",
    id,
    label,
    labelEn,
    min: opts.min ?? 0,
    max: opts.max ?? 100,
    step: opts.step ?? 5,
    default: defaultVal,
    unit: opts.unit ?? "%",
    levels: opts.levels || null,
    desc: opts.desc || "",
    descEn: opts.descEn || ""
  };
}

function chips(id, label, labelEn, options, defaultVal) {
  const normalized = options.map((opt) => ({
    value: opt[0],
    label: opt[1],
    labelEn: opt[2],
    prompt: opt[3]
  }));
  return {
    type: "chips",
    id,
    label,
    labelEn,
    default: defaultVal ?? normalized[0].value,
    options: normalized
  };
}

function toggle(id, label, labelEn, defaultVal, onPrompt, offPrompt = "") {
  return {
    type: "toggle",
    id,
    label,
    labelEn,
    default: Boolean(defaultVal),
    onPrompt,
    offPrompt
  };
}

function textField(id, label, labelEn, opts = {}) {
  return {
    type: "text",
    id,
    label,
    labelEn,
    default: opts.default || "",
    placeholder: opts.placeholder || "输入具体描述...",
    placeholderEn: opts.placeholderEn || "Enter details...",
    suggestions: Array.isArray(opts.suggestions) ? opts.suggestions : []
  };
}

export function describeSliderLevel(value, control = {}) {
  const v = Number(value);
  const custom = Array.isArray(control.levels) && control.levels.length >= 4 ? control.levels : null;
  if (!Number.isFinite(v) || v <= 0) return custom ? custom[0] : "关闭";
  if (v <= 30) return custom ? custom[1] : "轻微";
  if (v <= 65) return custom ? custom[2] : "自然适中";
  if (v <= 85) return custom ? custom[3] : "明显强化";
  return custom ? (custom[4] || custom[3]) : "极致";
}

function levelPhrase(v, name, phrases) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n <= 30) return `${name}控制在轻微幅度（约${n}%，${phrases[0]}）`;
  if (n <= 65) return `${name}保持自然适中（约${n}%，${phrases[1]}）`;
  if (n <= 85) return `${name}做明显强化（约${n}%，${phrases[2]}）`;
  return `${name}拉到极致表现（约${n}%，${phrases[3] || phrases[2]}）`;
}

function chipPrompt(preset, controlId, values) {
  const ctrl = (preset.controls || []).find((c) => c.id === controlId && c.type === "chips");
  if (!ctrl) return "";
  const val = values[controlId] ?? ctrl.default;
  const hit = ctrl.options.find((o) => o.value === val) || ctrl.options[0];
  return hit ? hit.prompt : "";
}

function togglePrompt(preset, controlId, values) {
  const ctrl = (preset.controls || []).find((c) => c.id === controlId && c.type === "toggle");
  if (!ctrl) return "";
  const on = controlId in values ? Boolean(values[controlId]) : Boolean(ctrl.default);
  return on ? ctrl.onPrompt : (ctrl.offPrompt || "");
}

function cleanTextVal(values, controlId, fallback = "") {
  const raw = String(values[controlId] ?? fallback).trim();
  return raw;
}

const GUARDRAIL_PORTRAIT = "严格锁定构图、机位透视、人物姿态、服装款式、背景及全局主光方向不变，不做无故旋转、缩放或裁切。";
const GUARDRAIL_IDENTITY = "严格保持人物原始五官比例、表情神态与本人识别度，杜绝换脸或塑料感。";
const GUARDRAIL_PATTERN = "像素级锁定服装印花、刺绣与刚体配饰形状及颜色，随曲面自然透视变形，绝不糊化或丢失。";
const GUARDRAIL_OPTICS = "所有修改区域必须与原图颗粒噪点、景深清晰度及光源色温无缝融合，消除合成贴图感。";

function assemblePrompt({ task, details = [], guardrails = [], extraNote = "" }) {
  const cleanDetails = details.map((d) => String(d || "").trim()).filter(Boolean);
  const cleanGuards = guardrails.map((g) => String(g || "").trim()).filter(Boolean);
  const lines = [`【修图目标】${task}`];
  if (cleanDetails.length > 0) {
    lines.push(`【效果控制】${cleanDetails.join("；")}。`);
  }
  if (cleanGuards.length > 0) {
    lines.push(`【画面保护】${cleanGuards.join(" ")}`);
  }
  const note = String(extraNote || "").trim();
  if (note) {
    lines.push(`【补充微调】${note}`);
  }
  return lines.join("\n");
}

// Curated, PixelRunner-optimized graphical effect presets across all 17 categories
const RAW_EFFECT_PRESETS = [
  // ==================== 1. 头部面部 (head) ====================
  {
    id: "head-portrait-refine",
    category: "head",
    title: "面部综合精修",
    titleEn: "Portrait Face Polish",
    summary: "一站式优化肤质、下颌线、面部光影与眼神通透度，保持本人神韵。",
    summaryEn: "All-in-one skin, jawline, lighting, and eye clarity polish while keeping identity.",
    tags: ["精修", "人像", "磨皮", "修容", "cos", "皮肤"],
    controls: [
      slider("skin", "肤质细腻度", "Skin Smoothness", 60, { desc: "高低频修护瑕疵，数值越高越细腻" }),
      slider("contour", "立体修容感", "3D Contour", 50, { desc: "优化下颌线、鼻梁高光与颧骨明暗" }),
      slider("eyes", "眼神提亮度", "Eye Clarity", 55, { desc: "增强虹膜通透感与眼神光" }),
      toggle("keepTexture", "保留真实毛孔与原妆", "Keep Pores & Makeup", true, "保留细腻真实皮肤纹理与原有妆面特征，避免过度磨皮成蜡像")
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物面部进行商业级人像精修，整体提升肌肤质感、面部立体度与眼神神采，并清理遮挡面部的零散碎发。",
        details: [
          levelPhrase(v.skin, "肤质修护", ["仅弱化明显瑕疵与暗沉", "均匀肤色并柔化斑点痘印", "细腻高低频精修平滑肤质", "精致无瑕棚拍级丝滑肤质"]),
          levelPhrase(v.contour, "面部修容", ["轻度修饰双下巴与下颌轮廓", "自然提升鼻梁、颧骨与下颌线立体光影", "清晰锐化面部骨相明暗层次", "强雕塑感精致立体修容"]),
          levelPhrase(v.eyes, "眼部提亮", ["轻度提亮瞳孔", "增强原瞳色层次并补充自然眼神光", "清晰通透的虹膜细节与明亮高光", "晶莹剔透的棚拍级眼神高光"]),
          togglePrompt(this, "keepTexture", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-skin-smooth",
    category: "head",
    title: "自然肤质磨皮",
    titleEn: "Natural Skin Retouch",
    summary: "弱化痘印、色斑与卡粉暗沉，同时保留真实肌肤纹理与通透度。",
    summaryEn: "Smooth blemishes and uneven tone while preserving natural skin pores.",
    tags: ["磨皮", "祛痘", "去斑", "皮肤", "毛孔", "高低频"],
    controls: [
      slider("smooth", "磨皮力度", "Smoothing", 60),
      slider("pore", "纹理保留", "Texture Retain", 70, { desc: "越高越保留 T 区与面颊自然毛孔细节" }),
      chips("finish", "肤质倾向", "Skin Finish", [
        ["natural", "自然通透", "Natural", "呈现健康通透的真实肌肤光泽，明暗过渡柔和"],
        ["matte", "丝绒哑光", "Velvet Matte", "呈现高级丝绒哑光妆感，控制面部多余油光"],
        ["dewy", "水光清透", "Dewy Glow", "在颧骨、鼻尖与下巴呈现柔和细腻的水润光泽"]
      ], "natural")
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物皮肤进行高低频级自然磨皮精修，淡化痘印、斑点、黑眼圈、泛红与卡粉暗沉。",
        details: [
          levelPhrase(v.smooth, "瑕疵修护", ["仅清理局部明显痘印斑点", "均匀肤色并柔化细纹暗沉", "深度平滑粗糙肤质与色斑", "通透无瑕的精修肤质"]),
          levelPhrase(v.pore, "真实肌理保留", ["保留轻度柔焦肌理", "保留自然细腻的皮肤微起伏", "清晰保留 T 区与面颊差异化真实毛孔", "完整保留原始微距级皮肤质感绝不塑料化"]),
          chipPrompt(this, "finish", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-3d-contour",
    category: "head",
    title: "立体修容塑形",
    titleEn: "3D Face Contouring",
    summary: "通过光影与修容强化面部三庭五眼立体度，可选自然/CG/厚涂质感。",
    summaryEn: "Enhance facial depth and light-shadow sculpting across retouch styles.",
    tags: ["修容", "CG", "厚涂", "立体", "鼻影", "高光"],
    controls: [
      chips("style", "修容风格", "Contour Style", [
        ["natural", "自然写实", "Natural", "采用商业摄影级自然修容，强调真实骨相过渡与通透面中提亮"],
        ["cg", "精致 CG 感", "CG Polish", "采用高精度 CG 级面部渲染，皮肤光影平滑通透、面部高光点精致立体"],
        ["painterly", "半厚涂质感", "Painterly", "融入细腻插画厚涂光影笔触，强化面颊腮红过渡与色彩通透度"],
        ["editorial", "杂志立体感", "Editorial", "增强颧骨、眉弓与下颌的雕塑感明暗反差，凸显高级骨相"]
      ], "natural"),
      slider("strength", "修容强度", "Intensity", 65),
      slider("blush", "气色腮红", "Blush & Glow", 35)
    ],
    build(v) {
      return assemblePrompt({
        task: "在不破坏人物原始五官结构的前提下，重塑面部修容光影与立体层次。",
        details: [
          chipPrompt(this, "style", v),
          levelPhrase(v.strength, "修容立体度", ["微幅强化鼻梁与下颌影", "清晰勾勒额头、鼻梁、苹果肌与下颌光影", "显著加深轮廓阴影视感更立体", "极致雕塑级光影重塑"]),
          levelPhrase(v.blush, "面部气色腮红", ["轻微柔和自然红润", "自然通透的苹果肌红晕", "明艳有氛围感的精致腮红", "饱满氛围感妆面红晕"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-sweet-idol",
    category: "head",
    title: "甜美偶像脸塑形",
    titleEn: "Sweet Idol Face",
    summary: "柔和下颌线条、适度放大双眼与水润卧蚕，打造甜美清透偶像气质。",
    summaryEn: "Soften jawline, gently enlarge eyes and brighten aegyo-sal for an idol look.",
    tags: ["甜美", "偶像", "萝莉", "少女", "幼态", "可爱", "液化"],
    controls: [
      slider("soften", "轮廓柔化", "Soft Contour", 60, { desc: "弱化硬朗棱角，呈现流畅鹅蛋/柔和心形脸" }),
      slider("eyes", "双眸放大", "Eye Enlarge", 40),
      slider("aegyo", "卧蚕与水润感", "Aegyo-sal & Glow", 55),
      slider("skin", "磨皮通透度", "Skin Clarity", 65),
      toggle("keepId", "严守本人五官辨识度", "Lock Identity", true, "所有调整均以本人五官特征为基准微调，绝不变成陌生人")
    ],
    build(v) {
      return assemblePrompt({
        task: "将人物面部微调为甜美清透的偶像少女气质，线条柔顺柔和、眉眼灵动讨喜。",
        details: [
          levelPhrase(v.soften, "脸型柔和化", ["轻微收顺下颌棱角", "柔化颧骨与下颌打造流畅鹅蛋脸", "明显柔和幼态化短圆下巴线条", "极致柔润饱满的少女感轮廓"]),
          levelPhrase(v.eyes, "眼眸放大", ["微微增大约5%-8%更显有神", "自然放大约12%增强圆润灵动感", "明显放大眼眸强化甜美萌感", "大而水灵的二次元偶像眼眸比例"]),
          levelPhrase(v.aegyo, "卧蚕与气色", ["轻度提亮眼下与唇部", "勾勒自然清透的卧蚕与微粉腮红", "强化水灵卧蚕、鼻尖微红与嘟嘟唇光", "精致爱豆舞台级卧蚕与清透水光妆"]),
          levelPhrase(v.skin, "肌肤通透度", ["轻柔提亮肤色", "干净通透的自然瓷感肌肤", "细腻柔嫩的偶像棚拍肤质", "极致丝滑无瑕的清透少女肌"]),
          togglePrompt(this, "keepId", v)
        ],
        guardrails: [GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-cool-queen",
    category: "head",
    title: "清冷御姐脸塑形",
    titleEn: "Cool Queen Face",
    summary: "锐化下颌线与颧骨骨相、微挑眉眼，塑造高冷大气的御姐气场。",
    summaryEn: "Sharpen jawline and cheekbones with subtly lifted eyes for an elegant aura.",
    tags: ["御姐", "高冷", "成熟", "骨相", "凤眼", "下颌线"],
    controls: [
      slider("jawline", "下颌线锐度", "Jawline Sharpness", 70),
      slider("cheekbone", "颧骨骨相感", "Cheekbone Depth", 55),
      slider("eyeLift", "眼尾与眉峰上挑", "Eye & Brow Lift", 50),
      slider("slim", "面部收窄", "Face Slim", 50),
      toggle("keepId", "严守本人五官辨识度", "Lock Identity", true, "仅做气质向骨相与线条精修，保留原五官识别特征")
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物面部进行成熟清冷的御姐骨相重塑，强化轮廓利落感与大气立体的眉眼气场。",
        details: [
          levelPhrase(v.jawline, "下颌线锐化", ["轻微收紧下颌角", "塑造清晰利落的流畅V型下颌线", "明显锐化下颌轮廓凸显骨感线条", "极致利落清晰的超模级下颌折角"]),
          levelPhrase(v.cheekbone, "颧骨立体感", ["轻度提升颧骨高光", "自然塑造颧骨立体明暗转折", "深邃利落的颧骨骨骼阴影与高光", "强雕刻感的清冷高级骨相"]),
          levelPhrase(v.eyeLift, "眉眼上扬气场", ["眼尾与眉峰微微上提增英气", "形成自然大气的微挑凤眼与舒展挑眉", "明显上挑的凌厉眼尾与高冷眉弓", "极具压迫感与魅惑感的猫眼高挑眉眼"]),
          levelPhrase(v.slim, "面部瘦削度", ["轻微收紧颊脂垫", "整体收窄面部轮廓约8%", "明显修长清瘦的骨感脸型", "极致利落修长的高级脸比例"]),
          togglePrompt(this, "keepId", v)
        ],
        guardrails: [GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-male-sculpt",
    category: "head",
    title: "少年/美男脸精修",
    titleEn: "Handsome / Youthful Face",
    summary: "针对男性或中性角色定制，可选清冷仙侠、乙女美男、少年中性或成熟硬朗。",
    summaryEn: "Tailored male/androgynous facial sculpting across 4 stylistic archetypes.",
    tags: ["美男", "少年", "仙侠", "男性", "乙女", "反派", "中性", "骨相"],
    controls: [
      chips("archetype", "气质类型", "Archetype", [
        ["xianxia", "清冷仙侠", "Immortal", "塑造清逸俊朗的仙侠骨相，眉眼深邃清冷、鼻梁高挺利落、肤质洁净通透"],
        ["otome", "精致美男", "Bishonen", "打造精致立体的乙女向美男轮廓，眉骨清晰、睫毛修长、薄唇利落、气质优雅"],
        ["youth", "少年中性", "Youthful", "呈现干净清爽的少年感轮廓，线条清瘦舒展、眉眼清澈、不过度阳刚也不显女气"],
        ["mature", "成熟硬朗", "Mature", "强化成熟男性的眉弓、鼻梁与下颌折角，保留适度真实肌理与深邃沉稳气场"]
      ], "xianxia"),
      slider("bone", "骨骼棱角感", "Bone Structure", 65),
      slider("skin", "肤质干净度", "Skin Cleanliness", 55)
    ],
    build(v) {
      return assemblePrompt({
        task: "按指定男性/少年气质方向精修人物面部骨骼光影与眉眼细节。",
        details: [
          chipPrompt(this, "archetype", v),
          levelPhrase(v.bone, "骨相与棱角", ["微调眉弓与鼻梁立体感", "清晰勾勒眉骨、鼻梁与下颌线条", "显著强化俊朗骨相与折角光影", "极致雕塑感的锋利俊美骨相"]),
          levelPhrase(v.skin, "肤质修整", ["清理瑕疵并保留明显自然肌理", "均匀肤色同时保留干净真实的皮肤质感", "细腻通透的商业级男装精修肤质", "洁净无瑕的CG级精致肌肤"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-eye-clarity",
    category: "head",
    title: "瞳孔通透提亮",
    titleEn: "Eye & Iris Clarity",
    summary: "增强虹膜纹理层次与自然眼神光，清洁眼白血丝，不改原始瞳色。",
    summaryEn: "Enhance iris detail, clarity, and natural catchlights without changing eye color.",
    tags: ["眼睛", "瞳孔", "眼神光", "美瞳", "虹膜"],
    controls: [
      slider("clarity", "虹膜通透度", "Iris Clarity", 65),
      slider("catchlight", "眼神光亮度", "Catchlight", 60),
      chips("shape", "眼神光形态", "Catchlight Shape", [
        ["studio", "棚拍柔光点", "Studio Dot", "补充干净利落的棚拍柔光圆形眼神光，位置严格匹配原图主光源"],
        ["window", "自然窗光影", "Window Light", "在瞳孔边缘融入柔和的自然窗光反射与下缘半月形透光"],
        ["sparkle", "晶莹星芒感", "Sparkle", "强化眼球湿润水光与细腻星点高光，使眼眸更具二次元通透灵气"]
      ], "studio")
    ],
    build(v) {
      return assemblePrompt({
        task: "精修人物双眸，提升虹膜细节层次、眼球水润感并淡化眼白血丝与暗沉。",
        details: [
          levelPhrase(v.clarity, "虹膜纹理与通透度", ["轻微提亮暗沉瞳孔", "清晰呈现原瞳色虹膜纹路与外圈深邃感", "高度通透有宝石质感的虹膜层次", "极致澄澈晶莹的微距级瞳孔细节"]),
          levelPhrase(v.catchlight, "眼神高光强度", ["柔和自然微光", "明亮自然的湿润眼神光", "醒目清澈的双高光反射", "璀璨闪耀的棚拍高光"]),
          chipPrompt(this, "shape", v)
        ],
        guardrails: ["严格保持眼睛大小、眼型位置和原始瞳色色相不变，眼白自然提亮绝不泛蓝假白。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-eye-makeup",
    category: "head",
    title: "精致眼妆与睫毛",
    titleEn: "Eye Makeup & Lashes",
    summary: "精修眼影晕染、根根分明的上下睫毛与细闪高光，贴合角色妆感。",
    summaryEn: "Refine eyeshadow gradients, crisp lashes, and subtle shimmer highlights.",
    tags: ["眼妆", "睫毛", "亮晶晶", "补妆", "眼线"],
    controls: [
      chips("style", "妆感方向", "Makeup Style", [
        ["clean", "清透自然妆", "Clean", "精细修整原眼妆晕染、流畅内眼线与自然纤长睫毛，干净无脏感"],
        ["shimmer", "星钻细闪妆", "Shimmer", "在眼皮中央与卧蚕点缀细腻璀璨的珠光微闪，保持高级透亮不显廉价"],
        ["stage", "精致角色妆", "Cosplay Stage", "强化眼尾层次晕染、根根分明的簇状睫毛与精致下至过渡，贴合角色人设"],
        ["smoky", "深邃烟熏妆", "Smoky", "加深眼窝与眼尾深邃层次，平滑过渡烟熏边界，强化冷艳氛围"]
      ], "clean"),
      slider("intensity", "妆容浓度", "Intensity", 55),
      slider("lashes", "睫毛精细度", "Lash Detail", 65)
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物眼妆进行高精度补妆与细节精修，消除卡粉结块与飞粉杂色。",
        details: [
          chipPrompt(this, "style", v),
          levelPhrase(v.intensity, "眼妆显色度", ["极轻度补齐脱妆区域", "自然精致的贴肤眼妆显色", "层次分明的精致上镜眼妆", "浓郁华丽的舞台特写级眼妆"]),
          levelPhrase(v.lashes, "睫毛质感", ["清理粘连保持自然", "根根分明且带自然弧度的纤长睫毛", "清晰精致的漫画/杂志级簇状睫毛", "极精细微距级根根立体睫毛"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-lips-polish",
    category: "head",
    title: "唇部柔润修型",
    titleEn: "Lip Smooth & Gloss",
    summary: "抚平起皮唇纹、优化唇峰轮廓并定制水润镜面或丝绒雾面妆效。",
    summaryEn: "Smooth lip lines and refine texture into dewy gloss or velvet matte.",
    tags: ["嘴唇", "唇纹", "口红", "水润", "唇釉"],
    controls: [
      slider("smooth", "唇纹柔化", "Smooth Lines", 70),
      chips("finish", "唇妆质感", "Lip Finish", [
        ["moist", "自然水润", "Natural Moist", "保持原本唇色色相，呈现健康柔润的自然水光感"],
        ["glass", "玻璃镜面", "Glass Gloss", "打造清透晶莹的镜面水光唇釉质感，高光细腻立体"],
        ["velvet", "丝绒雾面", "Velvet Matte", "呈现高级柔和的雾面丝绒唇妆，边缘自然微晕染"]
      ], "moist"),
      slider("plump", "饱满度微调", "Fullness", 30)
    ],
    build(v) {
      return assemblePrompt({
        task: "精修人物唇部细节，去除干裂起皮与斑驳口红边缘，保留原本唇色基调。",
        details: [
          levelPhrase(v.smooth, "唇纹柔化", ["保留较多自然唇纹仅去起皮", "柔化深唇纹使唇部平滑细腻", "大幅抚平唇纹呈现柔嫩唇质", "极致平滑娇嫩的无纹唇感"]),
          chipPrompt(this, "finish", v),
          levelPhrase(v.plump, "唇型饱满度", ["几乎不变仅整理唇峰对称", "轻微提升下唇立体饱满度", "明显丰润柔和的嘟嘟唇感", "饱满性感的立体丰唇轮廓"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-eyebrow-sculpt",
    category: "head",
    title: "精致眉形整理",
    titleEn: "Eyebrow Grooming",
    summary: "清理眉周杂毛、修顺毛流感与眉头渐变，使眉色与发色自然协调。",
    summaryEn: "Clean stray hairs and refine brow shape, gradient, and strand flow.",
    tags: ["眉毛", "眉形", "修眉", "毛流感"],
    controls: [
      chips("shape", "眉形走向", "Brow Shape", [
        ["keep", "顺原眉优化", "Refine Original", "严格沿着原有眉形清理杂毛、修齐对称度并优化眉头到眉尾的自然深浅渐变"],
        ["sharp", "英气利落眉", "Sharp Arch", "略微抬高眉峰与收细眉尾，增加清冷英气感"],
        ["soft", "柔和弯弧眉", "Soft Curve", "柔化眉峰棱角，呈现温婉舒展的自然弧度"]
      ], "keep"),
      slider("strands", "根根毛流感", "Hair Strands", 65),
      slider("clean", "杂毛清理", "Cleanup", 80)
    ],
    build(v) {
      return assemblePrompt({
        task: "精修人物眉毛，使左右眉形对称自然、眉色与发色及妆面协调统一。",
        details: [
          chipPrompt(this, "shape", v),
          levelPhrase(v.strands, "眉毛毛流感", ["柔和雾眉质感", "自然清晰的毛流走向", "眉头根根分明、眉尾利落的野生眉质感", "微距级精细立体毛流"]),
          levelPhrase(v.clean, "眉周清理", ["清理明显杂毛", "干净修整眉骨周边碎毛", "彻底洁净眉周肤质", "完美无杂毛的精致眉区"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-jawline",
    category: "head",
    title: "下颌线与双下巴优化",
    titleEn: "Jawline Sculpt",
    summary: "自然收紧双下巴与下颌浮肿，清晰下颌折角与颈部明暗分界。",
    summaryEn: "Tighten double chin and clarify jawline separation cleanly.",
    tags: ["下颌线", "双下巴", "瘦脸", "液化"],
    controls: [
      slider("chin", "双下巴收紧", "Double Chin Fix", 75),
      slider("sharp", "下颌线清晰度", "Jawline Clarity", 60),
      toggle("naturalNeck", "保持脸颈自然过渡", "Natural Neck Blend", true, "下颌下方保留柔和自然的阴影过渡，严禁修成生硬刀切线或导致背景扭曲")
    ],
    build(v) {
      return assemblePrompt({
        task: "精准优化人物下颌轮廓，消除双下巴与多余松弛阴影，打造干净利落的下颌线。",
        details: [
          levelPhrase(v.chin, "双下巴收紧", ["轻度弱化下颌赘肉阴影", "自然收紧下巴下方线条", "明显消除双下巴并收紧侧颜轮廓", "极致利落紧致的下颌线条"]),
          levelPhrase(v.sharp, "下颌线立体度", ["柔和自然的轮廓边界", "清晰流畅的下颌线与微弱高光", "精致分明的骨相下颌折角", "强立体雕塑感的清晰下颌线"]),
          togglePrompt(this, "naturalNeck", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-expression",
    category: "head",
    title: "表情微调控制",
    titleEn: "Expression Control",
    summary: "在锁死五官和本人特征前提下，自然微调微笑、清冷、俏皮等神情。",
    summaryEn: "Subtly adjust facial expression while preserving identity and pose.",
    tags: ["表情", "微笑", "高冷", "眨眼", "神态"],
    controls: [
      chips("mood", "目标表情", "Target Mood", [
        ["gentleSmile", "温柔浅笑", "Gentle Smile", "嘴角自然微微上扬，眼角带柔和笑意，神情亲切温暖"],
        ["cool", "清冷微蹙", "Cool Aloof", "双唇放松微抿，眼神清冷专注、眉宇略带疏离高级感"],
        ["playful", "俏皮 Wink", "Playful Wink", "自然轻眨单眼并配合灵动俏皮的嘴角微扬"],
        ["confident", "自信明朗", "Confident", "眼神笃定有光，嘴角挂着从容自信的弧度"],
        ["tender", "楚楚动人", "Tender", "眉心微柔和、眼神水润轻抬、唇部微张，呈现柔弱惹人怜惜的神态"]
      ], "gentleSmile"),
      slider("amount", "表情变化幅度", "Intensity", 55),
      toggle("lockHead", "锁定头姿与发丝位置", "Lock Head Pose", true, "严格锁定头部朝向、角度与周边发型结构，只改变面部表情肌肉与眼神")
    ],
    build(v) {
      return assemblePrompt({
        task: "在严格保持人物本人身份、妆容与构图不变的前提下，精准微调面部表情。",
        details: [
          chipPrompt(this, "mood", v),
          levelPhrase(v.amount, "表情变化幅度", ["极细微的神态调整", "自然克制且真实可信的表情变化", "清晰生动的表情肌肉联动（含眼轮匝肌与苹果肌）", "富有戏剧张力的鲜明表情呈现"]),
          togglePrompt(this, "lockHead", v)
        ],
        guardrails: [GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-teeth",
    category: "head",
    title: "牙齿自然洁白整理",
    titleEn: "Teeth Whitening & Polish",
    summary: "去除牙齿泛黄暗沉并轻微修齐齿缘，保留自然牙釉质光泽。",
    summaryEn: "Whiten and gently align teeth while keeping natural enamel shine.",
    tags: ["牙齿", "美白", "笑容", "口腔"],
    controls: [
      slider("whiten", "自然美白度", "Whitening", 55),
      slider("align", "齿形规整度", "Alignment", 45),
      toggle("naturalEnamel", "保留真实牙釉质不假白", "Keep Natural Enamel", true, "保留自然牙缝明暗与湿润牙釉质高光，严禁漂成死白块状")
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物露出的牙齿进行自然精修，改善泛黄、阴影斑驳与轻微不齐。",
        details: [
          levelPhrase(v.whiten, "洁白提亮", ["轻微提亮去暗黄", "呈现健康清爽的自然象牙白", "干净明亮的商业人像洁白牙色", "亮白通透的广告级皓齿"]),
          levelPhrase(v.align, "排列修齐", ["仅修平轻微缺口", "柔和规整门牙与齿缘排列", "明显整齐协调的微笑齿弧", "高度对称规整的完美齿列"]),
          togglePrompt(this, "naturalEnamel", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-teardrop",
    category: "head",
    title: "泪光与情绪氛围",
    titleEn: "Teardrop & Emotion",
    summary: "在眼眶与脸颊营造真实晶莹的含泪水光与细腻泪痕，不破坏原妆。",
    summaryEn: "Add realistic watery eyes and delicate tear trails without ruining makeup.",
    tags: ["泪痕", "哭泣", "眼泪", "氛围", "情绪", "战损"],
    controls: [
      slider("eyesWet", "眼眶含泪感", "Watery Eyes", 65),
      slider("trails", "脸颊泪痕", "Tear Trails", 45),
      chips("vibe", "情绪质感", "Mood Tone", [
        ["delicate", "清透楚楚", "Delicate", "泪珠晶莹剔透，眼尾与鼻尖微微泛红，整体凄美清透不花妆"],
        ["dramatic", "破碎悲情", "Dramatic", "增强眼眶红润与滑落泪痕的折射高光，富有电影级破碎感"]
      ], "delicate")
    ],
    build(v) {
      return assemblePrompt({
        task: "为人物眼部与面颊添加真实自然的泪光与晶莹泪痕，强化情绪故事感。",
        details: [
          levelPhrase(v.eyesWet, "眼眶水光", ["下睑微湿反光", "眼眶盈满清澈泪光与晶莹高光", "欲落未落的饱满泪珠与泛红眼尾", "泪光涟涟的强烈情绪特写"]),
          levelPhrase(v.trails, "滑落泪痕", ["仅眼角微湿无长泪痕", "一两道细腻透明的微光泪痕滑过颧骨", "清晰立体的多道折射泪痕与晶莹泪滴", "纵横湿润的强戏剧感泪迹"]),
          chipPrompt(this, "vibe", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 2. 头发毛发 (hair) ====================
  {
    id: "hair-salon-polish",
    category: "hair",
    title: "沙龙级发丝精修",
    titleEn: "Salon Hair Polish",
    summary: "消除毛躁打结与杂乱碎发，重塑丝滑顺畅的发丝层次与柔和光泽。",
    summaryEn: "Eliminate frizz and flyaways for silky, salon-grade hair strands.",
    tags: ["头发", "毛发", "去毛躁", "顺滑", "假发", "碎发"],
    controls: [
      slider("detail", "发丝细腻度", "Strand Detail", 75),
      slider("sheen", "丝滑光泽感", "Silky Sheen", 60),
      slider("flyaway", "杂发清理度", "Flyaway Clean", 70),
      toggle("lockStyle", "严格锁定原发型与发色", "Lock Hairstyle & Color", true, "完整保留原有发型轮廓、发束分缝与原始发色，绝不擅自变长或换色")
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物头发进行沙龙级商业精修，去除毛躁干枯、打结缠绕与廉价塑料反光，打造顺滑轻盈的高级发丝。",
        details: [
          levelPhrase(v.detail, "发丝纹理精度", ["顺滑梳理主要发束", "每缕发丝流畅清晰、层次分明", "高精细写实发丝一根根清晰可辨", "影视级超写实精修毛发细节"]),
          levelPhrase(v.sheen, "各向异性光泽", ["保持自然哑光微泽", "沿发丝流向呈现柔和健康的丝滑高光", "明亮通透的水润沙龙光泽", "丝绸般璀璨顺滑的高光层次"]),
          levelPhrase(v.flyaway, "毛躁碎发清理", ["只清理明显突兀杂发", "顺滑收纳边缘毛躁并保留少量自然透气细发", "大幅清理杂乱飞发使轮廓利落干净", "彻底平滑洁净的精修发丝边界"]),
          togglePrompt(this, "lockStyle", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "hair-luminous-sheen",
    category: "hair",
    title: "亮泽高光发丝",
    titleEn: "Luminous Hair Sheen",
    summary: "强化天使环柔光与发梢透光感，让发丝通透闪耀不显油腻。",
    summaryEn: "Add luminous angel-ring highlights and airy translucency to hair.",
    tags: ["亮晶晶", "天使环", "高光", "透光", "发丝"],
    controls: [
      slider("ring", "天使环高光", "Halo Highlight", 70),
      slider("airy", "发梢透光空气感", "Airy Glow", 60),
      chips("mood", "光泽质感", "Sheen Type", [
        ["silky", "水润丝绸光", "Silky", "高光呈柔和连续的丝绸质感，顺着发丝弯曲自然流动"],
        ["sparkle", "晶莹星闪光", "Sparkle", "在受光面融入细腻通透的微光层次，呈现精致梦幻的闪耀发感"],
        ["rim", "逆光金边光", "Backlit Rim", "强化发丝外缘的逆光穿透感与空气感柔光晕"]
      ], "silky")
    ],
    build(v) {
      return assemblePrompt({
        task: "提升人物头发的受光质感与通透度，打造轻盈闪耀、绝不油腻的亮泽发丝。",
        details: [
          levelPhrase(v.ring, "高光亮度", ["柔和微亮发泽", "清晰自然的弯曲天使环光泽", "明亮通透的精致高光带", "极富通透闪耀感的广告级秀发高光"]),
          levelPhrase(v.airy, "空气透光感", ["保留厚实发感微透边缘", "发梢与外缘呈现自然柔和的空气透光", "轻盈飘逸的半透光发丝层次", "梦幻通透的强逆光发丝发光感"]),
          chipPrompt(this, "mood", v)
        ],
        guardrails: ["严格保留原有发型、发色与人物面部不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "hair-wind-dynamic",
    category: "hair",
    title: "风吹动态飘逸发丝",
    titleEn: "Wind-Blown Dynamic Hair",
    summary: "赋予静态头发自然的空气流动感与发梢飘逸弧度，不遮挡五官。",
    summaryEn: "Add natural wind-blown hair motion and flowing strands without covering the face.",
    tags: ["吹风", "动态", "飘动", "长发", "氛围"],
    controls: [
      chips("dir", "风向选择", "Wind Direction", [
        ["leftToRight", "左风向右吹", "Left → Right", "微风从画面左侧吹向右侧，发丝与发梢自然向右飘扬舒展"],
        ["rightToLeft", "右风向左吹", "Right → Left", "微风从画面右侧吹向左侧，发丝与发梢自然向左飘扬舒展"],
        ["front", "迎面轻拂", "Front Breeze", "微风迎面轻拂，两侧发丝向后上方自然扬起，露出清晰五官"],
        ["swirl", "环绕轻扬", "Airy Swirl", "空气轻柔托起外层发丝，发梢呈富有韵律的S形漂浮弧线"]
      ], "leftToRight"),
      slider("strength", "风力飘动幅度", "Wind Strength", 60),
      toggle("syncCloth", "轻微联动丝带衣角", "Sync Ribbons/Hem", true, "如有轻薄丝带、流苏或衣角，同步产生一致风向的轻微飘动")
    ],
    build(v) {
      return assemblePrompt({
        task: "为静态头发注入生动自然的风吹动态与轻盈飘逸感，使画面更具电影呼吸感。",
        details: [
          chipPrompt(this, "dir", v),
          levelPhrase(v.strength, "发丝飘动幅度", ["仅发梢与外层碎发微微轻颤", "自然舒展的微风扬起与空气感层次", "明显飘逸的动感大波浪发束飞扬", "极具电影张力的强风疾拂飘散效果"]),
          togglePrompt(this, "syncCloth", v),
          "发丝飞扬走势需主动避开眼睛与五官核心区域，保持面部清晰干净"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "hair-bangs-clearance",
    category: "hair",
    title: "刘海整理与避眼优化",
    titleEn: "Bangs & Eye Clearance",
    summary: "移开遮挡眼睛和眉毛的凌乱碎发，整理轻盈透气的刘海弧度。",
    summaryEn: "Clear stray bangs blocking eyes/brows and refine airy bangs volume.",
    tags: ["刘海", "挡眼", "碎发", "眉毛", "修整"],
    controls: [
      slider("clear", "移开遮眼碎发", "Eye Clearance", 80),
      slider("fluff", "刘海空气蓬松度", "Airy Volume", 55),
      toggle("keepBangs", "保留原刘海款式", "Keep Bangs Style", true, "仅梳理错位碎发与塌扁刘海，严格保留角色原有刘海长度与风格")
    ],
    build(v) {
      return assemblePrompt({
        task: "整理人物额前刘海，清除遮挡瞳孔、睫毛与眉形的杂乱发丝，并自然补全被遮挡的五官细节。",
        details: [
          levelPhrase(v.clear, "遮眼清理", ["仅移开压住瞳孔的细发", "将遮眼与跨眉的碎发自然拨顺至两侧", "清晰完整地露出双眸与完整眉形", "彻底净空眼眉视野并呈现利落分组刘海"]),
          levelPhrase(v.fluff, "刘海蓬松度", ["保持服帖轻修毛躁", "赋予自然轻盈的微拱空气感", "明显蓬松立体的精致二次元分组刘海", "轻盈饱满的沙龙造型感刘海"]),
          togglePrompt(this, "keepBangs", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "hair-cg-upgrade",
    category: "hair",
    title: "CG / 原画感发丝升级",
    titleEn: "CG & Painterly Hair",
    summary: "把普通实拍发丝升维成电影 CG 或精致二次元原画级发束质感。",
    summaryEn: "Upgrade real hair into high-end 3D CG or illustrated concept-art strands.",
    tags: ["CG", "原画", "手绘", "ACGN", "毛发", "插画"],
    controls: [
      chips("style", "渲染风格", "Render Style", [
        ["cg3d", "影视3D写实CG", "3D Film CG", "参考高端影视毛发渲染，发束体积扎实、发丝精细通透且带真实次表面散射"],
        ["acgn", "精致二次元厚涂", "ACGN Painterly", "呈现高级二次元插画级分组发束、清晰明暗交界线与精致发梢挑染透光"],
        ["handpaint", "细腻手绘原画", "Hand-Painted", "带有高级概念原画的灵动笔触与柔和渐变层次，保留写实比例不显生硬"]
      ], "cg3d"),
      slider("stylize", "风格化强度", "Stylization", 65),
      slider("fineness", "发丝精细度", "Strand Fineness", 75)
    ],
    build(v) {
      return assemblePrompt({
        task: "将人物头发材质升维为高级艺术渲染质感，与人物面部及环境光自然衔接。",
        details: [
          chipPrompt(this, "style", v),
          levelPhrase(v.stylize, "渲染强化幅度", ["在实拍基础上轻度美化", "平衡写实与艺术渲染的高级质感", "鲜明精致的CG/原画发丝表现", "极致通透华丽的视觉大片发丝效果"]),
          levelPhrase(v.fineness, "细丝刻画", ["梳理主发块层次", "发束与细丝过渡流畅自然", "高密度精细发丝刻画", "微距级纤毫毕现的精致发丝"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "hair-wig-realism",
    category: "hair",
    title: "假发去廉价感优化",
    titleEn: "Wig Realism Upgrade",
    summary: "消除 Cosplay 假发塑料反光、生硬发际线与粗糙发网，呈现真发质感。",
    summaryEn: "Remove synthetic wig shine and stiff hairlines for natural hair realism.",
    tags: ["假发", "cos", "发际线", "去塑料", "真发"],
    controls: [
      slider("deShine", "去塑料反光", "Remove Synthetic Shine", 80),
      slider("hairline", "发际线自然化", "Natural Hairline", 75),
      slider("soften", "发丝柔软真发感", "Real Hair Softness", 70)
    ],
    build(v) {
      return assemblePrompt({
        task: "针对 Cosplay 假发做真发质感升级，消除化纤塑料反光、僵硬发块感与生硬发网边缘。",
        details: [
          levelPhrase(v.deShine, "去廉价反光", ["柔化过强高光", "将化纤硬反光转化为柔和真实的毛鳞片光泽", "显著消除化纤塑料感呈现哑光丝滑质感", "彻底升级为顶级真实秀发光学反射"]),
          levelPhrase(v.hairline, "发际线过渡", ["轻微柔化发根边缘", "补充自然细软胎毛并隐藏发网痕迹", "打造自然透气、贴合头皮光影的真实发际线", "完全真实无缝的原生发际线与发缝细节"]),
          levelPhrase(v.soften, "柔软轻盈度", ["降低发丝硬直感", "增强发束柔顺垂坠与轻盈透气度", "呈现自然蓬松有弹性的真发质感", "极致柔润轻盈的真人沙龙秀发"])
        ],
        guardrails: ["严格保持角色原有发色、呆毛及造型特征不变。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "hair-volume-boost",
    category: "hair",
    title: "颅顶蓬松与发量增厚",
    titleEn: "Hair Volume & Crown",
    summary: "自然垫高扁塌颅顶、增加耳侧与发尾饱满发量，修饰头肩比。",
    summaryEn: "Lift flat crown volume and enrich hair fullness to flatter face proportions.",
    tags: ["颅顶", "蓬松", "发量", "增发", "扁塌"],
    controls: [
      slider("crown", "颅顶垫高", "Crown Lift", 55),
      slider("volume", "发量饱满度", "Fullness", 60),
      toggle("keepBangs", "保持原刘海与发长", "Keep Length & Bangs", true, "仅改善扁塌与稀疏感，保持原有发型长度与刘海形态")
    ],
    build(v) {
      return assemblePrompt({
        task: "改善人物头发扁塌贴头皮的问题，自然提升高颅顶与整体发量蓬松感。",
        details: [
          levelPhrase(v.crown, "颅顶蓬松度", ["轻微撑起发根", "自然垫高颅顶营造头包脸比例", "明显蓬松立体、修饰脸型的理想高颅顶", "饱满优雅的沙龙吹风级高颅顶"]),
          levelPhrase(v.volume, "整体发量", ["微幅填补发缝空隙", "让耳侧与中后段发束更显丰盈柔顺", "明显丰厚饱满的浓密秀发质感", "极富层次与丰盈感的蓬松大发量"]),
          togglePrompt(this, "keepBangs", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 3. 颈部肩颈 (neck) ====================
  {
    id: "neck-swan-line",
    category: "neck",
    title: "天鹅颈与肩颈线条",
    titleEn: "Swan Neck & Shoulders",
    summary: "淡化颈纹、收顺斜方肌并柔和凸显锁骨，塑造舒展优雅的肩颈姿态。",
    summaryEn: "Soften neck lines, refine trapezius contour, and subtly sculpt collarbones.",
    tags: ["颈部", "天鹅颈", "斜方肌", "颈纹", "直角肩"],
    controls: [
      slider("lines", "颈纹淡化", "Neck Lines Fix", 70),
      slider("trapezius", "斜方肌收顺", "Shoulder Line", 55),
      slider("clavicle", "锁骨立体度", "Collarbone Depth", 50),
      toggle("lockHead", "严守头身比例不变", "Lock Proportions", true, "不拉长扭曲头部与脖子比例，仅在合理人体解剖范围内优化线条与光影")
    ],
    build(v) {
      return assemblePrompt({
        task: "精修人物肩颈区域，改善颈纹、溜肩或斜方肌厚重感，打造优雅利落的肩颈线条。",
        details: [
          levelPhrase(v.lines, "颈纹与肤质修护", ["仅弱化明显横纹", "自然平滑颈纹与暗沉褶皱", "明显光滑细腻、肤色均匀的柔嫩颈肌", "无瑕顺滑的棚拍精修颈部肌肤"]),
          levelPhrase(v.trapezius, "肩颈线条收紧", ["微调肩线顺滑度", "自然收顺隆起的斜方肌呈现舒展肩线", "清晰利落的优雅平直肩颈轮廓", "极致纤细修长的天鹅颈直角肩线条"]),
          levelPhrase(v.clavicle, "锁骨光影", ["保留原有锁骨微亮高光", "自然勾勒柔和清晰的锁骨凹凸光影", "精致立体、骨感优雅的锁骨线条", "强烈清瘦骨感的清晰锁骨轮廓"]),
          togglePrompt(this, "lockHead", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "neck-clavicle-sculpt",
    category: "neck",
    title: "锁骨与肩头高光塑形",
    titleEn: "Collarbone Sculpt & Glow",
    summary: "强化锁骨窝与肩头的自然立体高光，提升露肩与礼服人像精致度。",
    summaryEn: "Sculpt collarbones and shoulder highlights for off-shoulder portraits.",
    tags: ["锁骨", "肩头", "高光", "礼服", "露肩"],
    controls: [
      slider("depth", "锁骨清晰度", "Clavicle Clarity", 65),
      slider("glow", "肌肤珠光微泽", "Shoulder Glow", 50),
      chips("light", "光影风格", "Light Style", [
        ["soft", "自然柔光", "Soft Natural", "采用柔和克制的自然光影过渡，不显生硬画痕"],
        ["studio", "精致棚拍光", "Studio Polish", "在锁骨脊与肩头呈现高级商业棚拍的立体缎面高光"]
      ], "soft")
    ],
    build(v) {
      return assemblePrompt({
        task: "精准刻画人物锁骨与肩部光影，使露肩区域更显清瘦精致与高级通透。",
        details: [
          levelPhrase(v.depth, "锁骨立体度", ["轻度加深锁骨窝阴影", "自然凸显纤细锁骨线条与窝槽层次", "明显精致的清晰骨感锁骨", "极具立体骨相感的深邃锁骨轮廓"]),
          levelPhrase(v.glow, "肌肤光泽", ["保持自然哑光", "在锁骨脊与肩峰添加细腻通透的润泽高光", "呈现高级丝绸般的细腻珠光光泽", "闪耀精致的秀场高光质感"]),
          chipPrompt(this, "light", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "neck-tone-unify",
    category: "neck",
    title: "脸颈肤色无缝统一",
    titleEn: "Face-Neck Tone Match",
    summary: "消除妆后脸白脖子暗或环境反光造成的色差，让脸颈胸肤色浑然一体。",
    summaryEn: "Match neck and chest skin tone seamlessly to the face.",
    tags: ["色差", "脖子", "肤色", "统一", "粉底"],
    controls: [
      slider("match", "色差统一强度", "Tone Match", 80),
      slider("smooth", "肤质协调度", "Texture Match", 55)
    ],
    build(v) {
      return assemblePrompt({
        task: "校正人物颈部、锁骨及胸口肌肤与面部的明暗和色相差异，消除粉底色差断层。",
        details: [
          levelPhrase(v.match, "肤色衔接", ["轻度提亮偏暗区域", "自然拉齐颈部与面部的明度与色温", "精准消除脸颈分界色差使整体浑然一体", "完全统一通透无断层的面部至肩颈肤色"]),
          levelPhrase(v.smooth, "肤质过渡", ["保留原皮肤纹理", "柔化颈部粗糙感与面部精修质感呼应", "呈现与面部一致的细腻均匀肤质", "整体高度一致的商业棚拍细腻肌理"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 4. 躯干腰腹 (torso) ====================
  {
    id: "torso-silhouette",
    category: "torso",
    title: "体态与身材比例优化",
    titleEn: "Body Silhouette Refine",
    summary: "综合收紧腰线、优化含胸驼背与肩臀曲线，同步守护背景不畸变。",
    summaryEn: "Refine waist, posture, and body balance while keeping backgrounds distortion-free.",
    tags: ["身材", "腰线", "体态", "S曲线", "液化"],
    controls: [
      slider("waist", "腰线收紧", "Waist Taper", 55),
      slider("posture", "体态挺拔感", "Posture Lift", 45),
      toggle("protectBg", "严格守护背景与印花", "Lock BG & Prints", true, "液化收紧引起的背景边缘必须自动无痕修复，严禁线条弯曲或服装印花变形")
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物躯干进行自然优雅的身材比例微调，凸显健康挺拔的曲线美感。",
        details: [
          levelPhrase(v.waist, "腰臀曲线", ["轻度收顺腰侧冗余褶皱", "自然收细腰线勾勒流畅腰臀比例", "明显纤细曼妙的沙漏曲线", "极具视觉张力的精致高腰曲线"]),
          levelPhrase(v.posture, "体态舒展度", ["微调肩背舒展感", "轻度改善含胸使上半身更显挺拔优雅", "明显端正舒展的模特级体态气质", "挺拔利落、气场十足的完美体态"]),
          togglePrompt(this, "protectBg", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PATTERN, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "torso-soft-tissue",
    category: "torso",
    title: "体脂与肉感精细调节",
    titleEn: "Soft Tissue & Curvature",
    summary: "锁定骨架、姿态与服装款式，仅通过软组织丰满度与贴身服装张力调节肉感。",
    summaryEn: "Adjust soft-tissue fullness and natural fabric tension while locking skeleton and outfit.",
    tags: ["BMI", "肉感", "丰满", "紧身", "勒肉", "身材"],
    controls: [
      chips("target", "目标体态倾向", "Body Type", [
        ["slim", "纤细骨感", "Slender", "适度减薄躯干与四肢软组织厚度，线条轻盈纤细、贴身衣物略显松弛垂坠"],
        ["balanced", "匀称紧致", "Balanced", "保持健康匀称、线条流畅有弹性的标准体态"],
        ["curvy", "丰润漂亮肉感", "Curvy Soft", "提升肩臂、腰腹与臀腿的柔软饱满肉感，紧致有弹性而非臃肿松垮"],
        ["voluptuous", "饱满张力曲线", "Voluptuous", "显著增强女性化丰盈曲线与柔软体脂包裹感，保留清晰收腰避免肥胖感"]
      ], "curvy"),
      slider("tension", "服装贴合与勒感", "Fabric Tension", 65, { desc: "数值越高，贴身布料张力纹与边缘柔和压肉感越明显" }),
      toggle("lockSkeleton", "锁骨架款式与花纹", "Lock Frame & Prints", true, "严格锁定骨架比例、动作姿态、服装款式与印花配饰，所有变化仅体现在软组织厚度与布料张力光影")
    ],
    build(v) {
      return assemblePrompt({
        task: "在锁死模特五官、姿态、骨架比例与服装款式的前提下，精细调节身体软组织肉感与贴身服装的物理联动贴合度。",
        details: [
          chipPrompt(this, "target", v),
          levelPhrase(v.tension, "贴身布料张力联动", ["布料平滑贴合无明显挤压", "在袖口、腰边与贴身边缘呈现自然柔和的受力张力纹", "清晰呈现被撑紧的放射状张力褶皱与柔和弹性的边缘勒肉感", "极具真实物理质感的贴身绷紧高光、扣合张力与顺滑软组织过渡"]),
          togglePrompt(this, "lockSkeleton", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PATTERN, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "torso-slim-waist",
    category: "torso",
    title: "纤细腰腹塑形",
    titleEn: "Slim Waist Sculpt",
    summary: "精准收细腰围、抚平小腹微凸并整理腰部堆叠褶皱。",
    summaryEn: "Taper waist contour, flatten lower abdomen, and tidy waist folds.",
    tags: ["瘦腰", "纤细", "小腹", "收腹", "腰围"],
    controls: [
      slider("narrow", "腰围收窄度", "Waist Slim", 60),
      slider("flat", "腹部平坦度", "Flat Abdomen", 65),
      toggle("keepFolds", "保留自然衣物褶皱", "Keep Natural Folds", true, "收紧腰腹后保留符合服装裁剪的自然垂坠折痕，绝不糊成平面")
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物腰腹部位进行精细收形，打造紧致纤细的腰线与平坦腹部。",
        details: [
          levelPhrase(v.narrow, "腰线收窄", ["轻微修饰腰侧线条", "自然收细腰围约8%-10%", "明显纤细紧致的盈盈一握腰线", "极致纤瘦的二次元/超模级细腰"]),
          levelPhrase(v.flat, "腹部收紧", ["轻度抚平腹部光影凸起", "塑造平坦紧致的自然腹部轮廓", "明显收平小腹并凸显腰窝线条", "极致紧致平坦的精修腹线"]),
          togglePrompt(this, "keepFolds", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PATTERN, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "torso-bust-sculpt",
    category: "torso",
    title: "胸型与衣物贴合优化",
    titleEn: "Bust & Fit Sculpt",
    summary: "自然优化胸型饱满度与立体支撑感，并联动服装产生真实褶皱光影。",
    summaryEn: "Refine natural bust volume and realistic garment tension lighting.",
    tags: ["胸部", "丰满", "立体", "贴合", "曲线"],
    controls: [
      slider("volume", "饱满立体度", "Volume & Shape", 55),
      slider("tension", "布料受力贴合", "Garment Tension", 60),
      toggle("gravity", "符合真实重力与原款式", "Natural Gravity", true, "形态自然柔和且符合重力与解剖结构，不悬浮不生硬，严格保持原领口与服装款式")
    ],
    build(v) {
      return assemblePrompt({
        task: "自然优化人物胸部立体曲线与贴身服装的包裹光影，保持真实和谐的人体美感。",
        details: [
          levelPhrase(v.volume, "丰满立体感", ["轻度提升支撑与饱满度", "自然圆润的饱满胸型与柔和立体明暗", "明显丰盈饱满且贴合身形的立体曲线", "极具饱满视觉张力的精致丰盈曲线"]),
          levelPhrase(v.tension, "服装张力联动", ["轻微顺应曲线微调高光", "领口与胸高点呈现自然的布料拉伸张力纹", "清晰的贴合包裹感与局部重算光影", "高真实感的紧密贴身张力与精致高光过渡"]),
          togglePrompt(this, "gravity", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PATTERN, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "torso-abs-tone",
    category: "torso",
    title: "紧致马甲线与腹肌",
    titleEn: "Toned Abs & Core",
    summary: "为露腰造型勾勒自然紧致的马甲线、川字腹或运动腹肌光影。",
    summaryEn: "Sculpt subtle ab lines or athletic core definition for midriff looks.",
    tags: ["腹肌", "马甲线", "川字腹", "露腰", "运动"],
    controls: [
      chips("style", "线条类型", "Definition Type", [
        ["vest", "柔美马甲线", "Soft Vest Line", "勾勒女性化柔美紧致的竖向马甲线与浅腹中线，柔和不显硬朗"],
        ["threeLine", "清晰川字腹", "Toned Core", "塑造健康紧致的清晰川字腹肌线条与肚脐周边立体光影"],
        ["athletic", "运动分块腹肌", "Athletic Abs", "刻画清晰利落的运动型腹肌分块与紧实斜肌过渡，富有力量感"]
      ], "vest"),
      slider("clarity", "线条清晰度", "Clarity", 55)
    ],
    build(v) {
      return assemblePrompt({
        task: "在人物裸露的腹部肌肤上塑造健康紧致的肌肉线条光影，严格顺应原图主光源方向。",
        details: [
          chipPrompt(this, "style", v),
          levelPhrase(v.clarity, "线条显影度", ["若隐若现的极浅紧致感", "自然健康的柔和肌肉光影起伏", "清晰分明且立体流畅的腹肌线条", "雕塑般鲜明利落的运动大片腹肌"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "torso-dewy-skin",
    category: "torso",
    title: "肌肤水光与微汗氛围",
    titleEn: "Dewy & Moist Skin",
    summary: "为肌肤增添丝缎润泽感、运动微汗或淋雨湿身水珠，凸显立体光泽。",
    summaryEn: "Add silky sheen, subtle sweat glow, or raindrop skin highlights.",
    tags: ["抹油", "水光", "湿身", "汗水", "水珠", "反光"],
    controls: [
      chips("mode", "润泽类型", "Gloss Type", [
        ["satin", "丝缎润肤油光", "Satin Oil Sheen", "在肩颈、锁骨与肢体受光面营造丝滑细腻的高级润肤缎面高光"],
        ["sweat", "运动清透微汗", "Light Sweat", "呈现自然的薄汗反光与少量细小晶莹汗珠，富有活力和真实皮肤呼吸感"],
        ["rain", "雨后湿润水珠", "Raindrops", "在肌肤表面附着大小错落、具真实折射高光的晶莹水珠与滑落水痕"]
      ], "satin"),
      slider("intensity", "光泽/水珠浓度", "Intensity", 60),
      toggle("syncWetCloth", "微湿联动贴身布料", "Sync Damp Fabric", false, "在领口与肩部贴身布料边缘同步添加轻微浸湿变深与更贴肤的质感")
    ],
    build(v) {
      return assemblePrompt({
        task: "提升人物裸露肌肤的光学润泽感与立体高光，营造更具视觉质感的皮肤氛围。",
        details: [
          chipPrompt(this, "mode", v),
          levelPhrase(v.intensity, "润泽水光强度", ["极克制的微润高光", "自然细腻的皮肤通透光泽", "鲜明立体的湿润反光与水珠细节", "极具视觉冲击力的水光湿身质感"]),
          togglePrompt(this, "syncWetCloth", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 5. 手臂肩腋 (arms) ====================
  {
    id: "arms-slim",
    category: "arms",
    title: "纤细优雅手臂",
    titleEn: "Slim Graceful Arms",
    summary: "自然收紧拜拜肉与大臂线条、柔化手肘暗沉，不扭曲关节比例。",
    summaryEn: "Taper upper arms and smooth elbows while keeping natural joint anatomy.",
    tags: ["手臂", "瘦手臂", "拜拜肉", "大臂", "手肘"],
    controls: [
      slider("slim", "大臂收紧度", "Arm Taper", 55),
      slider("skin", "臂部肤质与手肘提亮", "Skin & Elbow Fix", 65),
      toggle("protectBg", "保护周边背景与服装", "Lock BG & Outfit", true, "手臂收窄后自动无痕补全背景与身侧服装边缘，严禁出现液化弯曲")
    ],
    build(v) {
      return assemblePrompt({
        task: "精修人物双臂线条与肌肤质感，收紧大臂松弛轮廓并柔化手肘暗沉与阴影。",
        details: [
          levelPhrase(v.slim, "手臂纤细度", ["轻微顺滑大臂外缘", "自然收紧拜拜肉打造匀称纤细手臂", "明显纤细修长的精致优雅臂线", "极致清瘦利落的模特级手臂线条"]),
          levelPhrase(v.skin, "肌肤均匀度", ["轻度柔化肤色不均", "均匀臂部肤色并自然提亮暗沉手肘", "细腻柔滑、光泽统一的棚拍臂肌", "无瑕通透的精修肌肤质感"]),
          togglePrompt(this, "protectBg", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "arms-underarm-clean",
    category: "arms",
    title: "副乳与腋下精修",
    titleEn: "Underarm & Side-Bust Clean",
    summary: "抚平抹胸、吊带造型中的副乳挤肉与腋下褶皱暗沉，使衣边服帖自然。",
    summaryEn: "Smooth underarm folds and side-bust pinching cleanly along strap/bodice edges.",
    tags: ["副乳", "腋下", "抹胸", "吊带", "挤肉"],
    controls: [
      slider("smooth", "线条平顺度", "Contour Smooth", 75),
      slider("brighten", "腋下阴影柔化", "Shadow Soften", 70),
      toggle("keepEdge", "保持自然衣边贴合", "Natural Hem Fit", true, "保留服装边缘真实的轻微压触阴影，避免修成发虚或过度平面化")
    ],
    build(v) {
      return assemblePrompt({
        task: "精准清理吊带、抹胸或无袖服装在腋下与侧胸处产生的挤肉、副乳与暗沉褶皱。",
        details: [
          levelPhrase(v.smooth, "侧胸与腋下平顺度", ["轻度抚平突兀褶皱", "自然收顺副乳与腋下多余折痕", "明显洁净流畅的腋下与侧胸线条", "完美平滑利落的商业广告级肩腋轮廓"]),
          levelPhrase(v.brighten, "肤色提亮均色", ["轻度提亮过深暗部", "自然淡化腋下暗沉色差使肤色均匀", "清透干净的柔光肤色过渡", "完全匀净通透无阴影杂色"]),
          togglePrompt(this, "keepEdge", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PATTERN, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "arms-sleeves-fit",
    category: "arms",
    title: "袖套与臂饰贴合整理",
    titleEn: "Sleeves & Armwear Fit",
    summary: "消除袖套滑落堆积与粗糙纹理，理顺纹身贴或透肤臂套与肌肤衔接。",
    summaryEn: "Smooth bunching sleeves, armwear fit, and sheer fabric transitions.",
    tags: ["袖套", "假纹身", "臂饰", "手套", "贴合"],
    controls: [
      slider("fit", "贴合平整度", "Fit Smoothness", 70),
      slider("texture", "材质精细度", "Material Polish", 65),
      toggle("blendTattoo", "融合透肤袖套边缘", "Seamless Sheer Edge", true, "若存在透肤纹身袖套或网纱臂套，消除生硬拼接边与色差，使纹样如自然贴合肌肤")
    ],
    build(v) {
      return assemblePrompt({
        task: "精修人物手臂上的袖套、护臂、透肤臂套及臂饰，理顺堆叠杂乱褶皱并升级材质细腻度。",
        details: [
          levelPhrase(v.fit, "服帖平整度", ["理顺明显扭曲褶皱", "使袖套与臂饰紧密顺滑贴合手臂曲线", "高度服帖利落、过渡优雅的穿戴质感", "完美定制级贴身廓形"]),
          levelPhrase(v.texture, "材质细节", ["清理起球杂尘", "提升织物纹理与缝线清晰度", "呈现高级细腻的织物/皮质光泽层次", "微距级精致高级材质表现"]),
          togglePrompt(this, "blendTattoo", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PATTERN, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 6. 手部美甲 (hands) ====================
  {
    id: "hands-slender-fingers",
    category: "hands",
    title: "纤长优雅手指",
    titleEn: "Slender Fingers",
    summary: "轻柔修长指型、柔化骨节粗大感，严格锁定手势与持物结构不变。",
    summaryEn: "Gently lengthen and refine fingers while strictly preserving hand gesture.",
    tags: ["手指", "纤细", "修手", "手部", "关节"],
    controls: [
      slider("slender", "手指纤细度", "Finger Slimness", 55),
      slider("joint", "指节柔化", "Joint Soften", 60),
      toggle("lockPose", "严格锁定手势与手指数量", "Lock Gesture & Count", true, "严格保持五指数量、摆放姿态、触碰位置及持物道具完全不变，绝不改动作")
    ],
    build(v) {
      return assemblePrompt({
        task: "精细美化人物手部与手指形态，使手指更显纤细匀称、优雅柔美。",
        details: [
          levelPhrase(v.slender, "手指修长感", ["微调指侧轮廓线条", "自然收细手指并略微增强修长美感", "清晰纤细优雅的钢琴手比例", "精致修长、轮廓优美的特写级美手"]),
          levelPhrase(v.joint, "指节与手背柔化", ["轻度弱化粗糙皱纹", "柔化突出骨节与手背青筋阴影", "平滑柔和、细腻柔润的指节线条", "如玉般温润细腻的精修手型"]),
          togglePrompt(this, "lockPose", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "hands-skin-polish",
    category: "hands",
    title: "手部肌肤柔润精修",
    titleEn: "Hand Skin Polish",
    summary: "均匀手部肤色、淡化指节暗沉干纹与青筋，保持自然真实触感。",
    summaryEn: "Even out hand skin tone and soften knuckle darkness and dry creases.",
    tags: ["手部", "皮肤", "护手", "青筋", "关节美白"],
    controls: [
      slider("smooth", "手部柔肤度", "Skin Smooth", 65),
      slider("brighten", "指节提亮均色", "Knuckle Brighten", 65)
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物手背、手指及手腕肌肤进行细腻精修，改善泛红、暗沉与干纹。",
        details: [
          levelPhrase(v.smooth, "肌肤柔滑度", ["清理明显干裂与杂色", "柔化指节细纹与明显血管青筋", "细腻水润、纹理均匀的柔嫩手肌", "丝滑清透的珠宝特写级手部肤质"]),
          levelPhrase(v.brighten, "肤色提亮", ["轻微提亮指节暗部", "自然统一指节、手背与面部肤色", "白皙通透、指尖微粉的健康光泽", "极致匀净通透的柔光手部肤色"])
        ],
        guardrails: ["严格保持手势姿态、戒指饰品与手指数量不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "hands-manicure",
    category: "hands",
    title: "精致美甲定制",
    titleEn: "Manicure & Nail Art",
    summary: "精准为指甲换上自然裸粉、猫眼、冷艳纯黑或法式美甲，严守手指结构。",
    summaryEn: "Add refined nail art styles while keeping exact finger pose and proportions.",
    tags: ["美甲", "指甲", "猫眼", "法式", "手部"],
    controls: [
      chips("style", "美甲款式", "Nail Style", [
        ["nude", "清透裸粉", "Sheer Nude", "打造清透润泽的果冻裸粉渐变美甲，甲缘干净精致"],
        ["catEye", "晶莹猫眼", "Cat-Eye", "打造带有细腻偏光磁粉流光的晶莹猫眼美甲，光泽高级灵动"],
        ["black", "冷艳纯黑", "Glossy Black", "打造高级镜面纯黑美甲，线条利落凸显冷艳气场"],
        ["french", "法式简约", "Classic French", "打造干净优雅的通透法式白边美甲，经典耐看"],
        ["match", "角色同色系", "Match Outfit", "自动提取人物服装主色调设计协调的高级定制美甲"]
      ], "nude"),
      slider("gloss", "甲面水润光泽", "Nail Gloss", 75),
      textField("custom", "补充款式细节（可选）", "Custom Nail Note (Optional)", {
        placeholder: "例如：细闪银边、杏仁甲型、点缀小珍珠",
        placeholderEn: "e.g. silver shimmer edge, almond shape, tiny pearls",
        suggestions: ["杏仁中长甲", "短圆自然甲", "细闪钻饰", "酒红渐层"]
      })
    ],
    build(v) {
      const custom = cleanTextVal(v, "custom");
      return assemblePrompt({
        task: "精准美化人物指甲并呈现精致美甲效果，完全贴合原手指角度与透视。",
        details: [
          chipPrompt(this, "style", v),
          levelPhrase(v.gloss, "甲面光泽", ["柔和低光质感", "清澈自然的建构封层高光", "晶莹饱满的镜面水光封层", "璀璨耀眼的微距沙龙级甲面反光"]),
          custom ? `美甲附加细节：${custom}` : ""
        ],
        guardrails: ["严格锁定手指位置、数量、手势与手部饰品不变，只在甲面区域精修。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "hands-gloves",
    category: "hands",
    title: "手套贴合与质感精修",
    titleEn: "Gloves Fit & Polish",
    summary: "消除手套指尖空鼓、杂乱折痕与廉价反光，提升皮质/丝绒/蕾丝质感。",
    summaryEn: "Tighten loose glove fingertips and upgrade leather, velvet, or lace textures.",
    tags: ["手套", "皮手套", "蕾丝", "贴合", "手部"],
    controls: [
      chips("mat", "材质优化方向", "Material", [
        ["keep", "原材质升级", "Upgrade Original", "严格保持手套原有款式与材质类别，大幅提升织纹精度与高级感"],
        ["leather", "细腻小羊皮", "Fine Leather", "升级为柔韧细腻的小羊皮质感，呈现温润高级的皮面微光与精致缝线"],
        ["velvet", "高级丝绒", "Velvet", "呈现柔和吸光的丝绒质感，边缘带细腻顺滑的绒面高光"],
        ["lace", "透肤蕾丝", "Sheer Lace", "呈现清晰精致的镂空蕾丝花纹与自然透肤层次"]
      ], "keep"),
      slider("fit", "紧致贴合度", "Snug Fit", 75)
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物佩戴的手套进行形态整理与材质精修，消除空鼓歪斜和廉价起皱。",
        details: [
          chipPrompt(this, "mat", v),
          levelPhrase(v.fit, "贴合紧致度", ["抚平明显鼓包", "顺滑贴合每根手指轮廓，指尖自然饱满", "高度服帖利落的定制级紧致手套轮廓", "极致贴手顺滑、宛如第二层肌肤的精致包裹感"])
        ],
        guardrails: ["严格保持手势动作、手指数量及手套颜色款式不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 7. 腿部丝袜 (legs) ====================
  {
    id: "legs-long-slender",
    category: "legs",
    title: "修长美腿优化",
    titleEn: "Long Slender Legs",
    summary: "顺直腿型、提亮膝盖暗沉并均匀腿部肤质，严格守护地面透视不变形。",
    summaryEn: "Straighten leg contours and brighten skin without distorting floor perspective.",
    tags: ["美腿", "瘦腿", "修长", "腿部", "直腿"],
    controls: [
      slider("slim", "腿型顺直纤细", "Slim & Straight", 60),
      slider("skin", "腿部肤质提亮", "Skin Polish", 65),
      toggle("lockGround", "严锁地面与背景透视", "Lock Perspective", true, "腿型优化后自动无痕修复地面线条、瓷砖与背景，严禁透视歪斜")
    ],
    build(v) {
      return assemblePrompt({
        task: "自然优化人物腿部轮廓与肤质，改善小腿外翻、肌肉块突兀及皮肤暗沉。",
        details: [
          levelPhrase(v.slim, "腿型塑形", ["轻微顺滑腿部外侧曲线", "自然收细大小腿线条使腿型匀称笔直", "明显修长纤细、流畅优雅的漫画感美腿", "极致匀称修长且不失真实解剖结构的模特美腿"]),
          levelPhrase(v.skin, "腿部肌肤精修", ["淡化轻微疤痕与暗沉", "均匀腿部肤色并提亮膝盖阴影", "呈现细腻通透、带自然立体高光的丝滑美腿", "无瑕白皙、棚拍级通透柔光腿部肌肤"]),
          togglePrompt(this, "lockGround", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "legs-cg-black-stockings",
    category: "legs",
    title: "CG黑丝质感精修",
    titleEn: "CG Black Stockings",
    summary: "精细控制丹尼尔厚度、透肉梯度与边缘天鹅绒光泽，告别死黑块感。",
    summaryEn: "Sculpt black hosiery denier translucency, stretch sheen, and realistic weave.",
    tags: ["黑丝", "丝袜", "CG黑丝", "透肉", "腿部", "天鹅绒"],
    controls: [
      chips("denier", "丝袜厚度", "Denier", [
        ["15d", "超薄 15D 透肤", "Sheer 15D", "呈现超薄透明的15D黑丝质感，受光面自然透出细腻温润肤色，边缘呈深黑轮廓线"],
        ["40d", "半透 40D 丝绒", "Semi-Sheer 40D", "呈现经典半透40D黑丝质感，中心高光区微透自然肤色、暗部深邃高级"],
        ["80d", "浓黑 80D 哑光", "Opaque 80D", "呈现浓郁细腻的80D天鹅绒黑丝，仅在膝盖与大腿弧面微弱透光，质感高级匀净"]
      ], "40d"),
      slider("sheen", "边缘丝光立体感", "Edge Sheen", 65),
      slider("evenness", "去抽丝均色度", "Evenness", 80)
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物腿部黑丝进行电影 CG 级质感精修或自然呈现，塑造真实的织物透肤渐变与圆润体积感。",
        details: [
          chipPrompt(this, "denier", v),
          levelPhrase(v.sheen, "立体光泽", ["柔和低反光哑光织感", "顺应腿部圆柱曲面呈现柔和高级的丝袜高光", "清晰立体的边缘透光梯度与精致丝光", "极具高级渲染感的丝绸微光黑丝立体质感"]),
          levelPhrase(v.evenness, "织面均匀度", ["修复局部明显发白块", "消除廉价褶皱堆积、抽丝与颜色不均", "织面极度匀净服帖、贴合每处腿部曲线", "商业广告级完美无瑕的超细织纹黑丝"])
        ],
        guardrails: ["严格保持腿部姿态、裙摆及鞋袜边界位置不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "legs-cg-white-stockings",
    category: "legs",
    title: "CG白丝通透精修",
    titleEn: "CG White Stockings",
    summary: "解决白丝发灰显脏与死白无体积问题，塑造柔和透肉的细腻奶白质感。",
    summaryEn: "Eliminate dull gray cast for soft translucent ivory-white hosiery depth.",
    tags: ["白丝", "丝袜", "CG白丝", "通透", "腿部"],
    controls: [
      chips("style", "白丝质感", "Texture Style", [
        ["sheer", "薄透微显肤色", "Sheer Soft", "呈现轻盈通透的薄白丝，在腿部曲面中心微微透出健康暖调肤色，绝不显脏发灰"],
        ["velvet", "细腻丝绒白", "Velvet White", "呈现纯净柔和的奶白丝绒质感，明暗阴影带微妙冷暖过渡，立体感出众"],
        ["satin", "微闪丝绸白", "Satin Sheen", "带有优雅细腻的丝缎微光，凸显精致华丽的二次元或洛丽塔氛围"]
      ], "sheer"),
      slider("depth", "立体明暗层次", "3D Shading", 65),
      slider("clean", "洁净去发灰", "Clean Bright", 80)
    ],
    build(v) {
      return assemblePrompt({
        task: "精修人物腿部白丝质感，消除发灰显脏、膝盖发黑或过曝死白，打造通透立体的高级白丝。",
        details: [
          chipPrompt(this, "style", v),
          levelPhrase(v.depth, "立体体积感", ["轻微梳理明暗", "塑造圆润自然的腿部圆柱明暗过渡与边缘柔和阴影", "清晰精致的立体光影与织物包裹感", "CG大片级的丰润层次与通透质感"]),
          levelPhrase(v.clean, "纯净洁白度", ["轻度提亮暗沉污渍", "清理褶皱暗斑，呈现干净柔和的乳白色调", "洁净透亮、毫无杂色的清爽白丝", "极致纯净通透的棚拍精修白丝"])
        ],
        guardrails: ["严格保持腿部动作、袜口高度、花边装饰及鞋履不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "legs-hosiery-press",
    category: "legs",
    title: "丝袜勒肉与贴合张力",
    titleEn: "Hosiery Fit & Soft Press",
    summary: "在大腿袜口、腿环处塑造柔软有弹性的自然压肉过渡，绝不生硬僵硬。",
    summaryEn: "Create soft, elastic thigh-high cuff and garter compression naturally.",
    tags: ["勒肉", "大腿袜", "腿环", "袜口", "张力"],
    controls: [
      slider("press", "袜口柔和勒感", "Cuff Compression", 60),
      slider("softness", "肌肤软弹过渡", "Soft Transition", 75),
      toggle("keepGarter", "锁定袜口花边与腿环", "Lock Lace & Garters", true, "完整保留袜口蕾丝、腿环及金属扣件原样，仅在接触边缘呈现柔和自然的受压阴影与柔软弧度")
    ],
    build(v) {
      return assemblePrompt({
        task: "优化大腿袜袜口、腿环或绑带与大腿肌肤的物理接触关系，呈现真实柔软且有弹性的贴合张力。",
        details: [
          levelPhrase(v.press, "袜口勒肉感", ["极轻微的贴合压痕", "袜口边缘柔和下陷，上方肌肤自然微鼓起柔软弧线", "清晰迷人的弹性压肉轮廓与真实接触AO阴影", "强烈饱满的柔软外溢曲线与张力光影"]),
          levelPhrase(v.softness, "边缘柔和度", ["自然过渡", "软组织边缘圆润顺滑有弹性", "极具真实皮肤弹性的柔和过渡，绝无硬切刀痕", "极致细腻丝滑的自然肌肤挤压质感"]),
          togglePrompt(this, "keepGarter", v)
        ],
        guardrails: [GUARDRAIL_PORTRAIT, GUARDRAIL_PATTERN, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "legs-fishnet",
    category: "legs",
    title: "渔网袜与纹理袜精修",
    titleEn: "Fishnet & Pattern Hosiery",
    summary: "理顺渔网网格或提花透视变形，保持网格紧贴腿型曲线与肌肤真实光影。",
    summaryEn: "Refine fishnet or patterned hosiery weave perspective cleanly across leg curves.",
    tags: ["渔网袜", "网袜", "提花", "腿部", "丝袜"],
    controls: [
      chips("grid", "网纹样式", "Mesh Style", [
        ["keep", "精修原网纹", "Refine Original", "保留原有网格大小与花纹，理顺扭曲断线并加强贴合阴影"],
        ["fine", "细密精致网", "Fine Fishnet", "呈现细腻精致的小菱形渔网袜，随腿部弧面做精准透视收缩"],
        ["classic", "经典中网格", "Classic Mesh", "呈现规整利落的经典中号渔网，网线交叉处带真实微小压痕与投影"]
      ], "keep"),
      slider("perspective", "曲面贴合度", "Curve Wrap", 75)
    ],
    build(v) {
      return assemblePrompt({
        task: "精修人物腿部渔网袜或花纹袜，使网线清晰连贯、严格贴合腿部三维曲面。",
        details: [
          chipPrompt(this, "grid", v),
          levelPhrase(v.perspective, "贴合真实度", ["理顺主要歪斜区域", "网格随腿部圆柱透视自然收窄并附带细微接触影", "高精度贴合肌肤起伏，网孔透出真实通透肤质", "微距级丝丝分明、完美贴肤的渔网立体质感"])
        ],
        guardrails: [GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "legs-neutral-gray",
    category: "legs",
    title: "腿部中性灰与膝盖提亮",
    titleEn: "Leg Dodge & Burn",
    summary: "用商业中性灰思路均匀腿部光影，淡化膝盖骨暗沉与橘皮斑驳。",
    summaryEn: "Commercial dodge-and-burn leg smoothing and knee brightening.",
    tags: ["中性灰", "膝盖", "美白", "光影", "腿部"],
    controls: [
      slider("knee", "膝盖提亮柔化", "Knee Brighten", 75),
      slider("dodgeBurn", "中性灰明暗匀化", "Dodge & Burn", 70)
    ],
    build(v) {
      return assemblePrompt({
        task: "采用商业人像中性灰精修逻辑优化双腿明暗，消除斑驳色块、暗沉膝盖与杂乱反光。",
        details: [
          levelPhrase(v.knee, "膝盖精修", ["轻度淡化膝盖发暗", "自然提亮膝盖并柔化凹凸硬影", "呈现光滑圆润、与大小腿肤色无缝衔接的精致膝盖", "彻底洁净柔润的棚拍精修膝部"]),
          levelPhrase(v.dodgeBurn, "明暗均化", ["柔和弱化明显暗斑", "顺着腿部纵轴建立柔和连续的高光与侧影过渡", "明显提升双腿的圆润立体与通透洁净感", "极度均匀丝滑的杂志级中性灰精修质感"])
        ],
        guardrails: ["不改变腿部动作与粗细比例，仅优化光影与肤质。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 8. 脚部足踝 (feet) ====================
  {
    id: "feet-clean-refine",
    category: "feet",
    title: "足部洁净与形态美化",
    titleEn: "Foot Clean & Refine",
    summary: "清洁足部灰尘暗沉、柔化青筋与脚踝骨节，严格锁定五趾结构。",
    summaryEn: "Clean skin, soften veins and ankle bones while strictly preserving toe anatomy.",
    tags: ["脚部", "足部", "修脚", "美脚", "脚趾"],
    controls: [
      slider("clean", "洁净柔肤度", "Skin Clean", 75),
      slider("shape", "线条优雅微调", "Contour Refine", 50),
      toggle("lockToes", "严锁五趾结构与姿态", "Lock Toe Anatomy", true, "严格保持五根脚趾数量、排列与踩踏姿态完全真实自然，绝不畸形或融并")
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物足部与脚踝进行洁净美化，去除灰尘污渍、泛红压痕、干皮及明显青筋暗影。",
        details: [
          levelPhrase(v.clean, "足部肤质洁净", ["清理明显灰尘与暗斑", "均匀足背、足跟与脚趾肤色，呈现柔嫩洁净质感", "细腻通透、白皙红润的商业精修足部肤质", "极致干净柔滑、毫无瑕疵的棚拍级足部"]),
          levelPhrase(v.shape, "线条修润", ["保留原形态仅柔化硬影", "自然修顺足弓与脚趾线条使足型更显秀气", "清晰优雅、匀称修润的精致足部轮廓", "宛如艺术特写般纤巧秀美的足型线条"]),
          togglePrompt(this, "lockToes", v)
        ],
        guardrails: [GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "feet-sheer-hosiery",
    category: "feet",
    title: "丝袜透脚细腻过渡",
    titleEn: "Sheer Hosiery Foot Detail",
    summary: "精准表现薄丝袜包裹足部时的透肤细节与织物拉伸光泽。",
    summaryEn: "Render realistic sheer hosiery translucency and stretch sheen across the foot.",
    tags: ["丝袜透脚", "透肤", "脚尖", "丝袜", "脚部"],
    controls: [
      slider("sheer", "透肤通透度", "Translucency", 65),
      slider("stretch", "织物拉伸质感", "Weave Stretch", 60)
    ],
    build(v) {
      return assemblePrompt({
        task: "精修丝袜包裹足部的透肤层次与织物拉伸细节，消除死板色块感。",
        details: [
          levelPhrase(v.sheer, "透肤程度", ["微弱透出轮廓起伏", "自然柔和地透过薄丝袜显现足背与脚趾的温润肤色", "清晰通透的超薄丝袜透肉质感与细腻趾尖过渡", "极薄通透、细节分明的微距级透肤表现"]),
          levelPhrase(v.stretch, "织物贴合与光泽", ["理顺局部堆积褶皱", "紧致贴合足弓与脚踝弧度并呈现柔和丝袜光泽", "清晰的微距经纬拉伸过渡与边缘加深轮廓", "极度真实的商业摄影级织物光学包裹感"])
        ],
        guardrails: ["严格保持脚部姿态、脚趾结构与丝袜颜色不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "feet-ankle-shoes",
    category: "feet",
    title: "脚踝与鞋履精致化",
    titleEn: "Ankle & Footwear Polish",
    summary: "收顺脚踝线条并清理鞋面划痕污渍，提升皮革/漆皮/织物鞋面质感。",
    summaryEn: "Refine ankle contours and clean scuffs/dust on footwear surfaces.",
    tags: ["脚踝", "鞋子", "高跟鞋", "鞋面", "清理"],
    controls: [
      slider("shoeClean", "鞋面翻新去污", "Shoe Polish", 75),
      slider("ankle", "脚踝线条收顺", "Ankle Line", 55)
    ],
    build(v) {
      return assemblePrompt({
        task: "精修人物脚踝与鞋履，清理鞋面泥灰、划痕与廉价折皱，使足踝衔接更显优雅利落。",
        details: [
          levelPhrase(v.shoeClean, "鞋履质感翻新", ["清理明显灰尘泥点", "去除鞋面折痕划痕并还原皮革/漆皮或布料的高级光泽", "呈现崭新挺括的商业静物级鞋面纹理与五金反光", "极致洁净璀璨的秀场全新鞋履质感"]),
          levelPhrase(v.ankle, "脚踝与衔接", ["轻微柔化踝骨阴影", "让脚踝线条更显纤细紧致，鞋口贴合自然", "明显利落优雅的纤细足踝轮廓", "极富美感的精致纤细脚踝比例"])
        ],
        guardrails: ["保持鞋履款式、颜色及地面真实接触投影不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 9. 服装材质 (clothing) ====================
  {
    id: "clothing-luxury-fabric",
    category: "clothing",
    title: "服装高级质感升级",
    titleEn: "Fabric Luxury Upgrade",
    summary: "保留原款式与印花，将面料升维为高级绸缎、精纺毛呢或精致垂坠织物。",
    summaryEn: "Upgrade garment fabrics to luxury weave and draping while locking prints.",
    tags: ["衣服", "质感", "布料", "高级感", "材质", "服装"],
    controls: [
      chips("fabric", "目标面料倾向", "Target Fabric", [
        ["keep", "原材质精修升级", "Upgrade Original", "严格保持原服装面料类别，大幅提高织纹密度、走线精致度与光影垂坠感"],
        ["silk", "垂坠真丝缎面", "Silk Satin", "赋予细腻流动的真丝缎面光泽与优雅垂坠褶皱，高光柔顺高级"],
        ["wool", "高级精纺毛呢", "Fine Wool", "呈现细腻挺括的高支毛呢织纹，质感厚实垂顺、哑光高级"],
        ["velvet", "华丽丝绒织物", "Luxury Velvet", "升级为浓郁柔和的丝绒质感，在褶皱转折处呈现温润丝光"],
        ["linen", "清爽精致棉麻", "Crisp Cotton", "呈现清晰透气的精纺棉麻肌理，自然挺括无廉价皱巴感"]
      ], "keep"),
      slider("detail", "纹理与走线精度", "Weave & Stitch", 75),
      toggle("lockPrints", "像素级锁定印花与配饰", "Lock Prints & Trim", true, GUARDRAIL_PATTERN)
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物服装进行高级成衣级质感升级，保留设计语言的同时全面提升面料档次与立体层次。",
        details: [
          chipPrompt(this, "fabric", v),
          levelPhrase(v.detail, "面料细节精度", ["理顺大面光影", "清晰呈现细腻织物经纬、精致车缝线与包边工艺", "高定成衣级微距织纹与立体褶皱明暗", "极致写实奢华的商业大片服装材质"]),
          togglePrompt(this, "lockPrints", v)
        ],
        guardrails: ["严禁改变服装版型款式、颜色基调与剪裁边界。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "clothing-anti-cheap",
    category: "clothing",
    title: "去服装廉价感优化",
    titleEn: "Remove Cheap Costume Look",
    summary: "专治 Cos 服化纤反光、僵硬塑料边与皱巴廉价布料，还原影视剧服质感。",
    summaryEn: "Transform synthetic cosplay fabrics into film-grade tailored costumes.",
    tags: ["去廉价", "cos服", "化纤", "剧服", "制服", "服装"],
    controls: [
      slider("dePlastic", "去化纤反光", "Remove Synthetic Shine", 80),
      slider("tailoring", "版型挺括与做工", "Tailoring & Craft", 75),
      toggle("lockDesign", "严格保留角色设计元素", "Lock Costume Design", true, "严格保留角色原服装的配色、徽章、印花图案和剪裁结构，只做材质与工艺升维")
    ],
    build(v) {
      return assemblePrompt({
        task: "去除 Cosplay 或常服上的化纤廉价感、塑料反光、歪斜线头与薄塌感，升级为影视剧组定制戏服质感。",
        details: [
          levelPhrase(v.dePlastic, "化纤质感消除", ["压低刺眼假反光", "将廉价化纤转化为柔和自然的天然纤维吸光质感", "彻底消除塑料感并呈现细腻高级的立体织纹", "顶级电影戏服级厚重温润面料质感"]),
          levelPhrase(v.tailoring, "工艺做工提升", ["整理凌乱折痕与线头", "强化领口、袖口、蕾丝与金属件的精致贴合工艺", "呈现高定剪裁般挺括服帖的版型层次与精美绣线", "微距级无可挑剔的手工定制级服饰工艺"]),
          togglePrompt(this, "lockDesign", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "clothing-tight-fit",
    category: "clothing",
    title: "服装绷紧与贴身张力",
    titleEn: "Snug Fit & Tension Folds",
    summary: "收紧松垮不合身的衣料，自然呈现贴合身材曲线的张力褶皱与高光。",
    summaryEn: "Tailor loose garments closer to the body with realistic tension folds.",
    tags: ["绷紧", "紧身", "修身", "张力", "收身"],
    controls: [
      slider("tight", "收身紧致度", "Snug Fit", 65),
      slider("tension", "张力纹清晰度", "Tension Folds", 60),
      toggle("lockPrints", "锁定印花与刚体扣件", "Lock Prints & Buttons", true, GUARDRAIL_PATTERN)
    ],
    build(v) {
      return assemblePrompt({
        task: "将略显松垮的服装微调为更合身贴体的修身状态，通过真实的布料受力张力勾勒优雅身形。",
        details: [
          levelPhrase(v.tight, "贴身收紧程度", ["轻度收去腰侧多余鼓包", "自然贴合肩胸腰臀曲线，版型利落合体", "明显紧身包裹，清晰展现身体柔和起伏", "极致贴身修身的高张力塑形轮廓"]),
          levelPhrase(v.tension, "受力张力褶皱", ["柔和顺滑的轻微拉伸", "从受力高点呈现自然流畅的放射状细微张力纹", "清晰的布料拉伸高光与扣合微张力细节", "极具物理真实感的紧密绷紧褶皱与光影"]),
          togglePrompt(this, "lockPrints", v)
        ],
        guardrails: ["严禁改变服装款式、开口位置与长度。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "clothing-iron-smooth",
    category: "clothing",
    title: "服装杂乱褶皱熨平",
    titleEn: "Garment Wrinkle Smoothing",
    summary: "熨平收纳折痕与杂乱皱巴，只保留符合人体动态的优雅大褶皱。",
    summaryEn: "Press out messy storage creases while keeping natural motion drapes.",
    tags: ["熨烫", "褶皱", "平整", "去皱", "衬衫", "裙子"],
    controls: [
      slider("press", "平整去皱力度", "Smoothing", 75),
      toggle("keepDrape", "保留动态大褶皱", "Keep Motion Drape", true, "保留因动作产生的合理大结构垂坠与转折阴影，避免衣服显得像纸板")
    ],
    build(v) {
      return assemblePrompt({
        task: "如同专业蒸汽熨烫般抚平服装上杂乱的折痕、压痕与团皱，提升整洁高级感。",
        details: [
          levelPhrase(v.press, "去皱平整度", ["淡化明显折印", "大幅抚平杂乱细皱，使衣面平整顺滑", "呈现刚熨烫完毕般挺括利落的成衣状态", "商业电商精修级洁净平整衣面"]),
          togglePrompt(this, "keepDrape", v)
        ],
        guardrails: [GUARDRAIL_PATTERN, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "clothing-armor-polish",
    category: "clothing",
    title: "盔甲与机甲质感精修",
    titleEn: "Armor & Mecha Polish",
    summary: "将泡沫/塑料盔甲升级为真实精钢、拉丝金属或高级烤漆机甲质感。",
    summaryEn: "Upgrade EVA/plastic armor into brushed metal, painted mecha, or battle-worn steel.",
    tags: ["盔甲", "机甲", "铠甲", "金属", "战甲", "cos"],
    controls: [
      chips("finish", "表面工艺", "Surface Finish", [
        ["steel", "拉丝精钢", "Brushed Steel", "呈现厚重真实的拉丝精钢金属质感，带清晰倒角高光与环境反射"],
        ["mecha", "高级烤漆机甲", "Painted Mecha", "呈现精密工业烤漆与哑光金属骨架拼接，接缝锐利、分色干净"],
        ["antique", "复古暗金古铜", "Antique Bronze", "呈现沉稳华贵的复古锻造金属与浮雕做旧层次"],
        ["battle", "微战损实战甲", "Battle-Worn", "在真实金属漆面上加入恰到好处的边缘磨亮与细微战斗刮痕"]
      ], "steel"),
      slider("metallic", "金属反光强度", "Metallic Specular", 70),
      slider("seams", "倒角与结构精度", "Bevel Precision", 75)
    ],
    build(v) {
      return assemblePrompt({
        task: "将人物身上的盔甲、护肩、胸甲或机甲部件升级为电影级真实硬表面材质。",
        details: [
          chipPrompt(this, "finish", v),
          levelPhrase(v.metallic, "金属光学反射", ["柔和哑光金属泽", "真实匹配环境光的清晰金属高光与暗部反射", "锐利通透的高级金属冷光与环境映照", "极具视觉冲击力的电影级精工金属反光"]),
          levelPhrase(v.seams, "结构与做工精度", ["消除EVA泡沫颗粒感", "锐化甲片边缘倒角、铆钉与刻线结构", "高精度工业级装甲分层与紧实机械接缝", "3A游戏CG级纤毫毕现的精密硬表面细节"])
        ],
        guardrails: ["严格保持盔甲造型比例、配色布局及人物姿态不变。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "clothing-strap-cleanup",
    category: "clothing",
    title: "肩带与多余底衬整理",
    titleEn: "Strap & Lining Cleanup",
    summary: "自然隐藏不协调的透明肩带、滑出内搭边或外露安全打底边缘。",
    summaryEn: "Cleanly conceal distracting bra straps, stray linings, or peeking inner layers.",
    tags: ["肩带", "打底", "内衬", "整理", "去打底", "安全裤"],
    controls: [
      chips("target", "整理目标", "Cleanup Target", [
        ["straps", "隐藏外露肩带/透明带", "Hide Straps", "干净移除肩颈处外露的内衣肩带、反光透明肩带或歪斜防滑条，自然还原下方皮肤"],
        ["chestLine", "收纳领口外露内衬", "Tidy Neckline Lining", "将礼服或Cos服领口处不小心露出的多余白色打底边或防走光内衬自然收纳隐藏，保持领口边缘利落得体"],
        ["hemLine", "清理裙摆外露打底边", "Tidy Hem Underlayer", "整理裙摆或开叉处突兀露出的白色/异色打底边，自然衔接原有丝袜或肌肤光影"]
      ], "straps"),
      slider("blend", "自然融合度", "Blend Seamlessness", 85)
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物服装边缘穿帮或影响美观的多余肩带与内衬边进行专业级无痕整理，保持整体造型得体自然。",
        details: [
          chipPrompt(this, "target", v),
          levelPhrase(v.blend, "无痕衔接度", ["自然淡化明显边缘", "精准补全被遮挡区域的肌肤/丝袜纹理与阴影", "完全无痕且符合原服装剪裁逻辑的干净整理", "商业棚拍精修级无缝完美还原"])
        ],
        guardrails: ["严禁改动原服装主款式与人物姿态，整理结果需自然得体。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "clothing-sheer-opacity",
    category: "clothing",
    title: "轻纱与不透明度微调",
    titleEn: "Sheer & Opacity Control",
    summary: "调节薄纱、雪纺或蕾丝面料的通透轻盈度，呈现飘逸精致层次。",
    summaryEn: "Adjust sheer chiffon, tulle, or lace translucency and airy drape.",
    tags: ["透视", "轻纱", "雪纺", "不透明度", "薄纱", "蕾丝"],
    controls: [
      slider("sheer", "轻盈透纱感", "Sheerness", 55),
      textField("area", "指定面料区域（可选）", "Target Area (Optional)", {
        placeholder: "例如：袖口薄纱、披肩雪纺、外层纱裙",
        placeholderEn: "e.g. sheer sleeves, chiffon shawl, outer tulle skirt",
        suggestions: ["薄纱长袖", "外层纱裙", "披肩飘带", "蕾丝领口"]
      }),
      toggle("keepWeave", "清晰保留纱面织纹", "Preserve Mesh Weave", true, "透纱处清晰呈现细腻薄纱质感、叠层透光变化与柔和褶皱边缘")
    ],
    build(v) {
      const area = cleanTextVal(v, "area");
      return assemblePrompt({
        task: `精细调节${area || "服装薄纱或轻薄面料区域"}的透光轻盈感与叠层通透度。`,
        details: [
          levelPhrase(v.sheer, "薄纱通透度", ["呈现厚实微透的朦胧感", "优雅自然的半透明轻纱质感，隐约透出底层层次", "清透轻盈的高级欧根纱/雪纺通透层次", "极致飘逸空灵的蝉翼薄纱透光感"]),
          togglePrompt(this, "keepWeave", v)
        ],
        guardrails: ["保持服装设计得体、版型轮廓及周边配饰不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "clothing-repair",
    category: "clothing",
    title: "服装破损与瑕疵修复",
    titleEn: "Garment Damage Repair",
    summary: "无痕修复衣面勾丝、线头、污渍、开线或配饰缺损。",
    summaryEn: "Seamlessly fix snags, loose threads, stains, and torn hems.",
    tags: ["修复", "破损", "污渍", "线头", "勾丝"],
    controls: [
      slider("repair", "瑕疵清理力度", "Repair Strength", 85),
      textField("focus", "重点修复部位（可选）", "Focus Spot (Optional)", {
        placeholder: "例如：裙摆泥点、胸前勾丝、袖口脱线",
        placeholderEn: "e.g. mud on hem, fabric snag, loose cuff seam",
        suggestions: ["裙摆污渍", "衣面线头", "面料勾丝", "开线破口"]
      })
    ],
    build(v) {
      const focus = cleanTextVal(v, "focus");
      return assemblePrompt({
        task: `无痕修复服装上的${focus || "污渍、线头、勾丝、小裂口与压痕瑕疵"}，还原整洁完好的布料状态。`,
        details: [
          levelPhrase(v.repair, "修复彻底度", ["清理最显眼污渍线头", "全面修复可见破损、毛球与污迹并无缝补全布纹", "深度还原完好织物纹理与规整缝线", "商业精修级完美无瑕的全新面料状态"])
        ],
        guardrails: [GUARDRAIL_PATTERN, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 10. 配饰道具 (accessory) ====================
  {
    id: "accessory-metalize",
    category: "accessory",
    title: "道具高级金属化",
    titleEn: "Metallic Prop Upgrade",
    summary: "将塑料或泡沫饰品道具转化为真实精工金属，自带环境反射与倒角高光。",
    summaryEn: "Turn plastic props into authentic brushed or polished metal with real reflections.",
    tags: ["金属化", "道具", "配饰", "金属", "塑料", "升级"],
    controls: [
      chips("metal", "金属质感", "Metal Type", [
        ["silver", "亮银精钢", "Polished Silver", "呈现清冷细腻的抛光精钢/亮银金属质感，反射清澈锐利"],
        ["gold", "典雅鎏金", "Warm Gold", "呈现高级温润的哑光鎏金/古法黄金质感，绝不显廉价土黄"],
        ["gunmetal", "暗夜枪灰", "Gunmetal", "呈现沉稳工业感的拉丝枪灰/黑钛金属质感，反光内敛锐利"],
        ["rosegold", "轻奢玫瑰金", "Rose Gold", "呈现温润优雅的精致玫瑰金光泽，适合首饰与华丽配件"]
      ], "gold"),
      slider("reflect", "金属反射强度", "Reflection", 70),
      textField("target", "指定道具（留空自动识别）", "Target Prop (Optional)", {
        placeholder: "例如：皇冠、胸针、腰带金属扣、权杖",
        placeholderEn: "e.g. crown, brooch, belt buckle, staff",
        suggestions: ["头饰皇冠", "胸针徽章", "腰链扣件", "手杖法器"]
      })
    ],
    build(v) {
      const target = cleanTextVal(v, "target");
      return assemblePrompt({
        task: `将画面中的${target || "金属样式配饰与手持道具"}从廉价塑料/涂装感升级为真实厚重的精工金属材质。`,
        details: [
          chipPrompt(this, "metal", v),
          levelPhrase(v.reflect, "金属光泽度", ["微哑光锻造金属感", "清晰自然的环境高光与倒角反光", "明亮锐利的精抛金属光泽与环境色彩映照", "极富奢华质感的镜面级珠宝精工金属"])
        ],
        guardrails: ["严格保持道具原有造型轮廓、比例位置与雕花图案不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "accessory-wood",
    category: "accessory",
    title: "道具木质写实化",
    titleEn: "Realistic Wood Props",
    summary: "为木杖、扇骨、刀鞘等道具赋予真实木纹肌理与温润包浆光泽。",
    summaryEn: "Give wooden props authentic grain texture and warm hand-rubbed patina.",
    tags: ["木质", "木纹", "道具", "法杖", "扇子"],
    controls: [
      chips("wood", "木材风格", "Wood Style", [
        ["walnut", "温润胡桃木", "Walnut", "深棕温润的天然胡桃木纹理，表面带细腻打磨包浆微光"],
        ["aged", "岁月做旧原木", "Aged Timber", "略带自然风化细裂与深浅色差的古朴原木质感"],
        ["lacquer", "红木雕漆", "Redwood Lacquer", "深红温润的精致红木与半哑光大漆光泽，典雅华贵"]
      ], "walnut"),
      slider("grain", "木纹清晰度", "Grain Depth", 70),
      textField("target", "指定木质道具（可选）", "Target Prop (Optional)", {
        placeholder: "例如：长法杖、折扇扇骨、木箱、弓身",
        placeholderEn: "e.g. staff, folding fan, wooden bow",
        suggestions: ["木质法杖", "折扇扇骨", "长弓弓身", "古风发簪"]
      })
    ],
    build(v) {
      const target = cleanTextVal(v, "target");
      return assemblePrompt({
        task: `将画面中的${target || "木质外观道具与配饰"}升级为真实细腻的天然木材材质。`,
        details: [
          chipPrompt(this, "wood", v),
          levelPhrase(v.grain, "木纹立体细节", ["柔和浅木纹", "顺应道具走向的清晰自然木纹与凹凸微影", "丰富立体的实木导管纹理与温润手感", "微距级极精细手工雕木质感"])
        ],
        guardrails: ["严格保持道具形状结构、手持姿态与尺寸不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "accessory-weathered",
    category: "accessory",
    title: "道具做旧与战损痕迹",
    titleEn: "Weathered & Battle-Worn",
    summary: "为过于崭新的道具添加自然锈蚀、边缘掉漆、刮痕或风霜烟熏感。",
    summaryEn: "Add realistic edge wear, rust patina, scratches, or battle scuffs to props.",
    tags: ["做旧", "战损", "锈蚀", "磨损", "划痕", "道具"],
    controls: [
      chips("kind", "做旧类型", "Wear Style", [
        ["scuff", "边缘磨亮与划痕", "Edge Wear", "在棱角转折处添加自然的磨亮金属底色、细碎划痕与使用包浆"],
        ["rust", "金属锈蚀铜绿", "Rust & Patina", "在接缝、凹槽与铆钉周边添加真实有层次的红褐铁锈或铜绿氧化"],
        ["battle", "实战战损缺口", "Battle Scars", "增加真实的劈砍刮痕、烟熏灼黑与轻微破损崩口，富有叙事张力"],
        ["dust", "风尘沙土做旧", "Dusty Travel", "在凹陷缝隙积聚自然微尘与风霜磨砂感，消除全新玩具感"]
      ], "scuff"),
      slider("amount", "做旧程度", "Wear Amount", 55),
      textField("target", "指定道具（可选）", "Target Prop (Optional)", {
        placeholder: "例如：盾牌、机械臂、皮靴、长刀",
        placeholderEn: "e.g. shield, gauntlet, boots, blade",
        suggestions: ["手持盾牌", "肩甲护臂", "腰间挂饰", "机械道具"]
      })
    ],
    build(v) {
      const target = cleanTextVal(v, "target");
      return assemblePrompt({
        task: `为${target || "人物道具与硬质配饰"}添加真实自然的岁月做旧或战损痕迹，消除崭新塑料玩具感。`,
        details: [
          chipPrompt(this, "kind", v),
          levelPhrase(v.amount, "做旧浓度", ["仅在局部边角做极克制微磨损", "自然合理的中度使用痕迹与凹槽积灰", "明显沧桑厚重的深度氧化/实战战损质感", "饱经沙场般的重度破损与岁月斑驳"])
        ],
        guardrails: ["严格保留道具主体轮廓与辨识度，做旧分布需符合真实受力与物理接触逻辑。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "accessory-gemstone",
    category: "accessory",
    title: "宝石水晶璀璨优化",
    titleEn: "Gemstone & Crystal Glow",
    summary: "将发暗的亚克力假宝石升级为通透璀璨、具真实切面折射的高级宝石。",
    summaryEn: "Upgrade dull acrylic gems into faceted, luminous crystals with inner fire.",
    tags: ["宝石", "水晶", "钻石", "镶嵌", "首饰", "配饰"],
    controls: [
      slider("fire", "切面火彩折射", "Facet Fire", 75),
      slider("clarity", "内部通透感", "Inner Clarity", 75),
      chips("vibe", "光泽倾向", "Gem Vibe", [
        ["classic", "高透珠宝火彩", "Classic Jewelry", "呈现清晰锐利的宝石切面、深邃内部折射与纯净点状高光"],
        ["magic", "微光魔力晶石", "Mystic Glow", "在真实晶莹切面中透出一丝神秘通透的内发光韵味"]
      ], "classic")
    ],
    build(v) {
      return assemblePrompt({
        task: "将画面中首饰、头冠或武器上镶嵌的宝石与水晶升级为高级真实珠宝质感，消除浑浊亚克力感。",
        details: [
          chipPrompt(this, "vibe", v),
          levelPhrase(v.fire, "切面折射火彩", ["柔和微闪光泽", "清晰锐利的几何切面与精致高光折射", "璀璨耀眼的宝石火彩与通透色散", "顶级高定珠宝微距级的极致璀璨火彩"]),
          levelPhrase(v.clarity, "内部通透度", ["去除表面雾感", "清澈深邃的天然晶体层次", "极度澄澈如玻璃水晶般透亮", "深邃晶莹、纤毫毕现的完美宝石内部光学"])
        ],
        guardrails: ["严格保持宝石原有颜色、大小、镶嵌位置及周边金属托架不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "accessory-plush-fur",
    category: "accessory",
    title: "毛绒与皮草道具精修",
    titleEn: "Plush & Fur Prop Polish",
    summary: "让扁塌打结的毛领、兽耳、尾巴或玩偶变得蓬松柔软、毛尖分明。",
    summaryEn: "Fluff matted fur collars, ears, tails, or plush props with crisp strand tips.",
    tags: ["毛绒", "兽耳", "尾巴", "毛领", "玩偶", "皮草"],
    controls: [
      slider("fluff", "绒毛蓬松度", "Fluffiness", 75),
      slider("sheen", "边缘透光毛尖", "Rim Fur Glow", 65)
    ],
    build(v) {
      return assemblePrompt({
        task: "精修人物佩戴的毛绒饰品、兽耳、尾巴、毛领或手持毛绒道具，消除打结结块与粗糙化纤感。",
        details: [
          levelPhrase(v.fluff, "绒毛蓬松柔顺", ["理顺杂乱毛簇", "呈现柔软蓬松、毛尖细密分明的真实绒毛层次", "高度丰盈轻柔、触感逼真的高级皮草/绒毛质感", "微距级根根细腻蓬松的电影CG绒毛"]),
          levelPhrase(v.sheen, "受光毛尖层次", ["柔和自然明暗", "在受光边缘呈现通透细腻的毛尖透光感", "明亮轻盈的逆光绒毛光晕", "梦幻柔软的空气感透光绒毛轮廓"])
        ],
        guardrails: ["保持饰品原本颜色、造型与佩戴位置不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "accessory-seam-cleanup",
    category: "accessory",
    title: "道具接缝消除与翻新",
    titleEn: "Prop Seam & Layer Fix",
    summary: "消除3D打印层纹、热熔胶渍与拼装缝隙，让手工道具浑然一体。",
    summaryEn: "Erase 3D-print layer lines, glue marks, and assembly seams on handmade props.",
    tags: ["接缝", "3D打印", "翻新", "热熔胶", "道具", "瑕疵"],
    controls: [
      slider("smooth", "打印纹/接缝消除", "Seam Removal", 85),
      slider("finish", "表面工艺提升", "Surface Finish", 70)
    ],
    build(v) {
      return assemblePrompt({
        task: "精细修复手工或3D打印道具表面的层纹、合模线、胶水痕迹、掉漆与粗糙颗粒。",
        details: [
          levelPhrase(v.smooth, "瑕疵与接缝清理", ["淡化明显合模缝", "彻底消除3D打印层纹、热熔胶残留与粗糙接口", "使道具表面浑然一体、接缝严谨如工业开模", "完美无瑕的博物馆藏品级精工表面"]),
          levelPhrase(v.finish, "表面漆面与细节", ["匀化表面色泽", "锐化雕花线条并提升漆面/涂装均匀高级感", "呈现商业大片道具师精修级细腻表面涂层", "微距级极致精细的高级材质质感"])
        ],
        guardrails: ["严格保持道具整体外形、结构花纹与握持位置不变。", GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "accessory-align-unify",
    category: "accessory",
    title: "配饰归位与材质统一",
    titleEn: "Accessory Align & Unify",
    summary: "扶正歪斜的领结、发饰与挂件，并统一全身配饰的材质色泽与阴影。",
    summaryEn: "Straighten tilted bows/pins and unify material finishes across accessories.",
    tags: ["归位", "扶正", "领结", "配饰", "统一", "发饰"],
    controls: [
      slider("align", "歪斜扶正整理", "Alignment", 75),
      slider("unify", "套装材质统一", "Finish Unify", 65),
      toggle("contactShadow", "强化真实接触阴影", "Contact Shadows", true, "为所有配饰与服装/肌肤贴合处补充细腻真实的AO接触阴影，消除悬浮感")
    ],
    build(v) {
      return assemblePrompt({
        task: "扶正画面中歪斜或翻转的领结、发夹、胸针与挂饰，并统一成套配饰的色彩质感与贴合光影。",
        details: [
          levelPhrase(v.align, "配饰归位", ["微调最显眼的歪斜挂件", "将歪斜的领结、纽扣、发饰自然归位扶正并理顺飘带", "全面整理所有细小配饰达到精致对称工整状态", "极致一丝不苟的商业定妆照级配饰规整度"]),
          levelPhrase(v.unify, "材质色泽统一", ["协调明显色差", "统一全身金属/饰品的光泽档次与色温倾向", "让整套配饰呈现高度一致的精工定制视觉体系", "完美和谐统一的高级套装配饰质感"]),
          togglePrompt(this, "contactShadow", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 11. 全身进阶 (fullbody) ====================
  {
    id: "fullbody-uhd-restore",
    category: "fullbody",
    title: "万能超清画质修复",
    titleEn: "Ultra-HD Restoration",
    summary: "消除高感噪点、压缩伪影与轻微跑焦，清晰重建发丝、衣纹与五官细节。",
    summaryEn: "Remove noise, compression artifacts, and soft focus while reconstructing crisp detail.",
    tags: ["超清", "修复", "高清", "去噪", "清晰", "画质", "放大"],
    controls: [
      slider("clarity", "细节清晰重建", "Detail Rebuild", 75),
      slider("denoise", "去噪与去伪影", "Denoise", 70),
      toggle("lockAll", "像素级锁定构图与五官", "Strict Identity Lock", true, "严格锁定人物五官特征、表情、服饰纹样与背景构图，仅恢复应有的光学清晰度而不添油加醋")
    ],
    build(v) {
      return assemblePrompt({
        task: "对整张图像进行专业摄影级超清画质修复，消除模糊跑焦、高ISO彩噪、压缩色块与锯齿。",
        details: [
          levelPhrase(v.clarity, "清晰度重建", ["轻度锐化关键轮廓", "自然重建发丝、眼神、服装织纹与配饰清晰细节", "高解析中画幅相机般的锐利通透质感", "纤毫毕现的极致超清商业大片解析力"]),
          levelPhrase(v.denoise, "纯净去噪", ["保留适度自然胶片颗粒", "清除粗糙数码彩噪与暗部杂点，画面干净通透", "高度纯净平滑的暗部过渡与通透层次", "极致洁净无伪影的高级成片画质"]),
          togglePrompt(this, "lockAll", v)
        ],
        guardrails: [GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "fullbody-cg-render",
    category: "fullbody",
    title: "全身 CG 质感升维",
    titleEn: "Full-Body CG Polish",
    summary: "将实拍人像整体升维为精致游戏 CG 或电影海报级渲染质感，保留本人辨识度。",
    summaryEn: "Elevate photography into polished game-CG or cinematic key-art finish while keeping likeness.",
    tags: ["CG", "皮肤CG化", "游戏", "立绘", "渲染", "精修"],
    controls: [
      chips("style", "CG 渲染风格", "CG Style", [
        ["filmCg", "写实电影 CG", "Film Realistic CG", "呈现顶级电影写实CG质感：肌肤次表面散射通透、材质物理反射精准、光影层次如电影定帧"],
        ["gameCg", "精致3A游戏宣传", "Game Promo CG", "呈现精致华丽的次世代游戏角色海报质感，人物通透立体、皮肤细腻、服饰金属与发丝闪耀精修"],
        ["semiPaint", "唯美半厚涂渲染", "Semi-Painterly", "融合细腻柔和的插画级色彩过渡与清晰写实结构，呈现通透梦幻的唯美CG感"]
      ], "gameCg"),
      slider("strength", "CG 化强度", "CG Strength", 65),
      toggle("keepFace", "严格保留本人真实五官", "Keep Real Likeness", true, "严格保留原模特五官结构与本人识别度，仅升级光影、皮肤与材质渲染质感")
    ],
    build(v) {
      return assemblePrompt({
        task: "将整张人像作品升维为高级 CG 精修质感，全面统一皮肤、发丝、服装与环境的光学渲染水准。",
        details: [
          chipPrompt(this, "style", v),
          levelPhrase(v.strength, "CG渲染融合度", ["偏实拍的轻度精致润色", "兼具真实摄影与高级CG精致度的平衡质感", "鲜明通透的次世代精品CG海报成片效果", "极致华丽精致的顶级CG视觉大片"]),
          togglePrompt(this, "keepFace", v)
        ],
        guardrails: [GUARDRAIL_PATTERN, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "fullbody-neutral-gray",
    category: "fullbody",
    title: "影视级中性灰明暗重塑",
    titleEn: "Pro Neutral-Gray Sculpt",
    summary: "按顶级修图师中性灰思路重塑全身肌肤与服装立体光影，绝不偏色。",
    summaryEn: "Sculpt full-body tonal transitions via studio dodge-and-burn without shifting colors.",
    tags: ["中性灰", "立体感", "光影", "商业修图", "明暗"],
    controls: [
      slider("sculpt", "立体塑形力度", "Sculpt Depth", 65),
      slider("smooth", "明暗过渡柔滑度", "Transition Smooth", 75),
      toggle("lockColor", "严格锁定原图色相", "Lock Original Hue", true, "仅精修明度层次与体积过渡，严禁改变整体色温、肤色色相与饱和度")
    ],
    build(v) {
      return assemblePrompt({
        task: "采用商业修图师中性灰（Dodge & Burn）技法对全身肌肤、面料褶皱与结构明暗进行精致重塑。",
        details: [
          levelPhrase(v.sculpt, "明暗体积重塑", ["轻微理顺杂乱灰暗阴影", "增强骨骼与肌肉起伏的立体明暗转折，画面更高级通透", "显著提升全身雕塑感体积与柔顺高光走势", "顶级时尚杂志大片级精致立体明暗"]),
          levelPhrase(v.smooth, "过渡细腻度", ["保留自然明暗颗粒", "平滑消除局部斑驳脏暗面", "高度丝滑均匀的明暗渐变过渡", "极度洁净柔顺的高级影调质感"]),
          togglePrompt(this, "lockColor", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "fullbody-skin-tone",
    category: "fullbody",
    title: "人物肤色通透校正",
    titleEn: "Skin Tone Calibration",
    summary: "一键纠正环境色偏绿/泛黄/发灰，定制冷白、自然暖白或健康小麦肤色。",
    summaryEn: "Fix color casts and calibrate skin tone to porcelain, warm fair, or sun-kissed.",
    tags: ["肤色", "美白", "去黄", "偏色", "冷白皮", "校色"],
    controls: [
      chips("tone", "目标肤色倾向", "Target Skin Tone", [
        ["fixCast", "还原真实干净肤色", "Neutral Fix", "去除环境杂光造成的泛绿、泛黄或发灰偏色，还原干净健康的真实肤色"],
        ["coolFair", "通透冷白皮", "Cool Fair", "呈现洁净清透、略带微粉红润气色的冷白皮质感，绝不苍白死灰"],
        ["warmFair", "柔润自然暖白", "Warm Fair", "呈现柔和温润的亚洲自然白皙肤色，温暖清透有血色"],
        ["sunKissed", "健康微晒蜜糖色", "Sun-Kissed", "呈现均匀有光泽的健康小麦/蜜糖肤色，阳光立体富有活力"]
      ], "fixCast"),
      slider("strength", "校正幅度", "Strength", 65),
      toggle("keepBgColor", "仅调整人物肌肤不改背景色", "Skin Only", true, "肤色校正精准作用于人物全身裸露肌肤，保持服装和背景色彩稳定不变")
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物面部及全身裸露肌肤进行专业级肤色校正与通透度优化，统一各部位肤色。",
        details: [
          chipPrompt(this, "tone", v),
          levelPhrase(v.strength, "肤色调整力度", ["轻度微调去杂色", "自然明显的通透肤色改善", "显著且全身一致的理想肤色呈现", "高度统一纯净的商业级精修肤色"]),
          togglePrompt(this, "keepBgColor", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "fullbody-designer-toy",
    category: "fullbody",
    title: "潮流盲盒与玩偶化",
    titleEn: "Designer Toy / Doll",
    summary: "将照片角色转化为精致潮玩盲盒手办、软萌毛绒玩偶或 Q 版粘土人。",
    summaryEn: "Transform the subject into a collectible vinyl figure, plushie, or chibi doll.",
    tags: ["玩偶", "盲盒", "泡泡玛特", "手办", "fufu", "Q版", "毛绒"],
    controls: [
      chips("toyType", "玩偶风格", "Toy Style", [
        ["blindbox", "潮流盲盒手办", "Vinyl Blindbox", "转化为精致潮流盲盒手办（PVC哑光与局部亮漆质感），圆润Q版大头比例，完整还原角色发型、服饰与标志配饰"],
        ["plush", "软萌毛绒玩偶", "Soft Plushie", "转化为可爱软萌的毛绒公仔玩偶，细腻短毛绒面料与精致刺绣五官，保留角色核心服装辨识特征"],
        ["nendo", "精致日系粘土人", "Chibi Figure", "转化为高精日系可动粘土人手办质感，光滑手办涂装、精致透明件与清澈大眼"]
      ], "blindbox"),
      slider("realism", "微距实拍材质感", "Macro Realism", 75),
      textField("base", "底座与场景补充（可选）", "Base / Stage (Optional)", {
        placeholder: "例如：透明亚克力圆底座、柔和棚拍浅灰桌景",
        placeholderEn: "e.g. clear acrylic stand, soft studio tabletop",
        suggestions: ["透明圆底座", "柔和摄影棚桌景", "礼盒展示台", "保留原背景微缩感"]
      })
    ],
    build(v) {
      const base = cleanTextVal(v, "base");
      return assemblePrompt({
        task: "以原图人物的发型、配色、服装核心特征与标志性配饰为蓝本，设计并生成一件高质感实体潮流玩偶摄影作品。",
        details: [
          chipPrompt(this, "toyType", v),
          levelPhrase(v.realism, "实体微距摄影质感", ["干净清透的产品图观感", "柔和棚拍光影、细腻材质肌理与自然浅景深", "逼真的微距实拍景深、细微漆面反光与真实接触影", "以假乱真的商业手办收藏级实拍大片"]),
          base ? `底座与陈列环境：${base}` : "配以简洁协调的陈列底座与干净柔和的棚拍浅景深背景"
        ],
        guardrails: ["完整保留原图角色的核心识别特征（发色、发型、代表性服饰与配色），主体居中清晰完整。"]
      });
    }
  },
  {
    id: "fullbody-three-view",
    category: "fullbody",
    title: "角色三视图设定表",
    titleEn: "Character 3-View Sheet",
    summary: "基于原图角色生成风格、服装与配饰严格一致的正/侧/背三视图。",
    summaryEn: "Generate a consistent front/side/back character turnaround sheet.",
    tags: ["三视图", "设定", "设定表", "正侧背", "角色"],
    controls: [
      chips("layout", "视图组合", "Views", [
        ["three", "正 / 侧 / 背三视图", "Front / Side / Back", "在同一张干净中性灰/白棚设定图上并排呈现角色的正面、侧面与背面完整全身三视图，水平对齐且等高比例"],
        ["two", "正面 + 背面双视图", "Front & Back", "并排呈现角色的正面与背面完整全身对照视图，清晰展示服装前后结构细节"]
      ], "three"),
      toggle("strictOutfit", "严格统一服装与配饰细节", "Strict Outfit Match", true, "各角度的身高比例、发色发型、服装结构、花纹颜色与鞋履配饰必须100%一致，采用均匀平光减少遮挡阴影")
    ],
    build(v) {
      return assemblePrompt({
        task: "以原图人物与服饰为唯一基准，生成专业角色概念设计三视图（Turnaround Sheet），用于建模或细节参考。",
        details: [
          chipPrompt(this, "layout", v),
          togglePrompt(this, "strictOutfit", v),
          "人物呈自然放松的标准站姿，双臂略微外展以清晰展示侧面腰身与服装层次"
        ],
        guardrails: ["背景保持纯色简洁无杂物，画面构图端正不裁切头顶与脚底。"]
      });
    }
  },
  {
    id: "fullbody-pose-edit",
    category: "fullbody",
    title: "姿态与动作微调",
    titleEn: "Pose Refinement",
    summary: "按文字指令调整人物肢体动作或朝向，同时锁定脸部、服装与场景。",
    summaryEn: "Modify subject pose via text prompt while locking identity, outfit, and scene.",
    tags: ["动作", "姿势", "姿态", "编辑", "微调"],
    controls: [
      textField("pose", "目标动作描述", "Target Pose", {
        placeholder: "例如：右手轻抬扶住帽檐，身体微微侧转面向镜头",
        placeholderEn: "e.g. gently raise right hand to hold hat brim, turn slightly to camera",
        suggestions: ["微微侧身回眸看镜头", "单手轻托下巴优雅微笑", "双手自然叉腰挺拔站立", "单手轻提裙摆微步向前"]
      }),
      slider("freedom", "动作调整幅度", "Pose Freedom", 60),
      toggle("lockAll", "严格锁定五官服装与场景", "Lock Face/Outfit/BG", true, "严格保持人物面部五官、发型、整套服装款式花纹及原始背景光影不变，只自然联动新动作对应的布料褶皱与投影")
    ],
    build(v) {
      const pose = cleanTextVal(v, "pose") || "微调姿态使整体动作更舒展优雅、重心自然稳定";
      return assemblePrompt({
        task: `按要求精准调整人物动作姿态：${pose}。`,
        details: [
          levelPhrase(v.freedom, "动作改动幅度", ["在原动作基础上做轻微舒展修正", "自然流畅地过渡到目标肢体姿势", "完整准确地执行目标新动作并更新身体重心", "富有动态张力的精准动作重构"]),
          togglePrompt(this, "lockAll", v),
          "四肢解剖结构与手指数量必须完全真实自然"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PATTERN, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 12. 光影布光 (lighting) ====================
  {
    id: "lighting-studio-relight",
    category: "lighting",
    title: "棚拍主光与补光微调",
    titleEn: "Studio Relight & Fill",
    summary: "重新梳理人物面部与身体的受光方向，提升画面立体度与明暗质感。",
    summaryEn: "Sculpt key and fill light direction for crisp studio portrait depth.",
    tags: ["布光", "补光", "灯光", "棚拍", "光影", "拆光"],
    controls: [
      chips("dir", "主光方向", "Key Light Direction", [
        ["left", "左侧 45° 柔光", "Left 45° Soft", "主柔光来自画面左前上方45度，在右侧面颊形成细腻柔和的伦勃朗式立体过渡"],
        ["right", "右侧 45° 柔光", "Right 45° Soft", "主柔光来自画面右前上方45度，在左侧面颊形成柔和立体的明暗层次"],
        ["butterfly", "正上蝴蝶光", "Butterfly Top", "主光位于正前上方柔和洒下，均匀提亮面部三角区、立体凸显鼻梁与锁骨"],
        ["back", "逆光氛围补面", "Backlit + Fill", "强化主体背后逆光发丝发光感，同时用柔和正面反光板均匀补亮人物面部，避免脸黑"]
      ], "left"),
      slider("intensity", "布光塑形强度", "Light Intensity", 60),
      slider("contrast", "明暗反差", "Contrast", 50)
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物及画面进行专业影棚级重新布光与补光优化，消除平淡死光或面部脏影。",
        details: [
          chipPrompt(this, "dir", v),
          levelPhrase(v.intensity, "布光强度", ["轻度柔和补光提亮暗面", "清晰自然的主光塑形与柔和补光平衡", "极具质感的高级商业棚拍布光层次", "强烈戏剧化的影棚大片光影塑形"]),
          levelPhrase(v.contrast, "光比反差", ["柔和低反差高调柔光", "明暗均衡的经典自然光比", "立体通透的中高反差质感", "深邃硬朗的高光比电影光感"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "lighting-rim-light",
    category: "lighting",
    title: "质感轮廓光强化",
    titleEn: "Rim Light Accent",
    summary: "沿发丝、肩颈与服装边缘勾勒通透轮廓光，瞬间把主体从背景中分离出来。",
    summaryEn: "Trace hair, shoulders, and outfit edges with luminous rim lighting for depth.",
    tags: ["轮廓光", "边缘光", "逆光", "分离", "光影"],
    controls: [
      chips("color", "轮廓光色调", "Rim Color", [
        ["warmWhite", "纯净暖白", "Warm White", "沿主体受光边缘勾勒纯净通透的暖白轮廓光，自然高级百搭"],
        ["sunset", "夕阳金橙", "Golden Sunset", "勾勒温暖醉人的金橙色夕阳轮廓光，与发丝透光融合"],
        ["iceBlue", "清冷冰蓝", "Ice Blue", "勾勒锐利通透的清冷冰蓝轮廓光，凸显冷艳或夜景高级感"],
        ["neonPink", "霓虹粉紫", "Neon Magenta", "勾勒迷幻鲜明的霓虹粉紫轮廓光，增强暗夜与赛博氛围"]
      ], "warmWhite"),
      slider("strength", "轮廓光亮度", "Rim Strength", 65),
      slider("wrap", "边缘包裹柔和度", "Light Wrap", 55)
    ],
    build(v) {
      return assemblePrompt({
        task: "为主体人物边缘精准添加高级轮廓光（Rim Light），显著提升主体与背景的空间分离感。",
        details: [
          chipPrompt(this, "color", v),
          levelPhrase(v.strength, "轮廓光强度", ["细腻含蓄的微亮金边", "清晰优雅的发丝与肩臂边缘轮廓光", "明亮通透、层次鲜明的电影级边缘光", "耀眼炫目且具柔和溢光晕染的强逆光轮廓"]),
          levelPhrase(v.wrap, "溢光包裹感", ["利落贴边极少外溢", "自然柔和的边缘包光过渡", "柔和梦幻的微晕染光边包裹", "空气感十足的浪漫漫射光晕"])
        ],
        guardrails: ["轮廓光需严格贴合人物三维结构与主背光逻辑，不破坏面部原有细节。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "lighting-tyndall",
    category: "lighting",
    title: "丁达尔体积光束",
    titleEn: "Volumetric Tyndall Beams",
    summary: "在空间中营造通透神圣的斜射丁达尔光线与微尘空气感，不糊化主体。",
    summaryEn: "Add atmospheric volumetric light rays and subtle dust motes without muddying the subject.",
    tags: ["丁达尔", "体积光", "耶稣光", "光束", "圣光", "光影"],
    controls: [
      chips("dir", "光束方向", "Beam Angle", [
        ["topLeft", "左上斜射", "Top-Left", "数道柔和自然的丁达尔体积光束从画面左上方斜射入空间"],
        ["topRight", "右上斜射", "Top-Right", "数道柔和自然的丁达尔体积光束从画面右上方斜射入空间"],
        ["back", "背后穿透", "Backlight Rays", "光束从人物背后或窗隙/林间穿射而出，形成强烈纵深感"],
        ["top", "顶部倾泻圣光", "Top Down", "柔和神圣的体积光柱从正上方倾泻而下，照亮人物头肩与空气微粒"]
      ], "topLeft"),
      chips("color", "光束色温", "Beam Color", [
        ["sunGold", "暖阳金光", "Warm Gold", "光束呈温暖清透的琥珀暖金色"],
        ["moonBlue", "清冷月青", "Moonlight", "光束呈静谧清冷的月白淡青色"],
        ["pureWhite", "洁净自然白", "Pure White", "光束呈洁净通透的柔和自然日光白"]
      ], "sunGold"),
      slider("density", "光束可见浓度", "Beam Density", 55),
      slider("dust", "空气微尘感", "Dust Motes", 40)
    ],
    build(v) {
      return assemblePrompt({
        task: "在不破坏人物清晰度与原图结构的前提下，为画面空间叠加自然真实的丁达尔体积光束（光柱）效果。",
        details: [
          chipPrompt(this, "dir", v),
          chipPrompt(this, "color", v),
          levelPhrase(v.density, "体积光束浓度", ["若隐若现的极轻柔空气光线", "通透自然、层次柔和的丁达尔光束", "清晰壮观的电影级斜射体积光柱", "极具神圣氛围感的浓郁立体光束"]),
          levelPhrase(v.dust, "光中浮动微尘", ["极少量微不可察的细腻光粒", "在光线穿行处漂浮着细碎轻盈的金色微尘", "清晰的逆光空气尘埃粒子层次", "梦幻丰盈的浮尘星点氛围"]),
          "光束经过人物皮肤与服装边缘时，同步增加细腻一致的受光提亮，严禁让暗部泛白发灰"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "lighting-highlight-recovery",
    category: "lighting",
    title: "高光过曝自然修复",
    titleEn: "Highlight Recovery",
    summary: "拉回面部、白裙或天空死白过曝区域，自然找回肤质、布纹与层次。",
    summaryEn: "Recover blown-out highlights on skin, white garments, or skies with natural texture.",
    tags: ["过曝", "高光", "死白", "修复", "曝光", "拉回"],
    controls: [
      slider("recover", "高光拉回力度", "Recovery Strength", 75),
      textField("zone", "指定过曝区域（留空则全图）", "Target Area (Optional)", {
        placeholder: "例如：额头和鼻尖、白色婚纱裙摆、背景窗户",
        placeholderEn: "e.g. forehead & nose, white dress, bright window",
        suggestions: ["人物面部高光", "白色服装裙摆", "天空与强光背景", "手部与肩头反光"]
      })
    ],
    build(v) {
      const zone = cleanTextVal(v, "zone");
      return assemblePrompt({
        task: `专业修复${zone || "画面中高光过曝死白区域"}，柔和压回高光亮度并真实重建细节纹理，保持其余曝光正常区域不变。`,
        details: [
          levelPhrase(v.recover, "高光找回力度", ["轻度柔化刺眼高光边缘", "自然恢复高光区域的肤质/织物明暗层次", "大幅拉回过曝死白区并重建精细质感与柔和过渡", "极致宽容度般的完整高光细节重构"]),
          "压暗后的高光区域色相必须自然衔接周围，严禁发灰发脏或产生生硬色块边界"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "lighting-cinematic-grade",
    category: "lighting",
    title: "电影感色调重塑",
    titleEn: "Cinematic Color Grade",
    summary: "赋予画面院线电影级色彩关系与胶片影调，同时保护人物肤色通透健康。",
    summaryEn: "Apply cinema-grade color palettes and tonal depth while protecting natural skin tones.",
    tags: ["电影感", "调色", "青橙", "哥特", "胶片", "氛围"],
    controls: [
      chips("look", "电影影调", "Color Look", [
        ["tealOrange", "院线青橙大片", "Teal & Orange", "采用经典电影级青橙配色：暗部与阴影沉静偏青蓝，人物肤色与暖光通透饱满"],
        ["vintage", "复古暖调胶片", "Vintage Film", "采用温暖怀旧的柯达电影胶片色调，高光带柔和暖黄、阴影有细腻电影质感"],
        ["gothic", "暗黑哥特美学", "Dark Gothic", "压低杂色饱和度，强化深邃冷冽的暗部对比与雕塑感高光，凸显神秘暗黑哥特氛围"],
        ["editorial", "高级低饱和灰调", "Editorial Muted", "呈现克制高级的时尚杂志低饱和莫兰迪影调，层次细腻通透"]
      ], "tealOrange"),
      slider("strength", "调色浓度", "Grade Strength", 65),
      slider("grain", "胶片颗粒感", "Film Grain", 25)
    ],
    build(v) {
      return assemblePrompt({
        task: "对整张作品进行电影调色级色彩与影调重塑，提升故事感与高级审美氛围。",
        details: [
          chipPrompt(this, "look", v),
          levelPhrase(v.strength, "影调融合浓度", ["轻度高级色彩润色", "清晰自然且耐看的电影级调色", "鲜明浓郁的院线大片风格色调", "极具视觉冲击力的强风格化电影色彩"]),
          levelPhrase(v.grain, "胶片微颗粒", ["几乎无颗粒保持数码纯净", "细腻克制的35mm电影微颗粒质感", "清晰的复古胶片银盐颗粒感", "浓郁粗犷的经典胶片颗粒纹理"]),
          "调色过程中优先保护人物皮肤健康通透，避免肤色发黄发脏或泛绿"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "lighting-cyberpunk-neon",
    category: "lighting",
    title: "赛博霓虹夜景氛围",
    titleEn: "Cyberpunk Neon Mood",
    summary: "注入冷暖撞色霓虹环境光、湿润反光与暗夜科技层次。",
    summaryEn: "Infuse dual-tone neon rim lights, nocturnal depth, and cyber glow.",
    tags: ["赛博朋克", "霓虹", "夜景", "紫青", "氛围", "撞色"],
    controls: [
      chips("palette", "霓虹撞色", "Neon Palette", [
        ["cyanPink", "赛博青粉紫", "Cyan & Magenta", "以冷冽电子青蓝与魅惑品红紫霓虹构成双色侧逆光，科技感十足"],
        ["redCyan", "港风红青夜", "Red & Teal", "以浓郁霓虹绯红与深邃青绿暗部碰撞，富有复古霓虹都市电影感"],
        ["goldPurple", "暗夜金紫魅影", "Gold & Violet", "以魅惑暗紫环境雾搭配温暖流金霓虹点光，华丽深邃"]
      ], "cyanPink"),
      slider("glow", "霓虹环境光强度", "Neon Strength", 70),
      slider("reflect", "肌肤与材质反光", "Specular Glow", 60)
    ],
    build(v) {
      return assemblePrompt({
        task: "将画面氛围升维为极具层次的赛博霓虹暗夜质感，让人物肌肤、发丝与服饰真实承接双色霓虹光影。",
        details: [
          chipPrompt(this, "palette", v),
          levelPhrase(v.glow, "霓虹氛围强度", ["轻度点缀冷暖边缘色光", "鲜明协调的双色霓虹环境布光与暗夜氛围", "浓郁强烈的赛博都市霓虹光影浸润", "极致炫目、充满未来科幻电影张力的霓虹大片"]),
          levelPhrase(v.reflect, "材质霓虹映照", ["保留自然肤质微映色光", "在金属、皮革、眼镜与发丝边缘呈现通透霓虹高光", "强烈的湿润反射与霓虹光斑散景", "极富镜面科技感的高光映照"]),
          "确保人物面部核心明暗清晰通透，不被花哨色光淹没五官"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "lighting-japanese-airy",
    category: "lighting",
    title: "日系清透空气感",
    titleEn: "Japanese Airy Film",
    summary: "打造清澈明亮、低反差柔和过曝感与青蓝透明感的日系胶片人像。",
    summaryEn: "Bright, airy, low-contrast Japanese film look with delicate pastel highlights.",
    tags: ["日系", "小清新", "空气感", "胶片", "清透", "青春"],
    controls: [
      chips("season", "清透季节感", "Airy Palette", [
        ["summer", "青绿夏日风", "Summer Cyan", "清凉透亮的青蓝高光与清爽浅绿阴影，充满日系夏日青春呼吸感"],
        ["afternoon", "暖阳奶油午后", "Creamy Afternoon", "柔和温润的淡奶油暖阳高光与轻柔低对比影调，治愈温暖"],
        ["winter", "通透初雪冷白", "Winter Clear", "洁净微凉的浅蓝白高调影调，人物肤色白皙清透如雪"]
      ], "summer"),
      slider("airy", "空气清透度", "Airiness", 65),
      slider("soft", "暗部提亮柔和度", "Soft Shadows", 60)
    ],
    build(v) {
      return assemblePrompt({
        task: "将画面影调调整为清爽治愈的日系空气感胶片风格，画面明快轻盈、通透自然。",
        details: [
          chipPrompt(this, "season", v),
          levelPhrase(v.airy, "清透明亮感", ["轻度提亮增加清爽感", "明亮轻盈、高光通透的经典日系写真质感", "极具空气感与青春通透度的日系杂志大片", "极致柔亮洁净的高调清透写意"]),
          levelPhrase(v.soft, "低反差柔化", ["保留自然立体对比", "柔和提亮暗部消除厚重死黑", "轻柔细腻的日系胶片低反差层次", "极度轻盈柔和的梦幻高调影调"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "lighting-lens-flare",
    category: "lighting",
    title: "镜头光晕与黑柔辉光",
    titleEn: "Lens Flare & Mist Glow",
    summary: "模拟真实黑柔滤镜、电影变形宽银幕拉丝光或温暖逆光镜头光晕。",
    summaryEn: "Add authentic Black Pro-Mist bloom, anamorphic streaks, or warm backlit lens flare.",
    tags: ["光晕", "炫光", "黑柔", "辉光", "拉丝", "镜头"],
    controls: [
      chips("type", "光学效果", "Optical Effect", [
        ["mist", "黑柔滤镜微光", "Black Mist Glow", "模拟1/4黑柔滤镜光学特性，高光边缘自然散发出细腻柔和的奶油光晕，暗部保持扎实"],
        ["sunFlare", "温暖逆光光斑", "Warm Sun Flare", "在画面逆光侧融入真实多片镀膜镜头光晕与通透柔和光雾"],
        ["anamorphic", "电影宽银幕蓝丝", "Anamorphic Streak", "在点状强光源处生成克制高级的水平电影宽银幕蓝色拉丝眩光"]
      ], "mist"),
      slider("strength", "光学效果强度", "Effect Strength", 50)
    ],
    build(v) {
      return assemblePrompt({
        task: "为画面叠加真实自然的电影镜头光学特效，提升光影浪漫感与高光层次。",
        details: [
          chipPrompt(this, "type", v),
          levelPhrase(v.strength, "光学强度", ["极克制细腻的微弱光晕", "优雅自然、恰到好处的电影镜片光效", "清晰浪漫的氛围感光学辉光与光斑", "浓郁梦幻的强逆光电影视觉光晕"]),
          "镜头光效需严格避开遮挡眼睛清晰度，避免整图发灰掉对比"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },

  // ==================== 13. 背景场景 (background) ====================
  {
    id: "bg-natural-bokeh",
    category: "background",
    title: "背景虚化与奶油景深",
    titleEn: "Natural Bokeh Depth",
    summary: "模拟大光圈定焦镜头焦外虚化与柔和光斑，同时严保人物与发丝清晰锐利。",
    summaryEn: "Simulate creamy fast-prime shallow depth of field while keeping subject edges razor sharp.",
    tags: ["虚化", "景深", "大光圈", "光斑", "焦外", "背景"],
    controls: [
      slider("blur", "焦外虚化强度", "Bokeh Strength", 65),
      slider("bokehBalls", "光斑圆润度", "Bokeh Highlights", 55),
      toggle("keepHair", "严保发丝与前景透视", "Lock Hair & Ground", true, "虚化强度必须严格遵循真实空间由近到远渐进过渡，脚下近景地面保持清晰，人物边缘与细碎发丝锐利无白边")
    ],
    build(v) {
      return assemblePrompt({
        task: "模拟85mm f/1.2大光圈人像镜头效果，对中远景背景进行真实自然的渐进式光学虚化。",
        details: [
          levelPhrase(v.blur, "焦外虚化程度", ["轻微柔化杂乱背景（约f/2.8）", "自然柔和的奶油焦外虚化（约f/1.8）", "浓郁顺滑的大光圈浅景深主体极度突出（约f/1.2）", "极致柔化融化的梦幻浅景深"]),
          levelPhrase(v.bokehBalls, "背景散景光斑", ["保持原有背景亮度微柔", "将远处点光源自然化为柔和圆润的焦外光斑", "清晰通透的柔美圆形奶油光斑层次", "璀璨浪漫的大面积电影级散景光球"]),
          togglePrompt(this, "keepHair", v)
        ],
        guardrails: ["严禁改变背景内容本身及人物清晰度。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "bg-outpaint-extend",
    category: "background",
    title: "背景无缝自然延展",
    titleEn: "Seamless Scene Extend",
    summary: "保持主体与原有透视不变，智能补齐拥挤边缘或自然延展空间环境。",
    summaryEn: "Seamlessly extend cramped edges while matching lighting, perspective, and grain.",
    tags: ["扩充", "扩图", "延展", "构图", "背景"],
    controls: [
      slider("coherence", "环境延展一致性", "Coherence", 85),
      textField("hint", "延展环境补充（可选）", "Extension Hint (Optional)", {
        placeholder: "例如：延续木质走廊与暖光灯笼、补全天空云层",
        placeholderEn: "e.g. continue wooden corridor, extend soft clouds",
        suggestions: ["延续原建筑透视", "自然延展天空与树冠", "补全柔和摄影棚背景", "延续地面与环境光影"]
      })
    ],
    build(v) {
      const hint = cleanTextVal(v, "hint");
      return assemblePrompt({
        task: "在严格锁定原图主体人物与核心区域不变的前提下，顺应原始透视灭点、景深与光影自然延展周边背景环境。",
        details: [
          levelPhrase(v.coherence, "无缝延展匹配", ["自由补齐外围空间", "精准延续原图色调、线条透视与材质逻辑", "高度一致的景深虚化、光学畸变与暗角衔接", "完全无拼接痕迹的原相机广角原生感"]),
          hint ? `延展方向参考：${hint}` : "根据原图边缘已有的建筑、植被、地面或棚拍布景自然推理延展"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "bg-air-perspective",
    category: "background",
    title: "背景空气透视层次",
    titleEn: "Atmospheric Depth Haze",
    summary: "按空间远近为中远景加入细腻薄雾与空气衰减，拉开宏大纵深层次。",
    summaryEn: "Add spatial distance haze to separate foreground subject from distant background.",
    tags: ["空气透视", "层次", "空间感", "薄雾", "纵深", "背景"],
    controls: [
      slider("depth", "空气透视浓度", "Haze Depth", 55),
      chips("tone", "空气氛围色", "Atmosphere Tone", [
        ["match", "自动匹配原环境", "Auto Match", "薄雾色温自动取自原图天空与环境主光，自然克制"],
        ["coolMist", "清冷蓝白薄雾", "Cool Mist", "中远景融入清透微凉的淡蓝白空气雾感，空灵深邃"],
        ["warmSun", "暖阳金色微雾", "Warm Golden", "中远景弥漫柔和温暖的日落金橙空气漫射光，浪漫通透"],
        ["noir", "暗夜深邃微雾", "Noir Mist", "压低远景反差并融入静谧深蓝暗夜空气雾，电影感强烈"]
      ], "match")
    ],
    build(v) {
      return assemblePrompt({
        task: "为主体背后的中景与远景添加符合光学衰减规律的空气透视层次，显著增强画面纵深立体感。",
        details: [
          chipPrompt(this, "tone", v),
          levelPhrase(v.depth, "空间空气感强度", ["极轻柔的远景对比衰减", "自然清晰的前中远三层空间空气透视分离", "浓郁富有诗意与电影纵深感的层次雾气", "极具宏大史诗感与梦幻氛围的深远空气透视"]),
          "人物主体与近景前景保持清晰通透、反差扎实，绝不蒙灰发白"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "bg-clean-studio",
    category: "background",
    title: "无影棚与纯棚精修",
    titleEn: "Clean Studio Backdrop",
    summary: "清除白棚/灰棚接缝、灯架穿帮、地面鞋印与杂色，保留真实脚底接触影。",
    summaryEn: "Clean studio seams, stands, and scuffs while preserving natural contact shadows.",
    tags: ["白棚", "无影棚", "棚拍", "纯色", "去脚印", "背景"],
    controls: [
      chips("backdrop", "影棚底色", "Backdrop Color", [
        ["keep", "保持原棚底色", "Keep Original", "保持原摄影棚背景色基调，彻底洁净墙面与地面"],
        ["white", "纯净高调白棚", "Pure White", "整理为干净明亮、过渡均匀的商业级无影白棚"],
        ["gray", "高级中性灰棚", "Studio Gray", "整理为极具时尚杂志质感的高级渐变中性灰无影棚"],
        ["dark", "深邃质感暗棚", "Dark Studio", "整理为沉稳深邃的暗调棚拍背景，衬托主体光影立体感"]
      ], "keep"),
      slider("clean", "接缝与地面洁净度", "Cleanliness", 85),
      toggle("keepShadow", "保留脚底自然接触阴影", "Keep Ground Shadow", true, "完整保留人物脚底与道具落地的真实柔和接触阴影，绝不显得悬空抠图")
    ],
    build(v) {
      return assemblePrompt({
        task: "对摄影棚背景进行专业商业级洁净精修，去除背景纸接缝、褶皱、地面鞋印脏污与边缘穿帮灯架。",
        details: [
          chipPrompt(this, "backdrop", v),
          levelPhrase(v.clean, "无影棚洁净度", ["清理明显污渍与穿帮边缘", "平滑墙地转折过渡并清除所有鞋印杂痕", "呈现极其匀净柔顺的商业无影棚弧面光影渐变", "完美无瑕的广告大片级纯棚空间"]),
          togglePrompt(this, "keepShadow", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "bg-scene-replace",
    category: "background",
    title: "实景氛围智能换背景",
    titleEn: "Smart Scene Replacement",
    summary: "将杂乱场照背景替换为指定精美实景，并自动重算主体边缘光与地面接触影。",
    summaryEn: "Replace cluttered backgrounds with custom scenes with matched edge light and shadows.",
    tags: ["换背景", "场照", "实景", "合成", "场景", "背景"],
    controls: [
      textField("scene", "目标背景场景", "Target Scene", {
        placeholder: "例如：春日落樱古风庭院、雨夜霓虹东京街头、欧式哥特古堡大厅",
        placeholderEn: "e.g. cherry blossom courtyard, rainy neon street, gothic castle hall",
        suggestions: ["春日樱花古风庭院", "雨夜霓虹都市街角", "欧式阳光花房咖啡厅", "幽暗神圣古堡大教堂", "黄昏海岸线与晚霞"]
      }),
      chips("lightMatch", "光影融合策略", "Lighting Match", [
        ["matchSubject", "背景顺应人物原光", "Match Subject", "新背景的主光源方向、色温与透视机位严格顺应原人物受光逻辑"],
        ["relight", "人物融入新场景光", "Relight Subject", "在保留人物清晰五官前提下，为发丝与服装边缘叠加新环境的真实环境溢光与色调"]
      ], "relight"),
      slider("bokeh", "新背景景深虚化", "Scene Bokeh", 60),
      toggle("contact", "生成真实地面投影与透视", "Real Ground Contact", true, "精准匹配机位视角与地平线高度，并在脚底/接触面生成自然真实的投影与环境反光")
    ],
    build(v) {
      const scene = cleanTextVal(v, "scene") || "质感高级、光影柔和且与人物穿搭高度契合的电影级实景环境";
      return assemblePrompt({
        task: `严格保留前景人物与服装完整不变，将原有背景无缝替换为全新真实场景：${scene}。`,
        details: [
          chipPrompt(this, "lightMatch", v),
          levelPhrase(v.bokeh, "背景景深虚化", ["较清晰的广角环境细节", "自然舒服的人像浅景深虚化", "柔和突出主体的奶油大光圈景深", "梦幻柔化的极浅景深"]),
          togglePrompt(this, "contact", v),
          "发丝、半透明薄纱与复杂边缘必须干净自然融图，严禁残留原背景色边或抠图白边"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "bg-sky-replace",
    category: "background",
    title: "质感换天与云层氛围",
    titleEn: "Sky Replacement",
    summary: "将惨白过曝天空替换为通透蓝天、火烧晚霞、漫天星河或戏剧风云，并联动环境光。",
    summaryEn: "Swap dull blown skies for crisp clouds, sunset glow, starry night, or storm drama.",
    tags: ["换天", "天空", "晚霞", "蓝天", "星空", "云层"],
    controls: [
      chips("sky", "目标天空", "Sky Mood", [
        ["blueCloud", "晴朗通透蓝天白云", "Crisp Blue Sky", "替换为澄澈通透的蔚蓝晴空与层次立体饱满的洁白积云"],
        ["sunset", "橘粉火烧云晚霞", "Sunset Glow", "替换为浪漫绚丽的金橘与玫粉渐变晚霞云层，天际线散落柔和余晖"],
        ["starry", "璀璨银河夜空", "Starry Milky Way", "替换为深邃清澈的暗蓝星河与繁星夜空，梦幻静谧"],
        ["storm", "史诗暗涌风暴云", "Dramatic Storm", "替换为厚重富有张力的低沉风暴积云与破云微光，电影史诗感强烈"]
      ], "blueCloud"),
      slider("envSync", "环境光影联动", "Ambient Sync", 55)
    ],
    build(v) {
      return assemblePrompt({
        task: "无痕替换画面中的天空区域，精准处理发丝、树梢与建筑边缘的透空过渡。",
        details: [
          chipPrompt(this, "sky", v),
          levelPhrase(v.envSync, "环境色温联动", ["仅替换天空几乎不改前景", "柔和微调远处建筑与人物边缘反光以匹配新天空色调", "自然统一的整体环境色温与水面/金属天空倒影联动", "完全沉浸一致的新天光整体氛围重塑"])
        ],
        guardrails: ["严禁改动人物五官、构图与地面主体建筑结构。", GUARDRAIL_IDENTITY, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "bg-poetic-style",
    category: "background",
    title: "国风水墨与意境氛围",
    titleEn: "Poetic Ink-Wash Scene",
    summary: "为汉服或古风人像营造留白水墨、烟雨江南、竹林薄雾等东方写意背景。",
    summaryEn: "Blend traditional ink-wash, misty bamboo, or poetic Eastern ambiance into backgrounds.",
    tags: ["国风", "水墨", "古风", "意境", "竹林", "汉服"],
    controls: [
      chips("scene", "东方意境", "Poetic Theme", [
        ["ink", "留白写意水墨", "Ink Wash", "背景化为高级留白宣纸质感与淡雅晕染远山松枝水墨，实景人物与东方写意自然相融"],
        ["bamboo", "烟雨竹林薄雾", "Misty Bamboo", "背景呈现清幽苍翠的江南竹林与缭绕清雾，疏密有致、静谧出尘"],
        ["courtyard", "新春古韵庭院", "Classic Courtyard", "背景呈现朱红雕花木窗、暖黄宫灯与微雪/落花的典雅中式庭院"],
        ["rainAlley", "江南烟雨青巷", "Rainy Alley", "背景呈现青瓦白墙、湿润石板路与朦胧灯火的烟雨古巷"]
      ], "ink"),
      slider("blend", "意境融合强度", "Blend Strength", 65)
    ],
    build(v) {
      return assemblePrompt({
        task: "在保持人物写实精致与五官清晰的前提下，为画面注入极具高级审美的东方国风意境背景与氛围光影。",
        details: [
          chipPrompt(this, "scene", v),
          levelPhrase(v.blend, "意境融合度", ["在原背景上融入轻微东方留白与淡雾", "清晰优雅的国风实景/水墨背景融合与色调呼应", "极具诗画意境的东方美学艺术大片", "极致空灵脱俗的顶级国风视觉意境"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 14. 武器特效 (weapon) ====================
  {
    id: "weapon-cold-realism",
    category: "weapon",
    title: "冷兵器写实金属化",
    titleEn: "Realistic Cold Weapon",
    summary: "将泡沫或木质刀剑枪戟升级为寒光凛冽的真实锻造精钢，凸显刃口锋芒。",
    summaryEn: "Upgrade prop blades into forged cold steel with razor-sharp edge highlights.",
    tags: ["武器", "冷兵器", "刀剑", "刃口", "锋利", "长枪"],
    controls: [
      slider("edge", "刃口寒光锋利度", "Blade Sharpness", 80),
      slider("forge", "锻造钢纹质感", "Forged Steel", 70),
      toggle("lockGrip", "锁定握持手势与比例", "Lock Grip & Size", true, "严格保持人物手部握姿、手指遮挡关系以及武器长度造型不变")
    ],
    build(v) {
      return assemblePrompt({
        task: "将人物手持或佩戴的冷兵器道具升级为真实冷冽的锻造精钢武器，消除玩具塑料感与钝厚边缘。",
        details: [
          levelPhrase(v.edge, "刃口锋芒", ["微锐化刃线高光", "呈现清晰寒冽的金属开刃反射与笔直刃线", "极度锋利逼人、寒光四射的冷兵器精钢刀锋", "微距级吹毛断发般的凛冽冷刃反光"]),
          levelPhrase(v.forge, "锻造材质细节", ["清理表面涂装颗粒", "赋予细腻拉丝精钢纹理、精致护手金属雕花与真皮缠柄质感", "真实大马士革/精锻钢纹层次与厚重金属压迫感", "电影大片级极致厚重的实体古法锻造兵器"]),
          togglePrompt(this, "lockGrip", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "weapon-enchant-glow",
    category: "weapon",
    title: "武器附魔与能量发光",
    titleEn: "Enchanted Weapon Glow",
    summary: "为刀刃、法杖或符文注入流动能量光效，并同步在人物衣领与脸侧投射真实反光。",
    summaryEn: "Infuse weapons with glowing runes and energy with realistic bounce light on the subject.",
    tags: ["武器发光", "附魔", "法杖", "符文", "能量", "亮晶晶"],
    controls: [
      chips("color", "能量色系", "Energy Color", [
        ["iceBlue", "苍蓝灵光", "Arcane Blue", "散发清冽高能的苍蓝电光与流转符文微光"],
        ["flameRed", "炽焰赤红", "Blazing Red", "涌动灼热耀眼的赤红熔岩光晕与火星光点"],
        ["holyGold", "圣洁鎏金", "Holy Gold", "散发庄严璀璨的圣洁金光与细碎金色光尘"],
        ["voidPurple", "幽紫暗能", "Void Violet", "萦绕神秘深邃的幽紫魔力光焰与暗影能量流"],
        ["jadeGreen", "翠绿灵韵", "Jade Spirit", "流转清透灵动的翡翠青绿仙侠灵光"]
      ], "iceBlue"),
      slider("glow", "附魔发光亮度", "Glow Intensity", 70),
      textField("part", "指定发光部位（可选）", "Target Part (Optional)", {
        placeholder: "例如：刀刃符文、法杖顶端宝石、弓弦",
        placeholderEn: "e.g. blade runes, staff crystal, bowstring",
        suggestions: ["整条刀锋刃口", "武器铭文刻槽", "法杖顶端晶石", "双持武器全刃"]
      })
    ],
    build(v) {
      const part = cleanTextVal(v, "part");
      return assemblePrompt({
        task: `为人物武器的${part || "核心刃口或能量部位"}施加真实电影级附魔发光效果，能量光与周围空间真实交互。`,
        details: [
          chipPrompt(this, "color", v),
          levelPhrase(v.glow, "附魔光强", ["克制内敛的微弱符文发光", "清晰耀眼的能量流光与柔和外溢光晕", "高能璀璨的炽盛武器附魔与浮游光粒", "震撼全场的史诗级觉醒耀眼圣光"]),
          "武器发出的光色必须自然映照在邻近手指、袖口、衣领及人物面颊暗部，形成真实物理环境反光"
        ],
        guardrails: ["保持武器原始外形结构与人物五官清晰不变。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "weapon-sword-aura",
    category: "weapon",
    title: "凌厉剑气与斩击光弧",
    titleEn: "Sword Slash Aura",
    summary: "顺应武器挥动走势生成锐利动感的剑气斩光与飞溅能量粒子。",
    summaryEn: "Generate dynamic energy slash arcs and trailing sparks aligned with weapon motion.",
    tags: ["剑气", "斩击", "刀光", "挥砍", "特效", "武器"],
    controls: [
      chips("color", "剑气色系", "Aura Color", [
        ["cyan", "寒霜青蓝", "Frost Cyan", "凌厉通透的冰蓝与白炽中心斩击剑气光弧"],
        ["crimson", "烈焰绯红", "Crimson Flame", "炽热凌厉的赤红金边烈焰斩击刀光"],
        ["gold", "霸气暗金", "Imperial Gold", "华贵凛冽的流金与星芒拖尾剑气"],
        ["ink", "水墨黑金", "Ink Black-Gold", "极具国风视觉张力的浓墨飞白交织金丝剑气"]
      ], "cyan"),
      slider("tension", "剑气张力幅度", "Arc Tension", 70),
      slider("sparks", "粒子飞溅密度", "Sparks Density", 55)
    ],
    build(v) {
      return assemblePrompt({
        task: "顺应武器朝向与人物动势，在画面中渲染凌厉通透的电影级剑气光弧与动态拖尾。",
        details: [
          chipPrompt(this, "color", v),
          levelPhrase(v.tension, "光弧张力", ["贴近刃口的细腻灵动气浪", "流畅凌厉、速度感鲜明的半月形剑气光弧", "气势磅礴、贯穿画面纵深的强劲斩击光带", "极具动漫电影终结技震撼力的巨大破空剑气"]),
          levelPhrase(v.sparks, "能量碎粒", ["少量细微星点", "沿剑气尾迹自然飞散的流光碎粒与微风气浪", "密集璀璨的能量火星与动态速度模糊粒子", "满屏跃动的爆发级高能光粒飞溅"]),
          "光弧边缘呈半透明渐隐并带合理动态模糊，严格避开遮挡人物面部五官"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "weapon-muzzle-flash",
    category: "weapon",
    title: "枪口焰与硝烟抛壳",
    titleEn: "Muzzle Flash & Smoke",
    summary: "为枪械道具添加逼真射击火光、炽热硝烟与动态抛壳，同步照亮脸颊与枪身。",
    summaryEn: "Add realistic gunfire muzzle flash, hot smoke, brass eject, and interactive lighting.",
    tags: ["枪焰", "枪械", "抛壳", "硝烟", "射击", "武器"],
    controls: [
      slider("flash", "枪口焰亮度", "Muzzle Flash", 75),
      slider("smoke", "硝烟弥散度", "Gun Smoke", 60),
      toggle("shell", "添加动态黄铜抛壳", "Ejecting Shell", true, "在抛壳窗旁加入一颗带轻微动态模糊的炽热飞出黄铜弹壳"),
      toggle("relight", "火光同步照亮主体", "Interactive Relight", true, "暖橙色枪口强光真实照亮枪管金属、手指、衣领及人物面颊朝向枪口一侧")
    ],
    build(v) {
      return assemblePrompt({
        task: "为人物手持的枪械道具渲染好莱坞动作电影级实拍射击瞬间：炙热枪口火光与缭绕硝烟。",
        details: [
          levelPhrase(v.flash, "枪口火光", ["克制的瞬发火星微光", "逼真锐利的星芒状炽白核心暖橙枪口焰", "炽烈耀眼、带有火花飞溅的高能射击火球", "极具震撼力的爆裂级电影动作大片枪口火浪"]),
          levelPhrase(v.smoke, "枪口硝烟", ["一缕轻淡余烟", "随枪口喷涌翻滚的半透明炽热白灰硝烟", "浓郁有层次的动态气浪烟团与火星", "氛围感拉满的弥漫战场硝烟"]),
          togglePrompt(this, "shell", v),
          togglePrompt(this, "relight", v)
        ],
        guardrails: ["严格保持枪械形态结构、人物姿态与面部清晰可辨。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },

  // ==================== 15. 去杂清理 (cleanup) ====================
  {
    id: "cleanup-crowd-clutter",
    category: "cleanup",
    title: "场照路人与杂物一键清理",
    titleEn: "Crowd & Clutter Clean",
    summary: "智能抹除漫展或外景背景里的路人、垃圾桶、警示牌与杂乱背包。",
    summaryEn: "Remove background bystanders, trash bins, signs, and clutter seamlessly.",
    tags: ["去杂物", "路人", "场照", "漫展", "清理", "瑕疵"],
    controls: [
      slider("strength", "环境净化彻底度", "Clean Strength", 85),
      textField("focus", "重点指定清理项（可选）", "Specific Targets (Optional)", {
        placeholder: "例如：背后路人、红白警戒线、塑料袋、反光指示牌",
        placeholderEn: "e.g. people behind, cones, bags, exit signs",
        suggestions: ["背景路人与游客", "垃圾桶与杂物袋", "警示牌与指示牌", "电线与施工围挡"]
      }),
      toggle("keepSubject", "绝对保护前景主体人物", "Lock Foreground Subject", true, "严禁改动人物本身、服饰道具及手持物品，仅净化背景干扰杂物并按原透视无痕补全环境")
    ],
    build(v) {
      const focus = cleanTextVal(v, "focus");
      return assemblePrompt({
        task: `专业清理外景或场照中的背景干扰杂物${focus ? `（重点移除：${focus}）` : "（包括闯入的路人、背包、垃圾桶、杂乱线缆、警示牌与地面纸屑）"}，使画面干净聚焦主体。`,
        details: [
          levelPhrase(v.strength, "画面洁净度", ["移除最抢眼的明显路人/杂物", "全面清理背景干扰物并自然补全建筑与地面纹理", "彻底净化整片背景环境，透视与光影无缝衔接", "商业大片级一尘不染的纯净环境"]),
          togglePrompt(this, "keepSubject", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "cleanup-precision-erase",
    category: "cleanup",
    title: "指定对象精准擦除",
    titleEn: "Precision Object Eraser",
    summary: "输入任意想要擦除的物体名称，按原图纹理与光影无痕修补原位。",
    summaryEn: "Remove any named object cleanly with matched background reconstruction.",
    tags: ["擦除", "移除", "消除", "去除", "杂物", "修复"],
    controls: [
      textField("target", "需要擦除的对象", "Object to Remove", {
        placeholder: "例如：头顶电线、背后支架、胸前麦夹、桌面水杯",
        placeholderEn: "e.g. overhead wires, light stand, clip-on mic, cup",
        suggestions: ["灯架与反光板", "空中电线电缆", "多余支架与贴纸", "桌面杂物水瓶"]
      }),
      slider("blend", "边缘纹理融合度", "Seamless Infill", 90)
    ],
    build(v) {
      const target = cleanTextVal(v, "target") || "画面中影响构图美感的穿帮杂物与多余异物";
      return assemblePrompt({
        task: `将画面中指定的“${target}”彻底无痕擦除，并依据周边真实结构、光线与材质完美重建被遮挡的区域。`,
        details: [
          levelPhrase(v.blend, "无痕修补精度", ["基础覆盖擦除", "自然延续周边线条透视与材质纹理", "高精度无痕修补，光影阴影与颗粒完全一致", "像素级无缝原生还原，毫无涂抹糊块痕迹"])
        ],
        guardrails: ["只移除指定目标，其余未提及的一切人物、服饰与场景元素严禁改变。", GUARDRAIL_IDENTITY, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "cleanup-watermark-text",
    category: "cleanup",
    title: "去水印与杂乱文字",
    titleEn: "Watermark & Text Clean",
    summary: "无痕去除角落水印、日期戳、广告招牌文字与玻璃贴纸，保留原图清晰度。",
    summaryEn: "Cleanly erase corner watermarks, date stamps, and distracting signage text.",
    tags: ["去水印", "文字", "招牌", "日期", "清理"],
    controls: [
      slider("restore", "底层纹理还原度", "Texture Rebuild", 85),
      textField("target", "指定文字/标志（留空则自动识别）", "Specific Text (Optional)", {
        placeholder: "例如：右下角日期、背景霓虹广告字、玻璃安全出口标志",
        placeholderEn: "e.g. corner timestamp, background sign text",
        suggestions: ["画面角落水印", "背景广告牌文字", "安全出口指示字", "时间戳与边框字"]
      })
    ],
    build(v) {
      const target = cleanTextVal(v, "target");
      return assemblePrompt({
        task: `干净移除画面中的${target || "干扰水印、角落时间戳、杂乱招牌文字与贴纸标识"}，完整还原文字下方的原始肌理与色彩。`,
        details: [
          levelPhrase(v.restore, "底层细节还原", ["温和去除明显印记", "精准重建文字下方材质、线条与自然明暗", "彻底清除且毫无半透明残留与涂抹模糊", "完全原生无痕的洁净画面"])
        ],
        guardrails: ["严禁误伤人物五官、服装本身应有的设计徽章及整体画质。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "cleanup-stray-lint",
    category: "cleanup",
    title: "碎发与衣面线头清理",
    titleEn: "Stray Hair & Lint Clean",
    summary: "精准清理飘在脸颊的杂乱细发以及深色服装上显眼的灰尘、毛屑与线头。",
    summaryEn: "Remove stray hairs across the face and visible lint, dust, or threads on clothes.",
    tags: ["碎发", "线头", "毛屑", "灰尘", "干净", "细节"],
    controls: [
      slider("strayHair", "面部与肩部碎发清理", "Stray Hair Clean", 75),
      slider("lint", "衣面灰尘线头清理", "Fabric Lint Clean", 85)
    ],
    build(v) {
      return assemblePrompt({
        task: "对特写或半身人像进行细节洁净精修，去除影响精致度的零散碎发与服装毛屑灰尘。",
        details: [
          levelPhrase(v.strayHair, "杂乱碎发清理", ["只清除横跨眼睛鼻梁的碎发", "干净去除粘附在面颊、嘴唇与锁骨上的零散碎发", "彻底清理面部及轮廓外凌乱飞发同时保留自然发丝边缘", "极致清爽干净的杂志封面级发丝轮廓"]),
          levelPhrase(v.lint, "服装毛屑清理", ["清除最显眼的白色浮尘", "全面清理深色衣料上的毛屑、宠物毛、皮屑与突出线头", "使整件服装洁净清爽如全新成衣", "微距级纤尘不染的完美衣面"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PATTERN, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "cleanup-floor-blemish",
    category: "cleanup",
    title: "地面杂物与瑕疵清理",
    titleEn: "Floor & Surface Clean",
    summary: "清理地面落叶垃圾、脏污鞋印、杂乱水渍与杂乱反光，保留真实落地投影。",
    summaryEn: "Clean floor debris, scuff marks, and stains while keeping natural cast shadows.",
    tags: ["地面", "鞋印", "脏污", "垃圾", "清理"],
    controls: [
      slider("clean", "地面洁净度", "Floor Cleanliness", 80),
      toggle("keepShadow", "完整保留脚底真实投影", "Keep Ground Shadows", true, "清理地面污渍时完整保留人物与道具在地面上的自然投影与正常质感倒影")
    ],
    build(v) {
      return assemblePrompt({
        task: "精修画面地面区域，清除地面烟头、纸屑、脏乱泥印、胶带残留与难看斑渍。",
        details: [
          levelPhrase(v.clean, "地面净化度", ["清理明显垃圾异物", "干净清除地面杂物与脏污痕迹，保留自然材质肌理", "使地砖、木地板或街面整洁清爽有质感", "商业大片级洁净舒展的完美地面"]),
          togglePrompt(this, "keepShadow", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },

  // ==================== 16. 特效氛围 (effects) ====================
  {
    id: "fx-fire-embers",
    category: "effects",
    title: "烈焰环绕与余烬火星",
    titleEn: "Fire & Embers VFX",
    summary: "添加真实物理动态火焰或飘浮火星余烬，并在人物边缘真实投射暖橙火光。",
    summaryEn: "Add realistic swirling flames or glowing embers with warm interactive rim light.",
    tags: ["火焰", "火星", "余烬", "火特效", "特效", "燃烧"],
    controls: [
      chips("mode", "火焰形态", "Flame Style", [
        ["embers", "飘浮炽热余烬", "Floating Embers", "在前景与背景空间中飘散错落有致的炽热橙红火星与余烬光点，前景带柔和动态虚化"],
        ["surround", "周身环绕流焰", "Swirling Flames", "在人物身侧与背景环绕流动的真实电影级烈焰气浪，层次通透不遮挡五官"],
        ["hand", "掌心/武器燃焰", "Focused Flame", "在手掌或武器周围升腾凝聚的炽烈跃动火舌，视觉焦点集中"]
      ], "embers"),
      slider("density", "火焰/火星密度", "Density", 60),
      slider("relight", "暖光映照强度", "Fire Relight", 65)
    ],
    build(v) {
      return assemblePrompt({
        task: "为画面叠加高真实度的电影特效火焰或炽热火星，与原图景深及光影深度融为一体。",
        details: [
          chipPrompt(this, "mode", v),
          levelPhrase(v.density, "特效浓度", ["克制点缀少量星火", "丰富有层次、前中后景错落的立体火效", "炽盛华丽的强氛围火焰与飞舞火星", "震撼史诗级熊熊火海与满屏余烬"]),
          levelPhrase(v.relight, "火光环境映照", ["微弱暖色边缘反光", "在人物发丝、面部轮廓与衣褶上自然投射温暖橘红火光", "鲜明立体的炽热暖光受光面与强烈明暗张力", "沉浸感十足的烈焰映照电影光影"])
        ],
        guardrails: ["严禁火焰遮挡模糊人物五官，火焰需具真实透明层次绝不生硬贴图。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "fx-frost-ice",
    category: "effects",
    title: "冰霜结晶与寒气特效",
    titleEn: "Frost & Ice VFX",
    summary: "营造清冽冰晶碎片、缭绕寒气白雾与通透冰蓝冷光氛围。",
    summaryEn: "Add crystalline ice shards, swirling frost mist, and crisp cyan rim light.",
    tags: ["冰霜", "冰晶", "冰雪", "寒气", "冷光", "特效"],
    controls: [
      slider("crystals", "冰晶碎片密度", "Ice Shards", 60),
      slider("mist", "寒气冷雾氛围", "Cold Mist", 55),
      toggle("rim", "主体叠加冰蓝冷光", "Icy Rim Light", true, "在发丝与服饰外缘增添清冷通透的冰蓝冷反光，强化冰雪环境真实感")
    ],
    build(v) {
      return assemblePrompt({
        task: "为画面注入清冽梦幻的电影级冰霜特效，呈现通透晶莹的冰晶与流动寒雾。",
        details: [
          levelPhrase(v.crystals, "冰晶颗粒与碎片", ["点缀细碎晶莹雪粒与微光冰尘", "在人物周身悬浮通透立体的细碎冰晶与霜花折射光", "清晰锐利、前景虚化的多层次璀璨冰棱碎片", "极具冰雪女王气场的华丽晶莹冰晶风暴"]),
          levelPhrase(v.mist, "流动寒气薄雾", ["贴地或周身一丝轻冷白气", "柔和流动的半透明清冷寒雾", "浓郁迷蒙的冰原寒气层次", "极具史诗氛围的翻涌极寒霜雾"]),
          togglePrompt(this, "rim", v)
        ],
        guardrails: ["保持人物面部清澈透亮，冰晶折射与景深需匹配原镜头焦段。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "fx-lightning-arcs",
    category: "effects",
    title: "雷电电弧与能量场",
    titleEn: "Lightning & Arc VFX",
    summary: "渲染高能分叉闪电电弧、强电高光与空气电离辉光。",
    summaryEn: "Render branching electric arcs with ionized glow and crisp interactive highlights.",
    tags: ["雷电", "闪电", "电弧", "雷霆", "特效", "能量"],
    controls: [
      chips("color", "电弧色系", "Arc Color", [
        ["blueWhite", "高能蓝白电弧", "Electric Blue", "白炽核心裹挟电光青蓝的高压分叉雷电电弧"],
        ["purple", "暗夜紫雷", "Violet Thunder", "炽白核心搭配神秘深邃紫罗兰辉光的雷霆电弧"],
        ["crimson", "绯红黑雷", "Crimson Arc", "猩红高能电弧交织凌厉电光，气场极强"]
      ], "blueWhite"),
      slider("density", "电弧能量密度", "Arc Density", 60),
      slider("glow", "强电反光联动", "Electric Relight", 65)
    ],
    build(v) {
      return assemblePrompt({
        task: "在人物周身或道具周边渲染高真实度的影视级分叉雷电电弧特效。",
        details: [
          chipPrompt(this, "color", v),
          levelPhrase(v.density, "电弧密度", ["几缕细小跃动的电流丝", "绕身流转、粗细错落的凌厉分叉电弧与细微电火花", "能量澎湃的多道高能闪电链与强电离光环", "震撼全场的狂暴雷霆风暴与高能电弧交织"]),
          levelPhrase(v.glow, "环境强电反光", ["边缘轻度电光泛亮", "在发丝、金属配饰与面部侧缘投射清晰锐利的瞬时电光反光", "高反差冷峻的闪电照明质感", "极具电影视觉爆发力的强电照亮效果"])
        ],
        guardrails: ["电弧自然绕行人物与武器，绝不遮挡模糊五官。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "fx-falling-petals",
    category: "effects",
    title: "樱花花瓣与落叶飘散",
    titleEn: "Falling Petals & Leaves",
    summary: "加入带前景虚化与飘动轨迹的樱花瓣、红枫、羽毛或飘雪，瞬间提升唯美氛围。",
    summaryEn: "Scatter depth-aware cherry petals, autumn leaves, feathers, or snow across the frame.",
    tags: ["樱花", "花瓣", "落叶", "羽毛", "下雪", "飘落", "氛围"],
    controls: [
      chips("elem", "飘落元素", "Falling Element", [
        ["sakura", "粉色樱花瓣", "Cherry Petals", "轻盈柔粉的樱花花瓣随微风旋转飘落，部分透光柔美"],
        ["maple", "红枫秋叶", "Autumn Leaves", "色彩绚丽的红橙枫叶在空气中舒展翻飞，浪漫诗意"],
        ["feather", "洁白绒羽", "White Feathers", "柔软通透的洁白羽毛轻盈缓落，羽丝细腻梦幻"],
        ["snow", "浪漫飘雪", "Falling Snow", "轻柔大小不一的洁白雪花纷纷扬扬，前景雪片带柔和散景虚化"]
      ], "sakura"),
      slider("density", "飘散密度", "Density", 55),
      slider("depth", "前景虚化层次", "Foreground Bokeh", 65)
    ],
    build(v) {
      return assemblePrompt({
        task: "为画面空间添加富有电影呼吸感与三维空间景深的自然飘落元素。",
        details: [
          chipPrompt(this, "elem", v),
          levelPhrase(v.density, "飘散数量", ["零星几片恰到好处地留白点缀", "疏密有致、错落优美的自然飘散氛围", "丰盈浪漫的漫天飞舞视觉美感", "极富梦幻氛围的浓郁飘落画境"]),
          levelPhrase(v.depth, "前中后景深感", ["与人物同焦面清晰飘落", "清晰区分前景微虚、中景清晰、远景柔化的三维景深层次", "极具大光圈电影镜头感的前景柔和散景叠加", "极强空间纵深感的立体层次飘舞"]),
          "所有飘落元素严格避让人物眼睛与五官中心，保持脸部洁净"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "fx-fireflies-sparks",
    category: "effects",
    title: "萤火虫与梦幻光粒子",
    titleEn: "Fireflies & Magic Sparks",
    summary: "撒入通透柔和的暖金萤火、星尘或梦境光粒，营造浪漫童话或奇幻层次。",
    summaryEn: "Weave glowing fireflies, stardust, and dreamy bokeh particles into the scene.",
    tags: ["萤火虫", "粒子", "光粒", "星尘", "梦幻", "散景"],
    controls: [
      chips("tone", "粒子色调", "Particle Tone", [
        ["firefly", "暖金萤火", "Warm Fireflies", "散发温润琥珀暖金微光的点点萤火光粒，静谧治愈"],
        ["stardust", "星光蓝白", "Starlight Cyan", "晶莹清澈的星白与浅冰蓝细碎光尘，空灵奇幻"],
        ["dreamy", "柔粉幻彩", "Dreamy Pastel", "柔和浪漫的浅粉、暖香槟与淡紫梦幻散景光粒"]
      ], "firefly"),
      slider("density", "光粒密度", "Particle Density", 55),
      slider("bokeh", "散景光晕柔化", "Soft Bokeh", 65)
    ],
    build(v) {
      return assemblePrompt({
        task: "在画面前中后景中编织通透灵动的梦幻光粒子，提升空间立体感与奇幻浪漫氛围。",
        details: [
          chipPrompt(this, "tone", v),
          levelPhrase(v.density, "粒子数量", ["稀疏精致的点睛微光", "错落自然、富有呼吸感的星点粒子分布", "丰盈璀璨的唯美星尘氛围", "满溢梦幻仙气的华丽光粒世界"]),
          levelPhrase(v.bokeh, "光斑散景效果", ["精致锐利的细小星点", "近处光粒化作通透柔和的散景光圆、远处清晰闪烁", "奶油般柔美浪漫的多层光晕散景", "极度梦幻唯美的浅景深光球交错"]),
          "粒子需叠加真实光学辉光融合模式，不挡脸不生硬"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "fx-cinematic-smoke",
    category: "effects",
    title: "电影级烟雾氛围",
    titleEn: "Cinematic Smoke & Mist",
    summary: "在脚底、背景或周身添加轻盈通透的电影烟雾气浪，提升画面高级纵深。",
    summaryEn: "Layer soft translucent studio smoke or swirling ground mist for cinematic depth.",
    tags: ["烟雾", "薄雾", "干冰", "云雾", "氛围", "特效"],
    controls: [
      chips("place", "烟雾分布", "Placement", [
        ["ground", "脚底干冰低雾", "Ground Mist", "轻盈浓密的白色干冰烟雾贴合地面缓缓铺开并轻绕脚踝与裙摆"],
        ["behind", "背景弥漫烟幕", "Backdrop Smoke", "在人物身后的背景空间弥漫柔和通透的空气烟雾，增强主体剪影对比"],
        ["swirl", "周身缭绕飘渺", "Swirling Wisps", "轻柔丝滑的半透明薄烟在人物身侧与前景缓缓流转，不遮挡五官"]
      ], "behind"),
      chips("color", "烟雾色感", "Smoke Tone", [
        ["white", "洁净柔白雾", "Soft White", "烟雾呈纯净轻盈的半透明暖白/中性白色，通透受光"],
        ["dark", "暗调电影烟尘", "Moody Gray", "烟雾呈深沉高级的电影暗灰烟尘质感，凸显硬朗或哥特氛围"],
        ["colored", "霓虹彩光烟雾", "Tinted Smoke", "烟雾被环境光自然染上微妙的青蓝或暖金氛围色光"]
      ], "white"),
      slider("density", "烟雾浓度", "Smoke Density", 55)
    ],
    build(v) {
      return assemblePrompt({
        task: "为画面叠加高真实度、半透明且具真实受光层次的电影棚拍烟雾特效。",
        details: [
          chipPrompt(this, "place", v),
          chipPrompt(this, "color", v),
          levelPhrase(v.density, "烟雾可见度", ["极轻柔飘渺的微弱气丝", "自然通透、细节柔和的棚拍烟雾层次", "清晰浓郁、富有气势的电影大片烟幕", "浓烈厚重、极具戏剧张力的翻涌烟海"]),
          "烟雾与人物之间保持清晰的遮挡层次，人物面部与核心细节始终通透锐利"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "fx-luminous-wings",
    category: "effects",
    title: "梦幻光翼与能量羽翼",
    titleEn: "Luminous Wings VFX",
    summary: "在人物背后自然展开圣洁光羽、幻光蝶翼或赛博全息羽翼，光影无缝融合。",
    summaryEn: "Unfurl glowing angelic, butterfly, or holographic wings seamlessly behind the subject.",
    tags: ["光翼", "翅膀", "羽翼", "天使", "全息", "特效"],
    controls: [
      chips("kind", "光翼形态", "Wing Style", [
        ["angel", "圣洁光羽翼", "Angelic Light", "在人物背后优雅舒展一对由半透明暖白流光与细腻光羽构成的天使光翼"],
        ["butterfly", "幻光晶莹蝶翼", "Crystal Butterfly", "舒展如水晶琉璃般通透闪烁的梦幻流光蝶翼，脉络清晰优雅"],
        ["cyber", "赛博全息光翼", "Holo Cyber Wings", "展开科技感锐利的青蓝全息几何光片羽翼，带细微数码光粒拖尾"]
      ], "angel"),
      slider("scale", "光翼展开尺度", "Wing Span", 65),
      slider("glow", "透光亮度与溢光", "Luminance", 65)
    ],
    build(v) {
      return assemblePrompt({
        task: "在人物肩背之后自然展开极具电影级美感的能量光翼，严格位于人物后方且透视精准对称。",
        details: [
          chipPrompt(this, "kind", v),
          levelPhrase(v.scale, "羽翼展开幅度", ["秀气小巧的肩后精致微翼", "比例协调优雅舒展的经典羽翼宽度", "宏大华丽、撑满构图视觉重心的宽阔光翼", "震撼史诗级铺满背景的巨型璀璨光翼"]),
          levelPhrase(v.glow, "透光与环境光照", ["柔和含蓄的半透明微光", "通透璀璨的流光层次，柔和照亮人物发丝与肩背边缘", "耀眼华丽的高能发光与飘散光羽粒子", "极具神圣降临感的极致辉煌光耀"])
        ],
        guardrails: ["光翼严格位于人物躯干与手臂后方，绝不遮挡人物主体与五官。", GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },

  // ==================== 17. 创意工具 (other) ====================
  {
    id: "other-smart-insert",
    category: "other",
    title: "指定元素智能植入",
    titleEn: "Smart Object Insertion",
    summary: "按文字描述在画面指定位置自然植入任意物体或生物，自动匹配透视与阴影。",
    summaryEn: "Insert any described object naturally with matched perspective, lighting, and shadow.",
    tags: ["添加", "植入", "万物添加", "合成", "道具", "元素"],
    controls: [
      textField("item", "要植入的元素与位置", "Item & Placement", {
        placeholder: "例如：人物肩头停着一只半透明蓝闪蝶；或前景右下角点缀一枝盛开白玫瑰",
        placeholderEn: "e.g. a glowing blue butterfly resting on shoulder",
        suggestions: ["肩头停着一只蓝闪蝶", "手中多一束复古白玫瑰", "脚边趴着一只橘猫", "背景空中漂浮复古怀表"]
      }),
      slider("realism", "写实融图精度", "Integration Realism", 85),
      toggle("shadow", "自动匹配主光与接触阴影", "Match Light & Shadow", true, "新植入元素严格服从原图主光源方向、镜头焦外景深、颗粒噪点，并在接触面生成真实阴影")
    ],
    build(v) {
      const item = cleanTextVal(v, "item") || "与当前画面气质高度和谐的精致点缀元素";
      return assemblePrompt({
        task: `在严格保持原图人物与背景其余区域不变的前提下，于画面中自然植入指定元素：${item}。`,
        details: [
          levelPhrase(v.realism, "写实融图水准", ["自然融入风格", "精准匹配透视比例、清晰度与色彩空间", "高度以假乱真的实拍级材质纹理与镜头景深", "完全无缝原生的商业合成级完美植入"]),
          togglePrompt(this, "shadow", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "other-2d-to-3d",
    category: "other",
    title: "2D 素材转 3D 实景融入",
    titleEn: "2D-to-3D Integration",
    summary: "将画面中扁平的2D贴纸、平面道具或手绘元素转为真实3D立体材质融入实景。",
    summaryEn: "Convert flat 2D stickers or graphics in the frame into volumetric 3D real-world objects.",
    tags: ["2D转3D", "立体化", "贴纸", "溶图", "合成", "3D"],
    controls: [
      textField("target", "需立体化的对象（可选）", "Target 2D Element (Optional)", {
        placeholder: "例如：画面中的手绘皇冠、平面火焰贴图、二次元小精灵",
        placeholderEn: "e.g. flat drawn crown, 2D flame overlay",
        suggestions: ["画面中的平面贴图元素", "手绘道具与装饰", "二次元宠物/精灵", "平面文字立体化"]
      }),
      slider("volume", "3D 体积与材质真实度", "3D Realism", 80),
      slider("lightMatch", "环境光影融合", "Light Integration", 85)
    ],
    build(v) {
      const target = cleanTextVal(v, "target");
      return assemblePrompt({
        task: `将画面中的${target || "2D平面贴图、手绘引导或扁平合成元素"}完整重塑为具有真实厚度、物理材质与立体光影的3D实体对象，无缝融入真实摄影场景。`,
        details: [
          levelPhrase(v.volume, "3D体积塑造", ["保留适度插画感微增厚度", "构建清晰的3D立体结构、材质纹理与体积明暗", "电影级写实实体质感与精准物理反射", "完全真假难辨的真实世界摄影物体质感"]),
          levelPhrase(v.lightMatch, "环境光影联动", ["基础匹配色温", "精准继承原图主光源方向并补充落地/接触投影", "深度融合景深虚化、色散、颗粒与环境反射光", "顶级特效合成级无缝光学融入"])
        ],
        guardrails: ["严禁改动原图中原本真实拍摄的人物与主场景。", GUARDRAIL_IDENTITY, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "other-composite-blend",
    category: "other",
    title: "合成溶图与光影统一",
    titleEn: "Composite Blend Match",
    summary: "消除抠图拼贴生硬感，统一前景人物与背景的色温、暗部黑位、溢光与颗粒。",
    summaryEn: "Harmonize composited foreground and background color, black levels, light wrap, and grain.",
    tags: ["溶图", "合成", "统一", "光影", "融图", "校色"],
    controls: [
      slider("color", "色温与黑位统一", "Tone & Black Match", 75),
      slider("wrap", "边缘环境溢光", "Edge Light Wrap", 65),
      slider("grain", "清晰度与噪点一致", "Grain & Depth Match", 65),
      toggle("keepSharp", "保护主体清晰不糊边", "Keep Subject Crisp", true, "溶图融合边缘自然消除抠图硬线，同时保持人物核心五官与服饰清晰锐利")
    ],
    build(v) {
      return assemblePrompt({
        task: "对已拼贴合成的前景与背景进行电影级后期溶图，彻底消除抠图贴片感，使整张图像宛如同一台相机现场实拍。",
        details: [
          levelPhrase(v.color, "色彩与影调统一", ["轻度拉齐整体色温", "精准统一前景与背景的色温、饱和度与暗部黑位层次", "高度和谐一致的电影级全图色彩空间与环境色反弹", "完美无瑕的原生现场实拍级色彩融合"]),
          levelPhrase(v.wrap, "边缘环境包光", ["清理残留抠图白边/黑边", "在人物发丝与轮廓边缘叠加符合背景亮度的柔和环境溢光", "立体真实的边缘光包裹与空间空气融合", "极富沉浸感的大光圈逆光自然包边"]),
          levelPhrase(v.grain, "画质颗粒同步", ["微调锐度匹配", "统一前景与背景的胶片颗粒、景深过渡与光学质感", "全图解析度与微弱色散完全同步", "无缝统一的单一镜头光学成片"]),
          togglePrompt(this, "keepSharp", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "other-object-glow",
    category: "other",
    title: "指定物体自发光渲染",
    titleEn: "Selective Object Glow",
    summary: "精准点亮画面里的任意宝石、灯笼、镜片或图案，自然照亮周边物体。",
    summaryEn: "Make any chosen object emit luminous glow with realistic nearby bounce light.",
    tags: ["发光", "自发光", "点亮", "灯笼", "宝石", "镜片"],
    controls: [
      textField("target", "指定发光物体", "Glowing Object", {
        placeholder: "例如：手提灯笼、胸口宝石、眼瞳、耳机灯带",
        placeholderEn: "e.g. handheld lantern, chest gem, headphone LEDs",
        suggestions: ["手提灯笼", "胸口饰品宝石", "人物双眸微光", "道具纹路与灯带"]
      }),
      chips("color", "发光色调", "Glow Color", [
        ["warmGold", "温暖琥珀金", "Warm Gold", "散发出温润通透的暖金琥珀光芒"],
        ["iceBlue", "清冷冰蓝", "Ice Blue", "散发出清澈高能的冰蓝青色光芒"],
        ["crimson", "炽烈绯红", "Crimson", "散发出深邃醒目的绯红光芒"],
        ["violet", "神秘霓虹紫", "Neon Violet", "散发出魅惑梦幻的霓虹紫光"],
        ["pureWhite", "洁净纯白光", "Pure White", "散发出洁净明亮的纯净圣洁白光"]
      ], "warmGold"),
      slider("intensity", "辉光亮度", "Glow Strength", 70)
    ],
    build(v) {
      const target = cleanTextVal(v, "target") || "画面中作为视觉焦点的核心饰品或光源道具";
      return assemblePrompt({
        task: `将画面中的“${target}”精准渲染为真实自发光体，并发出柔和通透的光学辉光与周边环境照明。`,
        details: [
          chipPrompt(this, "color", v),
          levelPhrase(v.intensity, "发光与漫射亮度", ["微弱含蓄的内部荧光感", "清晰通透的中心发光体与柔和外晕，自然照亮紧邻表面", "明亮耀眼的高能自发光与明显周边环境色映照", "璀璨夺目的强光源核心与大范围电影柔光漫射"]),
          "发光中心保留通透层次不过度糊死，严格保持其余无关区域原有影调不变"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "other-painterly-oil",
    category: "other",
    title: "油画与艺术笔触肌理",
    titleEn: "Painterly & Oil Texture",
    summary: "在保留人物五官神韵与构图基础上，注入古典油画、细腻水彩或赛璐璐艺术肌理。",
    summaryEn: "Infuse oil impasto, watercolor wash, or cel-art brushwork while preserving likeness.",
    tags: ["油画", "肌理", "艺术", "手绘", "水彩", "笔触", "风格化"],
    controls: [
      chips("medium", "艺术媒介", "Art Medium", [
        ["oil", "古典厚涂油画", "Classical Oil", "呈现典雅细腻的古典学院派油画质感，背景与衣褶带厚涂笔触与画布微肌理，面部笔触细腻柔和"],
        ["watercolor", "清透水彩晕染", "Watercolor", "融入清透温润的水彩纸纹、柔和边缘晕染与留白透明感"],
        ["animeCel", "精致日系插画", "Anime Illustration", "转化为光影通透、线条利落的高质感现代日系插画成稿"],
        ["impression", "浪漫印象光影", "Impressionist", "融入富有光色跃动感的印象派细碎色彩笔触，浪漫唯美"]
      ], "oil"),
      slider("brush", "笔触艺术浓度", "Brush Strength", 60),
      toggle("keepFace", "保护人物面部神韵", "Preserve Face Likeness", true, "人物五官结构、比例与神情严格贴合原图本人，面部采用更精细柔和的笔触确保高辨识度")
    ],
    build(v) {
      return assemblePrompt({
        task: "在保持原图构图、人物动作与整体配色关系不变的前提下，将画面升华为高级艺术绘画肌理作品。",
        details: [
          chipPrompt(this, "medium", v),
          levelPhrase(v.brush, "艺术肌理浓度", ["保留较多摄影写实感，仅增添轻柔画布与边缘笔触", "平衡写实人像与高级手绘笔触的半绘画质感", "鲜明浓郁的纯艺术绘画笔触与颜料肌理", "极具美术馆藏品感的全画幅浓郁艺术重绘"]),
          togglePrompt(this, "keepFace", v)
        ],
        guardrails: [GUARDRAIL_PORTRAIT]
      });
    }
  },

  // ==================== V3.1 精选扩展（20 项热门摄影/商业/修图预设） ====================
  {
    id: "head-remove-glasses-glare",
    category: "head",
    title: "去眼镜反光与镜片通透",
    titleEn: "Remove Glasses Glare",
    summary: "无痕消除眼镜片上的绿紫镀膜反光与眩光，自然还原清晰眼神与虹膜细节。",
    summaryEn: "Cleanly remove eyeglass reflections and glare while restoring clear natural eyes underneath.",
    tags: ["眼镜", "反光", "镜片", "眩光", "去反光", "glasses", "glare", "reflection"],
    controls: [
      slider("glareRemove", "去反光强度", "Glare Removal", 85, { desc: "越高越彻底清除镜片强反光与色斑" }),
      slider("eyeRecover", "镜后眼神还原", "Eye Recovery", 65, { desc: "补全被反光遮挡的瞳孔与睫毛清晰度" }),
      toggle("keepFrame", "保留镜框与极轻玻璃质感", "Keep Frame & Subtle Glass", true, "完整保留原眼镜框材质与镜片边缘极轻微的真实玻璃折射感，避免把镜片修没了")
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物佩戴的眼镜镜片进行商业级去反光与眩光修复，消除刺眼白斑、屏幕倒影与绿紫镀膜反光，让镜片恢复干净通透并自然露出清晰有神的眼睛。",
        details: [
          levelPhrase(v.glareRemove, "镜片去反光", ["轻度压暗刺眼高光反光", "自然清除主要镜片反光与杂乱倒影", "彻底净化镜片眩光与绿紫反光色斑", "商业精修级完全通透无眩光镜片"]),
          levelPhrase(v.eyeRecover, "眼部细节还原", ["温和恢复被遮挡的眼睑过渡", "清晰还原虹膜轮廓与自然眼神光", "细致补全睫毛、眼睑纹理与通透瞳孔", "棚拍级锐利清晰的镜后双眸细节"]),
          togglePrompt(this, "keepFrame", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-open-closed-eyes",
    category: "head",
    title: "闭眼睁眼与视线校正",
    titleEn: "Open Eyes & Gaze Fix",
    summary: "救回抓拍或合影中的眨眼闭眼废片，自然睁开双眸并调整视线方向。",
    summaryEn: "Naturally open accidentally blinked eyes and align gaze direction seamlessly.",
    tags: ["闭眼", "睁眼", "眨眼", "眼神", "视线", "看镜头", "open eyes", "gaze", "blink"],
    controls: [
      chips("gaze", "视线方向", "Gaze Direction", [
        ["camera", "直视镜头", "Look at Camera", "双眼自然睁开并温柔专注地直视镜头方向，双瞳对称有神"],
        ["softSide", "自然微侧看", "Soft Side Gaze", "双眼自然睁开，视线顺着头部朝向柔和看向画外一侧，自然不僵硬"],
        ["gentleDown", "温柔微垂眸", "Gentle Downcast", "双眼半睁微垂，呈现松弛柔和的氛围感眼神"]
      ], "camera"),
      slider("vivid", "眼神明亮度", "Eye Brightness", 55),
      toggle("keepEyeShape", "严格贴合本人眼型", "Preserve Eye Shape", true, "严格依据原图眼眶、双眼皮褶皱与眉眼间距还原本人真实眼型，杜绝大眼特效感或换人感")
    ],
    build(v) {
      return assemblePrompt({
        task: "将画面中闭着或半眨的眼睛修复为自然睁开状态，使双眼对称生动、与周围眼睑肌肤纹理及面部光影无缝融合。",
        details: [
          chipPrompt(this, "gaze", v),
          levelPhrase(v.vivid, "眼神光与通透感", ["保持克制柔和的自然虹膜反光", "补充与环境主光方向一致的自然眼神光", "强化虹膜通透层次与清亮眼神", "精致商业人像级晶莹明眸"]),
          togglePrompt(this, "keepEyeShape", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "head-dark-circles-nasolabial",
    category: "head",
    title: "黑眼圈泪沟与法令纹",
    titleEn: "Dark Circles & Smile Lines",
    summary: "定向淡化眼下乌青、泪沟凹陷与鼻翼法令纹，拒绝僵硬磨平，保留卧蚕与真实笑纹。",
    summaryEn: "Targeted softening of under-eye dark circles, tear troughs, and nasolabial folds while keeping natural expression.",
    tags: ["黑眼圈", "泪沟", "法令纹", "眼袋", "卧蚕", "减龄", "dark circles", "nasolabial"],
    controls: [
      slider("underEye", "黑眼圈与泪沟淡化", "Under-Eye & Tear Trough", 70, { desc: "中和青紫暗沉并柔化泪沟阴影断层" }),
      slider("nasolabial", "法令纹柔化", "Nasolabial Soften", 55, { desc: "减轻过深阴影，保持面部自然立体感" }),
      toggle("keepAegyo", "完整保留自然卧蚕与皮肤纹理", "Keep Aegyo-Sal & Texture", true, "完整保留下眼睑自然卧蚕起伏与真实细腻毛孔，避免眼下被修成平坦发白的塑料块")
    ],
    build(v) {
      return assemblePrompt({
        task: "对人物面部的眼下暗沉、泪沟阴影与鼻翼法令纹进行精细中性灰级别减龄修护，让气色清新饱满同时不破坏原有表情结构。",
        details: [
          levelPhrase(v.underEye, "眼下暗沉与泪沟", ["轻微提亮眼下发青区域", "自然中和黑眼圈并柔化泪沟凹陷阴影", "明显抚平疲惫眼袋阴影并均匀眼周肤色", "彻底焕亮眼周呈现饱满清透好气色"]),
          levelPhrase(v.nasolabial, "法令纹阴影", ["仅淡化嘴角上方生硬暗线", "自然减淡法令纹深度与生硬折痕", "显著柔化鼻唇沟凹陷阴影提升紧致感", "最大程度平滑法令纹同时保留自然微笑结构"]),
          togglePrompt(this, "keepAegyo", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "hair-color-recolor",
    category: "hair",
    title: "发色改色与挑染渐变",
    titleEn: "Hair Recolor & Ombre",
    summary: "无损替换头发颜色或叠加挑染渐变，保留发丝走向与环境高光反射。",
    summaryEn: "Recolor hair or add ombre/highlights while keeping every strand and ambient light reflection intact.",
    tags: ["染发", "换发色", "发色", "挑染", "渐变", "白金", "黑茶", "hair color", "dye"],
    controls: [
      chips("color", "目标发色", "Target Color", [
        ["blackTea", "质感冷黑茶", "Cool Black Tea", "染为高级通透的冷调黑茶色，暗部沉稳、受光面透出柔和茶棕光泽"],
        ["ashBlue", "雾霾蓝灰", "Ash Blue", "染为高级低饱和雾霾蓝灰色，带细腻冷调银灰高光过渡"],
        ["platinum", "冷调白金", "Platinum Blonde", "染为通透干净的冷调白金色，发根保留极轻微自然深浅层次不显假"],
        ["wineRed", "复古酒红", "Burgundy Red", "染为显白高级的暗调树莓酒红色，顺光通透暗部深邃"],
        ["sakuraPink", "柔雾樱花粉", "Sakura Pink", "染为柔和低饱和的日系雾感樱花粉，清新通透不荧光"],
        ["milkTea", "日系奶茶棕", "Milk Tea Brown", "染为轻盈温柔的亚麻奶茶棕色，自然显白"]
      ], "blackTea"),
      chips("pattern", "染色范围", "Dye Style", [
        ["full", "全头统一染发", "Full Head", "全头均匀上色并保留自然的发根与暗部深浅过渡"],
        ["ombre", "发尾自然渐变", "Ombre Fade", "保留头顶原生发色，从中段向发尾平滑晕染过渡到目标发色"],
        ["earPeek", "耳侧挂耳挑染", "Peek-a-Boo", "保留外层原生发色，仅在耳侧内层与几缕垂落发丝上做精致挑染"]
      ], "full"),
      textField("customColor", "自定义发色（选填，填了优先）", "Custom Color (Optional)", {
        placeholder: "例如：极光紫、亚麻青灰、黑红挑染",
        suggestions: ["亚麻闷青", "玫瑰金粉", "黑紫渐变"]
      })
    ],
    build(v) {
      const custom = cleanTextVal(v, "customColor");
      return assemblePrompt({
        task: "对人物头发进行商业沙龙级无损改色，确保每根发丝走向、发际线边缘、环境光反射与原图完全契合。",
        details: [
          custom ? `将头发染为「${custom}」，色彩自然通透不溢出到皮肤与背景` : chipPrompt(this, "color", v),
          chipPrompt(this, "pattern", v),
          "保持眉毛与睫毛自然协调，皮肤、服装及背景严禁出现染发色溢"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "clothing-color-change",
    category: "clothing",
    title: "服装改色与印花保留",
    titleEn: "Outfit Recolor & Pattern Lock",
    summary: "精准更换衣服颜色，完整保留原有明暗褶皱、布料织纹与图案印花。",
    summaryEn: "Recolor garments accurately while preserving original folds, weave texture, and printed graphics.",
    tags: ["换衣色", "服装改色", "衣服颜色", "电商换色", "recolor", "clothing color"],
    controls: [
      chips("hue", "目标色系", "Target Color", [
        ["ivory", "奶油象牙白", "Cream Ivory", "改为温柔高级的奶油象牙白色，保留柔和灰调暗部褶皱"],
        ["obsidian", "高级炭黑", "Charcoal Black", "改为深邃高级的炭黑色，高光与织物纹理层次清晰不死黑"],
        ["sage", "莫兰迪鼠尾草绿", "Sage Green", "改为低饱和高级莫兰迪鼠尾草绿"],
        ["burgundy", "浓郁勃艮第红", "Burgundy", "改为显质感的高级复古勃艮第酒红"],
        ["navy", "深海午夜蓝", "Midnight Navy", "改为沉稳精致的深海午夜蓝色"],
        ["camel", "经典驼色卡其", "Warm Camel", "改为优雅百搭的暖调驼色卡其"]
      ], "ivory"),
      textField("custom", "指定改色部位与颜色（选填）", "Target Part & Color", {
        placeholder: "例如：仅把外套改成雾霾蓝，内搭保持不变",
        suggestions: ["上衣改雾霾蓝", "裙子改香槟金", "外套改焦糖棕"]
      }),
      toggle("keepPattern", "严格保留原衣印花与纽扣配饰", "Keep Prints & Buttons", true, "像素级保留衣服上的原有logo、刺绣、印花图案与金属纽扣原色，绝不糊化或一起染色")
    ],
    build(v) {
      const custom = cleanTextVal(v, "custom");
      return assemblePrompt({
        task: "对画面中人物所穿服装进行商业电商级无损换色，保持原有布料材质、光影褶皱与人体贴合结构完全不变。",
        details: [
          custom ? `按要求调整衣色：${custom}` : chipPrompt(this, "hue", v),
          togglePrompt(this, "keepPattern", v),
          "边缘过渡干净精准，严禁向皮肤、手部或背景边缘串色溢色"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "clothing-wet-drape",
    category: "clothing",
    title: "湿衣微透与雨淋质感",
    titleEn: "Wet Fabric & Rain-Soaked Look",
    summary: "营造雨中或水畔浸湿后的布料深色贴肤感、湿润垂坠与细腻水珠高光。",
    summaryEn: "Create realistic rain-soaked fabric darkening, wet clinging drape, and fine water highlights.",
    tags: ["湿衣", "雨淋", "湿润", "贴肤", "水珠", "wet", "rain soaked"],
    controls: [
      slider("wetness", "浸湿贴合程度", "Wetness Level", 60),
      slider("droplets", "水珠与反光高光", "Water Sheen", 50),
      toggle("hairWet", "联动发丝微湿贴颊", "Sync Damp Hair Strands", true, "同步让几缕鬓角与额前碎发呈现自然微湿聚拢质感，整体光影氛围统一")
    ],
    build(v) {
      return assemblePrompt({
        task: "为画面人物的衣物增加电影级真实浸湿物理效果，展现布料吸水变深、贴合身形褶皱与细腻湿润反光。",
        details: [
          levelPhrase(v.wetness, "衣物浸湿感", ["肩头与衣摆局部微湿变深", "自然雨淋半湿贴肤垂坠感", "大面积湿透紧贴身形曲线并加深布料色彩", "完全浸透的大片级写实湿衣光影与微透层次"]),
          levelPhrase(v.droplets, "表面水光与水珠", ["增添轻微湿润光泽", "衣物与肌肤高光面点缀细腻清透水珠", "鲜明晶莹的挂壁水滴与湿润高光反差", "极高微距清晰度的闪耀水珠与水膜反光"]),
          togglePrompt(this, "hairWet", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_PATTERN, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "lighting-window-gobo",
    category: "lighting",
    title: "窗光百叶与斑驳树影",
    titleEn: "Window Light & Dappled Shadows",
    summary: "为平淡画面投射高级电影感百叶窗条纹光或树叶斑驳光斑，瞬间拉满情绪层次。",
    summaryEn: "Cast cinematic venetian blind bars or dappled tree leaf shadows across the subject and wall.",
    tags: ["窗光", "百叶窗", "树影", "光斑", "投影", "gobo", "window light", "dappled"],
    controls: [
      chips("pattern", "光影投影模板", "Shadow Pattern", [
        ["dappled", "斑驳树叶光影", "Dappled Leaves", "柔和阳光穿过窗外摇曳树叶，在人物肩脸与背景墙面投射出自然灵动的斑驳树影光斑"],
        ["blinds", "百叶窗条纹光", "Venetian Blinds", "午后斜阳穿过百叶窗，在画面与人物身上投下极具电影叙事感的平行明暗光条"],
        ["frame", "欧式方窗斜阳", "Window Frame", "一束清晰的斜射方窗自然光精准照亮人物面部与上半身，周围自然压暗形成高级明暗聚焦"],
        ["prism", "微距虹彩折光", "Prism Light Leak", "窗光伴随极克制的棱镜折射彩虹光斑掠过画面一角，文艺梦幻"]
      ], "dappled"),
      slider("contrast", "明暗光斑对比度", "Shadow Contrast", 60),
      slider("warmth", "阳光暖色调", "Sunlight Warmth", 55)
    ],
    build(v) {
      return assemblePrompt({
        task: "在保持人物五官、姿态与场景物体结构不变的前提下，为画面注入真实的物理投影窗光与自然阴影层次。",
        details: [
          chipPrompt(this, "pattern", v),
          levelPhrase(v.contrast, "投影明暗反差", ["极柔和漫射的朦胧光斑过渡", "自然通透的午后阳光明暗层次", "清晰利落且富有立体戏剧感的光影切割", "强对比电影级硬朗投影光斑"]),
          levelPhrase(v.warmth, "光线色温暖意", ["偏清新自然的 5500K 清晨日光", "温暖舒适的午后暖阳色调", "浓郁金黄的落日斜阳暖调光晕", "深琥珀色电影落日余晖"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "lighting-golden-hour",
    category: "lighting",
    title: "日落黄金时刻与逆光",
    titleEn: "Golden Hour Relight",
    summary: "把阴天或平光照片重打光为日落前黄金一小时暖调逆光，发丝自带温柔金边。",
    summaryEn: "Relight flat or overcast photos into warm golden hour backlight with glowing hair rim light.",
    tags: ["日落", "黄金时刻", "夕阳", "逆光", "暖光", "发丝光", "golden hour", "sunset"],
    controls: [
      chips("direction", "夕阳来光方向", "Sun Direction", [
        ["backRight", "右后方逆光", "Back-Right", "低角度暖橙夕阳从人物右后方斜射而来，勾勒出明亮温柔的发丝与肩头金边轮廓光"],
        ["backLeft", "左后方逆光", "Back-Left", "低角度暖橙夕阳从人物左后方斜射而来，勾勒出明亮温柔的发丝与肩头金边轮廓光"],
        ["sideWarm", "侧顺光暖照", "Warm Side Light", "低角度日落暖阳从侧前方柔和洒在面部与衣物上，肤色透出健康暖金光泽"]
      ], "backRight"),
      slider("rimGlow", "发丝金边强度", "Rim Glow", 70),
      slider("amber", "夕阳氛围浓度", "Sunset Warmth", 65)
    ],
    build(v) {
      return assemblePrompt({
        task: "对整张画面进行真实的日落黄金时刻（Golden Hour）物理重打光，重构人物受光面、暗部冷暖补光与空气夕阳氛围。",
        details: [
          chipPrompt(this, "direction", v),
          levelPhrase(v.rimGlow, "轮廓金边光", ["轻柔自然的肩发微光", "清晰唯美的暖金发丝轮廓光与空气轻雾", "明亮耀眼的日落逆光溢出与柔焦光晕", "电影大片级浓郁金色逆光包裹感"]),
          levelPhrase(v.amber, "夕阳色调融合", ["克制清新的微暖日落氛围", "均衡浓郁的琥珀暖阳与通透暗部色彩", "强烈温暖的落日余晖色调包裹全身", "极致浪漫的橘子海落日氛围渲染"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "lighting-rembrandt-moody",
    category: "lighting",
    title: "伦勃朗光与情绪大片",
    titleEn: "Rembrandt Chiaroscuro",
    summary: "经典人像单侧 45° 伦勃朗三角光布光，压暗环境杂光，凸显骨相立体感与油画氛围。",
    summaryEn: "Classic 45-degree Rembrandt portrait lighting with controlled deep shadows and sculptural facial depth.",
    tags: ["伦勃朗", "情绪", "低调", "明暗", "暗调", "影棚", "rembrandt", "moody", "low-key"],
    controls: [
      chips("side", "主光方向", "Key Light Side", [
        ["left", "左侧 45° 伦勃朗光", "Left 45° Key", "单一柔和主光从画面左上方 45° 照亮人物，在右侧脸颊形成经典柔和的伦勃朗三角光斑"],
        ["right", "右侧 45° 伦勃朗光", "Right 45° Key", "单一柔和主光从画面右上方 45° 照亮人物，在左侧脸颊形成经典柔和的伦勃朗三角光斑"]
      ], "left"),
      slider("drama", "明暗光比强度", "Shadow Depth", 65),
      toggle("keepShadowDetail", "保留暗部细腻层次不死黑", "Keep Shadow Detail", true, "压暗背景与背光面同时严格保留暗部织物与发丝微弱细节，呈现高级电影胶片暗部过渡")
    ],
    build(v) {
      return assemblePrompt({
        task: "为画面人物重构高级影棚级伦勃朗光（Rembrandt Lighting）与低影调情绪氛围，强化面部骨相立体感与视觉聚焦。",
        details: [
          chipPrompt(this, "side", v),
          levelPhrase(v.drama, "光比戏剧感", ["柔和优雅的轻低调明暗过渡", "经典杂志大片级均衡明暗反差与面部立体塑形", "深邃强烈的古典油画感明暗光比", "极具张力的极低影调聚光戏剧氛围"]),
          togglePrompt(this, "keepShadowDetail", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "lighting-film-emulation",
    category: "lighting",
    title: "复古胶片与CCD直闪",
    titleEn: "Film Stock & CCD Flash",
    summary: "一键呈现柯达 Portra 400、富士 NC 清冷、复古 CCD 机顶直闪或电影青橙质感。",
    summaryEn: "Emulate iconic Kodak Portra 400, Fujifilm Classic Negative, retro CCD direct flash, or cinema teal-orange.",
    tags: ["胶片", "柯达", "富士", "CCD", "直闪", "复古", "拍立得", "film", "kodak", "fuji"],
    controls: [
      chips("stock", "成像风格", "Film Style", [
        ["portra", "柯达 Portra 400", "Kodak Portra 400", "模拟 Kodak Portra 400 负片色彩：温润通透的肤色、柔和奶油高光、微妙青绿暗部与细腻有机胶片颗粒"],
        ["fujiNc", "富士 NC 清冷胶片", "Fuji Classic Neg", "模拟 Fujifilm Classic Negative 风格：略带复古青灰高光、浓郁沉稳暗部与高级胶片反差"],
        ["ccdFlash", "千禧 CCD 机顶直闪", "Retro CCD Flash", "模拟 2000 年代复古 CCD 相机机顶直闪成像：主体明亮通透略带冷白闪光质感、背景自然压暗、轻微高光泛晕与复古数码颗粒"],
        ["cineTeal", "电影院线青橙调", "Cinema Teal-Orange", "呈现院线电影级青橙调色：肤色暖润立体，阴影与环境自然融入高级冷青蓝层次"]
      ], "portra"),
      slider("grain", "胶片颗粒与质感", "Film Grain", 45),
      slider("halation", "高光柔和卤化", "Highlight Halation", 35)
    ],
    build(v) {
      return assemblePrompt({
        task: "在保持原图所有构图与人物细节不变的前提下，对画面施加真实物理光学特性的胶片/复古相机色彩与成像质感重塑。",
        details: [
          chipPrompt(this, "stock", v),
          levelPhrase(v.grain, "颗粒肌理", ["极细微干净的现代细腻颗粒", "自然耐看的经典 400 度银盐颗粒感", "浓郁怀旧的复古胶片颗粒质感", "粗犷纪实风格的高感颗粒表现"]),
          levelPhrase(v.halation, "高光卤化光晕", ["极克制的高光柔化", "亮部边缘透出温柔细腻的胶片红橙卤化光晕", "明显的黑柔滤镜式高光扩散氛围", "浪漫朦胧的强卤化光晕效果"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "bg-season-transform",
    category: "background",
    title: "四季天气实景变换",
    titleEn: "Season & Weather Shift",
    summary: "在保留人物与场景建筑结构基础上，一键将环境转换为春樱、盛夏、秋枫或冬雪。",
    summaryEn: "Transform the scene into spring cherry blossoms, lush summer, golden autumn, or snowy winter while preserving the subject.",
    tags: ["换季节", "四季", "秋天", "红枫", "冬天", "雪景", "春天", "樱花", "season", "autumn", "winter"],
    controls: [
      chips("season", "目标季节", "Target Season", [
        ["autumn", "金秋红枫暖阳", "Golden Autumn", "将场景植被与地面转为金黄与火红交织的深秋枫叶与银杏落叶，伴随温暖柔和的秋日斜阳"],
        ["winter", "冬日银装初雪", "Snowy Winter", "将场景转为洁白纯净的冬日雪景，树枝屋檐与地面覆盖自然蓬松积雪，空气清冽通透并飘落细雪"],
        ["spring", "春日樱花花海", "Spring Blossoms", "将场景树木转为盛开的粉白樱花与嫩绿新芽，地面点缀零星落英，春日微风明媚清透"],
        ["summer", "盛夏清透绿荫", "Lush Summer", "将场景植被转为生机勃勃的翠绿树荫，阳光透过树冠洒下明亮通透的夏日清凉光斑"]
      ], "autumn"),
      slider("relightSync", "人物环境光同步融合", "Subject Relight Sync", 70, { desc: "让人物肤色与衣物受光自然融入新季节色温" }),
      toggle("keepLayout", "锁定原场景建筑与机位透视", "Keep Scene Structure", true, "严格保留原图的建筑轮廓、道路透视与人物站位关系，仅置换季节植被、地表覆盖物与天气光影")
    ],
    build(v) {
      return assemblePrompt({
        task: "对画面背景环境进行逼真的跨季节天气实景变换，同时保持人物身份、姿态与服装款式完全一致。",
        details: [
          chipPrompt(this, "season", v),
          levelPhrase(v.relightSync, "主体环境光融合", ["仅微调边缘环境色反射", "自然统一人物受光色温与暗部冷暖，无抠图贴片感", "深度同步人物光影与新季节大气散射，浑然一体", "电影级全画幅色温与光影重融"]),
          togglePrompt(this, "keepLayout", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PATTERN, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "bg-ecommerce-white",
    category: "background",
    title: "电商白底与商业阴影",
    titleEn: "E-Commerce Clean Whiteout",
    summary: "将随手拍的商品/主体一键变为电商级纯白或极简棚拍底图，自动补全真实接触投影。",
    summaryEn: "Convert raw product or subject shots into clean commercial white-background cutouts with realistic contact shadows.",
    tags: ["电商", "白底", "纯白", "抠图", "产品", "商品", "投影", "ecommerce", "white background", "product"],
    controls: [
      chips("backdrop", "商业底色", "Backdrop Tone", [
        ["pureWhite", "纯白底 (#FFFFFF)", "Pure White", "将背景彻底净化为干净无杂色的商业电商纯白色（#FFFFFF），边缘锐利无毛刺"],
        ["softGray", "极简高级浅灰", "Minimal Soft Gray", "将背景替换为极简商业画册级均匀柔和浅灰无影棚背景"],
        ["warmCream", "奶油暖白棚拍", "Warm Cream", "将背景替换为高级温柔的奶油暖白无缝影棚背景"]
      ], "pureWhite"),
      slider("shadow", "底部真实接触阴影", "Contact Shadow", 55, { desc: "避免悬浮贴图感，数值越高落地投影越清晰" }),
      toggle("lockLabel", "严格锁定商品文字与包装细节", "Lock Product Labels", true, "像素级锁定主体产品的外形轮廓、品牌 LOGO、印刷文字、色号与材质纹理，绝不畸变或改写文字")
    ],
    build(v) {
      return assemblePrompt({
        task: "将画面核心主体/商品精修为专业商业电商主图，净化杂乱背景并重构柔和均匀的棚拍柔光箱照明与自然落地投影。",
        details: [
          chipPrompt(this, "backdrop", v),
          levelPhrase(v.shadow, "底部接触阴影", ["仅保留极浅的底部接触暗线", "在主体底部生成柔和真实的棚拍自然落地接触阴影", "清晰立体的商业静物级接触影与微弱地面漫反射", "强立体感高定广告级镜面/柔光阴影"]),
          togglePrompt(this, "lockLabel", v)
        ],
        guardrails: [GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "bg-editorial-stage",
    category: "background",
    title: "电商大牌实景台面",
    titleEn: "Commercial Product Staging",
    summary: "把单调产品图一键置入湿润黑岩、奶油桌面、大理石或阳光原木台面，直出小红书/大牌主图。",
    summaryEn: "Stage products onto wet slate, minimalist cream desks, marble, or sunlit wood for commercial hero shots.",
    tags: ["电商", "产品", "静物", "海报", "台面", "美妆", "护肤", "小红书", "product", "staging", "commercial"],
    controls: [
      chips("surface", "置入场景台面", "Staging Surface", [
        ["slate", "湿润暗色天然岩石", "Wet Dark Slate", "将主体稳稳置于一块湿润深灰天然板岩台面上，四周点缀清澈水膜倒影，采用高端美妆大牌侧逆光棚拍布光"],
        ["creamDesk", "奶油 Ins 风好物桌面", "Cream Aesthetic Desk", "将主体置于干净奶油白圆桌与柔和亚麻桌布上，右上角有纱窗柔和漫射自然光影，呈现小红书高级好物分享质感"],
        ["marble", "极简亮面大理石", "Luxury Marble", "将主体置于带有淡雅纹理的浅色大理石几何展台上，配合柔和大型柔光箱反射光带与通透阴影"],
        ["sunWood", "午后阳光原木窗台", "Sunlit Wood Sill", "将主体置于温润质感原木窗台，午后斜阳穿过窗外树叶投下柔和斑驳光影，生活感与高级感兼备"]
      ], "slate"),
      slider("props", "氛围元素（水花/光影）", "Atmosphere & Props", 50),
      toggle("lockProduct", "严格锁定主体造型与包装文字", "Strict Product Lock", true, "严格保持原产品本体的几何比例、配色、材质与全部包装印刷文字丝毫不变，仅为其重配环境光影反射与落地阴影")
    ],
    build(v) {
      return assemblePrompt({
        task: "将画面主体产品无缝置入专业商业广告级实景展示台面，匹配真实物理反射、焦外景深与棚拍布光。",
        details: [
          chipPrompt(this, "surface", v),
          levelPhrase(v.props, "商业氛围点缀", ["保持极简克制，仅保留台面与干净光影", "适度点缀自然水珠、微弱光斑或极简陪衬元素提升层次", "融入富有冲击力的微距飞溅水花/动态光影氛围", "杂志封面级华丽商业广告质感与精致微距折射"]),
          togglePrompt(this, "lockProduct", v)
        ],
        guardrails: [GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "fullbody-camera-angle",
    category: "fullbody",
    title: "机位视角与焦段重构",
    titleEn: "Camera Angle & Lens Shift",
    summary: "在保持同一人物与场景前提下，重塑 85mm 大光圈人像、低机位仰拍大长腿或俯拍视角。",
    summaryEn: "Reframe the shot with 85mm portrait compression, dramatic low-angle, or elevated perspective while keeping subject identity.",
    tags: ["机位", "视角", "仰拍", "俯拍", "广角", "85mm", "焦段", "camera angle", "lens"],
    controls: [
      chips("angle", "目标镜头与机位", "Camera Angle", [
        ["lowHero", "低机位微仰拍（显高显腿长）", "Low-Angle Hero", "将机位下移至腰膝高度略微仰拍，采用 35mm 镜头自然拉长人物腿部比例与画面气场，地面透视真实不畸变"],
        ["portrait85", "85mm f/1.4 质感人像压缩", "85mm f/1.4 Portrait", "以经典 85mm f/1.4 人像定焦重新构图，背景呈现柔和空间压缩与奶油焦外虚化，焦点锐利锁定眼部"],
        ["highSoft", "微俯拍温柔叙事视角", "Elevated Soft Angle", "将机位略微抬高呈 30° 温柔俯拍视角，增强画面灵动故事感与空间纵深"],
        ["cineWide", "24mm 电影宽银幕叙事", "24mm Cinema Wide", "采用 24mm 电影广角视角拓展环境空间张力，突出人物与周遭建筑环境的电影级叙事关系"]
      ], "lowHero"),
      slider("bokeh", "镜头景深虚化", "Depth of Field", 55)
    ],
    build(v) {
      return assemblePrompt({
        task: "在严格保持原图同一人物长相、发型、服装及所处环境要素一致的前提下，重构摄影机位视角与光学镜头透视。",
        details: [
          chipPrompt(this, "angle", v),
          levelPhrase(v.bokeh, "背景景深虚化", ["保持较深景深与清晰环境交代", "柔和自然的光学虚化层次", "大光圈奶油质感虚化突出主体", "极浅景深梦幻电影虚化表现"])
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PATTERN, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "fullbody-old-photo-restore",
    category: "fullbody",
    title: "老照片修复与自然上色",
    titleEn: "Old Photo Restore & Colorize",
    summary: "清除老照片折痕、划痕、泛黄霉斑与严重模糊，高清复原五官细节并支持黑白自然上色。",
    summaryEn: "Remove scratches, creases, and blur from vintage photos with sharp facial restoration and optional natural colorization.",
    tags: ["老照片", "修复", "翻新", "上色", "黑白上色", "去划痕", "restore", "colorize", "vintage"],
    controls: [
      slider("damageFix", "划痕折痕清除强度", "Scratch & Tear Removal", 85),
      slider("clarity", "清晰度与面部复原", "Detail Restoration", 75),
      chips("colorMode", "色彩还原方式", "Color Mode", [
        ["colorize", "黑白自然真实上色", "Natural Colorize", "为黑白或严重褪色画面赋予符合年代与真实物理规律的自然色彩，肤色红润真实、衣料与环境色调克制不艳俗"],
        ["restoreOriginal", "还原褪色原彩", "Restore Faded Color", "去除老照片发黄偏红的年代色偏，恢复清晰通透的真实白平衡与自然色彩"],
        ["keepBW", "保留高级黑白胶片质感", "Keep Crisp B&W", "保持经典高阶黑白影调，优化灰阶过渡与清晰度而不额外着色"]
      ], "colorize")
    ],
    build(v) {
      return assemblePrompt({
        task: "对破损模糊的老旧照片进行博物馆级高清复原，无痕修复物理损伤、重塑清晰自然五官与衣料质感，严格保留人物原本相貌特征。",
        details: [
          levelPhrase(v.damageFix, "物理损伤修复", ["轻度清理细小灰尘噪点", "自然去除折痕、水渍与轻微划痕", "彻底修复明显破损、折痕裂纹与褪色霉斑", "深度无痕重建严重受损与缺失边缘区域"]),
          levelPhrase(v.clarity, "画质高清重建", ["柔和去雾并轻微提锐", "恢复清晰真实的五官轮廓与发丝纹理", "大幅提升面部毛孔、衣物织纹与背景细节清晰度", "现代高像素相机直出级极致清晰复原且拒绝塑料磨皮感"]),
          chipPrompt(this, "colorMode", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  },
  {
    id: "cleanup-shadow-reflection",
    category: "cleanup",
    title: "杂乱阴影与油光消除",
    titleEn: "Harsh Shadow & Shine Removal",
    summary: "清除落在人物脸上的杂乱树影/鼻影、额头出油反光或玻璃杂乱倒影，让画面回归干净通透。",
    summaryEn: "Eliminate distracting harsh shadows on faces, oily skin hotspots, or messy reflections cleanly.",
    tags: ["去阴影", "去油光", "树影", "脏影", "高光油光", "反光", "shadow removal", "de-shine"],
    controls: [
      slider("shadowClean", "杂乱阴影抚平", "Harsh Shadow Soften", 75, { desc: "清除切过面部或身体的杂乱硬阴影" }),
      slider("oilControl", "面部油光哑光控制", "Skin Oil Control", 60, { desc: "压制T区额头鼻梁多余油亮反光，保留健康微光" }),
      toggle("keepVolume", "保持面部正常立体光影", "Keep Natural Contour", true, "仅消除干扰性的杂乱投影与油光斑，完整保留符合主光方向的正常立体明暗结构")
    ],
    build(v) {
      return assemblePrompt({
        task: "清理画面人物面部与衣物上的杂乱硬阴影、过亮出油光斑及干扰反光，使皮肤与布料明暗过渡均匀干净。",
        details: [
          levelPhrase(v.shadowClean, "杂乱阴影清理", ["柔化面部边缘生硬暗影", "均匀抹除落在脸部或衣面的干扰性杂乱树影与断层影", "彻底清除难看的局部强阴影并无缝还原受光肤色", "影棚级干净均匀的柔和受光过渡"]),
          levelPhrase(v.oilControl, "去油光修饰", ["轻度收敛鼻尖额头局部油光", "自然柔和T区油亮反光呈现清透丝绒妆感", "明显消除满面油光转为高级干净哑光肤质", "商业级极致干爽清透肌肤光泽"]),
          togglePrompt(this, "keepVolume", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "cleanup-cable-stand",
    category: "cleanup",
    title: "灯架电线与穿帮清理",
    titleEn: "Cables, Stands & Rig Cleanup",
    summary: "一键无痕擦除棚拍灯架、电源线、安全出口标志、垃圾桶及衣角穿帮夹子。",
    summaryEn: "Seamlessly erase studio light stands, power cables, exit signs, trash bins, and wardrobe clips.",
    tags: ["去电线", "灯架", "穿帮", "安全出口", "杂物", "清理", "cables", "light stand", "rig"],
    controls: [
      slider("cleanStrength", "穿帮元素清理彻底度", "Cleanup Thoroughness", 85),
      textField("extraTarget", "补充指定要去掉的穿帮物（选填）", "Specific Items (Optional)", {
        placeholder: "例如：背景绿色安全出口牌、地上的反光板和黑线",
        suggestions: ["绿色安全出口牌", "地面电线插座", "背景灯架反光板"]
      })
    ],
    build(v) {
      const target = cleanTextVal(v, "extraTarget");
      return assemblePrompt({
        task: "无痕清理画面中的拍摄穿帮物与现代视觉杂音，包括灯架、电线、插座、标识牌、地面杂物与衣物固定夹，自然补全被遮挡的背景纹理。",
        details: [
          levelPhrase(v.cleanStrength, "穿帮清理", ["清除最显眼的电线与穿帮杂物", "彻底擦除背景中的灯架、线缆、插座与标识牌", "深度净化画面中全部现代穿帮痕迹并严密延续墙地透视纹理", "商业广告级洁净无穿帮成片"]),
          target ? `重点确保彻底去除：${target}` : ""
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_PATTERN, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "fx-rain-droplets",
    category: "effects",
    title: "雨丝水滴与湿润玻璃",
    titleEn: "Rain Streaks & Wet Glass",
    summary: "添加自然电影感斜落雨丝、飞溅雨雾或前景挂珠雨窗效果，情绪故事感瞬间成型。",
    summaryEn: "Add cinematic falling rain streaks, mist splashes, or raindrop-covered foreground glass atmosphere.",
    tags: ["下雨", "雨丝", "雨滴", "雨天", "水滴", "玻璃", "情绪", "rain", "droplets"],
    controls: [
      chips("rainStyle", "雨景形式", "Rain Style", [
        ["fineRain", "细密电影斜雨丝", "Fine Cinema Rain", "在画面前中后景加入自然带动态模糊的细密斜落雨丝，逆光处微微泛亮，远景略带朦胧雨雾"],
        ["heavyRain", "倾盆动感暴雨", "Heavy Dynamic Rain", "加入富有视觉张力的密集雨丝，人物肩头与地面呈现细腻水花溅射与湿润高光反射"],
        ["windowGlass", "隔窗雨滴前景", "Rainy Window Glass", "在镜头极近前景营造一层带有清晰透明水珠与滑落水痕的玻璃质感，透过雨窗望向清晰主体"]
      ], "fineRain"),
      slider("density", "雨势与氛围浓度", "Rain Density", 55),
      toggle("wetEnv", "联动环境湿润冷调氛围", "Sync Damp Atmosphere", true, "轻微压低环境高光燥感并增添微润空气冷调反射，使雨丝与原场景光影浑然一体")
    ],
    build(v) {
      return assemblePrompt({
        task: "在严格保留原图人物五官、姿态与构图的前提下，为画面注入具有真实景深层次与光学折射的电影级雨景特效。",
        details: [
          chipPrompt(this, "rainStyle", v),
          levelPhrase(v.density, "雨滴密度", ["稀疏含蓄的初雨点缀", "自然舒适的中等电影感雨势", "浓郁湿润的明显降雨与前景虚化雨滴", "极具情绪冲击力的磅礴雨幕氛围"]),
          togglePrompt(this, "wetEnv", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "fx-snow-winter",
    category: "effects",
    title: "漫天飘雪与冬日冷雾",
    titleEn: "Falling Snow & Winter Mist",
    summary: "加入近大远小带景深虚化的自然飘雪、微弱呼气白雾与清冷浪漫的冬日氛围。",
    summaryEn: "Add depth-layered falling snowflakes, crisp cold air mist, and romantic winter atmosphere.",
    tags: ["下雪", "飘雪", "雪花", "冬天", "冷雾", "snow", "snowflakes", "winter"],
    controls: [
      slider("density", "雪花飘落密度", "Snow Density", 55),
      slider("bokehFlakes", "前景大颗虚化雪花", "Foreground Bokeh Snow", 50),
      toggle("coldTint", "叠加清冷冬日空气感", "Crisp Winter Air", true, "背景融入淡淡清冷冬日薄雾与冷白空气透视，人物发丝与肩头点缀极少量自然落雪，面部保持清晰干净不被遮挡")
    ],
    build(v) {
      return assemblePrompt({
        task: "在严格保留原图人物与主体构图的前提下，叠加具有近景大光圈虚化与远景细腻层次的电影级冬日飘雪特效。",
        details: [
          levelPhrase(v.density, "飘雪密度", ["零星浪漫的轻盈初雪", "自然唯美的中等漫天飘雪", "密集富有动感的冬日大雪纷飞", "极富戏剧氛围的暴风雪感飘雪（避开遮挡面部五官）"]),
          levelPhrase(v.bokehFlakes, "前景焦外雪花", ["基本保持细小均匀雪粒", "前景适当点缀柔和半透明的焦外大光斑雪花", "丰富立体的大光圈镜头前虚化雪片纵深感", "梦幻电影级浓郁前景散景雪花"]),
          togglePrompt(this, "coldTint", v)
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT, GUARDRAIL_OPTICS]
      });
    }
  },
  {
    id: "other-doodle-mixed",
    category: "other",
    title: "实景手绘涂鸦与拼贴",
    titleEn: "Real Photo + 2D Doodle Art",
    summary: "保留真实摄影主体，在周围巧妙叠绘白色马克笔线条、可爱涂鸦或杂志风排版装饰。",
    summaryEn: "Keep the real photo intact while blending playful white-marker doodles, whimsical wings, or editorial graphics around it.",
    tags: ["涂鸦", "手绘", "拼贴", "马克笔", "杂志", "小红书", "创意", "doodle", "mixed media"],
    controls: [
      chips("style", "涂鸦装饰风格", "Doodle Style", [
        ["whiteMarker", "白色马克笔极简线稿", "White Marker Line Art", "在真实照片主体周围用灵动俏皮的白色马克笔手绘涂鸦线条（如星星、小闪电、虚线箭头、手绘光环与简笔小翅膀），形成3D实景与2D手绘碰撞的创意视觉"],
        ["neonSticker", "彩色潮流贴纸涂鸦", "Colorful Pop Doodles", "围绕主体点缀活泼亮眼的荧光涂鸦线条、潮流手绘气泡与波普创意贴纸元素，年轻时尚"],
        ["editorialMag", "时尚杂志排版艺术", "Editorial Magazine", "为照片四周巧妙叠加克制高级的时尚杂志极简几何线框、手写体装饰笔触与呼吸感视觉层次"]
      ], "whiteMarker"),
      slider("amount", "涂鸦元素丰富度", "Doodle Density", 55),
      textField("motif", "想画的涂鸦元素（选填）", "Custom Motifs (Optional)", {
        placeholder: "例如：手绘小猫耳朵、发光小翅膀、爱心虚线",
        suggestions: ["手绘小翅膀与星星", "发光王冠与爱心", "潮流闪电与音符"]
      })
    ],
    build(v) {
      const motif = cleanTextVal(v, "motif");
      return assemblePrompt({
        task: "保留原摄影照片主体与真实质感的完整清晰度，在画面周围与前景巧妙融入实景+2D手绘涂鸦的混媒（Mixed Media）创意视觉效果。",
        details: [
          chipPrompt(this, "style", v),
          levelPhrase(v.amount, "涂鸦装饰密度", ["仅在局部角落点缀极简几笔灵动线条", "围绕主体错落分布适中且有呼吸感的创意手绘元素", "丰富有趣、充满视觉张力的环绕涂鸦装饰", "高密度杂志潮牌海报级手绘混媒视觉"]),
          motif ? `手绘涂鸦内容重点包含：${motif}` : "",
          "手绘线条干净利落且绝不遮挡人物五官面部"
        ],
        guardrails: [GUARDRAIL_IDENTITY, GUARDRAIL_PORTRAIT]
      });
    }
  }
];

export const EFFECT_PRESETS = Object.freeze(
  RAW_EFFECT_PRESETS.map((preset) => Object.freeze({
    ...preset,
    controls: Object.freeze((preset.controls || []).map((c) => Object.freeze(c))),
    tags: Object.freeze([...(preset.tags || [])])
  }))
);

const CATEGORY_MAP = new Map(EFFECT_CATEGORIES.map((c) => [c.id, c]));
const PRESET_MAP = new Map(EFFECT_PRESETS.map((p) => [p.id, p]));

export function getEffectCategoryById(categoryId) {
  return CATEGORY_MAP.get(String(categoryId || "").trim()) || null;
}

export function getEffectPresetById(presetId) {
  return PRESET_MAP.get(String(presetId || "").trim()) || null;
}

export function getEffectCategoryIcon(categoryId) {
  return EFFECT_CATEGORY_ICONS[String(categoryId || "all")] || EFFECT_CATEGORY_ICONS.other;
}

export function getEffectCategoryCounts() {
  const counts = {};
  EFFECT_CATEGORIES.forEach((c) => {
    counts[c.id] = 0;
  });
  EFFECT_PRESETS.forEach((p) => {
    counts[p.category] = (counts[p.category] || 0) + 1;
  });
  return counts;
}

export function getDefaultControlValues(preset) {
  const out = {};
  if (!preset || !Array.isArray(preset.controls)) return out;
  preset.controls.forEach((ctrl) => {
    out[ctrl.id] = ctrl.default;
  });
  return out;
}

export function normalizeControlValues(preset, rawValues = {}) {
  const defaults = getDefaultControlValues(preset);
  if (!preset || !Array.isArray(preset.controls)) return defaults;
  const source = rawValues && typeof rawValues === "object" ? rawValues : {};
  const out = { ...defaults };
  preset.controls.forEach((ctrl) => {
    if (!(ctrl.id in source)) return;
    const raw = source[ctrl.id];
    if (ctrl.type === "slider") {
      const n = Number(raw);
      if (Number.isFinite(n)) {
        const min = Number(ctrl.min ?? 0);
        const max = Number(ctrl.max ?? 100);
        out[ctrl.id] = Math.min(max, Math.max(min, n));
      }
    } else if (ctrl.type === "chips") {
      const str = String(raw || "");
      if ((ctrl.options || []).some((o) => o.value === str)) {
        out[ctrl.id] = str;
      }
    } else if (ctrl.type === "toggle") {
      out[ctrl.id] = Boolean(raw);
    } else if (ctrl.type === "text") {
      out[ctrl.id] = String(raw == null ? "" : raw).slice(0, 300);
    }
  });
  return out;
}

export function hasNonDefaultControlValues(preset, values = {}, extraNote = "") {
  if (String(extraNote || "").trim()) return true;
  if (!preset || !Array.isArray(preset.controls)) return false;
  const defaults = getDefaultControlValues(preset);
  const current = normalizeControlValues(preset, values);
  return preset.controls.some((ctrl) => current[ctrl.id] !== defaults[ctrl.id]);
}

export function compileEffectPrompt(presetOrId, rawValues = {}, extraNote = "") {
  const preset = typeof presetOrId === "string" ? getEffectPresetById(presetOrId) : presetOrId;
  if (!preset || typeof preset.build !== "function") return "";
  const values = normalizeControlValues(preset, rawValues);
  const basePrompt = String(preset.build(values) || "").trim();
  const note = String(extraNote || "").trim();
  if (!note) return basePrompt;
  if (basePrompt.includes("【补充微调】")) return basePrompt;
  return `${basePrompt}\n【补充微调】${note}`;
}

function compactSubsequenceMatch(text, query, maxGap = 2) {
  let ti = 0;
  let qi = 0;
  let last = -1;
  while (ti < text.length && qi < query.length) {
    if (text[ti] === query[qi]) {
      if (last < 0 || ti - last - 1 <= maxGap) {
        last = ti;
        qi += 1;
      }
    }
    ti += 1;
  }
  return qi === query.length;
}

function scoreField(text, query, { allowPinyin = true } = {}) {
  const q = String(query || "").trim().toLowerCase();
  if (!q || !text) return 0;
  const hay = String(text).toLowerCase();
  if (hay.includes(q)) return 100;
  if (allowPinyin && q.length >= 2) {
    const py = toPinyinInitials(text);
    if (py.includes(q)) return 80;
    if (q.length >= 3 && compactSubsequenceMatch(py, q, 2)) return 65;
  }
  if (q.length >= 2 && compactSubsequenceMatch(hay, q, 2)) return 60;
  return 0;
}

export function searchEffectPresets({ categoryId = "", keyword = "", favoritesOnly = false, favoriteIds = [] } = {}) {
  const favSet = new Set((Array.isArray(favoriteIds) ? favoriteIds : []).map((id) => String(id)));
  const q = String(keyword || "").trim();
  const cat = String(categoryId || "").trim();

  let list = EFFECT_PRESETS.slice();
  if (cat && !q) {
    list = list.filter((p) => p.category === cat);
  }
  if (favoritesOnly) {
    list = list.filter((p) => favSet.has(p.id));
  }
  if (!q) {
    return list.sort((a, b) => {
      const af = favSet.has(a.id) ? 1 : 0;
      const bf = favSet.has(b.id) ? 1 : 0;
      if (af !== bf) return bf - af;
      return 0;
    });
  }

  const scored = [];
  list.forEach((preset) => {
    const catObj = getEffectCategoryById(preset.category);
    let score = 0;
    score = Math.max(score, scoreField(preset.title, q) * 1.0);
    score = Math.max(score, scoreField(preset.titleEn, q, { allowPinyin: false }) * 0.9);
    for (const tag of (preset.tags || [])) {
      score = Math.max(score, scoreField(tag, q) * 0.85);
    }
    score = Math.max(score, scoreField(catObj ? catObj.name : "", q) * 0.6);
    score = Math.max(score, scoreField(catObj ? catObj.nameEn : "", q, { allowPinyin: false }) * 0.55);
    if (String(`${preset.summary} ${preset.summaryEn}`).toLowerCase().includes(q.toLowerCase())) {
      score = Math.max(score, 35);
    }
    if (score > 0) {
      scored.push({ preset, score: score + (favSet.has(preset.id) ? 5 : 0) });
    }
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.map((item) => item.preset);
}
