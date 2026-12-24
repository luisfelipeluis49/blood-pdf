// The roadmap: one glass pipe winds past all steps. It is full as far as the work is done; the rest is waiting for it.
import { BLOOD, clamp, fit, lerp, smooth, still, whileSeen } from "./kit.js";

export default function road(el) {
  const canvas = el.querySelector("canvas"), steps = [...el.querySelectorAll(".step")];
  let filled = 0, seen = 0, points = [], made = "";
  /** The pipe as a list of points, 6 px apart: down past each step, then over to the other side. */
  const lay = (w, h) => {
    const box = canvas.getBoundingClientRect(), narrow = w < 820, spots = steps.map((s, i) => { const r = s.getBoundingClientRect(), y = r.top - box.top; return { y: y + 40, bottom: y + r.height, x: narrow ? 30 : w / 2 + (i % 2 ? -1 : 1) * Math.min(110, w * 0.09) }; });
    const list = [];
    const curve = (a, b, c, d) => { const n = Math.ceil(Math.hypot(d[0] - a[0], d[1] - a[1]) / 6) + 4; for (let i = list.length ? 1 : 0; i <= n; i++) { const t = i / n, u = 1 - t; list.push([0, 1].map((k) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k])); } };
    // it comes in at the top on the right, keeps clear of the words, and turns to the first step below them
    const side = narrow ? w - 34 : w * 0.8, words = el.querySelector(".page-head p").getBoundingClientRect().bottom - box.top - (narrow ? -6 : 70);
    let p = [side, words];
    curve([side, -60], [side, 0], [side, words / 2], p);
    for (const s of spots) { const q = [s.x, s.y], m = (q[1] - p[1]) * 0.5; curve(p, [p[0], p[1] + m], [q[0], q[1] - m], q); p = q; s.at = list.length - 1; }
    curve(p, [p[0], lerp(p[1], h, 0.5)], [w / 2, lerp(p[1], h, 0.5)], [w / 2, h + 40]);
    points = list; steps.forEach((s, i) => (s.at = spots[i].at));
  };
  const stroke = (c, from, to, top, view) => { c.beginPath(); let on = false; for (let i = Math.max(0, from | 0); i <= Math.min(points.length - 1, to); i++) { const [x, y] = points[i]; if (y < top - 60 || y > top + view + 60) { on = false; continue; } on ? c.lineTo(x, y) : c.moveTo(x, y); on = true; } c.stroke(); };
  const paint = (t, dt) => {
    const rect = el.getBoundingClientRect(), top = clamp(-rect.top, 0, Math.max(0, rect.height - innerHeight)), narrow = innerWidth < 820, wide = narrow ? 18 : 30;
    canvas.style.height = rect.height + "px";
    const key = `${rect.width}x${Math.round(rect.height)}`;
    if (made !== key) { made = key; lay(rect.width, rect.height); }
    canvas.style.height = Math.min(innerHeight, rect.height) + "px"; canvas.style.transform = `translateY(${top}px)`;
    const { c, w, h } = fit(canvas), last = steps.filter((s) => s.classList.contains("done")).at(-1), goal = last ? last.at : 0;
    // how much of the pipe has been drawn follows the reader, how much is full stops at what is done
    const line = innerHeight * 0.86 - rect.top; let reach = points.findIndex((p) => p[1] > line); if (reach < 0) reach = points.length;
    seen = still.matches ? points.length : Math.max(seen, seen + (reach - seen) * Math.min(1, dt * 5));
    const full = Math.min(goal + 7, seen); filled = still.matches ? goal + 7 : filled + (full - filled) * Math.min(1, dt * 1.6);
    c.clearRect(0, 0, w, h); c.save(); c.translate(0, -top); c.lineCap = "round"; c.lineJoin = "round";
    c.strokeStyle = "#151412"; c.lineWidth = wide + 7; stroke(c, 0, seen, top, h);
    c.strokeStyle = "#efede7"; c.lineWidth = wide; stroke(c, 0, seen, top, h);
    // blood, with a front that swings, and bubbles in it
    c.strokeStyle = BLOOD; c.lineWidth = wide - 7; const front = filled + (still.matches ? 0 : 1.6 * Math.sin(t * 2.1)); stroke(c, 0, front, top, h);
    c.fillStyle = "rgba(255,190,180,.75)";
    for (let i = 0; i < 9 && !still.matches; i++) { const at = (i * 0.111 + t * 0.045) % 1, p = points[Math.floor((1 - at) * Math.max(0, front - 6))]; if (p) { c.beginPath(); c.arc(p[0] + Math.sin(t * 2 + i * 2) * wide * 0.16, p[1], 1.6 + (i % 3), 0, 7); c.fill(); } }
    c.strokeStyle = "rgba(255,255,255,.55)"; c.lineWidth = Math.max(2, wide * 0.09); c.translate(-wide * 0.2, 0); stroke(c, 0, seen, top, h); c.translate(wide * 0.2, 0);
    // a valve at every step
    for (const s of steps) {
      if (s.at > seen) continue;
      const [x, y] = points[s.at], k = smooth((seen - s.at) / 26), done = s.classList.contains("done"), r = (wide * 0.5 + 11) * (0.6 + 0.4 * k);
      c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = done ? BLOOD : "#efede7"; c.fill(); c.lineWidth = 3.5; c.strokeStyle = "#151412"; c.stroke();
      c.save(); c.translate(x, y); c.rotate(done ? Math.PI / 2 * k : 0); c.beginPath(); c.moveTo(-r * 0.5, 0); c.lineTo(r * 0.5, 0); c.lineWidth = 5; c.strokeStyle = done ? "#efede7" : "#151412"; c.stroke(); c.restore();
      s.classList.toggle("seen", k > 0.05);
    }
    c.restore();
  };
  el.classList.add("moves");
  if (still.matches) { const on = () => { paint(0, 0.016); }; for (const s of steps) s.classList.add("seen"); on(); addEventListener("scroll", on, { passive: true }); addEventListener("resize", on); return () => { removeEventListener("scroll", on); removeEventListener("resize", on); }; }
  return whileSeen(el, paint);
}
