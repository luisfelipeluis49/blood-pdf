// The race: every bar takes as long as the request did. And the square and the dot, which grow to their size when they are seen.
import { near, run, still } from "./kit.js";

export default function race(el) {
  const lanes = [...el.querySelectorAll(".lane")].map((l) => ({ l, us: +l.dataset.us, them: +l.dataset.them, a: l.querySelector("i"), b: l.querySelector("b") })), longest = Math.max(...lanes.map((l) => l.them)), area = el.querySelector(".weigh-area"), button = el.querySelector("button");
  let stop = () => {}, over = false;
  const at = (ms) => { for (const l of lanes) { l.a.style.width = `max(6px, ${(Math.min(ms, l.us) / longest) * 100}%)`; l.b.style.width = `${(Math.min(ms, l.them) / longest) * 100}%`; l.l.classList.toggle("us-in", ms >= l.us); l.l.classList.toggle("them-in", ms >= l.them); } };
  const go = () => { stop(); if (still.matches) return at(1e9); at(0); const t0 = performance.now() + 350; stop = run(() => { const ms = performance.now() - t0; at(Math.max(0, ms)); if (ms > longest + 50) stop(); }); };
  at(still.matches ? 1e9 : 0);
  if (still.matches) area.classList.add("in");
  button.addEventListener("click", go);
  near(el.querySelector(".lanes"), "-30%").then(() => !over && go());
  near(area, "-30%").then(() => area.classList.add("in"));
  return () => { over = true; stop(); };
}
