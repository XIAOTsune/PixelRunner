const protectedKeys = new Set([
  "rh_api_key", "rh_settings", "pixelrunner.runninghub.apiProfiles.v1",
  "pixelrunner.thirdParty.settings.v1", "pixelrunner.thirdParty.grs.apiKey",
  "pixelrunner.thirdParty.gemini.apiKeys.v1", "pixelrunner.comfyui.config.v1"
]);

export function isSensitiveKey(key) {
  return protectedKeys.has(String(key).trim()) || String(key).trim().startsWith("pixelrunner.license.");
}
