/**
 * Smaller JPEG photos for `@pdfs/blood-pdf`, which puts them into the PDF as they are.
 *
 * ```js
 * import { pdf } from "@pdfs/blood-pdf";
 * import { net } from "@pdfs/blood-pdf/net";
 * import photos from "@pdfs/blood-pdf-photos";
 *
 * await pdf(html, { assets: photos(net(), { maxWidth: 1600, quality: 75 }), tagged: true });
 * ```
 *
 * @module
 */
type Content = string | Uint8Array | ArrayBuffer | null | undefined;

/** What the option `assets` of `@pdfs/blood-pdf` takes. */
export type Assets = Record<string, Content> | Map<string, Content> | ((url: string, kind: any, request?: any) => Content | Promise<Content>);

export interface Options {
  /**
   * The most pixels that a photo may have in a row, as it is shown; 1600 if left out (unless `maxImageDpi` is set).
   * Photos shrink to whole eighths of their size, so they often get a bit less: 4032 pixels become 1512. An eighth is the least.
   */
  maxWidth?: number;
  /**
   * Target maximum resolution in DPI for a typical 7.5 in printable page width (A4 or Letter with standard margins).
   * When combined with `maxWidth`, the stricter limit applies.
   */
  maxImageDpi?: number;
  /** From 1 to 100, with the meaning that libjpeg and most programs give it; 75 if left out. */
  quality?: number;
  /**
   * Preserve EXIF (`APP1`), XMP (`APP1`), IPTC/Photoshop (`APP13`), and comment (`COM`) metadata segments when shrinking.
   * Defaults to `false` (only orientation is kept). `APP2` ICC color profiles are always preserved regardless of this flag.
   */
  keepMetadata?: boolean;
}

/**
 * A source for `assets` that takes files from another one and makes the JPEG photos among them smaller. `APP2` ICC color profiles
 * (including multi-chunk profiles) are always preserved. A photo stays as it is when shrinking does not save an eighth of the
 * file, and when it is damaged, of a rare kind or too large.
 *
 * A smaller photo is also smaller on the page, unless CSS gives it a width.
 */
export declare function photos(assets: Assets, options?: Options): (url: string, kind: any, request?: any) => Promise<Content>;
export default photos;

/** Sets the compiled code where it cannot be found by itself: a `WebAssembly.Module` or its bytes. */
export declare function init(source: unknown): void;
