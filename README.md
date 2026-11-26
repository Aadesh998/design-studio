# Diagram Studio

Chat about what you want to show, import an existing diagram, or upload a project map, and watch an
editorial diagram draw itself on a live canvas. Refine it by chatting, fix labels by hand, and export
SVG, PNG, PDF or HTML for a paper, README or slide.

It talks before it draws: a greeting or a vague request gets a short reply and a few specific
questions (what system, which parts, which diagram type). It starts drawing once it knows enough,
and states any assumptions it made.

It runs three ways from this one codebase:

| | Website | Desktop app | Local (`npm start`) |
|---|---|---|---|
| For | Anyone, nothing to install | Anyone, Windows / macOS / Linux / Arch | Developers |
| AI | Visitor's own API key | **Your Claude Pro/Max subscription** (via Claude Code) or an API key | Either |
| Providers | Claude, OpenAI, Gemini, OpenRouter | All, plus Claude Code, Ollama, custom servers | All |

Diagrams follow the [diagram-design](https://github.com/cathrynlavery/diagram-design) skill by Cathryn
Lavery (MIT), bundled in `skills/diagram-design`. Built for researchers too: UML (class, sequence, state),
architecture, method pipelines, ER models, flowcharts and timelines, with a **paper mode** (white,
greyscale-safe, standard UML notation, no in-figure title).

## Quick start

| I want to… | Do this |
|---|---|
| Use it on Omarchy / Linux | `npm install && npm run install:linux`, then **Super + Space → Diagram Studio** |
| Use it in a browser on my machine | `npm install && npm start`, open http://127.0.0.1:5173 |
| Put it online | Deploy to Railway (see [Website](#website-railway)) |
| Get Windows / macOS installers | Run the **Desktop builds** GitHub Action (see [Installers](#installers-for-every-os)) |

Then: **Settings** → pick a provider (Claude Code with your subscription needs no key), type what you
want to show, press **Enter**. **Shift+Enter** adds a new line.

## Run locally

Requirements: Node 20+ and Python 3 (for the diagram checks and imports).

```bash
npm install
npm start            # → http://127.0.0.1:5173
```

Pick a provider in **Settings**. With Claude Code installed and signed in, choose
**Claude Code (your subscription)** and no API key is needed.

| Env var | Default | Purpose |
|---|---|---|
| `DS_MODE` | `local` | `local`, `hosted` (public website) or `desktop` (set by the app) |
| `PORT` / `HOST` | `5173` / `127.0.0.1` | Server address. Hosted mode defaults to `0.0.0.0` |
| `SKILL_DIR` | `skills/diagram-design` | Override the skill location |
| `PYTHON` | auto (`python3`, `python`, `py -3`) | Interpreter for checks and imports |
| `CLAUDE_CODE_PATH` | auto | Path to the `claude` CLI if it isn't on PATH |
| `DESKTOP_DOWNLOAD_URL` | unset | Website only: link shown to visitors for the desktop app |

## Desktop app

### Omarchy / Arch / any Linux: install from source

```bash
npm install
npm run install:linux     # builds, then installs for your user (no sudo, no FUSE)
```

Open it with **Super + Space → Diagram Studio** (Omarchy), from your app menu, or by running
`diagram-studio`. It runs natively on Wayland/Hyprland, finds Claude Code and Python from your login
shell, and defaults to **Claude Code (your subscription)**. Run `npm run install:linux` again after
`git pull` to update; `npm run uninstall:linux` removes it (projects stay in `~/.config/Diagram Studio`).

### Installers for every OS

```bash
npm run desktop      # run it in development
npm run dist:linux   # AppImage, .deb, Arch .pacman  → dist/
npm run dist:mac     # .dmg + .zip, Intel and Apple Silicon (must run on macOS)
npm run dist:win     # .exe installer, x64 and ARM (must run on Windows)
```

The **Desktop builds** GitHub Action builds all of them on GitHub's Mac, Windows and Linux machines.
Run it from the Actions tab, or push a tag (`git tag v0.1.0 && git push --tags`) to publish a Release
with every installer attached.

Notes:
- Building `.deb`/`.pacman` on Arch needs `sudo pacman -S libxcrypt-compat`. The AppImage needs nothing.
- Builds are unsigned until you add signing secrets (see the workflow). macOS will say the app is from an
  unidentified developer: right-click → Open, or `xattr -cr "/Applications/Diagram Studio.app"`. Windows
  SmartScreen shows "More info → Run anyway".

### Using a Claude subscription

The desktop app (and local runs) can use the user's own **Claude Code** sign-in instead of an API key:

1. Install Claude Code (claude.com/claude-code) and run `claude` once to sign in with a Pro/Max account.
2. In Diagram Studio, Settings → **Claude Code (your subscription)**.

The app runs the unmodified `claude` CLI in headless mode with only the Read tool (limited to the skill
folder), and never sees, stores or forwards anyone's Claude credentials; each user's usage counts against
their own plan. This option is never offered on the website: Anthropic doesn't allow routing other
people's requests through subscription plans. See Anthropic's
[legal and compliance notes](https://code.claude.com/docs/en/legal-and-compliance) before distributing
widely, and don't use "Claude" or Anthropic branding in the product name.

## Website (Railway)

The repo ships a `Dockerfile` and `railway.json`, and runs in **hosted mode**:

- every visitor brings their own API key (the server's environment keys are never used);
- Claude Code, Ollama and custom server URLs are disabled, so the server can't be pointed at internal
  addresses;
- per-IP rate limits and request size caps; `/api/health` for health checks.

First deploy (Railway CLI 5.x):

```bash
railway login
railway init --name diagram-studio
railway add --service diagram-studio
railway up --service diagram-studio
railway domain --port 8080 --service diagram-studio    # public *.up.railway.app URL
```

Later updates: `railway up --service diagram-studio` (add `--detach` to skip the build logs).
Custom domain: service **Settings → Networking** in the Railway dashboard, then a CNAME at your DNS.

The Dockerfile already sets hosted mode, port 8080 and Python; `railway.json` sets the health check.
Optionally link visitors to the desktop app:

```bash
railway variable set DESKTOP_DOWNLOAD_URL=https://github.com/OWNER/diagram-studio/releases/latest
```

Don't set `ANTHROPIC_API_KEY` or other provider keys on the hosted service.

## Features

| Feature | How |
|---|---|
| Conversation first | Greetings and questions get a chat reply; vague requests get up to three specific questions. Only real drawing requests touch the canvas. |
| Prompt → diagram | Type or pick a preset. The diagram draws live on the canvas. |
| Refine | Chat: "highlight the cache", "split into overview + detail". Every answer is a new version. |
| Edit text by hand | **Edit text**, then double-click any label on the canvas. Saved as a new version. |
| Import | **Import** or drag a file in. draw.io / Mermaid / Excalidraw / PlantUML are parsed by the skill's extractors and redrawn; SVG/HTML load as-is; images are read by the model and redrawn. |
| Project → system design | **Codebase** → folder or .zip is packed in the browser into a **project map** (tree + manifests, infra, README, schemas; never source code; secrets skipped and redacted). **Save .md** downloads it to review. Or upload a **.md**: a project map, README or ARCHITECTURE file is analyzed on its own; a `SYSTEM_MODEL.md` loads with **no AI call**. The `codebase-diagram` skill writes a System Model and offers one-click diagrams. |
| Export | SVG (fonts embedded), PNG 3×, vector PDF, HTML. |

### Providers

| Provider | Where | Key | Notes |
|---|---|---|---|
| Claude Code (your subscription) | desktop, local | none | Uses the signed-in Claude Code CLI. |
| Anthropic (Claude) | all | console.anthropic.com | Best adherence to the design system. |
| OpenAI | all | platform.openai.com | Any chat model your key has. |
| Google Gemini | all | aistudio.google.com | Gemini's OpenAI-compatible endpoint. |
| OpenRouter | all | openrouter.ai | Open-source and hosted models (Llama, Qwen, DeepSeek, Mistral…). |
| Ollama | desktop, local | none | Local models, e.g. `ollama pull qwen2.5-coder:14b`. |
| Custom | desktop, local | optional | Any OpenAI-compatible URL (LM Studio, vLLM, Groq…). |

## Skills

Both skills are standard Agent Skills and work in Claude Code directly:

```bash
ln -s "$PWD/skills/diagram-design"   ~/.claude/skills/diagram-design
ln -s "$PWD/skills/codebase-diagram" ~/.claude/skills/codebase-diagram
# then, in any project: "write the system model for this codebase" → docs/SYSTEM_MODEL.md
```

`skills/diagram-design` is a copy of the upstream skill (see `skills/diagram-design/SOURCE.txt`).
Pull upstream improvements with:

```bash
npm run update-skill           # latest upstream main
npm run update-skill -- v2.7   # a specific tag or commit
git diff --stat skills/diagram-design
```

## How it works

```
Browser (public/)                     Server (lib/app.js)                          AI provider
prompt + current diagram ── POST ──▶  build prompt (+ paper rules, imports,  ── ▶  Claude API (read_skill_file tool)
live canvas ◀── SSE text/status ──    system model)                                 Claude Code CLI (Read tool)
                                      run self_check.py + verify_geometry.py        OpenAI-compatible (references inlined)
history in IndexedDB ◀── done ──      one automatic repair pass on findings
```

## Files

```
server.js                  CLI entry (local / hosted)
electron/main.js           Desktop app: starts the same server in desktop mode, opens a window
lib/app.js                 HTTP app, modes, rate limits, localhost guard
lib/mode.js                hosted / local / desktop
lib/providers.js           Provider list and per-mode availability
lib/drivers/               claude.js (API), claude-code.js (subscription CLI), openai.js (OpenAI-compatible)
lib/generate.js            Prompt assembly, provider dispatch, validate-and-repair
lib/analyze.js             Project map / Markdown → System Model
lib/imports.js             draw.io / Mermaid / Excalidraw / PlantUML → digest
lib/validate.js, python.js Skill checks; finds Python on every OS
lib/skill.js               Loads the skill, system prompt, file tool, paper-mode rules
public/                    The UI (index.html, app.js, styles.css, exporters.js, store.js, codebase.js, logos)
skills/diagram-design/     Bundled upstream skill (MIT)
skills/codebase-diagram/   Project → System Model skill
scripts/update-skill.mjs   Refresh the bundled skill from upstream
scripts/install-linux.sh   Install / update / uninstall the desktop app for the current Linux user
build/icon.svg|png, icons/ App icon and Linux icon sizes
Dockerfile, railway.json   Website deployment
.github/workflows/         Desktop installer builds
```

## License

MIT, see [LICENSE](LICENSE). `skills/diagram-design` is © Cathryn Lavery, MIT
([upstream](https://github.com/cathrynlavery/diagram-design)); its license ships in that folder.
