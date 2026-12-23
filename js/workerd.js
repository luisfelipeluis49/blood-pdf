// Entry point that Cloudflare's bundler picks by itself.
import wasm from "./blood-pdf.wasm";
import { init } from "./engine.js";

export * from "./workers.js";
export { default } from "./workers.js";

init(wasm);
