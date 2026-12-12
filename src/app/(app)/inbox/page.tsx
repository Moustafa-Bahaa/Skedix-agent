import type { Metadata } from "next";
import Link from "next/link";
import { canReplyPrivately } from "@/lib/agent";
import { requirePage } from "@/lib/auth";
import {
  getChannel,
  getConversation,
  listChannels,
  listConversations,
  countBacklog,
  inboxOverview,
  listMessages,
  pendingDraft,
  WAITING,
  type ConversationRow,
  type Platform,
} from "@/lib/db";
import AutoRefresh from "./AutoRefresh";
import ConversationList, { type ListItem } from "./ConversationList";
import Overview from "./Overview";
import Thread from "./Thread";
import { CATEGORY, initialOf, timeAgo } from "./labels";

export const metadata: Metadata = { title: "صندوق الوارد · Skedix Agent" };
export const dynamic = "force-dynamic";

type SP = { p?: string; t?: string; q?: string; c?: string };

const TABS = [
  { id: "all", label: "الكل" },
  { id: "wait", label: "مستني ردك" },
  { id: "message", label: "رسايل" },
  { id: "comment", label: "كومنتات" },
];

function href(sp: SP, patch: Partial<SP>) {
  const next = { ...sp, ...patch };
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `/inbox?${s}` : "/inbox";
}

function tagFor(c: ConversationRow) {
  if (c.status === "error") return { cls: "error", label: "فيه مشكلة" };
  if (c.status === "replied" || c.status === "auto_replied") return { cls: "", label: "اتبعت" };
  if (c.status === "done") return { cls: "", label: c.decision_reason?.startsWith("auto:") ? "اتقفل لوحده" : "خلصت" };
  if (c.status === "ignored") return { cls: "", label: "اتقفل لوحده" };
  if (c.decision_reason === "backlog" || c.decision_reason?.startsWith("auto: working since")) return { cls: "", label: "في الطابور" };
  if (c.decision_reason === "auto: waiting for business suite") return { cls: "", label: "مستني أوتوميشن Meta" };
  if (c.category) return { cls: c.category, label: CATEGORY[c.category] ?? c.category };
  return { cls: "", label: "جديد" };
}

export default async function InboxPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { ws } = await requirePage();
  const sp = await searchParams;
  const platform = sp.p === "facebook" || sp.p === "instagram" ? (sp.p as Platform) : undefined;
  const tab = TABS.some((t) => t.id === sp.t) ? sp.t! : "all";

  const [list, channels] = await Promise.all([
    listConversations(ws.id, {
      platform,
      kind: tab === "message" || tab === "comment" ? tab : undefined,
      waiting: tab === "wait",
      search: sp.q,
    }),
    listChannels(ws.id),
  ]);

  let selected = null as null | {
    conv: ConversationRow;
    channelName: string;
    messages: Awaited<ReturnType<typeof listMessages>>;
    draft: Awaited<ReturnType<typeof pendingDraft>>;
  };
  if (sp.c) {
    try {
      const conv = await getConversation(sp.c);
      if (conv.workspace_id === ws.id) {
        const [messages, draft, channel] = await Promise.all([
          listMessages(conv.id),
          pendingDraft(conv.id),
          getChannel(conv.channel_id),
        ]);
        selected = { conv, messages, draft, channelName: channel.platform === "instagram" ? (channel.username ?? channel.name) : channel.name };
      }
    } catch {
      selected = null;
    }
  }

  const waitingCount = list.filter((c) => WAITING.includes(c.status)).length;

  return (
    <div className={`main${selected ? " has-thread" : ""}`}>
      <AutoRefresh />
      <section className="panel list" aria-label="المحادثات">
        <div className="head">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
            <h1>صندوق الوارد</h1>
            {tab !== "wait" && waitingCount > 0 && <span className="muted">{waitingCount} مستنيين ردك</span>}
          </div>
          <form className="search" action="/inbox" role="search">
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            <label className="sr" htmlFor="q">
              بحث
            </label>
            <input id="q" name="q" type="search" defaultValue={sp.q ?? ""} placeholder="دوّر باسم أو كلمة" />
            {platform && <input type="hidden" name="p" value={platform} />}
            {tab !== "all" && <input type="hidden" name="t" value={tab} />}
          </form>
          <nav className="tabs" aria-label="فلتر">
            {TABS.map((t) => (
              <Link key={t.id} href={href(sp, { t: t.id === "all" ? undefined : t.id, c: undefined })} className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "page" : undefined}>
                {t.label}
              </Link>
            ))}
          </nav>
        </div>
        <ConversationList
          items={list.map((c): ListItem => ({
            id: c.id,
            href: href(sp, { c: c.id }),
            on: c.id === sp.c,
            quiet: !WAITING.includes(c.status) && c.status !== "new",
            name: c.contact_name ?? "بدون اسم",
            initial: initialOf(c.contact_name),
            platform: c.platform,
            time: timeAgo(c.last_message_at),
            text: c.last_message_text ?? "",
            source: `${c.kind === "comment" ? "كومنت" : "رسالة"} ${c.platform === "facebook" ? "فيسبوك" : "إنستجرام"}`,
            tag: tagFor(c),
          }))}
          empty={
            <div className="empty">
              {channels.some((c) => c.status === "active") ? (
                <p>{tab === "wait" ? "مفيش حاجة مستنياك. كله اترد عليه." : sp.q ? "مفيش نتايج للبحث ده." : "لسه مفيش كومنتات أو رسايل. أول ما توصل هتظهر هنا."}</p>
              ) : (
                <>
                  <p>اربط صفحة فيسبوك (وحساب إنستجرام المربوط بيها) عشان الكومنتات والرسايل توصل هنا.</p>
                  <a className="btn primary" href="/settings#channels">
                    اربط صفحة
                  </a>
                </>
              )}
            </div>
          }
        />
      </section>

      <main className="panel thread">
        {selected ? (
          <Thread
            key={`${selected.conv.id}-${selected.draft?.id ?? "none"}`}
            backHref={href(sp, { c: undefined })}
            conv={{
              id: selected.conv.id,
              kind: selected.conv.kind,
              platform: selected.conv.platform,
              status: selected.conv.status,
              category: selected.conv.category,
              contactName: selected.conv.contact_name,
              postText: selected.conv.post_text,
              error: selected.conv.error,
              decisionReason: selected.conv.decision_reason,
              channelName: selected.channelName,
              canSend: selected.conv.kind === "comment" || canReplyPrivately(selected.conv.last_inbound_at),
            }}
            messages={selected.messages.map((m) => ({ id: m.id, out: m.direction === "out", text: m.text, at: m.created_at, by: m.sent_by, author: m.author_name }))}
            draft={selected.draft ? { id: selected.draft.id, text: selected.draft.text, confidence: selected.draft.confidence } : null}
          />
        ) : (
          <Overview data={await inboxOverview(ws.id)} backlog={await countBacklog(ws.id)} brandName={ws.name} connected={channels.some((c) => c.status === "active")} />
        )}
      </main>
    </div>
  );
}
