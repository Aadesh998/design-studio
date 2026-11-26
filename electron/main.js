// Diagram Studio desktop app (Electron).
// Runs the same server as the website inside the app, bound to 127.0.0.1, in "desktop" mode,
// which adds the "Claude Code (your subscription)" provider.
import { app, BrowserWindow, Menu, dialog, shell } from "electron";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// A fixed port keeps the page origin stable, so projects saved in IndexedDB survive restarts.
const PREFERRED_PORTS = [47821, 47822, 47823, 47824, 47825];

if (!app.requestSingleInstanceLock()) app.quit();

// GUI apps on macOS (and some Linux launchers) don't inherit the terminal PATH, so `claude`
// and `python3` wouldn't be found. Ask the login shell for its PATH and add common install dirs.
function fixPath() {
  const home = os.homedir();
  const extra =
    process.platform === "win32"
      ? [path.join(home, ".local", "bin"), path.join(process.env.APPDATA ?? "", "npm")]
      : [path.join(home, ".local", "bin"), path.join(home, ".claude", "local"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];
  let shellPath = "";
  if (process.platform !== "win32") {
    try {
      const sh = process.env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : "/bin/bash");
      shellPath = execFileSync(sh, ["-ilc", 'printf "__PATH__%s__PATH__" "$PATH"'], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] })
        .match(/__PATH__(.*)__PATH__/)?.[1] ?? "";
    } catch { /* fall back to the defaults below */ }
  }
  const parts = [...shellPath.split(path.delimiter), ...(process.env.PATH ?? "").split(path.delimiter), ...extra].filter(Boolean);
  process.env.PATH = [...new Set(parts)].join(path.delimiter);
}

async function startBackend() {
  process.env.DS_MODE = "desktop";
  // Packaged builds ship the diagram-design skill as an extra resource next to app.asar.
  if (app.isPackaged) process.env.SKILL_DIR = path.join(process.resourcesPath, "diagram-design");
  const { startServer } = await import("../lib/app.js");
  for (const port of [...PREFERRED_PORTS, 0]) {
    try {
      return await startServer({ port, host: "127.0.0.1" });
    } catch (err) {
      if (err.code !== "EADDRINUSE") throw err;
    }
  }
  throw new Error("No free port");
}

let win;
let origin;
async function createWindow() {

  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: "Diagram Studio",
    backgroundColor: "#111111",
    icon: path.join(here, "..", "build", "icon.png"),
    autoHideMenuBar: process.platform !== "darwin",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  // Links to the web open in the user's browser; only our own pages and blob previews stay in-app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("blob:") || url.startsWith(origin)) {
      return { action: "allow", overrideBrowserWindowOptions: { backgroundColor: "#ffffff", autoHideMenuBar: true } };
    }
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(origin)) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });

  await win.loadURL(origin);
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac ? [{ role: "appMenu" }] : []),
    { role: "fileMenu" },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        { label: "Diagram Studio website (conectdesk.si)", click: () => shell.openExternal("https://conectdesk.si") },
        { type: "separator" },
        { label: "Install Claude Code", click: () => shell.openExternal("https://claude.com/claude-code") },
        { label: "Diagram Design (skill)", click: () => shell.openExternal("https://github.com/cathrynlavery/diagram-design") },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.on("second-instance", () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(async () => {
  buildMenu();
  fixPath();
  try {
    // Start the server once; re-opened windows (macOS dock) reuse it and its origin.
    const backend = await startBackend();
    origin = `http://127.0.0.1:${backend.port}`;
  } catch (err) {
    dialog.showErrorBox("Diagram Studio couldn't start", String(err?.message ?? err));
    app.quit();
    return;
  }
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
