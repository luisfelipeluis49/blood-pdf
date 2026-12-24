/** The fonts for `pdf()`, from 12 functions that give their data in the order of the files below. */
export const list = (data) => data.map((data, i) => ({ family: ["sans-serif", "serif", "monospace"][i >> 2], weight: i & 1 ? 700 : 400, italic: (i & 2) > 0, data }));
