/* @ts-self-types="./mod.d.ts" */
// Entry point for Node.js, Deno, Bun and browsers.
import { host } from "./engine.js";

export { Browser, createPDFStream, default, init, launch, Page, PAPER_FORMATS_INCHES, PAPER_FORMATS_PT, PAPER_FORMATS_PX, pdf } from "./engine.js";

host.load = async () => {
  const url = new URL("./blood-pdf.wasm", import.meta.url);
  if (url.protocol === "file:") return (await import("node:fs/promises")).readFile(url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`blood-pdf: could not load ${url} (${response.status})`);
  return response.arrayBuffer();
};
host.write = async (path, bytes) => (await import("node:fs/promises")).writeFile(path, bytes);
host.read = async (path) => (await import("node:fs/promises")).readFile(path);
