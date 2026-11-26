// AI providers. Claude uses the Anthropic SDK; everything else speaks the OpenAI-compatible
// Chat Completions API, so one driver covers OpenAI, Gemini, OpenRouter, Ollama and custom servers.
export const PROVIDERS = {
  anthropic: {
    label: "Anthropic (Claude)",
    kind: "anthropic",
    needsKey: true,
    models: ["claude-opus-5-5", "claude-sonnet-5-5"],
  },
  openai: {
    label: "OpenAI (ChatGPT models)",
    kind: "openai",
    baseURL: "https://api.openai.com/v1",
    needsKey: true,
  },
  gemini: {
    label: "Google Gemini",
    kind: "openai",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    needsKey: true,
  },
  openrouter: {
    label: "OpenRouter (open-source & hosted models)",
    kind: "openai",
    baseURL: "https://openrouter.ai/api/v1",
    needsKey: true,
    headers: { "HTTP-Referer": "http://localhost", "X-Title": "Diagram Studio" },
  },
  ollama: {
    label: "Ollama (local open-source models)",
    kind: "openai",
    baseURL: "http://127.0.0.1:11434/v1",
    needsKey: false,
  },
  custom: {
    label: "Custom OpenAI-compatible server",
    kind: "openai",
    baseURL: null, // supplied by the user (vLLM, LM Studio, Together, Groq, DeepSeek…)
    needsKey: false,
  },
};

export function resolveProvider({ provider, baseURL }) {
  const p = PROVIDERS[provider] ?? PROVIDERS.anthropic;
  const id = PROVIDERS[provider] ? provider : "anthropic";
  let url = p.baseURL;
  if (id === "ollama" && baseURL) url = baseURL;
  if (id === "custom") {
    if (!baseURL || !/^https?:\/\//.test(baseURL)) throw new Error("Set the server URL for the custom provider in Settings.");
    url = baseURL;
  }
  return { id, ...p, baseURL: url };
}
