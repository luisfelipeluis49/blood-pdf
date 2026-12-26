// Lines of Chinese, Japanese and Korean text: where they stretch, where they end, and punctuation that takes half its room.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { otf, shaping, ttf } from "./font.mjs";
import { read } from "./read.mjs";

const WIDE = "\ue000";
const widths = { ...Object.fromEntries([..."漢字かな①、。」）「（・：　！"].map((c) => [c, 1000])), " ": 250, a: 500, b: 500, "가": 900, "나": 900, [WIDE]: 300 };
const HALF = [0, 0, -500], MOVED = [-500, 0, -500], MIDDLE = [-250, 0, -500];
const more = shaping(widths, { script: "latn",
  gsub: [{ tag: "calt", context: { format: 3, back: ["가나"], input: [" "], ahead: ["가나"], run: [[0, 1]] } }, { tag: null, single: { " ": WIDE } }],
  gpos: [{ tag: "halt", move: { "、": HALF, "。": HALF, "」": HALF, "）": HALF, "「": MOVED, "（": MOVED, "・": MIDDLE, "：": MIDDLE } }, { tag: "kern", pair: { "かな": -100, "なか": -100 }, advance: true }] });

/** The lines of `html` in letters of 100 px: the text, and where each letter is. The same with both kinds of outlines. */
async function lines(html, options) {
  const all = await Promise.all([ttf, otf].map(async (font) => {
    const bytes = await pdf(`<!doctype html><style>@font-face{font-family:F;src:url(f)}body{margin:0;font:100px/1 F}p{margin:0}</style>${html}`, {
      width: 1500, height: 3000, tagged: false, assets: { f: font({ widths, more, ...options }) }, onWarning: assert.fail });
    const by = new Map();
    for (const t of read(bytes).pages[0].text) for (const c of t.chars) by.set(Math.round(t.y), [...(by.get(Math.round(t.y)) ?? []), c]);
    return [...by].sort(([a], [b]) => b - a).map(([, chars]) => {
      chars.sort((a, b) => a.x - b.x);
      return [chars.map((c) => c.c).join("").trim(), ...chars.filter((c) => c.c !== " ").map((c) => Math.round(c.x / 0.75))];
    });
  }));
  assert.deepEqual(all[0], all[1]);
  return all[0];
}
const box = (width, text, css = "") => `<p style="width:${width}px;text-align:justify;${css}">${text}</p>`;

test("justified lines stretch next to ideographs, on both sides, and at spaces", async () => {
  assert.deepEqual(await lines(box(430, "漢字漢字漢字")), [["漢字漢字", 0, 110, 220, 330], ["漢字", 0, 100]]);
  // Two letters in between stay together.
  assert.deepEqual(await lines(box(430, "漢ab字漢字漢")), [["漢ab字漢", 0, 110, 160, 220, 330], ["字漢", 0, 100]]);
  // Behind an ideograph a space makes for two, before one it does not, and elements in between change nothing.
  const spaced = [["a 漢字 a", 0, 81, 187, 324], ["漢字漢", 0, 137, 274], ["字", 0]];
  assert.deepEqual(await lines(box(374, "a 漢字 a漢字漢字")), spaced);
  assert.deepEqual(await lines(box(374, "a <b style='font-weight:inherit'>漢</b><i style='font-style:normal'>字 a</i>漢字漢字")), spaced);
  assert.deepEqual(await lines(box(320, "漢<span style='display:inline-block;width:100px;height:9px'></span>字漢")), [["漢字", 0, 220], ["漢", 0]]);
  // Signs do as ideographs do, Korean letters don't.
  assert.deepEqual(await lines(box(320, "①漢①漢")), [["①漢①", 0, 110, 220], ["漢", 0]]);
  assert.deepEqual(await lines(box(290, "가나가나")), [["가나가", 0, 90, 180], ["나", 0]]);
});

test("punctuation takes half its room next to other punctuation", async () => {
  const at = async (text) => (await lines(`<p style="white-space:nowrap">${text}`))[0].slice(1);
  assert.deepEqual(await at("漢、漢「漢」漢"), [0, 100, 200, 300, 400, 500, 600]);
  // What closes gives way to what closes, opens or stands in the middle, and to a wide space.
  for (const next of "、」）「（・：　") assert.deepEqual((await at(`漢。${next}漢`)).at(-1), 250, next);
  // What opens gives way to what stands in the middle or opens as well, but nothing gives way behind it.
  for (const [text, end] of [["（「", 250], ["・「", 250], ["　「", 250], ["「」", 300], ["「・", 300], ["・」", 300], ["・・", 300], ["！「", 300], ["。！", 300]]) assert.equal((await at(`漢${text}漢`)).at(-1), end, text);
  assert.deepEqual(await at("漢」。「漢"), [0, 100, 150, 200, 300]);
  // Not without the feature.
  assert.deepEqual((await lines("<p>漢。「漢", { more: {} }))[0], ["漢。「漢", 0, 100, 200, 300]);
});

test("a line may end between letters with kerning, which then goes", async () => {
  assert.deepEqual(await lines("<p style='width:300px'>漢字、「漢"), [["漢字、", 0, 100, 200], ["「漢", 0, 100]]);
  assert.deepEqual(await lines("<p style='width:390px'>かなかなかな"), [["かなかな", 0, 90, 180, 270], ["かな", 0, 90]]);
  assert.deepEqual(await lines("<p style='width:360px'>かなかなかな"), [["かなか", 0, 90, 180], ["なかな", 0, 90, 180]]);
});

test("Korean fonts make the space between words wider", async () => {
  assert.deepEqual(await lines("<p>가 나 a 가"), [["가 나 a 가", 0, 120, 235, 310]]);
  // That goes with the space at the end of a line, which has no part in stretching it.
  assert.deepEqual(await lines(box(320, "가 나 가")), [["가 나", 0, 230], ["가", 0]]);
  assert.deepEqual(await lines("<p style='width:215px;text-align:right'>가 나 가"), [["가 나", 5, 125], ["가", 125]]);
});
