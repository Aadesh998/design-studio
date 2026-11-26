// How this server is running. Decides which providers exist and how strict requests are.
//   hosted  - public website (Railway). Every visitor brings their own API key. No local providers.
//   local   - `npm start` on your own machine (default).
//   desktop - inside the Electron app.
export const MODE = ["hosted", "local", "desktop"].includes(process.env.DS_MODE) ? process.env.DS_MODE : "local";
export const HOSTED = MODE === "hosted";

// Providers that touch the machine the server runs on. On a public server they would let any
// visitor reach internal addresses (custom/ollama URLs) or the operator's Claude login (claude-code).
export const LOCAL_ONLY_PROVIDERS = new Set(["claude-code", "ollama", "custom"]);
