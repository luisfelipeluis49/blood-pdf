// Word positions in our PDFs, and how they compare with recorded ones.
import { read } from "./read.mjs";

/** Page setup of the test documents. */
export const PAGE = {
  width: 600,
  height: 800,
  margin: { top: 40, right: 40, bottom: 40, left: 40 },
  printBackground: true,
  preferCSSPageSize: true,
};

/** Words as [page, x, baseline, text], in px from the top left of the page. */
export function words(bytes) {
  const { pages } = read(bytes);
  const out = [];
  pages.forEach((page, k) => {
    const chars = page.text.flatMap((t) => t.chars.map((c) => ({ ...c, y: t.y, size: t.size })));
    // Pieces of a word may come from different elements.
    const line = (c) => Math.round(c.y * 2);
    chars.sort((a, b) => line(b) - line(a) || a.x - b.x);
    let word = null, end = 0, y = 0, size = 0;
    for (const c of chars) {
      if (/\s/.test(c.c)) { word = null; continue; }
      if (!word || line(c) !== y || c.size !== size || Math.abs(c.x - end) > c.size * 0.15) {
        word = [k, +(c.x / 0.75).toFixed(2), +((page.height - c.y) / 0.75).toFixed(2), ""];
        out.push(word);
      }
      word[3] += c.c;
      end = c.x + c.w;
      size = c.size;
      y = line(c);
    }
  });
  return { pages: pages.length, words: out };
}

/** Compares word positions; returns how many expected words matched and descriptions of every difference. */
export function match(expected, actual, limit = 1) {
  const out = [];
  let right = 0;
  if (expected.pages !== actual.pages) out.push(`${actual.pages} pages instead of ${expected.pages}`);
  const left = new Map();
  for (const w of actual.words) {
    const key = w[0] + w[3];
    left.get(key)?.push(w) ?? left.set(key, [w]);
  }
  const off = (a, b) => Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  for (const e of expected.words) {
    const list = left.get(e[0] + e[3]);
    if (!list?.length) {
      out.push(`page ${e[0] + 1}: no "${e[3]}" at ${e[1]}, ${e[2]}`);
      continue;
    }
    const at = list.reduce((best, w, i) => (off(w, e) < off(list[best], e) ? i : best), 0);
    const [w] = list.splice(at, 1);
    const [dx, dy] = [w[1] - e[1], w[2] - e[2]];
    if (Math.abs(dx) > limit || Math.abs(dy) > limit) {
      out.push(`page ${e[0] + 1}: "${e[3]}" at ${e[1]}, ${e[2]} is off by ${dx.toFixed(1)}, ${dy.toFixed(1)}`);
    } else {
      right++;
    }
  }
  for (const list of left.values()) for (const w of list) out.push(`page ${w[0] + 1}: extra "${w[3]}" at ${w[1]}, ${w[2]}`);
  return { right, total: expected.words.length, diff: out };
}

/** Descriptions of everything that is missing, extra or more than `limit` px from its place. */
export function compare(expected, actual, limit = 1) {
  return match(expected, actual, limit).diff;
}
