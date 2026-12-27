"use client";

import Link from "next/link";
import { useState } from "react";
import type { ApprovalView } from "@/modules/approvals/view";
import { explain } from "@/modules/policy/explain";
import type { ApprovalRow } from "@/shared/types";
import { dateTime } from "../format";
import { Empty, RiskTag } from "../ui";
import { useAct } from "@/ui/useAct";
import { APPROVAL, toolLabel } from "./labels";

const WHERE = { facebook: "فيسبوك", instagram: "إنستجرام" };

/** How a decision ended, in words. */
function outcome(a: ApprovalRow): { ok: boolean; text: string } {
  if (a.status === "executed") return { ok: true, text: "اتبعت." };
  if (a.status === "rejected") return { ok: true, text: "اترفضت، ومفيش حاجة اتبعتت." };
  if (a.status === "execution_failed") {
    return { ok: false, text: a.error_code === "unknown_outcome" ? "الاتصال اتقطع، ومش مؤكد إذا كان الرد وصل. افتح المحادثة وحسمها." : `ماتبعتتش: ${explain(a.error)}` };
  }
  return { ok: false, text: `ماتنفذتش: ${explain(a.note) || APPROVAL[a.status].label}` };
}

function Request({ view: v, result, onDecided }: { view: ApprovalView; result: ApprovalRow | null; onDecided: (r: ApprovalRow) => void }) {
  const { act, busy, err } = useAct();
  const [saying, setSaying] = useState(false);
  const [note, setNote] = useState("");
  const a = result ?? v.request;
  const c = v.conversation;
  const open = a.status === "pending";

  async function decide(body: object, label: string) {
    const r = await act<ApprovalRow>(label, `/api/approvals/${v.request.id}`, body);
    if (r) onDecided(r);
    setSaying(false);
  }

  return (
    <li className="request">
      <div className="row">
        <b>{toolLabel(a.tool)}</b>
        <span className="muted">{c ? `${c.contact_name ?? "بدون اسم"}، ${c.kind === "comment" ? "كومنت" : "رسالة"} ${WHERE[c.platform]}` : "المحادثة مش موجودة"}</span>
        {!open && <span className={`tag tone-${APPROVAL[a.status].tone}`}>{APPROVAL[a.status].label}</span>}
        <span className="muted spacer">{dateTime(a.created_at)}</span>
      </div>
      {v.message && <blockquote>{v.message}</blockquote>}
      {a.content && (
        <div className="exact">
          <span className="muted">اللي {a.status === "executed" ? "اتبعت" : "هيتبعت"} بالحرف</span>
          <p>{a.content}</p>
        </div>
      )}
      <div className="why">
        <span>{explain(a.reason)}</span>
        <RiskTag risk={a.risk} />
        {a.risk_reasons.map((r) => (
          <span className="tag" key={r}>
            {explain(r)}
          </span>
        ))}
      </div>
      {a.note && !result && a.status !== "pending" && <p className="muted">{explain(a.note)}</p>}
      {(result || a.status === "execution_failed") && (
        <p className={`notice ${outcome(a).ok ? "ok" : "bad"}`} role="status">
          {outcome(a).text}
        </p>
      )}
      {err && (
        <p className="notice bad" role="alert">
          {err}
        </p>
      )}
      {open &&
        (v.mayDecide ? (
          saying ? (
            <div className="row">
              <label className="field" style={{ flex: "1 1 240px" }}>
                <span className="sr">سبب الرفض</span>
                <input className="input" value={note} maxLength={500} autoFocus onChange={(e) => setNote(e.target.value)} placeholder="السبب، لو تحب" />
              </label>
              <button type="button" className="btn danger" disabled={busy !== null} onClick={() => decide({ decision: "reject", note: note.trim() || null }, "reject")}>
                {busy === "reject" ? "بيترفض..." : "ارفض"}
              </button>
              <button type="button" className="btn quiet" onClick={() => setSaying(false)}>
                رجوع
              </button>
            </div>
          ) : (
            <div className="row">
              <button type="button" className="btn primary" disabled={busy !== null} onClick={() => decide({ decision: "approve", fingerprint: a.fingerprint }, "approve")}>
                {busy === "approve" ? "بيتبعت..." : "وافق وابعت"}
              </button>
              <button type="button" className="btn" disabled={busy !== null} onClick={() => setSaying(true)}>
                ارفض
              </button>
              {c && (
                <Link className="btn quiet" href={`/inbox?t=all&c=${c.id}`}>
                  عدّل في المحادثة
                </Link>
              )}
              <span className="muted spacer">متاحة لحد {dateTime(a.expires_at)}</span>
            </div>
          )
        ) : (
          <p className="muted">الموافقة على ده لصاحب المساحة أو أدمن.</p>
        ))}
      {!open && c && (
        <Link className="muted" href={`/inbox?t=all&c=${c.id}`}>
          افتح المحادثة
        </Link>
      )}
    </li>
  );
}

/** The queue, and what was decided before. Approving sends exactly the words shown. */
export default function Approvals({ views }: { views: ApprovalView[] }) {
  // What was just decided leaves the queue at once, but stays on screen with how it ended.
  const [decided, setDecided] = useState<{ view: ApprovalView; result: ApprovalRow }[]>([]);
  const shown = [...views.filter((v) => !decided.some((d) => d.view.request.id === v.request.id)).map((view) => ({ view, result: null })), ...decided].sort((a, b) =>
    b.view.request.created_at.localeCompare(a.view.request.created_at),
  );
  if (!shown.length) return <Empty>مفيش حاجة مستنية قرارك.</Empty>;
  return (
    <ul className="requests">
      {shown.map(({ view, result }) => (
        <Request key={view.request.id} view={view} result={result} onDecided={(r) => setDecided((d) => [...d, { view, result: r }])} />
      ))}
    </ul>
  );
}
