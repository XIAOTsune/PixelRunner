(function initAppDiscoveryModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});

  const LIST_CACHE_TTL_MS = 30 * 60 * 1000;
  const IO_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const IO_CACHE_MAX_ENTRIES = 300;
  const PROBE_CONCURRENCY = 2;

  const discoveryState = {
    source: "creator", // "creator" | "square"
    region: "",
    locale: "",
    keyword: "",
    sort: "RECOMMEND", // "RECOMMEND" | "HOT" | "NEW"
    ioFilter: "all", // "all" | "img2img" | "text2img" | "multi-img"
    hideVideo: true,
    loading: false,
    loadingMore: false,
    probing: false,
    error: "",
    errorCode: "",
    fromCache: false,
    creator: null,
    browseUrl: "",
    items: [],
    total: 0,
    page: 1,
    hasMore: false,
    addingAppIds: new Set(),
    inspectingAppIds: new Set(),
    bound: false,
    searchTimer: 0,
    requestSeq: 0,
    probeGeneration: 0
  };

  function pickText(zh, en, params) {
    return modules.i18n && typeof modules.i18n.pickLocaleText === "function"
      ? modules.i18n.pickLocaleText(zh, en, params)
      : zh;
  }

  function getRegion() {
    return modules.state.normalizeRunningHubRegion(modules.state.state.settings.runningHubRegion);
  }

  function getLocale() {
    if (modules.i18n && typeof modules.i18n.getLocale === "function") {
      return modules.i18n.getLocale();
    }
    const raw = String(modules.state?.state?.settings?.locale || "").trim().toLowerCase();
    return raw.startsWith("en") ? "en" : "zh-CN";
  }

  function getRegionBaseUrl(region = getRegion()) {
    return region === "global" ? "https://www.runninghub.ai" : "https://www.runninghub.cn";
  }

  function getCreatorFallbackUrl(region = getRegion()) {
    return region === "global"
      ? "https://www.runninghub.ai/user-center/2068544499604611073"
      : "https://www.runninghub.cn/user-center/1981603181308289026";
  }

  function readLocalCache(key, fallback) {
    try {
      if (typeof localStorage === "undefined") return fallback;
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeLocalCache(key, value) {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {}
  }

  function getIoCacheKey(region, appId, locale = getLocale()) {
    return `${region}:${locale}:${String(appId || "").trim()}`;
  }

  function readIoCacheEntry(region, appId, locale = getLocale()) {
    const cacheKey = modules.state.STORAGE_KEYS.DISCOVERY_IO_CACHE;
    const store = readLocalCache(cacheKey, {});
    const entry = store[getIoCacheKey(region, appId, locale)];
    if (!entry || typeof entry !== "object") return null;
    if (Date.now() - Number(entry.cachedAt || 0) > IO_CACHE_TTL_MS) return null;
    return entry;
  }

  function writeIoCacheEntry(region, appId, meta, locale = getLocale()) {
    const cacheKey = modules.state.STORAGE_KEYS.DISCOVERY_IO_CACHE;
    const store = readLocalCache(cacheKey, {});
    const key = getIoCacheKey(region, appId, locale);
    store[key] = {
      ioType: String(meta.ioType || "unknown"),
      imageCount: meta.imageCount == null ? null : Number(meta.imageCount),
      likelyVideo: Boolean(meta.likelyVideo),
      hasSchema: Boolean(meta.hasSchema),
      tags: Array.isArray(meta.tags) ? meta.tags.slice(0, 6) : [],
      description: String(meta.description || "").trim(),
      previewImage: String(meta.previewImage || "").trim(),
      avgRunningSeconds: Number(meta.avgRunningSeconds || 0),
      cachedAt: Date.now()
    };
    const entries = Object.entries(store);
    if (entries.length > IO_CACHE_MAX_ENTRIES) {
      entries.sort((a, b) => Number(b[1]?.cachedAt || 0) - Number(a[1]?.cachedAt || 0));
      writeLocalCache(cacheKey, Object.fromEntries(entries.slice(0, IO_CACHE_MAX_ENTRIES)));
      return;
    }
    writeLocalCache(cacheKey, store);
  }

  function getCreatorCacheKey(region, locale = getLocale()) {
    return `${region}:${locale}`;
  }

  function readCreatorCache(region, locale = getLocale()) {
    const cacheKey = modules.state.STORAGE_KEYS.DISCOVERY_LIST_CACHE;
    const store = readLocalCache(cacheKey, {});
    const entry = store[getCreatorCacheKey(region, locale)];
    if (!entry || !Array.isArray(entry.items)) return null;
    return {
      ...entry,
      fresh: Date.now() - Number(entry.cachedAt || 0) <= LIST_CACHE_TTL_MS
    };
  }

  function writeCreatorCache(region, data, locale = getLocale()) {
    const cacheKey = modules.state.STORAGE_KEYS.DISCOVERY_LIST_CACHE;
    const store = readLocalCache(cacheKey, {});
    store[getCreatorCacheKey(region, locale)] = {
      creator: data.creator || null,
      items: Array.isArray(data.items) ? data.items : [],
      total: Number(data.total || 0),
      hasMore: Boolean(data.hasMore),
      cachedAt: Date.now()
    };
    writeLocalCache(cacheKey, store);
  }

  function applyCachedIoToItem(item, region, locale = getLocale()) {
    if (!item || !item.appId) return item;
    const cached = readIoCacheEntry(region, item.appId, locale);
    if (!cached) return item;
    return {
      ...item,
      ioType: cached.ioType || item.ioType,
      imageCount: cached.imageCount != null ? cached.imageCount : item.imageCount,
      likelyVideo: Boolean(cached.likelyVideo || item.likelyVideo),
      hasSchema: Boolean(cached.hasSchema || item.hasSchema),
      tags: item.tags && item.tags.length ? item.tags : cached.tags || [],
      description: item.description || cached.description || "",
      previewImage: item.previewImage || cached.previewImage || "",
      avgRunningSeconds: cached.avgRunningSeconds || item.avgRunningSeconds || 0
    };
  }

  function findSavedApp(region, appId) {
    const normalizedId = modules.apps && typeof modules.apps.normalizeAppId === "function"
      ? modules.apps.normalizeAppId(appId)
      : String(appId || "").trim();
    return (Array.isArray(modules.state.state.apps) ? modules.state.state.apps : []).find(
      (app) =>
        modules.state.normalizeRunningHubRegion(app && app.region) === region &&
        String(app && app.appId || "").trim() === normalizedId
    ) || null;
  }

  function stripHtmlText(value) {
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

  function formatUseCount(count) {
    const value = Number(count || 0);
    if (!Number.isFinite(value) || value <= 0) return "";
    if (value >= 10000) return `${(value / 10000).toFixed(1).replace(/\.0$/, "")}w`;
    if (value >= 1000) return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`;
    return String(Math.floor(value));
  }

  function getIoBadgeMeta(item) {
    if (item.likelyVideo) {
      return { label: pickText("视频/音频", "Video/Audio"), tone: "warn" };
    }
    if (item.ioType === "text2img") {
      return { label: pickText("文生图", "Text2Img"), tone: "text" };
    }
    if (item.ioType === "img2img") {
      return { label: pickText("图生图", "Img2Img"), tone: "img" };
    }
    if (item.ioType === "multi-img") {
      const n = Number(item.imageCount || 0);
      return {
        label: n >= 2 ? pickText(`多图 · ${n}图`, `Multi · ${n}`) : pickText("多图参考", "Multi-Img"),
        tone: "multi"
      };
    }
    return { label: pickText("待识别", "Unchecked"), tone: "muted" };
  }

  function getVisibleItems() {
    const keyword = String(discoveryState.keyword || "").trim();
    return discoveryState.items.filter((item) => {
      if (!item) return false;
      if (discoveryState.hideVideo && item.likelyVideo) return false;
      if (discoveryState.source === "creator" && keyword) {
        const haystack = `${item.name || ""} ${item.appId || ""} ${item.description || ""} ${(item.tags || []).join(" ")}`;
        if (!modules.state.fuzzyMatchText(haystack, keyword)) return false;
      }
      if (discoveryState.ioFilter !== "all") {
        if (item.ioType !== discoveryState.ioFilter) return false;
      }
      return true;
    });
  }

  function setStatus(message, type = "info") {
    const el = modules.runtime.getById("appDiscoverStatus");
    if (el) modules.runtime.setSummaryStatus(el, message, type);
  }

  function updateHeaderControls() {
    const runtime = modules.runtime;
    const region = getRegion();
    const regionBadge = runtime.getById("appDiscoverRegionBadge");
    if (regionBadge) {
      regionBadge.textContent = region === "global"
        ? pickText("国际版 · runninghub.ai", "Global · runninghub.ai")
        : pickText("国内版 · runninghub.cn", "CN · runninghub.cn");
    }

    document.querySelectorAll("[data-discover-source]").forEach((btn) => {
      const active = btn.getAttribute("data-discover-source") === discoveryState.source;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    document.querySelectorAll("[data-discover-io]").forEach((btn) => {
      const active = btn.getAttribute("data-discover-io") === discoveryState.ioFilter;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    const hideVideoInput = runtime.getById("appDiscoverHideVideoInput");
    if (hideVideoInput) hideVideoInput.checked = discoveryState.hideVideo;

    const sortSelect = runtime.getById("appDiscoverSortInput");
    if (sortSelect) {
      sortSelect.hidden = discoveryState.source !== "square";
      sortSelect.value = discoveryState.sort;
    }

    const searchInput = runtime.getById("appDiscoverSearchInput");
    if (searchInput) {
      searchInput.placeholder = discoveryState.source === "creator"
        ? pickText("筛选作者应用名称、标签或 ID", "Filter creator apps by name, tag, or ID")
        : pickText("搜索 RunningHub AI 应用广场（如：人像、扩图、磨皮）", "Search RunningHub AI Apps (e.g. portrait, upscale)");
    }

    const externalBtn = runtime.getById("btnDiscoverOpenExternal");
    if (externalBtn) {
      externalBtn.textContent = discoveryState.source === "creator"
        ? pickText("作者主页 ↗", "Creator Page ↗")
        : pickText("AI 应用广场 ↗", "AI Apps ↗");
    }
  }

  function render() {
    const runtime = modules.runtime;
    const listEl = runtime.getById("appDiscoverList");
    const moreWrap = runtime.getById("appDiscoverLoadMoreWrap");
    const moreBtn = runtime.getById("btnDiscoverLoadMore");
    const fallbackEl = runtime.getById("appDiscoverFallback");
    const region = getRegion();
    updateHeaderControls();
    if (!listEl) return;

    const visible = getVisibleItems();
    const hiddenVideoCount = discoveryState.hideVideo
      ? discoveryState.items.filter((item) => item && item.likelyVideo).length
      : 0;

    if (fallbackEl) {
      if (discoveryState.error && visible.length === 0) {
        fallbackEl.hidden = false;
        const msgEl = runtime.getById("appDiscoverFallbackMsg");
        if (msgEl) msgEl.textContent = discoveryState.error;
      } else {
        fallbackEl.hidden = true;
      }
    }

    if (discoveryState.loading && discoveryState.items.length === 0) {
      listEl.innerHTML = `<div class="picker-empty discover-empty"><strong>${runtime.escapeHtml(pickText("正在从 RunningHub 加载应用…", "Loading apps from RunningHub..."))}</strong><p>${runtime.escapeHtml(pickText("首次加载可能需要几秒，加载后会自动本地缓存。", "First load may take a few seconds and will be cached locally."))}</p></div>`;
      if (moreWrap) moreWrap.hidden = true;
      return;
    }

    if (visible.length === 0) {
      const hasRaw = discoveryState.items.length > 0;
      const title = discoveryState.error
        ? pickText("暂时无法直连获取列表", "Unable to fetch list right now")
        : hasRaw && discoveryState.ioFilter !== "all"
          ? pickText("当前筛选条件下暂无匹配应用", "No apps match this type filter")
          : pickText("没有找到匹配的应用", "No matching apps found");
      const desc = discoveryState.error
        ? pickText("可以点击上方按钮在浏览器打开 RunningHub，或切到「手动导入」粘贴链接。", "Open RunningHub in your browser above, or switch to Manual Import.")
        : hasRaw && discoveryState.ioFilter !== "all"
          ? (discoveryState.probing
            ? pickText("正在识别当前列表的输入类型，请稍候…", "Detecting app input types...")
            : pickText("可切换「全部」查看未识别项，或点击卡片上的「检测」识别输入类型。", "Switch to All or click Inspect on cards to detect input types."))
          : pickText("换一个关键词，或取消勾选「隐藏视频类」再试。", "Try another keyword or uncheck Hide Video.");
      listEl.innerHTML = `<div class="picker-empty discover-empty"><strong>${runtime.escapeHtml(title)}</strong><p>${runtime.escapeHtml(desc)}</p></div>`;
    } else {
      listEl.innerHTML = visible
        .map((item) => {
          const savedApp = findSavedApp(region, item.appId);
          const isAdding = discoveryState.addingAppIds.has(item.appId);
          const isInspecting = discoveryState.inspectingAppIds.has(item.appId);
          const ioMeta = getIoBadgeMeta(item);
          const uses = formatUseCount(item.useCount);
          const descriptionText = stripHtmlText(item.description);
          const thumbHtml = item.previewImage
            ? `<div class="discover-card-thumb"><img src="${runtime.escapeHtml(item.previewImage)}" alt="" loading="lazy" />${item.pinned ? `<span class="discover-pin-badge">${runtime.escapeHtml(pickText("置顶", "Pinned"))}</span>` : ""}</div>`
            : `<div class="discover-card-thumb is-empty" aria-hidden="true"><span>${runtime.escapeHtml(item.name.slice(0, 2).toUpperCase() || "AI")}</span>${item.pinned ? `<span class="discover-pin-badge">${runtime.escapeHtml(pickText("置顶", "Pinned"))}</span>` : ""}</div>`;
          const tagsHtml = (item.tags || []).slice(0, 2).map((tag) => `<span class="discover-tag">${runtime.escapeHtml(tag)}</span>`).join("");
          const metaParts = [];
          if (item.ownerName && discoveryState.source === "square") metaParts.push(item.ownerName);
          if (uses) metaParts.push(pickText(`${uses} 次使用`, `${uses} runs`));
          metaParts.push(`ID ${item.appId}`);

          const primaryAction = savedApp
            ? `<button class="primary-btn discover-action-btn is-use" type="button" data-discover-action="use" data-app-id="${runtime.escapeHtml(item.appId)}" data-saved-id="${runtime.escapeHtml(savedApp.id)}">${runtime.escapeHtml(pickText("立即使用", "Use Now"))}</button>`
            : `<button class="primary-btn discover-action-btn" type="button" data-discover-action="add" data-app-id="${runtime.escapeHtml(item.appId)}" ${isAdding ? "disabled" : ""}>${runtime.escapeHtml(isAdding ? pickText("添加中…", "Adding...") : pickText("一键添加", "Add"))}</button>`;

          const inspectBtn = !item.hasSchema
            ? `<button class="mini-btn discover-inspect-btn" type="button" data-discover-action="inspect" data-app-id="${runtime.escapeHtml(item.appId)}" ${isInspecting ? "disabled" : ""} title="${runtime.escapeHtml(pickText("免 API Key 识别图生图 / 文生图类型", "Inspect input type without API Key"))}">${runtime.escapeHtml(isInspecting ? pickText("识别中", "...") : pickText("检测", "Check"))}</button>`
            : "";

          return `<article class="discover-card ${savedApp ? "is-saved" : ""} ${item.likelyVideo ? "is-video" : ""}" data-discover-app-id="${runtime.escapeHtml(item.appId)}">
            ${thumbHtml}
            <div class="discover-card-body">
              <div class="discover-card-head">
                <strong class="discover-card-title" title="${runtime.escapeHtml(item.name)}">${runtime.escapeHtml(item.name)}</strong>
              </div>
              <div class="discover-card-badges">
                <span class="discover-io-badge is-${runtime.escapeHtml(ioMeta.tone)}">${runtime.escapeHtml(ioMeta.label)}</span>
                ${savedApp ? `<span class="discover-saved-chip">${runtime.escapeHtml(pickText("已添加", "Saved"))}</span>` : ""}
                ${tagsHtml}
              </div>
              ${descriptionText ? `<p class="discover-card-desc" title="${runtime.escapeHtml(descriptionText)}">${runtime.escapeHtml(descriptionText)}</p>` : ""}
              <div class="discover-card-meta">${runtime.escapeHtml(metaParts.join(" · "))}</div>
              <div class="discover-card-actions">
                ${inspectBtn}
                <button class="mini-btn" type="button" data-discover-action="open-detail" data-app-id="${runtime.escapeHtml(item.appId)}" title="${runtime.escapeHtml(pickText("在浏览器查看应用详情", "View on RunningHub"))}">↗</button>
                ${primaryAction}
              </div>
            </div>
          </article>`;
        })
        .join("");
    }

    if (moreWrap && moreBtn) {
      moreWrap.hidden = !discoveryState.hasMore || Boolean(discoveryState.error);
      moreBtn.disabled = discoveryState.loadingMore;
      moreBtn.textContent = discoveryState.loadingMore
        ? pickText("正在加载更多…", "Loading more...")
        : pickText("加载更多应用", "Load More Apps");
    }

    if (discoveryState.error) {
      setStatus(
        discoveryState.fromCache
          ? pickText(`实时刷新失败，当前展示本地缓存（${visible.length} 个）。`, `Refresh failed; showing cached list (${visible.length}).`)
          : discoveryState.error,
        "warn"
      );
    } else if (discoveryState.probing) {
      setStatus(
        pickText(`已加载 ${visible.length} 个应用，正在后台识别图生图 / 文生图类型…`, `Loaded ${visible.length} apps; detecting input types...`),
        "info"
      );
    } else {
      const sourceLabel = discoveryState.source === "creator"
        ? pickText(`作者主页（${discoveryState.creator?.name || "TSUNE"}）`, `Creator (${discoveryState.creator?.name || "TSUNE"})`)
        : pickText("RunningHub AI 应用广场", "RunningHub AI Apps");
      const hiddenNote = hiddenVideoCount > 0
        ? pickText(`，已隐藏 ${hiddenVideoCount} 个视频/音频类`, `, hid ${hiddenVideoCount} video/audio`)
        : "";
      const cacheNote = discoveryState.fromCache ? pickText(" · 缓存", " · cached") : "";
      setStatus(`${sourceLabel}：${pickText(`显示 ${visible.length} 个`, `${visible.length} shown`)}${hiddenNote}${cacheNote}`, "info");
    }
  }

  async function inspectSingleItem(item, options = {}) {
    if (!item || !item.appId || !modules.runtime.isPluginRuntime()) return item;
    const region = getRegion();
    const locale = getLocale();
    if (!options.force) {
      const cached = readIoCacheEntry(region, item.appId, locale);
      if (cached && cached.hasSchema) return applyCachedIoToItem(item, region, locale);
    }

    discoveryState.inspectingAppIds.add(item.appId);
    if (!options.quiet) render();
    try {
      const detail = await modules.runtime.callHost(
        "runninghub.inspectWebapp",
        [{ appId: item.appId, region, locale }],
        { timeoutMs: 12000 }
      );
      if (detail && detail.ok) {
        writeIoCacheEntry(region, item.appId, detail, locale);
        const index = discoveryState.items.findIndex((entry) => entry && entry.appId === item.appId);
        if (index >= 0) {
          discoveryState.items[index] = applyCachedIoToItem(discoveryState.items[index], region, locale);
        }
        return index >= 0 ? discoveryState.items[index] : applyCachedIoToItem(item, region, locale);
      }
    } catch (_) {
      // Ignore silent probe failures; manual add still works via parseApp
    } finally {
      discoveryState.inspectingAppIds.delete(item.appId);
      if (!options.quiet) render();
    }
    return item;
  }

  async function runBackgroundIoProbe(maxItems = 12) {
    if (!modules.runtime.isPluginRuntime()) return;
    const region = getRegion();
    const locale = getLocale();
    const generation = ++discoveryState.probeGeneration;
    const queue = discoveryState.items
      .filter((item) => item && !item.hasSchema && !(discoveryState.hideVideo && item.likelyVideo))
      .slice(0, maxItems);
    if (queue.length === 0) return;

    discoveryState.probing = true;
    render();
    let cursor = 0;
    const workers = Array.from({ length: Math.min(PROBE_CONCURRENCY, queue.length) }, async () => {
      while (cursor < queue.length) {
        if (generation !== discoveryState.probeGeneration || getRegion() !== region || getLocale() !== locale) return;
        const target = queue[cursor++];
        await inspectSingleItem(target, { quiet: true });
        if (generation === discoveryState.probeGeneration) render();
      }
    });
    await Promise.all(workers);
    if (generation === discoveryState.probeGeneration) {
      discoveryState.probing = false;
      render();
    }
  }

  async function loadList(options = {}) {
    const region = getRegion();
    const locale = getLocale();
    const append = Boolean(options.append);
    const force = Boolean(options.force);
    const seq = ++discoveryState.requestSeq;
    discoveryState.region = region;
    discoveryState.locale = locale;
    discoveryState.error = "";
    discoveryState.errorCode = "";
    discoveryState.fromCache = false;

    if (!append) {
      discoveryState.page = 1;
      discoveryState.probeGeneration += 1;
      discoveryState.probing = false;
    }

    if (discoveryState.source === "creator" && !append && !force) {
      const cached = readCreatorCache(region, locale);
      if (cached && cached.fresh && cached.items.length > 0) {
        discoveryState.creator = cached.creator;
        discoveryState.items = cached.items.map((item) => applyCachedIoToItem(item, region, locale));
        discoveryState.total = cached.total;
        discoveryState.hasMore = cached.hasMore;
        discoveryState.fromCache = true;
        discoveryState.loading = false;
        render();
        void runBackgroundIoProbe(16);
        return;
      }
    }

    if (!modules.runtime.isPluginRuntime()) {
      discoveryState.loading = false;
      discoveryState.loadingMore = false;
      discoveryState.items = [];
      discoveryState.error = pickText("浏览器预览模式下无法直连 RunningHub，请在 Photoshop 插件或桌面版中使用。", "Direct RunningHub discovery requires the Photoshop plugin or Desktop runtime.");
      render();
      return;
    }

    if (append) discoveryState.loadingMore = true;
    else discoveryState.loading = true;
    render();

    try {
      const nextPage = append ? discoveryState.page + 1 : 1;
      const result = discoveryState.source === "creator"
        ? await modules.runtime.callHost(
            "runninghub.listCreatorApps",
            [{ region, locale, page: nextPage, pageSize: 50 }],
            { timeoutMs: 18000 }
          )
        : await modules.runtime.callHost(
            "runninghub.searchAiApps",
            [{ region, locale, page: nextPage, pageSize: 20, search: discoveryState.keyword, sort: discoveryState.sort }],
            { timeoutMs: 18000 }
          );

      if (seq !== discoveryState.requestSeq) return;
      const incoming = (Array.isArray(result?.items) ? result.items : []).map((item) => applyCachedIoToItem(item, region, locale));
      if (append) {
        const seen = new Set(discoveryState.items.map((item) => item.appId));
        discoveryState.items = discoveryState.items.concat(incoming.filter((item) => !seen.has(item.appId)));
      } else {
        discoveryState.items = incoming;
      }
      discoveryState.page = nextPage;
      discoveryState.total = Number(result?.total || discoveryState.items.length);
      discoveryState.hasMore = Boolean(result?.hasMore);
      if (result?.creator) discoveryState.creator = result.creator;
      if (result?.browseUrl) discoveryState.browseUrl = result.browseUrl;

      if (discoveryState.source === "creator" && !append) {
        writeCreatorCache(region, {
          creator: discoveryState.creator,
          items: discoveryState.items,
          total: discoveryState.total,
          hasMore: discoveryState.hasMore
        }, locale);
      }

      discoveryState.loading = false;
      discoveryState.loadingMore = false;
      render();

      if (discoveryState.source === "creator") {
        void runBackgroundIoProbe(16);
      } else if (discoveryState.ioFilter !== "all") {
        void runBackgroundIoProbe(10);
      }
    } catch (error) {
      if (seq !== discoveryState.requestSeq) return;
      discoveryState.loading = false;
      discoveryState.loadingMore = false;
      discoveryState.error = String(error?.message || pickText("加载 RunningHub 列表失败，请稍后重试。", "Failed to load RunningHub list."));
      discoveryState.errorCode = String(error?.code || "NETWORK");

      if (discoveryState.source === "creator" && !append) {
        const cached = readCreatorCache(region, locale);
        if (cached && cached.items.length > 0) {
          discoveryState.creator = cached.creator;
          discoveryState.items = cached.items.map((item) => applyCachedIoToItem(item, region, locale));
          discoveryState.total = cached.total;
          discoveryState.hasMore = false;
          discoveryState.fromCache = true;
        }
      }
      render();
    }
  }

  async function commitDiscoveredApp(item) {
    const region = getRegion();
    const locale = getLocale();
    const apiKey = String(modules.state.state.settings.apiKey || "").trim();
    if (!apiKey) {
      setStatus(
        pickText("添加应用并解析运行参数前，请先到「设置」填入当前区域的 RunningHub API Key。", "Please configure your RunningHub API Key in Settings before adding apps."),
        "warn"
      );
      modules.ui?.logToWorkspace(pickText("未配置 RunningHub API Key，无法解析添加应用。", "RunningHub API Key is required to parse and add apps."), "warn");
      return false;
    }

    discoveryState.addingAppIds.add(item.appId);
    render();
    try {
      const parsed = await modules.runtime.callHost(
        "runninghub.parseApp",
        [{ appId: item.appId, apiKey, preferredName: item.name, region, locale }],
        { timeoutMs: 45000 }
      );
      const saved = await modules.apps.saveAppRecord(
        {
          id: modules.runtime.createId("app"),
          appId: String(parsed?.appId || item.appId).trim(),
          region,
          name: String(parsed?.name || item.name || `AI App ${item.appId}`).trim(),
          description: String(parsed?.description || item.description || "").trim(),
          previewImage: String(modules.apps.getAppPreviewImage(parsed) || item.previewImage || "").trim(),
          inputs: Array.isArray(parsed?.inputs) ? parsed.inputs : []
        },
        { select: false }
      );

      const imageCount = (Array.isArray(saved.nextApp?.inputs) ? saved.nextApp.inputs : [])
        .filter((input) => String(input?.type || "").toLowerCase() === "image").length;
      writeIoCacheEntry(region, item.appId, {
        ioType: imageCount === 0 ? "text2img" : imageCount === 1 ? "img2img" : "multi-img",
        imageCount,
        likelyVideo: item.likelyVideo,
        hasSchema: true,
        tags: item.tags,
        description: saved.nextApp.description,
        previewImage: saved.nextApp.previewImage
      }, locale);

      const idx = discoveryState.items.findIndex((entry) => entry && entry.appId === item.appId);
      if (idx >= 0) discoveryState.items[idx] = applyCachedIoToItem(discoveryState.items[idx], region, locale);

      modules.ui?.logToWorkspace(
        pickText(`已从 RunningHub 添加应用：${saved.nextApp.name}`, `Added app from RunningHub: ${saved.nextApp.name}`),
        "success"
      );
      setStatus(
        pickText(`已添加「${saved.nextApp.name}」，点击卡片上的「立即使用」即可切换到工作台。`, `Added "${saved.nextApp.name}". Click Use Now to open it in Workspace.`),
        "success"
      );
      return true;
    } catch (error) {
      setStatus(
        pickText(`添加失败：${error.message}`, `Failed to add app: ${error.message}`),
        "error"
      );
      modules.ui?.logToWorkspace(pickText(`添加应用失败：${error.message}`, `Failed to add app: ${error.message}`), "error");
      return false;
    } finally {
      discoveryState.addingAppIds.delete(item.appId);
      render();
    }
  }

  async function handleAddAppClick(appId) {
    let item = discoveryState.items.find((entry) => entry && entry.appId === appId);
    if (!item) return;
    if (!item.hasSchema) {
      item = await inspectSingleItem(item);
    }
    if (item.likelyVideo && modules.apps && typeof modules.apps.openPickerConfirm === "function") {
      modules.apps.openPickerConfirm({
        title: pickText("疑似视频 / 音频应用", "Video / Audio App Detected"),
        message: pickText(
          `「${item.name}」似乎包含视频或音频特征，可能无法直接回贴到 Photoshop。仍要添加到我的应用吗？`,
          `"${item.name}" appears to be a video/audio app and may not paste back into Photoshop directly. Add anyway?`
        ),
        confirmText: pickText("仍然添加", "Add Anyway"),
        onConfirm: async () => {
          modules.apps.showAppPickerView("discover");
          await commitDiscoveredApp(item);
        }
      });
      return;
    }
    await commitDiscoveredApp(item);
  }

  function openExternalUrl(url) {
    if (!url) return;
    if (modules.runtime.isPluginRuntime()) {
      void modules.runtime.callHost("shell.openExternal", [url]).catch(() => {});
      return;
    }
    try {
      window.open(url, "_blank", "noopener");
    } catch (_) {}
  }

  function onViewShown(options = {}) {
    const region = getRegion();
    const locale = getLocale();
    const regionChanged = discoveryState.region && discoveryState.region !== region;
    const localeChanged = discoveryState.locale && discoveryState.locale !== locale;
    if (regionChanged || localeChanged) {
      discoveryState.items = [];
      discoveryState.creator = null;
      discoveryState.page = 1;
      discoveryState.hasMore = false;
    }
    if (options.source && ["creator", "square"].includes(options.source)) {
      discoveryState.source = options.source;
    }
    updateHeaderControls();
    if (discoveryState.items.length === 0 || regionChanged || localeChanged || options.force) {
      void loadList({ force: Boolean(options.force) });
    } else {
      render();
    }
  }

  function bindActions() {
    if (discoveryState.bound) return;
    discoveryState.bound = true;
    const runtime = modules.runtime;
    const root = runtime.getById("appPickerDiscoverView");
    if (!root) return;

    const searchInput = runtime.getById("appDiscoverSearchInput");
    const sortInput = runtime.getById("appDiscoverSortInput");
    const hideVideoInput = runtime.getById("appDiscoverHideVideoInput");
    const refreshBtn = runtime.getById("btnDiscoverRefresh");
    const externalBtn = runtime.getById("btnDiscoverOpenExternal");
    const loadMoreBtn = runtime.getById("btnDiscoverLoadMore");
    const fallbackOpenBtn = runtime.getById("btnDiscoverFallbackOpen");
    const fallbackManualBtn = runtime.getById("btnDiscoverFallbackManual");

    const listEl = runtime.getById("appDiscoverList");
    if (listEl) {
      listEl.addEventListener("error", (event) => {
        const img = event.target;
        if (!img || img.tagName !== "IMG") return;
        const thumb = img.closest(".discover-card-thumb");
        if (!thumb) return;
        const card = img.closest(".discover-card");
        const title = card?.querySelector(".discover-card-title")?.textContent || "AI";
        thumb.classList.add("is-empty");
        img.remove();
        const fallback = document.createElement("span");
        fallback.textContent = String(title).trim().slice(0, 2).toUpperCase() || "AI";
        thumb.prepend(fallback);
      }, true);
    }

    root.addEventListener("click", (event) => {
      const sourceBtn = event.target && event.target.closest("[data-discover-source]");
      if (sourceBtn) {
        const nextSource = sourceBtn.getAttribute("data-discover-source");
        if (nextSource && nextSource !== discoveryState.source) {
          discoveryState.source = nextSource;
          discoveryState.items = [];
          discoveryState.page = 1;
          discoveryState.hasMore = false;
          discoveryState.error = "";
          if (searchInput) {
            discoveryState.keyword = "";
            searchInput.value = "";
          }
          void loadList();
        }
        return;
      }

      const ioBtn = event.target && event.target.closest("[data-discover-io]");
      if (ioBtn) {
        const nextIo = ioBtn.getAttribute("data-discover-io") || "all";
        discoveryState.ioFilter = nextIo;
        render();
        if (nextIo !== "all") {
          void runBackgroundIoProbe(discoveryState.source === "creator" ? 20 : 10);
        }
        return;
      }

      const actionBtn = event.target && event.target.closest("[data-discover-action]");
      if (!actionBtn) return;
      const action = actionBtn.getAttribute("data-discover-action");
      const appId = actionBtn.getAttribute("data-app-id") || "";
      if (action === "add" && appId) {
        void handleAddAppClick(appId);
        return;
      }
      if (action === "inspect" && appId) {
        const item = discoveryState.items.find((entry) => entry && entry.appId === appId);
        if (item) void inspectSingleItem(item, { force: true });
        return;
      }
      if (action === "use") {
        const savedId = actionBtn.getAttribute("data-saved-id") || "";
        if (savedId && modules.apps && typeof modules.apps.setCurrentAppById === "function") {
          void modules.apps.setCurrentAppById(savedId).then((ok) => {
            if (ok) {
              modules.apps.showAppPickerView("picker");
              modules.workspace.setModalOpen("appPickerModal", false);
            }
          });
        }
        return;
      }
      if (action === "open-detail" && appId) {
        const item = discoveryState.items.find((entry) => entry && entry.appId === appId);
        openExternalUrl(item?.detailUrl || `${getRegionBaseUrl()}/ai-detail/${encodeURIComponent(appId)}`);
      }
    });

    if (searchInput) {
      searchInput.addEventListener("input", () => {
        discoveryState.keyword = String(searchInput.value || "").trim();
        if (discoveryState.source === "creator") {
          render();
          return;
        }
        if (discoveryState.searchTimer) global.clearTimeout(discoveryState.searchTimer);
        discoveryState.searchTimer = global.setTimeout(() => {
          void loadList({ force: true });
        }, 400);
      });
    }

    if (sortInput) {
      sortInput.addEventListener("change", () => {
        discoveryState.sort = String(sortInput.value || "RECOMMEND");
        if (discoveryState.source === "square") {
          void loadList({ force: true });
        }
      });
    }

    if (hideVideoInput) {
      hideVideoInput.addEventListener("change", () => {
        discoveryState.hideVideo = Boolean(hideVideoInput.checked);
        render();
      });
    }

    if (refreshBtn) {
      refreshBtn.addEventListener("click", () => {
        void loadList({ force: true });
      });
    }

    if (externalBtn) {
      externalBtn.addEventListener("click", () => {
        const url = discoveryState.source === "creator"
          ? (discoveryState.creator?.profileUrl || getCreatorFallbackUrl())
          : `${getRegionBaseUrl()}/ai-apps`;
        openExternalUrl(url);
      });
    }

    if (loadMoreBtn) {
      loadMoreBtn.addEventListener("click", () => {
        if (!discoveryState.loadingMore && discoveryState.hasMore) {
          void loadList({ append: true });
        }
      });
    }

    if (fallbackOpenBtn) {
      fallbackOpenBtn.addEventListener("click", () => {
        const url = discoveryState.source === "creator"
          ? (discoveryState.creator?.profileUrl || getCreatorFallbackUrl())
          : `${getRegionBaseUrl()}/ai-apps`;
        openExternalUrl(url);
      });
    }

    if (fallbackManualBtn) {
      fallbackManualBtn.addEventListener("click", () => {
        modules.apps?.openPickerEditor(null);
      });
    }

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("pixelrunner:locale-change", () => {
        const nextLocale = getLocale();
        const localeChanged = discoveryState.locale && discoveryState.locale !== nextLocale;
        if (localeChanged) {
          discoveryState.items = [];
          discoveryState.creator = null;
          discoveryState.page = 1;
          discoveryState.hasMore = false;
        }
        if (modules.state.state.appPickerView === "discover") {
          if (localeChanged) void loadList();
          else render();
        }
      });
    }
  }

  modules.appDiscovery = {
    state: discoveryState,
    bindActions,
    onViewShown,
    loadList,
    render,
    getVisibleItems
  };
})(window);
