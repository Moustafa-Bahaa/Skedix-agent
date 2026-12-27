import Link from "next/link";

/** Small pieces the pages share. The look is in globals.css. */

export function PageHead({ title, hint, children }: { title: string; hint: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header>
      <div>
        <h1>{title}</h1>
        <p className="muted">{hint}</p>
      </div>
      {children}
    </header>
  );
}

export function Subnav({ base, sections, on, label }: { base: string; sections: readonly { id: string; label: string; count?: number }[]; on: string; label: string }) {
  return (
    <nav className="subnav" aria-label={label}>
      {sections.map((x, i) => (
        <Link key={x.id} href={i === 0 ? base : `${base}?s=${x.id}`} className={on === x.id ? "on" : ""} aria-current={on === x.id ? "page" : undefined}>
          {x.label}
          {Boolean(x.count) && <span className="count">{x.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

const RISK = { low: "مخاطرة قليلة", medium: "مخاطرة متوسطة", high: "مخاطرة عالية" };
export const RiskTag = ({ risk }: { risk: keyof typeof RISK }) => <span className={`tag risk-${risk}`}>{RISK[risk]}</span>;

export function Stats({ items }: { items: { label: string; value: React.ReactNode; note?: string; warn?: boolean }[] }) {
  return (
    <dl className="stats">
      {items.map((s) => (
        <div key={s.label} className={s.warn ? "warn" : ""}>
          <dt>{s.label}</dt>
          <dd>{s.value}</dd>
          {s.note && <small>{s.note}</small>}
        </div>
      ))}
    </dl>
  );
}

export const Empty = ({ children }: { children: React.ReactNode }) => <div className="empty-note">{children}</div>;
