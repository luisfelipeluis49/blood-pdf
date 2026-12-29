// Splits words with the patterns of TeX (Liang's algorithm), under the rules that Chromium has for `hyphens: auto`.

/** Patterns by their letters, made when a language is needed for the first time. */
const ready = new WeakMap();

function prepare({ patterns, words }) {
  const map = new Map(), alphabet = new Set(".");
  let longest = 0;
  for (const key in patterns) {
    const [numbers, length] = key.split("/"), n = +length, letters = patterns[key];
    longest = Math.max(longest, n);
    for (const c of letters) alphabet.add(c);
    for (let i = 0; i < letters.length; i += n) map.set(letters.slice(i, i + n), numbers);
  }
  // Where words break that the patterns get wrong.
  const known = new Map(words.split(" ").map((w) => {
    let at = 0;
    return [w.replaceAll("-", ""), w.split("-").map((part) => (at += part.length))];
  }));
  return { map, longest, known, alphabet };
}

/**
 * The parts of a word, or nothing when it stays whole.
 * @param {string} word
 * @param {import("./mod.d.ts").Language} language
 */
export function split(word, language) {
  // As in Chromium: five letters or more, two before a break and three after it, and no names in English.
  if (word.length < 5) return;
  let w = word.toLowerCase().replaceAll("’", "'");
  if (w[0] !== word[0] && language.lang.startsWith("en")) return;
  // Map lowercase UTF-16 boundaries back to original offsets when case folding changes length (e.g. İ -> i\u0307).
  let map;
  if (w.length !== word.length) {
    const parts = [];
    const bounds = [];
    let lowLen = 0;
    let orig = 0;
    for (const ch of word) {
      const lc = ch.toLowerCase().replaceAll("’", "'");
      bounds[lowLen] = orig;
      parts.push(lc);
      lowLen += lc.length;
      orig += ch.length;
    }
    bounds[lowLen] = word.length;
    w = parts.join("");
    map = bounds;
  }
  const lowerLen = w.length;
  let p = ready.get(language);
  if (!p) ready.set(language, (p = prepare(language)));
  const marks = new Uint8Array(lowerLen + 3);
  const known = p.known.get(w);
  if (known) for (const i of known) marks[i + 1] = 1;
  w = known ? "" : `.${w}.`;
  // A word with other letters is from another language.
  for (const c of w) if (!p.alphabet.has(c)) return;
  for (let i = 0; i < w.length; i++) {
    for (let n = 1; n <= p.longest && i + n <= w.length; n++) {
      const numbers = p.map.get(w.slice(i, i + n));
      if (numbers) for (let k = 0; k < numbers.length; k++) marks[i + k] = Math.max(marks[i + k], numbers.charCodeAt(k) - 48);
    }
  }
  const out = [];
  let from = 0;
  for (let i = 2; i < lowerLen; i++) {
    if (!(marks[i + 1] & 1)) continue;
    const at = map ? map[i] : i;
    if (at === undefined || at < 2 || at > word.length - 3 || at <= from) continue;
    out.push(word.slice(from, (from = at)));
  }
  if (from) return [...out, word.slice(from)];
}
