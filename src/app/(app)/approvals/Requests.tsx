"use client";

import { useState } from "react";
import { useFormat, useLocale, useText } from "@/i18n/client";
import { approvals } from "@/i18n/text/approvals";
import { common } from "@/i18n/text/common";
import { records, stepLabel } from "@/i18n/text/records";
import type { ApprovalView } from "@/modules/approvals/view";
import { explain } from "@/modules/policy/explain";
import type { ApprovalRow, DraftSource } from "@/shared/types";
import { Button, LinkButton } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Field";
import { Notice } from "@/ui/Notice";
import { Avatar, Tag, type Tone } from "@/ui/Tag";
import { useAct } from "@/ui/useAct";
import { riskTone } from "../_shell/tones";
import s from "./approvals.module.css";

export type Shown = ApprovalView & { sources: Pick<DraftSource, "id" | "kind" | "title">[] };

const TONE: Record<ApprovalRow["status"], Tone> = { pending: "warning", approved: "info", executed: "success", execution_failed: "error", rejected: "neutral", expired: "neutral", cancelled: "neutral" };

function Request({ view: v, people, result, onDecided }: { view: Shown; people: Record<string, string>; result: ApprovalRow | null; onDecided: (r: ApprovalRow) => void }) {
  const t = useText(approvals);
  const c = useText(common);
  const r = useText(records);
  const locale = useLocale();
  const f = useFormat();
  const { act, busy } = useAct();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const a = result ?? v.request;
  const k = v.conversation;
  const open = a.status === "pending";

  async function decide(label: "approve" | "reject", body: object) {
    // Said in passing: when someone else decided first, this request leaves the page at once.
    const row = await act<ApprovalRow>(label, `/api/approvals/${v.request.id}`, body, { toastError: true });
    setRejecting(false);
    if (row) onDecided(row);
  }

  const outcome =
    a.status === "executed" ? { ok: true, text: t.outcome.executed }
    : a.status === "rejected" ? { ok: true, text: t.outcome.rejected }
    : a.status === "execution_failed" ? { ok: false, text: a.error_code === "unknown_outcome" ? t.outcome.unknown : t.outcome.notSent(explain(a.error, locale)) }
    : { ok: false, text: t.outcome.notDone(explain(a.note, locale) || r.approval[a.status]) };

  return (
    <li className={s.request}>
      <header>
        <Avatar name={k?.contact_name ?? null} platform={k?.platform} />
        <div className={s.who}>
          <b>
            <bdi>{k ? (k.contact_name ?? c.noName) : t.gone}</bdi>
          </b>
          <small>
            {k && `${t.from(k.kind, c.platform[k.platform])} · `}
            <time dateTime={a.created_at}>{f.dateTime(a.created_at)}</time>
          </small>
        </div>
        <Tag tone={riskTone(a.risk)}>{c.risk[a.risk]}</Tag>
        {!open && <Tag tone={TONE[a.status]}>{r.approval[a.status]}</Tag>}
      </header>

      <div className={s.words}>
        {v.message && (
          <div>
            <small>{t.asked}</small>
            <p dir="auto">{v.message}</p>
          </div>
        )}
        {a.content ? (
          <div className={s.exact}>
            <small>{a.status === "executed" ? t.wasSent : open ? t.willSend : t.proposed}</small>
            <p dir="auto">{a.content}</p>
          </div>
        ) : (
          <p>{stepLabel(r, a.tool)}</p>
        )}
      </div>

      <dl className={s.why}>
        <div>
          <dt>{t.why}</dt>
          <dd>{explain(a.reason, locale)}</dd>
        </div>
        {a.risk_reasons.length > 0 && (
          <div>
            <dt>{t.risk}</dt>
            <dd>{a.risk_reasons.map((x) => explain(x, locale)).join(locale === "ar" ? "، " : ", ")}</dd>
          </div>
        )}
        {(["created_by", "decided_by", "executed_by"] as const).map((k) =>
          a[k] || (k === "executed_by" && a.executed_at && a.created_by) ? (
            <div key={k}>
              <dt>{k === "created_by" ? t.wroteBy : k === "decided_by" ? (a.status === "rejected" ? t.reject : t.approvedBy) : t.sentBy}</dt>
              <dd>
                <bdi>{a[k] ? (people[a[k]] ?? t.someone) : t.bySkedix}</bdi>
              </dd>
            </div>
          ) : null,
        )}
        {open && !a.created_by && (
          <div>
            <dt>{t.sources}</dt>
            <dd>{v.sources.length ? v.sources.map((x) => <Tag key={x.id} icon="book-open"><bdi>{x.title}</bdi></Tag>) : t.noSources}</dd>
          </div>
        )}
        {a.note && !result && !open && (
          <div>
            <dt>{t.note}</dt>
            <dd dir="auto">{explain(a.note, locale)}</dd>
          </div>
        )}
      </dl>

      {(result || a.status === "execution_failed") && <Notice tone={outcome.ok ? "success" : "error"}>{outcome.text}</Notice>}

      <footer>
        {open && v.mayDecide && (
          <>
            <Button tone="primary" icon="send" busy={busy === "approve"} disabled={busy !== null} onClick={() => decide("approve", { decision: "approve", fingerprint: a.fingerprint })}>
              {busy === "approve" ? t.approving : t.approve}
            </Button>
            {k && (
              <LinkButton icon="pencil" href={`/inbox?t=all&c=${k.id}`}>
                {t.edit}
              </LinkButton>
            )}
            <Button tone="danger" disabled={busy !== null} onClick={() => setRejecting(true)}>
              {t.reject}
            </Button>
          </>
        )}
        {open && !v.mayDecide && <span>{t.notYours}</span>}
        {!(open && v.mayDecide) && k && (
          <LinkButton size="sm" href={`/inbox?t=all&c=${k.id}`}>
            {t.open}
          </LinkButton>
        )}
        {open && <span className={s.until}>{t.until(f.dateTime(a.expires_at))}</span>}
      </footer>

      <Dialog
        open={rejecting} title={t.rejectTitle} closeLabel={c.close} onClose={() => setRejecting(false)}
        footer={
          <>
            <Button tone="danger" busy={busy === "reject"} onClick={() => decide("reject", { decision: "reject", note: note.trim() || null })}>
              {t.reject}
            </Button>
            <Button tone="quiet" disabled={busy !== null} onClick={() => setRejecting(false)}>
              {c.cancel}
            </Button>
          </>
        }
      >
        <p>{t.rejectHint}</p>
        <br />
        <Input label={t.rejectWhy} value={note} maxLength={500} dir="auto" onChange={(e) => setNote(e.target.value)} />
      </Dialog>
    </li>
  );
}

/** What was decided here stays on screen with how it ended, after it leaves the queue. */
export default function Requests({ views, people, empty }: { views: Shown[]; people: Record<string, string>; empty: React.ReactNode }) {
  const [decided, setDecided] = useState<{ view: Shown; result: ApprovalRow }[]>([]);
  const shown = [...views.filter((v) => !decided.some((d) => d.view.request.id === v.request.id)).map((view) => ({ view, result: null })), ...decided].sort((a, b) =>
    b.view.request.created_at.localeCompare(a.view.request.created_at),
  );
  if (!shown.length) return empty;
  return (
    <ul className={s.requests}>
      {shown.map(({ view, result }) => (
        <Request key={view.request.id} view={view} people={people} result={result} onDecided={(r) => setDecided((d) => [...d.filter((x) => x.view.request.id !== r.id), { view, result: r }])} />
      ))}
    </ul>
  );
}
