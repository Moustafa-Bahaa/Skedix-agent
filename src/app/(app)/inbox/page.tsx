import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth";
import { countBuckets, countFocus, findConversation, findOwnChannel, listChannels, listConversations, openAction, pendingDraft, recentMessages, type Focus } from "@/lib/db";
import { listMembers } from "@/lib/members";
import { attachmentsOf, copilotPanel } from "@/modules/copilot/panel";
import { canReplyPrivately, isStuck, REASON, WAITING, type Bucket } from "@/modules/conversations/rules";
import { log } from "@/shared/log";
import type { ConversationRow, Platform } from "@/shared/types";
import { num } from "../format";
import AutoRefresh from "./AutoRefresh";
import Conversation from "./Conversation";
import ConversationList, { type ListItem } from "./ConversationList";
import { CATEGORY, initialOf, timeAgo } from "./labels";

export const metadata: Metadata = { title: "صندوق الوارد · Skedix Agent" };
export const dynamic = "force-dynamic";

type SP = { p?: string; t?: string; k?: string; q?: string; c?: string; f?: string };

/** Who has the conversation now. "wait" is the default view. */
const TABS: { id: Bucket; label: string; hint: string }[] = [
  { id: "wait", label: "مستنيك", hint: "محتاجة ردك أو قرارك" },
  { id: "auto", label: "شغالين", hint: "في الطابور أو مستنية أوتوميشن Meta" },
  { id: "answered", label: "اترد", hint: "ردك، أو رد المساعد، أو الرد السريع" },
  { id: "closed", label: "اتقفلت", hint: "سبام، أو من غير كلام، أو اتمسحت، أو خلصت منها" },
  { id: "all", label: "الكل", hint: "كل المحادثات" },
];

const KINDS = [
  { id: "comment", label: "كومنتات" },
  { id: "message", label: "رسايل" },
] as const;

/** What to look at first. On top of the tab and the kind. */
const FOCUS: { id: Focus; label: string; hint: string }[] = [
  { id: "unread", label: "غير مقروءة", hint: "وصل فيها كلام جديد محدش من الفريق فتحه" },
  { id: "important", label: "مهمة", hint: "شكاوى، وطلبات شغل، وكلام حاد، وردود مش مؤكد وصلت" },
  { id: "mine", label: "بتابعها أنا", hint: "المحادثات المتوزعة عليك" },
];

const PLATFORMS = [undefined, "facebook", "instagram"] as const;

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

/** How a teammate is called on screen: the part of the email people recognize. */
const nameOf = (m: { id: string; email: string | null }) => m.email?.split("@")[0] ?? `عضو ${m.id.slice(0, 4)}`;

export default async function InboxPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { ws, user } = await requirePage();
  const sp = await searchParams;
  const platform = sp.p === "facebook" || sp.p === "instagram" ? (sp.p as Platform) : undefined;
  const focusCounts = await countFocus(ws.id, user.id);
  // Without the columns behind it (migration 0012) a focus would be an error, so it is ignored.
  const focus = focusCounts ? FOCUS.find((f) => f.id === sp.f)?.id : undefined;
  // Searching, or picking a focus, looks everywhere unless a tab was picked.
  const tab: Bucket = TABS.some((t) => t.id === sp.t) ? (sp.t as Bucket) : sp.q || focus ? "all" : "wait";
  const kind = sp.k === "comment" || sp.k === "message" ? sp.k : undefined;

  const [list, channels, counts, members] = await Promise.all([
    listConversations(ws.id, { platform, kind, bucket: tab, search: sp.q, focus, userId: user.id }),
    listChannels(ws.id),
    countBuckets(ws.id, { platform, kind }),
    listMembers(ws.id).catch((err) => (log.error("[inbox] team not read:", err), [])),
  ]);
  const names = new Map(members.map((m) => [m.id, nameOf(m)]));

  const conv = sp.c ? await findConversation(ws.id, sp.c).catch(() => null) : null;
  const channel = conv && (await findOwnChannel(ws.id, conv.channel_id));
  let open: React.ReactNode = null;
  if (conv && channel) {
    const [messages, draft, action] = await Promise.all([recentMessages(conv.id, 200), pendingDraft(conv.id), openAction(conv.id)]);
    const unknown = action?.status === "unknown" ? action : null;
    const [panel, files] = await Promise.all([copilotPanel({ ws, channel, conv, messages, draft, unknownSend: Boolean(unknown), userId: user.id }), attachmentsOf(ws, conv, messages)]);
    open = (
      <Conversation
        key={`${conv.id}-${draft?.id ?? "none"}`}
        backHref={href(sp, { c: undefined })}
        me={user.id}
        team={focusCounts ? members.map((m) => ({ id: m.id, name: nameOf(m) })) : []}
        conv={{
          id: conv.id,
          kind: conv.kind,
          platform: conv.platform,
          status: conv.status,
          category: conv.category,
          contactName: conv.contact_name,
          postText: conv.post_text,
          error: conv.error,
          decisionReason: conv.decision_reason,
          channelName: channel.platform === "instagram" ? (channel.username ?? channel.name) : channel.name,
          canSend: conv.kind === "comment" || canReplyPrivately(conv.last_inbound_at),
          stuck: isStuck(conv),
          assignedTo: conv.assigned_to ?? null,
        }}
        unknownSend={unknown && { text: unknown.text, at: unknown.started_at }}
        messages={messages.map((m) => ({ id: m.id, out: m.direction === "out", text: m.text, at: m.created_at, by: m.sent_by, author: m.author_name, files: files[m.id] ?? [] }))}
        draft={draft && { id: draft.id, text: draft.final_text ?? draft.text, confidence: draft.confidence, failed: Boolean(draft.error) }}
        panel={panel}
        unreadUpTo={conv.unread ? conv.last_inbound_at : null}
      />
    );
  }

  return (
    <div className={`main${open ? " has-thread" : ""}`}>
      <AutoRefresh />
      <section className="panel list" aria-label="المحادثات">
        <div className="head">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h1>صندوق الوارد</h1>
            <nav className="platforms" aria-label="المنصة">
              {PLATFORMS.map((p) => (
                <Link key={p ?? "all"} href={href(sp, { p, c: undefined })} className={platform === p ? "on" : ""} aria-current={platform === p ? "true" : undefined}>
                  {p ? PLATFORM_AR[p] : "الكل"}
                </Link>
              ))}
            </nav>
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
            {focus && <input type="hidden" name="f" value={focus} />}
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
                <span className="n">{counts[t.id].toLocaleString("ar-EG-u-nu-latn")}</span>
              </Link>
            ))}
          </nav>
          <div className="kinds" role="group" aria-label="تصفية">
            {focusCounts &&
              FOCUS.map((f) => (
                <Link key={f.id} href={href(sp, { f: focus === f.id ? undefined : f.id, c: undefined })} className={focus === f.id ? "on" : ""} aria-current={focus === f.id ? "true" : undefined} title={f.hint}>
                  {f.label}
                  {focusCounts[f.id] > 0 && <b>{num(focusCounts[f.id])}</b>}
                </Link>
              ))}
            {KINDS.map((k) => (
              <Link key={k.id} href={href(sp, { k: kind === k.id ? undefined : k.id, c: undefined })} className={kind === k.id ? "on" : ""} aria-current={kind === k.id ? "true" : undefined}>
                {k.label}
              </Link>
            ))}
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
            unread: Boolean(c.unread) && c.id !== sp.c,
            important: c.priority === 2 && (WAITING.includes(c.status) || c.status === "new"),
            owner: c.assigned_to ? (c.assigned_to === user.id ? "عندك" : (names.get(c.assigned_to) ?? "عضو سابق")) : null,
          }))}
          empty={
            <div className="empty">
              {channels.some((c) => c.status === "active") ? (
                <p>
                  {sp.q
                    ? "مفيش نتايج للبحث ده."
                    : focus
                      ? "مفيش محادثات بالتصفية دي."
                    : tab === "wait"
                      ? "مفيش حاجة مستنياك دلوقتي."
                      : tab === "auto"
                        ? "مفيش حاجة في الطابور دلوقتي."
                        : "مفيش محادثات هنا."}
                </p>
              ) : (
                <>
                  <p>اربط صفحة فيسبوك (وحساب إنستجرام المربوط بيها) عشان الكومنتات والرسايل توصل هنا.</p>
                  <a className="btn primary" href="/accounts">
                    اربط صفحة
                  </a>
                </>
              )}
            </div>
          }
        />
      </section>

      {open ?? (
        <main className="panel thread">
          <div className="pick-one">
            <h2>{counts.wait ? `${num(counts.wait)} محادثة مستنياك` : "مفيش حاجة مستنياك"}</h2>
            <p className="muted">{counts.wait ? "اختار محادثة من القايمة، وهتلاقي جنبها رأي المساعد فيها." : "أول ما ييجي كومنت أو رسالة، هتظهر في القايمة."}</p>
          </div>
        </main>
      )}
    </div>
  );
}
