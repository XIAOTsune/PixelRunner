import { styleOptions } from "./styles.mjs";
// Optional DOM regression test. Run from the plugin root with CHROME_PATH set if needed.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

function checkGallery() {
  const errors = [];
  window.addEventListener("error", event => errors.push(event.message));
  const check = (value, label) => {
    if (!value || errors.length) throw new Error(errors[0] || label);
  };
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 8;
  const ctx = canvas.getContext("2d");
  function preview(i) {
    ctx.fillStyle = `rgb(${i}, 50, 120)`;
    ctx.fillRect(0, 0, 8, 8);
    return canvas.toDataURL();
  }
  const gallery = window.PixelRunnerModules.resultGallery;
  gallery.bindActions();
  const entries = Array.from({ length: 30 }, (_, i) => ({
    id: `a${i}`, taskId: `t${i}`, src: preview(i), originalPreviewSrc: preview(100 + i)
  }));
  gallery.addTaskResults(entries);
  gallery.openModal("a0");
  const thumbs = document.getElementById("resultGalleryModalThumbs");
  const stage = document.getElementById("resultGalleryModalStage");
  const buttons = [...thumbs.children];
  const after = stage.querySelector(".result-gallery-img-after");
  const before = stage.querySelector(".result-gallery-img-before");
  check(buttons.length === 30 && after.src === entries[0].src, "initial render");
  buttons[1].focus();
  buttons[1].click();
  check(buttons[1].classList.contains("is-selected") && after.src === entries[1].src, "select thumbnail");
  after.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -1 }));
  const viewport = stage.firstElementChild;
  const rect = viewport.getBoundingClientRect();
  const handle = stage.querySelector("[data-gallery-split-handle]");
  handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  document.dispatchEvent(new PointerEvent("pointermove", { clientX: rect.left + rect.width / 4 }));
  document.dispatchEvent(new PointerEvent("pointerup"));
  const observer = new MutationObserver(() => {});
  observer.observe(document.body, { subtree: true, attributeFilter: ["src"] });
  gallery.markItemReturned("a1", true);
  check(!observer.takeRecords().length && after.isConnected, "status must not reload images");
  observer.disconnect();
  check(buttons[1].querySelector(".result-gallery-thumb-placed"), "placed marker");
  check(after.parentElement.style.transform.includes("scale(1.15)"), "zoom retained");
  check(Math.abs(parseFloat(viewport.style.getPropertyValue("--gallery-split")) - 25) < 1, "split retained");
  document.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }));
  check(viewport.classList.contains("is-hold-original"), "hold original");
  document.dispatchEvent(new KeyboardEvent("keyup", { code: "Space" }));
  check(!viewport.classList.contains("is-hold-original"), "release original");
  for (let i = 0; i < 60; i++) {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    const entry = entries[(i + 2) % 30];
    check(after.src === entry.src && before.src === entry.originalPreviewSrc, "keyboard navigation");
  }
  check(buttons.every((button, i) => button === thumbs.children[i]), "reuse all 30 buttons");
  const updated = preview(240);
  gallery.updateItemPreview("t1", 0, updated);
  check(after.src === updated && buttons[1].firstElementChild.src === updated, "preview replacement");
  check(document.activeElement === buttons[1], "preserve focus");
  const toggle = document.querySelector('[data-action="gallery-toggle-split"]');
  toggle.focus();
  toggle.click();
  const label = stage.querySelector("[data-gallery-original-label]");
  check(label.hidden && !toggle.classList.contains("is-active"), "disable split");
  document.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
  check(!label.hidden && label.isConnected && document.activeElement === toggle, "hold while switching");
  document.dispatchEvent(new KeyboardEvent("keyup", { code: "Space" }));
  check(label.hidden && !stage.firstElementChild.classList.contains("is-hold-original"), "release after switching");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
  toggle.click();
  check(toggle.classList.contains("is-active") && stage.querySelector("[data-gallery-split-handle]"), "restore split");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  gallery.renderModal();
  check(!stage.childElementCount && !thumbs.childElementCount && gallery.getItems().length === 30, "close");
  gallery.openModal();
  check(stage.querySelector(".result-gallery-img-after").src === updated, "restore selection");
  const focused = thumbs.children[1];
  focused.focus();
  gallery.removeItem("a0");
  check(thumbs.children[0] === focused && focused === document.activeElement, "delete preceding item");
  const clear = document.createElement("button");
  clear.dataset.action = "gallery-clear-all";
  document.body.appendChild(clear);
  clear.click();
  check(gallery.getItems().length === 29, "confirm unplaced results");
  clear.click();
  check(!gallery.getItems().length && !stage.childElementCount && !thumbs.childElementCount, "clear");
}

const chrome = process.env.CHROME_PATH || (process.platform === "win32"
  ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" : "google-chrome");
const html = readFileSync("app.html", "utf8");
const modal = html.slice(html.indexOf('<div id="resultGalleryModal"'), html.indexOf('<div id="templateFormModal"'));
const parent = realpathSync(tmpdir());
const dir = mkdtempSync(join(parent, "pr-gallery-"));
try {
  buildSync({
    stdin: { contents: 'import "./src/webview/runtime.js"; import "./src/webview/result-gallery.js";', resolveDir: process.cwd() },
    bundle: true, platform: "browser", outfile: join(dir, "app.js")
  });
  buildSync({ ...styleOptions, outfile: join(dir, "app.css") });
  const page = join(dir, "test.html");
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="app.css">
    <body>${modal}<script src="app.js"></script><script>
    try { (${checkGallery.toString()})(); document.body.textContent = 'gallery passed'; }
    catch (error) { document.body.textContent = error.stack; }</script>`);
  const output = execFileSync(chrome, ["--headless=new", "--no-first-run", "--disable-background-networking",
    `--user-data-dir=${join(dir, "profile")}`, "--dump-dom", pathToFileURL(page).href],
  { encoding: "utf8", timeout: 25000, stdio: ["ignore", "pipe", "pipe"] });
  if (!output.includes("<body>gallery passed</body>")) throw new Error(output.slice(-1200));
  console.log("Gallery DOM passed: 30 thumbnails, 60 switches, preview, focus, zoom, split, close, restore, clear");
} finally {
  if (dirname(realpathSync(dir)) === parent) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
