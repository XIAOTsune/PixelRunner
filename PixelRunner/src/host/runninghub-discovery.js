import { getRunningHubRegionConfig, resolveRunningHubRegion } from "./runninghub-region.js";
import { getLocale, isEnglish, normalizeLocale } from "../shared/i18n.js";

export const CREATOR_PROFILES = Object.freeze({
  cn: Object.freeze({
    userId: "1981603181308289026",
    name: "TSUNE",
    profileUrl: "https://www.runninghub.cn/user-center/1981603181308289026"
  }),
  global: Object.freeze({
    userId: "2068544499604611073",
    name: "TSUNE",
    profileUrl: "https://www.runninghub.ai/user-center/2068544499604611073"
  })
});

const VIDEO_TAG_PATTERN = /(?:图生视频|文生视频|视频生视频|视频处理|视频换|数字人|动作迁移|对口型|音频|配音|语音合成|动画生成|image[\s-]*to[\s-]*video|text[\s-]*to[\s-]*video|video[\s-]*to[\s-]*video|video\s*editing|motion\s*transfer|lip[\s-]*sync|audio|dubbing|\bi2v\b|\bt2v\b|\bv2v\b)/i;
const VIDEO_TITLE_PATTERN = /(?:图生视频|文生视频|视频生视频|视频换[人脸装]|视频生成|短剧|漫剧|数字人|对口型|动作迁移|动态视频|配音|音视频|image[\s-]*to[\s-]*video|text[\s-]*to[\s-]*video|video[\s-]*to[\s-]*video|micro[\s-]*drama|video\s*dubbing|liveportrait|\bi2v\b|\bt2v\b|\bv2v\b|\.mp4\b)/i;
const VIDEO_NODE_PATTERN = /(?:video|audio|sound|voice|speech|lip[\s_-]*sync|frame[\s_-]*count|num[\s_-]*frames|\bfps\b|duration)/i;
const IMAGE_NODE_PATTERN = /(?:loadimage|image|img|photo|picture|reference[\s_-]*image|mask)/i;
const IMG2IMG_HINT_PATTERN = /(?:图生图|换背景|换装|扩图|补图|溶图|打光|磨皮|抠图|放大|超清|修复|洗图|重绘|局部|参考|迁移|美颜|证件照|去水印|图像编辑|图像增强|img2img|image[\s-]*to[\s-]*image|\bi2i\b|inpaint|outpaint|upscale|matting|relight|retouch|restoration|edit|background\s*swap)/i;
const MULTI_IMG_HINT_PATTERN = /(?:双图|多图|融合|换衣|换装|参考姿势|合影|multi[\s-]*image|dual[\s-]*image|multi[\s-]*view)/i;
const TEXT2IMG_HINT_PATTERN = /(?:文生图|text[\s-]*to[\s-]*image|\bt2i\b)/i;

function normalizeText(value) {
  return String(value == null ? "" : value).trim();
}

export function stripHtmlToText(value) {
  const raw = String(value == null ? "" : value);
  if (!raw) return "";
  return raw
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function toSafeCount(value) {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
}

function isVideoMediaUrl(url) {
  return /\.(?:mp4|webm|mov|m4v|avi)(?:$|[?#])/i.test(String(url || ""));
}

function resolveDiscoveryLocale(payload, options = {}) {
  const explicit = normalizeText(payload?.locale || options?.locale);
  if (explicit) return normalizeLocale(explicit);
  return normalizeLocale(getLocale());
}

function extractTagLabels(rawTags, locale = getLocale()) {
  if (!Array.isArray(rawTags)) return [];
  const useEnglish = isEnglish(locale);
  const seen = new Set();
  const labels = [];
  for (const tag of rawTags) {
    if (!tag) continue;
    const candidates = typeof tag === "string"
      ? [tag]
      : useEnglish
        ? [tag.nameEn, tag.labels, tag.name]
        : [tag.name, tag.labels, tag.nameEn];
    for (const candidate of candidates) {
      const text = normalizeText(candidate);
      if (!text || text.toUpperCase() === "IOS") continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      labels.push(text);
      break;
    }
  }
  return labels.slice(0, 6);
}

function extractAllTagTokens(rawTags) {
  if (!Array.isArray(rawTags)) return "";
  return rawTags
    .map((tag) => {
      if (!tag) return "";
      if (typeof tag === "string") return tag;
      return [tag.name, tag.nameEn, tag.labels].filter(Boolean).join(" ");
    })
    .filter(Boolean)
    .join(" ");
}

function resolveCoverImage(record) {
  const direct = normalizeText(record?.thumbnailUrl || record?.previewImage || record?.cover || record?.coverUrl);
  if (direct && !isVideoMediaUrl(direct)) return direct;
  const covers = Array.isArray(record?.covers) ? record.covers : [];
  for (const cover of covers) {
    const thumb = normalizeText(cover?.thumbnailUri);
    const url = normalizeText(cover?.url);
    if (url && !isVideoMediaUrl(url)) return thumb || url;
  }
  for (const cover of covers) {
    const thumb = normalizeText(cover?.thumbnailUri);
    if (thumb) return thumb;
  }
  return direct;
}

function hasVideoCover(record) {
  const covers = Array.isArray(record?.covers) ? record.covers : [];
  if (!covers.length) return isVideoMediaUrl(record?.thumbnailUrl);
  return covers.every((cover) => isVideoMediaUrl(cover?.url));
}

export function classifyWebappIoType(inputNodes, meta = {}) {
  const tagText = typeof meta.tagText === "string" ? meta.tagText : extractAllTagTokens(meta.tags);
  const titleText = `${normalizeText(meta.name)} ${normalizeText(meta.description)}`;
  const videoByMeta = Boolean(
    meta.videoCover ||
    VIDEO_TAG_PATTERN.test(tagText) ||
    VIDEO_TITLE_PATTERN.test(titleText)
  );

  if (Array.isArray(inputNodes) && inputNodes.length > 0) {
    let imageCount = 0;
    let videoNodeCount = 0;
    for (const node of inputNodes) {
      if (!node || typeof node !== "object") continue;
      const fieldType = normalizeText(node.fieldType || node.type).toUpperCase();
      const nodeName = normalizeText(node.nodeName);
      const fieldName = normalizeText(node.fieldName || node.name);
      const desc = `${normalizeText(node.description)} ${normalizeText(node.descriptionCn)} ${normalizeText(node.descriptionEn)}`;
      const combined = `${nodeName} ${fieldName} ${desc}`;

      if (fieldType === "VIDEO" || fieldType === "AUDIO") {
        videoNodeCount += 1;
        continue;
      }
      if (fieldType === "IMAGE") {
        imageCount += 1;
        continue;
      }
      if (VIDEO_NODE_PATTERN.test(`${nodeName} ${fieldName}`)) {
        videoNodeCount += 1;
        continue;
      }
      if (IMAGE_NODE_PATTERN.test(`${nodeName} ${fieldName}`) && !/prompt|text|seed|size|width|height/i.test(fieldName)) {
        imageCount += 1;
      }
    }

    const likelyVideo = videoByMeta || videoNodeCount > 0;
    const ioType = imageCount === 0
      ? "text2img"
      : imageCount === 1
        ? "img2img"
        : "multi-img";

    return {
      ioType,
      imageCount,
      likelyVideo,
      hasSchema: true
    };
  }

  // Fallback heuristic before detail inspection
  const combined = `${titleText} ${tagText}`;
  let ioType = "unknown";
  if (MULTI_IMG_HINT_PATTERN.test(combined)) ioType = "multi-img";
  else if (TEXT2IMG_HINT_PATTERN.test(combined) && !IMG2IMG_HINT_PATTERN.test(combined)) ioType = "text2img";
  else if (IMG2IMG_HINT_PATTERN.test(combined)) ioType = "img2img";

  return {
    ioType,
    imageCount: null,
    likelyVideo: videoByMeta,
    hasSchema: false
  };
}

export function normalizeDiscoveryItem(raw, region, source = "square", locale = getLocale()) {
  if (!raw || typeof raw !== "object") return null;
  const resolvedRegion = resolveRunningHubRegion({ region });
  const resolvedLocale = normalizeLocale(locale);
  const useEnglish = isEnglish(resolvedLocale);
  const config = getRunningHubRegionConfig(resolvedRegion);
  const appId = normalizeText(raw.webappId || raw.id);
  if (!appId) return null;

  const name = (useEnglish
    ? normalizeText(raw.webappNameEn || raw.nameEn || raw.titleEn || raw.webappName || raw.name || raw.title)
    : normalizeText(raw.webappNameCn || raw.webappNameZh || raw.nameCn || raw.nameZh || raw.titleCn || raw.titleZh || raw.webappName || raw.name || raw.title)
  ) || `AI App ${appId}`;
  const description = stripHtmlToText(
    useEnglish
      ? (raw.introEn || raw.descriptionEn || raw.intro || raw.description)
      : (raw.introCn || raw.introZh || raw.descriptionCn || raw.descriptionZh || raw.intro || raw.description)
  );
  const previewImage = resolveCoverImage(raw);
  const tags = extractTagLabels(raw.tags, resolvedLocale);
  const tagText = extractAllTagTokens(raw.tags);
  const videoCover = hasVideoCover(raw);
  const classified = classifyWebappIoType(raw.inputNodes, { name, description, tagText, videoCover });

  const stats = raw.statisticsInfo && typeof raw.statisticsInfo === "object" ? raw.statisticsInfo : {};
  const owner = raw.owner && typeof raw.owner === "object" ? raw.owner : {};

  return {
    appId,
    region: resolvedRegion,
    name,
    description,
    previewImage,
    ownerId: normalizeText(owner.id || raw.userId),
    ownerName: normalizeText(owner.name || raw.author || raw.nickname),
    ownerAvatar: normalizeText(owner.avatar),
    useCount: toSafeCount(raw.useCount ?? stats.useCount),
    collectCount: toSafeCount(raw.collectCount ?? stats.collectCount),
    likeCount: toSafeCount(raw.likeCount ?? stats.likeCount),
    tags,
    pinned: Boolean(raw.topFlag),
    carefullyChosen: Boolean(raw.carefullyChosen),
    likelyVideo: classified.likelyVideo,
    ioType: classified.ioType,
    imageCount: classified.imageCount,
    hasSchema: classified.hasSchema,
    detailUrl: `${config.baseUrl}/ai-detail/${encodeURIComponent(appId)}`,
    source
  };
}

function createDiscoveryError(message, code = "NETWORK", status = 0) {
  const error = new Error(String(message || "RunningHub 列表获取失败"));
  error.code = code;
  error.status = status;
  return error;
}

async function postRunningHubDiscovery(apiBaseUrl, region, pathname, payload, options = {}) {
  const fetchImpl = typeof options.fetchImpl === "function" ? options.fetchImpl : globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw createDiscoveryError("当前运行环境不支持网络请求", "NETWORK", 0);
  }
  const timeoutMs = Math.max(4000, Number(options.timeoutMs) || 12000);
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => {
        try {
          controller.abort();
        } catch (_) {}
      }, timeoutMs)
    : null;

  try {
    const locale = resolveDiscoveryLocale(options, options);
    const useEnglish = isEnglish(locale);
    const response = await fetchImpl(`${apiBaseUrl}${pathname}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        client: "WEB",
        "X-RH-Lang": useEnglish ? "en" : "zh",
        "User-Language": useEnglish ? "en_US" : "zh_CN",
        "Accept-Language": useEnglish ? "en-US,en;q=0.9" : "zh-CN,zh;q=0.9",
        Origin: apiBaseUrl,
        Referer: `${apiBaseUrl}/ai-apps`
      },
      body: JSON.stringify(payload || {}),
      signal: controller ? controller.signal : undefined
    });

    const cfMitigated = typeof response.headers?.get === "function"
      ? String(response.headers.get("cf-mitigated") || "")
      : "";
    const text = await response.text();
    if (cfMitigated || /cf-turnstile|just a moment|challenge-platform/i.test(text)) {
      throw createDiscoveryError("RunningHub 触发了访问验证，请改为浏览器打开查看。", "BLOCKED", response.status);
    }
    if (response.status === 401 || response.status === 403) {
      throw createDiscoveryError("该列表接口当前需要登录或暂不可访问。", "AUTH_REQUIRED", response.status);
    }

    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_) {
      throw createDiscoveryError(`RunningHub 返回格式异常（HTTP ${response.status}）`, "NETWORK", response.status);
    }

    if (!response.ok || (json && json.code !== undefined && Number(json.code) !== 0)) {
      const code = Number(json?.code);
      if (code === 401 || code === 412) {
        throw createDiscoveryError("RunningHub 列表接口需要网页登录态。", "AUTH_REQUIRED", response.status);
      }
      throw createDiscoveryError(
        normalizeText(json?.msg) || `RunningHub 请求失败（HTTP ${response.status}）`,
        "NETWORK",
        response.status
      );
    }

    return json?.data ?? null;
  } catch (error) {
    if (error && (error.code === "BLOCKED" || error.code === "AUTH_REQUIRED" || error.code === "NETWORK")) {
      throw error;
    }
    if (error && error.name === "AbortError") {
      throw createDiscoveryError("连接 RunningHub 超时，请稍后重试。", "NETWORK", 0);
    }
    throw createDiscoveryError(error?.message || "连接 RunningHub 失败，请检查网络。", "NETWORK", 0);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function deduplicateItems(items) {
  const seen = new Set();
  const output = [];
  for (const item of items) {
    if (!item || !item.appId || seen.has(item.appId)) continue;
    seen.add(item.appId);
    output.push(item);
  }
  return output;
}

export function getCreatorProfile(region) {
  const resolvedRegion = resolveRunningHubRegion({ region });
  return CREATOR_PROFILES[resolvedRegion] || CREATOR_PROFILES.cn;
}

export async function listRunningHubCreatorApps(args = [], options = {}) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const region = resolveRunningHubRegion(payload);
  const locale = resolveDiscoveryLocale(payload, options);
  const config = getRunningHubRegionConfig(region);
  const creator = getCreatorProfile(region);
  const userId = normalizeText(payload.userId || creator.userId);
  const page = Math.max(1, Number(payload.page) || 1);
  const pageSize = Math.min(60, Math.max(1, Number(payload.pageSize) || 50));

  if (!userId) {
    throw createDiscoveryError("尚未配置当前区域的创作者主页 ID。", "CONFIG", 0);
  }

  const data = await postRunningHubDiscovery(
    config.baseUrl,
    region,
    "/api/webapp/user/list",
    {
      size: pageSize,
      current: page,
      userId,
      fromId: ""
    },
    { ...options, locale }
  );

  const rawRecords = Array.isArray(data?.records) ? data.records : [];
  const normalized = deduplicateItems(
    rawRecords.map((record) => normalizeDiscoveryItem(record, region, "creator", locale))
  );
  // Keep pinned items first while preserving RunningHub order within each group.
  normalized.sort((a, b) => Number(b.pinned) - Number(a.pinned));

  const total = Math.max(normalized.length, toSafeCount(data?.total));
  const pages = toSafeCount(data?.pages);
  const hasMore = pages > 0 ? page < pages : rawRecords.length >= pageSize && normalized.length < total;

  return {
    ok: true,
    region,
    locale,
    creator: {
      userId,
      name: normalized[0]?.ownerName || creator.name,
      avatar: normalized[0]?.ownerAvatar || "",
      profileUrl: `${config.baseUrl}/user-center/${encodeURIComponent(userId)}`
    },
    items: normalized,
    total,
    page,
    pageSize,
    hasMore
  };
}

export async function searchRunningHubAiApps(args = [], options = {}) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const region = resolveRunningHubRegion(payload);
  const locale = resolveDiscoveryLocale(payload, options);
  const config = getRunningHubRegionConfig(region);
  const page = Math.max(1, Number(payload.page) || 1);
  const pageSize = Math.min(40, Math.max(1, Number(payload.pageSize) || 20));
  const search = normalizeText(payload.search || payload.keyword);
  const sort = normalizeText(payload.sort).toUpperCase();

  const requestBody = {
    size: pageSize,
    current: page
  };
  if (search) requestBody.search = search;
  if (["RECOMMEND", "HOT", "NEW"].includes(sort)) requestBody.sort = sort;

  const data = await postRunningHubDiscovery(
    config.baseUrl,
    region,
    "/api/webapp/list",
    requestBody,
    { ...options, locale }
  );

  const rawRecords = Array.isArray(data?.records) ? data.records : [];
  const normalized = deduplicateItems(
    rawRecords.map((record) => normalizeDiscoveryItem(record, region, "square", locale))
  );

  const total = toSafeCount(data?.total);
  const pages = toSafeCount(data?.pages);
  const hasMore = pages > 0 ? page < pages : rawRecords.length >= pageSize;

  return {
    ok: true,
    region,
    locale,
    search,
    sort: requestBody.sort || "",
    items: normalized,
    total,
    page,
    pageSize,
    hasMore,
    browseUrl: `${config.baseUrl}/ai-apps`
  };
}

export async function inspectRunningHubWebapp(args = [], options = {}) {
  const payload = args && args[0] && typeof args[0] === "object" ? args[0] : {};
  const region = resolveRunningHubRegion(payload);
  const locale = resolveDiscoveryLocale(payload, options);
  const config = getRunningHubRegionConfig(region);
  const appId = normalizeText(payload.appId || payload.id);
  if (!appId) {
    throw createDiscoveryError("缺少有效的 RunningHub 应用 ID。", "INVALID", 0);
  }

  const data = await postRunningHubDiscovery(
    config.baseUrl,
    region,
    "/api/webapp/detail",
    {
      id: appId,
      webappId: appId
    },
    { ...options, locale }
  );

  if (!data || typeof data !== "object") {
    throw createDiscoveryError("未获取到该应用的详情信息。", "NETWORK", 0);
  }

  const normalized = normalizeDiscoveryItem({ ...data, webappId: appId }, region, "detail", locale);
  return {
    ok: true,
    region,
    locale,
    appId,
    name: normalized?.name || "",
    description: normalized?.description || "",
    previewImage: normalized?.previewImage || "",
    tags: normalized?.tags || [],
    ioType: normalized?.ioType || "unknown",
    imageCount: normalized?.imageCount,
    likelyVideo: Boolean(normalized?.likelyVideo),
    hasSchema: Boolean(normalized?.hasSchema),
    inputCount: Array.isArray(data.inputNodes) ? data.inputNodes.length : 0,
    avgRunningSeconds: toSafeCount(data.avgRunningSeconds),
    runningSuccessRate: normalizeText(data.runningSuccessRate)
  };
}
