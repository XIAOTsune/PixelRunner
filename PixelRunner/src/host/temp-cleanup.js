import { deleteFileQuietly, ensureDeps } from "./photoshop/deps.js";

export const MANAGED_TEMP_FILE_RE = /^pixelrunner-(?:gemini|result(?:-(?:zip|mask))?)-[a-z0-9_-]+\.(?:png|jpe?g|webp)$/i;
export const DEFAULT_MAX_TEMP_AGE_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_MIN_GRACE_AGE_MS = 15 * 60 * 1000;
export const DEFAULT_MAX_TEMP_TOTAL_BYTES = 512 * 1024 * 1024;
export const DEFAULT_MAX_TEMP_FILE_COUNT = 200;
const CLEANUP_THROTTLE_MS = 30 * 60 * 1000;

let lastScheduledAt = 0;
let inflightCleanup = null;

function parseMetadataTimestamp(value) {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}

async function resolveDefaultTempFolder() {
  const { storage } = await ensureDeps();
  if (!storage || !storage.localFileSystem || typeof storage.localFileSystem.getTemporaryFolder !== "function") {
    return null;
  }
  return storage.localFileSystem.getTemporaryFolder();
}

/**
 * Sweep orphaned PixelRunner image temp files from the UXP temporary folder:
 * 1. Delete managed image temp files older than maxAgeMs (default 24h).
 * 2. Keep all files inside minGraceAgeMs (default 15m) so active tasks and
 *    in-flight placements are never disturbed, then evict oldest files beyond
 *    maxTotalBytes (default 512 MiB) or maxFileCount (default 200).
 */
export async function cleanupStaleTempFiles(options = {}) {
  const now = typeof options.now === "function" ? Number(options.now()) : Date.now();
  const maxAgeMs = Math.max(60 * 1000, Number(options.maxAgeMs) || DEFAULT_MAX_TEMP_AGE_MS);
  const minGraceAgeMs = Math.max(0, options.minGraceAgeMs != null ? Number(options.minGraceAgeMs) : DEFAULT_MIN_GRACE_AGE_MS);
  const maxTotalBytes = Math.max(1024, Number(options.maxTotalBytes) || DEFAULT_MAX_TEMP_TOTAL_BYTES);
  const maxFileCount = Math.max(1, Number(options.maxFileCount) || DEFAULT_MAX_TEMP_FILE_COUNT);

  let tempFolder = null;
  try {
    tempFolder = typeof options.getTempFolder === "function"
      ? await options.getTempFolder()
      : await resolveDefaultTempFolder();
  } catch (_) {
    return { scanned: 0, deletedCount: 0, deletedBytes: 0, keptCount: 0, keptBytes: 0 };
  }
  if (!tempFolder || typeof tempFolder.getEntries !== "function") {
    return { scanned: 0, deletedCount: 0, deletedBytes: 0, keptCount: 0, keptBytes: 0 };
  }

  let entries;
  try {
    entries = await tempFolder.getEntries();
  } catch (_) {
    return { scanned: 0, deletedCount: 0, deletedBytes: 0, keptCount: 0, keptBytes: 0 };
  }

  const managed = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || entry.isFolder) continue;
    const name = String(entry.name || "").trim();
    if (!MANAGED_TEMP_FILE_RE.test(name)) continue;
    let size = 0;
    let modifiedAt = 0;
    if (typeof entry.getMetadata === "function") {
      try {
        const meta = await entry.getMetadata();
        size = Math.max(0, Number(meta && meta.size) || 0);
        modifiedAt = parseMetadataTimestamp(meta && (meta.dateModified ?? meta.dateCreated));
      } catch (_) {}
    }
    managed.push({ entry, name, size, modifiedAt });
  }

  let deletedCount = 0;
  let deletedBytes = 0;
  const remaining = [];

  for (const item of managed) {
    if (item.modifiedAt > 0 && now - item.modifiedAt >= maxAgeMs) {
      await deleteFileQuietly(item.entry);
      deletedCount += 1;
      deletedBytes += item.size;
    } else {
      remaining.push(item);
    }
  }

  // Newest first so LRU eviction trims the oldest files outside the grace window.
  remaining.sort((left, right) => right.modifiedAt - left.modifiedAt);
  let keptCount = 0;
  let keptBytes = 0;

  for (const item of remaining) {
    const withinGrace = !item.modifiedAt || now - item.modifiedAt < minGraceAgeMs;
    const exceedsBudget = keptCount >= maxFileCount || keptBytes + item.size > maxTotalBytes;
    if (!withinGrace && exceedsBudget) {
      await deleteFileQuietly(item.entry);
      deletedCount += 1;
      deletedBytes += item.size;
    } else {
      keptCount += 1;
      keptBytes += item.size;
    }
  }

  return {
    scanned: managed.length,
    deletedCount,
    deletedBytes,
    keptCount,
    keptBytes
  };
}

export function scheduleStaleTempFileCleanup(options = {}) {
  const now = typeof options.now === "function" ? Number(options.now()) : Date.now();
  const force = options.force === true;
  if (inflightCleanup) return inflightCleanup;
  if (!force && lastScheduledAt > 0 && now - lastScheduledAt < CLEANUP_THROTTLE_MS) {
    return null;
  }
  lastScheduledAt = now;
  const run = cleanupStaleTempFiles(options)
    .catch(() => ({ scanned: 0, deletedCount: 0, deletedBytes: 0, keptCount: 0, keptBytes: 0 }))
    .finally(() => {
      if (inflightCleanup === run) inflightCleanup = null;
    });
  inflightCleanup = run;
  return run;
}
