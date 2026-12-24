// Starts what a page has (data-m="name"), and stops it when the page changes.
import { near } from "./kit.js";
import { edge } from "./edges.js";
import { hero } from "./hero.js";
import { pages } from "./pages.js";
import { copy, nav, tabs } from "./small.js";

const PARTS = {
  hero, copy, tabs,
  press: () => import("./press.js"), river: () => import("./river.js"), wall: () => import("./wall.js"), race: () => import("./race.js"),
  vein: () => import("./vein.js"), road: () => import("./road.js"), guide: () => import("./guide.js"), print: () => import("./print.js"),
};
const AHEAD = new Set(["hero", "copy", "tabs"]);
let stops = [];

function enter() {
  const mine = (stops = []), keep = (stop) => { if (!stop) return; if (mine.over) stop(); else mine.push(stop); };
  keep(nav(document.querySelector(".nav")));
  for (const c of document.querySelectorAll("canvas[data-edge]")) keep(edge(c));
  for (const el of document.querySelectorAll("[data-m]")) {
    const name = el.dataset.m;
    if (AHEAD.has(name)) keep(PARTS[name](el));
    else near(el).then(PARTS[name]).then((m) => { if (!mine.over) keep(m.default(el)); }).catch((e) => console.error(e));
  }
}
function leave() { stops.over = true; for (const stop of stops) stop(); }

enter();
pages({ enter, leave });
