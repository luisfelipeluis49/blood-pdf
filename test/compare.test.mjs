// Checks word-position scoring in test/words.mjs and the recorded table in docs/pages.md.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { compare, match } from "./words.mjs";

test("match counts words within tolerance and reports differences", () => {
  const expected = {
    pages: 1,
    words: [
      [0, 10, 20, "Hello"],
      [0, 50, 20, "world"],
      [0, 90, 20, "again"],
    ],
  };
  const exact = match(expected, {
    pages: 1,
    words: [
      [0, 10.5, 19.5, "Hello"],
      [0, 50, 20, "world"],
      [0, 90.8, 20.2, "again"],
    ],
  });
  assert.equal(exact.right, 3);
  assert.equal(exact.total, 3);
  assert.deepEqual(exact.diff, []);

  const mixed = match(expected, {
    pages: 2,
    words: [
      [0, 10, 20, "Hello"],
      [0, 55, 20, "world"],
      [0, 120, 20, "extra"],
    ],
  });
  assert.equal(mixed.right, 1);
  assert.equal(mixed.total, 3);
  assert.equal(mixed.diff.length, 4); // page count, off "world", missing "again", extra "extra"
  assert.deepEqual(compare(expected, {
    pages: 2,
    words: [
      [0, 10, 20, "Hello"],
      [0, 55, 20, "world"],
      [0, 120, 20, "extra"],
    ],
  }), mixed.diff);
});

test("docs/pages.md table is well-formed and sorted best first", () => {
  const text = fs.readFileSync(new URL("../docs/pages.md", import.meta.url), "utf8");
  const rows = [];
  for (const line of text.split("\n")) {
    const m = /^\|\s*`([^`]+)`\s*\|\s*([\d.]+)%\s*\|\s*(\d+)\s*\/\s*(\d+)\s*\|\s*(\d+)\s*\/\s*(\d+)\s*\|$/.exec(line);
    if (!m) continue;
    const [, name, pct, right, total, pages, expectedPages] = m;
    rows.push({ name, pct: +pct, right: +right, total: +total, pages: +pages, expectedPages: +expectedPages });
  }
  assert.ok(rows.length >= 30 && rows.length <= 50, `expected 30 to 50 pages, got ${rows.length}`);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    assert.ok(r.right <= r.total, `${r.name}: right > total`);
    assert.equal(r.pct.toFixed(1), (r.total ? (r.right / r.total) * 100 : 100).toFixed(1), `${r.name}: pct mismatch`);
    if (i > 0) assert.ok(rows[i - 1].pct >= r.pct, `not sorted best first at ${r.name}`);
  }
});
