# blood-pdf

HTML and CSS to PDF as one small WebAssembly module, written in Blood (`src/`), with a JavaScript package around it (`js/`). The aim is to be correct first, then small, then fast, and simple throughout.

Blood is new, so you probably don't know it. Read `share/skill/references/language.md` in the toolchain's folder (`~/.blood/toolchains/v0.0.23/`) before you write any; `errors.md` and `traps.md` beside it explain compiler messages and crashes.

`webp/` is a package of its own, `@pdfs/blood-pdf-webp`: a decoder that turns WebP into PNG before the engine sees it. `node tools/build.mjs --from webp` builds it, and its tests are in `webp/test/`. `photos/` is the same for `@pdfs/blood-pdf-photos`, which makes JPEG photos smaller. `hyphens/` is `@pdfs/blood-pdf-hyphens`, all JavaScript: `node hyphens/build.mjs` makes its files in `lang/`, and `node hyphens/test/record.mjs` compares its words with Chromium. `avif/` is `@pdfs/blood-pdf-avif`: `node avif/build.mjs` fetches dav1d, leaves out what only videos need and changes a few places. When you update dav1d or change them, compare with an untouched dav1d; `avif/test/compare.mjs` compares with Chromium. `harfbuzz/` is `@pdfs/blood-pdf-harfbuzz`, wrapping `harfbuzzjs/dist/harfbuzz.wasm` for complex script shaping. `math/` is `@pdfs/blood-pdf-math`, a pure-JavaScript MathML Core preprocessor.

The examples in `README.md` and `docs/moving.md` run in CI as they stand there: `npm ci --prefix docs && npm test --prefix docs`, after building both packages. The libraries they need stay in `docs/package.json`.

`site/` is the website, https://luis-silva.me/blood-pdf/: `node site/build.mjs --serve` builds it into `site/dist/` and shows it. Its changelog and roadmap come from `CHANGELOG.md` and `ROADMAP.md`, its guide from `README.md` and `docs/moving.md`, its page of comparisons from `docs/compare.md` (every chapter is a tab; `tools/others.mjs` measures the times), and its sheets are printed by the engine in the browser. CI puts it online with every push to `main`. The build gives links to other sites a new tab, and stops at links that lead nowhere.

## A change is done when

- `blood check .`, `npm run build` and `npm test` pass. The tests use the built wasm, so build first.
- it has a test. For layout that is a document in `test/cases/`. `node tools/compare.mjs --save file.html` records where Chromium puts each word, so look at Chromium's PDF before you record it: the page itself may be wrong.
- code that reads documents, images or fonts has been through `node test/fuzz.mjs 60`.
- you know what it did to the size of the wasm and, for layout or painting, to `node tools/bench.mjs`. Say both in the commit message when they move.

## Why some things are the way they are

- Chromium's print output decides what is right, not the CSS specification and not lambda-pdf, because people compare with what their browser prints.
- Size counts as much as features: `test/package.test.mjs` limits the package. Something rare that costs more than about 500 bytes has to earn its place.
- The library's `push` is inlined at every call and takes far more room than a call, so lists grow through the shared helpers in `core.blood` (`push_item`, `push_line`, `add`, `add_all` and so on).
- Release builds wrap on integer overflow instead of stopping. Layout numbers from a document can be anything, so clamp them where they come in. `node tools/build.mjs out.wasm --debug` makes a build that stops at overflow, and `test/fuzz.mjs --debug out.wasm` uses it.
- Bounds checks stay on, and `wasm-opt` runs without `-tnh` and `-iit`: both change what happens in the checks that keep hostile input harmless.
- `tools/shrink.mjs` edits what the compiler puts out before `clang` sees it: traps, list growth and bounds checks move into shared functions. It stops the build when it no longer finds what it looks for, which a new version of Blood may cause. `--debug` builds leave it out.
- A loop whose length the document controls needs a limit, or one small file can use up a Worker's CPU time. `spend` in `flex.blood` does that for repeated layout.
- After any trap the JavaScript side drops the instance, since its memory may be half written. Results are copied out for the same reason: a view would change under the caller.
- `src/tables.blood` is generated. Change `tools/gen-tables.mjs` and run it, also when you use a new `H_`, `P_` or `K_` name.

## Side by side

Several threads often change the engine at the same time, each for one issue. Then:

- Work in a worktree of your own from `origin/main`. The issue has the plan and says when it is done.
- Keep the diff small and stay within your topic. A bug you find on the way goes into the pull request's text or an issue.
- After a rebase run `node tools/gen-tables.mjs` instead of merging `src/tables.blood`, and set `LIMIT` in `test/package.test.mjs` to the size you measure then.
- Leave `README.md`, `ROADMAP.md`, `CHANGELOG.md` and version numbers alone, and write the sentences they need into the pull request.
- Read the results of tests and fuzzing before you push, never in the same command.
- Measure the old and the new version right after each other, because others use the machine too.
- Open one pull request, get its CI green, and stop there: merging and tagging is the maintainer's.

## Releases

Releases are patches, 0.2.1 after 0.2.0 and so on, and the version never goes beyond 0.2.x. `ROADMAP.md` says what each of the next ones is about. `package.json` and `jsr.json` carry the same number. Pushing a tag `v…` publishes to npm and JSR and can't be undone, so leave that to the maintainer.

**A version is published only after the website shows it.** This goes for every version of every package, in this order:

1. Push to `main`: the notes with the date in `CHANGELOG.md`, the state in `ROADMAP.md`, the version numbers, and what is new in `README.md` and `docs/moving.md`.
2. Wait until all of CI is green, with its job `website`.
3. Open the changelog on the website and see the new version there with its notes.
4. Only then push the tag, on the commit that the website shows.
5. `gh release create <tag> --verify-tag` with the text from `CHANGELOG.md`.

`fonts/`, `webp/`, `photos/`, `hyphens/`, `avif/`, `harfbuzz/` and `math/` are packages of their own, each with its version in its own `package.json` and `jsr.json`, published by the tags `fonts-v…`, `webp-v…`, `photos-v…`, `hyphens-v…`, `avif-v…`, `harfbuzz-v…` and `math-v…`.
