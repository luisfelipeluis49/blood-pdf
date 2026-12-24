// Compares the engine with Chromium: node tools/compare.mjs [--save] [--all] [--limit=px] file.html...
//
// Prints how far each word is from where Chromium puts it. Options for a file come from the .json next to it;
// without one the page is 600 x 800 px with margins of 40 px, which both sides represent exactly.
// `--save` records Chromium's positions in test/expected/, which test/cases.test.mjs checks against.
// Needs `npm install`, `pdftotext` and a Chromium: set CHROME, or have Playwright's headless shell installed.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { liberation } from "../fonts/mod.js";
import { pdf } from "../js/mod.js";
import { compare, PAGE, words } from "../test/words.mjs";

const args = process.argv.slice(2);
const save = args.includes("--save");
const limit = args.includes("--all") ? 1e9 : 8;
const tolerance = +(args.find((a) => a.startsWith("--limit="))?.slice(8) ?? 1);
const files = args.filter((a) => !a.startsWith("--"));
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const dir = path.join(os.homedir(), ".cache/ms-playwright");
  const found = fs.readdirSync(dir).filter((d) => d.startsWith("chromium_headless_shell-")).sort().at(-1);
  return path.join(dir, found, "chrome-headless-shell-linux64/chrome-headless-shell");
}

/** Starts Chromium; returns a function that prints a page. */
async function chromium() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "compare-"));
  const child = spawn(findChrome(), ["--remote-debugging-port=0", "--no-sandbox", "--disable-gpu", "--user-data-dir=" + profile, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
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
  let last = 0;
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
  const print = async (file, o) => {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Page.enable", {}, sessionId);
    // Standard PDF fonts do not kern, so the reference should not either.
    const plain = "<style>*,*::before,*::after{font-kerning:none!important;font-variant-ligatures:none!important}</style>";
    const copy = path.join(profile, path.basename(file));
    fs.writeFileSync(copy, fs.readFileSync(file, "utf8").replace(/^<!doctype[^>]*>/i, (m) => m + plain));
    const load = new Promise((done) => loaded.set(sessionId, done));
    await send("Page.navigate", { url: "file://" + copy }, sessionId);
    await load;
    const r = await send("Page.printToPDF", {
      printBackground: true,
      preferCSSPageSize: true,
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
    await send("Target.closeTarget", { targetId });
    return Buffer.from(r.data, "base64");
  };
  const close = async () => {
    socket.close();
    child.kill();
    await new Promise((done) => child.on("exit", done));
    fs.rmSync(profile, { recursive: true, force: true });
  };
  return { print, close };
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
  for (const line of execFileSync("pdftotext", ["-bbox", file, "-"], { maxBuffer: 1 << 28 }).toString().split("\n")) {
    if (line.includes("<page ")) page++;
    const m = /xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="[-\d.]+" yMax="([-\d.]+)">(.*)<\/word>/.exec(line);
    if (!m) continue;
    const text = m[4].replace(/&(lt|gt|quot|amp|apos|#39);/g, (_, n) => ({ lt: "<", gt: ">", quot: '"', amp: "&" })[n] ?? "'").replaceAll("\u00ad", "").replaceAll("\u2010", "-");
    const [x, top, bottom] = m.slice(1, 4).map((v) => v / 0.75);
    const guess = bottom - (bottom - top) * 0.19;
    const far = ([a, b, w]) => Math.abs(b - guess) + Math.max(0, a - x - 1, x - a - w - 1);
    const y = lines[page].reduce((best, l) => (far(l) < far(best) ? l : best))[1];
    out.push([page, +x.toFixed(2), +y.toFixed(2), text]);
  }
  return { pages: page + 1, words: out };
}

const browser = await chromium();
const scratch = process.env.COMPARE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "compare-out-"));
fs.mkdirSync(scratch, { recursive: true });
let bad = 0;
await Promise.all(files.map(async (file) => {
  const name = path.basename(file, ".html");
  const json = file.replace(/\.html$/, ".json");
  const o = fs.existsSync(json) ? { ...PAGE, ...JSON.parse(fs.readFileSync(json, "utf8")) } : PAGE;
  const reference = path.join(scratch, name + ".chrome.pdf");
  fs.writeFileSync(reference, await browser.print(file, o));
  const notes = [];
  let bytes;
  try {
    bytes = await pdf(fs.readFileSync(file), { tagged: false, ...o, fonts: liberation, onWarning: (w) => notes.push(w.message) });
  } catch (e) {
    console.log(`${name}: ${e.message}`);
    bad++;
    return;
  }
  fs.writeFileSync(path.join(scratch, name + ".blood.pdf"), bytes);
  const expected = await chromiumWords(reference);
  if (save) {
    fs.mkdirSync(path.join(root, "test/expected"), { recursive: true });
    fs.writeFileSync(path.join(root, "test/expected", name + ".json"), JSON.stringify(expected).replaceAll("],[", "],\n[") + "\n");
  }
  const found = compare(expected, words(bytes), tolerance);
  if (found.length) bad++;
  console.log([`${found.length ? "✗" : "✓"} ${name}${found.length ? `: ${found.length} of ${expected.words.length} words` : ""}${notes.length ? " — " + notes.join("; ") : ""}`, ...found.slice(0, limit).map((f) => "    " + f)].join("\n"));
}));
await browser.close();
console.log(`${files.length - bad} of ${files.length} agree; PDFs are in ${scratch}`);
