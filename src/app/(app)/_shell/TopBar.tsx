"use client";

import { usePathname } from "next/navigation";
import { useRef } from "react";
import { LANGUAGES, useSetLanguage } from "@/app/LanguageSwitch";
import { useLocale, useText } from "@/i18n/client";
import { shell } from "@/i18n/text/shell";
import { cx } from "@/ui/cx";
import { Icon } from "@/ui/Icon";
import { Menu, type MenuItem } from "@/ui/Menu";
import { Avatar } from "@/ui/Tag";
import s from "./shell.module.css";

export interface Waiting {
  conversations: number;
  approvals: number;
  /** Accounts that stopped answering. */
  broken: { id: string; name: string }[];
}

export function Notifications({ conversations, approvals, broken }: Waiting) {
  const t = useText(shell);
  const items: MenuItem[] = [
    ...broken.map((b) => ({ id: b.id, label: t.accountBroken(b.name), hint: t.accountBrokenHint, icon: "unlink" as const, href: "/accounts" })),
    ...(approvals ? [{ id: "a", label: t.approvalsWaiting(approvals), icon: "badge-check" as const, href: "/approvals" }] : []),
    ...(conversations ? [{ id: "c", label: t.conversationsWaiting(conversations), icon: "inbox" as const, href: "/inbox" }] : []),
  ];
  return (
    <Menu
      label={t.notifications}
      trigger={
        <span className={s.iconButton}>
          <Icon name="bell" size={20} />
          {items.length > 0 && <span className={cx(s.bellDot, broken.length > 0 && s.bellBad)} aria-hidden="true" />}
        </span>
      }
      items={items.length ? [{ id: "h", heading: t.notifications }, ...items] : [{ id: "h", heading: t.notifications }, { id: "none", label: t.nothingNew, disabled: true }]}
    />
  );
}

export function Profile({ email }: { email: string | null }) {
  const t = useText(shell);
  const locale = useLocale();
  const setLanguage = useSetLanguage();
  const out = useRef<HTMLFormElement>(null);
  return (
    <>
      <form ref={out} action="/auth/signout" method="post" hidden />
      <Menu
        label={t.profile}
        trigger={<span className={s.iconButton}><Avatar name={email} size="sm" /></span>}
        items={[
          { id: "h", heading: <span dir="ltr">{email}</span> },
          ...LANGUAGES.map((l) => ({ id: l.id, label: l.name, icon: "languages" as const, on: l.id === locale, onSelect: () => setLanguage(l.id) })),
          { id: "p", label: t.privacy, icon: "shield", href: "/privacy" },
          { id: "t", label: t.terms, icon: "file-text", href: "/terms" },
          { id: "d", label: t.dataDeletion, icon: "trash-2", href: "/data-deletion" },
          { id: "o", label: t.signOut, icon: "log-out", onSelect: () => out.current?.requestSubmit() },
        ]}
      />
    </>
  );
}

/** Looks through the names and messages of every conversation; the inbox shows what it finds. */
export function Search() {
  const t = useText(shell);
  if (usePathname() === "/inbox") return <span className={s.filler} />; // it has its own, which keeps the filters
  return (
    <form action="/inbox" className={s.search} role="search">
      <input type="hidden" name="t" value="all" />
      <Icon name="search" size={17} />
      <input name="q" type="search" aria-label={t.searchHint} placeholder={t.search} dir="auto" maxLength={100} />
    </form>
  );
}
