// Checks tools/shrink.mjs, which rewrites Blood's IR and the finished module: every rewrite keeps the bits, and the
// rewrites refuse what they do not expect.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { limitWasm, shrinkIR, shrinkWasm } from "../tools/shrink.mjs";

// A module with one memory and an exported function for each constant, which stores it at address 0.
function module(consts) {
  const section = (id, bytes) => [id, ...(bytes.length < 128 ? [bytes.length] : [bytes.length % 128 | 128, bytes.length >> 7]), ...bytes];
  const bodies = consts.map(([op, bytes]) => {
    const st = op === 0x42 ? [0x42, ...bytes, 0x37, 3, 0] : op === 0x43 ? [0x43, ...bytes, 0x38, 2, 0] : op === 0x44 ? [0x44, ...bytes, 0x39, 3, 0] : [0xfd, 12, ...bytes, 0xfd, 11, 4, 0];
    const code = [0, 0x41, 0, ...st, 0x0b];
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
const sleb = (n) => { const a = []; for (;;) { const c = Number(n & 127n); n >>= 7n; if ((n === 0n && !(c & 64)) || (n === -1n && c & 64)) return a.push(c), a; a.push(c | 128); } };
const i64 = (v) => [0x42, sleb(v)];
const f32 = (v) => { const b = Buffer.alloc(4); b.writeFloatLE(v); return [0x43, [...b]]; };
const f64 = (v) => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return [0x44, [...b]]; };
const v128 = (lo, hi) => { const b = Buffer.alloc(16); b.writeBigInt64LE(lo); b.writeBigInt64LE(hi, 8); return [0xfd, [...b]]; };
const stored = (wasm, n) => {
  const x = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
  return Array.from({ length: n }, (_, i) => (new Uint8Array(x.m.buffer, 0, 16).fill(0), x[String.fromCharCode(0x41 + i)](), Buffer.from(x.m.buffer, 0, 16).toString("hex")));
};

test("constants keep their bits and only get shorter", () => {
  const nan = Buffer.from("0100000000f8ff7f", "hex");
  const consts = [f64(0), f64(-0), f64(1), f64(-1), f64(0.5), f64(0.1), f64(1e300), f64(2 ** 31 - 1), f64(-(2 ** 31)), f64(2 ** 31), f64(Infinity), f64(-Infinity), f64(NaN), [0x44, [...nan]], f64(-0.75),
    f32(0), f32(-0), f32(42), f32(0.5),
    i64(0xffffffffn), i64(0xfffffffen), i64(1n << 32n), i64(-1n << 32n), i64(0x1234567890abcdefn),
    v128(0n, 0n), v128(-1n, -1n), v128(5n, 5n), v128(0x2020202020202020n, 0x2020202020202020n), v128(0x1234567890abcdefn, 0x1234567890abcdefn), v128(1n, 2n)];
  const before = module(consts);
  const { wasm, counts } = shrinkWasm(before);
  assert.deepEqual(stored(wasm, consts.length), stored(before, consts.length));
  // 0, 1, -1, 2^31 - 1 and -2^31 as integers plus f32(0), f32(42); -0, 0.5, 2^31, both infinities and -0.75 as f32;
  // four i64 constants shortened; five v128 with repeated lanes.
  assert.deepEqual(counts, { v128: 5, int: 7, f32: 6, i64: 4 });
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
  assert.deepEqual(shrinkWasm(wasm).counts, { v128: 0, int: 0, f32: 0, i64: 0 });
  const names = WebAssembly.Module.exports(new WebAssembly.Module(wasm)).map((e) => e.name);
  assert.ok(names.includes("mem_limit") && names.includes("mem_need"));
});

test("limitWasm guards memory.grow with mem_limit and mem_need", () => {
  const section = (id, bytes) => [id, bytes.length, ...bytes];
  // Minimal module: 1 memory (1 page), exported `grow(delta: i32) -> i32`.
  const raw = new Uint8Array([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, [1, 0x60, 1, 0x7f, 1, 0x7f]),
    ...section(3, [1, 0]),
    ...section(5, [1, 0, 1]),
    ...section(7, [2, 4, 103, 114, 111, 119, 0, 0, 1, 109, 2, 0]),
    ...section(10, [1, 6, 0, 0x20, 0, 0x40, 0, 0x0b]),
  ]);
  const { wasm, rewritten } = limitWasm(raw);
  assert.equal(rewritten, 1);
  const x = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
  assert.equal(x.mem_limit.value, -1);
  assert.equal(x.mem_need.value, 0);
  assert.equal(x.grow(2), 1);
  assert.equal(x.m.buffer.byteLength, 3 * 65536);
  x.mem_limit.value = 5;
  assert.equal(x.grow(2), 3);
  assert.equal(x.m.buffer.byteLength, 5 * 65536);
  assert.throws(() => x.grow(1), WebAssembly.RuntimeError);
  assert.equal(x.mem_need.value, 6);
  assert.equal(x.m.buffer.byteLength, 5 * 65536);
  // Module without memory.grow is refused.
  assert.throws(() => limitWasm(module([f64(1)])), /no memory\.grow/);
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

test("IR: traps, inlining marks, copy on write, grow, free and checks", () => {
  const r = shrinkIR(ir);
  assert.deepEqual([r.traps, r.inline, r.cow, r.grow, r.free, r.checks], [1, 1, 1, 0, 0, 0]);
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
  const outline = `define internal fastcc i32 @g(ptr %buf, ptr %base, i64 %len, i64 %i, i32 %a, i32 %b, i64 %x, i64 %y) #0 {
entry:
  %bg1_h = load ptr, ptr %buf, align 8
  %bg1_lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1
  %bg1_l = load i64, ptr %bg1_lp, align 8, !range !{i64 0, i64 281474976710656}
  %bgoob_1 = icmp uge i64 %i, %bg1_l
  br i1 %bgoob_1, label %bg_trap_1, label %bg_ok_1, !prof !0
bg_trap_1:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
bg_ok_1:
  call void @llvm.assume(i1 true) [ "separate_storage"(ptr %bg1_h, ptr %buf) ]
  %bgepi_1 = trunc i64 %i to i32
  %bgep_1 = getelementptr nuw i32, ptr %bg1_h, i32 %bgepi_1
  %v1 = load i32, ptr %bgep_1, align 4
  %oob_2 = icmp uge i64 %i, %len
  br i1 %oob_2, label %idx_trap_2, label %idx_ok_2, !prof !0
idx_trap_2:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
idx_ok_2:
  %gepi_s_2 = trunc i64 %i to i32
  %gep_s_2 = getelementptr nuw i8, ptr %base, i32 %gepi_s_2
  %v2 = load i8, ptr %gep_s_2, align 1
  %dz_3 = icmp eq i32 %b, 0
  br i1 %dz_3, label %dz_trap_3, label %dz_nz_3, !prof !0
dz_trap_3:
  call void @__blood_trap_div_zero(ptr @.site_anon) #1
  unreachable
dz_nz_3:
  %dmin_3 = icmp eq i32 %a, -2147483648
  %dm1_3 = icmp eq i32 %b, -1
  %dov_3 = and i1 %dmin_3, %dm1_3
  br i1 %dov_3, label %dov_trap_3, label %dz_ok_3, !prof !0
dov_trap_3:
  call void @__blood_trap_div_overflow(ptr @.site_anon) #1
  unreachable
dz_ok_3:
  %q = sdiv i32 %a, %b
  %dz_5 = icmp eq i64 %y, 0
  br i1 %dz_5, label %dz_trap_5, label %dz_nz_5, !prof !0
dz_trap_5:
  call void @__blood_trap_div_zero(ptr @.site_anon) #1
  unreachable
dz_nz_5:
  %dmin_5 = icmp eq i64 %x, -9223372036854775808
  %dm1_5 = icmp eq i64 %y, -1
  %dov_5 = and i1 %dmin_5, %dm1_5
  br i1 %dov_5, label %dov_trap_5, label %dz_ok_5, !prof !0
dov_trap_5:
  call void @__blood_trap_div_overflow(ptr @.site_anon) #1
  unreachable
dz_ok_5:
  %q64 = sdiv i64 %x, %y
  %bdcp_4 = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 2
  %bdcap_4 = load i64, ptr %bdcp_4, align 8
  %bdst_4 = icmp eq i64 %bdcap_4, 0
  br i1 %bdst_4, label %bddn_4, label %bdfr_4
bdfr_4:
  %bdp_4 = load ptr, ptr %buf, align 8
  %bdpi_4 = ptrtoint ptr %bdp_4 to i64
  call fastcc i8 @blood$std.rt.buf_free_sized$0000(i64 %bdpi_4, i64 %bdcap_4, i64 32) cold noinline
  br label %bddn_4
bddn_4:
  ret i32 %q
}
`;
  const o = shrinkIR(outline);
  assert.deepEqual([o.traps, o.free, o.checks], [6, 1, 4]);
  assert.match(o.text, /@__shrink_bg4_ld\(/);
  assert.match(o.text, /@__shrink_s1\(/);
  assert.match(o.text, /@__shrink_sdiv32\(/);
  assert.match(o.text, /@__shrink_sdiv64\(/);
  assert.match(o.text, /@__shrink_free\(ptr %buf, i32 32\)/);
  assert.equal(shrinkIR(o.text).text, o.text);
  // Blood 0.0.22 leaves out `nuw` and `cold`.
  assert.deepEqual({ ...shrinkIR(outline.replaceAll("getelementptr nuw", "getelementptr").replace(") cold noinline", ") noinline")), text: "" }, { ...o, text: "" });
  // Every outlined check helper traps before any data load, store or division.
  for (const fn of o.text.match(/^define linkonce_odr hidden fastcc [^]*?\n}\n/gm)) {
    if (fn.includes("@__shrink_free")) continue;
    assert.match(fn, /br i1 %\w+, label %trap, label %ok\ntrap:\n  call void @llvm\.trap\(\)\n  unreachable\nok:\n/);
    const beforeOk = fn.split("\nok:\n")[0];
    assert.doesNotMatch(beforeOk, /\bstore\b|\bsdiv\b|\bsrem\b|\budiv\b|\burem\b|getelementptr nuw/);
  }
  assert.throws(() => shrinkIR(outline.replace("i64 32) cold noinline", "i64 0) cold noinline")), /out of range/);

  const extra = `define weak_odr hidden void @__blood_drop_t_Buf_Atom_0(ptr nonnull nocapture %p) #0 comdat {
entry:
  %cp = getelementptr inbounds { ptr, i64, i64 }, ptr %p, i64 0, i32 2
  %cap = load i64, ptr %cp, align 8
  %stat = icmp eq i64 %cap, 0
  br i1 %stat, label %done, label %free_blk
free_blk:
  %ptr = load ptr, ptr %p, align 8
  %fpi = ptrtoint ptr %ptr to i64
  call fastcc i8 @blood$std.rt.buf_free_sized$0000(i64 %fpi, i64 %cap, i64 20) noinline
  br label %done
done:
  ret void
}
define internal fastcc i32 @h(ptr %buf, ptr %arr, i64 %i, i64 %j, i32 %a, i32 %b) #0 {
entry:
  %bg1_h = load ptr, ptr %buf, align 8
  %bg1_lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1
  %bg1_l = load i64, ptr %bg1_lp, align 8, !range !{i64 0, i64 281474976710656}
  %bgoob_1 = icmp uge i64 %i, %bg1_l
  br i1 %bgoob_1, label %bg_trap_1, label %bg_ok_1, !prof !0
bg_trap_1:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
bg_ok_1:
  %bgepi_1 = trunc i64 %i to i32
  %bgep_1 = getelementptr i64, ptr %bg1_h, i32 %bgepi_1
  %v64 = load i64, ptr %bgep_1, align 8
  %bs2_h = load ptr, ptr %buf, align 8
  %bs2_lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1
  %bs2_l = load i64, ptr %bs2_lp, align 8, !range !{i64 0, i64 281474976710656}
  %bsoob_2 = icmp uge i64 %i, %bs2_l
  br i1 %bsoob_2, label %bs_trap_2, label %bs_inb_2, !prof !0
bs_trap_2:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
bs_inb_2:
  %bswepi_2 = trunc i64 %i to i32
  %bswep_2 = getelementptr i32, ptr %bs2_h, i32 %bswepi_2
  store i32 %a, ptr %bswep_2, align 4
  %bsl3_h = load ptr, ptr %buf, align 8
  %bsl3_lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1
  %bsl3_l = load i64, ptr %bsl3_lp, align 8, !range !{i64 0, i64 281474976710656}
  %bsla_3 = icmp ugt i64 %i, %j
  %bslb_3 = icmp ugt i64 %j, %bsl3_l
  %bsloob_3 = or i1 %bsla_3, %bslb_3
  br i1 %bsloob_3, label %bsl_trap_3, label %bsl_ok_3, !prof !0
bsl_trap_3:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
bsl_ok_3:
  %bsl_z_3 = icmp eq i64 %bsl3_l, 0
  %bsl_nz_3 = icmp ne ptr %bsl3_h, null
  %bsl_inv_3 = or i1 %bsl_z_3, %bsl_nz_3
  call void @llvm.assume(i1 %bsl_inv_3)
  br i1 %bsl_z_3, label %bsl_null_3, label %bsl_nn_3
bsl_null_3:
  br label %bsl_done_3
bsl_nn_3:
  %bslepi_3 = trunc i64 %i to i32
  %bslep_3 = getelementptr i8, ptr %bsl3_h, i32 %bslepi_3
  br label %bsl_done_3
bsl_done_3:
  %bslres_p_3 = phi ptr [ @__blood_buf_empty, %bsl_null_3 ], [ %bslep_3, %bsl_nn_3 ]
  %bslres_l_3 = sub i64 %j, %i
  %bslv0_3 = insertvalue { ptr, i64 } poison, ptr %bslres_p_3, 0
  %sl = insertvalue { ptr, i64 } %bslv0_3, i64 %bslres_l_3, 1
  %oob_4 = icmp uge i64 %i, 16
  br i1 %oob_4, label %idx_trap_4, label %idx_ok_4, !prof !0
idx_trap_4:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
idx_ok_4:
  %gepi_a_4 = trunc i64 %i to i32
  %gep_a_4 = getelementptr [16 x i16], ptr %arr, i32 0, i32 %gepi_a_4
  %v16 = load i16, ptr %gep_a_4, align 2
  %dz_5 = icmp eq i32 %b, 0
  br i1 %dz_5, label %dz_trap_5, label %dz_nz_5, !prof !0
dz_trap_5:
  call void @__blood_trap_div_zero(ptr @.site_anon) #1
  unreachable
dz_nz_5:
  %q = udiv i32 %a, %b
  ret i32 %q
}
`;
  const ex = shrinkIR(extra);
  assert.deepEqual([ex.free, ex.checks], [1, 5]);
  assert.match(ex.text, /@__shrink_free\(ptr %p, i32 20\)/);
  assert.match(ex.text, /@__shrink_bg8_ld\(/);
  assert.match(ex.text, /@__shrink_bg4_st\(/);
  assert.match(ex.text, /@__shrink_bsl1\(/);
  assert.match(ex.text, /@__shrink_s2\(/);
  assert.match(ex.text, /@__shrink_udiv32\(/);
  assert.equal(shrinkIR(ex.text).text, ex.text);
  for (const fn of ex.text.match(/^define linkonce_odr hidden fastcc [^]*?\n}\n/gm)) {
    if (fn.includes("@__shrink_free")) continue;
    assert.match(fn, /br i1 %\w+, label %trap, label %ok\ntrap:\n  call void @llvm\.trap\(\)\n  unreachable\nok:\n/);
    const beforeOk = fn.split("\nok:\n")[0];
    assert.doesNotMatch(beforeOk, /\bstore\b|\budiv\b|\burem\b|getelementptr nuw/);
  }
  const spec = `define internal fastcc i32 @spec(ptr %e, i32 %k) #0 {
entry:
  %g1 = getelementptr inbounds i8, ptr %e, i32 24
  %i1 = zext i32 %k to i64
  %bg1_h = load ptr, ptr %g1, align 8
  %bg1_lp = getelementptr inbounds { ptr, i64, i64 }, ptr %g1, i64 0, i32 1
  %bg1_l = load i64, ptr %bg1_lp, align 8, !range !{i64 0, i64 281474976710656}
  %bgoob_1 = icmp uge i64 %i1, %bg1_l
  br i1 %bgoob_1, label %bg_trap_1, label %bg_ok_1, !prof !0
bg_trap_1:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
bg_ok_1:
  %bgepi_1 = trunc i64 %i1 to i32
  %bgep_1 = getelementptr i32, ptr %bg1_h, i32 %bgepi_1
  %v1 = load i32, ptr %bgep_1, align 4
  %g2 = getelementptr inbounds i8, ptr %e, i32 24
  %bg2_h = load ptr, ptr %g2, align 8
  %bg2_lp = getelementptr inbounds { ptr, i64, i64 }, ptr %g2, i64 0, i32 1
  %bg2_l = load i64, ptr %bg2_lp, align 8, !range !{i64 0, i64 281474976710656}
  %bgoob_2 = icmp uge i64 %i1, %bg2_l
  br i1 %bgoob_2, label %bg_trap_2, label %bg_ok_2, !prof !0
bg_trap_2:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
bg_ok_2:
  %bgepi_2 = trunc i64 %i1 to i32
  %bgep_2 = getelementptr i32, ptr %bg2_h, i32 %bgepi_2
  %v2 = load i32, ptr %bgep_2, align 4
  %g3 = getelementptr inbounds i8, ptr %e, i32 24
  %bg3_h = load ptr, ptr %g3, align 8
  %bg3_lp = getelementptr inbounds { ptr, i64, i64 }, ptr %g3, i64 0, i32 1
  %bg3_l = load i64, ptr %bg3_lp, align 8, !range !{i64 0, i64 281474976710656}
  %bgoob_3 = icmp uge i64 %i1, %bg3_l
  br i1 %bgoob_3, label %bg_trap_3, label %bg_ok_3, !prof !0
bg_trap_3:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
bg_ok_3:
  %bgepi_3 = trunc i64 %i1 to i32
  %bgep_3 = getelementptr i32, ptr %bg3_h, i32 %bgepi_3
  %v3 = load i32, ptr %bgep_3, align 4
  ret i32 %v3
}
`;
  const sp = shrinkIR(spec);
  assert.match(sp.text, /@__shrink_bg4_ld32_f_24\(ptr %e, i32 %k\)/);
  assert.equal(shrinkIR(sp.text).text, sp.text);

  const sls = `define internal fastcc { ptr, i64 } @sub(ptr %p, i64 %len, i32 %a, i32 %b, i64 %c, i64 %d) #0 {
entry:
  %a64 = zext i32 %a to i64
  %b64 = zext i32 %b to i64
  %slsa_1 = icmp ugt i64 %a64, %b64
  %slsb_1 = icmp ugt i64 %b64, %len
  %slsc_1 = or i1 %slsa_1, %slsb_1
  br i1 %slsc_1, label %slstrap_1, label %slsok_1, !prof !0
slstrap_1:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
slsok_1:
  %slspi_1 = trunc i64 %a64 to i32
  %slsp_1 = getelementptr i8, ptr %p, i32 %slspi_1
  %slsl_1 = sub i64 %b64, %a64
  %slsa_2 = icmp ugt i64 %c, %d
  %slsb_2 = icmp ugt i64 %d, %slsl_1
  %slsc_2 = or i1 %slsa_2, %slsb_2
  br i1 %slsc_2, label %slstrap_2, label %slsok_2, !prof !0
slstrap_2:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
slsok_2:
  %slspi_2 = trunc i64 %c to i32
  %slsp_2 = getelementptr i8, ptr %slsp_1, i32 %slspi_2
  %slsl_2 = sub i64 %d, %c
  %v0 = insertvalue { ptr, i64 } poison, ptr %slsp_2, 0
  %v1 = insertvalue { ptr, i64 } %v0, i64 %slsl_2, 1
  ret { ptr, i64 } %v1
}
`;
  const sr = shrinkIR(sls);
  assert.equal(sr.checks, 2);
  assert.match(sr.text, /@__shrink_sls32\(ptr %p, i64 %len, i32 %a, i32 %b\)/);
  assert.match(sr.text, /@__shrink_sls\(ptr %slsp_1, i64 %slsl_1, i64 %c, i64 %d\)/);
  assert.equal(shrinkIR(sr.text).text, sr.text);

  const viewsAndWin = `define internal fastcc i8 @vw(ptr %buf, ptr %p, i64 %len, i64 %i, i32 %k) #0 {
entry:
  %bs1_h = load ptr, ptr %buf, align 8
  %bs1_lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1
  %bs1_l = load i64, ptr %bs1_lp, align 8, !range !{i64 0, i64 281474976710656}
  %bs1_cp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 2
  %bs1_c = load i64, ptr %bs1_cp, align 8
  br label %bs_inb_1
bs_inb_1:
  %bssh_1 = icmp eq i64 %bs1_c, 0
  br i1 %bssh_1, label %bs_cow_1, label %bs_wr_1, !prof !0
bs_cow_1:
  %bsc_1cc = call ptr @__blood_buf_cow_t_Buf_u8_0(ptr nonnull %buf, i64 1, i64 1, ptr @.site_anon)
  %bsc_1cv = load { ptr, i64, i64 }, ptr %buf, align 8
  %bsc_1cd = extractvalue { ptr, i64, i64 } %bsc_1cv, 0
  br label %bs_wr_1
bs_wr_1:
  %bswh_1 = phi ptr [ %bs1_h, %bs_inb_1 ], [ %bsc_1cd, %bs_cow_1 ]
  %bswepi_1 = trunc i64 %i to i32
  %bswep_1 = getelementptr i32, ptr %bswh_1, i32 %bswepi_1
  store i32 %k, ptr %bswep_1, align 4
  %bsl2_h = load ptr, ptr %buf, align 8
  %bsl2_lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1
  %bsl2_l = load i64, ptr %bsl2_lp, align 8, !range !{i64 0, i64 281474976710656}
  %bsl_z_2 = icmp eq i64 %bsl2_l, 0
  %bsl_nz_2 = icmp ne ptr %bsl2_h, null
  %bsl_inv_2 = or i1 %bsl_z_2, %bsl_nz_2
  call void @llvm.assume(i1 %bsl_inv_2)
  br i1 %bsl_z_2, label %bsl_null_2, label %bsl_nn_2
bsl_null_2:
  br label %bsl_done_2
bsl_nn_2:
  %bslepi_2 = trunc i64 0 to i32
  %bslep_2 = getelementptr i8, ptr %bsl2_h, i32 %bslepi_2
  br label %bsl_done_2
bsl_done_2:
  %bslres_p_2 = phi ptr [ @__blood_buf_empty, %bsl_null_2 ], [ %bslep_2, %bsl_nn_2 ]
  %bsl3_h = load ptr, ptr %buf, align 8
  %bsl3_lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1
  %bsl3_l = load i64, ptr %bsl3_lp, align 8, !range !{i64 0, i64 281474976710656}
  %bsl3_cp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 2
  %bsl3_c = load i64, ptr %bsl3_cp, align 8
  %bsl_z_3 = icmp eq i64 %bsl3_l, 0
  %bsl_nz_3 = icmp ne ptr %bsl3_h, null
  %bsl_inv_3 = or i1 %bsl_z_3, %bsl_nz_3
  call void @llvm.assume(i1 %bsl_inv_3)
  br i1 %bsl_z_3, label %bsl_null_3, label %bsl_nn_3
bsl_null_3:
  br label %bsl_done_3
bsl_nn_3:
  %bslsh_3 = icmp eq i64 %bsl3_c, 0
  br i1 %bslsh_3, label %bsl_cow_3, label %bsl_ptr_3, !prof !0
bsl_cow_3:
  %bslc_3cc = call ptr @__blood_buf_cow_t_Buf_u8_0(ptr nonnull %buf, i64 1, i64 1, ptr @.site_anon)
  %bslc_3cv = load { ptr, i64, i64 }, ptr %buf, align 8
  %bslc_3cd = extractvalue { ptr, i64, i64 } %bslc_3cv, 0
  br label %bsl_ptr_3
bsl_ptr_3:
  %bslwh_3 = phi ptr [ %bsl3_h, %bsl_nn_3 ], [ %bslc_3cd, %bsl_cow_3 ]
  %bslepi_3 = trunc i64 0 to i32
  %bslep_3 = getelementptr i8, ptr %bslwh_3, i32 %bslepi_3
  br label %bsl_done_3
bsl_done_3:
  %bslres_p_3 = phi ptr [ @__blood_buf_empty, %bsl_null_3 ], [ %bslep_3, %bsl_ptr_3 ]
  %llshort_4 = icmp ult i64 %len, 4
  %llmax_4 = sub i64 %len, 4
  %llhi_4 = icmp ugt i64 %i, %llmax_4
  %lloob_4 = or i1 %llshort_4, %llhi_4
  br i1 %lloob_4, label %lltrap_4, label %llok_4, !prof !0
lltrap_4:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
llok_4:
  %llpi_4 = trunc i64 %i to i32
  %llp_4 = getelementptr i8, ptr %bslres_p_2, i32 %llpi_4
  %ls_a_5 = icmp ugt i64 %i, %len
  %ls_r_5 = sub i64 %len, %i
  %ls_b_5 = icmp ult i64 %ls_r_5, 16
  %ls_c_5 = or i1 %ls_a_5, %ls_b_5
  br i1 %ls_c_5, label %ls_trap_5, label %ls_ok_5, !prof !0
ls_trap_5:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
ls_ok_5:
  %lld_pi_5 = trunc i64 %i to i32
  %lld_p_5 = getelementptr i8, ptr %bslres_p_3, i32 %lld_pi_5
  %k64 = zext i32 %k to i64
  %oob_6 = icmp uge i64 %k64, %len
  br i1 %oob_6, label %idx_trap_6, label %idx_ok_6, !prof !0
idx_trap_6:
  call void @__blood_trap_bounds_check(ptr @.site_anon) #1
  unreachable
idx_ok_6:
  %gepi_s_6 = trunc i64 %k64 to i32
  %gep_s_6 = getelementptr i8, ptr %p, i32 %gepi_s_6
  %b6 = load i8, ptr %gep_s_6, align 1
  ret i8 %b6
}
`;
  const vw = shrinkIR(viewsAndWin);
  assert.deepEqual([vw.cow, vw.checks], [2, 6]);
  assert.match(vw.text, /@__shrink_bf\(ptr %buf, i64 %i, i32 ptrtoint/);
  assert.match(vw.text, /@__shrink_view\(ptr %buf\)/);
  assert.match(vw.text, /@__shrink_mview\(ptr %buf\)/);
  assert.match(vw.text, /@__shrink_win\(ptr %bslres_p_2, i64 %len, i64 %i, i32 4\)/);
  assert.match(vw.text, /@__shrink_win\(ptr %bslres_p_3, i64 %len, i64 %i, i32 16\)/);
  assert.match(vw.text, /@__shrink_s1_32\(ptr %p, i64 %len, i32 %k\)/);
  assert.equal(shrinkIR(vw.text).text, vw.text);
  for (const fn of vw.text.match(/^define linkonce_odr hidden fastcc [^]*?\n}\n/gm)) {
    if (fn.includes("@__shrink_view")) continue;
    assert.match(fn, /br i1 %\w+, label %trap, label %ok\ntrap:\n  call void @llvm\.trap\(\)\n  unreachable\nok:\n/);
  }
});

test("IR it does not expect stops it", () => {
  assert.throws(() => shrinkIR(ir.replace("  unreachable\nbb_1", "  ret void\nbb_1")), /not followed by unreachable/);
  assert.throws(() => shrinkIR(ir.replace("icmp eq i64 %bf7_c, 0", "icmp ult i64 %bf7_c, 2")), /copy-on-write/);
  assert.throws(() => shrinkIR(ir.replace("  %bfc_7cc = call ptr @__blood_buf_cow_t_Buf_Col_1", "  %bfc_7cc = call ptr @g")), /copy-on-write/);
  assert.throws(() => shrinkIR(ir.replace("  store i32 1,", "  store ptr %bfc_7cd, ptr %arg_0\n  store i32 1,")), /still used/);
});
