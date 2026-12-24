/* @ts-self-types="./photos.d.ts" */
// Entry point for Node.js, Deno, Bun and browsers.
import { host } from "./photos.js";

export { default, init, photos } from "./photos.js";

host.load = async () => {
  const url = new URL("./photos.wasm", import.meta.url);
  if (url.protocol !== "file:") return (await fetch(url)).arrayBuffer();
  const mod = "node:fs/promises";
  const fs = globalThis.process?.getBuiltinModule?.(mod) ?? (await import(/* @vite-ignore */ /* webpackIgnore: true */ mod));
  return fs.readFile(url);
};
