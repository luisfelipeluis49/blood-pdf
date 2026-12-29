// The page's style sheets in an inline SVG, checked in what the engine paints.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { ttf } from "./font.mjs";
import { objects, read } from "./read.mjs";

const NAMES = { 0: "black", 1: "white", "1 0 0": "red", "0 1 0": "lime", "0 0 1": "blue", "1 1 0": "yellow" };
const name = (c) => NAMES[c] ?? c;

/**
 * What each form paints, in order: `4 red` is a shape filled red, `4 blue/3` one with a blue stroke of width 3, and `F4 16 a` text in font F4.
 * 4 is the x that its first line goes to, which is the width of a `<rect>` at 0,0.
 */
const painted = async (html, options) => {
  const codes = [];
  const bytes = await pdf(html, { tagged: false, compress: false, onWarning: (w) => codes.push(w.code), ...options });
  const forms = [...Buffer.from(bytes).toString("latin1").matchAll(/\/Subtype\/Form[^]*?stream\n([^]*?)endstream/g)].map(([, content]) => {
    const out = [];
    let fill, stroke, width, size, font;
    for (const line of content.split("\n")) {
      const [, args, op] = /^(.*?) ?([A-Za-z*]+) ?$/.exec(line) ?? [];
      if (op === "rg" || op === "g") fill = name(args);
      if (op === "RG" || op === "G") stroke = name(args);
      if (/ w /.test(line)) width = line.split(" ")[0];
      if (op === "m") size = undefined;
      if (op === "l") size ??= args.split(" ")[0];
      if (op === "f" || op === "f*") out.push(`${size} ${fill}`);
      if (op === "S") out.push(`${size} ${stroke}/${width}`);
      if (op === "Tf") font = args.slice(1);
      if (op === "Tj") out.push(`${font} ${/\((.*)\)/.exec(args)[1]} ${fill}`);
    }
    return out;
  });
  return { forms, codes, text: Buffer.from(bytes).toString("latin1") };
};
const first = async (html, options) => (await painted(html, options)).forms[0];
const rect = (n, attributes = "") => `<rect width=${n} height=9 ${attributes} />`;
const svg = (content, attributes = "") => `<svg width=99 height=99 ${attributes}>${content}</svg>`;

const CHART = `:root{--brand:#00f}.bar{fill:red}.chart line{stroke:var(--brand);stroke-width:3}.icon{fill:none;stroke:lime;stroke-width:2}.off{display:none}`;
const CHART_BODY = `<svg class=chart width=200 height=100><rect class=bar width=30 height=70 /><line y1=90 x2=100 y2=90 /><rect class=off width=40 height=40 /></svg>
  <svg class=icon width=48 height=48><rect width=9 height=9 /></svg>`;

test("rules reach the shapes, from a style element, a linked sheet and @media print", async () => {
  const wanted = [["30 red", "100 blue/3"], ["9 lime/2"]];
  assert.deepEqual((await painted(`<style>${CHART}</style>${CHART_BODY}`)).forms, wanted);
  assert.deepEqual((await painted(`<link rel=stylesheet href=a.css>${CHART_BODY}`, { assets: { "a.css": CHART } })).forms, wanted);
  assert.deepEqual((await painted(`<style>.bar{fill:lime}@media print{${CHART}}@media screen{.bar{fill:blue}}</style>${CHART_BODY}`)).forms, wanted);
});

test("an attribute loses against any rule, a rule against style, and style against !important", async () => {
  assert.deepEqual(await first(`<style>*{fill:red}.b{fill:lime!important}</style>${svg(rect(1, "fill=blue") + rect(2, 'style="fill:blue"') + rect(3, 'class=b style="fill:blue"'))}`), ["1 red", "2 blue", "3 lime"]);
});

test("layers, specificity, order and nesting decide as they do for boxes", async () => {
  const sheet = `@layer low,high;@layer high{.a{fill:red}}@layer low{#x{fill:blue}}.b.b{fill:lime}.b{fill:red}.n{& rect{fill:blue}.c{fill:yellow;&:hover{fill:red}}>path{fill:lime}}`;
  assert.deepEqual(await first(`<style>${sheet}</style>${svg(rect(1, "id=x class=a") + rect(2, "class=b"))}`), ["1 red", "2 lime"]);
  assert.deepEqual(await first(`<style>${sheet}</style>${svg(`${rect(1)}<g>${rect(2, "class=c")}</g><path d="M0 0h3v3z"/>`, "class=n")}`), ["1 blue", "2 yellow", "3 lime"]);
});

test("selectors see where a shape stands", async () => {
  const sheet = `nav svg .a{fill:red}rect:nth-child(2){fill:lime}rect:last-child{fill:blue}rect:nth-of-type(4){fill:yellow}g+rect:nth-child(n){fill:red}[data-k=v]{fill:blue}svg::before{content:"x"}`;
  const shapes = rect(1, "class=a") + rect(2) + rect(3, "data-k=v") + "<g></g>" + rect(4) + rect(5);
  assert.deepEqual(await first(`<style>${sheet}</style><nav>${svg(shapes)}</nav>`), ["1 red", "2 lime", "3 blue", "4 red", "5 blue"]);
  assert.deepEqual(await first(`<style>${sheet}</style>${svg(`<!-- <g> -->${rect(1, "class=a")}<path/>`)}`), ["1 black"]);
});

test("selectors see where the svg and the elements around it stand, also when they need to know what follows", async () => {
  const three = (selector) => painted(`<style>${selector} rect{fill:red}</style>${`<p>${svg(rect(1))}</p>`.repeat(3)}`).then((p) => p.text.match(/\/I\d+ Do/g).map((name) => (name === "/I0 Do" ? "a" : "b")).join(""));
  assert.deepEqual(await Promise.all(["p:first-child", "p:last-child", "p:nth-of-type(2)", "p:nth-last-child(n+2)", "p:not(:last-child)", "p+p", "p"].map(three)), ["abb", "aab", "aba", "aab", "aab", "abb", "aaa"]);
});

test("shapes inherit from the svg and the elements around it", async () => {
  const around = (attributes) => `<style>.w{fill:red;stroke:blue;stroke-width:4}</style><div class=w><p>${svg(rect(1), attributes)}</div>`;
  assert.deepEqual(await painted(around("")).then((p) => [p.forms, p.codes]), [[["1 red", "1 blue/4"]], []]);
  assert.deepEqual(await first(around("fill=lime stroke=none")), ["1 lime"]);
  // Also against an attribute.
  assert.deepEqual(await first(`<style>.w{fill:red;stroke:lime}.i{fill:inherit;stroke:inherit}</style>${svg(rect(1, "class=i fill=blue stroke=none") + rect(2, "fill=blue stroke=none"), "class=w")}`), ["1 red", "1 lime/1", "2 blue"]);
  // What `<use>` shows is styled where it is defined and inherits where it is used.
  assert.deepEqual((await painted(`<style>.s .a{fill:red}.u{fill:blue}.u .a{fill:lime}</style><svg class=s style="display:none"><symbol id=i>${rect(1, "class=a") + rect(2)}</symbol></svg>${svg('<use href="#i"/>', "class=u")}`)).forms.at(-1), ["1 red", "2 blue"]);
});

test("var() has the variables of the place, in rules, style and attributes", async () => {
  const shapes = rect(1, "class=a") + rect(2, 'style="fill:var(--c)"') + rect(3, 'fill="var(--c)"') + rect(4, 'fill="var(--no, blue)"');
  assert.deepEqual((await painted(`<style>:root{--c:red}.a{fill:var( --c )}</style>${svg(shapes)}${svg(shapes, 'style="--c:lime"')}<div style="--c:red">${svg(shapes)}</div>`)).forms, [
    ["1 red", "2 red", "3 red", "4 blue"], ["1 lime", "2 lime", "3 lime", "4 blue"],
  ]);
  const { text } = await painted(`<style>:root{--d:5px, 2px;--sky:oklch(100% 0 0)}.a{stroke:var(--sky);stroke-dasharray:var(--d);stroke-linecap:round}</style>${svg(rect(1, "class=a"))}`);
  assert.match(text, /\n1 w 1 J 0 j \[5 2 \]0 d/);
});

test("currentColor is the colour where it applies", async () => {
  const sheet = `.i{fill:currentColor;color:lime}.g{color:red}.f{fill:currentcolor}svg{color:blue}`;
  assert.deepEqual(await first(`<style>${sheet}</style>${svg(`${rect(1, "class=f")}<g class=g>${rect(2, "class=f")}</g><g class=i>${rect(3)}<g color=red>${rect(4)}</g></g>`)}`), ["1 blue", "2 red", "3 lime", "4 red"]);
});

test("display, visibility, opacity, geometry, fill-rule and stops as rules", async () => {
  const sheet = `.off{display:none}.hid{visibility:hidden}.vis{visibility:visible}.wide{width:7px;transform:translate(5px,6px)}.eo{fill-rule:evenodd}.half{opacity:.5}.s{stop-color:red}`;
  const content = `<g class=off>${rect(1)}</g><g class=hid>${rect(2)}${rect(3, "class=vis")}</g>${rect(4, "class=wide")}`;
  const { forms, text } = await painted(`<style>${sheet}</style>${svg(`${content}<path class="eo half" d="M0 0h8v8z"/><linearGradient id=l><stop class=s /><stop offset=1 stop-color=blue /></linearGradient>${rect(9, 'fill="url(#l)"')}`)}`);
  assert.deepEqual(forms[0].slice(0, 2), ["3 black", "7 black"]);
  assert.match(text, /1\.000000 0\.000000 0\.000000 1\.000000 5\.000000 6\.000000 cm/);
  assert.match(text, /\/A128 gs\n0 g\n0 0 m\n8 0 l\n8 8 l\nh\nf\*/);
  assert.match(text, /\/C0\[1 0 0 ?\]\/C1\[0 0 1 ?\]/);
});

test("text takes its font from rules, also from the shorthand", async () => {
  const sheet = `html{font-size:10px}text{font:italic bold 12px/1.5 Georgia,serif}.m{font:20px monospace;text-anchor:end}.e{font-size:1.5em}.r{font-size:2rem}.k{font:inherit}`;
  const { forms, text } = await painted(`<style>${sheet}</style>${svg(`<text>a<tspan class=e>b</tspan></text><text class=m x=90>c<tspan class=r>d<tspan class=k>e</tspan></tspan></text>`)}`);
  assert.deepEqual(forms[0], ["F7 12 a black", "F7 18 b black", "F8 20 c black", "F8 20 d black", "F8 20 e black"]);
  assert.match(text, /1\.000000 0\.000000 0\.000000 1\.000000 -\S+ 0\.000000 cm/);
});

test("a dy in em counts in the font size that a rule gives the text", async () => {
  const { text } = await painted(`<style>.t{font-size:10px}</style>${svg("<text class=t y=20 dy=.5em>a</text>")}`);
  assert.match(text, /1 0 0 -1 0 25 Tm\(a\)Tj/);
});

test("SVGs that look alike share one drawing, and only those", async () => {
  const icon = svg(rect(1, "class=a") + rect(2, 'fill="var(--c, blue)"'));
  const sheet = `<style>.a{fill:red}.dark .a{fill:lime}#r7{font-weight:bold}tr:nth-child(odd){background:#eee}</style>`;
  const rows = Array.from({ length: 1000 }, (_, i) => `<tr id=r${i} style="--row:${i}"><td>${i}<td>${icon}`).join("");
  assert.deepEqual((await painted(`${sheet}<table>${rows}</table>`)).forms, [["1 red", "2 blue"]]);
  const places = `<div class=dark>${icon}</div>${icon}<p style="--c:yellow">${icon}</p>`;
  assert.deepEqual((await painted(sheet + places + places)).forms, [["1 lime", "2 blue"], ["1 red", "2 blue"], ["1 red", "2 yellow"]]);
  // The same declaration on another shape is another look.
  assert.deepEqual((await painted(`<style>.x :first-child,.y :last-child{fill:red}</style>${svg(rect(1) + rect(2), "class=x")}${svg(rect(1) + rect(2), "class=y")}`)).forms, [["1 red", "2 black"], ["1 black", "2 red"]]);
});

test("a style sheet in an SVG stays in it, and an SVG file sees none of the page", async () => {
  assert.deepEqual((await painted(`<style>.a{fill:red}</style>${svg(`<style>.a{fill:lime}</style>${rect(1, "class=a")}`)}${svg(rect(2, "class=a"))}`)).forms, [["1 lime"], ["2 red"]]);
  // It styles the `<svg>` itself, too, as Mermaid does, with the page's rules and `style` around it.
  const own = (attributes) => svg("<style>#m{fill:lime;font:20px serif}.x{fill:blue}</style><text>a</text>", `id=m ${attributes}`);
  assert.deepEqual((await painted(`<style>p{font-size:30px}svg.x{font-size:2em;fill:yellow!important}</style>${own("fill=red")}${own('style="fill:red"')}<p>${own("class=x")}`)).forms, [["F4 20 a lime"], ["F4 20 a red"], ["F4 20 a yellow"]]);
  // Its box is transformed once.
  const turned = (attributes) => painted(`<style>.r{transform:translate(5px,6px)}</style>${svg(`<style></style>${rect(1)}`, attributes)}`).then((p) => p.text.match(/ 5\.000000 6\.000000 cm/g)?.length ?? 0);
  assert.deepEqual(await Promise.all(["class=r", 'style="transform:translate(5px,6px)"', 'transform="translate(5,6)"'].map(turned)), [0, 0, 1]);
  const file = (content) => `<img src="data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9">${content}</svg>`)}">`;
  const page = `<style>*{fill:red;--c:red}</style>${file(`<style type="text/css"><![CDATA[ .a{fill:#0f0;} ]]></style>${rect(1, 'class="a"')}${rect(2)}`)}${file(rect(3, 'style="fill:var(--c,blue)"'))}`;
  assert.deepEqual((await painted(page)).forms, [["1 lime", "2 black"], ["3 blue"]]);
  // However many styles there are before, none of a shape in one SVG is taken for one in another.
  for (let n = 0; n < 60; n++) {
    const before = Array.from({ length: n }, (_, i) => `<i style="--i:${i}"></i>`).join("");
    const inline = svg(`<style>g{fill:red}</style><g><g>${rect(1)}</g></g>`);
    const { forms } = await painted(`<style>:nth-child(1){stroke:none}</style>${before}${inline}${svg(`<style></style><g>${rect(2)}</g>`)}${file(`<style></style><g><g><g>${rect(3)}</g></g></g>`)}`);
    assert.deepEqual(forms, [["1 red"], ["2 black"], ["3 black"]], `${n} elements before`);
  }
  // Found by the fuzzer: these selectors and defaults point into the text of the page, which is longer than the file.
  const late = `<style>@property --p{syntax:"*";inherits:true;initial-value:red}[title]~p{color:red}[title]+b{color:red}</style>`;
  assert.deepEqual((await painted(`${" ".repeat(999)}${late}${file(rect(3, 'title="" style="fill:var(--p,blue)"') + rect(4))}`)).forms, [["3 blue", "4 black"]]);
});

test("an SVG file sees nothing of a page with margin boxes either", async () => {
  // Its variables stand further back in the page than the file is long.
  const page = `<style>@page{@bottom-center{content:"x"}}${" ".repeat(500)}:root{--c:red}</style><img src=a.svg>`;
  const file = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" style="fill:var(--c,blue)"/></svg>';
  assert.deepEqual((await painted(page, { assets: { "a.svg": file } })).forms, [["4 blue"]]);
});

test("header and footer templates have their own rules", async () => {
  const template = (n, sheet) => `<style>${sheet}</style>${svg(rect(n, "class=a"))}`;
  const options = { displayHeaderFooter: true, margin: { top: 120, bottom: 120 }, headerTemplate: template(1, ".a{fill:blue}"), footerTemplate: template(2, "") };
  assert.deepEqual((await painted(template(3, ".a{fill:red}"), options)).forms.map((f) => f[0]).sort(), ["1 blue", "2 black", "3 red"]);
});

test("a filter warns where it is used, and properties that shapes inherit don't", async () => {
  const codes = async (html) => (await painted(html)).codes;
  assert.deepEqual(await codes(`<style>.f{filter:blur(2px)}</style>${svg(rect(1, "class=f"))}`), ["unsupported_svg"]);
  assert.deepEqual(await codes(svg(`<defs><filter id=f></filter></defs>${rect(1, 'filter="url(#f)"')}`)), ["unsupported_svg"]);
  assert.deepEqual(await codes(`<style>.f{filter:none}p{fill:red;stroke-width:2;text-anchor:middle}</style><p>a${svg(`<defs><filter id=f></filter></defs>${rect(1, "class=f")}`)}`), []);
});

test("rules times shapes come to an end", { timeout: 30000 }, async () => {
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join("");
  // These took minutes, or all the memory, without a limit.
  const { codes } = await painted(`<style>${"rect{fill:red}".repeat(8000)}</style>${svg(many(8000, (i) => `<rect style="--i:${i}"/>`))}`);
  assert.deepEqual(codes, ["unsupported_svg"]);
  await painted(`<style>${"rect,".repeat(5000)}rect{${"fill:red;".repeat(5000)}}</style>${svg(rect(1))}`);
  await painted(`<style>.a{${"fill:red;".repeat(20000)}}</style>${svg(`<g id=u><rect class=a /></g>${'<rect class=a /><use href="#u"/>'.repeat(5000)}`)}`);
});

test("a chart of many shapes with a style each stays below the limit, also with what Tailwind declares for all elements", { timeout: 30000 }, async () => {
  const variables = Array.from({ length: 50 }, (_, i) => `--tw-${i}: ;`).join("");
  const bars = Array.from({ length: 15000 }, (_, i) => rect(1, `class=b style="fill:rgb(${i % 256},${i >> 8},9)"`)).join("");
  const { forms, codes } = await painted(`<style>*,::before,::after{${variables}}*,::before,::after{box-sizing:border-box;border-width:0}.b{fill:red}</style>${svg(bars)}`);
  assert.deepEqual(codes, []);
  assert.equal(new Set(forms[0]).size, 15000);
});

test("clip-path and mask on the <svg> itself count in px, whatever its view box", async () => {
  const defs = `<svg width=0 height=0><clipPath id=c><rect width=40 height=30 /></clipPath><clipPath id=o clipPathUnits=objectBoundingBox><rect width=1 height=1 /></clipPath><mask id=m><rect width=20 height=10 fill=white /></mask></svg>`;
  const run = async (style, size = "width=100 height=100", box = "0 0 50 50") => {
    const { text, codes } = await painted(`${defs}<svg ${size} viewBox="${box}" style="${style}"><rect width=50 height=50 fill=red /></svg>`);
    assert.deepEqual(codes, []);
    return text.replace(/\.0+ /g, " ").replace(/(\.\d*?)0+ /g, "$1 ");
  };
  // The clip is that of any element: 40 by 30 px from the upper left corner of the box.
  const clipped = /q\n128 (\d+) m\n768 \1 l\n768 (\d+) l\n128 \2 l\n128 \1 l\nh\nW  n\n/;
  for (const args of [["clip-path:url(#c)"], ["width:100px;clip-path:url('#c')", ""], ["clip-path:url(#c)", undefined, "-20 -10 50 50"]]) {
    const [, top, bottom] = clipped.exec(await run(...args));
    assert.equal(top - bottom, 30 * 16);
  }
  assert.match(await run("clip-path:url(#o)"), /q\n128 (\d+) m\n1728 \1 l\n1728 \d+ l\n128 \d+ l\n128 \1 l\nh\nW  n\n/);
  assert.match(await run("mask:url(#m)"), /q\n0\.5 0 0 0\.5 0 0 cm\n\/M0 gs\n2 0 0 2 0 0 cm\n[^]*\/SMask<<\/S\/Luminosity/);
  assert.doesNotMatch(await run("clip-path:url(#c);clip-path:none"), /W  n/);
  // Other elements can't do the mask.
  for (const [style, codes] of [["clip-path:url(#c)", []], ["mask:url(#m)", ["unsupported_css"]]]) assert.deepEqual((await painted(`${defs}<div style="${style}">a<svg width=9 height=9><rect width=9 height=9 /></svg></div>`)).codes, codes);
});

test("text takes fonts of the page's own, with kerning, wherever they are asked for", async () => {
  const chars = { " ": 250, A: 600, V: 600, a: 500, b: 500 };
  const kern = Buffer.from([0, 0, 0, 1, 0, 0, 0, 20, 0, 1, 0, 1, 0, 6, 0, 0, 0, 0, 0, 2, 0, 3, 0xff, 0x88]);
  const box = ttf({ widths: chars, more: { kern } });
  const face = (more = "", name = "Box") => `<style>@font-face{font-family:${name};src:url(${name}.ttf)${more}}</style>`;
  const run = async (html, assets = { "Box.ttf": box }) => {
    const codes = [];
    const bytes = await pdf("<body style=margin:0>" + html, { tagged: false, assets, margin: { top: 0, right: 0, bottom: 0, left: 0 }, onWarning: (w) => codes.push(w.code) });
    const forms = objects(bytes).slice(1).filter((o) => /\/Subtype\/Form/.test(o.dict)).map((o) => Buffer.from(o.data).toString("latin1"));
    return { t: forms.join("\n"), words: read(bytes).pages[0].text, codes };
  };
  for (const html of [
    face() + `<style>text{font-family:Box}</style>` + svg(`<text y=20>AV b</text>`),
    face() + `<style>.c{font:16px 'Box',serif}</style>` + svg(`<text y=20 class=c>AV b</text>`),
    face() + svg(`<text y=20 font-family="Box, serif">AV b</text>`),
    face() + svg(`<g style="font-family:Box"><text y=20>AV b</text></g>`),
    face() + svg(`<text y=20>AV b</text>`, "font-family=Box"),
    face() + `<div style="--f:Box">` + svg(`<text y=20 style="font-family:var(--f)">AV b</text>`),
    face() + `<div style="font-family:Box">` + svg(`<text y=20>AV b</text>`),
  ]) {
    const { t, codes } = await run(html);
    assert.deepEqual(codes, [], html);
    assert.match(t, /\/F32 16 Tf\n1 0 0 -1 0 20 Tm\[\(A\)120\(V b\)\]TJ/, html);
  }
  // Kerning counts for the anchor, and a space at the end does not: 600 - 120 + 600 = 1080, so 17.28 px.
  const { words } = await run(face() + svg(`<text x=100 y=20 text-anchor=end font-family=Box>\n AV \n</text>`));
  assert.ok(Math.abs(words[0].x - (100 - 17.28) * 0.75) < 0.05, `${words[0].x}`);
  // Thickened and slanted when the family has nothing better.
  assert.match((await run(face() + svg(`<text y=20 font-family=Box font-weight=bold>b</text>`))).t, /\[\]0 d\nBT\n[^]*w 2 Tr\n\(b\)Tj\n0 Tr/);
  assert.match((await run(face() + svg(`<text y=20 font-family=Box font-style=italic>b</text>`))).t, /1 0 \.25 -1 0 20 Tm/);
  // External SVG images resolve document-loaded `@font-face` families.
  const file = `<img src="data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="99" height="50"><text y="20" font-family="Box">AV</text></svg>`)}">`;
  assert.match((await run(face() + `<p style="font-family:Box">b</p>` + file)).t, /\/F32 16 Tf\n1 0 0 -1 0 20 Tm\[\(A\)120\(V\)\]TJ/);
  // Only what text asks for is loaded, and a font for some characters when an SVG has them.
  assert.deepEqual((await run(face() + svg(`<text y=20>AV</text>`), {})).codes, []);
  assert.deepEqual((await run(face() + svg(`<text y=20 font-family=Box>AV</text>`), {})).codes, ["missing_font"]);
  const parts = face(";unicode-range:U+61") + face(";unicode-range:U+62").replace("Box.ttf", "Rest.ttf");
  assert.deepEqual((await run(parts + `<p style="font-family:Box">a</p>`)).codes, []);
  assert.deepEqual((await run(parts + `<p style="font-family:Box">a</p>` + svg(`<text y=20 font-family=Box>b</text>`))).codes, ["missing_font"]);
});

test("a font of last resort is fetched for text in an SVG as well", async () => {
  const asked = [];
  const fonts = [{ family: "serif", data: () => (asked.push(1), ttf({ widths: { Ж: 700 } })) }];
  const run = (text) => pdf(`<svg width=99 height=50><text y=20>${text}</text></svg>`, { tagged: false, fonts, onWarning: assert.fail });
  await run("a");
  assert.deepEqual(asked, []);
  for (const text of ["Ж", "&#1046;"]) assert.equal(read(await run(text)).pages[0].text[0].s, "Ж");
  assert.equal(asked.length, 2);
  // Also when it is a font for names of its own, and another one was asked for.
  const two = [{ family: "A", data: ttf({ widths: { a: 500 } }) }, { family: "B", data: ttf({ widths: { Ж: 700 } }) }];
  const bytes = await pdf(`<svg width=99 height=50><text y=20 font-family=A>Ж</text></svg>`, { tagged: false, fonts: two, onWarning: assert.fail });
  assert.equal(read(bytes).pages[0].text[0].s, "Ж");
});
