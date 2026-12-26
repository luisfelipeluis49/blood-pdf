/**
 * Renders HTML and CSS to PDF with a small WebAssembly engine written in Blood.
 *
 * ```js
 * import { pdf } from "@pdfs/blood-pdf";
 *
 * const bytes = await pdf("<h1>Invoice 1042</h1>", { format: "A4", margin: { top: "2cm" }, tagged: true });
 * ```
 *
 * @module
 */

/** Paper sizes, in any mix of upper and lower case. */
export type PaperFormat = LowerCasePaperFormat | Capitalize<LowerCasePaperFormat> | Uppercase<LowerCasePaperFormat>;

/** A number of CSS pixels, or a number with the unit `px`, `in`, `cm`, `mm`, `q`, `pt` or `pc`. */
export type Length = string | number;

/** Page margins. The default is 0. */
export interface PDFMargin {
  top?: Length;
  right?: Length;
  bottom?: Length;
  left?: Length;
}

/** Paper sizes in lower case. */
export type LowerCasePaperFormat = "letter" | "legal" | "tabloid" | "ledger" | "a0" | "a1" | "a2" | "a3" | "a4" | "a5" | "a6";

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
  /**
   * PDF/A: `true` is `"2b"`, or `"3b"` with attachments. Every font has to be in the file: give all text a font with
   * `@font-face`, or put the fonts of `@pdfs/blood-pdf-fonts` in `fonts`. An attachment named `factur-x.xml` or `xrechnung.xml` makes it a Factur-X / ZUGFeRD invoice.
   */
  pdfa?: boolean | "2b" | "2u" | "3b" | "3u";
  /** PDF/UA-1: needs `tagged: true`, adds XMP metadata and requires embedded fonts. */
  pdfua?: boolean;
}

/** Makes the CMS signature for `sign` from the 32-byte SHA-256 digest of the signed bytes. */
export type PDFSignCallback = (digestSha256: Uint8Array) => Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>;

/**
 * Splits a word for `hyphens: auto`: syllables to join with soft hyphens, a string with soft hyphens already in place,
 * or nothing to leave the word alone. Words come without the punctuation around them, but with the apostrophes in them,
 * and addresses and code don't come at all. `lang` is the inherited HTML `lang` attribute, or `""` when none is set.
 */
export type HyphenateCallback = (
  word: string,
  lang: string,
) => string | readonly string[] | null | undefined | Promise<string | readonly string[] | null | undefined>;

/** What an attachment is to the document (`/AFRelationship`). */
export type PDFAttachmentRelationship = "Data" | "Alternative" | "Source" | "Supplement" | "Unspecified";

/** A file to embed in the PDF. */
export interface PDFAttachment {
  name: string;
  /** Bytes, or text to be stored as UTF-8. */
  data: Uint8Array | ArrayBuffer | string;
  /** Default: `"application/octet-stream"`. */
  mimeType?: string;
  description?: string;
  /** Default: `"Alternative"`. */
  relationship?: PDFAttachmentRelationship;
}

/** What may be done with the document when it was opened with the user's password. */
export interface PDFEncryptionPermissions {
  /** Default: `"highResolution"`. */
  printing?: boolean | "lowResolution" | "highResolution";
  modifying?: boolean;
  copying?: boolean;
  annotating?: boolean;
}

/**
 * AES-256 encryption (PDF 2.0, revision 6). Files made with the same passwords in one instance share their password
 * hashes, so it can be seen that their passwords are the same. Other keys are refused, so a misspelt one cannot leave
 * the file open.
 */
export interface PDFEncryptionOptions {
  /** Needed to open the file. Default: none. */
  userPassword?: string;
  /** Allows everything. Default: the user's password. */
  ownerPassword?: string;
  permissions?: PDFEncryptionPermissions;
}

/** Limits for the loader of `@pdfs/blood-pdf/net`, as in lambda-pdf. */
export interface AssetSecurityOptions {
  /** Default: `true`. */
  allowNetwork?: boolean;
  /** Refuses loopback, private, link-local and metadata addresses, `.local` and `.internal` names. Default: `true`. */
  blockPrivateIPs?: boolean;
  /** Only these hosts, which may then be private. */
  allowedHosts?: readonly string[];
  /** Default: 3. */
  maxRedirects?: number;
  /** Default: 10 MiB. */
  maxAssetBytes?: number;
  /** For all files of one render. Default: 25 MiB. */
  maxTotalAssetBytes?: number;
  /** Files in one render. Default: 50. */
  maxAssets?: number;
  /** Default: 6. */
  maxConcurrency?: number;
}
export type NetworkPolicy = AssetSecurityOptions;

/** A font for text whose `font-family` has its name. */
export interface Font {
  family: string;
  /**
   * A TrueType (TTF), OpenType (OTF), WOFF or WOFF 2 font. With the family `"sans-serif"`, `"serif"` or
   * `"monospace"` it can be a function, called when the document has letters that the standard font lacks (or for PDF/A and
   * PDF/UA, which need all fonts in the file). The font then takes the place of the standard one. `@pdfs/blood-pdf-fonts`
   * has such fonts.
   */
  data: Uint8Array | ArrayBuffer | (() => Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>);
  /** Default: 400, or all the weights that a variable font has. */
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
  | ((url: string, kind: AssetKind, request: AssetRequest) => Asset | null | undefined | Promise<Asset | null | undefined>);

/** `"document"`: the page of {@link Page.goto}. */
export type AssetKind = "image" | "stylesheet" | "font" | "document";

/** What a loader of `assets` learns about the page. */
export interface AssetRequest {
  /** The page's address, if it has one. */
  url?: string;
  /** Credentials are for this one only, also after a redirect. */
  origin?: string;
  /** What relative addresses are relative to: `<base href>` or the page's address. */
  base?: string;
  /** From {@link Page.setExtraHTTPHeaders} and {@link Page.setUserAgent}, in lower case. */
  headers?: Record<string, string>;
  /** The header for `origin` from {@link Page.authenticate}. */
  authorization?: string;
  /** From {@link Page.setCookie}, each for its own domain. */
  cookies?: Cookie[];
  security?: AssetSecurityOptions;
}

/** A cookie for {@link Page.setCookie}. */
export interface CookieParam {
  name: string;
  value: string;
  url?: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: "Strict" | "Lax" | "None";
  /** In seconds since 1970. */
  expires?: number;
}
export type Cookie = CookieParam & Required<Pick<CookieParam, "domain" | "path" | "expires" | "secure">>;

export interface HTTPResponse {
  ok(): boolean;
  status(): number;
  url(): string;
  headers(): Record<string, string>;
  text(): Promise<string>;
}

/** Something that was left out or could not be shown. */
export interface RenderWarning {
  code: RenderWarningCode;
  message: string;
  url?: string;
  kind?: AssetKind;
}
export type RenderWarningCallback = (warning: RenderWarning) => void;
export type RenderWarningCode =
    | "missing_image"
    | "bad_image"
    | "missing_font"
    | "bad_font"
    | "asset_fetch_failed"
    | "asset_blocked"
    | "asset_budget_exceeded"
    | "javascript_unsupported"
    | "missing_glyph"
    | "unsupported_css"
    | "unsupported_element"
    | "unsupported_selector"
    | "unsupported_svg"
    | "unsupported_option"
    | "table_limit"
    | "depth_limit"
    | "page_limit";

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
  /** HTML with elements of the classes `date`, `title`, `url`, `pageNumber` and `totalPages` to be filled in. */
  headerTemplate?: string;
  footerTemplate?: string;
  /** Adds bookmarks for the headings. */
  outline?: boolean;
  /** Compresses the pages, which makes files two to five times smaller. Default: for documents of up to 50 pages, as long ones take several ms more. */
  compress?: boolean;
  /** Media type for `@media`. Default: `"print"`. */
  mediaType?: "print" | "screen";
  metadata?: PDFMetadata;
  /** Fonts besides those that the document brings with `@font-face`, such as those of `@pdfs/blood-pdf-fonts`. */
  fonts?: Font[];
  /** Images, fonts and style sheets the document refers to. Nothing is ever fetched without this. */
  assets?: Assets;
  /** Writes the PDF to this file too. Not on Workers. */
  path?: string;
  /** Called for everything that could not be shown as asked. */
  onWarning?: (warning: RenderWarning) => void;
  /** Files to embed. */
  attachments?: PDFAttachment[];
  /** Cannot be combined with `metadata.pdfa`. */
  encryption?: PDFEncryptionOptions;
  /**
   * Signs the PDF (PAdES, `/SubFilter/ETSI.CAdES.detached`): gets the SHA-256 digest of the file without the signature and
   * returns a detached CMS signature of at most 8192 bytes, DER-encoded, which goes into an invisible signature field.
   */
  sign?: PDFSignCallback;
  /** Passed on to the loader of `@pdfs/blood-pdf/net`. */
  security?: AssetSecurityOptions;
  /** Tagged PDF: structure tree and marked content for accessibility. Required: `true` for screen readers, `false` for smaller and faster output. */
  tagged: boolean;
  /** Downsamples PNG and GIF images by a whole factor so their resolution stays at or below this DPI for their largest printed size. JPEGs pass through unchanged; resize them in `assets`. */
  maxImageDpi?: number;
  /** Max engine memory in bytes (default: unlimited; 96 MiB on Workers; `null` disables). */
  maxMemoryBytes?: number | null;
  /** Called for words in elements with `hyphens: auto` before layout, with the inherited HTML `lang`. Without this, `hyphens: auto` warns and only manual `&shy;` breaks work. */
  hyphenate?: HyphenateCallback;
  /**
   * `harfbuzz.wasm` from the package `harfbuzzjs`, as a module or as bytes. With it the scripts of India, Tibetan, Khmer, Myanmar and
   * others print, and fonts like Noto Nastaliq Urdu. Its memory counts for `maxMemoryBytes`.
   */
  harfbuzz?: WebAssembly.Module | Uint8Array | ArrayBuffer | { default: WebAssembly.Module };
  /** lambda-pdf's; not supported, and reported by `onWarning`. */
  imageQuality?: number;
  /** The page never has a background of its own, so this changes nothing. */
  omitBackground?: boolean;
  /** There is nothing to wait for, so this changes nothing. */
  timeout?: number;
  /** There is nothing to wait for, so this changes nothing. */
  waitForFonts?: boolean;
}

/** The name lambda-pdf also has. */
export type PdfOptions = PDFOptions;

/** Thrown when a render exceeds `maxMemoryBytes` or available memory. */
export declare class PDFMemoryLimitError extends Error {
  readonly maxMemoryBytes?: number;
  readonly requestedBytes?: number;
  constructor(maxMemoryBytes?: number, requestedBytes?: number);
}

/**
 * Hands over the compiled engine. Needed once with `@pdfs/blood-pdf/workers`; every other entry point finds
 * it by itself.
 */
export declare function init(wasm: WebAssembly.Module | Uint8Array | ArrayBuffer | { default: WebAssembly.Module }): void;

/** Renders HTML, as a string or as UTF-8 bytes, to a PDF. A text, number, list or function where another belongs is refused with a `TypeError`. */
export declare function pdf(html: string | Uint8Array | ArrayBuffer, options: PDFOptions): Promise<Uint8Array>;

/** Like {@link pdf}, as a stream. */
export declare function createPDFStream(html: string | Uint8Array | ArrayBuffer, options: PDFOptions): Promise<ReadableStream<Uint8Array>>;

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
  hyphenate?: HyphenateCallback;
  harfbuzz?: PDFOptions["harfbuzz"];
  /** Default: 800 by 600. */
  defaultViewport?: Viewport | null;
  timeout?: number;
  security?: AssetSecurityOptions;
  [key: string]: unknown;
}

/** Options of {@link Page.goto} and {@link Page.setContent}; `security`, `referer` and `signal` have an effect. */
export interface GoToOptions {
  timeout?: number;
  waitUntil?: PuppeteerLifeCycleEvent | PuppeteerLifeCycleEvent[];
  signal?: AbortSignal;
  referer?: string;
  security?: AssetSecurityOptions;
}
export type WaitForOptions = GoToOptions;
export type PuppeteerLifeCycleEvent = "load" | "domcontentloaded" | "networkidle0" | "networkidle2";
export type CustomFontInput = Font;
export interface MediaFeature {
  name: string;
  value: string;
}

type Code = "document.fonts.ready" | (() => unknown);
/** Handlers are never called. */
declare class Events {
  on(type: string, handler: (event: any) => void): this;
  once(type: string, handler: (event: any) => void): this;
  off(type: string, handler?: (event: any) => void): this;
}

/**
 * A document on its way to a PDF. Scripts do not run, and only `assets` fetches anything. Methods that need a browser,
 * such as `waitForSelector` and `screenshot`, are not declared and reject with an error that says so.
 */
export declare class Page extends Events {
  constructor(options?: LaunchOptions);
  setContent(html: string | Uint8Array | ArrayBuffer, options?: WaitForOptions): Promise<void>;
  /**
   * Takes `data:text/html`, `about:blank`, and any address that `assets` loads with the kind `"document"`.
   * After an answer such as 404, `pdf()` rejects.
   */
  goto(url: string, options?: GoToOptions): Promise<HTTPResponse | null>;
  reload(options?: GoToOptions): Promise<HTTPResponse | null>;
  /** `path` needs a file system. */
  addStyleTag(options: { content?: string; url?: string; path?: string }): Promise<void>;
  addFont(font: Font): void;
  emulateMediaType(type?: "print" | "screen" | null): Promise<void>;
  setViewport(viewport: Viewport | null): Promise<void>;
  viewport(): Viewport | null;
  content(): Promise<string>;
  title(): Promise<string>;
  url(): string;
  pdf(options: PDFOptions): Promise<Uint8Array>;
  createPDFStream(options: PDFOptions): Promise<ReadableStream<Uint8Array>>;
  close(): Promise<void>;
  isClosed(): boolean;
  /** There is nothing to wait for, so timeouts have no effect. */
  setDefaultTimeout(timeout: number): void;
  getDefaultTimeout(): number;
  setDefaultNavigationTimeout(timeout: number): void;
  getDefaultNavigationTimeout(): number;
  /** This and the next six do nothing. */
  waitForNavigation(options?: WaitForOptions): Promise<HTTPResponse | null>;
  waitForNetworkIdle(options?: object): Promise<void>;
  waitForTimeout(timeout: number): Promise<void>;
  bringToFront(): Promise<void>;
  setCacheEnabled(enabled?: boolean): Promise<void>;
  setBypassCSP(enabled: boolean): Promise<void>;
  emulateTimezone(id?: string): Promise<void>;
  /** Takes `document.fonts.ready`, also as a function, and no other code. */
  evaluate(code: Code): Promise<unknown>;
  evaluateHandle(code: Code): Promise<{ dispose(): Promise<void> }>;
  browser(): Browser;
  mainFrame(): Page;
  frames(): Page[];
  isJavaScriptEnabled(): boolean;
  /** `true` gives the warning `javascript_unsupported`. */
  setJavaScriptEnabled(enabled: boolean): Promise<void>;
  /** This, the user agent and cookies go to `assets`; the loader of `@pdfs/blood-pdf/net` sends them. */
  setExtraHTTPHeaders(headers: Record<string, string> | Headers): Promise<void>;
  setUserAgent(userAgent: string | { userAgent?: string }): Promise<void>;
  setCookie(...cookies: CookieParam[]): Promise<void>;
  cookies(...urls: string[]): Promise<Cookie[]>;
  deleteCookie(...cookies: Omit<CookieParam, "value">[]): Promise<void>;
  /** Only the page's own origin gets these. */
  authenticate(credentials: { username: string; password: string } | null): Promise<void>;
  emulate(device: { userAgent: string; viewport: Viewport }): Promise<void>;
  /** `prefers-color-scheme` and `prefers-reduced-motion` change which `@media` rules apply; other known features have no effect. */
  emulateMediaFeatures(features?: MediaFeature[]): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

/** Hands out pages; there is no process behind it. */
export declare class Browser extends Events {
  constructor(options?: LaunchOptions);
  get connected(): boolean;
  isConnected(): boolean;
  newPage(): Promise<Page>;
  pages(): Promise<Page[]>;
  close(): Promise<void>;
  /** Closes it too. */
  disconnect(): Promise<void>;
  createBrowserContext(): Promise<Browser>;
  browserContexts(): Browser[];
  process(): { pid?: number; kill(signal?: any): boolean } | null;
  wsEndpoint(): string;
  version(): Promise<string>;
  userAgent(): Promise<string>;
  [Symbol.asyncDispose](): Promise<void>;
}

/** Puppeteer's entry point. */
export declare function launch(options?: LaunchOptions): Promise<Browser>;
/** The same as `launch`. */
export declare const connect: typeof launch;

/** Width and height of a sheet. */
export interface PaperDimensions {
  readonly width: number;
  readonly height: number;
}
type Sizes = Readonly<Record<LowerCasePaperFormat, PaperDimensions>>;
/** Paper sizes in inches. */
export declare const PAPER_FORMATS_INCHES: Sizes;
/** Paper sizes in CSS pixels. */
export declare const PAPER_FORMATS_PX: Sizes;
/** Paper sizes in points. */
export declare const PAPER_FORMATS_PT: Sizes;

declare const puppeteer: {
  readonly launch: typeof launch;
  readonly connect: typeof launch;
  readonly pdf: typeof pdf;
  readonly createPDFStream: typeof createPDFStream;
};
export default puppeteer;
