<img src="assets/icon.svg" width="64" height="64" alt="">

# blood-pdf

Turns HTML and CSS into PDF without a browser. One WebAssembly file of a quarter of a megabyte and a few lines of JavaScript, for Cloudflare Workers, Node.js, Deno, Bun and browsers.

```js
import { pdf } from "@pdfs/blood-pdf";

const bytes = await pdf("<h1>Invoice 1042</h1><p>Thank you!</p>", {
  format: "A4",
  margin: { top: "2cm", bottom: "2cm", left: "2cm", right: "2cm" },
});
```

```sh
npm install @pdfs/blood-pdf   # or: npx jsr add @pdfs/blood-pdf, deno add jsr:@pdfs/blood-pdf
```

For Cloudflare Workers take it from npm: a package on JSR can't tell the bundler where the WebAssembly file is. In Deno, the engine is loaded with `--allow-net=jsr.io`, or `--allow-read` for `npm:@pdfs/blood-pdf`.

> [!WARNING]
> This is an early version. The engine is written in [Blood](https://github.com/anomalyco/blood), whose authors call it an early pre-alpha that is not for production. Look at your own documents before you rely on it.

## How it compares

With [`@pdfs/lambda-pdf`](https://github.com/luisfelipeluis49/lambda-pdf) 0.8.10, which has the same API:

| | blood-pdf | lambda-pdf | |
|---|---:|---:|---:|
| Installed package | 0.37 MB | 18.7 MB | 51 × smaller |
| What a Worker uploads, gzipped | 0.17 MB | 2.96 MB | 17 × smaller |
| Invoice, 1 page | 1.3, then 0.7 ms | 72, then 4.4 ms | 55, then 6 × faster |
| Report with tables, 12 pages | 2.9, then 2.0 ms | 124, then 27 ms | 42, then 13 × faster |
| Text, 308 pages | 15, then 11 ms | 555, then 407 ms | 36, then 37 × faster |
| One table, 313 pages | 17, then 13 ms | 777, then 613 ms | 45, then 47 × faster |

Times are the CPU time of the 1st and the 10th request to a new instance in `workerd`, the runtime behind Cloudflare Workers, on one laptop that was doing other work too. The HTML was already in memory. `node tools/workers.mjs` measures this, and `node tools/bench.mjs` compares both packages in Node.js.

lambda-pdf is the better choice if you need Arabic, Hebrew or Indic text, Polish, Greek or Cyrillic text without bringing a font, WebP images, or photos made smaller. blood-pdf adds floats, columns, vertical text, `grid-template-areas`, `::marker`, `::first-letter` and counters.

PDFs of up to 50 pages are compressed. Longer ones only with `compress: true`, because it takes time. The two long documents above are 1.8 and 2.1 MB without it (1.2 and 1.4 MB from lambda-pdf); compressed they are 0.4 and 0.7 MB and take 7 to 9 ms more.

## What it can do

The goal is the layout that Chromium prints. The tests compare the position of every word with Chromium's, to a pixel.

- **Layout:** blocks, inline text, floats, positioned boxes, tables with spans and repeated headers, flexbox, grid, columns, lists, vertical text with `writing-mode`
- **Pages:** `break-*`, `orphans` and `widows`; `@page` with sizes, margins, `:first`, `:left`, `:right` and all 16 margin boxes; header and footer templates with page numbers
- **Style:** selectors up to `:is()`, `:not()` and `:nth-child()`, variables and `@property`, `calc()`, `@media`, `@supports`, `@layer`, nesting, `oklch()` and `color-mix()`, gradients, also as the colour of text (`background-clip: text`), shadows, outlines, rounded corners, opacity, transforms, `z-index`. Sample pages in Tailwind 3 and 4 and in Bootstrap 5 look as they do in Chromium.
- **Content:** PNG, JPEG, GIF (the first frame), links, bookmarks, form fields as they look, open dialogs, images in `<object>`, video posters, and SVG with gradients, patterns, masks, clip paths and markers
- **Fonts:** the standard fonts of PDF (Helvetica, Times and Courier, for Arial, Times New Roman, Courier New and the like), and your own as TTF, OTF, WOFF or WOFF 2 from `@font-face` or `fonts`, with kerning
- **Files:** attachments, PDF/A-2 and PDF/A-3 with Factur-X and XRechnung data, tagged PDF and PDF/UA-1, encryption with AES-256, digital signatures. Except for the tagging, the code for these is loaded only when you use it. Tagging costs time and space: a table of 20,000 rows took 4 to 5 times as long.

### What it can't do

- **No JavaScript.** Scripts in the document do not run.
- **No fetching by itself.** You hand over images, style sheets and fonts with `assets`, or let `net()` load them.
- **Without a font of yours, only Western European text.** Letters such as ł, я or 日 need a font that has them. Arabic, Hebrew and the scripts of India and Southeast Asia are not supported at all. Neither are colour emoji, font collections (`.ttc`), and the weights of variable fonts.
- **No WebP or AVIF images.** `net()` asks servers for PNG, JPEG, GIF or SVG, and many that would send WebP to a browser then send one of those. Others can be converted in `assets`:

  ```js
  import sharp from "sharp";

  const load = net();
  const assets = async (url, kind, request) => {
    const file = await load(url, kind, request);
    const modern = kind === "image" && /WEBP|avif/.test(String.fromCharCode(...file.slice(0, 16)));
    return modern ? sharp(file).png().toBuffer() : file;
  };
  ```

- **One page size per document.** `page: name` counts only for the first box, so a landscape page in the middle has to be a PDF of its own.
- **Some CSS is left out:** `:has()`, `@container`, `text-shadow`, `clip-path` and masks outside SVG, filters, blend modes, `background-clip` other than `text`, conic gradients, the position and shape of radial ones, `hyphens: auto`, `::first-line`.
- **Some content is left out:** what is inside an `<iframe>`, and videos without a poster. They keep their place, empty. `<ruby>` and `<math>` are printed as plain text. SVG text on a path runs straight from where the path starts.

`onWarning` tells you about most of what was left out: a missing image, a character without a glyph, or CSS that an element uses and we don't support. Rules in a style sheet that nothing on the page uses don't warn.

## Using it

### Cloudflare Workers

```js
import { pdf } from "@pdfs/blood-pdf";

export default {
  async fetch() {
    const bytes = await pdf("<h1>Hello from the edge</h1>", { format: "A4" });
    return new Response(bytes, { headers: { "content-type": "application/pdf" } });
  },
};
```

Wrangler finds the WebAssembly file by itself and no compatibility flag is needed.

The free plan allows [10 ms of CPU time](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) per request. On a free account in December 2026, a table of 191 pages took 7 to 8 ms, and one of about 300 pages 10 to 15 ms, or up to 78 ms in new instances. All 618 requests of that test succeeded, but Cloudflare promises to look past the limit only now and then. For long documents all day, use the paid plan.

If your bundler does not know the `workerd` condition, hand over the engine yourself. With the package from JSR, import `./node_modules/@pdfs/blood-pdf/js/blood-pdf.wasm`:

```js
import { init, pdf } from "@pdfs/blood-pdf/workers";
import wasm from "@pdfs/blood-pdf/blood-pdf.wasm";
init(wasm);
```

### Node.js and bundlers

The package consists of ES modules. `require()` of them works from Node.js 22.12 on; before that, use `await import("@pdfs/blood-pdf")`.

A server bundle has to leave the package outside, or the WebAssembly file gets lost: `serverExternalPackages: ["@pdfs/blood-pdf"]` in the configuration of Next.js with webpack, `--external:@pdfs/blood-pdf` for esbuild. Next.js with Turbopack and Vite need nothing.

### Images, style sheets and fonts

```js
await pdf(html, {
  assets: { "logo.png": logoBytes, "style.css": css, "inter.woff2": fontBytes },
});
```

Or load them from the web:

```js
import { net } from "@pdfs/blood-pdf/net";

await pdf(html, {
  assets: net({ base: "https://cdn.example.com/", allowedHosts: ["cdn.example.com"] }),
  onWarning: (w) => console.warn(w.code, w.message),
});
```

`net()` limits number, size and time of the downloads and refuses private addresses, but it can't see where a host name points. If the HTML comes from someone else, name the hosts you trust, as above: otherwise it could reach into your network. `assets` can also be a function of your own, `(url, kind) => bytes`.

`files(directory)` reads only what is below that directory, also when links lead elsewhere, with the same limits on number and size. For pages that need both: `assets: (url, kind, request) => (/^https?:/.test(url) ? web : local)(url, kind, request)`, with `const web = net(), local = files("/srv/invoices")`.

### Coming from Puppeteer

```js
import puppeteer from "@pdfs/blood-pdf";

const browser = await puppeteer.launch();
const page = await browser.newPage();
await page.setContent(html);
await page.pdf({ path: "out.pdf", format: "A4", printBackground: true });
await browser.close();
```

`page.goto(url)` works too if you give `launch()` a loader: `launch({ assets: net() })` for the web, or `launch({ assets: files("/srv/invoices") })` from `@pdfs/blood-pdf/files` for `file://` pages in Node.js, Deno and Bun. It returns a response with `ok()` and `status()`; after an error such as 404, `pdf()` rejects. Methods that need a running page, such as `waitForSelector()` or `screenshot()`, reject and say what to do instead. `evaluate()` takes only `document.fonts.ready`.

The options of `page.pdf()` mean the same here. [`js/mod.d.ts`](js/mod.d.ts) describes all of them. A value of the wrong kind throws a `TypeError` that names the option.

## Safety

The engine imports nothing, so a document can only use CPU time and memory. Every array access is checked. Links are kept only if they are relative or start with `http`, `https`, `mailto`, `tel`, `sms` or `ftp`. If the engine does give up on a document, `pdf()` throws, and the next call starts with a fresh instance. `test/fuzz.mjs` feeds it random and damaged documents, images and fonts.

## Building

Needs Node.js 20 or newer, Blood 0.0.19, and the compiler of [emsdk](https://github.com/emscripten-core/emsdk) 4.0.10.

```sh
npm ci
npm run build   # writes js/blood-pdf.wasm
npm test
```

## License

[MIT](LICENSE)
