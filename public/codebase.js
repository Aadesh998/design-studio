// Packs an uploaded folder or .zip into a bundle for the codebase-diagram skill:
// the full folder tree plus the most informative files, within a size budget. Runs in the browser.

const IGNORE_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", "dist", "build", "out", ".next", ".nuxt", ".svelte-kit", ".output",
  ".venv", "venv", "env", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", "site-packages",
  "target", "vendor", "bin", "obj", ".idea", ".vscode", "coverage", ".cache", ".turbo", ".gradle", "Pods",
  ".terraform", ".dart_tool", ".expo", "DerivedData", ".parcel-cache", "bower_components", ".yarn",
]);
const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|bmp|tiff?|psd|ai|sketch|fig|mp[34]|mov|avi|webm|wav|ogg|flac|zip|tar|gz|tgz|bz2|xz|7z|rar|jar|war|class|so|dylib|dll|exe|o|a|pyc|wasm|woff2?|ttf|otf|eot|pdf|docx?|xlsx?|pptx?|sqlite3?|db|parquet|npy|npz|pt|pth|onnx|h5|ckpt|safetensors|bin|dat|lock)$/i;
const LOCKFILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Pipfile\.lock|Cargo\.lock|go\.sum|composer\.lock|Gemfile\.lock|bun\.lockb)$/;
const SECRET_FILES = /(^|\/)(\.env(\.(?!example|sample|template)[\w.-]+)?|.*\.(pem|key|p12|pfx|jks|keystore)|id_(rsa|ed25519|ecdsa)(\.pub)?|credentials(\.[\w]+)?|secrets?\.(json|ya?ml|toml)|\.npmrc|\.pypirc|\.netrc)$/i;
const SECRET_VALUES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,})\b/g,
  /\b(AKIA[0-9A-Z]{16})\b/g,
  /\b(ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g,
  /\b(xox[abpr]-[A-Za-z0-9-]{10,})\b/g,
  /\b(AIza[0-9A-Za-z_-]{30,})\b/g,
  /((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:\s/]+:)[^@\s]+@/g,
];

// "full" sends source files too; "map" sends only the tree plus manifests, infra and README (~10x cheaper).
const MODES = {
  full: { budget: 450_000, perFile: 24_000 },
  map: { budget: 60_000, perFile: 8_000 },
};
// Map mode keeps only descriptive, non-source files: manifests, infra/deploy config, docs, env examples, schemas.
const MAP_KEEP = new RegExp([
  String.raw`(^|/)(package\.json|pyproject\.toml|requirements[\w.-]*\.txt|setup\.cfg|pipfile|go\.mod|cargo\.toml|pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|gemfile|composer\.json|[\w.-]+\.csproj|mix\.exs|pubspec\.yaml|deno\.jsonc?|turbo\.json|nx\.json|pnpm-workspace\.yaml|lerna\.json)$`,
  String.raw`(^|/)(docker-compose[\w.-]*\.ya?ml|compose\.ya?ml|dockerfile[\w.-]*|procfile|fly\.toml|vercel\.json|netlify\.toml|render\.yaml|serverless\.ya?ml|app\.yaml|railway\.json|skaffold\.yaml|chart\.yaml)$`,
  String.raw`(^|/)(k8s|kubernetes|helm|charts|deploy|infra|terraform)/.+\.(ya?ml|tf|json)$`,
  String.raw`\.tf$`,
  String.raw`(^|/)(readme|architecture|design|overview)(\.\w+)?$`,
  String.raw`(^|/)\.env\.(example|sample|template)$`,
  String.raw`\.(prisma|sql|proto|graphql|gql)$`,
].join("|"), "i");
const TREE_CHARS = 40_000;

function score(path) {
  const p = path.toLowerCase();
  const base = p.split("/").pop();
  const depth = p.split("/").length - 1;
  let s = 10 - Math.min(depth, 8);
  if (/^(package\.json|pyproject\.toml|requirements[\w.-]*\.txt|setup\.(py|cfg)|pipfile|go\.mod|cargo\.toml|pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|gemfile|composer\.json|[\w.-]+\.csproj|[\w.-]+\.sln|mix\.exs|pubspec\.yaml|deno\.jsonc?|bunfig\.toml|turbo\.json|nx\.json|pnpm-workspace\.yaml|lerna\.json)$/.test(base)) s += 100;
  if (/(^|\/)(docker-compose[\w.-]*\.ya?ml|compose\.ya?ml|dockerfile[\w.-]*|procfile|fly\.toml|vercel\.json|netlify\.toml|render\.yaml|serverless\.ya?ml|app\.yaml|railway\.json|nginx\.conf|skaffold\.yaml|chart\.yaml)$/.test(p)) s += 90;
  if (/(^|\/)(k8s|kubernetes|helm|charts|deploy|infra|terraform|\.github\/workflows)\//.test(p) || /\.tf$/.test(p)) s += 70;
  if (/^readme(\.\w+)?$/.test(base) && depth <= 1) s += 85;
  if (/\.env\.(example|sample|template)$/.test(base)) s += 60;
  if (/^(main|index|app|server|application|program|startup|bootstrap|wsgi|asgi|manage|cli|__main__)\.\w+$/.test(base)) s += 65;
  if (/(^|\/)cmd\/[^/]+\/main\.go$/.test(p)) s += 70;
  if (/(^|\/)(routes?|router|controllers?|handlers?|api|endpoints|views|resolvers|graphql|grpc|consumers?|subscribers?|jobs|workers?|tasks|queues?|schedulers?|cron|middleware)(\/|\.)/.test(p)) s += 55;
  if (/(^|\/)(models?|entities|schemas?|migrations|prisma|db|database|repositories|dao)(\/|\.)/.test(p) || /\.(prisma|sql|proto|graphql|gql)$/.test(p)) s += 55;
  if (/(^|\/)(services?|domain|core|lib|usecases|modules)\//.test(p)) s += 25;
  if (/(^|\/)(config|settings|conf)(\/|\.)/.test(p)) s += 30;
  if (/(^|\/)(tests?|__tests__|spec|specs|e2e|fixtures|mocks?|stories|examples?|docs?)\//.test(p) || /\.(test|spec|stories)\.\w+$/.test(p)) s -= 40;
  if (/\.(md|txt|rst)$/.test(p) && !/^readme/.test(base)) s -= 15;
  if (/\.(json|ya?ml|toml)$/.test(p) && s < 40) s -= 10;
  if (/\.(css|scss|sass|less|svg|html?)$/.test(p)) s -= 20;
  if (/\.min\.\w+$/.test(p) || /(^|\/)(generated|gen|__generated__)\//.test(p)) s -= 60;
  return s;
}

function redact(text) {
  let out = text;
  for (const re of SECRET_VALUES) {
    out = out.replace(re, (m, g1) => (re.source.includes(":\\/\\/") ? `${g1}[REDACTED]@` : "[REDACTED]"));
  }
  return out;
}

function renderTree(paths) {
  // Build a nested map, then print with collapsing of very large directories.
  const root = {};
  for (const p of paths) {
    let node = root;
    for (const part of p.split("/")) node = node[part] ??= {};
  }
  const lines = [];
  const walk = (node, indent, depth) => {
    const entries = Object.keys(node).sort((a, b) => {
      const da = Object.keys(node[a]).length > 0, db = Object.keys(node[b]).length > 0;
      return da === db ? a.localeCompare(b) : da ? -1 : 1;
    });
    const files = entries.filter((e) => Object.keys(node[e]).length === 0);
    const dirs = entries.filter((e) => Object.keys(node[e]).length > 0);
    for (const d of dirs) {
      lines.push(`${indent}${d}/`);
      if (depth < 6) walk(node[d], indent + "  ", depth + 1);
      else lines.push(`${indent}  … (${countFiles(node[d])} files)`);
    }
    const shown = files.length > 25 ? files.slice(0, 20) : files;
    for (const f of shown) lines.push(`${indent}${f}`);
    if (shown.length < files.length) lines.push(`${indent}… (+${files.length - shown.length} more files)`);
  };
  const countFiles = (n) => Object.values(n).reduce((c, v) => c + (Object.keys(v).length ? countFiles(v) : 1), 0);
  walk(root, "", 0);
  let tree = lines.join("\n");
  if (tree.length > TREE_CHARS) tree = tree.slice(0, TREE_CHARS) + "\n… (tree truncated)";
  return tree;
}

/**
 * @param {string} name  project name
 * @param {{path: string, size: number, read: () => Promise<string>}[]} entries
 * @param {(msg: string) => void} progress
 */
export async function packCodebase(name, entries, progress = () => {}, mode = "full") {
  const { budget: BUDGET_CHARS, perFile: PER_FILE_CHARS } = MODES[mode] ?? MODES.full;
  // Normalize paths and drop the shared top folder (folder uploads and most zips have one).
  let items = entries.map((e) => ({ ...e, path: e.path.replace(/\\/g, "/").replace(/^\.?\//, "") })).filter((e) => e.path && !e.path.endsWith("/"));
  const first = items[0]?.path.split("/")[0];
  if (first && items.length > 1 && items.every((e) => e.path.startsWith(first + "/"))) {
    name = name || first;
    items = items.map((e) => ({ ...e, path: e.path.slice(first.length + 1) }));
  }

  let skippedSecrets = 0;
  const visible = items.filter((e) => {
    const parts = e.path.split("/");
    if (parts.slice(0, -1).some((p) => IGNORE_DIRS.has(p))) return false;
    if (SECRET_FILES.test(e.path)) { skippedSecrets++; return false; }
    return true;
  });
  const tree = renderTree(visible.map((e) => e.path));

  const candidates = visible
    .filter((e) => !BINARY_EXT.test(e.path) && !LOCKFILES.test(e.path) && e.size < 400_000)
    .map((e) => ({ ...e, score: score(e.path) }))
    .sort((a, b) => b.score - a.score || a.size - b.size);

  const files = [];
  let used = 0;
  for (const c of candidates) {
    if (used >= BUDGET_CHARS) break;
    if (mode === "map" && !MAP_KEEP.test(c.path)) continue;
    if (c.score < 0 && used > BUDGET_CHARS * 0.6) continue;
    progress(`Reading ${c.path}`);
    let text;
    try { text = await c.read(); } catch { continue; }
    if (text.includes("\u0000")) continue; // binary in disguise
    const room = Math.min(PER_FILE_CHARS, BUDGET_CHARS - used);
    if (room < 500) break;
    let content = redact(text);
    if (content.length > room) content = content.slice(0, room) + `\n… (truncated, ${text.length} chars total)`;
    files.push({ path: c.path, content });
    used += content.length + c.path.length + 30;
  }

  return {
    name: name || "project",
    tree,
    files,
    omitted: Math.max(0, visible.length - files.length),
    mode,
    stats: {
      total: visible.length,
      sent: files.length,
      chars: used + tree.length,
      tokens: Math.round((used + tree.length) / 3.6),
      skippedSecrets,
    },
  };
}

export function entriesFromFileList(fileList) {
  return [...fileList].map((f) => ({ path: f.webkitRelativePath || f.name, size: f.size, read: () => f.text() }));
}

let jszipPromise;
function loadJSZip() {
  jszipPromise ??= new Promise((resolve, reject) => {
    if (window.JSZip) return resolve(window.JSZip);
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js";
    s.onload = () => resolve(window.JSZip);
    s.onerror = () => reject(new Error("Could not load the zip reader. Check your connection or upload a folder instead."));
    document.head.appendChild(s);
  });
  return jszipPromise;
}

export async function entriesFromZip(file) {
  const JSZip = await loadJSZip();
  const zip = await JSZip.loadAsync(file);
  return Object.values(zip.files)
    .filter((f) => !f.dir)
    .map((f) => ({ path: f.name, size: f._data?.uncompressedSize ?? 0, read: () => f.async("string") }));
}

/** A reviewable, re-uploadable Markdown project map: the same content the analysis would receive. */
export function bundleToMarkdown(bundle) {
  const fence = (text) => {
    const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
    return "`".repeat(longest + 1);
  };
  const lang = (p) => (p.match(/\.(\w+)$/)?.[1] ?? "").toLowerCase();
  const parts = [
    `# Project Map: ${bundle.name}`,
    "",
    `> Generated by Diagram Studio (${bundle.mode === "map" ? "map only" : "full"} mode). Edit freely: remove anything private,`,
    "> add notes about components the files don't show, then upload this file instead of the code.",
    "",
    "## Folder tree",
    "",
    "```text",
    bundle.tree,
    "```",
    "",
    "## Key files",
  ];
  for (const f of bundle.files) {
    const fc = fence(f.content);
    parts.push("", `### ${f.path}`, "", `${fc}${lang(f.path)}`, f.content, fc);
  }
  return parts.join("\n") + "\n";
}

/** Turn an uploaded .md (project map, README, ARCHITECTURE.md, tree dump) into an analysis bundle. */
export function bundleFromMarkdown(filename, text) {
  const name = (text.match(/^#\s+(?:Project Map|System Model):\s*(.+)$/m)?.[1] ?? filename.replace(/\.(md|markdown|txt)$/i, "")).trim();
  const tree = text.match(/##\s+Folder tree\s*\n+```[\w-]*\n([\s\S]*?)```/)?.[1]?.trim() ?? "";
  const content = text.length > 200_000 ? text.slice(0, 200_000) + "\n… (truncated)" : text;
  return {
    name,
    tree,
    files: [{ path: filename, content }],
    omitted: 0,
    mode: "markdown",
    stats: { total: 1, sent: 1, chars: content.length, tokens: Math.round(content.length / 3.6), skippedSecrets: 0 },
  };
}
