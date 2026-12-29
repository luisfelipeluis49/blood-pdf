// Wave 3B tests: font-variant-* OpenType wiring, line-break (strict/normal/loose/anywhere),
// SVG background @font-face preloading, text-wrap: pretty/stable, :target fragment wiring,
// interactiveForms: true AcroForm export, and package.json/jsr.json parity.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { launch, pdf } from "../js/mod.js";
import { gsub, ttf } from "./font.mjs";
import { objects, read } from "./read.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const HB_MOD = new WebAssembly.Module(fs.readFileSync(path.join(root, "node_modules/harfbuzzjs/dist/harfbuzz.wasm")));

const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x & 0xffff, i * 2)); return b; };
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };

/** Parses a classic xref PDF emitted by post.js (which carries trailer `/ID[...]`). */
function parsePdf(bytes) {
  const t = Buffer.from(bytes).toString("latin1");
  const at = +/startxref\n(\d+)\n%%EOF\n$/.exec(t)[1];
  const [head, n] = /^xref\n0 (\d+)\n/.exec(t.slice(at));
  const objs = [null];
  for (let i = 1; i < +n; i++) {
    const line = t.slice(at + head.length + 20 * i, at + head.length + 20 * i + 20);
    const from = +line.slice(0, 10);
    const end = t.indexOf("\nendobj\n", from);
    let dict = t.slice(from + `${i} 0 obj\n`.length, end), data = null;
    if (dict.endsWith("\nendstream")) {
      const size = +/\/Length +(\d+)/.exec(dict)[1];
      const start = dict.indexOf(">>stream\n") + 9;
      data = bytes.subarray(from + `${i} 0 obj\n`.length + start, from + `${i} 0 obj\n`.length + start + size);
      dict = dict.slice(0, start - 7);
    }
    objs.push({ dict, data });
  }
  const catalog = objs[1].dict;
  const pages = objs.filter((o) => o && /^<<\/Type\/Page\//.test(o.dict));
  return { catalog, objs, pages };
}

/** Builds a GSUB table with `latn` `SRB ` vs `TRK ` LangSys `locl` lookups mapping `a` -> distinct glyphs. */
function makeLangGsub(widths) {
  const keys = Object.keys(widths).sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
  const gid = (ch) => keys.indexOf(ch) + 1;
  const gA = gid("a"), gSrb = gid("s"), gTrk = gid("t");
  const singleLookup = (from, to) => u16(1, 0, 1, 8, 2, 8, 1, to, 1, 1, from);
  const l0 = singleLookup(gA, gSrb);
  const l1 = singleLookup(gA, gTrk);
  const hdr = u16(1, 0, 10, 50, 76);
  // ScriptList (offset 10, len 40): latn -> +8, DFLT->0, 2 langs (len 16): SRB ->+16, TRK ->+24
  const scriptList = Buffer.concat([
    u16(1), Buffer.from("latn"), u16(8),
    u16(0, 2), Buffer.from("SRB "), u16(16), Buffer.from("TRK "), u16(24),
    u16(0, 0xffff, 1, 0),
    u16(0, 0xffff, 1, 1),
  ]);
  // FeatureList (offset 50, len 26): feat0 locl->l0, feat1 locl->l1
  const featList = Buffer.concat([
    u16(2),
    Buffer.from("locl"), u16(14),
    Buffer.from("locl"), u16(20),
    u16(0, 1, 0),
    u16(0, 1, 1),
  ]);
  const lookupList = Buffer.concat([u16(2, 6, 6 + l0.length), l0, l1]);
  return Buffer.concat([hdr, scriptList, featList, lookupList]);
}

// ── 1. Font variants wired into native GSUB & HarfBuzz wants ────────────────

test("font-variant-east-asian, -position, and -caps activate OpenType features natively and with HarfBuzz", async () => {
  const widths = { " ": 250, a: 400, A: 400, b: 200, c: 300, d: 500, e: 600, f: 700, g: 800, h: 900, i: 1000, j: 1100, k: 1200, l: 1300, m: 1400, n: 1500, o: 1600, p: 1700, q: 1800 };
  const map = {
    jp78: { a: "b" },
    jp83: { a: "c" },
    jp90: { a: "d" },
    jp04: { a: "e" },
    smpl: { a: "f" },
    trad: { a: "g" },
    fwid: { a: "h" },
    pwid: { a: "i" },
    ruby: { a: "j" },
    subs: { a: "k" },
    sups: { a: "l" },
    c2sc: { A: "m" },
    pcap: { a: "n" },
    c2pc: { A: "o" },
    unic: { a: "p" },
    titl: { a: "q" },
  };
  const font = ttf({ widths, more: { GSUB: gsub(widths, map) } });
  const advanceOf = async (css, ch = "a", opts = {}) => {
    const bytes = await pdf(
      `<!doctype html><style>@font-face{font-family:V;src:url(v.ttf)}body{margin:0;font:100px/1 V}</style><p style="${css}">${ch}<span>x</span></p>`,
      { width: 600, height: 200, tagged: false, assets: { "v.ttf": font }, ...opts },
    );
    const items = read(bytes).pages[0].text;
    assert.ok(items.length >= 2, css);
    return Math.round((items[1].x - items[0].x) / 0.75);
  };
  const cases = [
    ["font-variant-east-asian:jp78", "a", 20],
    ["font-variant-east-asian:jp83", "a", 30],
    ["font-variant-east-asian:jp90", "a", 50],
    ["font-variant-east-asian:jp04", "a", 60],
    ["font-variant-east-asian:simplified", "a", 70],
    ["font-variant-east-asian:traditional", "a", 80],
    ["font-variant-east-asian:full-width", "a", 90],
    ["font-variant-east-asian:proportional-width", "a", 100],
    ["font-variant-east-asian:ruby", "a", 110],
    ["font-variant-position:sub", "a", 120],
    ["font-variant-position:super", "a", 130],
    ["font-variant-caps:all-small-caps", "A", 140],
    ["font-variant-caps:petite-caps", "a", 150],
    ["font-variant-caps:all-petite-caps", "A", 160],
    ["font-variant-caps:unicase", "a", 170],
    ["font-variant-caps:titling-caps", "a", 180],
  ];
  for (const [css, ch, want] of cases) {
    assert.equal(await advanceOf(css, ch), want, css);
  }
  // Verify HarfBuzz path accepts font-variant-* cleanly without errors.
  const hbWarns = [];
  const hbFont = ttf({ widths: { ...widths, "\u0915": 600 }, more: { GSUB: gsub(widths, { sups: { a: "l" } }) } });
  const hbBytes = await pdf(
    `<!doctype html><style>@font-face{font-family:V;src:url(v.ttf)}body{font:20px V}</style><p style="font-variant-position:super;font-variant-east-asian:full-width">a\u0915</p>`,
    { width: 400, height: 200, tagged: false, harfbuzz: HB_MOD, assets: { "v.ttf": hbFont }, onWarning: (w) => hbWarns.push(w) },
  );
  assert.deepEqual(hbWarns, []);
  assert.ok(read(hbBytes).pages[0].text.length > 0);
});

test("font-language-override overrides default and HTML lang OpenType LangSys", async () => {
  const widths = { a: 400, s: 600, t: 900, x: 500 };
  const font = ttf({ widths, more: { GSUB: makeLangGsub(widths) } });
  const adv = async (html) => {
    const bytes = await pdf(
      `<!doctype html><style>@font-face{font-family:L;src:url(l.ttf)}body{margin:0;font:100px/1 L}</style>${html}`,
      { width: 600, height: 200, tagged: false, assets: { "l.ttf": font }, onWarning: assert.fail },
    );
    const items = read(bytes).pages[0].text;
    return Math.round((items[1].x - items[0].x) / 0.75);
  };
  assert.equal(await adv(`<p>a<span>x</span></p>`), 40);
  assert.equal(await adv(`<p lang="sr">a<span>x</span></p>`), 60);
  assert.equal(await adv(`<p lang="sr" style="font-language-override:'TRK'">a<span>x</span></p>`), 90);
});

// ── 2. CSS line-break: strict / normal / loose / anywhere ───────────────────

test("line-break strict, normal, loose, and anywhere control CJK kinsoku and breaking", async () => {
  const glyphs = [..."日本語ぁっー々ゝ。、「」abcde"];
  const widths = Object.fromEntries(glyphs.map((c) => [c, 1000]));
  const font = ttf({ widths });
  const linesOf = async (css, text, w = 250) => {
    const bytes = await pdf(
      `<!doctype html><style>@font-face{font-family:J;src:url(j.ttf)}body{margin:0;font:100px/1 J}</style><div style="width:${w}px;${css}">${text}</div>`,
      { width: 600, height: 800, tagged: false, assets: { "j.ttf": font }, onWarning: assert.fail },
    );
    const byY = new Map();
    for (const t of read(bytes).pages[0].text) byY.set(Math.round(t.y), (byY.get(Math.round(t.y)) ?? "") + t.s);
    return [...byY.values()];
  };
  for (const ch of [..."ぁっー々ゝ"]) {
    // strict & normal keep kinsoku char attached to previous char (line 2 starts with 本ぁ, not ぁ).
    for (const mode of ["strict", "normal"]) {
      const ls = await linesOf(`line-break:${mode}`, `日本${ch}語`);
      assert.ok(!ls.slice(1).some((l) => l.startsWith(ch)), `${mode} broke before ${ch}: ${JSON.stringify(ls)}`);
    }
    // loose allows breaking before small kana / prolonged sound mark / iteration marks!
    const lsLoose = await linesOf("line-break:loose", `日本${ch}語`);
    assert.deepEqual(lsLoose, ["日本", `${ch}語`], `loose should break before ${ch}: ${JSON.stringify(lsLoose)}`);
  }
  // loose still forbids breaking before closing punctuation 。.
  const lsPeriod = await linesOf("line-break:loose", "日本。語");
  assert.ok(!lsPeriod.slice(1).some((l) => l.startsWith("。")), JSON.stringify(lsPeriod));
  // anywhere breaks mid-word ASCII and even before 。.
  assert.deepEqual(await linesOf("line-break:anywhere", "abcde"), ["ab", "cd", "e"]);
  const lsAny = await linesOf("line-break:anywhere", "日本。語");
  assert.deepEqual(lsAny, ["日本", "。語"]);
});

// ── 3. SVG background @font-face preloading ─────────────────────────────────

test("CSS background: url(logo.svg) preloads @font-face fonts used inside SVG <text>", async () => {
  const font = ttf({ widths: { H: 600, i: 300 } });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><text x="4" y="28" font-family="LogoFont" font-size="24">Hi</text></svg>`;
  const warns = [];
  const bytes = await pdf(
    `<!doctype html><style>@font-face{font-family:LogoFont;src:url(logo.ttf)}div{width:120px;height:40px;background:url(logo.svg) no-repeat}</style><div></div>`,
    { width: 300, height: 200, tagged: false, printBackground: true, assets: { "logo.ttf": font, "logo.svg": svg }, onWarning: (w) => warns.push(w) },
  );
  assert.deepEqual(warns, []);
  assert.ok(objects(bytes).some((o) => /\/FontFile2 /.test(o?.dict ?? "")), "expected embedded @font-face from SVG background");
});

// ── 4. text-wrap: pretty & text-wrap: stable ────────────────────────────────

test("text-wrap: pretty avoids single-word short orphans and minimizes rag; text-wrap: stable wraps cleanly", async () => {
  const linesOf = async (css, body, w = 210) => {
    const bytes = await pdf(
      `<!doctype html><style>body{margin:0;font:16px/20px Arial}p{margin:0;width:${w}px;${css}}</style>${body}`,
      { width: 400, height: 400, tagged: false, onWarning: assert.fail },
    );
    const byY = new Map();
    for (const t of read(bytes).pages[0].text) {
      const y = Math.round(t.y);
      byY.set(y, (byY.get(y) ?? "") + t.s);
    }
    return [...byY.entries()].sort(([a], [b]) => b - a).map(([, s]) => s.trim());
  };
  const copy = "Hello world alpha beta gamma delta hi";
  const greedy = await linesOf("text-wrap:wrap", `<p>${copy}</p>`, 210);
  const stable = await linesOf("text-wrap:stable", `<p>${copy}</p>`, 210);
  const pretty = await linesOf("text-wrap:pretty", `<p>${copy}</p>`, 210);
  assert.deepEqual(stable, greedy);
  assert.equal(pretty.length, greedy.length, `expected same line count: greedy=${JSON.stringify(greedy)} pretty=${JSON.stringify(pretty)}`);
  assert.ok(pretty.at(-1).includes(" "), `expected pretty to avoid single-word orphan: greedy=${JSON.stringify(greedy)} pretty=${JSON.stringify(pretty)}`);
  // Multi-node inline run & pre-line hard break.
  const multi = await linesOf("text-wrap:pretty", `<p>Hello <b>world alpha</b> beta gamma delta hi</p>`, 210);
  assert.ok(multi.length >= 2 && multi.join(" ").includes("delta hi"));
  const hard = await linesOf("text-wrap:pretty;white-space:pre-line", `<p>first line\nsecond line here</p>`, 260);
  assert.deepEqual(hard, ["first line", "second line here"]);
});

// ── 5. :target fragment selector end-to-end ─────────────────────────────────

test(":target matches target option, baseUrl #fragment, percent-encoding, and page.goto(#fragment)", async () => {
  const html = `<!doctype html><style>p{color:#000000}p:target{color:#ff0000}</style><p id="sec1">one</p><p id="sec2">two</p><p id="café">three</p>`;
  const fillsOf = (bytes) => {
    const map = {};
    for (const t of read(bytes).pages[0].text) map[t.s] = t.fill;
    return map;
  };
  const f1 = fillsOf(await pdf(html, { tagged: false, target: "sec2" }));
  assert.equal(f1.one, "0 g");
  assert.equal(f1.two, "1 0 0 rg");
  const f2 = fillsOf(await pdf(html, { tagged: false, target: "#sec1" }));
  assert.equal(f2.one, "1 0 0 rg");
  assert.equal(f2.two, "0 g");
  const f3 = fillsOf(await pdf(html, { tagged: false, baseUrl: "https://example.com/doc.html#sec2" }));
  assert.equal(f3.two, "1 0 0 rg");
  const f4 = fillsOf(await pdf(html, { tagged: false, baseUrl: "https://example.com/doc.html#caf%C3%A9" }));
  assert.equal(f4.three, "1 0 0 rg");
  const f5 = fillsOf(await pdf(html, { tagged: false, target: "" }));
  assert.equal(f5.one, "0 g");
  assert.equal(f5.two, "0 g");
  // page.goto preserves #fragment even if loader respond() strips it.
  const browser = await launch({
    assets: (url, kind, req) => {
      if (kind === "document") {
        req.respond({ url: "https://example.com/doc.html", status: 200 });
        return html;
      }
      return null;
    },
  });
  const page = await browser.newPage();
  await page.goto("https://example.com/doc.html#sec2");
  const f6 = fillsOf(await page.pdf({ tagged: false }));
  assert.equal(f6.one, "0 g");
  assert.equal(f6.two, "1 0 0 rg");
  await browser.close();
});

// ── 6. interactiveForms: true AcroForm export end-to-end ────────────────────

test("interactiveForms: true exports valid /AcroForm + /Widget fields across pages and form control types", async () => {
  const html = `<!doctype html><style>body{margin:20px;font:14px Arial}</style>
    <form>
      <input type="text" name="fullName" value="Ada" readonly required>
      <input type="password" name="pw" value="secret">
      <input type="email" name="mail" value="a@b.co">
      <input type="number" name="age" value="42">
      <input type="search" name="q" value="pdf">
      <input type="url" name="site" value="https://example.com">
      <input type="tel" name="phone" value="555-0100">
      <input type="date" name="dob" value="2026-01-01">
      <input type="checkbox" name="agree" checked>
      <input type="checkbox" name="news">
      <input type="radio" name="plan" value="pro" checked>
      <input type="radio" name="plan" value="free">
      <input type="radio" name="dup" value="same" checked>
      <input type="radio" name="dup" value="same">
      <textarea name="bio">Line 1\nLine 2 &amp; more</textarea>
      <select name="city"><option value="ny">New York</option><option value="sf" selected>San Francisco</option></select>
      <button type="submit" name="go">Send</button>
      <input type="button" name="btn" value="Click">
      <input type="hidden" name="secretHidden" value="skip">
    </form>
    <div style="break-before:page"><input type="text" name="page2Field" value="Two"></div>`;

  // Default (interactiveForms omitted) produces NO /AcroForm and NO /Widget.
  const plain = await pdf(html, { tagged: false });
  assert.doesNotMatch(Buffer.from(plain).toString("latin1"), /\/AcroForm|\/Subtype\/Widget/);

  const warns = [];
  const bytes = await pdf(html, { tagged: false, interactiveForms: true, onWarning: (w) => warns.push(w) });
  assert.deepEqual(warns, []);
  const { catalog, objs, pages } = parsePdf(bytes);
  assert.match(catalog, /\/AcroForm/);
  assert.equal(pages.length, 2);

  const byName = new Map();
  for (const o of objs) {
    if (!o?.dict) continue;
    const tm = /\/T\(([^)]*)\)/.exec(o.dict);
    if (tm) byName.set(tm[1], o.dict);
  }
  assert.ok(!byName.has("secretHidden"), "hidden input must not emit a widget");
  assert.match(byName.get("fullName"), /\/FT\/Tx.*\/Ff 3\b.*\/V\(Ada\)/);
  // Password field sets flag 8192 and must NOT leak plaintext in /V or /AP stream.
  assert.match(byName.get("pw"), /\/FT\/Tx.*\/Ff 8192\b/);
  assert.doesNotMatch(byName.get("pw"), /secret/);
  const pwApRef = /\/AP<<\/N (\d+) 0 R>>/.exec(byName.get("pw"));
  assert.ok(pwApRef);
  const pwAp = Buffer.from(objs[+pwApRef[1]].data).toString("latin1");
  assert.doesNotMatch(pwAp, /secret/);
  assert.match(pwAp, /\(\*{6}\)/);

  for (const name of ["mail", "age", "q", "site", "phone", "dob"]) {
    assert.match(byName.get(name), /\/FT\/Tx/, name);
  }
  assert.match(byName.get("agree"), /\/FT\/Btn.*\/V\/Yes.*\/AS\/Yes/);
  assert.match(byName.get("news"), /\/FT\/Btn.*\/V\/Off.*\/AS\/Off/);
  assert.match(byName.get("plan"), /\/FT\/Btn.*\/Ff 49152\b.*\/V\/pro.*\/Kids\[\d+ 0 R \d+ 0 R\]/);
  // Duplicate radio values receive distinct /AP/N state names.
  const dupKids = [.../\/Kids\[([^\]]+)\]/.exec(byName.get("dup"))[1].matchAll(/(\d+) 0 R/g)].map((m) => objs[+m[1]].dict);
  const dupStates = dupKids.map((d) => /\/AP<<\/N<<\/([^\s/]+)/.exec(d)[1]);
  assert.equal(new Set(dupStates).size, 2, JSON.stringify(dupStates));

  assert.match(byName.get("bio"), /\/FT\/Tx.*\/Ff 4096\b/);
  const bioHex = /\/V<FEFF([0-9a-fA-F]+)>/.exec(byName.get("bio"))[1];
  const bioText = Buffer.from(bioHex, "hex").swap16().toString("utf16le");
  assert.equal(bioText, "Line 1\nLine 2 & more");
  assert.match(byName.get("city"), /\/FT\/Ch.*\/Ff 131072\b.*\/Opt\[\[\(ny\)\(New York\)\] \[\(sf\)\(San Francisco\)\]\].*\/V\(sf\)/);
  const cityApRef = /\/AP<<\/N (\d+) 0 R>>/.exec(byName.get("city"));
  assert.match(Buffer.from(objs[+cityApRef[1]].data).toString("latin1"), /\(sf\)/);

  assert.match(byName.get("go"), /\/FT\/Btn.*\/Ff 65536\b.*\/CA\(Send\)/);
  assert.match(byName.get("btn"), /\/FT\/Btn.*\/Ff 65536\b.*\/CA\(Click\)/);

  // Page 2 widget is attached to page 2's /Annots array with valid bounds.
  assert.match(pages[1].dict, /\/Annots\[\d+ 0 R\]/);
  const rect = /\/Rect\[([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)\]/.exec(byName.get("page2Field")).slice(1).map(Number);
  assert.ok(rect[2] > rect[0] && rect[3] > rect[1] && rect[0] >= 0 && rect[3] <= 792, JSON.stringify(rect));

  // pageRanges: "2" remaps page 2's widget onto output page 1.
  const sliced = parsePdf(await pdf(html, { tagged: false, interactiveForms: true, pageRanges: "2" }));
  assert.equal(sliced.pages.length, 1);
  assert.match(sliced.pages[0].dict, /\/Annots\[\d+ 0 R\]/);
  assert.ok(sliced.objs.some((o) => /\/T\(page2Field\)/.test(o?.dict ?? "")));
});

// ── 7. Packaging parity ─────────────────────────────────────────────────────

test("package.json and jsr.json exports and Node engine requirement align", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const jsr = JSON.parse(fs.readFileSync(path.join(root, "jsr.json"), "utf8"));
  assert.equal(pkg.version, jsr.version);
  assert.equal(pkg.engines.node, ">=20");
  assert.equal(pkg.exports["./engine"].default, jsr.exports["./engine"]);
  assert.equal(pkg.exports["./engine"].types, "./js/mod.d.ts");
});

test("integrated Wave 3: wavy underline emits Bezier curves and international list-style-type markers format", async () => {
  const wavyWarns = [];
  const wavyBytes = await pdf('<p style="text-decoration: underline wavy #e11d48">Hello wavy</p>', {
    tagged: false,
    compress: false,
    onWarning: (w) => wavyWarns.push(w),
  });
  assert.deepEqual(wavyWarns, []);
  const wavyText = Buffer.from(wavyBytes).toString("latin1");
  assert.match(wavyText, /\d c\b/, "expected cubic-Bezier curve operator for wavy underline");

  const listStyles = [
    "hebrew", "arabic-indic", "persian", "devanagari", "thai",
    "cjk-decimal", "hiragana", "katakana", "georgian", "armenian", "lower-greek",
  ];
  for (const style of listStyles) {
    const warns = [];
    const bytes = await pdf(`<ol start="15" style="list-style-type:${style}"><li>Item</li></ol>`, {
      tagged: false,
      compress: false,
      onWarning: (w) => warns.push(w),
    });
    assert.ok(!warns.some((w) => w.code === "unsupported_css"), `${style}: ${JSON.stringify(warns)}`);
    const raw = Buffer.from(bytes).toString("latin1");
    assert.ok(!/\(15\.\)/.test(raw), `${style} must not fall back to decimal "15."`);
  }
});
