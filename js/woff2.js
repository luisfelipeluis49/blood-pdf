// WOFF 2 fonts made bare again with the runtime's Brotli decoder. Loaded only when such a font turns up.
import { builtin } from "./engine.js";

const TAGS = "cmapheadhheahmtxmaxpnameOS/2postcvt fpgmglyflocaprepCFF VORGEBDTEBLCgasphdmxkernLTSHPCLTVDMXvheavmtxBASEGDEFGPOSGSUBEBSCJSTFMATHCBDTCBLCCOLRCPALSVG sbixacntavarbdatblocbslncvarfdscfeatfmtxfvargvarhstyjustlcarmortmorxopbdproptrakZapfSilfGlatGlocFeatSill";
const fail = (why = "damaged") => { throw new Error(why); };
const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** At most `total` bytes from Brotli data `data`. */
async function brotli(data, total) {
  let stream;
  try {
    stream = new DecompressionStream("brotli");
  } catch {
    const zlib = globalThis.process && (await builtin("node:zlib").catch(() => null));
    return zlib?.brotliDecompressSync ? zlib.brotliDecompressSync(data, { maxOutputLength: total || 1 }) : fail("this runtime has no Brotli decoder, which WOFF 2 needs");
  }
  const out = new Uint8Array(total);
  const reader = new Response(data).body.pipeThrough(stream).getReader();
  let at = 0;
  for (let part; !(part = await reader.read()).done; at += part.value.length) {
    if (at + part.value.length > total) reader.cancel().catch(() => {}), fail();
    out.set(part.value, at);
  }
  return out.subarray(0, at);
}

/**
 * The TrueType or CFF font (or bare `ttcf` font collection when `index` is omitted) in WOFF 2 file `f`;
 * throws when it is damaged or not supported.
 * `budget.left` is how many bytes all fonts of a document may still unpack to.
 */
export async function unwoff2(f, budget, index) {
  if (f.length < 48) fail();
  const v = view(f);
  const flavor = v.getUint32(4);
  const isCollection = flavor === 0x74746366;
  const n = v.getUint16(12);
  let p = 48;
  const u8 = () => (p < f.length ? f[p++] : fail());
  const u32 = () => (p + 4 <= f.length ? ((p += 4), v.getUint32(p - 4)) : fail());
  const base128 = (x = 0) => {
    for (let b = 128; b & 128; x = x * 128 + (b & 127)) b = x > 0xffffff || p >= f.length ? fail() : f[p++];
    return x;
  };
  const u255 = (c = u8()) => (c === 253 ? (u8() << 8) | u8() : c === 255 ? 253 + u8() : c === 254 ? 506 + u8() : c);
  const tables = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const k = u8();
    const tag = (k & 63) < 63 ? TAGS.substr((k & 63) * 4, 4) : String.fromCharCode(u8(), u8(), u8(), u8());
    const size = base128();
    // For these two the null transform is 3, for the others 0.
    const changed = /glyf|loca/.test(tag) ? k >> 6 !== 3 : k >> 6 !== 0;
    const t = { tag, changed, n: changed ? base128() : size, data: null, rebuilt: false };
    tables.push(t);
    total += t.n;
  }
  const faces = [];
  if (isCollection) {
    u32(); // collection version (0x00010000 or 0x00020000)
    const numFonts = u255();
    if (!numFonts || numFonts > 64) fail("invalid font collection");
    for (let i = 0; i < numFonts; i++) {
      const ftables = u255();
      const ff = u32();
      if (!ftables || ftables > n) fail("invalid font collection");
      const indices = [];
      for (let j = 0; j < ftables; j++) {
        const idx = u255();
        if (idx >= n) fail("invalid font collection");
        indices.push(idx);
      }
      faces.push({ flavor: ff, indices });
    }
  } else {
    faces.push({ flavor, indices: tables.map((_, i) => i) });
  }
  if (total > budget.left) fail("it is too large");
  budget.left -= total;
  const compLen = v.getUint32(20);
  if (p + compLen > f.length) fail();
  const data = await brotli(f.subarray(p, p + compLen), total);
  if (data.length !== total) fail();
  let at = 0;
  for (const t of tables) t.data = data.subarray(at, (at += t.n));
  for (const face of faces) {
    const by = {};
    for (const idx of face.indices) by[tables[idx].tag] = tables[idx];
    if (by.glyf?.changed && !by.glyf.rebuilt) {
      if (!by.loca) fail();
      glyf(by, budget);
      by.glyf.rebuilt = by.loca.rebuilt = true;
    }
    if (by.hmtx?.changed && !by.hmtx.rebuilt) {
      if (!by.hhea || !by.maxp || !by.glyf || !by.loca) fail();
      hmtx(by, budget);
      by.hmtx.rebuilt = true;
    }
  }
  const emitFace = (face) => {
    const list = face.indices.map((i) => tables[i]);
    let off = 12 + list.length * 16;
    const totalOut = list.reduce((a, t) => a + ((t.data.length + 3) & ~3), off);
    if (totalOut > (64 << 20)) fail("it is too large");
    const out = new Uint8Array(totalOut);
    const o = view(out);
    o.setUint32(0, face.flavor);
    o.setUint16(4, list.length);
    list.sort((a, b) => (a.tag < b.tag ? -1 : 1)).forEach((t, i) => {
      for (let c = 0; c < 4; c++) out[12 + i * 16 + c] = t.tag.charCodeAt(c);
      o.setUint32(20 + i * 16, off);
      o.setUint32(24 + i * 16, t.data.length);
      out.set(t.data, off);
      off += (t.data.length + 3) & ~3;
    });
    return out;
  };
  if (!isCollection) return emitFace(faces[0]);
  if (index != null) {
    if (!Number.isInteger(index) || index < 0 || index >= faces.length) fail("font collection index out of range");
    return emitFace(faces[index]);
  }
  // Emit a bare OpenType `ttcf` v1 collection sharing unpacked table payloads across faces.
  const dirOffsets = [];
  let off = 12 + faces.length * 4;
  for (const face of faces) {
    dirOffsets.push(off);
    off += 12 + face.indices.length * 16;
  }
  const tableOffsets = new Array(tables.length);
  const used = new Set(faces.flatMap((face) => face.indices));
  for (let i = 0; i < tables.length; i++) {
    if (!used.has(i)) continue;
    tableOffsets[i] = off;
    off += (tables[i].data.length + 3) & ~3;
  }
  if (off > (64 << 20)) fail("it is too large");
  const out = new Uint8Array(off);
  const o = view(out);
  o.setUint32(0, 0x74746366);
  o.setUint32(4, 0x00010000);
  o.setUint32(8, faces.length);
  faces.forEach((face, fi) => {
    const dir = dirOffsets[fi];
    o.setUint32(12 + fi * 4, dir);
    o.setUint32(dir, face.flavor);
    o.setUint16(dir + 4, face.indices.length);
    const sorted = [...face.indices].sort((a, b) => (tables[a].tag < tables[b].tag ? -1 : 1));
    sorted.forEach((ti, i) => {
      const t = tables[ti];
      const rec = dir + 12 + i * 16;
      for (let c = 0; c < 4; c++) out[rec + c] = t.tag.charCodeAt(c);
      o.setUint32(rec + 8, tableOffsets[ti]);
      o.setUint32(rec + 12, t.data.length);
    });
  });
  for (const i of used) out.set(tables[i].data, tableOffsets[i]);
  return out;
}

/** Puts the seven streams of a transformed `glyf` table together again, and makes a long `loca`. */
function glyf(by, budget) {
  const d = by.glyf.data;
  const v = view(d);
  const count = v.getUint16(4);
  let at = 36;
  const [contours, points, flag, glyph, comp, box, ins] = [8, 12, 16, 20, 24, 28, 32].map((o) => ({ p: at, end: (at += v.getUint32(o)) }));
  const u8 = (s) => (s.p < s.end && at <= d.length ? d[s.p++] : fail());
  const u16 = (s) => (u8(s) << 8) | u8(s);
  const u255 = (s, c = u8(s)) => (c === 253 ? u16(s) : c === 255 ? 253 + u8(s) : c === 254 ? 506 + u8(s) : c);
  const bits = box.p;
  box.p += ((count + 31) >> 5) << 2;
  const locaLen = count * 4 + 4;
  if (locaLen > budget.left) fail("it is too large");
  budget.left -= locaLen;
  const init = Math.min(65536, budget.left);
  if (init < 1) fail("it is too large");
  budget.left -= init;
  let out = new Uint8Array(init);
  let size = 0;
  const put = (x) => {
    if (size === out.length) {
      const more = Math.min(size, budget.left);
      if (more < 1) fail("it is too large");
      budget.left -= more;
      const old = out;
      (out = new Uint8Array(size + more)).set(old);
    }
    out[size++] = x;
  };
  const word = (x) => (put((x >> 8) & 255), put(x & 255));
  const copy = (s, n) => { while (n--) put(u8(s)); };
  const loca = new Uint8Array(locaLen);
  const l = view(loca);
  for (let g = 0; g <= count; g++) {
    l.setUint32(g * 4, size);
    const k = g < count ? (u16(contours) << 16) >> 16 : 0;
    if (!k) continue;
    const boxed = d[bits + (g >> 3)] & (128 >> (g & 7));
    word(k);
    if (k < 0) {
      if (!boxed) fail();
      copy(box, 8);
      let f, more = 0;
      do {
        word((f = u16(comp)));
        copy(comp, 2 + (f & 1 ? 4 : 2) + (f & 8 ? 2 : f & 64 ? 4 : f & 128 ? 8 : 0));
        more |= f & 256;
      } while (f & 32);
      if (more) copy(ins, (word((f = u255(glyph))), f));
    } else {
      const ends = [];
      let n = 0;
      for (let c = 0; c < k; c++) ends.push((n += u255(points)) - 1);
      if (n > 65535) fail();
      // Flags, then x and y in their shortest TrueType form.
      const flags = [], xs = [], ys = [];
      let x = 0, y = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      const sign = (bit, m) => (bit & 1 ? m : -m);
      const add = (list, dv, short, same) =>
        !dv ? same : dv > -256 && dv < 256 ? (list.push(Math.abs(dv)), short | (dv > 0 ? same : 0)) : (list.push((dv >> 8) & 255, dv & 255), 0);
      for (let i = 0; i < n; i++) {
        const f = u8(flag) & 127;
        let dx = 0, dy = 0, a, c, e = f - 20;
        if (f < 10) dy = sign(f, ((f & 14) << 7) + u8(glyph));
        else if (f < 20) dx = sign(f, (((f - 10) & 14) << 7) + u8(glyph));
        else if (f < 84) c = u8(glyph), dx = sign(f, 1 + (e & 48) + (c >> 4)), dy = sign(f >> 1, 1 + ((e & 12) << 2) + (c & 15));
        else if (f < 120) e = f - 84, dx = sign(f, 1 + (((e / 12) | 0) << 8) + u8(glyph)), dy = sign(f >> 1, 1 + (((e % 12) >> 2) << 8) + u8(glyph));
        else if (f < 124) a = u8(glyph), c = u8(glyph), dx = sign(f, (a << 4) + (c >> 4)), dy = sign(f >> 1, ((c & 15) << 8) + u8(glyph));
        else dx = sign(f, u16(glyph)), dy = sign(f >> 1, u16(glyph));
        x0 = Math.min(x0, (x += dx)), x1 = Math.max(x1, x), y0 = Math.min(y0, (y += dy)), y1 = Math.max(y1, y);
        flags.push(((d[flag.p - 1] >> 7) ^ 1) | add(xs, dx, 2, 16) | add(ys, dy, 4, 32));
      }
      if (boxed) copy(box, 8);
      else for (const c of n ? [x0, y0, x1, y1] : [0, 0, 0, 0]) word(c);
      for (const e of ends) word(e);
      copy(ins, (word((n = u255(glyph))), n));
      for (const b of flags) put(b);
      for (const b of xs) put(b);
      for (const b of ys) put(b);
    }
    while (size & 3) put(0);
  }
  budget.left += out.length - size;
  by.glyf.data = out.subarray(0, size);
  by.loca.data = loca;
  // The new `loca` is long.
  if (by.head?.data.length > 51) by.head.data.set([0, 1], 50);
}

/** Writes the side bearings that a transformed `hmtx` table left out: those of the outlines. */
function hmtx({ hmtx, hhea, maxp, glyf, loca }, budget) {
  const h = hmtx.data;
  const metrics = view(hhea.data).getUint16(34);
  const count = view(maxp.data).getUint16(4);
  const l = view(loca.data);
  if (!glyf.changed || metrics < 1 || metrics > count || l.byteLength < count * 4 + 4) fail();
  const need = count * 2 + metrics * 2;
  if (need > budget.left) fail("it is too large");
  budget.left -= need;
  const out = new Uint8Array(need);
  let p = 1;
  const next = () => (p + 2 > h.length ? fail() : (h[p++] << 8) | h[p++]);
  for (let g = 0; g < metrics; g++) view(out).setUint16(g * 4, next());
  for (let g = 0; g < count; g++) {
    const a = l.getUint32(g * 4);
    const x = h[0] & (g < metrics ? 1 : 2) ? (a < l.getUint32(g * 4 + 4) ? view(glyf.data).getUint16(a + 2) : 0) : next();
    view(out).setUint16(g < metrics ? g * 4 + 2 : metrics * 2 + g * 2, x);
  }
  hmtx.data = out;
}
