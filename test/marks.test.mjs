// Vowel marks in Hebrew and Arabic: GPOS types 4 to 6, GSUB types 2, 5 and 6 with their formats, lookup flags, and the text to copy.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { otf, shaping, ttf, variations } from "./font.mjs";
import { objects } from "./read.mjs";

/** A test with TrueType outlines and with CFF, for which marks move in different ways. */
const both = (name, run) => [ttf, otf].forEach((of) => test(`${name} (${of.name})`, () => { kind = of; return run(); }));

const plain = (o) => Buffer.from(o?.data ?? "").toString("latin1");

/** The parts [width, x, y] of the glyphs of the embedded font that are made of others, by their numbers. */
function composites(all) {
  const file = all.find((o) => /\/Length1 /.test(o?.dict ?? ""));
  if (!file) return {};
  const d = Buffer.from(file.data), out = {};
  const table = (tag) => { for (let p = 12; ; p += 16) if (d.toString("latin1", p, p + 4) === tag) return d.readUInt32BE(p + 8); };
  const [glyf, loca, hmtx, maxp] = ["glyf", "loca", "hmtx", "maxp"].map(table);
  for (let g = 0; g < d.readUInt16BE(maxp + 4); g++) {
    let p = glyf + d.readUInt32BE(loca + g * 4);
    if (p === glyf + d.readUInt32BE(loca + g * 4 + 4) || d.readInt16BE(p) !== -1) continue;
    assert.ok(d.readUInt16BE(maxp + 28) > 0 && d.readUInt16BE(maxp + 30) > 0, "the font says that glyphs may be made of others");
    out[g] = [];
    for (let flags = 0x20, q = p + 10; flags & 0x20; q += 8) {
      flags = d.readUInt16BE(q);
      out[g].push([d.readUInt16BE(hmtx + d.readUInt16BE(q + 2) * 4), d.readInt16BE(q + 4), d.readInt16BE(q + 6)]);
    }
  }
  return out;
}

/**
 * The glyphs in the order they are drawn, as [width, x, y, text] in thousandths of an em. In these fonts no two glyphs have the same
 * width, so the width says which one it is. Of a letter in parts, the last one has the text.
 */
function glyphs(bytes) {
  const all = objects(bytes);
  const stream = all.map(plain).filter((s) => /\bBT\b/.test(s)).join("\n");
  const widths = {}, texts = {}, parts = composites(all);
  for (const o of all) {
    for (const [, first, list] of (o?.dict ?? "").matchAll(/(\d+) ?\[([\d. ]+)\]/g)) if (/\/W ?\[/.test(o.dict)) list.trim().split(/ +/).forEach((w, i) => (widths[+first + i] = +w));
    if (plain(o).includes("beginbfchar")) for (const [, cid, to] of plain(o).matchAll(/<([0-9A-F]{4})> ?<([0-9A-F]+)>/g)) texts[parseInt(cid, 16)] = Buffer.from(to, "hex").swap16().toString("utf16le").replace("\u2060", "");
  }
  const out = [];
  let x = 0, rise = 0, size = 1, space = 0;
  for (const [, n, op, array, one] of stream.matchAll(/(-?[\d.]+) (Tf|Ts|Tc)\b|\[(.*?)\]TJ|<([0-9A-F]+)>Tj/g)) {
    if (op === "Tf") size = +n;
    if (op === "Ts") rise = (+n / size) * 1000;
    if (op === "Tc") space = (+n / size) * 1000;
    for (const [part] of (array ?? (one ? `<${one}>` : "")).matchAll(/<[0-9A-F]+>|-?[\d.]+/g)) {
      if (part[0] !== "<") x -= +part;
      else for (const [hex] of part.matchAll(/[0-9A-F]{4}/g)) {
        const cid = parseInt(hex, 16), list = parts[cid] ?? [[widths[cid], 0, 0]];
        list.forEach(([w, dx, dy], i) => out.push([w, Math.round(x + dx), Math.round(rise + dy), i + 1 < list.length ? "" : texts[cid]]));
        x += widths[cid] + space;
      }
    }
  }
  return out;
}

const print = async (font, text, css = "") => {
  const warnings = [];
  const html = `<!doctype html><style>@font-face{font-family:F;src:url(f.ttf);font-weight:100 900}p{margin:0;font:100px F;${css}}</style><p dir=rtl>${text}`;
  const bytes = await pdf(html, { tagged: false, width: 2000, height: 400, assets: { "f.ttf": font }, onWarning: (w) => warnings.push(w) });
  assert.deepEqual(warnings, []);
  return glyphs(bytes);
};

// Letters stand on the left of those before them, so the last letter of a word comes first, at 0.
const [ALEF, SHIN, LAMED] = "אשל", [PATAH, QAMATS, DAGESH, SHIN_DOT, ACCENT] = "\u05b7\u05b8\u05bc\u05c1\u0591";
const HE = { [ALEF]: 600, [SHIN]: 700, [LAMED]: 500, [PATAH]: 101, [QAMATS]: 102, [DAGESH]: 103, [SHIN_DOT]: 104, [ACCENT]: 105, "\ue000": 750, "\ue001": 106, "\ue002": 107, a: 400 };
const HE_MARKS = PATAH + QAMATS + DAGESH + SHIN_DOT + ACCENT + "\ue001\ue002";
let kind = ttf;
const hebrew = (tables) => kind({ widths: HE, more: shaping(HE, { script: "hebr", marks: HE_MARKS, ...tables }) });
const BELOW = { bases: { [ALEF]: [[300, 0], [280, 400]], [SHIN]: [[350, -10], [330, 410]] }, marks: { [PATAH]: [0, 50, 20], [QAMATS]: [0, 55, 30], [DAGESH]: [1, 40, 60] } };

both("Hebrew vowel marks stand where the anchors of the font put them", async () => {
  const font = hebrew({ gpos: [{ tag: "mark", mark: BELOW }] });
  assert.deepEqual(await print(font, ALEF + PATAH), [[101, 250, -20, PATAH], [600, 0, 0, ALEF]]);
  // Marks take no room, whatever width they have, and one without an anchor stays at the letter.
  assert.deepEqual(await print(font, SHIN + QAMATS + ALEF + ACCENT + LAMED), [[500, 0, 0, LAMED], [105, 500, 0, ACCENT], [600, 500, 0, ALEF], [102, 1395, -40, QAMATS], [700, 1100, 0, SHIN]]);
});

both("letter-spacing goes between letters, not between a letter and its mark", async () => {
  const font = hebrew({ gpos: [{ tag: "mark", mark: BELOW }] });
  assert.deepEqual(await print(font, SHIN + QAMATS + ALEF + PATAH, "letter-spacing:10px"), [[101, 250, -20, PATAH], [600, 0, 0, ALEF], [102, 995, -40, QAMATS], [700, 700, 0, SHIN]]);
});

both("marks come in the order that fonts are made for, and may form a ligature with the letter", async () => {
  const font = hebrew({ gsub: [{ tag: "ccmp", ligature: { [SHIN + SHIN_DOT]: "\ue000", [DAGESH + PATAH]: "\ue001" } }] });
  // The dot of the shin and the dagesh come before the vowel, whatever the text says.
  for (const text of [PATAH + DAGESH + SHIN_DOT, SHIN_DOT + DAGESH + PATAH]) {
    assert.deepEqual((await print(font, SHIN + text)).map(([w]) => w), [106, 750]);
  }
});

both("a mark on a mark goes along with it, and only within one letter", async () => {
  const font = hebrew({ gpos: [{ tag: "mark", mark: BELOW }, { tag: "mkmk", mark: { kind: 6, bases: { [DAGESH]: [[10, 200]] }, marks: { [PATAH]: [0, 5, 0] } } }] });
  assert.deepEqual(await print(font, ALEF + DAGESH + PATAH), [[101, 245, 540, PATAH], [103, 240, 340, DAGESH], [600, 0, 0, ALEF]]);
  assert.deepEqual((await print(font, ALEF + DAGESH + LAMED + PATAH)).map(([w, , y]) => [w, y]), [[101, 0], [500, 0], [103, 340], [600, 0]]);
});

both("kerning reaches over marks only when its lookup ignores them", async () => {
  const mark = { tag: "mark", mark: BELOW };
  for (const [flag, by] of [[8, -90], [0, 0]]) {
    const font = hebrew({ gpos: [{ tag: "kern", flag, pair: { [ALEF + LAMED]: -90 } }, mark] });
    assert.deepEqual(await print(font, ALEF + PATAH + LAMED), [[500, 0, 0, LAMED], [101, 750 + by, -20, PATAH], [600, 500 + by, 0, ALEF]]);
    assert.deepEqual((await print(font, ALEF + LAMED)).map(([, x]) => x), [0, 410]);
  }
});

test("anchors move with the axes of a variable font", async () => {
  const moving = { bases: { [ALEF]: [[300, 100, 80, -40]] }, marks: { [PATAH]: [0, 50, 20, 10, 6] } };
  const more = { ...shaping(HE, { script: "hebr", marks: HE_MARKS, gpos: [{ tag: "mark", mark: moving }] }), ...variations(HE, { axes: { wght: [100, 400, 900] } }) };
  const font = ttf({ widths: HE, more });
  assert.deepEqual((await print(font, ALEF + PATAH))[0].slice(1, 3), [250, 80]);
  assert.deepEqual((await print(font, ALEF + PATAH, "font-weight:900"))[0].slice(1, 3), [320, 34]);
});

const [BEH, LAM, ALIF, FATHA, KASRA, SHADDA, SUKUN] = "بلا\u064e\u0650\u0651\u0652";
const [INIT, MEDI, FINA, LAMI, ALIFF, LIGA, WIDE, TAIL, STACK] = "\ue010\ue011\ue012\ue013\ue014\ue015\ue016\ue017\ue018";
const AR = { [BEH]: 600, [LAM]: 610, [ALIF]: 300, [FATHA]: 111, [KASRA]: 112, [SHADDA]: 113, [SUKUN]: 114, [INIT]: 420, [MEDI]: 430, [FINA]: 440, [LAMI]: 450, [ALIFF]: 310, [LIGA]: 650, [WIDE]: 800, [TAIL]: 90, [STACK]: 115 };
const FORMS = [{ tag: "init", single: { [BEH]: INIT, [LAM]: LAMI } }, { tag: "medi", single: { [BEH]: MEDI } }, { tag: "fina", single: { [BEH]: FINA, [ALIF]: ALIFF } }];
const arabic = (tables) => kind({ widths: AR, more: shaping(AR, { marks: FATHA + KASRA + SHADDA + SUKUN + STACK, ligatures: LIGA, ...tables, gsub: [...FORMS, ...(tables.gsub ?? [])] }) });
const widths = async (font, text) => (await print(font, text)).map(([w]) => w);

both("Arabic marks stand on the joining forms, and on their part of a ligature", async () => {
  const font = arabic({
    gsub: [{ tag: "rlig", flag: 8, ligature: { [LAMI + ALIFF]: LIGA } }],
    gpos: [
      { tag: "mark", mark: { bases: { [INIT]: [[200, 500]], [FINA]: [[220, 480]] }, marks: { [FATHA]: [0, 50, 0], [KASRA]: [0, 60, 10] } } },
      { tag: "mark", markLigature: { bases: { [LIGA]: [[[500, 700]], [[100, 650]]] }, marks: { [FATHA]: [0, 50, 0], [KASRA]: [0, 60, 10] } } },
    ],
  });
  assert.deepEqual(await print(font, BEH + FATHA + BEH + KASRA), [[112, 160, 470, KASRA], [440, 0, 0, BEH], [111, 590, 500, FATHA], [420, 440, 0, BEH]]);
  // The first mark belongs to the lam on the right, the second to the alef. Copied text keeps their order.
  assert.deepEqual(await print(font, LAM + FATHA + ALIF + KASRA), [[112, 40, 640, KASRA], [111, 450, 700, FATHA + ALIF], [650, 0, 0, LAM]]);
  assert.deepEqual((await print(font, LAM + ALIF + FATHA)).map(([w, x]) => [w, x]), [[111, 50], [650, 0]]);
});

both("a shadda and its vowel stack in either order", async () => {
  const font = arabic({ gsub: [{ tag: "ccmp", ligature: { [SHADDA + FATHA]: STACK } }] });
  assert.deepEqual(await widths(font, BEH + FATHA + SHADDA), [115, 600]);
  assert.deepEqual(await widths(font, BEH + SHADDA + FATHA), [115, 600]);
});

both("a letter may become more glyphs, and is one character all the same", async () => {
  const font = arabic({ gsub: [{ tag: "ccmp", many: { [ALIF]: BEH + TAIL } }] });
  assert.deepEqual(await print(font, ALIF), [[90, 0, 0, ""], [600, 90, 0, ALIF]]);
});

both("lookups that depend on their surroundings, in every format", async () => {
  const wide = { tag: null, single: { [MEDI]: WIDE } };
  for (const far of [false, true]) {
    for (const format of [1, 2, 3]) {
      // Type 5: three glyphs in a row, of which the second changes. The marks between them don't count.
      const five = arabic({ gsub: [{ tag: "rlig", flag: 8, far, context: { format, input: [INIT, MEDI, FINA], run: [[1, 4]] } }, wide] });
      assert.deepEqual(await widths(five, BEH.repeat(3)), [440, 800, 420], `type 5, format ${format}`);
      assert.deepEqual(await widths(five, BEH + FATHA + BEH + BEH), [440, 800, 111, 420]);
      assert.deepEqual(await widths(five, BEH.repeat(4)), [440, 430, 430, 420]);
      // Type 6 looks at what is before and after without taking part of it.
      const six = arabic({ gsub: [{ tag: "rlig", flag: 8, far, context: { format, back: [INIT, MEDI], input: [MEDI], ahead: [FINA], run: [[0, 4]] } }, wide] });
      assert.deepEqual(await widths(six, BEH.repeat(4)), [440, 800, 430, 420], `type 6, format ${format}`);
      assert.deepEqual(await widths(six, BEH.repeat(3)), [440, 430, 420]);
    }
  }
});

both("a rule may run lookups that change how many glyphs there are, and rules within rules end", async () => {
  const rule = { tag: "rlig", context: { format: 3, input: [INIT, MEDI, FINA], run: [[0, 4], [2, 5]] } };
  // After the first two have become one, the third is the second.
  const font = arabic({ gsub: [rule, { tag: null, ligature: { [INIT + MEDI]: LIGA } }, { tag: null, single: { [FINA]: WIDE } }] });
  assert.deepEqual(await widths(font, BEH.repeat(3)), [440, 650]);
  const grown = arabic({ gsub: [{ ...rule, context: { ...rule.context, run: [[0, 4], [2, 5]] } }, { tag: null, many: { [INIT]: INIT + TAIL } }, { tag: null, single: { [MEDI]: WIDE } }] });
  assert.deepEqual(await widths(grown, BEH.repeat(3)), [440, 800, 90, 420]);
  const renumbered = arabic({ gsub: [{ ...rule, context: { ...rule.context, run: [[0, 4], [1, 5]] } }, { tag: null, ligature: { [INIT + MEDI]: LIGA } }, { tag: null, single: { [FINA]: WIDE } }] });
  assert.deepEqual(await widths(renumbered, BEH.repeat(3)), [800, 650]);
  const endless = arabic({ gsub: [{ tag: "rlig", context: { format: 3, input: [INIT], run: [[0, 3], [0, 4]] } }, { tag: null, many: { [INIT]: INIT + TAIL } }] });
  assert.ok((await widths(endless, BEH.repeat(2))).length > 2);
});

both("a lookup passes over the marks that its flags name", async () => {
  const over = (more, tables) => arabic({ gsub: [{ tag: "rlig", ligature: { [INIT + FINA]: LIGA }, ...more }], ...tables });
  const [none, fatha, kasra] = [BEH + BEH, BEH + FATHA + BEH, BEH + KASRA + BEH];
  const all = async (font) => (await Promise.all([none, fatha, kasra].map((t) => widths(font, t)))).map((w) => w.includes(650));
  assert.deepEqual(await all(over({})), [true, false, false]);
  assert.deepEqual(await all(over({ flag: 8 })), [true, true, true]);
  // A set holds the marks that count, and so does a class of attachment.
  assert.deepEqual(await all(over({ set: 1 }, { sets: [KASRA, FATHA] })), [true, false, true]);
  assert.deepEqual(await all(over({ flag: 0x200 }, { attach: { [FATHA]: 1, [KASRA]: 2 } })), [true, true, false]);
});

both("a rule of GPOS places the marks in it", async () => {
  const at = (y) => ({ bases: { [FINA]: [[200, y]] }, marks: { [FATHA]: [0, 50, 0] } });
  const font = arabic({ gpos: [{ tag: "mark", mark: at(500) }, { tag: "mark", context: { format: 3, back: [INIT], input: [FINA, FATHA], run: [[1, 2]] } }, { tag: null, mark: at(900) }] });
  assert.deepEqual((await print(font, BEH + BEH + FATHA)).map(([w, , y]) => [w, y]), [[111, 900], [440, 0], [420, 0]]);
  assert.deepEqual((await print(font, BEH + BEH + BEH + FATHA)).map(([w, , y]) => [w, y]), [[111, 500], [440, 0], [430, 0], [420, 0]]);
});

both("a rule only looks at what is ahead, so that the next glyph can begin with it", async () => {
  const font = arabic({ gsub: [{ tag: "rlig", context: { format: 3, input: [MEDI], ahead: [MEDI + FINA], run: [[0, 4], [1, 4]] } }, { tag: null, single: { [MEDI]: WIDE, [FINA]: TAIL } }] });
  assert.deepEqual(await widths(font, BEH.repeat(6)), [440, 800, 800, 800, 800, 420]);
});

both("a mark behind a ligature stands on its last part, even when the text has only one character for it", async () => {
  const [PAIR, VOWEL] = "ײ\u05b7";
  const chars = { [PAIR]: 600, [VOWEL]: 101 };
  const mark = { bases: { [PAIR]: [[[450, 0]], [[150, 0]]] }, marks: { [VOWEL]: [0, 50, 20] } };
  const font = kind({ widths: chars, more: shaping(chars, { script: "hebr", marks: VOWEL, ligatures: PAIR, gpos: [{ tag: "mark", markLigature: mark }] }) });
  assert.deepEqual(await print(font, PAIR + VOWEL), [[101, 100, -20, VOWEL], [600, 0, 0, PAIR]]);
});

both("marks on a letter in parts, and kerning next to it", async () => {
  const mark = { bases: { [BEH]: [[300, 500]] }, marks: { [FATHA]: [0, 50, 0] } };
  const font = arabic({ gsub: [{ tag: "ccmp", many: { [ALIF]: BEH + TAIL } }], gpos: [{ tag: "mark", mark }, { tag: "kern", pair: { [BEH + BEH]: -200 } }] });
  assert.deepEqual(await print(font, ALIF + FATHA), [[111, 340, 500, FATHA], [90, 0, 0, ""], [600, 90, 0, ALIF]]);
  // The tail is between the two, so they aren't a pair.
  assert.deepEqual((await print(font, ALIF + BEH)).map(([, x]) => x), [0, 600, 690]);
});

both("kerning that only makes a letter narrower doesn't push it into the next one", async () => {
  const font = arabic({ gpos: [{ tag: "kern", advance: true, pair: { [ALIF + LAM]: -90 } }] });
  assert.deepEqual((await print(font, ALIF + LAM)).map(([, x]) => x), [0, 610]);
});

both("joiners and marks written as entities", async () => {
  const font = arabic({ gsub: [{ tag: "rlig", ligature: { [LAMI + ALIFF]: LIGA } }] });
  assert.deepEqual(await print(font, LAM + "\u200d" + ALIF), [[650, 0, 0, LAM + ALIF]]);
  assert.deepEqual(await print(hebrew({ gpos: [{ tag: "mark", mark: BELOW }] }), ALEF + "&#x5b7;"), [[101, 250, -20, PATAH], [600, 0, 0, ALEF]]);
});

test("the end of a long document is shaped like its beginning", async () => {
  kind = ttf;
  const font = arabic({ gsub: Array.from({ length: 60 }, () => ({ tag: "rlig", single: { [INIT]: INIT, [FINA]: FINA } })) });
  const all = await widths(font, `${BEH + BEH} `.repeat(80000));
  assert.deepEqual(all.filter((w) => w !== 0 && w !== undefined).slice(-2), [440, 420]);
});
