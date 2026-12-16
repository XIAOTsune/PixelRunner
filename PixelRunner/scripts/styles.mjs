import { build } from "esbuild";
import path from "node:path";

export const styleOptions = {
  absWorkingDir: path.resolve(import.meta.dirname, ".."),
  entryPoints: ["src/styles/index.css"],
  bundle: true,
  charset: "utf8"
};

export async function readAppStyles() {
  const result = await build({ ...styleOptions, write: false });
  return result.outputFiles[0].text;
}
