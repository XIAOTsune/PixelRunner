// Compare only Blob staging and a local JSON loopback, not Photoshop placement.
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { baseline } from "./bench-full-render.mjs";
import { stageBlobForPlacement } from "../src/webview/placement-transfer.js";

const base = process.argv[2] === "base";
const stage = base ? (await baseline("webview/placement-transfer")).stageBlobForPlacement : stageBlobForPlacement;
const bytes = Buffer.alloc(24 * 1024 * 1024);
for (let i = 0; i < bytes.length; i++) bytes[i] = i & 255;
const blob = new Blob([bytes], { type: "image/png" });
const expected = createHash("sha256").update(bytes).digest("hex");
const samples = [];
for (let i = 0; i < 4; i++) {
  const hash = createHash("sha256");
  const start = performance.now();
  let chunks = 0;
  await stage(async (method, args) => {
    const [payload] = JSON.parse(JSON.stringify(args));
    if (method === "bridge.createUploadTransfer") return { transferId: "loopback" };
    assert.equal(payload.index, chunks++);
    hash.update(Buffer.from(payload.chunk, "base64"));
  }, blob);
  const ms = Math.round(performance.now() - start);
  assert.equal(hash.digest("hex"), expected);
  assert.equal(chunks, 16);
  if (i) samples.push(ms);
}
console.log(base ? "base" : "current", expected, samples, "peakMiB", Math.round(process.resourceUsage().maxRSS / 1024));
