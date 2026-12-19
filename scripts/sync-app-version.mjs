import fs from "node:fs";
import path from "node:path";

export function syncAppVersion(pluginDir, targetVersion) {
  const htmlFile = path.join(pluginDir, "app.html");
  const html = fs.readFileSync(htmlFile, "utf8");
  const synced = html.replace(/(<!--desktop:version-->|id="(?:logLatestPreview|updateCurrentVersionText|updateModalVersionRange)"[^>]*>)v\d+\.\d+\.\d+/g,
    (_, prefix) => `${prefix}v${targetVersion}`);
  if (synced !== html) fs.writeFileSync(htmlFile, synced);
}
