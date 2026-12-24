/**
 * Loads pages, images, style sheets and fonts from one directory for the option `assets`, in Node.js, Deno and Bun.
 *
 * ```js
 * import { launch } from "@pdfs/blood-pdf";
 * import { files } from "@pdfs/blood-pdf/files";
 *
 * const page = await (await launch({ assets: files("/srv/invoices") })).newPage();
 * await page.goto("file:///srv/invoices/42.html");
 * ```
 *
 * @module
 */
import type { AssetKind, AssetRequest, AssetSecurityOptions } from "./mod.d.ts";

/** The limits of `net()`; those of `security` given to a render win. */
export type FilesOptions = Pick<AssetSecurityOptions, "maxAssetBytes" | "maxTotalAssetBytes" | "maxAssets" | "maxConcurrency">;

/**
 * A function for `assets` that takes `file:` addresses, and relative ones, which start at the page or else at
 * `directory`. Only files below `directory` are read, also when links in the file system lead elsewhere. Others are
 * refused with the `code` `asset_blocked`, whether they exist or not.
 */
export declare function files(directory: string | URL, options?: FilesOptions): (url: string, kind: AssetKind, request?: AssetRequest) => Promise<Uint8Array>;
