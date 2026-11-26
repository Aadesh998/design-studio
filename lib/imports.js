// Turns an uploaded diagram file into the skill's normalized digest (nodes, edges, containers)
// using the skill's own stdlib extractors. The digest is what Claude redraws from.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SKILL_DIR } from "./skill.js";
import { pythonCommand, PYTHON_MISSING } from "./python.js";

// format -> extractor script; detection is by extension first, then by content for .md/.xml/.txt
const EXTRACTORS = {
  drawio: "drawio_extract.py",
  mermaid: "mermaid_extract.py",
  excalidraw: "excalidraw_extract.py",
  plantuml: "plantuml_extract.py",
};

export function detectFormat(filename, text) {
  const name = filename.toLowerCase();
  if (/\.drawio(\.(xml|svg|png))?$/.test(name) || (name.endsWith(".xml") && /<mxfile|<mxGraphModel/.test(text))) return "drawio";
  if (/\.excalidraw(\.json)?$/.test(name) || (name.endsWith(".json") && /"type"\s*:\s*"excalidraw"/.test(text))) return "excalidraw";
  if (/\.(mmd|mermaid)$/.test(name)) return "mermaid";
  if (/\.(puml|plantuml|pu|iuml)$/.test(name)) return "plantuml";
  if (/\.(md|markdown|txt)$/.test(name)) {
    if (/```\s*mermaid/.test(text)) return "mermaid";
    if (/```\s*(plantuml|puml)/.test(text) || /@startuml/.test(text)) return "plantuml";
    if (/^\s*(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|quadrantChart)\b/m.test(text)) return "mermaid";
  }
  return null;
}

export async function extractDiagram(filename, base64) {
  const buf = Buffer.from(base64, "base64");
  if (buf.length > 5 * 1024 * 1024) throw new Error("File is larger than 5 MB.");
  const text = buf.toString("utf8");
  const format = detectFormat(filename, text);
  if (!format) {
    throw new Error("Unsupported file. Import draw.io, Mermaid, Excalidraw, PlantUML, SVG, HTML or an image.");
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "diagram-import-"));
  // Keep only a safe basename with the original extension so the extractor can sniff it.
  const safe = path.basename(filename).replace(/[^\w.-]/g, "_") || "import";
  const file = path.join(dir, safe);
  try {
    await fs.writeFile(file, buf);
    const digest = await new Promise((resolve, reject) => {
      const py = pythonCommand();
      if (!py) return reject(new Error(PYTHON_MISSING));
      const args = [...py.pre, "-I", path.join(SKILL_DIR, "scripts", EXTRACTORS[format]), file, "--max-rows", "60"];
      if (format === "drawio") args.push("--page", "all");
      execFile(py.cmd, args, { timeout: 30_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
        if (err) reject(new Error(`Could not read this ${format} file: ${(stderr || err.message).trim().split("\n").at(-1)}`));
        else resolve(stdout.replaceAll(file, safe));
      });
    });
    return { format, digest };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
