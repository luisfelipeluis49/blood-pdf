// A strict little reader for the PDFs that the engine writes: it throws on anything a viewer would have to repair.
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";

const json = (name) => JSON.parse(fs.readFileSync(new URL("../tools/" + name, import.meta.url), "utf8"));
const { widths } = json("core14-widths.json");
const symbols = json("symbols.json");

const latin = (b) => Buffer.from(b).toString("latin1");

/** Objects of the file by number, after checking the cross-reference table and all stream lengths. */
export function objects(bytes) {
  const t = latin(bytes);
  assert.match(t.slice(0, 9), /^%PDF-1\.7\n/);
  const end = /startxref\n(\d+)\n%%EOF\n$/.exec(t.slice(-40));
  assert.ok(end, "no startxref at the end");
  const table = /^xref\n0 (\d+)\n/.exec(t.slice(+end[1], +end[1] + 30));
  assert.ok(table, "startxref does not point to the table");
  const n = +table[1];
  const first = +end[1] + table[0].length;
  const objs = [null];
  for (let i = 1; i < n; i++) {
    const line = t.slice(first + i * 20, first + i * 20 + 20);
    assert.match(line, /^\d{10} 00000 n \n$/);
    const at = +line.slice(0, 10);
    const head = `${i} 0 obj\n`;
    assert.equal(t.slice(at, at + head.length), head, `object ${i} is not where the table says`);
    const dictEnd = t.indexOf("stream\n", at);
    const objEnd = t.indexOf("endobj\n", at);
    let dict = t.slice(at + head.length, objEnd);
    let data = null;
    if (dictEnd > 0 && dictEnd < objEnd) {
      dict = t.slice(at + head.length, dictEnd);
      const size = +/\/Length +(\d+)/.exec(dict)[1];
      const from = dictEnd + 7;
      assert.match(t.slice(from + size, from + size + 20), /^\n?endstream\nendobj\n/, `stream ${i} has a wrong length`);
      data = bytes.subarray(from, from + size);
      if (/\/Filter\/FlateDecode/.test(dict)) data = zlib.inflateSync(data);
    }
    objs.push({ dict, data });
  }
  assert.match(t.slice(first + n * 20), new RegExp(`^trailer\n<</Size ${n}/Root 1 0 R/Info 4 0 R>>\nstartxref`));
  // Every reference leads somewhere.
  for (const o of objs.slice(1)) for (const m of o.dict.matchAll(/(\d+) 0 R/g)) assert.ok(+m[1] > 0 && +m[1] < n, `dangling reference ${m[1]}`);
  return objs;
}

const unescape = (s) => s.replace(/\\([()\\])/g, "$1");
const HIGH = "€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ";
const FAMILIES = [
  ["Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"],
  ["Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic"],
];

/** Widths and characters of an embedded font, by code. */
function embedded(objs, font) {
  const id = new RegExp(`/${font} (\\d+) 0 R`).exec(objs[3].dict);
  assert.ok(id, `font ${font} is missing`);
  const { dict } = objs[+id[1]];
  const widths = /\/W(?:idths)?\[(?:1\[)?([^\]]*)/.exec(dict)[1].trim().split(" ").map(Number);
  const map = /\/ToUnicode (\d+)/.exec(dict);
  if (!map) return { widths, first: 32 };
  const chars = new Map([...latin(objs[+map[1]].data).matchAll(/<([0-9A-F]{4})><([0-9A-F]+)>endbfchar/g)].map((m) => [parseInt(m[1], 16), Buffer.from(m[2], "hex").swap16().toString("utf16le")]));
  return { widths, first: 1, chars };
}

/** Characters of a string operand with their widths in 1/1000 em. */
function glyphs(token, font, objs) {
  const n = +font.slice(1);
  const own = n >= 32 ? ((objs.fonts ??= {})[font] ??= embedded(objs, font)) : null;
  if (own?.chars) {
    return token.slice(1, -1).match(/.{4}/g).map((hex) => {
      const code = parseInt(hex, 16);
      assert.ok(own.chars.has(code) && own.widths[code - 1] >= 0, `code ${hex} is unknown`);
      return [own.chars.get(code), own.widths[code - 1]];
    });
  }
  if (token[0] === "<") {
    const code = parseInt(token.slice(1, -1), 16);
    const [points, , , width] = symbols.find((x) => x[1] === n - 30 && x[2] === code);
    return [[String.fromCodePoint(points[0]), width]];
  }
  return [...unescape(token.slice(1, -1))].map((c) => {
    const code = c.charCodeAt(0);
    return [code >= 128 && code < 160 ? HIGH[code - 128] : c, own ? own.widths[code - 32] : n < 8 ? widths[FAMILIES[n >> 2][n & 3]][code] : 600];
  });
}

/** Runs a content stream far enough to know where text and filled rectangles go. */
function walk(objs, content, m0, out) {
  const t = latin(content);
  const stack = [];
  let m = m0, tx = 0, ty = 0, dx = 0, tc = 0, tw = 0, font = "", size = 0, args = [], fill = "0 g", path = [], open = false;
  const mul = (a, b) => [
    a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
  ];
  const re = /\((?:[^()\\]|\\[^])*\)|<[0-9A-F]*>|\/[^\s/[\]()<>]*|\[[^\]]*\]|[-\d.]+|[A-Za-z*]+/g;
  for (const [tok] of t.matchAll(re)) {
    if (/^[-\d.(<\/[]/.test(tok)) { args.push(tok); continue; }
    const n = args.map(Number);
    switch (tok) {
      case "q": stack.push([m, fill, font, size, tc, tw]); break;
      case "Q": assert.ok(stack.length, "Q without q"); [m, fill, font, size, tc, tw] = stack.pop(); break;
      case "cm": m = mul(n, m); break;
      case "BT": assert.ok(!open, "BT inside BT"); open = true; tx = ty = dx = 0; break;
      case "ET": assert.ok(open, "ET without BT"); open = false; break;
      case "Tf": font = args[0].slice(1); size = n[1]; break;
      case "Td": tx += n[0]; ty += n[1]; dx = 0; break;
      case "Tc": tc = n[0]; break;
      case "Tw": tw = n[0]; break;
      case "Tj": {
        assert.ok(open, "Tj outside BT");
        const chars = [];
        const y = m[1] * tx + m[3] * ty + m[5];
        for (const [c, width] of glyphs(args[0], font, objs)) {
          chars.push({ c, x: m[0] * (tx + dx) + m[2] * ty + m[4], w: m[0] * width * size / 1000 });
          dx += width * size / 1000 + tc + (c === " " ? tw : 0);
        }
        if (chars.length) out.text.push({ s: chars.map((x) => x.c).join(""), x: chars[0].x, y, font, size: size * m[0], fill, chars });
        break;
      }
      case "g": case "rg": fill = [...args, tok].join(" "); break;
      case "re": path.push(n); break;
      case "f": for (const [x, y, w, h] of path) out.rects.push({ x: m[0] * x + m[4], y: m[3] * y + m[5], w: m[0] * w, h: m[3] * h, fill }); path = []; break;
      case "W": for (const [x, y, w, h] of path) out.clips.push({ x: m[0] * x + m[4], y: m[3] * y + m[5], w: m[0] * w, h: m[3] * h }); break;
      case "n": case "S": path = []; break;
      case "Do": {
        const name = args[0].slice(1);
        const id = new RegExp(`/${name} (\\d+) 0 R`).exec(objs[3].dict);
        assert.ok(id, `resource ${name} is missing`);
        const x = objs[+id[1]];
        if (/\/Subtype\/Form/.test(x.dict)) walk(objs, x.data, m, out); else out.images.push({ name, x: m[4], y: m[5], w: m[0], h: m[3] });
      }
    }
    args = [];
  }
  assert.equal(stack.length, 0, "q without Q");
  assert.ok(!open, "BT without ET");
}

/** Pages with their text, rectangles and images; positions in points from the lower left corner. */
export function read(bytes) {
  const objs = objects(bytes);
  const tree = objs[2].dict;
  const kids = [...tree.slice(tree.indexOf("/Kids[")).matchAll(/(\d+) 0 R/g)].map((m) => +m[1]);
  assert.equal(kids.length, +/\/Count (\d+)/.exec(tree)[1]);
  const box = /\/MediaBox\[0 0 ([\d.]+) ([\d.]+)\]/.exec(tree);
  const pages = kids.map((id) => {
    const out = { dict: objs[id].dict, text: [], rects: [], clips: [], images: [] };
    walk(objs, objs[+/\/Contents (\d+)/.exec(objs[id].dict)[1]].data, [1, 0, 0, 1, 0, 0], out);
    return out;
  });
  return { pages, objs, width: +box[1], height: +box[2], info: objs[4].dict, catalog: objs[1].dict };
}
