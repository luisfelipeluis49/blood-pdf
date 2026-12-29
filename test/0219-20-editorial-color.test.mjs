// End-to-end tests for Wave 4B-Core: 0.2.19 editorial typography, @counter-style, list-style-image,
// writing-mode logical properties, shape-outside, 0.2.20 color spaces & print CSS wiring, and tooltip veraPDF fix.
import assert from "node:assert/strict";
import { test } from "node:test";
import zlib from "node:zlib";
import { pdf } from "../js/mod.js";
import { objects, read } from "./read.mjs";

const raw = (bytes) => Buffer.from(bytes).toString("latin1");
const print = (html, opts = {}) => pdf(`<!doctype html>${html}`, { compress: false, tagged: false, printBackground: true, ...opts });

function contentOf(bytes, pageIdx = 0) {
  const objs = objects(bytes);
  const pages = objs.filter((o) => o && /\/Type\s*\/Page\b/.test(o.dict) && !/\/Type\s*\/Pages\b/.test(o.dict));
  const m = pages[pageIdx].dict.match(/\/Contents (\d+) 0 R/);
  return m ? raw(objs[Number(m[1])].data) : "";
}

function allText(bytes) {
  return objects(bytes).filter(Boolean).map((o) => o.dict + "\n" + (o.data ? raw(o.data) : "")).join("\n");
}

function fillRgb(content) {
  const m = content.match(/([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  const g = content.match(/([\d.]+)\s+g\b/);
  return g ? [Number(g[1]), Number(g[1]), Number(g[1])] : null;
}

function makePng(w, h, rgbaFn) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const rows = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    const off = y * (1 + w * 4);
    rows[off] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = rgbaFn(x, y);
      rows[off + 1 + x * 4] = r;
      rows[off + 2 + x * 4] = g;
      rows[off + 3 + x * 4] = b;
      rows[off + 4 + x * 4] = a;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const dotPng = makePng(12, 12, (x, y) => (x < 4 || x >= 8 || y < 4 || y >= 8 ? [220, 40, 40, 255] : [40, 140, 240, 255]));
const tinyPng = makePng(4, 4, () => [20, 180, 80, 255]);

// ── 0.2.19 Editorial Typography, Lists, Logical Props & Float Shapes ────────

test("text-underline-position: under & text-decoration-skip-ink: none", async () => {
  const autoB = await print('<p style="font:20px serif;text-decoration:underline">gypq</p>');
  const underB = await print('<p style="font:20px serif;text-decoration:underline;text-underline-position:under">gypq</p>');
  const noskipB = await print('<p style="font:20px serif;text-decoration:underline;text-decoration-skip-ink:none">gypq</p>');
  const rects = (c) => [...c.matchAll(/([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+re/g)].map((m) => m.slice(1).map(Number));
  const rAuto = rects(contentOf(autoB));
  const rUnder = rects(contentOf(underB));
  const rNoSkip = rects(contentOf(noskipB));
  assert.ok(rAuto.length > 1, "skip-ink auto splits underline around descenders");
  assert.equal(rNoSkip.length, 1, "skip-ink none keeps underline continuous");
  assert.ok(rUnder[0][1] < rAuto[0][1], `underline under (${rUnder[0][1]}) should sit lower than auto (${rAuto[0][1]})`);
});

test("text-indent hanging and each-line", async () => {
  const hang = read(await print('<div style="width:120px;font:12px sans-serif;text-indent:24px hanging">alpha beta gamma delta epsilon zeta</div>'));
  assert.ok(hang.pages[0].text.length >= 2);
  const ys = [...new Set(hang.pages[0].text.map((t) => Math.round(t.y)))];
  assert.ok(ys.length >= 2);
  const l0 = hang.pages[0].text.filter((t) => Math.round(t.y) === ys[0])[0];
  const l1 = hang.pages[0].text.filter((t) => Math.round(t.y) === ys[1])[0];
  assert.ok(l1.x > l0.x + 12, `hanging line 1 (${l1.x}) should indent past line 0 (${l0.x})`);

  const each = read(await print('<div style="width:300px;font:12px sans-serif;text-indent:24px each-line">first<br>second</div>'));
  assert.equal(each.pages[0].text.length, 2);
  assert.ok(Math.abs(each.pages[0].text[0].x - each.pages[0].text[1].x) < 1, "each-line re-indents after <br>");
});

test("text-emphasis style, color, position, and string", async () => {
  const plain = contentOf(await print('<p style="font:16px serif">abc</p>'));
  for (const style of ["filled dot", "open circle", "double-circle", "filled triangle", "sesame", "'*'"]) {
    const b = await print(`<p style="font:16px serif;text-emphasis:${style} red;text-emphasis-position:under">abc</p>`);
    const c = contentOf(b);
    assert.ok(c.length > plain.length, `expected emphasis marks drawn for ${style}`);
  }
});

test("hanging-punctuation first and allow-end", async () => {
  const base = read(await print('<div style="width:200px;font:14px serif">"Hello"</div>')).pages[0].text[0];
  const hang = read(await print('<div style="width:200px;font:14px serif;hanging-punctuation:first">"Hello"</div>')).pages[0].text[0];
  assert.ok(hang.x < base.x, `expected opening quote to hang left (${hang.x} < ${base.x})`);
  const bEnd = await print('<div style="width:200px;font:14px serif;hanging-punctuation:allow-end">word.</div>');
  assert.equal(read(bEnd).pages[0].text.map((t) => t.s).join(""), "word.");
});

test("text-box-trim / text-box-edge / text-box shorthand", async () => {
  const rectH = (b) => {
    const m = contentOf(b).match(/[\d.-]+\s+[\d.-]+\s+[\d.-]+\s+([\d.-]+)\s+re/);
    return m ? Number(m[1]) : 0;
  };
  const hNormal = rectH(await print('<div style="background:#eee;font:20px/2 serif">Ag</div>'));
  const hTrim = rectH(await print('<div style="background:#eee;font:20px/2 serif;text-box:trim-both cap alphabetic">Ag</div>'));
  assert.ok(hTrim > 0 && hTrim < hNormal, `trimmed height (${hTrim}) should be smaller than normal (${hNormal})`);
});

test("initial-letter scales first character into a drop cap", async () => {
  const p = read(await print('<p style="width:220px;font:12px/1.4 serif;initial-letter:3">Drop cap paragraph wraps several lines neatly.</p>')).pages[0];
  const first = p.text.find((t) => t.s.startsWith("D"));
  const rest = p.text.find((t) => !t.s.startsWith("D") && t.s.length > 0);
  assert.ok(first && rest);
  assert.ok(first.size > rest.size * 2, `drop cap size (${first.size}) should exceed body (${rest.size})`);
  assert.ok(rest.x > first.x, `following text (${rest.x}) should flow right of drop cap (${first.x})`);
});

test("font-size-adjust scales font size to match x-height aspect ratio", async () => {
  const sPlain = read(await print('<p style="font:20px monospace">abc</p>')).pages[0].text[0].size;
  const sAdj = read(await print('<p style="font:20px monospace;font-size-adjust:0.523">abc</p>')).pages[0].text[0].size;
  assert.ok(sAdj > sPlain * 1.15, `expected monospace adjusted upward (${sAdj} > ${sPlain})`);
});

test("margin-trim trims child margins at container edges", async () => {
  const pNorm = read(await print('<div style="border-top:1px solid #000"><p style="margin-top:30px">Hi</p></div>')).pages[0].text[0];
  const pTrim = read(await print('<div style="border-top:1px solid #000;margin-trim:block"><p style="margin-top:30px">Hi</p></div>')).pages[0].text[0];
  assert.ok(pTrim.y > pNorm.y + 15, `margin-trim should pull text up (${pTrim.y} > ${pNorm.y})`);
});

test("zoom scales box dimensions and font size", async () => {
  const p1 = read(await print('<div style="font:10px sans-serif">Zoom</div>')).pages[0].text[0];
  const p2 = read(await print('<div style="font:10px sans-serif;zoom:1.5">Zoom</div>')).pages[0].text[0];
  assert.ok(Math.abs(p2.size / p1.size - 1.5) < 0.05, `expected 1.5x zoom (${p2.size} vs ${p1.size})`);
});

test("shape-outside circle/ellipse/inset/polygon + shape-margin produce per-line bands", async () => {
  const b = await print(`
    <div style="width:260px;font:12px/1.2 sans-serif">
      <div style="float:left;width:100px;height:100px;shape-outside:circle(50% at 50% 50%);shape-margin:4px"></div>
      one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty
    </div>`);
  const xs = [...new Set(read(b).pages[0].text.map((t) => Math.round(t.x)))];
  assert.ok(xs.length >= 3, `expected curved circle() intrusion bands, got xs=${xs}`);
  for (const sh of ["ellipse(40% 50%)", "inset(10px 20px 10px 0)", "polygon(0 0, 100% 0, 0 100%)"]) {
    const bb = await print(`<div style="width:260px;font:12px sans-serif"><div style="float:left;width:80px;height:80px;shape-outside:${sh}"></div>hello world repeating words for shape layout test</div>`);
    assert.ok(read(bb).pages[0].text.length > 0, `shape-outside ${sh} renders`);
  }
});

test("@counter-style systems and list-style-image", async () => {
  const html = `<style>
    @counter-style cyc { system: cyclic; symbols: A B; prefix: "("; suffix: ") "; }
    @counter-style sym { system: symbolic; symbols: "*"; suffix: " "; }
    @counter-style alp { system: alphabetic; symbols: X Y; suffix: ". "; }
    @counter-style num { system: numeric; symbols: "0" "1"; pad: 3 "0"; suffix: " "; }
    @counter-style add { system: additive; additive-symbols: 5 V, 1 I; range: 1 10; fallback: lower-alpha; suffix: ". "; }
    .c { list-style-type: cyc; } .s { list-style-type: sym; } .a { list-style-type: alp; } .n { list-style-type: num; } .d { list-style-type: add; }
    .img { list-style-image: url(dot.png); }
  </style>
  <ol class=c><li>one</li><li>two</li><li>three</li></ol>
  <ol class=s><li>x</li><li>y</li></ol>
  <ol class=a><li>x</li><li>y</li><li>z</li></ol>
  <ol class=n><li>x</li><li>y</li><li>z</li></ol>
  <ol class=d><li>x</li><li value=6>y</li><li value=12>z</li></ol>
  <ul class=img><li>pic</li></ul>`;
  const b = await print(html, { assets: { "dot.png": dotPng } });
  const text = read(b).pages[0].text.map((t) => t.s).join(" ");
  assert.match(text, /\(A\)/);
  assert.match(text, /\(B\)/);
  assert.match(text, /\*\*/);
  assert.match(text, /XX\./);
  assert.match(text, /011/);
  assert.match(text, /VI\./);
  assert.match(text, /l\./);
  assert.ok(objects(b).some((o) => o && /\/Subtype\/Image/.test(o.dict)), "list-style-image embeds image XObject");
});

test("writing-mode logical properties remap dynamically in vertical modes", async () => {
  const rectWH = (b) => {
    const m = contentOf(b).match(/[\d.-]+\s+[\d.-]+\s+([\d.-]+)\s+([\d.-]+)\s+re/);
    return m ? [Number(m[1]), Number(m[2])] : [0, 0];
  };
  const [hw, hh] = rectWH(await print('<div style="background:#f00;inline-size:120px;block-size:40px"></div>'));
  const [vw, vh] = rectWH(await print('<div style="writing-mode:vertical-rl;background:#f00;inline-size:120px;block-size:40px"></div>'));
  assert.ok(hw > hh, `horizontal inline-size > block-size (${hw} vs ${hh})`);
  assert.ok(vh > vw, `vertical inline-size > block-size (${vw} vs ${vh})`);
});

test("input range/color/file emit zero warnings and distinct values never share a style", async () => {
  const warns = [];
  const b = await print(
    '<input type=range min=0 max=100 value=10><input type=range min=0 max=100 value=90><input type=color value=#ff0000><input type=color value=#0000ff><input type=file value=a.txt><input type=file value=b.txt>',
    { onWarning: (w) => warns.push(w) }
  );
  assert.deepEqual(warns, []);
  const c = contentOf(b);
  assert.match(c, /1 0 0 rg/, "red color swatch present");
  assert.match(c, /0 0 1 rg/, "blue color swatch present");
  assert.match(c, /a\.txt/);
  assert.match(c, /b\.txt/);
});

// ── 0.2.20 Color Spaces, Visual Effects & Commercial Print CSS Wiring ───────

test("true color(<space> ...) conversions differ from raw sRGB", async () => {
  const srgb = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color(srgb 1 0 0)"></div>')));
  const p3 = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color(display-p3 0.2 0.8 0.2)"></div>')));
  const rawEq = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color(srgb 0.2 0.8 0.2)"></div>')));
  const lin = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color(srgb-linear 0.5 0.5 0.5)"></div>')));
  const a98 = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color(a98-rgb 0.2 0.8 0.2)"></div>')));
  const pro = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color(prophoto-rgb 0.5 0.5 0.5)"></div>')));
  const rec = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color(rec2020 0.2 0.8 0.2)"></div>')));
  const d65 = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color(xyz-d65 0.2 0.3 0.4)"></div>')));
  const d50 = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color(xyz-d50 0.2 0.3 0.4)"></div>')));
  assert.deepEqual(srgb, [1, 0, 0]);
  assert.ok(lin[0] > 0.7 && lin[0] < 0.76, `linear 0.5 -> sRGB ~0.735, got ${lin}`);
  assert.notDeepEqual(p3, rawEq);
  assert.notDeepEqual(a98, rawEq);
  assert.notDeepEqual(rec, rawEq);
  assert.ok(pro[0] > 0.4);
  assert.notDeepEqual(d65, d50);
});

test("true color-mix() interpolation spaces and hue methods", async () => {
  const cSrgb = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color-mix(in srgb, red, blue)"></div>')));
  const cOklab = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color-mix(in oklab, red, blue)"></div>')));
  const cOklch = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color-mix(in oklch, red, blue)"></div>')));
  const cLonger = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color-mix(in oklch longer hue, red, blue)"></div>')));
  const cHsl = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color-mix(in hsl increasing hue, hsl(30 100% 50%), hsl(330 100% 50%))"></div>')));
  const cHslDec = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color-mix(in hsl decreasing hue, hsl(30 100% 50%), hsl(330 100% 50%))"></div>')));
  const cLab = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color-mix(in lab, red, lime)"></div>')));
  const cLin = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color-mix(in srgb-linear, red, lime)"></div>')));
  assert.notDeepEqual(cSrgb, cOklab);
  assert.notDeepEqual(cOklab, cOklch);
  assert.notDeepEqual(cOklch, cLonger);
  assert.notDeepEqual(cHsl, cHslDec);
  assert.ok(cLab && cLin);
});

test("true relative color syntax with channel identifiers and calc()", async () => {
  const cRgb = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:rgb(from #ff0000 0 calc(r * 0.5) 255)"></div>')));
  assert.ok(cRgb[0] === 0 && cRgb[1] > 0.45 && cRgb[1] < 0.55 && cRgb[2] === 1, `unexpected rgb relative color: ${cRgb}`);
  const cHsl = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:hsl(from red calc(h + 120) s l)"></div>')));
  assert.ok(cHsl[1] > 0.9 && cHsl[0] < 0.1, `expected green from red+120deg: ${cHsl}`);
  const cOklch = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:oklch(from red calc(l * 0.5) c h)"></div>')));
  assert.ok(cOklch[0] > 0.1 && cOklch[0] < 0.6);
  const cLab = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:lab(from white calc(l - 50) a b)"></div>')));
  assert.ok(cLab[0] > 0.3 && cLab[0] < 0.6);
  const cLch = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:lch(from red l c calc(h + 120))"></div>')));
  assert.ok(cLch[1] > cLch[0]);
  const cColor = fillRgb(contentOf(await print('<div style="width:40px;height:40px;background:color(from red srgb 0 r 0)"></div>')));
  assert.deepEqual(cColor, [0, 1, 0]);
});

test("device-cmyk(), -blood-overprint, and -blood-spot emit real PDF operators", async () => {
  const b = await print('<div style="width:60px;height:40px;background:device-cmyk(0 0.8 0.6 0.1);-blood-overprint:true"></div><p style="-blood-spot:\'Pantone 185\' 0 0.91 0.76 0 0.8">Spot</p>');
  const full = allText(b);
  assert.match(full, /0\s+0?\.8\s+0?\.6\s+0?\.1\s+k/);
  assert.match(full, /\/OP true\s+\/op true/);
  assert.match(full, /\/Separation\/Pantone#20185\/DeviceCMYK/);
  assert.match(full, /\/CS0 cs 0?\.8 scn/);
});

test("@page bleed & marks emit BleedBox/TrimBox and crop/cross marks", async () => {
  const b = await print('<style>@page{size:200pt 200pt;margin:20pt;bleed:9pt;marks:crop cross}</style><p>Print</p>');
  const full = allText(b);
  assert.match(full, /\/BleedBox\[/);
  assert.match(full, /\/TrimBox\[/);
  assert.match(full, /\/CropBox\[/);
  assert.match(full, /0\.25 w 0 0 0 1 K/);
});

test("image-rendering pixelated/crisp-edges emits /Interpolate false", async () => {
  const b = await print('<img src="t.png" style="width:40px;height:40px;image-rendering:pixelated">', { assets: { "t.png": tinyPng } });
  assert.match(allText(b), /\/Interpolate false/);
});

test("background-blend-mode and isolation: isolate", async () => {
  const b = await print('<div style="width:60px;height:60px;background:red,url(t.png);background-blend-mode:multiply;isolation:isolate"><p>iso</p></div>', { assets: { "t.png": tinyPng } });
  const full = allText(b);
  assert.match(full, /\/BM\/Multiply/);
  assert.match(full, /\/Group<<\/S\/Transparency\/CS\/DeviceRGB\/I true>>/);
});

test("mask-image url(#svg-mask), mask-mode, and mask-composite", async () => {
  const html = `<svg width="0" height="0"><defs><mask id="m1"><rect width="60" height="60" fill="white"/></mask></defs></svg>
    <div style="width:60px;height:60px;background:red;mask-image:url(#m1);mask-mode:alpha;mask-composite:subtract"></div>
    <div style="width:60px;height:60px;background:blue;mask-image:url(#m1);mask-mode:luminance"></div>`;
  const full = allText(await print(html));
  assert.match(full, /\/SMask<<\/S\/Alpha/);
  assert.match(full, /\/SMask<<\/S\/Luminosity/);
  assert.match(full, /\/TR<<\/FunctionType 2/);
  // Regression from fuzzing: `background: url(#g)` must not index `e.images` with hash.
  await print('<i style=background:url(#g)>"');
});

test("border-image 9-slice renders corners/edges and fill", async () => {
  const b = await print('<div style="width:80px;height:60px;border:12px solid transparent;border-image:url(b.png) 4 fill / 12px / 2px round">hi</div>', { assets: { "b.png": dotPng } });
  const c = contentOf(b);
  const draws = (c.match(/\/I\d+ Do/g) || []).length;
  assert.ok(draws >= 9, `expected at least 9 slice draws for border-image fill, got ${draws}`);
});

test("clip-path: shape(...) emits path clip commands", async () => {
  const b = await print('<div style="width:100px;height:80px;background:teal;clip-path:shape(from 0 0, line to 100% 0, curve to 50% 100% with 100% 50% 75% 100%, arc to 0 50% of 40px, close)"></div>');
  const c = contentOf(b);
  assert.match(c, /\bm\s+[\d.\s-]+l\s+[\d.\s-]+c\s+[\d.\s-]+c\s+h\s+W\s+n/);
});

// ── veraPDF 1.30.4 tooltip fix ──────────────────────────────────────────────

test("tagged tooltip annotation emits /AP << /N Form >> and wraps in <Annot> with /Alt and OBJR", async () => {
  const b = await pdf('<!doctype html><p title="Hello tip">Body</p>', { compress: false, tagged: true });
  const objs = objects(b);
  const full = allText(b);
  const tip = objs.find((o) => o && /\/Subtype\/Text/.test(o.dict));
  assert.ok(tip, "expected /Subtype/Text tooltip annotation");
  const apMatch = tip.dict.match(/\/AP<<\/N (\d+) 0 R>>/);
  assert.ok(apMatch, `tooltip missing /AP<</N ...>>: ${tip.dict}`);
  const apObj = objs[Number(apMatch[1])];
  assert.match(apObj.dict, /\/Subtype\/Form/);
  assert.match(apObj.dict, /\/BBox\[0 0 1 1\]/);
  const annotElem = objs.find((o) => o && /\/S\/Annot\b/.test(o.dict));
  assert.ok(annotElem, `expected <Annot> struct element wrapping tooltip; got:\n${full}`);
  assert.match(annotElem.dict, /\/Alt<FEFF00480065006C006C006F0020007400690070>/);
  assert.match(annotElem.dict, /\/K<<\/Type\/OBJR\/Obj \d+ 0 R\/Pg \d+ 0 R>>/);
  const spMatch = tip.dict.match(/\/StructParent (\d+)/);
  assert.ok(spMatch);
  const ptree = objs.find((o) => o && /\/Nums\[/.test(o.dict));
  const annotIdx = objs.indexOf(annotElem);
  assert.match(ptree.dict, new RegExp(`\\b${spMatch[1]}\\s+${annotIdx} 0 R`));
});
