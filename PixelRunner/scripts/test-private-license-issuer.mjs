import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tempDir = await mkdtemp(path.join(os.tmpdir(), "pixelrunner-private-issuer-"));
const privateKeyFile = path.join(tempDir, "test-ed25519-private.pem");
const outputFile = path.join(tempDir, "issuer.html");

const repository = path.dirname(rootDir);
const run = (script, ...args) => execFileAsync(process.execPath, [path.join(rootDir, "scripts", script), ...args], { cwd: rootDir });
const generateKey = (file) => run("generate-license-keypair.mjs", "--private-key-file", file);
const buildIssuer = (key, ...options) => run("build-private-license-issuer.mjs", "--private-key-file", key, ...options);

try {
  const name = path.basename(tempDir);
  const link = path.join(tempDir, "workspace");
  await symlink(repository, link, process.platform === "win32" ? "junction" : "dir");
  await generateKey(privateKeyFile);
  await assert.rejects(buildIssuer(privateKeyFile), /缺少 --out/);
  await assert.rejects(buildIssuer(path.join(repository, "README.md"), "--out", outputFile), /仓库外部/);
  for (const directory of [repository, rootDir, link]) {
    await assert.rejects(generateKey(path.join(directory, `${name}.pem`)), /仓库外部/);
    await assert.rejects(buildIssuer(privateKeyFile, "--out", path.join(directory, `${name}.html`),
      "--allow-embedded-private-key"), /仓库外部/);
  }
  await buildIssuer(privateKeyFile, "--out", outputFile);
  await assert.rejects(buildIssuer(privateKeyFile, "--out", outputFile), /EEXIST/);

  const html = await readFile(outputFile, "utf8");
  assert.match(html, /id="issuerDeviceCode"/, "personal issuer keeps only the device-code input");
  assert.match(html, /id="btnGenerateActivationCode"/, "personal issuer includes generation control");
  assert.match(html, /id="btnCopyActivationCode"/, "personal issuer includes copy control");
  assert.doesNotMatch(html, /issuerPrivateKey|issuerLicenseId|issuerIssuedAt|issuerKeyId/, "personal issuer has no key or license metadata inputs");
  assert.doesNotMatch(html, /src="license-issuer\.bundle\.js"/, "personal issuer is self-contained");
  assert.doesNotMatch(html, /__PIXELRUNNER_ISSUER_(?:BUNDLE|PRIVATE_PEM_BASE64)__/, "all build placeholders are replaced");
} finally {
  await rm(tempDir, { force: true, recursive: true });
}

console.log("Personal offline license issuer build tests passed.");
