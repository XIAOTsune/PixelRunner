import { build } from "esbuild";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { resolvePrivateKeyFile, writePrivateFile } from "./private-license-paths.mjs";

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), "..");

function readOption(name) {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : null;
  return value?.startsWith("--") ? null : value;
}

const privateKeyFile = readOption("--private-key-file");
const outputFile = readOption("--out");

if (!privateKeyFile) {
  throw new Error("缺少 --private-key-file <仓库外的 Ed25519 PKCS#8 PEM 路径>");
}
if (!outputFile) {
  throw new Error("缺少 --out <仓库外的签名页路径>");
}

const resolvedPrivateKeyFile = await resolvePrivateKeyFile(privateKeyFile);
const resolvedOutputFile = path.resolve(outputFile);
const pem = await fs.readFile(resolvedPrivateKeyFile, "utf8");
const bundle = await build({
  bundle: true,
  charset: "utf8",
  define: {
    __PIXELRUNNER_ISSUER_PRIVATE_PEM_BASE64__: JSON.stringify(Buffer.from(pem, "utf8").toString("base64"))
  },
  entryPoints: [path.join(rootDir, "src", "license-issuer-private-entry.js")],
  format: "iife",
  legalComments: "none",
  minify: true,
  sourcemap: false,
  target: ["es2020"],
  write: false
});
const template = await fs.readFile(path.join(rootDir, "src", "license-issuer-private-template.html"), "utf8");
const script = bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const html = template.replace("__PIXELRUNNER_ISSUER_BUNDLE__", () => script);

await writePrivateFile(resolvedOutputFile, html);
console.log(`Personal offline license issuer built: ${resolvedOutputFile}`);
