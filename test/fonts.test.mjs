import assert from "node:assert/strict";
import { test } from "node:test";
import { launch, pdf } from "../js/mod.js";
import { ttf, woff } from "./font.mjs";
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
