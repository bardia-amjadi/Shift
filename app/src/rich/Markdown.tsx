import type { ReactNode } from "react";

/** A safe Markdown renderer: builds React elements only, never HTML strings. */
const SAFE_URL = /^(https?:|mailto:)/i;
type Img = (alt: string, src: string) => ReactNode;

// image | link | code | bold | strike | italic | citation | bare web address
const INLINE = /(!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|\*([^*\s][^*]*?)\*|(?<![\w])_([^_\s][^_]*?)_(?![\w])|\[(\d{1,2})\](?!\()|(https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?'"]))/g;

export function inline(text: string, image: Img, key = ""): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0, i = 0, m: RegExpExecArray | null;
  // A fresh expression per call: nested calls (bold inside a link) must not share a lastIndex with the outer loop.
  const re = new RegExp(INLINE.source, "g");
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}${i++}`;
    if (m[2] !== undefined) out.push(<span key={k}>{image(m[2], m[3])}</span>);
    else if (m[4] !== undefined) out.push(SAFE_URL.test(m[5]) ? <a key={k} href={m[5]} target="_blank" rel="noreferrer noopener">{inline(m[4], image, k)}</a> : <span key={k}>{m[4]}</span>);
    else if (m[6] !== undefined) out.push(<code key={k}>{m[6]}</code>);
    else if (m[7] !== undefined || m[8] !== undefined) out.push(<strong key={k}>{inline((m[7] ?? m[8])!, image, k)}</strong>);
    else if (m[9] !== undefined) out.push(<del key={k}>{inline(m[9], image, k)}</del>);
    else if (m[10] !== undefined || m[11] !== undefined) out.push(<em key={k}>{inline((m[10] ?? m[11])!, image, k)}</em>);
    else if (m[12] !== undefined) out.push(<sup key={k} className="cite">[{m[12]}]</sup>);
    else out.push(<a key={k} href={m[13]} target="_blank" rel="noreferrer noopener">{m[13]}</a>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const HR = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_SEP = /^\s*\|[\s:|-]+\|\s*$/;
const CALLOUT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i;
const CALLOUT_TITLE: Record<string, string> = { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" };

const indentOf = (l: string) => l.length - l.trimStart().length;

function blocks(lines: string[], image: Img, key: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let i = 0;
  const isTable = (n: number) => TABLE_ROW.test(lines[n] ?? "") && TABLE_SEP.test(lines[n + 1] ?? "");
  const startsBlock = (n: number) => HEADING.test(lines[n]) || HR.test(lines[n]) || LIST_ITEM.test(lines[n]) || /^\s{0,3}>/.test(lines[n]) || isTable(n);

  while (i < lines.length) {
    const line = lines[i];
    const k = `${key}.${i}`;
    if (!line.trim()) { i++; continue; }

    if (HR.test(line)) { nodes.push(<hr key={k} />); i++; continue; }

    const h = HEADING.exec(line);
    if (h) {
      const level = Math.min(h[1].length + 1, 6); // chat headings start at h2 so they never outsize the page title
      const Tag = `h${level}` as "h2";
      nodes.push(<Tag key={k}>{inline(h[2], image, k)}</Tag>); i++; continue;
    }

    if (/^\s{0,3}>/.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) inner.push(lines[i++].replace(/^\s{0,3}>\s?/, ""));
      const c = CALLOUT.exec(inner[0] ?? "");
      if (c) {
        const kind = c[1].toLowerCase();
        const body = [c[2], ...inner.slice(1)].filter((l, j) => j > 0 || l.trim());
        nodes.push(<aside key={k} className={`callout ${kind}`}><b className="callout-title">{CALLOUT_TITLE[kind]}</b>{blocks(body, image, k)}</aside>);
      } else nodes.push(<blockquote key={k}>{blocks(inner, image, k)}</blockquote>);
      continue;
    }

    if (isTable(i)) {
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
      const head = cells(lines[i]);
      const align = cells(lines[i + 1]).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left") as "left" | "center" | "right");
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && TABLE_ROW.test(lines[i])) rows.push(cells(lines[i++]));
      nodes.push(
        <div className="table-wrap" key={k}><table>
          <thead><tr>{head.map((c, j) => <th key={j} style={{ textAlign: align[j] }}>{inline(c, image, `${k}h${j}`)}</th>)}</tr></thead>
          <tbody>{rows.map((r, a) => <tr key={a}>{head.map((_, b) => <td key={b} style={{ textAlign: align[b] }}>{inline(r[b] ?? "", image, `${k}r${a}${b}`)}</td>)}</tr>)}</tbody>
        </table></div>,
      );
      continue;
    }

    const li = LIST_ITEM.exec(line);
    if (li) {
      const base = li[1].length;
      const ordered = /\d/.test(li[2]);
      const start = ordered ? parseInt(li[2], 10) : undefined;
      const items: ReactNode[] = [];
      while (i < lines.length) {
        const m = LIST_ITEM.exec(lines[i]);
        if (!m || m[1].length !== base || /\d/.test(m[2]) !== ordered) break;
        let text = m[3];
        i++;
        const sub: string[] = [];
        // Everything indented deeper than the marker belongs to this item (nested lists, wrapped text, a second paragraph).
        while (i < lines.length && (indentOf(lines[i]) > base || (!lines[i].trim() && i + 1 < lines.length && indentOf(lines[i + 1]) > base))) sub.push(lines[i++]);
        const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
        const kk = `${k}i${items.length}`;
        let box: ReactNode = null;
        if (task) { box = <input type="checkbox" checked={task[1] !== " "} readOnly disabled aria-label={task[1] !== " " ? "Done" : "Not done"} />; text = task[2]; }
        const min = sub.filter((l) => l.trim()).reduce((a, l) => Math.min(a, indentOf(l)), Infinity);
        const nested = sub.length ? blocks(sub.map((l) => l.slice(Math.min(min, indentOf(l)))), image, kk) : null;
        items.push(<li key={kk} className={task ? "task" : undefined}>{box}{inline(text, image, kk)}{nested}</li>);
      }
      nodes.push(ordered ? <ol key={k} start={start && start !== 1 ? start : undefined}>{items}</ol> : <ul key={k}>{items}</ul>);
      continue;
    }

    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && (para.length === 0 || !startsBlock(i))) para.push(lines[i++]);
    nodes.push(<p key={k}>{para.flatMap((l, j) => [...(j ? [<br key={`b${j}`} />] : []), ...inline(l.trim(), image, `${k}p${j}`)])}</p>);
  }
  return nodes;
}

export function Markdown({ text, image }: { text: string; image: Img }) {
  return <>{blocks(text.split("\n"), image, "m")}</>;
}
