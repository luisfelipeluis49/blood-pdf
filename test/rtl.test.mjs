// Hebrew text, dir=rtl/ltr/auto, UAX #9 bidi reordering, logical CSS properties and RTL boxes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { ttf } from "./font.mjs";
import { objects } from "./read.mjs";
import { words } from "./words.mjs";

const HEBREW_WIDTHS = (() => {
  const w = { " ": 250 };
  for (const c of "()[]{}<>.,:-+*/!?") w[c] = 375;
  for (let c = 48; c <= 57; c++) w[String.fromCharCode(c)] = 500;
  for (let c = 65; c <= 90; c++) w[String.fromCharCode(c)] = 625;
  for (let c = 97; c <= 122; c++) w[String.fromCharCode(c)] = 500;
  for (let cp = 0x05d0; cp <= 0x05ea; cp++) w[String.fromCodePoint(cp)] = 600;
  return w;
})();

const HE_FONT = ttf({ widths: HEBREW_WIDTHS, name: "He" });
const HEAD = `<style>@font-face{font-family:He;src:url(he.ttf)}body{margin:0;font:16px/1.4 He}p{margin:0}</style>`;
const OPTS = { width: 400, height: 400, margin: { top: 0, right: 0, bottom: 0, left: 0 }, assets: { "he.ttf": HE_FONT } };

function pdftotext(bytes) {
  try {
    return execFileSync("pdftotext", ["-", "-"], { input: Buffer.from(bytes) }).toString("utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

test("Hebrew RTL paragraph extracts in logical reading order with mirrored brackets and zero warnings", async () => {
  const html = `<!doctype html>${HEAD}
    <p dir="rtl">שלום עולם 123</p>
    <p dir="rtl">שלום עולם 123 abc (בדיקה).</p>
    <p dir="rtl">שלום <bdo dir="rtl">abc</bdo> <bdo dir="ltr">עולם</bdo> <bdi>123</bdi></p>`;
  for (const tagged of [false, true]) {
    const warnings = [];
    const bytes = await pdf(html, { ...OPTS, tagged, onWarning: (w) => warnings.push(w) });
    assert.deepEqual(warnings, []);
    const txt = pdftotext(bytes);
    if (txt != null) {
      const lines = txt.trim().split(/\r?\n/);
      // Pure Hebrew + digits extracts in logical order (Poppler wraps RTL lines in U+202B..U+202C).
      assert.equal(lines[0].replace(/[\u202a-\u202e]/g, "").trim(), "שלום עולם 123");
      // Mixed bidi + mirrored brackets + <bdo>/<bdi> match Chromium's pdftotext output codepoint-for-codepoint.
      assert.equal(lines[1], "\u202bשלום עולם \u202a( abc 123\u202cבדיקה)\u202a.\u202c\u202c");
      assert.equal(lines[2].replace(/[\u202a-\u202e]/g, "").trim(), "שלום  cbaםלוע 123");
    }

    // Visual order on lines 2 and 3 matches UAX #9 + <bdo>/<bdi>.
    const ys = [...new Set(words(bytes).words.map(([, , y]) => y))].sort((a, b) => a - b);
    const byX = (row) => words(bytes).words.filter(([, , y]) => y === ys[row]).sort((a, b) => a[1] - b[1]).map(([, , , t]) => t);
    assert.deepEqual(byX(1), [".)הקידב(", "abc", "123", "םלוע", "םולש"]);
    assert.deepEqual(byX(2), ["123", "עולם", "cba", "םולש"]);

    // Content stream wraps RTL runs in /ReversedChars and emits /ActualText on mirrored brackets.
    const stream = objects(bytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
    assert.match(stream, /\/ReversedChars BMC/);
    assert.match(stream, /\/Span<</);
  }
});

test("dir=auto detects first strong character even across repeated tags, and direction inherits", async () => {
  const html = `<!doctype html>${HEAD}
    <p dir="auto">שלום world</p>
    <p dir="auto">123 hello</p>
    <p dir="auto">עולם 456</p>
    <div style="direction:rtl"><p>שלום</p><p style="direction:ltr">hello</p></div>
    <p dir="auto"><span>123</span> שלום</p>
    <p dir="auto"><bdi>שלום</bdi> hello</p>
    <p dir="auto"><span dir="rtl">שלום</span> hello</p>`;
  const bytes = await pdf(html, { ...OPTS, tagged: false });
  const ws = words(bytes).words;
  const xOf = (lineIdx) => {
    const ys = [...new Set(ws.map(([, , y]) => y))].sort((a, b) => a - b);
    const row = ws.filter(([, , y]) => y === ys[lineIdx]);
    return Math.min(...row.map(([, x]) => x));
  };
  assert.ok(xOf(0) > 250, "Hebrew dir=auto aligns right");
  assert.ok(xOf(1) < 20, "Latin dir=auto aligns left (not polluted by memo cache)");
  assert.ok(xOf(2) > 250, "Second Hebrew dir=auto aligns right");
  assert.ok(xOf(3) > 250, "Inherited direction:rtl aligns right");
  assert.ok(xOf(4) < 20, "direction:ltr override aligns left");
  assert.ok(xOf(5) > 250, "dir=auto continues past closed inline span");
  assert.ok(xOf(6) < 20, "dir=auto skips <bdi> subtree");
  assert.ok(xOf(7) < 20, "dir=auto skips descendant with dir attribute");
});

test("logical inline properties flip with direction: rtl", async () => {
  const html = `<!doctype html>${HEAD}<style>
    .box { width: 200px; margin-inline-start: 40px; padding-inline-start: 20px; border-inline-start: 10px solid #000; }
    .end { text-align: end; }
    .fl { float: inline-start; width: 60px; }
    .abs { position: relative; height: 30px; }
    .abs span { position: absolute; inset-inline-start: 25px; }
  </style>
  <div dir="rtl">
    <div class="box">A</div>
    <p class="end">B</p>
    <div class="fl">F</div>
    <div class="abs"><span>P</span></div>
  </div>`;
  const bytes = await pdf(html, { ...OPTS, tagged: false, printBackground: true });
  const byText = Object.fromEntries(words(bytes).words.map(([, x, , t]) => [t, x]));
  // In a 400px RTL container: 200px content + 20px padding-right + 10px border-right + 40px margin-right => content right edge at 400 - 40 - 10 - 20 = 330px.
  assert.ok(Math.abs(byText.A - (330 - 10)) < 2, `A at ${byText.A}`);
  // text-align: end in RTL puts text at the left edge.
  assert.ok(byText.B < 2, `B at ${byText.B}`);
  // float: inline-start in RTL floats to the right edge (400 - 60 = 340..400, right-aligned inside => ~390).
  assert.ok(byText.F > 380, `F at ${byText.F}`);
  // inset-inline-start: 25px in RTL sets right: 25px => x = 400 - 25 - 10 = 365.
  assert.ok(Math.abs(byText.P - 365) < 2, `P at ${byText.P}`);
});

test("RTL tables, lists, flex rows and grids place items right-to-left", async () => {
  const html = `<!doctype html>${HEAD}<style>
    table { border-collapse: collapse; }
    td { padding: 4px 10px; border: 1px solid #000; }
    .flex { display: flex; gap: 10px; }
    .grid { display: grid; grid-template-columns: 80px 80px; gap: 10px; }
  </style>
  <table dir="rtl"><tr><td>T1</td><td>T2</td><td>T3</td></tr></table>
  <ol dir="rtl"><li>L1</li></ol>
  <div dir="rtl" class="flex"><div>F1</div><div>F2</div></div>
  <div dir="rtl" class="flex" style="flex-direction:row-reverse"><div>R1</div><div>R2</div></div>
  <div dir="rtl" class="grid"><div>G1</div><div>G2</div></div>`;
  const bytes = await pdf(html, { ...OPTS, tagged: false });
  const byText = Object.fromEntries(words(bytes).words.map(([, x, , t]) => [t, x]));
  assert.ok(byText.T1 > byText.T2 && byText.T2 > byText.T3, "table columns flow right-to-left");
  assert.ok(byText[".1"] > byText.L1, "list marker stands to the right of item text");
  assert.ok(byText.F1 > byText.F2, "flex row flows right-to-left in RTL");
  assert.ok(byText.R1 < byText.R2, "flex row-reverse flows left-to-right in RTL");
  assert.ok(byText.G1 > byText.G2, "grid columns flow right-to-left in RTL");
});

test("fallback-font brackets pair and mirror in RTL, and Arabic AL/AN separates hyphenated numbers and percent", async () => {
  // Primary font has ONLY Hebrew/Arabic letters and spaces; ASCII brackets/digits come from a second @font-face (gl.n == 0).
  const heOnly = { " ": 250 };
  for (let cp = 0x05d0; cp <= 0x05ea; cp++) heOnly[String.fromCodePoint(cp)] = 600;
  const arOnly = { " ": 250, "\u0648": 400, "\u066a": 400 };
  for (let cp = 0x0660; cp <= 0x0669; cp++) arOnly[String.fromCodePoint(cp)] = 450;
  const latOnly = { " ": 250, "(": 300, ")": 300, "[": 300, "]": 300, "-": 300, ".": 300, "%": 400 };
  for (let c = 48; c <= 57; c++) latOnly[String.fromCharCode(c)] = 500;
  for (let c = 65; c <= 90; c++) latOnly[String.fromCharCode(c)] = 600;
  for (let c = 97; c <= 122; c++) latOnly[String.fromCharCode(c)] = 500;

  const html = `<!doctype html><style>
    @font-face { font-family: HeOnly; src: url(he.ttf); }
    @font-face { font-family: ArOnly; src: url(ar.ttf); }
    @font-face { font-family: Lat; src: url(lat.ttf); }
    body { margin: 0; font: 16px/1.4 HeOnly, Lat; }
    .ar { font-family: ArOnly, Lat; }
    p { margin: 0; }
  </style>
  <p dir="rtl">שלום (Hello) עולם [123] בדיקה</p>
  <p dir="rtl">שלום 10-20 50%</p>
  <p class="ar" dir="rtl">و 123-456 و ١٢٣-٤٥٦ و ٥٠٪ و ٤٥.٦٧</p>`;
  const bytes = await pdf(html, {
    width: 500, height: 300, margin: { top: 0, right: 0, bottom: 0, left: 0 }, tagged: false,
    assets: {
      "he.ttf": ttf({ widths: heOnly, name: "HeOnly" }),
      "ar.ttf": ttf({ widths: arOnly, name: "ArOnly" }),
      "lat.ttf": ttf({ widths: latOnly, name: "Lat" }),
    },
  });
  const ws = words(bytes).words;
  const ys = [...new Set(ws.map(([, , y]) => y))].sort((a, b) => a - b);
  const row = (i) => ws.filter(([, , y]) => y === ys[i]).sort((a, b) => a[1] - b[1]).map(([, , , t]) => t);
  // Line 0: brackets from fallback font pair via N0 and mirror via L4 -> visual L->R has "(" before "Hello" and ")" after.
  assert.deepEqual(row(0), ["הקידב", "]123[", "םלוע", ")Hello(", "םולש"]);
  // Line 1 (Hebrew R): ES '-' joins EN..EN and ET '%' attaches to EN.
  assert.deepEqual(row(1), ["50%", "10-20", "םולש"]);
  // Line 2 (Arabic AL): W2 turns EN -> AN; W4 keeps '-' separate between AN..AN; W5 keeps '٪' separate from AN; CS '.' joins AN..AN.
  assert.deepEqual(row(2), ["٤٥.٦٧", "و", "٪٥٠", "و", "٤٥٦-١٢٣", "و", "456-123", "و"]);
});

test("RTL list markers fall back for missing ASCII digits and space custom string markers on the left", async () => {
  const heOnly = { " ": 250 };
  for (let cp = 0x05d0; cp <= 0x05ea; cp++) heOnly[String.fromCodePoint(cp)] = 600;
  const html = `<!doctype html><style>
    @font-face { font-family: HeOnly; src: url(he.ttf); }
    body { margin: 0; font: 16px/1.4 HeOnly, sans-serif; }
    ol, ul { margin: 0; }
  </style>
  <ol dir="rtl"><li>ראשון</li></ol>
  <ul dir="rtl" style="list-style-type:'* '"><li>שני</li></ul>`;
  const bytes = await pdf(html, {
    width: 300, height: 200, margin: { top: 0, right: 0, bottom: 0, left: 0 }, tagged: false,
    assets: { "he.ttf": ttf({ widths: heOnly, name: "HeOnly" }) },
  });
  // Numeric marker ".1" uses standard fallback font (not missing-glyph .notdef in HeOnly).
  const stream = objects(bytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  assert.match(stream, /\/F0\b[\s\S]*\(\.1\)Tj/);
  // Custom string marker "* " in RTL leaves a space gap between "*" and "שני" (marker x > item right edge).
  const ws = words(bytes).words;
  const star = ws.find(([, , , t]) => t === "*");
  const item = ws.find(([, , , t]) => t === "ינש");
  assert.ok(star && item && star[1] > item[1] + 20, `star at ${star?.[1]}, item at ${item?.[1]}`);
});

test("counter(page) and counter(pages) increment per page across all RTL and Hebrew variants", async () => {
  const p3 = `<p style="break-after:page">P1</p><p style="break-after:page">P2</p><p>P3</p>`;
  const p3he = `<p style="break-after:page">שלום 1</p><p style="break-after:page">שלום 2</p><p>שלום 3</p>`;
  const heCss = `@font-face{font-family:He;src:url(he.ttf)}html{font:16px/1.4 He,sans-serif}`;
  const base = { format: "A4", preferCSSPageSize: true, assets: { "he.ttf": HE_FONT }, onWarning: assert.fail };
  const footerByPage = (bytes) => {
    const ws = words(bytes);
    return Array.from({ length: ws.pages }, (_, p) => {
      const pw = ws.words.filter((w) => w[0] === p);
      const maxY = Math.max(...pw.map((w) => w[2]));
      return pw.filter((w) => Math.abs(w[2] - maxY) < 2).sort((a, b) => a[1] - b[1]).map((w) => w[3]);
    });
  };

  for (const tagged of [false, true]) {
    // 1. dir="rtl" on <html> with Latin text: visual order is "3 / 1", "3 / 2", "3 / 3".
    const rtlHtml = `<!doctype html><html dir="rtl"><style>@page{size:A4;margin:2cm;@bottom-right{content:counter(page) " / " counter(pages)}}</style><body>${p3}</body></html>`;
    assert.deepEqual(footerByPage(await pdf(rtlHtml, { ...base, tagged })), [["3", "/", "1"], ["3", "/", "2"], ["3", "/", "3"]]);

    // 2. direction: rtl on content wrapper only (both Latin margin box and Hebrew margin box).
    const wrapLat = `<!doctype html><style>@page{size:A4;margin:2cm;@bottom-right{content:counter(page) " / " counter(pages)}}</style><div style="direction:rtl">${p3}</div>`;
    assert.deepEqual(footerByPage(await pdf(wrapLat, { ...base, tagged })), [["1", "/", "3"], ["2", "/", "3"], ["3", "/", "3"]]);

    const wrapHe = `<!doctype html><style>${heCss}@page{size:A4;margin:2cm;@bottom-center{content:"עמוד " counter(page) " מתוך " counter(pages)}}</style><div style="direction:rtl">${p3}</div>`;
    assert.deepEqual(footerByPage(await pdf(wrapHe, { ...base, tagged })), [
      ["3", "ךותמ", "1", "דומע"], ["3", "ךותמ", "2", "דומע"], ["3", "ךותמ", "3", "דומע"],
    ]);

    // 3. direction: rtl only inside the margin-box rule.
    const mboxRtl = `<!doctype html><style>@page{size:A4;margin:2cm;@bottom-right{direction:rtl;content:counter(page) " / " counter(pages)}}</style>${p3}`;
    assert.deepEqual(footerByPage(await pdf(mboxRtl, { ...base, tagged })), [["3", "/", "1"], ["3", "/", "2"], ["3", "/", "3"]]);

    // 4. Hebrew text with no dir/direction attribute or CSS anywhere.
    const heOnly = `<!doctype html><meta charset="utf-8"><style>${heCss}@page{size:A4;margin:40px 56px 72px;@bottom-center{content:"עמוד " counter(page) " מתוך " counter(pages)}}</style>${p3he}`;
    const heBytes = await pdf(heOnly, { ...base, tagged });
    assert.deepEqual(footerByPage(heBytes), [
      ["3", "ךותמ", "1", "דומע"], ["3", "ךותמ", "2", "דומע"], ["3", "ךותמ", "3", "דומע"],
    ]);
    const txt = pdftotext(heBytes);
    if (txt != null) {
      const pages = txt.split("\f").slice(0, 3).map((s) => s.replace(/\s+/g, " ").trim());
      assert.deepEqual(pages, [
        "\u202bשלום \u202a1\u202c\u202c \u202bעמוד \u202a 1\u202cמתוך \u202a3\u202c\u202c",
        "\u202bשלום \u202a2\u202c\u202c \u202bעמוד \u202a 2\u202cמתוך \u202a3\u202c\u202c",
        "\u202bשלום \u202a3\u202c\u202c \u202bעמוד \u202a 3\u202cמתוך \u202a3\u202c\u202c",
      ]);
    }
  }
});

test("pageNumber and totalPages in headerTemplate/footerTemplate work in RTL, Hebrew, and 20+ page packed bands", async () => {
  const p3 = `<p style="break-after:page">P1</p><p style="break-after:page">P2</p><p>P3</p>`;
  const heCss = `@font-face{font-family:He;src:url(he.ttf)}html{font:16px/1.4 He,sans-serif}`;
  const base = {
    format: "A4", displayHeaderFooter: true, tagged: true, assets: { "he.ttf": HE_FONT },
    margin: { top: "2cm", right: "2cm", bottom: "2cm", left: "2cm" }, onWarning: assert.fail,
  };
  const bandWords = (bytes, pickY) => {
    const ws = words(bytes);
    return Array.from({ length: ws.pages }, (_, p) => {
      const pw = ws.words.filter((w) => w[0] === p);
      const y = pickY(pw.map((w) => w[2]));
      return pw.filter((w) => Math.abs(w[2] - y) < 2).sort((a, b) => a[1] - b[1]).map((w) => w[3]);
    });
  };

  // dir="rtl" inside both headerTemplate and footerTemplate.
  const rtlTpl = await pdf(`<!doctype html><html dir="rtl"><body>${p3}</body></html>`, {
    ...base,
    headerTemplate: `<div dir="rtl" style="font-size:10px;width:100%;text-align:center"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
    footerTemplate: `<div style="direction:rtl;font-size:10px;width:100%;text-align:right;padding:0 20px"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
  });
  assert.deepEqual(bandWords(rtlTpl, (ys) => Math.min(...ys)), [["3", "/", "1"], ["3", "/", "2"], ["3", "/", "3"]]);
  assert.deepEqual(bandWords(rtlTpl, (ys) => Math.max(...ys)), [["3", "/", "1"], ["3", "/", "2"], ["3", "/", "3"]]);

  // Hebrew text in footerTemplate with no dir/direction anywhere.
  const heTpl = await pdf(`<!doctype html><html><body>${p3}</body></html>`, {
    ...base,
    headerTemplate: "<span></span>",
    footerTemplate: `<style>${heCss}</style><div style="font-size:10px;width:100%;text-align:center">עמוד <span class="pageNumber"></span> מתוך <span class="totalPages"></span></div>`,
  });
  assert.deepEqual(bandWords(heTpl, (ys) => Math.max(...ys)), [
    ["3", "ךותמ", "1", "דומע"], ["3", "ךותמ", "2", "דומע"], ["3", "ךותמ", "3", "דומע"],
  ]);

  // 22-page Hebrew RTL document: exercises 1-digit and 2-digit bands, pack_bands (many >= 20), and multiple counter(page) on one line.
  const p22 = Array.from({ length: 22 }, (_, i) => `<p style="break-after:page">שלום ${i + 1}</p>`).join("");
  const longHtml = `<!doctype html><html dir="rtl"><meta charset="utf-8"><style>${heCss}@page{size:A4;margin:2cm;@bottom-center{content:"עמוד " counter(page) " (" counter(page) "/" counter(pages) ")"}}</style><body>${p22}</body></html>`;
  for (const compress of [false, true]) {
    const bytes = await pdf(longHtml, { format: "A4", preferCSSPageSize: true, tagged: true, compress, assets: { "he.ttf": HE_FONT }, onWarning: assert.fail });
    const footers = bandWords(bytes, (ys) => Math.max(...ys));
    assert.equal(footers.length, 22);
    for (const p of [1, 2, 9, 10, 11, 22]) {
      assert.deepEqual(footers[p - 1], [`)${p}/22(`, `${p}`, "דומע"], `page ${p} (compress=${compress})`);
    }
  }
});
