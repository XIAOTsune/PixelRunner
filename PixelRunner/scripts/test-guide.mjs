import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { guideLessons } from "../src/webview/guide-lessons.js";

const html = readFileSync("app.html", "utf8");
const main = html.slice(html.indexOf('<main id="appMain"'), html.indexOf("</main>"));
const zh = guideLessons(text => text);
const en = guideLessons((_, text) => text);
assert.equal(new Set(zh.map(item => item.id)).size, zh.length, "Progress IDs must be unique");
assert.equal(en.length, zh.length);
for (const [i, lesson] of zh.entries()) {
  assert.equal(lesson.id, en[i].id);
  assert.ok(lesson.steps.length);
  assert.ok(lesson.group && lesson.title && en[i].group && en[i].title, lesson.id);
  assert.deepEqual(lesson.steps.map(s => s.target), en[i].steps.map(s => s.target));
  for (const [j, step] of lesson.steps.entries()) {
    for (const field of ["text", "check", "help"]) {
      assert.ok(step[field] && en[i].steps[j][field], `Missing ${field}: ${lesson.id}/${j}`);
    }
    if (step.inside) assert.equal(html.split(`id="${step.inside}"`).length, 2, step.inside);
    if (step.target === null) continue;
    assert.equal(main.split(`id="${step.target}"`).length, 2, `Expected one panel target: ${step.target}`);
  }
}
// Key troubleshooting advice must be visible without opening the extra help panel.
for (const lessons of [zh, en]) {
  const steps = id => lessons.find(item => item.id === id).steps;
  const channel = steps("mj")[0].text;
  assert.match(channel, /已适配麦光|supported on Maiguang/);
  assert.match(channel, /和墨墨 Momo|and Momo/);
  assert.match(steps("mj")[2].check, /上传到墨墨图床|uploaded to Momo/);
  for (const id of ["capture", "generation-failed"]) {
    const resolution = steps(id).find(step => step.action === "toggle-capture-resolution");
    const visible = `${resolution.text} ${resolution.check}`;
    assert.match(visible, /Banana 3.*4K/);
    assert.match(visible, /重新捕获|capture or import .*again/i);
  }
  assert.match(steps("generation-failed").at(-1).text, /换一个|choose another/);
}
console.log(`Checked ${zh.length} guided topics in both languages.`);

// Run after npm run build with node scripts/test-guide.mjs --browser.
if (process.argv.includes("--browser")) {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, realpathSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { dirname, join } = await import("node:path");
  const { pathToFileURL } = await import("node:url");
  const chrome = process.env.CHROME_PATH || (process.platform === "win32"
    ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" : "google-chrome");
  const parent = realpathSync(tmpdir());
  const dir = mkdtempSync(join(parent, "pr-guide-"));
  try {
    const page = join(dir, "test.html");
    const url = pathToFileURL(realpathSync("app.html")).href;
    // Reuse only the isolated browser profile, not the previous page or JS heap.
    for (const check of [checkGuide, checkRestoredPreferences]) {
      writeFileSync(page, `<!doctype html><meta charset="utf-8">
        ${check === checkGuide ? '<script>localStorage.setItem("pixelrunner.guide.v1", JSON.stringify({split: 2}))</script>' : ""}
        <iframe width="320" height="560" src="${url}"></iframe>
        <script>window.onload = () => setTimeout(async () => {
          try { await (${check.toString()})(${JSON.stringify(zh.map(l => [l.id, l.steps.length]))});
            document.body.textContent = "guide passed"; }
          catch (e) { document.body.textContent = e.stack; }
        }, 500)</script>`);
      const output = execFileSync(chrome, ["--headless=new", "--no-first-run", "--disable-background-networking",
        "--allow-file-access-from-files", "--virtual-time-budget=2500", `--user-data-dir=${join(dir, "profile")}`,
        "--dump-dom", pathToFileURL(page).href], { encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "pipe"] });
      assert.ok(output.includes("<body>guide passed</body>"), output.slice(-1500));
    }
    console.log("Guide browser checks passed.");
  } finally {
    if (dirname(realpathSync(dir)) === parent) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function checkGuide(topics) {
  const win = document.querySelector("iframe").contentWindow;
  const doc = win.document;
  const get = id => doc.getElementById(id);
  const click = id => get(id).click();
  const select = id => doc.querySelector(`[data-lesson="${id}"]`).click();
  const check = (ok, label) => { if (!ok) throw new Error(label); };
  const search = value => {
    get("guideSearch").value = value;
    get("guideSearch").dispatchEvent(new win.Event("input"));
  };
  const catalog = get("guideCatalog");
  const dock = get("guideDock");
  click("tabTools");
  const toolSearch = value => {
    get("toolSearch").value = value;
    get("toolSearch").dispatchEvent(new win.Event("input"));
  };
  toolSearch("切图");
  check(get("btnOpenImageSplitter").offsetHeight && !get("btnOpenRelight").offsetHeight, "Filter standalone tools");
  get("btnOpenImageSplitter").closest("section").querySelector(".tool-star").click();
  toolSearch("");
  click("toolFavorites");
  check(get("btnOpenImageSplitter").offsetHeight && !get("btnObserver").offsetHeight, "Filter favorite tools");
  toolSearch("unmatched-query");
  check(!get("toolNoResults").hidden, "Empty tools");
  click("tabWorkspace");
  click("btnDonate");
  click("btnOpenGuide");
  click("guideClose");
  check(!catalog.open && get("donationModal").classList.contains("is-open"), "Close to support");
  click("btnOpenGuide");
  check(catalog.open && catalog.scrollWidth <= catalog.clientWidth, "Open narrow catalog");
  search("没回贴");
  check(doc.querySelector(".guide-topic").dataset.lesson === "missing-result", "Search");
  for (const term of ["Banana3 4K", "模型跑不出来", "切换模型"]) {
    search(term);
    check(doc.querySelector('[data-lesson="generation-failed"]'), `Find guidance for ${term}`);
  }
  search("Momo Midjourney");
  check(doc.querySelector('[data-lesson="mj"]'), "Find Midjourney channel advice");
  search("unmatched-query");
  doc.querySelector("#guideList button").click();
  get("guideGroup").selectedIndex = 1;
  get("guideGroup").dispatchEvent(new win.Event("change"));
  check(doc.querySelectorAll("#guideList h4").length === 1, "Filter by category");
  select("observe");
  click("guideNext");
  check(get("btnObserver").offsetHeight && !get("toolSearch").value, "Guide reveals filtered tools");
  click("guideExit");
  check(dock.hidden && !doc.querySelector(".guide-target"), "Exit");
  click("btnDonateTools");
  click("btnOpenGuide");
  select("observe");
  check(get("guidePosition").textContent === "2 / 3", "Resume");
  const checkpoint = get("guideCheck").textContent;
  click("guideHelp");
  check(get("guideCheck").textContent !== checkpoint, "Step-specific help");
  click("guideHelp");
  check(get("guideCheck").textContent === checkpoint, "Restore checkpoint");
  click("guideFold");
  check(get("guideBody").hidden && dock.offsetHeight < 60, "Compact header");
  click("guideFold");
  check(JSON.parse(win.localStorage.getItem("pixelrunner.guide.v2")).split === 5, "Preserve completed lessons from v1");
  click("tabSettings");
  click("guideLocate");
  check(get("btnObserver").offsetHeight, "Relocate");
  click("guidePrevious");
  win.PixelRunnerModules.i18n.applyLocale("en", { syncHost: false });
  check(get("guideNext").textContent === "Next", "Language change");
  click("guideIndex");
  const clicks = [];
  get("appMain").addEventListener("click", event => clicks.push(event.target.id));
  for (const [id, count] of topics) {
    select(id);
    for (let i = 0; i < count; i++) {
      const target = doc.querySelector(".guide-target");
      const panel = get("appMain").getBoundingClientRect();
      const rect = target?.getBoundingClientRect();
      check(!catalog.open && !dock.hidden && dock.scrollWidth <= dock.clientWidth, `Dock ${id}/${i}`);
      if ((id === "observe" && i === 0) || (id === "first-image" && i === 5)) {
        check(!target && get("guideLocate").hidden, "No misleading target for Photoshop steps");
      } else check(rect?.height && rect.top < panel.bottom && rect.bottom > panel.top, `Target ${id}/${i} ${target?.id} ${rect?.top} ${panel.top}`);
      if (id === "first-image" && i === 8) {
        check(target.dataset.action === "quick-toggle-auto-return", "Resolve dynamic button");
      }
      click("guideNext");
    }
    check(catalog.open && dock.hidden && !doc.querySelector(".guide-target"), `Finish ${id}`);
  }
  check(!clicks.length, "Guide must not click panel controls");
  check(get("guideSummary").textContent.includes(`${topics.length}/${topics.length}`), "All completed");

  const settle = () => new Promise(resolve => setTimeout(resolve, 100));
  select("split");
  click("btnOpenImageSplitter");
  await settle();
  const popup = get("imageSplitModal");
  check(popup.classList.contains("guide-window"), "Open splitter below guide");
  check(popup.getBoundingClientRect().top >= dock.getBoundingClientRect().bottom, "No overlap");
  check(get("btnImageSplitLoadSource").classList.contains("guide-target"), "Highlight source");
  click("guideNext");
  check(get("imageSplitPresetInput").classList.contains("guide-target"), "Highlight layout");
  click("guideFold");
  check(popup.getBoundingClientRect().top < dock.getBoundingClientRect().bottom + 8, "Fold expands popup space");
  click("imageSplitModalClose");
  await settle();
  check(!popup.classList.contains("guide-window") && !popup.style.getPropertyValue("--guide-top"), "Restore splitter");
  click("guideIndex");
  select("first-image");
  for (let i = 0; i < 4; i++) click("guideNext");
  click("btnOpenAppPicker");
  await settle();
  check(get("appPickerModeTabs").classList.contains("guide-target"), "Highlight picker tabs");
  click("guideExit");
  check(get("appPickerModal").classList.contains("is-open") && !doc.querySelector(".guide-window, .guide-target"), "Exit keeps picker open");
  click("appPickerModalClose");
  await settle();
  click("tabTools");
  click("toolRecent");
  check(get("btnOpenImageSplitter").offsetHeight && !get("btnObserver").offsetHeight, "Recent tools");
  click("tabWorkspace");
  win.PixelRunnerModules.apps.setCurrentThirdPartyApp();
  await settle();
  const reference = doc.querySelector(".optional-reference");
  check(reference && !reference.open, "Empty reference is collapsed");
  const run = get("btnRun").getBoundingClientRect();
  const panel = get("appMain").getBoundingClientRect();
  check(run.top > panel.top && run.bottom <= panel.bottom + 1, "Run visible in long forms");
  doc.querySelector('[data-action="quick-toggle-more"]').click();
  const quick = get("workspaceQuickMorePopover").getBoundingClientRect();
  check(quick.height && quick.top >= panel.top && quick.bottom <= panel.bottom, "Quick settings stay visible");
  doc.querySelector('[data-action="quick-toggle-more"]').click();
  click("btnRun");
  check(get("thirdPartySettingsDetails").open && get("viewSettings").offsetHeight, "Open provider settings");
  doc.querySelector('[data-jump="appearanceSettings"]').click();
  check(get("appearanceSettings").open, "Appearance shortcut");
  click("compactLayout");
  check(doc.body.classList.contains("compact-layout"), "Compact layout");
  click("tabWorkspace");
  const modules = win.PixelRunnerModules;
  modules.state.state.currentApp = { id: "test-missing", name: "test", inputs: [
    { key: "subject", label: "Subject", type: "text", required: true }
  ] };
  modules.state.state.formValues = {};
  modules.workspace.renderWorkspace();
  click("btnRun");
  await settle();
  check(doc.activeElement.dataset.formKey === "subject", "Focus missing field");
}

function checkRestoredPreferences(topics) {
  const check = (ok, label) => { if (!ok) throw new Error(label); };
  const reloaded = document.querySelector("iframe").contentDocument;
  const byId = id => reloaded.getElementById(id);
  check(byId("compactLayout").checked && reloaded.body.classList.contains("compact-layout"), "Restore compact layout");
  byId("tabTools").click();
  const splitter = byId("btnOpenImageSplitter");
  check(splitter.closest("section").querySelector(".tool-star").getAttribute("aria-pressed") === "true", "Restore favorite");
  byId("toolRecent").click();
  check(splitter.offsetHeight && !byId("btnObserver").offsetHeight, "Restore recent tools");
  byId("btnDonateTools").click();
  byId("btnOpenGuide").click();
  check(byId("guideSummary").textContent.includes(`${topics.length}/${topics.length}`), "Restore completed lessons");
}
