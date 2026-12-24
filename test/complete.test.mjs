// Nothing may get lost, doubled or covered at a page end. Random documents carry a number in every word; each has to
// come out once, inside the page area, and not on top of another one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pdf } from "../js/mod.js";
import { read } from "./read.mjs";

function generator(seed) {
  let s = seed;
  const next = (n) => (s = (s * 48271) % 2147483647) % n;
  return { next, pick: (list) => list[next(list.length)], chance: (percent) => next(100) < percent };
}

/** A document of nested boxes; returns its HTML and the number of words in it. */
function make(seed) {
  const r = generator(seed * 7919 + 1);
  const floats = seed % 3 === 0;
  let count = 0;
  const words = (n) => Array.from({ length: n }, () => `w${++count}`).join(" ");
  const style = () => {
    const out = [];
    if (r.chance(30)) out.push(`padding:${r.next(20)}px`);
    if (r.chance(30)) out.push(`margin:${r.next(30)}px 0`);
    if (r.chance(20)) out.push(`border:${1 + r.next(4)}px solid`);
    if (r.chance(8)) out.push("break-inside:avoid");
    if (r.chance(4)) out.push("break-before:page");
    if (r.chance(5)) out.push("break-after:avoid");
    if (r.chance(10)) out.push(`font-size:${8 + r.next(16)}px`);
    if (r.chance(5)) out.push(`min-height:${r.next(500)}px`);
    return out.length ? ` style="${out.join(";")}"` : "";
  };
  const block = (depth) => {
    switch (r.next(depth > 3 ? 3 : 11)) {
      case 0: case 1: return `<p${style()}>${words(1 + r.next(60))}</p>`;
      case 2: return `<h2${style()}>${words(1 + r.next(6))}</h2>`;
      case 3: return `<div${style()}>${blocks(depth + 1, 4)}</div>`;
      case 4: return `<ul${style()}>${Array.from({ length: 1 + r.next(8) }, () => `<li${style()}>${r.chance(20) ? blocks(depth + 1, 2) : words(1 + r.next(20))}</li>`).join("")}</ul>`;
      case 5: case 6: {
        const cols = 1 + r.next(4);
        const row = () => `<tr>${Array.from({ length: cols }, () => `<td${style()}>${r.chance(10) ? blocks(depth + 1, 2) : words(1 + r.next(12))}</td>`).join("")}</tr>`;
        const head = r.chance(40) ? `<thead><tr>${"<th>head</th>".repeat(cols)}</tr></thead>` : "";
        return `<table${r.chance(50) ? ' border="1"' : ""} style="border-collapse:${r.pick(["collapse", "separate"])}">${head}${Array.from({ length: 1 + r.next(25) }, row).join("")}</table>`;
      }
      case 7: return `<div style="display:flex;gap:${r.next(10)}px;${r.pick(["", "align-items:center", "flex-direction:column", "flex-wrap:wrap"])}">${Array.from({ length: 1 + r.next(4) }, () => `<div${style()}>${blocks(depth + 1, 2)}</div>`).join("")}</div>`;
      case 8: return `<div style="display:grid;gap:${r.next(10)}px;grid-template-columns:repeat(${1 + r.next(3)},1fr)">${Array.from({ length: 1 + r.next(9) }, () => `<div${style()}>${r.chance(20) ? blocks(depth + 1, 2) : words(1 + r.next(20))}</div>`).join("")}</div>`;
      case 9: return depth > 0 ? block(depth) : `<div style="column-count:${2 + r.next(2)};column-gap:${8 + r.next(12)}px">${blocks(4, 6)}</div>`;
      case 10: if (!floats) return block(depth);
        // falls through
      default: return `<div style="float:${r.pick(["left", "right"])};width:${20 + r.next(40)}%">${blocks(depth + 1, 2)}</div><p>${words(r.next(80))}</p><div style="clear:both"></div>`;
    }
  };
  const blocks = (depth, n) => Array.from({ length: 1 + r.next(n) }, () => block(depth)).join("");
  let html = "";
  while (count < 900) html += block(0);
  return { html: `<!doctype html><body style="margin:0;font:12px Arial">${html}`, count };
}

/** What is wrong with the pages of document `seed`, if anything. */
export async function check(seed) {
  const { html, count } = make(seed);
  const margin = { top: 40, right: 40, bottom: 40, left: 40 };
  const { pages, height } = read(await pdf(html, { width: 500, height: 600, margin, tagged: false }));
  const seen = new Array(count + 1).fill(0);
  const problems = [];
  pages.forEach((page, p) => {
    for (const t of page.text) {
      for (const [, n] of t.s.matchAll(/w(\d+)/g)) {
        if (seen[+n]) problems.push(`w${n} is on page ${seen[+n]} and on page ${p + 1}`);
        seen[+n] = p + 1;
      }
      if (/w\d/.test(t.s) && (t.y < 28 || t.y > height - 30 + 1)) problems.push(`"${t.s.slice(0, 20)}" is outside page ${p + 1}, at ${t.y.toFixed(1)}`);
    }
  });
  // Words in narrow floats may stick out, as they do in browsers.
  if (!html.includes("float:")) {
    pages.forEach((page, p) => {
      const boxes = page.text.filter((t) => /\S/.test(t.s)).map((t) => ({ s: t.s, x: t.chars[0].x, r: t.chars.at(-1).x + t.chars.at(-1).w, y: t.y, h: t.size * 0.65 })).sort((a, b) => a.y - b.y);
      boxes.forEach((a, i) => {
        for (let k = i + 1; k < boxes.length && boxes[k].y < a.y + a.h - 0.5; k++) {
          const b = boxes[k];
          if (Math.min(a.r, b.r) - Math.max(a.x, b.x) > 1) problems.push(`"${a.s.slice(0, 20)}" and "${b.s.slice(0, 20)}" overlap on page ${p + 1}`);
        }
      });
    });
  }
  for (let n = 1; n <= count; n++) if (!seen[n]) problems.push(`w${n} is missing`);
  return { problems, pages: pages.length, html };
}

test("every word comes out once, on a page", async () => {
  for (let seed = 1; seed <= 150; seed++) {
    const { problems } = await check(seed);
    assert.deepEqual(problems.slice(0, 3), [], `document ${seed}`);
  }
});
