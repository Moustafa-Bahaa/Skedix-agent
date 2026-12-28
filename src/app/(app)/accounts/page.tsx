import type { Metadata } from "next";
import { getFormat, getLocale, getText } from "@/i18n/server";
import { accounts } from "@/i18n/text/accounts";
import { errorText } from "@/i18n/text/errors";
import { requirePage } from "@/lib/auth";
import { listChannels } from "@/lib/db";
import { LinkButton } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Item, Items } from "@/ui/Items";
import { Notice } from "@/ui/Notice";
import { Page, PageHead } from "@/ui/Page";
import { Tag } from "@/ui/Tag";
import { common } from "@/i18n/text/common";
import Channels from "./Channels";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(accounts)).title} · Skedix Agent` });
export const dynamic = "force-dynamic";

/** Connecting a page comes back here (through /settings), with how it went in the address. */
export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string; code?: string; welcome?: string }> }) {
  const [{ ws, role }, sp, t, c, f, locale] = await Promise.all([requirePage(), searchParams, getText(accounts), getText(common), getFormat(), getLocale()]);
  const channels = (await listChannels(ws.id)).filter((x) => x.status !== "disconnected");
  const canEdit = role !== "member";
  return (
    <Page>
      <PageHead title={t.title} hint={t.hint}>
        {canEdit && channels.length > 0 && (
          <LinkButton tone="primary" icon="plus" href="/api/channels/connect" reload>
            {t.more}
          </LinkButton>
        )}
      </PageHead>
      {sp.welcome && <Notice tone="success">{t.welcome}</Notice>}
      {sp.connected && /^\d+$/.test(sp.connected) && sp.connected !== "0" && <Notice tone="success">{t.connected(f.num(Number(sp.connected)))}</Notice>}
      {sp.error && (
        <Notice tone="error">
          {errorText(locale, { code: sp.code, message: sp.error })}
          {sp.code === "connect_partial" && <p dir="auto">{sp.error}</p>}
        </Notice>
      )}
      {!canEdit && <Notice>{t.onlyAdmins}</Notice>}
      <Channels canEdit={canEdit} channels={channels.map((x) => ({ id: x.id, platform: x.platform, name: x.platform === "instagram" && x.username ? `@${x.username}` : x.name, broken: x.status === "error" || Boolean(x.error), error: x.error, syncedAt: x.synced_at ?? null }))} />
      <Card flush title={t.soon.title} hint={t.soon.hint}>
        <Items>
          {[t.soon.whatsapp, t.soon.tiktok].map((name) => (
            <Item key={name} title={name} side={<Tag>{c.comingSoon}</Tag>} />
          ))}
        </Items>
      </Card>
    </Page>
  );
}
