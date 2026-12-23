// Every kind of PNG, checked pixel by pixel in the PDF.
import assert from "node:assert/strict";
import { test } from "node:test";
import zlib from "node:zlib";
import { pdf } from "../js/mod.js";
import { objects, read } from "./read.mjs";

const W = 13, H = 11;
const COMPS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
const PALETTE = Buffer.from(Array.from({ length: 256 * 3 }, (_, i) => (i * 37) & 255));

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
};

/** Samples of pixel (x, y), each `depth` bits wide. */
const sample = (x, y, c, depth) => ((x * 7919 + y * 104729 + c * 15485863 + x * y * 31) >>> 3) % 2 ** depth;

const paeth = (a, b, c) => {
  const [p, q, r] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
  return p <= q && p <= r ? a : q <= r ? b : c;
};

/** Packs and filters the pixels `(x0 + i * dx, y0 + j * dy)`; the filters take turns. */
function pack(type, depth, [x0, y0, dx, dy]) {
  const n = COMPS[type], w = Math.ceil((W - x0) / dx), h = Math.ceil((H - y0) / dy);
  if (w <= 0 || h <= 0) return Buffer.alloc(0);
  const size = Math.ceil((w * n * depth) / 8), step = Math.max(1, (n * depth) >> 3);
  let up = Buffer.alloc(size);
  const rows = [];
  for (let j = 0; j < h; j++) {
    const row = Buffer.alloc(size);
    for (let k = 0; k < w * n; k++) {
      const v = sample(x0 + Math.floor(k / n) * dx, y0 + j * dy, k % n, depth);
      if (depth === 16) row.writeUInt16BE(v, k * 2);
      else row[(k * depth) >> 3] |= v << (8 - depth - ((k * depth) % 8));
    }
    const how = j % 5;
    const out = Buffer.alloc(size + 1);
    out[0] = how;
    for (let k = 0; k < size; k++) {
      const a = k >= step ? row[k - step] : 0, b = up[k], c = k >= step ? up[k - step] : 0;
      out[k + 1] = row[k] - [0, a, b, (a + b) >> 1, paeth(a, b, c)][how];
    }
    rows.push(out);
    up = row;
  }
  return Buffer.concat(rows);
}

function png(type, depth, { lace, trns, level = 9 }) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0);
  head.writeUInt32BE(H, 4);
  head.set([depth, type, 0, 0, lace ? 1 : 0], 8);
  const raw = Buffer.concat((lace ? PASSES : [[0, 0, 1, 1]]).map((p) => pack(type, depth, p)));
  const data = zlib.deflateSync(raw, { level });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), ...(type === 3 ? [chunk("PLTE", PALETTE.subarray(0, 3 * 2 ** depth))] : []),
    ...(trns ? [chunk("tRNS", trns)] : []), chunk("IDAT", data.subarray(0, 40)), chunk("IDAT", data.subarray(40)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** What pixel (x, y) looks like as [r, g, b, a], 8 bits each. */
function pixel(x, y, type, depth, trns) {
  const v = Array.from({ length: COMPS[type] }, (_, c) => sample(x, y, c, depth));
  const to8 = (n) => (depth === 16 ? n >> 8 : Math.floor((n * 255) / (2 ** depth - 1)));
  if (type === 3) return [...PALETTE.subarray(v[0] * 3, v[0] * 3 + 3), trns?.[v[0]] ?? 255];
  const key = trns && type < 3 && v.every((n, c) => (depth === 16 ? n >> 8 === trns[c * 2] : n === trns.readUInt16BE(c * 2)));
  const rgb = v.slice(0, type === 2 || type === 6 ? 3 : 1).map(to8);
  return [...(rgb.length === 1 ? [rgb[0], rgb[0], rgb[0]] : rgb), type === 4 || type === 6 ? to8(v.at(-1)) : key ? 0 : 255];
}

const num = (dict, key) => +(new RegExp(`/${key} (\\d+)`).exec(dict)?.[1] ?? 0);

/** Samples of an image object, with the PNG prediction undone. */
function samples(o) {
  const n = num(o.dict, "Colors"), bits = +/Colors \d+\/BitsPerComponent (\d+)/.exec(o.dict)[1];
  const size = Math.ceil((W * n * bits) / 8), step = Math.max(1, (n * bits) >> 3);
  const raw = o.data;
  assert.equal(raw.length, (size + 1) * H);
  const out = [];
  let up = Buffer.alloc(size);
  for (let y = 0; y < H; y++) {
    const line = raw.subarray(y * (size + 1), (y + 1) * (size + 1));
    const row = Buffer.alloc(size);
    for (let k = 0; k < size; k++) {
      const a = k >= step ? row[k - step] : 0, b = up[k], c = k >= step ? up[k - step] : 0;
      row[k] = line[k + 1] + [0, a, b, (a + b) >> 1, paeth(a, b, c)][line[0]];
    }
    up = row;
    out.push(Array.from({ length: W * n }, (_, k) => (bits === 16 ? row[k * 2] : bits === 8 ? row[k] : (row[(k * bits) >> 3] >> (8 - bits - ((k * bits) % 8))) & (2 ** bits - 1))));
  }
  return { n, bits, out };
}

/** The image of a PDF as [r, g, b, a] rows. */
function picture(bytes) {
  const all = objects(bytes).filter((o) => o && /Subtype\/Image/.test(o.dict));
  const main = all.find((o) => !/DeviceGray/.test(o.dict) || all.length === 1);
  const mask = all.find((o) => o !== main);
  const { n, bits, out } = samples(main);
  const pal = /\/Indexed\/DeviceRGB \d+<([0-9A-F]*)>/.exec(main.dict);
  const colors = pal && Buffer.from(pal[1], "hex");
  const alpha = mask && samples(mask).out;
  const full = bits < 8 ? 2 ** bits - 1 : 255;
  return out.map((row, y) => Array.from({ length: W }, (_, x) => {
    const v = row.slice(x * n, x * n + n).map((s) => (colors ? s : Math.floor((s * 255) / full)));
    return [...(colors ? colors.subarray(v[0] * 3, v[0] * 3 + 3) : n === 1 ? [v[0], v[0], v[0]] : v), alpha ? alpha[y][x] : 255];
  }));
}

const KINDS = [[0, 1], [0, 2], [0, 4], [0, 8], [0, 16], [2, 8], [2, 16], [3, 1], [3, 2], [3, 4], [3, 8], [4, 8], [4, 16], [6, 8], [6, 16]];
const u16 = (...v) => Buffer.concat(v.map((n) => Buffer.from([n >> 8, n & 255])));

for (const [type, depth] of KINDS) {
  test(`PNG colour type ${type}, ${depth} bits`, async () => {
    const keys = { 0: u16(sample(3, 4, 0, depth)), 2: u16(...[0, 1, 2].map((c) => sample(3, 4, c, depth))), 3: Buffer.from([0, 90, 200].slice(0, 2 ** depth)) };
    for (const lace of [false, true]) for (const trns of [undefined, keys[type]]) for (const level of [0, 1, 9]) {
      const data = png(type, depth, { lace, trns, level });
      const url = `data:image/png;base64,${data.toString("base64")}`;
      const seen = picture(await pdf(`<img src="${url}">`, { onWarning: (w) => assert.fail(w.message) }));
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        assert.deepEqual(seen[y][x], pixel(x, y, type, depth, trns), `pixel ${x},${y} lace ${lace} trns ${!!trns} level ${level}`);
      }
    }
  });
}

test("a data URI may be split over lines or use URL encoding", async () => {
  const data = png(6, 8, {});
  const text = data.toString("base64");
  const want = await pdf(`<img src="data:image/png;base64,${text}">`);
  for (const other of [text.replace(/(.{76})/g, "$1\n"), text.replace(/\+/g, "%2B").replace(/\//g, "%2F").replace(/=/g, "%3D"), text.replace(/=+$/, "")]) {
    assert.deepEqual(await pdf(`<img src="data:image/png;base64,${other}">`), want);
  }
});

test("object-position moves an image inside its box", async () => {
  // Where the upper left corner is when 100 x 60 px of the box are left over, as in Chromium.
  const cases = {
    "center": [50, 30], "initial": [50, 30], "top": [50, 0], "left": [0, 30], "right bottom": [100, 60], "0 0": [0, 0],
    "10px 5px": [10, 5], "right 5px bottom 3px": [95, 57], "25% 75%": [25, 45],
  };
  const url = "data:image/png;base64," + png(2, 8, {}).toString("base64");
  for (const [css, at] of Object.entries(cases)) {
    const style = `display:block;width:${W + 100}px;height:${H + 60}px;object-fit:none;object-position:${css}`;
    const bytes = await pdf(`<body style="margin:0"><img src="${url}" style="${style}">`, { width: 400, height: 400, tagged: false, onWarning: assert.fail });
    const { pages, height } = read(bytes);
    const m = pages[0].images[0];
    assert.deepEqual([m.x / 0.75, (height - m.y - m.h) / 0.75].map(Math.round), at, css);
  }
});
