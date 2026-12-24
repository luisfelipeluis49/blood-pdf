// The documents that the site prints. The first four can be edited, so they are short.
export const EDIT = {
  invoice: `<style>
  @page { size: A5; margin: 1.2cm }
  body { font: 10pt Bricolage; color: #151412 }
  h1 { font: 800 25pt Unbounded; letter-spacing: -1px; margin: 0 }
  header { display: flex; justify-content: space-between; align-items: end }
  table { width: 100%; border-collapse: collapse; margin: 1cm 0 }
  th { text-align: left; border-bottom: 2pt solid }
  td { padding: 6pt 0; border-bottom: .5pt solid #bbb }
  th, td { &:last-child { text-align: right } }
  .sum { font-size: 17pt; font-weight: 800; text-align: right }
</style>
<header>
  <h1>Invoice</h1>
  <p>No. 1042<br>24 December 2026</p>
</header>
<table>
  <tr><th>Item<th>Hours<th>Amount
  <tr><td>Design of the labels<td>12<td>€ 960.00
  <tr><td>Printing, two colours<td>5<td>€ 410.00
  <tr><td>Delivery<td>1<td>€ 38.50
</table>
<p class="sum">€ 1,408.50</p>
<p>Please pay within 14 days. Thank you!</p>`,
  ticket: `<style>
  @page { size: 148mm 74mm; margin: 0 }
  body { margin: 0; height: 74mm; display: grid; color: white;
    grid-template-columns: 1fr 42mm; font: 9pt Bricolage;
    background: linear-gradient(115deg, #c2101e, #4b0510) }
  main { padding: 8mm; display: flex; flex-direction: column;
    justify-content: space-between }
  h1 { font: 800 27pt/1 Unbounded; margin: 0; letter-spacing: -1px }
  aside { background: #efede7; color: #151412; padding: 8mm 6mm;
    border-left: 2pt dashed #c2101e }
  svg { width: 30mm; display: block; margin-top: 4mm }
  b { font-size: 15pt; display: block }
</style>
<main>
  <h1>Night<br>train</h1>
  <p>Lisbon to Madrid<br>Leaves at 21:43, platform 6</p>
</main>
<aside>
  Coach <b>12</b> Seat <b>47 A</b>
  <svg viewBox="0 0 30 10"><path stroke-width="1" stroke="#151412"
    d="M1 0v10M3 0v10M4.500 0v10M8 0v10M9.500 0v10M12 0v10M15 0v10
    M16.500 0v10M20 0v10M21.500 0v10M23 0v10M26 0v10M29 0v10"/></svg>
</aside>`,
  report: `<style>
  @page { size: A4; margin: 2cm; @bottom-right { content: counter(page) " / " counter(pages) } }
  body { font: 11pt/1.45 Bricolage; color: #151412 }
  h1 { font: 800 30pt/1.05 Unbounded; letter-spacing: -1.500px }
  .chart rect { fill: #c2101e } .chart text { font: 9px sans-serif }
  .cols { columns: 2; column-gap: 1cm; text-align: justify }
  table { width: 100%; border-collapse: collapse; break-before: page }
  thead { background: #151412; color: white }
  th, td { padding: 5pt 8pt; text-align: left }
  tbody tr:nth-child(even) { background: #efede7 }
</style>
<h1>A year of printing</h1>
<svg class="chart" viewBox="0 0 400 130" width="100%">
  <rect x="5" y="70" width="80" height="40"/><text x="5" y="124">Spring</text>
  <rect x="105" y="52" width="80" height="58"/><text x="105" y="124">Summer</text>
  <rect x="205" y="30" width="80" height="80"/><text x="205" y="124">Autumn</text>
  <rect x="305" y="6" width="80" height="104"/><text x="305" y="124">Winter</text>
</svg>
<p class="cols">The press ran on 212 days, more than in any year before. Paper got
cheaper in spring, ink did not. Most orders were short: labels, invoices and tickets,
printed on the day they came in. The long ones, three catalogues and one novel, kept
the night shift busy until December.</p>
<table><thead><tr><th>Month<th>Orders<th>Sheets</thead><tbody>
  <tr><td>January<td>31<td>12,400 <tr><td>February<td>28<td>11,150
  <tr><td>March<td>40<td>15,900 <tr><td>April<td>44<td>18,020
</table>`,
  letter: `<style>
  @page { size: A5; margin: 1.5cm }
  body { font: 15pt/1.9 Naskh; color: #151412 }
  h1 { font-size: 30pt; color: #c2101e; margin: 0 }
  li::marker { color: #c2101e }
</style>
<body dir="rtl">
<h1>مرحبا بالعالم</h1>
<p>هذه الرسالة مكتوبة من اليمين إلى اليسار، والحروف متصلة
كما في المتصفح. الرقم 2026 وكلمة PDF في مكانهما الصحيح.</p>
<ol>
  <li>الحبر أحمر
  <li>الورق أبيض
  <li>والملف صغير جدا
</ol>`,
};
for (const k in EDIT) EDIT[k] = EDIT[k].replace(/(\d)\.500\b/g, "$1.5");

const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join("");
const page = (size, css, body) => `<!doctype html><style>@page{size:${size};margin:0}body{margin:0;font:11pt/1.4 Bricolage;color:#151412}h1{font:800 26pt/1.05 Unbounded;letter-spacing:-1px;margin:0}${css}</style>${body}`;

/** The sheets on the wall: [title, what it shows, HTML]. All are about A5. */
export const WALL = [
  ["Heads that repeat", "A long table takes its head along to every page.", page("148mm 210mm", `@page{margin:14mm!important}table{width:100%;border-collapse:collapse}thead th{background:#151412;color:#fff;text-align:left;padding:5pt 7pt}td{padding:4.5pt 7pt;border-bottom:.5pt solid #ccc}tbody tr:nth-child(even){background:#f3efe6}td:last-child,th:last-child{text-align:right;font-variant-numeric:tabular-nums}`,
    `<table><thead><tr><th>Part<th>Shelf<th>In stock</thead><tbody>${rows(58, (i) => `<tr><td>${["Roller", "Gear", "Ink tray", "Belt", "Screw M4", "Lamp", "Feeder"][i % 7]}<td>${"ABCDEF"[i % 6]}${(i * 7) % 40}<td>${((i * 7919) % 900) + 12}`)}</table>`)],
  ["Flex boxes and grid", "Areas, gaps and spans, as in the browser.", page("148mm 210mm", `body{padding:12mm;box-sizing:border-box;height:210mm;display:grid;grid-template:"a a b" 1fr "a a c" 1fr "d e e" 1.3fr "f f g" .7fr / 1fr 1fr 1fr;gap:4mm}div{border-radius:4mm;padding:5mm;display:flex;flex-direction:column;justify-content:space-between;font-size:8.5pt}b{font:800 20pt/1 Unbounded;letter-spacing:-1px}`,
    `<div style="grid-area:a;background:#c2101e;color:#fff"><b style="font-size:42pt">84 %</b>of all orders leave on the day they come in</div><div style="grid-area:b;background:#151412;color:#fff"><b>212</b>days</div><div style="grid-area:c;background:#efede7"><b>3</b>shifts</div><div style="grid-area:d;border:1.5pt solid"><b>19</b>people</div><div style="grid-area:e;background:#efede7"><b style="font-size:34pt">1.2 million</b>sheets of paper</div><div style="grid-area:f;background:#151412;color:#fff"><b>Lisbon</b>since 1998</div><div style="grid-area:g;background:#c2101e;color:#fff"><b>1</b>novel</div>`)],
  ["Gradients and shapes", "Conic, radial and linear, clip paths and blend modes.", page("148mm 210mm", `body{background:#efede7;height:210mm;position:relative}i{position:absolute;display:block}`,
    `<i style="left:14mm;top:14mm;width:120mm;height:120mm;border-radius:50%;background:conic-gradient(from 40deg,#c2101e,#f0a08a,#efede7,#151412,#c2101e)"></i><i style="left:44mm;top:44mm;width:60mm;height:60mm;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff,#efede7 60%)"></i><i style="left:20mm;top:104mm;width:70mm;height:70mm;background:#c2101e;clip-path:polygon(50% 0,100% 100%,0 100%);mix-blend-mode:multiply"></i><i style="left:66mm;top:112mm;width:62mm;height:62mm;border-radius:50%;background:#151412;mix-blend-mode:multiply;opacity:.85"></i><i style="left:14mm;right:14mm;bottom:14mm;height:10mm;background:repeating-linear-gradient(90deg,#151412 0 2mm,transparent 2mm 4mm)"></i>`)],
  ["Right to left", "Arabic with joined letters, and numbers and Latin words in the line.", page("148mm 210mm", `body{font:19pt/1.8 Naskh,Bricolage;padding:16mm;direction:rtl}h1{font:44pt/1.4 Naskh;color:#c2101e;letter-spacing:0}table{width:100%;border-collapse:collapse;font-size:15pt}td{border:1pt solid;padding:2mm 4mm}`,
    `<h1>كتاب الحبر</h1><p>الكتابة من اليمين إلى اليسار، مع أرقام مثل 1042 وكلمات مثل PDF في وسط السطر.</p><table><tr><td>حبر<td>أحمر<td>12<tr><td>ورق<td>أبيض<td>500<tr><td>خيط<td>أسود<td>7</table><p>يبدأ العمل عندما تنام المدينة، وينتهي عندما تصل أول حافلة. في الصباح يكون الكتاب جاهزا.</p>`)],
  ["Columns and page numbers", "Justified columns, a large first letter, and margins with a title and numbers.", page("148mm 210mm", `@page{margin:16mm!important;@bottom-center{content:"Page " counter(page) " of " counter(pages);font:9pt Bricolage}@top-left{content:"The catalogue";font:9pt Bricolage}}.c{columns:2;column-gap:8mm;text-align:justify;font-size:9.5pt}.c:first-letter{font:800 44pt/.8 Unbounded;float:left;color:#c2101e;margin:1.5mm 2mm 0 0}`,
    `<h1>On paper</h1><div class="c">${"Paper remembers. A sheet that was folded once will always fold there again, and ink that has dried stays where the press put it. That is why people still print what matters to them: a contract, a ticket, the last page of a novel. ".repeat(15)}</div>`)],
  ["Drawings", "SVG charts take their colours from the page’s CSS.", page("148mm 210mm", `body{background:#efede7;height:210mm;padding:14mm;box-sizing:border-box}.line{fill:none;stroke:#c2101e;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}.under{fill:url(#g)}.grid{stroke:#bbb5a8;stroke-width:.5}text{fill:#777;font:6px sans-serif}`,
    `<h1>Pulse</h1><p>Sheets in an hour, on one day in December</p><svg viewBox="0 0 200 210" width="120mm"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#c2101e" stop-opacity=".7"/><stop offset="1" stop-color="#c2101e" stop-opacity="0"/></linearGradient></defs>${rows(6, (i) => `<line class="grid" x1="0" x2="200" y1="${20 + i * 34}" y2="${20 + i * 34}"/><text x="0" y="${17 + i * 34}">${500 - i * 100}</text>`)}<path class="under" d="M0 170C20 160 30 120 50 124S76 60 96 58s24 60 44 54 30-80 60-84V190H0Z"/><path class="line" d="M0 170C20 160 30 120 50 124S76 60 96 58s24 60 44 54 30-80 60-84"/><circle cx="198" cy="28" r="5" fill="#151412"/></svg>`)],
];

/** One long text of about 300 pages. */
export function novel() {
  const parts = ["The night shift began when the last tram had gone.", "Nobody spoke much, because the press did the talking.", "It took the paper in on one side and gave it back on the other, warm and full of words.", "Somewhere around three the ink ran low, and they sent the youngest to the cellar.", "The rollers turned, the lamps hummed, and the rain went on outside.", "By morning there would be a book where there had been a pile of white sheets.", "She counted the pages twice, as she always did, and got the same number.", "“Again,” said the foreman, and the machine began again."];
  let out = "", n = 0;
  for (let c = 1; c <= 34; c++) {
    out += `<h2>Chapter ${c}</h2>`;
    for (let p = 0; p < 30; p++) { let t = ""; for (let s = 0; s < 6 + ((n * 7) % 6); s++) t += parts[(n * 5 + s * 3 + c) % parts.length] + " "; out += `<p>${t}</p>`; n++; }
  }
  return `<!doctype html><style>@page{size:A5;margin:16mm 15mm}body{font:11pt/1.45 Times}p{margin:0;text-indent:1.5em;text-align:justify}h2{break-before:page;font-size:20pt;margin:12mm 0 8mm}</style>${out}`;
}
