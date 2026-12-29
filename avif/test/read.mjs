import zlib from "node:zlib";

/** Parses PNG chunks into `{ type, data }[]` and validates CRC32. */
export function pngChunks(png) {
  const b = Buffer.from(png);
  if (b.length < 33 || !b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) throw new Error("not png");
  const chunks = [];
  let at = 8;
  while (at + 12 <= b.length) {
    const len = b.readUInt32BE(at);
    const type = b.toString("latin1", at + 4, at + 8);
    const data = b.subarray(at + 8, at + 8 + len);
    const crc = b.readUInt32BE(at + 8 + len);
    if (crc !== zlib.crc32(b.subarray(at + 4, at + 8 + len))) throw new Error(`crc mismatch on ${type}`);
    chunks.push({ type, data });
    at += 12 + len;
  }
  if (at !== b.length) throw new Error("trailing bytes");
  return chunks;
}

/** Width, height, channels and pixels of a PNG as `avif()` makes it. */
export function unpack(png) {
  const chunks = pngChunks(png);
  const ihdr = chunks.find((c) => c.type === "IHDR").data;
  const w = ihdr.readUInt32BE(0), h = ihdr.readUInt32BE(4), n = { 0: 1, 2: 3, 6: 4 }[ihdr[9]], wide = w * n;
  const idat = Buffer.concat(chunks.filter((c) => c.type === "IDAT").map((c) => c.data));
  const raw = zlib.inflateSync(idat, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
  if (raw.length !== (wide + 1) * h) throw new Error("rows");
  const out = Buffer.alloc(wide * h);
  for (let y = 0; y < h; y++) {
    const sub = raw[y * (wide + 1)];
    for (let i = 0; i < wide; i++) out[y * wide + i] = raw[y * (wide + 1) + 1 + i] + (sub && i >= n ? out[y * wide + i - n] : 0);
  }
  return [w, h, n, out];
}
