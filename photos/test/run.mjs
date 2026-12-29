// The wasm without its JavaScript, for the tests and the fuzzer.
import fs from "node:fs";

const fallback = new URL("../js/photos.wasm", import.meta.url);

/** Returns a function that shrinks files and says how much memory that took. */
export function load(file = fallback) {
  const module = new WebAssembly.Module(fs.readFileSync(file));
  let wasm = null;
  return (data, maxWidth, quality, room = data.length, pixels = 500e6, keep = 0) => {
    // As in js/photos.js: memory that grew a lot is not kept, and neither is an instance after a trap.
    const now = wasm && wasm.memory.buffer.byteLength <= 48 << 20 ? wasm : new WebAssembly.Instance(module, {}).exports;
    if (now !== wasm) now.__wasm_call_ctors();
    wasm = null;
    const src = now.blood_alloc(data.length + room + 4, 16), out = src + data.length, info = out + room;
    new Uint8Array(now.memory.buffer).set(data, src);
    const size = now.photos_shrink(src, data.length, out, room, info, 4, maxWidth, quality, pixels, keep);
    const small = Buffer.from(now.memory.buffer.slice(out, out + size));
    now.blood_free(src);
    wasm = now;
    return { small: size ? small : null, memory: now.memory.buffer.byteLength };
  };
}
