// Asks Chromium where it breaks the words in words.json, and says which ones break elsewhere here:
// CHROME=<headless shell> node hyphens/test/record.mjs [--save]
//
// Every word stands in boxes from 0 px to its own width, since Chromium only shows the last place that fits in.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hyphenate } from "../mod.js";

const list = new URL("words.json", import.meta.url);

function script(words) {
  const found = {}, range = document.createRange();
  for (const lang in words) {
    const place = document.createElement("section");
    place.lang = lang;
    document.body.append(place);
    found[lang] = words[lang].map((word) => {
      const box = (width) => {
        const d = document.createElement("div");
        d.style.width = width;
        d.textContent = word;
        place.append(d);
        return d;
      };
      const boxes = [], whole = box("max-content").getBoundingClientRect().width;
      for (let x = 0; x < whole; x += 3) boxes.push(box(x + "px"));
      const at = new Set();
      for (const b of boxes) {
        let top = null;
        for (let i = 0; i < word.length; i++) {
          range.setStart(b.firstChild, i);
          range.setEnd(b.firstChild, i + 1);
          const r = [...range.getClientRects()].at(-1);
          if (!r?.height) continue;
          top ??= r.top;
          if (r.top > top + 3) {
            at.add(i);
            break;
          }
        }
      }
      place.textContent = "";
      return word.split("").map((c, i) => (at.has(i) ? "-" : "") + c).join("");
    });
    place.remove();
  }
  document.body.textContent = "";
  const out = document.createElement("pre");
  out.textContent = JSON.stringify(found);
  document.body.append(out);
}

/** The words of each language with a "-" wherever Chromium can break them. */
export function ask(words) {
  // Chromium from a snap sees nothing outside of the home directory.
  const dir = fs.mkdtempSync(path.join(process.env.CI ? os.tmpdir() : os.homedir(), "blood-pdf-hyphens-"));
  try {
    const page = path.join(dir, "page.html");
    fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>section { font: 20px Arial; hyphens: auto }</style><body><script>(${script})(${JSON.stringify(words).replace(/</g, "\\u003c")})</script>`);
    const dom = execFileSync(process.env.CHROME, ["--headless", "--no-sandbox", "--disable-gpu", `--user-data-dir=${path.join(dir, "profile")}`, "--dump-dom", `file://${page}`], { maxBuffer: 1e9, stdio: ["ignore", "pipe", "ignore"] }).toString();
    return JSON.parse(/<pre>(.*)<\/pre>/s.exec(dom)[1]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  const { chromium, own } = JSON.parse(fs.readFileSync(list, "utf8"));
  const found = ask(Object.fromEntries(Object.entries(chromium).map(([lang, words]) => [lang, words.map((w) => w.replaceAll("-", ""))])));
  for (const lang in found) {
    const other = [];
    for (const w of found[lang]) {
      const here = (await hyphenate(w.replaceAll("-", ""), lang))?.join("-") ?? w.replaceAll("-", "");
      if (here !== w) other.push(`${here} (${w})`);
    }
    if (other[0]) console.log(`${lang}: ${other.join(", ")}`);
  }
  if (process.argv.includes("--save")) fs.writeFileSync(list, format({ chromium: found, own }));
}

export function format(all) {
  const part = (words) => Object.entries(words).map(([lang, w]) => `    ${JSON.stringify(lang)}: ${JSON.stringify(w)}`).join(",\n");
  return `{\n  "chromium": {\n${part(all.chromium)}\n  },\n  "own": {\n${part(all.own)}\n  }\n}\n`;
}
