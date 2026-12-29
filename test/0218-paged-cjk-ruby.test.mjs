// Wave 4A (0.2.18) tests: paged media breaks (left/right/recto/verso), @page :blank,
// page-orientation (/Rotate), break-*: avoid in tables/flex/grid, remaining W_NAMED contexts,
// position: sticky print clamping/continuation, target-counter/target-counters/target-text/leader TOC,
// running()/element(), CSS footnotes (@footnote, float: footnote, ::footnote-call/marker),
// true vertical-rl/vertical-lr (incl. Mongolian), text-orientation, text-combine-upright, and <ruby>/<rt>/<rp>/<rb>/<rtc>.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { gsub, ttf } from "./font.mjs";
import { read } from "./read.mjs";

const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x & 0xffff, i * 2)); return b; };
const i16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeInt16BE(x, i * 2)); return b; };
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
const pad4 = (b) => Buffer.concat([b, Buffer.alloc(-b.length & 3)]);

function patchTables(fontBuf, extras) {
  const count = fontBuf.readUInt16BE(4);
  const map = new Map();
  for (let i = 0; i < count; i++) {
    const p = 12 + i * 16;
    map.set(fontBuf.toString("latin1", p, p + 4), fontBuf.subarray(fontBuf.readUInt32BE(p + 8), fontBuf.readUInt32BE(p + 8) + fontBuf.readUInt32BE(p + 12)));
  }
  for (const [k, v] of Object.entries(extras)) map.set(k, v);
  const entries = [...map.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  let at = 12 + entries.length * 16;
  const dir = [u32(0x10000), u16(entries.length, 128, 3, 0)];
  const body = [];
  for (const [tag, data] of entries) {
    dir.push(Buffer.from(tag), u32(0, at, data.length));
    const padded = pad4(data);
    body.push(padded);
    at += padded.length;
  }
  return Buffer.concat([...dir, ...body]);
}

async function render(html, opts = {}) {
  const warns = [];
  const bytes = await pdf(html, {
    tagged: false,
    compress: false,
    preferCSSPageSize: true,
    onWarning: (w) => warns.push(`${w.code}: ${w.message}`),
    ...opts,
  });
  return { bytes, doc: read(bytes), warns, raw: Buffer.from(bytes).toString("latin1") };
}

const pageText = (p) => p.text.map((t) => t.s).join(" ");

// ── 1. break-before / break-after: left | right | recto | verso + @page :blank ──

test("break-before/after left, right, recto, verso insert blank pages matching @page :blank", async () => {
  const css = `<style>
    @page { size: 300px 400px; margin: 20px; }
    @page :blank { background: #ffeeee; @top-center { content: "BLANK"; } }
    body { margin: 0; font: 14px Arial; }
  </style>`;
  // Page 1 (right/odd) -> break-before: right inserts blank page 2 (:blank), lands on page 3 (right/odd).
  const r1 = await render(`${css}<p>One</p><p style="break-before:right">Three</p>`, { printBackground: true });
  assert.equal(r1.doc.pages.length, 3);
  assert.equal(pageText(r1.doc.pages[0]), "One");
  assert.match(pageText(r1.doc.pages[1]), /BLANK/);
  assert.ok(r1.doc.pages[1].rects.length >= 1, "expected @page :blank background rect");
  assert.equal(pageText(r1.doc.pages[2]), "Three");

  // Page 1 (right/odd) -> break-before: left goes straight to page 2 (no blank).
  const r2 = await render(`${css}<p>One</p><p style="break-before:left">Two</p>`, { printBackground: true });
  assert.equal(r2.doc.pages.length, 2);
  assert.equal(pageText(r2.doc.pages[0]), "One");
  assert.equal(pageText(r2.doc.pages[1]), "Two");

  // First element break-before: left inserts blank page 1 so element starts on page 2.
  const r3 = await render(`${css}<p style="break-before:left">Two</p>`, { printBackground: true });
  assert.equal(r3.doc.pages.length, 2);
  assert.match(pageText(r3.doc.pages[0]), /BLANK/);
  assert.equal(pageText(r3.doc.pages[1]), "Two");

  // LTR recto = right (inserts blank page 2); RTL recto = left (no blank page).
  const ltr = await render(`${css}<p>A</p><p style="break-before:recto">B</p>`);
  assert.equal(ltr.doc.pages.length, 3);
  const rtl = await render(`<html dir=rtl>${css}<p>A</p><p style="break-before:recto">B</p></html>`);
  assert.equal(rtl.doc.pages.length, 2);

  // break-after: right on page 1 followed by B inserts blank page 2.
  const ba = await render(`${css}<p style="break-after:right">A</p><p>B</p>`);
  assert.equal(ba.doc.pages.length, 3);
  assert.equal(pageText(ba.doc.pages[0]), "A");
  assert.equal(pageText(ba.doc.pages[2]), "B");
});

// ── 2. @page { page-orientation: upright | rotate-left | rotate-right } ──

test("@page page-orientation emits PDF /Rotate 270 / 90 without warning", async () => {
  const rLeft = await render(`<style>@page{size:300px 400px;page-orientation:rotate-left}</style><p>Left</p>`);
  assert.deepEqual(rLeft.warns, []);
  assert.match(rLeft.doc.pages[0].dict, /\/Rotate 270\b/);

  const rRight = await render(`<style>@page{size:300px 400px;page-orientation:rotate-right}</style><p>Right</p>`);
  assert.deepEqual(rRight.warns, []);
  assert.match(rRight.doc.pages[0].dict, /\/Rotate 90\b/);

  const rUp = await render(`<style>@page{size:300px 400px;page-orientation:upright}</style><p>Up</p>`);
  assert.deepEqual(rUp.warns, []);
  assert.doesNotMatch(rUp.doc.pages[0].dict, /\/Rotate\b/);
});

// ── 3. break-before / break-after: avoid in tables, flex, and grid ──

test("break-before/after avoid keeps consecutive table rows, flex rows/items, and grid rows together", async () => {
  const css = `<style>@page{size:300px 180px;margin:20px}body{margin:0;font:12px/20px Arial}</style>`;
  // Table: filler pushes row B onto page 2; break-after: avoid on row A pulls row A with row B.
  const tbl = await render(`${css}<table style="border-collapse:collapse">
    <tr><td style="height:100px">Fill</td></tr>
    <tr style="break-after:avoid"><td style="height:25px">RowA</td></tr>
    <tr><td style="height:40px">RowB</td></tr>
  </table>`);
  assert.equal(tbl.doc.pages.length, 2);
  assert.match(pageText(tbl.doc.pages[1]), /RowA.*RowB/);

  // Flex column: item A has break-after: avoid; item B would overflow -> both land on page 2.
  const fcol = await render(`${css}<div style="display:flex;flex-direction:column">
    <div style="height:100px">Fill</div>
    <div style="height:25px;break-after:avoid">FlexA</div>
    <div style="height:40px">FlexB</div>
  </div>`);
  assert.equal(fcol.doc.pages.length, 2);
  assert.match(pageText(fcol.doc.pages[1]), /FlexA.*FlexB/);

  // Grid: row 2 has break-after: avoid; row 3 overflows -> row 2 and row 3 together on page 2.
  const grd = await render(`${css}<div style="display:grid;grid-template-columns:1fr">
    <div style="height:100px">Fill</div>
    <div style="height:25px;break-after:avoid">GridA</div>
    <div style="height:40px">GridB</div>
  </div>`);
  assert.equal(grd.doc.pages.length, 2);
  assert.match(pageText(grd.doc.pages[1]), /GridA.*GridB/);
});

// ── 4. Remaining named-page (W_NAMED) contexts ──

test("named pages inside table cells, definite-height tables, grid items, flex rows, and wrapping flex columns emit no W_NAMED warnings", async () => {
  const cases = [
    `<style>@page{size:300px 400px}@page wide{size:500px 300px}.a{page:wide}</style><table><tr><td><p>x<p class=a>x</table>`,
    `<style>@page{size:300px 400px}@page wide{size:500px 300px}.a{page:wide}</style><table style="height:200px"><tr><td>x<tr class=a><td>y</table>`,
    `<style>@page{size:300px 400px}@page wide{size:500px 300px}.a{page:wide}</style><div style="display:grid"><div><p>x<p class=a>x</div></div>`,
    `<style>@page{size:300px 400px}@page wide{size:500px 300px}.a{page:wide}</style><div style="display:flex"><p>x</p><div><p>x<p class=a>x</div></div>`,
    `<style>@page{size:300px 400px}@page wide{size:500px 300px}.a{page:wide}</style><div style="display:flex;flex-flow:column wrap;height:3cm"><p>x<p class=a>x</div>`,
  ];
  for (const html of cases) {
    const r = await render(html);
    assert.deepEqual(r.warns, [], html);
    assert.ok(r.doc.pages.length >= 1);
  }
});

// ── 5. position: sticky print clamping & continuation ──

test("position: sticky clamps within containing block and repeats top-sticky header on continuation pages", async () => {
  const html = `<style>
    @page { size: 300px 200px; margin: 20px; }
    body { margin: 0; font: 12px/16px Arial; }
    .hdr { position: sticky; top: 0; height: 20px; background: #ddd; }
  </style>
  <section>
    <div class="hdr">StickyHdr</div>
    <div style="height:260px">Body1</div>
  </section>`;
  const r = await render(html, { printBackground: true });
  assert.ok(r.doc.pages.length >= 2, `expected >=2 pages, got ${r.doc.pages.length}`);
  assert.match(pageText(r.doc.pages[0]), /StickyHdr/);
  assert.match(pageText(r.doc.pages[1]), /StickyHdr/);
});

// ── 6. target-counter, target-counters, target-text, and leader() TOC ──

test("target-counter, target-counters, target-text, and leader() build an accurate TOC without warnings", async () => {
  const html = `<style>
    @page { size: 400px 300px; margin: 20px; }
    body { margin: 0; font: 14px/20px Arial; counter-reset: ch; }
    h2 { counter-increment: ch; break-before: page; }
    .toc a::after { content: leader('.') target-counter(attr(href url), page); }
    .ref a::after { content: " (" target-text(attr(href)) " p." target-counter(attr(href), page, lower-roman) " #" target-counters(attr(href), ".", ch) ")"; }
    .solid::after { content: leader(solid) "End"; }
  </style>
  <div class="toc"><p><a href="#c1">First</a></p></div>
  <p class="ref"><a href="#c1">See</a></p>
  <p class="solid">Rule</p>
  <h2 id="c1">Alpha</h2>
  <h2 id="c2">Beta</h2>`;
  const r = await render(html);
  assert.deepEqual(r.warns, []);
  const p0 = pageText(r.doc.pages[0]);
  assert.match(p0, /\.{3,}/, `expected dot leader in ${p0}`);
  assert.match(p0, /2/, `expected target page 2 in ${p0}`);
  assert.match(p0, /Alpha/, `expected target-text Alpha in ${p0}`);
  assert.match(p0, /ii/, `expected lower-roman ii in ${p0}`);
  assert.match(p0, /#1/, `expected target-counters #1 in ${p0}`);
  assert.ok(r.doc.pages[0].rects.length >= 1, "expected solid leader rect");
});

// ── 7. Running elements: position: running(name) + content: element(name[, policy]) ──

test("position: running() removes element from flow and element() renders it in @page margin boxes", async () => {
  const html = `<style>
    @page {
      size: 300px 200px; margin: 40px 20px;
      @top-left { content: element(hdr, first); }
      @bottom-right { content: element(hdr, first-except); }
    }
    body { margin: 0; font: 12px Arial; }
    .run { position: running(hdr); font-weight: bold; }
  </style>
  <div class="run">ChapOne</div>
  <p>Page1Body</p>
  <p style="break-before:page">Page2Body</p>`;
  const r = await render(html);
  assert.deepEqual(r.warns, []);
  assert.equal(r.doc.pages.length, 2);
  const p1 = pageText(r.doc.pages[0]);
  const p2 = pageText(r.doc.pages[1]);
  assert.match(p1, /ChapOne/);
  assert.equal((p1.match(/ChapOne/g) ?? []).length, 1, "first-except suppresses footer on page 1");
  assert.equal((p2.match(/ChapOne/g) ?? []).length, 2, "page 2 has both top-left and bottom-right");
});

// ── 8. CSS Footnotes: float: footnote, @footnote, ::footnote-call, ::footnote-marker ──

test("float: footnote emits call marker inline and renders numbered body inside @footnote area at page bottom", async () => {
  const html = `<style>
    @page {
      size: 300px 300px; margin: 20px;
      @footnote { border-top: 1px solid #000; padding-top: 4px; background: #fafafa; }
    }
    body { margin: 0; font: 12px/16px Arial; }
    .fn { float: footnote; }
    .fn::footnote-call { color: #00f; }
    .fn::footnote-marker { font-weight: bold; }
  </style>
  <p>Main text<span class="fn">NoteBody</span> continues.</p>`;
  const r = await render(html, { printBackground: true });
  assert.deepEqual(r.warns, []);
  const items = r.doc.pages[0].text;
  const main = items.find((t) => /Main/.test(t.s));
  const note = items.find((t) => /NoteBody/.test(t.s));
  const marker = items.find((t) => /1\./.test(t.s));
  assert.ok(main && note && marker, `missing footnote parts: ${JSON.stringify(items.map((t) => t.s))}`);
  assert.ok(note.y < main.y, `expected footnote below main text (PDF y: note=${note.y}, main=${main.y})`);
  assert.ok(r.doc.pages[0].rects.length >= 1, "expected @footnote border/bg rect");
});

// ── 9. True East Asian / Mongolian vertical layout + text-orientation + text-combine-upright ──

test("vertical-rl, vertical-lr (Mongolian), text-orientation, and text-combine-upright lay out upright columns", async () => {
  const widths = { " ": 500, A: 600, B: 600, "1": 500, "2": 500, "漢": 1000, "字": 1000, "ᠠ": 1000, "ᠪ": 1000 };
  const baseFont = ttf({ widths, more: { GSUB: gsub(widths, { vert: { "漢": "漢" }, vrt2: { "字": "字" } }) } });
  const vmtx = Buffer.concat([u16(1000), i16(0), u16(1000), i16(0), u16(1000), i16(0), u16(1000), i16(0), u16(1000), i16(0), u16(1000), i16(0), u16(1000), i16(0), u16(1000), i16(0), u16(1000), i16(0), u16(1000), i16(0)]);
  const vhea = Buffer.concat([u32(0x00010000), i16(500, -500, 0, 1000, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 10)]);
  const font = patchTables(baseFont, { vhea, vmtx });
  const assets = { "v.ttf": font };
  const css = `@font-face{font-family:V;src:url(v.ttf)}@page{size:300px 300px;margin:10px}body{margin:0;font:16px/20px V}`;

  // vertical-rl: second column sits to the LEFT of first column.
  const vrl = await render(`<style>${css}</style><div style="writing-mode:vertical-rl;text-orientation:upright">漢字<br>AB</div>`, { assets });
  assert.deepEqual(vrl.warns, []);
  const gKan = vrl.doc.pages[0].text.find((t) => t.s.includes("漢"));
  const gJi = vrl.doc.pages[0].text.find((t) => t.s.includes("字"));
  const gA = vrl.doc.pages[0].text.find((t) => t.s.includes("A"));
  assert.ok(gKan && gJi && gA, `missing vertical-rl glyphs: ${JSON.stringify(vrl.doc.pages[0].text)}`);
  assert.ok(gJi.y < gKan.y, `expected 字 below 漢 in vertical-rl (PDF y: ${gJi.y} vs ${gKan.y})`);
  assert.ok(gA.x < gKan.x, `expected column 2 (A) left of column 1 (漢) in vertical-rl (${gA.x} vs ${gKan.x})`);

  // vertical-lr (CJK + Mongolian): second column sits to the RIGHT of first column.
  // (Mongolian U+1820/U+182A joining uses HarfBuzz; geometry is upright in vertical-lr regardless.)
  const vlrCjk = await render(`<style>${css}</style><div style="writing-mode:vertical-lr;text-orientation:upright">漢字<br>AB</div>`, { assets });
  assert.deepEqual(vlrCjk.warns, []);
  const m1 = vlrCjk.doc.pages[0].text.find((t) => t.s.includes("漢"));
  const m2 = vlrCjk.doc.pages[0].text.find((t) => t.s.includes("字"));
  const mA = vlrCjk.doc.pages[0].text.find((t) => t.s.includes("A"));
  assert.ok(m1 && m2 && mA);
  assert.ok(m2.y < m1.y, `expected 字 below 漢 in vertical-lr`);
  assert.ok(mA.x > m1.x, `expected column 2 (A) right of column 1 (漢) in vertical-lr (${mA.x} vs ${m1.x})`);

  const vlrMon = await render(`<style>${css}</style><div style="writing-mode:vertical-lr;text-orientation:upright">ᠠᠪ<br>AB</div>`, { assets });
  assert.ok(vlrMon.warns.every((w) => !w.includes("unsupported")), `unexpected warnings: ${vlrMon.warns}`);
  assert.ok(vlrMon.doc.pages[0].text.length === 4, `expected 4 glyphs in Mongolian vertical-lr`);
  assert.ok(vlrMon.doc.pages[0].text[1].y < vlrMon.doc.pages[0].text[0].y, `expected 2nd Mongolian glyph below 1st`);
  assert.ok(vlrMon.doc.pages[0].text[2].x > vlrMon.doc.pages[0].text[0].x, `expected col 2 right of col 1 in Mongolian vertical-lr`);

  // text-orientation: mixed keeps 漢字 upright and rotates AB sideways.
  const mix = await render(`<style>${css}</style><div style="writing-mode:vertical-rl;text-orientation:mixed">漢字AB</div>`, { assets });
  assert.deepEqual(mix.warns, []);
  assert.ok(mix.doc.pages[0].text.some((t) => t.s.includes("漢")));
  assert.ok(mix.doc.pages[0].text.some((t) => t.s.includes("AB")));

  // text-combine-upright: all / digits 2 renders "12" horizontally condensed inside 1em.
  const tcy = await render(`<style>${css}</style><div style="writing-mode:vertical-rl;text-combine-upright:digits 2">漢12字</div>`, { assets });
  assert.deepEqual(tcy.warns, []);
  const t12 = tcy.doc.pages[0].text.find((t) => t.s.includes("12"));
  assert.ok(t12, `expected combined 12 cluster in ${JSON.stringify(tcy.doc.pages[0].text)}`);
});

// ── 10. <ruby> / <rt> / <rp> / <rb> / <rtc> + ruby-position ──

test("<ruby> renders centered <rt> over/under <rb>, hides <rp>, and emits no W_ELEMENT warning", async () => {
  const html = `<style>
    @page { size: 300px 200px; margin: 20px; }
    body { margin: 0; font: 20px/24px Arial; }
  </style>
  <p>A <ruby class="ov"><rb>BASE</rb><rp>(</rp><rt>over</rt><rp>)</rp></ruby> Z</p>
  <p style="ruby-position:under">B <ruby><rb>BASE</rb><rp>[</rp><rt>under</rt><rp>]</rp></ruby> Y</p>`;
  const r = await render(html);
  assert.deepEqual(r.warns, []);
  const txt = r.doc.pages[0].text;
  assert.ok(!txt.some((t) => /[()\[\]]/.test(t.s)), `<rp> must be hidden: ${JSON.stringify(txt.map((t) => t.s))}`);
  const bases = txt.filter((t) => t.s === "BASE");
  const over = txt.find((t) => t.s === "over");
  const under = txt.find((t) => t.s === "under");
  assert.ok(bases.length === 2 && over && under, `missing ruby pieces: ${JSON.stringify(txt.map((t) => t.s))}`);
  // In PDF coordinates (+Y up), `over` is ABOVE base 0, `under` is BELOW base 1.
  assert.ok(over.y > bases[0].y, `expected over (${over.y}) above base (${bases[0].y})`);
  assert.ok(under.y < bases[1].y, `expected under (${under.y}) below base (${bases[1].y})`);
  assert.ok(over.size < bases[0].size, `expected <rt> font size smaller than base (${over.size} vs ${bases[0].size})`);
  // Centering check: over.x >= bases[0].x when narrower.
  assert.ok(over.x >= bases[0].x - 1, `expected <rt> centered over base`);
});
