// The sheets on the wall. On wide screens the row moves sideways while the page scrolls; on narrow ones it is a row to swipe.
import { clamp, run, still, whileSeen } from "./kit.js";
import { FACES, draw, link, open, print } from "./printer.js";
import { WALL } from "./docs.js";

export default function wall(el) {
  const row = el.querySelector(".wall-row"), stick = el.querySelector(".wall-stick"), wide = matchMedia("(min-width: 900px)"), urls = [];
  let over = false, x = 0, lean = 0;
  const sheets = WALL.map(([title, about, html]) => {
    const li = document.createElement("li");
    li.innerHTML = `<a target="_blank"><span class="sheet"></span><strong></strong><span class="about"></span></a>`;
    li.querySelector("strong").textContent = title; li.querySelector(".about").textContent = about;
    row.append(li);
    return { li, html };
  });
  const size = () => { el.style.height = wide.matches && !still.matches ? `${innerHeight + Math.max(0, row.scrollWidth - innerWidth) * 1.15}px` : ""; if (!wide.matches || still.matches) row.style.transform = ""; };
  (async () => {
    for (const { li, html } of sheets) {
      if (over) return;
      const { bytes } = await print(html.replace("<style>", `<style>${FACES}`)), doc = await open(bytes), box = li.querySelector(".sheet");
      for (let i = Math.min(3, doc.numPages); i >= 1; i--) box.append(await draw(doc, i, box.clientWidth || 300));
      const url = link(bytes); urls.push(url); li.querySelector("a").href = url;
      li.querySelector("a").setAttribute("aria-label", `${li.querySelector("strong").textContent}. Opens a PDF with ${doc.numPages} ${doc.numPages === 1 ? "page" : "pages"}.`);
      li.classList.add("in"); doc.loadingTask.destroy(); size();
    }
  })().catch((e) => console.error(e));
  size(); addEventListener("resize", size);
  const stop = whileSeen(el, (t, dt) => {
    if (!wide.matches || still.matches) return;
    const k = clamp(-el.getBoundingClientRect().top / (el.offsetHeight - innerHeight)), to = -k * Math.max(0, row.scrollWidth - innerWidth), before = x;
    x += (to - x) * Math.min(1, dt * 9); lean += (clamp((x - before) * 0.16, -7, 7) - lean) * Math.min(1, dt * 7);
    row.style.transform = `translate3d(${x.toFixed(2)}px,0,0)`;
    row.style.setProperty("--lean", lean.toFixed(3) + "deg");
  });
  // whoever walks through with the keyboard gets the sheet into view
  row.addEventListener("focusin", (e) => { if (!wide.matches || still.matches) return; const li = e.target.closest("li"), k = clamp((li.offsetLeft - innerWidth * 0.3) / Math.max(1, row.scrollWidth - innerWidth)); stick.scrollLeft = 0; scrollTo({ top: el.offsetTop + k * (el.offsetHeight - innerHeight), behavior: "smooth" }); });
  return () => { over = true; stop(); removeEventListener("resize", size); for (const u of urls) URL.revokeObjectURL(u); };
}
