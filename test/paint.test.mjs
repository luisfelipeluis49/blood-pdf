// Painting that the word positions of the documents in test/cases do not show: shadows, form fields, colours.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { read } from "./read.mjs";
import { ttf } from "./font.mjs";

const stream = async (html, options) => Buffer.from(await pdf(html, { printBackground: true, compress: false, ...options })).toString("latin1");

test("inset shadows fill the padding box, as Bootstrap's striped tables use them", async () => {
  const out = await stream("<style>body{margin:0}td{padding:8px}tr:first-child td{box-shadow:inset 0 0 0 9999px rgba(0,0,0,.2)}</style><table><tr><td>one<tr><td>two</table>");
  // One translucent fill for the striped cell, clipped to it, and no clip for the cell without a shadow.
  assert.equal(out.match(/ gs\n/g).length, 1);
  assert.equal(out.match(/^W\*? n$/gm).length, 2);
});

test("the inner corners of an inset shadow are the outer ones less the border", async () => {
  const out = await stream('<body style="margin:0"><div style="width:100px;height:60px;border:4px solid #000;border-radius:10px;box-shadow:inset 0 0 0 3px red">');
  // Paths in 1/16 px: the padding box starts at 4 px with corners of 6 px, the shadow's edge at 7 px with corners of 3 px.
  const starts = [...out.matchAll(/^(\d+) (\d+) m /gm)].map((m) => [+m[1] / 16, +m[2] / 16]);
  const left = [...out.matchAll(/ (\d+) \d+ l \d+ \d+ \d+ \d+ \d+ \d+ c h$/gm)].map((m) => +m[1] / 16);
  assert.deepEqual([left[0], starts[0][0], left[1], starts[1][0]], [4, 10, 7, 10]);
});

test("password fields show a bullet for each character, never the text", async () => {
  const shown = async (html) => read(await pdf(html)).pages[0].text.map((t) => t.s).join("");
  assert.equal(await shown("<input type=password value=secret>"), "••••••");
  assert.equal(await shown("<input type=password placeholder=Password>"), "Password");
  assert.equal(await shown("<input type=submit> <input type=reset> <input type=submit value=Send>"), "Submit Reset Send");
});

test("black SVG shapes stay black after coloured text", async () => {
  const out = await stream('<body style="color:#c00"><p>red</p><svg width=9 height=9><rect width=9 height=9 /></svg><svg width=9 height=9><rect width=9 height=9 fill="black"/></svg>');
  // Each drawing is a form of its own that sets its colour.
  assert.deepEqual(out.match(/^[\d. ]+ (g|rg)$/gm), [".8 0 0 rg", "0 g", "0 g"]);
});

test("@page :first margins that leave the page the same size move its links with its text", async () => {
  const html = "<style>body{margin:0}@page{margin:60px}@page :first{margin:100px 20px 20px 100px}</style><a href='https://x.test/'>link</a>";
  const { pages } = read(await pdf(html, { preferCSSPageSize: true }));
  const rect = /\/Rect\[([\d. ]+)\]/.exec(pages[0].dict)[1].split(" ").map(Number);
  assert.deepEqual([Math.round(rect[0] / 0.75), Math.round(pages[0].text[0].x / 0.75)], [100, 100]);
});

test("background-position handles three and four edge-offset values", async () => {
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM/////w8AH+4F+7C4l8kAAAAASUVORK5CYII=";
  const html = `<body style="margin:0"><div style="width:100px;height:100px;background:url(${PNG}) no-repeat right 10px bottom 20px / 20px 20px"></div><div style="width:100px;height:100px;background:url(${PNG}) no-repeat center bottom 15px / 20px 20px"></div>`;
  const { pages } = read(await pdf(html, { width: 400, height: 400, printBackground: true }));
  assert.deepEqual(pages[0].images.map((im) => [im.x, im.y]), [[52.5, 240], [30, 161.25]]);
});

test("repeating linear and radial gradients repeat their stops across the box", async () => {
  const html = `<body style="margin:0"><div style="width:200px;height:40px;background:repeating-linear-gradient(45deg,#f00,#f00 5px,#00f 5px,#00f 10px)"></div><div style="width:100px;height:100px;background:repeating-radial-gradient(#f00 0%,#f00 10%,#00f 10%,#00f 20%)"></div>`;
  const out = await stream(html, { width: 400, height: 400 });
  assert.ok((out.match(/\/S1 sh\n/g) ?? []).length > 10);
  assert.match(out, /\/Extend\[false true\]/);
  assert.match(out, /\/ShadingType 3[^]*\/Bounds\[\.1 \.101 \.2 \.201/);
});

test("gradients keep stop positions inside the box and fade to transparent through a soft mask", async () => {
  const out = await stream('<div style="width:200px;height:40px;background:linear-gradient(90deg,#000 30%,transparent 40%)"></div>', { width: 400, height: 100 });
  assert.match(out, /\/Bounds\[\.3 \.4 \]/);
  assert.match(out, /\/G1 gs \/S1 sh/);
  assert.match(out, /\/G1<<\/SMask<<\/S\/Luminosity\/G \d+ 0 R>>>>/);
  assert.match(out, /DeviceGray[^]*C0\[1 \]\/C1\[1 \][^]*C0\[1 \]\/C1\[0 \]/);
  const opaque = await stream('<div style="width:200px;height:40px;background:linear-gradient(90deg,red 50%,blue 50%)"></div>', { width: 400, height: 100 });
  // Chromium mixes premultiplied: red fading to transparent stays red while it fades, it does not pass through black.
  const red = await stream('<div style="width:200px;height:40px;background:linear-gradient(90deg,red,transparent)"></div>', { width: 400, height: 100 });
  assert.match(red, /DeviceRGB [^]*C0\[1 0 0 \]\/C1\[1 0 0 \]/);
  assert.match(red, /DeviceGray[^]*C0\[1 \]\/C1\[0 \]/);
  assert.doesNotMatch(opaque, /SMask/);
  assert.match(opaque, /\/Bounds\[\.5 \.501 \]/);
});

/** A box 200 x 100 px in the corner of a page of 400 x 400 px. */
const box = (css, options) => stream(`<body style="margin:0"><div style="width:200px;height:100px;${css}">`, { width: 400, height: 400, tagged: false, ...options });
test("round corners in percent are ellipses, and never larger than the box", async () => {
  const path = async (css) => [.../^(\d+ \d+) m ([^]*?) h$/m.exec(await box(css))].slice(1).join(" ").split(/ [lc] ?/).map((s) => s.split(" ").slice(-2).map((v) => v / 16 % 300));
  // From the middle of the lower side around: each corner ends in the middle of a side.
  const middles = [[100, 0], [200, 50], [100, 100], [0, 50]];
  const ellipse = await path("background:red;border-radius:50%");
  for (const m of middles) assert.ok(ellipse.some((p) => p[0] === m[0] && p[1] === m[1]), `${m} in ${JSON.stringify(ellipse)}`);
  const pill = await path("background:red;border-radius:999px");
  for (const m of [[50, 0], [150, 0], [200, 50], [0, 50]]) assert.ok(pill.some((p) => p[0] === m[0] && p[1] === m[1]), `${m} in ${JSON.stringify(pill)}`);
});

const CLIPPED = "background-image:linear-gradient(to right,#ec4899,#8b5cf6);-webkit-background-clip:text;background-clip:text;color:transparent";
/** What is painted through text or its lines: the clip, then the path of the box, for each shading. */
const through = (out) => [...out.matchAll(/^q\n(?:(?!^[qQ]$)[^])*?^(ET|W n)\nq\n([\d. -]+ re)\nW n\n(?:\/A255 gs\n)?[\d. -]+ cm\n\/S\d+ sh\nQ\nQ$/gm)].map((m) => [m[1], m[2], [...m[0].matchAll(/\(([^)]*)\)Tj/g)].map((t) => t[1]).join("")]);

test("background-clip: text shows a gradient through the letters, which stay text", async () => {
  const h1 = (inner, css = "") => `<body style="margin:0"><h1 style="margin:0;width:300px;height:40px;${CLIPPED};${css}">${inner}</h1>`;
  const page = (html, more) => stream(html, { width: 400, height: 400, tagged: false, onWarning: assert.fail, ...more });
  const box = "0 5760 4800 640 re";
  const out = await page(h1("Report 2026"));
  assert.match(out, /^7 Tr$/m);
  assert.deepEqual(through(out), [["ET", box, "Report 2026"]]);
  assert.equal(out.match(/ sh$/gm).length, 1);
  // In a tagged file the heading's marked content holds it, once.
  const tagged = await page(h1("Report 2026"), { tagged: true });
  assert.match(tagged, /\/H1<<\/MCID \d+>>BDC\n(?:(?!EMC)[^])*7 Tr(?:(?!EMC)[^])*\(Report 2026\)Tj(?:(?!EMC)[^])* sh\n/);
  assert.equal(tagged.match(/Report 2026/g).length, 1);
  // Each piece shows its part of the same gradient. Opaque text and spaces, which would not clip, are drawn as usual.
  const pieces = await page(h1('a <i>b</i> <b style="color:#0a0">c</b> <u>&nbsp;</u>d'));
  assert.deepEqual(through(pieces), [["ET", box, "a "], ["ET", box, "b"], ["ET", box, "d"]]);
  assert.equal(pieces.match(/ sh$/gm).length, 3);
  assert.match(pieces, /^0 \.667 0 rg\n[\d ]+Td\(c\)Tj$/m);
  // Lines show the gradient, too, but not in a colour of their own.
  assert.deepEqual(through(await page(h1("line", "text-decoration:underline"))).map((t) => t[0]), ["ET", "W n"]);
  const dotted = await page(h1("line", "text-decoration:underline dotted #0a0"));
  assert.equal(through(dotted).length, 1);
  assert.match(dotted, /^0 \.667 0 RG$/m);
  // Without backgrounds nothing is left to see, as in Chromium.
  assert.doesNotMatch(await page(h1("Report"), { printBackground: false }), /7 Tr| sh$/m);
});

test("gradient text in a font of the document stays a clip, also where its bold is made up", async () => {
  const html = `<style>@font-face{font-family:Box;src:url(box.ttf)}h1{font-family:Box;${CLIPPED}}</style><h1>ab ba</h1><p style="font:bold 20px Box">ab`;
  const options = { assets: { "box.ttf": ttf({ widths: { " ": 250, a: 400, b: 600 } }) }, tagged: false, onWarning: assert.fail };
  const out = await stream(html, options);
  assert.match(out, /^7 Tr\n(?:(?! ?[02] Tr\n)[^])* sh\nQ\nQ\n[^]* 2 Tr\n/m);
  assert.equal(read(await pdf(html, options)).pages[0].text.map((t) => t.s).join("").replace(/\s+/g, " "), "ab baab");
});

test("text on a clipped background finds its own box", async () => {
  const boxes = async (html, more) => through(await stream(`<style>body{margin:0;font:20px/30px Arial}table{border-spacing:0}td{padding:0;width:80px}.g{${CLIPPED}}</style>${html}`, { width: 400, height: 400, tagged: false, ...more })).map(([, re, s]) => [s, re.split(" ")[0] / 16, re.split(" ")[2] / 16]);
  // Two in one line, two cells of a row, flex items and one inside another.
  const [a, b] = await boxes("<b class=g>aaa</b> and <b class=g>bb</b>");
  assert.ok(a[0] === "aaa" && b[0] === "bb" && a[1] === 0 && b[1] > a[2] && b[2] < a[2], `${a} ${b}`);
  const cells = "<tr><td class=g>a<td class=g>b";
  assert.deepEqual(await boxes(`<table>${cells.repeat(9)}</table>`), Array.from({ length: 9 }, () => [["a", 0, 80], ["b", 80, 80]]).flat());
  assert.deepEqual(await boxes("<div style='display:flex'><p class=g style='width:90px'>a</p><p class=g style='width:70px'>b</p></div>"), [["a", 0, 90], ["b", 90, 70]]);
  assert.deepEqual((await boxes("<p class=g>out<span class=g>in</span>out</p>")).map((t) => t[2] === 400), [true, false, true]);
  // Painted after the next box of the same style, but on its own.
  const raised = await stream(`<style>body{margin:0;font:20px/30px Arial}p{margin:0}.g{${CLIPPED}}</style><p class=g><b style="position:relative;z-index:1">up</b> a<p class=g>b`, { width: 400, height: 400, tagged: false });
  assert.deepEqual(through(raised).map((t) => [t[2].trim(), t[1].split(" ")[1] / 16]), [["a", 370], ["b", 340], ["up", 370]]);
});

test("the repeated head of a table shows the clipped background around it, on each page", async () => {
  const html = `<style>.g{${CLIPPED}}</style><div class=g><table><thead><tr><th>Head<tbody>${"<tr><td>x".repeat(40)}</table></div>`;
  for (const more of [{ tagged: false }, { tagged: true }, { tagged: false, displayHeaderFooter: true, headerTemplate: "<b>band</b> <i>two</i>", margin: { top: 40 } }]) {
    const out = await stream(html, { width: 400, height: 400, onWarning: assert.fail, ...more });
    const pages = out.match(/\/Type\/Page\/Parent/g).length;
    assert.ok(pages > 1);
    assert.equal(through(out).filter((t) => t[2] === "Head").length, pages);
  }
});

test("-webkit-text-fill-color goes before color, for text and its lines only", async () => {
  const out = await stream('<p style="-webkit-text-fill-color:#00f;color:#0a0;border-bottom:1px solid">a <b style="color:red">b</b> <i style="-webkit-text-fill-color:currentcolor">c</i></p>', { tagged: false, onWarning: assert.fail });
  const fills = out.match(/^[\d. ]+ rg$/gm);
  assert.deepEqual(fills, ["0 .667 0 rg", "0 0 1 rg", "0 .667 0 rg"]);
});

test("the background shorthand sets and resets background-clip, whose other values are reported", async () => {
  const sees = async (css) => {
    const warnings = [];
    const out = await stream(`<h1 style="color:transparent;${css}">a</h1>`, { tagged: false, onWarning: (w) => warnings.push(w.code) });
    return [/7 Tr/.test(out), ...warnings];
  };
  assert.deepEqual(await sees("background:linear-gradient(red,blue) text"), [true]);
  assert.deepEqual(await sees("background:linear-gradient(red,blue);-webkit-background-clip:text"), [true]);
  assert.deepEqual(await sees("background-clip:text;background:linear-gradient(red,blue)"), [false]);
  assert.deepEqual(await sees("background-clip:border-box;background-image:linear-gradient(red,blue)"), [false]);
  for (const v of ["initial", "inherit", "unset", "border-box"]) assert.deepEqual(await sees(`background:red;background-clip:${v}`), [false]);
  for (const v of ["content-box", "padding-box"]) assert.deepEqual(await sees(`background:red;background-clip:${v}`), [false, "unsupported_css"]);
});

test("column-rule paints solid, dashed and dotted rules between columns", async () => {
  const solid = await stream('<div style="column-count:2;column-rule:2px solid #c00"><p>a</p><p>b</p></div>');
  const dashed = await stream('<div style="column-count:2;column-rule:2px dashed #c00"><p>a</p><p>b</p></div>');
  const dotted = await stream('<div style="column-count:2;column-rule:2px dotted #c00"><p>a</p><p>b</p></div>');
  assert.match(solid, /\.8 0 0 rg\n[\d. ]+re\nf/);
  assert.match(dashed, /\.8 0 0 RG\n[\d. ]+w\n\[(\d+) (\d+)\]0 d 0 J/);
  assert.match(dotted, /\.8 0 0 RG\n[\d. ]+w\n\[(\d+) \1\]0 d 0 J/);
});

test("outline paints solid, dashed, dotted, double and offset rings outside the border box", async () => {
  const solid = await stream('<body style="margin:20px"><div style="width:100px;height:40px;outline:4px solid #c00;outline-offset:3px">a</div>');
  // Offset 3px + half-width 2px = 5px outside (20px -> 15px, width 100px -> 110px, height 40px -> 50px; in 1/16 px).
  assert.match(solid, /\.8 0 0 RG\n64 w\n240 \d+ 1760 800 re\nS\n/);
  const dashed = await stream('<div style="width:80px;height:30px;border-radius:8px;outline:2px dashed #06c;outline-offset:4px">a</div>');
  assert.match(dashed, /32 w\n\[\d+ \d+\]0 d 0 J\n[\d ]+m [\d ]+l [\d ]+c .*S\n\[\]0 d 0 J\n/s);
  const dbl = await stream('<div style="width:80px;height:30px;outline:6px double #080">a</div>');
  assert.equal(dbl.match(/\nS\n/g).length, 2);
});

test("round borders keep their dashes when one side differs", async () => {
  const strokes = async (css) => {
    const s = await stream(`<div style="width:80px;height:30px;border-radius:8px;${css}">a</div>`);
    return [s.match(/\nS\n/g)?.length ?? 0, s.match(/f\*\n/g)?.length ?? 0, s.match(/W n\n/g)?.length ?? 0];
  };
  // Strokes, filled rings and clips: a stroke through the middle of the border shows inside the part of its side.
  assert.deepEqual(await strokes("border:2px dashed red"), [1, 0, 0]);
  assert.deepEqual(await strokes("border:2px dashed red;border-top-color:blue"), [4, 0, 4]);
  assert.deepEqual(await strokes("border:2px dotted red;border-left:0"), [3, 0, 3]);
  assert.deepEqual(await strokes("border:2px solid red;border-bottom-style:dashed"), [1, 3, 4]);
  assert.deepEqual(await strokes("border:2px solid red;border-bottom-width:4px"), [0, 1, 0]);
});

test("writing-mode rotates vertical-rl, vertical-lr, sideways-rl and sideways-lr text", async () => {
  const vrl = await stream('<div style="writing-mode:vertical-rl">FRAGILE</div>');
  const vlr = await stream('<div style="writing-mode:vertical-lr">LEFT</div>');
  const slr = await stream('<div style="writing-mode:sideways-lr">UPWARD</div>');
  const th = await stream('<table><tr><th style="writing-mode:vertical-rl;transform:rotate(180deg);height:80px;width:40px">Quarter</th></tr></table>');
  // +90 deg CW in PDF (y up) is [0 -1 1 0], -90 deg CCW is [0 1 -1 0], 180 deg is [-1 0 0 -1].
  assert.match(vrl, /0 -1 1 0 [\d.-]+ [\d.-]+ cm\n.*\(FRAGILE\)Tj/s);
  assert.match(vlr, /0 -1 1 0 [\d.-]+ [\d.-]+ cm\n.*\(LEFT\)Tj/s);
  assert.match(slr, /0 1 -1 0 [\d.-]+ [\d.-]+ cm\n.*\(UPWARD\)Tj/s);
  assert.match(th, /-1 0 0 -1 [\d.-]+ [\d.-]+ cm\n.*0 -1 1 0 [\d.-]+ [\d.-]+ cm\n.*\(Quarter\)Tj/s);
});

test("transform lists put a box where Chromium does", async () => {
  // Where the text starts, in px, for boxes of 120 x 30 px at 100, 80.
  const cases = {
    "matrix(.5,0,0,.5,0,0)": [130, 96],
    "matrix(1,.2,-.3,1.5,20,10)": [119, 97],
    "skewX(20deg)": [101, 98],
    "skewY(10deg)": [100, 87],
    "skew(10deg,5deg)": [101, 93],
    "rotate(30deg) translate(20px,10px)": [119, 86],
    "translate(20px,10px) rotate(30deg)": [127, 78],
    "scale(2) translate(-50%,-50%)": [-80, 71],
    "rotate(-45deg) translate(-50%,-50%)": [67, 171],
    "translate(25%,50%) scale(.5,2) translateY(100%) translateX(1em)": [168, 176],
  };
  for (const [transform, want] of Object.entries(cases)) {
    const html = `<body style="margin:0"><div style="position:absolute;left:100px;top:80px;width:120px;height:30px;font:20px Arial;transform:${transform}">T`;
    const [t] = read(await pdf(html, { width: 400, height: 400 })).pages[0].text;
    const [x, y] = [t.x / 0.75, 400 - t.y / 0.75];
    assert.ok(Math.abs(x - want[0]) < 1 && Math.abs(y - want[1]) < 1, `${transform}: at ${x}, ${y}`);
  }
});

test("values as Tailwind writes them give the same page as the plain ones", async () => {
  const defaults = `@property --none{syntax:"*";inherits:false;initial-value:0 0 #0000}@property --from{syntax:"*";inherits:false;initial-value:0%}`;
  const pairs = [
    ["border-radius:3.40282e38px", "border-radius:25px"],
    ["--s:0 1px 3px 0 var(--c,#f00);box-shadow:var(--none),var(--none),var(--s)", "box-shadow:0 1px 3px #f00"],
    ["--i:;box-shadow:var(--i,)0 0 0 calc(1px + 0px)var(--c,currentcolor)", "box-shadow:0 0 0 1px #123456"],
    ["--c:red;background:linear-gradient(to right,var(--c)var(--from),blue)", "background:linear-gradient(to right,red 0%,blue)"],
    ["background:color-mix(in oklab , red 20% , blue)", "background:color-mix(in oklab,red 20%,blue)"],
    ["--x:10px;--y:20%;scale:75%;translate:var(--x)var(--y);rotate:12deg", "transform:translate(10px,20%) rotate(12deg) scale(.75)"],
    ["scale:2 .5;transform:rotate(5deg)", "transform:scale(2,.5) rotate(5deg)"],
    ["rotate:none", ""],
    ["border-style:solid;border-width:0;border-inline-start-width:4px;border-inline-start-color:red", "border:0 solid;border-left:4px solid red"],
    ["border-end-start-radius:9px", "border-bottom-left-radius:9px"],
  ];
  const page = (css) => stream(`<style>${defaults}div{width:50px;height:50px;color:#123456;${css}}</style><div>x</div>`);
  for (const [css, plain] of pairs) assert.equal(await page(css), await page(plain), css);
});

test("transform-origin sets the pivot for rotation and scaling", async () => {
  const html = `<body style="margin:0"><div style="position:absolute;left:50px;top:40px;width:100px;height:40px;transform:rotate(90deg);transform-origin:0 0">R</div>`;
  const { pages } = read(await pdf(html, { width: 400, height: 400 }));
  // Pivot is (50, 40) from top-left -> y = 360px = 270pt from bottom-left; rotated 90 deg clockwise keeps text start at y = 270pt.
  assert.ok(Math.abs(pages[0].text[0].y - 270) < 0.5);
  // A transparent transformed box holding an inline-block/SVG atom at non-zero x must rotate around its own border box, not x = 0.
  const flex = `<body style="margin:0"><div style="display:flex;width:400px;justify-content:flex-end"><div style="width:80px;height:80px;transform:rotate(90deg)"><span style="display:inline-block;width:40px;height:40px">X</span></div></div></body>`;
  const { pages: fp } = read(await pdf(flex, { width: 400, height: 400 }));
  // Box is at x = 320..400, y = 0..80 (center = 360, 40). After 90 deg CW rotation about (360, 40), X stays inside x > 240pt (320px).
  assert.ok(fp[0].text[0].x > 240 && fp[0].text[0].y > 240, `rotated atom at (${fp[0].text[0].x}, ${fp[0].text[0].y})`);
});

test("textarea defaults to monospace with a 1px border", async () => {
  const out = await stream('<body style="margin:0"><textarea style="width:100px;height:30px">Mono</textarea></body>');
  assert.match(out, /\/F8 [\d.]+ Tf\n.*\(Mono\)Tj/s);
  const { pages } = read(await pdf('<body style="margin:0"><textarea style="width:100px;height:30px">Mono</textarea></body>', { width: 200, height: 100 }));
  const top = pages[0].rects.find((r) => r.w > 70 && r.h < 2);
  assert.ok(top && Math.abs(top.h - 0.75) < 0.05, `textarea border height: ${top?.h}`);
});

test("z-index orders positive and negative positioned layers", async () => {
  const html = `<body style="margin:0"><div style="position:relative;width:100px;height:100px;background:#fff">
    <div style="position:absolute;inset:0;z-index:5;background:#f00">Z5</div>
    <div style="position:absolute;inset:0;z-index:1;background:#0f0">Z1</div>
    <div style="position:absolute;inset:0;z-index:-1;background:#00f">ZM1</div>
    <div style="position:absolute;inset:0;z-index:-3;background:#ff0">ZM3</div>
    <p>FLOW</p>
  </div></body>`;
  const { pages } = read(await pdf(html, { width: 200, height: 200, printBackground: true }));
  assert.deepEqual(pages[0].text.map((t) => t.s), ["ZM3", "ZM1", "FLOW", "Z1", "Z5"]);
});

test("rowspan cells keep their row and group background and are not covered by later rows", async () => {
  const html = `<style>body{margin:0;font:12px Arial}table{width:200px;border-collapse:collapse}thead{background:#1e3a8a;color:#fff}.r1{background:#fee2e2}.r2{background:#dbeafe}th,td{padding:6px}</style>
    <table><thead><tr><th rowspan="2">Region</th><th colspan="2">Metrics</th></tr><tr><th>Q1</th><th>Q2</th></tr></thead>
    <tbody><tr class="r1"><td rowspan="2" style="vertical-align:middle">SpanCell</td><td>1</td><td>2</td></tr><tr class="r2"><td>3</td><td>4</td></tr></tbody></table>`;
  const out = await stream(html);
  // Every background fill for row 2 must leave the spanned column (x = 0) untouched, and Region/SpanCell come after their backgrounds.
  const regionAt = out.indexOf("(Region)Tj");
  const spanAt = out.indexOf("(SpanCell)Tj");
  assert.ok(regionAt > 0 && spanAt > regionAt);
  // No full-width (200px = 3200 in 1/16px) rect is painted after Region or SpanCell.
  assert.doesNotMatch(out.slice(regionAt), /^0 \d+ 3200 \d+ re$/m);
  // Row 2's blue background (#dbeafe -> .859 .918 .996 rg) starts to the right of column 0 (x > 0).
  const r2 = /\.859 \.918 \.996 rg\n(\d+) \d+ (\d+) \d+ re/.exec(out);
  assert.ok(r2 && +r2[1] > 0 && +r2[1] + +r2[2] === 3200, `row 2 fill: ${r2?.[0]}`);
});

test("fieldset legend breaks the top border and progress/meter draw filled bars", async () => {
  const html = `<body style="margin:0"><fieldset style="border:2px solid #000"><legend style="padding:0 6px">Title</legend><p>Body</p></fieldset><progress value="50" max="100"></progress><meter value="0.2" low="0.4" high="0.8" optimum="0.9"></meter></body>`;
  const { pages } = read(await pdf(html, { width: 400, height: 300, printBackground: true }));
  const top = pages[0].rects.filter((r) => r.fill === "0 g" && Math.abs(r.h - 1.5) < 0.2);
  // Top border split into two segments (left and right of the legend) plus bottom border = 3 horizontal segments.
  assert.equal(top.length, 3);
  // Progress blue fill bar and meter red (sub-sub-optimal) fill bar.
  assert.ok(pages[0].rects.some((r) => r.fill === "0 .459 1 rg"));
  assert.ok(pages[0].rects.some((r) => r.fill === ".753 .11 .157 rg"));
  // Rowspan table cells with separate borders keep intact top borders (must not be treated as a legend gap).
  const tbl = read(await pdf('<style>td{border:2px solid #000}</style><table><tr><td rowspan=2>A</td><td>B</td></tr><tr><td>C</td></tr></table>', { width: 300, height: 200 }));
  assert.equal(tbl.pages[0].rects.filter((r) => r.fill === "0 g" && Math.abs(r.h - 1.5) < 0.2).length, 6);
});

test("@property initial-value provides a fallback for custom properties", async () => {
  const html = `<style>
    @property --tw-border-style { syntax: "*"; inherits: false; initial-value: solid; }
    @property --tw-accent { syntax: "<color>"; inherits: true; initial-value: #ff0000; }
    .a { width: 40px; height: 20px; border-width: 2px; border-style: var(--tw-border-style); border-color: var(--tw-accent); }
    .b { --tw-accent: #0000ff; }
  </style><div class="a"></div><div class="a b"></div>`;
  const out = await stream(html);
  assert.match(out, /1 0 0 rg/);
  assert.match(out, /0 0 1 rg/);
});

test("double borders with border-radius draw two concentric rounded rings", async () => {
  const out = await stream('<div style="width:120px;height:40px;border:6px double #1d4ed8;border-radius:8px">a</div>');
  assert.equal((out.match(/\nS\n/g) ?? []).length, 2);
});

test("boxes are painted in the order of their z-index, and a fixed one inside a sunk one stays", async () => {
  const words = async (html) => read(await pdf(html)).pages.map((p) => p.text.map((t) => t.s).join(" "));
  const box = (z, text, position = "absolute") => `<div style="position:${position};z-index:${z}">${text}</div>`;
  assert.deepEqual(await words(`<p>text</p>${box(2, "c")}${box(-1, "b")}${box(1, "d")}${box(-2, "a")}${box(2, "e")}`), ["a b text d c e"]);
  assert.deepEqual(await words(`<p>text</p>${box(-1, `in ${box(0, "fixed", "fixed")}`)}`), ["in text fixed"]);
  // More than are sorted at a time.
  const many = Array.from({ length: 5000 }, (_, i) => box(i % 2 ? -1 : 1, `w${i}`)).join("");
  assert.equal((await words(many))[0].split(" ").length, 5000);
});

test("relative, transparent and turned boxes lie above the absolute ones before them", async () => {
  // What Chromium paints last: the text (t) or the red box over it (r).
  const back = (z = "") => `<b style="position:absolute;inset:0;background:#f00;${z}"></b>`;
  const cases = {
    [`${back()}<p style="position:relative">text</p>`]: "t",
    [`${back()}<p>text</p>`]: "r",
    [`<p style="position:relative">text</p>${back()}`]: "r",
    [`<p style="position:relative;z-index:1">text</p>${back()}`]: "t",
    [`${back("z-index:2")}<p style="position:relative;z-index:1">text</p>`]: "r",
    [`${back("z-index:-1")}<p>text</p>`]: "t",
    [`${back()}<p style="opacity:.9">text</p>`]: "t",
    [`${back()}<p style="transform:rotate(1deg)">text</p>`]: "t",
    [`${back()}<div><div><p style="position:relative">text</p></div></div>`]: "t",
    [`${back()}<div style="float:left"><p><span style="position:relative">text</span></p></div>`]: "t",
    [`${back()}<div style="overflow:hidden;border-radius:3px"><p style="position:relative">text</p></div>`]: "t",
    [`${back()}<div style="opacity:.5"><p style="position:relative">text</p></div>`]: "t",
    [`${back()}<div style="display:flex"><p style="position:relative">text</p></div>`]: "t",
  };
  for (const [html, top] of Object.entries(cases)) {
    const out = await stream(`<div style="position:relative">${html}</div>`);
    assert.equal(out.match(/\(text\)/g).length, 1, html);
    assert.equal(out.search(/^1 0 0 rg/m) < out.indexOf("(text)") ? "t" : "r", top, html);
  }
  // Every level holds the ones inside it: the work must not double with each.
  const deep = `${back()}<div style="position:relative">`.repeat(150) + "<p>a</p>".repeat(1000);
  assert.ok((await pdf(deep)).length > 5000);
});
