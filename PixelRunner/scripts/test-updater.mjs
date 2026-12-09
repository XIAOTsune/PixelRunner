import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";

import {
  BUILD_FLAVORS,
  buildUpdateCheckSources,
  compareSemver,
  computeSha256Hex,
  isNewerVersion,
  matchAssetFlavorByName,
  normalizeBuildFlavor,
  normalizeSemver,
  parseGitHubReleaseResponse,
  parseUpdateManifest,
  sha256HexSync
} from "../src/shared/updater-config.js";
import {
  checkForAppUpdate,
  downloadAppUpdatePackage
} from "../src/host/updater.js";

// 1. Semver normalization & comparison
assert.equal(normalizeSemver("v3.1.1"), "3.1.1");
assert.equal(normalizeSemver("3.1.1d"), "3.1.1");
assert.equal(normalizeSemver("invalid"), "");
assert.equal(compareSemver("3.1.1d", "3.1.1"), 0);
assert.equal(compareSemver("3.2.0", "3.1.1"), 1);
assert.equal(compareSemver("3.1.10", "3.1.2"), 1);
assert.equal(compareSemver("3.1.0", "3.1.1"), -1);
assert.equal(isNewerVersion("3.2.0", "3.1.1d"), true);
assert.equal(isNewerVersion("3.1.1", "3.1.1d"), false);

// 2. Build flavor normalization & asset matching
assert.equal(normalizeBuildFlavor("desktop-win"), BUILD_FLAVORS.DESKTOP_WIN);
assert.equal(normalizeBuildFlavor("unknown"), BUILD_FLAVORS.UXP_STANDARD);
assert.equal(matchAssetFlavorByName("PixelRunner-UXP-3.2.0.zip"), BUILD_FLAVORS.UXP_STANDARD);
assert.equal(matchAssetFlavorByName("像素起子V3.2.0.zip"), BUILD_FLAVORS.UXP_STANDARD);
assert.equal(matchAssetFlavorByName("PixelRunner-Desktop-3.2.0d-Windows.zip"), BUILD_FLAVORS.DESKTOP_WIN);
assert.equal(matchAssetFlavorByName("PixelRunner-Desktop-3.2.0d-macOS.zip"), BUILD_FLAVORS.DESKTOP_MACOS);
assert.equal(matchAssetFlavorByName("PixelRunner-UXP-3.2.0-Hybrid-Network-Windows.zip"), "");
assert.equal(matchAssetFlavorByName("README.txt"), "");

// 3. Pure-JS SHA-256 matches Node crypto
const sampleBytes = new TextEncoder().encode("PixelRunner online updater SHA-256 check 2026");
const expectedNodeHash = crypto.createHash("sha256").update(sampleBytes).digest("hex");
assert.equal(sha256HexSync(sampleBytes), expectedNodeHash);
assert.equal(await computeSha256Hex(sampleBytes), expectedNodeHash);

// 4. Manifest & GitHub API response parsing (enforces HTTPS)
const parsedManifest = parseUpdateManifest({
  version: "3.2.0",
  tag: "v3.2.0",
  publishedAt: "2026-12-10T00:00:00Z",
  releaseUrl: "https://github.com/XIAOTsune/PixelRunner/releases/tag/v3.2.0",
  notes: "中文更新日志",
  notesEn: "English notes",
  packages: {
    "desktop-win": {
      name: "PixelRunner-Desktop-3.2.0d-Windows.zip",
      url: "https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip",
      size: 2900000,
      sha256: expectedNodeHash
    },
    "desktop-macos": {
      name: "bad.zip",
      url: "http://insecure.example.com/bad.zip",
      size: 100
    }
  }
});
assert.equal(parsedManifest.version, "3.2.0");
assert.equal(parsedManifest.packages["desktop-win"].sha256, expectedNodeHash);
assert.equal(parsedManifest.packages["desktop-macos"], undefined, "non-HTTPS URLs are rejected");

const parsedGhRelease = parseGitHubReleaseResponse({
  tag_name: "v3.2.1",
  html_url: "https://github.com/XIAOTsune/PixelRunner/releases/tag/v3.2.1",
  published_at: "2026-12-11T00:00:00Z",
  body: "Release body",
  assets: [
    {
      name: "PixelRunner-Desktop-3.2.1d-macOS.zip",
      browser_download_url: "https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.1/PixelRunner-Desktop-3.2.1d-macOS.zip",
      size: 3100000,
      digest: `sha256:${expectedNodeHash}`
    }
  ]
});
assert.equal(parsedGhRelease.version, "3.2.1");
assert.equal(parsedGhRelease.packages["desktop-macos"].sha256, expectedNodeHash);
assert.equal(parseGitHubReleaseResponse({ draft: true, tag_name: "v9.9.9" }), null);

// 5. Sources include custom HTTPS mirror first
const customSources = buildUpdateCheckSources("https://mirror.example.com/update-manifest.json");
assert.equal(customSources[0].id, "custom");
assert.equal(buildUpdateCheckSources("http://evil.example.com/m.json")[0].id, "github-release-manifest");

// 6. checkForAppUpdate multi-source fallback
const originalFetch = globalThis.fetch;
try {
  const attemptedUrls = [];
  globalThis.fetch = async (url) => {
    const reqUrl = String(url);
    attemptedUrls.push(reqUrl);
    if (reqUrl.includes("github.com") || reqUrl.includes("raw.githubusercontent.com")) {
      return { ok: false, status: 502, text: async () => "bad gateway" };
    }
    if (reqUrl.includes("cdn.jsdelivr.net")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          version: "3.2.0",
          tag: "v3.2.0",
          notes: "自动回退成功",
          packages: {
            "desktop-win": {
              name: "PixelRunner-Desktop-3.2.0d-Windows.zip",
              url: "https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip",
              size: 123456,
              sha256: expectedNodeHash
            }
          }
        })
      };
    }
    throw new Error(`Unexpected URL: ${reqUrl}`);
  };
  const checkRes = await checkForAppUpdate([{ currentVersion: "3.1.1d", flavor: "desktop-win" }]);
  assert.equal(checkRes.ok, true);
  assert.equal(checkRes.source, "jsdelivr-cdn");
  assert.equal(checkRes.hasUpdate, true);
  assert.equal(checkRes.latestVersion, "3.2.0");
  assert.equal(checkRes.matchedPackage.name, "PixelRunner-Desktop-3.2.0d-Windows.zip");
  assert.equal(attemptedUrls.length, 3, "fell back across GitHub direct sources to jsDelivr CDN");

  // 7. downloadAppUpdatePackage: valid ZIP + SHA-256 verification + rejection of HTML/corrupt downloads
  const validZipBytes = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x61, 0x62, 0x63]);
  const validZipSha = crypto.createHash("sha256").update(validZipBytes).digest("hex");
  let writtenBytes = null;
  const mockStorage = {
    formats: { binary: "binary" },
    localFileSystem: {
      getFileForSaving: async (name) => ({
        nativePath: `C:\\Users\\Test\\Downloads\\${name}`,
        write: async (buf) => { writtenBytes = new Uint8Array(buf); }
      })
    }
  };

  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => validZipBytes.buffer.slice(0)
  });
  const dlOk = await downloadAppUpdatePackage([{
    url: "https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip",
    fileName: "PixelRunner-Desktop-3.2.0d-Windows.zip",
    expectedSha256: validZipSha,
    storageOverride: mockStorage
  }]);
  assert.equal(dlOk.ok, true);
  assert.equal(dlOk.verified, true);
  assert.equal(dlOk.sha256, validZipSha);
  assert.equal(dlOk.folderPath, "C:\\Users\\Test\\Downloads");
  assert.deepEqual(Array.from(writtenBytes), Array.from(validZipBytes));

  // SHA-256 mismatch rejects before write
  writtenBytes = null;
  await assert.rejects(
    () => downloadAppUpdatePackage([{
      url: "https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip",
      expectedSha256: "0".repeat(64),
      storageOverride: mockStorage
    }]),
    /SHA-256 不匹配/
  );
  assert.equal(writtenBytes, null, "corrupt download must never be written to disk");

  // Non-ZIP payload (e.g. HTML error page) rejected
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => new TextEncoder().encode("<html>404</html>").buffer
  });
  await assert.rejects(
    () => downloadAppUpdatePackage([{
      url: "https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip",
      storageOverride: mockStorage
    }]),
    /不是有效的 ZIP 安装包/
  );

  // Auto-install mode writes verified ZIP to temp folder and invokes native installer launcher
  let launchedZipPath = "";
  let tempWrittenBytes = null;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => validZipBytes.buffer.slice(0)
  });
  const dlAuto = await downloadAppUpdatePackage([{
    url: "https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip",
    fileName: "PixelRunner-Desktop-3.2.0d-Windows.zip",
    expectedSha256: validZipSha,
    autoInstall: true,
    storageOverride: {
      formats: { binary: "binary" },
      localFileSystem: {
        getTemporaryFolder: async () => ({
          createFile: async (name) => ({
            nativePath: `C:\\Users\\Test\\AppData\\Local\\Temp\\${name}`,
            write: async (buf) => { tempWrittenBytes = new Uint8Array(buf); }
          })
        })
      }
    },
    installerLauncherOverride: async (zipPath) => {
      launchedZipPath = zipPath;
      return true;
    }
  }]);
  assert.equal(dlAuto.ok, true);
  assert.equal(dlAuto.autoInstallLaunched, true);
  assert.equal(launchedZipPath, "C:\\Users\\Test\\AppData\\Local\\Temp\\PixelRunner-Desktop-3.2.0d-Windows.zip");
  assert.deepEqual(Array.from(tempWrittenBytes), Array.from(validZipBytes));

  // Auto-install rejects SHA-256 mismatch BEFORE writing or launching installer
  launchedZipPath = "";
  await assert.rejects(
    () => downloadAppUpdatePackage([{
      url: "https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip",
      expectedSha256: "0".repeat(64),
      autoInstall: true,
      storageOverride: mockStorage,
      installerLauncherOverride: async (zipPath) => {
        launchedZipPath = zipPath;
        return true;
      }
    }]),
    /SHA-256 不匹配/
  );
  assert.equal(launchedZipPath, "", "corrupt archive must never launch installer");

  // User cancels save dialog -> no fetch occurs
  let fetchCalledOnCancel = false;
  globalThis.fetch = async () => { fetchCalledOnCancel = true; return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) }; };
  const dlCancel = await downloadAppUpdatePackage([{
    url: "https://github.com/XIAOTsune/PixelRunner/releases/download/v3.2.0/test.zip",
    storageOverride: { localFileSystem: { getFileForSaving: async () => null } }
  }]);
  assert.equal(dlCancel.cancelled, true);
  assert.equal(fetchCalledOnCancel, false);
} finally {
  globalThis.fetch = originalFetch;
}

// 8. Webview updater modal uses overlay-modal .is-open contract
const webviewUpdaterSrc = fs.readFileSync(new URL("../src/webview/updater.js", import.meta.url), "utf8");
assert.match(webviewUpdaterSrc, /is-open/, "updater modal must toggle .is-open to match .overlay-modal CSS");
assert.doesNotMatch(webviewUpdaterSrc, /classList\.toggle\(["']open["']/, "updater modal must never toggle nonexistent .open class");

console.log("Online updater config, multi-source fallback, SHA-256, and download verification checks passed.");
