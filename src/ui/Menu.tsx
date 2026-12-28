"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";
import s from "./ui.module.css";

export type MenuItem =
  | { id: string; label: React.ReactNode; hint?: React.ReactNode; icon?: IconName; on?: boolean; danger?: boolean; disabled?: boolean; href?: string; /** Not one of our screens. */ reload?: boolean; onSelect?: () => void }
  | { id: string; heading: React.ReactNode };

/** A button that opens a list of actions. Arrows, Home, End, Escape and Tab do what they do everywhere. */
export function Menu({ label, trigger, items, align = "end", up, className, named }: { label: string; /** The button already says what it is, in its own words. */ named?: boolean; trigger: React.ReactNode; items: MenuItem[]; align?: "start" | "end"; up?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const options = () => [...(root.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])") ?? [])];
  const close = (focus = true) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    options()[0]?.focus();
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  function keys(e: React.KeyboardEvent) {
    if (!open) return;
    const all = options();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => (e.preventDefault(), all[(i + all.length) % all.length]?.focus());
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === "Escape") (e.stopPropagation(), close());
    else if (e.key === "Tab") setOpen(false);
  }

  return (
    <div ref={root} className={cx(s.menuRoot, className)} onKeyDown={keys}>
      <button ref={button} type="button" className={s.menuButton} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={named ? undefined : label} onClick={() => setOpen(!open)}>
        {trigger}
      </button>
      {open && (
        <div id={id} role="menu" aria-label={label} className={cx(s.menu, align === "start" && s.menuStart, up && s.menuUp)}>
          {items.map((i) => {
            if ("heading" in i) return <div key={i.id} className={s.menuHeading}>{i.heading}</div>;
            const inner = (
              <>
                {i.icon && <Icon name={i.icon} size={17} />}
                <span className={s.menuText}>
                  {i.label}
                  {i.hint && <small>{i.hint}</small>}
                </span>
                {i.on && <Icon name="check" size={16} />}
              </>
            );
            const props = { role: i.on === undefined ? "menuitem" : "menuitemradio", "aria-checked": i.on, tabIndex: -1, className: cx(s.menuItem, i.danger && s.menuDanger) };
            if (i.href) return i.reload ? <a key={i.id} href={i.href} {...props}>{inner}</a> : <Link key={i.id} href={i.href} {...props} onClick={() => setOpen(false)}>{inner}</Link>;
            return (
              <button key={i.id} type="button" {...props} aria-disabled={i.disabled || undefined} onClick={() => !i.disabled && (close(), i.onSelect?.())}>
                {inner}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
