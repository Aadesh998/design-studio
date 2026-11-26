// Loads the diagram-design skill from disk and builds the system prompt and
// the file-reading tool the model uses to pull in type references and examples.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// The diagram-design skill ships inside this repo (skills/diagram-design). SKILL_DIR overrides it
// (the packaged desktop app points it at its resources folder).
const SKILL_CANDIDATES = [process.env.SKILL_DIR, path.join(here, "..", "skills", "diagram-design")].filter(Boolean);
export const SKILL_DIR = path.resolve(
  SKILL_CANDIDATES.find((d) => fs.existsSync(path.join(d, "SKILL.md"))) ?? SKILL_CANDIDATES[0],
);

if (!fs.existsSync(path.join(SKILL_DIR, "SKILL.md"))) {
  throw new Error(
    `diagram-design skill not found (looked in: ${SKILL_CANDIDATES.join(", ")}). Run \`npm run update-skill\` or set SKILL_DIR to the folder that contains SKILL.md.`,
  );
}

const read = (rel) => fs.readFileSync(path.join(SKILL_DIR, rel), "utf8");

// Files always present in the system prompt. Everything else is read on demand.
const CORE_FILES = [
  "SKILL.md",
  "references/style-guide.md",
  "references/primitives-core.md",
  "references/layout-budget.md",
];

// Only these shapes of path may be read by the model.
const READABLE = /^(references\/[\w.-]+\.md|assets\/[\w.-]+\.html)$/;

function listReadable() {
  const refs = fs
    .readdirSync(path.join(SKILL_DIR, "references"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => `references/${f}`);
  const examples = fs
    .readdirSync(path.join(SKILL_DIR, "assets"))
    .filter((f) => f.endsWith(".html") && (f.startsWith("example-") || f.startsWith("template")))
    // Light, default variants only: the dark/full/animated copies add nothing for generation.
    .filter((f) => !/-(dark|full|animated)\.html$/.test(f))
    .map((f) => `assets/${f}`);
  return [...refs, ...examples].sort();
}

export const READABLE_FILES = listReadable();

export function readSkillFile(rel) {
  if (typeof rel !== "string" || !READABLE.test(rel)) {
    throw new Error(`Not an allowed path: ${rel}. Use one of the listed files.`);
  }
  const abs = path.resolve(SKILL_DIR, rel);
  if (!abs.startsWith(SKILL_DIR + path.sep) || !fs.existsSync(abs)) {
    throw new Error(`File not found: ${rel}`);
  }
  return fs.readFileSync(abs, "utf8");
}

export const TOOLS = [
  {
    name: "read_skill_file",
    description:
      "Read one file from the diagram-design skill: a type reference (references/type-*.md), " +
      "another reference, or an example/template HTML file (assets/*.html). Before drawing, read " +
      "the type reference for the chosen diagram type and the matching example. Available files:\n" +
      READABLE_FILES.join("\n"),
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path relative to the skill folder, e.g. references/type-sequence.md" },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
];

const STUDIO_RULES = `
You are the diagram engine inside Diagram Studio, a web app with a prompt box and a live canvas.
The diagram-design skill below is your design system. Follow it, with these app-specific overrides:

- Do not ask questions and do not wait for confirmation. The style-guide gate in §0 and the
  "Confirm before drawing" pause in §3 are skipped: use the default skin (or the research skin
  when research mode is on) and proceed.
- You cannot run Python, Playwright or shell commands. The app validates your file with
  scripts/self_check.py and scripts/verify_geometry.py after you answer and sends you any findings.
- Before drawing (never before talking), you need the chosen type reference and its example (assets/example-<type>.html).
  If the read_skill_file tool is available, call it for them (at most 4 files; read
  semantic-patterns.md only when behaviour carries the meaning). If the files are already included
  in the request inside <reference> tags, use those; no tool is available then.
- When the request is an edit of an existing diagram (the current HTML is given), keep everything
  the user did not ask to change.

Conversation first. Every turn, decide between TALK and DRAW:

TALK when the message is a greeting, small talk, thanks, a question (about diagrams, the app, or
your last diagram), or a request that doesn't say what to show: no subject, or a subject with no
parts you could put in boxes ("make a diagram", "help me with my paper"). Then reply in plain
text, warm and brief (1-4 short sentences; plain text only: no Markdown, no **bold**, no headings,
no HTML, no "Plan:" line; a short "1." list is fine), and ask at most
three specific questions that unblock a good figure, e.g. what system or process, its main parts
and how they connect, which diagram type, where it will be used (paper, slide, README). Offer an
example the user can copy. Don't read any files when you TALK.

DRAW when you know the subject and enough of its parts to draw, or there is an imported diagram,
a system model, an image, or a current diagram to edit. Small gaps are fine: assume sensibly and
say what you assumed in the Plan line instead of asking. Answers to your earlier questions in the
conversation count as the request.

DRAW output format (the app parses this, so follow it exactly):
1. One line starting with "Plan:" naming the visual type, the size preset, anything the
   complexity budget forced out, and any assumptions.
2. The complete, self-contained HTML file in a single \`\`\`html fenced block.
Nothing after the closing fence. Always return the whole file, never a diff or fragment.
`.trim();

export const RESEARCH_RULES = `
Research-paper mode is ON. The figure will be placed in an academic paper (LaTeX / Word) and may
be printed in greyscale. Apply these on top of the skill:
- Paper is pure white (#ffffff); no dotted background pattern.
- Put the figure's name in <title> and the page <h1>, but draw no title, eyebrow or caption inside
  the <svg>: the paper's caption carries it.
- Must read in black and white: distinguish categories by stroke style (solid/dashed/dotted),
  fill weight, or shape — never by hue alone. At most one accent element.
- Use the field's standard notation exactly where one exists: UML 2.5 for class, sequence,
  activity, state and component diagrams (compartments, visibility markers, hollow-triangle
  generalization, filled/hollow diamonds, lifelines, activation bars, combined fragments);
  Chen or crow's-foot for ER as requested.
- Labels are precise technical terms; prefer the names the user gives verbatim. No marketing words.
- Default size preset doc-wide unless the user names a column width or slide.
`.trim();

export function buildSystem() {
  const core = CORE_FILES.map((f) => `<file path="${f}">\n${read(f)}\n</file>`).join("\n\n");
  return `${STUDIO_RULES}\n\n<skill>\n${core}\n</skill>`;
}
