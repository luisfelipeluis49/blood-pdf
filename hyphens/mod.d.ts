/**
 * Hyphenation for `@pdfs/blood-pdf`: what `hyphens: auto` needs, for 45 languages.
 *
 * ```js
 * import { pdf } from "@pdfs/blood-pdf";
 * import { hyphenate } from "@pdfs/blood-pdf-hyphens";
 *
 * const html = `<html lang="de"><style>p { hyphens: auto; width: 100px }</style><p>Silbentrennung`;
 * const bytes = await pdf(html, { hyphenate, tagged: true });
 * ```
 *
 * @module
 */

/** Hyphenation patterns of one language, such as the default export of `@pdfs/blood-pdf-hyphens/de`. */
export interface Language {
  /** Such as `"de"` or `"en-gb"`. */
  readonly lang: string;
  /** Words that the patterns get wrong, with their hyphens. */
  readonly words: string;
  /** Letters of the patterns by the numbers that stand between them. */
  readonly patterns: Readonly<Record<string, string>>;
}

/**
 * The option `hyphenate`. Splits a word by the rules of its language, or gives nothing when it stays whole.
 * The patterns of a language are loaded with its first word.
 */
export declare function hyphenate(word: string, lang: string): string[] | undefined | Promise<string[] | undefined>;

/**
 * The option `hyphenate` with some languages only, which then are part of the program. For Cloudflare Workers, where all
 * languages together would be too much:
 *
 * ```js
 * import { hyphenateWith } from "@pdfs/blood-pdf-hyphens";
 * import de from "@pdfs/blood-pdf-hyphens/de";
 * import en from "@pdfs/blood-pdf-hyphens/en-us";
 *
 * const bytes = await pdf(html, { hyphenate: hyphenateWith(de, en), tagged: true });
 * ```
 */
export declare function hyphenateWith(...languages: Language[]): (word: string, lang: string) => string[] | undefined;
