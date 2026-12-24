// Every kind of PNG and GIF, checked pixel by pixel in the PDF.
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
function pack(type, depth, [x0, y0, dx, dy], [W, H]) {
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

function png(type, depth, { lace, trns, level = 9, size = [W, H] }) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size[0], 0);
  head.writeUInt32BE(size[1], 4);
  head.set([depth, type, 0, 0, lace ? 1 : 0], 8);
  const raw = Buffer.concat((lace ? PASSES : [[0, 0, 1, 1]]).map((p) => pack(type, depth, p, size)));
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
  const W = num(o.dict, "Width"), H = num(o.dict, "Height");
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
  return out.map((row, y) => Array.from({ length: row.length / n }, (_, x) => {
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
      const bytes = await pdf(`<img src="${url}">`, { tagged: false, onWarning: (w) => assert.fail(w.message) });
      const seen = picture(bytes);
      if (type < 4 && !trns) assert.ok(!objects(bytes).some((o) => /\/SMask/.test(o?.dict)), "an opaque image needs no mask");
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        assert.deepEqual(seen[y][x], pixel(x, y, type, depth, trns), `pixel ${x},${y} lace ${lace} trns ${!!trns} level ${level}`);
      }
    }
  });
}

const u16le = (...v) => Buffer.concat(v.map((n) => Buffer.from([n & 255, n >> 8])));

/** LZW codes for `pixels`. A full table is cleared, or kept to the end with `keep`. */
function lzw(pixels, bits, keep) {
  const clear = 1 << bits, out = [];
  let buf = 0, have = 0, size = bits + 1, next = clear + 2, table = new Map();
  const put = (code) => {
    buf |= code << have;
    for (have += size; have >= 8; have -= 8, buf >>= 8) out.push(buf & 255);
  };
  put(clear);
  let last = pixels[0];
  for (const p of pixels.slice(1)) {
    const key = last * 256 + p;
    if (table.has(key)) {
      last = table.get(key);
      continue;
    }
    put(last);
    last = p;
    if (next < 4096) {
      table.set(key, next);
      if (next++ === 1 << size) size++;
    } else if (!keep) {
      put(clear);
      [table, next, size] = [new Map(), clear + 2, bits + 1];
    }
  }
  put(last);
  if (next === 1 << size && size < 12) size++;
  put(clear + 1);
  return Buffer.from([...out, buf & 255]);
}

const blocks = (data) => Buffer.concat([...Array.from({ length: Math.ceil(data.length / 255) }, (_, k) => data.subarray(k * 255, k * 255 + 255)).flatMap((b) => [Buffer.from([b.length]), b]), Buffer.from([0])]);
const colors = (n, by) => Buffer.from(Array.from({ length: n * 3 }, (_, i) => (i * by + 11) & 255));

/** A GIF whose first frame has the colours `pixel(x, y)`, on a screen of `W` by `H`. */
function gif({ W, H, frame: [x0, y0, w, h] = [0, 0, W, H], bits, global, local, lace, see, pixel, keep }) {
  const rows = [...Array(h).keys()];
  if (lace) rows.sort((a, b) => [0, 3, 2, 3, 1, 3, 2, 3][a % 8] - [0, 3, 2, 3, 1, 3, 2, 3][b % 8] || a - b);
  const flags = (pal) => (pal ? 127 + Math.log2(pal.length / 3) : 0);
  const frame = (px) => Buffer.concat([Buffer.from([0x2c]), u16le(x0, y0, w, h), Buffer.from([flags(local) | (lace ? 64 : 0)]), local ?? "", Buffer.from([bits]), blocks(lzw(px, bits, keep))].map((b) => Buffer.from(b)));
  return Buffer.concat([
    Buffer.from("GIF89a"), u16le(W, H), Buffer.from([flags(global), 1, 0]), global ?? Buffer.alloc(0), Buffer.from("\x21\xff\x0bNETSCAPE2.0\x03\x01\0\0\0", "latin1"),
    ...(see == null ? [] : [Buffer.from([0x21, 0xf9, 4, 1, 0, 0, see, 0])]), frame(rows.flatMap((y) => Array.from({ length: w }, (_, x) => pixel(x, y)))),
    // A second one, which is not shown.
    frame(Array(w * h).fill(0)), Buffer.from([0x3b]),
  ]);
}

test("the first frame of a GIF", async () => {
  const flat = (x, y) => ((x >> 1) + (y >> 2)) % 8, noise = (x, y) => (Math.imul(x * 7919 + y * 104729 + 3, 48271) >>> 9) & 255;
  const cases = {
    "global palette": { W: 13, H: 11, bits: 3, global: colors(8, 37), pixel: flat },
    "local palette, interlaced, transparent": { W: 13, H: 11, bits: 2, global: colors(8, 37), local: colors(4, 91), lace: true, see: 2, pixel: (x, y) => flat(x, y) % 4 },
    "frame inside the screen": { W: 20, H: 17, frame: [5, 3, 9, 10], bits: 3, global: colors(8, 37), lace: true, pixel: flat },
    "frame beyond the screen": { W: 4, H: 30, frame: [3, 2, 9, 9], bits: 3, global: colors(8, 37), pixel: flat },
    "colours that the palette lacks": { W: 9, H: 9, bits: 3, global: colors(4, 37), pixel: flat },
    "no palette": { W: 5, H: 5, bits: 3, pixel: flat },
    "table that fills up": { W: 150, H: 90, bits: 8, global: colors(256, 37), pixel: noise },
    "full table that is kept": { W: 150, H: 90, bits: 8, global: colors(256, 37), see: 7, lace: true, keep: true, pixel: noise },
    "long strings": { W: 300, H: 200, bits: 2, global: colors(4, 37), pixel: (x, y) => (y === 150 ? x & 3 : 1) },
  };
  for (const [name, o] of Object.entries(cases)) {
    const seen = picture(await pdf("<img src=a.gif>", { tagged: false, assets: { "a.gif": gif(o) }, onWarning: (w) => assert.fail(w.message) }));
    const [x0, y0, w, h] = o.frame ?? [0, 0, o.W, o.H], pal = o.local ?? o.global ?? [];
    assert.deepEqual([seen[0].length, seen.length], [Math.max(o.W, x0 + w), Math.max(o.H, y0 + h)], name);
    const want = seen.map((row, y) => row.map((_, x) => {
      const c = x >= x0 && y >= y0 && x < x0 + w && y < y0 + h ? o.pixel(x - x0, y - y0) : o.see;
      return c === o.see ? [0, 0, 0, 0] : [0, 1, 2].map((k) => pal[c * 3 + k] ?? 0).concat(255);
    }));
    assert.deepEqual(seen, want, name);
  }
});

test("a damaged GIF shows the rows it has", async () => {
  const whole = gif({ W: 40, H: 40, bits: 3, global: colors(8, 37), pixel: (x, y) => (x * y) % 8 });
  const seen = async (data) => {
    const codes = [];
    const bytes = await pdf("<img src=a.gif>", { tagged: false, assets: { "a.gif": data }, onWarning: (w) => codes.push(w.code) });
    return [codes, codes.length ? [] : picture(bytes)];
  };
  const [none, rows] = await seen(whole.subarray(0, 200));
  const full = rows.findIndex((row) => row[0][3] === 0);
  assert.deepEqual(none, []);
  assert.ok(full > 5 && full < 35);
  assert.deepEqual(rows.slice(0, full), (await seen(whole))[1].slice(0, full));
  assert.ok(rows.slice(full).every((row) => row.every((p) => p[3] === 0)));
  // Nothing at all, codes that are too wide, and a screen that is too large.
  const wide = Buffer.from(whole), huge = Buffer.from(whole);
  wide[13 + 8 * 3 + 19 + 10] = 9;
  huge.writeUInt32LE(0xffffffff, 6);
  for (const data of [whole.subarray(0, 60), wide, huge]) assert.deepEqual((await seen(data))[0], ["bad_image"]);
});

test("WebP and AVIF are named", async () => {
  const seen = [];
  const webp = Buffer.from("RIFF\x24\0\0\0WEBPVP8L", "latin1"), avif = Buffer.from("\0\0\0\x20ftypavif\0\0\0\0", "latin1");
  await pdf(`<img src=a><img src=b><img src=webp.png><img src="data:image/webp;base64,${webp.toString("base64")}">`, {
    tagged: false, assets: { a: webp, b: avif, "webp.png": Buffer.from("text") }, onWarning: (w) => seen.push([w.code, /is (.*?);/.exec(w.message)[1]]),
  });
  assert.deepEqual(seen, [["bad_image", "WEBP"], ["bad_image", "avif"], ["bad_image", "damaged or unknown"], ["bad_image", "webp"]]);
});

test("a data URI may be split over lines or use URL encoding", async () => {
  const data = png(6, 8, {});
  const text = data.toString("base64");
  const want = await pdf(`<img src="data:image/png;base64,${text}">`, { tagged: false, metadata: { creationDate: null } });
  for (const other of [text.replace(/(.{76})/g, "$1\n"), text.replace(/\+/g, "%2B").replace(/\//g, "%2F").replace(/=/g, "%3D"), text.replace(/=+$/, "")]) {
    assert.deepEqual(await pdf(`<img src="data:image/png;base64,${other}">`, { tagged: false, metadata: { creationDate: null } }), want);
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

/** An 8-bit PNG whose rows `fill` writes. */
const makePng = (w, h, type, fill) => {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = type;
  const comps = COMPS[type];
  const stride = w * comps + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) fill(raw, y * stride + 1, y, w);
  const parts = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head)];
  if (type === 3) parts.push(chunk("PLTE", Buffer.from([20, 40, 60, 220, 200, 180])));
  parts.push(chunk("IDAT", zlib.deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
};

test("large images are unpacked in parts, which must not show", async () => {
  // More than the 32 KB that a match can reach back, in few long rows and in many short ones.
  for (const [size, type, depth] of [[[9001, 11], 4, 16], [[290, 301], 6, 8]]) {
    const want = Array.from({ length: size[1] }, (_, y) => Array.from({ length: size[0] }, (_, x) => pixel(x, y, type, depth).join()).join(" "));
    for (const lace of [false, true]) for (const level of [0, 9]) {
      const seen = picture(await pdf("<img src=a.png>", { tagged: false, assets: { "a.png": png(type, depth, { size, lace, level }) }, onWarning: (w) => assert.fail(w.message) }));
      const wrong = want.findIndex((row, y) => row !== seen[y].map((p) => p.join()).join(" "));
      assert.deepEqual([seen.length, wrong], [size[1], -1], `the first wrong row of ${size}, type ${type}, lace ${lace}, level ${level}`);
    }
  }
});

test("images of eight million pixels need little memory", async () => {
  const [W, H] = [3200, 2500];
  const row = Buffer.from(Array.from({ length: W * 4 }, (_, k) => (k & 3) * 60 + (k >> 7)));
  const rgba = makePng(W, H, 6, (buf, at, y) => row.copy(buf, at, 0, W * 4 - (y & 7)));
  // The rows after the first hundred are missing, but they take room as well.
  const strip = lzw(Array.from({ length: W * 100 }, (_, k) => (k >> 6) & 255), 8);
  const image = Buffer.concat([Buffer.from("GIF89a"), u16le(W, H), Buffer.from([0xf7, 0, 0]), colors(256, 37), Buffer.from([0x21, 0xf9, 4, 1, 0, 0, 3, 0, 0x2c]), u16le(0, 0, W, H), Buffer.from([0, 8]), blocks(strip), Buffer.from([0x3b])]);
  for (const data of [rgba, image]) for (const more of [{}, { maxImageDpi: 150 }]) {
    const bytes = await pdf('<img src=a style="width:300px">', { tagged: false, maxMemoryBytes: 20e6, assets: { a: data }, ...more, onWarning: (w) => assert.fail(w.message) });
    assert.match(Buffer.from(bytes).toString("latin1"), /\/SMask/);
  }
});

test("maxImageDpi downsamples PNG and GIF images to at most the asked resolution", async () => {
  // 3000 x 3000 RGB PNG printed at 300 x 300 CSS px (3.125 in) at 150 DPI -> <= 468 px.
  const big = makePng(3000, 3000, 2, (buf, at, y, w) => {
    for (let x = 0; x < w; x++) {
      buf[at + x * 3] = (x + y) & 255;
      buf[at + x * 3 + 1] = (x >> 4) & 255;
      buf[at + x * 3 + 2] = (y >> 4) & 255;
    }
  });
  const full = await pdf('<img src="big.png" style="width:300px;height:300px">', { tagged: false, assets: { "big.png": big } });
  const small = await pdf('<img src="big.png" style="width:300px;height:300px">', { tagged: false, maxImageDpi: 150, assets: { "big.png": big }, onWarning: (w) => assert.fail(w.message) });
  const imgObj = objects(small).find((o) => o?.dict.includes("/Subtype/Image"));
  const w = +/\/Width (\d+)/.exec(imgObj.dict)[1], h = +/\/Height (\d+)/.exec(imgObj.dict)[1];
  assert.ok(w <= Math.floor(300 / 96 * 150) && h <= Math.floor(300 / 96 * 150), `got ${w}x${h}`);
  assert.ok(w >= 400 && h >= 400, `too small: ${w}x${h}`);
  assert.ok(small.length < full.length / 4, `expected much smaller PDF (${small.length} vs ${full.length})`);

  // RGBA PNG: averages both RGB and alpha SMask cleanly.
  const rgba = makePng(80, 80, 6, (buf, at, y, w) => {
    for (let x = 0; x < w; x++) {
      const dark = (x + y) & 1;
      buf[at + x * 4] = dark ? 40 : 200;
      buf[at + x * 4 + 1] = dark ? 80 : 160;
      buf[at + x * 4 + 2] = 100;
      buf[at + x * 4 + 3] = dark ? 50 : 250;
    }
  });
  const rgbaPdf = await pdf('<img src="a.png" style="width:20px;height:20px">', { tagged: false, maxImageDpi: 96, assets: { "a.png": rgba }, onWarning: (w) => assert.fail(w.message) });
  const px = picture(rgbaPdf);
  assert.deepEqual([px[0].length, px.length], [20, 20]);
  assert.deepEqual(px[0][0], [120, 120, 100, 150]);

  // Palette PNG and grayscale PNG downsample to averaged RGB / Gray.
  const pal = makePng(40, 40, 3, (buf, at, y, w) => {
    for (let x = 0; x < w; x++) buf[at + x] = (x + y) & 1;
  });
  const palPx = picture(await pdf('<img src="p.png" style="width:10px;height:10px">', { tagged: false, maxImageDpi: 96, assets: { "p.png": pal }, onWarning: (w) => assert.fail(w.message) }));
  assert.deepEqual([palPx[0].length, palPx.length], [10, 10]);
  assert.deepEqual(palPx[0][0], [120, 120, 120, 255]);

  // Same image printed small and large keeps the resolution needed for the larger copy.
  const two = await pdf('<img src="a.png" style="width:10px;height:10px"><img src="a.png" style="width:40px;height:40px">', { tagged: false, maxImageDpi: 96, assets: { "a.png": rgba } });
  assert.equal(picture(two).length, 40);

  // Invalid maxImageDpi values are refused.
  for (const bad of [0, -10, NaN, Infinity]) await assert.rejects(pdf("<p>x", { tagged: false, maxImageDpi: bad }), RangeError);
  await assert.rejects(pdf("<p>x", { tagged: false, maxImageDpi: "150" }), TypeError);
});

test("background images stay when there are headers or margin boxes", async () => {
  const html = `<style>div{width:20px;height:20px;background:url(a.png)}</style><div></div>`;
  const header = { displayHeaderFooter: true, headerTemplate: "<b>h</b>", footerTemplate: "<b>f</b>" };
  for (const [more, options] of [["", {}], ["", header], ["<style>@page{@top-left{content:'x'}}</style>", {}]]) {
    const asked = [];
    const out = await pdf(more + html, { tagged: false, printBackground: true, assets: (url) => (asked.push(url), png(2, 8, {})), onWarning: (w) => assert.fail(w.message), ...options });
    assert.deepEqual(asked, ["a.png"]);
    assert.equal(picture(out).length, H);
  }
});
