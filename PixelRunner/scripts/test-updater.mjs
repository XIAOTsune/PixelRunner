import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import fs from "node:fs";

import {
  BUILD_FLAVORS,
  UPDATER_RELEASES_PAGE_URL,
  buildUpdateCheckSources,
  classifyReleaseRelation,
  compareSemver,
  computeSha256Hex,
  isNewerVersion,
  isOlderVersion,
  matchAssetFlavorByName,
  mergeReleaseHistory,
  normalizeBuildFlavor,
  normalizeSemver,
  parseGitHubReleaseResponse,
  parseGitHubReleasesListResponse,
  parseUpdateManifest,
  sha256HexSync
} from "../src/shared/updater-config.js";
import {
  createUpdater,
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
assert.equal(isOlderVersion("3.1.9", "3.2.0"), true);
assert.equal(isOlderVersion("3.2.0", "3.2.0d"), false);
assert.equal(classifyReleaseRelation("3.2.1", "3.2.0"), "newer");
assert.equal(classifyReleaseRelation("3.2.0", "3.2.0d"), "current");
assert.equal(classifyReleaseRelation("3.1.9", "3.2.0"), "older");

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
  releaseUrl: `${UPDATER_RELEASES_PAGE_URL}/tag/v3.2.0`,
  notes: "中文更新日志",
  notesEn: "English notes",
  packages: {
    "desktop-win": {
      name: "PixelRunner-Desktop-3.2.0d-Windows.zip",
      url: `${UPDATER_RELEASES_PAGE_URL}/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip`,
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
  html_url: `${UPDATER_RELEASES_PAGE_URL}/tag/v3.2.1`,
  published_at: "2026-12-11T00:00:00Z",
  body: "Release body",
  assets: [
    {
      name: "PixelRunner-Desktop-3.2.1d-macOS.zip",
      browser_download_url: `${UPDATER_RELEASES_PAGE_URL}/download/v3.2.1/PixelRunner-Desktop-3.2.1d-macOS.zip`,
      size: 3100000,
      digest: `sha256:${expectedNodeHash}`
    }
  ]
});
assert.equal(parsedGhRelease.version, "3.2.1");
assert.equal(parsedGhRelease.packages["desktop-macos"].sha256, expectedNodeHash);
assert.equal(parseGitHubReleaseResponse({ draft: true, tag_name: "v9.9.9" }), null);

// 5. Arbitrary HTTPS mirrors are blocked
const customSources = buildUpdateCheckSources("https://mirror.example.com/update-manifest.json");
assert.equal(customSources[0].id, "github-release-manifest");
assert.equal(buildUpdateCheckSources("http://evil.example.com/m.json")[0].id, "github-release-manifest");

// 6. Generate a real schema-v1 manifest, then use it through the host download flow.
const validZipBytes = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x61, 0x62, 0x63]);
const validZipSha = crypto.createHash("sha256").update(validZipBytes).digest("hex");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "pixelrunner-update-"));
const originalFetch = globalThis.fetch;
try {
  for (const name of ["PixelRunner-UXP-3.2.0.zip", "PixelRunner-Desktop-3.2.0d-Windows.zip", "PixelRunner-Desktop-3.2.0d-macOS.zip"]) {
    fs.writeFileSync(path.join(fixture, name), validZipBytes);
  }
  const generator = fileURLToPath(new URL("../../scripts/generate-update-manifest.mjs", import.meta.url));
  const output = path.join(fixture, "update-manifest.json");
  const generate = (...args) => {
    execFileSync(process.execPath, [generator, "--version", "3.2.0", "--assets-dir", fixture, "--out", output, ...args], { windowsHide: true });
    return JSON.parse(fs.readFileSync(output, "utf8"));
  };
  assert.equal(generate("--repo", "example/my-fork").releaseUrl, "https://github.com/example/my-fork/releases/tag/v3.2.0");
  const generated = generate();
  assert.equal(generated.schemaVersion, 1);
  assert.equal(Object.hasOwn(generated, "signature"), false);
  assert.equal(parseUpdateManifest({ ...generated, schemaVersion: 2 }), null);
  assert.equal(parseUpdateManifest({ ...generated, tag: "v3.1.9" }), null);
  const mismatched = structuredClone(generated);
  mismatched.packages["desktop-win"].url = generated.packages["desktop-macos"].url;
  assert.equal(parseUpdateManifest(mismatched).packages["desktop-win"], undefined);
  globalThis.fetch = async () => ({ ok: true, text: async () => JSON.stringify(generated) });
  for (const flavor of Object.values(BUILD_FLAVORS)) {
    const result = await createUpdater("3.1.9", flavor).check();
    assert.equal(result.matchedPackage.flavor, flavor);
    assert.equal(result.matchedPackage.sha256, validZipSha);
    assert.equal(result.source, "github-release-manifest");
  }
  const updater = createUpdater("3.1.1d", "desktop-win");
  await assert.rejects(updater.download([{}]), /重新检查更新/);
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
        text: async () => JSON.stringify(generated)
      };
    }
    throw new Error(`Unexpected URL: ${reqUrl}`);
  };
  const checkRes = await updater.check([{ currentVersion: "99.0.0", flavor: "desktop-macos" }]);
  assert.equal(checkRes.ok, true);
  await assert.rejects(updater.download([{ url: checkRes.matchedPackage.url, expectedSha256: "0".repeat(64) }]), /重新检查更新/);
  await assert.rejects(downloadAppUpdatePackage([{ url: checkRes.matchedPackage.url }]), /SHA-256/);
  assert.equal(checkRes.source, "jsdelivr-cdn");
  assert.equal(checkRes.hasUpdate, true);
  assert.equal(checkRes.latestVersion, "3.2.0");
  assert.equal(checkRes.matchedPackage.name, "PixelRunner-Desktop-3.2.0d-Windows.zip");
  assert.equal(attemptedUrls.length, 3, "fell back across GitHub direct sources to jsDelivr CDN");

  // 7. downloadAppUpdatePackage: valid ZIP + SHA-256 verification + rejection of HTML/corrupt downloads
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
  const dlOk = await updater.download([{
    url: checkRes.matchedPackage.url,
    expectedSha256: checkRes.matchedPackage.sha256
  }], { storage: mockStorage });
  assert.equal(dlOk.ok, true);
  assert.equal(dlOk.verified, true);
  assert.equal(dlOk.sha256, validZipSha);
  assert.equal(dlOk.folderPath, "C:\\Users\\Test\\Downloads");
  assert.deepEqual(Array.from(writtenBytes), Array.from(validZipBytes));

  // SHA-256 mismatch rejects before write
  writtenBytes = null;
  await assert.rejects(
    () => downloadAppUpdatePackage([{
      url: `${UPDATER_RELEASES_PAGE_URL}/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip`,
      expectedSha256: "0".repeat(64),
      expectedSize: validZipBytes.length
    }], { storage: mockStorage }),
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
      url: `${UPDATER_RELEASES_PAGE_URL}/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip`,
      expectedSize: validZipBytes.length, expectedSha256: validZipSha
    }], { storage: mockStorage }),
    /不是有效的 ZIP 安装包/
  );

  // User cancels save dialog -> no fetch occurs
  let fetchCalledOnCancel = false;
  globalThis.fetch = async () => { fetchCalledOnCancel = true; return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) }; };
  const dlCancel = await downloadAppUpdatePackage([{
    url: `${UPDATER_RELEASES_PAGE_URL}/download/v3.2.0/test.zip`,
    expectedSize: validZipBytes.length, expectedSha256: validZipSha
  }], { storage: { localFileSystem: { getFileForSaving: async () => null } } });
  assert.equal(dlCancel.cancelled, true);
  assert.equal(fetchCalledOnCancel, false);

  // 7b. Range-chunked 206 download reports real multi-chunk byte progress and reassembles exact SHA-256
  const largeZipBytes = new Uint8Array(1200 * 1024);
  largeZipBytes.set([0x50, 0x4b, 0x03, 0x04], 0);
  for (let i = 4; i < largeZipBytes.length; i += 1) largeZipBytes[i] = (i * 31 + 17) & 0xff;
  const largeZipSha = crypto.createHash("sha256").update(largeZipBytes).digest("hex");
  const rangeEvents = [];
  let rangeChunkRequests = 0;
  globalThis.fetch = async (_url, opts = {}) => {
    const rangeHeader = String((opts.headers && (opts.headers.Range || opts.headers.range)) || "");
    const match = rangeHeader.match(/^bytes=(\d+)-(\d+)$/);
    assert.ok(match, "expected Range request header");
    rangeChunkRequests += 1;
    const start = Number(match[1]);
    const end = Math.min(largeZipBytes.length - 1, Number(match[2]));
    const slice = largeZipBytes.slice(start, end + 1);
    return {
      ok: true,
      status: 206,
      url: "https://objects.githubusercontent.com/signed-update-archive.zip",
      headers: new Headers({
        "content-range": `bytes ${start}-${end}/${largeZipBytes.length}`,
        "content-length": String(slice.byteLength)
      }),
      arrayBuffer: async () => slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength)
    };
  };
  const dlRange = await downloadAppUpdatePackage([{
    url: `${UPDATER_RELEASES_PAGE_URL}/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip`,
    fileName: "PixelRunner-Desktop-3.2.0d-Windows.zip",
    expectedSize: largeZipBytes.length,
    expectedSha256: largeZipSha,
  }], {
    storage: mockStorage,
    onProgress: (ev) => rangeEvents.push(ev)
  });
  assert.equal(dlRange.ok, true);
  assert.equal(dlRange.verified, true);
  assert.equal(dlRange.byteLength, largeZipBytes.length);
  assert.equal(rangeChunkRequests, 3, "1200 KiB payload should download in 3 Range chunks (512 + 512 + 176 KiB)");
  assert.equal(crypto.createHash("sha256").update(writtenBytes).digest("hex"), largeZipSha);
  const downloadProgressEvents = rangeEvents.filter((e) => e.phase === "downloading");
  assert.equal(downloadProgressEvents.length, 3, "each Range chunk must emit a downloading progress update");
  assert.equal(downloadProgressEvents[0].loadedBytes, 512 * 1024);
  assert.equal(downloadProgressEvents[1].loadedBytes, 1024 * 1024);
  assert.equal(downloadProgressEvents[2].loadedBytes, largeZipBytes.length);
  assert.ok(downloadProgressEvents.every((e) => e.indeterminate === false && e.totalBytes === largeZipBytes.length));
  assert.deepEqual(
    rangeEvents.map((e) => e.phase),
    ["preparing", "connecting", "downloading", "downloading", "downloading", "verifying", "writing", "done"]
  );
  assert.equal(rangeEvents.at(-1).percent, 100);

  // 7c. Range rejection (416) falls back cleanly to plain GET + ReadableStream progress
  const streamEvents = [];
  let plainGetCalled = false;
  globalThis.fetch = async (_url, opts = {}) => {
    const hasRange = Boolean(opts.headers && (opts.headers.Range || opts.headers.range));
    if (hasRange) {
      return { ok: false, status: 416, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) };
    }
    plainGetCalled = true;
    const partA = validZipBytes.slice(0, 5);
    const partB = validZipBytes.slice(5);
    let idx = 0;
    return {
      ok: true,
      status: 200,
      headers: new Headers({ "content-length": String(validZipBytes.length) }),
      body: {
        getReader() {
          return {
            async read() {
              if (idx === 0) { idx = 1; return { done: false, value: partA }; }
              if (idx === 1) { idx = 2; return { done: false, value: partB }; }
              return { done: true, value: undefined };
            },
            releaseLock() {}
          };
        }
      }
    };
  };
  const dlFallback = await downloadAppUpdatePackage([{
    url: `${UPDATER_RELEASES_PAGE_URL}/download/v3.2.0/PixelRunner-Desktop-3.2.0d-Windows.zip`,
    fileName: "PixelRunner-Desktop-3.2.0d-Windows.zip",
    expectedSha256: validZipSha,
    expectedSize: validZipBytes.length
  }], {
    storage: mockStorage,
    onProgress: (ev) => streamEvents.push(ev)
  });
  assert.equal(plainGetCalled, true);
  assert.equal(dlFallback.ok, true);
  assert.equal(dlFallback.verified, true);
  assert.ok(streamEvents.some((e) => e.phase === "downloading" && e.loadedBytes === validZipBytes.length));
  assert.equal(streamEvents.at(-1).phase, "done");
  // The Releases API also supports direct downloads when a digest is available.
  const asset = generated.packages["desktop-win"];
  const release = { tag_name: generated.tag, assets: [{
    name: asset.name, size: asset.size, browser_download_url: asset.url, digest: `sha256:${asset.sha256}`
  }] };
  globalThis.fetch = async url => String(url).startsWith("https://api.github.com/")
    ? { ok: true, text: async () => JSON.stringify(release) }
    : { ok: false, status: 503 };
  assert.equal((await updater.check()).matchedPackage.url, asset.url);
  delete release.assets[0].digest;
  const manual = await updater.check();
  assert.equal(manual.hasUpdate, true);
  assert.equal(manual.matchedPackage, null);
  assert.equal(manual.releaseUrl, generated.releaseUrl);
  await assert.rejects(updater.download([{ url: asset.url, expectedSha256: asset.sha256 }]), /重新检查更新/);

  // 7d. History generation, merging, and rollback download verification
  const prevZipBytes = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x72, 0x6f, 0x6c, 0x6c]);
  const prevZipSha = crypto.createHash("sha256").update(prevZipBytes).digest("hex");
  const fixture321 = fs.mkdtempSync(path.join(os.tmpdir(), "pixelrunner-update-321-"));
  try {
    for (const name of ["PixelRunner-UXP-3.2.1.zip", "PixelRunner-Desktop-3.2.1d-Windows.zip", "PixelRunner-Desktop-3.2.1d-macOS.zip"]) {
      fs.writeFileSync(path.join(fixture321, name), prevZipBytes);
    }
    execFileSync(
      process.execPath,
      [generator, "--version", "3.2.1", "--assets-dir", fixture321, "--history-from", output, "--notes", "v3.2.1 正式版说明", "--out", output],
      { windowsHide: true }
    );
    const manifestWithHistory = JSON.parse(fs.readFileSync(output, "utf8"));
    assert.equal(manifestWithHistory.version, "3.2.1");
    assert.deepEqual(manifestWithHistory.history.map((item) => item.version), ["3.2.1", "3.2.0"]);
    assert.equal(manifestWithHistory.history[1].packages["desktop-win"].sha256, validZipSha);

    const parsedWithHistory = parseUpdateManifest(manifestWithHistory);
    assert.equal(parsedWithHistory.history.length, 2);
    assert.equal(parsedWithHistory.history[0].version, "3.2.1");
    assert.equal(parsedWithHistory.history[1].version, "3.2.0");

    // Re-generating 3.2.1 updates 3.2.1 in place without duplicating entries
    execFileSync(
      process.execPath,
      [generator, "--version", "3.2.1", "--assets-dir", fixture321, "--history-from", output, "--notes", "v3.2.1 更新后说明", "--out", output],
      { windowsHide: true }
    );
    const regenerated = JSON.parse(fs.readFileSync(output, "utf8"));
    assert.deepEqual(regenerated.history.map((item) => item.version), ["3.2.1", "3.2.0"]);
    assert.equal(regenerated.history[0].notes, "v3.2.1 更新后说明");

    // GitHub Releases list parsing + merge with manifest history
    const ghListParsed = parseGitHubReleasesListResponse([
      { draft: true, tag_name: "v9.9.9" },
      {
        tag_name: "v3.1.9",
        html_url: `${UPDATER_RELEASES_PAGE_URL}/tag/v3.1.9`,
        published_at: "2026-12-01T00:00:00Z",
        body: "v3.1.9 历史更新",
        assets: [{
          name: "PixelRunner-Desktop-3.1.9d-Windows.zip",
          size: prevZipBytes.length,
          browser_download_url: `${UPDATER_RELEASES_PAGE_URL}/download/v3.1.9/PixelRunner-Desktop-3.1.9d-Windows.zip`,
          digest: `sha256:${prevZipSha}`
        }]
      },
      {
        tag_name: "v3.1.8",
        html_url: `${UPDATER_RELEASES_PAGE_URL}/tag/v3.1.8`,
        published_at: "2026-11-20T00:00:00Z",
        body: "无 digest 的更早历史版本",
        assets: [{
          name: "PixelRunner-Desktop-3.1.8d-Windows.zip",
          size: prevZipBytes.length,
          browser_download_url: `${UPDATER_RELEASES_PAGE_URL}/download/v3.1.8/PixelRunner-Desktop-3.1.8d-Windows.zip`
        }]
      }
    ]);
    assert.deepEqual(ghListParsed.map((item) => item.version), ["3.1.9", "3.1.8"]);
    const mergedHistory = mergeReleaseHistory(parsedWithHistory.history, ghListParsed);
    assert.deepEqual(mergedHistory.map((item) => item.version), ["3.2.1", "3.2.0", "3.1.9", "3.1.8"]);

    // Host updater.getHistory merges manifest + GitHub releases and approves verified rollback downloads
    const rollbackUpdater = createUpdater("3.2.1", "desktop-win");
    globalThis.fetch = async (url) => {
      const reqUrl = String(url);
      if (reqUrl.includes("update-manifest.json")) {
        return { ok: true, status: 200, text: async () => JSON.stringify(regenerated) };
      }
      if (reqUrl.startsWith("https://api.github.com/repos/XIAOTsune/PixelRunner/releases?")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify([
            {
              tag_name: "v3.1.9",
              html_url: `${UPDATER_RELEASES_PAGE_URL}/tag/v3.1.9`,
              published_at: "2026-12-01T00:00:00Z",
              body: "v3.1.9 历史更新",
              assets: [{
                name: "PixelRunner-Desktop-3.1.9d-Windows.zip",
                size: prevZipBytes.length,
                browser_download_url: `${UPDATER_RELEASES_PAGE_URL}/download/v3.1.9/PixelRunner-Desktop-3.1.9d-Windows.zip`,
                digest: `sha256:${prevZipSha}`
              }]
            },
            {
              tag_name: "v3.1.8",
              html_url: `${UPDATER_RELEASES_PAGE_URL}/tag/v3.1.8`,
              published_at: "2026-11-20T00:00:00Z",
              body: "无 digest 的更早版本",
              assets: [{
                name: "PixelRunner-Desktop-3.1.8d-Windows.zip",
                size: prevZipBytes.length,
                browser_download_url: `${UPDATER_RELEASES_PAGE_URL}/download/v3.1.8/PixelRunner-Desktop-3.1.8d-Windows.zip`
              }]
            }
          ])
        };
      }
      return { ok: false, status: 404, text: async () => "not found" };
    };
    const historyRes = await rollbackUpdater.getHistory();
    assert.equal(historyRes.ok, true);
    assert.deepEqual(historyRes.releases.map((r) => r.version), ["3.2.1", "3.2.0", "3.1.9", "3.1.8"]);
    assert.equal(historyRes.releases[0].relation, "current");
    assert.equal(historyRes.releases[1].relation, "older");
    assert.equal(historyRes.releases[2].relation, "older");
    assert.equal(historyRes.releases[3].matchedPackage, null, "release without SHA-256 digest must stay manual-only");

    // Rollback to v3.2.0 succeeds with SHA-256 verification
    const rollbackTarget = historyRes.releases[1].matchedPackage;
    assert.ok(rollbackTarget);
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => validZipBytes.buffer.slice(0)
    });
    const rollbackDl = await rollbackUpdater.download([{
      url: rollbackTarget.url,
      expectedSha256: rollbackTarget.sha256
    }], { storage: mockStorage });
    assert.equal(rollbackDl.ok, true);
    assert.equal(rollbackDl.verified, true);
    assert.equal(rollbackDl.sha256, validZipSha);

    // Unapproved v3.1.8 (missing digest) cannot be downloaded via host bypass
    await assert.rejects(
      rollbackUpdater.download([{
        url: `${UPDATER_RELEASES_PAGE_URL}/download/v3.1.8/PixelRunner-Desktop-3.1.8d-Windows.zip`,
        expectedSha256: prevZipSha
      }], { storage: mockStorage }),
      /重新检查更新/
    );

    // History fallback still succeeds when GitHub Releases list API is rate-limited (403)
    globalThis.fetch = async (url) => {
      const reqUrl = String(url);
      if (reqUrl.includes("update-manifest.json")) {
        return { ok: true, status: 200, text: async () => JSON.stringify(regenerated) };
      }
      return { ok: false, status: 403, text: async () => "rate limited" };
    };
    const manifestOnlyHistory = await rollbackUpdater.getHistory();
    assert.equal(manifestOnlyHistory.ok, true);
    assert.deepEqual(manifestOnlyHistory.releases.map((r) => r.version), ["3.2.1", "3.2.0"]);

    // 7e. Desktop auto-install: upgrades & reinstalls launch native installer; rollbacks & UXP stay manual
    {
      const savedLauncher = globalThis.__pixelrunnerLaunchUpdateInstaller;
      let launchedCalls = [];
      let tempWriteCount = 0;
      let saveDialogCount = 0;
      const autoInstallStorage = {
        formats: { binary: "binary" },
        localFileSystem: {
          getTemporaryFolder: async () => ({
            createFile: async (name) => ({
              nativePath: `C:\\Temp\\PixelRunner\\${name}`,
              write: async (buf) => {
                tempWriteCount += 1;
                writtenBytes = new Uint8Array(buf);
              }
            })
          }),
          getFileForSaving: async (name) => {
            saveDialogCount += 1;
            return {
              nativePath: `C:\\Users\\Test\\Downloads\\${name}`,
              write: async (buf) => { writtenBytes = new Uint8Array(buf); }
            };
          }
        }
      };
      try {
        globalThis.__pixelrunnerLaunchUpdateInstaller = async (zipPath, sha) => {
          launchedCalls.push({ zipPath, sha });
          return true;
        };

        // Desktop upgrade (3.1.9 -> 3.2.1) auto-installs via temp folder without Save dialog
        const winUpgradeUpdater = createUpdater("3.1.9", "desktop-win");
        globalThis.fetch = async (url) => {
          if (String(url).includes("update-manifest.json")) {
            return { ok: true, status: 200, text: async () => JSON.stringify(regenerated) };
          }
          return { ok: true, status: 200, arrayBuffer: async () => prevZipBytes.buffer.slice(0) };
        };
        const upgradeCheck = await winUpgradeUpdater.check();
        assert.equal(upgradeCheck.canAutoInstall, true);
        const autoEvents = [];
        const autoRes = await winUpgradeUpdater.download([{
          url: upgradeCheck.matchedPackage.url,
          expectedSha256: upgradeCheck.matchedPackage.sha256,
          autoInstall: true
        }], {
          storage: autoInstallStorage,
          onProgress: (ev) => autoEvents.push(ev)
        });
        assert.equal(autoRes.ok, true);
        assert.equal(autoRes.autoInstallLaunched, true);
        assert.equal(autoRes.autoInstallCancelled, false);
        assert.equal(tempWriteCount, 1);
        assert.equal(saveDialogCount, 0);
        assert.equal(launchedCalls.length, 1);
        assert.equal(launchedCalls[0].zipPath, "C:\\Temp\\PixelRunner\\PixelRunner-Desktop-3.2.1d-Windows.zip");
        assert.equal(launchedCalls[0].sha, prevZipSha);
        assert.ok(autoEvents.some((ev) => ev.phase === "launching"));

        // UAC / admin elevation declined -> autoInstallCancelled: true
        launchedCalls = [];
        const declinedRes = await winUpgradeUpdater.download([{
          url: upgradeCheck.matchedPackage.url,
          expectedSha256: upgradeCheck.matchedPackage.sha256,
          autoInstall: true
        }], {
          storage: autoInstallStorage,
          installerLauncher: async (zipPath, sha) => {
            launchedCalls.push({ zipPath, sha });
            return false;
          }
        });
        assert.equal(declinedRes.ok, true);
        assert.equal(declinedRes.autoInstallLaunched, false);
        assert.equal(declinedRes.autoInstallCancelled, true);
        assert.equal(launchedCalls.length, 1);

        // Desktop reinstall of current version (3.2.1 -> 3.2.1) allows auto-install,
        // while rollback to older version (3.2.1 -> 3.2.0) is forced to manual Save dialog!
        const winHistoryUpdater = createUpdater("3.2.1", "desktop-win");
        globalThis.fetch = async (url) => {
          const reqUrl = String(url);
          if (reqUrl.includes("update-manifest.json")) {
            return { ok: true, status: 200, text: async () => JSON.stringify(regenerated) };
          }
          if (reqUrl.includes("3.2.1")) {
            return { ok: true, status: 200, arrayBuffer: async () => prevZipBytes.buffer.slice(0) };
          }
          if (reqUrl.includes("3.2.0")) {
            return { ok: true, status: 200, arrayBuffer: async () => validZipBytes.buffer.slice(0) };
          }
          return { ok: false, status: 404, text: async () => "not found" };
        };
        const histForAuto = await winHistoryUpdater.getHistory();
        assert.equal(histForAuto.canAutoInstall, true);
        launchedCalls = [];
        const reinstallRes = await winHistoryUpdater.download([{
          url: histForAuto.releases[0].matchedPackage.url,
          expectedSha256: histForAuto.releases[0].matchedPackage.sha256,
          autoInstall: true
        }], { storage: autoInstallStorage });
        assert.equal(reinstallRes.autoInstallLaunched, true);
        assert.equal(launchedCalls.length, 1);

        launchedCalls = [];
        saveDialogCount = 0;
        const forcedManualRollback = await winHistoryUpdater.download([{
          url: histForAuto.releases[1].matchedPackage.url,
          expectedSha256: histForAuto.releases[1].matchedPackage.sha256,
          autoInstall: true
        }], { storage: autoInstallStorage });
        assert.equal(forcedManualRollback.ok, true);
        assert.equal(forcedManualRollback.autoInstallLaunched, false);
        assert.equal(forcedManualRollback.autoInstallCancelled, false);
        assert.equal(launchedCalls.length, 0, "older-version rollback must never auto-launch installer");
        assert.equal(saveDialogCount, 1, "older-version rollback must prompt manual save dialog");

        // Standard UXP edition never auto-launches desktop installer
        const uxpUpdater = createUpdater("3.1.9", "uxp-standard");
        globalThis.fetch = async (url) => {
          if (String(url).includes("update-manifest.json")) {
            return { ok: true, status: 200, text: async () => JSON.stringify(regenerated) };
          }
          return { ok: true, status: 200, arrayBuffer: async () => prevZipBytes.buffer.slice(0) };
        };
        const uxpCheck = await uxpUpdater.check();
        assert.equal(uxpCheck.canAutoInstall, false);
        launchedCalls = [];
        saveDialogCount = 0;
        const uxpDl = await uxpUpdater.download([{
          url: uxpCheck.matchedPackage.url,
          expectedSha256: uxpCheck.matchedPackage.sha256,
          autoInstall: true
        }], { storage: autoInstallStorage });
        assert.equal(uxpDl.autoInstallLaunched, false);
        assert.equal(launchedCalls.length, 0);
        assert.equal(saveDialogCount, 1);
      } finally {
        if (savedLauncher === undefined) delete globalThis.__pixelrunnerLaunchUpdateInstaller;
        else globalThis.__pixelrunnerLaunchUpdateInstaller = savedLauncher;
      }
    }
  } finally {
    for (const file of fs.readdirSync(fixture321)) fs.unlinkSync(path.join(fixture321, file));
    fs.rmdirSync(fixture321);
  }
} finally {
  globalThis.fetch = originalFetch;
  for (const file of fs.readdirSync(fixture)) fs.unlinkSync(path.join(fixture, file));
  fs.rmdirSync(fixture);
}

// 8. Webview updater modal uses overlay-modal .is-open contract and wires progress bar UI
const webviewUpdaterSrc = fs.readFileSync(new URL("../src/webview/updater.js", import.meta.url), "utf8");
const appHtmlSrc = fs.readFileSync(new URL("../app.html", import.meta.url), "utf8");
const runtimeSrc = fs.readFileSync(new URL("../src/webview/runtime.js", import.meta.url), "utf8");
const hostMainSrc = fs.readFileSync(new URL("../src/host/main.js", import.meta.url), "utf8");
assert.match(webviewUpdaterSrc, /is-open/, "updater modal must toggle .is-open to match .overlay-modal CSS");
assert.doesNotMatch(webviewUpdaterSrc, /classList\.toggle\(["']open["']/, "updater modal must never toggle nonexistent .open class");
assert.doesNotMatch(appHtmlSrc, /settingsUpdateMirrorUrlInput/);
assert.doesNotMatch(webviewUpdaterSrc, /customManifestUrl/);
assert.match(appHtmlSrc, /id="updateProgressBox"/, "update modal must render progress bar container");
assert.match(appHtmlSrc, /id="updateProgressFill"/, "update modal must render progress bar fill");
assert.match(appHtmlSrc, /id="btnOpenUpdateHistory"/, "settings must expose history & rollback button");
assert.match(appHtmlSrc, /id="btnUpdateTabHistory"/, "update modal must render history & rollback tab");
assert.match(appHtmlSrc, /id="updateHistoryList"/, "update modal must render release history list");
assert.match(appHtmlSrc, /id="updateRollbackConfirmBox"/, "update modal must render inline rollback confirmation");
assert.match(appHtmlSrc, /id="btnHistoryExportBackup"/, "rollback detail must offer one-click bundle backup export");
assert.match(webviewUpdaterSrc, /updater\.getHistory/, "webview updater must query updater.getHistory");
assert.match(webviewUpdaterSrc, /exportTemplatesAsJson/, "rollback flow must wire bundle backup export");
assert.match(webviewUpdaterSrc, /autoInstallLaunched/, "webview updater must handle desktop auto-install launch result");
assert.match(webviewUpdaterSrc, /autoInstallCancelled/, "webview updater must handle declined admin permission");
assert.match(webviewUpdaterSrc, /canAutoInstall/, "webview updater must reflect host auto-install capability");
assert.match(runtimeSrc, /pixelrunner\.updater\.progress/, "webview runtime must dispatch updater progress events");
assert.match(hostMainSrc, /pixelrunner\.updater\.progress/, "host bridge must stream updater progress events");
assert.match(hostMainSrc, /case "updater\.getHistory":/, "host bridge must handle updater.getHistory");

console.log("Online updater config, multi-source fallback, SHA-256, and download verification checks passed.");
