import { listProjects, getProject, saveProject, deleteProject, newProject, newId } from "./store.js";
import { exportSvg, exportPng, exportPdf, exportHtml } from "./exporters.js";

const $ = (id) => document.getElementById(id);
const els = {
  projectList: $("project-list"), newProject: $("new-project"), title: $("project-title"),
  messages: $("messages"), welcome: $("welcome"), presets: $("presets"),
  composer: $("composer"), prompt: $("prompt"), research: $("research"), send: $("send"), stop: $("stop"),
  versions: $("versions"), status: $("status"), preview: $("preview"), empty: $("empty"),
  viewCode: $("view-code"), openTab: $("open-tab"),
  settings: $("settings"), openSettings: $("open-settings"), apiKey: $("api-key"), model: $("model"), effort: $("effort"),
  codeDialog: $("code-dialog"), code: $("code"), copyCode: $("copy-code"),
};

const PRESETS = [
  { name: "UML class diagram", tag: "UML · CLASS",
    text: "UML class diagram for [a library management system]. Classes: [Book, Member, Loan, Librarian]. Show key attributes and methods, inheritance, and composition/aggregation with multiplicities." },
  { name: "Sequence diagram", tag: "UML · SEQUENCE",
    text: "Sequence diagram: [Client] → [API Gateway] → [Auth Service] → [Database]. Show the [login request] happy path and an alt fragment for [invalid credentials]." },
  { name: "System architecture", tag: "ARCHITECTURE",
    text: "System architecture of [our proposed system]: [web client, API server, message queue, worker pool, PostgreSQL, object storage]. Highlight [the worker pool] as our contribution." },
  { name: "Model / method pipeline", tag: "ML · PIPELINE",
    text: "Method overview figure: [input images] → [patch embedding] → [transformer encoder ×12] → [our adapter module] → [classification head]. Highlight [the adapter module]." },
  { name: "State machine", tag: "STATE",
    text: "State machine for [a TCP connection]: states [CLOSED, LISTEN, SYN_RCVD, ESTABLISHED, FIN_WAIT, CLOSED], with transitions labelled by event/guard." },
  { name: "ER / data model", tag: "ER · SCHEMA",
    text: "ER diagram for [a university]: entities [Student, Course, Enrollment, Instructor] with primary keys, foreign keys and crow's-foot cardinalities." },
  { name: "Algorithm flowchart", tag: "FLOWCHART",
    text: "Flowchart of [our training algorithm]: [initialize model], [sample batch], [compute loss], decision [converged?] looping back, then [evaluate on test set]." },
  { name: "Project timeline", tag: "GANTT",
    text: "Gantt chart of the research plan over [12 months]: [literature review M1–2, data collection M2–5, model development M4–8, experiments M7–10, writing M10–12]. Mark [submission deadline] as a milestone." },
];

const state = { project: null, selected: null, busy: false, controller: null };

// ---------- Settings ----------
function loadSettings() {
  try {
    els.apiKey.value = localStorage.getItem("ds.apiKey") || "";
    els.model.value = localStorage.getItem("ds.model") || "claude-opus-5-5";
    els.effort.value = localStorage.getItem("ds.effort") || "medium";
    const r = localStorage.getItem("ds.research");
    if (r !== null) els.research.checked = r === "1";
  } catch { /* storage unavailable: defaults are fine */ }
}
function saveSettings() {
  try {
    localStorage.setItem("ds.apiKey", els.apiKey.value.trim());
    localStorage.setItem("ds.model", els.model.value);
    localStorage.setItem("ds.effort", els.effort.value);
    localStorage.setItem("ds.research", els.research.checked ? "1" : "0");
  } catch { /* ignore */ }
}

// ---------- Projects ----------
async function renderProjects() {
  const projects = await listProjects();
  els.projectList.replaceChildren(
    ...projects.map((p) => {
      const li = document.createElement("li");
      li.className = p.id === state.project?.id ? "active" : "";
      const name = Object.assign(document.createElement("span"), { className: "name", textContent: p.title });
      const del = Object.assign(document.createElement("button"), { className: "del", textContent: "×", title: "Delete" });
      del.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!confirm(`Delete “${p.title}”? This can't be undone.`)) return;
        await deleteProject(p.id);
        if (p.id === state.project?.id) await openProject(null);
        else renderProjects();
      });
      li.append(name, del);
      li.addEventListener("click", () => openProject(p.id));
      return li;
    }),
  );
}

async function openProject(id) {
  if (state.busy) return;
  state.project = (id && (await getProject(id))) || newProject();
  try { localStorage.setItem("ds.lastProject", state.project.id); } catch { /* ignore */ }
  els.title.value = state.project.title;
  const versions = versionsOf(state.project);
  state.selected = versions.at(-1)?.id ?? null;
  renderMessages();
  renderVersions();
  showVersion(state.selected);
  renderProjects();
}

const versionsOf = (p) => p.messages.filter((m) => m.role === "assistant" && m.html);

// ---------- Messages ----------
function renderMessages() {
  const nodes = state.project.messages.map(renderMessage);
  els.welcome.hidden = nodes.length > 0;
  els.messages.replaceChildren(els.welcome, ...nodes);
  els.messages.scrollTop = els.messages.scrollHeight;
}

function renderMessage(m) {
  const div = document.createElement("div");
  div.className = `msg ${m.role}`;
  if (m.role === "user") {
    div.textContent = m.text;
    return div;
  }
  if (m.id === state.selected) div.classList.add("current");
  if (m.error) {
    div.append(Object.assign(document.createElement("div"), { className: "error", textContent: m.error }));
    return div;
  }
  div.append(Object.assign(document.createElement("div"), { className: "plan", textContent: m.plan || "Diagram ready." }));
  const meta = Object.assign(document.createElement("div"), { className: "meta" });
  const n = versionsOf(state.project).findIndex((v) => v.id === m.id) + 1;
  const ver = Object.assign(document.createElement("button"), { className: "chip", textContent: `Version ${n}`, title: "Show this version" });
  ver.addEventListener("click", () => selectVersion(m.id));
  meta.append(ver);
  meta.append(
    m.findings?.length
      ? Object.assign(document.createElement("span"), { className: "chip warn", textContent: `${m.findings.length} check finding(s)` })
      : Object.assign(document.createElement("span"), { className: "chip ok", textContent: "Checks passed" }),
  );
  if (m.repaired) meta.append(Object.assign(document.createElement("span"), { className: "chip", textContent: "Auto-fixed" }));
  div.append(meta);
  if (m.findings?.length) {
    const d = document.createElement("details");
    d.append(Object.assign(document.createElement("summary"), { textContent: "Validator output" }));
    d.append(Object.assign(document.createElement("pre"), { textContent: m.findings.join("\n\n") }));
    div.append(d);
  }
  return div;
}

// ---------- Canvas ----------
function renderVersions() {
  const versions = versionsOf(state.project);
  els.versions.disabled = versions.length === 0;
  els.versions.replaceChildren(
    ...(versions.length
      ? versions.map((v, i) =>
          Object.assign(document.createElement("option"), { value: v.id, textContent: `Version ${i + 1}`, selected: v.id === state.selected }))
      : [Object.assign(document.createElement("option"), { textContent: "No versions yet" })]),
  );
}

function selectVersion(id) {
  if (state.busy) return;
  state.selected = id;
  renderVersions();
  renderMessages();
  showVersion(id);
}

function currentHtml() {
  return state.project.messages.find((m) => m.id === state.selected)?.html ?? "";
}

function showVersion(id) {
  const html = state.project.messages.find((m) => m.id === id)?.html;
  setCanvasEnabled(Boolean(html));
  els.preview.hidden = !html;
  els.empty.hidden = Boolean(html);
  if (html) els.preview.srcdoc = html;
}

function setCanvasEnabled(on) {
  document.querySelectorAll("[data-export]").forEach((b) => (b.disabled = !on));
  els.viewCode.disabled = !on;
  els.openTab.disabled = !on;
}

// Streams partial HTML into the iframe without reloading it, so the drawing builds up live.
let livePending = null;
let liveTimer = null;
function livePreview(partial) {
  livePending = partial;
  if (liveTimer) return;
  liveTimer = setTimeout(() => {
    liveTimer = null;
    const doc = els.preview.contentDocument;
    if (!doc?.documentElement || livePending == null) return;
    const inner = livePending.replace(/^[\s\S]*?<html[^>]*>/i, "").replace(/<\/html>\s*$/i, "");
    doc.documentElement.innerHTML = inner;
  }, 300);
}

function setStatus(text, busy = false) {
  els.status.textContent = text;
  els.status.classList.toggle("busy", busy);
}

// ---------- Generation ----------
async function submit() {
  const prompt = els.prompt.value.trim();
  if (!prompt || state.busy) return;
  saveSettings();

  const p = state.project;
  const priorPrompts = p.messages.filter((m) => m.role === "user").map((m) => m.text);
  const baseHtml = currentHtml();
  if (p.messages.length === 0) {
    p.title = prompt.replace(/\s+/g, " ").slice(0, 48) + (prompt.length > 48 ? "…" : "");
    els.title.value = p.title;
  }
  p.messages.push({ id: newId(), role: "user", text: prompt, ts: Date.now() });
  await saveProject(p);
  renderProjects();
  els.prompt.value = "";
  renderMessages();

  // Live assistant bubble
  const live = Object.assign(document.createElement("div"), { className: "msg assistant current" });
  const liveLine = Object.assign(document.createElement("div"), { className: "live", textContent: "Thinking…" });
  const thinking = document.createElement("details");
  thinking.append(Object.assign(document.createElement("summary"), { textContent: "Reasoning" }));
  const thinkingPre = document.createElement("pre");
  thinking.append(thinkingPre);
  thinking.hidden = true;
  live.append(liveLine, thinking);
  els.messages.append(live);
  els.messages.scrollTop = els.messages.scrollHeight;

  // Prepare a blank canvas document to stream into
  els.empty.hidden = true;
  els.preview.hidden = false;
  els.preview.srcdoc = "<!doctype html><html><head></head><body></body></html>";
  setCanvasEnabled(false);

  state.busy = true;
  state.controller = new AbortController();
  els.send.disabled = true;
  els.stop.hidden = false;
  setStatus("Thinking…", true);

  let text = "";
  let repaired = false;
  let result = null;
  let validation = null;
  let error = null;

  const headers = { "Content-Type": "application/json" };
  if (els.apiKey.value.trim()) headers["x-api-key"] = els.apiKey.value.trim();

  try {
    const res = await fetch("/api/generate", {
      method: "POST",
      headers,
      signal: state.controller.signal,
      body: JSON.stringify({
        prompt, priorPrompts, currentHtml: baseHtml,
        research: els.research.checked, model: els.model.value, effort: els.effort.value,
      }),
    });
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || `Server error ${res.status}`);

    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let idx;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        const raw = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const event = raw.match(/^event: (.+)$/m)?.[1];
        const data = JSON.parse(raw.match(/^data: (.+)$/m)?.[1] ?? "{}");
        switch (event) {
          case "status":
            setStatus(data.message, true);
            liveLine.textContent = data.message;
            break;
          case "thinking":
            thinking.hidden = false;
            thinkingPre.textContent += data.delta;
            break;
          case "text": {
            text += data.delta;
            const start = text.lastIndexOf("```html");
            if (start !== -1) {
              const partial = text.slice(start + 7);
              const kb = (partial.length / 1024).toFixed(1);
              liveLine.textContent = `Drawing… ${kb} KB`;
              setStatus("Drawing…", true);
              livePreview(partial.replace(/```\s*$/, ""));
            } else {
              const plan = text.match(/Plan:\s*(.+)/)?.[1];
              if (plan) liveLine.textContent = `Plan: ${plan}`;
            }
            break;
          }
          case "reset":
            text = "";
            break;
          case "validation":
            if (data.repairing) repaired = true;
            else validation = data;
            break;
          case "done":
            result = data;
            break;
          case "error":
            error = data.message;
            break;
        }
      }
    }
  } catch (e) {
    error = e.name === "AbortError" ? "Stopped." : e.message;
  }

  clearTimeout(liveTimer);
  liveTimer = null;
  state.busy = false;
  state.controller = null;
  els.send.disabled = false;
  els.stop.hidden = true;

  if (result) {
    const msg = {
      id: newId(), role: "assistant", ts: Date.now(), html: result.html, plan: result.plan,
      model: result.model, usage: result.usage, repaired,
      findings: validation?.findings ?? [],
    };
    p.messages.push(msg);
    state.selected = msg.id;
    setStatus(`Done · ${formatUsage(result.usage)}`);
  } else {
    p.messages.push({ id: newId(), role: "assistant", ts: Date.now(), error: error || "No diagram returned." });
    setStatus(error || "Failed");
  }
  await saveProject(p);
  renderMessages();
  renderVersions();
  showVersion(state.selected);
  renderProjects();
}

function formatUsage(u) {
  if (!u) return "";
  const k = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  return `${k(u.input_tokens + (u.cache_read_input_tokens || 0))} in / ${k(u.output_tokens)} out tokens`;
}

// ---------- Wire up ----------
function renderPresets() {
  els.presets.replaceChildren(
    ...PRESETS.map((p) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "preset";
      b.innerHTML = `<b></b><small></small>`;
      b.querySelector("b").textContent = p.name;
      b.querySelector("small").textContent = p.tag;
      b.addEventListener("click", () => {
        els.prompt.value = p.text;
        els.prompt.focus();
        const s = p.text.indexOf("["), e = p.text.indexOf("]");
        if (s !== -1) els.prompt.setSelectionRange(s, e + 1);
      });
      return b;
    }),
  );
}

function slug() {
  const n = versionsOf(state.project).findIndex((v) => v.id === state.selected) + 1;
  const base = state.project.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "diagram";
  return `${base}-v${n}`;
}

async function runExport(kind) {
  const doc = els.preview.contentDocument;
  setStatus(`Exporting ${kind.toUpperCase()}…`, true);
  try {
    if (kind === "svg") await exportSvg(doc, slug());
    if (kind === "png") await exportPng(doc, slug());
    if (kind === "pdf") await exportPdf(doc, slug());
    if (kind === "html") exportHtml(currentHtml(), slug());
    setStatus(kind === "pdf" ? "Choose “Save as PDF” in the print dialog" : `Exported ${kind.toUpperCase()}`);
  } catch (e) {
    setStatus(`Export failed: ${e.message}`);
  }
}

els.composer.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
els.prompt.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
});
els.stop.addEventListener("click", () => state.controller?.abort());
els.newProject.addEventListener("click", () => openProject(null));
els.title.addEventListener("change", async () => {
  state.project.title = els.title.value.trim() || "Untitled diagram";
  if (state.project.messages.length) { await saveProject(state.project); renderProjects(); }
});
els.versions.addEventListener("change", () => selectVersion(els.versions.value));
els.research.addEventListener("change", saveSettings);
els.openSettings.addEventListener("click", () => els.settings.showModal());
els.settings.addEventListener("close", saveSettings);
document.querySelectorAll("[data-export]").forEach((b) => b.addEventListener("click", () => runExport(b.dataset.export)));
els.viewCode.addEventListener("click", () => { els.code.value = currentHtml(); els.codeDialog.showModal(); });
els.copyCode.addEventListener("click", async () => {
  await navigator.clipboard.writeText(els.code.value);
  els.copyCode.textContent = "Copied";
  setTimeout(() => (els.copyCode.textContent = "Copy"), 1200);
});
els.openTab.addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([currentHtml()], { type: "text/html" }));
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
});

loadSettings();
renderPresets();
let last = null;
try { last = localStorage.getItem("ds.lastProject"); } catch { /* ignore */ }
openProject(last);
