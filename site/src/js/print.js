// "Print this page": the text of the page goes through the engine.
import { FACES, inKb, inMs, link, print } from "./printer.js";

const CSS = `${FACES}@page{size:A4;margin:2cm 2.2cm;@bottom-right{content:counter(page) " / " counter(pages);font:9pt Bricolage}}body{font:10.5pt/1.5 Bricolage;color:#151412}h1{font:800 34pt Unbounded;letter-spacing:-1.5px;color:#c2101e;margin:0 0 1cm}article{margin-top:9mm;border-top:1.5pt solid #c2101e;padding-top:4mm}h2{font:800 20pt Unbounded;letter-spacing:-1px;margin:0}header p{margin:0 0 4mm}h3{font-size:11.5pt;margin:4mm 0 1mm;break-after:avoid}ul{margin:0;padding-left:5mm}code,pre{font:9pt Courier}pre{background:#efede7;padding:3mm}button{display:none}.part + .part{margin-top:18mm}.part h3{font-size:14pt}h4{font-size:11.5pt;margin:4mm 0 1mm;break-after:avoid}pre{white-space:pre-wrap}pre *{font:inherit}table{width:100%;border-collapse:collapse;font-size:9.5pt}th,td{border-bottom:.5pt solid #bbb;padding:1.5mm 3mm 1.5mm 0;text-align:left;vertical-align:top}.right{text-align:right}a{color:inherit;text-decoration:none}`;

export default function printer(button) {
  const say = button.parentElement.querySelector(".print-say");
  let url;
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const title = document.querySelector("h1").textContent, html = `<!doctype html><html lang="en"><title>Blood PDF: ${title}</title><style>${CSS}</style><h1>${title}</h1>${document.querySelector(button.dataset.from).innerHTML}`;
      const { bytes, ms } = await print(html, { tagged: true }, 3);
      if (url) URL.revokeObjectURL(url);
      url = link(bytes);
      say.innerHTML = `Printed in ${inMs(ms)}, ${inKb(bytes.length)}. <a target="_blank" href="${url}">Open it</a> or <a download="${button.dataset.name}.pdf" href="${url}">save it</a>.`;
    } catch (e) { say.textContent = `This didn’t print: ${e.message}`; }
    button.disabled = false;
  });
  return () => url && URL.revokeObjectURL(url);
}
