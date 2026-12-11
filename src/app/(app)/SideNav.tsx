"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/inbox", label: "صندوق الوارد" },
  { href: "/captions", label: "الكابشن والخطة" },
  { href: "/reports", label: "التقارير" },
  { href: "/settings", label: "الإعدادات" },
];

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
