// Runs the examples of README.md and moving.md as they stand there: node docs/test.mjs [folder that gets the PDFs]
//
// Each block of JavaScript becomes a module in an empty folder. It has to write a PDF, or have one in `bytes`, or answer
// a request with one as a Worker does. The PDF needs text, and nothing may give a warning. A comment right before a block
// can help it:
//   <!-- first: code that runs before the example, with `fs` and `sh(command)` -->
//   <!-- not run: the reason -->
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { promisify } from "node:util";
import { read } from "../test/read.mjs";

const root = path.join(import.meta.dirname, "..");
const keep = process.argv[2];
const dir = fs.mkdtempSync(path.join(root, "docs/run-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

// The packages as they are in this checkout.
const packages = path.join(root, "docs/node_modules/@pdfs");
fs.mkdirSync(packages, { recursive: true });
for (const [name, folder] of [["blood-pdf", "."], ["blood-pdf-fonts", "fonts"], ["blood-pdf-webp", "webp"], ["blood-pdf-avif", "avif"], ["blood-pdf-photos", "photos"], ["blood-pdf-hyphens", "hyphens"], ["blood-pdf-harfbuzz", "harfbuzz"], ["blood-pdf-math", "math"]]) {
  fs.rmSync(path.join(packages, name), { force: true });
  fs.symlinkSync(path.join(root, folder), path.join(packages, name), "dir");
}

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const webp = fs.readFileSync(path.join(root, "webp/test/files/lossy-logo.webp"), "base64");
const avif = fs.readFileSync(path.join(root, "avif/test/files/photo-1x1.avif"), "base64");
const jpg = fs.readFileSync(path.join(root, "photos/test/files/1x1.jpg"), "base64");
fs.writeFileSync(path.join(dir, "world.mjs"), `
  import { execSync } from "node:child_process";
  import fs from "node:fs";
  const files = { ".png": Buffer.from("${png}", "base64"), ".webp": Buffer.from("${webp}", "base64"), ".avif": Buffer.from("${avif}", "base64"), ".jpg": Buffer.from("${jpg}", "base64"), ".css": "h1 { color: navy }" };
  const page = '<link rel="stylesheet" href="/style.css"><h1>Invoice 42</h1><img src="/logo.png" width="40">';
  Object.assign(globalThis, {
    fs, png: files[".png"], sh: (command) => execSync(command, { stdio: "pipe" }),
    // Nothing is asked for on the real network.
    fetch: async (url) => new Response(files[/\\.\\w+$/.exec(new URL(url).pathname)?.[0]] ?? page),
  });
  // Options without an onWarning of their own find this one.
  Object.defineProperty(Object.prototype, "onWarning", { value: (w) => console.warn(w.code, w.message), writable: true });`);

test("examples", { concurrency: 4 }, async (t) => {
  const runs = [];
  for (const file of ["README.md", "docs/moving.md"]) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    for (const m of text.matchAll(/(?:<!-- (first|not run): ([^]*?) -->\n+)?^( *)```(.*)\n([^]*?)^\3```$/gm)) {
      const [all, comment, more, indent, language, block] = m;
      const name = `${file}:${text.slice(0, m.index + all.indexOf("```")).split("\n").length}`;
      if (["sh", "json", "html", "css"].includes(language)) continue;
      runs.push(t.test(name, { skip: comment === "not run" && more }, async () => {
        assert.equal(language, "js", "a language that is not run");
        const own = path.join(dir, name.replace(/\W/g, "-"));
        fs.mkdirSync(own);
        const code = block.replaceAll("\n" + indent, "\n").slice(indent.length);
        fs.writeFileSync(path.join(own, "main.mjs"), `import "../world.mjs";\n${comment ? more : ""}\n${code}
          ${/^const bytes\b/m.test(code) ? 'globalThis.fs.writeFileSync("bytes.pdf", bytes);' : ""}`);
        fs.writeFileSync(path.join(own, "start.mjs"), `const { default: worker } = await import("./main.mjs");
          if (worker) fs.writeFileSync("answer.pdf", await (await worker.fetch(new Request("https://example.com/"))).bytes());`);
        const { stderr } = await promisify(execFile)(process.execPath, ["start.mjs"], { cwd: own, timeout: 60000 });
        assert.equal(stderr, "");
        const made = fs.readdirSync(own).filter((f) => f.endsWith(".pdf"));
        assert.ok(made.length, "no PDF");
        for (const pdf of made) {
          assert.ok(read(fs.readFileSync(path.join(own, pdf))).pages[0].text.length, "no text");
          if (keep) fs.copyFileSync(path.join(own, pdf), path.join(keep, `${path.basename(own)}-${pdf}`));
        }
      }));
    }
  }
  assert.ok(runs.length);
  await Promise.all(runs);
});
