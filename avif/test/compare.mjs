// How far the pictures are from those that Chromium shows: node avif/test/compare.mjs [--save] [file.avif …]
// `--save` records those of files/ in expected.json. Look at the numbers first: up to 3 is rounding.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { avif } from "../js/mod.js";
import { unpack } from "./read.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright-core");
const folder = fileURLToPath(new URL("files/", import.meta.url));
const args = process.argv.slice(2), save = args[0] === "--save" && args.splice(0, 1).length > 0;
const files = args.length ? args : fs.readdirSync(folder).filter((f) => f.endsWith(".avif")).map((f) => folder + f);
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chromium" });
const page = await browser.newPage(), expected = {};
for (const file of files) {
  const data = fs.readFileSync(file), name = path.basename(file, ".avif"), png = await avif({ a: data })("a", "image");
  const seen = await page.evaluate(async (text) => {
    const image = new Image();
    image.src = "data:image/avif;base64," + text;
    try { await image.decode(); } catch { return null; }
    const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight), c = canvas.getContext("2d");
    c.drawImage(image, 0, 0);
    const { data } = c.getImageData(0, 0, canvas.width, canvas.height);
    let out = "";
    for (let k = 0; k < data.length; k += 32768) out += String.fromCharCode(...data.subarray(k, k + 32768));
    return [canvas.width, canvas.height, btoa(out)];
  }, data.toString("base64"));
  if (png === data) { console.log(`${name}: not decoded, Chromium ${seen ? "shows it" : "doesn't either"}`); continue; }
  const [w, h, n, pixels] = unpack(png);
  expected[name] = [w, h, n, crypto.createHash("sha256").update(pixels).digest("hex")];
  if (!seen) { console.log(`${name}: ${w} × ${h}, Chromium doesn't show it`); continue; }
  if (w !== seen[0] || h !== seen[1]) { console.log(`${name}: ${w} × ${h} and not ${seen[0]} × ${seen[1]}`); continue; }
  const want = Buffer.from(seen[2], "base64");
  let sum = 0, max = 0, count = 0, alpha = 0;
  for (let i = 0; i < w * h; i++) {
    const a = n === 4 ? pixels[i * 4 + 3] : 255;
    alpha = Math.max(alpha, Math.abs(a - want[i * 4 + 3]));
    // The canvas multiplies colours by how opaque they are, so faint ones are only near.
    if (a > 127) for (let c = 0; c < 3; c++, count++) {
      const d = Math.abs(pixels[i * n + (n === 1 ? 0 : c)] - want[i * 4 + c]);
      sum += d;
      max = Math.max(max, d);
    }
  }
  console.log(`${name}: ${w} × ${h} × ${n}, on average ${(sum / count).toFixed(2)}, at most ${max}${n === 4 ? `, alpha ${alpha}` : ""}`);
}
await browser.close();
if (save) fs.writeFileSync(folder + "expected.json", `{\n${Object.entries(expected).map(([k, v]) => `  "${k}": ${JSON.stringify(v)}`).join(",\n")}\n}\n`);
