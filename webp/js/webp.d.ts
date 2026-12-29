/**
 * WebP images for `@pdfs/blood-pdf`, which cannot read them itself. It gets them as PNG.
 *
 * ```js
 * import { pdf } from "@pdfs/blood-pdf";
 * import { net } from "@pdfs/blood-pdf/net";
 * import webp from "@pdfs/blood-pdf-webp";
 *
 * await pdf(html, { assets: webp(net()), tagged: true });
 * ```
 *
 * @module
 */
type Content = string | Uint8Array | ArrayBuffer | null | undefined;

/** What the option `assets` of `@pdfs/blood-pdf` takes. */
export type Assets = Record<string, Content> | Map<string, Content> | ((url: string, kind: any, request?: any) => Content | Promise<Content>);

/**
 * A source for `assets` that takes files from another one and hands over WebP images as PNG, of animations the first
 * frame. EXIF orientation (1–8) is applied to the decoded pixels, embedded `ICCP` profiles are preserved as PNG `iCCP`
 * chunks, and an `Accept` hint advertising `image/webp` is propagated to the inner loader for image requests.
 * What is damaged or has more than 10 million pixels, or 8 million with transparency, stays as it is, and blood-pdf
 * warns with `bad_image`. So it does for WebP images in `data:` URLs, which don't come from `assets`.
 *
 * Large pictures need a lot of memory: for the 128 MB of a Cloudflare Worker stay below about 3 million pixels, or 1.5 million
 * with transparency.
 */
export declare function webp(assets: Assets): (url: string, kind: any, request?: any) => Promise<Content>;
export default webp;

/** Sets the compiled decoder where it cannot be found by itself: a `WebAssembly.Module` or its bytes. */
export declare function init(source: unknown): void;
