// Code around page.pdf() as Puppeteer's documentation and many programs have it: it runs here with another import.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import v8 from "node:v8";
import vm from "node:vm";
import puppeteer, { connect, launch } from "../js/mod.js";
import * as workers from "../js/workers.js";
import { read } from "./read.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-puppeteer-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const assets = (url, kind) => (kind === "document" ? `<title>News</title><p>${new URL(url).pathname}` : null);
const words = (bytes) => read(bytes).pages.flatMap((p) => p.text.map((t) => t.s)).join(" ");
const text = async (page) => words(await page.pdf({ tagged: false }));

test("a page from an address, saved to a file", async () => {
  const browser = await puppeteer.launch({ headless: "new", args: ["--no-sandbox"], assets });
  const page = await browser.newPage();
  await page.goto("https://news.example.com/top", { waitUntil: "networkidle2" });
  const file = path.join(dir, "hn.pdf");
  await page.pdf({ path: file, format: "letter", tagged: true });
  await browser.close();
  assert.equal(words(fs.readFileSync(file)), "/top");
});

test("answers, navigation and waiting", async () => {
  const page = await (await puppeteer.launch({ assets })).newPage();
  const response = await page.goto("https://news.example.com/a");
  if (!response.ok()) throw new Error(`${response.status()}`);
  assert.deepEqual([response.status(), response.url(), response.headers(), await response.text()], [200, "https://news.example.com/a", {}, "<title>News</title><p>/a"]);
  await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.goto("https://news.example.com/b")]);
  assert.equal((await page.reload({ waitUntil: "load" })).url(), "https://news.example.com/b");
  await page.waitForNetworkIdle({ idleTime: 250 });
  const start = Date.now();
  await page.waitForTimeout(60000);
  assert.ok(Date.now() - start < 1000);
  await page.bringToFront();
  assert.equal(await text(page), "/b");
  // As in Puppeteer, only about:blank has no answer.
  assert.equal(await page.goto("about:blank"), null);
  assert.equal(await (await page.goto("data:text/html,<p>x")).text(), "<p>x");
  // It would empty the page.
  await page.setContent("<p>set");
  await assert.rejects(page.reload(), /goto\(\)/);
  assert.equal(await text(page), "set");
  await assert.rejects(page.goto("https://news.example.com/", { signal: AbortSignal.abort(new Error("cancelled")) }), /cancelled/);
});

test("waiting for fonts is allowed, and no other code", async () => {
  const page = await (await launch()).newPage();
  await page.setContent("<p>x");
  const ready = ["document.fonts.ready", " await document.fonts.ready; ", () => document.fonts.ready, async () => document.fonts.ready, async () => await document.fonts.ready, () => { return document.fonts.ready; },
    async () => {
      await document.fonts.ready;
    }, function () { return document.fonts.ready; }, async function () { await document.fonts.ready; }];
  for (const code of ready) {
    await page.evaluate(code);
    await (await page.evaluateHandle(code)).dispose();
  }
  const others = ["document.title", "document.fonts.ready.then(() => document.body.remove())", "document.fonts", "document.fonts.ready, document.title", "x = document.fonts.ready", "", undefined, null, () => 1, () => {},
    () => document.fonts.ready.then(() => 1), () => { document.title = "x"; return document.fonts.ready; }, async () => { await document.fonts.ready; window.scrollTo(0, 0); }, (a) => document.fonts.ready, () => !document.fonts.ready];
  for (const code of others) {
    await assert.rejects(page.evaluate(code), /page\.evaluate\(\) needs a browser.*docs\/moving\.md/, String(code));
    await assert.rejects(page.evaluateHandle(code), /page\.evaluateHandle\(\) needs a browser/, String(code));
  }
});

test("what would print something wrong says what to do instead", async () => {
  const browser = await launch();
  const page = await browser.newPage();
  for (const name of ["waitForSelector", "waitForFunction", "waitForRequest", "waitForResponse", "goBack", "createCDPSession", "$eval", "click", "screenshot"]) {
    const promise = page[name]("#chart");
    assert.ok(promise instanceof Promise);
    await assert.rejects(promise, { name: "TypeError", message: new RegExp(`page\\.${name.replaceAll("$", "\\$")}\\(\\) needs a browser.*setContent\\(\\).*https://github\\.com/luisfelipeluis49/blood-pdf/blob/main/docs/moving\\.md`) });
  }
  await assert.rejects(page.setRequestInterception(true), { name: "TypeError", message: /page\.setRequestInterception\(\).*`assets`/ });
  // These give no promise in Puppeteer, so a rejected one would go unnoticed and end the process.
  for (const call of [() => page.target(), () => browser.target(), () => browser.targets()]) assert.throws(call, /targets?\(\) needs a browser/);
  await assert.rejects(page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-colour-scheme", value: "dark" }]), /unsupported media feature "prefers-colour-scheme"/);
  await page.setContent("<style>@media (prefers-color-scheme:dark){p{color:#f00}}</style><p>x");
  assert.equal(read(await page.pdf({ tagged: false })).pages[0].text[0].fill, "0 g");
  for (const name of ["prefers-color-scheme", "prefers-reduced-motion", "prefers-contrast", "prefers-reduced-transparency", "color-gamut", "forced-colors"]) await page.emulateMediaFeatures([{ name, value: "x" }]);
});

test("a device, headers and timeouts", async () => {
  const asked = [];
  const page = await (await launch({ assets: (url, kind, request) => (asked.push(request), "<p>x") })).newPage();
  await page.emulate({ userAgent: "Phone", viewport: { width: 390, height: 844, isMobile: true } });
  assert.deepEqual(page.viewport(), { width: 390, height: 844, isMobile: true });
  await page.setExtraHTTPHeaders(new Headers({ "X-One": "1" }));
  await page.authenticate({ username: "Aladdin", password: "open sesame" });
  await page.goto("https://example.com/a");
  await page.setUserAgent({ userAgent: "Desk", platform: "x" });
  await page.setExtraHTTPHeaders({ "User-Agent": "never", Referer: "https://r.example/" });
  await page.goto("https://example.com/b", { referer: "https://s.example/" });
  assert.deepEqual(asked.map((r) => r.headers), [{ "x-one": "1", "user-agent": "Phone" }, { "user-agent": "Desk", referer: "https://s.example/" }]);
  assert.deepEqual([asked[0].authorization, asked[0].origin], ["Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==", "https://example.com"]);
  assert.equal(page.isJavaScriptEnabled(), false);
  assert.equal(page.getDefaultNavigationTimeout(), 30000);
  page.setDefaultTimeout(5);
  assert.equal(page.getDefaultNavigationTimeout(), 5);
  page.setDefaultNavigationTimeout(0);
  assert.deepEqual([page.getDefaultNavigationTimeout(), page.getDefaultTimeout()], [0, 5]);
  assert.throws(() => page.setDefaultNavigationTimeout(-1), RangeError);
});

test("a browser that stays open lets go of closed pages and contexts", async () => {
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc");
  const browser = await launch();
  const gone = [];
  for (let k = 0; k < 3; k++) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    gone.push(new WeakRef(context), new WeakRef(page));
    await context.close();
  }
  await browser.newPage();
  await new Promise((r) => setTimeout(r, 10));
  gc();
  assert.ok(gone.slice(0, 4).every((r) => !r.deref()));
});

test("browsers, contexts and frames", async () => {
  assert.ok([puppeteer.connect, workers.connect, workers.default.connect].every((c) => c === connect));
  const browser = await connect({ browserWSEndpoint: "ws://localhost:3000" });
  const page = await browser.newPage();
  assert.equal(page.browser(), browser);
  assert.equal(page.on("request", () => {}).once("load", () => {}).off("load", () => {}), page);
  assert.equal(browser.on("disconnected", () => {}), browser);
  assert.equal(browser.process(), null);
  assert.equal(browser.wsEndpoint(), "");
  assert.match(await browser.version(), /^blood-pdf\/\d/);
  assert.equal(await browser.userAgent(), await browser.version());
  await page.mainFrame().setContent("<p>frame");
  assert.equal(page.frames().length, 1);
  assert.equal(await text(page), "frame");
  const context = await browser.createBrowserContext();
  const other = await context.newPage();
  await other.setContent("<p>context");
  assert.equal(await text(other), "context");
  assert.deepEqual([browser.browserContexts().length, (await browser.pages()).length, (await context.pages()).length], [2, 1, 1]);
  await context.close();
  assert.ok(other.isClosed() && !page.isClosed() && browser.connected);
  assert.equal(browser.browserContexts().length, 1);
  await assert.rejects(context.newPage(), /closed/);
  const second = await (await browser.createBrowserContext()).newPage();
  await browser.disconnect();
  assert.ok(page.isClosed() && second.isClosed() && !browser.connected);
  await assert.rejects(browser.createBrowserContext(), /closed/);
  const last = await launch();
  await last[Symbol.asyncDispose ?? Symbol.for("Symbol.asyncDispose")]();
  assert.equal(last.connected, false);
});
