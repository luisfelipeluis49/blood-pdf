// Gives the decoder cut and damaged copies of the files in files/: node webp/test/fuzz.mjs [seconds] [seed] [--debug out.wasm]
//
// A trap is a failure, and so is more than 128 MB of memory or, with a build that stops at overflow, another picture there.
import fs from "node:fs";

const args = process.argv.slice(2);
const debug = args.includes("--debug") ? args.splice(args.indexOf("--debug"), 2)[1] : null;
const [seconds = 30, seed = 1] = args.map(Number);
const folder = new URL("files/", import.meta.url);
const files = fs.readdirSync(folder).filter((f) => f.endsWith(".webp")).map((f) => fs.readFileSync(new URL(f, folder)));
const builds = [new URL("../js/webp.wasm", import.meta.url), ...(debug ? [debug] : [])].map((f) => new WebAssembly.Module(fs.readFileSync(f)));
const instances = [];

let state = seed;
const int = (n) => (state = (state * 48271) % 2147483647) % n;

function damaged() {
  const file = Buffer.from(files[int(files.length)]);
  if (int(4) === 0) return file.subarray(0, int(file.length));
  // Most of the damage goes to the headers.
  for (let k = int(6); k >= 0; k--) file[int(int(3) ? Math.min(file.length, 200) : file.length)] ^= int(2) ? 1 << int(8) : int(256);
  return file;
}

function decode(k, file) {
  if (!instances[k] || instances[k].memory.buffer.byteLength > 48 << 20) {
    instances[k] = new WebAssembly.Instance(builds[k], {}).exports;
    instances[k].__wasm_call_ctors();
  }
  const { memory, blood_alloc: alloc, blood_free: free, webp_decode } = instances[k];
  const src = alloc(file.length + 12, 16), info = src + file.length;
  new Uint8Array(memory.buffer).set(file, src);
  let code = webp_decode(src, file.length, 16, 0, info, 12), rows = "";
  if (code === 1) {
    const [w, h, n] = new Uint32Array(memory.buffer.slice(info, info + 12)), size = (w * n + 1) * h, out = alloc(size, 16);
    code = webp_decode(src, file.length, out, size, info, 12);
    if (code === 0) rows = Buffer.from(memory.buffer, out, size).toString("latin1");
    free(out);
  }
  free(src);
  if (memory.buffer.byteLength > 128 << 20) throw new Error("too much memory");
  return code + rows;
}

let count = 0, good = 0, slowest = 0, failed = 0;
for (const end = Date.now() + seconds * 1000; Date.now() < end; count++) {
  const file = damaged(), start = performance.now();
  try {
    const seen = decode(0, file);
    slowest = Math.max(slowest, performance.now() - start);
    if (seen[0] === "0") good++;
    if (debug && decode(1, file) !== seen) throw new Error("the builds differ");
  } catch (e) {
    instances.length = 0;
    if (failed++ < 5) console.log(`${e.message}: ${file.toString("base64")}`);
  }
}
console.log(`${count} files, ${good} of them decoded, ${failed} failed; the slowest took ${slowest.toFixed(0)} ms`);
process.exitCode = failed ? 1 : 0;
