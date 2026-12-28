"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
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
export function Tabs({ items, on, label }: { items: Tab[]; on: string; label: string }) {
  const box = useRef<HTMLElement>(null);
  // On a phone they don't all fit: the open one comes into sight.
  useEffect(() => {
    const nav = box.current;
    const tab = nav?.querySelector<HTMLElement>("[aria-current]");
    if (nav && tab) nav.scrollBy({ left: tab.getBoundingClientRect().left + tab.offsetWidth / 2 - nav.getBoundingClientRect().left - nav.offsetWidth / 2 });
  }, [on]);
  return (
    <nav ref={box} className={s.tabs} aria-label={label}>
      {items.map((t) => (
        <Link key={t.id} href={t.href} className={cx(s.tab, on === t.id && s.tabOn)} aria-current={on === t.id ? "page" : undefined} title={t.title}>
          {t.label}
          {Boolean(t.count) && <Count n={t.count!} tone="warning" />}
        </Link>
      ))}
    </nav>
  );
}
