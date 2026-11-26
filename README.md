# Diagram Studio

A prompt box with a live canvas for the [diagram-design](https://github.com/cathrynlavery/diagram-design) skill.
Describe a diagram in plain words. Claude draws it while you watch, the skill's own validators check it,
and you can refine it by chatting and export it for a paper.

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
lib/generate.js      Streaming tool loop, HTML extraction, validate-and-repair
lib/validate.js      Runs the skill's Python validators
public/index.html    Layout: projects, chat, canvas
public/app.js        UI logic and streaming client
public/exporters.js  SVG / PNG / PDF / HTML export
public/store.js      Projects and versions in IndexedDB
```

## Before hosting it publicly

This is built to run locally. To put it on the internet, add user accounts and rate limiting, serve it over
HTTPS, and decide whether users bring their own key (current behaviour) or you pay for usage with a
server-side key. Projects live only in each user's browser, so move them to a database for cross-device sync.
