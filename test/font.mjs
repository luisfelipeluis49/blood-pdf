// Builds small TrueType fonts for the tests: every glyph is a box, only the widths differ.
import zlib from "node:zlib";

const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x & 0xffff, i * 2)); return b; };
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
const pad = (b) => Buffer.concat([b, Buffer.alloc(-b.length & 3)]);

const box = (w) => Buffer.concat([u16(1, 50, 0, w - 50, 700, 3, 0), Buffer.from([1, 1, 1, 1]), u16(50, 0, w - 100, 0, 0, 700, 0, -700)]);
/** A glyph of the contours `list`, each a list of points [x, y]. */
const shape = (list) => {
  const all = list.flat();
  const steps = (k) => all.map((p, i) => p[k] - (i ? all[i - 1][k] : 0));
  const edge = (f, k) => f(...all.map((p) => p[k]));
  let n = -1;
  return Buffer.concat([u16(list.length, edge(Math.min, 0), edge(Math.min, 1), edge(Math.max, 0), edge(Math.max, 1), ...list.map((c) => (n += c.length)), 0),
    Buffer.alloc(all.length, 1), u16(...steps(0), ...steps(1))]);
};
/** A glyph made of two others, the second one moved up. */
const pair = (a, b) => Buffer.concat([u16(-1, 0, 0, 500, 900, 0x23, a, 0, 0, 0x3, b, 0, 200)]);

const sorted = (list) => list.map((c) => c.codePointAt(0)).sort((a, b) => a - b);

/** `head`, the places of `parts`, `rest`, and then the parts. */
const chain = (head, parts, rest = u16()) => {
  let at = head.length + parts.length * 2 + rest.length;
  return Buffer.concat([head, u16(...parts.map((b) => (at += b.length) - b.length)), rest, ...parts]);
};

/** A `GSUB` or `GPOS` table: `lookups` are [feature, kind, subtable]. With `far`, the subtables are behind an extension, which is of that kind. */
function layout(lookups, far, script = "latn") {
  const uses = lookups.map(([tag], i) => [tag, i]).sort(([a], [b]) => (a < b ? -1 : 1));
  const scripts = Buffer.concat([u16(1), Buffer.from(script), u16(8, 4, 0, 0, 0xffff, uses.length, ...uses.map((_, k) => k))]);
  const features = Buffer.concat([u16(uses.length), ...uses.flatMap(([tag], k) => [Buffer.from(tag), u16(2 + (uses.length + k) * 6)]), ...uses.map(([, i]) => u16(0, 1, i))]);
  const list = lookups.map(([, kind, data]) => (far ? Buffer.concat([u16(far, 0, 1, 8, 1, kind), u32(8), data]) : Buffer.concat([u16(kind, 0, 1, 8), data])));
  return chain(u16(1, 0), [scripts, features, chain(u16(list.length), list)]);
}

/** Numbers of the glyphs in a font with the characters `chars`, and those that are first in `keys`, in order. */
function glyphs(chars, keys) {
  const all = sorted(Object.keys(chars));
  const id = (c) => all.indexOf(c.codePointAt(0)) + 1;
  return { id, first: [...new Set(keys.map(id))].sort((a, b) => a - b) };
}

/**
 * A `GSUB` table for a font with the characters `chars`: for each feature what becomes of single characters or of several,
 * the longest first, as in `{ tnum: { 1: "\ue001" }, liga: { ffi: "\ue002", fi: "\ue003" } }`. A feature without either
 * depends on what is around it.
 */
export function gsub(chars, features, far = false, script = "latn") {
  return layout(Object.entries(features).map(([tag, to]) => {
    if (!to) return [tag, 6, u16(3, 0, 0, 0, 0)];
    const keys = Object.keys(to);
    const { id, first } = glyphs(chars, keys);
    const cover = u16(1, first.length, ...first);
    const by = (g) => keys.filter((s) => id(s) === g);
    if (keys[0].length === 1) return [tag, 1, Buffer.concat([u16(2, 6 + first.length * 2, first.length, ...first.map((g) => id(to[by(g)[0]]))), cover])];
    const sets = first.map((g) => chain(u16(by(g).length), by(g).map((s) => u16(id(to[s]), s.length, ...[...s].slice(1).map(id)))));
    return [tag, 4, chain(u16(1, 6 + sets.length * 2, sets.length), sets, cover)];
  }), far && 7, script);
}

/**
 * A `GPOS` table that moves pairs of characters, as in `{ AV: -120 }`, one by one or with `classes`. In a variable font, a pair may
 * have a list, `{ AV: [-120, -50, 20] }`: `gdef` holds what the first axis adds at its two ends.
 */
export function gpos(chars, pairs, far = false, classes = false) {
  const keys = Object.keys(pairs);
  const { id, first } = glyphs(chars, keys);
  const varies = keys.some((s) => Array.isArray(pairs[s]));
  const format = varies ? 0x44 : 4;
  const links = varies ? u16(...keys.flatMap((_, k) => [0, k, 0x8000])) : u16();
  const value = (s, end) => [[pairs[s] ?? 0].flat()[0], ...(varies ? [s in pairs ? end + keys.indexOf(s) * 6 : 0] : [])];
  const cover = u16(1, first.length, ...first);
  let table;
  if (classes) {
    const second = [...new Set(keys.map((s) => id(s[1])))].sort((a, b) => a - b);
    const find = (a, b) => keys.find((s) => id(s) === first[a - 1] && id(s[1]) === second[b - 1]);
    const at = 16 + (first.length + 1) * (second.length + 1) * (varies ? 4 : 2);
    const kinds = (list) => u16(2, list.length, ...list.flatMap((g, k) => [g, g, k + 1]));
    const parts = [links, cover, kinds(first), kinds(second)];
    const place = (n) => parts.slice(0, n).reduce((sum, b) => sum + b.length, at);
    const rows = Array.from({ length: first.length + 1 }, (_, a) => Array.from({ length: second.length + 1 }, (_, b) => value(find(a, b), at))).flat(2);
    table = Buffer.concat([u16(2, place(1), format, 0, place(2), place(3), first.length + 1, second.length + 1, ...rows), ...parts]);
  } else {
    const sets = first.map((g) => {
      const list = keys.filter((s) => id(s) === g).sort((a, b) => id(a[1]) - id(b[1]));
      return Buffer.concat([u16(list.length, ...list.flatMap((s) => [id(s[1]), ...value(s, 2 + list.length * (varies ? 6 : 4))])), links]);
    });
    table = chain(u16(1, 10 + sets.length * 2, format, 0, sets.length), sets, cover);
  }
  return layout([["kern", 2, table]], far && 9);
}

/** The `GDEF` table for `gpos` in a font with `axes` axes. */
export function gdef(pairs, axes) {
  const rows = Object.values(pairs).map((v) => (Array.isArray(v) ? v.slice(1) : [0, 0]));
  const rest = Array(axes * 3 - 3).fill(0);
  const regions = u16(axes, 2, 0, 0x4000, 0x4000, ...rest, 0xc000, 0xc000, 0, ...rest);
  // A word for the first number and a byte for the second.
  const data = Buffer.concat([u16(rows.length, 1, 2, 0, 1), ...rows.map(([a, b]) => Buffer.concat([u16(a), Buffer.from([b & 255])]))]);
  return Buffer.concat([u16(1, 3, 0, 0, 0, 0, 0), u32(18), u16(1), u32(12), u16(1), u32(12 + regions.length), regions, data]);
}

/** Numbers packed in runs of bytes, of two bytes (`word`) and of zeros (`zero`), as in `gvar`. */
function runs(list, word, zero = 0) {
  const [least, most] = zero ? [-128, 127] : [0, 255];
  const kind = (v) => (zero && !v ? zero : v < least || v > most ? word : 0);
  const out = [];
  for (let i = 0, n; i < list.length; i += n) {
    const k = kind(list[i]);
    for (n = 1; n < word && i + n < list.length && kind(list[i + n]) === k;) n++;
    out.push(Buffer.from([k | (n - 1)]), k === zero && zero ? u16() : k ? u16(...list.slice(i, i + n)) : Buffer.from(list.slice(i, i + n).map((v) => v & 255)));
  }
  return Buffer.concat(out);
}

/**
 * The tables of a variable font with the characters `chars`. `axes` are their least, default and largest values, as in
 * `{ wght: [100, 400, 900] }`, and `bends` what `avar` makes of some places between -1 and 1. `moves` says for characters what happens
 * at a place on the axes: `{ a: [{ at: { wght: 1 }, by }] }`, where `by` has a move [x, y] for each point and the four behind them, or
 * for some by their numbers. With `from` and `to`, the moves begin and end there.
 */
export function variations(chars, { axes, bends, moves = {}, long = false }) {
  const tags = Object.keys(axes);
  const place = (at) => tags.map((tag) => Math.round((at[tag] ?? 0) * 16384));
  const peaks = [];
  const glyph = (list) => {
    const points = list.map(({ by }) => (Array.isArray(by) ? [] : Object.keys(by).map(Number)));
    const packed = points.map((p) => Buffer.concat([p.length < 128 ? Buffer.from([p.length]) : u16(p.length | 0x8000), runs(p.map((v, i) => v - (i && p[i - 1])), 128)]));
    const same = list.length > 1 && packed.every((b) => b.equals(packed[0]));
    const heads = [], data = same ? [packed[0]] : [];
    list.forEach(({ at, from, to, by }, i) => {
      const body = Buffer.concat([...(same ? [] : [packed[i]]), ...[0, 1].map((k) => runs(Object.values(by).map((m) => m[k]), 64, 128))]);
      const peak = place(at);
      // Whole peaks go to the list that all glyphs share.
      const whole = peak.every((v) => v % 16384 === 0);
      let k = peaks.findIndex((p) => p.join() === peak.join());
      if (whole && k < 0) k = peaks.push(peak) - 1;
      heads.push(u16(body.length, (whole ? k : 0x8000) | (from ? 0x4000 : 0) | (same ? 0 : 0x2000), ...(whole ? [] : peak), ...(from ? [...place(from), ...place(to)] : [])));
      data.push(body);
    });
    const head = Buffer.concat(heads);
    const out = Buffer.concat([u16(list.length | (same ? 0x8000 : 0), 4 + head.length), head, ...data]);
    return Buffer.concat([out, Buffer.alloc(out.length & 1)]);
  };
  const data = [u16(), ...sorted(Object.keys(chars)).map((cp) => moves[String.fromCodePoint(cp)]).map((list) => (list ? glyph(list) : u16()))];
  const at = [0];
  for (const b of data) at.push(at.at(-1) + b.length);
  const offsets = long ? u32(...at) : u16(...at.map((v) => v / 2));
  const shared = u16(...peaks.flat());
  return {
    fvar: Buffer.concat([u16(1, 0, 16, 2, tags.length, 20, 0, 4 + tags.length * 4), ...tags.flatMap((tag) => [Buffer.from(tag), u32(...axes[tag].map((v) => v * 65536)), u16(0, 256)])]),
    ...(bends && { avar: u16(1, 0, 0, tags.length, ...tags.flatMap((tag) => [bends[tag]?.length ?? 0, ...(bends[tag] ?? []).flat().map((v) => Math.round(v * 16384))])) }),
    gvar: Buffer.concat([u16(1, 0, tags.length, peaks.length), u32(20 + offsets.length), u16(data.length, long ? 1 : 0), u32(20 + offsets.length + shared.length), offsets, shared, ...data]),
  };
}

/**
 * Tables of a font with the characters of `widths` (character: width in 1/1000 em); `pairs` are made of two others, and `shapes`
 * have outlines of their own. With `shared`, glyphs 1, 3, 5 and so on are one of that many bytes, and the others have none.
 * `more` holds other tables.
 */
function tables({ widths, pairs = {}, shapes = {}, wide = false, name = "Box", asc = 900, desc = 300, shared = 0, more = {} }) {
  const chars = sorted([...Object.keys(widths), ...Object.keys(pairs)]);
  const id = (c) => chars.indexOf(c.codePointAt(0)) + 1;
  const width = chars.map((cp) => widths[String.fromCodePoint(cp)] ?? widths[pairs[String.fromCodePoint(cp)][0]]);
  const glyf = [box(500), ...chars.map((cp, i) => {
    const c = String.fromCodePoint(cp);
    return pairs[c] ? pair(id(pairs[c][0]), id(pairs[c][1])) : c === " " ? Buffer.alloc(0) : shapes[c] ? shape(shapes[c]) : box(width[i]);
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
    ...more,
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

/** Builds a minimal OpenType CFF font (`OTTO`); with `cid` adds a ROS operator so it is CID-keyed. */
export function otf({ widths, name = "BoxOTF", cid = false, more = {} }) {
  const t = tables({ widths, name, more });
  delete t.glyf;
  delete t.loca;
  const n = Object.keys(widths).length + 1;
  const idx = (items) => {
    if (!items.length) return u16(0);
    const offs = [1];
    for (const it of items) offs.push(offs.at(-1) + it.length);
    return Buffer.concat([u16(items.length), Buffer.from([2]), ...offs.map((o) => u16(o)), ...items]);
  };
  const num = (v) => Buffer.from([29, (v >> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255]);
  // Each glyph has a small Type 2 charstring so unused ones shrink when blanked to `endchar` + zeros.
  const cs = idx(Array.from({ length: n }, () => Buffer.from([139, 139, 21, 139, 14])));
  const hdr = Buffer.from([1, 0, 4, 2]);
  const names = idx([Buffer.from(name)]);
  const strings = idx([]);
  const subrs = idx([]);
  const ros = cid ? Buffer.from([139, 139, 139, 12, 30]) : Buffer.alloc(0);
  const topLen = ros.length + 6;
  const csOff = hdr.length + names.length + (3 + 4 + topLen) + strings.length + subrs.length;
  const top = idx([Buffer.concat([ros, num(csOff), Buffer.from([17])])]);
  t["CFF "] = Buffer.concat([hdr, names, top, strings, subrs, cs]);
  const list = Object.entries(t).sort(([a], [b]) => (a < b ? -1 : 1));
  let at = 12 + list.length * 16;
  const dir = [Buffer.from("OTTO"), u16(list.length, 64, 2, 32)];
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

const base128 = (x) => { const b = [x & 127]; while ((x = Math.floor(x / 128))) b.unshift(128 | (x & 127)); return Buffer.from(b); };

/** Points of simple glyph `g`: [x, y, on curve] and the last point of each contour. */
export function points(g) {
  const k = g.readInt16BE(0);
  const ends = Array.from({ length: k }, (_, i) => g.readUInt16BE(10 + i * 2));
  let p = 12 + k * 2 + g.readUInt16BE(10 + k * 2);
  const n = ends.at(-1) + 1;
  const flags = [];
  while (flags.length < n) {
    const f = g[p++];
    for (let r = f & 8 ? g[p++] : 0; r >= 0; r--) flags.push(f);
  }
  const read = (short, same) => {
    let v = 0;
    return flags.map((f) => (v += f & short ? (f & same ? g[p++] : -g[p++]) : f & same ? 0 : (p += 2, g.readInt16BE(p - 2))));
  };
  const xs = read(2, 16), ys = read(4, 32);
  return { pts: xs.map((x, i) => [x, ys[i], flags[i] & 1]), ends };
}

/** The font as WOFF 2, with `glyf`, `loca` and `hmtx` transformed. */
export function woff2(options) {
  const plain = tables(options);
  const t = { ...plain };
  const n = t.maxp.readUInt16BE(4);
  const s = { nContour: [], nPoints: [], flag: [], glyph: [], comp: [], bbox: [], ins: [] };
  const bits = Buffer.alloc(((n + 31) >> 5) << 2);
  for (let g = 0; g < n; g++) {
    const data = t.glyf.subarray(t.loca.readUInt32BE(g * 4), t.loca.readUInt32BE(g * 4 + 4));
    const k = data.length ? data.readInt16BE(0) : 0;
    s.nContour.push(u16(k));
    if (k < 0) {
      bits[g >> 3] |= 128 >> (g & 7);
      s.bbox.push(data.subarray(2, 10));
      s.comp.push(data.subarray(10));
    } else if (k > 0) {
      const { pts, ends } = points(data);
      ends.forEach((e, i) => s.nPoints.push(Buffer.from([e - (i ? ends[i - 1] : -1)])));
      let [x, y] = [0, 0];
      for (const [px, py, on] of pts) {
        const [dx, dy] = [px - x, py - y];
        [x, y] = [px, py];
        s.flag.push(Buffer.from([(124 + (dx >= 0) + 2 * (dy >= 0)) | (on ? 0 : 128)]));
        s.glyph.push(u16(Math.abs(dx), Math.abs(dy)));
      }
      s.glyph.push(Buffer.from([0]));
    }
  }
  s.bbox.unshift(bits);
  const streams = Object.values(s).map((list) => Buffer.concat(list));
  t.glyf = Buffer.concat([u16(0, 0, n, 1), u32(...streams.map((b) => b.length)), ...streams]);
  t.loca = Buffer.alloc(0);
  t.hmtx = Buffer.concat([Buffer.from([3]), ...Array.from({ length: n }, (_, g) => t.hmtx.subarray(g * 4, g * 4 + 2))]);
  // Tables by their numbers in the WOFF 2 list; those that are transformed have two lengths.
  const known = { cmap: 0, head: 1, hhea: 2, hmtx: 3 | 64, maxp: 4, name: 5, "OS/2": 6, glyf: 10, loca: 11, GDEF: 26, GPOS: 27, GSUB: 28, avar: 39, fvar: 47, gvar: 48 };
  const dir = Object.keys(t).map((tag) => Buffer.concat([Buffer.from([known[tag]]), base128(plain[tag].length), ...(t[tag] !== plain[tag] ? [base128(t[tag].length)] : [])]));
  const packed = zlib.brotliCompressSync(Buffer.concat(Object.values(t)));
  const size = Object.values(plain).reduce((a, b) => a + pad(b).length, 12 + dir.length * 16);
  const out = Buffer.concat([Buffer.from("wOF2"), u32(0x10000, 0), u16(dir.length, 0), u32(size, packed.length), Buffer.alloc(24), ...dir, packed]);
  out.writeUInt32BE(out.length, 8);
  return out;
}
