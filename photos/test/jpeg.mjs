// A plain reader for baseline JPEG files, which the tests compare with: nothing in it is shared with the package.
import assert from "node:assert/strict";

const ZIGZAG = [...Array(64).keys()].sort((a, b) => {
  const [p, q] = [(a >> 3) + (a & 7), (b >> 3) + (b & 7)];
  return p - q || (p % 2 ? (a >> 3) - (b >> 3) : (b >> 3) - (a >> 3));
});

/**
 * Size, components and segments of a file. Each component has its plane as `at(x, y)`, with `eighths` of the size of the file
 * by the textbook formula of an inverse DCT with that many points.
 */
export function readJPEG(b, eighths = 8) {
  const steps = [], codes = {}, segments = {}, parts = [];
  let width, height, at = 2;
  assert.equal(b.readUInt16BE(0), 0xffd8);
  for (;;) {
    const mark = b.readUInt16BE(at), size = b.readUInt16BE(at + 2), d = b.subarray(at + 4, at + 2 + size);
    assert.ok(mark >= 0xffc0 && d.length === size - 2, "no marker");
    at += 2 + size;
    segments[mark.toString(16)] = d;
    if (mark === 0xffdb) for (let i = 0; i < d.length; i += 65) steps[d[i]] = d.subarray(i + 1, i + 65);
    if (mark === 0xffc4) for (let i = 0; i < d.length; ) {
      const code = (codes[d[i]] = {});
      let k = i + 17, word = 0;
      for (let l = 1; l <= 16; l++, word *= 2) for (let n = d[i + l]; n; n--) code[word++ + (1 << l)] = d[k++];
      assert.ok(word <= 1 << 17, "too many codes");
      i = k;
    }
    if (mark === 0xffc0) {
      [height, width] = [d.readUInt16BE(1), d.readUInt16BE(3)];
      for (let i = 6; i < d.length; i += 3) parts.push({ id: d[i], h: d[i + 1] >> 4, v: d[i + 1] & 15, steps: steps[d[i + 2]], blocks: {}, last: 0 });
    }
    if (mark === 0xffda) {
      for (let i = 1; i < d.length - 3; i += 2) Object.assign(parts.find((p) => p.id === d[i]), { dc: codes[d[i + 1] >> 4], ac: codes[16 + (d[i + 1] & 15)] });
      break;
    }
  }
  let bits = 0, left = 0;
  const bit = () => {
    if (!left) {
      bits = b[at++];
      if (bits === 255) assert.equal(b[at++], 0, "a marker within the data");
      left = 8;
    }
    return (bits >> --left) & 1;
  };
  const number = (n) => {
    let v = 0;
    for (let k = 0; k < n; k++) v = v * 2 + bit();
    return n && v < 2 ** (n - 1) ? v - 2 ** n + 1 : v;
  };
  const symbol = (code) => {
    let v = 1;
    while (code[v] === undefined) { v = v * 2 + bit(); assert.ok(v < 1 << 17, "no such code"); }
    return code[v];
  };
  const [hm, vm] = [Math.max(...parts.map((p) => p.h)), Math.max(...parts.map((p) => p.v))];
  for (let y = 0; y < Math.ceil(height / 8 / vm); y++) for (let x = 0; x < Math.ceil(width / 8 / hm); x++) for (const p of parts) for (let j = 0; j < p.h * p.v; j++) {
    const c = Array(64).fill(0);
    c[0] = (p.last += number(symbol(p.dc))) * p.steps[0];
    for (let k = 1; k < 64; k++) {
      const s = symbol(p.ac);
      if (!s) break;
      k += s >> 4;
      if (s & 15) c[ZIGZAG[k]] = number(s & 15) * p.steps[k];
    }
    p.blocks[[x * p.h + (j % p.h), y * p.v + Math.floor(j / p.h)]] = c;
  }
  assert.equal(b.readUInt16BE(at), 0xffd9, "the data has another length");
  assert.equal(b.length, at + 2);

  const wave = (x, u) => (u ? Math.cos(((2 * x + 1) * u * Math.PI) / 2 / eighths) / 2 : Math.sqrt(1 / 8));
  for (const p of parts) p.at = (x, y) => {
    const c = p.blocks[[Math.floor(x / eighths), Math.floor(y / eighths)]];
    let sum = 128;
    for (let v = 0; v < eighths; v++) for (let u = 0; u < eighths; u++) sum += c[v * 8 + u] * wave(x % eighths, u) * wave(y % eighths, v);
    return Math.min(255, Math.max(0, sum));
  };
  return { width, height, parts, segments, hm, vm };
}
