import zlib from "node:zlib";

/** Width, height, channels and pixels of a PNG as `avif()` makes it. */
export function unpack(png) {
  const b = Buffer.from(png), w = b.readUInt32BE(16), h = b.readUInt32BE(20), n = { 0: 1, 2: 3, 6: 4 }[b[25]], wide = w * n;
  const raw = zlib.inflateSync(b.subarray(41, 41 + b.readUInt32BE(33)), { finishFlush: zlib.constants.Z_SYNC_FLUSH });
  if (raw.length !== (wide + 1) * h) throw new Error("rows");
  const out = Buffer.alloc(wide * h);
  for (let y = 0; y < h; y++) {
    const sub = raw[y * (wide + 1)];
    for (let i = 0; i < wide; i++) out[y * wide + i] = raw[y * (wide + 1) + 1 + i] + (sub && i >= n ? out[y * wide + i - n] : 0);
  }
  return [w, h, n, out];
}
