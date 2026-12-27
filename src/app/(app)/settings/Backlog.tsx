"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Collects old comments nobody answered, and queues them for the agent and the quick replies. */
export default function Backlog({ queued, canEdit }: { queued: number; canEdit: boolean }) {
  const router = useRouter();
  const [posts, setPosts] = useState(10);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function run() {
    setBusy(true);
    setMsg({ ok: true, text: "بنقرا الكومنتات من البوستات…" });
    let added = 0;
    let found = 0;
    let queuedNow = queued;
    // A big post can take more than one pass; each pass skips what it already queued.
    for (let pass = 0; pass < 8; pass++) {
      const res = await fetch("/api/import/unanswered", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ posts }),
      }).catch(() => null);
      const json = (await res?.json().catch(() => ({}))) as { found?: number; added?: number; complete?: boolean; queued?: number; error?: string };
      if (!res?.ok) {
        setBusy(false);
        setMsg({ ok: false, text: json?.error ?? "حصلت مشكلة، جرّب تاني" });
        return;
      }
      added += json.added ?? 0;
      found = Math.max(found, json.found ?? 0);
      queuedNow = json.queued ?? queuedNow;
      setMsg({ ok: true, text: `لقينا ${found} كومنت متردش عليه، واتضاف منهم ${added} للطابور لحد دلوقتي…` });
      if (json.complete) break;
    }
    setBusy(false);
    setMsg({
      ok: true,
      text: added
        ? `اتضاف ${added} كومنت للطابور. في الطابور دلوقتي ${queuedNow}، وبيتردّ عليهم شوية شوية مع كل مزامنة.`
        : `مفيش كومنتات جديدة متردش عليها في آخر ${posts} بوست.${queuedNow ? ` في الطابور ${queuedNow} لسه بيتعملهم.` : ""}`,
    });
    router.refresh();
  }

  return (
    <section className="section" id="backlog">
      <div>
        <h2>الكومنتات القديمة اللي متردش عليها</h2>
        <p className="muted">
          بيدور في آخر البوستات على كل كومنت محدش من الحساب رد عليه، ويحطهم في طابور. مع كل مزامنة بيتعامل مع جزء منهم: اللي يطابق رد سريع
          بيترد عليه في حدود العدد المسموح في الساعة، واللي من غير كلام بيتقفل، والباقي المساعد بيجهزله رد ويستنى موافقتك.
        </p>
      </div>
      {queued > 0 && <p className="notice ok">في الطابور دلوقتي {queued} كومنت قديم.</p>}
      {canEdit && (
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          <label className="row" style={{ gap: 8, fontSize: 14, color: "var(--ink-2)" }}>
            آخر
            <select className="input" value={posts} onChange={(e) => setPosts(Number(e.target.value))} style={{ width: 90 }} disabled={busy}>
              {[3, 5, 10, 20].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            بوست
          </label>
          <button type="button" className="btn primary" onClick={run} disabled={busy}>
            {busy ? "بيدور…" : "اجمع الكومنتات اللي متردش عليها"}
          </button>
        </div>
      )}
      {msg && <p className={`notice ${msg.ok ? "ok" : "bad"}`}>{msg.text}</p>}
    </section>
  );
}
