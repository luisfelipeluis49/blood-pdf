/* @ts-self-types="./mod.d.ts" */
// Entry point for Node.js, Deno, Bun and browsers. Each font is read when it is needed for the first time.
import { list } from "./list.js";

async function read(url) {
  if (url.protocol === "file:") {
    const mod = "node:fs/promises";
    const fs = globalThis.process?.getBuiltinModule?.(mod) ?? (await import(/* @vite-ignore */ /* webpackIgnore: true */ mod));
    return fs.readFile(url);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return new Uint8Array(await response.arrayBuffer());
}

function once(url) {
  let data;
  return () => (data ??= read(url).catch((cause) => {
    data = undefined;
    throw cause;
  }));
}

/** Sans, Serif and Mono, each regular, bold, italic and bold italic. */
export const liberation = list([
  // Written out, so that bundlers find the files.
  new URL("./sans.bin", import.meta.url),
  new URL("./sans-bold.bin", import.meta.url),
  new URL("./sans-italic.bin", import.meta.url),
  new URL("./sans-bold-italic.bin", import.meta.url),
  new URL("./serif.bin", import.meta.url),
  new URL("./serif-bold.bin", import.meta.url),
  new URL("./serif-italic.bin", import.meta.url),
  new URL("./serif-bold-italic.bin", import.meta.url),
  new URL("./mono.bin", import.meta.url),
  new URL("./mono-bold.bin", import.meta.url),
  new URL("./mono-italic.bin", import.meta.url),
  new URL("./mono-bold-italic.bin", import.meta.url),
].map(once));
