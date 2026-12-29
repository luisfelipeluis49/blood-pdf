// AVIF images for blood-pdf, which gets them as PNG: pdf(html, { assets: avif(net()) }).

/** What a runtime adds: `load()` finds the wasm. */
export const host = { load: null };
/** Pixels that one image and those of one document together may have; decoding them takes time and memory. */
const IMAGE = 16e6, PIXELS = 40e6;
/** blood-pdf takes no larger ones with transparency. */
const CLEAR = 8e6;
/** Maximum ICC profile size embedded into PNG (4 MiB). */
const MAX_ICC = 4 << 20;
/** Shared enumerable symbol so middleware cloning `req` with `{ ...req }` keeps the same render budget. */
const RENDER_ID = Symbol.for("blood-pdf.renderBudget");
const DEFAULT_ACCEPT = "image/avif,image/png,image/jpeg,image/gif,image/svg+xml,*/*;q=0.1";
let module = null;
let wasm = null;

/** Sets the compiled decoder: a `WebAssembly.Module`, or its bytes where the runtime may compile them. */
export function init(source) {
  source = source?.default ?? source;
  module = source instanceof WebAssembly.Module ? source : new WebAssembly.Module(source);
  wasm = null;
}

class BadImage extends Error {}
const bad = (why) => { throw new BadImage(why); };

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
      const kind = r.text(4);
      if (kind === "nclx") {
        [l.primaries, l.transfer, l.matrix, l.full] = [r.int(2), r.int(2), r.int(2), r.int(1) >> 7];
      } else if ((kind === "rICC" || kind === "prof") && !l.icc) {
        const size = r.end - r.at;
        if (size > 0 && size <= MAX_ICC) {
          l.icc = new Uint8Array(box.view.buffer, box.view.byteOffset + r.at, size).slice();
        }
      }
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

// ── colour space & HDR tone mapping ─────────────────────────────────────────

// Linear gamut conversion matrices to linear sRGB (D65 → D65).
const P3_TO_SRGB = [
  1.22494018, -0.22494018, 0.0,
  -0.04205695, 1.04205695, 0.0,
  -0.01963755, -0.07863605, 1.09827360,
];
const BT2020_TO_SRGB = [
  1.66049100, -0.58764114, -0.07284986,
  -0.12455047, 1.13289990, -0.00834942,
  -0.01815076, -0.10057890, 1.11872966,
];

// PQ (SMPTE ST 2084) constants.
const PQ_M1 = 2610 / 16384;
const PQ_M2 = 2523 / 32;
const PQ_C1 = 3424 / 4096;
const PQ_C2 = 2413 / 128;
const PQ_C3 = 2392 / 128;

// HLG (ARIB STD-B67) constants.
const HLG_A = 0.17883277;
const HLG_B = 1 - 4 * HLG_A;
const HLG_C = 0.5 - HLG_A * Math.log(4 * HLG_A);

/** EOTF converting normalized [0, 1] signal to linear light (PQ/HLG normalized to 203-nit SDR white). */
function toLinear(v, trc) {
  if (v <= 0) return 0;
  if (trc === 8) return v; // Linear
  if (trc === 16) {
    // SMPTE ST 2084 PQ -> nits / 203
    const vp = Math.pow(v, 1 / PQ_M2);
    const num = Math.max(vp - PQ_C1, 0);
    const den = PQ_C2 - PQ_C3 * vp;
    if (den <= 0) return 10000 / 203;
    return (10000 / 203) * Math.pow(num / den, 1 / PQ_M1);
  }
  if (trc === 18) {
    // ARIB STD-B67 HLG inverse OETF (scene linear)
    return v <= 0.5 ? (v * v) / 3 : (Math.exp((v - HLG_C) / HLG_A) + HLG_B) / 12;
  }
  if (trc === 4) return Math.pow(v, 2.2);
  if (trc === 5) return Math.pow(v, 2.8);
  if (trc === 1 || trc === 6 || trc === 14 || trc === 15) {
    return v < 0.081 ? v / 4.5 : Math.pow((v + 0.099) / 1.099, 1 / 0.45);
  }
  // sRGB (13) or unspecified (2)
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** C1-continuous Reinhard shoulder keeping midtones [0, 0.75] exact and rolling highlights into [0.75, 1). */
function toneMap(y) {
  if (y <= 0.75) return y;
  const d = y - 0.75;
  return 0.75 + (0.25 * d) / (0.25 + d);
}

function linearToSrgbByte(v) {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.min(255, Math.max(0, Math.round(s * 255)));
}

/** Converts RGB/RGBA pixels in-place from Display P3 / BT.2020 and/or PQ/HLG HDR to SDR sRGB when no ICC profile is attached. */
function convertColour(canvas, primaries, transfer) {
  if (canvas.channels < 3) return;
  const mat = primaries === 12 ? P3_TO_SRGB : primaries === 9 ? BT2020_TO_SRGB : null;
  const isHdr = transfer === 16 || transfer === 18;
  if (!mat && !isHdr) return;
  const trc = transfer ?? 13;
  // Precompute 256-entry EOTF lookup table for fast per-pixel conversion.
  const lut = new Float64Array(256);
  for (let i = 0; i < 256; i++) lut[i] = toLinear(i / 255, trc);
  // Luminance weights for tone mapping & HLG OOTF.
  const [lr, lg, lb] = primaries === 9 ? [0.2627, 0.6780, 0.0593] : primaries === 12 ? [0.22897, 0.69174, 0.07929] : [0.2126, 0.7152, 0.0722];
  const { data, channels } = canvas;
  const isHlg = trc === 18;
  for (let i = 0; i < data.length; i += channels) {
    let r = lut[data[i]], g = lut[data[i + 1]], b = lut[data[i + 2]];
    if (isHlg) {
      const ys = lr * r + lg * g + lb * b;
      const gain = ys > 0 ? Math.pow(ys, 0.2) * (1000 / 203) : 0;
      r *= gain; g *= gain; b *= gain;
    }
    if (isHdr) {
      const y = lr * r + lg * g + lb * b;
      if (y > 0.75) {
        const s = toneMap(y) / y;
        r *= s; g *= s; b *= s;
      }
    }
    if (mat) {
      const R = mat[0] * r + mat[1] * g + mat[2] * b;
      const G = mat[3] * r + mat[4] * g + mat[5] * b;
      const B = mat[6] * r + mat[7] * g + mat[8] * b;
      r = R; g = G; b = B;
    }
    data[i] = linearToSrgbByte(r);
    data[i + 1] = linearToSrgbByte(g);
    data[i + 2] = linearToSrgbByte(b);
  }
}

// ── the pixels ──────────────────────────────────────────────────────────────

/** The parts of red and blue in the brightness, by the number of the matrix; for 12 by that of the primaries. */
const PARTS = { 1: [0.2126, 0.0722], 4: [0.3, 0.11], 5: [0.299, 0.114], 6: [0.299, 0.114], 7: [0.212, 0.087], 9: [0.2627, 0.0593] };
const BY_PRIMARIES = { 9: PARTS[9], 12: [0.22897, 0.07929], 5: [0.2220, 0.0713], 6: [0.2124, 0.0866], 7: [0.2124, 0.0866] };

function getWasm() {
  if (!wasm || wasm.memory.buffer.byteLength > 48 << 20) {
    wasm = new WebAssembly.Instance(module, {}).exports;
  }
  return wasm;
}

/** Decodes the picture `it` to `canvas`, from (`x`, `y`) on: its colours, or its brightness as how opaque they are. */
function paint(box, it, look, canvas, x, y, left, colour) {
  const own = looks(it), size = own.width * own.height, bytes = content(box, it);
  // Small ones and long ones take time as well.
  const cost = Math.max(size, bytes.length, 16384);
  if (it.type !== "av01" || cost > left.pixels) bad("picture");
  left.pixels -= cost;
  let inst = getWasm();
  // Reuse one dav1d instance when `reset()` is exported; fall back to a fresh instance for older wasm binaries.
  if (typeof inst.reset === "function") inst.reset();
  else inst = new WebAssembly.Instance(module, {}).exports;
  let info;
  try {
    const at = inst.room(bytes.length);
    if (!at) bad("memory");
    new Uint8Array(inst.memory.buffer).set(bytes, at);
    info = inst.decode(at, bytes.length, size, own.point);
  } catch (e) {
    if (!(e instanceof BadImage)) wasm = null;
    throw e;
  }
  if (!info) bad("picture");
  const infoArr = new Int32Array(inst.memory.buffer, info, 8);
  const [w, h, bits, layout, matrix, full, primaries, transfer] = infoArr;
  if (w !== own.width || h !== own.height) bad("size");
  if (colour && !look.icc) {
    canvas.primaries ??= look.primaries ?? primaries;
    canvas.transfer ??= look.transfer ?? transfer;
  }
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
  const band = inst.room(w * n * 16), k = colour ? 0 : 3;
  if (!band) bad("memory");
  for (let from = 0; from < high; from += 16) {
    const to = Math.min(from + 16, high);
    try {
      inst.rows(from, to, band, n, mul, add, cmul, cadd, ...turn);
    } catch (e) {
      wasm = null;
      throw e;
    }
    for (let row = from; row < to; row++) {
      const line = new Uint8Array(inst.memory.buffer, band + (row - from) * w * n, wide * n);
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
    paint(box, tile, look, canvas, (k % across) * w, Math.floor(k / across) * h, left, colour);
  });
}

/** Cuts out, turns and mirrors a picture as its properties say. */
function turned(canvas, { clap, turns }) {
  const { width, height, channels, data } = canvas;
  let [w, h] = [width, height], left = 0, top = 0;
  if (clap) {
    // Width, height and the offset of the clean aperture centre from the picture centre, each as a fraction.
    if (clap[1] && clap[3] && clap[5] && clap[7]) {
      const [a, b, x, y] = [0, 2, 4, 6].map((k) => clap[k] / clap[k + 1]);
      const ox = (width - a) / 2 + x;
      const oy = (height - b) / 2 + y;
      if (Number.isInteger(a) && Number.isInteger(b) && a > 0 && b > 0 && a <= width && b <= height &&
          Number.isInteger(ox) && Number.isInteger(oy) && ox >= 0 && oy >= 0 && ox + a <= width && oy + b <= height) {
        [w, h, left, top] = [a, b, ox, oy];
      }
    }
  }
  // How the place in the file changes with each step to the right and down.
  let at = (top * width + left) * channels, right = channels, down = width * channels;
  for (const [name, v] of turns) {
    if (name === "imir") {
      if (v & 1) [at, right] = [at + right * (w - 1), -right]; else [at, down] = [at + down * (h - 1), -down];
    } else {
      // A quarter turn to the left each.
      for (let k = v & 3; k > 0; k--) [at, right, down, w, h] = [at + right * (w - 1), down, -right, h, w];
    }
  }
  if (right === channels && down === width * channels && w === width && h === height && !left && !top) return canvas;
  const out = new Uint8Array(w * h * channels);
  for (let y = 0, o = 0; y < h; y++) {
    for (let x = 0; x < w; x++) for (let c = 0; c < channels; c++) out[o++] = data[at + y * down + x * right + c];
  }
  return { width: w, height: h, channels, data: out };
}

/** The picture of an AVIF file: width, height, channels, pixels and optional ICC profile. `left` may take that many pixels. */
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
  if (!look.icc) convertColour(canvas, canvas.primaries, canvas.transfer);
  const image = turned(canvas, look);
  if (look.icc) image.icc = look.icc;
  return image;
}

// ── PNG ─────────────────────────────────────────────────────────────────────

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

function crc32(type, data) {
  let c = 0xffffffff;
  for (let i = 0; i < 4; i++) c = CRC_TABLE[(c ^ type.charCodeAt(i)) & 0xff] ^ (c >>> 8);
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

let nodeZlib = null;
async function deflateBytes(data) {
  if (typeof CompressionStream === "function") {
    return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  }
  if (!nodeZlib) {
    const mod = "node:zlib";
    nodeZlib = globalThis.process?.getBuiltinModule?.(mod) ?? (await import(/* @vite-ignore */ /* webpackIgnore: true */ mod));
  }
  return new Uint8Array(nodeZlib.deflateSync(data));
}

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

async function deflated(image) {
  if (typeof CompressionStream === "function") {
    const rows = lines(image);
    const stream = new ReadableStream({ pull(c) { const { value, done } = rows.next(); if (done) c.close(); else c.enqueue(value); } });
    return new Uint8Array(await new Response(stream.pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  }
  const size = (image.width * image.channels + 1) * image.height;
  const full = new Uint8Array(size);
  let at = 0;
  for (const part of lines(image)) { full.set(part, at); at += part.length; }
  return deflateBytes(full);
}

async function buildIccp(icc) {
  if (!icc) return null;
  const name = "ICC Profile";
  const compressed = await deflateBytes(icc);
  const chunk = new Uint8Array(name.length + 2 + compressed.length);
  for (let i = 0; i < name.length; i++) chunk[i] = name.charCodeAt(i);
  chunk.set(compressed, name.length + 2);
  return chunk;
}

function writeChunk(out, at, type, data) {
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  dv.setUint32(at, data.length);
  for (let i = 0; i < 4; i++) out[at + 4 + i] = type.charCodeAt(i);
  if (data.length) out.set(data, at + 8);
  dv.setUint32(at + 8 + data.length, crc32(type, data));
  return at + 12 + data.length;
}

/** Encodes a PNG with valid CRCs and an optional `iCCP` chunk. */
function png({ width, height, channels }, idat, iccp) {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = { 1: 0, 3: 2, 4: 6 }[channels];
  const total = 8 + (12 + ihdr.length) + (iccp ? 12 + iccp.length : 0) + (12 + idat.length) + 12;
  const out = new Uint8Array(total);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  let at = 8;
  at = writeChunk(out, at, "IHDR", ihdr);
  if (iccp) at = writeChunk(out, at, "iCCP", iccp);
  at = writeChunk(out, at, "IDAT", idat);
  writeChunk(out, at, "IEND", new Uint8Array(0));
  return out;
}

/** Whether a file says that it is AVIF: the box `ftyp` with its names. */
function isAvif(file) {
  const word = (at) => String.fromCharCode(...file.subarray(at, at + 4));
  if (file.length < 12 || word(4) !== "ftyp") return false;
  const end = Math.min(file.length, 256, (file[2] << 8) + file[3]);
  for (let at = 8; at < end; at += 4) if (at !== 12 && /^avi[fs]$/.test(word(at))) return true;
  return false;
}

// ── Request budget & Accept hint ────────────────────────────────────────────

function mergeAccept(existing, mime) {
  if (!existing) return DEFAULT_ACCEPT;
  const parts = String(existing).split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.some((p) => p.split(";")[0].trim().toLowerCase() === mime)) return existing;
  return `${mime},${existing}`;
}

function getBudget(budgets, req) {
  if (!req || typeof req !== "object") return { pixels: PIXELS };
  let key = req[RENDER_ID];
  if (!key) {
    if (Object.isExtensible(req)) {
      key = {};
      req[RENDER_ID] = key;
    } else {
      key = req;
    }
  }
  let budget = budgets.get(key);
  if (!budget) {
    budget = { pixels: PIXELS };
    budgets.set(key, budget);
  }
  return budget;
}

function withAccept(cache, req, kind) {
  if (kind !== "image" || !req || typeof req !== "object") return req;
  let next = cache.get(req);
  if (next) return next;
  const headers = { ...(req.headers ?? {}) };
  let acceptKey = null;
  for (const k in headers) if (k.toLowerCase() === "accept") { acceptKey = k; break; }
  const merged = mergeAccept(acceptKey ? headers[acceptKey] : req.accept, "image/avif");
  if (acceptKey && acceptKey !== "accept") delete headers[acceptKey];
  headers.accept = merged;
  next = { ...req, headers, accept: merged };
  if (req[RENDER_ID] && !next[RENDER_ID]) next[RENDER_ID] = req[RENDER_ID];
  cache.set(req, next);
  return next;
}

/**
 * A source for `assets` that hands over the AVIF images of `assets` as PNG.
 * @param {import("./avif.d.ts").Assets} assets
 */
export function avif(assets) {
  const budgets = new WeakMap();
  const reqCache = new WeakMap();
  return async (url, kind, req) => {
    const budget = getBudget(budgets, req);
    const innerReq = req === undefined ? undefined : withAccept(reqCache, req, kind);
    const found = await (typeof assets === "function" ? assets(url, kind, innerReq) : assets instanceof Map ? assets.get(url) : Object.hasOwn(assets, url) ? assets[url] : null);
    if (!found || typeof found === "string") return found;
    const file = ArrayBuffer.isView(found) ? new Uint8Array(found.buffer, found.byteOffset, found.byteLength) : new Uint8Array(found);
    if (!isAvif(file)) return found;
    if (!module) init(await host.load());
    let image;
    try {
      image = decode(file, budget);
    } catch {
      // blood-pdf warns about what it cannot read.
      return found;
    }
    const [idat, iccp] = await Promise.all([deflated(image), buildIccp(image.icc)]);
    return png(image, idat, iccp);
  };
}

export default avif;
