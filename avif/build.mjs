// Builds js/avif.wasm: node avif/build.mjs [out.wasm] [--native out]
//
// The decoder is dav1d, at the commit below, which git fetches into avif/dav1d/. A picture needs little of it, so a copy of the
// source goes to the compiler without video, threads, and code for 8 bits: that for 10 and 12 bits gives the same for them.
// Needs an LLVM 21 `clang`, `wasm-ld` and `wasm-opt` that know wasm32, as emsdk ships them, on the PATH or in EMSDK_BIN.
// `--native` makes a program for test/fuzz.mjs instead, with the C compiler of this machine, that looks at every access to memory.
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const COMMIT = "6c7bee685677fd997a431302be4fea8ea4017606"; // 1.5.5
const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const native = args[0] === "--native" && args.splice(0, 1).length > 0;
const out = path.resolve(args[0] ?? path.join(here, "js/avif.wasm"));

// ── the source ──────────────────────────────────────────────────────────────

const source = path.join(here, "dav1d");
const git = (...a) => execFileSync("git", ["-C", source, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
if (!fs.existsSync(path.join(source, ".git"))) {
  fs.mkdirSync(source, { recursive: true });
  git("init", "-q");
}
let head = "";
try { head = fs.readFileSync(path.join(source, ".git/HEAD"), "utf8").trim(); } catch { /* nothing there yet */ }
if (head !== COMMIT) {
  git("fetch", "-q", "--depth", "1", "https://github.com/videolan/dav1d.git", COMMIT);
  git("checkout", "-q", "--force", "--detach", COMMIT);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-avif-"));
for (const dir of ["src", "include"]) git("--work-tree", work, "checkout", COMMIT, "--", dir);

/** Replaces `a` in a file of dav1d, which has to be there `times` times. */
function edit(file, a, b, times = 1) {
  const at = path.join(work, file), text = fs.readFileSync(at, "utf8"), parts = typeof a === "string" ? text.split(a) : text.split(a).length > 1 ? [...text.split(a)] : [text];
  if (parts.length !== times + 1) throw new Error(`${file} has ${parts.length - 1} × ${a}, not ${times}`);
  fs.writeFileSync(at, parts.join(b));
}

// No frames that take something from others, and only a few of them: a small file could have thousands.
edit("include/common/frame.h", "((frame_header)->frame_type & 1)", "((void)(frame_header), 0)");
edit("src/obu.c", "hdr->frame_type = dav1d_get_bits(gb, 2);", "hdr->frame_type = dav1d_get_bits(gb, 2);\n        if (hdr->frame_type & 1) goto error;");
edit("src/obu.c", "hdr->use_ref_frame_mvs = ", "hdr->use_ref_frame_mvs = 0 && ");
edit("src/decode.c", "int dav1d_submit_frame(Dav1dContext *const c) {", "extern int begun;\n\nint dav1d_submit_frame(Dav1dContext *const c) {\n    if (++begun > 4) return DAV1D_ERR(EINVAL);");
edit("src/refmvs.c", /    c->load_tmvs = load_tmvs_c;\n    c->save_tmvs = save_tmvs_c;\n/, "");
// Within a frame, blocks are only copied, by whole pixels or halves.
edit("src/mc_tmpl.c", /    init_mc_fns\(FILTER_2D_8TAP_REGULAR,  [^]*?FILTER_2D_BILINEAR,\s+bilin\);/, "    c->mc[FILTER_2D_BILINEAR] = put_bilin_c;");
edit("src/mc_tmpl.c", /    c->avg      = avg_c;[^]*?warp_affine_8x8t_c;\n/, "");
// One thread.
for (const f of fs.readdirSync(path.join(work, "src")).filter((f) => f.endsWith(".c"))) {
  const at = path.join(work, "src", f);
  fs.writeFileSync(at, fs.readFileSync(at, "utf8").replace(/(?<![&>])\b(f->c|c)->n_[tf]c\b(?! = )/g, "1U"));
}
// Pictures with 8 bits go through the code for 10 and 12.
edit("src/decode.c", "        case 10:\n        case 12:\n            assign_bitdepth_case(16);", "        case 8:\n        case 10:\n        case 12:\n            assign_bitdepth_case(16);");
edit("src/decode.c", "if (!f->seq_hdr->hbd) {", "if (0) {");
edit("src/decode.c", "!!f->seq_hdr->hbd", "1", 3);
edit("src/decode.c", "!f->seq_hdr->hbd)", "0)");
edit("src/lib.c", "#if CONFIG_16BPC\n        case 10:", "#if CONFIG_16BPC\n        case 8:\n        case 10:");
edit("src/picture.c", "const int hbd = p->p.bpc > 8;", "const int hbd = 1;");
edit("src/mc_tmpl.c", "(14 - bitdepth_from_max(bitdepth_max))", "imin(4, 14 - bitdepth_from_max(bitdepth_max))");
edit("src/fg_apply_tmpl.c", "    assert(bitdepth > 8);\n", "");
edit("src/itx_tmpl.c", "const int col_clip_min = (int) ((unsigned) ~bitdepth_max << 5);", "const int col_clip_min = imin(INT16_MIN, (int) ((unsigned) ~bitdepth_max << 5));");

// ── the quantiser matrices ──────────────────────────────────────────────────

const matrix = {};
for (const [, w, h, body] of fs.readFileSync(path.join(work, "src/qm.c"), "utf8").matchAll(/qm_tbl_(\d+)x(\d+)\[(?:15)?\]\[2\]\[\d+\] = \{([^;]*)\};/g)) {
  matrix[`${w}x${h}`] = body.replace(/\/\*.*?\*\/|\/\/.*/g, "").match(/\d+/g).map(Number);
}
const bits = [];
for (const [w, h, sym] of [[32, 32, true], [16, 32, false]]) {
  const all = matrix[`${w}x${h}`];
  for (let k = 0; k < 30; k++) {
    const t = all.slice(k * w * h, (k + 1) * w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (sym && t[y * w + x] !== t[x * w + y]) throw new Error("a matrix is not symmetric");
        if (sym && x > y) continue;
        const guess = x && y ? t[y * w + x - 1] + t[(y - 1) * w + x] - t[(y - 1) * w + x - 1] : x ? t[x - 1] : y ? t[(y - 1) * w] : 32;
        const d = t[y * w + x] - guess;
        bits.push(...(d ? [1, d < 0 ? 1 : 0, ...Array(Math.abs(d) - 1).fill(1), 0] : [0]));
      }
    }
  }
}
// The same places as in src/qm.c.
const take = (small, large, x0, y0) => {
  const [[w, h], [W, H]] = [small, large].map((s) => s.split("x").map(Number));
  for (let k = 0; k < 30; k++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = matrix[small][k * w * h + y * w + x];
    if (v !== matrix[large][k * W * H + (y * H / h + y0) * W + x * W / w + x0]) throw new Error(`the matrices of ${small} are not in those of ${large}`);
    if (w !== h && v !== matrix[`${h}x${w}`][k * w * h + x * h + y]) throw new Error(`the matrices of ${small} are not those of ${h}x${w}`);
  }
};
take("4x4", "32x32", 3, 3), take("8x8", "32x32", 1, 1), take("16x16", "32x32", 0, 0), take("16x32", "16x32", 0, 0);
take("4x8", "16x32", 1, 1), take("4x16", "16x32", 1, 0), take("8x16", "16x32", 0, 0), take("8x32", "16x32", 0, 0);
const packed = Array(Math.ceil(bits.length / 8)).fill(0);
bits.forEach((b, i) => (packed[i >> 3] |= b << (i & 7)));
fs.writeFileSync(path.join(work, "packed.h"), `static const uint8_t packed[] = {${packed}};\n`);
fs.copyFileSync(path.join(here, "src/qm.c"), path.join(work, "src/qm.c"));

// ── the compiler ────────────────────────────────────────────────────────────

const PLAIN = "cdf ctx data decode dequant_tables getbits intra_edge itx_1d lf_mask lib log mem msac obu pal picture qm ref refmvs scan tables thread_task warpmv wedge".split(" ");
const PIXELS = "cdef_apply cdef fg_apply filmgrain ipred_prepare ipred itx lf_apply loopfilter looprestoration lr_apply mc recon".split(" ");
const guess = path.join(os.homedir(), ".cache/emsdk/upstream/bin");
const bin = native ? "" : (process.env.EMSDK_BIN ?? (fs.existsSync(guess) ? guess : ""));
const tool = (name) => (native ? (process.env.CC ?? "cc") : bin ? path.join(bin, name) : name);
const flags = [
  "-std=c11", "-DNDEBUG", "-D_GNU_SOURCE", "-w", ...(native ? [] : [`-I${path.join(here, "src/shim")}`]), `-I${path.join(here, "src/config")}`, `-I${work}`, `-I${work}/include`, `-I${work}/include/dav1d`,
  ...(native ? ["-O1", "-g", "-fsanitize=address,undefined", "-fno-sanitize-recover=undefined", "-DNATIVE"]
    : ["--target=wasm32", "-Oz", "-flto=full", "-ffreestanding", "-fvisibility=hidden", "-mbulk-memory", "-msign-ext", "-mnontrapping-fptoint"]),
];
const jobs = [
  ...PLAIN.map((f) => [`${work}/src/${f}.c`, f]), ...PIXELS.map((f) => [`${work}/src/${f}_tmpl.c`, f + "16", "-DBITDEPTH=16"]), [path.join(here, "src/avif.c"), "avif"],
];
try {
  const run = promisify(execFile);
  const objects = jobs.map(([, name]) => path.join(work, `${name}.o`));
  const queue = jobs.map(([file, name, ...more]) => () => run(tool("clang"), [...flags, ...more, "-c", file, "-o", path.join(work, `${name}.o`)]));
  await Promise.all(Array.from({ length: os.availableParallelism() }, async () => { while (queue.length) await queue.shift()(); }));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (native) {
    execFileSync(tool("clang"), ["-fsanitize=address,undefined", ...objects, "-o", out], { stdio: "inherit" });
  } else {
    const raw = path.join(work, "raw.wasm");
    // With the stack at the bottom, a function that needs too much of it stops instead of writing over something else.
    execFileSync(tool("wasm-ld"), ["--no-entry", "--export=room", "--export=decode", "--export=rows", "--export=reset", "--lto-O3", "--gc-sections", "--strip-all", "--stack-first", "-z", "stack-size=262144", "--max-memory=536870912", ...objects, "-o", raw], { stdio: "inherit" });
    execFileSync(tool("wasm-opt"), ["-Oz", "-lmu", "--converge", "--enable-bulk-memory", "--enable-sign-ext", "--enable-nontrapping-float-to-int", "--enable-mutable-globals", raw, "-o", out], { stdio: "inherit" });
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(`${path.relative(process.cwd(), out)}: ${fs.statSync(out).size} bytes`);
