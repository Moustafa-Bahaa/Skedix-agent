import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getFormat, getText } from "@/i18n/server";
import { common } from "@/i18n/text/common";
import { settings } from "@/i18n/text/settings";
import { requirePage } from "@/lib/auth";
import { brandOf } from "@/lib/brand";
import { countBacklog } from "@/lib/db";
import { listMembers } from "@/lib/members";
import { telegramReady } from "@/lib/telegram";
import { LinkButton } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Item, Items } from "@/ui/Items";
import { Notice } from "@/ui/Notice";
import { Page, PageHead } from "@/ui/Page";
import { Tabs } from "@/ui/Tabs";
import { Avatar, Tag } from "@/ui/Tag";
import AutomationRules from "./AutomationRules";
import Backlog from "./Backlog";
import QuickReplies from "./QuickReplies";
import SpamRules from "./SpamRules";
import Telegram from "./Telegram";
import Workspace from "./Workspace";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(settings)).title} · Skedix Agent` });
export const dynamic = "force-dynamic";

const SECTIONS = ["workspace", "team", "replies", "spam", "alerts"] as const;
/** Where what used to be here lives now. Connecting a page and creating a workspace still come back to /settings. */
const MOVED: Record<string, string> = { accounts: "/accounts", brand: "/agent?s=instructions" };
const BACK = ["connected", "error", "code", "welcome"];

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const back = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => BACK.includes(e[0]) && typeof e[1] === "string"));
  if (back.size) redirect(`/accounts?${back}`);
  if (typeof sp.s === "string" && MOVED[sp.s]) redirect(MOVED[sp.s]);

  const [{ ws, role, user }, t, c, f] = await Promise.all([requirePage(), getText(settings), getText(common), getFormat()]);
  const on = SECTIONS.find((x) => x === sp.s) ?? "workspace";
  const brand = brandOf(ws);
  const canEdit = role !== "member";

  return (
    <Page>
      <PageHead title={t.title} hint={t.hint(ws.name)} />
      <Tabs label={t.sectionsLabel} on={on} items={SECTIONS.map((id) => ({ id, label: t.sections[id], href: id === "workspace" ? "/settings" : `/settings?s=${id}` }))} />
      {!canEdit && (on === "replies" || on === "spam") && <Notice>{c.onlyAdmins}</Notice>}

      {on === "workspace" && <Workspace key={ws.name} ws={{ name: ws.name, slug: ws.slug, since: ws.created_at }} role={role} canEdit={canEdit} />}

      {on === "team" && (
        <>
          <Card flush title={t.team.title} hint={t.team.hint}>
            <Items>
              {(await listMembers(ws.id)).map((m) => (
                <Item
                  key={m.id} lead={<Avatar name={m.email} />} title={<bdi>{m.email ?? t.team.member(m.id.slice(0, 8))}</bdi>} more={t.team.since(f.day(m.joinedAt))}
                  side={
                    <>
                      {m.id === user.id && <Tag tone="brand">{t.team.you}</Tag>}
                      <Tag>{c.role[m.role]}</Tag>
                    </>
                  }
                />
              ))}
            </Items>
          </Card>
          <Notice>{t.team.invite}</Notice>
        </>
      )}

      {on === "replies" && (
        <>
          <Notice action={<LinkButton size="sm" href="/agent?s=permissions">{t.quick.openLevel}</LinkButton>}>{t.quick.level}</Notice>
          <QuickReplies canEdit={canEdit} rules={brand.quickReplies} maxPerHour={brand.quickReplyMaxPerHour} />
          <AutomationRules canEdit={canEdit} skip={brand.skip} />
          <Backlog canEdit={canEdit} queued={await countBacklog(ws.id)} />
        </>
      )}
      {on === "spam" && <SpamRules canEdit={canEdit} rules={brand.spam} />}
      {on === "alerts" && <Telegram canEdit={canEdit} ready={telegramReady()} connected={Boolean(ws.telegram_chat_id)} />}
    </Page>
  );
}
