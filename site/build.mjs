// Builds the website into site/dist. The engine has to be built before (npm run build).
//   node site/build.mjs            build
//   node site/build.mjs --serve    build, and show it on http://localhost:4173; every load of a page builds again
// SITE_URL=https://… gives pictures and addresses to the services that show a preview of a link.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { esc, inline, markdown } from "./markdown.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, ".."), src = path.join(here, "src"), dist = path.join(here, "dist");
const REPO = "https://github.com/luisfelipeluis49/blood-pdf";
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

/** The releases in CHANGELOG.md: [{ name, version, note, html }], newest first. */
function releases() {
  return read("CHANGELOG.md").split(/^## /m).slice(1).map((part) => {
    const [, name, note] = /^(.+?) \((.+?)\)\n/.exec(part);
    const [, pkg, version] = /^(?:(\w+) )?([\d.]+)$/.exec(name);
    return { name, pkg, version, id: name.toLowerCase().replace(" ", "-"), date: /^\d/.test(note) ? note : "", html: markdown(part.slice(part.indexOf("\n") + 1)) };
  });
}

/** The table and the paragraphs of ROADMAP.md. */
function roadmap() {
  const text = read("ROADMAP.md");
  const steps = [...text.matchAll(/^\| (?:\[([\d.]+)\]\((.+?)\)|([\d.]+)) \| (.+?) \| (.+?) \|$/gm)].map(([, linked, url, plain, about, issues]) => ({
    version: linked ?? plain, url, done: /^done/.test(issues), issues: /^done/.test(issues) ? [] : [...issues.matchAll(/\[(#\d+)\]\((.+?)\)/g)].map((m) => [m[1], m[2]]),
    title: /^\*\*(.+?)[:,]\*\*/.exec(about)?.[1] ?? "", text: about.replace(/^\*\*.+?[:,]\*\*\s*/, "").replace(/\]\(CHANGELOG\.md\)/, "](../changelog/#0.2.1)"),
  }));
  if (!steps.length) throw new Error("ROADMAP.md has no table that this script can read");
  const after = text.slice(text.lastIndexOf("\n|")).split("\n").slice(2).join("\n");
  return { steps, rest: markdown(after.split("## Not planned")[0]), not: markdown(after.split("## Not planned")[1]) };
}

const date = (d) => new Date(d + "T00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function changelogPage() {
  const list = releases().map((r) => `
    <article class="release${r.date ? "" : " waiting"}" id="${r.id}">
      <header>
        <h2>${r.pkg ? `<small>${r.pkg}</small> ` : ""}${r.version}</h2>
        <p>${r.date ? `<time datetime="${r.date}">${date(r.date)}</time>` : "Done, not released yet"}</p>
      </header>
      <div class="prose">${r.html}</div>
    </article>`).join("");
  return fs.readFileSync(path.join(src, "changelog.html"), "utf8").replace("{{releases}}", () => list);
}

function roadmapPage() {
  const { steps, rest, not } = roadmap();
  const list = steps.map((s) => `
      <li class="step${s.done ? " done" : ""}">
        <h2>${s.version}</h2>
        <div>
          ${s.title ? `<h3>${esc(s.title)}</h3>` : ""}
          <p>${inline(s.text[0].toUpperCase() + s.text.slice(1))}${s.text.endsWith(".") ? "" : "."}</p>
          <p class="refs">${s.done ? "Done, waiting for its release" : s.issues.map(([n, u]) => `<a href="${u}">Issue ${n}</a>`).join(" ")}</p>
        </div>
      </li>`).join("");
  return fs.readFileSync(path.join(src, "roadmap.html"), "utf8").replace("{{steps}}", () => list).replace("{{rest}}", () => rest).replace("{{not}}", () => not);
}

const PAGES = [
  { name: "home", dir: "", title: "Blood PDF: HTML to PDF without a browser", about: "Turns HTML and CSS into PDF with one WebAssembly file of a third of a megabyte. For Cloudflare Workers, Node.js, Deno, Bun and browsers.", body: () => fs.readFileSync(path.join(src, "home.html"), "utf8") },
  { name: "changelog", dir: "changelog", title: "Changelog, Blood PDF", about: "What changed in each release of Blood PDF.", body: changelogPage },
  { name: "roadmap", dir: "roadmap", title: "Roadmap, Blood PDF", about: "What comes next in Blood PDF, release by release.", body: roadmapPage },
];

export async function build() {
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(dist, { recursive: true });
  const version = JSON.parse(read("package.json")).version, site = process.env.SITE_URL?.replace(/\/?$/, "/");
  const shell = fs.readFileSync(path.join(src, "shell.html"), "utf8");
  for (const p of PAGES) {
    const up = p.dir ? "../" : "./", vars = { up, repo: REPO, version, title: esc(p.title), about: esc(p.about), page: p.name, meta: site ? `<link rel="canonical" href="${site}${p.dir && p.dir + "/"}"><meta property="og:url" content="${site}${p.dir && p.dir + "/"}"><meta property="og:image" content="${site}og.jpg"><meta name="twitter:card" content="summary_large_image">` : "" };
    const fill = (s) => s.replace(/\{\{(\w+)\}\}/g, (m, k) => { if (!(k in vars)) throw new Error(`${p.name}: nothing for ${m}`); return vars[k]; });
    vars.body = fill(p.body());
    fs.mkdirSync(path.join(dist, p.dir), { recursive: true });
    fs.writeFileSync(path.join(dist, p.dir, "index.html"), fill(shell));
  }
  await esbuild.build({ entryPoints: [path.join(src, "js/main.js"), path.join(src, "style.css")], outdir: dist, entryNames: "[name]", chunkNames: "js/[name]-[hash]", bundle: true, splitting: true, format: "esm", minify: true, target: ["es2022", "safari16.4"], external: ["*.woff2"], logLevel: "warning" });
  for (const f of ["fonts", "og.jpg", "icon.svg"]) fs.cpSync(path.join(src, f), path.join(dist, f), { recursive: true });
  for (const f of ["mod.js", "engine.js", "workers.js", "post.js", "woff2.js", "blood-pdf.wasm"]) fs.cpSync(path.join(root, "js", f), path.join(dist, "engine", f));
  for (const f of ["build/pdf.min.mjs", "build/pdf.worker.min.mjs", "standard_fonts", "LICENSE"]) fs.cpSync(path.join(root, "node_modules/pdfjs-dist", f), path.join(dist, "pdfjs", path.basename(f)), { recursive: true });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await build();
  if (process.argv.includes("--serve")) {
    const port = +(process.env.PORT ?? 4173);
    const TYPE = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".jpg": "image/jpeg" };
    http.createServer(async (q, r) => {
      let f = path.join(dist, path.normalize(decodeURIComponent(q.url.split("?")[0])));
      if (!f.startsWith(dist)) return r.writeHead(404).end();
      if (q.url.endsWith("/")) { f = path.join(f, "index.html"); if (!process.env.STILL) await build().catch((e) => console.error(e.message)); }
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.writeHead(404).end("not found");
      r.writeHead(200, { "content-type": TYPE[path.extname(f)] ?? "application/octet-stream" });
      fs.createReadStream(f).pipe(r);
    }).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}`));
  } else {
    const size = (d) => fs.readdirSync(d, { withFileTypes: true, recursive: true }).reduce((n, f) => n + (f.isFile() ? fs.statSync(path.join(f.parentPath, f.name)).size : 0), 0);
    console.log(`site/dist: ${(size(dist) / 1e6).toFixed(1)} MB`);
  }
}
