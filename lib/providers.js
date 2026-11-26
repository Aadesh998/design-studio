import { HOSTED, LOCAL_ONLY_PROVIDERS } from "./mode.js";

// AI providers. Claude uses the Anthropic SDK; everything else speaks the OpenAI-compatible
// Chat Completions API, so one driver covers OpenAI, Gemini, OpenRouter, Ollama and custom servers.
export const PROVIDERS = {
  "claude-code": {
    label: "Claude Code (your subscription)",
    kind: "claude-code",
    needsKey: false,
    models: ["opus", "sonnet", "haiku"],
  },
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

export function availableProviders() {
  return Object.entries(PROVIDERS).filter(([id]) => !(HOSTED && LOCAL_ONLY_PROVIDERS.has(id)));
}

export function resolveProvider({ provider, baseURL, apiKey }) {
  if (HOSTED && LOCAL_ONLY_PROVIDERS.has(provider)) {
    throw Object.assign(new Error("This provider is only available in the desktop app or when you run Diagram Studio on your own computer."), { friendly: true });
  }
  const p = PROVIDERS[provider] ?? PROVIDERS.anthropic;
  const id = PROVIDERS[provider] ? provider : "anthropic";
  // On the public site the server's own keys are never used: each visitor brings theirs.
  if (HOSTED && p.needsKey && !apiKey) {
    throw Object.assign(new Error(`Add your ${p.label} API key in Settings. Keys stay in your browser and are only sent with your own requests.`), { friendly: true });
  }
  let url = p.baseURL;
  if (id === "ollama" && baseURL) url = baseURL;
  if (id === "custom") {
    if (!baseURL || !/^https?:\/\//.test(baseURL)) throw new Error("Set the server URL for the custom provider in Settings.");
    url = baseURL;
  }
  return { id, ...p, baseURL: url };
}
