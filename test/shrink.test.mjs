// Checks tools/shrink.mjs, which rewrites Blood's IR and the finished module: every rewrite keeps the bits, and the
// rewrites refuse what they do not expect.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { shrinkIR, shrinkWasm } from "../tools/shrink.mjs";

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

const ir = `define weak_odr hidden void @__blood_drop_t_Buf_Col_1(ptr nonnull nocapture %p) alwaysinline #0 comdat {
entry:
  ret void
}
define internal fastcc void @f(ptr %arg_0, i64 %i) #0 {
entry:
  %ok = icmp ult i64 %i, 4
  br i1 %ok, label %bb_1, label %bb_2
bb_2:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
bb_1:
  %bf7_h = load ptr, ptr %arg_0, align 4
  %bf7_cp = getelementptr inbounds { ptr, i64, i64 }, ptr %arg_0, i32 0, i32 2
  %bf7_c = load i64, ptr %bf7_cp, align 8
  %bfsh_7 = icmp eq i64 %bf7_c, 0
  br label %bf_pre_7
bf_pre_7:
  br i1 %bfsh_7, label %bf_cow_7, label %bf_wr_7, !prof !0
bf_cow_7:
  %bfc_7cc = call ptr @__blood_buf_cow_t_Buf_Col_1(ptr nonnull %arg_0, i64 4, i64 4, ptr @.site_anon)
  %bfc_7cv = load { ptr, i64, i64 }, ptr %arg_0, align 8
  %bfc_7cd = extractvalue { ptr, i64, i64 } %bfc_7cv, 0
  br label %bf_wr_7
bf_wr_7:
  %bfwh_7 = phi ptr [ %bf7_h, %bf_pre_7 ], [ %bfc_7cd, %bf_cow_7 ]
  store i32 1, ptr %bfwh_7, align 4
  ret void
}
declare hidden void @__blood_trap_bounds_check(ptr) cold noreturn noinline nounwind
`;

test("IR: traps, inlining marks and the copy on write", () => {
  const r = shrinkIR(ir);
  assert.deepEqual([r.traps, r.inline, r.cow], [1, 1, 1]);
  assert.match(r.text, /bb_2:\n  call void @llvm\.trap\(\)\n  unreachable/);
  assert.match(r.text, /bf_cow_7:\n  call void @llvm\.trap\(\)\n  unreachable\n/);
  assert.match(r.text, /%bfwh_7 = phi ptr \[ %bf7_h, %bf_pre_7 \]\n/);
  assert.match(r.text, /^declare void @llvm\.trap\(\)$/m);
  assert.doesNotMatch(r.text, /alwaysinline|__blood_buf_cow_|bfc_7/);
  assert.equal(shrinkIR(r.text).text, r.text);
  // Element write (bs_cow), slice copy (bc_cow) and mutable slice (bsl_cow) follow the same shape.
  for (const [k, from, to] of [["bs", "bs_inb", "bs_wr"], ["bc", "bc_body", "bc_mv"], ["bsl", "bsl_nn", "bsl_ptr"]]) {
    const s = ir.replaceAll("bf_pre", from).replaceAll("bf_wr", to).replaceAll("bf", k);
    const q = shrinkIR(s);
    assert.equal(q.cow, 1);
    assert.doesNotMatch(q.text, /__blood_buf_cow_/);
  }
});

test("IR it does not expect stops it", () => {
  assert.throws(() => shrinkIR(ir.replace("  unreachable\nbb_1", "  ret void\nbb_1")), /not followed by unreachable/);
  assert.throws(() => shrinkIR(ir.replace("icmp eq i64 %bf7_c, 0", "icmp ult i64 %bf7_c, 2")), /copy-on-write/);
  assert.throws(() => shrinkIR(ir.replace("  %bfc_7cc = call ptr @__blood_buf_cow_t_Buf_Col_1", "  %bfc_7cc = call ptr @g")), /copy-on-write/);
  assert.throws(() => shrinkIR(ir.replace("  store i32 1,", "  store ptr %bfc_7cd, ptr %arg_0\n  store i32 1,")), /still used/);
});
