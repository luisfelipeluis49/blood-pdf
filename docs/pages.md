# Whole pages compared with Chromium

How many words of 46 real-world pages from [`luisfelipeluis49/blood-pdf-pages`](https://github.com/luisfelipeluis49/blood-pdf-pages) (commit `0ec2e28`) land on the same page and within 1 px of where Chromium puts them, sorted best first.

Recorded with `HeadlessChrome/161.0.8219.4` on Linux with unhinted Liberation fallback fonts (matching the standard PDF fonts). Pages that bundle `@font-face` fonts use their own fonts on both sides.

```sh
node tools/compare.mjs --table ../blood-pdf-pages/pages
node tools/compare.mjs --check=docs/pages.md ../blood-pdf-pages/pages
```

| Page | Match | Words | Pages |
|---|---:|---:|---:|
| `quirks-cern-tags` | 100.0% | 1453 / 1453 | 7 / 7 |
| `report-weasyprint` | 100.0% | 742 / 742 | 7 / 7 |
| `cv-calmresume` | 100.0% | 534 / 534 | 2 / 2 |
| `cv-mnjul` | 100.0% | 444 / 444 | 1 / 1 |
| `email-cerberus-hybrid` | 100.0% | 374 / 374 | 8 / 8 |
| `bootstrap-album` | 100.0% | 318 / 318 | 2 / 2 |
| `email-cerberus-fluid` | 100.0% | 235 / 235 | 3 / 3 |
| `tailwind-landing` | 100.0% | 232 / 232 | 4 / 4 |
| `cv-academic` | 100.0% | 200 / 200 | 2 / 2 |
| `quirks-cern-www` | 100.0% | 165 / 165 | 1 / 1 |
| `bulma-documentation` | 100.0% | 154 / 154 | 2 / 2 |
| `cv-modern-sidebar` | 100.0% | 147 / 147 | 2 / 2 |
| `bootstrap-checkout` | 100.0% | 134 / 134 | 2 / 2 |
| `bootstrap-pricing` | 100.0% | 130 / 130 | 2 / 2 |
| `bulma-forum` | 100.0% | 126 / 126 | 2 / 2 |
| `bootstrap-dashboard` | 100.0% | 113 / 113 | 1 / 1 |
| `cv-print-optimized` | 100.0% | 111 / 111 | 1 / 1 |
| `letter-weasyprint` | 100.0% | 101 / 101 | 2 / 2 |
| `bulma-admin` | 100.0% | 95 / 95 | 1 / 1 |
| `email-postmark-invoice` | 100.0% | 90 / 90 | 2 / 2 |
| `email-leemunroe` | 100.0% | 70 / 70 | 1 / 1 |
| `invoice-anvil` | 100.0% | 69 / 69 | 1 / 1 |
| `invoice-inambe` | 100.0% | 62 / 62 | 1 / 1 |
| `tailwind-admin` | 100.0% | 60 / 60 | 2 / 2 |
| `invoice-sparksuite` | 100.0% | 46 / 46 | 1 / 1 |
| `email-mailgun-billing` | 100.0% | 43 / 43 | 1 / 1 |
| `poster-weasyprint` | 100.0% | 39 / 39 | 5 / 5 |
| `report-papercss-receipt` | 100.0% | 30 / 30 | 1 / 1 |
| `report-papercss-a4` | 100.0% | 5 / 5 | 1 / 1 |
| `bootstrap-blog` | 99.9% | 938 / 939 | 5 / 5 |
| `markdown-github` | 99.4% | 330 / 332 | 3 / 3 |
| `markdown-water` | 99.4% | 329 / 331 | 3 / 3 |
| `markdown-pico` | 99.4% | 326 / 328 | 3 / 3 |
| `markdown-sakura` | 99.4% | 324 / 326 | 3 / 3 |
| `quirks-lua-contents` | 99.3% | 851 / 857 | 6 / 6 |
| `quirks-lua-readme` | 99.0% | 1284 / 1297 | 7 / 7 |
| `bulma-blog` | 98.5% | 462 / 469 | 4 / 4 |
| `invoice-paperplane` | 97.9% | 46 / 47 | 1 / 1 |
| `tailwind-minimal-blog` | 97.5% | 460 / 472 | 3 / 3 |
| `markdown-tufte` | 97.4% | 2079 / 2134 | 19 / 19 |
| `tailwind-help-article` | 96.8% | 423 / 437 | 3 / 3 |
| `tailwind-ghostwind` | 96.4% | 238 / 247 | 4 / 4 |
| `invoice-weasyprint` | 93.8% | 60 / 64 | 1 / 1 |
| `markdown-latex` | 91.5% | 1754 / 1916 | 18 / 18 |
| `bulma-cheatsheet` | 89.3% | 142 / 159 | 2 / 2 |
| `ticket-weasyprint` | 85.3% | 29 / 34 | 1 / 1 |

Total: 16397 / 16711 words (98.1%), 24 of 46 pages agree — HeadlessChrome/161.0.8219.4
