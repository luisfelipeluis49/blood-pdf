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

> [!WARNING]
> This is version 0.0.x and **not on npm or JSR yet**; [build it](#building) to try it. The engine is written in [Blood](https://github.com/anomalyco/blood), whose authors call it an early pre-alpha that is not for production. Look at your own documents before you rely on it.

## How it compares

With [`@pdfs/lambda-pdf`](https://github.com/luisfelipeluis49/lambda-pdf) 0.8.10, which has the same API and can do more:

| | blood-pdf | lambda-pdf | |
|---|---:|---:|---:|
| Installed package | 0.29 MB | 18.7 MB | 65 × smaller |
| What a Worker uploads, gzipped | 0.14 MB | 2.96 MB | 21 × smaller |
| Invoice, 1 page | 1.1 ms | 7 ms | 6 × faster |
| Report with tables, 12 pages | 3 ms | 41 ms | 13 × faster |
| Text, 308 pages | 23 ms | 660 ms | 28 × faster |
| One table, 313 pages | 55 ms | 900 ms | 16 × faster |

Times are the CPU time of a warm request in `workerd`, the runtime behind Cloudflare Workers, on one busy laptop. The first request of a new instance takes up to twice as long. The network of Cloudflare itself has not been tested. `node tools/bench.mjs` makes these documents and compares both packages in Node.js, `node tools/workers.mjs` does it in `workerd`.

PDFs of up to 50 pages are compressed. Longer ones only with `compress: true`, because it takes time: the 313-page table then gets 0.5 MB instead of 1.9 MB, for about 7 ms more.

## What it can do

The goal is the layout that Chromium prints. The tests compare the position of every word with Chromium's, to a pixel.

- **Layout:** blocks, inline text, floats, positioned boxes, tables with spans and repeated headers, flexbox, grid, lists, page breaks with `break-*`, `orphans` and `widows`, `@page` size and margins
- **Style:** selectors up to `:is()`, `:not()` and `:nth-child()`, variables, `calc()`, `@media`, `@supports`, `@layer`, gradients, shadows, rounded corners, opacity, transforms
- **Content:** PNG, JPEG, SVG, links, bookmarks, header and footer templates with page numbers
- **Files:** attachments, PDF/A-2 and PDF/A-3 with Factur-X and XRechnung data, encryption with AES-256. The code for these is loaded only when you use them.
- **Fonts:** the standard fonts of PDF (Helvetica, Times and Courier, for Arial, Times New Roman, Courier New and the like), and TrueType fonts as TTF or WOFF from `@font-face`

### What it can't do

- **No JavaScript.** Scripts in the document do not run.
- **No fetching by itself.** You hand over images, style sheets and fonts with `assets`, or let `net()` load them.
- **Without a font of yours, only Western European text.** Letters such as ł, я or 日 need an `@font-face` that has them. Arabic, Hebrew and the scripts of India and Southeast Asia are not supported at all, and neither are WOFF2 and OpenType fonts with PostScript outlines.
- **No tagged PDF, PDF/UA or signatures.** lambda-pdf has them.

`onWarning` tells you about everything that was left out: a missing image, a character without a glyph, an unknown property.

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

Wrangler finds the WebAssembly file by itself and no compatibility flag is needed. The free plan allows 10 ms of CPU time per request. Going by the table above that is plenty for invoices and reports of a few dozen pages, but not for 300 pages.

If your bundler does not know the `workerd` condition, hand over the engine yourself:

```js
import { init, pdf } from "@pdfs/blood-pdf/workers";
import wasm from "@pdfs/blood-pdf/blood-pdf.wasm";
init(wasm);
```

### Images, style sheets and fonts

```js
await pdf(html, {
  assets: { "logo.png": logoBytes, "style.css": css, "inter.woff": fontBytes },
});
// or load them from the web
import { net } from "@pdfs/blood-pdf/net";
await pdf(html, {
  assets: net({ allowedHosts: ["cdn.example.com"] }),
  onWarning: (w) => console.warn(w.code, w.message),
});
```

`net()` limits number, size and time of the downloads and refuses private addresses, but it can't see where a host name points. If the HTML comes from someone else, name the hosts you trust, as above: otherwise it could reach into your network. `assets` can also be a function of your own, `(url, kind) => bytes`.

### Coming from Puppeteer

```js
import puppeteer from "@pdfs/blood-pdf";

const browser = await puppeteer.launch();
const page = await browser.newPage();
await page.setContent(html);
await page.pdf({ path: "out.pdf", format: "A4", printBackground: true });
await browser.close();
```

`page.goto(url)` works too if you give `launch()` a loader: `launch({ assets: net() })`. Methods that need a running page, such as `evaluate()` or `screenshot()`, throw.

The options of `page.pdf()` mean the same here. [`js/mod.d.ts`](js/mod.d.ts) describes all of them.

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
