import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { displayVersion, syncVersionMetadata } from "./version.mjs";
import { buildDesktop } from "../../PixelRunner/scripts/build-desktop.mjs";

await syncVersionMetadata();
await buildDesktop({
  build, root: fileURLToPath(new URL("../", import.meta.url)), displayVersion,
  target: "safari15", flavor: "desktop-macos"
});
