// Attachments, PDF/A and encryption. veraPDF, poppler and pdf.js were used by hand; these tests check the structure.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { ttf } from "./font.mjs";
import { objects, read } from "./read.mjs";

const latin = (b) => Buffer.from(b).toString("latin1");
const font = ttf({ widths: Object.fromEntries([..." ()-.124:=?GRabcdefghiklnorstuwxzßüöäéëÜ"].map((c) => [c, 500])), wide: true });
const fonts = [{ family: "F", data: font }];
const fixed = { tagged: false, metadata: { creationDate: null } };
const HTML = "<html lang=de><title>Rechnung (1)</title><body style='font-family:F'><h1>Rechnung</h1><p>Grüße <a href='https://example.com/?a=(1)'>link</a> <a href='#x'>in</a><p id=x>end";
const XML = "<rsm:CrossIndustryInvoice><rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:factur-x.eu:1p0:minimum</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext></rsm:CrossIndustryInvoice>";

/** Objects by number and the trailer, after checking the table, every offset, every length and every reference. */
function parse(bytes) {
  const t = latin(bytes);
  const at = +/startxref\n(\d+)\n%%EOF\n$/.exec(t)[1];
  if (!t.startsWith("xref\n", at)) {
    // The engine's own file with object streams, as the same objects without them.
    const objs = objects(bytes).map((o) => o && { dict: o.raw ? o.dict : o.dict.replace(/\n$/, ""), data: o.raw ?? null });
    while (/^<<\/Type\/ObjStm\//.test(objs.at(-1).dict)) objs.pop();
    return { objs, trailer: "" };
  }
  const [head, n] = /^xref\n0 (\d+)\n/.exec(t.slice(at));
  const objs = [null];
  for (let i = 1; i < +n; i++) {
    const line = t.slice(at + head.length + 20 * i, at + head.length + 20 * i + 20);
    assert.match(line, /^\d{10} 00000 n \n$/);
    const from = +line.slice(0, 10);
    assert.equal(t.slice(from, from + `${i} 0 obj\n`.length), `${i} 0 obj\n`);
    const end = t.indexOf("\nendobj\n", from);
    let dict = t.slice(from + `${i} 0 obj\n`.length, end), data = null;
    if (dict.endsWith("\nendstream")) {
      const size = +/\/Length +(\d+)/.exec(dict)[1];
      const start = dict.indexOf(">>stream\n") + 9;
      assert.equal(dict.length - 10 - start, size, `length of ${i}`);
      data = bytes.subarray(from + `${i} 0 obj\n`.length + start, from + `${i} 0 obj\n`.length + start + size);
      dict = dict.slice(0, start - 7);
    }
    objs.push({ dict, data });
  }
  const trailer = /trailer\n(<<.*>>)\nstartxref/.exec(t.slice(at))[1];
  assert.match(trailer, new RegExp(`^<</Size ${n}/Root 1 0 R/Info 4 0 R(.*/ID\\[<[\\da-f]{32}><[\\da-f]{32}>\\])?>>$`));
  for (const o of objs.slice(1)) for (const m of o.dict.matchAll(/(\d+) 0 R/g)) assert.ok(+m[1] > 0 && +m[1] < +n, `dangling ${m[1]}`);
  return { objs, trailer };
}

test("attachments leave the rest of the file as it was", async () => {
  const plain = parse(await pdf(HTML, { ...fixed, fonts, outline: true }));
  const files = [{ name: "z.txt", data: "last", description: "Zé" }, { name: "factur-x.xml", data: new TextEncoder().encode(XML), mimeType: "text/xml", relationship: "Data" }];
  const { objs } = parse(await pdf(HTML, { ...fixed, fonts, outline: true, attachments: files }));
  for (let i = 2; i < plain.objs.length; i++) assert.deepEqual(objs[i], plain.objs[i]);
  const catalog = objs[1].dict;
  // Sorted by name, in the name tree and in /AF.
  const [, a, b] = /\/AF\[(\d+) 0 R (\d+) 0 R\]/.exec(catalog);
  assert.match(catalog, new RegExp(`/EmbeddedFiles<</Names\\[<FEFF[\\dA-F]+>${a} 0 R<FEFF[\\dA-F]+>${b} 0 R\\]>>`, "i"));
  assert.match(objs[a].dict, /\/AFRelationship\/Data\//);
  assert.match(objs[b].dict, /\/AFRelationship\/Alternative\/Desc<FEFF005a00e9>/i);
  const file = objs[+/\/EF<<\/F (\d+)/.exec(objs[a].dict)[1]];
  assert.match(file.dict, /^<<\/Type\/EmbeddedFile\/Subtype\/text#2Fxml\/Params<<\/Size \d+\/ModDate\(D:\d{14}Z\)>>/i);
  assert.equal(latin(file.data), XML);
  await assert.rejects(pdf("x", { tagged: false, attachments: [{ name: "a", data: "b", relationship: "Data/JS" }] }), TypeError);
  await assert.rejects(pdf("x", { tagged: false, attachments: [{ data: "b" }] }), TypeError);
  await assert.rejects(pdf("x", { tagged: false, attachments: {} }), TypeError);
});

test("PDF/A", async () => {
  const { objs } = parse(await pdf(HTML, { tagged: false, fonts, metadata: { pdfa: "3u", author: "Ann & <Bob>", creationDate: new Date(Date.UTC(2026, 0, 2, 3, 4, 5)) }, attachments: [{ name: "factur-x.xml", data: XML }] }));
  const catalog = objs[1].dict;
  const meta = latin(objs[+/\/Metadata (\d+) 0 R/.exec(catalog)[1]].data);
  for (const part of ['pdfaid:part="3" pdfaid:conformance="U"', "<rdf:li xml:lang=\"x-default\">Rechnung (1)</rdf:li>", "<rdf:li>Ann &#38; &#60;Bob&#62;</rdf:li>",
    'xmp:CreateDate="2026-01-02T03:04:05Z"', 'pdf:Producer="blood-pdf"', 'fx:ConformanceLevel="MINIMUM"', 'fx:DocumentFileName="factur-x.xml"', "<rdf:li>de</rdf:li>"]) {
    assert.ok(meta.includes(part), part);
  }
  const profile = objs[+/\/DestOutputProfile (\d+) 0 R/.exec(catalog)[1]];
  assert.equal(latin(profile.data.subarray(36, 40)), "acsp");
  assert.equal(new DataView(profile.data.buffer, profile.data.byteOffset).getUint32(0), profile.data.length);
  for (const o of objs.slice(1)) {
    if (o.dict.startsWith("<</Type/Page/")) assert.match(o.dict, /\/Resources 3 0 R/);
    assert.doesNotMatch(o.dict, /\/Subtype\/Link\/(?!F 4\/)/);
  }
  // Without attachments, `true` is PDF/A-2b, which allows none.
  // A no-break space is a space for PDF readers: the first letter that the font maps is U+0020.
  const f = ttf({ widths: { a: 500, b: 500, " ": 250, "\u00a0": 250 } });
  const small = objects(await pdf("<p style=font-family:F>a&nbsp;b", { tagged: false, fonts: [{ family: "F", data: f }] })).map((o) => Buffer.from(o?.data ?? "")).find((d) => d.includes("cmap"));
  assert.equal(small.readUInt16BE(small.readUInt32BE(small.indexOf("cmap") + 8) + 12 + 14), 32);
  const two = parse(await pdf(HTML, { tagged: false, fonts, metadata: { pdfa: true } })).objs;
  assert.match(latin(two[+/\/Metadata (\d+) 0 R/.exec(two[1].dict)[1]].data), /pdfaid:part="2" pdfaid:conformance="B"/);
  await assert.rejects(pdf(HTML, { tagged: false, fonts, metadata: { pdfa: "2b" }, attachments: [{ name: "a", data: "b" }] }), /PDF\/A-2/);
  await assert.rejects(pdf("<p>x", { tagged: false, metadata: { pdfa: "3b" } }), /"Times-Roman"/);
  await assert.rejects(pdf(HTML, { tagged: false, fonts, metadata: { pdfa: "1b" } }), TypeError);
  await assert.rejects(pdf(HTML, { tagged: false, fonts, metadata: { pdfa: "3b" }, encryption: {} }), RangeError);
});

// ── an independent reader for AES-256 (revision 6) ──────────────────────────

function hash(password, salt, udata) {
  let k = crypto.createHash("sha256").update(Buffer.concat([password, salt, udata])).digest();
  for (let round = 1; ; round++) {
    const c = crypto.createCipheriv("aes-128-cbc", k.subarray(0, 16), k.subarray(16, 32)).setAutoPadding(false);
    const e = Buffer.concat([c.update(Buffer.concat(Array(64).fill(Buffer.concat([password, k, udata])))), c.final()]);
    k = crypto.createHash(["sha256", "sha384", "sha512"][e.subarray(0, 16).reduce((a, b) => a + b) % 3]).update(e).digest();
    if (round >= 64 && e[e.length - 1] <= round - 32) return k.subarray(0, 32);
  }
}
const aes = (key, data, iv = Buffer.alloc(16), pad = false) => {
  const d = crypto.createDecipheriv(key.length === 32 ? "aes-256-cbc" : "aes-128-cbc", key, iv).setAutoPadding(pad);
  return Buffer.concat([d.update(data), d.final()]);
};
const unhex = (s) => Buffer.from(s, "hex");

/** The file key for a password, or null; as owner or as user. */
function open(dict, password) {
  const get = (k) => unhex(new RegExp(`/${k}<([\\da-f]+)>`).exec(dict)[1]);
  const [U, O] = [get("U"), get("O")];
  const pw = Buffer.from(password.normalize("NFKC"));
  if (hash(pw, O.subarray(32, 40), U).equals(O.subarray(0, 32))) return aes(hash(pw, O.subarray(40, 48), U), get("OE"));
  if (hash(pw, U.subarray(32, 40), Buffer.alloc(0)).equals(U.subarray(0, 32))) return aes(hash(pw, U.subarray(40, 48), Buffer.alloc(0)), get("UE"));
  return null;
}

const decrypt = (key, data) => aes(key, data.subarray(16), data.subarray(0, 16), true);

test("encryption: passwords, permissions, and every string and stream", async () => {
  const html = HTML + "<img src=p.png><div style='break-before:page'>two</div>";
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM/////w8AH+4F+7C4l8kAAAAASUVORK5CYII=", "base64");
  const o = { ...fixed, fonts, outline: true, compress: true, assets: { "p.png": PNG }, metadata: { author: "Zoë", creationDate: null } };
  const plain = parse(await pdf(html, o)).objs;
  const att = [{ name: "a.txt", data: "attached" }];
  const encryption = { userPassword: "öffnen", ownerPassword: "owner", permissions: { printing: "lowResolution", copying: true } };
  const { objs, trailer } = parse(await pdf(html, { ...o, attachments: att, encryption }));
  const dict = objs[+/\/Encrypt (\d+) 0 R/.exec(trailer)[1]].dict;
  assert.match(dict, /^<<\/Filter\/Standard\/V 5\/R 6\/Length 256\/CF<<\/StdCF<<\/CFM\/AESV3\/Length 32\/AuthEvent\/DocOpen>>>>\/StmF\/StdCF\/StrF\/StdCF\//);
  const key = open(dict, "öffnen");
  assert.ok(key && open(dict, "owner").equals(key));
  assert.equal(open(dict, "wrong"), null);
  assert.equal(open(dict, ""), null);
  const perms = aes(key, unhex(/\/Perms<([\da-f]+)>/.exec(dict)[1]));
  const P = perms.readInt32LE(0);
  assert.equal(latin(perms.subarray(8, 12)), "Tadb");
  assert.equal(P, +/\/P (-?\d+)/.exec(dict)[1]);
  assert.deepEqual([4, 8, 16, 32, 2048].map((bit) => !!(P & bit)), [true, false, true, false, false]);
  // Decrypted, each object of the plain file is there as it was.
  const clear = (s) => s.replace(/<([\da-f]{32,})>/g, (_, h) => {
    const b = decrypt(key, unhex(h));
    return /^[ -~]*$/.test(latin(b)) && !/[()\\]/.test(latin(b)) ? `(${latin(b)})` : `<${b.toString("hex").toUpperCase()}>`;
  });
  const norm = (s) => s.replace(/\/Length +\d+/, "/Length").replace(/<FEFF([\dA-F]+)>/gi, (m) => m.toUpperCase()).replace(/\((?:\\.|[^\\)])*\)/g, (m) => {
    const b = Buffer.from(m.slice(1, -1).replace(/\\(.)/g, "$1"), "latin1");
    return /^[ -~]*$/.test(latin(b)) && !/[()\\]/.test(latin(b)) ? `(${latin(b)})` : `<${b.toString("hex").toUpperCase()}>`;
  });
  for (let i = 2; i < plain.length; i++) {
    assert.equal(norm(clear(objs[i].dict)), norm(plain[i].dict), `object ${i}`);
    if (plain[i].data) assert.deepEqual(decrypt(key, objs[i].data), Buffer.from(plain[i].data), `stream ${i}`);
  }
  assert.match(objs[1].dict, /\/Extensions<<\/ADBE<<\/BaseVersion\/1\.7\/ExtensionLevel 8>>>>/);
  const file = objs.find((x) => x?.dict.startsWith("<</Type/EmbeddedFile"));
  assert.equal(latin(decrypt(key, file.data)), "attached");
  // No password to open, and the owner's password chosen for the user's.
  const none = parse(await pdf("<p>x", { tagged: false, encryption: { permissions: { printing: false } } }));
  const d = none.objs[+/\/Encrypt (\d+) 0 R/.exec(none.trailer)[1]].dict;
  assert.ok(open(d, ""));
  assert.equal(+/\/P (-?\d+)/.exec(d)[1] & 4, 0);
  await assert.rejects(pdf("<p>x", { tagged: false, encryption: { userPassword: "a\nb" } }), /control characters/);
});

test("signing: the callback gets the digest of everything but the signature, which goes where it was kept", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 });
  // A PKCS #1 signature made from the digest alone checks against the signed bytes only if the digest is theirs.
  const info = Buffer.from("3031300d060960864801650304020105000420", "hex");
  const sign = (d) => new Uint8Array(crypto.privateEncrypt({ key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.concat([info, d])));
  for (const extra of [{}, { attachments: [{ name: "a.txt", data: "x" }], metadata: { pdfa: "3b", creationDate: null } }, { encryption: { userPassword: "u" } }]) {
    const bytes = await pdf(HTML, { ...fixed, fonts, ...extra, sign });
    const { objs } = parse(bytes);
    const t = latin(bytes);
    const [a, b, c, d] = /\/ByteRange\[(\d+) (\d+) (\d+) (\d+) *\]/.exec(t).slice(1).map(Number);
    assert.ok(a === 0 && c + d === bytes.length && t[b] === "<" && t[c - 1] === ">");
    const hex = t.slice(b + 1, c - 1);
    assert.equal(hex.length, 16384);
    const signed = Buffer.concat([bytes.subarray(a, b), bytes.subarray(c)]);
    // A signature of this key has 128 bytes, the last of which may be 0 like the padding.
    assert.match(hex.slice(256), /^0+$/);
    assert.ok(crypto.verify("sha256", signed, publicKey, Buffer.from(hex.slice(0, 256), "hex")));
    const field = objs.find((o) => o?.dict.includes("/FT/Sig"));
    assert.match(field.dict, /\/Subtype\/Widget\/FT\/Sig\/T.+\/V (\d+) 0 R\/Rect\[0 0 0 0\]\/F 132\/P 5 0 R/);
    assert.match(objs[5].dict, new RegExp(`/Annots\\[${objs.indexOf(field)} 0 R`));
    assert.match(objs[1].dict, new RegExp(`/AcroForm<</Fields\\[${objs.indexOf(field)} 0 R\\]/SigFlags 3>>`));
  }
  await assert.rejects(pdf("x", { tagged: false, sign: () => new Uint8Array(9000) }), /8192/);
  await assert.rejects(pdf("x", { tagged: false, sign: true }), TypeError);
});

test("tagged PDF: spans beyond the end of a table are cut to its rows and columns", async () => {
  const spans = async (html) => parse(await pdf(html, { ...fixed, fonts, tagged: true, compress: false })).objs
    .filter((o) => /\/S\/T[HD]/.test(o?.dict)).map((o) => ["Col", "Row"].map((k) => +(new RegExp(`/${k}Span (\\d+)`).exec(o.dict)?.[1] ?? 1)).join("x"));
  assert.deepEqual(await spans("<table><tr><th rowspan=5>a<td colspan=9>b<tr><td>c<td>d</table>"), ["1x2", "2x1", "1x1", "1x1"]);
  // Nor does a cell go on in the next group of rows.
  assert.deepEqual(await spans("<table><tbody><tr><td rowspan=3>a<td>b<tbody><tr><td rowspan=0>c<td>d<tr><td>e</table>"), ["1x1", "1x1", "1x2", "1x1", "1x1"]);
  assert.deepEqual(await spans("<table><tr><td colspan=3>only<tr><td colspan=3 style=display:block>wide</table>"), ["1x1", "1x1"]);
});

test("tagged PDF: text that the page makes itself can stand loose in a table", async () => {
  for (const [html, words] of [
    ["<input style=display:inline-table>", []],
    ["<input type=submit style=display:table>", ["Submit"]],
    ["<div style='display:table-row;text-transform:uppercase'>four</div>", ["FOUR"]],
  ]) {
    const { pages } = read(await pdf(html, { ...fixed, tagged: true }));
    assert.deepEqual(pages[0].text.map((t) => t.s).filter((s) => s.trim()), words);
  }
});

test("tagged PDF: structure tree, marked content, repeating table heads, links, lists and alt text", async () => {
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4z8DA8B+MgBgAHfAD/dPQfSYAAAAASUVORK5CYII=";
  const rows = Array.from({ length: 24 }, (_, i) => `<tr><th scope="row">R${i}</th><td>V${i}</td></tr>`).join("");
  const doc = `<html lang="en"><title>Tagged</title><style>body{font:14px F}th,td{border:1px solid #999;padding:4px}</style>
    <h1>Heading</h1>
    <p>Hello <a href="https://example.org/">link</a> <span lang="de">Welt</span>.</p>
    <ul><li>Item A</li><li>Item B</li></ul>
    <ol><li>First</li></ol>
    <figure><img alt="Red dot" src="${PNG}" width="20" height="20"><figcaption>Cap</figcaption></figure>
    <img alt="" src="${PNG}" width="10" height="10">
    <table><thead><tr><th>Name</th><th>Val</th></tr></thead><tbody><tr><td colspan="2">Wide</td></tr>${rows}</tbody></table>`;
  const bytes = await pdf(doc, { ...fixed, fonts, tagged: true, compress: false, height: 350, printBackground: true });
  const { objs } = parse(bytes);
  assert.match(objs[1].dict, /\/MarkInfo<<\/Marked true>>\/StructTreeRoot (\d+) 0 R/);
  const rootId = +/\/StructTreeRoot (\d+) 0 R/.exec(objs[1].dict)[1];
  assert.match(objs[rootId].dict, /^<<\/Type\/StructTreeRoot\/K (\d+) 0 R\/ParentTree (\d+) 0 R\/ParentTreeNextKey (\d+)>>$/);
  const roles = objs.filter((o) => o && /^<<(?:\/Type\/StructElem)?\/S\//.test(o.dict)).map((o) => /\/S\/(\w+)/.exec(o.dict)[1]);
  for (const r of ["Document", "H1", "P", "Link", "Span", "L", "LI", "Lbl", "LBody", "Figure", "Caption", "Table", "THead", "TBody", "TR", "TH", "TD"]) {
    assert.ok(roles.includes(r), `missing role ${r}`);
  }
  // Decorative image (alt="") is an artifact: only one Figure exists.
  assert.equal(roles.filter((r) => r === "Figure").length, 1);
  const fig = objs.find((o) => o?.dict.includes("/S/Figure"));
  assert.match(fig.dict, /\/Alt<FEFF00520065006400200064006F0074>/i);
  // Table header repeats visually across pages, but TH "Name"/"Val" appear once in structure (2 column TH + 24 row TH).
  assert.equal(roles.filter((r) => r === "TH").length, 26);
  const thCol = objs.find((o) => o?.dict.includes("/S/TH") && o.dict.includes("/Scope/Column"));
  const thRow = objs.find((o) => o?.dict.includes("/S/TH") && o.dict.includes("/Scope/Row"));
  const tdSpan = objs.find((o) => o?.dict.includes("/S/TD") && o.dict.includes("/ColSpan 2"));
  assert.ok(thCol && thRow && tdSpan);
  // Second page paints the repeated table head inside /Artifact BMC via Form XObject /R0 Do.
  const pages = objs.filter((o) => o?.dict.startsWith("<</Type/Page/"));
  assert.ok(pages.length >= 2);
  for (const p of pages) assert.match(p.dict, /\/StructParents \d+\/Tabs\/S/);
  const p2stream = latin(objs[+/\/Contents (\d+) 0 R/.exec(pages[1].dict)[1]].data);
  assert.match(p2stream, /\/Artifact BMC[\s\S]*\/R0 Do/);
  // Link is an indirect annotation with /F 4, /Contents, /StructParent and an OBJR in the Link struct elem.
  const linkAnnot = objs.find((o) => o?.dict.includes("/Subtype/Link"));
  assert.match(linkAnnot.dict, /\/F 4\/Border\[0 0 0\]\/Rect\[.*\]\/Contents<FEFF[^>]+>\/StructParent \d+/);
  const linkElem = objs.find((o) => o?.dict.includes("/S/Link"));
  assert.match(linkElem.dict, new RegExp(`/Type/OBJR/Obj ${objs.indexOf(linkAnnot)} 0 R/Pg 5 0 R`));
  // Compressed tagged PDF packs structure objects into object streams cleanly.
  const packed = await pdf(doc, { ...fixed, fonts, tagged: true, compress: true, height: 350 });
  assert.ok(Buffer.from(packed).includes("/ObjStm"));
  assert.ok(packed.length < bytes.length / 2);
});

test("tagged PDF: cells share one text object, nesting stays balanced, and packed object streams round-trip", async () => {
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4z8DA8B+MgBgAHfAD/dPQfSYAAAAASUVORK5CYII=";
  const doc = `<style>td{padding:2px 6px}.u{text-decoration:underline}.clip{background:linear-gradient(red,blue);-webkit-background-clip:text;color:transparent}</style>
    <table>
      <tr><td>A1</td><td>B1</td><td>C1</td><td>D1</td></tr>
      <tr><td>A2</td><td class=u>Under</td><td class=clip>Grad</td><td><img src="${PNG}" alt="dot" width=8 height=8></td></tr>
      <tr><td><a href="https://example.org/">Link</a></td><td>B3</td><td>C3</td><td>D3</td></tr>
    </table>`;
  for (const compress of [false, true]) {
    const bytes = await pdf(doc, { format: "A4", tagged: true, compress, printBackground: true });
    const parsed = read(bytes);
    assert.deepEqual(parsed.pages[0].text.map((t) => t.s), ["A1", "B1", "C1", "D1", "A2", "Under", "Grad", "Link", "B3", "C3", "D3"]);
    const objs = parsed.objs;
    const p1 = objs[+/\/Contents (\d+) 0 R/.exec(objs[5].dict)[1]].data;
    const stream = latin(p1);
    // Row 1 shares a single BT...ET containing all four /TD BDC...EMC sequences.
    assert.match(stream, /BT\n\/TD<<\/MCID 0>>BDC\n[\s\S]*?EMC\n\/TD<<\/MCID 1>>BDC\n[\s\S]*?EMC\n\/TD<<\/MCID 2>>BDC\n[\s\S]*?EMC\n\/TD<<\/MCID 3>>BDC\n[\s\S]*?EMC\nET\n/);
    // Verify strict nesting of BT/ET and BMC/BDC/EMC across the entire content stream.
    const stack = [];
    for (const [op] of stream.matchAll(/\b(?:BT|ET|BMC|BDC|EMC)\b/g)) {
      if (op === "BT") stack.push("T");
      else if (op === "ET") assert.equal(stack.pop(), "T", "ET crossed a marked-content boundary");
      else if (op === "BMC" || op === "BDC") stack.push("M");
      else if (op === "EMC") assert.equal(stack.pop(), "M", "EMC crossed a BT/ET boundary");
    }
    assert.equal(stack.length, 0, "unclosed BT or marked-content sequence");
    // Leaf TD elements omit optional /Type/StructElem and use scalar /K N.
    const tds = objs.filter((o) => o && /^<<\/S\/TD\//.test(o.dict));
    assert.equal(tds.length, 12);
    assert.ok(tds.some((o) => /\/K \d+>>/.test(o.dict)));
  }
});

test("tagged PDF: a repeated table foot in a header template gets its form", async () => {
  const bytes = await pdf("<p>x", { tagged: true, compress: false, displayHeaderFooter: true, headerTemplate: '<o style="columns:2"><table><tfoot><th>F' });
  const t = latin(bytes);
  for (const [, r] of t.matchAll(/\/R(\d+) Do/g)) assert.match(t, new RegExp(`/XObject<<[^>]*/R${r} \\d+ 0 R`));
});

test("tagged PDF: empty cells count, so that the others stay in their columns", async () => {
  const bytes = await pdf("<table><tr><th>a<th>b<th>c<tr><td><td>1<td></table><table><tr><td><td></table>", { tagged: true, compress: false });
  const t = latin(bytes);
  assert.equal(t.match(/\/S\/TD\b/g).length, 3);
  assert.equal(t.match(/\/S\/TR\b/g).length, 2);
});

test("PDF/UA and signing together with PDF/UA", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 });
  const info = Buffer.from("3031300d060960864801650304020105000420", "hex");
  const sign = (d) => new Uint8Array(crypto.privateEncrypt({ key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.concat([info, d])));
  // Rejects unembedded standard fonts and rejects tagged: false with pdfua: true.
  await assert.rejects(pdf("<p>x", { tagged: false, metadata: { pdfua: true } }), RangeError);
  await assert.rejects(pdf("<p>x", { tagged: true, metadata: { pdfua: true } }), /PDF\/UA needs every font/);
  // Without <title> or lang, PDF/UA supplies DisplayDocTitle, dc:title and /Lang(und).
  const minimal = parse(await pdf("<body style='font-family:F'><p>hi</p></body>", { ...fixed, tagged: true, fonts, metadata: { pdfua: true, creationDate: null } }));
  assert.match(minimal.objs[1].dict, /\/ViewerPreferences<<\/DisplayDocTitle true>>/);
  assert.match(minimal.objs[1].dict, /\/Lang\(und\)/);
  const minMeta = latin(minimal.objs[+/\/Metadata (\d+) 0 R/.exec(minimal.objs[1].dict)[1]].data);
  assert.ok(minMeta.includes('pdfuaid:part="1"') && !minMeta.includes("pdfaid:part") && minMeta.includes(">Document<"));
  // Combined PDF/UA + PDF/A-2b + sign: extension schema for pdfuaid, Form struct element with OBJR and valid signature.
  const bytes = await pdf(HTML, { ...fixed, tagged: true, fonts, metadata: { pdfua: true, pdfa: "2b", creationDate: null }, sign });
  const { objs } = parse(bytes);
  const meta = latin(objs[+/\/Metadata (\d+) 0 R/.exec(objs[1].dict)[1]].data);
  assert.ok(meta.includes('pdfuaid:part="1"') && meta.includes('pdfaid:part="2"') && meta.includes("<pdfaSchema:prefix>pdfuaid</pdfaSchema:prefix>"));
  const field = objs.find((o) => o?.dict.includes("/FT/Sig"));
  assert.match(field.dict, /\/TU\(Signature\)\/StructParent (\d+)/);
  const form = objs.find((o) => o?.dict.includes("/S/Form/"));
  assert.match(form.dict, new RegExp(`/Type/OBJR/Obj ${objs.indexOf(field)} 0 R/Pg 5 0 R`));
  const t = latin(bytes);
  const [a, b, c, d] = /\/ByteRange\[(\d+) (\d+) (\d+) (\d+) *\]/.exec(t).slice(1).map(Number);
  assert.ok(crypto.verify("sha256", Buffer.concat([bytes.subarray(a, b), bytes.subarray(c)]), publicKey, Buffer.from(t.slice(b + 1, b + 257), "hex")));
});

test("post() falls back to node:crypto when globalThis.crypto is missing", async () => {
  const plain = await pdf("<p>x", { ...fixed, compress: false });
  const desc = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
  try {
    const { post } = await import("../js/post.js?nocrypto");
    const locked = await post(plain, { encryption: { userPassword: "pw" } });
    assert.match(latin(locked), /\/Encrypt \d+ 0 R/);
  } finally {
    Object.defineProperty(globalThis, "crypto", desc);
  }
});
