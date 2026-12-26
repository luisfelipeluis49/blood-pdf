// Which font of a file or a family a text gets: collections, widths, and letters that change their form along the axes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { choices, collection, gsub, otf, ttf, variations } from "./font.mjs";
import { read } from "./read.mjs";

const PAGE = { width: 600, height: 400, margin: { top: 0, right: 0, bottom: 0, left: 0 }, tagged: false, metadata: { creationDate: null } };

/** How wide `a` is in 1/1000 em for each of the styles `list`, and the warnings. */
async function widths(css, list, assets, options) {
  const seen = [];
  const html = `<!doctype html><style>${css} p{margin:0;font-size:100px}</style>${list.map((s) => `<p style="${s}">aa`).join("")}`;
  const doc = read(await pdf(html, { ...PAGE, height: 4000, assets, onWarning: (w) => seen.push(`${w.code} ${w.url}`), ...options }));
  const rows = doc.pages.flatMap((p) => p.text).map(({ chars }) => Math.round((chars[1].x - chars[0].x) / 0.075));
  return seen.length ? [...rows, ...seen] : rows;
}
const rule = (family, src, more = "") => `@font-face{font-family:"${family}";${more}src:url(${src})}`;
const one = (name, a, more) => ({ name, widths: { a, b: 100 }, more });

test("a collection of fonts", async () => {
  const file = collection([ttf(one("First", 300)), otf(one("Second", 400)), ttf(one("Third Font", 500))]);
  const css = [
    rule("Any", "c.ttc"), rule("Second", "c.ttc"), rule("third font", "c.ttc"), rule("X", "c.ttc#2"), rule("First", "c.ttc#3"), rule("Y", "'c.ttc#Third Font'"),
    rule("Z", "c.ttc#Second"), rule("Second", "c.ttc#9", "font-weight:900;"), rule("W", "c.ttc#"),
  ].join("");
  const styles = ["Any", "Second", "Third Font", "X", "First", "Y", "Z", "W"].map((f) => `font-family:'${f}'`);
  const asked = [];
  const assets = (url) => (asked.push(url), file);
  assert.deepEqual(await widths(css, [...styles, "font:900 100px Second"], assets), [300, 400, 500, 400, 500, 500, 400, 300, 300]);
  // The part behind the `#` is not in the file's address, and the file is loaded once.
  assert.deepEqual(asked, ["c.ttc"]);
  // From the caller, by its family.
  const fonts = [{ family: "Second", data: file }, { family: "Other", data: file }];
  assert.deepEqual(await widths("", ["font-family:Second", "font-family:Other"], {}, { fonts }), [400, 300]);
  // What is behind a `#` never counts as part of the address, as with a server. A missing one is named without it too.
  assert.deepEqual(await widths(rule("X", "b.eot?#iefix"), ["font-family:X"], { "b.eot?": ttf(one("B", 300)) }), [300]);
  assert.deepEqual((await widths(rule("X", "no.ttc#2"), ["font-family:X"], {})).slice(1), ["missing_font no.ttc"]);
});

test("damaged collections", async () => {
  const file = collection([ttf(one("First", 300)), ttf(one("Second", 400))]);
  const css = rule("Second", "c.ttc");
  for (let n = 0; n < 400; n += 3) {
    for (const bad of [file.subarray(0, n), Buffer.concat([file.subarray(0, n), Buffer.from([255, 255, 255, 255]), file.subarray(n + 4)])]) await widths(css, ["font-family:Second"], { "c.ttc": bad });
  }
  assert.deepEqual((await widths(css, ["font-family:Second"], { "c.ttc": file.subarray(0, 12) })).slice(1), ["bad_font c.ttc"]);
});

test("the width in the choice of a font", async () => {
  const assets = Object.fromEntries([50, 80, 120, 150].map((w) => [`${w}.ttf`, ttf(one("F", w * 5))]));
  const css = [50, 80, 120, 150].map((w) => rule("F", `${w}.ttf`, `font-stretch:${w}%;`)).join("");
  const at = (list, more = css) => widths(more, list.map((v) => `font-family:F;font-stretch:${v}`), assets);
  // Narrow ones look for narrower ones first, wide ones for wider ones. All as Chromium does it.
  assert.deepEqual(await at(["40%", "79%", "85%", "100%", "101%", "119%", "121%", "200%"]), [250, 250, 400, 400, 600, 600, 750, 750]);
  assert.deepEqual(await at(["ultra-condensed", "extra-condensed", "condensed", "semi-condensed", "normal", "semi-expanded", "expanded", "extra-expanded", "ultra-expanded"]),
    [250, 250, 250, 400, 400, 600, 750, 750, 750]);
  assert.deepEqual(await at(["calc(50% + 40%)", "150%;font-stretch:-5%", "150%;font-stretch:0", "150%;font-stretch:10px", "150%;font-stretch:bold", "150%;font:100px F", "normal;font:condensed 100px F", "normal;font:italic expanded bold 100px/1 F"]), [400, 750, 750, 750, 750, 400, 250, 750]);
  // The width counts for more than slant and weight.
  const mixed = rule("F", "80.ttf", "font-stretch:condensed;") + rule("F", "120.ttf", "font-stretch:100%;font-weight:900;font-style:italic;");
  assert.deepEqual(await at(["100%", "75%;font-weight:900;font-style:italic"], mixed), [600, 400]);
  // A range, also the wrong way round.
  const ranges = rule("F", "80.ttf", "font-stretch:60% 70%;") + rule("F", "120.ttf", "font-stretch:120% 90%;");
  assert.deepEqual(await at(["75%", "95%", "110%", "150%"], ranges), [400, 600, 600, 600]);
  assert.deepEqual(await at(["100%"], rule("F", "80.ttf", "font-stretch:10px;") + rule("F", "120.ttf", "font-stretch:110%;")), [400]);
  // It is inherited, but not by form controls.
  const inside = css + "div{font-stretch:condensed;font-family:F}";
  const doc = read(await pdf(`<style>${inside}</style><div style="font-size:100px"><b style="font-stretch:inherit">a</b><i style="font-stretch:initial">a</i><button style="font-family:F;font-size:100px">aa`, { ...PAGE, assets }));
  const [first, next, { chars }] = doc.pages[0].text;
  assert.deepEqual([next.x - first.x, chars[1].x - chars[0].x].map((w) => Math.round(w / 0.075)), [250, 400]);
});

const grow = (at, w) => ({ at, by: { 0: [0, 0], 2: [w, 0], 5: [w, 0] } });
const WIDE = { axes: { wdth: [50, 100, 200] }, moves: { a: [grow({ wdth: 1 }, 400), grow({ wdth: -1 }, -200)] } };

test("the width of a variable font", async () => {
  const assets = { "v.ttf": ttf({ widths: { a: 400, b: 100 }, more: variations({ a: 0, b: 0 }, WIDE) }) };
  const at = (more, ...list) => widths(rule("F", "v.ttf", more), list.map((v) => `font-family:F;font-stretch:${v}`), assets);
  const all = ["50%", "62.5%", "100%", "150%", "300%"];
  // The rule may limit it. Without that, or with `normal`, the font does.
  assert.deepEqual(await at("", ...all), [200, 250, 400, 600, 800]);
  assert.deepEqual(await at("font-stretch:normal;", ...all), [200, 250, 400, 600, 800]);
  assert.deepEqual(await at("font-stretch:75% 150%;", ...all), [300, 300, 400, 600, 600]);
  assert.deepEqual(await at("font-stretch:condensed;", ...all), [300, 300, 300, 300, 300]);
  assert.deepEqual(await at("font-stretch:75%;", "100%;font-variation-settings:'wdth' 200"), [800]);
});

test("letters with other forms along the axes", async () => {
  const HEAVY = "\ue000", BLACK = "\ue001", SMALL = "\ue002";
  const chars = { a: 400, b: 100, [HEAVY]: 500, [BLACK]: 600, [SMALL]: 700 };
  const file = (tag, list, plain = {}) => {
    const table = gsub(chars, { [tag]: { b: "b" }, zero: { a: HEAVY }, zerp: { a: BLACK }, ...plain });
    return ttf({ widths: chars, more: { GSUB: choices(table, list), ...variations(chars, { axes: { wght: [100, 400, 900], wdth: [50, 100, 200] } }) } });
  };
  const at = (data, ...list) => widths(rule("F", "v.ttf"), list.map((v) => `font-family:F;${v}`), { "v.ttf": data });
  const weights = [100, 400, 649, 650, 899, 900].map((w) => `font-weight:${w}`);
  // Feature 0 is `rvrn`. The first that fits counts, both ends included.
  const list = [{ at: { 0: [1, 1] }, uses: { 0: [2] } }, { at: { 0: [0.5, 1] }, uses: { 0: [1] } }];
  for (const tag of ["rvrn", "rclt"]) assert.deepEqual(await at(file(tag, list), ...weights), [400, 400, 400, 500, 500, 600]);
  // Two axes, one that isn't there, which counts as 0, and conditions that hold for the plain font.
  const both = [{ at: { 0: [0.5, 1], 1: [-1, -0.5] }, uses: { 0: [1] } }, { at: { 7: [0.1, 1] }, uses: { 0: [2] } }, { at: { 0: [0, 0.2], 7: [0, 1] }, uses: { 0: [2] } }];
  assert.deepEqual(await at(file("rvrn", both), "font-weight:700;font-stretch:60%", "font-weight:700;font-stretch:90%", "font-weight:400", "font-weight:300"), [500, 400, 600, 400]);
  assert.deepEqual(await at(file("rvrn", [{ at: {}, uses: { 0: [2] } }]), "font-weight:400", "font-weight:900"), [600, 600]);
  // Letter-spacing leaves it on, also where it joins letters.
  const pair = (tag) => ttf({ widths: chars, more: { GSUB: choices(gsub(chars, { [tag]: { bb: "b" }, zero: { ab: HEAVY } }), [{ at: { 0: [0.5, 1] }, uses: { 0: [1] } }]), ...variations(chars, { axes: { wght: [100, 400, 900] } }) } });
  for (const tag of ["rvrn", "rclt"]) {
    const doc = read(await pdf(`<style>${rule("F", "v.ttf")}p{font:900 100px F;letter-spacing:10px}</style><p>aba`, { ...PAGE, assets: { "v.ttf": pair(tag) } }));
    const xs = doc.pages[0].text.flatMap((t) => t.chars.map((c) => c.x));
    assert.equal(Math.round((xs.at(-1) - xs[0]) / 0.075), 600);
  }
  // It comes before other features, whatever the order in the font.
  const table = gsub(chars, { rvrn: { b: "b" }, tnum: { a: BLACK, [HEAVY]: SMALL }, zero: { a: HEAVY } });
  const mixed = ttf({ widths: chars, more: { GSUB: choices(table, [{ at: { 0: [0.5, 1] }, uses: { 0: [2] } }]), ...variations(chars, { axes: { wght: [100, 400, 900] } }) } });
  const tnum = "font-variant-numeric:tabular-nums;font-weight:";
  assert.deepEqual(await at(mixed, "font-weight:900", tnum + 900, tnum + 400, "font-feature-settings:'rvrn' 0;font-weight:900"), [500, 700, 600, 400]);
});

test("other forms of Arabic letters come before the joining forms", async () => {
  const [START, HEAVY, BOTH] = "\ue100\ue101\ue102";
  const chars = { "ب": 400, "ا": 200, [START]: 300, [HEAVY]: 500, [BOTH]: 650 };
  const table = gsub(chars, { init: { "ب": START, [HEAVY]: BOTH }, rvrn: { "ا": "ا" }, zero: { "ب": HEAVY } }, false, "arab");
  const more = { GSUB: choices(table, [{ at: { 0: [0.5, 1] }, uses: { 1: [2] } }]), ...variations(chars, { axes: { wght: [100, 400, 900] } }) };
  const css = `<style>${rule("F", "v.ttf")}body,p{margin:0;font-size:100px;font-family:F}</style>`;
  const doc = read(await pdf(`${css}<p dir=rtl>با<p dir=rtl style="font-weight:900">با`, { ...PAGE, assets: { "v.ttf": ttf({ widths: chars, more }) }, onWarning: assert.fail }));
  // The alef is on the left, and the first letter ends at the right edge.
  const left = new Map();
  for (const { y, chars } of doc.pages[0].text) left.set(y, Math.min(left.get(y) ?? 999, ...chars.map((c) => c.x)));
  assert.deepEqual([...left.values()].map((x) => Math.round((450 - x) / 0.075)), [500, 850]);
});

test("letters that only another file of the family has, in the same width", async () => {
  const assets = { "a1.ttf": ttf({ widths: { a: 200 } }), "a2.ttf": ttf({ widths: { a: 400 } }), "z1.ttf": ttf({ widths: { я: 300 } }), "z2.ttf": ttf({ widths: { я: 600 } }) };
  const css = ["a1 50", "z1 50", "a2 100", "z2 100"].map((s) => s.split(" ")).map(([n, w]) => rule("F", n + ".ttf", `font-stretch:${w}%;`)).join("");
  const styles = ["50%", "100%"].map((w) => `font-family:F;font-stretch:${w}`);
  const doc = read(await pdf(`<style>${css}body,p{margin:0;font-size:100px}</style>${styles.map((s) => `<p style="${s}">aяa`).join("")}`, { ...PAGE, assets, onWarning: assert.fail }));
  const rows = new Map();
  for (const { y, chars } of doc.pages[0].text) rows.set(y, [...(rows.get(y) ?? []), ...chars.map((c) => Math.round(c.x / 0.075))]);
  assert.deepEqual([...rows.values()], [[0, 200, 500], [0, 400, 1000]]);
});

test("a font behind a standard one serves the letters that this one lacks", async () => {
  const run = async (family) => {
    const warnings = [];
    const bytes = await pdf(`<style>@font-face{font-family:E;src:url(e)}@font-face{font-family:Unused;src:url(none)}body{margin:0;font:100px/1 ${family}}</style>a漢a`, {
      tagged: false, assets: { e: ttf({ widths: { a: 300, "漢": 1000 } }) }, onWarning: (w) => warnings.push(w.code) });
    return [read(bytes).pages[0].text.flatMap((t) => t.chars).map((c) => [c.c, Math.round(c.w / 0.75)]), warnings];
  };
  const helped = [[["a", 60], ["漢", 100], ["a", 60]], []];
  for (const family of ["Courier,E", "'Courier New', Nothing, \"E\", monospace", "monospace,E"]) assert.deepEqual(await run(family), helped, family);
  // Only one that the list names.
  assert.deepEqual((await run("Courier"))[1], ["missing_glyph"]);
});
