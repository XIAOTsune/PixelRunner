import { MAX_THUMBNAIL_CHARS } from "../shared/gallery-limits.js";

function paintOpaqueBackdrop(ctx, width, height) {
  const tile = Math.max(8, Math.round(Math.min(width, height) / 16));
  ctx.fillStyle = "#18202a";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#222d3a";
  for (let y = 0; y < height; y += tile) {
    const offset = ((Math.floor(y / tile)) & 1) * tile;
    for (let x = offset; x < width; x += tile * 2) {
      ctx.fillRect(x, y, tile, tile);
    }
  }
}

// Only the selected, full-size image may own an object URL. Cards and thumbnails
// can outlive the modal (and one another), so they only receive small opaque data URLs.
export async function makeThumbnail(src) {
  const image = new Image();
  if (/^https?:/i.test(src)) image.crossOrigin = "anonymous";
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Preview timeout")), 15000);
      image.onload = () => { clearTimeout(timeout); resolve(); };
      image.onerror = () => { clearTimeout(timeout); reject(new Error("Preview unavailable")); };
      image.src = src;
    });
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    if (
      longest <= 320 &&
      src.length <= MAX_THUMBNAIL_CHARS &&
      (/^data:image\/jpeg;base64,/i.test(src) || (src.length <= 4096 && /^data:image\/(png|webp);base64,/i.test(src)))
    ) {
      return src;
    }
    const canvas = document.createElement("canvas");
    // Bake transparent areas onto a subtle checkerboard and export as an opaque
    // JPEG so UXP WebView cards avoid per-frame alpha compositing and slow PNG re-decodes.
    for (const size of [320, 220, 128, 80]) {
      const scale = Math.min(1, size / Math.max(1, longest));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { alpha: false }) || canvas.getContext("2d");
      paintOpaqueBackdrop(ctx, width, height);
      ctx.drawImage(image, 0, 0, width, height);
      const thumb = canvas.toDataURL("image/jpeg", size === 320 ? 0.82 : 0.72);
      if (thumb.length <= MAX_THUMBNAIL_CHARS) return thumb;
    }
    return "";
  } finally {
    image.onload = image.onerror = null;
    image.removeAttribute("src");
  }
}

// Bound simultaneous decodes. Replacing/deleting a queued item drops its source
// immediately; an already running decode must still match its job on completion.
export function createThumbnailQueue(onReady) {
  const jobs = new Map();
  let active = 0;
  async function decode(item, job) {
    if (typeof job.src !== "function") return makeThumbnail(job.src);
    const isCurrent = () => jobs.get(item) === job;
    const resolved = await job.src(isCurrent);
    try {
      return isCurrent() && resolved.src ? await makeThumbnail(resolved.src) : "";
    } finally {
      resolved.revoke?.();
    }
  }
  function pump() {
    for (const [item, job] of jobs) {
      if (active >= 2) return;
      if (job.started) continue;
      job.started = true;
      active++;
      // A CDN without CORS may still allow display in an ordinary <img>.
      // Never pin a failed full-size data URL or a borrowed blob as a thumbnail.
      void decode(item, job).catch(() => typeof job.src === "string" && /^https?:/i.test(job.src) ? job.src : "").then(src => {
        if (jobs.get(item) !== job) return;
        jobs.delete(item);
        if (!src) return;
        item.thumbnailSrc = src;
        onReady(item);
      }).finally(() => {
        active--;
        pump();
      });
    }
  }
  return {
    schedule(item, src) {
      jobs.delete(item);
      if (!src || typeof Image === "undefined") return;
      jobs.set(item, { src, started: false });
      pump();
    },
    cancel(item) { jobs.delete(item); }
  };
}

// A single owner instead of a per-card URL cache. Selection, removal, grid
// mode and modal close all retire the same lease, including in-flight reads.
export function createStagePreview(resolveImage, syncImage) {
  let current = null;
  function release() {
    if (!current) return;
    clearTimeout(current.timer);
    current.resolved?.revoke?.();
    current = null;
  }
  function show(item, image) {
    if (current?.item !== item) {
      release();
      const lease = { item, image, resolved: null, timer: 0 };
      current = lease;
      if (item.filePath && !item.dataUrl) {
        // Don't start a host transfer for every intermediate arrow-key press.
        lease.timer = setTimeout(async () => {
          const isCurrent = () => current === lease;
          try {
            const resolved = await resolveImage(item, isCurrent);
            if (!isCurrent()) return resolved?.revoke?.();
            lease.resolved = resolved;
            if (resolved?.src) syncImage(lease.image, resolved.src);
          } catch {
            // A temporary file may have expired. Keep the thumbnail visible, or fall back
            // to remote outputUrl only when no thumbnail is available and host isn't downloading.
            if (isCurrent() && !item.thumbnailSrc && !item.deferRemoteThumbnail && item.outputUrl) {
              syncImage(lease.image, item.outputUrl);
            }
          }
        }, 80);
      }
    }
    current.image = image;
    const fallbackSrc = item.filePath || item.deferRemoteThumbnail
      ? item.thumbnailSrc
      : (item.outputUrl || item.thumbnailSrc);
    syncImage(image, current.resolved?.src || item.dataUrl || fallbackSrc);
  }
  return { show, release };
}
