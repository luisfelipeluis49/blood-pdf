# Roadmap

What comes next, in groups that each become one patch release. The order can change; a group goes out when all of it is tested. Versions stay at 0.2.x.

You need something from further down, or something that isn't here? Say so in its issue, or open one with an example. That moves it up.

| Version | About | Issues |
|---|---|---|
| 0.2.1 | **Bugs found after 0.2.0,** listed in the [changelog](CHANGELOG.md) | released |
| 0.2.2 | **Small bugs and large style sheets,** listed in the [changelog](CHANGELOG.md) | released |
| [0.2.3](https://github.com/luisfelipeluis49/blood-pdf/milestone/3) | **Layout:** `align-content` with several flex lines, columns that wrap, named pages inside flex boxes and grids | [#35](https://github.com/luisfelipeluis49/blood-pdf/issues/35), [#36](https://github.com/luisfelipeluis49/blood-pdf/issues/36) |
| [0.2.4](https://github.com/luisfelipeluis49/blood-pdf/milestone/4) | **Speed and memory:** 300 pages of text in about 10 ms on Cloudflare, large PNG and GIF images, tagged tables | [#37](https://github.com/luisfelipeluis49/blood-pdf/issues/37), [#38](https://github.com/luisfelipeluis49/blood-pdf/issues/38), [#39](https://github.com/luisfelipeluis49/blood-pdf/issues/39) |
| [0.2.5](https://github.com/luisfelipeluis49/blood-pdf/milestone/5) | **Painting:** `currentColor`, hints and `in oklab` in gradients, fixed backgrounds, image masks, more filters | [#40](https://github.com/luisfelipeluis49/blood-pdf/issues/40), [#41](https://github.com/luisfelipeluis49/blood-pdf/issues/41) |
| [0.2.6](https://github.com/luisfelipeluis49/blood-pdf/milestone/6) | **Fonts:** vowel marks in Hebrew and Arabic, `calt` and `frac`, `.ttc`, `font-stretch` | [#42](https://github.com/luisfelipeluis49/blood-pdf/issues/42), [#43](https://github.com/luisfelipeluis49/blood-pdf/issues/43), [#44](https://github.com/luisfelipeluis49/blood-pdf/issues/44) |
| [0.2.7](https://github.com/luisfelipeluis49/blood-pdf/milestone/7) | **Curves and hyphens:** SVG text along a path, and `hyphens: auto` through a function | [#47](https://github.com/luisfelipeluis49/blood-pdf/issues/47), [#49](https://github.com/luisfelipeluis49/blood-pdf/issues/49) |
| [0.2.8](https://github.com/luisfelipeluis49/blood-pdf/milestone/8) | **Bugs from real pages:** old pages in capital letters, scrolling boxes, white space between inline blocks and more; `font: inherit`; fonts of your own in SVG text | [#55](https://github.com/luisfelipeluis49/blood-pdf/issues/55), [#59](https://github.com/luisfelipeluis49/blood-pdf/issues/59), [#52](https://github.com/luisfelipeluis49/blood-pdf/issues/52) |
| [0.2.9](https://github.com/luisfelipeluis49/blood-pdf/milestone/11) | **Scripts:** Hindi and others, Khmer, Myanmar, Nastaliq, as a package of their own; font files with CFF2 or CID-keyed outlines | [#45](https://github.com/luisfelipeluis49/blood-pdf/issues/45), [#44](https://github.com/luisfelipeluis49/blood-pdf/issues/44) |
| [0.2.10](https://github.com/luisfelipeluis49/blood-pdf/milestone/12) | `@container` | [#46](https://github.com/luisfelipeluis49/blood-pdf/issues/46) |

**Packages,** each with its own versions, whenever they are ready: smaller photos and AVIF ([#48](https://github.com/luisfelipeluis49/blood-pdf/issues/48)).

**All the time:** comparing real pages with Chromium ([#50](https://github.com/luisfelipeluis49/blood-pdf/issues/50)), random documents every night, and keeping the package small ([#51](https://github.com/luisfelipeluis49/blood-pdf/issues/51)). A feature first looks for its bytes in what is there.

## Not planned

[The overview](https://github.com/luisfelipeluis49/blood-pdf/issues/28) lists what we leave out until somebody needs it, and what is different on purpose.
