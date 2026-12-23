// What is left out has to say so. Whoever builds a feature turns its line into "ok" or takes it out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { ttf } from "./font.mjs";

const widths = { " ": 250, x: 500 };
const assets = {
  "box.ttf": ttf({ widths }),
  // Variable, but the default weight of 400 is all that is drawn.
  "varies.ttf": ttf({ widths, more: { fvar: Buffer.alloc(16), "OS/2": Buffer.from([0, 4, 0, 0, 1, 144]) } }),
  "a.svg": "<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'/>",
};
const FONTS = "@font-face{font-family:Box;src:url(box.ttf)}@font-face{font-family:Varies;src:url(varies.ttf);font-weight:100 900}";

async function warnings(html, css = "") {
  const seen = [];
  await pdf(`<!doctype html><style>${css}</style>${html}`, { assets, tagged: false, printBackground: true, onWarning: (w) => seen.push(`${w.code}: ${w.message}`) });
  return seen;
}

const lines = (table) => table.trim().split("\n").map((l) => l.trim()).filter(Boolean).map((l) => [l.startsWith("warns "), l.replace(/^\S+\s+/, "")]);

// The last declaration of a line is the one that counts, those before it are what it needs.
const DECLARATIONS = lines(`
  warns  direction: rtl
  ok     direction: ltr
  warns  hyphens: auto
  ok     hyphens: manual
  ok     hyphens: none
  warns  quotes: "«" "»"
  ok     quotes: auto
  warns  font: 9px Box; font-variant-numeric: tabular-nums
  warns  font: 9px Box; font-variant: small-caps oldstyle-nums
  ok     font: 9px Box; font-variant: small-caps
  ok     font: 9px Box; font-variant-numeric: normal
  warns  font: 9px Box; font-feature-settings: "ss01"
  ok     font: 9px Box; font-feature-settings: normal
  warns  font: 9px Box; font-variation-settings: "wdth" 80
  ok     font: 9px Box; font-variation-settings: normal
  warns  text-decoration: underline wavy
  warns  text-decoration-style: wavy
  ok     text-decoration: underline dotted red 2px
  warns  text-shadow: 1px 1px red
  ok     text-shadow: none

  warns  background: conic-gradient(red, blue)
  warns  background-image: conic-gradient(red, blue)
  warns  background: repeating-conic-gradient(red 0 10%, blue 0 20%)
  warns  background: radial-gradient(circle at top, red, blue)
  warns  background: radial-gradient(circle, red, blue)
  warns  background: radial-gradient(9px 5px, red, blue)
  warns  background: radial-gradient(red 5px, blue 9px)
  ok     background: radial-gradient(red, blue)
  ok     background: radial-gradient(ellipse at center, red 10%, blue 90%)
  ok     background: linear-gradient(45deg, red, blue)
  warns  background: linear-gradient(red, blue); background-size: 9px 9px
  warns  background: linear-gradient(red, blue) 0 0 / 9px 9px
  ok     background: linear-gradient(red, blue); background-size: 100% 100%
  ok     background: linear-gradient(red, blue); background-size: cover
  ok     background: url(a.svg); background-size: 9px 9px
  ok     background-size: 9px 9px
  warns  background: linear-gradient(red, blue), url(a.svg)
  warns  background-image: url(a.svg), url(a.svg)
  ok     background: url(a.svg) no-repeat right / contain red
  warns  background: image-set("a.svg" 1x)
  warns  background: url(a.svg); background-origin: content-box
  ok     background: url(a.svg); background-origin: initial
  ok     background: red; background-origin: content-box
  warns  background: red; background-clip: content-box
  warns  background: red; background-clip: padding-box
  warns  background: content-box red
  ok     background: red; background-clip: border-box
  warns  background: url(a.svg); background-attachment: fixed
  warns  background: url(a.svg) fixed
  ok     background: url(a.svg); background-attachment: scroll
  ok     background: red; background-attachment: fixed

  warns  display: grid; grid-template-columns: subgrid
  ok     display: grid; grid-template-columns: 1fr 2fr
  warns  perspective: 9px
  ok     perspective: none
  warns  transform: rotateX(20deg)
  warns  transform: rotateY(20deg)
  warns  transform: perspective(9px)
  ok     transform: translate3d(9px, 9px, 0) rotate(9deg) scale(2) skewX(9deg)
  ok     transform: translateZ(0)
  ok     transform: none
  ok     columns: 2; column-fill: balance
  warns  columns: 2; column-fill: auto
  ok     empty-cells: show
  warns  empty-cells: hide
  ok     object-position: right 9px top
  ok     border: 2px dashed; border-radius: 9px; border-top-color: red

  warns  no-such-property: 1
  warns  width: calculate(1px)
  ok     -webkit-no-such-property: 1
  ok     mso-no-such-property: 1
  ok     cursor: pointer
`);

test("a declaration that is not followed warns, but only where an element uses it", async () => {
  for (const [warns, text] of DECLARATIONS) {
    const last = text.split("; ").at(-1);
    const seen = await warnings("<div class=a>x</div>", `${FONTS}.a{${text}}`);
    assert.deepEqual(seen, warns ? [`unsupported_css: CSS not supported: ${last}`] : [], text);
    if (!warns) continue;
    const quiet = async (why, html, css) => assert.deepEqual(await warnings(html, FONTS + css), [], `${why}: ${text}`);
    await quiet("no element has the class", "<div>x</div>", `.a{${text}}`);
    await quiet("not shown", "<div class=a>x</div>", `.a{${text};display:none}`);
    await quiet("not for paper", "<div class=a>x</div>", `@media screen{.a{${text}}}`);
    // All unknown names are one to the cascade.
    if (!/^(no-such|text-shadow)/.test(last)) await quiet("overridden", "<div class=a>x</div>", `.a{${text}}div.a{${last.split(":")[0]}:initial}`);
  }
});

test("a value from a variable warns by the name of its declaration", async () => {
  assert.deepEqual(await warnings("<div class=a>x</div>", ":root{--h:auto}.a{hyphens: var(--h)}"), ["unsupported_css: CSS not supported: hyphens: var(--h)"]);
  assert.deepEqual(await warnings("<div class=a>x</div>", ":root{--h:manual}.a{hyphens:var(--h)}"), []);
  assert.deepEqual(await warnings("<p style='hyphens: auto'>x<p style='hyphens: auto'>x"), ["unsupported_css: CSS not supported: hyphens: auto"]);
});

const DOCUMENTS = lines(`
  warns  <p dir=rtl>x
  warns  <div DIR="RTL">x</div>
  ok     <p dir=ltr>x
  warns  <style>p::first-line{color:red}</style><p>x
  ok     <style>.a::first-line{color:red}</style><p>x
  warns  <style>.a{page:wide}</style><p>x<p class=a>x
  ok     <style>.a{page:wide}</style><p class=a>x
  ok     <style>.a{page:wide}</style><p>x
  warns  <style>.a{page:wide}</style><p class=a>x<p>x
  ok     <style>.a{page:wide}</style><p class=a>x<p hidden>x<p class=a>x
  ok     <style>.a{page:wide}</style><body class=a><p>x<p>x
  ok     <style>.a{page:auto}</style><p>x<p class=a>x
  warns  <style>@page :first{margin-left:3cm}</style><p>x
  ok     <style>@page :first{margin-top:3cm}</style><p>x
  warns  <style>@page{page-orientation:rotate-left}</style><p>x
  ok     <style>@page{size:A5;margin:1cm;marks:none}</style><p>x
  warns  <style>@import "a.css";</style><p>x
  warns  <ruby>x<rt>x</ruby>
  warns  <math><mi>x</mi></math>
  warns  <input type=range>
  warns  <input type=color>
  warns  <input type=file>
  ok     <input type=text><input type=checkbox><input type=file hidden>
  warns  <p style="font:9px Varies"><b>x</b>
  warns  <p style="font:300 9px Varies">x
  ok     <p style="font:9px Varies">x
  ok     <p style="font:9px Box"><b>x</b>
`);

test("figures of the standard fonts all have the same width", async () => {
  assert.deepEqual(await warnings("<p style='font-variant-numeric: tabular-nums'>x"), []);
});

test("things that are not declarations warn as well", async () => {
  for (const [warns, html] of DOCUMENTS) {
    const seen = await warnings(html, FONTS);
    assert.equal(seen.length, warns ? 1 : 0, `${html}: ${seen}`);
    if (warns) assert.match(seen[0], /^unsupported_(css: CSS not supported|element: Printed as plain text): /);
  }
});
