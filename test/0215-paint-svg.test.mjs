// Regression tests for 0.2.15 painting, image, SVG, URI, and tagging correctness fixes.
import assert from "node:assert/strict";
import { test } from "node:test";
import zlib from "node:zlib";
import { pdf } from "../js/mod.js";
import { gpos, gsub, shaping, ttf } from "./font.mjs";
import { objects } from "./read.mjs";

const latin = (b) => Buffer.from(b).toString("latin1");

const forms = async (html, opts = {}) =>
  objects(await pdf(html, { tagged: false, compress: false, ...opts }))
    .slice(1)
    .filter((o) => /\/Subtype\/Form|\/PatternType/.test(o.dict))
    .map((o) => o.dict + (o.data ? latin(o.data) : ""))
    .join("\n");

/** Builds a minimal synthetic JPEG with optional APP segments and a chosen SOF marker byte. */
function makeJpeg({ sof = 0xc0, w = 16, h = 8, comps = 4, apps = [] } = {}) {
  const seg = (marker, payload) => {
    const out = Buffer.alloc(payload.length + 4);
    out[0] = 0xff;
    out[1] = marker;
    out.writeUInt16BE(payload.length + 2, 2);
    payload.copy(out, 4);
    return out;
  };
  const sofPayload = Buffer.alloc(6 + comps * 3);
  sofPayload[0] = 8;
  sofPayload.writeUInt16BE(h, 1);
  sofPayload.writeUInt16BE(w, 3);
  sofPayload[5] = comps;
  for (let i = 0; i < comps; i++) {
    sofPayload[6 + i * 3] = i + 1;
    sofPayload[7 + i * 3] = 0x11;
    sofPayload[8 + i * 3] = 0;
  }
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x00, 0x00, 0x00, 0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...apps, seg(sof, sofPayload), sos]);
}

function app14(sig, transform) {
  const payload = Buffer.alloc(12);
  Buffer.from(sig, "ascii").copy(payload, 0);
  payload[11] = transform;
  const out = Buffer.alloc(payload.length + 4);
  out[0] = 0xff;
  out[1] = 0xee;
  out.writeUInt16BE(payload.length + 2, 2);
  payload.copy(out, 4);
  return out;
}

function app1Exif({ header = "Exif\0\0", le = true, tiffMagic, type = 3, count = 1, value = 6 } = {}) {
  const tiff = Buffer.alloc(22);
  if (tiffMagic) {
    Buffer.from(tiffMagic).copy(tiff, 0);
  } else {
    Buffer.from(le ? [0x49, 0x49, 0x2a, 0x00] : [0x4d, 0x4d, 0x00, 0x2a]).copy(tiff, 0);
  }
  const w16 = (off, v) => (le ? tiff.writeUInt16LE(v, off) : tiff.writeUInt16BE(v, off));
  const w32 = (off, v) => (le ? tiff.writeUInt32LE(v, off) : tiff.writeUInt32BE(v, off));
  w32(4, 8);
  w16(8, 1);
  w16(10, 0x112);
  w16(12, type);
  w32(14, count);
  w16(18, value);
  const payload = Buffer.concat([Buffer.from(header, "latin1"), tiff]);
  const out = Buffer.alloc(payload.length + 4);
  out[0] = 0xff;
  out[1] = 0xe1;
  out.writeUInt16BE(payload.length + 2, 2);
  payload.copy(out, 4);
  return out;
}

const imgDict = async (data, opts = {}) => {
  const warnings = [];
  const bytes = await pdf(`<img src="a.jpg">`, {
    tagged: false,
    compress: false,
    assets: { "a.jpg": data },
    onWarning: (w) => warnings.push(w.code),
    ...opts,
  });
  const objs = objects(bytes);
  const img = objs.find((o) => o && /\/Subtype\/Image/.test(o.dict));
  const page = objs.find((o) => o && /\/Type\/Page\//.test(o.dict));
  const content = page ? latin(objs[+/\/Contents (\d+) 0 R/.exec(page.dict)[1]].data) : "";
  return { warnings, dict: img?.dict ?? "", content };
};

test("JPEG APP14 only inverts 4-component Adobe CMYK (0) and YCCK (2)", async () => {
  const cases = [
    ["non-Adobe CMYK (no APP14)", makeJpeg({ comps: 4 }), false],
    ["non-Adobe APP14 signature", makeJpeg({ comps: 4, apps: [app14("Other", 0)] }), false],
    ["Adobe APP14 transform 1 (YCbCr)", makeJpeg({ comps: 4, apps: [app14("Adobe", 1)] }), false],
    ["Adobe APP14 transform 0 (CMYK)", makeJpeg({ comps: 4, apps: [app14("Adobe", 0)] }), true],
    ["Adobe APP14 transform 2 (YCCK)", makeJpeg({ comps: 4, apps: [app14("Adobe", 2)] }), true],
  ];
  for (const [label, data, shouldInvert] of cases) {
    const { warnings, dict } = await imgDict(data);
    assert.deepEqual(warnings, [], label);
    assert.match(dict, /\/ColorSpace\/DeviceCMYK/, label);
    assert.equal(dict.includes("/Decode[1 0 1 0 1 0 1 0]"), shouldInvert, label);
  }
});

test("JPEG rejects lossless, arithmetic-coded, and differential SOF markers", async () => {
  for (const sof of [0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]) {
    const { warnings, dict } = await imgDict(makeJpeg({ sof, comps: 3 }));
    assert.deepEqual(warnings, ["bad_image"], `SOF 0x${sof.toString(16)}`);
    assert.equal(dict, "", `SOF 0x${sof.toString(16)} should not embed`);
  }
  for (const sof of [0xc0, 0xc1, 0xc2]) {
    const { warnings, dict } = await imgDict(makeJpeg({ sof, comps: 3 }));
    assert.deepEqual(warnings, [], `SOF 0x${sof.toString(16)}`);
    assert.match(dict, /\/Filter\/DCTDecode/, `SOF 0x${sof.toString(16)}`);
  }
});

test("JPEG enforces Exif\\0\\0 header, TIFF magic, and SHORT[1] orientation validation", async () => {
  // Stored /Width /Height stay raw (16x8); EXIF orientation 6/8 rotates via the page cm matrix (0 +/-h +/-w 0).
  const validLe = await imgDict(makeJpeg({ comps: 3, w: 16, h: 8, apps: [app1Exif({ le: true, value: 6 })] }));
  assert.match(validLe.dict, /\/Width 16\b.*\/Height 8\b/);
  assert.match(validLe.content, /0\.000000 -256\.000000 128\.000000 0\.000000 [^ ]+ [^ ]+ cm\/I0 Do/);

  const validBe = await imgDict(makeJpeg({ comps: 3, w: 16, h: 8, apps: [app1Exif({ le: false, value: 8 })] }));
  assert.match(validBe.dict, /\/Width 16\b.*\/Height 8\b/);
  assert.match(validBe.content, /0\.000000 256\.000000 -128\.000000 0\.000000 [^ ]+ [^ ]+ cm\/I0 Do/);

  for (const [label, app] of [
    ["Exif without NULs", app1Exif({ header: "ExifXY", value: 6 })],
    ["bad TIFF magic", app1Exif({ tiffMagic: [0x49, 0x58, 0x2a, 0x00], value: 6 })],
    ["wrong IFD type (LONG)", app1Exif({ type: 4, value: 6 })],
    ["wrong IFD count (2)", app1Exif({ count: 2, value: 6 })],
    ["high byte nonzero in SHORT", app1Exif({ value: 0x0106 })],
  ]) {
    const { warnings, dict, content } = await imgDict(makeJpeg({ comps: 3, w: 16, h: 8, apps: [app] }));
    assert.deepEqual(warnings, [], label);
    assert.match(dict, /\/Width 16\b.*\/Height 8\b/, label);
    assert.match(content, /256\.000000 0\.000000 0\.000000 128\.000000 [^ ]+ [^ ]+ cm\/I0 Do/, label);
  }
});

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
}

function png16(type, pixels, trnsWords) {
  const comps = type === 2 ? 3 : 1;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(pixels.length, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr.set([16, type, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + pixels.length * comps * 2);
  pixels.forEach((p, x) => p.forEach((v, c) => row.writeUInt16BE(v, 1 + (x * comps + c) * 2)));
  const trns = Buffer.alloc(trnsWords.length * 2);
  trnsWords.forEach((v, i) => trns.writeUInt16BE(v, i * 2));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("tRNS", trns),
    pngChunk("IDAT", zlib.deflateSync(row)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function png8(type, pixels, trnsWords) {
  const comps = type === 2 ? 3 : 1;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(pixels.length, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr.set([8, type, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + pixels.length * comps);
  pixels.forEach((p, x) => p.forEach((v, c) => { row[1 + x * comps + c] = v; }));
  const trns = Buffer.alloc(trnsWords.length * 2);
  trnsWords.forEach((v, i) => trns.writeUInt16BE(v, i * 2));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("tRNS", trns),
    pngChunk("IDAT", zlib.deflateSync(row)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function alphaRow(bytes) {
  const mask = objects(bytes).find((o) => o && /\/Subtype\/Image/.test(o.dict) && /\/ColorSpace\/DeviceGray/.test(o.dict));
  assert.ok(mask, "expected SMask DeviceGray image");
  // Filter byte 2 (Up) on row 0 is identical to raw bytes.
  return [...mask.data.subarray(1)];
}

test("PNG tRNS compares full 16-bit sample values for gray and RGB", async () => {
  const g16 = png16(0, [[0x1234], [0x1235], [0x1200]], [0x1234]);
  const gBytes = await pdf(`<img src="g.png">`, { tagged: false, assets: { "g.png": g16 }, onWarning: assert.fail });
  assert.deepEqual(alphaRow(gBytes), [0, 255, 255]);

  const rgb16 = png16(2, [[0x1234, 0x5678, 0x9abc], [0x1234, 0x5678, 0x9abd], [0x1200, 0x5600, 0x9a00]], [0x1234, 0x5678, 0x9abc]);
  const rgbBytes = await pdf(`<img src="r.png">`, { tagged: false, assets: { "r.png": rgb16 }, onWarning: assert.fail });
  assert.deepEqual(alphaRow(rgbBytes), [0, 255, 255]);

  // 8-bit PNG with non-zero high byte in tRNS must not falsely match sample 0x05.
  const g8 = png8(0, [[0x05]], [0x0105]);
  const g8Bytes = await pdf(`<img src="g8.png">`, { tagged: false, assets: { "g8.png": g8 }, onWarning: assert.fail });
  assert.ok(!objects(g8Bytes).some((o) => o && /\/SMask/.test(o.dict)));
});

function makeGif(sw, sh, x0, y0, fw, fh) {
  const u16le = (v) => Buffer.from([v & 255, (v >> 8) & 255]);
  return Buffer.concat([
    Buffer.from("GIF89a"), u16le(sw), u16le(sh), Buffer.from([0x80, 0, 0]),
    Buffer.from([0, 0, 0, 255, 0, 0]),
    Buffer.from([0x2c]), u16le(x0), u16le(y0), u16le(fw), u16le(fh), Buffer.from([0x00]),
    Buffer.from([0x02, 0x02, 0x44, 0x01, 0x00, 0x3b]),
  ]);
}

test("GIF enforces 20000px dimension cap on frame-expanded screen size", async () => {
  for (const [label, data] of [
    ["x0+fw > 20000", makeGif(10, 10, 20000, 0, 10, 1)],
    ["y0+fh > 20000", makeGif(10, 10, 0, 20000, 1, 10)],
  ]) {
    const warnings = [];
    const bytes = await pdf(`<img src="a.gif">`, { tagged: false, assets: { "a.gif": data }, onWarning: (w) => warnings.push(w.code) });
    assert.deepEqual(warnings, ["bad_image"], label);
    assert.ok(!objects(bytes).some((o) => o && /\/Subtype\/Image/.test(o.dict)), label);
  }
  const okWarnings = [];
  const okBytes = await pdf(`<img src="ok.gif">`, { tagged: false, assets: { "ok.gif": makeGif(1, 1, 19999, 0, 1, 1) }, onWarning: (w) => okWarnings.push(w.code) });
  assert.deepEqual(okWarnings, []);
  const img = objects(okBytes).find((o) => o && /\/Subtype\/Image/.test(o.dict));
  assert.match(img.dict, /\/Width 20000\b.*\/Height 1\b/);
});

test("PDF link URIs UTF-8 percent-encode non-ASCII code points and entities", async () => {
  const html = [
    `<a href="https://example.com/café">a</a>`,
    `<a href="https://example.com/price/€10">b</a>`,
    `<a href="https://example.com/日本語">c</a>`,
    `<a href="https://example.com/😀">d</a>`,
    `<a href="https://example.com/caf&eacute;">e</a>`,
    `<a href="https://example.com/e/&euro;">f</a>`,
    `<a href="https://example.com/c/&#x4E2D;">g</a>`,
    `<a href="https://example.com/s/&#x1F600;">h</a>`,
    `<a href="https://example.com/a b(c)\\d">i</a>`,
  ].join(" ");
  const out = latin(await pdf(html, { tagged: false, compress: false }));
  const uris = [...out.matchAll(/\/URI\(((?:\\.|[^\\)])*)\)/g)].map((m) => m[1]);
  assert.deepEqual(uris, [
    "https://example.com/caf%C3%A9",
    "https://example.com/price/%E2%82%AC10",
    "https://example.com/%E6%97%A5%E6%9C%AC%E8%AA%9E",
    "https://example.com/%F0%9F%98%80",
    "https://example.com/caf%C3%A9",
    "https://example.com/e/%E2%82%AC",
    "https://example.com/c/%E4%B8%AD",
    "https://example.com/s/%F0%9F%98%80",
    "https://example.com/a%20b\\(c\\)\\\\d",
  ]);
});

test("SVG <image> resolves non-data assets for inline and external SVGs without looping", async () => {
  const dot = png8(2, [[255, 0, 0]], []).subarray(0);
  // Rebuild clean 1x1 RGB PNG without tRNS.
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const png1x1 = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(Buffer.from([0, 255, 0, 0]))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  const badge = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="lime"/></svg>`;
  const wrap = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><image href="dot.png" width="20" height="20"/><image xlink:href="badge.svg" x="20" width="20" height="20"/></svg>`;
  const selfLoop = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><image href="loop.svg" width="10" height="10"/></svg>`;

  assert.ok(dot.length > 0);
  const warnings = [];
  const inlineOut = await pdf(
    `<svg width="60" height="30"><image href="dot.png" width="20" height="20"/><image href="badge.svg" x="20" width="20" height="20"/></svg>`,
    { tagged: false, compress: false, assets: { "dot.png": png1x1, "badge.svg": badge }, onWarning: (w) => warnings.push(w.code) },
  );
  assert.deepEqual(warnings, []);
  const inlineObjs = objects(inlineOut);
  assert.ok(inlineObjs.some((o) => o && /\/Subtype\/Image\/Width 1\b/.test(o.dict)));
  assert.ok(inlineObjs.some((o) => o && /\/Subtype\/Form/.test(o.dict) && latin(o.data).includes("0 1 0 rg")));

  // External SVG via function assets loader (probe fetches dot.png and badge.svg).
  const store = { "wrap.svg": wrap, "dot.png": png1x1, "badge.svg": badge, "loop.svg": selfLoop };
  const extWarnings = [];
  const extOut = await pdf(`<img src="wrap.svg"><img src="loop.svg">`, {
    tagged: false,
    compress: false,
    assets: (url) => store[url],
    onWarning: (w) => extWarnings.push(w.code),
  });
  assert.deepEqual(extWarnings, []);
  assert.ok(objects(extOut).some((o) => o && /\/Subtype\/Image\/Width 1\b/.test(o.dict)));
});

test("SVG <marker> matches Chromium content matrix and viewport clip from viewBox/preserveAspectRatio", async () => {
  const t = await forms(`<svg width="200" height="200">
    <defs>
      <marker id="m1" viewBox="10 20 10 10" refX="10" refY="20" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse">
        <rect x="10" y="20" width="10" height="10" fill="red"/>
      </marker>
      <marker id="m2" viewBox="0 0 10 10" refX="0" refY="0" markerWidth="20" markerHeight="10" markerUnits="userSpaceOnUse" preserveAspectRatio="xMaxYMid meet">
        <rect x="0" y="0" width="10" height="10" fill="blue"/>
      </marker>
      <marker id="m3" viewBox="10 20 10 10" refX="15" refY="25" markerWidth="20" markerHeight="10" markerUnits="userSpaceOnUse" preserveAspectRatio="xMaxYMid meet">
        <rect x="10" y="20" width="10" height="10" fill="green"/>
      </marker>
      <marker id="m4" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" overflow="visible">
        <rect x="0" y="0" width="10" height="10" fill="yellow"/>
      </marker>
    </defs>
    <line x1="50" y1="50" x2="100" y2="50" stroke="black" marker-end="url(#m1)"/>
    <line x1="50" y1="100" x2="100" y2="100" stroke="black" marker-end="url(#m2)"/>
    <line x1="50" y1="150" x2="100" y2="150" stroke="black" marker-end="url(#m3)"/>
    <line x1="50" y1="180" x2="100" y2="180" stroke="black" marker-end="url(#m4)"/>
  </svg>`);
  // m1: (10,20) lands at (100,50) => cm translate (90,30); viewport clip (10,20,10,10).
  assert.match(t, /1\.000000 0\.000000 0\.000000 1\.000000 90\.000000 30\.000000 cm\n10 20 10 10 re W n\n1 0 0 rg/);
  // m2: (0,0) lands at (100,100) => cm translate (100,100); xMaxYMid shifts clip rect to (-10,0,20,10).
  assert.match(t, /1\.000000 0\.000000 0\.000000 1\.000000 100\.000000 100\.000000 cm\n-10 0 20 10 re W n\n0 0 1 rg/);
  // m3: (15,25) lands at (100,150) => cm translate (85,125); xMaxYMid + vb origin gives clip (0,20,20,10).
  assert.match(t, /1\.000000 0\.000000 0\.000000 1\.000000 85\.000000 125\.000000 cm\n0 20 20 10 re W n\n0 \.502 0 rg/);
  // m4: overflow=visible omits the marker viewport clip.
  assert.match(t, /1\.000000 0\.000000 0\.000000 1\.000000 95\.000000 175\.000000 cm\n1 1 0 rg/);
});

test("SVG <clipPath> parses clip-rule attribute and CSS instead of raw substring search", async () => {
  const opOf = async (defs, ref) => {
    const t = await forms(`<svg width="100" height="100">${defs}<rect width="50" height="50" fill="blue" clip-path="url(#${ref})"/></svg>`);
    const m = /(W\*|W ) n\n0 0 1 rg/.exec(t);
    assert.ok(m, `no clip op found for ${ref} in:\n${t}`);
    return m[1];
  };
  assert.equal(await opOf(`<clipPath id="c"><!-- evenodd --><rect width="20" height="20"/></clipPath>`, "c"), "W ");
  assert.equal(await opOf(`<clipPath id="evenodd"><rect width="20" height="20"/></clipPath>`, "evenodd"), "W ");
  assert.equal(await opOf(`<clipPath id="c"><path fill-rule="evenodd" d="M0 0h20v20z"/></clipPath>`, "c"), "W ");
  assert.equal(await opOf(`<clipPath id="c"><path clip-rule="evenodd" d="M0 0h20v20z"/></clipPath>`, "c"), "W*");
  assert.equal(await opOf(`<clipPath id="c" style="clip-rule:evenodd"><rect width="20" height="20"/></clipPath>`, "c"), "W*");
  assert.equal(await opOf(`<style>#cs{clip-rule:evenodd}</style><clipPath id="cs"><rect width="20" height="20"/></clipPath>`, "cs"), "W*");
  assert.equal(await opOf(`<clipPath id="c" clip-rule="evenodd"><rect width="20" height="20"/></clipPath>`, "c"), "W*");
  assert.equal(await opOf(`<clipPath id="c" clip-rule="evenodd"><path clip-rule="nonzero" d="M0 0h20v20z"/></clipPath>`, "c"), "W ");
});

test("SVG width/height and transform-origin parse CSS units, percentages, and keywords", async () => {
  for (const [attrs, wantW, wantH] of [
    ['width="2in" height="1in"', 192, 96],
    ['width="2.54cm" height="25.4mm"', 96, 96],
    ['width="72pt" height="6pc"', 96, 96],
    ['width="2em" height="3rem"', 32, 48],
  ]) {
    const out = await pdf(`<body style="margin:0"><svg ${attrs}><rect width="10" height="10" fill="red"/></svg>`, { tagged: false, compress: false });
    const page = objects(out).find((o) => o && /\/Subtype\/Form/.test(o.dict));
    assert.match(page.dict, new RegExp(`/BBox\\[0 0 ${wantW} ${wantH} ?\\]`), attrs);
  }

  // Rotate 90deg around origin (ox, oy) produces cm [0, 1, -1, 0, ox + oy, oy - ox].
  const origin = async (css) => {
    const t = await forms(`<svg width="200" height="100"><rect x="10" y="10" width="20" height="20" style="transform:rotate(90deg);transform-origin:${css}"/></svg>`);
    const m = /0\.000000 1\.000000 -1\.000000 0\.000000 ([-\d.]+) ([-\d.]+) cm/.exec(t);
    assert.ok(m, `no rotation cm for ${css} in:\n${t}`);
    const tx = +m[1], ty = +m[2];
    return [(tx - ty) / 2, (tx + ty) / 2];
  };
  const near = (a, b, msg) => {
    assert.ok(Math.abs(a[0] - b[0]) < 0.05 && Math.abs(a[1] - b[1]) < 0.05, `${msg}: got ${a}, want ${b}`);
  };
  near(await origin("50% 50%"), [100, 50], "50% 50%");
  near(await origin("center"), [100, 50], "center");
  near(await origin("left top"), [0, 0], "left top");
  near(await origin("top left"), [0, 0], "top left");
  near(await origin("right bottom"), [200, 100], "right bottom");
  near(await origin("20px"), [20, 50], "20px");
  near(await origin("1in 72pt"), [96, 96], "1in 72pt");
  near(await origin("2em 25%"), [32, 25], "2em 25%");
});

test("SVG <textPath> shapes kerning, ligatures, combining marks, and RTL runs", async () => {
  const kernFont = ttf({ widths: { A: 600, V: 600 }, more: { GPOS: gpos({ A: 1, V: 2 }, { AV: -200 }) } });
  const kernOut = await forms(
    `<style>@font-face{font-family:K;src:url(data:font/ttf;base64,${kernFont.toString("base64")})}</style>` +
    `<svg width="200" height="100" font-family="K" font-size="20"><path id="p" d="M10 50h180"/><text><textPath href="#p">AV</textPath></text></svg>`,
  );
  const kernXs = [...kernOut.matchAll(/1 0 0 -1 ([\d.]+) [\d.]+ Tm(?:\([^)]*\)|<[^>]+>)Tj/g)].map((m) => +m[1]);
  assert.equal(kernXs.length, 2, kernOut);
  // A width is 12px (600 * 20 / 1000); kern -200 moves V by -4px to x = 18 instead of 22.
  assert.ok(Math.abs(kernXs[1] - kernXs[0] - 8) < 0.2, `expected kerned step 8, got ${kernXs}`);

  const ligaFont = ttf({ widths: { f: 400, i: 300, "\ue001": 650 }, more: { GSUB: gsub({ f: 1, i: 2, "\ue001": 3 }, { liga: { fi: "\ue001" } }) } });
  const ligaOut = await forms(
    `<style>@font-face{font-family:L;src:url(data:font/ttf;base64,${ligaFont.toString("base64")})}</style>` +
    `<svg width="200" height="100" font-family="L" font-size="20"><path id="p" d="M10 50h180"/><text><textPath href="#p">fi</textPath></text></svg>`,
  );
  const ligaTms = [...ligaOut.matchAll(/1 0 0 -1 [\d.]+ [\d.]+ Tm/g)];
  assert.equal(ligaTms.length, 1, `expected 1 ligature glyph, got:\n${ligaOut}`);

  const markFont = ttf({
    widths: { "\u0628": 600, "\u064e": 0, "\u0627": 400 },
    more: shaping({ "\u0628": 1, "\u064e": 2, "\u0627": 3 }, { script: "arab", marks: "\u064e", gpos: [{ feature: "mark", mark: { bases: { "\u0628": [[300, 500]] }, marks: { "\u064e": [0, 0, 600] } } }] }),
  });
  const markOut = await forms(
    `<style>@font-face{font-family:M;src:url(data:font/ttf;base64,${markFont.toString("base64")})}</style>` +
    `<svg width="200" height="100" font-family="M" font-size="20"><path id="p" d="M10 50h180"/><text><textPath href="#p">\u0628\u064e\u0627</textPath></text></svg>`,
  );
  const markTms = [...markOut.matchAll(/1 0 0 -1 ([\d.]+) [\d.]+ Tm/g)].map((m) => +m[1]);
  // Combining fatha stays attached to ba (2 clusters total, RTL visual order: alef then ba+fatha).
  assert.equal(markTms.length, 2, `expected combining mark grouped with base, got:\n${markOut}`);
  assert.ok(Math.abs(markTms[0] - 10) < 0.2 && Math.abs(markTms[1] - 18) < 0.2, `expected RTL [10, 18], got ${markTms}`);

  const rtlFont = ttf({ widths: { "\u05e9": 700, "\u05dc": 500, "\u05d5": 300, "\u05dd": 600 } });
  const rtlOut = await forms(
    `<style>@font-face{font-family:H;src:url(data:font/ttf;base64,${rtlFont.toString("base64")})}</style>` +
    `<svg width="200" height="100" font-family="H" font-size="20"><path id="p" d="M10 50h180"/><text><textPath href="#p">שלום</textPath></text></svg>`,
  );
  // Visual left-to-right widths: final mem (12), vav (6), lamed (10), shin (14) => x = 10, 22, 28, 38.
  const rtlXs = [...rtlOut.matchAll(/1 0 0 -1 ([\d.]+) [\d.]+ Tm/g)].map((m) => +m[1]);
  assert.equal(rtlXs.length, 4, rtlOut);
  assert.ok(Math.abs(rtlXs[0] - 10) < 0.2 && Math.abs(rtlXs[1] - 22) < 0.2 && Math.abs(rtlXs[2] - 28) < 0.2 && Math.abs(rtlXs[3] - 38) < 0.2, `got ${rtlXs}`);
});

const decodeUtf16 = (hex) => {
  const buf = Buffer.from(hex.replace(/^FEFF/i, ""), "hex");
  let s = "";
  for (let i = 0; i + 1 < buf.length; i += 2) s += String.fromCharCode(buf.readUInt16BE(i));
  return s;
};

test("tagged PDF falls back to xml:lang when lang is absent", async () => {
  const bytes = await pdf(`<html xml:lang="fr"><body><p xml:lang="de">Hallo <span xml:lang="es">Hola</span></p><p>Bonjour</p></body></html>`, {
    tagged: true,
    compress: false,
  });
  const objs = objects(bytes);
  const catalogLang = /\/Lang<([0-9A-F]+)>/i.exec(objs[1].dict)?.[1];
  assert.equal(catalogLang && decodeUtf16(catalogLang), "fr");
  const langs = objs
    .filter((o) => o && /\/S\//.test(o.dict))
    .map((o) => {
      const role = /\/S\/(\w+)/.exec(o.dict)[1];
      const m = /\/Lang<([0-9A-F]+)>/i.exec(o.dict);
      return m ? `${role}:${decodeUtf16(m[1])}` : null;
    })
    .filter(Boolean);
  assert.deepEqual(langs, ["Document:fr", "P:de", "Span:es"]);

  // Explicit lang takes precedence over xml:lang.
  const both = await pdf(`<html lang="en" xml:lang="fr"><body><p lang="it" xml:lang="de">Ciao</p></body></html>`, {
    tagged: true,
    compress: false,
  });
  const bothObjs = objects(both);
  assert.equal(decodeUtf16(/\/Lang<([0-9A-F]+)>/i.exec(bothObjs[1].dict)[1]), "en");
  const bothLangs = bothObjs
    .filter((o) => o && /\/S\//.test(o.dict) && /\/Lang</.test(o.dict))
    .map((o) => `${/\/S\/(\w+)/.exec(o.dict)[1]}:${decodeUtf16(/\/Lang<([0-9A-F]+)>/i.exec(o.dict)[1])}`);
  assert.deepEqual(bothLangs, ["Document:en", "P:it"]);
});
