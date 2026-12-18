import type { ReactNode } from "react";

/** A small, safe Markdown renderer: builds React elements only, never HTML strings. */
const SAFE_URL = /^(https?:|mailto:)/i;

function inline(text: string, image: (alt: string, src: string) => ReactNode, key = ""): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*)/g;
  let last = 0, i = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}${i++}`;
    if (m[2] !== undefined) out.push(<span key={k}>{image(m[2], m[3])}</span>);
    else if (m[4] !== undefined) out.push(SAFE_URL.test(m[5])
      ? <a key={k} href={m[5]} target="_blank" rel="noreferrer noopener">{m[4]}</a>
      : <span key={k}>{m[4]}</span>);
    else if (m[6] !== undefined) out.push(<code key={k}>{m[6]}</code>);
    else if (m[7] !== undefined) out.push(<strong key={k}>{m[7]}</strong>);
    else out.push(<em key={k}>{m[8]}</em>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text, image }: { text: string; image: (alt: string, src: string) => ReactNode }) {
  const lines = text.split("\n");
  const nodes: ReactNode[] = [];
  let i = 0;
  const isTable = (n: number) => /^\s*\|.*\|\s*$/.test(lines[n] ?? "") && /^\s*\|[\s:|-]+\|\s*$/.test(lines[n + 1] ?? "");
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { const L = Math.min(h[1].length + 2, 6); const Tag = `h${L}` as "h3"; nodes.push(<Tag key={i}>{inline(h[2], image, `h${i}`)}</Tag>); i++; continue; }
    if (isTable(i)) {
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(lines[i]); i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      nodes.push(
        <div className="table-wrap" key={`t${i}`}><table>
          <thead><tr>{head.map((c, j) => <th key={j}>{inline(c, image, `th${j}`)}</th>)}</tr></thead>
          <tbody>{rows.map((r, a) => <tr key={a}>{r.map((c, b) => <td key={b}>{inline(c, image, `td${a}${b}`)}</td>)}</tr>)}</tbody>
        </table></div>,
      );
      continue;
    }
    const li = /^\s*([-*]|\d+[.)])\s+/.exec(line);
    if (li) {
      const ordered = /\d/.test(li[1]);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+[.)])\s+/, ""));
      const L = items.map((t, j) => <li key={j}>{inline(t, image, `li${i}${j}`)}</li>);
      nodes.push(ordered ? <ol key={`l${i}`}>{L}</ol> : <ul key={`l${i}`}>{L}</ul>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4})\s+/.test(lines[i]) && !/^\s*([-*]|\d+[.)])\s+/.test(lines[i]) && !isTable(i)) para.push(lines[i++]);
    nodes.push(<p key={`p${i}`}>{para.flatMap((l, j) => [...(j ? [<br key={`b${j}`} />] : []), ...inline(l, image, `p${i}${j}`)])}</p>);
  }
  return <>{nodes}</>;
}
