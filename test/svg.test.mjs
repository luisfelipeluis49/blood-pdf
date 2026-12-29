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

test("lines without an area are not filled, which would show as hairlines", async () => {
  const fills = async (d) => (await forms(`<svg width=99 height=99 stroke=red><path d="${d}"/></svg>`)).match(/f \n/g)?.length ?? 0;
  for (const d of ["M0 0L30 30M30 0L0 30", "M0 0L30 30z", "m5 5 9 9"]) assert.equal(await fills(d), 0, d);
  for (const d of ["M0 0L30 30L0 30", "M0 0Q30 0 30 30", "M0 0L9 9M5 5h9v9"]) assert.equal(await fills(d), 1, d);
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

/** The letters of `<text>`s next to some paths: `[letter, x, y, angle]`, with the start of its baseline as Chromium's getStartPositionOfChar() gives it. */
const letters = async (content, warnings = []) => {
  const codes = [];
  const bytes = await pdf(`<svg width=200 height=200 font-family=Arial><path id=p d="M10 80 Q100 0 190 80"/><path id=l d="M20 100h100v50"/><path id=z d="M20 100h40v40h-40z"/>
    <path id=top d="M25 100a75 75 0 0 1 150 0"/><path id=bot d="M15 100a85 85 0 0 0 170 0"/><path id=e d=""/><circle id=c r=9 />${content}</svg>`, { tagged: false, compress: false, onWarning: (w) => codes.push(w.code) });
  assert.deepEqual(codes, warnings);
  const t = Buffer.from(bytes).toString("latin1");
  assert.equal(t.match(/^q$/gm)?.length, t.match(/^Q$/gm)?.length);
  return [...t.matchAll(/(\S+) (\S+) \S+ \S+ (\S+) (\S+) Tm\((.*)\)Tj/g)].map((m) => [m[5], +m[3], +m[4], (Math.atan2(m[2], m[1]) * 180) / Math.PI]);
};
const near = (found, expected) => {
  assert.equal(found.map((l) => l[0]).join(""), expected.map((l) => l[0]).join(""));
  found.forEach((l, i) => [0.2, 0.2, 1].forEach((d, k) => assert.ok(Math.abs(l[k + 1] - expected[i][k + 1]) <= d, `${l} instead of ${expected[i]}`)));
};

test("the letters of a textPath stand along the curve where Chromium puts them", async () => {
  near(await letters(`<text><textPath href="#p">Text along the curve</textPath></text>`), [
    ["T", 10.03, 79.9, -40.4], ["e", 17.43, 73.61, -38], ["x", 24.51, 68.09, -35.5], ["t", 30.98, 63.51, -33.6], [" ", 34.75, 61.01, -32], ["a", 38.46, 58.63, -29.7], ["l", 46.26, 54.25, -27.3],
    ["o", 49.37, 52.58, -24.7], ["n", 57.49, 48.84, -20.7], ["g", 65.81, 45.68, -16.5], [" ", 74.35, 43.23, -13.1], ["t", 78.7, 42.22, -10.7], ["h", 83.05, 41.32, -7.1], ["e", 91.9, 40.23, -2.1],
    [" ", 100.79, 39.98, 1.7], ["c", 105.25, 40.06, 5.2], ["u", 113.21, 40.77, 9.9], ["r", 121.98, 42.35, 13.6], ["v", 127.17, 43.57, 17], ["e", 134.8, 45.9, 21],
  ]);
  // A round stamp: the anchor counts all of the text, but not the space at its end.
  near(await letters(`<text font-size=18 text-anchor=middle><textPath href="#top" startOffset="50%">ROUND <tspan font-weight=bold>STAMP</tspan></textPath></text>`), [
    ["R", 41.27, 52.91, -46.3], ["O", 50.28, 43.41, -36], ["U", 61.73, 35.17, -25.6], ["N", 73.54, 29.52, -15.6], ["D", 86.13, 26.01, -5.7], [" ", 98.94, 24.97, 1.1],
    ["S", 103.95, 24.86, 7.6], ["T", 115.89, 26.5, 16.4], ["A", 126.55, 29.55, 25.6], ["M", 138.4, 35.14, 36.3], ["P", 150.46, 44.19, 46.7],
  ]);
  near((await letters(`<text font-size=14 text-anchor=middle letter-spacing=2><textPath href="#bot" startOffset="50%">\n Lisbon </textPath></text>`)).slice(0, 6), [
    ["L", 73.8, 180.98, 14.6], ["i", 83.26, 183.35, 9.6], ["s", 88.41, 184.3, 4.8], ["b", 97.21, 185.07, -1.4], ["o", 107, 184.82, -8], ["n", 116.72, 183.45, -14.6],
  ]);
});

test("what stands around and inside a textPath", async () => {
  const at = async (content) => (await letters(content)).map((l) => `${l[0]} ${l.slice(1).map((v) => +v.toFixed(1)).join(" ")}`);
  // `x` and `dy` count from the path; `y` and text before it don't. Text after it goes on where the path ends.
  assert.deepEqual(await at(`<text x=9 y=7 dy=-5><textPath xlink:href="#l">a</textPath></text>`), ["a 29 95 0"]);
  assert.deepEqual(await at(`<text x=9 y=7>a<textPath href="#l">b</textPath>c</text>`), ["a 9 7 0", "b 20 100 0", "c 120 150 0"]);
  assert.deepEqual(await at(`<text><textPath href="#l">a<tspan x=50 y=9>b</tspan></textPath></text>`), ["a 20 100 0", "b 70 100 0"]);
  // Two in one text, round a corner, and the line that closes a path.
  assert.deepEqual(await at(`<text><textPath href="#l">a</textPath><textPath href="#l" startOffset=110 dy=3>b</textPath></text>`), ["a 20 100 0", "b 120 110 90"]);
  assert.deepEqual(await at(`<text><textPath href="#z" startOffset="75%">a</textPath></text>`), ["a 20 140 -90"]);
  // Letters whose middle is before or after the path are left out.
  assert.deepEqual(await at(`<text><textPath href="#l" startOffset=-5>iii</textPath></text>`), ["i 18.6 100 0", "i 22.1 100 0"]);
  assert.deepEqual(await at(`<text><textPath href="#l" startOffset=147>iii</textPath></text>`), ["i 120 147 90"]);
  // Chromium draws nothing without a path to follow.
  for (const link of ['href="#no"', 'href="#c"', 'href="#e"', 'href="#"', ""]) assert.deepEqual(await at(`<text><textPath ${link}>a</textPath></text>`), []);
});

test("broken and hostile textPaths end soon and leave the graphics state balanced", async () => {
  for (const content of [
    `<text text-anchor=middle>a</textPath>b</textPath></text>`,
    `<text text-anchor=middle><textPath href="#l">a<tspan transform="rotate(9)">b</textPath>c</textPath></text>`,
    `<text text-anchor=end><textPath href="#l">a<textPath href="#l">b</textPath>c</textPath></text></textPath>`,
    `<g transform="scale(2)"><text text-anchor=end><textPath href="#l"/></text></g><text text-anchor=end>a</textPath></text>`,
  ]) await letters(content);
  const start = performance.now();
  await letters(`<path id=long d="M0 0t${"1 1 ".repeat(5000)}"></path><text font-size=1><textPath href="#long">${"x".repeat(20000)}</textPath></text>`, ["unsupported_svg"]);
  assert.ok(performance.now() - start < 5000);
});

test("what is too much to repeat is left out, small things after it are not", async () => {
  const t = await forms(`<svg width=99 height=99><defs><g id=big>${"<path d='M1 1h1'/>".repeat(400)}</g><rect id=small width=7 height=6 /></defs>${`<use href="#big"/>`.repeat(60)}<use href="#small"/></svg>`);
  assert.match(t, /\n7 0 l/);
});

test("a path or a list of points ends before a segment that isn't complete", async () => {
  const t = await forms(`<svg width=99 height=99 fill=none stroke=red><path d="M1 2L3 4L5"/><path d="M6 7h8v"/><polyline points="1,1 2,2 3"/><polygon points="4 4 5 5 6 7"/><polygon points="8"/></svg>`);
  assert.deepEqual(t.match(/\S+ \S+ [ml]\n|h\n/g).map((l) => l.trim()), ["1 2 m", "3 4 l", "6 7 m", "14 7 l", "1 1 m", "2 2 l", "4 4 m", "5 5 l", "6 7 l", "h"]);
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
  assert.match(t, /\/Group<<\/S\/Transparency\/CS\/DeviceRGB>>[^]*\/Pattern cs \/P2 scn\n-99999 -99999 199999 199999 re f\n/);
});

test("CSS transform, transform-origin, coordinate lists and text-before-edge baseline", async () => {
  const t = await forms(`<svg width=200 height=100><rect x=10 y=10 width=20 height=20 style="transform:rotate(90deg);transform-origin:20px 20px"/><text x="50 70" y=40 dominant-baseline=text-before-edge>ab</text></svg>`);
  assert.match(t, /0\.000000 1\.000000 -1\.000000 0\.000000 40\.000000 0\.000000 cm/);
  assert.match(t, /1 0 0 -1 50 52 Tm\(a\)Tj/);
  assert.match(t, /1 0 0 -1 70 52 Tm\(b\)Tj/);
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

test("gradients of an SVG repeat, lean to a focal point and keep the colour of stops that fade", async () => {
  const paint = async (attrs, stops = "<stop stop-color=red /><stop offset=1 stop-color=blue />", kind = "linear") =>
    forms(`<svg width=100 height=50><${kind}Gradient id=g ${attrs}>${stops}</${kind}Gradient><rect width=100 height=50 fill="url(#g)"/></svg>`);
  const colours = (t) => [...t.matchAll(/\/C0\[([\d. ]+)\]\/C1\[([\d. ]+)\]/g)].map((m) => `${m[1].trim()} > ${m[2].trim()}`);
  const red = "1 0 0 > 0 0 1", blue = "0 0 1 > 1 0 0";
  assert.deepEqual([...new Set(colours(await paint("x2=.25")))].filter((c) => c === red || c === blue), [red]);
  const again = colours(await paint("x2=.25 spreadMethod=repeat"));
  assert.ok(again.filter((c) => c === red).length >= 4 && !again.includes(blue));
  const back = colours(await paint("x2=.25 spreadMethod=reflect"));
  assert.ok(back.filter((c) => c === red).length >= 2 && back.filter((c) => c === blue).length >= 2);
  // A period is from 0 to 1, not from the first stop to the last.
  const inside = colours(await paint("x2=.25 spreadMethod=repeat", "<stop offset=.4 stop-color=red /><stop offset=.6 stop-color=blue />"));
  assert.ok(inside.includes("1 0 0 > 1 0 0") && inside.includes("0 0 1 > 0 0 1"));
  // The circles begin at the focal point, with the radius `fr`.
  assert.match(await paint("", undefined, "radial"), /\/Coords\[0 0 0\.0+ 0 0 1\.0+ \]/);
  assert.match(await paint("fx=.25", undefined, "radial"), /\/Coords\[0\.0+ 0\.0+ 0\.0+ 0\.50+ 0\.0+ 1\.0+ \]/);
  assert.match(await paint("fr=.25", undefined, "radial"), /\/Bounds\[0\.50+ \]/);
  // In CSS the first of these would stay red all the way.
  assert.ok(colours(await paint("", "<stop stop-color=red /><stop offset=1 stop-color=blue stop-opacity=0 />")).includes(red));
});
