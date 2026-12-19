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

const CATEGORY_MAP = new Map(EFFECT_CATEGORIES.map((c) => [c.id, c]));
export function getEffectCategoryById(categoryId) {
  return CATEGORY_MAP.get(String(categoryId || "").trim()) || null;
}

export function getEffectCategoryIcon(categoryId) {
  return EFFECT_CATEGORY_ICONS[String(categoryId || "all")] || EFFECT_CATEGORY_ICONS.other;
}
