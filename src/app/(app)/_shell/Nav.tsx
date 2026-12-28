"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useText } from "@/i18n/client";
import { shell } from "@/i18n/text/shell";
import { cx } from "@/ui/cx";
import { Icon } from "@/ui/Icon";
import { Count } from "@/ui/Tag";
import { type Badges, isOn, NAV, ON_PHONE } from "./destinations";
import s from "./shell.module.css";

export function SideNav(badges: Badges) {
  const path = usePathname();
  const t = useText(shell);
  return (
    <nav aria-label={t.sections} className={s.nav}>
      {NAV.map((n) => {
        const on = isOn(path, n.href);
        return (
          <Link key={n.id} href={n.href} className={cx(s.link, on && s.on)} aria-current={on ? "page" : undefined}>
            <Icon name={n.icon} size={19} />
            <span>{t.nav[n.id].label}</span>
            {n.badge && <Count n={badges[n.badge]} label={n.badge === "waiting" ? t.waitingForYou : t.waitingApproval} />}
          </Link>
        );
      })}
    </nav>
  );
}

/** The phone's bottom bar, always in reach of a thumb. */
export function TabBar(badges: Badges) {
  const path = usePathname();
  const t = useText(shell);
  const items = ON_PHONE.map((id) => NAV.find((n) => n.id === id)!);
  const rest = !items.some((i) => isOn(path, i.href));
  return (
    <nav className={s.tabbar} aria-label={t.sections}>
      {[...items, { id: "more" as const, href: "/more", icon: "menu" as const, badge: undefined }].map((n) => {
        const on = n.id === "more" ? rest : isOn(path, n.href);
        return (
          <Link key={n.id} href={n.href} className={cx(on && s.on)} aria-current={on ? "page" : undefined}>
            <span className={s.tabIcon}>
              <Icon name={n.icon} size={22} />
              {n.badge && <Count n={badges[n.badge]} label={n.badge === "waiting" ? t.waitingForYou : t.waitingApproval} />}
            </span>
            <span>{t.nav[n.id].short}</span>
          </Link>
        );
      })}
    </nav>
  );
}
