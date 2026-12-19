import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { getReleaseBuildArgs } from "./package-test.mjs";

const execFileAsync = promisify(execFile);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(await readFile(path.join(rootDir, "manifest.json"), "utf8"));
const networkDomains = manifest.requiredPermissions.network.domains;
const webviewDomains = manifest.requiredPermissions.webview.domains;

assert.equal(manifest.manifestVersion, 5);
assert.equal(manifest.addon, undefined);
assert.equal(manifest.requiredPermissions.enableAddon, undefined);
assert.equal(networkDomains, "all", "UXP host downloads must allow previously unknown CDN domains");
assert.ok(Array.isArray(webviewDomains) && !webviewDomains.includes("all"), "WebView navigation remains scoped");
assert.ok(webviewDomains.includes("https://*.volces.com"), "existing Volcengine WebView assets remain allowed");
assert.ok(!webviewDomains.some(domain => domain.startsWith("wss:")), "the WebView must not receive WSS grants");

const tempDir = await mkdtemp(path.join(os.tmpdir(), "pixelrunner-release-compat-"));
const outputDir = path.join(tempDir, "dist");

try {
  // Exercise the exact build arguments used by the standard release packager.
  await execFileAsync(process.execPath, getReleaseBuildArgs(tempDir), { cwd: rootDir });

  for (const bundleName of ["core.bundle.js", "tools.core.js", "host.bundle.js", "app.bundle.js", "relight-meshes.js", "effect-catalog.js"]) {
    const bundlePath = path.join(outputDir, bundleName);
    const bundle = await readFile(bundlePath, "utf8");
    assert.ok(bundle.length > 0, `${bundleName} is generated`);
    assert.doesNotMatch(bundle, /\b_0x[\da-f]+\b/i, `${bundleName} is not obfuscated in the compatibility release`);
    assert.doesNotMatch(bundle, /sourceMappingURL\s*=/i, `${bundleName} does not expose a source map`);
    if (bundleName === "effect-catalog.js") {
      const api = {};
      runInNewContext(bundle, api);
      const { EFFECT_PRESETS } = await import("../src/webview/third-party-effect-catalog.js");
      assert.deepEqual(Array.from(api.PixelRunnerEffectCatalog.EFFECT_PRESETS, p => p.id), EFFECT_PRESETS.map(p => p.id));
    }
    if (bundleName === "app.bundle.js" || bundleName === "core.bundle.js") {
      assert.doesNotMatch(bundle, /head-portrait-refine/, "preset data must stay out of startup bundles");
    }
    if (bundleName === "relight-meshes.js") {
      const api = {};
      runInNewContext(bundle, api);
      const meshes = JSON.parse(await readFile(path.join(rootDir, "src/webview/relight-meshes.json"), "utf8"));
      assert.deepEqual(JSON.parse(JSON.stringify(api.PixelRunnerRelightMeshes)), meshes);
    }
    if (bundleName === "host.bundle.js") {
      assert.doesNotMatch(bundle, /pixelrunner-network\.uxpaddon|PixelRunnerNetworkHelper|startHelperHttp|takeHttpMessages/,
        "standard host bundle must not depend on a native network addon or helper");
    }
    await execFileAsync(process.execPath, ["--check", bundlePath]);
  }
  assert.equal((await readdir(outputDir)).filter((name) => name.endsWith(".map")).length, 0, "release output has no source maps");
} finally {
  await rm(tempDir, { recursive: true, force: true });
}

console.log("Release compatibility checks passed.");
