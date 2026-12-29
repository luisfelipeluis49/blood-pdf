/* @ts-self-types="./mod.d.ts" */
// Pure-JS MathML Core preprocessor for @pdfs/blood-pdf (0 B Core WASM cost).
// Turns <math>...</math> into HTML+CSS and crisp inline SVG that prints cleanly in blood-pdf.

const MAX_DEPTH = 64;

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
  ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", hairsp: "\u200a",
  ZeroWidthSpace: "\u200b", zwnj: "\u200c", zwj: "\u200d",
  ApplyFunction: "\u2061", af: "\u2061",
  InvisibleTimes: "\u2062", it: "\u2062",
  InvisibleComma: "\u2063", ic: "\u2063",
  InvisiblePlus: "\u2064",
  DifferentialD: "d", dd: "d", ExponentialE: "e", ee: "e", ImaginaryI: "i", ii: "i",
  // Greek lowercase
  alpha: "\u03b1", beta: "\u03b2", gamma: "\u03b3", delta: "\u03b4", epsilon: "\u03b5",
  varepsilon: "\u03b5", epsiv: "\u03b5", zeta: "\u03b6", eta: "\u03b7", theta: "\u03b8",
  vartheta: "\u03d1", iota: "\u03b9", kappa: "\u03ba", lambda: "\u03bb", mu: "\u03bc",
  nu: "\u03bd", xi: "\u03be", omicron: "\u03bf", pi: "\u03c0", varpi: "\u03d6",
  rho: "\u03c1", varrho: "\u03f1", sigma: "\u03c3", varsigma: "\u03c2", tau: "\u03c4",
  upsilon: "\u03c5", phi: "\u03c6", varphi: "\u03d5", chi: "\u03c7", psi: "\u03c8", omega: "\u03c9",
  // Greek uppercase
  Alpha: "\u0391", Beta: "\u0392", Gamma: "\u0393", Delta: "\u0394", Epsilon: "\u0395",
  Zeta: "\u0396", Eta: "\u0397", Theta: "\u0398", Iota: "\u0399", Kappa: "\u039a",
  Lambda: "\u039b", Mu: "\u039c", Nu: "\u039d", Xi: "\u039e", Omicron: "\u039f",
  Pi: "\u03a0", Rho: "\u03a1", Sigma: "\u03a3", Tau: "\u03a4", Upsilon: "\u03a5",
  Phi: "\u03a6", Chi: "\u03a7", Psi: "\u03a8", Omega: "\u03a9",
  // Operators & relations
  plusmn: "\u00b1", pm: "\u00b1", mnplus: "\u2213", mp: "\u2213",
  minus: "\u2212", times: "\u00d7", divide: "\u00f7", cdot: "\u00b7", sdot: "\u22c5",
  ast: "\u2217", star: "\u22c6", oplus: "\u2295", ominus: "\u2296", otimes: "\u2297",
  oslash: "\u2298", odot: "\u2299", circ: "\u2218", bullet: "\u2219",
  le: "\u2264", leq: "\u2264", ge: "\u2265", geq: "\u2265", ne: "\u2260", neq: "\u2260",
  approx: "\u2248", equiv: "\u2261", sim: "\u223c", simeq: "\u2243", cong: "\u2245",
  prop: "\u221d", propto: "\u221d", ll: "\u226a", gg: "\u226b",
  infin: "\u221e", sum: "\u2211", prod: "\u220f", coprod: "\u2210",
  int: "\u222b", Int: "\u222c", iiint: "\u222d", oint: "\u222e", conint: "\u222e",
  part: "\u2202", nabla: "\u2207", radic: "\u221a",
  forall: "\u2200", exist: "\u2203", exists: "\u2203", nexist: "\u2204",
  empty: "\u2205", emptyv: "\u2205", varnothing: "\u2205",
  isin: "\u2208", notin: "\u2209", ni: "\u220b",
  sub: "\u2282", subset: "\u2282", sup: "\u2283", supset: "\u2283",
  sube: "\u2286", subseteq: "\u2286", supe: "\u2287", supseteq: "\u2287",
  nsub: "\u2284", nsup: "\u2285",
  cup: "\u222a", cap: "\u2229", bigcup: "\u22c3", bigcap: "\u22c2", setminus: "\u2216",
  and: "\u2227", land: "\u2227", or: "\u2228", lor: "\u2228", not: "\u00ac", lnot: "\u00ac",
  // Arrows
  larr: "\u2190", rarr: "\u2192", uarr: "\u2191", darr: "\u2193", harr: "\u2194",
  lArr: "\u21d0", rArr: "\u21d2", uArr: "\u21d1", dArr: "\u21d3", hArr: "\u21d4",
  iff: "\u21d4", map: "\u21a6", mapsto: "\u21a6",
  // Geometry & misc
  perp: "\u22a5", parallel: "\u2225", par: "\u2225", ang: "\u2220", angle: "\u2220",
  deg: "\u00b0", prime: "\u2032", Prime: "\u2033",
  hellip: "\u2026", mldr: "\u2026", cdots: "\u22ef", ctdot: "\u22ef", vdots: "\u22ee", ddots: "\u22f1", dtdot: "\u22f1",
  there4: "\u2234", because: "\u2235", mid: "\u2223", Vert: "\u2016",
  // Delimiters
  lang: "\u27e8", langle: "\u27e8", rang: "\u27e9", rangle: "\u27e9",
  lceil: "\u2308", rceil: "\u2309", lfloor: "\u230a", rfloor: "\u230b",
  // Number sets & special
  reals: "\u211d", naturals: "\u2115", integers: "\u2124", rationals: "\u211a", complexes: "\u2102",
  Ropf: "\u211d", Nopf: "\u2115", Zopf: "\u2124", Qopf: "\u211a", Copf: "\u2102", Hopf: "\u210d", Popf: "\u2119",
  hbar: "\u210f", ell: "\u2113", wp: "\u2118", image: "\u2111", real: "\u211c", aleph: "\u2135",
  // Accents
  Hat: "^", Tilde: "~", OverBar: "\u00af", macr: "\u00af", breve: "\u02d8", dot: "\u02d9", die: "\u00a8",
  OverBrace: "\u23de", UnderBrace: "\u23df",
};

const VOID_TAGS = new Set(["mspace", "mprescripts", "none", "malignmark", "maligngroup"]);
const INVISIBLE_RE = /[\u2061-\u2064\u200b]/g;
const DELIMITERS = new Set(["(", ")", "[", "]", "{", "}", "|", "\u2223", "\u2016", "\u27e8", "\u27e9", "\u2308", "\u2309", "\u230a", "\u230b"]);
const LARGE_OPS = new Set(["\u2211", "\u220f", "\u2210", "\u222b", "\u222c", "\u222d", "\u222e", "\u222f", "\u2230", "\u22c0", "\u22c1", "\u22c2", "\u22c3", "\u2a00", "\u2a01", "\u2a02", "\u2a04", "\u2a06"]);
const MOVABLE_LIMITS = new Set(["\u2211", "\u220f", "\u2210", "\u22c0", "\u22c1", "\u22c2", "\u22c3", "\u2a00", "\u2a01", "\u2a02", "\u2a04", "\u2a06", "lim", "max", "min", "sup", "inf", "liminf", "limsup", "det", "gcd", "Pr"]);
const ACCENT_CHARS = new Set(["^", "~", "\u00af", "\u203e", "\u02c6", "\u02c7", "\u02c9", "\u02cb", "\u02d8", "\u02d9", "\u02da", "\u02dc", "\u02dd", "\u00a8", "\u00b4", "`", "\u2190", "\u2192", "\u2194", "\u21bc", "\u21c0", "\u23de", "\u23df", "\u20d7", "\u20d6", "\u20db", "\u20dc"]);
const RELATION_OPS = new Set(["=", "\u2260", "<", ">", "\u2264", "\u2265", "\u2248", "\u2261", "\u223c", "\u2243", "\u2245", "\u221d", "\u226a", "\u226b", "\u2208", "\u2209", "\u220b", "\u2282", "\u2283", "\u2286", "\u2287", "\u2284", "\u2285", "\u2190", "\u2192", "\u2194", "\u21d0", "\u21d2", "\u21d4", "\u21a6", "\u22a2", "\u22a8", "\u22a5", "\u2225", ":="]);
const BINARY_OPS = new Set(["+", "-", "\u2212", "\u00b1", "\u2213", "\u00d7", "\u00f7", "\u00b7", "\u22c5", "\u2217", "\u2295", "\u2296", "\u2297", "\u2298", "\u2299", "\u2218", "\u222a", "\u2229", "\u2216", "\u2227", "\u2228"]);
const PUNCT_OPS = new Set([",", ";", ":", "\u2026"]);
const TALL_TAGS = new Set(["mfrac", "msqrt", "mroot", "mtable", "munderover", "munder", "mover", "msubsup", "mmultiscripts", "mfenced", "menclose"]);

// Unicode Mathematical Alphanumeric Symbols exceptions.
const DOUBLE_STRUCK_MAP = { C: "\u2102", H: "\u210d", N: "\u2115", P: "\u2119", Q: "\u211a", R: "\u211d", Z: "\u2124" };
const SCRIPT_MAP = { B: "\u212c", E: "\u2130", F: "\u2131", H: "\u210b", I: "\u2110", L: "\u2112", M: "\u2133", R: "\u211b", e: "\u212f", g: "\u210a", o: "\u2134" };
const FRAKTUR_MAP = { C: "\u212d", H: "\u210c", I: "\u2111", R: "\u211c", Z: "\u2128" };

function decodeEntities(text) {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|([a-zA-Z][a-zA-Z0-9]*));/g, (all, dec, hex, name) => {
    if (dec || hex) {
      const cp = dec ? parseInt(dec, 10) : parseInt(hex, 16);
      if (cp < 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return "\ufffd";
      return String.fromCodePoint(cp);
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, name) ? ENTITIES[name] : all;
  });
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => (
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;"
  ));
}

function mapMathVariant(text, variant) {
  let out = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (variant === "double-struck") {
      if (DOUBLE_STRUCK_MAP[ch]) out += DOUBLE_STRUCK_MAP[ch];
      else if (cp >= 0x41 && cp <= 0x5a) out += String.fromCodePoint(0x1d538 + (cp - 0x41));
      else if (cp >= 0x61 && cp <= 0x7a) out += String.fromCodePoint(0x1d552 + (cp - 0x61));
      else if (cp >= 0x30 && cp <= 0x39) out += String.fromCodePoint(0x1d7d8 + (cp - 0x30));
      else out += ch;
    } else if (variant === "script") {
      if (SCRIPT_MAP[ch]) out += SCRIPT_MAP[ch];
      else if (cp >= 0x41 && cp <= 0x5a) out += String.fromCodePoint(0x1d49c + (cp - 0x41));
      else if (cp >= 0x61 && cp <= 0x7a) out += String.fromCodePoint(0x1d4b6 + (cp - 0x61));
      else out += ch;
    } else if (variant === "bold-script") {
      if (cp >= 0x41 && cp <= 0x5a) out += String.fromCodePoint(0x1d4d0 + (cp - 0x41));
      else if (cp >= 0x61 && cp <= 0x7a) out += String.fromCodePoint(0x1d4ea + (cp - 0x61));
      else out += ch;
    } else if (variant === "fraktur") {
      if (FRAKTUR_MAP[ch]) out += FRAKTUR_MAP[ch];
      else if (cp >= 0x41 && cp <= 0x5a) out += String.fromCodePoint(0x1d504 + (cp - 0x41));
      else if (cp >= 0x61 && cp <= 0x7a) out += String.fromCodePoint(0x1d51e + (cp - 0x61));
      else out += ch;
    } else if (variant === "bold-fraktur") {
      if (cp >= 0x41 && cp <= 0x5a) out += String.fromCodePoint(0x1d56c + (cp - 0x41));
      else if (cp >= 0x61 && cp <= 0x7a) out += String.fromCodePoint(0x1d586 + (cp - 0x61));
      else out += ch;
    } else {
      out += ch;
    }
  }
  return out;
}

const SAFE_LEN_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:em|ex|px|pt|pc|cm|mm|in|rem|%)?$/i;
const SAFE_COLOR_RE = /^(?:#[0-9a-f]{3,8}|[a-z]{3,24}|rgba?\(\s*[\d.,\s%]+\)|hsla?\(\s*[\d.,\s%deg]+\))$/i;
const NAMED_MATH_SPACES = {
  veryverythinmathspace: "0.0556em",
  verythinmathspace: "0.1111em",
  thinmathspace: "0.1667em",
  mediummathspace: "0.2222em",
  thickmathspace: "0.2778em",
  verythickmathspace: "0.3333em",
  veryverythickmathspace: "0.3889em",
  negativeveryverythinmathspace: "-0.0556em",
  negativeverythinmathspace: "-0.1111em",
  negativethinmathspace: "-0.1667em",
  negativemediummathspace: "-0.2222em",
  negativethickmathspace: "-0.2778em",
  negativeverythickmathspace: "-0.3333em",
  negativeveryverythickmathspace: "-0.3889em",
};

function safeLength(value, allowNegative = false) {
  if (!value) return "";
  const v = value.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(NAMED_MATH_SPACES, v)) {
    const mapped = NAMED_MATH_SPACES[v];
    return !allowNegative && mapped.startsWith("-") ? "0" : mapped;
  }
  if (!SAFE_LEN_RE.test(v)) return "";
  if (!allowNegative && v.startsWith("-")) return "0";
  return /[%a-z]$/i.test(v) ? v : `${v}px`;
}

function safeThickness(value) {
  if (!value) return "0.06em";
  const v = value.trim().toLowerCase();
  if (v === "thin") return "0.04em";
  if (v === "medium") return "0.06em";
  if (v === "thick") return "0.12em";
  return safeLength(v, false) || "0.06em";
}

function safeColor(value) {
  if (!value) return "";
  const v = value.trim();
  return SAFE_COLOR_RE.test(v) ? v : "";
}

function safeAlign(value, allowed = ["left", "center", "right"]) {
  if (!value) return "";
  const v = value.trim().toLowerCase();
  return allowed.includes(v) ? v : "";
}

function safePrefix(prefix) {
  return /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(prefix ?? "") ? prefix : "bm";
}

function parseAttrs(raw) {
  const attrs = {};
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(raw))) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[key] = decodeEntities(val);
  }
  return attrs;
}

/** Lightweight XML/HTML parser for MathML fragments. */
function parseMathML(input) {
  const root = { tag: "#root", attrs: {}, children: [] };
  const stack = [root];
  let i = 0;
  const n = input.length;

  while (i < n) {
    const lt = input.indexOf("<", i);
    if (lt === -1) {
      if (i < n) stack[stack.length - 1].children.push({ text: decodeEntities(input.slice(i)) });
      break;
    }
    if (lt > i) {
      stack[stack.length - 1].children.push({ text: decodeEntities(input.slice(i, lt)) });
    }
    if (input.startsWith("<!--", lt)) {
      const end = input.indexOf("-->", lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (input.startsWith("<![CDATA[", lt)) {
      const end = input.indexOf("]]>", lt + 9);
      const text = input.slice(lt + 9, end === -1 ? n : end);
      stack[stack.length - 1].children.push({ text });
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (input[lt + 1] === "/") {
      const gt = input.indexOf(">", lt + 2);
      if (gt === -1) break;
      const closeTag = input.slice(lt + 2, gt).trim().toLowerCase().replace(/^.*:/, "");
      for (let s = stack.length - 1; s > 0; s--) {
        if (stack[s].tag === closeTag) {
          stack.length = s;
          break;
        }
      }
      i = gt + 1;
      continue;
    }
    // Find tag end '>' honoring quoted attribute values.
    let j = lt + 1;
    let quote = "";
    while (j < n) {
      const c = input[j];
      if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === ">") {
        break;
      }
      j++;
    }
    if (j >= n) break;
    const raw = input.slice(lt + 1, j);
    const selfClose = /\/\s*$/.test(raw);
    const cleaned = selfClose ? raw.replace(/\/\s*$/, "") : raw;
    const space = cleaned.search(/\s/);
    const fullTag = (space === -1 ? cleaned : cleaned.slice(0, space)).toLowerCase();
    const tag = fullTag.replace(/^.*:/, "");
    const attrStr = space === -1 ? "" : cleaned.slice(space + 1);
    const node = { tag, attrs: parseAttrs(attrStr), children: [] };
    if (stack.length < MAX_DEPTH) {
      stack[stack.length - 1].children.push(node);
      if (!selfClose && !VOID_TAGS.has(tag)) stack.push(node);
    } else {
      stack[stack.length - 1].children.push(node);
    }
    i = j + 1;
  }
  return root.children.filter((c) => c.tag);
}

function elementChildren(node) {
  return (node.children ?? []).filter((c) => c.tag && c.tag !== "malignmark" && c.tag !== "maligngroup");
}

function rawText(node) {
  if (node.text != null) return node.text;
  return (node.children ?? []).map(rawText).join("");
}

function hasTallSibling(nodes) {
  return nodes.some((c) => isTallNode(c));
}

function isTallNode(node) {
  if (!node?.tag) return false;
  if (TALL_TAGS.has(node.tag)) {
    if (node.tag === "mover" || node.tag === "munder") return true;
    return true;
  }
  if (node.tag === "mrow" || node.tag === "mstyle" || node.tag === "mpadded" || node.tag === "mphantom") {
    return hasTallSibling(elementChildren(node));
  }
  if (node.tag === "mo") {
    const t = rawText(node).trim();
    return LARGE_OPS.has(t);
  }
  return false;
}

function isAccentNode(node) {
  if (!node) return false;
  if (node.tag !== "mo") return false;
  const t = rawText(node).trim();
  return ACCENT_CHARS.has(t);
}

function variantStyle(variant) {
  switch (variant) {
    case "normal": return "font-style:normal;font-weight:400;";
    case "bold": return "font-style:normal;font-weight:700;";
    case "italic": return "font-style:italic;font-weight:400;";
    case "bold-italic": return "font-style:italic;font-weight:700;";
    case "sans-serif": return "font-family:sans-serif;font-style:normal;font-weight:400;";
    case "bold-sans-serif": return "font-family:sans-serif;font-style:normal;font-weight:700;";
    case "sans-serif-italic": return "font-family:sans-serif;font-style:italic;font-weight:400;";
    case "sans-serif-bold-italic": return "font-family:sans-serif;font-style:italic;font-weight:700;";
    case "monospace": return "font-family:monospace;font-style:normal;font-weight:400;";
    case "double-struck":
    case "script":
    case "bold-script":
    case "fraktur":
    case "bold-fraktur":
      return "font-style:normal;font-weight:400;";
    default: return "";
  }
}

function commonStyle(attrs, ctx, extra = "") {
  let s = "";
  const color = safeColor(attrs.mathcolor ?? attrs.color);
  const bg = safeColor(attrs.mathbackground ?? attrs.background);
  const size = safeLength(attrs.mathsize, false);
  if (color) s += `color:${color};`;
  if (bg) s += `background:${bg};`;
  if (size) s += `font-size:${size};`;
  const variant = attrs.mathvariant?.trim().toLowerCase();
  if (variant) s += variantStyle(variant);
  if (extra) s += extra;
  return s;
}

function styleAttr(css) {
  return css ? ` style="${css}"` : "";
}

function delimiterSvg(ch, p) {
  let d = "";
  let w = "0.42em";
  switch (ch) {
    case "(": d = "M8,1 C2,18 2,82 8,99"; break;
    case ")": d = "M2,1 C8,18 8,82 2,99"; break;
    case "[": d = "M8,1 L2.5,1 L2.5,99 L8,99"; break;
    case "]": d = "M2,1 L7.5,1 L7.5,99 L2,99"; break;
    case "{": d = "M8.5,1 C4.5,1 4.5,10 4.5,38 C4.5,46 3,49 1,50 C3,51 4.5,54 4.5,62 C4.5,90 4.5,99 8.5,99"; w = "0.5em"; break;
    case "}": d = "M1.5,1 C5.5,1 5.5,10 5.5,38 C5.5,46 7,49 9,50 C7,51 5.5,54 5.5,62 C5.5,90 5.5,99 1.5,99"; w = "0.5em"; break;
    case "|":
    case "\u2223": d = "M5,1 L5,99"; w = "0.28em"; break;
    case "\u2016": d = "M3,1 L3,99 M7,1 L7,99"; w = "0.38em"; break;
    case "\u27e8": d = "M8,1 L2,50 L8,99"; break;
    case "\u27e9": d = "M2,1 L8,50 L2,99"; break;
    case "\u2308": d = "M8,1 L2.5,1 L2.5,99"; break;
    case "\u2309": d = "M2,1 L7.5,1 L7.5,99"; break;
    case "\u230a": d = "M2.5,1 L2.5,99 L8,99"; break;
    case "\u230b": d = "M7.5,1 L7.5,99 L2,99"; break;
    default: return "";
  }
  return `<svg class="${p}-delim" viewBox="0 0 10 100" preserveAspectRatio="none" aria-hidden="true" style="width:${w}"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.15" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function radicalSvg(p) {
  return `<svg class="${p}-rad-svg" viewBox="0 0 14 40" preserveAspectRatio="none" aria-hidden="true"><path d="M1,23 L4,21 L7.5,38 L13.5,1.5" fill="none" stroke="currentColor" stroke-width="1.2" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function bevelSlashSvg(p) {
  return `<svg class="${p}-bevel-slash" viewBox="0 0 10 24" preserveAspectRatio="none" aria-hidden="true"><path d="M1.5,22 L8.5,2" fill="none" stroke="currentColor" stroke-width="1.1" vector-effect="non-scaling-stroke" stroke-linecap="round"/></svg>`;
}

function renderEnclosureOverlay(notations, p) {
  const paths = [];
  if (notations.has("updiagonalstrike")) paths.push(`<line x1="0" y1="100" x2="100" y2="0" stroke="currentColor" stroke-width="1.1" vector-effect="non-scaling-stroke"/>`);
  if (notations.has("downdiagonalstrike")) paths.push(`<line x1="0" y1="0" x2="100" y2="100" stroke="currentColor" stroke-width="1.1" vector-effect="non-scaling-stroke"/>`);
  if (notations.has("verticalstrike")) paths.push(`<line x1="50" y1="0" x2="50" y2="100" stroke="currentColor" stroke-width="1.1" vector-effect="non-scaling-stroke"/>`);
  if (notations.has("horizontalstrike")) paths.push(`<line x1="0" y1="50" x2="100" y2="50" stroke="currentColor" stroke-width="1.1" vector-effect="non-scaling-stroke"/>`);
  if (notations.has("updiagonalarrow")) paths.push(`<line x1="0" y1="100" x2="96" y2="4" stroke="currentColor" stroke-width="1.1" vector-effect="non-scaling-stroke"/><polyline points="82,4 97,3 96,18" fill="none" stroke="currentColor" stroke-width="1.1" vector-effect="non-scaling-stroke"/>`);
  if (notations.has("phasorangle")) paths.push(`<polyline points="0,100 100,100" fill="none" stroke="currentColor" stroke-width="1.1" vector-effect="non-scaling-stroke"/><line x1="0" y1="100" x2="22" y2="0" stroke="currentColor" stroke-width="1.1" vector-effect="non-scaling-stroke"/>`);
  if (!paths.length) return "";
  return `<svg class="${p}-enclose-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${paths.join("")}</svg>`;
}

function renderTextToken(text, attrs, ctx) {
  const variant = (attrs.mathvariant ?? ctx.mathvariant ?? "").trim().toLowerCase();
  if (ctx.unicodeMathVariant && variant && ["double-struck", "script", "bold-script", "fraktur", "bold-fraktur"].includes(variant)) {
    return escapeHtml(mapMathVariant(text, variant));
  }
  return escapeHtml(text);
}

function renderSequence(nodes, ctx) {
  const tall = hasTallSibling(nodes);
  return nodes.map((child, idx) => renderNode(child, { ...ctx, tall, prev: nodes[idx - 1], next: nodes[idx + 1] })).join("");
}

function renderRadical(baseHtml, indexHtml, attrs, ctx) {
  const p = ctx.prefix;
  const style = commonStyle(attrs, ctx);
  const idx = indexHtml ? `<span class="${p}-root-idx">${indexHtml}</span>` : "";
  return `<span class="${p}-sqrt"${styleAttr(style)}>${idx}<span class="${p}-rad-wrap">${radicalSvg(p)}<span class="${p}-radicand">${baseHtml}</span></span></span>`;
}

function renderFence(open, close, innerHtml, ctx, tall = true) {
  const p = ctx.prefix;
  const o = open ? (tall && DELIMITERS.has(open) ? delimiterSvg(open, p) : `<span class="${p}-mo">${escapeHtml(open)}</span>`) : "";
  const c = close ? (tall && DELIMITERS.has(close) ? delimiterSvg(close, p) : `<span class="${p}-mo">${escapeHtml(close)}</span>`) : "";
  return `<span class="${p}-mrow">${o}${innerHtml}${c}</span>`;
}

function renderNode(node, ctx, depth = 0) {
  if (!node) return "";
  if (depth > MAX_DEPTH) return "";
  if (node.text != null) {
    const t = node.text.trim();
    return t ? escapeHtml(t) : "";
  }
  const p = ctx.prefix;
  const attrs = node.attrs ?? {};
  const nextCtx = { ...ctx };
  if (attrs.mathvariant) nextCtx.mathvariant = attrs.mathvariant.trim().toLowerCase();
  if (attrs.displaystyle === "true") nextCtx.display = "block";
  else if (attrs.displaystyle === "false") nextCtx.display = "inline";
  const children = elementChildren(node);

  switch (node.tag) {
    case "math": {
      const display = (attrs.display ?? ctx.display) === "block" ? "block" : "inline";
      const tag = display === "block" ? "div" : "span";
      const dir = attrs.dir === "rtl" ? ' dir="rtl"' : attrs.dir === "ltr" ? ' dir="ltr"' : "";
      const style = commonStyle(attrs, ctx);
      const inner = renderSequence(children, { ...nextCtx, display });
      return `<${tag} class="${p}-math ${p}-${display}" role="math"${dir}${styleAttr(style)}>${inner}</${tag}>`;
    }
    case "mrow": {
      const style = commonStyle(attrs, ctx);
      const inner = renderSequence(children, nextCtx);
      return `<span class="${p}-mrow"${styleAttr(style)}>${inner}</span>`;
    }
    case "mstyle": {
      const style = commonStyle(attrs, ctx);
      const dir = attrs.dir === "rtl" ? ' dir="rtl"' : attrs.dir === "ltr" ? ' dir="ltr"' : "";
      const inner = renderSequence(children, nextCtx);
      return `<span class="${p}-mrow"${dir}${styleAttr(style)}>${inner}</span>`;
    }
    case "mi": {
      const raw = rawText(node).replace(INVISIBLE_RE, "");
      const codePoints = [...raw];
      const explicit = attrs.mathvariant ?? ctx.mathvariant;
      const defaultItalic = !explicit && codePoints.length === 1 && !/\d/.test(raw);
      const variant = (explicit ?? (defaultItalic ? "italic" : "normal")).toLowerCase();
      const cls = `${p}-mi ${defaultItalic || variant === "italic" || variant === "bold-italic" ? `${p}-italic` : `${p}-upright`}` +
        (["double-struck", "script", "bold-script", "fraktur", "bold-fraktur"].includes(variant) ? ` ${p}-${variant}` : "");
      const dv = explicit ? ` data-mathvariant="${escapeHtml(variant)}"` : "";
      const style = commonStyle(attrs, ctx, !attrs.mathvariant && ctx.mathvariant ? variantStyle(ctx.mathvariant) : "");
      return `<span class="${cls}"${dv}${styleAttr(style)}>${renderTextToken(raw, attrs, ctx)}</span>`;
    }
    case "mn": {
      const raw = rawText(node).replace(INVISIBLE_RE, "");
      const style = commonStyle(attrs, ctx);
      return `<span class="${p}-mn"${styleAttr(style)}>${renderTextToken(raw, attrs, ctx)}</span>`;
    }
    case "mo": {
      const raw = rawText(node).replace(INVISIBLE_RE, "");
      if (!raw) return "";
      const text = raw === "-" ? "\u2212" : raw;
      const stretchy = attrs.stretchy === "true" || (attrs.stretchy !== "false" && ctx.tall && DELIMITERS.has(text));
      if (stretchy && DELIMITERS.has(text)) {
        const style = commonStyle(attrs, ctx);
        return style ? `<span class="${p}-mo-wrap"${styleAttr(style)}>${delimiterSvg(text, p)}</span>` : delimiterSvg(text, p);
      }
      let lspace = safeLength(attrs.lspace, true);
      let rspace = safeLength(attrs.rspace, true);
      const isPrefix = !ctx.prev || attrs.form === "prefix";
      const isPostfix = !ctx.next || attrs.form === "postfix";
      if (!lspace && !rspace) {
        if (RELATION_OPS.has(text)) {
          lspace = rspace = "0.24em";
        } else if (BINARY_OPS.has(text)) {
          if (isPrefix && (text === "\u2212" || text === "+" || text === "\u00b1" || text === "\u2213")) {
            lspace = "0.02em";
            rspace = "0.06em";
          } else {
            lspace = rspace = "0.18em";
          }
        } else if (PUNCT_OPS.has(text)) {
          lspace = "0";
          rspace = "0.18em";
        } else if (DELIMITERS.has(text)) {
          lspace = isPostfix ? "0.04em" : "0.02em";
          rspace = isPrefix ? "0.04em" : "0.02em";
        }
      }
      const spacing = `${lspace ? `margin-left:${lspace};` : ""}${rspace ? `margin-right:${rspace};` : ""}`;
      const largeOp = attrs.largeop === "true" || (attrs.largeop !== "false" && LARGE_OPS.has(text) && ctx.display === "block");
      const style = commonStyle(attrs, ctx, spacing + (largeOp ? "font-size:1.35em;line-height:1;" : ""));
      return `<span class="${p}-mo${largeOp ? ` ${p}-largeop` : ""}"${styleAttr(style)}>${renderTextToken(text, attrs, ctx)}</span>`;
    }
    case "mtext": {
      const raw = rawText(node).replace(/ {2,}/g, (s) => "\u00a0".repeat(s.length));
      const style = commonStyle(attrs, ctx);
      return `<span class="${p}-mtext"${styleAttr(style)}>${renderTextToken(raw, attrs, ctx)}</span>`;
    }
    case "ms": {
      const lq = attrs.lquote ?? '"';
      const rq = attrs.rquote ?? '"';
      const style = commonStyle(attrs, ctx);
      return `<span class="${p}-mtext"${styleAttr(style)}>${escapeHtml(lq + rawText(node) + rq)}</span>`;
    }
    case "mspace": {
      const w = safeLength(attrs.width, true);
      const h = safeLength(attrs.height, false);
      const d = safeLength(attrs.depth, false);
      const style = `${w ? `width:${w};` : ""}${h ? `height:${h};` : ""}${d ? `vertical-align:-${d};` : ""}`;
      return `<span class="${p}-mspace"${styleAttr(style)}></span>`;
    }
    case "mfrac": {
      const num = renderNode(children[0], { ...nextCtx, display: "inline", tall: false }, depth + 1);
      const den = renderNode(children[1], { ...nextCtx, display: "inline", tall: false }, depth + 1);
      const thickness = safeThickness(attrs.linethickness);
      const numAlign = safeAlign(attrs.numalign);
      const denAlign = safeAlign(attrs.denomalign);
      const style = commonStyle(attrs, ctx);
      if (attrs.bevelled === "true") {
        return `<span class="${p}-mfrac-bevel"${styleAttr(style)}><span class="${p}-bevel-num">${num}</span>${bevelSlashSvg(p)}<span class="${p}-bevel-den">${den}</span></span>`;
      }
      const noBar = thickness === "0" || thickness === "0px" || thickness === "0em" || thickness === "0pt";
      const barStyle = noBar ? "border-top:none;" : `border-top:${thickness} solid currentColor;`;
      const nStyle = numAlign ? ` style="text-align:${numAlign}"` : "";
      const dStyle = ` style="${barStyle}${denAlign ? `text-align:${denAlign};` : ""}"`;
      return `<span class="${p}-mfrac"${styleAttr(style)}><span class="${p}-num"${nStyle}>${num}</span><span class="${p}-den"${dStyle}>${den}</span></span>`;
    }
    case "msqrt": {
      const inner = renderSequence(children, { ...nextCtx, tall: false });
      return renderRadical(inner, "", attrs, ctx);
    }
    case "mroot": {
      const base = renderNode(children[0], { ...nextCtx, tall: false }, depth + 1);
      const index = renderNode(children[1], { ...nextCtx, display: "inline", tall: false }, depth + 1);
      return renderRadical(base, index, attrs, ctx);
    }
    case "msup": {
      const base = renderNode(children[0], { ...nextCtx, tall: false }, depth + 1);
      const sup = renderNode(children[1], { ...nextCtx, display: "inline", tall: false }, depth + 1);
      const style = commonStyle(attrs, ctx);
      return `<span class="${p}-script"${styleAttr(style)}>${base}<sup class="${p}-sup">${sup}</sup></span>`;
    }
    case "msub": {
      const base = renderNode(children[0], { ...nextCtx, tall: false }, depth + 1);
      const sub = renderNode(children[1], { ...nextCtx, display: "inline", tall: false }, depth + 1);
      const style = commonStyle(attrs, ctx);
      return `<span class="${p}-script"${styleAttr(style)}>${base}<sub class="${p}-sub">${sub}</sub></span>`;
    }
    case "msubsup": {
      const base = renderNode(children[0], { ...nextCtx, tall: false }, depth + 1);
      const sub = renderNode(children[1], { ...nextCtx, display: "inline", tall: false }, depth + 1);
      const sup = renderNode(children[2], { ...nextCtx, display: "inline", tall: false }, depth + 1);
      const style = commonStyle(attrs, ctx);
      return `<span class="${p}-script"${styleAttr(style)}>${base}<span class="${p}-subsup"><span class="${p}-sup-s">${sup}</span><span class="${p}-sub-s">${sub}</span></span></span>`;
    }
    case "munder": {
      const baseNode = children[0];
      const underNode = children[1];
      const baseText = baseNode ? rawText(baseNode).trim() : "";
      const inlineMovable = nextCtx.display === "inline" && MOVABLE_LIMITS.has(baseText);
      const base = renderNode(baseNode, { ...nextCtx, tall: false }, depth + 1);
      const under = renderNode(underNode, { ...nextCtx, display: "inline", tall: false }, depth + 1);
      const style = commonStyle(attrs, ctx);
      if (inlineMovable) return `<span class="${p}-script"${styleAttr(style)}>${base}<sub class="${p}-sub">${under}</sub></span>`;
      const accent = attrs.accentunder === "true" || isAccentNode(underNode);
      return `<span class="${p}-underover"${styleAttr(style)}><span class="${p}-uo-base">${base}</span><span class="${p}-uo-under${accent ? ` ${p}-accent` : ""}">${under}</span></span>`;
    }
    case "mover": {
      const baseNode = children[0];
      const overNode = children[1];
      const base = renderNode(baseNode, { ...nextCtx, tall: false }, depth + 1);
      const over = renderNode(overNode, { ...nextCtx, display: "inline", tall: false }, depth + 1);
      const accent = attrs.accent === "true" || isAccentNode(overNode);
      const style = commonStyle(attrs, ctx);
      return `<span class="${p}-underover"${styleAttr(style)}><span class="${p}-uo-over${accent ? ` ${p}-accent` : ""}">${over}</span><span class="${p}-uo-base">${base}</span></span>`;
    }
    case "munderover": {
      const baseNode = children[0];
      const underNode = children[1];
      const overNode = children[2];
      const baseText = baseNode ? rawText(baseNode).trim() : "";
      const inlineMovable = nextCtx.display === "inline" && MOVABLE_LIMITS.has(baseText);
      const base = renderNode(baseNode, { ...nextCtx, tall: false }, depth + 1);
      const under = renderNode(underNode, { ...nextCtx, display: "inline", tall: false }, depth + 1);
      const over = renderNode(overNode, { ...nextCtx, display: "inline", tall: false }, depth + 1);
      const style = commonStyle(attrs, ctx);
      if (inlineMovable) {
        return `<span class="${p}-script"${styleAttr(style)}>${base}<span class="${p}-subsup"><span class="${p}-sup-s">${over}</span><span class="${p}-sub-s">${under}</span></span></span>`;
      }
      const accentOver = attrs.accent === "true" || isAccentNode(overNode);
      const accentUnder = attrs.accentunder === "true" || isAccentNode(underNode);
      return `<span class="${p}-underover"${styleAttr(style)}><span class="${p}-uo-over${accentOver ? ` ${p}-accent` : ""}">${over}</span><span class="${p}-uo-base">${base}</span><span class="${p}-uo-under${accentUnder ? ` ${p}-accent` : ""}">${under}</span></span>`;
    }
    case "mmultiscripts": {
      const base = renderNode(children[0], { ...nextCtx, tall: false }, depth + 1);
      const splitIdx = children.findIndex((c, idx) => idx > 0 && c.tag === "mprescripts");
      const postNodes = splitIdx === -1 ? children.slice(1) : children.slice(1, splitIdx);
      const preNodes = splitIdx === -1 ? [] : children.slice(splitIdx + 1);
      const renderPairs = (list, cls) => {
        let html = "";
        for (let i = 0; i < list.length; i += 2) {
          const sub = list[i] && list[i].tag !== "none" ? renderNode(list[i], { ...nextCtx, display: "inline", tall: false }, depth + 1) : "\u200b";
          const sup = list[i + 1] && list[i + 1].tag !== "none" ? renderNode(list[i + 1], { ...nextCtx, display: "inline", tall: false }, depth + 1) : "\u200b";
          html += `<span class="${p}-subsup ${cls}"><span class="${p}-sup-s">${sup}</span><span class="${p}-sub-s">${sub}</span></span>`;
        }
        return html;
      };
      const style = commonStyle(attrs, ctx);
      return `<span class="${p}-script"${styleAttr(style)}>${renderPairs(preNodes, `${p}-prescript`)}${base}${renderPairs(postNodes, `${p}-postscript`)}</span>`;
    }
    case "mtable": {
      const colAligns = (attrs.columnalign ?? "").trim().split(/\s+/).filter(Boolean);
      const rowAligns = (attrs.rowalign ?? "").trim().split(/\s+/).filter(Boolean);
      const colLines = (attrs.columnlines ?? "").trim().split(/\s+/).filter(Boolean);
      const rowLines = (attrs.rowlines ?? "").trim().split(/\s+/).filter(Boolean);
      const colSpace = safeLength(attrs.columnspacing, false) || "0.45em";
      const rowSpace = safeLength(attrs.rowspacing, false) || "0.22em";
      const frame = (attrs.frame ?? "none").toLowerCase();
      let tStyle = commonStyle(attrs, ctx);
      if (frame === "solid") tStyle += "border:1px solid currentColor;";
      else if (frame === "dashed") tStyle += "border:1px dashed currentColor;";
      const rows = children.filter((c) => c.tag === "mtr" || c.tag === "mlabeledtr");
      const htmlRows = rows.map((row, rIdx) => {
        const rAlign = safeAlign(row.attrs?.rowalign ?? rowAligns[rIdx] ?? rowAligns[rowAligns.length - 1], ["top", "middle", "bottom", "baseline"]);
        const cells = elementChildren(row);
        const rLine = (rowLines[rIdx] ?? rowLines[rowLines.length - 1] ?? "none").toLowerCase();
        const rowBorder = rIdx < rows.length - 1 && (rLine === "solid" || rLine === "dashed") ? `border-bottom:1px ${rLine} currentColor;` : "";
        const htmlCells = cells.map((cell, cIdx) => {
          const cAlign = safeAlign(cell.attrs?.columnalign ?? row.attrs?.columnalign ?? colAligns[cIdx] ?? colAligns[colAligns.length - 1], ["left", "center", "right"]) || "center";
          const cLine = (colLines[cIdx] ?? colLines[colLines.length - 1] ?? "none").toLowerCase();
          const colBorder = cIdx < cells.length - 1 && (cLine === "solid" || cLine === "dashed") ? `border-right:1px ${cLine} currentColor;` : "";
          const pad = `padding:${rIdx === 0 ? "0.1em" : rowSpace} ${cIdx === cells.length - 1 ? "0.1em" : colSpace} ${rIdx === rows.length - 1 ? "0.1em" : rowSpace} ${cIdx === 0 ? "0.1em" : colSpace};`;
          const vAlign = rAlign === "top" ? "top" : rAlign === "bottom" ? "bottom" : rAlign === "baseline" ? "baseline" : "middle";
          const cs = `text-align:${cAlign};vertical-align:${vAlign};${pad}${rowBorder}${colBorder}${commonStyle(cell.attrs ?? {}, nextCtx)}`;
          const inner = renderSequence(elementChildren(cell), { ...nextCtx, display: "inline" });
          const span = (cell.attrs?.columnspan ? ` colspan="${parseInt(cell.attrs.columnspan, 10) || 1}"` : "") +
            (cell.attrs?.rowspan ? ` rowspan="${parseInt(cell.attrs.rowspan, 10) || 1}"` : "");
          return `<td class="${p}-mtd"${span} style="${cs}">${inner}</td>`;
        }).join("");
        return `<tr class="${p}-mtr">${htmlCells}</tr>`;
      }).join("");
      return `<table class="${p}-mtable"${styleAttr(tStyle)}><tbody>${htmlRows}</tbody></table>`;
    }
    case "mfenced": {
      const open = attrs.open ?? "(";
      const close = attrs.close ?? ")";
      const seps = (attrs.separators ?? ",").replace(/\s+/g, "");
      const parts = [];
      children.forEach((child, idx) => {
        if (idx > 0 && seps.length) {
          const sep = seps[Math.min(idx - 1, seps.length - 1)];
          parts.push(`<span class="${p}-mo" style="margin-right:0.2em">${escapeHtml(sep)}</span>`);
        }
        parts.push(renderNode(child, nextCtx, depth + 1));
      });
      const tall = hasTallSibling(children);
      return renderFence(open, close, parts.join(""), ctx, tall);
    }
    case "mpadded": {
      const w = safeLength(attrs.width, false);
      const h = safeLength(attrs.height, false);
      const d = safeLength(attrs.depth, false);
      const ls = safeLength(attrs.lspace, true);
      const vo = safeLength(attrs.voffset, true);
      const extra = `${w ? `min-width:${w};` : ""}${h ? `padding-top:${h};` : ""}${d ? `padding-bottom:${d};` : ""}${ls ? `padding-left:${ls};` : ""}${vo ? `position:relative;top:-${vo};` : ""}`;
      const style = commonStyle(attrs, ctx, extra);
      return `<span class="${p}-mpadded"${styleAttr(style)}>${renderSequence(children, nextCtx)}</span>`;
    }
    case "mphantom": {
      const style = commonStyle(attrs, ctx, "visibility:hidden;");
      return `<span class="${p}-mphantom"${styleAttr(style)}>${renderSequence(children, nextCtx)}</span>`;
    }
    case "menclose": {
      const notations = new Set((attrs.notation ?? "longdiv").toLowerCase().split(/\s+/).filter(Boolean));
      if (notations.has("radical")) {
        const inner = renderSequence(children, { ...nextCtx, tall: false });
        return renderRadical(inner, "", attrs, ctx);
      }
      let extra = "";
      if (notations.has("box")) extra += "border:1px solid currentColor;padding:0.12em 0.2em;";
      if (notations.has("roundedbox")) extra += "border:1px solid currentColor;border-radius:0.35em;padding:0.12em 0.24em;";
      if (notations.has("circle")) extra += "border:1px solid currentColor;border-radius:999px;padding:0.18em 0.34em;";
      if (notations.has("left")) extra += "border-left:1px solid currentColor;padding-left:0.18em;";
      if (notations.has("right")) extra += "border-right:1px solid currentColor;padding-right:0.18em;";
      if (notations.has("top")) extra += "border-top:1px solid currentColor;padding-top:0.12em;";
      if (notations.has("bottom")) extra += "border-bottom:1px solid currentColor;padding-bottom:0.12em;";
      if (notations.has("actuarial")) extra += "border-top:1px solid currentColor;border-right:1px solid currentColor;padding:0.1em 0.16em 0 0;";
      if (notations.has("madruwb")) extra += "border-right:1px solid currentColor;border-bottom:1px solid currentColor;padding:0 0.16em 0.1em 0;";
      if (notations.has("longdiv")) extra += "border-top:1px solid currentColor;border-left:1px solid currentColor;border-top-left-radius:0.3em 0.6em;padding:0.08em 0.16em 0 0.22em;";
      const style = commonStyle(attrs, ctx, extra);
      const overlay = renderEnclosureOverlay(notations, p);
      return `<span class="${p}-menclose"${styleAttr(style)}>${renderSequence(children, nextCtx)}${overlay}</span>`;
    }
    case "merror": {
      const style = commonStyle(attrs, ctx);
      return `<span class="${p}-merror"${styleAttr(style)}>${renderSequence(children, nextCtx)}</span>`;
    }
    case "semantics": {
      return renderNode(children[0], nextCtx, depth + 1);
    }
    case "annotation":
    case "annotation-xml":
    case "mprescripts":
    case "none":
      return "";
    default: {
      const style = commonStyle(attrs, ctx);
      return children.length
        ? `<span class="${p}-mrow"${styleAttr(style)}>${renderSequence(children, nextCtx)}</span>`
        : escapeHtml(rawText(node));
    }
  }
}

/** Generates the compact stylesheet for the given class prefix (default `"bm"`). */
export function mathStyles(prefix = "bm") {
  const p = safePrefix(prefix);
  return `.${p}-math{font-family:Georgia,"Times New Roman",serif;line-height:1.2;display:inline-flex;align-items:center;vertical-align:middle}` +
    `.${p}-block{display:flex;justify-content:center;margin:0.75em 0;font-size:1.05em}` +
    `.${p}-mrow{display:inline-flex;align-items:center}` +
    `.${p}-mi.${p}-italic{font-style:italic}` +
    `.${p}-mi.${p}-upright,.${p}-mn,.${p}-mtext{font-style:normal}` +
    `.${p}-mo{display:inline-block;font-style:normal}` +
    `.${p}-mo-wrap{display:inline-flex;align-items:stretch;align-self:stretch}` +
    `.${p}-delim{display:block;flex:0 0 auto;align-self:stretch;min-height:1.15em}` +
    `.${p}-mspace{display:inline-block}` +
    `.${p}-mfrac{display:inline-flex;flex-direction:column;align-items:stretch;vertical-align:middle;margin:0 0.14em;font-size:0.9em;line-height:1.15;text-align:center}` +
    `.${p}-num{padding:0 0.16em 0.08em}` +
    `.${p}-den{padding:0.08em 0.16em 0}` +
    `.${p}-mfrac-bevel{display:inline-flex;align-items:center;vertical-align:middle;margin:0 0.1em}` +
    `.${p}-bevel-num{font-size:0.8em;transform:translateY(-0.22em)}` +
    `.${p}-bevel-den{font-size:0.8em;transform:translateY(0.22em)}` +
    `.${p}-bevel-slash{width:0.55em;height:1.2em}` +
    `.${p}-sqrt{display:inline-flex;align-items:stretch;vertical-align:middle;margin:0 0.08em}` +
    `.${p}-root-idx{font-size:0.62em;line-height:1;align-self:flex-start;margin-right:-0.28em;padding-top:0.08em}` +
    `.${p}-rad-wrap{display:inline-flex;align-items:stretch}` +
    `.${p}-rad-svg{display:block;width:0.72em;min-height:1.2em;flex:0 0 auto;align-self:stretch}` +
    `.${p}-radicand{display:inline-flex;align-items:center;border-top:0.065em solid currentColor;padding:0.08em 0.16em 0 0.08em}` +
    `.${p}-script{display:inline-flex;align-items:center}` +
    `.${p}-sup{font-size:0.72em;line-height:1;vertical-align:super;margin-left:0.03em;align-self:flex-start}` +
    `.${p}-sub{font-size:0.72em;line-height:1;vertical-align:sub;margin-left:0.03em;align-self:flex-end}` +
    `.${p}-subsup{display:inline-flex;flex-direction:column;justify-content:space-between;font-size:0.68em;line-height:1.05;margin-left:0.04em}` +
    `.${p}-prescript{margin-left:0;margin-right:0.04em;text-align:right}` +
    `.${p}-underover{display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;line-height:1.05;margin:0 0.08em}` +
    `.${p}-uo-over,.${p}-uo-under{font-size:0.68em;line-height:1}` +
    `.${p}-accent{font-size:0.85em;line-height:0.6}` +
    `.${p}-mtable{display:inline-table;border-collapse:collapse;vertical-align:middle;margin:0 0.06em}` +
    `.${p}-mtd{line-height:1.2}` +
    `.${p}-mpadded{display:inline-flex;align-items:center}` +
    `.${p}-mphantom{display:inline-flex;align-items:center;visibility:hidden}` +
    `.${p}-menclose{display:inline-flex;align-items:center;position:relative;vertical-align:middle}` +
    `.${p}-enclose-svg{position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none}` +
    `.${p}-merror{display:inline-flex;align-items:center;border:1px solid #c00;background:#fff0f0;color:#900;padding:0.08em 0.25em;font-size:0.9em}`;
}

/** Default CSS stylesheet for class prefix `"bm"`. */
export const MATH_CSS = mathStyles("bm");

/** Converts a single `<math>...</math>` (or MathML fragment) string into HTML+CSS/inline-SVG markup. */
export function renderMathML(mathml, options = {}) {
  const ctx = {
    prefix: safePrefix(options.prefix ?? "bm"),
    unicodeMathVariant: options.unicodeMathVariant !== false,
    display: options.display === "block" ? "block" : "inline",
  };
  const nodes = parseMathML(String(mathml ?? ""));
  if (!nodes.length) return "";
  return nodes.map((n) => renderNode(n, ctx, 0)).join("");
}

/** Injects `<style data-blood-math>` into an HTML document string. */
function injectStyleTag(html, css) {
  const tag = `<style data-blood-math>${css}</style>`;
  const headEnd = /<\/head\s*>/i.exec(html);
  if (headEnd) return html.slice(0, headEnd.index) + tag + html.slice(headEnd.index);
  const bodyStart = /<body\b/i.exec(html);
  if (bodyStart) return html.slice(0, bodyStart.index) + tag + html.slice(bodyStart.index);
  const preamble = /^\s*(?:<!doctype[^>]*>)?\s*(?:<html\b[^>]*>)?/i.exec(html);
  const at = preamble ? preamble[0].length : 0;
  return html.slice(0, at) + tag + html.slice(at);
}

/**
 * Replaces every `<math>...</math>` element in an HTML document with HTML+CSS/inline-SVG layout.
 * Leaves comments, `<script>`, `<style>`, `<textarea>`, `<code>`, `<pre>`, and `<title>` untouched.
 */
export function math(html, options = {}) {
  const src = String(html ?? "");
  const prefix = safePrefix(options.prefix ?? "bm");
  const inject = options.injectStyle ?? true;
  if (!/<math\b/i.test(src)) {
    return inject === "always" ? injectStyleTag(src, mathStyles(prefix)) : src;
  }

  let replaced = 0;
  let out = "";
  let i = 0;
  const n = src.length;
  const rawTagRe = /^<(script|style|textarea|title|pre|code|xmp)\b/i;

  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt === -1) {
      out += src.slice(i);
      break;
    }
    out += src.slice(i, lt);

    // Skip HTML comments verbatim.
    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4);
      const stop = end === -1 ? n : end + 3;
      out += src.slice(lt, stop);
      i = stop;
      continue;
    }

    // Skip raw/code containers verbatim so literal <math> examples aren't rewritten.
    const rawMatch = rawTagRe.exec(src.slice(lt, lt + 24));
    if (rawMatch) {
      const tagName = rawMatch[1].toLowerCase();
      const closeRe = new RegExp(`</${tagName}\\s*>`, "ig");
      closeRe.lastIndex = lt + rawMatch[0].length;
      const close = closeRe.exec(src);
      const stop = close ? close.index + close[0].length : n;
      out += src.slice(lt, stop);
      i = stop;
      continue;
    }

    // Match <math ...> ... </math> (tracking nested <math> depth).
    if (/^<math(?=[\s>/])/i.test(src.slice(lt, lt + 8))) {
      const tagRe = /<(\/?)math(?=[\s>/])[^>]*>/gi;
      tagRe.lastIndex = lt;
      let depth = 0;
      let endPos = -1;
      let m;
      while ((m = tagRe.exec(src))) {
        const selfClose = !m[1] && /\/\s*>$/.test(m[0]);
        if (m[1]) depth--;
        else if (!selfClose) depth++;
        if (depth === 0) {
          endPos = m.index + m[0].length;
          break;
        }
      }
      if (endPos !== -1) {
        out += renderMathML(src.slice(lt, endPos), options);
        replaced++;
        i = endPos;
        continue;
      }
    }

    out += "<";
    i = lt + 1;
  }

  if ((replaced > 0 && inject !== false) || inject === "always") {
    return injectStyleTag(out, mathStyles(prefix));
  }
  return out;
}

export default math;
