// Text colours, markers and other things the word positions of the documents in test/cases do not show.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { launch, pdf } from "../js/mod.js";
import { ttf } from "./font.mjs";
import { objects, read } from "./read.mjs";
import { compare, PAGE, words } from "./words.mjs";

/** The fill and the alpha state of each word of the first page. */
async function inks(html) {
  const bytes = await pdf(`<!doctype html><style>p{margin:0}</style>${html}`, { tagged: false, printBackground: true });
  const out = objects(bytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  const words = [];
  let fill = "0 g", alpha = "A255";
  for (const m of out.matchAll(/^([\d. ]+ (?:rg|g))$|^\/(A\d+) gs$|\(([^)]*)\)Tj$/gm)) {
    if (m[1]) fill = m[1];
    else if (m[2]) alpha = m[2];
    else words.push(`${m[3]} ${fill} ${alpha}`);
  }
  return words;
}

test("colour functions as Chromium prints them", async () => {
  const css = ["lab(52% 75 60)", "lch(52% 100 40)", "hwb(120 0% 20%)", "color(display-p3 1 0 0)", "light-dark(green,white)", "oklch(from red l c h)",
    "color-mix(in srgb,currentcolor 50%,transparent)", "color(srgb 0 0 1 / 50%)", "hwb(0 60% 60%)", "rgb(from red r g b / 10%)",
    "hsl(calc(200deg + .25turn) 100% calc(20% + 5%))", "rgb(calc(100 + 155) none 0 / calc(1/2))"];
  const html = css.map((c, i) => `<p style="color:${c}">${String.fromCharCode(97 + i)}`).join("");
  assert.deepEqual(await inks(html), ["a .941 .102 .09 rg A255", "b .949 .063 .043 rg A255", "c 0 .8 0 rg A255", "d 1 0 0 rg A255", "e 0 .502 0 rg A255",
    // Chromium prints `g` at half alpha; a mix with currentcolor is dropped, so the text keeps its colour.
    "f 1 0 0 rg A255", "g 0 g A255", "h 0 0 1 rg A128", "i .502 g A255", "j 1 0 0 rg A26",
    "k .416 0 .502 rg A255", "l 1 0 0 rg A128"]);
});

test("relative colour background honours its alpha", async () => {
  const bytes = await pdf("<!doctype html><style>.badge{color:red;background:rgb(from red r g b / 10%)}</style><span class=badge>hi</span>", { tagged: false, printBackground: true });
  const out = objects(bytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  assert.match(out, /\/A26 gs\n1 0 0 rg\n[\d ]+ re\nf\n[\s\S]*?\/A255 gs[\s\S]*?\(hi\)Tj/);
});

test("font-variant: small-caps draws lowercase letters as 0.7x capitals", async () => {
  const bytes = await pdf(`<!doctype html><style>body{margin:20px;font:20px Arial}p{margin:0;font-variant:small-caps}</style>
    <p>Hello DEF<span style="font-variant:normal"> ok</span></p><p style="font:small-caps 20px Times">Ab</p>`, { tagged: false });
  const out = objects(bytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  assert.match(out, /\/F0 320 Tf[\s\S]*?\(H\)Tj\n\/F0 224 Tf\n\/Span<<\/ActualText<FEFF0065006C006C006F>>>BDC\n\(ELLO\)Tj\nEMC\n\/F0 320 Tf\n\( DEF\)Tj/);
  assert.match(out, /\( ok\)Tj/);
  assert.match(out, /\/F4 320 Tf[\s\S]*?\(A\)Tj\n\/F4 224 Tf\n\/Span<<\/ActualText<FEFF0062>>>BDC\n\(B\)Tj/);
});

test("::marker styles bullets and numbers, and content:none hides them", async () => {
  const html = `<style>li::marker{color:red;font-weight:bold}.hide::marker{content:none}</style><ol><li>one</li><li class=hide>two</li></ol>`;
  assert.deepEqual(await inks(html), ["one 0 g A255", "1. 1 0 0 rg A255", "two 0 g A255"]);
});

test("checkboxes ☐ and ☒ render with ZapfDingbats and no missing-glyph warning", async () => {
  const seen = [];
  const bytes = await pdf("<!doctype html><p>☐ todo ☒ done ☑ ok</p>", { tagged: false, onWarning: (w) => seen.push(w.code) });
  assert.deepEqual(seen, []);
  const out = objects(bytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  assert.match(out, /\/F31 [\d.]+ Tf\n<71>Tj[\s\S]*?<37>Tj[\s\S]*?<34>Tj/);
});

test("dotted, dashed, double underlines and <abbr title>", async () => {
  const html = `<!doctype html><style>body{font:16px Arial}p{margin:0}</style>
    <p style="text-decoration:underline dotted">dot</p>
    <p style="text-decoration:underline dashed">dash</p>
    <p style="text-decoration:underline double">dbl</p>
    <p><abbr title="HyperText">HTML</abbr> <abbr>PLAIN</abbr></p>`;
  const bytes = await pdf(html, { tagged: false });
  const out = objects(bytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  // Dotted and dashed use PDF dash patterns (`[on off]0 d`), double draws two `re` bars, and `<abbr title>` draws a dotted underline.
  assert.equal((out.match(/\[\d+ \d+\]0 d /g) ?? []).length, 3);
  assert.equal((out.match(/ re\n/g) ?? []).length, 2);
});

test("lines under, through and over a text sit where Chromium draws them", async () => {
  // [font size, decoration, distance from the baseline down to the top of the line, its height], in px, as Chromium prints them.
  const seen = [
    [10, "underline", 1, 1], [18, "underline", 1, 1], [20, "underline", 1, 2], [22, "underline", 2, 2], [28, "underline", 2, 2], [32, "underline", 2, 3], [40, "underline", 2, 4],
    [10, "line-through", -3, 1], [13, "line-through", -5, 1], [16, "line-through", -5, 1], [20, "line-through", -7, 2], [28, "line-through", -10, 2], [40, "line-through", -14, 4],
    [12, "overline", -12, 1], [20, "overline", -20, 2], [32, "overline", -32, 3],
    [12, "underline 3px", 2, 3], [20, "underline 1.5px", 1, 2], [20, "underline 5px", 3, 5], [20, "underline .5px", 1, 1], [32, "underline .12em", 2, 4], [12, "line-through 5px", -6, 5],
    [12, "underline;text-underline-offset:4px", 4, 1], [20, "underline;text-underline-offset:2.6px", 3, 2], [20, "underline;text-underline-offset:0", 0, 2],
    [12, "underline double", 1, 1, 3], [20, "underline double", 1, 2, 4], [32, "underline double", 2, 3, 6],
  ];
  const bytes = await pdf(seen.map(([size, line]) => `<p style="font:${size}px Arial;margin:0;height:30px;text-decoration:${line}">n`).join(""), { tagged: false });
  const [page] = read(bytes).pages;
  const px = (v) => Math.round(v / 0.75);
  const bars = page.rects.map((r) => ({ top: r.y + r.h, h: px(r.h) }));
  for (const [i, [, line, y, h, second]] of seen.entries()) {
    for (const want of second ? [y, second] : [y]) {
      const bar = bars.shift();
      assert.deepEqual([px(page.text[i].y - bar.top), bar.h], [want, h], `${seen[i][0]}px ${line}`);
    }
  }
  assert.equal(bars.length, 0);
});

test("a line under a text leaves room around letters that reach below the baseline", async () => {
  const bars = async (html) => {
    const [page] = read(await pdf(`<style>body{margin:0;font:20px/40px Arial}p{margin:0}</style>${html}`, { tagged: false })).pages;
    const px = (x) => (x - page.text[0].x) / 0.75;
    return page.rects.flatMap((r) => [px(r.x), px(r.x + r.w)]);
  };
  // The gaps of Chromium's clip paths, in px from the start of the line.
  const near = (got, gaps) => {
    const edges = got.slice(1, -1);
    assert.equal(edges.length, gaps.length, got.join(" "));
    edges.forEach((x, i) => assert.ok(Math.abs(x - gaps[i]) < 1.5, `${x} instead of ${gaps[i]}`));
  };
  near(await bars("<u>a page, quay"), [16, 21.8, 38.2, 50.5, 61, 66.7, 78.3, 84.1, 106.2, 112.9]);
  near((await bars('<p style="text-align:justify;width:260px"><u>typing long lines makes gaps wide enough')).slice(0, 12), [6.1, 12.8, 14.9, 20.7, 41.5, 53.8, 85.7, 98, 215.9, 228.2]);
  // Not where the line is below them, nor through a text.
  assert.equal((await bars('<u style="text-underline-offset:5px">a page, quay')).length, 2);
  assert.equal((await bars("<s>a page, quay")).length, 2);
});

test("misnested <b> and <font> reopen in the following paragraph", async () => {
  assert.deepEqual(await inks("<p><font color=red>a<p>b</font></p>"), ["a 1 0 0 rg A255", "b 1 0 0 rg A255"]);
  const bytes = await pdf("<!doctype html><p><b>a<p>b</b></p>", { tagged: false });
  const out = objects(bytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  assert.match(out, /\/F5 [\d.]+ Tf[\s\S]*?\(a\)Tj[\s\S]*?\(b\)Tj/);
});

test("superscript and subscript digits draw raised/lowered without warnings and extract cleanly", async () => {
  const seen = [];
  const sample = "5.2×10⁹/L CO₂ H₂O m⁻¹ x⁰x⁴x⁵x⁶x⁷x⁸x⁺x⁻xⁿ y₀y₁y₉";
  const bytes = await pdf(`<!doctype html><style>body{font:20px Arial}</style><h1>CO₂ 10⁹</h1><p>${sample}</p><svg width="60" height="20"><text y="15">CO₂</text></svg>`, {
    tagged: false,
    outline: true,
    onWarning: (w) => seen.push(w.code),
  });
  assert.deepEqual(seen, []);
  const objs = objects(bytes);
  const out = objs.map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  // Superscript ⁹ uses 0.6x font size (192 vs 320), positive Ts, ActualText U+2079, and digit '9' (<39>).
  assert.match(out, /\/Span<<\/ActualText<FEFF2079>>>BDC\n\/F0 192 Tf\n[\d.]+ Ts\n\[<39>\]TJ\n0 Ts\nEMC/);
  // Subscript ₂ uses negative Ts, ActualText U+2082, and digit '2' (<32>).
  assert.match(out, /\/Span<<\/ActualText<FEFF2082>>>BDC\n\/F0 192 Tf\n-[\d.]+ Ts\n\[<32>\]TJ\n0 Ts\nEMC/);
  // Outline preserves the exact Unicode code points.
  assert.ok(objs.some((o) => o && /\/Title<FEFF.*2082.*2079/.test(o.dict)));
  try {
    const text = execFileSync("pdftotext", ["-", "-"], { input: Buffer.from(bytes), encoding: "utf8" });
    assert.ok(text.includes(sample), text);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  // Right-aligned superscript must measure narrower than full-size digit (not include escape bytes).
  const aligned = read(await pdf('<p style="text-align:right;width:200px">x⁴</p><p style="text-align:right;width:200px">x4</p>', { tagged: false })).pages[0].text;
  assert.ok(aligned[0].x > aligned[2].x, `expected x⁴ (${aligned[0].x}) further right than x4 (${aligned[2].x})`);
});

test("::first-letter styles leading punctuation, nested inline text, and extracts as one word", async () => {
  const html = `<style>
    .f::first-letter{color:red}
    .up:first-letter{color:red;text-transform:uppercase}
    span::first-letter{color:red}
  </style>
  <p class=f>. Either</p>
  <p class=f>"Quoted"</p>
  <p class=f>A. ok</p>
  <p class=f><b>Bold</b></p>
  <p class=f>...</p>
  <p class=f><br>After</p>
  <p class=up>once</p>
  <p><span>Plain</span></p>`;
  assert.deepEqual(await inks(html), [
    ". E 1 0 0 rg A255", "ither 0 g A255",
    '"Q 1 0 0 rg A255', 'uoted" 0 g A255',
    "A. 1 0 0 rg A255", " ok 0 g A255",
    "B 1 0 0 rg A255", "old 0 g A255",
    "... 0 g A255",
    "After 0 g A255",
    "O 1 0 0 rg A255", "nce 0 g A255",
    "Plain 0 g A255",
  ]);
  const bytes = await pdf(`<!doctype html><style>p::first-letter{color:red}</style><p>Once</p><p>"Quoted"</p><p><b>Bold</b></p>`, { tagged: false });
  const out = objects(bytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  assert.match(out, /\/F5 [\d.]+ Tf[\s\S]*?\(B\)Tj[\s\S]*?\(old\)Tj/);
  try {
    const text = execFileSync("pdftotext", ["-", "-"], { input: Buffer.from(bytes), encoding: "utf8" });
    for (const w of ["Once", '"Quoted"', "Bold"]) assert.ok(text.includes(w), text);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
});

test("line-clamp keeps so many lines and ends with an ellipsis", async () => {
  const lines = async (css, text) => {
    const { pages } = read(await pdf(`<body style="margin:0;font:12px Arial"><p style="width:200px;margin:0;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;${css}">${text}</p><b>after`, { tagged: false }));
    const at = new Map();
    for (const t of pages[0].text) at.set(t.y, (at.get(t.y) ?? "") + t.s);
    return [...at.values()];
  };
  const long = "This is a long text that should be cut after the second line with dots at its end because the box only shows two lines of it.";
  // Chromium cuts between letters.
  assert.deepEqual(await lines("-webkit-line-clamp:2", long), ["This is a long text that should be cut", "after the second line with dots at its…", "after"]);
  assert.deepEqual(await lines("-webkit-line-clamp:2", "Short"), ["Short", "after"]);
  assert.equal((await lines("line-clamp:none", long)).length, 5);
  assert.deepEqual(await lines("-webkit-line-clamp:1", "One <b>bold and more words that go on</b> until here"), ["One bold and more words that g…", "after"]);
});

test("dots stand at the left where text is cut in a box from the right to the left", async () => {
  const cut = async (css, text, font = "Arial") => {
    const { pages } = read(await pdf(`<style>@font-face{font-family:Box;src:url(data:font/ttf;base64,${ttf({ widths: { a: 500, ".": 250 } }).toString("base64")})}</style>
      <body style="margin:0;font:12px ${font}"><div dir=rtl style="width:100px;overflow:hidden;${css}">${text}`, { tagged: false }));
    return pages[0].text.map((t) => [t.s, Math.round(t.x / 0.75)]).sort((a, b) => a[1] - b[1]);
  };
  const line = "white-space:nowrap;text-overflow:ellipsis";
  // These are Chromium's places.
  assert.deepEqual(await cut(line, "Latin words that are too long"), [["…", 1], ["that are too long", 13]]);
  assert.deepEqual(await cut("display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1", "Latin wordsandmore that are too long"), [["…", 62], ["Latin", 74]]);
  // Three dots in a font without the character.
  assert.deepEqual(await cut(line, "a".repeat(30), "Box"), [["...", 1], ["a".repeat(15), 10]]);
});

test("a header cell is centred unless its row or table says something else", async () => {
  const x = async (html) => read(await pdf(`${html}<th width=200>Wide</th></tr></table>`, { tagged: false })).pages[0].text[0].x;
  const row = "<table cellpadding=0 cellspacing=0><tr>";
  const plain = await x(`<!doctype html><body style="margin:0">${row}`);
  assert.ok(plain > 50, `${plain}`);
  // Without a doctype a table starts from the initial alignment again.
  assert.equal(await x(`<body style="margin:0;text-align:right">${row}`), plain);
  assert.equal(await x(`<body style="margin:0"><center style="width:200px">${row}`), plain);
  assert.equal(await x(`<!doctype html><body style="margin:0"><table cellpadding=0 cellspacing=0><tr style="text-align:left">`), 0);
  assert.equal(await x(`<!doctype html><body style="margin:0"><table cellpadding=0 cellspacing=0><tr align=left>`), 0);
  assert.ok((await x(`<!doctype html><body style="margin:0;text-align:right">${row}`)) > plain + 40);
});

test("checkboxes have a mark as wide as the box, print their fill and colours, and grey out when disabled", async () => {
  // As GitHub's Markdown style sheet gives task list checkboxes; no printBackground.
  const html = `<!doctype html><style>input{font:inherit;line-height:inherit;overflow:visible;color:inherit}body{font:24px/2 Arial}</style><p><input type=checkbox checked> a <input type=checkbox checked disabled> b <input type=checkbox disabled> c <input type=checkbox checked style="width:26px;height:26px">`;
  const bytes = await pdf(html, { tagged: false, width: 300, height: 200 });
  const out = objects(bytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  const ticks = [...out.matchAll(/^([\d.]+) [\d.]+ m [\d.]+ [\d.]+ l ([\d.]+) [\d.]+ l S$/gm)].map((m) => Math.round((m[2] - m[1]) / 1.2));
  assert.deepEqual(ticks.map((w) => w / ticks[0]), [1, 1, 2]);
  assert.match(out, /^1 G$/m);
  assert.match(out, /0 \.459 1 rg/);
  assert.match(out, /\.816 g/);
});

test("the number of a list item does not depend on whether the page is styled in one pass or two", async () => {
  // `:last-child` on a paragraph takes the second pass, and on nothing the page has, it does not.
  for (const css of ["", "i:last-child{color:red}", "p:last-child{color:red}"]) {
    const bytes = await pdf(`<!doctype html><style>li{list-style:decimal;margin-left:40px}.no{display:none}${css}</style><li>one<li>two<ol start=4><li>four<li class=no>no<li>five</ol><p>end`, { tagged: false });
    assert.deepEqual(read(bytes).pages[0].text.map((t) => t.s).filter((s) => /\d/.test(s)).sort(), ["1.", "2.", "4.", "5."], css);
  }
});

test("zero-width spaces and Thai paragraphs wrap inside their box", async () => {
  // Explicit U+200B breaks a long word without drawing a hyphen, and a lone U+200B stays valid PDF.
  const zws = await pdf(`<body style="margin:0;font:12px Arial"><p style="width:90px">supercalifragilistic\u200bexpialidocious</p><s>\u200b</s>`, { tagged: false });
  const zLines = [...read(zws).pages[0].text.reduce((m, t) => m.set(t.y, (m.get(t.y) ?? "") + t.s), new Map()).values()];
  assert.deepEqual(zLines, ["supercalifragilistic", "expialidocious"]);

  // Thai paragraph wraps inside a 140 px box using Intl.Segmenter, and also falls back to wasm rules without it.
  const thai = "ภาษาไทยไม่มีช่องว่างระหว่างคำแต่เบราว์เซอร์สามารถตัดคำขึ้นบรรทัดใหม่ได้อย่างถูกต้อง";
  const widths = {};
  for (let cp = 0x0e01; cp <= 0x0e5b; cp++) widths[String.fromCodePoint(cp)] = (cp >= 0x0e31 && cp <= 0x0e3a) || (cp >= 0x0e47 && cp <= 0x0e4e) ? 0 : 600;
  const font = ttf({ widths, wide: true });
  const html = `<body style="margin:0;font:14px Th"><p style="width:140px;margin:0">${thai}</p>`;
  const bytes = await pdf(html, { tagged: false, fonts: [{ family: "Th", data: font }], onWarning: (w) => assert.fail(w.message) });
  const lines = [...read(bytes).pages[0].text.reduce((m, t) => m.set(t.y, (m.get(t.y) ?? "") + t.s), new Map()).values()];
  assert.ok(lines.length >= 4, `expected Thai paragraph to wrap across lines, got ${lines.length}: ${lines.join(" / ")}`);
  assert.equal(lines.join(""), thai);
  // Every line stays within the 140 px (105 pt) box.
  for (const t of read(bytes).pages[0].text) {
    const right = t.chars.at(-1).x + t.chars.at(-1).w;
    assert.ok(right <= 106, `line overflowed box: right=${right} pt`);
  }
  // Fallback without Intl.Segmenter: breaks before leading vowels and never orphans tone marks/following vowels.
  const origSeg = Intl.Segmenter;
  Intl.Segmenter = undefined;
  try {
    const fb = await pdf(html, { tagged: false, fonts: [{ family: "Th", data: font }], onWarning: (w) => assert.fail(w.message) });
    const fbLines = [...read(fb).pages[0].text.reduce((m, t) => m.set(t.y, (m.get(t.y) ?? "") + t.s), new Map()).values()];
    assert.ok(fbLines.length >= 3, `expected fallback wrap, got ${fbLines.length}`);
    assert.equal(fbLines.join(""), thai);
    for (const line of fbLines) assert.doesNotMatch(line, /^[\u0e30-\u0e3a\u0e45-\u0e4e]/, `orphaned combining mark on line: ${line}`);
  } finally {
    Intl.Segmenter = origSeg;
  }
});

test("::first-line styles colour, weight, size, background, case and table cells, and extracts cleanly", async () => {
  const html = `<!doctype html><style>
    body{margin:0;font:16px/22px Arial}
    p{margin:0;width:180px}
    .a::first-line{color:red;font-weight:bold;font-size:20px;background:#ff0}
    .u::first-line{text-transform:uppercase;color:blue}
    td::first-line{color:green;font-weight:bold}
  </style>
  <p class=a>First line words continue smoothly onto second line</p>
  <p class=u>alpha beta gamma delta epsilon zeta eta</p>
  <table cellpadding=0 cellspacing=0><tr><td width=90>cell first line wraps below</td></tr></table>`;
  const bytes = await pdf(html, { printBackground: true, tagged: false });
  const { pages } = read(bytes);
  const byY = new Map();
  for (const t of pages[0].text) byY.set(t.y, [...(byY.get(t.y) ?? []), t]);
  const rows = [...byY.values()];
  // First line of `.a` is red, 20px (15pt), with a yellow background rect; subsequent lines return to black 16px (12pt).
  assert.equal(rows[0][0].fill, "1 0 0 rg");
  assert.equal(rows[0][0].size, 15);
  assert.equal(rows[1][0].fill, "0 g");
  assert.equal(rows[1][0].size, 12);
  assert.ok(pages[0].rects.some((r) => r.fill === "1 1 0 rg" && r.w > 50));
  // `.u` uppercases line 1 in blue and leaves line 2 lowercase in black.
  const uIdx = rows.findIndex((r) => r.map((t) => t.s).join("").includes("ALPHA"));
  assert.ok(uIdx >= 2);
  const u1 = rows[uIdx].map((t) => t.s).join("");
  const u2 = rows[uIdx + 1].map((t) => t.s).join("");
  assert.equal(u1, u1.toUpperCase());
  assert.equal(rows[uIdx][0].fill, "0 0 1 rg");
  assert.equal(u2, u2.toLowerCase());
  assert.equal(rows[uIdx + 1][0].fill, "0 g");
  // Table cell first line is green; second line is black.
  const tdIdx = rows.findIndex((r) => r.map((t) => t.s).join("").includes("cell"));
  assert.ok(tdIdx > uIdx);
  assert.equal(rows[tdIdx][0].fill, "0 .502 0 rg");
  assert.equal(rows[tdIdx + 1][0].fill, "0 g");
  // `pdftotext` extracts words intact (and tagged output succeeds cleanly).
  const tagged = await pdf(html, { printBackground: true, tagged: true });
  assert.ok(tagged.length > 100);
  try {
    const text = execFileSync("pdftotext", ["-", "-"], { input: Buffer.from(bytes), encoding: "utf8" });
    for (const w of ["First", "continue", "smoothly", "second", "ALPHA", "zeta", "wraps", "below"]) assert.ok(text.includes(w), text);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
});

test("text-wrap: balance evens 2-4 line headings, honours nowrap and stops past 6 lines", async () => {
  const lineTexts = async (css, text) => {
    const bytes = await pdf(`<!doctype html><style>body{margin:0;font:20px/24px Arial}p{margin:0;width:240px;${css}}</style><p>${text}</p>`, { tagged: false });
    const rows = new Map();
    for (const t of read(bytes).pages[0].text) rows.set(t.y, (rows.get(t.y) ?? "") + t.s);
    return [...rows.values()];
  };
  const h = "Short title balanced over two lines cleanly";
  const plain = await lineTexts("", h);
  const bal = await lineTexts("text-wrap:balance", h);
  const styleBal = await lineTexts("text-wrap-style:balance", h);
  assert.equal(plain.length, 2);
  assert.deepEqual(bal, styleBal);
  assert.ok(bal[1].length > plain[1].length, `expected balanced second line longer than plain: ${bal} vs ${plain}`);
  // `text-wrap: nowrap` keeps everything on one line.
  assert.equal((await lineTexts("text-wrap:nowrap", h)).length, 1);
  // More than 6 lines is left unbalanced.
  const long = "word ".repeat(35).trim();
  assert.deepEqual(await lineTexts("text-wrap:balance", long), await lineTexts("", long));
});

test("hyphenate option breaks German two-column text like Chromium and extracts words without hyphens", async () => {
  const de = {
    Donaudampfschifffahrtsgesellschaftskapitän: ["Do", "nau", "dampf", "schiff", "fahrts", "ge", "sell", "schafts", "ka", "pi", "tän"],
    Silbentrennung: ["Sil", "ben", "tren", "nung"],
    Übersetzung: ["Über", "set", "zung"],
    Straßenbahn: ["Stra", "ßen", "bahn"],
    Fußballmannschaft: ["Fuß", "ball", "mann", "schaft"],
  };
  const html = `<!doctype html><html lang="de"><style>body{margin:0;font:14px Arial}div{column-count:2;column-gap:20px;width:240px;hyphens:auto}p{margin:0}</style><body><div><p>Donaudampfschifffahrtsgesellschaftskapitän und Silbentrennung mit Übersetzung und Straßenbahn und Fußballmannschaft.</p></div></body></html>`;
  // Exact word positions recorded from Chromium for the same German patterns.
  const expected = {
    pages: 1,
    words: [
      [0, 40, 53, "Donaudampf-"], [0, 40, 69, "schifffahrtsgesell-"], [0, 40, 85, "schaftskapitän"],
      [0, 40, 101, "und"], [0, 67.25, 101, "Silbentren-"], [0, 40, 117, "nung"], [0, 75.03, 117, "mit"],
      [0, 97.59, 117, "Über-"], [0, 170, 53, "setzung"], [0, 222.92, 53, "und"], [0, 170, 69, "Straßenbahn"],
      [0, 254.83, 69, "und"], [0, 170, 85, "Fußballmann-"], [0, 170, 101, "schaft."],
    ],
  };
  // Works with syllable arrays, soft-hyphenated strings, and async callbacks; emits no warnings.
  for (const fn of [
    (w, lang) => (lang === "de" ? de[w] : null),
    (w, lang) => (lang === "de" && de[w] ? de[w].join("\u00ad") : undefined),
    async (w, lang) => (lang === "de" ? de[w] : []),
  ]) {
    const seen = [];
    const bytes = await pdf(html, { ...PAGE, tagged: false, hyphenate: fn, onWarning: (w) => seen.push(w) });
    assert.deepEqual(seen, []);
    assert.deepEqual(compare(expected, words(bytes)), []);
    try {
      const text = execFileSync("pdftotext", ["-", "-"], { input: Buffer.from(bytes), encoding: "utf8" });
      assert.doesNotMatch(text, /\u00ad/);
      for (const w of ["Donaudampfschifffahrtsgesellschaftskapitän", "Silbentrennung", "Straßenbahn", "Fußballmannschaft."]) {
        assert.ok(text.includes(w), text);
      }
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  // Tagged output and Uint8Array input work the same way.
  const tagged = await pdf(new TextEncoder().encode(html), { ...PAGE, tagged: true, hyphenate: (w, l) => (l === "de" ? de[w] : null) });
  assert.deepEqual(compare(expected, words(tagged)), []);
});

test("hyphenate respects lang inheritance, CSS cascade, entities, ::first-letter, caching, fonts and Puppeteer API", async () => {
  const calls = [];
  const hyphenate = (word, lang) => {
    calls.push(`${lang}:${word}`);
    if (word === "Silbentrennung") return ["Sil", "ben", "tren", "nung"];
    if (word === "circumstances") return ["cir", "cum", "stan", "ces"];
    if (word === "injected") return "in<script>j\u00adect&ed";
    return null;
  };
  const html = `<!doctype html><html lang="de"><style>
    body{margin:0;font:14px Arial}
    .a{width:80px;hyphens:auto}
    .man{hyphens:manual}
    .no{hyphens:none}
    .nw{white-space:nowrap}
    .fl::first-letter{color:red}
    @media screen{.scr{hyphens:auto}}
    p:last-child{-webkit-hyphens:var(--h)}
    :root{--h:auto}
  </style>
  <p class="a">Silbentrennung Silbentrennung <span lang="en-US">circumstances</span> <span lang="">Silbentrennung</span>
    <span class="man">ManualWord</span> <span class="no">Sil&shy;ben&shy;tren&shy;nung</span>
    <span class="nw">NowrapWord</span> <span style="display:none">HiddenWord</span>
    Sil&shy;ben&shy;tren&shy;nung A&amp;B injected</p>
  <p class="a fl">Silbentrennung</p>
  <p class="scr">ScreenOnly</p>
  <svg width="40" height="20"><text y="12">SvgWord</text></svg>
  <input value="InputWord">
  <p style="width:80px">Silbentrennung</p>`;
  const seen = [];
  const bytes = await pdf(html, { tagged: false, hyphenate, onWarning: (w) => seen.push(w) });
  assert.deepEqual(seen, []);
  // Each unique (lang, word) is requested once; manual/none/nowrap/hidden/screen/svg/input and explicit &shy; words are skipped.
  assert.ok(calls.includes("de:Silbentrennung"));
  assert.ok(calls.includes("en-US:circumstances"));
  assert.ok(calls.includes(":Silbentrennung"));
  assert.equal(calls.filter((c) => c === "de:Silbentrennung").length, 1);
  for (const skip of ["ManualWord", "NowrapWord", "HiddenWord", "ScreenOnly", "SvgWord", "InputWord", "ben", "tren", "nung", "amp"]) {
    assert.ok(!calls.some((c) => c.endsWith(":" + skip)), `unexpected call for ${skip}: ${calls}`);
  }
  const all = read(bytes).pages[0].text.map((t) => t.s).join(" ");
  // Escaped callback output stays text and cannot inject tags; hyphens: none keeps explicit &shy; unbroken.
  assert.ok(all.includes("in<script>j") && all.includes("&ed"), all);
  assert.ok(all.includes("Silbentrennung"), all);
  assert.ok(all.includes("A&B"), all);

  // Embedded font without U+00AD in cmap and without any literal '-' in the document still draws and subsets '-'.
  const font = ttf({ widths: { S: 600, i: 300, l: 300, b: 500, e: 500, n: 500, t: 400, r: 400, u: 500, g: 500, "-": 400 } });
  const emb = await pdf(`<html lang="de"><style>body{margin:0;font:16px T}p{width:80px;margin:0;hyphens:auto}</style><p>Silbentrennung</p>`, {
    tagged: false,
    fonts: [{ family: "T", data: font }],
    hyphenate,
  });
  assert.deepEqual(read(emb).pages[0].text.map((t) => t.s), ["Silbentren-", "nung"]);

  // Puppeteer launch() forwards hyphenate, and invalid hyphenate is rejected.
  const browser = await launch({ hyphenate });
  const page = await browser.newPage();
  await page.setContent(`<html lang="de"><style>body{margin:0;font:16px Arial}p{width:80px;margin:0;hyphens:auto}</style><p>Silbentrennung</p>`);
  const pup = await page.pdf({ tagged: false });
  assert.deepEqual(read(pup).pages[0].text.map((t) => t.s), ["Silbentren-", "nung"]);
  await browser.close();
  await assert.rejects(() => pdf("<p>x", { tagged: false, hyphenate: 42 }), TypeError);
});

test("a link does not take the look of an anchor in a heading before it", async () => {
  for (const wrap of ["", "<div>", "<div><b>", "<p>a</p><span><i>"]) {
    const { pages } = read(await pdf(`${wrap}<h2><a name="top">Head</a></h2>text <a href="#top">link</a>`, { tagged: false }));
    const size = (s) => pages[0].text.find((t) => t.s === s).size;
    assert.equal(size("link"), 12, wrap);
    assert.equal(size("Head"), 18, wrap);
  }
});

test("CSS system colours match Chromium across properties, shorthands, functions, @supports and SVG", async () => {
  // All 19 CSS Color 4 system colours and 23 deprecated system colours.
  const expected = [
    ["AccentColor", "0 .459 1 rg A255"], ["AccentColorText", "1 g A255"], ["ActiveText", "1 0 0 rg A255"],
    ["ButtonBorder", "0 g A255"], ["ButtonFace", ".937 g A255"], ["ButtonText", "0 g A255"],
    ["Canvas", "1 g A255"], ["CanvasText", "0 g A255"], ["Field", "1 g A255"], ["FieldText", "0 g A255"],
    ["GrayText", ".502 g A255"], ["Highlight", "0 .255 .776 rg A204"], ["HighlightText", "1 g A255"],
    ["LinkText", "0 0 .933 rg A255"], ["Mark", "1 1 0 rg A255"], ["MarkText", "0 g A255"],
    ["SelectedItem", ".098 .404 .824 rg A255"], ["SelectedItemText", "1 g A255"], ["VisitedText", ".333 .102 .545 rg A255"],
    ["ActiveBorder", "0 g A255"], ["ActiveCaption", "1 g A255"], ["AppWorkspace", "1 g A255"], ["Background", "1 g A255"],
    ["ButtonHighlight", ".937 g A255"], ["ButtonShadow", ".937 g A255"], ["CaptionText", "0 g A255"],
    ["InactiveBorder", "0 g A255"], ["InactiveCaption", "1 g A255"], ["InactiveCaptionText", ".502 g A255"],
    ["InfoBackground", "1 g A255"], ["InfoText", "0 g A255"], ["Menu", "1 g A255"], ["MenuText", "0 g A255"],
    ["Scrollbar", "1 g A255"], ["ThreeDDarkShadow", "0 g A255"], ["ThreeDFace", ".937 g A255"],
    ["ThreeDHighlight", "0 g A255"], ["ThreeDLightShadow", "0 g A255"], ["ThreeDShadow", "0 g A255"],
    ["Window", "1 g A255"], ["WindowFrame", "0 g A255"], ["WindowText", "0 g A255"],
  ];
  const warns = [];
  // Wrap in a red parent so black system colours visibly override inherited red.
  const html = `<div style="color:red">${expected.map(([c], i) => `<p style="color:${c}">c${i}</p>`).join("")}</div>`;
  const bytes = await pdf(`<!doctype html><style>p{margin:0;font-size:6px}</style>${html}`, { tagged: false, printBackground: true, onWarning: (w) => warns.push(w) });
  assert.deepEqual(warns, []);
  const out = objects(bytes).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  const got = [];
  let fill = "0 g", alpha = "A255";
  for (const m of out.matchAll(/^([\d. ]+ (?:rg|g))$|^\/(A\d+) gs$|\(([^)]*)\)Tj$/gm)) {
    if (m[1]) fill = m[1];
    else if (m[2]) alpha = m[2];
    else got.push(`${m[3]} ${fill} ${alpha}`);
  }
  assert.deepEqual(got, expected.map(([, v], i) => `c${i} ${v}`));

  // Color functions, @supports, background, text-decoration, shadows, drop-shadow, gradient and SVG.
  assert.deepEqual(await inks(
    `<style>
      @supports (border: solid windowtext 1pt) { .ok { color: linktext } }
      @supports (border: solid notacolor 1pt) { .ok { color: activetext } }
      @supports (color: canvastext) { .ok2 { color: visitedtext } }
    </style>
    <p style="color:color-mix(in srgb, windowtext 50%, canvas)">a</p>
    <p style="color:color-mix(in srgb, highlight 50%, white)">b</p>
    <p style="color:light-dark(windowtext, canvas)">c</p>
    <p style="color:rgb(from accentcolor r g b / 50%)">d</p>
    <p class="ok">e</p><p class="ok2">f</p>`,
  ), [
    "a .502 g A255",
    "b .557 .671 .902 rg A230",
    "c 0 g A255",
    "d 0 .459 1 rg A128",
    "e 0 0 .933 rg A255",
    "f .333 .102 .545 rg A255",
  ]);

  const miscWarns = [];
  const misc = await pdf(`<!doctype html><style>body{margin:0;color:red}</style>
    <div style="width:20px;height:10px;background:buttonface;box-shadow:0 0 0 2px graytext"></div>
    <div style="width:20px;height:10px;background:linear-gradient(windowtext,canvas)"></div>
    <p style="text-decoration:underline linktext;text-shadow:1px 1px graytext;filter:drop-shadow(1px 1px buttonborder)">t</p>
    <svg width="20" height="20"><rect width="20" height="20" fill="buttonface" stroke="windowtext" stroke-width="2"/></svg>`, {
    tagged: false, printBackground: true, onWarning: (w) => miscWarns.push(w),
  });
  assert.deepEqual(miscWarns, []);
  const miscStream = objects(misc).map((o) => (o?.data && !/Font|Length1/.test(o.dict) ? Buffer.from(o.data).toString("latin1") : "")).join("\n");
  assert.match(miscStream, /\.937 g/);
  assert.match(miscStream, /\.502 g/);
  assert.match(miscStream, /0 0 \.933 rg/);
  assert.match(miscStream, /0 G/);
});
