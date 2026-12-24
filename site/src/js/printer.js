// blood-pdf makes the PDFs, pdf.js shows them. Both load when the first sheet is needed.
import { BASE as base } from "./kit.js";

let engine, viewer, fonts;

const loadEngine = () => (engine ??= import(new URL("engine/mod.js", base)));
const loadViewer = () => (viewer ??= import(new URL("pdfjs/pdf.min.mjs", base)).then((m) => { m.GlobalWorkerOptions.workerSrc = new URL("pdfjs/pdf.worker.min.mjs", base).href; return m; }));
const loadFonts = () => (fonts ??= Promise.all(["bricolage", "bricolage-bold", "unbounded", "noto-naskh-arabic"].map(async (n) => [n + ".woff", new Uint8Array(await (await fetch(new URL(`fonts/print/${n}.woff`, base))).arrayBuffer())])).then(Object.fromEntries));

export const FACES = `@font-face{font-family:Bricolage;src:url(bricolage.woff)}@font-face{font-family:Bricolage;src:url(bricolage-bold.woff);font-weight:800}@font-face{font-family:Unbounded;src:url(unbounded.woff);font-weight:800}@font-face{font-family:Naskh;src:url(noto-naskh-arabic.woff)}`;

/** Prints HTML. Returns { bytes, ms, pages, warnings }; with `times`, ms is the middle of that many runs. */
export async function print(html, options = {}, times = 1) {
  const [{ pdf }, assets] = await Promise.all([loadEngine(), loadFonts()]), warnings = [];
  const o = { tagged: false, preferCSSPageSize: true, printBackground: true, assets, ...options, onWarning: (w) => warnings.push(w.message) };
  let bytes;
  const took = [];
  for (let i = 0; i < times; i++) { const t = performance.now(); bytes = await pdf(html, o); took.push(performance.now() - t); }
  took.sort((a, b) => a - b);
  return { bytes, ms: took[times >> 1], warnings: [...new Set(warnings)] };
}

export async function open(bytes) {
  const { getDocument } = await loadViewer();
  return getDocument({ data: bytes.slice(), standardFontDataUrl: new URL("pdfjs/standard_fonts/", base).href, verbosity: 0 }).promise;
}

/** Draws a page of an open PDF, `width` CSS pixels wide, on a new canvas. */
export async function draw(doc, n, width, dpr = Math.min(devicePixelRatio || 1, 2)) {
  const page = await doc.getPage(n), one = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: (width * dpr) / one.width }), canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

export const link = (bytes) => URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
export const inMs = (ms) => (ms < 0.95 ? ms.toFixed(1) : ms < 9.5 ? String(+ms.toFixed(1)) : Math.round(ms).toLocaleString("en")) + " ms";
export const inKb = (n) => (n < 1e6 ? Math.max(1, Math.round(n / 1000)) + " KB" : (n / 1e6).toFixed(1) + " MB");
