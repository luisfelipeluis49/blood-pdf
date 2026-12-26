// Fonts with coloured glyphs, and emoji that join to one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { colours, gsub, otf, ttf } from "./font.mjs";
import { objects, read } from "./read.mjs";

const [FACE, SKIN, WOMAN, B, R, JOINER, SIGN] = ["😀", "🏽", "👩", "🇧", "🇷", "\u200d", "\ufe0f"];
const [BACK, EYES, FLAG, PAIR, DARK] = "\ue000\ue001\ue002\ue003\ue004";
const widths = { ...Object.fromEntries([FACE, SKIN, WOMAN, B, R, JOINER, SIGN, BACK, EYES, FLAG, PAIR, DARK].map((c) => [c, 1000])), a: 500, 1: 500, " ": 250 };
const palette = [[255, 0, 0, 255], [0, 128, 0, 255], [0, 0, 255, 51]];
const layers = { [FACE]: [[BACK, 0], [EYES, 65535], [EYES, 2]], [FLAG]: [[BACK, 1]], [PAIR]: [[BACK, 0]], [DARK]: [[BACK, 1]], [WOMAN]: [[WOMAN, 0]] };
const more = { ...colours(widths, layers, palette), GSUB: gsub(widths, { ccmp: { [B + R]: FLAG, [WOMAN + JOINER + FACE]: PAIR, [WOMAN + SKIN]: DARK } }, false, "DFLT") };
const E = ttf({ widths, more, wide: true });

const print = (html, options) => pdf(`<!doctype html><style>@font-face{font-family:E;src:url(e)}body{margin:0;font:100px/1 Courier,E}p{margin:0}</style>${html}`, {
  width: 1500, height: 1500, tagged: false, metadata: { creationDate: null }, assets: { e: E }, onWarning: (w) => assert.fail(w.message ?? JSON.stringify(w)), ...options });
/** What is on the page: each piece with its place, colour and font size; layers are zero-width spaces. */
const shown = async (html, options) => read(await print(html, options)).pages[0].text.map((t) => [t.s.replaceAll("\u200b", "|"), Math.round(t.x / 0.75), t.fill]);
const code = async (html, options) => Buffer.from(objects(await print(html, options)).find((o) => o?.data?.includes?.("BT"))?.data ?? "").toString("latin1");

test("a coloured glyph is its layers in their colours, and one piece of text", async () => {
  assert.deepEqual(await shown(`<p style="color:#00f">a${FACE}a`), [["a", 0, "0 0 1 rg"],
    [FACE, 60, "0 0 1 rg"], ["|", 60, "1 0 0 rg"], ["|", 60, "0 0 1 rg"], ["|", 60, "0 0 1 rg"], ["a", 160, "0 0 1 rg"]]);
  const drawn = await code(`<p>${FACE}`);
  // The glyph itself can't be seen, and the text has nothing of the layers.
  assert.match(drawn, /3 Tr<0002>Tj 0 Tr\/Span<<\/ActualText\(\)>>BDC\n1 0 0 rg\n\[1000<0003>\]TJ/);
  // Two in a row, with room between letters.
  assert.deepEqual((await shown(`<p style="letter-spacing:10px">${FACE}${FACE}`)).map(([, x]) => x), [0, 0, 0, 0, 110, 110, 110, 110]);
  // Where the text is half transparent, so are they.
  assert.match(await code(`<p style="color:#0008">${FACE}`), /\/A136 gs[^]*1 0 0 rg[^]*\/A27 gs/);
});

test("emoji join, also behind a font that has none", async () => {
  const words = async (text) => (await shown(`<p>${text}`)).filter(([s]) => s !== "|").map(([s, x]) => [s, x]);
  for (const text of [B + R, WOMAN + JOINER + FACE, WOMAN + SKIN]) assert.deepEqual(await words(`${text}a`), [[text, 0], ["a", 100]], text);
  // Those that don't leave no room for what would have joined them.
  assert.deepEqual((await words(FACE + JOINER + FACE)).map(([, x]) => x), [0, 100]);
  // A line may end between them, never inside.
  const at = async (width, text) => read(await print(`<p style="width:${width}px">${text}`)).pages[0].text.filter((t) => !/^\u200b/.test(t.s)).map((t) => [t.s, Math.round(1500 - t.y / 0.75)]);
  const [one, two] = [B + R, WOMAN + SKIN];
  const lines = await at(250, one + two + one);
  assert.deepEqual(lines.map(([s]) => s), [one, two, one]);
  assert.equal(lines[0][1], lines[1][1]);
  assert.equal(lines[2][1], lines[1][1] + 100);
});

test("damage in the tables of colours is harmless", async () => {
  for (const [tag, at, value] of [["COLR", 2, 65535], ["COLR", 4, 65535], ["COLR", 12, 0], ["COLR", 18, 65535], ["CPAL", 8, 65535]]) {
    const table = Buffer.from(more[tag]);
    table.writeUInt16BE(value, at);
    const e = ttf({ widths, wide: true, more: { ...more, [tag]: table } });
    assert.ok((await print(`<p>${FACE}a${WOMAN}`, { assets: { e } })).length, `${tag} ${at}`);
  }
  // The same colours with the other kind of outlines.
  const o = otf({ widths: Object.fromEntries(Object.entries(widths).filter(([c]) => c.length === 1)), more: colours(Object.fromEntries(Object.entries(widths).filter(([c]) => c.length === 1)), { [FLAG]: [[BACK, 1]] }, palette) });
  assert.deepEqual((await shown(`<p>${FLAG}`, { assets: { e: o } })).map(([s, , fill]) => [s, fill]), [[FLAG, "0 g"], ["|", "0 .502 0 rg"]]);
});

test("layers of other widths than their emoji start where it does, and the text goes on behind it", async () => {
  const w = { a: 500, [FACE]: 1000, [BACK]: 0, [EYES]: 500 };
  const e = ttf({ widths: w, wide: true, more: colours(w, { [FACE]: [[BACK, 0], [EYES, 1]] }, palette) });
  assert.deepEqual((await shown(`<p style="letter-spacing:10px">${FACE}a`, { assets: { e } })).map(([, x]) => x), [0, 0, 0, 110]);
});
