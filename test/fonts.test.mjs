import assert from "node:assert/strict";
import { test } from "node:test";
import { launch, pdf } from "../js/mod.js";
import zlib from "node:zlib";
import { drawings, gdef, gpos, otf, points, ttf, variations, woff, woff2 } from "./font.mjs";
import { unwoff2 } from "../js/woff2.js";
import { objects, read } from "./read.mjs";

const PAGE = { width: 400, height: 400, tagged: false, metadata: { creationDate: null } };
const LATIN = { " ": 250, a: 400, b: 600, e: 500, é: 500, "€": 700, x: 300 };
const face = (more = "") => `<style>@font-face{font-family:Box;src:url(box.ttf)${more}}body{margin:0;font:100px/1 Box}</style>`;

/** Font dictionaries, the page's content and embedded files of a PDF. */
function look(bytes) {
  const objs = objects(bytes).slice(1);
  const page = objs.find((o) => /\/Type\/Page\b(?!s)/.test(o.dict));
  const content = objs[/\/Contents (\d+)/.exec(page.dict)[1] - 1].data;
  return {
    fonts: objs.filter((o) => /\/Subtype\/(TrueType|Type0)/.test(o.dict)).map((o) => o.dict),
    maps: objs.map((o) => Buffer.from(o.data ?? "").toString("latin1")).filter((t) => t.includes("begincmap")),
    files: objs.filter((o) => /\/Length1/.test(o.dict)).map((o) => Buffer.from(o.data)),
    content: Buffer.from(content).toString("latin1"),
  };
}

/** Tables of a font file, after checking their sums. */
function parts(file) {
  const out = {};
  for (let k = 0; k < file.readUInt16BE(4); k++) {
    const p = 12 + k * 16;
    const [at, size] = [file.readUInt32BE(p + 8), file.readUInt32BE(p + 12)];
    let sum = 0;
    for (let i = at; i < at + size; i += 4) sum = (sum + file.readUInt32BE(i)) >>> 0;
    assert.equal(sum, file.readUInt32BE(p + 4));
    out[file.toString("latin1", p, p + 4)] = file.subarray(at, at + size);
  }
  return out;
}

test("a TrueType font from `@font-face`, bare and as WOFF", async () => {
  const seen = [];
  const results = [];
  for (const make of [ttf, woff]) {
    const assets = async (url, kind) => (seen.push(`${kind} ${url}`), make({ widths: LATIN }));
    results.push(await pdf(face() + "aé€", { ...PAGE, assets, onWarning: assert.fail }));
  }
  assert.deepEqual(seen, ["font box.ttf", "font box.ttf"]);
  assert.deepEqual(results[0], results[1]);
  const { fonts, files, content } = look(results[0]);
  assert.equal(fonts.length, 1);
  assert.match(fonts[0], /\/BaseFont\/FONTAA\+Box\b/);
  const widths = /\/Widths\[([^\]]*)/.exec(fonts[0])[1].trim().split(" ");
  assert.deepEqual([97, 0xe9, 0x80, 32].map((c) => +widths[c - 32]), [400, 500, 700, 250]);
  assert.match(content, /\(a\xe9\x80\) ?Tj/);
  // Only the glyphs in use are left: the missing one, the space and three letters.
  const { maxp, loca, hmtx } = parts(files[0]);
  assert.equal(maxp.readUInt16BE(4), 5);
  assert.equal(loca.length, 6 * 4);
  assert.deepEqual([0, 1, 2, 3, 4].map((g) => hmtx.readUInt16BE(g * 4)).sort((a, b) => a - b), [250, 400, 500, 500, 700]);
});

test("characters beyond WinAnsi, above 0xffff too", async () => {
  const font = ttf({ widths: { ...LATIN, "ž": 450, "ł": 350, "я": 550, "日": 1000, "🙂": 1000 }, pairs: { "č": ["b", "x"] }, wide: true });
  const { fonts, maps, files } = look(await pdf(face() + "łя č日🙂", { ...PAGE, assets: { "box.ttf": font }, onWarning: assert.fail }));
  assert.ok(fonts.some((f) => /\/Subtype\/Type0\/Encoding\/Identity-H/.test(f)));
  for (const hex of ["0142", "044F", "010D", "65E5", "D83DDE42"]) assert.match(maps[0], new RegExp(`<${hex}>endbfchar`));
  // č brings along the two glyphs it is made of, under their new numbers.
  const { maxp, glyf, loca } = parts(files[0]);
  const n = maxp.readUInt16BE(4);
  const pairs = Array.from({ length: n }, (_, g) => glyf.subarray(loca.readUInt32BE(g * 4), loca.readUInt32BE(g * 4 + 4))).filter((g) => g.length && g.readInt16BE(0) < 0);
  assert.equal(pairs.length, 1);
  assert.deepEqual([12, 20].map((at) => pairs[0].readUInt16BE(at)).sort(), [n - 2, n - 1]);
});

test("lines break around ideographs, but not before closing and after opening signs", async () => {
  const widths = { ...LATIN, "-": 300, "(": 300, ")": 300 };
  for (const c of "日本語。（）") widths[c] = 1000;
  for (const [text, width, lines] of [
    ["日本語日", 250, ["日本", "語日"]],
    ["日本abab日", 300, ["日本", "abab日"]],
    ["ab日", 150, ["ab", "日"]],
    ["日本。語", 250, ["日", "本。", "語"]],
    ["日本（語）日", 350, ["日本", "（語）", "日"]],
    ["ab（語）", 320, ["ab", "（語）"]],
    ["日本-日", 220, ["日", "本-", "日"]],
  ]) {
    const doc = read(await pdf(`${face()}<div style="width:${width}px">${text}`, { ...PAGE, height: 900, assets: { "box.ttf": ttf({ widths }) }, onWarning: assert.fail }));
    const rows = new Map();
    for (const { y, s } of doc.pages[0].text) rows.set(y, (rows.get(y) ?? "") + s);
    assert.deepEqual([...rows.values()], lines, text);
  }
});

test("weights, styles and the next family in the list", async () => {
  const css = `<style>@font-face{font-family:"Two Words";src:local(x),url("r.ttf") format("truetype")}
    @font-face{font-family:'two words';font-weight:600 900;src:url(b.woff2)format("woff2"),url(b.ttf)}
    @font-face{font-family:Two\\ Words;font-weight:bold;src:url(never.ttf)}
    p{font-family:Nowhere,"Two Words",serif}</style>`;
  const asked = [];
  const assets = (url) => (asked.push(url), ttf({ widths: LATIN, name: url[0] }));
  const { fonts } = look(await pdf(css + "<p>a<b>b</b><p style='font-family:Nowhere,Arial'>x", { ...PAGE, assets }));
  assert.deepEqual(asked.sort(), ["b.ttf", "r.ttf"]);
  assert.deepEqual(fonts.map((f) => /\+(\w)/.exec(f)[1]).sort(), ["b", "r"]);
});

test("fonts given by the caller", async () => {
  const data = ttf({ widths: LATIN });
  const html = "<!doctype html><body style='font-family:Box'>a";
  const direct = await pdf(html, { ...PAGE, fonts: [{ family: "Box", data }], onWarning: assert.fail });
  const page = await (await launch()).newPage();
  await page.setContent(html);
  page.addFont({ family: "Box", data });
  assert.deepEqual(await page.pdf(PAGE), direct);
  assert.equal(look(direct).fonts.length, 1);
  assert.throws(() => page.addFont({ family: "Box" }), TypeError);
});

test("fonts that are missing or damaged are reported and replaced", async () => {
  const good = ttf({ widths: LATIN });
  const codes = async (data) => {
    const seen = [];
    const out = look(await pdf(face() + "abc", { ...PAGE, assets: { "box.ttf": data }, onWarning: (w) => seen.push(`${w.code} ${w.url}`) }));
    return [seen.join(), out.fonts.length];
  };
  assert.deepEqual(await codes(null), ["missing_font box.ttf", 0]);
  for (const bad of ["hello", Buffer.concat([Buffer.from("wOF2"), good]), Buffer.concat([Buffer.from("OTTO"), good.subarray(4)]), good.subarray(0, 200), good.subarray(0, 3)]) {
    assert.deepEqual(await codes(bad), ["bad_font box.ttf", 0]);
  }
  // A damaged one may be used or not, but never stops the engine or makes a broken PDF.
  for (const font of [good, woff({ widths: LATIN })]) {
    for (let at = 0; at < font.length; at += 3) {
      const bad = Buffer.from(font);
      bad[at] ^= 0xff;
      look(await pdf(face() + "abc", { ...PAGE, assets: { "box.ttf": bad } }));
    }
  }
});

test("fonts made to take too much room or time are refused or cut short", async () => {
  const seen = [];
  const onWarning = (w) => seen.push(w.code);
  // A WOFF whose 4000 tables all point at the same megabyte would unpack to 4 GB.
  const n = 4000;
  const bomb = Buffer.alloc(44 + n * 20 + (1 << 20));
  bomb.write("wOFF");
  bomb.writeUInt16BE(n, 12);
  for (let k = 0; k < n; k++) [44 + n * 20, 1 << 20, 1 << 20].forEach((v, i) => bomb.writeUInt32BE(v, 48 + k * 20 + i * 4));
  assert.equal(look(await pdf(face() + "abc", { ...PAGE, assets: { "box.ttf": bomb }, onWarning })).fonts.length, 0);
  assert.deepEqual(seen, ["bad_font"]);
  // Thousands of glyphs that share one large outline are copied only until they take twice the room of all outlines.
  const chars = Array.from({ length: 3000 }, (_, i) => String.fromCodePoint(0x4e00 + i * 2));
  const font = ttf({ widths: Object.fromEntries(chars.map((c) => [c, 1000])), shared: 1 << 20 });
  const { files } = look(await pdf(face() + chars.join(""), { ...PAGE, assets: { "box.ttf": font } }));
  const { glyf } = parts(files[0]);
  assert.ok(glyf.length > 1 << 20 && glyf.length < 3 << 20, `${glyf.length} bytes`);
});

/** Outlines and advances of the glyphs in an embedded font file. */
function outlines(file) {
  const { glyf, loca, hmtx, maxp } = parts(file);
  return Array.from({ length: maxp.readUInt16BE(4) }, (_, g) => {
    const data = glyf.subarray(loca.readUInt32BE(g * 4), loca.readUInt32BE(g * 4 + 4));
    if (!data.length || data.readInt16BE(0) < 0) return [hmtx.readUInt16BE(g * 4), data.length];
    // Viewers draw a glyph where its space on the left says, not where its points are.
    const { pts, ends } = points(data);
    const left = hmtx.readInt16BE(g * 4 + 2) - data.readInt16BE(2);
    return [hmtx.readUInt16BE(g * 4), { pts: pts.map(([x, y, on]) => [x + left, y, on]), ends }];
  });
}

test("WOFF 2 from assets, the fonts option and data: URLs", async () => {
  const widths = { ...LATIN, "ł": 350 };
  const pairs = { "č": ["b", "x"] };
  const plain = look(await pdf(face() + "aé€ łč", { ...PAGE, assets: { "box.ttf": ttf({ widths, pairs }) }, onWarning: assert.fail }));
  const font = woff2({ widths, pairs });
  const data = `data:font/woff2;base64,${font.toString("base64")}`;
  const html = `<!doctype html><body style='margin:0;font:100px/1 Box'>aé€ łč`;
  for (const [what, options] of [
    ["assets", { assets: { "box.ttf": font } }],
    ["fonts", { fonts: [{ family: "Box", data: font }] }],
    ["data: URL", { html: `<style>@font-face{font-family:Box;src:url("${data}") format("woff2")}</style>` + html }],
    ["data: URL in bytes", { html: Buffer.from(`<style>@font-face{font-family:Box;src:url(${data})}</style>` + html) }],
  ]) {
    const out = look(await pdf(options.html ?? (options.assets ? face() + "aé€ łč" : html), { ...PAGE, ...options, html: undefined, onWarning: assert.fail }));
    assert.equal(out.content, plain.content, what);
    assert.deepEqual(out.fonts.map((f) => f.replace(/\/FontDescriptor \d+/, "")), plain.fonts.map((f) => f.replace(/\/FontDescriptor \d+/, "")), what);
    assert.deepEqual(outlines(out.files[0]), outlines(plain.files[0]), what);
  }
});

test("WOFF 2 that is damaged, too large or cannot be unpacked only warns", async () => {
  const font = woff2({ widths: LATIN });
  const codes = async (data, css = "") => {
    const seen = [];
    const out = look(await pdf(face(css) + "abc", { ...PAGE, assets: { "box.ttf": data, "box.woff": woff({ widths: LATIN }) }, onWarning: (w) => seen.push(`${w.code} ${w.message}`) }));
    return [seen.join(), out.fonts.length];
  };
  for (const bad of [font.subarray(0, 40), font.subarray(0, 100), font.subarray(0, font.length - 9), Buffer.concat([font.subarray(0, 48), Buffer.alloc(200, 0xc3)])]) {
    assert.match((await codes(bad))[0], /^bad_font .*box\.ttf$/);
  }
  assert.deepEqual((await codes(Buffer.concat([font, Buffer.alloc(100)])))[1], 1);
  for (let at = 0; at < font.length; at += 7) {
    const bad = Buffer.from(font);
    bad[at] ^= 0x5a;
    await codes(bad);
  }
  // A table that says it is small but unpacks to much more, and one that says it is huge.
  const bomb = (declared, real) => {
    const packed = zlib.brotliCompressSync(Buffer.alloc(real));
    const head = Buffer.alloc(48);
    head.write("wOF2");
    [[4, 0x10000], [12, 1 << 16], [20, packed.length]].forEach(([at, v]) => head.writeUInt32BE(v, at));
    const size = [];
    for (let x = declared; x; x = Math.floor(x / 128)) size.unshift((x & 127) | (size.length ? 128 : 0));
    return Buffer.concat([head, Buffer.from([5, ...size]), packed]);
  };
  for (const [declared, real] of [[1000, 50 << 20], [1 << 30, 1000], [40 << 20, 40 << 20]]) {
    await assert.rejects(unwoff2(bomb(declared, real), { left: 32 << 20 }));
    assert.match((await codes(bomb(declared, real)))[0], /^bad_font/);
  }
  // All fonts of a document share one budget.
  const budget = { left: 32 << 20 };
  assert.equal((await unwoff2(bomb(20 << 20, 20 << 20), budget)).length, 28 + (20 << 20));
  await assert.rejects(unwoff2(bomb(20 << 20, 20 << 20), budget), /too large/);
  // Without Brotli, another source of the rule is taken, and a WOFF 2 font alone is reported.
  const { DecompressionStream } = globalThis;
  const { getBuiltinModule } = process;
  try {
    globalThis.DecompressionStream = class {
      constructor() {
        throw new TypeError("no");
      }
    };
    assert.deepEqual(await codes(font), ["", 1]);
    process.getBuiltinModule = () => undefined;
    assert.match((await codes(font))[0], /^bad_font .*no Brotli.*box\.ttf$/);
    assert.deepEqual(await codes(font, ` format("woff2"),url(box.woff)`), ["", 1]);
  } finally {
    globalThis.DecompressionStream = DecompressionStream;
    process.getBuiltinModule = getBuiltinModule;
  }
});

test("bold and italic made from a face that is neither", async () => {
  const font = ttf({ widths: LATIN });
  const words = async (html) => {
    const bytes = await pdf(face() + html, { ...PAGE, assets: { "box.ttf": font }, onWarning: assert.fail });
    return { content: look(bytes).content, text: read(bytes).pages[0].text.map((t) => [t.s, Math.round(t.x)]) };
  };
  const plain = await words("ab <span>ab</span> <span>ab</span>");
  const made = await words("ab <b>ab</b> <i>ab</i>");
  // Thickened by a stroke in the text's colour, slanted by the text matrix; neither moves a letter.
  assert.deepEqual(made.text, plain.text);
  assert.match(made.content, /\n50 w 2 Tr\n.*\(ab\)Tj\n0 Tr\n/);
  assert.match(made.content, /1 0 \.25 1 [\d.]+ [\d.]+ Tm\(ab\)Tj\n1 0 0 1 [\d.]+ [\d.]+ Tm\n/);
  // Faces that are bold or italic themselves are left alone.
  const both = face(";font-weight:bold;font-style:italic");
  assert.doesNotMatch(look(await pdf(both + "<b><i>ab", { ...PAGE, assets: { "box.ttf": font } })).content, /Tr\n|\.25 1/);
});

// What each letter does in the bold direction and in the light one, with all points in the list or only some.
const PLACES = {
  axes: { wght: [100, 400, 900], opsz: [10, 20, 40] },
  bends: { wght: [[-1, -1], [0, 0], [0.5, 0.8], [1, 1]] },
  moves: {
    " ": [{ at: { wght: 1 }, by: [[0, 0], [90, 0], [0, 0], [0, 0]] }],
    a: [{ at: { wght: 1 }, by: { 0: [0, 0], 2: [200, 100], 5: [200, 0] } }, { at: { wght: -1 }, by: { 0: [0, 0], 2: [-100, 0], 5: [-100, 0] } }],
    b: [
      { at: { wght: 1 }, by: { 0: [0, 0], 2: [300, 0], 5: [300, 0] } },
      { at: { wght: 1, opsz: 1 }, by: Array.from({ length: 8 }, (_, i) => [i * 3, -i]) },
      { at: { wght: 0.5 }, from: { wght: 0.2 }, to: { wght: 1 }, by: { 1: [10, 10] } },
    ],
    d: [{ at: { wght: 1 }, by: { 0: [10, 0], 2: [210, 50], 4: [100, 140] } }],
    "é": [{ at: { wght: 1 }, by: [[0, 0], [40, 60], [0, 0], [200, 0], [0, 0], [0, 0]] }],
  },
};
const LETTERS = { " ": 250, a: 400, b: 600, d: 1100, "é": 0 };
const VARIABLE = {
  widths: { " ": 250, a: 400, b: 600, d: 1100 },
  pairs: { "é": ["a", "b"] },
  shapes: { d: [[[50, 0], [300, 200], [1050, 0], [1050, 700], [550, 700], [50, 700]], [[100, 100], [200, 100], [200, 200]]] },
  more: variations(LETTERS, PLACES),
};

/** A page with a variable font. */
const varied = (html, options) => pdf(html, { ...PAGE, assets: { "box.ttf": ttf(VARIABLE) }, onWarning: assert.fail, ...options });

test("weights of a variable font", async () => {
  // The advance and the points of the one letter in the page.
  const at = async (css, text, more = ";font-weight:100 900", options) => {
    const { files } = look(await varied(face(more) + `<p style="margin:0;font-size:20px;${css}">${text}`, options));
    return outlines(files[0]).at(-1);
  };
  // The numbers are those that fontTools makes of this font.
  const box = (w, h = 700) => [[50, 0, 1], [50, h, 1], [w - 50, h, 1], [w - 50, 0, 1]];
  assert.deepEqual(await at("font-weight:900", "a"), [600, { pts: box(600, 800), ends: [3] }]);
  assert.deepEqual(await at("font-weight:250", "a"), [350, { pts: box(350), ends: [3] }]);
  // Halfway to 900, where `avar` says 0.8.
  assert.deepEqual(await at("font-weight:650", "a"), [560, { pts: box(560, 780), ends: [3] }]);
  assert.deepEqual(await at("font-weight:400", "a"), [400, { pts: box(400), ends: [3] }]);
  // The size counts too, and a peak that only some weights come near.
  assert.deepEqual(await at("font-weight:650;font-size:30px", "b"), [841, { pts: [[49, 4, 1], [50, 704, 1], [791, 703, 1], [793, 3, 1]], ends: [3] }]);
  // Points between two that move go along, those outside move as far as the next, and a contour without any stays.
  assert.deepEqual(await at("font-weight:900", "d"), [1100, {
    pts: [[60, 0, 1], [360, 200, 1], [1260, 50, 1], [1260, 840, 1], [650, 840, 1], [60, 840, 1], [100, 100, 1], [200, 100, 1], [200, 200, 1]], ends: [5, 8],
  }]);

  // The rule may limit the weights, and without one the font does. The caller's fonts are the same.
  assert.equal((await at("font-weight:900", "a", ";font-weight:100 650"))[0], 560);
  assert.equal((await at("font-weight:900", "a", ";font-weight:400"))[0], 400);
  assert.equal((await at("font-weight:950", "a", ""))[0], 600);
  const own = (more) => at("font-family:Own;font-weight:900", "a", "", { fonts: [{ family: "Own", data: ttf(VARIABLE), ...more }] });
  assert.equal((await own({}))[0], 600);
  assert.equal((await own({ weight: 400 }))[0], 400);
  assert.equal((await own({ weight: 100, weightMax: 650 }))[0], 560);
  // All axes by name, whatever the rule says.
  assert.equal((await at("font-variation-settings:'wght' 900", "a", ";font-weight:400"))[0], 600);
  assert.equal((await at("font-variation-settings:'xxxx' 7, 'wght' 650, 'opsz' 30;font-weight:100", "b"))[0], 841);
  assert.equal((await at("font-variation-settings:'wght' 900;font:20px Box", "a"))[0], 400);
});

test("a variable font in the page: widths, letters made of others, faces and packed files", async () => {
  const css = face(";font-weight:100 900") + "<style>b{font-weight:900}</style>";
  const [text] = read(await varied(css + "<b>a é")).pages[0].text;
  // 60 px, a space of 34 px and 60 px, in points.
  assert.deepEqual(text.chars.map((c) => Math.round(c.x * 100) / 100), [0, 45, 70.5]);
  const { glyf, loca, maxp } = parts(look(await varied(css + "<b>é")).files[0]);
  const data = Array.from({ length: maxp.readUInt16BE(4) }, (_, g) => glyf.subarray(loca.readUInt32BE(g * 4), loca.readUInt32BE(g * 4 + 4))).find((g) => g.length && g.readInt16BE(0) < 0);
  // The second part moved by 40 and 60; both are words.
  assert.deepEqual([data.readUInt16BE(10) & 1, data.readInt16BE(14), data.readInt16BE(16), data.readUInt16BE(18) & 1, data.readInt16BE(22), data.readInt16BE(24)], [1, 0, 0, 1, 40, 260]);
  // One file for each weight and size that looks different, however often it is used.
  const many = look(await varied(css + "<b>a</b>a<b>a</b><i style='font-style:normal;font-weight:700'>a</i>"));
  assert.equal(many.files.length, 3);
  // The same from a font with long offsets, from WOFF and from WOFF 2.
  const long = { ...VARIABLE, more: variations(LETTERS, { ...PLACES, long: true }) };
  const plain = outlines(look(await varied(css + "<b>abdé")).files[0]);
  for (const data of [ttf(long), woff(VARIABLE), woff2(VARIABLE)]) {
    const { files } = look(await varied(css + "<b>abdé", { assets: { "box.ttf": data } }));
    assert.deepEqual(outlines(files[0]), plain);
  }
  // Letters that only another file of the family has get the same weight.
  const split = `<style>@font-face{font-family:S;font-weight:100 900;src:url(one.ttf)}@font-face{font-family:S;font-weight:100 900;src:url(two.ttf)}body{margin:0;font:900 100px S}</style>aя`;
  const grow = { at: { wght: 1 }, by: { 0: [0, 0], 2: [200, 0], 5: [200, 0] } };
  const file = (c) => ttf({ widths: { [c]: 400 }, more: variations({ [c]: 400 }, { axes: { wght: [100, 400, 900] }, moves: { [c]: [grow] } }) });
  const { files } = look(await varied(split, { assets: { "one.ttf": file("a"), "two.ttf": file("я") } }));
  assert.deepEqual(files.map((f) => outlines(f).at(-1)[0]), [600, 600]);
});

test("kerning of a variable font", async () => {
  const pairs = { AV: [-120, -80, 40], VA: [-100, 0, 0], Aa: 30 };
  const chars = { " ": 250, A: 600, V: 600, a: 400 };
  const axes = { opsz: [10, 20, 40], wght: [100, 400, 900] };
  for (const [far, classes] of [[false, false], [true, false], [false, true]]) {
    // The first axis counts, so its values are asked for by name.
    const more = { ...variations(chars, { axes }), GPOS: gpos(chars, pairs, far, classes), GDEF: gdef(pairs, 2) };
    const at = async (size, options) => {
      const { content } = look(await varied(face(";font-weight:100 900") + `<p style="font-variation-settings:'opsz' ${size}">AVAa`, { assets: { "box.ttf": ttf({ widths: chars, more: { ...more, ...options } }) } }));
      return /\[(\(.*)\]TJ/.exec(content)[1];
    };
    assert.equal(await at(20), "(A)120(V)100(A)-30(a)");
    assert.equal(await at(40), "(A)200(V)100(A)-30(a)");
    assert.equal(await at(30), "(A)160(V)100(A)-30(a)");
    assert.equal(await at(15), "(A)100(V)100(A)-30(a)");
    // Without the list, or with a damaged one, the numbers in the table count.
    assert.equal(await at(40, { GDEF: Buffer.alloc(0) }), "(A)120(V)100(A)-30(a)");
    for (let k = 0; k < more.GDEF.length; k++) await at(40, { GDEF: Buffer.concat([more.GDEF.subarray(0, k), Buffer.from([255]), more.GDEF.subarray(k + 1)]) });
  }
});

test("the file for a weight is the one that CSS picks", async () => {
  const rule = (w) => `@font-face{font-family:S;font-weight:${w};src:url(${w}.ttf)}`;
  const picks = async (weights, html) => {
    const assets = Object.fromEntries(weights.map((w) => [w + ".ttf", ttf({ widths: { a: 500 }, name: "W" + w })]));
    const { fonts, content } = look(await pdf(`<style>${weights.map(rule).join("")}body{font-family:S}</style>` + html, { ...PAGE, assets, onWarning: assert.fail }));
    return fonts.map((f) => +/\+W(\d+)/.exec(f)[1]).sort().join() + (/2 Tr/.test(content) ? " thick" : "");
  };
  const at = (weights, w) => picks(weights, `<p style="font-weight:${w}">a`);
  const all = [400, 500, 600, 700];
  for (const w of all) assert.equal(await at(all, w), String(w));
  // Below 400 the lighter ones count first, above 500 the bolder ones, and between them those up to 500, then the lighter ones.
  assert.equal(await at([200, 400], 300), "200");
  assert.equal(await at([400, 700], 300), "400");
  assert.equal(await at([300, 500], 400), "500");
  assert.equal(await at([300, 600], 400), "300");
  assert.equal(await at([400, 600], 500), "400");
  assert.equal(await at([500, 900], 600), "900");
  assert.equal(await at([400, 500], 600), "500 thick");
  assert.equal(await at(all, 900), "700");
  // `bolder` and `lighter` start from the weight around them.
  assert.equal(await picks([300, 400, 700, 900], "<p style='font-weight:300'><b>a"), "400");
  assert.equal(await picks([300, 400, 700, 900], "<b>a<b>a</b></b>"), "700,900");
  assert.equal(await picks([100, 400, 700], "<p style='font-weight:700'><span style='font-weight:lighter'>a<span style='font-weight:lighter'>a"), "100,400");
});

test("only glyphs that are shown get into the file", async () => {
  // The numbers of glyphs beyond the 256 of a plain font look like letters.
  const widths = { a: 400, "ł": 350, ...Object.fromEntries(Array.from("®¯°±²³´µ", (c) => [c, 300])) };
  const { files } = look(await pdf(face() + "ała", { ...PAGE, assets: { "box.ttf": ttf({ widths }) } }));
  // Those two, the one for missing letters, and the place of the space.
  assert.equal(parts(files[0]).maxp.readUInt16BE(4), 4);
});

test("variable fonts that are damaged or made to take long", async () => {
  const html = face(";font-weight:100 900") + "<b>abdé</b> <span style='font-weight:900;font-size:30px'>abdé";
  const print = (more) => varied(html, { assets: { "box.ttf": ttf({ ...VARIABLE, more: { ...VARIABLE.more, ...more } }) } });
  for (const [tag, data] of Object.entries(VARIABLE.more)) {
    for (let at = 0; at < data.length; at++) {
      const bad = Buffer.from(data);
      bad[at] ^= at % 3 ? 0xff : 0x80;
      look(await print({ [tag]: bad }));
    }
    for (const cut of [0, 1, 7, 20, data.length >> 1, data.length - 1]) look(await print({ [tag]: data.subarray(0, cut) }));
  }
  const time = async (text, font) => {
    const start = performance.now();
    look(await varied(face(";font-weight:100 900") + "<b>" + text, { assets: { "box.ttf": ttf(font) } }));
    const took = performance.now() - start;
    assert.ok(took < 4000, `${took} ms`);
  };
  const axes = { wght: [100, 400, 900] };
  // A thousand lists of moves for a contour of 20000 points, of which the first one moves: each of the others looks for it.
  const shapes = { a: [Array.from({ length: 20000 }, (_, i) => [50 + (i % 2) * 300, i % 700])] };
  const moves = { a: Array.from({ length: 1000 }, () => ({ at: { wght: 1 }, by: { 0: [5, 5] } })) };
  await time("a", { widths: { a: 400 }, shapes, more: variations({ a: 400 }, { axes, moves }) });
  // Thousands of glyphs that are all the same outline of 60000 points, which takes 500 bytes.
  const outline = Buffer.concat([Buffer.from([0, 1, 0, 0, 0, 0, 0, 100, 0, 100, 0xea, 0x5f, 0, 0]), Buffer.alloc(480, Buffer.from([0x39, 249])), Buffer.alloc(2)]);
  const chars = Object.fromEntries(Array.from({ length: 4000 }, (_, i) => [String.fromCodePoint(0x4e00 + i), 500]));
  const loca = Buffer.alloc(4002 * 4);
  for (let g = 1; g < 4002; g += 2) loca.writeUInt32BE(outline.length, g * 4);
  await time(Object.keys(chars).join(""), { widths: chars, more: { ...variations(chars, { axes }), glyf: outline, loca } });
  // Kerning that says it depends on 65535 places on 64 axes, for 1296 pairs.
  const letters = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij");
  const pairs = Object.fromEntries(letters.flatMap((a) => letters.map((b) => [a + b, [-20, 1, 1]])));
  const widths = Object.fromEntries(letters.map((c) => [c, 500]));
  const many = { wght: [100, 400, 900], ...Object.fromEntries(Array.from({ length: 63 }, (_, i) => ["x" + (100 + i), [0, 0, 1]])) };
  const list = gdef(pairs, 64);
  list.writeUInt16BE(65535, 18 + 12 + 4 + 2 * 64 * 6 + 4);
  await time(Object.keys(pairs).join(""), { widths, more: { ...variations(widths, { axes: many }), GPOS: gpos(widths, pairs), GDEF: list } });
});

test("a minus and a left arrow that a face lacks come from the Symbol font", async () => {
  const bytes = await pdf(face() + "a−b←", { ...PAGE, assets: async () => ttf({ widths: { ...LATIN, "+": 600 } }) });
  assert.equal(read(bytes).pages[0].text.map((t) => t.s).join(""), "a−b←");
  // As wide as the plus of the face: 600 instead of Symbol's 549.
  assert.match(look(bytes).content, /\[<2D>-51\]TJ/);
});

test("letters a face lacks come from the next family of the list, or the standard font, and from no other that is there", async () => {
  const [low, other, sign] = [ttf({ widths: { x: 500, " ": 250 } }), ttf({ widths: { x: 600, o: 700 }, name: "Other" }), ttf({ widths: { "✪": 900, o: 800, n: 800 }, name: "Sign" })];
  const fonts = [{ family: "sans-serif", weight: 700, data: sign }];
  const names = async (family, options) => {
    const bytes = await pdf(`<style>@font-face{font-family:Low;src:url(l)}@font-face{font-family:Other;src:url(o)}</style><b>✪</b><i style="font-family:Other">x</i><p style="font-family:${family}">xon`, { tagged: false, assets: { l: low, o: other }, ...options });
    const { objs = objects(bytes) } = {};
    const name = (font) => { const id = objs.map((o) => new RegExp(`/${font} (\\d+) 0 R`).exec(o?.dict)?.[1]).find(Boolean); return /\/BaseFont\/(?:\w+\+)?([\w-]+)/.exec(objs[+id].dict)[1]; };
    return read(bytes).pages[0].text.slice(-3).map((t) => `${t.s} ${name(t.font)}`);
  };
  assert.deepEqual((await names("Low, Arial", { fonts })).slice(-2), ["x Box", "on Helvetica"]);
  assert.deepEqual(await names("Low, Other, Arial", { fonts }), ["x Box", "o Other", "n Helvetica"]);
  assert.deepEqual((await names("Low, serif", {})).slice(-2), ["x Box", "on Times-Roman"]);
});

test("letters a face lacks come from the standard font of the generic family", async () => {
  // Like a font for Chinese without Latin letters, or one part of a family split by unicode-range.
  const font = ttf({ widths: { "日": 1000, "本": 1000 }, wide: true });
  const bytes = await pdf(face().replace("font:100px/1 Box", "font:100px/1 Box,serif") + "日a本 b", { ...PAGE, assets: { "box.ttf": font }, onWarning: assert.fail });
  const { content } = look(bytes);
  assert.ok(objects(bytes).slice(1).some((o) => /\/BaseFont\/Times-Roman/.test(o.dict)));
  // The face's own glyphs, then the letter in Times, and so on; a box for a missing letter is never drawn.
  assert.match(content, /<0002>Tj\n\/F4 1600 Tf\n\(a\)Tj\n\/F33 1600 Tf\n<0003>Tj\n\/F4 1600 Tf\n\( b\)Tj/);
  const text = read(bytes).pages[0].text;
  assert.equal(text.map((t) => t.s).join(""), "日a本 b");
  // Measured as Times: a is 0.444 em wide, at 75 pt.
  assert.equal(Math.round(text[2].x - text[1].x), 33);
});

test("fonts given by the caller serve characters that no other font has", async () => {
  const spare = ttf({ widths: { "ł": 350, "ż": 450, "ć": 400, "ő": 500, "я": 550, a: 400 }, name: "Spare" });
  const fonts = [{ family: "Spare", data: spare }];
  const html = "<!doctype html><body style='font:20px serif'>";
  const bytes = await pdf(html + "Zażółć ő я", { ...PAGE, fonts, onWarning: assert.fail });
  const { fonts: dicts, maps } = look(bytes);
  // Only the characters that WinAnsi lacks come from it, and they copy as what they are.
  assert.deepEqual(dicts.map((f) => /\/Subtype\/(\w+)/.exec(f)[1]), ["Type0"]);
  for (const hex of ["0142", "0151", "044F"]) assert.match(maps[0], new RegExp(`<${hex}>endbfchar`));
  assert.equal(read(bytes).pages[0].text.map((t) => t.s).join(""), "Zażółć ő я");
  // Where nothing asks for it, it is not used, and a character no font has is still reported.
  assert.equal(look(await pdf(html + "Zazolc", { ...PAGE, fonts, onWarning: assert.fail })).fonts.length, 0);
  const seen = [];
  await pdf(html + "ł ש", { ...PAGE, fonts, onWarning: (w) => seen.push(w.code) });
  assert.deepEqual(seen, ["missing_glyph"]);
  // Inside bold text, letters from a regular fallback face are thickened, while a bold fallback is left alone.
  const boldOut = look(await pdf(html + "<b>ała</b>", { ...PAGE, fonts, onWarning: assert.fail })).content;
  assert.match(boldOut, /\(a\)Tj\n[\d.]+ w 2 Tr\n\/F33 \d+ Tf\n<0002>Tj\n0 Tr\n\/F5 \d+ Tf\n\(a\)Tj/);
  const boldSpare = look(await pdf(html + "<b>ała</b>", { ...PAGE, fonts: [{ family: "Spare", data: spare, weight: 700 }], onWarning: assert.fail })).content;
  assert.doesNotMatch(boldSpare, /2 Tr/);
});

test("a font list without a generic family falls back to Times, as Chromium does", async () => {
  const bytes = await pdf("<p style='font-family:NoSuchFont'>hello", { ...PAGE });
  assert.ok(objects(bytes).slice(1).some((o) => /\/BaseFont\/Times-Roman/.test(o.dict)));
  const cjk = ttf({ widths: { "日": 1000 }, wide: true });
  const mixed = await pdf(face() + "日a", { ...PAGE, assets: { "box.ttf": cjk }, onWarning: assert.fail });
  assert.ok(objects(mixed).slice(1).some((o) => /\/BaseFont\/Times-Roman/.test(o.dict)));
});

test("word-break: keep-all breaks between words and after punctuation only", async () => {
  const korean = "한국어 텍스트는 단어 단위로 줄바꿈하는 것이", japanese = "これは日本語です。改行は、句読点の後で起きます";
  const letters = [...new Set(korean + japanese)].filter((c) => c !== " ").sort();
  const asian = ttf({ widths: Object.fromEntries(letters.map((c) => [c, 1000])), wide: true });
  const lines = async (style, text) => {
    const bytes = await pdf(`${face()}<div style="font-size:14px;${style}">${text}`, { ...PAGE, assets: { "box.ttf": asian }, onWarning: assert.fail });
    const rows = {};
    for (const t of read(bytes).pages[0].text) rows[t.y] = (rows[t.y] ?? "") + t.s;
    return Object.values(rows).map((r) => r.trim());
  };
  // As in Chromium.
  assert.deepEqual(await lines("width:150px;word-break:keep-all", korean), ["한국어 텍스트는 단어", "단위로 줄바꿈하는 것이"]);
  assert.deepEqual(await lines("width:min-content;word-break:keep-all", korean), ["한국어", "텍스트는", "단어", "단위로", "줄바꿈하는", "것이"]);
  assert.deepEqual(await lines("width:50px;word-break:keep-all;overflow-wrap:break-word", korean), ["한국어", "텍스트", "는 단어", "단위로", "줄바꿈", "하는", "것이"]);
  assert.deepEqual(await lines("width:150px;word-break:keep-all", japanese), ["これは日本語です。", "改行は、", "句読点の後で起きます"]);
  assert.deepEqual(await lines("width:155px", korean), ["한국어 텍스트는 단어 단", "위로 줄바꿈하는 것이"]);
});

test("kerning from GPOS PairPos 1/2, ExtensionPos and kern format 0, with font-kerning and layout interactions", async () => {
  const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x & 0xffff, i * 2)); return b; };
  const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
  const chars = { " ": 250, A: 600, T: 600, V: 600, X: 500, a: 500, o: 500, v: 500, x: 500 };
  // Glyph ids sorted by code point: 1=' ', 2='A', 3='T', 4='V', 5='X', 6='a', 7='o', 8='v', 9='x'.
  const kern0 = Buffer.concat([u16(0, 1, 0, 26, 1, 2, 12, 1, 0), u16(2, 4, -120, 4, 2, -120)]);
  // GPOS wrapper around one lookup of type `type` with `subtable`.
  const gposOf = (type, subtable) => {
    const sl = Buffer.concat([u16(1), Buffer.from("latn"), u16(8), u16(4, 0, 0, 0xffff, 1, 0)]);
    const fl = Buffer.concat([u16(1), Buffer.from("kern"), u16(8), u16(0, 1, 0)]);
    const ll = Buffer.concat([u16(1, 4), u16(type, 0, 1, 8), subtable]);
    return Buffer.concat([u16(1, 0, 10, 10 + sl.length, 10 + sl.length + fl.length), sl, fl, ll]);
  };
  // PairPos format 1: A(2)+V(4)=-120, V(4)+A(2)=-120, T(3)+o(7)=-80.
  const cov1 = u16(1, 3, 2, 3, 4);
  const psA = u16(1, 4, -120), psT = u16(1, 7, -80), psV = u16(1, 2, -120);
  const p1Off = 16;
  const pair1 = Buffer.concat([u16(1, p1Off, 4, 0, 3, p1Off + cov1.length, p1Off + cov1.length + psA.length, p1Off + cov1.length + psA.length + psT.length), cov1, psA, psT, psV]);
  // The same with a second number for each pair, as variable fonts have: records are as long as those of a range of glyphs.
  const [longA, longT, longV] = [u16(2, 3, -10, 0, 4, -120, 0), u16(1, 7, -80, 0), u16(1, 2, -120, 0)];
  const pair1b = Buffer.concat([u16(1, p1Off, 0x44, 0, 3, p1Off + cov1.length, p1Off + cov1.length + 14, p1Off + cov1.length + 22), cov1, longA, longT, longV]);
  // PairPos format 2: class1 {A,V}=1, class2 {A,V}=1 -> -120.
  const cov2 = u16(1, 2, 2, 4);
  const cd = u16(1, 2, 3, 1, 0, 1);
  const pair2 = Buffer.concat([u16(2, 24, 4, 0, 24 + cov2.length, 24 + cov2.length, 2, 2, 0, 0, 0, -120), cov2, cd]);
  // ExtensionPos (type 9) wrapping PairPos format 1.
  const ext = Buffer.concat([u16(1, 2), u32(8), pair1]);

  for (const [label, more] of [
    ["kern0", { kern: kern0 }],
    ["GPOS PairPos 1", { GPOS: gposOf(2, pair1) }],
    ["GPOS PairPos 1 with two numbers", { GPOS: gposOf(2, pair1b) }],
    ["GPOS PairPos 2", { GPOS: gposOf(2, pair2) }],
    ["GPOS ExtensionPos", { GPOS: gposOf(9, ext) }],
  ]) {
    const font = ttf({ widths: chars, more });
    const bytes = await pdf(face() + "AVA x", { ...PAGE, assets: { "box.ttf": font }, onWarning: assert.fail });
    const { content } = look(bytes);
    assert.match(content, /\[\(A\)120\(V\)120\(A x\)\]TJ\n/, label);
    // AVA width = 3*600 - 2*120 = 1560 fu = 156 px = 117 pt; plus space 250 fu = 18.75 pt -> x starts at 135.75 pt.
    const t = read(bytes).pages[0].text[0];
    assert.equal(t.s, "AVA x", label);
    assert.ok(Math.abs(t.chars.at(-1).x - 135.75) < 0.5, `${label}: x at ${t.chars.at(-1).x}`);
  }

  // font-kerning: none disables kerning; nested normal turns it back on.
  const font = ttf({ widths: chars, more: { GPOS: gposOf(2, pair1) } });
  const off = await pdf(face() + '<div style="font-kerning:none">AVA x<span style="font-kerning:normal"> AVA x</span></div>', { ...PAGE, assets: { "box.ttf": font }, onWarning: assert.fail });
  const offC = look(off).content;
  assert.match(offC, /\(AVA x\)Tj\n/);
  assert.match(offC, /\[\(A\)120\(V\)120\(A x\)\]TJ\n/);

  // text-transform: uppercase, letter-spacing, break-all, ellipsis, outline and no mid-word break at kern escapes.
  const combo = await pdf(
    face() +
      '<h1 style="font:100px/1 Box;margin:0">AVA</h1>' +
      '<div style="text-transform:uppercase">ava x</div>' +
      '<div style="letter-spacing:10px">AVA x</div>' +
      '<div style="width:170px">a AVA</div>' +
      '<div style="width:110px;word-break:break-all">AVAVA</div>' +
      '<div style="width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">AVAVA</div>',
    { ...PAGE, height: 900, outline: true, assets: { "box.ttf": font }, onWarning: assert.fail },
  );
  const lines = read(combo).pages[0].text;
  // Uppercased "ava" kerns just like "AVA": "x" is at 135.75 pt.
  assert.ok(Math.abs(lines[1].chars.at(-1).x - 135.75) < 0.5, `uppercase x at ${lines[1].chars.at(-1).x}`);
  // letter-spacing: 10px adds 30px (22.5pt) for the 3 chars of "AVA" + 10px (7.5pt) for space -> x at 135.75 + 30 = 165.75 pt.
  assert.ok(Math.abs(lines[2].chars.at(-1).x - 165.75) < 0.5, `letter-spacing x at ${lines[2].chars.at(-1).x}`);
  // "a AVA" in 170px: "AVA" (156px) moves as one whole word to the next line, never splitting between A and V.
  const aIdx = lines.findIndex((t) => t.s === "a");
  assert.equal(lines[aIdx + 1].s, "AVA");
  assert.ok(lines[aIdx + 1].y < lines[aIdx].y);
  // Outline title keeps plain UTF-16 "AVA" with no kern escapes.
  const outDict = objects(combo).slice(1).find((o) => /\/Title<FEFF/.test(o.dict));
  assert.match(outDict.dict, /\/Title<FEFF004100560041>/);

  // Damaged GPOS / kern tables do not trap or hang.
  for (const more of [{ GPOS: Buffer.alloc(64, 0xff) }, { kern: Buffer.from([0, 0, 0, 1, 0, 0, 0, 20, 0, 1, 0xff, 0xff, 0, 0, 0, 0, 0, 0]) }]) {
    const bad = ttf({ widths: chars, more });
    assert.equal(read(await pdf(face() + "AVA", { ...PAGE, assets: { "box.ttf": bad }, onWarning: assert.fail })).pages[0].text[0].s, "AVA");
  }
  // Synthetic bold on kerned/escaped text separates Td from the stroke width operator.
  const boldKern = await pdf(face() + "<b>AVA</b>", { ...PAGE, assets: { "box.ttf": font }, onWarning: assert.fail });
  assert.match(look(boldKern).content, /Td\n[\d.]+ w 2 Tr\n\[\(A\)120\(V\)120\(A\)\]TJ\n0 Tr\n/);
  assert.equal(read(boldKern).pages[0].text[0].s, "AVA");
  // WinAnsi bytes >= 152 (accented letters, nbsp) in a kerned font must not trap on CLS[].
  const accented = ttf({ widths: { ...chars, "\u00a0": 250, "é": 500, "ó": 500 }, more: { GPOS: gposOf(2, pair1) } });
  const accOut = await pdf(face() + "AVé&nbsp;AVó", { ...PAGE, assets: { "box.ttf": accented }, onWarning: assert.fail });
  assert.equal(read(accOut).pages[0].text.map((t) => t.s).join(""), "AVé\u00a0AVó");
});

/** What the CFF font in the PDF `bytes` draws. */
const drawn = (bytes) => drawings(Buffer.from(objects(bytes).find((o) => /\/Subtype\/OpenType/.test(o?.dict ?? "")).data));
const OTF = { " ": 250, a: 400, b: 600, z: 500, "€": 450, "ł": 350, "Ω": 700 };
const boxed = (w, h, by = w - 100) => `${w} 50 0 rmoveto ${by} ${h} hlineto ${-by} hlineto endchar`;
const inOtf = (text, options, weight = 400) => pdf(`<style>@font-face{font-family:F;src:url(f.otf);font-weight:100 900}body{font:${weight} 20px F}</style>${text}`,
  { ...PAGE, assets: { "f.otf": otf({ widths: OTF, ...options }) }, onWarning: assert.fail });

test("fonts with CFF outlines: only the glyphs in use, in one piece, under the names that WinAnsi goes by", async () => {
  for (const cid of [false, true]) {
    const bytes = await inOtf("a ł €Ω a", { cid });
    // The missing one, the space for text in two bytes, then those, then the plain ones in the order of their codes.
    assert.deepEqual(drawn(bytes), [[0, 500, 0], [0, 250, 1], [0, 350, 1], [0, 700, 0], [1, 250, 1], [66, 400, 0], [391, 450, 1]].map(([sid, w, odd]) => ({ sid, path: boxed(w, cid && odd ? 350 : 700) })));
    const objs = objects(bytes).slice(1).map((o) => o.dict);
    assert.ok(objs.some((o) => /\/Subtype\/Type1\//.test(o)));
    assert.ok(objs.some((o) => /\/Subtype\/CIDFontType0\//.test(o) && /\/W\[1\[250 350 700 ?\]\]/.test(o)));
    assert.equal(read(bytes).pages[0].text.map((t) => t.s).join(""), "a ł €Ω a");
  }
});

test("variable fonts with CFF2 outlines are embedded as they are at their weight", async () => {
  // Glyphs with an odd number also get narrower on the way down, and all follow the widths for that.
  for (const [weight, w, even, odd] of [[400, 0, 0, 0], [900, 100, 100, 100], [650, 50, 50, 50], [100, -50, 0, -50], [250, -25, 0, -25]]) {
    const bytes = await inOtf("abz", { cff2: true }, weight);
    assert.deepEqual(drawn(bytes).slice(2), [boxed(400 + w, 700, 300 + even), boxed(600 + w, 700, 500 + odd), boxed(500 + w, 700, 400 + even)].map((path, i) => ({ sid: [66, 67, 91][i], path })), `weight ${weight}`);
    const [a, b, z] = read(bytes).pages[0].text;
    assert.deepEqual([a.s + (b?.s ?? "") + (z?.s ?? "")], ["abz"]);
  }
  // Moves that add up to more than fits into the numbers of the engine leave the widest letter there is.
  const u16 = (...v) => Buffer.from(v.flatMap((x) => [x >> 8 & 255, x & 255])), u32 = (...v) => u16(...v.flatMap((x) => [x >>> 16, x & 65535]));
  const [n, all] = [80, (f) => Array.from({ length: 80 }, (_, i) => f(i))];
  const regions = Buffer.concat([u16(1, n), ...all(() => u16(0, 0x4000, 0x4000))]);
  const wide = Buffer.concat([u16(1, 0), u32(20, 0, 0, 0), u16(1), u32(12), u16(1), u32(12 + regions.length), regions, u16(2, n, n, ...all((i) => i), ...all(() => 32767), ...all(() => 32767))]);
  assert.match(objects(await inOtf("a", { cff2: true, more: { HVAR: wide } }, 900)).map((o) => o?.dict).join(), /\/Widths\[32767 /);
  // Without the table for widths they stay.
  const more = { HVAR: Buffer.alloc(0) };
  assert.deepEqual(drawn(await inOtf("a", { cff2: true, more }, 900))[2], { sid: 66, path: boxed(400, 700, 400) });
});

test("charstrings: hints go, long lines and curves are split, and broken ones end", async () => {
  const path = async (...b) => drawn(await inOtf("a", { inks: { a: b.flat() } }))[2].path;
  const ones = (n) => Array(n).fill(140);
  const words = (n) => Array(n).fill(1).join(" ");
  // The width in front of each kind of move, of stems and of the end.
  assert.equal(await path(150, 140, 22, 140, 141, 142, 8, 14), "400 1 hmoveto 1 2 3 rrcurveto endchar");
  assert.equal(await path(150, 140, 4, 14), "400 1 vmoveto endchar");
  assert.equal(await path(150, 14), "400 endchar");
  // Nine stems need two bytes of mask; those before the mask have no operator of their own.
  assert.equal(await path(150, ones(4), 18, ones(14), 19, 21, 21, 140, 22, ones(4), 20, 22, 22, 141, 4, 14), "400 1 hmoveto 2 vmoveto endchar");
  assert.equal(await path(140, 22, ones(7), 12, 34, 14), "400 1 hmoveto 1 1 1 1 1 1 1 hflex endchar");
  // Readers of CFF take 48 numbers at a time, and an operator that goes on in turns has to go on in the same direction.
  assert.equal(await path(140, 22, ones(60), 5, 14), `400 1 hmoveto ${words(24)} rlineto ${words(36)} rlineto endchar`);
  assert.equal(await path(140, 22, ones(50), 24, 14), `400 1 hmoveto ${words(24)} rrcurveto ${words(26)} rcurveline endchar`);
  assert.equal(await path(140, 22, ones(50), 25, 14), `400 1 hmoveto ${words(24)} rlineto ${words(26)} rlinecurve endchar`);
  assert.equal(await path(140, 22, ones(53), 27, 14), `400 1 hmoveto ${words(25)} hhcurveto ${words(28)} hhcurveto endchar`);
  assert.equal(await path(140, 22, ones(49), 31, 14), `400 1 hmoveto ${words(24)} hvcurveto ${words(25)} hvcurveto endchar`);
  // A subroutine that isn't there, numbers without an operator, and nothing at all.
  assert.equal(await path(140, 22, 239, 10, 14), "400 1 hmoveto endchar");
  assert.equal(await path(140, 22, 140), "400 1 hmoveto endchar");
  assert.equal(await path(), "400 endchar");
});

test("damaged CFF is refused cleanly", async () => {
  const font = otf({ widths: OTF });
  const twisted = otf({ widths: OTF, cff2: true });
  twisted[twisted.indexOf(Buffer.from([2, 0, 5]))] = 3;
  for (const bad of [font.subarray(0, 200), twisted]) {
    const seen = [];
    await pdf(face().replace("box.ttf", "box.otf") + "a", { ...PAGE, assets: { "box.otf": bad }, onWarning: (w) => seen.push(w.code) });
    assert.deepEqual(seen, ["bad_font"]);
  }
});

test("unicode-range loads only the font files the document needs and restricts each face to its range", async () => {
  // Google Fonts Inter-style subsets across two weights (400 and 700).
  const subsets = [
    ["cyrillic-ext", "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F", { "₴": 600, "Ґ": 600 }],
    ["cyrillic", "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116", { "Ж": 700, "я": 500 }],
    ["greek-ext", "U+1F00-1FFF", { "ἀ": 500 }],
    ["greek", "U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF", { "Ω": 700 }],
    ["vietnamese", "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303, U+0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB", { "₫": 600 }],
    ["latin-ext", "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF", { "ł": 350, "ż": 450, "ć": 450, "ó": 500, "ą": 500 }],
    ["latin", "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD", { ...LATIN, "—": 800, H: 600, l: 250, o: 500, w: 700, r: 350, d: 550, z: 450 }],
  ];
  const files = {};
  let css = "";
  for (const w of [400, 700]) {
    for (const [name, range, widths] of subsets) {
      files[`inter-${w}-${name}.ttf`] = ttf({ widths });
      css += `@font-face{font-family:Inter;font-weight:${w};src:url(inter-${w}-${name}.ttf);unicode-range:${range}}`;
    }
  }
  const run = async (body) => {
    const asked = [];
    const bytes = await pdf(`<style>${css}body{margin:0;font:20px/1 Inter}b{font-weight:700}</style>${body}`, {
      ...PAGE, tagged: false, onWarning: assert.fail,
      assets: (url) => { asked.push(url); return files[url]; },
    });
    return { asked, text: read(bytes).pages[0].text.map((t) => t.s).join("") };
  };

  // English text with em-dash and euro loads only 1 file per used weight (not latin-ext, vietnamese, or cyrillic-ext).
  const en = await run("<p>Hello — €10</p><p><b>Hello</b></p>");
  assert.deepEqual(en.asked.sort(), ["inter-400-latin.ttf", "inter-700-latin.ttf"]);
  assert.equal(en.text, "Hello — €10Hello");

  // Adding a Polish word loads latin + latin-ext (2 files for weight 400).
  const pl = await run("<p>Hello zażółć</p>");
  assert.deepEqual(pl.asked.sort(), ["inter-400-latin-ext.ttf", "inter-400-latin.ttf"]);
  assert.equal(pl.text, "Hello zażółć");

  // HTML character references and CSS content escapes trigger the matching subset.
  const ent = await run('<style>.m::before{content:"\\0142"}</style><p class=m>a&#937;</p>');
  assert.deepEqual(ent.asked.sort(), ["inter-400-greek.ttf", "inter-400-latin-ext.ttf", "inter-400-latin.ttf"]);
  assert.equal(ent.text, "łaΩ");

  // Wildcard range (U+4??) and fallback when no subset matches (keeps the first for line metrics).
  const cyr = await pdf(`<style>@font-face{font-family:W;src:url(c.ttf);unicode-range:U+4??}@font-face{font-family:W;src:url(l.ttf);unicode-range:U+00-7F}body{font:20px/1 W}</style><p>Ж</p>`, {
    ...PAGE, tagged: false, onWarning: assert.fail,
    assets: (url) => { assert.equal(url, "c.ttf"); return ttf({ widths: { "Ж": 700 } }); },
  });
  assert.equal(read(cyr).pages[0].text[0].s, "Ж");

  const emptyAsk = [];
  await pdf(`<style>@font-face{font-family:E;src:url(a.ttf);unicode-range:U+0400-04FF}@font-face{font-family:E;src:url(b.ttf);unicode-range:U+0370-03FF}body{font:20px/1 E}</style><p></p>`, {
    ...PAGE, tagged: false, onWarning: assert.fail,
    assets: (url) => { emptyAsk.push(url); return ttf({ widths: { "Ж": 700 } }); },
  });
  assert.deepEqual(emptyAsk, ["a.ttf"]);

  // A face whose file contains both 'a' and 'b' but whose unicode-range allows only 'a' must not supply 'b'.
  const narrow = ttf({ widths: { " ": 250, a: 200, b: 200, x: 500 } });
  const wide = ttf({ widths: { " ": 250, a: 800, b: 800, x: 500 } });
  const split = await pdf(
    `<style>@font-face{font-family:S;src:url(n.ttf);unicode-range:U+0061,U+0078}@font-face{font-family:S;src:url(w.ttf);unicode-range:U+0062}body{margin:0;font:100px/1 S}</style>abx`,
    { ...PAGE, tagged: false, assets: { "n.ttf": narrow, "w.ttf": wide }, onWarning: assert.fail },
  );
  const words = read(split).pages[0].text;
  assert.equal(words.map((t) => t.s).join(""), "abx");
  // 'a' has width 200 (15pt), 'b' has width 800 (60pt), so 'x' starts at 75pt (not 30pt or 120pt).
  const xPos = words.find((t) => t.s.includes("x")).x;
  assert.ok(Math.abs(xPos - 75) < 1, `expected 'x' at ~75pt (15pt + 60pt), got ${xPos}`);

  // Invalid unicode-range is ignored, so the face covers all characters.
  const invAsk = [];
  const inv = await pdf(`<style>@font-face{font-family:I;src:url(i.ttf);unicode-range:U+00FF-0000}body{font:20px/1 I}</style><p>a</p>`, {
    ...PAGE, tagged: false, onWarning: assert.fail,
    assets: (url) => { invAsk.push(url); return ttf({ widths: { a: 500 } }); },
  });
  assert.deepEqual(invAsk, ["i.ttf"]);
  assert.equal(read(inv).pages[0].text[0].s, "a");
});

test("WOFF 2 falls back to dynamic node:zlib when DecompressionStream and getBuiltinModule are absent", async () => {
  const { unwoff2 } = await import("../js/woff2.js");
  const font = woff2({ widths: { a: 500 } });
  const savedStream = globalThis.DecompressionStream;
  const savedBuiltin = process.getBuiltinModule;
  globalThis.DecompressionStream = class { constructor() { throw new Error("no brotli"); } };
  process.getBuiltinModule = undefined;
  try {
    const ttfBytes = await unwoff2(font, { left: 1 << 20 });
    assert.equal(new DataView(ttfBytes.buffer, ttfBytes.byteOffset).getUint32(0), 0x00010000);
  } finally {
    globalThis.DecompressionStream = savedStream;
    process.getBuiltinModule = savedBuiltin;
  }
});

test("variable font variant hash never collides with unloaded face 0", async () => {
  const chars = { " ": 250, a: 500 };
  const vf = ttf({ widths: chars, more: variations(chars, { axes: { wght: [0, 0, 16384] }, moves: { a: [{ at: { wght: 1 }, by: { 5: [200, 0] } }] } }) });
  // Face 0 is unloaded (feats=0, upem=0); face 1 (k=1) at axis coord y=1 previously hashed (1 ^ 1) * C = 0.
  const out = await pdf(
    `<style>@font-face{src:url(unused.ttf)}@font-face{font-family:V;src:url(v.ttf);font-weight:1 1000}body{font:20px/1 V;font-weight:1}</style>a`,
    { ...PAGE, tagged: false, assets: { "v.ttf": vf }, onWarning: assert.fail },
  );
  assert.equal(read(out).pages[0].text[0].s, "a");
});

test("generated text that no font has, and an <svg> before it", async () => {
  const out = await pdf(`<style>*{font-family:F}:after{content:"}"}</style><svg></svg>`, { ...PAGE, tagged: false, fonts: [{ family: "F", data: ttf({ widths: { a: 500 } }) }] });
  assert.deepEqual(read(out).pages[0].text.map((t) => t.s), ["}", "}"]);
});
