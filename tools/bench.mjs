// Compares the speed of blood-pdf with another package that has the same `pdf(html, options)`:
//   node tools/bench.mjs [--runs=n] [--save=folder] [path/to/other/package/mod.mjs]
//
// Every document is rendered in fresh processes, by one engine after the other, so that both see the same machine.
// "first" is the first render of a process, "warm" the median of the later ones. `--save` writes the documents to a
// folder, for `node tools/workers.mjs`, which measures the CPU time in the runtime of Cloudflare Workers.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const words = "the quick brown fox jumps over a lazy dog while seven wizards pack my box with five dozen jugs of fine liquid".split(" ");
/** The same "random" text every time. */
function writer() {
  let s = 7;
  const next = (n) => (s = (s * 48271) % 2147483647) % n;
  const text = (n) => Array.from({ length: n }, () => words[next(words.length)]).join(" ");
  const money = () => (next(1e7) / 100).toFixed(2);
  return { next, text, money };
}

const STYLE = `body{font:11px/1.4 Arial,sans-serif;color:#223}h1{font-size:22px}h2{font-size:15px;margin:14px 0 4px}
table{width:100%;border-collapse:collapse}th{background:#eef;text-align:left}td,th{padding:4px 6px;border-bottom:1px solid #ddd}
.n{text-align:right}.cards{display:flex;gap:10px}.cards div{flex:1;border:1px solid #ccd;border-radius:6px;padding:8px}.total{font-weight:bold}`;
const rows = (w, n) => Array.from({ length: n }, (_, i) => `<tr><td>${i + 1}<td>${w.text(3)}<td class=n>${w.next(90)}<td class=n>${w.money()}`).join("");
const page = (body, more = "") => `<!doctype html><title>Benchmark</title><style>${STYLE}${more}</style>${body}`;
const head = "<thead><tr><th>#<th>Article<th class=n>Pieces<th class=n>Price</thead>";

const documents = {
  invoice: () => {
    const w = writer();
    return page(`<h1>Invoice 1042</h1><div class=cards><div>${w.text(12)}</div><div>${w.text(12)}</div></div><h2>Articles</h2><table>${head}${rows(w, 18)}<tr class=total><td><td>Total<td><td class=n>${w.money()}</table><p>${w.text(60)}</p>`);
  },
  report: () => {
    const w = writer();
    return page(Array.from({ length: 20 }, (_, i) => `<h2>${i + 1}. ${w.text(4)}</h2><p>${w.text(120)}</p><div class=cards><div>${w.text(9)}</div><div>${w.text(9)}</div><div>${w.text(9)}</div></div><ul><li>${w.text(8)}<li>${w.text(20)}</ul><table>${head}${rows(w, 12)}</table>`).join(""));
  },
  "300 pages of text": () => {
    const w = writer();
    return page(Array.from({ length: 660 }, (_, i) => `<h2>${i + 1}. ${w.text(4)}</h2>${Array.from({ length: 6 }, () => `<p>${w.text(90)}</p>`).join("")}`).join(""));
  },
  "300 pages of table": () => {
    const w = writer();
    return page(`<table>${head}${rows(w, 12500)}</table>`);
  },
  "300 pages striped": () => {
    const w = writer();
    return page(`<table>${head}${rows(w, 12500)}</table>`, "tr:nth-child(even){background:#f4f6fa}");
  },
};
const options = { format: "A4", printBackground: true, tagged: false, margin: { top: "15mm", right: "15mm", bottom: "15mm", left: "15mm" } };

if (process.argv[2] === "--child") {
  const [, , , module, name, count] = process.argv;
  const { pdf } = await import(module);
  const html = documents[name]();
  const times = [];
  let bytes;
  for (let k = 0; k < +count; k++) {
    const start = performance.now();
    bytes = await pdf(html, options);
    times.push(performance.now() - start);
  }
  const pages = (Buffer.from(bytes).toString("latin1").match(/\/Type ?\/Page\b(?!s)/g) ?? []).length;
  console.log(JSON.stringify({ times, pages, size: bytes.length }));
} else {
  const args = process.argv.slice(2);
  const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const runs = +(option("runs") ?? 5);
  const save = option("save");
  const other = args.find((a) => !a.startsWith("--"));
  const self = fileURLToPath(import.meta.url);
  const engines = { "blood-pdf": new URL("../js/mod.js", import.meta.url).href };
  if (other) engines.other = pathToFileURL(path.resolve(other)).href;
  const median = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1];
  const ms = (x) => x.toFixed(x < 10 ? 1 : 0).padStart(6);

  for (const [name, make] of Object.entries(documents)) {
    if (save) {
      const file = path.join(save, name.replaceAll(" ", "-"));
      fs.writeFileSync(file + ".html", make());
      fs.writeFileSync(file + ".json", JSON.stringify(options));
    }
    const found = Object.fromEntries(Object.keys(engines).map((e) => [e, []]));
    for (let k = 0; k < runs; k++) {
      for (const [e, module] of Object.entries(engines)) found[e].push(JSON.parse(execFileSync(process.execPath, [self, "--child", module, name, "4"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })));
    }
    for (const [e, list] of Object.entries(found)) {
      const { pages, size } = list[0];
      console.log(`${name.padEnd(19)} ${e.padEnd(9)} ${String(pages).padStart(4)} pages  first ${ms(median(list.map((r) => r.times[0])))} ms  warm ${ms(median(list.map((r) => median(r.times.slice(1)))))} ms  ${(size / 1000).toFixed(0)} KB`);
    }
  }
}
