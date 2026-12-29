// Work on the finished PDF, loaded only when an option asks for it: attachments, PDF/A, PDF/UA, PDF 2.0, ObjStm/XRef,
// navigation, metadata, AcroForm widgets, AES-256 encryption and digital signatures.

import { builtin, bytesOf as bytes, wrong } from "./engine.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: false });
const latin1 = (b) => {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
  return s;
};
const bin = (s) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
};
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s) => Uint8Array.from((s.replace(/\s/g, "") + (s.length & 1 ? "0" : "")).match(/../g) ?? [], (h) => parseInt(h, 16));
const concat = (list) => {
  const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of list) out.set(b, (at += b.length) - b.length);
  return out;
};
const text = (s) => {
  let h = "<FEFF";
  for (let i = 0; i < (s = String(s)).length; i++) h += s.charCodeAt(i).toString(16).padStart(4, "0");
  return h + ">";
};
const pdfStr = (s) => {
  s = String(s);
  return /^[ -~]*$/.test(s) ? "(" + s.replace(/[()\\]/g, "\\$&") + ")" : text(s);
};
const pdfName = (s) => String(s).replace(/[^\w.+-]/g, (c) => "#" + c.charCodeAt(0).toString(16).padStart(2, "0"));
const fmtNum = (n) => (Number.isInteger(n) ? String(n) : Number(n.toFixed(3)).toString());
const formatPdfDate = (d) => {
  if (typeof d === "string" && /^D:\d{14}/.test(d)) return d;
  const date = d instanceof Date ? d : new Date(d);
  if (isNaN(date)) throw wrong("invalid date");
  return "D:" + date.toISOString().replace(/\..*|[-:T]/g, "") + "Z";
};

let wc;
const ensureCrypto = async () => {
  if (!wc) {
    wc = globalThis.crypto ?? (globalThis.process?.versions?.node && (await builtin("node:crypto")).webcrypto);
    if (!wc) throw wrong("this runtime has no Web Crypto API", Error);
  }
  return wc;
};
const random = (n) => wc.getRandomValues(new Uint8Array(n));
const subtle = () => wc.subtle;

// ── zlib / PNG predictor helpers (Web Streams API, works in Node, Deno, Bun, Workers & browsers)

async function pipeStream(data, Stream) {
  const s = new Stream("deflate");
  const w = s.writable.getWriter();
  w.write(data);
  w.close();
  return new Uint8Array(await new Response(s.readable).arrayBuffer());
}
const inflate = (data) => pipeStream(data, DecompressionStream);
const deflate = (data) => pipeStream(data, CompressionStream);

function unpredict(data, predictor, cols) {
  if (!predictor || predictor <= 1) return data;
  if (predictor < 10 || predictor > 15) throw wrong(`unsupported predictor ${predictor}`, Error);
  const stride = cols + 1;
  if (data.length % stride !== 0) throw wrong("incomplete predictor row", Error);
  const rows = data.length / stride;
  const out = new Uint8Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const f = data[r * stride], src = r * stride + 1, dst = r * cols;
    for (let k = 0; k < cols; k++) {
      const x = data[src + k];
      const a = k ? out[dst + k - 1] : 0;
      const b = r ? out[dst - cols + k] : 0;
      const c = r && k ? out[dst - cols + k - 1] : 0;
      let v = x;
      if (f === 1) v = x + a;
      else if (f === 2) v = x + b;
      else if (f === 3) v = x + ((a + b) >> 1);
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[dst + k] = v & 255;
    }
  }
  return out;
}

// ── balanced PDF dictionary helpers

/** Finds `[valStart, valEnd]` of a top-level `/Key` inside a `<<...>>` dictionary, or `null`. */
function findEntry(dict, key) {
  const target = "/" + key;
  let i = dict.startsWith("<<") ? 2 : 0;
  const end = dict.endsWith(">>") ? dict.length - 2 : dict.length;
  const skip = () => {
    while (i < end && /\s/.test(dict[i])) i++;
  };
  const readToken = () => {
    skip();
    if (i >= end) return null;
    const ch = dict[i];
    if (ch === "(") {
      let depth = 0;
      while (i < end) {
        if (dict[i] === "\\") i += 2;
        else if (dict[i] === "(") depth++, i++;
        else if (dict[i] === ")") {
          i++;
          if (!--depth) break;
        } else i++;
      }
      return i;
    }
    if (ch === "<") {
      if (dict[i + 1] === "<") {
        let depth = 0;
        while (i < end) {
          if (dict[i] === "(") readToken();
          else if (dict[i] === "<" && dict[i + 1] === "<") depth++, (i += 2);
          else if (dict[i] === ">" && dict[i + 1] === ">") {
            i += 2;
            if (!--depth) break;
          } else i++;
        }
      } else {
        const j = dict.indexOf(">", i);
        i = j < 0 ? end : j + 1;
      }
      return i;
    }
    if (ch === "[") {
      i++;
      while (i < end) {
        skip();
        if (dict[i] === "]") { i++; break; }
        readToken();
      }
      return i;
    }
    if (ch === "/") {
      i++;
      while (i < end && !/[\s/<>[\]()]/.test(dict[i])) i++;
      return i;
    }
    while (i < end && !/[\s/<>[\]()]/.test(dict[i])) i++;
    return i;
  };
  while (i < end) {
    skip();
    if (dict[i] !== "/") { readToken(); continue; }
    const kStart = i;
    readToken();
    const kName = dict.slice(kStart, i);
    const vStart = i;
    // Indirect reference `N G R` spans three tokens.
    readToken();
    const save = i;
    if (/^\d+$/.test(dict.slice(vStart, i).trim())) {
      const gStart = i;
      readToken();
      const gTok = dict.slice(gStart, i).trim();
      const rStart = i;
      readToken();
      const rTok = dict.slice(rStart, i).trim();
      if (!(/^\d+$/.test(gTok) && rTok === "R")) i = save;
    }
    if (kName === target) {
      let s = vStart;
      while (s < i && /\s/.test(dict[s])) s++;
      return [kStart, s, i];
    }
  }
  return null;
}

const getEntry = (dict, key) => {
  const e = findEntry(dict, key);
  return e ? dict.slice(e[1], e[2]) : null;
};

function setEntry(dict, key, value) {
  const e = findEntry(dict, key);
  if (e) return dict.slice(0, e[0]) + (value == null ? "" : `/${key}${value[0] === "<" || value[0] === "[" || value[0] === "(" || value[0] === "/" ? "" : " "}${value}`) + dict.slice(e[2]);
  if (value == null) return dict;
  const sep = value[0] === "<" || value[0] === "[" || value[0] === "(" || value[0] === "/" ? "" : " ";
  return dict.slice(0, -2) + `/${key}${sep}${value}>>`;
}

function appendArrayEntry(dict, key, refStr, prepend = false) {
  const cur = getEntry(dict, key);
  if (cur && cur.startsWith("[") && cur.endsWith("]")) {
    const inner = cur.slice(1, -1).trim();
    const body = inner ? (prepend ? `${refStr} ${inner}` : `${inner} ${refStr}`) : refStr;
    return setEntry(dict, key, `[${body}]`);
  }
  return setEntry(dict, key, `[${refStr}]`);
}

// ── reader supporting classic xref tables, incremental /Prev chains, /XRef streams and /ObjStm

function readBE(buf, at, len) {
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + buf[at + i];
  return v;
}

/** Scans a balanced `<<...>>` dictionary starting at `pos`, skipping literal `(...)` and hex `<...>` strings. */
function scanDictEnd(pdf, pos) {
  let depth = 0, i = pos;
  while (i < pdf.length) {
    const ch = pdf[i];
    if (ch === 40) {
      let pd = 0;
      while (i < pdf.length) {
        if (pdf[i] === 92) i += 2;
        else if (pdf[i] === 40) pd++, i++;
        else if (pdf[i] === 41) { i++; if (!--pd) break; }
        else i++;
      }
      continue;
    }
    if (ch === 60) {
      if (pdf[i + 1] === 60) { depth++; i += 2; continue; }
      i++;
      while (i < pdf.length && pdf[i] !== 62) i++;
      if (i < pdf.length) i++;
      continue;
    }
    if (ch === 62 && pdf[i + 1] === 62) { i += 2; if (!--depth) break; continue; }
    i++;
  }
  return i;
}

function readRawObject(pdf, from, idHint) {
  const head = latin1(pdf.subarray(from, Math.min(pdf.length, from + 32)));
  const om = /^\s*(\d+)\s+\d+\s+obj(?:\r\n|\n|\r|\s)/.exec(head);
  if (!om) throw wrong(`unexpected object ${idHint ?? ""} at ${from}`, Error);
  const start = from + om[0].length;
  // Fast scan for dict vs stream vs non-dict object.
  let pos = start;
  while (pos < pdf.length && /\s/.test(String.fromCharCode(pdf[pos]))) pos++;
  if (pdf[pos] === 60 && pdf[pos + 1] === 60) {
    const i = scanDictEnd(pdf, pos);
    const dict = latin1(pdf.subarray(pos, i));
    const after = latin1(pdf.subarray(i, Math.min(pdf.length, i + 20)));
    const sm = /^\s*stream(?:\r\n|\n)/.exec(after);
    if (!sm) return { id: +om[1], dict, data: null };
    const dataStart = i + sm[0].length;
    const lenRaw = getEntry(dict, "Length");
    if (lenRaw && /^\d+$/.test(lenRaw)) {
      const len = +lenRaw;
      return { id: +om[1], dict, data: pdf.subarray(dataStart, dataStart + len) };
    }
    // Fallback for indirect /Length: locate `\nendstream` or `\r\nendstream`.
    const tail = latin1(pdf.subarray(dataStart));
    const em = /\r?\nendstream/.exec(tail);
    if (!em) throw wrong(`unexpected stream object ${idHint ?? om[1]}`, Error);
    return { id: +om[1], dict, data: pdf.subarray(dataStart, dataStart + em.index) };
  }
  // Non-dict object (rare at top level).
  const tail = latin1(pdf.subarray(start, Math.min(pdf.length, start + 65536)));
  const em = /\s*endobj/.exec(tail);
  if (!em) throw wrong(`unexpected object ${idHint ?? om[1]}`, Error);
  return { id: +om[1], dict: tail.slice(0, em.index), data: null };
}

async function decodeStreamData(dict, raw) {
  if (!raw) return null;
  const filter = getEntry(dict, "Filter") ?? "";
  let out = raw;
  if (/FlateDecode/.test(filter)) {
    out = await inflate(out);
    const dp = getEntry(dict, "DecodeParms");
    if (dp) {
      const pred = +(getEntry(dp, "Predictor") ?? 1);
      const cols = +(getEntry(dp, "Columns") ?? 1);
      out = unpredict(out, pred, cols);
    }
  }
  return out;
}

function parseNums(str) {
  const m = /^\[([\s\S]*)\]$/.exec(str.trim());
  return m ? m[1].trim().split(/\s+/).filter(Boolean).map(Number) : [];
}

async function read(pdf) {
  const tailStr = latin1(pdf.subarray(Math.max(0, pdf.length - 1024)));
  const matches = [...tailStr.matchAll(/startxref\s+(\d+)/g)];
  if (!matches.length) throw wrong("missing startxref", Error);
  const startXref = +matches.at(-1)[1];
  const entries = new Map(); // id -> [type, f2, f3]
  const seenPrev = new Set();
  let size = 0, rootId = 1, infoId = 4, usedXRefStream = false;
  let at = startXref;
  while (at >= 0 && !seenPrev.has(at)) {
    seenPrev.add(at);
    const peek = latin1(pdf.subarray(at, Math.min(pdf.length, at + 40)));
    if (peek.startsWith("xref")) {
      let pos = at + 4;
      while (pos < pdf.length) {
        const chunk = latin1(pdf.subarray(pos, Math.min(pdf.length, pos + 64)));
        const tr = /^\s*trailer\s*/.exec(chunk);
        if (tr) {
          pos += tr[0].length;
          const i = scanDictEnd(pdf, pos);
          const td = latin1(pdf.subarray(pos, i));
          size = Math.max(size, +(getEntry(td, "Size") ?? 0));
          const r = /(\d+)\s+0\s+R/.exec(getEntry(td, "Root") ?? "");
          if (r && seenPrev.size === 1) rootId = +r[1];
          const inf = /(\d+)\s+0\s+R/.exec(getEntry(td, "Info") ?? "");
          if (inf && seenPrev.size === 1) infoId = +inf[1];
          const prev = getEntry(td, "Prev");
          at = prev ? +prev : -1;
          break;
        }
        const sub = /^\s*(\d+)\s+(\d+)\s*\r?\n/.exec(chunk);
        if (!sub) throw wrong("invalid xref table", Error);
        pos += sub[0].length;
        const first = +sub[1], count = +sub[2];
        for (let k = 0; k < count; k++) {
          const line = latin1(pdf.subarray(pos + k * 20, pos + k * 20 + 20));
          const id = first + k;
          if (!entries.has(id)) {
            const off = +line.slice(0, 10);
            const flag = line[17];
            entries.set(id, flag === "n" ? [1, off, 0] : [0, 0, 65535]);
          }
        }
        pos += count * 20;
      }
    } else {
      usedXRefStream = true;
      const obj = readRawObject(pdf, at);
      const d = obj.dict;
      if (!/\/Type\/XRef\b/.test(d)) throw wrong("invalid XRef stream", Error);
      const s = +(getEntry(d, "Size") ?? 0);
      size = Math.max(size, s);
      const r = /(\d+)\s+0\s+R/.exec(getEntry(d, "Root") ?? "");
      if (r && seenPrev.size === 1) rootId = +r[1];
      const inf = /(\d+)\s+0\s+R/.exec(getEntry(d, "Info") ?? "");
      if (inf && seenPrev.size === 1) infoId = +inf[1];
      const W = parseNums(getEntry(d, "W") ?? "");
      if (W.length !== 3) throw wrong("invalid XRef /W", Error);
      const idx = getEntry(d, "Index") ? parseNums(getEntry(d, "Index")) : [0, s];
      const data = await decodeStreamData(d, obj.data);
      const recLen = W[0] + W[1] + W[2];
      let p = 0;
      for (let i = 0; i < idx.length; i += 2) {
        const first = idx[i], count = idx[i + 1];
        for (let k = 0; k < count; k++) {
          const type = W[0] ? readBE(data, p, W[0]) : 1;
          const f2 = W[1] ? readBE(data, p + W[0], W[1]) : 0;
          const f3 = W[2] ? readBE(data, p + W[0] + W[1], W[2]) : 0;
          p += recLen;
          const id = first + k;
          if (!entries.has(id)) entries.set(id, [type, f2, f3]);
        }
      }
      const prev = getEntry(d, "Prev");
      at = prev ? +prev : -1;
    }
  }

  const objects = [];
  const objStms = new Map();
  let minOff = pdf.length;
  for (const [id, [type, f2]] of entries) {
    if (id === 0 || type !== 1 || !f2) continue;
    minOff = Math.min(minOff, f2);
    const o = readRawObject(pdf, f2, id);
    if (/\/Type\/XRef\b/.test(o.dict)) continue;
    if (/\/Type\/ObjStm\b/.test(o.dict)) {
      objStms.set(id, o);
      continue;
    }
    objects[id] = [o.dict, o.data];
  }

  // Unpack all object streams.
  const unpacked = new Map();
  for (const [stmId, o] of objStms) {
    const n = +(getEntry(o.dict, "N") ?? 0);
    const first = +(getEntry(o.dict, "First") ?? 0);
    const body = latin1(await decodeStreamData(o.dict, o.data));
    const nums = body.slice(0, first).trim().split(/\s+/).filter(Boolean).map(Number);
    const pairs = [];
    for (let k = 0; k < n; k++) pairs.push([nums[2 * k], nums[2 * k + 1]]);
    unpacked.set(stmId, { pairs, rest: body.slice(first) });
  }
  for (const [id, [type, stmId, idx]] of entries) {
    if (type !== 2 || objects[id]) continue;
    const stm = unpacked.get(stmId);
    if (!stm || !stm.pairs[idx]) throw wrong(`missing object ${id} in ObjStm ${stmId}`, Error);
    const from = stm.pairs[idx][1];
    const to = idx + 1 < stm.pairs.length ? stm.pairs[idx + 1][1] : stm.rest.length;
    objects[id] = [stm.rest.slice(from, to).trim(), null];
  }

  // Preserve original header bytes (before first object).
  let head = pdf.subarray(0, minOff < pdf.length ? minOff : 0);
  if (!head.length || !latin1(head.subarray(0, 5)).startsWith("%PDF-")) {
    const nl = pdf.indexOf(10);
    const nl2 = nl >= 0 && pdf[nl + 1] === 37 ? pdf.indexOf(10, nl + 1) : nl;
    head = pdf.subarray(0, (nl2 >= 0 ? nl2 : nl) + 1);
  }
  return { objects, head, rootId, infoId, size: Math.max(size, objects.length), startXref, usedXRefStream };
}

/** Collects page object IDs in document order by walking `/Pages`. */
function pageIds(objects, catalog) {
  const out = [];
  const rootPages = /(\d+)\s+0\s+R/.exec(getEntry(catalog, "Pages") ?? "");
  const walk = (id) => {
    const dict = objects[id]?.[0];
    if (!dict) return;
    if (/\/Type\/Page(?![sA-Za-z])/.test(dict)) { out.push(id); return; }
    const kids = getEntry(dict, "Kids");
    if (kids) for (const m of kids.matchAll(/(\d+)\s+0\s+R/g)) walk(+m[1]);
  };
  if (rootPages) walk(+rootPages[1]);
  if (!out.length) objects.forEach((o, id) => { if (o?.[0] && /\/Type\/Page(?![sA-Za-z])/.test(o[0])) out.push(id); });
  return out;
}

function setHeaderVersion(head, ver) {
  const s = latin1(head);
  if (!/^%PDF-\d\.\d/.test(s)) return head;
  const out = head.slice();
  out.set(bin(ver), 5);
  return out;
}

// ── PDF/A & PDF/UA: accurate piecewise sRGB TRC ICC profile, OutputIntent & XMP

/** Piecewise sRGB ICC 2.1 profile (D50-adapted primaries, 256-entry sRGB TRC `curv`). */
function srgbIcc() {
  const tags = ["desc", "cprt", "wtpt", "rXYZ", "gXYZ", "bXYZ", "rTRC", "gTRC", "bTRC"];
  const xyz = [[0.9642, 1, 0.8249], [0.4361, 0.2225, 0.0139], [0.3851, 0.7169, 0.0971], [0.1431, 0.0606, 0.7142]];
  const trcN = 256, trcLen = 12 + trcN * 2;
  const out = new Uint8Array(1024), v = new DataView(out.buffer);
  const put = (at, s) => out.set(bin(s), at);
  const fixed = (at, list) => list.forEach((x, k) => v.setInt32(at + 4 * k, Math.round(x * 65536)));
  let at = 132 + tags.length * 12, trcAt = 0;
  tags.forEach((name, i) => {
    let len = 20, from = at;
    if (i === 0) put(at, "desc\0\0\0\0\0\0\0\x05sRGB"), (len = 95);
    else if (i === 1) put(at, "text\0\0\0\0PD"), (len = 11);
    else if (i < 6) put(at, "XYZ "), fixed(at + 8, xyz[i - 2]);
    else if (i === 6) {
      trcAt = at;
      put(at, "curv\0\0\0\0");
      v.setUint32(at + 8, trcN);
      for (let k = 0; k < trcN; k++) {
        const u = k / (trcN - 1);
        const lin = u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4;
        v.setUint16(at + 12 + k * 2, Math.round(Math.min(1, Math.max(0, lin)) * 65535));
      }
      len = trcLen;
    } else {
      from = trcAt;
      len = trcLen;
    }
    put(132 + i * 12, name);
    v.setUint32(136 + i * 12, from);
    v.setUint32(140 + i * 12, len);
    if (i < 7) at += (len + 3) & ~3;
  });
  v.setUint32(0, at);
  v.setUint32(8, 0x02100000);
  put(12, "mntrRGB XYZ \x07\xea\0\x01\0\x01");
  put(36, "acsp");
  fixed(68, xyz[0]);
  v.setUint32(128, tags.length);
  return out.subarray(0, at);
}

function parseOutputIntent(spec, isPdfA) {
  const isObj = spec && typeof spec === "object" && !ArrayBuffer.isView(spec) && !(spec instanceof ArrayBuffer);
  const data = bytes(isObj ? spec.profile : spec, "outputIntent profile");
  if (data.length < 128 || latin1(data.subarray(36, 40)) !== "acsp") throw wrong("invalid ICC profile (missing acsp signature)");
  const cs = latin1(data.subarray(16, 20));
  const n = cs === "CMYK" ? 4 : cs === "GRAY" ? 1 : cs === "RGB " ? 3 : 0;
  if (!n) throw wrong(`unsupported ICC color space "${cs.trim()}"`);
  const identifier = (isObj && spec.identifier) || (n === 4 ? "Custom CMYK" : n === 1 ? "Custom Gray" : "sRGB");
  const info = (isObj && spec.info) || identifier;
  const subtype = (isObj && spec.subtype) || (isPdfA ? "GTS_PDFA1" : "GTS_PDFX");
  const registryName = isObj && spec.registryName;
  const condition = isObj && spec.condition;
  return { data, n, identifier, info, subtype, registryName, condition };
}

const xml = (s) => String(s).replace(/[\0-\x08\v\f\x0e-\x1f]/g, "").replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");

/** A text string of a dictionary. */
function value(dict, key) {
  const m = new RegExp("/" + key + "(?:<FEFF([\\dA-Fa-f]*)>|\\(((?:\\\\.|[^\\\\)])*)\\))").exec(dict);
  if (!m) return "";
  if (m[2] != null) return xml(m[2].replace(/\\(.)/g, "$1"));
  return xml(String.fromCharCode(...(m[1].match(/..../g) ?? []).map((h) => parseInt(h, 16))));
}

/** Converts a PDF date string `D:YYYYMMDDHHmmSS(+HH'mm'|-HH'mm'|Z)` to XMP ISO-8601 format, preserving timezone. */
function xmpDate(pdfDate) {
  const m = /D:(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(Z|([+-])(\d\d)'?(\d\d)'?)?/.exec(pdfDate ?? "");
  if (!m) return "";
  const tz = !m[7] || m[7] === "Z" ? "Z" : `${m[8]}${m[9]}:${m[10]}`;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${tz}`;
}

/** The Factur-X profile that the invoice names (scans the full XML, case-insensitively). */
function profile(data) {
  const full = decoder.decode(data);
  const id = (/GuidelineSpecifiedDocumentContextParameter>\s*<[^>]*ID[^>]*>([^<]*)/i.exec(full)?.[1] ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  for (const name of ["xrechnung", "extended", "basicwl", "basic", "minimum"]) {
    if (id.includes(name)) return name === "basicwl" ? "BASIC WL" : name.toUpperCase();
  }
  return "EN 16931";
}

function xmp(info, lang, level, invoice, uaPart, custom) {
  let [title, author, subject, keywords, creator, producer] = ["Title", "Author", "Subject", "Keywords", "Creator", "Producer"].map((k) => value(info, k));
  if (uaPart && !title) title = "Document";
  const createIso = xmpDate(getEntry(info, "CreationDate"));
  const modIso = xmpDate(getEntry(info, "ModDate")) || createIso;
  const metaIso = modIso || createIso;
  const dc = (tag, list, v) => (v ? `<dc:${tag}><rdf:${list}><rdf:li${list === "Alt" ? ' xml:lang="x-default"' : ""}>${v}</rdf:li></rdf:${list}></dc:${tag}>` : "");
  const ns = "urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#", aiim = "http://www.aiim.org/pdfa/ns/", uans = "http://www.aiim.org/pdfua/ns/id/", pdfxns = "http://ns.adobe.com/pdfx/1.3/";
  const li = (p, ps) => `<rdf:li rdf:parseType="Resource">${ps.map(([k, v]) => `<pdfa${p}:${k}>${v}</pdfa${p}:${k}>`).join("")}</rdf:li>`;
  const prop = (n, t = "Text", c = "external") => li("Property", [["name", n], ["valueType", t], ["category", c], ["description", n]]);
  const sc = (s, u, p, ps) => li("Schema", [["schema", s], ["namespaceURI", u], ["prefix", p], ["property", `<rdf:Seq>${ps}</rdf:Seq>`]]);
  const customEntries = custom && typeof custom === "object" ? Object.entries(custom).filter(([, v]) => v != null) : [];
  for (const [k] of customEntries) if (!/^[A-Za-z_][\w.-]*$/.test(k)) throw wrong(`invalid custom metadata key "${k}"`);
  let pdfaidAttrs = "";
  if (level) {
    if (level[0] === "4") pdfaidAttrs = ` xmlns:pdfaid="${aiim}id/" pdfaid:part="4" pdfaid:rev="2020"${level[1] ? ` pdfaid:conformance="${level[1].toUpperCase()}"` : ""}`;
    else pdfaidAttrs = ` xmlns:pdfaid="${aiim}id/" pdfaid:part="${level[0]}" pdfaid:conformance="${level[1].toUpperCase()}"`;
  }
  const uaAttrs = uaPart === 2 ? ` xmlns:pdfuaid="${uans}" pdfuaid:part="2" pdfuaid:rev="2024"` : uaPart ? ` xmlns:pdfuaid="${uans}" pdfuaid:part="1"` : "";
  const ext = (level && invoice ? sc("Factur-X", ns, "fx", ["DocumentFileName", "DocumentType", "Version", "ConformanceLevel"].map((n) => prop(n)).join("")) : "") +
    (level && uaPart ? sc("PDF/UA", uans, "pdfuaid", prop("part", "Integer", "internal") + (uaPart === 2 ? prop("rev", "Text", "internal") : "")) : "") +
    (level && customEntries.length ? sc("PDFX", pdfxns, "pdfx", customEntries.map(([k]) => prop(k)).join("")) : "");
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
    `<rdf:Description rdf:about=""${pdfaidAttrs}${uaAttrs} ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" ` +
    `pdf:Producer="${producer}"${keywords ? ` pdf:Keywords="${keywords}"` : ""}${creator ? ` xmp:CreatorTool="${creator}"` : ""}` +
    `${createIso ? ` xmp:CreateDate="${createIso}"` : ""}${modIso ? ` xmp:ModifyDate="${modIso}"` : ""}${metaIso ? ` xmp:MetadataDate="${metaIso}"` : ""}>` +
    `${dc("title", "Alt", title)}${dc("creator", "Seq", author)}${dc("description", "Alt", subject)}${dc("language", "Bag", lang)}</rdf:Description>` +
    (customEntries.length ? `<rdf:Description rdf:about="" xmlns:pdfx="${pdfxns}" ${customEntries.map(([k, v]) => `pdfx:${k}="${xml(v)}"`).join(" ")}/>` : "") +
    (invoice ? `<rdf:Description rdf:about="" xmlns:fx="${ns}" fx:DocumentType="INVOICE" fx:DocumentFileName="${xml(invoice.name)}" fx:Version="1.0" fx:ConformanceLevel="${profile(invoice.data)}"/>` : "") +
    (ext ? `<rdf:Description rdf:about="" xmlns:pdfaExtension="${aiim}extension/" xmlns:pdfaSchema="${aiim}schema#" xmlns:pdfaProperty="${aiim}property#"><pdfaExtension:schemas><rdf:Bag>${ext}</rdf:Bag></pdfaExtension:schemas></rdf:Description>` : "") +
    `</rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
}

// ── encryption: ISO 32000-2, AES-256, revision 6

const aesKey = (raw) => subtle().importKey("raw", raw, "AES-CBC", false, ["encrypt"]);
const aes = async (key, iv, data) => new Uint8Array(await subtle().encrypt({ name: "AES-CBC", iv }, key, data));
/** CBC without padding, for whole blocks: WebCrypto always adds a block, which is dropped. */
const aesRaw = async (raw, iv, data) => (await aes(await aesKey(raw), iv, data)).subarray(0, data.length);

/** Algorithm 2.B. */
async function hash(password, salt, udata) {
  let k = new Uint8Array(await subtle().digest("SHA-256", concat([password, salt, udata])));
  for (let round = 1; ; round++) {
    const unit = concat([password, k, udata]);
    const k1 = new Uint8Array(unit.length * 64);
    for (let i = 0; i < 64; i++) k1.set(unit, i * unit.length);
    const e = await aesRaw(k.subarray(0, 16), k.subarray(16, 32), k1);
    const sum = e.subarray(0, 16).reduce((a, b) => a + b);
    k = new Uint8Array(await subtle().digest(["SHA-256", "SHA-384", "SHA-512"][sum % 3], e));
    if (round >= 64 && e[e.length - 1] <= round - 32) return k.subarray(0, 32);
  }
}

const kept = new Map();

async function keys(user, owner) {
  const id = hex(user) + "/" + hex(owner);
  let k = kept.get(id);
  if (!k) {
    const none = new Uint8Array(0), [uv, uk, ov, ok] = [random(8), random(8), random(8), random(8)];
    const [u, ue] = await Promise.all([hash(user, uv, none), hash(user, uk, none)]);
    const U = concat([u, uv, uk]);
    const [o, oe] = await Promise.all([hash(owner, ov, U), hash(owner, ok, U)]);
    kept.set(id, (k = { U, O: concat([o, ov, ok]), ue, oe }));
    if (kept.size > 16) kept.delete(kept.keys().next().value);
  }
  return k;
}

/** Literal and hexadecimal strings of a dictionary: `[from, to]`. */
function strings(s) {
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const from = i;
    if (s[i] === "(") {
      for (let depth = 0; i < s.length; i++) {
        if (s[i] === "\\") i++;
        else if (s[i] === "(") depth++;
        else if (s[i] === ")" && !--depth) break;
      }
      out.push([from, i + 1]);
    } else if (s[i] === "<") {
      if (s[i + 1] === "<") i++;
      else if ((i = s.indexOf(">", i)) < 0) throw wrong("unexpected string", Error);
      else out.push([from, i + 1]);
    }
  }
  return out;
}

function stringBytes(s) {
  if (s[0] === "<") return unhex(s.slice(1, -1));
  const map = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
  return bin(s.slice(1, -1).replace(/\\([0-7]{1,3}|[^])/g, (_, e) => (e < "8" && e >= "0" ? String.fromCharCode(parseInt(e, 8) & 255) : map[e] ?? e)));
}

// ── navigation: PageLabels, Dests, OpenAction, ViewerPreferences, Outline

const LABEL_STYLES = { decimal: "D", D: "D", Roman: "R", R: "R", roman: "r", r: "r", Alpha: "A", A: "A", alpha: "a", a: "a", none: "", "": "" };

function buildPageLabels(labels) {
  const items = labels.map((l) => {
    const idx = l.start != null ? l.start : l.page != null ? l.page - 1 : 0;
    if (!Number.isInteger(idx) || idx < 0) throw wrong(`invalid pageLabel start ${idx}`);
    let d = "";
    if (l.style !== undefined) {
      const code = LABEL_STYLES[l.style];
      if (code === undefined) throw wrong(`unknown pageLabel style "${l.style}"`);
      if (code) d += `/S/${code}`;
    } else if (l.prefix == null) d += "/S/D";
    if (l.prefix != null) d += `/P${pdfStr(l.prefix)}`;
    if (l.startValue != null) {
      if (!Number.isInteger(l.startValue) || l.startValue < 1) throw wrong(`invalid pageLabel startValue ${l.startValue}`);
      d += `/St ${l.startValue}`;
    }
    return [idx, `<<${d}>>`];
  }).sort((a, b) => a[0] - b[0]);
  return `<</Nums[${items.map(([i, d]) => `${i} ${d}`).join(" ")}]>>`;
}

function makeDest(pages, spec) {
  const isNum = typeof spec === "number";
  const pageNum = isNum ? spec : spec?.page ?? 1;
  if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > pages.length) {
    throw wrong(`destination page ${pageNum} is outside 1..${pages.length}`, RangeError);
  }
  const ref = `${pages[pageNum - 1]} 0 R`;
  if (isNum) return `[${ref} /Fit]`;
  const fit = spec.fit ?? "Fit";
  if (fit === "Fit" || fit === "FitB") return `[${ref} /${fit}]`;
  if (fit === "FitH") return `[${ref} /FitH ${spec.top ?? "null"}]`;
  if (fit === "FitV") return `[${ref} /FitV ${spec.left ?? "null"}]`;
  if (fit === "XYZ") return `[${ref} /XYZ ${spec.left ?? "null"} ${spec.top ?? "null"} ${spec.zoom ?? "null"}]`;
  throw wrong(`unknown destination fit "${fit}"`);
}

function applyViewerPreferences(catalog, vp) {
  const boolKeys = {
    hideToolbar: "HideToolbar", hideMenubar: "HideMenubar", hideWindowUI: "HideWindowUI",
    fitWindow: "FitWindow", centerWindow: "CenterWindow", displayDocTitle: "DisplayDocTitle",
    pickTrayByPDFSize: "PickTrayByPDFSize",
  };
  const nameKeys = {
    nonFullScreenPageMode: "NonFullScreenPageMode", direction: "Direction",
    printScaling: "PrintScaling", duplex: "Duplex",
  };
  let cur = getEntry(catalog, "ViewerPreferences") ?? "<<>>";
  for (const [k, v] of Object.entries(vp)) {
    if (v === undefined) continue;
    const ck = k[0].toLowerCase() + k.slice(1);
    if (ck === "pageLayout") {
      if (!/^(SinglePage|OneColumn|TwoColumnLeft|TwoColumnRight|TwoPageLeft|TwoPageRight)$/.test(v)) throw wrong(`invalid pageLayout "${v}"`);
      catalog = setEntry(catalog, "PageLayout", `/${v}`);
    } else if (ck === "pageMode") {
      if (!/^(UseNone|UseOutlines|UseThumbs|FullScreen|UseOC|UseAttachments)$/.test(v)) throw wrong(`invalid pageMode "${v}"`);
      catalog = setEntry(catalog, "PageMode", `/${v}`);
    } else if (boolKeys[ck]) {
      cur = setEntry(cur, boolKeys[ck], v ? "true" : "false");
    } else if (nameKeys[ck]) {
      cur = setEntry(cur, nameKeys[ck], `/${v}`);
    } else if (ck === "numCopies") {
      if (!Number.isInteger(v) || v < 1) throw wrong(`invalid numCopies ${v}`);
      cur = setEntry(cur, "NumCopies", String(v));
    } else {
      throw wrong(`unknown viewerPreferences key "${k}"`);
    }
  }
  if (cur !== "<<>>") catalog = setEntry(catalog, "ViewerPreferences", cur);
  return catalog;
}

function buildOutline(objects, add, pages, items) {
  const root = add("");
  const buildLevel = (parentId, list) => {
    const ids = list.map(() => add(""));
    let totalVisible = 0;
    list.forEach((item, i) => {
      if (!item?.title || typeof item.title !== "string") throw wrong("outline item needs a title");
      const id = ids[i];
      let d = `<</Title${pdfStr(item.title)}/Parent ${parentId} 0 R`;
      if (i > 0) d += `/Prev ${ids[i - 1]} 0 R`;
      if (i + 1 < ids.length) d += `/Next ${ids[i + 1]} 0 R`;
      if (item.dest != null || item.page != null) d += `/Dest${makeDest(pages, item.dest ?? item.page)}`;
      totalVisible++;
      if (item.children?.length) {
        const sub = buildLevel(id, item.children);
        const open = item.open !== false;
        d += `/First ${sub.first} 0 R/Last ${sub.last} 0 R/Count ${open ? sub.count : -sub.count}`;
        if (open) totalVisible += sub.count;
      }
      objects[id] = [d + ">>", null];
    });
    return { first: ids[0], last: ids.at(-1), count: totalVisible };
  };
  if (!items.length) {
    objects[root] = [`<</Type/Outlines/Count 0>>`, null];
  } else {
    const top = buildLevel(root, items);
    objects[root] = [`<</Type/Outlines/First ${top.first} 0 R/Last ${top.last} 0 R/Count ${top.count}>>`, null];
  }
  return root;
}

// ── AcroForm interactive widgets helper

function escContent(s) {
  return String(s).replace(/[()\\]/g, "\\$&").replace(/[^\x20-\x7e]/g, "?");
}

function buildWidgetAP(add, type, rect, opts, helvId) {
  const w = Math.max(1, Math.abs(rect[2] - rect[0]));
  const h = Math.max(1, Math.abs(rect[3] - rect[1]));
  const fs = opts.fontSize ?? Math.max(6, Math.min(12, h * 0.6));
  const res = helvId ? `/Resources<</Font<</Helv ${helvId} 0 R>>>>` : "";
  const make = (body) => {
    const data = bin(body);
    return add(`<</Type/XObject/Subtype/Form/BBox[0 0 ${fmtNum(w)} ${fmtNum(h)}]${res}/Length ${data.length}>>`, data);
  };
  if (type === "text") {
    const y = Math.max(2, (h - fs) / 2 + fs * 0.15);
    const raw = opts.value != null ? String(opts.value) : "";
    const val = escContent(opts.password ? "*".repeat(raw.length) : raw);
    return { N: make(`q 1 1 1 rg 0 0 ${fmtNum(w)} ${fmtNum(h)} re f 0.4 G 0.5 w 0.25 0.25 ${fmtNum(w - 0.5)} ${fmtNum(h - 0.5)} re S ${val ? `BT /Helv ${fmtNum(fs)} Tf 0 g 3 ${fmtNum(y)} Td (${val}) Tj ET` : ""} Q`) };
  }
  if (type === "select") {
    const y = Math.max(2, (h - fs) / 2 + fs * 0.15);
    const val = Array.isArray(opts.value) ? (opts.value[0] ?? "") : (opts.value ?? "");
    const arrow = opts.combo !== false ? `q 0.85 g ${fmtNum(Math.max(0, w - h))} 0 ${fmtNum(h)} ${fmtNum(h)} re f 0.2 g ${fmtNum(w - h * 0.72)} ${fmtNum(h * 0.62)} m ${fmtNum(w - h * 0.28)} ${fmtNum(h * 0.62)} l ${fmtNum(w - h * 0.5)} ${fmtNum(h * 0.34)} l f Q ` : "";
    return { N: make(`q 1 1 1 rg 0 0 ${fmtNum(w)} ${fmtNum(h)} re f ${arrow}0.4 G 0.5 w 0.25 0.25 ${fmtNum(w - 0.5)} ${fmtNum(h - 0.5)} re S ${val ? `BT /Helv ${fmtNum(fs)} Tf 0 g 3 ${fmtNum(y)} Td (${escContent(val)}) Tj ET` : ""} Q`) };
  }
  if (type === "button") {
    const label = escContent(opts.label ?? opts.value ?? "");
    const tx = Math.max(2, (w - label.length * fs * 0.52) / 2);
    const ty = Math.max(2, (h - fs) / 2 + fs * 0.15);
    return { N: make(`q 0.92 g 0 0 ${fmtNum(w)} ${fmtNum(h)} re f 0.4 G 0.75 w 0.375 0.375 ${fmtNum(w - 0.75)} ${fmtNum(h - 0.75)} re S ${label ? `BT /Helv ${fmtNum(fs)} Tf 0 g ${fmtNum(tx)} ${fmtNum(ty)} Td (${label}) Tj ET` : ""} Q`) };
  }
  if (type === "checkbox") {
    const off = make(`q 1 1 1 rg 0 0 ${fmtNum(w)} ${fmtNum(h)} re f 0.3 G 0.75 w 0.375 0.375 ${fmtNum(w - 0.75)} ${fmtNum(h - 0.75)} re S Q`);
    const on = make(`q 1 1 1 rg 0 0 ${fmtNum(w)} ${fmtNum(h)} re f 0.3 G 0.75 w 0.375 0.375 ${fmtNum(w - 0.75)} ${fmtNum(h - 0.75)} re S 0 G ${fmtNum(Math.max(1, Math.min(w, h) * 0.14))} w ${fmtNum(w * 0.2)} ${fmtNum(h * 0.5)} m ${fmtNum(w * 0.42)} ${fmtNum(h * 0.22)} l ${fmtNum(w * 0.82)} ${fmtNum(h * 0.8)} l S Q`);
    return { on, off };
  }
  // radio: circle with optional inner filled dot
  const r = Math.min(w, h) / 2 - 0.5, cx = w / 2, cy = h / 2, k = r * 0.5523;
  const circle = (rad) => {
    const ck = rad * 0.5523;
    return `${fmtNum(cx + rad)} ${fmtNum(cy)} m ${fmtNum(cx + rad)} ${fmtNum(cy + ck)} ${fmtNum(cx + ck)} ${fmtNum(cy + rad)} ${fmtNum(cx)} ${fmtNum(cy + rad)} c ` +
      `${fmtNum(cx - ck)} ${fmtNum(cy + rad)} ${fmtNum(cx - rad)} ${fmtNum(cy + ck)} ${fmtNum(cx - rad)} ${fmtNum(cy)} c ` +
      `${fmtNum(cx - rad)} ${fmtNum(cy - ck)} ${fmtNum(cx - ck)} ${fmtNum(cy - rad)} ${fmtNum(cx)} ${fmtNum(cy - rad)} c ` +
      `${fmtNum(cx + ck)} ${fmtNum(cy - rad)} ${fmtNum(cx + rad)} ${fmtNum(cy - ck)} ${fmtNum(cx + rad)} ${fmtNum(cy)} c`;
  };
  const off = make(`q 1 1 1 rg ${circle(r)} f 0.3 G 0.75 w ${circle(r)} S Q`);
  const on = make(`q 1 1 1 rg ${circle(r)} f 0.3 G 0.75 w ${circle(r)} S 0 g ${circle(r * 0.52)} f Q`);
  return { on, off, k };
}

function applyAcroForm(objects, catalog, pages, add, widgets) {
  if (!Array.isArray(widgets)) throw wrong("widgets has to be an array");
  if (!widgets.length) return catalog;
  const helvId = add("<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>");
  const fieldRefs = [];
  const radioGroups = new Map();
  for (const w of widgets) {
    if (!w || typeof w !== "object") throw wrong("widget descriptor must be an object");
    const { type, name, rect } = w;
    if (!["text", "checkbox", "radio", "select", "button"].includes(type)) throw wrong(`unknown widget type "${type}"`);
    if (!name || typeof name !== "string") throw wrong("widget needs a name");
    if (!Array.isArray(rect) || rect.length !== 4 || rect.some((n) => typeof n !== "number")) throw wrong(`widget "${name}" needs rect [x1,y1,x2,y2]`);
    const pNum = w.page ?? 1;
    if (!Number.isInteger(pNum) || pNum < 1 || pNum > pages.length) throw wrong(`widget "${name}" page ${pNum} is outside 1..${pages.length}`, RangeError);
    const pId = pages[pNum - 1];
    const ff = (w.readonly ? 1 : 0) | (w.required ? 2 : 0);
    const rectStr = `[${rect.map(fmtNum).join(" ")}]`;
    let annotId;
    if (type === "radio") {
      let grp = radioGroups.get(name);
      if (!grp) {
        const parentId = add("");
        grp = { parentId, kids: [], states: new Set(), value: null, ff: ff | 32768 | 16384 };
        radioGroups.set(name, grp);
        fieldRefs.push(`${parentId} 0 R`);
      }
      let stateName = pdfName(w.value ? String(w.value) : `Option${grp.kids.length + 1}`);
      if (stateName === "Off" || grp.states.has(stateName)) {
        let sIdx = grp.kids.length + 1;
        while (grp.states.has(`${stateName}_${sIdx}`)) sIdx++;
        stateName = `${stateName}_${sIdx}`;
      }
      grp.states.add(stateName);
      const ap = buildWidgetAP(add, "radio", rect, w, null);
      const checked = !!w.checked;
      if (checked) grp.value = stateName;
      annotId = add(`<</Type/Annot/Subtype/Widget/Parent ${grp.parentId} 0 R/Rect${rectStr}/F 4/P ${pId} 0 R/AS/${checked ? stateName : "Off"}/AP<</N<</${stateName} ${ap.on} 0 R/Off ${ap.off} 0 R>>>>>>`);
      grp.kids.push(annotId);
    } else if (type === "checkbox") {
      const checked = !!w.checked;
      const ap = buildWidgetAP(add, "checkbox", rect, w, null);
      annotId = add(`<</Type/Annot/Subtype/Widget/FT/Btn/T${pdfStr(name)}${ff ? `/Ff ${ff}` : ""}/V/${checked ? "Yes" : "Off"}/DV/${checked ? "Yes" : "Off"}/AS/${checked ? "Yes" : "Off"}/Rect${rectStr}/F 4/P ${pId} 0 R/AP<</N<</Yes ${ap.on} 0 R/Off ${ap.off} 0 R>>>>>>`);
      fieldRefs.push(`${annotId} 0 R`);
    } else if (type === "text") {
      const flags = ff | (w.multiline ? 4096 : 0) | (w.password ? 8192 : 0);
      const val = w.value != null ? String(w.value) : "";
      const fs = w.fontSize ?? Math.max(6, Math.min(12, Math.abs(rect[3] - rect[1]) * 0.6));
      const ap = buildWidgetAP(add, "text", rect, { ...w, value: val, fontSize: fs }, helvId);
      annotId = add(`<</Type/Annot/Subtype/Widget/FT/Tx/T${pdfStr(name)}${flags ? `/Ff ${flags}` : ""}${w.password ? "" : `/V${pdfStr(val)}/DV${pdfStr(val)}`}/DA(/Helv ${fmtNum(fs)} Tf 0 g)/Rect${rectStr}/F 4/P ${pId} 0 R/AP<</N ${ap.N} 0 R>>>>`);
      fieldRefs.push(`${annotId} 0 R`);
    } else if (type === "select") {
      const isCombo = w.combo !== false && !w.multiple;
      const flags = ff | (isCombo ? 131072 : 0) | (w.multiple ? 2097152 : 0);
      const optsArr = (w.options ?? []).map((o) => (typeof o === "string" ? pdfStr(o) : `[${pdfStr(o.value ?? o.label)}${pdfStr(o.label)}]`));
      const val = Array.isArray(w.value) ? `[${w.value.map(pdfStr).join("")}]` : w.value != null ? pdfStr(w.value) : "";
      const fs = w.fontSize ?? Math.max(6, Math.min(12, Math.abs(rect[3] - rect[1]) * 0.6));
      const ap = buildWidgetAP(add, "select", rect, { ...w, combo: isCombo, fontSize: fs }, helvId);
      annotId = add(`<</Type/Annot/Subtype/Widget/FT/Ch/T${pdfStr(name)}${flags ? `/Ff ${flags}` : ""}/Opt[${optsArr.join(" ")}]${val ? `/V${val}/DV${val}` : ""}/DA(/Helv ${fmtNum(fs)} Tf 0 g)/Rect${rectStr}/F 4/P ${pId} 0 R/AP<</N ${ap.N} 0 R>>>>`);
      fieldRefs.push(`${annotId} 0 R`);
    } else {
      const flags = ff | 65536;
      const label = w.label ?? w.value ?? "";
      const ap = buildWidgetAP(add, "button", rect, { ...w, label }, helvId);
      annotId = add(`<</Type/Annot/Subtype/Widget/FT/Btn/T${pdfStr(name)}/Ff ${flags}/MK<</CA${pdfStr(label)}>>/Rect${rectStr}/F 4/P ${pId} 0 R/AP<</N ${ap.N} 0 R>>>>`);
      fieldRefs.push(`${annotId} 0 R`);
    }
    objects[pId][0] = appendArrayEntry(objects[pId][0], "Annots", `${annotId} 0 R`);
  }
  for (const [name, grp] of radioGroups) {
    objects[grp.parentId] = [`<</FT/Btn/T${pdfStr(name)}/Ff ${grp.ff}${grp.value ? `/V/${grp.value}` : ""}/Kids[${grp.kids.map((k) => `${k} 0 R`).join(" ")}]>>`, null];
  }
  let af = getEntry(catalog, "AcroForm") ?? "<<>>";
  const existingFields = getEntry(af, "Fields");
  const prev = existingFields ? existingFields.slice(1, -1).trim() : "";
  af = setEntry(af, "Fields", `[${prev ? prev + " " : ""}${fieldRefs.join(" ")}]`);
  if (!getEntry(af, "DA")) af = setEntry(af, "DA", "(/Helv 12 Tf 0 g)");
  let dr = getEntry(af, "DR") ?? "<<>>";
  let drFont = getEntry(dr, "Font") ?? "<<>>";
  drFont = setEntry(drFont, "Helv", `${helvId} 0 R`);
  dr = setEntry(dr, "Font", drFont);
  af = setEntry(af, "DR", dr);
  return setEntry(catalog, "AcroForm", af);
}

/**
 * Turns form widget descriptors into valid interactive `/AcroForm` + `/Widget` annotations with `/AP` streams.
 * Supports both classic xref tables and compressed `/ObjStm` + `/XRef` streams.
 * @param {Uint8Array} pdf
 * @param {import("./mod.d.ts").PDFAcroFormWidget[]} widgets
 */
export async function addAcroForm(pdf, widgets) {
  const input = bytes(pdf, "the PDF");
  if (!Array.isArray(widgets)) throw wrong("widgets has to be an array");
  if (!widgets.length) return input.slice();
  await ensureCrypto();
  const parsed = await read(input);
  const { objects, head, rootId, infoId } = parsed;
  const add = (dict, data = null) => objects.push([dict, data]) - 1;
  const pages = pageIds(objects, objects[rootId][0]);
  objects[rootId][0] = applyAcroForm(objects, objects[rootId][0], pages, add, widgets);
  return (await writePdf(objects, head, { rootId, infoId, trailer: "", deterministic: !/\/CreationDate/.test(objects[infoId]?.[0] ?? "") })).out;
}

// ── signatures helpers

const DIGEST_MAP = {
  "SHA-256": "SHA-256", "sha256": "SHA-256", "sha-256": "SHA-256",
  "SHA-384": "SHA-384", "sha384": "SHA-384", "sha-384": "SHA-384",
  "SHA-512": "SHA-512", "sha512": "SHA-512", "sha-512": "SHA-512",
};

function normalizeSign(sign) {
  if (typeof sign === "function") {
    return { fn: sign, maxBytes: 8192, digest: "SHA-256", subFilter: "ETSI.CAdES.detached", incremental: false };
  }
  if (!sign || typeof sign !== "object" || typeof sign.sign !== "function") {
    throw wrong("sign has to be a function or an options object with a sign function");
  }
  const maxBytes = sign.maxBytes ?? 8192;
  if (!Number.isInteger(maxBytes) || maxBytes < 64) throw wrong("sign.maxBytes has to be an integer >= 64");
  const digest = DIGEST_MAP[sign.digest ?? "SHA-256"];
  if (!digest) throw wrong(`unsupported sign.digest "${sign.digest}"; use "SHA-256", "SHA-384" or "SHA-512"`);
  if (sign.certify !== undefined && ![1, 2, 3].includes(sign.certify)) throw wrong("sign.certify has to be 1, 2 or 3");
  return {
    fn: sign.sign, maxBytes, digest,
    subFilter: sign.subFilter ?? "ETSI.CAdES.detached",
    visible: sign.visible, fieldName: sign.fieldName,
    name: sign.name, reason: sign.reason, location: sign.location,
    contactInfo: sign.contactInfo, signingTime: sign.signingTime,
    certify: sign.certify, dss: sign.dss, incremental: !!sign.incremental,
  };
}

function nextSigFieldName(objects) {
  const used = new Set();
  for (const o of objects) {
    if (!o?.[0] || !/\/FT\/Sig\b/.test(o[0])) continue;
    const n = value(o[0], "T");
    if (n) used.add(n);
  }
  for (let i = 1; ; i++) if (!used.has(`Signature${i}`)) return `Signature${i}`;
}

function embedSigImage(add, img) {
  if (img && typeof img === "object" && !ArrayBuffer.isView(img) && !(img instanceof ArrayBuffer)) {
    const raw = bytes(img.data, "sign.visible.image.data");
    return { id: add(`<</Type/XObject/Subtype/Image/Width ${img.width}/Height ${img.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Length ${raw.length}>>`, raw) };
  }
  const raw = bytes(img, "sign.visible.image");
  // JPEG SOI marker (0xFF 0xD8): parse SOF0/SOF1/SOF2 for dimensions and embed directly with /DCTDecode.
  if (raw[0] === 0xff && raw[1] === 0xd8) {
    let w = 0, h = 0, comp = 3;
    for (let i = 2; i + 8 < raw.length;) {
      if (raw[i] !== 0xff) { i++; continue; }
      const m = raw[i + 1];
      if (m === 0xd9 || m === 0xda) break;
      const len = (raw[i + 2] << 8) | raw[i + 3];
      if (m >= 0xc0 && m <= 0xc3) { h = (raw[i + 5] << 8) | raw[i + 6]; w = (raw[i + 7] << 8) | raw[i + 8]; comp = raw[i + 9]; break; }
      i += 2 + len;
    }
    if (w && h) {
      const cs = comp === 1 ? "/DeviceGray" : comp === 4 ? "/DeviceCMYK" : "/DeviceRGB";
      return { id: add(`<</Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace${cs}/BitsPerComponent 8/Filter/DCTDecode/Length ${raw.length}>>`, raw) };
    }
  }
  throw wrong("sign.visible.image must be a JPEG or { data, width, height } raw RGB object");
}

function buildSigAP(add, visible, allowStandardFont) {
  if (!visible?.rect) {
    return add("<</Type/XObject/Subtype/Form/BBox[0 0 0 0]/Length 0>>", new Uint8Array(0));
  }
  const [x1, y1, x2, y2] = visible.rect;
  const w = Math.max(1, Math.abs(x2 - x1)), h = Math.max(1, Math.abs(y2 - y1));
  const res = [];
  let body = `q 1 1 1 rg 0 0 ${fmtNum(w)} ${fmtNum(h)} re f 0.3 G 0.75 w 0.375 0.375 ${fmtNum(w - 0.75)} ${fmtNum(h - 0.75)} re S `;
  let textX = 4;
  if (visible.image) {
    const { id } = embedSigImage(add, visible.image);
    const iw = visible.text ? Math.min(w * 0.35, h - 6) : w - 6;
    const ih = h - 6;
    res.push(`/XObject<</Im1 ${id} 0 R>>`);
    body += `q ${fmtNum(Math.max(1, iw))} 0 0 ${fmtNum(Math.max(1, ih))} 3 3 cm /Im1 Do Q `;
    textX = iw + 8;
  }
  if (visible.text && allowStandardFont) {
    const fId = add("<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>");
    res.push(`/Font<</F1 ${fId} 0 R>>`);
    const lines = String(visible.text).split(/\r?\n/);
    const fs = Math.max(6, Math.min(11, (h - 8) / Math.max(1, lines.length * 1.3)));
    body += `BT /F1 ${fmtNum(fs)} Tf 0 g ${fmtNum(textX)} ${fmtNum(h - 4 - fs)} Td ${fmtNum(fs * 1.25)} TL `;
    for (const line of lines) body += `(${escContent(line)}) Tj T* `;
    body += "ET ";
  }
  body += "Q";
  const data = bin(body);
  return add(`<</Type/XObject/Subtype/Form/BBox[0 0 ${fmtNum(w)} ${fmtNum(h)}]${res.length ? `/Resources<<${res.join("")}>>` : ""}/Length ${data.length}>>`, data);
}

function buildDSS(add, dss) {
  const parts = [];
  for (const [k, key] of [["certs", "Certs"], ["ocsps", "OCSPs"], ["crls", "CRLs"]]) {
    const arr = dss[k];
    if (!arr?.length) continue;
    const refs = arr.map((item) => {
      const b = bytes(item, `sign.dss.${k}`);
      return `${add(`<</Length ${b.length}>>`, b)} 0 R`;
    });
    parts.push(`/${key}[${refs.join(" ")}]`);
  }
  return parts.length ? add(`<</Type/DSS${parts.join("")}>>`) : 0;
}

function buildSigDict(cfg, sigStrings = (s) => pdfStr(s)) {
  const hexLen = cfg.maxBytes * 2;
  let d = `<</Type/Sig/Filter/Adobe.PPKLite/SubFilter/${pdfName(cfg.subFilter)}`;
  if (cfg.name != null) d += `/Name${sigStrings(cfg.name)}`;
  if (cfg.reason != null) d += `/Reason${sigStrings(cfg.reason)}`;
  if (cfg.location != null) d += `/Location${sigStrings(cfg.location)}`;
  if (cfg.contactInfo != null) d += `/ContactInfo${sigStrings(cfg.contactInfo)}`;
  if (cfg.signingTime != null) d += `/M${sigStrings(formatPdfDate(cfg.signingTime))}`;
  if (cfg.certify) d += `/Reference[<</Type/SigRef/TransformMethod/DocMDP/TransformParams<</Type/TransformParams/P ${cfg.certify}/V/1.2>>>>]`;
  return d + `/ByteRange[${" ".repeat(48)}]/Contents<${"0".repeat(hexLen)}>>>`;
}

// ── PDF writer (classic xref OR ObjStm + XRef stream, plus incremental update writer)

async function writePdf(objects, head, { rootId, infoId, trailer = "", deterministic = false, useStreams = false, encryptId = 0, metaId = 0, sigId = 0, lock = null }) {
  const parts = [head];
  let pos = head.length;
  const offs = [];
  const packed = []; // [id, dictText]
  const stmEntries = []; // [id, stmId, idx]
  const pushObj = (id, dict, data) => {
    offs[id] = pos;
    const list = [bin(`${id} 0 obj\n${dict}${data ? "stream\n" : ""}`), ...(data ? [data, bin("\nendstream")] : []), bin("\nendobj\n")];
    for (const b of list) parts.push(b), (pos += b.length);
  };

  if (useStreams) {
    const canPack = (id, o) => o && !o[1] && id !== sigId && id !== encryptId && id !== metaId;
    objects.forEach((o, id) => {
      if (!o) return;
      if (canPack(id, o)) packed.push([id, o[0]]);
      else pushObj(id, o[0], o[1]);
    });
    if (packed.length) {
      const stmId = objects.length;
      const headNums = [], bodies = [];
      let rel = 0;
      packed.forEach(([id, dict], idx) => {
        headNums.push(`${id} ${rel}`);
        bodies.push(dict);
        rel += dict.length + 1;
        stmEntries.push([id, stmId, idx]);
      });
      const firstStr = headNums.join(" ") + " ";
      const raw = bin(firstStr + bodies.join(" "));
      let stmData = await deflate(raw);
      if (lock) stmData = await lock(stmData);
      const stmDict = `<</Type/ObjStm/N ${packed.length}/First ${firstStr.length}/Filter/FlateDecode/Length ${stmData.length}>>`;
      pushObj(stmId, stmDict, stmData);
      const xrefId = stmId + 1;
      const size = xrefId + 1;
      const idBytes = deterministic
        ? new Uint8Array(await subtle().digest("SHA-256", concat(parts))).subarray(0, 16)
        : random(16);
      const idHex = `<${hex(idBytes)}>`;
      // XRef entries: /W[1 4 2] => 7 bytes per entry.
      const table = new Uint8Array(size * 7);
      const view = new DataView(table.buffer);
      // Object 0: free.
      table[0] = 0; view.setUint32(1, 0); view.setUint16(5, 65535);
      for (let i = 1; i < size; i++) {
        if (offs[i]) {
          table[i * 7] = 1; view.setUint32(i * 7 + 1, offs[i]); view.setUint16(i * 7 + 5, 0);
        }
      }
      for (const [id, sId, idx] of stmEntries) {
        table[id * 7] = 2; view.setUint32(id * 7 + 1, sId); view.setUint16(id * 7 + 5, idx);
      }
      // XRef stream points to itself.
      table[xrefId * 7] = 1; view.setUint32(xrefId * 7 + 1, pos); view.setUint16(xrefId * 7 + 5, 0);
      const xrefData = await deflate(table);
      const xrefDict = `<</Type/XRef/Size ${size}/W[1 4 2]/Root ${rootId} 0 R${infoId ? `/Info ${infoId} 0 R` : ""}${trailer}/ID[${idHex}${idHex}]/Filter/FlateDecode/Length ${xrefData.length}>>`;
      pushObj(xrefId, xrefDict, xrefData);
      parts.push(bin(`startxref\n${offs[xrefId]}\n%%EOF\n`));
      return { out: concat(parts), offs };
    }
  } else {
    objects.forEach((o, id) => { if (o) pushObj(id, o[0], o[1]); });
  }

  let xref = `xref\n0 ${objects.length}\n`;
  for (let id = 0; id < objects.length; id++) xref += offs[id] ? String(offs[id]).padStart(10, "0") + " 00000 n \n" : "0000000000 65535 f \n";
  const idBytes = deterministic
    ? new Uint8Array(await subtle().digest("SHA-256", concat(parts))).subarray(0, 16)
    : random(16);
  const idHex = `<${hex(idBytes)}>`;
  parts.push(bin(`${xref}trailer\n<</Size ${objects.length}/Root ${rootId} 0 R${infoId ? `/Info ${infoId} 0 R` : ""}${trailer}/ID[${idHex}${idHex}]>>\nstartxref\n${pos}\n%%EOF\n`));
  return { out: concat(parts), offs };
}

async function finalizeSignature(out, sigOff, sigDict, cfg) {
  const brIdx = sigDict.indexOf("/ByteRange[") + 11;
  const cIdx = sigDict.indexOf("/Contents<") + 9;
  const a = sigOff + cIdx;
  const b = a + cfg.maxBytes * 2 + 2;
  out.set(bin(`0 ${a} ${b} ${out.length - b}`), sigOff + brIdx);
  const signedBytes = concat([out.subarray(0, a), out.subarray(b)]);
  const digest = new Uint8Array(await subtle().digest(cfg.digest, signedBytes));
  const cms = bytes(await cfg.fn(digest), "what sign returns");
  if (cms.length > cfg.maxBytes) throw wrong(`the signature is longer than the ${cfg.maxBytes} bytes kept for it`, RangeError);
  out.set(bin(hex(cms)), a + 1);
  return out;
}

function buildIncrementalXref(changedIds, offs, size, rootId, infoId, prevXref, idHex) {
  const sorted = [...new Set(changedIds)].sort((a, b) => a - b);
  let xref = "xref\n";
  for (let i = 0; i < sorted.length;) {
    const start = sorted[i];
    let end = start + 1;
    while (i + 1 < sorted.length && sorted[i + 1] === end) i++, end++;
    i++;
    xref += `${start} ${end - start}\n`;
    for (let id = start; id < end; id++) xref += String(offs[id]).padStart(10, "0") + " 00000 n \n";
  }
  return `${xref}trailer\n<</Size ${size}/Root ${rootId} 0 R/Info ${infoId} 0 R/Prev ${prevXref}/ID[${idHex}${idHex}]>>\n`;
}

// ── PDF/A-1 /CIDSet generation & PDF/UA-2 namespace, Table 5 normalization, /SD destinations

function parseSfntNumGlyphs(raw) {
  if (!raw || raw.length < 12) return 0;
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const sig = v.getUint32(0);
  if (sig !== 0x00010000 && sig !== 0x74727565) return 0;
  const n = v.getUint16(4);
  if (12 + n * 16 > raw.length) return 0;
  for (let i = 0; i < n; i++) {
    const p = 12 + i * 16;
    if (raw[p] === 0x6d && raw[p + 1] === 0x61 && raw[p + 2] === 0x78 && raw[p + 3] === 0x70) {
      const off = v.getUint32(p + 8);
      if (off + 6 <= raw.length) return v.getUint16(off + 4);
    }
  }
  return 0;
}

function collectWCids(wStr, cids) {
  if (!wStr || !wStr.startsWith("[")) return;
  const inner = wStr.slice(1, -1);
  const toks = [];
  for (const m of inner.matchAll(/\[[^\]]*\]|-?\d+(?:\.\d+)?/g)) toks.push(m[0]);
  for (let i = 0; i < toks.length;) {
    const c = parseInt(toks[i], 10);
    if (Number.isNaN(c) || c < 0) { i++; continue; }
    const next = toks[i + 1];
    if (next?.startsWith("[")) {
      const count = (next.slice(1, -1).match(/-?\d+(?:\.\d+)?/g) ?? []).length;
      for (let k = 0; k < count && c + k <= 65535; k++) cids.add(c + k);
      i += 2;
    } else if (next != null && toks[i + 2] != null) {
      const c2 = Math.min(65535, parseInt(next, 10));
      if (!Number.isNaN(c2) && c2 >= c && c2 - c <= 65535) {
        for (let k = c; k <= c2; k++) cids.add(k);
      }
      i += 3;
    } else i++;
  }
}

function collectToUnicodeCids(txt, cids) {
  if (!txt) return;
  for (const blk of txt.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of blk[1].matchAll(/<([\da-fA-F]+)>\s*<[\da-fA-F]+>/g)) {
      const cid = parseInt(m[1], 16);
      if (cid >= 0 && cid <= 65535) cids.add(cid);
    }
  }
  for (const blk of txt.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of blk[1].matchAll(/<([\da-fA-F]+)>\s*<([\da-fA-F]+)>\s*(?:<|\[)/g)) {
      const a = parseInt(m[1], 16), b = Math.min(65535, parseInt(m[2], 16));
      if (a >= 0 && b >= a && b - a <= 65535) for (let k = a; k <= b; k++) cids.add(k);
    }
  }
}

/** Adds `/CIDSet` streams to every CIDFont `/FontDescriptor` for PDF/A-1 (`6.3.5-3`). */
async function addCidSets(objects, add) {
  const fdRefs = new Map();
  const trackFd = (dict, ownerId) => {
    for (const m of dict.matchAll(/\/FontDescriptor\s+(\d+)\s+0\s+R\b/g)) {
      const fd = +m[1];
      let s = fdRefs.get(fd);
      if (!s) fdRefs.set(fd, (s = new Set()));
      s.add(ownerId);
    }
  };
  objects.forEach((o, id) => { if (o?.[0]) trackFd(o[0], id); });

  const buildCidSet = async (fdId, cidDict, toUnicodeId) => {
    const fdObj = objects[fdId];
    if (!fdObj?.[0] || getEntry(fdObj[0], "CIDSet")) return 0;
    const cids = new Set([0]);
    const ff2Ref = /(\d+)\s+0\s+R/.exec(getEntry(fdObj[0], "FontFile2") ?? "");
    if (ff2Ref) {
      const ff2 = objects[+ff2Ref[1]];
      if (ff2?.[1]) {
        const raw = await decodeStreamData(ff2[0], ff2[1]);
        const ng = parseSfntNumGlyphs(raw);
        for (let g = 0; g < ng; g++) cids.add(g);
      }
    }
    if (cids.size <= 1) {
      collectWCids(getEntry(cidDict, "W"), cids);
      if (toUnicodeId && objects[toUnicodeId]?.[1]) {
        const raw = await decodeStreamData(objects[toUnicodeId][0], objects[toUnicodeId][1]);
        collectToUnicodeCids(latin1(raw), cids);
      }
    }
    let maxCid = 0;
    for (const c of cids) if (c > maxCid) maxCid = c;
    const bits = new Uint8Array((maxCid >> 3) + 1);
    for (const c of cids) bits[c >> 3] |= 0x80 >> (c & 7);
    const stream = bits.length > 64 ? await deflate(bits) : bits;
    const filter = bits.length > 64 ? "/Filter/FlateDecode" : "";
    const cidSetId = add(`<</Length ${stream.length}${filter}>>`, stream);
    return cidSetId;
  };

  const attach = async (objId, cidDict, toUnicodeId) => {
    const fdRef = /(\d+)\s+0\s+R/.exec(getEntry(cidDict, "FontDescriptor") ?? "");
    if (!fdRef) return cidDict;
    const fdId = +fdRef[1];
    const cidSetId = await buildCidSet(fdId, cidDict, toUnicodeId);
    if (!cidSetId) return cidDict;
    const users = fdRefs.get(fdId);
    // Clone shared FontDescriptors so non-CID WinAnsi fonts stay untouched.
    if (users && users.size > 1) {
      const cloned = setEntry(objects[fdId][0], "CIDSet", `${cidSetId} 0 R`);
      const newFd = add(cloned, null);
      users.delete(objId);
      return cidDict.replace(new RegExp(`/FontDescriptor\\s+${fdId}\\s+0\\s+R\\b`), `/FontDescriptor ${newFd} 0 R`);
    }
    objects[fdId][0] = setEntry(objects[fdId][0], "CIDSet", `${cidSetId} 0 R`);
    return cidDict;
  };

  const len = objects.length;
  for (let id = 1; id < len; id++) {
    const o = objects[id];
    if (!o?.[0]) continue;
    if (/\/Subtype\/CIDFontType[02]\b/.test(o[0]) && !/\/Subtype\/Type0\b/.test(o[0])) {
      o[0] = await attach(id, o[0], 0);
      continue;
    }
    if (!/\/Subtype\/Type0\b/.test(o[0])) continue;
    const tuRef = /(\d+)\s+0\s+R/.exec(getEntry(o[0], "ToUnicode") ?? "");
    const tuId = tuRef ? +tuRef[1] : 0;
    const desc = getEntry(o[0], "DescendantFonts");
    if (!desc) continue;
    const refM = /^\[\s*(\d+)\s+0\s+R\s*\]$/.exec(desc);
    if (refM) {
      const cidId = +refM[1];
      if (objects[cidId]?.[0] && /\/Subtype\/CIDFontType[02]\b/.test(objects[cidId][0])) {
        objects[cidId][0] = await attach(cidId, objects[cidId][0], tuId);
      }
    } else if (desc.startsWith("[<<")) {
      const inner = desc.slice(1, -1).trim();
      const updated = await attach(id, inner, tuId);
      if (updated !== inner) o[0] = setEntry(o[0], "DescendantFonts", `[${updated}]`);
    }
  }
}

const PDF2_ROLES = new Set([
  "Document", "DocumentFragment", "Part", "Sect", "Div", "Aside", "NonStruct", "P",
  "H", "H1", "H2", "H3", "H4", "H5", "H6", "Title", "FENote", "Sub", "Lbl", "Span",
  "Em", "Strong", "Link", "Annot", "Form", "Ruby", "RB", "RT", "RP", "Warichu", "WT", "WP",
  "L", "LI", "LBody", "Table", "TR", "TH", "TD", "THead", "TBody", "TFoot",
  "Caption", "Figure", "Formula", "Artifact",
]);
const INLINE_ROLES = new Set([
  "Span", "Quote", "Code", "Strong", "Em", "Sub", "Link", "Lbl",
  "Ruby", "RB", "RT", "RP", "Warichu", "WT", "WP", "Annot", "Form",
]);
const BLOCK_ROLES = new Set([
  "Document", "Part", "Sect", "Art", "Div", "Aside", "Nav", "Header", "Footer",
  "P", "H", "H1", "H2", "H3", "H4", "H5", "H6", "Title", "L", "Table",
  "BlockQuote", "Figure", "Caption", "Formula", "Note", "FENote",
]);

function splitPdfTokens(str) {
  const toks = [];
  let i = 0;
  const end = str.length;
  const skip = () => { while (i < end && /\s/.test(str[i])) i++; };
  while (i < end) {
    skip();
    if (i >= end) break;
    const start = i;
    const ch = str[i];
    if (ch === "(") {
      let depth = 0;
      while (i < end) {
        if (str[i] === "\\") i += 2;
        else if (str[i] === "(") depth++, i++;
        else if (str[i] === ")") { i++; if (!--depth) break; }
        else i++;
      }
    } else if (ch === "<") {
      if (str[i + 1] === "<") {
        let depth = 0;
        while (i < end) {
          if (str[i] === "(") {
            let pd = 0;
            while (i < end) {
              if (str[i] === "\\") i += 2;
              else if (str[i] === "(") pd++, i++;
              else if (str[i] === ")") { i++; if (!--pd) break; }
              else i++;
            }
          } else if (str[i] === "<" && str[i + 1] === "<") depth++, (i += 2);
          else if (str[i] === ">" && str[i + 1] === ">") { i += 2; if (!--depth) break; }
          else i++;
        }
      } else {
        const j = str.indexOf(">", i);
        i = j < 0 ? end : j + 1;
      }
    } else if (ch === "[") {
      let depth = 0;
      while (i < end) {
        if (str[i] === "[") depth++, i++;
        else if (str[i] === "]") { i++; if (!--depth) break; }
        else if (str[i] === "(") {
          let pd = 0;
          while (i < end) {
            if (str[i] === "\\") i += 2;
            else if (str[i] === "(") pd++, i++;
            else if (str[i] === ")") { i++; if (!--pd) break; }
            else i++;
          }
        } else i++;
      }
    } else if (ch === "/") {
      i++;
      while (i < end && !/[\s/<>[\]()]/.test(str[i])) i++;
    } else {
      while (i < end && !/[\s/<>[\]()]/.test(str[i])) i++;
    }
    toks.push(str.slice(start, i));
  }
  return toks;
}

function parseKItems(kStr) {
  if (!kStr) return [];
  const rawToks = kStr.startsWith("[") && kStr.endsWith("]") ? splitPdfTokens(kStr.slice(1, -1)) : splitPdfTokens(kStr);
  const items = [];
  for (let i = 0; i < rawToks.length;) {
    const t = rawToks[i];
    if (/^\d+$/.test(t) && rawToks[i + 1] === "0" && rawToks[i + 2] === "R") {
      items.push({ kind: "elem", id: +t });
      i += 3;
    } else if (/^\d+$/.test(t)) {
      items.push({ kind: "mcid", mcid: +t });
      i++;
    } else if (t.startsWith("<<")) {
      const type = getEntry(t, "Type");
      if (type === "/OBJR") {
        items.push({ kind: "objr", raw: t });
      } else {
        const pgM = /(\d+)\s+0\s+R/.exec(getEntry(t, "Pg") ?? "");
        const stmM = /(\d+)\s+0\s+R/.exec(getEntry(t, "Stm") ?? "");
        const mcid = +(getEntry(t, "MCID") ?? -1);
        items.push({ kind: "mcr", raw: t, pg: pgM ? +pgM[1] : 0, stm: stmM ? +stmM[1] : 0, mcid });
      }
      i++;
    } else i++;
  }
  return items;
}

function formatKItems(items) {
  if (!items.length) return null;
  const parts = items.map((it) => {
    if (it.kind === "elem") return `${it.id} 0 R`;
    if (it.kind === "mcid") return String(it.mcid);
    return it.raw;
  });
  return parts.length === 1 ? parts[0] : `[${parts.join(" ")}]`;
}

function extractMcidPositions(streamText) {
  const out = [];
  const stack = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  const mul = (m1, m2) => [
    m1[0] * m2[0] + m1[1] * m2[2], m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2], m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4], m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
  const pt = (m, x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
  const seen = new Set();
  const re = /\/[\w.+-]+\s*<<\/MCID\s+(\d+)\s*>>\s*BDC|\/[\w.+-]+\s+BMC|\bEMC\b|\bq\b|\bQ\b|\bBT\b|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(cm|Tm)|(-?[\d.]+)\s+(-?[\d.]+)\s+(Td|TD|m)/g;
  let curMcid = -1;
  const mcStack = [];
  for (const m of streamText.matchAll(re)) {
    const tok = m[0];
    if (m[1] != null) {
      mcStack.push(curMcid);
      curMcid = +m[1];
    } else if (tok.endsWith("BMC")) {
      mcStack.push(curMcid);
      curMcid = -1;
    } else if (tok === "EMC") {
      curMcid = mcStack.length ? mcStack.pop() : -1;
    } else if (tok === "q") {
      stack.push(ctm.slice());
    } else if (tok === "Q") {
      if (stack.length) ctm = stack.pop();
    } else if (tok === "BT") {
      tm = [1, 0, 0, 1, 0, 0];
      tlm = [1, 0, 0, 1, 0, 0];
    } else if (m[8] === "cm") {
      ctm = mul([+m[2], +m[3], +m[4], +m[5], +m[6], +m[7]], ctm);
    } else if (m[8] === "Tm") {
      tm = [+m[2], +m[3], +m[4], +m[5], +m[6], +m[7]];
      tlm = tm.slice();
      if (curMcid >= 0 && !seen.has(curMcid)) {
        seen.add(curMcid);
        const [x, y] = pt(ctm, tm[4], tm[5]);
        out.push({ mcid: curMcid, x, y });
      }
    } else if (m[11] === "Td" || m[11] === "TD") {
      tlm = mul([1, 0, 0, 1, +m[9], +m[10]], tlm);
      tm = tlm.slice();
      if (curMcid >= 0 && !seen.has(curMcid)) {
        seen.add(curMcid);
        const [x, y] = pt(ctm, tm[4], tm[5]);
        out.push({ mcid: curMcid, x, y });
      }
    } else if (m[11] === "m" && curMcid >= 0 && !seen.has(curMcid)) {
      seen.add(curMcid);
      const [x, y] = pt(ctm, +m[9], +m[10]);
      out.push({ mcid: curMcid, x, y });
    }
  }
  return out;
}

/** Upgrades a tagged PDF for PDF/UA-2: PDF 2.0 namespace (`8.2.5.2-2`), `Table 5` normalization, and `/SD` structure destinations (`8.8-1`). */
async function upgradePdfUa2(objects, catalog, add, pages) {
  const srRef = /(\d+)\s+0\s+R/.exec(getEntry(catalog, "StructTreeRoot") ?? "");
  if (!srRef) return;
  const srId = +srRef[1];
  let srDict = objects[srId]?.[0];
  if (!srDict) return;

  // 1. Attach PDF 2.0 standard structure namespace to StructTreeRoot and Document/PDF 2.0 elements (8.2.5.2-2).
  let ns2Id = 0;
  const existingNs = getEntry(srDict, "Namespaces");
  if (existingNs) {
    for (const m of existingNs.matchAll(/(\d+)\s+0\s+R/g)) {
      if (objects[+m[1]]?.[0]?.includes("http://iso.org/pdf2/ssn")) { ns2Id = +m[1]; break; }
    }
  }
  if (!ns2Id) {
    ns2Id = add("<</Type/Namespace/NS(http://iso.org/pdf2/ssn)>>");
    srDict = appendArrayEntry(srDict, "Namespaces", `${ns2Id} 0 R`);
  }

  // Parse ParentTree /Nums into a mutable map.
  const ptRef = /(\d+)\s+0\s+R/.exec(getEntry(srDict, "ParentTree") ?? "");
  const ptId = ptRef ? +ptRef[1] : 0;
  const ptMap = new Map();
  if (ptId && objects[ptId]?.[0]) {
    const nums = getEntry(objects[ptId][0], "Nums");
    if (nums && nums.startsWith("[")) {
      const toks = splitPdfTokens(nums.slice(1, -1));
      for (let i = 0; i < toks.length;) {
        const key = parseInt(toks[i++], 10);
        if (toks[i]?.startsWith("[")) {
          const refs = [...toks[i++].matchAll(/(\d+)\s+0\s+R/g)].map((m) => +m[1]);
          ptMap.set(key, { type: "array", refs });
        } else if (/^\d+$/.test(toks[i] ?? "") && toks[i + 1] === "0" && toks[i + 2] === "R") {
          ptMap.set(key, { type: "ref", id: +toks[i] });
          i += 3;
        }
      }
    }
  }

  const pageSp = new Map();
  for (const pId of pages) {
    const sp = getEntry(objects[pId]?.[0] ?? "", "StructParents");
    if (sp != null) pageSp.set(pId, +sp);
  }
  const stmSp = new Map();
  objects.forEach((o, id) => {
    if (!o?.[0] || !/\/Subtype\/Form\b/.test(o[0])) return;
    const sp = getEntry(o[0], "StructParent");
    if (sp != null) stmSp.set(id, +sp);
  });

  const updatePtOwner = (pg, stm, mcid, newOwnerId) => {
    if (mcid < 0) return;
    const spKey = stm ? stmSp.get(stm) : pageSp.get(pg);
    if (spKey == null) return;
    const entry = ptMap.get(spKey);
    if (entry?.type === "array" && mcid < entry.refs.length) entry.refs[mcid] = newOwnerId;
  };

  // Collect all reachable StructElem objects.
  const roleOf = (id) => getEntry(objects[id]?.[0] ?? "", "S")?.slice(1) ?? "";
  const pgOf = (id) => {
    const m = /(\d+)\s+0\s+R/.exec(getEntry(objects[id]?.[0] ?? "", "Pg") ?? "");
    return m ? +m[1] : 0;
  };
  const setRole = (id, role) => {
    objects[id][0] = setEntry(objects[id][0], "S", `/${role}`);
    if (PDF2_ROLES.has(role)) objects[id][0] = setEntry(objects[id][0], "NS", `${ns2Id} 0 R`);
  };
  const parentOf = (id) => {
    const m = /(\d+)\s+0\s+R/.exec(getEntry(objects[id]?.[0] ?? "", "P") ?? "");
    return m ? +m[1] : 0;
  };
  const newElem = (role, parentId, pgId) => {
    const d = `<</S/${role}/P ${parentId} 0 R${pgId ? `/Pg ${pgId} 0 R` : ""}${PDF2_ROLES.has(role) ? `/NS ${ns2Id} 0 R` : ""}>>`;
    return add(d);
  };

  const docRef = /(\d+)\s+0\s+R/.exec(getEntry(srDict, "K") ?? "");
  const docId = docRef ? +docRef[1] : 0;
  const order = [];
  const visited = new Set();
  const collect = (id) => {
    if (!id || visited.has(id) || !objects[id]?.[0]) return;
    visited.add(id);
    const items = parseKItems(getEntry(objects[id][0], "K"));
    for (const it of items) if (it.kind === "elem") collect(it.id);
    order.push(id);
  };
  collect(docId);

  // Attach PDF 2.0 /NS to every PDF 2.0 standard element.
  for (const id of order) {
    const role = roleOf(id);
    if (PDF2_ROLES.has(role)) objects[id][0] = setEntry(objects[id][0], "NS", `${ns2Id} 0 R`);
  }

  // Helper to resolve nearest non-Div ancestor role (PDF/UA-2 treats Div as transparent for Caption ownership).
  const nonDivAncestorRole = (id) => {
    let p = parentOf(id);
    for (let k = 0; k < 64 && p && p !== srId; k++) {
      const r = roleOf(p);
      if (r !== "Div") return r;
      p = parentOf(p);
    }
    return "";
  };

  // Pass 1: Normalize stray <Caption> and <P> containing block-level elements (bottom-up).
  for (const id of order) {
    const role = roleOf(id);
    if (role === "Caption") {
      const anc = nonDivAncestorRole(id);
      if (anc !== "Table" && anc !== "Figure" && anc !== "Formula") setRole(id, "P");
    } else if (role === "P") {
      const items = parseKItems(getEntry(objects[id][0], "K"));
      if (items.some((it) => it.kind === "elem" && BLOCK_ROLES.has(roleOf(it.id)))) setRole(id, "Div");
    }
  }

  // Pass 2: Normalize parent-child structure rules (Table 5 & 8.2.5.27-1).
  const wrapRun = (parentId, parentPg, run, asListItem) => {
    let wrapPg = parentPg;
    for (const it of run) {
      if (it.kind === "mcr" && it.pg) { wrapPg = it.pg; break; }
      if (it.kind === "elem" && pgOf(it.id)) { wrapPg = pgOf(it.id); break; }
    }
    let containerId, bodyId;
    if (asListItem) {
      containerId = newElem("LI", parentId, 0);
      bodyId = newElem("LBody", containerId, wrapPg);
    } else {
      containerId = bodyId = newElem("P", parentId, wrapPg);
    }
    const kids = [];
    for (const it of run) {
      if (it.kind === "elem") {
        objects[it.id][0] = setEntry(objects[it.id][0], "P", `${bodyId} 0 R`);
        kids.push(it);
      } else if (it.kind === "mcid") {
        if (parentPg && wrapPg && parentPg !== wrapPg) {
          kids.push({ kind: "mcr", raw: `<</Type/MCR/Pg ${parentPg} 0 R/MCID ${it.mcid}>>`, pg: parentPg, stm: 0, mcid: it.mcid });
        } else kids.push(it);
        updatePtOwner(parentPg, 0, it.mcid, bodyId);
      } else if (it.kind === "mcr") {
        kids.push(it);
        updatePtOwner(it.pg || parentPg, it.stm, it.mcid, bodyId);
      } else kids.push(it);
    }
    objects[bodyId][0] = setEntry(objects[bodyId][0], "K", formatKItems(kids));
    if (asListItem) objects[containerId][0] = setEntry(objects[containerId][0], "K", `${bodyId} 0 R`);
    return { kind: "elem", id: containerId };
  };

  const NO_CONTENT_PARENTS = new Set(["Document", "Part", "Sect", "Art", "BlockQuote"]);
  for (const id of order) {
    const role = roleOf(id);
    const parentPg = pgOf(id);
    let items = parseKItems(getEntry(objects[id][0], "K"));
    if (!items.length) continue;
    let changed = false;

    const wrapContent = NO_CONTENT_PARENTS.has(role) || (role === "Div" && NO_CONTENT_PARENTS.has(nonDivAncestorRole(id)));
    if (wrapContent) {
      const next = [];
      let run = [];
      const flush = () => {
        if (!run.length) return;
        next.push(wrapRun(id, parentPg, run, false));
        run = [];
        changed = true;
      };
      for (const it of items) {
        const mustWrap = it.kind === "mcid" || it.kind === "mcr" || (it.kind === "elem" && INLINE_ROLES.has(roleOf(it.id)));
        if (mustWrap) run.push(it);
        else { flush(); next.push(it); }
      }
      flush();
      items = next;
    } else if (role === "L") {
      const next = [];
      let run = [];
      const flush = () => {
        if (!run.length) return;
        next.push(wrapRun(id, parentPg, run, true));
        run = [];
        changed = true;
      };
      for (const it of items) {
        const isLi = it.kind === "elem" && (roleOf(it.id) === "LI" || roleOf(it.id) === "Caption" || roleOf(it.id) === "L");
        if (isLi) { flush(); next.push(it); }
        else run.push(it);
      }
      flush();
      items = next;
    }

    // Ensure any <Caption> child of Table/Figure/Formula is first or last child (8.2.5.27-1).
    if (items.length > 2) {
      const capIdx = items.findIndex((it) => it.kind === "elem" && roleOf(it.id) === "Caption");
      if (capIdx > 0 && capIdx < items.length - 1) {
        const [cap] = items.splice(capIdx, 1);
        if (capIdx < items.length / 2) items.unshift(cap);
        else items.push(cap);
        changed = true;
      }
    }

    if (changed) {
      objects[id][0] = setEntry(objects[id][0], "K", formatKItems(items));
    }
  }

  // Write updated StructTreeRoot and ParentTree.
  objects[srId][0] = srDict;
  if (ptId && objects[ptId]?.[0]) {
    const out = [];
    for (const [key, entry] of [...ptMap.entries()].sort((a, b) => a[0] - b[0])) {
      if (entry.type === "array") out.push(`${key}[${entry.refs.map((r) => `${r} 0 R`).join(" ")}]`);
      else out.push(`${key} ${entry.id} 0 R`);
    }
    objects[ptId][0] = `<</Nums[${out.join(" ")}]>>`;
  }

  // 3. Upgrade internal /Dest destinations to PDF 2.0 structure destinations /SD (8.8-1).
  const pageFirstElem = new Map();
  for (const id of order) {
    if (id === docId) continue;
    const pg = pgOf(id);
    if (pg && !pageFirstElem.has(pg)) pageFirstElem.set(pg, id);
  }
  const pagePositions = new Map();
  const getPagePositions = async (pgId) => {
    if (pagePositions.has(pgId)) return pagePositions.get(pgId);
    const cEntry = getEntry(objects[pgId]?.[0] ?? "", "Contents");
    const list = [];
    if (cEntry) {
      const cRefs = [...cEntry.matchAll(/(\d+)\s+0\s+R/g)].map((m) => +m[1]);
      for (const cid of cRefs) {
        const co = objects[cid];
        if (!co?.[1]) continue;
        const raw = await decodeStreamData(co[0], co[1]);
        list.push(...extractMcidPositions(latin1(raw)));
      }
    }
    pagePositions.set(pgId, list);
    return list;
  };
  const resolveTargetElem = async (destStr) => {
    const pm = /^\[\s*(\d+)\s+0\s+R\s*\/(\w+)(?:\s+(-?[\d.]+|null))?(?:\s+(-?[\d.]+|null))?/.exec(destStr ?? "");
    if (!pm) return 0;
    const pgId = +pm[1];
    const targetY = pm[2] === "XYZ" && pm[4] && pm[4] !== "null" ? +pm[4] : pm[2] === "FitH" && pm[3] && pm[3] !== "null" ? +pm[3] : null;
    const spKey = pageSp.get(pgId);
    const ptEntry = spKey != null ? ptMap.get(spKey) : null;
    if (targetY != null && ptEntry?.type === "array") {
      const positions = await getPagePositions(pgId);
      let best = null, bestDist = Infinity;
      for (const pos of positions) {
        const dist = Math.abs(pos.y - targetY);
        if (dist < bestDist) { bestDist = dist; best = pos; }
      }
      if (best && best.mcid < ptEntry.refs.length && ptEntry.refs[best.mcid]) return ptEntry.refs[best.mcid];
    }
    return pageFirstElem.get(pgId) ?? docId;
  };
  for (let id = 1; id < objects.length; id++) {
    const o = objects[id];
    if (!o?.[0]) continue;
    const isLink = /\/Subtype\/Link\b/.test(o[0]);
    const isOutline = !!getEntry(o[0], "Title") && !!getEntry(o[0], "Parent") && !/\/Type\/StructElem\b/.test(o[0]);
    if (!isLink && !isOutline) continue;
    const dest = getEntry(o[0], "Dest");
    if (!dest) continue;
    const elemId = await resolveTargetElem(dest);
    if (!elemId) continue;
    let d = setEntry(o[0], "Dest", null);
    d = setEntry(d, "A", `<</S/GoTo/SD[${elemId} 0 R /Fit]>>`);
    o[0] = d;
  }
}

// ── all at once

const RELATIONS = ["Data", "Alternative", "Source", "Supplement", "Unspecified"];
const VALID_PRINTING = new Set([true, false, "none", "lowResolution", "highResolution"]);

/**
 * Writes the PDF anew with attachments, PDF/A, PDF/UA, PDF 2.0, navigation, metadata, AcroForm, encryption and signing.
 * @param {Uint8Array} pdf
 */
export async function post(pdf, opts = {}) {
  const {
    attachments = [], metadata, encryption, sign,
    pageLabels, dests, openAction, viewerPreferences, outline,
    outputIntent, iccProfile, pdfVersion, objectStreams, widgets,
  } = opts;
  await ensureCrypto();
  const input = bytes(pdf, "the PDF");
  const parsed = await read(input);
  let { objects, head, rootId, infoId, size: prevSize, startXref: prevStartXref, usedXRefStream } = parsed;
  const sigCfg = sign ? normalizeSign(sign) : null;

  // Incremental signing appends ONLY new/updated objects so earlier /ByteRange signatures remain intact.
  if (sigCfg?.incremental) {
    const pages = pageIds(objects, objects[rootId][0]);
    const pNum = sigCfg.visible?.page ?? 1;
    if (!Number.isInteger(pNum) || pNum < 1 || pNum > pages.length) throw wrong(`sign.visible.page ${pNum} is outside 1..${pages.length}`, RangeError);
    const pId = pages[pNum - 1];
    let catalog = objects[rootId][0];
    let nextId = prevSize;
    const newObjs = new Map();
    const addInc = (dict, data = null) => { const id = nextId++; newObjs.set(id, [dict, data]); return id; };
    const sigId = nextId++;
    const hasPdfA = /pdfaid:part/.test(latin1(input));
    const apId = buildSigAP(addInc, sigCfg.visible, !hasPdfA);
    const fName = sigCfg.fieldName ?? nextSigFieldName(objects);
    const rectStr = sigCfg.visible?.rect ? `[${sigCfg.visible.rect.map(fmtNum).join(" ")}]` : "[0 0 0 0]";
    const fieldId = addInc(`<</Type/Annot/Subtype/Widget/FT/Sig/T${pdfStr(fName)}/V ${sigId} 0 R/Rect${rectStr}/F 132/P ${pId} 0 R/AP<</N ${apId} 0 R>>>>`);
    const pageDict = appendArrayEntry(objects[pId][0], "Annots", `${fieldId} 0 R`);
    newObjs.set(pId, [pageDict, objects[pId][1]]);
    let af = getEntry(catalog, "AcroForm") ?? "<<>>";
    af = appendArrayEntry(af, "Fields", `${fieldId} 0 R`);
    af = setEntry(af, "SigFlags", "3");
    catalog = setEntry(catalog, "AcroForm", af);
    if (sigCfg.certify) catalog = setEntry(catalog, "Perms", `<</DocMDP ${sigId} 0 R>>`);
    if (sigCfg.dss) {
      const dssId = buildDSS(addInc, sigCfg.dss);
      if (dssId) catalog = setEntry(catalog, "DSS", `${dssId} 0 R`);
    }
    newObjs.set(rootId, [catalog, null]);
    const sigDict = buildSigDict(sigCfg);
    newObjs.set(sigId, [sigDict, null]);

    const parts = [input];
    let pos = input.length;
    if (pos && input[pos - 1] !== 10) { parts.push(bin("\n")); pos++; }
    const offs = [];
    for (const [id, [dict, data]] of [...newObjs].sort((a, b) => a[0] - b[0])) {
      offs[id] = pos;
      const list = [bin(`${id} 0 obj\n${dict}${data ? "stream\n" : ""}`), ...(data ? [data, bin("\nendstream")] : []), bin("\nendobj\n")];
      for (const b of list) parts.push(b), (pos += b.length);
    }
    const idBytes = new Uint8Array(await subtle().digest("SHA-256", concat(parts))).subarray(0, 16);
    const idHex = `<${hex(idBytes)}>`;
    if (usedXRefStream) {
      const xrefId = nextId++;
      offs[xrefId] = pos;
      const changed = [...newObjs.keys(), xrefId].sort((a, b) => a - b);
      const indexNums = [], tableRows = [];
      for (let i = 0; i < changed.length;) {
        const start = changed[i];
        let end = start + 1;
        while (i + 1 < changed.length && changed[i + 1] === end) i++, end++;
        i++;
        indexNums.push(start, end - start);
        for (let id = start; id < end; id++) {
          const row = new Uint8Array(7);
          const v = new DataView(row.buffer);
          row[0] = 1; v.setUint32(1, offs[id]); v.setUint16(5, 0);
          tableRows.push(row);
        }
      }
      const xrefData = await deflate(concat(tableRows));
      const xrefDict = `<</Type/XRef/Size ${nextId}/Index[${indexNums.join(" ")}]/W[1 4 2]/Root ${rootId} 0 R/Info ${infoId} 0 R/Prev ${prevStartXref}/ID[${idHex}${idHex}]/Filter/FlateDecode/Length ${xrefData.length}>>`;
      parts.push(bin(`${xrefId} 0 obj\n${xrefDict}stream\n`), xrefData, bin(`\nendstream\nendobj\nstartxref\n${pos}\n%%EOF\n`));
    } else {
      parts.push(bin(buildIncrementalXref([...newObjs.keys()], offs, nextId, rootId, infoId, prevStartXref, idHex) + `startxref\n${pos}\n%%EOF\n`));
    }
    const out = concat(parts);
    return finalizeSignature(out, offs[sigId] + `${sigId} 0 obj\n`.length, sigDict, sigCfg);
  }

  const add = (dict, data = null) => objects.push([dict, data]) - 1;
  let catalog = objects[rootId][0];
  let info = objects[infoId]?.[0] ?? "<<>>";
  const deterministic = metadata?.creationDate === null || (metadata?.creationDate === undefined && !getEntry(info, "CreationDate"));

  // Apply metadata dictionary overrides (producer, modDate, lang).
  if (metadata?.producer != null) info = setEntry(info, "Producer", pdfStr(metadata.producer));
  if (metadata?.modDate !== undefined) {
    info = setEntry(info, "ModDate", metadata.modDate ? `(${formatPdfDate(metadata.modDate)})` : null);
  }
  if (metadata?.creationDate === null) info = setEntry(info, "CreationDate", null);
  else if (metadata?.creationDate instanceof Date) info = setEntry(info, "CreationDate", `(${formatPdfDate(metadata.creationDate)})`);
  if (objects[infoId]) objects[infoId][0] = info;
  else infoId = add(info);
  if (metadata?.lang != null) catalog = setEntry(catalog, "Lang", pdfStr(metadata.lang));

  // Standards validation.
  const pdfa = metadata?.pdfa;
  const level = !pdfa ? "" : pdfa === true ? (attachments.length ? "3b" : "2b") : String(pdfa).toLowerCase();
  if (level && !/^(?:1[ab]|[23][abu]|4[ef]?)$/.test(level)) {
    throw wrong(`unknown metadata.pdfa "${pdfa}"; use "1a", "1b", "2a", "2b", "2u", "3a", "3b", "3u", "4", "4e" or "4f"`);
  }
  const pdfuaRaw = metadata?.pdfua;
  const uaPart = !pdfuaRaw ? 0 : (pdfuaRaw === 2 || pdfuaRaw === "2") ? 2 : (pdfuaRaw === true || pdfuaRaw === 1 || pdfuaRaw === "1") ? 1 : (() => { throw wrong(`unknown metadata.pdfua "${pdfuaRaw}"; use true, 1 or 2`); })();
  if (level && encryption) throw wrong("PDF/A does not allow encryption", RangeError);
  if (level[0] === "1" && attachments.length) throw wrong('PDF/A-1 allows no attachments');
  if (level[0] === "2" && attachments.length) throw wrong('PDF/A-2 allows no attachments; use metadata.pdfa "3b"');
  if (level === "4" && attachments.length) throw wrong('PDF/A-4 allows no arbitrary attachments; use metadata.pdfa "4f"');

  // PDF header version.
  const requestedVer = pdfVersion ?? metadata?.pdfVersion ?? metadata?.version;
  const version = requestedVer ?? ((level[0] === "4" || uaPart === 2) ? "2.0" : level[0] === "1" ? "1.4" : "");
  if (version && !/^(1\.4|1\.7|2\.0)$/.test(version)) throw wrong(`unsupported PDF version "${version}"`);
  if ((level[0] === "4" || uaPart === 2) && version !== "2.0") throw wrong("PDF/A-4 and PDF/UA-2 require PDF 2.0", RangeError);
  if (version) head = setHeaderVersion(head, version);
  const isPdf20 = version === "2.0" || latin1(head.subarray(0, 8)) === "%PDF-2.0";

  // Verify /MarkInfo + /StructTreeRoot for PDF/UA and PDF/A-1a/2a/3a.
  const needsTagged = !!uaPart || level[1] === "a";
  if (needsTagged) {
    const mi = getEntry(catalog, "MarkInfo");
    const sr = getEntry(catalog, "StructTreeRoot");
    if (!mi || !/\/Marked\s+true\b/.test(mi) || !sr) {
      throw wrong(`${uaPart ? "PDF/UA" : "PDF/A-" + level} requires a tagged PDF with /MarkInfo <</Marked true>> and /StructTreeRoot`, RangeError);
    }
  }

  // Attachments.
  const fixedModDate = metadata?.modDate ? formatPdfDate(metadata.modDate) : deterministic ? "D:19700101000000Z" : formatPdfDate(new Date());
  let invoice;
  const files = [...attachments].map((a) => {
    if (!a?.name || typeof a.name !== "string") throw wrong("an attachment needs a name");
    if (a.data == null) throw wrong(`the attachment "${a.name}" has no data`);
    const relation = a.relationship ?? "Alternative";
    if (!RELATIONS.includes(relation)) throw wrong(`unknown relationship "${relation}"`);
    const data = bytes(a.data, `attachment "${a.name}"`);
    if (/^(factur-x|xrechnung)\.xml$/i.test(a.name)) invoice ??= { name: a.name, data };
    const type = pdfName(a.mimeType ?? "application/octet-stream");
    const modDateStr = a.modDate ? formatPdfDate(a.modDate) : fixedModDate;
    const file = add(`<</Type/EmbeddedFile/Subtype/${type}/Params<</Size ${data.length}/ModDate(${modDateStr})>>/Length ${data.length}>>`, data);
    return [a.name, add(`<</Type/Filespec/F${text(a.name)}/UF${text(a.name)}/AFRelationship/${relation}${a.description ? "/Desc" + text(a.description) : ""}/EF<</F ${file} 0 R/UF ${file} 0 R>>>>`)];
  });
  if (files.length) {
    files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0]));
    catalog = setEntry(catalog, "AF", `[${files.map((f) => f[1] + " 0 R").join(" ")}]`);
    let names = getEntry(catalog, "Names") ?? "<<>>";
    names = setEntry(names, "EmbeddedFiles", `<</Names[${files.map(([name, id]) => `${text(name)}${id} 0 R`).join("")}]>>`);
    catalog = setEntry(catalog, "Names", names);
  }

  // Fonts & page checks for PDF/A and PDF/UA.
  if (level || uaPart) {
    for (const o of objects) {
      if (!o?.[0]) continue;
      const base = /^<<\/Type\/Font\/Subtype\/Type1\/BaseFont\/([\w-]+)/.exec(o[0]);
      if (base) throw wrong(`${level ? "PDF/A" : "PDF/UA"} needs every font in the file, and "${base[1]}" is not; give all text a font of its own with @font-face or "fonts" (@pdfs/blood-pdf-fonts)`);
      if (level && o[0].startsWith("<</Type/Page/")) {
        if (!getEntry(o[0], "Resources")) o[0] = o[0].replace("/Contents ", "/Resources 3 0 R/Contents ");
        o[0] = o[0].replaceAll("/Subtype/Link/", "/Subtype/Link/F 4/");
      }
    }
    if (level[0] === "1") await addCidSets(objects, add);
    if (level[1] === "u" || level[1] === "a") {
      for (const o of objects) {
        if (!o?.[0] || !/\/Type\/Font\b/.test(o[0]) || /\/Subtype\/CIDFontType/.test(o[0])) continue;
        if (/\/Subtype\/(Type0|Type3)\b/.test(o[0]) && !/\/ToUnicode\b/.test(o[0])) {
          throw wrong(`PDF/A-${level} requires /ToUnicode on embedded fonts`, RangeError);
        }
      }
    }
    if (uaPart) {
      if (!getEntry(catalog, "ViewerPreferences")) catalog = setEntry(catalog, "ViewerPreferences", "<</DisplayDocTitle true>>");
      if (!getEntry(catalog, "Lang")) catalog = setEntry(catalog, "Lang", "(und)");
      if (level && !value(info, "Title")) {
        info = setEntry(info, "Title", "(Document)");
        objects[infoId][0] = info;
      }
    }
  }

  // OutputIntent (custom/CMYK profile or accurate piecewise sRGB TRC profile for PDF/A).
  const customIntent = outputIntent ?? metadata?.outputIntent ?? iccProfile ?? metadata?.iccProfile;
  if (customIntent || level) {
    const oi = customIntent
      ? parseOutputIntent(customIntent, !!level)
      : { data: srgbIcc(), n: 3, identifier: "sRGB", info: "sRGB", subtype: "GTS_PDFA1" };
    const iccId = add(`<</N ${oi.n}/Length ${oi.data.length}>>`, oi.data);
    let oiDict = `<</Type/OutputIntent/S/${oi.subtype}/OutputConditionIdentifier${pdfStr(oi.identifier)}/Info${pdfStr(oi.info)}`;
    if (oi.registryName) oiDict += `/RegistryName${pdfStr(oi.registryName)}`;
    if (oi.condition) oiDict += `/OutputCondition${pdfStr(oi.condition)}`;
    oiDict += `/DestOutputProfile ${iccId} 0 R>>`;
    catalog = setEntry(catalog, "OutputIntents", `[${oiDict}]`);
  }

  // XMP metadata (for PDF/A, PDF/UA, extended metadata fields, or explicit unencrypted metadata flag).
  let metaId = 0;
  const needXmp = !!(level || uaPart || metadata?.lang != null || metadata?.modDate !== undefined || metadata?.producer != null || metadata?.custom || encryption?.encryptMetadata === false);
  if (needXmp) {
    const meta = encoder.encode(xmp(info, value(catalog, "Lang"), level, invoice, uaPart, metadata?.custom));
    metaId = add(`<</Type/Metadata/Subtype/XML/Length ${meta.length}>>`, meta);
    catalog = setEntry(catalog, "Metadata", `${metaId} 0 R`);
  }

  // Navigation: pageLabels, dests, openAction, viewerPreferences, outline.
  const pages = pageIds(objects, catalog);
  if (pageLabels?.length) catalog = setEntry(catalog, "PageLabels", buildPageLabels(pageLabels));
  if (dests && typeof dests === "object") {
    const entries = Object.entries(dests).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0]));
    if (entries.length) {
      let names = getEntry(catalog, "Names") ?? "<<>>";
      names = setEntry(names, "Dests", `<</Names[${entries.map(([k, v]) => `${pdfStr(k)}${makeDest(pages, v)}`).join("")}]>>`);
      catalog = setEntry(catalog, "Names", names);
    }
  }
  if (openAction != null) catalog = setEntry(catalog, "OpenAction", makeDest(pages, openAction));
  if (viewerPreferences && typeof viewerPreferences === "object") {
    catalog = applyViewerPreferences(catalog, viewerPreferences);
  }
  if (Array.isArray(outline)) {
    const outId = buildOutline(objects, add, pages, outline);
    catalog = setEntry(catalog, "Outlines", `${outId} 0 R`);
  } else if (outline && typeof outline === "object" && Array.isArray(outline.items)) {
    const outId = buildOutline(objects, add, pages, outline.items);
    catalog = setEntry(catalog, "Outlines", `${outId} 0 R`);
  }

  // Optional AcroForm widgets.
  if (widgets?.length) catalog = applyAcroForm(objects, catalog, pages, add, widgets);

  // Digital signature field (added before encryption so widget/AP/DSS are encrypted normally; /Sig /Contents stays plain).
  let sigId = 0, sigDict = "";
  if (sigCfg) {
    sigId = objects.push(null) - 1;
    const pNum = sigCfg.visible?.page ?? 1;
    if (!Number.isInteger(pNum) || pNum < 1 || pNum > pages.length) throw wrong(`sign.visible.page ${pNum} is outside 1..${pages.length}`, RangeError);
    const page = pages[pNum - 1], p = objects[page];
    const ap = buildSigAP(add, sigCfg.visible, !level);
    const srEntry = getEntry(catalog, "StructTreeRoot");
    const sr = srEntry ? +/(\d+)\s+0\s+R/.exec(srEntry)?.[1] : 0;
    const nk = sr && +/\/ParentTreeNextKey (\d+)/.exec(objects[sr][0])[1];
    const fName = sigCfg.fieldName ?? nextSigFieldName(objects);
    const rectStr = sigCfg.visible?.rect ? `[${sigCfg.visible.rect.map(fmtNum).join(" ")}]` : "[0 0 0 0]";
    // PDF/UA-2 8.9.2.4.13-1: a widget annotation of zero height and width shall be an artifact (no <Form> / StructParent).
    const isZeroWidget = !sigCfg.visible?.rect || sigCfg.visible.rect[0] === sigCfg.visible.rect[2] || sigCfg.visible.rect[1] === sigCfg.visible.rect[3];
    const tagSig = sr && !(uaPart === 2 && isZeroWidget);
    const field = add(`<</Type/Annot/Subtype/Widget/FT/Sig/T${pdfStr(fName)}/V ${sigId} 0 R/Rect${rectStr}/F 132/P ${page} 0 R/AP<</N ${ap} 0 R>>${tagSig ? `/TU(Signature)/StructParent ${nk}` : ""}>>`);
    if (tagSig) {
      const s = objects[sr][0], pt = +/\/ParentTree (\d+) 0 R/.exec(s)[1], doc = +/\/K (\d+) 0 R/.exec(s)[1];
      const form = add(`<</Type/StructElem/S/Form/P ${doc} 0 R/K<</Type/OBJR/Obj ${field} 0 R/Pg ${page} 0 R>>>>`);
      objects[doc][0] = objects[doc][0].includes("/K[") ? objects[doc][0].replace(/\]>>$/, ` ${form} 0 R]>>`) : objects[doc][0].slice(0, -2) + `/K[${form} 0 R]>>`;
      objects[sr][0] = s.replace(`/ParentTreeNextKey ${nk}`, `/ParentTreeNextKey ${nk + 1}`);
      objects[pt][0] = objects[pt][0].replace(/\]>>$/, ` ${nk} ${form} 0 R]>>`);
    }
    p[0] = appendArrayEntry(p[0], "Annots", `${field} 0 R`, true);
    let af = getEntry(catalog, "AcroForm") ?? "<<>>";
    af = appendArrayEntry(af, "Fields", `${field} 0 R`);
    af = setEntry(af, "SigFlags", "3");
    catalog = setEntry(catalog, "AcroForm", af);
    if (sigCfg.certify) catalog = setEntry(catalog, "Perms", `<</DocMDP ${sigId} 0 R>>`);
    if (sigCfg.dss) {
      const dssId = buildDSS(add, sigCfg.dss);
      if (dssId) catalog = setEntry(catalog, "DSS", `${dssId} 0 R`);
    }
  }

  // PDF/UA-2: PDF 2.0 namespace, Table 5 structure normalization, and /SD structure destinations.
  if (uaPart === 2) await upgradePdfUa2(objects, catalog, add, pages);

  // PDF/A-4 (ISO 19005-4 6.1.3-4 & 6.1.3-5): forbid trailer /Info unless /PieceInfo exists, and allow only /ModDate in /Info.
  let outInfoId = infoId;
  if (level[0] === "4") {
    if (!getEntry(catalog, "PieceInfo")) {
      outInfoId = 0;
    } else if (objects[infoId]?.[0]) {
      const modDate = getEntry(objects[infoId][0], "ModDate");
      objects[infoId][0] = modDate ? `<</ModDate${modDate}>>` : "<<>>";
    }
  }

  // Encryption (AES-256 revision 6).
  const useStreams = !!(objectStreams && level[0] !== "1");
  let trailer = "", encryptId = 0, sigStringLock = null;
  if (encryption) {
    for (const key in encryption) {
      if (!/^(userPassword|ownerPassword|permissions|encryptMetadata)$/.test(key) || (/d$/.test(key) && typeof encryption[key] !== "string")) {
        throw wrong(`encryption takes userPassword, ownerPassword, permissions and encryptMetadata; "${key}" is wrong`);
      }
      if (key === "encryptMetadata" && typeof encryption[key] !== "boolean") throw wrong("encryption.encryptMetadata has to be a boolean");
    }
    const encryptMetadata = encryption.encryptMetadata !== false;
    const permsObj = encryption.permissions ?? {};
    if (typeof permsObj !== "object" || Array.isArray(permsObj)) throw wrong("encryption.permissions has to be an object");
    for (const pk in permsObj) {
      if (!/^(printing|modifying|copying|annotating|formFilling|assembling)$/.test(pk)) {
        throw wrong(`unknown encryption.permissions key "${pk}"`);
      }
      if (pk === "printing") {
        if (!VALID_PRINTING.has(permsObj.printing)) throw wrong(`invalid encryption.permissions.printing "${permsObj.printing}"`);
      } else if (permsObj[pk] !== undefined && typeof permsObj[pk] !== "boolean") {
        throw wrong(`encryption.permissions.${pk} has to be a boolean`);
      }
    }
    const { printing = "highResolution", modifying = false, copying = false, annotating = false, formFilling = false, assembling = false } = permsObj;
    const allowPrint = printing === true || printing === "lowResolution" || printing === "highResolution";
    const allowHiPrint = printing === true || printing === "highResolution";
    const P = 0xfffff0c0 | (allowPrint ? 4 : 0) | (modifying ? 8 : 0) | (copying ? 16 : 0) | (annotating ? 32 : 0) |
      (formFilling ? 256 : 0) | 512 | (assembling ? 1024 : 0) | (allowHiPrint ? 2048 : 0);

    const password = (p) => {
      if (/[\0-\x1f\x7f]/.test((p = String(p).normalize("NFKC")))) throw wrong("a password may not have control characters");
      return encoder.encode(p).subarray(0, 127);
    };
    const user = password(encryption.userPassword ?? "");
    const owner = encryption.ownerPassword ? password(encryption.ownerPassword) : user;
    const { U, O, ue, oe } = await keys(user, owner);
    const fileKey = random(32), zero = new Uint8Array(16);
    const perms = new Uint8Array(16);
    new DataView(perms.buffer).setInt32(0, P, true);
    // Byte 8: 'T' (84) when metadata is encrypted, 'F' (70) when EncryptMetadata is false (ISO 32000-2 Table 24).
    perms.set([255, 255, 255, 255, encryptMetadata ? 84 : 70, 97, 100, 98, ...random(4)], 4);
    const key = await aesKey(fileKey);
    const lock = async (data) => {
      const iv = random(16);
      return concat([iv, await aes(key, iv, data)]);
    };
    if (!isPdf20) catalog = setEntry(catalog, "Extensions", "<</ADBE<</BaseVersion/1.7/ExtensionLevel 8>>>>");
    objects[rootId][0] = catalog;
    // When using ObjStm, non-stream objects inside the ObjStm remain unencrypted; the ObjStm stream itself is encrypted.
    await Promise.all(objects.map(async (o, id) => {
      if (!o || (!encryptMetadata && id === metaId)) return;
      if (useStreams && !o[1] && id !== sigId && id !== metaId) return;
      let out = "", from = 0;
      for (const [a, b] of strings(o[0])) out += o[0].slice(from, a) + "<" + hex(await lock(stringBytes(o[0].slice(a, b)))) + ">", (from = b);
      out += o[0].slice(from);
      if (o[1]) {
        o[1] = await lock(o[1]);
        out = out.replace(/\/Length +\d+/, "/Length " + o[1].length);
      }
      o[0] = out;
    }));
    const h = async (raw, data) => "<" + hex(await aesRaw(raw, zero, data)) + ">";
    const encMetaEntry = encryptMetadata ? "" : "/EncryptMetadata false";
    encryptId = add(`<</Filter/Standard/V 5/R 6/Length 256/CF<</StdCF<</CFM/AESV3/Length 32/AuthEvent/DocOpen>>>>/StmF/StdCF/StrF/StdCF${encMetaEntry}/O<${hex(O)}>/U<${hex(U)}>/OE${await h(oe, fileKey)}/UE${await h(ue, fileKey)}/Perms${await h(fileKey, perms)}/P ${P | 0}>>`);
    trailer = `/Encrypt ${encryptId} 0 R`;
    sigStringLock = async (s) => `<${hex(await lock(encoder.encode(String(s))))}>`;
    sigStringLock.raw = lock;
  } else {
    objects[rootId][0] = catalog;
  }

  if (sigCfg) {
    if (sigStringLock) {
      const encMap = new Map();
      for (const k of ["name", "reason", "location", "contactInfo", "signingTime"]) {
        if (sigCfg[k] != null) encMap.set(k === "signingTime" ? formatPdfDate(sigCfg[k]) : sigCfg[k], await sigStringLock(k === "signingTime" ? formatPdfDate(sigCfg[k]) : sigCfg[k]));
      }
      sigDict = buildSigDict(sigCfg, (s) => encMap.get(s) ?? pdfStr(s));
    } else {
      sigDict = buildSigDict(sigCfg);
    }
    objects[sigId] = [sigDict, null];
  }

  const { out, offs } = await writePdf(objects, head, {
    rootId, infoId: outInfoId, trailer, deterministic, useStreams, encryptId,
    metaId: encryption?.encryptMetadata === false ? metaId : 0, sigId,
    lock: sigStringLock?.raw ?? null,
  });
  if (sigCfg) return finalizeSignature(out, offs[sigId] + `${sigId} 0 obj\n`.length, sigDict, sigCfg);
  return out;
}
