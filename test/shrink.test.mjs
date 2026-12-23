// Checks tools/shrink.mjs, which rewrites the finished module: every rewrite keeps the bits, and it refuses what it
// does not expect.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { shrinkWasm } from "../tools/shrink.mjs";

// A module with one memory and an exported function for each constant, which stores it at address 0.
function module(consts) {
  const section = (id, bytes) => [id, ...(bytes.length < 128 ? [bytes.length] : [bytes.length % 128 | 128, bytes.length >> 7]), ...bytes];
  const bodies = consts.map(([op, bytes]) => {
    const code = [0, 0x41, 0, ...(op === 0x44 ? [0x44, ...bytes, 0x39, 3, 0] : [0xfd, 12, ...bytes, 0xfd, 11, 4, 0]), 0x0b];
    return [code.length, ...code];
  });
  const exports = consts.flatMap((_, i) => [1, 0x41 + i, 0, i]);
  return new Uint8Array([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, [1, 0x60, 0, 0]),
    ...section(3, [consts.length, ...consts.map(() => 0)]),
    ...section(5, [1, 0, 1]),
    ...section(7, [consts.length + 1, ...exports, 1, 0x6d, 2, 0]),
    ...section(10, [consts.length, ...bodies.flat()]),
  ]);
}
const f64 = (v) => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return [0x44, [...b]]; };
const v128 = (lo, hi) => { const b = Buffer.alloc(16); b.writeBigInt64LE(lo); b.writeBigInt64LE(hi, 8); return [0xfd, [...b]]; };
const stored = (wasm, n) => {
  const x = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
  return Array.from({ length: n }, (_, i) => (x[String.fromCharCode(0x41 + i)](), Buffer.from(x.m.buffer, 0, 16).toString("hex")));
};

test("constants keep their bits and only get shorter", () => {
  const nan = Buffer.from("0100000000f8ff7f", "hex");
  const consts = [f64(0), f64(-0), f64(1), f64(-1), f64(0.5), f64(0.1), f64(1e300), f64(2 ** 31 - 1), f64(-(2 ** 31)), f64(2 ** 31), f64(Infinity), f64(-Infinity), f64(NaN), [0x44, [...nan]], f64(-0.75),
    v128(0n, 0n), v128(-1n, -1n), v128(5n, 5n), v128(0x1234567890abcdefn, 0x1234567890abcdefn), v128(1n, 2n)];
  const before = module(consts);
  const { wasm, counts } = shrinkWasm(before);
  assert.deepEqual(stored(wasm, consts.length), stored(before, consts.length));
  // 0, 1, -1, 2^31 - 1 and -2^31 as integers; -0, 0.5, 2^31, both infinities and -0.75 as f32;
  // four v128 with equal halves. 0.1, 1e300 and both NaNs stay.
  assert.deepEqual(counts, { v128: 4, int: 5, f32: 6 });
  assert.ok(wasm.length < before.length);
  assert.deepEqual(shrinkWasm(wasm).wasm, wasm, "a second pass changes nothing");
});

test("unknown instructions and broken modules stop it", () => {
  const good = module([f64(1)]);
  const bad = Buffer.from(good);
  bad[bad.length - 15] = 0xfe; // an atomic opcode where `i32.const 0` was
  assert.throws(() => shrinkWasm(bad), /opcode 254/);
  assert.throws(() => shrinkWasm(good.subarray(0, good.length - 1)));
});

test("the built engine has nothing left to shorten", () => {
  const wasm = fs.readFileSync(new URL("../js/blood-pdf.wasm", import.meta.url));
  assert.deepEqual(shrinkWasm(wasm).counts, { v128: 0, int: 0, f32: 0 });
});
