// Claude driver: streaming Messages API with the read_skill_file tool loop.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { TOOLS, readSkillFile } from "../skill.js";

const MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);
const MAX_TURNS = 10;
const MAX_FILE_READS = 6;
const ReadInput = z.object({ path: z.string().min(1) }).strict();

function toBlocks(parts) {
  return parts.map((p) =>
    p.type === "image"
      ? { type: "image", source: { type: "base64", media_type: p.media_type, data: p.data } }
      : { type: "text", text: p.text, ...(p.cache ? { cache_control: { type: "ephemeral" } } : {}) },
  );
}

/**
 * @param {{system: string, parts: object[], useTools: boolean, model: string, effort: string, apiKey?: string, maxTokens?: number}} opts
 * @returns {Promise<{text: string, model: string, usage: object}>}
 */
export async function claudeGenerate(opts, send, signal) {
  const model = MODELS.has(opts.model) ? opts.model : "claude-opus-5-5";
  const client = opts.apiKey ? new Anthropic({ apiKey: opts.apiKey }) : new Anthropic();
  const messages = [{ role: "user", content: toBlocks(opts.parts) }];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 };
  let fileReads = 0;
  let retries = 0;

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const stream = client.beta.messages.stream(
      {
        model,
        max_tokens: opts.maxTokens ?? 64000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive", display: "summarized" },
        output_config: { effort: opts.effort },
        cache_control: { type: "ephemeral" },
        system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }],
        ...(opts.useTools ? { tools: TOOLS } : {}),
        messages,
      },
      { signal },
    );

    let message;
    try {
      for await (const event of stream) {
        if (event.type === "content_block_delta") {
          if (event.delta.type === "text_delta") send("text", { delta: event.delta.text });
          else if (event.delta.type === "thinking_delta") send("thinking", { delta: event.delta.thinking });
        }
      }
      message = await stream.finalMessage();
      retries = 0;
    } catch (err) {
      // API errors and aborts go to the caller; unparseable tool input or a dropped connection is retried.
      if (err instanceof Anthropic.APIError || signal.aborted || retries++ >= 2) throw err;
      send("status", { message: "Connection hiccup, retrying…" });
      send("reset", {});
      continue;
    }

    usage.input_tokens += (message.usage.input_tokens ?? 0) + (message.usage.cache_creation_input_tokens ?? 0);
    usage.output_tokens += message.usage.output_tokens ?? 0;
    usage.cache_read_input_tokens += message.usage.cache_read_input_tokens ?? 0;

    if (message.stop_reason === "refusal") throw new Error("The model declined this request. Try rephrasing it.");
    if (message.stop_reason === "max_tokens") throw new Error("The output was too long to finish. Ask for something smaller.");
    if (message.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: message.content });
      continue;
    }

    const toolUses = message.content.filter((b) => b.type === "tool_use");
    if (message.stop_reason === "tool_use" && toolUses.length) {
      messages.push({ role: "assistant", content: message.content });
      messages.push({
        role: "user",
        content: toolUses.map((block) => {
          const parsed = ReadInput.safeParse(block.input);
          if (!parsed.success) {
            return { type: "tool_result", tool_use_id: block.id, is_error: true, content: JSON.stringify({ INVALID_JSON: JSON.stringify(block.input) }) };
          }
          if (++fileReads > MAX_FILE_READS) {
            return { type: "tool_result", tool_use_id: block.id, is_error: true, content: "File-read limit reached. Draw the diagram now with what you have." };
          }
          send("status", { message: `Reading ${parsed.data.path}` });
          try {
            return { type: "tool_result", tool_use_id: block.id, content: readSkillFile(parsed.data.path) };
          } catch (e) {
            return { type: "tool_result", tool_use_id: block.id, is_error: true, content: e.message };
          }
        }),
      });
      continue;
    }

    const text = message.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    return { text, model: message.model, usage };
  }
  throw new Error("Generation took too many steps. Try a simpler request.");
}

export function claudeErrorMessage(err) {
  if (err instanceof Anthropic.AuthenticationError) return "Invalid or missing Anthropic API key. Add it in Settings.";
  if (err instanceof Anthropic.PermissionDeniedError) return "This Anthropic key can't use the selected model.";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by Anthropic. Wait a moment and try again.";
  if (err instanceof Anthropic.BadRequestError) return `Request rejected: ${err.message}`;
  if (err instanceof Anthropic.APIError) return `Anthropic API error ${err.status ?? ""}: ${err.message}`;
  if (err instanceof Anthropic.APIUserAbortError) return "Stopped.";
  if (/Could not resolve authentication/i.test(String(err?.message))) return "No Anthropic API key found. Add it in Settings.";
  return null;
}
