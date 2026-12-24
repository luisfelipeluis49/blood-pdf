# Fonts for blood-pdf

[`@pdfs/blood-pdf`](https://www.npmjs.com/package/@pdfs/blood-pdf) sets text in the standard fonts of PDF, which only have the letters of Western Europe. This package adds Sans, Serif and Mono fonts for the rest of Latin, Greek and Cyrillic: Polish, Czech, Hungarian, Romanian, Turkish, Vietnamese, Greek, Russian, Ukrainian and others.

```sh
npm install @pdfs/blood-pdf @pdfs/blood-pdf-fonts   # or: deno add jsr:@pdfs/blood-pdf jsr:@pdfs/blood-pdf-fonts
```

```js
import { pdf } from "@pdfs/blood-pdf";
import { liberation } from "@pdfs/blood-pdf-fonts";

const bytes = await pdf("<h1>Faktura</h1><p>Zażółć gęślą jaźń", { fonts: liberation, tagged: false });
```

It needs a `@pdfs/blood-pdf` newer than 0.1.1.

A font is loaded when a document has a letter that the standard font lacks, and all text in that family and style is then set in it. A document without such letters loads nothing and gives the same PDF as before. Only the letters in use go into the PDF.

PDF/A and PDF/UA need every font in the file. With `metadata: { pdfa: true }` or `{ pdfua: true }`, all text gets these fonts, whatever its letters are. They have no ✓ or ★, which need a font of your own there, and a checked box or radio button stops with an error.

## Cloudflare Workers

Take the package from npm: the one on JSR can't tell the bundler where the files are. A Worker can't read files, so all 12 fonts become part of its script: 0.6 MB gzipped, next to 0.17 MB for blood-pdf itself. The free plan allows 3 MB. To take fewer, import single files:

```js
import sans from "@pdfs/blood-pdf-fonts/sans.bin";
import sansBold from "@pdfs/blood-pdf-fonts/sans-bold.bin";

const fonts = [
  { family: "sans-serif", data: () => sans },
  { family: "sans-serif", weight: 700, data: () => sansBold },
];
```

The files are called `sans`, `serif` and `mono`, alone or with `-bold`, `-italic` or `-bold-italic`, and take 50 KB each. The families for them are `"sans-serif"`, `"serif"` and `"monospace"`. Where a style is missing, the closest one that you gave serves.

`data` may be asynchronous. With the files among the [static assets](https://developers.cloudflare.com/workers/static-assets/) of the Worker, the script stays as small as it was:

```js
{ family: "serif", data: async () => (await env.ASSETS.fetch("https://assets/serif.bin")).arrayBuffer() }
```

## Other places

In Node.js and Bun the files are read from the package, in Deno too: with `--allow-read` for `npm:@pdfs/blood-pdf-fonts`, with `--allow-net=jsr.io` for the package on JSR. A bundler for servers has to leave the package outside, as it has to with blood-pdf, unless it understands `new URL("./sans.bin", import.meta.url)`.

## What they lack

- the currency signs ₽, ₺ and ₹
- Greek with the old accents (polytonic), phonetic signs, and the rarer letters of African languages
- scripts other than Latin, Greek and Cyrillic

`onWarning` names the letters that no font has. For those, give a font of your own with `@font-face`.

## Where they come from

They are the [Liberation Fonts](https://github.com/liberationfonts/liberation-fonts) 2.1.5, which are as wide as Arial, Times New Roman and Courier New, and so as the standard fonts of PDF. `build.py` in the repository makes them from [the official release](https://github.com/liberationfonts/liberation-fonts/releases/tag/2.1.5) (`liberation-fonts-ttf-2.1.5.tar.gz`, SHA-256 `7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0`). It leaves out hints, kerning and the letters above, and calls the result Blood PDF Sans, Serif and Mono, because the licence reserves the name Liberation for the original.

The fonts are under the [SIL Open Font License 1.1](OFL.txt), which allows their use in documents of any kind. The code is under the MIT licence.
