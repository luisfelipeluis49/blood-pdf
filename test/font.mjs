// Builds small TrueType fonts for the tests: every glyph is a box, only the widths differ.
import zlib from "node:zlib";

const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x & 0xffff, i * 2)); return b; };
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
const pad = (b) => Buffer.concat([b, Buffer.alloc(-b.length & 3)]);

const box = (w) => Buffer.concat([u16(1, 50, 0, w - 50, 700, 3, 0), Buffer.from([1, 1, 1, 1]), u16(50, 0, w - 100, 0, 0, 700, 0, -700)]);
/** A glyph made of two others, the second one moved up. */
const pair = (a, b) => Buffer.concat([u16(-1, 0, 0, 500, 900, 0x23, a, 0, 0, 0x3, b, 0, 200)]);

/**
 * Tables of a font with the characters of `widths` (character: width in 1/1000 em); `pairs` are made of two others.
 * With `shared`, glyphs 1, 3, 5 and so on are one of that many bytes, and the others have none.
 */
function tables({ widths, pairs = {}, wide = false, name = "Box", asc = 900, desc = 300, shared = 0 }) {
  const chars = [...Object.keys(widths), ...Object.keys(pairs)].map((c) => c.codePointAt(0)).sort((a, b) => a - b);
  const id = (c) => chars.indexOf(c.codePointAt(0)) + 1;
  const width = chars.map((cp) => widths[String.fromCodePoint(cp)] ?? widths[pairs[String.fromCodePoint(cp)][0]]);
  const glyf = [box(500), ...chars.map((cp, i) => {
    const c = String.fromCodePoint(cp);
    return pairs[c] ? pair(id(pairs[c][0]), id(pairs[c][1])) : c === " " ? Buffer.alloc(0) : box(width[i]);
  })].map(pad);
  const loca = [0];
  for (const g of glyf) loca.push(loca.at(-1) + g.length);
  const n = glyf.length;
  if (shared) {
    glyf.splice(1, n, pad(Buffer.concat([box(500), Buffer.alloc(shared)])));
    for (let g = 1; g <= n; g++) loca[g] = g % 2 ? glyf[0].length : glyf[0].length + glyf[1].length;
  }
  const small = chars.filter((c) => c < 0x10000);
  const four = u16(4, 24 + small.length * 8, 0, small.length * 2 + 2, 2, 0, 0, ...small, 0xffff, 0, ...small, 0xffff,
    ...small.map((c) => id(String.fromCodePoint(c)) - c), 1, ...small.map(() => 0), 0);
  const twelve = Buffer.concat([u16(12, 0), u32(16 + chars.length * 12, 0, chars.length), ...chars.map((c, i) => u32(c, c, i + 1))]);
  return {
    cmap: Buffer.concat([u16(0, wide ? 2 : 1, 3, 1), u32(wide ? 20 : 12), ...(wide ? [u16(3, 10), u32(20 + four.length)] : []), four, ...(wide ? [twelve] : [])]),
    glyf: Buffer.concat(glyf),
    head: Buffer.concat([u16(1, 0, 1, 0), u32(0, 0x5f0f3cf5), u16(3, 1000), Buffer.alloc(16), u16(0, 0, 1000, 900, 0, 8, 2, 1, 0)]),
    hhea: Buffer.concat([u16(1, 0, asc, -desc, 0, 1000), Buffer.alloc(22), u16(n)]),
    hmtx: u16(500, 50, ...width.flatMap((w) => [w, 50])),
    loca: u32(...loca),
    maxp: u16(1, 0, n, 4, 1, 8, 2, 2, 0, 0, 0, 0, 0, 0, 2, 1),
    name: Buffer.concat([u16(0, 1, 18, 3, 1, 0x409, 6, name.length * 2, 0), u16(...[...name].map((c) => c.charCodeAt(0)))]),
  };
}

export function ttf(options) {
  const list = Object.entries(tables(options));
  let at = 12 + list.length * 16;
  const dir = [u32(0x10000), u16(list.length, 128, 3, 0)];
  for (const [tag, data] of list) {
    dir.push(Buffer.from(tag), u32(0, at, data.length));
    at += pad(data).length;
  }
  return Buffer.concat([...dir, ...list.map(([, data]) => pad(data))]);
}

export function woff(options) {
  const list = Object.entries(tables(options)).map(([tag, data]) => [tag, data, zlib.deflateSync(data)]);
  let at = 44 + list.length * 20;
  const dir = [];
  const body = [];
  for (const [tag, data, packed] of list) {
    const best = packed.length < data.length ? packed : data;
    dir.push(Buffer.from(tag), u32(at, best.length, data.length, 0));
    body.push(pad(best));
    at += pad(best).length;
  }
  return Buffer.concat([Buffer.from("wOFF"), u32(0x10000, at), u16(list.length, 0), u32(0), Buffer.alloc(24), ...dir, ...body]);
}
