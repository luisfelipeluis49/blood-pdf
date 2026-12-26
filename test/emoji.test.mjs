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
/** What is on the page: each character with its place and width, and what draws it when it has colours. */
const shown = async (html, options) => read(await print(html, options)).pages[0].text.flatMap((t) => t.chars).map(({ c, x, w, proc }) => [c, Math.round(x / 0.75), Math.round(w / 0.75), ...(proc ? [proc.replace(/^.* d0\s+/, "").replace(/\s+/g, " ").trim()] : [])]);
/** What draws layers of these glyphs and colours, the last one with the opacity `a`. */
const layered = (list) => list.map(([cid, color, a], i) => `${a ? `/A${a} gs ` : ""}${color ? `${color} ` : ""}${i ? "" : "/F33 1000 Tf "}BT <000${cid}>Tj ET`).join(" ");

test("a coloured glyph draws its layers in their colours, and is one piece of text", async () => {
  const face = layered([[3, "1 0 0 rg", 255], [4, "0 0 1 rg"], [4, "", 51]]);
  assert.deepEqual(await shown(`<p style="color:#00f">a${FACE}a`), [["a", 0, 60], [FACE, 60, 100, face], ["a", 160, 60]]);
  // Two in a row, with room between letters.
  assert.deepEqual((await shown(`<p style="letter-spacing:10px">${FACE}${FACE}`)).map(([, x]) => x), [0, 110]);
  // Half transparent text is so as a whole.
  assert.deepEqual(await shown(`<p style="color:#00f8">${FACE}`), [[FACE, 0, 100, "/A136 gs /C1 Do"]]);
  // Equal ones are drawn once, also in other colours when they have none of the text.
  const drawings = async (html) => objects(await print(html)).filter((o) => / d0\n/.test(Buffer.from(o?.data ?? "").toString("latin1"))).length;
  assert.equal(await drawings(`<p>${WOMAN}${WOMAN}<b style="color:red">${WOMAN}</b>`), 1);
  assert.equal(await drawings(`<p>${FACE}${FACE}<b style="color:red">${FACE}</b>`), 2);
});

test("emoji join, also behind a font that has none", async () => {
  const words = async (text) => (await shown(`<p>${text}`)).map(([s, x]) => [s, x]);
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
  assert.deepEqual(await shown(`<p>${FLAG}`, { assets: { e: o } }), [[FLAG, 0, 100, layered([[3, "0 .502 0 rg", 255]])]]);
});

test("the text goes on behind an emoji, whatever the widths of its layers", async () => {
  const w = { a: 500, [FACE]: 1000, [BACK]: 0, [EYES]: 500 };
  const e = ttf({ widths: w, wide: true, more: colours(w, { [FACE]: [[BACK, 0], [EYES, 1]] }, palette) });
  assert.deepEqual((await shown(`<p style="letter-spacing:10px">${FACE}a`, { assets: { e } })).map(([, x, w]) => [x, w]), [[0, 100], [110, 60]]);
});
