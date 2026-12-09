export const GRS_UPLOAD_REQUEST_TIMEOUT_MS = 120000;

export function getThirdPartyGenerationTimeoutMs(payload = {}) {
  const explicitMs = Number(payload.timeoutMs);
  if (explicitMs > 0 && Number.isFinite(explicitMs)) return Math.max(100, Math.min(600000, explicitMs));

  const resolutionInput = String(payload.inputs?.resolution || "").trim().toUpperCase();
  const model = String(payload.inputs?.model || payload.config?.selectedModel || "");
  const modelResolution = model.match(/(?:^|[-_])([248]K)(?:[-_]|$)/i)?.[1]?.toUpperCase();
  const resolution = /^\d+K$/.test(resolutionInput) ? resolutionInput : modelResolution;
  const minimumSeconds = { "2K": 240, "4K": 360, "8K": 600 }[resolution] || 180;
  const configuredSeconds = Number(payload.settings?.timeout || payload.timeout) || 180;
  return Math.min(600, Math.max(minimumSeconds, configuredSeconds)) * 1000;
}
