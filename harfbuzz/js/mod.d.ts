/**
 * Ready-to-use HarfBuzz WebAssembly module for `@pdfs/blood-pdf`.
 *
 * ```js
 * import { pdf } from "@pdfs/blood-pdf";
 * import { harfbuzz } from "@pdfs/blood-pdf-harfbuzz";
 *
 * const bytes = await pdf(html, { harfbuzz, tagged: true });
 * ```
 *
 * @module
 */

/**
 * Loads and compiles `harfbuzz.wasm` from a custom URL, path, bytes, or existing module.
 * Without arguments, loads `harfbuzzjs/dist/harfbuzz.wasm`.
 */
export declare function load(
  source?: WebAssembly.Module | Uint8Array | ArrayBuffer | ArrayBufferView | URL | string,
): Promise<WebAssembly.Module>;

/**
 * Compiled HarfBuzz WebAssembly module, ready to pass directly as the `harfbuzz` option of `pdf()`.
 */
export declare const harfbuzz: WebAssembly.Module;

export default harfbuzz;
