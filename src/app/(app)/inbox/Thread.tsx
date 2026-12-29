"use client";

import { useEffect, useRef } from "react";
import { useFormat, useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { inbox } from "@/i18n/text/inbox";
import { REASON } from "@/modules/conversations/rules";
import { Button, LinkButton } from "@/ui/Button";
import { cx } from "@/ui/cx";
import { Select, Textarea } from "@/ui/Field";
import { Icon } from "@/ui/Icon";
import { Menu, type MenuItem } from "@/ui/Menu";
import { Notice } from "@/ui/Notice";
import { Avatar, Tag } from "@/ui/Tag";
import { categoryTone } from "../_shell/tones";
import type { Actions, Do } from "./Conversation";
import s from "./inbox.module.css";

export interface ThreadProps {
  backHref: string;
  /** The person signed in. */
  me: string;
  /** Who can take care of it. Empty when it can't be shared out (not ready on the server). */
  team: { id: string; name: string }[];
  conv: {
    id: string;
    kind: "comment" | "message";
    platform: "facebook" | "instagram";
    status: string;
    category: string | null;
    contactName: string | null;
    postText: string | null;
    error: string | null;
    decisionReason: string | null;
    channelName: string;
    canSend: boolean;
    /** The assistant can be asked for one. Not in observe mode. */
    drafts: boolean;
    /** The person deleted every message there was to answer. */
    nothingLeft: boolean;
    /** Messages of this chat are known to be missing here. */
    missing: boolean;
    assignedTo: string | null;
    /** The run that was preparing a reply was cut off. */
    stuck: boolean;
    /** The page is another workspace's now: this can only be read. */
    moved: boolean;
    /** False: the page was disconnected, so nothing can be sent. */
    connected: boolean;
  };
  messages: { id: string; out: boolean; text: string; at: string; by: string; author: string | null; /** Whoever wrote it deleted it on the platform. */ deleted: boolean; /** No webhook brought it: it was read back later. */ recovered: boolean; files: { type: "image" | "video" | "audio" | "file"; url: string }[] }[];
  /** `failed`: the last attempt to send it was refused, so nothing was posted. */
  draft: { id: string; text: string; confidence: number | null; failed: boolean; byPerson: boolean } | null;
  /** Whether an admin must approve what this person sends: their own words, and the draft as it is. */
  asks: { typed: boolean; draft: boolean };
  /** A reply that may or may not have reached the platform. Nothing else is sent until it is settled. */
  unknownSend: { text: string; at: string } | null;
  /** Shared with the copilot (see Conversation.tsx). */
  text: string;
  setText: (t: string) => void;
  reply: React.RefObject<HTMLTextAreaElement | null>;
  run: Do;
  busy: string | null;
  err: string | null;
  sent: boolean;
  /** What looking for a reply with an unknown outcome brought. */
  looked: "seen" | "not_found" | null;
  openCopilot: () => void;
  /** Asks first: everyone stops seeing the comment. */
  askHide: () => void;
}

/** What a message without words is stored as (lib/meta/adapters/shared.ts). */
const ATTACHMENT = "(صورة أو ملف مرفق)";

/** And one that recovery found without readable words (lib/meta/message-recovery.ts). */
const NO_TEXT = "(رسالة من غير نص ظاهر: صورة أو ملف أو مشاركة)";

/** The middle of the inbox: what was said, and the answer. */
export default function Thread(p: ThreadProps) {
  const { backHref, me, team, conv, messages, draft, unknownSend, asks, text, setText, reply, run, busy, err, sent, looked, openCopilot, askHide } = p;
  const t = useText(inbox);
  const c = useText(common);
  const f = useFormat();
  const scroller = useRef<HTMLDivElement>(null);
  const newest = messages.at(-1)?.id;
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [newest]);

  const platform = c.platform[conv.platform];
  const reason = conv.decisionReason ?? "";
  const closed = conv.status === "done" || conv.status === "ignored";
  const edited = draft && text.trim() !== draft.text.trim();
  const blocked = busy !== null || !conv.canSend || !conv.connected || Boolean(unknownSend);
  const asking = draft && !edited ? asks.draft : asks.typed;

  const story =
    conv.moved ? t.note.moved
    : conv.status === "auto_replied" ? t.note.auto
    : reason === REASON.answeredOnPlatform ? t.note.answeredThere(platform)
    : reason === REASON.deletedOnPlatform ? t.note.deleted
    : reason === REASON.waitingAutomation ? t.note.waitingMeta
    : reason === REASON.noWords ? t.note.noWords
    : reason === REASON.otherAutomation ? t.note.otherAutomation
    : conv.status === "ignored" ? t.note.spam
    : null;
  /** The one thing to know before answering, the most pressing first. */
  const warning =
    unknownSend ? null
    : !conv.connected ? t.note.disconnected
    : conv.nothingLeft ? t.note.nothingLeft
    : !conv.canSend ? t.note.window(platform)
    : draft?.failed && busy !== "send" ? t.note.lastFailed(platform)
    : conv.status === "error" ? t.note.error
    : conv.stuck ? t.note.stuck
    : reason === REASON.messageDeleted && !draft ? t.note.messageDeleted
    : reason === REASON.draftTooOld && !draft ? t.note.draftTooOld(conv.drafts)
    : reason === REASON.messageRecovered && conv.status === "needs_owner" && !draft ? t.note.messageRecovered(conv.drafts)
    : reason === REASON.olderMessage && !draft ? t.note.olderMessage
    : reason.startsWith("held: quick reply has a restricted link") ? t.note.restrictedLink
    : conv.status === "needs_owner" && reason === REASON.interrupted ? t.note.interrupted
    : conv.status === "needs_owner" && reason === REASON.observed ? t.note.observed
    : conv.status === "needs_owner" && !draft && (conv.category === "job_request" || conv.category === "complaint") ? t.note.byPerson(c.category[conv.category])
    : asking ? t.note.needsApproval
    : null;

  const act = (label: Actions) => () => void run(label, { action: label });
  const menu: MenuItem[] = closed || conv.moved
    ? []
    : [
        ...(conv.kind === "comment"
          ? [
              { id: "spam", label: t.markSpam, icon: "ban" as const, disabled: busy !== null, onSelect: act("spam") },
              ...(conv.category === "spam" ? [{ id: "hide", label: t.hide, icon: "eye-off" as const, danger: true, disabled: busy !== null, onSelect: askHide }] : []),
            ]
          : []),
      ];

  return (
    <>
      <header className={s.threadHead}>
        <LinkButton href={backHref} tone="quiet" size="sm" icon="chevron-left" iconOnly className={s.back}>
          {t.backToList}
        </LinkButton>
        <Avatar name={conv.contactName} platform={conv.platform} />
        <div className={s.who}>
          <h1>
            <bdi>{conv.contactName ?? c.noName}</bdi>
          </h1>
          <p>
            {t.on(conv.kind, platform, conv.channelName)}
            {conv.category && <Tag tone={categoryTone(conv.category)}>{c.category[conv.category] ?? conv.category}</Tag>}
          </p>
        </div>
        <div className={s.headActions}>
          <Button size="sm" icon="sparkles" className={s.copilotButton} onClick={openCopilot}>
            {t.copilot.open}
          </Button>
          {conv.moved ? null : <>
          {team.length > 0 && !closed && (
            <Select label={t.assignee} hideLabel size="sm" className={s.assignee} value={conv.assignedTo ?? ""} disabled={busy !== null} onChange={(e) => void run("assign", { action: "assign", to: e.target.value || null })}>
              <option value="">{t.nobody}</option>
              {team.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id === me ? t.me : m.name}
                </option>
              ))}
              {conv.assignedTo && !team.some((m) => m.id === conv.assignedTo) && <option value={conv.assignedTo}>{t.former}</option>}
            </Select>
          )}
          {closed ? (
            <Button size="sm" busy={busy === "reopen"} disabled={busy !== null} onClick={act("reopen")}>
              {conv.status === "ignored" && reason.startsWith("spam") ? t.notSpam : t.reopen}
            </Button>
          ) : (
            <Button size="sm" icon="check" busy={busy === "done"} disabled={busy !== null} onClick={act("done")}>
              {t.close}
            </Button>
          )}
          </>}
          {menu.length > 0 && (
            <Menu
              label={t.actions} items={menu}
              trigger={
                <span className={s.dots}>
                  <Icon name="ellipsis" />
                </span>
              }
            />
          )}
        </div>
      </header>

      <div className={s.messages} ref={scroller} tabIndex={0} role="log" aria-label={t.list}>
        {conv.kind === "comment" && conv.postText && (
          <p className={s.post}>
            <b>{t.post}</b> <bdi>{conv.postText.slice(0, 220)}</bdi>
          </p>
        )}
        {!messages.length && <p className={s.post}>{t.noMessages}</p>}
        {messages.map((m, i) => (
          <div key={m.id} className={s.message}>
            {(i === 0 || f.day(m.at) !== f.day(messages[i - 1].at)) && <span className={s.date}>{f.day(m.at)}</span>}
            <div className={cx(s.bubble, m.out && s.out)}>
              {m.deleted ? <span className={s.gone}>{t.messageGone}</span> : !(m.files.length && m.text === ATTACHMENT) && <span dir="auto">{m.text === ATTACHMENT ? t.attachment : m.text === NO_TEXT ? t.noText : m.text}</span>}
              {m.files.map((x, n) => (
                <a key={n} href={x.url} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element -- Meta's own link, which stops working after a while */}
                  {x.type === "image" ? <img src={x.url} alt={t.image} loading="lazy" referrerPolicy="no-referrer" /> : t.openFile[x.type]}
                </a>
              ))}
              <span className={s.meta}>
                {f.clock(m.at)}
                {m.out && <> · {m.by === "agent" ? t.by.agent : m.author ? t.by.platform(platform) : t.by.owner}</>}
                {m.recovered && !m.deleted && <> · {t.recovered}</>}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className={s.composer}>
        {conv.missing && <Notice>{t.note.missing(platform)}</Notice>}
        {story && <Notice>{story}</Notice>}
        {!conv.moved && <>
        {unknownSend && (
          <Notice tone="error">
            <p>{t.unknown.what(platform, f.clock(unknownSend.at))}</p>
            {unknownSend.text && <blockquote className={s.quote} dir="auto">{unknownSend.text.slice(0, 200)}</blockquote>}
            {looked && <p>{looked === "seen" ? t.unknown.seen(platform) : t.unknown.notFound(platform)}</p>}
            <div className={s.actions}>
              <Button size="sm" icon="search" busy={busy === "check"} disabled={busy !== null} onClick={() => void run("check", { action: "settle", how: "check" })}>
                {busy === "check" ? t.unknown.looking : t.unknown.look}
              </Button>
              <Button size="sm" disabled={busy !== null} onClick={() => void run("settle", { action: "settle", how: "was_sent" })}>
                {t.unknown.arrived}
              </Button>
              <Button size="sm" tone="danger" disabled={busy !== null} onClick={() => void run("settle", { action: "settle", how: "not_sent" })}>
                {t.unknown.didNot}
              </Button>
            </div>
          </Notice>
        )}
        {warning && <Notice tone={conv.status === "error" || draft?.failed ? "error" : "warning"}>{warning}</Notice>}
        {err && <Notice tone="error">{err}</Notice>}

        {draft && !sent && (
          <div className={s.draftLine}>
            <Tag tone={edited ? "neutral" : "brand"} icon={edited || draft.byPerson ? "pencil" : "sparkles"}>
              {edited ? t.edited : draft.byPerson ? t.written : t.draft}
            </Tag>
            {draft.confidence !== null && (
              <span>
                {t.confidence} <b>{f.percent(draft.confidence)}</b>
              </span>
            )}
            {edited && (
              <Button tone="quiet" size="sm" onClick={() => setText(draft.text)}>
                {t.restore}
              </Button>
            )}
          </div>
        )}
        <Textarea ref={reply} label={t.reply} hideLabel rows={3} maxLength={2000} placeholder={t.replyPlaceholder} disabled={!conv.canSend} value={text} onChange={(e) => setText(e.target.value)} />
        <div className={s.actions}>
          <Button tone="primary" icon="send" busy={busy === "send"} disabled={blocked || !text.trim()} onClick={() => void run("send", { action: "reply", text, draftId: draft?.id })}>
            {busy === "send" ? t.sending : asking ? t.askApproval : draft && !edited ? t.approveSend : t.send}
          </Button>
          {conv.canSend && !unknownSend && (conv.status !== "needs_owner" || (conv.drafts && [REASON.messageDeleted, REASON.draftTooOld, REASON.messageRecovered, REASON.olderMessage].some((r) => r === reason))) && (
            <Button icon="sparkles" busy={busy === "redraft"} disabled={busy !== null || !conv.connected} onClick={act("redraft")}>
              {busy === "redraft" ? t.redrafting : draft ? t.redraft : t.copilot.act.redraft}
            </Button>
          )}
        </div>
        </>}
      </div>
    </>
  );
}
