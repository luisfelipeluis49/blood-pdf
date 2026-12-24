// About 300 pages, printed on the spot, fly out in one stream. Every sheet shows a page of that PDF.
import { clamp, easeOut, fit, near, rnd, still, whileSeen } from "./kit.js";
import { novel } from "./docs.js";
import { draw, inKb, inMs, open, print } from "./printer.js";

export default function river(el) {
  const canvas = el.querySelector("canvas"), pagesText = el.querySelector(".river-pages"), msText = el.querySelector(".river-ms"), say = el.querySelector(".river-say"), button = el.querySelector("button");
  let sheets = [], faces = [], born = -1, stop = () => {}, over = false, flow = 0, scroll = scrollY, push = 0, doc;

  async function go() {
    button.disabled = true;
    const html = novel(), out = await print(html, { compress: false }, 5);
    if (over) return;
    doc?.loadingTask.destroy();
    doc = await open(out.bytes);
    const n = doc.numPages;
    faces = [];
    for (let i = 0; i < 6; i++) faces.push(await draw(doc, ((i * 7) % n) + 1, 170, 1.5));
    if (over) return;
    pagesText.textContent = `${n} pages`; msText.textContent = `in ${inMs(out.ms)}`;
    say.textContent = `A novel’s worth of text, set and written as one PDF of ${inKb(out.bytes.length)} on your device, just now.`;
    sheets = Array.from({ length: n }, (_, i) => ({ i, off: (rnd(i * 1.3) - 0.5) ** 3 * 4, spin: rnd(i * 2.7) * 6.3, tilt: rnd(i * 4.1) - 0.5 }));
    born = -1; button.disabled = false; button.hidden = false;
    // the other pages follow while the sheets fly
    const mine = doc;
    for (let p = 2; p <= Math.min(n, 90) && !over && mine === doc; p++) { faces.push(await draw(doc, p, 170, 1.5)); await new Promise((r) => (globalThis.requestIdleCallback ?? setTimeout)(r)); }
    if (still.matches) paint(4, 0);
  }

  /** The path of the stream as [x, y, how near]: small in the top left, over to the right, once round in a loop, and out at the lower right, close to the reader. The words have the lower left for themselves. */
  const WIDE = [[-0.08, 0.05, 0.05], [0.12, 0.2, 0.15], [0.32, 0.23, 0.3], [0.5, 0.15, 0.45], [0.7, 0.13, 0.55], [0.87, 0.27, 0.6], [0.85, 0.5, 0.5], [0.7, 0.56, 0.45], [0.61, 0.42, 0.55], [0.7, 0.3, 0.75], [0.86, 0.5, 0.95], [0.84, 0.82, 1.15], [0.78, 1.2, 1.35]];
  const TALL = [[-0.15, 0.02, 0.2], [0.25, 0.1, 0.4], [0.7, 0.1, 0.55], [0.88, 0.22, 0.6], [0.6, 0.34, 0.6], [0.25, 0.36, 0.65], [0.16, 0.24, 0.75], [0.45, 0.19, 0.95], [0.78, 0.34, 1.15], [0.62, 0.5, 1.3], [0.95, 0.58, 1.45], [1.45, 0.56, 1.6]];
  const path = (spots, u, w, h) => {
    const p = spots, m = u * (p.length - 1), i = Math.min(p.length - 2, Math.floor(m)), f = m - i, at = (k) => { const a = p[Math.max(0, i - 1)][k], b = p[i][k], c = p[i + 1][k], d = p[Math.min(p.length - 1, i + 2)][k]; return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f * f * f); };
    return [at(0) * w, at(1) * h, at(2)];
  };
  function paint(t, dt) {
    if (born < 0) born = t;
    const { c, w, h } = fit(canvas, 1.5), age = still.matches ? 4 : t - born, dy = scrollY - scroll;
    scroll = scrollY; push += (clamp(dy * 0.012, -1.2, 1.2) - push) * Math.min(1, dt * 4);
    flow += dt * (0.017 + push * 0.12) * (still.matches ? 0 : 1);
    c.clearRect(0, 0, w, h);
    if (!sheets.length || !faces.length) return;
    const n = sheets.length, spots = w > h ? WIDE : TALL, size = clamp(w * 0.078, 50, 124), items = [];
    for (const s of sheets) {
      const life = age - s.i * (1.7 / n); // all are out after 1.7 seconds
      if (life < 0) continue;
      let u = (((1 - s.i / n + flow) % 1) + 1) % 1;
      const out = easeOut(life / 1.5, 3); u *= out;
      const [x, y, z] = path(spots, u, w, h), [x2, y2] = path(spots, Math.min(1, u + 0.004), w, h), yaw = Math.sin(t * 0.9 + s.spin + u * 9) * 0.9 + 0.35;
      items.push({ s, x: x + s.off * size * 1.4, y: y + s.off * size * 2.6 + Math.sin(t * 1.3 + s.spin) * 5, z: z + s.off * 0.3, turn: Math.atan2(y2 - y, x2 - x) * 0.55 + s.tilt * 0.5, yaw, life });
    }
    items.sort((a, b) => a.z - b.z);
    for (const q of items) {
      const f = faces[q.s.i % faces.length], k = size * (0.5 + 0.72 * q.z) / f.width, sx = Math.cos(q.yaw), dark = clamp(0.34 - q.z * 0.3 + Math.abs(q.yaw) * 0.1, 0, 0.5), a = c.getTransform();
      c.translate(q.x, q.y); c.rotate(q.turn); c.transform(k * Math.max(0.12, Math.abs(sx)), Math.sin(q.yaw) * 0.16 * k, 0, k, 0, 0);
      c.fillStyle = "rgba(60,0,8,.22)"; c.fillRect(-f.width / 2 + 7, -f.height / 2 + 12, f.width, f.height);
      c.drawImage(f, -f.width / 2, -f.height / 2);
      if (dark > 0.02) { c.fillStyle = `rgba(70,4,12,${dark})`; c.fillRect(-f.width / 2, -f.height / 2, f.width, f.height); }
      c.setTransform(a);
    }
  }
  button.hidden = true;
  button.addEventListener("click", go);
  near(el, "-25%").then(async () => { if (over) return; await go(); if (!over && !still.matches) stop = whileSeen(canvas, paint); }).catch((e) => { say.textContent = `This didn’t print: ${e.message}`; });
  return () => { over = true; stop(); doc?.loadingTask.destroy(); };
}
