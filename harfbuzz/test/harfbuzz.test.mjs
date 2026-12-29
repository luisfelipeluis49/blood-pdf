import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { harfbuzz, load } from "../js/mod.js";
import { pdf } from "../../js/mod.js";
import { shaping, ttf } from "../../test/font.mjs";
import { read } from "../../test/read.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const hbPath = path.join(root, "node_modules/harfbuzzjs/dist/harfbuzz.wasm");
const hbBytes = fs.readFileSync(hbPath);

// Synthetic Devanagari font with pre-base matra (ि), conjunct ligature (क्ष -> \ue000), and GPOS below-base mark (ु).
const DEVA_WIDTHS = {
  " ": 250,
  "क": 611, "त": 649, "न": 661, "ब": 673, "म": 683, "ष": 701, "स": 709,
  "ा": 313, "ि": 331, "ु": 11, "े": 17, "्": 23,
  "\ue000": 787, "\ue001": 457,
};
const DEVA_FONT = ttf({
  widths: DEVA_WIDTHS,
  name: "DevaTest",
  more: shaping(DEVA_WIDTHS, {
    script: "deva",
    marks: "ुे्",
    gsub: [
      { tag: "akhn", ligature: { "क्\u0937": "\ue000" } },
      { tag: "half", ligature: { "स्": "\ue001" } },
    ],
    gpos: [
      { tag: "blwm", mark: { bases: { "क": [[310, 0]], "\ue000": [[390, -20]] }, marks: { "ु": [0, 40, 120] } } },
      { tag: "abvm", mark: { bases: { "त": [[320, 700]], "म": [[340, 700]] }, marks: { "े": [0, 30, 50] } } },
    ],
  }),
});

// Synthetic Urdu Nastaliq-style font with cursive attachment (`curs`) + contextual ligature (`rlig`).
const URDU_WIDTHS = {
  " ": 250,
  "ا": 220, "پ": 480, "ت": 500, "س": 620, "ک": 520, "ن": 460, "و": 360, "ی": 480,
  "\ue100": 720, "\ue101": 680,
};
const URDU_FONT = ttf({
  widths: URDU_WIDTHS,
  name: "UrduNastaliqTest",
  more: shaping(URDU_WIDTHS, {
    script: "arab",
    gsub: [
      { tag: "init", single: { "پ": "\ue100" } },
      { tag: "rlig", ligature: { "ک\u0648": "\ue101" } },
    ],
    gpos: [],
  }),
});

test("harfbuzz export is a compiled WebAssembly.Module matching load()", async () => {
  assert.ok(harfbuzz instanceof WebAssembly.Module);
  const fromBytes = await load(hbBytes);
  assert.ok(fromBytes instanceof WebAssembly.Module);
  const fromModule = await load(harfbuzz);
  assert.equal(fromModule, harfbuzz);
  const fromUrl = await load(new URL(`file://${hbPath}`));
  assert.ok(fromUrl instanceof WebAssembly.Module);
  const exports = WebAssembly.Module.exports(harfbuzz).map((e) => e.name);
  for (const name of ["memory", "malloc", "hb_blob_create", "hb_face_create", "hb_font_create", "hb_buffer_create", "hb_shape"]) {
    assert.ok(exports.includes(name), `missing export ${name}`);
  }
});

test("shapes Hindi/Devanagari cleanly through blood-pdf with no warnings", async () => {
  const html = `<!doctype html><html lang="hi"><style>@font-face{font-family:D;src:url(d.ttf)}body{font:20px D}</style><p>किताब क्षु नमस्ते</p>`;
  const warnings = [];
  const bytes = await pdf(html, {
    harfbuzz,
    tagged: true,
    assets: { "d.ttf": DEVA_FONT },
    onWarning: (w) => warnings.push(w),
  });
  assert.deepEqual(warnings, []);
  const doc = read(bytes);
  assert.equal(doc.pages[0].text.map((t) => t.s).join(""), "किताब क्षु नमस्ते");
});

test("shapes Urdu Nastaliq-style RTL font cleanly through blood-pdf with no warnings", async () => {
  const html = `<!doctype html><html lang="ur" dir="rtl"><style>@font-face{font-family:U;src:url(u.ttf)}body{font:20px U}</style><p>پاکستان کو</p>`;
  const warnings = [];
  const bytes = await pdf(html, {
    harfbuzz,
    tagged: true,
    assets: { "u.ttf": URDU_FONT },
    onWarning: (w) => warnings.push(w),
  });
  assert.deepEqual(warnings, []);
  const doc = read(bytes);
  // read() reports positioned glyphs in visual left-to-right order for RTL runs:
  // "کو" stays together as one shaped rlig ligature cluster while "پاکستان" is reversed visually.
  const text = doc.pages[0].text.map((t) => t.s).join("");
  assert.equal(text, "کو ناتسکاپ");
});

test("workerd entry mirrors the exports of mod.js", async () => {
  const src = fs.readFileSync(new URL("../js/workerd.js", import.meta.url), "utf8");
  assert.match(src, /import wasm from "harfbuzzjs\/dist\/harfbuzz\.wasm"/);
  assert.match(src, /export const harfbuzz = wasm/);
  assert.match(src, /export function load\(/);
  assert.match(src, /export default harfbuzz/);
});
