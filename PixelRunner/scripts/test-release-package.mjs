import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  RELEASE_PRODUCT_NAME,
  getReleasePackageNames,
  getReleaseBuildArgs,
  assertReleaseArchiveSafety
} from "./package-test.mjs";
import { createReleaseManifest, resolveReleaseFlavor } from "./release-flavor.mjs";
import { runInNewContext } from "node:vm";
import { matchAssetFlavorByName } from "../src/shared/updater-config.js";

const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const indexHtml = await readFile(new URL("../index.html", import.meta.url), "utf8");
const appHtml = await readFile(new URL("../app.html", import.meta.url), "utf8");
const hostMain = await readFile(new URL("../src/host/main.js", import.meta.url), "utf8");

assert.equal(RELEASE_PRODUCT_NAME, "像素起子");
assert.equal(manifest.id, "com.tsune.pixelrunner");
assert.equal(manifest.name, RELEASE_PRODUCT_NAME);
assert.equal(manifest.entrypoints[0].label.default, RELEASE_PRODUCT_NAME);
assert.match(manifest.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, "UXP manifest version must be valid SemVer");
assert.equal(packageJson.name, "pixelrunner-uxp");
assert.equal(packageJson.version, manifest.version);
assert.deepEqual(getReleasePackageNames(manifest.version), {
  packageDirName: `像素起子V${manifest.version}`,
  packageZipName: `像素起子V${manifest.version}.zip`
});
assert.deepEqual(getReleasePackageNames(manifest.version, { hardened: true }), {
  packageDirName: `像素起子V${manifest.version}-加固版`,
  packageZipName: `像素起子V${manifest.version}-加固版.zip`
});
for (const source of [indexHtml, appHtml, hostMain]) {
  assert.doesNotMatch(source, /像素起子（小T修图助手）/);
}
assert.match(indexHtml, /<title>像素起子<\/title>/);
assert.match(appHtml, /<title>像素起子<\/title>/);
assert.match(appHtml, /<script src="dist\/core\.bundle\.js"><\/script>/);
assert.match(hostMain, /像素起子 WebView/);

const standard = resolveReleaseFlavor(["--release"]);
assert.deepEqual(standard, { flavor: "standard", networkPanel: false, hostEntry: "host-entry.js", manifestVersion: 5 });
assert.deepEqual(resolveReleaseFlavor(["--release", "--flavor", "standard"]), standard);
assert.deepEqual(resolveReleaseFlavor(["--release", "--hardened"]), standard);
assert.deepEqual(resolveReleaseFlavor(["--release", "--no-hybrid-network"]), standard);
for (const nativeDir of ["C:/uxp-native-win", "/tmp/uxp-native-macos", "/tmp/uxp-native-all"]) {
  assert.throws(() => resolveReleaseFlavor(["--release", "--native-dir", nativeDir]), /仅用于显式选择/);
  assert.throws(() => resolveReleaseFlavor(["--release", "--flavor", "standard", "--native-dir", nativeDir]), /仅用于显式选择/);
}
const hybrid = resolveReleaseFlavor(["--release", "--flavor", "hybrid", "--native-dir", "fixture"]);
assert.equal(hybrid.hostEntry, "host-network-panel-entry.js");
assert.equal(hybrid.manifestVersion, 6);
assert.deepEqual(resolveReleaseFlavor(["--release", "--network-panel"]), hybrid);
for (const args of [["--flavor"], ["--flavor", "unknown"], ["--flavor", "standard", "--network-panel"],
  ["--flavor", "hybrid", "--hardened"], ["--network-panel", "--no-hybrid-network"]]) {
  assert.throws(() => resolveReleaseFlavor(args));
}

const manifestBefore = JSON.stringify(manifest);
assert.deepEqual(createReleaseManifest(manifest, standard), manifest, "standard release retains the entire source manifest");
const hybridManifest = createReleaseManifest(manifest, hybrid);
assert.equal(hybridManifest.manifestVersion, 6);
assert.equal(hybridManifest.requiredPermissions.enableAddon, true);
assert.deepEqual(hybridManifest.requiredPermissions.network, manifest.requiredPermissions.network, "Hybrid retains UXP fallback permissions");
assert.equal(JSON.stringify(manifest), manifestBefore, "creating a validation manifest cannot mutate the standard manifest");
for (const options of [{}, { hardened: true }]) {
  const names = getReleasePackageNames(manifest.version, options);
  const hybridNames = getReleasePackageNames(manifest.version, { networkPanel: true });
  assert.notEqual(names.packageDirName, hybridNames.packageDirName);
  assert.notEqual(names.packageZipName, hybridNames.packageZipName);
  assert.match(hybridNames.packageZipName, /-Hybrid-Network\.zip$/);
  assert.doesNotMatch(hybridNames.packageZipName, /^PixelRunner-UXP-/);
  assert.equal(matchAssetFlavorByName(hybridNames.packageZipName), "", "online updates never select the Hybrid validation artifact");
}
assert.throws(() => getReleasePackageNames(manifest.version, { hardened: true, networkPanel: true }));
assert.ok(getReleaseBuildArgs("fixture").includes("standard"));
assert.ok(!getReleaseBuildArgs("fixture").includes("--network-panel"));
assert.ok(getReleaseBuildArgs("fixture", { flavor: "hybrid" }).includes("hybrid"));

function archiveFixture(nextManifest = manifest, hostBundle = "// standard UXP host") {
  return ["manifest.json", "index.html", "app.html", "dist/app.css", "dist/app.bundle.js", "dist/core.bundle.js", "dist/tools.core.js", "dist/relight-meshes.js", "dist/effect-catalog.js", "dist/host.bundle.js"]
    .map((name) => ({ name, bytes: Buffer.from(name === "manifest.json" ? JSON.stringify(nextManifest) : name === "dist/host.bundle.js" ? hostBundle : "") }));
}
assert.doesNotThrow(() => assertReleaseArchiveSafety(archiveFixture()));
assert.throws(() => assertReleaseArchiveSafety(archiveFixture(hybridManifest)), /Manifest 5/);
const withoutNetwork = JSON.parse(manifestBefore);
delete withoutNetwork.requiredPermissions.network;
assert.throws(() => assertReleaseArchiveSafety(archiveFixture(withoutNetwork)), /network.domains/);
for (const name of ["win/x64/pixelrunner-network.uxpaddon", "mac/arm64/PixelRunnerNetworkHelper", "win/x64/PixelRunnerNetworkHelper.exe"]) {
  assert.throws(() => assertReleaseArchiveSafety([...archiveFixture(), { name, bytes: Buffer.alloc(0) }]), /不能包含原生联网组件/);
}
assert.throws(() => assertReleaseArchiveSafety(archiveFixture(manifest, 'require("pixelrunner-network.uxpaddon")')), /不能使用 Hybrid 网络入口/);
const hybridFiles = [...archiveFixture(hybridManifest),
  { name: "win/x64/pixelrunner-network.uxpaddon", bytes: Buffer.alloc(0) },
  { name: "win/x64/PixelRunnerNetworkHelper.exe", bytes: Buffer.alloc(0) }];
assert.doesNotThrow(() => assertReleaseArchiveSafety(hybridFiles, hybrid));
for (const [files, flavor] of [[archiveFixture(), standard], [hybridFiles, hybrid]]) {
  for (const asset of ["dist/tools.core.js", "dist/effect-catalog.js", "dist/relight-meshes.js"]) {
    assert.throws(() => assertReleaseArchiveSafety(files.filter(file => file.name !== asset), flavor), error => error.message.includes(asset));
  }
  for (const name of ["Adobe域名拦截.ps1", "assets/other.PS1"]) {
    assert.throws(() => assertReleaseArchiveSafety([...files, { name, bytes: Buffer.alloc(0) }], flavor), /禁止的敏感文件/);
  }
}
assert.throws(() => assertReleaseArchiveSafety(hybridFiles.slice(0, -1), hybrid), /缺少原生联网助手/);

// Check every release caller as well as the resolver; never invoke a packager here.
const packageBuilder = await readFile(new URL("./package-test.mjs", import.meta.url), "utf8");
const flavorSource = await readFile(new URL("./release-flavor.mjs", import.meta.url), "utf8");
for (const platform of ["win32", "darwin", "linux"]) {
  const context = { process: { platform, argv: [] } };
  runInNewContext(`${flavorSource.replace(/^export /gm, "")}\nglobalThis.selectFlavor = resolveReleaseFlavor;`, context);
  assert.equal(context.selectFlavor(["--release"]).hostEntry, "host-entry.js", `${platform} must default to the standard host`);
  assert.equal(context.selectFlavor(["--release"]).manifestVersion, 5);
  assert.throws(() => context.selectFlavor(["--release", "--native-dir", "fixture"]), /仅用于显式选择/);
}
const releaseAll = await readFile(new URL("../../scripts/release-all.mjs", import.meta.url), "utf8");
const workflow = await readFile(new URL("../../.github/workflows/release.yml", import.meta.url), "utf8");
assert.doesNotMatch(packageBuilder, /process\.platform/, "the packaging OS must not select the release flavor");
assert.match(packageJson.scripts["package:release"], /--release --flavor standard$/);
assert.match(packageJson.scripts["build:release"], /--release --flavor standard$/);
assert.match(packageJson.scripts["package:network-panel"], /--release --flavor hybrid$/);
assert.match(releaseAll, /\["\.\/scripts\/package-test\.mjs", "--release", "--flavor", "standard"\]/);
assert.match(workflow, /package-test\.mjs --release --flavor standard/);
assert.doesNotMatch(workflow, /--native-dir|--network-panel|uxp-native-|build-network-panel\.mjs/);
assert.match(workflow, /PixelRunner-UXP-\$\{ver\}\.zip/);
assert.match(workflow, /working-directory: PixelRunner_Desktop\s+run: npm run build:native/);
assert.match(workflow, /npm --prefix PixelRunner_Macos run build/);

console.log("Release naming, standard/Hybrid isolation, manifest/network permissions and release entry checks passed.");
