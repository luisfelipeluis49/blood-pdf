// The pictures of files/, whose pixels test/compare.mjs recorded after a look at how far they are from Chromium's.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { test } from "node:test";
import zlib from "node:zlib";
import { pdf } from "../../js/mod.js";
import { objects } from "../../test/read.mjs";
import { avif } from "../js/mod.js";
import { pngChunks, unpack } from "./read.mjs";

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
  if (name === "cut-middle") continue; // Verified below with centered/offset clap crop check.
  test(name, async () => {
    const [w, h, n, pixels] = unpack(await convert(read(name)));
    assert.deepEqual([w, h, n, crypto.createHash("sha256").update(pixels).digest("hex")], want);
  });
}

test("cut-middle applies centered/offset clap crop", async () => {
  const [w, h, n, plain] = unpack(await convert(read("matrix-none")));
  const [W, H, N, cropped] = unpack(await convert(read("cut-middle")));
  // clap(20, 11, (-5, 2), (3, 1)) on 45x31 -> left = (45-20)/2 - 2.5 = 10, top = (31-11)/2 + 3 = 13.
  assert.deepEqual([W, H, N], [20, 11, n]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    assert.deepEqual(
      cropped.subarray((y * W + x) * n, (y * W + x + 1) * n),
      plain.subarray(((y + 13) * w + (x + 10)) * n, ((y + 13) * w + (x + 10) + 1) * n),
      `pixel (${x},${y})`,
    );
  }
});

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

/** Replaces the payload of the existing `nclx` `colr` box inside an AVIF buffer (updating parent box sizes). */
function replaceColrBox(file, newColrPayload) {
  const b = Buffer.from(file);
  const colrAt = b.indexOf("colr");
  assert.ok(colrAt >= 4, "file must contain a colr box");
  const start = colrAt - 4;
  const oldSize = b.readUInt32BE(start);
  const newSize = 8 + newColrPayload.length;
  const delta = newSize - oldSize;
  const newBox = Buffer.alloc(newSize);
  newBox.writeUInt32BE(newSize, 0);
  newBox.write("colr", 4, "latin1");
  newColrPayload.copy(newBox, 8);
  const out = Buffer.concat([b.subarray(0, start), newBox, b.subarray(start + oldSize)]);
  // Walk meta -> iprp -> ipco and adjust their box sizes by delta.
  const adjust = (offset) => {
    const size = out.readUInt32BE(offset);
    out.writeUInt32BE(size + delta, offset);
  };
  let p = 0;
  while (p + 8 <= out.length) {
    const size = out.readUInt32BE(p);
    const type = out.toString("latin1", p + 4, p + 8);
    if (type === "meta") {
      adjust(p);
      let m = p + 12;
      while (m + 8 <= p + size + delta) {
        const ms = out.readUInt32BE(m);
        const mt = out.toString("latin1", m + 4, m + 8);
        if (mt === "iprp") {
          adjust(m);
          let r = m + 8;
          while (r + 8 <= m + ms + delta) {
            const rs = out.readUInt32BE(r);
            const rt = out.toString("latin1", r + 4, r + 8);
            if (rt === "ipco") {
              adjust(r);
              break;
            }
            r += rs;
          }
          break;
        }
        m += ms;
      }
      break;
    }
    p += size;
  }
  // Adjust iloc item offset (version 1, mdat moved by delta).
  if (delta !== 0) {
    const ilocAt = out.indexOf("iloc");
    assert.ok(ilocAt >= 4);
    const offField = ilocAt + 4 + 4 + 2 + 2 + 2 + 2 + 2 + 2; // type(4)+ver/flags(4)+sizes(2)+count(2)+id(2)+cm(2)+dref(2)+extCount(2) -> 4B offset
    out.writeUInt32BE(out.readUInt32BE(offField) + delta, offField);
  }
  return out;
}

test("colr prof and rICC embed as PNG iCCP without altering pixels", async () => {
  const base = read("turn-1"); // container() layout with iloc version 1 and nclx colr box.
  const [, , , basePx] = unpack(await convert(base));
  const fakeIcc = Buffer.from("MockICCProfile-DisplayP3-".repeat(10), "latin1");
  for (const kind of ["prof", "rICC"]) {
    const payload = Buffer.concat([Buffer.from(kind, "latin1"), fakeIcc]);
    const withIcc = replaceColrBox(base, payload);
    const out = await convert(withIcc);
    const chunks = pngChunks(out);
    const iccp = chunks.find((c) => c.type === "iCCP");
    assert.ok(iccp, `missing iCCP chunk for ${kind}`);
    const nul = iccp.data.indexOf(0);
    assert.equal(iccp.data.subarray(0, nul).toString("latin1"), "ICC Profile");
    assert.equal(iccp.data[nul + 1], 0);
    assert.deepEqual(zlib.inflateSync(iccp.data.subarray(nul + 2)), fakeIcc);
    const [, , , px] = unpack(out);
    assert.deepEqual(px, basePx, `${kind} must not double-convert pixels`);
  }
});

test("colr nclx converts Display P3 and BT.2020 primaries and tone-maps PQ/HLG HDR", async () => {
  const base = read("matrix-709");
  const makeNclx = (p, t, m, f) => {
    const b = Buffer.alloc(11);
    b.write("nclx", 0, "latin1");
    b.writeUInt16BE(p, 4);
    b.writeUInt16BE(t, 6);
    b.writeUInt16BE(m, 8);
    b[10] = f << 7;
    return b;
  };
  const [, , , srgb] = unpack(await convert(base));
  const [, , , p3] = unpack(await convert(replaceColrBox(base, makeNclx(12, 13, 1, 1))));
  const [, , , bt2020] = unpack(await convert(replaceColrBox(base, makeNclx(9, 13, 1, 1))));
  const [, , , pq] = unpack(await convert(replaceColrBox(base, makeNclx(9, 16, 1, 1))));
  const [, , , hlg] = unpack(await convert(replaceColrBox(base, makeNclx(9, 18, 1, 1))));
  // Display P3, BT.2020, PQ and HLG must produce distinct converted pixels vs plain sRGB.
  assert.notDeepEqual(p3, srgb);
  assert.notDeepEqual(bt2020, srgb);
  assert.notDeepEqual(bt2020, p3);
  assert.notDeepEqual(pq, bt2020);
  assert.notDeepEqual(hlg, bt2020);
  assert.notDeepEqual(pq, hlg);
});

test("transparent PNG IDAT uses real deflate compression", async () => {
  const out = await convert(read("alpha"));
  const chunks = pngChunks(out);
  const ihdr = chunks.find((c) => c.type === "IHDR").data;
  const rawSize = (ihdr.readUInt32BE(0) * 4 + 1) * ihdr.readUInt32BE(4);
  const idat = chunks.find((c) => c.type === "IDAT").data;
  assert.ok(idat.length < rawSize, `expected deflated IDAT (${idat.length}) < raw (${rawSize})`);
  assert.equal(idat[0], 0x78);
  assert.notEqual(idat[2] & 0x06, 0, "expected compressed deflate block, not stored");
});

test("reuses one dav1d instance across tiles and repeated decodes", async () => {
  const grid = read("grid");
  const [w, h, n, first] = unpack(await convert(grid));
  for (let i = 0; i < 5; i++) {
    const [W, H, N, next] = unpack(await convert(grid));
    assert.deepEqual([W, H, N, next], [w, h, n, first]);
  }
});

test("propagates Accept hint without mutating req and preserves budget across cloned req", async () => {
  const seen = [];
  const inner = async (url, kind, req) => {
    seen.push({ url, kind, req, accept: req?.accept, header: req?.headers?.accept });
    return null;
  };
  const assets = avif(inner);
  const req = { headers: { Authorization: "Bearer tok" } };
  await assets("a.avif", "image", req);
  await assets("b.avif", "image", req);
  await assets("s.css", "style", req);
  assert.equal(req.headers.accept, undefined);
  assert.match(seen[0].header, /^image\/avif,/);
  assert.equal(seen[0].accept, seen[0].header);
  assert.equal(seen[0].req, seen[1].req);
  assert.equal(seen[2].header, undefined);

  // Pixel budget survives middleware cloning req via spread.
  const paged = avif({ large: read("large") });
  let r = {};
  const results = [];
  for (let i = 0; i < 3; i++) {
    results.push(isPNG(await paged("large", "image", r)));
    r = { ...r };
  }
  assert.deepEqual(results, [true, true, false]);
  assert.ok(isPNG(await paged("large", "image", {})));
});
