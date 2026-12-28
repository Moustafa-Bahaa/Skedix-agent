import Link from "next/link";
import { cx } from "./cx";
import s from "./ui.module.css";

export { type Tab, Tabs } from "./TabStrip";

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
