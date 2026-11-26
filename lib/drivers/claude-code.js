// "Claude Code (your subscription)" driver for the desktop app and local runs.
//
// It runs the user's own, unmodified, locally installed Claude Code CLI in headless mode
// (`claude -p`). The user signs in to Claude Code themselves; this app never sees, stores or
// forwards their credentials. Usage counts against that user's own Claude plan.
// It is never offered on the hosted website (see lib/mode.js).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const MODELS = new Set(["opus", "sonnet", "haiku"]);
const TIMEOUT_MS = 15 * 60 * 1000;

function candidatePaths() {
  const home = os.homedir();
  const list = [process.env.CLAUDE_CODE_PATH];
  if (process.platform === "win32") {
    list.push(
      path.join(home, ".local", "bin", "claude.exe"),
      path.join(process.env.APPDATA ?? "", "npm", "claude.cmd"),
      "claude.exe",
      "claude.cmd",
      "claude",
    );
  } else {
    list.push(
      path.join(home, ".local", "bin", "claude"),
      path.join(home, ".claude", "local", "claude"),
      "/opt/homebrew/bin/claude",
      "/usr/local/bin/claude",
      "claude",
    );
  }
  return list.filter(Boolean);
}

let cached;
/** @returns {{path: string, version: string} | null} */
export function findClaudeCode({ refresh = false } = {}) {
  if (cached !== undefined && !refresh) return cached;
  for (const p of candidatePaths()) {
    if (path.isAbsolute(p) && !existsSync(p)) continue;
    const r = spawnSync(p, ["--version"], { encoding: "utf8", timeout: 10_000, windowsHide: true, shell: p.endsWith(".cmd") });
    if (r.status === 0 && /Claude Code/i.test(r.stdout)) return (cached = { path: p, version: r.stdout.trim() });
  }
  return (cached = null);
}

// Quote for cmd.exe when the CLI is an npm .cmd shim (needs shell:true on Windows).
const winQuote = (a) => (a === "" ? '""' : /[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

/**
 * @param {{system: string, prompt: string, model?: string, readDirs?: string[], cwd?: string}} opts
 *   readDirs: directories the model may read with the Read tool (skill folder, temp image folder).
 * @returns {Promise<{text: string, model: string, usage: object}>}
 */
export async function claudeCodeGenerate(opts, send, signal) {
  const cli = findClaudeCode();
  if (!cli) {
    throw Object.assign(
      new Error("Claude Code isn't installed. Install it from claude.com/claude-code, run `claude` once in a terminal to sign in, then try again."),
      { friendly: true },
    );
  }
  const model = MODELS.has(opts.model) ? opts.model : "opus";
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "diagram-studio-cc-"));
  const systemFile = path.join(tmp, "system.md");
  await fs.writeFile(systemFile, opts.system, "utf8");

  const readDirs = opts.readDirs ?? [];
  const args = [
    "-p",
    "--output-format", "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--no-session-persistence",
    "--model", model,
    "--system-prompt-file", systemFile,
    // Only the Read tool, pre-approved, and only for the folders we pass. No shell, no edits, no web.
    "--tools", readDirs.length ? "Read" : "",
    ...(readDirs.length ? ["--allowedTools", "Read"] : []),
    "--permission-prompts", "none",
    // Don't load the user's own settings, hooks, plugins or MCP servers into this run.
    "--setting-sources", "",
    "--strict-mcp-config",
    ...readDirs.flatMap((d) => ["--add-dir", d]),
  ];

  // Make sure the subscription login is used, not an API key that happens to be in the environment.
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;

  const isCmd = cli.path.endsWith(".cmd");
  const child = spawn(cli.path, isCmd ? args.map(winQuote) : args, {
    cwd: opts.cwd ?? readDirs[0] ?? tmp,
    env,
    windowsHide: true,
    shell: isCmd,
    stdio: ["pipe", "pipe", "pipe"],
  });

  const kill = () => { try { child.kill(); } catch { /* already exited */ } };
  signal?.addEventListener("abort", kill, { once: true });
  const timer = setTimeout(kill, TIMEOUT_MS);

  child.stdin.end(opts.prompt);

  let buffer = "";
  let streamed = "";
  let result = null;
  let stderr = "";
  let usedModel = model;
  child.stderr.on("data", (d) => (stderr += d));

  const handle = (line) => {
    if (!line.trim()) return;
    let e;
    try { e = JSON.parse(line); } catch { return; }
    if (e.type === "system" && e.subtype === "init" && e.model) usedModel = e.model;
    else if (e.type === "stream_event") {
      const d = e.event?.delta;
      if (d?.type === "text_delta") { streamed += d.text; send("text", { delta: d.text }); }
      else if (d?.type === "thinking_delta" && d.thinking) send("thinking", { delta: d.thinking });
    } else if (e.type === "assistant") {
      for (const b of e.message?.content ?? []) {
        if (b.type === "tool_use" && b.name === "Read" && b.input?.file_path) {
          send("status", { message: `Reading ${path.basename(b.input.file_path)}` });
        }
      }
    } else if (e.type === "result") result = e;
  };

  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf("\n")) !== -1) {
      handle(buffer.slice(0, i));
      buffer = buffer.slice(i + 1);
    }
  });

  const code = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  }).finally(async () => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", kill);
    await fs.rm(tmp, { recursive: true, force: true });
  });
  if (buffer) handle(buffer);

  if (signal?.aborted) throw Object.assign(new Error("Stopped."), { name: "AbortError" });
  if (!result || result.is_error || result.subtype !== "success") {
    const msg = String(result?.result ?? result?.error ?? stderr ?? "").trim();
    throw Object.assign(new Error(claudeCodeMessage(msg, code)), { friendly: true });
  }
  return {
    text: typeof result.result === "string" && result.result.includes("```") ? result.result : streamed || String(result.result ?? ""),
    model: `${usedModel} · subscription`,
    usage: {
      input_tokens: result.usage?.input_tokens ?? 0,
      output_tokens: result.usage?.output_tokens ?? 0,
      cache_read_input_tokens: result.usage?.cache_read_input_tokens ?? 0,
    },
  };
}

function claudeCodeMessage(msg, code) {
  if (/log ?in|not logged|invalid api key|authenticat|unauthori[sz]ed|oauth/i.test(msg)) {
    return "Claude Code isn't signed in. Open a terminal, run `claude`, and sign in with your Claude account. Then try again.";
  }
  if (/usage limit|rate limit|limit reached|out of (extra )?usage|5-hour|weekly limit/i.test(msg)) {
    return `You've reached your Claude plan's usage limit. ${msg.slice(0, 160)} Wait for it to reset, or switch to an API key in Settings.`;
  }
  if (/max.?turns/i.test(msg)) return "Claude Code stopped before finishing. Try a simpler request.";
  return `Claude Code failed${code ? ` (exit ${code})` : ""}: ${msg.slice(0, 300) || "no output"}`;
}

export const CLAUDE_CODE_MODELS = ["opus", "sonnet", "haiku"];
