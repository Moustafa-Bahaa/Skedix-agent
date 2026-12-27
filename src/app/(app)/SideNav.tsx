"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

interface Item {
  href: string;
  label: string;
  short: string;
  icon: string;
  badge?: "waiting" | "approvals";
}

/** The whole product, in the order of a working day. */
export const NAV: Item[] = [
  { href: "/overview", label: "نظرة عامة", short: "النظرة", icon: "M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 7h6V4h-6z" },
  { href: "/inbox", label: "صندوق الوارد", short: "الوارد", icon: "M4 13h4l2 3h4l2-3h4M4 13l2.5-7h11L20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z", badge: "waiting" },
  { href: "/agent", label: "مركز المساعد", short: "المساعد", icon: "M12 3v3M7 6h10a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3zM9 11.5v1M15 11.5v1M9.5 15.5h5", badge: "approvals" },
  { href: "/captions", label: "استوديو المحتوى", short: "المحتوى", icon: "M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3" },
  { href: "/reports", label: "التحليلات", short: "التحليلات", icon: "M5 20V10M12 20V4M19 20v-7" },
  { href: "/knowledge", label: "قاعدة المعرفة", short: "المعرفة", icon: "M5 5a2 2 0 0 1 2-2h12v15H7a2 2 0 0 0-2 2zM5 20a1 1 0 0 0 1 1h13M9 7h6M9 11h6" },
  { href: "/accounts", label: "الحسابات المربوطة", short: "الحسابات", icon: "M10 13a4 4 0 0 0 6 .4l2.6-2.6a4 4 0 0 0-5.6-5.7L11.6 6.5M14 11a4 4 0 0 0-6-.4L5.4 13.2a4 4 0 0 0 5.6 5.7l1.4-1.4" },
  { href: "/settings", label: "الفريق والإعدادات", short: "الإعدادات", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" },
];
/** What the phone's bottom bar has room for; the rest is under "المزيد". */
const ON_PHONE = ["/inbox", "/agent", "/overview", "/knowledge"];
const MORE: Item = { href: "/more", label: "المزيد", short: "المزيد", icon: "M5 12h.01M12 12h.01M19 12h.01" };

export interface Badges {
  waiting: number;
  approvals: number;
}

const isOn = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

export const Icon = ({ d, size = 20 }: { d: string; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** The phone's bottom bar, always in reach of a thumb. */
export function TabBar(badges: Badges) {
  const path = usePathname();
  const items = [...ON_PHONE.map((h) => NAV.find((n) => n.href === h)!), MORE];
  return (
    <nav className="tabbar" aria-label="أقسام">
      {items.map((l) => {
        const on = isOn(path, l.href) || (l === MORE && !items.some((i) => isOn(path, i.href)));
        const n = l.badge ? badges[l.badge] : 0;
        return (
          <Link key={l.href} href={l.href} className={on ? "on" : ""} aria-current={on ? "page" : undefined}>
            <span className="ico">
              <Icon d={l.icon} size={22} />
              {n > 0 && <span className="badge">{n > 99 ? "99+" : n}</span>}
            </span>
            <span>{l.short}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export default function SideNav(badges: Badges) {
  const path = usePathname();
  return (
    <nav aria-label="أقسام">
      {NAV.map((l) => {
        const on = isOn(path, l.href);
        const n = l.badge ? badges[l.badge] : 0;
        return (
          <Link key={l.href} href={l.href} className={`link${on ? " on" : ""}`} aria-current={on ? "page" : undefined}>
            <span className="name">
              <Icon d={l.icon} />
              {l.label}
            </span>
            {n > 0 && <span className="count" title={l.badge === "waiting" ? "محادثات مستنياك" : "ردود مستنية موافقتك"}>{n}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
