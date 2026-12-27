import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth";
import {
  getChannel,
  findConversation,
  listChannels,
  listConversations,
  countBacklog,
  countBuckets,
  openAction,
  listMessages,
  pendingDraft,
} from "@/lib/db";
import { inboxOverview } from "@/modules/analytics/overview";
import { canReplyPrivately, isStuck, REASON, WAITING, type Bucket } from "@/modules/conversations/rules";
import type { ConversationRow, Platform } from "@/shared/types";
import AutoRefresh from "./AutoRefresh";
import ConversationList, { type ListItem } from "./ConversationList";
import Overview from "./Overview";
import Thread from "./Thread";
import { CATEGORY, initialOf, timeAgo } from "./labels";

export const metadata: Metadata = { title: "صندوق الوارد · Skedix Agent" };
export const dynamic = "force-dynamic";

type SP = { p?: string; t?: string; k?: string; q?: string; c?: string };

/** Who has the conversation now. "wait" is the default view. */
const TABS: { id: Bucket; label: string; hint: string }[] = [
  { id: "wait", label: "مستنيك", hint: "محتاجة ردك أو قرارك" },
  { id: "auto", label: "شغالين", hint: "في الطابور أو مستنية أوتوميشن Meta" },
  { id: "answered", label: "اترد", hint: "ردك، أو رد المساعد، أو الرد السريع" },
  { id: "closed", label: "اتقفلت", hint: "سبام، أو من غير كلام، أو اتمسحت، أو خلصت منها" },
  { id: "all", label: "الكل", hint: "كل المحادثات" },
];

const KINDS = [
  { id: undefined, label: "الكل" },
  { id: "comment", label: "كومنتات" },
  { id: "message", label: "رسايل" },
] as const;

const PLATFORM_AR: Record<string, string> = { facebook: "فيسبوك", instagram: "إنستجرام", tiktok: "تيك توك" };

function href(sp: SP, patch: Partial<SP>) {
  const next = { ...sp, ...patch };
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `/inbox?${s}` : "/inbox";
}

/** The short label on each row: where the conversation stands and why. */
function tagFor(c: ConversationRow): { cls: string; label: string } {
  const r = c.decision_reason ?? "";
  switch (c.status) {
    case "error":
      return { cls: "error", label: "فيه مشكلة" };
    case "pending_approval":
    case "needs_owner":
      if (r === REASON.sendUnknown) return { cls: "error", label: "الرد وصل؟" };
      if (r.startsWith("might be spam")) return { cls: "spam", label: "ممكن سبام" };
      return c.category ? { cls: c.category, label: CATEGORY[c.category] ?? c.category } : { cls: "", label: "محتاجة ردك" };
    case "new":
      if (isStuck(c)) return { cls: "error", label: "اتقطعت" };
      if (r === REASON.waitingAutomation) return { cls: "auto", label: "مستني Meta" };
      if (r === REASON.backlog || r.startsWith(REASON.working)) return { cls: "auto", label: "في الطابور" };
      return { cls: "auto", label: "بيتقري" };
    case "auto_replied":
      return { cls: "done", label: r.startsWith(REASON.quickReply) ? "رد سريع" : "رد المساعد" };
    case "replied":
      return { cls: "done", label: r === "answered on the platform" ? "اترد من المنصة" : "ردك" };
    case "done":
      return { cls: "closed", label: r === REASON.noWords ? "من غير كلام" : "خلصت" };
    case "ignored":
      if (r.startsWith("spam") || r === "hidden as spam by owner") return { cls: "closed", label: "سبام" };
      if (r === "comment deleted on the platform") return { cls: "closed", label: "اتمسح" };
      return { cls: "closed", label: "اتقفل" };
    default:
      return { cls: "", label: "جديد" };
  }
}

export default async function InboxPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { ws } = await requirePage();
  const sp = await searchParams;
  const platform = sp.p === "facebook" || sp.p === "instagram" ? (sp.p as Platform) : undefined;
  // Searching looks everywhere unless a tab was picked.
  const tab: Bucket = TABS.some((t) => t.id === sp.t) ? (sp.t as Bucket) : sp.q ? "all" : "wait";
  const kind = sp.k === "comment" || sp.k === "message" ? sp.k : undefined;

  const [list, channels, counts] = await Promise.all([
    listConversations(ws.id, { platform, kind, bucket: tab, search: sp.q }),
    listChannels(ws.id),
    countBuckets(ws.id, { platform, kind }),
  ]);

  let selected = null as null | {
    conv: ConversationRow;
    channelName: string;
    messages: Awaited<ReturnType<typeof listMessages>>;
    draft: Awaited<ReturnType<typeof pendingDraft>>;
    unknownSend: { text: string; at: string } | null;
  };
  if (sp.c) {
    try {
      const conv = await findConversation(ws.id, sp.c);
      if (conv) {
        const [messages, draft, channel, action] = await Promise.all([
          listMessages(conv.id),
          pendingDraft(conv.id),
          getChannel(conv.channel_id),
          openAction(conv.id),
        ]);
        selected = { conv, messages, draft, unknownSend: action?.status === "unknown" ? { text: action.text, at: action.started_at } : null, channelName: channel.platform === "instagram" ? (channel.username ?? channel.name) : channel.name };
      }
    } catch {
      selected = null;
    }
  }


  return (
    <div className={`main${selected ? " has-thread" : ""}`}>
      <AutoRefresh />
      <section className="panel list" aria-label="المحادثات">
        <div className="head">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
            <h1>صندوق الوارد</h1>
            {platform && <span className="muted">{PLATFORM_AR[platform]} بس</span>}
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
            {kind && <input type="hidden" name="k" value={kind} />}
          </form>
          <nav className="buckets" aria-label="حالة المحادثات">
            {TABS.map((t) => (
              <Link
                key={t.id}
                href={href(sp, { t: t.id === "wait" ? undefined : t.id, c: undefined })}
                className={`${tab === t.id ? "on" : ""} b-${t.id}`}
                aria-current={tab === t.id ? "page" : undefined}
                title={t.hint}
              >
                <span>{t.label}</span>
                <span className="n">{counts[t.id].toLocaleString("ar-EG")}</span>
              </Link>
            ))}
          </nav>
          <div className="kinds" role="group" aria-label="النوع">
            {KINDS.map((k) => (
              <Link key={k.label} href={href(sp, { k: k.id, c: undefined })} className={kind === k.id ? "on" : ""} aria-current={kind === k.id ? "true" : undefined}>
                {k.label}
              </Link>
            ))}
            <span className="muted hint">{TABS.find((t) => t.id === tab)?.hint}</span>
          </div>
        </div>
        <ConversationList
          items={list.map((c): ListItem => ({
            id: c.id,
            href: href(sp, { c: c.id }),
            on: c.id === sp.c,
            quiet: !WAITING.includes(c.status) && !isStuck(c),
            name: c.contact_name ?? "بدون اسم",
            initial: initialOf(c.contact_name),
            platform: c.platform,
            time: timeAgo(c.last_message_at),
            text: c.last_message_text ?? "",
            source: `${c.kind === "comment" ? "كومنت" : "رسالة"} ${PLATFORM_AR[c.platform] ?? c.platform}`,
            tag: tagFor(c),
          }))}
          empty={
            <div className="empty">
              {channels.some((c) => c.status === "active") ? (
                <p>
                  {sp.q
                    ? "مفيش نتايج للبحث ده."
                    : tab === "wait"
                      ? "مفيش حاجة مستنياك دلوقتي."
                      : tab === "auto"
                        ? "مفيش حاجة في الطابور دلوقتي."
                        : "مفيش محادثات هنا."}
                </p>
              ) : (
                <>
                  <p>اربط صفحة فيسبوك (وحساب إنستجرام المربوط بيها) عشان الكومنتات والرسايل توصل هنا.</p>
                  <a className="btn primary" href="/settings">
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
              stuck: isStuck(selected.conv),
            }}
            unknownSend={selected.unknownSend}
            messages={selected.messages.map((m) => ({ id: m.id, out: m.direction === "out", text: m.text, at: m.created_at, by: m.sent_by, author: m.author_name }))}
            draft={selected.draft ? { id: selected.draft.id, text: selected.draft.final_text ?? selected.draft.text, confidence: selected.draft.confidence, failed: Boolean(selected.draft.error) } : null}
          />
        ) : (
          <Overview data={await inboxOverview(ws.id)} backlog={await countBacklog(ws.id)} brandName={ws.name} connected={channels.some((c) => c.status === "active")} />
        )}
      </main>
    </div>
  );
}
