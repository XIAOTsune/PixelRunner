// Standard UXP always uses Photoshop networking, regardless of the build OS.
// Hybrid is an explicitly selected validation flavor with separate artifacts.
export function resolveReleaseFlavor(args = []) {
  const flavorIndex = args.indexOf("--flavor");
  const explicitFlavor = flavorIndex === -1 ? null : args[flavorIndex + 1];
  if (flavorIndex !== -1 && !["standard", "hybrid"].includes(explicitFlavor)) {
    throw new Error("--flavor 必须为 standard 或 hybrid。");
  }
  const legacyHybrid = args.includes("--network-panel");
  if (legacyHybrid && explicitFlavor === "standard") {
    throw new Error("--network-panel 不能与 --flavor standard 一起使用。");
  }
  const flavor = explicitFlavor || (legacyHybrid ? "hybrid" : "standard");
  const networkPanel = flavor === "hybrid";
  if (args.includes("--native-dir") && !networkPanel) {
    throw new Error("--native-dir 仅用于显式选择的 --flavor hybrid 验证包。");
  }
  if (networkPanel && (args.includes("--hardened") || args.includes("--no-hybrid-network"))) {
    throw new Error("Hybrid 验证包不能与 --hardened 或 --no-hybrid-network 一起使用。");
  }
  return {
    flavor,
    networkPanel,
    hostEntry: networkPanel ? "host-network-panel-entry.js" : "host-entry.js",
    manifestVersion: networkPanel ? 6 : 5
  };
}

export function createReleaseManifest(source, { networkPanel, manifestVersion } = resolveReleaseFlavor()) {
  if (source.manifestVersion !== 5 || source.requiredPermissions?.network?.domains !== "all" ||
      source.addon || source.requiredPermissions?.enableAddon !== undefined) {
    throw new Error("通用 UXP 源 manifest 必须为 Manifest 5，保留 network.domains: all，且不依赖 addon。");
  }
  const manifest = JSON.parse(JSON.stringify(source));
  if (networkPanel) {
    manifest.manifestVersion = manifestVersion;
    manifest.host.data = { apiVersion: 2, loadEvent: "startup" };
    manifest.requiredPermissions.enableAddon = true;
    manifest.addon = { name: "pixelrunner-network.uxpaddon" };
  }
  return manifest;
}
