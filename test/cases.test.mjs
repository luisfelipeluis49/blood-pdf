// Every document in test/cases has to look the way Chromium lays it out: `node tools/compare.mjs --save` records that.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { liberation } from "../fonts/mod.js";
import { hyphenate } from "../hyphens/mod.js";
import { pdf } from "../js/mod.js";
import { compare, PAGE, words } from "./words.mjs";

const dir = new URL("./cases/", import.meta.url);
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".html"))) {
  const name = file.slice(0, -5);
  test(name, async () => {
    const own = new URL(name + ".json", dir);
    const options = { ...PAGE, ...(fs.existsSync(own) ? JSON.parse(fs.readFileSync(own, "utf8")) : {}) };
    const expected = JSON.parse(fs.readFileSync(new URL(`./expected/${name}.json`, import.meta.url), "utf8"));
    for (const compress of [false, true]) {
      const bytes = await pdf(fs.readFileSync(new URL(file, dir)), { tagged: false, ...options, compress, fonts: liberation, hyphenate });
      assert.deepEqual(compare(expected, words(bytes)), []);
    }
  });
}
