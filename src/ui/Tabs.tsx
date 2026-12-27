import Link from "next/link";
import { cx } from "./cx";
import { Count } from "./Tag";
import s from "./ui.module.css";

export interface Tab {
  id: string;
  label: string;
  href: string;
  count?: number;
  title?: string;
}

/** Sections of a page. Each is an address of its own, so it can be opened, shared and gone back to. */
export const Tabs = ({ items, on, label }: { items: Tab[]; on: string; label: string }) => (
  <nav className={s.tabs} aria-label={label}>
    {items.map((t) => (
      <Link key={t.id} href={t.href} className={cx(s.tab, on === t.id && s.tabOn)} aria-current={on === t.id ? "page" : undefined} title={t.title}>
        {t.label}
        {Boolean(t.count) && <Count n={t.count!} tone="warning" />}
      </Link>
    ))}
  </nav>
);

/** Filters: pressing one that is on takes it off, which its `href` already says. */
export const Chips = ({ items, label }: { items: { id: string; label: string; href: string; on: boolean; count?: number; title?: string }[]; label: string }) => (
  <div className={s.chips} role="group" aria-label={label}>
    {items.map((c) => (
      <Link key={c.id} href={c.href} className={cx(s.chip, c.on && s.chipOn)} aria-current={c.on ? "true" : undefined} title={c.title}>
        {c.label}
        {Boolean(c.count) && <b>{c.count}</b>}
      </Link>
    ))}
  </div>
);
