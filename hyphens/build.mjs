// Makes the files in lang/ from the hyphenation patterns of TeX: node hyphens/build.mjs [--check] <folder of tex-hyphen>
//
// Get them with: git clone https://github.com/hyphenation/tex-hyphen && git -C tex-hyphen checkout 5684c0f51c0b81133db2efbe60a408b4155a3ff5
//
// American English comes from tex/, as in Chromium: Knuth's own patterns, and the exceptions of the TeX Users Group.
// Left out are the languages whose patterns only have the licences LPPL, GPL, LGPL or MPL, or none.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const check = args[0] === "--check" && args.shift();
const from = path.join(args[0], "hyph-utf8/tex/generic/hyph-utf8/patterns/tex");
const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const to = here("lang/");

/** The names there, where they differ. */
const FILES = { el: "el-monoton", fi: "fi-x-school", mn: "mn-cyrl", nb: "no", de: "de-1996" };
const LANGS = "af as be bg bn cy da de de-1901 de-ch-1901 el en-gb en-us es et eu fi fr fur ga gl gu hi it ka kk kn la lt ml mn mr nb nl oc or pa pl pt rm sa sk sl sq ta te tk uk".split(" ");

let bad = 0;
const known = new Set();
function write(name, text) {
  const file = path.join(to, name);
  known.add(name);
  if (!check) fs.writeFileSync(file, text);
  else if (fs.readFileSync(file, "utf8") !== text) bad++, console.log(`${name} is not what this script makes`);
}

for (const lang of LANGS) {
  const name = `hyph-${FILES[lang] ?? lang}.tex`;
  const sources = lang === "en-us"
    ? [["hyphen.tex by Donald E. Knuth, https://ctan.org/tex-archive/systems/knuth/dist/lib", here("tex/hyphen.tex")], ["ushyphex.tex of https://ctan.org/pkg/hyphenex", here("tex/ushyphex.tex")]]
    : [[`${name} of https://github.com/hyphenation/tex-hyphen`, path.join(from, name)]];
  const texts = sources.map(([, file]) => fs.readFileSync(file, "utf8"));
  const body = texts.join("\n").replace(/(?<!\\)%.*/g, "");
  const list = (what) => [...body.matchAll(new RegExp(`\\\\${what}\\s*\\{([^}]*)\\}`, "g"))].flatMap((m) => m[1].split(/\s+/).filter(Boolean));
  // The comment at the top, with who wrote the patterns and the licence, stays as it is. Only what it says to TeX goes.
  const about = texts.map((tex, i) => `From ${sources[i][0]}, written in another form by hyphens/build.mjs:\n\n${/^(?:%.*\n|\s*\n)*?(?=% *===|[^%\s])/.exec(tex)[0].replace(/^%+ ?/gm, "").replace(/^(texlive|hyphenmins):.*\n(?:[ \t]+.*\n|\n(?=[ \t]))*/gm, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim()}`).join("\n\n");
  if (!/licen[cs]e|permitted|freely/i.test(about) || about.includes("*/")) throw new Error(`${name}: no licence at its top`);

  // Patterns with their numbers in the same places stand together, so the numbers are written once: "001/2" goes with
  // letters by twos. Sorted, so that they pack well.
  const groups = {};
  for (const p of list("patterns")) {
    let letters = "", numbers = "", number = "0";
    for (const c of p) {
      if (c >= "0" && c <= "9") number = c;
      else {
        letters += c;
        numbers += number.padEnd(c.length, "0");
        number = "0";
      }
    }
    (groups[(numbers + number).replace(/0+$/, "").padEnd(1, "0") + "/" + letters.length] ??= new Set()).add(letters);
  }
  const keys = Object.keys(groups).sort((a, b) => a.split("/")[1] - b.split("/")[1] || (a < b ? -1 : 1));
  write(`${lang}.js`, `/* @ts-self-types="../language.d.ts" */
/*
${about}
*/
export default {
  lang: "${lang}",
  words: ${JSON.stringify([...new Set(list("hyphenation"))].join(" "))},
  patterns: {
${keys.map((k) => `    ${JSON.stringify(k)}: ${JSON.stringify([...groups[k]].sort().join(""))},\n`).join("")}  },
};
`);
}
// Written out, so that bundlers find the files.
write("index.js", `// Made by hyphens/build.mjs.
export default {
${LANGS.map((lang) => `  ${JSON.stringify(lang)}: () => import("./${lang}.js"),\n`).join("")}};
`);
for (const f of fs.readdirSync(to)) if (!known.has(f)) bad++, console.log(`${f} is not from this script`);
if (bad) process.exit(1);
