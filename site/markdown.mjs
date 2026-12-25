// The little Markdown that CHANGELOG.md, ROADMAP.md, README.md and docs/ use: headings, paragraphs, lists, tables, code, bold, links, pictures and #12 for issues.
export const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const ISSUES = "https://github.com/luisfelipeluis49/blood-pdf/issues/";
/** The id that GitHub gives a heading. */
export const slug = (s) => s.toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-");

export function inline(s) {
  const kept = [], keep = (html) => `\0${kept.push(html) - 1}\0`;
  return esc(s)
    .replace(/`(.+?)`/g, (_, c) => keep(`<code>${c}</code>`))
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, t, u) => keep(`<img src="${u}" alt="${t}" loading="lazy">`))
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t, u) => keep(`<a href="${u}">`) + t + "</a>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])#(\d+)\b/g, (_, a, n) => `${a}<a href="${ISSUES}${n}">#${n}</a>`)
    .replace(/\0(\d+)\0/g, (_, i) => kept[i]);
}

/** Colours comments (em), strings (i) and keywords (b) of JavaScript and shell commands. */
function colour(code, language) {
  if (language !== "js" && language !== "sh") return esc(code);
  const parts = language === "js" ? /(\/\/.*)|("[^"\n]*"|`[^`]*`)|\b(import|from|export|default|const|let|await|async|function|return|new|if|true|false|null)\b/g : /(# .*)|("[^"\n]*")|^(npm|npx|deno)\b/gm;
  let out = "", at = 0;
  for (const m of code.matchAll(parts)) {
    const tag = m[1] ? "em" : m[2] ? "i" : "b";
    out += `${esc(code.slice(at, m.index))}<${tag}>${esc(m[0])}</${tag}>`;
    at = m.index + m[0].length;
  }
  return out + esc(code.slice(at));
}

/** `down` makes the headings that much smaller: with 1, "##" becomes <h3>. */
export function markdown(text, down = 0) {
  const out = [], lines = text.replace(/<!--[^]*?-->\n?/g, "").trim().split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], heading = /^(#+) (.+)$/.exec(l), list = /^(- |\d+\. )/.exec(l);
    if (!l.trim()) continue;
    if (heading) {
      const h = "h" + (heading[1].length + down);
      out.push(`<${h} id="${slug(heading[2])}">${inline(heading[2])}</${h}>`);
    } else if (l.startsWith("```")) {
      const code = [];
      while (!lines[++i].startsWith("```")) code.push(lines[i]);
      out.push(`<pre tabindex="0"><code>${colour(code.join("\n"), l.slice(3))}</code></pre>`);
    } else if (list) {
      // what is indented below an item belongs to it
      const items = [], mark = list[1] === "- " ? /^- / : /^\d+\. /, more = () => /^ +\S/.test(lines[i]) || (lines[i] === "" && /^ +\S/.test(lines[i + 1]));
      while (mark.test(lines[i])) {
        const first = lines[i++].replace(mark, ""), rest = [];
        while (i < lines.length && more()) rest.push(lines[i++].replace(/^ {1,3}/, ""));
        items.push(`<li>${inline(first)}${rest.length ? markdown(rest.join("\n"), down) : ""}</li>`);
      }
      i--;
      out.push(list[1] === "- " ? `<ul>${items.join("")}</ul>` : `<ol>${items.join("")}</ol>`);
    } else if (l.startsWith("|")) {
      const row = (s) => s.slice(1, s.lastIndexOf("|")).split("|").map((c) => c.trim()), right = row(lines[i + 1]).map((c) => (/^-+:$/.test(c) ? ' class="right"' : ""));
      const cells = (s, tag) => `<tr>${row(s).map((c, k) => (c || tag === "td" ? `<${tag}${right[k]}>${inline(c)}</${tag}>` : "<td></td>")).join("")}</tr>`, body = [];
      const head = cells(l, "th");
      for (i += 2; lines[i]?.startsWith("|"); i++) body.push(cells(lines[i], "td"));
      i--;
      out.push(`<div class="table" tabindex="0"><table><thead>${head}</thead><tbody>${body.join("")}</tbody></table></div>`);
    } else if (/^\*\*[^*]+\*\*$/.test(l) && lines[i + 1]?.startsWith("- ")) out.push(`<h3>${inline(l.slice(2, -2))}</h3>`);
    else out.push(`<p>${inline(l)}</p>`);
  }
  return out.join("\n");
}
