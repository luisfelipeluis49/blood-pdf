// Writes the folder that is published to npm: node tools/pack.mjs [folder]
//
// It holds what `files` in package.json names, with the JavaScript minified, which makes the package 23 KB smaller.
// JSR shows the source to its readers and gets js/ as it is.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(process.argv[2] ?? path.join(root, "package"));

if (fs.existsSync(out)) {
  if (!fs.existsSync(path.join(out, "js/blood-pdf.wasm"))) throw new Error(`${out} is something else`);
  fs.rmSync(out, { recursive: true });
}
const { scripts, devDependencies, ...rest } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
for (const name of [...rest.files, "README.md", "LICENSE"]) fs.cpSync(path.join(root, name), path.join(out, name), { recursive: true });
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify(rest, null, 2) + "\n");
for (const name of fs.readdirSync(path.join(out, "js")).filter((f) => f.endsWith(".js"))) {
  const file = path.join(out, "js", name);
  // Without `minifySyntax`, which would put "node:crypto" into its import(), where bundlers for browsers stumble over it.
  const { code } = transformSync(fs.readFileSync(file, "utf8"), { format: "esm", minifyWhitespace: true, minifyIdentifiers: true, target: "esnext", charset: "utf8", legalComments: "none" });
  // An import of a variable needs the comments that tell bundlers to leave it alone, and esbuild drops them.
  fs.writeFileSync(file, code.replace(/\bimport\((?=\w+\))/g, "import(/* @vite-ignore */ /* webpackIgnore: true */ "));
}
const size = fs.readdirSync(out, { recursive: true, withFileTypes: true }).reduce((n, f) => n + (f.isFile() ? fs.statSync(path.join(f.parentPath, f.name)).size : 0), 0);
console.log(`${out}: ${size} bytes`);
