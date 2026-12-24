// OpenType features: ligatures, kinds of figures, real small capitals and `font-feature-settings`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { gpos, gsub, otf, ttf, woff2 } from "./font.mjs";
import { objects, read } from "./read.mjs";

// Glyphs without a character of their own: ligatures, a wide 1, small capitals and another 1.
const FFI = "\ue000", FI = "\ue001", CT = "\ue002", ST = "\ue003", ONE = "\ue004", SMALL = "\ue005", OLD = "\ue006", FA = "\ue007";
const widths = {
  " ": 250, "-": 300, 1: 300, 5: 500, A: 600, C: 700, E: 600, F: 500, I: 250, O: 800, V: 600, a: 400, c: 400, e: 500, f: 300, i: 200, o: 500, s: 350, t: 300, ą: 420,
  [FFI]: 700, [FI]: 450, [CT]: 650, [ST]: 600, [ONE]: 500, [SMALL]: 550, [OLD]: 350, [FA]: 900,
};
const features = {
  liga: { ffi: FFI, fi: FI }, rlig: { fa: FA }, dlig: { ct: CT }, hlig: { st: ST }, tnum: { 1: ONE }, onum: { 1: OLD }, smcp: { a: SMALL, c: SMALL }, ss01: { ą: SMALL }, frac: null,
};
const more = { GSUB: gsub(widths, features), GPOS: gpos(widths, { AV: -120, [`o${FFI}`]: -50, [`${FFI}c`]: -30 }) };
const FONT = ttf({ widths, more });

async function print(html, { font = FONT, warnings = [], ...options } = {}) {
  const seen = [];
  const bytes = await pdf(`<!doctype html><style>@font-face{font-family:Box;src:url(box)}body{margin:0;font:100px/1 Box}p{margin:0}</style>${html}`, {
    width: 1000, height: 3000, tagged: false, metadata: { creationDate: null }, assets: { box: font }, onWarning: (w) => seen.push(w.message), ...options,
  });
  assert.deepEqual(seen, warnings, html);
  return bytes;
}

/** Lines of text with the place of each character in px, in the order from top to bottom. */
function lines(bytes) {
  const by = new Map();
  for (const t of read(bytes).pages[0].text) for (const c of t.chars) by.set(Math.round(t.y), [...(by.get(Math.round(t.y)) ?? []), c]);
  return [...by].sort(([a], [b]) => b - a).map(([, chars]) => chars.sort((a, b) => a.x - b.x));
}

const places = (line) => line.map((c) => Math.round(c.x / 0.75));

/** Each case is a style, a text and where its characters have to be; a ligature counts as one. */
async function check(cases, options) {
  const found = lines(await print(cases.map(([style, text]) => `<p style='${style}'>${text}</p>`).join(""), options));
  cases.forEach(([style, text, at], i) => assert.deepEqual(places(found[i]), at, `${style}: ${text}`));
}

const OFFICE = [0, 45, 112, 152];
const LOOSE = [0, 50, 80, 110, 130, 170];

test("ligatures print and copy as their letters, with kerning beside them", async () => {
  await check([
    ["", "office", OFFICE],
    ["", "fi if", [0, 45, 70, 90]],
    // A soft hyphen keeps the place where the word may break, a non-joiner only the letters apart.
    ["", "of&zwnj;fice", [0, 50, 80, 125, 165]],
    ["font-kerning:none", "office", [0, 50, 120, 160]],
    ["font-variant-ligatures:none", "office", LOOSE],
    ["font-variant-ligatures:no-common-ligatures", "office", LOOSE],
    ["font-variant:none", "office", LOOSE],
    ["font-feature-settings:\"liga\" 0", "office", LOOSE],
    ["font-feature-settings:\"liga\" off, \"kern\" 0", "officeAV", [...LOOSE, 220, 280]],
    ["letter-spacing:10px", "office", [0, 60, 100, 140, 170, 220]],
    ["letter-spacing:10px;font-variant-ligatures:common-ligatures", "office", [0, 60, 100, 140, 170, 220]],
    // Those that a font can't do without stay, and so do those that are asked for by name.
    ["letter-spacing:10px", "fac", [0, 100]],
    ["letter-spacing:10px;font-feature-settings:\"liga\"", "office", [0, 55, 132, 182]],
    ["text-transform:uppercase", "office", [0, 80, 130, 180, 205, 275]],
    ["", "oct ost", [0, 50, 90, 120, 145, 195, 230]],
    ["font-variant-ligatures:discretionary-ligatures historical-ligatures", "oct ost", [0, 50, 115, 140, 190]],
  ]);
  const bytes = await print("office fi");
  assert.equal(read(bytes).pages[0].text.map((t) => t.s).join(""), "office fi");
  const map = objects(bytes).slice(1).map((o) => Buffer.from(o.data ?? "").toString("latin1")).find((t) => t.includes("begincmap"));
  assert.match(map, /<\w{4}><006600660069>endbfchar/);
});

test("ligatures in every kind of font file", async () => {
  for (const font of [ttf({ widths, more: { GSUB: gsub(widths, features, true), GPOS: gpos(widths, { [`o${FFI}`]: -50, [`${FFI}c`]: -30 }, true) } }), woff2({ widths, more }), otf({ widths, more })])
    await check([["", "office", OFFICE], ["font-variant-numeric:tabular-nums", "115-1", [0, 50, 100, 150, 180]]], { font });
});

test("ligatures in tagged files, titles and lines that break or fill the page", async () => {
  const words = (bytes) => read(bytes).pages[0].text.map((t) => t.s).join("").replace(/\s+/g, " ");
  const title = await print("<h1 style='font:100px/1 Box'>office</h1>", { outline: true, tagged: true });
  assert.ok(objects(title).slice(1).some((o) => /\/Title<FEFF006F00660066006900630065>/.test(o.dict)));
  assert.equal(words(title), "office");
  // A ligature is never taken apart.
  const broken = lines(await print("<div style='width:125px;word-break:break-all'>officeoffice</div>"));
  assert.deepEqual(broken.map((l) => l.map((c) => c.c).join("")), ["offi", "ce", "offi", "ce"]);
  const filled = lines(await print("<div style='width:490px;text-align:justify'>office fi office</div>"));
  assert.deepEqual(places(filled[0]), [...OFFICE, 202, 445]);
});

test("figures, small capitals and other forms of a character", async () => {
  await check([
    ["", "115", [0, 30, 60]],
    ["font-variant-numeric:tabular-nums", "115", [0, 50, 100]],
    ["font-variant:oldstyle-nums", "115", [0, 35, 70]],
    ["font-feature-settings:\"tnum\"", "115", [0, 50, 100]],
    // The settings come last, whatever the order of the declarations.
    ["font-feature-settings:\"tnum\" 0;font-variant-numeric:tabular-nums", "115", [0, 30, 60]],
    ["font-variant-numeric:tabular-nums;font-variant:normal", "115", [0, 30, 60]],
    ["font-variant-numeric:tabular-nums;font-variant-caps:normal", "115", [0, 50, 100]],
    ["font-variant:tabular-nums;font-variant-numeric:normal", "115", [0, 30, 60]],
    ["font-variant:tabular-nums;font-variant-ligatures:normal", "1fi1", [0, 50, 95]],
    ["font-variant-numeric:tabular-nums;font-feature-settings:\"kern\";font:100px/1 Box", "115", [0, 30, 60]],
    ["--a:tabular-nums;font-variant-numeric:var(--a)", "115", [0, 50, 100]],
    ["font-variant-numeric:tabular-nums", "<span style=\"font-variant-numeric:inherit\">11</span><span style=\"font-variant-numeric:initial\">15</span>", [0, 50, 100, 130]],
    ["font-variant-caps:small-caps", "Cac", [0, 70, 125]],
    ["font-variant:small-caps tabular-nums", "1c5", [0, 50, 105]],
    // A letter without a code of its own in the plain font.
    ["", "ąa", [0, 42]],
    ["font-feature-settings:\"ss01\"", "ąa", [0, 55]],
  ]);
  // Kerning from a font without GPOS, whose `kern` table moves A and V together.
  const u16 = (...v) => Buffer.from(v.flatMap((x) => [x >> 8 & 255, x & 255]));
  const [a, v] = [..."AV"].map((c) => Object.keys(widths).sort().indexOf(c) + 1);
  const kern = ttf({ widths, more: { kern: u16(0, 1, 0, 20, 1, 1, 6, 0, 0, a, v, -120) } });
  await check([["", "AVA", [0, 48, 108]], ["font-feature-settings:\"kern\" 0", "AVA", [0, 60, 120]]], { font: kern });
  // Without real ones, small capitals are capital letters in a smaller size.
  const none = ttf({ widths, more: { GSUB: gsub(widths, { liga: features.liga }) } });
  await check([["font-variant:small-caps", "Cfi", [0, 70, 105]]], { font: none });
});

test("a line breaks at the same places with other figures", async () => {
  for (const font of [FONT, otf({ widths, more })]) {
    const cell = (text) => print(`<table style="font-variant-numeric:tabular-nums;width:1px;border-spacing:0"><tr><td style="padding:0">${text}</table>`, { font });
    assert.deepEqual(lines(await cell("-5 -11")).map(places), [[0, 30], [0, 30, 80]]);
    assert.deepEqual(lines(await cell("51-15")).map(places), [[0, 50, 100], [0, 50]]);
  }
});

test("page numbers are there in a font with other figures", async () => {
  // They are filled in after everything else, in an OpenType font in its plain figures.
  const number = async (css, font) => {
    const bytes = await print(`<style>@page{margin:200px;@top-left{font:100px/1 Box;${css};content:counter(page)}}</style>`, { font });
    const [text] = read(bytes).pages[0].text;
    // Outlines that nothing uses are cut from the file.
    const file = Buffer.from(objects(bytes).slice(1).find((o) => /OpenType|Length1/.test(o.dict)).data).toString("latin1");
    return [text.s, Math.round(text.chars[0].w / 0.75), file.split("\x8b\x8b\x15\x8b\x0e").length];
  };
  const plain = await number("", otf({ widths, more }));
  assert.deepEqual(plain.slice(0, 2), ["1", 30]);
  assert.deepEqual(await number("font-variant-numeric:tabular-nums", otf({ widths, more })), plain);
  assert.deepEqual(await number("font-variant-numeric:tabular-nums", FONT), ["1", 50, 1]);
});

test("a feature that changes nothing doesn't embed the font again, one that can't be done says so", async () => {
  const files = (bytes) => objects(bytes).slice(1).filter((o) => /\/Length1/.test(o.dict)).length;
  assert.equal(files(await print("<p>1a<p style='font-variant-numeric:slashed-zero;font-feature-settings:\"kern\" 1,\"cv09\"'>1a")), 1);
  assert.equal(files(await print("<p>1a<p style='font-variant-numeric:tabular-nums'>1a<p style='font-feature-settings:\"tnum\"'>1a")), 2);
  await check([["font-variant-numeric:diagonal-fractions tabular-nums", "115", [0, 50, 100]]], { warnings: ["CSS not supported: font feature frac"] });
  // It isn't worth a word when nobody asked for it.
  await check([["", "fi", [0]]], { font: ttf({ widths, more: { GSUB: gsub(widths, { ...features, clig: null }) } }) });
});

test("damaged GSUB tables and those with too many lookups do no harm", async () => {
  const good = gsub(widths, features);
  for (let i = 0; i < good.length; i++) {
    const bad = Buffer.from(good);
    bad[i] ^= 0xff;
    const html = "<p>office<p style='font-variant:small-caps tabular-nums discretionary-ligatures'>1act";
    await pdf(`<style>@font-face{font-family:Box;src:url(box)}body{font:10px Box}</style>${html}`, { tagged: false, assets: { box: ttf({ widths, more: { GSUB: i % 2 ? bad : good.subarray(0, i) } }) } });
  }
});
