// Gives the decoder cut and damaged copies of the files in files/: node avif/test/fuzz.mjs [seconds] [seed] [--native program]
//
// A failure is an error that comes out, something else than the file or a whole PNG, or more than 128 MB for one of these small
// pictures. With a program that `node avif/build.mjs --native` made, damaged pictures without their containers go to that one, too,
// which looks at every access to memory, and has to see the same as the module.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { avif } from "../js/mod.js";
import { unpack } from "./read.mjs";

const args = process.argv.slice(2);
const native = args.includes("--native") ? path.resolve(args.splice(args.indexOf("--native"), 2)[1]) : null;
const [seconds = 30, seed = 1] = args.map(Number);
const folder = new URL("files/", import.meta.url);
const files = fs.readdirSync(folder).filter((f) => /\.avif$/.test(f) && f !== "large.avif").map((f) => fs.readFileSync(new URL(f, folder)));
// A picture begins with the header of a sequence, mostly after a mark that has no bytes.
const pictures = files.flatMap((f) => { const at = f.lastIndexOf("mdat") + 4; return at > 3 ? [f.subarray(at)] : []; });
const memories = [], Instance = WebAssembly.Instance;
WebAssembly.Instance = function (...a) { const made = new Instance(...a); memories.push(made.exports.memory); return made; };

let state = seed;
const int = (n) => (state = (state * 48271) % 2147483647) % n;

function damaged(from, head) {
  const file = Buffer.from(from[int(from.length)]);
  if (int(6) === 0) return file.subarray(0, int(file.length) + 1);
  // Most of the damage goes to the headers.
  for (let k = int(5); k >= 0; k--) file[int(int(4) ? Math.min(file.length, head) : file.length)] ^= int(2) ? 1 << int(8) : int(256);
  return file;
}

/** What the native program prints of a picture. */
const module = native && new WebAssembly.Module(fs.readFileSync(new URL("../js/avif.wasm", import.meta.url)));
function hash(data) {
  const { memory, room, decode, rows } = new Instance(module, {}).exports, at = room(data.length);
  new Uint8Array(memory.buffer).set(data, at);
  const info = decode(at, data.length, 4000000, 0);
  if (!info) return 0;
  const [w, h, bits, layout] = new Int32Array(memory.buffer, info, 4), n = layout ? 3 : 1, unit = 1 / 2 ** (bits - 8), out = room(w * n * h);
  rows(0, h, out, n, unit, 0, unit / 16, 0, 0, 1, 0, 0, 0, 0, 1);
  let seen = 2166136261;
  for (const v of new Uint8Array(memory.buffer, out, w * n * h)) seen = Math.imul(seen ^ v, 16777619);
  return seen >>> 0;
}

let count = 0, good = 0, slowest = 0, failed = 0, bare = 0;
const fail = (why, file) => { if (failed++ < 5) console.log(`${why}: ${file.toString("base64")}`); };
const work = native && fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-avif-fuzz-"));
for (const end = Date.now() + seconds * 1000; Date.now() < end; count++) {
  const file = damaged(files, 420), start = performance.now();
  memories.length = 0;
  try {
    const seen = await avif({ a: file })("a", "image");
    slowest = Math.max(slowest, performance.now() - start);
    if (seen !== file) { unpack(seen); good++; }
    if (memories.reduce((n, m) => n + m.buffer.byteLength, 0) > 128 << 20) throw new Error("too much memory");
  } catch (e) {
    fail(e.message, file);
  }
  if (!native || count % 200) continue;
  const some = Array.from({ length: 200 }, () => damaged(pictures, 32)), names = some.map((data, k) => {
    fs.writeFileSync(path.join(work, `${k}`), data);
    return path.join(work, `${k}`);
  });
  const { status, stdout, stderr } = spawnSync(native, names, { encoding: "utf8", timeout: 60000, env: { ...process.env, ASAN_OPTIONS: "detect_leaks=0" } });
  const hashes = stdout.split("\n").slice(0, -1).map((line) => Number(line.split(" ")[1]));
  bare += hashes.filter((h) => h).length;
  hashes.forEach((h, k) => { if (h !== hash(some[k])) fail("the module sees something else", some[k]); });
  if (status !== 0) fail(`${stderr.slice(0, 2000)}\nended with ${status}`, some[Math.min(hashes.length, 199)]);
}
if (work) fs.rmSync(work, { recursive: true, force: true });
console.log(`${count} files, ${good} of them decoded, ${failed} failed; the slowest took ${slowest.toFixed(0)} ms${native ? `; ${bare} pictures decoded by the program` : ""}`);
process.exitCode = failed ? 1 : 0;
