import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import files from "../lang/index.js";
import { hyphenate, hyphenateWith } from "../mod.js";
import de from "../lang/de.js";
import en from "../lang/en-gb.js";

const json = (name) => JSON.parse(fs.readFileSync(new URL(name, import.meta.url), "utf8"));
const joined = async (word, lang) => (await hyphenate(word, lang))?.join("-") ?? word;

test("words break where Chromium breaks them", async () => {
  const { chromium, own } = json("words.json");
  for (const [lang, words] of Object.entries({ ...chromium, ...own })) {
    assert.deepEqual(await Promise.all(words.map((w) => joined(w.replaceAll("-", ""), lang))), words, lang);
  }
  const seen = new Set([...Object.keys(chromium), ...Object.keys(own)]);
  assert.deepEqual(Object.keys(files).filter((lang) => !seen.has(lang)), []);
});

test("what stays whole", async () => {
  for (const [word, lang] of [["Philadelphia", "en"], ["naïveté", "en"], ["table's", "en"], ["ruhig", "xx"], ["Silbentrennung", ""], ["Silbentrennung", "constructor"], ["Абвгдежз", "de"], ["auto", "de"], ["", "de"], ["İstanbulda", "de"]]) {
    assert.equal(await hyphenate(word, lang), undefined, word);
  }
  // Long and strange words cost little.
  const t = performance.now();
  assert.equal((await hyphenate("tabel".repeat(20000), "de")).join("").length, 100000);
  assert.ok(performance.now() - t < 2000);
});

test("a word keeps its letters", async () => {
  assert.deepEqual(await hyphenate("SILBENTRENNUNG", "de-CH"), ["SIL", "BEN", "TREN", "NUNG"]);
  assert.deepEqual(await hyphenate("aujourd’hui", "fr"), ["au", "jour", "d’hui"]);
  assert.deepEqual(await hyphenate("aujourd'hui", "FR-ca"), ["au", "jour", "d'hui"]);
});

test("hyphenateWith has only the languages it gets", () => {
  const split = hyphenateWith(de, en);
  assert.deepEqual(split("Silbentrennung", "de-1901"), ["Sil", "ben", "tren", "nung"]);
  assert.deepEqual(split("hyphenation", "en-US"), ["hy", "phen", "a", "tion"]);
  assert.equal(split("organisation", "fr"), undefined);
  assert.equal(split("organisation", ""), undefined);
});

test("both registries get all languages", () => {
  const npm = json("../package.json"), jsr = json("../jsr.json");
  assert.equal(jsr.version, npm.version);
  assert.deepEqual(Object.keys(jsr.exports).sort(), [".", ...Object.keys(files).map((lang) => `./${lang}`)].sort());
  for (const lang in files) {
    const text = fs.readFileSync(new URL(`../lang/${lang}.js`, import.meta.url), "utf8");
    assert.match(text, /licen[cs]e|permitted|freely/i, lang);
  }
});
