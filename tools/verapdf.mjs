// Checks PDF/A and PDF/UA files with veraPDF, the validator of the PDF Association: node tools/verapdf.mjs
//
// Uses native `verapdf` CLI (via VERAPDF env or PATH) when available, otherwise falls back to Docker.
// Most cases in test/cases/ go through it, each as every kind of file, with the Liberation fonts.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { liberation } from "../fonts/mod.js";
import { pdf } from "../js/mod.js";
import { paints, pictures, ttf } from "../test/font.mjs";
import { PAGE } from "../test/words.mjs";

const IMAGE = "verapdf/cli@sha256:63368707c56282f201d51c04b6697e0f25ba80fae48a855955cecb31512f2d88"; // 1.30
const cases = fileURLToPath(new URL("../test/cases/", import.meta.url));
// Docker from a snap sees nothing outside of the home directory.
const dir = fs.mkdtempSync(path.join(process.env.CI ? os.tmpdir() : os.homedir(), "blood-pdf-verapdf-"));
const invoice = { name: "factur-x.xml", data: "<x/>", description: "data" };
// What only the author of a document can put right: h1 comes first, images have an alt, rows have the same number of cells.
const AUTHOR = {
  "7.4.2-1": /./,
  "7.3-1": /./,
  "7.2-43": /^(breaks|cols\.|repeated-tags|tablesizes)/,
  "8.2.5.28.2-1": /./,
  "8.2.5.26-4": /^(breaks|cols\.|repeated-tags|tablesizes)/,
};
const ALL_KINDS = {
  "1b": { metadata: { pdfa: "1b" } },
  "2b": { metadata: { pdfa: "2b" } },
  "2u": { metadata: { pdfa: "2u" }, tagged: true, outline: true },
  "2a": { metadata: { pdfa: "2a" }, tagged: true, outline: true },
  "3b": { metadata: { pdfa: "3b" }, attachments: [invoice], compress: true },
  "3a": { metadata: { pdfa: "3a" }, tagged: true, outline: true, attachments: [invoice] },
  "4": { metadata: { pdfa: "4" } },
  ua1: { metadata: { pdfua: true }, tagged: true, outline: true },
  ua2: { metadata: { pdfua: 2 }, tagged: true, outline: true },
};
const wanted = process.env.VERAPDF_FLAVOURS?.split(",").map((s) => s.trim()).filter(Boolean) ?? ["2b", "2u", "3b", "4", "ua1"];
const kinds = Object.fromEntries(wanted.map((k) => [k, ALL_KINDS[k]]));
const run = promisify(execFile);

async function detectNative() {
  const bin = process.env.VERAPDF || "verapdf";
  try {
    await run(bin, ["--version"]);
    return bin;
  } catch {
    return null;
  }
}
const nativeBin = await detectNative();

// A font with a gradient that fades, one glyph in another, and layers.
const line = [0, [0, 0, 1], [1, 1, 0.2]];
const widths = { a: 500, b: 700, c: 600 };
const painted = ttf({ widths, more: paints(widths, { a: [10, [4, line, 0, 0, 500, 0, 0, 100], "a"], b: [32, [10, [2, 0, 1], "b"], 5, [10, [8, line, 300, 300, -1, 1], "c"]] }, [[255, 0, 0, 255], [0, 0, 255, 255]], { flat: { c: [["c", 0], ["a", 65535]] } }) });
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/7yMK/gAAAABJRU5ErkJggg==", "base64");
const pictured = ttf({ widths: { d: 900, e: 900 }, more: pictures({ d: 900, e: 900 }, { d: PIXEL }) });
const COLOURS = "<style>@font-face{font-family:E;src:url(e)}@font-face{font-family:P;src:url(p)}p{font:40px E,P}</style><p>abcab</p><p style='opacity:.5'>abc</p><p style='font-family:P'>dded";

let bad = 0, count = 0, left = 0;
try {
  fs.chmodSync(dir, 0o755);
  await Promise.all(Object.entries(kinds).map(async ([flavour, options]) => {
    const folder = path.join(dir, flavour);
    fs.mkdirSync(folder);
    for (const file of [...fs.readdirSync(cases).filter((f) => f.endsWith(".html")), "colours.html"]) {
      const html = file === "colours.html" ? COLOURS : fs.readFileSync(path.join(cases, file), "utf8");
      const o = { ...PAGE, tagged: false, printBackground: true, fonts: liberation, assets: { e: painted, p: pictured }, onWarning() {}, ...options };
      o.metadata = { title: file, lang: "en", ...o.metadata };
      try {
        fs.writeFileSync(path.join(folder, file.replace(".html", ".pdf")), await pdf(html, o));
      } catch (error) {
        // A character that no font has can't be in such a file.
        if (!/font/i.test(error.message)) throw error;
        left++;
      }
    }
    // Prefer native veraPDF CLI when available; otherwise fall back to Docker.
    // It looks up its own name for every warning, which takes long without a network, so that has an address in Docker.
    // It ends with an error when a file is not valid.
    const veraArgs = ["--flavour", flavour, "--format", "json", "--maxfailuresdisplayed", "1"];
    const r = nativeBin
      ? await run(nativeBin, [...veraArgs, folder], { maxBuffer: 1e9 }).catch((error) => error)
      : await run("docker", ["run", "--rm", "--network=none", "--hostname", "v", "--add-host", "v:127.0.0.1", "-v", `${folder}:/data:ro`, IMAGE, ...veraArgs, "/data"], { maxBuffer: 1e9 }).catch((error) => error);
    if (!r.stdout) throw r;
    for (const job of JSON.parse(r.stdout).report.jobs) {
      count++;
      const name = path.basename(job.itemDetails.name);
      const results = [job.validationResult ?? []].flat();
      const failed = results.flatMap((v) => v.details?.ruleSummaries ?? []).filter((s) => s.status === "failed" || s.ruleStatus === "FAILED");
      if (results.length && results.every((v) => v.compliant)) continue;
      const own = failed.filter((s) => !AUTHOR[`${s.clause}-${s.testNumber}`]?.test(name));
      if (failed.length && !own.length) continue;
      bad++;
      console.log(`${flavour} ${name}: ${own.map((s) => `${s.clause}-${s.testNumber} ${s.description}`).join("; ") || job.taskException?.exceptionMessage || "not checked"}`);
    }
  }));
} finally {
  fs.rmSync(dir, { recursive: true });
}
console.log(`${count} files checked, ${bad} not valid; ${left} left out because a font lacks a character`);
process.exitCode = bad || !count ? 1 : 0;
