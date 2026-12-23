// Table borders and backgrounds, which the word positions of the documents in test/cases do not show.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { read } from "./read.mjs";

/** Filled rectangles in px from the top left of the first page: [colour, x, y, width, height]. */
async function rects(html) {
  const { pages, height } = read(await pdf(`<!doctype html><style>body{margin:0;font:16px/20px Arial}td{padding:0;width:40px;height:20px}</style>${html}`, { width: 400, height: 400, printBackground: true }));
  const px = (v) => Math.round(v / 0.75 * 100) / 100;
  return pages[0].rects.map((r) => [r.fill, px(r.x), px(height - r.y - r.h), px(r.w), px(r.h)]);
}
const RED = "1 0 0 rg", BLUE = "0 0 1 rg";

test("row groups and rows take part in collapsed borders", async () => {
  const lines = await rects("<table style='border-collapse:collapse'><thead style='border-bottom:4px solid red'><tr><td>a<td>b</thead><tbody style='border-top:2px solid blue'><tr style='border-right:2px solid blue'><td>c<td>d</table>");
  assert.deepEqual(lines.filter((r) => r[0] === BLUE), [[BLUE, 80, 24, 2, 20]]);
  assert.deepEqual(lines.find((r) => r[0] === RED), [RED, 0, 20, 82, 4]);
});

test("a cell that spans rows has its side borders all the way down", async () => {
  const lines = await rects("<table style='border-collapse:collapse'><tr><td>a<td rowspan=2 style='border-left:2px solid red'>b<tr><td>c</table>");
  assert.deepEqual(lines.map((r) => r.slice(0, 2)), [[RED, 40], [RED, 40]]);
  assert.equal(lines[0][4] + lines[1][4], 40);
});

test("collapsed double borders have two lines", async () => {
  const lines = await rects("<table style='border-collapse:collapse'><tr><td style='border-bottom:3px double red'>a</table>");
  assert.deepEqual(lines, [[RED, 0, 20, 40, 1], [RED, 0, 22, 40, 1]]);
});

test("separate borders that touch are drawn as one line", async () => {
  const lines = await rects("<table style='border-spacing:0'><tr><td style='border-bottom:2px solid red'>a<td style='border-bottom:2px solid red'>b<tr><td style='border:solid blue;border-width:0 1px'>c<td style='border:solid blue;border-width:0 1px'>d</table>");
  assert.deepEqual(lines, [[RED, 0, 20, 84, 2], [BLUE, 0, 22, 1, 20], [BLUE, 41, 22, 2, 20], [BLUE, 83, 22, 1, 20]]);
});

test("table backgrounds stay off when backgrounds are not printed", async () => {
  for (const table of ["", " style='border-spacing:0'", " style='border-collapse:collapse'"]) {
    const { pages } = read(await pdf(`<table${table}><tr style='background:red'><td style='background:red;border:1px solid blue'>a<td style='background:red'>b</table>`, { printBackground: false }));
    assert.deepEqual([...new Set(pages[0].rects.map((r) => r.fill))], [BLUE]);
  }
});

test("row backgrounds leave the space between cells free", async () => {
  const cells = await rects("<table><tr style='background:red'><td>a<td>b</table>");
  assert.deepEqual(cells, [[RED, 2, 2, 40, 20], [RED, 44, 2, 40, 20]]);
});

test("inset and outset borders have a bright and a dark side", async () => {
  const fills = async (html) => [...new Set((await rects(html)).map((r) => r[0]))];
  assert.deepEqual(await fills("<div style='border:2px outset #c00'>a</div>"), [RED, ".471 0 0 rg"]);
  assert.deepEqual(await fills("<table border=1><tr></table>"), [".659 g", ".329 g"]);
  assert.deepEqual(await fills("<hr>"), [".604 g", ".933 g"]);
});

test("a shadow that goes on over a page end stays out of the margins", async () => {
  const html = "<body style='margin:0'><p style='margin:0;height:300px'>a<div style='height:100px;box-shadow:0 0 0 6px red'>b</div>";
  const { pages } = read(await pdf(html, { width: 400, height: 400, margin: { top: 30, bottom: 30, left: 30, right: 30 } }));
  assert.deepEqual(pages.map((p) => p.clips.map((c) => [c.y, c.h].map(Math.round))), [[[22, 257]], [[22, 257]]]);
});
