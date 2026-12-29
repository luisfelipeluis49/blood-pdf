/**
 * Pure-JS MathML Core preprocessor for `@pdfs/blood-pdf`.
 *
 * ```js
 * import { pdf } from "@pdfs/blood-pdf";
 * import { math } from "@pdfs/blood-pdf-math";
 *
 * const bytes = await pdf(math('<p><math><mfrac><mi>a</mi><mi>b</mi></mfrac></math></p>'), { tagged: true });
 * ```
 *
 * @module
 */

/** Options for {@link math} and {@link renderMathML}. */
export interface MathOptions {
  /** CSS class prefix used for generated math layout elements. Default: `"bm"`. */
  prefix?: string;
  /**
   * Controls `<style>` injection in `math(html, opts)`:
   * - `true` (default): inject only when at least one `<math>` element was rendered.
   * - `"always"`: always inject the stylesheet.
   * - `false`: do not inject (use {@link mathStyles} or {@link MATH_CSS} manually).
   */
  injectStyle?: boolean | "always";
  /** Map `double-struck`, `fraktur`, `script`, etc. to Unicode Mathematical Alphanumeric Symbols. Default: `true`. */
  unicodeMathVariant?: boolean;
  /** Default display mode when `<math>` omits `display`. Default: `"inline"`. */
  display?: "inline" | "block";
}

/** CSS stylesheet generated for the default class prefix (`"bm"`). */
export declare const MATH_CSS: string;

/** Generates the CSS stylesheet for a given class prefix (default `"bm"`). */
export declare function mathStyles(prefix?: string): string;

/** Converts a single `<math>...</math>` (or MathML fragment) string to HTML+CSS/inline-SVG markup. */
export declare function renderMathML(mathml: string, options?: MathOptions): string;

/**
 * Replaces every `<math>...</math>` element inside an HTML document with HTML+CSS/inline-SVG layout
 * and injects a compact `<style data-blood-math>` block when needed.
 */
export declare function math(html: string, options?: MathOptions): string;

export default math;
