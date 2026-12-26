// Makes a release build smaller without changing what it does. Used by tools/build.mjs; tested by test/shrink.test.mjs.
//
//   node tools/shrink.mjs ir file.ll counts   rewrites Blood's LLVM IR in place, appends what it changed to `counts`
//   node tools/shrink.mjs wasm in.wasm out.wasm   writes shorter forms of long constants in the code section
//   node tools/shrink.mjs limit in.wasm out.wasm  guards memory.grow with exported mem_limit / mem_need globals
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
// Outlines the cold Vec push growth slow-path (`bp_grow`/`bp_oom`/`bp_alloc`) and buffer drop free path (`bdfr`)
// into shared `linkonce_odr` helpers so LLVM emits the check and call once instead of ~120 times each.
const growBlock = /\nbp_grow_(\d+):\n  %bpovf_\1 = icmp eq i64 %bp\1_l, -1\n  br i1 %bpovf_\1, label %bp_oom_\1, label %bp_alloc_\1\nbp_oom_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbp_alloc_\1:\n  %rtsite_\d+ = ptrtoint ptr (@[^\n]+) to i64\n  %rtp2i_\d+ = ptrtoint ptr %bp\1_h to i64\n  %bpv_\1 = call fastcc \{ i64, i64 \} @(blood\$std\.rt\.buf_grow_val(?:_aligned)?\$[0-9a-f]+)\(i64 %rtp2i_\d+, i64 %bp\1_l, i64 %bp\1_c, i64 (\d+)(?:, i64 (\d+))?, i64 %rtsite_\d+\) noinline\n  %bpd_\1 = extractvalue \{ i64, i64 \} %bpv_\1, 0\n  %bpc_\1 = extractvalue \{ i64, i64 \} %bpv_\1, 1\n  %bpgrh_\1 = inttoptr i64 %bpd_\1 to ptr\n  store i64 0, ptr ([^\s,]+), align 8\n  store ptr %bpgrh_\1, ptr \6, align 4\n  %bpcg_\1 = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \6, i64 0, i32 2\n  store i64 %bpc_\1, ptr %bpcg_\1, align 8\n  br label %bp_write_\1\n/g;
const freeBlock = /  %bdcp_(\d+) = getelementptr inbounds \{ ptr, i64, i64 \}, ptr ([^\s,]+), i64 0, i32 2\n  %bdcap_\1 = load i64, ptr %bdcp_\1, align 8\n  %bdst_\1 = icmp eq i64 %bdcap_\1, 0\n  br i1 %bdst_\1, label %bddn_\1, label %bdfr_\1\nbdfr_\1:\n  %bdp_\1 = load ptr, ptr \2, align 8\n  %bdpi_\1 = ptrtoint ptr %bdp_\1 to i64\n  call fastcc i8 @(blood\$std\.rt\.buf_free_sized\$[0-9a-f]+)\(i64 %bdpi_\1, i64 %bdcap_\1, i64 (\d+)\)(?: cold)? noinline\n  br label %bddn_\1\nbddn_\1:\n/g;
const dropBufFree = /(define weak_odr hidden void @__blood_drop_t_Buf_\w+\(ptr nonnull nocapture %p\)[^\n]*\n)entry:\n  %cp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr %p, i64 0, i32 2\n  %cap = load i64, ptr %cp, align 8\n  %stat = icmp eq i64 %cap, 0\n  br i1 %stat, label %done, label %free_blk\nfree_blk:\n  %ptr = load ptr, ptr %p, align 8\n  %fpi = ptrtoint ptr %ptr to i64\n  call fastcc i8 @(blood\$std\.rt\.buf_free_sized\$[0-9a-f]+)\(i64 %fpi, i64 %cap, i64 (\d+)\)(?: cold)? noinline\n  br label %done\ndone:\n  ret void\n}\n/g;
// Outlines Vec bounds + cap checks, checked signed division, and element pointer computation (keeps every check intact).
const bfCheck = /  %bf(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bf\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bf\1_l = load i64, ptr %bf\1_lp, align 8, !range !\{[^\n]+\}\n  %bf\1_cp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 2\n  %bf\1_c = load i64, ptr %bf\1_cp, align 8\n  %bfsh_\1 = icmp eq i64 %bf\1_c, 0\n  br label %bf_pre_\1\nbf_pre_\1:\n  br i1 %bfsh_\1, label %bf_cow_\1, label %bf_wr_\1, !prof !0\nbf_cow_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbf_wr_\1:\n  %bfwh_\1 = phi ptr \[ %bf\1_h, %bf_pre_\1 \]\n(  call void @llvm\.assume[^\n]+\n)?  %gepi_b_\1 = trunc i64 ([^\s]+) to i32\n  %gep_b_\1 = getelementptr (?:nuw )?([^,]+), ptr %bfwh_\1, i32 %gepi_b_\1\n/g;
const bfWriteCheck = /  %bf(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bf\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bf\1_l = load i64, ptr %bf\1_lp, align 8, !range !\{[^\n]+\}\n  %bf\1_cp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 2\n  %bf\1_c = load i64, ptr %bf\1_cp, align 8\n  %oob_\1 = icmp uge i64 ([^\s,]+), %bf\1_l\n  br i1 %oob_\1, label %idx_trap_\1, label %idx_ok_\1, !prof !0\nidx_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nidx_ok_\1:\n  %bfsh_\1 = icmp eq i64 %bf\1_c, 0\n  br label %bf_pre_\1\nbf_pre_\1:\n  br i1 %bfsh_\1, label %bf_cow_\1, label %bf_wr_\1, !prof !0\nbf_cow_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbf_wr_\1:\n  %bfwh_\1 = phi ptr \[ %bf\1_h, %bf_pre_\1 \]\n(  call void @llvm\.assume[^\n]+\n)?  %gepi_b_\1 = trunc i64 \3 to i32\n  %gep_b_\1 = getelementptr (?:nuw )?([^,]+), ptr %bfwh_\1, i32 %gepi_b_\1\n/g;
const bg4Load = /  %bg(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bg\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bg\1_l = load i64, ptr %bg\1_lp, align 8, !range !\{[^\n]+\}\n  %bgoob_\1 = icmp uge i64 ([^\s,]+), %bg\1_l\n  br i1 %bgoob_\1, label %bg_trap_\1, label %bg_ok_\1, !prof !0\nbg_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbg_ok_\1:\n(  call void @llvm\.assume[^\n]+\n)?  %bgepi_\1 = trunc i64 \3 to i32\n  %bgep_\1 = getelementptr (?:nuw )?i32, ptr %bg\1_h, i32 %bgepi_\1\n  (%\w+) = load i32, ptr %bgep_\1, align 4\n/g;
const bg8Load = /  %bg(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bg\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bg\1_l = load i64, ptr %bg\1_lp, align 8, !range !\{[^\n]+\}\n  %bgoob_\1 = icmp uge i64 ([^\s,]+), %bg\1_l\n  br i1 %bgoob_\1, label %bg_trap_\1, label %bg_ok_\1, !prof !0\nbg_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbg_ok_\1:\n(  call void @llvm\.assume[^\n]+\n)?  %bgepi_\1 = trunc i64 \3 to i32\n  %bgep_\1 = getelementptr (?:nuw )?i64, ptr %bg\1_h, i32 %bgepi_\1\n  (%\w+) = load i64, ptr %bgep_\1, align 8\n/g;
const bs4Store = /  %bs(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bs\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bs\1_l = load i64, ptr %bs\1_lp, align 8, !range !\{[^\n]+\}\n  %bs\1_cp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 2\n  %bs\1_c = load i64, ptr %bs\1_cp, align 8\n  %bsoob_\1 = icmp uge i64 ([^\s,]+), %bs\1_l\n  br i1 %bsoob_\1, label %bs_trap_\1, label %bs_inb_\1, !prof !0\nbs_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbs_inb_\1:\n  %bssh_\1 = icmp eq i64 %bs\1_c, 0\n  br i1 %bssh_\1, label %bs_cow_\1, label %bs_wr_\1, !prof !0\nbs_cow_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbs_wr_\1:\n  %bswh_\1 = phi ptr \[ %bs\1_h, %bs_inb_\1 \]\n(  call void @llvm\.assume[^\n]+\n)?  %bswepi_\1 = trunc i64 \3 to i32\n  %bswep_\1 = getelementptr (?:nuw )?i32, ptr %bswh_\1, i32 %bswepi_\1\n  store i32 ([^,\n]+), ptr %bswep_\1, align 4\n/g;
const bsCheck = /  %bs(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bs\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bs\1_l = load i64, ptr %bs\1_lp, align 8, !range !\{[^\n]+\}\n  %bs\1_cp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 2\n  %bs\1_c = load i64, ptr %bs\1_cp, align 8\n  %bsoob_\1 = icmp uge i64 ([^\s,]+), %bs\1_l\n  br i1 %bsoob_\1, label %bs_trap_\1, label %bs_inb_\1, !prof !0\nbs_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbs_inb_\1:\n  %bssh_\1 = icmp eq i64 %bs\1_c, 0\n  br i1 %bssh_\1, label %bs_cow_\1, label %bs_wr_\1, !prof !0\nbs_cow_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbs_wr_\1:\n  %bswh_\1 = phi ptr \[ %bs\1_h, %bs_inb_\1 \]\n(  call void @llvm\.assume[^\n]+\n)?  %bswepi_\1 = trunc i64 \3 to i32\n  %bswep_\1 = getelementptr (?:nuw )?([^,]+), ptr %bswh_\1, i32 %bswepi_\1\n/g;
const bs4StoreNoCow = /  %bs(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bs\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bs\1_l = load i64, ptr %bs\1_lp, align 8, !range !\{[^\n]+\}\n  %bsoob_\1 = icmp uge i64 ([^\s,]+), %bs\1_l\n  br i1 %bsoob_\1, label %bs_trap_\1, label %bs_inb_\1, !prof !0\nbs_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbs_inb_\1:\n(  call void @llvm\.assume[^\n]+\n)?  %bswepi_\1 = trunc i64 \3 to i32\n  %bswep_\1 = getelementptr (?:nuw )?i32, ptr %bs\1_h, i32 %bswepi_\1\n  store i32 ([^,\n]+), ptr %bswep_\1, align 4\n/g;
const bsCheckNoCow = /  %bs(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bs\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bs\1_l = load i64, ptr %bs\1_lp, align 8, !range !\{[^\n]+\}\n  %bsoob_\1 = icmp uge i64 ([^\s,]+), %bs\1_l\n  br i1 %bsoob_\1, label %bs_trap_\1, label %bs_inb_\1, !prof !0\nbs_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbs_inb_\1:\n(  call void @llvm\.assume[^\n]+\n)?  %bswepi_\1 = trunc i64 \3 to i32\n  %bswep_\1 = getelementptr (?:nuw )?([^,]+), ptr %bs\1_h, i32 %bswepi_\1\n/g;
const bslCheck = /  %bsl(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bsl\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bsl\1_l = load i64, ptr %bsl\1_lp, align 8, !range !\{[^\n]+\}\n  %bsla_\1 = icmp ugt i64 ([^\s,]+), ([^\s\n]+)\n  %bslb_\1 = icmp ugt i64 \4, %bsl\1_l\n  %bsloob_\1 = or i1 %bsla_\1, %bslb_\1\n  br i1 %bsloob_\1, label %bsl_trap_\1, label %bsl_ok_\1, !prof !0\nbsl_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbsl_ok_\1:\n  %bsl_z_\1 = icmp eq i64 %bsl\1_l, 0\n  %bsl_nz_\1 = icmp ne ptr %bsl\1_h, null\n  %bsl_inv_\1 = or i1 %bsl_z_\1, %bsl_nz_\1\n  call void @llvm\.assume\(i1 %bsl_inv_\1\)\n  br i1 %bsl_z_\1, label %bsl_null_\1, label %bsl_nn_\1\nbsl_null_\1:\n  br label %bsl_done_\1\nbsl_nn_\1:\n(  call void @llvm\.assume[^\n]+\n)?  %bslepi_\1 = trunc i64 \3 to i32\n  %bslep_\1 = getelementptr (?:nuw )?([^,]+), ptr %bsl\1_h, i32 %bslepi_\1\n  br label %bsl_done_\1\nbsl_done_\1:\n  %bslres_p_\1 = phi ptr \[ @__blood_buf_empty, %bsl_null_\1 \], \[ %bslep_\1, %bsl_nn_\1 \]\n  %bslres_l_\1 = sub i64 \4, \3\n  %bslv0_\1 = insertvalue \{ ptr, i64 \} poison, ptr %bslres_p_\1, 0\n  (%\w+) = insertvalue \{ ptr, i64 \} %bslv0_\1, i64 %bslres_l_\1, 1\n/g;
const bgCheck = /  %bg(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bg\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bg\1_l = load i64, ptr %bg\1_lp, align 8, !range !\{[^\n]+\}\n  %bgoob_\1 = icmp uge i64 ([^\s,]+), %bg\1_l\n  br i1 %bgoob_\1, label %bg_trap_\1, label %bg_ok_\1, !prof !0\nbg_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbg_ok_\1:\n(  call void @llvm\.assume[^\n]+\n)?  %bgepi_\1 = trunc i64 \3 to i32\n  %bgep_\1 = getelementptr (?:nuw )?([^,]+), ptr %bg\1_h, i32 %bgepi_\1\n/g;
const bfReadCheck = /  %bf(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bf\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bf\1_l = load i64, ptr %bf\1_lp, align 8, !range !\{[^\n]+\}\n  %oob_\1 = icmp uge i64 ([^\s,]+), %bf\1_l\n  br i1 %oob_\1, label %idx_trap_\1, label %idx_ok_\1, !prof !0\nidx_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nidx_ok_\1:\n(  call void @llvm\.assume[^\n]+\n)?  %gepi_b_\1 = trunc i64 \3 to i32\n  %gep_b_\1 = getelementptr (?:nuw )?([^,]+), ptr %bf\1_h, i32 %gepi_b_\1\n/g;
const sdiv32Check = /  %dz_(\d+) = icmp eq i32 ([^\s,]+), 0\n  br i1 %dz_\1, label %dz_trap_\1, label %dz_nz_\1, !prof !0\ndz_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\ndz_nz_\1:\n  %dmin_\1 = icmp eq i32 ([^\s,]+), -2147483648\n  %dm1_\1 = icmp eq i32 \2, -1\n  %dov_\1 = and i1 %dmin_\1, %dm1_\1\n  br i1 %dov_\1, label %dov_trap_\1, label %dz_ok_\1, !prof !0\ndov_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\ndz_ok_\1:\n  (%\w+) = (sdiv|srem) i32 \3, \2\n/g;
const sdiv64Check = /  %dz_(\d+) = icmp eq i64 ([^\s,]+), 0\n  br i1 %dz_\1, label %dz_trap_\1, label %dz_nz_\1, !prof !0\ndz_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\ndz_nz_\1:\n  %dmin_\1 = icmp eq i64 ([^\s,]+), -9223372036854775808\n  %dm1_\1 = icmp eq i64 \2, -1\n  %dov_\1 = and i1 %dmin_\1, %dm1_\1\n  br i1 %dov_\1, label %dov_trap_\1, label %dz_ok_\1, !prof !0\ndov_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\ndz_ok_\1:\n  (%\w+) = (sdiv|srem) i64 \3, \2\n/g;
const udiv32Check = /  %dz_(\d+) = icmp eq i32 ([^\s,]+), 0\n  br i1 %dz_\1, label %dz_trap_\1, label %dz_nz_\1, !prof !0\ndz_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\ndz_nz_\1:\n  (%\w+) = udiv i32 ([^\s,]+), \2\n/g;
const udiv64Check = /  %dz_(\d+) = icmp eq i64 ([^\s,]+), 0\n  br i1 %dz_\1, label %dz_trap_\1, label %dz_nz_\1, !prof !0\ndz_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\ndz_nz_\1:\n  (%\w+) = (udiv|urem) i64 ([^\s,]+), \2\n/g;
const arrLoad = /  %oob_(\d+) = icmp uge i64 ([^\s,]+), (\d+)\n  br i1 %oob_\1, label %idx_trap_\1, label %idx_ok_\1, !prof !0\nidx_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nidx_ok_\1:\n  %gepi_a_(\d+) = trunc i64 \2 to i32\n  %gep_a_\4 = getelementptr (?:nuw )?\[\3 x (i8|i16|i32)\], ptr ([^\s,]+), i32 0, i32 %gepi_a_\4\n  (%\w+) = load \5, ptr %gep_a_\4, align \d+\n/g;
const arrIdxCheck = /  %oob_(\d+) = icmp uge i64 ([^\s,]+), (\d+)\n  br i1 %oob_\1, label %idx_trap_\1, label %idx_ok_\1, !prof !0\nidx_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nidx_ok_\1:\n  %gepi_a_(\d+) = trunc i64 \2 to i32\n  %gep_a_\4 = getelementptr (?:nuw )?\[\3 x ([^\]]+)\], ptr ([^\s,]+), i32 0, i32 %gepi_a_\4\n/g;
const sliceLoad = /  %oob_(\d+) = icmp uge i64 ([^\s,]+), ([^\s\n]+)\n  br i1 %oob_\1, label %idx_trap_\1, label %idx_ok_\1, !prof !0\nidx_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nidx_ok_\1:\n  %gepi_s_(\d+) = trunc i64 \2 to i32\n  %gep_s_\4 = getelementptr (?:nuw )?(i8|i16|i32), ptr ([^\s,]+), i32 %gepi_s_\4\n  (%\w+) = load \5, ptr %gep_s_\4, align \d+\n/g;
const sliceIdxCheck = /  %oob_(\d+) = icmp uge i64 ([^\s,]+), ([^\s\n]+)\n  br i1 %oob_\1, label %idx_trap_\1, label %idx_ok_\1, !prof !0\nidx_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nidx_ok_\1:\n  %gepi_s_(\d+) = trunc i64 \2 to i32\n  %gep_s_\4 = getelementptr (?:nuw )?([^,]+), ptr ([^\s,]+), i32 %gepi_s_\4\n/g;
const slsCheck = /  %slsa_(\d+) = icmp ugt i64 ([^\s,]+), ([^\s\n]+)\n  %slsb_\1 = icmp ugt i64 \3, ([^\s\n]+)\n  %slsc_\1 = or i1 %slsa_\1, %slsb_\1\n  br i1 %slsc_\1, label %slstrap_\1, label %slsok_\1, !prof !0\nslstrap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nslsok_\1:\n  %slspi_\1 = trunc i64 \2 to i32\n  %slsp_\1 = getelementptr (?:nuw )?([^,]+), ptr ([^\s,]+), i32 %slspi_\1\n/g;
const bsNoOob = /  %bs(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bs\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bs\1_l = load i64, ptr %bs\1_lp, align 8, !range !\{[^\n]+\}\n  %bs\1_cp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 2\n  %bs\1_c = load i64, ptr %bs\1_cp, align 8\n  br label %bs_inb_\1\nbs_inb_\1:\n  %bssh_\1 = icmp eq i64 %bs\1_c, 0\n  br i1 %bssh_\1, label %bs_cow_\1, label %bs_wr_\1, !prof !0\nbs_cow_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbs_wr_\1:\n  %bswh_\1 = phi ptr \[ %bs\1_h, %bs_inb_\1 \]\n(  call void @llvm\.assume[^\n]+\n)?  %bswepi_\1 = trunc i64 ([^\s]+) to i32\n  %bswep_\1 = getelementptr (?:nuw )?([^,]+), ptr %bswh_\1, i32 %bswepi_\1\n/g;
const bslView = /  %bsl(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bsl\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bsl\1_l = load i64, ptr %bsl\1_lp, align 8, !range !\{[^\n]+\}\n  %bsl_z_\1 = icmp eq i64 %bsl\1_l, 0\n  %bsl_nz_\1 = icmp ne ptr %bsl\1_h, null\n  %bsl_inv_\1 = or i1 %bsl_z_\1, %bsl_nz_\1\n  call void @llvm\.assume\(i1 %bsl_inv_\1\)\n  br i1 %bsl_z_\1, label %bsl_null_\1, label %bsl_nn_\1\nbsl_null_\1:\n  br label %bsl_done_\1\nbsl_nn_\1:\n(  call void @llvm\.assume[^\n]+\n)?  %bslepi_\1 = trunc i64 0 to i32\n  %bslep_\1 = getelementptr (?:nuw )?[^,]+, ptr %bsl\1_h, i32 %bslepi_\1\n  br label %bsl_done_\1\nbsl_done_\1:\n  %bslres_p_\1 = phi ptr \[ @__blood_buf_empty, %bsl_null_\1 \], \[ %bslep_\1, %bsl_nn_\1 \]\n/g;
const bslMutView = /  %bsl(\d+)_h = load ptr, ptr ([^\s,]+), align \d+\n  %bsl\1_lp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 1\n  %bsl\1_l = load i64, ptr %bsl\1_lp, align 8, !range !\{[^\n]+\}\n  %bsl\1_cp = getelementptr inbounds \{ ptr, i64, i64 \}, ptr \2, i(?:32|64) 0, i32 2\n  %bsl\1_c = load i64, ptr %bsl\1_cp, align 8\n  %bsl_z_\1 = icmp eq i64 %bsl\1_l, 0\n  %bsl_nz_\1 = icmp ne ptr %bsl\1_h, null\n  %bsl_inv_\1 = or i1 %bsl_z_\1, %bsl_nz_\1\n  call void @llvm\.assume\(i1 %bsl_inv_\1\)\n  br i1 %bsl_z_\1, label %bsl_null_\1, label %bsl_nn_\1\nbsl_null_\1:\n  br label %bsl_done_\1\nbsl_nn_\1:\n  %bslsh_\1 = icmp eq i64 %bsl\1_c, 0\n  br i1 %bslsh_\1, label %bsl_cow_\1, label %bsl_ptr_\1, !prof !0\nbsl_cow_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nbsl_ptr_\1:\n  %bslwh_\1 = phi ptr \[ %bsl\1_h, %bsl_nn_\1 \]\n(  call void @llvm\.assume[^\n]+\n)?  %bslepi_\1 = trunc i64 0 to i32\n  %bslep_\1 = getelementptr (?:nuw )?[^,]+, ptr %bslwh_\1, i32 %bslepi_\1\n  br label %bsl_done_\1\nbsl_done_\1:\n  %bslres_p_\1 = phi ptr \[ @__blood_buf_empty, %bsl_null_\1 \], \[ %bslep_\1, %bsl_ptr_\1 \]\n/g;
const llstCheck = /  %(ll|st)short_(\d+) = icmp ult i64 ([^\s,]+), (\d+)\n  %\1max_\2 = sub i64 \3, \4\n  %\1hi_\2 = icmp ugt i64 ([^\s,]+), %\1max_\2\n  %\1oob_\2 = or i1 %\1short_\2, %\1hi_\2\n  br i1 %\1oob_\2, label %\1trap_\2, label %\1ok_\2, !prof !0\n\1trap_\2:\n  call void @llvm\.trap\(\)\n  unreachable\n\1ok_\2:\n  %\1pi_\2 = trunc i64 \5 to i32\n  %\1p_\2 = getelementptr (?:nuw )?i8, ptr ([^\s,]+), i32 %\1pi_\2\n/g;
const lsCheck = /  %ls_a_(\d+) = icmp ugt i64 ([^\s,]+), ([^\s\n]+)\n  %ls_r_\1 = sub i64 \3, \2\n  %ls_b_\1 = icmp ult i64 %ls_r_\1, (\d+)\n  %ls_c_\1 = or i1 %ls_a_\1, %ls_b_\1\n  br i1 %ls_c_\1, label %ls_trap_\1, label %ls_ok_\1, !prof !0\nls_trap_\1:\n  call void @llvm\.trap\(\)\n  unreachable\nls_ok_\1:\n  %(lld|lst)_pi_(\d+) = trunc i64 \2 to i32\n  %\5_p_\6 = getelementptr (?:nuw )?i8, ptr ([^\s,]+), i32 %\5_pi_\6\n/g;
// Keep bounds checks inline in inner text/paint/zip/table/css/html hot loops so warm speed stays unchanged.
const hotFn = /@blood\$bpdf_bpdf\.(measure|text_width|normalize|deflate|inflate|write_rows_slice|emit_fast_reps|emit_cached_fill|put_td_tj|put_rect_op|enc_num|enc_color|put_word|scan_text|hash_ci|like_before|emit_line|match_part|seek|scan_line|parse_html|known_tag)\$/;

export function shrinkIR(text) {
  let traps = 0, inline = 0, cow = 0, grow = 0, free = 0, checks = 0;
  let growFn = "", growAlFn = "", freeFn = "";
  let needBf = false, needBs = false, needBs4 = false, needBg4St = false, needBg = false, needBg32 = false, needBg4 = false, needBg4Ld = false, needBg4Ld32 = false, needBg8Ld = false, needBsl = false, needBsl1 = false, needView = false, needMview = false, needWin = false, needSls = false, needSls32 = false, needSlsSz = false, needSp = false, needSpSz = false, needS1 = false, needS132 = false, needS2 = false, needS4 = false, needSdiv = false, needSrem = false, needSdiv64 = false, needSrem64 = false, needUdiv = false, needUdiv64 = false, needUrem64 = false;
  const specHelpers = new Map();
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
  const pack = (sz, al, kind) => {
    if (al <= 0 || (al & (al - 1)) !== 0 || al > 32768 || sz <= 0 || sz >= (1 << 27))
      throw new Error(`shrink: ${kind} size/align out of range (${sz}, ${al})`);
    return (sz << 4) | (31 - Math.clz32(al));
  };
  text = text.replace(growBlock, (_, n, _site, fnName, sz, al, buf) => {
    grow++;
    if (al) {
      growAlFn = fnName;
      return `\nbp_grow_${n}:\n  br label %bp_alloc_${n}\nbp_alloc_${n}:\n  %bpgrh_${n} = call fastcc ptr @__shrink_grow_al(ptr ${buf}, i32 ${pack(+sz, +al, "grow")})\n  br label %bp_write_${n}\n`;
    }
    if (+sz <= 0 || +sz > 0x7fffffff) throw new Error(`shrink: grow size out of range (${sz})`);
    growFn = fnName;
    return `\nbp_grow_${n}:\n  br label %bp_alloc_${n}\nbp_alloc_${n}:\n  %bpgrh_${n} = call fastcc ptr @__shrink_grow(ptr ${buf}, i32 ${sz})\n  br label %bp_write_${n}\n`;
  });
  text = text.replace(freeBlock, (_, n, buf, fnName, sz) => {
    if (+sz <= 0 || +sz > 0x7fffffff) throw new Error(`shrink: free size out of range (${sz})`);
    free++;
    freeFn = fnName;
    return `  call fastcc void @__shrink_free(ptr ${buf}, i32 ${sz})\n  br label %bddn_${n}\nbddn_${n}:\n`;
  });
  text = text.replace(dropBufFree, (_, head, fnName, sz) => {
    if (+sz <= 0 || +sz > 0x7fffffff) throw new Error(`shrink: free size out of range (${sz})`);
    free++;
    freeFn = fnName;
    return `${head}entry:\n  call fastcc void @__shrink_free(ptr %p, i32 ${sz})\n  ret void\n}\n`;
  });
  text = text.replace(/^define [^]*?\n}\n/gm, (fn) => {
    if (hotFn.test(fn.slice(0, 160))) return fn;
    const uses = (id) => (fn.match(new RegExp(`%${id}\\b`, "g")) || []).length;
    const szof = (ty) => `ptrtoint (ptr getelementptr (${ty}, ptr null, i32 1) to i32)`;
    fn = fn.replace(bfCheck, (all, n, buf, as, idx, ty) => {
      if (uses(`bf${n}_l`) !== 1 || uses(`bf${n}_h`) !== 2 || uses(`bfwh_${n}`) !== (as ? 3 : 2) || uses(`gepi_b_${n}`) !== 2) return all;
      needBf = true; checks++;
      return `  %gep_b_${n} = call fastcc ptr @__shrink_bf(ptr ${buf}, i64 ${idx}, i32 ${szof(ty)})\n  br label %bf_wr_${n}\nbf_wr_${n}:\n`;
    });
    fn = fn.replace(bfWriteCheck, (all, n, buf, idx, as, ty) => {
      if (uses(`bf${n}_l`) !== 2 || uses(`bf${n}_h`) !== 2 || uses(`bfwh_${n}`) !== (as ? 3 : 2) || uses(`gepi_b_${n}`) !== 2) return all;
      needBs = true; checks++;
      return `  %gep_b_${n} = call fastcc ptr @__shrink_bs(ptr ${buf}, i64 ${idx}, i32 ${szof(ty)})\n  br label %bf_wr_${n}\nbf_wr_${n}:\n`;
    });
    fn = fn.replace(bs4Store, (all, n, buf, idx, as, val) => {
      if (uses(`bs${n}_l`) !== 2 || uses(`bs${n}_h`) !== 2 || uses(`bswh_${n}`) !== (as ? 3 : 2) || uses(`bswepi_${n}`) !== 2 || uses(`bswep_${n}`) !== 2) return all;
      needBs4 = true; checks++;
      return `  call fastcc void @__shrink_bs4(ptr ${buf}, i64 ${idx}, i32 ${val})\n  br label %bs_wr_${n}\nbs_wr_${n}:\n`;
    });
    fn = fn.replace(bsCheck, (all, n, buf, idx, as, ty) => {
      if (uses(`bs${n}_l`) !== 2 || uses(`bs${n}_h`) !== 2 || uses(`bswh_${n}`) !== (as ? 3 : 2) || uses(`bswepi_${n}`) !== 2) return all;
      needBs = true; checks++;
      return `  %bswep_${n} = call fastcc ptr @__shrink_bs(ptr ${buf}, i64 ${idx}, i32 ${szof(ty)})\n  br label %bs_wr_${n}\nbs_wr_${n}:\n`;
    });
    fn = fn.replace(bs4StoreNoCow, (all, n, buf, idx, as, val) => {
      if (uses(`bs${n}_l`) !== 2 || uses(`bs${n}_h`) !== (as ? 3 : 2) || uses(`bswepi_${n}`) !== 2 || uses(`bswep_${n}`) !== 2) return all;
      needBg4St = true; checks++;
      return `  call fastcc void @__shrink_bg4_st(ptr ${buf}, i64 ${idx}, i32 ${val})\n  br label %bs_inb_${n}\nbs_inb_${n}:\n`;
    });
    fn = fn.replace(bsCheckNoCow, (all, n, buf, idx, as, ty) => {
      if (uses(`bs${n}_l`) !== 2 || uses(`bs${n}_h`) !== (as ? 3 : 2) || uses(`bswepi_${n}`) !== 2) return all;
      checks++;
      if (ty === "i32") { needBg4 = true; return `  %bswep_${n} = call fastcc ptr @__shrink_bg4(ptr ${buf}, i64 ${idx})\n  br label %bs_inb_${n}\nbs_inb_${n}:\n`; }
      needBg = true;
      return `  %bswep_${n} = call fastcc ptr @__shrink_bg(ptr ${buf}, i64 ${idx}, i32 ${szof(ty)})\n  br label %bs_inb_${n}\nbs_inb_${n}:\n`;
    });
    fn = fn.replace(bslCheck, (all, n, buf, a, b, as, ty, dst) => {
      if (uses(`bsl${n}_l`) !== 3 || uses(`bsl${n}_h`) !== (as ? 4 : 3) || uses(`bslepi_${n}`) !== 2 || uses(`bslep_${n}`) !== 2 || uses(`bslres_p_${n}`) !== 2 || uses(`bslres_l_${n}`) !== 2 || uses(`bslv0_${n}`) !== 2) return all;
      checks++;
      const tail = `  br label %bsl_done_${n}\nbsl_done_${n}:\n  %bslres_l_${n} = sub i64 ${b}, ${a}\n  %bslv0_${n} = insertvalue { ptr, i64 } poison, ptr %bslres_p_${n}, 0\n  ${dst} = insertvalue { ptr, i64 } %bslv0_${n}, i64 %bslres_l_${n}, 1\n`;
      if (ty === "i8") {
        needBsl1 = true;
        return `  %bslres_p_${n} = call fastcc ptr @__shrink_bsl1(ptr ${buf}, i64 ${a}, i64 ${b})\n${tail}`;
      }
      needBsl = true;
      return `  %bslres_p_${n} = call fastcc ptr @__shrink_bsl(ptr ${buf}, i64 ${a}, i64 ${b}, i32 ${szof(ty)})\n${tail}`;
    });
    fn = fn.replace(bg4Load, (all, n, buf, idx, as, dst) => {
      if (uses(`bg${n}_l`) !== 2 || uses(`bg${n}_h`) !== (as ? 3 : 2) || uses(`bgepi_${n}`) !== 2 || uses(`bgep_${n}`) !== 2) return all;
      needBg4Ld = true; checks++;
      return `  ${dst} = call fastcc i32 @__shrink_bg4_ld(ptr ${buf}, i64 ${idx})\n  br label %bg_ok_${n}\nbg_ok_${n}:\n`;
    });
    fn = fn.replace(bg8Load, (all, n, buf, idx, as, dst) => {
      if (uses(`bg${n}_l`) !== 2 || uses(`bg${n}_h`) !== (as ? 3 : 2) || uses(`bgepi_${n}`) !== 2 || uses(`bgep_${n}`) !== 2) return all;
      needBg8Ld = true; checks++;
      return `  ${dst} = call fastcc i64 @__shrink_bg8_ld(ptr ${buf}, i64 ${idx})\n  br label %bg_ok_${n}\nbg_ok_${n}:\n`;
    });
    fn = fn.replace(bgCheck, (all, n, buf, idx, as, ty) => {
      if (uses(`bg${n}_l`) !== 2 || uses(`bg${n}_h`) !== (as ? 3 : 2) || uses(`bgepi_${n}`) !== 2) return all;
      checks++;
      if (ty === "i32") { needBg4 = true; return `  %bgep_${n} = call fastcc ptr @__shrink_bg4(ptr ${buf}, i64 ${idx})\n  br label %bg_ok_${n}\nbg_ok_${n}:\n`; }
      needBg = true;
      return `  %bgep_${n} = call fastcc ptr @__shrink_bg(ptr ${buf}, i64 ${idx}, i32 ${szof(ty)})\n  br label %bg_ok_${n}\nbg_ok_${n}:\n`;
    });
    fn = fn.replace(bfReadCheck, (all, n, buf, idx, as, ty) => {
      if (uses(`bf${n}_l`) !== 2 || uses(`bf${n}_h`) !== (as ? 3 : 2) || uses(`gepi_b_${n}`) !== 2) return all;
      checks++;
      if (ty === "i32") { needBg4 = true; return `  %gep_b_${n} = call fastcc ptr @__shrink_bg4(ptr ${buf}, i64 ${idx})\n  br label %idx_ok_${n}\nidx_ok_${n}:\n`; }
      needBg = true;
      return `  %gep_b_${n} = call fastcc ptr @__shrink_bg(ptr ${buf}, i64 ${idx}, i32 ${szof(ty)})\n  br label %idx_ok_${n}\nidx_ok_${n}:\n`;
    });
    fn = fn.replace(sdiv32Check, (_, n, b, a, dst, op) => {
      checks++;
      if (op === "sdiv") { needSdiv = true; return `  ${dst} = call fastcc i32 @__shrink_sdiv32(i32 ${a}, i32 ${b})\n  br label %dz_ok_${n}\ndz_ok_${n}:\n`; }
      needSrem = true;
      return `  ${dst} = call fastcc i32 @__shrink_srem32(i32 ${a}, i32 ${b})\n  br label %dz_ok_${n}\ndz_ok_${n}:\n`;
    });
    fn = fn.replace(sdiv64Check, (_, n, b, a, dst, op) => {
      checks++;
      if (op === "sdiv") { needSdiv64 = true; return `  ${dst} = call fastcc i64 @__shrink_sdiv64(i64 ${a}, i64 ${b})\n  br label %dz_ok_${n}\ndz_ok_${n}:\n`; }
      needSrem64 = true;
      return `  ${dst} = call fastcc i64 @__shrink_srem64(i64 ${a}, i64 ${b})\n  br label %dz_ok_${n}\ndz_ok_${n}:\n`;
    });
    fn = fn.replace(udiv32Check, (_, n, b, dst, a) => {
      checks++;
      needUdiv = true;
      return `  ${dst} = call fastcc i32 @__shrink_udiv32(i32 ${a}, i32 ${b})\n  br label %dz_nz_${n}\ndz_nz_${n}:\n`;
    });
    fn = fn.replace(udiv64Check, (_, n, b, dst, op, a) => {
      checks++;
      if (op === "udiv") { needUdiv64 = true; return `  ${dst} = call fastcc i64 @__shrink_udiv64(i64 ${a}, i64 ${b})\n  br label %dz_nz_${n}\ndz_nz_${n}:\n`; }
      needUrem64 = true;
      return `  ${dst} = call fastcc i64 @__shrink_urem64(i64 ${a}, i64 ${b})\n  br label %dz_nz_${n}\ndz_nz_${n}:\n`;
    });
    fn = fn.replace(arrLoad, (all, n, idx, len, m, ty, ptr, dst) => {
      if (uses(`gepi_a_${m}`) !== 2 || uses(`gep_a_${m}`) !== 2) return all;
      checks++;
      if (ty === "i8") { needS1 = true; return `  ${dst} = call fastcc i8 @__shrink_s1(ptr ${ptr}, i64 ${len}, i64 ${idx})\n  br label %idx_ok_${n}\nidx_ok_${n}:\n`; }
      if (ty === "i16") { needS2 = true; return `  ${dst} = call fastcc i16 @__shrink_s2(ptr ${ptr}, i64 ${len}, i64 ${idx})\n  br label %idx_ok_${n}\nidx_ok_${n}:\n`; }
      needS4 = true;
      return `  ${dst} = call fastcc i32 @__shrink_s4(ptr ${ptr}, i64 ${len}, i64 ${idx})\n  br label %idx_ok_${n}\nidx_ok_${n}:\n`;
    });
    fn = fn.replace(arrIdxCheck, (all, n, idx, len, m, ty, ptr) => {
      if (uses(`gepi_a_${m}`) !== 2) return all;
      checks++;
      if (ty === "i8") {
        needSp = true;
        return `  %gep_a_${m} = call fastcc ptr @__shrink_sp(ptr ${ptr}, i64 ${len}, i64 ${idx})\n  br label %idx_ok_${n}\nidx_ok_${n}:\n`;
      }
      needSpSz = true;
      return `  %gep_a_${m} = call fastcc ptr @__shrink_sp_sz(ptr ${ptr}, i64 ${len}, i64 ${idx}, i32 ${szof(ty)})\n  br label %idx_ok_${n}\nidx_ok_${n}:\n`;
    });
    fn = fn.replace(sliceLoad, (all, n, idx, len, m, ty, ptr, dst) => {
      if (uses(`gepi_s_${m}`) !== 2 || uses(`gep_s_${m}`) !== 2) return all;
      checks++;
      if (ty === "i8") { needS1 = true; return `  ${dst} = call fastcc i8 @__shrink_s1(ptr ${ptr}, i64 ${len}, i64 ${idx})\n  br label %idx_ok_${n}\nidx_ok_${n}:\n`; }
      if (ty === "i16") { needS2 = true; return `  ${dst} = call fastcc i16 @__shrink_s2(ptr ${ptr}, i64 ${len}, i64 ${idx})\n  br label %idx_ok_${n}\nidx_ok_${n}:\n`; }
      needS4 = true;
      return `  ${dst} = call fastcc i32 @__shrink_s4(ptr ${ptr}, i64 ${len}, i64 ${idx})\n  br label %idx_ok_${n}\nidx_ok_${n}:\n`;
    });
    fn = fn.replace(sliceIdxCheck, (all, n, idx, len, m, ty, ptr) => {
      if (uses(`gepi_s_${m}`) !== 2) return all;
      checks++;
      if (ty === "i8") {
        needSp = true;
        return `  %gep_s_${m} = call fastcc ptr @__shrink_sp(ptr ${ptr}, i64 ${len}, i64 ${idx})\n  br label %idx_ok_${n}\nidx_ok_${n}:\n`;
      }
      needSpSz = true;
      return `  %gep_s_${m} = call fastcc ptr @__shrink_sp_sz(ptr ${ptr}, i64 ${len}, i64 ${idx}, i32 ${szof(ty)})\n  br label %idx_ok_${n}\nidx_ok_${n}:\n`;
    });
    fn = fn.replace(slsCheck, (all, n, a, b, len, ty, ptr) => {
      if (uses(`slsa_${n}`) !== 2 || uses(`slsb_${n}`) !== 2 || uses(`slsc_${n}`) !== 2 || uses(`slspi_${n}`) !== 2) return all;
      checks++;
      if (ty === "i8") {
        needSls = true;
        return `  %slsp_${n} = call fastcc ptr @__shrink_sls(ptr ${ptr}, i64 ${len}, i64 ${a}, i64 ${b})\n  br label %slsok_${n}\nslsok_${n}:\n`;
      }
      needSlsSz = true;
      return `  %slsp_${n} = call fastcc ptr @__shrink_sls_sz(ptr ${ptr}, i64 ${len}, i64 ${a}, i64 ${b}, i32 ${szof(ty)})\n  br label %slsok_${n}\nslsok_${n}:\n`;
    });
    fn = fn.replace(bsNoOob, (all, n, buf, as, idx, ty) => {
      if (uses(`bs${n}_l`) !== 1 || uses(`bs${n}_h`) !== 2 || uses(`bswh_${n}`) !== (as ? 3 : 2) || uses(`bswepi_${n}`) !== 2) return all;
      needBf = true; checks++;
      return `  %bswep_${n} = call fastcc ptr @__shrink_bf(ptr ${buf}, i64 ${idx}, i32 ${szof(ty)})\n  br label %bs_wr_${n}\nbs_wr_${n}:\n`;
    });
    fn = fn.replace(bslView, (all, n, buf, as) => {
      if (uses(`bsl${n}_l`) !== 2 || uses(`bsl${n}_h`) !== (as ? 4 : 3) || uses(`bslepi_${n}`) !== 2 || uses(`bslep_${n}`) !== 2) return all;
      needView = true; checks++;
      return `  %bslres_p_${n} = call fastcc ptr @__shrink_view(ptr ${buf})\n  br label %bsl_done_${n}\nbsl_done_${n}:\n`;
    });
    fn = fn.replace(bslMutView, (all, n, buf, as) => {
      if (uses(`bsl${n}_l`) !== 2 || uses(`bsl${n}_h`) !== 3 || uses(`bslwh_${n}`) !== (as ? 3 : 2) || uses(`bslepi_${n}`) !== 2 || uses(`bslep_${n}`) !== 2) return all;
      needMview = true; checks++;
      return `  %bslres_p_${n} = call fastcc ptr @__shrink_mview(ptr ${buf})\n  br label %bsl_done_${n}\nbsl_done_${n}:\n`;
    });
    fn = fn.replace(llstCheck, (all, kind, n, len, width, idx, ptr) => {
      if (uses(`${kind}short_${n}`) !== 2 || uses(`${kind}max_${n}`) !== 2 || uses(`${kind}hi_${n}`) !== 2 || uses(`${kind}oob_${n}`) !== 2 || uses(`${kind}pi_${n}`) !== 2) return all;
      needWin = true; checks++;
      return `  %${kind}p_${n} = call fastcc ptr @__shrink_win(ptr ${ptr}, i64 ${len}, i64 ${idx}, i32 ${width})\n  br label %${kind}ok_${n}\n${kind}ok_${n}:\n`;
    });
    fn = fn.replace(lsCheck, (all, n, idx, len, width, kind, m, ptr) => {
      if (uses(`ls_a_${n}`) !== 2 || uses(`ls_r_${n}`) !== 2 || uses(`ls_b_${n}`) !== 2 || uses(`ls_c_${n}`) !== 2 || uses(`${kind}_pi_${m}`) !== 2) return all;
      needWin = true; checks++;
      return `  %${kind}_p_${m} = call fastcc ptr @__shrink_win(ptr ${ptr}, i64 ${len}, i64 ${idx}, i32 ${width})\n  br label %ls_ok_${n}\nls_ok_${n}:\n`;
    });
    return fn;
  });
  if (/call void @__blood_trap_\w+\(ptr /.test(text)) throw new Error("shrink: a call to __blood_trap_* is not followed by unreachable");
  // Fold repeated `(field_offset, element_type)` and `zext i32 -> i64` index conversions into specialized helpers.
  const bgCallRe = /call fastcc ptr @__shrink_(bg|bs)\(ptr (%\w+), i64 (%\w+), i32 ptrtoint \(ptr getelementptr \((%[\w.]+|i(?:8|16|32|64)), ptr null, i32 1\) to i32\)\)/g;
  const bg4CallRe = /call fastcc i32 @__shrink_bg4_ld\(ptr (%\w+), i64 (%\w+)\)/g;
  const specCounts = new Map();
  const findDefs = (fn) => {
    const geps = new Map(), zexts = new Map();
    for (const m of fn.matchAll(/^  (%\w+) = getelementptr inbounds i8, ptr (%\w+), i32 (\d+)\n/gm)) geps.set(m[1], [m[2], m[3]]);
    for (const m of fn.matchAll(/^  (%\w+) = zext i32 (%\w+) to i64\n/gm)) zexts.set(m[1], m[2]);
    return { geps, zexts };
  };
  for (const fm of text.matchAll(/^define [^]*?\n}\n/gm)) {
    const { geps, zexts } = findDefs(fm[0]);
    for (const m of fm[0].matchAll(bgCallRe)) {
      const g = geps.get(m[2]);
      if (!g) continue;
      const key = `${m[1]}:${zexts.has(m[3]) ? 32 : 64}:${g[1]}:${m[4]}`;
      specCounts.set(key, (specCounts.get(key) || 0) + 1);
    }
    for (const m of fm[0].matchAll(bg4CallRe)) {
      const g = geps.get(m[1]);
      if (!g) continue;
      const key = `bg4ld:${zexts.has(m[2]) ? 32 : 64}:${g[1]}:i32`;
      specCounts.set(key, (specCounts.get(key) || 0) + 1);
    }
  }
  text = text.replace(/^define [^]*?\n}\n/gm, (fn) => {
    const { geps, zexts } = findDefs(fn);
    fn = fn.replace(bgCallRe, (all, kind, buf, idx, ty) => {
      const g = geps.get(buf);
      const x32 = zexts.get(idx);
      const bits = x32 ? 32 : 64;
      if (g) {
        const key = `${kind}:${bits}:${g[1]}:${ty}`;
        if ((specCounts.get(key) || 0) >= 3) {
          const name = `__shrink_${kind}${bits === 32 ? "32" : ""}_f_${g[1]}_${ty.replace(/^%/, "")}`;
          if (!specHelpers.has(name)) specHelpers.set(name, { kind, bits, off: g[1], ty });
          return `call fastcc ptr @${name}(ptr ${g[0]}, ${bits === 32 ? `i32 ${x32}` : `i64 ${idx}`})`;
        }
      }
      if (kind === "bg" && x32) {
        needBg32 = true;
        return `call fastcc ptr @__shrink_bg32(ptr ${buf}, i32 ${x32}, i32 ptrtoint (ptr getelementptr (${ty}, ptr null, i32 1) to i32))`;
      }
      return all;
    });
    fn = fn.replace(bg4CallRe, (all, buf, idx) => {
      const g = geps.get(buf);
      const x32 = zexts.get(idx);
      const bits = x32 ? 32 : 64;
      if (g) {
        const key = `bg4ld:${bits}:${g[1]}:i32`;
        if ((specCounts.get(key) || 0) >= 3) {
          const name = `__shrink_bg4_ld${bits === 32 ? "32" : ""}_f_${g[1]}`;
          if (!specHelpers.has(name)) specHelpers.set(name, { kind: "bg4ld", bits, off: g[1], ty: "i32" });
          return `call fastcc i32 @${name}(ptr ${g[0]}, ${bits === 32 ? `i32 ${x32}` : `i64 ${idx}`})`;
        }
      }
      if (x32) {
        needBg4Ld32 = true;
        return `call fastcc i32 @__shrink_bg4_ld32(ptr ${buf}, i32 ${x32})`;
      }
      return all;
    });
    fn = fn.replace(/  %slsp_(\d+) = call fastcc ptr @__shrink_sls\(ptr ([^\s,]+), i64 ([^\s,]+), i64 (%\w+), i64 (%\w+)\)\n  br label %slsok_\1\nslsok_\1:\n  %slsl_\1 = sub i64 \5, \4\n/g, (all, n, ptr, len, a, b) => {
      const a32 = zexts.get(a), b32 = zexts.get(b);
      if (!a32 || !b32) return all;
      needSls32 = true;
      return `  %slsp_${n} = call fastcc ptr @__shrink_sls32(ptr ${ptr}, i64 ${len}, i32 ${a32}, i32 ${b32})\n  br label %slsok_${n}\nslsok_${n}:\n  %slsl32_${n} = sub nuw i32 ${b32}, ${a32}\n  %slsl_${n} = zext i32 %slsl32_${n} to i64\n`;
    });
    fn = fn.replace(/call fastcc i8 @__shrink_s1\(ptr ([^\s,]+), i64 ([^\s,]+), i64 (%\w+)\)/g, (all, ptr, len, idx) => {
      const x32 = zexts.get(idx);
      if (!x32) return all;
      needS132 = true;
      return `call fastcc i8 @__shrink_s1_32(ptr ${ptr}, i64 ${len}, i32 ${x32})`;
    });
    return fn;
  });
  if ((traps || cow || grow || checks) && !/^declare void @llvm\.trap\(\)/m.test(text)) text += "\ndeclare void @llvm.trap()\n";
  const mkGrow = (name, fnName, al) => `\ndefine linkonce_odr hidden fastcc ptr @${name}(ptr %buf, i32 %arg) cold noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %ovf = icmp eq i64 %l, -1\n  br i1 %ovf, label %oom, label %alloc\noom:\n  call void @llvm.trap()\n  unreachable\nalloc:\n  %h = load ptr, ptr %buf, align 8\n  %cp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 2\n  %c = load i64, ptr %cp, align 8\n  %hi = ptrtoint ptr %h to i64\n${al ? "  %sz32 = lshr i32 %arg, 4\n  %sh32 = and i32 %arg, 15\n  %sz = zext i32 %sz32 to i64\n  %sh = zext i32 %sh32 to i64\n  %al = shl i64 1, %sh\n" : "  %sz = zext i32 %arg to i64\n"}  %v = call fastcc { i64, i64 } @${fnName}(i64 %hi, i64 %l, i64 %c, i64 %sz${al ? ", i64 %al" : ""}, i64 0) noinline\n  %d = extractvalue { i64, i64 } %v, 0\n  %nc = extractvalue { i64, i64 } %v, 1\n  %nh = inttoptr i64 %d to ptr\n  store i64 0, ptr %buf, align 8\n  store ptr %nh, ptr %buf, align 4\n  store i64 %nc, ptr %cp, align 8\n  ret ptr %nh\n}\n`;
  if (growFn) text += mkGrow("__shrink_grow", growFn, false);
  if (growAlFn) text += mkGrow("__shrink_grow_al", growAlFn, true);
  if (freeFn) text += `\ndefine linkonce_odr hidden fastcc void @__shrink_free(ptr %buf, i32 %arg) cold noinline {\nentry:\n  %cp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 2\n  %cap = load i64, ptr %cp, align 8\n  %z = icmp eq i64 %cap, 0\n  br i1 %z, label %done, label %free\nfree:\n  %p = load ptr, ptr %buf, align 8\n  %pi = ptrtoint ptr %p to i64\n  %sz = zext i32 %arg to i64\n  call fastcc i8 @${freeFn}(i64 %pi, i64 %cap, i64 %sz) cold noinline\n  br label %done\ndone:\n  ret void\n}\n`;
  if (needBf) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_bf(ptr %buf, i64 %idx, i32 %sz) noinline {\nentry:\n  %cp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 2\n  %c = load i64, ptr %cp, align 8\n  %z = icmp eq i64 %c, 0\n  br i1 %z, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n  %i = trunc i64 %idx to i32\n  %off = mul i32 %i, %sz\n  %p = getelementptr nuw i8, ptr %h, i32 %off\n  ret ptr %p\n}\n`;
  if (needBs4) text += `\ndefine linkonce_odr hidden fastcc void @__shrink_bs4(ptr %buf, i64 %idx, i32 %val) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %oob = icmp uge i64 %idx, %l\n  %cp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 2\n  %c = load i64, ptr %cp, align 8\n  %z = icmp eq i64 %c, 0\n  %bad = or i1 %oob, %z\n  br i1 %bad, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n  %i = trunc i64 %idx to i32\n  %p = getelementptr nuw i32, ptr %h, i32 %i\n  store i32 %val, ptr %p, align 4\n  ret void\n}\n`;
  if (needBs) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_bs(ptr %buf, i64 %idx, i32 %sz) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %oob = icmp uge i64 %idx, %l\n  %cp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 2\n  %c = load i64, ptr %cp, align 8\n  %z = icmp eq i64 %c, 0\n  %bad = or i1 %oob, %z\n  br i1 %bad, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n  %i = trunc i64 %idx to i32\n  %off = mul i32 %i, %sz\n  %p = getelementptr nuw i8, ptr %h, i32 %off\n  ret ptr %p\n}\n`;
  if (needBg) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_bg(ptr %buf, i64 %idx, i32 %sz) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %oob = icmp uge i64 %idx, %l\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n  %i = trunc i64 %idx to i32\n  %off = mul i32 %i, %sz\n  %p = getelementptr nuw i8, ptr %h, i32 %off\n  ret ptr %p\n}\n`;
  if (needBg32) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_bg32(ptr %buf, i32 %idx, i32 %sz) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %i64 = zext i32 %idx to i64\n  %oob = icmp uge i64 %i64, %l\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n  %off = mul i32 %idx, %sz\n  %p = getelementptr nuw i8, ptr %h, i32 %off\n  ret ptr %p\n}\n`;
  if (needBg4) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_bg4(ptr %buf, i64 %idx) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %oob = icmp uge i64 %idx, %l\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n  %i = trunc i64 %idx to i32\n  %p = getelementptr nuw i32, ptr %h, i32 %i\n  ret ptr %p\n}\n`;
  if (needBg4Ld) text += `\ndefine linkonce_odr hidden fastcc i32 @__shrink_bg4_ld(ptr %buf, i64 %idx) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %oob = icmp uge i64 %idx, %l\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n  %i = trunc i64 %idx to i32\n  %p = getelementptr nuw i32, ptr %h, i32 %i\n  %v = load i32, ptr %p, align 4\n  ret i32 %v\n}\n`;
  if (needBg4Ld32) text += `\ndefine linkonce_odr hidden fastcc i32 @__shrink_bg4_ld32(ptr %buf, i32 %idx) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %i64 = zext i32 %idx to i64\n  %oob = icmp uge i64 %i64, %l\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n  %p = getelementptr nuw i32, ptr %h, i32 %idx\n  %v = load i32, ptr %p, align 4\n  ret i32 %v\n}\n`;
  for (const [name, { kind, bits, off, ty }] of specHelpers) {
    const idxArg = bits === 32 ? "i32 %idx" : "i64 %idx";
    const idx64 = bits === 32 ? "  %i64 = zext i32 %idx to i64\n  %oob = icmp uge i64 %i64, %l" : "  %oob = icmp uge i64 %idx, %l";
    const idx32 = bits === 32 ? "%idx" : "%i";
    const trunc = bits === 32 ? "" : "  %i = trunc i64 %idx to i32\n";
    if (kind === "bg4ld") {
      text += `\ndefine linkonce_odr hidden fastcc i32 @${name}(ptr %base, ${idxArg}) noinline {\nentry:\n  %buf = getelementptr inbounds i8, ptr %base, i32 ${off}\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n${idx64}\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n${trunc}  %p = getelementptr nuw i32, ptr %h, i32 ${idx32}\n  %v = load i32, ptr %p, align 4\n  ret i32 %v\n}\n`;
    } else if (kind === "bs") {
      text += `\ndefine linkonce_odr hidden fastcc ptr @${name}(ptr %base, ${idxArg}) noinline {\nentry:\n  %buf = getelementptr inbounds i8, ptr %base, i32 ${off}\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n${idx64}\n  %cp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 2\n  %c = load i64, ptr %cp, align 8\n  %z = icmp eq i64 %c, 0\n  %bad = or i1 %oob, %z\n  br i1 %bad, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n${trunc}  %p = getelementptr nuw ${ty}, ptr %h, i32 ${idx32}\n  ret ptr %p\n}\n`;
    } else {
      text += `\ndefine linkonce_odr hidden fastcc ptr @${name}(ptr %base, ${idxArg}) noinline {\nentry:\n  %buf = getelementptr inbounds i8, ptr %base, i32 ${off}\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n${idx64}\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n${trunc}  %p = getelementptr nuw ${ty}, ptr %h, i32 ${idx32}\n  ret ptr %p\n}\n`;
    }
  }
  if (needBg8Ld) text += `\ndefine linkonce_odr hidden fastcc i64 @__shrink_bg8_ld(ptr %buf, i64 %idx) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %oob = icmp uge i64 %idx, %l\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n  %i = trunc i64 %idx to i32\n  %p = getelementptr nuw i64, ptr %h, i32 %i\n  %v = load i64, ptr %p, align 8\n  ret i64 %v\n}\n`;
  if (needBg4St) text += `\ndefine linkonce_odr hidden fastcc void @__shrink_bg4_st(ptr %buf, i64 %idx, i32 %val) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %oob = icmp uge i64 %idx, %l\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n  %i = trunc i64 %idx to i32\n  %p = getelementptr nuw i32, ptr %h, i32 %i\n  store i32 %val, ptr %p, align 4\n  ret void\n}\n`;
  if (needBsl1) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_bsl1(ptr %buf, i64 %a, i64 %b) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %ba = icmp ugt i64 %a, %b\n  %bb = icmp ugt i64 %b, %l\n  %oob = or i1 %ba, %bb\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %z = icmp eq i64 %l, 0\n  br i1 %z, label %null, label %nn\nnull:\n  br label %done\nnn:\n  %h = load ptr, ptr %buf, align 4\n  %i = trunc i64 %a to i32\n  %p = getelementptr i8, ptr %h, i32 %i\n  br label %done\ndone:\n  %rp = phi ptr [ @__blood_buf_empty, %null ], [ %p, %nn ]\n  ret ptr %rp\n}\n`;
  if (needBsl) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_bsl(ptr %buf, i64 %a, i64 %b, i32 %sz) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %ba = icmp ugt i64 %a, %b\n  %bb = icmp ugt i64 %b, %l\n  %oob = or i1 %ba, %bb\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %z = icmp eq i64 %l, 0\n  br i1 %z, label %null, label %nn\nnull:\n  br label %done\nnn:\n  %h = load ptr, ptr %buf, align 4\n  %i = trunc i64 %a to i32\n  %off = mul i32 %i, %sz\n  %p = getelementptr i8, ptr %h, i32 %off\n  br label %done\ndone:\n  %rp = phi ptr [ @__blood_buf_empty, %null ], [ %p, %nn ]\n  ret ptr %rp\n}\n`;
  if (needSls) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_sls(ptr %base, i64 %len, i64 %a, i64 %b) noinline {\nentry:\n  %ba = icmp ugt i64 %a, %b\n  %bb = icmp ugt i64 %b, %len\n  %oob = or i1 %ba, %bb\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %i = trunc i64 %a to i32\n  %p = getelementptr i8, ptr %base, i32 %i\n  ret ptr %p\n}\n`;
  if (needSls32) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_sls32(ptr %base, i64 %len, i32 %a, i32 %b) noinline {\nentry:\n  %ba = icmp ugt i32 %a, %b\n  %b64 = zext i32 %b to i64\n  %bb = icmp ugt i64 %b64, %len\n  %oob = or i1 %ba, %bb\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %p = getelementptr i8, ptr %base, i32 %a\n  ret ptr %p\n}\n`;
  if (needSlsSz) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_sls_sz(ptr %base, i64 %len, i64 %a, i64 %b, i32 %sz) noinline {\nentry:\n  %ba = icmp ugt i64 %a, %b\n  %bb = icmp ugt i64 %b, %len\n  %oob = or i1 %ba, %bb\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %i = trunc i64 %a to i32\n  %off = mul i32 %i, %sz\n  %p = getelementptr i8, ptr %base, i32 %off\n  ret ptr %p\n}\n`;
  if (needView) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_view(ptr %buf) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %z = icmp eq i64 %l, 0\n  %h = load ptr, ptr %buf, align 4\n  %rp = select i1 %z, ptr @__blood_buf_empty, ptr %h\n  ret ptr %rp\n}\n`;
  if (needMview) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_mview(ptr %buf) noinline {\nentry:\n  %lp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 1\n  %l = load i64, ptr %lp, align 8\n  %z = icmp eq i64 %l, 0\n  br i1 %z, label %null, label %nn\nnull:\n  ret ptr @__blood_buf_empty\nnn:\n  %cp = getelementptr inbounds { ptr, i64, i64 }, ptr %buf, i64 0, i32 2\n  %c = load i64, ptr %cp, align 8\n  %cz = icmp eq i64 %c, 0\n  br i1 %cz, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %h = load ptr, ptr %buf, align 4\n  ret ptr %h\n}\n`;
  if (needWin) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_win(ptr %base, i64 %len, i64 %idx, i32 %n) noinline {\nentry:\n  %n64 = zext i32 %n to i64\n  %short = icmp ult i64 %len, %n64\n  %max = sub i64 %len, %n64\n  %hi = icmp ugt i64 %idx, %max\n  %oob = or i1 %short, %hi\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %i = trunc i64 %idx to i32\n  %p = getelementptr i8, ptr %base, i32 %i\n  ret ptr %p\n}\n`;
  const mkSdiv = (name, ty, minVal, op) => `\ndefine linkonce_odr hidden fastcc ${ty} @${name}(${ty} %a, ${ty} %b) noinline {\nentry:\n  %z = icmp eq ${ty} %b, 0\n  %m = icmp eq ${ty} %a, ${minVal}\n  %n = icmp eq ${ty} %b, -1\n  %o = and i1 %m, %n\n  %bad = or i1 %z, %o\n  br i1 %bad, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %v = ${op} ${ty} %a, %b\n  ret ${ty} %v\n}\n`;
  const mkUdiv = (name, ty, op) => `\ndefine linkonce_odr hidden fastcc ${ty} @${name}(${ty} %a, ${ty} %b) noinline {\nentry:\n  %z = icmp eq ${ty} %b, 0\n  br i1 %z, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %v = ${op} ${ty} %a, %b\n  ret ${ty} %v\n}\n`;
  if (needSdiv) text += mkSdiv("__shrink_sdiv32", "i32", "-2147483648", "sdiv");
  if (needSrem) text += mkSdiv("__shrink_srem32", "i32", "-2147483648", "srem");
  if (needSdiv64) text += mkSdiv("__shrink_sdiv64", "i64", "-9223372036854775808", "sdiv");
  if (needSrem64) text += mkSdiv("__shrink_srem64", "i64", "-9223372036854775808", "srem");
  if (needUdiv) text += mkUdiv("__shrink_udiv32", "i32", "udiv");
  if (needUdiv64) text += mkUdiv("__shrink_udiv64", "i64", "udiv");
  if (needUrem64) text += mkUdiv("__shrink_urem64", "i64", "urem");
  const mkSld = (name, ty, al) => `\ndefine linkonce_odr hidden fastcc ${ty} @${name}(ptr %base, i64 %len, i64 %idx) noinline {\nentry:\n  %oob = icmp uge i64 %idx, %len\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %i = trunc i64 %idx to i32\n  %p = getelementptr nuw ${ty}, ptr %base, i32 %i\n  %v = load ${ty}, ptr %p, align ${al}\n  ret ${ty} %v\n}\n`;
  if (needS1) text += mkSld("__shrink_s1", "i8", 1);
  if (needS132) text += `\ndefine linkonce_odr hidden fastcc i8 @__shrink_s1_32(ptr %base, i64 %len, i32 %idx) noinline {\nentry:\n  %i64 = zext i32 %idx to i64\n  %oob = icmp uge i64 %i64, %len\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %p = getelementptr nuw i8, ptr %base, i32 %idx\n  %v = load i8, ptr %p, align 1\n  ret i8 %v\n}\n`;
  if (needS2) text += mkSld("__shrink_s2", "i16", 2);
  if (needS4) text += mkSld("__shrink_s4", "i32", 4);
  if (needSp) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_sp(ptr %base, i64 %len, i64 %idx) noinline {\nentry:\n  %oob = icmp uge i64 %idx, %len\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %i = trunc i64 %idx to i32\n  %p = getelementptr nuw i8, ptr %base, i32 %i\n  ret ptr %p\n}\n`;
  if (needSpSz) text += `\ndefine linkonce_odr hidden fastcc ptr @__shrink_sp_sz(ptr %base, i64 %len, i64 %idx, i32 %sz) noinline {\nentry:\n  %oob = icmp uge i64 %idx, %len\n  br i1 %oob, label %trap, label %ok\ntrap:\n  call void @llvm.trap()\n  unreachable\nok:\n  %i = trunc i64 %idx to i32\n  %off = mul i32 %i, %sz\n  %p = getelementptr nuw i8, ptr %base, i32 %off\n  ret ptr %p\n}\n`;
  return { text, traps, inline, cow, grow, free, checks };
}

// The code section often holds constants whose bits a shorter pair of instructions also makes:
// - v128.const with repeated lanes (18 bytes): i8x16/i16x8/i32x4/i64x2.splat (4 bytes for 0). Same 128 bits.
// - f64.const of an integer in i32's range other than -0 (9 bytes): i32.const n, f64.convert_i32_s. Exact.
// - f64.const that an f32 holds exactly, not NaN (9 bytes): f32.const, f64.promote_f32 (6 bytes). Exact; NaN is left
//   alone because promotion may change its payload.
// - f32.const of a small integer other than -0 (5 bytes): i32.const n, f32.convert_i32_s (3-4 bytes). Exact.
// - i64.const of an unsigned 32-bit value near 2^32 (6 bytes): i32.const (v - 2^32), i64.extend_i32_u (3-5 bytes). Exact.
// - i64.const with trailing zero bits (6-10 bytes): i64.const (v >> tz), i64.const tz, i64.shl (5+ bytes). Exact.
// wasm-opt folds these pairs back into constants, so this runs after it. Every instruction is decoded, an opcode not
// in the table below stops the build, and the result must validate.
const uleb = (n) => { const a = []; do { const c = n % 128; n = Math.floor(n / 128); a.push(n ? c | 128 : c); } while (n); return a; };
const sleb = (n) => { const a = []; for (;;) { const c = Number(n & 127n); n >>= 7n; if ((n === 0n && !(c & 64)) || (n === -1n && c & 64)) return a.push(c), a; a.push(c | 128); } };

function rewriteCode(b, end, start, onOp) {
  let p = start;
  const skip = () => { while (b[p++] & 128); };
  const u = () => { let r = 0, s = 0, c; do { c = b[p++]; r += (c & 127) * 2 ** s; s += 7; } while (c & 128); return r; };
  const s64 = () => { let r = 0n, s = 0n, c; do { c = b[p++]; r |= BigInt(c & 127) << s; s += 7n; } while (c & 128); if (c & 64) r |= -1n << s; return BigInt.asIntN(64, r); };
  const memarg = () => { if (u() & 64) skip(); skip(); };
  const out = [];
  let last = p;
  for (let n = u(); n > 0; n--) { skip(); p++; }
  while (p < end) {
    const at = p, op = b[p++];
    let rep = null;
    if (op <= 0x01 || op === 0x05 || op === 0x0b || op === 0x0f || op === 0x1a || op === 0x1b || (op >= 0x45 && op <= 0xc4) || op === 0xd1) {}
    else if (op >= 0x02 && op <= 0x04) { if (b[p] === 0x40 || (b[p] >= 0x6f && b[p] <= 0x7f)) p++; else skip(); }
    else if (op === 0x0c || op === 0x0d || op === 0x10 || op === 0x12 || (op >= 0x20 && op <= 0x26) || op === 0x3f || op === 0xd2) skip();
    else if (op === 0x40) { const idx = u(); rep = onOp(op, idx, p - at); }
    else if (op === 0x0e) { for (let n = u() + 1; n > 0; n--) skip(); }
    else if (op === 0x11 || op === 0x13) { skip(); skip(); }
    else if (op === 0x1c) { for (let n = u(); n > 0; n--) if (b[p++] < 0x6f) throw new Error("shrink: select type"); }
    else if (op >= 0x28 && op <= 0x3e) memarg();
    else if (op === 0x41) skip();
    else if (op === 0x42) { const v = s64(); rep = onOp(op, v, p - at); }
    else if (op === 0x43) { const v = b.readFloatLE(p); p += 4; rep = onOp(op, v, p - at); }
    else if (op === 0x44) { const v = b.readDoubleLE(p); p += 8; rep = onOp(op, v, p - at); }
    else if (op === 0xd0) p++;
    else if (op === 0xfc) {
      const s = u();
      if (s === 8 || s === 10 || s === 12 || s === 14) { skip(); skip(); }
      else if (s === 9 || s === 11 || s === 13 || (s >= 15 && s <= 17)) skip();
      else if (s > 7) throw new Error(`shrink: opcode fc ${s}`);
    } else if (op === 0xfd) {
      const s = u();
      if (s <= 11 || s === 92 || s === 93) memarg();
      else if (s === 12) { const raw = b.subarray(p, p + 16); p += 16; rep = onOp(op, raw, p - at); }
      else if (s === 13) p += 16;
      else if (s >= 21 && s <= 34) p++;
      else if (s >= 84 && s <= 91) { memarg(); p++; }
      else if (s > 255) throw new Error(`shrink: opcode fd ${s}`);
    } else throw new Error(`shrink: opcode ${op}`);
    if (rep) { out.push(...b.subarray(last, at), ...rep); last = p; }
  }
  if (p !== end || b[end - 1] !== 0x0b) throw new Error("shrink: a function body did not decode");
  out.push(...b.subarray(last, end));
  return out;
}

const shortI64 = (v, len) => {
  let best = null;
  if (v >= 0x80000000n && v <= 0xffffffffn) {
    const rep = [0x41, ...sleb(v - 0x100000000n), 0xad];
    if (rep.length < len) best = rep;
  }
  if (v !== 0n && (v & 1n) === 0n) {
    let tz = 0n, t = v;
    while ((t & 1n) === 0n && tz < 64n) { t >>= 1n; tz++; }
    if (tz > 0n && !(t >= 0x80000000n && t <= 0xffffffffn)) {
      const rep = [0x42, ...sleb(t), 0x42, ...sleb(tz), 0x86];
      if (rep.length < (best ? best.length : len)) best = rep;
    }
  }
  return best;
};

export function shrinkWasm(b) {
  b = Buffer.from(b);
  let p = 0;
  const u = () => { let r = 0, s = 0, c; do { c = b[p++]; r += (c & 127) * 2 ** s; s += 7; } while (c & 128); return r; };
  const counts = { v128: 0, int: 0, f32: 0, i64: 0 };
  if (b.readUInt32LE(0) !== 0x6d736100 || b.readUInt32LE(4) !== 1) throw new Error("shrink: not a wasm module");
  const parts = [b.subarray(0, 8)];
  p = 8;
  while (p < b.length) {
    const start = p, id = b[p++], end = u() + p;
    if (id !== 10) { parts.push(b.subarray(start, end)); p = end; continue; }
    const fns = [Buffer.from(uleb(u()))];
    while (p < end) {
      const bend = u() + p;
      const code = rewriteCode(b, bend, p, (op, val, len) => {
        if (op === 0x42) {
          const rep = shortI64(val, len);
          if (rep) return counts.i64++, rep;
        } else if (op === 0x43) {
          if (Number.isInteger(val) && val >= -8192 && val <= 8191 && !Object.is(val, -0)) {
            const rep = [0x41, ...sleb(BigInt(val)), 0xb2];
            if (rep.length < len) return counts.int++, rep;
          }
        } else if (op === 0x44) {
          if (Number.isInteger(val) && val >= -(2 ** 31) && val < 2 ** 31 && !Object.is(val, -0)) {
            const rep = [0x41, ...sleb(BigInt(val)), 0xb7];
            if (rep.length < len) return counts.int++, rep;
          } else if (!Number.isNaN(val) && Math.fround(val) === val) {
            const f = Buffer.alloc(4); f.writeFloatLE(val);
            const rep = [0x43, ...f, 0xbb];
            if (rep.length < len) return counts.f32++, rep;
          }
        } else if (op === 0xfd) {
          const lo = val.readBigInt64LE(0), hi = val.readBigInt64LE(8);
          if (lo === hi) {
            const i64b = [0x42, ...sleb(lo)];
            let best = [...(shortI64(lo, i64b.length) ?? i64b), 0xfd, 0x12];
            const b0 = val.readInt8(0);
            if (val.every((_, i) => val.readInt8(i) === b0)) {
              const r = [0x41, ...sleb(BigInt(b0)), 0xfd, 0x0f];
              if (r.length < best.length) best = r;
            }
            const h0 = val.readInt16LE(0);
            if ([0, 2, 4, 6, 8, 10, 12, 14].every((i) => val.readInt16LE(i) === h0)) {
              const r = [0x41, ...sleb(BigInt(h0)), 0xfd, 0x10];
              if (r.length < best.length) best = r;
            }
            const w0 = val.readInt32LE(0);
            if ([0, 4, 8, 12].every((i) => val.readInt32LE(i) === w0)) {
              const r = [0x41, ...sleb(BigInt(w0)), 0xfd, 0x11];
              if (r.length < best.length) best = r;
            }
            if (best.length < len) return counts.v128++, best;
          }
        }
        return null;
      });
      p = bend;
      fns.push(Buffer.from(uleb(code.length)), Buffer.from(code));
    }
    const content = Buffer.concat(fns);
    parts.push(Buffer.from([10, ...uleb(content.length)]), content);
  }
  const res = Buffer.concat(parts);
  if (!WebAssembly.validate(res)) throw new Error("shrink: the result does not validate");
  return { wasm: res, counts };
}

// Replaces every `memory.grow 0` with a helper that refuses growth past exported `mem_limit` (in 64 KiB pages;
// -1 means unlimited), records the needed page count in exported `mem_need`, and traps.
export function limitWasm(b) {
  b = Buffer.from(b);
  if (b.readUInt32LE(0) !== 0x6d736100 || b.readUInt32LE(4) !== 1) throw new Error("shrink: not a wasm module");
  let p = 8;
  const u = () => { let r = 0, s = 0, c; do { c = b[p++]; r += (c & 127) * 2 ** s; s += 7; } while (c & 128); return r; };
  const skip = () => { while (b[p++] & 128); };
  const section = (id, body) => Buffer.concat([Buffer.from([id, ...uleb(body.length)]), body]);
  const exp = (name, idx) => Buffer.from([...uleb(name.length), ...Buffer.from(name), 0x03, ...uleb(idx)]);
  const globalsBytes = Buffer.from([0x7f, 0x01, 0x41, 0x7f, 0x0b, 0x7f, 0x01, 0x41, 0x00, 0x0b]);
  const parts = [b.subarray(0, 8)];
  let typeIdx = -1, impFuncs = 0, impGlobals = 0, fGrow = -1, gLimit = -1, gNeed = -1, rewritten = 0;
  while (p < b.length) {
    const start = p, id = b[p++], end = u() + p;
    if (gLimit < 0 && id >= 7) {
      gLimit = impGlobals; gNeed = gLimit + 1;
      parts.push(section(6, Buffer.concat([Buffer.from(uleb(2)), globalsBytes])));
    }
    if (id === 1) {
      const n = u(), restStart = p;
      for (let i = 0; i < n; i++) {
        const t0 = p;
        if (b[p++] !== 0x60) throw new Error("shrink: unexpected type tag");
        const np = u(); p += np;
        const nr = u(); p += nr;
        if (typeIdx < 0 && p - t0 === 5 && b[t0 + 1] === 1 && b[t0 + 2] === 0x7f && b[t0 + 3] === 1 && b[t0 + 4] === 0x7f) typeIdx = i;
      }
      if (typeIdx < 0) {
        typeIdx = n;
        parts.push(section(1, Buffer.concat([Buffer.from(uleb(n + 1)), b.subarray(restStart, end), Buffer.from([0x60, 1, 0x7f, 1, 0x7f])])));
      } else parts.push(b.subarray(start, end));
    } else if (id === 2) {
      for (let n = u(); n > 0; n--) {
        p = u() + p; p = u() + p;
        const kind = b[p++];
        if (kind === 0) { skip(); impFuncs++; }
        else if (kind === 1) { p++; const f = b[p++]; skip(); if (f & 1) skip(); }
        else if (kind === 2) { const f = b[p++]; skip(); if (f & 1) skip(); }
        else if (kind === 3) { p += 2; impGlobals++; }
        else throw new Error(`shrink: import kind ${kind}`);
      }
      parts.push(b.subarray(start, end));
    } else if (id === 3) {
      if (typeIdx < 0) throw new Error("shrink: missing type section");
      const n = u();
      fGrow = impFuncs + n;
      parts.push(section(3, Buffer.concat([Buffer.from(uleb(n + 1)), b.subarray(p, end), Buffer.from(uleb(typeIdx))])));
    } else if (id === 6) {
      const n = u();
      gLimit = impGlobals + n; gNeed = gLimit + 1;
      parts.push(section(6, Buffer.concat([Buffer.from(uleb(n + 2)), b.subarray(p, end), globalsBytes])));
    } else if (id === 7) {
      const n = u();
      parts.push(section(7, Buffer.concat([Buffer.from(uleb(n + 2)), b.subarray(p, end), exp("mem_limit", gLimit), exp("mem_need", gNeed)])));
    } else if (id === 10) {
      if (fGrow < 0 || gLimit < 0) throw new Error("shrink: missing function or global section");
      const n = u();
      const callGrow = [0x10, ...uleb(fGrow)];
      const fns = [Buffer.from(uleb(n + 1))];
      while (p < end) {
        const bend = u() + p;
        const code = rewriteCode(b, bend, p, (op, idx) => {
          if (op !== 0x40) return null;
          if (idx !== 0) throw new Error(`shrink: memory.grow on memory ${idx}`);
          rewritten++;
          return callGrow;
        });
        p = bend;
        fns.push(Buffer.from(uleb(code.length)), Buffer.from(code));
      }
      const growBody = Buffer.from([
        1, 1, 0x7f, 0x02, 0x40,
        0x3f, 0x00, 0x20, 0x00, 0x6a, 0x22, 0x01, 0x23, ...uleb(gLimit), 0x4b, 0x0d, 0x00,
        0x20, 0x00, 0x40, 0x00, 0x22, 0x00, 0x41, 0x7f, 0x46, 0x0d, 0x00,
        0x20, 0x00, 0x0f, 0x0b,
        0x20, 0x01, 0x24, ...uleb(gNeed), 0x00, 0x0b,
      ]);
      fns.push(Buffer.from(uleb(growBody.length)), growBody);
      parts.push(section(10, Buffer.concat(fns)));
    } else {
      parts.push(b.subarray(start, end));
    }
    p = end;
  }
  if (!rewritten) throw new Error("shrink: found no memory.grow to guard");
  const res = Buffer.concat(parts);
  if (!WebAssembly.validate(res)) throw new Error("shrink: the memory-limited module does not validate");
  return { wasm: res, rewritten };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, a, b] = process.argv.slice(2);
  if (mode === "ir") {
    const r = shrinkIR(fs.readFileSync(a, "utf8"));
    fs.writeFileSync(a, r.text);
    fs.appendFileSync(b, `${r.traps} ${r.inline} ${r.cow} ${r.grow} ${r.free} ${r.checks}\n`);
  } else if (mode === "wasm") {
    const r = shrinkWasm(fs.readFileSync(a));
    fs.writeFileSync(b, r.wasm);
  } else if (mode === "limit") {
    const r = limitWasm(fs.readFileSync(a));
    fs.writeFileSync(b, r.wasm);
  } else throw new Error("usage: shrink.mjs ir file.ll counts | wasm in.wasm out.wasm | limit in.wasm out.wasm");
}
