// SVG as Chromium prints it: checked in the content streams of the forms the engine writes for each image.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { objects, read } from "./read.mjs";

/** Dictionary and content of every form and pattern of `html`, one after the other. */
const forms = async (html) =>
  objects(await pdf(html, { tagged: false })).slice(1).filter((o) => /\/Subtype\/Form|\/PatternType/.test(o.dict)).map((o) => o.dict + (o.data ? Buffer.from(o.data).toString("latin1") : "")).join("\n");

test("a paint that can't be found falls back to its colour, or to none", async () => {
  const t = await forms(`<svg width=99 height=99><rect width=9 height=9 fill="url(#no) #0a0"/><rect width=7 height=7 fill="url(#no)"/><rect width=5 height=5 stroke="url('#no')" fill=none /></svg>`);
  assert.match(t, /0 \.667 0 rg\n0 0 m/);
  assert.doesNotMatch(t, /\n7 0 l/);
  assert.doesNotMatch(t, / S\n/);
});

test("a path that starts with a relative move starts at 0,0 each time it is drawn", async () => {
  const t = await forms(`<svg width=99 height=99 fill=blue stroke=red><path d="m9 18 6-6-6-6"/><path d="m1 2h3v4z"/></svg>`);
  assert.equal(t.match(/9 18 m\n15 12 l\n9 6 l/g).length, 2);
  assert.equal(t.match(/1 2 m\n4 2 l\n4 6 l/g).length, 2);
});

test("xlink:href finds what it names", async () => {
  const t = await forms(`<svg width=99 height=99><defs><path id=p d="M3 4h5"/></defs><use xlink:href="#p" stroke=red /></svg>`);
  assert.match(t, /3 4 m\n8 4 l/);
});

test("dash offsets, percentages of the viewport and the miter limit", async () => {
  const t = await forms(`<svg width=200 height=100><path d="M0 0h9" stroke=red stroke-dasharray="4 2" stroke-dashoffset=3 /><rect x="10%" y="50%" width="25%" height="1%" /></svg>`);
  assert.match(t, />>0 Tc 0 Tw 4 M\n/);
  assert.match(t, /\[4 2 \]3 d/);
  assert.match(t, /20 50 m\n70 50 l/);
});

test("text in the document's SVG has the font of the box around it", async () => {
  const t = await forms(`<div style="font:bold 13px Arial;color:#00f"><svg width=200 height=50><text y=20>a <tspan>b</tspan> c</text><text y=40 font-family=serif font-size=10 letter-spacing=2>d</text></svg></div>`);
  // Black all the same: SVG text is filled black unless it says otherwise.
  assert.match(t, /0 g\nBT\n\/F1 13 Tf/);
  assert.match(t, /\(a \)Tj[^]*\(b\)Tj[^]*\( c\)Tj/);
  assert.match(t, /\/F5 10 Tf\n2 Tc/);
});

test("the opacity of the outer svg is the box's own", async () => {
  const t = await forms(`<svg width=20 height=20 style="opacity:.5"><rect width=9 height=9 /></svg>`);
  assert.doesNotMatch(t, /gs/);
});

test("gradients and patterns paint fills, strokes and text", async () => {
  const t = await forms(`<svg width=200 height=100><defs><linearGradient id=g x2=0 y2=1><stop offset=0 stop-color=red /><stop offset=1 stop-color=blue /></linearGradient>
    <pattern id=p width=10 height=8 patternUnits=userSpaceOnUse patternTransform="rotate(45)"><circle cx=5 cy=4 r=2 fill=blue /></pattern></defs>
    <g transform="translate(10 20)"><rect width=50 height=40 fill="url(#p)" stroke="url(#g)" stroke-width=4 /></g><path d="M0 90h200" stroke="url(#g)"/>
    <text x=100 y=50 fill="url(#g)" stroke=red stroke-width=2>a</text></svg>`);
  assert.match(t, /\/Pattern cs \/P0 scn\n0 0 m/);
  assert.match(t, /\/Pattern CS \/P1 SCN\n4 w/);
  assert.match(t, /\/Pattern cs \/P2 scn\n1 0 0 RG\n[^]*BT\n2 Tr\n[^]*0 Tr\nET/);
  // Tiles stay put when the shape moves: the pattern's matrix holds the transforms around it.
  assert.match(t, /<<\/PatternType 1\/PaintType 1\/TilingType 1\/Resources 3 0 R\/BBox\[0 0 10 8 \]\/XStep 10 \/YStep 8 \/Matrix\[0\.707107 0\.707107 -0\.707107 0\.707107 10\.000000 20\.000000 \]/);
  assert.match(t, /<<\/PatternType 2\/Matrix\[0\.000000 40\.000000 -50\.000000 0\.000000 10\.000000 20\.000000 \]\/Shading<<\/ShadingType 2\//);
  // A gradient over the box of a line without height paints nothing, as in Chromium, and neither does its fill.
  assert.doesNotMatch(t, /\/P3 /);
  assert.doesNotMatch(t, /90 m/);
});

test("style sheets in the image match lists, names, ids and descendant/child selectors", async () => {
  const t = await forms(`<svg width=200 height=100><style>.a,.b{fill:#f00}rect{fill:#0f0}#c{fill:#00f}#m .n > .x{stroke:#ff0}.x:hover{fill:#0ff}@media print{.d{fill:#f0f}}</style>
    <circle class=b r=1 /><circle class=n r=5 /><rect width=2 height=2 fill=#000 /><circle id=c r=3 /><g class=n><circle class="x d" r=4 /></g><g id=m><g class=n><circle class="x d" r=6 /></g></g></svg>`);
  assert.match(t, /1 0 0 rg\n1 0 m/);
  assert.match(t, /0 1 0 rg\n0 0 m/);
  assert.match(t, /0 0 1 rg\n3 0 m/);
  // `.n` without `#m` does not match `#m .n > .x`.
  assert.match(t, /0 g\n5 0 m/);
  assert.match(t, /1 0 1 rg\n4 0 m[^]*f \n6 0 m[^]*1 1 0 RG/);
});

test("text-anchor centers a whole chunk of mixed tspans together", async () => {
  const t = await forms(`<svg width=200 height=60><text x=100 y=30 text-anchor=middle>Hi <tspan font-weight=bold>there</tspan></text></svg>`);
  assert.match(t, /q\n1\.000000 0\.000000 0\.000000 1\.000000 -[0-9.]+ 0\.000000 cm\n[^]*\(Hi \)Tj[^]*\(there\)Tj[^]*Q\n/);
});

test("textPath puts its text straight at the start of the path and says so", async () => {
  const text = async (content) => {
    const codes = [];
    const bytes = await pdf(`<svg width=500 height=500><path id=p d="\n  M20,100 C40 0 80 0 99 99"/><path id=e d=""/><circle id=c r=9 />${content}</svg>`, { tagged: false, compress: false, onWarning: (w) => codes.push(w.code) });
    assert.deepEqual(codes, ["unsupported_svg"]);
    return [...Buffer.from(bytes).toString("latin1").matchAll(/1 0 0 -1 (\S+ \S+) Tm\((.*)\)Tj/g)].map((m) => `${m[1]} ${m[2]}`);
  };
  assert.deepEqual(await text(`<text><textPath href="#p" startOffset="50%" text-anchor=middle>a <tspan>b</tspan></textPath></text>`), ["20 100 a ", "31.104 100 b"]);
  // `x` and `dy` count from there; `y` and text before it don't.
  assert.deepEqual(await text(`<text x=9 y=7 dy=-5><textPath xlink:href="#p">a</textPath></text>`), ["29 95 a"]);
  assert.deepEqual(await text(`<text x=9 y=7>a<textPath href="#p">b</textPath></text>`), ["9 7 a", "20 100 b"]);
  // Chromium draws nothing without a path to follow.
  for (const link of ['href="#no"', 'href="#c"', 'href="#e"', 'href="#"', ""]) assert.deepEqual(await text(`<text><textPath ${link}>a</textPath></text>`), []);
});

test("use finds symbols in other SVGs of the page, and inner viewports scale and clip", async () => {
  const t = await forms(`<svg style="display:none"><symbol id=s viewBox="0 0 10 10"><path d="M0 0h10v10z"/></symbol></svg><svg width=40 height=20><use href="#s"/>
    <svg x=5 y=6 width=30 height=10 viewBox="0 0 10 10" preserveAspectRatio="xMinYMax slice"><rect width=9 height=9 /></svg></svg>`);
  assert.match(t, /0 0 40 20 re W n\n2\.000000 0\.000000 0\.000000 2\.000000 10\.000000 0\.000000 cm\n0 g\n0 0 m\n10 0 l/);
  assert.match(t, /0 0 30 10 re W n\n3\.000000 0\.000000 0\.000000 3\.000000 0\.000000 -20\.000000 cm/);
});

test("clip-path clips shapes and groups in user space or object bounding box", async () => {
  const t = await forms(`<svg width=200 height=100><defs><clipPath id=c><circle cx=20 cy=20 r=10 /></clipPath><clipPath id=b clipPathUnits=objectBoundingBox clip-rule=evenodd><rect width=0.5 height=1 /></clipPath></defs>
    <g clip-path="url(#c)" transform="translate(5 0)"><rect width=40 height=40 fill=red /></g>
    <rect x=100 y=10 width=80 height=40 fill=blue clip-path="url(#b)"/></svg>`);
  assert.match(t, /1\.000000 0\.000000 0\.000000 1\.000000 5\.000000 0\.000000 cm\n30 20 m[^]*W  n\n1 0 0 rg/);
  assert.match(t, /\n100 10 m\n140 10 l\n140 50 l\n100 50 l\n100 10 l\nh\nW\* n\n[^]*0 0 1 rg/);
});

test("transforms of a clipPath, of its shapes and of what it uses move their points", async () => {
  const clip = async (inner, css = "") => /^q\n([\d. -]+ m\n[^]*?)W  n\n0 0 1 rg/m.exec(await forms(`<svg width=200 height=100><path id=p d="M0 0H10V10z"/><clipPath id=c ${css}>${inner}</clipPath><rect width=80 height=40 fill=blue clip-path="url(#c)"/></svg>`))[1];
  assert.equal(await clip('<rect width=10 height=20 transform="translate(5 6)"/>', 'transform="scale(2)"'), "10 12 m\n30 12 l\n30 52 l\n10 52 l\n10 12 l\nh\n");
  assert.equal(await clip('<use href="#p" x=1 y=2 /><g transform="rotate(90)"><use href="#p"/></g>'), "1 2 m\n11 2 l\n11 12 l\nh\n0 0 m\n0 10 l\n-10 10 l\nh\n");
});

test("gradients whose stop-opacity fades emit a luminosity soft mask", async () => {
  const t = await forms(`<svg width=100 height=50><defs><linearGradient id=f x2=0 y2=1><stop offset=0 stop-color=#8884d8 stop-opacity=0.8 /><stop offset=1 stop-color=#8884d8 stop-opacity=0 /></linearGradient></defs><rect width=100 height=50 fill="url(#f)"/></svg>`);
  assert.match(t, /\/M0 gs\n[^]*\/Pattern cs \/P1 scn\n[^]*f \n\/MN gs\n/);
  assert.match(t, /\/Group<<\/S\/Transparency\/CS\/DeviceRGB>>[^]* cm\n\/S0 Do\n/);
});

test("CSS transform, transform-origin, coordinate lists and text-before-edge baseline", async () => {
  const t = await forms(`<svg width=200 height=100><rect x=10 y=10 width=20 height=20 style="transform:rotate(90deg);transform-origin:20px 20px"/><text x="50 70" y=40 dominant-baseline=text-before-edge>ab</text></svg>`);
  assert.match(t, /0\.000000 1\.000000 -1\.000000 0\.000000 40\.000000 0\.000000 cm/);
  assert.match(t, /1 0 0 -1 50 52 Tm\(ab\)Tj/);
});

test("markers draw at start, mid and end vertices with auto orientation", async () => {
  const t = await forms(`<svg width=200 height=100><defs><marker id=a viewBox="0 0 10 10" refX=10 refY=5 markerWidth=6 markerHeight=6 orient=auto-start-reverse><path d="M0 0L10 5L0 10z" fill=red /></marker></defs>
    <line x1=10 y1=50 x2=100 y2=50 stroke=black stroke-width=2 marker-start="url(#a)" marker-end="url(#a)"/></svg>`);
  // Start marker is reversed (-1.2 scale) at (10, 50); end marker points right (+1.2 scale) at (100, 50).
  assert.match(t, /-1\.200000 0\.000000 0\.000000 -1\.200000 22\.000000 56\.000000 cm\n[^]*1 0 0 rg\n0 0 m\n10 5 l/);
  assert.match(t, /1\.200000 0\.000000 0\.000000 1\.200000 88\.000000 44\.000000 cm\n[^]*1 0 0 rg\n0 0 m\n10 5 l/);
});

test("mask emits a luminosity soft mask and paint-order=stroke strokes before filling", async () => {
  const t = await forms(`<svg width=100 height=100><defs><mask id=m><rect width=100 height=100 fill=white /><circle cx=50 cy=50 r=20 fill=black /></mask></defs>
    <rect width=100 height=100 fill=purple mask="url(#m)"/><text x=5 y=50 fill=yellow stroke=black stroke-width=4 paint-order=stroke>Hi</text></svg>`);
  assert.match(t, /q\n\/M0 gs\n[^]*f \nQ\n/);
  assert.match(t, /1 Tr\n[^]*\(Hi\)Tj\n0 Tr\n[^]*\(Hi\)Tj/);
});

test("<image> inside SVG embeds data: SVG and PNG images", async () => {
  const t = await forms(`<svg width=200 height=100><image href="data:image/svg+xml;utf8,%3Csvg width='10' height='10'%3E%3Crect width='10' height='10' fill='red'/%3E%3C/svg%3E" x=10 y=10 width=80 height=80 />
    <image href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgaPgPAAIDAYAkYfWXAAAAAElFTkSuQmCC" x=110 y=10 width=80 height=80 /></svg>`);
  assert.match(t, /8\.000000 0\.000000 0\.000000 8\.000000 10\.000000 10\.000000 cm\n\/I1 Do/);
  assert.match(t, /80\.000000 0\.000000 0\.000000 -80\.000000 110\.000000 90\.000000 cm\n\/I2 Do/);
});

test("outer svg preserveAspectRatio handles alignment and slice clipping", async () => {
  const p = objects(await pdf(`<svg width=200 height=80 viewBox="0 0 100 100" preserveAspectRatio="xMinYMin meet"><rect width=100 height=100 fill=red/></svg>
    <svg width=200 height=80 viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice"><rect width=100 height=100 fill=blue/></svg>`, { tagged: false }));
  const page = Buffer.from(p[6].data).toString("latin1");
  assert.match(page, /12\.800000 0\.000000 0\.000000 -12\.800000 [^ ]+ [^ ]+ cm\/I0 Do/);
  assert.match(page, /re\nW n\n32\.000000 0\.000000 0\.000000 -32\.000000 [^ ]+ [^ ]+ cm\/I1 Do/);
});

test("vector-effect=non-scaling-stroke divides stroke width by viewBox and transform scale", async () => {
  const t = await forms(`<svg width=300 height=110 viewBox="0 0 30 11"><rect x=1 y=1 width=12 height=9 fill=none stroke=black stroke-width=1 vector-effect=non-scaling-stroke /></svg>`);
  assert.match(t, /\n\.1 w 0 J/);
  // Also when CSS or another SVG sets the size.
  const line = (size) => `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 30 30"><path d="M0 0h9" stroke="red" stroke-width="6" vector-effect="non-scaling-stroke"/></svg>`;
  const href = `data:image/svg+xml;base64,${Buffer.from(line('width="30" height="30"')).toString("base64")}`;
  for (const html of [line('style="width:90px"'), `<svg width=200 height=200 viewBox="0 0 100 100"><image href="${href}" width=45 height=45 /></svg>`]) assert.match(await forms(html), /\n2 w /);
});

test("a graphics state saved below 200 open elements is restored", async () => {
  // Found by the fuzzer: `<use>` may point at any element, and what no longer fits on the stack of open elements was never closed.
  const deep = `<div id="i">${"<x>".repeat(250)}<svg><g transform="scale(2)">a`;
  read(await pdf(deep, { tagged: false, displayHeaderFooter: true, footerTemplate: `<svg><use href="#i"></svg>` }));
  read(await pdf(`<svg id="i">${"<g>".repeat(250)}<g transform="scale(2)"><rect width="9" height="9"/></svg>`, { tagged: false }));
});
