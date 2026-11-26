import { listProjects, getProject, saveProject, deleteProject, newProject, newId } from "./store.js";
import { exportSvg, exportPng, exportPdf, exportHtml } from "./exporters.js";
import { StepTracker, renderStepSummary } from "./steps.js";
import { packCodebase, entriesFromFileList, entriesFromZip, bundleToMarkdown, bundleFromMarkdown } from "./codebase.js";

const $ = (id) => document.getElementById(id);
const els = Object.fromEntries(
  [
    "project-list", "new-project", "project-title", "messages", "welcome", "presets", "composer", "prompt", "research",
    "send", "stop", "versions", "status", "preview", "empty", "view-code", "open-tab", "edit-labels", "edit-hint",
    "edit-done", "settings", "open-settings", "provider", "provider-badge", "base-url", "base-url-field", "api-key",
    "api-key-field", "key-help", "model", "model-options", "model-help", "load-models", "effort", "effort-field",
    "code-dialog", "code", "code-eyebrow", "copy-code", "import-btn", "codebase-btn", "import-input", "folder-input",
    "zip-input", "codebase-dialog", "pick-folder", "pick-zip", "entry-import", "entry-codebase", "attachment",
    "attachment-kind", "attachment-name", "attachment-remove", "codebase-chip", "codebase-name", "view-model",
    "drop-codebase", "pick-md", "md-input", "attachment-save",
  ].map((id) => [id.replace(/-(\w)/g, (_, c) => c.toUpperCase()), $(id)]),
);

const PRESETS = [
  { name: "UML class diagram", tag: "UML · CLASS",
    text: "UML class diagram for [a library management system]. Classes: [Book, Member, Loan, Librarian]. Show key attributes and methods, inheritance, and composition/aggregation with multiplicities." },
  { name: "Sequence diagram", tag: "UML · SEQUENCE",
    text: "Sequence diagram: [Client] → [API Gateway] → [Auth Service] → [Database]. Show the [login request] happy path and an alt fragment for [invalid credentials]." },
  { name: "System architecture", tag: "ARCHITECTURE",
    text: "System architecture of [our proposed system]: [web client, API server, message queue, worker pool, PostgreSQL, object storage]. Highlight [the worker pool] as our contribution." },
  { name: "Method pipeline", tag: "ML · PIPELINE",
    text: "Method overview figure: [input images] → [patch embedding] → [transformer encoder ×12] → [our adapter module] → [classification head]. Highlight [the adapter module]." },
  { name: "State machine", tag: "STATE",
    text: "State machine for [a TCP connection]: states [CLOSED, LISTEN, SYN_RCVD, ESTABLISHED, FIN_WAIT], with transitions labelled by event/guard." },
  { name: "ER / data model", tag: "ER · SCHEMA",
    text: "ER diagram for [a university]: entities [Student, Course, Enrollment, Instructor] with primary keys, foreign keys and crow's-foot cardinalities." },
  { name: "Algorithm flowchart", tag: "FLOWCHART",
    text: "Flowchart of [our training algorithm]: [initialize model], [sample batch], [compute loss], decision [converged?] looping back, then [evaluate on test set]." },
  { name: "Project timeline", tag: "GANTT",
    text: "Gantt chart of the research plan over [12 months]: [literature review M1–2, data collection M2–5, model development M4–8, experiments M7–10, writing M10–12]. Mark [submission deadline] as a milestone." },
];

const state = {
  project: null,
  selected: null,
  busy: false,
  controller: null,
  attachment: null, // {kind:'import'|'image'|'codebase', ...}
  providers: [],
  editing: false,
  dirty: false,
};

// ---------- Settings (per-provider key/model/url) ----------
const settings = {
  provider: "anthropic", effort: "medium", research: true,
  per: {}, // provider -> {key, model, baseURL}
};
function loadSettings() {
  try { Object.assign(settings, JSON.parse(localStorage.getItem("ds.settings") || "{}")); } catch { /* defaults */ }
  els.research.checked = settings.research !== false;
  els.effort.value = settings.effort || "medium";
}
function persistSettings() {
  try { localStorage.setItem("ds.settings", JSON.stringify(settings)); } catch { /* ignore */ }
}
const cur = () => (settings.per[settings.provider] ??= {});
const providerInfo = (id = settings.provider) => state.providers.find((p) => p.id === id);

function fillSettingsForm() {
  const p = providerInfo();
  els.provider.value = settings.provider;
  const c = cur();
  els.apiKey.value = c.key || "";
  els.model.value = c.model || p?.models?.[0] || "";
  els.baseUrl.value = c.baseURL || (settings.provider === "ollama" ? p?.baseURL ?? "" : "");
  els.baseUrlField.hidden = !["ollama", "custom"].includes(settings.provider);
  els.apiKeyField.hidden = ["ollama", "claude-code"].includes(settings.provider);
  els.effortField.hidden = settings.provider !== "anthropic";
  els.loadModels.hidden = settings.provider === "claude-code";
  els.modelOptions.replaceChildren(...(p?.models ?? []).map((m) => Object.assign(document.createElement("option"), { value: m })));
  els.modelHelp.textContent = {
    "claude-code": "Checking Claude Code…",
    anthropic: "Claude models read the skill's references on demand and follow it most closely.",
    openai: "Use “Load models” to list what your key can use.",
    gemini: "Use a Gemini API key from Google AI Studio. “Load models” lists them.",
    openrouter: "Any model on OpenRouter, e.g. open-source Llama, Qwen, DeepSeek, Mistral.",
    ollama: "Runs on your machine. Pull a model first, e.g. ollama pull qwen2.5-coder:14b.",
    custom: "Model id as your server expects it.",
  }[settings.provider] ?? "";
  if (settings.provider === "claude-code") checkClaudeCode();
}

// Shows whether the local Claude Code CLI is installed; sign-in itself happens in Claude Code, never here.
async function checkClaudeCode(refresh = false) {
  els.modelHelp.textContent = "Checking Claude Code…";
  try {
    const s = await (await fetch(`/api/claude-code/status${refresh ? "?refresh=1" : ""}`)).json();
    if (settings.provider !== "claude-code") return;
    els.modelHelp.replaceChildren(
      s.installed
        ? document.createTextNode(`Found ${s.version}. Uses the Claude account you signed in to in Claude Code; usage counts against your plan. No API key needed.`)
        : document.createTextNode("Claude Code not found. Install it from claude.com/claude-code, run “claude” once in a terminal to sign in, then "),
    );
    if (!s.installed) {
      const again = el("button", { type: "button", className: "link", textContent: "check again" });
      again.addEventListener("click", () => checkClaudeCode(true));
      els.modelHelp.append(again, document.createTextNode("."));
    }
  } catch {
    els.modelHelp.textContent = "Couldn't check Claude Code.";
  }
}
function readSettingsForm() {
  settings.provider = els.provider.value;
  const c = cur();
  c.key = els.apiKey.value.trim();
  c.model = els.model.value.trim();
  if (!els.baseUrlField.hidden) c.baseURL = els.baseUrl.value.trim();
  settings.effort = els.effort.value;
  persistSettings();
  renderProviderBadge();
}
function renderProviderBadge() {
  const p = providerInfo();
  els.providerBadge.textContent = `${p ? p.label.split(" (")[0] : settings.provider} · ${cur().model || p?.models?.[0] || "no model"}`;
}
function providerBody() {
  const p = providerInfo();
  return {
    provider: settings.provider,
    model: cur().model || p?.models?.[0] || "",
    baseURL: cur().baseURL || "",
    effort: settings.effort,
  };
}
function authHeaders() {
  const h = { "Content-Type": "application/json" };
  if (cur().key) h["x-api-key"] = cur().key;
  return h;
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
        const ok = await ask({
          eyebrow: "Delete project",
          title: `Delete “${p.title}”?`,
          body: "Its versions and chat history will be removed from this browser. This can't be undone.",
          confirmLabel: "Delete",
          danger: true,
        });
        if (!ok) return;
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
  await finishEditing();
  state.project = (id && (await getProject(id))) || newProject();
  try { localStorage.setItem("ds.lastProject", state.project.id); } catch { /* ignore */ }
  els.projectTitle.value = state.project.title;
  state.selected = versionsOf(state.project).at(-1)?.id ?? null;
  setAttachment(null);
  renderAll();
}

function renderAll() {
  renderMessages();
  renderVersions();
  showVersion(state.selected);
  renderProjects();
  renderCodebaseChip();
}

const versionsOf = (p) => p.messages.filter((m) => m.role === "assistant" && m.html);
const el = (tag, props = {}, ...children) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...children.filter(Boolean));
  return n;
};

// ---------- Messages ----------
function renderMessages() {
  const nodes = state.project.messages.map(renderMessage);
  els.welcome.hidden = nodes.length > 0;
  els.messages.replaceChildren(els.welcome, ...nodes);
  els.messages.scrollTop = els.messages.scrollHeight;
}

function renderMessage(m) {
  const div = renderMessageBody(m);
  const summary = m.role === "assistant" ? renderStepSummary(m.steps) : null;
  if (summary) div.append(summary);
  return div;
}

function renderMessageBody(m) {
  if (m.role === "user") {
    const div = el("div", { className: "msg user" });
    if (m.attachmentLabel) div.append(el("span", { className: "eyebrow att", textContent: m.attachmentLabel }));
    div.append(document.createTextNode(m.text));
    return div;
  }
  const div = el("div", { className: `msg assistant${m.id === state.selected ? " current" : ""}` });
  if (m.error) {
    div.append(el("div", { className: "error", textContent: m.error }));
    return div;
  }
  if (m.kind === "analysis") return renderAnalysis(m, div);
  if (m.kind === "chat") {
    div.classList.remove("current");
    div.classList.add("chat-reply");
    div.textContent = m.text;
    return div;
  }

  div.append(el("div", { className: "plan", textContent: m.plan || "Diagram ready." }));
  const meta = el("div", { className: "meta" });
  const n = versionsOf(state.project).findIndex((v) => v.id === m.id) + 1;
  const ver = el("button", { className: "chip", textContent: `Version ${n}`, title: "Show this version" });
  ver.addEventListener("click", () => selectVersion(m.id));
  meta.append(ver);
  if (m.source === "import") meta.append(el("span", { className: "chip accent", textContent: "Imported as-is" }));
  else if (m.source === "manual") meta.append(el("span", { className: "chip accent", textContent: "Edited by hand" }));
  else {
    meta.append(
      m.findings?.length
        ? el("span", { className: "chip warn", textContent: `${m.findings.length} check finding(s)` })
        : el("span", { className: "chip ok", textContent: "Checks passed" }),
    );
    if (m.repaired) meta.append(el("span", { className: "chip", textContent: "Auto-fixed" }));
    if (m.model) meta.append(el("span", { className: "chip", textContent: m.model }));
  }
  div.append(meta);
  if (m.findings?.length) {
    div.append(el("details", {}, el("summary", { textContent: "Validator output" }), el("pre", { textContent: m.findings.join("\n\n") })));
  }
  return div;
}

function parseSuggestions(model) {
  const section = model.split(/^##\s+Suggested diagrams\s*$/im)[1] ?? "";
  return section
    .split("\n")
    .map((l) => l.match(/^\s*[-*]\s+(.+?)\s*::\s*(.+)$/))
    .filter(Boolean)
    .map((m) => ({ title: m[1].replace(/\*\*/g, ""), prompt: m[2].trim() }));
}

function renderAnalysis(m, div) {
  const summary = (m.model.split(/^##\s+Summary\s*$/im)[1] ?? "").split(/^##\s/m)[0].trim();
  div.append(el("div", { className: "plan" }, el("span", { className: "eyebrow", textContent: "System model" }), el("p", { textContent: summary || "Analysis complete." })));
  const meta = el("div", { className: "meta" });
  const view = el("button", { className: "chip", textContent: "View full model" });
  view.addEventListener("click", () => showText("System model", m.model));
  meta.append(view);
  if (m.stats) meta.append(el("span", { className: "chip", textContent: `${m.stats.sent}/${m.stats.total} files read` }));
  div.append(meta);
  const suggestions = parseSuggestions(m.model);
  if (suggestions.length) {
    const list = el("div", { className: "suggestions" }, el("span", { className: "eyebrow", textContent: "Draw a diagram" }));
    for (const s of suggestions) {
      const b = el("button", { className: "suggestion", type: "button" }, document.createTextNode(s.title), el("small", { textContent: s.prompt }));
      b.addEventListener("click", () => {
        els.prompt.value = s.prompt;
        submit({ fresh: true });
      });
      list.append(b);
    }
    div.append(list);
  }
  return div;
}

function renderCodebaseChip() {
  const cb = state.project.codebase;
  els.codebaseChip.hidden = !cb;
  if (cb) els.codebaseName.textContent = cb.name;
}

// ---------- Canvas ----------
function renderVersions() {
  const versions = versionsOf(state.project);
  els.versions.disabled = versions.length === 0;
  els.versions.replaceChildren(
    ...(versions.length
      ? versions.map((v, i) => el("option", { value: v.id, textContent: `Version ${i + 1}`, selected: v.id === state.selected }))
      : [el("option", { textContent: "No versions yet" })]),
  );
}

async function selectVersion(id) {
  if (state.busy) return;
  await finishEditing();
  state.selected = id;
  renderVersions();
  renderMessages();
  showVersion(id);
}

const currentHtml = () => state.project.messages.find((m) => m.id === state.selected)?.html ?? "";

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
  els.editLabels.disabled = !on;
}

let livePending = null;
let liveTimer = null;
function livePreview(partial) {
  livePending = partial;
  if (liveTimer) return;
  liveTimer = setTimeout(() => {
    liveTimer = null;
    const doc = els.preview.contentDocument;
    if (!doc?.documentElement || livePending == null) return;
    doc.documentElement.innerHTML = livePending.replace(/^[\s\S]*?<html[^>]*>/i, "").replace(/<\/html>\s*$/i, "");
  }, 300);
}

function setStatus(text, busy = false) {
  els.status.textContent = text;
  els.status.classList.toggle("busy", busy);
}

function showText(title, text) {
  els.codeEyebrow.textContent = title;
  els.code.value = text;
  openDialog(els.codeDialog);
}

// ---------- Direct text editing on the canvas ----------
function onCanvasDblClick(e) {
  const t = e.target.closest?.("text, tspan, h1, h2, h3, p, span, td, th, li");
  if (!t) return;
  e.preventDefault();
  const target = t.tagName.toLowerCase() === "tspan" || t.children.length === 0 ? t : t;
  ask({ eyebrow: "Edit text", title: "Change label", input: target.textContent, confirmLabel: "Apply" }).then((next) => {
    if (next === null || next === target.textContent) return;
    target.textContent = next;
    state.dirty = true;
    setStatus("Unsaved text edits");
  });
}

// Styled replacement for confirm()/prompt(). Resolves true/false, or the edited text (null on cancel) when `input` is given.
function ask({ eyebrow = "", title, body = "", input = null, confirmLabel = "OK", cancelLabel = "Cancel", danger = false }) {
  const d = $("ask-dialog");
  const field = $("ask-input");
  const okBtn = $("ask-ok");
  d.classList.toggle("danger", danger);
  $("ask-icon").textContent = danger ? "!" : input !== null ? "T" : "?";
  $("ask-eyebrow").textContent = eyebrow;
  $("ask-title").textContent = title;
  $("ask-body").textContent = body;
  $("ask-cancel").textContent = cancelLabel;
  okBtn.textContent = confirmLabel;
  okBtn.className = `btn ${danger ? "btn-danger" : "btn-accent"}`;
  field.hidden = input === null;
  field.value = input ?? "";
  d.returnValue = "";
  return new Promise((resolve) => {
    const onKey = (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); d.close("ok"); }
    };
    field.addEventListener("keydown", onKey);
    d.addEventListener("close", () => {
      field.removeEventListener("keydown", onKey);
      const ok = d.returnValue === "ok";
      resolve(input === null ? ok : ok ? field.value : null);
    }, { once: true });
    openDialog(d);
    if (input !== null) { field.focus(); field.select(); }
    else (danger ? $("ask-cancel") : okBtn).focus(); // safe default for destructive actions
  });
}

function startEditing() {
  const doc = els.preview.contentDocument;
  if (!doc) return;
  state.editing = true;
  state.dirty = false;
  els.editLabels.setAttribute("aria-pressed", "true");
  els.editHint.hidden = false;
  doc.addEventListener("dblclick", onCanvasDblClick);
  const style = doc.createElement("style");
  style.id = "ds-edit-style";
  style.textContent = "text, tspan, h1, h2, h3, p, td, th, li { cursor: text; } text:hover, tspan:hover { fill-opacity: .7; }";
  doc.head?.append(style);
}

async function finishEditing() {
  if (!state.editing) return;
  const doc = els.preview.contentDocument;
  doc?.removeEventListener("dblclick", onCanvasDblClick);
  doc?.getElementById("ds-edit-style")?.remove();
  state.editing = false;
  els.editLabels.setAttribute("aria-pressed", "false");
  els.editHint.hidden = true;
  if (state.dirty && doc) {
    const html = "<!DOCTYPE html>\n" + doc.documentElement.outerHTML;
    const msg = { id: newId(), role: "assistant", ts: Date.now(), html, plan: "Text edited directly on the canvas.", source: "manual" };
    state.project.messages.push(msg);
    state.selected = msg.id;
    await saveProject(state.project);
    state.dirty = false;
    renderMessages();
    renderVersions();
    setStatus("Saved text edits as a new version");
  } else setStatus("");
}

// ---------- Attachments: import & codebase ----------
function setAttachment(att) {
  state.attachment = att;
  els.attachment.hidden = !att;
  if (att) {
    els.attachmentKind.textContent = att.kind === "codebase" ? "Codebase" : att.kind === "image" ? "Image" : `Import · ${att.format}`;
    els.attachmentName.textContent = att.label;
  }
  els.attachmentSave.hidden = !(att?.kind === "codebase" && att.bundle?.mode !== "markdown");
  els.send.textContent = att?.kind === "codebase" ? "Analyze" : att ? "Redraw" : "Send";
  els.prompt.placeholder =
    att?.kind === "codebase"
      ? "Optional focus, e.g. “the payment flow” or “for an ICSE paper figure”"
      : att
        ? "Optional instructions, e.g. “simplify to 7 nodes, highlight the cache”"
        : "e.g. UML class diagram of a library system: Book, Member, Loan, Librarian…";
}

const readAsBase64 = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

function sanitizeMarkup(markup) {
  // Imported SVG/HTML is shown in a sandbox without scripts; strip them anyway so exports stay clean.
  return markup.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

async function addImportedVersion(file, html) {
  if (state.project.messages.length === 0) {
    state.project.title = file.name.replace(/\.\w+$/, "");
    els.projectTitle.value = state.project.title;
  }
  const msg = { id: newId(), role: "assistant", ts: Date.now(), html: sanitizeMarkup(html), plan: `Imported ${file.name}. Edit the text directly, or describe changes below.`, source: "import" };
  state.project.messages.push(msg);
  state.selected = msg.id;
  await saveProject(state.project);
  renderAll();
}

async function handleImport(file) {
  if (!file) return;
  const name = file.name.toLowerCase();
  try {
    if (/\.(html?)$/.test(name)) {
      await addImportedVersion(file, await file.text());
      return;
    }
    if (/\.svg$/.test(name) && !/\.drawio\.svg$/.test(name)) {
      const svg = await file.text();
      const title = file.name.replace(/\.svg$/i, "").replace(/[<&]/g, "");
      await addImportedVersion(
        file,
        `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>${title}</title>` +
          `<style>body{margin:0;padding:2rem;background:#fff;display:flex;justify-content:center}svg{max-width:100%;height:auto}</style>` +
          `</head><body>${svg.replace(/^<\?xml[^>]*>\s*/, "")}</body></html>`,
      );
      return;
    }
    if (/\.(png|jpe?g|webp|gif)$/.test(name) && !/\.drawio\.png$/.test(name)) {
      if (file.size > 5 * 1024 * 1024) throw new Error("Image is larger than 5 MB.");
      const media_type = file.type || (name.endsWith(".png") ? "image/png" : "image/jpeg");
      setAttachment({ kind: "image", media_type, data: await readAsBase64(file), filename: file.name, label: file.name });
      setStatus("Image attached. Press Generate to redraw it.");
      return;
    }
    setStatus(`Reading ${file.name}…`, true);
    const res = await fetch("/api/extract", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filename: file.name, data: await readAsBase64(file) }) });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || "Could not read the file.");
    const nodes = out.digest.match(/nodes?\D{0,12}(\d+)/i)?.[1];
    setAttachment({ kind: "import", format: out.format, digest: out.digest, filename: file.name, label: `${file.name}${nodes ? ` · ${nodes} nodes` : ""}` });
    setStatus(`${out.format} diagram read. Press Generate to redraw it.`);
  } catch (e) {
    setStatus(`Import failed: ${e.message}`);
  } finally {
    els.importInput.value = "";
  }
}

// Rough input cost for Claude (other providers vary): $ per million input tokens.
const INPUT_PRICE = { "claude-opus-5-5": 4, "claude-sonnet-5-5": 2 };
function costHint(tokens) {
  const k = tokens < 1000 ? "<1k" : `~${Math.round(tokens / 1000)}k`;
  const price = settings.provider === "anthropic" ? INPUT_PRICE[providerBody().model] : null;
  if (!price) return `${k} tokens`;
  const usd = (tokens / 1e6) * price;
  return `${k} tokens · ≈ ${usd < 0.01 ? "<$0.01" : `$${usd.toFixed(2)}`}`;
}

async function handleCodebase(entries, name) {
  els.codebaseDialog.close();
  if (!entries.length) return;
  const mode = "map"; // Only the project map is sent; full source upload is disabled.
  try {
    setStatus("Packing codebase…", true);
    const bundle = await packCodebase(name, entries, (m) => setStatus(m, true), mode);
    const s = bundle.stats;
    const label = `${bundle.name} · project map · ${s.sent} of ${s.total} files · ${costHint(s.tokens)}`;
    setAttachment({ kind: "codebase", bundle, label });
    const secrets = s.skippedSecrets ? `Skipped ${s.skippedSecrets} secret file(s). ` : "";
    setStatus(`${secrets}Press Analyze, or “Save .md” to review what will be sent.`);
  } catch (e) {
    setStatus(`Upload failed: ${e.message}`);
  }
}

// A .md upload: a finished System Model loads with no AI call; anything else is analyzed on its own (cheap).
async function handleMarkdown(file) {
  els.codebaseDialog.close();
  if (!file) return;
  try {
    const text = await file.text();
    const at = text.search(/^#\s+System Model\b/m);
    if (at !== -1) {
      const model = text.slice(at).trim();
      const name = (model.match(/^#\s+System Model:\s*(.+)$/m)?.[1] ?? file.name.replace(/\.\w+$/, "")).trim();
      const tree = (model.split(/^##\s+Folder map\s*$/im)[1] ?? "").split(/^##\s/m)[0].trim();
      const p = state.project;
      if (p.messages.length === 0) { p.title = name; els.projectTitle.value = name; }
      p.messages.push({ id: newId(), role: "user", text: "Use this System Model.", ts: Date.now(), attachmentLabel: `${file.name} · system model · no AI call`, analysis: true });
      p.messages.push({ id: newId(), role: "assistant", kind: "analysis", ts: Date.now(), model, stats: { sent: 1, total: 1 } });
      p.codebase = { name, model, tree };
      await saveProject(p);
      renderAll();
      setStatus("System Model loaded. Pick a diagram below. No tokens used.");
      return;
    }
    const bundle = bundleFromMarkdown(file.name, text);
    setAttachment({ kind: "codebase", bundle, label: `${file.name} · markdown · ${costHint(bundle.stats.tokens)}` });
    setStatus("Markdown ready. Press Analyze to turn it into a System Model.");
  } catch (e) {
    setStatus(`Upload failed: ${e.message}`);
  }
}

// ---------- Streaming requests ----------
async function streamRequest(url, body, handlers) {
  const res = await fetch(url, { method: "POST", headers: authHeaders(), signal: state.controller.signal, body: JSON.stringify(body) });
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
      handlers[event]?.(data);
    }
  }
}

function liveBubble() {
  const live = el("div", { className: "msg assistant current" });
  const reply = el("div", { className: "live-reply", hidden: true });
  const pre = el("pre");
  const thinking = el("details", { hidden: true }, el("summary", { textContent: "Reasoning" }), pre);
  els.messages.append(live);
  const steps = new StepTracker(live, { onChange: (t) => t && setStatus(t, true) });
  live.append(reply, thinking);
  const scroll = () => (els.messages.scrollTop = els.messages.scrollHeight);
  scroll();
  return {
    steps,
    think(d) { thinking.hidden = false; pre.textContent += d; },
    reply(t) {
      reply.hidden = !t;
      reply.textContent = t;
      scroll();
    },
    scroll,
  };
}

function setBusy(on) {
  state.busy = on;
  state.controller = on ? new AbortController() : null;
  els.send.disabled = on;
  els.stop.hidden = !on;
  els.importBtn.disabled = on;
  els.codebaseBtn.disabled = on;
}

async function submit({ fresh = false } = {}) {
  if (state.busy) return;
  await finishEditing();
  const att = state.attachment;
  let prompt = els.prompt.value.trim();
  if (!prompt && !att) return;
  if (!prompt) prompt = att.kind === "codebase" ? "Analyze this codebase." : "Redraw this diagram in the design system.";
  if (!cur().model && !providerInfo()?.models?.length) {
    openSettings();
    setStatus("Choose a model first");
    return;
  }

  const p = state.project;
  const history = conversationHistory(p);
  const baseHtml = fresh || att?.kind === "image" || att?.kind === "import" || att?.kind === "codebase" ? "" : currentHtml();
  // Name the project after an attached file right away; chat-only projects get named by their first diagram.
  if (p.messages.length === 0 && att && !p.titleEdited) {
    p.title = att.label.split(" · ")[0].slice(0, 48);
    els.projectTitle.value = p.title;
  }
  p.messages.push({ id: newId(), role: "user", text: prompt, ts: Date.now(), attachmentLabel: att?.label, analysis: att?.kind === "codebase" });
  await saveProject(p);
  els.prompt.value = "";
  setAttachment(null);
  renderMessages();
  renderProjects();

  const bubble = liveBubble();
  setBusy(true);
  setStatus("Thinking…", true);

  try {
    if (att?.kind === "codebase") await runAnalysis(att, prompt, bubble);
    else await runGeneration({ prompt, history, baseHtml, att }, bubble);
  } finally {
    setBusy(false);
    await saveProject(p);
    renderAll();
  }
}

async function runAnalysis(att, prompt, bubble) {
  let error = null;
  let result = null;
  let chars = 0;
  const st = bubble.steps;
  const s = att.bundle.stats;
  st.start("send", "Sending your project", { detail: att.bundle.mode === "markdown" ? "Markdown file" : `Project map: ${s.sent} of ${s.total} files, no source code`, progress: 10 });
  try {
    await streamRequest(
      "/api/analyze",
      { ...providerBody(), bundle: att.bundle, focus: prompt === "Analyze this codebase." ? "" : prompt },
      {
        status: (d) => {
          if (/^Reading/.test(d.message)) st.start("read", "Reading your project", { detail: "Finding components, data stores and how they connect", progress: 25 });
        },
        thinking: (d) => bubble.think(d.delta),
        text: (d) => {
          chars += d.delta.length;
          if (st.activeId !== "write") st.start("write", "Writing the system model", { progress: 45 });
          st.detail(`${(chars / 1024).toFixed(1)} KB written`);
          st.progress(45 + Math.min(50, (chars / 6000) * 50));
        },
        done: (d) => (result = d),
        error: (d) => (error = d.message),
      },
    );
  } catch (e) {
    error = e.name === "AbortError" ? "Stopped." : e.message;
  }
  if (result) st.finish("Pick a diagram below");
  else st.fail(error || "No analysis returned.");
  const steps = st.summary();
  const p = state.project;
  if (result) {
    p.messages.push({ id: newId(), role: "assistant", kind: "analysis", ts: Date.now(), model: result.model, stats: att.bundle.stats, steps });
    p.codebase = { name: att.bundle.name, model: result.model, tree: att.bundle.tree };
    setStatus(`System model ready · ${formatUsage(result.usage)}`);
  } else {
    p.messages.push({ id: newId(), role: "assistant", ts: Date.now(), error: error || "No analysis returned.", steps });
    setStatus(error || "Failed");
  }
}

// The recent conversation, so the model understands answers to its own questions.
function conversationHistory(p) {
  return p.messages
    .map((m) => {
      if (m.role === "user") return { role: "user", text: m.text };
      if (m.error) return null;
      if (m.kind === "chat") return { role: "assistant", text: m.text };
      if (m.kind === "analysis") return { role: "assistant", text: "Analyzed the uploaded project and wrote a System Model." };
      if (m.html) return { role: "assistant", text: `Drew a diagram. ${m.plan ?? ""}`.trim() };
      return null;
    })
    .filter(Boolean)
    .slice(-12);
}

async function runGeneration({ prompt, history, baseHtml, att }, bubble) {
  // The canvas keeps the current diagram until a new drawing actually starts streaming.
  let drawing = false;
  const startDrawing = () => {
    drawing = true;
    els.empty.hidden = true;
    els.preview.hidden = false;
    els.preview.srcdoc = "<!doctype html><html><head></head><body></body></html>";
    setCanvasEnabled(false);
  };

  let text = "";
  let repaired = false;
  let result = null;
  let validation = null;
  let error = null;
  const attachment =
    att?.kind === "import" ? { kind: "import", format: att.format, filename: att.filename, digest: att.digest }
      : att?.kind === "image" ? { kind: "image", media_type: att.media_type, data: att.data, filename: att.filename }
        : null;

  const st = bubble.steps;
  st.start("understand", "Understanding your request", { progress: 5 });
  // After the last file is read, the model works out its plan before any text arrives; give that its own step.
  let afterReadTimer = null;
  const planSoon = () => {
    clearTimeout(afterReadTimer);
    afterReadTimer = setTimeout(() => {
      if (st.activeId === "read") st.start("plan", "Planning the layout", { detail: "Choosing layout, focal element and what to leave out…", progress: 30 });
    }, 2500);
  };
  const short = (t, n = 140) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
  // Text that could still become "Plan:" once more characters arrive.
  const mayBecomePlan = (t) => /^\s*\**\s*(P(l(a(n)?)?)?)?$/.test(t);
  try {
    await streamRequest(
      "/api/generate",
      {
        ...providerBody(),
        prompt, history, currentHtml: baseHtml, research: els.research.checked, attachment,
        codebase: state.project.codebase ? { model: state.project.codebase.model, tree: state.project.codebase.tree } : null,
      },
      {
        status: (d) => {
          const m = d.message;
          const read = m.match(/^Reading (.+)$/);
          const using = m.match(/^Using (.+)$/);
          if (read) {
            st.start("read", "Reading design references", { progress: 15 });
            st.item(read[1]);
            st.progress(15 + st.steps.at(-1).items.length * 5);
            planSoon();
          } else if (using) {
            st.start("read", "Choosing design references", { progress: 20 });
            using[1].split(", ").forEach((f) => st.item(f));
          } else if (/^Checking/.test(m)) {
            st.start("check", "Checking layout and accessibility", { detail: "Connector rules, overlaps, text inside the frame, accessible SVG", progress: 90 });
          } else if (/retrying/i.test(m)) {
            st.detail(m);
          }
        },
        thinking: (d) => {
          bubble.think(d.delta);
          if (st.activeId === "understand") st.detail("Thinking it through…");
        },
        text: (d) => {
          text += d.delta;
          const start = text.lastIndexOf("```html");
          const bare = start === -1 ? text.search(/<!doctype html|<html[\s>]/i) : -1;
          if (start !== -1 || bare !== -1) {
            clearTimeout(afterReadTimer);
            bubble.reply("");
            if (!drawing) startDrawing();
            const partial = start !== -1 ? text.slice(start + 7) : text.slice(bare);
            const kb = partial.length / 1024;
            if (st.activeId === "fix") {
              st.detail(`Redrawing… ${kb.toFixed(1)} KB`);
              st.progress(92 + Math.min(6, kb / 2));
            } else {
              if (st.activeId !== "draw") st.start("draw", "Drawing the diagram", { progress: 40 });
              st.detail(`${kb.toFixed(1)} KB written`);
              // A typical diagram is 8–16 KB; this is an estimate, so it never reaches the end before the checks.
              st.progress(40 + Math.min(45, (kb / 14) * 45));
            }
            livePreview(partial.replace(/```\s*$/, ""));
          } else {
            const plan = text.match(/Plan:\**\s*(.+)/)?.[1];
            if (plan) {
              clearTimeout(afterReadTimer);
              bubble.reply("");
              if (st.activeId === "reply") st.relabel("plan", "Planning the layout");
              else if (st.activeId !== "plan" && st.activeId !== "fix") st.start("plan", "Planning the layout", { progress: 35 });
              st.detail(short(plan));
            } else if (text.trim() && !mayBecomePlan(text)) {
              clearTimeout(afterReadTimer);
              // Not drawing: a conversational reply streams like a chat message.
              if (st.activeId !== "reply") st.start("reply", "Writing a reply", { progress: 50 });
              st.progress(50 + Math.min(45, text.length / 12));
              bubble.reply(text);
            }
          }
          bubble.scroll();
        },
        reset: () => (text = ""),
        validation: (d) => {
          if (d.repairing) {
            repaired = true;
            const n = d.findings?.length ?? 0;
            st.start("fix", `Fixing what the checks found`, { detail: `${n} check${n === 1 ? "" : "s"} reported problems; asking for a corrected version`, progress: 92 });
          } else validation = d;
        },
        done: (d) => (result = d),
        error: (d) => (error = d.message),
      },
    );
  } catch (e) {
    error = e.name === "AbortError" ? "Stopped." : e.message;
  }
  clearTimeout(liveTimer);
  liveTimer = null;

  clearTimeout(afterReadTimer);
  if (result?.chat) st.finish();
  else if (result) {
    const n = validation?.findings?.length ?? 0;
    st.finish(n ? `${n} check finding${n === 1 ? "" : "s"} left (see below)` : repaired ? "Fixed; all checks pass" : undefined);
  } else st.fail(error || "No diagram returned.");
  const steps = st.summary();

  const p = state.project;
  if (result?.chat) {
    p.messages.push({ id: newId(), role: "assistant", kind: "chat", ts: Date.now(), text: result.chat, model: result.model, steps });
    setStatus("");
  } else if (result) {
    const msg = {
      id: newId(), role: "assistant", ts: Date.now(), html: result.html, plan: result.plan, model: result.model,
      usage: result.usage, repaired: repaired || result.repaired, findings: validation?.findings ?? [], steps,
    };
    p.messages.push(msg);
    state.selected = msg.id;
    if (!p.titleEdited && versionsOf(p).length === 1) {
      const t = (result.html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? "").split(" · ")[0].trim();
      if (t) { p.title = t.slice(0, 60); els.projectTitle.value = p.title; }
    }
    setStatus(`Done · ${formatUsage(result.usage)}`);
  } else {
    p.messages.push({ id: newId(), role: "assistant", ts: Date.now(), error: error || "No diagram returned.", steps });
    setStatus(error || "Failed");
  }
}

function formatUsage(u) {
  if (!u) return "";
  const k = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  return `${k((u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0))} in / ${k(u.output_tokens ?? 0)} out tokens`;
}

// ---------- Exports ----------
function slug() {
  const n = versionsOf(state.project).findIndex((v) => v.id === state.selected) + 1;
  const base = state.project.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "diagram";
  return `${base}-v${n}`;
}

async function runExport(kind) {
  await finishEditing();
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

// ---------- Wire up ----------
function renderPresets() {
  els.presets.replaceChildren(
    ...PRESETS.map((p) => {
      const b = el("button", { type: "button", className: "preset" }, el("small", { textContent: p.tag }), el("b", { textContent: p.name }));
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

els.composer.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
els.prompt.addEventListener("keydown", (e) => {
  // Enter sends; Shift+Enter inserts a new line. Ignore Enter while an IME is composing text.
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
});
els.stop.addEventListener("click", () => state.controller?.abort());
els.newProject.addEventListener("click", () => openProject(null));
els.projectTitle.addEventListener("change", async () => {
  state.project.title = els.projectTitle.value.trim() || "Untitled diagram";
  state.project.titleEdited = true;
  if (state.project.messages.length) { await saveProject(state.project); renderProjects(); }
});
els.versions.addEventListener("change", () => selectVersion(els.versions.value));
els.research.addEventListener("change", () => { settings.research = els.research.checked; persistSettings(); });

els.openSettings.addEventListener("click", openSettings);
els.settings.addEventListener("close", () => {
  if (els.settings.returnValue === "save") {
    readSettingsForm();
    setStatus("Settings saved");
  } else if (settingsSnapshot) {
    // Cancel, Esc, the close button or a backdrop click discard everything changed in this session.
    for (const k of Object.keys(settings)) delete settings[k];
    Object.assign(settings, settingsSnapshot);
    persistSettings();
    renderProviderBadge();
  }
  settingsSnapshot = null;
});
els.provider.addEventListener("change", () => { readSettingsForm(); settings.provider = els.provider.value; fillSettingsForm(); });
els.loadModels.addEventListener("click", async () => {
  readSettingsForm();
  els.modelHelp.textContent = "Loading…";
  try {
    const res = await fetch("/api/models", { method: "POST", headers: authHeaders(), body: JSON.stringify(providerBody()) });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error);
    els.modelOptions.replaceChildren(...out.models.map((m) => el("option", { value: m })));
    els.modelHelp.textContent = `${out.models.length} models available. Start typing to filter.`;
    if (!els.model.value && out.models.length) els.model.value = out.models[0];
  } catch (e) {
    els.modelHelp.textContent = e.message;
  }
});

els.importBtn.addEventListener("click", () => els.importInput.click());
els.entryImport.addEventListener("click", () => els.importInput.click());
els.importInput.addEventListener("change", () => handleImport(els.importInput.files[0]));
els.codebaseBtn.addEventListener("click", () => openDialog(els.codebaseDialog));
els.entryCodebase.addEventListener("click", () => openDialog(els.codebaseDialog));
els.pickFolder.addEventListener("click", () => els.folderInput.click());
els.pickZip.addEventListener("click", () => els.zipInput.click());
els.folderInput.addEventListener("change", () => {
  handleCodebase(entriesFromFileList(els.folderInput.files), "");
  els.folderInput.value = "";
});
els.zipInput.addEventListener("change", async () => {
  const f = els.zipInput.files[0];
  els.zipInput.value = "";
  if (!f) return;
  try {
    setStatus("Opening zip…", true);
    await handleCodebase(await entriesFromZip(f), f.name.replace(/\.zip$/i, ""));
  } catch (e) {
    els.codebaseDialog.close();
    setStatus(`Upload failed: ${e.message}`);
  }
});
els.attachmentRemove.addEventListener("click", () => { setAttachment(null); setStatus(""); });
els.attachmentSave.addEventListener("click", () => {
  const b = state.attachment?.bundle;
  if (!b) return;
  const url = URL.createObjectURL(new Blob([bundleToMarkdown(b)], { type: "text/markdown" }));
  const a = el("a", { href: url, download: `${b.name.replace(/[^\w.-]+/g, "-")}-PROJECT_MAP.md` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});
els.pickMd.addEventListener("click", () => els.mdInput.click());
els.mdInput.addEventListener("change", () => {
  handleMarkdown(els.mdInput.files[0]);
  els.mdInput.value = "";
});
els.viewModel.addEventListener("click", () => showText("System model", state.project.codebase?.model ?? ""));
els.dropCodebase.addEventListener("click", async () => {
  delete state.project.codebase;
  await saveProject(state.project);
  renderCodebaseChip();
});

// Drag-and-drop a diagram file anywhere on the page.
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (f && !state.busy) handleImport(f);
});

els.editLabels.addEventListener("click", () => (state.editing ? finishEditing() : startEditing()));
els.editDone.addEventListener("click", finishEditing);
document.querySelectorAll("[data-export]").forEach((b) => b.addEventListener("click", () => runExport(b.dataset.export)));
els.viewCode.addEventListener("click", () => showText("Source", currentHtml()));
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

// ---------- Dialog behaviour shared by every <dialog> ----------
// Open with a clean return value so Esc / × / backdrop read as "cancel".
function openDialog(d) {
  d.returnValue = "";
  d.showModal();
}
let settingsSnapshot = null;
function openSettings() {
  settingsSnapshot = structuredClone(settings);
  fillSettingsForm();
  openDialog(els.settings);
}
document.querySelectorAll("dialog").forEach((d) => {
  // × buttons and Cancel buttons carry data-close.
  d.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) d.close("");
  });
  // Close on a click that starts and ends on the backdrop (not on a text-selection drag out of the card).
  let pressedBackdrop = false;
  d.addEventListener("pointerdown", (e) => (pressedBackdrop = e.target === d));
  d.addEventListener("click", (e) => {
    if (e.target === d && pressedBackdrop) d.close("");
    pressedBackdrop = false;
  });
});

// ---------- Boot ----------
loadSettings();
renderPresets();
let hadSavedProvider = false;
try { hadSavedProvider = Boolean(JSON.parse(localStorage.getItem("ds.settings") || "{}").provider); } catch { /* ignore */ }
try {
  const info = await (await fetch("/api/providers")).json();
  state.providers = info.providers ?? [];
  state.mode = info.mode ?? "local";
  state.python = info.python !== false;
  state.desktopUrl = info.desktopUrl;
} catch {
  state.providers = [];
}
// Desktop defaults to the user's own Claude subscription; the website never offers it.
if (!hadSavedProvider && state.mode === "desktop") settings.provider = "claude-code";
if (!state.providers.some((p) => p.id === settings.provider)) settings.provider = state.providers[0]?.id ?? "anthropic";
els.provider.replaceChildren(...state.providers.map((p) => el("option", { value: p.id, textContent: p.label })));
$("mode-note").hidden = state.mode !== "hosted";
if (state.desktopUrl) $("desktop-link").href = state.desktopUrl;
else $("desktop-link").removeAttribute("href");
document.documentElement.dataset.mode = state.mode;
renderProviderBadge();
let last = null;
try { last = localStorage.getItem("ds.lastProject"); } catch { /* ignore */ }
openProject(last);
