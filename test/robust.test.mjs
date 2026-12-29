// Hostile and odd documents: they have to come out as a valid file, in time and memory that fit their size.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import { pdf } from "../js/mod.js";
import { read } from "./read.mjs";

const repeat = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join("");
const nest = (n, open, close, inner = "text") => open.repeat(n) + inner + close.repeat(n);
const boxes = (style, n = 190) => nest(n, `<div style="${style}">`, "</div>");
const text = (bytes) => read(bytes).pages.map((p) => p.text.map((t) => t.s).join(" ")).join("\n");

/** Renders every document of `list`; each may take `limit` ms, which is a lot more than it needs. */
function all(name, list, limit = 1500) {
  test(name, async () => {
    for (const [key, html, options] of list) {
      const start = performance.now();
      read(await pdf(html, { tagged: false, printBackground: true, ...options }));
      const time = performance.now() - start;
      assert.ok(time < limit, `${key} took ${time.toFixed(0)} ms`);
    }
  });
}

all("deep nesting does not multiply the work", [
  ["tables with spans", nest(49, "<table><tr><td rowspan=2>", "</table>")],
  ["tables in lines", nest(49, '<table style="display:inline-table"><tr><td>', "</table>")],
  ["grids", boxes("display:grid")],
  ["grids of max-content", boxes("display:grid;grid-template-columns:max-content")],
  ["tall grids", boxes("display:grid;height:500px")],
  ["grids with spans", nest(190, '<div style="display:grid;grid-row:span 2">', "</div>")],
  ["columns", boxes("display:flex;flex-direction:column;justify-content:center;height:900px")],
  ["rows", boxes("display:flex;padding-top:30px")],
  ["boxes in lines", boxes("display:inline-block")],
  ["unbreakable boxes", boxes("break-inside:avoid;padding-top:20px")],
  ["huge paddings", boxes("padding:1000000px")],
  ...["flex-flow:column wrap", "flex-wrap:wrap;align-content:end"].map((css) => [`flex boxes with ${css} and a height`, nest(14, `<div style="display:flex;${css};height:300px">`, "</div>", "some words ".repeat(2000)) + "<p>x".repeat(10000)]),
  ["a mix", nest(24, '<div style="display:flex"><table><tr><td><div style="display:grid;height:100px"><span style="display:inline-block">', "</span></div></table></div>")],
  ["formatting that ends in blocks", nest(16, "<b><div><i><div><u><div>", "</u></i></b>")],
  ["a footer", "x", { displayHeaderFooter: true, footerTemplate: nest(49, "<table><tr><td rowspan=2>", "</table>") }],
  ["colours in colours", `<p style="color:${nest(20000, "light-dark(", ")", "red")};background:${nest(20000, "color-mix(in srgb,", ",red)", "red")}">x`],
  ["multi-column nesting", boxes("columns:2", 30)],
  ["10000 columns", `<div style="column-count:10000;column-rule:1px solid #000"><p>${"word ".repeat(200)}</p></div>`],
  ["zero-width columns", '<div style="width:0;column-count:3;column-rule:1px solid #000"><p>one two three four</p></div><div style="width:0;column-width:0;column-gap:0"><p>a b c</p></div>'],
  ["vertical writing", boxes("writing-mode:vertical-rl", 30) + '<div style="columns:2"><div style="writing-mode:vertical-rl;height:0;width:0">a b c</div></div>'],
  ["nested @page in margin box", '<style>{""}@page:first{@top-right{t{@page:left{@bottom-left{'],
]);

test("a link on a page too narrow for it", async () => {
  assert.ok(read(await pdf("<blockquote><a href=#x id=x>link</a>", { tagged: false, width: 30 })).pages.length > 0);
});

all("long documents take time in proportion to their length", [
  ["columns that only spanning cells fill", `<table>${repeat(200, (i) => `<tr><td colspan=1000>${i}`)}</table>`],
  ["tabs", `<pre>${"\t".repeat(50000)}</pre>`],
  ["thousands of rules for the same elements", `<style>${".a{color:red}".repeat(4000)}${".b,p::before{color:red}".repeat(4000)}</style>${repeat(100, (i) => `<p class="b a" style="margin:${i}px">a`)}`],
  ["thousands of classes", repeat(60, (i) => `<p style="margin:${i}px" class="${repeat(4000, (k) => `c${k} `)}">a`)],
  ["a word that breaks anywhere", `<p style="overflow-wrap:anywhere">${"x".repeat(400000)}`],
]);

test("a long header on thousands of tiny pages stays fast and small", async () => {
  const html = '<div style="height:60000px">a</div>';
  const hdr = "<div>" + "<span>header word</span> ".repeat(80) + "</div>";
  for (const headerTemplate of [hdr, hdr.replace("</div>", "<span class=pageNumber></span></div>")]) {
    const start = performance.now();
    const out = await pdf(html, { tagged: false, width: 400, height: 20, displayHeaderFooter: true, headerTemplate, footerTemplate: "<i></i>" });
    assert.ok(performance.now() - start < 1000);
    assert.ok(out.length < 1_500_000, `${out.length} bytes`);
  }
});

const use = (n, times) => repeat(n, (i) => `<g id=u${i + 1}>${repeat(times, () => `<use href="#u${i}"/>`)}</g>`);
all("SVG elements that use each other", [
  ["a tree of them", `<svg width=9 height=9><defs><path id=u0 d="M0 0h9v9z"/>${use(5, 100)}</defs><use href="#u5"/></svg>`],
  ["a circle", `<svg width=9 height=9><g id=a><use href="#b"/></g><g id=b><use href="#a"/></g></svg>`],
  ["many", `<svg width=9 height=9><defs>${repeat(5000, (i) => `<g id=a${i}><path d="M0 0h9v9z"/></g>`)}</defs>${repeat(5000, (i) => `<use href="#a${i}"/>`)}</svg>`],
]);

test("an image that claims more than its data can hold is left out, one that misses a part is not", async () => {
  const chunk = (name, data) => {
    const out = Buffer.concat([Buffer.alloc(4), Buffer.from(name), data, Buffer.alloc(4)]);
    out.writeUInt32BE(data.length, 0);
    out.writeUInt32BE(zlib.crc32(out.subarray(4, -4)), out.length - 4);
    return out;
  };
  const png = (width, height, data) => {
    const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);
    head.writeUInt32BE(width, 0);
    head.writeUInt32BE(height, 4);
    return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", data), chunk("IEND", Buffer.alloc(0))]);
  };
  const jpeg = Buffer.from("ffd8ffc0001108000200020301110002110103110100000000000000000000ffd9", "hex");
  const assets = {
    good: png(3, 2, zlib.deflateSync(Buffer.alloc(26))),
    huge: png(20000, 3200, zlib.deflateSync(Buffer.alloc(100))),
    short: png(3, 2, zlib.deflateSync(Buffer.alloc(20))),
    jpeg,
    half: jpeg.subarray(0, -2),
  };
  const seen = [];
  const start = performance.now();
  const { pages } = read(await pdf(Object.keys(assets).map((k) => `<img src=${k}>`).join(""), { tagged: false, assets, onWarning: (w) => seen.push(`${w.code} ${w.url}`) }));
  assert.ok(performance.now() - start < 500);
  assert.deepEqual(seen, ["bad_image huge"]);
  assert.equal(pages.flatMap((p) => p.images).length, 4);
});

test("tab stops", async () => {
  const { pages } = read(await pdf('<body style="margin:0"><pre style="font:10px/10px Courier;margin:0">a\tb\tc\n\t\td\nlonger text\tz</pre>', { tagged: false }));
  const at = (c) => pages[0].text.flatMap((t) => t.chars).find((x) => x.c === c).x / 0.75 / 6;
  assert.deepEqual(["b", "c", "d", "z"].map((c) => Math.round(at(c))), [8, 16, 16, 16]);
});

test("templates may hold any element and may end anywhere", async () => {
  const html = "<title>T</title><p>Body";
  for (const headerTemplate of ["<q>quoted</q>", "<q class=title></q>", "<q", "<p class=", "<div class='title", "<!--", "<style>p{", "<table><td>", "&", "</"]) {
    const { pages } = read(await pdf(html, { tagged: false, displayHeaderFooter: true, headerTemplate, margin: { top: 50 } }));
    const text = pages[0].text.map((t) => t.s).join("");
    assert.ok(text.includes("Body"), headerTemplate);
    if (headerTemplate.startsWith("<q>")) assert.ok(text.includes("“quoted”"), text);
    if (headerTemplate.startsWith("<q class")) assert.ok(text.includes("“T”"), text);
  }
});

test("the number of pages has a limit", async () => {
  const seen = [];
  const out = await pdf("<div style='height:900000px'>a</div><p>b", { tagged: false, width: 100, height: 10, onWarning: (w) => seen.push(w.code) });
  assert.match(Buffer.from(out).toString("latin1"), /\/Count 50000/);
  assert.deepEqual(seen, ["page_limit"]);
});

test("text that is wider than any page ends", async () => {
  for (const tag of ["pre", "p", "p style='white-space:nowrap'", "td"]) {
    const html = `<style>*{letter-spacing:1000000px}</style><${tag}>${"ound-size:rotate(9);".repeat(9)}<b>${"wide".repeat(30)}</b>`;
    read(await pdf(html, { tagged: false }));
    read(await pdf("", { tagged: false, displayHeaderFooter: true, headerTemplate: html }));
    read(await pdf("", { tagged: false, displayHeaderFooter: true, headerTemplate: `<${tag} style="word-spacing:1000000px">two words` }));
  }
});

test("ligature characters are letters", async () => {
  const seen = [];
  const out = await pdf("<p>o\ufb00 of\ufb01ce \ufb02ow \ufb03 \ufb04 &#xfb01;n", { tagged: false, onWarning: (w) => seen.push(w) });
  assert.equal(text(out), "off office flow ffi ffl fin");
  assert.deepEqual(seen, []);
});

test("a damaged header does not decide the layout", async () => {
  const head = Buffer.from("89504e470d0a1a0a0000000d49484452ffffffffffffffff0806000000000000000000", "hex");
  const { pages } = read(await pdf("<p>a <img src=x> b", { tagged: false, assets: { x: head }, onWarning() {} }));
  assert.equal(pages.length, 1);
  const [a, b] = pages[0].text;
  assert.ok(b.y === a.y && b.x < 60, `${b.x} ${b.y}`);
});

const parents = repeat(30, (i) => `.a${i},`) + "p";
const nested = Array.from({ length: 8 }).reduce((inner) => `${parents}{& & &,div & div{${inner}}}`, "color:red");
all("nested rules and counters do not multiply the work", [
  ["parents of parents", `<style>${nested}</style>` + repeat(20, () => nest(60, "<div class=a1>", ""))],
  ["levels of counters", `<style>div{counter-reset:${repeat(900, (i) => `c${i % 3} `)};counter-increment:c1}div::before{content:counters(c1,"----------")}</style>` + nest(300, "<div>", "")],
]);

test("a page that is scaled down keeps its links", async () => {
  const { pages } = read(await pdf('<a href="https://example.com/">out</a> <a href="#end">in</a><table><thead><tr><th><a href="https://example.com/h">h</a></th></tr></thead></table><div style="width:3000px">wide</div><p id=end>end', { tagged: false }));
  assert.equal(pages[0].dict.match(/\/Subtype\/Link/g).length, 3);
});

test("tags that never end are looked at once", async () => {
  const start = performance.now();
  for (const piece of ["<base ", "<base href", "<base\t", "<link ", "<link rel", '<a class="', "<head ", "<!--", "<style>", "url("]) {
    await pdf(piece.repeat(400000 / piece.length), { tagged: false, assets: () => null, onWarning() {} });
    await pdf("", { tagged: false, displayHeaderFooter: true, headerTemplate: piece.repeat(20000 / piece.length), onWarning() {} });
  }
  assert.ok(performance.now() - start < 5000);
});

test("a long chain of variables resolves, each link once", async () => {
  const n = 4000;
  const chain = Array.from({ length: n }, (_, i) => `--v${i}:${i ? `var(--v${i - 1})` : "#f00"}`).join(";");
  const start = performance.now();
  const out = await pdf(`<style>:root{${chain}}p{color:var(--v${n - 1})}</style><p>x`, { tagged: false, printBackground: true, compress: false });
  assert.ok(performance.now() - start < 1500);
  assert.match(Buffer.from(out).toString("latin1"), /1 0 0 rg/);
});

test("malformed @page inside a margin box does not trap", async () => {
  assert.ok(read(await pdf('<style>{""}@page:first{@top-right{""{}@page:right{@bottom-right{', { tagged: false })).pages.length > 0);
});

test("stacked tall boxes, fixed layers and huge grid spans stay fast and bounded", async () => {
  const cases = [
    ["tall absolute boxes", repeat(300, () => '<div style="position:absolute;top:0;height:1000000px;background:red">a</div>'), { width: 100, height: 20 }],
    ["tall flex row", `<div style="display:flex">${repeat(200, () => '<div style="height:1000000px;background:red">a</div>')}</div>`, { width: 100, height: 20 }],
    ["many fixed boxes", repeat(200, () => '<div style="position:fixed;top:0">x</div>') + '<div style="height:1000000px">a</div>', { width: 100, height: 20 }],
    ["huge grid spans", `<div style="display:grid">${repeat(500, () => '<div style="grid-column:1 / 10000;grid-row:span 10000">a</div>')}</div>`, {}],
    ["extreme grid lines", '<div style="display:grid"><div style="grid-column:1000000;grid-row:1000000">a</div></div>', {}],
  ];
  for (const [name, html, opts] of cases) {
    const start = performance.now();
    const out = await pdf(html, { tagged: false, printBackground: true, onWarning() {}, ...opts });
    const ms = performance.now() - start;
    assert.ok(ms < 1500, `${name} took ${ms.toFixed(0)} ms`);
    assert.ok(out.length < 30_000_000, `${name} wrote ${out.length} bytes`);
  }
});

test("recursive SVG patterns and masks stop quickly and stay small", async () => {
  const svgs = [
    '<svg width=50 height=50><defs><pattern id=p width=10 height=10 patternUnits="userSpaceOnUse"><rect width=10 height=10 fill="url(#p)"/><rect width=10 height=10 fill="url(#p)"/></pattern></defs><rect width=50 height=50 fill="url(#p)"/></svg>',
    '<svg width=50 height=50><defs><mask id=m><rect width=50 height=50 fill=white mask="url(#m)"/><rect width=50 height=50 fill=white mask="url(#m)"/></mask></defs><rect width=50 height=50 fill=red mask="url(#m)"/></svg>',
    '<svg width=50 height=50><defs><pattern id=p width=10 height=10 patternUnits="userSpaceOnUse"><rect width=10 height=10 mask="url(#m)"/></pattern><mask id=m><rect width=50 height=50 fill="url(#p)"/></mask></defs><rect width=50 height=50 fill="url(#p)"/></svg>',
  ];
  for (const html of svgs) {
    const start = performance.now();
    const out = await pdf(html, { tagged: false, printBackground: true, compress: false });
    assert.ok(performance.now() - start < 500);
    assert.ok(out.length < 50_000, `${out.length} bytes`);
    read(out);
  }
});

test("WOFF 2 glyf expansion shares the font byte budget across fonts", async () => {
  const enc128 = (n) => {
    const out = [n & 127];
    for (n >>>= 7; n; n >>>= 7) out.push(128 | (n & 127));
    return out.reverse();
  };
  const count = 2500, pts = 1000;
  const contours = Buffer.alloc(count * 2), points = Buffer.alloc(count * 3);
  const flag = Buffer.alloc(count * pts, 0), glyph = Buffer.alloc(count * (pts + 1));
  for (let i = 0; i < count; i++) {
    contours.writeUInt16BE(1, i * 2);
    points[i * 3] = 253; points[i * 3 + 1] = pts >> 8; points[i * 3 + 2] = pts & 255;
    glyph.fill(1, i * (pts + 1), i * (pts + 1) + pts);
  }
  const box = Buffer.alloc(((count + 31) >> 5) << 2), hdr = Buffer.alloc(36);
  hdr.writeUInt16BE(count, 4);
  [contours, points, flag, glyph, Buffer.alloc(0), box, Buffer.alloc(0)].forEach((b, i) => hdr.writeUInt32BE(b.length, 8 + i * 4));
  const glyfData = Buffer.concat([hdr, contours, points, flag, glyph, box]);
  const headData = Buffer.alloc(54);
  const comp = zlib.brotliCompressSync(Buffer.concat([headData, glyfData]));
  const dir = Buffer.from([1, ...enc128(headData.length), 10, ...enc128(glyfData.length), ...enc128(glyfData.length), 11, ...enc128(16), 0]);
  const head = Buffer.alloc(48);
  head.write("wOF2", 0); head.writeUInt32BE(0x10000, 4); head.writeUInt32BE(48 + dir.length + comp.length, 8);
  head.writeUInt16BE(3, 12); head.writeUInt32BE(headData.length + glyfData.length, 16); head.writeUInt32BE(comp.length, 20);
  const woff2 = Buffer.concat([head, dir, comp]);
  const fonts = Array.from({ length: 12 }, (_, i) => ({ family: `B${i}`, data: woff2 }));
  const seen = [];
  const start = performance.now();
  await pdf(fonts.map((f) => `<p style="font-family:${f.family}">x</p>`).join(""), { tagged: false, fonts, onWarning: (w) => seen.push(w.code) });
  assert.ok(performance.now() - start < 2000);
  assert.ok(seen.includes("bad_font"));
});

test("option combinations and signed PDFs produce valid files without Ghostscript warnings", async () => {
  const gs = !spawnSync("gs", ["-v"]).error;
  const dir = gs ? fs.mkdtempSync(path.join(os.tmpdir(), "bpdf-sig-")) : null;
  try {
    const combos = [
      ["signed", "<h1>Signed</h1><p>Body</p>", { sign: () => new Uint8Array(64).fill(0x30) }],
      ["encrypted-attachments-signed", "<h1>All</h1><p>Secret</p>", {
        encryption: { userPassword: "u", ownerPassword: "o" },
        attachments: [{ name: "note.txt", data: "hello", description: "a (b)\\" }],
        sign: () => new Uint8Array(64).fill(0x30),
        outline: true,
        compress: true,
      }],
      ["templates-and-margin-boxes", '<style>@page{margin:60px;@top-left{content:"MB " counter(page)}}</style><p>Body</p>', {
        displayHeaderFooter: true, margin: { top: 60, bottom: 60 },
        headerTemplate: '<div>H <span class="pageNumber"></span></div>',
        footerTemplate: '<div>F <span class="totalPages"></span></div>',
        compress: true,
      }],
      ["scale-and-shrink-to-fit", '<div style="width:2400px"><a href="https://example.com/">Wide</a></div><div style="columns:2"><p>a b c</p></div>', {
        scale: 1.5, printBackground: true, outline: true, compress: true,
      }],
    ];
    for (const [name, html, opts] of combos) {
      const out = await pdf(html, { tagged: false, metadata: { creationDate: new Date(0) }, onWarning() {}, ...opts });
      if (opts.sign) assert.match(Buffer.from(out).toString("latin1"), /\/FT\/Sig.*\/AP<<\/N \d+ 0 R>>/);
      if (gs) {
        const f = path.join(dir, name + ".pdf");
        fs.writeFileSync(f, out);
        const args = ["-q", "-dNOPAUSE", "-dBATCH", "-dPDFSTOPONERROR", "-dPDFSTOPONWARNING", "-sDEVICE=nullpage"];
        if (opts.encryption) args.push("-sPDFPassword=u");
        // From 10.06 on, Ghostscript fails to scale the appearance of a field without a size, such as a signature that doesn't show.
        if (opts.sign) args.push("-dShowAnnots=false");
        args.push(f);
        const r = spawnSync("gs", args, { encoding: "utf8" });
        assert.equal(r.status, 0, `${name}: ${r.stdout}${r.stderr}`);
        assert.equal(r.stdout + r.stderr, "", name);
      }
    }
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("extreme lengths and font sizes do not overflow", async () => {
  const docs = [
    ["<t style=padding:1e9%>x", {}],
    ['<t style="font-size:647%"><t style=border-radius:1e9em>x', {}],
    ["<style>:last-child{letter-spacing:1e9vw}</style>verylongwordwithoutanyplacetobreakwo", {}],
    ["<n style=word-spacing:1e9em><textarea>\t\t\t</textarea>", {}],
    ['<div style="column-width:100000000px;column-gap:100000000px"><p>a b c</p></div>', {}],
    ["", { displayHeaderFooter: true, headerTemplate: "<u style=text-indent:1e9%><textarea>abc" }],
    ["", { displayHeaderFooter: true, footerTemplate: "<style>{}:only-child:nth-child(1){font:247vw}</style><details><summary>-</summary></details>" }],
  ];
  for (const [html, opts] of docs) assert.ok(read(await pdf(html, { tagged: false, metadata: { creationDate: null }, onWarning() {}, ...opts })).pages.length > 0);
});

test("replaced elements with display: list-item do not corrupt their box data", async () => {
  assert.ok(read(await pdf("", { tagged: false, displayHeaderFooter: true, headerTemplate: "<style>:empty:first-child{display:list-item;</style><svg" })).pages.length > 0);
  assert.ok(read(await pdf('<style>svg,img,canvas{display:list-item}svg::marker,img::marker,canvas::marker{content:"*"}</style><svg width=10 height=10></svg><img src=x><canvas></canvas>', { tagged: false, onWarning() {} })).pages.length > 0);
});

test("large decoded RGBA PNG bombs and zero-bit JPEGs are refused quickly", async () => {
  const chunk = (name, data) => {
    const out = Buffer.concat([Buffer.alloc(4), Buffer.from(name), data, Buffer.alloc(4)]);
    out.writeUInt32BE(data.length, 0);
    out.writeUInt32BE(zlib.crc32(out.subarray(4, -4)), out.length - 4);
    return out;
  };
  const png = (w, h, data) => {
    const head = Buffer.alloc(13);
    head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
    return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", data), chunk("IEND", Buffer.alloc(0))]);
  };
  const w = 6000, h = 6000;
  const bomb = png(w, h, zlib.deflateSync(Buffer.alloc((w * 4 + 1) * h), { level: 9 }));
  const badJpeg = Buffer.from("ffd8ffc0001100000200020301110002110103110100ffd9", "hex");
  const seen = [];
  const start = performance.now();
  const out = await pdf('<img src=bomb.png><img src=bad.jpg>', { tagged: false, assets: { "bomb.png": bomb, "bad.jpg": badJpeg }, onWarning: (w) => seen.push(`${w.code} ${w.url}`) });
  assert.ok(performance.now() - start < 500);
  assert.deepEqual(seen, ["bad_image bomb.png", "bad_image bad.jpg"]);
  assert.equal(read(out).pages.flatMap((p) => p.images).length, 0);
});

test("many elements that use a rule with many things left out", async () => {
  const rule = Array.from({ length: 1000 }, (_, i) => `unknown-${i % 250}:1`).join(";");
  const html = `<style>p{${rule}}</style>` + Array.from({ length: 4000 }, (_, i) => `<p style=top:${i}px>`).join("");
  const start = performance.now();
  const seen = new Set();
  await pdf(html, { tagged: false, onWarning: (w) => seen.add(w.message) });
  assert.ok(seen.size > 200 && seen.size <= 250, `${seen.size}`);
  assert.ok(performance.now() - start < 2000);
});

test(":has() stays fast on 10,000 rows and bounded on hostile trees and selectors", async () => {
  const rows = repeat(10000, (i) => `<tr><td>${i}<td>word<td${i % 100 === 0 ? " class=x" : ""}>v`);
  const plain = `<table>${rows}</table>`;
  const withHas = `<style>tr:has(.x){color:red}</style>${plain}`;
  const seen = [];
  const t0 = performance.now();
  read(await pdf(withHas, { tagged: false, onWarning: (w) => seen.push(w.code) }));
  const ms = performance.now() - t0;
  assert.deepEqual(seen, []);
  assert.ok(ms < 1500, `10000 rows with tr:has(.x) took ${ms.toFixed(0)} ms`);
  // Deep tree with quadratic :has() spends its budget and warns instead of hanging.
  const deep = `<style>div:has(.never){color:red}</style>${nest(190, "<div>", "</div>", repeat(12000, () => "<div>a</div>"))}`;
  const deepWarns = [];
  const t1 = performance.now();
  read(await pdf(deep, { tagged: false, onWarning: (w) => deepWarns.push(w.code) }));
  assert.ok(performance.now() - t1 < 1500);
  assert.ok(deepWarns.includes("unsupported_selector"), `${deepWarns}`);
  // A container in each of many others, and rules that never settle.
  const holders = `<style>div{container-type:inline-size;padding-left:1px}@container (width < 600px){div{padding-left:3px}}@container (width < 400px){div{padding-left:0}}</style>${nest(190, "<div>", "</div>", repeat(3000, () => "<p>a</p>"))}`;
  const t2 = performance.now();
  read(await pdf(holders, { tagged: false }));
  assert.ok(performance.now() - t2 < 1500, `containers took ${(performance.now() - t2).toFixed(0)} ms`);
  // Nested :has() and long selector lists stay fast and safe.
  const hostile = [
    `<style>div:has(${nest(20, ":has(", ")", "b")}){color:red}</style><div><b>a</b></div>`,
    `<style>div:has(${repeat(400, (i) => `.a${i},`)}.z){color:red}</style>${repeat(200, () => "<div><span>x</span></div>")}`,
    `<style>${repeat(80, (i) => `div:has(.c${i}){color:red}`)}</style><div>x</div>`,
  ];
  for (const html of hostile) {
    const start = performance.now();
    read(await pdf(html, { tagged: false, onWarning() {} }));
    assert.ok(performance.now() - start < 1500);
  }
});

test("extreme lengths, negative inset clip-path and malformed url) values never trap", async () => {
  const cases = [
    ['<h1><a style="margin-right:67890em">x</a></h1>', {}],
    ['<style>{}:last-child{margin-right:-9999in;</style><x><m>a', {}],
    [nest(45, '<div style="margin:1e9px">', "</div>", "x"), {}],
    [`<table><tr>${repeat(10, () => '<td style="margin:1e9px;padding:1e9px;border:1e9px solid">x</td>')}</tr></table>`, {}],
    [`<div style="display:flex">${repeat(10, () => '<div style="margin:1e9px;padding:1e9px;border:1e9px solid">x</div>')}</div>`, {}],
    ['<fieldset style="clip-path:inset(100% round -5px)">x</fieldset>', {}],
    ['<p>hi</p>', { displayHeaderFooter: true, headerTemplate: '<i style="clip-path:inset(100% round -0)">;</i>' }],
    ['<svg><circle r="5" fill="url)#g)"/></svg>', {}],
    ['<style>table{border-spacing:99999fr}</style><table><col span="33"><tr><td>x</td></tr></table>', {}],
    ['<table><div><colgroup style=""></table><div><colgroup style="">l', {}],
    ['<table><td><div><colgroup style=""></table><div><colgroup style="">l', {}],
  ];
  for (const [html, opts] of cases) read(await pdf(html, { tagged: false, onWarning() {}, ...opts }));
});

test("selectors with + and ~ count when something looks like what is left of them", async () => {
  /** Where the `<p>` in `html` begins, and the warnings. */
  const run = async (css, html) => {
    const seen = [];
    const { pages } = read(await pdf(`<style>*{margin:0}${css}</style>${html}`, { tagged: false, onWarning: (w) => seen.push(w.code) }));
    return [Math.round(pages[0].text.find((t) => t.s === "x").x), ...seen];
  };
  const still = await run("", "<h2>t</h2><p>x");
  const moved = [still[0] + 75];
  const last = "h2+p{margin-left:100px}";
  // Names that are not in the document, as most of a framework's; the same left side again and again; and many that all match.
  assert.deepEqual(await run(repeat(70, (i) => `a${i}+p{color:red}`) + last, "<h2>t</h2><p>x"), moved);
  assert.deepEqual(await run(repeat(300, (i) => `h2+.b${i}{color:red}`) + last, "<h2>t</h2><p>x"), moved);
  const classes = `<h2 class="${repeat(80, (i) => `c${i} `)}">t</h2><p>x`;
  assert.deepEqual(await run(repeat(61, (i) => `.c${i}+p{color:red}`) + last, classes), moved);
  assert.deepEqual(await run(repeat(80, (i) => `.c${i}+p{color:red}`) + last, classes), [...still, "unsupported_selector"]);
  assert.deepEqual(await run(repeat(1050, (i) => `a${i}+p{color:red}`), "<h2>t</h2><p>x"), [...still, "unsupported_selector"]);
  // The same words mean something else in a nested rule, and with another sign before them.
  assert.deepEqual(await run("h2+i{color:red} .n{h2+p{margin-left:100px}}", "<h2>t</h2><p>x"), still);
  assert.deepEqual(await run("h2+i{color:red} .n{h2+p{margin-left:100px}}", "<div class=n><h2>t</h2><p>x</div>"), moved);
  assert.deepEqual(await run("h2+p{color:red} h2~p{margin-left:100px}", "<h2>t</h2><b>y</b><p>x"), moved);
  assert.deepEqual(await run("h2~p{color:red} h2+p{margin-left:100px}", "<h2>t</h2><b>y</b><p>x"), still);
  // One that only the second style sheet has, after the first element that it matches.
  assert.deepEqual(await run("h2+i{color:red}", `<h2>t</h2><p>x</p><style>${last}</style>`), moved);
});

test("more selectors with + and ~ than there is room for are left out, also in templates for many sizes of pages", async () => {
  const sheet = (n, more = "") => `<style>${Array.from({ length: n }, (_, i) => `a${i}+b{color:red}`).join("")}${more}</style>`;
  for (const n of [63, 200, 600, 995, 1000, 1100]) {
    const seen = [];
    await pdf(sheet(n, "i~a~b+p{color:red}") + "<p>x", { tagged: false, onWarning: (w) => seen.push(w.code) });
    assert.deepEqual(seen, n > 996 ? ["unsupported_selector"] : []);
  }
  const pages = Array.from({ length: 30 }, (_, i) => `@page p${i}{size:${300 + i}px}.p${i}{page:p${i}}`).join("");
  const body = Array.from({ length: 30 }, (_, i) => `<div class=p${i}>x</div>`).join("");
  const headerTemplate = "<style>b~b~b+i{color:red}</style><b>a</b><i class=pageNumber></i>";
  await pdf(`<style>${pages}</style>${body}`, { tagged: false, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate, onWarning: assert.fail });
});

test("fuzz regressions: huge ex dimensions, bidi control without custom fonts, and unclosed tall SVG with <a>", async () => {
  await pdf("<style>{''}:last-child:first-child{font-size:min(2em)</style><o><r><l style=t:33554431ex", { tagged: false, onWarning() {} });
  await pdf("x", { tagged: false, displayHeaderFooter: true, footerTemplate: "<s style=font:100rem;><p style=t:7483647ex", onWarning() {} });
  await pdf("\u202d\ufffd", { tagged: true, onWarning() {} });
  const start = performance.now();
  await pdf('<svg viewBox="999 1 3 123456789012345678901234567890"><polyline points="1e99 .5 500 .5 10"/><a>' + "<p>x</p>".repeat(1600), { tagged: false, width: 200, height: 300, onWarning() {} });
  assert.ok(performance.now() - start < 2000, `unclosed tall SVG took ${(performance.now() - start).toFixed(0)} ms`);
  const startHref = performance.now();
  await pdf('<svg viewBox="999 1 3 123456789012345678901234567890"><a href="https://example.com"><rect width="10" height="10"/>' + "<p>x</p>".repeat(1600), { tagged: false, width: 200, height: 300, onWarning() {} });
  assert.ok(performance.now() - startHref < 2000, `unclosed tall SVG with href took ${(performance.now() - startHref).toFixed(0)} ms`);
});
