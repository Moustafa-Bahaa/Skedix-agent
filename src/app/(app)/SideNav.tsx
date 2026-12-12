"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/inbox", label: "صندوق الوارد", short: "الوارد", icon: "M4 13h4l2 3h4l2-3h4M4 13l2.5-7h11L20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" },
  { href: "/captions", label: "الكابشن والخطة", short: "الكابشن", icon: "M5 4h14v16H5zM8 8h8M8 12h8M8 16h5" },
  { href: "/reports", label: "التقارير", short: "التقارير", icon: "M5 20V10M12 20V4M19 20v-7" },
  { href: "/settings", label: "الإعدادات", short: "الإعدادات", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" },
];

/** The phone's bottom bar: the same four sections, always in reach of a thumb. */
export function TabBar({ waiting }: { waiting: number }) {
  const path = usePathname();
  return (
    <nav className="tabbar" aria-label="أقسام">
      {LINKS.map((l) => {
        const on = path === l.href || path.startsWith(`${l.href}/`);
        return (
          <Link key={l.href} href={l.href} className={on ? "on" : ""} aria-current={on ? "page" : undefined}>
            <span className="ico">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={l.icon} />
              </svg>
              {l.href === "/inbox" && waiting > 0 && <span className="badge">{waiting > 99 ? "99+" : waiting}</span>}
            </span>
            <span>{l.short}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export default function SideNav({ waiting }: { waiting: number }) {
  const path = usePathname();
  return (
    <nav aria-label="أقسام">
      {LINKS.map((l) => {
        const on = path === l.href || path.startsWith(`${l.href}/`);
        return (
          <Link key={l.href} href={l.href} className={`link${on ? " on" : ""}`} aria-current={on ? "page" : undefined}>
            {l.label}
            {l.href === "/inbox" && waiting > 0 && <span className="count">{waiting}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
