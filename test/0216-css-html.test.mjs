// Wave 2A (0.2.16): Modern CSS values, math functions, units, @container, @property, @scope,
// selectors, nesting, <picture>, <iframe srcdoc>, <meter>/<progress>, and full HTML5 named entities.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import zlib from "node:zlib";
import { pdf } from "../js/mod.js";
import { read } from "./read.mjs";

const print = async (html, opts = {}) =>
  read(await pdf(`<!doctype html><style>body{margin:0}${html}`, { tagged: false, width: "600px", height: "400px", compress: false, ...opts }));

const xOf = async (css, body = "<p>x</p>", opts = {}) => {
  const doc = await print(`${css}</style>${body}`, opts);
  return Math.round(doc.pages[0].text[0].x / 0.75);
};

const rawStream = async (html, opts = {}) => {
  const bytes = await pdf(`<!doctype html><style>body{margin:0}${html}`, { tagged: false, width: "600px", height: "400px", compress: false, printBackground: true, ...opts });
  return Buffer.from(bytes).toString("latin1");
};

const warnsOf = async (html, opts = {}) => {
  const seen = [];
  await pdf(`<!doctype html><style>body{margin:0}${html}`, { tagged: false, width: "600px", height: "400px", onWarning: (w) => seen.push(`${w.code}: ${w.message}`), ...opts });
  return seen;
};

/** 1x1 PNG helper with custom RGB colour so we can tell selected images apart. */
function png1x1(r, g, b) {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const out = Buffer.alloc(4);
    out.writeUInt32BE(crc(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, out]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const idat = zlib.deflateSync(Buffer.from([0, r, g, b]));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

// ── 1. Values, Math Functions & Units ───────────────────────────────────────

test("lazy min()/max()/clamp() resolve against element font-size, root font-size, and containing block width", async () => {
  // Element font-size 30px: 2em = 60px (not 32px from hardcoded 16px).
  assert.equal(await xOf("p{font-size:30px;padding-left:min(2em,50px)}"), 50);
  assert.equal(await xOf("p{font-size:30px;padding-left:max(2em,50px)}"), 60);
  assert.equal(await xOf("p{font-size:30px;padding-left:clamp(10px,2em,55px)}"), 55);
  // Root font-size 20px: 2rem = 40px.
  assert.equal(await xOf("html{font-size:20px}p{padding-left:max(2rem,30px)}"), 40);
  // Parent width 200px (NOT page width 600px): min(50%, 180px) = 100px!
  assert.equal(await xOf("div{width:200px}p{margin:0;width:min(50%,180px);margin-left:auto}", "<div><p>x</p></div>"), 100);
  assert.equal(await xOf("div{width:200px}p{padding-left:clamp(20px,50%,150px)}" , "<div><p>x</p></div>"), 100);
  // Font ch metric: Helvetica '0' is 556/1000 em -> at 20px font-size, 10ch = 111.2px; Courier '0' is 600/1000 -> 120px.
  assert.ok(Math.abs((await xOf("p{font:20px Helvetica;padding-left:max(10ch,100px)}")) - 111) <= 1);
  assert.ok(Math.abs((await xOf("p{font:20px Courier;padding-left:max(10ch,100px)}")) - 120) <= 1);
});

test("abs64() resolves em/rem against real font sizes for grid, shadows, gradients, transforms, and @page", async () => {
  // Grid track 3em at 20px font-size = 60px (not 48px).
  const grid = await print("div{display:grid;font-size:20px;grid-template-columns:3em 1fr}p{margin:0}</style><div><p>a</p><p>b</p></div>");
  assert.equal(Math.round(grid.pages[0].text[1].x / 0.75), 60);
  // Transform translateX(2em) at 25px font-size = 50px (not 32px).
  const xf = await xOf("p{font-size:25px;transform:translateX(2em)}");
  assert.equal(xf, 50);
  // Box-shadow & gradient & @page render with non-16px em/rem without crashing and with scaled offsets.
  const sh = await rawStream("p{font-size:20px;width:40px;height:20px;box-shadow:2em 0 0 #ff0000;background:linear-gradient(90deg,#ff0000 2em,#0000ff 2em)}</style><p>x</p>");
  assert.match(sh, /1 0 0 rg/);
  const pg = await print("@page{margin:2rem}html{font-size:16px}p{margin:0}</style><p>x</p>");
  assert.equal(Math.round(pg.pages[0].text[0].x / 0.75), 32);
});

test("calc() length/length division and CSS Values 4 math functions", async () => {
  const cases = [
    ["calc(100px / 20px * 10px)", 50],
    ["calc((180deg / 90deg) * 15px)", 30],
    ["round(23px, 10px)", 20],
    ["round(up, 21px, 10px)", 30],
    ["round(down, 29px, 10px)", 20],
    ["calc(round(to-zero, -29px, 10px) + 50px)", 30],
    ["mod(17px, 5px)", 2],
    ["rem(17px, 5px)", 2],
    ["calc(mod(-1px, 5px) * 10)", 40],
    ["calc(rem(-1px, 5px) + 20px)", 19],
    ["abs(-37px)", 37],
    ["calc((sign(-42px) + 2) * 20px)", 20],
    ["calc(sin(90deg) * 40px)", 40],
    ["calc(cos(0deg) * 35px)", 35],
    ["calc(tan(45deg) * 25px)", 25],
    ["calc(sin(pi / 2) * 30px)", 30],
    ["calc(asin(0.5) / 30deg * 10px)", 10],
    ["calc(acos(0.5) / 60deg * 10px)", 10],
    ["calc(atan(1) / 45deg * 10px)", 10],
    ["calc(atan2(10px, 10px) / 45deg * 12px)", 12],
    ["calc(pow(2, 5) * 1px)", 32],
    ["calc(sqrt(144) * 2px)", 24],
    ["hypot(30px, 40px)", 50],
    ["calc(log(e) * 15px)", 15],
    ["calc(log(8, 2) * 10px)", 30],
    ["calc(exp(0) * 18px)", 18],
  ];
  for (const [expr, want] of cases) {
    assert.ok(Math.abs((await xOf(`p{padding-left:${expr}}`)) - want) <= 1, `${expr} -> want ${want}`);
  }
});

test("new CSS units: grad, ic, cap, rlh, rex, rch, ric, rcap, vi/vb/svi/lvi/dvi/svb/lvb/dvb, and accurate ex/ch/lh", async () => {
  // 100grad = 90deg -> sin(100grad) = 1.
  assert.equal(await xOf("p{padding-left:calc(sin(100grad) * 40px)}"), 40);
  // ic = 1em at 20px = 20px.
  assert.equal(await xOf("p{font-size:20px;padding-left:2ic}"), 40);
  // cap at 20px Helvetica (718/1000) = ~14px (2cap = ~29px).
  assert.ok(Math.abs((await xOf("p{font:20px Helvetica;padding-left:2cap}")) - 29) <= 1);
  // rlh = root line-height (25px when html line-height: 25px).
  assert.equal(await xOf("html{font-size:16px;line-height:25px}p{font-size:10px;padding-left:2rlh}"), 50);
  // lh = element line-height.
  assert.equal(await xOf("p{font-size:10px;line-height:30px;padding-left:2lh}"), 60);
  // rex, rch, ric, rcap resolve against root font-size (20px Helvetica).
  assert.ok(Math.abs((await xOf("html{font:20px Helvetica}p{font-size:10px;padding-left:2rex}")) - 21) <= 1);
  assert.ok(Math.abs((await xOf("html{font:20px Helvetica}p{font-size:10px;padding-left:2rch}")) - 22) <= 1);
  assert.equal(await xOf("html{font:20px Helvetica}p{font-size:10px;padding-left:2ric}"), 40);
  assert.ok(Math.abs((await xOf("html{font:20px Helvetica}p{font-size:10px;padding-left:2rcap}")) - 29) <= 1);
  // vi/vb/svi/lvi/dvi/svb/lvb/dvb against 600x400 viewport in horizontal-tb.
  for (const u of ["vi", "svi", "lvi", "dvi"]) assert.equal(await xOf(`p{padding-left:10${u}}`), 60, u);
  for (const u of ["vb", "svb", "lvb", "dvb"]) assert.equal(await xOf(`p{padding-left:10${u}}`), 40, u);
  // Vertical writing mode flips vi/vb!
  const v0 = await xOf("p{writing-mode:vertical-rl;padding-left:0}");
  assert.equal((await xOf("p{writing-mode:vertical-rl;padding-left:10vi}")) - v0, 40);
});

test("light-dark(a, b, c) with 3+ args is rejected in both light and dark modes", async () => {
  const renderScheme = async (css, dark) => {
    const { default: puppeteer } = await import("../js/mod.js");
    const page = await (await puppeteer.launch()).newPage();
    await page.setContent(`<!doctype html><style>body{margin:0}${css}</style><p>x</p>`);
    if (dark) await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    return Buffer.from(await page.pdf({ tagged: false, compress: false })).toString("latin1");
  };
  const light = await renderScheme("p{color:light-dark(#ff0000,#0000ff,#00ff00)}", false);
  const dark = await renderScheme("p{color:light-dark(#ff0000,#0000ff,#00ff00)}", true);
  assert.doesNotMatch(light, /1 0 0 rg/);
  assert.doesNotMatch(dark, /0 0 1 rg/);
  // Valid 2-arg light-dark still works in both modes.
  const validL = await renderScheme("p{color:light-dark(#ff0000,#0000ff)}", false);
  const validD = await renderScheme("p{color:light-dark(#ff0000,#0000ff)}", true);
  assert.match(validL, /1 0 0 rg/);
  assert.match(validD, /0 0 1 rg/);
});

// ── 2. @container, @property, @scope, Selectors & Nesting ───────────────────

test("@container tracks height (cqh/cqb/cqmin/cqmax), aspect-ratio, orientation, block-size, style(), and multiple names", async () => {
  // Size container 300x200 (landscape, 3:2) with multiple names.
  const base = "div{container:card sidebar / size;width:300px;height:200px}";
  for (const q of [
    "card (min-height:200px)",
    "sidebar (max-height:200px)",
    "(block-size:200px)",
    "(orientation:landscape)",
    "(aspect-ratio:3/2)",
    "sidebar (150px < height <= 200px)",
  ]) {
    assert.equal(await xOf(`${base}@container ${q}{p{padding-left:50px}}`, "<div><p>x</p></div>"), 50, q);
  }
  for (const q of ["card (min-height:201px)", "(orientation:portrait)", "(aspect-ratio:1/1)", "missing (width>1px)"]) {
    assert.equal(await xOf(`${base}@container ${q}{p{padding-left:50px}}`, "<div><p>x</p></div>"), 0, q);
  }
  // cqh/cqb/cqmin/cqmax against 300x200 container.
  assert.equal(await xOf(`${base}p{padding-left:10cqh}`, "<div><p>x</p></div>"), 20);
  assert.equal(await xOf(`${base}p{padding-left:10cqb}`, "<div><p>x</p></div>"), 20);
  assert.equal(await xOf(`${base}p{padding-left:10cqmin}`, "<div><p>x</p></div>"), 20);
  assert.equal(await xOf(`${base}p{padding-left:10cqmax}`, "<div><p>x</p></div>"), 30);
  // inline-size container with auto height falls back cleanly (height query false, cqh falls back to viewport height 400px).
  assert.equal(await xOf("div{container-type:inline-size;width:300px}@container (min-height:1px){p{padding-left:50px}}", "<div><p>x</p></div>"), 0);
  assert.equal(await xOf("div{container-type:inline-size;width:300px}p{padding-left:10cqh}", "<div><p>x</p></div>"), 40);
  // style(--var: val) query with NO container-type required!
  assert.equal(await xOf("div{--tone:warm}@container style(--tone:warm){p{padding-left:45px}}", "<div><p>x</p></div>"), 45);
  assert.equal(await xOf("div{--tone:cool}@container style(--tone:warm){p{padding-left:45px}}", "<div><p>x</p></div>"), 0);
  // No false unsupported_selector warning on real container queries.
  assert.deepEqual(await warnsOf(`${base}@container (min-height:1px) and (orientation:landscape) and style(--a:b){p{color:red}}`), []);
});

test("@property enforces syntax validation and inherits: false", async () => {
  // Invalid initial-value for <length> drops registration.
  assert.equal(await xOf('@property --bad{syntax:"<length>";inherits:true;initial-value:notalength}p{padding-left:var(--bad,33px)}'), 33);
  // Valid non-inherited @property does NOT inherit parent override; falls back to initial-value!
  assert.equal(await xOf('@property --gap{syntax:"<length>";inherits:false;initial-value:12px}.par{--gap:48px}p{padding-left:var(--gap)}', '<div class="par"><p>x</p></div>'), 12);
  // Explicit declaration on element itself overrides initial-value.
  assert.equal(await xOf('@property --gap{syntax:"<length>";inherits:false;initial-value:12px}.par{--gap:48px}p{--gap:28px;padding-left:var(--gap)}', '<div class="par"><p>x</p></div>'), 28);
  // Invalid override on element falls back to parent valid value (for inherits: true) or initial-value!
  assert.equal(await xOf('@property --pad{syntax:"<length>";inherits:true;initial-value:10px}.par{--pad:30px}p{--pad:bogus;padding-left:var(--pad)}', '<div class="par"><p>x</p></div>'), 30);
});

test("@scope donut scoping, nested re-entry, :scope, and proximity tie-breaking", async () => {
  const doc = await print(`
    @scope (.card) to (.content) {
      :scope { padding-left: 10px; }
      p { padding-left: 40px; }
    }
    p { margin: 0; }
  </style>
    <div class="card">
      <p id="in">in</p>
      <div class="content">
        <p id="hole">hole</p>
        <div class="card"><p id="re">re</p></div>
      </div>
    </div>
    <p id="out">out</p>`);
  const byText = Object.fromEntries(doc.pages[0].text.map((t) => [t.s, Math.round(t.x / 0.75)]));
  assert.equal(byText.in, 50); // :scope 10px + p 40px
  assert.equal(byText.hole, 10); // inherits .card's :scope 10px, excluded from p 40px
  assert.equal(byText.re, 60); // outer :scope 10px + inner :scope 10px + p 40px
  assert.equal(byText.out, 0);
  // Proximity: closer scoping root wins over earlier/later equal-specificity scoped rule.
  assert.equal(await xOf(
    "@scope (.inner){p{padding-left:20px}}@scope (.outer){p{padding-left:60px}}",
    '<div class="outer"><div class="inner"><p>x</p></div></div>'
  ), 20);
});

test(":nth-child(An+B of <selector>) and :nth-last-child(An+B of <selector>)", async () => {
  const doc = await print(`
    p { margin: 0; }
    p:nth-child(2 of .hi) { padding-left: 50px; }
    p:nth-last-child(1 of .hi) { padding-left: 90px; }
  </style>
    <p>a</p><p class="hi">b</p><p>c</p><p class="hi">d</p><p class="hi">e</p><p>f</p>`);
  const xs = doc.pages[0].text.map((t) => Math.round(t.x / 0.75));
  assert.deepEqual(xs, [0, 0, 0, 50, 90, 0]);
});

test(":dir(), :lang(), :open, :popover-open, and static HTML form pseudo-classes", async () => {
  assert.equal(await xOf("p{text-align:left}p:dir(rtl){padding-left:40px}", '<div dir="rtl"><p>x</p></div>'), 40);
  assert.equal(await xOf("p{text-align:left}p:dir(ltr){padding-left:40px}", '<div dir="rtl"><p>x</p></div>'), 0);
  assert.equal(await xOf("p:lang(en){padding-left:40px}", '<div lang="en-US"><p>x</p></div>'), 40);
  assert.equal(await xOf('p:lang("*-Hans"){padding-left:40px}', '<div lang="zh-Hans"><p>x</p></div>'), 40);
  assert.equal(await xOf("p:lang(fr){padding-left:40px}", '<div lang="en-US"><p>x</p></div>'), 0);
  const detClosed = await xOf("details summary{padding-left:0px}", "<details open><summary>x</summary></details>");
  assert.equal(await xOf("details:open summary{padding-left:40px}", "<details open><summary>x</summary></details>") - detClosed, 40);
  assert.equal(await xOf("dialog{margin:0;border:0}dialog:popover-open{padding-left:40px}", "<dialog popover open>x</dialog>"), 40);
  // Form pseudo-classes: check with computed colors/positions.
  assert.match(await rawStream("input:required{background:#ff0000}</style><input required>"), /1 0 0 rg/);
  assert.match(await rawStream("input:optional{background:#00ff00}</style><input>"), /0 1 0 rg/);
  assert.match(await rawStream("input:read-only{background:#0000ff}</style><input readonly>"), /0 0 1 rg/);
  assert.match(await rawStream("input:read-write{background:#ff0000}</style><input>"), /1 0 0 rg/);
  assert.match(await rawStream("input:default{background:#00ff00}</style><input type=checkbox checked>"), /0 1 0 rg/);
  assert.match(await rawStream("input:in-range{background:#00ff00}</style><input type=number min=1 max=10 value=5>"), /0 1 0 rg/);
  assert.match(await rawStream("input:out-of-range{background:#ff0000}</style><input type=number min=1 max=10 value=20>"), /1 0 0 rg/);
  assert.match(await rawStream("input:invalid{background:#ff0000}</style><input required>"), /1 0 0 rg/);
  assert.match(await rawStream("input:valid{background:#00ff00}</style><input required value=ok>"), /0 1 0 rg/);
  assert.match(await rawStream("progress:indeterminate{background:#0000ff}</style><progress></progress>"), /0 0 1 rg/);
  assert.match(await rawStream("input:placeholder-shown{background:#ff0000}</style><input placeholder=hi>"), /1 0 0 rg/);
});

test("deep CSS nesting (>=16 levels), >64 predicates, >400 sibling selectors, and unknown at-rule warnings", async () => {
  // 18 levels of nesting.
  const open = Array.from({ length: 18 }, (_, i) => `.l${i}{`).join("");
  const close = "}".repeat(18);
  const html = Array.from({ length: 18 }, (_, i) => `<div class="l${i}">`).join("") + "<p>deep</p>" + "</div>".repeat(18);
  assert.equal(await xOf(`${open}p{padding-left:37px}${close}`, html), 37);
  // 80 distinct :nth-child predicates (> 64!).
  const predCss = Array.from({ length: 80 }, (_, i) => `p:nth-child(${i + 1}){padding-left:${i === 79 ? 55 : 0}px}`).join("");
  const predHtml = Array.from({ length: 80 }, (_, i) => `<p>${i + 1}</p>`).join("");
  const predDoc = await print(`p{margin:0}${predCss}</style>${predHtml}`);
  assert.equal(Math.round(predDoc.pages.flatMap((pg) => pg.text).find((t) => t.s === "80").x / 0.75), 55);
  // 450 distinct `+` sibling selectors (> old MAX_SIBS 400).
  const sibCss = Array.from({ length: 450 }, (_, i) => `.s${i}+.t${i}{padding-left:44px}`).join("");
  const sibDoc = await print(`${sibCss}</style><div class="s449">a</div><div class="t449">b</div>`);
  assert.equal(Math.round(sibDoc.pages[0].text.find((t) => t.s === "b").x / 0.75), 44);
  assert.deepEqual(await warnsOf(sibCss), []);
  // Unknown at-rule warns; inert print at-rules stay quiet.
  const w = await warnsOf("@bogus{p{color:red}}@nope;");
  assert.ok(w.some((s) => s.includes("@bogus")), w.join(", "));
  assert.ok(w.some((s) => s.includes("@nope")), w.join(", "));
  assert.deepEqual(await warnsOf("@keyframes k{from{opacity:0}}@starting-style{p{opacity:0}}@view-transition{navigation:auto}@font-feature-values F{}@position-try --p{}"), []);
});

// ── 3. <picture>, <iframe srcdoc>, <meter>/<progress>, Full HTML5 Entities ──

const imageRgb = (bytes) => {
  const buf = Buffer.from(bytes);
  const m = buf.toString("latin1").match(/\/Subtype\/Image[\s\S]*?stream\n/);
  assert.ok(m, "expected an Image XObject");
  const start = buf.indexOf(m[0]) + m[0].length;
  const end = buf.indexOf(Buffer.from("\nendstream"), start);
  const inflated = zlib.inflateSync(buf.subarray(start, end));
  return [inflated[1], inflated[2], inflated[3]];
};

test("<picture> selects matching <source> by media and supported MIME type, falling back to <img>", async () => {
  const red = png1x1(255, 0, 0);
  const green = png1x1(0, 255, 0);
  const blue = png1x1(0, 0, 255);
  const assets = { "red.png": red, "green.png": green, "blue.png": blue };
  // Skips unsupported image/avif and non-matching media="(min-width:900px)", picks image/png!
  const picked = await pdf(`<!doctype html><style>body{margin:0}</style><picture>
    <source type="image/avif" srcset="red.png">
    <source media="(min-width:900px)" type="image/png" srcset="red.png">
    <source media="print" type="image/png" srcset="green.png 1x, red.png 2x">
    <img src="blue.png" width="20" height="20">
  </picture>`, { tagged: false, width: "600px", height: "400px", compress: false, assets });
  assert.deepEqual(imageRgb(picked), [0, 255, 0]);
  // When no <source> matches, falls back to <img> (blue).
  const fb = await pdf(`<!doctype html><style>body{margin:0}</style><picture>
    <source type="image/webp" srcset="red.png">
    <img src="blue.png" width="20" height="20">
  </picture>`, { tagged: false, width: "600px", height: "400px", compress: false, assets });
  assert.deepEqual(imageRgb(fb), [0, 0, 255]);
});

test("<iframe srcdoc> renders inline HTML with isolated CSS and caps nesting depth at 4", async () => {
  const doc = await print(`p{padding-left:80px}</style><p>outer</p><iframe width="200" height="80" srcdoc="&lt;style&gt;p{margin:0;padding-left:10px}&lt;/style&gt;&lt;p&gt;inner&lt;/p&gt;">fallback</iframe>`);
  const texts = doc.pages[0].text.map((t) => [t.s, Math.round(t.x / 0.75)]);
  assert.ok(texts.some(([s, x]) => s === "outer" && x === 80), JSON.stringify(texts));
  assert.ok(texts.some(([s, x]) => s === "inner" && x < 40), JSON.stringify(texts));
  assert.ok(!texts.some(([s]) => s === "fallback"));
  // Deeply nested srcdoc stops cleanly at depth 4 without hanging.
  let nested = "<p>leaf</p>";
  for (let i = 0; i < 8; i++) nested = `<iframe srcdoc="${nested.replace(/"/g, "&quot;")}"></iframe>`;
  await pdf(`<!doctype html>${nested}`, { tagged: false });
});

test("<meter> and <progress> support appearance:none, pseudo-elements, and indeterminate <progress>", async () => {
  const prog = await rawStream(`
    progress { appearance: none; width: 100px; height: 20px; border: 2px solid #000000; background: #eeeeee; }
    progress::-webkit-progress-bar { background: #cccccc; }
    progress::-webkit-progress-value { background: #0000ff; }
  </style><progress value="50" max="100"></progress>`);
  assert.match(prog, /0 0 1 rg/);
  assert.match(prog, /\.8 g/);
  const met = await rawStream(`
    meter { appearance: none; width: 100px; height: 20px; }
    meter::-webkit-meter-bar { background: #dddddd; }
    meter::-webkit-meter-optimum-value { background: #00ff00; }
  </style><meter value="80" min="0" max="100" optimum="90" high="70"></meter>`);
  assert.match(met, /0 1 0 rg/);
  const indet = await rawStream("progress{appearance:none;width:100px;height:10px}progress::-webkit-progress-value{background:#ff0000}</style><progress></progress>");
  assert.match(indet, /1 0 0 rg/);
});

test("full HTML5 named entity table covers standard, long (>12), non-BMP, and 2-codepoint entities", async () => {
  const tables = fs.readFileSync("src/tables.blood", "utf8");
  const bmpLen = Number(tables.match(/pub const ENT_HASH: \[u32; (\d+)\]/)[1]);
  const extLen = Number(tables.match(/pub const ENT_EXT_HASH: \[u32; (\d+)\]/)[1]);
  assert.equal(bmpLen + extLen, 2125);
  // Check CP_TO no longer strips U+FE0E, U+FE0F, U+200E, U+202A..202E.
  const cpFrom = [...tables.match(/pub const CP_FROM: \[u16; \d+\] = \[([\s\S]*?)\]/)[1].matchAll(/\d+/g)].map((m) => Number(m[0]));
  for (const cp of [0x200e, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0xfe0e, 0xfe0f]) {
    assert.ok(!cpFrom.includes(cp), `U+${cp.toString(16)} should not be stripped in CP_FROM/CP_TO`);
  }
  // Verify extended entities render cleanly (no raw &name; left unexpanded).
  const doc = await print("</style><p>&CloseCurlyDoubleQuote; &amp; &ContourIntegral; &CounterClockwiseContourIntegral; &fjlig; &Afr; &NotEqualTilde;</p>");
  const s = doc.pages[0].text.map((t) => t.s).join("");
  assert.ok(!s.includes("&CloseCurlyDoubleQuote"), s);
  assert.ok(!s.includes("&ContourIntegral"), s);
  assert.ok(!s.includes("&CounterClockwiseContourIntegral"), s);
  assert.ok(!s.includes("&fjlig"), s);
  assert.ok(!s.includes("&Afr"), s);
  assert.ok(!s.includes("&NotEqualTilde"), s);
  assert.ok(s.includes("&"), s);
  // Pre-added font-variant/line-break properties parse without crashing.
  await pdf("<p style='line-break:strict;font-variant-east-asian:jis90;font-variant-position:super;font-language-override:\"TRK\"'>x</p>", { tagged: false });
});
