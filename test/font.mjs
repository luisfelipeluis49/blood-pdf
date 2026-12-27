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
 * offers several forms, which isn't supported.
 */
export function gsub(chars, features, far = false, script = "latn") {
  return layout(Object.entries(features).map(([tag, to]) => {
    if (!to) return [tag, 3, u16(1, 6, 0, 1, 0)];
    const keys = Object.keys(to);
    const { id, first } = glyphs(chars, keys);
    const cover = u16(1, first.length, ...first);
    const by = (g) => keys.filter((s) => id(s) === g);
    if (keys[0].length === 1) return [tag, 1, Buffer.concat([u16(2, 6 + first.length * 2, first.length, ...first.map((g) => id(to[by(g)[0]]))), cover])];
    const sets = first.map((g) => chain(u16(by(g).length), by(g).map((s) => u16(id(to[s]), [...s].length, ...[...s].slice(1).map(id)))));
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

/** Numbers of two bytes; a table among them stands for its place behind them all, and nothing for 0. */
const pack = (...v) => {
  let at = v.length * 2;
  const place = (b) => {
    if (at > 0xffff) throw new RangeError("a table too far away for two bytes");
    return (at += b.length) - b.length;
  };
  return Buffer.concat([u16(...v.map((x) => (Buffer.isBuffer(x) ? place(x) : x ?? 0))), ...v.filter(Buffer.isBuffer)]);
};

/**
 * The tables `{ GSUB, GPOS, GDEF }`, without the empty ones, for a font with the characters `chars`. `marks` and `ligatures` are
 * characters of these classes, `sets` strings of marks, `attach` the attachment classes of marks. `gsub` and `gpos` are the lookups
 * in their order: `{ tag, flag, set, far }` and what they do, by one of these keys. `tag` is null when only a context calls the
 * lookup, `set` is one of `sets`, and `far` puts the lookup behind an extension.
 *
 * With `ranges`, lists of glyphs are ranges. The lookups:
 *
 * - `gsub`: `single: { a: "b" }`, `many: { a: "bc" }`, `ligature: { ab: "c" }`
 * - `gpos`: `pair: { ab: -50 }`, `move: { a: [dx, dy, dadvance] }`, `curs: { a: { entry, exit } }`,
 *   `pair` moves the first letter and its end, or with `advance: true` only its end,
 *   `mark: { bases: { a: [anchor of class 0, of class 1, ...] }, marks: { m: [class, x, y] } }`, mark to mark with `kind: 6` in it or beside it,
 *   `markLigature` the same, with a list of anchors for each component of a base
 * - both: `context: { format, back, input, ahead, run: [[position, lookup], ...] }` or a list of these, all of one format. The three
 *   lists have a string of characters for each place, in the order of the text.
 *
 * An anchor is [x, y], or [x, y, dx, dy] with what the end of the first of `axes` axes adds.
 */
export function shaping(chars, { script = "arab", marks = "", ligatures = "", sets = [], attach = {}, gsub = [], gpos = [], axes = 1, ranges = false }) {
  const all = sorted(Object.keys(chars));
  const id = (c) => {
    const g = all.indexOf(c.codePointAt(0)) + 1;
    if (!g) throw new Error(`no glyph for ${JSON.stringify(c)}`);
    return g;
  };
  // Coverage is in the order of the glyphs, and so is everything that goes by it.
  const order = (list) => [...new Set(list)].sort((a, b) => id(a) - id(b));
  const cover = (list) => { const g = order(list).map(id); return ranges ? u16(2, g.length, ...g.flatMap((x, i) => [x, x, i])) : u16(1, g.length, ...g); };
  const kinds = (list) => u16(2, list.length, ...list.map(([c, k]) => [id(c), id(c), k]).sort(([a], [b]) => a - b).flat());
  const word = (tag) => [0, 2].map((i) => Buffer.from(tag).readUInt16BE(i));

  /** The strings `keys` by their first characters: a set for each of these. */
  const starts = (keys, set) => {
    const first = order(keys.map((s) => [...s][0]));
    return [cover(first), first.map((c) => set(keys.filter((s) => [...s][0] === c)))];
  };

  /** Subtables of a context, and 1 when it looks behind or ahead: that is the next type. */
  const context = (rules) => {
    const more = rules.some((r) => r.back || r.ahead);
    const { format } = rules[0];
    // The file has what is behind nearest first.
    const lists = rules.map(({ back = [], input, ahead = [] }) => [[...back].reverse(), [...input], [...ahead]]);
    const runs = rules.map(({ run = [] }) => run);
    if (format === 3) return [more, lists.map((list, r) => {
      const [b, i, a] = list.map((l) => [l.length, ...l.map(cover)]);
      return more ? pack(3, ...b, ...i, ...a, runs[r].length, ...runs[r].flat()) : pack(3, i[0], runs[r].length, ...i.slice(1), ...runs[r].flat());
    })];
    const classes = [0, 1, 2].map((k) => [...new Set(lists.flatMap((l) => l[k]))]);
    const number = (s, k) => (format === 1 ? id(s) : classes[k].indexOf(s) + 1);
    const rule = (r) => {
      const [b, [, ...i], a] = lists[r].map((l, k) => l.map((s) => number(s, k)));
      const run = runs[r];
      return more ? u16(b.length, ...b, i.length + 1, ...i, a.length, ...a, run.length, ...run.flat()) : u16(i.length + 1, run.length, ...i, ...run.flat());
    };
    const set = (n) => {
      const list = lists.flatMap(([, i], r) => (number(i[0], 1) === n ? [rule(r)] : []));
      return list.length ? pack(list.length, ...list) : null;
    };
    const first = order(lists.flatMap(([, i]) => (format === 1 ? [...i[0]][0] : [...i[0]])));
    if (format === 1) return [more, [pack(1, cover(first), first.length, ...first.map((c) => set(id(c))))]];
    const defs = classes.map((list) => kinds(list.flatMap((s, k) => [...s].map((c) => [c, k + 1]))));
    // Class 0, of all that no string has, starts nothing.
    return [more, [pack(2, cover(first), ...(more ? defs : [defs[1]]), classes[1].length + 1, null, ...classes[1].map((_, k) => set(k + 1)))]];
  };

  const deltas = [];
  const device = (d) => u16(0, deltas.push(d) - 1, 0x8000);
  const anchor = (a) => a && (a.length > 2 ? pack(3, a[0], a[1], device(a[2]), device(a[3])) : u16(1, ...a));

  /** Marks on bases (type 4), on ligatures (5) or on marks (6). */
  const attached = (type, { bases, marks }) => {
    const [on, over] = [bases, marks].map((of) => order(Object.keys(of)));
    const parts = on.map((c) => (type === 5 ? bases[c] : [bases[c]]));
    const count = Math.max(...over.map((c) => marks[c][0] + 1), ...parts.flat().map((list) => list.length));
    const anchors = parts.map((list) => list.flatMap((row) => Array.from({ length: count }, (_, k) => anchor(row[k]))));
    return pack(1, cover(over), cover(on), count, pack(over.length, ...over.flatMap((c) => [marks[c][0], anchor(marks[c].slice(1))])),
      pack(on.length, ...(type === 5 ? anchors.map((list, k) => pack(parts[k].length, ...list)) : anchors.flat())));
  };

  /** Type and subtables of a lookup. */
  const lookup = (l, inGpos) => {
    if (l.context) {
      const [more, list] = context([l.context].flat());
      return [(inGpos ? 7 : 5) + more, list];
    }
    if (l.mark) {
      const kind = l.kind ?? l.mark.kind ?? 4;
      return [kind, [attached(kind, l.mark)]];
    }
    if (l.markLigature) return [5, [attached(5, l.markLigature)]];
    if (l.ligature) {
      const long = (s) => [...s].length;
      const [first, list] = starts(Object.keys(l.ligature), (keys) => pack(keys.length, ...keys.sort((a, b) => long(b) - long(a))
        .map((s) => u16(id(l.ligature[s]), long(s), ...[...s].slice(1).map(id)))));
      return [4, [pack(1, first, list.length, ...list)]];
    }
    if (l.pair) {
      const second = (s) => id([...s][1]);
      const [first, list] = starts(Object.keys(l.pair), (keys) => u16(keys.length, ...keys.sort((a, b) => second(a) - second(b))
        .flatMap((s) => [second(s), l.pair[s], ...(l.advance ? [] : [l.pair[s]])])));
      return [2, [pack(1, first, l.advance ? 4 : 5, 0, list.length, ...list)]];
    }
    const to = l.single ?? l.many ?? l.move ?? l.curs;
    if (!to) throw new Error(`a lookup without a kind: ${Object.keys(l)}`);
    const from = order(Object.keys(to));
    const rows = from.map((c) => to[c]);
    if (l.single) return [1, [pack(2, cover(from), rows.length, ...rows.map(id))]];
    if (l.many) return [2, [pack(1, cover(from), rows.length, ...rows.map((s) => u16([...s].length, ...[...s].map(id))))]];
    if (l.move) return [1, [pack(2, cover(from), 7, rows.length, ...rows.flat())]];
    return [3, [pack(1, cover(from), rows.length, ...rows.flatMap(({ entry, exit }) => [anchor(entry), anchor(exit)]))]];
  };

  const table = (lookups, far) => {
    const list = lookups.map((l) => {
      const [kind, parts] = lookup(l, far === 9);
      const subtables = l.far ? parts.map((b) => Buffer.concat([u16(1, kind), u32(8), b])) : parts;
      const filter = l.set === undefined ? [] : [l.set];
      return pack(l.far ? far : kind, (l.flag ?? 0) | (filter.length && 0x10), subtables.length, ...subtables, ...filter);
    });
    const tags = [...new Set(lookups.flatMap(({ tag }) => tag ?? []))].sort();
    const features = tags.flatMap((tag) => {
      const uses = lookups.flatMap((l, i) => (l.tag === tag ? [i] : []));
      return [...word(tag), pack(0, uses.length, ...uses)];
    });
    return pack(1, 0, pack(1, ...word(script), pack(u16(0, 0xffff, tags.length, ...tags.keys()), 0)), pack(tags.length, ...features), pack(list.length, ...list));
  };

  const out = {};
  if (gsub.length) out.GSUB = table(gsub, 7);
  if (gpos.length) out.GPOS = table(gpos, 9);
  const classes = Object.entries(attach);
  if (marks.length || ligatures.length || sets.length || classes.length || deltas.length) {
    const kind = (c) => ([...marks].includes(c) ? 3 : [...ligatures].includes(c) ? 2 : 1);
    const store = () => pack(1, 0, u16(axes, 1, 0, 0x4000, 0x4000, ...Array(axes * 3 - 3).fill(0)), 1, 0, u16(deltas.length, 1, 1, 0, ...deltas));
    // Places of four bytes are a 0 and one of two bytes.
    out.GDEF = pack(1, deltas.length ? 3 : sets.length ? 2 : 0, kinds(all.map((cp) => String.fromCodePoint(cp)).map((c) => [c, kind(c)])), 0, 0,
      classes.length ? kinds(classes) : null,
      ...(sets.length || deltas.length ? [sets.length ? pack(1, sets.length, ...sets.flatMap((s) => [0, cover(s)])) : null] : []),
      ...(deltas.length ? [0, store()] : []));
  }
  return out;
}

/**
 * The `GSUB` or `GPOS` table `table` with `FeatureVariations`: where each axis in `at`, by its number, is between two places, the
 * features `uses`, by their numbers, have these lookups, as in `{ at: { 0: [0.5, 1] }, uses: { 0: [1] } }`. The first that fits counts.
 */
export function choices(table, list) {
  const wide = (head, parts) => {
    let at = head.length + parts.length * 4;
    return Buffer.concat([head, u32(...parts.map((b) => (at += b.length) - b.length)), ...parts]);
  };
  const parts = list.flatMap(({ at, uses }) => {
    const features = Object.entries(uses).map(([i, lookups]) => [i, u16(0, lookups.length, ...lookups)]);
    let to = 6 + features.length * 6;
    return [
      wide(u16(Object.keys(at).length), Object.entries(at).map(([axis, [lo, hi]]) => u16(1, axis, lo * 16384, hi * 16384))),
      Buffer.concat([u16(1, 0, features.length), ...features.flatMap(([i, b]) => [u16(i), u32((to += b.length) - b.length)]), ...features.map(([, b]) => b)]),
    ];
  });
  const lists = [4, 6, 8].map((i) => table.readUInt16BE(i) + 4);
  return Buffer.concat([u16(1, 1, ...lists), u32(table.length + 4), table.subarray(10), wide(Buffer.concat([u16(1, 0), u32(list.length)]), parts)]);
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

/**
 * `COLR` and `CPAL` for a font with the characters `chars`: `layers` says for a character of which others it is made, from the
 * bottom up, each with the number of its colour in `palette` (red, green, blue, alpha), or 65535 for that of the text.
 */
export function colours(chars, layers, palette) {
  const { id, first } = glyphs(chars, Object.keys(layers));
  const lists = first.map((g) => Object.entries(layers).find(([c]) => id(c) === g)[1]);
  let from = 0;
  const base = first.map((g, i) => u16(g, (from += lists[i].length) - lists[i].length, lists[i].length));
  return {
    COLR: Buffer.concat([u16(0, first.length), u32(14, 14 + first.length * 6), u16(from), ...base, ...lists.flat().map(([c, colour]) => u16(id(c), colour))]),
    CPAL: Buffer.concat([u16(0, palette.length, 1, palette.length), u32(14), u16(0), ...palette.map(([r, g, b, a]) => Buffer.from([b, g, r, a]))]),
  };
}

/** What the kinds of paint have after their number: `p`aint, `l`ine of colours, `t`ransform, `g`lyph, `b`yte, share (`f`) or two bytes. */
const PAINTS = { 2: "2f", 4: "l222222", 6: "l222222", 8: "l22ff", 10: "pg", 11: "g", 12: "pt", 14: "p22", 16: "pff", 18: "pff22", 20: "pf", 22: "pf22", 24: "pf", 26: "pf22", 28: "pff", 30: "pff22", 32: "pbp" };

/**
 * The same with version 1 of `COLR`, where `drawn` has a paint for each character: a list of its kind and what that has, as in
 * `[10, [2, 0, 1], "a"]` for the shape of `a` in the first colour. Paint 1 has the paints of its layers. A line of colours is
 * `[extend, [place, colour, opacity], ...]`. Kinds that vary have the number of their first move at the end, one of the rows `moves`
 * (see `gdef`), and so do their stops and transforms; `map` says for each number which row that is.
 */
export function paints(chars, drawn, palette, { flat = {}, moves, axes = 1, map } = {}) {
  const { id, first } = glyphs(chars, Object.keys(drawn));
  const old = colours(chars, flat, palette);
  const share = (v) => u16(Math.round(v * 16384));
  const own = (v) => (v === undefined ? u16() : u32(v));
  const u24 = (v) => u32(v).subarray(1);
  const layers = [];
  const paint = ([kind, ...v]) => {
    if (kind === 1) {
      const from = layers.length;
      layers.push(...v.map(() => null));
      v.forEach((p, i) => (layers[from + i] = paint(p)));
      return Buffer.concat([Buffer.from([1, v.length]), u32(from)]);
    }
    const parts = [...(PAINTS[kind] ?? PAINTS[kind - 1])].map((c, i) => {
      if (c === "p") return { far: paint(v[i]) };
      if (c === "l") return { far: Buffer.concat([Buffer.from([v[i][0]]), u16(v[i].length - 1), ...v[i].slice(1).map(([at, colour, a, move]) => Buffer.concat([share(at), u16(colour), share(a), own(move)]))]) };
      if (c === "t") return { far: Buffer.concat([u32(...v[i].slice(0, 6).map((x) => Math.round(x * 65536))), own(v[i][6])]) };
      return c === "g" ? u16(id(v[i])) : c === "b" ? Buffer.from([v[i]]) : c === "f" ? share(v[i]) : u16(v[i]);
    });
    if (v.length > parts.length) parts.push(u32(v[parts.length]));
    let at = 1 + parts.reduce((n, b) => n + (b.far ? 3 : b.length), 0);
    return Buffer.concat([Buffer.from([kind]), ...parts.map((b) => (b.far ? u24((at += b.far.length) - b.far.length) : b)), ...parts.flatMap((b) => b.far ?? [])]);
  };
  const list = (heads, parts, n) => {
    let at = 4 + parts.length * n;
    return Buffer.concat([u32(parts.length), ...parts.flatMap((b, i) => [heads[i] ?? u16(), u32((at += b.length) - b.length)]), ...parts]);
  };
  const base = list(first.map((g) => u16(g)), first.map((g) => paint(Object.entries(drawn).find(([c]) => id(c) === g)[1])), 6);
  const more = [old.COLR.subarray(14), base, list([], layers, 4), map ? Buffer.concat([Buffer.from([0, 0x1f]), u16(map.length, ...map)]) : u16(), moves ? gdef(moves, axes).subarray(18) : u16()];
  let at = 34;
  const [, baseAt, layerAt, mapAt, storeAt] = more.map((b) => (b.length ? (at += b.length) - b.length : 0));
  const n = Object.keys(flat).length;
  return { CPAL: old.CPAL, COLR: Buffer.concat([u16(1, n), u32(34, 34 + n * 6), old.COLR.subarray(12, 14), u32(baseAt, layerAt, 0, mapAt, storeAt), ...more]) };
}

/**
 * The tables of a font whose glyphs are pictures, without outlines: `files` has a PNG file for a character. They are for `size` px,
 * and each is [width, height, left, top] of `boxes`, or `box`. With `long` they have metrics for vertical text too.
 */
export function pictures(chars, files, { size = 100, box = [100, 100, 0, 80], boxes = {}, long = false } = {}) {
  const { id, first } = glyphs(chars, Object.keys(files));
  const data = first.map((g) => {
    const [c, file] = Object.entries(files).find(([c]) => id(c) === g);
    const [w, h, x, y] = boxes[c] ?? box;
    return Buffer.concat([Buffer.from([h, w, x & 255, y & 255, size, ...(long ? [0, 0, size] : [])]), u32(file.length), file]);
  });
  // One list for each run of glyphs, behind the smaller pictures that no one wants.
  const runs = [];
  first.forEach((g, i) => (g === runs.at(-1)?.at(-1) + 1 ? runs.at(-1).push(g) : runs.push([g])));
  let at = 4, k = 0, sub = runs.length * 8;
  const heads = [], subs = runs.map((run) => {
    heads.push(u16(run[0], run.at(-1)), u32(sub));
    const start = at;
    const list = Buffer.concat([u16(1, long ? 18 : 17), u32(start), u32(...run.map(() => (at += data[k].length, at - start - data[k++].length)), at - start)]);
    sub += list.length;
    return list;
  });
  const lists = Buffer.concat([...heads, ...subs]);
  const strike = (px, from, n, count) => Buffer.concat([u32(from, n, count, 0), Buffer.alloc(24), u16(first[0], first.at(-1)), Buffer.from([px, px, 32, 1])]);
  return { glyf: u16(), loca: u16(), CBDT: Buffer.concat([u16(3, 0), ...data]), CBLC: Buffer.concat([u16(3, 0), u32(2), strike(20, 104, 0, 0), strike(size, 104, lists.length, runs.length), lists]) };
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

/** A collection of the fonts `files`: all their lists of tables come first. */
export function collection(files) {
  const size = (b) => 12 + b.readUInt16BE(4) * 16;
  const heads = files.map((b) => Buffer.from(b.subarray(0, size(b))));
  let place = 12 + files.length * 4;
  const places = heads.map((b) => (place += b.length) - b.length);
  heads.forEach((b, i) => {
    for (let p = 20; p < b.length; p += 16) b.writeUInt32BE(b.readUInt32BE(p) - b.length + place, p);
    place += files[i].length - b.length;
  });
  return Buffer.concat([Buffer.from("ttcf"), u32(0x10000, files.length, ...places), ...heads, ...files.map((b, i) => b.subarray(heads[i].length))]);
}

/** Numbers as CFF writes them. */
const cffNumbers = (...list) => Buffer.concat(list.map((v) => (v >= -107 && v <= 107 ? Buffer.from([v + 139]) : v % 1 ? Buffer.concat([Buffer.from([255]), u32(v * 65536)]) : v >= 108 && v <= 1131 ? Buffer.from([247 + ((v - 108) >> 8), (v - 108) & 255])
  : v <= -108 && v >= -1131 ? Buffer.from([251 + ((-v - 108) >> 8), (-v - 108) & 255]) : Buffer.concat([Buffer.from([28]), u16(v)]))));

/**
 * An OpenType font with CFF outlines: boxes as in the others, 700 high. They use subroutines, hints and a width in front.
 * With `cid` it is CID-keyed: glyphs have numbers of their own that are not their places, and every other one belongs to a second
 * dictionary, whose subroutine makes it 350 high. With `cff2` it is variable: each box gets 100 wider up to weight 900, and every
 * other one gets 50 narrower down to 100 as well. `inks` has charstrings of its own for some characters.
 */
export function otf({ widths, name = "BoxOTF", cid = false, cff2 = false, inks = {}, more = {} }) {
  const t = tables({ widths, name, more });
  delete t.glyf;
  delete t.loca;
  const chars = sorted(Object.keys(widths)).map((cp) => String.fromCodePoint(cp));
  const all = [500, ...chars.map((c) => widths[c])];
  const n = all.length;
  const index = (items) => {
    const count = cff2 ? u32(items.length) : u16(items.length);
    if (!items.length) return count;
    const offs = [1];
    for (const it of items) offs.push(offs.at(-1) + it.length);
    return Buffer.concat([count, Buffer.from([2]), u16(...offs), ...items]);
  };
  const long = (v) => Buffer.concat([Buffer.from([29]), u32(v)]);
  const op = (...b) => Buffer.from(b);
  const end = cff2 ? [] : [op(11)];
  const drawn = all.map((w, g) => {
    if (inks[chars[g - 1]]) return Buffer.from(inks[chars[g - 1]]);
    const by = w - 100;
    const wide = (sign) => (!cff2 ? cffNumbers(sign * by) : g % 2 ? Buffer.concat([cffNumbers(1), op(15), cffNumbers(sign * by, sign * 100, sign * -50, 1), op(16)]) : Buffer.concat([cffNumbers(sign * by, sign * 100, 1), op(16)]));
    const last = wide(-1);
    // Only the first number may come with a choice of its moves.
    const back = cff2 && g % 2 ? last.subarray(2) : last;
    const first = Buffer.concat([...(cff2 && g % 2 ? [wide(1).subarray(0, 2)] : []), cffNumbers(...(cff2 ? [] : [w]), 0, 700), op(18), cffNumbers(50, 100), op(19, 0xc0), cffNumbers(50, 0), op(21)]);
    return Buffer.concat([first, cff2 && g % 2 ? wide(1).subarray(2) : wide(1), cffNumbers(-107), op(10), back, cffNumbers(-107), op(29), op(...(cff2 ? [] : [14]))]);
  });
  const charstrings = index(drawn);
  const shared = index([Buffer.concat([op(6), ...end])]);
  // What is private to a dictionary: a number that nobody needs, and the subroutines four bytes in.
  const own = [700, ...(cid ? [350] : [])].map((h) => Buffer.concat([cffNumbers(20), op(20), cffNumbers(4), op(19), index([Buffer.concat([cffNumbers(h), op(6), ...end])])]));
  const head = cff2 ? op(2, 0, 5) : op(1, 0, 4, 2);
  // Regions of the axis: up from the middle, and down from it. The first set knows one, the second both.
  const regions = u16(1, 2, 0, 16384, 16384, -16384, -16384, 0);
  const sets = [u16(0, 0, 1, 0), u16(0, 0, 2, 0, 1)];
  const list = (s, r = regions) => { let at = 8 + s.length * 4 + r.length; return Buffer.concat([u16(1), u32(8 + s.length * 4), u16(s.length), u32(...s.map((x) => (at += x.length) - x.length)), r, ...s]); };
  const vary = list(sets);
  const parts = {
    // Numbers from 1000 on, in one range.
    charset: cid ? Buffer.concat([op(2), u16(1000, n - 2)]) : op(),
    select: cid ? Buffer.concat([op(3), u16(n), ...all.map((_, g) => Buffer.concat([u16(g), op(g % 2)])), u16(n)]) : op(),
    store: cff2 ? Buffer.concat([u16(vary.length), vary]) : op(),
    charstrings,
    ...Object.fromEntries(own.map((b, k) => [`own${k}`, b])),
  };
  const place = {};
  const priv = (k) => Buffer.concat([long(4), long(place[`own${k}`] ?? 0), op(18)]);
  const fonts = () => index(own.map((_, k) => priv(k)));
  if (cid || cff2) parts.fonts = fonts();
  const top = () => Buffer.concat([
    ...(cid ? [cffNumbers(391, 392, 0), op(12, 30), long(place.charset ?? 0), op(15), long(place.select ?? 0), op(12, 37)] : []),
    ...(cff2 ? [long(place.store ?? 0), op(24)] : []),
    ...(cid || cff2 ? [long(place.fonts ?? 0), op(12, 36)] : [priv(0)]), long(place.charstrings ?? 0), op(17),
  ]);
  const start = () => (cff2 ? [head, u16(top().length), top(), shared] : [head, index([Buffer.from(name)]), index([top()]), index(cid ? [Buffer.from("Adobe"), Buffer.from("Identity")] : []), shared]);
  let at = Buffer.concat(start()).length;
  for (const [key, b] of Object.entries(parts)) at = (place[key] = at) + b.length;
  if (parts.fonts) parts.fonts = fonts();
  t[cff2 ? "CFF2" : "CFF "] = Buffer.concat([...start(), ...Object.values(parts)]);
  if (cff2) {
    // The width of every glyph follows the first and only item of moves.
    const moves = list([Buffer.concat([u16(1, 0, 2, 0, 1), op(100, 256 - 50)])]);
    t.fvar ??= variations({}, { axes: { wght: [100, 400, 900] } }).fvar;
    t.HVAR ??= Buffer.concat([u16(1, 0), u32(20, 20 + moves.length, 0, 0), moves, op(0, 0), u16(1), op(0)]);
  }
  const tags = Object.entries(t).sort(([a], [b]) => (a < b ? -1 : 1));
  at = 12 + tags.length * 16;
  const dir = [Buffer.from("OTTO"), u16(tags.length, 64, 2, 32)];
  for (const [tag, data] of tags) {
    dir.push(Buffer.from(tag), u32(0, at, data.length));
    at += pad(data).length;
  }
  return Buffer.concat([...dir, ...tags.map(([, data]) => pad(data))]);
}

/** What a CFF font without subroutines draws: `{ sid, path }` for each glyph, where `path` has the numbers and the operators in words. */
export function drawings(file) {
  const table = (tag) => { for (let p = 12; ; p += 16) if (file.toString("latin1", p, p + 4) === tag) return file.subarray(file.readUInt32BE(p + 8), file.readUInt32BE(p + 8) + file.readUInt32BE(p + 12)); };
  const t = table("CFF ");
  const items = (at) => {
    const count = t.readUInt16BE(at), size = t[at + 2], off = (i) => t.readUIntBE(at + 3 + i * size, size), base = at + 2 + (count + 1) * size;
    if (!count) return Object.assign([], { end: at + 2 });
    return Object.assign(Array.from({ length: count }, (_, i) => t.subarray(base + off(i), base + off(i + 1))), { end: base + off(count) });
  };
  const words = { 4: "vmoveto", 5: "rlineto", 6: "hlineto", 7: "vlineto", 8: "rrcurveto", 14: "endchar", 15: "charset", 17: "charstrings", 18: "private", 21: "rmoveto", 22: "hmoveto", 24: "rcurveline", 25: "rlinecurve", 26: "vvcurveto", 27: "hhcurveto", 30: "vhcurveto", 31: "hvcurveto", 3079: "matrix", 3106: "hflex", 3107: "flex", 3108: "hflex1", 3109: "flex1" };
  const read = (b) => {
    const out = [];
    for (let i = 0; i < b.length; ) {
      const c = b[i++];
      if (c === 28) out.push(b.readInt16BE((i += 2) - 2));
      else if (c === 29) out.push(b.readInt32BE((i += 4) - 4));
      else if (c === 30) { let s = ""; do s += b.subarray(i, i + 1).toString("hex"); while (!s.endsWith("f") && b[i++] !== undefined && !s.endsWith("ff")); out.push(+s.replace(/f+$/, "").replace("c", "e-").replace("a", ".")); }
      else if (c === 255) out.push(b.readInt32BE((i += 4) - 4) / 65536);
      else if (c >= 251) out.push(-(c - 251) * 256 - b[i++] - 108);
      else if (c >= 247) out.push((c - 247) * 256 + b[i++] + 108);
      else if (c >= 32) out.push(c - 139);
      else out.push(words[c === 12 ? 3072 + b[i++] : c] ?? `?${c}`);
    }
    return out;
  };
  const names = items(t[2]), tops = items(names.end), strings = items(tops.end);
  const top = read(tops[0]), of = (word) => top[top.indexOf(word) - 1];
  return items(of("charstrings")).map((b, g) => ({ sid: g && t.readUInt16BE(of("charset") + g * 2 - 1), path: read(b).join(" ") }));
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
