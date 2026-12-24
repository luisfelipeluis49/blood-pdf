// The little Markdown that CHANGELOG.md and ROADMAP.md use: paragraphs, lists, code, bold, links and #12 for issues.
export const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const ISSUES = "https://github.com/luisfelipeluis49/blood-pdf/issues/";

export function inline(s) {
  const kept = [], keep = (html) => `\0${kept.push(html) - 1}\0`;
  return esc(s)
    .replace(/`(.+?)`/g, (_, c) => keep(`<code>${c}</code>`))
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t, u) => keep(`<a href="${u}">`) + t + "</a>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])#(\d+)\b/g, (_, a, n) => `${a}<a href="${ISSUES}${n}">#${n}</a>`)
    .replace(/\0(\d+)\0/g, (_, i) => kept[i]);
}

export function markdown(text) {
  const out = [], lines = text.trim().split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    if (l.startsWith("```")) {
      const code = [];
      while (!lines[++i].startsWith("```")) code.push(lines[i]);
      out.push(`<pre tabindex="0"><code>${esc(code.join("\n"))}</code></pre>`);
    } else if (l.startsWith("- ")) {
      const items = [];
      for (; lines[i]?.startsWith("- "); i++) items.push(`<li>${inline(lines[i].slice(2))}</li>`);
      i--;
      out.push(`<ul>${items.join("")}</ul>`);
    } else if (/^\*\*[^*]+\*\*$/.test(l) && lines[i + 1]?.startsWith("- ")) out.push(`<h3>${inline(l.slice(2, -2))}</h3>`);
    else out.push(`<p>${inline(l)}</p>`);
  }
  return out.join("\n");
}
