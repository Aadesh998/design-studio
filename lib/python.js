// Finds a Python 3 interpreter for the skill's validators and import extractors.
// Linux/macOS usually have `python3`; Windows has `python` or the `py -3` launcher.
import { spawnSync } from "node:child_process";

let cached;

export function pythonCommand() {
  if (cached !== undefined) return cached;
  const candidates = process.env.PYTHON
    ? [[process.env.PYTHON]]
    : process.platform === "win32"
      ? [["py", "-3"], ["python"], ["python3"]]
      : [["python3"], ["python"]];
  for (const [cmd, ...pre] of candidates) {
    const r = spawnSync(cmd, [...pre, "-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8", timeout: 5000, windowsHide: true });
    if (r.status === 0 && r.stdout.trim() === "3") return (cached = { cmd, pre });
  }
  return (cached = null);
}

export const PYTHON_MISSING =
  "Python 3 was not found, so diagram import is unavailable. Install it from python.org (Windows: tick “Add to PATH”) and restart.";
