// The guide: a run of blood beside the contents goes down to what you are reading, and every example can be copied.
import { BLOOD, drip, fit, still, whileSeen } from "./kit.js";
import { copy } from "./small.js";

export default function guide(el) {
  for (const pre of el.querySelectorAll("pre")) {
    const box = document.createElement("div"), button = document.createElement("button");
    box.className = "snip"; button.type = "button"; button.className = "snip-copy"; button.dataset.copy = pre.textContent;
    button.innerHTML = '<span class="copy-say">Copy</span>';
    pre.before(box); box.append(pre, button); copy(button);
  }
  const toc = el.querySelector(".toc"), canvas = toc.querySelector("canvas"), links = [...toc.querySelectorAll("a")], places = links.map((a) => document.getElementById(a.hash.slice(1)));
  let len = 0, v = 0, here;
  const paint = (t, dt) => {
    if (!canvas.style.height) canvas.style.height = toc.scrollHeight + "px";
    let i = places.findLastIndex((p) => p.getBoundingClientRect().top < innerHeight * 0.4);
    if (scrollY + innerHeight > document.querySelector(".foot").offsetTop + 80) i = links.length - 1; // the last ones are too short to get that far up
    const a = links[Math.max(0, i)];
    if (a !== here) {
      here?.removeAttribute("aria-current"); here = a; a.setAttribute("aria-current", "true");
      const y = a.offsetTop; // the contents can be higher than the screen
      if (y < toc.scrollTop + 40 || y > toc.scrollTop + toc.clientHeight - 80) toc.scrollTo({ top: y - toc.clientHeight / 2, behavior: still.matches ? "auto" : "smooth" });
    }
    if (!canvas.clientWidth) return; // on a small screen there is none
    const to = a.offsetTop + a.offsetHeight / 2 + 7;
    v += ((to - len) * 60 - v * 12) * dt; len = still.matches ? to : Math.max(0, len + v * dt);
    const { c, w, h } = fit(canvas);
    c.clearRect(0, 0, w, h); c.fillStyle = BLOOD; c.beginPath();
    drip(c, w / 2, 0, len, 17 / Math.min(1.3, Math.max(0.8, 1 + v * 0.0006)), 166.7, 0, 0.6);
    c.fill();
  };
  if (still.matches) { const on = () => paint(0, 0.016); on(); addEventListener("scroll", on, { passive: true }); return () => removeEventListener("scroll", on); }
  return whileSeen(el, paint);
}
