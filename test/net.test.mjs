// The loader of `@pdfs/blood-pdf/net`, with a fetch that answers from a table and never goes out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { launch, pdf } from "../js/mod.js";
import { net } from "../js/net.js";
import { read } from "./read.mjs";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM/////w8AH+4F+7C4l8kAAAAASUVORK5CYII=", "base64");

/** A fetch over `routes` (url: body, or [status, location]); it notes what was asked. */
function fake(routes, seen = []) {
  return async (url, init) => {
    seen.push([url, Object.fromEntries(init.headers)]);
    assert.equal(init.redirect, "manual");
    const r = routes[url];
    if (Array.isArray(r)) return new Response(null, { status: r[0], headers: { location: r[1] } });
    return r == null ? new Response("no", { status: 404 }) : new Response(r);
  };
}

test("private networks are out of reach", async () => {
  const seen = [];
  const load = net({ fetch: fake({ "https://cdn.example.com/a.css": "p{}" }, seen) });
  for (const url of ["http://127.0.0.1/", "http://0x7f.1/", "http://2130706433/", "http://10.1.2.3/", "http://192.168.0.1/", "http://172.20.0.1/",
    "http://169.254.169.254/latest", "http://100.64.0.1/", "http://0.0.0.0/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://localhost/",
    "http://a.localhost/", "http://printer.local/", "http://metadata.google.internal/", "http://intranet/", "file:///etc/passwd", "ftp://example.com/"]) {
    await assert.rejects(load(url, "image"), { code: "asset_blocked" }, url);
  }
  assert.deepEqual(seen, []);
  assert.equal(new TextDecoder().decode(await load("https://cdn.example.com/a.css", "stylesheet")), "p{}");
  // Each hop of a redirect is checked.
  const hop = net({ fetch: fake({ "https://a.example.com/": [302, "http://127.0.0.1/"], "https://b.example.com/": [301, "/c"], "https://b.example.com/c": "ok" }) });
  await assert.rejects(hop("https://a.example.com/", "image"), { code: "asset_blocked" });
  assert.equal(new TextDecoder().decode(await hop("https://b.example.com/", "image")), "ok");
  const loop = { "https://l.example.com/": [302, "https://l.example.com/"] };
  await assert.rejects(net({ fetch: fake(loop) })("https://l.example.com/", "image"), /redirects/);
  // Hosts allowed by name may be private; nothing else is allowed then.
  const only = net({ fetch: fake({ "http://127.0.0.1/x": "local" }), allowedHosts: ["127.0.0.1"] });
  assert.equal(new TextDecoder().decode(await only("http://127.0.0.1/x", "image")), "local");
  await assert.rejects(only("https://cdn.example.com/a.css", "image"), { code: "asset_blocked" });
  await assert.rejects(net({ fetch: fake({}), allowNetwork: false })("https://cdn.example.com/", "image"), { code: "asset_blocked" });
});

test("limits on number, size and time", async () => {
  const big = new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(65536)) });
  const fetch = async (url) => (url.endsWith("/big") ? new Response(big, { headers: { "content-length": "10" } }) : new Response("12345"));
  const req = {};
  const load = net({ fetch, maxAssets: 2, maxAssetBytes: 100000 });
  await assert.rejects(load("https://e.example.com/big", "image", req), { code: "asset_budget_exceeded" });
  await load("https://e.example.com/1", "image", req);
  await assert.rejects(load("https://e.example.com/2", "image", req), { code: "asset_budget_exceeded" });
  // The count is per render.
  await load("https://e.example.com/2", "image", {});
  await assert.rejects(net({ fetch, maxTotalAssetBytes: 8 })("https://e.example.com/1", "image", { security: { maxTotalAssetBytes: 4 } }), { code: "asset_budget_exceeded" });
  const slow = (url, { signal }) => new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason)));
  await assert.rejects(net({ fetch: slow, timeout: 20 })("https://e.example.com/", "image"), /timed? ?out|abort/i);
});

test("pages, relative addresses, headers and cookies", async () => {
  const seen = [];
  const routes = {
    "https://shop.example.com/inv/42": "<link rel=stylesheet href=s.css><p>Invoice<img src='https://cdn.example.net/p.png'><img src=/logo.png>",
    "https://shop.example.com/inv/s.css": "p{color:#00f}",
    "https://cdn.example.net/p.png": PNG,
    "https://shop.example.com/logo.png": PNG,
  };
  const browser = await launch({ assets: net({ fetch: fake(routes, seen) }) });
  const page = await browser.newPage();
  await page.setExtraHTTPHeaders({ Authorization: "Bearer t", "X-Trace": "1" });
  await page.setCookie({ name: "sid", value: "s", url: "https://shop.example.com/" }, { name: "other", value: "o", domain: "elsewhere.example.com" });
  await page.goto("https://shop.example.com/inv/42");
  const out = read(await page.pdf());
  assert.equal(out.pages[0].text[0].fill, "0 0 1 rg");
  assert.equal(out.pages[0].images.length, 2);
  const by = Object.fromEntries(seen);
  assert.deepEqual(by["https://shop.example.com/inv/42"], { authorization: "Bearer t", cookie: "sid=s", "x-trace": "1" });
  const accept = "image/png,image/jpeg,image/gif,image/svg+xml,*/*;q=0.1";
  assert.deepEqual(by["https://shop.example.com/logo.png"], { accept, authorization: "Bearer t", cookie: "sid=s", "x-trace": "1" });
  // Credentials stay with the page's own origin.
  assert.deepEqual(by["https://cdn.example.net/p.png"], { accept, "x-trace": "1" });
  // The page's own `Accept` wins.
  await net({ fetch: fake(routes, seen), headers: { ACCEPT: "image/png" } })("https://cdn.example.net/p.png", "image");
  assert.deepEqual(seen.at(-1)[1], { accept: "image/png" });
  // <base href> for pdf(), and warnings with the loader's codes.
  const warnings = [];
  await pdf("<base href='https://shop.example.com/inv/'><img src=../logo.png><img src='http://10.0.0.1/x.png'>", { assets: net({ fetch: fake(routes) }), onWarning: (w) => warnings.push(w.code + " " + w.url) });
  assert.deepEqual(warnings, ["asset_blocked http://10.0.0.1/x.png", "missing_image http://10.0.0.1/x.png"]);
});
