// Driver for every OpenAI-compatible provider (OpenAI, Gemini, OpenRouter, Ollama, custom).
// These models don't get the file-reading tool (tool support varies widely, especially for local
// models). Instead a small routing call picks the reference files, which are inlined up front.
import OpenAI from "openai";

function client(provider, apiKey) {
  if (provider.needsKey && !apiKey) {
    throw Object.assign(new Error(`Add your ${provider.label} API key in Settings.`), { friendly: true });
  }
  return new OpenAI({
    apiKey: apiKey || "not-needed",
    baseURL: provider.baseURL,
    defaultHeaders: provider.headers,
    maxRetries: 2,
    timeout: 10 * 60 * 1000,
  });
}

function toContent(parts) {
  if (parts.every((p) => p.type === "text")) return parts.map((p) => p.text).join("\n\n");
  return parts.map((p) =>
    p.type === "image"
      ? { type: "image_url", image_url: { url: `data:${p.media_type};base64,${p.data}` } }
      : { type: "text", text: p.text },
  );
}

/** Short non-streaming call, used to pick reference files. */
export async function openaiComplete({ provider, apiKey, model, system, user }, signal) {
  const res = await client(provider, apiKey).chat.completions.create(
    { model, messages: [{ role: "system", content: system }, { role: "user", content: user }] },
    { signal },
  );
  return res.choices?.[0]?.message?.content ?? "";
}

/** Streaming generation. Returns the full text. */
export async function openaiGenerate({ provider, apiKey, model, system, parts }, send, signal) {
  if (!model) throw Object.assign(new Error("Choose a model for this provider in Settings."), { friendly: true });
  const stream = await client(provider, apiKey).chat.completions.create(
    {
      model,
      stream: true,
      stream_options: provider.id === "ollama" || provider.id === "custom" ? undefined : { include_usage: true },
      messages: [
        { role: "system", content: system },
        { role: "user", content: toContent(parts) },
      ],
    },
    { signal },
  );
  let text = "";
  let usage = { input_tokens: 0, output_tokens: 0 };
  let finish = null;
  for await (const chunk of stream) {
    const choice = chunk.choices?.[0];
    const delta = choice?.delta ?? {};
    // Some providers (DeepSeek, OpenRouter reasoning models) stream reasoning separately.
    const reasoning = delta.reasoning_content ?? delta.reasoning;
    if (typeof reasoning === "string" && reasoning) send("thinking", { delta: reasoning });
    if (delta.content) {
      text += delta.content;
      send("text", { delta: delta.content });
    }
    if (choice?.finish_reason) finish = choice.finish_reason;
    if (chunk.usage) usage = { input_tokens: chunk.usage.prompt_tokens ?? 0, output_tokens: chunk.usage.completion_tokens ?? 0 };
  }
  if (finish === "length") throw Object.assign(new Error("The model ran out of output tokens before finishing. Try a model with a larger output limit."), { friendly: true });
  if (finish === "content_filter") throw Object.assign(new Error("The provider's content filter blocked this response."), { friendly: true });
  return { text, model, usage };
}

export async function listModels(provider, apiKey) {
  const page = await client(provider, apiKey).models.list();
  const ids = [];
  for await (const m of page) ids.push(m.id.replace(/^models\//, ""));
  return ids.sort();
}

export function openaiErrorMessage(err, provider) {
  if (err?.friendly) return err.message;
  const name = provider?.label ?? "Provider";
  if (err instanceof OpenAI.AuthenticationError) return `Invalid ${name} API key. Check it in Settings.`;
  if (err instanceof OpenAI.PermissionDeniedError) return `${name} denied access to this model.`;
  if (err instanceof OpenAI.NotFoundError) return `${name} doesn't know this model. Use "Load models" in Settings to pick one.`;
  if (err instanceof OpenAI.RateLimitError) return `Rate limited by ${name}. Wait a moment and try again.`;
  if (err instanceof OpenAI.APIConnectionError) {
    return provider?.id === "ollama"
      ? "Can't reach Ollama. Start it with `ollama serve` and pull a model (e.g. `ollama pull qwen2.5-coder`)."
      : `Can't reach ${name}. Check the URL and your connection.`;
  }
  if (err instanceof OpenAI.APIError) return `${name} error ${err.status ?? ""}: ${err.message}`;
  if (err instanceof OpenAI.APIUserAbortError) return "Stopped.";
  return null;
}
