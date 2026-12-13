// An explicit zero preserves native pixels. Older capture callers omit the limit.
export const CAPTURE_RESOLUTION_LIMITS = Object.freeze({ native: 0, "2k": 2048, "4k": 4096 });
export const CAPTURE_PREVIEW_MAX_DIMENSION = 1536;

export function normalizeCaptureMaxDimension(value, fallback = CAPTURE_PREVIEW_MAX_DIMENSION) {
  if (value === 0) return 0;
  const edge = Number(value);
  if (!Number.isFinite(edge) || edge <= 0) return fallback;
  return Math.max(256, Math.min(4096, Math.floor(edge)));
}
