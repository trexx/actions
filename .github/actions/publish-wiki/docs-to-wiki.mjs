#!/usr/bin/env node
// Convert a folder of Markdown docs into GitHub Wiki pages.
//
//   node docs-to-wiki.mjs <docs-dir> <out-dir> <repo-url> <ref>
//
//   <repo-url>  e.g. https://github.com/OWNER/REPO
//   <ref>       commit SHA (or branch) that links to repository files point at
//
// Run from the repository root. The wiki is a flat set of pages named after
// their file, so:
// - each doc becomes `<Its-H1-title>.md`, and the H1 is dropped (the wiki shows
//   the page name as the title); `<docs-dir>/README.md` or `index.md` becomes
//   Home.md;
// - links between docs are rewritten to page names, anchors kept;
// - links to other repository files become absolute URLs at <ref>: images
//   under /raw/ (so they render), directories under /tree/, other files under
//   /blob/;
// - _Sidebar.md lists Home and each top-level section's landing page
//   (README.md or index.md; a section without one lists its pages), in the
//   order Home links to them. A `_Sidebar.md` or `_Footer.md` in <docs-dir>
//   replaces the generated one, with its links rewritten the same way.
//
// No dependencies; Node 18 or later.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

const [docsArg, outArg, repoUrlArg, ref] = process.argv.slice(2);
if (!docsArg || !outArg || !repoUrlArg || !ref) {
  console.error("usage: docs-to-wiki.mjs <docs-dir> <out-dir> <repo-url> <ref>");
  process.exit(2);
}
const repoRoot = process.cwd();
const docsDir = resolve(docsArg);
const outDir = resolve(outArg);
const repoUrl = repoUrlArg.replace(/\/+$/, "");
if (!existsSync(docsDir) || !statSync(docsDir).isDirectory()) {
  console.error(`not a directory: ${docsArg}`);
  process.exit(2);
}

const toPosix = (p) => p.split(sep).join("/");
const rel = (p) => toPosix(relative(docsDir, p));
const isLanding = (p) => /^(readme|index)\.md$/i.test(basename(p));
const SPECIAL = new Set(["_sidebar.md", "_footer.md"]);
const IMAGE = /\.(png|jpe?g|gif|svg|webp|avif)$/i;

function walk(dir) {
  return readdirSync(dir)
    .filter((name) => !name.startsWith("."))
    .flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : [full];
    });
}

const docs = walk(docsDir)
  .filter((f) => /\.md$/i.test(f) && !(dirname(f) === docsDir && SPECIAL.has(basename(f).toLowerCase())))
  .sort();

const h1 = (text) => text.match(/^# (.+)$/m)?.[1]?.trim();

/** Page name: Home for the root landing page, else the H1 (or file name). */
function pageName(file, text) {
  if (dirname(file) === docsDir && isLanding(file)) return "Home";
  const title = h1(text) ?? basename(file, ".md");
  return title
    .replace(/[`*_]/g, "")
    .replace(/[\\/:?#"<>|,[\]]/g, " ")
    .trim()
    .replace(/\s+/g, "-");
}

const pages = new Map(); // absolute path -> { name, title, text }
for (const file of docs) {
  const text = readFileSync(file, "utf8");
  const name = pageName(file, text);
  pages.set(file, { name, title: h1(text) ?? name.replace(/-/g, " "), text });
}
const seen = new Map();
for (const [file, { name }] of pages) {
  if (seen.has(name)) {
    console.error(`two docs map to the page "${name}": ${rel(seen.get(name))} and ${rel(file)}`);
    process.exit(1);
  }
  seen.set(name, file);
}

/** Rewrite one link target found in `file`. */
function rewrite(file, target) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#") || target.startsWith("/")) {
    return target;
  }
  const hash = target.indexOf("#");
  const path = hash < 0 ? target : target.slice(0, hash);
  const fragment = hash < 0 ? "" : target.slice(hash);
  let abs = resolve(dirname(file), decodeURI(path));
  if (existsSync(abs) && statSync(abs).isDirectory()) {
    const landing = ["README.md", "readme.md", "index.md"].map((n) => join(abs, n)).find((p) => pages.has(p));
    if (landing) abs = landing;
  }
  const page = pages.get(abs);
  if (page) return page.name + fragment;
  const repoPath = toPosix(relative(repoRoot, abs));
  if (repoPath.startsWith("..")) {
    console.warn(`warning: ${rel(file)}: link leaves the repository, left as is: ${target}`);
    return target;
  }
  if (!existsSync(abs)) console.warn(`warning: ${rel(file)}: broken link: ${target}`);
  const kind = IMAGE.test(abs) ? "raw" : existsSync(abs) && statSync(abs).isDirectory() ? "tree" : "blob";
  return `${repoUrl}/${kind}/${ref}/${encodeURI(repoPath)}${fragment}`;
}

/** Rewrite inline links, images, reference definitions and src="" attributes,
 *  outside fenced code blocks and inline code. */
function convert(file, text) {
  const fix = (t) => rewrite(file, t);
  return text
    .split(/(^ {0,3}(?:```|~~~)[\s\S]*?^ {0,3}(?:```|~~~)[^\n]*$)/m)
    .map((block, i) =>
      i % 2
        ? block
        : block
            .split(/(`+[^`\n]*`+)/)
            .map((part, j) =>
              j % 2
                ? part
                : part
                    .replace(/(\]\()(<[^>]+>|[^)\s]+)/g, (_, a, t) =>
                      a + (t.startsWith("<") ? `<${fix(t.slice(1, -1))}>` : fix(t)),
                    )
                    .replace(/^( {0,3}\[[^\]]+\]:\s*)(\S+)/gm, (_, a, t) => a + fix(t))
                    .replace(/(\bsrc=")([^"]+)(")/g, (_, a, t, b) => a + fix(t) + b),
            )
            .join(""),
    )
    .join("");
}

mkdirSync(outDir, { recursive: true });
for (const [file, { name, text }] of pages) {
  writeFileSync(join(outDir, `${name}.md`), convert(file, text.replace(/^# .+\n+/, "")));
}

// Sidebar and footer: from <docs-dir> if provided, otherwise generated.
const custom = (n) => readdirSync(docsDir).find((f) => f.toLowerCase() === n);
const home = [...pages].find(([, p]) => p.name === "Home");

const customSidebar = custom("_sidebar.md");
if (customSidebar) {
  const file = join(docsDir, customSidebar);
  writeFileSync(join(outDir, "_Sidebar.md"), convert(file, readFileSync(file, "utf8")));
} else {
  // Top-level sections: subdirectories, and loose pages beside the root landing page.
  const sections = new Map(); // key -> { landing, pages[] }
  for (const [file] of pages) {
    if (home && file === home[0]) continue;
    const top = rel(file).split("/");
    const key = top.length > 1 ? top[0] : rel(file);
    const section = sections.get(key) ?? { landing: null, pages: [] };
    if (top.length === 2 && isLanding(file)) section.landing = file;
    else section.pages.push(file);
    sections.set(key, section);
  }
  // Order: as Home first links to them, then alphabetically.
  const homeOrder = home
    ? [...home[1].text.matchAll(/\]\(([^)\s#]+)/g)].map((m) => rel(resolve(docsDir, m[1])).split("/")[0])
    : [];
  const rank = (key) => (homeOrder.includes(key) ? homeOrder.indexOf(key) : Infinity);
  const keys = [...sections.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const item = (file) => `[${pages.get(file).title}](${pages.get(file).name})`;
  const lines = home ? [`**[Home](Home)**`, ""] : [];
  for (const key of keys) {
    const { landing, pages: list } = sections.get(key);
    if (landing) lines.push(`- **${item(landing)}**`);
    else if (list.length === 1 && !key.includes("/") && key.endsWith(".md")) lines.push(`- ${item(list[0])}`);
    else lines.push(`- **${key}**`, ...list.map((f) => `  - ${item(f)}`));
  }
  writeFileSync(join(outDir, "_Sidebar.md"), lines.join("\n") + "\n");
}

const customFooter = custom("_footer.md");
const docsPath = toPosix(relative(repoRoot, docsDir)) || ".";
writeFileSync(
  join(outDir, "_Footer.md"),
  customFooter
    ? convert(join(docsDir, customFooter), readFileSync(join(docsDir, customFooter), "utf8"))
    : `This wiki is generated from [\`${docsPath}/\`](${repoUrl}/tree/HEAD/${encodeURI(docsPath)}) ` +
        "in the repository. Edit the files there; changes made here are overwritten.\n",
);

console.log(`wrote ${pages.size} pages to ${outDir}`);
