import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generate } from "./lib/generate.js";
import { analyze } from "./lib/analyze.js";
import { extractDiagram } from "./lib/imports.js";
import { SKILL_DIR } from "./lib/skill.js";
import { PROVIDERS, resolveProvider } from "./lib/providers.js";
import { claudeErrorMessage } from "./lib/drivers/claude.js";
import { listModels, openaiErrorMessage } from "./lib/drivers/openai.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 5173);
// Localhost by default: API keys pass through this server.
const HOST = process.env.HOST || "127.0.0.1";

app.use(express.json({ limit: "12mb" }));
app.use(express.static(path.join(here, "public")));

function friendlyError(err, providerId) {
  const provider = PROVIDERS[providerId] ? { id: providerId, ...PROVIDERS[providerId] } : null;
  return (
    claudeErrorMessage(err) ??
    openaiErrorMessage(err, provider) ??
    (err?.name === "AbortError" ? "Stopped." : err?.message || "Something went wrong.")
  );
}

// Common request fields for the model-calling endpoints.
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

// Server-Sent Events wrapper shared by /api/generate and /api/analyze.
function sse(handler) {
  return async (req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    try {
      await handler(req, send, controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) {
        console.error(`[${req.path}]`, err?.status ?? "", err?.message);
        send("error", { message: friendlyError(err, req.body?.provider) });
      }
    } finally {
      res.end();
    }
  };
}

app.get("/api/providers", (_req, res) => {
  res.json(Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, needsKey: p.needsKey, models: p.models ?? [], baseURL: p.baseURL })));
});

app.post("/api/models", async (req, res) => {
  const f = providerFields(req);
  try {
    const provider = resolveProvider(f);
    if (provider.kind === "anthropic") return res.json({ models: provider.models });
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
        prompt: b.prompt.trim(),
        priorPrompts: Array.isArray(b.priorPrompts) ? b.priorPrompts.filter((p) => typeof p === "string").slice(-10) : [],
        currentHtml: typeof b.currentHtml === "string" ? b.currentHtml : "",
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

app.listen(PORT, HOST, () => {
  console.log(`Diagram Studio → http://${HOST}:${PORT}`);
  console.log(`Using skill at ${SKILL_DIR}`);
});
