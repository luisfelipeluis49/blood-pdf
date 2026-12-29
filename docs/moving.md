# Moving from Puppeteer or lambda-pdf

Most code runs after you change the import and two options. The largest difference is that **scripts don't run**: a page that builds its content with JavaScript has to be finished before blood-pdf gets it. This guide shows how.

The examples run as they stand, and CI runs all but one of them again for each change to blood-pdf.

- [From Puppeteer](#from-puppeteer)
- [Files from the web or from disk](#files-from-the-web-or-from-disk)
- [Pages that scripts build](#pages-that-scripts-build): React, Vue, Svelte, a running site
- [Charts](#charts)
- [Tailwind](#tailwind)
- [Fonts](#fonts)
- [Math](#math)
- [Hyphenation](#hyphenation)
- [Forms, navigation, standards and signing](#forms-navigation-standards-and-signing)
- [What looks different](#what-looks-different)
- [From lambda-pdf](#from-lambda-pdf)
- [Where it runs](#where-it-runs): Next.js, esbuild, Deno, Cloudflare Workers

## From Puppeteer

```js
import puppeteer from "@pdfs/blood-pdf"; // was: "puppeteer"
import { net } from "@pdfs/blood-pdf/net";

const browser = await puppeteer.launch({ assets: net(), onWarning: console.warn });
const page = await browser.newPage();
await page.goto("https://example.com/invoice/42", { waitUntil: "networkidle0" });
await page.pdf({ path: "invoice.pdf", format: "A4", printBackground: true, tagged: true });
await browser.close();
```

1. **`tagged`** belongs in every call of `pdf()`. With `true`, screen readers can use the PDF. With `false` it is smaller and made faster, above all with long tables. Puppeteer's default is `true`; here there is no default, so you have to give the option.
2. **`assets`** says where pages, images, style sheets and fonts come from. Without it nothing is loaded.
3. **`onWarning`** tells you about most of what was left out. Look at it while you move. It says nothing about scripts, `<canvas>`, or style sheets when there is no `assets`.
4. **`launch()`** needs no arguments of Puppeteer's. `args`, `headless` and `executablePath` have no effect.

The result is a `Uint8Array`, as in current versions of Puppeteer. Code that expects a `Buffer` needs `Buffer.from(bytes)`, for example before `toString("base64")` on AWS Lambda.

There is no browser process, so you can open and close as often as you like.

| Call | Here |
|---|---|
| `setContent()`, `goto()`, `reload()`, `addStyleTag()`, `emulateMediaType()`, `content()`, `title()`, `pdf()`, `createPDFStream()` | work; `goto()` needs `assets` |
| `setExtraHTTPHeaders()`, `setCookie()`, `setUserAgent()`, `authenticate()` | work with `net()` |
| `waitForNetworkIdle()`, `waitForNavigation()`, `waitForTimeout()`, `evaluate(() => document.fonts.ready)` | return at once, because there is nothing to wait for |
| `page.on()`, `browser.on()` | never call the function |
| `setRequestInterception()` | is refused; [a function for `assets`](#files-from-the-web-or-from-disk) decides what is loaded |
| `waitForSelector()`, `waitForFunction()`, other code in `evaluate()`, `$eval()`, `click()`, `addScriptTag()` | are refused; [finish the HTML first](#pages-that-scripts-build) |
| `screenshot()` | is refused, and there is no replacement |

If you used `evaluate()` to change the page, change the HTML instead: give the text to `setContent()` after you have replaced what you need. If a page can't do without a browser, keep Puppeteer for that page.

## Files from the web or from disk

**`net()`** loads from the web. It refuses `localhost` and private addresses, unless you name the hosts it may use. Then it uses no others:

```js
import { pdf } from "@pdfs/blood-pdf";
import { net } from "@pdfs/blood-pdf/net";

const html = `<link rel="stylesheet" href="style.css"><h1>Invoice 42</h1><img src="logo.png">`;
const assets = net({
  base: "http://localhost:3000/", // what "logo.png" is relative to
  allowedHosts: ["localhost", "cdn.example.com"],
  headers: { Authorization: "Bearer 123" },
});
const bytes = await pdf(html, { assets, tagged: true });
```

`Authorization` and `Cookie` are sent only to the origin of the page. HTML that you hand over with `pdf()` or `setContent()` has no origin, so give `base` or `allowedHosts` too, or these headers are left out. `allowedHosts` accepts trailing dots and `*.` wildcards. `net()` also takes `retries`, `retryDelay`, `signal`, `accept`, `checkHost` and `resolve` (for SSRF checks on resolved IPs).

**`files(directory)`** loads `file://` pages, and what they use, in Node.js, Deno and Bun. It reads nothing outside the directory, and also takes `followSymlinks: false`, `signal`, `allowExtensions` and `allowMime`:

<!-- first: fs.mkdirSync("invoices"); fs.writeFileSync("invoices/style.css", "h1 { color: navy }"); fs.writeFileSync("invoices/42.html", "<link rel=stylesheet href=style.css><h1>Invoice 42</h1>"); -->
```js
import puppeteer from "@pdfs/blood-pdf";
import { files } from "@pdfs/blood-pdf/files";

const directory = new URL("invoices/", import.meta.url);
const browser = await puppeteer.launch({ assets: files(directory) });
const page = await browser.newPage();
await page.goto(new URL("42.html", directory));
await page.pdf({ path: "42.pdf", tagged: true });
```

**A function of your own** takes the place of `setRequestInterception()`. This one leaves out images from other hosts, and reads what isn't on the web from a directory:

<!-- first: fs.mkdirSync("public"); fs.writeFileSync("public/logo.png", png); -->
```js
import { pdf } from "@pdfs/blood-pdf";
import { files } from "@pdfs/blood-pdf/files";
import { net } from "@pdfs/blood-pdf/net";

const web = net();
const local = files("public");
const assets = (url, kind, request) => {
  if (!/^https?:/.test(url)) return local(url, kind, request);
  if (kind === "image" && new URL(url).host !== "cdn.example.com") return null;
  return web(url, kind, request);
};
const html = `<h1>Invoice 42</h1><img src="logo.png"><img src="https://cdn.example.com/photo.png">`;
const bytes = await pdf(html, { assets, tagged: true });
```

Always pass on `request`: the limits and the credentials depend on it.

## Pages that scripts build

### Your site already renders on the server

Next.js, Nuxt, SvelteKit and others send finished HTML, so `goto()` with `net({ allowedHosts: ["localhost"] })` is enough. We tried this with Next.js 16, also for components with `"use client"`.

**Missing: what arrives late.** The content of a `<Suspense>` that is still loading comes at the end of the page, and a script moves it into place. The PDF then shows the fallback ("Loading"). Load the data for such a page before you render it.

If the server sends an empty `<div id="root">`, the page is built in the browser. Use one of these:

### React

```js
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { pdf } from "@pdfs/blood-pdf";

function Invoice({ number, items }) {
  return createElement("main", null,
    createElement("h1", null, "Invoice ", number),
    createElement("ul", null, items.map((item) => createElement("li", { key: item }, item))));
}

const body = renderToStaticMarkup(createElement(Invoice, { number: 42, items: ["Paper", "Ink"] }));
const css = "h1 { color: navy }";
const bytes = await pdf(`<!doctype html><style>${css}</style>${body}`, { tagged: true });
```

With JSX you write `<Invoice number={42} … />` as usual. Effects (`useEffect`) don't run, so load the data first and pass it in.

### Vue

```js
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { pdf } from "@pdfs/blood-pdf";

const Invoice = {
  props: ["number", "items"],
  template: `<h1>Invoice {{ number }}</h1><ul><li v-for="item in items">{{ item }}</li></ul>`,
};

const body = await renderToString(createSSRApp(Invoice, { number: 42, items: ["Paper", "Ink"] }));
const css = "h1 { color: navy }";
const bytes = await pdf(`<!doctype html><style>${css}</style>${body}`, { tagged: true });
```

### Svelte

```js
import { writeFile } from "node:fs/promises";
import { compile } from "svelte/compiler";
import { render } from "svelte/server";
import { pdf } from "@pdfs/blood-pdf";

const source = `
  <script>let { number, items } = $props();</script>
  <h1>Invoice {number}</h1>
  <ul>{#each items as item}<li>{item}</li>{/each}</ul>
  <style>h1 { color: navy }</style>`;

// Your bundler does this part for .svelte files.
const { js } = compile(source, { generate: "server", css: "injected" });
await writeFile("Invoice.js", js.code);
const { default: Invoice } = await import(new URL("Invoice.js", import.meta.url));

const { head, body } = render(Invoice, { props: { number: 42, items: ["Paper", "Ink"] } });
const bytes = await pdf(`<!doctype html><head>${head}</head><body>${body}</body>`, { tagged: true });
```

Without `css: "injected"` in the options of the compiler, the styles are not in `head`.

**In all three, only the CSS in the string counts.** What your bundler writes to `.css` files has to go into a `<style>`, or into a `<link>` that `assets` can load.

For a small document, a template string is enough. Escape what people typed (`&`, `<`, `"`), or they can write HTML into your PDF.

## Charts

Let the library make an SVG on the server and put it into the page. It stays sharp in print.

| Library | |
|---|---|
| Apache ECharts | works, example below; shadows are left out |
| D3 | works with a DOM such as `linkedom`, example below |
| Vega | works: `await new vega.View(vega.parse(spec), { renderer: "none" }).toSVG()`. Vega-Lite too, after its `compile(spec).spec` |
| Chart.js | draws on a canvas only. With `@napi-rs/canvas` you can put `canvas.toDataURL()` into an `<img>`; make the canvas twice as large as the image |
| Recharts 3 | doesn't work: `renderToStaticMarkup()` leaves the chart empty |

**The CSS of the page also styles the shapes in an inline `<svg>`**: classes, `var()` and `currentColor` work as in a browser. An SVG file in an `<img>` or a background sees only its own styles. SVG filters and `foreignObject` are left out, with a warning.

### ECharts

```js
import * as echarts from "echarts";
import { pdf } from "@pdfs/blood-pdf";

const chart = echarts.init(null, null, { renderer: "svg", ssr: true, width: 600, height: 300 });
chart.setOption({
  xAxis: { data: ["Mon", "Tue", "Wed", "Thu", "Fri"] },
  yAxis: {},
  series: [{ type: "bar", data: [120, 200, 150, 80, 70] }],
});
const svg = chart.renderToSVGString();
chart.dispose();

const bytes = await pdf(`<!doctype html><h1>Visitors</h1>${svg}`, { tagged: true });
```

Without `dispose()` your program doesn't end.

### D3

```js
import * as d3 from "d3";
import { parseHTML } from "linkedom";
import { pdf } from "@pdfs/blood-pdf";

const data = [12, 31, 22, 17, 25];
const { document } = parseHTML("<!doctype html><html><body><h1>Visitors</h1></body></html>");
const svg = d3.select(document.body).append("svg").attr("width", 500).attr("height", 220);
const x = d3.scaleBand().domain(d3.range(data.length)).range([30, 490]).padding(0.2);
const y = d3.scaleLinear().domain([0, d3.max(data)]).nice().range([190, 10]);

svg.append("g").attr("fill", "teal").selectAll("rect").data(data).join("rect")
  .attr("x", (d, i) => x(i)).attr("width", x.bandwidth())
  .attr("y", (d) => y(d)).attr("height", (d) => y(0) - y(d));
svg.append("g").attr("transform", "translate(0,190)").call(d3.axisBottom(x));
svg.append("g").attr("transform", "translate(30,0)").call(d3.axisLeft(y));

const bytes = await pdf(document.toString(), { tagged: true });
```

## Tailwind

The script from the CDN can't work. Build the CSS and put it into the page. `app.css` holds `@import "tailwindcss";`:

```sh
npx @tailwindcss/cli -i app.css -o built.css
```

<!-- first: fs.writeFileSync("app.css", '@import "tailwindcss";'); sh("npx @tailwindcss/cli -i app.css -o built.css"); -->
```js
import { readFile } from "node:fs/promises";
import { pdf } from "@pdfs/blood-pdf";

const css = await readFile("built.css", "utf8");
const body = `
  <main class="mx-auto max-w-md p-8">
    <h1 class="text-3xl font-bold text-sky-700">Invoice 42</h1>
    <div class="mt-4 grid grid-cols-2 gap-4">
      <div class="rounded-lg bg-slate-100 p-4">Paper</div>
      <div class="rounded-lg bg-sky-600 p-4 text-white">Ink</div>
    </div>
  </main>`;
const bytes = await pdf(`<!doctype html><style>${css}</style>${body}`, { printBackground: true, tagged: true });
```

- Backgrounds need `printBackground: true`, as in Puppeteer.
- `fill-*` and `stroke-*` work on inline SVG icons.
- `hidden print:block` and `print:hidden` work.

## Fonts

Fonts of the operating system are not used. `font-family: Inter, sans-serif` becomes Helvetica, without a warning, unless you bring Inter. There are four ways:

- **Google Fonts:** keep the `<link rel="stylesheet" href="https://fonts.googleapis.com/…">` and give `assets: net()`. This also works for Japanese, for example. But don't give `setUserAgent()` the name of a browser: Google then splits a Japanese font into more than 100 files, `net()` stops at 50, and you get `???`. If you need it, use `net({ maxAssets: 200 })`. `@import` in CSS doesn't work.
- **A font file:** `@font-face { font-family: Inter; src: url(inter.woff2) }`, with the file in `assets`. Both variable fonts (`font-weight`, optical sizing and `font-variation-settings`) and multiple static weights (400, 500, 600, 700, …) work, as does `unicode-range`.
- **Other letters without choosing a font:** the standard fonts of PDF only have the letters of Western Europe. [`@pdfs/blood-pdf-fonts`](https://www.npmjs.com/package/@pdfs/blood-pdf-fonts) adds Polish, Czech, Greek, Russian and others:

  ```js
  import { pdf } from "@pdfs/blood-pdf";
  import { liberation } from "@pdfs/blood-pdf-fonts";

  const bytes = await pdf("<h1>Faktura</h1><p>Zażółć gęślą jaźń", { fonts: liberation, tagged: true });
  ```

- **Emoji:** bring a font with them, and name it behind the others. Only the emoji in use get into the PDF. The package [`twemoji-colr-font`](https://www.npmjs.com/package/twemoji-colr-font) has one of 0.5 MB:

  ```js
  import { readFile } from "node:fs/promises";
  import { pdf } from "@pdfs/blood-pdf";

  const emoji = await readFile(new URL(import.meta.resolve("twemoji-colr-font/twemoji.woff2")));
  const bytes = await pdf(`<style>
    @font-face { font-family: Emoji; src: url(emoji.woff2) }
    body { font-family: Arial, Emoji }
  </style>
  <p>Paid ✅ Thank you 🎉`, { assets: { "emoji.woff2": emoji }, tagged: true });
  ```

  Noto Color Emoji works as well, from [`@fontsource/noto-color-emoji`](https://www.npmjs.com/package/@fontsource/noto-color-emoji) with 2 MB, or as Linux distributions install it, in `NotoColorEmoji.ttf`. That file has 10 MB, and pictures where the other one has drawings, which stay sharp in every size.

Chinese, Japanese, Korean, Hebrew, Arabic/Persian/Urdu in Naskh fonts, the last two with vowel marks, and Thai/Lao work with a font of yours. Other scripts need one more file.

### Hindi, Bengali, Tamil, Khmer, Burmese and others

Their letters change places and grow together, which takes a shaper. blood-pdf asks [HarfBuzz](https://github.com/harfbuzz/harfbuzzjs), the one that browsers use, if you give it: 444 KB more, or 180 KB compressed, only for those who need it. [`@pdfs/blood-pdf-harfbuzz`](https://www.npmjs.com/package/@pdfs/blood-pdf-harfbuzz) wraps `harfbuzzjs/dist/harfbuzz.wasm` so it works with one import in Node.js, Deno, Bun, browsers and Cloudflare Workers:

```js
import { readFile } from "node:fs/promises";
import { pdf } from "@pdfs/blood-pdf";
import { harfbuzz } from "@pdfs/blood-pdf-harfbuzz";

const hindi = await readFile(new URL(import.meta.resolve("@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff2")));
const bytes = await pdf(`<html lang="hi"><style>
  @font-face { font-family: Hindi; src: url(hindi.woff2) }
  body { font-family: Hindi }
</style>
<p>सभी मनुष्यों को गौरव और अधिकारों के मामले में स्वतन्त्रता प्राप्त है।`, { harfbuzz, assets: { "hindi.woff2": hindi }, tagged: true });
```

If you host `harfbuzz.wasm` yourself, `load(source)` from `@pdfs/blood-pdf-harfbuzz` accepts a URL, raw bytes or a `WebAssembly.Module`, and `options.harfbuzz` also takes `harfbuzzjs/dist/harfbuzz.wasm` directly. With it these work: the scripts of India and Sri Lanka, Tibetan, Khmer, Burmese, Javanese, Balinese, and Urdu in Nastaliq fonts. `font-feature-settings` and all axes of variable fonts reach it as well. Without it there is a warning, `missing_glyph`.

## Math

[`@pdfs/blood-pdf-math`](https://www.npmjs.com/package/@pdfs/blood-pdf-math) converts inline and display `<math>` (MathML Core) into HTML+CSS and inline SVG in pure JavaScript, with zero WebAssembly cost in the core engine:

```js
import { pdf } from "@pdfs/blood-pdf";
import { math } from "@pdfs/blood-pdf-math";

const html = `<p>Quadratic formula:</p>
  <math display="block">
    <mi>x</mi><mo>=</mo>
    <mfrac>
      <mrow><mo>-</mo><mi>b</mi><mo>±</mo><msqrt><msup><mi>b</mi><mn>2</mn></msup><mo>-</mo><mn>4</mn><mi>a</mi><mi>c</mi></msqrt></mrow>
      <mrow><mn>2</mn><mi>a</mi></mrow>
    </mfrac>
  </math>`;
const bytes = await pdf(math(html), { tagged: true });
```

It also exports `renderMathML()` for single fragments and `MATH_CSS` / `mathStyles()` when you inject the stylesheet yourself (`{ injectStyle: false }`). Pass `{ unicodeMathVariant: false }` if you don't load a math font for Unicode Mathematical Alphanumeric Symbols.

## Hyphenation

`hyphens: auto` needs patterns for each language, which stay outside the engine. The package [`@pdfs/blood-pdf-hyphens`](https://www.npmjs.com/package/@pdfs/blood-pdf-hyphens) has them for 45 languages, and words break where Chromium breaks them:

```js
import { pdf } from "@pdfs/blood-pdf";
import { hyphenate } from "@pdfs/blood-pdf-hyphens";

const html = `<!doctype html><html lang="de"><style>
  body { columns: 2; hyphens: auto; font: 12px Arial; }
</style><p>Donaudampfschifffahrtsgesellschaftskapitän und Silbentrennung in zwei Spalten.</p>`;
const bytes = await pdf(html, { hyphenate, tagged: true });
```

It loads the patterns of a language with its first word. On Cloudflare Workers, name the languages you need, so that only they become part of your Worker:

```js
import { pdf } from "@pdfs/blood-pdf";
import { hyphenateWith } from "@pdfs/blood-pdf-hyphens";
import de from "@pdfs/blood-pdf-hyphens/de";
import en from "@pdfs/blood-pdf-hyphens/en-us";

const html = `<html lang="en"><p style="hyphens: auto; width: 80px">Automatic hyphenation`;
const bytes = await pdf(html, { hyphenate: hyphenateWith(de, en), tagged: true });
```

For other languages, `hyphenate` takes any function that splits a word for its `lang`, either as syllables (`["Sil", "ben", "tren", "nung"]`) or with soft hyphens in place. [`hyphen`](https://www.npmjs.com/package/hyphen) has Russian, Swedish, Czech and more:

```js
import sv from "hyphen/sv/index.js";
import { pdf } from "@pdfs/blood-pdf";
import { hyphenate } from "@pdfs/blood-pdf-hyphens";

const html = `<html lang="sv"><p style="hyphens: auto; width: 80px">Automatisk avstavning`;
const bytes = await pdf(html, {
  hyphenate: (word, lang) => (lang.startsWith("sv") ? sv.hyphenateSync(word) : hyphenate(word, lang)),
  tagged: true,
});
```

Without `hyphenate`, `hyphens: auto` warns and words break only at soft hyphens (`&shy;`).

## Forms, navigation, standards and signing

These options run in the lazy-loaded post-processor (`js/post.js`) or engine wrapper (`js/engine.js`) — see [`js/mod.d.ts`](../js/mod.d.ts) for every field:

| Option | What it does |
|---|---|
| `interactiveForms: true` | Exports rendered HTML form controls as fillable `/AcroForm` `/Widget` fields |
| `pageLabels`, `dests`, `openAction`, `viewerPreferences`, `outline` | Sets `/PageLabels`, named destinations, initial view, viewer preferences and custom bookmark trees |
| `target`, `baseUrl`, `signal` | Matches CSS `:target`, resolves relative assets without `goto()`, and aborts renders via `AbortSignal` |
| `pdfVersion` | Sets the PDF header version (`"1.4"`, `"1.7"` or `"2.0"`; automatic for PDF/A-4 and PDF/UA-2) |
| `metadata.pdfa` | Supports `"1a"`, `"1b"`, `"2a"`, `"2b"`, `"2u"`, `"3a"`, `"3b"`, `"3u"`, `"4"`, `"4e"` and `"4f"` (`true` is `"2b"`, or `"3b"` with attachments) |
| `metadata.pdfua` | `1` / `true` for PDF/UA-1, `2` for PDF/UA-2 (PDF 2.0, requires `tagged: true`) |
| `sign` | Callback or options object with `digest` (`"SHA-256"`, `"SHA-384"`, `"SHA-512"`), `visible` appearance, `certify` (DocMDP `1`/`2`/`3`), LTV `dss`, and `incremental` multi-signing |
| `objectStreams` | Re-emits object and cross-reference streams (not for PDF/A-1) |
| `outputIntent`, `iccProfile` | Custom ICC OutputIntent profile (overrides the default piecewise sRGB TRC profile) |

## What looks different

- **CSS:** [some is left out](../README.md#what-it-cant-do), such as `backdrop-filter`.
- **Images:** WebP needs [`@pdfs/blood-pdf-webp`](https://www.npmjs.com/package/@pdfs/blood-pdf-webp) and AVIF [`@pdfs/blood-pdf-avif`](https://www.npmjs.com/package/@pdfs/blood-pdf-avif); for both, write `assets: avif(webp(net()))`. Of a GIF you get the first picture.
- **Size of the file:** PDFs of more than 50 pages are compressed only with `compress: true`, because it takes time. JPEG photos go in as they are; [`@pdfs/blood-pdf-photos`](https://www.npmjs.com/package/@pdfs/blood-pdf-photos) makes them smaller.

[The roadmap](../ROADMAP.md) says what is planned.

## From lambda-pdf

The functions and most options have the same names. Change the import, and then these:

| lambda-pdf | blood-pdf |
|---|---|
| loads images, style sheets and `goto()` pages by itself | loads nothing without `assets: net()` or `assets: files(directory)`, see [above](#files-from-the-web-or-from-disk) |
| `tagged` is `true` by default | give `tagged: true` or `false` in every call |
| `security: { allowFileAccess: true }` | `assets: files(directory)`; the other options of `security` work as before, together with `net()` |
| `init(wasm)` with `@pdfs/lambda-pdf/workers` | import `@pdfs/blood-pdf`; Wrangler finds the wasm by itself |
| `imageQuality`, `maxImageDpi` | `maxImageDpi` downsamples PNG and GIF images; `imageQuality` and JPEG resizing stay in `assets` |
| `maxMemoryBytes`, `PDFMemoryLimitError` | supported (default unlimited, `96 MiB` on Cloudflare Workers, `null` disables) |
| `registerNativeRenderer()`, `hasNativeRenderer()` | not there, so importing them fails |
| `unicodeRanges` in `addFont()` | use `unicode-range` in `@font-face` |
| warning `table_overflow` | not there |

Options that aren't there give the warning `unsupported_option` and nothing else happens.

**Lines may break in other places.** `sans-serif` is Open Sans in lambda-pdf, and here Helvetica, which is narrower. To keep Open Sans, bring it as a font.

**Stay with lambda-pdf** if you need JPEG recompression in the engine, or Indic text and Nastaliq without a [second file](#hindi-bengali-tamil-khmer-burmese-and-others).

## Where it runs

**Node.js:** the packages consist of ES modules. `require()` of them works from Node.js 22.12 on; before that, use `await import("@pdfs/blood-pdf")`.

**Bundlers for servers** have to leave the packages outside, or their `.wasm` and `.bin` files get lost. Name all that you use:

- Next.js with webpack: `serverExternalPackages: ["@pdfs/blood-pdf", "@pdfs/blood-pdf-fonts", "@pdfs/blood-pdf-webp", "@pdfs/blood-pdf-harfbuzz"]` in the configuration. If the fonts are missing there, `ł` prints as `l`.
- esbuild: `--external:@pdfs/blood-pdf`, and the same for the others (`@pdfs/blood-pdf-math` is pure JavaScript and needs no external flag).
- Next.js with Turbopack, and Vite, need nothing.

**Deno:** the engine is loaded with `--allow-read` for `npm:@pdfs/blood-pdf`, and with `--allow-net=jsr.io` for `jsr:@pdfs/blood-pdf`.

**Cloudflare Workers:** take the package from npm. It needs no compatibility flag. If your bundler doesn't know the condition `workerd`, hand over the engine yourself:

<!-- not run: only bundlers for Workers import a .wasm file as a module; test/package.test.mjs runs this entry point in workerd -->
```js
import { init, pdf } from "@pdfs/blood-pdf/workers";
import wasm from "@pdfs/blood-pdf/blood-pdf.wasm";

init(wasm);
```

The package on JSR can't tell the bundler where the `.wasm` file is. There, do the same with `import wasm from "./node_modules/@pdfs/blood-pdf/js/blood-pdf.wasm"`.
