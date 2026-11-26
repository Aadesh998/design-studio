// Browser-side export: standalone SVG (fonts embedded), high-res PNG, vector PDF via print, raw HTML.

const fontCache = new Map();

async function toDataUrl(url) {
  const res = await fetch(url);
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

// Fetch the diagram's Google Fonts CSS and inline every font file as a data URL,
// so the SVG renders with the right typefaces anywhere (PNG canvas, Inkscape, LaTeX).
async function embeddedFontCss(doc) {
  const links = [...doc.querySelectorAll('link[rel="stylesheet"][href*="fonts.googleapis.com"]')];
  const chunks = [];
  for (const link of links) {
    if (!fontCache.has(link.href)) {
      fontCache.set(
        link.href,
        (async () => {
          let css = await (await fetch(link.href)).text();
          const urls = [...new Set([...css.matchAll(/url\((https:[^)]+)\)/g)].map((m) => m[1]))];
          const data = await Promise.all(urls.map(toDataUrl));
          urls.forEach((u, i) => (css = css.split(u).join(data[i])));
          return css;
        })().catch(() => ""),
      );
    }
    chunks.push(await fontCache.get(link.href));
  }
  return chunks.join("\n");
}

function svgSize(svg) {
  const vb = svg.viewBox?.baseVal;
  if (vb && vb.width && vb.height) return { width: vb.width, height: vb.height };
  const r = svg.getBoundingClientRect();
  return { width: Math.round(r.width) || 1000, height: Math.round(r.height) || 600 };
}

export function findDiagramSvg(doc) {
  // The diagram is the largest top-level SVG (icons and legends can be small SVGs too).
  const svgs = [...doc.querySelectorAll("svg")].filter((s) => !s.parentElement.closest("svg"));
  return svgs.sort((a, b) => {
    const A = svgSize(a), B = svgSize(b);
    return B.width * B.height - A.width * A.height;
  })[0];
}

export async function buildStandaloneSvg(doc) {
  const svg = findDiagramSvg(doc);
  if (!svg) throw new Error("No SVG found in this diagram.");
  const { width, height } = svgSize(svg);
  const clone = svg.cloneNode(true);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  clone.setAttribute("width", width);
  clone.setAttribute("height", height);
  clone.removeAttribute("style");
  clone.removeAttribute("class");

  // Carry the page's CSS (some diagrams style text via classes) plus embedded fonts.
  const pageCss = [...doc.querySelectorAll("style")].map((s) => s.textContent).join("\n");
  const fontCss = await embeddedFontCss(doc);
  const style = doc.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent =
    `${fontCss}\n${pageCss}\n` +
    `svg{width:${width}px!important;height:${height}px!important;min-width:0!important;max-width:none!important}`;
  clone.insertBefore(style, clone.firstChild?.nextSibling ?? null);

  // Diagrams read CSS custom properties from :root; resolve them so the SVG stands alone.
  const rootVars = getComputedStyle(doc.documentElement);
  let markup = new XMLSerializer().serializeToString(clone);
  markup = markup.replace(/var\((--[\w-]+)\)/g, (m, name) => rootVars.getPropertyValue(name).trim() || m);
  return { markup: `<?xml version="1.0" encoding="UTF-8"?>\n${markup}`, width, height };
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function exportSvg(doc, name) {
  const { markup } = await buildStandaloneSvg(doc);
  download(new Blob([markup], { type: "image/svg+xml" }), `${name}.svg`);
}

export async function exportPng(doc, name, scale = 3) {
  const { markup, width, height } = await buildStandaloneSvg(doc);
  const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.decoding = "sync";
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error("Could not rasterize the SVG."));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = getComputedStyle(doc.body).backgroundColor || "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
    download(blob, `${name}.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Vector PDF through the browser's print dialog ("Save as PDF"), page sized to the figure.
export async function exportPdf(doc, name) {
  const { markup, width, height } = await buildStandaloneSvg(doc);
  const svgOnly = markup.replace(/^<\?xml[^>]*>\s*/, "");
  const page = `<!doctype html><html><head><meta charset="utf-8"><title>${name}</title>
<style>@page{size:${width}px ${height}px;margin:0}html,body{margin:0;padding:0}svg{display:block}</style>
</head><body>${svgOnly}</body></html>`;
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  frame.contentDocument.open();
  frame.contentDocument.write(page);
  frame.contentDocument.close();
  await frame.contentDocument.fonts?.ready;
  await new Promise((r) => setTimeout(r, 150));
  frame.contentWindow.focus();
  frame.contentWindow.print();
  setTimeout(() => frame.remove(), 60_000);
}

export function exportHtml(html, name) {
  download(new Blob([html], { type: "text/html" }), `${name}.html`);
}
