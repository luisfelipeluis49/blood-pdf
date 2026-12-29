// Builds the website into site/dist. The engine has to be built before (npm run build).
//   node site/build.mjs            build
//   node site/build.mjs --serve    build, and show it on http://localhost:4173; every load of a page builds again
// ci.yml puts it on SITE with every push to main.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { esc, inline, markdown, slug } from "./markdown.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, ".."), src = path.join(here, "src"), dist = path.join(here, "dist");
const REPO = "https://github.com/luisfelipeluis49/blood-pdf", SITE = "https://luis-silva.me/blood-pdf/";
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
    version: linked ?? plain, url, done: /^(done|released)/.test(issues), issues: [...issues.matchAll(/\[(#\d+)\]\((.+?)\)/g)].map((m) => [m[1], m[2]]),
    title: /^\*\*(.+?)[:,]\*\*/.exec(about)?.[1] ?? "", text: about.replace(/^\*\*.+?[:,]\*\*\s*/, "").replace(/\]\(CHANGELOG\.md\)/, `](../changelog/#${linked ?? plain})`),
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
  const { steps, rest, not } = roadmap(), out = Object.fromEntries(releases().map((r) => [r.name, r.date]));
  const list = steps.map((s) => `
      <li class="step${s.done ? " done" : ""}">
        <h2>${s.version}</h2>
        <div>
          ${s.title ? `<h3>${esc(s.title)}</h3>` : ""}
          <p>${inline(s.text[0].toUpperCase() + s.text.slice(1))}${s.text.endsWith(".") ? "" : "."}</p>
          <p class="refs">${s.done ? (out[s.version] ? `Released on ${date(out[s.version])}` : "Done, waiting for its release") : s.issues.map(([n, u]) => `<a href="${u}">Issue ${n}</a>`).join(" ")}</p>
        </div>
      </li>`).join("");
  return fs.readFileSync(path.join(src, "roadmap.html"), "utf8").replace("{{steps}}", () => list).replace("{{rest}}", () => rest).replace("{{not}}", () => not);
}

/** The guide: what README.md says about using the package, and docs/moving.md. CI runs the examples in both. */
function guidePage() {
  const readme = read("README.md"), moving = read("docs/moving.md");
  const chapter = (name) => { const [, text] = readme.split(`\n## ${name}\n`); if (!text) throw new Error(`README.md has no "${name}"`); return text.split("\n## ")[0]; };
  /** Cuts at the headings of one size: [[heading, text]]. */
  const cut = (text, mark) => text.split(`\n${mark} `).slice(1).map((t) => [t.slice(0, t.indexOf("\n")), t.slice(t.indexOf("\n"))]);
  const can = chapter("What it can do"), code = readme.split("\nComing from")[0].match(/^```[^]*?^```$/gm);
  const parts = [
    ["Using it", "", [["Install", [code[1], code[0]].join("\n")], ...cut(chapter("Using it"), "###")]],
    ["What to expect", "", [["What it can do", can.split("\n### ")[0]], ...cut(can, "###"), ["Safety", chapter("Safety")]]],
    ["Moving here", moving.split("\n- [")[0].split("\n").slice(1).join("\n"), cut(moving, "##")],
  ];
  const link = (html) => html.replace(/href="(?!#)([^"]+)"/g, (_, u) => {
    const to = u.replace(/^\.\.\/README\.md(?=#)/, "").replace(SITE + "guide/#", "#").replace(/^\.\.\/ROADMAP\.md$/, "../roadmap/").replace(/^(?:\.\.\/)?js\//, `${REPO}/blob/main/js/`);
    return `href="${to}"`;
  });
  const toc = parts.map(([name, , list]) => `
      <li><a href="#${slug(name)}">${name}</a><ol>${list.map(([h]) => `<li><a href="#${slug(h)}">${esc(h)}</a></li>`).join("")}</ol></li>`).join("");
  const text = parts.map(([name, intro, list]) => `
      <section class="part">
        <h2 id="${slug(name)}">${name}</h2>
        ${intro && `<div class="prose">${link(markdown(intro))}</div>`}${list.map(([h, t]) => `
        <article class="prose"><h3 id="${slug(h)}">${esc(h)}</h3>${link(markdown(t, 1))}</article>`).join("")}
      </section>`).join("");
  return fs.readFileSync(path.join(src, "guide.html"), "utf8").replace("{{toc}}", () => toc).replace("{{text}}", () => text);
}

/** docs/compare.md: every chapter but the last is a tab, and the big table at the top is dealt out to them. */
function comparePage() {
  const [top, ...rest] = read("docs/compare.md").split("\n## "), [names, , ...rows] = top.match(/^\|.*$/gm).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  const text = (s) => markdown(s).replace(/ id="[^"]*"/g, "").replace(/src="compare\//g, 'src="').replace(/href="(?!https?:|#)([^"]+)"/g, (_, u) => `href="${u.startsWith("moving.md") ? u.replace("moving.md", "../guide/") : u.replace("../", REPO + "/blob/main/")}"`);
  const chapters = rest.map((c) => [c.slice(0, c.indexOf("\n")), c.slice(c.indexOf("\n")).trim()]), [last, how] = chapters.pop();
  const value = (s) => { const [first, then] = s.split(", then "); return `${first}${then ? ` <small>then ${then}</small>` : ""}`; };
  const tabs = chapters.map(([name], i) => `
      <button type="button" role="tab" id="t-${slug(name)}" aria-controls="${slug(name)}" aria-selected="${!i}"${i ? ' tabindex="-1"' : ""}>${name}</button>`).join("");
  const panels = chapters.map(([name, all], i) => {
    const [about, ...lists] = all.split("\n### "), [lead, ...more] = about.split("\n\n"), n = names.indexOf(name);
    if (n < 0) throw new Error(`docs/compare.md: the table has no ${name}`);
    return `
    <section role="tabpanel" id="${slug(name)}" aria-labelledby="t-${slug(name)}"${i ? " hidden" : ""}>
      <div class="against">
        <div><h2>${name}</h2><div class="prose">${text(lead)}</div></div>
        <table><thead><tr><td></td><th scope="col">${names[1]}</th><th scope="col">${name}</th></tr></thead><tbody>${rows.map((r) => `
          <tr${/\d [mk]?[sB]|\d MB/.test(r[1]) ? ' class="big"' : ""}><th scope="row">${r[0]}</th><td>${value(r[1])}</td><td>${value(r[n])}</td></tr>`).join("")}
        </tbody></table>
      </div>
      <div class="prose looks">${text(more.join("\n\n"))}</div>
      <div class="take">${lists.map((l) => `<div class="prose">${text("### " + l)}</div>`).join("")}</div>
    </section>`;
  }).join("");
  return fs.readFileSync(path.join(src, "compare.html"), "utf8").replace("{{tabs}}", () => tabs).replace("{{panels}}", () => panels).replace("{{last}}", () => last).replace("{{how}}", () => text(how));
}

const PAGES = [
  { name: "home", dir: "", title: "Blood PDF: HTML to PDF without a browser", about: "Turns HTML and CSS into PDF with one WebAssembly file of a third of a megabyte. For Cloudflare Workers, Node.js, Deno, Bun and browsers.", body: () => fs.readFileSync(path.join(src, "home.html"), "utf8") },
  { name: "guide", dir: "guide", title: "Guide, Blood PDF", about: "How to use Blood PDF, what it can and can’t do, and how to move from Puppeteer: with React, Vue, Svelte, charts and Tailwind.", body: guidePage },
  { name: "compare", dir: "compare", title: "Blood PDF beside Puppeteer, WeasyPrint and Dompdf", about: "When to take Puppeteer, WeasyPrint or Dompdf, and when Blood PDF: what each does better, with sizes, times and the same page printed by all.", body: comparePage },
  { name: "changelog", dir: "changelog", title: "Changelog, Blood PDF", about: "What changed in each release of Blood PDF.", body: changelogPage },
  { name: "roadmap", dir: "roadmap", title: "Roadmap, Blood PDF", about: "What comes next in Blood PDF, release by release.", body: roadmapPage },
];

/** Links to other sites open a new tab. A link to a page or a place that isn't there stops the build. */
function links(html, page, all) {
  for (const [, u] of html.matchAll(/<a [^>]*href="([^"]*)"/g)) {
    if (/^https?:/.test(u)) continue;
    const [to, hash] = u.split("#"), there = to ? all[to.replace(/^\.\.?\//, "").replace(/\/$/, "")] : html;
    if (!there || (hash && !there.includes(`id="${hash}"`))) throw new Error(`${page}: the link ${u} leads nowhere`);
  }
  return html.replace(/<a (?=[^>]*href="https?:)/g, '<a target="_blank" rel="noopener" ');
}

export async function build() {
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(dist, { recursive: true });
  await esbuild.build({ entryPoints: [path.join(src, "js/main.js"), path.join(src, "style.css")], outdir: dist, entryNames: "[name]", chunkNames: "js/[name]-[hash]", bundle: true, splitting: true, format: "esm", minify: true, target: ["es2022", "safari16.4"], external: ["*.woff2", "*.svg"], logLevel: "warning" });
  // The name of a version of both files, so that nobody gets a new page with an old script from the cache.
  const files = crypto.createHash("sha256").update(fs.readFileSync(path.join(dist, "main.js"))).update(fs.readFileSync(path.join(dist, "style.css"))).digest("hex").slice(0, 8);
  const version = JSON.parse(read("package.json")).version;
  const shell = fs.readFileSync(path.join(src, "shell.html"), "utf8"), all = {};
  for (const p of PAGES) {
    const up = p.dir ? "../" : "./", vars = { up, repo: REPO, version, title: esc(p.title), about: esc(p.about), page: p.name, here: SITE + (p.dir && p.dir + "/"), site: SITE, files };
    const fill = (s) => s.replace(/\{\{(\w+)\}\}/g, (m, k) => { if (!(k in vars)) throw new Error(`${p.name}: nothing for ${m}`); return vars[k]; });
    vars.body = fill(p.body());
    all[p.dir] = fill(shell);
  }
  for (const p of PAGES) {
    fs.mkdirSync(path.join(dist, p.dir), { recursive: true });
    fs.writeFileSync(path.join(dist, p.dir, "index.html"), links(all[p.dir], p.name, all));
  }
  for (const f of ["fonts", "og.jpg", "icon.svg"]) fs.cpSync(path.join(src, f), path.join(dist, f), { recursive: true });
  fs.cpSync(path.join(root, "docs/compare"), path.join(dist, "compare"), { recursive: true });
  for (const f of ["mod.js", "engine.js", "workers.js", "post.js", "woff2.js", "blood-pdf.wasm"]) fs.cpSync(path.join(root, "js", f), path.join(dist, "engine", f));
  for (const f of ["build/pdf.min.mjs", "build/pdf.worker.min.mjs", "standard_fonts", "LICENSE"]) fs.cpSync(path.join(root, "node_modules/pdfjs-dist", f), path.join(dist, "pdfjs", path.basename(f)), { recursive: true });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await build();
  if (process.argv.includes("--serve")) {
    const port = +(process.env.PORT ?? 4173);
    const TYPE = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".webp": "image/webp" };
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
