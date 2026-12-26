// Table borders and backgrounds, which the word positions of the documents in test/cases do not show.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { read } from "./read.mjs";

/** Filled rectangles in px from the top left of the first page: [colour, x, y, width, height]. */
async function rects(html) {
  const { pages, height } = read(await pdf(`<!doctype html><style>body{margin:0;font:16px/20px Arial}td{padding:0;width:40px;height:20px}</style>${html}`, { width: 400, height: 400, printBackground: true, tagged: false }));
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
    const { pages } = read(await pdf(`<table${table}><tr style='background:red'><td style='background:red;border:1px solid blue'>a<td style='background:red'>b</table>`, { printBackground: false, tagged: false }));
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
  const { pages } = read(await pdf(html, { width: 400, height: 400, margin: { top: 30, bottom: 30, left: 30, right: 30 }, tagged: false }));
  // The content of a page ends at its margins, whatever it is.
  assert.deepEqual(pages.map((p) => p.clips.map((c) => [c.x, c.y, c.w, c.h])), [[[21.75, 21.75, 256.5, 256.5]], [[21.75, 21.75, 256.5, 256.5]]]);
});

test("repeated table rows keep stripes, borders, alignment and empty rows across pages", async () => {
  const rows = Array.from({ length: 30 }, (_, i) => `<tr><td>r${i}<td class=r>${i * 10}<td>${i === 14 ? "long wrapped cell text here" : "ok"}`).join("");
  const html = `<!doctype html><style>body{margin:0;font:12px/16px Arial}table{width:100%;border-collapse:collapse}
    td{padding:2px 4px;border-bottom:1px solid #ccc;vertical-align:middle}.r{text-align:right}
    tr:nth-child(odd){background:#fff}tr:nth-child(even){background:#eee}</style><table><thead><tr><th>a<th>b<th>c</thead><tbody>${rows}<tr></tr><tr><td>end<td>1<td>z</tbody></table>`;
  const on = read(await pdf(html, { width: 220, height: 220, printBackground: true, tagged: false }));
  const off = read(await pdf(html, { width: 220, height: 220, printBackground: false, tagged: false }));
  assert.ok(on.pages.length >= 2);
  const words = (doc) => doc.pages.flatMap((p) => p.text.map((t) => t.s));
  assert.deepEqual(words(on), words(off));
  assert.ok(words(on).includes("r29") && words(on).includes("end"));
  // Striped backgrounds (including opaque white #fff) appear with printBackground on and disappear when off, while borders remain.
  const fills = (doc) => [...new Set(doc.pages.flatMap((p) => p.rects.map((r) => r.fill)))];
  assert.ok(fills(on).includes("1 g") && fills(on).includes(".933 g") && fills(on).includes(".8 g") && !fills(on).includes("0 g"));
  assert.deepEqual(fills(off), [".8 g"]);
  // Header/footer templates clear the node tree before painting; I_ROW rows still paint intact.
  const hf = read(await pdf(html, { width: 220, height: 220, margin: { top: 20, bottom: 20 }, displayHeaderFooter: true, headerTemplate: "<span>H</span>", footerTemplate: "<span class=pageNumber></span>", tagged: false }));
  assert.deepEqual(words(hf).filter((w) => w.startsWith("r") || w === "end"), words(on).filter((w) => w.startsWith("r") || w === "end"));
});

test("omitted end tags match explicit ones when repeated", async () => {
  const css = "<style>body{margin:0;font:12px Arial}table{width:100%;border-collapse:collapse}td{padding:2px}.n{text-align:right}</style>";
  const open = `${css}<table>${Array.from({ length: 12 }, (_, i) => `<tr><td>${i}<td><q>a${i}<td class=n>${i * 3}`).join("")}</table><p>one<p>two<ul><li>x<li>y</ul>`;
  const closed = `${css}<table>${Array.from({ length: 12 }, (_, i) => `<tr><td>${i}</td><td><q>a${i}</q></td><td class=n>${i * 3}</td></tr>`).join("")}</table><p>one</p><p>two</p><ul><li>x</li><li>y</li></ul>`;
  // Without a date, or the second render may start in the next second.
  const options = { width: 220, height: 220, metadata: { creationDate: null }, tagged: false };
  assert.deepEqual(await pdf(open, options), await pdf(closed, options));
});

test("text right after a repeated tag reads the same as text the parser meets on the slow path", async () => {
  const css = "<style>body{margin:0;font:12px Arial}td{padding:2px;border:1px solid}</style>";
  const rows = (f) => Array.from({ length: 14 }, (_, i) => f(i)).join("");
  // `<!---->` and `</TD>` keep the parser from closing the element in the same step as its text.
  const fast = `${css}<table>${rows((i) => `<tr><td>w${i}</td><td>x y</td><td>${i}`)}</table>${rows((i) => `<p><span>a${i}</span> <b>b</b><details><summary>s</summary>hid</details>`)}`;
  const slow = `${css}<table>${rows((i) => `<tr><td>w${i}<!----></TD><td>x y<!----></td><td>${i}<!---->`)}</table>${rows((i) => `<p><span>a${i}<!----></span> <b>b<!----></B><details><summary>s<!----></summary>hid<!----></details>`)}`;
  const options = { width: 220, height: 220, metadata: { creationDate: null }, tagged: false };
  assert.deepEqual(await pdf(fast, options), await pdf(slow, options));
});
