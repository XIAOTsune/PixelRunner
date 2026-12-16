import { mkdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repository = await realpath(fileURLToPath(new URL("../../", import.meta.url)));

function assertOutsideRepository(file) {
  const relative = path.relative(repository, file);
  if (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
    throw new Error("私钥及内嵌私钥的签名页必须保存在仓库外部。");
  }
}

export async function resolvePrivateKeyFile(file) {
  const requested = path.resolve(file);
  assertOutsideRepository(requested);
  const resolved = await realpath(requested);
  assertOutsideRepository(resolved);
  return resolved;
}

export async function writePrivateFile(file, contents) {
  const requested = path.resolve(file);
  assertOutsideRepository(requested);
  const directory = path.dirname(requested);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // Resolve parent junctions and symlinks. Exclusive creation also rejects a linked final file.
  const destination = path.join(await realpath(directory), path.basename(requested));
  assertOutsideRepository(destination);
  await writeFile(destination, contents, { encoding: "utf8", mode: 0o600, flag: "wx" });
}
