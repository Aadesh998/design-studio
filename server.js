import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { generate } from "./lib/generate.js";
import { SKILL_DIR } from "./lib/skill.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 5173);
// Localhost by default: API keys pass through this server.
const HOST = process.env.HOST || "127.0.0.1";

app.use(express.json({ limit: "4mb" }));
app.use(express.static(path.join(here, "public")));

function friendlyError(err) {
  if (err instanceof Anthropic.AuthenticationError) return "Invalid or missing API key. Add your Anthropic key in Settings.";
  if (err instanceof Anthropic.PermissionDeniedError) return "This API key can't use the selected model.";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by the API. Wait a moment and try again.";
  if (err instanceof Anthropic.BadRequestError) return `Request rejected: ${err.message}`;
  if (err instanceof Anthropic.APIError) return `API error ${err.status ?? ""}: ${err.message}`;
  if (err?.name === "AbortError" || err instanceof Anthropic.APIUserAbortError) return "Stopped.";
  if (/credential|api key|apiKey/i.test(String(err?.message))) {
    return "No API key found. Add your Anthropic key in Settings.";
  }
  return err?.message || "Something went wrong.";
}

app.post("/api/generate", async (req, res) => {
  const { prompt, priorPrompts, currentHtml, research, model, effort } = req.body ?? {};
  if (typeof prompt !== "string" || !prompt.trim()) {
    res.status(400).json({ error: "Prompt is required." });
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  const controller = new AbortController();
  res.on("close", () => controller.abort());

  try {
    await generate(
      {
        prompt: prompt.trim(),
        priorPrompts: Array.isArray(priorPrompts) ? priorPrompts.filter((p) => typeof p === "string").slice(-10) : [],
        currentHtml: typeof currentHtml === "string" ? currentHtml : "",
        research: Boolean(research),
        model,
        effort,
        apiKey: req.get("x-api-key") || undefined,
      },
      send,
      controller.signal,
    );
  } catch (err) {
    if (!controller.signal.aborted) {
      console.error("[generate]", err?.status ?? "", err?.message);
      send("error", { message: friendlyError(err) });
    }
  } finally {
    res.end();
  }
});

app.listen(PORT, HOST, () => {
  console.log(`Diagram Studio → http://${HOST}:${PORT}`);
  console.log(`Using skill at ${SKILL_DIR}`);
});
