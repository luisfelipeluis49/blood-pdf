<img src="assets/icon.svg" width="64" height="64" alt="">

# blood-pdf

[![BloodPkg](https://bloodpkg.org/badge/luisfelipeluis49/blood-pdf.svg)](https://bloodpkg.org/pkg/luisfelipeluis49/blood-pdf/)

Turns HTML and CSS into PDF without a browser. One WebAssembly file of about a third of a megabyte and a few lines of JavaScript, for Cloudflare Workers, Node.js, Deno, Bun and browsers.

```js
import { pdf } from "@pdfs/blood-pdf";

const bytes = await pdf("<h1>Invoice 1042</h1><p>Thank you!</p>", {
  format: "A4",
  margin: { top: "2cm", bottom: "2cm", left: "2cm", right: "2cm" },
  tagged: true, // screen readers can use the PDF; false makes it smaller and faster
});
```

```sh
npm install @pdfs/blood-pdf   # or: npx jsr add @pdfs/blood-pdf, deno add jsr:@pdfs/blood-pdf
```

[The website](https://luis-silva.me/blood-pdf/) prints your HTML in the browser, so you can try it there. Coming from Puppeteer or lambda-pdf? [The guide](https://luis-silva.me/blood-pdf/guide/#moving-here) shows what to change, with examples for React, Vue, Svelte, charts and Tailwind.

> [!WARNING]
> This is an early version: 0.2.x, with fixes and features in patch releases. [The roadmap](https://github.com/luisfelipeluis49/blood-pdf/blob/main/ROADMAP.md) says what comes next. The engine is written in [Blood](https://github.com/anomalyco/blood), whose authors call it an early pre-alpha that is not for production. Look at your own documents before you rely on it.

## How it compares

[Puppeteer, WeasyPrint and Dompdf](https://luis-silva.me/blood-pdf/compare/) have their own page. With [`@pdfs/lambda-pdf`](https://github.com/luisfelipeluis49/lambda-pdf) 0.8.10, which has nearly the same API:

| | blood-pdf | lambda-pdf | |
|---|---:|---:|---:|
| Installed package | 0.49 MB | 18.7 MB | 38 × smaller |
| What a Worker uploads, gzipped | 0.21 MB | 2.96 MB | 14 × smaller |
| Invoice, 1 page | 1.3, then 0.7 ms | 72, then 4.4 ms | 55, then 6 × faster |
| Report with tables, 12 pages | 2.9, then 2.0 ms | 124, then 27 ms | 42, then 13 × faster |
| Text, 308 pages | 13, then 11 ms | 555, then 407 ms | 43, then 37 × faster |
| One table, 313 pages | 16, then 13 ms | 777, then 613 ms | 49, then 47 × faster |

Times are the CPU time of the 1st and the 10th request to a new instance in `workerd`, the runtime behind Cloudflare Workers, on one busy laptop. The HTML was already in memory. `node tools/workers.mjs` measures this, `tools/cloudflare.mjs` on Cloudflare itself, with a test Worker in your account that it deletes afterwards, and `tools/bench.mjs` in Node.js.

lambda-pdf is the better choice if you need JPEG recompression in the engine, or Indic text and Nastaliq without another package. blood-pdf adds floats, columns, vertical text, `grid-template-areas`, `::marker`, `::first-letter`, `::first-line`, `text-wrap: balance` and counters.

PDFs of up to 50 pages are compressed. Longer ones only with `compress: true`, because it takes time. The two long documents above are 1.8 and 2.1 MB without it (1.2 and 1.4 MB from lambda-pdf); compressed they are 0.4 and 0.7 MB and take 7 to 9 ms more.

## What it can do

The goal is the layout that Chromium prints. The tests compare the position of every word with Chromium's, to a pixel. [46 whole pages](https://github.com/luisfelipeluis49/blood-pdf/blob/main/docs/pages.md) from real life show how far we are: 98 % of their words agree, and 24 of the pages completely.

- **Layout:** blocks, inline text, floats, positioned boxes, tables with spans and repeated headers, flexbox, grid, columns, lists, vertical text with `writing-mode`
- **Pages:** `break-*`, `orphans` and `widows`; `@page` with sizes, margins, named pages (`page: name`), `:first`, `:left`, `:right`, backgrounds and all 16 margin boxes; header and footer templates with page numbers
- **Style:** selectors up to `:is()`, `:not()`, `:has()`, `:checked` and `:nth-child()`, variables and `@property`, `calc()`, `@media`, `@container`, `@supports`, `@layer`, nesting, `oklch()` and `color-mix()`, linear, radial and conic gradients (also as repeated tiles, multiple background layers, `image-set()`, and `background-clip: text`), `clip-path` (also `url(#id)`), `mix-blend-mode`, `box-decoration-break: clone`, box and text shadows, outlines, rounded and elliptical corners, opacity, masks with gradients and images, colour filters, `blur()`, `background-attachment: fixed`, transforms, `z-index`. Sample pages in Tailwind 3 and 4 and in Bootstrap 5 look as they do in Chromium.
- **Content:** PNG, JPEG, GIF (the first frame), `maxImageDpi` downsampling for PNG and GIF (resize JPEGs in `assets`), links, bookmarks, form fields as they look, open dialogs, images in `<object>`, video posters, and SVG with gradients, patterns, masks, clip paths and markers
- **Fonts:** the standard fonts of PDF (Helvetica, Times and Courier, for Arial, Times New Roman, Courier New and the like), and your own as TTF, OTF, WOFF or WOFF 2 from `@font-face` (with `unicode-range`) or `fonts`, including variable fonts (`font-weight`, `font-stretch`, optical sizing and `font-variation-settings`), font collections (`.ttc`, as of Noto Sans CJK), [colour emoji](https://luis-silva.me/blood-pdf/guide/#fonts) and fonts with layers, gradients or pictures (`COLR`, `CBDT`), as in Noto Color Emoji, kerning, ligatures, contextual forms (`calt`, as in the arrows of code fonts), fractions (`font-variant-numeric: diagonal-fractions`), and other OpenType features (`font-feature-settings`, `font-variant-numeric`, `font-variant-ligatures`)
- **Files:** attachments, PDF/A-2 and PDF/A-3 with Factur-X and XRechnung data, tagged PDF and PDF/UA-1, encryption with AES-256, digital signatures. Except for the tagging, the code for these is loaded only when you use it. Tagging costs time and space: on long tables (2,800 to 11,200 rows) it takes about 3 times as long and makes compressed files a little more than twice as large, or nearly 3 times if the cells hold only short numbers. PDF/A, PDF/UA, signed and encrypted files and those with attachments are larger.

### What it can't do

- **No JavaScript.** Scripts in the document do not run. Finish the HTML first; [here is how](https://luis-silva.me/blood-pdf/guide/#pages-that-scripts-build).
- **No fetching by itself.** Images, style sheets and fonts come from the option `assets`.
- **Without other fonts, only Western European text.** [`@pdfs/blood-pdf-fonts`](https://www.npmjs.com/package/@pdfs/blood-pdf-fonts) has the letters for Polish, Czech, Greek, Russian and others; Chinese, Japanese, Korean, Hebrew, Arabic and Thai need a font of yours. Hebrew (`dir="rtl"`, `direction: rtl`, `<bdo>`, `<bdi>`), Arabic/Persian/Urdu in Naskh fonts (joined letters and Lam-Alef ligatures), the vowel marks of both, and Thai/Lao word wrapping work. Hindi and the other scripts of India, Khmer, Burmese and Nastaliq take the option [`harfbuzz`](https://luis-silva.me/blood-pdf/guide/#hindi-bengali-tamil-khmer-burmese-and-others). Of a font collection, the font with the name of `font-family` is used, or the first; `url(font.ttc#2)` picks another.
- **WebP and AVIF images only with [`@pdfs/blood-pdf-webp`](https://www.npmjs.com/package/@pdfs/blood-pdf-webp) and [`@pdfs/blood-pdf-avif`](https://www.npmjs.com/package/@pdfs/blood-pdf-avif).** `net()` asks servers for PNG, JPEG, GIF or SVG, and many that would send WebP or AVIF to a browser then send one of those.
- **Some CSS is left out:** `backdrop-filter`, colours of scroll bars, `blur()` of images, `@container` with conditions on anything but the width, colour filters on gradients, SVG images and CMYK JPEGs, `cqh` as a part of the container instead of the page, named pages that start inside a table cell, a table with a `height`, an item of a grid or flex row, or a flex column that wraps. The style sheets of the page also style the shapes in an inline `<svg>`; an SVG file in an `<img>` or a background sees only its own, as in a browser.
- **No dictionaries for `hyphens: auto`.** They would outweigh the engine, so they are in a package of their own, [`@pdfs/blood-pdf-hyphens`](https://www.npmjs.com/package/@pdfs/blood-pdf-hyphens), for 45 languages: [the guide shows how](https://luis-silva.me/blood-pdf/guide/#hyphenation). Without it, lines break only at soft hyphens (`&shy;` / `\u00ad`).
- **Some content is left out:** what is inside an `<iframe>`, and videos without a poster. They keep their place, empty. `<ruby>` and `<math>` are printed as plain text. Text in an SVG file, unlike that in an inline `<svg>`, is always set in Helvetica, Times or Courier.

`onWarning` tells you about most of what was left out: a missing image, a character without a glyph, or CSS that an element uses and we don't support. Properties and values in rules that nothing on the page uses don't warn.

## Using it

### Cloudflare Workers

```js
import { pdf } from "@pdfs/blood-pdf";

export default {
  async fetch() {
    const bytes = await pdf("<h1>Hello from the edge</h1>", { format: "A4", tagged: true });
    return new Response(bytes, { headers: { "content-type": "application/pdf" } });
  },
};
```

Take the package from npm. Wrangler then finds the WebAssembly file by itself, and no compatibility flag is needed.

The free plan allows [10 ms of CPU time](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) per request. We measured the engine of 0.2.4 on a free account in December 2026. The middle half of the values, in ms:

| | First request of an instance | Later ones |
|---|---:|---:|
| Invoice, 1 page | 1 to 4 | 1 |
| Report, 12 pages | 7 | 2 |
| Text, 308 pages | 30 to 43 | 9 to 13 |
| Table, 313 pages | 29 to 78 | 13 to 21 |

So 300 pages of text take about as much as the limit, and a table of 300 pages takes more. All 496 requests succeeded all the same, but Cloudflare promises to look past the limit only now and then: for long documents all day, use the paid plan. Cloudflare's log left out a part of the requests, so take these numbers as a guide.

### Node.js, Deno and bundlers

A server bundle has to leave the package outside, or the WebAssembly file gets lost: `serverExternalPackages: ["@pdfs/blood-pdf"]` for Next.js with webpack, `--external:@pdfs/blood-pdf` for esbuild. The same goes for the packages with fonts, WebP and AVIF, if you use them. [More on this, Deno, JSR and `require()`](https://luis-silva.me/blood-pdf/guide/#where-it-runs).

### Images, style sheets and fonts

```js
import { pdf } from "@pdfs/blood-pdf";
import { net } from "@pdfs/blood-pdf/net";
import { liberation } from "@pdfs/blood-pdf-fonts";
import webp from "@pdfs/blood-pdf-webp";

const html = `<h1>Zażółć gęślą jaźń</h1><img src="https://cdn.example.com/photo.webp">`;
const bytes = await pdf(html, {
  assets: webp(net({ allowedHosts: ["cdn.example.com"] })),
  fonts: liberation,
  onWarning: (w) => console.warn(w.code, w.message),
  tagged: true,
});
```

- **`assets`** is an object such as `{ "logo.png": bytes, "style.css": css }`, a loader, or a function of your own, `(url, kind, request) => bytes`.
- **`net()`** loads from the web. It limits number, size and time of the downloads and refuses private addresses, but it can't see where a host name points. If the HTML comes from someone else, name the hosts you trust, as above: otherwise it could reach into your network.
- **`files(directory)`** from `@pdfs/blood-pdf/files` reads local files, and only those below that directory.
- **`webp(…)`** turns WebP into PNG, and `avif(…)` from `@pdfs/blood-pdf-avif` does the same for AVIF. `photos(…)` from `@pdfs/blood-pdf-photos` makes JPEG photos smaller. GIF works by itself, with the first picture of an animation.
- **`fonts: liberation`** loads a font only when a document has letters that need it.

### With Puppeteer's functions

`launch()`, `newPage()`, `setContent()` and `page.pdf()` work as in Puppeteer, `goto()` with `launch({ assets: net() })`, and [a table](https://luis-silva.me/blood-pdf/guide/#from-puppeteer) says what the others do. Methods that need a running page, such as `waitForSelector()` or `screenshot()`, reject and say what to do instead.

Options mean the same here, and `tagged` is required in every call. [`js/mod.d.ts`](js/mod.d.ts) describes all options. A text, number, list or function where another belongs throws a `TypeError` that names the option; switches take what JavaScript takes for true.

## Safety

The engine imports nothing, so a document can only use CPU time and memory. Every array access is checked. Links are kept only if they are relative or start with `http`, `https`, `mailto`, `tel`, `sms` or `ftp`. If the engine does give up on a document, `pdf()` throws, and the next call starts with a fresh instance. `test/fuzz.mjs` feeds it random and damaged documents, images and fonts.

Pass `maxMemoryBytes` to cap the engine's WebAssembly memory: when a document needs more, `pdf()` drops the instance and rejects with `PDFMemoryLimitError` (`maxMemoryBytes`, `requestedBytes`), and the next render starts fresh. The default is unlimited in Node.js, Deno, Bun and browsers, and `96 MiB` on Cloudflare Workers (`maxMemoryBytes: null` disables it). Leave room for what lives outside the engine: the runtime, the HTML string, images, and the returned PDF bytes.

| Document | Engine memory |
|---|---:|
| One short page | 1.2 MiB |
| 1,000 long paragraphs | 3.7 MiB |
| 4,000 long paragraphs | 11.6 MiB |
| 10,000 table rows | 7.6 MiB |
| 100,000 table rows (6.5 MB of HTML) | 66.3 MiB |
| A PNG with transparency, 8 million pixels, 0.7 MB | 5 MiB |
| A GIF, 8 million pixels, 1 MB | 12 MiB |

A photo with transparency takes three to six times the size of its file.

## Building

Needs Node.js 20 or newer, Blood 0.0.23, and the compiler of [emsdk](https://github.com/emscripten-core/emsdk) 4.0.10.

```sh
npm ci
npm run build   # writes js/blood-pdf.wasm
npm test
```

## License

[MIT](LICENSE)
