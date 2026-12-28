import { cx } from "./cx";
import s from "./ui.module.css";

export function Card({ title, hint, action, children, className, flush, as: As = "section", onSubmit }: { onSubmit?: React.FormEventHandler; title?: React.ReactNode; hint?: React.ReactNode; action?: React.ReactNode; children?: React.ReactNode; className?: string; /** The content reaches the edges: a list, a table. */ flush?: boolean; as?: "section" | "div" | "form" }) {
  return (
    <As className={cx(s.card, flush && s.flush, className)} onSubmit={onSubmit}>
      {(title || action) && (
        <header className={s.cardHead}>
          <div>
            {title && <h2>{title}</h2>}
            {hint && <p className={s.hint}>{hint}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </As>
  );
}

export interface StatProps {
  label: string;
  value: React.ReactNode;
  /** What is counted, and from where. */
  about?: string;
  note?: React.ReactNode;
  tone?: "warning" | "error";
}

/** Numbers side by side. `about` says what each one means, on hover, on focus and to a screen reader. */
export const Stats = ({ items }: { items: StatProps[] }) => (
  <dl className={s.stats}>
    {items.map((i) => (
      <div key={i.label} className={i.tone && s[`stat-${i.tone}`]}>
        <dt title={i.about}>
          {i.label}
          {i.about && <span className={s.sr}>: {i.about}</span>}
        </dt>
        <dd>{i.value}</dd>
        {i.note && <dd className={s.statNote}>{i.note}</dd>}
      </div>
    ))}
  </dl>
);

export interface Column<T> {
  key: string;
  head: string;
  cell: (row: T) => React.ReactNode;
  /** Numbers line up at the end of their column. */
  end?: boolean;
}

export const Table = <T,>({ caption, columns, rows, rowKey }: { caption: string; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string }) => (
  <div className={s.tableBox} tabIndex={0} role="region" aria-label={caption}>
    <table className={s.table}>
      <caption className={s.sr}>{caption}</caption>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.key} scope="col" className={c.end ? s.end : undefined}>
              {c.head}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={rowKey(r)}>
            {columns.map((c) => (
              <td key={c.key} className={c.end ? s.end : undefined}>
                {c.cell(r)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
