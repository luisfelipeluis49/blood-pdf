/**
 * Loads pages, images, style sheets and fonts over HTTP(S) for the option `assets`, with limits, and never from
 * loopback, private, link-local or metadata addresses unless `allowedHosts` names them. Host names that resolve to such
 * addresses cannot be caught: where that matters, give `allowedHosts`, or a `fetch` that refuses them.
 *
 * ```js
 * import { launch } from "@pdfs/blood-pdf";
 * import { net } from "@pdfs/blood-pdf/net";
 *
 * const page = await (await launch({ assets: net() })).newPage();
 * await page.goto("https://example.com/invoice/42");
 * ```
 *
 * @module
 */
import type { AssetKind, AssetRequest, AssetSecurityOptions } from "./mod.d.ts";

/** Options of {@link net}; those of `security` given to a render win. */
export interface NetOptions extends AssetSecurityOptions {
  /** Default: the global `fetch`. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** What relative addresses are relative to when the page has no address. */
  base?: string;
  /**
   * Sent with every request; `Authorization` and `Cookie` only to the page's origin. A page without an address has none:
   * then they go to the origin of `base`, or else to hosts that `allowedHosts` names.
   * Without an `Accept`, images are asked for as PNG, JPEG, GIF or SVG.
   */
  headers?: Record<string, string>;
  /** For each file, in milliseconds. Default: 10000. */
  timeout?: number;
  /** Number of retries on HTTP 429, 5xx or network errors. Default: 0. */
  retries?: number;
  /** Initial backoff delay in milliseconds before retrying. Default: 100. */
  retryDelay?: number;
  /** Abort signal combined with `timeout` and forwarded to `fetch`. */
  signal?: AbortSignal;
  /** Extra image MIME types to prepend to the default `Accept` header (e.g. `["image/avif", "image/webp"]`). */
  accept?: string | readonly string[];
  /** Optional SSRF/host policy hook called after static checks on every hop (including redirects). Return `false` to block. */
  checkHost?: (host: string, url: URL) => boolean | Promise<boolean>;
  /** Optional DNS resolution hook for SSRF protection. Returned IP addresses are checked against private/blocked ranges. */
  resolve?: (host: string) => string | readonly string[] | Promise<string | readonly string[]>;
}

/**
 * A function for `assets`. In a loader of your own, hand on `request`: limits count the files of one request, and
 * credentials depend on it. Errors have the `code` `asset_blocked`, `asset_budget_exceeded` or `asset_fetch_failed`.
 */
export declare function net(options?: NetOptions): (url: string, kind: AssetKind, request?: AssetRequest) => Promise<Uint8Array>;
