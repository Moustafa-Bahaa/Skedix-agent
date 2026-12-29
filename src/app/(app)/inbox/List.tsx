"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useFormat, useLocale, useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { errorText } from "@/i18n/text/errors";
import { inbox } from "@/i18n/text/inbox";
import type { InboxPage, InboxRow } from "@/modules/inbox/list";
import type { ErrorCode, ErrorParams } from "@/shared/errors";
import { Button } from "@/ui/Button";
import { cx } from "@/ui/cx";
import { Confirm } from "@/ui/Dialog";
import { Textarea } from "@/ui/Field";
import { Notice } from "@/ui/Notice";
import { request, type RequestError } from "@/ui/request";
import { Avatar, Tag } from "@/ui/Tag";
import { useAct } from "@/ui/useAct";
import { categoryTone, stateTone } from "../_shell/tones";
import s from "./inbox.module.css";
import { append, merge } from "./merge";

interface Props {
  /** The newest page, read again every so often. */
  first: InboxPage;
  /** The open conversation, which may be further down than the first page. */
  open: InboxRow | null;
  /** The filters as they are in the address. */
  filters: string;
  me: string;
  /** Whoever takes care of conversations. */
  team: { id: string; name: string }[];
  /** What this person sends in bulk waits for an admin. */
  asks: boolean;
  /** When the page was made: the times on it are told from here, so the browser says the same. */
  now: number;
  empty: React.ReactNode;
}

type BulkAction = "reply" | "done" | "spam";
interface BulkResult {
  done: string[];
  gone: string[];
  /** Not sent: waiting for an admin. */
  pending?: string[];
  left: string[];
  failed: { id: string; error: string; code?: ErrorCode; params?: ErrorParams }[];
}
const REPLY_MAX = 30;
const CLOSE_MAX = 200;

/** The conversations, older ones on request, and one action for several of them. */
export default function List({ first, open, filters, me, team, asks, now, empty }: Props) {
  const t = useText(inbox);
  const c = useText(common);
  const f = useFormat();
  const locale = useLocale();
  const { act, busy, err, setErr } = useAct();
  /** Everything shown so far. Null: only the first page. */
  const [shown, setShown] = useState<InboxRow[] | null>(null);
  const [more, setMore] = useState(first.more);
  const [loading, setLoading] = useState(false);
  const [olderErr, setOlderErr] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [text, setText] = useState("");
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  // A newer first page goes on top of what was loaded; the open one is always up to date.
  const rows = (shown ? merge(first.rows, shown) : first.rows).map((r) => (open?.id === r.id ? { ...open, at: r.at } : r));
  const hasMore = shown ? more : first.more;
  useEffect(() => {
    if (shown) setShown((x) => x && merge(first.rows, x)); // keeps those that newcomers push off the first page
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the first page changes
  }, [first.rows]);

  /** From the last row down. `upTo`: goes on until that many are shown. */
  async function older(from: InboxRow[] = rows, upTo = 0): Promise<void> {
    const last = from.at(-1);
    if (!last || loading) return;
    setLoading(true);
    setOlderErr(null);
    let all = from;
    try {
      for (;;) {
        const end = all.at(-1)!;
        const page: InboxPage = await request(`/api/conversations?${new URLSearchParams([...new URLSearchParams(filters), ["after", `${end.at}_${end.id}`]])}`, null, "GET");
        const next = append(all, page.rows);
        setSaid(page.rows.length ? t.olderLoaded(next.length - all.length) : t.end);
        all = next;
        setShown(all);
        setMore(page.more);
        if (!page.more || all.length >= upTo) break;
      }
    } catch (e) {
      setOlderErr(errorText(locale, e as RequestError));
    } finally {
      setLoading(false);
    }
  }

  const toggle = (id: string) =>
    setPicked((x) => {
      const n = new Set(x);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const everything = rows.length > 0 && picked !== null && rows.every((r) => picked.has(r.id));
  const stop = () => (setPicked(null), setText(""), setNote(null), setErr(null));

  async function run(action: BulkAction) {
    const ids = [...picked!];
    setAsking(false);
    setNote(null);
    const r = await act<BulkResult>(action, "/api/conversations/bulk", action === "reply" ? { action, ids, text } : { action, ids });
    if (!r) return;
    const parts = r.pending?.length && !r.done.length ? [] : [t.bulkResult[action](r.done.length)];
    if (r.pending?.length) parts.push(t.bulkResult.pending(r.pending.length));
    if (r.gone.length) parts.push(t.bulkResult.gone(r.gone.length));
    if (r.failed.length) parts.push(t.bulkResult.failed(r.failed.length, errorText(locale, { ...r.failed[0], message: r.failed[0].error })));
    if (r.left.length) parts.push(t.bulkResult.left(r.left.length));
    setNote({ ok: !r.failed.length, text: parts.join(locale === "ar" ? "، " : ". ") });
    // What is left stays picked, to go on with or try again.
    setPicked(new Set([...r.left, ...r.failed.map((x) => x.id)]));
    if (!r.left.length && !r.failed.length) setText("");
    // The older ones are ours to read again; useAct already asked for the first page.
    if (shown) void older(first.rows, shown.length);
  }

  const n = picked?.size ?? 0;
  return (
    <>
      {rows.length > 0 && (
        <div className={s.pickbar}>
          {picked ? (
            <>
              <label>
                <input type="checkbox" checked={everything} onChange={() => setPicked(everything ? new Set() : new Set(rows.map((r) => r.id)))} />
                <span>{n ? t.picked(n) : t.pickAll}</span>
              </label>
              <Button tone="quiet" size="sm" onClick={stop}>
                {c.cancel}
              </Button>
            </>
          ) : (
            <Button tone="quiet" size="sm" icon="list-checks" onClick={() => setPicked(new Set())}>
              {t.pick}
            </Button>
          )}
        </div>
      )}

      <div className={s.rows}>
        <ul>
          {rows.map((r) => {
            const on = open?.id === r.id;
            const inner = (
              <>
                {picked ? <input type="checkbox" className={s.pick} checked={picked.has(r.id)} readOnly tabIndex={-1} aria-hidden="true" /> : <Avatar name={r.name} platform={r.platform} />}
                <span className={s.rowBody}>
                  <span className={s.rowTop}>
                    <span className={s.name}><bdi>{r.name ?? c.noName}</bdi></span>
                    {r.unread && !on && <span className={s.new} role="img" aria-label={t.unread} title={t.unread} />}
                    <time dateTime={r.at}>{f.ago(r.at, now)}</time>
                  </span>
                  <span className={s.snippet}><bdi>{r.text || (r.deleted ? t.messageGone : t.attachment)}</bdi></span>
                  <span className={s.tags}>
                    {r.open && r.state === "needs_reply" && r.category ? <Tag tone={categoryTone(r.category)}>{c.category[r.category] ?? r.category}</Tag> : <Tag tone={stateTone(r.state)}>{t.state[r.state]}</Tag>}
                    {r.important && <Tag tone="warning" icon="triangle-alert">{t.important}</Tag>}
                    {r.assignedTo && <Tag icon="user">{r.assignedTo === me ? t.mine : (team.find((p) => p.id === r.assignedTo)?.name ?? t.former)}</Tag>}
                    <small>{t.source(r.kind, c.platform[r.platform])}</small>
                  </span>
                </span>
              </>
            );
            return (
              <li key={r.id}>
                {picked ? (
                  <button type="button" role="checkbox" aria-checked={picked.has(r.id)} className={cx(s.row, picked.has(r.id) && s.rowOn)} onClick={() => toggle(r.id)}>
                    {inner}
                  </button>
                ) : (
                  <Link href={`/inbox?${new URLSearchParams([...new URLSearchParams(filters), ["c", r.id]])}`} className={cx(s.row, on && s.rowOn, r.unread && !on && s.rowUnread, !r.open && s.rowQuiet)} aria-current={on ? "true" : undefined}>
                    {inner}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
        {!rows.length && empty}
        {olderErr && <Notice tone="error">{olderErr}</Notice>}
        {hasMore ? (
          <Button wide busy={loading} onClick={() => older()} className={s.older}>
            {loading ? t.loadingOlder : olderErr ? c.retry : t.older}
          </Button>
        ) : (
          shown && <p className={s.end}>{t.end}</p>
        )}
        <span className={s.sr} role="status">{said}</span>
      </div>

      {picked && (n > 0 || note || err) && (
        <div className={s.bulk}>
          {note && <Notice tone={note.ok ? "success" : "error"}>{note.text}</Notice>}
          {err && <Notice tone="error">{err}</Notice>}
          {n > 0 && (
            <>
              <Textarea label={t.bulkText} hint={t.bulkHint} error={n > REPLY_MAX && text.trim() ? t.bulkMax(REPLY_MAX) : null} rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
              <div className={s.actions}>
                <Button tone="primary" icon="send" busy={busy === "reply"} disabled={busy !== null || !text.trim() || n > REPLY_MAX} onClick={() => setAsking(true)}>
                  {t.bulkSend(n)}
                </Button>
                <Button icon="check" busy={busy === "done"} disabled={busy !== null || n > CLOSE_MAX} onClick={() => run("done")}>
                  {t.bulkDone}
                </Button>
                <Button tone="danger" icon="ban" busy={busy === "spam"} disabled={busy !== null || n > CLOSE_MAX} onClick={() => run("spam")}>
                  {t.spam}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
      <Confirm open={asking} tone="primary" title={t.bulkConfirmTitle(n)} confirm={t.bulkSend(n)} cancel={c.cancel} onConfirm={() => run("reply")} onCancel={() => setAsking(false)}>
        <blockquote className={s.quote} dir="auto">{text}</blockquote>
        <p>{asks ? t.bulkAsk : t.bulkConfirm}</p>
      </Confirm>
    </>
  );
}
