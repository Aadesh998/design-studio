// CLI entry: `npm start` (local) or the hosted website (DS_MODE=hosted, e.g. on Railway).
import { startServer } from "./lib/app.js";
import { HOSTED } from "./lib/mode.js";

const port = Number(process.env.PORT || 5173);
// Localhost unless hosted: API keys and the local Claude Code login pass through this server.
const host = process.env.HOST || (HOSTED ? "0.0.0.0" : "127.0.0.1");

startServer({ port, host }).catch((err) => {
  console.error(err.code === "EADDRINUSE" ? `Port ${port} is already in use. Set PORT to another number.` : err);
  process.exit(1);
});
