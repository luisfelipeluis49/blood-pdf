// Builds js/blood-pdf.wasm. Usage: node tools/build.mjs [out.wasm] [--opt z|s|3] [--debug] [--from folder]
//
// `--from webp` builds the package in that folder instead, to webp/js/webp.wasm, and `--from photos` the one in photos/.
// Needs `blood` 0.0.23 and an LLVM 21 `clang`, `wasm-ld` and `wasm-opt` that know wasm32, as emsdk ships them.
// Point EMSDK_BIN at their folder if they are not on the PATH.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args.splice(args.indexOf(name), 1).length > 0 : false);
const option = (name, value) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : value);
const debug = flag("--debug");
const level = option("--opt", "z");
const from = option("--from");
const source = path.join(root, from ?? "");
const out = path.resolve(args[0] ?? path.join(source, "js", `${from ?? "blood-pdf"}.wasm`));

const home = os.homedir();
const guess = path.join(home, ".cache/emsdk/upstream/bin");
const bin = process.env.EMSDK_BIN ?? (fs.existsSync(guess) ? guess : "");
const tool = (name) => (bin ? path.join(bin, name) : name);
const env = { ...process.env, PATH: `${home}/.blood/bin:${process.env.PATH}` };

// Checked builds trap on integer overflow. A release wraps instead: it is smaller and faster, layout values are
// clamped anyway, and every access stays bounds-checked, so the worst case is a misplaced box.
const work = fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-"));
fs.cpSync(path.join(source, "package.blood"), path.join(work, "package.blood"));
fs.mkdirSync(path.join(work, "src"));
for (const f of fs.readdirSync(path.join(source, "src"))) {
  const text = fs.readFileSync(path.join(source, "src", f), "utf8");
  fs.writeFileSync(path.join(work, "src", f), debug ? text : text.replace(/^(?=(pub )?fn )/gm, "@overflow(wrap)\n").replace(/@overflow\(wrap\)\n(@inline\n)?@overflow\(wrap\)\n/g, "$1@overflow(wrap)\n"));
}
// `blood` picks the compiler's options by itself, so small wrappers adjust them: the whole program is optimised as one
// module, only functions that shrink the code by being inlined are, and loops keep their one counter instead of a
// pointer for each array they touch. Together that is 7 % smaller and 5 % faster than the defaults.
const small = level === "z" ? ["-inline-threshold=-50", "-enable-pre=false", "-disable-licm-promotion", "-disable-lsr"] : [];
const wrap = (name, text) => {
  const file = path.join(work, name);
  fs.writeFileSync(file, `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  return file;
};
// A release also passes each IR file through tools/shrink.mjs, which counts what it changed.
const counts = path.join(work, "shrunk");
const shrink = path.join(root, "tools/shrink.mjs");
const edit = debug ? "" : `case "$a" in *.ll) "${process.execPath}" "${shrink}" ir "$a" "${counts}" || exit 1;; esac; `;
const cc = wrap("clang", `for a do shift; ${edit}[ "$a" = -flto=thin ] && a=-flto=full; set -- "$@" "$a"; done
exec "${tool("clang")}" ${small.slice(0, 2).map((x) => `-mllvm ${x}`).join(" ")} "$@"`);
const imports = path.join(work, "imports");
fs.writeFileSync(imports, "bp_shape\n");
const ld = wrap("wasm-ld", `exec "${tool("wasm-ld")}" "$@" --allow-undefined-file=${imports} ${small.map((x) => `--mllvm=${x}`).join(" ")}`);

const raw = path.join(work, "raw.wasm");
try {
  // `blood` would reuse objects it made before tools/shrink.mjs changed, and they would skip the count below.
  execFileSync("blood", ["build", ".", "--emit", "cdylib", "--target", "wasm32-unknown-unknown", "--opt", level, debug ? "--symbols" : "--strip-blame", "-o", raw], {
    cwd: work, env: { ...env, BLOOD_CC: cc, BLOOD_WASM_LD: ld, ...(debug ? {} : { BLOOD_OBJ_CACHE: "0" }) }, stdio: ["ignore", "ignore", "inherit"],
  });
  if (!debug) {
    const sum = fs.readFileSync(counts, "utf8").trim().split("\n").reduce((s, line) => line.split(" ").map((n, i) => s[i] + +n), [0, 0, 0, 0, 0, 0]);
    // A small package may have no write to a list that Blood copies first.
    if (sum.some((n, k) => !n && !(from && k === 2))) throw new Error(`tools/shrink.mjs found nothing to rewrite (${sum}): has Blood's IR changed?`);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const features = ["simd", "bulk-memory", "nontrapping-float-to-int", "sign-ext", "mutable-globals", "multivalue", "reference-types"].map((f) => `--enable-${f}`);
  // Not `-iit`: it computes divisions before the check that their divisor is not 0. Flattening and restructuring the
  // control flow once more saves 1.4 KB, and putting the most called functions first gives them one-byte indices.
  const passes = ["-Oz", "-lmu", "--converge", "--flatten", "--rereloop", "-Oz", "-Oz", "--reorder-functions"];
  execFileSync(tool("wasm-opt"), [...(debug ? ["-O2", "-g"] : passes), ...features, raw, "-o", out], { stdio: "inherit" });
  if (!debug) execFileSync(process.execPath, [shrink, "wasm", out, out], { stdio: "inherit" });
  if (!from) execFileSync(process.execPath, [shrink, "limit", out, out], { stdio: "inherit" });
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(`${path.relative(process.cwd(), out)}: ${fs.statSync(out).size} bytes`);
