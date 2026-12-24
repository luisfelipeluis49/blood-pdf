// The editor, and the tray that the sheets come out into.
import { near, still } from "./kit.js";
import { EDIT } from "./docs.js";
import { FACES, draw, inKb, inMs, link, open, print } from "./printer.js";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
/** Colours for tags, quoted text and what stands between <style> tags. */
const paint = (s) => esc(s).replace(/(&lt;\/?)([a-zA-Z][\w-]*)((?:[^>"]|"[^"]*")*)(>)/g, (_, a, tag, rest, z) => `<b>${a}${tag}</b>${rest.replace(/"[^"]*"/g, "<i>$&</i>")}<b>${z}</b>`).replace(/([\w-]+)(?=:\s[^<>\n]*[;}\n])/g, "<u>$1</u>");

export default function press(el) {
  const area = el.querySelector("textarea"), pre = el.querySelector("pre"), tray = el.querySelector(".tray-sheets"), say = el.querySelector(".tray-text"), opener = el.querySelector(".tray-open"), tabs = [...el.querySelectorAll("[data-doc]")];
  let turn = 0, url, wait, over = false;
  const colour = () => { pre.innerHTML = paint(area.value) + "\n"; };

  async function go(feed) {
    const mine = ++turn, html = `<style>${FACES}</style>` + area.value;
    try {
      const out = await print(html, {}, feed ? 9 : 5), doc = await open(out.bytes);
      if (mine !== turn || over) return doc.loadingTask.destroy();
      const first = await doc.getPage(1), v = first.getViewport({ scale: 1 }), box = tray.getBoundingClientRect(), width = Math.min(box.width * 0.86, (box.height * 0.9 * v.width) / v.height, 620), count = Math.min(3, doc.numPages), pages = [];
      for (let i = count; i >= 1; i--) pages.push(await draw(doc, i, width));
      if (mine !== turn || over) return doc.loadingTask.destroy();
      const sheet = document.createElement("div");
      sheet.className = "sheet"; sheet.style.width = width + "px"; sheet.style.aspectRatio = v.width / v.height;
      pages.forEach((c, i) => { const behind = pages.length - 1 - i; c.style.transform = behind ? `translate(${behind * 14}px, ${behind * -12}px) rotate(${behind * 1.6}deg)` : ""; sheet.append(c); });
      const old = [...tray.children];
      tray.append(sheet);
      tray.setAttribute("aria-label", `The printed PDF, ${doc.numPages} ${doc.numPages === 1 ? "page" : "pages"}`);
      if (feed && !still.matches) {
        for (const o of old) o.animate([{ transform: getComputedStyle(o).transform === "none" ? "translate(-50%,-50%)" : getComputedStyle(o).transform }, { transform: `translate(-20%, 90%) rotate(16deg)`, opacity: 1, offset: 0.7 }, { transform: `translate(0%, 150%) rotate(24deg)`, opacity: 0 }], { duration: 620, easing: "cubic-bezier(.5,0,.8,.5)", fill: "forwards" }).finished.then(() => o.remove()).catch(() => {});
        // out of the machine in three pushes, as a printer does it
        sheet.animate([{ clipPath: "inset(100% -20% -20% -20%)", transform: "translate(-50%,-150%)" }, { clipPath: "inset(66% -20% -20% -20%)", transform: "translate(-50%,-116%)", offset: 0.26 }, { clipPath: "inset(62% -20% -20% -20%)", transform: "translate(-50%,-112%)", offset: 0.34 }, { clipPath: "inset(30% -20% -20% -20%)", transform: "translate(-50%,-80%)", offset: 0.58 }, { clipPath: "inset(27% -20% -20% -20%)", transform: "translate(-50%,-77%)", offset: 0.66 }, { clipPath: "inset(-20%)", transform: "translate(-50%,-47%)", offset: 0.92 }, { clipPath: "inset(-20%)", transform: "translate(-50%,-50%)" }], { duration: 900, easing: "ease-out" });
      } else for (const o of old) o.remove();
      const next = link(out.bytes);
      if (url) setTimeout(URL.revokeObjectURL, 1000, url);
      opener.href = url = next; opener.hidden = false;
      say.textContent = `${doc.numPages} ${doc.numPages === 1 ? "page" : "pages"}, ${inKb(out.bytes.length)}, printed in ${inMs(out.ms)} on your device.${out.warnings.length ? " Left out: " + out.warnings[0] + "." : ""}`.replace("..", ".");
      doc.loadingTask.destroy();
    } catch (e) { if (mine === turn) { say.textContent = `This didn’t print: ${e.message.replace(/^blood-pdf: /, "")}`; } }
  }
  const show = (name) => { for (const t of tabs) t.setAttribute("aria-pressed", t.dataset.doc === name); area.value = EDIT[name]; colour(); area.scrollTop = pre.scrollTop = 0; go(true); };
  const typed = () => { colour(); clearTimeout(wait); wait = setTimeout(go, 160, false); };
  area.addEventListener("input", typed);
  area.addEventListener("scroll", () => { pre.scrollTop = area.scrollTop; pre.scrollLeft = area.scrollLeft; });
  for (const t of tabs) t.addEventListener("click", () => show(t.dataset.doc));
  area.value = EDIT.invoice; colour();
  near(tray, "-15%").then(() => !over && show("invoice"));
  return () => { over = true; clearTimeout(wait); if (url) URL.revokeObjectURL(url); };
}
