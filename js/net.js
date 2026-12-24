/* @ts-self-types="./net.d.ts" */
// Loads pages, images, style sheets and fonts over HTTP(S) for the option `assets`: with limits, and never from private
// networks unless they are allowed by name.

const fail = (code, message) => Object.assign(new Error(message), { code });

/** Whether `url` may be fetched. Host names that resolve to private addresses cannot be caught here. */
function allowed(url, hosts, block) {
  if (!/^https?:$/.test(url.protocol)) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (hosts) return hosts.some((h) => String(h).toLowerCase() === host);
  if (block === false) return true;
  // The URL parser has turned every way of writing an IPv4 address into four decimal numbers.
  const ip = /^(\d+)\.(\d+)\.(\d+)\.\d+$/.exec(host)?.slice(1).map(Number);
  if (!ip) return !/^\[|^[^.]*$|\.(localhost|local|internal|localdomain|home\.arpa)$/.test(host);
  const [a, b, c] = ip;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && b >> 1 === 9));
}

/** Cookies of `list` that go to `url`, as a `Cookie` header. */
function cookies(list, url) {
  return list.filter((c) => {
    let domain = c.domain, host = url.hostname;
    try {
      domain ??= new URL(c.url).hostname;
    } catch {
      return false;
    }
    domain = domain.toLowerCase();
    const inside = domain[0] === "." ? ("." + host).endsWith(domain) : host === domain;
    return inside && url.pathname.startsWith(c.path ?? "/") && (!c.secure || url.protocol === "https:") && !(c.expires > 0 && c.expires * 1000 < Date.now());
  }).map((c) => `${c.name}=${c.value}`).join("; ");
}

/**
 * A loader for `assets`. Each render may fetch `maxAssets` files of `maxAssetBytes` each and `maxTotalAssetBytes` in all.
 * @param {import("./net.d.ts").NetOptions} [options]
 */
export function net(options = {}) {
  const runs = new WeakMap();
  const lone = {};
  return async (address, kind, req = lone) => {
    const o = { ...options, ...req.security };
    const { maxRedirects = 3, maxAssetBytes = 10485760, maxTotalAssetBytes = 26214400, maxAssets = 50, maxConcurrency = 6, timeout = 10000 } = o;
    if (o.allowNetwork === false) throw fail("asset_blocked", "the network is not allowed");
    let run = runs.get(req);
    if (!run) runs.set(req, (run = { count: 0, bytes: 0, busy: 0, queue: [] }));
    if (++run.count > maxAssets) throw fail("asset_budget_exceeded", `more than ${maxAssets} files`);
    let url = new URL(address, req.base ?? o.base);
    // Credentials go to the page's own origin only, if it has one.
    let home = "null";
    try {
      home = new URL(req.url ?? req.base).origin;
    } catch {}
    while (run.busy >= maxConcurrency) await new Promise((go) => run.queue.push(go));
    run.busy++;
    try {
      const signal = AbortSignal.timeout(timeout);
      for (let hop = 0; ; hop++) {
        if (!allowed(url, o.allowedHosts, o.blockPrivateIPs)) throw fail("asset_blocked", `${url.href} is not allowed`);
        const headers = new Headers({ ...o.headers, ...req.headers });
        // Services that negotiate the format then do not send WebP or AVIF.
        if (kind === "image" && !headers.has("accept")) headers.set("accept", "image/png,image/jpeg,image/gif,image/svg+xml,*/*;q=0.1");
        if (home !== "null" && url.origin !== home) for (const name of ["authorization", "cookie", "proxy-authorization"]) headers.delete(name);
        const jar = cookies(req.cookies ?? [], url);
        if (jar) headers.set("cookie", jar);
        const res = await (o.fetch ?? fetch)(url.href, { headers, redirect: "manual", signal });
        const to = res.status >= 300 && res.status < 400 && res.headers.get("location");
        if (to) {
          if (hop >= maxRedirects) throw fail("asset_fetch_failed", `too many redirects at ${url.href}`);
          url = new URL(to, url);
          continue;
        }
        if (!res.ok) throw fail("asset_fetch_failed", `${res.status} from ${url.href}`);
        // Counted while it comes in: Content-Length may not tell the truth.
        if (!res.body) return new Uint8Array(0);
        const chunks = [], reader = res.body.getReader();
        let size = 0;
        for (let part; !(part = await reader.read()).done; ) {
          size += part.value.length;
          run.bytes += part.value.length;
          if (size > maxAssetBytes || run.bytes > maxTotalAssetBytes) {
            reader.cancel();
            throw fail("asset_budget_exceeded", `${url.href} is too large`);
          }
          chunks.push(part.value);
        }
        const out = new Uint8Array(size);
        chunks.reduce((at, c) => (out.set(c, at), at + c.length), 0);
        return out;
      }
    } finally {
      run.busy--;
      run.queue.shift()?.();
    }
  };
}
