/* @ts-self-types="./mod.d.ts" */
// Entry point that Cloudflare's bundler picks by itself.
import wasm from "harfbuzzjs/dist/harfbuzz.wasm";

/** Compiled HarfBuzz WebAssembly module for `pdf(html, { harfbuzz, tagged: true })`. */
export const harfbuzz = wasm;

/** Resolves to the bundled HarfBuzz module (or the module passed in). */
export function load(source) {
  return Promise.resolve(source instanceof WebAssembly.Module ? source : wasm);
}

export default harfbuzz;
