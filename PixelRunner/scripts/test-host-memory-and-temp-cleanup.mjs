import assert from "node:assert/strict";
import test from "node:test";
import {
  BRIDGE_BATCH_INLINE_PREVIEW_LIMIT_CHARS,
  BRIDGE_MULTI_ITEM_INLINE_PREVIEW_MAX_CHARS,
  BRIDGE_TRANSFER_INLINE_LIMIT_CHARS,
  applyBatchInlinePreviewBudget
} from "../src/host/bridge-transfer.js";
import {
  MANAGED_TEMP_FILE_RE,
  cleanupStaleTempFiles,
  scheduleStaleTempFileCleanup
} from "../src/host/temp-cleanup.js";

test("applyBatchInlinePreviewBudget caps cumulative previewDataUrl across multi-image file-backed outputs", () => {
  // Single file-backed image under 2 MiB keeps its inline preview
  const singlePreview = `data:image/png;base64,${"A".repeat(1200 * 1024)}`;
  const single = [{ filePath: "/tmp/pixelrunner-gemini-single.png", previewDataUrl: singlePreview }];
  applyBatchInlinePreviewBudget(single);
  assert.equal(single[0].previewDataUrl, singlePreview);

  // Multi-image batch where each image is > 512 KiB drops all inline previews (hydrates locally from filePath)
  const mediumPreview = `data:image/png;base64,${"B".repeat(700 * 1024)}`;
  const fourMedium = [1, 2, 3, 4].map((n) => ({
    filePath: `/tmp/pixelrunner-gemini-m-${n}.png`,
    previewDataUrl: mediumPreview
  }));
  applyBatchInlinePreviewBudget(fourMedium);
  assert.ok(fourMedium.every((item) => item.previewDataUrl === ""), "multi-item >512KiB previews must be dropped");

  // Large 20-image ZIP batch with 300 KiB previews stays strictly within 2 MiB cumulative budget
  const smallPreview = `data:image/jpeg;base64,${"C".repeat(300 * 1024)}`;
  const twentySmall = Array.from({ length: 20 }, (_, i) => ({
    filePath: `/tmp/pixelrunner-result-zip-t1-${i + 1}.jpg`,
    previewDataUrl: smallPreview
  }));
  applyBatchInlinePreviewBudget(twentySmall);
  const totalChars = twentySmall.reduce((sum, item) => sum + item.previewDataUrl.length, 0);
  const keptCount = twentySmall.filter((item) => Boolean(item.previewDataUrl)).length;
  assert.ok(totalChars <= BRIDGE_BATCH_INLINE_PREVIEW_LIMIT_CHARS, `expected <= ${BRIDGE_BATCH_INLINE_PREVIEW_LIMIT_CHARS}, got ${totalChars}`);
  assert.equal(keptCount, Math.floor(BRIDGE_TRANSFER_INLINE_LIMIT_CHARS / smallPreview.length));
  assert.ok(twentySmall.slice(keptCount).every((item) => item.previewDataUrl === ""));
  assert.ok(smallPreview.length <= BRIDGE_MULTI_ITEM_INLINE_PREVIEW_MAX_CHARS);

  // Inline-only fallback outputs without filePath are never stripped
  const inlineOnly = [1, 2].map(() => ({
    filePath: "",
    dataUrl: mediumPreview,
    previewDataUrl: mediumPreview
  }));
  applyBatchInlinePreviewBudget(inlineOnly);
  assert.ok(inlineOnly.every((item) => item.previewDataUrl === mediumPreview));
});

test("cleanupStaleTempFiles removes expired and over-budget managed temp files while preserving grace-window and unmanaged files", async () => {
  const now = 1_800_000_000_000;
  const HOUR = 60 * 60 * 1000;
  const MIN = 60 * 1000;
  const deleted = [];

  function mockEntry(name, { size = 1024, modifiedAt = now, isFolder = false, format = "number" } = {}) {
    return {
      name,
      isFolder,
      async getMetadata() {
        const dateModified = format === "date"
          ? new Date(modifiedAt)
          : format === "iso"
            ? new Date(modifiedAt).toISOString()
            : modifiedAt;
        return { size, dateModified };
      },
      async delete() {
        deleted.push(name);
      }
    };
  }

  const entries = [
    // Unmanaged files and folders must NEVER be touched, even if very old
    mockEntry("other-plugin-cache.png", { size: 5000, modifiedAt: now - 72 * HOUR }),
    mockEntry("PixelRunner-Update-3.2.3.zip", { size: 10000, modifiedAt: now - 72 * HOUR }),
    mockEntry("pixelrunner-gemini-dir.png", { isFolder: true, modifiedAt: now - 72 * HOUR }),
    // Expired managed files (> 24h) across all managed prefixes must be deleted
    mockEntry("pixelrunner-gemini-old1.png", { size: 2000, modifiedAt: now - 25 * HOUR, format: "date" }),
    mockEntry("pixelrunner-result-zip-old2-1-abc.webp", { size: 3000, modifiedAt: now - 48 * HOUR, format: "iso" }),
    mockEntry("pixelrunner-result-mask-old3.png", { size: 1000, modifiedAt: now - 30 * HOUR }),
    // Fresh files within 15-min grace window must NEVER be evicted even if over byte budget
    mockEntry("pixelrunner-gemini-active1.png", { size: 4000, modifiedAt: now - 2 * MIN }),
    mockEntry("pixelrunner-result-zip-active2.jpg", { size: 4000, modifiedAt: now - 5 * MIN }),
    // Younger than 24h but outside 15-min grace window: newest fits budget, oldest evicted
    mockEntry("pixelrunner-result-recent1.png", { size: 1500, modifiedAt: now - 30 * MIN }),
    mockEntry("pixelrunner-result-recent2.png", { size: 2500, modifiedAt: now - 2 * HOUR }),
    mockEntry("pixelrunner-gemini-stale-lru.png", { size: 2500, modifiedAt: now - 6 * HOUR })
  ];

  assert.equal(MANAGED_TEMP_FILE_RE.test("pixelrunner-result-zip-task_1-1-ab12.webp"), true);
  assert.equal(MANAGED_TEMP_FILE_RE.test("pixelrunner-update-3.2.3.zip"), false);

  const summary = await cleanupStaleTempFiles({
    getTempFolder: async () => ({ getEntries: async () => entries }),
    now: () => now,
    maxAgeMs: 24 * HOUR,
    minGraceAgeMs: 15 * MIN,
    // Grace files already consume 8000 bytes; 10000 cap lets recent1 (1500 -> 9500) stay, evicts recent2 & stale-lru
    maxTotalBytes: 10000,
    maxFileCount: 10
  });

  assert.deepEqual(deleted.sort(), [
    "pixelrunner-gemini-old1.png",
    "pixelrunner-gemini-stale-lru.png",
    "pixelrunner-result-mask-old3.png",
    "pixelrunner-result-recent2.png",
    "pixelrunner-result-zip-old2-1-abc.webp"
  ]);
  assert.equal(summary.deletedCount, 5);
  assert.equal(summary.keptCount, 3);
  assert.equal(summary.keptBytes, 9500);
});

test("scheduleStaleTempFileCleanup throttles repeated invocations inside 30 minutes", async () => {
  let runs = 0;
  let currentNow = 2_000_000_000_000;
  const folder = {
    async getEntries() {
      runs += 1;
      return [];
    }
  };
  await scheduleStaleTempFileCleanup({ getTempFolder: async () => folder, now: () => currentNow, force: true });
  assert.equal(runs, 1);

  currentNow += 5 * 60 * 1000;
  const throttled = scheduleStaleTempFileCleanup({ getTempFolder: async () => folder, now: () => currentNow });
  assert.equal(throttled, null);
  assert.equal(runs, 1);

  currentNow += 31 * 60 * 1000;
  await scheduleStaleTempFileCleanup({ getTempFolder: async () => folder, now: () => currentNow });
  assert.equal(runs, 2);
});
