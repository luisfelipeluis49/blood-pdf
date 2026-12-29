/* @ts-self-types="./net.d.ts" */
// Loads pages, images, style sheets and fonts over HTTP(S) for the option `assets`: with limits, and never from private
// networks unless they are allowed by name.

import { sends, urlOf } from "./engine.js";

export const fail = (code, message) => Object.assign(new Error(message), { code });

function expandIPv6(ip) {
  const s = ip.replace(/^\[|\]$/g, "").toLowerCase();
  if (s.includes(".")) {
    const i = s.lastIndexOf(":"), v4 = s.slice(i + 1).split(".").map(Number);
    if (v4.length !== 4 || v4.some((n) => !(n >= 0 && n <= 255))) return null;
    return expandIPv6(`${s.slice(0, i)}:${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`);
  }
  const sides = s.split("::");
  if (sides.length > 2) return null;
  const a = sides[0] ? sides[0].split(":") : [], b = sides[1] ? sides[1].split(":") : [];
  const missing = 8 - a.length - b.length;
  if (sides.length === 1 ? missing !== 0 : missing < 0) return null;
  const parts = [...a, ...Array(missing).fill("0"), ...b];
  return parts.length === 8 && parts.every((x) => /^[\da-f]{1,4}$/.test(x)) ? parts.map((x) => parseInt(x, 16)) : null;
}

function isBlockedIP(raw) {
  const h = raw.replace(/^\[|\]$/g, "").toLowerCase();
  const ip = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h)?.slice(1).map(Number);
  if (ip) {
    const [a, b, c] = ip;
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && b >> 1 === 9);
  }
  if (!h.includes(":")) return false;
  const g = expandIPv6(h);
  if (!g) return true;
  if (g.slice(0, 7).every((x) => x === 0) && g[7] <= 1) return true;
  if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00) return true;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return isBlockedIP(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
  }
  return false;
}

const isIP = (host) => /^(\d+\.){3}\d+$/.test(host) || host.startsWith("[") || host.includes(":");

function hostAllowed(host, hosts) {
  return hosts.some((h) => {
    const p = String(h).toLowerCase().replace(/\.+$/, "");
    return p.startsWith("*.") ? host.length > p.length - 1 && host.endsWith(p.slice(1)) : p === host;
  });
}

/** Whether `url` may be fetched. Host names that resolve to private addresses require `resolve` or `checkHost`. */
function allowed(url, { allowedHosts: hosts, blockPrivateIPs: block, allowNetwork }) {
  if (allowNetwork === false || !/^https?:$/.test(url.protocol)) return false;
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (hosts) return hostAllowed(host, hosts);
  if (block === false) return true;
  // The URL parser has turned every way of writing an IPv4 address into four decimal numbers.
  if (isIP(host)) return !isBlockedIP(host);
  return !/^[^.]*$|\.(localhost|local|internal|localdomain|home\.arpa)$/.test(host);
}

function mergeCookies(existing, extra) {
  const map = new Map();
  for (const part of [existing, extra].filter(Boolean).flatMap((s) => s.split(";"))) {
    const i = part.indexOf("=");
    if (i > 0) map.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return [...map].map(([k, v]) => `${k}=${v}`).join("; ");
}

function combineSignals(timeout, caller) {
  const timeoutSig = AbortSignal.timeout(timeout);
  if (!caller) return timeoutSig;
  if (AbortSignal.any) return AbortSignal.any([timeoutSig, caller]);
  const ac = new AbortController();
  const stop = (s) => ac.abort(s.reason);
  if (caller.aborted) stop(caller);
  else if (timeoutSig.aborted) stop(timeoutSig);
  else {
    caller.addEventListener("abort", () => stop(caller), { once: true });
    timeoutSig.addEventListener("abort", () => stop(timeoutSig), { once: true });
  }
  return ac.signal;
}

const sleep = (ms, signal) => new Promise((ok, no) => {
  if (signal.aborted) return no(signal.reason);
  const onAbort = () => { clearTimeout(t); no(signal.reason); };
  const t = setTimeout(() => { signal.removeEventListener("abort", onAbort); ok(); }, ms);
  signal.addEventListener("abort", onAbort, { once: true });
});

/**
 * A loader for `assets`. Each render may fetch `maxAssets` files of `maxAssetBytes` each and `maxTotalAssetBytes` in all.
 * @param {import("./net.d.ts").NetOptions} [options]
 */
export const net = (options) => loader(options, allowed);

/** `may(url, options)` decides about each address. */
export function loader(options, may) {
  const runs = new WeakMap();
  return async (address, kind, req = {}) => {
    const o = { ...options, ...req.security };
    const { maxRedirects = 3, maxAssetBytes = 10485760, maxTotalAssetBytes = 26214400, maxAssets = 50, maxConcurrency = 6, timeout = 10000, retries = 0, retryDelay = 100 } = o;
    let run = runs.get(req);
    if (!run) runs.set(req, (run = { count: 0, bytes: 0, busy: 0, queue: [] }));
    if (++run.count > maxAssets) throw fail("asset_budget_exceeded", `more than ${maxAssets} files`);
    let url = new URL(address, req.base ?? o.base);
    // Credentials go to the page's own origin only, or that of `base`. Without either, to hosts that are allowed by name.
    // A <base> in the HTML doesn't count: whoever writes it could ask for them.
    const home = [req.origin, urlOf(req.url).origin, urlOf(o.base).origin].find((x) => x && x !== "null");
    while (run.busy >= maxConcurrency) await new Promise((go) => run.queue.push(go));
    run.busy++;
    try {
      const signal = combineSignals(timeout, req.signal ?? o.signal);
      for (let hop = 0; ; hop++) {
        signal.throwIfAborted?.();
        if (!may(url, o)) throw fail("asset_blocked", `${url.href} is not allowed`);
        const host = url.hostname.toLowerCase().replace(/\.+$/, "");
        if (o.checkHost && !(await o.checkHost(host, url))) throw fail("asset_blocked", `${url.href} is not allowed`);
        if (o.resolve && o.blockPrivateIPs !== false && !o.allowedHosts && !isIP(host)) {
          const ips = [await o.resolve(host)].flat().filter(Boolean);
          if (ips.some((ip) => isBlockedIP(String(ip)))) throw fail("asset_blocked", `${url.href} resolves to a blocked address`);
        }
        const headers = new Headers(o.headers);
        for (const name in req.headers) headers.set(name, req.headers[name]);
        // Services that negotiate the format then do not send WebP or AVIF unless requested via accept hints.
        if (kind === "image" && !headers.has("accept")) {
          const extra = [o.accept, req.accept].flatMap((a) => (Array.isArray(a) ? a : typeof a === "string" ? a.split(",") : [])).map((s) => s.trim()).filter(Boolean);
          headers.set("accept", [...new Set([...extra, "image/png", "image/jpeg", "image/gif", "image/svg+xml"]), "*/*;q=0.1"].join(","));
        }
        if (url.origin === home) {
          if (req.authorization && !headers.has("authorization")) headers.set("authorization", req.authorization);
        } else if (home || !o.allowedHosts) for (const name of ["authorization", "cookie", "proxy-authorization"]) headers.delete(name);
        const normUrl = { hostname: host, pathname: url.pathname, protocol: url.protocol };
        const jar = (req.cookies ?? []).filter((c) => sends(c, normUrl)).map((c) => `${c.name}=${c.value}`).join("; ");
        if (jar) headers.set("cookie", mergeCookies(headers.get("cookie"), jar));
        let res;
        for (let attempt = 0; ; attempt++) {
          try {
            res = await (o.fetch ?? fetch)(url.href, { headers, redirect: "manual", signal });
          } catch (err) {
            if (signal.aborted || attempt >= retries) throw err;
            await sleep(Math.min(30000, retryDelay * 2 ** attempt), signal);
            continue;
          }
          if ((res.status === 429 || res.status >= 500) && attempt < retries) {
            res.body?.cancel?.().catch(() => {});
            const after = res.headers?.get?.("retry-after");
            const delay = after != null && /^\d+(?:\.\d+)?$/.test(after.trim()) ? Math.min(30000, Number(after) * 1000) : Math.min(30000, retryDelay * 2 ** attempt);
            await sleep(delay, signal);
            continue;
          }
          break;
        }
        const to = res.status >= 300 && res.status < 400 && res.headers.get("location");
        if (to) {
          if (hop >= maxRedirects) throw fail("asset_fetch_failed", `too many redirects at ${url.href}`);
          url = new URL(to, url);
          continue;
        }
        // goto() wants to know, and gets the page of an error too.
        if (req.respond) req.respond({ url: url.href, status: res.status, headers: Object.fromEntries(res.headers) });
        else if (!res.ok) throw fail("asset_fetch_failed", `${res.status} from ${url.href}`);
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
