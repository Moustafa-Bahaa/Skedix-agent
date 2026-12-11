"use client";

import { useState } from "react";
import type { CaptionDraft } from "@/lib/ai/caption";
import type { WeeklyPlan } from "@/lib/ai/weekly-plan";

const DAY: Record<string, string> = {
  saturday: "السبت",
  sunday: "الحد",
  monday: "الاتنين",
  tuesday: "التلات",
  wednesday: "الأربع",
  thursday: "الخميس",
  friday: "الجمعة",
};

export default function CaptionsPage() {
  const [topic, setTopic] = useState("");
  const [details, setDetails] = useState("");
  const [format, setFormat] = useState<"reel" | "post" | "carousel">("reel");
  const [variants, setVariants] = useState<CaptionDraft[]>([]);
  const [plan, setPlan] = useState<WeeklyPlan | null>(null);
  const [ideas, setIdeas] = useState("");
  const [busy, setBusy] = useState<"caption" | "plan" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function post<T>(url: string, body: object): Promise<T> {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error ?? res.statusText);
    return json as T;
  }

  async function makeCaptions() {
    setBusy("caption");
    setErr(null);
    try {
      const r = await post<{ variants: CaptionDraft[] }>("/api/captions", {
        topic,
        details: details || undefined,
        format,
        variants: 2,
      });
      setVariants(r.variants);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(null);
    }
  }

  async function makePlan() {
    setBusy("plan");
    setErr(null);
    try {
      setPlan(await post<WeeklyPlan>("/api/plan", { ideas: ideas || undefined }));
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <main>
      <h1>الكابشن والخطة</h1>
      {err && <p className="badge bad ltr">{err}</p>}

      <div className="card">
        <h3>كابشن جديد</h3>
        <label>الموضوع</label>
        <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="مثلاً: الفرق بين useMemo و useCallback" />
        <label>تفاصيل (اختياري)</label>
        <textarea value={details} onChange={(e) => setDetails(e.target.value)} />
        <div className="row" style={{ marginTop: 8 }}>
          <select value={format} onChange={(e) => setFormat(e.target.value as typeof format)} style={{ width: 160 }}>
            <option value="reel">Reel</option>
            <option value="post">Post</option>
            <option value="carousel">Carousel</option>
          </select>
          <button className="primary" disabled={busy !== null || topic.length < 3} onClick={makeCaptions}>
            {busy === "caption" ? "بيكتب..." : "اكتب اقتراحين"}
          </button>
        </div>
      </div>

      {variants.map((v, i) => (
        <div className="card" key={i}>
          <div className="muted">اقتراح {i + 1}</div>
          <p><b>{v.hook}</b></p>
          <div className="muted">Facebook</div>
          <pre className="caption">{v.facebook}</pre>
          <button onClick={() => navigator.clipboard.writeText(v.facebook)}>انسخ</button>
          <div className="muted" style={{ marginTop: 12 }}>Instagram</div>
          <pre className="caption">{v.instagram}</pre>
          <button onClick={() => navigator.clipboard.writeText(v.instagram)}>انسخ</button>
          <p className="muted">راجع قبل النشر: {v.notes}</p>
        </div>
      ))}

      <div className="card">
        <h3>خطة الأسبوع الجاي</h3>
        <textarea value={ideas} onChange={(e) => setIdeas(e.target.value)} placeholder="أفكار عندك للأسبوع ده (اختياري)" />
        <button className="primary" style={{ marginTop: 8 }} disabled={busy !== null} onClick={makePlan}>
          {busy === "plan" ? "بيخطط..." : "اعمل خطة"}
        </button>
      </div>

      {plan && (
        <div className="card">
          <p>{plan.summary}</p>
          {plan.items.map((it, i) => (
            <div key={i} style={{ marginBottom: 10 }}>
              <b>
                {DAY[it.day]} {it.time}
              </b>{" "}
              <span className="badge">{it.platform}</span> <span className="badge">{it.format}</span>
              <div>{it.topic}</div>
              <div className="muted">Hook: {it.hook}</div>
              <div className="muted">{it.why}</div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
