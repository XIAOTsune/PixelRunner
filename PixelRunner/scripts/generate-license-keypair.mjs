import path from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { writePrivateFile } from "./private-license-paths.mjs";

function readArg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? String(process.argv[index + 1] || "").trim() : "";
}

async function main() {
  const requestedPath = readArg("--private-key-file");
  if (!requestedPath || !path.isAbsolute(requestedPath)) {
    throw new Error("必须提供仓库外的绝对路径：--private-key-file <absolute-path>");
  }
  const privateKeyPath = path.resolve(requestedPath);

  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  await writePrivateFile(privateKeyPath, privateKey.export({ format: "pem", type: "pkcs8" }));
  const publicJwk = publicKey.export({ format: "jwk" });

  // Deliberately print only public material. The private PEM is never logged.
  console.log(JSON.stringify({
    keyIdHint: "pr-YYYY-MM",
    publicKeyBase64Url: publicJwk.x,
    privateKeyFile: privateKeyPath
  }, null, 2));
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
