// `@container` and the units of a container. Where the words come out is in test/cases/container*.html.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { read } from "./read.mjs";

/** The texts with their places in px. */
const print = async (html) => read(await pdf(`<!doctype html><style>body{margin:0}${html}`, { tagged: false, width: "600px", height: "400px" })).pages[0].text.map((t) => ({ ...t, x: Math.round(t.x / 0.75) }));
/** Whether the rule of `query` counts for a paragraph in a container of 300px. */
const counts = async (query, css = "") => (await print(`div{container:box/inline-size;width:300px}@container ${query}{p{padding-left:50px}}${css}</style><div><p>x</div>`))[0].x === 50;

test("which conditions count", async () => {
  const yes = ["(min-width:300px)", "(max-width:300px)", "(width:300px)", "(width = 300px)", "(width>=300px)", "(299px<width)", "(200px < width < 301px)", "(301px > inline-size >= 300px)", "box (width>1px)", "not (width>300px)",
    "(width>1px) and (width<9000px)", "(width<1px) or (width>1px)", "((width>1px))", "(not (width<1px))", "(min-inline-size:300px)", "(width < 20em)", "BOX (WIDTH>1PX)".replace("BOX", "box")];
  const no = ["(min-width:301px)", "(width>300px)", "(300px<width)", "(200px < width < 300px)", "other (width>1px)", "Box (width>1px)", "not (width>=300px)", "(width>1px) and (width<9px)", "(width<1px) or (width>301px)", "(height>1px)", "style(--a:b)", "(monochrome)", "(width)x"];
  for (const q of yes) assert.equal(await counts(q), true, q);
  for (const q of no) assert.equal(await counts(q), false, q);
});

test("a range in a media query", async () => {
  const media = async (q) => (await print(`@media ${q}{p{padding-left:50px}}</style><p>x`))[0].x === 50;
  for (const q of ["(600px <= width)", "(1px < width <= 600px)", "(width<1px) or (width>1px)", "(min-resolution: 2dppx)", "(resolution >= 2dppx)", "(2x < resolution <= 300dpi)", "(resolution)", "(-webkit-max-device-pixel-ratio: 4)", "(-webkit-min-device-pixel-ratio: 1.5)", "(min-resolution: 300dpi)", "(hover: hover)", "(color)", "(height < 500px)", "(300px < height <= 400px)", "(aspect-ratio > 1/1)", "(aspect-ratio = 3/2)", "(min-color: 8)", "(min-device-width: 600px)", "print and (width>=600px)", "only print", "not speech", "print and not (min-width: 9000px)", "not print and (min-width: 9000px)", "(bogus: 1) or (min-width: 1px)"]) assert.equal(await media(q), true, q);
  for (const q of ["(600px < width)", "(1px < width < 600px)", "(width<1px) or (width<2px)", "(min-resolution: 301dpi)", "(min-resolution: 4x)", "(resolution: 2)", "(-webkit-min-resolution: 1x)", "(min-device-pixel-ratio: 1)", "(hover: none)", "(monochrome)", "(height > 500px)", "(aspect-ratio < 1/1)", "(min-color: 9)", "(pointer: hover)", "(bogus > 1)", "(1px < 2px)", "screen and (width>=600px)", "screen and not (min-width: 9000px)", "only (min-width: 1px)", "not (bogus: 1)", "not bogus(1)", "(min-width: 1px) (max-width: 9000px)", "(min-width: 1px) and (min-width: 9000px) or (min-width: 1px)", "not (min-width: 9000px) and (min-width: 1px)", "(not(min-width: 9000px))", "not not print"]) assert.equal(await media(q), false, q);
});

test("without a container the rule doesn't count, and units go by the page", async () => {
  const words = await print(`@container (width>1px){p{padding-left:50px}}b{margin-left:50cqw}</style><p>x<p><b>y</b>`);
  assert.deepEqual(words.map((w) => w.x), [0, 300]);
});

test("rules that never settle end", async () => {
  // Each layout undoes what the one before it did.
  const words = await print(`section{container-type:inline-size;display:flex}article{container-type:inline-size;flex:1}@container (width>500px){article{padding-left:200px}}@container (width<500px){article p{display:none}}</style><section><article><p>x</p></article></section><p>end`);
  assert.equal(words.at(-1).s, "end");
});

test("boxes in boxes don't measure their text again on every level", async () => {
  // 60 tables in each other took 3.6 seconds, and longer the more text there was.
  const html = "<table><tr><td>".repeat(60) + "lorem ipsum dolor ".repeat(5000) + "</table>".repeat(60);
  await pdf(html, { tagged: false });
  const start = performance.now();
  await pdf(html, { tagged: false });
  assert.ok(performance.now() - start < 1000);
});

test("widths that were measured before a container had its size are measured again", async () => {
  const at = async (css) => read(await pdf(`<style>body{margin:0}.c{container-type:inline-size;width:400px}.f{display:flex}.w{font-size:10px}${css}</style><div class=c><div class=f><div class=f><div class=w>wide</div></div><b>next</b></div></div>`, { tagged: false })).pages[0].text.map((t) => t.x);
  assert.deepEqual(await at("@container (width > 300px){.w{font-size:40px}}"), await at(".w{font-size:40px}"));
});
