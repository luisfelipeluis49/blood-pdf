// Makes a release build smaller without changing what it does. Used by tools/build.mjs; tested by test/shrink.test.mjs.
//
//   node tools/shrink.mjs ir file.ll counts   rewrites Blood's LLVM IR in place, appends what it changed to `counts`
//   node tools/shrink.mjs wasm in.wasm out.wasm   writes shorter forms of long constants in the code section
//
// Each rewrite is small, and the build fails when what it expects is not there, rather than going on without it.

import fs from "node:fs";
import { fileURLToPath } from "node:url";

// Blood calls `__blood_trap_<kind>(ptr site, ...)` before a trap. That function writes the kind and site to memory, for
// a host that wants to say what went wrong, and then executes `unreachable`. Nobody reads that record here: after any
// trap js/engine.js throws the instance away. So each call can be the trap itself. The condition that leads to it
// stays where it was and nothing runs before it that did not before, but LLVM can now share one `unreachable` per
// function instead of setting up a call at every check. All of them are `cold noreturn` and return void, so the call
// is always followed by `unreachable`, which is checked.
const trapCall = /call void @__blood_trap_\w+\(ptr [^)]*\)( #\d+)?(?=\n\s*unreachable\n)/g;
// `__blood_drop_*` and `__blood_retain_*` are marked alwaysinline, so every list that goes out of scope gets their whole
// body. Without the mark LLVM still inlines the small ones and calls the rest. Only the inlining decision changes.
const alwaysInline = /^((?:define|declare) [^\n]*@__blood_(?:drop|retain)_\w+\([^)]*\)) alwaysinline/gm;
// A write to a list (`e.cols[i].w = v`, `v[i] = x`, slice copy, or mutable slice) first copies the list when its
// capacity is 0, which marks storage the list does not own: a static block that a literal points at. Blood only makes
// those for literals, and no list written to here starts from one (`[]` is empty and has no item to write; clones,
// `Vec.filled` and `Vec.with_capacity` own their block). So those paths (`bf_cow`, `bs_cow`, `bc_cow`, `bsl_cow`)
// become traps: were the assumption ever wrong, the engine stops instead of writing into constant data. Each block
// must be entered only on `cap == 0`, hold the one call to `__blood_buf_cow_*`, and feed only the phi after it;
// anything else stops the build.
const cowMeta = { bf: ["bf_pre", "bf_wr"], bs: ["bs_inb", "bs_wr"], bc: ["bc_body", "bc_mv"], bsl: ["bsl_nn", "bsl_ptr"] };
const cowBlock = /\n((b(?:f|s|c|sl))_cow_(\d+)):\n((?:  [^\n]*\n)*?)  br label %([a-z_]+_(\d+))\n/g;

export function shrinkIR(text) {
  let traps = 0, inline = 0, cow = 0;
  // Labels are local to a function, so the checks look at one function at a time.
  text = text.replace(/^define [^]*?\n}\n/gm, (fn) => {
    fn = fn.replace(cowBlock, (_, label, kind, n, body, target, tn) => {
      const [from, to] = cowMeta[kind];
      const phi = `%${kind}wh_${n} = phi ptr [ %${kind}${n}_h, %${from}_${n} ], [ %${kind}c_${n}cd, %${kind}_cow_${n} ]`;
      if (target !== `${to}_${n}` || tn !== n || body.split("@__blood_buf_cow_").length !== 2 || !fn.includes(`%${kind}sh_${n} = icmp eq i64 %${kind}${n}_c, 0\n`) || fn.split(phi).length !== 2)
        throw new Error(`shrink: ${label} is not the copy-on-write block it should be`);
      cow++;
      return `\n${label}:\n  call void @llvm.trap()\n  unreachable\n`;
    });
    return fn.replace(/, \[ %(b(?:f|s|c|sl))c_(\d+)cd, %\1_cow_\2 \]/g, "");
  });
  if (/%b(?:f|s|c|sl)_cow_\d+ \]|b(?:f|s|c|sl)c_\d+c[cdv]\b/.test(text)) throw new Error("shrink: a value of a removed copy-on-write block is still used");
  text = text.replace(trapCall, () => (traps++, "call void @llvm.trap()"));
  text = text.replace(alwaysInline, (_, head) => (inline++, head));
  if (/call void @__blood_trap_\w+\(ptr /.test(text)) throw new Error("shrink: a call to __blood_trap_* is not followed by unreachable");
  if ((traps || cow) && !/^declare void @llvm\.trap\(\)/m.test(text)) text += "\ndeclare void @llvm.trap()\n";
  return { text, traps, inline, cow };
}

// The code section often holds constants whose bits a shorter pair of instructions also makes:
// - v128.const with two equal halves (18 bytes): i64.const x, i64x2.splat (4 bytes for 0). Same 128 bits.
// - f64.const of an integer in i32's range other than -0 (9 bytes): i32.const n, f64.convert_i32_s. Exact.
// - f64.const that an f32 holds exactly, not NaN (9 bytes): f32.const, f64.promote_f32 (6 bytes). Exact; NaN is left
//   alone because promotion may change its payload.
// wasm-opt folds these pairs back into constants, so this runs after it. Every instruction is decoded, an opcode not
// in the table below stops the build, and the result must validate.
export function shrinkWasm(b) {
  b = Buffer.from(b);
  let p = 0;
  const skip = () => { while (b[p++] & 128); };
  const u = () => { let r = 0, s = 0, c; do { c = b[p++]; r += (c & 127) * 2 ** s; s += 7; } while (c & 128); return r; };
  const uleb = (n) => { const a = []; do { const c = n % 128; n = Math.floor(n / 128); a.push(n ? c | 128 : c); } while (n); return a; };
  const sleb = (n) => { const a = []; for (;;) { const c = Number(n & 127n); n >>= 7n; if ((n === 0n && !(c & 64)) || (n === -1n && c & 64)) return a.push(c), a; a.push(c | 128); } };
  const memarg = () => { if (u() & 64) skip(); skip(); };
  const counts = { v128: 0, int: 0, f32: 0 };
  function body(end) {
    const out = [];
    let last = p;
    for (let n = u(); n > 0; n--) { skip(); p++; }
    while (p < end) {
      const at = p, op = b[p++];
      let rep = null, kind;
      if (op <= 0x01 || op === 0x05 || op === 0x0b || op === 0x0f || op === 0x1a || op === 0x1b || (op >= 0x45 && op <= 0xc4) || op === 0xd1) {}
      else if (op >= 0x02 && op <= 0x04) { if (b[p] === 0x40 || (b[p] >= 0x6f && b[p] <= 0x7f)) p++; else skip(); }
      else if (op === 0x0c || op === 0x0d || op === 0x10 || op === 0x12 || (op >= 0x20 && op <= 0x26) || op === 0x3f || op === 0x40 || op === 0xd2) skip();
      else if (op === 0x0e) { for (let n = u() + 1; n > 0; n--) skip(); }
      else if (op === 0x11 || op === 0x13) { skip(); skip(); }
      else if (op === 0x1c) { for (let n = u(); n > 0; n--) if (b[p++] < 0x6f) throw new Error("shrink: select type"); }
      else if (op >= 0x28 && op <= 0x3e) memarg();
      else if (op === 0x41 || op === 0x42) skip();
      else if (op === 0x43) p += 4;
      else if (op === 0x44) {
        const v = b.readDoubleLE(p);
        p += 8;
        if (Number.isInteger(v) && v >= -(2 ** 31) && v < 2 ** 31 && !Object.is(v, -0)) { rep = [0x41, ...sleb(BigInt(v)), 0xb7]; kind = "int"; }
        else if (!Number.isNaN(v) && Math.fround(v) === v) { const f = Buffer.alloc(4); f.writeFloatLE(v); rep = [0x43, ...f, 0xbb]; kind = "f32"; }
      } else if (op === 0xd0) p++;
      else if (op === 0xfc) {
        const s = u();
        if (s === 8 || s === 10 || s === 12 || s === 14) { skip(); skip(); }
        else if (s === 9 || s === 11 || s === 13 || (s >= 15 && s <= 17)) skip();
        else if (s > 7) throw new Error(`shrink: opcode fc ${s}`);
      } else if (op === 0xfd) {
        const s = u();
        if (s <= 11 || s === 92 || s === 93) memarg();
        else if (s === 12) {
          const lo = b.readBigInt64LE(p), hi = b.readBigInt64LE(p + 8);
          p += 16;
          if (lo === hi) { rep = [0x42, ...sleb(lo), 0xfd, 0x12]; kind = "v128"; }
        } else if (s === 13) p += 16;
        else if (s >= 21 && s <= 34) p++;
        else if (s >= 84 && s <= 91) { memarg(); p++; }
        else if (s > 255) throw new Error(`shrink: opcode fd ${s}`);
      } else throw new Error(`shrink: opcode ${op}`);
      if (rep && rep.length < p - at) { out.push(...b.subarray(last, at), ...rep); last = p; counts[kind]++; }
    }
    if (p !== end || b[end - 1] !== 0x0b) throw new Error("shrink: a function body did not decode");
    out.push(...b.subarray(last, end));
    return out;
  }
  if (b.readUInt32LE(0) !== 0x6d736100 || b.readUInt32LE(4) !== 1) throw new Error("shrink: not a wasm module");
  const parts = [b.subarray(0, 8)];
  p = 8;
  while (p < b.length) {
    const start = p, id = b[p++], end = u() + p;
    if (id !== 10) { parts.push(b.subarray(start, end)); p = end; continue; }
    const fns = [Buffer.from(uleb(u()))];
    while (p < end) { const code = body(u() + p); fns.push(Buffer.from(uleb(code.length)), Buffer.from(code)); }
    const content = Buffer.concat(fns);
    parts.push(Buffer.from([10, ...uleb(content.length)]), content);
  }
  const res = Buffer.concat(parts);
  if (!WebAssembly.validate(res)) throw new Error("shrink: the result does not validate");
  return { wasm: res, counts };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, a, b] = process.argv.slice(2);
  if (mode === "ir") {
    const r = shrinkIR(fs.readFileSync(a, "utf8"));
    fs.writeFileSync(a, r.text);
    fs.appendFileSync(b, `${r.traps} ${r.inline} ${r.cow}\n`);
  } else if (mode === "wasm") {
    const r = shrinkWasm(fs.readFileSync(a));
    fs.writeFileSync(b, r.wasm);
  } else throw new Error("usage: shrink.mjs ir file.ll counts | wasm in.wasm out.wasm");
}
