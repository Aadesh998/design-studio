// Refreshes skills/diagram-design from the upstream project (MIT, Cathryn Lavery).
//   npm run update-skill              → latest main from GitHub
//   npm run update-skill -- <ref>     → a specific tag or commit
//   SKILL_SRC=/path/to/skill npm run update-skill → copy from a local folder instead
// Review the result with `git diff --stat skills/diagram-design` before committing.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const UPSTREAM = "https://github.com/cathrynlavery/diagram-design.git";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dest = path.join(root, "skills", "diagram-design");
const ref = process.argv[2] || "main";

let repoRoot;
let src;
let tmp;
if (process.env.SKILL_SRC) {
  src = path.resolve(process.env.SKILL_SRC);
  repoRoot = path.resolve(src, "..", "..");
} else {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "diagram-design-"));
  console.log(`Fetching ${UPSTREAM} (${ref})…`);
  execFileSync("git", ["clone", "--quiet", "--filter=blob:none", UPSTREAM, tmp], { stdio: "inherit" });
  execFileSync("git", ["-C", tmp, "checkout", "--quiet", ref], { stdio: "inherit" });
  repoRoot = tmp;
  src = path.join(tmp, "skills", "diagram-design");
}

if (!fs.existsSync(path.join(src, "SKILL.md"))) {
  console.error(`No SKILL.md in ${src}`);
  process.exit(1);
}

let commit = "unknown";
try { commit = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { /* not git */ }

fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(src, dest, { recursive: true, filter: (p) => !p.split(path.sep).includes("__pycache__") });
for (const f of ["LICENSE", "THIRD_PARTY_LICENSES.md"]) {
  if (fs.existsSync(path.join(repoRoot, f))) fs.copyFileSync(path.join(repoRoot, f), path.join(dest, f));
}
fs.writeFileSync(
  path.join(dest, "SOURCE.txt"),
  `Copied from https://github.com/cathrynlavery/diagram-design @ ${commit} (MIT, (c) Cathryn Lavery).\nUpdate with: npm run update-skill\n`,
);
if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
console.log(`skills/diagram-design updated to ${commit.slice(0, 7)}. Review: git diff --stat skills/diagram-design`);
