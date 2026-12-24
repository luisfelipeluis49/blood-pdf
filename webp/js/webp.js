// WebP images for blood-pdf, which gets them as PNG: pdf(html, { assets: webp(net()) }).

/** What a runtime adds: `load()` finds the wasm. */
export const host = { load: null };
/** Pixels that the images of one document may have together; decoding them takes time and memory. */
const PIXELS = 40e6;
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

/** `data` as a zlib stream of blocks that are not compressed, without the checksum. */
function stored(data) {
  const n = Math.ceil(data.length / 65535);
  const out = new Uint8Array(data.length + n * 5 + 2);
  out.set([0x78, 1]);
  for (let k = 0; k < n; k++) {
    const part = data.subarray(k * 65535, k * 65535 + 65535), size = part.length, at = 2 + k * 65540;
    out.set([k === n - 1 ? 1 : 0, size, size >> 8, ~size, ~size >> 8], at);
    out.set(part, at + 5);
  }
  return out;
}

/** A PNG without checksums, which blood-pdf does not look at. */
function png({ width, height, channels }, data) {
  const out = new Uint8Array(57 + data.length);
  const view = new DataView(out.buffer);
  const word = (at, v) => view.setUint32(at, v);
  // Signature, IHDR of 13 bytes, IDAT and IEND.
  [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, width, height].forEach((v, k) => word(k * 4, v));
  out.set([8, channels === 4 ? 6 : 2], 24);
  word(33, data.length);
  word(37, 0x49444154);
  out.set(data, 41);
  word(49 + data.length, 0x49454e44);
  return out;
}

/**
 * A source for `assets` that hands over the WebP images of `assets` as PNG.
 * @param {import("./webp.d.ts").Assets} assets
 */
export function webp(assets) {
  const budgets = new WeakMap();
  const lone = {};
  return async (url, kind, req = lone) => {
    const found = await (typeof assets === "function" ? assets(url, kind, req) : assets instanceof Map ? assets.get(url) : Object.hasOwn(assets, url) ? assets[url] : null);
    if (!found || typeof found === "string") return found;
    const file = ArrayBuffer.isView(found) ? new Uint8Array(found.buffer, found.byteOffset, found.byteLength) : new Uint8Array(found);
    if (String.fromCharCode(...file.subarray(0, 4), ...file.subarray(8, 12)) !== "RIFFWEBP") return found;
    if (!module) init(await host.load());
    if (!budgets.has(req) || req === lone) budgets.set(req, { pixels: PIXELS });
    const image = decode(file, budgets.get(req));
    // blood-pdf warns about what it cannot read.
    if (!image) return found;
    // Pictures with transparency are unpacked and compressed again there, the others go into the PDF as they are.
    const data = image.channels === 4 ? stored(image.rows) : new Uint8Array(await new Response(new Blob([image.rows]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
    return png(image, data);
  };
}

export default webp;
