// Work on the finished PDF, loaded only when an option asks for it: attachments, PDF/A, AES-256 encryption and signing.
// It reads only what the engine writes: one classic cross-reference table, direct /Length and no object streams.

import { bytesOf as bytes } from "./engine.js";

const encoder = new TextEncoder();
const latin1 = (b) => {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
  return s;
};
const bin = (s) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
};
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const concat = (list) => {
  const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of list) out.set(b, (at += b.length) - b.length);
  return out;
};
const text = (s) => {
  let h = "<FEFF";
  for (let i = 0; i < (s = String(s)).length; i++) h += s.charCodeAt(i).toString(16).padStart(4, "0");
  return h + ">";
};
let wc;
const random = (n) => wc.getRandomValues(new Uint8Array(n));

/** The objects of the file by number: `[dictionary, stream data or null]`. */
function read(pdf) {
  const at = +/startxref\s+(\d+)/.exec(latin1(pdf.subarray(-40)))[1];
  const head = latin1(pdf.subarray(at, at + 40));
  const first = at + head.indexOf("\n", 5) + 1;
  const list = [];
  for (let k = 1; k < +/^xref\n0 (\d+)/.exec(head)[1]; k++) {
    const off = +latin1(pdf.subarray(first + 20 * k, first + 20 * k + 10));
    if (off) list.push([k, off]);
  }
  list.sort((a, b) => a[1] - b[1]);
  const objects = [];
  list.forEach(([id, from], n) => {
    const raw = pdf.subarray(from, n + 1 < list.length ? list[n + 1][1] : at);
    const start = latin1(raw.subarray(0, 20)).indexOf("obj\n") + 4;
    if (latin1(raw.subarray(-18)) !== "\nendstream\nendobj\n") {
      objects[id] = [latin1(raw.subarray(start, raw.length - 8)), null];
      return;
    }
    // The engine writes /Length last, right before the data.
    let dict, m;
    for (let w = 512; !(m = /\/Length +(\d+)>>stream\n/.exec((dict = latin1(raw.subarray(start, start + w))))); w *= 8) {
      if (w > raw.length) throw new Error("blood-pdf: unexpected object " + id);
    }
    const end = start + m.index + m[0].length;
    if (end + +m[1] + 18 !== raw.length) throw new Error("blood-pdf: unexpected object " + id);
    objects[id] = [dict.slice(0, end - start - 7), raw.subarray(end, end + +m[1])];
  });
  return { objects, head: pdf.subarray(0, list[0][1]) };
}

// ── PDF/A

/** A small sRGB profile (ICC 2.1, gamma 2.2), made here so that no file or licence is needed. */
function icc() {
  const tags = ["desc", "cprt", "wtpt", "rXYZ", "gXYZ", "bXYZ", "rTRC", "gTRC", "bTRC"];
  const xyz = [[0.9642, 1, 0.8249], [0.4361, 0.2225, 0.0139], [0.3851, 0.7169, 0.0971], [0.1431, 0.0606, 0.7142]];
  const out = new Uint8Array(448), v = new DataView(out.buffer);
  const put = (at, s) => out.set(bin(s), at);
  const fixed = (at, list) => list.forEach((x, k) => v.setInt32(at + 4 * k, Math.round(x * 65536)));
  let at = 132 + tags.length * 12;
  tags.forEach((name, i) => {
    let len = i > 6 ? 14 : 20;
    const from = i > 6 ? at - 16 : at;
    if (i === 0) put(at, "desc\0\0\0\0\0\0\0\x05sRGB"), (len = 95);
    else if (i === 1) put(at, "text\0\0\0\0PD"), (len = 11);
    else if (i < 6) put(at, "XYZ "), fixed(at + 8, xyz[i - 2]);
    else if (i === 6) put(at, "curv\0\0\0\0\0\0\0\x01\x02\x33"), (len = 14);
    put(132 + i * 12, name);
    v.setUint32(136 + i * 12, from);
    v.setUint32(140 + i * 12, len);
    if (i < 7) at += (len + 3) & ~3;
  });
  v.setUint32(0, at);
  v.setUint32(8, 0x02100000);
  put(12, "mntrRGB XYZ \x07\xea\0\x01\0\x01");
  put(36, "acsp");
  fixed(68, xyz[0]);
  v.setUint32(128, tags.length);
  return out.subarray(0, at);
}

const xml = (s) => s.replace(/[\0-\x08\v\f\x0e-\x1f]/g, "").replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");

/** A text string of a dictionary. */
function value(dict, key) {
  const m = new RegExp("/" + key + "(?:<FEFF([\\dA-Fa-f]*)>|\\(((?:\\\\.|[^\\\\)])*)\\))").exec(dict);
  if (!m) return "";
  if (m[2] != null) return xml(m[2].replace(/\\(.)/g, "$1"));
  return xml(String.fromCharCode(...(m[1].match(/..../g) ?? []).map((h) => parseInt(h, 16))));
}

/** The Factur-X profile that the invoice names. */
function profile(data) {
  const id = /GuidelineSpecifiedDocumentContextParameter>\s*<[^>]*ID>([^<]*)/.exec(latin1(data.subarray(0, 8192)))?.[1] ?? "";
  for (const name of ["xrechnung", "extended", "basicwl", "basic", "minimum"]) if (id.includes(name)) return name.toUpperCase().replace("WL", " WL");
  return "EN 16931";
}

function xmp(info, lang, level, invoice, pdfua) {
  let [title, author, subject, keywords, creator, producer] = ["Title", "Author", "Subject", "Keywords", "Creator", "Producer"].map((k) => value(info, k));
  if (pdfua && !title) title = "Document";
  const d = /D:(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)/.exec(info);
  const dc = (tag, list, v) => (v ? `<dc:${tag}><rdf:${list}><rdf:li${list === "Alt" ? ' xml:lang="x-default"' : ""}>${v}</rdf:li></rdf:${list}></dc:${tag}>` : "");
  const ns = "urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#", aiim = "http://www.aiim.org/pdfa/ns/", uans = "http://www.aiim.org/pdfua/ns/id/";
  const li = (p, ps) => `<rdf:li rdf:parseType="Resource">${ps.map(([k, v]) => `<pdfa${p}:${k}>${v}</pdfa${p}:${k}>`).join("")}</rdf:li>`;
  const prop = (n, t = "Text", c = "external") => li("Property", [["name", n], ["valueType", t], ["category", c], ["description", n]]);
  const sc = (s, u, p, ps) => li("Schema", [["schema", s], ["namespaceURI", u], ["prefix", p], ["property", `<rdf:Seq>${ps}</rdf:Seq>`]]);
  const ext = (level && invoice ? sc("Factur-X", ns, "fx", ["DocumentFileName", "DocumentType", "Version", "ConformanceLevel"].map((n) => prop(n)).join("")) : "") +
    (level && pdfua ? sc("PDF/UA", uans, "pdfuaid", prop("part", "Integer", "internal")) : "");
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
    `<rdf:Description rdf:about=""${level ? ` xmlns:pdfaid="${aiim}id/" pdfaid:part="${level[0]}" pdfaid:conformance="${level[1].toUpperCase()}"` : ""}${pdfua ? ` xmlns:pdfuaid="${uans}" pdfuaid:part="1"` : ""} ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" ` +
    `pdf:Producer="${producer}"${keywords ? ` pdf:Keywords="${keywords}"` : ""}${creator ? ` xmp:CreatorTool="${creator}"` : ""}` +
    `${d ? ` xmp:CreateDate="${d[1]}-${d[2]}-${d[3]}T${d[4]}:${d[5]}:${d[6]}Z"` : ""}>${dc("title", "Alt", title)}${dc("creator", "Seq", author)}${dc("description", "Alt", subject)}${dc("language", "Bag", lang)}</rdf:Description>` +
    (invoice ? `<rdf:Description rdf:about="" xmlns:fx="${ns}" fx:DocumentType="INVOICE" fx:DocumentFileName="${xml(invoice.name)}" fx:Version="1.0" fx:ConformanceLevel="${profile(invoice.data)}"/>` : "") +
    (ext ? `<rdf:Description rdf:about="" xmlns:pdfaExtension="${aiim}extension/" xmlns:pdfaSchema="${aiim}schema#" xmlns:pdfaProperty="${aiim}property#"><pdfaExtension:schemas><rdf:Bag>${ext}</rdf:Bag></pdfaExtension:schemas></rdf:Description>` : "") +
    `</rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
}

// ── encryption: ISO 32000-2, AES-256, revision 6

const subtle = () => wc.subtle;
const aesKey = (raw) => subtle().importKey("raw", raw, "AES-CBC", false, ["encrypt"]);
const aes = async (key, iv, data) => new Uint8Array(await subtle().encrypt({ name: "AES-CBC", iv }, key, data));
/** CBC without padding, for whole blocks: WebCrypto always adds a block, which is dropped. */
const aesRaw = async (raw, iv, data) => (await aes(await aesKey(raw), iv, data)).subarray(0, data.length);

/** Algorithm 2.B. */
async function hash(password, salt, udata) {
  let k = new Uint8Array(await subtle().digest("SHA-256", concat([password, salt, udata])));
  for (let round = 1; ; round++) {
    const unit = concat([password, k, udata]);
    const k1 = new Uint8Array(unit.length * 64);
    for (let i = 0; i < 64; i++) k1.set(unit, i * unit.length);
    const e = await aesRaw(k.subarray(0, 16), k.subarray(16, 32), k1);
    const sum = e.subarray(0, 16).reduce((a, b) => a + b);
    k = new Uint8Array(await subtle().digest(["SHA-256", "SHA-384", "SHA-512"][sum % 3], e));
    if (round >= 64 && e[e.length - 1] <= round - 32) return k.subarray(0, 32);
  }
}

// The slow hashes depend only on the passwords and their salts, so they are made once per pair of passwords. Files with
// the same passwords then share O and U, which tells that they do, but nothing more.
const kept = new Map();

async function keys(user, owner) {
  const id = hex(user) + "/" + hex(owner);
  let k = kept.get(id);
  if (!k) {
    const none = new Uint8Array(0), [uv, uk, ov, ok] = [random(8), random(8), random(8), random(8)];
    const [u, ue] = await Promise.all([hash(user, uv, none), hash(user, uk, none)]);
    const U = concat([u, uv, uk]);
    const [o, oe] = await Promise.all([hash(owner, ov, U), hash(owner, ok, U)]);
    kept.set(id, (k = { U, O: concat([o, ov, ok]), ue, oe }));
    if (kept.size > 16) kept.delete(kept.keys().next().value);
  }
  return k;
}

/** Literal and hexadecimal strings of a dictionary: `[from, to]`. */
function strings(s) {
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const from = i;
    if (s[i] === "(") {
      for (let depth = 0; i < s.length; i++) {
        if (s[i] === "\\") i++;
        else if (s[i] === "(") depth++;
        else if (s[i] === ")" && !--depth) break;
      }
      out.push([from, i + 1]);
    } else if (s[i] === "<") {
      if (s[i + 1] === "<") i++;
      else if ((i = s.indexOf(">", i)) < 0) throw new Error("blood-pdf: unexpected string");
      else out.push([from, i + 1]);
    }
  }
  return out;
}

function stringBytes(s) {
  if (s[0] === "<") return Uint8Array.from((s.slice(1, -1).replace(/\s/g, "") + "0").match(/../g) ?? [], (h) => parseInt(h, 16));
  const map = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
  return bin(s.slice(1, -1).replace(/\\([0-7]{1,3}|[^])/g, (_, e) => (e < "8" && e >= "0" ? String.fromCharCode(parseInt(e, 8) & 255) : map[e] ?? e)));
}

// ── all at once

const RELATIONS = ["Data", "Alternative", "Source", "Supplement", "Unspecified"];

/**
 * Writes the PDF anew with attachments, PDF/A and encryption, as `options` asks.
 * @param {Uint8Array} pdf
 */
export async function post(pdf, { attachments = [], metadata, encryption, sign } = {}) {
  if (!wc) {
    const mod = "node:crypto";
    wc = globalThis.crypto ?? (globalThis.process?.versions?.node && (await import(/* @vite-ignore */ /* webpackIgnore: true */ mod)).webcrypto);
    if (!wc) throw new Error("blood-pdf: this runtime has no Web Crypto API");
  }
  const { objects, head } = read(pdf);
  const add = (dict, data = null) => objects.push([dict, data]) - 1;
  let catalog = objects[1][0].slice(0, -2);
  const pdfa = metadata?.pdfa, pdfua = !!metadata?.pdfua;
  const level = !pdfa ? "" : pdfa === true ? (attachments.length ? "3b" : "2b") : String(pdfa).toLowerCase();
  if (level && !/^[23][bu]$/.test(level)) throw new TypeError(`blood-pdf: unknown metadata.pdfa "${pdfa}"; use "2b", "2u", "3b" or "3u"`);
  if (level[0] === "2" && attachments.length) throw new TypeError('blood-pdf: PDF/A-2 allows no attachments; use metadata.pdfa "3b"');
  const now = new Date().toISOString().replace(/\..*|[-:T]/g, "");
  let invoice;
  const files = [...attachments].map((a) => {
    if (!a?.name || typeof a.name !== "string") throw new TypeError("blood-pdf: an attachment needs a name");
    if (a.data == null) throw new TypeError(`blood-pdf: the attachment "${a.name}" has no data`);
    const relation = a.relationship ?? "Alternative";
    if (!RELATIONS.includes(relation)) throw new TypeError(`blood-pdf: unknown relationship "${relation}"`);
    const data = bytes(a.data, `attachment "${a.name}"`);
    if (/^(factur-x|xrechnung)\.xml$/i.test(a.name)) invoice ??= { name: a.name, data };
    const type = String(a.mimeType ?? "application/octet-stream").replace(/[^\w.+-]/g, (c) => "#" + c.charCodeAt(0).toString(16).padStart(2, "0"));
    const file = add(`<</Type/EmbeddedFile/Subtype/${type}/Params<</Size ${data.length}/ModDate(D:${now}Z)>>/Length ${data.length}>>`, data);
    return [a.name, add(`<</Type/Filespec/F${text(a.name)}/UF${text(a.name)}/AFRelationship/${relation}${a.description ? "/Desc" + text(a.description) : ""}/EF<</F ${file} 0 R/UF ${file} 0 R>>>>`)];
  });
  if (files.length) {
    files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0]));
    catalog += `/AF[${files.map((f) => f[1] + " 0 R").join(" ")}]/Names<</EmbeddedFiles<</Names[${files.map(([name, id]) => `${text(name)}${id} 0 R`).join("")}]>>>>`;
  }
  if (level || pdfua) {
    for (const o of objects) {
      const base = o && /^<<\/Type\/Font\/Subtype\/Type1\/BaseFont\/([\w-]+)/.exec(o[0]);
      if (base) throw new TypeError(`blood-pdf: ${level ? "PDF/A" : "PDF/UA"} needs every font in the file, and "${base[1]}" is not; give all text a font of its own with @font-face or "fonts" (@pdfs/blood-pdf-fonts)`);
      if (level && o?.[0].startsWith("<</Type/Page/")) o[0] = o[0].replace("/Contents ", "/Resources 3 0 R/Contents ").replaceAll("/Subtype/Link/", "/Subtype/Link/F 4/");
    }
    if (pdfua) {
      if (!catalog.includes("/ViewerPreferences")) catalog += "/ViewerPreferences<</DisplayDocTitle true>>";
      if (!catalog.includes("/Lang")) catalog += "/Lang(und)";
      if (level && !value(objects[4][0], "Title")) objects[4][0] = objects[4][0].slice(0, -2) + "/Title(Document)>>";
    }
    const meta = encoder.encode(xmp(objects[4][0], value(catalog, "Lang"), level, invoice, pdfua));
    catalog += `/Metadata ${add(`<</Type/Metadata/Subtype/XML/Length ${meta.length}>>`, meta)} 0 R`;
    if (level) {
      const dest = icc();
      catalog += `/OutputIntents[<</Type/OutputIntent/S/GTS_PDFA1/OutputConditionIdentifier(sRGB)/Info(sRGB)/DestOutputProfile ${add(`<</N 3/Length ${dest.length}>>`, dest)} 0 R>>]`;
    }
  }
  // An invisible signature field on the first page; the signature itself is added after encryption, which leaves its
  // /Contents as it is.
  let sig;
  if (sign) {
    if (typeof sign !== "function") throw new TypeError("blood-pdf: sign has to be a function");
    sig = objects.push(null) - 1;
    const page = objects.findIndex((o) => o?.[0].startsWith("<</Type/Page/")), p = objects[page];
    const ap = add("<</Type/XObject/Subtype/Form/BBox[0 0 0 0]/Length 0>>", new Uint8Array(0));
    const sr = +/\/StructTreeRoot (\d+) 0 R/.exec(catalog)?.[1], nk = sr && +/\/ParentTreeNextKey (\d+)/.exec(objects[sr][0])[1];
    const field = add(`<</Type/Annot/Subtype/Widget/FT/Sig/T(Signature1)/V ${sig} 0 R/Rect[0 0 0 0]/F 132/P ${page} 0 R/AP<</N ${ap} 0 R>>${sr ? `/TU(Signature)/StructParent ${nk}` : ""}>>`);
    if (sr) {
      const s = objects[sr][0], pt = +/\/ParentTree (\d+) 0 R/.exec(s)[1], doc = +/\/K (\d+) 0 R/.exec(s)[1];
      const form = add(`<</Type/StructElem/S/Form/P ${doc} 0 R/K<</Type/OBJR/Obj ${field} 0 R/Pg ${page} 0 R>>>>`);
      objects[doc][0] = objects[doc][0].includes("/K[") ? objects[doc][0].replace(/\]>>$/, ` ${form} 0 R]>>`) : objects[doc][0].slice(0, -2) + `/K[${form} 0 R]>>`;
      objects[sr][0] = s.replace(`/ParentTreeNextKey ${nk}`, `/ParentTreeNextKey ${nk + 1}`);
      objects[pt][0] = objects[pt][0].replace(/\]>>$/, ` ${nk} ${form} 0 R]>>`);
    }
    p[0] = p[0].includes("/Annots[") ? p[0].replace("/Annots[", `/Annots[${field} 0 R `) : p[0].slice(0, -2) + `/Annots[${field} 0 R]>>`;
    catalog += `/AcroForm<</Fields[${field} 0 R]/SigFlags 3>>`;
  }
  let trailer = "";
  if (encryption) {
    for (const key in encryption) if (!/^(userPassword|ownerPassword|permissions)$/.test(key) || /d$/.test(key) && typeof encryption[key] !== "string") throw new TypeError(`blood-pdf: encryption takes the strings userPassword and ownerPassword, and permissions; "${key}" is wrong`);
    const password = (p) => {
      // What SASLprep does in most cases; it forbids control characters.
      if (/[\0-\x1f\x7f]/.test((p = String(p).normalize("NFKC")))) throw new TypeError("blood-pdf: a password may not have control characters");
      return encoder.encode(p).subarray(0, 127);
    };
    const user = password(encryption.userPassword ?? "");
    const owner = encryption.ownerPassword ? password(encryption.ownerPassword) : user;
    const { U, O, ue, oe } = await keys(user, owner);
    const fileKey = random(32), zero = new Uint8Array(16);
    const { printing = "highResolution", modifying, copying, annotating } = encryption.permissions ?? {};
    const P = 0xfffff0c0 | (printing ? 4 : 0) | (modifying ? 8 | 1024 : 0) | (copying ? 16 : 0) | (annotating ? 32 | 256 : 0) | 512 |
      (printing === true || printing === "highResolution" ? 2048 : 0);
    const perms = new Uint8Array(16);
    new DataView(perms.buffer).setInt32(0, P, true);
    perms.set([255, 255, 255, 255, 84, 97, 100, 98, ...random(4)], 4);
    const key = await aesKey(fileKey);
    const lock = async (data) => {
      const iv = random(16);
      return concat([iv, await aes(key, iv, data)]);
    };
    objects[1][0] = catalog + "/Extensions<</ADBE<</BaseVersion/1.7/ExtensionLevel 8>>>>>>";
    await Promise.all(objects.map(async (o) => {
      if (!o) return;
      let out = "", from = 0;
      for (const [a, b] of strings(o[0])) out += o[0].slice(from, a) + "<" + hex(await lock(stringBytes(o[0].slice(a, b)))) + ">", (from = b);
      out += o[0].slice(from);
      if (o[1]) {
        o[1] = await lock(o[1]);
        out = out.replace(/\/Length +\d+/, "/Length " + o[1].length);
      }
      o[0] = out;
    }));
    const h = async (raw, data) => "<" + hex(await aesRaw(raw, zero, data)) + ">";
    trailer = `/Encrypt ${add(`<</Filter/Standard/V 5/R 6/Length 256/CF<</StdCF<</CFM/AESV3/Length 32/AuthEvent/DocOpen>>>>/StmF/StdCF/StrF/StdCF/O<${hex(O)}>/U<${hex(U)}>/OE${await h(oe, fileKey)}/UE${await h(ue, fileKey)}/Perms${await h(fileKey, perms)}/P ${P | 0}>>`)} 0 R`;
  } else objects[1][0] = catalog + ">>";
  if (sign) objects[sig] = [`<</Type/Sig/Filter/Adobe.PPKLite/SubFilter/ETSI.CAdES.detached/ByteRange[${" ".repeat(36)}]/Contents<${"0".repeat(16384)}>>>`, null];

  const parts = [head], offs = [];
  let pos = head.length;
  objects.forEach((o, id) => {
    if (!o) return;
    offs[id] = pos;
    const list = [bin(`${id} 0 obj\n${o[0]}${o[1] ? "stream\n" : ""}`), ...(o[1] ? [o[1], bin("\nendstream")] : []), bin("\nendobj\n")];
    for (const b of list) parts.push(b), (pos += b.length);
  });
  let xref = `xref\n0 ${objects.length}\n`;
  for (let id = 0; id < objects.length; id++) xref += offs[id] ? String(offs[id]).padStart(10, "0") + " 00000 n \n" : "0000000000 65535 f \n";
  const id = "<" + hex(random(16)) + ">";
  parts.push(bin(`${xref}trailer\n<</Size ${objects.length}/Root 1 0 R/Info 4 0 R${trailer}/ID[${id}${id}]>>\nstartxref\n${pos}\n%%EOF\n`));
  const out = concat(parts);
  if (sign) {
    // Everything but the placeholder is signed: its offsets go into the spaces of /ByteRange, the signature into it.
    const at = offs[sig] + `${sig} 0 obj\n`.length, dict = objects[sig][0];
    const a = at + dict.indexOf("<0"), b = a + 16386;
    out.set(bin(`0 ${a} ${b} ${out.length - b}`), at + dict.indexOf("[") + 1);
    const cms = bytes(await sign(new Uint8Array(await subtle().digest("SHA-256", concat([out.subarray(0, a), out.subarray(b)])))), "what sign returns");
    if (cms.length > 8192) throw new RangeError("blood-pdf: the signature is longer than the 8192 bytes kept for it");
    out.set(bin(hex(cms)), a + 1);
  }
  return out;
}
