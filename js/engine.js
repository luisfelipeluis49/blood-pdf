/* @ts-self-types="./mod.d.ts" */
// The host side of the engine: options in, bytes out. Works in any runtime with WebAssembly.

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const segs = new Map();
const SCRIPT_SEG = [
  ["th", /[\u0e00-\u0e7f]+/g],
  ["lo", /[\u0e80-\u0eff]+/g],
  ["my", /[\u1000-\u109f]+/g],
  ["km", /[\u1780-\u17ff]+/g],
];
function segmenterFor(lang) {
  if (segs.has(lang)) return segs.get(lang);
  let seg = null;
  if (typeof Intl?.Segmenter === "function") {
    try {
      const candidate = new Intl.Segmenter(lang, { granularity: "word" });
      if (candidate.resolvedOptions().locale.toLowerCase().startsWith(lang)) seg = candidate;
    } catch { /* runtime lacks locale */ }
  }
  segs.set(lang, seg);
  return seg;
}
const DATA_HOOK = Symbol.for("blood-pdf.dataUrl");
const MM = 96 / 25.4;
/** An error of ours, to be thrown. */
export const wrong = (message, Type = TypeError) => new Type("blood-pdf: " + message);

/** Thrown when a document needs more memory than `maxMemoryBytes` (or the platform) allows. */
export class PDFMemoryLimitError extends Error {
  name = "PDFMemoryLimitError";
  constructor(limit, requested) {
    super(`blood-pdf: ${limit == null ? "out of memory" : `exceeded maxMemoryBytes (${limit})`}${requested ? `, needed ${requested} bytes` : ""}`);
    this.maxMemoryBytes = limit;
    this.requestedBytes = requested;
  }
}

const UNITS = { px: 1, in: 96, cm: 10 * MM, mm: MM, q: MM / 4, pt: 4 / 3, pc: 16 };

/** Paper sizes in inches. */
export const PAPER_FORMATS_INCHES = {
  letter: { width: 8.5, height: 11 },
  legal: { width: 8.5, height: 14 },
  tabloid: { width: 11, height: 17 },
  ledger: { width: 17, height: 11 },
};
[[841, 1189], [594, 841], [420, 594], [297, 420], [210, 297], [148, 210], [105, 148]].forEach(([w, h], n) => {
  PAPER_FORMATS_INCHES["a" + n] = { width: w / 25.4, height: h / 25.4 };
});
const scaled = (by) =>
  Object.fromEntries(
    Object.entries(PAPER_FORMATS_INCHES).map(([k, v]) => [k, { width: v.width * by, height: v.height * by }]),
  );
/** Paper sizes in CSS pixels. */
export const PAPER_FORMATS_PX = scaled(96);
/** Paper sizes in points. */
export const PAPER_FORMATS_PT = scaled(72);

// ── WebAssembly

/** What a runtime adds: `load()` finds the wasm, `write(path, bytes)` stores a file and `read(path)` reads one. */
export const host = { load: null, write: null, read: null };
/** A module of Node.js, Deno or Bun. Bundlers for browsers stumble over an `import()` that names one. */
export const builtin = async (name) => globalThis.process?.getBuiltinModule ? process.getBuiltinModule(name) : import(/* @vite-ignore */ /* webpackIgnore: true */ name);
let module = null;
let wasm = null;
let loading = null;

/** Sets the compiled engine: a `WebAssembly.Module`, or its bytes where the runtime may compile them. */
export function init(source) {
  module = compiled(source);
  wasm = null;
}
const modules = new WeakMap();
/** The module of `source`, which is one, has one as its default export, or is its bytes. Those are compiled once. */
function compiled(source) {
  source = source?.default ?? source;
  if (source instanceof WebAssembly.Module) return source;
  if (!modules.has(source)) modules.set(source, new WebAssembly.Module(source));
  return modules.get(source);
}

async function ready() {
  if (module) return;
  if (!host.load) throw wrong("call init(wasm) before pdf() (see @pdfs/blood-pdf/workers)", Error);
  loading ??= (async () => {
    const source = await WebAssembly.compile(await host.load());
    if (!module) init(source);
  })().finally(() => {
    loading = null;
  });
  await loading;
}

/** Makes `n` bytes of the engine's memory ready: writing to fresh memory is what a first document spends long on. */
export function reserve(n) {
  if (!wasm) return;
  const p = wasm.blood_alloc(n, 16);
  if (!p) return;
  new Uint8Array(wasm.memory.buffer, p, n).fill(1);
  wasm.blood_free(p, n);
}

// HarfBuzz as a module, and its exports while it works on a document. All its memory goes away with them.
let shaper, hb;

function startShaper() {
  // More memory is all it asks for while it shapes.
  const grow = (n) => {
    if (wasm.memory.buffer.byteLength + n > shaper.limit) return 0;
    try {
      hb.memory.grow(Math.ceil((n - hb.memory.buffer.byteLength) / 65536));
      return 1;
    } catch {
      return 0;
    }
  };
  const env = new Proxy({}, { get: () => grow });
  hb = { ...new WebAssembly.Instance(shaper.module, { env, wasi_snapshot_preview1: env }).exports, fonts: [], words: new Map(), langs: new Map() };
  hb.__wasm_call_ctors();
  hb.line = hb.hb_buffer_create();
  hb.text = room(1 << 16);
  hb.langBuf = room(128);
  // What fonts write about invisible characters is left out.
  hb.hb_buffer_set_flags(hb.line, 8);
}

/** Memory of HarfBuzz. */
function room(n) {
  const p = hb.malloc(n);
  if (!p) throw new PDFMemoryLimitError(shaper.limit, n);
  return p;
}

/** The engine asks for the glyphs of a word. `Shaper` in shape.blood says what goes in and what comes out. */
function shape(font, size, text, length, face, places, axes, wants, features, dir, langPtr, langLen, to, space) {
  if (!hb) startShaper();
  const { line, fonts, words, langs } = hb;
  const { buffer } = wasm.memory;
  const ours = new DataView(buffer);
  const langStr = langLen > 0 ? decoder.decode(new Uint8Array(buffer, langPtr, Math.min(langLen, 64))) : "";
  // Most words of a text are there more than once.
  const count = Math.min(length, 16384);
  let word = `${face}:${dir}:${langStr}:`;
  for (let i = 0; i < count; i++) {
    const cp = ours.getUint32(text + i * 4, true);
    word += String.fromCodePoint(cp <= 0x10ffff ? cp : 0xfffd);
  }
  const known = words.get(word);
  if (known) {
    new Uint8Array(buffer, to, space).set(known);
    return known.length / 10;
  }
  if (!fonts[face]) {
    const data = room(size);
    new Uint8Array(hb.memory.buffer, data, size).set(new Uint8Array(buffer, font, size));
    const made = (fonts[face] = { font: hb.hb_font_create(hb.hb_face_create(hb.hb_blob_create(data, size, 1, 0, 0), 0)), list: room(features * 16 + 1), features });
    const own = new DataView(hb.memory.buffer);
    // The axes by name and place, and the features by name and value for all of a text.
    for (let i = 0; i < axes; i += 2) {
      own.setUint32(hb.text + i * 4, ours.getUint32(places + i * 4, true), true);
      own.setFloat32(hb.text + i * 4 + 4, ours.getInt32(places + i * 4 + 4, true) / 65536, true);
    }
    for (let i = 0; i < features; i++) {
      const v = ours.getUint32(wants + i * 4, true);
      [v & 0x7fffffff, +(v < 0x80000000), 0, -1].forEach((x, k) => own.setInt32(made.list + i * 16 + k * 4, x, true));
    }
    // Last, as HarfBuzz may need more memory for it.
    if (axes) hb.hb_font_set_variations(made.font, hb.text, axes / 2);
  }
  let view = new DataView(hb.memory.buffer);
  for (let i = 0; i < count; i++) view.setUint32(hb.text + i * 4, ours.getUint32(text + i * 4, true), true);
  hb.hb_buffer_clear_contents(line);
  (hb.hb_buffer_add_utf32 ?? hb.hb_buffer_add_codepoints)(line, hb.text, count, 0, count);
  hb.hb_buffer_set_direction(line, dir ? 5 : 4);
  if (langStr && hb.hb_buffer_set_language && hb.hb_language_from_string) {
    let lang = langs.get(langStr);
    if (lang === undefined) {
      const enc = encoder.encode(langStr).subarray(0, 127);
      new Uint8Array(hb.memory.buffer, hb.langBuf, enc.length + 1).set(enc);
      new Uint8Array(hb.memory.buffer, hb.langBuf + enc.length, 1)[0] = 0;
      lang = hb.hb_language_from_string(hb.langBuf, enc.length);
      langs.set(langStr, lang);
    }
    hb.hb_buffer_set_language(line, lang);
  }
  hb.hb_buffer_guess_segment_properties(line);
  hb.hb_shape(fonts[face].font, line, fonts[face].list, fonts[face].features);
  const info = hb.hb_buffer_get_glyph_infos(line, hb.text), at = hb.hb_buffer_get_glyph_positions(line, 0);
  view = new DataView(hb.memory.buffer);
  const n = Math.min(view.getUint32(hb.text, true), space / 10);
  for (let i = 0; i < n; i++) {
    [info, info + 8, at, at + 8, at + 12].forEach((p, k) => {
      const v = view.getInt32(p + i * 20, true);
      ours.setInt16(to + i * 10 + k * 2, k < 2 ? v : Math.max(-32768, Math.min(32767, v)));
    });
  }
  words.set(word, new Uint8Array(buffer.slice(to, to + n * 10)));
  return n;
}

/** One call into the engine. `parts`, text or bytes: document, header, footer, date, information. */
function run(parts, assets, options, ranges, maxMemory) {
  if (wasm?.memory.buffer.byteLength > maxMemory) wasm = null;
  if (!wasm) {
    // JSR changes the name of the import when a package is published.
    const env = { bp_shape: shape };
    wasm = new WebAssembly.Instance(module, { env, "./env": env }).exports;
    wasm.__wasm_call_ctors();
  }
  const { memory, blood_free: free, mem_limit, mem_need } = wasm;
  const alloc = (n) => {
    const p = wasm.blood_alloc(n, 16);
    if (!p) throw new PDFMemoryLimitError(maxMemory, n);
    return p;
  };
  try {
    if (memory.buffer.byteLength > maxMemory) throw new PDFMemoryLimitError(maxMemory, memory.buffer.byteLength);
    if (mem_limit) {
      mem_limit.value = maxMemory < 4294967296 ? maxMemory / 65536 : -1;
      mem_need.value = 0;
    }
    // Text goes straight into the engine's memory. It may take a few more bytes than it has letters.
    const room = (n) => Math.ceil(n * 1.125) + 99;
    const src = alloc(room(parts.reduce((n, p) => n + p.length, 0)) + 512);
    const data = alloc(assets.length + 16);
    const opt = alloc(256 + ranges.length * 4);
    const info = opt + 128 + ranges.length * 4;
    let to = src;
    const ends = [];
    const bytes = new Uint8Array(memory.buffer);
    for (const p of parts) {
      if (typeof p === "string") {
        const { read, written } = encoder.encodeInto(p, bytes.subarray(to, to + room(p.length)));
        if (read < p.length) {
          // Too many letters take more than one byte, so the text goes the longer way.
          for (const q of [opt, data, src]) free(q);
          parts.forEach((q, i) => (parts[i] = bytesOf(q)));
          return run(parts, assets, options, ranges, maxMemory);
        }
        to += written;
      } else {
        bytes.set(p, to);
        to += p.length;
      }
      ends.push(to - src);
    }
    bytes.set(assets, data);
    const words = [...options, ...ends.slice(0, 4), ...ranges];
    new Int32Array(memory.buffer, opt, words.length).set(words);
    const out = wasm.bp_render(src, to - src, data, assets.length, opt, words.length * 4, info, 20) >>> 0;
    if (!out) throw new PDFMemoryLimitError(maxMemory);
    // The memory may have grown, so the views are made anew.
    const [need, pages, bits, used, tail] = new Uint32Array(memory.buffer, info, 5);
    const pdf = new Uint8Array(memory.buffer, out, need - tail).slice();
    const notes = decoder.decode(new Uint8Array(memory.buffer, out + need - tail, tail));
    for (const p of [out, opt, data, src]) free(p);
    // Memory never shrinks: start afresh rather than hold on to a lot of it.
    if (memory.buffer.byteLength > (maxMemory < 96 << 20 ? maxMemory / 2 : 48 << 20)) wasm = null;
    return { pdf, pages, bits, used, notes: notes.split("\n").filter(Boolean) };
  } catch (cause) {
    // A trap leaves the instance in an unknown state.
    const need = mem_need?.value >>> 0;
    wasm = hb = null;
    if (cause instanceof PDFMemoryLimitError) throw cause;
    if (need) throw new PDFMemoryLimitError(maxMemory, need * 65536);
    throw new Error("blood-pdf: the engine gave up on this document (" + cause.message + ")", { cause });
  }
}

// ── options

function length(value, name, fallback) {
  if (value == null) return fallback;
  if (typeof value === "string") {
    const m = /^([\d.]+)\s*(px|in|cm|mm|q|pt|pc)?$/i.exec(value.trim());
    value = m ? m[1] * UNITS[(m[2] ?? "px").toLowerCase()] : NaN;
  }
  if (typeof value !== "number" || !(value >= 0 && value < 20000)) throw wrong(`invalid ${name}`);
  return value;
}

function parseRanges(text) {
  const out = [];
  for (const part of String(text ?? "").split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d*)(?:\s*(-)\s*(\d*))?$/.exec(part);
    const from = +(m?.[1] || 1);
    const to = m?.[2] ? +(m[3] || 1e9) : from;
    if (!m || (!m[1] && !m[3]) || from < 1 || to < from) throw wrong(`invalid pageRanges "${text}"`);
    out.push(from, Math.min(to, 1e9));
  }
  return out;
}

/** A PDF string: plain when possible, otherwise UTF-16. */
function pdfText(text) {
  text = String(text);
  if (/^[ -~]*$/.test(text)) return "(" + text.replace(/[()\\]/g, "\\$&") + ")";
  let hex = "<FEFF";
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, "0");
  return hex + ">";
}

function information(meta) {
  meta ??= {};
  if (typeof meta !== "object" || Array.isArray(meta)) throw wrong("metadata has to be an object");
  let out = "";
  for (const key of ["title", "author", "subject", "keywords", "creator", "producer", "lang"]) {
    const v = meta[key];
    if (v == null) continue;
    if (key === "keywords" && Array.isArray(v)) {
      if (!v.every((item) => typeof item === "string")) throw wrong("metadata.keywords has to be a string or array of strings");
      if (v.length) out += "/Keywords" + pdfText(v);
      continue;
    }
    if (typeof v !== "string") throw wrong(`metadata.${key} has to be a string`);
    if (v && key !== "lang" && key !== "producer") out += "/" + key[0].toUpperCase() + key.slice(1) + pdfText(v);
  }
  for (const key of ["creationDate", "modDate"]) {
    const date = key === "creationDate" && meta.creationDate === undefined ? new Date() : meta[key];
    if (date == null) continue;
    const iso = date instanceof Date && !isNaN(date) ? date.toISOString() : "";
    if (!/^\d{4}-/.test(iso)) throw wrong(`invalid metadata.${key}`);
    if (key === "creationDate") out += "/CreationDate(D:" + iso.replace(/\..*|[-:T]/g, "") + "Z)";
  }
  return out;
}

const HEADER =
  '<div style="font-size:8px;width:100%;display:flex;padding:0 40px"><span class="date"></span><span class="title" style="flex:1;text-align:center"></span></div>';
const FOOTER =
  '<div style="font-size:8px;width:100%;text-align:right;padding:0 40px"><span class="pageNumber"></span>/<span class="totalPages"></span></div>';

const KNOWN = Object.fromEntries(("format width:sn height:sn landscape margin:o scale:n printBackground preferCSSPageSize pageRanges displayHeaderFooter " +
  "headerTemplate:s footerTemplate:s outline compress mediaType metadata:o fonts:a assets:of path:s onWarning:f tagged omitBackground timeout:n " +
  "waitForFonts attachments:a encryption:o sign:fo security:o maxImageDpi:n maxMemoryBytes:n hyphenate:f harfbuzz:o baseUrl:s signal:o transformDataUrl:f " +
  "pageLabels:a dests:o viewerPreferences:o openAction:no outputIntent:o iccProfile:o pdfVersion:s objectStreams widgets:a target:s interactiveForms").split(" ").map((k) => [...k.split(":"), ""]));
const WARNINGS = [
  [8, "table_limit", "A table has more columns than the engine can lay out"],
  [32, "depth_limit", "Elements are nested too deeply; the innermost ones were flattened"],
  [64, "unsupported_selector", "A CSS selector or a condition of @container is not supported; its rule was skipped"],
  [1024, "page_limit", "The document has more than 50000 pages; the rest was left out"],
  [128, "unsupported_svg", "An SVG uses a feature that is not supported"],
  [2, "unsupported_css", "CSS not supported: a property in @page"],
  [4, "unsupported_css", "CSS not supported: @import"],
  [2048, "unsupported_css", "CSS not supported: a named page that starts inside a table cell or in an item of a grid or flex row"],
  [512, "unsupported_element", "Not drawn as in a browser: <iframe>, <video> without a poster, <ruby>, <math>, or an <input> of type range, color or file"],
];

// ── rendering

export function bytesOf(v, what = "the HTML") {
  if (typeof v === "string") return encoder.encode(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (v?.byteLength >= 0) return new Uint8Array(v);
  throw wrong(`${what} has to be a string, a Uint8Array or an ArrayBuffer`);
}

const textOf = (v) => (typeof v === "string" ? v : decoder.decode(bytesOf(v)));

const own = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);

/** Races `promise` against `signal`; resolves or rejects as soon as either finishes. */
function raceAbort(promise, signal) {
  if (!signal) return promise;
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? timeoutError());
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(promise).then(
      (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
      (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
    );
  });
}

function timeoutError() {
  return typeof DOMException === "function"
    ? new DOMException("blood-pdf: timed out", "TimeoutError")
    : Object.assign(new Error("blood-pdf: timed out"), { name: "TimeoutError" });
}

function makeAbort(signal, timeout) {
  if (signal != null && (typeof signal !== "object" || typeof signal.addEventListener !== "function")) {
    throw wrong("signal has to be an AbortSignal");
  }
  if (timeout != null) milliseconds(timeout);
  if (!signal && timeout == null) return { signal: undefined, clear() {} };
  const ctrl = new AbortController();
  const onParent = () => ctrl.abort(signal.reason);
  if (signal) {
    if (signal.aborted) ctrl.abort(signal.reason);
    else signal.addEventListener("abort", onParent, { once: true });
  }
  const timer = timeout != null && timeout > 0 ? setTimeout(() => ctrl.abort(timeoutError()), timeout) : timeout === 0 ? (ctrl.abort(timeoutError()), null) : null;
  return {
    signal: ctrl.signal,
    clear() {
      if (timer != null) clearTimeout(timer);
      signal?.removeEventListener("abort", onParent);
    },
  };
}

/** Content from `assets`. `req` is an `AssetRequest`; for goto() it also has `respond`, which takes how the server answered. */
async function get(source, url, kind, req) {
  const call = () => (typeof source === "function" ? source(url, kind, req) : source instanceof Map ? source.get(url) : source && own(source, url));
  const data = await raceAbort(Promise.resolve().then(call), req?.signal);
  return data ? bytesOf(data, url) : null;
}

function pack(assets) {
  const list = [...assets].filter(([, data]) => data).map(([url, data]) => [encoder.encode(url), data]);
  const out = new Uint8Array(list.reduce((n, [a, b]) => n + 8 + a.length + b.length, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [name, data] of list) {
    view.setUint32(at, name.length, true);
    view.setUint32(at + 4, data.length, true);
    out.set(name, at + 8);
    out.set(data, at + 8 + name.length);
    at += 8 + name.length + data.length;
  }
  return out;
}

/** `html` with more in its head. */
function withHead(html, more) {
  html = textOf(html);
  const at = /<\/head\s*>|<body\b/i.exec(html)?.index ?? /^\s*(<!doctype[^>]*>)?\s*(<html\b[^>]*>)?/i.exec(html)[0].length;
  return html.slice(0, at) + more + html.slice(at);
}

/** Puts linked style sheets in place of their `<link>` elements. */
async function inlineStyles(html, load) {
  html = textOf(html);
  const attr = (tag, name) => {
    const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
    return m && (m[1] ?? m[2] ?? m[3]).replaceAll("&quot;", '"').replaceAll("&amp;", "&");
  };
  const parts = html.split(/(<link\b[^<>]*>)/i);
  for (let i = 1; i < parts.length; i += 2) {
    const href = attr(parts[i], "href");
    if (!href || !/\bstylesheet\b/i.test(attr(parts[i], "rel") ?? "")) continue;
    const css = await load(href, "stylesheet");
    const media = attr(parts[i], "media");
    if (css) parts[i] = `<style${media ? ` media="${media}"` : ""}>${decoder.decode(css).replace(/<(?=\/style)/gi, "<\\")}</style>`;
  }
  return parts.join("");
}

/** Punctuation that templates write as entities. */
const MARKS = { nbsp: "\xa0", quot: '"', apos: "'", hellip: "…", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„", laquo: "«", raquo: "»" };

/** Inserts soft hyphens into text ranges that have `hyphens: auto`. */
async function hyphenate(bytes, notes, fn, signal) {
  const spans = notes.flatMap((n) => {
    const m = /^(h)(\d+):(\d+):(.*)$/i.exec(n);
    return m && +m[2] < +m[3] && +m[3] <= bytes.length ? [[+m[2], +m[3], m[4], m[1] === "H"]] : [];
  }).sort((x, y) => x[0] - y[0] || y[1] - x[1]);
  if (!spans[0]) return null;
  const merged = [];
  for (const s of spans) {
    const prev = merged.at(-1);
    if (prev && s[0] < prev[1]) continue;
    if (prev && s[0] === prev[1] && s[2] === prev[2]) [, prev[1], , prev[3]] = s;
    else merged.push(s);
  }
  // As in Chromium, only what stands between spaces and dashes as one word with its punctuation: no addresses, no code.
  const pieces = /[^ \t\n\r\f\u200b\u2010\u2013\u2014-]{2,}/g;
  const wordRe = /^([\p{Ps}\p{Pi}\p{Pf}"'¡¿\xa0]*)(\p{L}[\p{L}\p{M}\u200c\u200d'’]*[\p{L}\p{M}])([\p{P}\xa0]*)$/u;
  const find = (piece) => wordRe.exec(piece.replace(/&(?:#(\d{1,5})|#x([\da-f]{1,4})|(\w+));/gi, (m, d, x, name) => (d || x ? String.fromCharCode(d || "0x" + x) : own(MARKS, name) ?? m)));
  const cache = new Map();
  const texts = merged.map(([a, b, lang]) => {
    const raw = decoder.decode(bytes.subarray(a, b));
    for (const [piece] of raw.matchAll(pieces)) {
      const m = find(piece);
      if (m) cache.set(lang + "\0" + m[2], [m[2], lang]);
    }
    return raw;
  });
  await raceAbort(Promise.all([...cache].map(async ([key, [w, lang]]) => {
    signal?.throwIfAborted();
    const res = await fn(w, lang);
    cache.set(key, Array.isArray(res) ? res.join("\u00ad") : typeof res === "string" ? res : "");
  })), signal);
  let out = "", pos = 0;
  merged.forEach(([a, b, lang, end], k) => {
    const last = end ? texts[k].trimEnd().length : -1;
    out += decoder.decode(bytes.subarray(pos, a)) + texts[k].replace(pieces, (piece, at) => {
      const m = find(piece);
      let word = m && cache.get(lang + "\0" + m[2]);
      // The last word of a paragraph rather goes to the next line than apart: two hyphens tell that.
      if (word && at + piece.length === last) word = word.replace(/\xad/g, "\xad\xad");
      return word ? (m[1] + word + m[3]).replace(/&/g, "&amp;").replace(/</g, "&lt;") : piece;
    });
    pos = b;
  });
  return out + decoder.decode(bytes.subarray(pos));
}

/**
 * Renders HTML to a PDF.
 * @param {string | Uint8Array} html
 * @param {import("./mod.d.ts").PDFOptions} options
 * @returns {Promise<Uint8Array>}
 */
export function pdf(html, options) {
  return render(html, options);
}

/** `page`: the address, headers and cookies of a {@link Page}. */
async function render(html, options, page = {}, features = 0) {
  const o = options ?? {};
  if (typeof o !== "object") throw wrong("options has to be an object");
  if (typeof o.tagged !== "boolean") {
    throw wrong('the option "tagged" is missing. true: screen readers can use the PDF. false: smaller and faster, above all for long tables.');
  }
  const warn = (code, message, more) => o.onWarning?.({ code, message, ...more });
  const { pdfa, pdfua } = o.metadata ?? {};
  if (pdfa && o.encryption) throw wrong("PDF/A does not allow encryption", RangeError);
  if (pdfua && !o.tagged) throw wrong("PDF/UA requires tagged: true", RangeError);
  for (const key in o) {
    const v = o[key], may = own(KNOWN, key);
    if (v == null) continue;
    if (may === undefined) warn("unsupported_option", `The option "${key}" is ${key === "imageQuality" ? "not supported" : "unknown"}`);
    else if (may && !may.includes(Array.isArray(v) ? "a" : (typeof v)[0])) throw wrong(`the option "${key}" cannot be ${Array.isArray(v) ? "an array" : "a " + typeof v}`);
  }
  const abort = makeAbort(o.signal, o.timeout);
  const { signal } = abort;
  try {
    signal?.throwIfAborted();
    const metaInfo = information(o.metadata);
    const paper = o.format != null || o.width == null && o.height == null
      ? own(PAPER_FORMATS_PX, String(o.format ?? "letter").toLowerCase())
      : PAPER_FORMATS_PX.letter;
    if (!paper) throw wrong(`unknown paper format "${o.format}"`);
    let width = o.format != null ? paper.width : length(o.width, "width", paper.width);
    let height = o.format != null ? paper.height : length(o.height, "height", paper.height);
    if (o.landscape) [width, height] = [height, width];
    if (o.margin != null) {
      if (typeof o.margin !== "object" || Array.isArray(o.margin)) throw wrong("margin has to be an object with top, right, bottom and left");
      for (const side of Object.keys(o.margin)) {
        if (!["top", "right", "bottom", "left"].includes(side)) throw wrong(`unknown margin side "${side}"`);
      }
    }
    const margin = ["top", "right", "bottom", "left"].map((side) => length(o.margin?.[side], "margin." + side, 0));
    if (width - margin[1] - margin[3] < 1 || height - margin[0] - margin[2] < 1) {
      throw wrong("the margins leave no room on the page", RangeError);
    }
    const scale = o.scale ?? 1;
    if (!(scale >= 0.1 && scale <= 2)) throw wrong("scale has to be between 0.1 and 2", RangeError);
    let maxDpi = 0;
    if (o.maxImageDpi != null) {
      if (!(o.maxImageDpi > 0 && o.maxImageDpi < Infinity)) throw wrong("maxImageDpi has to be a positive number", RangeError);
      maxDpi = Math.min(65535, Math.max(1, Math.round(o.maxImageDpi)));
    }
    const maxMemory = o.maxMemoryBytes ?? (o.maxMemoryBytes === null || globalThis.navigator?.userAgent !== "Cloudflare-Workers" ? undefined : 96 << 20);
    if (maxMemory !== undefined && !(maxMemory > 0 && maxMemory < Infinity)) throw wrong("invalid maxMemoryBytes", RangeError);
    if (!["print", "screen"].includes(o.mediaType ?? "print")) throw wrong(`unknown media type "${o.mediaType}"`);
    const ranges = parseRanges(o.pageRanges);
    const needPost = !!(o.attachments?.length || pdfa || pdfua || o.encryption || o.sign ||
      o.pageLabels?.length || o.dests || o.openAction != null || o.viewerPreferences ||
      Array.isArray(o.outline) || (o.outline && typeof o.outline === "object") ||
      o.outputIntent || o.iccProfile || o.pdfVersion || o.objectStreams || o.widgets?.length ||
      o.interactiveForms ||
      o.metadata?.lang != null || o.metadata?.modDate !== undefined || o.metadata?.producer != null ||
      o.metadata?.custom || o.metadata?.outputIntent || o.metadata?.iccProfile ||
      o.metadata?.pdfVersion || o.metadata?.version);
    const flags = features | (o.printBackground ? 1 : 0) | (o.preferCSSPageSize ? 2 : 0) | (o.mediaType === "screen" ? 4 : 0) |
      (o.outline ? 16 : 0) | (o.compress == null ? 64 : o.compress ? 32 : 0) |
      // post.js reads a cross-reference table and no object streams.
      (needPost ? 128 : 0) | (o.tagged ? 1024 : 0) | (o.hyphenate ? 2048 : 0) | (o.harfbuzz ? 4096 : 0) |
      (o.interactiveForms ? 8192 : 0) | (maxDpi << 16);

    let head = "", foot = "", date = "";
    if (o.displayHeaderFooter) {
      head = o.headerTemplate || HEADER;
      foot = o.footerTemplate || FOOTER;
      if (/\bdate\b/.test(head + foot)) {
        const now = o.metadata?.creationDate instanceof Date && !isNaN(o.metadata.creationDate) ? o.metadata.creationDate : new Date();
        const fmt = { dateStyle: "short", timeStyle: "short" };
        if (page.timezone) fmt.timeZone = page.timezone;
        date = now.toLocaleString("en-US", fmt);
      }
      // The engine fills in the other classes.
      const url = (page.url ?? "").replace(/[&<]/g, (c) => (c === "&" ? "&amp;" : "&lt;"));
      [head, foot] = [head, foot].map((t) => t.replace(/<[a-z][^<>]*\sclass\s*=\s*["']?(?:[^"'<>]*\s)?url(?=[\s"'>])[^<>]*>/gi, "$&" + url));
    }

    // Images and style sheets the document links to.
    const assets = new Map();
    const source = o.assets;
    // WOFF 2 fonts are unpacked here, all of them to at most this many bytes. What went wrong with one is noted.
    const budget = { left: 32 << 20 };
    const why = new Map();
    const font = async (data, url) => {
      if (decoder.decode(data.subarray(0, 4)) !== "wOF2") return data;
      try {
        return await (await import("./woff2.js")).unwoff2(data, budget);
      } catch (cause) {
        why.set(url, cause?.message);
        return data;
      }
    };
    const req = { ...page, security: o.security ?? page.security, signal };
    const load = async (url, kind, from = source) => {
      if (assets.has(url)) return assets.get(url);
      let data = null;
      try {
        data = await get(from, url, kind, req);
        if (data && kind === "font") data = await font(data, url);
      } catch (cause) {
        if (signal?.aborted) throw signal.reason ?? cause;
        warn(/^asset_/.test(cause?.code) ? cause.code : "asset_fetch_failed", `Could not load ${url}: ${cause?.message ?? cause}`, { url, kind });
      }
      assets.set(url, data);
      return data;
    };
    let css = "";
    const rule = ({ family, weight, weightMax = weight, italic }, i, max = weightMax) => {
      css += `@font-face{font-family:"${String(family).replace(/["\\<]/g, "")}";${max ? `font-weight:${+(weight ?? 400)} ${+max};` : ""}${italic ? "font-style:italic;" : ""}src:url(font:${i})}`;
    };
    // Fonts that are loaded when they are needed; `k` is the number of the standard font that each comes closest to.
    const spare = [];
    o.fonts?.forEach((f, i) => {
      const k = ["sans-serif", "serif", "monospace"].indexOf(f.family) * 4 + (f.weight > 500) + !!f.italic * 2;
      if (k >= 0 && typeof f.data === "function") return spare.push({ ...f, family: "", i, k });
      assets.set("font:" + i, bytesOf(f.data, "font " + f.family));
      rule(f, i);
    });
    if (css) html = withHead(html, `<style>${css}</style>`);
    await raceAbort(ready(), signal);
    const baseHint = o.baseUrl ?? page.url;
    if (source || o.baseUrl) {
      try {
        const href = source ? /<base\b[^<>]*\shref\s*=\s*["']?([^"'\s>]+)/i.exec(textOf(html))?.[1] : undefined;
        req.base = new URL(href ?? baseHint, baseHint).href;
      } catch {
        req.base = baseHint;
      }
      // Nothing can be relative to these, so the loader's own base counts.
      if (/^(about|data):/.test(req.base)) req.base = undefined;
      if (source) html = await inlineStyles(html, load);
    }
    signal?.throwIfAborted();
    // Optional hook letting wrappers (webp/avif/photos) or callers transform inline data:image/* URIs.
    const dataHook = o.transformDataUrl ?? source?.[DATA_HOOK];
    const rewriteDataUrls = async (text) => {
      const str = textOf(text);
      if (!dataHook || !str.includes("data:image/")) return text;
      const re = /data:image\/[^"'()\s>]+/gi;
      const matches = [...new Set(str.match(re) ?? [])];
      if (!matches.length) return text;
      const mapped = new Map();
      await raceAbort(Promise.all(matches.map(async (uri) => {
        signal?.throwIfAborted();
        const res = await dataHook(uri, "image", req);
        if (typeof res === "string") mapped.set(uri, res);
        else if (res) {
          const name = `inline:${assets.size}`;
          assets.set(name, bytesOf(res, uri));
          mapped.set(uri, name);
        }
      })), signal);
      return mapped.size ? str.replace(re, (u) => mapped.get(u) ?? u) : text;
    };
    if (dataHook) [html, head, foot] = await Promise.all([html, head, foot].map(rewriteDataUrls));
    // WOFF 2 fonts in data: URLs become assets, since the engine cannot unpack them.
    // Thai, Lao, Khmer and Myanmar runs get U+200B word breaks via per-script Intl.Segmenter caches.
    const inline = (text) => {
      const was = text;
      text = textOf(text);
      let out = text;
      // The first look is there for speed: `G` is rare, and `d` is not.
      if (out.includes("GM") && out.includes("d09GM")) {
        out = out.replace(/url\(\s*(["']?)data:[^,"')]*;base64,\s*(d09GM[^"'#)]*)(#[^"')]*)?\1\s*\)/gi, (all, _, b64, frag = "") => {
          try {
            const name = `inline:${assets.size}.woff2`;
            assets.set(name, Uint8Array.from(atob(b64.replace(/\s|%0A/gi, "")), (c) => c.charCodeAt(0)));
            return `url(${name}${frag})`;
          } catch {
            return all;
          }
        });
      }
      if (/[\u0300-\u036f\u0e00-\u0eff\u1000-\u109f\u1161-\u1175\u11a8-\u11c2\u1780-\u17ff]/.test(out)) {
        const pieces = out.split(/(<(?:style|script|textarea)\b[^>]*>[\s\S]*?<\/(?:style|script|textarea)>|<[^>]*>)/gi);
        for (let i = 0; i < pieces.length; i += 2) {
          if (/[\u0300-\u036f\u1161-\u1175\u11a8-\u11c2]/.test(pieces[i])) pieces[i] = pieces[i].normalize("NFC");
          for (const [lang, re] of SCRIPT_SEG) {
            if (!re.test(pieces[i])) continue;
            re.lastIndex = 0;
            const seg = segmenterFor(lang);
            if (!seg) continue;
            pieces[i] = pieces[i].replace(re, (run) => Array.from(seg.segment(run), (s) => (s.index && s.isWordLike ? "\u200b" : "") + s.segment).join(""));
          }
        }
        out = pieces.join("");
      }
      return out !== text ? out : was;
    };
    [html, head, foot] = [html, head, foot].map(inline);
    for (const [url, data] of assets) if (data && /^(font|inline):/.test(url) && url.endsWith(".woff2") || (data && url.startsWith("font:"))) assets.set(url, await font(data, url));
    // Resolve URL fragment for CSS `:target` from explicit `target`, `baseUrl`, or non-data `page.url`.
    let rawTarget = o.target != null ? String(o.target) : "";
    if (!rawTarget) {
      const srcUrl = o.baseUrl ?? (page.url && !/^data:/i.test(page.url) ? page.url : "");
      const hashAt = srcUrl ? srcUrl.indexOf("#") : -1;
      if (hashAt >= 0) rawTarget = srcUrl.slice(hashAt + 1);
    }
    rawTarget = rawTarget.replace(/^#/, "");
    if (rawTarget) {
      try { rawTarget = decodeURIComponent(rawTarget); } catch { /* keep raw fragment */ }
      if (rawTarget) assets.set("\0bp:target", encoder.encode(rawTarget));
    }
    const parts = [html, head, foot, date, metaInfo].map((p) => (typeof p === "string" ? p : bytesOf(p)));
    const words = [flags, width * 64, height * 64, ...margin.map((v) => v * 64), scale * 65536].map(Math.round);

    // A first look finds out which files are missing, and which text has `hyphens: auto`. Cover headers/footers and Uint8Array HTML.
    const allText = source || spare[0] || o.hyphenate ? textOf(html) + textOf(head) + textOf(foot) : "";
    let probe = !!(source && /<img|<image\b|url\(/i.test(allText) || spare[0] && /[\u0100-\u017f\u0370-\u1fff]/.test(allText) ||
      o.hyphenate && /hyphens/i.test(allText));
    const harfbuzz = o.harfbuzz && compiled(o.harfbuzz);
    let result, done = 0;
    for (;;) {
      signal?.throwIfAborted();
      hb = null;
      shaper = { module: harfbuzz, limit: maxMemory };
      result = run(parts, pack(assets), probe ? [words[0] | 8, ...words.slice(1)] : words, ranges, maxMemory);
      const missing = source ? [...new Set(result.notes)].filter((n) => "if".includes(n[0]) && !assets.has(n.slice(1))) : [];
      hb = shaper = null;
      // Standard fonts that lacked a letter, a bit for each; PDF/A and PDF/UA want none of them at all.
      const lack = (result.bits >> 16 | (pdfa || pdfua ? result.used : 0)) & ~done;
      css = "";
      const more = missing.map((n) => load(n.slice(1), n[0] === "f" ? "font" : "image"));
      for (let k = 0; k < 12; k++) {
        let f;
        // Without the very one, another weight or style of the family is better than none.
        for (let x = lack >> k & 1 && 4; x--;) f = spare.find((s) => s.k === (k ^ x)) ?? f;
        if (!f) continue;
        // A weight from 1008 on says which standard font this one takes the place of.
        rule(f, f.i, 1008 + k);
        more.push(load("font:" + f.i, "font", f.data));
      }
      done |= lack;
      if (!probe && !more[0]) break;
      if (probe && o.hyphenate) {
        const hy = await hyphenate(bytesOf(parts[0]), result.notes, o.hyphenate, signal);
        if (hy) parts[0] = html = hy;
      }
      await raceAbort(Promise.all(more), signal);
      if (css) parts[0] = html = withHead(html, `<style>${css}</style>`);
      probe = false;
    }
    if (ranges.length && ranges.every((v, i) => i % 2 || v > result.pages)) {
      throw wrong(`pageRanges "${o.pageRanges}" is outside the ${result.pages} page(s) of the document`, RangeError);
    }
    if (o.onWarning) {
      const lost = { m: [], s: [] };
      for (const n of result.notes) {
        const what = n.slice(1), kind = /[ib]/.test(n[0]) ? "image" : "font", more = { url: what, kind };
        if (/[if]/.test(n[0])) warn("missing_" + kind, `Could not find the ${kind}: ${what}`, more);
        if (n[0] === "b") {
          const other = /webp|avif/i.exec(decoder.decode(assets.get(what)?.subarray(0, 16)) || what);
          warn("bad_image", `Image is ${other ?? "damaged or unknown"}; use PNG, JPEG, GIF or SVG: ${what}`, more);
        }
        if (n[0] === "g") warn("bad_font", `Font is damaged, or not TTF, OTF, WOFF or WOFF 2: ${why.has(what) ? why.get(what) + ": " : ""}${what}`, more);
        if (n[0] === "c") warn("unsupported_css", `CSS not supported: ${what}`);
        if (n[0] === "l") warn("glyph_limit", "Document exceeded the maximum unique extended glyph limit (25000); some glyphs were omitted");
        lost[n[0]]?.push(`"${String.fromCodePoint(what)}" (U+${(+what).toString(16).toUpperCase().padStart(4, 0)})`);
      }
      // The engine names 20 characters at most.
      const names = (list) => list.join(", ") + (list[19] ? " …" : "");
      if (lost.m[0]) warn("missing_glyph", `No font has ${names(lost.m)}; standard fonts are for Western Europe, so give others with @font-face or "fonts": @pdfs/blood-pdf-fonts has Latin, Greek and Cyrillic`);
      if (lost.s[0]) warn("missing_glyph", `Script not supported for ${names(lost.s)}; Indic, Khmer, Myanmar and others need the option "harfbuzz"`);
      for (const [bit, code, message] of WARNINGS) if (result.bits & bit) warn(code, message);
    }
    signal?.throwIfAborted();
    const autoWidgets = [];
    if (o.interactiveForms) {
      for (const n of result.notes) {
        if (n[0] === "w" && n[1] === "{") {
          try { autoWidgets.push(JSON.parse(n.slice(1))); } catch { /* skip malformed widget descriptor */ }
        }
      }
    }
    let out = result.pdf;
    if (needPost || autoWidgets.length) {
      const mergedWidgets = autoWidgets.length ? [...autoWidgets, ...(o.widgets ?? [])] : o.widgets;
      out = await (await import("./post.js")).post(out, mergedWidgets ? { ...o, widgets: mergedWidgets } : o);
    }
    if (o.path) {
      if (!host.write) throw wrong('the option "path" needs a file system');
      signal?.throwIfAborted();
      await host.write(o.path, out);
    }
    return out;
  } finally {
    abort.clear();
  }
}

/** Like `pdf`, as a stream. */
export async function createPDFStream(html, options) {
  return streamOf(await pdf(html, options));
}

function streamOf(bytes) {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

// ── the Puppeteer way

/** Decodes a `data:text/html` body honoring base64 whitespace/percent-escapes and `;charset=`. */
function decodeDataBody(meta, body) {
  const cs = /;\s*charset\s*=\s*["']?([^;"',\s]+)/i.exec(meta)?.[1];
  const isB64 = /;\s*base64\s*(?:;|$)/i.test(meta);
  let raw;
  if (isB64) {
    const cleaned = body.replace(/%([\da-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\s+/g, "");
    raw = Uint8Array.from(atob(cleaned), (c) => c.charCodeAt(0));
  } else {
    const chunks = [];
    for (const m of body.matchAll(/(?:%[\da-f]{2})+|%|[^%]+/gi)) {
      const part = m[0];
      if (part[0] === "%" && /^%[\da-f]{2}/i.test(part)) {
        chunks.push(Uint8Array.from(part.slice(1).split("%"), (x) => parseInt(x, 16)));
      } else {
        chunks.push(encoder.encode(part));
      }
    }
    raw = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) raw.set(c, at), (at += c.length);
  }
  if (!cs || /^utf-?8$/i.test(cs)) return isB64 ? raw : decoder.decode(raw);
  try {
    return new TextDecoder(cs).decode(raw);
  } catch {
    return decoder.decode(raw);
  }
}

/** The parts of an address, or nothing if it isn't one: a function for `assets` may take any text. */
export const urlOf = (text) => {
  try {
    return new URL(text);
  } catch {
    return {};
  }
};

/** Whether a cookie that a page keeps goes to `url`. */
export const sends = ({ domain, path, secure, expires }, url) =>
  (domain[0] === "." ? ("." + url.hostname).endsWith(domain) : url.hostname === domain) &&
  (url.pathname === path || url.pathname.startsWith(path.replace(/\/?$/, "/"))) &&
  (!secure || url.protocol === "https:") && !(expires >= 0 && expires * 1000 < Date.now());

function hostOf({ url, domain = urlOf(url).hostname }) {
  if (!domain) throw wrong("a cookie needs a url or a domain");
  return domain.toLowerCase();
}

function milliseconds(timeout) {
  if (!(timeout >= 0 && timeout < Infinity)) throw wrong("a timeout is a number of milliseconds", RangeError);
  return timeout;
}

/** A document on its way to a PDF. Scripts do not run, and only `assets` fetches anything. */
export class Page {
  #html = "";
  #styles = "";
  #fonts = [];
  #url = "about:blank";
  // What goto() was asked for, before any redirect: credentials are for its origin only.
  #asked;
  #response;
  #media;
  #features = 0;
  #viewport;
  #closed = false;
  #defaults;
  #timeout = 30000;
  #navigation;
  #headers = {};
  #cookies = [];
  #ua;
  #authorization;
  #timezone;
  #browser;

  constructor(defaults = {}, browser = new Browser(defaults)) {
    this.#defaults = defaults;
    this.#browser = browser;
    const { viewport = { width: 800, height: 600 }, defaultViewport = viewport } = defaults;
    this.#viewport = defaultViewport;
    const timeout = defaults.defaultTimeout ?? defaults.timeout;
    if (timeout != null) this.setDefaultTimeout(timeout);
  }
  #open() {
    if (this.#closed) throw wrong("the page is closed", Error);
  }
  /** What `assets` learns about the page. */
  #request(url = this.#url, asked = this.#asked, { referer, security = this.#defaults.security } = {}) {
    const headers = { ...this.#headers };
    if (this.#ua != null) headers["user-agent"] = this.#ua;
    if (referer != null) headers.referer = referer;
    return { url, origin: asked && urlOf(asked).origin, headers, authorization: this.#authorization, cookies: this.#cookies, security, timezone: this.#timezone };
  }
  #show(html, url, asked, response = null) {
    this.#html = html;
    this.#url = url;
    this.#asked = asked;
    this.#styles = "";
    return (this.#response = response);
  }
  async setContent(html, options) {
    this.#open();
    typeof html === "string" || bytesOf(html);
    options?.signal?.throwIfAborted();
    this.#show(html, "about:blank");
  }
  async goto(url, options) {
    this.#open();
    options?.signal?.throwIfAborted();
    url = String(url);
    if (url === "about:blank") return this.#show("", url);
    const m = /^data:text\/html([^,]*),([^]*)$/i.exec(url);
    const answer = { url, status: 200, headers: {} };
    let html;
    if (m) html = decodeDataBody(m[1], m[2]);
    else {
      html = await get(this.#defaults.assets, url, "document", { ...this.#request(url, url, options ?? {}), respond: (a) => Object.assign(answer, a) });
      options?.signal?.throwIfAborted();
      if (!html) throw wrong(`could not load ${url}; give launch() \`assets: net()\` from @pdfs/blood-pdf/net for http(s), \`assets: files(directory)\` from @pdfs/blood-pdf/files for files, or use setContent()`);
    }
    const { status, headers } = answer;
    const reqHash = !/^data:/i.test(url) && url.includes("#") ? url.slice(url.indexOf("#")) : "";
    const finalUrl = reqHash && answer.url && !answer.url.includes("#") ? answer.url + reqHash : answer.url;
    return this.#show(html, finalUrl, url, {
      ok: () => status >= 200 && status < 300,
      status: () => status,
      url: () => finalUrl,
      headers: () => headers,
      text: async () => textOf(html),
    });
  }
  async reload(options) {
    if (!this.#asked) throw wrong("page.reload() needs a page from goto()", Error);
    return this.goto(this.#asked, options);
  }
  async addStyleTag({ content, url, path } = {}) {
    this.#open();
    if (path != null) {
      if (!host.read) throw wrong('addStyleTag({ path }) needs a file system');
      content = decoder.decode(await host.read(path));
    }
    if (content == null && url == null) throw wrong("addStyleTag() needs content, url or path");
    this.#styles += content != null ? `<style>${content}</style>` : `<link rel="stylesheet" href="${String(url).replaceAll("&", "&amp;").replaceAll('"', "&quot;")}">`;
  }
  addFont(font) {
    if (!font?.family || !font.data) throw wrong("addFont() needs family and data");
    this.#fonts.push(font);
  }
  async emulateMediaType(type) {
    this.#open();
    if (type != null && type !== "print" && type !== "screen") throw wrong(`unknown media type "${type}"`);
    this.#media = type ?? undefined;
  }
  /** Only `prefers-color-scheme: dark` and `prefers-reduced-motion: reduce` change what prints. */
  async emulateMediaFeatures(features) {
    this.#open();
    let bits = 0;
    for (const { name, value } of features ?? []) {
      if (!/^(prefers-(color-scheme|contrast|reduced-(motion|transparency))|color-gamut|forced-colors)$/.test(name)) throw wrong(`unsupported media feature "${name}"`);
      bits |= { "prefers-color-scheme dark": 256, "prefers-reduced-motion reduce": 512 }[name + " " + value];
    }
    this.#features = bits;
  }
  async setViewport(viewport) {
    this.#viewport = viewport;
  }
  viewport() {
    return this.#viewport && { ...this.#viewport };
  }
  async emulateTimezone(timezoneId) {
    this.#open();
    if (timezoneId == null || timezoneId === "") {
      this.#timezone = undefined;
      return;
    }
    // Validate timezone via Intl.DateTimeFormat (throws RangeError for invalid IANA IDs).
    new Intl.DateTimeFormat("en-US", { timeZone: timezoneId });
    this.#timezone = String(timezoneId);
  }
  async emulate(device) {
    this.setUserAgent(device);
    this.setViewport(device.viewport);
  }
  setDefaultTimeout(timeout) {
    this.#timeout = milliseconds(timeout);
  }
  getDefaultTimeout() {
    return this.#timeout;
  }
  setDefaultNavigationTimeout(timeout) {
    this.#navigation = milliseconds(timeout);
  }
  getDefaultNavigationTimeout() {
    return this.#navigation ?? this.#timeout;
  }
  /** Sent with what `assets` loads, if it is a loader from `@pdfs/blood-pdf/net`. */
  async setExtraHTTPHeaders(headers) {
    for (const [key, value] of Object.entries(headers)) if (typeof value !== "string") throw wrong(`the header "${key}" is not a string`);
    this.#headers = Object.fromEntries(new Headers(headers));
  }
  async setUserAgent(ua) {
    this.#ua = typeof ua === "string" ? ua : ua?.userAgent;
  }
  async authenticate(login) {
    this.#authorization = login ? "Basic " + btoa(String.fromCharCode(...encoder.encode(`${login.username}:${login.password}`))) : undefined;
  }
  async setCookie(...cookies) {
    const added = cookies.map(({ url = this.#url, ...c }) => {
      if (!c.name || typeof c.name !== "string" || typeof c.value !== "string") throw wrong("a cookie needs a name and a value");
      return { ...c, domain: hostOf({ url, ...c }), path: c.path ?? "/", expires: c.expires ?? -1, secure: !!c.secure || /^https:/i.test(url) };
    });
    await this.deleteCookie(...cookies);
    this.#cookies.push(...added);
  }
  async deleteCookie(...cookies) {
    for (const c of cookies) {
      const domain = hostOf({ url: this.#url, ...c });
      this.#cookies = this.#cookies.filter((d) => d.name !== c.name || d.domain !== domain || d.path !== (c.path ?? d.path));
    }
  }
  /** Those that go to one of `urls`, or to the page. */
  async cookies(...urls) {
    urls = (urls.length ? urls : [this.#url]).map(urlOf);
    return this.#cookies.filter((c) => urls.some((url) => sends(c, url))).map((c) => ({ ...c }));
  }
  async setJavaScriptEnabled(on) {
    if (on) this.#defaults.onWarning?.({ code: "javascript_unsupported", message: "blood-pdf runs no scripts" });
  }
  async content() {
    this.#open();
    return withHead(this.#html, this.#styles);
  }
  async title() {
    return /<title\b[^<>]*>([^<]*)/i.exec(await this.content())?.[1].trim() ?? "";
  }
  url() {
    return this.#url;
  }
  browser() {
    return this.#browser;
  }
  mainFrame() {
    return this;
  }
  frames() {
    return [this];
  }
  isJavaScriptEnabled() {
    return false;
  }
  async pdf(options) {
    this.#open();
    if (this.#response?.ok() === false) throw wrong(`${this.#url} answered with ${this.#response.status()}; ask goto()'s response for ok(), or give its text() to setContent() to print it all the same`, Error);
    const { assets, onWarning, hyphenate, harfbuzz } = this.#defaults;
    const html = this.#styles ? await this.content() : this.#html;
    const timeout = options?.timeout === undefined ? this.#timeout : options.timeout;
    return render(html, { assets, onWarning, hyphenate, harfbuzz, mediaType: this.#media, timeout, ...options, fonts: [...this.#fonts, ...(options?.fonts ?? [])] }, this.#request(), this.#features);
  }
  async createPDFStream(options) {
    return streamOf(await this.pdf(options));
  }
  async close() {
    this.#closed = true;
  }
  isClosed() {
    return this.#closed;
  }
}

/** Hands out pages; there is no process behind it. */
export class Browser {
  // Pages, and contexts, which are browsers that close with this one.
  #pages = [];
  #open = true;
  #options;

  constructor(options = {}) {
    this.#options = options;
  }
  get connected() {
    return this.#open;
  }
  isConnected() {
    return this.#open;
  }
  #add(page) {
    if (!this.#open) throw wrong("the browser is closed", Error);
    this.#pages = [...this.#pages.filter((p) => p.connected ?? !p.isClosed()), page];
    return page;
  }
  async newPage() {
    return this.#add(new Page(this.#options, this));
  }
  async createBrowserContext() {
    return this.#add(new Browser(this.#options));
  }
  browserContexts() {
    return [this, ...this.#pages.filter((p) => p.connected)];
  }
  async pages() {
    return this.#pages.filter((p) => p.isClosed?.() === false);
  }
  process() {
    return null;
  }
  wsEndpoint() {
    return "";
  }
  /** Without the last number, which changes with every release. */
  async version() {
    return "blood-pdf/0.2";
  }
  userAgent() {
    return this.version();
  }
  async close() {
    this.#open = false;
    for (const p of this.#pages) await p.close();
  }
  disconnect() {
    return this.close();
  }
}

// What needs a browser that runs scripts or draws pixels.
function refuse(name, instead = "give setContent() the finished HTML, see https://github.com/luisfelipeluis49/blood-pdf/blob/main/docs/moving.md") {
  throw wrong(`${name}() needs a browser, and blood-pdf runs no scripts; ${instead}`);
}
for (const name of ("evaluateOnNewDocument $ $$ $eval $$eval waitForSelector waitForFunction waitForRequest waitForResponse screenshot click type focus hover select " +
  "setRequestInterception exposeFunction addScriptTag goBack goForward createCDPSession").split(" ")) {
  Page.prototype[name] = async () => refuse("page." + name, name === "setRequestInterception" ? "launch() takes a function as `assets`, which decides what is loaded" : undefined);
}
for (const name of ["evaluate", "evaluateHandle"]) Page.prototype[name] = async (code) => {
  // Fonts are always loaded before anything is laid out.
  if (String(code).replace(/\b(async|function|return|await)\b|=>|[\s(){};]/g, "") !== "document.fonts.ready") refuse("page." + name);
  return { async dispose() {} };
};
// There is nothing to wait for or to set, so these only keep existing code running.
for (const name of "waitForNetworkIdle waitForNavigation waitForTimeout bringToFront setCacheEnabled setBypassCSP".split(" ")) Page.prototype[name] = async () => null;
for (const { prototype } of [Page, Browser]) {
  prototype.on = prototype.off = prototype.once = function () {
    return this;
  };
  // These throw at once, as they give no promise.
  for (const name of ["target", "targets"]) prototype[name] = () => refuse(name);
  prototype[Symbol.asyncDispose ?? Symbol.for("Symbol.asyncDispose")] = function () {
    return this.close();
  };
}

/** Puppeteer's entry point. */
export async function launch(options) {
  return new Browser(options);
}
/** There is nothing to connect to, so this is `launch`. */
export const connect = launch;

export default { launch, connect, pdf, createPDFStream };
