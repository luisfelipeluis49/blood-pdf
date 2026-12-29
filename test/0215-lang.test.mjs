// Wave 1C (0.2.15) tests: UTF-32 non-BMP shaping, bp_shape 14-arg ABI, OpenType locl, Arabic Ext-B,
// unsupported-script warnings, CFF Nastaliq base offsets, locale-sensitive text-transform, per-script
// Intl.Segmenter, lazy font probe, goto() data: URLs, emulateTimezone/baseUrl/signal/timeout/validation,
// and WOFF2 ttcf font collections.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { liberation } from "../fonts/mod.js";
import { init } from "../js/engine.js";
import { createPDFStream, launch, pdf } from "../js/mod.js";
import { unwoff2 } from "../js/woff2.js";
import { gsub, otf, shaping, ttf } from "./font.mjs";
import { objects, read } from "./read.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const HB_BYTES = fs.readFileSync(path.join(root, "node_modules/harfbuzzjs/dist/harfbuzz.wasm"));
const HB_MOD = new WebAssembly.Module(HB_BYTES);
const PNG_1X1 = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082",
  "hex",
);

const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x & 0xffff, i * 2)); return b; };
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };

/** Builds a minimal GSUB table with multiple scripts and per-language `locl` single substitutions. */
function gsubLocl(chars, scriptMap) {
  const all = Object.keys(chars).map((c) => c.codePointAt(0)).sort((a, b) => a - b);
  const gid = (c) => all.indexOf(c.codePointAt(0)) + 1;

  const features = [];
  const lookups = [];
  const scriptEntries = [];

  for (const [scriptTag, langs] of Object.entries(scriptMap)) {
    const langEntries = [];
    let defaultLang = null;
    for (const [langTag, subs] of Object.entries(langs)) {
      const fIdx = features.length;
      const lIdx = lookups.length;
      if (subs && Object.keys(subs).length > 0) {
        const keys = Object.keys(subs).sort((a, b) => gid(a) - gid(b));
        const gids = keys.map(gid);
        const cover = u16(1, gids.length, ...gids);
        const sub = Buffer.concat([u16(2, 6 + gids.length * 2, gids.length, ...keys.map((k) => gid(subs[k]))), cover]);
        lookups.push(Buffer.concat([u16(1, 0, 1, 8), sub]));
        features.push({ tag: "locl", lookupIdx: lIdx });
        const langRec = u16(0, 0xffff, 1, fIdx);
        if (langTag === "dflt") defaultLang = langRec;
        else langEntries.push({ tag: langTag, data: langRec });
      } else {
        const langRec = u16(0, 0xffff, 0);
        if (langTag === "dflt") defaultLang = langRec;
        else langEntries.push({ tag: langTag, data: langRec });
      }
    }
    langEntries.sort((a, b) => (a.tag < b.tag ? -1 : 1));
    let scOff = 4 + langEntries.length * 6;
    const dfltOff = defaultLang ? scOff : 0;
    if (defaultLang) scOff += defaultLang.length;
    const recs = [];
    const bodies = defaultLang ? [defaultLang] : [];
    for (const le of langEntries) {
      recs.push(Buffer.from(le.tag), u16(scOff));
      bodies.push(le.data);
      scOff += le.data.length;
    }
    scriptEntries.push({ tag: scriptTag, data: Buffer.concat([u16(dfltOff, langEntries.length), ...recs, ...bodies]) });
  }

  scriptEntries.sort((a, b) => (a.tag < b.tag ? -1 : 1));
  let sOff = 2 + scriptEntries.length * 6;
  const sRecs = [], sBodies = [];
  for (const se of scriptEntries) {
    sRecs.push(Buffer.from(se.tag), u16(sOff));
    sBodies.push(se.data);
    sOff += se.data.length;
  }
  const scriptList = Buffer.concat([u16(scriptEntries.length), ...sRecs, ...sBodies]);

  let fOff = 2 + features.length * 6;
  const fRecs = [], fBodies = [];
  for (const fe of features) {
    fRecs.push(Buffer.from(fe.tag), u16(fOff));
    const fb = u16(0, 1, fe.lookupIdx);
    fBodies.push(fb);
    fOff += fb.length;
  }
  const featureList = Buffer.concat([u16(features.length), ...fRecs, ...fBodies]);

  let lOff = 2 + lookups.length * 2;
  const lOffs = lookups.map((b) => { const o = lOff; lOff += b.length; return o; });
  const lookupList = Buffer.concat([u16(lookups.length, ...lOffs), ...lookups]);

  const h = 10;
  return Buffer.concat([u16(1, 0, h, h + scriptList.length, h + scriptList.length + featureList.length), scriptList, featureList, lookupList]);
}

function encodeBase128(n) {
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (out.length) b |= 0x80;
    out.unshift(b);
  } while (n > 0);
  return Buffer.from(out);
}

function encode255U16(n) {
  if (n < 253) return Buffer.from([n]);
  return Buffer.from([253, (n >> 8) & 255, n & 255]);
}

function splitTables(sfnt) {
  const n = sfnt.readUInt16BE(4);
  const out = {};
  for (let i = 0; i < n; i++) {
    const p = 12 + i * 16;
    const tag = sfnt.toString("ascii", p, p + 4);
    const off = sfnt.readUInt32BE(p + 8);
    const len = sfnt.readUInt32BE(p + 12);
    out[tag] = sfnt.subarray(off, off + len);
  }
  return out;
}

/** Builds a synthetic WOFF2 `ttcf` collection with raw (untransformed) tables sharing common tables across fonts. */
function makeWoff2Ttc(sfnts) {
  const tableList = [];
  const fontEntries = [];
  const shared = new Map();
  const KNOWN_TAGS = "cmapheadhheahmtxmaxpnameOS/2postcvt fpgmglyflocaprepCFF ";
  for (const sfnt of sfnts) {
    const flavor = sfnt.readUInt32BE(0);
    const map = splitTables(sfnt);
    const indices = [];
    for (const [tag, data] of Object.entries(map)) {
      const key = tag + ":" + data.toString("hex");
      let idx = shared.get(key);
      if (idx === undefined) {
        idx = tableList.length;
        shared.set(key, idx);
        tableList.push({ tag, data });
      }
      indices.push(idx);
    }
    fontEntries.push({ flavor, indices });
  }
  const dirParts = [];
  for (const t of tableList) {
    const k = KNOWN_TAGS.indexOf(t.tag);
    if (k >= 0 && k % 4 === 0) {
      let flags = k / 4;
      // For glyf/loca null transform is 3 (top two bits = 11).
      if (t.tag === "glyf" || t.tag === "loca") flags |= 0xc0;
      dirParts.push(Buffer.from([flags]), encodeBase128(t.data.length));
    } else {
      dirParts.push(Buffer.from([63]), Buffer.from(t.tag, "ascii"), encodeBase128(t.data.length));
    }
  }
  const colParts = [u32(0x00010000), encode255U16(fontEntries.length)];
  for (const fe of fontEntries) {
    colParts.push(encode255U16(fe.indices.length), u32(fe.flavor), ...fe.indices.map(encode255U16));
  }
  const raw = Buffer.concat(tableList.map((t) => t.data));
  const comp = zlib.brotliCompressSync(raw);
  const head = Buffer.concat([
    Buffer.from("wOF2", "ascii"),
    u32(0x74746366), // flavor = ttcf
    u32(48 + Buffer.concat(dirParts).length + Buffer.concat(colParts).length + comp.length),
    u16(tableList.length, 0),
    u32(raw.length, comp.length),
    u16(1, 0),
    u32(0, 0, 0, 0, 0),
  ]);
  return Buffer.concat([head, ...dirParts, ...colParts, comp]);
}

function withSpyShape(fn) {
  const OrigInst = WebAssembly.Instance;
  const calls = [];
  init(fs.readFileSync(path.join(root, "js/blood-pdf.wasm")));
  WebAssembly.Instance = class extends OrigInst {
    constructor(mod, imp) {
      if (mod !== HB_MOD && imp?.env?.bp_shape) {
        const orig = imp.env.bp_shape;
        let mem;
        imp = {
          ...imp,
          env: {
            ...imp.env,
            bp_shape: (fp, fs, tp, tl, face, places, axes, wants, features, dir, lp, ll, to, room) => {
              const dv = new DataView(mem.buffer);
              const cps = [];
              for (let i = 0; i < tl; i++) cps.push(dv.getUint32(tp + i * 4, true));
              const lang = ll > 0 ? Buffer.from(mem.buffer, lp, ll).toString("utf8") : "";
              calls.push({ argCount: 14, cps, dir, lang });
              return orig(fp, fs, tp, tl, face, places, axes, wants, features, dir, lp, ll, to, room);
            },
          },
        };
        super(mod, imp);
        mem = this.exports.memory;
        return;
      }
      super(mod, imp);
    }
  };
  return fn(calls).finally(() => {
    WebAssembly.Instance = OrigInst;
    init(fs.readFileSync(path.join(root, "js/blood-pdf.wasm")));
  });
}

test("bp_shape 14-arg UTF-32 ABI, explicit dir & lang, non-BMP RTL Adlam & Chakma, and no stale word cache across lang", async () => {
  const adlam = { " ": 250, "\u{1e900}": 510, "\u{1e901}": 620, "\u{1e902}": 730, "\u{11103}": 540, "\u{11104}": 650, "क": 500, "\ue000": 900 };
  const font = ttf({
    widths: adlam,
    wide: true,
    more: { GSUB: gsubLocl(adlam, { latn: { dflt: {}, "SRB ": { "क": "\ue000" } } }) },
  });
  await withSpyShape(async (calls) => {
    const html = `<style>@font-face{font-family:U;src:url(u.ttf)}body{font:20px U}</style>
      <p dir="rtl">\u{1e900}\u{1e901}\u{1e902}</p>
      <p lang="mr">\u{11103}\u{11104}</p>
      <p lang="sr">क</p>
      <p lang="en">क</p>`;
    const bytes = await pdf(html, { tagged: false, harfbuzz: HB_MOD, assets: { "u.ttf": font } });
    const doc = read(bytes);
    const allText = doc.pages[0].text.map((t) => t.s).join(" ");
    // Adlam is RTL so visual extraction is reversed (U+1E902 U+1E901 U+1E900) without 16-bit truncation.
    assert.ok(allText.includes("\u{1e902}\u{1e901}\u{1e900}"), `Adlam extracted intact: ${allText}`);
    assert.ok(allText.includes("\u{11103}\u{11104}"), `Chakma extracted intact: ${allText}`);

    const adlamCall = calls.find((c) => c.cps[0] === 0x1e900);
    assert.ok(adlamCall, "bp_shape called for Adlam");
    assert.deepEqual(adlamCall.cps, [0x1e900, 0x1e901, 0x1e902]);
    assert.equal(adlamCall.dir, 1);

    const chakmaCall = calls.find((c) => c.cps[0] === 0x11103);
    assert.ok(chakmaCall, "bp_shape called for Chakma");
    assert.deepEqual(chakmaCall.cps, [0x11103, 0x11104]);
    assert.equal(chakmaCall.dir, 0);
    assert.equal(chakmaCall.lang, "mr");

    assert.ok(calls.some((c) => c.lang === "sr" && c.cps[0] === 0x0915));
    assert.ok(calls.some((c) => c.lang === "en" && c.cps[0] === 0x0915));
  });

  // Explicit dir=0 prevents descending mock clusters from being misclassified as RTL.
  const OrigInst = WebAssembly.Instance;
  try {
    init(fs.readFileSync(path.join(root, "js/blood-pdf.wasm")));
    WebAssembly.Instance = class extends OrigInst {
      constructor(mod, imp) {
        if (mod !== HB_MOD && imp?.env?.bp_shape) {
          let mem;
          imp = {
            ...imp,
            env: {
              ...imp.env,
              bp_shape: (fp, fs, tp, tl, face, places, axes, wants, features, dir, lp, ll, to, room) => {
                assert.equal(dir, 0);
                const dv = new DataView(mem.buffer);
                // Return 2 glyphs with descending cluster indices (1, 0) on an LTR Chakma run.
                [[1, 1, 540, 0, 0], [2, 0, 650, 0, 0]].forEach((row, i) => row.forEach((v, k) => dv.setInt16(to + i * 10 + k * 2, v, false)));
                return 2;
              },
            },
          };
          super(mod, imp);
          mem = this.exports.memory;
          return;
        }
        super(mod, imp);
      }
    };
    const b = await pdf(`<style>@font-face{font-family:U;src:url(u.ttf)}body{font:20px U}</style><p>\u{11103}\u{11104}</p>`, {
      tagged: false, harfbuzz: HB_MOD, assets: { "u.ttf": font },
    });
    assert.ok(read(b).pages.length >= 1);
  } finally {
    WebAssembly.Instance = OrigInst;
    init(fs.readFileSync(path.join(root, "js/blood-pdf.wasm")));
  }

  // HarfBuzz word cache distinguishes same code points under different `lang` values.
  const devaChars = { " ": 250, "क": 500, "\ue000": 800, "\ue001": 600 };
  const devaLocl = ttf({
    widths: devaChars,
    more: { GSUB: gsubLocl(devaChars, { dev2: { dflt: {}, "MAR ": { "क": "\ue000" }, "NEP ": { "क": "\ue001" } } }) },
  });
  const bLocl = await pdf(
    `<style>@font-face{font-family:D;src:url(d.ttf)}body{font:20px D}</style><p>क</p><p lang="mr">क</p><p lang="ne">क</p>`,
    { tagged: false, harfbuzz: HB_MOD, assets: { "d.ttf": devaLocl } },
  );
  const ws = read(bLocl).pages[0].text.map((t) => Math.round((t.chars[0].w / 15) * 1000));
  assert.deepEqual(ws, [500, 800, 600]);
});

test("native OpenType locl selects cyrl SRB/BGR, latn TRK, arab URD, and hani ZHS/ZHT without cross-talk", async () => {
  const chars = {
    " ": 250, "б": 500, "\ue000": 710, "\ue001": 820,
    "a": 400, "\ue002": 630,
    "ب": 450, "\ue003": 770,
    "直": 900, "\ue004": 910, "\ue005": 920,
  };
  const font = ttf({
    widths: chars,
    more: {
      GSUB: gsubLocl(chars, {
        cyrl: { dflt: {}, "SRB ": { "б": "\ue000" }, "BGR ": { "б": "\ue001" } },
        latn: { dflt: {}, "TRK ": { "a": "\ue002" } },
        arab: { dflt: {}, "URD ": { "ب": "\ue003" } },
        hani: { dflt: {}, "ZHS ": { "直": "\ue004" }, "ZHT ": { "直": "\ue005" } },
      }),
    },
  });
  const html = `<style>@font-face{font-family:L;src:url(l.ttf)}body{font:20px L}</style>
    <p>б</p><p lang="sr">б</p><p lang="bg">б</p><p lang="ru">б</p>
    <p>a</p><p lang="tr">a</p>
    <p dir="rtl">ب</p><p dir="rtl" lang="ur">ب</p>
    <p lang="zh-Hans">直</p><p lang="zh-TW">直</p>`;
  const bytes = await pdf(html, { tagged: false, assets: { "l.ttf": font } });
  const ws = read(bytes).pages[0].text.map((t) => Math.round((t.chars[0].w / 15) * 1000));
  assert.deepEqual(ws, [500, 710, 820, 500, 400, 630, 450, 770, 910, 920]);
});

test("Arabic Extended-B (0870-089F) shapes natively without harfbuzz", async () => {
  const chars = { " ": 250, "\u0870": 400, "\u0886": 400, "\u0883": 350, "\u0898": 0, "\ue000": 500, "\ue001": 600, "\ue002": 700 };
  const font = ttf({
    widths: chars,
    more: {
      GSUB: gsub(chars, {
        fina: { "\u0870": "\ue000", "\u0886": "\ue000" },
        init: { "\u0886": "\ue001" },
        medi: { "\u0886": "\ue002" },
      }, false, "arab"),
    },
  });
  const warnings = [];
  // Logical: U+0886 (dual) + U+0898 (transparent) + U+0886 (dual) + U+0870 (right-joining Alef)
  // Forms: init(600), mark(0), medi(700), fina(500). Visual L->R: 500, 700, 0, 600 (or mark combined).
  const bytes = await pdf(
    `<style>@font-face{font-family:A;src:url(a.ttf)}body{font:20px A}</style><p dir="rtl">\u0886\u0898\u0886\u0870</p>`,
    { tagged: false, assets: { "a.ttf": font }, onWarning: (w) => warnings.push(w) },
  );
  assert.deepEqual(warnings, []);
  const ws = read(bytes).pages[0].text[0].chars.map((c) => Math.round((c.w / 15) * 1000)).filter((w) => w > 0);
  assert.deepEqual(ws, [500, 700, 600]);
});

test("unsupported complex scripts (Tibetan, Javanese, Balinese, Sundanese, Buginese, Chakma, Adlam) warn without harfbuzz", async () => {
  for (const ch of ["\u0f40", "\ua98f", "\u1b13", "\u1b8a", "\u1a00", "\u{11103}", "\u{1e900}"]) {
    const warnings = [];
    await pdf(`<p>${ch}</p>`, { tagged: false, onWarning: (w) => warnings.push(w) });
    assert.ok(
      warnings.some((w) => w.code === "missing_glyph" && /Script not supported.*harfbuzz/.test(w.message)),
      `expected Script not supported warning for U+${ch.codePointAt(0).toString(16).toUpperCase()}, got ${JSON.stringify(warnings)}`,
    );
  }
});

test("CFF Nastaliq base offsets (dx/dy with non-zero x_advance) emit Ts/TJ shifts and keep advance in RTL and LTR", async () => {
  const chars = { " ": 250, "ب": 500, "ت": 400, "क": 500, "ख": 400 };
  const font = otf({ widths: chars });
  const OrigInst = WebAssembly.Instance;
  try {
    init(fs.readFileSync(path.join(root, "js/blood-pdf.wasm")));
    WebAssembly.Instance = class extends OrigInst {
      constructor(mod, imp) {
        if (mod !== HB_MOD && imp?.env?.bp_shape) {
          let mem;
          imp = {
            ...imp,
            env: {
              ...imp.env,
              bp_shape: (fp, fs, tp, tl, face, places, axes, wants, features, dir, lp, ll, to, room) => {
                const dv = new DataView(mem.buffer);
                // gid 2 ("ب" / width 500) shifted by dx=-60, dy=180 with x_advance=500; gid 3 ("ت" / width 400).
                const rows = dir
                  ? [[3, 1, 400, 0, 0], [2, 0, 500, -60, 180]]
                  : [[4, 0, 500, -60, 180], [5, 1, 400, 0, 0]];
                rows.forEach((row, i) => row.forEach((v, k) => dv.setInt16(to + i * 10 + k * 2, v, false)));
                return rows.length;
              },
            },
          };
          super(mod, imp);
          mem = this.exports.memory;
          return;
        }
        super(mod, imp);
      }
    };
    const bytes = await pdf(
      `<style>@font-face{font-family:N;src:url(n.otf)}body{font:20px N}</style><p dir="rtl">بت</p><p>कख</p>`,
      { tagged: false, compress: false, harfbuzz: HB_MOD, assets: { "n.otf": font } },
    );
    const stream = objects(bytes).map((o) => Buffer.from(o?.data ?? "").toString("latin1")).find((s) => /\bBT\b/.test(s));
    assert.match(stream, /[\d.]+ Ts/, "expected vertical Ts shift for Nastaliq base glyph");
    assert.match(stream, /\[60<[0-9A-F]{4}>440\]TJ/, "expected horizontal -dx/+dx TJ shift for Nastaliq base glyph");
    assert.match(stream, /\[-500\]TJ/, "expected cls=4 advance of 500 following shifted Nastaliq base glyph");
    // In RTL visual order, gid 3 precedes shifted gid 2 + advance 500; in LTR, shifted gid 4 + advance 500 precedes gid 5.
    const rtlPart = stream.slice(stream.indexOf("/ReversedChars BMC"), stream.indexOf("EMC"));
    assert.ok(rtlPart.indexOf("Tj") < rtlPart.indexOf("Ts"), "RTL base glyph precedes shifted glyph in visual order");
    assert.ok(rtlPart.indexOf("Ts") < rtlPart.indexOf("[-500]TJ"), "RTL shifted glyph precedes its cls=4 advance");
    const ltrPart = stream.slice(stream.indexOf("EMC"));
    assert.ok(ltrPart.indexOf("Ts") < ltrPart.indexOf("[-500]TJ"), "LTR shifted glyph precedes its cls=4 advance");
    assert.ok(ltrPart.indexOf("[-500]TJ") < ltrPart.indexOf("Tj"), "LTR cls=4 advance precedes following glyph");
  } finally {
    WebAssembly.Instance = OrigInst;
    init(fs.readFileSync(path.join(root, "js/blood-pdf.wasm")));
  }
});

test("locale-sensitive text-transform: tr/az i↔İ I↔ı, non-tr İ→i̇/i, Greek final Σ→ς, de ß→SS, Armenian, Georgian Mtavruli", async () => {
  const chars = { " ": 250, "\u0307": 0 };
  for (const ch of "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZßİıŞşΣσςΟΔΥΣΕΎΎΆΈΉΊΌΏοδυσσεύςαեւաբգԱԲԳևԵՒაბგᲐᲑᲒ") chars[ch] = 500;
  const font = ttf({ widths: chars });
  const html = `<style>@font-face{font-family:C;src:url(c.ttf)}body{font:14px C}</style>
    <p lang="tr" style="text-transform:uppercase">istanbul</p>
    <p lang="az" style="text-transform:uppercase">i</p>
    <p lang="tr" style="text-transform:lowercase">IŞIK İSTANBUL</p>
    <p lang="en" style="text-transform:lowercase">İ</p>
    <p lang="el" style="text-transform:lowercase">ΟΔΥΣΣΕΎΣ Σ ΣΑ</p>
    <p lang="de" style="text-transform:uppercase">straße</p>
    <p lang="hy" style="text-transform:uppercase">աբգև</p>
    <p lang="hy" style="text-transform:lowercase">ԱԲԳ</p>
    <p lang="ka" style="text-transform:uppercase">აბგ</p>
    <p lang="ka" style="text-transform:lowercase">ᲐᲑᲒ</p>`;
  const warnings = [];
  const bytes = await pdf(html, { tagged: false, assets: { "c.ttf": font }, onWarning: (w) => warnings.push(w) });
  assert.deepEqual(warnings, []);
  const byY = new Map();
  for (const r of read(bytes).pages[0].text) {
    const k = Math.round(r.y * 10);
    byY.set(k, (byY.get(k) ?? "") + r.s);
  }
  const lines = [...byY.entries()].sort((a, b) => b[0] - a[0]).map(([, s]) => s);
  assert.equal(lines[0], "İSTANBUL");
  assert.equal(lines[1], "İ");
  assert.equal(lines[2], "ışık istanbul");
  assert.equal(lines[3], "i\u0307");
  assert.equal(lines[4], "οδυσσεύς σ σα");
  assert.equal(lines[5], "STRASSE");
  assert.equal(lines[6], "ԱԲԳԵՒ");
  assert.equal(lines[7], "աբգ");
  assert.equal(lines[8], "ᲐᲑᲒ");
  assert.equal(lines[9], "აბგ");
});

test("per-script Intl.Segmenter caches th/lo/km/my separately and skips missing locales cleanly", async () => {
  const OrigSeg = Intl.Segmenter;
  const used = [];
  Intl.Segmenter = class extends OrigSeg {
    constructor(locale, opts) {
      used.push(locale);
      if (locale === "lo") return { resolvedOptions: () => ({ locale: "en-US" }), segment: () => [] };
      super(locale, opts);
    }
  };
  try {
    await pdf("<p>สวัสดีครับ</p><p>ສະບາຍດີ</p><p>សួស្តី</p><p>မင်္ဂလာပါ</p>", { tagged: false });
    assert.deepEqual(new Set(used), new Set(["th", "lo", "my", "km"]));
  } finally {
    Intl.Segmenter = OrigSeg;
  }
});

test("lazy font probe covers U+0152-017F, Uint8Array HTML without assets, and header/footer templates", async () => {
  const spied = (hits) => liberation.map((f, i) => ({ ...f, data: () => (hits.push(i), f.data()) }));
  // Czech/Romanian/Polish chars in U+0152..U+017F with no assets.
  let hits = [];
  let bytes = await pdf("<p>ř ś ť ů ű ź ż ş ţ ŕ</p>", { tagged: false, fonts: spied(hits) });
  assert.ok(hits.length > 0);
  assert.equal(read(bytes).pages[0].text.map((t) => t.s).join(""), "ř ś ť ů ű ź ż ş ţ ŕ");

  // Uint8Array HTML without assets.
  hits = [];
  bytes = await pdf(new TextEncoder().encode("<p>řůžový</p>"), { tagged: false, fonts: spied(hits) });
  assert.ok(hits.length > 0);
  assert.equal(read(bytes).pages[0].text.map((t) => t.s).join(""), "řůžový");

  // Header/footer template containing Latin Extended-A when body is pure ASCII.
  hits = [];
  bytes = await pdf("<p>ok</p>", {
    tagged: false, displayHeaderFooter: true, margin: { top: 40, bottom: 40 },
    headerTemplate: "<span style='font-family:Arial'>ř</span>", footerTemplate: "<i></i>",
    fonts: spied(hits),
  });
  assert.ok(hits.length > 0);
  assert.ok(read(bytes).pages[0].text.some((t) => t.s.includes("ř")));
});

test("goto() data:text/html handles base64 whitespace/%0A, charset decoding, and stray %", async () => {
  const browser = await launch();
  const page = await browser.newPage();

  const b64 = Buffer.from("<p>Hello B64</p>").toString("base64");
  await page.goto(`data:text/html;base64,${b64.slice(0, 6)}%0A  ${b64.slice(6)}`);
  assert.equal(read(await page.pdf({ tagged: false })).pages[0].text.map((t) => t.s).join(""), "Hello B64");

  await page.goto("data:text/html;charset=iso-8859-1,<p>caf%E9</p>");
  assert.equal(read(await page.pdf({ tagged: false })).pages[0].text.map((t) => t.s).join(""), "café");

  const win1252 = Buffer.from([0x3c, 0x70, 0x3e, 0x80, 0x3c, 0x2f, 0x70, 0x3e]).toString("base64");
  await page.goto(`data:text/html;charset=windows-1252;base64,${win1252}`);
  assert.equal(read(await page.pdf({ tagged: false })).pages[0].text.map((t) => t.s).join(""), "€");

  await page.goto("data:text/html,<p>100% ok</p>");
  assert.equal(read(await page.pdf({ tagged: false })).pages[0].text.map((t) => t.s).join(""), "100% ok");

  await browser.close();
});

test("emulateTimezone, reproducible .date, baseUrl, AbortSignal, timeout, transformDataUrl, and margin/metadata validation", async () => {
  const fixedDate = new Date("2026-06-15T23:30:00Z");
  const browser = await launch();
  const page = await browser.newPage();
  await page.setContent("<p>Body</p>");
  await page.emulateTimezone("Asia/Tokyo");
  const tokyo = read(await page.pdf({
    tagged: false, displayHeaderFooter: true, margin: { top: 40 },
    headerTemplate: '<span class="date" style="font-size:9px"></span>', footerTemplate: "<i></i>",
    metadata: { creationDate: fixedDate },
  })).pages[0].text.map((t) => t.s).join("");
  await page.emulateTimezone("America/New_York");
  const ny = read(await page.pdf({
    tagged: false, displayHeaderFooter: true, margin: { top: 40 },
    headerTemplate: '<span class="date" style="font-size:9px"></span>', footerTemplate: "<i></i>",
    metadata: { creationDate: fixedDate },
  })).pages[0].text.map((t) => t.s).join("");
  assert.match(tokyo, /6\/16\/26/);
  assert.match(ny, /6\/15\/26/);
  await assert.rejects(page.emulateTimezone("Invalid/Zone"), RangeError);
  await browser.close();

  // baseUrl forwarded to assets even without <base href>.
  let seenBase;
  await pdf('<img src="a.png">', {
    tagged: false, baseUrl: "https://example.org/docs/report.html",
    assets: async (_url, _kind, req) => { seenBase = req.base; return null; },
  });
  assert.equal(seenBase, "https://example.org/docs/report.html");

  // AbortSignal cancels pre-aborted & slow assets / hyphenate.
  const pre = new AbortController();
  pre.abort(new Error("cancelled"));
  await assert.rejects(pdf("<p>x</p>", { tagged: false, signal: pre.signal }), /cancelled/);

  const slowAsset = new AbortController();
  const pSlow = pdf('<img src="slow.png">', {
    tagged: false, signal: slowAsset.signal,
    assets: (_u, _k, req) => new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(req.signal.reason))),
  });
  setTimeout(() => slowAsset.abort(new Error("stop")), 20);
  await assert.rejects(pSlow, /stop/);

  // timeout cancels slow hyphenate.
  await assert.rejects(
    createPDFStream('<p style="hyphens:auto" lang="en">internationalization</p>', {
      tagged: false, timeout: 25,
      hyphenate: () => new Promise(() => {}),
    }),
    (e) => e.name === "TimeoutError",
  );

  // transformDataUrl hook transforms inline data:image/* URIs (both bytes and data: string).
  const fakeUri = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
  const bData = await pdf(`<img src="${fakeUri}">`, {
    tagged: false,
    transformDataUrl: async () => PNG_1X1,
  });
  assert.ok(objects(bData).some((o) => /\/Subtype\/Image/.test(o?.dict ?? "")));

  // margin & metadata validation.
  await assert.rejects(pdf("x", { tagged: false, margin: [] }), TypeError);
  await assert.rejects(pdf("x", { tagged: false, margin: { top: 1, bogus: 2 } }), TypeError);
  await assert.rejects(pdf("x", { tagged: false, metadata: [] }), TypeError);
  await assert.rejects(pdf("x", { tagged: false, metadata: { title: 123 } }), TypeError);
  await assert.rejects(pdf("x", { tagged: false, metadata: { lang: 42 } }), TypeError);
  await assert.rejects(pdf("x", { tagged: false, metadata: { modDate: "2026-01-01" } }), TypeError);
});

test("WOFF2 ttcf font collections unpack cleanly and select faces by index or #fragment", async () => {
  const f1 = ttf({ widths: { " ": 250, a: 400 }, name: "FaceOne" });
  const f2 = ttf({ widths: { " ": 250, a: 800 }, name: "FaceTwo" });
  const ttc = makeWoff2Ttc([f1, f2]);

  // Bare ttcf collection output.
  const bare = await unwoff2(ttc, { left: 10 << 20 });
  assert.equal(Buffer.from(bare.subarray(0, 4)).toString("ascii"), "ttcf");
  assert.equal(new DataView(bare.buffer, bare.byteOffset, bare.byteLength).getUint32(8), 2);

  // Direct face selection by 0-based index.
  const s0 = await unwoff2(ttc, { left: 10 << 20 }, 0);
  const s1 = await unwoff2(ttc, { left: 10 << 20 }, 1);
  assert.equal(new DataView(s0.buffer, s0.byteOffset, s0.byteLength).getUint32(0), 0x00010000);
  assert.equal(new DataView(s1.buffer, s1.byteOffset, s1.byteLength).getUint32(0), 0x00010000);
  await assert.rejects(unwoff2(ttc, { left: 10 << 20 }, 2), /out of range/);

  // End-to-end rendering with #1 / #2 fragments on data:font/woff2;base64 and assets URL.
  const b64 = ttc.toString("base64");
  const html = `<style>
    @font-face{font-family:F1;src:url("data:font/woff2;base64,${b64}#1")}
    @font-face{font-family:F2;src:url("data:font/woff2;base64,${b64}#2")}
    body{font-size:20px}
  </style><p style="font-family:F1">a</p><p style="font-family:F2">a</p>`;
  const bytes = await pdf(html, { tagged: false });
  const ws = read(bytes).pages[0].text.map((t) => Math.round((t.chars[0].w / 15) * 1000));
  assert.deepEqual(ws, [400, 800]);
});

test("PR #84 RTL follow-ups: physical @bottom-left/@bottom-right order & alignment, and live multi-digit pageNumber in <bdo dir=rtl>", async () => {
  const html = `<!doctype html><html dir="rtl"><head><style>
    @page { size: 400px 200px; margin: 40px 30px;
      @bottom-left { content: "L"; }
      @bottom-right { content: "R"; }
    }
    p { break-after: page; margin: 0; }
  </style></head><body><p>1</p></body></html>`;
  const doc = read(await pdf(html, { tagged: false }));
  const runs = doc.pages[0].text;
  const left = runs.find((t) => t.s === "L");
  const right = runs.find((t) => t.s === "R");
  assert.ok(left && right);
  assert.ok(left.x < right.x, `expected @bottom-left (x=${left.x}) left of @bottom-right (x=${right.x})`);
  // 30px = 22.5pt left margin; @bottom-left is left-aligned near 22.5pt, @bottom-right right-aligned near 277.5pt (300 - 22.5).
  assert.ok(left.x < 40, `expected @bottom-left left-aligned, got x=${left.x}`);
  assert.ok(right.x > 250, `expected @bottom-right right-aligned, got x=${right.x}`);

  // Multi-digit pageNumber inside <bdo dir="rtl"> stays live on pages 10..12 instead of stale "00".
  const pages = Array.from({ length: 12 }, (_, i) => `<div style="break-after:page">p${i + 1}</div>`).join("");
  const bdoBytes = await pdf(pages, {
    tagged: false, width: 300, height: 150, margin: { top: 40, bottom: 40 },
    displayHeaderFooter: true, headerTemplate: "<i></i>",
    footerTemplate: '<div style="font-size:10px;width:100%"><bdo dir="rtl"><span class="pageNumber"></span></bdo></div>',
  });
  const bdoDoc = read(bdoBytes);
  assert.equal(bdoDoc.pages.length, 12);
  const footText = (i) => bdoDoc.pages[i].text.filter((t) => t.y < 30).map((t) => t.s).join("");
  assert.equal(footText(0), "1");
  assert.equal(footText(9), "10");
  assert.equal(footText(10), "11");
  assert.equal(footText(11), "12");
});
