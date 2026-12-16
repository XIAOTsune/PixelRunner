import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";

// Keep the optional Chrome suite separate. Each Node suite needs its own globals.
const tests = readdirSync(import.meta.dirname)
  .filter(name => /^test-.*\.mjs$/.test(name) && name !== "test-gallery-browser.mjs")
  .sort();
if (!tests.length) throw new Error("No UXP test scripts found");

for (const name of tests) {
  console.log(`\n> ${name}`);
  const result = spawnSync(process.execPath, [path.join(import.meta.dirname, name)], {
    cwd: path.dirname(import.meta.dirname),
    stdio: "inherit"
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(`\nAll ${tests.length} UXP Node test scripts passed.`);
