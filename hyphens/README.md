# blood-pdf-hyphens

Hyphenation for [@pdfs/blood-pdf](https://github.com/luisfelipeluis49/blood-pdf): what `hyphens: auto` needs, for 45 languages (48 pattern files in `lang/`).

```sh
npm install @pdfs/blood-pdf-hyphens
deno add jsr:@pdfs/blood-pdf-hyphens
```

```js
import { pdf } from "@pdfs/blood-pdf";
import { hyphenate } from "@pdfs/blood-pdf-hyphens";

const html = `<html lang="de"><style>p { hyphens: auto; width: 100px }</style><p>Silbentrennung im Blocksatz`;
const bytes = await pdf(html, { hyphenate, tagged: true });
```

The language comes from the attribute `lang`, and its patterns are loaded with its first word.

**On Cloudflare Workers,** and wherever a bundler puts all in one file, name the languages, so that only they go in. German is the largest with 200 KB, American English takes 46 KB, French 12 KB:

```js
import { hyphenateWith } from "@pdfs/blood-pdf-hyphens";
import de from "@pdfs/blood-pdf-hyphens/de";
import en from "@pdfs/blood-pdf-hyphens/en-us";

const bytes = await pdf(html, { hyphenate: hyphenateWith(de, en), tagged: true });
```

## Languages

Afrikaans `af`, Assamese `as`, Basque `eu`, Belarusian `be`, Bengali `bn`, Bulgarian `bg`, Danish `da`, Dutch `nl`, English `en-us` and `en-gb`, Estonian `et`, Finnish `fi`, French `fr`, Friulian `fur`, Galician `gl`, Georgian `ka`, German `de`, `de-1901` and `de-ch-1901`, Greek `el` (monotonic), Gujarati `gu`, Hindi `hi`, Irish `ga`, Italian `it`, Kannada `kn`, Kazakh `kk`, Latin `la`, Lithuanian `lt`, Malayalam `ml`, Marathi `mr`, Mongolian `mn` (Cyrillic), Norwegian `nb` (also for `no` and `nn`, since `hyph-nn.tex` builds on `hyph-no.tex`), Occitan `oc`, Odia `or`, Polish `pl`, Portuguese `pt`, Punjabi `pa`, Romansh `rm`, Sanskrit `sa`, Slovak `sk`, Slovenian `sl`, Spanish `es`, Tamil `ta`, Telugu `te`, Turkmen `tk`, Ukrainian `uk`, Welsh `cy` and Albanian `sq`.

That is 45 languages across 48 pattern files in `lang/` (counting the orthographic variants `de-1901`, `de-ch-1901`, and `en-gb`/`en-us`).

Catalan, Croatian, Czech, Hungarian, Icelandic, Indonesian, Latvian, Romanian, Russian, Serbian, Swedish, Thai, Turkish and some others are not here, because their patterns only have licences such as the LPPL or the GPL. Malay (`ms`) has no pattern file in `tex-hyphen`, and Arabic (`ar`), Persian (`fa`) and Hebrew (`he`) have empty `\patterns{}` (no hyphenation). The package [`hyphen`](https://www.npmjs.com/package/hyphen) has many of the missing languages, and [the guide](https://luis-silva.me/blood-pdf/guide/#hyphenation) shows how to use it.

## Where words break

As in Chromium: `en` and `en-US` are American English, every other `en-…` is British. Swiss German (`de-CH`, with or without `1901`) uses `de-ch-1901` because `tex-hyphen` has no separate `de-ch-1996` file; `hyphenateWith(de)` still falls back to `de` when only `de` is passed. Script-mismatched tags (`mn-Mong` for traditional vertical Mongolian, `el-polyton` for polytonic Greek) return `undefined` instead of falling back to Cyrillic `mn` or monotonic `el`. Words need five letters or more, with two before the hyphen and three behind it, and in English those with a capital letter stay whole. Words whose `.toLowerCase()` changes UTF-16 length (such as Turkish `İ` → `i\u0307`) map break positions back to original character boundaries instead of dropping the word (still skipping words whose folded characters fall outside the language alphabet). Of the 4,000 most frequent words in the translations of a Linux desktop, French, Italian and British English ones all break as in Chromium, and more than 97 % do in German, Spanish, Portuguese, Dutch and American English. Slovak and Bulgarian have newer patterns here. Chromium doesn't hyphenate Finnish, Friulian, Kazakh, Occitan, Polish, Romansh and Sanskrit, this package does.

German takes about 7 ms to get ready, once, and 1,000 different words about 7 ms more.

## License

The code is under the [MIT license](LICENSE). The patterns come from [TeX](https://github.com/hyphenation/tex-hyphen), many under the MIT license too, others under similar ones: who wrote them, and their licence, is at the top of each file in `lang/`. American English has Donald E. Knuth's patterns and the exceptions of the TeX Users Group.
