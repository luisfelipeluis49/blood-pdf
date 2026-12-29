// Checks the packages as users get them: packed, installed into an empty folder, and run in Node.js and in workerd.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ttf, woff2 } from "./font.mjs";
import { objects, read } from "./read.mjs";

/** The whole package may take this much, unpacked. Lower it whenever it gets smaller. */
const LIMIT = 738_000;

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-package-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const json = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const npm = (...args) => execFileSync("npm", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
execFileSync(process.execPath, [path.join(root, "tools/pack.mjs"), path.join(dir, "package")], { stdio: "pipe" });
const [packed] = JSON.parse(npm("pack", "./package", "--json", "--ignore-scripts"));
const [fonts] = JSON.parse(npm("pack", path.join(root, "fonts"), "--json", "--ignore-scripts"));
npm("init", "-y");
npm("install", "--offline", "--no-audit", "--no-fund", path.join(dir, packed.filename), path.join(dir, fonts.filename));
const home = path.join(dir, "node_modules/@pdfs/blood-pdf");

test("size, files and versions", () => {
  assert.deepEqual(packed.files.map((f) => f.path).sort(), [
    "LICENSE", "README.md", "js/blood-pdf.wasm", "js/engine.js", "js/files.d.ts", "js/files.js", "js/mod.d.ts", "js/mod.js", "js/net.d.ts", "js/net.js", "js/post.js", "js/wasm.d.ts",
    "js/woff2.js", "js/workerd.js", "js/workers.js", "package.json",
  ]);
  assert.ok(packed.unpackedSize <= LIMIT, `${packed.unpackedSize} bytes`);
  assert.equal(json("jsr.json").version, json("package.json").version);
  assert.match(json("package.json").version, /^0\.[0-2]\.\d+$/);
  // browser.version() leaves out the last number, so that patches don't have to touch it.
  assert.equal(fs.readFileSync(path.join(root, "js/engine.js"), "utf8").match(/"blood-pdf\/([\d.]+)"/)[1], json("package.json").version.replace(/\.\d+$/, ""));
});

test("files and versions of the fonts", () => {
  const styles = ["", "-bold", "-bold-italic", "-italic"];
  assert.deepEqual(fonts.files.map((f) => f.path).sort(), [
    "LICENSE", "OFL.txt", "README.md", "bin.d.ts", "list.js", "mod.d.ts", "mod.js", "package.json", "workerd.js",
    ...["mono", "sans", "serif"].flatMap((name) => styles.map((s) => `${name}${s}.bin`)),
  ].sort());
  assert.equal(json("fonts/jsr.json").version, json("fonts/package.json").version);
});

test("the other packages have one version, and a license that JSR knows", () => {
  for (const folder of ["fonts", "webp", "photos", "hyphens", "avif", "harfbuzz", "math"]) {
    const jsr = json(`${folder}/jsr.json`);
    assert.equal(jsr.version, json(`${folder}/package.json`).version);
    // Not "MIT AND BSD-2-Clause": it takes a single name.
    assert.match(jsr.license, /^[\w.-]+$/);
  }
});

test("the minified files still tell bundlers which imports to leave alone", () => {
  for (const name of fs.readdirSync(path.join(root, "js")).filter((f) => f.endsWith(".js"))) {
    const count = (dir) => fs.readFileSync(path.join(dir, "js", name), "utf8").split("import(/* @vite-ignore */ /* webpackIgnore: true */ ").length;
    assert.equal(count(home), count(root), name);
  }
});

test("the engine asks for nothing from outside but the shaper", () => {
  const module = new WebAssembly.Module(fs.readFileSync(path.join(home, "js/blood-pdf.wasm")));
  assert.deepEqual(WebAssembly.Module.imports(module), [{ module: "env", name: "bp_shape", kind: "function" }]);
});

test("Node.js", () => {
  fs.writeFileSync(path.join(dir, "three.html"), "<h1>three</h1>");
  fs.writeFileSync(path.join(dir, "main.mjs"), `import puppeteer, { pdf } from "@pdfs/blood-pdf";
    import { files } from "@pdfs/blood-pdf/files";
    const other = await (await puppeteer.launch({ assets: files(".") })).newPage();
    await other.goto(new URL("three.html", import.meta.url));
    await other.pdf({ path: "three.pdf", tagged: false });
    await pdf("<h1>one</h1>", { path: "one.pdf", tagged: false });
    const page = await (await puppeteer.launch()).newPage();
    await page.setContent("<h1>two</h1>");
    await page.pdf({ path: "two.pdf", format: "A4", tagged: false });`);
  execFileSync(process.execPath, ["main.mjs"], { cwd: dir, stdio: "pipe" });
  for (const name of ["one", "two", "three"]) assert.equal(read(fs.readFileSync(path.join(dir, name + ".pdf"))).pages[0].text[0].s, name);
});

test("Node.js with the fonts", () => {
  fs.writeFileSync(path.join(dir, "fonts.mjs"), `import { pdf } from "@pdfs/blood-pdf";
    import { liberation } from "@pdfs/blood-pdf-fonts";
    await pdf("<p>Zażółć", { fonts: liberation, tagged: false, path: "fonts.pdf" });`);
  execFileSync(process.execPath, ["fonts.mjs"], { cwd: dir, stdio: "pipe" });
  assert.equal(read(fs.readFileSync(path.join(dir, "fonts.pdf"))).pages[0].text.map((t) => t.s).join(""), "Zażółć");
});

// The package's own file may be a script that starts the program, which would go on running when the script is killed.
const own = path.join(root, `node_modules/@cloudflare/workerd-${process.platform}-${process.arch === "x64" ? "64" : process.arch}/bin/workerd`);
const workerd = fs.existsSync(own) ? own : path.join(root, "node_modules/workerd/bin/workerd");
const runs = (() => {
  try {
    return /workerd/.test(execFileSync(workerd, ["--version"], { encoding: "utf8", stdio: "pipe" }));
  } catch {
    return false;
  }
})();

/** Runs the module `main` next to `files` of the folder js/ in workerd and hands `use` a function that sends it a document. */
async function serve(main, files, use) {
  fs.writeFileSync(path.join(home, "js/main.js"), main);
  const port = 20000 + Math.floor(Math.random() * 20000);
  const kind = (f) => (f.endsWith(".wasm") ? "wasm" : f.endsWith(".bin") ? "data" : "esModule");
  fs.writeFileSync(path.join(home, "js/config.capnp"), `using Workerd = import "/workerd/workerd.capnp";
    const config :Workerd.Config = (services = [(name = "main", worker = (compatibilityDate = "2025-09-01", modules = [
      ${["main.js", ...files].map((f) => `(name = "${f}", ${kind(f)} = embed "${f}")`)}]))],
      sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "main")]);`);
  const child = spawn(workerd, ["serve", path.join(home, "js/config.capnp")], { stdio: "ignore" });
  try {
    await use(async (body, headers = {}) => {
      for (let k = 0; ; k++) {
        try {
          return new Uint8Array(await (await fetch(`http://127.0.0.1:${port}/`, { method: "POST", body, headers })).arrayBuffer());
        } catch (e) {
          if (k > 300) throw e;
          await new Promise((r) => setTimeout(r, 20));
        }
      }
    });
  } finally {
    child.kill();
    await new Promise((r) => child.once("exit", r));
  }
}
const files = ["workerd.js", "workers.js", "engine.js", "post.js", "net.js", "woff2.js", "blood-pdf.wasm"];

for (const entry of ["workerd.js", "workers.js"]) {
  test(`workerd with ${entry}`, { skip: !runs && "workerd is not installed" }, () => {
    // Encryption, attachments and the loader work without nodejs_compat.
    const main = `import { init, pdf, PDFMemoryLimitError } from "./${entry}"; import wasm from "./blood-pdf.wasm"; import { net } from "./net.js";
      ${entry === "workers.js" ? "init(wasm);" : ""}
      const assets = net({ fetch: async () => new Response("p{margin:0}") });
      const more = { encryption: { userPassword: "" }, attachments: [{ name: "a.txt", data: "a" }], assets };
      export default { fetch: async (request) => {
        const lim = request.headers.get("x-limit");
        if (lim) {
          try { await pdf(await request.text(), { maxMemoryBytes: +lim, tagged: false }); return new Response("ok"); }
          catch (e) { return new Response(e instanceof PDFMemoryLimitError ? e.name + ":" + e.maxMemoryBytes : "other:" + e); }
        }
        return new Response(await pdf("<link rel=stylesheet href=https://example.com/a.css>" + await request.text(), { format: "A4", tagged: false, ...(request.headers.get("x-more") ? more : {}) }));
      } };`;
    return serve(main, files, async (ask) => {
      const answers = await Promise.all(["one", "two", "three"].map((t) => ask(`<p>${t}`)));
      assert.deepEqual(answers.map((b) => read(b).pages[0].text[0].s), ["one", "two", "three"]);
      // WOFF 2 is unpacked with the runtime's Brotli, without nodejs_compat.
      const font = woff2({ widths: { a: 500, b: 600 } }).toString("base64");
      const answer = await ask(`<style>@font-face{font-family:W;src:url(data:font/woff2;base64,${font})}</style><p style="font-family:W">ab`);
      assert.ok(objects(answer).slice(1).some((o) => /\/FontFile2/.test(o.dict)));
      const locked = Buffer.from(await ask("<p>four", { "x-more": "1" })).toString("latin1");
      assert.match(locked, /\/Encrypt \d+ 0 R/);
      assert.match(locked, /\/EmbeddedFile/);
      const limited = Buffer.from(await ask("<table>" + "<tr><td>a<td>b".repeat(8000) + "</table>", { "x-limit": "2097152" })).toString("utf8");
      assert.equal(limited, "PDFMemoryLimitError:2097152");
      assert.equal(read(await ask("<p>five")).pages[0].text[0].s, "five");
    });
  });
}

test("workerd with the fonts, all or one", { skip: !runs && "workerd is not installed" }, async () => {
  const from = path.join(dir, "node_modules/@pdfs/blood-pdf-fonts");
  fs.cpSync(from, path.join(home, "js/fonts"), { recursive: true });
  const all = fs.readdirSync(from).filter((f) => f.endsWith(".bin")).map((f) => "fonts/" + f);
  for (const [fonts, names] of [
    ['import { liberation as fonts } from "./fonts/workerd.js"', ["fonts/workerd.js", "fonts/list.js", ...all]],
    ['import sans from "./fonts/sans.bin"; const fonts = [{ family: "sans-serif", data: () => sans }]', ["fonts/sans.bin"]],
  ]) {
    const main = `import { pdf } from "./workerd.js"; ${fonts};
      export default { fetch: async (request) => new Response(await pdf(await request.text(), { fonts, tagged: false })) };`;
    await serve(main, [...files, ...names], async (ask) => {
      const bytes = await ask("<p style='font-family:Arial'>ł Ω я");
      assert.equal(read(bytes).pages[0].text.map((t) => t.s).join(""), "ł Ω я");
    });
  }
});

test("workerd with HarfBuzz", { skip: !runs && "workerd is not installed" }, async () => {
  fs.copyFileSync(path.join(root, "node_modules/harfbuzzjs/dist/harfbuzz.wasm"), path.join(home, "js/harfbuzz.wasm"));
  const main = `import { pdf } from "./workerd.js"; import harfbuzz from "./harfbuzz.wasm";
    export default { fetch: async (request) => new Response(await pdf(await request.text(), { harfbuzz, tagged: false })) };`;
  await serve(main, [...files, "harfbuzz.wasm"], async (ask) => {
    // The vowel is drawn before its letter. Both are one glyph in the PDF.
    const font = ttf({ widths: { "क": 700, "ि": 300 } }).toString("base64");
    const { text } = read(await ask(`<style>@font-face{font-family:D;src:url(data:font/ttf;base64,${font})}</style><p style="font:20px D">कि`)).pages[0];
    assert.deepEqual(text.map((t) => t.s), ["कि"]);
  });
});
