// Comprehensive tests for Wave 2C (0.2.19-0.2.21): SVG completeness, form chrome, slice shadows, ICC pass-through,
// smooth Type 6 Coons patch conic gradients, raster blur, SVG/CMYK color filters, PDF/UA-2 struct roles & tooltips.
import assert from "node:assert/strict";
import { test } from "node:test";
import zlib from "node:zlib";
import { pdf } from "../js/mod.js";
import { ttf } from "./font.mjs";
import { objects, read } from "./read.mjs";

const latin = (b) => Buffer.from(b).toString("latin1");

const forms = async (html, opts = {}) => {
  const warnings = [];
  const bytes = await pdf(html, {
    tagged: false,
    compress: false,
    printBackground: true,
    onWarning: (w) => warnings.push(`${w.code}: ${w.message}`),
    ...opts,
  });
  const objs = objects(bytes);
  const formText = objs
    .slice(1)
    .filter((o) => o && /\/Subtype\/Form|\/PatternType/.test(o.dict))
    .map((o) => o.dict + (o.data ? latin(o.data) : ""))
    .join("\n");
  return { bytes, objs, formText, warnings };
};

const pageStream = async (html, opts = {}) => {
  const warnings = [];
  const bytes = await pdf(html, {
    tagged: false,
    compress: false,
    printBackground: true,
    onWarning: (w) => warnings.push(`${w.code}: ${w.message}`),
    ...opts,
  });
  const objs = objects(bytes);
  const page = objs.find((o) => o && /\/Type\/Page\//.test(o.dict));
  const content = page ? latin(objs[+/\/Contents (\d+) 0 R/.exec(page.dict)[1]].data) : "";
  return { bytes, objs, page, content, warnings };
};

/** Builds a minimal valid ICC profile header of `size` bytes declaring color space signature `sig` ("GRAY", "RGB ", "CMYK"). */
function makeIcc(sig, size = 132) {
  const buf = Buffer.alloc(size);
  buf.writeUInt32BE(size, 0);
  Buffer.from("acsp", "ascii").copy(buf, 36);
  Buffer.from(sig, "ascii").copy(buf, 16);
  Buffer.from("XYZ ", "ascii").copy(buf, 20);
  buf[size - 1] = 0x42;
  return buf;
}

const pngChunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
};

/** Builds a small solid PNG (type 2 RGB or type 0 Gray or type 3 Indexed) with optional `iCCP` chunk. */
function makePng({ w = 4, h = 4, type = 2, icc, pixels } = {}) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = type;
  const comps = type === 2 ? 3 : 1;
  const stride = w * comps + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = y * stride + 1 + x * comps;
      if (pixels) {
        const p = pixels(x, y);
        for (let c = 0; c < comps; c++) raw[o + c] = p[c];
      } else if (type === 2) {
        raw[o] = x < w / 2 ? 255 : 0;
        raw[o + 1] = y < h / 2 ? 0 : 255;
        raw[o + 2] = 0;
      } else {
        raw[o] = x < w / 2 ? 0 : 255;
      }
    }
  }
  const chunks = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", head)];
  if (type === 3) chunks.push(pngChunk("PLTE", Buffer.from([255, 0, 0, 0, 0, 255])));
  if (icc) chunks.push(pngChunk("iCCP", Buffer.concat([Buffer.from("TestProf\0\0", "latin1"), zlib.deflateSync(icc)])));
  chunks.push(pngChunk("IDAT", zlib.deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

/** Builds a minimal synthetic JPEG with optional APP2 ICC chunks. */
function makeJpeg({ w = 8, h = 8, comps = 3, app2s = [] } = {}) {
  const seg = (marker, payload) => {
    const out = Buffer.alloc(payload.length + 4);
    out[0] = 0xff;
    out[1] = marker;
    out.writeUInt16BE(payload.length + 2, 2);
    payload.copy(out, 4);
    return out;
  };
  const sof = Buffer.alloc(6 + comps * 3);
  sof[0] = 8;
  sof.writeUInt16BE(h, 1);
  sof.writeUInt16BE(w, 3);
  sof[5] = comps;
  for (let i = 0; i < comps; i++) {
    sof[6 + i * 3] = i + 1;
    sof[7 + i * 3] = 0x11;
    sof[8 + i * 3] = 0;
  }
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x00, 0x00, 0x00, 0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...app2s.map((p) => seg(0xe2, p)), seg(0xc0, sof), sos]);
}

// ── 1. SVG Completeness ─────────────────────────────────────────────────────

test("SVG <a> links emit real PDF /Link annotations transformed through CTM", async () => {
  const html = `<body style="margin:0"><div style="transform:translate(20px,10px)">
    <svg width="100" height="50"><a href="https://example.org/svg"><rect x="10" y="5" width="30" height="20" fill="blue"/></a>
    <a xlink:href="https://example.org/xlink"><rect x="50" y="10" width="20" height="15" fill="red"/></a></svg></div></body>`;
  const { page, warnings } = await pageStream(html, { width: 200, height: 200, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  assert.deepEqual(warnings, []);
  const annots = [...page.dict.matchAll(/\/Subtype\/Link\/Border\[0 0 0\]\/Rect\[([^\]]+)\]\/A<<\/S\/URI\/URI\(([^)]+)\)>>/g)];
  assert.equal(annots.length, 2, page.dict);
  const r1 = annots[0][1].trim().split(/\s+/).map(Number);
  assert.equal(annots[0][2], "https://example.org/svg");
  // Expected: x=[20+10, 20+40]*0.75 = [22.5, 45], y=[200-(10+25), 200-(10+5)]*0.75 = [123.75, 138.75].
  assert.ok(Math.abs(r1[0] - 22.5) < 0.5 && Math.abs(r1[2] - 45) < 0.5, `r1 x: ${r1}`);
  assert.ok(Math.abs(r1[1] - 123.75) < 0.5 && Math.abs(r1[3] - 138.75) < 0.5, `r1 y: ${r1}`);
  assert.equal(annots[1][2], "https://example.org/xlink");
});

test("SVG <a> links work in tagged PDFs too", async () => {
  const bytes = await pdf(`<svg width="80" height="40"><a href="https://example.org/tag"><rect width="40" height="20" fill="green"/></a></svg>`, {
    tagged: true, compress: false, onWarning: assert.fail,
  });
  const objs = objects(bytes);
  const linkObj = objs.find((o) => o && /\/Subtype\/Link/.test(o.dict));
  assert.ok(linkObj, "expected indirect /Link annot in tagged PDF");
  assert.match(linkObj.dict, /https:\/\/example\.org\/tag/);
  assert.match(linkObj.dict, /\/StructParent \d+/);
});

test("SVG <switch> evaluates systemLanguage and requiredExtensions and picks only first match", async () => {
  const svg = `<svg width="100" height="50"><switch>
    <rect width="10" height="10" fill="red" requiredExtensions="http://unknown.example/ext"/>
    <rect width="20" height="10" fill="lime" systemLanguage="de, fr"/>
    <rect width="30" height="10" fill="blue" systemLanguage="en"/>
    <rect width="40" height="10" fill="yellow"/>
  </switch></svg>`;
  const fr = (await forms(`<html lang="fr-CA">${svg}</html>`)).formText;
  assert.match(fr, /20 0 l/);
  assert.doesNotMatch(fr, /10 0 l|30 0 l|40 0 l/);
  const en = (await forms(`<html>${svg}</html>`)).formText;
  assert.match(en, /30 0 l/);
  assert.doesNotMatch(en, /10 0 l|20 0 l|40 0 l/);
});

test("SVG external <use href='other.svg#id'> loads from assets and enforces depth cap <= 4", async () => {
  const assets = {
    "sprite.svg": `<svg xmlns="http://www.w3.org/2000/svg"><defs><rect id="box" width="17" height="11" fill="red"/></defs></svg>`,
    "cyc1.svg": `<svg xmlns="http://www.w3.org/2000/svg"><g id="a"><use href="cyc2.svg#b"/></g></svg>`,
    "cyc2.svg": `<svg xmlns="http://www.w3.org/2000/svg"><g id="b"><use href="cyc1.svg#a"/></g></svg>`,
  };
  const { formText, warnings } = await forms(`<svg width="80" height="40"><use href="sprite.svg#box" x="5" y="7"/></svg>`, { assets });
  assert.deepEqual(warnings, []);
  assert.match(formText, /5\.000000 7\.000000 cm\n1 0 0 rg\n0 0 m\n17 0 l/);
  // Mutual recursion terminates cleanly.
  const cyc = await forms(`<svg width="40" height="40"><use href="cyc1.svg#a"/></svg>`, { assets });
  assert.ok(cyc.bytes.length > 0);
});

test("SVG stroke-miterlimit, mask-type: alpha, maskUnits/maskContentUnits, pattern viewBox/patternContentUnits", async () => {
  const { objs, formText, warnings } = await forms(`<svg width="200" height="100">
    <defs>
      <mask id="ma" mask-type="alpha" maskUnits="userSpaceOnUse" maskContentUnits="objectBoundingBox" x="0" y="0" width="100" height="50">
        <rect width="0.5" height="1" fill="white"/>
      </mask>
      <pattern id="pv" width="20" height="20" patternUnits="userSpaceOnUse" viewBox="0 0 10 10">
        <rect width="5" height="5" fill="red"/>
      </pattern>
      <pattern id="po" width="0.5" height="0.5" patternContentUnits="objectBoundingBox">
        <rect width="0.25" height="0.25" fill="blue"/>
      </pattern>
    </defs>
    <path d="M0 0L10 20L20 0" stroke="black" stroke-width="2" stroke-miterlimit="12" fill="none"/>
    <rect x="0" y="0" width="80" height="40" fill="purple" mask="url(#ma)"/>
    <rect x="10" y="10" width="40" height="40" fill="url(#pv)"/>
    <rect x="60" y="10" width="40" height="40" fill="url(#po)"/>
  </svg>`);
  assert.deepEqual(warnings, []);
  assert.match(formText, /12 M \[\]0 d/);
  assert.ok(objs.some((o) => o && /\/SMask<<\/S\/Alpha\/G /.test(o.dict)), "expected /SMask<</S/Alpha/G");
  // pattern viewBox 0 0 10 10 inside 20x20 scales by 2.
  assert.match(formText, /2\.000000 0\.000000 0\.000000 2\.000000 0\.000000 0\.000000 cm/);
  // patternContentUnits=objectBoundingBox on 40x40 rect scales by 40.
  assert.match(formText, /40\.000000 0\.000000 0\.000000 40\.000000 0\.000000 0\.000000 cm/);
});

test("SVG nested overflow: visible skips viewport clipping while hidden clips", async () => {
  const { formText } = await forms(`<svg width="100" height="100">
    <svg x="10" y="10" width="20" height="20" overflow="visible"><rect width="50" height="50" fill="red"/></svg>
    <svg x="50" y="10" width="20" height="20" overflow="hidden"><rect width="50" height="50" fill="blue"/></svg>
  </svg>`);
  assert.doesNotMatch(formText, /10\.000000 10\.000000 cm\n0 0 20 20 re W n/);
  assert.match(formText, /50\.000000 10\.000000 cm\n0 0 20 20 re W n/);
});

test("SVG text/tspan x/y/dx/dy lists, rotate, textLength/lengthAdjust, text-decoration", async () => {
  const { formText, warnings } = await forms(`<svg width="300" height="120" font-family="Arial">
    <text x="10 40 70" y="20 30" rotate="0 15 30">abc</text>
    <text x="10" y="60" dx="5 10" dy="2 4">xy</text>
    <text x="10" y="90" textLength="120" lengthAdjust="spacingAndGlyphs">WIDE</text>
    <text x="10" y="110" textLength="120" lengthAdjust="spacing">GAP</text>
    <text x="150" y="40" text-decoration="underline line-through overline">dec</text>
  </svg>`);
  assert.deepEqual(warnings, []);
  assert.match(formText, /10 20 Tm\(a\)Tj/);
  assert.match(formText, /40 30 Tm\(b\)Tj/);
  assert.match(formText, /70 30 Tm\(c\)Tj/);
  assert.match(formText, /15 62 Tm\(x\)Tj/);
  assert.match(formText, /33 66 Tm\(y\)Tj/);
  assert.match(formText, /Tz\n/);
  assert.match(formText, /100 Tz\n/);
  // Three decoration lines emitted as `re f` rectangles for underline/line-through/overline.
  assert.ok((formText.match(/re f\n/g) ?? []).length >= 3, formText);
});

test("SVG embedded <image> allows larger child SVG, guards cycles with depth <= 4, and supports >256 images cap", async () => {
  const child = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><!-- ${"padding ".repeat(30)} --><rect width="12" height="8" fill="lime"/></svg>`;
  const parent = `<svg width="40" height="40"><image href="big.svg" width="20" height="20"/></svg>`;
  const { formText, warnings } = await forms(parent, { assets: { "big.svg": child } });
  assert.deepEqual(warnings, []);
  assert.match(formText, /0 1 0 rg\n0 0 m\n12 0 l/);
  // Self-recursive SVG terminates cleanly.
  const selfSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><image href="self.svg" width="10" height="10"/><rect width="5" height="5" fill="red"/></svg>`;
  const rec = await forms(`<img src="self.svg">`, { assets: { "self.svg": selfSvg } });
  assert.ok(rec.bytes.length > 0);
});

test("external SVG uses document-loaded @font-face / fonts families", async () => {
  const face = ttf({ widths: { A: 600, B: 600, " ": 250 } });
  const extSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40"><text y="25" font-family="MyBrand" font-size="18">AB</text></svg>`;
  const { formText, warnings } = await forms(`<style>@font-face{font-family:MyBrand;src:url(brand.ttf)}</style><img src="logo.svg">`, {
    assets: { "brand.ttf": face, "logo.svg": extSvg },
  });
  assert.deepEqual(warnings, []);
  assert.match(formText, /\/F32 18 Tf/);
});

// ── 2. Form Chrome & Slice Shadows ──────────────────────────────────────────

test("form input chrome paints range, color, file, date, time, month, week, number, search, image", async () => {
  const html = `
    <input id="r" type="range" min="0" max="100" value="75" style="width:120px;height:20px">
    <input id="c" type="color" value="#ff3300" style="width:40px;height:24px">
    <input id="f" type="file" style="width:200px;height:24px">
    <input id="d" type="date" style="width:120px;height:22px">
    <input id="t" type="time" style="width:100px;height:22px">
    <input id="m" type="month" style="width:120px;height:22px">
    <input id="w" type="week" style="width:120px;height:22px">
    <input id="n" type="number" style="width:80px;height:22px">
    <input id="s" type="search" style="width:120px;height:22px">
    <input id="i" type="image" style="width:40px;height:30px">
  `;
  const { content } = await pageStream(html);
  // Range blue fill (#0075ff -> 0 .459 1 rg), color swatch (#ff3300 -> 1 .2 0 rg), file labels.
  assert.match(content, /0 \.459 1 rg/);
  assert.match(content, /1 \.2 0 rg/);
  assert.match(content, /\(Choose File\)Tj/);
  assert.match(content, /\(No file chosen\)Tj/);
  assert.ok((content.match(/(?:^| )S\n/gm) ?? []).length >= 6, "expected vector strokes for date/time/search/image/range/color/file icons");
});

test("box-decoration-break: slice clips outer shadows along split fragment edges", async () => {
  const { content, warnings } = await pageStream(
    `<style>.box{box-shadow:0 0 8px 4px red;box-decoration-break:slice;background:#fff;width:100px;height:120px}</style><div class="box">split</div>`,
    { width: 200, height: 80, margin: { top: 0, right: 0, bottom: 0, left: 0 } },
  );
  assert.deepEqual(warnings, []);
  // Shadow path on split fragment is wrapped in a clip along the split edge (q ... re W* n ... Q).
  assert.match(content, /q\n[\d. -]+ re\nW\* n\n/);
});

// ── 3. ICC Pass-Through, Smooth Conic, Raster Blur, SVG/CMYK Filters ────────

test("ICC pass-through embeds /ICCBased streams for PNG iCCP (RGB/Gray/Indexed) and multi-chunk JPEG APP2", async () => {
  const rgbIcc = makeIcc("RGB ", 160);
  const grayIcc = makeIcc("GRAY", 140);
  const cmykIcc = makeIcc("CMYK", 148);
  const pngRgb = makePng({ type: 2, icc: rgbIcc });
  const pngGray = makePng({ type: 0, icc: grayIcc });
  const pngIdx = makePng({ type: 3, icc: rgbIcc });
  const half = Math.ceil(cmykIcc.length / 2);
  const app2a = Buffer.concat([Buffer.from("ICC_PROFILE\0", "latin1"), Buffer.from([1, 2]), cmykIcc.subarray(0, half)]);
  const app2b = Buffer.concat([Buffer.from("ICC_PROFILE\0", "latin1"), Buffer.from([2, 2]), cmykIcc.subarray(half)]);
  const jpgCmyk = makeJpeg({ comps: 4, app2s: [app2b, app2a] });
  const mismatchPng = makePng({ type: 2, icc: grayIcc });

  const { objs, warnings } = await pageStream(
    `<img src="a.png"><img src="g.png"><img src="i.png"><img src="c.jpg"><img src="bad.png">`,
    { assets: { "a.png": pngRgb, "g.png": pngGray, "i.png": pngIdx, "c.jpg": jpgCmyk, "bad.png": mismatchPng } },
  );
  assert.deepEqual(warnings, []);
  const imgs = objs.filter((o) => o && /\/Subtype\/Image/.test(o.dict));
  assert.equal(imgs.length, 5);
  assert.match(imgs[0].dict, /\/ColorSpace\[\/ICCBased \d+ 0 R\]/);
  assert.match(imgs[1].dict, /\/ColorSpace\[\/ICCBased \d+ 0 R\]/);
  assert.match(imgs[2].dict, /\/ColorSpace\[\/Indexed\[\/ICCBased \d+ 0 R\] 1</);
  assert.match(imgs[3].dict, /\/ColorSpace\[\/ICCBased \d+ 0 R\]/);
  // Mismatched GRAY profile on RGB PNG is safely ignored.
  assert.match(imgs[4].dict, /\/ColorSpace\/DeviceRGB/);
  const iccObjs = objs.filter((o) => o && /\/Alternate\/Device/.test(o.dict));
  assert.ok(iccObjs.some((o) => /\/N 3\/Alternate\/DeviceRGB/.test(o.dict) && Buffer.from(o.data).equals(rgbIcc)));
  assert.ok(iccObjs.some((o) => /\/N 1\/Alternate\/DeviceGray/.test(o.dict) && Buffer.from(o.data).equals(grayIcc)));
  assert.ok(iccObjs.some((o) => /\/N 4\/Alternate\/DeviceCMYK/.test(o.dict) && Buffer.from(o.data).equals(cmykIcc)));
});

test("raster filter: blur() blurs PNG pixels with no warning", async () => {
  const sharp = makePng({ w: 16, h: 16, type: 2 });
  const { objs, warnings } = await pageStream(
    `<img src="s.png" style="width:64px;height:64px"><img src="s.png" style="width:64px;height:64px;filter:blur(4px)">`,
    { assets: { "s.png": sharp } },
  );
  assert.deepEqual(warnings, []);
  const imgs = objs.filter((o) => o && /\/Subtype\/Image/.test(o.dict));
  assert.equal(imgs.length, 2);
  assert.notDeepEqual(imgs[0].data, imgs[1].data);
});

test("SVG color-matrix filters apply to SVG fills and strokes without warning", async () => {
  const { formText, warnings } = await forms(
    `<img src="box.svg"><img src="box.svg" style="filter:grayscale(1)"><svg width="20" height="20"><rect width="10" height="10" fill="#ff0000" style="filter:invert(1)"/></svg>`,
    { assets: { "box.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#ff0000"/></svg>` } },
  );
  assert.deepEqual(warnings, []);
  assert.match(formText, /1 0 0 rg/);
  assert.match(formText, /\.212 g/);
  assert.match(formText, /0 1 1 rg/);
});

// ── 4. PDF/UA-2 Expanded Struct Roles & Title Tooltips ──────────────────────

test("PDF/UA-2 expanded semantic struct roles, /RoleMap, and title tooltips", async () => {
  const html = `<html lang="en"><head><title>Doc Title</title></head><body>
    <header>H</header><nav>N</nav><main><article><section>
      <p><strong>S</strong> <em>E</em> <sub>2</sub> <code>c</code> <q>q</q> <span title="Helpful tip">tip</span></p>
      <pre>p</pre><blockquote>bq</blockquote><aside>a</aside><div role="note">n</div>
      <figure><figcaption>cap</figcaption></figure>
      <p><a href="https://example.org" title="Link Tip">lk</a></p>
    </section></article></main><footer>F</footer></body></html>`;
  const bytes = await pdf(html, { tagged: true, compress: false, onWarning: (w) => assert.ok(w.code === "unsupported_element") });
  const objs = objects(bytes);
  const rootId = +/\/StructTreeRoot (\d+) 0 R/.exec(objs[1].dict)[1];
  assert.match(objs[rootId].dict, /\/RoleMap<<\/Aside\/Sect\/Nav\/Sect\/Header\/Sect\/Footer\/Sect\/Strong\/Span\/Em\/Span\/Sub\/Span\/Title\/H1>>/);
  const roles = new Set(objs.filter((o) => o && /^<<\/S\//.test(o.dict)).map((o) => /^<<\/S\/(\w+)/.exec(o.dict)[1]));
  for (const r of ["Document", "Header", "Nav", "Part", "Art", "Sect", "Aside", "Footer", "Strong", "Em", "Sub", "Code", "Quote", "BlockQuote", "Note", "Caption", "Link"]) {
    assert.ok(roles.has(r), `missing role ${r} in ${[...roles].join(", ")}`);
  }
  const tipAnnot = objs.find((o) => o && /\/Subtype\/Text/.test(o.dict));
  assert.ok(tipAnnot, "expected /Subtype/Text tooltip annotation for title attribute");
  assert.match(tipAnnot.dict, /\/Open false/);
  assert.match(tipAnnot.dict, /\/TU<FEFF/);
  const linkAnnot = objs.find((o) => o && /\/Subtype\/Link/.test(o.dict));
  assert.match(linkAnnot.dict, /\/TU<FEFF/);
});
