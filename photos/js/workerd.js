/* @ts-self-types="./photos.d.ts" */
// Entry point that Cloudflare's bundler picks by itself.
import wasm from "./photos.wasm";
import { init } from "./photos.js";

export { default, init, photos } from "./photos.js";

init(wasm);
