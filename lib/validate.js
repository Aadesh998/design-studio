// Runs the skill's own stdlib-only validators on a generated diagram.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SKILL_DIR } from "./skill.js";
import { pythonCommand } from "./python.js";

function run(script, file) {
  const py = pythonCommand();
  // Without Python the checks are skipped rather than failing the diagram.
  if (!py) return Promise.resolve({ ok: true, skipped: true, output: `Python 3 not found; skipped ${script}` });
  return new Promise((resolve) => {
    execFile(
      py.cmd,
      [...py.pre, "-I", path.join(SKILL_DIR, "scripts", script), file],
      { timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err && err.code === "ENOENT") {
          resolve({ ok: true, skipped: true, output: `Python not found; skipped ${script}` });
          return;
        }
        const output = `${stdout}${stderr}`.replaceAll(file, "diagram.html").trim();
        resolve({ ok: !err, output });
      },
    );
  });
}

export async function validateHtml(html) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "diagram-studio-"));
  const file = path.join(dir, "diagram.html");
  try {
    await fs.writeFile(file, html, "utf8");
    const [self, geom] = await Promise.all([
      run("self_check.py", file),
      run("verify_geometry.py", file),
    ]);
    const findings = [self, geom].filter((r) => !r.ok).map((r) => r.output);
    return { ok: findings.length === 0, findings };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
