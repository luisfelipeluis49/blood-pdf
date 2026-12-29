// Renders random and damaged documents and complains about everything that is not a valid PDF in reasonable time.
// Usage: node test/fuzz.mjs [seconds] [seed] [--debug debug.wasm] [--only number] [--jobs n]
//
// Every document depends on the seed and its number only, so `--only` repeats a single one. Failures are cut down to
// a small document in $TMPDIR/blood-pdf-fuzz. With `--debug`, a build made by `node tools/build.mjs debug.wasm --debug`,
// every document is rendered by that one as well: it also stops at integer overflow, and has to give the same bytes.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import zlib from "node:zlib";
import { choices, collection, colours, gdef, gpos, gsub, otf, paints, pictures, shaping, ttf, variations, woff, woff2 } from "./font.mjs";

const LIMIT = 8000;
const LOST = "lost the word after a list:";
const here = (name) => new URL(name, import.meta.url);

// ── random documents ────────────────────────────────────────────────────────

function generator(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
  const int = (n) => next() % n;
  const pick = (list) => list[int(list.length)];
  const chance = (p) => next() / 2 ** 32 < p;
  const some = (n, f, by = "") => Array.from({ length: int(n + 1) }, (_, i) => f(i)).join(by);
  return { int, pick, chance, some };
}

const TAGS = "div div div p p span span b i a h1 h2 ul ol li li dl dt dd table table tr tr td td th thead tbody tfoot caption colgroup col img br hr pre blockquote section figure input textarea select option button label form fieldset center font sub sup q code svg canvas small wbr details summary dialog object video iframe bdi bdo x-y html body head title".split(" ");
const ATTRIBUTES = ["colspan", "rowspan", "span", "width", "height", "align", "valign", "border", "cellpadding", "cellspacing", "start", "value", "type", "bgcolor", "color", "size", "href", "id", "class", "name", "hidden", "nowrap", "reversed", "dir", "lang", "title", "open", "checked", "selected"];
const PROPERTIES = "display position float clear width height min-width max-width min-height max-height margin margin-top margin-left margin-right margin-bottom margin-inline-start padding padding-left padding-top padding-inline-start border border-top border-left border-inline-start border-width border-style border-radius border-collapse border-spacing background background-color background-image background-size background-position background-repeat color font font-size font-family font-weight font-stretch font-style line-height letter-spacing word-spacing text-align text-indent text-decoration text-transform white-space word-break overflow-wrap vertical-align list-style list-style-type list-style-position flex flex-direction flex-wrap flex-grow flex-shrink flex-basis justify-content align-items align-self align-content justify-items justify-self order gap row-gap column-gap grid-template-columns grid-template-rows grid-template-areas grid-area grid-row grid-column grid-row-start grid-column-end break-before break-after break-inside page-break-before orphans widows top left right bottom inset inset-inline-start z-index opacity transform translate rotate scale overflow text-overflow box-shadow box-sizing aspect-ratio object-fit object-position visibility content table-layout caption-side print-color-adjust columns column-count column-width column-rule column-rule-width column-rule-style column-rule-color column-span column-fill outline outline-width outline-style outline-color outline-offset writing-mode direction hyphens quotes empty-cells perspective font-variant font-variant-numeric font-variant-ligatures font-variant-caps font-feature-settings font-variation-settings font-kerning background-origin background-clip background-attachment text-shadow page --a --b fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset text-anchor dominant-baseline paint-order stop-color stop-opacity clip-path mix-blend-mode box-decoration-break mask filter marker-mid vector-effect transform-origin cx r x mask mask-image mask-size mask-position mask-repeat".split(" ");
const KEYWORDS = "condensed ultra-expanded small-caps tabular-nums oldstyle-nums diagonal-fractions discretionary-ligatures no-common-ligatures auto none normal inherit initial unset revert block inline inline-block flex inline-flex grid inline-grid table inline-table table-row table-cell table-row-group table-header-group table-footer-group table-caption table-column list-item contents flow-root absolute relative fixed sticky static left right both center justify start end inline-start inline-end baseline stretch space-between space-around space-evenly column row row-reverse column-reverse wrap wrap-reverse nowrap pre pre-wrap pre-line break-all anywhere break-word hidden visible collapse separate solid dashed dotted double groove always avoid avoid-column page top middle bottom super sub uppercase capitalize lowercase bold bolder italic disc circle square decimal lower-roman upper-alpha inside outside border-box contain cover fill scale-down min-content max-content fit-content transparent currentcolor red blue windowtext canvastext highlight buttonface #abc #12345678 serif monospace Arial F1 F2 exact ellipsis fixed dense both -webkit-center disclosure-closed disclosure-open horizontal-tb vertical-rl vertical-lr sideways-rl sideways-lr rtl ltr subgrid wavy content-box padding-box text slice clone multiply screen overlay difference luminosity".split(" ");
const NUMBERS = ["0", "1", "-1", "2", "3", "7", ".5", "-0.01", "10", "33.333", "100", "-100", "500", "999", "1000", "4096", "65535", "99999", "-99999", "8388608", "33554431", "2147483647", "-2147483648", "4294967296", "1e9", "1e99", "-1e99", "1e-99", "NaN", "+", "-", ".", "00000000000000000001", "123456789012345678901234567890"];
const UNITS = ["px", "px", "px", "pt", "em", "rem", "%", "%", "vw", "vh", "cqw", "cqmin", "cm", "mm", "in", "fr", "deg", "ex", "ch", "", "q", "xyz"];
const TEXTS = ["x", "word ", "Some words that wrap over a line or two when the box is narrow. ", "verylongwordwithoutanyplacetobreak", " ", "\n", "\t", "&nbsp;", "&amp;", "&shy;", "&#8364;", "&#x1F600;", "&bogus;", "&", "–—“”‘’•…€", "fi", "office 1231,20 act", "äöüß", "שלום 123 (בדיקה)", "עולם", "مرحبا بالعالم لا سلام الإسلام أهلاً ١٢٣", "می\u200cخواهم گچپژ پاکستان ے بـب ب\u200d مَرْحَبًا", "בְּרֵאשִׁית בָּרָא", "ببب بِّبَلَّا لَاَ مُحَمَّدٌ", "नमस्ते किताब क्षु क्\u200cष क्\u200dष", "ភាសាខ្មែរ မြန်မာ བོད་སྐད་ ꦧꦱꦗꦮ", "日本語", "\u200b", "\u00ad", "\0", "(", ")", "\\", "a-b/c", "→ ✓ ★ ≤", "-", "1 000,00", "<", ">", "]]>", "\ud800"];

function documents(files) {
  const lengths = (r) => r.pick(NUMBERS) + r.pick(UNITS);
  const small = (r) => r.pick(["0", "1px", "5px", "20px", "100px", "50%", "100%", "2em", "auto"]);
  const color = (r) => r.pick(["red", "#00f8", "rgb(1,2,3)", "rgba(300,-1,50%,.5)", "hsl(120deg 50% 50% / .3)", "color-mix(in srgb,red,blue 20%)", "transparent", "currentcolor", "#12", "lab(50% 20 -30)", "lch(52% 100 40 / .5)", "hwb(90 10% 10%)", "color(srgb 1 0 0)", "light-dark(red,blue)", "oklch(from red l c h)", "color-mix(in srgb,currentcolor 50%,transparent)"]);
  const value = (r, depth = 0) => {
    switch (r.int(depth > 3 ? 4 : 16)) {
      case 0: case 1: return r.pick(KEYWORDS);
      case 2: return lengths(r);
      case 3: return small(r);
      case 4: return `calc(${value(r, depth + 1)} ${r.pick(["+", "-", "*", "/"])} ${value(r, depth + 1)})`;
      case 5: return `${r.pick(["min", "max", "clamp", "minmax", "fit-content", "abs", "round"])}(${r.some(3, () => value(r, depth + 1), ",")})`;
      case 6: return `var(--${r.pick(["a", "b", "c"])}${r.chance(0.5) ? "," + value(r, depth + 1) : ""})`;
      case 7: return `repeat(${r.pick(["2", "3", "0", "-1", "1000", "99999", "auto-fill", "auto-fit"])},${value(r, depth + 1)})`;
      case 8: return `${r.pick(["", "repeating-"])}${r.pick(["linear", "radial", "conic"])}-gradient(${r.pick(["", "", "45deg,", "to top left,", "in oklab,", "circle,", "closest-side,", `${lengths(r)} at ${small(r)} ${small(r)},`, `${lengths(r)} ${lengths(r)},`, "from 1turn at right 5px top,"])}${r.some(4, () => color(r) + r.pick(["", " 10%", " 300%", " -5px", " 0", " .02px", ",20%", ",1e9px", " " + lengths(r)]), ",")})${r.pick(["", "", ` 0 0/${small(r)} ${r.pick([".02px", "3px", "1em"])}`, ` ${lengths(r)} 0/${lengths(r)}`])}`;
      case 9: return r.chance(0.2) ? `blur(${lengths(r)})` : `${r.pick(["rotate", "scale", "translate", "skew", "matrix", "translateX", "rotate3d"])}(${r.some(6, () => lengths(r), ",")})`;
      case 10: return color(r);
      case 11: return r.some(4, () => value(r, depth + 1), r.pick([" ", " ", ","]));
      case 12: return r.pick([`url(${r.pick(["a.png", "b.jpg", "c.svg", "none", "data:,x"])})`, `image-set(${r.some(3, () => r.pick(["url(a.png)", "'b.jpg'", "url(\"c.svg\")", "'", "x)"]) + r.pick(["", " 1x", " .5x", " 300dpi", " type('image/png')", " " + lengths(r)]), ",")})`, `inset(${lengths(r)} ${small(r)} round ${lengths(r)} / ${small(r)})`, `circle(${r.pick(["", "closest-side", "farthest-side", lengths(r)])} ${r.pick(["", "at " + lengths(r) + " " + small(r), "at center"])})`, `ellipse(${lengths(r)} ${small(r)} at ${small(r)} ${lengths(r)})`, `polygon(${r.pick(["", "evenodd, ", "nonzero, "])}${r.some(5, () => `${lengths(r)} ${small(r)}`, ",")})`, `path(${r.pick(["", "evenodd, "])}"M${r.pick(NUMBERS)} ${r.pick(NUMBERS)} L${r.pick(NUMBERS)} ${r.pick(NUMBERS)} Z")`, "'a b' 'a c'", "'a a' 'b'", "'tnum' 1, 'liga' 0", "'smcp', 'dlig' on, 'frac'", "'tnum', 'onum', 'liga'", "'wght' 900", "'wght' 250.5, 'opsz' 1e9", "'opsz' -7", "\"text\"", "attr(title)", "\"\\201C\"", "1 / -1", "grayscale(.5) sepia(1)", "hue-rotate(1e9turn) saturate(1e9)", "hue-rotate(-77deg)", "saturate(0) contrast(9)", "span 3", "span 99999 / -5", "2 / 1", "a", "url(#g)", "url(#i1)", "url(#i1) red", "5 0 3"]);
      case 13: return small(r) + " " + small(r);
      case 14: return `${small(r)} ${r.pick(["solid", "dashed", "dotted", "double"])} ${color(r)}`;
      default: return r.pick(["1", "2", "0", "3 1 100px", "1 1 0", "bold 12px/1.5 Arial", "1fr 2fr", "auto 1fr", "minmax(0,1fr) 100px", "1px 2px 3px 4px red", "inset 0 0 5px #000", "9999", "-1"]);
    }
  };
  const declarations = (r, n) => r.some(n, () => `${r.pick(PROPERTIES)}:${value(r)}${r.chance(0.05) ? "!important" : ""}`, ";");
  const compound = (r) => r.pick(["*", "div", "p", "td", "tr", "li", "span", ".c1", ".c2", "#i1", "[title]", "[class~=c1]", ":first-child", ":last-child", ":nth-child(2n+1)", ":nth-child(-1n+3)", ":nth-last-child(-0n-2)", ":nth-of-type(3)", ":only-child", ":empty", ":checked", ":not(.c1)", ":is(p,div .c1)", ":where(td)", ":has(.c1)", ":has(> p span)", ":has(+ p)", ":has(~ .c2)", ":has(#i1)", ":has(:first-child)", ":has(:checked)", ":not(:has(span))", ":has(:has(p))", ":root", "::before", "::after", ":hover", "table", "::marker", "a:link", "svg", "svg *", "rect", "path", "g", "text", "stop", "svg>:last-child", ":nth-last-of-type(2)"]);
  const selector = (r) => r.some(2, () => compound(r) + r.pick([" ", ">", "+", "~", "", " > "])) + compound(r);
  const sheet = (r) => `<style>${r.some(8, () => r.chance(0.12)
    ? r.pick(["@media print{", "@media (min-width:1px){", "@media not all{", "@layer x{", "@supports(display:grid){", "@page{margin:9cm;size:", "@page{@top-left{content:'a&' counter(page) \"<b\\\"\";", "@page :first{color:red;@bottom-center{content:counter(pages) counter(x) attr(y);", "@page :left{@top-right{"]) + `${selector(r)}{${declarations(r, 3)}}}`
    : `${selector(r)}{${declarations(r, 5)}${r.chance(0.3) ? ";content:'x' attr(title)" : ""}}`)}</style>`;
  // Pages of different kinds, one after the other.
  const pages = (r) => `<style>${r.some(4, () => `@page ${r.pick(["", ":first", "a", "b", "a:first", "b:left"])}{${r.some(2, () => `${r.pick(["size", "size", "margin", "margin-left", "margin-top"])}:${r.pick([lengths(r), "0", "20px", "9cm", "300px 200px", "20000px 90px", "a5 landscape", "portrait"])}`, ";")}}`)}${r.some(4, () => `${selector(r)}{page:${r.pick(["a", "b", "c", "auto"])}}`)}</style>`;
  // Flex boxes whose lines share a height.
  const boxes = (r) => `<style>${r.chance(0.2) ? `${selector(r)}{filter:${r.pick(["blur(3px)", "blur(1em) opacity(.5)", `blur(${lengths(r)})`])};mix-blend-mode:${r.pick(["normal", "multiply"])}}` : ""}${r.some(3, () => `${selector(r)}{display:${r.pick(["flex", "flex", "inline-flex", "grid"])};flex-flow:${r.pick(["row", "row-reverse", "column", "column-reverse"])} ${r.pick(["wrap", "wrap", "wrap-reverse", "nowrap"])};align-content:${r.pick(["normal", "center", "safe center", "end", "flex-end", "start", "space-between", "space-around", "space-evenly"])};${r.pick(["height", "height", "min-height", "max-height"])}:${r.pick([small(r), "40px", "300px", "3000px", lengths(r)])}}${selector(r)}{flex:${value(r)}}`)}</style>`;
  // Containers whose rules change how wide they and those in them are.
  const holders = (r) => `<style>${r.some(3, () => `${selector(r)}{${r.pick(["container-type:inline-size", "container:c1/inline-size", "container:c2 / size", "container-type:normal"])};${declarations(r, 2)}}`)}${r.some(5, () => {
    const width = () => r.pick(["1px", "100px", "300px", "20em", "50cqw", lengths(r)]);
    const query = (depth) => r.pick([() => `(${r.pick(["min-width", "max-width", "width", "min-inline-size", "height"])}:${width()})`, () => `(width ${r.pick(["<", ">", "<=", ">=", "=", "<>"])} ${width()})`,
      () => `(${width()} <= width < ${width()})`, () => `(${depth > 12 ? "" : query(depth + 1)})`, () => `not ${depth > 12 ? "" : query(depth + 1)}`, () => `${depth > 3 ? "" : query(depth + 1)} ${r.pick(["and", "or"])} ${depth > 3 ? "" : query(depth + 1)}`])();
    return `${r.chance(0.2) ? `${selector(r)}{` : ""}@container ${r.pick(["", "", "c1", "c2", "not"])} ${query(0)}{${r.pick(["", "", "@media print{", `@container ${query(0)}{`])}${declarations(r, 1)};${selector(r)}{${r.pick(["width", "display", "float", "padding", "font-size"])}:${r.pick([value(r), width()])}}}`;
  })}</style>`;
  const svg = (r) => {
    const num = () => r.pick(NUMBERS);
    const shape = (depth) => {
      const paint = r.pick(["", ' fill="none" stroke="red"', ' fill="url(#g)"', ' clip-path="url(#i1)"', ' stroke-dasharray="1 0 5"', ' opacity=".5"', ` transform="${r.pick(["rotate", "scale", "matrix", "translate", "skewX"])}(${r.some(6, num, " ")})"`, ' class="c1"', ' class="c1 c2"', ' id="i1" class="c2"', ` stroke-width="${num()}"`, ' fill="var(--a)" stroke="var(--b,red)"', ` style="${declarations(r, 4).replaceAll('"', "'")}"`]);
      switch (r.int(depth > 4 ? 6 : 11)) {
        case 0: return `<rect x="${num()}" y="${num()}" width="${num()}" height="${num()}" rx="${num()}"${paint}/>`;
        case 1: return `<circle cx="${num()}" cy="${num()}" r="${num()}"${paint}/>`;
        case 2: return `<path${r.pick(["", ' id="i1"', ' id="i2"'])} d="${r.pick(["", "\n "])}M${num()} ${num()}${r.some(8, () => r.pick([..."LlHhVvCcSsQqTtAaZzMm"]) + r.some(7, num, r.pick([" ", ",", ""])))}"${paint}/>`;
        case 3: return `<text x="${num()}" y="${num()}" font-size="${num()}"${paint}>${r.some(3, () => r.pick(TEXTS))}<tspan dx="${num()}">t</tspan></text>`;
        case 4: return `<${r.pick(["polygon", "polyline"])} points="${r.some(7, num, " ")}"${paint}/>`;
        case 5: return `<text x="${num()}" dy="${num()}"${paint}>${r.pick(["", "t"])}<textPath href="#${r.pick(["i1", "i2", "g", "no", ""])}" startOffset="${num()}${r.pick(["", "%"])}" text-anchor="${r.pick(["start", "middle", "end"])}">${r.some(3, () => r.pick(TEXTS))}<tspan ${r.pick(["dx", "x"])}="${num()}">t</tspan></textPath>${r.pick(["", "t"])}</text>`;
        case 6: return `<use href="#${r.pick(["i1", "g", "i2"])}" x="${num()}"${paint}/>`;
        case 7: {
          const name = r.pick(["linear", "radial"]) + "Gradient";
          return `<${name} id="g"${r.pick(["", ' href="#g"', ' gradientUnits="userSpaceOnUse"'])}${r.pick(["", ' spreadMethod="repeat"', ' spreadMethod="reflect"'])}${r.some(3, () => ` ${r.pick(["x1", "x2", "y2", "fx", "fy", "fr", "r", "cx"])}="${num()}"`)}>${r.some(3, () => `<stop offset="${num()}" stop-color="${color(r)}"${r.pick(["", ' class="c1"'])}/>`)}</${name}>`;
        }
        case 8: return r.chance(0.5) ? sheet(r) : `<style><![CDATA[.c1{fill:${color(r)}}]]></style>`;
        case 9: return `<clipPath id="i1"${r.pick(["", ' clipPathUnits="objectBoundingBox"'])}${paint}>${r.some(3, () => shape(depth + 1))}</clipPath>`;
        default: return `<g id="${r.pick(["i1", "i2"])}"${paint}>${r.some(4, () => shape(depth + 1))}</g>`;
      }
    };
    return `<svg${r.pick(["", ` viewBox="${num()} ${num()} ${num()} ${num()}"`, ' viewBox="0 0 100 100"'])}${r.pick(["", ' width="50"', ` width="${num()}" height="${num()}"`])}${r.pick(["", "", ' class="c1"', ' class="c2" id="i2"', ` style="${declarations(r, 4).replaceAll('"', "'")}"`])}>${r.some(6, () => shape(0))}${r.chance(0.95) ? "</svg>" : ""}`;
  };
  const element = (r, depth) => {
    const tag = r.pick(TAGS);
    if (tag === "svg") return svg(r);
    const quote = r.pick(['"', '"', "'", ""]);
    const attribute = () => {
      const name = r.pick(ATTRIBUTES);
      const v = name === "class" ? r.pick(["c1", "c2", "c1 c2"]) : name === "id" || name === "name" ? r.pick(["i1", "i2"])
        : name === "dir" ? r.pick(["rtl", "ltr", "auto", ""])
        : name === "href" ? r.pick(["#i1", "#", "", "https://a.b/?c=(1)&amp;d", "javascript:x", "mailto:x", "\\", "#i2"]) : r.pick([...NUMBERS, "50%", "center", "right", "i", "A", "red", "rtl"]);
      return ` ${name}=${quote}${v}${quote}`;
    };
    let out = `<${tag}${r.some(2, attribute)}`;
    const source = { img: "src", object: "data", video: "poster" }[tag];
    if (source) out += ` ${source}=${r.pick(["a.png", "b.jpg", "c.svg", "d.png", "e.gif", "f.gif", "none"])}`;
    if (r.chance(0.6)) out += ` style="${declarations(r, 4).replaceAll('"', "'")}"`;
    out += ">" + r.some(depth > 12 ? 0 : 4, () => content(r, depth + 1));
    return r.chance(0.9) ? out + `</${tag}>` : out;
  };
  const content = (r, depth) => (r.chance(0.4) ? r.some(3, () => r.pick(TEXTS)) : element(r, depth));
  const random = (r) => (r.chance(0.7) ? sheet(r) : "") + (r.chance(0.3) ? faces(r) : "") + (r.chance(0.2) ? pages(r) + (r.chance(0.4) ? boxes(r) : "") : r.chance(0.2) ? boxes(r) : "") + (r.chance(0.2) ? holders(r) : "") + r.some(12, () => content(r, 0));

  /** Lists whose options are hardly ever closed. The words after them have to be in the PDF. */
  const PIECES = ["<option>", "<option>", "<option>", "<option selected>", "<option disabled>", "</option>", "<optgroup label=G>", "</optgroup>", "<hr>", "<b>", "</b>", "<div>", "</div>", "<q>", "<input>", "<select>", "<!--<option>-->", "a", "b ", "\n"];
  const lists = (r) => (r.chance(0.3) ? "<style>option:last-child{color:red}</style>" : "") + Array.from({ length: r.int(5) + 1 }, (_, i) =>
    `${r.pick(["<p>", "<div>", "<table><tr><td>", "<ul><li>", "<label>", "<button>", "<q>", "<div style=display:flex>"])}<select${r.pick(["", "", "", " multiple", " size=3"])}>${r.some(12, () => r.pick(PIECES))}</select>kept${i}`).join("");

  /** Damages bytes: cuts, copies, swaps and overwrites pieces. */
  const damage = (r, data) => {
    let b = Buffer.from(data);
    for (let k = r.int(6) + 1; k > 0 && b.length > 4; k--) {
      const [x, y] = [r.int(b.length), r.int(b.length)];
      const n = Math.min(r.pick([1, 4, 30, 400]), b.length - Math.max(x, y));
      switch (r.int(6)) {
        case 0: b = b.subarray(0, x); break;
        case 1: b[x] = r.int(256); break;
        case 2: b = Buffer.concat([b.subarray(0, x), b.subarray(x + n)]); break;
        case 3: b = Buffer.concat([b.subarray(0, x), b.subarray(y, y + n), b.subarray(x)]); break;
        case 4: b[x] ^= 1 << r.int(8); break;
        default: b = Buffer.concat([b.subarray(0, x), Buffer.from(r.pick([...TEXTS, ...NUMBERS, ...KEYWORDS, "<", ">", '"', "{", "}", "</td>", "<table>", "<div style='"])), b.subarray(x)]);
      }
    }
    return b;
  };

  const chunk = (name, data) => {
    const out = Buffer.concat([Buffer.alloc(4), Buffer.from(name), data, Buffer.alloc(4)]);
    out.writeUInt32BE(data.length, 0);
    return out;
  };
  const png = (r) => {
    const [w, h, kind, depth] = [r.pick([1, 2, 5, 9, 40, 250]), r.pick([1, 2, 5, 9, 40, 250]), r.pick([0, 2, 3, 4, 6, 1]), r.pick([8, 8, 8, 16, 1, 2, 4, 3])];
    const head = Buffer.from([0, 0, 0, w, 0, 0, 0, h, depth, kind, 0, 0, r.int(2)]);
    const samples = Buffer.alloc(r.pick([0, w * h, 60000, 300000]), Buffer.from(Array.from({ length: r.pick([7, 9000]) }, () => r.int(5))));
    return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), ...(r.chance(0.6) ? [chunk("PLTE", Buffer.alloc(r.pick([3, 12, 768, 1000]), 99))] : []),
      ...(r.chance(0.4) ? [chunk("tRNS", Buffer.alloc(r.pick([1, 2, 6, 300]), 1))] : []), chunk("IDAT", zlib.deflateSync(samples, { level: r.pick([0, 1, 9]) })), chunk("IEND", Buffer.alloc(0))]);
  };
  // The codes are random: most of them are possible, some are not.
  const gif = (r) => {
    const [w, h, x, y, bits] = [r.pick([1, 2, 5, 9, 40, 300]), r.pick([1, 2, 5, 9, 40, 300]), r.pick([0, 0, 3]), r.pick([0, 0, 7]), r.pick([2, 3, 8, 8, 1, 0, 9])];
    const data = Array.from({ length: r.int(30) }, () => Buffer.from([20, ...Array.from({ length: 20 }, () => r.int(r.pick([256, 30])))])), flags = r.pick([0x81, 0x82, 0x87, 0]);
    return Buffer.concat([Buffer.from("GIF89a"), Buffer.from([w, w >> 8, h, h >> 8, flags, 0, 0]), Buffer.alloc(flags ? 6 << (flags & 7) : 0, 77),
      ...(r.chance(0.5) ? [Buffer.from([0x21, 0xf9, 4, 1, 0, 0, r.int(8), 0])] : []), Buffer.from([0x2c, x, 0, y, 0, w, w >> 8, h, h >> 8, r.pick([0, 0x40, 0xc1])]), Buffer.from([bits]), ...data, Buffer.from([0, 0x3b])]);
  };
  const jpeg = Buffer.from("ffd8ffe100224578696600004d4d002a00000008000101120003000000010006000000000000ffc0001108000900050301110002110103110100ffda000c03010002110311003f00aaffd9", "hex");
  const letters = Object.fromEntries([..."abcdefghijklmnoprstuvwxyzäöüßW–“’€日本語→1230,. \ue000\ue001\ue002\ue003\ue004"].map((c, i) => [c, 300 + i * 13]));
  const arChars = [..."مرحباالعسمإأآلپچژکگیٹڈڑںھہۓـًَُِّْ١٢٣،؛؟()"].concat(["\ue100", "\ue101", "\ue102", "\ue103", "\ue104", "\ue105", "\ue106", "\ue107"]);
  const arWidths = Object.fromEntries([[" ", 250], ...arChars.map((c, i) => [c, 320 + (i % 17) * 20])]);
  const arGsub = (far) => gsub(arWidths, {
    init: { "م": "\ue100", "ح": "\ue101", "ب": "\ue102", "ل": "\ue103", "س": "\ue100", "ع": "\ue101" },
    medi: { "ب": "\ue104", "ل": "\ue105", "ع": "\ue102", "ح": "\ue101" },
    fina: { "ا": "\ue106", "ر": "\ue104", "م": "\ue102", "إ": "\ue106", "أ": "\ue106", "آ": "\ue106" },
    rlig: { "\ue103\ue106": "\ue107", "\ue105\ue106": "\ue107" },
  }, far, "arab");
  const features = { liga: { ffi: "\ue000", fi: "\ue001", "日本": "\ue002" }, rlig: { "ü.": "\ue003" }, dlig: { ct: "\ue002", "1,": "\ue004" }, tnum: { 1: "\ue003", 2: "\ue004" }, onum: { 1: "\ue004", 3: "日" }, smcp: { a: "\ue003", c: "W" }, rvrn: { h: "日" }, frac: null };
  const kerning = { fo: [-40, -300, 20], "of": [30, 7, -128], "\ue000c": -300, "c\ue001": 900, "日語": -500, "1,": -90, "2-": 20 };
  const places = {
    axes: { wght: [100, 400, 900], opsz: [8, 14, 40], wdth: [50, 100, 200] },
    bends: { wght: [[-1, -1], [-0.4, -0.7], [0, 0], [0.5, 0.8], [1, 1]] },
    moves: Object.fromEntries([...Object.keys(letters), "é", "č"].map((c, i) => [c, [
      { at: { wght: 1 }, by: { 0: [0, 0], 2: [i * 9, 40], 5: [i * 9, 0] } },
      { at: { wght: -1 }, by: i % 3 ? Array.from({ length: 8 }, (_, k) => [k * -20, k * i]) : { 1: [-30, 0], 3: [-300, 5] } },
      { at: { wdth: 1 }, by: { 0: [0, 0], 2: [i * 5, 0], 5: [i * 5, 0] } },
      { at: { wght: 0.7, opsz: 1 }, from: { wght: 0.1 }, to: { wght: 1, opsz: 1 }, by: { 1: [i, i] } },
    ].slice(0, 1 + (i % 5))])),
  };
  // Other lookups for some of `features` along the axes: a new form of `h`, none at all, and some that aren't there.
  const along = [{ at: { 0: [0.5, 1], 2: [-1, -0.3] }, uses: { 5: [5, 2], 1: [] } }, { at: { 2: [-1, -0.3] }, uses: { 5: [4], 3: [7, 99] } }, { at: { 0: [0, 0.4], 9: [0, 1] }, uses: { 5: [3], 77: [1] } }, { at: {}, uses: { 1: [0, 1] } }];
  const tables = (more, far, long) => {
    const chars = { ...letters, ...more };
    return { GSUB: choices(gsub(chars, features, far), along), GPOS: choices(gpos(chars, kerning, far, long), [{ at: { 0: [0, 1] }, uses: { 0: [0] } }]), GDEF: gdef(kerning, 3), ...(long !== undefined && variations(chars, { ...places, long })) };
  };
  const heWidths = Object.fromEntries([..." אבגדהוזחטיכלמנסעפצקרשתםןץ־\u05b0\u05b4\u05b5\u05b7\u05b8\u05bc\u05c1\ue100\ue101\ue102\ue103\ue104"].map((c, i) => [c, 250 + i * 10]));
  /** Every kind of lookup that marks need, for the marks `m` to `p` and the letters `a` to `d`, as the joining forms leave them; `s` and `t` come in parts. */
  const marked = (chars, script, [a, b, c, d, s, t], [m, n, o, p], spare, forms, far, format, long) => {
    const [x, y, z] = spare;
    const two = [[300, 500, 40, -30], [280, -20]];
    const small = { [m]: [0, 50, 20], [n]: [0, 60, -10, 9, 9], [o]: [1, 40, 60] };
    const gsub = [...forms,
      { tag: "ccmp", far, many: { [s]: x + m, [t]: b + y + z } }, { tag: "ccmp", ligature: { [o + m]: p, [c + o]: z } },
      { tag: "rlig", flag: 8, far, context: { format, back: [a], input: [b, b], ahead: [c + d], run: [[0, forms.length + 5], [1, forms.length + 4]] } },
      { tag: "rlig", set: 1, context: { format, input: [a, n + o, c + d], run: [[0, forms.length + 5], [2, forms.length + 3], [7, 999]] } },
      { tag: null, single: { [b]: x, [c]: y } }, { tag: null, flag: 0x100, ligature: { [b + b]: z, [b + d + a]: x } },
      { tag: "rlig", flag: 8, far, ligature: { [a + c]: z, [a + d]: z } },
      { tag: "rvrn", far, single: { [a]: b, [d]: x } }, { tag: null, single: { [b]: a, [c]: d } }, { tag: null, ligature: { [b + b]: x } }];
    const gpos = [{ tag: "kern", flag: 8, far, pair: { [a + b]: -90, [b + c]: 40 } }, { tag: "mark", mark: { bases: { [a]: two, [b]: two, [c]: two, [x]: two }, marks: small } },
      { tag: "mark", far, markLigature: { bases: { [z]: [two, [[90, 9], [80, 1]]] }, marks: small } }, { tag: "mkmk", far, mark: { kind: 6, bases: { [o]: [[10, 200, 5, 5]], [m]: [[0, -90]] }, marks: { [m]: [0, 5, 0], [n]: [0, 9, 9] } } },
      { tag: "mark", flag: 0x200, context: { format, back: [a], input: [b + c, m + n], run: [[1, 1], [0, 5]] } }, { tag: null, context: { format, input: [a + b + c], ahead: [m], run: [[0, 0], [1, 1]] } }];
    const all = shaping(chars, { script, marks: m + n + o + p, ligatures: z, sets: [m, n + o], attach: { [m]: 1, [n]: 2, [o]: 2 }, axes: 3, gsub, gpos });
    // The last of the features, which are sorted, is `rvrn`.
    const last = new Set(gsub.flatMap(({ tag }) => tag ?? [])).size - 1, k = gsub.length;
    all.GSUB = choices(all.GSUB, [{ at: { 0: [0.5, 1] }, uses: { [last]: [k - 2] } }, { at: { 0: [-1, -0.5] }, uses: { [last]: [k - 1, k - 3] } }]);
    return { ...all, ...(long !== undefined && variations(chars, { axes: places.axes, long })) };
  };
  const joining = [{ tag: "init", single: { "ب": "\ue102", "ل": "\ue103" } }, { tag: "medi", single: { "ب": "\ue104", "ل": "\ue105" } }, { tag: "fina", single: { "ا": "\ue106", "ب": "\ue100" } }];
  const arMarked = (far, format, long) => marked(arWidths, "arab", "\ue102\ue104\ue100\ue106سم", "َِّْ", "\ue107\ue101\ue105", joining, far, format, long);
  const heMarked = (far, format, long) => marked(heWidths, "hebr", "ברשאלם", "\u05b8\u05b4\u05bc\u05c1", "\ue100\ue101\ue102", [], far, format, long);
  const signs = Object.fromEntries([..." -=></().1234abfiAB—é中（ש\ue000\ue001\ue002\ue003\ue004"].map((c, i) => [c, 250 + i * 20]));
  /** Rules for Latin text, as fonts for code and those with fractions have them: across spaces, with glyphs that come and go. */
  const ruled = (far, format, long) => {
    const [x, y, z, u, v] = "\ue000\ue001\ue002\ue003\ue004", run = (...list) => list.map((k, i) => [i, k]);
    return { ...shaping(signs, { script: "latn", marks: "é", axes: 3, ranges: far, gsub: [
      { tag: "calt", far, context: [{ format, back: ["-"], input: ["-", ">"], run: run(8, 7) }, { format, back: ["="], input: ["="], ahead: [">"], run: run(7) }] },
      { tag: "calt", far, context: [{ format, input: ["-"], ahead: ["-", ">"], run: run(7) }, { format, input: ["=", "="], run: run(9) }, { format, input: ["f", " ", "i"], run: [[1, 9], [0, 7], [2, 7]] }, { format, input: [" ", "i", " "], run: [[1, 7]] }] },
      { tag: "calt", flag: 8, context: { format: 3, back: ["AB", " "], input: ["-—(", "AB"], ahead: ["AB) "], run: run(8, 99, 8) } },
      { tag: "liga", ligature: { fi: x, ffi: y, "a b": z, "=>": z } }, { tag: "ccmp", ligature: { "aé": u } },
      { tag: "frac", far, context: { format: 3, back: ["1234"], input: [" ", "1234"], ahead: ["/"], run: run(7, 7) } }, { tag: "frac", context: { format, back: ["/"], input: ["2"], run: run(7) } },
      { tag: null, single: { "-": x, "=": y, " ": z, 1: u, 2: v, 3: x, f: y, i: v, ">": " " } }, { tag: null, many: { "-": x + y, "—": "", "(": "A" + z + z } }, { tag: null, far, ligature: { "==": v, " i": u, "->": z } },
      { tag: "calt", far, context: { format, input: ["中"], run: run(13) } }, { tag: "calt", context: { format: 3, input: ["（("], run: run(13) } }, { tag: "calt", context: { format: 3, input: [" ", "b", "a"], run: [[1, 14]] } },
      { tag: null, single: { "中": x, "（": y, "(": z } }, { tag: null, many: { b: x + y } },
    ], gpos: [{ tag: "kern", far, pair: { AB: -90, ["-" + x]: 40, [x + y]: -20, ".2": 30 } }] }), ...(long !== undefined && variations(signs, { axes: places.axes, long })) };
  };
  // Emoji in layers, some of which join.
  const emoji = "😀🏽👩🇧🇷\u200d\ufe0f\u20e3\ue000\ue001\ue002";
  const emojiWidths = Object.fromEntries([...emoji, ..." a1#"].map((c, i) => [c, i * 90]));
  const coloured = (r) => ({
    ...colours(emojiWidths, Object.fromEntries([...emoji].filter(() => !r || r.chance(0.8)).map((c, i) => [c, Array.from({ length: r ? r.pick([0, 1, 3, 63, 64, 70]) : i % 4 }, (_, k) => [["\ue000", "\ue001", "😀"][k % 3], k % 5 === 4 ? 65535 : k % 6])])), [[255, 0, 0, 255], [0, 200, 0, 128], [1, 2, 3, 0], [0, 0, 0, 0]]),
    GSUB: gsub(emojiWidths, { ccmp: { "🇧🇷": "\ue002", "👩🏽": "\ue001", "👩\u200d😀": "\ue000", "1\ufe0f\u20e3": "\ue002", "#\u20e3": "a" } }, false, "DFLT"),
  });
  /** Paints of all kinds in each other, which vary with the weight. */
  const painted = (r) => {
    const [size, share] = [() => r.pick([0, 1, 50, 300, 700, 1000, -200, 32767, -32768, r.int(1000)]), () => r.pick([0, 1, 0.5, -1, 0.25, -0.5, 1.99, -2, 0.01])];
    const glyph = () => r.pick([...emoji]);
    const color = () => r.pick([0, 1, 2, 3, 4, 65535]);
    const line = (n) => [r.int(3), ...Array.from({ length: r.pick([0, 1, 2, 2, 2, 3, 9, 300]) }, () => [share(), color(), share(), ...(n ? [r.int(9)] : [])])];
    const paint = (deep) => {
      const kind = deep > 5 ? 2 : r.pick([1, 2, 4, 4, 6, 6, 8, 8, 10, 10, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 32]);
      const n = ![1, 10, 11, 32].includes(kind) && r.chance(0.3) ? [r.pick([0, 1, 2, 5, 65536, 0xffffffff])] : [];
      const more = () => paint(deep + 1);
      const values = { 1: () => Array.from({ length: r.int(5) }, more), 2: () => [color(), share()], 4: () => [line(n[0]), size(), size(), size(), size(), size(), size()], 6: () => [line(n[0]), size(), size(), size(), size(), size(), size()],
        8: () => [line(n[0]), size(), size(), share(), share()], 10: () => [more(), glyph()], 11: () => [glyph()], 12: () => [more(), [share(), share(), share(), share(), size() / 2, size(), ...n]], 14: () => [more(), size(), size()], 16: () => [more(), share(), share()],
        18: () => [more(), share(), share(), size(), size()], 20: () => [more(), share()], 22: () => [more(), share(), size(), size()], 24: () => [more(), share()], 26: () => [more(), share(), size(), size()], 28: () => [more(), share(), share()], 30: () => [more(), share(), share(), size(), size()],
        32: () => [more(), r.int(30), more()] }[kind]();
      return [kind + n.length, ...values, ...(kind === 12 ? [] : n)];
    };
    const drawn = Object.fromEntries([...emoji].filter(() => r.chance(0.8)).map((c) => [c, paint(0)]));
    return { ...paints(emojiWidths, Object.keys(drawn).length ? drawn : { "😀": [2, 0, 1] }, [[255, 0, 0, 255], [0, 200, 0, 128], [1, 2, 3, 0], [0, 0, 255, 255]], { flat: { "\ue002": [["😀", 0], ["\ue001", 65535]] }, moves: { 0: [0, 30, 40], 1: [0, -8000, 9], 2: [0, 20000, -128] }, axes: 1, map: r.pick([undefined, [2, 1, 0, 9]]) }),
      ...variations(emojiWidths, { axes: { wght: [100, 400, 900] } }) };
  };
  /** Pictures of random kinds and places. */
  const pictured = (r) => {
    const side = () => r.pick([0, 1, 128, 136, 255, r.int(256)]);
    const files = Object.fromEntries([...emoji].filter(() => r.chance(0.7)).map((c) => [c, r.chance(0.8) ? png(r) : r.chance(0.5) ? damage(r, png(r)) : jpeg]));
    return { ...pictures(emojiWidths, Object.keys(files).length ? files : { "😀": png(r) }, { size: r.pick([1, 20, 109, 255]), box: [side(), side(), side(), side()], long: r.chance(0.3) }), GSUB: coloured(r).GSUB };
  };
  const devaWidths = Object.fromEntries([..." कखगतनबमरषसािीुे्\ue100\ue101"].map((c, i) => [c, "ुे्".includes(c) ? 0 : 250 + i * 25]));
  const devaShaping = (far, long) => ({
    ...shaping(devaWidths, {
      script: "deva", marks: "ुे्",
      gsub: [{ tag: "akhn", far, ligature: { "क्ष": "\ue100" } }, { tag: "half", ligature: { "स्": "\ue101" } }, { tag: "ccmp", many: { "ख": "कगक" } }],
      gpos: [{ tag: "blwm", mark: { bases: { "क": [[300, 0]], "\ue100": [[350, -20]] }, marks: { "ु": [0, 30, 80] } } }, { tag: "abvm", mark: { bases: { "त": [[310, 700]] }, marks: { "े": [0, 20, 40] } } }],
    }),
    ...(long !== undefined && variations(devaWidths, { axes: { wght: [100, 400, 900] }, long })),
  });
  const fonts = {
    "e.ttf": ttf({ widths: emojiWidths, wide: true, more: coloured() }),
    "c.ttf": ttf({ widths: signs, more: ruled(false, 1, false) }),
    "c.otf": otf({ widths: signs, more: ruled(true, 2) }),
    "f.ttf": ttf({ widths: letters, pairs: { "é": ["e", "a"], "č": ["é", "b"] }, wide: true, more: tables({ "é": 0, "č": 0 }, false, false) }),
    "f.woff": woff({ widths: letters, more: tables({}, true) }),
    "f.woff2": woff2({ widths: letters, pairs: { "é": ["e", "a"] }, more: tables({ "é": 0 }, false, true) }),
    "f.otf": otf({ widths: letters, more: tables() }),
    "ci.otf": otf({ widths: letters, cid: true, more: tables({}, true) }),
    "vi.otf": otf({ widths: letters, cff2: true, more: tables({}, false, false) }),
    "ar.ttf": ttf({ widths: arWidths, more: { GSUB: arGsub(false) } }),
    "am.ttf": ttf({ widths: arWidths, more: arMarked(false, 1, false) }),
    "am.woff2": woff2({ widths: arWidths, more: arMarked(true, 3) }),
    "he.ttf": ttf({ widths: heWidths, more: heMarked(true, 2, true) }),
    "dv.ttf": ttf({ widths: devaWidths, more: devaShaping(false, false) }),
    "dv.otf": otf({ widths: devaWidths, more: devaShaping(true) }),
  };
  fonts["l.ttc"] = collection([ttf({ widths: signs }), fonts["f.ttf"], fonts["f.otf"], ttf({ widths: arWidths, name: "F1" })]);
  /** A collection with damage in its lists, which are 500 bytes of many. */
  const oddList = (r) => {
    if (r.chance(0.2)) return damage(r, fonts["l.ttc"]);
    const b = Buffer.from(fonts["l.ttc"]);
    for (let k = r.int(4) + 1; k > 0; k--) {
      const at = r.pick([8, 12, 12, fonts["l.ttc"].readUInt32BE(12 + r.int(4) * 4) + 4, r.int(28), r.int(700)]);
      if (r.chance(0.5)) b.writeUInt32BE(r.pick([0, 1, 4, 5, 64, 65535, 0x7fffffff, 0xffffffff, r.int(b.length)]), at); else b[at] = r.int(256);
    }
    return b;
  };
  // Damage anywhere in the file would hardly ever meet these tables.
  const some = (r, more) => Object.fromEntries(Object.entries(more).map(([tag, data]) => [tag, r.chance(0.7) ? damage(r, data) : data]));
  const odd = (r) => ({ widths: letters, pairs: { "é": ["e", "a"] }, more: some(r, tables({ "é": 0 }, r.chance(0.3), r.pick([false, true, undefined]))) });
  /** CFF outlines of random operators, which mostly have the numbers they need, and damage in what leads to them. */
  const oddInks = (r) => {
    const ink = () => Buffer.concat(Array.from({ length: r.int(20) }, () => Buffer.from([
      ...Array.from({ length: r.pick([0, 1, 2, 4, 6, 7, 13, 48, 49, 60, 200, 520]) }, () => r.pick([140, 139, 100, r.int(256), 32 + r.int(215)])),
      ...r.pick([[21], [22], [4], [5], [6], [7], [8], [24], [25], [26], [27], [30], [31], [1], [18], [19, 255, 255], [20, 0], [12, 34], [12, 35], [12, r.int(40)], [32, 10], [32, 29], [r.int(256), 10], [140, 16], [141, 16], [139, 15], [140, 15], [28, 255], [255, 1], [11], [14], [r.int(32)]]),
    ])));
    const kind = r.pick([{}, { cid: true }, { cff2: true }, { cff2: true }]);
    const b = otf({ widths: letters, ...kind, inks: Object.fromEntries(Array.from({ length: r.int(12) }, () => [r.pick(Object.keys(letters)), ink()])), more: some(r, tables({}, r.chance(0.3), kind.cff2 ? r.pick([true, false, undefined]) : undefined)) });
    for (let p = 12, k = 0; r.chance(0.6) && k < b.readUInt16BE(4); k++, p += 16) {
      if (!/^(CFF|HVAR)/.test(b.toString("latin1", p, p + 4))) continue;
      // Of the outlines mostly the head, and of the end what the dictionaries point to.
      const [at, n] = [b.readUInt32BE(p + 8), b.readUInt32BE(p + 12)];
      for (let j = r.int(4); j > 0; j--) b[at + r.pick([r.int(120), r.int(n), n - 1 - r.int(Math.min(n, 90))])] = r.pick([0, 1, 2, 4, 28, 29, 255, r.int(256)]);
    }
    return b;
  };
  const oddAr = (r) => ({ widths: arWidths, more: { GSUB: damage(r, arGsub(r.chance(0.4))) } });
  const oddMarked = (r) => {
    const how = [r.chance(0.3), r.pick([1, 2, 3]), r.pick([false, true, undefined])];
    return r.chance(0.5) ? { widths: arWidths, more: some(r, arMarked(...how)) } : { widths: heWidths, more: some(r, heMarked(...how)) };
  };
  const oddRuled = (r) => ({ widths: signs, more: some(r, ruled(r.chance(0.3), r.pick([1, 2, 3]), r.pick([false, true, undefined]))) });
  const oddDeva = (r) => ({ widths: devaWidths, more: some(r, devaShaping(r.chance(0.3), r.pick([false, true, undefined]))) });
  /** Indic and mixed-script text shaped by HarfBuzz, with valid and damaged TTF/OTF fonts. */
  const indic = (r) => {
    const words = r.some(24, () => r.pick(["किताब", "क्षु", "नमस्ते", "ख", "क्\u200cष", "क्\u200dष", "\u200dक", "क\u200d", "\u200c", "\u200d", "ब\u200d", "\u200dب", "ببب", "👩\u200d😀", "a"]) + r.pick([" ", " ", "", "\n"]));
    const css = r.pick(["", "letter-spacing:3px", "writing-mode:vertical-rl;height:120px", "text-transform:uppercase", "width:1px", "direction:rtl"]);
    const fl = r.chance(0.3) ? "p::first-letter{font-size:32px;color:red}" : "";
    return `<style>@font-face{font-family:D;src:url(${r.pick(["dv.ttf", "dv.otf", "gd.ttf", "gd.otf"])});font-weight:1 1000}@font-face{font-family:D;src:url(${r.pick(["am.ttf", "e.ttf", "gm.ttf"])})}${fl}*{font:${r.pick([400, 100, 800])} 20px D;${css}}</style><p>${words}</p>`;
  };
  /** Words with many marks in these fonts, most of them damaged. */
  const pointed = (r) => {
    const word = (letters, marks) => Array.from({ length: r.int(6) + 1 }, () => r.pick([...letters]) + r.some(3, () => r.pick([...marks]))).join("");
    // The first ones meet the rules in `marked`.
    const words = r.some(12, () => (r.chance(0.5) ? r.pick(["بببب", "بِب", "بَبَ", "بببِ", "בררא", "בִש", "בָשָ", "ברִ"]) : r.chance(0.5) ? word("بببلاسم", "َِّْ") : word("ברשאלם", "\u05b8\u05b4\u05bc\u05c1")) + r.pick([" ", " ", "", "a", "־", "\u200d"]));
    return `<style>@font-face{font-family:F;src:url(gm.ttf);font-weight:1 1000}@font-face{font-family:G;src:url(${r.pick(["am.ttf", "am.woff2", "he.ttf", "hm.otf"])})}*{font:${r.pick([400, 100, 777])} 20px F,G;${r.chance(0.5) ? declarations(r, 2).replaceAll('"', "'") : ""}}</style><p dir=rtl>${words}`;
  };
  /** Text for the rules in `ruled`, in fonts where most of them are damaged. */
  const coded = (r) => {
    const words = r.some(40, () => r.pick(["-->", "a->b", "==>", "=>", "==", "A-B", "(A)", "A (B) A", "A—B", "1 1/2", "3/4", "f i", "f i f i f", "fi ba fi", "ffi", "a b", "aé", "é", "----", "中（中", "中中", "ש", "ש (12) 1.2", "&shy;", "<b>-</b>&gt;", r.int(9999)]) + r.pick([" ", " ", "", "\n"]))
      .repeat(r.chance(0.15) ? 12 : 1) + (r.chance(0.1) ? "a".repeat(r.pick([240, 252, 900])) + "fi" : "");
    const css = r.pick(["", "", "font-variant-numeric:diagonal-fractions", "font-feature-settings:'frac','calt'", "font-variant-ligatures:none", "font-variant-ligatures:no-contextual", "letter-spacing:2px", "white-space:pre", "word-break:break-all", "text-align:justify", "direction:rtl"]);
    return `<style>@font-face{font-family:F;src:url(${r.pick(["gc.ttf", "gc.ttf", "hc.otf", "c.ttf", "c.otf"])});font-weight:1 1000}*{font:${r.pick([400, 100, 777])} 20px F;${css}}</style><div style="width:${r.pick(["auto", "0", "90px", "200px", "min-content"])};${css};${r.chance(0.3) ? declarations(r, 2).replaceAll('"', "'") : ""}">${words.replaceAll("->", "-&gt;")}`;
  };
  const painty = (r, bad) => {
    const more = painted(r);
    return ttf({ widths: emojiWidths, wide: true, more: bad ? { ...some(r, more), ...(r.chance(0.5) && { CPAL: more.CPAL }) } : more });
  };
  /** Emoji alone and among letters, in fonts with damage in their colours. */
  const smiling = (r) => {
    const words = r.some(30, () => r.pick(["😀", "👩🏽", "👩\u200d😀", "🇧🇷", "🇧🇷🇧", "1\ufe0f\u20e3", "#\u20e3", "\u200d", "\ufe0f", "a", "1", "é", "سلام", "漢字", "&shy;", "<b>👩</b>\u200d😀", ...emoji]) + r.pick(["", "", " ", "\n"]));
    const css = r.pick(["", "", "color:#0008", "letter-spacing:3px", "text-shadow:1px 1px 2px red", "opacity:.3", "filter:grayscale(1)", "text-align:justify", "white-space:pre", "font-variant:small-caps", "direction:rtl", "background:linear-gradient(red,blue);-webkit-background-clip:text;color:transparent"]);
    return `<style>@font-face{font-family:E;src:url(${r.pick(["e.ttf", "ge.ttf", "ge.ttf", "pe.ttf", "qe.ttf", "qe.ttf", "ce.ttf", "de.ttf", "de.ttf"])});font-weight:1 1000}*{font:${r.pick([400, 400, 900])} 20px ${r.pick(["E", "Arial,E"])};${css}}</style><div style="width:${r.pick(["auto", "0", "90px", "min-content"])};${r.chance(0.3) ? declarations(r, 2).replaceAll('"', "'") : ""}">${words}</div><svg width=99 height=30><text y=20 fill=red stroke="${r.pick(["none", "blue"])}">${r.pick([...emoji])}a</text></svg>`;
  };
  const urange = (r) => r.pick(["", ";unicode-range:U+0000-00FF", ";unicode-range:U+0100-02BA,U+20AC", ";unicode-range:U+0600-06FF", ";unicode-range:U+4??,U+30??", ";unicode-range:U+10????", ";unicode-range:U+bad,U+0-1", ";unicode-range:U+00FF-0000"]);
  const faces = (r) => `<style>${r.some(3, () => `@font-face{font-family:${r.pick(["F1", "F2"])};src:url(${r.pick(["f.ttf", "f.woff", "f.woff2", "f.otf", "g.ttf", "g.woff", "g.woff2", "g.otf", "ci.otf", "vi.otf", "gi.otf", "gi.otf", "gi.otf", "ar.ttf", "gar.ttf", "am.ttf", "am.woff2", "he.ttf", "gm.ttf", "gm.ttf", "l.ttc", "gl.ttc", "none"])}${r.pick(["", "", "#2", "#3", "#Box", "#9999999999", "#"])});font-weight:${r.pick(["400", "bold", "1 1000"])}${r.pick(["", "", ";font-stretch:condensed", ";font-stretch:60% 1e9%", ";font-stretch:200% 80%", ";font-stretch:normal", `;font-stretch:${r.pick(NUMBERS)}%`])}${urange(r)}}`)}*{font-family:${r.pick(["F1", "F2", "F2,F1"])};font-weight:${r.pick(["inherit", 1, 250, 650, 1000])};font-stretch:${r.pick(["inherit", "50%", "80%", "expanded", "999%"])}}</style>`;
  /** Text in many weights and widths, from collections and variable fonts where most have damage. */
  const chosen = (r) => {
    const width = () => r.pick(["50%", "62.5%", "75%", "condensed", "100%", "150%", "ultra-expanded", "1000%"]);
    const rules = Array.from({ length: r.int(4) + 1 }, () => `@font-face{font-family:${r.pick(["F1", "F1", "Box"])};src:url(${r.pick(["l.ttc", "gl.ttc", "gl.ttc", "g.ttf", "f.ttf"])}${r.pick(["", "", "#1", "#2", "#4", "#64", "#F1", "#Box"])});${r.pick(["", "font-weight:1 1000;"])}${r.chance(0.5) ? `font-stretch:${width()} ${r.pick(["", width()])}` : ""}}`);
    const words = Array.from({ length: r.int(8) + 1 }, () => `<b style="font-weight:${r.pick([100, 400, 700, 900])};font-stretch:${width()};${r.pick(["", "", "font-variation-settings:'wdth' 60", "font-variation-settings:'wght' 800", "font-variant-numeric:tabular-nums", "font-variant:small-caps"])}">${r.pick(["fish", "hah 12", "ach ", "office", "سلام", "é1,2"])}</b>`);
    return `<style>${rules.join("")}*{font-family:F1,Box}</style>${words.join(r.pick(["", " "]))}`;
  };
  const assets = (r) => ({
    ...fonts, "g.ttf": r.chance(0.5) ? ttf(odd(r)) : damage(r, fonts["f.ttf"]), "g.woff": damage(r, fonts["f.woff"]), "g.woff2": damage(r, fonts["f.woff2"]), "g.otf": r.chance(0.5) ? otf(odd(r)) : damage(r, fonts["f.otf"]),
    "gi.otf": oddInks(r),
    "ge.ttf": ttf({ widths: emojiWidths, wide: true, more: some(r, coloured(r)) }),
    "ce.ttf": ttf({ widths: emojiWidths, wide: true, more: pictured(r) }), "de.ttf": ttf({ widths: emojiWidths, wide: true, more: some(r, pictured(r)) }),
    "pe.ttf": painty(r, false), "qe.ttf": painty(r, true),
    "gar.ttf": r.chance(0.7) ? ttf(oddAr(r)) : damage(r, fonts["ar.ttf"]),
    "gm.ttf": ttf(oddMarked(r)), "hm.otf": otf(oddMarked(r)), "gl.ttc": oddList(r), "gc.ttf": ttf(oddRuled(r)), "hc.otf": otf(oddRuled(r)),
    "gd.ttf": r.chance(0.5) ? ttf(oddDeva(r)) : damage(r, fonts["dv.ttf"]), "gd.otf": r.chance(0.5) ? otf(oddDeva(r)) : damage(r, fonts["dv.otf"]),
    "a.png": png(r), "b.jpg": r.chance(0.5) ? damage(r, jpeg) : jpeg, "c.svg": r.chance(0.5) ? damage(r, Buffer.from(svg(r))) : svg(r), "d.png": damage(r, png(r)),
    "e.gif": gif(r), "f.gif": damage(r, gif(r)),
  });

  const options = (r) => {
    const o = { metadata: { creationDate: null }, printBackground: r.chance(0.8), tagged: r.chance(0.25), assets: assets(r) };
    if (r.chance(0.2)) o.compress = true;
    if (r.chance(0.3)) o.outline = true;
    if (r.chance(0.2)) o.maxImageDpi = r.pick([1, 10, 72, 150, 600, 65535]);
    if (r.chance(0.3)) o.preferCSSPageSize = true;
    if (r.chance(0.2)) o.scale = r.pick([0.1, 0.5, 1.37, 2]);
    if (r.chance(0.3)) [o.width, o.height] = r.pick([[1, 1], [100, 30], [600, 800], [19999, 19999], [5000, 50], [30, 2000], [200, 100]]);
    if (r.chance(0.4)) o.margin = r.pick([{ top: 40, left: 40, right: 40, bottom: 40 }, { top: "49%" }, { left: 9999 }, { top: 500 }, { bottom: "1in" }]);
    if (r.chance(0.2)) o.pageRanges = r.pick(["1", "2-", "-3", "1,1,1", "5-9", "1-1000000000"]);
    if (r.chance(0.15)) o.mediaType = "screen";
    if (r.chance(0.25)) o.hyphenate = true;
    if (r.chance(0.2)) o.harfbuzz = true;
    if (r.chance(0.2)) o.metadata = { creationDate: null, title: r.pick(TEXTS), author: r.pick(["(", ")\\", "é", "日"]) };
    if (r.chance(0.25)) {
      o.displayHeaderFooter = true;
      // A long template on 50000 tiny pages is gigabytes of output.
      if (o.height < 300) o.height = 300;
      if (r.chance(0.8)) o.headerTemplate = random(r) + "<span class=pageNumber></span>";
      if (r.chance(0.8)) o.footerTemplate = "<span class='title date'></span>" + random(r);
    }
    if (r.chance(0.2)) {
      o.fonts = Array.from({ length: r.int(4) }, () => ({ family: r.pick(["sans-serif", "serif", "serif", "monospace", "F1"]), weight: r.pick([400, 700]), italic: r.chance(0.3), data: o.assets[r.pick(["f.ttf", "f.woff2", "f.otf", "g.ttf", "g.otf", "gl.ttc"])] }));
    }
    return o;
  };

  return (seed, number) => {
    const r = generator(Math.imul(seed, 7919) + number * 104729);
    r.int(9);
    if (r.chance(0.05)) return { html: Buffer.from(lists(r)), options: { metadata: { creationDate: null }, tagged: r.chance(0.5) } };
    if (r.chance(0.08)) return { html: Buffer.from(indic(r)), options: { ...options(r), displayHeaderFooter: false, harfbuzz: true } };
    if (r.chance(0.07)) return { html: Buffer.from(chosen(r)), options: { ...options(r), displayHeaderFooter: false } };
    if (r.chance(0.08)) return { html: Buffer.from(coded(r)), options: { ...options(r), displayHeaderFooter: false } };
    if (r.chance(0.05)) return { html: Buffer.from(smiling(r)), options: { ...options(r), displayHeaderFooter: false } };
    if (r.chance(0.08)) return { html: Buffer.from(pointed(r)), options: { ...options(r), displayHeaderFooter: false } };
    const html = r.chance(0.35) ? damage(r, r.pick(files)) : r.chance(0.2) ? damage(r, Buffer.from(random(r))) : Buffer.from(random(r));
    return { html, options: options(r) };
  };
}

// ── rendering in a worker, so that a document that never ends can be stopped ───

if (!isMainThread) {
  const engine = await import("../js/engine.js");
  const { read } = await import("./read.mjs");
  // Templates can print the time, which has to stay the same from one render to the next.
  const start = Date.now();
  globalThis.Date = class extends Date {
    constructor(...args) {
      super(...(args.length ? args : [start]));
    }
  };
  let memory = null;
  const Instance = WebAssembly.Instance;
  WebAssembly.Instance = class extends Instance {
    constructor(...args) {
      super(...args);
      if (this.exports.bp_render) memory = this.exports.memory;
    }
  };
  const modules = [here("../js/blood-pdf.wasm"), workerData.debug].filter(Boolean).map((f) => new WebAssembly.Module(fs.readFileSync(f)));
  const harfbuzz = new WebAssembly.Module(fs.readFileSync(here("../node_modules/harfbuzzjs/dist/harfbuzz.wasm")));
  const render = async (module, { html, options }) => {
    engine.init(module);
    return engine.pdf(html, options);
  };
  const text = (bytes) => read(bytes).pages.map((p) => p.text.map((t) => t.s).join("|"));
  parentPort.on("message", async (job) => {
    job.html = Buffer.from(job.html);
    // Functions can't be sent, so the fonts that are loaded when a letter is missing become ones here.
    job.options.fonts = job.options.fonts?.map((f) => (f.family === "F1" ? f : { ...f, data: () => f.data }));
    if (job.options.hyphenate) job.options.hyphenate = (w) => [w.slice(0, w.length >> 1), w.slice(w.length >> 1)];
    if (job.options.harfbuzz) job.options.harfbuzz = harfbuzz;
    let problem = "";
    let start = performance.now();
    try {
      const bytes = await render(modules[0], job);
      let time = performance.now() - start;
      const peak = memory.buffer.byteLength / 2 ** 20;
      const size = bytes.length / 2 ** 20;
      if (peak > 64 + size * 20) problem = `${peak.toFixed(0)} MB of memory`;
      // Compressed output is small for the work it takes. A second try leaves out what else the computer was doing.
      // The first renders are slow, and slower beside other work: what this looks for takes many seconds.
      const enough = 2000 + size * (job.options.compress ? 1000 : 100);
      if (time > enough) {
        start = performance.now();
        await render(modules[0], job);
        time = Math.min(time, performance.now() - start);
      }
      if (time > enough) problem = `took ${time.toFixed(0)} ms`;
      // Tiny pages make hundreds of thousands of them: looking at them all takes too long.
      if (size > 1) return void parentPort.postMessage(problem);
      start = performance.now();
      const plain = text(bytes);
      if (performance.now() - start > 1000) return void parentPort.postMessage(problem);
      const lost = [...job.html.toString().matchAll(/<\/select>(kept\d)/g)].find(([, word]) => !plain.join().includes(word));
      if (lost) problem = `${LOST} ${lost[1]}`;
      // The same instance has to give the same answer again.
      const again = await engine.pdf(job.html, job.options);
      if (Buffer.compare(bytes, again)) problem = "a second render differs";
      const other = text(await engine.pdf(job.html, { ...job.options, compress: !job.options.compress }));
      if (JSON.stringify(plain) !== JSON.stringify(other)) problem = "compression changes the text";
      if (modules[1] && Buffer.compare(bytes, await render(modules[1], job))) problem = "the debug build gives something else";
    } catch (e) {
      // The data of most PNG files goes into the PDF as it is, damaged bytes and all.
      const picture = e.code?.startsWith("Z_") && `${job.html}${JSON.stringify(job.options)}`.includes("d.png");
      const own = picture || (/^blood-pdf: /.test(e.message) && !e.cause);
      if (!own) {
        const stack = (e.cause ?? e).stack.split("\n").slice(1).map((s) => /\$(?:bpdf_)?bpdf\.([a-z_0-9]+)|(\w+\.m?js:\d+)|(wasm-function\[\d+\])/.exec(s)).filter(Boolean).map((m) => m[1] ?? m[2] ?? m[3]);
        problem = `${e.message.slice(0, 160)} in ${stack.slice(0, 3).join(" < ")}`;
      }
    }
    parentPort.postMessage(problem);
  });
}

if (isMainThread) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : undefined);
  const debug = option("--debug") && path.resolve(process.argv[process.argv.indexOf("--debug") + 1]);
  const only = option("--only");
  const jobs = +(option("--jobs") ?? Math.max(1, Math.min(6, os.availableParallelism() >> 1)));
  const [seconds = 60, seed = Date.now() % 1000000] = args.map(Number);
  const dir = here("cases/");
  const make = documents(fs.readdirSync(dir).filter((f) => f.endsWith(".html")).map((f) => fs.readFileSync(new URL(f, dir))));
  const out = path.join(process.env.TMPDIR ?? os.tmpdir(), "blood-pdf-fuzz");
  fs.mkdirSync(out, { recursive: true });

  const lane = () => {
    let worker = null;
    const start = () => (worker = new Worker(new URL(import.meta.url), { workerData: { debug }, resourceLimits: { stackSizeMb: 1 } }));
    return {
      run: (job) => new Promise((done) => {
        if (!worker) start();
        const w = worker;
        const answer = (problem) => {
          clearTimeout(timer);
          w.off("message", answer);
          w.off("error", crash);
          done(problem);
        };
        const stop = (problem) => {
          worker = null;
          w.on("error", () => {});
          w.terminate();
          answer(problem);
        };
        const crash = (e) => stop(`crash: ${e.message}`);
        const timer = setTimeout(() => stop(`no end after ${LIMIT} ms`), LIMIT * (debug ? 3 : 1));
        w.on("error", crash);
        w.on("message", answer);
        w.postMessage(job);
      }),
      close: () => worker?.terminate(),
    };
  };

  /** What makes two failures the same: the message without its numbers. */
  const kind = (problem) => problem.replace(/\d+/g, "#");

  /** Drops options and pieces of the document for as long as it goes wrong in the same way. */
  const shrink = async (run, job, problem) => {
    const until = Math.min(performance.now(), end) + 15000;
    const fails = async (j) => performance.now() < until && kind(await run(j)) === kind(problem);
    for (const key of Object.keys(job.options)) {
      const { [key]: _, ...options } = job.options;
      if (key !== "metadata" && await fails({ ...job, options })) job = { ...job, options };
    }
    for (const key of ["headerTemplate", "footerTemplate", "html"]) {
      const get = () => (key === "html" ? Buffer.from(job.html) : Buffer.from(job.options[key] ?? ""));
      const set = (v) => (key === "html" ? { ...job, html: v } : { ...job, options: { ...job.options, [key]: v.toString() } });
      for (let size = get().length >> 1; size >= 1; size >>= 1) {
        for (let at = 0; at < get().length && performance.now() < until;) {
          const less = set(Buffer.concat([get().subarray(0, at), get().subarray(at + size)]));
          if (await fails(less)) job = less; else at += size;
        }
      }
    }
    return job;
  };

  const seen = new Map();
  let number = only === undefined ? 0 : +only;
  let count = 0;
  const end = performance.now() + seconds * 1000;
  await Promise.all(Array.from({ length: only === undefined ? jobs : 1 }, async () => {
    const { run, close } = lane();
    while (performance.now() < end) {
      const mine = number++;
      const job = make(seed, mine);
      const problem = await run(job);
      count++;
      if (problem) {
        const times = seen.get(kind(problem)) ?? 0;
        seen.set(kind(problem), times + 1);
        if (!times) {
          // Without some of its tags a document may rightly lose the word.
          const least = problem.startsWith(LOST) ? job : await shrink(run, job, problem);
          const file = path.join(out, `${seed}-${mine}`);
          fs.writeFileSync(file + ".html", least.html);
          const { assets, ...options } = least.options;
          fs.writeFileSync(file + ".json", JSON.stringify(options));
          for (const [name, data] of Object.entries(assets ?? {})) if (Buffer.from(least.html).includes(name)) fs.writeFileSync(`${file}-${name}`, data);
          console.log(`✖ --only ${mine}: ${problem}\n    ${file}.html ${JSON.stringify(options)}\n    ${Buffer.from(least.html).toString().slice(0, 400)}`);
        }
      }
      if (only !== undefined) break;
    }
    await close();
  }));
  console.log(`${count} documents with seed ${seed}, ${[...seen.values()].reduce((a, b) => a + b, 0)} failed in ${seen.size} ways`);
  for (const [k, n] of seen) console.log(`${String(n).padStart(6)} × ${k}`);
  process.exitCode = seen.size ? 1 : 0;
}
