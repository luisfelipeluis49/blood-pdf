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
  const out = read(await page.pdf({ tagged: false }));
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
  await pdf("<base href='https://shop.example.com/inv/'><img src=../logo.png><img src='http://10.0.0.1/x.png'>", { tagged: false, assets: net({ fetch: fake(routes) }), onWarning: (w) => warnings.push(w.code + " " + w.url) });
  assert.deepEqual(warnings, ["asset_blocked http://10.0.0.1/x.png", "missing_image http://10.0.0.1/x.png"]);
});

const LOGIN = "Basic " + Buffer.from("u:pä:ß").toString("base64");
/** Opens a page and tells who got which credentials. */
async function visit(routes, prepare, options) {
  const seen = [];
  const page = await (await launch({ assets: net({ fetch: fake(routes, seen), ...options }) })).newPage();
  await prepare(page);
  await page.pdf({ tagged: false });
  return { page, got: Object.fromEntries(seen.map(([url, h]) => [url, [h.authorization, h.cookie]])), seen };
}

test("credentials stay with the origin they are for, also after a redirect", async () => {
  const body = "<img src=/own.png><img src=https://a.example.com/a.png><img src=https://b.example.com/b.png><img src=http://a.example.com/plain.png>";
  const routes = {
    "https://a.example.com/doc": body, "https://a.example.com/away": [302, "https://b.example.com/x/doc"], "https://b.example.com/x/doc": body,
    "https://a.example.com/own.png": PNG, "https://b.example.com/own.png": PNG, "https://a.example.com/a.png": PNG, "https://b.example.com/b.png": PNG, "http://a.example.com/plain.png": PNG,
  };
  const none = [undefined, undefined];
  const ways = [
    [(page) => page.authenticate({ username: "u", password: "pä:ß" }), LOGIN],
    [(page) => page.setExtraHTTPHeaders({ AUTHORIZATION: "Bearer t" }), "Bearer t"],
    [() => {}, "Bearer n", { headers: { Authorization: "Bearer n" } }],
    // As in Chromium, a header of one's own wins; the two are never sent together.
    [async (page) => { await page.setExtraHTTPHeaders({ Authorization: "Bearer t" }); await page.authenticate({ username: "u", password: "p" }); }, "Bearer t", { headers: { Authorization: "Bearer n" } }],
  ];
  for (const [prepare, value, options] of ways) {
    const mine = [value, undefined];
    let { got } = await visit(routes, async (page) => { await prepare(page); await page.goto("https://a.example.com/doc"); }, options);
    assert.deepEqual(got, { "https://a.example.com/doc": mine, "https://a.example.com/own.png": mine, "https://a.example.com/a.png": mine, "https://b.example.com/b.png": none, "http://a.example.com/plain.png": none });
    // The page is now at b, which gets nothing, not even when it is loaded again.
    for (const again of [false, true]) {
      let page;
      ({ page, got } = await visit(routes, async (page) => { await prepare(page); await page.goto("https://a.example.com/away"); if (again) await page.reload(); }, options));
      assert.equal(page.url(), "https://b.example.com/x/doc");
      assert.deepEqual(got, { "https://a.example.com/away": mine, "https://b.example.com/x/doc": none, "https://b.example.com/own.png": none, "https://a.example.com/a.png": mine, "https://b.example.com/b.png": none, "http://a.example.com/plain.png": none });
    }
  }
  // A document that has no origin can't send the password anywhere, wherever the page was before.
  const login = { username: "u", password: "p" };
  for (const open of [(page) => page.setContent(body.slice(18)), (page) => page.goto("data:text/html," + body.slice(18)),
    (page) => page.setContent("<base href=https://b.example.com/>" + body), async (page) => { await page.goto("https://a.example.com/doc"); await page.setContent("<img src=https://b.example.com/b.png>"); }]) {
    const { seen } = await visit(routes, async (page) => { await page.authenticate(login); await open(page); });
    assert.deepEqual(seen.filter(([url, h]) => h.authorization && url !== "https://a.example.com/doc"), []);
    assert.ok(seen.some(([url]) => url === "https://b.example.com/b.png"));
  }
  const { got } = await visit(routes, async (page) => { await page.authenticate(login); await page.authenticate(null); await page.goto("https://a.example.com/doc"); });
  assert.deepEqual(got["https://a.example.com/doc"], none);
});

test("cookies are kept, listed, sent and deleted as in Chromium", async () => {
  const page = await (await launch()).newPage();
  const names = async (...urls) => (await page.cookies(...urls)).map((c) => c.name + c.value).join();
  assert.deepEqual(await page.cookies(), []);
  for (const bad of [{ name: "a", value: "1" }, { name: "a", value: "1", url: "about:blank" }, { value: "1", domain: "a.com" }, { name: "a", domain: "a.com" }, {}]) await assert.rejects(page.setCookie(bad), TypeError);
  await page.setCookie({ name: "a", value: "1", url: "https://example.com/x/y" }, { name: "b", value: "2", domain: "Example.com" }, { name: "c", value: "3", domain: ".example.com" });
  assert.deepEqual(await page.cookies("https://example.com/z"), [
    { name: "a", value: "1", domain: "example.com", path: "/", expires: -1, secure: true },
    { name: "b", value: "2", domain: "example.com", path: "/", expires: -1, secure: false },
    { name: "c", value: "3", domain: ".example.com", path: "/", expires: -1, secure: false },
  ]);
  assert.equal(await names("http://example.com/"), "b2,c3");
  assert.equal(await names("https://www.example.com/"), "c3");
  assert.equal(await names("https://notexample.com/", "https://example.com.evil.net/", "data:text/html,x", "nonsense"), "");
  assert.equal(await names("https://example.com/", "https://www.example.com/"), "a1,b2,c3");
  // A changed copy changes nothing.
  (await page.cookies("https://example.com/"))[0].domain = "evil.net";
  assert.equal(await names("https://evil.net/"), "");
  // Paths end at a slash; what has expired is gone.
  await page.setCookie({ name: "p", value: "1", domain: "p.com", path: "/foo" }, { name: "q", value: "1", domain: "p.com", path: "/foo/" }, { name: "old", value: "1", domain: "p.com", expires: 0 }, { name: "new", value: "1", domain: "p.com", expires: Date.now() / 1000 + 60 });
  assert.equal(await names("https://p.com/foobar"), "new1");
  assert.equal(await names("https://p.com/foo"), "p1,new1");
  assert.equal(await names("https://p.com/foo/x"), "p1,q1,new1");
  // The same name on another host or path is another cookie; set again, it is replaced.
  await page.setCookie({ name: "a", value: "9", url: "https://other.com/" });
  await page.setCookie({ name: "b", value: "4", domain: "example.com" });
  assert.equal(await names("https://example.com/"), "a1,c3,b4");
  await page.deleteCookie({ name: "a", url: "https://example.com/" }, { name: "c", domain: "example.com" }, { name: "b", domain: "example.com", path: "/no" });
  assert.equal(await names("https://example.com/", "https://other.com/"), "c3,a9,b4");
  await page.deleteCookie(...(await page.cookies("https://example.com/")));
  assert.equal(await names("https://example.com/"), "");
  // On a page with an address, that is where a cookie belongs. Each host gets its own, also after a redirect.
  const { got, page: opened } = await visit({ "https://a.com/": [302, "https://b.com/"], "https://b.com/": "<img src=https://a.com/a.png>", "https://a.com/a.png": PNG }, async (page) => {
    await page.setCookie({ name: "at", value: "a", url: "https://a.com" }, { name: "at", value: "b", url: "https://b.com" });
    await page.goto("https://a.com/");
    await page.setCookie({ name: "late", value: "1" });
  });
  assert.deepEqual(Object.values(got).map((g) => g[1]), ["at=a", "at=b", "at=a"]);
  assert.deepEqual((await opened.cookies()).map((c) => [c.name, c.value, c.domain]), [["at", "b", "b.com"], ["late", "1", "b.com"]]);
});

test("goto() tells how the server answered, and an error page isn't printed by accident", async () => {
  const seen = [];
  let calls = 0;
  const fetch = async (url) => {
    seen.push(url);
    if (url.endsWith("/gone")) return new Response("<p>not here", { status: 404, headers: { "X-Why": "gone" } });
    if (url.endsWith("/sometimes")) return new Response("<p>" + ++calls, { status: calls === 1 ? 503 : 200 });
    return new Response("<p>fine", { headers: { "content-type": "text/html" } });
  };
  const page = await (await launch({ assets: net({ fetch }) })).newPage();
  const fine = await page.goto("https://a.example.com");
  assert.deepEqual([fine.ok(), fine.status(), fine.url(), fine.headers(), await fine.text()], [true, 200, "https://a.example.com/", { "content-type": "text/html" }, "<p>fine"]);
  const gone = await page.goto("https://a.example.com/gone");
  assert.deepEqual([gone.ok(), gone.status(), gone.headers()["x-why"], await gone.text()], [false, 404, "gone", "<p>not here"]);
  await assert.rejects(page.pdf({ tagged: false }), /gone answered with 404.*ok\(\)/);
  await assert.rejects(page.createPDFStream({ tagged: false }), /404/);
  await page.setContent(await gone.text());
  assert.equal(read(await page.pdf({ tagged: false })).pages[0].text[0].s, "not here");
  assert.equal((await page.goto("https://a.example.com/sometimes")).status(), 503);
  assert.equal((await page.reload()).status(), 200);
  assert.equal(read(await page.pdf({ tagged: false })).pages[0].text[0].s, "2");
  // A function of the user's own that passes on what it got keeps the status; one that asks by itself gets the error.
  const load = net({ fetch });
  const own = await (await launch({ assets: (url, kind, req) => load(url, kind, { ...req }) })).newPage();
  assert.equal((await own.goto("https://a.example.com/gone")).ok(), false);
  const alone = await (await launch({ assets: (url, kind) => load(url, kind) })).newPage();
  await assert.rejects(alone.goto("https://a.example.com/gone"), { code: "asset_fetch_failed" });
});

test("relative addresses in setContent() start at the loader's base", async () => {
  const { seen } = await visit({ "https://cdn.example.com/i/a.png": PNG }, (page) => page.setContent("<img src=a.png>"), { base: "https://cdn.example.com/i/" });
  assert.deepEqual(seen.map(([url]) => url), ["https://cdn.example.com/i/a.png"]);
});

test("without an address of the page, credentials go to the loader's base or to hosts allowed by name", async () => {
  const headers = { Authorization: "Bearer t", "X-Trace": "1" };
  const html = "<base href='https://b.example.com/x/'><img src='https://a.example.com/a.png'><img src='https://b.example.com/b.png'>";
  const sent = async (options, render) => {
    const seen = [];
    const assets = net({ headers, ...options, fetch: async (url, init) => (seen.push([new URL(url).host[0], new Headers(init.headers).has("authorization")]), new Response(PNG)) });
    await render(assets);
    return Object.fromEntries(seen.sort());
  };
  const direct = (assets) => pdf(html, { tagged: false, assets });
  const page = async (assets) => {
    const page = await (await launch({ assets })).newPage();
    await page.setContent(html);
    await page.pdf({ tagged: false });
  };
  for (const render of [direct, page]) {
    assert.deepEqual(await sent({}, render), { a: false, b: false });
    assert.deepEqual(await sent({ base: "https://a.example.com/docs/" }, render), { a: true, b: false });
    assert.deepEqual(await sent({ allowedHosts: ["a.example.com", "b.example.com"] }, render), { a: true, b: true });
  }
});

test("a loader called without a request goes on after the limit of one render", async () => {
  const load = net({ maxAssets: 2, fetch: async () => new Response("x") });
  for (let k = 0; k < 5; k++) assert.equal((await load("https://a.example.com/", "image")).length, 1);
});
