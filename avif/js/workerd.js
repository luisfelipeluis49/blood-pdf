/* @ts-self-types="./avif.d.ts" */
// Entry point that Cloudflare's bundler picks by itself.
import wasm from "./avif.wasm";
import { init } from "./avif.js";

export { default, init, avif } from "./avif.js";

init(wasm);
