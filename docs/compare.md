# blood-pdf and others

Three tools that people use for the same job, each from another world: a browser, a Python library and a PHP library. Every one of them does something better than blood-pdf, and that comes first here.

| | blood-pdf | Puppeteer | WeasyPrint | Dompdf |
|---|---:|---:|---:|---:|
| Version | 0.2.8 | 26.3.0 | 70.0 | 3.1.6 |
| Runs in | JavaScript | Node.js and Chrome | Python | PHP |
| Installed | 0.44 MB | 750 MB | 72 MB | 11 MB |
| Invoice, 1 page | 45 ms, then 0.5 ms | 346 ms, then 41 ms | 534 ms, then 76 ms | 215 ms, then 47 ms |
| Report with tables, 12 pages | 52 ms, then 3.1 ms | 504 ms, then 103 ms | 1.4 s, then 979 ms | 908 ms, then 764 ms |
| Text, 308 pages | 78 ms, then 21 ms | 1.6 s, then 1.3 s | 10.4 s, then 9.9 s | 14.7 s, then 14.8 s |
| Licence | MIT | Apache 2.0 | BSD | LGPL 2.1 |

## Puppeteer

[Puppeteer](https://pptr.dev) drives a real Chrome, and Chrome prints the page. That is the output we measure ourselves by: what Chrome prints is right, and where blood-pdf differs, blood-pdf is wrong.

| blood-pdf | Puppeteer |
|---|---|
| ![An invoice with a coloured header, three cards and a bar chart, printed by blood-pdf](compare/invoice.blood-pdf.webp) | ![The same invoice, printed by Puppeteer. The two look the same](compare/invoice.puppeteer.webp) |

### Choose Puppeteer if

- **the page needs its scripts.** blood-pdf runs none, so you have to finish the HTML first. Charts, React and Vue work that way, a web app that you only have as an address doesn't.
- **you print pages that you didn't write.** Chrome knows all of its own CSS. We leave out `@container`, `blur()` and some more, and of [46 whole pages](https://github.com/luisfelipeluis49/blood-pdf/blob/main/docs/pages.md) from real life 22 agree with Chrome in every word, and three in less than 60 % of them.
- **you need Hindi and its relatives, Khmer, Burmese, or colour emoji.**
- **you also need screenshots or tests.** Only a browser does those.

### Choose blood-pdf if

- **there is no room for a browser.** Puppeteer's Chrome takes about 750 MB on Linux. blood-pdf takes 0.44 MB, and runs in Cloudflare Workers, Deno, Bun and in the browser of your visitors too.
- **you print a lot, or somebody is waiting.** There is no browser to start, to keep alive and to restart.
- **the file has to be more than a printout:** PDF/A, e-invoices with Factur-X or XRechnung, digital signatures, or a password. Chrome writes none of these, and needs a second tool for them.
- **the HTML comes from strangers.** It can't run a script, and loads only what you allow.

`launch()`, `newPage()`, `setContent()` and `page.pdf()` have the same names here, so trying it takes a few lines: [moving from Puppeteer](moving.md#from-puppeteer).

## WeasyPrint

[WeasyPrint](https://weasyprint.org) has its own layout engine, written in Python for printed pages. It has been around since 2011, and it knows CSS for books that no browser knows.

| blood-pdf | WeasyPrint |
|---|---|
| ![A page of a book, printed by blood-pdf. The footnotes stand in the middle of the text, and the contents have no page numbers](compare/book.blood-pdf.webp) | ![The same page, printed by WeasyPrint, with footnotes at the bottom, dots and page numbers in the contents, and the title at the top](compare/book.weasyprint.webp) |
| ![The invoice, printed by blood-pdf](compare/invoice.blood-pdf.webp) | ![The invoice, printed by WeasyPrint. The name in the header takes two lines, and the shadows show thin lines](compare/invoice.weasyprint.webp) |

The book page is made of what WeasyPrint does best: footnotes, a table of contents with dots and page numbers, and the title of the chapter in the margin. blood-pdf has none of the three, and neither has Chrome. The invoice is made of what web pages use: flexbox, grid, a gradient and shadows.

### Choose WeasyPrint if

- **you make books, reports with footnotes, or files for a printing house.** It has footnotes, `leader()`, `target-counter()`, running headers, bleed and crop marks, CMYK colours and PDF/X.
- **your program is in Python.** `HTML(string=html).write_pdf()` is all it takes, and Django and Flask have packages for it.
- **you need Hindi and other scripts that we lack, or colour emoji.** It sets text with Pango, and uses the fonts of the system.
- **you need forms to fill in,** or hyphenation without a dictionary of your own.

### Choose blood-pdf if

- **your documents are made like web pages.** WeasyPrint's documentation says that its flexbox works for simple cases and isn't deeply tested. It has no `repeat(auto-fit, …)`, `color-mix()`, text shadows, filters or `clip-path`, and doesn't aim to look like Chrome.
- **time matters.** Its documentation says that speed is not its main goal. The report above takes it about a second, and blood-pdf 3 ms; for the 308 pages of text it is 10 seconds and 21 ms.
- **your program is in JavaScript,** or runs where neither Python nor Pango can be installed.
- **you need signed or encrypted files.** With WeasyPrint that is the work of another library.

Both write PDF/A, PDF/UA and Factur-X. WeasyPrint knows more versions of the first two.

## Dompdf

[Dompdf](https://github.com/dompdf/dompdf) is the PDF library that PHP projects install the most, about 18 million times a month. It is written in PHP alone, and follows CSS 2.1 with a few additions.

| blood-pdf | Dompdf |
|---|---|
| ![The invoice, printed by blood-pdf](compare/invoice.blood-pdf.webp) | ![The invoice, printed by Dompdf. The three cards stand below each other, and the bars and the gradient are missing](compare/invoice.dompdf.webp) |

This invoice isn't one that you would write for Dompdf: it uses flexbox and grid, and Dompdf says that it has neither. With tables in their place it would look much better there.

### Choose Dompdf if

- **your program is in PHP.** It installs with Composer, runs on the cheapest web space, and needs no other program. Laravel and Symfony have packages for it.
- **your templates are made for it already.** A layout with tables and CSS 2.1 prints well, and has for many years.
- **you want fields that can be filled in,** or drawing on the page from PHP.

### Choose blood-pdf if

- **your documents use today's CSS.** Dompdf 3.1.6 has no flexbox, grid, columns, gradients, box shadows, `box-sizing`, `:has()`, page numbers with `@page` margin boxes, or `<svg>` inside the HTML.
- **they are long.** The 308 pages of text above take Dompdf almost 15 seconds and blood-pdf 21 ms, and in Dompdf's tables a row can't break over two pages.
- **they have to be archived or read aloud.** blood-pdf writes PDF/A, PDF/UA and Factur-X. Dompdf calls its PDF/A mode experimental.
- **they have Hebrew or Arabic text.** Dompdf doesn't set text from right to left.

PHP can't call blood-pdf by itself. You would run it beside your program, as a small service in Node.js or as a Cloudflare Worker that takes HTML and returns a PDF.

## How we measured

On 25 December 2026, on one laptop with Linux that was doing other work too, so take the times as a rough guide. The first number is the time from the start of the process to its first PDF, with the start of Chrome for Puppeteer. The second is what the next PDF takes in the same process. Each is the median of several runs, and the tools took turns. PHP ran on the command line, without its cache for compiled code: on a web server that has one, the first PDF comes sooner.

These times are longer than those in the [README](../README.md#how-it-compares), which are CPU times inside a server that is already running.

The report has 13 pages in Dompdf, and the long text has 309 in WeasyPrint and 318 in Dompdf. Files are compressed and without tags. The size is what the installation puts on the disk, for Puppeteer with the two versions of Chrome that it downloads, for WeasyPrint without Python and Pango, for Dompdf without PHP.

[`tools/others.mjs`](https://github.com/luisfelipeluis49/blood-pdf/blob/main/tools/others.mjs) takes these times, and the two pages in the pictures are in [`site/compare/`](https://github.com/luisfelipeluis49/blood-pdf/tree/main/site/compare). You know one of these tools better than we do, and something here is wrong or unfair? [Tell us](https://github.com/luisfelipeluis49/blood-pdf/issues/new).
