import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const original = fileURLToPath(new URL("../", import.meta.url));
const workspace = path.dirname(path.resolve(original));
const entry = path.join(original, "native/network-addon.cpp");
export const addonName = "pixelrunner-network.uxpaddon";

export async function buildPanelNative(packageDir) {
  const notices = path.join(packageDir, "third-party");
  await fs.mkdir(notices, { recursive: true });
  if (process.platform === "win32") {
    const project = path.join(workspace, "PixelRunner_Desktop");
    const { compile } = await import("../../PixelRunner_Desktop/scripts/build-native.mjs");
    const platformDir = path.join(packageDir, "win/x64");
    await fs.mkdir(platformDir, { recursive: true });
    const sources = ["native/network.cpp", "native/network-http.cpp"];
    await compile([entry, "-I", path.join(project, "native"), ...sources, "-shared", "-O2", "-o", path.join(platformDir, addonName)]);
    await compile(["native/network-helper.cpp", "native/network-http.cpp", "native/websocket-core.cpp", "-O2", "-o", path.join(platformDir, "PixelRunnerNetworkHelper.exe")]);
    await fs.copyFile(path.join(project, ".tools/json/LICENSE.MIT"), path.join(notices, "nlohmann-json-LICENSE.txt"));
  } else if (process.platform === "darwin") {
    const project = path.join(workspace, "PixelRunner_Macos");
    const { architectures, compile, compileNetworkHelper, networkHelperName, networkSources, signNative } =
      await import("../../PixelRunner_Macos/scripts/build-native.mjs");
    for (const [directory, arch] of architectures) {
      const platformDir = path.join(packageDir, "mac", directory);
      const addon = path.join(platformDir, addonName);
      const helper = path.join(platformDir, networkHelperName);
      await compile([entry, ...networkSources], addon, { arch, dynamic: true, installName: addonName });
      await compileNetworkHelper(helper, arch);
      await signNative(addon, arch);
      await signNative(helper, arch);
    }
    await fs.copyFile(path.join(project, ".tools/json/LICENSE.MIT"), path.join(notices, "nlohmann-json-LICENSE.txt"));
  } else {
    throw new Error("Hybrid 验证包需要 Windows x64 或 macOS 构建环境。");
  }
}
