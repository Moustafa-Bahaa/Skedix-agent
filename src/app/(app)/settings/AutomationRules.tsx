"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

/** Keywords a Meta Business Suite automation answers, and what to do with comments that have no words. */
export default function AutomationRules({
  skip,
  canEdit,
}: {
  skip: { noWords: boolean; keywords: string[]; waitMinutes: number };
  canEdit: boolean;
}) {
  const router = useRouter();
  const [keywords, setKeywords] = useState(skip.keywords.join("\n"));
  const [wait, setWait] = useState(skip.waitMinutes);
  const [noWords, setNoWords] = useState(skip.noWords);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ brand: { skip: { noWords, keywords: lines(keywords), waitMinutes: wait } } }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: "اتحفظ." } : { ok: false, text: json.error ?? "ماتحفظش، جرّب تاني" });
    if (res.ok) router.refresh();
  }

  return (
    <form className="section" id="meta-automation" onSubmit={save}>
      <div>
        <h2>أوتوميشن Meta Business Suite</h2>
        <p className="muted">
          لو عندك أوتوميشن في Business Suite بيرد على كلمات معينة، اكتبها هنا زي ما هي هناك. أي كومنت فيه كلمة منهم بيستنى رد Meta شوية: لو Meta رد، بيتقفل
          هنا لوحده. ولو مردش، Skedix بيرد بالرد السريع أو بيجهزلك رد.
        </p>
      </div>
      <div className="grid2">
        <label className="field">
          <span>الكلمات</span>
          <textarea className="input" rows={5} value={keywords} onChange={(e) => setKeywords(e.target.value)} disabled={!canEdit} placeholder={"لينك\nlink\n1"} />
          <small>كل كلمة في سطر. يكفي إن الكومنت فيه الكلمة دي.</small>
        </label>
        <div className="stack" style={{ gap: 14 }}>
          <label className="field">
            <span>يستنى Meta كام دقيقة</span>
            <input
              className="input"
              type="number"
              min={1}
              max={120}
              value={wait}
              onChange={(e) => setWait(Math.max(1, Math.min(120, Number(e.target.value) || 1)))}
              disabled={!canEdit}
              style={{ maxWidth: 120 }}
            />
          </label>
          <label className="check">
            <input type="checkbox" checked={noWords} onChange={(e) => setNoWords(e.target.checked)} disabled={!canEdit} />
            <span>اقفل الكومنتات اللي مفيهاش كلام خالص، زي «❤️» أو «🔥🔥»، لو مفيش رد سريع ليها</span>
          </label>
        </div>
      </div>
      {canEdit && (
        <div className="row">
          <button className="btn primary" disabled={busy}>
            {busy ? "بيتحفظ…" : "احفظ"}
          </button>
          {msg && <span className={msg.ok ? "muted" : "error-text"}>{msg.text}</span>}
        </div>
      )}
    </form>
  );
}
