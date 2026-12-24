// Smaller JPEG photos for blood-pdf: pdf(html, { assets: photos(net(), { maxWidth: 1600, quality: 75 }) }).

/** What a runtime adds: `load()` finds the wasm. */
export const host = { load: null };
/** Pixels that the photos of one document may have together, because reading them takes time. */
const PIXELS = 500e6;
let module = null;
let wasm = null;

/** Sets the compiled code: a `WebAssembly.Module`, or its bytes where the runtime may compile them. */
export function init(source) {
  source = source?.default ?? source;
  module = source instanceof WebAssembly.Module ? source : new WebAssembly.Module(source);
  wasm = null;
}

/** The JPEG file made smaller; null when that does not save an eighth of it, or when it is damaged, too large or of a rare kind. */
function shrink(file, maxWidth, quality, left) {
  let small = null;
  try {
    if (!wasm) {
      wasm = new WebAssembly.Instance(module, {}).exports;
      wasm.__wasm_call_ctors();
    }
    const { memory, blood_alloc: alloc, blood_free: free } = wasm;
    const room = file.length - (file.length >> 3);
    const src = alloc(file.length + room + 4, 16);
    if (!src) return null;
    const out = src + file.length, info = out + room;
    new Uint8Array(memory.buffer).set(file, src);
    const size = wasm.photos_shrink(src, file.length, out, room, info, 4, maxWidth, quality, left.pixels);
    left.pixels -= new DataView(memory.buffer).getUint32(info, true);
    if (size) small = new Uint8Array(memory.buffer, out, size).slice();
    free(src);
    // Memory never shrinks: start afresh rather than hold on to a lot of it.
    if (memory.buffer.byteLength > 48 << 20) wasm = null;
  } catch {
    // A trap leaves the instance in an unknown state.
    wasm = null;
  }
  return small;
}

/**
 * A source for `assets` that hands over the JPEG photos of `assets` with fewer pixels.
 * @param {import("./photos.d.ts").Assets} assets
 * @param {import("./photos.d.ts").Options} [options]
 */
export function photos(assets, { maxWidth = 1600, quality = 75 } = {}) {
  if (!(Number.isInteger(maxWidth) && maxWidth > 0)) throw new RangeError(`maxWidth has to be a whole number of pixels, not ${maxWidth}`);
  if (!(Number.isInteger(quality) && quality > 0 && quality <= 100)) throw new RangeError(`quality has to be a whole number from 1 to 100, not ${quality}`);
  const budgets = new WeakMap();
  return async (url, kind, req = {}) => {
    const found = await (typeof assets === "function" ? assets(url, kind, req) : assets instanceof Map ? assets.get(url) : Object.hasOwn(assets, url) ? assets[url] : null);
    if (!found || typeof found === "string") return found;
    const file = ArrayBuffer.isView(found) ? new Uint8Array(found.buffer, found.byteOffset, found.byteLength) : new Uint8Array(found);
    if (file[0] !== 0xff || file[1] !== 0xd8) return found;
    if (!module) init(await host.load());
    if (!budgets.has(req)) budgets.set(req, { pixels: PIXELS });
    // No picture is wider than 65535 pixels.
    return shrink(file, Math.min(maxWidth, 65535), quality, budgets.get(req)) ?? found;
  };
}

export default photos;
