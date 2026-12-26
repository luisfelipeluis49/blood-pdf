// A strict little reader for the PDFs that the engine writes: it throws on anything a viewer would have to repair.
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";

const json = (name) => JSON.parse(fs.readFileSync(new URL("../tools/" + name, import.meta.url), "utf8"));
const { widths } = json("core14-widths.json");
const symbols = json("symbols.json");

const latin = (b) => Buffer.from(b).toString("latin1");

/** The bytes of a stream whose rows of `w` bytes each went through the PNG predictor Up. */
function unpredict(data, w) {
  assert.equal(data.length % (w + 1), 0, "a row of the predictor is not complete");
  const out = Buffer.alloc((data.length / (w + 1)) * w);
  for (let r = 0; r * w < out.length; r++) {
    assert.equal(data[r * (w + 1)], 2);
    for (let k = 0; k < w; k++) out[r * w + k] = data[r * (w + 1) + 1 + k] + (r ? out[(r - 1) * w + k] : 0);
  }
  return out;
}

/** Objects of the file by number, after checking the cross-reference table or stream and all stream lengths. */
export function objects(bytes) {
  const t = latin(bytes);
  assert.match(t.slice(0, 9), /^%PDF-1\.7\n/);
  const end = /startxref\n(\d+)\n%%EOF\n$/.exec(t.slice(-40));
  assert.ok(end, "no startxref at the end");
  // The object that starts at `at`, which has to be number `i`.
  const at = (i, at) => {
    const head = `${i} 0 obj\n`;
    assert.equal(t.slice(at, at + head.length), head, `object ${i} is not where the cross-reference says`);
    const dictEnd = t.indexOf("stream\n", at);
    const objEnd = t.indexOf("endobj\n", at);
    let dict = t.slice(at + head.length, objEnd);
    let data = null, raw = null;
    if (dictEnd > 0 && dictEnd < objEnd) {
      dict = t.slice(at + head.length, dictEnd);
      const size = +/\/Length +(\d+)/.exec(dict)[1];
      const from = dictEnd + 7;
      assert.match(t.slice(from + size, from + size + 20), /^\n?endstream\nendobj\n/, `stream ${i} has a wrong length`);
      data = raw = bytes.subarray(from, from + size);
      if (/\/Filter\/FlateDecode/.test(dict)) data = zlib.inflateSync(data);
    }
    return { dict, data, raw };
  };
  const objs = [null];
  const table = /^xref\n0 (\d+)\n/.exec(t.slice(+end[1], +end[1] + 30));
  let n;
  if (table) {
    n = +table[1];
    const first = +end[1] + table[0].length;
    for (let i = 1; i < n; i++) {
      const line = t.slice(first + i * 20, first + i * 20 + 20);
      assert.match(line, /^\d{10} 00000 n \n$/);
      objs.push(at(i, +line.slice(0, 10)));
    }
    assert.match(t.slice(first + n * 20), new RegExp(`^trailer\n<</Size ${n}/Root 1 0 R/Info 4 0 R>>\nstartxref`));
  } else {
    // A cross-reference stream: it is the last object, and the others are in the file or in object streams.
    n = +/^(\d+) 0 obj\n/.exec(t.slice(+end[1], +end[1] + 20))?.[1];
    assert.ok(n > 4, "startxref does not point to a cross-reference");
    const xref = at(n, +end[1]);
    assert.match(xref.dict, new RegExp(`^<</Type/XRef/Size ${n + 1}/W\\[1 4 3\\]/Root 1 0 R/Info 4 0 R/Filter/FlateDecode/DecodeParms<</Columns 8/Predictor 12>>/Length +\\d+ *>>$`));
    const x = unpredict(xref.data, 8);
    assert.equal(x.length, 8 * (n + 1));
    assert.equal(x.toString("hex", 0, 8), "000000000000ffff");
    const packed = new Map();
    for (let i = 1; i <= n; i++) {
      const [type, f2, f3] = [x[8 * i], x.readUInt32BE(8 * i + 1), x.readUIntBE(8 * i + 5, 3)];
      assert.ok(type === 1 ? f3 === 0 : type === 2, `entry ${i} is of type ${type}`);
      if (type === 1) objs[i] = at(i, f2);
      else packed.set(i, [f2, f3]);
    }
    assert.equal(objs[n].dict, xref.dict);
    objs.length = n;
    const streams = new Map();
    for (const [i, [s, k]] of packed) {
      if (!streams.has(s)) {
        const o = objs[s];
        assert.ok(o?.data && !packed.has(s), `object stream ${s} is missing`);
        const [, count, first, w] = /^<<\/Type\/ObjStm\/N +(\d+)\/First +(\d+)\/Filter\/FlateDecode(?:\/DecodeParms<<\/Predictor 12\/Columns (\d+)>>)?\/Length +\d+ *>>$/.exec(o.dict);
        const body = latin(w ? unpredict(o.data, +w) : o.data);
        const pairs = body.slice(0, +first).trim().split(/ +/).map(Number);
        assert.equal(pairs.length, 2 * count);
        assert.match(body.slice(+first - 1, +first), /\s/);
        streams.set(s, { pairs, body: body.slice(+first) });
      }
      const { pairs, body } = streams.get(s);
      assert.equal(pairs[2 * k], i, `object ${i} is not where the cross-reference says`);
      objs[i] = { dict: body.slice(pairs[2 * k + 1], pairs[2 * k + 3] ?? body.length), data: null };
      assert.doesNotMatch(objs[i].dict, /\bobj\b|stream/);
    }
    for (let i = 1; i < n; i++) assert.ok(objs[i], `object ${i} is missing`);
  }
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
  const map = /\/ToUnicode (\d+)/.exec(dict);
  if (!map) {
    const widths = /\/Widths\[([^\]]*)/.exec(dict)[1].trim().split(" ").map(Number);
    return { widths, first: 32 };
  }
  // Coloured glyphs, each with what draws it.
  if (/\/Subtype\/Type3/.test(dict)) {
    const list = /\/Widths\[([^\]]*)/.exec(dict)[1].trim().split(/\s+/).map(Number);
    const text = new Map([...latin(objs[+map[1]].data).matchAll(/<([0-9A-F]{2})><([0-9A-F]+)>endbfchar/g)].map((m) => [parseInt(m[1], 16), Buffer.from(m[2], "hex").swap16().toString("utf16le")]));
    return { drawn: list.map((w, k) => {
      const proc = latin(objs[+new RegExp(`/g${k} (\\d+) 0 R`).exec(dict)[1]].data);
      assert.ok(proc.startsWith(`${w} 0 d0\n`), `a glyph is not ${w} wide`);
      return [text.get(k + 128), w, proc];
    }) };
  }
  const widths = new Map();
  const wBody = /\/W\[(.*)\]>>]>>/.exec(dict)?.[1] ?? "";
  for (const [, start, list] of wBody.matchAll(/(\d+)\[([^\]]*)\]/g)) {
    let cid = +start;
    for (const w of list.trim().split(/\s+/)) if (w) widths.set(cid++, +w);
  }
  const chars = new Map([...latin(objs[+map[1]].data).matchAll(/<([0-9A-F]{4})><([0-9A-F]+)>endbfchar/g)].map((m) => [parseInt(m[1], 16), Buffer.from(m[2], "hex").swap16().toString("utf16le")]));
  return { widths, chars };
}

/** Characters of a string operand with their widths in 1/1000 em. */
function glyphs(token, font, objs) {
  const n = +font.slice(1);
  const own = n >= 32 || font[0] === "T" ? ((objs.fonts ??= {})[font] ??= embedded(objs, font)) : null;
  if (own?.drawn) return token.slice(1, -1).match(/../g).map((hex) => own.drawn[parseInt(hex, 16) - 128]);
  if (own?.chars) {
    return token.slice(1, -1).match(/.{4}/g).map((hex) => {
      const code = parseInt(hex, 16);
      assert.ok(own.chars.has(code) && own.widths.get(code) >= 0, `code ${hex} is unknown`);
      return [own.chars.get(code), own.widths.get(code)];
    });
  }
  if (token[0] === "<" && (n === 30 || n === 31)) {
    const code = parseInt(token.slice(1, -1), 16);
    const [points, , , width] = symbols.find((x) => x[1] === n - 30 && x[2] === code);
    return [[String.fromCodePoint(points[0]), width]];
  }
  const chars = token[0] === "<" ? [String.fromCharCode(parseInt(token.slice(1, -1), 16))] : [...unescape(token.slice(1, -1))];
  return chars.map((c) => {
    const code = c.charCodeAt(0);
    return [code >= 128 && code < 160 ? HIGH[code - 128] : c, own ? own.widths[code - 32] : n < 8 ? widths[FAMILIES[n >> 2][n & 3]][code] : 600];
  });
}

/** Runs a content stream far enough to know where text and filled rectangles go. */
function walk(objs, content, m0, out) {
  const t = latin(content);
  const stack = [];
  let m = m0, tm = [1, 0, 0, 1, 0, 0], tx = 0, ty = 0, dx = 0, tc = 0, tw = 0, font = "", size = 0, args = [], fill = "0 g", path = [], open = false, actual = [];
  const mul = (a, b) => [
    a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
  ];
  const re = /\((?:[^()\\]|\\[^])*\)|<[0-9A-F]*>|\/[^\s/[\]()<>]*|\[(?:\((?:[^()\\]|\\[^])*\)|[^\]])*\]|[-\d.]+|[A-Za-z*]+/g;
  for (const [tok] of t.matchAll(re)) {
    if (/^[-\d.(<\/[]/.test(tok)) { args.push(tok); continue; }
    const n = args.map(Number);
    switch (tok) {
      case "q": stack.push([m, fill, font, size, tc, tw]); break;
      case "Q": assert.ok(stack.length, "Q without q"); [m, fill, font, size, tc, tw] = stack.pop(); break;
      case "cm": m = mul(n, m); break;
      case "BT": assert.ok(!open, "BT inside BT"); open = true; tm = [1, 0, 0, 1, 0, 0]; tx = ty = dx = 0; break;
      case "Tm": tm = n; tx = ty = dx = 0; break;
      case "ET": assert.ok(open, "ET without BT"); open = false; break;
      case "Tf": font = args[0].slice(1); size = n[1]; break;
      case "Td": tx += n[0]; ty += n[1]; dx = 0; break;
      case "Tc": tc = n[0]; break;
      case "Tw": tw = n[0]; break;
      case "BDC": {
        const i = args.indexOf("/ActualText");
        let text = null;
        if (i >= 0 && /^<FEFF[0-9A-F]{4,}>$/.test(args[i + 1] ?? "")) text = Buffer.from(args[i + 1].slice(5, -1), "hex").swap16().toString("utf16le");
        actual.push(text);
        break;
      }
      case "BMC": actual.push(null); break;
      case "EMC": actual.pop(); break;
      case "Tj":
      case "TJ": {
        assert.ok(open, `${tok} outside BT`);
        const chars = [], at = mul(tm, m);
        const y = at[1] * tx + at[3] * ty + at[5];
        const parts = tok === "Tj" ? [args[0]] : [...args[0].slice(1, -1).matchAll(/\((?:[^()\\]|\\[^])*\)|<[0-9A-F]*>|[-\d.]+/g)].map((p) => p[0]);
        const repl = actual.findLast((a) => a != null);
        for (const part of parts) {
          if (part[0] === "(" || part[0] === "<") {
            const list = [...glyphs(part, font, objs)];
            for (const [k, [c, width, proc]] of list.entries()) {
              // Small capitals have their letters in one piece.
              chars.push({ c: repl?.length === list.length ? repl[k] : repl ?? c, x: at[0] * (tx + dx) + at[2] * ty + at[4], w: at[0] * width * size / 1000, ...(proc && { proc }) });
              dx += width * size / 1000 + tc + (c === " " ? tw : 0);
            }
          } else dx -= Number(part) * size / 1000;
        }
        if (chars.length) out.text.push({ s: chars.map((x) => x.c).join(""), x: chars[0].x, y, font, size: size * at[0], fill, chars });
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
        if (!/\/Subtype\/Form/.test(x.dict)) { out.images.push({ name, x: m[4], y: m[5], w: m[0], h: m[3] }); break; }
        // A form that many pages share is read once for each place it is drawn at.
        const at = ((x.at ??= {})[m] ??= { text: [], rects: [], clips: [], images: [], open: true });
        if (at.open) { walk(objs, x.data, m, at); delete at.open; }
        for (const k in at) for (const v of at[k]) out[k].push(v);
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
  // A page of another size than the others has a box of its own.
  const size = (dict) => /\/MediaBox\[0 0 ([\d.]+) ([\d.]+)\]/.exec(dict)?.slice(1).map(Number);
  const [width, height] = size(tree);
  const pages = kids.map((id) => {
    const [w, h] = size(objs[id].dict) ?? [width, height];
    const out = { dict: objs[id].dict, width: w, height: h, text: [], rects: [], clips: [], images: [] };
    walk(objs, objs[+/\/Contents (\d+)/.exec(objs[id].dict)[1]].data, [1, 0, 0, 1, 0, 0], out);
    return out;
  });
  return { pages, objs, width, height, info: objs[4].dict, catalog: objs[1].dict };
}
