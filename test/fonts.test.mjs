import assert from "node:assert/strict";
import { test } from "node:test";
import { launch, pdf } from "../js/mod.js";
import zlib from "node:zlib";
import { points, ttf, woff, woff2 } from "./font.mjs";
import { unwoff2 } from "../js/woff2.js";
import { objects, read } from "./read.mjs";

const PAGE = { width: 400, height: 400, metadata: { creationDate: null } };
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
    return [hmtx.readUInt16BE(g * 4), data.length && data.readInt16BE(0) > 0 ? points(data) : data.length];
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
  // A variable font draws its default instance, so it is thickened when that is lighter than bold.
  const variable = (weight) => ttf({ widths: LATIN, more: { fvar: Buffer.alloc(16), "OS/2": Buffer.from([0, 4, 0, 0, weight >> 8, weight & 255]) } });
  const ranged = face(";font-weight:100 900");
  for (const [weight, thick] of [[400, true], [700, false]]) {
    const bytes = await pdf(ranged + "<b>ab", { ...PAGE, assets: { "box.ttf": variable(weight) } });
    assert.equal(/2 Tr/.test(look(bytes).content), thick);
  }
  assert.doesNotMatch(look(await pdf(ranged + "<b>ab", { ...PAGE, assets: { "box.ttf": font } })).content, /2 Tr/);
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
