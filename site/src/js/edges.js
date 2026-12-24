// The borders between sections are liquid. "drip": the colour above runs down over the section below. "pool": the colour below stands in the section above. "wave": the same as drip, without runs.
import { COLOUR, Water, clamp, creep, drip, fit, rnd, still, swell, whileSeen } from "./kit.js";

export function edge(canvas) {
  const kind = canvas.dataset.edge, colour = COLOUR[canvas.dataset.colour], water = new Water(72), pool = kind === "pool";
  let scroll = scrollY, pull = 0, runs = [], made = 0;
  const move = (e) => { const r = canvas.getBoundingClientRect(), y = e.clientY - r.top - (pool ? r.height * 0.6 : 24); if (Math.abs(y) < 70) water.poke((e.clientX - r.left) / r.width, clamp(e.movementY * (pool ? -9 : 9), -160, 160), 2.2); };
  addEventListener("pointermove", move, { passive: true });
  const draw = (t, dt) => {
    const { c, w, h } = fit(canvas), top = canvas.getBoundingClientRect().top, dy = scrollY - scroll;
    scroll = scrollY;
    pull += (clamp(Math.abs(dy) * 1.1, 0, 60) - pull) * Math.min(1, dt * 5);
    if (Math.abs(dy) > 2) water.poke(rnd(Math.floor(t * 9)), clamp(dy, -40, 40) * (pool ? -2.2 : 2.2), 7);
    water.step(dt);
    if (made !== w) { // uneven places, widths and lengths, a new set for each width
      made = w; runs = [];
      const n = Math.max(4, Math.round(w / 115));
      for (let i = 0; i < n; i++) { const s = i * 1.9 + colour.charCodeAt(1), big = rnd(s * 2.2) ** 2; runs.push({ x: ((i + 0.15 + 0.7 * rnd(s * 3.3)) / n) * w, len: (0.1 + 0.75 * big) * (h - 60), wide: 18 + 34 * rnd(s * 1.7), seed: s, late: 0.35 * rnd(s * 8.1) }); }
    }
    c.clearRect(0, 0, w, h);
    c.fillStyle = colour;
    c.beginPath();
    const base = pool ? h * 0.6 : 22, up = pool ? h + 2 : -2, line = (x) => base + (pool ? -1 : 1) * (water.at(x / w) + swell(x, t));
    c.moveTo(-2, up);
    for (let x = -2; x <= w + 8; x += 8) c.lineTo(x, line(x));
    c.lineTo(w + 8, up);
    c.closePath();
    if (kind === "drip") {
      const come = still.matches ? 0.8 : (innerHeight - top) / (innerHeight * 1.05);
      for (const r of runs) drip(c, r.x, line(r.x) - 3, creep(clamp((come - r.late) / 0.65), r.seed) * r.len + (come > r.late ? pull * (0.4 + rnd(r.seed)) : 0), r.wide, r.seed);
    }
    c.fill("nonzero");
  };
  if (still.matches) { const once = () => draw(0, 0); once(); addEventListener("resize", once); return () => { removeEventListener("resize", once); removeEventListener("pointermove", move); }; }
  const stop = whileSeen(canvas, draw);
  return () => { stop(); removeEventListener("pointermove", move); };
}
