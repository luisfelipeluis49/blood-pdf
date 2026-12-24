// Entry point that Cloudflare's bundler picks by itself.
import wasm from "./blood-pdf.wasm";
import { init, pdf, reserve } from "./engine.js";

export * from "./workers.js";
export { default } from "./workers.js";

init(wasm);

// Render a small document while the Worker starts, which does not count as the CPU time of a request. The engine is
// then compiled and its busiest parts are optimised, so the first request takes about half as long. The document has some
// of everything that is common, and every third PDF is tagged.
const row = "<tr><td>1234<td>Some customer &amp; more<td class=n>$12,345.67</tr>";
const html = `<style>body{font:11px sans-serif;color:#223}h2{margin:12px 0 4px}table{width:100%;border-collapse:collapse}
td{padding:4px 6px;border-bottom:1px solid #ddd}tr:nth-child(even){background:#f4f6fa}td+td{border-left:1px solid #eee}.n{text-align:right;font-weight:bold}.c{display:flex;gap:8px;padding:6px;
border:1px solid #ccc;border-radius:4px;background:#eef}</style>${`<h2>Title</h2><p>${"The quick brown fox jumps over the lazy dog, "
  .repeat(12)}<b>and</b> more</p><div class=c><div>One</div><div>Two</div></div><ul><li>Item</ul>`.repeat(12)}<table>${row.repeat(200)}</table>`;
for (let k = 0; k < 12; k++) await pdf(html, { printBackground: true, tagged: k % 3 > 1 });
reserve(24 << 20);
