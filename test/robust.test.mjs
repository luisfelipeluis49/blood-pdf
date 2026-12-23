// Hostile and odd documents: they have to come out as a valid file, in time and memory that fit their size.
import assert from "node:assert/strict";
import { test } from "node:test";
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
      read(await pdf(html, { printBackground: true, ...options }));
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
  ["a mix", nest(24, '<div style="display:flex"><table><tr><td><div style="display:grid;height:100px"><span style="display:inline-block">', "</span></div></table></div>")],
  ["a footer", "x", { displayHeaderFooter: true, footerTemplate: nest(49, "<table><tr><td rowspan=2>", "</table>") }],
]);

all("long documents take time in proportion to their length", [
  ["columns that only spanning cells fill", `<table>${repeat(200, (i) => `<tr><td colspan=1000>${i}`)}</table>`],
  ["tabs", `<pre>${"\t".repeat(50000)}</pre>`],
  ["a word that breaks anywhere", `<p style="overflow-wrap:anywhere">${"x".repeat(400000)}`],
]);

test("tab stops", async () => {
  const { pages } = read(await pdf('<body style="margin:0"><pre style="font:10px/10px Courier;margin:0">a\tb\tc\n\t\td\nlonger text\tz</pre>'));
  const at = (c) => pages[0].text.flatMap((t) => t.chars).find((x) => x.c === c).x / 0.75 / 6;
  assert.deepEqual(["b", "c", "d", "z"].map((c) => Math.round(at(c))), [8, 16, 16, 16]);
});
