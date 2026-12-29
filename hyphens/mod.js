/* @ts-self-types="./mod.d.ts" */
import { split } from "./break.js";
import files from "./lang/index.js";

/** The patterns for an HTML `lang`, by the rules of Chromium: British English for all but the American one. */
function nameOf(lang) {
  const [first, ...more] = lang.toLowerCase().split("-");
  if (first === "en") return !more[0] || more.includes("us") ? "en-us" : "en-gb";
  if (first === "de" && (more.includes("ch") || more.includes("1901"))) {
    return more.includes("ch") ? "de-ch-1901" : "de-1901";
  }
  if (first === "mn" && more.includes("mong")) return "";
  if (first === "el" && more.includes("polyton")) return "";
  return first === "no" || first === "nn" ? "nb" : first;
}

const loaded = {};

/** Splits a word for the option `hyphenate`. The patterns of a language are loaded with its first word. */
export function hyphenate(word, lang) {
  const name = nameOf(lang);
  if (!name || !Object.prototype.hasOwnProperty.call(files, name)) return;
  const language = (loaded[name] ??= files[name]().then((m) => (loaded[name] = m.default), (error) => {
    delete loaded[name];
    throw error;
  }));
  return language.then ? language.then((l) => split(word, l)) : split(word, language);
}

/** The same with the given languages only, which are part of the program: for Cloudflare Workers and small bundles. */
export function hyphenateWith(...languages) {
  return (word, lang) => {
    const name = nameOf(lang);
    if (!name) return;
    // One kind of English or German also does for the others.
    const language = languages.find((l) => l.lang === name) ?? languages.find((l) => l.lang.split("-")[0] === name.split("-")[0]);
    return language && split(word, language);
  };
}
