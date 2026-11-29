// URL parsing validates the destination. Keep the original escaped path and
// query for CDN signatures rather than regenerating them via URL.href.
export function readHttpResultUrl(value, { publicHost = false } = {}) {
  if (typeof value !== "string") return "";
  const text = value.trim();
  const url = text.startsWith("//") ? `https:${text}` : text;
  if (!/^https?:\/\/[^/]/i.test(url) || /[\s\\\u0000-\u001f\u007f]/.test(url)) return "";
  try {
    const parsed = new URL(url);
    const authority = url.slice(url.indexOf("://") + 3).split(/[/?#]/, 1)[0];
    if (!parsed.hostname || authority.includes("@")) return "";
    if (publicHost && !isPublicResultHost(parsed.hostname)) return "";
    return url;
  } catch (_) {
    return "";
  }
}

function isPublicResultHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[")) return /^\[[23][0-9a-f]{3}:/.test(host);
  if (!host.includes(".") || /\.(?:localhost|local|internal|lan|home\.arpa)$/.test(host)) return false;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return true;
  const [a, b] = host.split(".").map(Number);
  return a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && b === 168) && !(a === 198 && (b === 18 || b === 19));
}
