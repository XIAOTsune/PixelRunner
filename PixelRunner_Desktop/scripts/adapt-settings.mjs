export function adaptSettingsSource(source,validatorPath) {
  const anchor="async function saveSettingsSnapshot(settings) {";
  if(!source.includes(anchor))throw new Error("共享设置保存入口已变化，请检查桌面版 API Key 校验");
  return `import {validateRunningHubApiKey} from ${JSON.stringify(validatorPath)};\n`+source.replace(anchor,`${anchor}\n    validateRunningHubApiKey(settings?.apiKey);`);
}
