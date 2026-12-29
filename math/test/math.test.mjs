import assert from "node:assert/strict";
import { test } from "node:test";
import { math, MATH_CSS, mathStyles, renderMathML } from "../js/mod.js";
import { pdf } from "../../js/mod.js";
import { read } from "../../test/read.mjs";

test("no-op when HTML has no <math>, and skips raw/code containers and comments", () => {
  const plain = "<!doctype html><body><p>Hello world</p></body>";
  assert.equal(math(plain), plain);
  assert.match(math(plain, { injectStyle: "always" }), /<style data-blood-math>/);

  const skipped = `<p><!-- <math><mi>x</mi></math> --><code><math><mi>y</mi></math></code><pre><math><mi>z</mi></math></pre></p>`;
  assert.equal(math(skipped), skipped);
});

test("block/inline <math>, <mi> italic vs upright, <mn>, <mo> spacing & minus, <mtext>, <mspace>", () => {
  const inline = renderMathML(`<math><mi>x</mi><mo>+</mo><mi>sin</mi><mo>(</mo><mi>y</mi><mo>)</mo><mo>-</mo><mn>1</mn><mtext> units</mtext><mspace width="1em" height="0.5em"/></math>`);
  assert.match(inline, /^<span class="bm-math bm-inline" role="math">/);
  assert.match(inline, /class="bm-mi bm-italic">x</);
  assert.match(inline, /class="bm-mi bm-upright">sin</);
  assert.match(inline, /−/); // ASCII '-' normalized to U+2212
  assert.match(inline, /class="bm-mn">1</);
  assert.match(inline, /class="bm-mtext"> units</);
  assert.match(inline, /class="bm-mspace" style="width:1em;height:0\.5em;"/);

  const block = renderMathML(`<math display="block"><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></math>`);
  assert.match(block, /^<div class="bm-math bm-block" role="math">/);
  assert.match(block, /<sup class="bm-sup"><span class="bm-mn">2<\/span><\/sup>/);
});

test("<mfrac> stacked/linethickness/bevelled, <msqrt>, <mroot>, <msub>, <msubsup>, <munder>, <mover>, <munderover>, <mmultiscripts>", () => {
  const frac = renderMathML(`<math><mfrac linethickness="0"><mi>n</mi><mi>k</mi></mfrac><mfrac bevelled="true"><mn>1</mn><mn>2</mn></mfrac><mfrac linethickness="thick" numalign="left" denomalign="right"><mi>a</mi><mi>b</mi></mfrac></math>`);
  assert.match(frac, /border-top:none;/);
  assert.match(frac, /class="bm-mfrac-bevel"/);
  assert.match(frac, /class="bm-bevel-slash"/);
  assert.match(frac, /border-top:0\.12em solid currentColor;text-align:right;/);
  assert.match(frac, /text-align:left/);

  const rad = renderMathML(`<math><msqrt><msup><mi>x</mi><mn>2</mn></msup><mo>+</mo><mn>1</mn></msqrt><mroot><mi>x</mi><mn>3</mn></mroot></math>`);
  assert.match(rad, /class="bm-rad-svg"/);
  assert.match(rad, /class="bm-root-idx"><span class="bm-mn">3<\/span>/);

  const scripts = renderMathML(`<math display="block"><msub><mi>a</mi><mi>i</mi></msub><msubsup><mi>x</mi><mn>0</mn><mn>2</mn></msubsup><munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><mover><mi>x</mi><mo>^</mo></mover><munder><mi>x</mi><mo>_</mo></munder><mmultiscripts><mi>F</mi><mn>1</mn><none/><mprescripts/><mn>2</mn><none/></mmultiscripts></math>`);
  assert.match(scripts, /class="bm-sub"/);
  assert.match(scripts, /class="bm-subsup"/);
  assert.match(scripts, /class="bm-underover"/);
  assert.match(scripts, /class="bm-uo-over bm-accent"/);
  assert.match(scripts, /class="bm-subsup bm-prescript"/);
  assert.match(scripts, /class="bm-subsup bm-postscript"/);

  // Inline movable-limits operator renders side scripts instead of stacked under/over.
  const inlineSum = renderMathML(`<math display="inline"><munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><mi>i</mi></math>`);
  assert.match(inlineSum, /class="bm-subsup"/);
  assert.doesNotMatch(inlineSum, /class="bm-underover"/);
});

test("<mtable>/<mtr>/<mtd>, stretchy delimiters, <mfenced>, <mstyle>, <mpadded>, <mphantom>, <menclose>, <merror>", () => {
  const mat = renderMathML(`<math display="block"><mo>(</mo><mtable frame="solid" columnlines="solid" rowlines="dashed" columnalign="left right"><mtr><mtd><mn>1</mn></mtd><mtd><mn>2</mn></mtd></mtr><mtr><mtd><mn>3</mn></mtd><mtd><mn>4</mn></mtd></mtr></mtable><mo>)</mo></math>`);
  assert.match(mat, /<svg class="bm-delim"/);
  assert.match(mat, /border:1px solid currentColor;/);
  assert.match(mat, /border-right:1px solid currentColor;/);
  assert.match(mat, /border-bottom:1px dashed currentColor;/);
  assert.match(mat, /text-align:left;/);
  assert.match(mat, /text-align:right;/);

  const misc = renderMathML(`<math><mfenced open="[" close="]" separators=",;"><mi>a</mi><mi>b</mi><mi>c</mi></mfenced><mstyle mathcolor="#0055aa"><mi>z</mi></mstyle><mpadded lspace="0.5em"><mi>p</mi></mpadded><mphantom><mi>h</mi></mphantom><menclose notation="box updiagonalstrike"><mi>k</mi></menclose><merror><mtext>err</mtext></merror></math>`);
  assert.match(misc, /<span class="bm-mo" style="margin-right:0\.2em">,<\/span>/);
  assert.match(misc, /<span class="bm-mo" style="margin-right:0\.2em">;<\/span>/);
  assert.match(misc, /color:#0055aa;/);
  assert.match(misc, /padding-left:0\.5em;/);
  assert.match(misc, /class="bm-mphantom" style="visibility:hidden;"/);
  assert.match(misc, /class="bm-enclose-svg"/);
  assert.match(misc, /class="bm-merror"/);
});

test("mathvariant mapping, options, and prefix customization", () => {
  const mv = renderMathML(`<math><mi mathvariant="bold">v</mi><mi mathvariant="sans-serif">s</mi><mi mathvariant="monospace">m</mi><mi mathvariant="double-struck">R</mi><mi mathvariant="fraktur">g</mi><mi mathvariant="script">L</mi></math>`);
  assert.match(mv, /font-weight:700/);
  assert.match(mv, /font-family:sans-serif/);
  assert.match(mv, /font-family:monospace/);
  assert.match(mv, /ℝ/);
  assert.match(mv, /𝔤/);
  assert.match(mv, /ℒ/);

  const ascii = renderMathML(`<math><mi mathvariant="double-struck">R</mi></math>`, { unicodeMathVariant: false });
  assert.match(ascii, /data-mathvariant="double-struck"/);
  assert.match(ascii, />R</);

  const prefixed = math(`<p><math><mi>x</mi></math></p>`, { prefix: "mx" });
  assert.match(prefixed, /\.mx-math\{/);
  assert.match(prefixed, /class="mx-math mx-inline"/);
  assert.equal(mathStyles("bm"), MATH_CSS);

  const noStyle = math(`<p><math><mi>x</mi></math></p>`, { injectStyle: false });
  assert.doesNotMatch(noStyle, /<style/);
});

test("XSS safety, entities, and deep nesting guard", () => {
  const hostile = `<math mathcolor="red;background:url(javascript:alert(1))" mathsize="expression(1)"><mtext>&lt;script&gt;alert(1)&lt;/script&gt;</mtext><mi>&alpha;&infin;</mi></math>`;
  const out = renderMathML(hostile);
  assert.doesNotMatch(out, /<script>/);
  assert.doesNotMatch(out, /javascript:/);
  assert.doesNotMatch(out, /expression\(/);
  assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(out, /α∞/);

  const deep = "<math>" + "<mrow>".repeat(200) + "<mi>x</mi>" + "</mrow>".repeat(200) + "</math>";
  assert.doesNotThrow(() => renderMathML(deep));
});

test("renders quadratic formula, summation, matrix, and roots cleanly in blood-pdf", async () => {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{font:14px Georgia,serif;margin:40px}</style></head><body>
    <h1>MathML Test</h1>
    <p>Inline: <math><mi>a</mi><msup><mi>x</mi><mn>2</mn></msup><mo>+</mo><mi>b</mi><mi>x</mi><mo>+</mo><mi>c</mi><mo>=</mo><mn>0</mn></math></p>
    <math display="block">
      <mi>x</mi><mo>=</mo>
      <mfrac>
        <mrow><mo>-</mo><mi>b</mi><mo>&plusmn;</mo><msqrt><msup><mi>b</mi><mn>2</mn></msup><mo>-</mo><mn>4</mn><mi>a</mi><mi>c</mi></msqrt></mrow>
        <mrow><mn>2</mn><mi>a</mi></mrow>
      </mfrac>
    </math>
    <math display="block">
      <mi>A</mi><mo>=</mo>
      <mo>(</mo><mtable><mtr><mtd><mn>1</mn></mtd><mtd><mn>2</mn></mtd></mtr><mtr><mtd><mn>3</mn></mtd><mtd><mn>4</mn></mtd></mtr></mtable><mo>)</mo>
    </math>
    <math display="block">
      <munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><mi>i</mi><mo>=</mo><mfrac><mrow><mi>n</mi><mo>(</mo><mi>n</mi><mo>+</mo><mn>1</mn><mo>)</mo></mrow><mn>2</mn></mfrac>
    </math>
  </body></html>`;
  const processed = math(html);
  const warnings = [];
  const bytes = await pdf(processed, { tagged: true, onWarning: (w) => warnings.push(w) });
  assert.ok(bytes.byteLength > 1000, `expected non-trivial PDF, got ${bytes.byteLength} bytes`);
  assert.deepEqual(warnings.filter((w) => w.code === "unsupported_element" || w.code === "unsupported_svg"), [], JSON.stringify(warnings));
  const text = read(bytes).pages.map((p) => p.text.map((t) => t.s).join("")).join("\n");
  assert.match(text, /MathML Test/);
  assert.match(text, /4ac/);
  assert.match(text, /2a/);
});
