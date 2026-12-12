"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface Rule {
  id: string;
  enabled: boolean;
  triggers: string[];
  noWords: boolean;
  replies: string[];
}

interface Draft {
  id: string;
  enabled: boolean;
  triggers: string;
  noWords: boolean;
  replies: string;
}

const toDraft = (r: Rule): Draft => ({ ...r, triggers: r.triggers.join("\n"), replies: r.replies.join("\n") });
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const newRule = (): Draft => ({
  id: `qr-${Math.random().toString(36).slice(2, 8)}`,
  enabled: true,
  triggers: "1\n2",
  noWords: false,
  replies: "",
});

/** Fixed replies for comments like "1" or "لينك": sent right away, no AI. */
export default function QuickReplies({ rules, maxPerHour, canEdit }: { rules: Rule[]; maxPerHour: number; canEdit: boolean }) {
  const router = useRouter();
  const [list, setList] = useState<Draft[]>(rules.map(toDraft));
  const [limit, setLimit] = useState(maxPerHour);
  const [busy, setBusy] = useState<"save" | "backfill" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const patch = (i: number, p: Partial<Draft>) => setList(list.map((r, j) => (j === i ? { ...r, ...p } : r)));

  async function save() {
    setBusy("save");
    setMsg(null);
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        brand: {
          quickReplyMaxPerHour: limit,
          quickReplies: list.map((r) => ({ id: r.id, enabled: r.enabled, noWords: r.noWords, triggers: lines(r.triggers), replies: lines(r.replies) })),
        },
      }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return setMsg({ ok: false, text: json.error ?? "ماتحفظش، جرّب تاني" });
    setMsg({ ok: true, text: "اتحفظ. أي كومنت جديد من النوع ده هيترد عليه في خلال دقيقة." });
    router.refresh();
  }

  async function backfill() {
    setBusy("backfill");
    setMsg(null);
    const res = await fetch("/api/quick-replies/backfill", { method: "POST" });
    const json = (await res.json().catch(() => ({}))) as { sent?: number; left?: number; error?: string };
    setBusy(null);
    if (!res.ok) return setMsg({ ok: false, text: json.error ?? "حصلت مشكلة، جرّب تاني" });
    setMsg({
      ok: true,
      text: json.sent
        ? `اتبعت الرد لـ ${json.sent} كومنت.${json.left ? " لو لسه فيه، دوس تاني." : ""}`
        : "مفيش كومنتات من آخر يوم محتاجة الرد ده. اتأكد إنك حفظت القاعدة الأول.",
    });
    router.refresh();
  }

  return (
    <section className="section" id="quick-replies">
      <div>
        <h2>ردود سريعة</h2>
        <p className="muted">
          رد ثابت بيتبعت لوحده على كومنتات زي «1» أو «لينك»، من غير ذكاء اصطناعي. «١» و«1 🔥» و«1!» كلهم بيتحسبوا «1».
        </p>
      </div>

      {list.map((r, i) => (
        <div className="qr" key={r.id}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <label className="check">
              <input type="checkbox" checked={r.enabled} onChange={(e) => patch(i, { enabled: e.target.checked })} disabled={!canEdit} />
              <span>{r.enabled ? "شغالة" : "متوقفة"}</span>
            </label>
            {canEdit && (
              <button type="button" className="btn small quiet danger" onClick={() => setList(list.filter((_, j) => j !== i))}>
                امسح القاعدة
              </button>
            )}
          </div>
          <div className="grid2">
            <label className="field">
              <span>لما الكومنت يكون</span>
              <textarea className="input" rows={5} value={r.triggers} onChange={(e) => patch(i, { triggers: e.target.value })} disabled={!canEdit} />
              <small>كل كلمة في سطر. الكومنت يكون هي، أو كومنت قصير (4 كلمات بالكتير) فيه الكلمة دي، زي «1 نجرب».</small>
              <label className="check" style={{ marginTop: 4 }}>
                <input type="checkbox" checked={r.noWords} onChange={(e) => patch(i, { noWords: e.target.checked })} disabled={!canEdit} />
                <span>وكمان أي كومنت مفيهوش كلام (أرقام وإيموجي بس)</span>
              </label>
            </label>
            <label className="field">
              <span>يترد عليه بـ</span>
              <textarea
                className="input"
                rows={5}
                value={r.replies}
                onChange={(e) => patch(i, { replies: e.target.value })}
                disabled={!canEdit}
                placeholder="ابعت كلمة لينك في رسالة يا {name} 👌"
              />
              <small>كل سطر رد مختلف، وبيختار واحد منهم كل مرة عشان الردود متبقاش متكررة. {"{name}"} بيتحط مكانها اسم الشخص.</small>
            </label>
          </div>
        </div>
      ))}

      {canEdit && (
        <>
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="btn" onClick={() => setList([...list, newRule()])}>
              ضيف قاعدة
            </button>
            <label className="row" style={{ gap: 8, fontSize: 14, color: "var(--ink-2)" }}>
              أقصى عدد في الساعة
              <input
                className="input"
                type="number"
                min={0}
                max={500}
                value={limit}
                onChange={(e) => setLimit(Math.max(0, Math.min(500, Number(e.target.value) || 0)))}
                style={{ width: 90 }}
              />
            </label>
          </div>
          <small className="muted">لو العدد عدّى الحد، الكومنت بيستنى في الطابور ويترد عليه أول ما الساعة تسمح.</small>
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="btn primary" onClick={save} disabled={busy !== null}>
              {busy === "save" ? "بيتحفظ…" : "احفظ الردود السريعة"}
            </button>
            <button type="button" className="btn" onClick={backfill} disabled={busy !== null}>
              {busy === "backfill" ? "بيبعت…" : "ابعتها للكومنتات اللي فاتت النهارده"}
            </button>
          </div>
        </>
      )}
      {msg && <p className={`notice ${msg.ok ? "ok" : "bad"}`}>{msg.text}</p>}
    </section>
  );
}
