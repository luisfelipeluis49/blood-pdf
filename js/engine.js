/* @ts-self-types="./mod.d.ts" */
// The host side of the engine: options in, bytes out. Works in any runtime with WebAssembly.

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MM = 96 / 25.4;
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
let module = null;
let wasm = null;
let loading = null;

/** Sets the compiled engine: a `WebAssembly.Module`, or its bytes where the runtime may compile them. */
export function init(source) {
  source = source?.default ?? source;
  module = source instanceof WebAssembly.Module ? source : new WebAssembly.Module(source);
  wasm = null;
}

async function ready() {
  if (module) return;
  if (!host.load) throw new Error("blood-pdf: call init(wasm) before pdf() (see @pdfs/blood-pdf/workers)");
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

/** One call into the engine. `parts`: document, header, footer, date, information. */
function run(parts, assets, options, ranges) {
  if (!wasm) {
    wasm = new WebAssembly.Instance(module, {}).exports;
    wasm.__wasm_call_ctors();
  }
  const { memory, blood_free: free } = wasm;
  const alloc = (n) => {
    const p = wasm.blood_alloc(n, 16);
    if (!p) throw new RangeError("out of memory");
    return p;
  };
  const size = parts.reduce((n, p) => n + p.length, 0);
  let cap = size * 3 + assets.length * 2 + 65536;
  try {
    const src = alloc(size + 16);
    const data = alloc(assets.length + 16);
    const opt = alloc(256 + ranges.length * 4);
    const info = opt + 128 + ranges.length * 4;
    let to = src;
    const ends = [];
    const bytes = new Uint8Array(memory.buffer);
    for (const p of parts) {
      bytes.set(p, to);
      ends.push((to += p.length) - src);
    }
    bytes.set(assets, data);
    const words = [...options, ...ends.slice(0, 4), ...ranges];
    new Int32Array(memory.buffer, opt, words.length).set(words);
    for (;;) {
      const out = alloc(cap);
      const code = wasm.bp_render(src, size, data, assets.length, opt, words.length * 4, out, cap, info, 20);
      // The memory may have grown, so the views are made anew.
      const [need, pages, bits, used, tail] = new Uint32Array(memory.buffer, info, 5);
      if (code === 1) {
        free(out);
        cap = need;
        continue;
      }
      const pdf = new Uint8Array(memory.buffer, out, need - tail).slice();
      const notes = decoder.decode(new Uint8Array(memory.buffer, out + need - tail, tail));
      for (const p of [out, opt, data, src]) free(p);
      // Memory never shrinks: start afresh rather than hold on to a lot of it.
      if (memory.buffer.byteLength > 48 << 20) wasm = null;
      return { pdf, pages, bits, used, notes: notes.split("\n").filter(Boolean) };
    }
  } catch (cause) {
    // A trap leaves the instance in an unknown state.
    wasm = null;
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
  if (typeof value !== "number" || !(value >= 0 && value < 20000)) throw new TypeError(`blood-pdf: invalid ${name}`);
  return value;
}

function parseRanges(text) {
  const out = [];
  for (const part of String(text ?? "").split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d*)(?:\s*(-)\s*(\d*))?$/.exec(part);
    const from = +(m?.[1] || 1);
    const to = m?.[2] ? +(m[3] || 1e9) : from;
    if (!m || (!m[1] && !m[3]) || from < 1 || to < from) throw new TypeError(`blood-pdf: invalid pageRanges "${text}"`);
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
  let out = "";
  for (const key of ["title", "author", "subject", "keywords", "creator"]) {
    if (meta[key]) out += "/" + key[0].toUpperCase() + key.slice(1) + pdfText(meta[key]);
  }
  const date = meta.creationDate === undefined ? new Date() : meta.creationDate;
  if (date) {
    const iso = date.toISOString && !isNaN(date) ? date.toISOString() : "";
    if (!/^\d{4}-/.test(iso)) throw new TypeError("blood-pdf: invalid metadata.creationDate");
    out += "/CreationDate(D:" + iso.replace(/\..*|[-:T]/g, "") + "Z)";
  }
  return out;
}

const HEADER =
  '<div style="font-size:8px;width:100%;display:flex;padding:0 40px"><span class="date"></span><span class="title" style="flex:1;text-align:center"></span></div>';
const FOOTER =
  '<div style="font-size:8px;width:100%;text-align:right;padding:0 40px"><span class="pageNumber"></span>/<span class="totalPages"></span></div>';

const KNOWN = Object.fromEntries(("format width:sn height:sn landscape margin scale:n printBackground preferCSSPageSize pageRanges displayHeaderFooter " +
  "headerTemplate:s footerTemplate:s outline compress mediaType metadata:o fonts:a assets:of path:s onWarning:f tagged omitBackground timeout " +
  "waitForFonts attachments:a encryption:o sign:f security:o").split(" ").map((k) => [...k.split(":"), ""]));
const WARNINGS = [
  [8, "table_limit", "A table has more columns than the engine can lay out"],
  [32, "depth_limit", "Elements are nested too deeply; the innermost ones were flattened"],
  [64, "unsupported_selector", "A CSS selector or @container is not supported; its rule was skipped"],
  [1024, "page_limit", "The document has more than 50000 pages; the rest was left out"],
  [128, "unsupported_svg", "An SVG uses a feature that is not supported"],
  [2, "unsupported_css", "CSS not supported: a property in @page, or margins of @page :first that change the width"],
  [4, "unsupported_css", "CSS not supported: @import"],
  [16, "unsupported_css", "CSS not supported: ::first-line"],
  [256, "unsupported_css", "CSS not supported: weights of a variable font; it is printed in its default weight"],
  [2048, "unsupported_css", "CSS not supported: a named page after the start of the document"],
  [4096, "unsupported_css", "CSS not supported: dir=rtl"],
  [512, "unsupported_element", "Not drawn as in a browser: <iframe>, <video> without a poster, <ruby>, <math>, or an <input> of type range, color or file"],
];

// ── rendering

export function bytesOf(v, what = "the HTML") {
  if (typeof v === "string") return encoder.encode(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (v?.byteLength >= 0) return new Uint8Array(v);
  throw new TypeError(`blood-pdf: ${what} has to be a string, a Uint8Array or an ArrayBuffer`);
}

const own = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);

/** Content from `assets`, which `req` tells about the page: `{ base, headers, cookies, security }`. */
async function get(source, url, kind, req) {
  const data = typeof source === "function" ? await source(url, kind, req) : source instanceof Map ? source.get(url) : source && own(source, url);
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
  if (typeof html !== "string") html = decoder.decode(bytesOf(html));
  const at = /<\/head\s*>|<body\b/i.exec(html)?.index ?? /^\s*(<!doctype[^>]*>)?\s*(<html\b[^>]*>)?/i.exec(html)[0].length;
  return html.slice(0, at) + more + html.slice(at);
}

/** Puts linked style sheets in place of their `<link>` elements. */
async function inlineStyles(html, load) {
  if (typeof html !== "string") html = decoder.decode(bytesOf(html));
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

/**
 * Renders HTML to a PDF.
 * @param {string | Uint8Array} html
 * @param {import("./mod.d.ts").PDFOptions} [options]
 * @returns {Promise<Uint8Array>}
 */
export function pdf(html, options) {
  return render(html, options);
}

/** `page`: the address, headers and cookies of a {@link Page}. */
async function render(html, options, page = {}, features = 0) {
  const o = options ?? {};
  if (typeof o !== "object") throw new TypeError("blood-pdf: options has to be an object");
  const warn = (code, message, more) => o.onWarning?.({ code, message, ...more });
  const { pdfa, pdfua } = o.metadata ?? {};
  if (pdfa && o.encryption) throw new RangeError("blood-pdf: PDF/A does not allow encryption");
  for (const key in o) {
    const v = o[key], may = own(KNOWN, key);
    if (v == null) continue;
    if (may === undefined) warn("unsupported_option", `The option "${key}" is ${/^(imageQuality|maxImageDpi|maxMemoryBytes)$/.test(key) ? "not supported" : "unknown"}`);
    else if (may && !may.includes(Array.isArray(v) ? "a" : (typeof v)[0])) throw new TypeError(`blood-pdf: the option "${key}" cannot be ${Array.isArray(v) ? "an array" : "a " + typeof v}`);
  }

  const paper = o.format != null || o.width == null && o.height == null
    ? own(PAPER_FORMATS_PX, String(o.format ?? "letter").toLowerCase())
    : PAPER_FORMATS_PX.letter;
  if (!paper) throw new TypeError(`blood-pdf: unknown paper format "${o.format}"`);
  let width = o.format != null ? paper.width : length(o.width, "width", paper.width);
  let height = o.format != null ? paper.height : length(o.height, "height", paper.height);
  if (o.landscape) [width, height] = [height, width];
  if (typeof (o.margin ?? {}) !== "object") throw new TypeError("blood-pdf: margin has to be an object with top, right, bottom and left");
  const margin = ["top", "right", "bottom", "left"].map((side) => length(o.margin?.[side], "margin." + side, 0));
  if (width - margin[1] - margin[3] < 1 || height - margin[0] - margin[2] < 1) {
    throw new RangeError("blood-pdf: the margins leave no room on the page");
  }
  const scale = o.scale ?? 1;
  if (!(scale >= 0.1 && scale <= 2)) throw new RangeError("blood-pdf: scale has to be between 0.1 and 2");
  if (!["print", "screen"].includes(o.mediaType ?? "print")) throw new TypeError(`blood-pdf: unknown media type "${o.mediaType}"`);
  const ranges = parseRanges(o.pageRanges);
  const needPost = !!(o.attachments?.length || pdfa || pdfua || o.encryption || o.sign);
  const flags = features | (o.printBackground ? 1 : 0) | (o.preferCSSPageSize ? 2 : 0) | (o.mediaType === "screen" ? 4 : 0) |
    (o.outline ? 16 : 0) | (o.compress == null ? 64 : o.compress ? 32 : 0) |
    // post.js reads a cross-reference table and no object streams.
    (needPost ? 128 : 0) | (o.tagged || pdfua ? 1024 : 0);

  let head = "", foot = "", date = "";
  if (o.displayHeaderFooter) {
    head = o.headerTemplate || HEADER;
    foot = o.footerTemplate || FOOTER;
    if (/\bdate\b/.test(head + foot)) date = new Date().toLocaleString("en-US", { dateStyle: "short", timeStyle: "short" });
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
  const req = { ...page, security: o.security ?? page.security };
  const load = async (url, kind, from = source) => {
    if (assets.has(url)) return assets.get(url);
    let data = null;
    try {
      data = await get(from, url, kind, req);
      if (data && kind === "font") data = await font(data, url);
    } catch (cause) {
      warn(/^asset_/.test(cause?.code) ? cause.code : "asset_fetch_failed", `Could not load ${url}: ${cause?.message ?? cause}`, { url, kind });
    }
    assets.set(url, data);
    return data;
  };
  let css = "";
  const rule = ({ family, weight = 400, weightMax = weight, italic }, i, max = weightMax) => {
    css += `@font-face{font-family:"${String(family).replace(/["\\<]/g, "")}";font-weight:${+weight} ${+max};${italic ? "font-style:italic;" : ""}src:url(font:${i})}`;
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
  await ready();
  if (source) {
    if (typeof html !== "string") html = decoder.decode(bytesOf(html));
    // Relative addresses are resolved against <base href> or the page's address.
    const href = /<base\b[^<>]*\shref\s*=\s*["']?([^"'\s>]+)/i.exec(html)?.[1];
    try {
      req.base = new URL(href ?? page.url, page.url).href;
    } catch {
      req.base = page.url;
    }
    html = await inlineStyles(html, load);
  }
  // WOFF 2 fonts in data: URLs become assets, since the engine cannot unpack them.
  const inline = (text) => {
    const was = text;
    if (typeof text !== "string") text = decoder.decode(bytesOf(text));
    const out = text.includes("d09GM") && text.replace(/url\(\s*(["']?)data:[^,"')]*;base64,\s*(d09GM[^"')]*)\1\s*\)/gi, (all, _, b64) => {
      try {
        const name = `inline:${assets.size}.woff2`;
        assets.set(name, Uint8Array.from(atob(b64.replace(/\s|%0A/gi, "")), (c) => c.charCodeAt(0)));
        return `url(${name})`;
      } catch {
        return all;
      }
    });
    return out && out !== text ? out : was;
  };
  [html, head, foot] = [html, head, foot].map(inline);
  for (const [url, data] of assets) if (data && /^(font|inline):/.test(url)) assets.set(url, await font(data, url));
  const parts = [html, head, foot, date, information(o.metadata)].map(bytesOf);
  const words = [flags, width * 64, height * 64, ...margin.map((v) => v * 64), scale * 65536].map(Math.round);

  // A first look finds out which files are missing. Text with these letters needs a font.
  let probe = source && /<img|url\(/i.test(html + head + foot) || spare[0] && html.match?.(/[\u0100-\u0151\u0370-\u1fff]/);
  let result, done = 0;
  for (;;) {
    result = run(parts, pack(assets), probe ? [words[0] | 8, ...words.slice(1)] : words, ranges);
    const missing = source ? result.notes.filter((n) => "if".includes(n[0]) && !assets.has(n.slice(1))) : [];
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
    await Promise.all(more);
    if (css) parts[0] = bytesOf(html = withHead(html, `<style>${css}</style>`));
    probe = false;
  }
  if (ranges.length && ranges.every((v, i) => i % 2 || v > result.pages)) {
    throw new RangeError(`blood-pdf: pageRanges "${o.pageRanges}" is outside the ${result.pages} page(s) of the document`);
  }
  if (o.onWarning) {
    const lost = { m: [], s: [] };
    for (const n of result.notes) {
      const what = n.slice(1);
      if (n[0] === "i") warn("missing_image", `Image not found: ${what}`, { url: what, kind: "image" });
      if (n[0] === "b") warn("bad_image", `Image is damaged, or not PNG, JPEG or SVG: ${what}`, { url: what, kind: "image" });
      if (n[0] === "f") warn("missing_font", `Font not found: ${what}`, { url: what, kind: "font" });
      if (n[0] === "g") warn("bad_font", `Font is damaged, or not TTF, OTF, WOFF or WOFF 2: ${why.has(what) ? why.get(what) + ": " : ""}${what}`, { url: what, kind: "font" });
      if (n[0] === "c") warn("unsupported_css", `CSS not supported: ${what}`);
      lost[n[0]]?.push(`"${String.fromCodePoint(what)}" (U+${(+what).toString(16).toUpperCase().padStart(4, 0)})`);
    }
    // The engine names 20 characters at most.
    const names = (list) => list.join(", ") + (list[19] ? " …" : "");
    if (lost.m[0]) warn("missing_glyph", `No font has ${names(lost.m)}; standard fonts are for Western Europe, so give others with @font-face or "fonts": @pdfs/blood-pdf-fonts has Latin, Greek and Cyrillic`);
    if (lost.s[0]) warn("missing_glyph", `Script not supported for ${names(lost.s)}; blood-pdf does not shape Arabic, Hebrew, Indic, Myanmar or Khmer`);
    for (const [bit, code, message] of WARNINGS) if (result.bits & bit) warn(code, message);
  }
  let out = result.pdf;
  if (needPost) out = await (await import("./post.js")).post(out, o);
  if (o.path) {
    if (!host.write) throw new TypeError('blood-pdf: the option "path" needs a file system');
    await host.write(o.path, out);
  }
  return out;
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

/** Decodes a URL the way browsers do: a stray `%` stands for itself. */
const unescaped = (text) =>
  text.replace(/(?:%[\da-f]{2})+/gi, (run) => decoder.decode(Uint8Array.from(run.slice(1).split("%"), (x) => parseInt(x, 16))));

/** A document on its way to a PDF. Scripts do not run, and only `assets` fetches anything. */
export class Page {
  #html = "";
  #styles = "";
  #fonts = [];
  #url = "about:blank";
  #media;
  #features = 0;
  #viewport;
  #closed = false;
  #defaults;
  #timeout = 30000;
  #headers = {};
  #cookies = [];
  #ua;

  constructor(defaults = {}) {
    this.#defaults = defaults;
    const vp = defaults.defaultViewport !== undefined ? defaults.defaultViewport : defaults.viewport;
    this.#viewport = vp === undefined ? { width: 800, height: 600 } : vp;
    const timeout = defaults.defaultTimeout ?? defaults.timeout;
    if (timeout != null) this.setDefaultTimeout(timeout);
  }
  #open() {
    if (this.#closed) throw new Error("blood-pdf: the page is closed");
  }
  /** What `assets` learns about the page. */
  #request(url = this.#url, security, referer) {
    const headers = { ...this.#headers };
    if (this.#ua != null) headers["user-agent"] = this.#ua;
    if (referer != null) {
      for (const k in headers) if (k.toLowerCase() === "referer") delete headers[k];
      headers.referer = referer;
    }
    return { url, headers, cookies: this.#cookies, security: security ?? this.#defaults.security };
  }
  async setContent(html, options) {
    this.#open();
    typeof html === "string" || bytesOf(html);
    if (options?.signal?.aborted) throw options.signal.reason ?? new Error("blood-pdf: aborted");
    this.#url = "about:blank";
    this.#html = html;
    this.#styles = "";
  }
  async goto(url, options) {
    this.#open();
    if (options?.signal?.aborted) throw options.signal.reason ?? new Error("blood-pdf: aborted");
    url = String(url);
    const m = /^data:text\/html([^,]*),([^]*)$/i.exec(url);
    let html = "";
    if (m) html = /;base64/i.test(m[1]) ? Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)) : unescaped(m[2]);
    else if (url !== "about:blank") {
      html = await get(this.#defaults.assets, url, "document", this.#request(url, options?.security, options?.referer));
      if (options?.signal?.aborted) throw options.signal.reason ?? new Error("blood-pdf: aborted");
      if (!html) throw new TypeError(`blood-pdf: could not load ${url}; for http(s) pages give launch() \`assets: net()\` from @pdfs/blood-pdf/net, or use setContent()`);
    }
    this.#url = url;
    this.#html = html;
    this.#styles = "";
    return null;
  }
  async addStyleTag({ content, url, path } = {}) {
    this.#open();
    if (path != null) {
      if (!host.read) throw new TypeError('blood-pdf: addStyleTag({ path }) needs a file system');
      content = decoder.decode(await host.read(path));
    }
    if (content == null && url == null) throw new TypeError("blood-pdf: addStyleTag() needs content, url or path");
    this.#styles += content != null ? `<style>${content}</style>` : `<link rel="stylesheet" href="${String(url).replaceAll("&", "&amp;").replaceAll('"', "&quot;")}">`;
  }
  addFont(font) {
    if (!font?.family || !font.data) throw new TypeError("blood-pdf: addFont() needs family and data");
    this.#fonts.push(font);
  }
  async emulateMediaType(type) {
    this.#open();
    if (type != null && type !== "print" && type !== "screen") throw new TypeError(`blood-pdf: unknown media type "${type}"`);
    this.#media = type ?? undefined;
  }
  /** Only `prefers-color-scheme: dark` and `prefers-reduced-motion: reduce` change what prints. */
  async emulateMediaFeatures(features) {
    this.#open();
    this.#features = 0;
    for (const { name, value } of features ?? []) {
      if (value === (name === "prefers-color-scheme" ? "dark" : name === "prefers-reduced-motion" && "reduce")) this.#features |= name === "prefers-color-scheme" ? 256 : 512;
    }
  }
  async setViewport(viewport) {
    this.#viewport = viewport;
  }
  viewport() {
    return this.#viewport && { ...this.#viewport };
  }
  setDefaultTimeout(timeout) {
    if (!(timeout >= 0 && timeout < Infinity)) throw new RangeError("blood-pdf: a timeout is a number of milliseconds");
    this.#timeout = timeout;
  }
  getDefaultTimeout() {
    return this.#timeout;
  }
  setDefaultNavigationTimeout(timeout) {
    if (!(timeout >= 0 && timeout < Infinity)) throw new RangeError("blood-pdf: a timeout is a number of milliseconds");
  }
  /** Sent with what `assets` loads, if it is a loader from `@pdfs/blood-pdf/net`. */
  async setExtraHTTPHeaders(headers) {
    for (const key in headers) if (typeof headers[key] !== "string") throw new TypeError(`blood-pdf: the header "${key}" is not a string`);
    this.#headers = { ...headers };
  }
  async setUserAgent(ua) {
    this.#ua = ua;
  }
  async setCookie(...cookies) {
    for (const c of cookies) {
      if (!c?.name || typeof c.name !== "string") throw new TypeError("blood-pdf: a cookie needs a name");
      this.#cookies = [...this.#cookies.filter((d) => d.name !== c.name || d.domain !== c.domain || d.path !== c.path), { ...c, url: c.url ?? this.#url }];
    }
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
  async pdf(options) {
    this.#open();
    const { assets, onWarning } = this.#defaults;
    const html = this.#styles ? await this.content() : this.#html;
    return render(html, { assets, onWarning, mediaType: this.#media, ...options, fonts: [...this.#fonts, ...(options?.fonts ?? [])] }, this.#request(), this.#features);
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
  async [Symbol.asyncDispose ?? Symbol.for("Symbol.asyncDispose")]() {
    await this.close();
  }
}
// There is nothing to wait for or to set, so these only keep existing code running.
for (const name of ["waitForNetworkIdle", "setCacheEnabled", "setBypassCSP", "emulateTimezone"]) Page.prototype[name] = async () => {};
for (const name of ["on", "off", "once"]) Page.prototype[name] = function () {
  return this;
};
// These need a browser that runs scripts or draws pixels.
for (const name of "evaluate evaluateHandle evaluateOnNewDocument $ $$ $eval $$eval waitForSelector waitForFunction screenshot click type focus hover select setRequestInterception exposeFunction addScriptTag".split(" ")) {
  Page.prototype[name] = async () => {
    throw new TypeError(`blood-pdf: page.${name}() needs a browser, and blood-pdf runs no scripts; give setContent() the finished HTML`);
  };
}

/** Hands out pages; there is no process behind it. */
export class Browser {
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
  async newPage() {
    if (!this.#open) throw new Error("blood-pdf: the browser is closed");
    const page = new Page(this.#options);
    this.#pages.push(page);
    return page;
  }
  async pages() {
    return this.#pages.filter((p) => !p.isClosed());
  }
  async close() {
    this.#open = false;
    for (const p of this.#pages) await p.close();
  }
  async [Symbol.asyncDispose ?? Symbol.for("Symbol.asyncDispose")]() {
    await this.close();
  }
}

/** Puppeteer's entry point. */
export async function launch(options) {
  return new Browser(options);
}

export default { launch, pdf, createPDFStream };
