// Going from page to page: blood pours over the screen, the next page is put in its place, and the blood runs off. Without JavaScript the links are plain links.
import { BASE, BLOOD, Water, clamp, drip, easeOut, fit, rnd, run, smooth, still, swell } from "./kit.js";

const cache = new Map(), clean = (href) => new URL(href, location.href).href.split("#")[0];
const load = (url) => { if (!cache.has(url)) cache.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); }).then((t) => new DOMParser().parseFromString(t, "text/html")).catch((e) => { cache.delete(url); throw e; })); return cache.get(url); };

/** Pours for `seconds`; k goes from 0 to 1. first = coming in from the top, otherwise running off. */
function pour(canvas, label, seconds, first) {
  return new Promise((done) => {
    const water = new Water(48), t0 = performance.now(), runs = [];
    const n = Math.max(5, Math.round(innerWidth / 105));
    for (let i = 0; i < n; i++) runs.push({ x: (i + 0.15 + 0.7 * rnd(i * 3.1 + t0)) / n, len: 0.06 + 0.4 * rnd(i * 5.3 + t0) ** 1.6, wide: 26 + 46 * rnd(i * 1.7 + t0), seed: i * 1.9 + 2 });
    for (let i = 0; i < 6; i++) water.poke(rnd(i + t0), 130 * (rnd(i * 7 + t0) - 0.5), 4);
    const stop = run((t, dt) => {
      const { c, w, h } = fit(canvas, 1.5), k = clamp((performance.now() - t0) / 1000 / seconds), full = h * 1.12;
      water.step(dt);
      const y = -40 + full * (first ? k ** 1.7 * 0.55 + smooth(k) * 0.45 : smooth(k) * 0.35 + k ** 2.1 * 0.65), line = (x) => y + water.at(x / w) * 1.6 + 3 * swell(x, t * 2);
      c.clearRect(0, 0, w, h);
      c.fillStyle = BLOOD;
      const far = first ? -60 : h + 60, body = new Path2D();
      body.moveTo(-9, far);
      for (let x = -9; x <= w + 9; x += 9) body.lineTo(x, line(x));
      body.lineTo(w + 9, far);
      c.fill(body);
      c.beginPath();
      if (first) for (const r of runs) drip(c, r.x * w, line(r.x * w) - 4, r.len * h * easeOut(k * 1.5), r.wide, r.seed, 60);
      c.fill();
      if (label) { // the name of the next page is a hole in the blood, so it comes and goes with it
        c.save(); c.clip(body); c.fillStyle = "#efede7"; c.textAlign = "center"; c.textBaseline = "middle";
        c.font = `800 ${Math.min(w * 0.115, 170)}px Unbounded`; c.letterSpacing = "-0.035em"; c.fillText(label, w / 2, h / 2 + (first ? (1 - easeOut(k)) * -50 : k * 60)); c.restore();
      }
      if (k >= 1) { stop(); done(); }
    });
  });
}

/** Where a hash or a remembered place is. */
const place = (hash, y) => { const to = hash && document.getElementById(decodeURIComponent(hash.slice(1))); if (to) to.scrollIntoView(); else scrollTo(0, y ?? 0); };

export function pages({ enter, leave }) {
  if (!history.scrollRestoration) return;
  history.scrollRestoration = "manual";
  const icon = document.querySelector('link[rel="icon"]'); icon.href = icon.href; // from here on it doesn't depend on the address
  const canvas = Object.assign(document.createElement("canvas"), { className: "curtain", ariaHidden: "true" });
  let shown = clean(location.href), busy = false;
  const keep = () => history.replaceState({ y: scrollY }, "");
  let kept; addEventListener("scroll", () => { clearTimeout(kept); kept = setTimeout(() => !busy && keep(), 150); }, { passive: true });

  async function go(href, y, label) {
    const url = clean(href), hash = new URL(href, location.href).hash;
    if (busy) return;
    busy = true;
    const page = load(url);
    page.catch(() => {});
    const swap = (doc) => {
      leave();
      document.title = doc.title; document.body.dataset.page = doc.body.dataset.page;
      document.querySelector(".nav").replaceWith(document.importNode(doc.querySelector(".nav"), true));
      document.querySelector("main").replaceWith(document.importNode(doc.querySelector("main"), true));
      document.querySelector(".foot").replaceWith(document.importNode(doc.querySelector(".foot"), true));
      shown = url; place(hash, y); enter(); place(hash, y);
      document.getElementById("say").textContent = doc.title; document.querySelector("main").focus({ preventScroll: true });
    };
    try {
      if (still.matches) swap(await page);
      else {
        document.body.append(canvas);
        await pour(canvas, label, 0.62, true);
        swap(await page);
        await new Promise((r) => setTimeout(r, 90));
        await pour(canvas, label, 0.72, false);
      }
    } catch { location.href = href; return; } finally { canvas.remove(); busy = false; }
  }
  /** The name of one of our pages, or nothing. */
  const name = (href) => { const u = new URL(href, location.href); return u.origin === BASE.origin && u.pathname.startsWith(BASE.pathname) ? { "": "Blood PDF", "guide/": "Guide", "compare/": "Compare", "changelog/": "Changelog", "roadmap/": "Roadmap" }[u.pathname.slice(BASE.pathname.length)] : undefined; };
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href]");
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !a || a.target || !name(a.href)) return;
    const href = a.href; // the address changes below, and with it what a relative link means
    if (clean(href) === shown) { if (!a.hash) { e.preventDefault(); scrollTo({ top: 0, behavior: still.matches ? "auto" : "smooth" }); } return; }
    e.preventDefault();
    if (busy) return;
    keep(); const label = name(href); history.pushState({ y: 0 }, "", href);
    go(href, 0, label);
  });
  const early = (e) => { const a = e.target.closest?.("a[href]"); if (a && !busy && name(a.href) && clean(a.href) !== shown) load(clean(a.href)).catch(() => {}); };
  document.addEventListener("pointerover", early, { passive: true }); document.addEventListener("focusin", early);
  addEventListener("popstate", (e) => { if (clean(location.href) === shown) return place(location.hash, e.state?.y); go(location.href, e.state?.y, name(location.href)); });
}
