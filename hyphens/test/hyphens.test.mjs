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

test("Swiss German, script-specific tags, and Portuguese BCP-47 fallback", async () => {
  // Modern Swiss German de-CH uses de-ch-1901 (not Germany's de-1996 ß patterns).
  assert.deepEqual(await hyphenate("Zuckerbäcker", "de-CH"), await hyphenate("Zuckerbäcker", "de-ch-1901"));
  assert.deepEqual(await hyphenate("Zuckerbäcker", "de-CH"), ["Zucker", "bäcker"]);
  assert.deepEqual(await hyphenate("Zuckerbäcker", "de"), ["Zu", "cker", "bä", "cker"]);
  // Traditional vertical Mongolian and polytonic Greek must not fall back to Cyrillic mn or monotonic el.
  assert.equal(await hyphenate("монгол", "mn-Mong"), undefined);
  assert.equal(await hyphenate("монгол", "mn-Mong-MN"), undefined);
  assert.equal(await hyphenate("άνθρωπος", "el-polyton"), undefined);
  assert.equal(await hyphenate("άνθρωπος", "el-GR-polyton"), undefined);
  // Monotonic Greek and Cyrillic Mongolian still work.
  assert.ok(Array.isArray(await hyphenate("άνθρωπος", "el-monoton")));
  // Portuguese variants fall back to pt.
  assert.deepEqual(await hyphenate("organização", "pt-BR"), await hyphenate("organização", "pt"));
  assert.deepEqual(await hyphenate("organização", "pt-PT"), await hyphenate("organização", "pt"));
  // Non-matching script tags return undefined even with hyphenateWith.
  const mn = (await import("../lang/mn.js")).default;
  const el = (await import("../lang/el.js")).default;
  const pt = (await import("../lang/pt.js")).default;
  const split = hyphenateWith(de, en, mn, el, pt);
  assert.deepEqual(split("Zuckerbäcker", "de-CH"), ["Zu", "cker", "bä", "cker"]);
  assert.equal(split("монгол", "mn-Mong"), undefined);
  assert.equal(split("άνθρωπος", "el-polyton"), undefined);
  assert.deepEqual(split("organização", "pt-BR"), split("organização", "pt-PT"));
});

test("words whose lowercase form changes UTF-16 length map break indices back", async () => {
  // Turkish dotted capital İ (U+0130) lowercases to "i\u0307" (1 -> 2 UTF-16 code units).
  // In German, U+0307 is not in the alphabet so the word still stays whole.
  assert.equal(await hyphenate("İstanbulda", "de"), undefined);
  // With a language whose alphabet contains i and U+0307, breaks map back without splitting İ.
  const custom = {
    lang: "tr",
    words: "",
    // Pattern indices sit before each UTF-16 code unit:
    // - "01/2" puts 1 inside i\u0307 (must be ignored so İ is never split).
    // - "0001/3" puts 1 after i\u0307s -> breaks "İs|tan".
    // - "0001/4" puts 1 after tan -> breaks "tan|bul".
    // - "001/5" puts 1 before i\u0307z -> breaks "bul|İzmir".
    patterns: { "01/2": "i\u0307", "0001/3": "i\u0307s", "0001/4": "tanb", "001/5": "uli\u0307z", "0/3": "mir" },
  };
  const split = hyphenateWith(custom);
  // Single İ at start: break inside i\u0307 (offset 1) is ignored; valid breaks map back accurately.
  const parts = split("İstanbul", "tr");
  assert.deepEqual(parts, ["İs", "tan", "bul"]);
  assert.equal(parts.join(""), "İstanbul");
  // Multiple İ characters in one word keep every original UTF-16 offset aligned.
  const multi = split("İstanbulİzmir", "tr");
  assert.deepEqual(multi, ["İs", "tan", "bul", "İzmir"]);
  assert.equal(multi.join(""), "İstanbulİzmir");
  // Exceptions dictionary (`words`) also maps back to original UTF-16 indices.
  const withExceptions = {
    lang: "tr",
    words: "i\u0307s-tan-bul",
    patterns: { "0/1": "i\u0307stanbu" },
  };
  assert.deepEqual(hyphenateWith(withExceptions)("İstanbul", "tr"), ["İs", "tan", "bul"]);
  // Mid-word İ does not shift breaks before or after it.
  const mid = {
    lang: "tr",
    words: "",
    patterns: { "001/3": "anb", "001/4": "i\u0307zm", "0/4": "irli" },
  };
  assert.deepEqual(hyphenateWith(mid)("anİzmirli", "tr"), ["anİ", "zmirli"]);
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
