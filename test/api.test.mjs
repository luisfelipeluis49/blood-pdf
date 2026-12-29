import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import puppeteer, { createPDFStream, launch, pdf, PDFMemoryLimitError } from "../js/mod.js";
import { read } from "./read.mjs";

/** The PDF as text, with its drawing operators in the clear. */
const raw = async (html, options) => Buffer.from(await pdf(html, { tagged: false, ...options, compress: false })).toString("latin1");
const text = (page) => page.text.map((t) => t.s).join(" ");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM/////w8AH+4F+7C4l8kAAAAASUVORK5CYII=", "base64");

test("page size, orientation and margins", async () => {
  const size = async (o) => {
    const { width, height } = read(await pdf("<p>x", { tagged: false, ...o }));
    return [Math.round(width), Math.round(height)];
  };
  assert.deepEqual(await size(), [612, 792]);
  assert.deepEqual(await size({ format: "A4" }), [595, 842]);
  assert.deepEqual(await size({ format: "a4", landscape: true }), [842, 595]);
  assert.deepEqual(await size({ width: "10cm", height: 200 }), [283, 150]);
  assert.deepEqual(await size({ format: "A5", width: "10cm" }), [420, 595]);
  const { pages } = read(await pdf("<body style='margin:0;font:10px/10px Arial'>x", { tagged: false, width: 400, height: 400, margin: { left: "1in", top: "72pt" } }));
  assert.equal(Math.round(pages[0].text[0].x), 72);
  assert.equal(Math.round(pages[0].text[0].y / 0.75), 400 - 96 - 8);
});

test("scale", async () => {
  const at = async (scale) => read(await pdf("<body style='margin:100px;font:20px Arial'>x", { tagged: false, scale })).pages[0].text[0];
  const [one, two] = [await at(1), await at(2)];
  assert.ok(Math.abs(two.x - 2 * one.x) < 0.1);
  assert.ok(Math.abs(two.size - 2 * one.size) < 0.1);
});

test("page ranges keep the page numbers", async () => {
  const html = "<p>one<p style='break-before:page'>two<p style='break-before:page'>three<p style='break-before:page'>four";
  const run = async (pageRanges) => read(await pdf(html, { tagged: false, pageRanges, displayHeaderFooter: true, margin: { bottom: 60, top: 60 }, headerTemplate: "<i></i>", footerTemplate: "<b style='font-size:9px'><span class=pageNumber></span>of<span class=totalPages></span></b>" })).pages.map(text);
  assert.deepEqual((await run("2, 4-")).map((t) => t.replace(/ /g, "")), ["2of4two", "4of4four"]);
  assert.equal((await run("")).length, 4);
  assert.equal((await run("-3")).length, 3);
  await assert.rejects(run("7"), RangeError);
  await assert.rejects(run("3-1"), TypeError);
  await assert.rejects(run("x"), TypeError);
});

test("bad options are refused", async () => {
  await assert.rejects(pdf("x", { tagged: false, format: "B4" }), TypeError);
  await assert.rejects(pdf("x", { tagged: false, width: "12 parsecs" }), TypeError);
  await assert.rejects(pdf("x", { tagged: false, margin: { left: -1 } }), TypeError);
  await assert.rejects(pdf("x", { tagged: false, margin: { left: "5in", right: "5in" } }), RangeError);
  await assert.rejects(pdf("x", { tagged: false, scale: 3 }), RangeError);
});

test("odd options are refused quickly or have a sensible meaning", async () => {
  const blank = " ".repeat(20000);
  for (const o of [
    { width: true }, { width: [500] }, { width: NaN }, { width: "1.2.3in" }, { width: "1" + blank + "x" }, { margin: "1cm" }, { mediaType: "tv" },
    { format: "constructor" }, { pageRanges: blank + "x" }, { pageRanges: "1" + blank + "x" }, { pageRanges: "1 2" }, { pageRanges: "0" },
    { metadata: { creationDate: new Date(NaN) } }, { metadata: { creationDate: "2026" } }, { metadata: { creationDate: new Date(8.64e15) } },
  ]) await assert.rejects(pdf("x", { tagged: false, ...o }), { name: "TypeError", message: /^blood-pdf: / }, JSON.stringify(o).slice(0, 60));
  for (const o of [{}, { metadata: null, margin: null, pageRanges: null, scale: null, assets: null }, { pageRanges: 1 }]) assert.equal(read(await pdf("x", { tagged: false, ...o })).pages.length, 1);
  for (const html of [undefined, null, 5, {}]) await assert.rejects(pdf(html, { tagged: false }), { name: "TypeError", message: /^blood-pdf: / });
  assert.equal(text(read(await pdf(new TextEncoder().encode("hello").buffer, { tagged: false })).pages[0]), "hello");
  // Unclosed tags must not cost more than a look.
  const start = performance.now();
  await pdf("<link ".repeat(40000), { tagged: false, assets: {} });
  assert.ok(performance.now() - start < 1000);
});

test("information dictionary", async () => {
  const creationDate = new Date(Date.UTC(2026, 0, 2, 3, 4, 5));
  const { info } = read(await pdf("<title>From &amp; page</title>x", { tagged: false, metadata: { author: "Zoë (x)", creator: "a\\b", creationDate } }));
  assert.match(info, /\/Title<FEFF00460072006F006D0020002600200070006100670065>/);
  assert.match(info, /\/Author<FEFF005a006f00eb00200028007800 ?29>/i);
  assert.match(info, /\/Creator\(a\\\\b\)/);
  assert.match(info, /\/CreationDate\(D:20260102030405Z\)/);
  const own = read(await pdf("<title>Page</title>x", { tagged: false, metadata: { title: "Mine", creationDate: null } })).info;
  assert.match(own, /\/Title\(Mine\)/);
  assert.equal(own.match(/\/Title/g).length, 1);
  assert.doesNotMatch(own, /CreationDate/);
});

test("the same input gives the same bytes", async () => {
  const run = () => pdf("<h1>x</h1><table><tr><td>1<td>2</table>", { tagged: false, metadata: { creationDate: null } });
  assert.deepEqual(await run(), await run());
});

test("deeply nested grids finish", () => {
  // In a process of its own, as a layout that never ends could not be stopped here.
  const code = `import { pdf } from "./js/mod.js"; await pdf("<style>div{display:grid}</style>" + "<div>x".repeat(25), { tagged: false });`;
  const { status } = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: new URL("..", import.meta.url), timeout: 20000 });
  assert.equal(status, 0);
});

test("links, anchors and outline", async () => {
  const html = "<h1 id=top>One</h1><p><a href='https://example.com/a?b=1&amp;c=(2)'>out</a> <a href='#end'>in</a> <a href='javascript:alert(1)'>bad</a> <a href='#nowhere'>lost</a><h2 id=end style='break-before:page'>Two</h2><h1>Three</h1>";
  const { pages, objs, catalog } = read(await pdf(html, { tagged: false, outline: true }));
  const first = pages[0].dict;
  assert.equal(first.match(/\/Subtype\/Link/g).length, 2);
  assert.match(first, /\/URI\(https:\/\/example\.com\/a\?b=1&c=(\\\(2\\\)|%282%29)\)/);
  assert.match(first, /\/Dest\[6 0 R\/XYZ/);
  assert.match(catalog, /\/Outlines/);
  assert.deepEqual(objs.filter((o) => o && /^<<\/Title/.test(o.dict)).length, 3);
});

test("links stay active in repeated table headers and footers, fixed boxes and templates", async () => {
  const rows = Array.from({ length: 8 }, (_, i) => `<tr><td>${i + 1}</td></tr>`).join("");
  const html = `<style>body{margin:0;font:14px Arial}.fix{position:fixed;bottom:0;right:0}td,th{height:40px}</style>
    <div class=fix><a href="https://example.com/fixed">Fixed</a></div>
    <table><thead><tr><th><a href="https://example.com/head">Head</a> <a href="#end">End</a> <a href="javascript:x">Bad</a></th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr><td><a href="https://example.com/foot">Foot</a></td></tr></tfoot></table>
    <p id=end>End</p>`;
  const { pages } = read(await pdf(html, {
    tagged: false, width: 400, height: 300, margin: { top: 40, right: 40, bottom: 40, left: 40 }, displayHeaderFooter: true,
    headerTemplate: `<div style="font-size:10px"><a href="https://example.com/hdr">Hdr</a><a href="javascript:y">Bad</a></div>`,
    footerTemplate: `<div style="font-size:10px"><a href="https://example.com/ftr">Ftr</a></div>`,
  }));
  assert.equal(pages.length, 3);
  for (const p of pages) {
    assert.equal(p.dict.match(/\/Subtype\/Link/g).length, 6);
    for (const u of ["head", "foot", "fixed", "hdr", "ftr"]) assert.match(p.dict, new RegExp(`/URI\\(https://example\\.com/${u}\\)`));
    assert.match(p.dict, /\/Dest\[7 0 R\/XYZ/);
    assert.doesNotMatch(p.dict, /javascript:/);
  }
  const footY = (p) => Number(/\/Rect\[[\d.]+ ([\d.]+) [\d.]+ [\d.]+ \][^>]*\/foot\)/.exec(p.dict)[1]);
  assert.ok(footY(pages[2]) > footY(pages[0]) + 20);
});

test("images and style sheets come from `assets`", async () => {
  const html = "<link rel=stylesheet href='a.css?x=1&amp;y'><img src='p.png' width=20><div style='background:url(q.png);width:50px;height:50px'></div><p>x";
  const asked = [];
  const assets = async (url, kind) => {
    asked.push(kind + " " + url);
    if (url === "q.png") throw new Error("offline");
    return kind === "image" ? PNG : "p{color:#f00}";
  };
  const warnings = [];
  const { pages } = read(await pdf(html, { tagged: false, assets, printBackground: true, onWarning: (w) => warnings.push(w.code + " " + w.url) }));
  assert.deepEqual(asked.sort(), ["image p.png", "image q.png", "stylesheet a.css?x=1&y"]);
  assert.deepEqual(warnings, ["asset_fetch_failed q.png", "missing_image q.png"]);
  assert.equal(pages[0].images.length, 1);
  assert.equal(pages[0].text[0].fill, "1 0 0 rg");
  for (const list of [{ "p.png": PNG }, new Map([["p.png", PNG]])]) assert.equal(read(await pdf("<img src=p.png>", { tagged: false, assets: list })).pages[0].images.length, 1);
});

test("every missing image is asked for once and reported", async () => {
  const urls = Array.from({ length: 1000 }, (_, i) => `https://example.com/pictures/number-${i}.png`);
  let asked = 0;
  const seen = [];
  await pdf(urls.map((u) => `<img src="${u}">`).join(""), { tagged: false, assets: () => void asked++, onWarning: (w) => seen.push(w.url) });
  assert.equal(asked, urls.length);
  assert.deepEqual(seen, urls);
  // Names that every object has are not assets, and a line break does not make two warnings.
  const odd = [];
  await pdf('<img src=constructor><img src="a\nb">', { tagged: false, assets: {}, onWarning: (w) => odd.push(`${w.code} ${w.url}`) });
  assert.deepEqual(odd, ["missing_image constructor", "missing_image a b"]);
});

test("a style sheet cannot end its element", async () => {
  const { pages } = read(await pdf("<link rel=stylesheet href=a><p>x", { tagged: false, assets: { a: "p{color:red}</STYLE><b>out</b>" } }));
  assert.equal(text(pages[0]), "x");
});

test("coordinates beyond a million units keep their sign", async () => {
  const { pages } = read(await pdf("<body style='margin:0'><div style='margin-left:-99999px;width:200000px;height:9px;background:red'>", { tagged: false, printBackground: true }));
  assert.ok(pages[0].rects[0].x < -40000);
});

test("damaged images are reported and left out", async () => {
  for (const [name, data] of [["cut", PNG.subarray(0, PNG.length - 20)], ["text", "hello"], ["empty", new Uint8Array(3)], ["head", PNG.subarray(0, 30)]]) {
    const seen = [];
    const { pages } = read(await pdf(`<img src="${name}">x`, { tagged: false, assets: { [name]: data }, onWarning: (w) => seen.push(`${w.code} ${w.url}`) }));
    assert.deepEqual(seen, [`bad_image ${name}`]);
    assert.equal(pages[0].images.length, 0);
  }
});

test("warnings", async () => {
  const seen = [];
  await pdf("<p style='hyphens:auto'>日 <img src=none.png>", { tagged: false, onWarning: (w) => seen.push(w.code) });
  assert.deepEqual(seen.sort(), ["missing_glyph", "missing_image", "unsupported_css"]);
});

test("dialogs, objects, videos and frames show what they can and report the rest", async () => {
  const seen = async (html, assets) => {
    const codes = [];
    const { pages } = read(await pdf(html, { tagged: false, assets, onWarning: (w) => codes.push(w.url ? `${w.code} ${w.url}` : w.code) }));
    return [pages[0].images.length, text(pages[0]), codes.sort()];
  };
  const assets = async (url) => (url === "yes.png" ? PNG : null);
  assert.deepEqual(await seen("<object data=yes.png>a</object><object data=yes.png>b</object>c", assets), [2, "c", []]);
  assert.deepEqual(await seen("<object data=no.png>a</object><object data=no.png>b</object>c", assets), [0, "a b c", ["missing_image no.png"]]);
  assert.deepEqual(await seen("<object data=no.png><object data=yes.png>a</object>b</object>c", assets), [1, "b c", ["missing_image no.png"]]);
  assert.deepEqual(await seen("<object data=yes.png><object data=no.png>a</object>b</object>c", assets), [1, "c", []]);
  assert.deepEqual(await seen("<object data='data:image/png;base64,AAAA'>a</object>", assets), [0, "a", ["bad_image data:image/png;base64,AAAA"]]);
  assert.deepEqual(await seen("<object data=\"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><text y='20'>in</text></svg>\">a</object>"), [0, "in", []]);
  assert.deepEqual(await seen("<video poster=yes.png>a</video><video poster=yes.png></video>c", assets), [2, "c", []]);
  assert.deepEqual(await seen("<video poster=no.png>a</video>c", assets), [0, "c", ["missing_image no.png", "unsupported_element"]]);
  for (const left of ["<video>a</video>", "<iframe src=a.html></iframe>"]) assert.deepEqual(await seen(left + "c"), [0, "c", ["unsupported_element"]]);
  assert.deepEqual(await seen("<iframe srcdoc='<p>a'>a</iframe>c"), [0, "a c", []]);
  // Nothing is missing where nothing would be seen.
  for (const none of ["<canvas></canvas>", "<video width=0></video>", "<iframe hidden></iframe>", "<iframe style='visibility:hidden'></iframe>", "<dialog>a</dialog>", "<dialog open hidden>a</dialog>", "<dialog hidden open>a</dialog>"]) assert.deepEqual(await seen(none + "c"), [0, "c", []]);
  assert.deepEqual(await seen("<dialog open>a</dialog>"), [0, "a", []]);
  // In a tagged PDF only a picture is a figure, not the empty frame.
  const tagged = Buffer.from(await pdf("<video poster=yes.png></video><object data=yes.png>a</object><video></video><iframe></iframe>", { tagged: true, compress: false, assets })).toString("latin1");
  assert.equal(tagged.match(/\/S\/Figure/g).length, 2);
});

test("properties that Word and LibreOffice write for themselves are no warning", async () => {
  const seen = [];
  await pdf("<p style='mso-line-height-rule:exactly;MSO-BIDI-FONT-SIZE:11pt;so-language:zxx;margin:0'>x", { tagged: false, onWarning: (w) => seen.push(w.code) });
  assert.deepEqual(seen, []);
});

test("bytes, streams and files", async () => {
  const fixed = { tagged: false, metadata: { creationDate: null } };
  const plain = await pdf("<p>Grüße €", fixed);
  assert.deepEqual(await pdf(new TextEncoder().encode("<p>Grüße €"), fixed), plain);
  const chunks = [];
  for await (const c of await createPDFStream("<p>Grüße €", fixed)) chunks.push(c);
  assert.deepEqual(new Uint8Array(Buffer.concat(chunks)), plain);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-")), "x.pdf");
  await pdf("<p>Grüße €", { ...fixed, path: file });
  assert.deepEqual(new Uint8Array(fs.readFileSync(file)), plain);
});

test("text gives the same file as its bytes, however many of them its letters take", async () => {
  const same = async (html, more) => {
    const options = { tagged: false, metadata: { creationDate: null }, ...more };
    assert.deepEqual(await pdf(html, options), await pdf(new TextEncoder().encode(html), options));
  };
  for (const words of ["Plain words. ", "Grüße für 5 €. ", "Много слов. ", "\ud800 "]) await same("<p>" + words.repeat(3000));
  const bar = "<p style='font-size:9px'>€€€ " + "ж".repeat(200);
  await same("<p>" + "Plain words. ".repeat(3000), { displayHeaderFooter: true, headerTemplate: bar, footerTemplate: bar });
});

test("emulateMediaFeatures picks @media rules like Chromium", async () => {
  const page = await (await launch()).newPage();
  await page.setContent("<style>p{color:#00f}@media (prefers-color-scheme:dark){.d{color:#f00}}@media (prefers-reduced-motion:reduce){.r{color:#0f0}}</style><p class=d>d<p class=r>r");
  const fills = async () => read(await page.pdf({ tagged: false })).pages[0].text.map((t) => t.fill).join();
  assert.equal(await fills(), "0 0 1 rg,0 0 1 rg");
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  assert.equal(await fills(), "1 0 0 rg,0 1 0 rg");
  await page.emulateMediaFeatures();
  assert.equal(await fills(), "0 0 1 rg,0 0 1 rg");
});

test("Puppeteer's way", async () => {
  assert.equal(puppeteer.launch, launch);
  const browser = await launch({ headless: true });
  const page = await browser.newPage();
  await page.setContent("<title> T </title><p class=x>Hi", { waitUntil: "networkidle0" });
  await page.addStyleTag({ content: ".x{color:#00f}@media screen{.x{color:#0f0}}" });
  assert.equal(await page.title(), "T");
  assert.equal(read(await page.pdf({ format: "A4", tagged: false })).pages[0].text[0].fill, "0 0 1 rg");
  await page.emulateMediaType("screen");
  assert.equal(read(await page.pdf({ tagged: false })).pages[0].text[0].fill, "0 1 0 rg");
  await page.goto("data:text/html,<p>from%20data");
  assert.equal(text(read(await page.pdf({ tagged: false })).pages[0]), "from data");
  await assert.rejects(page.goto("https://example.com"), /setContent/);
  await page.goto("data:text/html,<p style='width:100%'>50% of %E2%82%AC");
  assert.equal(text(read(await page.pdf({ tagged: false })).pages[0]), "50% of €");
  await browser.close();
  assert.ok(page.isClosed() && !browser.connected);
  await assert.rejects(page.pdf({ tagged: false }), /closed/);
  await assert.rejects(page.createPDFStream({ tagged: false }), /closed/);
  await assert.rejects(browser.newPage());
});

test("overflow: hidden cuts off what sticks out, only when something does", async () => {
  const clips = async (content) => ((await raw(`<div style="width:100px;overflow:hidden;white-space:nowrap">${content}</div>`)).match(/\bW n/g) ?? []).length;
  assert.equal(await clips("short"), 0);
  assert.equal(await clips("far too long for one hundred pixels"), 1);
  // An absolutely positioned child is cut off by the box it belongs to only.
  const child = '<i style="position:absolute;left:90px;width:50px;height:9px;background:red"></i>';
  assert.equal(await clips(child), 0);
  assert.ok(await clips(`<div style="position:relative;overflow:hidden;height:20px">${child}</div>`) > 0);
  // Without a height nothing of it is seen, so nothing is there.
  assert.equal(await clips(`<div style="position:relative;overflow:hidden">${child}</div>`), 0);
  // A bordered box clips to its padding box (border subtracted once, not twice): 80x40 px = 1280x640 units.
  const bordered = await raw('<div style="box-sizing:border-box;width:100px;height:60px;border:10px solid #000;overflow:hidden"><div style="height:80px;background:red"></div></div>', { printBackground: true });
  assert.match(bordered, /\b1280 640 re\nW n/);
});

test("form controls show their state", async () => {
  const shown = async (html) => text(read(await pdf(html, { tagged: false })).pages[0]);
  // A tick is a line and the dot of a radio button a circle, not text in a font of their own.
  const ticks = async (html) => (await raw(html, { tagged: false })).match(/^[\d.]+ [\d.]+ m [\d.]+ [\d.]+ l [\d.]+ [\d.]+ l S$/gm)?.length ?? 0;
  assert.equal(await ticks("<input type=checkbox checked>x"), 1);
  for (const html of ["<input type=checkbox>", "<input type=radio checked>", "<input type=checkbox checked style='appearance:none'>"]) assert.equal(await ticks(html), 0, html);
  assert.equal(await shown("<input type=checkbox checked>x<input type=radio checked>y"), await shown("<input type=checkbox>x<input type=radio>y"));
  assert.match(await raw("<select multiple><option>One<option selected>Two</select>", { printBackground: true, tagged: false }), /^\.808 g$/m);
  const options = "<option>One</option> <option CHOICE>Two</option> <option>Three</option>";
  assert.equal(await shown(`<select>${options}</select>`), "One");
  assert.equal(await shown(`<select>${options.replace("CHOICE", "selected")}</select>`), "Two");
});

test("a list never takes along what comes after it", async () => {
  const words = async (html) => text(read(await pdf(html, { tagged: false })).pages[0]).split(/\s+/).filter(Boolean).join(" ");
  // What Chromium prints for each of them.
  for (const [html, expected] of [
    ["<select><option>One<option>Two</select> after", "One after"],
    ["<select><option>One <b>bold</b><option>Two</b></select> after", "One bold after"],
    ["<select></option><option>One</option></option><option>Two</select> after", "One after"],
    ["<select>loose<option>One</option>loose<option>Two</option>loose</select> after", "One after"],
    ["<select><div><option>One<option>Two</div></select> after", "One after"],
    ["<select><hr><option>One<hr><option>Two</select> after", "One after"],
    ["<select><script>'<option>'</script><option>One<!-- </select> --><option>Two<script>'</select>'</script></select> after", "One after"],
    ["<select><optgroup label=G><option>One<optgroup label=H><option selected>Two</select> after", "Two after"],
    ["<select><option disabled>One<option>Two</select> after", "Two after"],
    ["<select><option disabled>One</select> after", "after"],
    ["<select></select><select><optgroup label=G></select> after", "after"],
    // An `<input>` or another `<select>` ends a list that is still open.
    ["<select><option>One<option>Two<input value=field> after", "One field after"],
    ["<select><option>One<option>Two<select> after", "One after"],
    ["<table><tr><td><select><option>One<option>Two<td>next<tr><td><select><option>One<option>Two<td>next<tr><td>last</table>after", "One next One next last after"],
    ["<style>option:last-child{color:red}</style><q><select><option>One<option>Two</select></q> after", "“ One ” after"],
    ["<select multiple><option>One<option>Two</select><select size=2><option>Three<option>Four<option>Five</select> after", "One Two Three Four after"],
    // A list box is scrolled to the first option that is selected, whatever the page does with its text.
    ["<select size=3><option>One<option>Two<option>Three<option>Four<option selected>Five<option>Six<option>Seven</select> after", "Three Four Five after"],
    ["<select size=2><option>One<option hidden>Two<option selected>Three<option>Four</select> after", "One Three after"],
    ["<style>option{padding:6px}</style><select size=2><option>One<option>Two<option selected>Three<option>Four</select> after", "Two Three after"],
    ["<select size=2><optgroup hidden label=G><option>One</optgroup><option selected>Two<option>Three</select> after", "Two Three after"],
    ["<style>*{line-height:2}select{vertical-align:middle;font-weight:bold}</style><select size=2><optgroup label=G><option>One<option selected>Two<option>Three</select> after", "One Two after"],
    ["<datalist><option>One<option>Two</datalist>after", "after"],
  ]) assert.equal(await words(html), expected, html);
  // A list that nobody closes ends with the element around it. Chromium drops the rest of the page here.
  assert.equal(await words("<p>x <select><option>One<option>Two</p><p>after"), "x One after");
});

test("rules and inset borders are darker at the top left", async () => {
  const fills = async (html) => (await raw(html)).match(/^[\d. ]+ (g|rg)$/gm);
  // The colours Chromium draws: #9a9a9a over #eee, for black #545454 and #a8a8a8, for red #ab0000 and #f00.
  assert.deepEqual(await fills('<hr style="border-width:1px 0">'), [".604 g", ".933 g"]);
  assert.deepEqual(await fills('<hr color="red">'), ["1 0 0 rg"]);
  // One line of 1 px, whichever attribute comes first.
  const lines = async (html) => (await raw(`<body style="margin:0">${html}`)).match(/^\d+ \d+ \d+ \d+ re$/gm).map((r) => r.split(" ")[3]);
  assert.deepEqual(await lines("<hr size=1 noshade width=50>"), await lines("<hr noshade size=1 width=50>"));
  assert.ok(!(await lines("<hr size=1 noshade width=50>")).includes("32"));
  assert.deepEqual(await fills('<p style="border-top:1px inset #000;border-bottom:1px inset #000">'), [".329 g", ".659 g"]);
  assert.deepEqual(await fills('<p style="border-top:1px outset red;border-bottom:1px outset red">'), ["1 0 0 rg", ".671 0 0 rg"]);
});

test("box shadows: all of a list, the first on top, and never through the box", async () => {
  const draw = async (css) => raw(`<div style="height:9px;box-shadow:${css}">`, { printBackground: true });
  const two = await draw("0 0 0 1px #f00, 0 0 0 2px #00f");
  assert.deepEqual(two.match(/^[\d. ]+ rg$/gm), ["0 0 1 rg", "1 0 0 rg"]);
  assert.match(two, /^W\* n$/m);
  assert.doesNotMatch(await draw("0 0 0 1px #f00; background: #fff"), /^W\* n$/m);
});

test("sides of a rounded border meet at the corners", async () => {
  const out = await raw('<div style="width:200px;height:40px;border:4px solid #ddd;border-top-color:red;border-radius:8px">');
  // The top side's part: from both outer corners inwards at 45 degrees, in 1/16 px.
  const [, x0, y0, x1, y1, x2, y2, x3, y3] = out.match(/^(\d+) (\d+) m (\d+) (\d+) l (\d+) (\d+) l (\d+) (\d+) l h W n$/m).map(Number);
  assert.deepEqual([y1 - y0, x1 - x2, y1 - y2, x3 - x0, y0 - y3], [0, 128, 128, 128, 128]);
});

test("bullets stand as far from the text as in Chromium", async () => {
  const left = async (size, li = "") => Number((await raw(`<body style="margin:0"><ul style="list-style:square;margin:0;padding-left:40px;font:${size}px Arial"><li style="${li}">x`)).match(/^(\d+) \d+ \d+ \d+ re$/m)[1]) / 16;
  assert.deepEqual([await left(16), await left(30)], [24, 15]);
  // Outside markers sit outside the list item's border box, unaffected by its padding-left; inside markers follow padding-left.
  assert.equal(await left(16, "padding-left:20px"), 24);
  assert.equal(await left(16, "padding-left:20px;list-style-position:inside"), 60);
});

test("bullets stand as high as in Chromium", async () => {
  // Chromium's PDF has them at 28, 30, 29 and 28 px, in lines of 60 px.
  const doc = await raw(`<body style="margin:0">${[10, 11, 12, 24].map((s) => `<ul style="list-style:square;margin:0;font:${s}px/60px Arial"><li>x</ul>`).join("")}`, { height: 1000 });
  const tops = [...doc.matchAll(/^\d+ (\d+) \d+ (\d+) re$/gm)].map((m, k) => 1000 - (+m[1] + +m[2]) / 16 - k * 60);
  assert.deepEqual(tops, [28, 30, 29, 28]);
});

test("without backgrounds, light text gets darker, but not lines, shadows and SVG", async () => {
  const html = `<body style="font:16px Arial"><p style="color:#ccc;text-decoration:underline">a<p style="color:#64748b">b<p style="color:#ff0000">c<p style="color:#ccc;print-color-adjust:exact">d<svg><text fill="#ddd" y="9">e`;
  const fills = async (options) => read(await pdf(html, { tagged: false, ...options })).pages[0].text.map((t) => t.s + " " + t.fill);
  assert.deepEqual(await fills({}), ["a .471 g", "b .153 .176 .216 rg", "c 1 0 0 rg", "d .8 g", "e .867 g"]);
  assert.deepEqual(await fills({ printBackground: true }), ["a .8 g", "b .392 .455 .545 rg", "c 1 0 0 rg", "d .8 g", "e .867 g"]);
  assert.match(await raw(html), /^\.8 g\n\d+ \d+ \d+ \d+ re$/m);
  // Header and footer templates never have backgrounds.
  const head = { tagged: false, printBackground: true, displayHeaderFooter: true, margin: { top: 90 }, headerTemplate: `<b style="color:#fff">x</b>`, footerTemplate: "<i></i>" };
  assert.equal(read(await pdf("", head)).pages[0].text[0].fill, ".671 g");
});

test("an inline box over several lines is open where it goes on", async () => {
  const out = await raw(`<body style="margin:0"><p style="width:200px;font:16px Arial"><span style="border:3px solid red">some words that need more than one line`);
  const sides = [...out.matchAll(/^(\d+) \d+ (\d+) \d+ re$/gm)].filter((m) => +m[2] === 48).map((m) => +m[1]);
  assert.equal(sides.length, 2);
  assert.equal(sides[0], 0);
  assert.ok(sides[1] > 0);
});

test("a rounded box over a hundred pages long is drawn on every page", async () => {
  const out = await raw('<body style="margin:0"><div style="height:110000px;background:#eee;border-radius:8px">', { printBackground: true });
  // On the first page its lower edge lies 110000 px under the upper one, which is at 1056 px; in 1/16 px.
  assert.ok(out.includes(` ${(1056 - 110000) * 16} l `));
});

test("compressed files hold the same pages", async () => {
  const html = "<h1>Title</h1>" + "<p>Some text that repeats itself. ".repeat(200);
  const [a, b] = [await pdf(html, { tagged: false, compress: false }), await pdf(html, { tagged: false })];
  assert.ok(b.length < a.length / 2);
  assert.deepEqual(read(b).pages.map(text), read(a).pages.map(text));
});

test("compressed pages move the origin from row to row and keep everything in its place", async () => {
  const rows = Array.from({ length: 90 }, (_, i) => `<tr><td>${i}<td style="background:#eee">Name ${i}<td><a href="https://a.example/${i}">${i * 7}</a>`).join("");
  const html = `<style>td{border-bottom:1px solid #ccc;padding:4px}</style><h1 style="transform:rotate(3deg)">Title</h1><table><thead><tr><th>n<th>name<th>sum</thead>${rows}</table><div style="box-shadow:2px 2px 4px #888;background:linear-gradient(red,blue);transform:scale(0.9);height:40px">x</div>`;
  const [a, b] = [await pdf(html, { tagged: false, compress: false, printBackground: true }), await pdf(html, { tagged: false, compress: true, printBackground: true })];
  const places = (d) => read(d).pages.map((p) => [p.text.map((t) => [t.s, t.x, t.y]), p.rects.map((r) => [r.x, r.y, r.w, r.h]), p.clips.map((r) => [r.x, r.y, r.w, r.h])].map((l) => l.map((v) => v.map((n) => typeof n === "number" ? n.toFixed(6) : n))));
  assert.deepEqual(places(b), places(a));
  assert.ok(read(b).objs.some((o) => /\n1 0 0 1 0 -\d+ cm\nBT\n/.test(o?.data ? Buffer.from(o.data).toString("latin1") : "")));
});

test("rows that look alike stand where they stand in a compressed file", async () => {
  // More cells in a row than the engine remembers places of, in runs of three shapes, and a few rows it can't write in one go.
  const row = (r) => {
    const kind = (r / 9 | 0) % 3;
    const cells = Array.from({ length: 19 }, (_, c) => (kind === 2 && c === 5 ? "" : `<td${kind === 2 && c === 4 ? " colspan=2" : ""}>${r % 31 === 5 && c === 7 ? "<b>b</b>" : r * c % 97}`));
    return `<tr class=${"abc"[kind]}>${cells.join("")}`;
  };
  const html = `<style>table{border-collapse:collapse;font:10px Arial;width:100%}td{padding:1px 3px}tr{border-bottom:1px solid #999}.a td:nth-child(odd){text-align:right}.b td{text-align:center;color:#a00}.c td{background:#eee;vertical-align:bottom;height:20px}</style><table>${Array.from({ length: 300 }, (_, r) => row(r)).join("")}</table>`;
  const [plain, small] = await Promise.all([false, true].map(async (compress) => read(await pdf(html, { tagged: false, compress })).pages.map((p) => p.text.map((t) => [t.s, t.x.toFixed(1), t.y.toFixed(1), t.fill, t.size].join(" ")))));
  assert.ok(plain.length > 3);
  assert.deepEqual(plain, small);
});

test("what comes between texts of one style doesn't rub off on the next", async () => {
  const [page] = read(await pdf(`<style>p{margin:0;font:12px Arial;color:#c00}</style><p>one<p>two<div style="opacity:.5"><p>three<p>four</div><p>five<div style="filter:drop-shadow(2px 2px #00f)"><p>six<p>seven</div>
    <p>eight<p style="background:#eee">nine<p>ten<p style="width:60px;text-align:justify">eleven in a few words<p>twelve<p style="letter-spacing:3px">thirteen<p>one`, { tagged: false })).pages;
  const of = (s) => page.text.filter((t) => t.s === s);
  for (const s of ["two", "five", "eight", "nine", "ten", "twelve"]) assert.deepEqual(of(s).map((t) => [t.fill, t.size, t.x]), [[of("one")[0].fill, 9, of("one")[0].x]], s);
  for (const s of ["six", "seven"]) assert.deepEqual(of(s).map((t) => t.fill), ["0 0 1 rg", of("one")[0].fill], s);
  assert.equal(of("one").length, 2);
  assert.deepEqual(...of("one").map((t) => t.chars.map((c) => c.x)));
});

test("headers and footers share a form across pages, with or without page numbers", async () => {
  const body = Array.from({ length: 12 }, (_, i) => `<p style="break-after:page">p${i + 1}</p>`).join("");
  const fixed = "<div><span>Company Name</span> <span>Quarterly Report</span></div>";
  const a = read(await pdf(body, { tagged: false, displayHeaderFooter: true, margin: { top: 40 }, headerTemplate: fixed, footerTemplate: "<i></i>", compress: false }));
  assert.equal(a.objs.filter((o) => o && /\/Subtype\/Form/.test(o.dict)).length, 1);
  assert.equal(text(a.pages[0]).replace(/ +/g, " "), "Company Name Quarterly Report p1");
  assert.equal(text(a.pages[11]).replace(/ +/g, " "), "Company Name Quarterly Report p12");
  const dyn = "<div><span>Company</span> <span>Report</span> <span class=pageNumber></span> of <span class=totalPages></span></div>";
  const b = read(await pdf(body, { tagged: false, displayHeaderFooter: true, margin: { top: 40 }, headerTemplate: dyn, footerTemplate: "<i></i>", compress: false }));
  assert.ok(b.objs.filter((o) => o && /\/Subtype\/Form/.test(o.dict)).length >= 2);
  assert.equal(text(b.pages[0]).replace(/ +/g, " "), "Company Report 1 of 12 p1");
  assert.equal(text(b.pages[8]).replace(/ +/g, " "), "Company Report 9 of 12 p9");
  assert.equal(text(b.pages[9]).replace(/ +/g, " "), "Company Report 10 of 12 p10");
  assert.equal(text(b.pages[11]).replace(/ +/g, " "), "Company Report 12 of 12 p12");
});

test("unknown options are reported", async () => {
  const seen = [];
  await pdf("x", { landscape: false, imageQuality: 80, colour: "red", tagged: false, onWarning: (w) => seen.push(w.code + " " + w.message) });
  assert.deepEqual(seen, ['unsupported_option The option "imageQuality" is not supported', 'unsupported_option The option "colour" is unknown']);
});

test("Puppeteer's way: what a browser would do", async () => {
  const warnings = [];
  const asked = [];
  const assets = (url, kind, req) => {
    asked.push([url, kind, req.base, req.headers["x-key"], req.headers["user-agent"], req.cookies.length]);
    return kind === "document" ? "<title>Remote</title><p>remote<img src=i.png>" : null;
  };
  const browser = await launch({ assets, onWarning: (w) => warnings.push(w.code) });
  const page = await browser.newPage();
  assert.deepEqual(page.viewport(), { width: 800, height: 600 });
  assert.equal((await (await launch({ defaultViewport: null })).newPage()).viewport(), null);
  assert.equal(page.getDefaultTimeout(), 30000);
  page.setDefaultTimeout(5000);
  assert.equal(page.getDefaultTimeout(), 5000);
  assert.throws(() => page.setDefaultTimeout(-1), RangeError);
  await assert.rejects(page.emulateMediaType("tv"), TypeError);
  await assert.rejects(page.evaluate(() => 1), /needs a browser/);
  await assert.rejects(page.screenshot(), /needs a browser/);
  assert.equal(page.on("console", () => {}), page);
  await page.setJavaScriptEnabled(true);
  await assert.rejects(page.setExtraHTTPHeaders({ "x-key": 1 }), TypeError);
  await page.setExtraHTTPHeaders({ "x-key": "k" });
  await page.setUserAgent("UA");
  await page.setCookie({ name: "c", value: "1", domain: "example.com" });
  await page.goto("https://example.com/doc/");
  assert.equal(page.url(), "https://example.com/doc/");
  assert.equal(await page.title(), "Remote");
  const out = read(await page.pdf({ tagged: false, displayHeaderFooter: true, margin: { top: 50 }, headerTemplate: "<p style='font-size:9px'><span class='url'></span></p>", footerTemplate: "<i></i>" }));
  assert.equal(text(out.pages[0]), "https://example.com/doc/ remote");
  assert.deepEqual(asked, [["https://example.com/doc/", "document", undefined, "k", "UA", 1], ["i.png", "image", "https://example.com/doc/", "k", "UA", 1]]);
  assert.deepEqual(warnings, ["javascript_unsupported", "missing_image"]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-"));
  fs.writeFileSync(path.join(dir, "a.css"), "p{color:#00f}");
  await page.setContent("<p>x");
  await page.addStyleTag({ path: path.join(dir, "a.css") });
  assert.equal(read(await page.pdf({ tagged: false })).pages[0].text[0].fill, "0 0 1 rg");
  await page.close();
  for (const call of [() => page.setContent("x"), () => page.content(), () => page.goto("about:blank"), () => page.addStyleTag({ content: "" })]) await assert.rejects(call(), /closed/);
});

test("links that run code or open files stay out, however they are written", async () => {
  const bad = ["javascript:alert(1)", "JaVaScRiPt:x", " javascript:x", "java&#10;script:x", "java\tscript:x", "&#106;avascript:x", "&#1;javascript:x", "javascript&#58;x", "javascript&colon;x", "javascript&#x3a;//x", "vbscript:x", "file:///etc/passwd", "data:text/html,x"];
  const out = Buffer.from(await pdf(bad.map((u) => `<p><a href="${u}">x</a>`).join("") + '<p><a href="https://a.example/?a=1&amp;b=c:d">y</a><a href="b/c&amp;d:e">z</a>', { tagged: false, compress: false })).toString("latin1");
  assert.deepEqual(out.match(/\/URI\([^)]*\)/g), ["/URI(https://a.example/?a=1&b=c:d)", "/URI(b/c&d:e)"]);
});

test("renders do not see each other", async () => {
  const metadata = { creationDate: null };
  const first = await pdf("<title>SECRET</title><p>SECRET<img src=x>", { tagged: false, compress: false, metadata: { author: "SECRET", creationDate: null }, displayHeaderFooter: true, headerTemplate: "SECRET", assets: { x: "SECRET" }, onWarning() {} });
  assert.ok(Buffer.from(first).includes("SECRET"));
  const docs = ["", "<p>x", "<title", "<img src=x>", "<svg><text>a", "<h1 id=a>b</h1><a href=#a>c</a>", "<table><thead><tr><th>h<tbody>" + "<tr><td>x".repeat(200) + "</table>"];
  const render = (html) => pdf(html, { tagged: false, compress: false, metadata, outline: true, onWarning() {} });
  const alone = [];
  for (const html of docs) alone.push(Buffer.from(await render(html)));
  assert.ok(alone.every((b) => !b.includes("SECRET")));
  const together = await Promise.all([...docs, ...docs].reverse().map(render));
  together.reverse().forEach((b, i) => assert.equal(Buffer.compare(alone[i % docs.length], b), 0, docs[i % docs.length].slice(0, 30)));
});

test("inherit and initial work on slotted box, flex and effect properties", async () => {
  const html = `<div style="display:flex;flex-direction:row-reverse;column-gap:20px;border-radius:8px;width:200px;background:#eee"><div style="display:flex;flex-direction:inherit;column-gap:inherit;border-radius:inherit;width:100px;background:#ccc"><span>a</span><span>b</span></div><div style="border-radius:8px;border-radius:initial;width:20px;height:20px;background:#0f0"></div></div>`;
  const out = await raw(html, { printBackground: true });
  const a = read(await pdf(html, { tagged: false, printBackground: true })).pages[0].text;
  assert.ok(a.find((t) => t.s === "a").x > a.find((t) => t.s === "b").x + 15, "inherited row-reverse and column-gap");
  assert.equal((out.match(/ c /g) || []).length, 8, "inherited border-radius on child, reset by initial on sibling");
});

test("concurrent cold starts load the engine once and recover after a failed load", async () => {
  const eng = await import("../js/engine.js?cold");
  const wasmBytes = fs.readFileSync(new URL("../js/blood-pdf.wasm", import.meta.url));
  let calls = 0;
  eng.host.load = async () => {
    calls++;
    throw new Error("boom");
  };
  await assert.rejects(eng.pdf("<p>a", { tagged: false }), /boom/);
  assert.equal(calls, 1);
  eng.host.load = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 10));
    return wasmBytes;
  };
  const [a, b] = await Promise.all([eng.pdf("<p>one", { tagged: false }), eng.pdf("<p>two", { tagged: false })]);
  assert.equal(calls, 2);
  assert.equal(text(read(a).pages[0]), "one");
  assert.equal(text(read(b).pages[0]), "two");
});

test("missing_glyph explains standard fonts and unsupported scripts, and Page honors timeout, referer and AbortSignal", async () => {
  const msgs = async (html) => {
    const out = [];
    await pdf(html, { tagged: false, onWarning: (w) => { if (w.code === "missing_glyph") out.push(w.message); } });
    return out;
  };
  assert.match((await msgs("<p>Привет"))[0], /@font-face.*fonts/);
  assert.match((await msgs("<p>नमस्ते"))[0], /Script not supported.*Indic/);
  assert.match((await msgs("<p>مرحبا"))[0], /No font has "م" \(U\+0645\)/);
  assert.match((await msgs("<p>שלום"))[0], /No font has "ש" \(U\+05E9\)/);

  const seen = [];
  const browser = await launch({
    timeout: 4500,
    assets: (url, kind, req) => {
      seen.push([url, kind, req.headers.referer]);
      return kind === "document" ? "<p>ok" : null;
    },
  });
  const page = await browser.newPage();
  assert.equal(page.getDefaultTimeout(), 4500);
  await page.setExtraHTTPHeaders({ Referer: "https://old.example/" });
  await page.goto("https://example.com/a", { referer: "https://ref.example/" });
  assert.equal(page.url(), "https://example.com/a");
  assert.deepEqual(seen, [["https://example.com/a", "document", "https://ref.example/"]]);
  await page.setContent("<p>inline");
  assert.equal(page.url(), "about:blank");

  const ac = new AbortController();
  ac.abort(new Error("cancelled"));
  await assert.rejects(page.setContent("<p>x", { signal: ac.signal }), /cancelled/);
  await assert.rejects(page.goto("data:text/html,<p>x", { signal: ac.signal }), /cancelled/);
  await browser.close();
});

test("maxMemoryBytes rejects with PDFMemoryLimitError and recovers cleanly", async () => {
  const seen = [];
  await pdf("<p>ok", { maxMemoryBytes: 8 << 20, tagged: false, onWarning: (w) => seen.push(w.code) });
  assert.deepEqual(seen, []);
  // Validation: wrong type throws TypeError, non-positive or non-finite throws RangeError.
  for (const v of ["8MB", true, {}]) await assert.rejects(pdf("<p>x", { maxMemoryBytes: v, tagged: false }), TypeError);
  for (const v of [0, -1, NaN, Infinity, -Infinity]) await assert.rejects(pdf("<p>x", { maxMemoryBytes: v, tagged: false }), RangeError);
  assert.equal(read(await pdf("<p>ok", { maxMemoryBytes: null, tagged: false })).pages.length, 1);

  // Limit below initial wasm memory rejects immediately and next render works.
  await assert.rejects(pdf("<p>x", { maxMemoryBytes: 500_000, tagged: false }), (err) => {
    assert.ok(err instanceof PDFMemoryLimitError && err instanceof Error);
    assert.equal(err.name, "PDFMemoryLimitError");
    assert.equal(err.maxMemoryBytes, 500_000);
    assert.ok(err.requestedBytes >= 1_048_576);
    return true;
  });
  assert.equal(text(read(await pdf("<p>after-small", { tagged: false })).pages[0]), "after-small");

  // Large table exceeding limit during rendering rejects and recovers.
  const big = "<table>" + "<tr><td>1<td>hello world<td>99<td>12.34".repeat(10000) + "</table>";
  await assert.rejects(pdf(big, { maxMemoryBytes: 3 << 20, tagged: false }), (err) => {
    assert.ok(err instanceof PDFMemoryLimitError);
    assert.equal(err.maxMemoryBytes, 3 << 20);
    assert.ok(err.requestedBytes > (3 << 20));
    return true;
  });
  assert.equal(text(read(await pdf("<p>recovered", { tagged: false })).pages[0]), "recovered");

  // Huge input exceeding limit during initial blood_alloc rejects and recovers.
  await assert.rejects(pdf("<p>" + "a ".repeat(1_500_000), { maxMemoryBytes: 2 << 20, tagged: false }), (err) => {
    assert.ok(err instanceof PDFMemoryLimitError);
    assert.equal(err.maxMemoryBytes, 2 << 20);
    assert.ok(err.requestedBytes > (2 << 20));
    return true;
  });

  // After a larger render grew wasm memory, a smaller render with a tight limit resets and succeeds.
  assert.ok(read(await pdf(big, { tagged: false })).pages.length > 100);
  assert.equal(text(read(await pdf("<p>fresh", { maxMemoryBytes: 2 << 20, tagged: false })).pages[0]), "fresh");

  // Page.pdf() honours maxMemoryBytes too.
  const page = await (await launch()).newPage();
  await page.setContent(big);
  await assert.rejects(page.pdf({ maxMemoryBytes: 3 << 20, tagged: false }), PDFMemoryLimitError);
  await page.setContent("<p>page-ok");
  assert.equal(text(read(await page.pdf({ maxMemoryBytes: 4 << 20, tagged: false })).pages[0]), "page-ok");
  await page.browser().close();
});

test("tagged is required on all four render functions, and refuses pdfua with false", async () => {
  const msg = /^blood-pdf: the option "tagged" is missing\. true: screen readers can use the PDF\. false: smaller and faster, above all for long tables\.$/;
  const browser = await launch({ tagged: true });
  const page = await browser.newPage();
  await page.setContent("<p>x</p>");
  const fns = [
    (o) => (o === undefined ? pdf("<p>x</p>") : pdf("<p>x</p>", o)),
    (o) => (o === undefined ? createPDFStream("<p>x</p>") : createPDFStream("<p>x</p>", o)),
    (o) => (o === undefined ? page.pdf() : page.pdf(o)),
    (o) => (o === undefined ? page.createPDFStream() : page.createPDFStream(o)),
  ];
  for (const call of fns) {
    for (const bad of [undefined, null, {}, { tagged: undefined }, { tagged: null }, { tagged: 1 }, { tagged: "true" }]) {
      await assert.rejects(call(bad), { name: "TypeError", message: msg }, String(bad));
    }
    await assert.rejects(call({ tagged: false, metadata: { pdfua: true } }), RangeError);
  }
  await browser.close();
});

test("TypeScript refuses calls without tagged", { skip: !!spawnSync("deno", ["--version"]).error && "deno is not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-ts-"));
  const mod = new URL("../js/mod.js", import.meta.url).href;
  try {
    const check = (name, code) => {
      const f = path.join(dir, name);
      fs.writeFileSync(f, code);
      return spawnSync("deno", ["check", f], { encoding: "utf8" });
    };
    const ok = check("ok.ts", `import { pdf, createPDFStream, launch } from "${mod}";
      await pdf("x", { tagged: true });
      await createPDFStream("x", { tagged: false });
      const p = await (await launch()).newPage();
      await p.pdf({ tagged: true });
      await p.createPDFStream({ tagged: false });`);
    assert.equal(ok.status, 0, ok.stderr);
    for (const [name, snippet] of [
      ["no-opts.ts", `import { pdf } from "${mod}"; await pdf("x");`],
      ["empty-opts.ts", `import { pdf } from "${mod}"; await pdf("x", {});`],
      ["stream-no-opts.ts", `import { createPDFStream } from "${mod}"; await createPDFStream("x");`],
      ["page-no-opts.ts", `import { launch } from "${mod}"; const p = await (await launch()).newPage(); await p.pdf();`],
      ["page-empty-opts.ts", `import { launch } from "${mod}"; const p = await (await launch()).newPage(); await p.pdf({});`],
      ["page-stream-empty.ts", `import { launch } from "${mod}"; const p = await (await launch()).newPage(); await p.createPDFStream({});`],
    ]) {
      const res = check(name, snippet);
      assert.notEqual(res.status, 0, name);
      assert.match(res.stderr, /TS(2345|2554)/, name); // a wrong argument, or one too few
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
