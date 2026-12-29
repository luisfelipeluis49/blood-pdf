# blood-pdf-math

Pure-JavaScript MathML Core preprocessor for [@pdfs/blood-pdf](https://github.com/luisfelipeluis49/blood-pdf). Converts inline and display `<math>` elements into crisp HTML+CSS and inline SVG layout — zero WebAssembly cost in the core engine.

```sh
npm install @pdfs/blood-pdf @pdfs/blood-pdf-math
deno add jsr:@pdfs/blood-pdf jsr:@pdfs/blood-pdf-math
```

```js
import { pdf } from "@pdfs/blood-pdf";
import { math } from "@pdfs/blood-pdf-math";

const html = `
  <p>Quadratic formula:</p>
  <math display="block">
    <mi>x</mi><mo>=</mo>
    <mfrac>
      <mrow><mo>-</mo><mi>b</mi><mo>±</mo><msqrt><msup><mi>b</mi><mn>2</mn></msup><mo>-</mo><mn>4</mn><mi>a</mi><mi>c</mi></msqrt></mrow>
      <mrow><mn>2</mn><mi>a</mi></mrow>
    </mfrac>
  </math>
`;

const bytes = await pdf(math(html), { tagged: true });
```

## Supported MathML Core elements

- Layout & tokens: `<math display="block|inline">`, `<mrow>`, `<mi>` (italic single-char, upright multi-char), `<mn>`, `<mo>` (operator spacing, minus sign normalization, stretchy SVG delimiters `()[]{}|‖⟨⟩⌈⌉⌊⌋`), `<mtext>`, `<ms>`, `<mspace>`, `<mstyle>`, `<mpadded>`, `<mphantom>`, `<menclose>`, `<merror>`
- Scripts & structures: `<mfrac>` (`linethickness`, `bevelled`, `numalign`/`denomalign`), `<msqrt>`, `<mroot>`, `<msup>`, `<msub>`, `<msubsup>`, `<munder>`, `<mover>`, `<munderover>` (with inline movable limits), `<mmultiscripts>` (`<mprescripts/>`, `<none/>`), `<mtable>`/`<mtr>`/`<mtd>` (matrices, determinants, cases, alignment, lines, frame), `<mfenced>`
- `mathvariant`: `normal`, `bold`, `italic`, `bold-italic`, `sans-serif`, `bold-sans-serif`, `sans-serif-italic`, `sans-serif-bold-italic`, `monospace`, `double-struck`, `fraktur`, `bold-fraktur`, `script`, `bold-script`

Note: Unicode Mathematical Alphanumeric Symbols (`ℝ`, `ℕ`, `ℤ`, `ℂ`, script, fraktur) need a math font such as STIX Two Math or DejaVu Math TeX Gyre in `@font-face` / `fonts` to print glyphs outside Latin-1. Pass `{ unicodeMathVariant: false }` to keep ASCII characters with CSS classes instead.

## API

- `math(html, options?)` — replaces `<math>...</math>` inside HTML (skipping comments, `<script>`, `<style>`, `<textarea>`, `<title>`, `<pre>`, and `<code>`) and injects `<style data-blood-math>` when at least one `<math>` is found.
- `renderMathML(mathml, options?)` — converts a single MathML fragment without injecting `<style>`.
- `MATH_CSS` / `mathStyles(prefix?)` — the stylesheet for manual injection when `{ injectStyle: false }`.

## License

MIT ([LICENSE](LICENSE)).
