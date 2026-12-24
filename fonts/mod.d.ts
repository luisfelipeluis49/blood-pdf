/**
 * Fonts for `@pdfs/blood-pdf` with Latin, Greek and Cyrillic letters.
 *
 * ```js
 * import { pdf } from "@pdfs/blood-pdf";
 * import { liberation } from "@pdfs/blood-pdf-fonts";
 *
 * const bytes = await pdf("<p>Zażółć gęślą jaźń", { fonts: liberation, tagged: false });
 * ```
 *
 * @module
 */

/** A font that is read when a document needs it. */
export interface LazyFont {
  /** The standard font it takes the place of: Helvetica, Times or Courier. */
  family: "sans-serif" | "serif" | "monospace";
  /** 400 or 700. */
  weight: number;
  italic: boolean;
  data: () => Uint8Array | ArrayBuffer | Promise<Uint8Array>;
}

/** Sans, Serif and Mono, each regular, bold, italic and bold italic, made from the Liberation Fonts. */
export declare const liberation: LazyFont[];
