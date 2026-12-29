// The structure tree of tagged files: which element each text belongs to, and that packed files say the same as plain ones.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { objects } from "./read.mjs";

const latin = (b) => Buffer.from(b).toString("latin1");
const options = { format: "A4", tagged: true, printBackground: true };

/** The tree as lines, indented by depth: roles with their attributes, and the texts in them. Checks parents and the parent tree. */
function tree(bytes) {
  const objs = objects(bytes);
  const root = +/\/StructTreeRoot (\d+) 0 R/.exec(objs[1].dict)[1];
  const [, top, parents] = /\/K (\d+) 0 R\/ParentTree (\d+) 0 R/.exec(objs[root].dict);
  const lists = new Map([...objs[+parents].dict.matchAll(/(\d+)\[([^\]]*)\]/g)].map(([, k, refs]) => [+k, [...refs.matchAll(/(\d+) 0 R/g)].map((m) => +m[1])]));
  // Texts and their owners by the page or form that has them and MCID.
  const texts = new Map(), owners = new Map();
  objs.forEach((page, i) => {
    const of = page?.dict.startsWith("<</Type/Page/") ? objs[+/\/Contents (\d+) 0 R/.exec(page.dict)[1]] : /\/Subtype\/Form.*\/StructParents/.test(page?.dict) && page;
    if (!of) return;
    const content = latin(of.data);
    for (const [, id, ops] of content.matchAll(/\/\w+<<\/MCID (\d+)>>BDC\n([^]*?)EMC\n/g)) {
      texts.set(`${i} ${id}`, [...ops.matchAll(/\(((?:\\.|[^\\)])*)\)Tj/g)].map((m) => m[1]).join(""));
    }
    lists.get(+/\/StructParents (\d+)/.exec(page.dict)[1]).forEach((owner, id) => owners.set(`${i} ${id}`, owner));
  });
  const lines = [];
  const walk = (id, parent, depth) => {
    const { dict } = objs[id];
    assert.equal(+/\/P +(\d+) 0 R/.exec(dict)[1], parent, `parent of ${id}`);
    const page = /\/Pg +(\d+) 0 R/.exec(dict)?.[1];
    lines.push("  ".repeat(depth) + /^<<\/S\/(\w+)/.exec(dict)[1] + (/\/A<<.*?>>/.exec(dict)?.[0].replace(/ +/g, " ") ?? ""));
    const kids = /\/K([ [].*)>>\s*$/.exec(dict)?.[1] ?? "";
    for (const [, pg, mcid, kid, own] of kids.replace(/<<\/Type\/OBJR[^>]*>>/g, "").replace(/\/Pg +\d+ 0 R\/Stm/g, "/Pg").matchAll(/<<\/Type\/MCR\/Pg +(\d+) 0 R\/MCID +(\d+)>>|(\d+) 0 R|(\d+)/g)) {
      if (kid) {
        walk(+kid, id, depth + 1);
        continue;
      }
      const key = `${pg ?? page} ${mcid ?? own}`;
      assert.equal(owners.get(key), id, `the parent tree says something else about ${key}`);
      lines.push("  ".repeat(depth + 1) + JSON.stringify(texts.get(key)));
      texts.delete(key);
    }
  };
  walk(+top, root, 0);
  assert.equal(texts.size, 0, "content that no element has");
  return lines;
}

test("generated texts belong to their element, in whatever order they were made", async () => {
  // Tabs, quotes and form fields write their texts at different times.
  const lines = tree(await pdf(`<style>.q::before{content:"before "}</style><pre>a\tb</pre><p class=q>one<p>two <input value="field"> three
    <ul><li class=q>four<li>five</ul><pre>c\td</pre><table><tr><td class=q>six<td>seven</table>`, { ...options, compress: false }));
  const said = [];
  lines.forEach((line, i) => { if (line.includes('"')) said.push(`${lines.slice(0, i).findLast((l) => !l.includes('"')).trim()}: ${JSON.parse(line)}`); });
  assert.deepEqual(said.filter((s) => !s.startsWith("Lbl")).map((s) => s.replace(/ +/g, " ")), [
    "Code: a b", "P: before one", "P: two ", "P: field three", "LBody: before four", "LBody: five", "Code: c d", "TD: before six", "TD: seven",
  ]);
});

test("long tables: the packed file has the same tree, in at most 2.5 times the space of one without tags", async () => {
  // The table of the benchmark: a number, three words, and two more numbers.
  const words = "the quick brown fox jumps over a lazy dog while seven wizards pack my box with five dozen jugs of fine liquid".split(" ");
  let s = 7;
  const next = (n) => (s = (s * 48271) % 2147483647) % n;
  const word = () => words[next(words.length)];
  const rows = Array.from({ length: 1500 }, (_, i) => `<tr><td>${i + 1}<td>${word()} ${word()} ${word()}<td class=n>${next(90)}<td class=n>${(next(1e7) / 100).toFixed(2)}`).join("");
  const table = `<style>body{font:11px/1.4 Arial}table{width:100%;border-collapse:collapse}td{padding:4px 6px;border-bottom:1px solid #ddd}.n{text-align:right}</style>
    <table><thead><tr><th>#<th>Article<th>Pieces<th>Price</thead>${rows}</table>`;
  // Cells of all kinds: with spans, languages, links, blocks, other tables, on two pages, and empty.
  const mixed = `<p>Text<table>${Array.from({ length: 90 }, (_, i) => `<tr><th scope=row>${i}<td${i % 9 ? "" : " lang=de"}>${i % 4 ? "x" : ""}<td><a href="https://example.org/${i}">link</a>${i % 30 ? "" : "<table><tr><td>in<td>side</table>"}<td><p>a<p>b`).join("")}<tr><td colspan=4>${"long ".repeat(9000)}</table><p>End`;
  for (const html of [table, mixed]) {
    const packed = await pdf(html, { ...options, compress: true });
    assert.match(latin(packed), /\/ObjStm\/N +\d+\/First +\d+\/Filter\/FlateDecode\/DecodeParms<<\/Predictor 12\/Columns \d+>>/);
    assert.deepEqual(tree(packed), tree(await pdf(html, { ...options, compress: false })));
  }
  const [tagged, untagged] = await Promise.all([true, false].map((t) => pdf(table, { ...options, tagged: t, compress: true })));
  assert.ok(tagged.length <= untagged.length * 2.5, `${tagged.length} bytes with tags, ${untagged.length} without`);
});

test("text inside of masks and blend modes is tagged in the form that has it", async () => {
  const html = `<title>t</title><p>a<div style="mix-blend-mode:multiply"><p>b<p>c<div style="mask-image:linear-gradient(red,blue)"><p>d</div><p>e</div><p>f
    <p style="mix-blend-mode:multiply;font-size:900px">g h</p><p style="mix-blend-mode:screen"><a href="https://example.org">i</a></p>`;
  for (const compress of [false, true]) {
    const lines = tree(await pdf(html, { ...options, compress })).map((l) => l.trim().replace(/ +/g, " "));
    assert.equal(lines.filter((l) => l[0] === '"').map((l) => JSON.parse(l).trim()).join(""), "abcdefghi");
    assert.deepEqual(lines.slice(1, 11), ["P", '"a"', "Div", "P", '"b"', "P", '"c"', "Div", "P", '"d"']);
  }
});
