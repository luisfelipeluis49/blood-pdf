/* @ts-self-types="./avif.d.ts" */
// Entry point for Node.js, Deno, Bun and browsers.
import { host } from "./avif.js";

export { default, init, avif } from "./avif.js";

host.load = async () => {
  const url = new URL("./avif.wasm", import.meta.url);
  if (url.protocol !== "file:") return (await fetch(url)).arrayBuffer();
  const mod = "node:fs/promises";
  const fs = globalThis.process?.getBuiltinModule?.(mod) ?? (await import(/* @vite-ignore */ /* webpackIgnore: true */ mod));
  return fs.readFile(url);
};
