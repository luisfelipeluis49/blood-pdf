/* @ts-self-types="./webp.d.ts" */
// Entry point that Cloudflare's bundler picks by itself.
import wasm from "./webp.wasm";
import { init } from "./webp.js";

export { default, init, webp } from "./webp.js";

init(wasm);
