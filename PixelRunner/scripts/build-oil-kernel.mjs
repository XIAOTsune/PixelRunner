// Regenerate only when the kernel changes. No compiler required to build/install the app.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const temp = mkdtempSync(join(tmpdir(), "pixelrunner-oil-"));
const file = join(temp, "oil.wasm");
try {
  execFileSync(process.env.ZIG || "zig", ["cc", "-target", "wasm32-freestanding", "-O3", "-msimd128",
    "-ffp-contract=off", "-nostdlib", "-Wl,--no-entry", "-Wl,--export=paint", "-Wl,--export=sweep",
    "-Wl,--export=__heap_base", "-Wl,--strip-all", fileURLToPath(new URL("oil-kernel.c", import.meta.url)), "-o", file]);
  const code = readFileSync(file);
  if (!WebAssembly.validate(code)) throw Error("Invalid oil kernel");
  writeFileSync(new URL("../src/webview/oil-kernel.generated.js", import.meta.url),
    `// Generated from scripts/oil-kernel.c by scripts/build-oil-kernel.mjs (Zig 0.14.1)\nexport default "${code.toString("base64")}";\n`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
