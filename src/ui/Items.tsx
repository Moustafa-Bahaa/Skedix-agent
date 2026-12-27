import Link from "next/link";
import { cx } from "./cx";
import s from "./ui.module.css";

/** Fields side by side while there is room for it. */
export const Fields = ({ children, className }: { children: React.ReactNode; className?: string }) => <div className={cx(s.fields, className)}>{children}</div>;
export const Full = ({ children }: { children: React.ReactNode }) => <div className={s.full}>{children}</div>;

export const Items = ({ children, label }: { children: React.ReactNode; label?: string }) => (
  <ul className={s.items} aria-label={label}>
    {children}
  </ul>
);

/** One of a list: what it is, more about it, and at the end its state or what can be done with it. */
export function Item({ title, more, side, href, lead }: { title: React.ReactNode; more?: React.ReactNode; side?: React.ReactNode; href?: string; lead?: React.ReactNode }) {
  const inner = (
    <>
      {lead}
      <span className={s.itemText}>
        <b>{title}</b>
        {more && <small>{more}</small>}
      </span>
      {side && <span className={s.itemSide}>{side}</span>}
    </>
  );
  return <li>{href ? <Link href={href}>{inner}</Link> : inner}</li>;
}
