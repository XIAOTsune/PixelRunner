import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { readAppStyles } from "./styles.mjs";

const dir = new URL("../src/styles/", import.meta.url);
const files = (await readdir(dir)).filter(name => name.endsWith(".css") && name !== "index.css");
const index = await readFile(new URL("index.css", dir), "utf8");
const imports = Array.from(index.matchAll(/@import "\.\/([^"/]+\.css)";/g), match => match[1]);
assert.deepEqual([...imports].sort(), files.sort(), "Import every CSS module exactly once");
const css = await readAppStyles();
assert.doesNotMatch(css, /@import\s/);
let position = -1;
for (const name of imports) {
  const offset = css.indexOf(`/* src/styles/${name} */`);
  assert.ok(offset > position, `Expected ${name} in cascade order`);
  position = offset;
}
const page = await readFile(new URL("../app.html", import.meta.url), "utf8");
assert.match(page, /<link rel="stylesheet" href="dist\/app\.css" \/>/);
console.log(`Checked ${files.length} stylesheet modules and UXP entry.`);
