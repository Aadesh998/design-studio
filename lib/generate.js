// The generation loop: stream Claude's answer to the browser, serve the skill
// files it asks for, validate the finished HTML, and allow one repair pass.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { TOOLS, RESEARCH_RULES, buildSystem, readSkillFile } from "./skill.js";
import { validateHtml } from "./validate.js";

const SYSTEM = buildSystem();
const MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);
const EFFORTS = new Set(["low", "medium", "high", "xhigh"]);
const MAX_TURNS = 10;
const MAX_FILE_READS = 6;
const ReadInput = z.object({ path: z.string().min(1) }).strict();

export function extractHtml(text) {
  const start = text.lastIndexOf("```html");
  if (start === -1) return null;
  const body = text.slice(start + 7);
  const end = body.lastIndexOf("```");
  return (end === -1 ? body : body.slice(0, end)).trim();
}

export function extractPlan(text) {
  const m = text.match(/^\s*Plan:\s*(.+)$/m);
  return m ? m[1].trim() : "";
}

function buildUserMessage({ prompt, priorPrompts, currentHtml, research }) {
  const parts = [];
  if (research) parts.push(RESEARCH_RULES);
  if (priorPrompts?.length) {
    parts.push(
      `<previous_requests>\n${priorPrompts.map((p, i) => `${i + 1}. ${p}`).join("\n")}\n</previous_requests>`,
    );
  }
  if (currentHtml) {
    parts.push(
      `<current_diagram>\n${currentHtml}\n</current_diagram>\nThis is the diagram on the canvas now. Edit it to satisfy the request.`,
    );
  }
  parts.push(`Request: ${prompt}`);
  return parts.join("\n\n");
}

/**
 * @param {object} input  { prompt, priorPrompts, currentHtml, research, model, effort, apiKey }
 * @param {(event: string, data: object) => void} send
 * @param {AbortSignal} signal
 */
export async function generate(input, send, signal) {
  const model = MODELS.has(input.model) ? input.model : "claude-opus-5-5";
  const effort = EFFORTS.has(input.effort) ? input.effort : "medium";
  // A key typed into the app wins; otherwise the SDK resolves ANTHROPIC_API_KEY or an `ant` profile.
  const client = input.apiKey ? new Anthropic({ apiKey: input.apiKey }) : new Anthropic();

  const messages = [{ role: "user", content: buildUserMessage(input) }];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 };
  let fileReads = 0;
  let repaired = false;
  let jsonRetries = 0;

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const stream = client.beta.messages.stream(
      {
        model,
        max_tokens: 64000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive", display: "summarized" },
        output_config: { effort },
        cache_control: { type: "ephemeral" },
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        tools: TOOLS,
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
      jsonRetries = 0;
    } catch (err) {
      // API errors (auth, rate limit, 5xx after SDK retries) and aborts go to the caller.
      if (err instanceof Anthropic.APIError || signal.aborted || jsonRetries++ >= 2) throw err;
      send("status", { message: "Connection hiccup, retrying…" });
      send("reset", {});
      continue;
    }

    usage.input_tokens += message.usage.input_tokens ?? 0;
    usage.output_tokens += message.usage.output_tokens ?? 0;
    usage.cache_read_input_tokens += message.usage.cache_read_input_tokens ?? 0;

    if (message.stop_reason === "refusal") {
      throw new Error("The model declined this request. Try rephrasing it.");
    }
    if (message.stop_reason === "max_tokens") {
      throw new Error("The diagram was too large to finish. Ask for fewer nodes or split it in two.");
    }
    if (message.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: message.content });
      continue;
    }

    const toolUses = message.content.filter((b) => b.type === "tool_use");
    if (message.stop_reason === "tool_use" && toolUses.length) {
      messages.push({ role: "assistant", content: message.content });
      const results = toolUses.map((block) => {
        const parsed = ReadInput.safeParse(block.input);
        if (!parsed.success) {
          return {
            type: "tool_result",
            tool_use_id: block.id,
            is_error: true,
            content: JSON.stringify({ INVALID_JSON: JSON.stringify(block.input) }),
          };
        }
        if (++fileReads > MAX_FILE_READS) {
          return {
            type: "tool_result",
            tool_use_id: block.id,
            is_error: true,
            content: "File-read limit reached. Draw the diagram now with what you have.",
          };
        }
        send("status", { message: `Reading ${parsed.data.path}` });
        try {
          return { type: "tool_result", tool_use_id: block.id, content: readSkillFile(parsed.data.path) };
        } catch (e) {
          return { type: "tool_result", tool_use_id: block.id, is_error: true, content: e.message };
        }
      });
      messages.push({ role: "user", content: results });
      continue;
    }

    // Final answer.
    const text = message.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const html = extractHtml(text);
    if (!html) throw new Error("The model did not return an HTML diagram. Try again.");

    send("status", { message: "Checking layout and accessibility…" });
    const check = await validateHtml(html);
    if (!check.ok && !repaired) {
      repaired = true;
      send("validation", { ok: false, findings: check.findings, repairing: true });
      send("status", { message: "Fixing validator findings…" });
      send("reset", {});
      messages.push({ role: "assistant", content: message.content });
      messages.push({
        role: "user",
        content:
          "The validators reported these findings on your file:\n\n" +
          check.findings.join("\n\n") +
          "\n\nFix every finding and return the complete corrected file in the same format (Plan line, then one ```html block).",
      });
      continue;
    }

    send("validation", { ok: check.ok, findings: check.findings, repairing: false });
    send("done", { html, plan: extractPlan(text), model: message.model, usage });
    return;
  }
  throw new Error("Generation took too many steps. Try a simpler request.");
}
