import type { shell } from "@/i18n/text/shell";
import type { IconName } from "@/ui/Icon";

export interface NavItem {
  id: Exclude<keyof (typeof shell)["ar"]["nav"], "more">;
  href: string;
  icon: IconName;
  badge?: "waiting" | "approvals";
}

/** The whole product, in the order of a working day. The addresses are shared and bookmarked: they don't change. */
export const NAV: NavItem[] = [
  { id: "overview", href: "/overview", icon: "layout-dashboard" },
  { id: "inbox", href: "/inbox", icon: "inbox", badge: "waiting" },
  { id: "agent", href: "/agent", icon: "bot" },
  { id: "approvals", href: "/approvals", icon: "badge-check", badge: "approvals" },
  { id: "content", href: "/captions", icon: "pen-line" },
  { id: "analytics", href: "/reports", icon: "chart-column" },
  { id: "knowledge", href: "/knowledge", icon: "book-open" },
  { id: "accounts", href: "/accounts", icon: "link" },
  { id: "settings", href: "/settings", icon: "settings" },
];
/** What the phone's bottom bar has room for; the rest is on /more. */
export const ON_PHONE: NavItem["id"][] = ["inbox", "approvals", "overview", "agent"];

export interface Badges {
  waiting: number;
  approvals: number;
}

export const isOn = (path: string, href: string) => path === href || path.startsWith(`${href}/`);
