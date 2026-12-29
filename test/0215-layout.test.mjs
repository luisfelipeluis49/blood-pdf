// Wave 1A (0.2.15) regression tests: ID headroom, sparse Extra side-table, and HTML/CSS/layout correctness.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import puppeteer, { pdf } from "../js/mod.js";
import { objects, read } from "./read.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const PNG1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function render(html, opts = {}) {
  const warnings = [];
  const bytes = await pdf(`<!doctype html>${html}`, {
    tagged: false,
    compress: false,
    printBackground: true,
    onWarning: (w) => warnings.push(`${w.code}: ${w.message}`),
    ...opts,
  });
  return { bytes, doc: read(bytes), raw: Buffer.from(bytes).toString("latin1"), warnings };
}

test("table ID headroom and sparse Extra style side-table constants", () => {
  const tables = fs.readFileSync(path.join(root, "src/tables.blood"), "utf8");
  const get = (name) => Number(tables.match(new RegExp(`pub const ${name}: u(?:8|16) = (0x[0-9a-f]+|\\d+)`))?.[1]);
  const pShort = get("P_SHORT");
  const pMissing = get("P_MISSING");
  const pInk = get("P_INK");
  const pUnknown = get("P_UNKNOWN");
  const pInert = get("P_INERT");
  const anonTag = get("ANON_TAG");
  const tagPseudo = get("TAG_PSEUDO");
  const maxTag = Math.max(...[...tables.matchAll(/pub const TAG_(?!PSEUDO\b)[A-Z0-9_]+: u8 = (\d+)/g)].map((m) => Number(m[1])));
  const maxShort = Math.max(...[...tables.matchAll(/pub const P_[A-Z0-9_]+: u16 = (\d+)/g)].map((m) => Number(m[1])).filter((n) => n >= pShort && n < 60000));
  const maxKw = Math.max(...[...tables.matchAll(/pub const K_[A-Z0-9_]+: u(?:8|16) = (\d+)/g)].map((m) => Number(m[1])));

  assert.equal(pShort, 512);
  assert.ok(pShort - pMissing >= 200, `expected >=200 free longhands, got ${pShort - pMissing}`);
  assert.ok(1024 - maxShort >= 60, `expected >=60 free shorthands below 1024, got ${1024 - maxShort}`);
  assert.ok(pInk === 0xfffd && pUnknown === 0xfffe && pInert === 0xffff);
  assert.ok(tagPseudo - maxTag >= 100, `expected >=100 free tags, got ${tagPseudo - maxTag}`);
  assert.ok(anonTag > tagPseudo, `ANON_TAG (${anonTag}) must not collide with TAG_*`);
  assert.ok(65534 - maxKw >= 200, `expected >=200 free u16 keywords, got ${65534 - maxKw}`);

  const core = fs.readFileSync(path.join(root, "src/core.blood"), "utf8");
  assert.match(core, /pub struct Extra \{/);
  assert.match(core, /pub fn extra_get\(/);
  assert.match(core, /pub fn extra_set\(/);
  assert.match(tables, /pub const P_FIELD_SIZING: u16 = /);
});

test("raw_end requires valid closing tag boundary", async () => {
  const { doc, warnings } = await render(
    `<title>a</titlex>b</title>` +
    `<script>var s = "</scriptx></script-foo>";</script>` +
    `<style>/* </stylex> */ p{color:#ff0000}</style>` +
    `<textarea>hi</textareax>ok</textarea>` +
    `<p>after</p><script>1</script ><p>ws</p><script>2</script/><p>slash</p>`,
    { metadata: undefined },
  );
  assert.deepEqual(warnings, []);
  const words = doc.pages[0].text.map((t) => t.s);
  assert.ok(words.includes("after"), words.join(" "));
  assert.ok(words.includes("ws"), words.join(" "));
  assert.ok(words.includes("slash"), words.join(" "));
  assert.ok(!words.some((w) => w.includes("var")), `script leaked: ${words.join(" ")}`);
  assert.ok(words.some((w) => w.includes("</textareax>ok")), `textarea truncated early: ${words.join(" ")}`);
  const info = objects((await render(`<title>a</titlex>b</title><p>x</p>`)).bytes)[4].dict;
  const titleHex = info.match(/\/Title<([0-9A-F]+)>/);
  assert.ok(titleHex, info);
  const titleBuf = Buffer.from(titleHex[1], "hex").subarray(2);
  let title = "";
  for (let i = 0; i < titleBuf.length; i += 2) title += String.fromCharCode(titleBuf.readUInt16BE(i));
  assert.equal(title, "a</titlex>b");
});

test("xml:lang fallback with lang taking precedence", async () => {
  const langOf = (bytes) => {
    const m = Buffer.from(bytes).toString("latin1").match(/\/Lang<([0-9A-F]+)>/);
    assert.ok(m);
    const b = Buffer.from(m[1], "hex").subarray(2);
    let s = "";
    for (let i = 0; i < b.length; i += 2) s += String.fromCharCode(b.readUInt16BE(i));
    return s;
  };
  assert.equal(langOf(await pdf(`<!doctype html><html xml:lang="de"><body><p>Hallo</p></body></html>`, { tagged: true, compress: false })), "de");
  assert.equal(langOf(await pdf(`<!doctype html><html lang="fr" xml:lang="de"><body><p>Bonjour</p></body></html>`, { tagged: true, compress: false })), "fr");
});

test("has_cq does not false-match URLs or identifiers and matches real cq units", async () => {
  const { doc, warnings } = await render(
    `<style>body{margin:0}.u{width:40px;height:40px;background:url(img1cq.png)}.c{container-type:inline-size;width:200px}.k{margin-left:10cqw}.ku{margin-left:10CQW}.bad{margin-left:0}</style>` +
    `<div class=u></div><div class=c><p class=k>a</p><p class=ku>b</p></div>`,
    { assets: { "img1cq.png": Buffer.from(PNG1.split(",")[1], "base64") } },
  );
  assert.deepEqual(warnings, []);
  const xs = Object.fromEntries(doc.pages[0].text.map((t) => [t.s, Math.round(t.x / 0.75)]));
  assert.equal(xs.a, 20);
  assert.equal(xs.b, 20);

  // Confirm URL containing "1cq" / "1cqw" does not fail or falsely enable container resolution.
  const noCq = await render(
    `<style>body{margin:0}.bg{background:url(1cqw.png) no-repeat;width:100px;height:20px}.s::before{content:"1cqw"}</style><div class=bg></div><p class=s>z</p>`,
    { assets: { "1cqw.png": Buffer.from(PNG1.split(",")[1], "base64") } },
  );
  assert.deepEqual(noCq.warnings, []);
  assert.ok(noCq.doc.pages[0].text.some((t) => t.s.includes("1cqw")));
});

test("supports_decl validates P_INERT, P_INK, P_MISSING, field-sizing, and tab-size", async () => {
  const cases = [
    ["cursor: pointer", true],
    ["cursor: 12345", false],
    ["cursor: bogus", false],
    ["isolation: isolate", true],
    ["isolation: banana", false],
    ["fill: red", true],
    ["fill: notacolor", false],
    ["fill-rule: evenodd", true],
    ["fill-rule: zig", false],
    ["stroke-width: 2px", true],
    ["stroke-width: -2px", false],
    ["column-fill: balance", true],
    ["column-fill: auto", false],
    ["column-fill: initial", true],
    ["column-fill: bogus", false],
    ["empty-cells: show", true],
    ["empty-cells: hide", false],
    ["empty-cells: initial", true],
    ["empty-cells: flex", false],
    ["perspective: none", true],
    ["perspective: 9px", false],
    ["perspective: initial", true],
    ["field-sizing: content", true],
    ["field-sizing: fixed", true],
    ["field-sizing: bogus", false],
    ["tab-size: 24px", true],
    ["tab-size: 4", true],
    ["tab-size: -4px", false],
    ["tab-size: 50%", false],
  ];
  for (const [decl, want] of cases) {
    const { doc, warnings } = await render(
      `<style>body{margin:0}p{margin:0}@supports (${decl}){p{padding-left:40px}}</style><p>x</p>`,
    );
    assert.deepEqual(warnings, [], decl);
    const x = Math.round(doc.pages[0].text[0].x / 0.75);
    assert.equal(x === 40, want, `@supports (${decl}) expected ${want}, got x=${x}`);
  }
});

test("light-dark(a, b) follows prefers-color-scheme", async () => {
  const html = `<!doctype html><style>p{color:light-dark(rgb(255, 0, 0), rgb(0, 0, 255))}</style><p>c</p>`;
  const page = await (await puppeteer.launch()).newPage();
  await page.setContent(html);
  const light = Buffer.from(await page.pdf({ tagged: false, compress: false })).toString("latin1");
  assert.match(light, /1 0 0 rg/);
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  const dark = Buffer.from(await page.pdf({ tagged: false, compress: false })).toString("latin1");
  assert.match(dark, /0 0 1 rg/);
  const bad = await render(`<style>p{color:light-dark(red)}</style><p>c</p>`);
  assert.doesNotMatch(bad.raw, /1 0 0 rg/);
});

test("tab-size accepts length units, inherits, and allows numeric override", async () => {
  const { doc, warnings } = await render(
    `<style>body{margin:0;font:12px Courier}pre{margin:0}.a{tab-size:40px}.b{tab-size:80px}.z{tab-size:0px}.ov{tab-size:2}</style>` +
    `<pre class=a>\tA</pre><pre class=b>\tB</pre><pre class=z>\tZ</pre>` +
    `<pre class=b><span>\tI</span></pre><pre class=b><span class=ov>\tO</span></pre>`,
  );
  assert.deepEqual(warnings, []);
  const xs = Object.fromEntries(doc.pages[0].text.map((t) => [t.s.trim(), Math.round(t.chars.at(-1).x / 0.75)]));
  assert.equal(xs.Z, 0);
  assert.ok(xs.A > 25 && xs.A < 55, `tab-size:40px -> ${xs.A}`);
  assert.ok(xs.B > xs.A + 25, `tab-size:80px (${xs.B}) should exceed 40px (${xs.A})`);
  assert.equal(xs.I, xs.B, "inherited tab-size:80px");
  assert.ok(xs.O < xs.A, `numeric override tab-size:2 (${xs.O}) should be narrower than 40px (${xs.A})`);
});

test("display: contents flattens block, inline, and table layouts without drawing a box", async () => {
  // Block & inline: no red border / yellow background / padding gap.
  const bi = await render(
    `<style>body{margin:0;font:12px Arial}p{margin:0}.c{display:contents;border:10px solid rgb(255,0,0);padding:30px;background:rgb(255,255,0)}</style>` +
    `<div><div class=c><p>First</p><p>Second</p></div></div>` +
    `<p>hi <span class=c>mid</span> end</p>`,
  );
  assert.deepEqual(bi.warnings, []);
  assert.doesNotMatch(bi.raw, /1 0 0 (?:rg|RG)|1 1 0 rg/, "display:contents must not paint border or background");
  const first = bi.doc.pages[0].text.find((t) => t.s === "First");
  const second = bi.doc.pages[0].text.find((t) => t.s === "Second");
  const hi = bi.doc.pages[0].text.find((t) => t.s === "hi ");
  const mid = bi.doc.pages[0].text.find((t) => t.s === "mid");
  assert.ok(hi && mid);
  assert.equal(Math.round(first.x / 0.75), 0);
  assert.equal(Math.round(second.x / 0.75), 0);
  assert.ok(Math.round((mid.x - hi.x) / 0.75) < 25, `inline display:contents must not add padding gap: hi=${hi.x} mid=${mid.x}`);

  // Table: tbody and CSS table wrapper with display:contents align columns properly.
  const tb = await render(
    `<style>body{margin:0;font:12px Arial}table{border-collapse:collapse}td{padding:0 10px 0 0}</style>` +
    `<table><tbody style="display:contents"><tr><td>A1</td><td>B1</td></tr></tbody><tr><td>A2</td><td>B2</td></tr></table>`,
  );
  assert.deepEqual(tb.warnings, []);
  const pos = Object.fromEntries(tb.doc.pages[0].text.map((t) => [t.s, Math.round(t.x / 0.75)]));
  assert.equal(pos.A1, pos.A2);
  assert.equal(pos.B1, pos.B2);
  assert.ok(pos.B1 > pos.A1);

  // Absolute display:contents does not turn into a positioned box.
  const abs = await render(`<style>body{margin:0}</style><div><div style="display:contents;position:absolute;left:200px"><p>Flat</p></div></div>`);
  assert.equal(Math.round(abs.doc.pages[0].text[0].x / 0.75), 0);
});

test("select unclosed optgroup and hr inside select do not leak optgroup indent", async () => {
  const closed = await render(
    `<style>body{margin:0;font:12px Arial}</style>` +
    `<select><optgroup label="G"><option>One<hr><option>MuchLongerOptionTwo</select><span>A</span>` +
    `<br><select><option>One<option>MuchLongerOptionTwo</select><span>B</span>`,
  );
  const xs = Object.fromEntries(closed.doc.pages[0].text.filter((t) => t.s === "A" || t.s === "B").map((t) => [t.s, Math.round(t.x / 0.75)]));
  assert.equal(xs.A, xs.B, `hr must close optgroup in closed select: A=${xs.A} B=${xs.B}`);

  const list = await render(
    `<style>body{margin:0;font:12px Arial}</style>` +
    `<select size="3"><optgroup label="G"><option>One<hr><option>Two</select>`,
  );
  const opt1 = list.doc.pages[0].text.find((t) => t.s === "One");
  const opt2 = list.doc.pages[0].text.find((t) => t.s === "Two");
  assert.ok(opt2.x < opt1.x, `option after hr in list select must not be indented under optgroup: One=${opt1.x} Two=${opt2.x}`);
});

test("fieldset disabled exempts nested descendants inside first direct legend only", async () => {
  const { doc, raw } = await render(
    `<style>input:disabled{color:#ff0000}input:enabled{color:#0000ff}</style>` +
    `<fieldset disabled>` +
    `<legend><div><span><input value="NestedOK"></span></div></legend>` +
    `<legend><input value="SecondOff"></legend>` +
    `<input value="BodyOff">` +
    `</fieldset>` +
    `<fieldset disabled><legend><fieldset disabled><input value="InnerOff"></fieldset></legend></fieldset>`,
  );
  const colorOf = (word) => {
    const idx = raw.indexOf(`(${word})`);
    assert.ok(idx > 0, `missing ${word}`);
    const before = raw.slice(0, idx);
    return [...before.matchAll(/(\d+(?:\.\d+)? \d+(?:\.\d+)? \d+(?:\.\d+)?) rg/g)].at(-1)?.[1];
  };
  assert.equal(colorOf("NestedOK"), "0 0 1");
  assert.equal(colorOf("SecondOff"), "1 0 0");
  assert.equal(colorOf("BodyOff"), "1 0 0");
  assert.equal(colorOf("InnerOff"), "1 0 0");
});

test("details shows marker only on first direct summary and hides non-first summaries when closed", async () => {
  const closed = await render(`<details><summary>First</summary><summary>Second</summary><div><p>Hidden</p></div></details>`);
  const cw = closed.doc.pages[0].text.map((t) => t.s);
  assert.deepEqual(cw, ["First"]);

  const open = await render(`<details open><summary>First</summary><summary>Second</summary><p>Shown</p></details>`);
  const ow = open.doc.pages[0].text.map((t) => t.s);
  assert.deepEqual(ow, ["First", "Second", "Shown"]);
  // Only one disclosure triangle path (a 3-vertex closed polygon: m ... l ... l h f).
  const triangles = open.raw.match(/\d+ \d+ m \d+ \d+ l \d+ \d+ l h\nf\b/g) ?? [];
  assert.equal(triangles.length, 1, `expected 1 summary marker triangle, got ${triangles.length}`);
});

test("dl/dd UA margins flip properly in vertical writing modes and RTL", async () => {
  const vDl = await render(
    `<style>body{margin:0;font:16px Arial}dt,dd{margin:0}</style>` +
    `<dl style="writing-mode:vertical-rl"><dt>T</dt></dl>`,
  );
  const tWord = vDl.doc.pages[0].text.find((t) => t.s === "T");
  // UA 1em block margin on vertical-rl <dl> moved off top edge to horizontal sides (x >= ~16px, top y near 0).
  assert.ok(tWord.x / 0.75 >= 14, `vertical-rl dl should have horizontal margin, got x=${tWord.x / 0.75}`);

  const vDd = await render(
    `<style>body{margin:0;font:16px Arial}</style>` +
    `<dl><dd style="writing-mode:vertical-rl">A</dd></dl>`,
  );
  const aWord = vDd.doc.pages[0].text.find((t) => t.s === "A");
  const topA = (vDd.doc.pages[0].height - aWord.y) / 0.75;
  assert.ok(topA >= 35, `vertical-rl dd should flip 40px inline-start margin to top, got top=${topA}`);

  const rtlDd = await render(
    `<style>body{margin:0;font:16px Arial}</style>` +
    `<dl dir="rtl" style="width:200px"><dd>R</dd></dl>`,
  );
  const rWord = rtlDd.doc.pages[0].text.find((t) => t.s === "R");
  assert.ok(rWord.x / 0.75 < 165, `rtl dd should keep 40px margin on right side, got x=${rWord.x / 0.75}`);
});

test("textarea wrap=off prevents wrapping and field-sizing: content sizes controls via Extra", async () => {
  const ta = await render(
    `<style>body{margin:0;font:12px Courier}</style>` +
    `<textarea wrap="off" cols="10" rows="3">abcdefghijk secondword thirdword</textarea>`,
  );
  assert.deepEqual(ta.warnings, []);
  const ys = new Set(ta.doc.pages[0].text.map((t) => Math.round(t.y)));
  assert.equal(ys.size, 1, `wrap=off must stay on a single line, got lines=${ys.size}`);

  const inp = await render(
    `<style>body{margin:0;font:12px Arial}.fs{field-sizing:content}</style>` +
    `<input value="Hi"><span>D1</span><br>` +
    `<input class=fs value="Hi"><span>S1</span><br>` +
    `<input class=fs value="Very very very long input text string value"><span>L1</span><br>` +
    `<select><option selected>Hi</option><option>Extremely wide unselected option</option></select><span>SD</span><br>` +
    `<select class=fs><option selected>Hi</option><option>Extremely wide unselected option</option></select><span>SF</span>`,
  );
  assert.deepEqual(inp.warnings, []);
  const xs = Object.fromEntries(inp.doc.pages[0].text.filter((t) => /^(D1|S1|L1|SD|SF)$/.test(t.s)).map((t) => [t.s, Math.round(t.x / 0.75)]));
  assert.ok(xs.S1 < xs.D1, `short field-sizing:content input (${xs.S1}) < default (${xs.D1})`);
  assert.ok(xs.L1 > xs.D1, `long field-sizing:content input (${xs.L1}) > default (${xs.D1})`);
  assert.ok(xs.SF < xs.SD, `field-sizing:content select (${xs.SF}) < default (${xs.SD})`);

  const taSize = await render(
    `<style>body{margin:0;font:12px Courier}</style>` +
    `<textarea>1\n2\n3\n4</textarea><div>belowA</div>` +
    `<textarea style="field-sizing:content">1\n2\n3\n4</textarea><div>belowB</div>`,
  );
  const by = (w) => taSize.doc.pages[0].text.find((t) => t.s === w).y;
  const hDefault = by("1") - by("belowA");
  const allBelowB = taSize.doc.pages[0].text.filter((t) => t.s === "belowB")[0].y;
  const all1 = taSize.doc.pages[0].text.filter((t) => t.s === "1").map((t) => t.y);
  const hContent = Math.min(...all1) - allBelowB;
  assert.ok(hContent > hDefault, `field-sizing:content 4-row textarea (${hContent}) should be taller than 2-row default (${hDefault})`);
});

test("@page forwards custom properties and direction to margin boxes; ::first-line uppercase keeps pageNumber live", async () => {
  const mp = await render(
    `<style>@page{size:200px 200px;margin:40px;direction:rtl;--accent:rgb(255,0,0);@top-center{content:"hi";color:var(--accent)}}</style><p>body</p>`,
    { preferCSSPageSize: true },
  );
  assert.deepEqual(mp.warnings, []);
  const hiIdx = mp.raw.indexOf("(hi)");
  assert.ok(hiIdx > 0, "margin box text missing");
  const hiColor = [...mp.raw.slice(0, hiIdx).matchAll(/(\d+(?:\.\d+)? \d+(?:\.\d+)? \d+(?:\.\d+)?) rg/g)].at(-1)?.[1];
  assert.equal(hiColor, "1 0 0", "@page custom property --accent must resolve in @top-center");

  // Multi-page header with ::first-line { text-transform: uppercase } and live pageNumber (1..12).
  const body = Array.from({ length: 12 }, (_, i) => `<p style="break-after:page">b${i + 1}</p>`).join("");
  const hdr = await render(
    `<html><body>${body}</body></html>`,
    {
      displayHeaderFooter: true,
      headerTemplate: `<style>.h::first-line{text-transform:uppercase}</style><div class=h style="font-size:10px">page <span class="pageNumber"></span></div>`,
      footerTemplate: `<span></span>`,
      margin: { top: "40px", bottom: "20px", left: "20px", right: "20px" },
    },
  );
  assert.deepEqual(hdr.warnings, []);
  assert.equal(hdr.doc.pages.length, 12);
  for (const p of [1, 2, 9, 10, 11, 12]) {
    const words = hdr.doc.pages[p - 1].text.map((t) => t.s);
    assert.ok(words.includes("PAGE"), `page ${p} header should be uppercased: ${words.join(" ")}`);
    assert.ok(words.includes(String(p)), `page ${p} pageNumber should stay live: ${words.join(" ")}`);
  }
});
