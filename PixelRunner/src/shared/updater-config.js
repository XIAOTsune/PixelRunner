export const UPDATER_REPO_OWNER = "XIAOTsune";
export const UPDATER_REPO_NAME = "PixelRunner";
export const UPDATER_REPO_SLUG = `${UPDATER_REPO_OWNER}/${UPDATER_REPO_NAME}`;
export const UPDATER_RELEASES_PAGE_URL = `https://github.com/${UPDATER_REPO_SLUG}/releases`;
export const GITHUB_RELEASES_LIST_URL = `https://api.github.com/repos/${UPDATER_REPO_SLUG}/releases`;

export const UPDATER_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
export const MAX_UPDATE_HISTORY_ENTRIES = 20;

export const BUILD_FLAVORS = Object.freeze({
  UXP_STANDARD: "uxp-standard",
  DESKTOP_WIN: "desktop-win",
  DESKTOP_MACOS: "desktop-macos"
});

export const BUILD_FLAVOR_META = Object.freeze({
  [BUILD_FLAVORS.UXP_STANDARD]: Object.freeze({
    id: BUILD_FLAVORS.UXP_STANDARD,
    labelZh: "标准 UXP 插件版",
    labelEn: "Standard UXP Plugin",
    platform: "all",
    assetPatterns: [
      /PixelRunner-UXP-v?[\d.]+\.zip$/i,
      /像素起子V[\d.]+\.zip$/i
    ]
  }),
  [BUILD_FLAVORS.DESKTOP_WIN]: Object.freeze({
    id: BUILD_FLAVORS.DESKTOP_WIN,
    labelZh: "Windows 桌面版",
    labelEn: "Windows Desktop Edition",
    platform: "win",
    assetPatterns: [
      /PixelRunner-Desktop-[^/]+-Windows\.zip$/i,
      /桌面版-Windows\.zip$/i
    ]
  }),
  [BUILD_FLAVORS.DESKTOP_MACOS]: Object.freeze({
    id: BUILD_FLAVORS.DESKTOP_MACOS,
    labelZh: "macOS 桌面版",
    labelEn: "macOS Desktop Edition",
    platform: "macos",
    assetPatterns: [
      /PixelRunner-Desktop-[^/]+-macOS\.zip$/i,
      /桌面版-macOS\.zip$/i
    ]
  })
});

export const DEFAULT_UPDATE_MANIFEST_SOURCES = Object.freeze([
  Object.freeze({
    id: "github-release-manifest",
    kind: "manifest",
    label: "GitHub Release Manifest",
    url: `https://github.com/${UPDATER_REPO_SLUG}/releases/latest/download/update-manifest.json`
  }),
  Object.freeze({
    id: "github-raw",
    kind: "manifest",
    label: "GitHub Raw",
    url: `https://raw.githubusercontent.com/${UPDATER_REPO_SLUG}/main/update-manifest.json`
  }),
  Object.freeze({
    id: "jsdelivr-cdn",
    kind: "manifest",
    label: "jsDelivr CDN",
    url: `https://cdn.jsdelivr.net/gh/${UPDATER_REPO_SLUG}@main/update-manifest.json`
  }),
  Object.freeze({
    id: "jsdelivr-fastly",
    kind: "manifest",
    label: "Fastly CDN",
    url: `https://fastly.jsdelivr.net/gh/${UPDATER_REPO_SLUG}@main/update-manifest.json`
  }),
  Object.freeze({
    id: "github-releases-api",
    kind: "github-api",
    label: "GitHub Releases API",
    url: `https://api.github.com/repos/${UPDATER_REPO_SLUG}/releases/latest`
  })
]);

export function normalizeBuildFlavor(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(BUILD_FLAVOR_META, normalized)) {
    return normalized;
  }
  return BUILD_FLAVORS.UXP_STANDARD;
}

export function getBuildFlavorMeta(value) {
  return BUILD_FLAVOR_META[normalizeBuildFlavor(value)];
}

export function normalizeSemver(value) {
  const raw = String(value || "").trim().replace(/^v/i, "");
  const match = raw.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return "";
  return `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}`;
}

export function compareSemver(left, right) {
  const a = normalizeSemver(left);
  const b = normalizeSemver(right);
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const ap = a.split(".").map(Number);
  const bp = b.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (ap[i] > bp[i]) return 1;
    if (ap[i] < bp[i]) return -1;
  }
  return 0;
}

export function isNewerVersion(latestVersion, currentVersion) {
  return compareSemver(latestVersion, currentVersion) > 0;
}

export function isOlderVersion(targetVersion, currentVersion) {
  return compareSemver(targetVersion, currentVersion) < 0;
}

export function classifyReleaseRelation(releaseVersion, currentVersion) {
  const diff = compareSemver(releaseVersion, currentVersion);
  if (diff > 0) return "newer";
  if (diff < 0) return "older";
  return "current";
}

export function isSafeUpdateHttpsUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash) return false;
    const base = url.origin + url.pathname;
    return (url.hostname === "github.com" && url.pathname.startsWith(`/${UPDATER_REPO_SLUG}/releases/`)) ||
      base === GITHUB_RELEASES_LIST_URL ||
      DEFAULT_UPDATE_MANIFEST_SOURCES.some(source => source.url === base);
  } catch (_) {
    return false;
  }
}

export function normalizePackageEntry(entry, flavor = "", tag = "") {
  if (!entry || typeof entry !== "object") return null;
  const url = String(entry.url || entry.browser_download_url || "").trim();
  if (!isSafeUpdateHttpsUrl(url)) return null;
  const name = String(entry.name || url.split("/").pop() || "").trim();
  const size = Number(entry.size);
  const sha256 = String(entry.sha256 || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256) || !Number.isSafeInteger(size) || size <= 0 || size > 256 * 1024 * 1024) return null;
  if (!url.startsWith(`${UPDATER_RELEASES_PAGE_URL}/download/`) || !/\.zip$/i.test(url) || /[\\/]/.test(name)) return null;
  if (tag && url !== `${UPDATER_RELEASES_PAGE_URL}/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`) return null;
  if (flavor && matchAssetFlavorByName(name) !== flavor) return null;
  return {
    flavor: flavor ? normalizeBuildFlavor(flavor) : "",
    name,
    url,
    size,
    sha256
  };
}

export function matchAssetFlavorByName(fileName) {
  const name = String(fileName || "").trim();
  if (!name || !/\.zip$/i.test(name)) return "";
  for (const meta of Object.values(BUILD_FLAVOR_META)) {
    if (meta.assetPatterns.some((pattern) => pattern.test(name))) {
      return meta.id;
    }
  }
  return "";
}

export function parseReleaseRecord(json) {
  if (!json || typeof json !== "object") return null;
  const version = normalizeSemver(json.version || json.tag || json.tag_name);
  if (!version) return null;
  const tag = String(json.tag || json.tag_name || `v${version}`).trim();
  if (normalizeSemver(tag) !== version) return null;
  const releaseUrl = isSafeUpdateHttpsUrl(json.releaseUrl)
    ? String(json.releaseUrl).trim()
    : `https://github.com/${UPDATER_REPO_SLUG}/releases/tag/${encodeURIComponent(tag)}`;
  const rawPackages = json.packages && typeof json.packages === "object" ? json.packages : {};
  const packages = {};
  for (const flavor of Object.keys(BUILD_FLAVOR_META)) {
    const normalized = normalizePackageEntry(rawPackages[flavor], flavor, tag);
    if (normalized) packages[flavor] = normalized;
  }
  return {
    version,
    tag,
    publishedAt: String(json.publishedAt || "").trim(),
    releaseUrl,
    notes: String(json.notes || "").trim(),
    notesEn: String(json.notesEn || "").trim(),
    packages
  };
}

export function mergeReleaseHistory(primaryList = [], secondaryList = [], limit = MAX_UPDATE_HISTORY_ENTRIES) {
  const byVersion = new Map();
  const maxItems = Math.max(1, Number(limit) || MAX_UPDATE_HISTORY_ENTRIES);

  const upsert = (entry, preferIncoming) => {
    if (!entry || !entry.version) return;
    const existing = byVersion.get(entry.version);
    if (!existing) {
      byVersion.set(entry.version, {
        ...entry,
        packages: { ...(entry.packages || {}) }
      });
      return;
    }
    const primary = preferIncoming ? entry : existing;
    const fallback = preferIncoming ? existing : entry;
    const mergedPackages = { ...(fallback.packages || {}), ...(primary.packages || {}) };
    byVersion.set(entry.version, {
      version: primary.version,
      tag: primary.tag || fallback.tag,
      publishedAt: primary.publishedAt || fallback.publishedAt || "",
      releaseUrl: primary.releaseUrl || fallback.releaseUrl || "",
      notes: primary.notes || fallback.notes || "",
      notesEn: primary.notesEn || fallback.notesEn || "",
      packages: mergedPackages
    });
  };

  for (const item of Array.isArray(primaryList) ? primaryList : []) {
    upsert(item, false);
  }
  for (const item of Array.isArray(secondaryList) ? secondaryList : []) {
    upsert(item, false);
  }

  return Array.from(byVersion.values())
    .sort((left, right) => compareSemver(right.version, left.version))
    .slice(0, maxItems);
}

export function parseUpdateManifest(json) {
  if (!json || typeof json !== "object") return null;
  if (json.schemaVersion !== undefined && json.schemaVersion !== 1) return null;
  const topLevel = parseReleaseRecord(json);
  if (!topLevel) return null;
  const parsedHistory = Array.isArray(json.history)
    ? json.history.map((item) => parseReleaseRecord(item)).filter(Boolean)
    : [];
  const history = mergeReleaseHistory([topLevel], parsedHistory, MAX_UPDATE_HISTORY_ENTRIES);
  return {
    schemaVersion: 1,
    ...topLevel,
    history
  };
}

export function parseGitHubReleaseResponse(json) {
  if (!json || typeof json !== "object") return null;
  if (json.draft === true) return null;
  const tag = String(json.tag_name || json.name || "").trim();
  const version = normalizeSemver(tag || json.name);
  if (!version) return null;
  const releaseUrl = isSafeUpdateHttpsUrl(json.html_url)
    ? String(json.html_url).trim()
    : `https://github.com/${UPDATER_REPO_SLUG}/releases/tag/${encodeURIComponent(tag || `v${version}`)}`;
  const assets = Array.isArray(json.assets) ? json.assets : [];
  const packages = {};
  for (const asset of assets) {
    const fileName = String(asset && asset.name || "").trim();
    const flavor = matchAssetFlavorByName(fileName);
    if (!flavor || packages[flavor]) continue;
    const digestRaw = String(asset && asset.digest || "").trim().replace(/^sha256:/i, "");
    const normalized = normalizePackageEntry({
      name: fileName,
      url: asset && asset.browser_download_url,
      size: asset && asset.size,
      sha256: digestRaw
    }, flavor, tag);
    if (normalized) packages[flavor] = normalized;
  }
  const record = {
    version,
    tag: tag || `v${version}`,
    publishedAt: String(json.published_at || json.created_at || "").trim(),
    releaseUrl,
    notes: String(json.body || "").trim(),
    notesEn: "",
    packages
  };
  return {
    schemaVersion: 1,
    ...record,
    history: [record]
  };
}

export function parseGitHubReleasesListResponse(list, limit = MAX_UPDATE_HISTORY_ENTRIES) {
  if (!Array.isArray(list)) return [];
  const parsed = list
    .map((item) => parseGitHubReleaseResponse(item))
    .filter(Boolean)
    .map((item) => ({
      version: item.version,
      tag: item.tag,
      publishedAt: item.publishedAt,
      releaseUrl: item.releaseUrl,
      notes: item.notes,
      notesEn: item.notesEn,
      packages: item.packages
    }));
  return mergeReleaseHistory(parsed, [], limit);
}

export function buildUpdateCheckSources() {
  return DEFAULT_UPDATE_MANIFEST_SOURCES;
}

export function buildUpdateHistoryApiUrl(limit = MAX_UPDATE_HISTORY_ENTRIES) {
  const safeLimit = Math.max(1, Math.min(50, Number(limit) || MAX_UPDATE_HISTORY_ENTRIES));
  return `${GITHUB_RELEASES_LIST_URL}?per_page=${safeLimit}`;
}

// Pure-JS SHA-256 fallback so host verification works in any UXP / Node runtime without native crypto.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

export function sha256HexSync(input) {
  const bytes = input instanceof Uint8Array
    ? input
    : input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : new Uint8Array(0);
  const bitLenHi = Math.floor((bytes.length * 8) / 0x100000000);
  const bitLenLo = (bytes.length * 8) >>> 0;
  const paddedLen = (((bytes.length + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}

/** @param {ArrayBuffer | Uint8Array<ArrayBuffer>} buffer */
export async function computeSha256Hex(buffer) {
  const bytes = buffer instanceof Uint8Array
    ? buffer
    : buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : new Uint8Array(0);
  try {
    if (typeof globalThis.crypto !== "undefined" && globalThis.crypto.subtle && typeof globalThis.crypto.subtle.digest === "function") {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch (_) {}
  return sha256HexSync(bytes);
}
