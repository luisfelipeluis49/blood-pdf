// The fonts of fonts/, which take the place of the standard ones where those lack letters.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { liberation } from "../fonts/mod.js";
import { pdf } from "../js/mod.js";
import { ttf } from "./font.mjs";
import { objects, read } from "./read.mjs";
import { PAGE } from "./words.mjs";

const fixed = { ...PAGE, tagged: false, metadata: { creationDate: null } };
const NAMES = ["sans", "sans-bold", "sans-italic", "sans-bold-italic", "serif", "serif-bold", "serif-italic", "serif-bold-italic", "mono", "mono-bold", "mono-italic", "mono-bold-italic"];

/** Renders with `fonts` and tells which of them were loaded, the text of the pages and what was missing. */
async function render(html, { fonts = liberation, ...options } = {}) {
  const loaded = [], warnings = [];
  const spied = fonts.map((f) => (typeof f.data === "function" ? { ...f, data: () => (loaded.push(NAMES[liberation.indexOf(f)] ?? f.family), f.data()) } : f));
  const bytes = await pdf(html, { ...fixed, ...options, fonts: spied, onWarning: (w) => warnings.push(w) });
  return { bytes, loaded, warnings };
}
const text = (bytes) => read(bytes).pages.map((p) => p.text.map((t) => t.s).join("")).join("\n");

test("a document that needs no other letters loads no font and stays the same", async () => {
  const dir = new URL("./cases/", import.meta.url);
  const pages = fs.readdirSync(dir).filter((f) => f.endsWith(".html") && f !== "languages.html").map((f) => fs.readFileSync(new URL(f, dir), "utf8"));
  pages.push("<p>Hello → world… “é” – 12\u202f€ ½ ☐ <code style='font-family:ui-monospace,Menlo,monospace'>x ≤ y</code>");
  for (const html of pages) {
    const { bytes, loaded } = await render(html);
    assert.deepEqual(loaded, [], html.slice(0, 300));
    assert.ok(Buffer.from(await pdf(html, fixed)).equals(bytes), html.slice(0, 300));
  }
});

test("every family and style in every language", async () => {
  const texts = ["Zażółć gęślą jaźń", "Příliš žluťoučký kůň", "Ξεσκεπάζω την ψυχοφθόρα", "Съешь же ещё"];
  await Promise.all(["Arial", "Georgia", "Courier New"].flatMap((family, g) => ["", "font-weight:bold", "font-style:italic", "font-weight:bold;font-style:italic"].map(async (style, s) => {
    const { bytes, loaded, warnings } = await render(texts.map((t) => `<p style="font-family:${family};${style}">${t}`).join(""));
    assert.deepEqual(loaded, [NAMES[g * 4 + s]]);
    assert.deepEqual(warnings, []);
    assert.equal(text(bytes), texts.join(""));
    // Words do not mix two fonts: the standard ones are gone.
    assert.ok(!objects(bytes).some((o) => o?.dict.includes("/Subtype/Type1/")));
  })));
});

test("only text in the style that lacks a letter gets the font", async () => {
  const { bytes, loaded } = await render("<p>Hello <b>żółć</b> <code>code</code>");
  assert.deepEqual(loaded, ["serif-bold"]);
  assert.equal(text(bytes), "Hello żółć code");
  const names = objects(bytes).flatMap((o) => /\/BaseFont\/([\w+-]+)/.exec(o?.dict)?.[1] ?? []);
  assert.deepEqual([...new Set(names)].sort(), ["Courier", "FONTAA+BloodPDFSerif-Bold", "Times-Roman"]);
});

test("letters in an SVG, a footer, generated text, a form field or missing from the document's own font", async () => {
  const own = `@font-face{font-family:Own;src:url(data:font/ttf;base64,${ttf({ widths: { a: 500, b: 600 } }).toString("base64")})}`;
  // The text is in the order of the file, where the footer comes first and markers last.
  for (const [html, font, expected, options] of [
    ["<svg width=200 height=40><text y=20 font-family=Arial font-weight=bold>Привет</text></svg>", "sans-bold", "Привет"],
    [`<img src="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40"><text y="20" font-family="Courier">Ж</text></svg>')}">`, "mono", "Ж"],
    ["<p>a", "sans", "ła", { displayHeaderFooter: true, headerTemplate: "<i></i>", footerTemplate: "<span style='font-family:Arial'>ł</span>" }],
    ["<style>p::before{content:'№ ';font-style:italic}</style><p>5", "serif-italic", "№ 5"],
    ["<style>html{counter-increment:c}p::before{content:counter(c) ' Ж '}</style><p>a<p>b", "serif", "1 Ж a1 Ж b"],
    ["<p style='text-transform:uppercase'>ışık, ψυχοφθόρα, ёж, łódź", "serif", "IŞIK, ΨΥΧΟΦΘΌΡΑ, ЁЖ, ŁÓDŹ"],
    ["<style>li{list-style-type:'Ψ '}</style><ul><li>a", "serif", "aΨ "],
    ["<style>li::marker{content:'\\3a8 '}</style><ul><li>a", "serif", "aΨ"],
    ["<input value=Łódź style='font-family:Arial'>", "sans", "Łódź"],
    [`<style>${own}p{font-family:Own,sans-serif}</style><p>aбb`, "sans", "aбb"],
  ]) {
    const { bytes, loaded, warnings } = await render(html, options);
    assert.deepEqual(loaded, [font], html);
    assert.deepEqual(warnings, [], html);
    assert.equal(text(bytes), expected, html);
  }
});

test("text outside the body gets the font of its own family", async () => {
  const arial = "font:bold 10px Arial";
  const footer = { displayHeaderFooter: true, headerTemplate: "<i></i>" };
  const own = `@font-face{font-family:Own;src:url(data:font/ttf;base64,${ttf({ widths: { a: 500, "ł": 600, "→": 500 } }).toString("base64")})}`;
  for (const [html, options] of [
    [`<style>@page{margin:60px;@bottom-center{content:'Страница ' counter(page);${arial}}}</style><p>ł`],
    ["<p>ł", { ...footer, footerTemplate: `<b style="${arial}">ł</b>` }],
    ["<p>ł", { ...footer, footerTemplate: `<style>b::before{content:'Ж';${arial}}</style><b></b>` }],
    ["<p>ł</p><svg width=90 height=20><text y=15 font-family=Arial font-weight=bold>ł</text></svg>"],
  ]) {
    const { bytes, loaded } = await render(html, options);
    assert.deepEqual(loaded.sort(), ["sans-bold", "serif"], html);
    const names = objects(bytes).flatMap((o) => /\/Type0\/.*?\/BaseFont\/\w+\+([\w-]+)/.exec(o?.dict)?.[1] ?? []);
    assert.deepEqual(names.sort(), ["BloodPDFSans-Bold", "BloodPDFSerif-Regular"], html);
  }
  // The document's own font has the letter, but it is not the one for this text.
  const page = (text) => `<style>${own}</style><p style="font-family:Own">ał</p><p style="font-family:Arial">${text}`;
  assert.deepEqual((await render(page("ł"))).loaded, ["sans"]);
  assert.deepEqual((await render(page("→"))).loaded, []);
});

test("generated text takes its letters from the fonts of the document", async () => {
  const assets = { "i.ttf": ttf({ widths: { "\uf015": 1000 } }) };
  const { bytes, warnings } = await render("<style>@font-face{font-family:Icons;src:url(i.ttf)}i::before{font-family:Icons;content:'\\f015'}</style><p>x <i></i>", { assets });
  assert.deepEqual(warnings, []);
  assert.equal(text(bytes), "x \uf015");
});

test("PDF/A and PDF/UA have all their fonts in the file", async () => {
  const html = "<html lang=pl><title>Faktura</title><h1>Hello</h1><p>Zażółć <code>code</code></p><svg width=90 height=20><text y=15 font-family=Arial font-style=italic>text</text></svg><ul><li>a</ul>";
  for (const metadata of [{ pdfa: "2b" }, { pdfa: "3u" }, { pdfua: true }]) {
    const { bytes, loaded } = await render(html, { metadata, tagged: !!metadata.pdfua });
    assert.deepEqual(loaded.sort(), ["mono", "sans-italic", "serif", "serif-bold"]);
    const s = Buffer.from(bytes).toString("latin1");
    assert.ok(!s.includes("/Subtype/Type1/"));
    for (const name of ["Mono-Regular", "Sans-Italic", "Serif-Regular", "Serif-Bold"]) assert.ok(s.includes(`+BloodPDF${name}`), name);
  }
});

test("missing_glyph names what no font has, and the package", async () => {
  const all = (await render("<p>Привет, мир: 日本 न", { fonts: [] })).warnings;
  assert.deepEqual(all.map((w) => w.code), ["missing_glyph", "missing_glyph"]);
  assert.match(all[0].message, /^No font has "П" \(U\+041F\), "р" \(U\+0440\), "и" .*"м" \(U\+043C\), "日" \(U\+65E5\), "本" \(U\+672C\); .*@pdfs\/blood-pdf-fonts/);
  assert.match(all[1].message, /^Script not supported for "न" \(U\+0928\);/);
  // Up to a limit.
  const many = (await render("<p>" + Array.from({ length: 5000 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join(""), { fonts: [] })).warnings;
  assert.equal(many.length, 1);
  assert.equal(many[0].message.match(/U\+/g).length, 20);
  assert.match(many[0].message, /"丳" \(U\+4E33\) …;|"\p{L}" \(U\+4E13\) …;/u);
  // What these fonts lack either.
  const { bytes, warnings } = await render("<p>łódź 日");
  assert.deepEqual(warnings.map((w) => w.message.match(/U\+\w+/g)), [["U+65E5"]]);
  assert.equal(text(bytes), "łódź ?");
});

test("another style serves where the right one is not given, and a font that does not load is a warning", async () => {
  const { bytes, loaded, warnings } = await render("<p style='font-family:Arial'>ł <b>ł</b> <i>ł</i> <span style='font-family:serif'>ł</span>", { fonts: liberation.slice(0, 1) });
  assert.deepEqual(new Set(loaded), new Set(["sans"]));
  assert.deepEqual(warnings, []);
  assert.equal(text(bytes), "ł ł ł ł");
  const failing = [{ family: "serif", data: async () => { throw new Error("offline"); } }];
  const failed = await render("<p>ł", { fonts: failing });
  assert.deepEqual(failed.warnings.map((w) => w.code), ["asset_fetch_failed", "missing_font", "missing_glyph"]);
  assert.equal(text(failed.bytes), "l");
});
