# Diagram Studio

A prompt box with a live canvas for the [diagram-design](https://github.com/cathrynlavery/diagram-design) skill.
Describe a diagram in plain words. Claude draws it while you watch, the skill's own validators check it,
and you can refine it by chatting and export it for a paper.

**Three ways in:** describe a diagram, **import** an existing one (draw.io, Mermaid, Excalidraw, PlantUML,
SVG/HTML, or a screenshot), or **upload a codebase** (folder or .zip) and get its system design.
Works with **Claude, OpenAI, Google Gemini, OpenRouter (open-source models), Ollama (local models)** or any
OpenAI-compatible server.

Built for researchers: UML (class, sequence, state), system architecture, method pipelines, ER models,
algorithm flowcharts and project timelines, with a **research paper mode** that gives a white background,
greyscale-safe styling, standard UML notation and no in-figure title (your LaTeX caption carries it).

## Run it

Requirements: Node 20+, Python 3 (for the validators), and a clone of `diagram-design` next to this folder.

```bash
cd ~/Documents/diagram-studio
npm install
npm start            # → http://127.0.0.1:5173
```

Open the page, click **Settings**, and paste an Anthropic API key (console.anthropic.com). The key stays in
your browser and is sent to your local server with each request. Alternatively start the server with
`ANTHROPIC_API_KEY=sk-ant-… npm start` and leave the field empty.

| Env var | Default | Purpose |
|---|---|---|
| `SKILL_DIR` | `../diagram-design/skills/diagram-design` | Where the skill's `SKILL.md` lives |
| `PORT` / `HOST` | `5173` / `127.0.0.1` | Server address (localhost only by default) |
| `PYTHON` | `python3` | Interpreter for the validators |

`git pull` in the `diagram-design` folder updates the skill; restart the server to pick it up.

## Features

| Feature | How |
|---|---|
| Prompt → diagram | Type or pick a preset. The diagram draws live on the canvas. |
| Refine | Chat: "highlight the cache", "split into overview + detail". Every answer is a new version. |
| Edit text by hand | **Edit text** on the toolbar, then double-click any label on the canvas. Saved as a new version. |
| Import | **Import** or drag a file onto the page. draw.io / Mermaid / Excalidraw / PlantUML are parsed by the skill's extractors and redrawn; SVG/HTML load as-is for editing; images are read by the model and redrawn. |
| Codebase → system design | **Codebase** → folder or .zip. Packed in the browser into a project map (tree + config files, no source code; skips `node_modules`, build output, binaries, `.env`/keys; redacts tokens). The `codebase-diagram` skill writes a System Model, then offers diagrams (architecture, folder tree, request flow, data model, deployment) as one-click buttons. |
| Cheaper codebase input | Folder/zip uploads send only a **project map**: the tree + manifests/infra/README/schemas, never source code. **Save .md** downloads that map to review or edit. Upload a **.md** instead: a project map, README or ARCHITECTURE file is analyzed on its own; a `SYSTEM_MODEL.md` (e.g. written by Claude Code on your subscription) loads with **no AI call**. |
| Providers | Settings → provider, key, model ("Load models" lists what your key can use). |
| Export | SVG (fonts embedded), PNG 3×, vector PDF, HTML. |

### Providers

| Provider | Key | Notes |
|---|---|---|
| Anthropic (Claude) | console.anthropic.com | Default. Reads skill references on demand via a tool; best adherence to the design system. |
| OpenAI | platform.openai.com | Any chat model your key has. |
| Google Gemini | aistudio.google.com | Uses Gemini's OpenAI-compatible endpoint. |
| OpenRouter | openrouter.ai | Hundreds of models incl. open-source (Llama, Qwen, DeepSeek, Mistral). |
| Ollama | none | Local models: `ollama pull qwen2.5-coder:14b`, then pick it in Settings. Smaller models draw weaker layouts. |
| Custom | optional | Any OpenAI-compatible URL (LM Studio, vLLM, Groq, Together, DeepSeek…). |

Non-Claude providers don't get the file tool. A short routing call picks the diagram type, and the
reference files are inlined instead.

## The codebase-diagram skill

`skills/codebase-diagram/SKILL.md` is a standalone Agent Skill. Studio uses it for analysis, and Claude
Code can use it directly on a repository on disk:

```bash
ln -s ~/Documents/diagram-studio/skills/codebase-diagram ~/.claude/skills/codebase-diagram
ln -s ~/Documents/diagram-design/skills/diagram-design ~/.claude/skills/diagram-design
# then in any repo, ask Claude Code: "diagram the architecture of this codebase"
```

## How it works

```
Browser (public/)                         Server (server.js, lib/)                 Claude API
prompt + current diagram  ── POST ──▶  build message (+ research rules)  ── stream ──▶  claude-opus-5-5
live canvas  ◀── SSE: text/status ──  serve read_skill_file tool calls  ◀──────────  reads type-*.md + example
                                       run self_check.py + verify_geometry.py
                                       one automatic repair pass on findings
history in IndexedDB  ◀── done ──────  final HTML
```

- **System prompt**: `SKILL.md`, the style guide, connector primitives and the layout budget, cached across requests.
- **On demand**: the model calls `read_skill_file` for the chosen type reference and example (path-restricted to the skill folder).
- **Validation**: the skill's stdlib-only checkers run on every result. If they report problems, the findings go back to Claude once for a fix. Anything left over shows in the chat as "check findings".
- **Edits**: each follow-up sends the selected version's HTML and your earlier prompts, so changes build on what is on the canvas.
- **Exports** (in the browser): SVG with fonts embedded, PNG at 3×, vector PDF through the print dialog ("Save as PDF"), and the raw HTML.
- **Refusals**: requests use server-side fallbacks (`fallbacks: "default"`), so a safety decline is retried on a fallback model automatically.

## Files

```
server.js            Express server, /api/generate (Server-Sent Events)
lib/skill.js         Loads the skill, system prompt, read_skill_file tool, research-mode rules
lib/generate.js      Prompt assembly, provider dispatch, validate-and-repair
lib/validate.js      Runs the skill's Python validators
public/index.html    Layout: projects, chat, canvas
public/app.js        UI logic and streaming client
public/exporters.js  SVG / PNG / PDF / HTML export
public/store.js      Projects and versions in IndexedDB
public/codebase.js   Folder/zip packer for codebase uploads (ignore rules, secret redaction, file ranking)
lib/providers.js     Provider list (Anthropic + OpenAI-compatible)
lib/drivers/         claude.js (tool loop) and openai.js (OpenAI/Gemini/OpenRouter/Ollama/custom)
lib/analyze.js       Codebase → System Model
lib/imports.js       draw.io / Mermaid / Excalidraw / PlantUML → digest via the skill's extractors
skills/codebase-diagram/SKILL.md   The codebase analysis skill
```

## Before hosting it publicly

This is built to run locally. To put it on the internet, add user accounts and rate limiting, serve it over
HTTPS, and decide whether users bring their own key (current behaviour) or you pay for usage with a
server-side key. Projects live only in each user's browser, so move them to a database for cross-device sync.
