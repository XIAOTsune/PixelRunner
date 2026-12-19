import { styleOptions } from "./styles.mjs";
import { renderWorkers } from "./render-workers.mjs";
import { build, context } from "esbuild";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveReleaseFlavor } from "./release-flavor.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const watchMode = process.argv.includes("--watch");
const releaseMode = process.argv.includes("--release");
const obfuscateRelease = process.argv.includes("--obfuscate");
const { networkPanel, hostEntry } = resolveReleaseFlavor(process.argv.slice(2));

function readArgValue(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  return process.argv[index + 1] || null;
}

const distDir = path.resolve(rootDir, readArgValue("--outdir") || "dist");

const sharedOptions = {
  bundle: true,
  sourcemap: !releaseMode,
  minify: releaseMode,
  charset: "utf8",
  target: ["chrome114"],
  logLevel: "info",
  legalComments: releaseMode ? "none" : "eof"
};

const stylesConfig = { ...styleOptions, outfile: path.join(distDir, "app.css") };

const catalogConfigs = ["relight-meshes", "effect-catalog"].map(name => ({
  ...sharedOptions,
  entryPoints: [path.join(rootDir, `src/webview/${name}-entry.js`)],
  outfile: path.join(distDir, `${name}.js`),
  format: "iife"
}));

const coreConfigs = [
  ["webview-core-entry.js", "core.bundle.js", "PixelRunnerCoreBundle"],
  ["webview-tools-entry.js", "tools.core.js", "PixelRunnerToolsBundle"]
].map(([entry, name, globalName]) => ({
  ...sharedOptions,
  entryPoints: [path.join(rootDir, "src", entry)],
  outfile: path.join(distDir, name),
  format: "iife",
  plugins: [renderWorkers(releaseMode && obfuscateRelease)],
  globalName
}));

const webviewConfig = {
  ...sharedOptions,
  entryPoints: [path.join(rootDir, "src", "webview-entry.js")],
  outfile: path.join(distDir, "app.bundle.js"),
  format: "iife",
  plugins: [renderWorkers()],
  globalName: "PixelRunnerWebviewBundle"
};

const hostConfig = {
  ...sharedOptions,
  entryPoints: [path.join(rootDir, "src", hostEntry)],
  outfile: path.join(distDir, "host.bundle.js"),
  format: "iife",
  globalName: "PixelRunnerHostBundle",
  platform: "browser",
  external: networkPanel ? ["photoshop", "uxp", "pixelrunner-network.uxpaddon"] : ["photoshop", "uxp"]
};

async function cleanBundleArtifacts() {
  await Promise.all([
    ...[...catalogConfigs, ...coreConfigs].flatMap(({ outfile }) => [rm(outfile, { force: true }), rm(`${outfile}.map`, { force: true })]),
    rm(path.join(distDir, "app.bundle.js"), { force: true }),
    rm(path.join(distDir, "app.bundle.js.map"), { force: true }),
    rm(path.join(distDir, "skin-retouch.worker.js"), { force: true }),
    rm(path.join(distDir, "skin-retouch.worker.js.map"), { force: true }),
    rm(path.join(distDir, "host.bundle.js"), { force: true }),
    rm(path.join(distDir, "host.bundle.js.map"), { force: true })
  ]);
}

async function runBuild() {
  await mkdir(distDir, { recursive: true });

  if (watchMode) {
    const stylesContext = await context(stylesConfig);
    await stylesContext.watch();
    for (const config of catalogConfigs) await (await context(config)).watch();
    for (const config of coreConfigs) await (await context(config)).watch();
    const webviewContext = await context(webviewConfig);
    const hostContext = await context(hostConfig);
    await webviewContext.watch();
    await hostContext.watch();
    console.log("Watching PixelRunner bundles...");
    return;
  }

  await cleanBundleArtifacts();
  await build(stylesConfig);
  for (const config of catalogConfigs) await build(config);
  for (const config of coreConfigs) await build(config);
  await build(webviewConfig);
  await build(hostConfig);
  if (releaseMode && obfuscateRelease) {
    // Only the isolated product core is transformed. Host glue, manifest-facing
    // code, and runtime protocols remain conventional UXP-compatible bundles.
    const { obfuscateReleaseBundle } = await import("./release-obfuscation.mjs");
    for (const config of coreConfigs) await obfuscateReleaseBundle(config.outfile, "webview-core");
  }
  console.log(`PixelRunner ${releaseMode ? "release" : "development"} bundles built successfully.`);
}

runBuild().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
