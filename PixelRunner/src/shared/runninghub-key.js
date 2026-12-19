export function validateRunningHubApiKey(value) {
  const key=String(value??"").trim();
  if(/^(?:[a-z][a-z\d+.-]*:\/\/|www\.)/i.test(key)) {
    throw new Error("RunningHub API Key 当前填入的是网址。请从 RunningHub「API Key 管理」复制密钥字符串，粘贴到 API Key 输入框后重新保存。");
  }
  if(/^Bearer\s/i.test(key))throw new Error("请只粘贴 RunningHub 的密钥字符串，去掉前面的 Bearer。");
  if(/[\s\u0000-\u001f\u007f\u200b-\u200d\u2060\ufeff]/.test(key))throw new Error("RunningHub API Key 包含空格或不可见字符，请重新复制完整密钥后保存。");
  return key;
}
