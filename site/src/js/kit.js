// What all moving parts share: easing, one clock, water, and the shape of a run of blood.
export const BLOOD = "#c2101e", INK = "#151412", PAPER = "#efede7";
export const COLOUR = { blood: BLOOD, ink: INK, paper: PAPER };
/** Where the site begins. Read once at the start, because the address of the page changes later. */
export const BASE = new URL("./", document.querySelector('script[type="module"][src*="main.js"]').src);
export const still = matchMedia("(prefers-reduced-motion: reduce)");
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (x) => ((x = clamp(x)), x * x * (3 - 2 * x)), easeOut = (x, p = 3) => 1 - (1 - clamp(x)) ** p;
export const rnd = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const noise = (x, seed) => { const i = Math.floor(x), f = x - i; return lerp(rnd(i + seed * 57.3), rnd(i + 1 + seed * 57.3), f * f * (3 - 2 * f)) * 2 - 1; };

// ---------- one clock ----------
const running = new Set();
let frame = 0, before = 0;
function tick(now) {
  const dt = Math.min(0.05, (now - before) / 1000 || 0.016);
  before = now;
  for (const f of running) f(now / 1000, dt);
  frame = running.size ? requestAnimationFrame(tick) : 0;
}
export function run(f) { running.add(f); if (!frame) { before = performance.now(); frame = requestAnimationFrame(tick); } return () => running.delete(f); }
/** Calls f(time, step) on every frame while the element is on the screen. Returns how to stop it. */
export function whileSeen(el, f, margin = "0px") {
  let stop;
  const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) stop ??= run(f); else { stop?.(); stop = undefined; } }, { rootMargin: margin });
  io.observe(el);
  return () => { io.disconnect(); stop?.(); };
}
/** Resolves when the element comes near the screen. */
export const near = (el, margin = "60%") => new Promise((ok) => { const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); ok(); } }, { rootMargin: margin }); io.observe(el); });
/** Keeps a canvas as sharp as the screen. Returns its context, set to CSS pixels, and its size. */
export function fit(canvas, most = 2) {
  const dpr = Math.min(devicePixelRatio || 1, most), w = canvas.clientWidth, h = canvas.clientHeight, W = Math.round(w * dpr), H = Math.round(h * dpr), c = canvas.getContext("2d");
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { c, w, h };
}

// ---------- water ----------
/** A surface of points that pull on each other: poke it and waves run along it. Heights are in pixels, up is positive. */
export class Water {
  constructor(n = 64) { this.n = n; this.y = new Float32Array(n); this.v = new Float32Array(n); }
  poke(u, force, wide = 2) { const m = u * (this.n - 1); for (let i = Math.max(0, Math.floor(m - wide * 3)); i < Math.min(this.n, m + wide * 3 + 1); i++) this.v[i] += force * Math.exp(-(((i - m) / wide) ** 2)); }
  step(dt) {
    const { y, v, n } = this, h = dt / 3;
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < n; i++) v[i] += ((y[i ? i - 1 : 1] + y[i < n - 1 ? i + 1 : n - 2] - 2 * y[i]) * 520 - y[i] * 26 - v[i] * 1.9) * h;
      for (let i = 0; i < n; i++) y[i] += v[i] * h;
    }
  }
  at(u) { const x = clamp(u) * (this.n - 1), i = Math.min(this.n - 2, Math.floor(x)); return lerp(this.y[i], this.y[i + 1], x - i); }
}
/** The slow swell that a surface has when nobody touches it. */
export const swell = (x, t) => 5 * Math.sin(x / 190 + t * 0.9) + 3 * Math.sin(x / 83 - t * 1.3) + 1.5 * Math.sin(x / 41 + t * 1.9);

// ---------- a run of blood ----------
/** How a run gets longer: it oozes out, hesitates, then runs. */
export const creep = (u, seed) => { const a = 0.22 + 0.3 * rnd(seed * 2.3), b = 0.28 + 0.22 * rnd(seed * 4.7); return a * easeOut(u / b, 2) + (1 - a) * smooth((u - b - 0.14 * rnd(seed * 6.1)) / (1 - b - 0.14 * rnd(seed * 6.1))); };
/** Where the middle of a run is, `s` below its start: it leans and wanders a little. */
export const wander = (s, seed) => { const p = 6.283 * rnd(seed * 7.7), l = 100 + 70 * rnd(seed * 4.1); return (rnd(seed * 5.1) - 0.5) * 0.08 * s + (8 + 14 * rnd(seed * 9.3)) * (Math.sin(s / l + p) - Math.sin(p)) * Math.min(1, s / 90); };
/** Adds a run to the path of `c`: it widens into the edge above, is thin and uneven in the middle, and ends in a heavy drop. `up` hides its start behind that edge. */
export function drip(c, x, y, len, wide, seed, up = 30, flare = 1.9) {
  if (len < 1) return;
  const R = wide / 2, tip = R * (0.3 + 0.7 * smooth(len / (wide * 1.1))), bead = Math.min(len, tip * 2.8), neck = Math.max(2.5, R * (0.36 + 0.22 * rnd(seed * 3.3))), rough = Math.ceil((len - bead) / 7), n = rough + 22, left = [], right = [];
  for (let i = 0; i <= n; i++) {
    const e = (i - rough) / 22, s = i < rough ? ((len - bead) * i) / rough : len - bead * (1 - Math.sin((e * Math.PI) / 2)), q = (s - (len - bead)) / bead;
    let half = neck * (1 + 0.25 * noise(s / 46, seed)) + R * flare * Math.exp(-s / (R * 0.75 + 4)) * smooth(len / (R * 1.5));
    if (q > 0) half = q < 0.6 ? lerp(half, tip, smooth(q / 0.6)) : tip * Math.sqrt(Math.max(0, 1 - ((q - 0.6) / 0.4) ** 2));
    const m = x + wander(s, seed);
    left.push([m - half, y + s]); right.push([m + half, y + s]);
  }
  c.moveTo(left[0][0], y - up);
  for (const p of left) c.lineTo(p[0], p[1]);
  for (let i = n; i >= 0; i--) c.lineTo(right[i][0], right[i][1]);
  c.lineTo(right[0][0], y - up);
  c.closePath();
}
