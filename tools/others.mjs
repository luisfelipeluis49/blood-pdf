// Measures blood-pdf beside Puppeteer, WeasyPrint and Dompdf, for docs/compare.md:
//   node tools/bench.mjs --runs=1 --save=folder      writes the documents
//   PUPPETEER=… PYTHON=… PHP=… DOMPDF=… node tools/others.mjs folder/invoice.html [more.html] [--runs=n]
//
// PUPPETEER is the folder of the installed package, PYTHON an interpreter that has WeasyPrint, PHP an interpreter and DOMPDF the
// autoload.inc.php of its release. What isn't set is left out. BLOOD can point at another copy of blood-pdf.
// "first" is the time from the start of the process to its first PDF, with the start of the browser if there is one;
// "later" is the median of what the next ones take in the same process. The tools take turns, so that they see the same machine.
// All print A4 with margins of 15 mm, unless the document has a page size of its own, with backgrounds, compressed and without tags.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const { PUPPETEER, PYTHON, PHP, DOMPDF, BLOOD = fileURLToPath(new URL("..", import.meta.url)) } = process.env;
const margin = { top: "15mm", right: "15mm", bottom: "15mm", left: "15mm" };
const options = { format: "A4", margin, printBackground: true, preferCSSPageSize: true, tagged: false };
const js = (start, print, end = "") => `import fs from "node:fs"; const [file, out, runs] = process.argv.slice(2), html = fs.readFileSync(file, "utf8"), times = []; let u;
${start}
for (let i = 0; i < runs; i++) { const t = performance.now(); u = ${print}; times.push(performance.now() - t); }
fs.writeFileSync(out, u); console.log(JSON.stringify(times)); ${end}`;
const at = (...p) => JSON.stringify(pathToFileURL(path.join(...p)).href), css = "@page { size: A4; margin: 15mm }";

const tools = {
  "blood-pdf": [process.execPath, "blood.mjs", js(`const { pdf } = await import(${at(BLOOD, "js/mod.js")});`, `await pdf(html, ${JSON.stringify({ ...options, compress: true })})`)],
  Puppeteer: PUPPETEER && [process.execPath, "puppeteer.mjs", js(`const { default: puppeteer } = await import(${at(PUPPETEER, "lib/puppeteer/puppeteer.js")}); const browser = await puppeteer.launch({ args: ["--no-sandbox"] });
const print = async () => { const page = await browser.newPage(); await page.setContent(html); const bytes = await page.pdf(${JSON.stringify(options)}); await page.close(); return bytes; };`, "await print()", "await browser.close();")],
  WeasyPrint: PYTHON && [PYTHON, "weasy.py", `import json, sys, time
from weasyprint import CSS, HTML
file, out, runs = sys.argv[1:]
html, times = open(file, encoding="utf8").read(), []
for _ in range(int(runs)):
    t = time.perf_counter()
    u = HTML(string=html).write_pdf(stylesheets=[CSS(string=${JSON.stringify(css)})])
    times.append((time.perf_counter() - t) * 1000)
open(out, "wb").write(u)
print(json.dumps(times))`],
  Dompdf: PHP && DOMPDF && [PHP, "dom.php", `<?php
ini_set("memory_limit", "-1");
require ${JSON.stringify(DOMPDF)};
[, $file, $out, $runs] = $argv;
$html = str_replace("<style>", "<style>${css}", file_get_contents($file));
for ($i = 0; $i < $runs; $i++) {
  $t = microtime(true);
  $d = new Dompdf\\Dompdf();
  $d->setPaper("A4");
  $d->loadHtml($html);
  $d->render();
  $u = $d->output();
  $times[] = (microtime(true) - $t) * 1000;
}
file_put_contents($out, $u);
echo json_encode($times);`],
};

const dir = process.env.OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "others-"));
fs.mkdirSync(dir, { recursive: true });
const args = process.argv.slice(2), runs = +(args.find((a) => a.startsWith("--runs="))?.slice(7) ?? 5);
const median = (xs) => { xs.sort((a, b) => a - b); const m = xs.length >> 1; return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2; }, ms = (x) => (Number.isNaN(x) ? "–" : x < 10 ? x.toFixed(1) : x.toFixed(0)).padStart(7);
for (const file of args.filter((a) => !a.startsWith("--"))) {
  const found = {};
  // Every round starts each process twice: for one PDF, which is "first", and for the later ones.
  for (let k = 0; k < Math.min(3, runs); k++) for (const [name, tool] of Object.entries(tools)) {
    if (!tool) continue;
    const [program, script, code] = tool, out = path.join(dir, `${path.basename(file, ".html")}.${name}.pdf`), f = (found[name] ??= { first: [], later: [], out });
    fs.writeFileSync(path.join(dir, script), code);
    // Until the numbers are there: what a tool needs to close itself doesn't count.
    const go = (n) => new Promise((done, fail) => {
      const t = performance.now(), child = spawn(program, [path.join(dir, script), path.resolve(file), out, n], { stdio: ["ignore", "pipe", "inherit"] });
      let time, text = "";
      child.stdout.on("data", (d) => { time ??= performance.now() - t; text += d; });
      child.on("close", (code) => (code ? fail(new Error(`${name} ended with ${code}`)) : done([time, ...JSON.parse(text).slice(1)])));
    });
    f.first.push((await go(1))[0]);
    if (runs > 1) f.later.push(...(await go(runs)).slice(1));
  }
  for (const [name, f] of Object.entries(found)) {
    const pages = /Pages: +(\d+)/.exec(execFileSync("pdfinfo", [f.out], { encoding: "utf8" }))[1];
    console.log(`${path.basename(file, ".html").padEnd(18)} ${name.padEnd(10)} first ${ms(median(f.first))} ms  later ${ms(median(f.later))} ms  ${pages.padStart(4)} pages  ${(fs.statSync(f.out).size / 1000).toFixed(0).padStart(5)} KB`);
  }
}
