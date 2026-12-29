/**
 * AVIF images for `@pdfs/blood-pdf`, which cannot read them itself. It gets them as PNG.
 *
 * ```js
 * import { pdf } from "@pdfs/blood-pdf";
 * import { net } from "@pdfs/blood-pdf/net";
 * import avif from "@pdfs/blood-pdf-avif";
 *
 * await pdf(html, { assets: avif(net()), tagged: true });
 * ```
 *
 * @module
 */
type Content = string | Uint8Array | ArrayBuffer | null | undefined;

/** What the option `assets` of `@pdfs/blood-pdf` takes. */
export type Assets = Record<string, Content> | Map<string, Content> | ((url: string, kind: any, request?: any) => Content | Promise<Content>);

/**
 * A source for `assets` that takes files from another one and hands over AVIF images as PNG, of animations the still picture.
 * Embedded `colr` ICC profiles (`prof`/`rICC`) are preserved as PNG `iCCP` chunks; without an ICC profile, Display P3 and BT.2020
 * primaries are converted to sRGB and PQ/HLG HDR signals are tone-mapped to SDR sRGB. Centered and offset `clap` clean-aperture
 * crops are supported, transparent PNGs are deflate-compressed, and an `Accept` hint advertising `image/avif` is propagated to the
 * inner loader for image requests.
 * What is damaged or has more than 16 million pixels, or 8 million with transparency, stays as it is, and blood-pdf warns with
 * `bad_image`. So it does for AVIF images in `data:` URLs, which don't come from `assets`.
 *
 * Large pictures need a lot of memory: for the 128 MB of a Cloudflare Worker stay below about 4 million pixels, or 2 million
 * with transparency.
 */
export declare function avif(assets: Assets): (url: string, kind: any, request?: any) => Promise<Content>;
export default avif;

/** Sets the compiled decoder where it cannot be found by itself: a `WebAssembly.Module` or its bytes. */
export declare function init(source: unknown): void;
