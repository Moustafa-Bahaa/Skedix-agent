"use client";

import { useState } from "react";
import type { InboxItem } from "@/lib/db";

const CATEGORY_LABEL: Record<string, string> = {
  praise: "مدح",
  faq: "سؤال متكرر",
  question: "سؤال",
  complaint: "شكوى",
  job_request: "طلب شغل",
  spam: "سبام",
  other: "حاجة تانية",
};

export default function ApprovalList({ initial }: { initial: InboxItem[] }) {
  const [items, setItems] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);

  async function act(id: string, body: object, removeCommentId: string) {
    setBusy(id);
    setErr(null);
    try {
      const res = await fetch(`/api/approvals/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? res.statusText);
      setItems((xs) => xs.filter((x) => x.comment.id !== removeCommentId));
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(null);
    }
  }

  if (!items.length) return <p className="muted">مفيش حاجة مستنياك دلوقتي.</p>;

  return (
    <div>
      {err && <p className="badge bad ltr">{err}</p>}
      {items.map(({ comment, draft }) => (
        <div className="card" key={comment.id}>
          <div className="row">
            <span className="badge">{comment.platform === "facebook" ? "Facebook" : "Instagram"}</span>
            <span className={`badge ${comment.status === "notify" ? "warn" : comment.status === "error" ? "bad" : ""}`}>
              {CATEGORY_LABEL[comment.category ?? ""] ?? comment.status}
            </span>
            <span className="muted">{comment.author_name ?? "مجهول"}</span>
            <span className="muted">· {new Date(comment.received_at).toLocaleString("ar-EG")}</span>
          </div>
          {comment.post_text && <p className="muted">على بوست: {comment.post_text.slice(0, 120)}</p>}
          <p>{comment.text}</p>
          {comment.decision_reason && <p className="muted ltr">{comment.decision_reason}</p>}

          {draft ? (
            <>
              <textarea
                value={edits[draft.id] ?? draft.text}
                onChange={(e) => setEdits({ ...edits, [draft.id]: e.target.value })}
              />
              <div className="row" style={{ marginTop: 8 }}>
                <button
                  className="primary"
                  disabled={busy === draft.id}
                  onClick={() =>
                    act(draft.id, { action: "approve", text: edits[draft.id] ?? draft.text }, comment.id)
                  }
                >
                  وافق وابعت الرد
                </button>
                <button
                  className="danger"
                  disabled={busy === draft.id}
                  onClick={() => act(draft.id, { action: "reject" }, comment.id)}
                >
                  ارفض
                </button>
                {draft.confidence !== null && (
                  <span className="muted">ثقة الـ agent: {Math.round(draft.confidence * 100)}%</span>
                )}
              </div>
            </>
          ) : (
            <div className="row">
              <span className="muted">الكومنت ده محتاجك إنت، الـ agent مش هيرد عليه.</span>
              <button disabled={busy === comment.id} onClick={() => act(comment.id, { action: "dismiss" }, comment.id)}>
                خلصت منه
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
