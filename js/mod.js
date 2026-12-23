/* @ts-self-types="./mod.d.ts" */
// Entry point for Node.js, Deno, Bun and browsers.
import { host } from "./engine.js";

export { Browser, createPDFStream, default, init, launch, Page, PAPER_FORMATS_INCHES, PAPER_FORMATS_PT, PAPER_FORMATS_PX, pdf } from "./engine.js";

const fs = () => {
  const mod = "node:fs/promises";
  return globalThis.process?.getBuiltinModule?.(mod) ?? import(/* @vite-ignore */ /* webpackIgnore: true */ mod);
};

host.load = async () => {
  const url = new URL("./blood-pdf.wasm", import.meta.url);
  if (url.protocol === "file:") {
    try {
      return await (await fs()).readFile(url);
    } catch (cause) {
      throw new Error(`blood-pdf: could not read blood-pdf.wasm at ${url.pathname} (${cause.code || cause.message}); mark "@pdfs/blood-pdf" as external in your bundler or pass the wasm bytes to init()`, { cause });
    }
  }
  let response;
  try {
    response = await fetch(url);
  } catch (cause) {
    throw new Error(`blood-pdf: could not fetch blood-pdf.wasm from ${url} (${cause.message}); in server bundlers such as Next.js, add "@pdfs/blood-pdf" to serverExternalPackages or pass the wasm bytes to init()`, { cause });
  }
  if (!response.ok) throw new Error(`blood-pdf: could not load ${url} (${response.status}); serve blood-pdf.wasm beside the bundle or pass it to init()`);
  return response.arrayBuffer();
};
if (globalThis.process?.versions?.node || globalThis.Deno || globalThis.Bun) {
  host.write = async (path, bytes) => (await fs()).writeFile(path, bytes);
  host.read = async (path) => (await fs()).readFile(path);
}
