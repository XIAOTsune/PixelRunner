import assert from "node:assert/strict";
import {
  CREATOR_PROFILES,
  classifyWebappIoType,
  inspectRunningHubWebapp,
  listRunningHubCreatorApps,
  normalizeDiscoveryItem,
  searchRunningHubAiApps
} from "../src/host/runninghub-discovery.js";

function createMockFetch(handler) {
  return async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    const res = await handler(String(url), body, init?.headers || {});
    return {
      ok: (res.status ?? 200) >= 200 && (res.status ?? 200) < 300,
      status: res.status ?? 200,
      headers: {
        get(name) {
          return res.headers?.[name.toLowerCase()] ?? null;
        }
      },
      async text() {
        return typeof res.body === "string" ? res.body : JSON.stringify(res.body);
      }
    };
  };
}

// 1. IO type classification from inputNodes
{
  const textOnly = classifyWebappIoType([
    { nodeName: "CLIPTextEncode", fieldName: "text", fieldType: "STRING" },
    { nodeName: "EmptyLatentImage", fieldName: "width", fieldType: "INT" }
  ], { name: "通用文生图" });
  assert.equal(textOnly.ioType, "text2img");
  assert.equal(textOnly.imageCount, 0);
  assert.equal(textOnly.likelyVideo, false);
  assert.equal(textOnly.hasSchema, true);

  const singleImg = classifyWebappIoType([
    { nodeName: "LoadImage", fieldName: "image", fieldType: "IMAGE" },
    { nodeName: "CLIPTextEncode", fieldName: "prompt", fieldType: "STRING" }
  ], { name: "小T极致放大" });
  assert.equal(singleImg.ioType, "img2img");
  assert.equal(singleImg.imageCount, 1);
  assert.equal(singleImg.likelyVideo, false);

  const multiImg = classifyWebappIoType([
    { nodeName: "LoadImage", fieldName: "image", fieldType: "IMAGE" },
    { nodeName: "LoadImage", fieldName: "ref_image", fieldType: "IMAGE" }
  ], { name: "双图融合" });
  assert.equal(multiImg.ioType, "multi-img");
  assert.equal(multiImg.imageCount, 2);
  assert.equal(multiImg.likelyVideo, false);

  const videoApp = classifyWebappIoType([
    { nodeName: "LoadImage", fieldName: "image", fieldType: "IMAGE" },
    { nodeName: "VHS_VideoCombine", fieldName: "frame_count", fieldType: "INT" }
  ], { name: "图生视频 v1.5", tags: [{ name: "图生视频", labels: "Image-to-Video" }] });
  assert.equal(videoApp.likelyVideo, true);
}

// 2. Video detection from metadata & mp4 covers before detail inspection
{
  const mp4Item = normalizeDiscoveryItem({
    id: "2061787954460323842",
    name: "全能视频X-图生视频",
    covers: [{ url: "https://rh-images.xiaoyaoyou.com/demo.mp4", thumbnailUri: "https://rh-images.xiaoyaoyou.com/demo.mp4?imageMogr2/format/jpeg" }],
    tags: [{ name: "图生视频", labels: "Image-to-Video" }],
    statisticsInfo: { useCount: "8344" }
  }, "cn", "square");
  assert.equal(mp4Item.likelyVideo, true);
  assert.equal(mp4Item.useCount, 8344);
  assert.equal(mp4Item.detailUrl, "https://www.runninghub.cn/ai-detail/2061787954460323842");

  const imgItem = normalizeDiscoveryItem({
    id: "2114262537805066241",
    name: "Qwen2.1八步加速画面往外扩图补图",
    intro: "<p>First line.&nbsp;<strong>Bold</strong></p><p>Second line &amp; more.</p>",
    covers: [{ url: "https://rh-images.xiaoyaoyou.com/cover.webp", thumbnailUri: "https://rh-images.xiaoyaoyou.com/cover.webp?imageMogr2/format/webp" }],
    tags: [{ name: "扩图", labels: "Outpaint" }],
    owner: { id: "100", name: "Author" }
  }, "cn", "square");
  assert.equal(imgItem.likelyVideo, false);
  assert.equal(imgItem.ioType, "img2img");
  assert.equal(imgItem.description, "First line. Bold Second line & more.");
  assert.equal(imgItem.previewImage, "https://rh-images.xiaoyaoyou.com/cover.webp?imageMogr2/format/webp");
}

// 3. Creator list dual-region routing, deduplication, and pinned ordering
{
  const calls = [];
  const mockFetch = createMockFetch((url, body, headers) => {
    calls.push({ url, body, headers });
    return {
      body: {
        code: 0,
        msg: "success",
        data: {
          total: "2",
          records: [
            { webappId: "1001", webappName: "普通应用", thumbnailUrl: "https://rh-images.xiaoyaoyou.com/a.webp", useCount: "50", topFlag: false, owner: { id: body.userId, name: "TSUNE" } },
            { webappId: "1002", webappName: "置顶精修应用", thumbnailUrl: "https://rh-images.xiaoyaoyou.com/b.webp", useCount: "300", topFlag: true, owner: { id: body.userId, name: "TSUNE" } },
            { webappId: "1002", webappName: "重复置顶项", thumbnailUrl: "https://rh-images.xiaoyaoyou.com/b.webp", useCount: "300", topFlag: true, owner: { id: body.userId, name: "TSUNE" } }
          ]
        }
      }
    };
  });

  const cnRes = await listRunningHubCreatorApps([{ region: "cn" }], { fetchImpl: mockFetch });
  assert.equal(cnRes.ok, true);
  assert.equal(cnRes.region, "cn");
  assert.equal(cnRes.items.length, 2, "duplicate webappId must be deduplicated");
  assert.equal(cnRes.items[0].appId, "1002", "pinned item must sort first");
  assert.equal(calls[0].url, "https://www.runninghub.cn/api/webapp/user/list");
  assert.equal(calls[0].body.userId, CREATOR_PROFILES.cn.userId);
  assert.equal(calls[0].headers.client, "WEB");

  const globalRes = await listRunningHubCreatorApps([{ region: "global" }], { fetchImpl: mockFetch });
  assert.equal(globalRes.region, "global");
  assert.equal(calls[1].url, "https://www.runninghub.ai/api/webapp/user/list");
  assert.equal(calls[1].body.userId, CREATOR_PROFILES.global.userId);
  assert.equal(globalRes.creator.profileUrl, CREATOR_PROFILES.global.profileUrl);
}

// 4. Square search locked to /api/webapp/list + error classification on Cloudflare/401
{
  const seen = [];
  const mockFetch = createMockFetch((url, body) => {
    seen.push({ url, body });
    return {
      body: {
        code: 0,
        data: {
          total: "42",
          pages: "3",
          records: [
            { id: "3001", name: "人像精修", covers: [{ url: "https://rh-images.xiaoyaoyou.com/p.png" }], statisticsInfo: { useCount: "1200" } }
          ]
        }
      }
    };
  });

  const res = await searchRunningHubAiApps([{ region: "global", search: "portrait", sort: "HOT", page: 1, pageSize: 20 }], { fetchImpl: mockFetch });
  assert.equal(res.ok, true);
  assert.equal(res.browseUrl, "https://www.runninghub.ai/ai-apps");
  assert.equal(res.hasMore, true);
  assert.equal(seen[0].url, "https://www.runninghub.ai/api/webapp/list");
  assert.equal(seen[0].body.search, "portrait");
  assert.equal(seen[0].body.sort, "HOT");

  const blockedFetch = createMockFetch(() => ({ status: 403, headers: { "cf-mitigated": "challenge" }, body: "Just a moment..." }));
  await assert.rejects(
    searchRunningHubAiApps([{ region: "global", search: "test" }], { fetchImpl: blockedFetch }),
    (err) => err.code === "BLOCKED"
  );
}

// 5. Keyless inspectRunningHubWebapp
{
  const mockFetch = createMockFetch((url, body) => {
    assert.equal(url, "https://www.runninghub.cn/api/webapp/detail");
    assert.equal(body.webappId, "2095359802351378433");
    return {
      body: {
        code: 0,
        data: {
          id: "2095359802351378433",
          name: "溶图打光",
          description: "人像融合打光",
          tags: [{ name: "打光", nameEn: "Relighting" }],
          covers: [{ url: "https://rh-images.xiaoyaoyou.com/c.webp" }],
          avgRunningSeconds: "18",
          inputNodes: [
            { nodeId: "1", nodeName: "LoadImage", fieldName: "image", fieldType: "IMAGE" },
            { nodeId: "2", nodeName: "Prompt", fieldName: "text", fieldType: "STRING" }
          ]
        }
      }
    };
  });
  const detail = await inspectRunningHubWebapp([{ region: "cn", appId: "2095359802351378433" }], { fetchImpl: mockFetch });
  assert.equal(detail.ok, true);
  assert.equal(detail.ioType, "img2img");
  assert.equal(detail.imageCount, 1);
  assert.equal(detail.likelyVideo, false);
  assert.equal(detail.avgRunningSeconds, 18);
}

// 6. Language headers & localized titles follow UI locale rather than region
{
  const seenHeaders = [];
  const mockFetch = createMockFetch((url, body, headers) => {
    seenHeaders.push({ url, headers });
    return {
      body: {
        code: 0,
        data: {
          total: "1",
          pages: "1",
          records: [
            {
              id: "4001",
              name: "默认标题",
              nameCn: "人像磨皮增强",
              nameEn: "Portrait Skin Retouch",
              introCn: "中文简介",
              introEn: "English intro",
              tags: [{ name: "磨皮", nameEn: "Retouch", labels: "Portrait" }],
              covers: [{ url: "https://rh-images.xiaoyaoyou.com/p.png" }]
            }
          ]
        }
      }
    };
  });

  const globalZh = await searchRunningHubAiApps([{ region: "global", locale: "zh-CN", search: "portrait" }], { fetchImpl: mockFetch });
  assert.equal(globalZh.locale, "zh-CN");
  assert.equal(seenHeaders[0].url, "https://www.runninghub.ai/api/webapp/list");
  assert.equal(seenHeaders[0].headers["X-RH-Lang"], "zh");
  assert.equal(seenHeaders[0].headers["User-Language"], "zh_CN");
  assert.equal(globalZh.items[0].name, "人像磨皮增强");
  assert.equal(globalZh.items[0].description, "中文简介");
  assert.equal(globalZh.items[0].tags[0], "磨皮");

  const cnEn = await searchRunningHubAiApps([{ region: "cn", locale: "en", search: "portrait" }], { fetchImpl: mockFetch });
  assert.equal(cnEn.locale, "en");
  assert.equal(seenHeaders[1].url, "https://www.runninghub.cn/api/webapp/list");
  assert.equal(seenHeaders[1].headers["X-RH-Lang"], "en");
  assert.equal(seenHeaders[1].headers["User-Language"], "en_US");
  assert.equal(cnEn.items[0].name, "Portrait Skin Retouch");
  assert.equal(cnEn.items[0].description, "English intro");
  assert.equal(cnEn.items[0].tags[0], "Retouch");
}

import { createBridgeResponse } from "../src/host/bridge.js";
import { getRunningHubSafeError } from "../src/shared/runninghub-error-hints.js";

// 7. Bridge error responses for discovery & parse methods give accurate diagnostics instead of generic task failure
{
  const parseFail = new Error("secret internal message");
  parseFail.code = "PARSE_APP_FAILED";
  const parseReply = createBridgeResponse({ id: "p1", method: "runninghub.parseApp" }, null, parseFail);
  assert.match(parseReply.error.message, /无法解析该应用的输入参数/);
  assert.doesNotMatch(parseReply.error.message, /secret internal|任务执行失败/);

  const userNotFound = new Error("USER_DOES_NOT_EXIST");
  userNotFound.errorCode = 332;
  const authReply = createBridgeResponse({ id: "p2", method: "runninghub.parseApp" }, null, userNotFound);
  assert.match(authReply.error.message, /账号不存在.*332/);
  assert.match(getRunningHubSafeError("USER_DOES_NOT_EXIST", 332).message, /账号不存在/);

  const blocked = new Error("raw cloudflare text");
  blocked.code = "BLOCKED";
  blocked.httpStatus = 403;
  const blockedReply = createBridgeResponse({ id: "d1", method: "runninghub.listCreatorApps" }, null, blocked);
  assert.match(blockedReply.error.message, /访问验证/);
  assert.equal(blockedReply.error.errorCode, "BLOCKED");
  assert.doesNotMatch(blockedReply.error.message, /raw cloudflare|任务执行失败/);
}

console.log("RunningHub discovery tests passed.");
