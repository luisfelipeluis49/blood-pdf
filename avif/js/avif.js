// AVIF images for blood-pdf, which gets them as PNG: pdf(html, { assets: avif(net()) }).

/** What a runtime adds: `load()` finds the wasm. */
export const host = { load: null };
/** Pixels that one image and those of one document together may have; decoding them takes time and memory. */
const IMAGE = 16e6, PIXELS = 40e6;
/** blood-pdf takes no larger ones with transparency. */
const CLEAR = 8e6;
let module = null;

/** Sets the compiled decoder: a `WebAssembly.Module`, or its bytes where the runtime may compile them. */
export function init(source) {
  source = source?.default ?? source;
  module = source instanceof WebAssembly.Module ? source : new WebAssembly.Module(source);
}

const bad = (why) => { throw new Error(why); };

// ── the container ───────────────────────────────────────────────────────────

/** Properties that change nothing here, and those that `picture` follows. Another one that is essential makes a file unreadable. */
const KNOWN = /^(ispe|pixi|colr|av1C|auxC|irot|imir|clap|pasp|a1op|a1lx|lsel|clli|mdcv|cclv|amve|rloc)$/;

/** Reads numbers of a file one after the other; beyond its end this throws. */
class Reader {
  constructor(view, at = 0, end = view.byteLength) { Object.assign(this, { view, at, end }); }
  /** A number of 0, 1, 2, 4 or 8 bytes. */
  int(size) {
    if (this.at + size > this.end) bad("cut");
    let n = 0;
    while (size--) n = n * 256 + this.view.getUint8(this.at++);
    return n;
  }
  signed() { return this.int(4) | 0; }
  text(size) { return String.fromCharCode(...Array.from({ length: size }, () => this.int(1))); }
  /** The boxes up to the end: their names and what is in them. */
  *boxes() {
    while (this.at < this.end) {
      const start = this.at;
      let size = this.int(4);
      const name = this.text(4);
      if (size === 1) size = this.int(8); else if (size === 0) size = this.end - start;
      const end = start + size;
      if (end < this.at || end > this.end) bad("cut");
      yield [name, new Reader(this.view, this.at, end)];
      this.at = end;
    }
  }
}

/** The items of the file by number, each with its type, properties, places and references, and which one is the picture. */
function container(file) {
  const items = new Map(), props = [];
  const item = (id) => items.get(id) ?? items.set(id, { id, type: "", props: [], places: [], refs: {} }).get(id);
  let main = 0, data = null;
  for (const [top, meta] of new Reader(new DataView(file.buffer, file.byteOffset, file.byteLength)).boxes()) {
    if (top !== "meta") continue;
    meta.int(4);
    for (const [name, r] of meta.boxes()) {
      const version = /^(iprp|idat)$/.test(name) ? 0 : r.int(1);
      if (!/^(iprp|idat)$/.test(name)) r.int(3);
      const id = version ? 4 : 2;
      if (name === "pitm") main = r.int(id);
      else if (name === "idat") data = file.subarray(r.at, r.end);
      else if (name === "iinf") {
        r.int(id);
        for (const [kind, q] of r.boxes()) {
          const v = q.int(4) >>> 24;
          if (kind === "infe" && v > 1) {
            const it = item(q.int(v === 2 ? 2 : 4));
            if (q.int(2)) it.type = "protected"; else it.type = q.text(4);
          }
        }
      } else if (name === "iloc") {
        const sizes = r.int(2), [offset, length, base, index] = [sizes >> 12, sizes >> 8 & 15, sizes >> 4 & 15, version ? sizes & 15 : 0];
        for (let n = r.int(version < 2 ? 2 : 4); n > 0; n--) {
          const it = item(r.int(version < 2 ? 2 : 4)), way = version ? r.int(2) & 15 : 0;
          if (r.int(2) || way > 1) it.type = "elsewhere";
          const from = r.int(base);
          let more = r.int(2);
          // Without a size there can only be one, or a few bytes would stand for thousands of copies.
          if (!length && more > 1) bad("places");
          for (it.places = []; more > 0; more--) {
            r.int(index);
            const at = from + r.int(offset);
            it.places.push([way, at, r.int(length)]);
          }
        }
      } else if (name === "iref") {
        for (const [kind, q] of r.boxes()) {
          const { refs } = item(q.int(id));
          for (let n = q.int(2); n > 0; n--) (refs[kind] ??= []).push(q.int(id));
        }
      } else if (name === "iprp") {
        for (const [kind, q] of r.boxes()) {
          if (kind === "ipco") props.push(...q.boxes());
          if (kind !== "ipma") continue;
          const flags = q.int(4), wide = flags & 1;
          for (let n = q.int(4); n > 0; n--) {
            const it = item(q.int(flags >>> 24 ? 4 : 2));
            for (let m = q.int(1); m > 0; m--) {
              const v = q.int(wide ? 2 : 1), which = v & (wide ? 0x7fff : 0x7f), prop = props[which - 1];
              if (which && (!prop || v >> (wide ? 15 : 7) && !KNOWN.test(prop[0]))) bad("property");
              if (which) it.props.push(prop);
            }
          }
        }
      }
    }
  }
  return { items, main: items.get(main) ?? bad("no picture"), data };
}

/** What the properties of an item say. */
function looks({ props }) {
  const l = { width: 0, height: 0, point: 0, turns: [] };
  for (const [name, box] of props) {
    const r = new Reader(box.view, box.at, box.end);
    if (name === "ispe") {
      r.int(4);
      [l.width, l.height] = [r.int(4), r.int(4)];
    } else if (name === "colr") {
      if (r.text(4) === "nclx") [l.primaries, , l.matrix, l.full] = [r.int(2), r.int(2), r.int(2), r.int(1) >> 7];
    } else if (name === "auxC") {
      r.int(4);
      l.alpha = /:alpha\0|:auxid:1\0/.test(r.text(r.end - r.at));
    } else if (name === "a1op") l.point = r.int(1);
    else if (name === "lsel") {
      if (r.int(2) !== 0xffff) bad("layers");
    } else if (name === "irot" || name === "imir") l.turns.push([name, r.int(1)]);
    else if (name === "clap") l.clap = Array.from({ length: 8 }, () => r.signed());
  }
  if (!l.width || !l.height || l.width * l.height > IMAGE) bad("size");
  return l;
}

/** The bytes of an item. */
function content({ file, data }, { places }) {
  const parts = places.map(([way, at, size]) => {
    const all = (way ? data : file) ?? bad("no data");
    if (at + size > all.length) bad("cut");
    return all.subarray(at, size ? at + size : undefined);
  });
  if (parts.length < 2) return parts[0] ?? bad("empty");
  const size = parts.reduce((n, p) => n + p.length, 0);
  if (size > file.length) bad("places");
  const out = new Uint8Array(size);
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
}

// ── the pixels ──────────────────────────────────────────────────────────────

/** The parts of red and blue in the brightness, by the number of the matrix; for 12 by that of the primaries. */
const PARTS = { 1: [0.2126, 0.0722], 4: [0.3, 0.11], 5: [0.299, 0.114], 6: [0.299, 0.114], 7: [0.212, 0.087], 9: [0.2627, 0.0593] };
const BY_PRIMARIES = { 9: PARTS[9], 12: [0.22897, 0.07929], 5: [0.2220, 0.0713], 6: [0.2124, 0.0866], 7: [0.2124, 0.0866] };

/** Decodes the picture `it` to `canvas`, from (`x`, `y`) on: its colours, or its brightness as how opaque they are. */
function paint(box, it, look, canvas, x, y, left, colour) {
  const own = looks(it), size = own.width * own.height, bytes = content(box, it);
  // Small ones and long ones take time as well.
  const cost = Math.max(size, bytes.length, 16384);
  if (it.type !== "av01" || cost > left.pixels) bad("picture");
  left.pixels -= cost;
  // A picture can leave a mess behind, so each has an instance of its own.
  const { memory, room, decode, rows } = new WebAssembly.Instance(module, {}).exports, at = room(bytes.length);
  if (!at) bad("memory");
  new Uint8Array(memory.buffer).set(bytes, at);
  const info = decode(at, bytes.length, size, own.point);
  if (!info) bad("picture");
  const [w, h, bits, layout, matrix, full, primaries] = new Int32Array(memory.buffer, info, 7);
  if (w !== own.width || h !== own.height) bad("size");
  // Numbers in the file go before those in the picture.
  const m = look.matrix ?? matrix, all = look.matrix === undefined ? full : look.full;
  const n = colour && layout ? 3 : 1, unit = 2 ** (bits - 8), top = 2 ** bits - 1;
  const mul = all ? 255 / top : 255 / 219 / unit, add = all ? 0 : -16 * 255 / 219;
  // `rows` adds up 16 parts of each colour.
  let cmul = (all ? 255 / top : 255 / 224 / unit) / 16, cadd = -128 * unit * 16 * cmul, turn = [1, 0, 0, 0, 0, 0, 0];
  if (n === 3) {
    if (m === 0) {
      if (layout !== 3) bad("matrix");
      [cmul, cadd, turn] = [mul / 16, add, [0, 0, 1, 0, 0, 1, 0]];
    } else if (m === 8) turn = [1, -1, 1, 1, 0, -1, -1];
    else {
      const [r, b] = (m === 12 ? BY_PRIMARIES[look.primaries ?? primaries] ?? PARTS[1] : m === 2 ? PARTS[6] : PARTS[m]) ?? bad("matrix"), g = 1 - r - b;
      // Without the full range, blue would mostly take more than twice its number; Chromium stops at that.
      turn = [1, 0, 2 * (1 - r), -2 * b * (1 - b) / g, -2 * r * (1 - r) / g, Math.min(2 * (1 - b), all ? 2 : 448 / 255), 0];
    }
  }
  canvas.channels ??= canvas.alpha ? 4 : n;
  if (n > canvas.channels) bad("picture");
  canvas.data ??= new Uint8Array(canvas.width * canvas.height * canvas.channels);
  const { data, width, height, channels } = canvas, wide = Math.min(w, width - x), high = Math.min(h, height - y);
  const band = room(w * n * 16), k = colour ? 0 : 3;
  if (!band) bad("memory");
  for (let from = 0; from < high; from += 16) {
    const to = Math.min(from + 16, high);
    rows(from, to, band, n, mul, add, cmul, cadd, ...turn);
    for (let row = from; row < to; row++) {
      const line = new Uint8Array(memory.buffer, band + (row - from) * w * n, wide * n);
      let o = ((y + row) * width + x) * channels;
      if (n === channels) data.set(line, o);
      else if (!colour) for (let i = 0; i < wide; i++, o += channels) data[o + k] = line[i];
      else for (let i = 0; i < wide; i++, o += channels) for (let c = 0; c < 3; c++) data[o + c] = line[n === 3 ? i * 3 + c : i];
    }
  }
}

/** The same for an item that may be a grid of pictures. Colours don't blend across the seams, which changes some pixels a little. */
function draw(box, it, canvas, left, colour) {
  const look = looks(it);
  if (it.type !== "grid") return look.width === canvas.width && look.height === canvas.height ? paint(box, it, look, canvas, 0, 0, left, colour) : bad("size");
  const bytes = content(box, it), r = new Reader(new DataView(bytes.buffer, bytes.byteOffset, bytes.length));
  if (r.int(1)) bad("grid");
  const wide = r.int(1) & 1 ? 4 : 2, down = r.int(1) + 1, across = r.int(1) + 1, width = r.int(wide), height = r.int(wide);
  const tiles = (it.refs.dimg ?? []).map((id) => box.items.get(id) ?? bad("grid")), one = looks(tiles[0] ?? bad("grid"));
  if (tiles.length !== down * across || one.width < 64 || one.height < 64 || width !== canvas.width || height !== canvas.height) bad("grid");
  if (one.width * across < width || one.height * down < height || one.width * (across - 1) >= width || one.height * (down - 1) >= height) bad("grid");
  tiles.forEach((tile, k) => {
    const { width: w, height: h } = looks(tile);
    if (w !== one.width || h !== one.height) bad("grid");
    paint(box, tile, look, canvas, k % across * w, Math.floor(k / across) * h, left, colour);
  });
}

/** Cuts out, turns and mirrors a picture as its properties say. */
function turned(canvas, { clap, turns }) {
  const { width, height, channels, data } = canvas;
  let [w, h] = [width, height];
  if (clap) {
    // Width, height and the place of the centre from that of the picture, each as a fraction. Chromium only cuts off what is on the
    // right and at the bottom, since the rest would still be in the file.
    const [a, b, x, y] = [0, 2, 4, 6].map((k) => clap[k] / clap[k + 1]);
    if (Number.isInteger(a) && Number.isInteger(b) && a > 0 && b > 0 && a <= width && b <= height && (width - a) / 2 + x === 0 && (height - b) / 2 + y === 0) [w, h] = [a, b];
  }
  // How the place in the file changes with each step to the right and down.
  let at = 0, right = channels, down = width * channels;
  for (const [name, v] of turns) {
    if (name === "imir") {
      if (v & 1) [at, right] = [at + right * (w - 1), -right]; else [at, down] = [at + down * (h - 1), -down];
    } else {
      // A quarter turn to the left each.
      for (let k = v & 3; k > 0; k--) [at, right, down, w, h] = [at + right * (w - 1), down, -right, h, w];
    }
  }
  if (right === channels && down === width * channels && w === width && h === height) return canvas;
  const out = new Uint8Array(w * h * channels);
  for (let y = 0, o = 0; y < h; y++) {
    for (let x = 0; x < w; x++) for (let c = 0; c < channels; c++) out[o++] = data[at + y * down + x * right + c];
  }
  return { width: w, height: h, channels, data: out };
}

/** The picture of an AVIF file: width, height, channels and pixels. `left` may take that many pixels. */
function decode(file, left) {
  const box = { file, ...container(file) }, { main, items } = box, look = looks(main);
  const mask = [...items.values()].find((it) => it.refs.auxl?.includes(main.id) && looks(it).alpha);
  if (mask && look.width * look.height > CLEAR) bad("size");
  const canvas = { width: look.width, height: look.height, alpha: !!mask };
  draw(box, main, canvas, left, true);
  if (mask) {
    draw(box, mask, canvas, left, false);
    const { data } = canvas;
    // Colours that were multiplied by how opaque they are.
    if (main.refs.prem?.includes(mask.id)) for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) data[i + c] = data[i + 3] && Math.min(255, Math.round(data[i + c] * 255 / data[i + 3]));
  }
  return turned(canvas, look);
}

// ── PNG ─────────────────────────────────────────────────────────────────────

/** The rows of a PNG, some at a time. Without transparency each number is the difference to the pixel before, which compresses better. */
function* lines({ width, height, channels, data }) {
  const n = width * channels, some = Math.ceil(65536 / n), sub = channels < 4;
  for (let y = 0; y < height; y += some) {
    const out = new Uint8Array((n + 1) * Math.min(some, height - y));
    for (let o = 0, i = y * n; o < out.length;) {
      out[o++] = sub ? 1 : 0;
      for (let x = 0; x < n; x++, i++) out[o++] = sub && x >= channels ? data[i] - data[i - channels] : data[i];
    }
    yield out;
  }
}

/** All rows of an image as a zlib stream of blocks that are not compressed, without the checksum. */
function stored(image) {
  const size = (image.width * image.channels + 1) * image.height, out = new Uint8Array(2 + size + Math.ceil(size / 65535) * 5);
  out.set([0x78, 1]);
  let at = 2, room = 0, rest = size;
  for (let part of lines(image)) {
    while (part.length) {
      if (!room) {
        room = Math.min(65535, rest);
        rest -= room;
        out.set([rest ? 0 : 1, room, room >> 8, ~room, ~room >> 8], at);
        at += 5;
      }
      const some = part.subarray(0, room);
      out.set(some, at);
      at += some.length;
      room -= some.length;
      part = part.subarray(some.length);
    }
  }
  return out;
}

async function deflated(image) {
  const rows = lines(image);
  const stream = new ReadableStream({ pull(c) { const { value, done } = rows.next(); if (done) c.close(); else c.enqueue(value); } });
  return new Uint8Array(await new Response(stream.pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
}

/** A PNG without checksums, which blood-pdf does not look at. */
function png({ width, height, channels }, data) {
  const out = new Uint8Array(57 + data.length), view = new DataView(out.buffer);
  // Signature, IHDR of 13 bytes, IDAT and IEND.
  [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, width, height].forEach((v, k) => view.setUint32(k * 4, v));
  out.set([8, { 1: 0, 3: 2, 4: 6 }[channels]], 24);
  view.setUint32(33, data.length);
  view.setUint32(37, 0x49444154);
  out.set(data, 41);
  view.setUint32(49 + data.length, 0x49454e44);
  return out;
}

/** Whether a file says that it is AVIF: the box `ftyp` with its names. */
function isAvif(file) {
  const word = (at) => String.fromCharCode(...file.subarray(at, at + 4));
  if (word(4) !== "ftyp") return false;
  const end = Math.min(file.length, 256, (file[2] << 8) + file[3]);
  for (let at = 8; at < end; at += 4) if (at !== 12 && /^avi[fs]$/.test(word(at))) return true;
  return false;
}

/**
 * A source for `assets` that hands over the AVIF images of `assets` as PNG.
 * @param {import("./avif.d.ts").Assets} assets
 */
export function avif(assets) {
  const budgets = new WeakMap();
  return async (url, kind, req = {}) => {
    const found = await (typeof assets === "function" ? assets(url, kind, req) : assets instanceof Map ? assets.get(url) : Object.hasOwn(assets, url) ? assets[url] : null);
    if (!found || typeof found === "string") return found;
    const file = ArrayBuffer.isView(found) ? new Uint8Array(found.buffer, found.byteOffset, found.byteLength) : new Uint8Array(found);
    if (!isAvif(file)) return found;
    if (!module) init(await host.load());
    if (!budgets.has(req)) budgets.set(req, { pixels: PIXELS });
    let image;
    try {
      image = decode(file, budgets.get(req));
    } catch {
      // blood-pdf warns about what it cannot read.
      return found;
    }
    // Pictures with transparency are unpacked and compressed again there, the others go into the PDF as they are.
    return png(image, image.channels === 4 ? stored(image) : await deflated(image));
  };
}

export default avif;
