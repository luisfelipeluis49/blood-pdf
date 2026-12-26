// Arabic, Persian and Urdu contextual joining, GSUB init/medi/fina/isol/rlig, Presentation Forms-B fallback, ToUnicode and subsetting.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { gsub, ttf } from "./font.mjs";
import { objects, read } from "./read.mjs";
import { words } from "./words.mjs";

function pdftotext(bytes) {
  try {
    return execFileSync("pdftotext", ["-", "-"], { input: Buffer.from(bytes) }).toString("utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

/** Extracts all ToUnicode CMap bfchar entries as [cidHex, unicodeHex] pairs. */
function toUnicodeEntries(bytes) {
  const out = [];
  for (const o of objects(bytes)) {
    if (!o?.data) continue;
    const s = Buffer.from(o.data).toString("latin1");
    if (!s.includes("beginbfchar")) continue;
    for (const m of s.matchAll(/<([0-9A-F]+)>\s*<([0-9A-F]+)>/g)) out.push([m[1], m[2]]);
  }
  return out;
}

/** Number of glyphs (`maxp.numGlyphs`) in the embedded TrueType subset. */
function subsetGlyphCount(bytes) {
  const f = objects(bytes).find((o) => o?.dict && /\/Length1 /.test(o.dict) && o.data);
  assert.ok(f, "embedded TTF subset present");
  const d = Buffer.from(f.data);
  const n = d.readUInt16BE(4);
  for (let i = 0; i < n; i++) {
    const off = 12 + i * 16;
    if (d.toString("ascii", off, off + 4) === "maxp") return d.readUInt16BE(d.readUInt32BE(off + 8) + 4);
  }
  return 0;
}

// Synthetic GSUB-only Arabic/Persian/Urdu font WITHOUT any Presentation Forms in cmap.
// Distinct widths encode the selected form: isolated=400, final=500, initial=600, medial=700, Lam-Alef isol=850, Lam-Alef fina=950.
const GSUB_FONT = (() => {
  const dual = [..."بتحخسعكلمنهپچکگیہ"];
  const right = [..."اأإآرودةژے"];
  const marks = [..."\u064b\u064e\u064f\u0650\u0651\u0652"];
  const widths = { " ": 250, "\u0640": 350, "،": 300, "؛": 300, "؟": 300, "(": 300, ")": 300 };
  for (let cp = 0x660; cp <= 0x669; cp++) widths[String.fromCodePoint(cp)] = 450;
  for (let cp = 0x6f0; cp <= 0x6f9; cp++) widths[String.fromCodePoint(cp)] = 450;
  for (const c of marks) widths[c] = 0;
  let pua = 0xe000;
  const next = (w) => {
    const ch = String.fromCodePoint(pua++);
    widths[ch] = w;
    return ch;
  };
  const init = {}, medi = {}, fina = {}, rlig = {};
  for (const c of dual) {
    widths[c] = 400;
    fina[c] = next(500);
    init[c] = next(600);
    medi[c] = next(700);
  }
  for (const c of right) {
    widths[c] = 400;
    fina[c] = next(500);
  }
  // Mandatory Lam-Alef ligatures (isolated and final) via GSUB rlig LookupType 4.
  for (const a of [..."اأإآ"]) {
    rlig[init["ل"] + fina[a]] = next(850);
    rlig[medi["ل"] + fina[a]] = next(950);
  }
  return ttf({ widths, name: "ArGsub", more: { GSUB: gsub(widths, { init, medi, fina, rlig }, false, "arab") } });
})();

// Synthetic Presentation Forms-B-only Arabic font with NO GSUB table at all.
const PFB_FONT = (() => {
  const widths = { " ": 250, "\u0640": 350 };
  for (let cp = 0x621; cp <= 0x64a; cp++) {
    if (cp >= 0x63b && cp <= 0x640) continue;
    widths[String.fromCodePoint(cp)] = 400;
  }
  // Presentation Forms-B offsets from U+FE80: isol=400, fina=500, init=600, medi=700.
  const dual = [
    [0xfe89, 4], [0xfe8f, 4], [0xfe95, 4], [0xfe99, 4], [0xfe9d, 4], [0xfea1, 4], [0xfea5, 4],
    [0xfeb1, 4], [0xfeb5, 4], [0xfeb9, 4], [0xfebd, 4], [0xfec1, 4], [0xfec5, 4], [0xfec9, 4],
    [0xfecd, 4], [0xfed1, 4], [0xfed5, 4], [0xfed9, 4], [0xfedd, 4], [0xfee1, 4], [0xfee5, 4],
    [0xfee9, 4], [0xfef1, 4],
  ];
  const right = [0xfe81, 0xfe83, 0xfe85, 0xfe87, 0xfe8d, 0xfe93, 0xfea9, 0xfeab, 0xfead, 0xfeaf, 0xfeed, 0xfeef];
  for (const [b] of dual) {
    widths[String.fromCodePoint(b)] = 400;
    widths[String.fromCodePoint(b + 1)] = 500;
    widths[String.fromCodePoint(b + 2)] = 600;
    widths[String.fromCodePoint(b + 3)] = 700;
  }
  for (const b of right) {
    widths[String.fromCodePoint(b)] = 400;
    widths[String.fromCodePoint(b + 1)] = 500;
  }
  // Lam-Alef presentation forms U+FEF5..U+FEFC: isol=850, fina=950.
  for (const b of [0xfef5, 0xfef7, 0xfef9, 0xfefb]) {
    widths[String.fromCodePoint(b)] = 850;
    widths[String.fromCodePoint(b + 1)] = 950;
  }
  return ttf({ widths, name: "ArPFB" });
})();

const OPTS = (assets) => ({ width: 500, height: 400, margin: { top: 0, right: 0, bottom: 0, left: 0 }, assets });

test("GSUB-only Arabic font joins forms, ligates Lam-Alef, maps ToUnicode to plain Arabic, and subsets only used glyphs", async () => {
  const html = `<!doctype html><style>
    @font-face { font-family: A; src: url(ar.ttf); unicode-range: U+0600-06FF; }
    body { margin: 0; font: 20px/1.4 A; } p { margin: 0; }
  </style>
  <p dir="rtl">مرحبا بالعالم</p>
  <p dir="rtl" style="font-variant-ligatures: none">لا سلام الإسلام لأ لإ لآ</p>
  <p dir="rtl">مَرْحَبًا بـب ب\u200d \u200dب ١٢٣</p>
  <p dir="auto">می\u200cخواهم گچپژ پاکستان ے</p>`;
  for (const tagged of [false, true]) {
    const warnings = [];
    const bytes = await pdf(html, { ...OPTS({ "ar.ttf": GSUB_FONT }), tagged, onWarning: (w) => warnings.push(w) });
    assert.deepEqual(warnings, []);

    const doc = read(bytes);
    const runs = doc.pages[0].text;
    // Line 0 ("مرحبا بالعالم"):
    // "مرحبا" (visual L->R): ا.fina(500), ب.medi(700), ح.init(600), ر.fina(500), م.init(600) => sum 2900/1000 * 15pt = 43.5pt
    // "بالعالم" (visual L->R): م.fina(500), ل.medi(700), ا.fina(500)? No: ب.init(600), ا.fina(500), ل.init(600), ع.medi(700), ا.fina(500), ل.init(600), م.fina(500) => 4000
    const line0Widths = runs[0].chars.map((c) => Math.round(c.w / 15 * 1000));
    // Visual order (left-to-right): م(500) ل(600) ا(500) ع(700) ل(600) ا(500) ب(600) ' '(250) ا(500) ب(700) ح(600) ر(500) م(600)
    assert.deepEqual(line0Widths, [500, 600, 500, 700, 600, 500, 600, 250, 500, 700, 600, 500, 600]);

    // Line 1 ("لا سلام الإسلام لأ لإ لآ") with font-variant-ligatures:none — rlig Lam-Alef MUST still ligate!
    const line1Widths = runs[1].chars.map((c) => Math.round(c.w / 15 * 1000));
    // Visual L->R: لآ.isol(850) ' ' لإ.isol(850) ' ' لأ.isol(850) ' ' م.isol(400) لا.fina(950) س.init(600) لإ.isol(850) ا.isol(400) ' ' م.isol(400) لا.fina(950) س.init(600) ' ' لا.isol(850)
    assert.deepEqual(line1Widths, [850, 250, 850, 250, 850, 250, 400, 950, 600, 850, 400, 250, 400, 950, 600, 250, 850]);

    // Line 2 ("مَرْحَبًا بـب ب‍ ‍ب ١٢٣"): transparent marks preserve joining, tatweel and ZWJ cause joining, ١٢٣ stays LTR!
    const txt = pdftotext(bytes);
    if (txt != null) {
      assert.ok(txt.includes("مرحبا بالعالم"), `pdftotext line 0: ${txt}`);
      assert.ok(txt.includes("مَرْحَبًا"), `pdftotext marks: ${txt}`);
      assert.ok(txt.includes("١٢٣"), `Arabic-Indic digits LTR: ${txt}`);
      assert.ok(txt.includes("میخواهم") && txt.includes("پاکستان") && txt.includes("ے"), `Persian/Urdu: ${txt}`);
    }

    // ToUnicode MUST map every glyph to plain Arabic (never Presentation Forms U+FE70..U+FEFC or PUA U+E000..U+F8FF).
    const entries = toUnicodeEntries(bytes);
    assert.ok(entries.length > 0);
    for (const [, uhex] of entries) {
      for (let p = 0; p < uhex.length; p += 4) {
        const cp = parseInt(uhex.slice(p, p + 4), 16);
        assert.ok(cp < 0xe000 || cp > 0xfefc, `ToUnicode must not emit PUA or Presentation Form: U+${uhex}`);
      }
    }
    assert.ok(entries.some(([, u]) => u === "06440627"), "ToUnicode maps Lam-Alef to 0644+0627");
    assert.ok(entries.some(([, u]) => u === "06440623"), "ToUnicode maps Lam-Alef-Hamza-Above to 0644+0623");
    assert.ok(entries.some(([, u]) => u === "06440625"), "ToUnicode maps Lam-Alef-Hamza-Below to 0644+0625");
    assert.ok(entries.some(([, u]) => u === "06440622"), "ToUnicode maps Lam-Alef-Madda to 0644+0622");

    // dir=auto on Persian/Urdu line aligns right.
    const ys = [...new Set(words(bytes).words.map(([, , y]) => y))].sort((a, b) => a - b);
    const line3X = Math.min(...words(bytes).words.filter(([, , y]) => y === ys[3]).map(([, x]) => x));
    assert.ok(line3X > 200, `dir=auto Arabic aligns right (x=${line3X})`);
  }

  // Subsetting check: rendering ONLY "مرحبا" must NOT embed unused isolated/final/medial forms of those letters.
  const onlyOne = await pdf(
    `<!doctype html><style>@font-face{font-family:A;src:url(ar.ttf)}body{margin:0;font:20px A}</style><p dir="rtl">مرحبا</p>`,
    { ...OPTS({ "ar.ttf": GSUB_FONT }), tagged: false },
  );
  // 2 base glyphs (.notdef + space) + 5 shaped letters = 7 glyphs total (not 5 + 5 unused isolated!).
  assert.equal(subsetGlyphCount(onlyOne), 7);

  // Subsetting check for Lam-Alef: "لا" embeds .notdef + space + 1 ligature = 3 glyphs (no unused lam.init / alef.fina!).
  const onlyLa = await pdf(
    `<!doctype html><style>@font-face{font-family:A;src:url(ar.ttf)}body{margin:0;font:20px A}</style><p dir="rtl">لا</p>`,
    { ...OPTS({ "ar.ttf": GSUB_FONT }), tagged: false },
  );
  assert.equal(subsetGlyphCount(onlyLa), 3);
});

test("Presentation Forms-B fallback joins letters and ligates Lam-Alef without GSUB, with plain ToUnicode", async () => {
  const html = `<!doctype html><style>
    @font-face { font-family: P; src: url(pfb.ttf); unicode-range: U+0600-06FF; }
    body { margin: 0; font: 20px/1.4 P; } p { margin: 0; }
  </style>
  <p dir="rtl">مرحبا لا سلام لأ لإ لآ</p>`;
  const warnings = [];
  const bytes = await pdf(html, { ...OPTS({ "pfb.ttf": PFB_FONT }), tagged: false, onWarning: (w) => warnings.push(w) });
  assert.deepEqual(warnings, []);

  const runs = read(bytes).pages[0].text;
  const ws = runs[0].chars.map((c) => Math.round(c.w / 15 * 1000));
  // Visual L->R: لآ(850) ' ' لإ(850) ' ' لأ(850) ' ' م(400) لا.fina(950) س(600) ' ' لا.isol(850) ' ' ا(500) ب(700) ح(600) ر(500) م(600)
  assert.deepEqual(ws, [850, 250, 850, 250, 850, 250, 400, 950, 600, 250, 850, 250, 500, 700, 600, 500, 600]);

  for (const [, uhex] of toUnicodeEntries(bytes)) {
    for (let p = 0; p < uhex.length; p += 4) {
      const cp = parseInt(uhex.slice(p, p + 4), 16);
      assert.ok(cp < 0xfe70 || cp > 0xfefc, `ToUnicode must not contain Presentation Form: U+${uhex}`);
    }
  }
  const txt = pdftotext(bytes);
  if (txt != null) assert.ok(txt.includes("مرحبا"));
});

test("deferred fonts option loads and shapes Arabic without warnings", async () => {
  const warnings = [];
  const bytes = await pdf(`<p dir="rtl" style="font-family:sans-serif">مرحبا لا</p>`, {
    width: 400, height: 200, tagged: false,
    fonts: [{ family: "sans-serif", data: () => GSUB_FONT }],
    onWarning: (w) => warnings.push(w),
  });
  assert.deepEqual(warnings, []);
  const t = read(bytes).pages[0].text[0];
  const ws = t.chars.map((c) => Math.round(c.w / t.size * 1000));
  assert.deepEqual(ws, [850, 250, 500, 700, 600, 500, 600]);
});

test("damaged Arabic GSUB tables render safely without trapping", async () => {
  const base = { " ": 250, "م": 400, "ر": 400, "ح": 400, "ب": 400, "ا": 400, "ل": 400, "\ue000": 600, "\ue001": 500, "\ue002": 850 };
  const goodGsub = gsub(base, {
    init: { "م": "\ue000", "ل": "\ue000" },
    fina: { "ا": "\ue001", "ر": "\ue001" },
    rlig: { "\ue000\ue001": "\ue002" },
  }, false, "arab");
  const bads = [
    Buffer.alloc(0),
    Buffer.alloc(10, 0xff),
    goodGsub.subarray(0, goodGsub.length >> 1),
    Buffer.from(goodGsub.map((b, i) => (i > 12 && i % 5 === 0 ? 0xff : b))),
  ];
  for (const bad of bads) {
    const font = ttf({ widths: base, name: "BadAr", more: { GSUB: bad } });
    const bytes = await pdf(
      `<!doctype html><style>@font-face{font-family:B;src:url(b.ttf)}body{font:16px B}</style><p dir="rtl">مرحبا لا</p>`,
      { ...OPTS({ "b.ttf": font }), tagged: false },
    );
    assert.ok(bytes.length > 100);
  }
});

test("letter-spacing is omitted on Arabic letters and ligatures, kept on spaces, Latin and Hebrew", async () => {
  const heWidths = { " ": 250 };
  for (let cp = 0x05d0; cp <= 0x05ea; cp++) heWidths[String.fromCodePoint(cp)] = 600;
  const heFont = ttf({ widths: heWidths, name: "HeLs" });
  const arWidths = { " ": 250, "A": 500, "B": 500, "م": 400, "ر": 400, "ح": 400, "ب": 400, "ا": 400, "ل": 400, "\ue000": 600, "\ue001": 500, "\ue002": 700, "\ue003": 850 };
  const arLigaFont = ttf({
    widths: arWidths,
    name: "ArLs",
    more: {
      GSUB: gsub(arWidths, {
        init: { "م": "\ue000", "ح": "\ue000", "ل": "\ue000" },
        medi: { "ب": "\ue002" },
        fina: { "ر": "\ue001", "ا": "\ue001" },
        liga: { "\ue000\ue001": "\ue003" },
      }, false, "arab"),
    },
  });
  const html = `<!doctype html><style>
    @font-face { font-family: A; src: url(ar.ttf); }
    @font-face { font-family: H; src: url(he.ttf); }
    body { margin: 0; font: 20px/1.4 A; }
    p { margin: 0; }
    .he { font-family: H; }
  </style>
  <p dir="rtl" style="letter-spacing:0">مرحبا لا</p>
  <p dir="rtl" style="letter-spacing:4px">مرحبا لا</p>
  <p dir="rtl" style="letter-spacing:-2px">مرحبا لا</p>
  <p dir="rtl" style="letter-spacing:4px">مرحبا AB لا</p>
  <p class="he" dir="rtl" style="letter-spacing:0">שלום עולם</p>
  <p class="he" dir="rtl" style="letter-spacing:4px">שלום עולם</p>`;
  const bytes = await pdf(html, { ...OPTS({ "ar.ttf": arLigaFont, "he.ttf": heFont }), tagged: false });
  const runs = read(bytes).pages[0].text;
  // Group text runs by baseline y (descending in PDF coordinates -> top-to-bottom).
  const byY = new Map();
  for (const r of runs) {
    const k = Math.round(r.y * 10);
    if (!byY.has(k)) byY.set(k, []);
    byY.get(k).push(r);
  }
  const lines = [...byY.entries()].sort((a, b) => b[0] - a[0]).map(([, rs]) => rs.flatMap((r) => r.chars).sort((a, b) => a.x - b.x));
  // Line 0 (0px): لا(850) ' '(250) ا(500) ب(700) ح(600) ر(500) م(600); 20px = 15pt => 4px = 3pt.
  const span = (cs) => (cs.at(-1).x + cs.at(-1).w) - cs[0].x;
  const w0 = span(lines[0]);
  const w4 = span(lines[1]);
  const wm2 = span(lines[2]);
  // Only the single space between مرحبا and لا changes by +4px (+3pt) / -2px (-1.5pt); optional Arabic liga stays active!
  assert.ok(Math.abs((w4 - w0) - 3) < 0.05, `Arabic +4px adds only 3pt for 1 space, got ${w4 - w0}`);
  assert.ok(Math.abs((wm2 - w0) - (-1.5)) < 0.05, `Arabic -2px subtracts only 1.5pt for 1 space, got ${wm2 - w0}`);
  // Line 3 ("مرحبا AB لا", +4px): 2 spaces + 2 Latin letters = 4 * 3pt = 12pt extra vs unspaced (w0 + space + AB).
  const wMix = span(lines[3]);
  const expectedMix = w0 + (250 + 500 + 500) / 1000 * 15 + 4 * 3;
  assert.ok(Math.abs(wMix - expectedMix) < 0.05, `Mixed Arabic+Latin+4px: got ${wMix}, expected ${expectedMix}`);
  // Lines 4 vs 5 (Hebrew "שלום עולם", 8 letters + 1 space = 9 glyphs): +4px shifts start left by 9 * 3pt = 27pt (8 inter-glyph gaps = 24pt).
  assert.ok(Math.abs((lines[4][0].x - lines[5][0].x) - 27) < 0.05, `Hebrew +4px shifts start left by 27pt, got ${lines[4][0].x - lines[5][0].x}`);
  assert.ok(Math.abs((span(lines[5]) - span(lines[4])) - 24) < 0.05, `Hebrew +4px adds 24pt between 9 glyphs, got ${span(lines[5]) - span(lines[4])}`);
});
