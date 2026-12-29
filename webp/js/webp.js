// WebP images for blood-pdf, which gets them as PNG: pdf(html, { assets: webp(net()) }).

/** What a runtime adds: `load()` finds the wasm. */
export const host = { load: null };
/** Pixels that the images of one document may have together; decoding them takes time and memory. */
const PIXELS = 40e6;
/** Maximum ICC profile size embedded into PNG (4 MiB). */
const MAX_ICC = 4 << 20;
/** Shared enumerable symbol so middleware cloning `req` with `{ ...req }` keeps the same render budget. */
const RENDER_ID = Symbol.for("blood-pdf.renderBudget");
const DEFAULT_ACCEPT = "image/webp,image/png,image/jpeg,image/gif,image/svg+xml,*/*;q=0.1";
let module = null;
let wasm = null;

/** Sets the compiled decoder: a `WebAssembly.Module`, or its bytes where the runtime may compile them. */
export function init(source) {
  source = source?.default ?? source;
  module = source instanceof WebAssembly.Module ? source : new WebAssembly.Module(source);
  wasm = null;
}

/** Width, height, channels and PNG rows of a WebP file; null when it is damaged, too large or not WebP. `left` may take that many pixels. */
function decode(file, left) {
  try {
    if (!wasm) {
      wasm = new WebAssembly.Instance(module, {}).exports;
      wasm.__wasm_call_ctors();
    }
    const { memory, blood_alloc: alloc, blood_free: free } = wasm;
    const src = alloc(file.length + 12, 16);
    if (!src) return null;
    const info = src + file.length;
    new Uint8Array(memory.buffer).set(file, src);
    let image = null;
    if (wasm.webp_decode(src, file.length, 16, 0, info, 12) === 1) {
      const [width, height, channels] = new Uint32Array(memory.buffer.slice(info, info + 12));
      const size = (width * channels + 1) * height;
      const out = width * height <= left.pixels && alloc(size, 16);
      if (out) {
        left.pixels -= width * height;
        if (wasm.webp_decode(src, file.length, out, size, info, 12) === 0) image = { width, height, channels, rows: new Uint8Array(memory.buffer, out, size).slice() };
        free(out);
      }
    }
    free(src);
    // Memory never shrinks: start afresh rather than hold on to a lot of it.
    if (memory.buffer.byteLength > 48 << 20) wasm = null;
    return image;
  } catch {
    // A trap leaves the instance in an unknown state.
    wasm = null;
    return null;
  }
}

// ── RIFF metadata (EXIF orientation & ICCP) ─────────────────────────────────

/** Reads the EXIF orientation tag (1–8) from a TIFF block (with optional `Exif\0\0` prefix). */
function exifOrientation(chunk) {
  let at = 0;
  if (chunk.length >= 6 && chunk[0] === 0x45 && chunk[1] === 0x78 && chunk[2] === 0x69 && chunk[3] === 0x66 && chunk[4] === 0 && chunk[5] === 0) at = 6;
  const t = chunk.subarray(at);
  if (t.length < 10) return 1;
  const le = t[0] === 0x49 && t[1] === 0x49;
  const be = t[0] === 0x4d && t[1] === 0x4d;
  if (!le && !be) return 1;
  const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
  if (dv.getUint16(2, le) !== 42) return 1;
  const ifd = dv.getUint32(4, le);
  if (ifd + 2 > t.length) return 1;
  const count = Math.min(dv.getUint16(ifd, le), Math.floor((t.length - ifd - 2) / 12));
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (dv.getUint16(entry, le) === 0x0112) {
      const val = dv.getUint16(entry + 8, le);
      return val >= 1 && val <= 8 ? val : 1;
    }
  }
  return 1;
}

/** Scans WebP RIFF chunks for `EXIF` orientation (1–8) and `ICCP` profile bytes. */
function parseMeta(file) {
  let orientation = 1, icc = null;
  if (file.length < 20) return { orientation, icc };
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let p = 12;
  while (p + 8 <= file.length) {
    const tag = dv.getUint32(p, true);
    const size = dv.getUint32(p + 4, true);
    const from = p + 8;
    const to = from + size;
    if (to > file.length || to < from) break;
    if (tag === 0x46495845 && orientation === 1) {
      // "EXIF"
      orientation = exifOrientation(file.subarray(from, to));
    } else if (tag === 0x50434349 && !icc && size > 0 && size <= MAX_ICC) {
      // "ICCP"
      icc = file.slice(from, to);
    }
    p = to + (size & 1);
  }
  return { orientation, icc };
}

// ── Orientation transform ───────────────────────────────────────────────────

const paeth = (a, b, c) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Unfilters PNG scanline rows into tightly packed pixels. */
function unfilterRows(rows, width, height, channels) {
  const stride = width * channels, px = new Uint8Array(stride * height);
  let up = null;
  for (let y = 0; y < height; y++) {
    const srcAt = y * (stride + 1), kind = rows[srcAt], dstAt = y * stride;
    const row = px.subarray(dstAt, dstAt + stride);
    for (let i = 0; i < stride; i++) {
      const x = rows[srcAt + 1 + i];
      const a = i >= channels ? row[i - channels] : 0;
      const b = up ? up[i] : 0;
      const c = up && i >= channels ? up[i - channels] : 0;
      row[i] = kind === 0 ? x : kind === 1 ? x + a : kind === 2 ? x + b : kind === 3 ? x + ((a + b) >> 1) : x + paeth(a, b, c);
    }
    up = row;
  }
  return px;
}

/** Applies EXIF orientation (1–8) to decoded PNG scanline rows. */
function applyOrientation(image, orientation) {
  if (orientation <= 1) return image;
  const { width: w, height: h, channels: ch, rows } = image;
  const src = unfilterRows(rows, w, h, ch);
  const swap = orientation >= 5;
  const W = swap ? h : w, H = swap ? w : h;
  const stride = W * ch, out = new Uint8Array((stride + 1) * H);
  for (let y = 0; y < H; y++) {
    let o = y * (stride + 1) + 1;
    for (let x = 0; x < W; x++) {
      let sx, sy;
      switch (orientation) {
        case 2: sx = w - 1 - x; sy = y; break;
        case 3: sx = w - 1 - x; sy = h - 1 - y; break;
        case 4: sx = x; sy = h - 1 - y; break;
        case 5: sx = y; sy = x; break;
        case 6: sx = y; sy = h - 1 - x; break;
        case 7: sx = w - 1 - y; sy = h - 1 - x; break;
        case 8: sx = w - 1 - y; sy = x; break;
        default: sx = x; sy = y;
      }
      const si = (sy * w + sx) * ch;
      for (let c = 0; c < ch; c++) out[o++] = src[si + c];
    }
  }
  return { width: W, height: H, channels: ch, rows: out };
}

// ── PNG encoding & zlib compression ─────────────────────────────────────────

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
/** Compresses `data` as a zlib stream using `CompressionStream("deflate")`, falling back to `node:zlib` `deflateSync`. */
async function deflate(data) {
  if (typeof CompressionStream === "function") {
    return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  }
  if (!nodeZlib) {
    const mod = "node:zlib";
    nodeZlib = globalThis.process?.getBuiltinModule?.(mod) ?? (await import(/* @vite-ignore */ /* webpackIgnore: true */ mod));
  }
  return new Uint8Array(nodeZlib.deflateSync(data));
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
  ihdr[9] = channels === 4 ? 6 : 2;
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

async function buildIccp(icc) {
  if (!icc) return null;
  const name = "ICC Profile";
  const compressed = await deflate(icc);
  const chunk = new Uint8Array(name.length + 2 + compressed.length);
  for (let i = 0; i < name.length; i++) chunk[i] = name.charCodeAt(i);
  // Null separator and compression method 0 (deflate) are already 0.
  chunk.set(compressed, name.length + 2);
  return chunk;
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
  // Cache cloned request per incoming `req` so inner loaders like `net()` keep one budget per render.
  let next = cache.get(req);
  if (next) return next;
  const headers = { ...(req.headers ?? {}) };
  let acceptKey = null;
  for (const k in headers) if (k.toLowerCase() === "accept") { acceptKey = k; break; }
  const merged = mergeAccept(acceptKey ? headers[acceptKey] : req.accept, "image/webp");
  if (acceptKey && acceptKey !== "accept") delete headers[acceptKey];
  headers.accept = merged;
  next = { ...req, headers, accept: merged };
  // Preserve shared render budget token even if `req` was non-extensible or symbol wasn't enumerable.
  if (req[RENDER_ID] && !next[RENDER_ID]) next[RENDER_ID] = req[RENDER_ID];
  cache.set(req, next);
  return next;
}

/**
 * A source for `assets` that hands over the WebP images of `assets` as PNG.
 * @param {import("./webp.d.ts").Assets} assets
 */
export function webp(assets) {
  const budgets = new WeakMap();
  const reqCache = new WeakMap();
  return async (url, kind, req) => {
    const budget = getBudget(budgets, req);
    const innerReq = req === undefined ? undefined : withAccept(reqCache, req, kind);
    const found = await (typeof assets === "function" ? assets(url, kind, innerReq) : assets instanceof Map ? assets.get(url) : Object.hasOwn(assets, url) ? assets[url] : null);
    if (!found || typeof found === "string") return found;
    const file = ArrayBuffer.isView(found) ? new Uint8Array(found.buffer, found.byteOffset, found.byteLength) : new Uint8Array(found);
    if (file.length < 12 || String.fromCharCode(...file.subarray(0, 4), ...file.subarray(8, 12)) !== "RIFFWEBP") return found;
    if (!module) init(await host.load());
    const decoded = decode(file, budget);
    // blood-pdf warns about what it cannot read.
    if (!decoded) return found;
    const { orientation, icc } = parseMeta(file);
    const image = applyOrientation(decoded, orientation);
    const [data, iccp] = await Promise.all([deflate(image.rows), buildIccp(icc)]);
    return png(image, data, iccp);
  };
}

export default webp;
