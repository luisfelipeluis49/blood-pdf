// The small things: the menu, copying a command, and tabs.
import { still } from "./kit.js";

let last; // where the blob was on the page before, so that it flows from there
export function nav(el) {
  const blob = el.querySelector(".nav-blob"), here = el.querySelector(`[data-to="${document.body.dataset.page}"]`);
  here?.setAttribute("aria-current", "page");
  const to = (a, time = 0.5) => {
    if (!a) return;
    const x = a.offsetLeft, w = a.offsetWidth, from = last ?? { x, w };
    last = { x, w };
    blob.style.cssText = `left:${x}px;width:${w}px`;
    if (still.matches || (from.x === x && from.w === w)) return;
    // it stretches over both places before it lets go of the first
    const l = Math.min(x, from.x), r = Math.max(x + w, from.x + from.w);
    blob.animate([{ left: from.x + "px", width: from.w + "px", borderRadius: "99px" }, { left: l + "px", width: r - l + "px", borderRadius: "40px / 14px", offset: 0.45 }, { left: x + "px", width: w + "px", borderRadius: "99px" }], { duration: time * 1000, easing: "cubic-bezier(.5,0,.2,1)" });
  };
  to(here, 0.7);
  document.fonts.ready.then(() => { last = undefined; to(here); });
  const over = (e) => { const a = e.target.closest("a"); if (a) to(a); }, out = () => to(here);
  el.addEventListener("pointerover", over); el.addEventListener("pointerleave", out);
  const resize = () => { last = undefined; to(here); };
  addEventListener("resize", resize);
  return () => removeEventListener("resize", resize);
}

export function copy(el) {
  const say = el.querySelector(".copy-say");
  let back;
  el.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(el.dataset.copy); say.textContent = "Copied"; } catch { say.textContent = "Select it to copy"; }
    el.classList.remove("done"); void el.offsetWidth; el.classList.add("done");
    clearTimeout(back); back = setTimeout(() => { say.textContent = "Copy"; el.classList.remove("done"); }, 1800);
  });
}

/** With data-address, the address names the open panel: /compare/#weasyprint. */
export function tabs(el) {
  const all = [...el.querySelectorAll('[role="tab"]')];
  const pick = (t, focus) => {
    for (const b of all) { const on = b === t; b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; document.getElementById(b.getAttribute("aria-controls")).hidden = !on; }
    if (focus) t.focus();
  };
  const named = "address" in el.dataset;
  const choose = (t, focus) => { pick(t, focus); if (!named) return; el.classList.add("moves-in"); history.replaceState(history.state, "", "#" + t.getAttribute("aria-controls")); };
  el.addEventListener("click", (e) => { const t = e.target.closest('[role="tab"]'); if (t) choose(t); });
  el.addEventListener("keydown", (e) => { const i = all.indexOf(e.target), d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (i >= 0 && d) choose(all[(i + d + all.length) % all.length], true); });
  if (!named) return;
  const open = () => { const t = all.find((b) => "#" + b.getAttribute("aria-controls") === location.hash); if (t) { pick(t); document.getElementById(location.hash.slice(1)).scrollIntoView(); } };
  open();
  addEventListener("hashchange", open);
  return () => removeEventListener("hashchange", open);
}
