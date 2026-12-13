import { t } from "../shared/i18n.js";

const LIMIT = 300;
const label = (key, params) => t("workspace.log." + key, params);
const isIssue = entry => entry.level === "error" || entry.level === "warn";
const STAGES = new Set(["prepare", "capture", "queue", "submit", "run", "tracking", "download", "place", "cancel", "details", "workflow", "optimize", "startup"]);
const HINTS = new Set(["tracking", "stopped", "target", "busy", "place", "download", "memory", "comfy", "network", "capture", "auth", "rate", "server", "submit", "run", "cancel"]);
const clock = entry => entry.time.toTimeString().slice(0, 8);
const stageName = entry => entry.stage ? label("stage." + entry.stage) : "";
const levelName = entry => label("level." + entry.level);
const join = parts => parts.filter(Boolean).join(" · ");

// Keep only displayable fields. Never store request bodies, response objects or image data.
export function cleanLogText(value, maxLength = 1200) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const text = String(value)
    .replace(/（云端返回：[\s\S]*$/, "")
    .replace(/\b(?:https?|wss?|file|blob):\/\/[^\s"'<>，。；）]+|data:[^,\s]*;base64,[a-z0-9+/=_-]+/gi, "[…]")
    .replace(/\b(?:Bearer|Basic)\s+[^\s"',，。;；}]+|\b(?:sk-[\w-]{8,}|AIza[\w-]{20,})/gi, "[…]")
    .replace(/((?:api[_ -]?key|authorization|access[_ -]?token|token|password|secret|signature|cookie|prompt|base64|密钥|提示词)["']?\s*[:=：]\s*)(?:"[^"]*"|'[^']*'|[^\r\n]+)/gi, "$1[…]")
    .replace(/(?:[a-z]:[\\/]|\\\\[^\\]+\\|\/(?:Users|home|private\/var|var\/folders)\/)[^\s"'<>，。；）]+/gi, "[…]")
    .replace(/\s+/g, " ").trim();
  return text.length > maxLength ? text.slice(0, maxLength) + "…" : text;
}

export function makeLogEntry(message, type, context = {}) {
  const level = String(type || "info").toLowerCase();
  const code = String(context.errorCode ?? "").trim();
  const httpStatus = Number(context.httpStatus);
  const time = new Date();
  const stamp = time.toISOString().slice(2, 19).replace(/[-:T]/g, "");
  const noTaskId = context.stage === "submit" && context.provider === "RunningHub" &&
    !context.taskId && String(message).startsWith(t("errors.runninghub.genericFailed"));
  return {
    time,
    level: ["error", "warn", "info", "success", "system"].includes(level) ? level : "info",
    message: noTaskId ? label("noTaskId") : cleanLogText(message),
    stage: STAGES.has(context.stage) ? context.stage : "",
    provider: cleanLogText(context.provider, 80),
    appName: cleanLogText(context.appName, 100),
    appId: cleanLogText(context.appId, 120),
    model: cleanLogText(context.model, 120),
    region: ["cn", "global"].includes(context.region) ? context.region : "",
    taskId: cleanLogText(context.taskId, 160),
    runId: cleanLogText(context.runId, 160),
    referenceId: `PR-${stamp}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    batch: cleanLogText(context.batch, 16),
    code: /^[\w.-]{1,64}$/.test(code) ? cleanLogText(code) : "",
    httpStatus: Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599 ? httpStatus : 0,
    hint: HINTS.has(context.hint) ? context.hint : ""
  };
}

function guidance(entry) {
  if (!isIssue(entry)) return "";
  if (entry.hint) return label("hint." + entry.hint);
  const { message, level, stage, httpStatus } = entry;
  if (stage === "capture") return label("hint.capture");
  if (level !== "error") return "";
  if (stage === "cancel") return label("hint.cancel");
  if (/out of memory|CUDA OOM|显存不足|显存溢出/i.test(message)) return label("hint.memory");
  if (/failed to fetch|network error|econnrefused|enotfound|网络连接失败|无法连接到/i.test(message)) return label("hint.network");
  if (stage === "workflow" || (entry.provider === "ComfyUI" && !entry.taskId)) return label("hint.workflow");
  if (entry.provider === "ComfyUI") return label("hint.comfy");
  if (httpStatus === 429) return label("hint.rate");
  if (httpStatus >= 500) return label("hint.server");
  // Provider diagnostics often already include the specific recovery instructions.
  if (/请|检查|重试|check |try again|verify |retry|before |adjust |inspect /i.test(message)) return "";
  if ([401, 403].includes(httpStatus) || /unauthorized|invalid api key|forbidden/i.test(message)) return label("hint.auth");
  return ["submit", "run"].includes(stage) ? label("hint." + stage) : "";
}

function source(entry) {
  const region = entry.region ? t("workspace.account." + entry.region + "Region") : "";
  const appName = entry.provider === "ComfyUI" ? entry.appName.replace(/^ComfyUI\s*·\s*/, "") : entry.appName;
  return join([entry.provider, region, appName, entry.batch && label("batch") + " " + entry.batch]);
}

function codes(entry) {
  return join([entry.code && label("code") + " " + entry.code, entry.httpStatus && "HTTP " + entry.httpStatus]);
}

function logMessage(entry) {
  if (entry.systemKey) return label(entry.systemKey, entry.params).replace(/^\[[^\]]+\]\s*/, "");
  if (entry.provider === "RunningHub" && entry.code) {
    return entry.message.replace(/\s*[（(](?:错误码|Code) ([\w.-]+)[）)]$/, (suffix, code) => code === entry.code ? "" : suffix);
  }
  return entry.message;
}

export function traceFields(entry, entries, version) {
  // Only include earlier events for this invocation, even when remote IDs are reused.
  const previous = entry.runId && isIssue(entry) ? entries.slice(entries.indexOf(entry) + 1)
    .filter(item => item.runId === entry.runId && item.stage).reverse() : [];
  return [
    ["source", source(entry)], ["appId", entry.appId], ["model", entry.model],
    ["taskId", entry.taskId], ["runId", entry.runId], ["reference", entry.referenceId],
    ["history", previous.map(item => join([clock(item), stageName(item), levelName(item)])).join("\n")],
    ["version", version]
  ].filter(([, value]) => value);
}

export function formatLogEntry(entry, entries, version) {
  const hint = guidance(entry);
  return [
    join([entry.time.toLocaleString(), levelName(entry), stageName(entry), codes(entry)]),
    logMessage(entry),
    hint && label("next") + "  " + hint,
    ...traceFields(entry, entries, version).map(([key, value]) => label(key) + "  " + value)
  ].filter(Boolean).join("\n");
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function createWorkspaceLog(modules, copyText) {
  const get = id => modules.runtime.getById(id);
  const entries = [];
  let issuesOnly = false;
  let feedbackTimer;
  let list;
  let version;

  function feedback(key) {
    clearTimeout(feedbackTimer);
    const status = get("logFeedback");
    status.textContent = key ? label(key) : "";
    if (key) feedbackTimer = setTimeout(() => { status.textContent = ""; }, 3000);
  }

  async function copy(text) {
    feedback(await copyText(text) ? "copied" : "copyFailed");
  }

  function locate(entry) {
    const task = modules.state.state.runningTasks.find(item =>
      entry.runId ? item.logContext?.runId === entry.runId : item.taskId === entry.taskId
    );
    const taskList = get("runningTaskList");
    const card = task && taskList && Array.from(taskList.children)
      .find(child => child.dataset.taskId === task.taskId);
    if (!card) return feedback("missing");
    card.tabIndex = -1;
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: "center" });
  }

  function row(entry) {
    const item = element("div", "log-entry");
    item.dataset.level = entry.level;
    const meta = element("div", "log-meta");
    const time = element("time", "log-time", clock(entry));
    time.dateTime = entry.time.toISOString();
    time.title = entry.time.toLocaleString();
    meta.append(time, element("span", "log-level", levelName(entry)));
    if (entry.stage) meta.append(element("span", "log-stage", stageName(entry)));
    if (codes(entry)) meta.append(element("span", "log-code", codes(entry)));
    item.append(meta, element("div", "log-message", logMessage(entry)));
    if (!isIssue(entry)) return item;

    if (source(entry)) item.append(element("div", "log-source", source(entry)));
    const hint = guidance(entry);
    if (hint) item.append(element("div", "log-hint", label("next") + "  " + hint));

    const actions = element("div", "log-actions");
    const details = element("details", "log-trace");
    details.append(element("summary", "log-action", label("trace")));
    for (const [key, value] of traceFields(entry, entries, version)) {
      if (key === "source") continue;
      const line = element("div", "log-field");
      line.append(element("span", "", label(key)), element("span", "", value));
      details.append(line);
    }
    const button = (key, action) => {
      const btn = element("button", "log-action", label(key));
      btn.type = "button";
      btn.addEventListener("click", action);
      actions.append(btn);
    };
    if (entry.runId || (entry.taskId && entry.stage !== "optimize")) button("locate", () => locate(entry));
    button("copy", () => copy(formatLogEntry(entry, entries, version)));
    item.append(actions, details);
    return item;
  }

  function updateHeader() {
    const latest = entries[0];
    const preview = get("logLatestPreview");
    preview.textContent = join([stageName(latest), logMessage(latest)]);
    preview.dataset.level = latest.level;
    preview.classList.remove("is-pulsing");
    void preview.offsetWidth;
    preview.classList.add("is-pulsing");

    const count = entries.filter(isIssue).length;
    const badge = get("logIssueBadge");
    badge.hidden = count === 0;
    badge.textContent = label("badge", { count });
    get("logAll").textContent = label("all", { count: entries.length });
    get("logIssues").textContent = label("issues", { count });
    get("logAll").setAttribute("aria-pressed", String(!issuesOnly));
    get("logIssues").setAttribute("aria-pressed", String(issuesOnly));
    get("logCopy").disabled = issuesOnly && !count;
    list.dataset.empty = label("empty");
  }

  function visible(entry) {
    return !issuesOnly || isIssue(entry);
  }

  function refresh() {
    if (!list) return;
    list.replaceChildren(...entries.filter(visible).map(row));
    updateHeader();
  }

  function filter(issues) {
    issuesOnly = issues;
    feedback("");
    refresh();
    list.scrollTop = 0;
  }

  function setExpanded(expanded) {
    get("logCard").classList.toggle("is-collapsed", !expanded);
    get("btnToggleLog").setAttribute("aria-expanded", String(expanded));
  }

  function bind() {
    list = get("logWindow");
    if (!list) return;
    version = modules.main.displayVersion;
    const flavor = typeof PIXELRUNNER_BUILD_FLAVOR === "string" ? PIXELRUNNER_BUILD_FLAVOR : "";
    const systemKey = flavor === "desktop-macos" ? "bootMacos" : flavor === "desktop-win" ? "bootDesktop" : "bootMessage";
    entries.push({ ...makeLogEntry("", "system"), systemKey, params: { version } });
    get("btnToggleLog").addEventListener("click", () => setExpanded(get("logCard").classList.contains("is-collapsed")));
    get("logIssueBadge").addEventListener("click", () => {
      setExpanded(true);
      filter(true);
      get("logIssues").focus();
    });
    get("logIssues").addEventListener("click", () => filter(true));
    get("logAll").addEventListener("click", () => filter(false));
    get("logCopy").addEventListener("click", () => copy(entries.filter(visible)
      .map(entry => formatLogEntry(entry, entries, version)).join("\n\n")));
    get("btnClearLog").addEventListener("click", () => {
      const count = modules.workspace?.clearCompletedRunningTasks?.() || 0;
      entries.length = 0;
      entries.push({ ...makeLogEntry("", "system"), systemKey: count ? "removed" : "cleared", params: { count } });
      filter(false);
    });
    refresh();
  }

  function logToWorkspace(message, type = "info", context) {
    if (!list) return;
    const entry = makeLogEntry(message, type, context);
    entries.unshift(entry);
    if (visible(entry)) list.prepend(row(entry));
    if (entries.length > LIMIT) {
      const oldest = entries.pop();
      if (visible(oldest)) list.lastElementChild?.remove();
    }
    updateHeader();
    modules.runtime.postHostMessage({
      type: "pixelrunner.webview.log", level: entry.level,
      message: join([entry.referenceId, stageName(entry), entry.runId, entry.taskId, codes(entry), logMessage(entry)])
    });
  }

  return { bind, refresh, logToWorkspace };
}
