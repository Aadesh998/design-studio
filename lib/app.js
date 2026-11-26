// The HTTP app shared by the website (hosted), `npm start` (local) and the desktop app.
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generate } from "./generate.js";
import { analyze } from "./analyze.js";
import { extractDiagram } from "./imports.js";
import { SKILL_DIR } from "./skill.js";
import { MODE, HOSTED } from "./mode.js";
import { PROVIDERS, availableProviders, resolveProvider } from "./providers.js";
import { claudeErrorMessage } from "./drivers/claude.js";
import { listModels, openaiErrorMessage } from "./drivers/openai.js";
import { findClaudeCode } from "./drivers/claude-code.js";
import { pythonCommand } from "./python.js";

const here = path.dirname(fileURLToPath(import.meta.url));

function friendlyError(err, providerId) {
  if (err?.friendly) return err.message;
  const provider = PROVIDERS[providerId] ? { id: providerId, ...PROVIDERS[providerId] } : null;
  return (
    claudeErrorMessage(err) ??
    openaiErrorMessage(err, provider) ??
    (err?.name === "AbortError" ? "Stopped." : err?.message || "Something went wrong.")
  );
}

function providerFields(req) {
  const b = req.body ?? {};
  return {
    provider: typeof b.provider === "string" ? b.provider : "anthropic",
    baseURL: typeof b.baseURL === "string" ? b.baseURL.trim() : "",
    model: typeof b.model === "string" ? b.model.trim() : "",
    effort: b.effort,
    apiKey: req.get("x-api-key") || undefined,
  };
}

function sse(handler) {
  return async (req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    // Keep proxies (Railway, nginx) from closing a long, quiet stream.
    const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
    try {
      await handler(req, send, controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) {
        console.error(`[${req.path}]`, err?.status ?? "", err?.message);
        send("error", { message: friendlyError(err, req.body?.provider) });
      }
    } finally {
      clearInterval(ping);
      res.end();
    }
  };
}

// Fixed-window limiter per client IP; only used on the public site.
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => hits.clear(), windowMs).unref();
  return (req, res, next) => {
    const n = (hits.get(req.ip) ?? 0) + 1;
    hits.set(req.ip, n);
    if (n > max) return res.status(429).json({ error: "Too many requests. Please wait a few minutes and try again." });
    next();
  };
}

// On localhost, only accept requests from this app's own page. This stops other websites open in the
// same browser (and DNS-rebinding tricks) from driving the local server, e.g. to spend the user's subscription.
function localOnlyGuard(getPort) {
  return (req, res, next) => {
    const port = getPort();
    const allowed = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
    if (!allowed.has(req.get("host") ?? "")) return res.status(403).send("Forbidden host");
    const origin = req.get("origin");
    if (origin && !allowed.has(origin.replace(/^https?:\/\//, ""))) return res.status(403).json({ error: "Forbidden origin" });
    next();
  };
}

export function createApp({ getPort = () => 0 } = {}) {
  const app = express();
  app.disable("x-powered-by");
  if (HOSTED) app.set("trust proxy", 1);
  else app.use(localOnlyGuard(getPort));

  app.use((_req, res, next) => {
    res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" });
    next();
  });
  app.use(express.json({ limit: HOSTED ? "8mb" : "12mb" }));
  app.use(express.static(path.join(here, "..", "public")));

  if (HOSTED) {
    app.use(["/api/generate", "/api/analyze"], rateLimit({ windowMs: 10 * 60_000, max: 30 }));
    app.use(["/api/models", "/api/extract"], rateLimit({ windowMs: 10 * 60_000, max: 60 }));
  }

  app.get("/api/health", (_req, res) => res.json({ ok: true, mode: MODE }));

  app.get("/api/providers", (_req, res) => {
    res.json({
      mode: MODE,
      python: Boolean(pythonCommand()),
      desktopUrl: /^https:\/\//.test(process.env.DESKTOP_DOWNLOAD_URL ?? "") ? process.env.DESKTOP_DOWNLOAD_URL : null,
      providers: availableProviders().map(([id, p]) => ({ id, label: p.label, needsKey: p.needsKey, models: p.models ?? [], baseURL: p.baseURL })),
    });
  });

  app.get("/api/claude-code/status", (req, res) => {
    if (HOSTED) return res.status(404).end();
    const cli = findClaudeCode({ refresh: req.query.refresh === "1" });
    res.json(cli ? { installed: true, version: cli.version } : { installed: false });
  });

  app.post("/api/models", async (req, res) => {
    const f = providerFields(req);
    try {
      const provider = resolveProvider(f);
      if (provider.kind !== "openai") return res.json({ models: provider.models });
      res.json({ models: await listModels(provider, f.apiKey) });
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, f.provider) });
    }
  });

  app.post(
    "/api/generate",
    sse(async (req, send, signal) => {
      const b = req.body ?? {};
      if (typeof b.prompt !== "string" || !b.prompt.trim()) throw new Error("Prompt is required.");
      const a = b.attachment;
      const attachment =
        a?.kind === "import" && typeof a.digest === "string"
          ? { kind: "import", format: String(a.format), filename: String(a.filename ?? ""), digest: a.digest.slice(0, 200_000) }
          : a?.kind === "image" && /^image\/(png|jpeg|gif|webp)$/.test(a.media_type) && typeof a.data === "string"
            ? { kind: "image", media_type: a.media_type, data: a.data, filename: String(a.filename ?? "") }
            : null;
      const codebase =
        b.codebase && typeof b.codebase.model === "string"
          ? { model: b.codebase.model.slice(0, 60_000), tree: String(b.codebase.tree ?? "").slice(0, 20_000) }
          : null;
      await generate(
        {
          ...providerFields(req),
          prompt: b.prompt.trim().slice(0, 20_000),
          history: Array.isArray(b.history)
            ? b.history
                .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string")
                .slice(-12)
                .map((m) => ({ role: m.role, text: m.text.slice(0, 4000) }))
            : [],
          currentHtml: typeof b.currentHtml === "string" ? b.currentHtml.slice(0, 400_000) : "",
          research: Boolean(b.research),
          attachment,
          codebase,
        },
        send,
        signal,
      );
    }),
  );

  app.post(
    "/api/analyze",
    sse(async (req, send, signal) => {
      const b = req.body ?? {};
      if (!b.bundle || !Array.isArray(b.bundle.files)) throw new Error("No codebase was uploaded.");
      await analyze({ ...providerFields(req), bundle: b.bundle, focus: typeof b.focus === "string" ? b.focus.slice(0, 2000) : "" }, send, signal);
    }),
  );

  app.post("/api/extract", async (req, res) => {
    const { filename, data } = req.body ?? {};
    if (typeof filename !== "string" || typeof data !== "string") return res.status(400).json({ error: "filename and data are required." });
    try {
      res.json(await extractDiagram(filename, data));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  return app;
}

/** Start listening. Resolves with the actual port (useful with port 0). */
export function startServer({ port = 5173, host = "127.0.0.1" } = {}) {
  let actualPort = port;
  const app = createApp({ getPort: () => actualPort });
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => {
      actualPort = server.address().port;
      console.log(`Diagram Studio (${MODE}) → http://${host === "0.0.0.0" ? "localhost" : host}:${actualPort}`);
      console.log(`Using skill at ${SKILL_DIR}`);
      resolve({ server, port: actualPort });
    });
    server.on("error", reject);
  });
}
