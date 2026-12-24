// The loader of `@pdfs/blood-pdf/files`: what is below its directory, and nothing else, whatever a document asks for.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { setTimeout } from "node:timers";
import { pathToFileURL } from "node:url";
import { files } from "../js/files.js";
import { launch, pdf } from "../js/mod.js";
import { net } from "../js/net.js";
import { read } from "./read.mjs";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM/////w8AH+4F+7C4l8kAAAAASUVORK5CYII=", "base64");
const top = fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-files-"));
after(() => fs.rmSync(top, { recursive: true, force: true }));
const write = (name, data) => {
  fs.mkdirSync(path.dirname(path.join(top, name)), { recursive: true });
  fs.writeFileSync(path.join(top, name), data);
};
const dir = path.join(top, "app");
const url = (name) => pathToFileURL(path.join(top, name)).href;
write("app/invoice.html", "<title>Invoice</title><link rel=stylesheet href='css/s.css'><p>Invoice<img src=logo.png><img src='../secret.png'>");
write("app/css/s.css", "p{color:#00f}");
write("app/logo.png", PNG);
write("app/a b#c%41.txt", "odd");
write("app/..name", "dots");
write("secret.png", PNG);
write("secret.txt", "secret");
write("app-secret/x.txt", "secret");
const text = async (promise) => new TextDecoder().decode(await promise);
const blocked = (load, address, req = {}) => assert.rejects(Promise.race([load(address, "image", req), new Promise((_, no) => setTimeout(no, 3000, new Error("too slow")).unref())]), { code: "asset_blocked" }, address);

test("a page with its style sheet and images", async () => {
  const warnings = [];
  const browser = await launch({ assets: files(dir), onWarning: (w) => warnings.push(`${w.code} ${w.url}`) });
  const page = await browser.newPage();
  const response = await page.goto(url("app/invoice.html"), { waitUntil: "networkidle0" });
  assert.deepEqual([response.ok(), response.status(), response.url()], [true, 200, url("app/invoice.html")]);
  assert.match(await response.text(), /^<title>Invoice/);
  const [first] = read(await page.pdf({ tagged: false })).pages;
  assert.equal(first.text[0].fill, "0 0 1 rg");
  assert.equal(first.images.length, 1);
  assert.deepEqual(warnings, ["asset_blocked ../secret.png", "missing_image ../secret.png"]);
  // Without an address of its own, a document starts at the directory.
  await page.setContent("<img src=logo.png>");
  assert.equal(read(await page.pdf({ tagged: false })).pages[0].images.length, 1);
  assert.equal(read(await pdf("<img src=logo.png>", { assets: files(pathToFileURL(dir)), tagged: false })).pages[0].images.length, 1);
});

test("nothing reads files unless it is asked to", async () => {
  await assert.rejects((await (await launch()).newPage()).goto(url("app/invoice.html")), /files\(directory\)/);
  await assert.rejects((await (await launch({ assets: net() })).newPage()).goto(url("app/invoice.html")), { code: "asset_blocked" });
  await assert.rejects(files(path.join(top, "none"))("a.txt", "image"), { code: "ENOENT" });
});

test("no address leads out of the directory", async () => {
  const load = files(dir);
  assert.equal(await text(load("css/s.css", "stylesheet")), "p{color:#00f}");
  assert.equal(await text(load("css/../css/./s.css?v=1#x", "stylesheet")), "p{color:#00f}");
  assert.equal(await text(load(url("app/a b#c%41.txt"), "image")), "odd");
  assert.equal(await text(load("..name", "image")), "dots");
  const outside = ["../secret.txt", "../app-secret/x.txt", "%2e%2e/secret.txt", ".%2E/secret.txt", "%2e%2e%2fsecret.txt", "..%2fsecret.txt", "..%5csecret.txt", "..\\secret.txt",
    "css/../../secret.txt", "%252e%252e/secret.txt", "....//secret.txt", url("secret.txt"), url("app-secret/x.txt"), url("app") + "/../secret.txt", "/etc/passwd", "file:///etc/passwd", "file:/etc/passwd",
    "FILE:///etc/passwd", "file:etc/passwd", "file://localhost/etc/passwd", "css/s.css%00", "%00", "../secret.txt%00.css", "none.txt", "", ".", "css", "css/", url("app"),
    "file://host/share/x.txt", "//host/share/x.txt", "\\\\host\\share\\x.txt", "file:////host/share/x.txt", "file://127.0.0.1/etc/passwd",
    "C:\\Windows\\win.ini", "C:/Windows/win.ini", "file:///C:/Windows/win.ini", "file:///C|/Windows/win.ini", "file:C:\\Windows\\win.ini", "/dev/zero", "/proc/self/environ",
    "http://example.com/x.png", "https://127.0.0.1/", "ftp://example.com/x", "blob:null/1", "javascript:1"];
  for (const address of outside) {
    await blocked(load, address);
    await blocked(load, address, { base: url("app/css/s.css").replace("s.css", "") + "deep/../../" });
  }
  // Another machine isn't even asked: that would tell it who is asking.
  for (const address of ["file://host/share/x.txt", "//host/share/x.txt"]) await assert.rejects(load(address, "image", {}), /is not allowed$/);
  // A page from the web, or a <base> of its choice, changes nothing.
  for (const base of [url("secret.txt"), "file:///", "file:///etc/", "https://example.com/"]) for (const address of ["secret.txt", "passwd", "./x"]) await blocked(load, address, { base });
  // Whether a file exists elsewhere can't be told from the error.
  const message = (name) => load(url(name), "image").then(() => "", (e) => e.message.replace(url(name), ""));
  assert.equal(await message("secret.txt"), await message("no-such-file.txt"));
});

test("links in the file system are followed only within the directory", { skip: process.platform === "win32" }, async () => {
  const link = (to, name) => fs.symlinkSync(to, path.join(top, name));
  link(path.join(top, "secret.txt"), "app/out.txt");
  link("../secret.txt", "app/out2.txt");
  link(top, "app/up");
  link("out.txt", "app/twice.txt");
  link("loop.txt", "app/loop.txt");
  link("/dev/zero", "app/zero.png");
  link("css/s.css", "app/in.css");
  link(dir, "current");
  for (const load of [files(dir), files(path.join(top, "current"))]) {
    for (const name of ["out.txt", "out2.txt", "up/secret.txt", "up/app-secret/x.txt", "twice.txt", "loop.txt", "zero.png"]) await blocked(load, name);
    // The way into the directory may itself be a link, and so may a file that stays inside.
    for (const name of ["in.css", "up/app/in.css", url("app/in.css"), url("current/css/s.css")]) assert.equal(await text(load(name, "stylesheet")), "p{color:#00f}", name);
  }
  assert.equal(await text(files("/")(url("secret.txt"), "image")), "secret");
});

test("pipes and devices are not opened", { skip: process.platform === "win32" }, async () => {
  execFileSync("mkfifo", [path.join(dir, "pipe.png")]);
  await blocked(files(dir), "pipe.png");
  await blocked(files("/dev"), "zero");
  await blocked(files("/dev"), "stdin");
});

test("limits on size and number", async () => {
  const load = files(dir);
  // A file full of holes: 1 TB that takes no room.
  write("app/huge.png", "");
  fs.truncateSync(path.join(dir, "huge.png"), process.platform === "win32" ? 2 ** 24 : 2 ** 40);
  await assert.rejects(load("huge.png", "image"), { code: "asset_budget_exceeded" });
  write("app/11.bin", Buffer.alloc(11 << 20));
  write("app/9.bin", Buffer.alloc(9 << 20, 7));
  await assert.rejects(load("11.bin", "image"), { code: "asset_budget_exceeded" });
  assert.deepEqual(Buffer.from(await load("9.bin", "image", {})), Buffer.alloc(9 << 20, 7));
  assert.equal((await files(dir, { maxAssetBytes: 12 << 20 })("11.bin", "image")).length, 11 << 20);
  await assert.rejects(load("logo.png", "image", { security: { maxAssetBytes: 10 } }), { code: "asset_budget_exceeded" });
  // The same file under many names counts each time.
  const many = async (n, name) => {
    const req = {};
    for (let k = 0; k < n; k++) await load(`${name}?${k}`, "image", req);
  };
  await many(2, "9.bin");
  await assert.rejects(many(3, "9.bin"), { code: "asset_budget_exceeded" });
  await many(50, "logo.png");
  await assert.rejects(many(51, "logo.png"), { code: "asset_budget_exceeded" });
  // It isn't the network.
  assert.equal(await text(load("css/s.css", "stylesheet", { security: { allowNetwork: false } })), "p{color:#00f}");
});
