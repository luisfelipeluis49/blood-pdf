// Table borders and backgrounds, which the word positions of the documents in test/cases do not show.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { objects, read } from "./read.mjs";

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

test("border shorthands and longhands accept windowtext and other system colours", async () => {
  // Exact issue #80 repro: all four tables give cell A a 2.25pt (3px) black border and no warnings.
  const row = (label, style) =>
    `<p>${label}</p><table border="1" cellspacing="0" style="border-collapse:collapse;border:none"><tr>` +
    `<td style="${style};padding:8px">A</td><td style="border:solid black 1pt;border-left:none;padding:8px">B</td></tr></table>`;
  const html =
    row("1. solid black 2.25pt", "border:solid black 2.25pt") +
    row("2. solid windowtext 2.25pt", "border:solid windowtext 2.25pt") +
    row("3. 2.25pt solid windowtext", "border:2.25pt solid windowtext") +
    row("4. longhands with border-color: windowtext", "border-style:solid;border-width:2.25pt;border-color:windowtext");
  const warns = [];
  const doc = read(await pdf(html, { format: "a4", tagged: false, onWarning: (w) => warns.push(w) }));
  assert.deepEqual(warns, []);
  const thick = doc.pages[0].rects.filter((r) => r.w === 2.25 || r.h === 2.25);
  assert.equal(thick.length, 16);
  assert.ok(thick.every((r) => r.fill === "0 g"));

  // Every token order, case-insensitivity, var(), and longhands resolve windowtext to black (not currentcolor).
  const one = (style) => rects(`<table border=1 cellspacing=0 style="border-collapse:collapse;border:none"><tr><td style="color:red;${style}">a</table>`);
  const ref = await one("border:2.25pt solid black");
  assert.equal(ref.length, 4);
  assert.ok(ref.every((r) => r[0] === "0 g" && (r[3] === 3 || r[4] === 3)));
  for (const decl of [
    "border:solid windowtext 2.25pt",
    "border:2.25pt solid windowtext",
    "border:WindowText 2.25pt solid",
    "border:solid 2.25pt WINDOWTEXT",
    "border:2.25pt windowtext solid",
    "border:windowtext solid 2.25pt",
    "--c:windowtext;border:solid var(--c) 2.25pt",
    "border-style:solid;border-width:2.25pt;border-color:windowtext",
    "border-style:solid;border-width:2.25pt;border-top-color:canvastext;border-right-color:buttontext;border-bottom-color:buttonborder;border-left-color:fieldtext",
  ]) {
    assert.deepEqual(await one(decl), ref, decl);
  }
  // Partial border shorthand (default medium = 3px width) and distinct system colours on side/logical shorthands.
  assert.deepEqual(await one("border:solid windowtext"), ref);
  assert.deepEqual(
    (await rects(`<div style="color:red;width:40px;height:20px;border-top:2px solid linktext;border-right:2px solid graytext;border-bottom:2px solid activetext;border-left:2px solid buttonface"></div>`)).map((r) => [r[0], r[1], r[2]]),
    [["0 0 .933 rg", 0, 0], [RED, 0, 22], [".937 g", 0, 0], [".502 g", 42, 0]],
  );
  assert.deepEqual(
    (await rects(`<div style="color:red;width:40px;height:20px;border-block:2px solid linktext;border-inline:2px solid graytext"></div>`)).map((r) => [r[0], r[1], r[2]]),
    [["0 0 .933 rg", 0, 0], ["0 0 .933 rg", 0, 22], [".502 g", 0, 0], [".502 g", 42, 0]],
  );
  assert.deepEqual(
    (await rects(`<div dir=rtl style="color:red;width:40px;height:20px;border-block-start:2px solid linktext;border-inline-start:2px solid graytext;border-block-end:2px solid activetext;border-inline-end:2px solid visitedtext"></div>`)).map((r) => [r[0], r[1], r[2]]),
    [["0 0 .933 rg", 0, 0], [RED, 0, 22], [".333 .102 .545 rg", 0, 0], [".502 g", 42, 0]],
  );
  // outline and column-rule share border_values and resolve system colours explicitly (not currentcolor).
  const outBytes = await pdf(`<!doctype html><body style="margin:20px"><div style="color:red;width:40px;height:20px;outline:2px solid windowtext"></div><div style="color:red;width:40px;height:20px;outline:2px solid linktext"></div>`, { tagged: false });
  const outStream = objects(outBytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  assert.match(outStream, /32 w\n304 \d+ 672 352 re\nS\n/);
  assert.doesNotMatch(outStream, /1 0 0 RG/);
  assert.match(outStream, /0 0 \.933 RG\n32 w\n304 \d+ 672 352 re\nS\n/);
  const col = await rects(`<div style="color:red;columns:2;column-gap:10px;column-rule:2px solid linktext;width:100px"><p style="margin:0">a</p><p style="margin:0;break-before:column">b</p></div>`);
  assert.deepEqual(col.map((r) => [r[0], r[3]]), [["0 0 .933 rg", 2]]);
  // border-color 4-value shorthand with system colours.
  assert.deepEqual(
    (await rects(`<div style="color:red;width:40px;height:20px;border:2px solid;border-color:linktext graytext activetext visitedtext"></div>`)).map((r) => [r[0], r[1], r[2]]),
    [["0 0 .933 rg", 0, 0], [RED, 0, 22], [".333 .102 .545 rg", 0, 0], [".502 g", 42, 0]],
  );

  // Invalid declarations are still rejected and keep the earlier valid border.
  const base = await one("border:1px solid blue");
  for (const bad of [
    "border:1px solid blue;border:2.25pt solid notacolor",
    "border:1px solid blue;border:2.25pt solid windowtext red",
    "border:1px solid blue;border:2.25pt solid windowtext canvastext",
    "border:1px solid blue;border:2.25pt solid dashed windowtext",
    "border:1px solid blue;border:2.25pt 1pt solid windowtext",
    "border:1px solid blue;border:thin 2.25pt solid windowtext",
    "border:1px solid blue;border-color:windowtext notacolor",
  ]) {
    assert.deepEqual(await one(bad), base, bad);
  }
});
