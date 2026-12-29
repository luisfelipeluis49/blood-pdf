// Smaller JPEG photos for blood-pdf: pdf(html, { assets: photos(net(), { maxWidth: 1600, quality: 75 }) }).

/** What a runtime adds: `load()` finds the wasm. */
export const host = { load: null };
/** Pixels that the photos of one document may have together, because reading them takes time. */
const PIXELS = 500e6;
/** Assumed printable width (inches) when converting `maxImageDpi` to a pixel width cap (A4/Letter with typical margins). */
const PAGE_WIDTH_IN = 7.5;
/** Shared enumerable symbol so middleware cloning `req` with `{ ...req }` keeps the same render budget. */
const RENDER_ID = Symbol.for("blood-pdf.renderBudget");
let module = null;
let wasm = null;

/** Sets the compiled code: a `WebAssembly.Module`, or its bytes where the runtime may compile them. */
export function init(source) {
  source = source?.default ?? source;
  module = source instanceof WebAssembly.Module ? source : new WebAssembly.Module(source);
  wasm = null;
}

/** The JPEG file made smaller; null when that does not save an eighth of it, or when it is damaged, too large or of a rare kind. */
function shrink(file, maxWidth, quality, left, keepMetadata) {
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
    const size = wasm.photos_shrink(src, file.length, out, room, info, 4, maxWidth, quality, left.pixels, keepMetadata ? 1 : 0);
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

/**
 * A source for `assets` that hands over the JPEG photos of `assets` with fewer pixels.
 * @param {import("./photos.d.ts").Assets} assets
 * @param {import("./photos.d.ts").Options} [options]
 */
export function photos(assets, options = {}) {
  const { maxWidth, maxImageDpi, quality = 75, keepMetadata = false } = options;
  if (maxWidth !== undefined && !(Number.isInteger(maxWidth) && maxWidth > 0)) {
    throw new RangeError(`maxWidth has to be a whole number of pixels, not ${maxWidth}`);
  }
  if (maxImageDpi !== undefined && !(typeof maxImageDpi === "number" && Number.isFinite(maxImageDpi) && maxImageDpi > 0)) {
    throw new RangeError(`maxImageDpi has to be a positive number, not ${maxImageDpi}`);
  }
  if (!(Number.isInteger(quality) && quality > 0 && quality <= 100)) {
    throw new RangeError(`quality has to be a whole number from 1 to 100, not ${quality}`);
  }
  if (typeof keepMetadata !== "boolean") {
    throw new TypeError(`keepMetadata has to be a boolean, not ${keepMetadata}`);
  }
  const dpiWidth = maxImageDpi !== undefined ? Math.max(1, Math.round(maxImageDpi * PAGE_WIDTH_IN)) : undefined;
  const targetWidth = maxWidth !== undefined && dpiWidth !== undefined
    ? Math.min(maxWidth, dpiWidth)
    : maxWidth ?? dpiWidth ?? 1600;
  const budgets = new WeakMap();
  return async (url, kind, req) => {
    const budget = getBudget(budgets, req);
    const found = await (typeof assets === "function" ? assets(url, kind, req) : assets instanceof Map ? assets.get(url) : Object.hasOwn(assets, url) ? assets[url] : null);
    if (!found || typeof found === "string") return found;
    const file = ArrayBuffer.isView(found) ? new Uint8Array(found.buffer, found.byteOffset, found.byteLength) : new Uint8Array(found);
    if (file[0] !== 0xff || file[1] !== 0xd8) return found;
    if (!module) init(await host.load());
    // No picture is wider than 65535 pixels.
    return shrink(file, Math.min(targetWidth, 65535), quality, budget, keepMetadata) ?? found;
  };
}

export default photos;
