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

/** Parses PNG chunks into `{ type, data }[]` and validates CRC32 when present. */
function pngChunks(png) {
  const b = Buffer.from(png);
  assert.deepEqual(b.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const chunks = [];
  let at = 8;
  while (at + 12 <= b.length) {
    const len = b.readUInt32BE(at);
    const type = b.toString("latin1", at + 4, at + 8);
    const data = b.subarray(at + 8, at + 8 + len);
    const crc = b.readUInt32BE(at + 8 + len);
    assert.equal(crc, zlib.crc32(b.subarray(at + 4, at + 8 + len)), `CRC mismatch on ${type}`);
    chunks.push({ type, data });
    at += 12 + len;
  }
  assert.equal(at, b.length);
  return chunks;
}

/** Width, height and RGBA of a PNG as `webp()` makes it. */
function unpack(png) {
  const chunks = pngChunks(png);
  const ihdr = chunks.find((c) => c.type === "IHDR").data;
  const w = ihdr.readUInt32BE(0), h = ihdr.readUInt32BE(4), n = ihdr[9] === 6 ? 4 : 3;
  const idat = Buffer.concat(chunks.filter((c) => c.type === "IDAT").map((c) => c.data));
  const raw = zlib.inflateSync(idat, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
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

/** Appends a RIFF chunk to a WebP buffer and updates the RIFF size header. */
function appendRiffChunk(webpBuf, tag, payload) {
  const pad = payload.length & 1 ? Buffer.from([0]) : Buffer.alloc(0);
  const head = Buffer.alloc(8);
  head.write(tag, 0, "latin1");
  head.writeUInt32LE(payload.length, 4);
  const out = Buffer.concat([Buffer.from(webpBuf), head, payload, pad]);
  out.writeUInt32LE(out.length - 8, 4);
  return out;
}

/** Builds a TIFF EXIF payload with orientation tag 0x0112. */
function makeExif(orientation, { little = false, prefix = true } = {}) {
  const tiff = Buffer.alloc(26);
  const w16 = (at, v) => little ? tiff.writeUInt16LE(v, at) : tiff.writeUInt16BE(v, at);
  const w32 = (at, v) => little ? tiff.writeUInt32LE(v, at) : tiff.writeUInt32BE(v, at);
  tiff.write(little ? "II" : "MM", 0, "latin1");
  w16(2, 42);
  w32(4, 8);
  w16(8, 1);
  w16(10, 0x0112);
  w16(12, 3);
  w32(14, 1);
  w16(18, orientation);
  return prefix ? Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]) : tiff;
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

test("EXIF orientation 1–8 rotates and flips decoded pixels", async () => {
  const src = read("lossy-alpha");
  const [w, h, base] = unpack(await webp({ a: src })("a", "image"));
  const expectedAt = (o, W, H, x, y) => {
    switch (o) {
      case 1: return [x, y];
      case 2: return [w - 1 - x, y];
      case 3: return [w - 1 - x, h - 1 - y];
      case 4: return [x, h - 1 - y];
      case 5: return [y, x];
      case 6: return [y, h - 1 - x];
      case 7: return [w - 1 - y, h - 1 - x];
      case 8: return [w - 1 - y, x];
    }
  };
  for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const withExif = appendRiffChunk(src, "EXIF", makeExif(orientation, { little: orientation % 2 === 0, prefix: orientation <= 4 }));
    const [W, H, out] = unpack(await webp({ a: withExif })("a", "image"));
    const swap = orientation >= 5;
    assert.deepEqual([W, H], swap ? [h, w] : [w, h], `size for orientation ${orientation}`);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const [sx, sy] = expectedAt(orientation, W, H, x, y);
      assert.deepEqual(
        out.subarray((y * W + x) * 4, (y * W + x + 1) * 4),
        base.subarray((sy * w + sx) * 4, (sy * w + sx + 1) * 4),
        `orientation ${orientation} pixel (${x},${y})`,
      );
    }
  }
});

test("ICCP chunk is embedded as a PNG iCCP chunk", async () => {
  const fakeIcc = Buffer.from("0123456789abcdefDisplayP3-mock-profile".repeat(12), "latin1");
  const withIcc = appendRiffChunk(read("lossless-photo-4"), "ICCP", fakeIcc);
  const out = await webp({ a: withIcc })("a", "image");
  const chunks = pngChunks(out);
  const iccp = chunks.find((c) => c.type === "iCCP");
  assert.ok(iccp, "missing iCCP chunk");
  assert.ok(chunks.indexOf(iccp) < chunks.findIndex((c) => c.type === "IDAT"), "iCCP must precede IDAT");
  const nul = iccp.data.indexOf(0);
  assert.equal(iccp.data.subarray(0, nul).toString("latin1"), "ICC Profile");
  assert.equal(iccp.data[nul + 1], 0, "compression method must be 0 (deflate)");
  assert.deepEqual(zlib.inflateSync(iccp.data.subarray(nul + 2)), fakeIcc);
  // Still embeds cleanly in a PDF.
  const bytes = await pdf('<img src="a.webp">', { assets: webp({ "a.webp": withIcc }), tagged: false });
  assert.equal(objects(bytes).filter((o) => /Subtype\/Image/.test(o?.dict)).length, 1);
});

test("transparent PNG IDAT uses real deflate compression", async () => {
  const file = read("lossy-alpha");
  const out = await webp({ a: file })("a", "image");
  const chunks = pngChunks(out);
  const ihdr = chunks.find((c) => c.type === "IHDR").data;
  const w = ihdr.readUInt32BE(0), h = ihdr.readUInt32BE(4);
  const rawSize = (w * 4 + 1) * h;
  const idat = chunks.find((c) => c.type === "IDAT").data;
  assert.ok(idat.length < rawSize, `expected deflated IDAT (${idat.length}) < raw (${rawSize})`);
  assert.equal(idat[0], 0x78);
  // First deflate block BTYPE (bits 1..2 of byte 2) must be compressed (01 fixed or 10 dynamic), never 00 stored.
  assert.notEqual(idat[2] & 0x06, 0, "expected compressed deflate block, not stored");
  // Flat transparent image compresses dramatically smaller than raw RGBA.
  const flat = Buffer.from("RIFF\x18\0\0\0WEBPVP8L\x0c\0\0\0/\0\0\0\0\x88\x88\x08\0\0\0\0", "latin1");
  flat.writeUInt32LE(127 | (127 << 14) | (1 << 28), 21);
  const flatOut = pngChunks(await webp({ a: flat })("a", "image")).find((c) => c.type === "IDAT").data;
  assert.ok(flatOut.length < ((128 * 4 + 1) * 128) * 0.05, `expected strong compression on flat alpha: ${flatOut.length}`);
});

test("what cannot be decoded stays as it is", async () => {
  const file = read("lossy-photo-75"), large = Buffer.from(file), empty = Buffer.from("RIFF\x04\0\0\0WEBP", "latin1");
  large.writeUInt32LE(0x3fff3fff, 26);
  for (const data of [file.subarray(0, 300), read("lossless-photo-4").subarray(0, 300), large, empty, Buffer.from("RIFF"), new Uint8Array(0)]) assert.equal(await webp({ a: data })("a", "image"), data);
  // The next one is fine again.
  assert.ok(isPNG(await webp({ a: file })("a", "image")));
});

test("propagates Accept hint without mutating req and preserves inner req identity", async () => {
  const seen = [];
  const inner = async (url, kind, req) => {
    seen.push({ url, kind, req, accept: req?.accept, header: req?.headers?.accept });
    return null;
  };
  const assets = webp(inner);
  const req = { headers: { Authorization: "Bearer tok" } };
  await assets("a.webp", "image", req);
  await assets("b.webp", "image", req);
  await assets("s.css", "style", req);
  assert.equal(req.headers.accept, undefined, "must not mutate caller req.headers");
  assert.match(seen[0].header, /^image\/webp,/);
  assert.equal(seen[0].accept, seen[0].header);
  assert.equal(seen[0].req, seen[1].req, "inner loader must receive stable req identity per render");
  assert.equal(seen[0].req.headers.Authorization, "Bearer tok");
  assert.equal(seen[2].header, undefined, "non-image requests should not get image/webp Accept");

  // Stacking on an existing Accept header prepends image/webp without duplicating.
  const req2 = { headers: { Accept: "image/avif,image/png,*/*;q=0.1" } };
  await assets("c.webp", "image", req2);
  assert.equal(seen[3].header, "image/webp,image/avif,image/png,*/*;q=0.1");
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

test("pixel budget survives middleware cloning req via spread", async () => {
  const file = Buffer.from("RIFF\x18\0\0\0WEBPVP8L\x0c\0\0\0/\0\0\0\0\x88\x88\x08\0\0\0\0", "latin1");
  file.writeUInt32LE(3161 | (3161 << 14), 21);
  const assets = webp({ a: file });
  let req = {};
  const seen = [];
  for (let k = 0; k < 5; k++) {
    seen.push(isPNG(await assets("a", "image", req)));
    req = { ...req };
  }
  assert.deepEqual(seen, [true, true, true, true, false]);
  assert.ok(isPNG(await assets("a", "image", {})));
});
