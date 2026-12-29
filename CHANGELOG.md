# Changelog

The GitHub releases carry the same text.

## 0.2.15 (2026-12-29)

A broad release covering CSS, HTML5, fonts and Unicode, grid/table/column layout, paged media, vertical CJK and `<ruby>`, editorial typography, wide-gamut and CMYK colour, SVG, interactive forms, PDF/A-1 to 4, PDF/UA-2, digital signatures, and `net()`/`files()`. On the [46 real pages](https://github.com/luisfelipeluis49/blood-pdf/blob/main/docs/pages.md), 98.1 % of words and 29 of 46 pages agree with Chromium.

**New**
- **CSS and HTML5:** `min()`, `max()`, `clamp()` and CSS Values 4 math functions (`round`, `mod`, `rem`, `abs`, `sign`, trig, `pow`, `sqrt`, `hypot`, `log`, `exp`); `calc()` division of matching units; units `ic`, `cap`, `rlh`, `rex`, `rch`, `ric`, `rcap`, `vi`, `vb`, `svi`/`lvi`/`dvi`, `svb`/`lvb`/`dvb`, `grad` and font-metric `ex`/`ch`/`lh`; `light-dark()`; `@container` height/block-size/orientation/aspect-ratio/`style()` queries and `cqh`; `@property` syntax validation and `inherits: false`; `@scope` donut scoping and `:scope`; `:nth-child()`/`:nth-last-child(An+B of <selector>)`, `:dir()`, `:lang()`, `:open`, `:popover-open`, static form pseudo-classes and `:target` (with `target` option and `#fragment` from `baseUrl` or `page.goto()`); CSS nesting >= 16 levels; `<picture>`/`<source>`; `<iframe srcdoc>` (depth <= 4, isolated CSS); `<meter>`/`<progress>` with `appearance: none` and `::-webkit-*` pseudos; all 2,125 HTML5 named entities; `field-sizing: content`; `tab-size: <length>`; styled chrome for `<input type=range|color|file|date|time|month|week|number|search|image>`.
- **Fonts and Unicode:** 14-arg UTF-32 `bp_shape` ABI passing explicit direction and BCP-47 `lang`; OpenType `locl` for 17 BCP-47 tags and `font-language-override`; `font-variant-east-asian`, `font-variant-position` and extended `font-variant-caps`; Arabic Extended-B (`0870-089F`) native shaping; CFF Nastaliq base offsets; locale-sensitive `text-transform` (`tr`/`az`, Greek final `Σ`, `de` `ß`, Armenian, Georgian Mtavruli); `cmap` format 14 variation sequences; `sbix` PNG emoji strikes; `CBLC`/`CBDT` formats 2–5 and imageFormats 17–19; legacy `kern` format 0 alongside `GPOS`; `avar` v2, `MVAR` and `VVAR`; expanded glyph ROOM (> 6,724 CJK glyphs) and TTC collections (> 64 faces, plus WOFF2 `ttcf`); NFC pre-composition and native `GPOS` mark positioning; Unicode BiDi isolates/brackets (UAX #9, depth > 16, > 4,095 chars), CJK kinsoku and `line-break` (UAX #14), grapheme clusters (UAX #29), and Hangul Jamo composition.
- **Grid, flex, tables and columns:** named grid lines, `minmax(min-content/max-content, ...)`, `repeat(auto-fit/auto-fill)` on rows and collapsing empty tracks, rectangular `grid-template-areas` validation, spanning-item `fr` intrinsic minimums, and `subgrid`; `aspect-ratio` (`auto <ratio>`, width-from-height, replaced elements), `flex-basis: content`, percentage `row-gap` in flex columns, and `align-items`/`align-self: last baseline`; table `empty-cells: hide`, `min-height`/`max-height`, multiple `<caption>` elements, `rowspan` up to 4,096, `visibility: collapse`, row/row-group visual effects, and two-tone collapsed 3D borders; `column-fill: auto`, nested `column-span: all`, cross-column clip/transform preservation, `box-decoration-break: clone` in columns and tables, and double/3D `column-rule-style`.
- **Paged media, CJK and `<ruby>`:** `break-before`/`break-after: left|right|recto|verso` (RTL-aware), `@page :blank`, `@page { page-orientation }` (`/Rotate 270/90`), `break-before`/`after: avoid` across table/flex/grid rows and flex columns, named pages inside table cells, definite-height tables, grid/flex items and wrapping flex columns, `position: sticky` clamping and continuation headers, two-pass `target-counter()`/`target-counters()`/`target-text()`, `leader()`, `position: running()`/`element()`, `float: footnote` with `@footnote`/`::footnote-call`/`::footnote-marker`, upright `vertical-rl`/`vertical-lr` (including Mongolian), `text-orientation`, `text-combine-upright`, and `<ruby>`/`<rt>`/`<rp>`/`<rb>`/`<rtc>` with `ruby-position: over|under`.
- **Editorial typography, colour and prepress:** `text-underline-position: under`, `text-decoration-skip-ink: none`, `text-decoration-style: wavy`, `text-wrap: pretty`, `text-indent: hanging|each-line`, `text-emphasis`, `hanging-punctuation`, `text-box-trim`/`text-box-edge`/`text-box`, `initial-letter`, `font-size-adjust`, `margin-trim`, `zoom`, `shape-outside`/`shape-margin`, `@counter-style`, `list-style-image`, 11 international `list-style-type` counters, and writing-mode-aware logical properties; `color()`, `color-mix()` interpolation spaces and hue methods, relative colour syntax with `calc()`, `device-cmyk()`, `-blood-overprint`, `-blood-spot` (`/Separation`), `@page { bleed; marks }`, `image-rendering: pixelated|crisp-edges`, `background-blend-mode`, `isolation: isolate`, `mask-image: url(#svg-mask)` with `mask-mode`/`mask-composite`, 9-slice `border-image`, and `clip-path: shape()`.
- **SVG and painting:** SVG `<a>` links (including tagged PDFs), `<switch>` (`systemLanguage`, `requiredExtensions`), external `<use href="other.svg#id">` (depth <= 4), `<image>` asset resolution in inline and external SVGs (depth <= 4, > 256 images), `stroke-miterlimit`, `mask-type: alpha`, `maskUnits`/`maskContentUnits`, `pattern` `viewBox`/`patternContentUnits`, nested `overflow: visible`, `text`/`tspan` position lists, `rotate`, `textLength`/`lengthAdjust` and `text-decoration`, `<textPath>` run shaping, document-loaded `@font-face` / `fonts` inside external SVGs, Type 6 Coons patch conic gradients, `box-decoration-break: slice` shadow clipping, ICC profile pass-through for PNG `iCCP` and multi-chunk JPEG `APP2`, `filter: blur()` for raster images, and SVG color-matrix filters on SVG fills/strokes and CMYK.
- **PDF standards, signatures, navigation and forms (lazy-loaded in `js/post.js`):** `metadata.pdfa` `"1a"`, `"1b"`, `"2a"`, `"2b"`, `"2u"`, `"3a"`, `"3b"`, `"3u"`, `"4"`, `"4e"`, `"4f"` (with `/CIDSet` for PDF/A-1, trailer `/Info` rules for PDF/A-4, and full-XML case-insensitive Factur-X scanning); `metadata.pdfua: 2` (PDF 2.0 namespace, Table 5 normalization, `/Dest` -> `/SD`, expanded semantic roles and `/RoleMap`, tooltip `/AP` and `<Annot>` wrappers); `pdfVersion` / `metadata.version`; `outputIntent` / `iccProfile` and piecewise sRGB TRC default profile; XMP `modDate`, `lang`, `producer` and `custom` properties; `encryption.encryptMetadata: false` and `formFilling`/`assembling` permissions; `objectStreams` (ObjStm/XRef reading and writing); `sign` options object with SHA-384/512, visible appearance, `certify` (DocMDP), LTV `/DSS` and `incremental` multi-signing; `pageLabels`, `dests`, `openAction`, `viewerPreferences` and custom `outline`; `interactiveForms: true` and `addAcroForm()` widgets. PDF/A-2b/3b/2u/2a/3a/4 and PDF/UA-1/2 pass veraPDF 1.30.4 (`221/221`, 0 engine errors); PDF/A-1b has 0 `/CIDSet` errors (`211/221`, 10 transparency cases).
- **Engine, `net()` and `files()`:** `baseUrl`, `signal` (`AbortSignal`), real `timeout` enforcement, `transformDataUrl`, `emulateTimezone()`, reproducible `metadata.creationDate: null`, per-script `Intl.Segmenter` caches (`th`/`lo`/`km`/`my`), lazy font probe covering `U+0100–017F`, `Uint8Array` HTML and header/footer templates, `goto()` `data:text/html` base64 whitespace/charset decoding; `net()` trailing-dot and `*.` wildcard `allowedHosts`, `retries`/`retryDelay`, `signal`, `accept`, `checkHost` and `resolve` SSRF hooks, and `Cookie` merging; `files()` `followSymlinks: false`, `signal`, `allowExtensions` and `allowMime`.

**Changed**
- Internal property IDs widened to `u16` with anonymous table wrappers moved above `256` and a sparse `Extra` style side-table.
- `package.json` aligns `exports["./engine"]` and sets `engines.node >= 20` across the root and all 7 companion packages.

**Fixed**
- JPEG `APP14` transform inversion (only Adobe CMYK/YCCK), rejection of lossless/arithmetic/differential `SOF` markers, and strict `Exif\0\0`/TIFF/`SHORT[1]` orientation validation.
- PNG 16-bit `tRNS` comparison and GIF 20,000 px frame-expanded dimension cap.
- UTF-8 percent-encoding of non-ASCII link URIs, `raw_end` closing-tag boundary check, `xml:lang` fallback alongside `lang` (including Catalog `/Lang`), `has_cq` token boundaries and `url()`/string skipping, `supports_decl` checks, `display: contents` flattening, `<select>` unclosed `<optgroup>`/`<hr>`, `<fieldset disabled>` first-`<legend>` exemption, `<details>` first-`<summary>` marker, `<dl>`/`<dd>` vertical/RTL UA margins, `<textarea wrap="off">`, `@page` forwarding of `direction` and `--*` to margin boxes, `::first-line` keeping `pageNumber` live, physical `@top`/`@bottom` left/right order in RTL, and live multi-digit `pageNumber` in `<bdo dir="rtl">`.
- SVG width/height and `transform-origin` CSS units, `<clipPath>` `clip-rule` parsing, and `<marker>` `viewBox`/`preserveAspectRatio` clipping.
- Tagged tooltip annotations emit `/AP << /N ... >>` and wrap in `<Annot>` with `/Alt` and `OBJR`.
- `light-dark()` rejects 3+ arguments in both light and dark modes; `grid-template-areas` rejects non-rectangular definitions; `overflow`/`clip`/`transform` safety caps and `@inline(never)` keep deep nesting under the 1 MB shadow stack.

**Size**
- `js/blood-pdf.wasm`: 402,257 -> 585,385 bytes (+183,128 bytes raw); 223,848 -> 323,563 bytes (+99,715 bytes with `gzip -9`).
- Package unpacked: 488,302 -> 737,982 bytes (+249,680 bytes; 0.74 MB installed, 0.34 MB gzipped for Workers), mostly from the new CSS, font, layout, paged-media and SVG features; `js/post.js` (54,957 B minified, 21,399 B `gzip -9`), `js/net.js` (5,404 B) and `js/files.js` (1,778 B) are loaded only when used.

## WebP 0.1.1 (2026-12-29)

- Parses EXIF orientation 1–8 and rotates/flips decoded pixels.
- Embeds `ICCP` chunks as PNG `iCCP` with CRC32 and compresses transparent IDAT via deflate (`CompressionStream` with `node:zlib` fallback).
- Propagates `Accept: image/webp` without mutating `request` or breaking inner loader `WeakMap` identity, and keeps per-render pixel budgets across cloned requests via `Symbol.for("blood-pdf.renderBudget")`.
- Sets `engines.node >= 20`.

## Photos 0.1.1 (2026-12-29)

- Always preserves single and multi-chunk `APP2` `ICC_PROFILE` segments.
- Adds opt-in `keepMetadata` (EXIF, XMP, IPTC and comments without duplicating orientation) and `maxImageDpi` (7.5 in default printable width; combines with `maxWidth`).
- Uses `Symbol.for("blood-pdf.renderBudget")` for resilient per-render pixel budgets and sets `engines.node >= 20`.

## AVIF 0.1.2 (2026-12-29)

- Exports `reset()` and reuses one dav1d instance across tiles and images (with `trc` and chroma bounds guards).
- Parses `colr` `prof`/`rICC` into PNG `iCCP` with CRC32, converts `nclx` Display P3/BT.2020 to sRGB, and tone-maps PQ/HLG HDR to SDR sRGB.
- Fixes centered and offset `clap` clean-aperture cropping, deflates transparent IDAT, propagates `Accept: image/avif`, uses `Symbol.for("blood-pdf.renderBudget")`, and sets `engines.node >= 20`.

## Hyphens 0.1.1 (2026-12-29)

- Maps `de-CH` to `de-ch-1901` and stops falling back from `mn-Mong` to Cyrillic `mn` or `el-polyton` to monotonic `el`.
- Remaps UTF-16 break offsets when `.toLowerCase()` changes length (for example `İ` -> `i\u0307`).
- Reconciles the README count (45 languages across 48 pattern files), documents the `tex-hyphen` licence audit, and sets `engines.node >= 20`.

## Fonts 0.1.1 (2026-12-29)

- Adds `workerd.js` and `bin.d.ts` to `jsr.json` `publish.include`.
- Documents exact Liberation 2.1.5 glyph and GPOS coverage and `.bin` sizes (935 KB total). The `.bin` files themselves are unchanged.
- Sets `engines.node >= 20`.

## HarfBuzz 0.1.0 (2026-12-29)

The first release of `@pdfs/blood-pdf-harfbuzz`, wrapping `harfbuzzjs/dist/harfbuzz.wasm` (444 KB, ~180 KB compressed) so complex scripts work with one import in Cloudflare Workers, Node.js, Deno, Bun and browsers.

```js
import { pdf } from "@pdfs/blood-pdf";
import { harfbuzz } from "@pdfs/blood-pdf-harfbuzz";

await pdf(html, { harfbuzz, tagged: true });
```

Also exports `load(source)` for custom URLs, bytes or modules, and a `workerd` entry with no top-level `await` or filesystem access.

## Math 0.1.0 (2026-12-29)

The first release of `@pdfs/blood-pdf-math`, a pure-JavaScript MathML Core preprocessor that turns inline and display `<math>` into HTML+CSS and inline SVG with zero WebAssembly cost in the core engine.

```js
import { pdf } from "@pdfs/blood-pdf";
import { math } from "@pdfs/blood-pdf-math";

await pdf(math(html), { tagged: true });
```

Also exports `renderMathML()`, `MATH_CSS` and `mathStyles()`.

## 0.2.14 (2026-12-29)

**Fixed**
- CSS system colours (`windowtext`, `canvastext`, `buttontext`, `buttonface`, `highlight`, and the other CSS Color 4 and deprecated system colours) now work as Chromium prints them, in shorthands such as `border`, `outline`, `column-rule`, `background` and `text-decoration` as well as in longhands (#80).
- `counter(page)` and the `pageNumber` template class now count up in right-to-left documents (with `dir="rtl"`, `direction: rtl`, or Hebrew and Arabic text) instead of staying at `0` (#82).

**Size**
- The package is 389 bytes larger (0.49 MB).

## 0.2.13 (2026-12-27)

This release divides words and prints emoji in colour with every kind of font: of all words on [46 real pages](https://github.com/luisfelipeluis49/blood-pdf/blob/main/docs/pages.md), 98.1 % stand where Chromium prints them, after 96.3 %.

**New**
- Automatic hyphenation for 45 languages, with a package of its own, `@pdfs/blood-pdf-hyphens`: `pdf(html, { hyphenate, tagged: true })`. [The guide shows how.](https://luis-silva.me/blood-pdf/guide/#hyphenation)
- AVIF images, with a package of its own, `@pdfs/blood-pdf-avif`: `assets: avif(net())` (#48).
- Fonts that paint their glyphs with gradients (`COLR` version 1) and fonts that hold a picture for each glyph (`CBDT`), as in the two kinds of Noto Color Emoji.
- With the option `harfbuzz`, variable fonts take all their axes, and `font-feature-settings` and the like reach the shaper.
- Gradients of an SVG repeat with `spreadMethod`, and begin where `fx`, `fy` and `fr` say.

**Changed,** as Chromium prints it
- `hyphenate` gets whole words with their apostrophes, and no parts of addresses, e-mail addresses and code. The last word of a paragraph stays whole if it fits on the next line.
- A letter that a font lacks comes from the next family of the same list, not from any other font that is loaded, and it makes its line higher when `line-height` is `normal`.
- An emoji of several layers fades as a whole.
- In an SVG, colours keep what they are when they fade out.

**Fixed**
- `width` and `margin` of `<caption>`, and a table is as wide as the longest word in it.
- A repeating gradient whose first colours lie close together had a gap at its beginning.

**Size**
- The package is 14 KB larger (0.49 MB).

## Hyphens 0.1.0 (2026-12-27)

The first release of the hyphenation package: `hyphens: auto` for 45 languages. In the languages that Chromium has as well, nearly all words break where it breaks them.

```js
import { hyphenate } from "@pdfs/blood-pdf-hyphens";

await pdf(html, { hyphenate, tagged: true });
```

The language comes from the attribute `lang`. In a Worker, name the languages with `hyphenateWith()`, so that only they go into the bundle.

## AVIF 0.1.1 (2026-12-27)

The first version on JSR, otherwise the same as 0.1.0, which is only on npm.

## AVIF 0.1.0 (2026-12-27)

The first release of the AVIF package: a decoder of 194 KB, or 102 KB compressed, that hands AVIF images to blood-pdf as PNG (#48). It is dav1d without what only videos need.

```js
import { net } from "@pdfs/blood-pdf/net";
import avif from "@pdfs/blood-pdf-avif";

await pdf(html, { assets: avif(net()), tagged: true });
```

It reads AVIF with 8, 10 and 12 bits, transparency, film grain and grids, turned, mirrored and cut as the file says. Colours are taken for sRGB, so pictures in Display P3 or HDR come out paler.

## Photos 0.1.0 (2026-12-27)

The first release of the photos package: 17 KB, written in Blood, that make JPEG photos smaller before they go into the PDF (#48). Ten photos from a phone took 40 MB, and now take about 3.

```js
import { net } from "@pdfs/blood-pdf/net";
import photos from "@pdfs/blood-pdf-photos";

await pdf(html, { assets: photos(net(), { maxWidth: 1600, quality: 75 }), tagged: true });
```

It reads baseline and progressive JPEG, in colour, gray and CMYK, and leaves a file as it is when that wouldn't make it an eighth smaller.

## 0.2.12 (2026-12-27)

**If you use 0.2.11 from JSR, take this version:** the engine doesn't start there, because JSR changes a name in the WebAssembly file when a package is published. From npm, 0.2.11 works.

This release goes on with whole pages, form fields and tables: of all words on [46 real pages](https://github.com/luisfelipeluis49/blood-pdf/blob/main/docs/pages.md), 96.3 % stand where Chromium prints them, after 94.9 %. Most of the others wait for hyphens and for emoji fonts.

**New**
- `:disabled` and `:enabled`, and disabled fields and buttons are grey.
- `<col>` and `<colgroup>` have backgrounds, and borders in tables with `border-collapse: collapse`.
- Columns begin at the right in a box that is `rtl`, and `text-overflow` and `line-clamp` cut such text at its left.
- `width: min-content` and `max-content` work for items of a flex row.

**Changed,** as Chromium prints it
- `<progress>` and `<meter>` are round bars with Chromium's colours, list boxes have a scroll bar, options in a group stand further in, and text fields are exactly as wide.
- A box with `columns` that is as wide as its content has room for all of them.
- The dots of `text-overflow` are as wide as the font makes them, stand right behind the last word, and are three full stops in a font without "…".
- A page with content that is too wide for it, which is therefore printed smaller, breaks its lines in the same places.

**Fixed**
- The package from JSR starts again, and CI now runs what JSR would hand out.
- Page ends: a row of a grid moves on when one of its items would begin on the next page, cards that have a height keep it, and lines with blocks between them count together for `orphans` and `widows`.
- A border side given twice in one declaration makes it invalid.
- PDF/A and PDF/UA files are valid when a font is used for a no-break space but for no other space.

**Size**
- The parser of style sheets is smaller (#51). All in all the package is 4 KB larger.

## 0.2.11 (2026-12-27)

**From JSR, take 0.2.12 instead:** there, this version doesn't start. From npm it works.

This release sets Hindi, Bengali, Tamil, Khmer, Burmese and others, and comes much closer to Chromium on whole pages: of all words on [46 of them](https://github.com/luisfelipeluis49/blood-pdf/blob/main/docs/pages.md), 95 % now stand within a pixel of where Chromium prints them. In 0.2.10 it was 88 %.

**New**
- The option `harfbuzz` takes the [shaper that browsers use](https://github.com/harfbuzz/harfbuzzjs), for scripts whose letters change places: those of India and Sri Lanka, Tibetan, Khmer, Burmese, Javanese and Balinese, and Arabic in Nastaliq (#45). It comes from a package of its own, `harfbuzzjs`, so nobody else has to load it: [the guide shows how](https://luis-silva.me/blood-pdf/guide/#hindi-bengali-tamil-khmer-burmese-and-others). 220 pages of Hindi take about 0.3 seconds.
- `@supports` is read. So far everything in it applied.
- `unicode-bidi`, and `dir="auto"` looks past nested elements.
- `::placeholder` can be styled, and a `<textarea>` shows its placeholder.
- Media queries know `aspect-ratio`, `resolution`, `update`, `any-hover` and the other features, and treat unknown ones as browsers do.
- `box-decoration-break: clone` works for blocks.

**Changed,** as Chromium prints it
- `<a>` without `href` no longer looks like a link.
- Boxes with `overflow: auto` or `scroll` show their scroll bars, thin ones with `scrollbar-width: thin`. `scrollbar-width: none` hides them. Colours for them don't work yet.
- Fields and buttons without a style of their own have thin round borders and a white background, and a closed `<select>` is as wide as its widest option.
- The background of `html` or `body` is placed and sized by the content, not by all pages together.
- `!important` turns the order of `@layer` round, and declarations after nested rules keep their place.

**Fixed**
- Page ends: cards in a flex row or grid stretch on the next page too, paddings and borders stay whole, `widows` also counts before a block in an inline element, positioned boxes no longer cut their text in half, `break-inside: avoid` moves boxes taller than a page, and fixed boxes with a negative `top` or `bottom` show on the page beside.
- `@page :left` and `:right` can have their own `size` and margins.
- Right-to-left text: the last line of a justified paragraph stands at the right, `letter-spacing` leaves joined letters together, numbers after Arabic letters keep their order, brackets from another font turn round, and marked text that goes on over lines has its colour and borders in the right places.
- `<xmp>` keeps its first line break.

**Speed and size**
- Tables, grids and flex boxes in each other no longer measure their text again on every level: 60 tables around 100 KB of text took 3.6 seconds and take 16 ms.
- Large style sheets are faster, those with thousands of `.a .b` rules five times.
- The package is 16 KB larger (0.47 MB).

## 0.2.10 (2026-12-27)

This release brings the rules for containers, which component libraries and Tailwind use more and more, and blurred shapes.

**New**
- `@container`, with `container-type`, `container-name` and `container`, conditions on the width with `and`, `or`, `not` and ranges, one inside the other, and the units `cqw`, `cqi`, `cqmin` and `cqmax`; `cqh` and `cqb` go by the page. Tailwind's `@container`, `@md:` and `@max-md:` classes print as in Chromium, in grids, flex boxes and tables too (#46). Conditions on a height or a style warn, as before.
- `filter: blur()` for backgrounds, gradients, borders, shadows and text (#41). They stay shapes, so a page with a blurred blob behind its title takes a few KB, where Chromium puts in a picture of several hundred. Blurred text is not in the file as text, as with Chromium. Images stay sharp, with a warning.
- Media queries know ranges with the value first, `(400px <= width < 700px)`, `or`, and conditions in brackets.
- `@media (min-resolution: 2dppx)`, `(hover: hover)`, `(color)` and the like apply, as they do when Chromium prints. Pages that bring sharper images for such screens now print with them.

**Fixed**
- What came after a transparent or transformed box below the end of an `overflow: hidden` box was painted outside of it.
- A tall header or footer of a table is there once when named pages take the table apart, not on every part.
- Emoji whose layers are narrower than the emoji no longer move the text behind them.
- `overflow-x: inherit` leaves `overflow-y` alone, the `font` of an SVG text may be as short as `30px a`, `@page` takes a background with an SVG in its text, and the opacity of a relative colour may be a `calc()`.

**Size and speed**
- The package is 4 KB larger. Pages without `@container` take as long as before; those with it are laid out two or three times.

## 0.2.9 (2026-12-27)

This release reads the fonts that it had to refuse so far, and sets Chinese, Japanese and Korean text as Chromium does (#44).

**New**
- Noto Sans CJK, Source Han Sans and other `.otf` and `.ttc` files with CID-keyed CFF outlines. Only the glyphs in use go into the PDF: a page takes about 20 KB, with a font of 19 MB.
- Variable fonts with CFF2 outlines, such as Source Serif 4 Variable, in every weight they have.
- Colour emoji from fonts with layers (`COLR` version 0), such as [`twemoji-colr-font`](https://www.npmjs.com/package/twemoji-colr-font): [the guide shows how](https://luis-silva.me/blood-pdf/guide/#fonts). Flags, families and skin tones join to one, and the text stays text.
- Fonts with CFF outlines have small caps, tabular figures and the other OpenType features too.

**Fixed**
- `font-family: Arial, "Noto Sans JP"`: a font of yours behind a standard one is used for the characters that this one lacks. They came out as `?`.
- `text-align: justify` stretches Chinese and Japanese lines between the characters, not only at spaces.
- Punctuation such as `、` and `「` takes half its room next to other punctuation, where the font can do that.
- A line may end between two letters that have kerning, and between two elements that meet at an ideograph.
- Spaces in Korean text have the width that the font wants for them.

**Smaller**
- Files with other `.otf` fonts: a letter in Source Serif 4 takes 9 KB instead of 60 KB, since unused glyphs are left out entirely.
- The package is 6 KB larger (0.45 MB).

## 0.2.8 (2026-12-27)

This release is about pages from real life. Of all words on [46 of them](https://github.com/luisfelipeluis49/blood-pdf/blob/main/docs/pages.md), 88 % now stand within a pixel of where Chromium prints them. In 0.2.7 it was 41 %.

**New**
- Backgrounds in `@page`: a colour, a gradient or an image that covers the whole paper, also for named pages and `:first`.
- `quotes`, for the quotes around `<q>` and for `open-quote` and `close-quote`.
- Text in an inline SVG is set in the document's own fonts (#52).
- Named pages can start within a table (#68).
- Text inside masks, blend modes and transparent groups keeps its tags (#69).

**Changed**
- What sticks out of the content of a page ends at its margins, as in Chromium. A box with negative margins used to go on into them. For a cover that reaches the edges, set `margin: 0` in `@page :first`.
- `<pre><code>` is larger. It was printed too small in every version so far.
- `break-before: always` no longer breaks. Chromium doesn't know that value; `break-before: page` and `page-break-before: always` work in both.
- The package is 8 KB larger (0.44 MB).
- Built with Blood 0.0.23, which corrects how 0.0.22 compiled some loops.

**Fixed: text or boxes that were missing or in the wrong place**
- Old pages with tags in capital letters came out empty after `</TITLE>` (#55).
- `body { overflow-x: hidden }`, boxes that scroll, and fixed heights with `overflow: hidden`: they keep their size, cut off what is outside, and no longer make extra pages (#55).
- White space between inline blocks counts (#55).
- A box around a table that moves to the next page left its padding behind.
- `q::before { content: none }` and `quotes: none`, which many style sheets start with, take the quotes away.
- The text after the slash in `content: "★" / "star"` is no longer printed.
- `dt::before { content: ""; display: block }` puts each pair of a list on a line of its own (#55).
- Lists within a `<dl>` have no margins, like those within other lists.
- Margin boxes with a height or width of their own stand next to the content, not at the edge of the paper.
- `←` and `−` are printed also when your own font lacks them (#55).
- `calc()` within `rgb()` and other colours, which Bulma uses for its buttons.

**Fixed: smaller differences**
- `font: inherit` and similar, `rem` sizes for monospace text, sizes of form fields on pages without a doctype (#59).
- A `src` list in `@font-face` goes on after a format we can't read (#55).
- Percentages in an SVG without `viewBox`, empty inline elements with a font size, `<xmp>` and `<listing>` (#55).
- Small caps stay small letters for who copies or searches the text (#55).
- Line heights, letter-spacing, bold from a weight of 550, raised text, and positions at the edges of a page are now exact.
- `break-inside: avoid` on table cells, and rows of flex boxes and grids that start a page.

## 0.2.7 (2026-12-24)

**New**
- `hyphens: auto` through the new option `hyphenate(word, lang)`, which takes a library of yours, such as `hyphen`. [The guide](https://luis-silva.me/blood-pdf/guide/#hyphenation) has an example (#49). `hyphens: none` turns soft hyphens off.
- SVG text follows its path: `<textPath>` with `startOffset` and `text-anchor`, for stamps and logos (#47).

**Changed**
- Large SVG paths take about a sixth longer than before. Charts of rectangles, lines and text take the same time.

**Fixed**
- Background images of the document no longer disappear when there is a header, a footer or a margin box, and loaders are no longer asked for names that aren't in the document.
- A path or a list of points with an incomplete last segment is drawn up to there.
- Generated text no longer stops a document when your own font lacks one of its characters and an `<svg>` comes before it.

## 0.2.6 (2026-12-24)

**New**
- Vowel marks in Hebrew and Arabic stand where the font puts them, and Arabic fonts such as Amiri get their contextual forms (#42).
- Contextual OpenType features (#43): `calt` is on by default, as in browsers, so the arrows of code fonts are joined. `font-variant-numeric: diagonal-fractions` works in fonts whose `frac` looks at the digits around the slash.
- Font collections (`.ttc`), `font-stretch` with the axis `wdth`, and letters that change their form in heavy or narrow styles (`rvrn`, `rclt`) (#44). Fonts with CID-keyed CFF outlines, such as Noto Sans CJK, are still to come.

**Changed**
- What follows a `#` in the address of a font is no longer part of the name that `assets` is asked for: it says which font of a collection to take.
- The package is 13 KB larger (0.43 MB), most of it for the vowel marks.

**Fixed**
- Numbers with a point keep their order in right-to-left text when the font kerns after the point.

## 0.2.5 (2026-12-24)

**New**
- Gradients take `currentColor` and colour hints, and those `in oklab` no longer warn. Gradients and images show behind row groups with several rows (#40).
- `background-attachment: fixed` (#40).
- Masks with images: `mask-image: url()` with size, position and repeat, and the shorthand `mask` (#41).
- `clip-path: url(#id)` on every element, and transforms inside a `clipPath` (#41).
- `filter: saturate()` and `hue-rotate()`, and all colour filters on JPEG images (#41). `blur()` is still to come.

**Fixed**
- Longer gradients with transparent stops no longer vanish in poppler and Ghostscript.

## 0.2.4 (2026-12-24)

**Faster**
- 300 pages of text take a quarter less CPU time, a table of 300 pages about a tenth less (#37). On Cloudflare's free plan, such a text now takes about 10 ms in an instance that is warm, which is the limit there. The table still takes 13 to 21 ms, and the first request of an instance more.

**Smaller**
- Compressed files with long tagged tables are a little more than half as large as before: 219 KB instead of 388 KB for 2,800 rows (#39).
- Large PNG files with transparency and GIFs need far less memory: 5 instead of 110 MiB for a PNG of 8 million pixels that compresses well, 12 instead of 87 MiB for a GIF (#38).

**Fixed**
- Text from `::before`, tabs, form fields and list markers is tagged as part of its own element. Before, some of it was under another element or missing from the tags.

## 0.2.3 (2026-12-24)

**New**
- `align-content` with several flex lines, and flex columns that wrap (#35).
- Named pages inside flex columns; rows and grids go to the page of their first item that has one (#36). Named pages inside tables are still to come (#68).
- `@page name:first`, and margin boxes in `@page name:left` and `name:right` (#36).

**Fixed**
- A margin after a forced page break in a flex column stays.

## 0.2.2 (2026-12-24)

**Fixed**
- Style sheets of large frameworks no longer run out of room for selectors with `+` and `~` (#34).
- Elements with `popover` are left out, and `<menu>` and `<dir>` look like lists.
- Text straight in a `display: table` or `table-row` was lost.
- Table cells that are flex boxes or grids begin at the top of the row.
- The number of a list item stands beside floats, not under them.
- An `inline-block` that holds only a float has the right baseline.
- What follows a block inside of `<b>` or `<i>` stays on its line.
- Without a doctype, `columns` on `<body>` drop the first margin.
- `border-radius: 60px / 20px` uses both radii, and double borders with round corners stay double when the sides differ.
- `clip-path: url(#id)` and `mask: url(#id)` work on an `<svg>` element.
- Checked checkboxes and radio buttons no longer stop PDF/A and PDF/UA, and neither do `rowspan` and `colspan` beyond the end of a table.

All but the first are from #33.

**Behind the scenes**
- Every night, 46 real pages are compared with Chromium, word by word (#50). [The table](https://github.com/luisfelipeluis49/blood-pdf/blob/main/docs/pages.md) shows how many words stand where Chromium puts them, page by page. Old pages with tags in capital letters come out empty today; #55 lists what else we found.

## 0.2.1 (2026-12-24)

**Fixed**
- Without a doctype, the first margin inside a flex box, grid, float, inline block or `overflow: hidden` box stays, as in Chromium. Before, the content stood 16 px too high.
- `flex-wrap: wrap-reverse` stacks the lines from the end.
- `safe` and `unsafe` in alignments, such as `justify-content: safe center`.
- `word-break: keep-all`.
- Empty table cells get their tag. Without it, PDF/UA files with one were not valid.
- A document with more than 64 selectors with `+` or `~`, counting those in templates, could stop the engine.
- A small damaged variable font could take more than a second.
- Built with Blood 0.0.22.

## 0.2.0 (2026-12-24)

**Breaking: `tagged` is required, and has no default** (#13). `pdf()`, `createPDFStream()`, `page.pdf()` and `page.createPDFStream()` throw a `TypeError` without it, and TypeScript refuses the call.

```js
await pdf(html, { tagged: true });
```

- `true`: screen readers can use the PDF.
- `false`: the PDF is smaller and made faster, above all with long tables.

`tagged: false` together with `metadata: { pdfua: true }` throws a `RangeError`.

Nothing else changed since 0.1.3.

**Known bugs,** fixed in 0.2.1:
- PDF/UA files with an empty table cell aren't valid.
- A document with more than 64 selectors with `+` or `~` can stop the engine. The call rejects, and the next one works.
- The rest is listed under 0.2.1.

## 0.1.3 (2026-12-24)

**New: languages**
- Hebrew, and `dir=rtl` for text, lists, tables, flex boxes and grids (#14).
- Arabic, Persian and Urdu with joined letters (#15). Thai and Lao break into lines (#16).

**New: CSS**
- Named pages, such as landscape sections, and `@page :first` with a size of its own (#5).
- Conic gradients, radial ones with size and place, gradients as tiles (#6). Up to 16 background layers and `image-set()` (#7).
- `:has()` and `:checked` (#24), `::first-line` and `text-wrap: balance` (#27).
- `clip-path`, `mix-blend-mode`, `box-decoration-break: clone` (#25), `text-shadow`, `mask-image` with gradients, and most of `filter` (#26).
- The page's CSS reaches into an inline SVG (#31).

**New: fonts and images**
- All weights of TrueType variable fonts (#18), ligatures and other OpenType features (#19).
- With `unicode-range`, only the font files that a document needs are loaded (#20).
- `maxImageDpi` makes PNG and GIF images smaller (#22).

**New: memory**
- `maxMemoryBytes`, and `PDFMemoryLimitError` when a document needs more. **On Cloudflare Workers the limit is 96 MiB unless you set it;** `null` turns it off (#23).

**Fixed**
- Text between the cells of a table is no longer lost, and bold text goes on after a block, as in browsers (#32).
- Very large CSS lengths no longer overflow (#9).

**Faster:** a tagged table of 2,800 rows takes 11 ms instead of 18, and compressed 388 KB instead of 458 (#30).

The package grew from 0.37 to 0.4 MB.

## WebP 0.1.0 (2026-12-24)

The first release of the WebP package: a decoder of 25 KB, written in Blood, that hands WebP images to blood-pdf as PNG (#21).

```js
import { net } from "@pdfs/blood-pdf/net";
import webp from "@pdfs/blood-pdf-webp";

await pdf(html, { assets: webp(net()), tagged: true });
```

It reads WebP with and without loss, with transparency, and the first frame of animations.

## 0.1.2 (2026-12-24)

**Look at this first if you use `net()` with headers:** `Authorization` and `Cookie` now go only to the origin of the page, of `base`, or to the hosts in `allowedHosts`. If you give HTML to `pdf()` or `setContent()` without any of these, such headers are no longer sent. Add `base` or `allowedHosts`.

**Fixed**
- Boxes with `display: table` and no rows came out empty.
- Floats stand side by side in boxes that shrink to their content, such as `inline-block`, table cells and other floats.
- Page breaks around images taller than the page, columns beside floats, and list markers before buttons and lists (#8).
- Tables lost all their rows when a `<form>` stood around them, or when bold or other formatted text was still open before the table (`<p>Text <b>bold<table>`).
- A table in a cell of another table was printed twice when the outer table moved to the next page. In rare cases the engine stopped with an error instead.
- `select`, `input`, `button` and `textarea` have the size and look of Chromium's.
- Text from `::before`, `::after` and `::marker` uses the document's fonts, so icon fonts work.
- A numbered `<li>` outside a list starts at 1, not 0.

**New**
- `@pdfs/blood-pdf-fonts` has letters for Polish, Czech, Greek, Russian and others: `fonts: liberation` (#17).
- `@pdfs/blood-pdf-webp` prints WebP images: `assets: webp(net())` (#21).
- GIF images, and `net()` asks servers for formats that work (#21).
- `files(directory)` loads local pages, and more of Puppeteer's calls run or say what to do instead (#11).
- A guide for moving from Puppeteer or lambda-pdf: docs/moving.md (#12).

**Faster:** tables with `:nth-child` stripes by about 30 %, and tagged PDFs of long tables by about 45 % (#10).

## Fonts 0.1.0 (2026-12-24)

The first release of the fonts package: Sans, Serif and Mono for Polish, Czech, Hungarian, Romanian, Turkish, Vietnamese, Greek, Russian, Ukrainian and others (#17).

```js
import { liberation } from "@pdfs/blood-pdf-fonts";

await pdf("<p>Zażółć gęślą jaźń", { fonts: liberation, tagged: true });
```

A document that doesn't need these letters loads nothing, and only the letters in use go into the PDF. It needs `@pdfs/blood-pdf` 0.1.2 or newer.

## 0.1.1 (2026-12-24)

**Fixed**
- Text after a `<select>` whose options aren't closed no longer disappears (#1).
- `background-clip: text` shows the background through the letters. Before, it hid the heading (#2).
- `<dialog open>`, images in `<object>`, video posters and the text of `<textPath>` are printed (#3).
- A style sheet after content also applies to what came before it.
- SVG paths that start with a small `m`, and dashes of round borders.

**New**
- Warnings for CSS and HTML that is left out, where an element uses it (#4).

**Smaller:** the JavaScript on npm is minified, 22.7 KB less (#29).

## 0.1.0 (2026-12-23)

The first release: HTML and CSS to PDF without a browser, in one WebAssembly file written in [Blood](https://github.com/anomalyco/blood). It runs on Cloudflare Workers, Node.js, Deno, Bun and in browsers, and has the calls of Puppeteer and lambda-pdf (`launch`, `newPage`, `setContent`, `pdf`).

- The layout is Chromium's, compared word by word: tables with repeated headers, flexbox, grid, columns, floats, `@page` with margin boxes.
- SVG, PNG, JPEG, your own fonts, links and bookmarks.
- Tagged PDF and PDF/UA-1, PDF/A-2 and PDF/A-3 with Factur-X and XRechnung data, encryption and signatures.
