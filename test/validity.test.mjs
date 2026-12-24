// Lets poppler and Ghostscript read documents that use many features at once; skipped where they are not installed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pdf } from "../js/mod.js";
import { read } from "./read.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-"));
after(() => fs.rmSync(dir, { recursive: true }));
const has = (tool) => !spawnSync(tool, ["-v"]).error;
const poppler = !has("pdftotext") && "poppler is not installed";
const gs = !has("gs") && "Ghostscript is not installed";
const metadata = { creationDate: new Date(0) };

const run = (tool, ...args) => {
  const r = spawnSync(tool, args, { encoding: "utf8" });
  assert.equal(r.status, 0, tool + r.stdout + r.stderr);
  assert.equal(r.stderr, "", tool);
  return r.stdout;
};

const assets = {
  "a.svg": `<svg viewBox="0 0 40 40"><linearGradient id="g"><stop offset="1" stop-color="red"/><stop offset="1" stop-color="blue"/><stop offset="1" stop-color="#fff"/></linearGradient>
    <rect width="40" height="40" fill="url(#g)" opacity=".7"/><text x="3" y="20" font-size="9">(SVG) \\</text><path d="M1 1A5 9 30 0 1 20 20Z" fill="none" stroke="#080" stroke-dasharray="3 1"/></svg>`,
};
const html = `<title>Ünï (cödé) \\ “q” € 日本 😀</title><style>thead{background:linear-gradient(red,blue 100%,lime 100%)}.f{position:fixed;bottom:0;opacity:.5}</style>
  <h1 id=top>Title (1\\</h1><a href="#deep">inner</a> <a href="https://a.example/?q=(1)&x=é\\b c">outer</a><div class=f>fixed</div>
  <div style="transform:rotate(12deg);border:2px dashed red;border-radius:9px;opacity:.4">turned</div><img src=a.svg width=50>
  <div style="background:radial-gradient(circle,red 0,rgba(0,255,0,0) 0,blue 0);height:60px;box-shadow:0 3px 9px #0008">✓ → π</div>
  <table><thead><tr><th><a href="https://b.example/">Head</a><tbody>${"<tr><td>cell<td>1 000,00 €".repeat(90)}</table><h2 id=deep>Deep</h2>`;
const template = {
  displayHeaderFooter: true, margin: { top: 60, bottom: 60 },
  headerTemplate: "<a href='https://h.example/'>H (</a> <span class=title></span>",
  footerTemplate: "<span class=pageNumber></span>/<span class=totalPages></span> <img src=a.svg width=9><b style='opacity:.4'>o</b>",
};
const kinds = { plain: {}, all: { ...template, compress: true }, range: { ...template, pageRanges: "2" }, small: { ...template, width: 300, height: 200, scale: 0.6, compress: true } };

for (const [name, options] of Object.entries(kinds)) {
  test(`poppler and Ghostscript have nothing to say about: ${name}`, { skip: poppler || gs }, async () => {
    const out = await pdf(html, { tagged: false, printBackground: true, outline: true, assets, metadata: { ...metadata, author: "A)(\\", subject: "\r\n\t\u0000x", keywords: ["ключ", "b"] }, ...options });
    read(out);
    const file = path.join(dir, name + ".pdf");
    fs.writeFileSync(file, out);
    assert.equal(run("gs", "-q", "-dNOPAUSE", "-dBATCH", "-dPDFSTOPONERROR", "-dPDFSTOPONWARNING", "-sDEVICE=nullpage", file), "");
    run("pdftoppm", "-r", "20", file, path.join(dir, name));
    run("pdffonts", file);
    const info = run("pdfinfo", file);
    assert.match(info, /^Title: +Ünï \(cödé\) \\ “q” € 日本 😀$/m);
    assert.match(info, /^Author: +A\)\(\\$/m);
    assert.match(info, /^Keywords: +ключ,b$/m);
  });
}

test("poppler has nothing to say about things without a size", { skip: poppler }, async () => {
  const file = path.join(dir, "flat.pdf");
  const flat = ["transform:scale(0)", "transform:scaleX(0)", "transform:scale(.0001)", "font-size:0", "font-size:0;transform:rotate(5deg)", "zoom:0"].map((s) => `<div style="${s}">hidden <b>text</b></div>`).join("");
  const out = await pdf(`${flat}<svg width=50 height=50><g transform="scale(0)"><rect width=9 height=9 /></g><g transform="scale(1 0)"><text>s</text></g></svg><p>seen`, { tagged: false, metadata });
  fs.writeFileSync(file, out);
  run("pdftocairo", "-svg", file, path.join(dir, "flat.svg"));
  assert.ok(read(out).pages[0].text.some((t) => t.s === "seen"));
});

test("repeated table heads show on very large pages", { skip: poppler }, async () => {
  const file = path.join(dir, "large.pdf");
  const table = (left) => `<table style="margin-left:${left}px"><thead><tr><th style="background:red;width:500px;height:500px"><tbody>${"<tr><td><div style='height:4000px'>x</div>".repeat(9)}</table>`;
  for (const [left, width, height] of [[8000, 9000, 9000], [0, 900, 15000]]) {
    fs.writeFileSync(file, await pdf(table(left), { tagged: false, width, height, printBackground: true, metadata }));
    run("pdftoppm", "-r", "4", "-f", "2", "-l", "2", "-singlefile", file, path.join(dir, "large"));
    const pixels = fs.readFileSync(path.join(dir, "large.ppm"));
    let red = 0;
    const start = /^P6\s+\d+\s+\d+\s+255\s/.exec(pixels.toString("latin1", 0, 40))[0].length;
    for (let i = start; i + 2 < pixels.length; i += 3) if (pixels[i] > 200 && pixels[i + 1] < 50 && pixels[i + 2] < 50) red++;
    assert.ok(red > 200, `${red} red pixels at ${left} on ${width} x ${height}`);
  }
});

test("text comes out of the PDF as it went in", { skip: poppler }, async () => {
  const lines = ["“double” ‘single’ „low“ «g» ‹s›", "en – em — hyphen-minus -", "• bullet … dots † ‡ ‰", "fi fl ffi office flow", "ÀÉÎÕÜ àéîõü ñ ç ß ø Š š Ž ž Œ œ ¿ ¡", "(a) \\ [b] {c} <d> & \"e\" 'f' ~ ^ |", "10 € 5 £ ½ © ® ™ °"];
  for (const compress of [false, true]) {
    const file = path.join(dir, "text.pdf");
    fs.writeFileSync(file, await pdf(lines.map((l) => `<p>${l.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`).join(""), { tagged: false, compress, metadata }));
    assert.deepEqual(run("pdftotext", "-layout", file, "-").split(/[\n\f]+/).filter(Boolean), lines);
  }
});

test("colour stops at the same place or outside of the box make a valid gradient", async () => {
  const many = Array.from({ length: 1500 }, (_, i) => `rgb(${i % 256},0,0) ${i / 15}%`).join();
  for (const stops of ["red 100%,blue 100%,lime 100%,red 100%", "red,blue 100%,lime 100%", "red 0,blue 0,lime 0,red 0", "red 200%,blue 300%,red 400%", "red -9%,blue -8%,red -7%", "red,blue 99.99%,lime 99.999%,red", many]) {
    const out = Buffer.from(await pdf(`<div style="height:50px;background:linear-gradient(${stops})">`, { tagged: false, printBackground: true, metadata, compress: false })).toString("latin1");
    const bounds = /\/Bounds\[([^\]]*)/.exec(out)[1].trim().split(" ").map(Number);
    assert.ok(bounds.every((b, i) => b > (bounds[i - 1] ?? 0) && b < 1), `${stops.slice(0, 50)}: ${bounds.slice(-5)}`);
  }
});
