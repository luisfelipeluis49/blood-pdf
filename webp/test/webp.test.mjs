// The decoder against libwebp: what test/make.py recorded in files/expected.json.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { test } from "node:test";
import zlib from "node:zlib";
import { pdf } from "../../js/mod.js";
import { objects } from "../../test/read.mjs";
import { webp } from "../js/mod.js";

const read = (name) => fs.readFileSync(new URL(`files/${name}.webp`, import.meta.url));
const expected = JSON.parse(fs.readFileSync(new URL("files/expected.json", import.meta.url), "utf8"));
const isPNG = (data) => data[0] === 0x89;

const paeth = (a, b, c) => {
  const [p, q, r] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
  return p <= q && p <= r ? a : q <= r ? b : c;
};

/** Width, height and RGBA of a PNG as `webp()` makes it. */
function unpack(png) {
  const b = Buffer.from(png), w = b.readUInt32BE(16), h = b.readUInt32BE(20), n = b[25] === 6 ? 4 : 3;
  const raw = zlib.inflateSync(b.subarray(41, 41 + b.readUInt32BE(33)), { finishFlush: zlib.constants.Z_SYNC_FLUSH });
  assert.equal(raw.length, (w * n + 1) * h);
  const out = Buffer.alloc(w * h * 4, 255);
  let up = Buffer.alloc(w * n);
  for (let y = 0; y < h; y++) {
    const kind = raw[y * (w * n + 1)], row = raw.subarray(y * (w * n + 1) + 1, (y + 1) * (w * n + 1));
    for (let i = 0; i < w * n; i++) {
      const [a, c] = i < n ? [0, 0] : [row[i - n], up[i - n]];
      row[i] += [0, a, up[i], 0, paeth(a, up[i], c)][kind];
      out[(y * w + Math.floor(i / n)) * 4 + (i % n)] = row[i];
    }
    up = row;
  }
  for (let i = 0; i < out.length; i += 4) if (!out[i + 3]) out.fill(0, i, i + 4);
  return [w, h, out];
}

for (const [name, want] of Object.entries(expected)) {
  test(name, async () => {
    const [w, h, pixels] = unpack(await webp({ a: read(name) })("a", "image"));
    assert.deepEqual([w, h, crypto.createHash("sha256").update(pixels).digest("hex")], want);
  });
}

test("in a PDF", async () => {
  const seen = [];
  const files = { "a.webp": read("lossless-photo-4"), "b.webp": read("lossy-alpha"), "c.png": "text" };
  for (const assets of [files, new Map(Object.entries(files)), async (url) => files[url]]) {
    const bytes = await pdf('<img src="a.webp"><img src="b.webp"><img src="c.png">', { assets: webp(assets), tagged: false, onWarning: (w) => seen.push(w.url) });
    const images = objects(bytes).filter((o) => /Subtype\/Image/.test(o?.dict));
    assert.equal(images.length, 3);
    assert.equal(images.filter((o) => /\/SMask/.test(o.dict)).length, 1);
    for (const o of images) assert.match(o.dict, /\/Width 45\/Height 31\//);
  }
  assert.deepEqual(seen, ["c.png", "c.png", "c.png"]);
});

test("what cannot be decoded stays as it is", async () => {
  const file = read("lossy-photo-75"), large = Buffer.from(file), empty = Buffer.from("RIFF\x04\0\0\0WEBP", "latin1");
  large.writeUInt32LE(0x3fff3fff, 26);
  for (const data of [file.subarray(0, 300), read("lossless-photo-4").subarray(0, 300), large, empty, Buffer.from("RIFF"), new Uint8Array(0)]) assert.equal(await webp({ a: data })("a", "image"), data);
  // The next one is fine again.
  assert.ok(isPNG(await webp({ a: file })("a", "image")));
});

test("the images of a document may have 40 million pixels together", async () => {
  // 3162 by 3162 black pixels: no transforms, no cache, and five codes with a single symbol.
  const file = Buffer.from("RIFF\x18\0\0\0WEBPVP8L\x0c\0\0\0/\0\0\0\0\x88\x88\x08\0\0\0\0", "latin1"), page = {};
  file.writeUInt32LE(3161 | (3161 << 14), 21);
  const assets = webp({ a: file });
  const seen = [];
  for (let k = 0; k < 5; k++) seen.push(isPNG(await assets("a", "image", page)));
  assert.deepEqual(seen, [true, true, true, true, false]);
  assert.ok(isPNG(await assets("a", "image", {})));
});
