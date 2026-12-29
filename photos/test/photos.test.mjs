// Photos against the textbook formula, and against what libjpeg sees in them: test/make.py recorded that in files/expected.json.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { pdf } from "../../js/mod.js";
import { objects } from "../../test/read.mjs";
import { photos } from "../js/mod.js";
import { readJPEG } from "./jpeg.mjs";
import { load } from "./run.mjs";

const read = (name) => fs.readFileSync(new URL(`files/${name}.jpg`, import.meta.url));
const expected = JSON.parse(fs.readFileSync(new URL("files/expected.json", import.meta.url), "utf8"));
const shrink = load();
const names = ["gray", "444", "422", "420", "rgb", "cmyk", "1x1", "9x130", "quality-100"];

/** An Exif block with an orientation, in either byte order. */
function exif(turn, little) {
  const b = Buffer.alloc(32), put = (at, v, n) => (little ? b.writeUIntLE(v, at, n) : b.writeUIntBE(v, at, n));
  b.write(little ? "Exif\0\0II" : "Exif\0\0MM", "latin1");
  [[8, 42, 2], [10, 8, 4], [14, 1, 2], [16, 0x112, 2], [18, 3, 2], [20, 1, 4], [24, turn, 2]].forEach((v) => put(...v));
  return Buffer.concat([Buffer.from([0xff, 0xe1, 0, 34]), b]);
}
const withExif = (file, ...args) => Buffer.concat([file.subarray(0, 2), exif(...args), file.subarray(2)]);

/** The photo `row` as often below itself as it takes for `height` pixels. */
function tall(name, height) {
  const b = Buffer.from(read(name)), times = height / 16, out = [];
  let from = 0, at = 2;
  while (b.readUInt16BE(at) !== 0xffd9) {
    const mark = b.readUInt16BE(at);
    if (mark === 0xffc0 || mark === 0xffc2) b.writeUInt16BE(height, at + 5);
    at += 2 + b.readUInt16BE(at + 2);
    if (mark !== 0xffda) continue;
    out.push(b.subarray(from, at));
    // The parts between the markers that restart the codes.
    const parts = [];
    for (from = at; ; at++) {
      if (b[at] !== 0xff || b[at + 1] === 0) continue;
      parts.push(b.subarray(from, at));
      if ((b[at + 1] & 0xf8) !== 0xd0) break;
      from = at += 2;
    }
    for (let k = 0; k < times * parts.length; k++) {
      if (k) out.push(Buffer.from([0xff, 0xd0 + ((k - 1) % 8)]));
      out.push(parts[k % parts.length]);
    }
    from = at;
  }
  return Buffer.concat([...out, b.subarray(from)]);
}

for (const name of names) {
  test(name, () => {
    const file = read(name), before = readJPEG(file);
    for (const n of [8, 7, 4, 3, 1]) {
      const { small } = shrink(file, Math.ceil((before.width * n) / 8), 100, 20000);
      // The other ways to store the same coefficients give the same file.
      for (const way of ["-progressive", "-restart", "-progressive-restart"]) assert.ok(small.equals(shrink(read(name + way), Math.ceil((before.width * n) / 8), 100, 20000).small), way);
      const real = [...Array(8).keys()].map((k) => k + 1).filter((k) => Math.ceil((before.width * k) / 8) <= Math.ceil((before.width * n) / 8)).at(-1);
      const want = readJPEG(file, real), seen = readJPEG(small);
      assert.deepEqual([seen.width, seen.height], [Math.ceil((before.width * real) / 8), Math.ceil((before.height * real) / 8)]);
      assert.deepEqual(seen.parts.map((p) => [p.id, p.h, p.v]), want.parts.map((p) => (want.parts.length > 1 ? [p.id, p.h, p.v] : [p.id, 1, 1])));
      for (const [i, p] of seen.parts.entries()) {
        const old = want.parts[i];
        // What a component has of the picture ends here; after that its last samples go on.
        const [w, h] = [Math.ceil((Math.ceil((want.width * old.h) / want.hm) * real) / 8), Math.ceil((Math.ceil((want.height * old.v) / want.vm) * real) / 8)];
        for (let y = 0; y < Math.ceil((seen.height * p.v) / seen.vm); y++) for (let x = 0; x < Math.ceil((seen.width * p.h) / seen.hm); x++) {
          const [a, b] = [p.at(x, y), old.at(Math.min(x, w - 1), Math.min(y, h - 1))];
          assert.ok(Math.abs(a - b) < 3, `component ${i} at ${x}, ${y} of ${real} eighths: ${a}, not ${b}`);
        }
      }
    }
  });
}

test("colours are what libjpeg sees", () => {
  for (const [name, want] of Object.entries(expected)) {
    const { small } = shrink(read(name), 65535, 95, 20000), { width, height, parts, segments, hm, vm } = readJPEG(small);
    const seen = [];
    for (let y = 0; y < 3; y++) for (let x = 0; x < 5; x++) {
      const sum = parts.map(() => 0);
      let n = 0;
      for (let j = Math.floor((height * y) / 3); j < Math.floor((height * (y + 1)) / 3); j++) for (let i = Math.floor((width * x) / 5); i < Math.floor((width * (x + 1)) / 5); i++, n++) {
        const [a, b, c, k] = parts.map((p) => p.at(Math.floor((i * p.h) / hm), Math.floor((j * p.v) / vm)));
        // CMYK is stored the other way round.
        const color = k !== undefined ? [a, b, c, k].map((v) => 255 - v) : b === undefined ? [a] : segments.ffee?.[11] === 0 ? [a, b, c]
          : [a + 1.402 * (c - 128), a - 0.344136 * (b - 128) - 0.714136 * (c - 128), a + 1.772 * (b - 128)];
        color.forEach((v, q) => (sum[q] += Math.min(255, Math.max(0, v))));
      }
      seen.push(...sum.map((v) => v / n));
    }
    seen.forEach((v, k) => assert.ok(Math.abs(v - want[k]) < 4, `${name}: field ${k} is ${v}, not ${want[k]}`));
  }
});

test("photos that are shown turned stay so, and their width is the one on the page", () => {
  for (const little of [false, true]) for (const turn of [1, 3, 6, 8]) {
    const seen = readJPEG(shrink(withExif(read("9x130"), turn, little), 70, 75, 20000).small);
    assert.deepEqual([seen.width, seen.height], turn > 4 ? [5, 65] : [9, 130]);
    assert.equal(seen.segments.ffe1?.toString("hex"), turn > 1 ? exif(turn, false).subarray(4).toString("hex") : undefined);
  }
});

test("ten photos of 12 megapixels in a PDF below 5 MB", async () => {
  const assets = {}, seen = [];
  let before = 0;
  for (let k = 0; k < 10; k++) {
    // Half of them progressive, and each one another file.
    const file = tall(k % 2 ? "row-progressive" : "row", 3024);
    before += (assets[k + ".jpg"] = Buffer.concat([file, Buffer.from([k])])).length;
  }
  assert.ok(before > 25e6, `${before} bytes`);
  const bytes = await pdf(Object.keys(assets).map((k) => `<img src="${k}" style="width: 100%">`).join(""), { assets: photos(assets), tagged: false, onWarning: (w) => seen.push(w) });
  assert.deepEqual(seen, []);
  assert.ok(bytes.length < 5e6, `${bytes.length} bytes`);
  const images = objects(bytes).filter((o) => /Subtype\/Image/.test(o?.dict));
  assert.ok(images.length > 0);
  for (const o of images) assert.match(o.dict, /\/Width 1512\/Height 1134\//);
  // A Worker has 128 MB for this, the file and everything else.
  assert.ok(shrink(assets["0.jpg"], 1600, 75).memory < 20 << 20);
  assert.ok(shrink(assets["1.jpg"], 1600, 75).memory < 56 << 20);
});

test("in a PDF", async () => {
  const seen = [], files = { "a.jpg": read("cmyk"), "b.jpg": withExif(tall("row", 320), 6, true), "c.png": "text" };
  for (const assets of [files, new Map(Object.entries(files)), async (url) => files[url]]) {
    const bytes = await pdf('<img src="a.jpg"><img src="b.jpg" width="100"><img src="c.png">', { assets: photos(assets, { maxWidth: 200 }), tagged: false, onWarning: (w) => seen.push(w.url) });
    const images = objects(bytes).filter((o) => /Subtype\/Image/.test(o?.dict)).map((o) => /\/Width \d+\/Height \d+/.exec(o.dict)[0]).sort();
    assert.deepEqual(images, ["/Width 2520/Height 200", "/Width 45/Height 31"]);
  }
  assert.deepEqual(seen, ["c.png", "c.png", "c.png"]);
});

test("what cannot be made smaller stays as it is", async () => {
  const file = tall("row", 160), sof = file.indexOf(Buffer.from([0xff, 0xc0])), change = (at, v) => { const b = Buffer.from(file); b[at] = v; return b; };
  const same = async (data, options) => assert.equal(await photos({ a: data }, options)("a", "image"), data);
  const small = await photos({ a: file })("a", "image");
  assert.ok(small.length < file.length / 4);
  await same(small);
  // Cut, with arithmetic codes, without loss, with 12 bits, without a height; and other files.
  for (const data of [file.subarray(0, file.length / 2), change(sof + 1, 0xc9), change(sof + 1, 0xc3), change(sof + 4, 12), change(sof + 5, 0).fill(0, sof + 6, sof + 7), file.subarray(0, sof), Buffer.from([0xff, 0xd8]), new Uint8Array(0), "text", null]) await same(data);
  // The next one is fine again, also as an ArrayBuffer.
  assert.deepEqual(await photos({ a: new Uint8Array(file).buffer })("a", "image"), small);
  for (const options of [{ maxWidth: 0 }, { maxWidth: 1.5 }, { maxWidth: "9" }, { quality: 0 }, { quality: 101 }, { quality: NaN }]) assert.throws(() => photos({}, options), RangeError);
});

test("the photos of a document may have 500 million pixels together", async () => {
  // 16384 by 16384 gray pixels: two bits for each block, and all of them 0.
  const code = (kind) => [0xff, 0xc4, 0, 20, kind, 1, ...Array(15).fill(0), 0];
  const head = [0xff, 0xd8, 0xff, 0xdb, 0, 67, 0, ...Array(64).fill(1), 0xff, 0xc0, 0, 11, 8, 64, 0, 64, 0, 1, 1, 0x11, 0, ...code(0), ...code(16), 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0];
  const file = Buffer.concat([Buffer.from(head), Buffer.alloc(2 ** 20), Buffer.from([0xff, 0xd9])]), page = {}, assets = photos({ a: file });
  assert.notEqual(await assets("a", "image", page), file);
  assert.equal(await assets("a", "image", page), file);
  assert.notEqual(await assets("a", "image", {}), file);
});

test("a progressive file can't ask for endless work", () => {
  const file = tall("row-progressive", 3024), end = file.length - 2;
  // Its last scan, a few hundred times more.
  const last = file.lastIndexOf(Buffer.from([0xff, 0xda])), many = Buffer.concat([file.subarray(0, end), ...Array(300).fill(file.subarray(last, end)), file.subarray(end)]);
  const start = performance.now();
  assert.equal(shrink(many, 1600, 75).small, null);
  assert.ok(performance.now() - start < 20000);
});

/** Makes a JPEG segment with marker `0xffXX` and payload `body`. */
function seg(marker, body) {
  const len = Buffer.alloc(2);
  len.writeUInt16BE(body.length + 2, 0);
  return Buffer.concat([Buffer.from([0xff, marker]), len, body]);
}

/** Collects all marker segments before `SOS` as `[marker, payload][]`. */
function listSegments(data) {
  const buf = Buffer.from(data);
  const out = [];
  let at = 2;
  while (at + 4 <= buf.length && buf[at] === 0xff) {
    const marker = buf[at + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const len = buf.readUInt16BE(at + 2);
    out.push([marker, buf.subarray(at + 4, at + 2 + len)]);
    at += 2 + len;
  }
  return out;
}

test("preserves single and multi-chunk APP2 ICC_PROFILE segments by default", async () => {
  const base = tall("row", 320);
  const icc1 = Buffer.concat([Buffer.from("ICC_PROFILE\0\x01\x02", "latin1"), Buffer.from("DisplayP3-chunk-1-payload")]);
  const icc2 = Buffer.concat([Buffer.from("ICC_PROFILE\0\x02\x02", "latin1"), Buffer.from("DisplayP3-chunk-2-payload")]);
  const file = Buffer.concat([base.subarray(0, 2), seg(0xe2, icc1), seg(0xe2, icc2), base.subarray(2)]);
  const small = await photos({ a: file }, { maxWidth: 200 })("a", "image");
  assert.ok(small.length < file.length);
  const app2 = listSegments(small).filter(([m]) => m === 0xe2).map(([, p]) => p);
  assert.equal(app2.length, 2);
  assert.deepEqual(app2[0], icc1);
  assert.deepEqual(app2[1], icc2);
});

test("keepMetadata preserves EXIF, XMP, IPTC and COM without duplicating EXIF orientation", async () => {
  const base = tall("row", 320);
  const fullExif = Buffer.concat([exif(6, true).subarray(4), Buffer.from("CAMERA-EXTRA-BYTES", "latin1")]);
  const xmp = Buffer.from("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>", "latin1");
  const iptc = Buffer.from("Photoshop 3.0\0IPTC-DATA", "latin1");
  const com = Buffer.from("Copyright Test", "latin1");
  const icc = Buffer.concat([Buffer.from("ICC_PROFILE\0\x01\x01", "latin1"), Buffer.from("AdobeRGB")]);
  const file = Buffer.concat([
    base.subarray(0, 2),
    seg(0xe1, fullExif),
    seg(0xe1, xmp),
    seg(0xe2, icc),
    seg(0xed, iptc),
    seg(0xfe, com),
    base.subarray(2),
  ]);

  // Default strips non-ICC metadata and writes synthetic orientation-only EXIF.
  const stripped = listSegments(await photos({ a: file }, { maxWidth: 200 })("a", "image"));
  assert.equal(stripped.filter(([m]) => m === 0xe1).length, 1);
  assert.deepEqual(stripped.find(([m]) => m === 0xe1)[1], exif(6, false).subarray(4));
  assert.equal(stripped.filter(([m]) => m === 0xe2).length, 1);
  assert.equal(stripped.filter(([m]) => m === 0xed).length, 0);
  assert.equal(stripped.filter(([m]) => m === 0xfe).length, 0);

  // keepMetadata: true preserves original EXIF (no duplicate!), XMP, ICC, IPTC and COM.
  const kept = listSegments(await photos({ a: file }, { maxWidth: 200, keepMetadata: true })("a", "image"));
  const app1 = kept.filter(([m]) => m === 0xe1).map(([, p]) => p);
  assert.equal(app1.length, 2, "must not duplicate EXIF orientation segment");
  assert.deepEqual(app1[0], fullExif);
  assert.deepEqual(app1[1], xmp);
  assert.deepEqual(kept.find(([m]) => m === 0xe2)[1], icc);
  assert.deepEqual(kept.find(([m]) => m === 0xed)[1], iptc);
  assert.deepEqual(kept.find(([m]) => m === 0xfe)[1], com);
  assert.throws(() => photos({}, { keepMetadata: "yes" }), TypeError);
});

test("maxImageDpi downsamples JPEGs and combines cleanly with maxWidth", async () => {
  const widthOf = (data) => listSegments(data).find(([m]) => m === 0xc0)[1].readUInt16BE(3);
  const file = tall("row", 3024); // 4032x3024
  assert.equal(widthOf(file), 4032);

  // 72 dpi * 7.5 in = 540 px max -> 4032 * 1/8 = 504 px.
  const low = widthOf(await photos({ a: file }, { maxImageDpi: 72 })("a", "image"));
  assert.ok(low <= 540, `expected width <= 540, got ${low}`);

  // 150 dpi * 7.5 in = 1125 px max -> 4032 * 2/8 = 1008 px.
  const med = widthOf(await photos({ a: file }, { maxImageDpi: 150 })("a", "image"));
  assert.ok(med <= 1125 && med > low, `expected ${low} < ${med} <= 1125`);

  // 300 dpi * 7.5 in = 2250 px max -> 4032 * 4/8 = 2016 px (must NOT be clamped to default 1600!).
  const high = widthOf(await photos({ a: file }, { maxImageDpi: 300 })("a", "image"));
  assert.ok(high > 1600 && high <= 2250, `expected 1600 < ${high} <= 2250`);

  // Combining maxWidth and maxImageDpi uses the stricter limit.
  const both = widthOf(await photos({ a: file }, { maxWidth: 600, maxImageDpi: 300 })("a", "image"));
  assert.ok(both <= 600, `expected width <= 600, got ${both}`);

  for (const bad of [0, -150, NaN, Infinity, "150"]) assert.throws(() => photos({}, { maxImageDpi: bad }), RangeError);
});

test("photos pixel budget survives middleware cloning req via spread", async () => {
  const code = (kind) => [0xff, 0xc4, 0, 20, kind, 1, ...Array(15).fill(0), 0];
  const head = [0xff, 0xd8, 0xff, 0xdb, 0, 67, 0, ...Array(64).fill(1), 0xff, 0xc0, 0, 11, 8, 64, 0, 64, 0, 1, 1, 0x11, 0, ...code(0), ...code(16), 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0];
  const file = Buffer.concat([Buffer.from(head), Buffer.alloc(2 ** 20), Buffer.from([0xff, 0xd9])]);
  const assets = photos({ a: file });
  let req = {};
  assert.notEqual(await assets("a", "image", req), file);
  req = { ...req };
  assert.equal(await assets("a", "image", req), file);
  assert.notEqual(await assets("a", "image", {}), file);
});
