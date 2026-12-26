// Documents whose pages differ: `page`, named `@page` rules and `@page :first`. Where the words go is in test/cases/pages-*.html.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { read } from "./read.mjs";

const render = async (html, options) => read(await pdf(html, { tagged: false, compress: false, preferCSSPageSize: true, onWarning: assert.fail, ...options }));
const sizes = ({ pages }) => pages.map((p) => `${Math.round(p.width)}x${Math.round(p.height)}`).join(" ");
const texts = ({ pages }) => pages.map((p) => p.text.map((t) => t.s).join(" "));

const STYLE = `<style>@page{size:300px 400px;margin:40px}@page wide{size:500px 320px;margin:20px}
  body{margin:0;font:16px/20px Arial}h2{margin:0;font-size:16px}.w{page:wide}</style>`;
const DOC = `${STYLE}<a href="#b">to b</a><div class=w><h2 id=a>A</h2><a href="#b">down</a></div><h2 id=b>B</h2><a href="#a">up</a>`;

test("a table on landscape pages between portrait ones", async () => {
  const css = "<style>@page { size: A4; margin: 20mm } @page wide { size: A4 landscape } table { page: wide }</style>";
  assert.equal(sizes(await render(css + "<h2>Text</h2><table><tr><td>wide</table><h2>Back</h2>")), "595x842 842x595 595x842");
  const long = await render(css + `<h2>Text</h2><table>${"<tr><td>wide".repeat(60)}</table><h2>Back</h2>`);
  assert.equal(sizes(long), "595x842 842x595 842x595 842x595 595x842");
});

test("a cover reaches the edges of the paper", async () => {
  const cover = '<div style="background: #fc8; height: 100vh">Cover</div><p>Next page';
  for (const css of ["@page { margin: 30px } @page :first { margin: 0 }", "@page { margin: 30px } @page cover { margin: 0 } div { page: cover }"]) {
    const { pages, width, height } = await render(`<style>body { margin: 0 } ${css}</style>${cover}`, { printBackground: true });
    assert.equal(pages.length, 2);
    const [{ x, y, w, h }] = pages[0].rects;
    for (const [is, should] of [[x, 0], [y, 0], [w, width], [h, height]]) assert.ok(Math.abs(is - should) < 1, css);
    assert.equal(pages[1].rects.length, 0);
    assert.equal(pages[1].text[0].x, 22.5);
  }
});

test("the size of a page comes from the rule for its name, then for the first page, then for all", async () => {
  const all = "@page{size:300px 400px}", first = "@page :first{size:200px 200px}", wide = "@page wide{size:500px 300px}";
  const doc = "<p class=w>x<p>y<p class=w>z";
  for (const css of [all + first + wide, wide + first + all]) {
    assert.equal(sizes(await render(`<style>${css}.w{page:wide}</style>${doc}`)), "375x225 225x300 375x225");
    assert.equal(sizes(await render(`<style>${css}</style>${doc}`)), "150x150");
  }
  assert.equal(sizes(await render(`<style>${all}@page wide{size:landscape}.w{page:wide}</style>${doc}`, { width: 400, height: 600 })), "450x300 225x300 450x300");
});

test("the items of flex boxes and grids choose the paper", async () => {
  const css = "@page{size:A4}@page wide{size:A4 landscape}@page wide:first{margin-top:5cm}.w{page:wide}";
  const of = async (style, items) => sizes(await render(`<style>${css}</style><div style="${style}">${items}</div>`));
  const [p, l] = ["595x842", "842x595"], items = "<p>portrait</p><section class=w>landscape</section><p>portrait</p>";
  assert.equal(await of("display:flex;flex-direction:column", items), [p, l, p].join(" "));
  assert.equal(await of("display:flex;flex-direction:column", `<div><img class=w alt=x></div>${items}`), [p, l, p].join(" "));
  // What stands side by side stays together, and so does a grid.
  for (const style of ["display:flex", "display:grid"]) assert.equal(await of(style, items), l);
  // The margin of the first page is for a first page with that name.
  const y = async (html) => (await render(`<style>${css}</style>${html}`)).pages.map((q) => Math.round(q.height - q.text[0].y));
  const [[first, second], [, later]] = [await y('<p class=w>a<p class=w style="break-before:page">b'), await y("<p>a<p class=w>b")];
  assert.ok(first > second + 90 && second === later, `${first} ${second} ${later}`);
});

test("paper from the options is turned when the page is", async () => {
  const o = { preferCSSPageSize: false, width: 400, height: 600 };
  assert.equal(sizes(await render(DOC, o)), "300x450 450x300 300x450");
  assert.equal(sizes(await render("<style>@page{size:landscape}</style>x", o)), "450x300");
});

test("links and bookmarks lead to pages of another size", async () => {
  for (const scale of [1, 0.5]) {
    const { pages, objs } = await render(DOC, { outline: true, scale });
    assert.equal(sizes({ pages }), "225x300 375x240 225x300");
    const links = pages.map((p) => /\/Dest\[(\d+) 0 R\/XYZ ([\d.]+) ([\d.]+)/.exec(p.dict).slice(1).map(Number));
    assert.deepEqual(links.map((l) => l.slice(1)), [[30, 270], [30, 270], [15, 225]]);
    const [a, b] = [links[2][0], links[0][0]];
    assert.match(objs[a].dict, /MediaBox\[0 0 375 240\]/);
    const marks = objs.filter((o) => o && /^<<\/Title/.test(o.dict)).map((o) => /Dest\[(\d+) 0 R\/XYZ ([\d.]+) ([\d.]+)/.exec(o.dict).slice(1).map(Number));
    assert.deepEqual(marks, [[a, 15, 225], [b, 30, 270]]);
    // The area of the link on the wide page is where its text is.
    const [x0, y0, x1, y1] = /\/Rect\[([^\]]+)\]/.exec(pages[1].dict)[1].trim().split(" ").map(Number);
    const at = pages[1].text.find((t) => t.s === "down");
    assert.ok(x0 === at.x && x1 > x0 && y0 < at.y && y1 > at.y);
  }
});

test("a range of pages keeps the size of each", async () => {
  const r = await render(DOC, { pageRanges: "2-3" });
  assert.equal(sizes(r), "375x240 225x300");
  assert.deepEqual(texts(r), ["A down", "B up"]);
});

test("templates and margin boxes fit each page", async () => {
  const boxes = `<style>@page{@top-right{content:"all"}}@page wide{@top-right{content:"wide"}}</style>`;
  const { pages } = await render(DOC.replace("</style>", "</style>" + boxes), {
    displayHeaderFooter: true, headerTemplate: "<b></b>", footerTemplate: '<b style="font-size:10px;margin-left:auto" class=pageNumber></b>',
  });
  assert.deepEqual(pages.map((p) => p.text.map((t) => t.s).filter((s) => /all|wide|^\d$/.test(s)).sort().join()), ["1,all", "2,wide", "3,all"]);
  for (const p of pages) {
    const [foot, box] = [/^\d$/, /all|wide/].map((r) => p.text.find((t) => r.test(t.s)));
    assert.ok(foot.y < 20 && foot.x > p.width * 0.85, "footer");
    assert.ok(box.y > p.height - 30 && box.x > p.width * 0.6 && box.x < p.width, "margin box");
  }
});

test("a tagged document has every part of a box in its structure once", async () => {
  const html = `<html lang=en><title>t</title>${STYLE}<div style="border:1px solid">one<p class=w>two</p>three</div>`;
  const { pages, objs } = await render(html, { tagged: true, printBackground: true });
  assert.equal(sizes({ pages }), "225x300 375x240 225x300");
  assert.equal(objs.filter((o) => o && /\/S\/P\b/.test(o.dict)).length, 1);
  // The border is on every page, open where it goes on.
  assert.deepEqual(pages.map((p) => p.rects.length), [3, 2, 3]);
});

test("thousands of page changes take no more than their share of time", async () => {
  const html = `${STYLE}<div style="border:1px solid"><div style="border:1px solid">${"<p class=w>w<p>p".repeat(4000)}</div></div>`;
  const start = performance.now();
  assert.equal((await render(html)).pages.length, 8000);
  assert.ok(performance.now() - start < 10000);
});

test("the background of @page covers the whole paper, below everything", async () => {
  const css = "<style>:root{--c:#0f0} body{margin:0} @page{size:300px 400px;margin:40px;background:red;@top-left{content:'T'}} @page b{background:var(--c)} .b{page:b}</style>";
  const { pages } = await render(`${css}<p>One<p class=b>Two`, { printBackground: true });
  const boxes = pages.map((p) => p.rects.map((r) => [r.fill, ...[r.x, r.y, r.w, r.h].map(Math.round)]));
  assert.deepEqual(boxes, [[["1 0 0 rg", 0, 0, 225, 300]], [["0 1 0 rg", 0, 0, 225, 300]]]);
  assert.deepEqual(pages.map((p) => p.text.map((t) => t.s).join(" ")), ["T One", "T Two"]);
  const plain = await render(`${css}<p>One`, { printBackground: false });
  assert.deepEqual(plain.pages[0].rects, []);
});

test("an image behind a page is asked for once, and only pages of its kind have it", async () => {
  const asked = [];
  const image = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path d="M0 0h10v10z" fill="#00f"/></svg>');
  const html = "<style>@page{size:300px 400px} @page:first{background:url(paper.svg) 0 0/cover}</style><p>One<p style='break-before:page'>Two";
  const out = await pdf(html, { tagged: false, compress: false, preferCSSPageSize: true, printBackground: true, assets: (url) => (asked.push(url), image) });
  assert.deepEqual(asked, ["paper.svg"]);
  const text = new TextDecoder("latin1").decode(out);
  assert.equal(text.match(/\/Contents/g).length, 2);
  assert.equal(text.match(/0 0 1 rg/g).length, 1);
});
