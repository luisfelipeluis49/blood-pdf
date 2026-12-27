// Glyphs that a font paints with gradients, transforms and mixtures (version 1 of `COLR`), or that are pictures (`CBDT`).
import assert from "node:assert/strict";
import { test } from "node:test";
import zlib from "node:zlib";
import { pdf } from "../js/mod.js";
import { paints, pictures, ttf, variations } from "./font.mjs";
import { objects, read } from "./read.mjs";

const palette = [[255, 0, 0, 255], [0, 0, 255, 255], [0, 128, 0, 128], [0, 0, 0, 0]];
const [RED, BLUE, HALF, CLEAR, TEXT] = [0, 1, 2, 3, 65535];
const widths = { a: 500, b: 700, c: 600, d: 900, " ": 250 };

/** What draws the first glyph: its content with groups in braces, and patterns as [kind, coordinates, colours at the ends, place]. */
async function drawn(paint, { css = "", text = "a", moves, axes, map, flat, more = {} } = {}) {
  const e = ttf({ widths, more: { ...paints(widths, { a: paint, d: [10, [2, BLUE, 1], "d"] }, palette, { moves, axes, map, flat }), ...more } });
  const file = await pdf(`<!doctype html><style>@font-face{font-family:E;src:url(e);font-weight:1 999}p{font:100px/1 E;margin:0;color:#0f0;${css}}</style><p>${text}`, { tagged: false, assets: { e }, onWarning: (w) => assert.fail(JSON.stringify(w)) });
  const objs = objects(file);
  const all = objs.map((o) => o?.dict ?? "").join("\n");
  const find = (name) => objs[+new RegExp(`/${name} (\\d+) 0 R`).exec(all)[1]];
  // What a mask lets through: `M0{...}` where that is opaque, `M0-{...}` where it is not.
  const mask = (name) => {
    const own = new RegExp(`/${name} (\\d+) 0 R`).exec(all);
    const [, g, how] = /\/G (\d+) 0 R(.*?)>>/.exec(own ? objs[+own[1]].dict : all.slice(all.indexOf(`/${name}<<`)));
    return `${name}${how ? "-" : ""}{${open(objs[+g])}}`;
  };
  const open = (o) => Buffer.from(o.data).toString("latin1").replace(/\/(C\d+) Do/g, (_, n) => `{${open(find(n))}}`)
    .replace(/\/(M\d+) gs/g, (_, n) => mask(n)).replace(/\/(P\d+) scn/g, (_, n) => {
      const d = find(n).dict;
      const nums = (r) => (r.exec(d)?.[1] ?? "").trim().split(/\s+/).map((v) => +(+v).toFixed(2)).join(" ");
      return `[${/ShadingType (\d)/.exec(d)[1]}; ${nums(/Coords\[([^\]]*)/)}; ${[...d.matchAll(/C[01]\[([^\]]*)/g)].map((m) => m[1].trim()).join(", ")}; ${nums(/Matrix\[([^\]]*)/)}]`;
    });
  const chars = read(file).pages[0].text.flatMap((t) => t.chars ?? []);
  // Without the group around it all, which has the opacity of the text.
  return { chars, file, show: open({ data: Buffer.from(chars[0].proc) }).replace(/\s+/g, " ").replace(/\.0+(?= )/g, "") };
}

const LINE = [0, [0, RED, 1], [1, BLUE, 1]];
const letter = (colour, c = "b") => [10, [2, colour, 1], c];
/** The glyph `cid` (2 for `b`, 3 for `c`) in a colour or pattern, as `show` has it. */
const glyph = (cid, first = true) => `${first ? "/F33 1000 Tf " : ""}BT <000${cid}>Tj ET`;
const inside = async (paint, options) => /^500 0 d0 \/A255 gs \{(.*?) ?\} *$/.exec((await drawn(paint, options)).show)[1];

test("a glyph with paints is text of its own width in one colour or many", async () => {
  const { chars } = await drawn(letter(RED), { text: "aad ab a<b style='color:red'>a</b><b style='font-size:20px'>a</b>" });
  assert.deepEqual(chars.map(({ c, w }) => [c, w]), [["a", 37.5], ["a", 37.5], ["d", 67.5], [" ", 18.75], ["a", 37.5], ["b", 52.5], [" ", 18.75], ["a", 37.5], ["a", 37.5], ["a", 7.5]]);
  assert.equal(await inside(letter(RED)), `/A255 gs 1 0 0 rg ${glyph(2)}`);
  assert.equal(await inside(letter(TEXT)), `/A255 gs 0 1 0 rg ${glyph(2)}`);
  // The opacity of the colour and that of the paint.
  assert.equal(await inside([10, [2, HALF, 0.5], "b"]), `/A64 gs 0 .502 0 rg ${glyph(2)}`);
  assert.equal(await inside([1, letter(RED), [10, [2, TEXT, 0.5], "c"]]), `/A255 gs 1 0 0 rg ${glyph(2)} /A128 gs 0 1 0 rg ${glyph(3, false)}`);
  // Half transparent text is so as a whole, in a font with layers too.
  assert.match((await drawn(letter(RED), { css: "color:#00ff0080" })).show, /^500 0 d0 \/A128 gs \{\/A255 gs 1 0 0 rg/);
  assert.match((await drawn(letter(RED), { text: "b", flat: { b: [["b", 0], ["c", 1]] } })).show, /^700 0 d0 \/A255 gs 1 0 0 rg .*<0002>Tj ET 0 0 1 rg BT <0003>Tj ET $/);
});

test("gradients of glyphs are patterns, and those that fade have a mask", async () => {
  const pattern = async (paint, options) => (await inside(paint, options)).replace(/^q \/A255 gs \/Pattern cs (.*) \/F33 1000 Tf BT <0002>Tj ET Q$/, "$1");
  assert.equal(await pattern([10, [4, LINE, 0, 0, 100, 0, 0, 100], "b"]), "[2; 0 0 1 0; 1 0 0, 0 0 1; 100 0 0 100 0 0]");
  // The third point turns the lines of one colour.
  assert.equal(await pattern([10, [4, LINE, 0, 0, 100, 0, 100, 100], "b"]), "[2; 0 0 1 0; 1 0 0, 0 0 1; 50 -50 50 50 0 0]");
  assert.equal(await pattern([10, [6, LINE, 50, 60, 10, 70, 60, 40], "b"]), "[3; 0 0 0 0.67 0 1; 1 0 0, 1 0 0, 1 0 0, 0 0 1; 40 0 0 40 43.33 60]");
  // Stops in any order, and what moves only the gradient.
  assert.equal(await pattern([10, [14, [4, [0, [1, BLUE, 1], [0, RED, 1]], 0, 0, 100, 0, 0, 100], 30, 40], "b"]), "[2; 0 0 1 0; 1 0 0, 0 0 1; 100 0 0 100 30 40]");
  assert.equal(await pattern([10, [4, LINE, 0, 0, 100, 0, 0, 100], "b"], { css: "filter:grayscale(1)" }), "[2; 0 0 1 0; .212 .212 .212, .071 .071 .071; 100 0 0 100 0 0]");
  assert.match(await pattern([10, [4, [2, ...LINE.slice(1)], 0, 0, 100, 0, 0, 100], "b"]), /(1 0 0, 0 0 1, 0 0 1, 1 0 0, ){30}/);
  assert.equal(await inside([10, [4, [0, [0, CLEAR, 1], [1, BLUE, 1]], 0, 0, 100, 0, 0, 100], "b"]),
    `q M0{/Pattern cs [2; 0 0 1 0; 0 0 0, 1 1 1; 100 0 0 100 0 0] -99999 -99999 199999 199999 re f } /A255 gs {q /A255 gs /Pattern cs [2; 0 0 1 0; 0 0 1, 0 0 1; 100 0 0 100 0 0] ${glyph(2)} Q } Q`);
  assert.equal(await inside([10, [8, LINE, 50, 60, -1, 1], "b"]), "q /F33 1000 Tf BT 7 Tr<0002>Tj ET 0 Tr q 0 1 1 0 50 60 cm /A255 gs /S0 Do Q Q");
  // A shape in a shape is where both are.
  assert.equal(await inside([10, letter(RED, "c"), "b"]), `q /F33 1000 Tf BT 7 Tr<0002>Tj ET 0 Tr /A255 gs 1 0 0 rg ${glyph(3, false)} Q`);
});

test("paints move, and take others along", async () => {
  const place = async (paint) => (await inside(paint)).split(" /A255")[0];
  assert.equal(await place([12, letter(RED), [2, 0, 0, 3, 4, 5]]), "q 2 0 0 3 4 5 cm");
  assert.equal(await place([14, letter(RED), 30, -40]), "q 1 0 0 1 30 -40 cm");
  assert.equal(await place([16, letter(RED), 0.5, -1]), "q 0.500000 0 0 -1 0 0 cm");
  assert.equal(await place([18, letter(RED), 0.5, 0.5, 100, 200]), "q 0.500000 0 0 0.500000 50 100 cm");
  assert.equal(await place([20, letter(RED), 0.5]), "q 0.500000 0 0 0.500000 0 0 cm");
  assert.equal(await place([22, letter(RED), 0.5, 100, 200]), "q 0.500000 0 0 0.500000 50 100 cm");
  assert.equal(await place([24, letter(RED), 0.5]), "q 0 1 -1 0 0 0 cm");
  assert.equal(await place([26, letter(RED), 0.5, 100, 0]), "q 0 1 -1 0 100 -100 cm");
  assert.equal(await place([28, letter(RED), 0.25, 0]), "q 1 0 -1 1 0 0 cm");
  assert.equal(await place([30, letter(RED), 0, 0.25, 100, 0]), "q 1 1 0 1 0 -100 cm");
  assert.equal(await inside([14, [11, "d"], 5, 6]), "q 1 0 0 1 5 6 cm /A255 gs 0 0 1 rg /F33 1000 Tf BT <0002>Tj ET Q");
});

test("two paints mix in all ways", async () => {
  const [red, blue] = [`/A255 gs 1 0 0 rg `, `/A255 gs 0 0 1 rg `];
  const mixed = (mode) => inside([32, letter(RED), mode, letter(BLUE, "c")]);
  assert.equal(await mixed(0), "");
  assert.equal(await mixed(1), `q ${red}${glyph(2)} Q`);
  assert.equal(await mixed(3), `q ${blue}${glyph(2)} Q q ${red}/F33 1000 Tf BT <0003>Tj ET Q`);
  assert.equal(await mixed(5), `q M0{${blue}${glyph(2)} } /A255 gs {${red}${glyph(3)} } Q`);
  assert.equal(await mixed(7), `q M0-{${blue}${glyph(2)} } /A255 gs {${red}${glyph(3)} } Q`);
  assert.equal(await mixed(11), `q M0-{${red}${glyph(2)} } /A255 gs {${blue}${glyph(3)} } Q q M1-{${blue}${glyph(3)} } /A255 gs {${red}${glyph(2)} } Q`);
  // `Multiply`, and the first and last of the others.
  for (const [mode, name] of [[23, "Multiply"], [13, "Screen"], [22, "Exclusion"], [27, "Luminosity"]]) {
    const { file, show } = await drawn([32, letter(RED), mode, letter(BLUE, "c")]);
    const n = /\/B(\d+) gs \{\/A255 gs 1 0 0 rg/.exec(show)[1];
    assert.ok(Buffer.from(objects(file).map((o) => o?.dict ?? "").join()).includes(`/B${n}<</BM/${name}>>`), name);
  }
});

test("paints follow the axes of a variable font", async () => {
  const more = variations(widths, { axes: { wght: [100, 400, 900] } });
  const at = (weight, paint, map) => inside(paint, { css: `font-weight:${weight}`, more, map, moves: { 0: [0, 0, 0], 1: [0, 200, 40], 2: [0, -8192, 0] } });
  const paint = [15, [10, [3, RED, 1, 2], "b"], 30, 40, 0];
  assert.match(await at(400, paint), /^q 1 0 0 1 30 40 cm \/A255 gs/);
  assert.match(await at(650, paint), /^q 1 0 0 1 30 140 cm \/A191 gs/);
  assert.match(await at(900, paint), /^q 1 0 0 1 30 240 cm \/A128 gs/);
  // A list says which row is whose, and the last one stands for those behind it.
  assert.match(await at(900, paint, [1, 0]), /^q 1 0 0 1 230 40 cm \/A255 gs/);
  assert.match(await at(900, [13, letter(RED), [1, 0, 0, 1, 0, 0, 1]]), /^q 1\.003052 -0\.125000 0 1 0 0 cm/);
  assert.match(await at(900, [10, [5, [0, [0, RED, 1, 2], [1, BLUE, 1, 0xffffffff]], 0, 0, 100, 0, 0, 100, 0xffffffff], "b"]), /\[2; -0\.5 0 1 0; 1 0 0, 0 0 1; 100 0 0 100 0 0\]/);
});

test("paints that never end, and damaged ones, are harmless", async () => {
  // A glyph in itself, and layers that take twice as long at every step.
  assert.ok((await drawn([1, [11, "a"], [11, "a"], letter(RED)])).file.length < 1000000);
  let deep = letter(RED);
  for (let i = 0; i < 100; i++) deep = [14, deep, 1, 0];
  assert.ok((await drawn(deep)).chars.length);
  // Gradients of no length or size, and colours that the palette doesn't have.
  for (const paint of [[4, LINE, 0, 0, 0, 0, 0, 0], [4, [1, [0.5, RED, 1], [0.5, BLUE, 0]], 0, 0, 100, 0, 0, 100], [6, LINE, 0, 0, 0, 0, 0, 0], [6, [2, ...LINE.slice(1)], 0, 0, 65535, 9, 9, 65535], [8, [1, ...LINE.slice(1)], 0, 0, 0, 0], [4, [0], 0, 0, 1, 0, 0, 1], [2, 999, 1]]) {
    assert.ok((await drawn([10, paint, "b"])).file.length, JSON.stringify(paint));
  }
});

/** A PNG file of `w` by `h` equal pixels, with their opacity. */
const chunk = (type, data) => {
  const b = Buffer.concat([Buffer.alloc(4), Buffer.from(type), data, Buffer.alloc(4)]);
  b.writeUInt32BE(data.length);
  b.writeUInt32BE(zlib.crc32(b.subarray(4, -4)), b.length - 4);
  return b;
};
const png = (w, h, color) => Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", Buffer.from([0, 0, 0, w, 0, 0, 0, h, 8, 6, 0, 0, 0])),
  chunk("IDAT", zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => Buffer.from([0, ...Array.from({ length: w }, () => color).flat()]))))), chunk("IEND", Buffer.alloc(0))]);

test("glyphs that are pictures, in a font without outlines", async () => {
  const chars = { "✪": 1200, "✫": 1200, "✬": 1200, "✮": 1200, " ": 300 };
  const files = { "✪": png(4, 4, [255, 0, 0, 255]), "✫": png(4, 4, [0, 0, 255, 128]), "✮": png(2, 2, [0, 0, 0, 0]) };
  for (const long of [false, true]) {
    const e = ttf({ widths: chars, more: pictures(chars, files, { box: [130, 120, 5, 95], boxes: { "✫": [50, 60, -10, 40] }, long }) });
    const print = (html, options) => pdf(`<!doctype html><style>@font-face{font-family:E;src:url(e)}body{margin:0;font:100px/1 Arial,E}p{margin:0}</style>${html}`, { tagged: false, assets: { e }, onWarning: (w) => assert.fail(JSON.stringify(w)), ...options });
    const file = await print("<p>a✪✫ ✪<p>✬✮<p style='font-size:20px;opacity:.5'>✪");
    const chars1 = read(file).pages[0].text.flatMap((t) => t.chars).map(({ c, w, proc }) => [c, +(w / 0.75).toFixed(1), proc?.replace(/\.0+(?= )/g, "").replace(/\s+/g, " ").trim()]);
    assert.deepEqual(chars1, [["a", 55.6, undefined], ["✪", 120, "1200 0 d0 /A255 gs 1300 0 0 1200 50 -250 cm /I0 Do"], ["✫", 120, "1200 0 d0 /A255 gs 500 0 0 600 -100 -200 cm /I1 Do"], [" ", 27.8, undefined],
      ["✪", 120, "1200 0 d0 /A255 gs 1300 0 0 1200 50 -250 cm /I0 Do"], ["✬", 120, undefined], ["✮", 120, "1200 0 d0 /A255 gs 1300 0 0 1200 50 -250 cm /I2 Do"], ["✪", 24, "1200 0 d0 /A127 gs /C4 Do"]]);
    // Each picture is there once, and one that is not opaque has a mask.
    assert.equal(objects(file).filter((o) => /\/Subtype\/Image/.test(o?.dict) && /DeviceRGB/.test(o.dict)).length, 3);
    assert.equal(objects(file).filter((o) => /\/SMask \d/.test(o?.dict)).length, 2);
    // Filters change the pictures. Each row begins with how it was predicted.
    const other = objects(await print("<p style='filter:invert(1)'>✪")).find((o) => /\/Subtype\/Image/.test(o?.dict));
    assert.deepEqual([...other.data.subarray(1, 4)], [0, 255, 255]);
    // Damage leaves the picture out.
    for (const [tag, at] of [["CBLC", 4], ["CBLC", 56], ["CBLC", 64], ["CBLC", 104], ["CBLC", 108], ["CBDT", 9], ["CBDT", 20]]) {
      const more = pictures(chars, files, { long });
      more[tag].writeUInt32BE(0x7ffffff0, at);
      assert.ok((await pdf("<style>@font-face{font-family:E;src:url(e)}p{font:20px E}</style><p>✪✫✮", { tagged: false, assets: { e: ttf({ widths: chars, more }) } })).length, `${tag} ${at}`);
    }
  }
});
