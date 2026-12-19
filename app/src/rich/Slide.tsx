import type { ReactNode } from "react";
import type { Slide } from "./deckModel";

export interface SlideVisuals {
  chart(spec: NonNullable<Slide["chart"]>): ReactNode;
  diagram(code: string): ReactNode;
  image(src: string, alt: string): ReactNode;
}

/** One slide. Used live in the chat and, with static visuals, for export, so both look the same. */
export function SlideView({ slide, visuals, index, total }: { slide: Slide; visuals: SlideVisuals; index: number; total: number }) {
  const visual =
    slide.chart ? visuals.chart(slide.chart)
    : slide.diagram ? visuals.diagram(slide.diagram)
    : slide.image ? visuals.image(slide.image.src, slide.image.alt)
    : slide.code ? <pre className="slide-code"><code>{slide.code.text}</code></pre>
    : slide.table ? (
      <div className="slide-table"><table>
        <thead><tr>{slide.table.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>{slide.table.rows.map((r, a) => <tr key={a}>{r.map((c, b) => <td key={b}>{c}</td>)}</tr>)}</tbody>
      </table></div>
    ) : null;
  const hasBody = slide.bullets.length > 0 || !!slide.text;
  const layout = !hasBody && !visual ? "title" : hasBody && visual ? "split" : visual ? "visual" : "text";
  return (
    <div className="slide-frame">
      <article className={`slide layout-${layout}`} aria-label={`Slide ${index + 1} of ${total}: ${slide.title}`}>
        <h3 className="slide-title">{slide.title}</h3>
        {slide.subtitle && <p className="slide-subtitle">{slide.subtitle}</p>}
        {(hasBody || visual) && (
          <div className="slide-body">
            {hasBody && (
              <div className="slide-text">
                {slide.text && <p>{slide.text}</p>}
                {slide.bullets.length > 0 && <ul>{slide.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>}
              </div>
            )}
            {visual && <div className="slide-visual">{visual}</div>}
          </div>
        )}
        <footer className="slide-foot">{index + 1} / {total}</footer>
      </article>
    </div>
  );
}
