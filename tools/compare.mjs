// Compares the engine with Chromium: node tools/compare.mjs [--save] [--all] [--limit=px] [--table] [--check=file] file.html...
//
// Prints how many words are where Chromium puts them, and how far the rest are off. Options for a file come from the
// .json next to it; without one the page is 600 x 800 px with margins of 40 px, which both sides represent exactly.
// `--save` records Chromium's positions in test/expected/, which test/cases.test.mjs checks against.
// `--table` prints a Markdown table, best first; `--check=file` compares against one and fails on pages that got worse.
// Needs `npm install`, `pdftotext` and a Chromium: set CHROME, or have Playwright's headless shell installed.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { liberation } from "../fonts/mod.js";
import { hyphenate } from "../hyphens/mod.js";
import { files as dirFiles } from "../js/files.js";
import { pdf } from "../js/mod.js";
import { match, PAGE, words } from "../test/words.mjs";

const args = process.argv.slice(2);
const save = args.includes("--save");
const table = args.includes("--table");
const check = args.find((a) => a.startsWith("--check="))?.slice(8);
const limit = args.includes("--all") ? 1e9 : 8;
const tolerance = +(args.find((a) => a.startsWith("--limit="))?.slice(8) ?? 1);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const collect = (list) => {
  const out = [];
  for (const item of list) {
    if (fs.statSync(item).isDirectory()) {
      for (const entry of fs.readdirSync(item, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const next = path.join(item, entry.name);
        if (entry.isDirectory()) out.push(...collect([next]));
        else if (entry.name.endsWith(".html")) out.push(next);
      }
    } else {
      out.push(item);
    }
  }
  return out;
};
const files = collect(args.filter((a) => !a.startsWith("--")));

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const dir = path.join(os.homedir(), ".cache/ms-playwright");
  const found = fs.readdirSync(dir).filter((d) => d.startsWith("chromium_headless_shell-")).sort().at(-1);
  for (const rel of ["chrome-headless-shell-linux64/chrome-headless-shell", "chrome-linux/headless_shell"]) {
    const bin = path.join(dir, found, rel);
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error(`no headless shell in ${path.join(dir, found ?? "")}`);
}

// Same metric-compatible fallback fonts as the engine's standard PDF fonts, so Linux runners agree with local runs.
const LIBERATION = "/usr/share/fonts/truetype/liberation";
const FONT_ALIASES = [
  ["Liberation Sans", ["sans-serif", "system-ui", "ui-sans-serif", "-apple-system", "BlinkMacSystemFont", "Arial", "Helvetica", "Helvetica Neue", "Verdana", "Tahoma", "Segoe UI", "Roboto", "Inter", "Open Sans", "Lato"]],
  ["Liberation Serif", ["serif", "ui-serif", "Times", "Times New Roman", "Georgia", "Cambria", "Garamond", "Palatino"]],
  ["Liberation Mono", ["monospace", "ui-monospace", "Courier", "Courier New", "Consolas", "Menlo", "Monaco", "SFMono-Regular"]],
];

function fontConfig(profile) {
  if (process.env.FONTCONFIG_FILE || !fs.existsSync(LIBERATION)) return {};
  const aliases = FONT_ALIASES.flatMap(([to, list]) =>
    list.map((f) => `  <match target="pattern"><test name="family"><string>${f}</string></test><edit name="family" mode="assign" binding="strong"><string>${to}</string></edit></match>`),
  );
  const xml = `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <dir>${LIBERATION}</dir>
  <dir>/usr/share/fonts</dir>
  <match target="font"><edit name="hinting" mode="assign"><bool>false</bool></edit></match>
${aliases.join("\n")}
  <match target="pattern">
    <test qual="all" name="family" compare="not_eq"><string>Liberation Serif</string></test>
    <test qual="all" name="family" compare="not_eq"><string>Liberation Mono</string></test>
    <edit name="family" mode="append_last"><string>Liberation Sans</string></edit>
  </match>
</fontconfig>\n`;
  const file = path.join(profile, "fonts.conf");
  fs.writeFileSync(file, xml);
  return { FONTCONFIG_FILE: file };
}

/** Runs in the page: text in standard fonts does not kern in a PDF, so there it should not either. Text in fonts of the page's own does. */
function unkerned(standard) {
  standard = new Set(standard);
  const name = (f) => f.trim().replace(/^["']|["']$/g, "").toLowerCase();
  const own = new Set([...document.fonts].filter((f) => f.status === "loaded").map((f) => name(f.family)));
  const kerns = (el) => own.has(getComputedStyle(el).fontFamily.split(",").map(name).find((f) => own.has(f) || standard.has(f)));
  for (const el of document.querySelectorAll("*")) el.setAttribute("data-kerns", kerns(el));
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :where([data-kerns=false] > [data-kerns=true]) { font-kerning: auto; font-variant-ligatures: normal }
    [data-kerns=false], [data-kerns=false]::before, [data-kerns=false]::after { font-kerning: none !important; font-variant-ligatures: none !important }`);
  document.adoptedStyleSheets.push(sheet);
}

/** Starts Chromium; returns its version and a function that prints a page. */
async function chromium() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "compare-"));
  const child = spawn(findChrome(), ["--remote-debugging-port=0", "--no-sandbox", "--disable-gpu", "--font-render-hinting=none", "--user-data-dir=" + profile, "about:blank"], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, ...fontConfig(profile) },
  });
  const address = await new Promise((done) => {
    let text = "";
    child.stderr.on("data", (d) => {
      text += d;
      const m = /ws:\/\/\S+/.exec(text);
      if (m) done(m[0]);
    });
  });
  const socket = new WebSocket(address);
  await new Promise((done) => (socket.onopen = done));
  const waiting = new Map();
  const loaded = new Map();
  let last = 0, seq = 0;
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) waiting.get(m.id)(m);
    else if (m.method === "Page.loadEventFired") loaded.get(m.sessionId)?.();
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((done, fail) => {
      waiting.set(++last, (m) => (m.error ? fail(new Error(m.error.message)) : done(m.result)));
      socket.send(JSON.stringify({ id: last, method, params, sessionId }));
    });
  const version = (await send("Browser.getVersion")).product;
  const print = async (file, o) => {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Page.enable", {}, sessionId);
    // The fonts that only the printed page has must be there before anything is measured.
    await send("Emulation.setEmulatedMedia", { media: "print" }, sessionId);
    const abs = path.resolve(file);
    const raw = fs.readFileSync(abs, "utf8");
    const inject = (/<base\b/i.test(raw) ? "" : `<base href="${pathToFileURL(abs).href}">`);
    const html = /^\s*<!doctype[^>]*>/i.test(raw) ? raw.replace(/^(\s*<!doctype[^>]*>)/i, `$1${inject}`) : inject + raw;
    const copy = path.join(profile, `${++seq}-${path.basename(file)}`);
    fs.writeFileSync(copy, html);
    const load = new Promise((done) => loaded.set(sessionId, done));
    await send("Page.navigate", { url: pathToFileURL(copy).href }, sessionId);
    await load;
    await send("Runtime.evaluate", { expression: `document.fonts.ready.then(() => (${unkerned})(${JSON.stringify(FONT_ALIASES.flatMap(([, list]) => list.map((f) => f.toLowerCase())))})).then(() => {})`, awaitPromise: true }, sessionId);
    const r = await send("Page.printToPDF", {
      printBackground: true,
      preferCSSPageSize: true,
      transferMode: "ReturnAsStream",
      scale: o.scale ?? 1,
      paperWidth: o.width / 96,
      paperHeight: o.height / 96,
      marginTop: o.margin.top / 96,
      marginRight: o.margin.right / 96,
      marginBottom: o.margin.bottom / 96,
      marginLeft: o.margin.left / 96,
      displayHeaderFooter: !!o.displayHeaderFooter,
      headerTemplate: o.headerTemplate ?? "<span></span>",
      footerTemplate: o.footerTemplate ?? "<span></span>",
    }, sessionId);
    const chunks = [];
    for (;;) {
      const part = await send("IO.read", { handle: r.stream, size: 1 << 18 }, sessionId);
      if (part.data) chunks.push(Buffer.from(part.data, part.base64Encoded ? "base64" : "utf8"));
      if (part.eof) break;
    }
    await send("IO.close", { handle: r.stream }, sessionId);
    await send("Target.closeTarget", { targetId });
    return Buffer.concat(chunks);
  };
  const close = async () => {
    socket.close();
    child.kill();
    await new Promise((done) => child.on("exit", done));
    fs.rmSync(profile, { recursive: true, force: true });
  };
  return { version, print, close };
}

/** Words as [page, x, baseline, text], in px from the top left of the page. */
async function chromiumWords(file) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0, useSystemFonts: false }).promise;
  // pdf.js knows the baselines, pdftotext where the words are.
  const lines = [];
  for (let k = 1; k <= doc.numPages; k++) {
    const page = await doc.getPage(k);
    const { items } = await page.getTextContent();
    lines.push(items.filter((i) => i.str.trim()).map((i) => [i.transform[4] / 0.75, (page.view[3] - i.transform[5]) / 0.75, i.width / 0.75]));
  }
  const out = [];
  let page = -1;
  for (const line of execFileSync("pdftotext", ["-bbox", file, "-"], { maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] }).toString().split("\n")) {
    if (line.includes("<page ")) page++;
    const m = /xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="[-\d.]+" yMax="([-\d.]+)">(.*)<\/word>/.exec(line);
    if (!m) continue;
    const text = m[4].replace(/&(lt|gt|quot|amp|apos|#39);/g, (_, n) => ({ lt: "<", gt: ">", quot: '"', amp: "&" })[n] ?? "'").replaceAll("\u00ad", "").replaceAll("\u2010", "-");
    const [x, top, bottom] = m.slice(1, 4).map((v) => v / 0.75);
    const guess = bottom - (bottom - top) * 0.19;
    const far = ([a, b, w]) => Math.abs(b - guess) + Math.max(0, a - x - 1, x - a - w - 1);
    const y = lines[page]?.length ? lines[page].reduce((best, l) => (far(l) < far(best) ? l : best))[1] : guess;
    out.push([page, +x.toFixed(2), +y.toFixed(2), text]);
  }
  return { pages: page + 1, words: out };
}

function pageName(file) {
  const base = path.basename(file, ".html");
  return base === "index" ? path.basename(path.dirname(path.resolve(file))) : base;
}

const pctOf = (right, total, ok) => (total ? (right / total) * 100 : ok ? 100 : 0);

function readTable(file) {
  const map = new Map();
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = /^\|\s*`?([^`|]+?)`?\s*\|\s*([\d.]+)%\s*\|\s*(\d+)\s*\/\s*(\d+)\s*\|/.exec(line);
    if (m) map.set(m[1].trim(), { pct: +m[2], right: +m[3], total: +m[4] });
  }
  return map;
}

const harfbuzz = fs.readFileSync(path.join(root, "node_modules/harfbuzzjs/dist/harfbuzz.wasm"));
const browser = await chromium();
const scratch = process.env.COMPARE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "compare-out-"));
fs.mkdirSync(scratch, { recursive: true });
const results = [];
let next = 0;
const worker = async () => {
  while (next < files.length) {
    const file = files[next++];
    const name = pageName(file);
    const abs = path.resolve(file);
    const json = abs.replace(/\.html$/, ".json");
    const o = fs.existsSync(json) ? { ...PAGE, ...JSON.parse(fs.readFileSync(json, "utf8")) } : PAGE;
    const reference = path.join(scratch, name + ".chrome.pdf");
    fs.writeFileSync(reference, await browser.print(abs, o));
    const expected = await chromiumWords(reference);
    if (save) {
      fs.mkdirSync(path.join(root, "test/expected"), { recursive: true });
      fs.writeFileSync(path.join(root, "test/expected", name + ".json"), JSON.stringify(expected).replaceAll("],[", "],\n[") + "\n");
    }
    const notes = [];
    let bytes;
    try {
      bytes = await pdf(fs.readFileSync(abs), {
        tagged: false,
        ...o,
        assets: dirFiles(path.dirname(abs), { maxAssetBytes: 1 << 26, maxTotalAssetBytes: 1 << 28 }),
        fonts: liberation,
        hyphenate,
        harfbuzz,
        onWarning: (w) => notes.push(w.message),
      });
    } catch (e) {
      const r = { name, right: 0, total: expected.words.length, pct: 0, pages: 0, expectedPages: expected.pages, diff: [e.message], notes, error: e.message };
      results.push(r);
      if (!table) console.log(`✗ ${name}: 0.0% (0/${expected.words.length} words) — ${e.message}`);
      continue;
    }
    fs.writeFileSync(path.join(scratch, name + ".blood.pdf"), bytes);
    const actual = words(bytes);
    const { right, total, diff } = match(expected, actual, tolerance);
    const pct = pctOf(right, total, !diff.length);
    results.push({ name, right, total, pct, pages: actual.pages, expectedPages: expected.pages, diff, notes });
    if (!table) {
      const warn = notes.length ? " — " + [...new Set(notes)].join("; ") : "";
      console.log([
        `${diff.length ? "✗" : "✓"} ${name}: ${pct.toFixed(1)}% (${right}/${total} words)${warn}`,
        ...diff.slice(0, limit).map((f) => "    " + f),
      ].join("\n"));
    }
  }
};
await Promise.all(Array.from({ length: Math.min(4, files.length) }, worker));
await browser.close();

results.sort((a, b) => b.pct - a.pct || b.total - a.total || a.name.localeCompare(b.name));
const totalRight = results.reduce((n, r) => n + r.right, 0);
const totalWords = results.reduce((n, r) => n + r.total, 0);
const agreed = results.filter((r) => !r.diff.length).length;

if (table) {
  console.log("| Page | Match | Words | Pages |");
  console.log("|---|---:|---:|---:|");
  for (const r of results) {
    console.log(`| \`${r.name}\` | ${r.pct.toFixed(1)}% | ${r.right} / ${r.total} | ${r.pages} / ${r.expectedPages} |`);
  }
  console.log(`\nTotal: ${totalRight} / ${totalWords} words (${pctOf(totalRight, totalWords, true).toFixed(1)}%), ${agreed} of ${results.length} pages agree — ${browser.version}`);
} else {
  console.log(`${agreed} of ${results.length} agree (${totalRight}/${totalWords} words, ${pctOf(totalRight, totalWords, true).toFixed(1)}%); PDFs are in ${scratch}`);
}

if (check) {
  const prev = readTable(check);
  const worse = [], better = [];
  for (const r of results) {
    const old = prev.get(r.name);
    if (!old) continue;
    const now = +r.pct.toFixed(1);
    if (now < old.pct || (r.error && old.pct > 0)) worse.push({ ...r, old });
    else if (now > old.pct) better.push({ ...r, old });
  }
  const lines = [`Compared ${results.length} pages with ${browser.version} against ${check}: ${totalRight}/${totalWords} words (${pctOf(totalRight, totalWords, true).toFixed(1)}%).`];
  if (worse.length) {
    lines.push("", `Worse (${worse.length}):`, ...worse.map((r) => `- \`${r.name}\`: ${r.old.pct.toFixed(1)}% -> ${r.pct.toFixed(1)}% (${r.right}/${r.total} words${r.error ? `, ${r.error}` : ""})`));
  }
  if (better.length) {
    lines.push("", `Better (${better.length}):`, ...better.map((r) => `- \`${r.name}\`: ${r.old.pct.toFixed(1)}% -> ${r.pct.toFixed(1)}% (${r.right}/${r.total} words)`));
  }
  if (!worse.length && !better.length) lines.push("No page changed.");
  console.log("\n" + lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
  if (worse.length) process.exitCode = 1;
}
