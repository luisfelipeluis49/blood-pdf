// The pictures of files/, whose pixels test/compare.mjs recorded after a look at how far they are from Chromium's.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { test } from "node:test";
import { pdf } from "../../js/mod.js";
import { objects } from "../../test/read.mjs";
import { avif } from "../js/mod.js";
import { unpack } from "./read.mjs";

const folder = new URL("files/", import.meta.url);
const read = (name) => fs.readFileSync(new URL(`${name}.avif`, folder));
const expected = JSON.parse(fs.readFileSync(new URL("expected.json", folder), "utf8"));
const convert = (data) => avif({ a: data })("a", "image");
const isPNG = (data) => data[0] === 0x89;
/** A copy of a file with something else instead of the first `a`, or the one that is `k` bytes after it. */
const changed = (file, a, k, bytes) => {
  const copy = Buffer.from(file), at = copy.indexOf(a);
  assert.ok(at > 0);
  copy.set(bytes, at + k);
  return copy;
};

test("every file has its picture", () => {
  assert.deepEqual(Object.keys(expected).sort(), fs.readdirSync(folder).filter((f) => f.endsWith(".avif")).map((f) => f.slice(0, -5)).sort());
});

for (const [name, want] of Object.entries(expected)) {
  test(name, async () => {
    const [w, h, n, pixels] = unpack(await convert(read(name)));
    assert.deepEqual([w, h, n, crypto.createHash("sha256").update(pixels).digest("hex")], want);
  });
}

test("pictures are turned and mirrored", async () => {
  const [w, h, n, plain] = unpack(await convert(read("matrix-none")));
  // Where the pixel (x, y) of the result was.
  for (const [name, wide, from] of [
    ["turn-1", h, (x, y) => [w - 1 - y, x]], ["turn-2", w, (x, y) => [w - 1 - x, h - 1 - y]], ["turn-3", h, (x, y) => [y, h - 1 - x]],
    ["mirror-0", w, (x, y) => [x, h - 1 - y]], ["mirror-1", w, (x, y) => [w - 1 - x, y]],
  ]) {
    const [W, H, , out] = unpack(await convert(read(name)));
    assert.deepEqual([name, W, H], [name, wide, w + h - wide]);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const [a, b] = from(x, y);
      assert.deepEqual(out.subarray((y * W + x) * n, (y * W + x + 1) * n), plain.subarray((b * w + a) * n, (b * w + a + 1) * n), `${name} ${x} ${y}`);
    }
  }
});

test("in a PDF", async () => {
  const seen = [];
  const files = { "a.avif": read("photo-420-full"), "b.avif": read("alpha"), "c.avif": read("photo-400-full"), "d.png": "text" };
  for (const assets of [files, new Map(Object.entries(files)), async (url) => files[url]]) {
    const bytes = await pdf('<img src="a.avif"><img src="b.avif"><img src="c.avif"><img src="d.png">', { assets: avif(assets), tagged: false, onWarning: (w) => seen.push(w.url) });
    const images = objects(bytes).filter((o) => /Subtype\/Image/.test(o?.dict));
    assert.equal(images.length, 4);
    assert.equal(images.filter((o) => /\/SMask/.test(o.dict)).length, 1);
    for (const o of images) assert.match(o.dict, /\/Width 45\/Height 31\//);
  }
  assert.deepEqual(seen, ["d.png", "d.png", "d.png"]);
});

test("what cannot be decoded stays as it is", async () => {
  const file = read("photo-444-full"), grid = read("grid");
  for (const data of [
    file.subarray(0, 300), Buffer.from("\0\0\0\x14ftypavif\0\0\0\0avif", "latin1"), Buffer.from("\0\0\0\x14ftyp"), new Uint8Array(0),
    // Too many pixels, more of them than there are, and an essential property that nobody knows.
    changed(file, "ispe", 8, [0, 0, 0x20, 0, 0, 0, 0x20, 0]), changed(file, "ispe", 11, [46]), changed(read("turn-1"), "irot", 0, Buffer.from("irox")),
    // The grid with its first tile only, or one column more.
    changed(grid, "dimg", 5, [0, 1]), changed(grid, Buffer.from([1, 1, 0, 100, 0, 90]), 1, [2]),
  ]) assert.equal(await convert(data), data);
  // The next one is fine again.
  assert.ok(isPNG(await convert(file)));
  assert.equal(await avif({})("a", "image"), null);
  assert.equal(await avif({ a: "text" })("a", "style"), "text");
});

test("the images of a document may have 40 million pixels together", async () => {
  // 4096 by 3904 pixels of one colour.
  const assets = avif({ large: read("large"), small: read("photo-444-full") }), page = {}, seen = [];
  for (const [url, req] of [["large", page], ["large", page], ["large", page], ["small", page], ["large", {}]]) seen.push(isPNG(await assets(url, "image", req)));
  assert.deepEqual(seen, [true, true, false, true, true]);
});
