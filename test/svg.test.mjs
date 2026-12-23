// SVG as Chromium prints it: checked in the content streams of the forms the engine writes for each image.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { objects } from "./read.mjs";

/** The content of every form of `html`, one after the other. */
const forms = async (html) =>
  objects(await pdf(html)).slice(1).filter((o) => /\/Subtype\/Form/.test(o.dict)).map((o) => Buffer.from(o.data).toString("latin1")).join("\n");

test("a paint that can't be found falls back to its colour, or to none", async () => {
  const t = await forms(`<svg width=99 height=99><rect width=9 height=9 fill="url(#no) #0a0"/><rect width=7 height=7 fill="url(#no)"/><rect width=5 height=5 stroke="url('#no')" fill=none /></svg>`);
  assert.match(t, /0 \.667 0 rg\n0 0 m/);
  assert.doesNotMatch(t, /\n7 0 l/);
  assert.doesNotMatch(t, / S\n/);
});

test("xlink:href finds what it names", async () => {
  const t = await forms(`<svg width=99 height=99><defs><path id=p d="M3 4h5"/></defs><use xlink:href="#p" stroke=red /></svg>`);
  assert.match(t, /3 4 m\n8 4 l/);
});

test("dash offsets, percentages of the viewport and the miter limit", async () => {
  const t = await forms(`<svg width=200 height=100><path d="M0 0h9" stroke=red stroke-dasharray="4 2" stroke-dashoffset=3 /><rect x="10%" y="50%" width="25%" height="1%" /></svg>`);
  assert.match(t, /^0 Tc 0 Tw 4 M\n/);
  assert.match(t, /\[4 2 \]3 d/);
  assert.match(t, /20 50 m\n70 50 l/);
});

test("text in the document's SVG has the font of the box around it", async () => {
  const t = await forms(`<div style="font:bold 13px Arial;color:#00f"><svg width=200 height=50><text y=20>a <tspan>b</tspan> c</text><text y=40 font-family=serif font-size=10 letter-spacing=2>d</text></svg></div>`);
  // Black all the same: SVG text is filled black unless it says otherwise.
  assert.match(t, /0 g\n\/F1 13 Tf/);
  assert.match(t, /\(a \)Tj[^]*\(b\)Tj[^]*\( c\)Tj/);
  assert.match(t, /\/F5 10 Tf\n2 Tc/);
});

test("the opacity of the outer svg is the box's own", async () => {
  const t = await forms(`<svg width=20 height=20 style="opacity:.5"><rect width=9 height=9 /></svg>`);
  assert.doesNotMatch(t, /gs/);
});
