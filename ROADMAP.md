# Roadmap

What comes next, in groups that each become one patch release. The order can change; a group goes out when all of it is tested. Versions stay at 0.2.x.

You need something from further down, or something that isn't here? Say so in its issue, or open one with an example. That moves it up.

| Version | About | Issues |
|---|---|---|
| 0.2.1 | Bugs found after 0.2.0, see below | done on `main` |
| [0.2.2](https://github.com/luisfelipeluis49/blood-pdf/milestone/2) | **Small bugs:** popovers, `<menu>`, text in CSS tables, elliptical corners, ticked checkboxes in PDF/A; more than 64 selectors with `+` or `~` | [#33](https://github.com/luisfelipeluis49/blood-pdf/issues/33), [#34](https://github.com/luisfelipeluis49/blood-pdf/issues/34) |
| [0.2.3](https://github.com/luisfelipeluis49/blood-pdf/milestone/3) | **Layout:** `align-content` with several flex lines, columns that wrap, named pages inside flex boxes, grids and tables | [#35](https://github.com/luisfelipeluis49/blood-pdf/issues/35), [#36](https://github.com/luisfelipeluis49/blood-pdf/issues/36) |
| [0.2.4](https://github.com/luisfelipeluis49/blood-pdf/milestone/4) | **Speed and memory:** 300 pages below 10 ms on Cloudflare, large PNG and GIF images, tagged tables | [#37](https://github.com/luisfelipeluis49/blood-pdf/issues/37), [#38](https://github.com/luisfelipeluis49/blood-pdf/issues/38), [#39](https://github.com/luisfelipeluis49/blood-pdf/issues/39) |
| [0.2.5](https://github.com/luisfelipeluis49/blood-pdf/milestone/5) | **Painting:** `currentColor`, hints and `in oklab` in gradients, fixed backgrounds, image masks, more filters | [#40](https://github.com/luisfelipeluis49/blood-pdf/issues/40), [#41](https://github.com/luisfelipeluis49/blood-pdf/issues/41) |
| [0.2.6](https://github.com/luisfelipeluis49/blood-pdf/milestone/6) | **Fonts:** vowel marks in Hebrew and Arabic, `calt` and `frac`, `.ttc`, CFF2, `font-stretch` | [#42](https://github.com/luisfelipeluis49/blood-pdf/issues/42), [#43](https://github.com/luisfelipeluis49/blood-pdf/issues/43), [#44](https://github.com/luisfelipeluis49/blood-pdf/issues/44) |
| [0.2.7](https://github.com/luisfelipeluis49/blood-pdf/milestone/7) | **Scripts:** Hindi and others, Khmer, Myanmar, Nastaliq, as a package of their own | [#45](https://github.com/luisfelipeluis49/blood-pdf/issues/45) |
| [0.2.8](https://github.com/luisfelipeluis49/blood-pdf/milestone/8) | `@container`, and SVG text along a path | [#46](https://github.com/luisfelipeluis49/blood-pdf/issues/46), [#47](https://github.com/luisfelipeluis49/blood-pdf/issues/47) |

**Packages,** each with its own versions, whenever they are ready: smaller photos and AVIF ([#48](https://github.com/luisfelipeluis49/blood-pdf/issues/48)), hyphenation ([#49](https://github.com/luisfelipeluis49/blood-pdf/issues/49)).

**All the time:** comparing real pages with Chromium ([#50](https://github.com/luisfelipeluis49/blood-pdf/issues/50)), random documents every night, and keeping the package small ([#51](https://github.com/luisfelipeluis49/blood-pdf/issues/51)). A feature first looks for its bytes in what is there.

## 0.2.1

On `main`, not published yet:

- Without a doctype, the first margin inside a flex box, grid, float, inline block or `overflow: hidden` box stays, as in Chromium. Before, the content stood 16 px too high.
- `flex-wrap: wrap-reverse` stacks the lines from the end.
- `safe` and `unsafe` in alignments, such as `justify-content: safe center`.
- `word-break: keep-all`.
- Empty table cells get their tag. Without it, PDF/UA files with one were not valid.
- A document with more than 64 selectors with `+` or `~`, counting those in templates, could stop the engine.
- A small damaged variable font could take more than a second.
- Built with Blood 0.0.22.

## Not planned

[The overview](https://github.com/luisfelipeluis49/blood-pdf/issues/28) lists what we leave out until somebody needs it, and what is different on purpose.
