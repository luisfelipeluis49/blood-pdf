// Wave 3A (0.2.17): CSS Grid, Flexbox, aspect-ratio, Tables, and Multi-Column parity.
import assert from "node:assert/strict";
import { test } from "node:test";
import zlib from "node:zlib";
import { pdf } from "../js/mod.js";
import { read } from "./read.mjs";

const print = async (cssAndBody, opts = {}) =>
  read(await pdf(`<!doctype html><style>body{margin:0;font:12px Helvetica}${cssAndBody}`, { tagged: false, width: "600px", height: "400px", compress: false, printBackground: true, ...opts }));

const rawPdf = async (cssAndBody, opts = {}) => {
  const bytes = await pdf(`<!doctype html><style>body{margin:0;font:12px Helvetica}${cssAndBody}`, { tagged: false, width: "600px", height: "400px", compress: false, printBackground: true, ...opts });
  return Buffer.from(bytes).toString("latin1");
};

const warnsOf = async (cssAndBody, opts = {}) => {
  const seen = [];
  await pdf(`<!doctype html><style>body{margin:0;font:12px Helvetica}${cssAndBody}`, { tagged: false, width: "600px", height: "400px", onWarning: (w) => seen.push(`${w.code}: ${w.message}`), ...opts });
  return seen;
};

const textAt = (doc, page, str) => doc.pages[page].text.find((t) => t.s === str);
const px = (pt) => Math.round(pt / 0.75);
const topPx = (t, pageH = 400) => Math.round(pageH - t.y / 0.75);

/** 1x1 PNG helper for replaced-element aspect-ratio tests with explicit dimensions. */
function pngSolid(w, h) {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const out = Buffer.alloc(4);
    out.writeUInt32BE(crc(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, out]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3);
  const idat = zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

// ── 1. CSS Grid Parity ──────────────────────────────────────────────────────

test("grid named lines: multiple names, repeat(), span <name>, occurrences, negative index", async () => {
  const doc = await print(`
    .g{display:grid;width:400px;grid-template-columns:[start a] 100px [b c] 100px [a] 100px [end]}
    p{margin:0}
    .i1{grid-column:b / end}
    .i2{grid-column:a 2 / end}
    .i3{grid-column:start / span a}
  </style><div class=g><p class=i1>B</p><p class=i2>A2</p><p class=i3>S</p></div>`);
  assert.equal(px(textAt(doc, 0, "B").x), 100);
  assert.equal(px(textAt(doc, 0, "A2").x), 200);
  assert.equal(px(textAt(doc, 0, "S").x), 0);

  // Named lines inside repeat() and negative line occurrence.
  const rep = await print(`
    .g{display:grid;width:400px;grid-template-columns:repeat(4,[col] 100px)}
    p{margin:0}
    .x{grid-column:col 3 / col -1}
  </style><div class=g><p class=x>R</p></div>`);
  assert.equal(px(textAt(rep, 0, "R").x), 200);

  // Implicit area-start / area-end names from grid-template-areas.
  const areas = await print(`
    .g{display:grid;width:300px;grid-template-columns:100px 100px 100px;grid-template-rows:40px 40px;
      grid-template-areas:"hd hd side" "mn mn side"}
    p{margin:0}
    .x{grid-column:side-start / side-end;grid-row:hd-start / mn-end}
  </style><div class=g><p class=x>SIDE</p></div>`);
  assert.equal(px(textAt(areas, 0, "SIDE").x), 200);
});

test("grid minmax(min-content, ...) and minmax(max-content, ...) preserve intrinsic lower bounds", async () => {
  const doc = await print(`
    .g{display:grid;width:120px;grid-template-columns:minmax(max-content,1fr) 20px}
    .g2{display:grid;width:120px;grid-template-columns:minmax(min-content,1fr) 20px}
    p{margin:0;white-space:normal}
  </style>
  <div class=g><div>WWWWWWWWWW WWWWWWWWWW</div><p>X</p></div>
  <div class=g2><div>WWWWWWWWWW WWWWWWWWWW</div><p>Y</p></div>`);
  const xPos = px(textAt(doc, 0, "X").x);
  const yPos = px(textAt(doc, 0, "Y").x);
  // max-content lower bound keeps both words on one line (wider than min-content single word).
  assert.ok(xPos > yPos, `expected max-content track (${xPos}) > min-content track (${yPos})`);
});

test("grid repeat(auto-fit) collapses arbitrary empty tracks and repeat(auto-fill/auto-fit) works on rows", async () => {
  // Items placed at column 1 and column 4; empty columns 2 and 3 collapse (and gutters collapse).
  const doc = await print(`
    .g{display:grid;width:400px;column-gap:20px;grid-template-columns:repeat(auto-fit,80px)}
    p{margin:0}
    .a{grid-column:1}.b{grid-column:4}
  </style><div class=g><p class=a>A</p><p class=b>B</p></div>`);
  assert.equal(px(textAt(doc, 0, "A").x), 0);
  assert.equal(px(textAt(doc, 0, "B").x), 100); // 80 + single 20px gap

  // Definite-height grid with repeat(auto-fill, 50px) rows and explicit placement into row 3.
  const rows = await print(`
    .g{display:grid;width:200px;height:170px;row-gap:10px;grid-template-columns:200px;grid-template-rows:repeat(auto-fill,50px)}
    p{margin:0}
    .r1{grid-row:1}.r3{grid-row:3}
  </style><div class=g><p class=r1>ONE</p><p class=r3>THREE</p></div>`);
  const y1 = topPx(textAt(rows, 0, "ONE"));
  const y3 = topPx(textAt(rows, 0, "THREE"));
  assert.ok(Math.abs((y3 - y1) - 120) <= 2, `expected 2*(50+10)=120px between row 1 and row 3, got ${y3 - y1}`);
});

test("grid-template-areas rejects non-rectangular / disjoint / uneven definitions", async () => {
  // L-shaped area must be rejected so .side falls back to auto placement (col 1, not col 2).
  const lshape = await print(`
    .g{display:grid;width:300px;grid-template-columns:100px 100px 100px;
      grid-template-areas:"a a ." "a b ."}
    p{margin:0}
    .a{grid-area:a}.b{grid-area:b}
  </style><div class=g><p class=b>B</p><p class=a>A</p></div>`);
  // Valid rectangular would put B at col 2 (x=100); invalid drops areas so B auto-places at x=0.
  assert.equal(px(textAt(lshape, 0, "B").x), 0);

  // Uneven row length must be rejected.
  const uneven = await print(`
    .g{display:grid;width:300px;grid-template-columns:100px 100px 100px;
      grid-template-areas:"a b" "a b c"}
    p{margin:0}
    .c{grid-area:c}
  </style><div class=g><p class=c>C</p></div>`);
  assert.equal(px(textAt(uneven, 0, "C").x), 0);
});

test("grid spanning items distribute intrinsic minimums across fr tracks even when width is definite", async () => {
  const doc = await print(`
    .g{display:grid;width:100px;grid-template-columns:1fr 1fr 1fr}
    .sp{grid-column:1 / 3}
    .wide{width:160px;height:10px}
    p{margin:0}
  </style><div class=g><div class=sp><div class=wide></div></div><p>END</p></div>`);
  // Spanning 160px across col 1 & 2 forces each >= 80px, pushing col 3 to >= 160px.
  const endX = px(textAt(doc, 0, "END").x);
  assert.ok(endX >= 158, `expected col 3 pushed to >=160px by spanning intrinsic min, got ${endX}`);
});

test("grid subgrid inherits parent track sizes, gaps, and line names with zero warnings", async () => {
  assert.deepEqual(await warnsOf(".g{display:grid;grid-template-columns:subgrid;grid-template-rows:subgrid}</style><div class=g></div>"), []);
  const doc = await print(`
    .outer{display:grid;width:440px;column-gap:20px;row-gap:15px;
      grid-template-columns:[p0] 80px [p1] 140px [p2] 180px [p3];
      grid-template-rows:40px 60px}
    .inner{display:grid;grid-column:2 / 4;grid-row:1 / 3;
      grid-template-columns:subgrid [s0] [s1] [s2];
      grid-template-rows:subgrid}
    .c1{grid-column:p2 / p3;grid-row:2}
    .c2{grid-column:s0 / s1;grid-row:1}
    p{margin:0}
  </style><div class=outer><div class=inner><p class=c1>IN2</p><p class=c2>IN1</p></div></div>`);
  // Outer col 2 starts at 80+20=100 (width 140), gap 20, col 3 starts at 260 (width 180).
  assert.equal(px(textAt(doc, 0, "IN1").x), 100);
  assert.equal(px(textAt(doc, 0, "IN2").x), 260);
  // Row 1 is 40px + 15px gap -> row 2 starts 55px below row 1.
  const dy = topPx(textAt(doc, 0, "IN2")) - topPx(textAt(doc, 0, "IN1"));
  assert.ok(Math.abs(dy - 55) <= 2, `expected subgrid row 2 offset 55px, got ${dy}`);
});

// ── 2. Flexbox & aspect-ratio Parity ────────────────────────────────────────

test("aspect-ratio supports auto <ratio>, width-from-height, box-sizing, min/max, and replaced elements", async () => {
  // Width-from-height on non-replaced box: height 80px, aspect-ratio 2/1 -> width 160px.
  const doc = await print(`
    .r{height:80px;aspect-ratio:2/1;background:#ff0000}
    .after{display:flex}
    .c{height:80px;padding:10px;box-sizing:content-box;aspect-ratio:2/1}
    .cmax{height:80px;aspect-ratio:3/1;max-width:120px}
    p{margin:0}
  </style>
  <div class=after><div class=r></div><p>A</p></div>
  <div class=after><div class=c></div><p>B</p></div>
  <div class=after><div class=cmax></div><p>C</p></div>`);
  assert.equal(px(textAt(doc, 0, "A").x), 160);
  // content-box: 80px content height * 2 = 160px content width + 20px horizontal padding = 180px.
  assert.equal(px(textAt(doc, 0, "B").x), 180);
  // max-width clamps transferred width 240px down to 120px.
  assert.equal(px(textAt(doc, 0, "C").x), 120);

  // Replaced element `aspect-ratio: auto 1/2`: intrinsic 100x50 (2:1) wins over fallback 1:2!
  const img = pngSolid(100, 50);
  const assets = { "r.png": img };
  const rep = await print(`
    .row{display:flex}
    img{height:60px;aspect-ratio:auto 1/2}
    p{margin:0}
  </style><div class=row><img src=r.png><p>IMG</p></div>`, { assets });
  assert.equal(px(textAt(rep, 0, "IMG").x), 120);
});

test("flexbox: flex-basis content, percentage row-gap in column, and align-items last baseline", async () => {
  // flex-basis: content ignores width: 20px and sizes to content.
  const fb = await print(`
    .f{display:flex;width:400px}
    .a{width:20px;flex:0 0 content}
    p{margin:0}
  </style><div class=f><div class=a>HelloWorld</div><p>NEXT</p></div>`);
  const nextX = px(textAt(fb, 0, "NEXT").x);
  assert.ok(nextX > 45, `expected flex-basis:content to ignore width:20px, got x=${nextX}`);

  // Percentage row-gap in flex-direction: column with definite height 200px, row-gap 10% = 20px.
  const rg = await print(`
    .f{display:flex;flex-direction:column;height:200px;row-gap:10%}
    .b{height:30px}
    p{margin:0;line-height:1}
  </style><div class=f><div class=b><p>T1</p></div><div class=b><p>T2</p></div></div>`);
  const dy = topPx(textAt(rg, 0, "T2")) - topPx(textAt(rg, 0, "T1"));
  assert.ok(Math.abs(dy - 50) <= 2, `expected 30 + 10%*200 = 50px gap, got ${dy}`);

  // align-items: last baseline aligns the LAST line of multi-line items.
  const lb = await print(`
    .f{display:flex;align-items:last baseline;width:300px}
    .one{width:80px;font-size:12px;line-height:16px}
    .two{width:80px;font-size:12px;line-height:16px}
    p{margin:0}
  </style><div class=f><div class=one><p>ONE</p></div><div class=two><p>L1</p><p>L2</p><p>L3</p></div></div>`);
  const yOne = textAt(lb, 0, "ONE").y;
  const yL3 = textAt(lb, 0, "L3").y;
  assert.ok(Math.abs(yOne - yL3) <= 1, `expected ONE aligned with L3 last baseline, got ${yOne} vs ${yL3}`);
});

// ── 3. Table Parity ─────────────────────────────────────────────────────────

test("table empty-cells: hide suppresses border and background of empty separated cells", async () => {
  assert.deepEqual(await warnsOf("td{empty-cells:hide}</style><table><tr><td>x</td></tr></table>"), []);
  const s = await rawPdf(`
    table{border-collapse:separate;border-spacing:4px;empty-cells:hide}
    td{width:40px;height:20px;background:#ff0000;border:2px solid #0000ff}
  </style><table><tr><td></td><td>ok</td></tr></table>`);
  // Only ONE cell paints red background (`1 0 0 rg`), not two.
  const redFills = s.match(/1 0 0 rg/g) ?? [];
  assert.equal(redFills.length, 1, `expected empty cell bg hidden, found ${redFills.length} red fills`);
});

test("table min-height distributes extra height and max-height caps height/clips when overflow hidden", async () => {
  const doc = await print(`
    table{min-height:200px;border-collapse:collapse}
    td{padding:0;vertical-align:top}
  </style><table><tr><td>R1</td></tr><tr><td>R2</td></tr></table><p>AFTER</p>`);
  const yR1 = topPx(textAt(doc, 0, "R1"));
  const yAfter = topPx(textAt(doc, 0, "AFTER"));
  assert.ok(yAfter - yR1 >= 195, `expected table min-height >= 200px, got ${yAfter - yR1}`);

  const capped = await print(`
    table{height:300px;max-height:100px;border-collapse:collapse}
    td{padding:0}
  </style><table><tr><td>X</td></tr></table><p>END</p>`);
  const yX = topPx(textAt(capped, 0, "X"));
  const yEnd = topPx(textAt(capped, 0, "END"));
  assert.ok(yEnd - yX <= 115, `expected table max-height 100px to clamp height:300px, got ${yEnd - yX}`);
});

test("table renders multiple <caption> elements in document order (top and bottom)", async () => {
  const doc = await print(`
    table{border-collapse:collapse}
    .bot{caption-side:bottom}
  </style><table><caption>TOP1</caption><caption>TOP2</caption><caption class=bot>BOT1</caption><caption class=bot>BOT2</caption><tr><td>CELL</td></tr></table>`);
  const t1 = topPx(textAt(doc, 0, "TOP1"));
  const t2 = topPx(textAt(doc, 0, "TOP2"));
  const cell = topPx(textAt(doc, 0, "CELL"));
  const b1 = topPx(textAt(doc, 0, "BOT1"));
  const b2 = topPx(textAt(doc, 0, "BOT2"));
  assert.ok(t1 < t2 && t2 < cell && cell < b1 && b1 < b2, `expected TOP1 < TOP2 < CELL < BOT1 < BOT2, got ${t1},${t2},${cell},${b1},${b2}`);
});

test("table supports rowspan > 64 accurately", async () => {
  const rows = Array.from({ length: 80 }, (_, i) => `<tr>${i === 0 ? `<td rowspan=80 style="vertical-align:bottom">SPAN</td>` : ""}<td>R${i}</td></tr>`).join("");
  const doc = await print(`
    table{border-collapse:collapse}
    td{padding:0;line-height:10px;font-size:8px}
  </style><table>${rows}</table>`, { height: "1200px" });
  const ySpan = topPx(textAt(doc, 0, "SPAN"), 1200);
  const yLast = topPx(textAt(doc, 0, "R79"), 1200);
  assert.ok(Math.abs(ySpan - yLast) <= 3, `expected rowspan=80 bottom-aligned cell near R79 (${yLast}), got ${ySpan}`);
});

test("table visibility: collapse reclaims row height and column width", async () => {
  const doc = await print(`
    table{border-collapse:collapse}
    td{padding:0;line-height:20px;width:60px}
    .hide-r{visibility:collapse}
    .hide-c{visibility:collapse}
  </style><table>
    <colgroup><col><col class=hide-c><col></colgroup>
    <tr><td>A</td><td>B</td><td>C</td></tr>
    <tr class=hide-r><td>D</td><td>E</td><td>F</td></tr>
    <tr><td>G</td><td>H</td><td>I</td></tr>
  </table>`);
  assert.equal(textAt(doc, 0, "B"), undefined);
  assert.equal(textAt(doc, 0, "D"), undefined);
  assert.equal(px(textAt(doc, 0, "C").x), 60); // col 2 collapsed -> col 3 sits at 60px
  const dy = topPx(textAt(doc, 0, "G")) - topPx(textAt(doc, 0, "A"));
  assert.ok(Math.abs(dy - 20) <= 2, `expected collapsed row reclaimed, dy=${dy}`);
});

test("table <tr> and <tbody> visual effects: opacity, transform, position relative, box-shadow, overflow", async () => {
  const s = await rawPdf(`
    table{border-collapse:collapse}
    tr.fx{opacity:0.5;transform:translateX(20px);position:relative;top:10px;box-shadow:2px 2px 0 #ff0000;overflow:hidden}
    tbody.gfx{opacity:0.75}
    td{width:60px;height:20px;padding:0}
  </style><table><tbody class=gfx><tr class=fx><td>FX</td></tr></tbody></table>`);
  // Opacity emits ExtGState (/GS or /G), clip emits `W n`, transform emits `cm`, shadow emits red fill.
  assert.match(s, /\/ExtGState/);
  assert.match(s, /W n/);
  assert.match(s, /1 0 0 rg/);
  const doc = await print(`
    table{border-collapse:collapse}
    tr.rel{position:relative;left:30px;top:15px}
    td{padding:0;line-height:20px}
  </style><table><tr class=rel><td>MOVED</td></tr><tr><td>BASE</td></tr></table>`);
  assert.equal(px(textAt(doc, 0, "MOVED").x), 30);
});

test("table collapsed 3D borders emit two-tone groove/ridge/inset/outset shades", async () => {
  const s = await rawPdf(`
    table{border-collapse:collapse}
    td{width:60px;height:30px;border:6px groove #808080}
  </style><table><tr><td>G</td></tr></table>`);
  // Groove splits #808080 into dark (.173 g) and light (.831 g) tones.
  const grays = new Set(s.match(/\.\d+ g|0\.\d+ g|0\.\d+ 0\.\d+ 0\.\d+ rg/g) ?? []);
  assert.ok(grays.size >= 2, `expected two-tone groove border shades, found: ${[...grays].join(", ")}`);
});

// ── 4. Multi-Column Parity ──────────────────────────────────────────────────

test("column-fill: auto fills columns sequentially without balancing", async () => {
  assert.deepEqual(await warnsOf(".c{columns:2;column-fill:auto}</style><div class=c>x</div>"), []);
  const doc = await print(`
    .c{columns:2;column-fill:auto;width:400px;height:120px;column-gap:20px}
    p{margin:0;line-height:20px}
  </style><div class=c><p>L1</p><p>L2</p><p>L3</p></div>`);
  // Under balance, L3 would move to column 2; under auto with 120px height, all 3 lines stay in column 1!
  assert.equal(px(textAt(doc, 0, "L1").x), 0);
  assert.equal(px(textAt(doc, 0, "L3").x), 0);
});

test("nested column-span: all breaks out across all columns", async () => {
  const doc = await print(`
    .c{columns:2;width:400px;column-gap:20px}
    .sp{column-span:all}
    p,h2{margin:0;line-height:20px;font-size:12px}
  </style><div class=c><section><p>BEFORE1</p><p>BEFORE2</p><h2 class=sp>SPANNER</h2><p>AFTER1</p><p>AFTER2</p></section></div>`);
  const b1 = textAt(doc, 0, "BEFORE1");
  const b2 = textAt(doc, 0, "BEFORE2");
  const sp = textAt(doc, 0, "SPANNER");
  const a1 = textAt(doc, 0, "AFTER1");
  assert.ok(px(b2.x) > px(b1.x), `expected BEFORE1/BEFORE2 balanced across 2 columns: ${px(b1.x)}, ${px(b2.x)}`);
  assert.equal(px(sp.x), 0);
  assert.ok(topPx(sp) > topPx(b1) && topPx(a1) > topPx(sp), `expected BEFORE < SPANNER < AFTER vertically`);
});

test("cross-column I_CLIP and I_XFORM remain active across column breaks", async () => {
  const s = await rawPdf(`
    .c{columns:2;width:400px;height:60px;column-fill:auto;column-gap:20px}
    .xf{transform:translateX(12px);overflow:hidden}
    .big{width:260px;height:25px;background:#00ff00}
    p{margin:0;line-height:25px}
  </style><div class=c><div class=xf><div class=big><p>P1</p></div><p>P2</p><div class=big><p>P3</p></div><p>P4</p></div></div>`);
  const doc = read(Buffer.from(s, "latin1"));
  assert.equal(px(textAt(doc, 0, "P1").x), 12);
  assert.ok(px(textAt(doc, 0, "P4").x) >= 220, `expected P4 in col 2 shifted by translateX(12px), got ${px(textAt(doc, 0, "P4").x)}`);
  // Both columns retain the translateX(12px) transform (192 units) and clip (`W n`).
  assert.ok((s.match(/1 0 0 1 192 0 cm/g) ?? []).length >= 2, `expected transform in both columns`);
  assert.ok((s.match(/W n/g) ?? []).length >= 2, `expected clip in both columns`);
  assert.equal(doc.pages.length, 1, `expected no phantom empty page 2`);
});

test("box-decoration-break: clone clones borders in columns and tables", async () => {
  const colPdf = await rawPdf(`
    .c{columns:2;width:400px;height:60px;column-fill:auto;column-gap:20px}
    .b{border:4px solid #ff0000;padding:4px;box-decoration-break:clone}
    p{margin:0;line-height:24px}
  </style><div class=c><div class=b><p>A1</p><p>A2</p><p>A3</p></div></div>`);
  // Two columns => two separate cloned red 4-sided border sets (8 `re` rects).
  const colRects = colPdf.match(/ re\n/g) ?? [];
  assert.equal(colRects.length, 8, `expected 8 border rects across 2 columns, saw ${colRects.length}`);

  const rows = Array.from({ length: 12 }, (_, i) => `<tr><td>R${i}</td></tr>`).join("");
  const tblRaw = await rawPdf(`
    table{border:4px solid #0000ff;padding:6px;box-decoration-break:clone;border-collapse:separate}
    td{line-height:20px;padding:0}
  </style><table>${rows}</table>`, { height: "160px" });
  const tblDoc = read(Buffer.from(tblRaw, "latin1"));
  assert.ok(tblDoc.pages.length >= 2, `expected table spanning >= 2 pages`);
  const blueFills = tblRaw.match(/0 0 1 rg/g) ?? [];
  assert.ok(blueFills.length >= 2, `expected cloned blue table border on each page, saw ${blueFills.length}`);
});

test("3D column-rule-style emits double and beveled rules", async () => {
  const dbl = await rawPdf(`
    .c{columns:2;width:400px;column-gap:20px;column-rule:6px double #000000}
    p{margin:0;line-height:20px}
  </style><div class=c><p>A</p><p>B</p></div>`);
  const dblRects = dbl.match(/ re\n/g) ?? [];
  assert.ok(dblRects.length >= 2, `expected double column rule to emit 2 rects, saw ${dblRects.length}`);

  const grv = await rawPdf(`
    .c{columns:2;width:400px;column-gap:20px;column-rule:6px groove #808080}
    p{margin:0;line-height:20px}
  </style><div class=c><p>A</p><p>B</p></div>`);
  const grvGrays = new Set(grv.match(/\.\d+ g|0\.\d+ g|0\.\d+ 0\.\d+ 0\.\d+ rg/g) ?? []);
  assert.ok(grvGrays.size >= 2, `expected groove column rule to emit 2 shades, saw: ${[...grvGrays].join(", ")}`);
});

// ── 5. Bonus Prep: wavy underline & international list-style-type keywords ──

test("text-decoration-style: wavy and international list-style-type keywords parse with zero warnings", async () => {
  const w = await warnsOf(`
    .w{text-decoration:underline wavy red}
    .w2{text-decoration-style:wavy}
    .l1{list-style-type:hebrew}.l2{list-style-type:arabic-indic}.l3{list-style-type:persian}
    .l4{list-style-type:devanagari}.l5{list-style-type:thai}.l6{list-style-type:cjk-decimal}
    .l7{list-style-type:hiragana}.l8{list-style-type:katakana}.l9{list-style-type:georgian}
    .l10{list-style-type:armenian}.l11{list-style-type:lower-greek}
  </style>
  <p class=w>w</p><p class=w2>w2</p>
  <ol>
    <li class=l1>a</li><li class=l2>b</li><li class=l3>c</li><li class=l4>d</li>
    <li class=l5>e</li><li class=l6>f</li><li class=l7>g</li><li class=l8>h</li>
    <li class=l9>i</li><li class=l10>j</li><li class=l11>k</li>
  </ol>`);
  assert.deepEqual(w, []);
});
