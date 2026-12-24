// Features that depend on the characters around a character: `calt`, which is on by default, and most fonts' `frac`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { otf, shaping, ttf, woff2 } from "./font.mjs";
import { read } from "./read.mjs";

// Glyphs without a character of their own: the parts of an arrow, signs for capital letters, small figures and a narrow space.
const SHAFT = "\ue000", HEAD = "\ue001", HIGH = "\ue002", OPEN = "\ue003", CLOSE = "\ue004", UP = "\ue005", DOWN = "\ue006", SLASH = "\ue007", THIN = "\ue008", DOT = "\ue009", DASH = "\ue00a";
const widths = {
  " ": 250, "-": 300, ">": 400, "(": 310, ")": 330, "/": 200, "•": 350, "—": 900, 1: 500, 2: 500, a: 510, b: 520, f: 290, i: 210, A: 600, B: 620,
  [SHAFT]: 340, [HEAD]: 440, [HIGH]: 360, [OPEN]: 320, [CLOSE]: 370, [UP]: 270, [DOWN]: 280, [SLASH]: 100, [THIN]: 50, [DOT]: 380, [DASH]: 1000, "\ue00b": 460,
};
const NUMBERS = "12", CAPITALS = "AB";
/** `format` is that of the rules for arrows. */
const lookups = (format) => {
  const single = (tag, back, input, ahead, to) => ({ tag, context: { format: 3, back, input: [input], ahead, run: [[0, to]] } });
  return [
    { tag: "calt", context: { format, input: ["-"], ahead: [">"], run: [[0, 10]] } },
    { tag: "calt", context: { format, back: [SHAFT], input: [">"], run: [[0, 10]] } },
    single("calt", [CAPITALS], "-(•—", [], 11),
    single("calt", [], ")", [CAPITALS], 11),
    single("calt", ["AB", " "], "•", [], 11),
    { tag: "calt", context: { format: 3, input: ["("], ahead: [CAPITALS], run: [[0, 11]] } },
    single("frac", [NUMBERS], " ", [NUMBERS, "/"], 12),
    { tag: "frac", context: { format: 3, back: ["/"], input: [NUMBERS], run: [[0, 13]] } },
    single("frac", [], NUMBERS, ["/"], 12),
    { tag: "frac", context: { format: 3, input: ["/"], ahead: [DOWN], run: [[0, 12]] } },
    { tag: null, single: { "-": SHAFT, ">": HEAD } },
    { tag: null, single: { "-": HIGH, "(": OPEN, ")": CLOSE, "•": DOT, "—": DASH } },
    { tag: null, single: { " ": THIN, "/": SLASH, 1: UP, 2: UP } },
    { tag: null, single: { 1: DOWN, 2: DOWN } },
    { tag: "liga", ligature: { fi: "\ue00b" } },
  ];
};
const tables = (format = 3, more = {}) => shaping(widths, { script: "latn", gsub: lookups(format), ...more });
const FONT = ttf({ widths, more: tables() });

async function print(html, { font = FONT, ...options } = {}) {
  const warnings = [];
  const bytes = await pdf(`<!doctype html><style>@font-face{font-family:Box;src:url(box)}body{margin:0;font:100px/1 Box}p{margin:0}</style>${html}`, {
    width: 1000, height: 3000, tagged: false, metadata: { creationDate: null }, assets: { box: font }, onWarning: (w) => warnings.push(w.message), ...options,
  });
  assert.deepEqual(warnings, [], html);
  return read(bytes).pages[0].text;
}

/** The lines of a page: the text of each, and where its characters are, in px. */
function lines(text) {
  const by = new Map();
  for (const t of text) for (const c of t.chars) by.set(Math.round(t.y), [...(by.get(Math.round(t.y)) ?? []), c]);
  return [...by].sort(([a], [b]) => b - a).map(([, chars]) => chars.sort((a, b) => a.x - b.x)).map((l) => [l.map((c) => c.c).join("").trim(), l.map((c) => Math.round(c.x / 0.75))]);
}

/** Each case is a style, a text and the widths of the glyphs before the last one, a tenth of those in `widths`. */
async function check(cases, options) {
  const found = lines(await print(cases.map(([style, text]) => `<p style='${style}'>${text.replaceAll(">", "&gt;")}</p>`).join(""), options));
  cases.forEach(([style, text, wide], i) => {
    const [copied, at] = found[i];
    assert.deepEqual(at.slice(1).map((x, k) => x - at[k]), wide, `${style}: ${text}`);
    assert.equal(copied, text);
  });
}

const ARROW = ["", "a->b", [51, 34, 44]], PLAIN = [51, 30, 40];

test("an arrow in two parts, by rules of every format and in every kind of font file", async () => {
  for (const format of [1, 2, 3]) await check([ARROW, ["", "a-b>a", [51, 30, 52, 40]], ["", "->->a", [34, 44, 34, 44]]], { font: ttf({ widths, more: tables(format, { ranges: format === 2 }) }) });
  const far = tables(3, { gsub: lookups(2).map((l) => ({ ...l, far: true })) });
  for (const font of [ttf({ widths, more: far }), woff2({ widths, more: far }), otf({ widths, more: far })]) await check([ARROW], { font });
  // Tagged files have the text as well.
  assert.deepEqual(lines(await print("<p>a-&gt;b", { tagged: true })), [["a->b", [0, 51, 85, 129]]]);
});

test("what turns features on and off", async () => {
  await check([
    ["font-variant-ligatures:no-contextual", "a->b", PLAIN],
    ["font-variant-ligatures:none", "a->b", PLAIN],
    ["font-variant:none", "a->b", PLAIN],
    ["font-variant-ligatures:no-common-ligatures", ...ARROW.slice(1)],
    ["font-variant-ligatures:contextual", ...ARROW.slice(1)],
    ["font-feature-settings:\"calt\" 0", "a->b", PLAIN],
    ["font-feature-settings:\"calt\" off, \"liga\"", "a->b", PLAIN],
    // Letter-spacing turns it off as well, unless somebody asks for it.
    ["letter-spacing:10px", "a->b", PLAIN.map((w) => w + 10)],
    ["letter-spacing:10px;font-feature-settings:\"calt\"", "a->b", [61, 44, 54]],
    ["", "1/2", [50, 20]],
    ["font-variant-numeric:diagonal-fractions", "1/2", [27, 10]],
    ["font-feature-settings:\"frac\"", "1/2", [27, 10]],
  ]);
});

test("fractions, with another space before them", async () => {
  const css = "font-variant-numeric:diagonal-fractions";
  await check([
    // The space itself stays, moved to the left by what it is narrower.
    [css, "2 1/2 a", [30, 25, 27, 10, 28, 25]],
    [css, "a 1/2", [51, 25, 27, 10]],
    [css, "a/b 1/a", [51, 20, 52, 25, 27, 20]],
  ]);
  assert.deepEqual(lines(await print(`<div style="${css};width:180px;text-align:justify">2 1/2 a a a</div>`)), [["2 1/2", [0, 30, 115, 142, 152]], ["a a", [0, 51, 129]], ["a", [0]]]);
});

test("rules see what is on the other side of a space, but not what another font shows", async () => {
  await check([["", "A •", [60, 25]], ["", "A • a", [60, 25, 38, 25]], ["", "a • a", [51, 25, 35, 25]], ["", "a A • a a a • a", [51, 25, 60, 25, 38, 25, 51, 25, 51, 25, 51, 25, 35, 25]]]);
  assert.deepEqual(lines(await print("<p>A<span style='font-family:Courier'>x</span>-a"))[0][1], [0, 60, 120, 150]);
});

test("text from right to left keeps its order, and brackets turn around", async () => {
  const chars = { ...widths, "<": 420, "ש": 480, "ל": 470, ".": 150 }, gpos = [{ tag: "kern", pair: { ".1": -40, [SLASH + DOWN]: -30 } }];
  // Signs in another form are neutral or numbers, as their characters are.
  const all = shaping(chars, { script: "latn", gsub: [...lookups(3), { tag: "calt", single: { "-": HIGH } }, { tag: "calt", context: { format: 3, input: ["1", "2"], run: [[0, 17]] } }, { tag: null, single: { 1: DOT } }], gpos });
  const plain = shaping(chars, { script: "latn", gpos });
  const text = async (more, css, s) => lines(await print(`<p dir=rtl style="${css}">${s}`, { font: ttf({ widths: chars, more }) }))[0][0];
  for (const s of ["ש 12 - 21 ש", "ש 12 - ab - 1.12 ל", "(ש) 12.", "ש (A) -A"]) assert.equal(await text(all, "", s), await text(plain, "font-variant-ligatures:none", s), s);
  // An arrow points to where the text goes, whether it is in two parts or in one.
  const one = shaping(chars, { script: "latn", gsub: [{ tag: "calt", ligature: { "->": DASH } }] });
  const arrow = async (more, s) => lines(await print(`<p dir=rtl>${s}`, { font: ttf({ widths: chars, more }) }))[0][1].map((x, i, at) => x - at[0]);
  for (const s of ["ש -&gt; ל", "-&gt;"]) assert.deepEqual(await arrow(one, s), await arrow(plain, s));
  // Copied, it's what the document has.
  assert.equal(await text(one, "", "ש -&gt; ל"), "ל >- ש");
  assert.equal(await text(one, "", "ש a -&gt; b ל"), "ל a -> b ש");
  assert.equal(await text(plain, "", "ש 2.1 ל"), "ל 2.1 ש");
  assert.equal(await text(all, "font-variant-numeric:diagonal-fractions", "ש 1/2 - 2/1 ל"), "ל 2/1 - 1/2 ש");
});

test("characters without a byte of their own, in another form", async () => {
  const chars = { "中": 1000, "文": 1000, "（": 1000, "）": 1000, [SHAFT]: 990, [HEAD]: 980, [OPEN]: 970, [CLOSE]: 960 };
  const font = ttf({ widths: chars, more: shaping(chars, { script: "latn", gsub: [{ tag: "calt", context: { format: 3, input: ["中文（）"], run: [[0, 1]] } }, { tag: null, single: { "中": SHAFT, "文": HEAD, "（": OPEN, "）": CLOSE } }] }) });
  const at = async (text, width) => lines(await print(`<div style="width:${width}px">${text}</div>`, { font }));
  assert.deepEqual(await at("中文中文", 250), [["中文", [0, 99]], ["中文", [0, 99]]]);
  assert.deepEqual((await at("中（文）", 250)).map(([t]) => t), ["中", "（文）"]);
});

test("a sign in another form lets lines end where its character does", async () => {
  const at = async (text, width) => lines(await print(`<div style="width:${width}px">${text}</div>`)).map(([t]) => t);
  assert.deepEqual(await at("AB-BA", 170), ["AB-", "BA"]);
  assert.deepEqual(await at("AB-BA", 150), ["AB-", "BA"]);
  assert.deepEqual(await at("AB—BA", 230), ["AB—", "BA"]);
  assert.deepEqual(await at("AB—BA", 130), ["AB", "—", "BA"]);
  assert.deepEqual(await at("aa A(A)A aa", 200), ["aa", "A(A)A", "aa"]);
  assert.deepEqual(await at("A-1 B", 90), ["A-", "1", "B"]);
  assert.deepEqual(await at("aa->aa", 150), ["aa-", ">aa"]);
  // It does have another form in all of these.
  assert.deepEqual(lines(await print("<p>A-A—A(A)"))[0][1], [0, 60, 96, 156, 256, 316, 348, 408]);
});

test("a rule that puts in glyphs or takes them away leaves the text as it is", async () => {
  const rule = (to) => ({ widths, more: shaping(widths, { script: "latn", gsub: [{ tag: "calt", context: { format: 3, input: ["a", "b"], ahead: ["a"], run: [[0, 1]] } }, { tag: null, ...to }] }) });
  const copied = async (font) => { const [[text, at]] = lines(await print("<p>abab", { font: ttf(font) })); return [text.replaceAll("\u2060", ""), at]; };
  assert.deepEqual(await copied(rule({ many: { a: SHAFT + HEAD } })), ["abab", [0, 34, 78, 130, 181]]);
  assert.deepEqual(await copied(rule({ ligature: { ab: DASH } })), ["abab", [0, 100, 151]]);
  // Two rules for the b between: the word with the first one has its turn first.
  const twice = shaping(widths, { script: "latn", gsub: [{ tag: "calt", context: { format: 3, input: ["a", " ", "b"], run: [[2, 2]] } }, { tag: "calt", context: { format: 3, input: [" ", "b", " ", "a"], run: [[1, 3]] } }, { tag: null, single: { b: SHAFT } }, { tag: null, single: { b: HEAD } }] });
  await check([["", "a b a b a", [51, 25, 34, 25, 51, 25, 34, 25]]], { font: ttf({ widths, more: twice }) });
  // Each glyph that is put in is there once, also when words on both sides have a rule.
  const added = shaping(widths, { script: "latn", gsub: [{ tag: "liga", ligature: { fi: DOT } }, { tag: "calt", context: { format: 3, input: [" ", "b", "a"], run: [[1, 2], [3, 3]] } }, { tag: null, many: { b: SHAFT + HEAD } }, { tag: null, single: { a: DASH } }] });
  assert.deepEqual(lines(await print("<p>fi ba fi", { font: ttf({ widths, more: added }) }))[0][1].slice(0, 7), [0, 38, 63, 97, 141, 241, 266]);
  // A ligature over a space would take the place where the line may end.
  const over = shaping(widths, { script: "latn", gsub: [{ tag: "calt", ligature: { "a b": DASH } }] });
  await check([["", "a b", [51, 25]]], { font: ttf({ widths, more: over }) });
});

test("a long text gets the same glyphs to its end", async () => {
  const [[text]] = lines(await print(`<p style="font-size:1px;white-space:nowrap">${"a-&gt;b ".repeat(3000)}`, { width: 19000 }));
  assert.equal(text, "a->b ".repeat(3000).trim());
  // The place of the last glyph tells whether all before it are the right ones.
  for (const [word, last] of [["a-&gt;", 1999 * 1.29 + 0.85], ["a-&gt;b ", 1999 * 2.06 + 1.29], ["fi ", 1999 * 0.71]]) {
    const all = (await print(`<p style="font-size:1px;white-space:nowrap">${word.repeat(2000)}`, { width: 19000 })).flatMap((t) => t.chars);
    assert.ok(Math.abs(all.filter((c) => c.c.trim()).at(-1).x / 0.75 - last) < 0.02, word);
  }
});

test("a small file can't take long", async () => {
  const start = performance.now();
  // A long word before the first one with a rule, and more empty tables than there is time for.
  await print(`<p>${"a".repeat(1_000_000)}fi`);
  const many = shaping(widths, { script: "latn", gsub: Array.from({ length: 900 }, () => ({ tag: "calt", single: { a: "b" } })) }), box = ttf({ widths, more: many });
  await pdf(`<style>@font-face{font-family:A;src:url(a)}@font-face{font-family:B;src:url(b)}p{font:9px A}b{font:9px B}</style><p>${"a<b>a</b>".repeat(2000)}`, { tagged: false, assets: { a: box, b: box } });
  assert.ok(performance.now() - start < 5000);
});

test("damaged rules do no harm", async () => {
  for (const format of [1, 2, 3]) {
    const good = tables(format).GSUB;
    for (let i = 0; i < good.length; i += 3) {
      const bad = Buffer.from(good);
      bad[i + (format % 3)] ^= 0xff;
      await pdf(`<style>@font-face{font-family:Box;src:url(box)}body{font:10px Box}</style><p>a->b A-B (A) A • fi<p style="font-variant-numeric:diagonal-fractions">2 1/2`, { tagged: false, assets: { box: ttf({ widths, more: { GSUB: i % 2 ? bad : good.subarray(0, i) } }) } });
    }
  }
});
