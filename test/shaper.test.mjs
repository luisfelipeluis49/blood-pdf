// Shaping with HarfBuzz (option `harfbuzz`): glyph numbers, offsets, text order, options, CFF, and hostile inputs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { init } from "../js/engine.js";
import { launch, pdf, PDFMemoryLimitError } from "../js/mod.js";
import { colours, gsub, otf, shaping, ttf, variations } from "./font.mjs";
import { objects, read } from "./read.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const HB_BYTES = fs.readFileSync(path.join(root, "node_modules/harfbuzzjs/dist/harfbuzz.wasm"));
const HB_MOD = new WebAssembly.Module(HB_BYTES);

const plain = (o) => Buffer.from(o?.data ?? "").toString("latin1");

function pdftotext(bytes) {
  try {
    return execFileSync("pdftotext", ["-", "-"], { input: Buffer.from(bytes) }).toString("utf8").trim();
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

/** Runs HarfBuzz directly on `fontBytes` and `text`, returning `{ gid, cl, xadv, xoff, yoff }[]`. */
function hbShape(fontBytes, text) {
  let hb;
  const grow = (n) => {
    try {
      hb.memory.grow(Math.ceil((n - hb.memory.buffer.byteLength) / 65536));
      return 1;
    } catch {
      return 0;
    }
  };
  const env = new Proxy({}, { get: () => grow });
  hb = new WebAssembly.Instance(HB_MOD, { env, wasi_snapshot_preview1: env }).exports;
  hb.__wasm_call_ctors();
  const fp = hb.malloc(fontBytes.length);
  new Uint8Array(hb.memory.buffer, fp, fontBytes.length).set(fontBytes);
  const f = hb.hb_font_create(hb.hb_face_create(hb.hb_blob_create(fp, fontBytes.length, 1, 0, 0), 0));
  const buf = hb.hb_buffer_create();
  const tp = hb.malloc(Math.max(256, text.length * 2 + 16));
  const dv = new DataView(hb.memory.buffer);
  for (let i = 0; i < text.length; i++) dv.setUint16(tp + i * 2, text.charCodeAt(i), true);
  hb.hb_buffer_add_utf16(buf, tp, text.length, 0, text.length);
  hb.hb_buffer_guess_segment_properties(buf);
  hb.hb_shape(f, buf, 0, 0);
  const info = hb.hb_buffer_get_glyph_infos(buf, tp);
  const pos = hb.hb_buffer_get_glyph_positions(buf, 0);
  const v = new DataView(hb.memory.buffer);
  const n = v.getUint32(tp, true);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      gid: v.getUint32(info + i * 20, true),
      cl: v.getUint32(info + i * 20 + 8, true),
      xadv: v.getInt32(pos + i * 20, true),
      xoff: v.getInt32(pos + i * 20 + 8, true),
      yoff: v.getInt32(pos + i * 20 + 12, true),
    });
  }
  return out;
}

/**
 * Extracts every drawn glyph from the PDF's embedded TrueType subset: for composite glyphs, returns each component's
 * `{ w, dx, dy }` (in font units, where unique widths identify original glyph IDs) and the composite's `{ adv, text }`.
 */
function pdfClusters(bytes) {
  const all = objects(bytes);
  const file = all.find((o) => /\/Length1 /.test(o?.dict ?? ""));
  assert.ok(file, "embedded TTF subset present");
  const d = Buffer.from(file.data);
  const table = (tag) => {
    for (let p = 12; ; p += 16) if (d.toString("latin1", p, p + 4) === tag) return d.readUInt32BE(p + 8);
  };
  const [glyf, loca, hmtx] = ["glyf", "loca", "hmtx"].map(table);
  const texts = {};
  for (const o of all) {
    if (plain(o).includes("beginbfchar")) {
      for (const [, cid, to] of plain(o).matchAll(/<([0-9A-F]{4})> ?<([0-9A-F]+)>/g)) {
        texts[parseInt(cid, 16)] = Buffer.from(to, "hex").swap16().toString("utf16le");
      }
    }
  }
  const stream = all.map(plain).filter((s) => /\bBT\b/.test(s)).join("\n");
  const out = [];
  for (const [, hex] of stream.matchAll(/<([0-9A-F]+)>Tj/g)) {
    for (const [h] of hex.matchAll(/[0-9A-F]{4}/g)) {
      const cid = parseInt(h, 16);
      if (cid === 1) continue; // space
      const adv = d.readUInt16BE(hmtx + cid * 4);
      const off = d.readUInt32BE(loca + cid * 4);
      const end = d.readUInt32BE(loca + cid * 4 + 4);
      const parts = [];
      if (end > off && d.readInt16BE(glyf + off) === -1) {
        for (let flags = 0x20, q = glyf + off + 10; flags & 0x20; q += 8) {
          flags = d.readUInt16BE(q);
          const sub = d.readUInt16BE(q + 2);
          parts.push({ w: d.readUInt16BE(hmtx + sub * 4), dx: d.readInt16BE(q + 4), dy: d.readInt16BE(q + 6) });
        }
      }
      out.push({ cid, adv, text: texts[cid], parts });
    }
  }
  return out;
}

// Synthetic Devanagari font with unique advance widths per glyph (so width uniquely identifies every glyph ID),
// a pre-base matra (ि), a virama conjunct ligature (क्ष -> \ue000), and a below-base mark (ु) with GPOS mark positioning.
const DEVA_WIDTHS = {
  " ": 250,
  "क": 611, "ख": 623, "ग": 637, "त": 649, "न": 661, "ब": 673, "म": 683, "र": 691, "ष": 701, "स": 709,
  "ा": 313, "ि": 331, "ी": 347, "ु": 11, "े": 17, "्": 23,
  "\ue000": 787, "\ue001": 457,
};
const DEVA_FONT = ttf({
  widths: DEVA_WIDTHS,
  name: "DevaTest",
  more: shaping(DEVA_WIDTHS, {
    script: "deva",
    marks: "ुे्",
    gsub: [
      { tag: "akhn", ligature: { "क्\u0937": "\ue000" } },
      { tag: "half", ligature: { "स्": "\ue001" } },
    ],
    gpos: [
      { tag: "blwm", mark: { bases: { "क": [[310, 0]], "\ue000": [[390, -20]] }, marks: { "ु": [0, 40, 120] } } },
      { tag: "abvm", mark: { bases: { "त": [[320, 700]], "म": [[340, 700]] }, marks: { "े": [0, 30, 50] } } },
    ],
  }),
});

test("glyph numbers, offsets and advances in the PDF match HarfBuzz, and text extracts in order", async () => {
  const words = ["किताब", "क्षु", "नमस्ते"];
  const html = `<!doctype html><style>@font-face{font-family:D;src:url(d.ttf)}body{margin:0;font:20px D}</style><p>${words.join(" ")}</p>`;
  const warnings = [];
  const bytes = await pdf(html, { tagged: false, harfbuzz: HB_MOD, assets: { "d.ttf": DEVA_FONT }, onWarning: (w) => warnings.push(w) });
  assert.deepEqual(warnings, []);

  // Build original glyph ID -> advance width table from DEVA_FONT.
  const origWidths = [500, ...Object.keys(DEVA_WIDTHS).map((c) => c.codePointAt(0)).sort((a, b) => a - b).map((cp) => DEVA_WIDTHS[String.fromCodePoint(cp)])];

  // Compare every cluster emitted in the PDF against what HarfBuzz returns directly for each word.
  const expected = [];
  for (const word of words) {
    const shaped = hbShape(DEVA_FONT, word);
    for (let i = 0; i < shaped.length; ) {
      const cl = shaped[i].cl;
      let j = i + 1;
      while (j < shaped.length && shaped[j].cl === cl) j++;
      const end = j < shaped.length ? shaped[j].cl : word.length;
      let pen = 0;
      const parts = [];
      for (let k = i; k < j; k++) {
        parts.push({ w: origWidths[shaped[k].gid], dx: pen + shaped[k].xoff, dy: shaped[k].yoff });
        pen += shaped[k].xadv;
      }
      expected.push({ adv: pen, text: word.slice(cl, end), parts });
      i = j;
    }
  }
  const actual = pdfClusters(bytes).map(({ adv, text, parts }) => ({ adv, text, parts }));
  assert.deepEqual(actual, expected);

  // Verify text extraction order via both read() and pdftotext.
  const doc = read(bytes);
  assert.equal(doc.pages[0].text.map((t) => t.s).join(""), words.join(" "));
  const txt = pdftotext(bytes);
  if (txt != null) assert.equal(txt, words.join(" "));
});

test("harfbuzz option accepts Module, bytes, { default }, and launch({ harfbuzz }), and warns without it", async () => {
  const html = `<!doctype html><style>@font-face{font-family:D;src:url(d.ttf)}body{font:20px D}</style><p>किताब क्षु</p>`;
  const base = { tagged: false, metadata: { creationDate: null }, assets: { "d.ttf": DEVA_FONT } };

  const byMod = await pdf(html, { ...base, harfbuzz: HB_MOD });
  const byBytes = await pdf(html, { ...base, harfbuzz: HB_BYTES });
  const byU8 = await pdf(html, { ...base, harfbuzz: new Uint8Array(HB_BYTES) });
  const byDefaultMod = await pdf(html, { ...base, harfbuzz: { default: HB_MOD } });
  const byDefaultBytes = await pdf(html, { ...base, harfbuzz: { default: HB_BYTES } });
  assert.deepEqual(byBytes, byMod);
  assert.deepEqual(byU8, byMod);
  assert.deepEqual(byDefaultMod, byMod);
  assert.deepEqual(byDefaultBytes, byMod);

  // launch({ harfbuzz }) passes the shaper to pages.
  const browser = await launch({ harfbuzz: HB_MOD, assets: { "d.ttf": DEVA_FONT } });
  const page = await browser.newPage();
  await page.setContent(html);
  const byLaunch = await page.pdf({ tagged: false, metadata: { creationDate: null } });
  await browser.close();
  assert.deepEqual(byLaunch, byMod);

  // Without `harfbuzz`, unsupported scripts warn and suggest the option.
  const warnings = [];
  await pdf(html, { ...base, onWarning: (w) => warnings.push(w) });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].code, "missing_glyph");
  assert.match(warnings[0].message, /harfbuzz/);
});

test("CFF Arabic marks with harfbuzz match built-in positions in both RTL and LTR paragraphs", async () => {
  const c = { " ": 250, "ب": 500, "ت": 600, "\u064e": 0 };
  const font = otf({
    widths: c,
    more: shaping(c, {
      script: "arab",
      marks: "\u064e",
      gpos: [{ tag: "mark", mark: { bases: { "ب": [[250, 600]], "ت": [[300, 600]] }, marks: { "\u064e": [0, 50, 100] } } }],
    }),
  });
  const html = `<!doctype html><style>@font-face{font-family:A;src:url(a.otf)}body{font:20px A}</style><p dir="rtl">بَ تَ</p><p>بَ</p>`;
  const bHb = await pdf(html, { tagged: false, harfbuzz: HB_MOD, assets: { "a.otf": font } });
  const bOwn = await pdf(html, { tagged: false, assets: { "a.otf": font } });
  const coords = (b) => read(b).pages[0].text.map((t) => [Math.round(t.x * 10), Math.round(t.y * 10)]);
  assert.deepEqual(coords(bHb), coords(bOwn));
});

test("mark_for past ROOM=6724 does not trap, and large advances with small upem clamp instead of wrapping", async () => {
  // Fill e.glyphs to ROOM=6724, then trigger mark_for on cached CFF marks with distinct anchor offsets.
  const otfChars = { " ": 250, "\u064e": 0 };
  for (let cp = 0x4e00; cp < 0x4e00 + 6700; cp++) otfChars[String.fromCodePoint(cp)] = 500;
  const bases = {}, bChars = [];
  for (let i = 0; i < 23; i++) {
    const ch = String.fromCodePoint(0x0627 + i);
    otfChars[ch] = 500;
    bases[ch] = [[100 + i * 37, 500 + i * 29]];
    bChars.push(ch);
  }
  const otfFont = otf({
    widths: otfChars,
    more: shaping(otfChars, { script: "arab", marks: "\u064e", gpos: [{ tag: "mark", mark: { bases, marks: { "\u064e": [0, 10, 10] } } }] }),
  });
  let filler = "";
  for (let cp = 0x4e00; cp < 0x4e00 + 6700; cp++) filler += String.fromCodePoint(cp);
  const html = `<!doctype html><style>@font-face{font-family:O;src:url(o.otf)}body{font:10px O}</style>
    <p>${filler}</p><p dir="rtl">${bChars.join(" ")}</p><p dir="rtl">${bChars.map((c) => c + "\u064e").join(" ")}</p>`;
  const bytes = await pdf(html, { tagged: false, harfbuzz: HB_MOD, assets: { "o.otf": otfFont } });
  assert.ok(read(bytes).pages.length >= 1);

  // Small unitsPerEm (16) + huge advance (32000) clamps to 65535 instead of wrapping u16 to 33920.
  const smallChars = { " ": 10, "क": 16 };
  const smallFont = Buffer.from(ttf({
    widths: smallChars,
    more: shaping(smallChars, { script: "deva", gpos: [{ tag: "kern", move: { "क": [0, 0, 32000] } }] }),
  }));
  const n = smallFont.readUInt16BE(4);
  for (let i = 0; i < n; i++) {
    const off = 12 + i * 16;
    if (smallFont.toString("ascii", off, off + 4) === "head") smallFont.writeUInt16BE(16, smallFont.readUInt32BE(off + 8) + 18);
  }
  const bSmall = await pdf(`<!doctype html><style>@font-face{font-family:S;src:url(s.ttf)}body{font:10px S}</style><p>क</p>`, {
    tagged: false, harfbuzz: HB_MOD, assets: { "s.ttf": smallFont },
  });
  const wEntry = objects(bSmall).map((o) => o?.dict ?? "").find((d) => /\/W\[1\[/.test(d));
  assert.match(wEntry, /65535/);
});

test("leading joiners, mixed RTL+Indic in one font, emoji before joiners, and missing-font warning with harfbuzz", async () => {
  // Leading ZWJ before Arabic joins to final/medial with HarfBuzz, matching built-in shaping.
  const arWidths = { " ": 250, "ب": 400, "\ue000": 500, "\ue001": 600, "\ue002": 700, "क": 510, "्": 0, "ष": 520, "\ue003": 810 };
  const arGsub = gsub(arWidths, { fina: { "ب": "\ue000" }, init: { "ب": "\ue001" }, medi: { "ب": "\ue002" } }, false, "arab");
  const arFont = ttf({ widths: arWidths, more: { GSUB: arGsub } });
  const zwjHtml = `<!doctype html><style>@font-face{font-family:A;src:url(a.ttf)}body{font:20px A}</style><p dir="rtl">ب \u200dب ب\u200d \u200dب\u200d</p>`;
  const ws = (b) => read(b).pages[0].text[0].chars.map((c) => Math.round((c.w / 15) * 1000));
  const hbWs = ws(await pdf(zwjHtml, { tagged: false, harfbuzz: HB_MOD, assets: { "a.ttf": arFont } }));
  const ownWs = ws(await pdf(zwjHtml, { tagged: false, assets: { "a.ttf": arFont } }));
  assert.deepEqual(hbWs, [700, 250, 600, 250, 500, 250, 400]);
  assert.deepEqual(hbWs, ownWs);

  // Emoji earlier in the paragraph does not swallow a leading ZWJ before a later shaped word.
  const ew = { " ": 250, "👩": 1000, "🏽": 1000, "😀": 1000, "\u200d": 0, "\ue000": 1200 };
  const eFont = ttf({ widths: ew, wide: true, more: { GSUB: gsub(ew, { ccmp: { "👩\u200d😀": "\ue000" } }, false, "DFLT") } });
  const emHtml = `<!doctype html><style>@font-face{font-family:A;src:url(a.ttf)}@font-face{font-family:A;src:url(e.ttf)}body{font:20px A}</style><p>👩\u200d😀 \u200dب</p>`;
  const emRuns = read(await pdf(emHtml, { tagged: false, harfbuzz: HB_MOD, assets: { "a.ttf": arFont, "e.ttf": eFont } })).pages[0].text;
  assert.equal(Math.round((emRuns.at(-1).chars[0].w / 15) * 1000), 500);

  // Mixed Arabic + Devanagari in a single font without space still runs Devanagari GSUB (split at RTL/LTR boundary).
  const mixFont = ttf({
    widths: arWidths,
    more: shaping(arWidths, { script: "deva", gsub: [{ tag: "akhn", ligature: { "क्ष": "\ue003" } }] }),
  });
  const mixBytes = await pdf(`<!doctype html><style>@font-face{font-family:M;src:url(m.ttf)}body{font:20px M}</style><p>بक्ष</p>`, {
    tagged: false, harfbuzz: HB_MOD, assets: { "m.ttf": mixFont },
  });
  const mixChars = read(mixBytes).pages[0].text.flatMap((t) => t.chars.map((c) => [c.c, Math.round((c.w / 15) * 1000)]));
  assert.deepEqual(mixChars, [["ب", 400], ["क्ष", 810]]);

  // With harfbuzz enabled, missing Indic letters warn "No font has ..." instead of "Script not supported ... need harfbuzz".
  const warnings = [];
  await pdf(`<p>नमस्ते</p>`, { tagged: false, harfbuzz: HB_MOD, onWarning: (w) => warnings.push(w) });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].code, "missing_glyph");
  assert.match(warnings[0].message, /^No font has/);
  assert.doesNotMatch(warnings[0].message, /Script not supported/);
});

test("memory and speed: 300 pages, sequential and concurrent renders, blobs realloc reuse, and maxMemoryBytes", async () => {
  // 300+ pages of Hindi with the synthetic Devanagari font.
  const para = "<p>किताब क्षु नमस्ते किताब क्षु नमस्ते किताब क्षु नमस्ते किताब क्षु नमस्ते किताब क्षु नमस्ते किताब क्षु नमस्ते</p>\n";
  const longBytes = await pdf(
    `<!doctype html><style>@font-face{font-family:D;src:url(d.ttf)}body{font:16px/1.6 D;margin:24px}</style>${para.repeat(7600)}`,
    { tagged: false, harfbuzz: HB_MOD, assets: { "d.ttf": DEVA_FONT } },
  );
  const longPages = +/\/Count (\d+)/.exec(objects(longBytes)[2].dict)[1];
  assert.ok(longPages >= 300, `expected >= 300 pages, got ${longPages}`);

  // Several renders one after another and concurrent renders (with and without harfbuzz) agree and do not interfere.
  const smallHtml = `<!doctype html><style>@font-face{font-family:D;src:url(d.ttf)}body{font:16px D}</style><p>किताब क्षु नमस्ते</p>`;
  const opts = { tagged: false, metadata: { creationDate: null }, harfbuzz: HB_MOD, assets: { "d.ttf": DEVA_FONT } };
  const first = await pdf(smallHtml, opts);
  for (let i = 0; i < 6; i++) assert.deepEqual(await pdf(smallHtml, opts), first);
  const [c1, c2, c3] = await Promise.all([
    pdf(smallHtml, opts),
    pdf(smallHtml, { ...opts, harfbuzz: HB_BYTES }),
    pdf(smallHtml, { tagged: false, metadata: { creationDate: null }, assets: { "d.ttf": DEVA_FONT } }),
  ]);
  assert.deepEqual(c1, first);
  assert.deepEqual(c2, first);
  assert.notEqual(Buffer.compare(c1, c3), 0);

  // Font pointer moving across Engine.blobs reallocations reuses the cached HarfBuzz copy instead of growing hb memory.
  const chars = { " ": 250, "\u094d": 0 };
  const bases = [], marks = [];
  for (let cp = 0x0915; cp <= 0x0939; cp++) { const s = String.fromCodePoint(cp); chars[s] = 500; bases.push(s); }
  for (let cp = 0x093e; cp <= 0x094c; cp++) { const s = String.fromCodePoint(cp); chars[s] = 0; marks.push(s); }
  const many = Object.fromEntries(bases.map((b) => [b, b.repeat(15)]));
  const reallocFont = ttf({ widths: chars, more: shaping(chars, { script: "deva", gsub: [{ tag: "ccmp", many }] }) });
  const words = [];
  for (const a of bases) for (const b of bases.slice(0, 15)) for (const m of marks.slice(0, 10)) words.push(a + "\u094d" + b + m);
  const reallocHtml = `<!doctype html><style>@font-face{font-family:D;src:url(d.ttf)}body{font:10px D}</style>` +
    words.slice(0, 3000).map((w, i) => (i % 50 === 0 ? `<p>${w} ${"a".repeat(5000)}</p>` : w)).join(" ");
  const OrigInst = WebAssembly.Instance;
  let hbMem = null;
  const seenPtrs = new Set();
  init(fs.readFileSync(path.join(root, "js/blood-pdf.wasm")));
  WebAssembly.Instance = class extends OrigInst {
    constructor(mod, imp) {
      if (mod !== HB_MOD && imp?.env?.bp_shape) {
        const orig = imp.env.bp_shape;
        imp = { ...imp, env: { ...imp.env, bp_shape: (f, ...rest) => { seenPtrs.add(f); return orig(f, ...rest); } } };
      }
      super(mod, imp);
      if (mod === HB_MOD) hbMem = this.exports.memory;
    }
  };
  try {
    await pdf(reallocHtml, { tagged: false, harfbuzz: HB_MOD, assets: { "d.ttf": reallocFont } });
    assert.ok(seenPtrs.size >= 2, `expected Engine.blobs reallocation to move font pointer, saw ${seenPtrs.size}`);
    assert.ok(hbMem.buffer.byteLength <= 1 << 20, `hb memory grew too much on realloc: ${hbMem.buffer.byteLength}`);
  } finally {
    WebAssembly.Instance = OrigInst;
    init(fs.readFileSync(path.join(root, "js/blood-pdf.wasm")));
  }

  // maxMemoryBytes caps engine + HarfBuzz combined memory and recovers cleanly on the next render.
  const paddedFont = ttf({ widths: DEVA_WIDTHS, more: { DUMM: Buffer.alloc(3 << 20, 1) } });
  await assert.rejects(
    pdf(smallHtml, { tagged: false, harfbuzz: HB_MOD, assets: { "d.ttf": paddedFont }, maxMemoryBytes: 8 << 20 }),
    PDFMemoryLimitError,
  );
  assert.deepEqual(await pdf(smallHtml, opts), first);
});

test("HarfBuzz gets the width, the size and axes of a font's own, and the features that CSS sets", async () => {
  const chars = { " ": 250, "क": 500, "ख": 400, "\ue000": 900 };
  const wider = (by) => ({ 0: [0, 0], 1: [by, 0], 2: [by, 0], 3: [0, 0], 4: [0, 0], 5: [by, 0], 6: [0, 0], 7: [0, 0] });
  const font = ttf({
    widths: chars,
    more: {
      ...variations(chars, {
        axes: { wght: [100, 400, 900], wdth: [50, 100, 200], opsz: [8, 20, 45], WONK: [0, 0, 1] },
        moves: { "क": [{ at: { wdth: 1 }, by: wider(100) }, { at: { opsz: 1 }, by: wider(30) }, { at: { WONK: 1 }, by: wider(7) }] },
      }),
      ...shaping(chars, { script: "deva", gsub: [{ tag: "ss01", ligature: { "ख": "\ue000" } }, { tag: "clig", ligature: { "खख": "\ue000" } }] }),
    },
  });
  const widths = async (...styles) => {
    const html = `<!doctype html><style>@font-face{font-family:V;src:url(v.ttf);font-weight:100 900;font-stretch:50% 200%}body{font:20px V}</style>`
      + styles.map(([css, text]) => `<p style="${css}">${text}</p>`).join("");
    const out = read(await pdf(html, { tagged: false, harfbuzz: HB_MOD, assets: { "v.ttf": font } }));
    return out.pages[0].text.map((t) => Math.round((t.chars.reduce((n, c) => n + c.w, 0) / t.size) * 1000));
  };
  assert.deepEqual(await widths(["", "क"], ["font-stretch:200%", "क"], ["font-stretch:150%", "क"]), [500, 600, 550]);
  assert.deepEqual(await widths(["font-variation-settings:'WONK' 1", "क"], ["font-variation-settings:'WONK' 1,'wdth' 200", "क"]), [507, 607]);
  assert.deepEqual(await widths(["font-size:45px", "क"], ["font-variation-settings:'opsz' 45", "क"]), [530, 530]);
  assert.deepEqual(await widths(["", "ख"], ["font-feature-settings:'ss01'", "ख"], ["", "खख"], ["font-variant-ligatures:none", "खख"]), [400, 900, 900, 800]);
});

test("::first-letter keeps Indic matras, conjuncts and combining marks with the first letter", async () => {
  const html = `<!doctype html><style>
    @font-face{font-family:D;src:url(d.ttf)}
    body{font:20px D}
    p::first-letter{font-size:40px;color:red}
  </style><p>किताब</p><p>क्षु</p><p>कुत्ता</p>`;
  const bytes = await pdf(html, { tagged: false, harfbuzz: HB_MOD, assets: { "d.ttf": DEVA_FONT } });
  const runs = read(bytes).pages[0].text.map((t) => [t.s, t.size, t.fill]);
  assert.deepEqual(runs, [
    ["कि", 30, "1 0 0 rg"], ["ताब", 15, "0 g"],
    ["क्षु", 30, "1 0 0 rg"],
    ["कु", 30, "1 0 0 rg"], ["त्ता", 15, "0 g"],
  ]);
});

test("hostile inputs: broken fonts, huge GSUB expansion, odd clusters, long runs, variable fonts, joiners, layout, tagged, PDF/A", async () => {
  // 1. Broken and cut-off fonts render safely without trapping.
  const corruptTable = (tag) => {
    const b = Buffer.from(DEVA_FONT);
    const n = b.readUInt16BE(4);
    for (let i = 0; i < n; i++) {
      const off = 12 + i * 16;
      if (b.toString("ascii", off, off + 4) === tag) {
        const at = b.readUInt32BE(off + 8), len = b.readUInt32BE(off + 12);
        b.fill(0xff, at + 10, at + Math.min(len, 256));
      }
    }
    return b;
  };
  for (const bad of [Buffer.alloc(0), DEVA_FONT.subarray(0, 16), DEVA_FONT.subarray(0, DEVA_FONT.length >> 1), corruptTable("GSUB"), corruptTable("GPOS")]) {
    const b = await pdf(`<!doctype html><style>@font-face{font-family:B;src:url(b.ttf)}body{font:16px B}</style><p>किताब क्षु नमस्ते</p>`, {
      tagged: false, harfbuzz: HB_MOD, assets: { "b.ttf": bad },
    });
    assert.ok(read(b).pages.length >= 1);
  }

  // 2. GSUB expanding 1 glyph into 400 glyphs (chained 20 x 20) finishes safely.
  const expChars = { " ": 250, "क": 500, "ख": 500, "ग": 500 };
  const expFont = ttf({
    widths: expChars,
    more: shaping(expChars, { script: "deva", gsub: [{ tag: "ccmp", many: { "क": "ख".repeat(20) } }, { tag: "ccmp", many: { "ख": "ग".repeat(20) } }] }),
  });
  const bExp = await pdf(`<!doctype html><style>@font-face{font-family:E;src:url(e.ttf)}body{font:16px E}</style><p>क ${"क".repeat(12)}</p>`, {
    tagged: false, harfbuzz: HB_MOD, assets: { "e.ttf": expFont },
  });
  assert.ok(read(bExp).pages.length >= 1);

  // 3. Clusters in odd orders, huge cluster IDs, out-of-range glyph IDs, n=0, extreme advances/offsets, 500 glyphs in 1 cluster (TTF & OTF).
  const oddChars = { " ": 250, "क": 500, "ख": 500, "ग": 500, "घ": 500 };
  const oddFonts = [ttf({ widths: oddChars }), otf({ widths: oddChars })];
  const scenarios = [
    () => [],
    () => [[1, 0, 500, 0, 0], [2, 3, 500, 0, 0], [3, 1, 500, 0, 0], [4, 2, 500, 0, 0]],
    () => [[1, 3, 500, 0, 0], [2, 0, 500, 0, 0], [3, 2, 500, 0, 0], [4, 1, 500, 0, 0]],
    () => [[1, 65535, 500, 0, 0], [2, 1000, 500, 0, 0]],
    () => [[65535, 0, 500, 0, 0], [999, 1, 500, 0, 0], [0, 2, 500, 0, 0]],
    () => [[1, 0, -32000, -32000, -32000], [2, 0, 32767, 32767, 32767], [3, 1, 32767, 32767, -32768]],
    () => Array.from({ length: 500 }, (_, i) => [1 + (i % 4), 0, 100, i * 10, -i * 5]),
  ];
  const OrigInst = WebAssembly.Instance;
  try {
    for (const gen of scenarios) {
      for (const f of oddFonts) {
        let engMem = null;
        init(fs.readFileSync(path.join(root, "js/blood-pdf.wasm")));
        WebAssembly.Instance = class extends OrigInst {
          constructor(mod, imp) {
            if (mod !== HB_MOD && imp?.env?.bp_shape) {
              imp = {
                ...imp,
                env: {
                  ...imp.env,
                  bp_shape: (fp, fs, tp, tl, face, places, axes, wants, features, dir, lp, ll, to, room) => {
                    const rows = gen();
                    const dv = new DataView(engMem.buffer);
                    const n = Math.min(rows.length, Math.floor(room / 10));
                    for (let i = 0; i < n; i++) rows[i].forEach((v, k) => dv.setInt16(to + i * 10 + k * 2, v, false));
                    return rows.length;
                  },
                },
              };
            }
            super(mod, imp);
            if (this.exports.bp_render) engMem = this.exports.memory;
          }
        };
        const b = await pdf(`<!doctype html><style>@font-face{font-family:H;src:url(h)}body{font:20px H}</style><p>कखगघ</p>`, {
          tagged: false, harfbuzz: HB_MOD, assets: { h: f },
        });
        assert.ok(read(b).pages.length >= 1);
      }
    }
  } finally {
    WebAssembly.Instance = OrigInst;
    init(fs.readFileSync(path.join(root, "js/blood-pdf.wasm")));
  }

  // 4. Run longer than RUN (1024): 1500 chars without spaces extracts completely.
  const longWord = "नमस्ते".repeat(250);
  const bRun = await pdf(`<!doctype html><style>@font-face{font-family:D;src:url(d.ttf)}body{font:10px D;word-break:break-all}</style><p>${longWord}</p>`, {
    tagged: false, harfbuzz: HB_MOD, assets: { "d.ttf": DEVA_FONT },
  });
  assert.equal(read(bRun).pages.flatMap((p) => p.text.map((t) => t.s)).join(""), longWord);

  // 5. Variable font wght axis changes advance width through HarfBuzz.
  const varChars = { " ": 250, "क": 500, "ि": 300 };
  const varFont = ttf({
    widths: varChars,
    more: variations(varChars, {
      axes: { wght: [100, 400, 900] },
      moves: { "क": [{ at: { wght: 1 }, by: { 0: [0, 0], 1: [200, 0], 2: [200, 0], 3: [0, 0], 4: [0, 0], 5: [200, 0], 6: [0, 0], 7: [0, 0] } }] },
    }),
  });
  const bVar = await pdf(`<!doctype html><style>@font-face{font-family:V;src:url(v.ttf);font-weight:100 900}body{font:20px V}</style>
    <p style="font-weight:400">क</p><p style="font-weight:900">क</p>`, {
    tagged: false, harfbuzz: HB_MOD, assets: { "v.ttf": varFont },
  });
  assert.deepEqual(read(bVar).pages[0].text.map((t) => Math.round((t.chars[0].w / 15) * 1000)), [500, 700]);

  // 6. Joiners (U+200C/D) everywhere, emoji with joiners beside Indic, vertical text, letter-spacing, text-transform, narrow box.
  const ew = { " ": 250, "👩": 1000, "🏽": 1000, "😀": 1000, "\u200d": 0, "\ue000": 1100 };
  const eFont = ttf({
    widths: ew, wide: true,
    more: { ...colours(ew, { "👩": [["😀", 0]], "\ue000": [["😀", 0]] }, [[255, 0, 0, 255]]), GSUB: gsub(ew, { ccmp: { "👩\u200d😀": "\ue000" } }, false, "DFLT") },
  });
  const layoutHtml = `<!doctype html><style>
    @font-face{font-family:D;src:url(d.ttf)}
    @font-face{font-family:D;src:url(e.ttf)}
    body{font:16px D}
  </style>
    <p>\u200c \u200d \u200c\u200d \u200dक \u200cक क\u200d क\u200c क्\u200cष क्\u200dष</p>
    <p>👩\u200d😀किताब किताब👩\u200d😀</p>
    <div style="writing-mode:vertical-rl;height:120px">किताब नमस्ते</div>
    <p style="letter-spacing:4px">किताब क्षु</p>
    <p style="text-transform:uppercase">किताब hello</p>
    <p style="width:1px">किताब क्षु नमस्ते</p>`;
  const bLayout = await pdf(layoutHtml, { tagged: false, harfbuzz: HB_MOD, assets: { "d.ttf": DEVA_FONT, "e.ttf": eFont } });
  const layoutText = read(bLayout).pages[0].text.map((t) => t.s).join(" ");
  assert.ok(layoutText.includes("किताब") && layoutText.includes("क्षु") && layoutText.includes("HELLO"));

  // 7. tagged: true and PDF/A both produce valid PDFs with extractable Indic text.
  const tagHtml = `<!doctype html><style>@font-face{font-family:D;src:url(d.ttf)}body{font:16px D}</style><h1>नमस्ते</h1><p>किताब क्षु</p>`;
  const bTagged = await pdf(tagHtml, { tagged: true, harfbuzz: HB_MOD, assets: { "d.ttf": DEVA_FONT } });
  assert.match(read(bTagged).catalog, /\/StructTreeRoot/);
  assert.equal(read(bTagged).pages[0].text.map((t) => t.s).join(" "), "नमस्ते किताब क्षु");

  const bPdfa = await pdf(tagHtml, { tagged: true, metadata: { pdfa: true, title: "Deva" }, harfbuzz: HB_MOD, assets: { "d.ttf": DEVA_FONT } });
  const rawPdfa = Buffer.from(bPdfa).toString("latin1");
  assert.match(rawPdfa, /pdfaid:part="2"/);
  assert.match(rawPdfa, /\/DestOutputProfile/);
  const txtPdfa = pdftotext(bPdfa);
  if (txtPdfa != null) assert.ok(txtPdfa.includes("नमस्ते") && txtPdfa.includes("किताब"));
});
