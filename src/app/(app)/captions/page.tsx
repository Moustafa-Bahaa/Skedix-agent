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

  const PLATFORM: Record<string, string> = { facebook: "فيسبوك", instagram: "إنستجرام", both: "الاتنين" };
  const FORMAT: Record<string, string> = { reel: "ريل", post: "بوست", carousel: "كاروسيل" };

  return (
    <div className="main">
      <div className="panel page">
        <header>
          <div>
            <h1>استوديو المحتوى</h1>
            <p className="muted">اكتب الموضوع وخد كابشن جاهز لفيسبوك وإنستجرام، أو خطة الأسبوع الجاي على حسب أداء بوستاتك.</p>
          </div>
        </header>
        {err && <div className="notice bad">{err}</div>}

        <section className="section" aria-labelledby="cap-title">
          <h2 id="cap-title">كابشن جديد</h2>
          <label className="field">
            <span>الموضوع</span>
            <input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="مثلًا: الفرق بين useMemo و useCallback" />
          </label>
          <label className="field">
            <span>تفاصيل، لو فيه</span>
            <textarea className="input" value={details} onChange={(e) => setDetails(e.target.value)} />
          </label>
          <div className="row">
            <label className="field" style={{ width: 180 }}>
              <span className="sr">النوع</span>
              <select className="input" value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
                <option value="reel">ريل</option>
                <option value="post">بوست</option>
                <option value="carousel">كاروسيل</option>
              </select>
            </label>
            <button className="btn primary" disabled={busy !== null || topic.length < 3} onClick={makeCaptions}>
              {busy === "caption" ? "بيكتب..." : "اكتب اقتراحين"}
            </button>
          </div>
          <div className="grid2">
            {variants.map((v, i) => (
              <article className="stack" key={i} style={{ border: "1px solid var(--line)", borderRadius: 14, padding: 16 }}>
                <h3>{v.hook}</h3>
                <div className="stack" style={{ gap: 6 }}>
                  <span className="tag fb" style={{ alignSelf: "flex-start" }}>فيسبوك</span>
                  <p style={{ whiteSpace: "pre-wrap" }}>{v.facebook}</p>
                  <button className="btn small" style={{ alignSelf: "flex-start" }} onClick={() => navigator.clipboard.writeText(v.facebook)}>انسخ</button>
                </div>
                <div className="stack" style={{ gap: 6 }}>
                  <span className="tag ig" style={{ alignSelf: "flex-start" }}>إنستجرام</span>
                  <p style={{ whiteSpace: "pre-wrap" }}>{v.instagram}</p>
                  <button className="btn small" style={{ alignSelf: "flex-start" }} onClick={() => navigator.clipboard.writeText(v.instagram)}>انسخ</button>
                </div>
                <p className="muted">راجع قبل النشر: {v.notes}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="section" aria-labelledby="plan-title">
          <h2 id="plan-title">خطة الأسبوع الجاي</h2>
          <label className="field">
            <span>أفكار عندك للأسبوع ده، لو فيه</span>
            <textarea className="input" value={ideas} onChange={(e) => setIdeas(e.target.value)} />
          </label>
          <div className="row">
            <button className="btn primary" disabled={busy !== null} onClick={makePlan}>
              {busy === "plan" ? "بيخطط..." : "اعمل خطة"}
            </button>
          </div>
          {plan && (
            <div className="stack">
              <p>{plan.summary}</p>
              {plan.items.map((it, i) => (
                <div key={i} className="stack" style={{ gap: 4, borderTop: "1px solid var(--line-soft)", paddingTop: 12 }}>
                  <div className="row">
                    <b>{DAY[it.day]} {it.time}</b>
                    <span className="tag">{PLATFORM[it.platform] ?? it.platform}</span>
                    <span className="tag">{FORMAT[it.format] ?? it.format}</span>
                  </div>
                  <div>{it.topic}</div>
                  <div className="muted">البداية: {it.hook}</div>
                  <div className="muted">{it.why}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
