import type { Metadata } from "next";
import Link from "next/link";
import { getFormat, getText } from "@/i18n/server";
import { common } from "@/i18n/text/common";
import { inbox } from "@/i18n/text/inbox";
import { requirePage } from "@/lib/auth";
import { countBuckets, countFocus, findConversation, findOwnChannel, listChannels, openAction, pendingDraft, recentMessages } from "@/lib/db";
import { listMembers } from "@/lib/members";
import { observing } from "@/lib/processing-mode";
import { hasRecoveryGap } from "@/lib/recovery-store";
import { PERSON } from "@/modules/approvals/authority";
import { outrun } from "@/modules/approvals/deliver";
import { canReplyPrivately, isStuck } from "@/modules/conversations/rules";
import { attachmentsOf, copilotPanel } from "@/modules/copilot/panel";
import { inboxPage, inboxQuery, rowOf } from "@/modules/inbox/list";
import { mayDecide, membersMaySend } from "@/modules/policy/settings";
import { log } from "@/shared/log";
import { LinkButton } from "@/ui/Button";
import { cx } from "@/ui/cx";
import { Icon } from "@/ui/Icon";
import { Notice } from "@/ui/Notice";
import { Empty } from "@/ui/State";
import { Chips } from "@/ui/Tabs";
import AutoRefresh from "./AutoRefresh";
import Conversation from "./Conversation";
import s from "./inbox.module.css";
import List from "./List";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(inbox)).title} · Skedix Agent` });
export const dynamic = "force-dynamic";

type SP = { p?: string; t?: string; k?: string; q?: string; c?: string; f?: string };

const query = (sp: SP) => new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "")).toString();
const href = (sp: SP) => (query(sp) ? `/inbox?${query(sp)}` : "/inbox");

export default async function InboxPage({ searchParams }: { searchParams: Promise<SP> }) {
  const [{ ws, user, role }, sp, t, c, f] = await Promise.all([requirePage(), searchParams, getText(inbox), getText(common), getFormat()]);
  const focusCounts = await countFocus(ws.id, user.id);
  // Without the columns behind it (migration 0012) a focus would be an error, so it is ignored.
  const q = inboxQuery(focusCounts ? sp : { ...sp, f: undefined });
  const usual = inboxQuery({ f: q.focus, q: q.search }).bucket;
  const inTab = (b: typeof q.bucket) => (b === usual ? undefined : b);
  /** The address without the open conversation: what the list is made of. */
  const base: SP = { p: q.platform, k: q.kind, t: inTab(q.bucket), f: q.focus, q: q.search };

  const [first, channels, counts, members] = await Promise.all([
    inboxPage(ws, user.id, q),
    listChannels(ws.id),
    countBuckets(ws.id, { platform: q.platform, kind: q.kind }),
    listMembers(ws.id).catch((err) => (log.error("[inbox] team not read:", err), [])),
  ]);
  /** How a teammate is called on screen: the part of the email people recognize. */
  const team = members.map((m) => ({ id: m.id, name: m.email?.split("@")[0] ?? t.member(m.id.slice(0, 4)) }));

  /** What this person writes needs an admin first. The server decides again when it is sent. */
  const asks = role === "member" && !membersMaySend(ws);
  const conv = sp.c ? await findConversation(ws.id, sp.c).catch(() => null) : null;
  const channel = conv && (await findOwnChannel(ws.id, conv.channel_id));
  let open: React.ReactNode = null;
  if (conv && channel) {
    const [all, waiting, action] = await Promise.all([recentMessages(conv.id, 200, { withDeleted: true }), pendingDraft(conv.id), openAction(conv.id)]);
    const messages = all.filter((m) => !m.deleted_at);
    const nothingLeft = messages.length < all.length && !messages.some((m) => m.direction === "in");
    // Not offered as an answer when it can't be sent as one. It stays on record.
    const draft = waiting && outrun(waiting, messages.filter((m) => m.direction === "in").at(-1) ?? null) ? null : waiting;
    const unknown = action?.status === "unknown" ? action : null;
    const [missing, panel, files] = await Promise.all([
      conv.kind === "message" ? hasRecoveryGap(conv.id).catch((err) => (log.error("[inbox] gaps not read:", err), false)) : false,
      copilotPanel({ ws, channel, conv, messages, draft, unknownSend: Boolean(unknown), userId: user.id }), attachmentsOf(ws, conv, messages)]);
    open = (
      <Conversation
        key={`${conv.id}-${draft?.id ?? "none"}`}
        backHref={href(base)}
        me={user.id}
        team={focusCounts ? team : []}
        conv={{
          id: conv.id, kind: conv.kind, platform: conv.platform, status: conv.status, category: conv.category, contactName: conv.contact_name, postText: conv.post_text, error: conv.error, decisionReason: conv.decision_reason,
          channelName: channel.platform === "instagram" ? (channel.username ?? channel.name) : channel.name,
          canSend: conv.kind === "comment" || canReplyPrivately(conv.last_inbound_at), nothingLeft, missing, drafts: !observing(),
          stuck: isStuck(conv), assignedTo: conv.assigned_to ?? null, moved: Boolean(channel.moved_at), connected: channel.status === "active",
        }}
        unknownSend={unknown && { text: unknown.text, at: unknown.started_at }}
        messages={all.map((m) => ({ id: m.id, deleted: Boolean(m.deleted_at), recovered: Boolean(m.recovered_at), out: m.direction === "out", text: m.text, at: m.created_at, by: m.sent_by, author: m.author_name, files: files[m.id] ?? [] }))}
        draft={draft && { id: draft.id, text: draft.final_text ?? draft.text, confidence: draft.model === PERSON ? null : draft.confidence, failed: Boolean(draft.error), byPerson: draft.model === PERSON }}
        asks={{ typed: asks, draft: asks && (draft?.model === PERSON || !panel.approval || !mayDecide(ws, role, panel.approval.risk)) }}
        panel={panel}
        unreadUpTo={conv.unread ? conv.last_inbound_at : null}
      />
    );
  }

  const connected = channels.some((x) => x.status === "active");
  const filtered = Boolean(q.search || q.focus || q.kind || q.platform);
  const empty = !connected ? (
    <Empty icon="link" title={t.notConnected} action={<LinkButton tone="primary" href="/accounts">{t.connect}</LinkButton>}>{t.notConnectedHint}</Empty>
  ) : (
    <Empty compact icon={q.search ? "search" : "inbox"} title={q.search ? t.emptySearch : filtered ? t.emptyFilter : t.empty[q.bucket]} action={filtered && <LinkButton size="sm" href="/inbox">{c.clear}</LinkButton>}>
      {q.search ? t.emptySearchHint : filtered ? null : t.emptyHint}
    </Empty>
  );

  return (
    <main id="content" tabIndex={-1} className={cx(s.board, open && s.hasThread)}>
      <AutoRefresh />
      <section className={s.list} aria-label={t.list}>
        <div className={s.head}>
          <div className={s.headTop}>
            {open ? <h2>{t.title}</h2> : <h1>{t.title}</h1>}
            <Chips
              label={t.platform}
              items={(["facebook", "instagram"] as const).map((p) => ({ id: p, label: c.platform[p], href: href({ ...base, p: q.platform === p ? undefined : p }), on: q.platform === p }))}
            />
          </div>
          <form className={s.search} action="/inbox" role="search">
            <Icon name="search" size={17} />
            <input name="q" type="search" key={q.search ?? ""} defaultValue={q.search ?? ""} placeholder={t.searchLabel} aria-label={t.searchLabel} dir="auto" maxLength={100} />
            {(["p", "k", "f"] as const).map((k) => base[k] && <input key={k} type="hidden" name={k} value={base[k]} />)}
          </form>
          <nav className={s.buckets} aria-label={t.status}>
            {(["wait", "auto", "answered", "closed", "all"] as const).map((b) => (
              <Link key={b} href={href({ ...base, t: inTab(b) })} className={cx(q.bucket === b && s.on)} aria-current={q.bucket === b ? "page" : undefined} title={t.bucket[b].hint}>
                <span>{t.bucket[b].label}</span>
                <b>{f.num(counts[b])}</b>
              </Link>
            ))}
          </nav>
          <Chips
            label={t.filter}
            items={[
              ...(focusCounts
                ? (["unread", "important", "mine"] as const).map((x) => ({ id: x, label: t.focus[x].label, title: t.focus[x].hint, count: focusCounts[x], href: href({ ...base, f: q.focus === x ? undefined : x }), on: q.focus === x }))
                : []),
              ...(["comment", "message"] as const).map((k) => ({ id: k, label: t.kinds[k], href: href({ ...base, k: q.kind === k ? undefined : k }), on: q.kind === k })),
            ]}
          />
        </div>
        <List key={query(base)} first={first} open={conv && channel ? rowOf(conv) : null} filters={query(base)} me={user.id} team={team} asks={asks} now={Date.now()} empty={empty} />
      </section>

      {open ?? (
        <section className={cx(s.thread, s.none)}>
          {sp.c && <Notice tone="warning">{t.gone}</Notice>}
          <Empty icon="message-square" title={t.chooseTitle(counts.wait)}>
            {t.chooseHint(counts.wait)}
          </Empty>
        </section>
      )}
    </main>
  );
}
