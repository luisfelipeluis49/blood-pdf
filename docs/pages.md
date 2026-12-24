# Whole pages compared with Chromium

How many words of 46 real-world pages from [`luisfelipeluis49/blood-pdf-pages`](https://github.com/luisfelipeluis49/blood-pdf-pages) (commit `0ec2e28`) land on the same page and within 1 px of where Chromium puts them, sorted best first.

Recorded with `HeadlessChrome/159.0.8154.6` on Linux with unhinted Liberation fallback fonts (matching the standard PDF fonts). Pages that bundle `@font-face` fonts use their own fonts on both sides.

```sh
node tools/compare.mjs --table ../blood-pdf-pages/pages
node tools/compare.mjs --check=docs/pages.md ../blood-pdf-pages/pages
```

| Page | Match | Words | Pages |
|---|---:|---:|---:|
| `email-cerberus-fluid` | 100.0% | 235 / 235 | 3 / 3 |
| `bootstrap-pricing` | 100.0% | 130 / 130 | 2 / 2 |
| `bulma-forum` | 100.0% | 126 / 126 | 2 / 2 |
| `bootstrap-dashboard` | 100.0% | 113 / 113 | 1 / 1 |
| `cv-print-optimized` | 100.0% | 111 / 111 | 1 / 1 |
| `email-postmark-invoice` | 100.0% | 90 / 90 | 2 / 2 |
| `email-leemunroe` | 100.0% | 70 / 70 | 1 / 1 |
| `invoice-anvil` | 100.0% | 69 / 69 | 1 / 1 |
| `invoice-inambe` | 100.0% | 62 / 62 | 1 / 1 |
| `invoice-sparksuite` | 100.0% | 46 / 46 | 1 / 1 |
| `email-mailgun-billing` | 100.0% | 43 / 43 | 1 / 1 |
| `poster-weasyprint` | 100.0% | 39 / 39 | 5 / 5 |
| `report-papercss-a4` | 100.0% | 5 / 5 | 1 / 1 |
| `bootstrap-blog` | 99.9% | 938 / 939 | 5 / 5 |
| `cv-modern-sidebar` | 99.3% | 146 / 147 | 2 / 2 |
| `bulma-blog` | 98.5% | 462 / 469 | 4 / 4 |
| `cv-academic` | 98.5% | 197 / 200 | 2 / 2 |
| `invoice-paperplane` | 97.9% | 46 / 47 | 1 / 1 |
| `bootstrap-checkout` | 97.8% | 131 / 134 | 2 / 2 |
| `tailwind-minimal-blog` | 97.5% | 460 / 472 | 3 / 3 |
| `cv-mnjul` | 97.3% | 432 / 444 | 1 / 1 |
| `bootstrap-album` | 97.2% | 309 / 318 | 2 / 2 |
| `bulma-admin` | 91.6% | 87 / 95 | 1 / 1 |
| `tailwind-admin` | 90.0% | 54 / 60 | 2 / 2 |
| `report-papercss-receipt` | 90.0% | 27 / 30 | 2 / 1 |
| `markdown-pico` | 84.5% | 277 / 328 | 3 / 3 |
| `markdown-github` | 81.6% | 271 / 332 | 3 / 3 |
| `letter-weasyprint` | 78.2% | 79 / 101 | 2 / 2 |
| `tailwind-help-article` | 77.1% | 337 / 437 | 3 / 3 |
| `tailwind-landing` | 52.6% | 122 / 232 | 4 / 4 |
| `tailwind-ghostwind` | 47.4% | 117 / 247 | 4 / 4 |
| `invoice-weasyprint` | 46.9% | 30 / 64 | 1 / 1 |
| `cv-calmresume` | 46.8% | 250 / 534 | 2 / 2 |
| `ticket-weasyprint` | 35.3% | 12 / 34 | 1 / 1 |
| `email-cerberus-hybrid` | 34.5% | 129 / 374 | 9 / 8 |
| `report-weasyprint` | 27.1% | 201 / 742 | 7 / 7 |
| `markdown-latex` | 20.0% | 380 / 1904 | 18 / 18 |
| `bulma-cheatsheet` | 17.0% | 27 / 159 | 2 / 2 |
| `markdown-water` | 14.8% | 49 / 331 | 3 / 3 |
| `markdown-sakura` | 11.7% | 38 / 326 | 3 / 3 |
| `markdown-tufte` | 6.8% | 145 / 2134 | 19 / 19 |
| `bulma-documentation` | 1.3% | 2 / 154 | 2 / 2 |
| `quirks-cern-tags` | 0.0% | 0 / 1453 | 1 / 7 |
| `quirks-lua-readme` | 0.0% | 0 / 1297 | 1 / 7 |
| `quirks-lua-contents` | 0.0% | 0 / 857 | 1 / 6 |
| `quirks-cern-www` | 0.0% | 0 / 165 | 1 / 1 |

Total: 6894 / 16699 words (41.3%), 11 of 46 pages agree completely.
