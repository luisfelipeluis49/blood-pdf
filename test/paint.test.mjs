// Painting that the word positions of the documents in test/cases do not show: shadows, form fields, colours.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { objects, read } from "./read.mjs";
import { ttf } from "./font.mjs";

const stream = async (html, options) => Buffer.from(await pdf(html, { tagged: false, printBackground: true, compress: false, metadata: { creationDate: null }, ...options })).toString("latin1");

test("a double border with round corners has two lines on every side, also where one side differs", async () => {
  // How many outlines each fill has: a solid ring has two, a double one four.
  const outlines = async (css) => [...(await stream(`<div style="width:90px;height:50px;border-radius:20px;border:9px double;${css}">`)).matchAll(/((?:.* h\n|h\n)+)f\*/g)].map((m) => m[1].match(/h\n/g).length);
  assert.deepEqual(await outlines(""), [4]);
  assert.deepEqual(await outlines("border-top-color:red"), [4, 4, 4, 4]);
  assert.deepEqual(await outlines("border-top-style:solid"), [2, 4, 4, 4]);
  assert.deepEqual(await outlines("border-left-width:2px"), [4, 4, 4, 2]);
  assert.deepEqual(await outlines("border-top:0"), [4, 4, 4]);
  assert.deepEqual(await outlines("border-style:solid"), [2]);
});

test("inset shadows fill the padding box, as Bootstrap's striped tables use them", async () => {
  const out = await stream("<style>body{margin:0}td{padding:8px}tr:first-child td{box-shadow:inset 0 0 0 9999px rgba(0,0,0,.2)}</style><table><tr><td>one<tr><td>two</table>");
  // One translucent fill for the striped cell, clipped to it, and no clip for the cell without a shadow.
  assert.equal(out.match(/ gs\n/g).length, 1);
  assert.equal(out.match(/^W\*? n$/gm).length, 1);
});

test("the inner corners of an inset shadow are the outer ones less the border", async () => {
  const out = await stream('<body style="margin:0"><div style="width:100px;height:60px;border:4px solid #000;border-radius:10px;box-shadow:inset 0 0 0 3px red">');
  // Paths in 1/16 px: the padding box starts at 4 px with corners of 6 px, the shadow's edge at 7 px with corners of 3 px.
  const starts = [...out.matchAll(/^(\d+) (\d+) m /gm)].map((m) => [+m[1] / 16, +m[2] / 16]);
  const left = [...out.matchAll(/ (\d+) \d+ l \d+ \d+ \d+ \d+ \d+ \d+ c h$/gm)].map((m) => +m[1] / 16);
  assert.deepEqual([left[0], starts[0][0], left[1], starts[1][0]], [4, 10, 7, 10]);
});

test("password fields show a bullet for each character, never the text", async () => {
  const shown = async (html) => read(await pdf(html, { tagged: false })).pages[0].text.map((t) => t.s).join("");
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
  const { pages } = read(await pdf(html, { tagged: false, preferCSSPageSize: true }));
  const rect = /\/Rect\[([\d. ]+)\]/.exec(pages[0].dict)[1].split(" ").map(Number);
  assert.deepEqual([Math.round(rect[0] / 0.75), Math.round(pages[0].text[0].x / 0.75)], [100, 100]);
});

test("background-position handles three and four edge-offset values", async () => {
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM/////w8AH+4F+7C4l8kAAAAASUVORK5CYII=";
  const html = `<body style="margin:0"><div style="width:100px;height:100px;background:url(${PNG}) no-repeat right 10px bottom 20px / 20px 20px"></div><div style="width:100px;height:100px;background:url(${PNG}) no-repeat center bottom 15px / 20px 20px"></div>`;
  const { pages } = read(await pdf(html, { tagged: false, width: 400, height: 400, printBackground: true }));
  assert.deepEqual(pages[0].images.map((im) => [im.x, im.y]), [[52.5, 240], [30, 161.25]]);
});

/** A box 200 x 100 px in the corner of a page of 400 x 400 px. */
const box = (css, options) => stream(`<body style="margin:0"><div style="width:200px;height:100px;${css}">`, { width: 400, height: 400, tagged: false, ...options });
/** The shadings of a file: how they go on outside, where they end, and for each piece where it starts, its first and its last colour. */
const shadings = (out) => [...out.matchAll(/ShadingType (\d)\/Coords\[([^\]]*)\]\/Extend\[(\w+) +(\w+) *\][^]*?\/Functions\[([^]*?)\]\/Bounds\[([^\]]*)\]/g)].map(([, type, coords, before, after, functions, bounds]) => {
  const at = coords.trim().split(" ").map(Number);
  const [from, to] = type === "2" ? [at[0], at[2]] : [at[2], at[5]];
  const starts = [0, ...bounds.split(" ").filter(Boolean).map(Number)].map((b) => Math.round((from + b * (to - from)) * 1000) / 1000);
  return { extend: `${before} ${after}`, end: Math.round(to * 1000) / 1000, pieces: [...functions.matchAll(/C0\[([^\]]*) \]\/C1\[([^\]]*) \]/g)].map((c, k) => [starts[k], c[1], c[2]]) };
});
/** The size and place a gradient has: the matrices before it is painted, in px. */
const places = (out) => [...out.matchAll(/^([\d. -]+) cm\n(?:\/G\d+ gs )?\/S\d+ Do$/gm)].map((m) => m[1].split(" ").map((v) => Math.round(v / 1.6) / 10));

test("radial gradients have a place, a shape and a size", async () => {
  const place = async (css) => places(await box(`background:radial-gradient(${css},#fff,#08f)`))[0];
  // To the farthest corner: an ellipse with the proportions of the farthest sides. The page is 400 px high.
  assert.deepEqual(await place("at 0 0"), [282.8, 0, 0, 141.4, 0, 400]);
  assert.deepEqual(await place("ellipse at center"), [141.4, 0, 0, 70.7, 100, 350]);
  assert.deepEqual(await place("circle"), [111.8, 0, 0, 111.8, 100, 350]);
  assert.deepEqual(await place("20px 10px"), [20, 0, 0, 10, 100, 350]);
  assert.deepEqual(await place("30px at right 40px bottom 10px"), [30, 0, 0, 30, 160, 310]);
  assert.deepEqual(await place("50% 25% at 25% 75%"), [100, 0, 0, 25, 50, 325]);
  assert.deepEqual(await place("closest-side at 30px 20px"), [30, 0, 0, 20, 30, 380]);
  assert.deepEqual(await place("farthest-side at 30px 20px"), [170, 0, 0, 80, 30, 380]);
  assert.deepEqual(await place("closest-corner at 30px 20px"), [42.4, 0, 0, 28.3, 30, 380]);
  assert.deepEqual(await place("circle closest-side at 30px 20px"), [20, 0, 0, 20, 30, 380]);
  assert.deepEqual(await place("circle at top"), [141.4, 0, 0, 141.4, 100, 400]);
  assert.deepEqual(shadings(await box("background:radial-gradient(20px 10px,red 50%,blue 50%)"))[0].pieces, [[0, "1 0 0", "1 0 0"], [0.5, "0 0 1", "0 0 1"]]);
  // Stops in px go along the horizontal radius.
  assert.deepEqual(shadings(await box("background:radial-gradient(circle 50px,red 10px,blue 20px)")), [{ extend: "true true", end: 0.4, pieces: [[0, "1 0 0", "1 0 0"], [0.2, "1 0 0", "0 0 1"]] }]);
});

test("repeating linear and radial gradients repeat their stops across the box", async () => {
  // A period of the linear one is painted again and again, 10 px further each time. It reaches under the next one.
  const linear = await box("background:repeating-linear-gradient(90deg,#f00,#f00 5px,#00f 5px,#00f 10px)");
  assert.deepEqual(shadings(linear)[0], { extend: "false false", end: 0.066, pieces: [[0, "1 0 0", "1 0 0"], [0.025, "0 0 1", "0 0 1"], [0.05, "0 0 1", "0 0 1"]] });
  assert.ok(linear.match(/^1 0 0 1 0\.050000 0 cm\n\/S0 sh$/gm).length >= 19);
  // It starts before the box when its first stop is inside.
  assert.match(await box("background:repeating-linear-gradient(90deg,#f00 30px,#00f 50px)"), /stream\n1 0 0 1 -0\.200000 0 cm\n\/S0 sh\n1 0 0 1 0\.100000 0 cm\n/);
  const [radial] = shadings(await box("background:repeating-radial-gradient(#f00 0%,#f00 10%,#00f 10%,#00f 20%)"));
  assert.deepEqual(radial.pieces.slice(0, 4), [[0, "1 0 0", "1 0 0"], [0.1, "0 0 1", "0 0 1"], [0.2, "1 0 0", "1 0 0"], [0.3, "0 0 1", "0 0 1"]]);
  assert.ok(radial.pieces.at(-1)[0] >= 1);
});

test("gradients keep stop positions inside the box and fade to transparent through a soft mask", async () => {
  const out = await box("background:linear-gradient(90deg,#000 30%,transparent 40%)");
  const [colour, opacity] = shadings(out);
  assert.deepEqual(colour, { extend: "true true", end: 0.4, pieces: [[0.3, "0 0 0", "0 0 0"]] });
  assert.deepEqual(opacity, { extend: "true true", end: 0.4, pieces: [[0.3, "1 1 1", "0 0 0"]] });
  assert.match(out, /\/G1 gs \/S0 Do/);
  assert.match(out, /\/G1<<\/SMask<<\/S\/Luminosity\/G \d+ 0 R>>>>/);
  // Chromium mixes premultiplied: red fading to transparent stays red while it fades, it does not pass through black.
  const [red] = shadings(await box("background:linear-gradient(90deg,red,transparent)"));
  assert.deepEqual(red.pieces, [[0, "1 0 0", "1 0 0"]]);
  // Half-way from a faint red to an opaque blue most of the colour is blue.
  const [mixed] = shadings(await box("background:linear-gradient(90deg,rgba(255,0,0,.2),blue)"));
  const middle = mixed.pieces.find((p) => p[0] === 0.5);
  assert.deepEqual(middle.slice(1)[0].split(" ").map((v) => Math.round(v * 6)), [1, 0, 5]);
});

test("gradients with one opacity, or with hard edges to transparent, need no soft mask", async () => {
  const even = await box("background:linear-gradient(90deg,rgba(255,0,0,.4),rgba(0,0,255,.4))");
  assert.match(even, /\/A102 gs\n[\d. -]+ cm\n\/S0 Do/);
  // What is clear is left out: a shading for each part that is not.
  const parts = await box("background:linear-gradient(90deg,red 25%,transparent 0 75%,blue 0)");
  assert.deepEqual(shadings(parts).map((s) => [s.extend, s.pieces.map((p) => p[1])]), [["true false", ["1 0 0"]], ["false true", ["0 0 1"]]]);
  for (const out of [even, parts, await box("background:linear-gradient(90deg,red 50%,blue 50%)")]) assert.doesNotMatch(out, /SMask|\/Group/);
});

test("currentColor in a gradient is the colour of each element", async () => {
  const css = "<style>body{margin:0}p{margin:0;height:20px;background:linear-gradient(90deg,currentColor,blue)}</style>";
  const out = await stream(`${css}<p style="color:red"><p style="color:lime"><p style="color:rgba(255,0,0,.4)">`, { width: 400, height: 400, tagged: false, onWarning: assert.fail });
  assert.deepEqual(shadings(out).slice(0, 2).map((s) => s.pieces), [[[0, "1 0 0", "0 0 1"]], [[0, "0 1 0", "0 0 1"]]]);
  // A colour that is half-transparent takes a soft mask, which the opaque ones don't need.
  assert.equal(out.match(/\/SMask<</g).length, 1);
});

test("a hint moves the middle between two colours, in the steps that Chromium takes", async () => {
  const pieces = async (stops) => shadings(await box(`background:linear-gradient(90deg,${stops})`, { onWarning: assert.fail }))[0].pieces.filter((p) => p[0] >= 0);
  const [early, late] = [await pieces("red,20%,blue"), await pieces("red,80%,blue")];
  assert.deepEqual(early.map((p) => p[0]), [0, 0.067, 0.133, 0.2, 0.262, 0.323, 0.385, 0.446, 0.508, 0.569]);
  assert.deepEqual(late.map((p) => p[0]), [0, 0.431, 0.492, 0.554, 0.615, 0.677, 0.738, 0.8, 0.867, 0.933]);
  // The share of red at these places in Chromium's PDF.
  const near = (found, expected) => found.forEach((p, k) => assert.ok(Math.abs(+p[1].split(" ")[0] - expected[k]) < 0.004, `${p} ${expected[k]}`));
  near(early, [1, 0.6885, 0.5801, 0.5, 0.4388, 0.3853, 0.3374, 0.2936, 0.2532, 0.2155]);
  near(late, [1, 0.9269, 0.8893, 0.8405, 0.7787, 0.7024, 0.6101, 0.5, 0.3589, 0.1929]);
  assert.deepEqual((await pieces("red,0%,blue")).at(-1).slice(1), ["0 0 1", "0 0 1"]);
});

/** Parses Type 6 Coons patch records `[c0, c1, ang0Deg, ang1Deg]` from a conic gradient PDF. */
const conicPatches = async (css) => {
  const objs = objects(await pdf(`<body style="margin:0"><div style="width:200px;height:100px;${css}">`, { tagged: false, printBackground: true, compress: false, width: 200, height: 200 }));
  const sh = objs.find((o) => o && /\/ShadingType 6/.test(o.dict));
  assert.ok(sh, "expected /ShadingType 6");
  const buf = Buffer.from(sh.data);
  const out = [];
  const dec = (off) => (buf.readUInt32BE(off) / 4294967295) * 2000000 - 1000000;
  const ang = (x, y) => (Math.round((Math.atan2(x, y) * 180) / Math.PI) + 360) % 360;
  for (let off = 0; off + 109 <= buf.length; off += 109) {
    assert.equal(buf[off], 0);
    const x0 = dec(off + 1 + 3 * 8), y0 = dec(off + 1 + 3 * 8 + 4);
    const x1 = dec(off + 1 + 6 * 8), y1 = dec(off + 1 + 6 * 8 + 4);
    const rgb = (p) => [buf[p], buf[p + 1], buf[p + 2]];
    out.push([rgb(off + 97), rgb(off + 103), ang(x0, y0), ang(x1, y1)]);
  }
  return out;
};

test("conic gradients use smooth PDF Type 6 Coons patch mesh shading", async () => {
  const out = await box("background:conic-gradient(red 33%,blue 0 66%,green 0)");
  assert.match(out, /\/ShadingType 6\/ColorSpace\/DeviceRGB\/BitsPerFlag 8\/BitsPerCoordinate 32\/BitsPerComponent 8/);
  assert.deepEqual(places(out), [[0.1, 0, 0, 0.1, 100, 350]]);
  assert.deepEqual(places(await box("background:conic-gradient(from 45deg at 25% 25%,red,blue)")), [[0.1, 0, 0, 0.1, 50, 375]]);
  const stops = await conicPatches("background:conic-gradient(red 33%,blue 0 66%,green 0)");
  assert.deepEqual(stops[0][0], [255, 0, 0]);
  assert.equal(stops[0][2], 0);
  assert.ok(stops.some((p) => p[0][2] === 255 && p[0][0] === 0));
  assert.ok(stops.some((p) => p[0][1] === 128 && p[0][0] === 0));
  assert.equal((await conicPatches("background:conic-gradient(from 45deg,red 50%,blue 0)"))[0][2], 45);
  // Transparent sectors are omitted, half-transparent ones fade together inside a transparency group.
  const gapped = await conicPatches("background:conic-gradient(red 90deg,transparent 0 270deg,blue 0)");
  assert.deepEqual(gapped.map((p) => p[0]), [[255, 0, 0], [0, 0, 255]]);
  assert.match(await box("background:conic-gradient(rgba(255,0,0,.4) 50%,rgba(0,0,255,.4) 0)"), /\/A102 gs\n[^]*\/Group<<\/S\/Transparency[^>]*>>\/Resources<<\/Shading<<\/S0 \d+ 0 R>>>>/);
  // A smooth one takes only 4 Coons patches instead of 200+ flat polygons; a repeating one repeats cleanly.
  const smooth = await conicPatches("background:conic-gradient(red,blue)");
  assert.equal(smooth.length, 4);
  assert.deepEqual([smooth[0][0], smooth.at(-1)[1]], [[255, 0, 0], [0, 0, 255]]);
  assert.deepEqual((await conicPatches("background:repeating-conic-gradient(red 0 25%,blue 0 50%)")).map((p) => [p[0], p[2]]), [
    [[255, 0, 0], 0], [[0, 0, 255], 90], [[255, 0, 0], 180], [[0, 0, 255], 270],
  ]);
});

const PNG = "url(data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM/////w8AH+4F+7C4l8kAAAAASUVORK5CYII=)";
/** The size of each tiling pattern in px. */
const tiles = (out) => [...out.matchAll(/\/TilingType 1[^]*?\/XStep ([\d.]+) \/YStep ([\d.]+) /g)].map((m) => [m[1] / 16, m[2] / 16]);

test("gradients and images repeat as one tiling pattern", async () => {
  const GRAPH = "linear-gradient(#888 1px,transparent 1px)";
  const out = await box(`background:${GRAPH} 5px 10px/20px 30px`);
  assert.deepEqual(tiles(out), [[20, 30]]);
  // One tile starts at the given place, or a whole number of tiles before.
  assert.match(out, /^0 4800 3200 1600 re\nW n\n1 0 0 1 -240 4800 cm\/S0 Do$/m);
  assert.deepEqual(tiles(await box(`background-image:${GRAPH};background-size:7.3px`)), [[7.296875, 100]]);
  assert.deepEqual(tiles(await box(`background:${PNG} 0 0/5px 5px`)), [[5, 5]]);
  // The same tiles elsewhere are the same pattern.
  const two = await stream(`<style>p{height:50px;background:${GRAPH} 0 0/9px 9px}</style><p>a<p>b`, { tagged: false });
  assert.equal(tiles(two).length, 1);
  assert.equal(two.match(/ cm\/S0 Do$/gm).length, 2);
  // Without repetition, or when one tile fills the box, there is none.
  for (const css of [`${GRAPH} 0 0/20px 30px no-repeat`, `${GRAPH} 0 0/100% 100%`, GRAPH, `${GRAPH} 0 0/cover`, `${PNG} 0 0/20px 20px`]) assert.deepEqual(tiles(await box(`background:${css}`)), [], css);
  const once = await box(`background:${GRAPH} right bottom/20px 30px no-repeat`);
  assert.match(once, /^2880 4800 320 480 re\nW n$/m);
  // In one direction the tiles cover a strip.
  assert.match(await box(`background:${GRAPH} center/20px 30px repeat-x`), /^0 5360 3200 480 re\nW n\n1 0 0 1 -160 5360 cm\/S0 Do$/m);
});

/** What a page paints, from the bottom up: the clip or filled box in px from the top left corner, and what is in it. */
const painted = (out) => [...out.matchAll(/^(-?\d+) (-?\d+) (\d+) (\d+) re\n(?:f|W n\n(?:q )?([^]*?) cm\s*\/([A-Z])\d+ Do)/gm)]
  .map(([, x, y, w, h, , kind]) => [kind ?? "fill", x / 16, 400 - y / 16 - h / 16, w / 16, h / 16]);

test("background layers are painted from the last to the first, each with its own size and place", async () => {
  const LOGO = `${PNG} 0 0/40px no-repeat`;
  const two = await box(`background:${LOGO},linear-gradient(#ff0,#0ff)`, { onWarning: assert.fail });
  assert.deepEqual(painted(two), [["S", 0, 0, 200, 100], ["I", 0, 0, 40, 40]]);
  // The colour is under all of them, `none` is a layer that shows nothing.
  assert.deepEqual(painted(await box(`background:${LOGO},none,${PNG} right bottom/20px no-repeat,#ffa`)), [["fill", 0, 0, 200, 100], ["I", 180, 80, 20, 20], ["I", 0, 0, 40, 40]]);
  // Shorter lists start again, what is left of longer ones is not used.
  const four = `background-image:${PNG},${PNG},${PNG},${PNG};background-repeat:no-repeat;background-size:10px,20px;background-position:0 0,50px 0,100px 0`;
  assert.deepEqual(painted(await box(four)), [["I", 0, 0, 20, 20], ["I", 100, 0, 10, 10], ["I", 50, 0, 20, 20], ["I", 0, 0, 10, 10]]);
  assert.deepEqual(painted(await box(`background-image:${PNG};background-repeat:no-repeat;background-size:10px,20px,30px`)), [["I", 0, 0, 10, 10]]);
  // A later declaration replaces all layers.
  assert.deepEqual(painted(await box(`background:${LOGO},${LOGO},red;background:${LOGO}`)), [["I", 0, 0, 40, 40]]);
  assert.deepEqual(painted(await box(`background:${LOGO},${LOGO},red;background:none`)), []);
});

test("graph paper is two gradients as tiles, one for each direction", async () => {
  const LINE = "#888 1px,transparent 1px";
  const out = await box(`background-image:linear-gradient(${LINE}),linear-gradient(90deg,${LINE});background-size:20px 20px`, { onWarning: assert.fail });
  assert.deepEqual(tiles(out), [[20, 20], [20, 20]]);
  assert.deepEqual(painted(out), [["S", 0, 0, 200, 100], ["S", 0, 0, 200, 100]]);
});

test("background-clip and background-origin choose the border, padding or content box", async () => {
  const sees = async (css) => painted(await box(`box-sizing:border-box;border:10px solid transparent;padding:5px;${css}`, { onWarning: assert.fail }));
  const [BORDER, PADDING, CONTENT] = [[0, 0, 200, 100], [10, 10, 180, 80], [15, 15, 170, 70]];
  for (const [name, at] of [["border-box", BORDER], ["padding-box", PADDING], ["content-box", CONTENT]]) {
    assert.deepEqual(await sees(`background:red;background-clip:${name}`), [["fill", ...at]]);
    assert.deepEqual(await sees(`background:linear-gradient(red,blue);background-clip:${name}`), [["S", ...at]]);
    assert.deepEqual(await sees(`background:${PNG} no-repeat 0 0/20px;background-origin:${name}`), [["I", at[0], at[1], 20, 20]]);
    // One box in the shorthand is for both.
    assert.deepEqual(await sees(`background:${PNG} no-repeat 0 0/100% 100% ${name}`), [["I", ...at]]);
  }
  assert.deepEqual(await sees(`background:${PNG} no-repeat 0 0/20px content-box border-box`), [["I", 15, 15, 20, 20]]);
  // A border of a gradient: each layer has its own box, and the colour that of the last.
  assert.deepEqual(await sees("background:linear-gradient(#fff,#fff) padding-box,linear-gradient(red,blue) border-box"), [["S", ...BORDER], ["S", ...PADDING]]);
  assert.deepEqual(await sees("background:linear-gradient(#fff,#fff) border-box,content-box red"), [["fill", ...CONTENT], ["S", ...BORDER]]);
});

test("background-clip leaves out the half of a collapsed border that lies in the cell", async () => {
  const cell = (css) => stream(`<style>body{margin:0}table{border-collapse:collapse}td{border:8px solid transparent;padding:6px;background:red;${css}}</style><table><tr><td><div style="width:50px;height:20px">`, { width: 400, height: 400, tagged: false });
  assert.deepEqual(painted(await cell("")), [["fill", 4, 4, 70, 40]]);
  assert.deepEqual(painted(await cell("background-clip:padding-box")), [["fill", 8, 8, 62, 32]]);
  assert.deepEqual(painted(await cell("background-clip:content-box")), [["fill", 14, 14, 50, 20]]);
});

test("image-set() takes the image that Chromium prints, in the size its resolution gives", async () => {
  const file = PNG.slice(4, -1);
  // The picture is 2 px wide.
  const width = async (set) => painted(await box(`background:${set} no-repeat`, { onWarning: assert.fail })).map((p) => p[3]);
  assert.deepEqual(await width(`image-set(${PNG} 1x,${PNG} 2x)`), [2]);
  assert.deepEqual(await width(`image-set(${PNG} 2x,${PNG} 1x)`), [2]);
  assert.deepEqual(await width(`image-set(${PNG} 2x)`), [1]);
  assert.deepEqual(await width(`image-set('${file}' 192dpi)`), [1]);
  assert.deepEqual(await width(`-webkit-image-set(${PNG} 1x)`), [2]);
  // What can't be read goes first in such lists.
  assert.deepEqual(await width(`image-set('a.avif' type('image/avif'),'${file}' type('image/png'))`), [2]);
  assert.deepEqual(painted(await box(`background:image-set(${PNG} 1x) 0 0/40px no-repeat,red`)), [["fill", 0, 0, 200, 100], ["I", 0, 0, 40, 40]]);
});

test("many small tiles stay small, and too small ones are left out", async () => {
  const page = "height:1122px;width:794px;background:";
  for (const css of ["linear-gradient(red 50%,transparent 50%)", "radial-gradient(#000 1px,transparent 2px)", "conic-gradient(#000 25%,#fff 0 50%,#000 0 75%,#fff 0)"]) {
    const bytes = await pdf(`<body style="margin:0"><div style="${page}${css} 0 0/5px 5px">`, { printBackground: true, tagged: false, compress: false, format: "A4" });
    assert.ok(bytes.length < 10000, `${css}: ${bytes.length}`);
  }
  for (const [size, tile] of [["0", []], ["0 0", []], ["0.01px 0.01px", []], ["0.1px 0.1px", [[1, 1]]], ["1px 1px", [[1, 1]]]]) {
    assert.deepEqual(tiles(await box(`height:99999px;background:linear-gradient(red,blue) 0 0/${size}`)), tile, size);
  }
});

test("an SVG with only a viewBox is as large as the background allows, one without is not", async () => {
  const drawn = async (attributes) => {
    const svg = encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><path d="M0 0h20v10z"/></svg>`);
    const m = /([\d.]+) 0\.000000 0\.000000 -([\d.]+) ([\d.-]+) ([\d.-]+) cm\/I0 Do/.exec(await box(`background:url('data:image/svg+xml,${svg}') no-repeat center`.replaceAll('"', "&quot;")));
    return [m[3] / 16, (m[4] / 16) % 400];
  };
  assert.deepEqual(await drawn('viewBox="0 0 20 10"'), [0, 0]);
  assert.deepEqual(await drawn('viewBox="0 0 10 10"'), [50, 0]);
  assert.deepEqual(await drawn('width="20" height="10" viewBox="0 0 20 10"'), [90, 355]);
});

test("rows and row groups of a table show gradients behind all of their cells", async () => {
  const table = (css, rows) => stream(`<style>body{margin:0}table{border-collapse:collapse;width:200px}td,th{padding:0;height:20px}${css}{background:linear-gradient(90deg,red,blue)}</style><table>${rows}</table>`, { width: 400, height: 400, tagged: false });
  const row = "<tr><td>a<td>b";
  assert.deepEqual(places(await table("tr", row + row)).map((m) => [m[0], m[4], m[5]]), [[200, 0, 390], [200, 0, 370]]);
  assert.equal(places(await table("tr", "<tr><td style='border:1px dotted red'>a<td>b")).length, 1);
  // A group is one area, of which each row shows its part.
  const down = (css, rows) => table(`tbody{background:linear-gradient(red,blue)}${css}i`, rows);
  const top = (out) => places(out).map((m) => [m[1], m[5]]);
  assert.deepEqual(top(await down("", row + row + row)), [[-60, 400], [-60, 400], [-60, 400]]);
  // Gaps and missing cells stay empty, and a cell over two rows shows both parts at once.
  const area = (out) => [...out.matchAll(/^([\d ]+) re\nW n\n(?=[-\d. ]+ cm\n\/S)/gm)].map((m) => m[1].split(" ").map((v) => v / 16));
  assert.deepEqual(area(await down("table{border-collapse:separate;border-spacing:10px}", `<tr><td>a<tr><td>b<td>c`)).map((r) => r[1]), [370, 340, 340]);
  assert.deepEqual(area(await down("", `<tr><td rowspan=2>a<td>b<tr><td>c`)).map((r) => [r[1], r[3]]), [[360, 40], [380, 20], [360, 20]]);
  // It goes on over pages, without the space at their ends and what repeats at their top.
  const pages = await down("td,th{height:90px!important}tr{break-inside:avoid}", `<thead><tr><th>h<tbody>${"<tr><td>a".repeat(4)}`);
  assert.deepEqual(top(pages), [[-360, 310], [-360, 310], [-360, 310], [-360, 580]]);
});

test("background-attachment: fixed counts from the sheet, on each page anew", async () => {
  const page = async (html, more) => places(await stream(`<style>body{margin:0}div{width:100px;height:300px;background:linear-gradient(red,blue)}.f{background-attachment:fixed}</style>${html}`, { width: 400, height: 400, tagged: false, margin: { top: 50, right: 0, bottom: 50, left: 20 }, ...more })).map((m) => [m[1], m[4], m[5]]);
  // Like Chromium, it rounds the content to 302 px, from 49 px above the lower edge to 49 px below the upper one.
  assert.deepEqual(await page("<div class=f>"), [[-400, 180, 351]]);
  assert.deepEqual(await page("<div class=f style='height:500px'>"), [[-400, 180, 351], [-400, 180, 351]]);
  assert.deepEqual(await page("<div style='background:linear-gradient(red,blue) 0 0/50px 100px no-repeat fixed'>"), [[-100, 5, 351]]);
  assert.deepEqual(await page("<div class=f>", { scale: 0.5 }), [[-800, 360, 702]]);
  // A later value wins, and what is in a transform moves with it.
  const scrolls = [[-300, 50, 302]];
  assert.deepEqual(await page("<div style='background-attachment:scroll' class=f>"), scrolls);
  assert.deepEqual(await page("<div class=f style='background:linear-gradient(red,blue)'>"), scrolls);
  assert.deepEqual(await page("<div class=f style='transform:rotate(1deg)'>"), scrolls);
  assert.deepEqual((await page("<style>body{background:linear-gradient(red,blue) fixed}</style>"))[0][2], 302);
});

test("a fixed background and elliptical corners don't change each other", async () => {
  const out = (css) => stream(`<body style="margin:0"><div style="width:200px;height:100px;background:linear-gradient(red,blue);${css}">`, { width: 400, height: 400, tagged: false });
  const place = async (css) => places(await out(css))[0], curves = async (css) => (await out(css)).match(/ c(?: |$)/gm)?.length ?? 0;
  const [scrolls, fixed] = [await place(""), await place("background-attachment:fixed")];
  assert.notDeepEqual(scrolls, fixed);
  assert.deepEqual(await place("border-radius:60px/20px"), scrolls);
  assert.deepEqual(await place("border-radius:60px/20px;background-attachment:fixed"), fixed);
  assert.equal(await curves("background-attachment:fixed"), 0);
  assert.equal(await curves("border-radius:60px/20px;background-attachment:fixed"), 4);
});

test("round corners in percent are ellipses, and never larger than the box", async () => {
  const path = async (css) => [.../^(\d+ \d+) m ([^]*?) h$/m.exec(await box(css))].slice(1).join(" ").split(/ [lc] ?/).map((s) => s.split(" ").slice(-2).map((v) => v / 16 % 300));
  // From the middle of the lower side around: each corner ends in the middle of a side.
  const middles = [[100, 0], [200, 50], [100, 100], [0, 50]];
  const ellipse = await path("background:red;border-radius:50%");
  for (const m of middles) assert.ok(ellipse.some((p) => p[0] === m[0] && p[1] === m[1]), `${m} in ${JSON.stringify(ellipse)}`);
  const pill = await path("background:red;border-radius:999px");
  for (const m of [[50, 0], [150, 0], [200, 50], [0, 50]]) assert.ok(pill.some((p) => p[0] === m[0] && p[1] === m[1]), `${m} in ${JSON.stringify(pill)}`);
});

test("border-radius with a slash has vertical radii of its own", async () => {
  // Where the straight sides end, clockwise around the box of 200 by 100 from its upper left corner, y upwards.
  const ends = async (css) => {
    const path = /^(\d+ \d+) m ([^]*?) h$/m.exec(await box(`background:red;${css}`));
    return `${path[1]} m ${path[2]}`.match(/\d+ \d+ (?=[ml])/g).slice(0, 8).map((p) => p.split(" ").slice(0, 2).map((v) => Math.round(v / 16 % 300)).join());
  };
  const wide = ["60,100", "140,100", "200,20", "60,0", "0,80"];
  const seen = async (css, points) => { const all = await ends(css); for (const p of points) assert.ok(all.includes(p), `${css}: ${p} in ${all.join(" ")}`); };
  await seen("border-radius:60px / 20px", wide);
  await seen("border-radius:30% / 20%", wide);
  await seen("font-size:20px;--r:3em/1em;border-radius:var(--r)", wide);
  await seen("border-radius:60px 10px / 20px 40px", ["60,100", "190,100", "200,20", "10,0", "0,80"]);
  // Too much for the box in one direction makes all of them smaller, as in browsers.
  await seen("border-radius:120px / 24px", ["100,100", "200,20"]);
  await seen("border-radius:60px / 0", ["200,0", "0,100"]);
  const same = async (a, b) => assert.equal(await box(`background:red;${a}`), await box(`background:red;${b}`));
  await same("border-radius:60px / 20px;border-radius:20px", "border-radius:20px");
  await same("border-radius:60px / 20px;border-top-left-radius:0", "border-radius:0 60px 60px 60px / 9px 20px 20px 20px");
  const inner = async (css) => (await stream(`<div style="border-radius:60px / 20px"><p style="width:200px;height:100px;background:red;border-radius:${css}">`)).match(/^[^\n]* h$/m)[0];
  assert.equal(await inner("inherit"), await inner("60px / 20px"));
});

const CLIPPED = "background-image:linear-gradient(to right,#ec4899,#8b5cf6);-webkit-background-clip:text;background-clip:text;color:transparent";
/** What is painted through text or its lines: the clip, then the path of the box, for each shading. */
const through = (out) => [...out.matchAll(/^q\n(?:(?!^[qQ]$)[^])*?^(ET|W n)\nq\n([\d. -]+ re)\nW n\n(?:\/A255 gs\n)?[\d. -]+ cm\n\/S\d+ Do\nQ\nQ$/gm)].map((m) => [m[1], m[2], [...m[0].matchAll(/\(([^)]*)\)Tj/g)].map((t) => t[1]).join("")]);

test("background-clip: text shows a gradient through the letters, which stay text", async () => {
  const h1 = (inner, css = "") => `<body style="margin:0"><h1 style="margin:0;width:300px;height:40px;${CLIPPED};${css}">${inner}</h1>`;
  const page = (html, more) => stream(html, { width: 400, height: 400, tagged: false, onWarning: assert.fail, ...more });
  const box = "0 5760 4800 640 re";
  const out = await page(h1("Report 2026"));
  assert.match(out, /^7 Tr$/m);
  assert.deepEqual(through(out), [["ET", box, "Report 2026"]]);
  assert.equal(out.match(/^\/S0 Do$/gm).length, 1);
  // In a tagged file the heading's marked content holds it, once.
  const tagged = await page(h1("Report 2026"), { tagged: true });
  assert.match(tagged, /\/H1<<\/MCID \d+>>BDC\n(?:(?!EMC)[^])*7 Tr(?:(?!EMC)[^])*\(Report 2026\)Tj(?:(?!EMC)[^])* Do\n/);
  assert.equal(tagged.match(/Report 2026/g).length, 1);
  // Each piece shows its part of the same gradient. Opaque text and spaces, which would not clip, are drawn as usual.
  const pieces = await page(h1('a <i>b</i> <b style="color:#0a0">c</b> <u>&nbsp;</u>d'));
  assert.deepEqual(through(pieces), [["ET", box, "a "], ["ET", box, "b"], ["ET", box, "d"]]);
  assert.equal(pieces.match(/^\/S0 Do$/gm).length, 3);
  assert.match(pieces, /^0 \.667 0 rg\n[\d ]+Td\(c\)Tj$/m);
  // Lines show the gradient, too, but not in a colour of their own.
  assert.deepEqual(through(await page(h1("line", "text-decoration:underline"))).map((t) => t[0]), ["ET", "W n"]);
  const dotted = await page(h1("line", "text-decoration:underline dotted #0a0"));
  assert.equal(through(dotted).length, 1);
  assert.match(dotted, /^0 \.667 0 RG$/m);
  // Without backgrounds nothing is left to see, as in Chromium.
  assert.doesNotMatch(await page(h1("Report"), { printBackground: false }), /7 Tr| Do$/m);
});

test("gradient text in a font of the document stays a clip, also where its bold is made up", async () => {
  const html = `<style>@font-face{font-family:Box;src:url(box.ttf)}h1{font-family:Box;${CLIPPED}}</style><h1>ab ba</h1><p style="font:bold 20px Box">ab`;
  const options = { assets: { "box.ttf": ttf({ widths: { " ": 250, a: 400, b: 600 } }) }, tagged: false, onWarning: assert.fail };
  const out = await stream(html, options);
  assert.match(out, /^7 Tr\n(?:(?! ?[02] Tr\n)[^])* Do\nQ\nQ\n[^]* 2 Tr\n/m);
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

test("the background shorthand sets and resets background-clip", async () => {
  const sees = async (css) => {
    const warnings = [];
    const out = await stream(`<h1 style="color:transparent;${css}">a</h1>`, { tagged: false, onWarning: (w) => warnings.push(w.code) });
    return [/7 Tr/.test(out), ...warnings];
  };
  assert.deepEqual(await sees("background:linear-gradient(red,blue) text"), [true]);
  assert.deepEqual(await sees("background:linear-gradient(red,blue);-webkit-background-clip:text"), [true]);
  assert.deepEqual(await sees("background-clip:text;background:linear-gradient(red,blue)"), [false]);
  assert.deepEqual(await sees("background-clip:border-box;background-image:linear-gradient(red,blue)"), [false]);
  for (const v of ["initial", "inherit", "unset", "border-box", "content-box", "padding-box"]) assert.deepEqual(await sees(`background:red;background-clip:${v}`), [false]);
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
    "translate(25%,50%) scale(.5,2) translateY(100%) translateX(1em)": [170, 176],
  };
  for (const [transform, want] of Object.entries(cases)) {
    const html = `<body style="margin:0"><div style="position:absolute;left:100px;top:80px;width:120px;height:30px;font:20px Arial;transform:${transform}">T`;
    const [t] = read(await pdf(html, { tagged: false, width: 400, height: 400 })).pages[0].text;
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

test("a rounded box paints nothing along sides without a border", async () => {
  // Every side that has a border is painted inside a clip of its own.
  const clips = async (css) => ((await stream(`<div style="height:20px;border-radius:6px;border:0 solid green;${css}">x</div>`)).match(/W n/g) ?? []).length;
  assert.equal(await clips("border-width:4px"), await clips(""));
  assert.equal(await clips("border-left-width:4px"), await clips("") + 1);
  assert.equal(await clips("border-width:1px 0"), await clips("") + 2);
});

test("transform-origin sets the pivot for rotation and scaling", async () => {
  const html = `<body style="margin:0"><div style="position:absolute;left:50px;top:40px;width:100px;height:40px;transform:rotate(90deg);transform-origin:0 0">R</div>`;
  const { pages } = read(await pdf(html, { tagged: false, width: 400, height: 400 }));
  // Pivot is (50, 40) from top-left -> y = 360px = 270pt from bottom-left; rotated 90 deg clockwise keeps text start at y = 270pt.
  assert.ok(Math.abs(pages[0].text[0].y - 270) < 0.5);
  // A transparent transformed box holding an inline-block/SVG atom at non-zero x must rotate around its own border box, not x = 0.
  const flex = `<body style="margin:0"><div style="display:flex;width:400px;justify-content:flex-end"><div style="width:80px;height:80px;transform:rotate(90deg)"><span style="display:inline-block;width:40px;height:40px">X</span></div></div></body>`;
  const { pages: fp } = read(await pdf(flex, { tagged: false, width: 400, height: 400 }));
  // Box is at x = 320..400, y = 0..80 (center = 360, 40). After 90 deg CW rotation about (360, 40), X stays inside x > 240pt (320px).
  assert.ok(fp[0].text[0].x > 240 && fp[0].text[0].y > 240, `rotated atom at (${fp[0].text[0].x}, ${fp[0].text[0].y})`);
});

test("textarea defaults to monospace with a 1px border", async () => {
  const out = await stream('<body style="margin:0"><textarea style="width:100px;height:30px">Mono</textarea></body>');
  assert.match(out, /\/F8 [\d.]+ Tf\n.*\(Mono\)Tj/s);
  const { pages } = read(await pdf('<body style="margin:0"><textarea style="width:100px;height:30px">Mono</textarea></body>', { tagged: false, width: 200, height: 100 }));
  // A border of 1px, which is round at the corners, and a padding of 2px.
  assert.match(out, / c h\nf\*$/m);
  assert.equal(pages[0].text[0].x, 2.25);
});

test("z-index orders positive and negative positioned layers", async () => {
  const html = `<body style="margin:0"><div style="position:relative;width:100px;height:100px;background:#fff">
    <div style="position:absolute;inset:0;z-index:5;background:#f00">Z5</div>
    <div style="position:absolute;inset:0;z-index:1;background:#0f0">Z1</div>
    <div style="position:absolute;inset:0;z-index:-1;background:#00f">ZM1</div>
    <div style="position:absolute;inset:0;z-index:-3;background:#ff0">ZM3</div>
    <p>FLOW</p>
  </div></body>`;
  const { pages } = read(await pdf(html, { tagged: false, width: 200, height: 200, printBackground: true }));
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
  const { pages } = read(await pdf(html, { tagged: false, width: 400, height: 300, printBackground: true }));
  const top = pages[0].rects.filter((r) => r.fill === "0 g" && Math.abs(r.h - 1.5) < 0.2);
  // Top border split into two segments (left and right of the legend) plus bottom border = 3 horizontal segments.
  assert.equal(top.length, 3);
  // Progress blue fill bar and meter red (sub-sub-optimal) fill bar.
  assert.ok(pages[0].rects.some((r) => r.fill === "0 .459 1 rg"));
  assert.ok(pages[0].rects.some((r) => r.fill === ".847 .231 .004 rg"));
  // Rowspan table cells with separate borders keep intact top borders (must not be treated as a legend gap).
  const tbl = read(await pdf('<style>td{border:2px solid #000}</style><table><tr><td rowspan=2>A</td><td>B</td></tr><tr><td>C</td></tr></table>', { tagged: false, width: 300, height: 200 }));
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

test("boxes are painted in the order of their z-index, and a fixed one inside a sunk one stays", async () => {
  const words = async (html) => read(await pdf(html, { tagged: false })).pages.map((p) => p.text.map((t) => t.s).join(" "));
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
  assert.ok((await pdf(deep, { tagged: false })).length > 5000);
});

test("clip-path clips inset, circle, ellipse, polygon, path, geometry boxes and page breaks", async () => {
  const s = (css) => stream(`<body style="margin:0"><div style="width:100px;height:80px;padding:10px;border:5px solid #000;box-sizing:border-box;background:#2563eb;${css}">x</div></body>`, { width: 200, height: 200, tagged: false, onWarning: assert.fail });
  // inset with round emits a rounded clip path; inset that collapses clips everything away.
  assert.match(await s("clip-path:inset(10px 20px round 8px)"), /m [\d ]+l [\d ]+c .*h\nW n\n/s);
  assert.match(await s("clip-path:inset(60% 0)"), /0 0 0 0 re W n\n/);
  // circle and ellipse emit bezier curves and W n; polygon uses m/l/h W n or W* n; path emits scaled path + W n.
  assert.match(await s("clip-path:circle(30px at 40px 40px)"), /c .*h\nW n\n/s);
  assert.match(await s("clip-path:ellipse(40% 25% at center)"), /c .*h\nW n\n/s);
  assert.match(await s("clip-path:polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)"), /800 3200 m 1600 2560 l 800 1920 l 0 2560 l h W  n\n/);
  assert.match(await s("clip-path:polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%)"), /h W\* n\n/);
  assert.match(await s("clip-path:path('M 0 0 L 50 0 L 25 40 Z')"), /16 0 0 -16 0 3200 cm\n0 0 m\n50 0 l\n25 40 l\nh\nW  n\n/);
  // padding-box and content-box shrink the clip inside border/padding (5px border -> x=80 in 1/16px; +10px padding -> x=240).
  assert.match(await s("clip-path:padding-box"), /80 3120 m /);
  assert.match(await s("clip-path:content-box"), /240 2960 m /);
  // A clipped box spanning a page break keeps full-box polygon coordinates on every page (shifted by page height).
  const multi = await stream('<body style="margin:0"><div style="width:100px;height:300px;background:#2563eb;clip-path:polygon(50% 0%,100% 50%,50% 100%,0% 50%)">a</div></body>', { width: 200, height: 200, tagged: false, onWarning: assert.fail });
  // Page 1 (oy=0, ph=200px=3200): top vertex at y=3200, middle at y=800, bottom at y=-1600.
  assert.match(multi, /800 3200 m 1600 800 l 800 -1600 l 0 800 l h W  n\n/);
  // Page 2 (oy=200px=3200, ph=200px=3200): top vertex at y=6400, middle at y=4000, bottom at y=1600.
  assert.match(multi, /800 6400 m 1600 4000 l 800 1600 l 0 4000 l h W  n\n/);
});

test("clip-path: url() takes the shapes of a clipPath in an SVG of the page", async () => {
  const defs = `<svg width=0 height=0 style="position:absolute"><clipPath id=a><path d="M0 0H40V20z"/></clipPath><clipPath id=b clipPathUnits=objectBoundingBox transform="scale(.01)"><path clip-rule=evenodd d="M0 0H50V100z"/></clipPath></svg>`;
  const s = async (css, options) => /^([\d. -]+ m\n[^]*?)(W[ *] n)\n/m.exec(await stream(`<body style="margin:0">${defs}<div style="width:80px;height:80px;border:10px solid red;${css}">x</div>`, { width: 200, height: 200, onWarning: assert.fail, ...options }))?.slice(1);
  // From the corner of the border, in 1/16 px.
  assert.deepEqual(await s("clip-path:url(#a)"), ["0 3200 m\n640 3200 l\n640 2880 l\nh\n", "W  n"]);
  assert.deepEqual(await s("--c:url(#a);clip-path:var(--c)"), await s("clip-path:url(#a)"));
  assert.deepEqual(await s("clip-path:url('#a');margin:10px", { tagged: true }), ["160 3040 m\n800 3040 l\n800 2720 l\nh\n", "W  n"]);
  assert.deepEqual(await s("clip-path:url(#b)"), ["0 3200 m\n800 3200 l\n800 1600 l\nh\n", "W* n"]);
  assert.equal(await s("clip-path:url(#c)"), undefined);
});

test("mix-blend-mode emits /BM ExtGState, isolated transparency groups, and works with PDF/A-3", async () => {
  const modes = [
    ["multiply", "Multiply"], ["screen", "Screen"], ["overlay", "Overlay"], ["darken", "Darken"], ["lighten", "Lighten"],
    ["color-dodge", "ColorDodge"], ["color-burn", "ColorBurn"], ["hard-light", "HardLight"], ["soft-light", "SoftLight"],
    ["difference", "Difference"], ["exclusion", "Exclusion"], ["hue", "Hue"], ["saturation", "Saturation"], ["color", "Color"], ["luminosity", "Luminosity"],
  ];
  const divs = modes.map(([css]) => `<div style="background:#2563eb;color:#fff;mix-blend-mode:${css}">${css}</div>`).join("");
  const out = await stream(`<body style="margin:0;background:#fde047">${divs}</body>`, { width: 200, height: 400, tagged: false, onWarning: assert.fail });
  for (const [, pdfName] of modes) assert.match(out, new RegExp(`/BM/${pdfName}>>`));
  assert.match(out, /\/Group<<\/S\/Transparency\/CS\/DeviceRGB\/I true>>/);
  assert.match(out, /\/Type\/Page\/Parent 2 0 R\/Contents \d+ 0 R\/Group<<\/S\/Transparency\/CS\/DeviceRGB>>/);
  // `normal` emits no /BM and no transparency group.
  const norm = await stream('<div style="background:#2563eb;mix-blend-mode:normal">n</div>', { tagged: false, onWarning: assert.fail });
  assert.doesNotMatch(norm, /\/BM\//);
  assert.doesNotMatch(norm, /\/Group<<\/S\/Transparency/);
  // Keywords of other properties aren't blend modes.
  for (const css of ["condensed", "ultra-expanded", "luminosity-ultra", "clone"]) {
    assert.doesNotMatch(await stream(`<div style="background:#2563eb;mix-blend-mode:${css}">n</div>`, { tagged: false, onWarning() {} }), /\/BM\//, css);
  }
  // Combined opacity + mix-blend-mode emits both /A... gs and /B... gs before invoking the group form, and PDF/A-3b succeeds.
  const both = await stream('<div style="background:#2563eb;mix-blend-mode:multiply;opacity:0.5">x</div>', { tagged: false, onWarning: assert.fail });
  assert.match(both, /\/A127 gs\n\/B0 gs\n\/R0 Do\n/);
  const pdfa = await pdf('<div style="width:40px;height:40px;background:#2563eb;mix-blend-mode:multiply"></div>', { tagged: false, printBackground: true, metadata: { pdfa: "3b" }, onWarning: assert.fail });
  assert.ok(pdfa.length > 500);
});

test("box-decoration-break: clone draws full borders and rounded corners on every line fragment", async () => {
  const html = (extra) => `<body style="margin:0;font:14px/2 Arial"><p style="width:160px"><span style="background:#fde047;border:2px solid #b45309;border-radius:6px;padding:2px 10px;${extra}">One two three four five six seven</span></p></body>`;
  const sliced = await stream(html("box-decoration-break:slice"), { width: 200, height: 200, tagged: false, onWarning: assert.fail });
  const cloned = await stream(html("box-decoration-break:clone"), { width: 200, height: 200, tagged: false, onWarning: assert.fail });
  const prefixed = await stream(html("-webkit-box-decoration-break:clone"), { width: 200, height: 200, tagged: false, onWarning: assert.fail });
  assert.equal(cloned, prefixed);
  // The background of every cloned line has four round corners. Sliced, the first line has two and the last one the others.
  const curves = (s) => s.split(".992 .878 .278 rg\n").slice(1).map((part) => part.split("\nf")[0].split(" c ").length - 1);
  assert.deepEqual(curves(cloned), [4, 4]);
  assert.deepEqual(curves(sliced), [2, 2]);
});

test(":has() styles matching rows, form controls and SVG ancestors without warning", async () => {
  const warns = [];
  const row = await stream("<style>tr:has(.overdue){color:#f00}</style><table><tr><td>ok<tr><td class=overdue>late<tr><td>ok2</table>", { tagged: false, onWarning: (w) => warns.push(w.code) });
  assert.deepEqual(warns, []);
  assert.equal((row.match(/^1 0 0 rg$/gm) ?? []).length, 1);
  // Visible :checked input inside :has(:checked).
  const chk = await stream("<style>label:has(:checked){color:#00f}</style><label><input type=checkbox checked>yes</label><label><input type=checkbox>no</label>", { tagged: false, onWarning: (w) => warns.push(w.code) });
  assert.deepEqual(warns, []);
  assert.equal((chk.match(/^0 0 1 rg$/gm) ?? []).length, 1);
  // Inline SVG: HTML ancestor matching :has(svg) styles shapes inside, and svg:has(rect) does not trap or match shapes.
  const svg = await stream("<style>div:has(svg) rect{fill:#0a0}svg:has(rect){background:#f00}</style><div><svg width=10 height=10><rect width=10 height=10/></svg></div>", { tagged: false, onWarning: (w) => warns.push(w.code) });
  assert.deepEqual(warns, []);
  assert.match(svg, /0 \.667 0 rg/);
  assert.doesNotMatch(svg, /^1 0 0 rg$/m);
});

test("text-shadow draws unblurred and blurred shadows, inherits, resets with none, and does not duplicate pdftotext", async () => {
  const plain = await stream('<h1 style="text-shadow: 2px 2px 0 red">Shadow</h1>', { tagged: false, onWarning: assert.fail });
  // Red shadow copy inside empty ActualText span precedes the black real text.
  assert.match(plain, /\/Span<<\/ActualText\(\)>>BDC\n[^]*1 0 0 rg\n[^]*\(Shadow\)Tj\nET\nEMC\n[^]*0 g\n[^]*\(Shadow\)Tj/s);
  // Blurred shadow draws multiple translucent offset copies (8 steps for blur >= 4px), capped for huge radii.
  const blurred = await stream('<h1 style="text-shadow: 2px 2px 4px rgba(0,0,0,.6)">Blur</h1>', { tagged: false, onWarning: assert.fail });
  assert.equal((blurred.match(/\(Blur\)Tj/g) ?? []).length, 9);
  const huge = await stream('<h1 style="text-shadow: 0 0 200px red">Big</h1>', { tagged: false, onWarning: assert.fail });
  assert.equal((huge.match(/\(Big\)Tj/g) ?? []).length, 9);
  // Comma-separated list paints last shadow first, first on top; inherits to children and resets with none.
  const multi = await stream('<div style="text-shadow: 1px 1px 0 #00f, 2px 2px 0 #f00"><span>A</span><span style="text-shadow:none">B</span></div>', { tagged: false, onWarning: assert.fail });
  const aIdx = multi.lastIndexOf("(A)Tj");
  assert.ok(multi.indexOf("1 0 0 rg") < multi.indexOf("0 0 1 rg") && multi.indexOf("0 0 1 rg") < aIdx);
  assert.equal((multi.match(/\(B\)Tj/g) ?? []).length, 1);
  // Tagged PDF puts shadow copies inside /Artifact BMC before the heading's MCID, and pdftotext extracts text once.
  const taggedBytes = await pdf('<h1 style="text-shadow: 2px 2px 0 red">Shadow</h1><p style="text-shadow: 2px 2px 4px #0008">Blurred</p>', { tagged: true, printBackground: true, compress: false, onWarning: assert.fail });
  const taggedStr = Buffer.from(taggedBytes).toString("latin1");
  assert.match(taggedStr, /\/Artifact BMC\n\/Span<<\/ActualText\(\)>>BDC\n[^]*\(Shadow\)Tj\nET\nEMC\nEMC\n[^]*\/H1<<\/MCID \d+>>BDC\n[^]*\(Shadow\)Tj/s);
  if (!spawnSync("pdftotext", ["-v"]).error) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blood-ts-"));
    try {
      for (const tagged of [false, true]) {
        const file = path.join(dir, `t-${tagged}.pdf`);
        fs.writeFileSync(file, await pdf('<h1 style="text-shadow: 2px 2px 0 red">Shadow</h1><p style="text-shadow: 2px 2px 4px #0008">Blurred</p>', { tagged, printBackground: true, onWarning: assert.fail }));
        const out = spawnSync("pdftotext", [file, "-"], { encoding: "utf8" });
        assert.equal(out.status, 0);
        assert.deepEqual(out.stdout.trim().split(/\s+/), ["Shadow", "Blurred"]);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("mask-image wraps the element in an isolated group with a luminosity soft mask from linear or radial gradients", async () => {
  const lin = await stream('<body style="margin:0"><div style="width:100px;height:60px;background:#2563eb;color:#fff;mask-image:linear-gradient(#000,transparent)">Masked</div></body>', { width: 200, height: 200, tagged: false, onWarning: assert.fail });
  assert.match(lin, /\/M0<<\/SMask<<\/S\/Luminosity\/G \d+ 0 R>>>>/);
  assert.match(lin, /\/M0 gs\n\/R0 Do\n/);
  assert.match(lin, /\/Group<<\/S\/Transparency\/CS\/DeviceRGB\/I true>>/);
  const rad = await stream('<body style="margin:0"><div style="width:100px;height:60px;background:#2563eb;-webkit-mask-image:radial-gradient(circle,#000 40%,transparent)">Rad</div></body>', { width: 200, height: 200, tagged: false, onWarning: assert.fail });
  assert.match(rad, /\/ShadingType 3\/Coords\[0 0 /);
  assert.match(rad, /\/M0 gs\n\/R0 Do\n/);
});

test("mask-image: url() masks by the opacity of an image, placed and repeated like a background", async () => {
  const icon = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='10'%3E%3Cpath d='M0 0h9v9z'/%3E%3C/svg%3E\")";
  const page = (css, options) => stream(`<style>body{margin:0}div{width:100px;height:60px;background:#2563eb;--icon:${icon};${css}}</style><div>x</div>`, { width: 200, height: 200, onWarning: assert.fail, ...options });
  // The clip in px, then for each time that the image is drawn the size of its unit and where its top left corner is.
  const mask = async (css) => {
    const out = await page(css);
    assert.match(out, /\/M0<<\/SMask<<\/S\/Alpha +\/G \d+ 0 R>>>>/);
    assert.match(out, /\/M0 gs\n\/R0 Do\n/);
    const [, clip, images] = /^([\d ]+) re\nW n\n((?:q [^q]+ Q\n)+)/m.exec(out);
    return [clip.split(" ").map((v) => v / 16), ...[...images.matchAll(/^q (\S+) \S+ \S+ \S+ (\S+) (\S+) cm/gm)].map((m) => m.slice(1).map((v) => v / 16))];
  };
  assert.deepEqual(await mask("mask-image:var(--icon);mask-repeat:no-repeat"), [[0, 190, 20, 10], [1, 0, 200]]);
  assert.deepEqual(await mask("-webkit-mask:var(--icon) no-repeat center/contain"), [[0, 145, 100, 50], [5, 0, 195]]);
  assert.deepEqual(await mask("mask:var(--icon) 0 0/60px 30px"), [[0, 140, 100, 60], [3, 0, 170], [3, 60, 170], [3, 0, 200], [3, 60, 200]]);
  // The border belongs to what is masked.
  assert.deepEqual(await mask("mask:var(--icon) no-repeat 100% 0;border:10px solid red"), [[100, 190, 20, 10], [1, 100, 200]]);
  assert.doesNotMatch(await page("mask:var(--icon);mask-image:none"), /SMask/);
  // Without its image it is not masked, as in browsers.
  assert.doesNotMatch(await page("mask-image:url(none.png)", { onWarning() {} }), /SMask/);
  // A gradient can be placed as well.
  const gradient = await page("mask:linear-gradient(90deg,#000,transparent) 10px 20px/50px 30px no-repeat");
  assert.match(gradient, /^160 2400 800 480 re\nW n\n/m);
  assert.match(gradient, /\/S\/Luminosity\/G/);
});

/** What the forms of a PDF draw, such as what has a blur. */
const forms = async (html, options) => objects(await pdf(html, { tagged: false, compress: false, printBackground: true, onWarning: assert.fail, ...options })).filter((o) => /\/Subtype\/Form/.test(o?.dict)).map((o) => Buffer.from(o.data).toString("latin1"));

test("blur() makes soft edges of a background, thin copies of a text, and a bar of one that nobody could read", async () => {
  const [box] = await forms('<div style="width:200px;height:200px;background:red;filter:blur(8px)"></div>');
  // From outside to inside, each with a larger share of what is left: 1/32, 1/31 and so on up to all.
  const shares = [...box.matchAll(/\/A(\d+) gs/g)].map((m) => +m[1]);
  assert.equal(shares[0], 8);
  assert.equal(shares.at(-1), 255);
  assert.deepEqual(shares, shares.toSorted((a, b) => a - b));
  const left = [...box.matchAll(/^(-?[\d.]+) -?[\d.]+ m/gm)].map((m) => +m[1]);
  assert.equal(left.length, 32);
  assert.deepEqual(left, left.toSorted((a, b) => a - b));
  const [some] = await forms('<p style="filter:blur(2px)">Readable</p>');
  assert.match(some, /^\/Span<<\/ActualText\(\)>>BDC/m);
  assert.equal((some.match(/\(Readable\)Tj/g) ?? []).length, 8);
  const secret = await pdf('<p style="filter:blur(6px)">Secret</p><p>Open', { tagged: false, compress: false, onWarning: assert.fail });
  const file = Buffer.from(secret).toString("latin1");
  assert.ok(file.includes("(Open)Tj") && !file.includes("Secret"));
  // The opacity holds for all of it at once.
  assert.match(await stream('<div style="background:red;opacity:.4;filter:blur(8px)"><br></div>', { tagged: false }), /\/A102 gs\n\/R\d+ Do/);
});

test("blur() takes shadows and outlines along, and paints an image once", async () => {
  const [ring] = await forms('<div style="width:80px;height:40px;box-shadow:0 0 0 6px blue;outline:4px solid green;filter:blur(2px)"></div>');
  assert.match(ring, /0 0 1 rg/);
  assert.match(ring, /0 \.502 0 rg/i);
  const warned = [];
  const both = await forms(`<div style="width:80px;height:40px;background:${PNG} 0 0/20px 20px no-repeat,linear-gradient(red,blue);filter:blur(3px)"></div>`, { onWarning: (w) => warned.push(w.message) });
  assert.equal(both.join().match(/\/I\d+ Do/g)?.length, 1);
  assert.deepEqual(warned, []);
});

test("what lies below a clip leaves the clip closed for what comes after", async () => {
  const out = await stream('<div style="overflow:hidden;height:40px"><div style="height:60px"></div><div style="opacity:.5;height:20px"></div><div style="background:red;height:100px"></div></div><p>after', { tagged: false });
  assert.doesNotMatch(out, /1 0 0 rg/);
  assert.equal(out.match(/^q$/gm)?.length, out.match(/^Q$/gm)?.length);
});

test("an SVG in the text of a style sheet is a background of a page", async () => {
  const svg = `url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="red"/></svg>') no-repeat`;
  const bytes = await pdf(`<style>@page{background:${svg}}</style><p>a`, { tagged: false, compress: false, printBackground: true, onWarning: assert.fail });
  assert.match(Buffer.from(bytes).toString("latin1"), /1 0 0 rg/);
});

test("the opacity of a relative colour can be a calculation", async () => {
  assert.match(await stream('<div style="background:rgb(from red r g b / calc(0.2 + 0.3))">a</div>', { tagged: false }), /\/A12[78] gs/);
});

test("filter applies opacity, drop-shadow, and colour filters on plain colours, PNG, GIF and JPEG", async () => {
  // opacity() folds into ExtGState alpha.
  const op = await stream('<div style="width:50px;height:50px;background:#f00;filter:opacity(0.4)">a</div>', { tagged: false, onWarning: assert.fail });
  assert.match(op, /\/A102 gs/);
  // drop-shadow() draws a box shadow on painted boxes and a text shadow on transparent text containers.
  const dbox = await stream('<body style="margin:0"><div style="width:80px;height:40px;background:#2563eb;filter:drop-shadow(4px 4px 4px #0008)">Box</div></body>', { width: 200, height: 200, tagged: false, onWarning: assert.fail });
  assert.match(dbox, /\/A\d+ gs\n[\d ]+m /);
  assert.equal((dbox.match(/\(Box\)Tj/g) ?? []).length, 1);
  const dtxt = await stream('<div style="color:#2563eb;filter:drop-shadow(2px 2px 0 red)">Txt</div>', { tagged: false, onWarning: assert.fail });
  assert.match(dtxt, /\/Span<<\/ActualText\(\)>>BDC\n[^]*1 0 0 rg\n[^]*\(Txt\)Tj/s);
  // Colour filters rewrite plain colours on the element and its children (red #ff0000 -> grayscale luma ~0.212; invert -> cyan 0 1 1).
  const gray = await stream('<div style="background:#ff0000;color:#ffffff;filter:grayscale(1)">g</div>', { tagged: false, onWarning: assert.fail });
  assert.match(gray, /\.212 g/);
  const inv = await stream('<div style="background:#ff0000;filter:invert(1)">i</div>', { tagged: false, onWarning: assert.fail });
  assert.match(inv, /0 1 1 rg/);
  // What Chromium makes of #c43 with these.
  const fill = async (f) => /^([\d. ]+) rg$/m.exec(await stream(`<div style="background:#cc4433;filter:${f}">`+ "<br></div>", { tagged: false, onWarning: assert.fail }))[1].split(" ").map((v) => Math.round(v * 255));
  const near = (a, b) => assert.ok(a.every((v, k) => Math.abs(v - b[k]) <= 2), `${a}`);
  assert.match(await stream('<div style="background:#cc4433;filter:saturate(0)"><br></div>', { tagged: false }), /^\.376 g$/m);
  near(await fill("saturate(.5)"), [149, 82, 73]);
  near(await fill("hue-rotate(120deg)"), [3, 130, 24]);
  near(await fill("hue-rotate(-90deg)"), [139, 71, 203]);
  near(await fill("sepia(1) hue-rotate(.5turn)"), [113, 128, 156]);
  // PNG image filters produce distinct filtered image objects alongside an unfiltered copy of the same image.
  const pngImg = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM/////w8AH+4F+7C4l8kAAAAASUVORK5CYII=";
  const imgs = objects(await pdf(`<img src="${pngImg}"><img src="${pngImg}" style="filter:grayscale(1)"><img src="${pngImg}" style="filter:sepia(1) brightness(1.2) contrast(1.5)">`, { tagged: false, printBackground: true, onWarning: assert.fail }))
    .filter((o) => o && /\/Subtype\/Image/.test(o.dict));
  assert.equal(imgs.length, 3);
  assert.notDeepEqual(imgs[0].data, imgs[1].data);
  assert.notDeepEqual(imgs[1].data, imgs[2].data);
  // A JPEG stays as it is, and a table in its colour space filters it.
  const jpg = "data:image/jpeg;base64," + Buffer.from(
    "ffd8ffe000104a46494600010101004800480000ffdb004300030202020202030202020303030304060404040404080606050609080a0a090809090a0c0f0c0a0b0e0b09090d110d0e0f101011100a0c12131210130f101010" +
    "ffc00011080001000103011100021100031100ffc40014000100000000000000000000000000000009ffc40014100100000000000000000000000000000000ffda000c03010002000300003f00d2cf20ffd9", "hex"
  ).toString("base64");
  const table = async (f, size) => {
    const list = objects(await pdf(`<img src="${jpg}" style="filter:${f}">`, { tagged: false, onWarning: assert.fail })).filter(Boolean);
    const image = list.find((o) => /\/DCTDecode/.test(o.dict)), tint = list.find((o) => /\/FunctionType 0/.test(o.dict));
    assert.match(image.dict, /\/ColorSpace\[\/DeviceN\[\/R\/G\/B\]\/DeviceRGB \d+ 0 R<<\/Colorants<<\/R\[\/Separation\/R\/DeviceRGB<</);
    assert.match(tint.dict, new RegExp(`/Size\\[ ${size} ${size} ${size}\\]`));
    assert.equal(tint.data.length, size ** 3 * 6);
    // The colour `at` this step of red, green and blue.
    return (...at) => [0, 1, 2].map((c) => Math.round(Buffer.from(tint.data).readUInt16BE((at[0] + at[1] * size + at[2] * size * size) * 6 + c * 2) / 8) - 4096);
  };
  const inverted = await table("invert(1)", 2);
  assert.deepEqual([inverted(0, 0, 0), inverted(1, 0, 0)], [[255, 255, 255], [0, 255, 255]]);
  const grayed = await table("grayscale(1)", 2);
  assert.deepEqual([grayed(1, 0, 0), grayed(0, 1, 0), grayed(1, 1, 1)], [[54, 54, 54], [182, 182, 182], [255, 255, 255]]);
  // Alone it goes on beyond white, and the PDF cuts it off there. Between two functions the engine does.
  assert.deepEqual((await table("brightness(10)", 2))(1, 1, 0), [2550, 2550, 0]);
  assert.deepEqual((await table("brightness(3) brightness(.5)", 9))(8, 4, 1), [128, 128, 48]);
  // Four-component CMYK JPEGs receive a `/DeviceN[/C/M/Y/K]/DeviceRGB` tint table without warning.
  const cmyk = "data:image/jpeg;base64," + Buffer.from(Buffer.from(jpg.slice(23), "base64").toString("hex").replace("ffc00011080001000103011100021100031100", "ffc0001408000100010401110002110003110004" + "1100"), "hex").toString("base64");
  const warned = [];
  const cmykObjs = objects(await pdf(`<img src="${cmyk}" style="filter:grayscale(1)">`, { tagged: false, onWarning: (w) => warned.push(w.message) })).filter(Boolean);
  assert.deepEqual(warned, []);
  const cmykImg = cmykObjs.find((o) => /\/DCTDecode/.test(o.dict));
  const cmykTint = cmykObjs.find((o) => /\/FunctionType 0/.test(o.dict));
  assert.match(cmykImg.dict, /\/ColorSpace\[\/DeviceN\[\/C\/M\/Y\/K\]\/DeviceRGB \d+ 0 R/);
  assert.match(cmykTint.dict, /\/Domain\[0 1 0 1 0 1 0 1 \]\/Size\[ 2 2 2 2\]/);
  assert.equal(cmykTint.data.length, 16 * 6);
});

test("::placeholder styles input and textarea placeholder text, with Chromium's grey default", async () => {
  const def = await stream('<input placeholder="Hint"><textarea placeholder="Area"></textarea>');
  assert.match(def, /\.459 g/);
  assert.deepEqual(read(await pdf('<input placeholder="Hint"><textarea placeholder="Area"></textarea>', { tagged: false })).pages[0].text.map((t) => t.s), ["Hint", "Area"]);
  const styled = await stream(
    '<style>.a::placeholder{color:#d00;font-style:italic;text-transform:uppercase}.b::-webkit-input-placeholder{color:#00f;opacity:.4;background:#ff0}</style>' +
    '<input class="a" value="" placeholder="red"><input class="b" placeholder="blue"><textarea class="a" placeholder="ta"></textarea>',
  );
  assert.match(styled, /\.867 0 0 rg/);
  assert.match(styled, /1 1 0 rg/);
  assert.match(styled, /0 0 1 rg/);
  assert.match(styled, / gs\n/);
  const words = read(await pdf(
    '<style>.a::placeholder{text-transform:uppercase}.x:last-child{color:#000}</style>' +
    '<input class="a" value="" placeholder="red"><input class="a" value="Real" placeholder="Hide"><input type="button" placeholder="No"><textarea class="a" placeholder="ta"></textarea><textarea placeholder="Hide">Body</textarea>',
    { tagged: false },
  )).pages[0].text.map((t) => t.s.trim()).filter(Boolean);
  assert.deepEqual(words, ["RED", "Real", "TA", "Body"]);
  // Still works when restyling runs after a late <style>.
  const late = await stream('<input placeholder="Late"><style>input::placeholder{color:#080}</style>');
  assert.match(late, /0 \.533 0 rg/);
});

test("native form controls draw 1px rounded borders, white fills, and size closed selects to the widest option", async () => {
  // Unstyled input, button and select draw a 1px #767676 rounded border (curved paths) with white / #efefef fill.
  for (const html of ['<input value="x">', '<button>x</button>', '<select><option>One</option><option>Much longer</option></select>']) {
    const out = await stream(html);
    assert.match(out, /\.463 g\n[\s\S]*? c /);
    assert.match(out, html.includes("button") ? /\.937 g\n/ : /1 g\n/);
  }
  // Author border, background, or appearance:none falls back to square borders without rounded curves.
  for (const html of ['<input style="border:1px solid #c00">', '<button style="background:#ff8">x</button>', '<input style="appearance:none">']) {
    assert.doesNotMatch(await stream(html), / c /);
  }
  // Unchecked checkbox and radio paint a white fill behind their border.
  for (const html of ['<input type="checkbox">', '<input type="radio">', '<input type="radio" checked>']) {
    assert.match(await stream(html), /1 g\n/);
  }
});

test("overflow: auto and scroll paint tracks, arrows and thumbs like Chromium", async () => {
  // Non-overflowing scroll box draws #fcfcfc tracks and #8b8b8b arrows, but no rounded thumb.
  const idle = await stream('<div style="width:120px;height:60px;overflow:scroll">Short</div>');
  assert.match(idle, /\.988 g/);
  assert.match(idle, /\.545 g/);
  assert.doesNotMatch(idle, / c /);
  // Overflowing auto box draws vertical track, arrows and rounded thumb; non-overflowing auto or scrollbar-width:none draws none.
  const full = await stream('<div style="width:120px;height:60px;overflow:auto">1<br>2<br>3<br>4<br>5<br>6</div>');
  assert.match(full, /\.988 g/);
  assert.match(full, /\.545 g[\s\S]* c /);
  for (const css of ["overflow:auto", "overflow:hidden", "overflow:scroll;scrollbar-width:none"]) {
    const out = await stream(`<div style="width:120px;height:60px;${css}">Short</div>`);
    assert.doesNotMatch(out, /\.988 g/, css);
  }
  // RTL vertical scrollbar sits on the left edge (x = 0) of the box.
  const rtl = read(await pdf('<body style="margin:0"><div style="width:120px;height:60px;overflow-y:scroll;direction:rtl">x</div>', { tagged: false, printBackground: true })).pages[0].rects;
  assert.ok(rtl.some((r) => r.fill === ".988 g" && Math.abs(r.x) < 1 && Math.abs(r.w - 11.25) < 0.2));
});

test("canvas background images size and position to the root element box, like Chromium", async () => {
  // 2x1 PNG (aspect 2:1) so cover, contain and percentages produce distinct widths and heights.
  const png2x1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEElEQVR4nGP4z8DwH4gZAAANgwL/8P6/SAAAAABJRU5ErkJggg==";
  const imgBox = async (html) => {
    const out = await stream(html, { width: 400, height: 500, margin: { top: 40, right: 40, bottom: 40, left: 40 }, onWarning: assert.fail });
    // Image draws emit `q w 0 0 h x y cm/I0 Do Q` in 1/16 px.
    return [...out.matchAll(/q ([\d.-]+) 0\.0+ 0\.0+ ([\d.-]+) ([\d.-]+) ([\d.-]+) cm\/I0 Do Q/g)].map((m) => m.slice(1).map((v) => Math.round(+v / 16)));
  };
  // Single page, 100px tall root box inside 320x420 content area:
  assert.deepEqual(await imgBox(`<style>html{background:url(${png2x1}) no-repeat 0 0/cover}body{margin:0}</style><div style="height:100px">x</div>`), [[320, 160, 0, 260]]);
  assert.deepEqual(await imgBox(`<style>html{background:url(${png2x1}) no-repeat 0 0/contain}body{margin:0}</style><div style="height:100px">x</div>`), [[200, 100, 0, 320]]);
  assert.deepEqual(await imgBox(`<style>html{background:url(${png2x1}) no-repeat 0 0/50% 50%}body{margin:0}</style><div style="height:100px">x</div>`), [[160, 50, 0, 370]]);
  // Two pages (420 + 100 = 520px tall root box): cover scales 2:1 to 1040x520 across both pages, 50% 50% to 160x260.
  const two = '<div style="height:100px">a</div><div style="break-before:page;height:100px">b</div>';
  assert.deepEqual(await imgBox(`<style>html{background:url(${png2x1}) no-repeat 0 0/cover}body{margin:0}</style>${two}`), [[1040, 520, 0, -100], [1040, 520, 0, 320]]);
  assert.deepEqual(await imgBox(`<style>html{background:url(${png2x1}) no-repeat 0 0/50% 50%}body{margin:0}</style>${two}`), [[160, 260, 0, 160]]);
  // Body background propagated to the canvas paints once even when body has a border, sized to html's border box.
  assert.deepEqual(await imgBox(`<style>html{padding:10px;border:5px solid #000}body{margin:0;border:5px solid #080;background:url(${png2x1}) no-repeat 0 0/100% 100%}</style><div style="height:100px">x</div>`), [[320, 140, 0, 280]]);
  // Empty page with a scrolling gradient on html paints nothing (0-height root box), matching Chromium.
  const emptyGrad = await stream("<style>html{background:linear-gradient(red,blue)}body{margin:0}</style>", { width: 400, height: 300, margin: { top: 40, right: 40, bottom: 40, left: 40 }, onWarning: assert.fail });
  assert.equal(/\/S0 Do/.test(emptyGrad), false);
  // display: none on html or body does not propagate its background to the canvas.
  for (const css of ["html{display:none;background:#f88}", "body{display:none;background:#f88}"]) {
    assert.deepEqual(read(await pdf(`<style>${css}</style><p>x</p>`, { tagged: false, printBackground: true, onWarning: assert.fail })).pages[0].rects, []);
  }
});

test("only an anchor with href looks like a link, and scroll bars with a style of their own aren't drawn", async () => {
  assert.doesNotMatch(await stream('<a name="top">a</a> <a>b</a>'), /\.933 rg/);
  for (const a of ["<a href='#x'>a</a>", "<a href>a</a>", "<a name=y HREF=x>a</a>"]) assert.match(await stream(a), /\.933 rg/, a);
  const box = (css) => stream(`<style>div{width:120px;height:60px;overflow:scroll;scrollbar-width:thin}${css}</style><div>x</div>`);
  assert.match(await box(""), /\.988 g/);
  assert.doesNotMatch(await box("div{scrollbar-width:auto}div::-webkit-scrollbar{width:8px}"), /\.988 g/);
});

test("flex cards that cross a page break stretch their children and effects onto the next page", async () => {
  const html = `<style>body{margin:0;font:16px/20px Arial}.f{display:flex;gap:10px}.c{flex:1;padding:10px;background:#eef}</style>
    <div style="height:630px"></div>
    <div class=f>
      <div class=c style="opacity:.5"><div style="height:100%;background:#0f0">a</div></div>
      <div class=c style="opacity:.5">${"x<br>".repeat(10)}</div>
    </div>`;
  const bytes = await pdf(html, { tagged: false, printBackground: true, compress: false, width: 600, height: 800, margin: { top: 40, right: 40, bottom: 40, left: 40 } });
  const { pages, objs } = read(bytes);
  assert.equal(pages.length, 2);
  // On page 2 the green height:100% child stretches into the card, and both cards keep their opacity graphics state.
  assert.ok(pages[1].rects.some((r) => r.fill === "0 1 0 rg" && r.h > 80));
  const p2 = Buffer.from(objs[+/\/Contents (\d+)/.exec(pages[1].dict)[1]].data).toString("latin1");
  assert.equal((p2.match(/\/A127 gs/g) ?? []).length, 2);
});

test("box-decoration-break: clone draws closed borders on every page a block spans", async () => {
  const html = `<style>body{margin:0;font:14px/20px Arial}p{margin:0}.c{border:3px solid #f00;padding:10px;border-radius:8px;box-decoration-break:clone}</style>
    <div style="height:170px"></div>
    <div class=c>${"<p>line</p>".repeat(8)}</div>`;
  const bytes = await pdf(html, { tagged: false, printBackground: true, compress: false, width: 420, height: 300, margin: { top: 20, right: 20, bottom: 20, left: 20 } });
  const { pages, objs } = read(bytes);
  assert.equal(pages.length, 2);
  // Both pages draw a closed rounded border ring (outer + inner 4-corner cubic path = 8 `c` ops).
  for (const p of pages) {
    const s = Buffer.from(objs[+/\/Contents (\d+)/.exec(p.dict)[1]].data).toString("latin1");
    assert.ok((s.match(/ c\b/g) ?? []).length >= 8);
  }
});

test("columns colour their cells behind the rows, and take part in collapsed borders", async () => {
  const cell = (n) => `<td style="width:20px;height:20px${n ? ";background:#0f0" : ""}">`;
  const html = `<body style="margin:0"><table style="border-collapse:collapse"><colgroup style="background:#00f"><col><col style="background:#f00;border:4px solid #ff0"></colgroup>
    <tr>${cell()}${cell()}<tr style="background:#0ff">${cell()}${cell()}<tr>${cell(1)}<td></table>`;
  const { pages } = read(await pdf(html, { tagged: false, printBackground: true, width: 200, height: 200 }));
  const fills = (c) => pages[0].rects.filter((r) => r.fill === c);
  assert.equal(fills("0 0 1 rg").length, 1);
  assert.equal(fills("1 0 0 rg").length, 2);
  assert.equal(fills("0 1 0 rg").length, 1);
  // Left and right of the second column, above and below it.
  const lines = fills("1 1 0 rg").map((r) => `${Math.round(r.w)}x${Math.round(r.h)}`);
  assert.ok(fills("1 1 0 rg").some((r) => r.w === 3) && fills("1 1 0 rg").some((r) => r.h === 3), lines.join());
});
