// Gives the decoder cut and damaged copies of the files in files/: node photos/test/fuzz.mjs [seconds] [seed] [--debug out.wasm]
//
// A trap is a failure, and so is more than 128 MB of memory, more than 5 seconds, a result that can't be read again or, with a build
// that stops at overflow, another result there.
import fs from "node:fs";
import { load } from "./run.mjs";

const args = process.argv.slice(2);
const debug = args.includes("--debug") ? args.splice(args.indexOf("--debug"), 2)[1] : null;
const [seconds = 30, seed = 1] = args.map(Number);
const folder = new URL("files/", import.meta.url);
const files = fs.readdirSync(folder).filter((f) => f.endsWith(".jpg")).map((f) => fs.readFileSync(new URL(f, folder)));
const [release, checked] = [load(), debug && load(debug)];

let state = seed;
const int = (n) => (state = (state * 48271) % 2147483647) % n;

function damaged() {
  const file = Buffer.from(files[int(files.length)]);
  if (int(8) === 0) return file.subarray(0, int(file.length));
  // Most of the damage goes to the headers, which progressive files have more of further on.
  const marks = [...file.keys()].filter((i) => file[i] === 0xff && file[i + 1] >= 0xc0);
  for (let k = int(5); k >= 0; k--) {
    const at = int(3) ? marks[int(marks.length)] + int(24) : int(file.length);
    if (at < file.length) file[at] ^= int(2) ? 1 << int(8) : int(256);
  }
  return file;
}

let count = 0, good = 0, slowest = 0, most = 0, failed = 0;
for (const end = Date.now() + seconds * 1000; Date.now() < end; count++) {
  const file = damaged(), width = [1, 20, 1600, 65535][int(4)], quality = 1 + int(100), start = performance.now();
  try {
    const room = file.length * 4, { small, memory } = release(file, width, quality, room);
    const time = performance.now() - start;
    slowest = Math.max(slowest, time);
    most = Math.max(most, memory);
    if (memory > 128 << 20) throw new Error("too much memory");
    if (time > 5000) throw new Error("too much time");
    if (small) {
      good++;
      // Whatever comes out has to be a file that is fine.
      if (!release(small, 65535, 50, small.length * 4 + 5000).small) throw new Error("the result is damaged");
    }
    if (checked) {
      const other = checked(file, width, quality, room).small;
      if (!small !== !other || (small && !small.equals(other))) throw new Error("the builds differ");
    }
  } catch (e) {
    if (failed++ < 5) console.log(`${e.message} (${width}, ${quality}): ${file.toString("base64")}`);
  }
}
console.log(`${count} files, ${good} of them read, ${failed} failed; the slowest took ${slowest.toFixed(0)} ms, the largest ${(most / 2 ** 20).toFixed(0)} MB`);
process.exitCode = failed ? 1 : 0;
