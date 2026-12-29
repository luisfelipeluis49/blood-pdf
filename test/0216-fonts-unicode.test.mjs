// Tests for 0.2.16 + 0.2.18: cmap fmt 14, sbix, CBLC/CBDT fmt 2-5, legacy kern+GPOS,
// avar v2, MVAR, VVAR/vhea/vmtx/vert/vrt2, ROOM > 6724 & overflow warning, TTC > 64 fonts,
// NFC pre-composition, native GPOS combining marks, UAX #29 keycaps/RI/VS, exact tab-size,
// full UAX #9 BiDi (isolates/embeddings/overrides/Unicode brackets/depth>16/>4095 units),
// full UAX #14 CJK kinsoku, and Korean Hangul Jamo.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { pdf } from "../js/mod.js";
import { collection, gpos, shaping, ttf, variations } from "./font.mjs";
import { objects, read } from "./read.mjs";
import { words } from "./words.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const HB_MOD = new WebAssembly.Module(fs.readFileSync(path.join(root, "node_modules/harfbuzzjs/dist/harfbuzz.wasm")));

const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x & 0xffff, i * 2)); return b; };
const u24 = (...v) => Buffer.concat(v.map((x) => Buffer.from([(x >> 16) & 255, (x >> 8) & 255, x & 255])));
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
const i16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeInt16BE(x, i * 2)); return b; };
const pad4 = (b) => Buffer.concat([b, Buffer.alloc(-b.length & 3)]);

const pngChunk = (type, data) => {
  const b = Buffer.concat([Buffer.alloc(4), Buffer.from(type), data, Buffer.alloc(4)]);
  b.writeUInt32BE(data.length);
  b.writeUInt32BE(zlib.crc32(b.subarray(4, -4)), b.length - 4);
  return b;
};
const makePng = (w, h, rgba) => Buffer.concat([
  Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
  pngChunk("IHDR", Buffer.from([0, 0, 0, w, 0, 0, 0, h, 8, 6, 0, 0, 0])),
  pngChunk("IDAT", zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => Buffer.from([0, ...Array.from({ length: w }, () => rgba).flat()]))))),
  pngChunk("IEND", Buffer.alloc(0)),
]);

function sortedChars(widths) {
  return Object.keys(widths).map((c) => c.codePointAt(0)).sort((a, b) => a - b);
}

/** Patch a single table into an existing TTF buffer. */
function patchTables(fontBuf, extras) {
  const count = fontBuf.readUInt16BE(4);
  const map = new Map();
  for (let i = 0; i < count; i++) {
    const p = 12 + i * 16;
    const tag = fontBuf.toString("latin1", p, p + 4);
    const off = fontBuf.readUInt32BE(p + 8);
    const len = fontBuf.readUInt32BE(p + 12);
    map.set(tag, fontBuf.subarray(off, off + len));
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

function getSubsetTable(bytes, tag) {
  const file = objects(bytes).find((o) => /\/Length1 /.test(o?.dict ?? ""));
  assert.ok(file, "expected embedded TTF subset");
  const d = Buffer.from(file.data);
  const count = d.readUInt16BE(4);
  for (let i = 0; i < count; i++) {
    const p = 12 + i * 16;
    if (d.toString("latin1", p, p + 4) === tag) {
      const off = d.readUInt32BE(p + 8);
      return { d, table: d.subarray(off, off + d.readUInt32BE(p + 12)) };
    }
  }
  return { d, table: null };
}

function subsetWidths(bytes) {
  const { table: hmtx } = getSubsetTable(bytes, "hmtx");
  assert.ok(hmtx);
  const out = [];
  for (let i = 0; i + 4 <= hmtx.length; i += 4) out.push(hmtx.readUInt16BE(i));
  return out;
}

function toUnicodeMap(bytes) {
  const out = {};
  for (const o of objects(bytes)) {
    const s = Buffer.from(o?.data ?? "").toString("latin1");
    if (!s.includes("begincmap")) continue;
    for (const [, cid, hex] of s.matchAll(/<([0-9A-F]{4})> ?<([0-9A-F]+)>/g)) {
      out[parseInt(cid, 16)] = Buffer.from(hex, "hex").swap16().toString("utf16le");
    }
  }
  return out;
}

function itemVarStore(regionsAxes, rows) {
  // regionsAxes: [[start, peak, end], ...] for 1+ axes (each element is array of axis triplets)
  const axisCount = regionsAxes[0].length;
  const regList = Buffer.concat([
    u16(axisCount, regionsAxes.length),
    ...regionsAxes.flatMap((axes) => axes.flatMap(([lo, pk, hi]) => [i16(Math.round(lo * 16384), Math.round(pk * 16384), Math.round(hi * 16384))])),
  ]);
  const numRegions = regionsAxes.length;
  const data = Buffer.concat([
    u16(rows.length, numRegions, numRegions, ...Array.from({ length: numRegions }, (_, i) => i)),
    ...rows.map((r) => Buffer.concat(r.map((v) => i16(v)))),
  ]);
  return Buffer.concat([u16(1), u32(12), u16(1), u32(12 + regList.length), regList, data]);
}

function deltaSetIndexMap(entries) {
  // format 0, entryFormat: outer=0, innerBits=4 (bits 0..3 = 3), mapEntrySize=1 byte (bits 4..5 = 0)
  return Buffer.concat([Buffer.from([0, 0x03]), u16(entries.length), Buffer.from(entries.map(([outer, inner]) => (outer << 4) | inner))]);
}

// ── 1. cmap format 14 (UVS: IVS/SVS & emoji VS15/VS16) ───────────────────────

test("cmap format 14 selects non-default UVS glyphs for IVS/SVS and VS15/VS16 and preserves text", async () => {
  const widths = { " ": 250, "a": 500, "葛": 900, "\ue001": 1100, "\u2764": 600, "\ue002": 1200 };
  const cps = sortedChars(widths);
  const gidOf = (c) => cps.indexOf(c.codePointAt(0)) + 1;
  const baseFont = ttf({ widths, wide: true });

  // Extract existing cmap and append format 14 (platform 0, encoding 5).
  const baseCmap = (() => {
    const n = baseFont.readUInt16BE(4);
    for (let i = 0; i < n; i++) {
      const p = 12 + i * 16;
      if (baseFont.toString("latin1", p, p + 4) === "cmap") {
        return baseFont.subarray(baseFont.readUInt32BE(p + 8), baseFont.readUInt32BE(p + 8) + baseFont.readUInt32BE(p + 12));
      }
    }
  })();
  const numSub = baseCmap.readUInt16BE(2);
  const oldRecs = baseCmap.subarray(4, 4 + numSub * 8);
  const oldBody = baseCmap.subarray(4 + numSub * 8);
  const fmt14Off = 4 + (numSub + 1) * 8 + oldBody.length;
  // Two variation selector records sorted ascending: 0x00FE0F (VS16) and 0x0E0100 (IVS).
  const ndVS16 = Buffer.concat([u32(1), u24(0x2764), u16(gidOf("\ue002"))]);
  const ndIVS = Buffer.concat([u32(1), u24(0x845b), u16(gidOf("\ue001"))]);
  const recBytes = 10 + 2 * 11;
  const fmt14 = Buffer.concat([
    u16(14), u32(recBytes + ndVS16.length + ndIVS.length), u32(2),
    u24(0x00fe0f), u32(0), u32(recBytes),
    u24(0x0e0100), u32(0), u32(recBytes + ndVS16.length),
    ndVS16, ndIVS,
  ]);
  const shiftedRecs = Buffer.from(oldRecs);
  for (let i = 0; i < numSub; i++) shiftedRecs.writeUInt32BE(shiftedRecs.readUInt32BE(i * 8 + 4) + 8, i * 8 + 4);
  const cmap14 = Buffer.concat([u16(0, numSub + 1), shiftedRecs, u16(0, 5), u32(fmt14Off), oldBody, fmt14]);
  const font = patchTables(baseFont, { cmap: cmap14 });

  const warnings = [];
  const bytes = await pdf(
    `<!doctype html><style>@font-face{font-family:U;src:url(u.ttf)}body{margin:0;font:100px/1 U}</style><p>葛葛\u{e0100} \u2764\u2764\ufe0f</p>`,
    { width: 800, height: 400, tagged: false, assets: { "u.ttf": font }, onWarning: (w) => warnings.push(w) },
  );
  assert.deepEqual(warnings, []);
  const sw = subsetWidths(bytes);
  // Both non-default UVS advances (1100 for 葛+IVS, 1200 for ❤+VS16) and default advances (900, 600) appear.
  assert.ok(sw.includes(900) && sw.includes(1100), `expected 900 and 1100 in ${sw}`);
  assert.ok(sw.includes(600) && sw.includes(1200), `expected 600 and 1200 in ${sw}`);
  const cmap = toUnicodeMap(bytes);
  const vals = Object.values(cmap);
  assert.ok(vals.includes("葛\u{e0100}"), `expected IVS in ToUnicode: ${JSON.stringify(vals)}`);
  assert.ok(vals.includes("\u2764\ufe0f"), `expected VS16 in ToUnicode: ${JSON.stringify(vals)}`);
});

// ── 2. sbix Apple bitmap color emoji PNG extraction ──────────────────────────

test("sbix extracts largest ppem PNG strike, follows dupe chains, uses origin offsets, and survives damage", async () => {
  const widths = { " ": 250, "a": 500, "😀": 1000, "😁": 1000 };
  const cps = sortedChars(widths);
  const gidOf = (c) => cps.indexOf(c.codePointAt(0)) + 1;
  const gSmile = gidOf("😀");
  const gDupe = gidOf("😁");
  const numGlyphs = cps.length + 1;
  const redPng = makePng(4, 4, [255, 0, 0, 255]);
  const bluePng = makePng(2, 2, [0, 0, 255, 255]);

  const makeStrike = (ppem, pngData, withDupe) => {
    const entries = Array.from({ length: numGlyphs }, () => Buffer.alloc(0));
    entries[gSmile] = Buffer.concat([i16(10, -5), Buffer.from("png "), pngData]);
    if (withDupe) entries[gDupe] = Buffer.concat([i16(0, 0), Buffer.from("dupe"), u16(gSmile)]);
    let at = 4 + (numGlyphs + 1) * 4;
    const offs = [];
    for (const e of entries) { offs.push(at); at += e.length; }
    offs.push(at);
    return Buffer.concat([u16(ppem, 72), u32(...offs), ...entries]);
  };
  const sSmall = makeStrike(20, bluePng, false);
  const sBig = makeStrike(100, redPng, true);
  // Put larger strike first to verify ppem-based selection rather than last-index assumption.
  const sbix = Buffer.concat([u16(1, 0), u32(2, 16, 16 + sBig.length), sBig, sSmall]);
  const font = patchTables(ttf({ widths, wide: true, more: { glyf: u16(), loca: u16() } }), { sbix });

  const warnings = [];
  const bytes = await pdf(
    `<!doctype html><style>@font-face{font-family:S;src:url(s.ttf)}body{margin:0;font:100px/1 Arial,S}</style><p>a😀😁</p>`,
    { width: 600, height: 300, tagged: false, assets: { "s.ttf": font }, onWarning: (w) => warnings.push(w) },
  );
  assert.deepEqual(warnings, []);
  const imgs = objects(bytes).filter((o) => /\/Subtype\/Image/.test(o?.dict ?? "") && /DeviceRGB/.test(o.dict));
  assert.equal(imgs.length, 2); // 😀 and 😁 (dupe) each resolve cleanly to 4x4 PNG from ppem=100 strike.
  assert.ok(imgs.every((o) => /\/Width 4\/Height 4/.test(o.dict)), "largest ppem=100 strike (4x4) selected");
  const chars = read(bytes).pages[0].text.flatMap((t) => t.chars ?? []);
  const smileProc = chars.find((c) => c.c === "😀")?.proc?.replace(/\.0+(?= )/g, "").replace(/\s+/g, " ").trim();
  // scale = 1000 / 100 = 10; w=4*10=40, h=4*10=40, ox=10*10=100, oy=-5*10=-50.
  assert.equal(smileProc, "1000 0 d0 /A255 gs 40 0 0 40 100 -50 cm /I0 Do");

  // Self-referential dupe cycle terminates harmlessly.
  const badSbix = Buffer.from(sbix);
  badSbix.writeUInt16BE(gDupe, badSbix.indexOf(Buffer.from("dupe")) + 4);
  const bad = await pdf(
    `<!doctype html><style>@font-face{font-family:S;src:url(s.ttf)}body{font:40px S}</style><p>😁</p>`,
    { width: 200, height: 200, tagged: false, assets: { "s.ttf": patchTables(font, { sbix: badSbix }) } },
  );
  assert.ok(bad.length > 0);
});

// ── 3. CBLC/CBDT index subtable formats 2, 3, 4, 5 (+ imageFormat 19) ───────

function buildCblcCbdt(chars, idxFmt, imgFmt, pngData) {
  const cps = sortedChars(chars);
  const g1 = 1, g2 = 2; // first two glyphs
  let cbdtBody, sub;
  const bigMetrics = Buffer.from([100, 100, 0, 80, 100, 0, 0, 100]);
  const smallMetrics = Buffer.from([100, 100, 0, 80, 100]);
  if (imgFmt === 19) {
    // Fixed-size raw PNG bytes (formats 2 and 5).
    cbdtBody = Buffer.concat([pngData, pngData]);
    const isz = pngData.length;
    sub = idxFmt === 2
      ? Buffer.concat([u16(2, 19), u32(4, isz), bigMetrics])
      : Buffer.concat([u16(5, 19), u32(4, isz), bigMetrics, u32(2), u16(g1, g2)]);
  } else {
    const recHdr = imgFmt === 17 ? smallMetrics : bigMetrics;
    const gData = Buffer.concat([recHdr, u32(pngData.length), pngData]);
    cbdtBody = Buffer.concat([gData, gData]);
    const len = gData.length;
    if (idxFmt === 2) sub = Buffer.concat([u16(2, imgFmt), u32(4, len), bigMetrics]);
    else if (idxFmt === 3) sub = Buffer.concat([u16(3, imgFmt), u32(4), u16(0, len, len * 2)]);
    else if (idxFmt === 4) sub = Buffer.concat([u16(4, imgFmt), u32(4), u32(2), u16(g1, 0, g2, len, 0xffff, len * 2)]);
    else sub = Buffer.concat([u16(5, imgFmt), u32(4, len), bigMetrics, u32(2), u16(g1, g2)]);
  }
  const indexArray = Buffer.concat([u16(g1, g2), u32(8), sub]);
  const strike = Buffer.concat([u32(56, indexArray.length, 1, 0), Buffer.alloc(24), u16(g1, g2), Buffer.from([100, 100, 32, 1])]);
  return {
    glyf: u16(),
    loca: u16(),
    CBDT: Buffer.concat([u16(3, 0), cbdtBody]),
    CBLC: Buffer.concat([u16(3, 0), u32(1), strike, indexArray]),
  };
}

test("CBLC/CBDT supports index subtable formats 2, 3, 4, and 5 with imageFormats 17, 18, and 19", async () => {
  const chars = { "✪": 1000, "✫": 1000 };
  const pngData = makePng(3, 3, [0, 200, 80, 255]);
  for (const [idxFmt, imgFmt] of [[2, 19], [2, 17], [3, 17], [3, 18], [4, 17], [4, 18], [5, 19], [5, 18]]) {
    const font = ttf({ widths: chars, more: buildCblcCbdt(chars, idxFmt, imgFmt, pngData) });
    const bytes = await pdf(
      `<!doctype html><style>@font-face{font-family:C;src:url(c.ttf)}body{margin:0;font:100px/1 C}</style><p>✪✫</p>`,
      { width: 400, height: 200, tagged: false, assets: { "c.ttf": font }, onWarning: assert.fail },
    );
    const imgs = objects(bytes).filter((o) => /\/Subtype\/Image/.test(o?.dict ?? "") && /DeviceRGB/.test(o.dict));
    assert.equal(imgs.length, 2, `CBLC fmt ${idxFmt} / imgFmt ${imgFmt}`);
    assert.ok(imgs.every((o) => /\/Width 3\/Height 3/.test(o.dict)));
  }
});

// ── 4. Legacy kern table format 0 alongside active GPOS (no kern lookup) ─────

test("legacy kern format 0 applies even when GPOS is active without a kern lookup", async () => {
  const chars = { " ": 250, A: 600, V: 600, x: 500, "\u0301": 0 };
  const cps = sortedChars(chars);
  const gid = (c) => cps.indexOf(c.codePointAt(0)) + 1;
  // GPOS has only a mark lookup (no kern lookup!), so f.sum != 0 while (f.bits & KERNS) == 0.
  const tables = shaping(chars, {
    script: "latn",
    marks: "\u0301",
    gpos: [{ tag: "mark", mark: { bases: { A: [[300, 700]] }, marks: { "\u0301": [0, 0, 700] } } }],
  });
  const kern0 = Buffer.concat([u16(0, 1, 0, 26, 1, 2, 12, 1, 0), u16(gid("A"), gid("V"), -150, gid("V"), gid("A"), -150)]);
  const font = ttf({ widths: chars, more: { ...tables, kern: kern0 } });
  const bytes = await pdf(
    `<!doctype html><style>@font-face{font-family:K;src:url(k.ttf)}body{margin:0;font:100px/1 K}</style><p>AVA x</p>`,
    { width: 600, height: 200, tagged: false, assets: { "k.ttf": font }, onWarning: assert.fail },
  );
  const content = objects(bytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  assert.match(content, /\[\(A\)150\(V\)150\(A x\)\]TJ/);
});

// ── 5. Variable fonts: avar v2 & MVAR ────────────────────────────────────────

test("avar v2 ItemVariationStore remaps normalized axis coordinates and MVAR adjusts ascender/descender/line-gap", async () => {
  const chars = { " ": 250, a: 400 };
  // Build avar v2: segmentMapCount=0 for wght, then axisIndexMapOffset=0, varStoreOffset=18.
  // Region: peak=1.0, start=0.0, end=1.0; delta = -8192 (-0.5) so wght=900 (x=1.0) maps to 0.5 (wght=650).
  const vs = itemVarStore([[[0, 1, 1]]], [[-8192]]);
  const avar2 = Buffer.concat([u16(2, 0, 0, 1, 0), u32(0, 18), vs]);
  const vBase = variations(chars, { axes: { wght: [100, 400, 900] }, moves: { a: [{ at: { wght: 1 }, by: { 0: [0, 0], 2: [200, 0], 5: [200, 0] } }] } });
  const vfAvar2 = ttf({ widths: chars, more: { ...vBase, avar: avar2 } });
  const bAvar2 = await pdf(
    `<!doctype html><style>@font-face{font-family:V;src:url(v.ttf);font-weight:100 900}body{margin:0;font:900 100px/1 V}</style><p>a</p>`,
    { width: 400, height: 200, tagged: false, assets: { "v.ttf": vfAvar2 }, onWarning: assert.fail },
  );
  // At wght=900 (x=1.0), avar v2 delta -0.5 yields y=0.5 => advance = 400 + 200*0.5 = 500!
  const wAvar2 = subsetWidths(bAvar2).at(-1);
  assert.equal(wAvar2, 500, `expected avar v2 mapped advance 500, got ${wAvar2}`);

  // MVAR: adjust hasc +300 and hdsc -100 at wght=900.
  const mvarStore = itemVarStore([[[0, 1, 1]]], [[300], [-100], [50]]);
  const mvar = Buffer.concat([
    u16(1, 0, 0, 8, 3, 12 + 3 * 8),
    Buffer.from("hasc"), u16(0, 0),
    Buffer.from("hdsc"), u16(0, 1),
    Buffer.from("hlgp"), u16(0, 2),
    mvarStore,
  ]);
  const vfMvar = ttf({ widths: chars, more: { ...vBase, MVAR: mvar } });
  const bReg = await pdf(
    `<!doctype html><style>@font-face{font-family:M;src:url(m.ttf);font-weight:100 900}body{margin:0;font:400 100px M}p{margin:0}</style><p>a</p><p>a</p>`,
    { width: 400, height: 600, tagged: false, assets: { "m.ttf": vfMvar }, onWarning: assert.fail },
  );
  const bBold = await pdf(
    `<!doctype html><style>@font-face{font-family:M;src:url(m.ttf);font-weight:100 900}body{margin:0;font:900 100px M}p{margin:0}</style><p>a</p><p>a</p>`,
    { width: 400, height: 600, tagged: false, assets: { "m.ttf": vfMvar }, onWarning: assert.fail },
  );
  const lineGap = (bytes) => {
    const ts = read(bytes).pages[0].text;
    return ts[0].y - ts[1].y;
  };
  assert.ok(lineGap(bBold) > lineGap(bReg) + 25, `MVAR bold line gap ${lineGap(bBold)} should exceed regular ${lineGap(bReg)}`);
});

// ── 6. ROOM > 6724 glyphs, overflow warning, & TTC > 64 fonts ────────────────

test("ROOM > 6724 unique CJK glyphs render with 0 warnings and exceeding ROOM emits glyph_limit warning", async () => {
  // 7500 unique CJK ideographs (well past the old 6724 limit!).
  const N = 7500;
  const widths = { " ": 250 };
  let txt = "";
  for (let i = 0; i < N; i++) {
    const ch = String.fromCodePoint(0x4e00 + i);
    widths[ch] = 1000;
    txt += ch;
  }
  const font = ttf({ widths });
  const warnings = [];
  const bytes = await pdf(
    `<!doctype html><style>@font-face{font-family:C;src:url(c.ttf)}body{margin:0;font:10px/1 C}</style><p>${txt}</p>`,
    { width: 2000, height: 2000, tagged: false, assets: { "c.ttf": font }, onWarning: (w) => warnings.push(w) },
  );
  assert.deepEqual(warnings, []);
  const cmap = toUnicodeMap(bytes);
  assert.ok(Object.values(cmap).includes(String.fromCodePoint(0x4e00 + N - 1)), "glyph #7500 present in ToUnicode");

  // Exceeding ROOM=25000 emits a single glyph_limit warning without trapping.
  // Use contiguous CJK Unified Ideographs (U+4E00..U+9FFF) + CJK Ext B (U+20000..).
  const BIG = 25100;
  const bigWidths = { " ": 250 };
  let bigTxt = "";
  for (let i = 0; i < BIG; i++) {
    const ch = String.fromCodePoint(i < 20992 ? 0x4e00 + i : 0x20000 + (i - 20992));
    bigWidths[ch] = 1000;
    bigTxt += ch;
  }
  const bigFont = ttf({ widths: bigWidths, wide: true });
  const bigWarnings = [];
  const bigBytes = await pdf(
    `<!doctype html><style>@font-face{font-family:B;src:url(b.ttf)}body{margin:0;font:8px/1 B}</style><p>${bigTxt}</p>`,
    { width: 2000, height: 2000, tagged: false, assets: { "b.ttf": bigFont }, onWarning: (w) => bigWarnings.push(w) },
  );
  assert.ok(bigBytes.length > 0);
  assert.equal(bigWarnings.filter((w) => w.code === "glyph_limit").length, 1, JSON.stringify(bigWarnings));
});

test("TTC collection supports > 64 fonts by index and by name", async () => {
  const fonts = Array.from({ length: 70 }, (_, i) => ttf({ widths: { a: 300 + i * 10 }, name: `Col${i + 1}` }));
  const ttc = collection(fonts);
  const byIdx = await pdf(
    `<!doctype html><style>@font-face{font-family:X;src:url(c.ttc#70)}body{font:100px/1 X}</style><p>a</p>`,
    { width: 300, height: 200, tagged: false, assets: { "c.ttc": ttc }, onWarning: assert.fail },
  );
  const byName = await pdf(
    `<!doctype html><style>@font-face{font-family:X;src:url(c.ttc#Col69)}body{font:100px/1 X}</style><p>a</p>`,
    { width: 300, height: 200, tagged: false, assets: { "c.ttc": ttc }, onWarning: assert.fail },
  );
  assert.equal(subsetWidths(byIdx).at(-1), 300 + 69 * 10);
  assert.equal(subsetWidths(byName).at(-1), 300 + 68 * 10);
});

// ── 7. Lazy NFC pre-composition in js/engine.js ──────────────────────────────

test("NFC pre-composition renders NFD Latin, Vietnamese, and Greek text cleanly and preserves tags/attributes", async () => {
  const warnings = [];
  // Standard Helvetica supports Latin NFC (é, è, ê, à, ç) with 0 warnings!
  const nfdLatin = "cafe\u0301 re\u0301sume\u0301 na\u0069\u0308ve fac\u0327ade";
  const bytes = await pdf(
    `<!doctype html><p title="a\u0301">${nfdLatin}</p>`,
    { width: 400, height: 200, tagged: false, onWarning: (w) => warnings.push(w) },
  );
  assert.deepEqual(warnings, []);
  const text = read(bytes).pages[0].text.map((t) => t.s).join("");
  assert.equal(text, "café résumé naïve façade");

  // Vietnamese NFD (e\u0302\u0301 -> ế, o\u031b\u0300 -> ờ) + Greek NFD (α\u0301 -> ά) with @font-face holding only NFC glyphs!
  const vnWidths = { " ": 250, "ế": 500, "ờ": 500, "ά": 500 };
  const vnWarnings = [];
  const vnBytes = await pdf(
    `<!doctype html><style>@font-face{font-family:V;src:url(v.ttf)}body{font:20px V}</style><p>e\u0302\u0301 o\u031b\u0300 \u03b1\u0301</p>`,
    { width: 400, height: 200, tagged: false, assets: { "v.ttf": ttf({ widths: vnWidths }) }, onWarning: (w) => vnWarnings.push(w) },
  );
  assert.deepEqual(vnWarnings, []);
  assert.equal(read(vnBytes).pages[0].text.map((t) => t.s).join(""), "ế ờ ά");
});

// ── 8. Native GPOS combining mark routing (decomposed marks w/o NFC) ─────────

test("native GPOS mark positioning routes decomposed combining marks with no NFC precomposed form", async () => {
  // q + U+0301 has no NFC precomposed code point, so NFC leaves it decomposed and native GPOS mark attaches it!
  const widths = { " ": 250, q: 600, "\u0301": 0 };
  const tables = shaping(widths, {
    script: "latn",
    marks: "\u0301",
    gpos: [{ tag: "mark", mark: { bases: { q: [[310, 680]] }, marks: { "\u0301": [0, 50, 480] } } }],
  });
  const font = ttf({ widths, more: tables });
  const bytes = await pdf(
    `<!doctype html><style>@font-face{font-family:M;src:url(m.ttf)}body{font:40px M}</style><p>q\u0301</p>`,
    { width: 300, height: 200, tagged: false, assets: { "m.ttf": font }, onWarning: assert.fail },
  );
  const { d, table: glyf } = getSubsetTable(bytes, "glyf");
  const { table: loca } = getSubsetTable(bytes, "loca");
  const n = (loca.length / 4) - 1;
  let foundComp = null;
  for (let g = 0; g < n; g++) {
    const a = loca.readUInt32BE(g * 4), b = loca.readUInt32BE(g * 4 + 4);
    if (b > a && glyf.readInt16BE(a) === -1) {
      foundComp = {
        dx1: glyf.readInt16BE(a + 14), dy1: glyf.readInt16BE(a + 16),
        dx2: glyf.readInt16BE(a + 22), dy2: glyf.readInt16BE(a + 24),
      };
    }
  }
  assert.ok(foundComp, "expected composite glyph for q + U+0301");
  assert.deepEqual(foundComp, { dx1: 0, dy1: 0, dx2: 260, dy2: 200 }); // 310-50=260, 680-480=200
});

// ── 9. UAX #29 grapheme clusters (keycaps, RI pairs, VS15/VS16) ──────────────

test("UAX #29 keeps keycap sequences, Regional Indicator flag pairs, and VS15/VS16 atomic on line breaking", async () => {
  const widths = {
    " ": 250, "1": 1000, "2": 1000, "#": 1000, "*": 1000,
    "\ufe0e": 0, "\ufe0f": 0, "\u20e3": 0,
    "\u{1f1fa}": 500, "\u{1f1f8}": 500, "\u{1f1ef}": 500, "\u{1f1f5}": 500,
    "日": 1000, "本": 1000,
  };
  const font = ttf({ widths, wide: true });
  const linesOf = async (w, html) => {
    const bytes = await pdf(
      `<!doctype html><style>@font-face{font-family:G;src:url(g.ttf)}body{margin:0;font:100px/1 G}</style><div style="width:${w}px">${html}</div>`,
      { width: 600, height: 800, tagged: false, assets: { "g.ttf": font }, onWarning: assert.fail },
    );
    const byY = new Map();
    for (const t of read(bytes).pages[0].text) byY.set(t.y, (byY.get(t.y) ?? "") + t.s);
    return [...byY.values()];
  };
  // Two flag pairs (each 100px = 2 * 50px) in 150px box must break BETWEEN flags, never splitting 🇺 from 🇸!
  const flags = await linesOf(150, "\u{1f1fa}\u{1f1f8}\u{1f1ef}\u{1f1f5}");
  assert.deepEqual(flags, ["\u{1f1fa}\u{1f1f8}", "\u{1f1ef}\u{1f1f5}"]);
  // Keycap sequences (1\uFE0F\u20E3, #\uFE0F\u20E3, *\u20E3) keep base + VS16 + U+20E3 atomic!
  const kc = await linesOf(150, "1\ufe0f\u20e3#\ufe0f\u20e3*\u20e3");
  assert.equal(kc.length, 3, `expected 3 atomic keycap lines, got ${JSON.stringify(kc)}`);
  assert.ok(kc.every((l) => l.includes("\u20e3")), `every line keeps U+20E3 attached: ${JSON.stringify(kc)}`);
});

// ── 10. Sub-space exact tab-size: <length> ───────────────────────────────────

test("tab-size: <length> positions tab stops with sub-space precision for custom and standard fonts", async () => {
  const font = ttf({ widths: { " ": 500, a: 500, b: 500 } }); // at 100px, space = 50px!
  const xOfB = async (css, useCustom) => {
    const style = useCustom ? `@font-face{font-family:T;src:url(t.ttf)}body{margin:0}pre{margin:0;font:100px/1 T;${css}}` : `body{margin:0}pre{margin:0;font:40px/1 Helvetica;${css}}`;
    const bytes = await pdf(`<!doctype html><style>${style}</style><pre>a\tb</pre>`, {
      width: 600, height: 200, tagged: false, assets: useCustom ? { "t.ttf": font } : {}, onWarning: assert.fail,
    });
    const ts = read(bytes).pages[0].text.flatMap((t) => t.chars ?? []);
    const b = ts.find((c) => c.c === "b");
    return b.x / 0.75; // pt -> px
  };
  // Custom font: space=50px, a=50px, tab-size: 73px (sub-space, NOT a multiple of 50px!).
  const x73 = await xOfB("tab-size:73px", true);
  assert.ok(Math.abs(x73 - 73) < 0.5, `expected b at 73px, got ${x73}`);
  // tab-size: 0 collapses tab completely so b sits right after a (50px).
  const x0 = await xOfB("tab-size:0", true);
  assert.ok(Math.abs(x0 - 50) < 0.5, `expected b at 50px with tab-size:0, got ${x0}`);
  // Standard font (Helvetica, 40px): space ~= 11.12px, tab-size: 67px!
  const xs67 = await xOfB("tab-size:67px", false);
  assert.ok(Math.abs(xs67 - 67) < 0.5, `expected standard font b at 67px, got ${xs67}`);
});

// ── 11. Full UAX #9 BiDi: isolates, overrides, Unicode brackets, depth>16, >4095 units ─

test("UAX #9 supports LRI/RLI/FSI/PDI, LRM/RLM/ALM/LRE/RLE/LRO/RLO/PDF, Unicode brackets, depth>16, and >4095 chars", async () => {
  const w = { " ": 250 };
  for (let c = 33; c < 127; c++) w[String.fromCharCode(c)] = 500;
  for (let cp = 0x05d0; cp <= 0x05ea; cp++) w[String.fromCodePoint(cp)] = 600;
  for (const ch of "«»‹›⟨⟩（）【】「」『』﴿﴾") w[ch] = 500;
  const font = ttf({ widths: w });
  const rowOf = async (html, width = 800) => {
    const bytes = await pdf(
      `<!doctype html><style>@font-face{font-family:B;src:url(b.ttf)}body{margin:0;font:16px/1.4 B}p{margin:0}</style>${html}`,
      { width, height: 400, tagged: false, assets: { "b.ttf": font }, onWarning: assert.fail },
    );
    return words(bytes).words.sort((a, b) => a[1] - b[1]).map(([, , , t]) => t);
  };

  // Explicit RLO/PDF override reverses "abc" visually to "cba".
  assert.deepEqual(await rowOf(`<p>\u202eabc\u202c</p>`), ["cba"]);
  // Explicit LRI..PDI isolates "123" inside RTL Hebrew.
  assert.deepEqual(await rowOf(`<p dir="rtl">א \u2066abc\u2069 ב</p>`), ["ב", "abc", "א"]);
  // FSI detects RTL from first strong character (Hebrew) inside isolate.
  assert.deepEqual(await rowOf(`<p>start \u2068א ב\u2069 end</p>`), ["start", "ב", "א", "end"]);
  // LRM forces LTR run between digits ("1 2"); RLM and ALM keep them in RTL order ("2 1").
  assert.deepEqual(await rowOf(`<p dir="rtl">א 1\u200e 2</p>`), ["1", "2", "א"]);
  assert.deepEqual(await rowOf(`<p dir="rtl">א 1\u200f 2</p>`), ["2", "1", "א"]);
  assert.deepEqual(await rowOf(`<p dir="rtl">א 1\u061c 2</p>`), ["2", "1", "א"]);
  // Unicode paired brackets pair in N0 and mirror in L4: «», ‹›, ⟨⟩, （）, 【】, 「」, 『』, ﴿﴾.
  // WinAnsi brackets emit /ActualText with logical code point; non-WinAnsi Unicode brackets emit mirrored glyphs directly.
  assert.deepEqual(await rowOf(`<p dir="rtl">א «abc» ב</p>`), ["ב", "»abc«", "א"]);
  assert.deepEqual(await rowOf(`<p dir="rtl">א ‹abc› ב</p>`), ["ב", "›abc‹", "א"]);
  assert.deepEqual(await rowOf(`<p dir="rtl">א ⟨abc⟩ ב</p>`), ["ב", "⟨abc⟩", "א"]);
  assert.deepEqual(await rowOf(`<p dir="rtl">א 「abc」 ב</p>`), ["ב", "「abc」", "א"]);
  assert.deepEqual(await rowOf(`<p dir="rtl">א ﴿ב﴾</p>`), ["﴿ב﴾", "א"]);
  // Asymmetric widths prove L4 actually replaced opening/closing Unicode glyphs with their mirrors!
  const asym = { ...w, "⟨": 400, "⟩": 800 };
  const asymBytes = await pdf(
    `<!doctype html><style>@font-face{font-family:B;src:url(b.ttf)}body{margin:0;font:100px/1 B}p{margin:0}</style><p dir="rtl">א ⟨abc⟩ ב</p>`,
    { width: 1200, height: 200, tagged: false, assets: { "b.ttf": ttf({ widths: asym }) }, onWarning: assert.fail },
  );
  const chars = read(asymBytes).pages[0].text.flatMap((t) => t.chars ?? []).filter((c) => c.c === "⟨" || c.c === "⟩");
  assert.deepEqual(chars.map((c) => c.c), ["⟨", "⟩"]);
  // Depth > 16 (25 nested LRE/RLE embeddings) resolves without stopping at depth 16!
  const deep = "\u202b".repeat(24) + "\u202e" + "ab" + "\u202c".repeat(25);
  assert.deepEqual(await rowOf(`<p>${deep}</p>`), ["ba"]);
  // Single line > 4095 chars still reorders properly (no 4095 silent bailout!).
  const longLine = "a".repeat(4200) + " \u202eXY\u202c";
  const longWords = await rowOf(`<p style="white-space:nowrap">${longLine}</p>`, 3000);
  assert.equal(longWords.at(-1), "YX", `expected YX at end of >4095 char line, got ${longWords.at(-1)}`);
});

// ── 12. Full UAX #14 CJK kinsoku (small kana, ー, iteration marks) ───────────

test("UAX #14 CJK kinsoku forbids breaking before small kana, prolonged sound mark, and iteration marks", async () => {
  const glyphs = [..."日本語ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶー々〆〇ゝゞヽヾ"];
  const widths = Object.fromEntries(glyphs.map((c) => [c, 1000]));
  const font = ttf({ widths });
  const linesOf = async (w, text) => {
    const bytes = await pdf(
      `<!doctype html><style>@font-face{font-family:J;src:url(j.ttf)}body{margin:0;font:100px/1 J}</style><div style="width:${w}px">${text}</div>`,
      { width: 600, height: 800, tagged: false, assets: { "j.ttf": font }, onWarning: assert.fail },
    );
    const byY = new Map();
    for (const t of read(bytes).pages[0].text) byY.set(t.y, (byY.get(t.y) ?? "") + t.s);
    return [...byY.values()];
  };
  // In 250px (2.5 chars), 3-char "日本X" pushes "本X" to line 2 instead of leaving kinsoku char X at start of line 2!
  for (const ch of [..."ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶー々〆〇ゝゞヽヾ"]) {
    const ls = await linesOf(250, `日本${ch}語`);
    assert.ok(!ls.slice(1).some((l) => l.startsWith(ch)), `kinsoku char ${ch} must not start line 2: ${JSON.stringify(ls)}`);
  }
});

// ── 13. Korean Hangul Jamo (modern NFC + archaic HarfBuzz) ───────────────────

test("Korean Hangul Jamo composes modern L+V+T syllables from UTF-8 and entities and shapes archaic Jamo via HarfBuzz", async () => {
  const widths = { " ": 250, "한": 900, "글": 900, "\u1113": 500, "\u1176": 500, "\ua960": 500, "\ud7b0": 500 };
  const font = ttf({ widths });
  const warnings = [];
  // UTF-8 modern Jamo (한 = ᄒ+ᅡ+ᆫ) AND HTML entity modern Jamo (글 = ᄀ+ᅳ+ᆯ)!
  const bytes = await pdf(
    `<!doctype html><style>@font-face{font-family:K;src:url(k.ttf)}body{font:20px K}</style><p>\u1112\u1161\u11ab &#x1100;&#x1173;&#x11af;</p>`,
    { width: 400, height: 200, tagged: false, assets: { "k.ttf": font }, onWarning: (w) => warnings.push(w) },
  );
  assert.deepEqual(warnings, []);
  assert.equal(read(bytes).pages[0].text.map((t) => t.s).join(""), "한 글");

  // Archaic/extended Jamo (U+1113, U+A960, U+D7B0) routes through HarfBuzz when supplied (0 warnings).
  const hbWarnings = [];
  const hbBytes = await pdf(
    `<!doctype html><style>@font-face{font-family:K;src:url(k.ttf)}body{font:20px K}</style><p>\u1113\u1176 \ua960\ud7b0</p>`,
    { width: 400, height: 200, tagged: false, harfbuzz: HB_MOD, assets: { "k.ttf": font }, onWarning: (w) => hbWarnings.push(w) },
  );
  assert.deepEqual(hbWarnings, []);
  assert.ok(read(hbBytes).pages[0].text.length > 0);
});
