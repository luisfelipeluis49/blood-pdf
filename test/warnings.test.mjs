// What is left out has to say so. Whoever builds a feature turns its line into "ok" or takes it out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { gsub, ttf, variations } from "./font.mjs";

const widths = { " ": 250, x: 500 };
const assets = {
  // `frac` and `calt` offer several forms of a letter, which isn't supported.
  "box.ttf": ttf({ widths, more: { GSUB: gsub(widths, { ss01: { x: " " }, frac: null, calt: null }) } }),
  "varies.ttf": ttf({ widths, more: variations(widths, { axes: { wght: [100, 400, 900] } }) }),
  "a.svg": "<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'/>",
};
const FONTS = "@font-face{font-family:Box;src:url(box.ttf)}@font-face{font-family:Varies;src:url(varies.ttf);font-weight:100 900}";

async function warnings(html, css = "", printBackground = true) {
  const seen = [];
  await pdf(`<!doctype html><style>${css}</style>${html}`, { assets, tagged: false, printBackground, onWarning: (w) => seen.push(`${w.code}: ${w.message}`) });
  return seen;
}

const lines = (table) => table.trim().split("\n").map((l) => l.trim()).filter(Boolean).map((l) => [l.startsWith("warns "), l.replace(/^\S+\s+/, "")]);

// The last declaration of a line is the one that counts, those before it are what it needs.
const DECLARATIONS = lines(`
  ok     direction: rtl
  ok     direction: ltr
  warns  hyphens: auto
  ok     hyphens: manual
  ok     hyphens: none
  ok     text-wrap: balance
  ok     text-wrap: pretty
  ok     text-wrap: stable
  ok     text-wrap: wrap
  ok     text-wrap: nowrap
  ok     text-wrap-style: balance
  ok     text-wrap-style: pretty
  ok     text-wrap-mode: nowrap
  ok     quotes: "«" "»"
  ok     quotes: auto
  ok     font: 9px Box; font-variant-numeric: tabular-nums
  ok     font: 9px Box; font-variant: small-caps oldstyle-nums no-contextual
  ok     font: 9px Box; font-variant: all-small-caps
  ok     font: 9px Box; font-variant-caps: all-small-caps
  warns  font: 9px Box; font-variant-numeric: old
  ok     font: 9px Box; font-variant-numeric: normal
  ok     font: 9px Box; font-feature-settings: "ss01", "ss02" 0
  ok     font: 9px Box; font-feature-settings: "calt" 0
  ok     font: 9px Box; font-feature-settings: normal
  ok     font-feature-settings: "calt"
  ok     font: 9px Box; font-variation-settings: "wdth" 80
  ok     font: 9px Box; font-variation-settings: normal
  ok     text-decoration: underline wavy
  ok     text-decoration-style: wavy
  ok     text-decoration: underline dotted red 2px
  ok     text-shadow: 1px 1px red
  ok     text-shadow: 2px 2px 4px rgba(0,0,0,.5), -1px -1px 0 #f00
  ok     text-shadow: none

  ok     background: conic-gradient(from 45deg at 0 0, red, blue)
  ok     background: repeating-conic-gradient(red 0 10%, blue 0 20%)
  ok     background: radial-gradient(circle at top, red, blue)
  ok     background: radial-gradient(9px 5px, red 5px, blue 9px)
  ok     background: radial-gradient(farthest-side at 9px 5px, red, blue)
  ok     background: radial-gradient(red, blue)
  ok     background: radial-gradient(ellipse at center, red 10%, blue 90%)
  ok     background: linear-gradient(45deg, red, blue)
  ok     background: linear-gradient(red, 20%, blue)
  ok     background-image: linear-gradient(red, 20%, blue)
  warns  background: linear-gradient(red, 20%, 30%, blue)
  warns  background: linear-gradient(red, blue, 20%)
  ok     background: linear-gradient(to right in oklab, red, blue)
  ok     background: linear-gradient(in hsl longer hue, red, blue)
  ok     background: conic-gradient(currentColor 40%, blue 0)
  ok     background: linear-gradient(red, blue); background-size: 9px 9px
  ok     background: linear-gradient(red, blue) 0 0 / 9px 9px
  ok     background: url(a.svg); background-size: 9px 9px
  ok     background-size: 9px 9px
  ok     background: linear-gradient(red, blue), url(a.svg)
  ok     background-image: url(a.svg), url(a.svg)
  ok     background: url(a.svg) no-repeat right / contain red
  ok     background: image-set("a.svg" 1x)
  ok     background: url(a.svg); background-origin: content-box
  ok     background: url(a.svg); background-origin: padding-box
  ok     background: red; background-origin: content-box
  ok     background: red; background-clip: content-box
  ok     background: red; background-clip: padding-box
  ok     background: content-box red
  ok     -webkit-appearance: button; appearance: textfield
  ok     background: red; background-clip: border-box
  ok     background: url(a.svg); background-attachment: fixed
  ok     background: url(a.svg) fixed
  ok     background: url(a.svg); background-attachment: scroll
  ok     background: red; background-attachment: fixed

  ok     display: grid; grid-template-columns: subgrid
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
  ok     columns: 2; column-fill: auto
  ok     empty-cells: show
  ok     empty-cells: hide
  ok     object-position: right 9px top
  ok     border: 2px dashed; border-radius: 9px; border-top-color: red
  ok     border: solid windowtext 2.25pt
  ok     border-top-color: windowtext
  ok     outline: 2px solid canvastext
  ok     text-decoration: underline buttontext
  ok     background: buttonface

  ok     clip-path: none
  ok     clip-path: inset(10px round 4px)
  ok     clip-path: circle(40px at 50% 50%)
  ok     clip-path: ellipse(20px 10px)
  ok     clip-path: polygon(0 0, 100% 0, 50% 100%)
  ok     clip-path: path("M 0 0 L 10 10 Z")
  ok     clip-path: padding-box
  ok     -webkit-clip-path: circle(20px)
  ok     clip-path: url(#c)
  warns  clip-path: url(#c) inset(1px)
  ok     clip-path: shape(from 0 0, line to 10px 10px)
  warns  clip-path: margin-box
  ok     mix-blend-mode: normal
  ok     mix-blend-mode: multiply
  ok     mix-blend-mode: luminosity
  warns  mix-blend-mode: plus-lighter
  ok     box-decoration-break: slice
  ok     box-decoration-break: clone
  ok     -webkit-box-decoration-break: clone
  ok     mask-image: none
  ok     mask-image: linear-gradient(#000, transparent)
  ok     -webkit-mask-image: radial-gradient(circle, #000, transparent)
  ok     mask-image: url(a.svg)
  ok     mask-image: url(a.svg); mask-size: contain; mask-repeat: no-repeat; mask-position: center
  ok     -webkit-mask: url(a.svg) no-repeat center / 20px
  ok     mask: none
  ok     mask: var(--none, linear-gradient(red, transparent)) 0 0/9px
  warns  mask-image: url(a.svg), linear-gradient(red, blue)
  warns  mask: element(#a)
  ok     mask-mode: luminance
  ok     filter: none
  ok     filter: opacity(0.5)
  ok     filter: drop-shadow(2px 2px 4px #0008)
  ok     filter: grayscale(1) brightness(1.2) contrast(1.5) invert(1) sepia(50%)
  ok     filter: saturate(150%) hue-rotate(-90deg)
  warns  filter: saturate(-1)
  ok     filter: blur(4px)
  ok     filter: blur(.5rem) blur()
  warns  filter: blur(-4px)
  warns  filter: blur(4)
  warns  backdrop-filter: blur(4px)
  ok     backdrop-filter: none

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
    await quiet("in a hidden box", "<div hidden><div><div class=a>x</div></div></div>", `.a{${text}}`);
    await quiet("not for paper", "<div class=a>x</div>", `@media screen{.a{${text}}}`);
    // All unknown names are one to the cascade.
    if (!/^(no-such|backdrop-filter|mask-mode)/.test(last)) await quiet("overridden", "<div class=a>x</div>", `.a{${text}}div.a{${last.split(":")[0]}:initial}`);
  }
});

test("an element has up to 16 background layers", async () => {
  for (const [name, last] of [["background", "red"], ["background-image", "none"]]) {
    const of = (n) => warnings("<p>x", `p{${name}:${"none,".repeat(n - 1)}${last}}`);
    assert.deepEqual(await of(16), []);
    assert.match((await of(17)).join(), new RegExp(`^unsupported_css: CSS not supported: ${name}:none,none,[^:]*$`));
    assert.equal((await of(5000)).length, 1);
  }
});

test("a feature of a font that can't be followed warns by its name, once", async () => {
  const of = (css) => warnings("<p>x<p>x", FONTS + `p{font:9px Box;${css}}`);
  assert.deepEqual(await of("font-variant-numeric:diagonal-fractions"), ["unsupported_css: CSS not supported: font feature frac"]);
  assert.deepEqual(await of("font-feature-settings:'ss01','calt'"), ["unsupported_css: CSS not supported: font feature calt"]);
});

test("backgrounds that are not printed do not warn", async () => {
  for (const [warns, text] of DECLARATIONS) {
    if (!warns || !text.includes("background")) continue;
    assert.deepEqual(await warnings("<div class=a>x</div>", `.a{${text}}`, false), [], text);
    assert.equal((await warnings("<div class=a>x</div>", `.a{${text};print-color-adjust:exact}`, false)).length, 1, text);
  }
});

test("a value from a variable warns by the name of its declaration", async () => {
  assert.deepEqual(await warnings("<div class=a>x</div>", ":root{--h:auto}.a{hyphens: var(--h)}"), ["unsupported_css: CSS not supported: hyphens: var(--h)"]);
  assert.deepEqual(await warnings("<div class=a>x</div>", ":root{--h:manual}.a{hyphens:var(--h)}"), []);
  assert.deepEqual(await warnings("<p style='hyphens: auto'>x<p style='hyphens: auto'>x"), ["unsupported_css: CSS not supported: hyphens: auto"]);
});

const DOCUMENTS = lines(`
  ok     <p dir=rtl>x
  ok     <div DIR="RTL">x</div>
  ok     <p dir=ltr>x
  ok     <html dir=rtl><p>x
  ok     <style>p::first-line{color:red}</style><p>x
  ok     <style>.a::first-line{color:red}</style><p>x
  ok     <style>.a{page:wide}</style><p>x<p class=a>x<p>x
  ok     <style>.a{page:wide}</style><p>x<table class=a><td>x</table><div class=a style="display:flex">x</div><p>x
  ok     <style>.a{page:wide}</style><p>x<div class=a style="position:absolute">x</div><div class=a style="float:left">x</div><p>x
  ok     <style>.a{page:wide}</style><table><tr><td>x<tr class=a><td>x</table>
  ok     <style>.a{page:wide}</style><table><tr><td><p>x<p class=a>x</table>
  ok     <style>.a{page:wide}</style><div style="display:grid"><div><p>x<p class=a>x</div></div>
  ok     <style>.a{page:wide}</style><div style="display:flex"><p>x</p><div><p>x<p class=a>x</div></div>
  ok     <style>.a{page:wide}</style><div style="display:flex;flex-flow:column wrap;height:3cm"><p>x<p class=a>x</div>
  ok     <style>.a{page:wide}</style><div style="display:grid"><p>x<p class=a>x</div>
  ok     <style>.a{page:wide}</style><div style="display:flex"><p>x<p class=a>x</div>
  ok     <style>.a{page:wide}</style><div style="display:flex;flex-direction:column"><p>x<p class=a>x<div><p>x<p class=a>x</div></div>
  ok     <style>.a{page:wide}</style><p class=a>x<p hidden>x<p class=a>x
  ok     <style>.a{page:wide}</style><body class=a><p>x<p>x
  ok     <style>.a{page:auto}</style><p>x<p class=a>x
  ok     <style>@page :first{margin-left:3cm}</style><p>x
  ok     <style>@page{page-orientation:rotate-left}</style><p>x
  ok     <style>@page{size:A5;margin:1cm;marks:none}</style><p>x
  warns  <style>@import "a.css";</style><p>x
  ok     <ruby>x<rt>x</ruby>
  warns  <math><mi>x</mi></math>
  ok     <input type=range>
  ok     <input type=color>
  ok     <input type=file>
  ok     <div hidden><div><input type=file></div></div>
  ok     <input type=text><input type=checkbox><input type=file hidden>
  ok     <p style="font:300 9px Varies">x<b>x</b>
  ok     <p style="font:9px Box"><b>x</b>
  ok     <style>div:has(p){color:red}</style><div><p>x</p></div>
  warns  <div style="filter:blur(4px)"><p>x<img src=a.svg><img src=a.svg></div>
  ok     <div style="filter:blur(4px);background:linear-gradient(red,blue);border:1px solid">x</div>
  ok     <style>@container a (min-width:1px) and (width < 9cm){p{color:red}}</style><p>x
  ok     <style>@container (1px <= inline-size <= 9cm) or (not (width > 1px)){p{color:red}}</style><p>x
  ok     <style>@container (min-height:1px){p{color:red}}</style><p>x
  ok     <style>@container a (orientation:portrait){p{color:red}}</style><p>x
  ok     <style>@container style(--a:b){p{color:red}}</style><p>x
`);

test("figures of the standard fonts all have the same width", async () => {
  assert.deepEqual(await warnings("<p style='font-variant-numeric: tabular-nums'>x"), []);
});

test("things that are not declarations warn as well", async () => {
  for (const [warns, html] of DOCUMENTS) {
    const seen = await warnings(html, FONTS);
    assert.equal(seen.length, warns ? 1 : 0, `${html}: ${seen}`);
    if (warns) assert.match(seen[0], /^(unsupported_(css: CSS not supported|element: Not drawn as in a browser): |unsupported_selector: )/);
  }
});
