/* @ts-self-types="./mod.d.ts" */
// Entry point for Node.js, Deno, Bun and browsers.
// Wraps `harfbuzzjs/dist/harfbuzz.wasm` so callers pass `{ harfbuzz }` directly to `pdf()`.

const builtin = async (name) =>
  globalThis.process?.getBuiltinModule?.(name) ?? (await import(/* @vite-ignore */ /* webpackIgnore: true */ name));

async function readBytes(url) {
  if (url.protocol === "file:") {
    const fs = await builtin("node:fs/promises");
    return fs.readFile(url);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`blood-pdf-harfbuzz: ${response.status} for ${url}`);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * Loads and compiles `harfbuzz.wasm` from a URL, path, bytes, or existing module.
 * Without arguments, resolves `harfbuzzjs/dist/harfbuzz.wasm`.
 */
export async function load(source) {
  if (source instanceof WebAssembly.Module) return source;
  if (source != null && !(source instanceof URL) && typeof source !== "string") {
    return WebAssembly.compile(source);
  }
  const url = source instanceof URL
    ? source
    : typeof source === "string"
    ? new URL(source, import.meta.url)
    : new URL(import.meta.resolve("harfbuzzjs/dist/harfbuzz.wasm"));
  if (url.protocol !== "file:" && typeof WebAssembly.compileStreaming === "function") {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`blood-pdf-harfbuzz: ${response.status} for ${url}`);
    return WebAssembly.compileStreaming(response);
  }
  return WebAssembly.compile(await readBytes(url));
}

/** Compiled HarfBuzz WebAssembly module for `pdf(html, { harfbuzz, tagged: true })`. */
export const harfbuzz = await load();

export default harfbuzz;
