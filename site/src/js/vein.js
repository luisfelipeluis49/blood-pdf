// The changelog: a run of blood goes down beside the releases, as far as you have read.
import { BLOOD, clamp, drip, fit, smooth, still, wander, whileSeen } from "./kit.js";

export default function vein(el) {
  const canvas = el.querySelector(".vein"), items = [...el.querySelectorAll(".release")];
  let len = 0, v = 0;
  const paint = (t, dt) => {
    // the canvas is as high as the screen and moves along, so that a long page doesn't need a huge one
    const box = el.querySelector(".log-in").getBoundingClientRect(), top = clamp(-box.top, 0, Math.max(0, box.height - innerHeight)), to = still.matches ? box.height - 60 : clamp(innerHeight * 0.52 - box.top, 0, box.height - 40);
    canvas.style.transform = `translateY(${top}px)`;
    const { c, w, h } = fit(canvas);
    v += ((to - len) * 40 - v * 11) * dt; len = still.matches ? to : clamp(len + v * dt, 0, box.height);
    c.clearRect(0, 0, w, h); c.save(); c.translate(0, -top); c.fillStyle = BLOOD; c.beginPath();
    const first = items[0].offsetTop + 34, mid = w / 2, seed = 3.7, stretch = clamp(1 + v * 0.0006, 0.85, 1.25);
    // the run itself, and a bead at each release that it has reached
    drip(c, mid, first, Math.max(0, len - first), 22 / stretch, seed, 0, 0);
    c.fill();
    for (const r of items) {
      const y = r.offsetTop + 34, k = smooth((len - y + 6) / 70), waits = r.classList.contains("waiting"), x = mid + (y < len ? wander(y - first, seed) : 0);
      c.beginPath(); c.arc(x, y, 4 + 7 * k * (1 + 0.05 * Math.sin(t * 2 + y)), 0, 7);
      if (waits) { c.fillStyle = "#efede7"; c.fill(); c.lineWidth = 4; c.strokeStyle = BLOOD; c.stroke(); } else { c.fillStyle = k > 0 ? BLOOD : "#cbc6ba"; c.fill(); }
      r.classList.toggle("read", k > 0.4);
    }
    c.restore();
  };
  if (still.matches) { paint(0, 0.016); const on = () => paint(0, 0.016); addEventListener("scroll", on, { passive: true }); return () => removeEventListener("scroll", on); }
  return whileSeen(el, paint);
}
