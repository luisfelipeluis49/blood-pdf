/**
 * Renders HTML and CSS to PDF with a small WebAssembly engine written in Blood.
 *
 * ```js
 * import { pdf } from "@pdfs/blood-pdf";
 *
 * const bytes = await pdf("<h1>Invoice 1042</h1>", { format: "A4", margin: { top: "2cm" } });
 * ```
 *
 * @module
 */

/** Paper sizes, in any mix of upper and lower case. */
export type PaperFormat =
  | "letter" | "legal" | "tabloid" | "ledger" | "a0" | "a1" | "a2" | "a3" | "a4" | "a5" | "a6"
  | "Letter" | "Legal" | "Tabloid" | "Ledger" | "A0" | "A1" | "A2" | "A3" | "A4" | "A5" | "A6"
  | "LETTER" | "LEGAL" | "TABLOID" | "LEDGER";

/** A number of CSS pixels, or a number with the unit `px`, `in`, `cm`, `mm`, `q`, `pt` or `pc`. */
export type Length = string | number;

/** Page margins. The default is 0. */
export interface PDFMargin {
  top?: Length;
  right?: Length;
  bottom?: Length;
  left?: Length;
}

/** Entries of the PDF's information dictionary. */
export interface PDFMetadata {
  /** Default: the document's `<title>`. */
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  /** Default: now. `null` leaves it out, which makes the output reproducible. */
  creationDate?: Date | null;
}

/** A font for text whose `font-family` has its name. */
export interface Font {
  family: string;
  /** A TrueType font, as TTF or WOFF. WOFF2 and fonts with PostScript outlines are not supported. */
  data: Uint8Array | ArrayBuffer;
  /** Default: 400. */
  weight?: number;
  /** The end of the range when the font serves several weights. */
  weightMax?: number;
  italic?: boolean;
}

/** Content of an image, style sheet or font. */
export type Asset = Uint8Array | ArrayBuffer | string;

/**
 * Where images, fonts of `@font-face` rules and linked style sheets come from: content by address, or a function that finds it.
 * Addresses are passed as they stand in the document. `data:` addresses never get here.
 */
export type Assets =
  | Record<string, Asset>
  | Map<string, Asset>
  | ((url: string, kind: "image" | "stylesheet" | "font") => Asset | null | undefined | Promise<Asset | null | undefined>);

/** Something that was left out or could not be shown. */
export interface RenderWarning {
  code:
    | "missing_image"
    | "bad_image"
    | "missing_font"
    | "bad_font"
    | "asset_fetch_failed"
    | "missing_glyph"
    | "unsupported_css"
    | "unsupported_selector"
    | "unsupported_svg"
    | "unsupported_option"
    | "table_limit"
    | "depth_limit"
    | "page_limit";
  message: string;
  url?: string;
  kind?: "image" | "stylesheet" | "font";
}

/** Options of {@link pdf}. Those that Puppeteer has mean the same here. */
export interface PDFOptions {
  /** Default: `"letter"`. Wins over `width` and `height`. */
  format?: PaperFormat;
  width?: Length;
  height?: Length;
  landscape?: boolean;
  margin?: PDFMargin;
  /** Between 0.1 and 2. Default: 1. */
  scale?: number;
  /** Paints backgrounds. Default: `false`, as in Puppeteer; `print-color-adjust: exact` overrides it. */
  printBackground?: boolean;
  /** Lets `@page { size }` choose the paper. */
  preferCSSPageSize?: boolean;
  /** Pages to write, such as `"1-5, 8, 11-"`. */
  pageRanges?: string;
  displayHeaderFooter?: boolean;
  /** HTML with elements of the classes `date`, `title`, `pageNumber` and `totalPages` to be filled in. */
  headerTemplate?: string;
  footerTemplate?: string;
  /** Adds bookmarks for the headings. */
  outline?: boolean;
  /** Compresses the pages, which makes files two to five times smaller. Default: for documents of up to 50 pages, as long ones take several ms more. */
  compress?: boolean;
  /** Media type for `@media`. Default: `"print"`. */
  mediaType?: "print" | "screen";
  metadata?: PDFMetadata;
  /** Fonts besides those that the document brings with `@font-face`. */
  fonts?: Font[];
  /** Images, fonts and style sheets the document refers to. Nothing is ever fetched without this. */
  assets?: Assets;
  /** Writes the PDF to this file too. Not on Workers. */
  path?: string;
  /** Called for everything that could not be shown as asked. */
  onWarning?: (warning: RenderWarning) => void;
  /** Not supported: only accepted so that `onWarning` can say so. */
  tagged?: boolean;
  /** The page never has a background of its own, so this changes nothing. */
  omitBackground?: boolean;
  /** There is nothing to wait for, so this changes nothing. */
  timeout?: number;
  /** There is nothing to wait for, so this changes nothing. */
  waitForFonts?: boolean;
}

/**
 * Hands over the compiled engine. Needed once with `@pdfs/blood-pdf/workers`; every other entry point finds
 * it by itself.
 */
export declare function init(wasm: WebAssembly.Module | Uint8Array | ArrayBuffer | { default: WebAssembly.Module }): void;

/** Renders HTML, as a string or as UTF-8 bytes, to a PDF. */
export declare function pdf(html: string | Uint8Array, options?: PDFOptions): Promise<Uint8Array>;

/** Like {@link pdf}, as a stream. */
export declare function createPDFStream(html: string | Uint8Array, options?: PDFOptions): Promise<ReadableStream<Uint8Array>>;

/** Size of a page in CSS pixels. Has no effect on PDFs. */
export interface Viewport {
  width: number;
  height: number;
  deviceScaleFactor?: number;
  isMobile?: boolean;
  hasTouch?: boolean;
  isLandscape?: boolean;
}

/** Options of {@link launch}. Those of Puppeteer that are not listed are accepted and have no effect. */
export interface LaunchOptions {
  /** Defaults for {@link PDFOptions}. */
  assets?: Assets;
  onWarning?: (warning: RenderWarning) => void;
  defaultViewport?: Viewport | null;
  [key: string]: unknown;
}

/** A document on its way to a PDF. Scripts do not run and nothing is fetched. */
export declare class Page {
  constructor(options?: LaunchOptions);
  setContent(html: string | Uint8Array, options?: unknown): Promise<void>;
  /** Takes `data:text/html` addresses and `about:blank` only. */
  goto(url: string, options?: unknown): Promise<null>;
  addStyleTag(options: { content?: string; url?: string }): Promise<void>;
  addFont(font: Font): void;
  emulateMediaType(type?: "print" | "screen" | null): Promise<void>;
  setViewport(viewport: Viewport | null): Promise<void>;
  viewport(): Viewport | null;
  content(): Promise<string>;
  title(): Promise<string>;
  url(): string;
  pdf(options?: PDFOptions): Promise<Uint8Array>;
  createPDFStream(options?: PDFOptions): Promise<ReadableStream<Uint8Array>>;
  close(): Promise<void>;
  isClosed(): boolean;
  /** This and the ones below have no effect. */
  setDefaultTimeout(timeout: number): void;
  setDefaultNavigationTimeout(timeout: number): void;
  setJavaScriptEnabled(enabled: boolean): Promise<void>;
  setExtraHTTPHeaders(headers: Record<string, string>): Promise<void>;
  setUserAgent(userAgent: string): Promise<void>;
  setCookie(...cookies: unknown[]): Promise<void>;
  emulateMediaFeatures(features?: unknown[]): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

/** Hands out pages; there is no process behind it. */
export declare class Browser {
  constructor(options?: LaunchOptions);
  get connected(): boolean;
  isConnected(): boolean;
  newPage(): Promise<Page>;
  pages(): Promise<Page[]>;
  close(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

/** Puppeteer's entry point. */
export declare function launch(options?: LaunchOptions): Promise<Browser>;

/** Width and height of a sheet. */
export interface PaperDimensions {
  readonly width: number;
  readonly height: number;
}
type Sizes = Readonly<
  Record<"letter" | "legal" | "tabloid" | "ledger" | "a0" | "a1" | "a2" | "a3" | "a4" | "a5" | "a6", PaperDimensions>
>;
/** Paper sizes in inches. */
export declare const PAPER_FORMATS_INCHES: Sizes;
/** Paper sizes in CSS pixels. */
export declare const PAPER_FORMATS_PX: Sizes;
/** Paper sizes in points. */
export declare const PAPER_FORMATS_PT: Sizes;

declare const puppeteer: {
  readonly launch: typeof launch;
  readonly pdf: typeof pdf;
  readonly createPDFStream: typeof createPDFStream;
};
export default puppeteer;
