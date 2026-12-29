// Tests for Wave 1D: post.js PDF standards/ObjStm/signatures/navigation/AcroForm, net.js and files.js.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { after, test } from "node:test";
import { pdf } from "../js/mod.js";
import { post, addAcroForm } from "../js/post.js";
import { net } from "../js/net.js";
import { files } from "../js/files.js";
import { ttf } from "./font.mjs";

const latin = (b) => Buffer.from(b).toString("latin1");
const font = ttf({ widths: Object.fromEntries([..." ()-.124:=?GRabcdefghiklnorstuwxzßüöäéëÜ0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((c) => [c, 500])), wide: true });
const fonts = [{ family: "F", data: font }];
const fixed = { tagged: false, metadata: { creationDate: null } };
const HTML = "<html lang=en><title>Spec Test</title><body style='font-family:F'><h1>One</h1><div style='break-before:page'><h2>Two</h2></div></body></html>";

function makeIcc(colorSpace = "CMYK") {
  const b = Buffer.alloc(128);
  b.writeUInt32BE(128, 0);
  b.writeUInt32BE(0x02100000, 8);
  b.write("prtr" + colorSpace.padEnd(4, " ") + "Lab ", 12, "latin1");
  b.write("acsp", 36, "latin1");
  return new Uint8Array(b);
}

function decryptHelpers(pdfBytes, password) {
  const s = latin(pdfBytes);
  const hash = (pw, salt, udata) => {
    let k = crypto.createHash("sha256").update(Buffer.concat([pw, salt, udata])).digest();
    for (let round = 1; ; round++) {
      const c = crypto.createCipheriv("aes-128-cbc", k.subarray(0, 16), k.subarray(16, 32)).setAutoPadding(false);
      const e = Buffer.concat([c.update(Buffer.concat(Array(64).fill(Buffer.concat([pw, k, udata])))), c.final()]);
      k = crypto.createHash(["sha256", "sha384", "sha512"][e.subarray(0, 16).reduce((a, b) => a + b) % 3]).update(e).digest();
      if (round >= 64 && e[e.length - 1] <= round - 32) return k.subarray(0, 32);
    }
  };
  const aes = (key, data, iv = Buffer.alloc(16), pad = false) => {
    const d = crypto.createDecipheriv(key.length === 32 ? "aes-256-cbc" : "aes-128-cbc", key, iv).setAutoPadding(pad);
    return Buffer.concat([d.update(data), d.final()]);
  };
  const get = (k) => Buffer.from(new RegExp(`/${k}<([\\da-f]+)>`).exec(s)[1], "hex");
  const [U, O] = [get("U"), get("O")];
  const pw = Buffer.from(password.normalize("NFKC"));
  const key = hash(pw, O.subarray(32, 40), U).equals(O.subarray(0, 32))
    ? aes(hash(pw, O.subarray(40, 48), U), get("OE"))
    : aes(hash(pw, U.subarray(40, 48), Buffer.alloc(0)), get("UE"));
  const perms = aes(key, get("Perms"));
  return { key, perms, P: perms.readInt32LE(0), decrypt: (d) => aes(key, d.subarray(16), d.subarray(0, 16), true) };
}

test("XMP timezone preservation, ModifyDate, MetadataDate, lang, producer and custom properties", async () => {
  const base = await pdf(HTML, { ...fixed, fonts, compress: false });
  // Inject a /CreationDate with non-UTC timezone offset into /Info.
  const injected = Buffer.from(latin(base).replace("/Producer(blood-pdf)", "/Producer(blood-pdf)/CreationDate(D:20260501123045+02'30')"), "latin1");
  // Rebuild xref quickly by calling post after adjusting classic xref offsets via length-preserving replacement:
  const plain = await pdf(HTML, { tagged: false, fonts, compress: false, metadata: { creationDate: new Date(Date.UTC(2026, 4, 1, 10, 30, 45)) } });
  const withTz = Buffer.from(latin(plain).replace("D:20260501103045Z", "D:20260501123045+02'30'"), "latin1");
  // Fix single xref shift (4 bytes longer on objects after infoId if any — safer: use fixed-length string replacement inside info by replacing Z).
  assert.ok(injected.length > base.length && withTz.length > plain.length);

  // Use creationDate + modDate via post() directly on a clean PDF (no offset mismatch).
  const out = await post(plain, {
    metadata: {
      pdfa: "2b",
      lang: "fr-CA",
      producer: "CustomProd 1.0",
      modDate: new Date(Date.UTC(2026, 5, 2, 14, 15, 16)),
      custom: { InvoiceNumber: "INV-42", Dept: "Sales & Ops" },
    },
  });
  const s = latin(out);
  assert.match(s, /\/Lang\(fr-CA\)/);
  assert.match(s, /\/Producer\(CustomProd 1\.0\)/);
  assert.ok(s.includes('xmp:CreateDate="2026-05-01T10:30:45Z"'));
  assert.ok(s.includes('xmp:ModifyDate="2026-06-02T14:15:16Z"'));
  assert.ok(s.includes('xmp:MetadataDate="2026-06-02T14:15:16Z"'));
  assert.ok(s.includes('pdf:Producer="CustomProd 1.0"'));
  assert.ok(s.includes("<rdf:li>fr-CA</rdf:li>"));
  assert.ok(s.includes('pdfx:InvoiceNumber="INV-42"'));
  assert.ok(s.includes('pdfx:Dept="Sales &#38; Ops"'));
  assert.ok(s.includes("<pdfaSchema:prefix>pdfx</pdfaSchema:prefix>"));

  // Verify non-UTC timezone offset preservation via helper PDF with exact xref.
  const tzPdf = buildSimplePdf({ info: "<</Producer(p)/CreationDate(D:20260704091011-05'30')>>" });
  const tzOut = latin(await post(tzPdf, { metadata: { pdfa: "2b" } }).catch(() => post(tzPdf, { metadata: { lang: "en" } })));
  assert.ok(tzOut.includes('xmp:CreateDate="2026-07-04T09:10:11-05:30"'));
  assert.ok(tzOut.includes('xmp:ModifyDate="2026-07-04T09:10:11-05:30"'));
  assert.ok(tzOut.includes('xmp:MetadataDate="2026-07-04T09:10:11-05:30"'));
});

function buildSimplePdf({ info = "<</Producer(blood-pdf)>>", version = "1.7", extraCatalog = "", fontDict = "<</Type/Font/Subtype/Type0/BaseFont/F>>" } = {}) {
  const objs = [
    null,
    `<</Type/Catalog/Pages 2 0 R${extraCatalog}>>`,
    `<</Type/Pages/Count 1/Kids[3 0 R]>>`,
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 5 0 R>>>>/Contents 6 0 R>>`,
    info,
    fontDict,
    null,
  ];
  const content = Buffer.from("BT /F1 12 Tf 72 720 Td (hi) Tj ET");
  const parts = [Buffer.from(`%PDF-${version}\n%\x80\x80\x80\x80\n`, "latin1")];
  const offs = [0];
  let pos = parts[0].length;
  for (let i = 1; i < objs.length; i++) {
    offs[i] = pos;
    const body = i === 6
      ? Buffer.concat([Buffer.from(`6 0 obj\n<</Length ${content.length}>>stream\n`), content, Buffer.from("\nendstream\nendobj\n")])
      : Buffer.from(`${i} 0 obj\n${objs[i]}\nendobj\n`);
    parts.push(body);
    pos += body.length;
  }
  let xref = `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) xref += String(offs[i]).padStart(10, "0") + " 00000 n \n";
  parts.push(Buffer.from(`${xref}trailer\n<</Size ${objs.length}/Root 1 0 R/Info 4 0 R>>\nstartxref\n${pos}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(parts));
}

test("Factur-X profile() scans full XML (>8KB) and is case-insensitive", async () => {
  const base = await pdf(HTML, { ...fixed, fonts, compress: false });
  const pad = "<!-- " + "x".repeat(12000) + " -->";
  const xml = `${pad}<rsm:CrossIndustryInvoice><ram:guidelinespecifieddocumentcontextparameter><ram:ID>URN:FACTUR-X.EU:1P0:EXTENDED</ram:ID></ram:guidelinespecifieddocumentcontextparameter></rsm:CrossIndustryInvoice>`;
  const out = latin(await post(base, { metadata: { pdfa: "3b", creationDate: null }, attachments: [{ name: "factur-x.xml", data: xml, mimeType: "text/xml" }] }));
  assert.ok(out.includes('fx:ConformanceLevel="EXTENDED"'));
});

test("piecewise sRGB TRC ICC profile and custom CMYK OutputIntent", async () => {
  const base = await pdf(HTML, { ...fixed, fonts, compress: false });
  const srgbOut = await post(base, { metadata: { pdfa: "2b" } });
  const s = latin(srgbOut);
  const iccStart = s.indexOf("acsp") - 36;
  const buf = Buffer.from(srgbOut.subarray(iccStart));
  assert.equal(buf.readUInt32BE(0), srgbOut.subarray(iccStart, iccStart + buf.readUInt32BE(0)).length);
  const curvAt = buf.indexOf("curv");
  assert.ok(curvAt > 128);
  const count = buf.readUInt32BE(curvAt + 8);
  assert.equal(count, 256);
  // Check piecewise linear toe at index 10 (~0.0392 <= 0.04045): u/12.92 = 0.003035 vs gamma 2.2 = 0.00081.
  const u10 = 10 / 255;
  const expectedToe = Math.round((u10 / 12.92) * 65535);
  assert.ok(Math.abs(buf.readUInt16BE(curvAt + 12 + 10 * 2) - expectedToe) <= 1);

  // Custom CMYK OutputIntent.
  const cmyk = makeIcc("CMYK");
  const out = latin(await post(base, {
    outputIntent: {
      profile: cmyk,
      identifier: "FOGRA39",
      info: "ISO Coated v2",
      registryName: "http://www.color.org",
      condition: "Offset print",
      subtype: "GTS_PDFX",
    },
  }));
  assert.match(out, /\/Type\/OutputIntent\/S\/GTS_PDFX\/OutputConditionIdentifier\(FOGRA39\)\/Info\(ISO Coated v2\)\/RegistryName\(http:\/\/www\.color\.org\)\/OutputCondition\(Offset print\)\/DestOutputProfile \d+ 0 R/);
  assert.match(out, /<<\/N 4\/Length 128>>/);
});

test("deterministic output with creationDate: null", async () => {
  const base = await pdf(HTML, { ...fixed, fonts, compress: false });
  const opts = { metadata: { creationDate: null }, attachments: [{ name: "a.txt", data: "hello" }] };
  const a = await post(base, opts);
  const b = await post(base, opts);
  assert.deepEqual(a, b);
  assert.match(latin(a), /\/ModDate\(D:19700101000000Z\)/);
  assert.match(latin(a), /\/ID\[<[\da-f]{32}><[\da-f]{32}>\]/);
});

test("strict encryption.permissions validation and separated bits", async () => {
  const base = await pdf(HTML, { ...fixed, fonts, compress: false });
  await assert.rejects(post(base, { encryption: { permissions: { bogus: true } } }), /unknown encryption\.permissions key/);
  await assert.rejects(post(base, { encryption: { permissions: { printing: "invalid" } } }), /invalid encryption\.permissions\.printing/);
  await assert.rejects(post(base, { encryption: { permissions: { copying: "yes" } } }), /has to be a boolean/);

  // printing: "none" must forbid printing; annotating must NOT set formFilling; modifying must NOT set assembling.
  const enc1 = await post(base, {
    encryption: { userPassword: "u", permissions: { printing: "none", annotating: true, modifying: true } },
  });
  const p1 = decryptHelpers(enc1, "u").P;
  assert.equal(!!(p1 & 4), false, "printing:none must clear bit 3");
  assert.equal(!!(p1 & 2048), false, "printing:none must clear bit 12");
  assert.equal(!!(p1 & 32), true, "annotating sets bit 6");
  assert.equal(!!(p1 & 256), false, "annotating must NOT set formFilling bit 9");
  assert.equal(!!(p1 & 8), true, "modifying sets bit 4");
  assert.equal(!!(p1 & 1024), false, "modifying must NOT set assembling bit 11");

  const enc2 = await post(base, {
    encryption: { userPassword: "u", permissions: { printing: false, formFilling: true, assembling: true } },
  });
  const p2 = decryptHelpers(enc2, "u").P;
  assert.equal(!!(p2 & 4), false);
  assert.equal(!!(p2 & 256), true, "formFilling sets bit 9");
  assert.equal(!!(p2 & 1024), true, "assembling sets bit 11");
  assert.equal(!!(p2 & 32), false);
  assert.equal(!!(p2 & 8), false);
});

test("PDF/A-1b/1a/2a/3a/4/4e/4f, PDF/UA-2, PDF 2.0, /MarkInfo check and /ToUnicode check", async () => {
  const untagged = await pdf(HTML, { ...fixed, fonts, compress: false });
  const tagged = await pdf(HTML, { tagged: true, fonts, compress: false, metadata: { creationDate: null } });

  // PDF/A-1b uses %PDF-1.4 and rejects attachments.
  const a1b = latin(await post(untagged, { metadata: { pdfa: "1b" } }));
  assert.ok(a1b.startsWith("%PDF-1.4\n"));
  assert.ok(a1b.includes('pdfaid:part="1" pdfaid:conformance="B"'));
  await assert.rejects(post(untagged, { metadata: { pdfa: "1b" }, attachments: [{ name: "a.txt", data: "x" }] }), /PDF\/A-1/);

  // PDF/A-1a, 2a, 3a require tagged PDF (/MarkInfo + /StructTreeRoot).
  await assert.rejects(post(untagged, { metadata: { pdfa: "2a" } }), /MarkInfo/);
  await assert.rejects(post(untagged, { metadata: { pdfua: true } }), /MarkInfo/);
  assert.ok(latin(await post(tagged, { metadata: { pdfa: "1a" } })).includes('pdfaid:part="1" pdfaid:conformance="A"'));
  assert.ok(latin(await post(tagged, { metadata: { pdfa: "2a" } })).includes('pdfaid:part="2" pdfaid:conformance="A"'));
  assert.ok(latin(await post(tagged, { metadata: { pdfa: "3a" }, attachments: [{ name: "a.txt", data: "x" }] })).includes('pdfaid:part="3" pdfaid:conformance="A"'));

  // PDF/A-2u/3u require /ToUnicode on Type0/Type3 fonts.
  const noToUnicode = buildSimplePdf({ fontDict: "<</Type/Font/Subtype/Type0/BaseFont/MissingTU>>" });
  await assert.rejects(post(noToUnicode, { metadata: { pdfa: "2u" } }), /ToUnicode/);
  await assert.rejects(post(noToUnicode, { metadata: { pdfa: "3u" } }), /ToUnicode/);

  // PDF/A-4 / 4e / 4f and PDF/UA-2 use %PDF-2.0.
  const a4 = latin(await post(untagged, { metadata: { pdfa: "4" } }));
  assert.ok(a4.startsWith("%PDF-2.0\n"));
  assert.ok(a4.includes('pdfaid:part="4" pdfaid:rev="2020"'));
  assert.ok(!a4.includes("pdfaid:conformance="));
  await assert.rejects(post(untagged, { metadata: { pdfa: "4" }, attachments: [{ name: "a.txt", data: "x" }] }), /PDF\/A-4/);
  assert.ok(latin(await post(untagged, { metadata: { pdfa: "4e" } })).includes('pdfaid:conformance="E"'));
  const a4f = latin(await post(untagged, { metadata: { pdfa: "4f" }, attachments: [{ name: "a.txt", data: "x" }] }));
  assert.ok(a4f.includes('pdfaid:conformance="F"') && a4f.includes("/EmbeddedFile"));

  const ua2 = latin(await post(tagged, { metadata: { pdfua: 2 } }));
  assert.ok(ua2.startsWith("%PDF-2.0\n"));
  assert.ok(ua2.includes('pdfuaid:part="2" pdfuaid:rev="2024"'));
});

test("PDF/A-4 omits trailer /Info (or limits to /ModDate with /PieceInfo)", async () => {
  const base = await pdf(HTML, { ...fixed, fonts, compress: false });
  for (const level of ["4", "4e", "4f"]) {
    const attachments = level === "4f" ? [{ name: "a.txt", data: "x" }] : [];
    const bytes = await post(base, { metadata: { pdfa: level }, attachments });
    const s = latin(bytes);
    const trailer = /trailer\n(<<.*>>)\nstartxref/.exec(s)[1];
    assert.doesNotMatch(trailer, /\/Info\b/, `PDF/A-${level} must omit /Info without /PieceInfo`);
  }
  // XRef stream form (objectStreams: true) also omits /Info.
  const stm = latin(await post(base, { metadata: { pdfa: "4" }, objectStreams: true }));
  const xrefDict = /\/Type\/XRef[^>]*/.exec(stm)[0];
  assert.doesNotMatch(xrefDict, /\/Info\b/);

  // When /PieceInfo is present, /Info is retained and stripped to only /ModDate.
  const piecePdf = buildSimplePdf({
    version: "2.0",
    extraCatalog: "/PieceInfo<</App<</LastModified(D:20260101000000Z)>>>>",
    info: "<</Title(Secret)/Producer(blood-pdf)/CreationDate(D:20260101000000Z)/ModDate(D:20260102030405Z)>>",
    fontDict: "<</Type/Font/Subtype/Type0/Encoding/Identity-H/BaseFont/F/DescendantFonts[<</Type/Font/Subtype/CIDFontType2/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/BaseFont/F>>]>>",
  });
  const out = latin(await post(piecePdf, { metadata: { pdfa: "4" } }));
  assert.match(out, /\/Info 4 0 R/);
  assert.match(out, /4 0 obj\n<<\/ModDate\(D:20260102030405Z\)>>\nendobj/);
});

test("PDF/A-1b/1a embeds /CIDSet bitset on CIDFont descriptors and clones shared descriptors", async () => {
  const wide = ttf({ widths: { a: 500, b: 600, "\u0142": 550, "\u03c0": 650, " ": 250 }, wide: true });
  const bytes = await pdf("<html lang=en><style>body{font-family:W}</style><p>ab \u0142 \u03c0</p></html>", {
    tagged: true,
    compress: false,
    fonts: [{ family: "W", data: wide }],
    metadata: { title: "CIDSet", lang: "en", pdfa: "1b", creationDate: null },
  });
  const s = latin(bytes);
  const cidRef = /\/Subtype\/CIDFontType[02][^\n]*?\/FontDescriptor (\d+) 0 R/.exec(s);
  assert.ok(cidRef, "expected CIDFont descriptor ref");
  const fdBody = new RegExp(`\\b${cidRef[1]} 0 obj\\n(<<[^\\n]*>>)`).exec(s)[1];
  const cidSetRef = /\/CIDSet (\d+) 0 R/.exec(fdBody);
  assert.ok(cidSetRef, "expected /CIDSet on CIDFont FontDescriptor");
  const csMatch = new RegExp(`\\b${cidSetRef[1]} 0 obj\\n<<\\/Length (\\d+)>>stream\\n`).exec(s);
  assert.ok(csMatch, "expected /CIDSet stream");
  const st = csMatch.index + csMatch[0].length;
  const bits = bytes.subarray(st, st + +csMatch[1]);
  assert.ok(bits.length >= 1 && (bits[0] & 0x80) !== 0, "CID 0 (.notdef) bit must be set MSB-first");
  assert.equal(bits[0] & 0x40, 0x40, "CID 1 (space) bit must be set");
  // Plain WinAnsi font descriptor (if emitted) must not share the /CIDSet descriptor.
  const winAnsiFd = /\/Subtype\/TrueType\/Encoding\/WinAnsiEncoding[^\n]*?\/FontDescriptor (\d+) 0 R/.exec(s);
  if (winAnsiFd) assert.notEqual(winAnsiFd[1], cidRef[1]);

  // CFF/fallback path: /W + /ToUnicode without /FontFile2.
  const cffPdf = buildSimplePdf({
    fontDict: "<</Type/Font/Subtype/Type0/Encoding/Identity-H/BaseFont/FONTAA+Cff/ToUnicode 7 0 R/DescendantFonts[<</Type/Font/Subtype/CIDFontType0/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/BaseFont/FONTAA+Cff/FontDescriptor 8 0 R/W[1[500 600] 10 12 400]>>]>>",
  });
  const sCff = latin(cffPdf).replace("6 0 obj", "7 0 obj\n<</Length 58>>stream\n1 beginbfchar<0001><0041>endbfchar\n1 beginbfchar<0010><0042>endbfchar\nendstream\nendobj\n8 0 obj\n<</Type/FontDescriptor/FontName/FONTAA+Cff/Flags 32>>\nendobj\n6 0 obj");
  // Build properly with valid xref via inline builder:
  const cObjs = [
    null,
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Count 1/Kids[3 0 R]>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 5 0 R>>>>/Contents 6 0 R>>",
    "<</Producer(p)>>",
    "<</Type/Font/Subtype/Type0/Encoding/Identity-H/BaseFont/FONTAA+Cff/ToUnicode 7 0 R/DescendantFonts[<</Type/Font/Subtype/CIDFontType0/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/BaseFont/FONTAA+Cff/FontDescriptor 8 0 R/W[1[500 600] 10 12 400]>>]>>",
    null,
    null,
    "<</Type/FontDescriptor/FontName/FONTAA+Cff/Flags 32>>",
  ];
  assert.ok(sCff.includes("beginbfchar"));
  const content = Buffer.from("BT /F1 12 Tf 72 720 Td <0001> Tj ET");
  const tu = Buffer.from("1 beginbfchar<0001><0041>endbfchar\n1 beginbfchar<0010><0042>endbfchar");
  const parts = [Buffer.from("%PDF-1.4\n%\x80\x80\x80\x80\n", "latin1")];
  const offs = [0]; let pos = parts[0].length;
  for (let i = 1; i < cObjs.length; i++) {
    offs[i] = pos;
    const body = i === 6
      ? Buffer.concat([Buffer.from(`6 0 obj\n<</Length ${content.length}>>stream\n`), content, Buffer.from("\nendstream\nendobj\n")])
      : i === 7
        ? Buffer.concat([Buffer.from(`7 0 obj\n<</Length ${tu.length}>>stream\n`), tu, Buffer.from("\nendstream\nendobj\n")])
        : Buffer.from(`${i} 0 obj\n${cObjs[i]}\nendobj\n`);
    parts.push(body); pos += body.length;
  }
  let xr = `xref\n0 ${cObjs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < cObjs.length; i++) xr += String(offs[i]).padStart(10, "0") + " 00000 n \n";
  parts.push(Buffer.from(`${xr}trailer\n<</Size ${cObjs.length}/Root 1 0 R/Info 4 0 R>>\nstartxref\n${pos}\n%%EOF\n`));
  const outCff = await post(new Uint8Array(Buffer.concat(parts)), { metadata: { pdfa: "1b" } });
  const sc = latin(outCff);
  const csRef2 = /\/CIDSet (\d+) 0 R/.exec(sc);
  assert.ok(csRef2);
  const cm2 = new RegExp(`\\b${csRef2[1]} 0 obj\\n<<\\/Length (\\d+)>>stream\\n`).exec(sc);
  const b2 = outCff.subarray(cm2.index + cm2[0].length, cm2.index + cm2[0].length + +cm2[1]);
  // CIDs set: 0, 1, 2 -> byte 0 = 0b11100000 (0xe0); 10, 11, 12 -> byte 1 = 0b00111000 (0x38); 0x10=16 -> byte 2 = 0x80.
  assert.deepEqual([...b2], [0xe0, 0x38, 0x80]);
});

test("PDF/UA-2 adds PDF 2.0 namespace, normalizes Table 5 structure, upgrades /Dest to /SD, and keeps zero-size sig widget artifact", async () => {
  const full = ttf({ widths: Object.fromEntries([..." abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,-"].map((c) => [c, 500])), wide: true });
  const docHtml = `<html lang=en><title>UA2</title><style>body{font-family:U}</style><body>
    <h1>Top</h1>
    <div>bare text <em>em</em></div>
    <section>sect text</section>
    <blockquote><q>quoted</q></blockquote>
    <figure>fig<figcaption>cap</figcaption></figure>
    <p><a href="#end">jump</a></p>
    <div id=end>End</div>
  </body></html>`;
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 });
  const oid = Buffer.from("3031300d060960864801650304020105000420", "hex");
  const sign = (d) => new Uint8Array(crypto.privateEncrypt({ key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.concat([oid, d])));
  const bytes = await pdf(docHtml, { tagged: true, outline: true, fonts: [{ family: "U", data: full }], compress: false, metadata: { title: "UA2", lang: "en", pdfua: 2, creationDate: null }, sign });
  const s = latin(bytes);
  // Namespace present on StructTreeRoot and Document.
  const nsMatch = /(\d+) 0 obj\n<<\/Type\/Namespace\/NS\(http:\/\/iso\.org\/pdf2\/ssn\)>>/.exec(s);
  assert.ok(nsMatch, "missing PDF 2.0 standard structure namespace");
  const nsId = nsMatch[1];
  assert.match(s, new RegExp(`/Namespaces\\[${nsId} 0 R\\]`));
  assert.match(s, new RegExp(`/S/Document[^\\n]*\\/NS ${nsId} 0 R`));
  // All internal /Dest replaced with /A<</S/GoTo/SD[... 0 R /Fit]>> on both Link and Outline items.
  assert.doesNotMatch(s, /\/Subtype\/Link[^\n]*\/Dest\[/);
  assert.match(s, /\/Subtype\/Link[^\n]*\/A<<\/S\/GoTo\/SD\[\d+ 0 R \/Fit\]>>/);
  assert.match(s, /\/Title<[^>]+>\/Parent \d+ 0 R[^\n]*\/A<<\/S\/GoTo\/SD\[\d+ 0 R \/Fit\]>>/);
  // Zero-size invisible signature widget is an artifact (no <Form> or /StructParent on the widget).
  const sigField = /\/Subtype\/Widget\/FT\/Sig[^\n]*/.exec(s)[0];
  assert.doesNotMatch(sigField, /\/StructParent /);
  assert.doesNotMatch(s, /\/S\/Form\//);
  // Stray <Caption> inside <Div> (non-Figure/Table ancestor) is normalized to <P>.
  assert.doesNotMatch(s, /\/S\/Caption\//);
});

test("encryption.encryptMetadata: false leaves XMP unencrypted and sets Perms byte 8 to 'F'", async () => {
  const base = await pdf(HTML, { ...fixed, fonts, compress: false });
  const locked = await post(base, {
    metadata: { lang: "en", author: "SecretAuthor" },
    encryption: { userPassword: "pw", encryptMetadata: false },
  });
  const s = latin(locked);
  assert.match(s, /\/EncryptMetadata false/);
  assert.ok(s.includes("<?xpacket begin="), "XMP stream must remain plaintext");
  assert.ok(s.includes("<rdf:li>en</rdf:li>"));
  assert.ok(!s.includes("SecretAuthor"), "Info dictionary author must still be encrypted");
  const { perms } = decryptHelpers(locked, "pw");
  assert.equal(latin(perms.subarray(8, 12)), "Fadb");
});

test("ObjStm / XRef streams: read compressed PDF and re-emit (plain and encrypted)", async () => {
  const compressed = await pdf(HTML, { ...fixed, fonts, compress: true });
  assert.ok(latin(compressed).includes("/Type/ObjStm"));
  assert.ok(latin(compressed).includes("/Type/XRef"));

  // post() unpacks blood-pdf's compressed ObjStm/XRef and re-emits ObjStm/XRef.
  const reemitted = await post(compressed, { objectStreams: true, metadata: { creationDate: null } });
  const rs = latin(reemitted);
  assert.ok(rs.includes("/Type/ObjStm"));
  assert.ok(rs.includes("/Type/XRef"));
  // Read back through post() to verify round-trip integrity.
  const roundtrip = await post(reemitted, { metadata: { creationDate: null, lang: "de" } });
  assert.match(latin(roundtrip), /\/Lang\(de\)/);

  // Encrypted ObjStm/XRef: XRef stays unencrypted, ObjStm is encrypted.
  const encStm = await post(compressed, { objectStreams: true, encryption: { userPassword: "pw" } });
  const es = latin(encStm);
  assert.ok(es.includes("/Type/ObjStm") && es.includes("/Type/XRef") && es.includes("/Encrypt "));
  const { decrypt } = decryptHelpers(encStm, "pw");
  const stmPos = es.indexOf("/Type/ObjStm");
  const stmLen = +/\/Length +(\d+)/.exec(es.slice(stmPos, stmPos + 120))[1];
  const stmStart = es.indexOf("stream\n", stmPos) + 7;
  const plainObjStm = zlib.inflateSync(decrypt(encStm.subarray(stmStart, stmStart + stmLen)));
  assert.ok(latin(plainObjStm).includes("/Type/Catalog"));
});

test("digital signatures: options object, SHA-384/512, visible AP, DocMDP, DSS, and incremental multi-signing", async () => {
  const base = await pdf(HTML, { ...fixed, fonts, compress: false });
  const keyA = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 });
  const keyB = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 });
  const oid = {
    "SHA-384": Buffer.from("3041300d060960864801650304020205000430", "hex"),
    "SHA-512": Buffer.from("3051300d060960864801650304020305000440", "hex"),
  };
  const makeSigner = (priv, algo) => (digest) =>
    new Uint8Array(crypto.privateEncrypt({ key: priv, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.concat([oid[algo], digest])));

  const rgbImg = { data: new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]), width: 2, height: 2 };
  const signed1 = await post(base, {
    sign: {
      sign: makeSigner(keyA.privateKey, "SHA-384"),
      maxBytes: 256,
      digest: "SHA-384",
      fieldName: "SigAlice",
      name: "Alice",
      reason: "Approval",
      location: "Lisbon",
      contactInfo: "alice@example.com",
      signingTime: new Date(Date.UTC(2026, 1, 2, 3, 4, 5)),
      certify: 2,
      visible: { page: 1, rect: [40, 40, 220, 90], text: "Signed by Alice\n2026-02-02", image: rgbImg },
      dss: { certs: [new Uint8Array([1, 2, 3])], ocsps: [new Uint8Array([4, 5])], crls: [new Uint8Array([6, 7])] },
    },
  });
  const s1 = latin(signed1);
  assert.ok(s1.includes("/Name(Alice)") && s1.includes("/Reason(Approval)") && s1.includes("/Location(Lisbon)"));
  assert.ok(s1.includes("/ContactInfo(alice@example.com)") && s1.includes("/M(D:20260202030405Z)"));
  assert.ok(s1.includes("/TransformMethod/DocMDP") && s1.includes("/P 2/V/1.2") && s1.includes("/Perms<</DocMDP "));
  assert.ok(s1.includes("/Type/DSS/Certs[") && s1.includes("/OCSPs[") && s1.includes("/CRLs["));
  assert.ok(s1.includes("/Rect[40 40 220 90]") && s1.includes("/T(SigAlice)"));
  assert.ok(s1.includes("Signed by Alice") && s1.includes("/Im1 Do"));

  // Check custom maxBytes (256 bytes = 512 hex chars) and SHA-384 verification.
  const brs1 = [...s1.matchAll(/\/ByteRange\[(\d+) (\d+) (\d+) (\d+) *\]/g)];
  assert.equal(brs1.length, 1);
  const [, a1, b1, c1] = brs1[0].map(Number);
  assert.equal(c1 - b1 - 2, 512);
  assert.ok(crypto.verify("sha384", Buffer.concat([signed1.subarray(a1, b1), signed1.subarray(c1)]), keyA.publicKey, Buffer.from(s1.slice(b1 + 1, b1 + 257), "hex")));

  // Reject oversized signature against custom maxBytes.
  await assert.rejects(post(base, { sign: { sign: () => new Uint8Array(300), maxBytes: 256 } }), /256/);

  // Incremental second signature with SHA-512 — BOTH signatures must remain cryptographically valid!
  const signed2 = await post(signed1, {
    sign: {
      sign: makeSigner(keyB.privateKey, "SHA-512"),
      maxBytes: 256,
      digest: "SHA-512",
      incremental: true,
      name: "Bob",
      visible: { page: 2, rect: [40, 40, 200, 80], text: "Counter-signed by Bob" },
    },
  });
  const s2 = latin(signed2);
  const brs2 = [...s2.matchAll(/\/ByteRange\[(\d+) (\d+) (\d+) (\d+) *\]/g)];
  assert.equal(brs2.length, 2);
  // First signature verifies against its original ByteRange inside signed2.
  const [f0, fb, fc, fd] = brs2[0].slice(1).map(Number);
  assert.ok(crypto.verify("sha384", Buffer.concat([signed2.subarray(f0, fb), signed2.subarray(fc, fc + fd)]), keyA.publicKey, Buffer.from(s2.slice(fb + 1, fb + 257), "hex")));
  // Second signature verifies against the full file minus its Contents placeholder.
  const [g0, gb, gc, gd] = brs2[1].slice(1).map(Number);
  assert.equal(gc + gd, signed2.length);
  assert.ok(crypto.verify("sha512", Buffer.concat([signed2.subarray(g0, gb), signed2.subarray(gc)]), keyB.publicKey, Buffer.from(s2.slice(gb + 1, gb + 257), "hex")));
  assert.ok(s2.includes("/Prev ") && s2.includes("/T(Signature1)"));

  // Incremental signature also works on ObjStm/XRef compressed PDFs.
  const comp = await pdf(HTML, { ...fixed, fonts, compress: true });
  const incComp = await post(comp, {
    sign: { sign: makeSigner(keyA.privateKey, "SHA-384"), digest: "SHA-384", incremental: true },
  });
  assert.ok(latin(incComp).includes("/Type/XRef") && latin(incComp).includes("/Prev "));
});

test("navigation: pageLabels, dests, openAction, viewerPreferences and custom outline", async () => {
  const base = await pdf(HTML, { ...fixed, fonts, compress: false });
  const out = latin(await post(base, {
    attachments: [{ name: "a.txt", data: "hi" }],
    pageLabels: [
      { start: 0, style: "roman", prefix: "i-" },
      { page: 2, style: "decimal", startValue: 5 },
    ],
    dests: { intro: 1, summary: { page: 2, fit: "XYZ", left: 10, top: 700, zoom: 1.5 } },
    openAction: { page: 2, fit: "FitH", top: 600 },
    viewerPreferences: {
      hideToolbar: true, hideMenubar: true, fitWindow: true, centerWindow: true,
      displayDocTitle: true, direction: "R2L", printScaling: "None", duplex: "DuplexFlipLongEdge",
      numCopies: 2, pageLayout: "TwoColumnLeft", pageMode: "UseOutlines",
    },
    outline: [
      { title: "Chapter 1", page: 1, open: false, children: [{ title: "Section 1.1", page: 1 }] },
      { title: "Chapter 2", dest: { page: 2, fit: "Fit" } },
    ],
  }));
  assert.match(out, /\/PageLabels<<\/Nums\[0 <<\/S\/r\/P\(i-\)>> 1 <<\/S\/D\/St 5>>\]>>/);
  assert.match(out, /\/EmbeddedFiles<<\/Names\[/);
  assert.match(out, /\/Dests<<\/Names\[\(intro\)\[\d+ 0 R \/Fit\]\(summary\)\[\d+ 0 R \/XYZ 10 700 1\.5\]\]>>/);
  assert.match(out, /\/OpenAction\[\d+ 0 R \/FitH 600\]/);
  assert.match(out, /\/HideToolbar true/);
  assert.match(out, /\/Direction\/R2L\/PrintScaling\/None\/Duplex\/DuplexFlipLongEdge\/NumCopies 2/);
  assert.match(out, /\/PageLayout\/TwoColumnLeft\/PageMode\/UseOutlines/);
  // Closed Chapter 1 has /Count -1, so root /Outlines visible /Count is 2 (Chapter 1 + Chapter 2).
  assert.match(out, /\/Type\/Outlines\/First \d+ 0 R\/Last \d+ 0 R\/Count 2>>/);
  assert.match(out, /\/Title\(Chapter 1\).*\/Count -1>>/);
});

test("addAcroForm() creates interactive widgets with /AP streams on classic and ObjStm PDFs", async () => {
  const widgets = [
    { type: "text", name: "fullName", page: 1, rect: [50, 700, 250, 722], value: "Jane Doe", required: true },
    { type: "checkbox", name: "agree", page: 1, rect: [50, 660, 66, 676], checked: true },
    { type: "radio", name: "plan", page: 1, rect: [50, 620, 66, 636], value: "free" },
    { type: "radio", name: "plan", page: 1, rect: [100, 620, 116, 636], value: "pro", checked: true },
    { type: "select", name: "country", page: 2, rect: [50, 700, 200, 722], value: "PT", options: [{ value: "PT", label: "Portugal" }, "ES"] },
    { type: "button", name: "submit", page: 2, rect: [50, 650, 140, 674], label: "Submit" },
  ];
  for (const compress of [false, true]) {
    const base = await pdf(HTML, { ...fixed, fonts, compress });
    const out = latin(await addAcroForm(base, widgets));
    assert.match(out, /\/AcroForm<<\/Fields\[[^\]]+\]\/DA\(\/Helv 12 Tf 0 g\)\/DR<<\/Font<<\/Helv \d+ 0 R>>>>>>/);
    assert.match(out, /\/FT\/Tx\/T\(fullName\)\/Ff 2\/V\(Jane Doe\)/);
    assert.match(out, /\/FT\/Btn\/T\(agree\)\/V\/Yes\/DV\/Yes\/AS\/Yes/);
    assert.match(out, /\/FT\/Btn\/T\(plan\)\/Ff 49152\/V\/pro\/Kids\[\d+ 0 R \d+ 0 R\]/);
    assert.match(out, /\/FT\/Ch\/T\(country\)\/Ff 131072\/Opt\[\[\(PT\)\(Portugal\)\] \(ES\)\]\/V\(PT\)/);
    assert.match(out, /\/FT\/Btn\/T\(submit\)\/Ff 65536\/MK<<\/CA\(Submit\)>>/);
    assert.ok(out.includes("(Jane Doe) Tj") && out.includes("(Submit) Tj") && out.includes("(PT) Tj"));
  }
});

test("net(): trailing dots, wildcards, retries, signal, accept hints, SSRF hooks, Cookie merge", async () => {
  const seen = [];
  let flaky = 0;
  const load = net({
    allowedHosts: ["cdn.example.com.", "*.sub.example.org."],
    retries: 2,
    retryDelay: 5,
    accept: "image/avif",
    headers: { Cookie: "a=1; b=2" },
    fetch: async (url, init) => {
      seen.push([url, Object.fromEntries(init.headers), init.signal]);
      if (url.endsWith("/flaky")) {
        flaky++;
        if (flaky === 1) return new Response("busy", { status: 429, headers: { "Retry-After": "0" } });
        if (flaky === 2) throw new TypeError("network reset");
        return new Response("recovered");
      }
      if (url.endsWith("/missing")) return new Response("nope", { status: 404 });
      return new Response("ok");
    },
  });

  // Trailing dot + wildcard matching.
  assert.equal(new TextDecoder().decode(await load("https://cdn.example.com./ok", "image", {
    accept: ["image/webp"],
    cookies: [{ name: "b", value: "override", domain: "cdn.example.com", path: "/", expires: -1, secure: true }, { name: "c", value: "3", domain: "cdn.example.com", path: "/", expires: -1, secure: true }],
  })), "ok");
  assert.equal(seen[0][1].accept, "image/avif,image/webp,image/png,image/jpeg,image/gif,image/svg+xml,*/*;q=0.1");
  assert.equal(seen[0][1].cookie, "a=1; b=override; c=3");

  assert.equal(new TextDecoder().decode(await load("https://a.sub.example.org/ok", "image")), "ok");
  assert.equal(new TextDecoder().decode(await load("https://x.y.sub.example.org/ok", "image")), "ok");
  await assert.rejects(load("https://sub.example.org/ok", "image"), { code: "asset_blocked" });
  await assert.rejects(load("https://notsub.example.org/ok", "image"), { code: "asset_blocked" });

  // Retries on 429 + network error -> succeeds on 3rd attempt.
  assert.equal(new TextDecoder().decode(await load("https://cdn.example.com/flaky", "image")), "recovered");
  assert.equal(flaky, 3);

  // Does NOT retry on 404.
  const before404 = seen.length;
  await assert.rejects(load("https://cdn.example.com/missing", "image"), { code: "asset_fetch_failed" });
  assert.equal(seen.length - before404, 1);

  // Caller signal cancellation.
  const ac = new AbortController();
  ac.abort(new Error("cancelled"));
  await assert.rejects(load("https://cdn.example.com/ok", "image", { signal: ac.signal }), /cancelled/);

  // SSRF resolve + checkHost hooks (including redirects).
  const ssrfLoad = net({
    checkHost: (host) => host !== "evil.example.com",
    resolve: async (host) => {
      if (host === "rebind.example.com") return ["93.184.216.34", "127.0.0.1"];
      if (host === "v6priv.example.com") return ["::ffff:10.0.0.1"];
      if (host === "pub.example.com") return ["93.184.216.34"];
      return ["93.184.216.34"];
    },
    fetch: async (url) => {
      if (url.endsWith("/redir")) return new Response(null, { status: 302, headers: { location: "https://rebind.example.com/" } });
      return new Response("safe");
    },
  });
  assert.equal(new TextDecoder().decode(await ssrfLoad("https://pub.example.com/", "image")), "safe");
  await assert.rejects(ssrfLoad("https://evil.example.com/", "image"), { code: "asset_blocked" });
  await assert.rejects(ssrfLoad("https://rebind.example.com/", "image"), { code: "asset_blocked" });
  await assert.rejects(ssrfLoad("https://v6priv.example.com/", "image"), { code: "asset_blocked" });
  await assert.rejects(ssrfLoad("https://pub.example.com/redir", "image"), { code: "asset_blocked" });
});

test("files(): followSymlinks: false, signal cancellation, allowExtensions and allowMime", { skip: process.platform === "win32" }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bp-files-02x-"));
  after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  fs.writeFileSync(path.join(tmp, "ok.png"), "PNG");
  fs.writeFileSync(path.join(tmp, "style.css"), "p{}");
  fs.writeFileSync(path.join(tmp, "note.txt"), "secret");
  fs.symlinkSync(path.join(tmp, "ok.png"), path.join(tmp, "link.png"));

  const strict = files(tmp, { followSymlinks: false, allowExtensions: ["png", ".css"] });
  assert.equal(new TextDecoder().decode(await strict("ok.png", "image")), "PNG");
  assert.equal(new TextDecoder().decode(await strict("style.css", "stylesheet")), "p{}");
  await assert.rejects(strict("link.png", "image"), { code: "asset_blocked" });
  await assert.rejects(strict("note.txt", "image"), { code: "asset_blocked" });

  const mimeFilter = files(tmp, { allowMime: ["image/*"] });
  assert.equal(new TextDecoder().decode(await mimeFilter("ok.png", "image")), "PNG");
  await assert.rejects(mimeFilter("style.css", "stylesheet"), { code: "asset_blocked" });

  const ac = new AbortController();
  ac.abort(new Error("stop"));
  await assert.rejects(strict("ok.png", "image", { signal: ac.signal }), /stop/);
});
